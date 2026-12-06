// 画面。サーバーから届いた「自分用の見え方」を描くだけで、ルール判定はしない。
import { CARD_TYPES, LOSE_AT, GAME_TITLE, typeById } from "./cards.js?v=20261206b";
import { HostSession, GuestSession, makeToken, normalizeCode, peerOptionsFromUrl } from "./net.js?v=20261206b";

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

const store = {
  get name() { return localStorage.getItem("akibapass.name") || ""; },
  set name(v) { localStorage.setItem("akibapass.name", v); },
  token(room) {
    // 部屋ごとに固定の合言葉。リロードしても同じ席に戻れる。
    const key = "akibapass.token." + room;
    let t = sessionStorage.getItem(key);
    if (!t) { t = makeToken(); sessionStorage.setItem(key, t); }
    return t;
  },
};

let session = null;
let state = null; // { room, host, view }
let isHost = false;
let draft = { cardIndex: null, to: null, claim: null };
let lastRevealN = 0;
let lastPhaseKey = "";

// ---------- 起動 ----------
const params = new URLSearchParams(location.search);
// ?fakePeer=1 のときは、同じブラウザの中だけでつながる偽の通信で画面を確かめられる
const PeerImpl = params.has("fakePeer")
  ? (await import("../tests/fake-peer.js?v=20261206b")).FakePeer
  : window.Peer;
document.title = GAME_TITLE;
$("nameInput").value = store.name;
if (params.get("room")) $("codeInput").value = normalizeCode(params.get("room"));

$("rulesBtn").onclick = () => $("rules").showModal();
$("createBtn").onclick = () => start("host");
$("joinBtn").onclick = () => start("guest");
$("codeInput").addEventListener("keydown", (e) => e.key === "Enter" && start("guest"));
$("startBtn").onclick = () => session.send({ type: "start" });
$("copyLinkBtn").onclick = copyInvite;

function start(mode) {
  if (typeof PeerImpl !== "function") return toast("通信ライブラリを読み込めませんでした。ページを再読み込みしてください");
  const name = $("nameInput").value.trim();
  if (!name) { $("nameInput").focus(); return toast("名前を入れてください"); }
  store.name = name;
  const peerOpts = peerOptionsFromUrl(location.search);
  setBusy(true);
  if (mode === "host") {
    isHost = true;
    const token = makeToken();
    session = new HostSession(PeerImpl, peerOpts, {
      name, token,
      onReady: (code) => { setBusy(false); history.replaceState(null, "", "?room=" + code + keepPeerParams()); },
      onState: render,
      onError: (m) => { setBusy(false); toast(m); },
    });
  } else {
    const code = normalizeCode($("codeInput").value);
    if (!code) { setBusy(false); $("codeInput").focus(); return toast("部屋コードを入れてください"); }
    isHost = false;
    session = new GuestSession(PeerImpl, peerOpts, {
      code, name, token: store.token(code),
      onStage: (m) => { $("joinStage").textContent = m === "参加中" ? "" : m; },
      onState: (s) => { setBusy(false); render(s); },
      onError: (m) => { setBusy(false); $("joinStage").textContent = ""; toast(m); },
      onClosed: (fatal) => {
        if (fatal) return;
        toast("部屋との接続が切れました", { label: "再接続", fn: () => session.reconnect() });
      },
    });
  }
}

function keepPeerParams() {
  const out = new URLSearchParams();
  for (const k of ["peerHost", "peerPort", "peerPath", "peerSecure", "fakePeer"]) if (params.get(k)) out.set(k, params.get(k));
  const s = out.toString();
  return s ? "&" + s : "";
}

function inviteUrl() {
  return location.origin + location.pathname + "?room=" + state.room + keepPeerParams();
}

async function copyInvite() {
  try {
    await navigator.clipboard.writeText(inviteUrl());
    toast("招待リンクをコピーしました");
  } catch {
    prompt("このリンクを送ってください", inviteUrl());
  }
}

function setBusy(b) {
  $("createBtn").disabled = b;
  $("joinBtn").disabled = b;
}

// ---------- 描画 ----------
function show(screen) {
  for (const s of ["home", "lobby", "game"]) $("screen-" + s).classList.toggle("hidden", s !== screen);
}

function render(s) {
  state = s;
  const v = s.view;
  if (v.phase === "lobby") return renderLobby(v);
  show("game");
  const key = [v.phase, v.turn, v.offer && v.offer.to, v.offer && v.offer.from].join("|");
  if (key !== lastPhaseKey) { draft = { cardIndex: null, to: null, claim: null }; lastPhaseKey = key; }
  if (v.lastReveal && v.lastReveal.n !== lastRevealN) {
    showReveal(v);
    lastRevealN = v.lastReveal.n;
  }
  renderOpponents(v);
  renderOffer(v);
  renderPromptAndActions(v);
  renderMe(v);
  renderLog(v);
}

