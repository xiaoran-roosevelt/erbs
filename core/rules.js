/**
 * core/rules — 出牌合法性校验、比较与提示
 * 纯函数，不改动入参。validatePlay 通过 seat 参数指定玩家（人类与 AI 通用）。
 */

const { cardScore, cardCat, cardRank, REV_ORDER } = require('./card');
const { findPairs, findAllSeqs, getPlayType, totalScore, pickFillN, padToNWithSame, chooseK, dedupPlays } = require('./hand');

/**
 * 反牌等级比较：key 是否高于 cur
 */
function revBeats(k, cur) {
  return REV_ORDER.indexOf(k) > (cur ? REV_ORDER.indexOf(cur) : -1);
}

/**
 * 反牌对应的对子（从手牌中找出）
 */
function getRevPairCards(hand, key) {
  if (key === 'bigjoker') return findPairs(hand.filter(c => c.joker && c.jokerType === 'big'))[0] || null;
  if (key === 'smalljoker') return findPairs(hand.filter(c => c.joker && c.jokerType === 'small'))[0] || null;
  return findPairs(hand.filter(c => !c.joker && c.rank === '10' && c.suit === key))[0] || null;
}

/**
 * 手牌中是否存在能压过当前最大的合法出法（单张/对子/连队）。
 * 「有分值必压」规则的防死锁判断：只有存在能压出法时才强制压。
 */
function canBeatExists(hand, G, rt) {
  const sub = G.sub;
  const catScoreOf = cat => (cat === 'main' ? 2 : cat === G.roundCat ? 1 : 0);
  const canBeatCard = c => {
    const cs = catScoreOf(cardCat(c, sub));
    return cs > G.roundBestCatScore || (cs === G.roundBestCatScore && cardRank(c, sub) > G.roundBestRank);
  };
  const same = hand.filter(c => cardCat(c, sub) === G.roundCat);
  const pool = same.length ? same : hand;
  if (rt.type === 'single') return pool.some(canBeatCard);
  if (rt.len === 1) return findPairs(pool).some(p => canBeatCard(p[0]));
  return findAllSeqs(pool, rt.len, sub).some(s => canBeatCard(s.play[0]));
}

/**
 * 两手牌比较（必须同为合法牌型）：
 * 返回 >0 表示 A 赢，<0 表示 B 赢，0 平（先出者胜由 orderIdx 决定）。
 */
function comparePlay(cardsA, idxA, cardsB, idxB, roundCat, roundType, sub) {
  const ta = getPlayType(cardsA, sub);
  const tb = getPlayType(cardsB, sub);
  const rt = roundType;

  const aMatch = ta.type !== 'fill' && ta.type === rt.type && ta.len === rt.len;
  const bMatch = tb.type !== 'fill' && tb.type === rt.type && tb.len === rt.len;
  if (aMatch && !bMatch) return 1;
  if (!aMatch && bMatch) return -1;
  if (!aMatch && !bMatch) return idxB - idxA;

  const cScore = cat => (cat === 'main' ? 2 : cat === roundCat ? 1 : 0);
  const ca = cScore(ta.cat);
  const cb = cScore(tb.cat);
  if (ca !== cb) return ca - cb;

  if (ta.rank !== tb.rank) return ta.rank - tb.rank;

  return idxB - idxA;
}

/**
 * 出牌合法性校验。
 * @param cards  要出的牌
 * @param G      游戏状态（需含 sub/roundCat/roundType/roundBestRank/roundBestCatScore/mustLeadPair/hands）
 * @param seat   出牌座位（0=人类）
 * @param isLeader 该座位是否本轮领出
 * @returns null 表示合法，否则返回错误文案
 */
