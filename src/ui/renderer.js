const { renderClientScript } = require('./webview/client');
const { WEBVIEW_STYLES } = require('./webview/styles');
const { escapeAttribute, escapeHtml, escapeScriptJson } = require('../core/html');
const { isLikelyUrl } = require('../core/url');

function createNonce() {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let text = '';

  for (let i = 0; i < 32; i += 1) {
    text += chars.charAt(Math.floor(Math.random() * chars.length));
  }

  return text;
}

function getDisplayTitle(value, fallback) {
  const text = String(value || '').trim();
  return text && !isLikelyUrl(text) ? text : fallback;
}

function getPanelTitle(page) {
  if (page && page.kind === 'search') {
    const query = getDisplayTitle(page.query, '');
    return query ? `搜索: ${query}` : '搜索';
  }

  if (page && page.kind === 'history') {
    return '历史';
  }

  if (page && page.kind === 'bookshelf') {
    return '书架';
  }

  if (page && (page.kind === 'login' || page.kind === 'account')) {
    return page.kind === 'account' ? '账号' : '登录';
  }

  if (page && page.kind === 'local-list') {
    const title = getDisplayTitle(page.title, '');
    return title ? `本地: ${title}` : '本地小说';
  }

  if (page && page.kind === 'local-chapter') {
    const title = getDisplayTitle(page.title, '');
    return title ? `本地阅读: ${title}` : '本地阅读';
  }

  if (!page || !page.kind) {
    return '小小小说';
  }

  if (page.kind === 'list') {
    const title = getDisplayTitle(page.title, '');
    return title ? `列表: ${title}` : '列表';
  }

  if (page.kind === 'chapter') {
    const title = getDisplayTitle(page.title, '');
    return title ? `阅读: ${title}` : '阅读';
  }

  if (page.kind === 'catalog-unavailable') {
    const title = getDisplayTitle(page.title, '');
    return title ? `阅读: ${title}` : '暂无目录';
  }

  return '小小小说';
}

function renderLoadingHtml(
  webview,
  url,
  history = [],
  value = url,
  backAvailable = false,
  forwardAvailable = false
) {
  return renderPageHtml(
    webview,
    {
      kind: 'loading',
      url,
      value,
      backAvailable,
      forwardAvailable,
      title: '正在加载',
      message: '正在读取页面内容。'
    },
    history
  );
}

function renderErrorHtml(
  webview,
  url,
  message,
  history = [],
  value = url,
  backAvailable = false,
  forwardAvailable = false
) {
  return renderPageHtml(
    webview,
    {
      kind: 'error',
      url,
      value,
      backAvailable,
      forwardAvailable,
      title: '读取失败',
      message
    },
    history
  );
}

function renderSearchLoadingHtml(
  webview,
  query,
  history = [],
  backAvailable = false,
  forwardAvailable = false
) {
  return renderPageHtml(
    webview,
    {
      kind: 'loading',
      url: '',
      value: query,
      mode: 'title',
      backAvailable,
      forwardAvailable,
      title: '正在搜索',
      message: '正在搜索已支持的小说网站。'
    },
    history
  );
}

function renderSearchErrorHtml(
  webview,
  query,
  message,
  history = [],
  backAvailable = false,
  forwardAvailable = false
) {
  return renderPageHtml(
    webview,
    {
      kind: 'error',
      url: '',
      value: query,
      mode: 'title',
      backAvailable,
      forwardAvailable,
      title: '搜索失败',
      message
    },
    history
  );
}

function renderHomeHtml(
  webview,
  url,
  history = [],
  searchHistory = [],
  backAvailable = false,
  forwardAvailable = false
) {
  return renderPageHtml(
    webview,
    {
      kind: 'home',
      url,
      backAvailable,
      forwardAvailable,
      title: '小小小说',
      message: '在上方输入书名或地址，然后按回车读取。'
    },
    history,
    searchHistory
  );
}

