// 画面。サーバーから届いた「自分用の見え方」を描くだけで、ルール判定はしない。
import { CARD_TYPES, LOSE_AT, GAME_TITLE, typeById } from "./cards.js?v=20261206a";
import { HostSession, GuestSession, makeToken, normalizeCode, peerOptionsFromUrl } from "./net.js?v=20261206a";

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
document.title = GAME_TITLE;
$("nameInput").value = store.name;
const params = new URLSearchParams(location.search);
if (params.get("room")) $("codeInput").value = normalizeCode(params.get("room"));

$("rulesBtn").onclick = () => $("rules").showModal();
$("createBtn").onclick = () => start("host");
$("joinBtn").onclick = () => start("guest");
$("codeInput").addEventListener("keydown", (e) => e.key === "Enter" && start("guest"));
$("startBtn").onclick = () => session.send({ type: "start" });
$("copyLinkBtn").onclick = copyInvite;

function start(mode) {
  if (typeof window.Peer !== "function") return toast("通信ライブラリを読み込めませんでした。ページを再読み込みしてください");
  const name = $("nameInput").value.trim();
  if (!name) { $("nameInput").focus(); return toast("名前を入れてください"); }
  store.name = name;
  const peerOpts = peerOptionsFromUrl(location.search);
  setBusy(true);
  if (mode === "host") {
    isHost = true;
    const token = makeToken();
    session = new HostSession(window.Peer, peerOpts, {
      name, token,
      onReady: (code) => { setBusy(false); history.replaceState(null, "", "?room=" + code + keepPeerParams()); },
      onState: render,
      onError: (m) => { setBusy(false); toast(m); },
    });
  } else {
    const code = normalizeCode($("codeInput").value);
    if (!code) { setBusy(false); $("codeInput").focus(); return toast("部屋コードを入れてください"); }
    isHost = false;
    session = new GuestSession(window.Peer, peerOpts, {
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
  for (const k of ["peerHost", "peerPort", "peerPath", "peerSecure"]) if (params.get(k)) out.set(k, params.get(k));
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

function cardEl(typeId, { small = false, back = false, selected = false } = {}) {
  const c = el("div", "card" + (small ? " small" : "") + (back ? " back" : "") + (selected ? " selected" : ""));
  if (back) {
    c.append(el("div", "back-mark", "AKIBA"), el("div", "back-sub", "PASS!"));
    return c;
  }
  const t = typeById(typeId);
  c.style.setProperty("--c", t.color);
  c.append(el("div", "mark" + (t.mark.length > 1 ? " wide" : ""), t.mark), el("div", "cname", t.name));
  if (!small) c.append(el("div", "cnote", "AKIBA SCHOOL"));
  return c;
}

function tableChips(table) {
  const wrap = el("div", "table-chips");
  for (const t of CARD_TYPES) {
    const n = table[t.id] || 0;
    if (!n) continue;
    const chip = el("span", "chip" + (n >= LOSE_AT - 1 ? " danger" : ""), `${t.mark}×${n}`);
    chip.title = `${t.name} ${n}枚`;
    chip.style.setProperty("--c", t.color);
    wrap.append(chip);
  }
  if (!wrap.childElementCount) wrap.append(el("span", "muted small", "まだなし"));
  return wrap;
}

function renderOpponents(v) {
  const box = $("opponents");
  const selectable = targetChoices(v);
  box.replaceChildren(...v.players.filter((p) => p.id !== v.me).map((p) => {
    const d = el("div", "opp");
    if (p.id === v.turn && v.phase === "give") d.classList.add("active");
    if (v.offer && v.offer.to === p.id) d.classList.add("receiving");
    if (v.phase === "over" && v.loser === p.id) d.classList.add("lost");
    if (!p.online) d.classList.add("offline");
    const head = el("div", "opp-head");
    head.append(el("span", "opp-name", p.name), el("span", "opp-count", `手札 ${p.handCount}`));
    if (!p.online) head.append(el("span", "tag", "切断中"));
    if (v.offer && v.offer.seen.includes(p.id)) head.append(el("span", "tag seen", "見た"));
    d.append(head, tableChips(p.table));
    if (selectable && selectable.includes(p.id)) {
      d.classList.add("pickable");
      if (draft.to === p.id) d.classList.add("picked");
      d.onclick = () => { draft.to = p.id; render(state); };
    }
    return d;
  }));
}

function renderOffer(v) {
  const area = $("offerArea");
  area.replaceChildren();
  if (!v.offer) {
    if (v.phase === "over") {
      const lost = v.loser === v.me;
      area.append(el("div", "result " + (lost ? "lose" : "win"), lost ? "あなたの負け…" : `${nameOf(v, v.loser)} の負け！`));
      area.append(el("div", "muted", v.loseReason));
    }
    return;
  }
  const o = v.offer;
  const fig = el("div", "offer");
  const flying = el("div", "offer-card");
  flying.append(cardEl(null, { back: true }));
  if (o.card) {
    const peek = el("div", "peek");
    peek.append(el("span", "muted small", "中身"), cardEl(o.card, { small: true }));
    flying.append(peek);
  }
  const txt = el("div", "offer-text");
  txt.append(
    el("div", "", `${nameOf(v, o.from)} → ${nameOf(v, o.to)}`),
    el("div", "claim", `「これは ${typeById(o.claim).name}」`)
  );
  fig.append(flying, txt);
  area.append(fig);
}

function targetChoices(v) {
  if (v.phase === "give" && v.turn === v.me) return v.players.filter((p) => p.id !== v.me).map((p) => p.id);
  if (v.phase === "pass" && v.offer && v.offer.to === v.me)
    return v.players.filter((p) => p.id !== v.me && !v.offer.seen.includes(p.id)).map((p) => p.id);
  return null;
}

function claimPicker() {
  const box = el("div", "claims");
  for (const t of CARD_TYPES) {
    const b = el("button", "claim-btn" + (draft.claim === t.id ? " on" : ""), t.name);
    b.style.setProperty("--c", t.color);
    b.onclick = () => { draft.claim = t.id; render(state); };
    box.append(b);
  }
  return box;
}

function renderPromptAndActions(v) {
  const p = $("prompt");
  const a = $("actions");
  a.replaceChildren();
  if (v.phase === "over") {
    p.textContent = "";
    if (isHost) {
      const again = el("button", "primary", "もう一度あそぶ");
      again.onclick = () => session.send({ type: "start" });
      a.append(again);
    } else {
      a.append(el("p", "muted", "部屋をつくった人が次のゲームを始めるのを待っています"));
    }
    return;
  }

  if (v.phase === "give") {
    if (v.turn !== v.me) { p.textContent = `${nameOf(v, v.turn)} がカードを選んでいます…`; return; }
    p.textContent = "あなたの番。① 手札から1枚 ② 渡す相手 ③ 宣言 を選んでください";
    a.append(stepLine(draft.cardIndex != null, "カード"), stepLine(draft.to != null, "相手（上の名前をタップ）"));
    a.append(claimPicker());
    const go = el("button", "primary", "裏向きで渡す");
    go.disabled = draft.cardIndex == null || draft.to == null || draft.claim == null;
    go.onclick = () => session.send({ type: "give", cardIndex: draft.cardIndex, to: draft.to, claim: draft.claim });
    a.append(go);
    return;
  }

  const o = v.offer;
  if (v.phase === "respond") {
    if (o.to !== v.me) { p.textContent = `${nameOf(v, o.to)} が考えています…`; return; }
    p.textContent = `${nameOf(v, o.from)} はこれを「${typeById(o.claim).name}」だと言っています。どうする？`;
    const yes = el("button", "primary", "ほんと");
    yes.onclick = () => session.send({ type: "judge", call: "true" });
    const no = el("button", "primary alt", "うそ");
    no.onclick = () => session.send({ type: "judge", call: "false" });
    const row = el("div", "row");
    row.append(yes, no);
    a.append(row);
    if (o.canPass) {
      const pk = el("button", "", "こっそり見て回す");
      pk.onclick = () => session.send({ type: "peek" });
      a.append(pk);
    } else {
      a.append(el("p", "muted small", "全員がもう見たので、答えるしかありません"));
    }
    return;
  }

  if (v.phase === "pass") {
    if (o.to !== v.me) { p.textContent = `${nameOf(v, o.to)} がこっそり中身を見ています…`; return; }
    p.textContent = `中身は「${typeById(o.card).name}」。まだ見ていない人に回しましょう`;
    a.append(stepLine(draft.to != null, "相手（上の名前をタップ）"));
    a.append(claimPicker());
    const go = el("button", "primary", "回す");
    go.disabled = draft.to == null || draft.claim == null;
    go.onclick = () => session.send({ type: "pass", to: draft.to, claim: draft.claim });
    a.append(go);
  }
}

function stepLine(done, label) {
  return el("div", "step" + (done ? " done" : ""), (done ? "✓ " : "・") + label);
}

function renderMe(v) {
  const me = v.players.find((x) => x.id === v.me);
  $("meName").textContent = me.name + "（あなた）" + (v.phase === "over" && v.loser === me.id ? " 負け" : "");
  $("meTable").replaceWith(Object.assign(tableChips(me.table), { id: "meTable" }));
  const canPick = v.phase === "give" && v.turn === v.me;
  // 同じ種類をまとめて並べる
  const order = (me.hand || []).map((t, i) => ({ t, i })).sort((x, y) =>
    CARD_TYPES.findIndex((c) => c.id === x.t) - CARD_TYPES.findIndex((c) => c.id === y.t));
  $("hand").replaceChildren(...order.map(({ t, i }) => {
    const c = cardEl(t, { selected: draft.cardIndex === i });
    if (canPick) {
      c.classList.add("pickable");
      c.onclick = () => { draft.cardIndex = i; render(state); };
    }
    return c;
  }));
  if (!order.length) $("hand").append(el("p", "muted", "手札はありません"));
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
    el("div", "reveal-result", (r.correct ? "見破った！ " : "はずれ！ ") + `${nameOf(v, r.taker)} が引き取り`)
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
