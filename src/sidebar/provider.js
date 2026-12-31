const vscode = require('vscode');
const {
  trackAudiobookEvent,
  trackBookOpen,
  trackLocalUpload,
  trackReaderOpen,
  trackReaderSession,
  trackSearch
} = require('../analytics');
const { isLikelyUrl, normalizeUrl } = require('../core/url');
const { searchBooks } = require('../search/service');
const { BookshelfStore } = require('./stores/bookshelf-store');
const { HistoryStore } = require('./stores/history-store');
const { LocalNovelStore } = require('./stores/local-novel-store');
const { NavigationStore } = require('./stores/navigation-store');
const { PageCache } = require('./stores/page-cache');
const { RequestManager } = require('./stores/request-manager');
const { AudiobookRequestManager } = require('./stores/audiobook-request-manager');
const { createServerApi } = require('../server/client');
const {
  renderHomeHtml,
  renderPageUpdate,
  renderSearchBody,
  renderSearchSuggestions
} = require('../ui/renderer');

const VIEW_CONTAINER_ID = 'xiaoxiaoshuoSidebar';
const VIEW_ID = 'xiaoxiaoshuo.readerView';

class NovelReaderSidebarProvider {
  constructor(extensionUri, storage, analyticsContext, storageUri) {
    this.extensionUri = extensionUri;
    this.storage = storage;
    this.analyticsContext = analyticsContext;
    this.bookshelfStore = new BookshelfStore(storage);
    this.historyStore = new HistoryStore(storage);
    this.localNovelStore = new LocalNovelStore(storage, storageUri);
    this.accountSession = analyticsContext.accountSession;
    this.serverApi = createServerApi(analyticsContext, {
      accountSession: this.accountSession
    });
    this.accountChangeDisposable = this.accountSession.onDidChange((reason) =>
      this.handleAccountSessionChange(reason)
    );
    this.pageCache = new PageCache((url, options) => this.serverApi.resolvePage(url, options));
    this.navigationStore = new NavigationStore();
    this.requestManager = new RequestManager();
    this.audiobookRequestManager = new AudiobookRequestManager();
    this.currentPage = undefined;
    this.loadSequence = 0;
    this.currentUrl = '';
    this.currentMode = 'url';
    this.currentQuery = '';
    this.searchInputQuery = '';
    this.chapterPageKey = '';
    this.readerSession = undefined;
    this.readerSessionTimer = undefined;
    this.visibilityDisposable = undefined;
    this.viewDisposable = undefined;
    this.view = undefined;
    this.webviewReady = false;
    this.pendingPageView = undefined;
    this.accountReturnState = undefined;
    this.loginPending = false;
    this.remoteHistory = [];
    this.remoteSearchHistory = [];
    this.syncedHistoryUrls = new Set();
    this.syncPending = false;
    this.historyDeletePending = false;
  }

  get history() {
    const localItems = this.historyStore.history;
    const local = localItems.map((item) => ({
      ...item,
      source: this.syncedHistoryUrls?.has(item.url) ? 'synced' : 'local'
    }));
    if (!this.accountSession?.loggedIn) {
      return local;
    }
    const localUrls = new Set(localItems.map((item) => item.url));
    const remote = this.remoteHistory
      .filter((item) => !this.syncedHistoryUrls.has(item.url))
      .map((item) => ({
        ...item,
        source: localUrls.has(item.url) ? 'conflict' : 'cloud'
      }));
    return [...local, ...remote].sort(
      (left, right) => (Number(right.lastOpenedAt) || 0) - (Number(left.lastOpenedAt) || 0)
    );
  }

  set history(value) {
    this.historyStore.history = value;
  }

  get bookshelf() {
    return this.bookshelfStore.books;
  }

  get searchHistory() {
    const local = this.historyStore.searchHistory;
    if (!this.accountSession?.loggedIn) {
      return local;
    }
    return [...new Set([...local, ...this.remoteSearchHistory])];
  }

  set searchHistory(value) {
    this.historyStore.searchHistory = value;
  }

  get navigationStack() {
    return this.navigationStore.backStack;
  }

  set navigationStack(value) {
    this.navigationStore.backStack = value;
  }

  get forwardStack() {
    return this.navigationStore.forwardStack;
  }

  set forwardStack(value) {
    this.navigationStore.forwardStack = value;
  }

