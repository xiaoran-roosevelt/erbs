/**
 * utils/event-emitter — 轻量事件订阅（小程序与 Node 通用）
 */

class EventEmitter {
  constructor() {
    this._listeners = {};
  }

  on(event, fn) {
    (this._listeners[event] = this._listeners[event] || []).push(fn);
    return this;
  }

  off(event, fn) {
    const list = this._listeners[event];
    if (!list) return this;
    if (fn) {
      const i = list.indexOf(fn);
      if (i >= 0) list.splice(i, 1);
    } else {
      delete this._listeners[event];
    }
    return this;
  }

  emit(event, payload) {
    const list = this._listeners[event];
    if (!list) return this;
    for (const fn of list.slice()) {
      try {
        fn(payload);
      } catch (e) {
        console.error('[EventEmitter] ' + event + ' 监听器异常:', e);
      }
    }
    return this;
  }

  removeAllListeners() {
    this._listeners = {};
  }
}

module.exports = { EventEmitter };
