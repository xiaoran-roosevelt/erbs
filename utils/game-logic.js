/**
 * 二百四 — 纯游戏逻辑（模块3-10）
 * 从原 HTML 移植，保持函数签名和数据格式不变。
 * 所有函数为纯函数，不依赖 DOM 或全局状态。
 */

// ━━━ 常量 ━━━

const SUITS = ['♠', '♥', '♣', '♦'];
const NORMAL_RANKS = ['A', '2', '5', '7', '8', '9', '10', 'J', 'Q', 'K'];
const PNAME = ['你', 'AI一', 'AI二', 'AI三'];
const REV_ORDER = ['♦', '♣', '♥', '♠', 'smalljoker', 'bigjoker'];

// ━━━ 牌组生成 ━━━

function makeDeck() {
  const base = [];
  for (const s of SUITS) for (const r of NORMAL_RANKS) base.push({ suit: s, rank: r, joker: false });
  base.push({ suit: '🃏', rank: '大', joker: true, jokerType: 'big' });
  base.push({ suit: '🃏', rank: '大', joker: true, jokerType: 'big' });
  base.push({ suit: '🎴', rank: '小', joker: true, jokerType: 'small' });
  base.push({ suit: '🎴', rank: '小', joker: true, jokerType: 'small' });
  let uid = 0;
  const deck = [];
  for (const c of base) {
    deck.push({ ...c, uid: uid++ });
    if (!c.joker) deck.push({ ...c, uid: uid++ });
  }
  return deck;
}

function shuffle(a) {
  const b = [...a];
  for (let i = b.length - 1; i > 0; i--) {
    const j = 0 | Math.random() * (i + 1);
    [b[i], b[j]] = [b[j], b[i]];
  }
  return b;
}

// ━━━ 牌的权值系统 ━━━

function cardRank(c, sub) {
  if (c.joker) return c.jokerType === 'big' ? (sub ? 14 : 18) : (sub ? 13 : 17);

  if (c.rank === '10') {
    if (!sub) { const i = ['♦', '♣', '♥', '♠'].indexOf(c.suit); return 13 + i; }
    return c.suit === sub ? 12 : 11;
  }

  if (c.rank === '2') {
    if (!sub) { const i = ['♦', '♣', '♥', '♠'].indexOf(c.suit); return 9 + i; }
    return c.suit === sub ? 10 : 9;
  }

  const t = { 5: 1, 7: 2, 8: 3, 9: 4, J: 5, Q: 6, K: 7, A: 8 };
  return t[c.rank] || 0;
}

function cardCat(c, sub) {
  if (c.joker) return 'main';
  if (c.rank === '10' || c.rank === '2') return 'main';
  if (sub && c.suit === sub) return 'main';
  return c.suit;
}

function cardScore(c) {
  if (c.joker) return 10;
  if (c.rank === '10') return 10;
  if (c.rank === 'K') return 10;
  if (c.rank === '5') return 5;
  return 0;
}

function totalScore(cards) {
  return (cards || []).reduce((s, c) => s + cardScore(c), 0);
}

// ━━━ 对子与连队检测 ━━━

function isPair(a, b) {
  if (!a || !b || a.uid === b.uid) return false;
  if (a.joker && b.joker) return a.jokerType === b.jokerType;
  if (a.joker || b.joker) return false;
  return a.rank === b.rank && a.suit === b.suit;
}

function findPairs(hand) {
  const r = [];
  for (let i = 0; i < hand.length; i++)
    for (let j = i + 1; j < hand.length; j++)
      if (isPair(hand[i], hand[j])) r.push([hand[i], hand[j]]);
  return r;
}

