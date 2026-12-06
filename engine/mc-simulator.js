/**
 * engine/mc-simulator — 蒙特卡洛推演
 * 对每个合法候选出牌，用随机策略（rollout）把剩余牌局模拟到结束，
 * 统计我方期望得分取最高。纯本地计算，毫秒级。
 *
 * 依赖 core 层的纯函数；不涉及 UI 与计时器。
 */

const {
  cardScore, cardCat, cardRank,
  sortHand, findPairs, findAllSeqs, getPlayType, totalScore, pickFillN, padToN, padToNWithSame, chooseK, dedupPlays,
  comparePlay, getRevPairCards, validatePlay,
} = require('../core/index.js');

// ── 候选生成 ──

/**
 * 领出候选：连队、对子、单张抽样（最小3张+最大3张，覆盖保守/激进策略空间）
 */
function leadCandidates(hand, sub, mustLeadPair) {
  if (mustLeadPair) {
    const mp = getRevPairCards(hand, mustLeadPair);
    return mp ? [mp] : [];
  }
  const res = [];
  for (let len = 2; len <= 10; len++) {
    const seqs = findAllSeqs(hand, len, sub);
    for (const s of seqs) res.push(s.play);
  }
  for (const p of findPairs(hand)) res.push(p);
  const sorted = sortHand(hand, sub);
  const n = sorted.length;
  const idxs = [0, 1, 2, n - 3, n - 2, n - 1];
  for (const ix of idxs)
    if (ix >= 0 && ix < n) res.push([sorted[ix]]);
  return dedupPlays(res);
}

/**
 * 跟牌候选：同花色各牌型 + 填牌策略变体
 */
function followCandidates(hand, G) {
  const sub = G.sub;
  const n = G.roundType.len * (G.roundType.type === 'single' ? 1 : 2);
  if (hand.length < n) return [hand.slice()];
  const same = hand.filter(c => cardCat(c, sub) === G.roundCat);
  const res = [];

  if (G.roundType.type === 'single') {
    if (same.length) {
      for (const c of same) res.push([c]);
    } else {
      // 无同花色：主牌每张（可压）+ 最小填牌
      const main = hand.filter(c => cardCat(c, sub) === 'main');
      for (const c of main) res.push([c]);
      res.push(pickFillN(hand, 1, sub));
    }
    return dedupPlays(res);
  }

  const pool = same.length ? same : hand;
  if (G.roundType.len === 1) {
    const sp = findPairs(pool);
    for (const p of sp) res.push(p);
    // 全非分值散出（避免只能垫分值牌的保守选项）
    const nsPool = pool.filter(c => cardScore(c) === 0);
    if (nsPool.length >= n) res.push(pickFillN(nsPool, n, sub));
    if (!sp.length) {
      // 无对子：最小填牌 + 最大填牌两种策略
      res.push(pickFillN(pool, Math.min(pool.length, n), sub));
      const big = sortHand(pool, sub).slice(0, n);
      if (big.length === n) res.push(big);
    }
  } else {
    for (const s of findAllSeqs(pool, G.roundType.len, sub)) res.push(s.play);
    // 散出：同花色对子数不超过连队要求时，出全部对子 + 同花色优先补齐
    const allP = findPairs(pool);
    if (allP.length && allP.length <= G.roundType.len) {
      let combo = [];
      const seenU = {};
      for (const p of allP) for (const cc of p)
        if (!seenU[cc.uid]) { seenU[cc.uid] = 1; combo.push(cc); }
      combo = padToNWithSame(combo, hand, n, G.roundCat, sub);
      if (combo.length === n) res.push(combo);
    } else if (allP.length > G.roundType.len) {
      // 对子多于要求：任选 len 对的散出候选（凑不出连队时唯一合法散出；能凑出时由校验过滤）
      for (const comboPairs of chooseK(allP, G.roundType.len)) {
        const flat = [];
        const seenU = {};
        let ok = true;
        for (const p of comboPairs) for (const cc of p) {
          if (seenU[cc.uid]) { ok = false; break; }
          seenU[cc.uid] = 1;
          flat.push(cc);
        }
        if (ok && flat.length === n) res.push(flat);
      }
    }
    if (!res.length) res.push(pickFillN(pool, Math.min(pool.length, n), sub));
  }
  return dedupPlays(res);
}

// ── 随机策略 rollout（带方差的快速模拟策略） ──

function catScoreOf(cat, roundCat) {
  return cat === 'main' ? 2 : cat === roundCat ? 1 : 0;
}

/**
 * 模拟领出：偏向非分值对子/小牌（不主动送分）
 */
function rolloutLead(hand, sub, rng) {
  const pairs = findPairs(hand);
  if (pairs.length && rng() < 0.7) {
    const ns = pairs.filter(p => cardScore(p[0]) === 0);
    const pool = (ns.length && rng() < 0.6) ? ns : pairs;
    return pool[Math.floor(rng() * pool.length)];
  }
  const sorted = sortHand(hand, sub);
  const idx = rng() < 0.6
    ? Math.floor(rng() * Math.min(3, sorted.length))
    : Math.floor(rng() * sorted.length);
  return [sorted[idx]];
}