function getAudiobookContext(page) {
  if (page.kind === 'chapter' && String(page.content || '').trim() && !page.contentUnavailable) {
    return {
      chapterUrl: String(page.url || ''),
      chapterTitle: String(page.title || ''),
      bookTitle: String(page.bookTitle || '') || String(page.title || ''),
      catalogUrl: String(page.catalogUrl || ''),
      nextUrl: String(page.nextUrl || ''),
      source: String(page.source || ''),
      bookKey: String(page.bookTitle || page.catalogUrl || page.url || '')
    };
  }
  if (page.kind === 'list') {
    return {
      bookKey: String(page.bookTitle || page.title || page.url || '')
    };
  }
  if (page.kind === 'local-list' || page.kind === 'local-chapter') {
    return {
      bookKey: `local:${page.localBookId || ''}`
    };
  }
  if (page.kind === 'catalog-unavailable') {
    return {
      bookKey: String(page.title || page.readingUrl || '')
    };
  }
  return undefined;
}

function getPagePresentation(pageInput, history = []) {
  const page = pageInput || {
    kind: 'error',
    url: '',
    title: '读取失败',
    message: '页面内容为空。'
  };
  const base = {
    backAvailable: Boolean(page.backAvailable),
    forwardAvailable: Boolean(page.forwardAvailable)
  };

  if (page.kind === 'search') {
    return {
      ...base,
      kind: 'search',
      url: '',
      value: page.query || '',
      address: page.query || '',
      mode: 'title',
      title: page.title || '搜索',
      pageTitle: getPanelTitle(page),
      bodyHtml: renderSearchBody(page)
    };
  }

  if (page.kind === 'history') {
    return {
      ...base,
      kind: 'history',
      url: '',
      value: '',
      address: '',
      title: '历史',
      pageTitle: '历史',
      bodyHtml: renderHistoryPageBody(history, Boolean(page.accountLoggedIn))
    };
  }

  if (page.kind === 'login' || page.kind === 'account') {
    return {
      ...base,
      kind: page.kind,
      url: '',
      value: '',
      address: '',
      title: page.kind === 'account' ? '账号' : '登录',
      pageTitle: page.kind === 'account' ? '账号' : '登录',
      bodyHtml: renderAccountPageBody(page)
    };
  }

  if (page.kind === 'bookshelf') {
    return {
      ...base,
      kind: 'bookshelf',
      url: '',
      value: '',
      address: '',
      title: '书架',
      pageTitle: '书架',
      bodyHtml: renderBookshelfBody(page.items)
    };
  }

  if (page.kind === 'local-list') {
    return {
      ...base,
      kind: 'local-list',
      url: '',
      value: '',
      address: '',
      title: page.title || '本地小说',
      pageTitle: getPanelTitle(page),
      bodyHtml: renderLocalCatalogBody(page)
    };
  }

  if (page.kind === 'local-chapter') {
    return {
      ...base,
      kind: 'local-chapter',
      url: '',
      value: '',
      address: '',
      title: page.title || '本地阅读',
      pageTitle: getPanelTitle(page),
      bodyHtml: renderLocalChapterBody(page)
    };
  }

  if (page.kind === 'list') {
    return {
      ...base,
      kind: 'list',
      url: page.url,
      value: page.value || page.url,
      address: '',
      title: page.title || '列表',
      pageTitle: getPanelTitle(page),
      bodyHtml: renderListBody(page)
    };
  }

  if (page.kind === 'catalog-unavailable') {
    return {
      ...base,
      kind: 'catalog-unavailable',
      url: '',
      value: page.title || '暂无目录',
      address: '',
      title: '暂无目录',
      pageTitle: getPanelTitle(page),
      bodyHtml: renderCatalogUnavailableBody(page)
    };
  }

  if (page.kind === 'chapter') {
    return {
      ...base,
      kind: 'chapter',
      url: page.url,
      value: page.value || page.url,
      address: '',
      title: page.title || '阅读',
      pageTitle: getPanelTitle(page),
      bodyHtml: renderChapterBodyWithToc(page)
    };
  }

  if (page.kind === 'home') {
    return {
      ...base,
      kind: 'home',
      url: page.url || '',
      value: '',
      address: '',
      title: '小小小说',
      pageTitle: '小小小说',
      bodyHtml: `<div class="status">${escapeHtml(
        page.message || '在上方输入书名或地址，然后按回车读取。'
      )}</div>`
    };
  }

  const isError = page.kind === 'error';
  return {
    ...base,
    kind: isError ? 'error' : 'loading',
    url: page.url || '',
    value: page.value || page.url || '',
    address: page.mode === 'title' ? page.value || '' : '',
    mode: page.mode || 'url',
    title: page.title || (isError ? '读取失败' : '正在加载'),
    pageTitle: page.pageTitle || getPanelTitle(page),
    bodyHtml: `<div class="status${isError ? ' error' : ''}">${escapeHtml(
      page.message || (isError ? '读取失败。' : '正在读取页面内容。')
    )}</div>`
  };
}

