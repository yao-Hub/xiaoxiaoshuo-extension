function formatPlaybackTime(value) {
  const totalSeconds = Math.max(0, Math.floor(Number(value || 0) / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function resolvePlaybackOffset(plan, timeMs, atEnd = false) {
  const timeline = Array.isArray(plan?.timeline) ? plan.timeline : [];
  const target = Math.max(0, Number(timeMs) || 0);
  if (atEnd) {
    const finished = [...timeline].reverse().find((item) => Number(item.endMs) <= target);
    const entry = finished || timeline[0];
    return entry
      ? Math.max(Number(entry.startOffset) || 0, Number(entry.endOffset) || 0)
      : Math.max(0, Number(plan?.startOffset) || 0);
  }
  const entry = timeline.find((item) => Number(item.endMs) > target);
  if (!entry) {
    return Math.max(0, Number(plan?.startOffset) || 0);
  }
  const startMs = Number(entry.startMs) || 0;
  const endMs = Number(entry.endMs) || startMs;
  const startOffset = Number(entry.startOffset) || 0;
  const endOffset = Math.max(startOffset, Number(entry.endOffset) || startOffset);
  if (endMs <= startMs) {
    return endOffset;
  }
  const fraction = Math.max(0, Math.min(1, (target - startMs) / (endMs - startMs)));
  return Math.min(endOffset - 1, startOffset + Math.floor((endOffset - startOffset) * fraction));
}

function installAudiobookPlayer(window, options) {
  const document = window.document;
  const vscode = options.vscode;
  const player = document.getElementById('audiobookPlayer');
  const audio = document.getElementById('audiobookAudio');
  const chapterElement = document.getElementById('audiobookChapter');
  const statusElement = document.getElementById('audiobookStatus');
  const toggleButton = document.getElementById('audiobookToggle');
  const stopButton = document.getElementById('audiobookStop');
  const retryButton = document.getElementById('audiobookRetry');
  const progressElement = document.getElementById('audiobookProgress');
  const timeElement = document.getElementById('audiobookTime');
  const rateSelect = document.getElementById('audiobookRate');
  const voiceSelect = document.getElementById('audiobookVoice');
  const resolveOffset = options.resolvePlaybackOffset;
  const formatTime = options.formatPlaybackTime;
  const MAX_CHARACTERS = 400;
  const MINIMUM_SESSION_MS = 1000;
  const BUFFER_TIMEOUT_MS = 20000;
  const AUDIO_RATES = ['0.5', '0.75', '1', '1.25', '1.5', '1.75', '2'];

  if (!player || !audio || !chapterElement || !statusElement || !toggleButton) {
    return undefined;
  }

  const pendingRequests = new Map();
  let requestSequence = 0;
  let loadVersion = 0;
  let suppressAudioEvents = false;
  let session;
  let voicesCatalog;
  let voicesPromise;
  let listeningMs = 0;
  let playStartedAt;
  let audioActivelyPlaying = false;
  let quotaRemainingMs;

  function readPreference(key) {
    try {
      return window.localStorage.getItem(key) || '';
    } catch {
      return '';
    }
  }

  function writePreference(key, value) {
    try {
      window.localStorage.setItem(key, String(value));
    } catch {
      // Webview 禁用本地存储时仍可正常使用当前会话内的选项。
    }
  }

  function createAbortError() {
    const error = new Error('听书请求已取消。');
    error.name = 'AbortError';
    return error;
  }

  function isAbortError(error) {
    return error?.name === 'AbortError';
  }

  function isCurrentSession(targetSession) {
    return Boolean(targetSession && session === targetSession);
  }

  function sendRequest(command, payload = {}) {
    const requestId = `audiobook-${++requestSequence}`;
    return new Promise((resolve, reject) => {
      pendingRequests.set(requestId, { resolve, reject });
      vscode.postMessage({
        command,
        requestId,
        ...payload
      });
    });
  }

  function cancelPendingRequests() {
    const items = [...pendingRequests.entries()];
    pendingRequests.clear();
    items.forEach(([requestId, pending]) => {
      vscode.postMessage({
        command: 'ttsCancel',
        requestId
      });
      pending.reject(createAbortError());
    });
  }

  function postTrack(eventType, input) {
    vscode.postMessage({
      command: 'ttsTrack',
      eventType,
      input
    });
  }

  function trackSession(durationMs) {
    if (!session || durationMs < MINIMUM_SESSION_MS) {
      return;
    }
    postTrack('audiobook_session', {
      bookTitle: session.bookTitle,
      chapterUrl: session.chapterUrl,
      chapterTitle: session.chapterTitle,
      source: session.source,
      voice: session.voice,
      rate: session.rate,
      durationMs
    });
  }

  function accountPlayingTime() {
    if (playStartedAt === undefined) {
      return;
    }
    const elapsedMs = Math.max(0, Date.now() - playStartedAt);
    listeningMs += elapsedMs;
    if (quotaRemainingMs !== undefined) {
      quotaRemainingMs = Math.max(0, quotaRemainingMs - elapsedMs);
    }
    playStartedAt = Date.now();
  }

  function beginPlayingAccounting() {
    if (playStartedAt === undefined) {
      playStartedAt = Date.now();
    }
  }

  function pausePlayingAccounting() {
    accountPlayingTime();
    playStartedAt = undefined;
  }

  function flushListeningSession() {
    if (!session) {
      listeningMs = 0;
      playStartedAt = undefined;
      return;
    }
    accountPlayingTime();
    trackSession(listeningMs);
    listeningMs = 0;
    if (audioActivelyPlaying) {
      playStartedAt = Date.now();
    } else {
      playStartedAt = undefined;
    }
  }

  function resetListeningAccounting() {
    listeningMs = 0;
    playStartedAt = undefined;
    audioActivelyPlaying = false;
  }

  function setStatus(text, isError = false) {
    statusElement.textContent = text;
    statusElement.classList.toggle('is-error', isError);
  }

  function setToggle(text, disabled) {
    toggleButton.textContent = text;
    toggleButton.disabled = Boolean(disabled);
  }

  function setRetry(visible) {
    retryButton.hidden = !visible;
  }

  function syncQuotaFromPlan(plan) {
    const value = plan?.audiobookRemainingMs;
    if (value === null || value === undefined) {
      return;
    }
    const serverRemainingMs = Math.max(0, Math.round(Number(value)));
    if (!Number.isFinite(serverRemainingMs)) {
      return;
    }
    quotaRemainingMs =
      quotaRemainingMs === undefined
        ? serverRemainingMs
        : Math.min(quotaRemainingMs, serverRemainingMs);
  }

  function renderChapterTitle() {
    chapterElement.textContent = session?.chapterTitle || '尚未选择章节';
  }

  function currentPlanDuration() {
    const segments = session?.currentPlan?.segments;
    if (!Array.isArray(segments) || !segments.length) {
      return 0;
    }
    const last = segments[segments.length - 1];
    return Math.max(0, Number(last.startMs) + Number(last.durationMs) || 0);
  }

  function renderProgress(elapsedMs, totalMs) {
    const duration = Math.max(0, Number(totalMs) || 0);
    const elapsed = Math.max(0, Math.min(duration, Number(elapsedMs) || 0));
    const percent = duration > 0 ? (elapsed / duration) * 100 : 0;
    if (progressElement) {
      progressElement.max = 100;
      progressElement.value = percent;
    }
    if (timeElement) {
      timeElement.textContent = `${formatTime(elapsed)} / ${formatTime(duration)}`;
    }
  }

  function renderCurrentProgress() {
    const plan = session?.currentPlan;
    const segments = plan?.segments;
    const segment = Array.isArray(segments) ? segments[session.segmentIndex] : undefined;
    if (!segment) {
      renderProgress(0, 0);
      return;
    }
    const currentTimeMs = Number.isFinite(audio.currentTime) ? audio.currentTime * 1000 : 0;
    renderProgress(Number(segment.startMs) + currentTimeMs, currentPlanDuration());
  }

  function setVoicePlaceholder(text, disabled = true) {
    voiceSelect.replaceChildren();
    const option = document.createElement('option');
    option.value = '';
    option.textContent = text;
    voiceSelect.append(option);
    voiceSelect.disabled = disabled;
  }

  function preferredVoiceId(catalog) {
    const saved = readPreference('xiaoxiaoshuo.audiobookVoice');
    const voiceIds = new Set((catalog.voices || []).map((voice) => voice.id));
    return voiceIds.has(saved) ? saved : catalog.defaultVoiceId || catalog.voices?.[0]?.id || '';
  }

  function markSelectedVoice() {
    [...voiceSelect.children].forEach((option) => {
      const label = String(option.textContent || '').replace(/^✓\s*/, '');
      option.textContent = option.value === voiceSelect.value ? `✓ ${label}` : label;
    });
  }

  function populateVoiceOptions(catalog) {
    const previousValue = voiceSelect.value || readPreference('xiaoxiaoshuo.audiobookVoice');
    voiceSelect.replaceChildren();
    (catalog.voices || []).forEach((voice) => {
      const option = document.createElement('option');
      option.value = voice.id;
      option.textContent = voice.label
        ? `${voice.label} · ${voice.description || voice.gender || ''}`
        : voice.id;
      voiceSelect.append(option);
    });
    const voiceIds = new Set((catalog.voices || []).map((voice) => voice.id));
    voiceSelect.value = voiceIds.has(previousValue)
      ? previousValue
      : catalog.defaultVoiceId || catalog.voices?.[0]?.id || '';
    voiceSelect.disabled = !voiceSelect.value;
    markSelectedVoice();
  }

  async function ensureVoices() {
    if (voicesCatalog) {
      return voicesCatalog;
    }
    if (!voicesPromise) {
      voicesPromise = sendRequest('ttsVoices')
        .then((catalog) => {
          if (!catalog || !Array.isArray(catalog.voices) || !catalog.voices.length) {
            throw new Error('服务器暂未提供可用音色。');
          }
          voicesCatalog = catalog;
          populateVoiceOptions(catalog);
          return catalog;
        })
        .finally(() => {
          voicesPromise = undefined;
        });
    }
    return voicesPromise;
  }

  function describeError(error, fallbackType) {
    const status = Number(error?.status) || 0;
    const message = String(error?.message || '');
    if (status === 403 || /权限|试用.*结束|未开通/.test(message)) {
      return {
        type: 'permission',
        message: message || '当前账号没有听书权限。'
      };
    }
    if (status === 401) {
      return {
        type: 'authentication',
        message: message || '登录状态已失效，请重新打开插件。'
      };
    }
    if (/timeout|超时/i.test(`${error?.name || ''} ${message}`)) {
      return {
        type: 'timeout',
        message: message || '语音合成超时，请稍后重试。'
      };
    }
    if (/fetch|network|econn|socket|连接/i.test(`${error?.name || ''} ${message}`)) {
      return {
        type: 'network',
        message: '网络连接中断，请检查网络后重试。'
      };
    }
    return {
      type: fallbackType,
      message: message || '语音合成失败，请稍后重试。'
    };
  }

  function trackError(errorType, message) {
    if (!session) {
      return;
    }
    postTrack('audiobook_error', {
      bookTitle: session.bookTitle,
      chapterUrl: session.chapterUrl,
      chapterTitle: session.chapterTitle,
      source: session.source,
      voice: session.voice,
      rate: session.rate,
      errorType,
      errorMessage: message
    });
  }

  function showPlayer() {
    player.hidden = false;
  }

  function hidePlayer() {
    player.hidden = true;
  }

  function releaseAudioSource() {
    loadVersion += 1;
    clearBufferWatchdog();
    audioActivelyPlaying = false;
    suppressAudioEvents = true;
    try {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
    } finally {
      suppressAudioEvents = false;
    }
  }

  function clearBufferWatchdog() {
    if (session?.bufferTimer !== undefined) {
      window.clearTimeout(session.bufferTimer);
      session.bufferTimer = undefined;
    }
  }

  function armBufferWatchdog(targetSession, token) {
    clearBufferWatchdog();
    targetSession.bufferTimer = window.setTimeout(() => {
      if (!isCurrentSession(targetSession) || token !== loadVersion) {
        return;
      }
      const segment = targetSession.currentPlan?.segments?.[targetSession.segmentIndex];
      if (segment && audio.readyState < 3) {
        handleAudioFailure(token, segment);
      }
    }, BUFFER_TIMEOUT_MS);
  }

  function abortPrefetch() {
    session?.prefetchController?.abort();
    if (session) {
      session.prefetchController = undefined;
    }
  }

  function clearSession(hide = true) {
    if (session) {
      flushListeningSession();
    }
    abortPrefetch();
    cancelPendingRequests();
    releaseAudioSource();
    session = undefined;
    resetListeningAccounting();
    setRetry(false);
    renderProgress(0, 0);
    if (hide) {
      hidePlayer();
    }
  }

  function requestSynthesis(targetSession, absoluteOffset) {
    return sendRequest('ttsSynthesize', {
      input: {
        chapterUrl: targetSession.chapterUrl,
        absoluteOffset: Math.max(0, Math.round(Number(absoluteOffset) || 0)),
        maxCharacters: MAX_CHARACTERS,
        rate: Number(targetSession.rate),
        voice: targetSession.voice,
        bookTitle: targetSession.bookTitle
      }
    });
  }

  function validatePlan(plan, expectedOffset) {
    if (!plan || !Array.isArray(plan.segments) || !plan.segments.length) {
      throw new Error('服务器未返回可播放的音频。');
    }
    if (
      !Number.isInteger(Number(plan.startOffset)) ||
      !Number.isInteger(Number(plan.endOffset)) ||
      !Number.isFinite(Number(expectedOffset))
    ) {
      throw new Error('服务器返回的听书文本位置无效。');
    }
    syncQuotaFromPlan(plan);
    return plan;
  }

  function prefetchNextSegment(targetSession, plan, nextIndex) {
    abortPrefetch();
    const segment = plan.segments[nextIndex];
    if (!segment || typeof window.fetch !== 'function') {
      return;
    }
    const controller = new AbortController();
    targetSession.prefetchController = controller;
    window
      .fetch(segment.url, {
        mode: 'no-cors',
        credentials: 'omit',
        cache: 'force-cache',
        signal: controller.signal
      })
      .then((response) => response.arrayBuffer())
      .catch(() => undefined)
      .finally(() => {
        if (targetSession.prefetchController === controller) {
          targetSession.prefetchController = undefined;
        }
      });
  }

  function prefetchNextPlan(targetSession, plan) {
    if (!plan.hasMore || targetSession.nextPlan || targetSession.nextPlanPromise) {
      return;
    }
    const expectedOffset = Number(plan.endOffset);
    targetSession.nextPlanError = undefined;
    targetSession.nextPlanPromise = requestSynthesis(targetSession, expectedOffset)
      .then((nextPlan) => {
        if (!isCurrentSession(targetSession)) {
          return undefined;
        }
        targetSession.nextPlan = validatePlan(nextPlan, expectedOffset);
        return targetSession.nextPlan;
      })
      .catch((error) => {
        if (!isAbortError(error) && isCurrentSession(targetSession)) {
          targetSession.nextPlanError = error;
        }
        return undefined;
      })
      .finally(() => {
        targetSession.nextPlanPromise = undefined;
      });
  }

  async function handleAudioFailure(token, segment, cause) {
    if (!session || token !== loadVersion || session.failureVersion === token) {
      return;
    }
    session.failureVersion = token;
    const targetSession = session;
    audioActivelyPlaying = false;
    pausePlayingAccounting();
    flushListeningSession();
    playStartedAt = undefined;
    const failedAtMs = Number(segment.startMs) + (Number(audio.currentTime) || 0) * 1000;
    const retryOffset = resolveOffset(targetSession.currentPlan, failedAtMs, false);
    releaseAudioSource();
    setStatus('音频加载失败，正在检查…');
    setToggle('继续', true);

    let probeStatus = 0;
    let probeFailed = false;
    try {
      const result = await sendRequest('ttsProbeAudio', {
        url: segment.url
      });
      probeStatus = Number(result?.status) || 0;
    } catch (error) {
      if (!isCurrentSession(targetSession) || isAbortError(error)) {
        return;
      }
      probeFailed = true;
    }
    if (!isCurrentSession(targetSession)) {
      return;
    }

    let errorType = 'audio_load';
    let message = '音频加载失败，请重试。';
    if ([401, 403, 404, 410].includes(probeStatus)) {
      errorType = 'audio_expired';
      message = '音频地址已过期，请重试。';
    } else if (probeFailed || cause?.name === 'NotSupportedError') {
      errorType = cause?.name === 'NotSupportedError' && !probeFailed ? 'audio_decode' : 'network';
      message =
        errorType === 'network' ? '网络连接中断，请检查网络后重试。' : '音频无法播放，请重试。';
    }
    targetSession.errorState = {
      type: errorType,
      message,
      offset: retryOffset
    };
    setStatus(message, true);
    setRetry(true);
    setToggle('继续', true);
    trackError(errorType, message);
  }

  async function loadSegment(targetSession, index, { autoplay, startMs = 0 }) {
    const plan = targetSession.currentPlan;
    const segment = plan?.segments?.[index];
    if (!segment) {
      throw new Error('当前文本片段没有可播放的音频。');
    }
    if (quotaRemainingMs !== undefined && quotaRemainingMs <= 0) {
      markQuotaExhausted();
      return;
    }
    releaseAudioSource();
    const token = ++loadVersion;
    targetSession.segmentIndex = index;
    targetSession.desiredAutoplay = Boolean(autoplay);
    targetSession.errorState = undefined;
    audio.src = segment.url;
    audio.load();
    if (autoplay) {
      armBufferWatchdog(targetSession, token);
    }
    if (startMs > Number(segment.startMs)) {
      audio.addEventListener(
        'loadedmetadata',
        () => {
          if (isCurrentSession(targetSession) && token === loadVersion) {
            audio.currentTime = Math.max(0, (startMs - Number(segment.startMs)) / 1000);
          }
        },
        { once: true }
      );
    }
    renderProgress(Number(segment.startMs), currentPlanDuration());
    prefetchNextSegment(targetSession, plan, index + 1);
    if (!autoplay) {
      setStatus('已暂停');
      setToggle('继续', false);
      return;
    }

    setStatus('正在缓冲…');
    setToggle('暂停', false);
    try {
      await audio.play();
    } catch (error) {
      if (!isCurrentSession(targetSession) || token !== loadVersion || isAbortError(error)) {
        return;
      }
      if (error?.name === 'NotAllowedError') {
        targetSession.desiredAutoplay = false;
        setStatus('请在播放器中点击“继续”。');
        setToggle('继续', false);
        return;
      }
      await handleAudioFailure(token, segment, error);
    }
  }

  async function beginPlan(targetSession, absoluteOffset, autoplay) {
    pausePlayingAccounting();
    trackSession(listeningMs);
    listeningMs = 0;
    playStartedAt = undefined;
    targetSession.operation += 1;
    const operation = targetSession.operation;
    targetSession.requestedOffset = Math.max(0, Math.round(Number(absoluteOffset) || 0));
    targetSession.currentPlan = undefined;
    targetSession.nextPlan = undefined;
    targetSession.nextPlanPromise = undefined;
    targetSession.nextPlanError = undefined;
    targetSession.errorState = undefined;
    targetSession.completed = false;
    abortPrefetch();
    cancelPendingRequests();
    releaseAudioSource();
    setRetry(false);
    setToggle('继续', true);
    renderProgress(0, 0);
    setStatus('正在合成语音…');

    try {
      const plan = validatePlan(
        await requestSynthesis(targetSession, targetSession.requestedOffset),
        targetSession.requestedOffset
      );
      if (!isCurrentSession(targetSession) || operation !== targetSession.operation) {
        return;
      }
      targetSession.currentPlan = plan;
      targetSession.nextPlan = undefined;
      targetSession.nextPlanError = undefined;
      await loadSegment(targetSession, 0, { autoplay });
      if (isCurrentSession(targetSession) && operation === targetSession.operation) {
        prefetchNextPlan(targetSession, plan);
      }
    } catch (error) {
      if (
        !isCurrentSession(targetSession) ||
        operation !== targetSession.operation ||
        isAbortError(error)
      ) {
        return;
      }
      const descriptor = describeError(error, 'synthesis');
      targetSession.errorState = {
        ...descriptor,
        offset: targetSession.requestedOffset
      };
      setStatus(descriptor.message, true);
      setRetry(true);
      setToggle('继续', true);
      trackError(descriptor.type, descriptor.message);
    }
  }

  async function consumeNextPlan(targetSession) {
    if (targetSession.nextPlan) {
      const plan = targetSession.nextPlan;
      targetSession.nextPlan = undefined;
      return plan;
    }
    if (targetSession.nextPlanPromise) {
      setStatus('正在准备下一段…');
      const plan = await targetSession.nextPlanPromise;
      if (plan) {
        targetSession.nextPlan = undefined;
        return plan;
      }
    }
    if (targetSession.nextPlanError) {
      return undefined;
    }
    return undefined;
  }

  async function finishChapter(targetSession) {
    pausePlayingAccounting();
    flushListeningSession();
    if (!targetSession.nextUrl) {
      targetSession.completed = true;
      targetSession.desiredAutoplay = false;
      releaseAudioSource();
      setStatus('本章已播放完毕');
      setToggle('重播', false);
      return;
    }

    const nextUrl = targetSession.nextUrl;
    targetSession.chapterUrl = nextUrl;
    targetSession.chapterTitle = '下一章';
    targetSession.nextUrl = '';
    targetSession.currentPlan = undefined;
    targetSession.nextPlan = undefined;
    targetSession.operation += 1;
    renderChapterTitle();
    renderProgress(0, 0);
    setStatus('正在进入下一章…');
    vscode.postMessage({
      command: 'openAudiobookChapter',
      url: nextUrl
    });
    await beginPlan(targetSession, 0, true);
  }

  async function handleSegmentEnded(token) {
    if (!session || token !== loadVersion || session.transitioning) {
      return;
    }
    const targetSession = session;
    session.transitioning = true;
    try {
      const plan = targetSession.currentPlan;
      const nextIndex = targetSession.segmentIndex + 1;
      if (plan.segments[nextIndex]) {
        await loadSegment(targetSession, nextIndex, { autoplay: true });
        return;
      }
      if (plan.hasMore) {
        setStatus('正在准备下一段…');
        let nextPlan = await consumeNextPlan(targetSession);
        if (!nextPlan && isCurrentSession(targetSession)) {
          try {
            nextPlan = validatePlan(
              await requestSynthesis(targetSession, plan.endOffset),
              plan.endOffset
            );
          } catch (error) {
            if (!isAbortError(error)) {
              const descriptor = describeError(error, 'synthesis');
              targetSession.errorState = {
                ...descriptor,
                offset: plan.endOffset
              };
              setStatus(descriptor.message, true);
              setRetry(true);
              setToggle('继续', true);
              trackError(descriptor.type, descriptor.message);
            }
            return;
          }
        }
        if (!isCurrentSession(targetSession) || !nextPlan) {
          return;
        }
        targetSession.currentPlan = nextPlan;
        targetSession.nextPlan = undefined;
        targetSession.nextPlanError = undefined;
        await loadSegment(targetSession, 0, { autoplay: true });
        if (isCurrentSession(targetSession)) {
          prefetchNextPlan(targetSession, nextPlan);
        }
        return;
      }
      await finishChapter(targetSession);
    } finally {
      if (isCurrentSession(targetSession)) {
        targetSession.transitioning = false;
      }
    }
  }

  function currentPlaybackOffset() {
    if (!session) {
      return 0;
    }
    if (session.errorState) {
      return session.errorState.offset;
    }
    const plan = session.currentPlan;
    const segment = plan?.segments?.[session.segmentIndex];
    if (!plan || !segment) {
      return session.requestedOffset || 0;
    }
    const elapsedMs = Number(segment.startMs) + (Number(audio.currentTime) || 0) * 1000;
    return resolveOffset(plan, elapsedMs, false);
  }

  function markQuotaExhausted() {
    if (!session || quotaRemainingMs === undefined || quotaRemainingMs > 0) {
      return false;
    }
    if (session.errorState?.type === 'permission') {
      return true;
    }
    const targetSession = session;
    audioActivelyPlaying = false;
    pausePlayingAccounting();
    flushListeningSession();
    clearBufferWatchdog();
    targetSession.desiredAutoplay = false;
    suppressAudioEvents = true;
    try {
      audio.pause();
    } finally {
      suppressAudioEvents = false;
    }
    const message = '听书时长已用完，请重新开通后继续收听。';
    targetSession.errorState = {
      type: 'permission',
      message,
      offset: currentPlaybackOffset()
    };
    setStatus(message, true);
    setRetry(true);
    setToggle('继续', true);
    trackError('permission', message);
    return true;
  }

  async function restartAtCurrentOptions(autoplay) {
    if (!session) {
      return;
    }
    const offset = currentPlaybackOffset();
    await beginPlan(session, offset, autoplay);
  }

  async function start(context, offset) {
    clearSession(false);
    quotaRemainingMs = undefined;
    session = {
      chapterUrl: String(context.chapterUrl || ''),
      chapterTitle: String(context.chapterTitle || ''),
      bookTitle: String(context.bookTitle || ''),
      source: String(context.source || ''),
      bookKey: String(context.bookKey || ''),
      nextUrl: String(context.nextUrl || ''),
      rate: Number(rateSelect.value) || 1,
      voice: '',
      operation: 0,
      segmentIndex: 0,
      requestedOffset: 0,
      desiredAutoplay: true,
      completed: false
    };
    const targetSession = session;
    resetListeningAccounting();
    showPlayer();
    renderChapterTitle();
    setRetry(false);
    setToggle('继续', true);
    renderProgress(0, 0);
    setStatus('正在检查听书权限…');

    try {
      const catalog = await ensureVoices();
      if (!isCurrentSession(targetSession)) {
        return;
      }
      targetSession.voice = preferredVoiceId(catalog);
      voiceSelect.value = targetSession.voice;
      targetSession.rate = Number(rateSelect.value) || 1;
      postTrack('audiobook_start', {
        bookTitle: targetSession.bookTitle,
        chapterUrl: targetSession.chapterUrl,
        chapterTitle: targetSession.chapterTitle,
        source: targetSession.source,
        voice: targetSession.voice,
        rate: targetSession.rate
      });
      await beginPlan(targetSession, offset, true);
    } catch (error) {
      if (!isCurrentSession(targetSession) || isAbortError(error)) {
        return;
      }
      const descriptor = describeError(error, 'voices');
      targetSession.errorState = {
        ...descriptor,
        offset: Math.max(0, Number(offset) || 0)
      };
      setVoicePlaceholder(descriptor.type === 'permission' ? '暂无可用音色' : '音色加载失败', true);
      setStatus(descriptor.message, true);
      setRetry(true);
      setToggle('继续', true);
      trackError(descriptor.type, descriptor.message);
    }
  }

  async function retry() {
    if (!session || !session.errorState) {
      return;
    }
    const targetSession = session;
    const offset = targetSession.errorState.offset;
    if (quotaRemainingMs === 0) {
      quotaRemainingMs = undefined;
    }
    targetSession.errorState = undefined;
    setRetry(false);
    try {
      if (!voicesCatalog) {
        const catalog = await ensureVoices();
        if (!isCurrentSession(targetSession)) {
          return;
        }
        targetSession.voice = preferredVoiceId(catalog);
        voiceSelect.value = targetSession.voice;
      }
      targetSession.rate = Number(rateSelect.value) || 1;
      await beginPlan(targetSession, offset, true);
    } catch (error) {
      if (!isCurrentSession(targetSession) || isAbortError(error)) {
        return;
      }
      const descriptor = describeError(error, 'voices');
      targetSession.errorState = { ...descriptor, offset };
      setStatus(descriptor.message, true);
      setRetry(true);
      setToggle('继续', true);
      trackError(descriptor.type, descriptor.message);
    }
  }

  function stop() {
    clearSession(true);
  }

  function togglePlayback() {
    if (!session) {
      return;
    }
    if (session.completed) {
      beginPlan(session, 0, true);
      return;
    }
    if (!session.currentPlan || !audio.src) {
      return;
    }
    if (quotaRemainingMs !== undefined && quotaRemainingMs <= 0) {
      markQuotaExhausted();
      return;
    }
    if (!audio.paused) {
      audio.pause();
      session.desiredAutoplay = false;
      return;
    }
    session.desiredAutoplay = true;
    const segment = session.currentPlan.segments[session.segmentIndex];
    const token = loadVersion;
    setStatus('正在缓冲…');
    setToggle('暂停', false);
    audio.play().catch(async (error) => {
      if (!isCurrentSession(session) || token !== loadVersion || isAbortError(error)) {
        return;
      }
      if (error?.name === 'NotAllowedError') {
        session.desiredAutoplay = false;
        setStatus('请在播放器中点击“继续”。');
        setToggle('继续', false);
        return;
      }
      await handleAudioFailure(token, segment, error);
    });
  }

  audio.addEventListener('playing', () => {
    if (!session || suppressAudioEvents) {
      return;
    }
    session.desiredAutoplay = true;
    audioActivelyPlaying = true;
    clearBufferWatchdog();
    beginPlayingAccounting();
    setStatus('正在播放');
    setToggle('暂停', false);
  });

  audio.addEventListener('pause', () => {
    if (!session || suppressAudioEvents || audio.ended) {
      return;
    }
    audioActivelyPlaying = false;
    pausePlayingAccounting();
    flushListeningSession();
    if (markQuotaExhausted()) {
      return;
    }
    clearBufferWatchdog();
    session.desiredAutoplay = false;
    setStatus('已暂停');
    setToggle('继续', false);
  });

  audio.addEventListener('waiting', () => {
    if (!session || suppressAudioEvents) {
      return;
    }
    audioActivelyPlaying = false;
    pausePlayingAccounting();
    if (markQuotaExhausted()) {
      return;
    }
    armBufferWatchdog(session, loadVersion);
    setStatus('正在缓冲…');
  });

  audio.addEventListener('timeupdate', () => {
    if (session && !suppressAudioEvents) {
      accountPlayingTime();
      if (markQuotaExhausted()) {
        return;
      }
      renderCurrentProgress();
    }
  });

  audio.addEventListener('ended', () => {
    if (!session || suppressAudioEvents) {
      return;
    }
    audioActivelyPlaying = false;
    pausePlayingAccounting();
    if (markQuotaExhausted()) {
      return;
    }
    handleSegmentEnded(loadVersion);
  });

  audio.addEventListener('error', () => {
    if (!session || suppressAudioEvents) {
      return;
    }
    const segment = session.currentPlan?.segments?.[session.segmentIndex];
    if (segment) {
      handleAudioFailure(loadVersion, segment);
    }
  });

  toggleButton.addEventListener('click', togglePlayback);
  stopButton.addEventListener('click', stop);
  retryButton.addEventListener('click', retry);
  rateSelect.addEventListener('change', () => {
    const rate = Number(rateSelect.value);
    if (!AUDIO_RATES.includes(String(rate))) {
      return;
    }
    writePreference('xiaoxiaoshuo.audiobookRate', rate);
    if (session) {
      session.rate = rate;
      restartAtCurrentOptions(session.desiredAutoplay);
    }
  });
  voiceSelect.addEventListener('change', () => {
    if (!voiceSelect.value) {
      return;
    }
    markSelectedVoice();
    writePreference('xiaoxiaoshuo.audiobookVoice', voiceSelect.value);
    if (session) {
      session.voice = voiceSelect.value;
      restartAtCurrentOptions(session.desiredAutoplay);
    }
  });

  const savedRate = readPreference('xiaoxiaoshuo.audiobookRate');
  if (AUDIO_RATES.includes(savedRate)) {
    rateSelect.value = savedRate;
  }

  window.setInterval(() => {
    if (session) {
      flushListeningSession();
    }
  }, 60 * 1000);

  window.addEventListener('message', (event) => {
    const message = event.data;
    if (!message || message.command !== 'ttsResponse') {
      return;
    }
    const pending = pendingRequests.get(message.requestId);
    if (!pending) {
      return;
    }
    pendingRequests.delete(message.requestId);
    if (message.ok) {
      pending.resolve(message.data);
      return;
    }
    const error = new Error(message.error?.message || '听书请求失败。');
    error.name = message.error?.name || 'Error';
    error.status = Number(message.error?.status) || 0;
    error.code = Number(message.error?.code) || 0;
    pending.reject(error);
  });

  return {
    start,
    stop,
    onPageUpdate(state) {
      if (!session) {
        return;
      }
      const context = state?.audiobookContext;
      if (context?.bookKey && session.bookKey && context.bookKey !== session.bookKey) {
        clearSession(true);
        return;
      }
      if (context?.chapterUrl && context.chapterUrl === session.chapterUrl) {
        session.chapterTitle = context.chapterTitle || session.chapterTitle;
        session.nextUrl = String(context.nextUrl || '');
        renderChapterTitle();
      }
    }
  };
}

module.exports = {
  formatPlaybackTime,
  installAudiobookPlayer,
  resolvePlaybackOffset
};