/**
 * 模拟跟牌：同花色随机、无同花色时偶尔出主牌压、填牌优先非分值
 */
function rolloutFollow(hand, roundCat, roundType, sub, n, rng) {
  const same = hand.filter(c => cardCat(c, sub) === roundCat);
  if (same.length) {
    if (roundType.type === 'single') {
      return [same[Math.floor(rng() * same.length)]];
    }
    if (roundType.type === 'pair' && roundType.len === 1) {
      const sp = findPairs(same);
      if (sp.length) return sp[Math.floor(rng() * sp.length)];
      return pickFillN(same, Math.min(same.length, n), sub);
    }
    const seqs = findAllSeqs(same, roundType.len, sub);
    if (seqs.length) return seqs[Math.floor(rng() * seqs.length)].play;
    const allP = findPairs(same);
    if (allP.length && allP.length <= roundType.len) {
      let combo = [];
      const seenU = {};
      for (const p of allP) for (const cc of p)
        if (!seenU[cc.uid]) { seenU[cc.uid] = 1; combo.push(cc); }
      return padToNWithSame(combo, hand, n, roundCat, sub);
    }
    if (allP.length > roundType.len) {
      // 凑不出连队：随机任选 len 对散出
      const comboPairs = chooseK(allP, roundType.len);
      const pick = comboPairs[Math.floor(rng() * comboPairs.length)];
      const flat = [];
      const seenU = {};
      for (const p of pick) for (const cc of p)
        if (!seenU[cc.uid]) { seenU[cc.uid] = 1; flat.push(cc); }
      if (flat.length === n) return flat;
    }
    return pickFillN(same, Math.min(same.length, n), sub);
  }
  if (roundType.type === 'single') {
    const main = hand.filter(c => cardCat(c, sub) === 'main');
    if (main.length && rng() < 0.3) return [main[Math.floor(rng() * main.length)]];
    return pickFillN(hand, 1, sub);
  }
  const allP2 = findPairs(hand);
  if (allP2.length && rng() < 0.4) return allP2[Math.floor(rng() * allP2.length)];
  return pickFillN(hand, n, sub);
}

/**
 * 模拟完整一轮（4 家都用随机策略），返回 { winner, gained }
 */
function rolloutFullRound(H, sub, leader, rng) {
  let roundCat = null;
  let roundType = null;
  let bestRank = -1;
  let bestCatScore = -1;
  let bestSeat = -1;
  const plays = [];
  for (let i = 0; i < 4; i++) {
    const seat = (leader + i) % 4;
    const h = H[seat];
    if (!h.length) continue;
    let play;
    if (roundType === null) {
      // 本轮实际领出者（跳过已空座位）
      play = rolloutLead(h, sub, rng);
      const pt = getPlayType(play, sub);
      roundCat = cardCat(play[0], sub);
      roundType = pt;
      bestRank = pt.rank;
      bestCatScore = catScoreOf(pt.cat, roundCat);
      bestSeat = seat;
    } else {
      const n = roundType.len * (roundType.type === 'single' ? 1 : 2);
      play = padToN(rolloutFollow(h, roundCat, roundType, sub, n, rng), h, n, sub);
      const pt2 = getPlayType(play, sub);
      if (pt2.type !== 'fill' && pt2.type === roundType.type && pt2.len === roundType.len) {
        const cs = catScoreOf(pt2.cat, roundCat);
        if (cs > bestCatScore || (cs === bestCatScore && pt2.rank > bestRank)) {
          bestRank = pt2.rank;
          bestCatScore = cs;
          bestSeat = seat;
        }
      }
    }
    const uidSet = {};
    for (const c of play) uidSet[c.uid] = 1;
    H[seat] = h.filter(c => !uidSet[c.uid]);
    plays.push(play);
  }
  let gained = 0;
  for (const p of plays) gained += totalScore(p);
  return { winner: bestSeat, gained };
}

/**
 * 从「mySeat 刚出完 cand」的中间状态继续模拟整局，返回 mySeat 最终得分
 */