function findAllSeqs(cards, len, sub) {
  const pairs = findPairs(cards);
  // 连队必须同一花色类别（同花色或全主牌），跨花色不成连队
  const byCat = {};
  for (const p of pairs) {
    const cat = cardCat(p[0], sub);
    (byCat[cat] = byCat[cat] || []).push(p);
  }
  const res = [];
  for (const cat in byCat) {
    const byRank = {};
    for (const p of byCat[cat]) {
      const r = cardRank(p[0], sub);
      if (!byRank[r]) byRank[r] = p;
    }
    const ranks = Object.keys(byRank).map(Number).sort((a, b) => a - b);
    for (let s = 0; s <= ranks.length - len; s++) {
      const run = ranks.slice(s, s + len);
      let ok = true;
      for (let i = 1; i < run.length; i++) if (run[i] - run[i - 1] !== 1) { ok = false; break; }
      if (ok) {
        const play = [];
        for (const r of run) play.push(...byRank[r]);
        res.push({ play, minRank: run[0] });
      }
    }
  }
  return res.sort((a, b) => b.minRank - a.minRank);
}

// ━━━ 牌型识别 ━━━

function getPlayType(cards, sub) {
  if (!cards || !cards.length) return null;
  const n = cards.length;

  const cats = [...new Set(cards.map(c => cardCat(c, sub)))];
  if (cats.length > 1) return { type: 'fill', cat: 'fill', rank: -1, len: 0 };
  const cat = cats[0];

  if (n === 1) return { type: 'single', cat, rank: cardRank(cards[0], sub), len: 1 };

  if (n === 2) {
    if (isPair(cards[0], cards[1])) return { type: 'pair', cat, rank: cardRank(cards[0], sub), len: 1 };
    return { type: 'fill', cat: 'fill', rank: -1, len: 0 };
  }

  if (n >= 4 && n % 2 === 0) {
    const sorted = [...cards].sort((a, b) => cardRank(a, sub) - cardRank(b, sub));
    const used = new Set();
    const pairs = [];
    for (let i = 0; i < sorted.length; i++) {
      if (used.has(i)) continue;
      for (let j = i + 1; j < sorted.length; j++) {
        if (used.has(j)) continue;
        if (isPair(sorted[i], sorted[j])) {
          pairs.push([sorted[i], sorted[j]]);
          used.add(i); used.add(j);
          break;
        }
      }
    }
    if (pairs.length === n / 2) {
      const ranks = pairs.map(p => cardRank(p[0], sub)).sort((a, b) => a - b);
      let consec = true;
      for (let i = 1; i < ranks.length; i++) if (ranks[i] - ranks[i - 1] !== 1) { consec = false; break; }
      if (consec && pairs.length >= 2) return { type: 'pair', cat, rank: ranks[0], len: pairs.length };
    }
  }

  return { type: 'fill', cat: 'fill', rank: -1, len: 0 };
}

// ━━━ 出牌比较 ━━━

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
  const ca = cScore(ta.cat), cb = cScore(tb.cat);
  if (ca !== cb) return ca - cb;

  if (ta.rank !== tb.rank) return ta.rank - tb.rank;

  return idxB - idxA;
}

// ━━━ 手牌排序 ━━━

function sortHand(hand, sub) {
  return [...hand].sort((a, b) => {
    const ca = cardCat(a, sub), cb = cardCat(b, sub);
    const catOrd = { main: 0, '♠': 1, '♥': 2, '♣': 3, '♦': 4 };
    const oa = catOrd[ca] ?? 5, ob = catOrd[cb] ?? 5;
    if (oa !== ob) return oa - ob;
    return cardRank(b, sub) - cardRank(a, sub);
  });
}

// ━━━ 填牌辅助 ━━━

function pickFillN(pool, n, sub) {
  const ns = [...pool].filter(c => cardScore(c) === 0)
    .sort((a, b) => cardRank(a, sub) - cardRank(b, sub));
  const sc = [...pool].filter(c => cardScore(c) > 0)
    .sort((a, b) => cardScore(a) - cardScore(b) || cardRank(a, sub) - cardRank(b, sub));
  return [...ns, ...sc].slice(0, n);
}

// ━━━ AI 决策系统 ━━━

function revBeats(k, cur) {
  return REV_ORDER.indexOf(k) > (cur ? REV_ORDER.indexOf(cur) : -1);
}

