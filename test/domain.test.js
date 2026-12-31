const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const {
  buildSearchMetadata,
  getReaderBookTitle,
  trackAudiobookEvent,
  trackLocalUpload
} = require('../src/analytics');
const {
  formatPlaybackTime,
  installAudiobookPlayer,
  resolvePlaybackOffset
} = require('../src/audiobook/player');
const { getSearchTitleScore, normalizeSearchText, searchBooks } = require('../src/search/service');
const { createServerApi, mapResolvedPage, normalizeTtsAudioUrl } = require('../src/server/client');
const { AccountSessionStore } = require('../src/account/session-store');
const { renderHomeHtml, renderPageHtml, renderPageUpdate } = require('../src/ui/renderer');
const { AudiobookRequestManager } = require('../src/sidebar/stores/audiobook-request-manager');
const { BookshelfStore } = require('../src/sidebar/stores/bookshelf-store');
const { HistoryStore } = require('../src/sidebar/stores/history-store');
const { LocalNovelStore } = require('../src/sidebar/stores/local-novel-store');
const { NavigationStore } = require('../src/sidebar/stores/navigation-store');
const { decodeNovel, splitNovelText } = require('../src/local-novel/parser');
const { isLikelyUrl, normalizeUrl, resolveUrl } = require('../src/core/url');

test('URL normalization accepts HTTP(S) and rejects unsafe schemes', () => {
  assert.deepEqual(normalizeUrl('example.com/book/1'), {
    ok: true,
    url: 'https://example.com/book/1'
  });
  assert.equal(normalizeUrl('javascript:alert(1)').ok, false);
  assert.equal(normalizeUrl('').ok, false);
  assert.equal(isLikelyUrl('https://example.com/book/1'), true);
  assert.equal(isLikelyUrl('完美世界'), false);
  assert.equal(
    resolveUrl('/chapter/2', 'https://example.com/book/1'),
    'https://example.com/chapter/2'
  );
});

test('search title normalization removes punctuation and site suffixes', () => {
  assert.equal(normalizeSearchText('《完美 世界》最新章节'), '完美世界');
});

test('search ranking prefers exact matches over partial matches', () => {
  const query = '完美世界';
  const exact = getSearchTitleScore('完美世界', query);
  const contained = getSearchTitleScore('从完美世界开始', query);
  const unrelated = getSearchTitleScore('盘龙', query);
  assert.ok(exact > contained);
  assert.ok(contained > unrelated);
});

test('search analytics includes queries, modes and source outcomes', () => {
  const metadata = buildSearchMetadata({
    query: '辰东',
    items: [
      { text: '圣墟', mode: 'app' },
      { text: '完美世界', mode: 'app', requiresMembership: true },
      { text: '神墓', mode: 'web' }
    ],
    groups: [
      {
        source: 'qimao',
        label: '七猫',
        items: [{}, { requiresMembership: true }],
        error: ''
      },
      { source: 'qidian', label: '起点', items: [], error: '请求超时' }
    ]
  });

  assert.equal(metadata.query, '辰东');
  assert.equal(metadata.resultCount, 3);
  assert.equal(metadata.freeResultCount, 2);
  assert.equal(metadata.filteredResultCount, 1);
  assert.equal(metadata.hasFreeFullBook, true);
  assert.deepEqual(metadata.searchModes, { app: 2, web: 1 });
  assert.equal(metadata.failedSourceCount, 1);
  assert.equal(metadata.sourceResults[0].freeResultCount, 1);
  assert.equal(metadata.sourceResults[0].filteredResultCount, 1);
  assert.equal(metadata.sourceResults[1].error, '请求超时');
});

test('search analytics does not mark a membership-only result as free', () => {
  const metadata = buildSearchMetadata({
    query: '付费作品',
    items: [{ text: '付费作品', requiresMembership: true }],
    groups: [
      {
        source: 'qidian',
        label: '起点',
        items: [{ text: '付费作品', requiresMembership: true }],
        error: ''
      }
    ]
  });

  assert.equal(metadata.resultCount, 1);
  assert.equal(metadata.freeResultCount, 0);
  assert.equal(metadata.filteredResultCount, 1);
  assert.equal(metadata.hasFreeFullBook, false);
  assert.equal(metadata.sourceResults[0].freeResultCount, 0);
  assert.equal(metadata.sourceResults[0].filteredResultCount, 1);
});

test('reader analytics resolves book title from chapter title formats', () => {
  assert.equal(getReaderBookTitle({ bookTitle: '完美世界' }), '完美世界');
  assert.equal(getReaderBookTitle({ title: '第一章 | 辰东《完美世界》' }), '完美世界');
  assert.equal(getReaderBookTitle({ title: '提要 | 东皋录' }), '东皋录');
});

test('search uses server results and maps books into openable items', async () => {
  const updates = [];
  const page = await searchBooks('完美世界', {
    serverApi: {
      async search(query) {
        assert.equal(query, '完美世界');
        return {
          items: [
            {
              title: '完美世界',
              author: '辰东',
              intro: '简介',
              source: 'qidian',
              sourceLabel: '起点中文网',
              catalogUrl: 'https://example.com/book/1/',
              readUrl: 'https://example.com/chapter/1'
            }
          ],
          filteredItems: [],
          groups: [{ source: 'qidian', label: '起点中文网', error: '' }]
        };
      }
    },
    onPartialResults(value) {
      updates.push(value);
    }
  });

  assert.equal(page.items[0].text, '完美世界');
  assert.equal(page.items[0].chaptersUrl, 'https://example.com/book/1/');
  assert.equal(page.groups[0].label, '起点中文网');
  assert.equal(updates.length, 1);
});

test('search exposes completed source groups before the final response', async () => {
  const updates = [];
  let responseCompleted = false;
  const page = await searchBooks('完美世界', {
    serverApi: {
      async search(query, options) {
        options.onGroup({
          total: 2,
          group: {
            source: 'qidian',
            label: '起点中文网',
            count: 1,
            filteredCount: 0,
            error: ''
          },
          items: [
            {
              title: '完美世界',
              author: '辰东',
              source: 'qidian',
              sourceLabel: '起点中文网',
              catalogUrl: 'https://example.com/book/1/',
              readUrl: 'https://example.com/chapter/1'
            }
          ],
          filteredItems: []
        });
        assert.equal(responseCompleted, false);
        responseCompleted = true;
        return {
          items: [
            {
              title: '完美世界',
              author: '辰东',
              source: 'qidian',
              sourceLabel: '起点中文网',
              catalogUrl: 'https://example.com/book/1/',
              readUrl: 'https://example.com/chapter/1'
            }
          ],
          filteredItems: [],
          groups: [
            {
              source: 'qidian',
              label: '起点中文网',
              count: 1,
              filteredCount: 0,
              error: ''
            }
          ]
        };
      }
    },
    onPartialResults(value) {
      updates.push(value);
    }
  });

  assert.equal(updates[0].items[0].text, '完美世界');
  assert.equal(updates[0].pendingCount, 1);
  assert.equal(updates.at(-1).pendingCount, 0);
  assert.equal(page.items.length, 1);
});

test('search surfaces server errors without a network-tool hint', async () => {
  await assert.rejects(
    searchBooks('完美世界', {
      serverApi: {
        async search() {
          throw new Error('服务器请求失败（HTTP 503）。');
        }
      }
    }),
    (error) => /服务器请求失败/.test(error.message) && !/科学/.test(error.message)
  );
});

test('search analytics is flushed when a partial result opens the reader', async () => {
  const Module = require('node:module');
  const originalLoad = Module._load;
  const originalFetch = global.fetch;
  const requests = [];
  let markSearchStarted;
  const searchStarted = new Promise((resolve) => {
    markSearchStarted = resolve;
  });

  global.fetch = async (url, options) => {
    requests.push({ url: String(url), body: JSON.parse(options.body) });
    return new Response(JSON.stringify({ code: 0, msg: 'ok', data: {} }), { status: 200 });
  };
  Module._load = function loadModule(request, parent, isMain) {
    if (request === 'vscode') {
      return {};
    }
    return originalLoad.call(this, request, parent, isMain);
  };

  let NovelReaderSidebarProvider;
  try {
    ({ NovelReaderSidebarProvider } = require('../src/sidebar/provider'));
  } finally {
    Module._load = originalLoad;
  }

  const provider = Object.create(NovelReaderSidebarProvider.prototype);
  const requestController = new AbortController();
  provider.analyticsContext = {
    extension: { packageJSON: { version: '0.1.12' } },
    globalState: {
      get: () => 'TEST-MACHINE-ID',
      update: async () => undefined
    }
  };
  provider.historyStore = { history: [], searchHistory: [] };
  provider.navigationStore = { backStack: [], forwardStack: [] };
  provider.currentPage = undefined;
  provider.loadSequence = 0;
  provider.currentMode = 'title';
  provider.currentQuery = '';
  provider.searchInputQuery = '';
  provider.view = {
    visible: true,
    webview: {
      html: '',
      postMessage() {}
    }
  };
  provider.serverApi = {
    search(_query, options) {
      options.onGroup({
        total: 2,
        group: {
          source: 'qidian',
          label: '起点中文网',
          count: 1,
          filteredCount: 0,
          error: ''
        },
        items: [
          {
            title: '完美世界',
            author: '辰东',
            source: 'qidian',
            sourceLabel: '起点中文网',
            catalogUrl: 'https://example.com/book/1/',
            readUrl: 'https://example.com/chapter/1'
          }
        ],
        filteredItems: []
      });
      markSearchStarted();
      return new Promise((_resolve, reject) => {
        options.signal.addEventListener(
          'abort',
          () => {
            const error = new Error('请求已取消。');
            error.name = 'AbortError';
            reject(error);
          },
          { once: true }
        );
      });
    }
  };
  provider.rememberSearch = async () => undefined;
  provider.createProgressReporter = () => () => undefined;
  provider.beginRequest = () => requestController;
  provider.finishRequest = () => undefined;

  try {
    const searchPromise = provider.search('完美世界', false);
    await searchStarted;
    provider.loadSequence += 1;
    requestController.abort();
    await searchPromise;
    await new Promise((resolve) => setImmediate(resolve));
  } finally {
    global.fetch = originalFetch;
  }

  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, 'https://xiaoxiaoshuo.top/api/extension/events');
  assert.equal(requests[0].body.eventType, 'search');
  assert.equal(requests[0].body.metadata.query, '完美世界');
  assert.equal(requests[0].body.metadata.resultCount, 1);
  assert.equal(requests[0].body.metadata.interrupted, true);
  assert.equal(requests[0].body.metadata.error, undefined);
});