function rolloutAfterPlay(H, sub, mySeat, cand, rs, rng) {
  // 计入 cand
  const pt = getPlayType(cand, sub);
  rs.gained += totalScore(cand);
  if (rs.roundCat === null) {
    rs.roundCat = cardCat(cand[0], sub);
    rs.roundType = pt;
    rs.bestRank = pt.rank;
    rs.bestCatScore = catScoreOf(pt.cat, rs.roundCat);
    rs.bestSeat = mySeat;
  } else if (pt.type !== 'fill' && pt.type === rs.roundType.type && pt.len === rs.roundType.len) {
    const cs = catScoreOf(pt.cat, rs.roundCat);
    if (cs > rs.bestCatScore || (cs === rs.bestCatScore && pt.rank > rs.bestRank)) {
      rs.bestRank = pt.rank;
      rs.bestCatScore = cs;
      rs.bestSeat = mySeat;
    }
  }
  // 本轮剩余座位
  const order = [rs.leader, (rs.leader + 1) % 4, (rs.leader + 2) % 4, (rs.leader + 3) % 4];
  let idx = order.indexOf(mySeat) + 1;
  for (; idx < 4; idx++) {
    const seat = order[idx];
    const h = H[seat];
    if (!h.length) continue;
    const n = rs.roundType.len * (rs.roundType.type === 'single' ? 1 : 2);
    const play = padToN(rolloutFollow(h, rs.roundCat, rs.roundType, sub, n, rng), h, n, sub);
    const pt2 = getPlayType(play, sub);
    if (pt2.type !== 'fill' && pt2.type === rs.roundType.type && pt2.len === rs.roundType.len) {
      const cs2 = catScoreOf(pt2.cat, rs.roundCat);
      if (cs2 > rs.bestCatScore || (cs2 === rs.bestCatScore && pt2.rank > rs.bestRank)) {
        rs.bestRank = pt2.rank;
        rs.bestCatScore = cs2;
        rs.bestSeat = seat;
      }
    }
    rs.gained += totalScore(play);
    const uidSet = {};
    for (const c of play) uidSet[c.uid] = 1;
    H[seat] = h.filter(c => !uidSet[c.uid]);
  }
  // 本轮结算 + 后续轮
  const scores = [0, 0, 0, 0];
  scores[rs.bestSeat] += rs.gained;
  let l = rs.bestSeat;
  let guard = 0;
  while (guard++ < 25) {
    if (!H[0].length && !H[1].length && !H[2].length && !H[3].length) break;
    const r = rolloutFullRound(H, sub, l, rng);
    scores[r.winner] += r.gained;
    l = r.winner;
  }
  return scores[mySeat];
}

// ── 主入口 ──

/**
 * AI 出牌决策（蒙特卡洛推演）
 * @param hand     本座位手牌
 * @param G        游戏状态
 * @param isLeader 是否领出
 * @param mySeat   本座位号
 * @returns 候选出牌；无合法候选时返回 null（由调用方贪心兜底）
 */
function mcChoosePlay(hand, G, isLeader, mySeat) {
  const sub = G.sub;
  const candidates = isLeader
    ? leadCandidates(hand, sub, G.mustLeadPair)
    : followCandidates(hand, G);

  if (!candidates || !candidates.length) return null;

  // 跟牌候选统一补齐张数
  if (!isLeader) {
    const n = G.roundType.len * (G.roundType.type === 'single' ? 1 : 2);
    for (let i = 0; i < candidates.length; i++)
      candidates[i] = padToN(candidates[i], hand, n, sub);
  }

  // 只推演合法候选（与引擎同一套校验），避免选出非法出牌造成死锁
  const valid = candidates.filter(c => !validatePlay(c, G, mySeat, isLeader));
  if (!valid.length) return null;

  // 重建「当前最佳出牌」状态（用于从中间状态继续模拟）
  let bs = -1;
  let bsOrder = -1;
  let gainedSoFar = 0;
  for (const sk in G.subPlays) {
    const p = G.subPlays[sk];
    gainedSoFar += totalScore(p.cards);
    if (bs < 0) {
      bs = Number(sk);
      bsOrder = p.orderIdx;
    } else if (comparePlay(p.cards, p.orderIdx, G.subPlays[bs].cards, bsOrder, G.roundCat, G.roundType, sub) > 0) {
      bs = Number(sk);
      bsOrder = p.orderIdx;
    }
  }

  const budget = 100;
  const simsPer = Math.max(3, Math.min(6, Math.floor(budget / valid.length)));
  let bestPlay = valid[0];
  let bestAvg = -1e9;

  for (const cand of valid) {
    let total = 0;
    for (let s = 0; s < simsPer; s++) {
      const H = G.hands.map(h => h.slice());
      const uidSet = {};
      for (const c of cand) uidSet[c.uid] = 1;
      H[mySeat] = H[mySeat].filter(c => !uidSet[c.uid]);
      const rs = isLeader
        ? { leader: mySeat, roundCat: null, roundType: null, bestRank: -1, bestCatScore: -1, bestSeat: -1, gained: 0 }
        : {
            leader: G.leader,
            roundCat: G.roundCat,
            roundType: G.roundType,
            bestRank: G.roundBestRank,
            bestCatScore: G.roundBestCatScore,
            bestSeat: bs,
            gained: gainedSoFar,
          };
      total += rolloutAfterPlay(H, sub, mySeat, cand, rs, Math.random);
    }
    const avg = total / simsPer;
    if (avg > bestAvg) { bestAvg = avg; bestPlay = cand; }
  }
  return bestPlay;
}

module.exports = { mcChoosePlay, leadCandidates, followCandidates };