function createWebviewState(page, presentation) {
  return {
    kind: presentation.kind,
    value: isLikelyUrl(presentation.address) ? '' : presentation.address,
    mode: presentation.mode || (presentation.kind === 'search' ? 'title' : 'url'),
    title: presentation.title,
    canGoBack: presentation.backAvailable,
    canGoForward: presentation.forwardAvailable,
    audiobookContext: getAudiobookContext(page)
  };
}

function renderPageUpdate(pageInput, history = [], searchHistory = []) {
  const page = pageInput || {
    kind: 'error',
    url: '',
    title: '读取失败',
    message: '页面内容为空。'
  };
  const presentation = getPagePresentation(page, history);
  const refreshEnabled =
    Boolean(presentation.url) ||
    presentation.kind === 'search' ||
    presentation.kind === 'history' ||
    presentation.kind === 'local-list' ||
    presentation.kind === 'local-chapter' ||
    presentation.mode === 'title';
  return {
    state: createWebviewState(page, presentation),
    searchSuggestionsHtml: renderSearchSuggestions(searchHistory),
    page: {
      kind: presentation.kind,
      title: presentation.pageTitle,
      backDisabled: !presentation.backAvailable,
      forwardDisabled: !presentation.forwardAvailable,
      refreshDisabled: !refreshEnabled,
      loading: presentation.kind === 'loading',
      bodyHtml: presentation.bodyHtml
    }
  };
}

function renderPageHtml(webview, page, history = [], searchHistory = []) {
  const sourcePage = page || {};
  const presentation = getPagePresentation(sourcePage, history);
  return renderShell(webview, {
    ...presentation,
    state: createWebviewState(sourcePage, presentation),
    history,
    searchHistory
  });
}

function renderHistoryPage(
  webview,
  history = [],
  searchHistory = [],
  backAvailable = false,
  forwardAvailable = false
) {
  return renderPageHtml(
    webview,
    {
      kind: 'history',
      url: '',
      title: '历史',
      history,
      searchHistory,
      backAvailable,
      forwardAvailable
    },
    history,
    searchHistory
  );
}

function renderHistoryPageBody(history, accountLoggedIn = false) {
  const readItems = Array.isArray(history) ? history.slice(0, 40) : [];
  const readButtons = readItems
    .map((item) => {
      const url = typeof item === 'string' ? item : item.url || '';
      const title = getDisplayTitle(typeof item === 'string' ? item : item.title, '未命名阅读记录');
      if (!url) {
        return '';
      }
      const source =
        typeof item === 'object' && ['cloud', 'conflict', 'synced'].includes(item.source)
          ? item.source
          : 'local';
      const sourceLabel = {
        local: '本机',
        cloud: '云端',
        conflict: '版本不一致',
        synced: '已同步'
      }[source];
      return `
        <div class="history-page-row">
          <input class="history-select-input" type="checkbox" data-history-select value="${escapeAttribute(url)}" aria-label="选择这条阅读历史">
          <button class="history-page-link" type="button" data-open-url="${escapeAttribute(url)}" data-book-title="${escapeAttribute(item.bookTitle || '')}">
            <span class="history-title">${escapeHtml(title)}</span>
            <span class="history-source history-source-${source}">${sourceLabel}</span>
          </button>
        </div>`;
    })
    .join('');

  return `
    <section class="history-view">
      <div class="history-section-head">
        <h2>阅读历史</h2>
        <div class="history-head-actions">
          <button class="history-sync-button" type="button" data-sync-history>${accountLoggedIn ? '同步数据到云端' : '登录后同步'}</button>
          ${readItems.length ? '<button class="history-manage-toggle" type="button" data-toggle-history-management>管理</button>' : ''}
        </div>
      </div>
      ${
        readItems.length
          ? `
        <div class="history-manage-actions" hidden>
          <button class="history-manage-button" type="button" data-select-all-history>全选</button>
          <button class="history-manage-button" type="button" data-delete-selected-history>删除选中</button>
          <button class="history-manage-button danger" type="button" data-clear-reading-history>清空历史</button>
        </div>`
          : ''
      }
      ${readItems.length ? readButtons : '<div class="history-empty">暂无阅读历史</div>'}
    </section>`;
}