function renderLobby(v) {
  show("lobby");
  $("roomCode").textContent = state.room;
  const ul = $("lobbyPlayers");
  ul.replaceChildren(...v.players.map((p) => {
    const li = el("li", "", p.name);
    if (p.id === state.host) li.append(el("span", "tag", "ホスト"));
    if (p.id === v.me) li.append(el("span", "tag me", "あなた"));
    return li;
  }));
  $("startBtn").classList.toggle("hidden", !isHost);
  $("startBtn").disabled = v.players.length < 2;
  $("startBtn").textContent = v.players.length < 2 ? "あと1人以上で始められます" : `${v.players.length}人で始める`;
  $("waitHost").classList.toggle("hidden", isHost);
}

const nameOf = (v, id) => (v.players.find((p) => p.id === id) || { name: "?" }).name;
const typesOf = (v) => (v.types && v.types.length ? v.types.map(typeById) : CARD_TYPES);

function cardEl(typeId, { small = false, back = false, selected = false, count = 0 } = {}) {
  const c = el("div", "card" + (small ? " small" : "") + (back ? " back" : "") + (selected ? " selected" : ""));
  if (back) {
    c.append(el("div", "back-mark", "?"));
    return c;
  }
  const t = typeById(typeId);
  c.style.setProperty("--c", t.color);
  c.append(el("div", "cname", t.name));
  if (count > 1) c.append(el("div", "count", "×" + count));
  return c;
}

// 前に置かれたカード。何もなければ何も出さない
function tableChips(v, table) {
  const wrap = el("div", "table-chips");
  for (const t of typesOf(v)) {
    const n = table[t.id] || 0;
    if (!n) continue;
    const chip = el("span", "chip" + (n >= LOSE_AT - 1 ? " danger" : ""), `${t.name} ${n}`);
    chip.style.setProperty("--c", t.color);
    wrap.append(chip);
  }
  return wrap;
}

// いま選べる相手。1人しかいなければ自動で選ぶ
function targetChoices(v) {
  if (v.phase === "give" && v.turn === v.me) return v.players.filter((p) => p.id !== v.me).map((p) => p.id);
  if (v.phase === "pass" && v.offer && v.offer.to === v.me)
    return v.players.filter((p) => p.id !== v.me && !v.offer.seen.includes(p.id)).map((p) => p.id);
  return null;
}

function renderOpponents(v) {
  const box = $("opponents");
  const choices = targetChoices(v);
  const picking = choices && choices.length > 1 && draft.to == null &&
    (v.phase === "pass" || draft.cardIndex != null);
  box.replaceChildren(...v.players.filter((p) => p.id !== v.me).map((p) => {
    const d = el("div", "opp");
    const busy = (v.phase === "give" && v.turn === p.id) || (v.offer && v.offer.to === p.id);
    if (busy) d.classList.add("active");
    if (v.phase === "over" && v.loser === p.id) d.classList.add("lost");
    if (!p.online) d.classList.add("offline");
    const head = el("div", "opp-head");
    head.append(el("span", "opp-name", p.name), el("span", "opp-count", p.online ? `${p.handCount}枚` : "切断中"));
    d.append(head, tableChips(v, p.table));
    if (picking && choices.includes(p.id)) {
      d.classList.add("pickable");
      d.onclick = () => { draft.to = p.id; render(state); };
    }
    return d;
  }));
}

function renderOffer(v) {
  const area = $("offerArea");
  area.replaceChildren();
  if (v.phase === "over") {
    const lost = v.loser === v.me;
    area.append(el("div", "result " + (lost ? "lose" : "win"), lost ? "あなたの負け" : `${nameOf(v, v.loser)} の負け！`));
    area.append(el("div", "muted small", v.loseReason));
    return;
  }
  if (!v.offer) return;
  const o = v.offer;
  const fig = el("div", "offer");
  fig.append(o.card ? cardEl(o.card) : cardEl(null, { back: true }));
  const txt = el("div", "offer-text");
  const who = o.to === v.me ? `${nameOf(v, o.from)} から` : `${nameOf(v, o.from)} → ${nameOf(v, o.to)}`;
  txt.append(el("div", "muted small", who), el("div", "claim", `「${typeById(o.claim).name}」`));
  fig.append(txt);
  area.append(fig);
}

function claimButtons(v, onPick) {
  const box = el("div", "claims");
  for (const t of typesOf(v)) {
    const b = el("button", "claim-btn", t.name);
    b.style.setProperty("--c", t.color);
    b.onclick = () => onPick(t.id);
    box.append(b);
  }
  return box;
}

function resetBtn(label = "選び直す") {
  const b = el("button", "link", label);
  b.onclick = () => { draft = { cardIndex: null, to: null, claim: null }; render(state); };
  return b;
}

