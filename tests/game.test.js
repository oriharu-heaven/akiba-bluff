import test from "node:test";
import assert from "node:assert/strict";
import { createGame, addPlayer, startGame, give, judge, peek, pass, viewFor, canPass } from "../js/game.js";
import { CARD_TYPES, COPIES_PER_TYPE, LOSE_AT, TYPES_PER_GAME } from "../js/cards.js";

function seeded(seed = 1) {
  return () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
}
function setup(n = 3) {
  const g = createGame();
  for (let i = 0; i < n; i++) addPlayer(g, "p" + i, "P" + i);
  startGame(g, seeded(7));
  return g;
}
const others = (g, id) => g.players.filter((p) => p.id !== id).map((p) => p.id);

test("配札: 全員同じ枚数、合計はデッキ以下", () => {
  for (const n of [2, 3, 4, 5, 6]) {
    const g = setup(n);
    const sizes = g.players.map((p) => p.hand.length);
    assert.ok(sizes.every((s) => s === sizes[0]));
    assert.equal(sizes[0], Math.floor((TYPES_PER_GAME * COPIES_PER_TYPE) / n));
    assert.equal(g.phase, "give");
  }
});

test("1人では始められない / 7人目は入れない", () => {
  const g = createGame();
  addPlayer(g, "a", "A");
  assert.throws(() => startGame(g), /2人以上/);
  for (let i = 0; i < 5; i++) addPlayer(g, "x" + i, "X");
  assert.throws(() => addPlayer(g, "z", "Z"), /6人まで/);
});

test("本当の宣言に「うそ」と答えると受け手が引き取る", () => {
  const g = setup(3);
  const giver = g.turn;
  const to = others(g, giver)[0];
  const card = g.players.find((p) => p.id === giver).hand[0];
  give(g, giver, { cardIndex: 0, to, claim: card });
  judge(g, to, { call: "false" });
  assert.equal(g.players.find((p) => p.id === to).table[card], 1);
  assert.equal(g.turn, to);
});

test("うその宣言を見破ると渡した人が引き取る", () => {
  const g = setup(3);
  const giver = g.turn;
  const to = others(g, giver)[0];
  const card = g.players.find((p) => p.id === giver).hand[0];
  const lie = g.types.find((t) => t !== card);
  give(g, giver, { cardIndex: 0, to, claim: lie });
  judge(g, to, { call: "false" });
  assert.equal(g.players.find((p) => p.id === giver).table[card], 1);
  assert.equal(g.turn, giver);
});

test("見て回す: 見た人には中身が見え、見ていない人には見えない。全員見たら回せない", () => {
  const g = setup(3);
  const giver = g.turn;
  const [b, c] = others(g, giver);
  const [t0, t1] = g.types;
  give(g, giver, { cardIndex: 0, to: b, claim: t0 });
  assert.equal(viewFor(g, b).offer.card, null);
  assert.ok(viewFor(g, giver).offer.card);
  peek(g, b);
  assert.ok(viewFor(g, b).offer.card);
  assert.equal(viewFor(g, c).offer.card, null);
  assert.throws(() => pass(g, b, { to: giver, claim: t0 }), /もうこのカード/);
  pass(g, b, { to: c, claim: t1 });
  assert.equal(canPass(g), false);
  assert.throws(() => peek(g, c), /答えるしかありません/);
  judge(g, c, { call: "true" });
  assert.equal(g.phase === "give" || g.phase === "over", true);
});

test("他人の手札は見えない", () => {
  const g = setup(3);
  const v = viewFor(g, "p0");
  assert.ok(Array.isArray(v.players.find((p) => p.id === "p0").hand));
  assert.equal(v.players.find((p) => p.id === "p1").hand, null);
});

test("手番でない人や受け手でない人の操作ははじかれる", () => {
  const g = setup(3);
  const giver = g.turn;
  const [b, c] = others(g, giver);
  const t0 = g.types[0];
  assert.throws(() => give(g, b, { cardIndex: 0, to: c, claim: t0 }), /あなたの番ではありません/);
  give(g, giver, { cardIndex: 0, to: b, claim: t0 });
  assert.throws(() => judge(g, c, { call: "true" }), /受け取った人/);
});

test(`同じ種類が${LOSE_AT}枚で負け`, () => {
  const g = setup(2);
  const giver = g.turn;
  const to = others(g, giver)[0];
  const t = g.players.find((p) => p.id === to);
  const k = g.types[0];
  t.table = { [k]: LOSE_AT - 1 };
  const gp = g.players.find((p) => p.id === giver);
  gp.hand[0] = k;
  give(g, giver, { cardIndex: 0, to, claim: k });
  judge(g, to, { call: "false" });
  assert.equal(g.phase, "over");
  assert.equal(g.loser, to);
});

test("ランダムに最後まで遊んでも必ず決着する", () => {
  for (let s = 1; s <= 200; s++) {
    const rand = seeded(s);
    const g = createGame();
    const n = 2 + (s % 5);
    for (let i = 0; i < n; i++) addPlayer(g, "p" + i, "P" + i);
    startGame(g, rand);
    let steps = 0;
    while (g.phase !== "over") {
      assert.ok(++steps < 5000, "終わらない");
      if (g.phase === "give") {
        const me = g.players.find((p) => p.id === g.turn);
        const tos = others(g, me.id);
        give(g, me.id, {
          cardIndex: Math.floor(rand() * me.hand.length),
          to: tos[Math.floor(rand() * tos.length)],
          claim: g.types[Math.floor(rand() * g.types.length)],
        });
      } else if (g.phase === "respond") {
        if (canPass(g) && rand() < 0.4) peek(g, g.offer.to);
        else judge(g, g.offer.to, { call: rand() < 0.5 ? "true" : "false" });
      } else if (g.phase === "pass") {
        const tos = g.players.filter((p) => p.id !== g.offer.to && !g.offer.seen.includes(p.id)).map((p) => p.id);
        pass(g, g.offer.to, { to: tos[0], claim: g.types[Math.floor(rand() * g.types.length)] });
      }
    }
    const total = g.players.reduce((a, p) => a + p.hand.length + Object.values(p.table).reduce((x, y) => x + y, 0), 0);
    assert.equal(total, Math.floor((TYPES_PER_GAME * COPIES_PER_TYPE) / n) * n, "カードが増減していない");
  }
});

test(`毎回${TYPES_PER_GAME}種類だけ使い、ほかの種類は宣言できない`, () => {
  const g = setup(3);
  assert.equal(g.types.length, TYPES_PER_GAME);
  assert.ok(g.players.every((p) => p.hand.every((c) => g.types.includes(c))));
  assert.deepEqual(viewFor(g, "p0").types, g.types);
  const unused = CARD_TYPES.find((t) => !g.types.includes(t.id)).id;
  const giver = g.turn;
  assert.throws(() => give(g, giver, { cardIndex: 0, to: others(g, giver)[0], claim: unused }), /宣言する種類/);
});