function renderAccountPageBody(page) {
  const account = page?.account || { loggedIn: false };
  const message = String(page?.message || '').trim();
  if (account.loggedIn) {
    return `
      <section class="account-view">
        <div class="account-card">
          <h1>${escapeHtml(account.username || '')}</h1>
          <dl class="account-details">
            <div>
              <dt>听书权限</dt>
              <dd>${escapeHtml(account.audiobookLabel || '未开通')}</dd>
            </div>
          </dl>
          ${message ? `<div class="account-notice">${escapeHtml(message)}</div>` : ''}
          <button class="button account-logout" type="button" data-logout-account>退出登录</button>
          <p class="account-note">退出后，本机已有数据不会删除；后续产生的阅读和听书时长会重新归到设备。</p>
        </div>
      </section>`;
  }

  const username = String(page?.lastUsername || page?.username || '').trim();
  return `
    <section class="account-view">
      <div class="account-card">
        <div class="account-mark" aria-hidden="true">
          <svg viewBox="0 0 24 24" focusable="false"><path d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 8a7 7 0 0 1 14 0"></path></svg>
        </div>
        <h1>登录小小小说</h1>
        <p class="account-lead">登录后即可使用听书。登录后新产生的历史记录自动保存到当前账号。</p>
        ${message ? `<div class="account-notice">${escapeHtml(message)}</div>` : ''}
        <form class="account-form" id="loginForm">
          <label class="account-field">
            <span>账号</span>
            <input id="loginUsername" name="username" type="text" autocomplete="username" minlength="3" maxlength="24" value="${escapeAttribute(username)}" placeholder="3-24 位中文、字母、数字或下划线" required>
          </label>
          <label class="account-field">
            <span>密码</span>
            <input id="loginPassword" name="password" type="password" autocomplete="current-password" minlength="8" maxlength="72" placeholder="8-72 位密码" required>
          </label>
          <div class="account-form-status" id="loginStatus" role="status"></div>
          <button class="account-primary" id="loginSubmit" type="submit">登录 / 注册</button>
        </form>
        <p class="account-note">登录不会清空、覆盖或自动合并登录前已有的本机记录。需要合并时，请在历史页主动同步。</p>
      </div>
    </section>`;
}

function renderBookshelfBody(books) {
  const items = Array.isArray(books) ? books : [];
  const rows = items
    .map((item) => {
      const isLocal = item.kind === 'local' && item.localId;
      const openAttribute = isLocal
        ? `data-open-local-book="${escapeAttribute(item.localId)}"`
        : `data-open-url="${escapeAttribute(item.url)}"`;
      const meta = isLocal
        ? `本地 TXT · ${Number(item.chapterCount) || 1} 章`
        : item.author || '在线阅读';
      const title = getDisplayTitle(item.title, '未命名书籍');

      return `
      <div class="bookshelf-row">
        <button class="history-page-link bookshelf-link" type="button" ${openAttribute}>
          <span class="history-title">${escapeHtml(title)}</span>
          <span class="history-meta">${escapeHtml(meta)}</span>
        </button>
        <button class="bookshelf-remove" type="button" data-remove-bookshelf="${escapeAttribute(item.key)}">移出</button>
      </div>`;
    })
    .join('');

  return `
    <section class="bookshelf-view">
      <div class="bookshelf-head">
        <h1>书架</h1>
        <button class="button bookshelf-upload-button" type="button" data-upload-local-novel>上传本地小说</button>
      </div>
      ${items.length ? `<div class="bookshelf-list">${rows}</div>` : '<div class="history-empty">书架为空</div>'}
    </section>`;
}

