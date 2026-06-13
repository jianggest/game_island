// Socket.IO 客户端封装：连接、动作发送、断线重连恢复
import { io } from '/socket.io/socket.io.esm.min.js';

const SAVE_KEY = 'catan.session';

export class Net {
  constructor() {
    this.socket = io();
    this.handlers = {};
    for (const ev of ['room', 'state', 'lobbyChat']) {
      this.socket.on(ev, (data) => this.handlers[ev]?.(data));
    }
    // 网络闪断后自动用保存的座位凭证恢复
    this.socket.on('connect', () => {
      const saved = this.session();
      if (saved) {
        this.socket.emit('resume', saved, (res) => {
          if (!res.ok) this.clearSession();
          this.handlers.resumed?.(res);
        });
      }
    });
  }

  on(event, fn) { this.handlers[event] = fn; }

  session() {
    try { return JSON.parse(localStorage.getItem(SAVE_KEY)); } catch { return null; }
  }

  saveSession(code, playerKey) {
    localStorage.setItem(SAVE_KEY, JSON.stringify({ code, playerKey }));
  }

  clearSession() { localStorage.removeItem(SAVE_KEY); }

  emit(event, data) {
    return new Promise((resolve) => this.socket.emit(event, data, resolve));
  }

  action(action) { return this.emit('action', action); }

  chat(text) { this.socket.emit('chat', text); }
}
