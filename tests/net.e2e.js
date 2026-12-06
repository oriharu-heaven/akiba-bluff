// 通信の通し試験: 手元で PeerServer を立て、Node 上の WebRTC で
// ホスト1人 + ゲスト2人がつながり、1ゲーム最後まで遊べるかを確かめる。
// 使い方: npm install && npm run test:net
import { createRequire } from "node:module";
import assert from "node:assert/strict";
const require = createRequire(import.meta.url);
const wrtc = require("@roamhq/wrtc");
Object.assign(globalThis, {
  RTCPeerConnection: wrtc.RTCPeerConnection,
  RTCSessionDescription: wrtc.RTCSessionDescription,
  RTCIceCandidate: wrtc.RTCIceCandidate,
});
globalThis.window = globalThis;
const { PeerServer } = require("peer");
const { Peer } = require("peerjs");
const { HostSession, GuestSession } = await import("../js/net.js");
const { CARD_TYPES } = await import("../js/cards.js");

const PORT = 9123;
const server = PeerServer({ port: PORT, host: "127.0.0.1", path: "/" });
const peerOpts = { host: "127.0.0.1", port: PORT, path: "/", secure: false, debug: 0,
  config: { iceServers: [] } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 15000, label = "") => {
  const t0 = Date.now();
  while (!fn()) { if (Date.now() - t0 > ms) throw new Error("timeout: " + label); await wait(50); }
};

const latest = {};
const errors = [];
const host = await new Promise((resolve) => {
  const h = new HostSession(Peer, peerOpts, {
    name: "ホスト", token: "tH",
    onState: (s) => (latest.tH = s),
    onError: (m) => errors.push(["tH", m]),
    onReady: () => resolve(h),
  });
});
console.log("部屋コード", host.code);
const guests = ["tA", "tB"].map((token, i) => new GuestSession(Peer, peerOpts, {
  code: host.code, name: "ゲスト" + (i + 1), token,
  onState: (s) => (latest[token] = s),
  onError: (m) => errors.push([token, m]),
}));
await until(() => latest.tH && latest.tH.view.players.length === 3, 20000, "3人そろう");
console.log("3人が待合室に入った");

// 存在しない部屋
const ghostErr = [];
const ghost = new GuestSession(Peer, peerOpts, { code: "ZZZZZ", name: "x", token: "tZ", onError: (m) => ghostErr.push(m) });
await until(() => ghostErr.length, 10000, "存在しない部屋のエラー");
assert.match(ghostErr[0], /見つかりません/);
ghost.close();

// ゲストは開始できない
guests[0].send({ type: "start" });
await until(() => errors.some(([t, m]) => t === "tA" && /部屋を作った人/.test(m)), 5000, "ゲスト開始拒否");

host.send({ type: "start" });
await until(() => ["tH", "tA", "tB"].every((t) => latest[t] && latest[t].view.phase === "give"), 5000, "開始");
for (const t of ["tH", "tA", "tB"]) {
  const v = latest[t].view;
  for (const p of v.players) assert.equal(p.hand === null, p.id !== t, "他人の手札が見えている");
}
console.log("開始。手札は自分の分だけ見える");

const sessions = { tH: host, tA: guests[0], tB: guests[1] };
let moves = 0;
while (latest.tH.view.phase !== "over") {
  const v = latest.tH.view;
  const before = latest.tH.view.log.at(-1)?.n;
  if (v.phase === "give") {
    const me = latest[v.turn].view.players.find((p) => p.id === v.turn);
    const to = v.players.find((p) => p.id !== v.turn).id;
    sessions[v.turn].send({ type: "give", cardIndex: 0, to, claim: v.types[moves % v.types.length] });
    void me;
  } else if (v.phase === "respond") {
    const o = v.offer;
    if (o.canPass && moves % 3 === 0) sessions[o.to].send({ type: "peek" });
    else sessions[o.to].send({ type: "judge", call: moves % 2 ? "true" : "false" });
  } else if (v.phase === "pass") {
    const o = latest[v.offer.to].view.offer;
    assert.ok(o.card, "見た人には中身が届く");
    const to = v.players.find((p) => p.id !== o.to && !o.seen.includes(p.id)).id;
    sessions[o.to].send({ type: "pass", to, claim: o.card });
  }
  const phaseBefore = v.phase + v.turn + (v.offer && v.offer.to);
  await until(() => {
    const w = latest.tH.view;
    return w.phase + w.turn + (w.offer && w.offer.to) !== phaseBefore || w.log.at(-1)?.n !== before;
  }, 5000, "手が進む");
  moves++;
  if (moves > 2000) throw new Error("終わらない");
}
await until(() => ["tA", "tB"].every((t) => latest[t].view.phase === "over"), 5000, "全員に決着が届く");
console.log(`${moves}手で決着: ${latest.tH.view.log.at(-1).text}`);

// ゲストが切れて戻る（同じ合言葉なら同じ席）
guests[1].close();
await until(() => latest.tH.view.players.find((p) => p.id === "tB").online === false, 10000, "切断が見える");
const back = new GuestSession(Peer, peerOpts, { code: host.code, name: "ゲスト2", token: "tB", onState: (s) => (latest.tB2 = s) });
await until(() => latest.tB2 && latest.tH.view.players.find((p) => p.id === "tB").online, 15000, "再接続");
assert.equal(latest.tH.view.players.length, 3);
console.log("切断→再接続で同じ席に戻れた");

assert.deepEqual(errors.filter(([t, m]) => !/部屋を作った人/.test(m)), []);
console.log("OK");
for (const s of [host, guests[0], back]) s.close();
server.close?.();
process.exit(0);
