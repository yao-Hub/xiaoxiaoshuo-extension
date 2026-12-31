const MAX_NAVIGATION_ITEMS = 30;
const EXCLUDED_PAGE_KINDS = new Set(['history', 'bookshelf', 'account', 'login']);

function isExcludedPage(page) {
  return EXCLUDED_PAGE_KINDS.has(page?.kind);
}

class NavigationStore {
  constructor() {
    this.backStack = [];
    this.forwardStack = [];
  }

  get backAvailable() {
    return this.backStack.length > 0;
  }

  get forwardAvailable() {
    return this.forwardStack.length > 0;
  }

  pushCurrent(page) {
    if (isExcludedPage(page)) {
      this.forwardStack = [];
      return;
    }
    this.pushBack(page || { kind: 'home' }, true);
  }

  pushBack(page, clearForward) {
    if (isExcludedPage(page)) {
      if (clearForward) {
        this.forwardStack = [];
      }
      return;
    }
    this.backStack.push(page);
    if (this.backStack.length > MAX_NAVIGATION_ITEMS) {
      this.backStack.shift();
    }
    if (clearForward) {
      this.forwardStack = [];
    }
  }

  pushForward(page) {
    if (!page || isExcludedPage(page)) {
      return;
    }
    this.forwardStack.push(page);
    if (this.forwardStack.length > MAX_NAVIGATION_ITEMS) {
      this.forwardStack.shift();
    }
  }

  takeBack() {
    return this.backStack.pop();
  }

  takeForward() {
    return this.forwardStack.pop();
  }

  withState(page, inputValue) {
    return {
      ...page,
      value: page.kind === 'search' ? page.query : inputValue || page.url || '',
      backAvailable: this.backAvailable,
      forwardAvailable: this.forwardAvailable
    };
  }
}

module.exports = { NavigationStore };
