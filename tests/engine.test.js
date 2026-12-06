/**
 * tests/engine.test.js — 游戏引擎状态机测试
 * 覆盖：发牌、喊牌（含发牌中喊牌延迟进反牌）、反牌流程、单轮结算、整局模拟。
 */

const { test } = require('node:test');
const assert = require('node:assert');
const { GameEngine, PHASES } = require('../engine/game-engine');
const ai = require('../engine/ai-player');
const { dealAll, runReversePhase, setupRound, playFullGame } = require('./helpers');

test('发牌：84 张分完、每家 21 张、recap 记录手牌', () => {
  const e = new GameEngine();
  e.startRound();
  let cards = 0;
  e.on('deal-card', () => cards++);
  const last = dealAll(e);
  assert.strictEqual(cards, 84);
  assert.strictEqual(e.G.dealIdx, 84);
  for (let i = 0; i < 4; i++) assert.strictEqual(e.G.hands[i].length, 21, `座位 ${i} 应有 21 张`);
  assert.strictEqual(e.phase, PHASES.SHOUT);
  assert.strictEqual(e.recap.myHand.length, 21);
  assert.ok(last.done);
});

test('hasTens：只有手中有 10 的座位返回 true', () => {
  const e = new GameEngine();
  e.startRound();
  e.G.hands[0] = [{ suit: '♥', rank: '10', joker: false, uid: 1 }];
  e.G.hands[1] = [{ suit: '♥', rank: 'A', joker: false, uid: 2 }];
  assert.strictEqual(e.hasTens(0), true);
  assert.strictEqual(e.hasTens(1), false);
});

test('发牌中喊牌：只登记，发牌完成后自动进入反牌阶段（漏洞C）', () => {
  const e = new GameEngine();
  e.startRound();
  const revTurns = [];
  e.on('reverse-turn', ev => revTurns.push(ev));
  // 只发 40 张即中途喊牌
  for (let i = 0; i < 40; i++) e.dealOne();
  assert.ok(e.shout(2, '♣'), '发牌中应可喊牌');
  assert.strictEqual(e.phase, PHASES.DEAL, '发牌未完成前不应进入反牌');
  assert.strictEqual(revTurns.length, 0);
  dealAll(e);
  assert.strictEqual(e.phase, PHASES.REVERSE, '发牌完成后应自动进入反牌');
  assert.deepStrictEqual(revTurns[0], { seat: 3, isShouter: false }, '喊牌者(2)的下家(3)先反');
  assert.strictEqual(e.G.sub, '♣');
});

test('无人喊牌：finishShoutPhase 直接打正主开局', () => {
  const e = new GameEngine();
  e.startRound();
  dealAll(e);
  e.finishShoutPhase();
  assert.strictEqual(e.phase, PHASES.PLAY);
  assert.strictEqual(e.G.sub, null);
  assert.strictEqual(e.currentSeat(), e.G.firstSeat);
});

test('反牌：全放弃 → reverse-done 后正主开局、领出者为喊牌者', () => {
  const e = new GameEngine();
  e.startRound();
  dealAll(e);
  // 让座位 0 喊牌（是否真有 10 由页面层保证）；AI 手牌换成无可反对子
  e.G.hands[1] = [{ suit: '♠', rank: 'A', joker: false, uid: 201 }, { suit: '♦', rank: '7', joker: false, uid: 202 }];
  e.G.hands[2] = [{ suit: '♥', rank: '5', joker: false, uid: 301 }];
  e.G.hands[3] = [{ suit: '♣', rank: '9', joker: false, uid: 401 }];
  e.shout(0, '♥');
  assert.strictEqual(e.phase, PHASES.REVERSE);
  runReversePhase(e);
  assert.strictEqual(e.G.revBest, null, 'AI 无对子可反时全员放弃');
  assert.strictEqual(e.G.mustLeadPair, null);
  e.startPlay();
  assert.strictEqual(e.G.leader, 0, '无人反牌时领出者为喊牌者');
});

