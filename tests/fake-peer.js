// 画面確認用の偽の通信。同じブラウザの中だけで、タブや枠どうしを BroadcastChannel でつなぐ。
// index.html?fakePeer=1 で使われる（tests/two-windows.html から開く）。本番の対戦には使わない。
const CHANNEL = "akibapass-fake-peer";

class Emitter {
  constructor() { this.handlers = {}; }
  on(ev, fn) { (this.handlers[ev] ||= []).push(fn); return this; }
  emit(ev, ...args) { for (const fn of this.handlers[ev] || []) fn(...args); }
}

const rid = () => Math.random().toString(36).slice(2, 10);

class FakeConn extends Emitter {
  constructor(peer, remote, connId) {
    super();
    this.peer = peer;
    this.peer_ = remote;
    this.connId = connId;
    this.open = false;
  }
  send(data) {
    if (!this.open) return;
    this.peer.bus.postMessage({ kind: "data", to: this.peer_, connId: this.connId, data });
  }
  close() {
    if (!this.open) return;
    this.open = false;
    this.peer.bus.postMessage({ kind: "close", to: this.peer_, connId: this.connId });
    this.emit("close");
  }
}

export class FakePeer extends Emitter {
  constructor(id, _opts) {
    super();
    this.id = typeof id === "string" ? id : "anon-" + rid();
    this.destroyed = false;
    this.disconnected = false;
    this.conns = new Map();
    this.bus = new BroadcastChannel(CHANNEL);
    this.bus.onmessage = (e) => this.onBus(e.data);
    setTimeout(() => this.emit("open", this.id), 30);
  }
  onBus(m) {
    if (this.destroyed || !m || m.to !== this.id) return;
    if (m.kind === "connect") {
      const conn = new FakeConn(this, m.from, m.connId);
      this.conns.set(m.connId, conn);
      this.emit("connection", conn);
      conn.open = true;
      this.bus.postMessage({ kind: "accept", to: m.from, connId: m.connId });
      setTimeout(() => conn.emit("open"), 0);
      return;
    }
    const conn = this.conns.get(m.connId);
    if (!conn) return;
    if (m.kind === "accept") {
      clearTimeout(conn.timer);
      conn.open = true;
      conn.emit("open");
    } else if (m.kind === "data") {
      conn.emit("data", m.data);
    } else if (m.kind === "close") {
      conn.open = false;
      conn.emit("close");
    }
  }
  connect(remote) {
    const conn = new FakeConn(this, remote, rid());
    this.conns.set(conn.connId, conn);
    this.bus.postMessage({ kind: "connect", from: this.id, to: remote, connId: conn.connId });
    conn.timer = setTimeout(() => this.emit("error", { type: "peer-unavailable" }), 1500);
    return conn;
  }
  reconnect() {}
  destroy() {
    for (const c of this.conns.values()) c.close();
    this.destroyed = true;
    this.bus.close();
  }
}
