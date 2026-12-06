// オンライン対戦の通信。部屋を作った人のブラウザが「ホスト」になり、ルールの判定を一手に持つ。
// 参加者は PeerJS（WebRTC）でホストに直接つながる。サーバーは接続の仲介だけ。
import { createGame, addPlayer, removePlayer, apply, viewFor } from "./game.js?v=20261206a";

export const ROOM_PREFIX = "akibapass-v1-";
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function makeRoomCode(len = 5) {
  const buf = new Uint32Array(len);
  globalThis.crypto.getRandomValues(buf);
  return Array.from(buf, (n) => CODE_CHARS[n % CODE_CHARS.length]).join("");
}

export function makeToken() {
  const buf = new Uint32Array(4);
  globalThis.crypto.getRandomValues(buf);
  return Array.from(buf, (n) => n.toString(36)).join("");
}

export function normalizeCode(code) {
  return String(code || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

// ?peerHost=localhost&peerPort=9000 のようにすると、自前の PeerServer を使える（テスト用）
export function peerOptionsFromUrl(search) {
  const q = new URLSearchParams(search || "");
  const opts = { debug: 0 };
  if (q.get("peerHost")) {
    opts.host = q.get("peerHost");
    opts.port = Number(q.get("peerPort") || 9000);
    opts.path = q.get("peerPath") || "/";
    opts.secure = q.get("peerSecure") === "1";
  }
  return opts;
}

export class HostSession {
  constructor(Peer, peerOpts, { name, token, onState, onError, onReady }) {
    this.Peer = Peer;
    this.peerOpts = peerOpts;
    this.token = token;
    this.name = name;
    this.onState = onState || (() => {});
    this.onError = onError || (() => {});
    this.onReady = onReady || (() => {});
    this.conns = new Map(); // token -> DataConnection
    this.game = createGame();
    this.tries = 0;
    this.open();
  }

  open() {
    this.code = makeRoomCode();
    const peer = new this.Peer(ROOM_PREFIX + this.code, this.peerOpts);
    this.peer = peer;
    peer.on("open", () => {
      addPlayer(this.game, this.token, this.name);
      this.onReady(this.code);
      this.broadcast();
    });
    peer.on("connection", (conn) => this.attach(conn));
    peer.on("disconnected", () => {
      // 仲介サーバーとの接続だけが切れた状態。対戦中のつながりは残るので、戻れるなら戻る。
      if (!peer.destroyed) setTimeout(() => !peer.destroyed && peer.reconnect(), 1500);
    });
    peer.on("error", (err) => {
      if (err.type === "unavailable-id" && this.tries++ < 5) {
        peer.destroy();
        this.open();
        return;
      }
      this.onError(describePeerError(err));
    });
  }

  attach(conn) {
    let token = null;
    conn.on("data", (msg) => {
      if (!msg || typeof msg !== "object") return;
      if (msg.t === "hello") {
        token = String(msg.token || "").slice(0, 64);
        if (!token) return;
        const existing = this.game.players.find((p) => p.id === token);
        if (!existing) {
          try {
            addPlayer(this.game, token, msg.name);
          } catch (e) {
            conn.send({ t: "error", fatal: true, msg: e.userFacing ? e.message : "参加できませんでした" });
            setTimeout(() => conn.close(), 300);
            return;
          }
        } else {
          existing.online = true;
        }
        const old = this.conns.get(token);
        if (old && old !== conn) old.close();
        this.conns.set(token, conn);
        this.broadcast();
      } else if (msg.t === "act" && token) {
        this.act(token, msg.action, conn);
      }
    });
    conn.on("close", () => {
      if (!token || this.conns.get(token) !== conn) return;
      this.conns.delete(token);
      const p = this.game.players.find((x) => x.id === token);
      if (p) p.online = false;
      if (this.game.phase === "lobby") removePlayer(this.game, token);
      this.broadcast();
    });
  }

  act(by, action, conn) {
    if (action && action.type === "start" && by !== this.token) {
      return this.sendError(conn, "ゲームを始められるのは部屋を作った人です");
    }
    try {
      apply(this.game, by, action);
    } catch (e) {
      if (!e.userFacing) console.error(e);
      return this.sendError(conn, e.userFacing ? e.message : "うまく処理できませんでした");
    }
    this.broadcast();
  }

  sendError(conn, msg) {
    if (conn) conn.send({ t: "error", msg });
    else this.onError(msg);
  }

  // 自分（ホスト）の操作
  send(action) {
    this.act(this.token, action, null);
  }

  broadcast() {
    for (const [token, conn] of this.conns) {
      if (conn.open) conn.send({ t: "state", room: this.code, host: this.token, view: viewFor(this.game, token) });
    }
    this.onState({ room: this.code, host: this.token, view: viewFor(this.game, this.token) });
  }

  close() {
    this.peer && this.peer.destroy();
  }
}

export class GuestSession {
  constructor(Peer, peerOpts, { code, name, token, onState, onError, onClosed, onStage }) {
    this.code = normalizeCode(code);
    this.onStage = onStage || (() => {});
    this.name = name;
    this.token = token;
    this.onState = onState || (() => {});
    this.onError = onError || (() => {});
    this.onClosed = onClosed || (() => {});
    this.fatal = false;
    this.onStage("仲介サーバーに接続中…");
    this.peer = new Peer(peerOpts);
    this.peer.on("open", () => this.connect());
    this.peer.on("error", (err) => {
      if (err.type === "peer-unavailable") {
        this.fatal = true;
        this.onError(`部屋「${this.code}」が見つかりません。コードと、部屋を作った人の画面が開いたままかを確認してください`);
      } else {
        this.onError(describePeerError(err));
      }
    });
  }

  connect() {
    this.onStage("部屋に接続中…");
    const conn = this.peer.connect(ROOM_PREFIX + this.code, { reliable: true, serialization: "json" });
    this.conn = conn;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      if (this.conn === conn && !conn.open && !this.fatal) {
        this.onError("部屋につながりません。部屋をつくった人と回線（Wi-Fi・モバイル回線）を変えて試すと、つながることがあります");
      }
    }, 20000);
    conn.on("open", () => {
      clearTimeout(this.timer);
      this.onStage("参加中");
      conn.send({ t: "hello", name: this.name, token: this.token });
    });
    conn.on("data", (msg) => {
      if (!msg || typeof msg !== "object") return;
      if (msg.t === "state") this.onState(msg);
      else if (msg.t === "error") {
        if (msg.fatal) this.fatal = true;
        this.onError(msg.msg);
      }
    });
    conn.on("close", () => {
      if (this.conn === conn) this.onClosed(this.fatal);
    });
  }

  reconnect() {
    if (this.peer.disconnected) this.peer.reconnect();
    this.connect();
  }

  send(action) {
    if (this.conn && this.conn.open) this.conn.send({ t: "act", action });
    else this.onError("接続が切れています。再接続してください");
  }

  close() {
    this.peer && this.peer.destroy();
  }
}

function describePeerError(err) {
  switch (err && err.type) {
    case "browser-incompatible":
      return "このブラウザはオンライン対戦に対応していません。最新の Chrome / Safari / Firefox で開いてください";
    case "network":
    case "server-error":
    case "socket-error":
    case "socket-closed":
      return "接続の仲介サーバーにつながりませんでした。少し待ってからやり直してください";
    default:
      return "通信エラーが起きました（" + ((err && err.type) || "unknown") + "）";
  }
}