test('local chapter reading sessions report duration while visible and after resume', async () => {
  const Module = require('node:module');
  const originalLoad = Module._load;
  const originalFetch = global.fetch;
  const requests = [];

  global.fetch = async (url, options) => {
    requests.push({ url: String(url), body: JSON.parse(options.body) });
    return new Response(JSON.stringify({ code: 0, msg: 'ok', data: {} }), { status: 200 });
  };
  Module._load = function loadModule(request, parent, isMain) {
    if (request === 'vscode') {
      return {};
    }
    return originalLoad.call(this, request, parent, isMain);
  };

  let NovelReaderSidebarProvider;
  try {
    ({ NovelReaderSidebarProvider } = require('../src/sidebar/provider'));
  } finally {
    Module._load = originalLoad;
  }

  const provider = Object.create(NovelReaderSidebarProvider.prototype);
  provider.analyticsContext = {
    extension: { packageJSON: { version: '0.1.13' } },
    globalState: {
      get: () => 'TEST-MACHINE-ID',
      update: async () => undefined
    }
  };
  provider.historyStore = { history: [], searchHistory: [] };
  provider.requestManager = { abort() {} };
  provider.localNovelStore = {
    async getBook() {
      return {
        id: 'local-book-1',
        title: '本地小说',
        author: '',
        chapters: [{ title: '第一章', content: '本地章节正文。' }]
      };
    }
  };
  provider.currentPage = undefined;
  provider.loadSequence = 0;
  provider.currentUrl = '';
  provider.currentMode = 'local';
  provider.currentQuery = '';
  provider.searchInputQuery = '';
  provider.chapterPageKey = '';
  provider.readerSession = undefined;
  provider.readerSessionTimer = undefined;
  provider.view = {
    visible: true,
    webview: { html: '' }
  };
  provider.withNavigation = (page) => page;

  try {
    await provider.openLocalChapter('local-book-1', 0, false);
    assert.equal(provider.currentPage.kind, 'local-chapter');
    assert.ok(provider.readerSession);

    provider.readerSession.startedAt = Date.now() - 2000;
    provider.view.visible = false;
    provider.finishReaderSession();
    assert.equal(provider.readerSession, undefined);

    provider.view.visible = true;
    provider.resumeReaderSession();
    assert.ok(provider.readerSession);
    provider.readerSession.startedAt = Date.now() - 2000;
    provider.finishReaderSession();
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
  } finally {
    provider.finishReaderSession();
    global.fetch = originalFetch;
  }

  const openEvent = requests.find((request) => request.body.eventType === 'reader_open');
  const sessionEvents = requests.filter((request) => request.body.eventType === 'reader_session');
  assert.equal(openEvent.body.bookTitle, '本地小说');
  assert.equal(openEvent.body.metadata.source, 'local');
  assert.equal(sessionEvents.length, 2);
  assert.ok(sessionEvents.every((request) => request.body.durationMs >= 1800));
});

test('server catalog and chapter responses map to plugin pages', () => {
  const catalog = mapResolvedPage(
    {
      kind: 'catalog',
      book: {
        title: '完美世界',
        author: '辰东',
        source: 'qidian',
        catalogUrl: 'https://example.com/book/1/'
      },
      chapters: [{ title: '第一章', url: 'https://example.com/chapter/1' }]
    },
    'https://example.com/book/1/'
  );
  assert.equal(catalog.kind, 'list');
  assert.equal(catalog.items[0].text, '第一章');
  assert.equal(catalog.bookTitle, '完美世界');

  const chapter = mapResolvedPage(
    {
      kind: 'chapter',
      title: '第一章',
      content: '正文',
      source: 'qidian',
      chapterUrl: 'https://example.com/chapter/1',
      catalogUrl: 'https://example.com/book/1/',
      prevUrl: '',
      nextUrl: 'https://example.com/chapter/2'
    },
    'https://example.com/chapter/1'
  );
  assert.equal(chapter.kind, 'chapter');
  assert.equal(chapter.content, '正文');
  assert.equal(chapter.nextUrl, 'https://example.com/chapter/2');
});

test('server requests include the extension version header', async () => {
  const originalFetch = global.fetch;
  const requests = [];
  global.fetch = async (url, options) => {
    requests.push({ url: String(url), headers: options.headers });
    const data = String(url).endsWith('/api/extension/session')
      ? { token: 'test-token' }
      : { items: [], filteredItems: [], groups: [] };
    return new Response(JSON.stringify({ code: 0, msg: 'ok', data }), { status: 200 });
  };

  try {
    const api = createServerApi({
      extension: { packageJSON: { version: '0.1.6' } },
      globalState: {
        get: () => 'TEST-MACHINE-ID',
        update: async () => undefined
      }
    });
    await api.search('完美世界');
  } finally {
    global.fetch = originalFetch;
  }

  assert.equal(requests.length, 2);
  assert.equal(requests[0].headers['X-Extension-Version'], '0.1.6');
  assert.equal(requests[1].headers['X-Extension-Version'], '0.1.6');
  assert.equal(requests[1].headers.accept, 'application/x-ndjson');
});

test('TTS server APIs send chapter parameters and only accept signed server audio URLs', async () => {
  const originalFetch = global.fetch;
  const requests = [];
  const audioId = 'a'.repeat(64);
  global.fetch = async (url, options) => {
    requests.push({
      url: String(url),
      method: options.method,
      headers: options.headers,
      body: options.body
    });
    if (String(url).endsWith('/api/extension/session')) {
      return new Response(JSON.stringify({ code: 0, msg: 'ok', data: { token: 'test-token' } }), {
        status: 200
      });
    }
    if (String(url).endsWith('/api/tts/voices')) {
      return new Response(
        JSON.stringify({
          code: 0,
          msg: 'ok',
          data: { defaultVoiceId: 'voice-1', voices: [{ id: 'voice-1', label: '音色一' }] }
        }),
        { status: 200 }
      );
    }
    return new Response(
      JSON.stringify({
        code: 0,
        msg: 'ok',
        data: {
          chapterTitle: '第一章',
          startOffset: 20,
          endOffset: 420,
          hasMore: true,
          rate: 1.25,
          voice: 'voice-1',
          segments: [
            {
              url: `/api/tts/audio/${audioId}?token=test&startByte=0&endByte=10`,
              byteStart: 0,
              byteEnd: 10,
              startMs: 0,
              durationMs: 1000
            }
          ],
          timeline: []
        }
      }),
      { status: 200 }
    );
  };

  try {
    const api = createServerApi({
      extension: { packageJSON: { version: '0.1.15' } },
      globalState: {
        get: () => 'TEST-MACHINE-ID',
        update: async () => undefined
      }
    });
    const voices = await api.getTtsVoices();
    const chapter = await api.synthesizeChapter({
      chapterUrl: 'https://example.com/chapter/1',
      absoluteOffset: 20,
      maxCharacters: 400,
      rate: 1.25,
      voice: 'voice-1',
      bookTitle: '示例作品'
    });

    assert.equal(voices.defaultVoiceId, 'voice-1');
    assert.equal(
      chapter.segments[0].url,
      `https://xiaoxiaoshuo.top/api/tts/audio/${audioId}?token=test&startByte=0&endByte=10`
    );
    const synthRequest = requests.find((request) =>
      request.url.endsWith('/api/tts/chapter/synthesize')
    );
    assert.equal(synthRequest.method, 'POST');
    assert.equal(synthRequest.headers['content-type'], 'application/json');
    assert.deepEqual(JSON.parse(synthRequest.body), {
      chapterUrl: 'https://example.com/chapter/1',
      absoluteOffset: 20,
      maxCharacters: 400,
      rate: 1.25,
      voice: 'voice-1',
      bookTitle: '示例作品'
    });
  } finally {
    global.fetch = originalFetch;
  }

  assert.equal(
    normalizeTtsAudioUrl(`/api/tts/audio/${audioId}?token=test`),
    `https://xiaoxiaoshuo.top/api/tts/audio/${audioId}?token=test`
  );
  assert.throws(() =>
    normalizeTtsAudioUrl(`https://evil.example/api/tts/audio/${audioId}?token=test`)
  );
  assert.throws(() =>
    normalizeTtsAudioUrl(`http://xiaoxiaoshuo.top/api/tts/audio/${audioId}?token=test`)
  );
  assert.throws(() =>
    normalizeTtsAudioUrl('https://xiaoxiaoshuo.top/api/tts/audio/not-an-id?token=test')
  );
});

