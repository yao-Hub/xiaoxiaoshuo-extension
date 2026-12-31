const ACCOUNT_SESSION_KEY = 'xiaoxiaoshuo.accountSession';
const LAST_ACCOUNT_USERNAME_KEY = 'xiaoxiaoshuo.lastAccountUsername';

function normalizeSession(value) {
  let parsed = value;
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value);
    } catch {
      return undefined;
    }
  }
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    typeof parsed.token !== 'string' ||
    !parsed.token ||
    typeof parsed.user !== 'object' ||
    !parsed.user ||
    typeof parsed.user.publicId !== 'string' ||
    !parsed.user.publicId
  ) {
    return undefined;
  }
  return {
    token: parsed.token,
    user: parsed.user,
    permissions: Array.isArray(parsed.permissions) ? parsed.permissions : []
  };
}

class AccountSessionStore {
  constructor(secrets, storage) {
    this.secrets = secrets;
    this.storage = storage;
    this.session = undefined;
    this.listeners = new Set();
    this.ready = this.load();
  }

  async load() {
    if (!this.secrets?.get) {
      return;
    }
    try {
      this.session = normalizeSession(await this.secrets.get(ACCOUNT_SESSION_KEY));
    } catch {
      this.session = undefined;
    }
  }

  get token() {
    return this.session?.token || '';
  }

  get user() {
    return this.session?.user;
  }

  get permissions() {
    return this.session?.permissions || [];
  }

  get loggedIn() {
    return Boolean(this.session?.token);
  }

  get lastUsername() {
    const value = this.storage?.get?.(LAST_ACCOUNT_USERNAME_KEY, '');
    return typeof value === 'string' ? value : '';
  }

  async setSession(value) {
    const session = normalizeSession(value);
    if (!session) {
      throw new Error('服务器返回的登录信息无效。');
    }
    if (this.secrets?.store) {
      await this.secrets.store(ACCOUNT_SESSION_KEY, JSON.stringify(session));
    }
    this.session = session;
    if (this.storage?.update) {
      await this.storage
        .update(LAST_ACCOUNT_USERNAME_KEY, session.user.username || '')
        .catch(() => undefined);
    }
    this.notify('login');
  }

  async clear(reason = 'logout') {
    const hadSession = Boolean(this.session);
    this.session = undefined;
    if (hadSession) {
      this.notify(reason);
    }
    if (this.secrets?.delete) {
      await this.secrets.delete(ACCOUNT_SESSION_KEY);
    }
  }

  async updateAudiobookRemaining(remainingMs) {
    const value = Math.max(0, Math.round(Number(remainingMs)));
    if (!this.session || !Number.isFinite(value)) {
      return;
    }
    const permissions = this.session.permissions.map((permission) =>
      permission?.key === 'audiobook'
        ? {
            ...permission,
            enabled: value > 0,
            remainingMs: value
          }
        : permission
    );
    this.session = {
      ...this.session,
      permissions
    };
    if (this.secrets?.store) {
      await this.secrets.store(ACCOUNT_SESSION_KEY, JSON.stringify(this.session));
    }
  }

  onDidChange(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  notify(reason) {
    this.listeners.forEach((listener) => listener(reason));
  }
}

module.exports = {
  AccountSessionStore,
  LAST_ACCOUNT_USERNAME_KEY
};