function renderLocalCatalogBody(page) {
  const items = Array.isArray(page.items) ? page.items : [];
  const rows = items
    .map(
      (item) => `
      <tr>
        <td class="title-cell">
          <button class="item-link" type="button" data-open-local-chapter="${escapeAttribute(
            item.index
          )}" data-local-book-id="${escapeAttribute(page.localBookId)}">${escapeHtml(
            item.text || `第 ${item.index + 1} 章`
          )}</button>
        </td>
      </tr>`
    )
    .join('');

  return `
    <section class="local-catalog-view">
      <div class="local-book-summary">
        <h1>${escapeHtml(getDisplayTitle(page.title, '本地小说'))}</h1>
        <p>本地 TXT · 共 ${items.length} 章</p>
      </div>
      ${
        items.length
          ? `<table class="list-table"><tbody>${rows}</tbody></table>`
          : '<div class="history-empty">这本小说还没有章节</div>'
      }
    </section>`;
}

function renderLocalChapterBody(page) {
  const bookId = escapeAttribute(page.localBookId);
  const prevDisabled = Number.isInteger(page.prevIndex) ? '' : 'disabled';
  const nextDisabled = Number.isInteger(page.nextIndex) ? '' : 'disabled';
  const navigation = (position) => `
    <nav class="chapter-nav${position === 'top' ? ' chapter-nav-top' : ''}" aria-label="章节导航">
      <button class="nav-button" type="button" data-open-local-chapter="${escapeAttribute(
        page.prevIndex ?? ''
      )}" data-local-book-id="${bookId}" ${prevDisabled}>上一章</button>
      <button class="nav-button nav-directory" type="button" data-open-local-catalog="${bookId}">目录</button>
      <button class="nav-button" type="button" data-open-local-chapter="${escapeAttribute(
        page.nextIndex ?? ''
      )}" data-local-book-id="${bookId}" ${nextDisabled}>下一章</button>
    </nav>`;

  return `
    <article class="chapter-view">
      <div class="chapter-title-row">
        <h1>${escapeHtml(getDisplayTitle(page.title, '本地阅读'))}</h1>
      </div>
      <p class="source">${escapeHtml(getDisplayTitle(page.bookTitle, '本地小说'))} · 第 ${
        Number(page.localChapterIndex) + 1
      } / ${Number(page.chapterCount) || 1} 章</p>
      ${navigation('top')}
      <div class="content">${renderChapterContent(page)}</div>
      ${navigation('bottom')}
    </article>`;
}

function renderSearchSuggestions(searchHistory) {
  const queryItems = Array.isArray(searchHistory) ? searchHistory.slice(0, 20) : [];
  if (!queryItems.length) {
    return '';
  }

  const rows = queryItems
    .map(
      (query) => `
      <div class="suggestion-row">
        <button class="suggestion-query" type="button" data-search-query="${escapeAttribute(query)}">${escapeHtml(query)}</button>
        <button class="suggestion-remove" type="button" data-delete-search-query="${escapeAttribute(query)}" aria-label="删除这条搜索历史">×</button>
      </div>`
    )
    .join('');

  return `
    <div class="search-suggestions" id="searchSuggestions" hidden>
      <div class="suggestions-head">
        <span>搜索历史</span>
        ${queryItems.length ? '<button class="suggestions-clear" type="button" data-clear-search-history>清除全部</button>' : ''}
      </div>
      ${rows}
    </div>`;
}