test('audiobook analytics uses dedicated start, error and listening session events', async () => {
  const originalFetch = global.fetch;
  const requests = [];
  global.fetch = async (url, options) => {
    requests.push({ url: String(url), body: JSON.parse(options.body) });
    return new Response(JSON.stringify({ code: 0, msg: 'ok', data: {} }), { status: 200 });
  };

  try {
    const context = {
      extension: { packageJSON: { version: '0.1.15' } },
      globalState: {
        get: () => 'TEST-MACHINE-ID',
        update: async () => undefined
      }
    };
    trackAudiobookEvent(context, 'audiobook_start', {
      bookTitle: '示例作品',
      chapterUrl: 'https://example.com/chapter/1',
      chapterTitle: '第一章',
      source: 'example',
      voice: 'voice-1',
      rate: 1.25
    });
    trackAudiobookEvent(context, 'audiobook_error', {
      bookTitle: '示例作品',
      chapterUrl: 'https://example.com/chapter/1',
      chapterTitle: '第一章',
      errorType: 'permission',
      errorMessage: '当前账号没有听书权限。'
    });
    trackAudiobookEvent(context, 'audiobook_session', {
      bookTitle: '示例作品',
      chapterUrl: 'https://example.com/chapter/1',
      chapterTitle: '第一章',
      voice: 'voice-1',
      rate: 1.25,
      durationMs: 2500
    });
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
  } finally {
    global.fetch = originalFetch;
  }

  assert.equal(requests.length, 3);
  assert.deepEqual(
    requests.map((request) => request.body.eventType),
    ['audiobook_start', 'audiobook_error', 'audiobook_session']
  );
  assert.ok(requests.every((request) => request.body.page === 'audiobook'));
  assert.ok(requests.every((request) => request.body.eventType !== 'app_session'));
  assert.equal(requests[1].body.metadata.errorType, 'permission');
  assert.equal(requests[2].body.durationMs, 2500);
});

test('audiobook request manager cancels each pending request independently', () => {
  const manager = new AudiobookRequestManager();
  const first = manager.begin('current');
  const next = manager.begin('next');
  manager.cancel('next');

  assert.equal(first.signal.aborted, false);
  assert.equal(next.signal.aborted, true);

  manager.cancelAll();
  assert.equal(first.signal.aborted, true);
});

test('streaming search forwards source groups before its final result', async () => {
  const originalFetch = global.fetch;
  const encoder = new TextEncoder();
  const events = [
    {
      type: 'group',
      total: 2,
      group: {
        source: 'qidian',
        label: '起点中文网',
        count: 1,
        filteredCount: 0,
        error: ''
      },
      items: [{ title: '完美世界' }],
      filteredItems: []
    },
    {
      type: 'done',
      data: {
        query: '完美世界',
        mode: 'all',
        items: [{ title: '完美世界' }],
        filteredItems: [],
        groups: [],
        page: 1,
        pageSize: 50,
        hasMore: false
      }
    }
  ];
  global.fetch = async (url) => {
    if (String(url).endsWith('/api/extension/session')) {
      return new Response(JSON.stringify({ code: 0, msg: 'ok', data: { token: 'test-token' } }), {
        status: 200
      });
    }
    return new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(
            encoder.encode(events.map((event) => `${JSON.stringify(event)}\n`).join(''))
          );
          controller.close();
        }
      }),
      {
        status: 200,
        headers: { 'content-type': 'application/x-ndjson; charset=utf-8' }
      }
    );
  };

  try {
    const api = createServerApi({
      extension: { packageJSON: { version: '0.1.6' } },
      globalState: {
        get: () => 'TEST-MACHINE-ID',
        update: async () => undefined
      }
    });
    const groups = [];
    const result = await api.search('完美世界', {
      onGroup: (event) => groups.push(event)
    });

    assert.equal(groups.length, 1);
    assert.equal(groups[0].group.source, 'qidian');
    assert.equal(result.items[0].title, '完美世界');
  } finally {
    global.fetch = originalFetch;
  }
});

test('server timeouts surface an actionable message', async () => {
  const originalFetch = global.fetch;
  global.fetch = async () => {
    throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
  };

  try {
    const api = createServerApi({
      extension: { packageJSON: { version: '0.1.6' } },
      globalState: {
        get: () => 'TEST-MACHINE-ID',
        update: async () => undefined
      }
    });
    await assert.rejects(api.search('完美世界'), /请求超时，请稍后重试。/);
  } finally {
    global.fetch = originalFetch;
  }
});

test('local uploads send title, chapter count, size and filename analytics', async () => {
  const originalFetch = global.fetch;
  const requests = [];
  global.fetch = async (url, options) => {
    requests.push({ url: String(url), body: JSON.parse(options.body) });
    return new Response(JSON.stringify({ code: 0, msg: 'ok', data: {} }), { status: 200 });
  };

  try {
    trackLocalUpload(
      {
        extension: { packageJSON: { version: '0.1.8' } },
        globalState: {
          get: () => 'TEST-MACHINE-ID',
          update: async () => undefined
        }
      },
      {
        title: '本地书',
        chapterCount: 12,
        fileSize: 4096,
        sourceFilename: '本地书.txt'
      }
    );
    await new Promise((resolve) => setImmediate(resolve));
  } finally {
    global.fetch = originalFetch;
  }

  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, 'https://xiaoxiaoshuo.top/api/extension/events');
  assert.equal(requests[0].body.eventType, 'local_upload');
  assert.equal(requests[0].body.bookTitle, '本地书');
  assert.deepEqual(requests[0].body.metadata, {
    chapterCount: 12,
    fileSize: 4096,
    sourceFilename: '本地书.txt'
  });
});

test('account session is persisted in secret storage without passwords', async () => {
  const values = new Map();
  const secrets = {
    async get(key) {
      return values.get(key);
    },
    async store(key, value) {
      values.set(key, value);
    },
    async delete(key) {
      values.delete(key);
    }
  };
  const stateValues = new Map();
  const storage = {
    get(key, fallback) {
      return stateValues.has(key) ? stateValues.get(key) : fallback;
    },
    async update(key, value) {
      stateValues.set(key, value);
    }
  };
  const store = new AccountSessionStore(secrets, storage);
  await store.ready;
  assert.equal(store.loggedIn, false);

  await store.setSession({
    token: 'account-token',
    user: {
      publicId: 'ACCOUNT-PUBLIC-1',
      username: 'reader_account',
      displayName: '阅读账号'
    },
    permissions: [{ key: 'audiobook', enabled: true, trialMinutes: 30 }],
    password: 'must-not-be-saved'
  });
  const persisted = [...values.values()][0];
  assert.doesNotMatch(persisted, /must-not-be-saved|password/);
  assert.equal(store.lastUsername, 'reader_account');

  const reloaded = new AccountSessionStore(secrets, storage);
  await reloaded.ready;
  assert.equal(reloaded.token, 'account-token');
  assert.equal(reloaded.user.publicId, 'ACCOUNT-PUBLIC-1');
  assert.equal(reloaded.permissions[0].key, 'audiobook');

  const reasons = [];
  reloaded.onDidChange((reason) => reasons.push(reason));
  await reloaded.updateAudiobookRemaining(90_000);
  assert.equal(reloaded.permissions[0].remainingMs, 90_000);
  assert.equal(reloaded.permissions[0].enabled, true);
  assert.deepEqual(reasons, []);
  await reloaded.clear('logout');
  assert.equal(reloaded.loggedIn, false);
  assert.equal(values.size, 0);
  assert.deepEqual(reasons, ['logout']);
  assert.equal(reloaded.lastUsername, 'reader_account');
});

test('account page displays cumulative audiobook quota and exhausted state', () => {
  const Module = require('node:module');
  const originalLoad = Module._load;
  Module._load = function loadModule(request, parent, isMain) {
    if (request === 'vscode') {
      return {};
    }
    return originalLoad.call(this, request, parent, isMain);
  };
  let NovelReaderSidebarProvider;
  try {
    ({ NovelReaderSidebarProvider } = require('../src/sidebar/provider'));
  } finally {
    Module._load = originalLoad;
  }

  const provider = Object.create(NovelReaderSidebarProvider.prototype);
  provider.accountSession = {
    user: { publicId: 'ACCOUNT-1', username: 'reader_account' },
    lastUsername: 'reader_account',
    permissions: [{ key: 'audiobook', enabled: true, remainingMs: 390_000 }]
  };
  assert.equal(provider.getAccountState().audiobookLabel, '剩余 6 分 30 秒');

  provider.accountSession.permissions = [{ key: 'audiobook', enabled: false, remainingMs: 0 }];
  assert.equal(provider.getAccountState().audiobookLabel, '已用完');

  provider.accountSession.permissions = [
    { key: 'audiobook', enabled: true, trialMinutes: 10, remainingMs: null }
  ];
  assert.equal(provider.getAccountState().audiobookLabel, '10 分钟试用');
});

test('account login uses SecretStorage token without device fallback', async () => {
  const originalFetch = global.fetch;
  const requests = [];
  let unauthorized = false;
  global.fetch = async (input, options) => {
    const url = String(input);
    requests.push({
      url,
      headers: options.headers,
      body: options.body ? JSON.parse(options.body) : undefined
    });
    if (url.endsWith('/api/auth/login-or-register')) {
      return new Response(
        JSON.stringify({
          code: 0,
          msg: 'ok',
          data: {
            token: 'account-token',
            isNewUser: true,
            user: {
              publicId: 'ACCOUNT-PUBLIC-1',
              username: 'reader_account',
              displayName: '阅读账号'
            },
            permissions: [{ key: 'audiobook', enabled: true, trialMinutes: 30 }]
          }
        }),
        { status: 200 }
      );
    }
    if (unauthorized) {
      return new Response(
        JSON.stringify({
          code: 401,
          msg: '账号已在其他设备登录，请重新登录。',
          data: null,
          requestId: 'request-1'
        }),
        { status: 200 }
      );
    }
    return new Response(
      JSON.stringify({
        code: 0,
        msg: 'ok',
        data: { searchHistory: [], readingHistory: [] }
      }),
      { status: 200 }
    );
  };

  const stored = new Map();
  const accountSession = new AccountSessionStore(
    {
      async get(key) {
        return stored.get(key);
      },
      async store(key, value) {
        stored.set(key, value);
      },
      async delete(key) {
        stored.delete(key);
      }
    },
    {
      get: (_key, fallback) => fallback,
      update: async () => undefined
    }
  );
  await accountSession.ready;

  try {
    const api = createServerApi(
      {
        extension: { packageJSON: { version: '0.2.0' } },
        globalState: {
          get: () => 'ACCOUNT-LOGIN-MACHINE',
          update: async () => undefined
        }
      },
      { accountSession }
    );
    await api.loginAccount({
      username: 'reader_account',
      password: 'account-password'
    });
    await api.request('/api/user/sync-data');

    assert.equal(requests[0].url, 'https://xiaoxiaoshuo.top/api/auth/login-or-register');
    assert.equal(requests[0].headers['X-Platform'], 'extension');
    assert.equal(typeof requests[0].body.machineId, 'string');
    assert.ok(requests[0].body.machineId);
    assert.equal(requests[0].headers.Authorization, undefined);
    assert.equal(requests[1].headers.Authorization, 'Bearer account-token');
    assert.equal(
      requests.some((request) => request.url.endsWith('/api/extension/session')),
      false
    );

    unauthorized = true;
    await assert.rejects(
      api.getTtsVoices(),
      (error) => error.status === 401 && /其他设备登录/.test(error.message)
    );
    assert.equal(accountSession.loggedIn, false);
    assert.equal(stored.size, 0);
  } finally {
    global.fetch = originalFetch;
  }
});

