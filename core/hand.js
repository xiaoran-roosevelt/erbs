/**
 * core/hand — 手牌操作与牌型识别
 * 排序、对子/连队查找、牌型判定、总分、填牌。
 * 纯函数，不改动入参。
 */

const { cardScore, cardCat, cardRank, isPair } = require('./card');

/**
 * 手牌排序：主牌在前（按权值降序），其后 ♠♥♣♦ 各花色按权值降序
 */
function sortHand(hand, sub) {
  const catOrd = { main: 0, '♠': 1, '♥': 2, '♣': 3, '♦': 4 };
  return [...hand].sort((a, b) => {
    const ca = cardCat(a, sub);
    const cb = cardCat(b, sub);
    const oa = catOrd[ca] ?? 5;
    const ob = catOrd[cb] ?? 5;
    if (oa !== ob) return oa - ob;
    return cardRank(b, sub) - cardRank(a, sub);
  });
}

/**
 * 手牌中所有对子组合
 */
function findPairs(hand) {
  const r = [];
  for (let i = 0; i < hand.length; i++)
    for (let j = i + 1; j < hand.length; j++)
      if (isPair(hand[i], hand[j])) r.push([hand[i], hand[j]]);
  return r;
}

/**
 * 查找长度为 len（对子数）的连队。
 * 连队必须位于同一花色类别内（同花色或全主牌），权值连续。
 */
function findAllSeqs(cards, len, sub) {
  const pairs = findPairs(cards);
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

/**
 * 牌型识别：
 * { type: 'single'|'pair'|'fill', cat, rank, len }
 * pair 的 len = 对子数（1=单对，≥2=连队）；fill 表示不成合法牌型。
 */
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
          used.add(i);
          used.add(j);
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

/**
 * 一手牌的总分
 */
function totalScore(cards) {
  return (cards || []).reduce((s, c) => s + cardScore(c), 0);
}

/**
 * 填牌选择：优先非分值牌（按权值升序），不足再补分值牌（分值低优先）
 */
function pickFillN(pool, n, sub) {
  const ns = [...pool].filter(c => cardScore(c) === 0)
    .sort((a, b) => cardRank(a, sub) - cardRank(b, sub));
  const sc = [...pool].filter(c => cardScore(c) > 0)
    .sort((a, b) => cardScore(a) - cardScore(b) || cardRank(a, sub) - cardRank(b, sub));
  return [...ns, ...sc].slice(0, n);
}

/**
 * 把出牌补齐到 n 张（不足时从手牌填最小牌），并截断超出的
 */
function padToN(play, hand, n, sub) {
  if (play.length >= n) return play.slice(0, n);
  const rest = hand.filter(c => play.indexOf(c) < 0);
  return play.concat(pickFillN(rest, n - play.length, sub));
}

/**
 * 把出牌补齐到 n 张：优先用剩余同花色牌（非分值在前），再垫其他花色。
 * 用于「对子不足须全出 + 补齐」的组合构造，保证能通过跟牌校验。
 */
function padToNWithSame(play, hand, n, roundCat, sub) {
  if (play.length >= n) return play.slice(0, n);
  const rest = hand.filter(c => play.indexOf(c) < 0);
  const oddSame = rest.filter(c => cardCat(c, sub) === roundCat);
  const fillRest = rest.filter(c => cardCat(c, sub) !== roundCat);
  let out = play.slice();
  out = out.concat(pickFillN(oddSame, n - out.length, sub));
  if (out.length < n) out = out.concat(pickFillN(fillRest, n - out.length, sub));
  return out;
}

/**
 * 从 list 中取 k 项的所有组合（k 较小，仅供散出候选生成）
 */
function chooseK(list, k) {
  const res = [];
  const rec = (start, cur) => {
    if (cur.length === k) { res.push(cur.slice()); return; }
    for (let i = start; i < list.length; i++) {
      cur.push(list[i]);
      rec(i + 1, cur);
      cur.pop();
    }
  };
  rec(0, []);
  return res;
}

/**
 * 出牌的唯一键（去重用）
 */
function playKey(play) {
  return play.map(c => c.uid).sort((a, b) => a - b).join(',');
}

/**
 * 出牌列表去重
 */
function dedupPlays(list) {
  const seen = {};
  const out = [];
  for (const p of list) {
    const k = playKey(p);
    if (!seen[k]) { seen[k] = 1; out.push(p); }
  }
  return out;
}

module.exports = {
  sortHand,
  findPairs,
  findAllSeqs,
  getPlayType,
  totalScore,
  pickFillN,
  padToN,
  padToNWithSame,
  chooseK,
  playKey,
  dedupPlays,
};