function renderSearchBody(page) {
  const groups = Array.isArray(page.groups) ? page.groups : [];
  const pendingCount = Math.max(0, Number(page.pendingCount) || 0);
  const items = Array.isArray(page.items)
    ? page.items
    : groups.flatMap((group) => (Array.isArray(group.items) ? group.items : []));
  const rows = items
    .map((item) => {
      const readingUrl = item.url || '';
      const catalogUrl = item.chaptersUrl || '';
      return `
      <div class="search-row">
        <button class="search-link" type="button" data-open-url="${escapeAttribute(catalogUrl || readingUrl)}" data-reading-url="${escapeAttribute(readingUrl)}" data-item-title="${escapeAttribute(item.text || '')}" data-book-title="${escapeAttribute(item.text || '')}"${catalogUrl ? '' : ' data-catalog-missing="true"'}>
          <span class="search-title">${escapeHtml(getDisplayTitle(item.text, '未命名书籍'))}</span>
          ${item.meta ? `<span class="search-meta">${escapeHtml(item.meta)}</span>` : ''}
        </button>
      </div>`;
    })
    .join('');
  const summary = pendingCount
    ? `共找到 ${items.length} 个结果，正在继续搜索…`
    : `共找到 ${items.length} 个结果。`;

  return `
    <section class="search-view">
      <h1>“${escapeHtml(page.query || '')}” 的搜索结果</h1>
      <p class="search-summary">${summary}</p>
      <div class="search-results-flat">
        ${rows || '<div class="search-empty">没有找到相关作品</div>'}
      </div>
    </section>`;
}

function renderCatalogUnavailableBody(page) {
  return `
    <section class="catalog-unavailable-view">
      <h1>${escapeHtml(getDisplayTitle(page.title, '暂无目录'))}</h1>
      <div class="status">暂无目录</div>
      <button class="button catalog-start-button" type="button" data-open-url="${escapeAttribute(page.readingUrl)}">开始阅读</button>
    </section>`;
}

function renderListBody(page) {
  const items = Array.isArray(page.items) ? page.items.slice(0, 5000) : [];

  if (!items.length) {
    return '<div class="status">未识别到列表项。</div>';
  }

  const rows = items
    .map(
      (item) => `
      <tr>
        <td class="title-cell">
          <button class="item-link" type="button" data-open-url="${escapeAttribute(item.url)}" data-book-title="${escapeAttribute(getDisplayTitle(page.bookTitle, ''))}">${escapeHtml(getDisplayTitle(item.text, '未命名章节'))}</button>
        </td>
      </tr>`
    )
    .join('');

  return `
    <section class="list-view">
      <table class="list-table">
        <tbody>${rows}</tbody>
      </table>
    </section>`;
}

function renderTocBody(page) {
  const items = Array.isArray(page.toc) ? page.toc : [];

  if (!items.length) {
    return '';
  }

  return `
    <section class="toc-section">
      <h2>目录</h2>
      ${renderTocList(items, page.url || '', page.bookTitle || '')}
    </section>`;
}

function renderTocList(items, currentUrl, bookTitle) {
  const rows = items
    .map((item) => {
      const isActive = item.url && item.url === currentUrl;
      const title = escapeHtml(getDisplayTitle(item.title, '未命名章节'));
      const link = item.url
        ? `<button class="toc-link${isActive ? ' is-active' : ''}" type="button" data-open-url="${escapeAttribute(item.url)}" data-book-title="${escapeAttribute(bookTitle)}" ${isActive ? 'aria-current="page"' : ''}>${title}</button>`
        : `<span class="toc-link toc-text">${title}</span>`;
      const children =
        item.children && item.children.length
          ? `<div class="toc-children">${renderTocList(item.children, currentUrl, bookTitle)}</div>`
          : '';

      return `<li class="toc-item">${link}${children}</li>`;
    })
    .join('');

  return `<ul class="toc-list">${rows}</ul>`;
}