function validatePlay(cards, G, seat, isLeader) {
  if (!cards || !cards.length) return '请先选牌';
  const t = getPlayType(cards, G.sub);
  if (!t) return '无效牌型';

  if (isLeader) {
    if (G.mustLeadPair) {
      const pair = getRevPairCards(G.hands[seat], G.mustLeadPair);
      if (pair && !pair.every(c => cards.find(x => x.uid === c.uid)))
        return '首出必须包含反牌对子';
    }
    return null;
  }

  const n = G.roundType.len * (G.roundType.type === 'single' ? 1 : 2);
  const hand = G.hands[seat];

  if (hand.length < n) {
    // 手牌不足本轮要求张数：必须全出（不再要求补足，避免无解死锁）
    if (cards.length !== hand.length) return `手牌不足${n}张，需全出`;
    return null;
  }

  if (cards.length !== n) return `必须出${n}张`;

  const rt = G.roundType;

  // 本轮已有分值牌：能压必须压（用户规则：单张/对子/连队统一适用，
  // 垫牌/散出同样不能绕过——放在垫牌分支之前）
  const trickHasScore = Object.keys(G.subPlays || {}).some(k => totalScore(G.subPlays[k].cards) > 0);
  if (trickHasScore) {
    const myCS = (t.cat === 'main' ? 2 : t.cat === G.roundCat ? 1 : 0);
    const beatsBest = t.type === rt.type && t.len === rt.len &&
      (myCS > G.roundBestCatScore || (myCS === G.roundBestCatScore && t.rank > G.roundBestRank));
    if (!beatsBest && canBeatExists(hand, G, rt))
      return '本轮已有分值，能压必须压';
  }

  const sameCountInHand = hand.filter(c => cardCat(c, G.sub) === G.roundCat).length;
  const mySame = cards.filter(c => cardCat(c, G.sub) === G.roundCat).length;
  const allSameSuit = mySame === cards.length;

  if (!allSameSuit) {
    const remainingHand = hand.filter(c => !cards.find(x => x.uid === c.uid));
    const remainingSame = remainingHand.filter(c => cardCat(c, G.sub) === G.roundCat).length;
    if (remainingSame > 0) {
      if (sameCountInHand >= n) return '有同花色牌，必须出同花色牌';
      // 同花色不足 n 张：允许用其他花色补齐，但必须出完全部同花色
      if (mySame !== sameCountInHand) return '同花色不足，需出完全部同花色牌';
    }

    // 垫牌 = 不构成领出牌型的所有牌：无同花色的副牌，以及散出（fill）中非同花色的主牌。
    // 同花色牌（含主牌）是被迫跟出，永远不是垫牌；成型出法中的主牌是「出主」。
    // 防死锁：只有当手中有足量可替换的非分值垫牌时才禁止出分值垫牌
    // （对子跟牌时，单张非分值牌不能构成替代，须按「分值垫牌数 ≤ 可用非分值牌数」判断）
    const isFill = c => {
      const cat = cardCat(c, G.sub);
      if (cat === G.roundCat) return false;
      if (cat === 'main') return t.type === 'fill';
      return true;
    };
    const notSuit = hand.filter(isFill);
    const nsFillInHand = notSuit.filter(c => cardScore(c) === 0);
    const fillCards = cards.filter(isFill);
    const scoreFill = fillCards.filter(c => cardScore(c) > 0);
    const nsAvailable = nsFillInHand.filter(c => !cards.find(x => x.uid === c.uid));
    if (scoreFill.length > 0 && nsAvailable.length >= scoreFill.length)
      return '有非分值牌，填牌不能出分值牌';
    // 被迫垫分必须垫最小（用户规则）：垫的分值牌若手中有分更小的垫牌，拒
    if (scoreFill.length > 0) {
      const maxScore = scoreFill.reduce((m, c) => Math.max(m, cardScore(c)), 0);
      const better = notSuit.some(c => !cards.find(x => x.uid === c.uid) && cardScore(c) > 0 && cardScore(c) < maxScore);
      if (better) return '垫分必须垫分值最小的牌';
    }
    return null;
  }

  if (rt.type === 'pair') {
    const sameSuitInHand = hand.filter(c => cardCat(c, G.sub) === G.roundCat);
    const allPairsInHand = findPairs(sameSuitInHand);

    if (allPairsInHand.length > rt.len) {
      // 对子多于要求：能凑出连队时必须按连队出；凑不出连队时允许任选散出（防死锁）
      const seqsHere = findAllSeqs(sameSuitInHand, rt.len, G.sub);
      if (seqsHere.length > 0) {
        if (t.type !== 'pair' || t.len !== rt.len)
          return `有${allPairsInHand.length}对同花色牌，必须出其中${rt.len}对`;
      }
    } else if (allPairsInHand.length > 0) {
      const missingPair = allPairsInHand.some(p => !p.every(c => cards.find(x => x.uid === c.uid)));
      if (missingPair) return '同花色对子不足，需将所有同花色对子全部出完';
      // 对子全出后允许散出；散出部分继续受下方反分值垫牌约束
    }
    // 手牌无同花色对子：允许散出；散出部分同样受下方反分值垫牌约束
  }

  // 跟同花色（含主牌）：压不过当前最大时，若存在更优出法，不能主动出分值牌。
  // 更优出法两种：非分值替代（原规则）与「能压过的牌」（用户场景：♣K+♣5 跟 ♣9，
  // 出 ♣5 送分且 ♣K 明明能压）。替代必须满足本轮牌型要求，否则会制造死锁：
  //   单张 → 手中有非分值同花色单张 / 能压过的单张；
  //   成型对子/连队 → 存在非分值对子/连队 / 能压过的对子/连队；
  //   散出/全出 → 自由散出部分（被迫带出的对子不算）可用未出的非分值牌替换。
  const sameSuitCards = hand.filter(c => cardCat(c, G.sub) === G.roundCat);
  let altNs = false;
  if (rt.type === 'single') {
    altNs = sameSuitCards.some(c => cardScore(c) === 0);
  } else if (rt.type === 'pair') {
    const handPairs = findPairs(sameSuitCards);
    if (handPairs.length > rt.len) {
      const altPlays = rt.len === 1 ? handPairs : findAllSeqs(sameSuitCards, rt.len, G.sub).map(s => s.play);
      if (altPlays.length) {
        altNs = altPlays.some(p => p.every(c => cardScore(c) === 0));
      } else {
        // 凑不出连队只能散出：任何张数相同的子集都合法，按「未出非分值牌 ≥ 所出分值牌」判断可替换性
        const scorePlayed = cards.filter(c => cardScore(c) > 0).length;
        const nsAvailable = sameSuitCards.filter(c => cardScore(c) === 0 && !cards.find(x => x.uid === c.uid)).length;
        altNs = scorePlayed > 0 && nsAvailable >= scorePlayed;
      }
    } else {
      const forced = {};
      for (const p of handPairs) for (const c of p) forced[c.uid] = 1;
      const scoreLoose = cards.filter(c => cardScore(c) > 0 && !forced[c.uid]).length;
      const nsAvailable = sameSuitCards.filter(c => cardScore(c) === 0 && !cards.find(x => x.uid === c.uid)).length;
      altNs = scoreLoose > 0 && nsAvailable >= scoreLoose;
    }
  }
  // 存在能压过的出法（canBeatExists 已保证该出法合法可出，不会制造死锁）
  const altBeat = canBeatExists(hand, G, rt);
  const myCS = (t.cat === 'main' ? 2 : t.cat === G.roundCat ? 1 : 0);
  const beatsBest = t.type === rt.type && t.len === rt.len &&
    (myCS > G.roundBestCatScore || (myCS === G.roundBestCatScore && t.rank > G.roundBestRank));
  if ((altNs || altBeat) && cards.some(c => cardScore(c) > 0) && !beatsBest) {
    return altNs ? '有非分值同花色牌，不能主动填分' : '有能压过的牌，不能主动垫分';
  }

  // 被迫垫分必须垫最小（用户规则）：压不过（!beatsBest）且无更优出法时，出的自由
  // 分值牌若可换成分值更小的同类合法出法，拒。替代按出法形状判定，避免误拒
  // （如拆对子/拆连队替换非法）：
  //   单张 → 分更小的同类单张；成型对子（len1）→ 分更小的同类对子；
  //   散出（fill）→ 分更小的同类单张（被迫全出的对子除外）；连队（len≥2）不检查。
  const usedUid = uid => cards.some(c => c.uid === uid);
  const freeScoreCards = cards.filter(c => cardScore(c) > 0);
  if (!beatsBest && freeScoreCards.length) {
    const maxScore = freeScoreCards.reduce((m, c) => Math.max(m, cardScore(c)), 0);
    let better = false;
    if (rt.type === 'single') {
      better = sameSuitCards.some(c => !usedUid(c.uid) && cardScore(c) > 0 && cardScore(c) < maxScore);
    } else if (t.type === 'pair' && rt.len === 1) {
      better = findPairs(sameSuitCards).some(p =>
        p.every(c => !usedUid(c.uid)) && cardScore(p[0]) > 0 && cardScore(p[0]) < maxScore);
    } else if (t.type === 'fill') {
      const hp = findPairs(sameSuitCards);
      const forced = {};
      if (hp.length > 0 && hp.length <= rt.len)
        for (const p of hp) for (const c of p) forced[c.uid] = 1;
      const freeMax = freeScoreCards.filter(c => !forced[c.uid])
        .reduce((m, c) => Math.max(m, cardScore(c)), 0);
      better = freeMax > 0 && sameSuitCards.some(c => !usedUid(c.uid) && cardScore(c) > 0 && cardScore(c) < freeMax);
    }
    if (better) return '垫分必须垫分值最小的牌';
  }

  return null;
}