  async resolveWebviewView(webviewView) {
    await this.accountSession.ready;
    this.visibilityDisposable?.dispose();
    this.viewDisposable?.dispose();
    this.view = webviewView;
    this.webviewReady = false;
    this.pendingPageView = undefined;
    if (this.accountSession.loggedIn) {
      void this.loadRemoteAccountData();
    }
    webviewView.webview.options = {
      enableScripts: true
    };

    webviewView.webview.html = renderHomeHtml(
      webviewView.webview,
      this.currentUrl,
      this.history,
      this.searchHistory
    );

    this.visibilityDisposable = webviewView.onDidChangeVisibility(() => {
      if (webviewView.visible) {
        this.resumeReaderSession();
      } else {
        this.finishReaderSession();
      }
    });
    this.viewDisposable = webviewView.onDidDispose(() => {
      this.finishReaderSession();
      this.audiobookRequestManager.cancelAll();
      this.view = undefined;
      this.webviewReady = false;
      this.pendingPageView = undefined;
      this.visibilityDisposable = undefined;
      this.viewDisposable = undefined;
    });

    webviewView.webview.onDidReceiveMessage(async (message) => {
      if (!message || typeof message.command !== 'string') {
        return;
      }

      if (message.command === 'ready') {
        this.webviewReady = true;
        this.postAccountState();
        this.flushPendingPageView();
        return;
      }

      if (message.command === 'account') {
        await this.showAccount();
        return;
      }

      if (message.command === 'loginRequired') {
        await this.showAccount('请先登录后使用听书。');
        return;
      }

      if (message.command === 'login') {
        await this.loginAccount(message.username, message.password);
        return;
      }

      if (message.command === 'logout') {
        await this.logoutAccount();
        return;
      }

      if (message.command === 'syncHistory') {
        await this.syncLocalHistoryToCloud();
        return;
      }

      if (await this.handleAudiobookMessage(message)) {
        return;
      }

      if (message.command === 'load') {
        const value = String(message.value || message.url || '').trim();
        if (!value) {
          this.showToast('请输入书名或地址。');
          return;
        }

        if (isLikelyUrl(value)) {
          const normalized = normalizeUrl(value);
          if (!normalized.ok) {
            this.showToast(normalized.message);
            return;
          }
          await this.openUrl(normalized.url);
        } else {
          await this.search(value, true);
        }
        return;
      }

      if (message.command === 'search') {
        await this.search(message.query, !message.replace);
        return;
      }

      if (message.command === 'back') {
        await this.goBack();
        return;
      }

      if (message.command === 'forward') {
        await this.goForward();
        return;
      }

      if (message.command === 'history') {
        await this.showHistory();
        return;
      }

      if (message.command === 'bookshelf') {
        await this.showBookshelf();
        return;
      }

      if (message.command === 'addBookshelf') {
        await this.addCurrentPageToBookshelf();
        return;
      }

      if (message.command === 'removeBookshelf') {
        await this.removeBookshelfItem(message.key);
        return;
      }

      if (message.command === 'uploadLocalNovel') {
        await this.importLocalNovel();
        return;
      }

      if (message.command === 'openLocalBook') {
        await this.openLocalBook(message.id);
        return;
      }

      if (message.command === 'openLocalChapter') {
        await this.openLocalChapter(message.id, message.index);
        return;
      }

      if (message.command === 'refresh') {
        await this.refresh();
        return;
      }

      if (message.command === 'deleteSearchHistory') {
        await this.deleteSearchHistory(message.query);
        return;
      }

      if (message.command === 'clearSearchHistory') {
        await this.clearSearchHistory();
        return;
      }

      if (message.command === 'deleteReadingHistory') {
        await this.deleteReadingHistory(message.url);
        return;
      }

      if (message.command === 'deleteReadingHistoryItems') {
        await this.deleteReadingHistoryItems(message.urls);
        return;
      }

      if (message.command === 'clearReadingHistory') {
        await this.clearReadingHistory();
        return;
      }

      if (message.command === 'openItem') {
        this.trackOpenClick(message);
        const normalized = normalizeUrl(message.url);
        if (!normalized.ok) {
          this.showToast(normalized.message);
          return;
        }

        const readingValue = String(message.readingUrl || '').trim();
        const normalizedReading = readingValue ? normalizeUrl(readingValue) : undefined;
        const fallbackUrl = normalizedReading?.ok ? normalizedReading.url : '';
        if (message.catalogMissing && fallbackUrl) {
          await this.showCatalogUnavailablePage(
            {
              title: message.title,
              readingUrl: fallbackUrl
            },
            true
          );
          return;
        }

        await this.openUrl(normalized.url, {
          preserveSearchInput: true,
          fallbackUrl,
          title: message.title,
          bookTitle: message.bookTitle
        });
        return;
      }
    });

    if (
      this.currentMode === 'local' &&
      (this.currentPage?.kind === 'local-list' || this.currentPage?.kind === 'local-chapter')
    ) {
      this.presentPage(this.withNavigation(this.currentPage));
    } else if (this.currentMode === 'account') {
      this.showAccount();
    } else if (this.currentMode === 'bookshelf') {
      this.showBookshelf(false);
    } else if (this.currentMode === 'history') {
      this.showHistory();
    } else if (this.currentMode === 'title' && this.currentQuery) {
      this.search(this.currentQuery, true);
    } else if (this.currentUrl) {
      this.loadPage(this.currentUrl);
    }
  }

  async focus() {
    try {
      await vscode.commands.executeCommand(`workbench.view.extension.${VIEW_CONTAINER_ID}`);
    } catch {
      await vscode.commands.executeCommand(`${VIEW_ID}.focus`);
    }
  }

  async openPrompt() {
    await this.focus();

    const input = await vscode.window.showInputBox({
      title: '打开小小小说',
      prompt: '输入书名或地址，插件会自动识别输入类型。',
      placeHolder: 'https://example.com/book/1.html',
      value: this.currentMode === 'title' ? this.currentQuery : this.currentUrl,
      validateInput(value) {
        return String(value || '').trim() ? undefined : '请输入书名或地址。';
      }
    });

    if (!input) {
      return;
    }

    if (isLikelyUrl(input)) {
      const normalized = normalizeUrl(input);
      if (!normalized.ok) {
        vscode.window.showErrorMessage(normalized.message);
        return;
      }
      await this.openUrl(normalized.url);
      return;
    }

    await this.search(input, true);
  }

  async openUrl(url, options = {}) {
    const normalized = normalizeUrl(url);
    if (!normalized.ok) {
      throw new Error(normalized.message);
    }

    this.finishReaderSession();
    this.pushCurrentPage();
    this.currentUrl = normalized.url;
    this.currentMode = 'url';
    this.currentQuery = '';
    if (!options.preserveSearchInput) {
      this.searchInputQuery = '';
    }

    if (this.view) {
      await this.loadPage(normalized.url, false, options);
    }
  }

  async showCatalogUnavailablePage(pageInfo, pushCurrent = false) {
    if (!this.view) {
      return;
    }
    this.finishReaderSession();
    if (pushCurrent) {
      this.pushCurrentPage();
    }

    this.currentUrl = '';
    this.currentMode = 'url';
    this.currentQuery = '';
    this.currentPage = {
      kind: 'catalog-unavailable',
      source: 'app',
      url: '',
      title: String(pageInfo.title || '').trim() || '暂无目录',
      readingUrl: pageInfo.readingUrl
    };
    ++this.loadSequence;
    this.presentPage(this.withNavigation(this.currentPage));
  }