function renderChapterBodyWithToc(page) {
  const canListen =
    Boolean(String(page.content || '').trim()) &&
    !page.contentUnavailable &&
    Boolean(String(page.url || '').trim());
  return `
    <article class="chapter-view">
      <div class="chapter-title-row">
        <h1>${escapeHtml(getDisplayTitle(page.title, '阅读'))}</h1>
        <div class="chapter-actions">
          ${canListen ? '<button class="button audiobook-start-button" type="button" data-start-audiobook>听书</button>' : ''}
          <button class="button chapter-shelf-button" type="button" data-add-bookshelf ${page.isInBookshelf ? 'disabled' : ''}>${page.isInBookshelf ? '已在书架' : '加入书架'}</button>
        </div>
      </div>
      ${renderChapterNavigation(page, 'top')}
      <div class="content">${renderChapterContent(page)}</div>
      ${renderChapterNavigation(page, 'bottom')}
      ${renderTocBody(page)}
    </article>`;
}

function renderChapterContent(page) {
  if (page.contentUnavailable) {
    return `<p class="content-unavailable">${escapeHtml(
      page.contentUnavailableReason || '当前内容暂不可用。'
    )}</p>`;
  }

  const paragraphs = String(page.content || '')
    .replace(/\r/g, '')
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);
  let offset = 0;
  return paragraphs
    .map((paragraph, index) => {
      const paragraphOffset = offset;
      offset += paragraph.length + (index < paragraphs.length - 1 ? 2 : 0);
      return `<p data-content-offset="${paragraphOffset}">${escapeHtml(paragraph).replace(
        /\n/g,
        '<br>'
      )}</p>`;
    })
    .join('');
}

function renderChapterNavigation(page, position) {
  const hasToc = Array.isArray(page.toc) && page.toc.length > 0;
  let directoryAttributes = 'disabled';

  if (hasToc) {
    directoryAttributes = 'data-scroll-toc';
  } else if (page.catalogUrl) {
    directoryAttributes = `data-open-url="${escapeAttribute(page.catalogUrl)}"`;
  } else if (page.backAvailable) {
    directoryAttributes = 'data-go-back';
  }

  return `
    <nav class="chapter-nav${position === 'top' ? ' chapter-nav-top' : ''}" aria-label="章节导航">
      <button class="nav-button" type="button" data-open-url="${escapeAttribute(page.prevUrl || '')}" data-book-title="${escapeAttribute(page.bookTitle || '')}" ${page.prevUrl ? '' : 'disabled'}>上一章</button>
      <button class="nav-button nav-directory" type="button" ${directoryAttributes} data-book-title="${escapeAttribute(page.bookTitle || '')}">目录</button>
      <button class="nav-button" type="button" data-open-url="${escapeAttribute(page.nextUrl || '')}" data-book-title="${escapeAttribute(page.bookTitle || '')}" ${page.nextUrl ? '' : 'disabled'}>下一章</button>
    </nav>`;
}

function renderAudiobookPlayer() {
  return `
    <section class="audiobook-player" id="audiobookPlayer" aria-label="听书播放器" hidden>
      <div class="audiobook-player-head">
        <div class="audiobook-meta">
          <span class="audiobook-kicker">听书</span>
          <strong id="audiobookChapter">尚未选择章节</strong>
          <span class="audiobook-status" id="audiobookStatus" role="status">等待播放</span>
        </div>
        <button class="button audiobook-stop" id="audiobookStop" type="button">停止</button>
      </div>
      <div class="audiobook-controls">
        <button class="button audiobook-toggle" id="audiobookToggle" type="button">播放</button>
        <div class="audiobook-progress-group">
          <progress id="audiobookProgress" max="100" value="0" aria-label="当前片段播放进度"></progress>
          <span class="audiobook-time" id="audiobookTime">00:00 / 00:00</span>
        </div>
        <label class="audiobook-option">
          <span>语速</span>
          <select id="audiobookRate">
            <option value="0.5">0.5x</option>
            <option value="0.75">0.75x</option>
            <option value="1" selected>1.0x</option>
            <option value="1.25">1.25x</option>
            <option value="1.5">1.5x</option>
            <option value="1.75">1.75x</option>
            <option value="2">2.0x</option>
          </select>
        </label>
        <label class="audiobook-option audiobook-voice-option">
          <span>音色</span>
          <select id="audiobookVoice" aria-label="听书音色">
            <option value="">打开章节后加载</option>
          </select>
        </label>
        <button class="button audiobook-retry" id="audiobookRetry" type="button" hidden>重试</button>
      </div>
      <audio id="audiobookAudio" preload="metadata"></audio>
    </section>`;
}

