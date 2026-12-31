class AudiobookRequestManager {
  constructor() {
    this.controllers = new Map();
  }

  begin(requestId) {
    this.cancel(requestId);
    const controller = new AbortController();
    this.controllers.set(requestId, controller);
    return controller;
  }

  finish(requestId, controller) {
    if (this.controllers.get(requestId) === controller) {
      this.controllers.delete(requestId);
    }
  }

  cancel(requestId) {
    const controller = this.controllers.get(requestId);
    if (!controller) {
      return;
    }
    this.controllers.delete(requestId);
    controller.abort();
  }

  cancelAll() {
    const controllers = [...this.controllers.values()];
    this.controllers.clear();
    controllers.forEach((controller) => controller.abort());
  }
}

module.exports = { AudiobookRequestManager };