  async search(query, pushCurrent = true) {
    const value = String(query || '').trim();
    if (!value) {
      return;
    }
    this.finishReaderSession();
    if (pushCurrent) {
      this.pushCurrentPage();
    }
    this.currentMode = 'title';
    this.currentQuery = value;
    this.searchInputQuery = value;
    const sequence = ++this.loadSequence;
    const requestController = this.beginRequest();
    await this.rememberSearch(value);
    if (!this.view) {
      this.finishRequest(requestController);
      return;
    }

    this.presentPage({
      kind: 'loading',
      url: '',
      value,
      mode: 'title',
      title: '正在搜索',
      message: '正在搜索已支持的小说网站。',
      backAvailable: this.navigationStack.length > 0,
      forwardAvailable: this.forwardStack.length > 0
    });
    const reportProgress = this.createProgressReporter(sequence);
    let hasStreamedResults = false;
    let latestSearchPage;
    let searchTracked = false;
    const trackCurrentSearch = (page, options = {}) => {
      if (searchTracked) {
        return;
      }
      searchTracked = true;
      trackSearch(
        this.analyticsContext,
        page || latestSearchPage || { query: value, items: [], groups: [] },
        options
      );
    };

    try {
      const page = await searchBooks(value, {
        serverApi: this.serverApi,
        signal: requestController.signal,
        onProgress: reportProgress,
        onPartialResults: (partialPage) => {
          latestSearchPage = partialPage;
          if (sequence !== this.loadSequence || !this.view || !this.webviewReady) {
            return;
          }
          this.currentPage = partialPage;
          if (!partialPage.items.length) {
            return;
          }
          hasStreamedResults = true;
          this.view.webview.postMessage({
            command: 'searchResults',
            html: renderSearchBody(partialPage),
            complete: false
          });
        }
      });
      reportProgress({ fraction: 0.99, label: '正在生成搜索结果' });
      if (sequence !== this.loadSequence || !this.view) {
        trackCurrentSearch(page, { interrupted: true });
        return;
      }
      this.currentPage = page;
      trackCurrentSearch(page);
      if (hasStreamedResults) {
        if (this.webviewReady) {
          this.view.webview.postMessage({
            command: 'searchResults',
            html: renderSearchBody(page),
            searchSuggestionsHtml: renderSearchSuggestions(this.searchHistory),
            complete: true
          });
        } else {
          this.presentPage(this.withNavigation(page));
        }
      } else {
        this.presentPage(this.withNavigation(page));
      }
    } catch (error) {
      const interrupted =
        error?.name === 'AbortError' ||
        requestController.signal.aborted ||
        sequence !== this.loadSequence;
      trackCurrentSearch(undefined, interrupted ? { interrupted: true } : { error });
      if (sequence !== this.loadSequence || !this.view) {
        return;
      }
      this.presentPage({
        kind: 'error',
        url: '',
        value,
        mode: 'title',
        title: '搜索失败',
        message: error instanceof Error ? error.message : String(error),
        backAvailable: this.navigationStack.length > 0,
        forwardAvailable: this.forwardStack.length > 0
      });
    } finally {
      this.finishRequest(requestController);
    }
  }

  async goBack() {
    if (this.currentMode === 'account') {
      await this.closeAccountPage();
      return;
    }
    const page = this.navigationStack.pop();
    if (!page || !this.view) {
      this.showToast('没有可返回的上一页。');
      return;
    }

    this.finishReaderSession();
    this.abortActiveRequest();
    this.pushForwardPage(this.currentPage || { kind: 'home' });
    const sequence = ++this.loadSequence;
    await this.restoreNavigationPage(page, sequence);
  }

  async goForward() {
    const page = this.forwardStack.pop();
    if (!page || !this.view) {
      this.showToast('没有可前进的下一页。');
      return;
    }

    this.finishReaderSession();
    this.abortActiveRequest();
    this.pushNavigationPage(this.currentPage || { kind: 'home' }, false);
    const sequence = ++this.loadSequence;
    await this.restoreNavigationPage(page, sequence);
  }

  async restoreNavigationPage(page, sequence) {
    this.finishReaderSession();
    if (page.kind === 'home') {
      this.currentPage = undefined;
      this.currentMode = 'url';
      this.currentQuery = '';
      this.currentUrl = '';
      this.searchInputQuery = '';
      if (sequence !== this.loadSequence || !this.view) {
        return;
      }
      this.presentPage({
        kind: 'home',
        url: '',
        title: '小小小说',
        backAvailable: this.navigationStack.length > 0,
        forwardAvailable: this.forwardStack.length > 0
      });
      return;
    }

    this.currentPage = page;
    if (page.kind === 'search') {
      this.currentMode = 'title';
      this.currentQuery = page.query || '';
      this.searchInputQuery = page.query || '';
    } else if (page.kind === 'history') {
      this.currentMode = 'history';
      this.currentQuery = '';
    } else if (page.kind === 'bookshelf') {
      this.currentMode = 'bookshelf';
      this.currentQuery = '';
    } else if (page.kind === 'local-list' || page.kind === 'local-chapter') {
      this.currentMode = 'local';
      this.currentQuery = '';
      this.currentUrl = '';
    } else {
      this.currentMode = 'url';
      this.currentQuery = '';
      this.currentUrl = page.url || this.currentUrl;
    }

    if (sequence !== this.loadSequence || !this.view) {
      return;
    }

    this.presentPage(this.withNavigation(page));
    this.trackRenderedReaderPage(page);
  }

  getAccountState() {
    const user = this.accountSession.user;
    if (!user) {
      return {
        loggedIn: false
      };
    }
    const audiobook = this.accountSession.permissions.find(
      (permission) => permission.key === 'audiobook'
    );
    let audiobookLabel = '未开通';
    const remainingMs = audiobook?.remainingMs;
    if (audiobook && remainingMs !== null && remainingMs !== undefined) {
      const value = Math.max(0, Number(remainingMs) || 0);
      audiobookLabel = value > 0 ? `剩余 ${formatAudiobookRemaining(value)}` : '已用完';
    } else if (audiobook?.enabled) {
      const expiresAt = audiobook.expiresAt ? Date.parse(audiobook.expiresAt) : 0;
      if (expiresAt && expiresAt <= Date.now()) {
        audiobookLabel = '已到期';
      } else if (expiresAt) {
        audiobookLabel = `有效期至 ${new Date(expiresAt).toLocaleDateString('zh-CN')}`;
      } else if (Number(audiobook.trialMinutes) > 0) {
        audiobookLabel = `${Number(audiobook.trialMinutes)} 分钟试用`;
      } else {
        audiobookLabel = '已开通';
      }
    }
    return {
      loggedIn: true,
      publicId: user.publicId,
      username: user.username,
      audiobookLabel
    };
  }