function renderShell(webview, page) {
  const nonce = createNonce();
  const searchHistory = Array.isArray(page.searchHistory) ? page.searchHistory : [];
  const safeState = escapeScriptJson(page.state);
  const pageTitle = escapeHtml(page.pageTitle || getPanelTitle(page));
  const bodyClass = page.kind ? `page-${page.kind}` : 'page';
  const backDisabled = page.backAvailable ? '' : 'disabled';
  const forwardDisabled = page.forwardAvailable ? '' : 'disabled';
  const refreshDisabled =
    page.url ||
    page.kind === 'search' ||
    page.kind === 'history' ||
    page.kind === 'local-list' ||
    page.kind === 'local-chapter' ||
    page.mode === 'title'
      ? ''
      : 'disabled';
  const refreshAction = `
      <button class="button icon-button" id="refresh" type="button" title="刷新当前页面" aria-label="刷新当前页面" ${refreshDisabled}>
        <svg class="toolbar-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d="M21 12a9 9 0 1 1-2.64-6.36"></path>
          <path d="M21 3v6h-6"></path>
        </svg>
      </button>`;
  const loadingProgress = `<div class="loading-progress" role="progressbar" aria-label="加载中" aria-valuemin="0" aria-valuemax="100" aria-valuenow="3"${page.kind === 'loading' ? '' : ' hidden'}><div class="loading-progress-bar"></div></div>`;

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; media-src https://xiaoxiaoshuo.top; connect-src https://xiaoxiaoshuo.top;">
  <title>${pageTitle}</title>
  <style>${WEBVIEW_STYLES}</style>
</head>
<body class="${bodyClass}">
  <div class="app">
    <form class="toolbar" id="toolbar">
      <button class="button icon-button" id="back" type="button" title="返回" aria-label="返回" ${backDisabled}>
        <svg class="toolbar-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d="M19 12H5m6-6-6 6 6 6"></path>
        </svg>
      </button>
      <button class="button icon-button" id="forward" type="button" title="前进" aria-label="前进" ${forwardDisabled}>
        <svg class="toolbar-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d="M5 12h14m-6-6 6 6-6 6"></path>
        </svg>
      </button>
      <div class="address-group" id="addressGroup">
        <input class="address" id="address" type="url" aria-label="地址" spellcheck="false">
      </div>
      ${refreshAction}
      <button class="button" id="historyToggle" type="button" title="历史记录" aria-expanded="false">历史</button>
      <button class="button" id="bookshelfToggle" type="button" title="我的书架" aria-expanded="false">书架</button>
      <button class="button icon-button account-button" id="accountToggle" type="button" title="登录账号" aria-label="登录账号">
        <svg class="toolbar-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <circle cx="12" cy="8" r="4"></circle>
          <path d="M4 21a8 8 0 0 1 16 0"></path>
        </svg>
        <span class="account-status-dot" aria-hidden="true"></span>
      </button>
    </form>
    <div id="searchSuggestionsHost">${renderSearchSuggestions(searchHistory)}</div>
    ${loadingProgress}
    <main class="reader-shell">
      ${page.bodyHtml}
    </main>
    ${renderAudiobookPlayer()}
  </div>
  <div class="toast" id="toast" role="status"></div>
  ${renderClientScript(nonce, safeState)}
</body>
</html>`;
}

module.exports = {
  getPanelTitle,
  renderErrorHtml,
  renderHistoryPage,
  renderHomeHtml,
  renderLoadingHtml,
  renderPageHtml,
  renderPageUpdate,
  renderSearchBody,
  renderSearchSuggestions,
  renderSearchErrorHtml,
  renderSearchLoadingHtml
};
