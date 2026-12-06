/**
 * tests/helpers.js — 测试共享工具
 * 引擎驱动的标准开局流程与整局模拟（AI 扮演全部四个座位）。
 */

const ai = require('../engine/ai-player');
const { PHASES } = require('../engine/game-engine');

/** 发完一整副牌，返回最后一次 dealOne 的结果 */
function dealAll(e) {
  let res;
  do { res = e.dealOne(); } while (!res.done);
  return res;
}

/** 反牌阶段：AI 按座位顺序反/放弃；有人反过则喊牌者最后再有一次机会 */
function runReversePhase(e) {
  const G = e.G;
  for (let i = 1; i <= 3; i++) {
    const seat = (G.shouter + i) % 4;
    const key = ai.pickReverse(G.hands[seat], G.revBest);
    if (key) e.reverse(seat, key);
    else e.reversePass(seat);
  }
  if (G.revBest !== null) {
    const key = ai.pickReverse(G.hands[G.shouter], G.revBest);
    if (key) e.reverse(G.shouter, key);
    else e.reversePass(G.shouter);
  }
}

/**
 * 标准开局：发牌（AI 拿 10 即喊）→ 喊牌/反牌 → 进入出牌阶段。
 * 与页面层行为一致；人类座位不自动喊牌、不反牌。
 */
function setupRound(e) {
  e.startRound();
  let r;
  do {
    r = e.dealOne();
    if (!r.done && r.seat >= 1 && e.G.shouter < 0 && e.hasTens(r.seat)) {
      const suit = ai.pickShout(e.G.hands[r.seat]);
      if (suit) e.shout(r.seat, suit);
    }
  } while (!r.done);
  if (e.phase === PHASES.SHOUT) e.finishShoutPhase();
  else if (e.phase === PHASES.REVERSE) runReversePhase(e);
  if (e.phase !== PHASES.PLAY) e.startPlay();
}

/**
 * 用 AI 出牌把一局打完（四家都是 choosePlay）。
 * @returns { ok, err?, seat?, tricks }
 */
function playFullGame(e) {
  let guard = 0;
  let tricks = 0;
  while (e.phase === PHASES.PLAY && guard++ < 1000) {
    const seat = e.currentSeat();
    if (seat < 0) { e.nextTrick(); continue; }
    const G = e.G;
    const play = ai.choosePlay(G.hands[seat], G, G.turnIdx === 0, seat);
    const pr = e.play(seat, play);
    if (!pr.ok) return { ok: false, err: pr.err, seat };
    if (pr.trickResolved) { tricks++; e.nextTrick(); }
  }
  return { ok: true, tricks, guard };
}

module.exports = { dealAll, runReversePhase, setupRound, playFullGame };