  createAccountPage(reason = '') {
    const account = this.getAccountState();
    return {
      kind: account.loggedIn ? 'account' : 'login',
      source: 'app',
      url: '',
      title: account.loggedIn ? '账号' : '登录',
      backAvailable: Boolean(this.accountReturnState),
      forwardAvailable: false,
      account,
      lastUsername: this.accountSession.lastUsername,
      message: reason
    };
  }

  async showAccount(reason = '') {
    await this.accountSession.ready;
    if (!this.view) {
      return;
    }
    if (this.currentMode !== 'account') {
      this.finishReaderSession();
      this.abortActiveRequest();
      this.accountReturnState = this.currentPage
        ? {
            page: this.currentPage,
            mode: this.currentMode,
            currentUrl: this.currentUrl,
            currentQuery: this.currentQuery,
            searchInputQuery: this.searchInputQuery
          }
        : undefined;
    }
    const page = this.createAccountPage(reason);
    this.currentPage = page;
    this.currentMode = 'account';
    this.currentQuery = '';
    ++this.loadSequence;
    this.presentPage(page);
  }

  async closeAccountPage() {
    const returnState = this.accountReturnState;
    this.accountReturnState = undefined;
    if (!returnState) {
      this.currentPage = undefined;
      this.currentMode = 'url';
      this.currentUrl = '';
      this.currentQuery = '';
      this.searchInputQuery = '';
      this.presentPage({
        kind: 'home',
        url: '',
        title: '小小小说',
        backAvailable: this.navigationStack.length > 0,
        forwardAvailable: this.forwardStack.length > 0
      });
      return;
    }
    this.currentPage = returnState.page;
    this.currentMode = returnState.mode;
    this.currentUrl = returnState.currentUrl;
    this.currentQuery = returnState.currentQuery;
    this.searchInputQuery = returnState.searchInputQuery;
    this.presentPage(this.withNavigation(returnState.page));
    if (returnState.page.kind === 'chapter' || returnState.page.kind === 'local-chapter') {
      this.startReaderSession(returnState.page);
    }
  }

  async loginAccount(usernameInput, passwordInput) {
    if (this.loginPending) {
      return;
    }
    const username = String(usernameInput || '').trim();
    const password = String(passwordInput || '');
    if (!username || !password) {
      this.postMessage({
        command: 'loginResult',
        ok: false,
        message: '请输入账号和密码。'
      });
      return;
    }

    this.loginPending = true;
    try {
      await this.serverApi.loginAccount({ username, password });
      this.loginPending = false;
      await this.closeAccountPage();
      this.postAccountState();
      void this.loadRemoteAccountData();
      this.showToast('登录成功，已使用当前账号进行听书。');
    } catch (error) {
      this.loginPending = false;
      this.postMessage({
        command: 'loginResult',
        ok: false,
        message: error instanceof Error ? error.message : String(error)
      });
    }
  }

