/**
 * tests/ai.test.js — AI 决策层测试
 * 覆盖：喊牌/反牌决策、MC 出牌合法性（随机局面属性测试）、整局模拟。
 */

const { test } = require('node:test');
const assert = require('node:assert');
const ai = require('../engine/ai-player');
const { mcChoosePlay } = require('../engine/mc-simulator');
const { GameEngine, PHASES } = require('../engine/game-engine');
const { sortHand, buildHints, validatePlay } = require('../core');
const { dealAll, setupRound, playFullGame } = require('./helpers');

function mk(suit, rank, uid) { return { suit, rank, joker: false, uid }; }
function mkJoker(type, uid) { return { suit: '🃏', rank: type === 'big' ? '大' : '小', joker: true, jokerType: type, uid }; }

test('pickShout：无 10 不喊；有多个10时喊其余牌张数最多的花色', () => {
  assert.strictEqual(ai.pickShout([mk('♠', 'A', 1)]), null);
  const hand = [
    mk('♥', '10', 1), mk('♠', '10', 2),
    mk('♠', 'A', 3), mk('♠', '7', 4), mk('♠', 'K', 5),
    mk('♦', '5', 6),
  ];
  assert.strictEqual(ai.pickShout(hand), '♠');
});

test('pickReverse：王对优先、10 对按等级、不反低等级', () => {
  const big = [mkJoker('big', 1), mkJoker('big', 2)];
  assert.strictEqual(ai.pickReverse(big, null), 'bigjoker');
  assert.strictEqual(ai.pickReverse([mk('♠', '10', 1), mk('♠', '10', 2)], null), '♠');
  assert.strictEqual(ai.pickReverse([mk('♥', '10', 1), mk('♥', '10', 2)], '♠'), null, '♥10对反不过♠10对');
  assert.strictEqual(ai.pickReverse([mk('♠', 'A', 1)], null), null);
});

test('choosePlay 领出：必须带出反牌对子', () => {
  const pair = [mk('♥', '10', 1), mk('♥', '10', 2)];
  const hand = [pair[0], pair[1], mk('♠', '7', 3)];
  const G = { sub: '♥', mustLeadPair: '♥', hands: [hand, [], [], []], roundType: null, roundCat: null };
  const play = ai.choosePlay(hand, G, true, 0);
  assert.deepStrictEqual(play.map(c => c.uid).sort(), [1, 2]);
});

test('mcChoosePlay 无候选时返回 null（由 choosePlay 贪心兜底）', () => {
  const G = {
    sub: null, mustLeadPair: null, hands: [[], [], [], []],
    roundType: null, roundCat: null, subPlays: {}, leader: 0,
    roundBestRank: -1, roundBestCatScore: -1,
  };
  assert.strictEqual(mcChoosePlay([], G, true, 0), null);
});

test('MC 跟牌候选：对子多于要求且凑不出连队时，提供任选对子散出（用户场景）', () => {
  const { followCandidates } = require('../engine/mc-simulator');
  // 副主♠，跟 main 2连队；手牌 ♠7对+大王对+♦10对（权值 2/14/11，无连续对）
  const hand = [mk('♠', '7', 1), mk('♠', '7', 2), mkJoker('big', 3), mkJoker('big', 4), mk('♦', '10', 5), mk('♦', '10', 6)];
  const G = {
    sub: '♠',
    roundCat: 'main', roundType: { type: 'pair', len: 2 },
    roundBestRank: 8, roundBestCatScore: 2,
    hands: [hand, [], [], []],
  };
  const cands = followCandidates(hand, G);
  assert.ok(cands.length >= 3, '候选应包含任选两对的散出组合，实际 ' + cands.length);
  for (const c of cands) assert.strictEqual(validatePlay(c, G, 0, false), null);
});

test('随机局面 ×30：AI 跟牌结果全部通过引擎校验（含反分值填分规则）', () => {
  for (let iter = 0; iter < 30; iter++) {
    const e = new GameEngine();
    e.startRound();
    dealAll(e);
    // 随机副主（一半概率正主）
    const subs = ['♠', '♥', '♣', '♦'];
    const sub = Math.random() < 0.5 ? subs[Math.floor(Math.random() * 4)] : null;
    const G = e.G;
    G.sub = sub;
    for (let i = 0; i < 4; i++) G.hands[i] = sortHand(G.hands[i], sub);
    G.phase = PHASES.PLAY;
    G.leader = 0;
    G.revWinner = -1;
    G.mustLeadPair = null;
    e.beginTrick();

    // 领出：随机取一条合法提示
    const leadHints = buildHints(G.hands[0], G, true);
    const lead = leadHints[Math.floor(Math.random() * leadHints.length)];
    assert.strictEqual(e.play(0, lead).ok, true, `iter${iter} 领出被拒`);

    // 后续三家 choosePlay 必须全部合法
    for (let s = 1; s < 4; s++) {
      const seat = e.currentSeat();
      const play = ai.choosePlay(G.hands[seat], G, false, seat);
      const err = validatePlay(play, G, seat, false);
      assert.strictEqual(err, null, `iter${iter} 座位${seat} 非法出牌: ${err}`);
      assert.strictEqual(e.play(seat, play).ok, true, `iter${iter} 座位${seat} 出牌被拒`);
    }
  }
});

test('整局 ×3：总分不超 240、入账与各轮得分一致、AI 全程无非法出牌', () => {
  for (let g = 0; g < 3; g++) {
    const e = new GameEngine();
    setupRound(e);
    const r = playFullGame(e);
    assert.strictEqual(r.ok, true, `第${g}局 出牌被拒: 座位${r.seat} ${r.err}`);
    assert.strictEqual(e.phase, PHASES.END, `第${g}局 应正常结束`);
    const sum = e.G.scores.reduce((a, b) => a + b, 0);
    const trickSum = e.recap.events.filter(ev => ev[0] === 'trick').reduce((a, ev) => a + ev[2], 0);
    assert.strictEqual(sum, trickSum, `第${g}局 入账总分应等于各轮得分之和`);
    assert.ok(trickSum <= 240 && trickSum > 0, `第${g}局 总分异常: ${trickSum}`);
  }
});