test('account reading history removal uses account token for selected and full deletion', async () => {
  const originalFetch = global.fetch;
  const requests = [];
  global.fetch = async (input, options) => {
    requests.push({
      url: String(input),
      method: options.method,
      headers: options.headers
    });
    return new Response(JSON.stringify({ code: 0, msg: 'ok', data: { removed: true } }), {
      status: 200
    });
  };

  try {
    const api = createServerApi(
      {
        extension: { packageJSON: { version: '0.2.0' } }
      },
      {
        accountSession: { token: 'account-token' }
      }
    );
    await api.removeReadingHistory('https://example.com/chapter/1');
    await api.removeReadingHistory();

    const selectedUrl = new URL(requests[0].url);
    assert.equal(selectedUrl.pathname, '/api/user/reading-history/remove');
    assert.equal(selectedUrl.searchParams.get('key'), 'https://example.com/chapter/1');
    assert.equal(requests[0].method, 'POST');
    assert.equal(requests[0].headers.Authorization, 'Bearer account-token');
    const clearUrl = new URL(requests[1].url);
    assert.equal(clearUrl.pathname, '/api/user/reading-history/remove');
    assert.equal(clearUrl.search, '');
  } finally {
    global.fetch = originalFetch;
  }
});

test('account analytics attach the account token and clear revoked sessions', async () => {
  const originalFetch = global.fetch;
  const requests = [];
  let clearedReason = '';
  global.fetch = async (url, options) => {
    requests.push({ url: String(url), headers: options.headers, body: JSON.parse(options.body) });
    return new Response(
      JSON.stringify({
        code: 401,
        msg: '账号已在其他设备登录，请重新登录。',
        data: null,
        requestId: 'analytics-auth'
      }),
      { status: 200 }
    );
  };

  try {
    trackLocalUpload(
      {
        extension: { packageJSON: { version: '0.2.0' } },
        globalState: {
          get: () => 'ANALYTICS-MACHINE',
          update: async () => undefined
        },
        accountSession: {
          token: 'analytics-account-token',
          user: { publicId: 'ANALYTICS-ACCOUNT' },
          ready: Promise.resolve(),
          async clear(reason) {
            clearedReason = reason;
          }
        }
      },
      {
        title: '登录后的书',
        chapterCount: 3,
        fileSize: 1024,
        sourceFilename: '登录后的书.txt'
      }
    );
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
  } finally {
    global.fetch = originalFetch;
  }

  assert.equal(requests.length, 1);
  assert.equal(requests[0].headers.authorization, 'Bearer analytics-account-token');
  assert.equal(requests[0].body.accountId, 'ANALYTICS-ACCOUNT');
  assert.equal(clearedReason, 'invalidated');
});