/**
 * 提示构建：返回人类当前所有合法（且尽量合理）的出牌组合。
 * @param hand     人类手牌
 * @param G        游戏状态（人类座位 0）
 * @param isLeader 人类是否本轮领出
 */
function buildHints(hand, G, isLeader) {
  const r = [];
  if (isLeader || !G.roundType) {
    for (const c of hand) r.push([c]);
    for (const p of findPairs(hand)) r.push(p);
    for (let len = 2; len <= 10; len++)
      for (const s of findAllSeqs(hand, len, G.sub)) r.push(s.play);
    // 首出必须包含反牌对子
    if (isLeader && G.mustLeadPair) {
      const pair = getRevPairCards(hand, G.mustLeadPair);
      if (pair) return dedupPlays(r.filter(h => pair.every(c => h.indexOf(c) >= 0)));
    }
    return dedupPlays(r);
  }

  const n = G.roundType.len * (G.roundType.type === 'single' ? 1 : 2);
  if (hand.length < n) return [hand.slice()];
  const same = hand.filter(c => cardCat(c, G.sub) === G.roundCat);
  if (G.roundType.type === 'single') {
    for (const c of same.length ? same : hand) r.push([c]);
  } else if (G.roundType.type === 'pair') {
    const pool = same.length ? same : hand;
    if (G.roundType.len === 1) {
      for (const p of findPairs(pool)) r.push(p);
      // 全非分值散出（对子跟牌时允许出两张非对子垫牌）
      const nsPool = pool.filter(c => cardScore(c) === 0);
      if (nsPool.length >= n) r.push(pickFillN(nsPool, n, G.sub));
    } else {
      for (const s of findAllSeqs(pool, G.roundType.len, G.sub)) r.push(s.play);
      // 散出：同花色对子数不超过连队要求时，出全部对子 + 同花色优先补齐
      const allP = findPairs(pool);
      if (allP.length && allP.length <= G.roundType.len) {
        let combo = [];
        const seenU = {};
        for (const p of allP) for (const cc of p)
          if (!seenU[cc.uid]) { seenU[cc.uid] = 1; combo.push(cc); }
        combo = padToNWithSame(combo, hand, n, G.roundCat, G.sub);
        if (combo.length === n) r.push(combo);
      } else if (allP.length > G.roundType.len) {
        // 对子多于要求：任选 len 对的散出候选（凑不出连队时唯一合法散出；能凑出时由下方校验过滤）
        for (const comboPairs of chooseK(allP, G.roundType.len)) {
          const flat = [];
          const seenU = {};
          let ok = true;
          for (const p of comboPairs) for (const cc of p) {
            if (seenU[cc.uid]) { ok = false; break; }
            seenU[cc.uid] = 1;
            flat.push(cc);
          }
          if (ok && flat.length === n) r.push(flat);
        }
      }
      // 全非分值散出（对子多但凑不出连队时，允许出 n 张散张）
      const nsPool = pool.filter(c => cardScore(c) === 0);
      if (nsPool.length >= n) r.push(pickFillN(nsPool, n, G.sub));
    }
    if (!r.length) {
      // 无成型组合：出同花色（优先非分值）+ 补齐，保证满足张数要求
      r.push(padToNWithSame(pickFillN(pool, Math.min(pool.length, n), G.sub), hand, n, G.roundCat, G.sub));
    }
  }
  if (!r.length) r.push(padToNWithSame([], hand, n, G.roundCat, G.sub));

  // 用与出牌一致的校验过滤，保证提示全部可出
  const g2 = { ...G, hands: G.hands.slice() };
  g2.hands[0] = hand;
  const valid = r.filter(h => h.length === n && !validatePlay(h, g2, 0, false));
  if (valid.length) return dedupPlays(valid);
  return dedupPlays(r.slice(0, 1));
}

module.exports = {
  revBeats,
  getRevPairCards,
  comparePlay,
  validatePlay,
  buildHints,
};