test('反牌：AI 反牌后 mustLeadPair 生效、首出必须带出对子', () => {
  const e = new GameEngine();
  e.startRound();
  dealAll(e);
  // 座位0 喊 ♥；座位1 有 ♠10 对可反
  e.G.hands[0] = [
    { suit: '♥', rank: '10', joker: false, uid: 101 },
    { suit: '♥', rank: '10', joker: false, uid: 102 },
    { suit: '♥', rank: '5', joker: false, uid: 103 },
  ];
  e.G.hands[1] = [
    { suit: '♠', rank: '10', joker: false, uid: 201 },
    { suit: '♠', rank: '10', joker: false, uid: 202 },
    { suit: '♠', rank: '7', joker: false, uid: 203 },
  ];
  e.G.hands[2] = [];
  e.G.hands[3] = [];
  e.shout(0, '♥');
  runReversePhase(e);
  assert.strictEqual(e.G.revBest, '♠');
  assert.strictEqual(e.G.revWinner, 1);
  assert.strictEqual(e.G.mustLeadPair, '♠');
  e.startPlay();
  assert.strictEqual(e.currentSeat(), 1, '反牌者领出');
  // 不带对子出应被拒绝
  const r1 = e.play(1, [e.G.hands[1][2]]);
  assert.strictEqual(r1.ok, false);
  assert.match(r1.err, /反牌对子/);
  // 带对子出应通过
  const pair = e.G.hands[1].filter(c => c.rank === '10');
  const r2 = e.play(1, pair);
  assert.strictEqual(r2.ok, true);
});

test('单轮结算：主牌压花色、分值归赢家', () => {
  const e = new GameEngine();
  e.startRound();
  dealAll(e);
  // 直接进入出牌阶段，脚本化一手牌
  const G = e.G;
  G.phase = PHASES.PLAY;
  G.leader = 0;
  G.revWinner = -1;
  G.sub = null;
  const sA = { suit: '♠', rank: 'A', joker: false, uid: 1 };
  const h7 = { suit: '♥', rank: '7', joker: false, uid: 2 };
  const sK = { suit: '♠', rank: 'K', joker: false, uid: 3 };
  const h10 = { suit: '♥', rank: '10', joker: false, uid: 4 };
  G.hands = [[sA], [h7], [sK], [h10]];
  const ended = [];
  e.on('trick-end', ev => ended.push(ev));
  e.beginTrick();

  assert.strictEqual(e.currentSeat(), 0);
  let r = e.play(0, [sA]);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(G.roundCat, '♠');

  r = e.play(1, [h7]);
  assert.strictEqual(r.ok, true, '无同花色可垫非分值牌');

  r = e.play(2, [sK]);
  assert.strictEqual(r.ok, true, 'A > K，♠K 跟牌合法但不压过');

  r = e.play(3, [h10]);
  assert.strictEqual(r.ok, true, '♥10 是主牌，可出且压过花色牌');
  assert.strictEqual(r.trickResolved, true);
  assert.strictEqual(r.winner, 3, '主牌 ♥10 压过所有花色牌');
  assert.strictEqual(r.gained, 20, '♠K 10 分 + ♥10 10 分');
  assert.strictEqual(G.scores[3], 20);
  assert.deepStrictEqual(ended[0], { winner: 3, gained: 20, scores: [0, 0, 0, 20] });
});

test('整局模拟：AI 全程无非法出牌、总分 240、事件与牌谱齐全', () => {
  const e = new GameEngine();
  const events = { play: 0, trick: 0 };
  e.on('play', () => events.play++);
  e.on('trick-end', () => events.trick++);
  const result = [];
  e.on('round-end', r => result.push(r));

  setupRound(e);
  const r = playFullGame(e);

  assert.strictEqual(r.ok, true, `出牌被拒: 座位${r.seat} ${r.err}`);
  assert.ok(r.guard < 1000, '出牌循环应在有限步内结束');
  assert.strictEqual(e.phase, PHASES.END);
  assert.strictEqual(result.length, 1);
  const scores = result[0].scores;
  const trickSum = e.recap.events.filter(ev => ev[0] === 'trick').reduce((a, ev) => a + ev[2], 0);
  assert.strictEqual(scores.reduce((a, b) => a + b, 0), trickSum, '入账总分等于各轮得分之和');
  assert.ok(trickSum <= 240, '总分不超过 240（原版规则：有人先出完即结束，余牌不计分）');
  assert.deepStrictEqual(result[0].deltas, scores.map(s => s - 60));
  // 牌谱事件结构
  const kinds = e.recap.events.map(ev => ev[0]);
  assert.ok(kinds.includes('play') && kinds.includes('trick') && kinds.includes('end'));
  assert.ok(events.play === events.trick * 4, '每轮 4 手出牌');
  // 牌已全部出完
  assert.strictEqual(e.G.hands.reduce((n, h) => n + h.length, 0), 0);
});
