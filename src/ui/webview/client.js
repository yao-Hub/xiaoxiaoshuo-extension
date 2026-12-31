const { escapeAttribute } = require('../../core/html');
const {
  formatPlaybackTime,
  installAudiobookPlayer,
  resolvePlaybackOffset
} = require('../../audiobook/player');

const CLIENT_SCRIPT = String.raw`
    const state = __SAFE_STATE__;
    const address = document.getElementById('address');
    let suggestions = document.getElementById('searchSuggestions');
    const suggestionsHost = document.getElementById('searchSuggestionsHost');
    const toolbar = document.getElementById('toolbar');
    const back = document.getElementById('back');
    const forward = document.getElementById('forward');
    const refresh = document.getElementById('refresh');
    const historyToggle = document.getElementById('historyToggle');
    const bookshelfToggle = document.getElementById('bookshelfToggle');
    const accountToggle = document.getElementById('accountToggle');
    const toast = document.getElementById('toast');
    const progressElement = document.querySelector('.loading-progress');
    const progressBar = document.querySelector('.loading-progress-bar');
    const readerShell = document.querySelector('.reader-shell');

    address.type = 'text';
    address.placeholder = '输入书名或地址';
    address.value = state.value || '';
    restoreFontSize();
    state.account = state.account || { loggedIn: false };
    syncBackButton();
    syncForwardButton();

    address.addEventListener('focus', () => showSearchSuggestions(true));
    address.addEventListener('click', () => showSearchSuggestions(true));
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        showSearchSuggestions(false);
      }
    });
    document.addEventListener('click', (event) => {
      if (suggestions && !suggestions.contains(event.target) && event.target !== address) {
        showSearchSuggestions(false);
      }
    });
    toolbar.addEventListener('submit', (event) => {
      event.preventDefault();
      hideToast();
      vscode.postMessage({
        command: 'load',
        value: address.value
      });
    });

    address.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        toolbar.requestSubmit();
      }
    });

    back.addEventListener('click', () => {
      vscode.postMessage({ command: 'back' });
    });

    forward.addEventListener('click', () => {
      vscode.postMessage({ command: 'forward' });
    });

    refresh.addEventListener('click', () => {
      vscode.postMessage({ command: 'refresh' });
    });

    historyToggle.addEventListener('click', () => {
      vscode.postMessage({ command: 'history' });
    });

    bookshelfToggle.addEventListener('click', () => {
      vscode.postMessage({ command: 'bookshelf' });
    });

    accountToggle.addEventListener('click', () => {
      vscode.postMessage({ command: 'account' });
    });

    document.addEventListener('submit', (event) => {
      const form = event.target && event.target.closest ? event.target.closest('#loginForm') : null;
      if (!form) {
        return;
      }
      event.preventDefault();
      const username = String(form.querySelector('#loginUsername')?.value || '').trim();
      const password = String(form.querySelector('#loginPassword')?.value || '');
      const submit = form.querySelector('#loginSubmit');
      const status = form.querySelector('#loginStatus');
      if (!username || !password) {
        if (status) {
          status.textContent = '请输入账号和密码。';
          status.classList.add('is-error');
        }
        return;
      }
      if (submit) {
        submit.disabled = true;
        submit.textContent = '正在登录…';
      }
      if (status) {
        status.textContent = '正在验证账号…';
        status.classList.remove('is-error');
      }
      vscode.postMessage({ command: 'login', username, password });
    });

    document.addEventListener('click', (event) => {
      const syncHistoryTarget = event.target && event.target.closest ? event.target.closest('[data-sync-history]') : null;
      if (syncHistoryTarget) {
        event.preventDefault();
        syncHistoryTarget.disabled = true;
        syncHistoryTarget.textContent = '正在同步…';
        vscode.postMessage({ command: 'syncHistory' });
        return;
      }

      const logoutTarget = event.target && event.target.closest ? event.target.closest('[data-logout-account]') : null;
      if (logoutTarget) {
        event.preventDefault();
        logoutTarget.disabled = true;
        vscode.postMessage({ command: 'logout' });
        return;
      }

      const removeBookshelfTarget = event.target && event.target.closest ? event.target.closest('[data-remove-bookshelf]') : null;
      if (removeBookshelfTarget) {
        event.preventDefault();
        vscode.postMessage({
          command: 'removeBookshelf',
          key: removeBookshelfTarget.getAttribute('data-remove-bookshelf') || ''
        });
        return;
      }

      const uploadLocalTarget = event.target && event.target.closest ? event.target.closest('[data-upload-local-novel]') : null;
      if (uploadLocalTarget) {
        event.preventDefault();
        vscode.postMessage({ command: 'uploadLocalNovel' });
        return;
      }

      const localBookTarget = event.target && event.target.closest ? event.target.closest('[data-open-local-book]') : null;
      if (localBookTarget) {
        event.preventDefault();
        hideToast();
        vscode.postMessage({
          command: 'openLocalBook',
          id: localBookTarget.getAttribute('data-open-local-book') || ''
        });
        return;
      }

      const localCatalogTarget = event.target && event.target.closest ? event.target.closest('[data-open-local-catalog]') : null;
      if (localCatalogTarget) {
        event.preventDefault();
        hideToast();
        vscode.postMessage({
          command: 'openLocalBook',
          id: localCatalogTarget.getAttribute('data-open-local-catalog') || ''
        });
        return;
      }

      const localChapterTarget = event.target && event.target.closest ? event.target.closest('[data-open-local-chapter]') : null;
      if (localChapterTarget) {
        event.preventDefault();
        hideToast();
        vscode.postMessage({
          command: 'openLocalChapter',
          id: localChapterTarget.getAttribute('data-local-book-id') || '',
          index: localChapterTarget.getAttribute('data-open-local-chapter') || ''
        });
        return;
      }

      const addBookshelfTarget = event.target && event.target.closest ? event.target.closest('[data-add-bookshelf]') : null;
      if (addBookshelfTarget) {
        event.preventDefault();
        vscode.postMessage({ command: 'addBookshelf' });
        return;
      }

      const listenTarget = event.target && event.target.closest ? event.target.closest('[data-start-audiobook]') : null;
      if (listenTarget) {
        event.preventDefault();
        if (!state.audiobookContext || !state.audiobookContext.chapterUrl) {
          showToast('当前章节暂不可播放。');
          return;
        }
        if (!state.account?.loggedIn) {
          vscode.postMessage({ command: 'loginRequired' });
          return;
        }
        audiobook.start(state.audiobookContext, getAudiobookStartOffset());
        return;
      }

      const manageToggle = event.target && event.target.closest ? event.target.closest('[data-toggle-history-management]') : null;
      if (manageToggle) {
        event.preventDefault();
        const view = manageToggle.closest('.history-view');
        const actions = view.querySelector('.history-manage-actions');
        const managing = !view.classList.contains('is-managing');
        view.classList.toggle('is-managing', managing);
        actions.hidden = !managing;
        manageToggle.textContent = managing ? '完成' : '管理';
        view.querySelectorAll('[data-history-select]').forEach((checkbox) => {
          checkbox.checked = false;
        });
        return;
      }

      const selectAllTarget = event.target && event.target.closest ? event.target.closest('[data-select-all-history]') : null;
      if (selectAllTarget) {
        event.preventDefault();
        const checkboxes = [...document.querySelectorAll('[data-history-select]')];
        const shouldSelect = checkboxes.some((checkbox) => !checkbox.checked);
        checkboxes.forEach((checkbox) => {
          checkbox.checked = shouldSelect;
        });
        selectAllTarget.textContent = shouldSelect ? '取消全选' : '全选';
        return;
      }

      const deleteSelectedTarget = event.target && event.target.closest ? event.target.closest('[data-delete-selected-history]') : null;
      if (deleteSelectedTarget) {
        event.preventDefault();
        const selected = [...document.querySelectorAll('[data-history-select]:checked')].map((checkbox) => checkbox.value);
        if (!selected.length) {
          showToast('请先选择要删除的历史。');
          return;
        }
        vscode.postMessage({ command: 'deleteReadingHistoryItems', urls: selected });
        return;
      }

      const clearReadingTarget = event.target && event.target.closest ? event.target.closest('[data-clear-reading-history]') : null;
      if (clearReadingTarget) {
        event.preventDefault();
        vscode.postMessage({ command: 'clearReadingHistory' });
        return;
      }

      const deleteTarget = event.target && event.target.closest ? event.target.closest('[data-delete-search-query]') : null;
      if (deleteTarget) {
        event.preventDefault();
        const query = deleteTarget.getAttribute('data-delete-search-query') || '';
        const row = deleteTarget.closest('.suggestion-row');
        if (row) {
          row.remove();
        }
        const remaining = suggestions.querySelectorAll('.suggestion-row').length;
        if (!remaining) {
          showSearchSuggestions(false);
        }
        vscode.postMessage({ command: 'deleteSearchHistory', query });
        return;
      }

      const clearTarget = event.target && event.target.closest ? event.target.closest('[data-clear-search-history]') : null;
      if (clearTarget) {
        event.preventDefault();
        suggestions.querySelectorAll('.suggestion-row').forEach((row) => row.remove());
        clearTarget.remove();
        showSearchSuggestions(false);
        vscode.postMessage({ command: 'clearSearchHistory' });
        return;
      }

      const tocTarget = event.target && event.target.closest ? event.target.closest('[data-scroll-toc]') : null;
      if (tocTarget) {
        event.preventDefault();
        const tocSection = document.querySelector('.toc-section');
        if (tocSection) {
          tocSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
        return;
      }

      const backTarget = event.target && event.target.closest ? event.target.closest('[data-go-back]') : null;
      if (backTarget) {
        event.preventDefault();
        vscode.postMessage({ command: 'back' });
        return;
      }

      const searchTarget = event.target && event.target.closest ? event.target.closest('[data-search-query]') : null;
      if (searchTarget) {
        event.preventDefault();
        hideToast();
        vscode.postMessage({
          command: 'search',
          query: searchTarget.getAttribute('data-search-query') || ''
        });
        return;
      }

      const target = event.target && event.target.closest ? event.target.closest('[data-open-url]') : null;
      if (!target) {
        return;
      }

      const url = target.getAttribute('data-open-url');
      if (!url) {
        return;
      }

      if (target.classList.contains('history-page-link') && document.querySelector('.history-view.is-managing')) {
        event.preventDefault();
        const checkbox = target.closest('.history-page-row')?.querySelector('[data-history-select]');
        if (checkbox) {
          checkbox.checked = !checkbox.checked;
        }
        return;
      }

      if (target.classList.contains('item-link') || target.classList.contains('search-link') || target.classList.contains('catalog-start-button') || target.classList.contains('nav-button') || target.classList.contains('toc-link') || target.classList.contains('history-link') || target.classList.contains('history-page-link')) {
        event.preventDefault();
        hideToast();
        vscode.postMessage({
          command: 'openItem',
          url,
          readingUrl: target.getAttribute('data-reading-url') || '',
          title: target.getAttribute('data-item-title') || '',
          bookTitle: target.getAttribute('data-book-title') || '',
          catalogMissing: target.hasAttribute('data-catalog-missing'),
          openKind:
            target.classList.contains('search-link') ||
            target.classList.contains('nav-directory')
              ? 'catalog'
              : 'chapter'
        });
      }
    });

    window.addEventListener('message', (event) => {
      if (event.data && event.data.command === 'toast') {
        showToast(event.data.message);
        return;
      }

      if (event.data && event.data.command === 'accountState') {
        state.account = event.data.account || { loggedIn: false };
        syncAccountButton();
        return;
      }

      if (event.data && event.data.command === 'loginResult' && !event.data.ok) {
        const submit = document.getElementById('loginSubmit');
        const status = document.getElementById('loginStatus');
        if (submit) {
          submit.disabled = false;
          submit.textContent = '登录 / 注册';
        }
        if (status) {
          status.textContent = event.data.message || '登录失败，请稍后重试。';
          status.classList.add('is-error');
        }
        return;
      }

      if (event.data && event.data.command === 'accountSessionChanged') {
        audiobook.stop();
        if (event.data.reason === 'invalidated') {
          showToast('账号已在其他设备登录，已回到未登录状态。');
        }
        return;
      }

      if (event.data && event.data.command === 'historySyncDone') {
        const button = document.querySelector('[data-sync-history]');
        if (button) {
          button.disabled = false;
          button.textContent = state.account?.loggedIn ? '同步数据到云端' : '登录后同步';
        }
        return;
      }

      if (event.data && event.data.command === 'page' && event.data.page) {
        applyPageUpdate(event.data);
        return;
      }

      if (event.data && event.data.command === 'searchResults') {
        if (readerShell) {
          const scrollTop = readerShell.scrollTop;
          readerShell.innerHTML = event.data.html;
          readerShell.scrollTop = scrollTop;
        }
        if (event.data.complete && progressElement) {
          progressElement.hidden = true;
          if (progressBar) {
            progressBar.style.width = '3%';
          }
        }
        if (event.data.searchSuggestionsHtml && suggestionsHost) {
          suggestionsHost.innerHTML = event.data.searchSuggestionsHtml;
          suggestions = document.getElementById('searchSuggestions');
        }
        return;
      }

      if (event.data && event.data.command === 'bookshelfState') {
        const button = document.querySelector('[data-add-bookshelf]');
        if (button && event.data.added) {
          button.disabled = true;
          button.textContent = '已在书架';
        }
        return;
      }

      if (event.data && event.data.command === 'progress' && progressElement && progressBar) {
        progressElement.hidden = false;
        const percent = Math.max(0, Math.min(100, Number(event.data.percent) || 0));
        progressBar.style.width = percent + '%';
        progressElement.setAttribute('aria-valuenow', String(percent));
      }
    });

    function applyPageUpdate(data) {
      const page = data.page || {};
      Object.assign(state, data.state || {});
      document.body.className = 'page-' + (page.kind || '');
      document.title = page.title || '小小小说';
      address.value = state.value || '';
      syncBackButton();
      syncForwardButton();
      refresh.disabled = Boolean(page.refreshDisabled);
      if (readerShell) {
        readerShell.innerHTML = page.bodyHtml || '';
        readerShell.scrollTop = 0;
      }
      if (progressElement) {
        progressElement.hidden = !page.loading;
        progressElement.setAttribute('aria-valuenow', page.loading ? '3' : '0');
      }
      if (progressBar) {
        progressBar.style.width = '3%';
      }
      if (suggestionsHost) {
        suggestionsHost.innerHTML = data.searchSuggestionsHtml || '';
        suggestions = document.getElementById('searchSuggestions');
      }
      showSearchSuggestions(false);
      hideToast();
      if (audiobook && typeof audiobook.onPageUpdate === 'function') {
        audiobook.onPageUpdate(state);
      }
    }

    function getAudiobookStartOffset() {
      if (!readerShell) {
        return 0;
      }
      const paragraphs = [...document.querySelectorAll('.content p[data-content-offset]')];
      if (!paragraphs.length) {
        return 0;
      }
      const viewport = readerShell.getBoundingClientRect();
      const visible = paragraphs.find((paragraph) => {
        const rect = paragraph.getBoundingClientRect();
        return rect.bottom > viewport.top + 1 && rect.top < viewport.bottom;
      });
      const offset = Number(visible?.getAttribute('data-content-offset') || 0);
      return Number.isFinite(offset) ? Math.max(0, offset) : 0;
    }

    function syncBackButton() {
      back.disabled = !state.canGoBack;
    }

    function syncForwardButton() {
      forward.disabled = !state.canGoForward;
    }

    function syncAccountButton() {
      if (!accountToggle) {
        return;
      }
      const loggedIn = Boolean(state.account?.loggedIn);
      const title = loggedIn
        ? '当前账号：' + (state.account.username || '已登录')
        : '登录账号';
      accountToggle.title = title;
      accountToggle.setAttribute('aria-label', title);
      accountToggle.classList.toggle('is-authenticated', loggedIn);
    }

    function showSearchSuggestions(open) {
      if (!suggestions) {
        return;
      }
      suggestions.toggleAttribute('hidden', !open);
      suggestions.style.display = open ? 'block' : 'none';
    }

    function restoreFontSize() {
      const saved = Number(localStorage.getItem('novelFontSize') || 18);
      document.documentElement.style.setProperty('--novel-font-size', clampFontSize(saved) + 'px');
    }

    function clampFontSize(value) {
      return Math.max(14, Math.min(28, value));
    }

    function showToast(text) {
      toast.textContent = text;
      toast.style.display = 'block';
      window.setTimeout(hideToast, 3600);
    }

    function hideToast() {
      toast.textContent = '';
      toast.style.display = 'none';
    }

    syncAccountButton();
    vscode.postMessage({ command: 'ready' });
  `;

function renderClientScript(nonce, safeState) {
  const playerBootstrap = `
    const vscode = acquireVsCodeApi();
    const formatPlaybackTime = (${formatPlaybackTime.toString()});
    const resolvePlaybackOffset = (${resolvePlaybackOffset.toString()});
    const audiobook = (${installAudiobookPlayer.toString()})(window, {
      vscode,
      formatPlaybackTime,
      resolvePlaybackOffset
    });
  `;
  return `<script nonce="${escapeAttribute(nonce)}">${playerBootstrap}${CLIENT_SCRIPT.replace(
    '__SAFE_STATE__',
    () => safeState
  )}</script>`;
}

module.exports = { renderClientScript };