function aiPickShout(hand) {
  const tens = hand.filter(c => !c.joker && c.rank === '10');
  if (!tens.length) return null;
  const cnt = {};
  for (const c of hand)
    if (!c.joker && c.rank !== '10' && c.rank !== '2')
      cnt[c.suit] = (cnt[c.suit] || 0) + 1;
  const avail = [...new Set(tens.map(c => c.suit))];
  let best = avail[0], bc = cnt[avail[0]] || 0;
  for (const s of avail)
    if ((cnt[s] || 0) > bc) { bc = cnt[s] || 0; best = s; }
  return best;
}

function aiPickReverse(hand, curBest) {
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

function getRevPairCards(hand, key) {
  if (key === 'bigjoker') return findPairs(hand.filter(c => c.joker && c.jokerType === 'big'))[0] || null;
  if (key === 'smalljoker') return findPairs(hand.filter(c => c.joker && c.jokerType === 'small'))[0] || null;
  return findPairs(hand.filter(c => !c.joker && c.rank === '10' && c.suit === key))[0] || null;
}

function aiChoosePlay(hand, roundCat, roundType, sub, isLeader) {
  const n = roundType ? roundType.len * (roundType.type === 'single' ? 1 : 2) : 1;
  if (isLeader) return aiLead(hand, sub);
  return aiFollow(hand, roundCat, roundType, sub, n);
}

// ━━━ 蒙特卡洛推演 AI（模块 21-24） ━━━
// 对每个合法候选出牌，用随机策略把剩余牌局模拟到结束，
// 统计我方期望得分，取最高者。纯本地计算，毫秒级。

function catScoreOf(cat, roundCat) {
  return cat === 'main' ? 2 : cat === roundCat ? 1 : 0;
}

function playKey(play) {
  return play.map(c => c.uid).sort((a, b) => a - b).join(',');
}

function dedupPlays(list) {
  const seen = {}, out = [];
  for (let i = 0; i < list.length; i++) {
    const k = playKey(list[i]);
    if (!seen[k]) { seen[k] = 1; out.push(list[i]); }
  }
  return out;
}

function padToN(play, hand, n, sub) {
  if (play.length >= n) return play.slice(0, n);
  const rest = hand.filter(c => play.indexOf(c) < 0);
  return play.concat(pickFillN(rest, n - play.length, sub));
}

// ── 候选生成 ──

function mcLeadCandidates(hand, sub, mustLeadPair) {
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
  // 单张抽样：最小 3 张 + 最大 3 张（覆盖保守/激进策略空间）
  const sorted = sortHand(hand, sub);
  const n = sorted.length;
  const idxs = [0, 1, 2, n - 3, n - 2, n - 1];
  for (const ix of idxs)
    if (ix >= 0 && ix < n) res.push([sorted[ix]]);
  return dedupPlays(res);
}

function mcFollowCandidates(hand, G) {
  const sub = G.sub;
  const n = G.roundType.len * (G.roundType.type === 'single' ? 1 : 2);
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
    if (!sp.length) {
      // 无对子：最小填牌 + 最大填牌两种策略
      res.push(pickFillN(pool, Math.min(pool.length, n), sub));
      const big = sortHand(pool, sub).slice(0, n);
      if (big.length === n) res.push(big);
    }
  } else {
    for (const s of findAllSeqs(pool, G.roundType.len, sub)) res.push(s.play);
    // 散出：同花色对子数不足连队要求时，出全部对子 + 补齐
    const allP = findPairs(pool);
    if (allP.length && allP.length < G.roundType.len) {
      let combo = [];
      const seenU = {};
      for (const p of allP) for (const cc of p)
        if (!seenU[cc.uid]) { seenU[cc.uid] = 1; combo.push(cc); }
      if (combo.length < n) {
        const rest = hand.filter(c => combo.indexOf(c) < 0);
        combo = combo.concat(pickFillN(rest, n - combo.length, sub));
      }
      if (combo.length === n) res.push(combo);
    }
    if (!res.length) res.push(pickFillN(pool, Math.min(pool.length, n), sub));
  }
  return dedupPlays(res);
}

// ── 随机策略 rollout（带方差的快速模拟策略） ──

