// ゲームのルール本体。通信や画面には依存しない（ホストのブラウザで動き、Node でテストできる）。
import { CARD_TYPES, COPIES_PER_TYPE, LOSE_AT, TYPES_PER_GAME } from "./cards.js?v=20261206b";

export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 6;

export function createGame() {
  return { phase: "lobby", players: [], turn: null, offer: null, loser: null, loseReason: null, log: [], seq: 0 };
}

function shuffle(arr, rand) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function player(g, id) {
  return g.players.find((p) => p.id === id);
}

function log(g, text) {
  g.log.push({ n: ++g.seq, text });
  if (g.log.length > 60) g.log.shift();
}

function fail(msg) {
  const e = new Error(msg);
  e.userFacing = true;
  throw e;
}

const nameOf = (g, id) => (player(g, id) || { name: "?" }).name;
const typeName = (id) => (CARD_TYPES.find((t) => t.id === id) || { name: id }).name;

// ロビー: 参加
export function addPlayer(g, id, name) {
  if (g.phase !== "lobby") fail("もうゲームが始まっています");
  if (player(g, id)) return g;
  if (g.players.length >= MAX_PLAYERS) fail(`参加できるのは${MAX_PLAYERS}人までです`);
  const clean = String(name || "").trim().slice(0, 12) || `プレイヤー${g.players.length + 1}`;
  g.players.push({ id, name: clean, hand: [], table: {}, online: true });
  log(g, `${clean} が参加しました`);
  return g;
}

export function removePlayer(g, id) {
  if (g.phase !== "lobby") return g;
  const p = player(g, id);
  if (!p) return g;
  g.players = g.players.filter((x) => x.id !== id);
  log(g, `${p.name} が抜けました`);
  return g;
}

export function startGame(g, rand = Math.random) {
  if (g.phase !== "lobby" && g.phase !== "over") fail("すでに対戦中です");
  if (g.players.length < MIN_PLAYERS) fail(`${MIN_PLAYERS}人以上で始められます`);
  // 使う種類を毎回ランダムに選ぶ（並びは CARD_TYPES の順のまま）
  const picked = new Set(shuffle(CARD_TYPES.map((t) => t.id), rand).slice(0, TYPES_PER_GAME));
  g.types = CARD_TYPES.map((t) => t.id).filter((id) => picked.has(id));
  const deck = [];
  for (const id of g.types) for (let i = 0; i < COPIES_PER_TYPE; i++) deck.push(id);
  const shuffled = shuffle(deck, rand);
  // 人数で割り切れない分は使わない（全員同じ枚数で始める）
  const each = Math.floor(shuffled.length / g.players.length);
  g.players.forEach((p, i) => {
    p.hand = shuffled.slice(i * each, (i + 1) * each);
    p.table = {};
  });
  g.phase = "give";
  g.turn = g.players[Math.floor(rand() * g.players.length)].id;
  g.offer = null;
  g.loser = null;
  g.loseReason = null;
  g.log = [];
  log(g, `ゲーム開始！ 最初は ${nameOf(g, g.turn)} から`);
  return g;
}

// 手番の人が手札から1枚を裏向きで渡し、種類を宣言する
export function give(g, by, { cardIndex, to, claim }) {
  if (g.phase !== "give") fail("いまはカードを渡す場面ではありません");
  if (by !== g.turn) fail("あなたの番ではありません");
  const p = player(g, by);
  const target = player(g, to);
  if (!target || to === by) fail("渡す相手を選んでください");
  if (!Number.isInteger(cardIndex) || cardIndex < 0 || cardIndex >= p.hand.length) fail("渡すカードを選んでください");
  if (!(g.types || []).includes(claim)) fail("宣言する種類を選んでください");
  const [card] = p.hand.splice(cardIndex, 1);
  g.offer = { card, claim, from: by, to, seen: [by] };
  g.phase = "respond";
  log(g, `${p.name} → ${target.name}「これは${typeName(claim)}」`);
  return g;
}