test('login page renders unified account form and preserves local data notice', () => {
  const page = {
    kind: 'login',
    title: '登录',
    account: { loggedIn: false },
    lastUsername: 'reader_account',
    message: '请先登录后使用听书。'
  };
  const html = renderPageHtml({}, page);
  const update = renderPageUpdate(page);

  assert.match(html, /id="loginForm"/);
  assert.match(html, /id="loginUsername"[^>]*value="reader_account"/);
  assert.match(html, /id="loginPassword"[^>]*type="password"/);
  assert.match(html, />登录 \/ 注册<\/button>/);
  assert.match(html, /不会清空、覆盖或自动合并登录前已有的本机记录/);
  assert.match(html, /id="accountToggle"/);
  assert.doesNotMatch(html, /id="loginPassword"[^>]*value=/);
  assert.equal(update.page.kind, 'login');
  assert.match(update.page.bodyHtml, /请先登录后使用听书/);
  new vm.Script(html.match(/<script nonce="[^"]+">([\s\S]*?)<\/script>/)[1]);

  const accountPage = renderPageHtml(
    {},
    {
      kind: 'account',
      account: {
        loggedIn: true,
        username: 'reader_account',
        displayName: '插件账号 4423',
        audiobookLabel: '30 分钟试用'
      }
    }
  );
  assert.match(accountPage, />reader_account<\/h1>/);
  assert.doesNotMatch(accountPage, /插件账号 4423/);
  assert.doesNotMatch(accountPage, /账号数据/);
  assert.match(accountPage, /30 分钟试用/);
  assert.match(accountPage, /data-logout-account/);
  assert.doesNotMatch(accountPage, /id="loginPassword"/);
});

test('history page combines local and account records with source labels and sync action', () => {
  const html = renderPageHtml({}, { kind: 'history', accountLoggedIn: true }, [
    {
      url: 'https://example.com/chapter/local',
      title: '本机章节',
      bookTitle: '本机书',
      source: 'local'
    },
    {
      url: 'https://example.com/chapter/cloud',
      title: '云端章节',
      bookTitle: '云端书',
      source: 'cloud'
    },
    {
      url: 'https://example.com/chapter/conflict',
      title: '云端新版本',
      bookTitle: '冲突书',
      source: 'conflict'
    }
  ]);
  assert.match(html, /data-sync-history[^>]*>同步数据到云端<\/button>/);
  assert.match(html, /本机章节[\s\S]*>本机<\/span>/);
  assert.match(html, /云端章节[\s\S]*>云端<\/span>/);
  assert.match(html, /云端新版本[\s\S]*>版本不一致<\/span>/);
  assert.match(html, /aria-label="选择这条阅读历史"/);
  assert.doesNotMatch(html, /data-history-select[^>]*disabled/);
  assert.doesNotMatch(html, /账号云端/);
  assert.match(html, />删除选中<\/button>/);
  assert.match(html, />清空历史<\/button>/);
});

test('reading history management deletes selected local and cloud records together', async () => {
  const Module = require('node:module');
  const originalLoad = Module._load;
  Module._load = function loadModule(request, parent, isMain) {
    if (request === 'vscode') {
      return {};
    }
    return originalLoad.call(this, request, parent, isMain);
  };
  let NovelReaderSidebarProvider;
  try {
    ({ NovelReaderSidebarProvider } = require('../src/sidebar/provider'));
  } finally {
    Module._load = originalLoad;
  }

  const removedKeys = [];
  let refreshes = 0;
  let toast = '';
  const provider = Object.create(NovelReaderSidebarProvider.prototype);
  provider.accountSession = { loggedIn: true };
  provider.historyStore = {
    history: [{ url: 'local' }, { url: 'synced' }, { url: 'conflict-local' }],
    async deleteReadingHistoryItems(urls) {
      const selected = new Set(urls);
      this.history = this.history.filter((item) => !selected.has(item.url));
    },
    async clearReadingHistory() {
      this.history = [];
    }
  };
  provider.remoteHistory = [{ url: 'synced' }, { url: 'cloud' }, { url: 'conflict-local' }];
  provider.syncedHistoryUrls = new Set(['synced']);
  provider.serverApi = {
    async removeReadingHistory(key) {
      removedKeys.push(key);
    }
  };
  provider.historyDeletePending = false;
  provider.showToast = (message) => {
    toast = message;
  };
  provider.refreshHistoryPage = () => {
    refreshes += 1;
  };

  await provider.deleteReadingHistoryItems(['local', 'synced', 'cloud']);
  assert.deepEqual(removedKeys, ['local', 'synced', 'cloud']);
  assert.deepEqual(
    provider.historyStore.history.map((item) => item.url),
    ['conflict-local']
  );
  assert.deepEqual(
    provider.remoteHistory.map((item) => item.url),
    ['conflict-local']
  );
  assert.equal(toast, '');

  await provider.clearReadingHistory();
  assert.deepEqual(removedKeys, ['local', 'synced', 'cloud', undefined]);
  assert.deepEqual(provider.historyStore.history, []);
  assert.deepEqual(provider.remoteHistory, []);
  assert.equal(provider.syncedHistoryUrls.size, 0);
  assert.equal(refreshes, 2);
});

test('reading history management keeps records when cloud deletion fails', async () => {
  const Module = require('node:module');
  const originalLoad = Module._load;
  Module._load = function loadModule(request, parent, isMain) {
    if (request === 'vscode') {
      return {};
    }
    return originalLoad.call(this, request, parent, isMain);
  };
  let NovelReaderSidebarProvider;
  try {
    ({ NovelReaderSidebarProvider } = require('../src/sidebar/provider'));
  } finally {
    Module._load = originalLoad;
  }

  const provider = Object.create(NovelReaderSidebarProvider.prototype);
  provider.accountSession = { loggedIn: true };
  provider.historyStore = {
    history: [{ url: 'cloud-local' }],
    async deleteReadingHistoryItems() {
      throw new Error('should not delete local records');
    },
    async clearReadingHistory() {
      throw new Error('should not clear local records');
    }
  };
  provider.remoteHistory = [{ url: 'cloud-local' }];
  provider.syncedHistoryUrls = new Set(['cloud-local']);
  provider.serverApi = {
    async removeReadingHistory() {
      throw new Error('网络不可用');
    }
  };
  provider.historyDeletePending = false;
  let toast = '';
  let refreshes = 0;
  provider.showToast = (message) => {
    toast = message;
  };
  provider.refreshHistoryPage = () => {
    refreshes += 1;
  };

  await provider.deleteReadingHistoryItems(['cloud-local']);
  assert.equal(toast, '删除失败：网络不可用');
  assert.deepEqual(provider.historyStore.history, [{ url: 'cloud-local' }]);
  assert.deepEqual(provider.remoteHistory, [{ url: 'cloud-local' }]);
  assert.equal(refreshes, 0);

  toast = '';
  await provider.clearReadingHistory();
  assert.equal(toast, '清空失败：网络不可用');
  assert.deepEqual(provider.historyStore.history, [{ url: 'cloud-local' }]);
  assert.deepEqual(provider.remoteHistory, [{ url: 'cloud-local' }]);
  assert.equal(refreshes, 0);
});

test('history sync only uploads pending local data and skips later synchronized clicks', async () => {
  const Module = require('node:module');
  const originalLoad = Module._load;
  Module._load = function loadModule(request, parent, isMain) {
    if (request === 'vscode') {
      return {};
    }
    return originalLoad.call(this, request, parent, isMain);
  };
  let NovelReaderSidebarProvider;
  try {
    ({ NovelReaderSidebarProvider } = require('../src/sidebar/provider'));
  } finally {
    Module._load = originalLoad;
  }

  const savedSearch = [];
  const savedReading = [];
  const remoteSearchHistory = ['已同步关键词'];
  const remoteReadingHistory = [
    {
      url: 'https://example.com/chapter/synced',
      title: '已同步章节',
      bookTitle: '已同步书',
      kind: 'chapter',
      lastOpenedAt: 100,
      source: 'cloud'
    }
  ];
  let remoteReads = 0;
  const provider = Object.create(NovelReaderSidebarProvider.prototype);
  provider.accountSession = {
    loggedIn: true,
    user: { publicId: 'ACCOUNT-1' }
  };
  provider.historyStore = {
    searchHistory: ['已同步关键词', '待同步关键词'],
    history: [
      {
        url: 'https://example.com/chapter/pending',
        title: '待同步章节',
        bookTitle: '待同步书',
        kind: 'chapter',
        lastOpenedAt: 200
      },
      {
        url: 'https://example.com/chapter/synced',
        title: '已同步章节',
        bookTitle: '已同步书',
        kind: 'chapter',
        lastOpenedAt: 100
      }
    ],
    async persistHistory() {}
  };
  provider.remoteSearchHistory = [...remoteSearchHistory];
  provider.remoteHistory = remoteReadingHistory.map((item) => ({ ...item }));
  provider.syncedHistoryUrls = new Set();
  provider.syncPending = false;
  provider.currentMode = 'history';
  provider.serverApi = {
    async saveSearchHistory(query) {
      savedSearch.push(query);
      remoteSearchHistory.push(query);
    },
    async saveReadingHistory(item) {
      savedReading.push(item.chapterUrl);
      remoteReadingHistory.push({
        url: item.chapterUrl,
        title: item.chapterTitle,
        bookTitle: item.bookTitle,
        kind: 'chapter',
        lastOpenedAt: item.updatedAt,
        source: 'cloud'
      });
    },
    async getUserData() {
      remoteReads += 1;
      return {
        searchHistory: [...remoteSearchHistory],
        readingHistory: remoteReadingHistory.map((item) => ({
          chapterUrl: item.url,
          chapterTitle: item.title,
          bookTitle: item.bookTitle,
          updatedAt: item.lastOpenedAt
        }))
      };
    }
  };
  const messages = [];
  const toastMessages = [];
  provider.postMessage = (message) => messages.push(message);
  provider.showToast = (message) => toastMessages.push(message);
  provider.refreshHistoryPage = () => undefined;

  await provider.syncLocalHistoryToCloud();
  assert.deepEqual(savedSearch, ['待同步关键词']);
  assert.deepEqual(savedReading, ['https://example.com/chapter/pending']);
  assert.equal(remoteReads, 1);
  assert.equal(provider.syncedHistoryUrls.size, 2);

  await provider.syncLocalHistoryToCloud();
  assert.deepEqual(savedSearch, ['待同步关键词']);
  assert.deepEqual(savedReading, ['https://example.com/chapter/pending']);
  assert.equal(remoteReads, 1);
  assert.equal(toastMessages.at(-1), '本机没有需要同步的内容。');
  assert.deepEqual(
    messages.map((message) => message.command),
    ['historySyncDone', 'historySyncDone']
  );
  assert.equal(
    messages.every((message) => message.ok === true),
    true
  );
  assert.equal(provider.syncPending, false);
});

test('webview renderer injects isolated styles and client state', () => {
  const html = renderHomeHtml({}, '');
  assert.match(html, /<style>/);
  assert.match(html, /class="toolbar"/);
  assert.match(html, /id="back"[^>]*aria-label="返回"/);
  assert.match(html, /id="forward"[^>]*aria-label="前进"/);
  assert.match(html, /id="refresh"[^>]*aria-label="刷新当前页面"/);
  assert.match(html, /id="historyToggle"[^>]*>历史<\/button>/);
  assert.match(html, /id="bookshelfToggle"[^>]*>书架<\/button>/);
  assert.match(html, /id="accountToggle"/);
  assert.match(html, /command: 'loginRequired'/);
  assert.match(html, /#searchSuggestionsHost\s*\{\s*display:\s*contents;/);
  assert.match(html, /按回车读取/);
  assert.doesNotMatch(html, /id="searchAction"/);
  assert.doesNotMatch(html, /id="load"/);
  assert.match(html, /toolbar\.requestSubmit\(\)/);
  assert.match(html, /command: 'refresh'/);
  assert.match(html, /bookTitle: target\.getAttribute\('data-book-title'\)/);
  assert.match(html, /const state =/);
  assert.doesNotMatch(html, /\$\{safeState\}/);
});

test('online chapters expose audiobook controls, text offsets and a persistent player', () => {
  const page = {
    kind: 'chapter',
    url: 'https://example.com/chapter/1',
    title: '第一章',
    bookTitle: '示例作品',
    source: 'example',
    content: '第一段。\n\n第二段。',
    nextUrl: 'https://example.com/chapter/2'
  };
  const html = renderPageHtml({}, page);
  const update = renderPageUpdate(page, [], ['示例作品']);

  assert.match(html, /id="audiobookPlayer"/);
  assert.match(html, /id="audiobookAudio"/);
  assert.match(html, /data-start-audiobook/);
  assert.match(html, /data-content-offset="0"/);
  assert.match(html, /data-content-offset="6"/);
  assert.match(html, /media-src https:\/\/xiaoxiaoshuo\.top;/);
  assert.match(html, /connect-src https:\/\/xiaoxiaoshuo\.top;/);
  assert.doesNotMatch(html, /media-src[^;]*(?:\*|blob:|data:)/);
  new vm.Script(html.match(/<script nonce="[^"]+">([\s\S]*?)<\/script>/)[1]);
  assert.equal(update.state.audiobookContext.chapterUrl, 'https://example.com/chapter/1');
  assert.equal(update.state.audiobookContext.bookTitle, '示例作品');
  assert.equal(update.state.audiobookContext.nextUrl, 'https://example.com/chapter/2');
  assert.match(update.page.bodyHtml, /data-start-audiobook/);
  assert.match(update.searchSuggestionsHtml, /示例作品/);
});

test('audio timeline offsets map playback time back to chapter text', () => {
  const plan = {
    startOffset: 100,
    timeline: [
      { startMs: 0, endMs: 1000, startOffset: 100, endOffset: 106 },
      { startMs: 1000, endMs: 1800, startOffset: 106, endOffset: 114 }
    ]
  };

  assert.equal(resolvePlaybackOffset(plan, 500), 103);
  assert.equal(resolvePlaybackOffset(plan, 1400), 110);
  assert.equal(resolvePlaybackOffset(plan, 9999, true), 114);
  assert.equal(resolvePlaybackOffset({ startOffset: 80, timeline: [] }, 500), 80);
});

test('webview renderer shows a neutral message for unavailable content', () => {
  const html = renderPageHtml(
    {},
    {
      kind: 'chapter',
      title: '会员章节',
      content: '',
      contentUnavailable: true,
      contentUnavailableReason: '该章节需要会员，当前暂不提供正文。',
      url: 'https://example.com/chapter/1',
      prevUrl: '',
      nextUrl: ''
    }
  );
  assert.match(html, /class="content-unavailable"/);
  assert.match(html, /该章节需要会员，当前暂不提供正文。/);
  assert.match(html, /data-add-bookshelf[^>]*>加入书架<\/button>/);
  assert.match(html, /id="refresh"[^>]*aria-label="刷新当前页面"/);
  assert.doesNotMatch(html, /id="searchAction"/);
  assert.doesNotMatch(html, /<p class="source">https:\/\//);
  assert.doesNotMatch(html, /"value":"https:\/\//);
});

test('search results are flat and always open the catalog', () => {
  const page = {
    kind: 'search',
    query: '完美世界',
    items: [
      {
        text: '完美世界',
        meta: '辰东',
        chaptersUrl: 'https://example.com/book/1/',
        url: 'https://example.com/book/1/1.html'
      }
    ],
    groups: [
      {
        source: 'example',
        label: '示例站点',
        items: [
          {
            text: '完美世界',
            meta: '辰东',
            chaptersUrl: 'https://example.com/book/1/',
            url: 'https://example.com/book/1/1.html'
          }
        ],
        error: ''
      }
    ]
  };
  const html = renderPageHtml({}, page);
  assert.doesNotMatch(html, /id="searchModeFilter"/);
  assert.doesNotMatch(html, /class="search-group/);
  assert.doesNotMatch(html, /class="button search-action"/);
  assert.match(html, /class="search-results-flat"/);
  assert.match(html, /data-open-url="https:\/\/example\.com\/book\/1\/"/);
  assert.match(html, /data-reading-url="https:\/\/example\.com\/book\/1\/1\.html"/);
  assert.match(html, /data-book-title="完美世界"/);
});

test('catalog and chapter links preserve the book title', () => {
  const catalogHtml = renderPageHtml(
    {},
    {
      kind: 'list',
      bookTitle: '完美世界',
      items: [{ text: '第一章', url: 'https://example.com/chapter/1' }]
    }
  );
  assert.match(catalogHtml, /class="item-link"[^>]*data-book-title="完美世界"/);

  const chapterHtml = renderPageHtml(
    {},
    {
      kind: 'chapter',
      bookTitle: '完美世界',
      title: '第一章',
      content: '正文',
      prevUrl: 'https://example.com/chapter/0',
      nextUrl: 'https://example.com/chapter/2'
    }
  );
  assert.match(chapterHtml, /data-book-title="完美世界"/);
});

test('catalog unavailable page offers a start reading action', () => {
  const html = renderPageHtml(
    {},
    {
      kind: 'catalog-unavailable',
      title: '示例作品',
      readingUrl: 'https://example.com/chapter/1'
    }
  );

  assert.match(html, /暂无目录/);
  assert.match(
    html,
    /class="button catalog-start-button"[^>]*data-open-url="https:\/\/example\.com\/chapter\/1"/
  );
});

test('reading history starts without the legacy divider section', () => {
  const html = renderPageHtml({}, { kind: 'history', items: [] }, [
    { title: '完美世界', url: 'https://example.com/book/1' }
  ]);

  assert.match(html, /class="history-section-head"/);
  assert.doesNotMatch(html, /class="history-page-section"/);
  assert.match(html, /class="history-title">完美世界<\/span>/);
  assert.doesNotMatch(html, /<span class="history-url">https:\/\//);
});

test('bookshelf page lists saved books with a remove action', () => {
  const html = renderPageHtml(
    {},
    {
      kind: 'bookshelf',
      items: [
        {
          key: 'catalog:https://example.com/book/1',
          title: '完美世界',
          author: '辰东',
          url: 'https://example.com/book/1'
        }
      ]
    }
  );

  assert.match(html, /class="bookshelf-view"/);
  assert.match(html, /data-upload-local-novel[^>]*>上传本地小说<\/button>/);
  assert.match(html, /完美世界/);
  assert.match(html, /class="history-meta">辰东<\/span>/);
  assert.doesNotMatch(html, /<span class="history-meta">https:\/\//);
  assert.match(html, /data-remove-bookshelf="catalog:https:\/\/example\.com\/book\/1"/);
});

test('local novel text is split into readable chapters', () => {
  const chapters = splitNovelText(
    '作者的话\n\n第一章 初见\n\n第一段正文。\n\n第二段正文。\n\n第二章 再会\n\n第二章正文。',
    '测试小说'
  );

  assert.equal(chapters.length, 2);
  assert.equal(chapters[0].title, '第一章 初见');
  assert.match(chapters[0].content, /作者的话/);
  assert.match(chapters[0].content, /第一段正文/);
  assert.equal(chapters[1].title, '第二章 再会');
  assert.equal(chapters[1].content, '第二章正文。');
});

test('local novel text detects GB18030 encoded Chinese TXT files', () => {
  const gb18030 = Buffer.from([
    0xb5, 0xda, 0xd2, 0xbb, 0xd5, 0xc2, 0x20, 0xbf, 0xaa, 0xca, 0xbc, 0x0a, 0x0a, 0xd5, 0xfd, 0xce,
    0xc4
  ]);

  assert.equal(decodeNovel(gb18030), '第一章 开始\n\n正文');
});

test('local novel store persists imported text and removes its data file', async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), 'xiaoxiaoshuo-local-'));
  const values = new Map();
  const storage = {
    get(key, fallback) {
      return values.has(key) ? values.get(key) : fallback;
    },
    async update(key, value) {
      values.set(key, value);
    }
  };

  try {
    const store = new LocalNovelStore(storage, { fsPath: rootDir });
    const book = await store.importBuffer(
      Buffer.from('第一章 开始\n\n正文。\n\n第二章 继续\n\n更多正文。', 'utf8'),
      '本地测试.txt'
    );

    assert.equal(book.title, '本地测试');
    assert.equal(book.chapterCount, 2);
    assert.ok(book.fileSize > 0);
    assert.equal(store.books.length, 1);
    assert.equal((await store.getBook(book.id)).chapters[1].title, '第二章 继续');

    const reloaded = new LocalNovelStore(storage, { fsPath: rootDir });
    assert.equal(reloaded.books[0].title, '本地测试');
    assert.equal((await reloaded.getBook(book.id)).chapters.length, 2);

    await reloaded.remove(book.id);
    assert.equal(reloaded.books.length, 0);
    assert.deepEqual(await fs.readdir(path.join(rootDir, 'local-novels')), []);
  } finally {
    await fs.rm(rootDir, { recursive: true, force: true });
  }
});

test('bookshelf and local pages expose local novel actions', () => {
  const html = renderPageHtml(
    {},
    {
      kind: 'bookshelf',
      items: [
        {
          key: 'local:abc123',
          kind: 'local',
          localId: 'abc123',
          title: '本地书',
          chapterCount: 12,
          url: 'local:abc123'
        }
      ]
    }
  );
  const catalogHtml = renderPageHtml(
    {},
    {
      kind: 'local-list',
      localBookId: 'abc123',
      title: '本地书',
      items: [{ index: 0, text: '第一章 开始' }]
    }
  );
  const chapterHtml = renderPageHtml(
    {},
    {
      kind: 'local-chapter',
      localBookId: 'abc123',
      localChapterIndex: 0,
      title: '第一章 开始',
      bookTitle: '本地书',
      content: '本地正文。',
      chapterCount: 1
    }
  );

  assert.match(html, /data-open-local-book="abc123"/);
  assert.match(html, /本地 TXT · 12 章/);
  assert.match(catalogHtml, /data-open-local-chapter="0"[^>]*data-local-book-id="abc123"/);
  assert.match(chapterHtml, /本地正文。/);
  assert.match(chapterHtml, /data-open-local-catalog="abc123"/);
});

test('search results only show the current result count', () => {
  const page = {
    kind: 'search',
    query: '完美世界',
    pendingCount: 2,
    items: [{ text: '完美世界', chaptersUrl: 'https://example.com/book/1/' }],
    groups: [
      {
        source: 'example',
        label: '示例站点',
        items: [{ text: '完美世界', chaptersUrl: 'https://example.com/book/1/' }],
        error: '示例站点搜索失败'
      }
    ]
  };
  const html = renderPageHtml({}, page);

  assert.match(html, /共找到 1 个结果，正在继续搜索…/);
  assert.doesNotMatch(html, /网站搜索失败|部分来源搜索失败|class="search-alert"/);
  assert.doesNotMatch(html, /\.search-alert\s*\{/);

  page.pendingCount = 0;
  const completedHtml = renderPageHtml({}, page);
  assert.match(completedHtml, /共找到 1 个结果。/);
  assert.doesNotMatch(completedHtml, /网站搜索失败|部分来源搜索失败|class="search-alert"/);
});

test('history store deduplicates and persists history', async () => {
  const values = new Map();
  const storage = {
    get(key, fallback) {
      return values.has(key) ? values.get(key) : fallback;
    },
    async update(key, value) {
      values.set(key, value);
    }
  };
  const store = new HistoryStore(storage);
  await store.rememberSearch('完美世界');
  await store.rememberSearch('盘龙');
  await store.rememberSearch('完美世界');
  assert.deepEqual(store.searchHistory, ['完美世界', '盘龙']);
  await store.deleteSearchHistory('盘龙');
  assert.deepEqual(store.searchHistory, ['完美世界']);
});

test('history store records only chapter pages in reading history', async () => {
  const values = new Map();
  const storage = {
    get(key, fallback) {
      return values.has(key) ? values.get(key) : fallback;
    },
    async update(key, value) {
      values.set(key, value);
    }
  };
  const store = new HistoryStore(storage);

  await store.rememberPage({
    kind: 'list',
    title: '完美世界',
    url: 'https://example.com/book/1/'
  });
  assert.equal(store.history.length, 0);

  await store.rememberPage({
    kind: 'chapter',
    title: '第一章',
    bookTitle: '完美世界',
    url: 'https://example.com/chapter/1'
  });
  assert.equal(store.history.length, 1);
  assert.equal(store.history[0].kind, 'chapter');
  assert.equal(store.history[0].title, '第一章');
  assert.equal(store.history[0].bookTitle, '完美世界');
});

test('history store drops legacy mixed history without a chapter type', () => {
  const storage = {
    get(key, fallback) {
      return key === 'xiaoxiaoshuo.history'
        ? [
            { title: '搜索点击', url: 'https://example.com/search?q=1' },
            { title: '目录', url: 'https://example.com/book/1/' },
            { kind: 'chapter', title: '第一章', url: 'https://example.com/chapter/1' }
          ]
        : fallback;
    }
  };
  const store = new HistoryStore(storage);

  assert.deepEqual(store.history, [
    { kind: 'chapter', title: '第一章', url: 'https://example.com/chapter/1' }
  ]);
});

test('bookshelf store persists books and avoids duplicates', async () => {
  const values = new Map();
  const storage = {
    get(key, fallback) {
      return values.has(key) ? values.get(key) : fallback;
    },
    async update(key, value) {
      values.set(key, value);
    }
  };
  const store = new BookshelfStore(storage);
  const page = {
    kind: 'chapter',
    title: '第一章 | 完美世界',
    bookTitle: '完美世界',
    author: '辰东',
    url: 'https://example.com/chapter/1',
    catalogUrl: 'https://example.com/book/1'
  };

  await store.addPage(page);
  await store.addPage(page);
  assert.equal(store.books.length, 1);
  assert.equal(store.books[0].title, '完美世界');
  assert.equal(store.books[0].url, 'https://example.com/book/1');
  assert.equal(store.hasPage(page), true);

  await store.remove(store.books[0].key);
  assert.equal(store.books.length, 0);
});

test('bookshelf store adds local novels without an HTTP URL', async () => {
  const values = new Map();
  const storage = {
    get(key, fallback) {
      return values.has(key) ? values.get(key) : fallback;
    },
    async update(key, value) {
      values.set(key, value);
    }
  };
  const store = new BookshelfStore(storage);

  await store.addLocalBook({ id: 'local-1', title: '本地书', chapterCount: 8 });

  assert.equal(store.books.length, 1);
  assert.equal(store.books[0].key, 'local:local-1');
  assert.equal(store.books[0].kind, 'local');
  assert.equal(store.books[0].chapterCount, 8);
});

test('navigation store maintains bounded back and forward state', () => {
  const navigation = new NavigationStore();
  navigation.pushCurrent({ kind: 'home' });
  navigation.pushForward({ kind: 'chapter', url: 'https://example.com/2' });
  assert.equal(navigation.backAvailable, true);
  assert.equal(navigation.forwardAvailable, true);
  assert.deepEqual(navigation.takeForward(), {
    kind: 'chapter',
    url: 'https://example.com/2'
  });
  assert.equal(navigation.forwardAvailable, false);
});

test('account center pages do not enter navigation history', () => {
  const navigation = new NavigationStore();
  navigation.pushCurrent({ kind: 'search', query: '测试' });
  navigation.pushCurrent({ kind: 'account' });
  navigation.pushCurrent({ kind: 'login' });
  navigation.pushBack({ kind: 'account' }, true);
  navigation.pushForward({ kind: 'login' });

  assert.deepEqual(navigation.backStack, [{ kind: 'search', query: '测试' }]);
  assert.deepEqual(navigation.forwardStack, []);
});

test('bookshelf pages do not enter route history', () => {
  const navigation = new NavigationStore();
  navigation.pushCurrent({ kind: 'bookshelf' });
  navigation.pushForward({ kind: 'bookshelf' });

  assert.equal(navigation.backAvailable, false);
  assert.equal(navigation.forwardAvailable, false);
});

test('reader analytics resolves a book title after a dot separator', () => {
  assert.equal(getReaderBookTitle({ title: 'Chapter 1 · Book Name' }), 'Book Name');
});

test('audiobook player plays adjacent segments, prefetches one plan and reports listening time', async () => {
  const harness = createAudiobookPlayerHarness((message) => {
    if (message.command === 'ttsVoices') {
      return {
        defaultVoiceId: 'voice-1',
        voices: [{ id: 'voice-1', label: '音色一' }]
      };
    }
    if (message.command !== 'ttsSynthesize') {
      return undefined;
    }
    const offset = message.input.absoluteOffset;
    const segments =
      offset === 0
        ? [createAudioSegment('segment-0', 0, 1000), createAudioSegment('segment-1', 1000, 1000)]
        : [createAudioSegment('segment-2', 0, 1000)];
    return {
      chapterTitle: '第一章',
      startOffset: offset,
      endOffset: offset + 400,
      hasMore: offset === 0,
      rate: 1,
      voice: 'voice-1',
      segments,
      timeline: []
    };
  });

  try {
    await harness.player.start(
      {
        chapterUrl: 'https://example.com/chapter/1',
        chapterTitle: '第一章',
        bookTitle: '示例作品',
        bookKey: '示例作品',
        source: 'example',
        nextUrl: ''
      },
      0
    );
    await harness.flush();

    assert.equal(harness.element('audiobookPlayer').hidden, false);
    assert.equal(harness.element('audiobookStatus').textContent, '正在播放');
    assert.match(harness.element('audiobookAudio').src, /token=segment-0/);
    assert.match(harness.element('audiobookVoice').children[0].textContent, /^✓ 音色一/);
    assert.deepEqual(
      harness.synthInputs.map((input) => input.absoluteOffset),
      [0, 400]
    );
    assert.deepEqual(
      harness.prefetchedUrls.map((url) => new URL(url).searchParams.get('token')),
      ['segment-1']
    );

    harness.element('audiobookAudio').dispatch('ended');
    await harness.flush();
    assert.match(harness.element('audiobookAudio').src, /token=segment-1/);

    harness.element('audiobookAudio').dispatch('ended');
    await harness.flush();
    assert.match(harness.element('audiobookAudio').src, /token=segment-2/);
    assert.equal(harness.element('audiobookStatus').textContent, '正在播放');

    await new Promise((resolve) => setTimeout(resolve, 1050));
    harness.element('audiobookStop').dispatch('click');
    const sessionEvent = harness.messages.find(
      (message) => message.command === 'ttsTrack' && message.eventType === 'audiobook_session'
    );
    assert.ok(sessionEvent.input.durationMs >= 1000);
    assert.equal(harness.element('audiobookPlayer').hidden, true);
    assert.equal(harness.element('audiobookAudio').src, '');
  } finally {
    harness.dispose();
  }
});

test('audiobook player automatically advances chapters and releases old playback on book change', async () => {
  const harness = createAudiobookPlayerHarness((message) => {
    if (message.command === 'ttsVoices') {
      return { defaultVoiceId: 'voice-1', voices: [{ id: 'voice-1', label: '音色一' }] };
    }
    if (message.command === 'ttsSynthesize') {
      const token = message.input.chapterUrl.endsWith('/2') ? 'chapter-2' : 'chapter-1';
      return {
        chapterTitle: token === 'chapter-2' ? '第二章' : '第一章',
        startOffset: 0,
        endOffset: 100,
        hasMore: false,
        rate: 1,
        voice: 'voice-1',
        segments: [createAudioSegment(token, 0, 1000)],
        timeline: []
      };
    }
    return undefined;
  });

  try {
    await harness.player.start(
      {
        chapterUrl: 'https://example.com/chapter/1',
        chapterTitle: '第一章',
        bookTitle: '示例作品',
        bookKey: '示例作品',
        source: 'example',
        nextUrl: 'https://example.com/chapter/2'
      },
      0
    );
    await harness.flush();
    harness.element('audiobookAudio').dispatch('ended');
    await harness.flush(6);

    const openMessage = harness.messages.find(
      (message) => message.command === 'openAudiobookChapter'
    );
    assert.equal(openMessage.url, 'https://example.com/chapter/2');
    assert.equal(harness.synthInputs.at(-1).chapterUrl, 'https://example.com/chapter/2');
    assert.match(harness.element('audiobookAudio').src, /token=chapter-2/);

    harness.player.onPageUpdate({
      audiobookContext: {
        chapterUrl: 'https://example.com/chapter/2',
        chapterTitle: '第二章',
        bookKey: '示例作品',
        nextUrl: ''
      }
    });
    assert.equal(harness.element('audiobookChapter').textContent, '第二章');
    assert.equal(harness.element('audiobookAudio').src !== '', true);

    harness.player.onPageUpdate({
      audiobookContext: {
        chapterTitle: '另一本书',
        bookKey: '另一本书'
      }
    });
    assert.equal(harness.element('audiobookPlayer').hidden, true);
    assert.equal(harness.element('audiobookAudio').src, '');
  } finally {
    harness.dispose();
  }
});

test('audiobook player surfaces permission rejection without affecting the page', async () => {
  const harness = createAudiobookPlayerHarness((message) => {
    if (message.command === 'ttsVoices') {
      return {
        __error: true,
        name: 'ServerRequestError',
        message: '当前账号没有听书权限。',
        status: 403
      };
    }
    return undefined;
  });

  try {
    await harness.player.start(
      {
        chapterUrl: 'https://example.com/chapter/1',
        chapterTitle: '第一章',
        bookTitle: '示例作品',
        bookKey: '示例作品',
        source: 'example',
        nextUrl: ''
      },
      0
    );
    await harness.flush();

    assert.match(harness.element('audiobookStatus').textContent, /没有听书权限/);
    assert.equal(harness.element('audiobookRetry').hidden, false);
    assert.equal(harness.element('audiobookAudio').src, '');
    const errorEvent = harness.messages.find(
      (message) => message.command === 'ttsTrack' && message.eventType === 'audiobook_error'
    );
    assert.equal(errorEvent.input.errorType, 'permission');
  } finally {
    harness.dispose();
  }
});

test('audiobook player cancels an in-flight synthesis when stopped or switched to another book', async () => {
  const firstHarness = createAudiobookPlayerHarness((message) => {
    if (message.command === 'ttsVoices') {
      return { defaultVoiceId: 'voice-1', voices: [{ id: 'voice-1', label: '音色一' }] };
    }
    return undefined;
  });
  const secondHarness = createAudiobookPlayerHarness((message) => {
    if (message.command === 'ttsVoices') {
      return { defaultVoiceId: 'voice-1', voices: [{ id: 'voice-1', label: '音色一' }] };
    }
    return undefined;
  });

  try {
    const context = {
      chapterUrl: 'https://example.com/chapter/1',
      chapterTitle: '第一章',
      bookTitle: '示例作品',
      bookKey: '示例作品',
      source: 'example',
      nextUrl: ''
    };
    const firstStart = firstHarness.player.start(context, 0);
    await firstHarness.flush();
    firstHarness.element('audiobookStop').dispatch('click');
    await firstStart;
    assert.ok(firstHarness.messages.some((message) => message.command === 'ttsCancel'));

    const secondStart = secondHarness.player.start(context, 0);
    await secondHarness.flush();
    secondHarness.player.onPageUpdate({
      audiobookContext: { bookKey: '另一本书' }
    });
    await secondStart;
    assert.ok(secondHarness.messages.some((message) => message.command === 'ttsCancel'));
    assert.equal(secondHarness.element('audiobookPlayer').hidden, true);
  } finally {
    firstHarness.dispose();
    secondHarness.dispose();
  }
});

test('audiobook player reports expired audio, retries and switches rate and voice at the same text position', async () => {
  let synthCount = 0;
  const harness = createAudiobookPlayerHarness((message) => {
    if (message.command === 'ttsVoices') {
      return {
        defaultVoiceId: 'voice-1',
        voices: [
          { id: 'voice-1', label: '音色一' },
          { id: 'voice-2', label: '音色二' }
        ]
      };
    }
    if (message.command === 'ttsProbeAudio') {
      return { status: 404 };
    }
    if (message.command === 'ttsSynthesize') {
      synthCount += 1;
      const offset = message.input.absoluteOffset;
      return {
        chapterTitle: '第一章',
        startOffset: offset,
        endOffset: offset + 100,
        hasMore: false,
        rate: message.input.rate,
        voice: message.input.voice,
        segments: [createAudioSegment(`retry-${synthCount}`, 0, 1000)],
        timeline: [{ startMs: 0, endMs: 1000, startOffset: offset, endOffset: offset + 10 }]
      };
    }
    return undefined;
  });

  try {
    await harness.player.start(
      {
        chapterUrl: 'https://example.com/chapter/1',
        chapterTitle: '第一章',
        bookTitle: '示例作品',
        bookKey: '示例作品',
        source: 'example',
        nextUrl: ''
      },
      100
    );
    await harness.flush();
    harness.element('audiobookAudio').dispatch('error');
    await harness.flush(5);

    assert.match(harness.element('audiobookStatus').textContent, /音频地址已过期/);
    assert.equal(harness.element('audiobookRetry').hidden, false);

    harness.element('audiobookRetry').dispatch('click');
    await harness.flush(5);
    assert.equal(synthCount, 2);
    assert.equal(harness.element('audiobookStatus').textContent, '正在播放');

    harness.element('audiobookAudio').currentTime = 0.5;
    harness.element('audiobookRate').value = '1.5';
    harness.element('audiobookRate').dispatch('change');
    await harness.flush(5);
    assert.equal(harness.synthInputs.at(-1).rate, 1.5);
    assert.equal(harness.synthInputs.at(-1).absoluteOffset, 105);

    const voiceOptions = harness.element('audiobookVoice').children;
    assert.match(voiceOptions[0].textContent, /^✓ 音色一/);
    assert.doesNotMatch(voiceOptions[1].textContent, /^✓ /);

    harness.element('audiobookVoice').value = 'voice-2';
    harness.element('audiobookVoice').dispatch('change');
    await harness.flush(5);
    assert.equal(harness.synthInputs.at(-1).voice, 'voice-2');
    assert.doesNotMatch(voiceOptions[0].textContent, /^✓ /);
    assert.match(voiceOptions[1].textContent, /^✓ 音色二/);
  } finally {
    harness.dispose();
  }
});

test('audiobook player stops when cumulative listening quota is exhausted', async () => {
  const harness = createAudiobookPlayerHarness((message) => {
    if (message.command === 'ttsVoices') {
      return { defaultVoiceId: 'voice-1', voices: [{ id: 'voice-1', label: '音色一' }] };
    }
    if (message.command === 'ttsSynthesize') {
      return {
        chapterTitle: '第一章',
        startOffset: 0,
        endOffset: 100,
        hasMore: false,
        rate: 1,
        voice: message.input.voice,
        audiobookRemainingMs: 100,
        segments: [createAudioSegment('quota-1', 0, 1000)],
        timeline: []
      };
    }
    return undefined;
  });

  try {
    await harness.player.start(
      {
        chapterUrl: 'https://example.com/chapter/1',
        chapterTitle: '第一章',
        bookTitle: '示例作品',
        bookKey: '示例作品',
        source: 'example',
        nextUrl: ''
      },
      0
    );
    await harness.flush();
    await new Promise((resolve) => setTimeout(resolve, 140));
    harness.element('audiobookAudio').dispatch('timeupdate');

    assert.match(harness.element('audiobookStatus').textContent, /听书时长已用完/);
    assert.equal(harness.element('audiobookAudio').paused, true);
    assert.equal(harness.element('audiobookRetry').hidden, false);
    assert.equal(harness.element('audiobookToggle').textContent, '继续');
    assert.ok(
      harness.messages.some(
        (message) =>
          message.command === 'ttsTrack' &&
          message.eventType === 'audiobook_error' &&
          message.input.errorType === 'permission'
      )
    );
  } finally {
    harness.dispose();
  }
});

function createAudioSegment(token, startMs, durationMs) {
  return {
    url: `https://xiaoxiaoshuo.top/api/tts/audio/${'a'.repeat(64)}?token=${token}`,
    byteStart: 0,
    byteEnd: 10,
    startMs,
    durationMs
  };
}

function createAudiobookPlayerHarness(responder) {
  class FakeClassList {
    constructor() {
      this.values = new Set();
    }

    toggle(name, force) {
      if (force) {
        this.values.add(name);
      } else {
        this.values.delete(name);
      }
    }
  }

  class FakeElement {
    constructor(id) {
      this.id = id;
      this.hidden = id === 'audiobookPlayer';
      this.disabled = false;
      this.textContent = '';
      this.value = id === 'audiobookRate' ? '1' : '';
      this.src = '';
      this.paused = true;
      this.ended = false;
      this.currentTime = 0;
      this.readyState = 0;
      this.listeners = new Map();
      this.children = [];
      this.classList = new FakeClassList();
    }

    addEventListener(type, listener, options) {
      const listeners = this.listeners.get(type) || [];
      listeners.push({ listener, once: Boolean(options?.once) });
      this.listeners.set(type, listeners);
    }

    dispatch(type) {
      for (const entry of [...(this.listeners.get(type) || [])]) {
        entry.listener();
        if (entry.once) {
          this.listeners.set(
            type,
            (this.listeners.get(type) || []).filter((candidate) => candidate !== entry)
          );
        }
      }
    }

    play() {
      this.paused = false;
      this.ended = false;
      this.readyState = 4;
      this.dispatch('playing');
      return Promise.resolve();
    }

    pause() {
      if (!this.paused) {
        this.paused = true;
        this.dispatch('pause');
      }
    }

    load() {}

    removeAttribute(name) {
      if (name === 'src') {
        this.src = '';
      }
    }

    append(element) {
      this.children.push(element);
    }

    replaceChildren() {
      this.children = [];
    }

    setAttribute() {}
  }

  const elementIds = [
    'audiobookPlayer',
    'audiobookAudio',
    'audiobookChapter',
    'audiobookStatus',
    'audiobookToggle',
    'audiobookStop',
    'audiobookRetry',
    'audiobookProgress',
    'audiobookTime',
    'audiobookRate',
    'audiobookVoice'
  ];
  const elements = new Map(elementIds.map((id) => [id, new FakeElement(id)]));
  const localStorage = new Map();
  const windowListeners = [];
  const messages = [];
  const synthInputs = [];
  const prefetchedUrls = [];
  const windowObject = {
    document: {
      getElementById(id) {
        return elements.get(id);
      },
      createElement() {
        return new FakeElement('option');
      }
    },
    localStorage: {
      getItem(key) {
        return localStorage.get(key) || null;
      },
      setItem(key, value) {
        localStorage.set(key, String(value));
      }
    },
    fetch(url) {
      prefetchedUrls.push(String(url));
      return Promise.resolve({ arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)) });
    },
    addEventListener(type, listener) {
      if (type === 'message') {
        windowListeners.push(listener);
      }
    },
    setInterval() {
      return 1;
    },
    clearInterval() {},
    setTimeout,
    clearTimeout
  };

  const sendResponse = (requestId, result) => {
    const data = result?.__error
      ? {
          command: 'ttsResponse',
          requestId,
          ok: false,
          error: {
            name: result.name || 'Error',
            message: result.message,
            status: result.status || 0
          }
        }
      : {
          command: 'ttsResponse',
          requestId,
          ok: true,
          data: result
        };
    windowListeners.forEach((listener) => listener({ data }));
  };

  const vscode = {
    postMessage(message) {
      messages.push(message);
      if (message.command === 'ttsSynthesize') {
        synthInputs.push(message.input);
      }
      if (['ttsVoices', 'ttsSynthesize', 'ttsProbeAudio'].includes(message.command)) {
        const result = responder(message);
        if (result !== undefined) {
          Promise.resolve(result).then((value) => sendResponse(message.requestId, value));
        }
      }
    }
  };

  const browserInstall = new Function(`return (${installAudiobookPlayer.toString()})`)();

  return {
    element(id) {
      return elements.get(id);
    },
    messages,
    player: browserInstall(windowObject, {
      vscode,
      formatPlaybackTime,
      resolvePlaybackOffset
    }),
    prefetchedUrls,
    synthInputs,
    async flush(times = 4) {
      for (let index = 0; index < times; index += 1) {
        await new Promise((resolve) => setImmediate(resolve));
      }
    },
    dispose() {
      elements.get('audiobookStop').dispatch('click');
    }
  };
}