function renderPromptAndActions(v) {
  const p = $("prompt");
  const a = $("actions");
  a.replaceChildren();
  p.textContent = "";

  if (v.phase === "over") {
    if (isHost) {
      const again = el("button", "primary", "もう一度");
      again.onclick = () => session.send({ type: "start" });
      a.append(again);
    } else {
      p.textContent = "次のゲームを待っています";
    }
    return;
  }

  const o = v.offer;
  const choices = targetChoices(v);
  if (choices && choices.length === 1) draft.to = choices[0];

  if (v.phase === "give") {
    if (v.turn !== v.me) { p.textContent = `${nameOf(v, v.turn)} の番`; return; }
    if (draft.cardIndex == null) { p.textContent = "渡すカードを選ぶ"; return; }
    if (draft.to == null) { p.textContent = "だれに渡す？"; a.append(resetBtn()); return; }
    p.textContent = `${nameOf(v, draft.to)} に、なんて言って渡す？`;
    a.append(claimButtons(v, (claim) =>
      session.send({ type: "give", cardIndex: draft.cardIndex, to: draft.to, claim })));
    a.append(resetBtn());
    return;
  }

  if (v.phase === "respond") {
    if (o.to !== v.me) { p.textContent = `${nameOf(v, o.to)} が考え中`; return; }
    p.textContent = "ほんと？ うそ？";
    const row = el("div", "row");
    const yes = el("button", "primary", "ほんと");
    yes.onclick = () => session.send({ type: "judge", call: "true" });
    const no = el("button", "primary alt", "うそ");
    no.onclick = () => session.send({ type: "judge", call: "false" });
    row.append(yes, no);
    a.append(row);
    if (o.canPass) {
      const pk = el("button", "link", "答えずに中身を見て回す");
      pk.onclick = () => session.send({ type: "peek" });
      a.append(pk);
    }
    return;
  }

  if (v.phase === "pass") {
    if (o.to !== v.me) { p.textContent = `${nameOf(v, o.to)} が中身を見ています`; return; }
    if (draft.to == null) { p.textContent = "だれに回す？"; return; }
    p.textContent = `${nameOf(v, draft.to)} に、なんて言って回す？`;
    a.append(claimButtons(v, (claim) => session.send({ type: "pass", to: draft.to, claim })));
    if (choices.length > 1) a.append(resetBtn("相手を選び直す"));
  }
}

function renderMe(v) {
  const me = v.players.find((x) => x.id === v.me);
  $("meName").textContent = "あなた";
  $("meTable").replaceWith(Object.assign(tableChips(v, me.table), { id: "meTable" }));
  const canPick = v.phase === "give" && v.turn === v.me;
  $("hand").classList.toggle("picking", canPick && draft.cardIndex == null);
  // 同じ種類は1枚にまとめて「×枚数」で見せる
  const hand = me.hand || [];
  const stacks = typesOf(v)
    .map((t) => ({ t: t.id, idx: hand.map((c, i) => (c === t.id ? i : -1)).filter((i) => i >= 0) }))
    .filter((s) => s.idx.length);
  const selectedType = draft.cardIndex != null ? hand[draft.cardIndex] : null;
  $("hand").replaceChildren(...stacks.map((s) => {
    const c = cardEl(s.t, { count: s.idx.length, selected: canPick && selectedType === s.t });
    if (canPick) {
      c.classList.add("pickable");
      c.onclick = () => { draft.cardIndex = s.idx[0]; draft.to = null; render(state); };
    }
    return c;
  }));
  if (!stacks.length) $("hand").append(el("p", "muted", "手札はありません"));
}

function renderLog(v) {
  $("log").replaceChildren(...v.log.slice().reverse().map((l) => el("li", "", l.text)));
}

function showReveal(v) {
  const r = v.lastReveal;
  const box = $("reveal");
  box.replaceChildren();
  const inner = el("div", "reveal-inner " + (r.correct ? "hit" : "miss"));
  inner.append(
    el("div", "reveal-call", `${nameOf(v, r.to)}「${r.call === "true" ? "ほんと" : "うそ"}！」`),
    cardEl(r.card),
    el("div", "reveal-result", (r.correct ? "当たり！ " : "はずれ！ ") + `${nameOf(v, r.taker)} が引き取り`)
  );
  box.append(inner);
  box.classList.remove("hidden");
  clearTimeout(showReveal.t);
  showReveal.t = setTimeout(() => box.classList.add("hidden"), 2200);
  box.onclick = () => box.classList.add("hidden");
}

function toast(msg, action) {
  const t = $("toast");
  t.replaceChildren(el("span", "", msg));
  if (action) {
    const b = el("button", "", action.label);
    b.onclick = () => { t.classList.add("hidden"); action.fn(); };
    t.append(b);
  }
  t.classList.remove("hidden");
  clearTimeout(toast.t);
  if (!action) toast.t = setTimeout(() => t.classList.add("hidden"), 3500);
}

window.addEventListener("beforeunload", (e) => {
  if (isHost && state && state.view.players.length > 1 && state.view.phase !== "lobby") {
    e.preventDefault();
    e.returnValue = "";
  }
});