  async logoutAccount() {
    try {
      await this.serverApi.logoutAccount();
    } catch (error) {
      this.showToast(`退出登录状态失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }

  async syncLocalHistoryToCloud() {
    if (!this.accountSession?.loggedIn) {
      await this.showAccount('请先登录后同步本机历史。');
      return;
    }
    if (this.syncPending) {
      return;
    }
    this.syncPending = true;
    try {
      this.updateSyncedHistoryUrls();
      const remoteSearchHistory = new Set(this.remoteSearchHistory);
      const pendingSearchHistory = this.historyStore.searchHistory.filter(
        (query) => !remoteSearchHistory.has(query)
      );
      const pendingReadingHistory = this.historyStore.history.filter(
        (item) => !this.syncedHistoryUrls.has(item.url)
      );
      if (!pendingSearchHistory.length && !pendingReadingHistory.length) {
        this.postMessage({ command: 'historySyncDone', ok: true });
        this.showToast('本机没有需要同步的内容。');
        return;
      }
      for (const query of pendingSearchHistory) {
        await this.serverApi.saveSearchHistory(query);
      }
      for (const item of pendingReadingHistory) {
        await this.serverApi.saveReadingHistory(toCloudReadingHistory(item));
      }
      await this.loadRemoteAccountData({ rethrow: true });
      await this.reconcileSyncedHistory();
      this.postMessage({ command: 'historySyncDone', ok: true });
      this.showToast('本机历史已同步到当前账号云端。');
    } catch (error) {
      this.postMessage({ command: 'historySyncDone', ok: false });
      this.showToast(`同步失败：${error instanceof Error ? error.message : String(error)}`);
    } finally {
      this.syncPending = false;
    }
  }

  postAccountState() {
    this.postMessage({
      command: 'accountState',
      account: this.getAccountState()
    });
  }

  async loadRemoteAccountData({ rethrow = false } = {}) {
    if (!this.accountSession?.loggedIn) {
      this.remoteHistory = [];
      this.remoteSearchHistory = [];
      this.syncedHistoryUrls.clear();
      return;
    }
    const publicId = this.accountSession.user?.publicId;
    try {
      const data = await this.serverApi.getUserData();
      if (!publicId || this.accountSession.user?.publicId !== publicId) {
        return;
      }
      this.remoteSearchHistory = Array.isArray(data.searchHistory)
        ? data.searchHistory.map((item) => String(item || '').trim()).filter(Boolean)
        : [];
      this.remoteHistory = Array.isArray(data.readingHistory)
        ? data.readingHistory
            .map((item) => ({
              url: String(item.chapterUrl || item.key || ''),
              title: String(item.chapterTitle || item.bookTitle || '未命名阅读记录'),
              bookTitle: String(item.bookTitle || ''),
              kind: 'chapter',
              lastOpenedAt: Number(item.updatedAt) || 0,
              source: 'cloud'
            }))
            .filter((item) => item.url)
        : [];
      this.updateSyncedHistoryUrls();
      if (this.currentMode === 'history') {
        this.refreshHistoryPage();
      }
    } catch (error) {
      if (rethrow) {
        throw error;
      }
      // 登录状态允许先完成，云端历史加载失败不影响本机阅读。
    }
  }

  updateSyncedHistoryUrls() {
    const remoteByUrl = new Map(this.remoteHistory.map((item) => [item.url, item]));
    this.syncedHistoryUrls = new Set(
      this.historyStore.history
        .filter((item) => {
          const remote = remoteByUrl.get(item.url);
          return (
            remote && remote.title === item.title && remote.bookTitle === (item.bookTitle || '')
          );
        })
        .map((item) => item.url)
    );
  }

  async reconcileSyncedHistory() {
    const remoteByUrl = new Map(this.remoteHistory.map((item) => [item.url, item]));
    let changed = false;
    this.historyStore.history = this.historyStore.history.map((item) => {
      const remote = remoteByUrl.get(item.url);
      if (!remote || remote.lastOpenedAt <= (Number(item.lastOpenedAt) || 0)) {
        return item;
      }
      changed = true;
      return {
        ...item,
        title: remote.title,
        bookTitle: remote.bookTitle,
        lastOpenedAt: remote.lastOpenedAt
      };
    });
    if (changed) {
      await this.historyStore.persistHistory();
    }
    this.updateSyncedHistoryUrls();
    if (this.currentMode === 'history') {
      this.refreshHistoryPage();
    }
  }

  handleAccountSessionChange(reason) {
    if (!this.accountSession.loggedIn || reason === 'login') {
      this.remoteHistory = [];
      this.remoteSearchHistory = [];
      this.syncedHistoryUrls.clear();
    } else {
      this.updateSyncedHistoryUrls();
    }
    this.postAccountState();
    if (!this.view || !this.webviewReady) {
      return;
    }
    this.view.webview.postMessage({
      command: 'accountSessionChanged',
      reason
    });
    if (this.currentMode === 'account') {
      const page = this.createAccountPage();
      this.currentPage = page;
      this.presentPage(page);
    } else if (this.currentMode === 'history') {
      this.refreshHistoryPage();
    }
  }

  async showHistory(pushCurrent = true) {
    if (!this.view) {
      return;
    }

    this.finishReaderSession();
    this.abortActiveRequest();
    if (pushCurrent) {
      this.pushCurrentPage();
    }
    const page = {
      kind: 'history',
      source: 'app',
      url: '',
      title: '历史',
      accountLoggedIn: Boolean(this.accountSession?.loggedIn)
    };
    this.currentPage = page;
    this.currentMode = 'history';
    this.currentQuery = '';
    ++this.loadSequence;
    this.presentPage({
      kind: 'history',
      url: '',
      title: '历史',
      accountLoggedIn: Boolean(this.accountSession?.loggedIn),
      backAvailable: this.navigationStack.length > 0,
      forwardAvailable: this.forwardStack.length > 0
    });
  }

  async showBookshelf(pushCurrent = true) {
    if (!this.view) {
      return;
    }

    this.finishReaderSession();
    this.abortActiveRequest();
    if (pushCurrent) {
      this.pushCurrentPage();
    }
    const page = {
      kind: 'bookshelf',
      source: 'app',
      url: '',
      title: '书架',
      items: this.bookshelf
    };
    this.currentPage = page;
    this.currentMode = 'bookshelf';
    this.currentQuery = '';
    ++this.loadSequence;
    this.presentPage(this.withNavigation(page));
  }

  async importLocalNovel() {
    const selected = await vscode.window.showOpenDialog({
      canSelectFiles: true,
      canSelectFolders: false,
      canSelectMany: false,
      openLabel: '上传',
      filters: {
        小说文本: ['txt']
      }
    });
    const file = selected?.[0];
    if (!file) {
      return;
    }

    try {
      const content = await vscode.workspace.fs.readFile(file);
      const book = await this.localNovelStore.importBuffer(
        Buffer.from(content),
        file.fsPath.split(/[\\/]/).pop() || file.fsPath
      );
      await this.bookshelfStore.addLocalBook(book);
      trackLocalUpload(this.analyticsContext, book);
      await this.showBookshelf(false);
      this.showToast(`已上传《${book.title}》，共 ${book.chapterCount} 章`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.showToast(`上传失败：${message}`);
      vscode.window.showErrorMessage(`上传本地小说失败：${message}`);
    }
  }

  async openLocalBook(id, pushCurrent = true) {
    if (!this.view) {
      return;
    }

    const book = await this.localNovelStore.getBook(id);
    if (!book) {
      this.showToast('本地小说文件不存在，请重新上传。');
      return;
    }

    this.finishReaderSession();
    this.abortActiveRequest();
    if (pushCurrent) {
      this.pushCurrentPage();
    }

    const page = {
      kind: 'local-list',
      source: 'local',
      localBookId: book.id,
      title: book.title,
      bookTitle: book.title,
      author: book.author || '',
      items: book.chapters.map((chapter, index) => ({
        index,
        text: chapter.title
      }))
    };
    this.currentPage = page;
    this.currentMode = 'local';
    this.currentUrl = '';
    this.currentQuery = '';
    this.searchInputQuery = '';
    ++this.loadSequence;
    this.presentPage(this.withNavigation(page));
  }

  async openLocalChapter(id, index, pushCurrent = true) {
    if (!this.view) {
      return;
    }

    const book = await this.localNovelStore.getBook(id);
    const chapterIndex = Number(index);
    const chapter = Number.isInteger(chapterIndex) ? book?.chapters[chapterIndex] : undefined;
    if (!book || !chapter) {
      this.showToast('本地章节不存在，请重新打开小说。');
      return;
    }

    this.finishReaderSession();
    this.abortActiveRequest();
    if (pushCurrent) {
      this.pushCurrentPage();
    }

    const page = {
      kind: 'local-chapter',
      source: 'local',
      localBookId: book.id,
      localChapterIndex: chapterIndex,
      title: chapter.title,
      bookTitle: book.title,
      author: book.author || '',
      content: chapter.content,
      chapterCount: book.chapters.length,
      prevIndex: chapterIndex > 0 ? chapterIndex - 1 : undefined,
      nextIndex: chapterIndex + 1 < book.chapters.length ? chapterIndex + 1 : undefined
    };
    this.currentPage = page;
    this.currentMode = 'local';
    this.currentUrl = '';
    this.currentQuery = '';
    this.searchInputQuery = '';
    ++this.loadSequence;
    this.presentPage(this.withNavigation(page));
    this.trackRenderedReaderPage(page);
  }

  async addCurrentPageToBookshelf() {
    if (!this.view || !this.currentPage || this.currentPage.kind !== 'chapter') {
      return;
    }

    await this.bookshelfStore.addPage(this.currentPage);
    this.currentPage = {
      ...this.currentPage,
      isInBookshelf: true
    };
    this.view.webview.postMessage({
      command: 'bookshelfState',
      added: true
    });
    this.showToast('已加入书架');
  }

  async removeBookshelfItem(key) {
    const item = this.bookshelf.find((entry) => entry.key === key);
    if (item?.kind === 'local' && item.localId) {
      await this.localNovelStore.remove(item.localId);
    }
    await this.bookshelfStore.remove(key);
    if (!this.view || !this.currentPage || this.currentPage.kind !== 'bookshelf') {
      return;
    }

    this.currentPage = {
      ...this.currentPage,
      items: this.bookshelf
    };
    this.presentPage(this.withNavigation(this.currentPage));
  }

  async refresh() {
    if (!this.view) {
      return;
    }
    this.finishReaderSession();

    if (this.currentMode === 'bookshelf') {
      await this.showBookshelf(false);
      return;
    }

    if (this.currentMode === 'account') {
      await this.showAccount();
      return;
    }

    if (this.currentMode === 'local' && this.currentPage?.localBookId) {
      if (this.currentPage.kind === 'local-chapter') {
        await this.openLocalChapter(
          this.currentPage.localBookId,
          this.currentPage.localChapterIndex,
          false
        );
      } else {
        await this.openLocalBook(this.currentPage.localBookId, false);
      }
      return;
    }

    if (this.currentMode === 'history') {
      await this.showHistory(false);
      return;
    }

    if (this.currentMode === 'title' && this.currentQuery) {
      await this.search(this.currentQuery, false);
      return;
    }

    if (this.currentUrl) {
      this.pageCache.delete(this.currentUrl);
      await this.loadPage(this.currentUrl, true);
      return;
    }

    this.currentPage = undefined;
    this.presentPage({
      kind: 'home',
      url: '',
      title: '小小小说',
      backAvailable: this.navigationStack.length > 0,
      forwardAvailable: this.forwardStack.length > 0
    });
  }

  async loadPage(url, force = false, pageOptions = {}) {
    if (!this.view) {
      return;
    }

    this.finishReaderSession();
    const sequence = ++this.loadSequence;
    const requestController = this.beginRequest();

    try {
      if (!force) {
        const cachedPage = this.getCachedPage(url);
        if (cachedPage) {
          const page =
            pageOptions.bookTitle && !cachedPage.bookTitle
              ? { ...cachedPage, bookTitle: String(pageOptions.bookTitle) }
              : cachedPage;
          this.storePage(url, page);
          await this.renderLoadedPage(page, url, sequence);
          return;
        }
      }

      this.presentPage({
        kind: 'loading',
        url,
        value: this.searchInputQuery || url,
        title: '正在加载',
        message: '正在读取页面内容。',
        backAvailable: this.navigationStack.length > 0,
        forwardAvailable: this.forwardStack.length > 0
      });
      const reportProgress = this.createProgressReporter(sequence);
      let page = await this.fetchPage(url, reportProgress, requestController.signal);
      if (pageOptions.bookTitle && !page.bookTitle) {
        page = { ...page, bookTitle: String(pageOptions.bookTitle) };
      }
      if (
        pageOptions.fallbackUrl &&
        page.kind === 'list' &&
        (!Array.isArray(page.items) || !page.items.length)
      ) {
        await this.showCatalogUnavailablePage({
          title: pageOptions.title,
          readingUrl: pageOptions.fallbackUrl
        });
        return;
      }
      reportProgress({ fraction: 0.99, label: '正在渲染页面' });
      await this.renderLoadedPage(page, url, sequence);
    } catch (error) {
      if (sequence !== this.loadSequence || !this.view) {
        return;
      }

      if (pageOptions.fallbackUrl && isCatalogUnavailableError(error)) {
        await this.showCatalogUnavailablePage({
          title: pageOptions.title,
          readingUrl: pageOptions.fallbackUrl
        });
        return;
      }

      this.presentPage({
        kind: 'error',
        url,
        value: this.searchInputQuery || url,
        title: '读取失败',
        message: error instanceof Error ? error.message : String(error),
        backAvailable: this.navigationStack.length > 0,
        forwardAvailable: this.forwardStack.length > 0
      });
    } finally {
      this.finishRequest(requestController);
    }
  }

  async renderLoadedPage(page, fallbackUrl, sequence) {
    if (sequence !== this.loadSequence || !this.view) {
      return;
    }

    this.currentUrl = page.url || fallbackUrl;
    this.currentPage = page;
    if (page.url && page.url !== fallbackUrl) {
      this.storePage(page.url, page);
    }
    await this.rememberPage(page, fallbackUrl);
    if (sequence !== this.loadSequence || !this.view) {
      return;
    }

    this.presentPage(this.withNavigation(page));
    this.trackRenderedReaderPage(page);
    this.prefetchNextPage(page.nextUrl);
  }

  getCachedPage(url) {
    return this.pageCache.get(url);
  }

  async fetchPage(url, onProgress, signal) {
    return this.pageCache.fetch(url, onProgress, signal);
  }

  prefetchNextPage(url) {
    this.pageCache.prefetch(url);
  }

  storePage(url, page) {
    this.pageCache.store(url, page);
  }

  async rememberSearch(query) {
    const value = String(query || '').trim();
    if (!value) {
      return;
    }
    if (this.accountSession?.loggedIn) {
      this.remoteSearchHistory = [
        value,
        ...this.remoteSearchHistory.filter((item) => item !== value)
      ].slice(0, 20);
      void this.serverApi.saveSearchHistory(value).catch(() => undefined);
      return;
    }
    await this.historyStore.rememberSearch(query);
  }

  async deleteSearchHistory(query) {
    await this.historyStore.deleteSearchHistory(query);
    this.refreshHistoryPage();
  }

  async clearSearchHistory() {
    await this.historyStore.clearSearchHistory();
    this.refreshHistoryPage();
  }

  refreshHistoryPage() {
    if (!this.view || !this.currentPage || this.currentPage.kind !== 'history') {
      return;
    }
    ++this.loadSequence;
    this.presentPage({
      kind: 'history',
      url: '',
      title: '历史',
      accountLoggedIn: Boolean(this.accountSession?.loggedIn),
      backAvailable: this.navigationStore.backAvailable,
      forwardAvailable: this.navigationStore.forwardAvailable
    });
  }

  async deleteReadingHistory(url) {
    await this.deleteReadingHistoryItems([url]);
  }

  async deleteReadingHistoryItems(urls) {
    const selected = new Set(
      (Array.isArray(urls) ? urls : []).map((url) => String(url || '').trim()).filter(Boolean)
    );
    if (!selected.size || this.historyDeletePending) {
      return;
    }
    this.historyDeletePending = true;
    try {
      if (this.accountSession?.loggedIn) {
        try {
          for (const url of selected) {
            await this.serverApi.removeReadingHistory(url);
          }
        } catch (error) {
          this.showToast(`删除失败：${error instanceof Error ? error.message : String(error)}`);
          return;
        }
        this.remoteHistory = this.remoteHistory.filter((item) => !selected.has(item.url));
      }
      await this.historyStore.deleteReadingHistoryItems([...selected]);
      this.updateSyncedHistoryUrls();
      this.refreshHistoryPage();
    } finally {
      this.historyDeletePending = false;
    }
  }

  async clearReadingHistory() {
    if (this.historyDeletePending) {
      return;
    }
    this.historyDeletePending = true;
    try {
      if (this.accountSession?.loggedIn) {
        try {
          await this.serverApi.removeReadingHistory();
        } catch (error) {
          this.showToast(`清空失败：${error instanceof Error ? error.message : String(error)}`);
          return;
        }
        this.remoteHistory = [];
      }
      await this.historyStore.clearReadingHistory();
      this.updateSyncedHistoryUrls();
      this.refreshHistoryPage();
    } finally {
      this.historyDeletePending = false;
    }
  }
  pushCurrentPage() {
    this.navigationStore.pushCurrent(this.currentPage);
  }

  pushNavigationPage(page, clearForward) {
    this.navigationStore.pushBack(page, clearForward);
  }

  pushForwardPage(page) {
    this.navigationStore.pushForward(page);
  }

  withNavigation(page) {
    const state = this.navigationStore.withState(page, this.searchInputQuery);
    return page.kind === 'chapter'
      ? {
          ...state,
          isInBookshelf: this.bookshelfStore.hasPage(page)
        }
      : state;
  }

  trackOpenClick(message) {
    const page = this.currentPage;
    const bookTitle =
      String(message.title || '').trim() ||
      String(page?.bookTitle || (page?.kind === 'list' ? page.title : page?.title) || '').trim();
    trackBookOpen(this.analyticsContext, {
      bookTitle,
      url: message.url,
      action: message.openKind,
      source: page?.source
    });
  }

  trackRenderedReaderPage(page) {
    const isLocalChapter = page?.kind === 'local-chapter';
    if (!page || (page.kind !== 'chapter' && !isLocalChapter)) {
      return;
    }

    const pageKey = isLocalChapter
      ? `local:${page.localBookId}:${page.localChapterIndex}`
      : String(page.url || '');
    const eventType =
      this.chapterPageKey && pageKey && this.chapterPageKey !== pageKey
        ? 'chapter_change'
        : 'reader_open';
    this.chapterPageKey = pageKey;
    trackReaderOpen(this.analyticsContext, page, eventType);
    this.startReaderSession(page);
  }

  startReaderSession(page) {
    this.finishReaderSession();
    if (!String(page?.content || '').trim()) {
      return;
    }

    this.readerSession = {
      page,
      startedAt: Date.now()
    };
    this.readerSessionTimer = setInterval(() => {
      this.finishReaderSession({ restart: true });
    }, 60 * 1000);
    this.readerSessionTimer.unref?.();
  }

  resumeReaderSession() {
    if (this.readerSession || !this.view?.visible) {
      return;
    }
    if (this.currentPage?.kind === 'chapter' || this.currentPage?.kind === 'local-chapter') {
      this.startReaderSession(this.currentPage);
    }
  }

  finishReaderSession({ restart = false } = {}) {
    const session = this.readerSession;
    this.readerSession = undefined;
    clearInterval(this.readerSessionTimer);
    this.readerSessionTimer = undefined;

    if (session) {
      trackReaderSession(this.analyticsContext, session.page, Date.now() - session.startedAt);
    }
    if (restart) {
      this.resumeReaderSession();
    }
  }

  dispose() {
    this.finishReaderSession();
    this.audiobookRequestManager.cancelAll();
    this.accountChangeDisposable?.();
    this.visibilityDisposable?.dispose();
    this.viewDisposable?.dispose();
    this.visibilityDisposable = undefined;
    this.viewDisposable = undefined;
    this.view = undefined;
    this.webviewReady = false;
    this.pendingPageView = undefined;
  }

  async rememberPage(page, fallbackUrl) {
    if (page?.kind !== 'chapter') {
      return;
    }
    const url = page.url || fallbackUrl;
    if (!url) {
      return;
    }
    if (this.accountSession?.loggedIn) {
      const updatedAt = Date.now();
      const entry = {
        url,
        title: page.title || url,
        bookTitle: page.bookTitle || '',
        kind: 'chapter',
        lastOpenedAt: updatedAt,
        source: 'cloud'
      };
      this.remoteHistory = [entry, ...this.remoteHistory.filter((item) => item.url !== url)];
      const cloudItem = toCloudReadingHistory({ ...page, updatedAt }, url);
      void this.serverApi.saveReadingHistory(cloudItem).catch(() => undefined);
      return;
    }
    await this.historyStore.rememberPage(page, fallbackUrl);
  }
  beginRequest() {
    return this.requestManager.begin();
  }

  finishRequest(controller) {
    this.requestManager.finish(controller);
  }

  abortActiveRequest() {
    this.requestManager.abort();
  }

  presentPage(page, history = this.history, searchHistory = this.searchHistory) {
    if (!this.view) {
      return;
    }
    const pageWithAccountState =
      page?.kind === 'history'
        ? {
            ...page,
            accountLoggedIn: Boolean(this.accountSession?.loggedIn)
          }
        : page;
    const message = {
      command: 'page',
      ...renderPageUpdate(pageWithAccountState, history, searchHistory)
    };
    if (!this.webviewReady) {
      this.pendingPageView = message;
      return;
    }
    this.view.webview.postMessage(message);
  }

  flushPendingPageView() {
    if (!this.view || !this.webviewReady || !this.pendingPageView) {
      return;
    }
    this.view.webview.postMessage(this.pendingPageView);
    this.pendingPageView = undefined;
  }

  async handleAudiobookMessage(message) {
    if (message.command === 'ttsCancel') {
      this.audiobookRequestManager.cancel(String(message.requestId || ''));
      return true;
    }
    if (message.command === 'ttsTrack') {
      trackAudiobookEvent(this.analyticsContext, message.eventType, message.input);
      if (message.eventType === 'audiobook_session') {
        const audiobook = this.accountSession.permissions.find(
          (permission) => permission.key === 'audiobook'
        );
        const remainingMs = audiobook?.remainingMs;
        if (remainingMs !== null && remainingMs !== undefined) {
          const durationMs = Math.max(0, Number(message.input?.durationMs) || 0);
          await this.setAudiobookRemaining(Math.max(0, Number(remainingMs) - durationMs));
        }
      }
      return true;
    }
    if (message.command === 'ttsVoices') {
      if (!(await this.requireAudiobookAccount(message))) {
        return true;
      }
      await this.runAudiobookRequest(message, (signal) => this.serverApi.getTtsVoices({ signal }));
      return true;
    }
    if (message.command === 'ttsSynthesize') {
      if (!(await this.requireAudiobookAccount(message))) {
        return true;
      }
      const data = await this.runAudiobookRequest(message, (signal) =>
        this.serverApi.synthesizeChapter(message.input || {}, { signal })
      );
      if (data?.audiobookRemainingMs !== null && data?.audiobookRemainingMs !== undefined) {
        await this.setAudiobookRemaining(data.audiobookRemainingMs);
      }
      return true;
    }
    if (message.command === 'ttsProbeAudio') {
      await this.runAudiobookRequest(message, (signal) =>
        this.serverApi.probeTtsAudio(message.url, { signal })
      );
      return true;
    }
    if (message.command === 'openAudiobookChapter') {
      const normalized = normalizeUrl(message.url);
      if (!normalized.ok) {
        this.showToast(normalized.message);
        return true;
      }
      await this.openUrl(normalized.url, { preserveSearchInput: true });
      return true;
    }
    return false;
  }

  async requireAudiobookAccount(message) {
    if (this.accountSession) {
      await this.accountSession.ready;
    }
    if (this.accountSession?.loggedIn) {
      return true;
    }
    this.postAudiobookResponse({
      command: 'ttsResponse',
      requestId: String(message.requestId || ''),
      ok: false,
      error: {
        name: 'AuthenticationError',
        message: '请先登录后使用听书。',
        status: 401,
        code: 401
      }
    });
    await this.showAccount('请先登录后使用听书。');
    return false;
  }

  async runAudiobookRequest(message, work) {
    const requestId = String(message.requestId || '');
    const controller = this.audiobookRequestManager.begin(requestId);
    try {
      const data = await work(controller.signal);
      this.postAudiobookResponse({
        command: 'ttsResponse',
        requestId,
        ok: true,
        data
      });
      return data;
    } catch (error) {
      if (Number(error?.status) === 403 && /听书时长已用完/.test(String(error?.message || ''))) {
        await this.setAudiobookRemaining(0);
      }
      this.postAudiobookResponse({
        command: 'ttsResponse',
        requestId,
        ok: false,
        error: {
          name: error?.name || 'Error',
          message: error instanceof Error ? error.message : String(error),
          status: Number(error?.status) || 0,
          code: Number(error?.code) || 0
        }
      });
      return undefined;
    } finally {
      this.audiobookRequestManager.finish(requestId, controller);
    }
  }

  async setAudiobookRemaining(remainingMs) {
    const value = Math.max(0, Math.round(Number(remainingMs)));
    if (!Number.isFinite(value)) {
      return;
    }
    await this.accountSession.updateAudiobookRemaining(value);
    this.postAccountState();
  }

  postAudiobookResponse(message) {
    this.postMessage(message);
  }

  postMessage(message) {
    if (this.view) {
      this.view.webview.postMessage(message);
    }
  }

  showToast(message) {
    this.postMessage({ command: 'toast', message });
  }

  createProgressReporter(sequence) {
    let lastPercent = 0;

    return ({ fraction, label } = {}) => {
      if (sequence !== this.loadSequence || !this.view) {
        return;
      }

      const percent = Math.max(
        lastPercent,
        Math.min(98, Math.max(3, Math.round(Number(fraction || 0) * 100)))
      );
      lastPercent = percent;
      this.view.webview.postMessage({
        command: 'progress',
        percent,
        label: label || '正在加载'
      });
    };
  }
}

function isCatalogUnavailableError(error) {
  const message = error instanceof Error ? error.message : String(error);
  return /HTTP 404|没有识别到(?:章节)?目录|没有找到(?:章节)?目录|暂无目录/i.test(message);
}

function toCloudReadingHistory(input, fallbackUrl = '') {
  const chapterUrl = String(input.chapterUrl || input.url || fallbackUrl || '').trim();
  const updatedAt = Number(input.updatedAt || input.lastOpenedAt) || Date.now();
  return {
    key: chapterUrl,
    bookTitle: String(input.bookTitle || ''),
    chapterTitle: String(input.chapterTitle || input.title || ''),
    chapterUrl,
    catalogUrl: String(input.catalogUrl || ''),
    coverUrl: String(input.coverUrl || ''),
    scrollTop: Math.max(0, Number(input.scrollTop) || 0),
    pageIndex: Math.max(0, Math.round(Number(input.pageIndex) || 0)),
    progress: input.progress ?? null,
    updatedAt
  };
}

function formatAudiobookRemaining(durationMs) {
  const totalSeconds = Math.max(1, Math.ceil(Number(durationMs) / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes && seconds) {
    return `${minutes} 分 ${seconds} 秒`;
  }
  if (minutes) {
    return `${minutes} 分钟`;
  }
  return `${seconds} 秒`;
}

module.exports = {
  NovelReaderSidebarProvider,
  VIEW_ID
};
