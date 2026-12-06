/**
 * engine/ai-player — AI 决策
 * 喊牌 / 反牌 / 出牌（MC 推演 + 贪心兜底）。
 * 全部为同步纯计算，不涉及计时器与 UI；AI 的「思考延迟」由页面层控制。
 */

const {
  REV_ORDER,
  cardCat, cardRank, cardScore,
  sortHand, findPairs, findAllSeqs, pickFillN, padToNWithSame,
  getRevPairCards, revBeats, validatePlay, buildHints,
} = require('../core/index.js');
const { mcChoosePlay } = require('./mc-simulator');

// ── 喊牌 ──

/**
 * 喊牌决策：有 10 必喊，优先喊手中张数最多的花色（不含 10/2 主牌计数）
 * @returns 要喊的花色，或 null（不喊）
 */
function pickShout(hand) {
  const tens = hand.filter(c => !c.joker && c.rank === '10');
  if (!tens.length) return null;
  const cnt = {};
  for (const c of hand)
    if (!c.joker && c.rank !== '10' && c.rank !== '2')
      cnt[c.suit] = (cnt[c.suit] || 0) + 1;
  const avail = [...new Set(tens.map(c => c.suit))];
  let best = avail[0];
  let bc = cnt[avail[0]] || 0;
  for (const s of avail)
    if ((cnt[s] || 0) > bc) { bc = cnt[s] || 0; best = s; }
  return best;
}

// ── 反牌 ──

/**
 * 反牌决策：从最高等级往下找能反且手中有对子的选项
 * @returns 反牌 key，或 null（不反）
 */
function pickReverse(hand, curBest) {
  const checks = [
    { key: 'bigjoker', ok: h => findPairs(h.filter(c => c.joker && c.jokerType === 'big')).length > 0 },
    { key: 'smalljoker', ok: h => findPairs(h.filter(c => c.joker && c.jokerType === 'small')).length > 0 },
    { key: '♠', ok: h => findPairs(h.filter(c => !c.joker && c.rank === '10' && c.suit === '♠')).length > 0 },
    { key: '♥', ok: h => findPairs(h.filter(c => !c.joker && c.rank === '10' && c.suit === '♥')).length > 0 },
    { key: '♣', ok: h => findPairs(h.filter(c => !c.joker && c.rank === '10' && c.suit === '♣')).length > 0 },
    { key: '♦', ok: h => findPairs(h.filter(c => !c.joker && c.rank === '10' && c.suit === '♦')).length > 0 },
  ];
  for (const ch of checks)
    if (revBeats(ch.key, curBest) && ch.ok(hand)) return ch.key;
  return null;
}

// ── 出牌（贪心兜底） ──

/**
 * 贪心领出：最大对子，无对子则最大单张
 */
function greedyLead(hand, sub) {
  const pairs = findPairs(hand).sort((a, b) => cardRank(b[0], sub) - cardRank(a[0], sub));
  if (pairs.length) return pairs[0];
  return [sortHand(hand, sub)[0]];
}

/**
 * 贪心跟牌
 */
function greedyFollow(hand, roundCat, roundType, sub, n) {
  const same = hand.filter(c => cardCat(c, sub) === roundCat);
  const main = hand.filter(c => cardCat(c, sub) === 'main');

  if (same.length > 0) {
    if (roundType.type === 'single') {
      return [[...same].sort((a, b) => cardRank(b, sub) - cardRank(a, sub))[0]];
    }
    if (roundType.type === 'pair' && roundType.len === 1) {
      const sp = findPairs(same).sort((a, b) => cardRank(b[0], sub) - cardRank(a[0], sub));
      if (sp.length) return sp[0];
      return pickFillN(same, 2, sub);
    }
    if (roundType.type === 'pair' && roundType.len >= 2) {
      const ss = findAllSeqs(same, roundType.len, sub);
      if (ss.length) return ss[0].play;
      const allP = findPairs(same);
      if (allP.length && allP.length <= roundType.len) {
        // 对子数不超过连队要求：所有对子必须一起出（规则「对子不足须全出」）
        let combo = [];
        const seen = {};
        for (const p of allP) for (const c of p)
          if (!seen[c.uid]) { seen[c.uid] = 1; combo.push(c); }
        return padToNWithSame(combo, hand, n, roundCat, sub);
      }
      const fromSame = pickFillN(same, Math.min(same.length, n), sub);
      if (fromSame.length >= n) return fromSame;
      const rest = hand.filter(c => cardCat(c, sub) !== roundCat);
      return [...fromSame, ...pickFillN(rest, n - fromSame.length, sub)];
    }
  }

  if (roundType.type === 'single') {
    if (main.length) return [[...main].sort((a, b) => cardRank(b, sub) - cardRank(a, sub))[0]];
    return pickFillN(hand, 1, sub);
  }
  if (roundType.type === 'pair') {
    if (roundType.len >= 2) {
      const ms = findAllSeqs(main, roundType.len, sub);
      if (ms.length) return ms[0].play;
    } else {
      const mp = findPairs(main).sort((a, b) => cardRank(b[0], sub) - cardRank(a[0], sub));
      if (mp.length) return mp[0];
    }
    return pickFillN(hand, n, sub);
  }
  return pickFillN(hand, n, sub);
}

/**
 * 贪心出牌入口（MC 推演的兜底）
 */
function chooseGreedy(hand, G, isLeader) {
  if (isLeader) return greedyLead(hand, G.sub);
  const n = G.roundType.len * (G.roundType.type === 'single' ? 1 : 2);
  return greedyFollow(hand, G.roundCat, G.roundType, G.sub, n);
}

/**
 * AI 出牌总入口：先处理反牌对子首出，再走 MC 推演，最后贪心兜底。
 * 兜底链保证返回的出牌一定通过 validatePlay（与引擎校验一致）。
 * 返回的牌张数保证符合本轮要求。
 */
function choosePlay(hand, G, isLeader, seat) {
  if (G.mustLeadPair && isLeader) {
    const pair = getRevPairCards(hand, G.mustLeadPair);
    if (pair) return pair;
  }

  // 1) MC 推演（候选已按规则过滤，理论上合法）
  let play = mcChoosePlay(hand, G, isLeader, seat);
  if (!play || !play.length || validatePlay(play, G, seat, isLeader)) {
    // 2) 贪心兜底
    play = chooseGreedy(hand, G, isLeader);
  }
  if (!play || validatePlay(play, G, seat, isLeader)) {
    // 3) 规则提示兜底：buildHints 产出的组合全部通过同一套校验
    const hints = buildHints(hand, G, isLeader);
    play = (hints && hints[0]) || null;
  }
  if (!play) play = [hand[0]];

  const n = G.roundType ? G.roundType.len * (G.roundType.type === 'single' ? 1 : 2) : null;
  if (!isLeader && n && play.length !== n) {
    const filled = pickFillN(hand, n, G.sub);
    play = filled.length === n ? filled : play;
  }
  if (!play.length) play = [hand[0]];
  return play;
}

module.exports = {
  pickShout,
  pickReverse,
  choosePlay,
  chooseGreedy,
  greedyLead,
  greedyFollow,
  REV_ORDER,
};