function rolloutLeadRnd(hand, sub, rng) {
  const pairs = findPairs(hand);
  if (pairs.length && rng() < 0.7) {
    // 偏向非分值对子（不主动送分）
    const ns = pairs.filter(p => cardScore(p[0]) === 0);
    const pool = (ns.length && rng() < 0.6) ? ns : pairs;
    return pool[Math.floor(rng() * pool.length)];
  }
  const sorted = sortHand(hand, sub);
  // 偏向出小牌
  const idx = rng() < 0.6
    ? Math.floor(rng() * Math.min(3, sorted.length))
    : Math.floor(rng() * sorted.length);
  return [sorted[idx]];
}

function rolloutFollowRnd(hand, roundCat, roundType, sub, n, rng) {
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
    if (allP.length && allP.length < roundType.len) {
      let combo = [];
      const seenU = {};
      for (const p of allP) for (const cc of p)
        if (!seenU[cc.uid]) { seenU[cc.uid] = 1; combo.push(cc); }
      return padToN(combo, hand, n, sub);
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

// 完整一轮（4 家都用随机策略）
function rolloutFullRound(H, sub, leader, rng) {
  let roundCat = null, roundType = null, bestRank = -1, bestCatScore = -1, bestSeat = -1;
  const plays = [];
  for (let i = 0; i < 4; i++) {
    const seat = (leader + i) % 4;
    const h = H[seat];
    if (!h.length) continue;
    let play;
    if (roundType === null) {
      // 本轮实际领出者（跳过已空座位）
      play = rolloutLeadRnd(h, sub, rng);
      const pt = getPlayType(play, sub);
      roundCat = cardCat(play[0], sub);
      roundType = pt;
      bestRank = pt.rank;
      bestCatScore = catScoreOf(pt.cat, roundCat);
      bestSeat = seat;
    } else {
      const n = roundType.len * (roundType.type === 'single' ? 1 : 2);
      play = padToN(rolloutFollowRnd(h, roundCat, roundType, sub, n, rng), h, n, sub);
      const pt2 = getPlayType(play, sub);
      if (pt2.type !== 'fill' && pt2.type === roundType.type && pt2.len === roundType.len) {
        const cs = catScoreOf(pt2.cat, roundCat);
        if (cs > bestCatScore || (cs === bestCatScore && pt2.rank > bestRank)) {
          bestRank = pt2.rank; bestCatScore = cs; bestSeat = seat;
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
  return { winner: bestSeat, gained: gained };
}

// 从「mySeat 刚出完 cand」的中间状态继续模拟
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
      rs.bestRank = pt.rank; rs.bestCatScore = cs; rs.bestSeat = mySeat;
    }
  }
  // 本轮剩余座位
  const order = [rs.leader, (rs.leader + 1) % 4, (rs.leader + 2) % 4, (rs.leader + 3) % 4];
  let idx = order.indexOf(mySeat) + 1;
  for (; idx < 4; idx++) {
    const seat = order[idx];
    const h = H[seat];
    if (!h.length) { console.error('[MC] 空手座位 seat=' + seat + ' mySeat=' + mySeat + ' candLen=' + cand.length + ' H=' + H.map(x => x.length).join(',')); continue; }
    const n = rs.roundType.len * (rs.roundType.type === 'single' ? 1 : 2);
    const play = padToN(rolloutFollowRnd(h, rs.roundCat, rs.roundType, sub, n, rng), h, n, sub);
    const pt2 = getPlayType(play, sub);
    if (pt2.type !== 'fill' && pt2.type === rs.roundType.type && pt2.len === rs.roundType.len) {
      const cs2 = catScoreOf(pt2.cat, rs.roundCat);
      if (cs2 > rs.bestCatScore || (cs2 === rs.bestCatScore && pt2.rank > rs.bestRank)) {
        rs.bestRank = pt2.rank; rs.bestCatScore = cs2; rs.bestSeat = seat;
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
  let l = rs.bestSeat, guard = 0;
  while (guard++ < 25) {
    if (!H[0].length && !H[1].length && !H[2].length && !H[3].length) break;
    const r = rolloutFullRound(H, sub, l, rng);
    scores[r.winner] += r.gained;
    l = r.winner;
  }
  return scores[mySeat];
}

// 主入口：AI 出牌决策（蒙特卡洛推演，贪心兜底）
function mcChoosePlay(hand, G, isLeader, mySeat) {
  const sub = G.sub;
  const candidates = isLeader
    ? mcLeadCandidates(hand, sub, G.mustLeadPair)
    : mcFollowCandidates(hand, G);

  if (!candidates || !candidates.length)
    return aiChoosePlay(hand, G.roundCat, G.roundType, sub, isLeader);

  // 跟牌候选统一补齐张数
  if (!isLeader) {
    const n = G.roundType.len * (G.roundType.type === 'single' ? 1 : 2);
    for (let i = 0; i < candidates.length; i++)
      candidates[i] = padToN(candidates[i], hand, n, sub);
  }

  // 重建「当前最佳出牌」状态（用于从中间状态继续模拟）
  let bs = -1, bsOrder = -1, gainedSoFar = 0;
  for (const sk in G.subPlays) {
    const p = G.subPlays[sk];
    gainedSoFar += totalScore(p.cards);
    if (bs < 0) { bs = Number(sk); bsOrder = p.orderIdx; }
    else if (comparePlay(p.cards, p.orderIdx, G.subPlays[bs].cards, bsOrder, G.roundCat, G.roundType, sub) > 0) {
      bs = Number(sk); bsOrder = p.orderIdx;
    }
  }

  const budget = 100;
  const simsPer = Math.max(3, Math.min(6, Math.floor(budget / candidates.length)));
  let bestPlay = candidates[0], bestAvg = -1e9;

  for (const cand of candidates) {
    let total = 0;
    for (let s = 0; s < simsPer; s++) {
      const H = G.hands.map(h => h.slice());
      const uidSet = {};
      for (const c of cand) uidSet[c.uid] = 1;
      H[mySeat] = H[mySeat].filter(c => !uidSet[c.uid]);
      const rs = isLeader
        ? { leader: mySeat, roundCat: null, roundType: null, bestRank: -1, bestCatScore: -1, bestSeat: -1, gained: 0 }
        : { leader: G.leader, roundCat: G.roundCat, roundType: G.roundType,
            bestRank: G.roundBestRank, bestCatScore: G.roundBestCatScore,
            bestSeat: bs, gained: gainedSoFar };
      total += rolloutAfterPlay(H, sub, mySeat, cand, rs, Math.random);
    }
    const avg = total / simsPer;
    if (avg > bestAvg) { bestAvg = avg; bestPlay = cand; }
  }
  return bestPlay;
}

function aiLead(hand, sub) {
  const pairs = findPairs(hand).sort((a, b) => cardRank(b[0], sub) - cardRank(a[0], sub));
  if (pairs.length) return pairs[0];
  return [sortHand(hand, sub)[0]];
}

function aiFollow(hand, roundCat, roundType, sub, n) {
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

// ━━━ 出牌合法性验证 ━━━

function validatePlay(cards, G) {
  if (!cards || !cards.length) return '请先选牌';
  const t = getPlayType(cards, G.sub);
  if (!t) return '无效牌型';

  if (G.isLeader) {
    if (G.mustLeadPair) {
      const pair = getRevPairCards(G.hands[0], G.mustLeadPair);
      if (pair && !pair.every(c => cards.find(x => x.uid === c.uid)))
        return '首出必须包含反牌对子';
    }
    return null;
  }

  const n = G.roundType.len * (G.roundType.type === 'single' ? 1 : 2);
  if (cards.length !== n) return `必须出${n}张`;

  const hand = G.hands[0];
  const rt = G.roundType;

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

    const notSuit = hand.filter(c => cardCat(c, G.sub) !== G.roundCat);
    const hasNonScore = notSuit.some(c => cardScore(c) === 0);
    const fillCards = cards.filter(c => cardCat(c, G.sub) !== G.roundCat);
    if (fillCards.length > 0 && hasNonScore && fillCards.some(c => cardScore(c) > 0))
      return '有非分值牌，填牌不能出分值牌';
    return null;
  }

  if (rt.type === 'single') return null;

  if (rt.type === 'pair') {
    const sameSuitInHand = hand.filter(c => cardCat(c, G.sub) === G.roundCat);
    const allPairsInHand = findPairs(sameSuitInHand);

    if (allPairsInHand.length === 0) return null;

    const pairsNeeded = rt.len;

    if (allPairsInHand.length <= pairsNeeded) {
      const missingPair = allPairsInHand.some(p => !p.every(c => cards.find(x => x.uid === c.uid)));
      if (missingPair) return '同花色对子不足，需将所有同花色对子全部出完';
      // 对子全部出完后允许散出（不再强制成连队），否则该玩家无牌可出
      return null;
    }
    if (t.type !== 'pair' || t.len !== pairsNeeded)
      return `有${allPairsInHand.length}对同花色牌，必须出其中${pairsNeeded}对`;
  }

  const sameSuitCards = hand.filter(c => cardCat(c, G.sub) === G.roundCat);
  const nsame = sameSuitCards.filter(c => cardScore(c) === 0);
  if (nsame.length && cards.some(c => cardScore(c) > 0)) {
    const myCS = (t.cat === 'main' ? 2 : t.cat === G.roundCat ? 1 : 0);
    const beatsBest = t.type === rt.type && t.len === rt.len &&
      (myCS > G.roundBestCatScore || (myCS === G.roundBestCatScore && t.rank > G.roundBestRank));
    if (!beatsBest) return '有非分值同花色牌，不能主动填分';
  }

  return null;
}

// ━━━ 提示构建 ━━━

function buildHints(hand, G) {
  const r = [];
  if (G.isLeader || !G.roundType) {
    for (const c of hand) r.push([c]);
    for (const p of findPairs(hand)) r.push(p);
    for (let len = 2; len <= 10; len++)
      for (const s of findAllSeqs(hand, len, G.sub)) r.push(s.play);
    // 首出必须包含反牌对子
    if (G.isLeader && G.mustLeadPair) {
      const pair = getRevPairCards(hand, G.mustLeadPair);
      if (pair) return dedupPlays(r.filter(h => pair.every(c => h.indexOf(c) >= 0)));
    }
    return dedupPlays(r);
  }

  const n = G.roundType.len * (G.roundType.type === 'single' ? 1 : 2);
  const same = hand.filter(c => cardCat(c, G.sub) === G.roundCat);
  if (G.roundType.type === 'single') {
    for (const c of same.length ? same : hand) r.push([c]);
  } else if (G.roundType.type === 'pair') {
    const pool = same.length ? same : hand;
    if (G.roundType.len === 1) {
      for (const p of findPairs(pool)) r.push(p);
    } else {
      for (const s of findAllSeqs(pool, G.roundType.len, G.sub)) r.push(s.play);
      // 散出：同花色对子不足时，全部对子 + 补齐
      const allP = findPairs(pool);
      if (allP.length && allP.length < G.roundType.len) {
        let combo = [];
        const seenU = {};
        for (const p of allP) for (const cc of p)
          if (!seenU[cc.uid]) { seenU[cc.uid] = 1; combo.push(cc); }
        if (combo.length < n) {
          const rest = hand.filter(c => combo.indexOf(c) < 0);
          combo = combo.concat(pickFillN(rest, n - combo.length, G.sub));
        }
        if (combo.length === n) r.push(combo);
      }
    }
    if (!r.length) r.push(pickFillN(pool.length ? pool : hand, n, G.sub));
  }
  if (!r.length) r.push(pickFillN(hand, n, G.sub));

  // 用与出牌一致的校验过滤，保证提示全部可出
  const g2 = { ...G, hands: G.hands.slice(), isLeader: false };
  g2.hands[0] = hand;
  const valid = r.filter(h => h.length === n && !validatePlay(h, g2));
  if (valid.length) return dedupPlays(valid);
  return dedupPlays(r.slice(0, 1));
}

module.exports = {
  SUITS, NORMAL_RANKS, PNAME, REV_ORDER,
  makeDeck, shuffle,
  cardRank, cardCat, cardScore, totalScore,
  isPair, findPairs, findAllSeqs,
  getPlayType, comparePlay,
  sortHand, pickFillN,
  revBeats, aiPickShout, aiPickReverse, getRevPairCards,
  aiChoosePlay, aiLead, aiFollow,
  mcChoosePlay,
  validatePlay, buildHints
};