// 受け取った人が「ほんと」「うそ」を言い当てる
export function judge(g, by, { call }) {
  if (g.phase !== "respond") fail("いまは答える場面ではありません");
  const o = g.offer;
  if (by !== o.to) fail("答えるのはカードを受け取った人です");
  if (call !== "true" && call !== "false") fail("ほんと か うそ を選んでください");
  const isTrue = o.card === o.claim;
  const correct = (call === "true") === isTrue;
  const taker = correct ? o.from : o.to;
  const t = player(g, taker);
  t.table[o.card] = (t.table[o.card] || 0) + 1;
  log(
    g,
    `${nameOf(g, by)}「${call === "true" ? "ほんと" : "うそ"}」→ 正体は${typeName(o.card)}。` +
      `${correct ? "見破った！" : "はずれ！"} ${t.name} が引き取り`
  );
  g.lastReveal = { card: o.card, claim: o.claim, call, correct, taker, from: o.from, to: o.to, n: g.seq };
  g.offer = null;
  if (t.table[o.card] >= LOSE_AT) return finish(g, taker, `${typeName(o.card)}が${LOSE_AT}枚そろった`);
  g.turn = taker;
  g.phase = "give";
  if (t.hand.length === 0) return finish(g, taker, "手札が切れて渡せるカードがない");
  return g;
}

// 受け取った人がこっそり中身を見て、まだ見ていない人に回す
export function peek(g, by) {
  if (g.phase !== "respond") fail("いまは回せる場面ではありません");
  const o = g.offer;
  if (by !== o.to) fail("回せるのはカードを受け取った人です");
  if (!canPass(g)) fail("全員がもう見たので、答えるしかありません");
  g.phase = "pass";
  if (!o.seen.includes(by)) o.seen.push(by);
  return g;
}

export function pass(g, by, { to, claim }) {
  if (g.phase !== "pass") fail("先にカードを見てください");
  const o = g.offer;
  if (by !== o.to) fail("回せるのはカードを受け取った人です");
  const target = player(g, to);
  if (!target || to === by) fail("回す相手を選んでください");
  if (o.seen.includes(to)) fail("その人はもうこのカードを見ています");
  if (!(g.types || []).includes(claim)) fail("宣言する種類を選んでください");
  o.from = by;
  o.to = to;
  o.claim = claim;
  g.phase = "respond";
  log(g, `${nameOf(g, by)} が見て回した → ${target.name}「これは${typeName(claim)}」`);
  return g;
}

export function canPass(g) {
  const o = g.offer;
  if (!o) return false;
  return g.players.some((p) => p.id !== o.to && !o.seen.includes(p.id));
}

function finish(g, loserId, reason) {
  g.phase = "over";
  g.loser = loserId;
  g.loseReason = reason;
  log(g, `${nameOf(g, loserId)} の負け（${reason}）`);
  return g;
}

export function apply(g, by, action, rand) {
  switch (action && action.type) {
    case "start": return startGame(g, rand);
    case "give": return give(g, by, action);
    case "judge": return judge(g, by, action);
    case "peek": return peek(g, by);
    case "pass": return pass(g, by, action);
    default: fail("知らない操作です");
  }
}

// 各プレイヤーに送る情報。他人の手札と、見ていないカードの中身は隠す。
export function viewFor(g, viewerId) {
  const o = g.offer;
  return {
    phase: g.phase,
    me: viewerId,
    types: (g.types || []).slice(),
    turn: g.turn,
    loser: g.loser,
    loseReason: g.loseReason,
    log: g.log.slice(-30),
    lastReveal: g.lastReveal || null,
    players: g.players.map((p) => ({
      id: p.id,
      name: p.name,
      online: p.online,
      handCount: p.hand.length,
      hand: p.id === viewerId || g.phase === "over" ? p.hand.slice() : null,
      table: { ...p.table },
    })),
    offer: o
      ? {
          from: o.from,
          to: o.to,
          claim: o.claim,
          seen: o.seen.slice(),
          card: o.seen.includes(viewerId) ? o.card : null,
          canPass: canPass(g),
        }
      : null,
  };
}
