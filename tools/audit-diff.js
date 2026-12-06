/**
 * tools/audit-diff.js — 重构差分审计：纯函数层（一次性/复查工具）
 * 把 247ebd7 的 utils/game-logic.js（基线）与新 core/ 层在同一批随机输入上对比，
 * 枚举所有输出差异，人工判定每处是故意修复还是无意回归。
 * 用法：
 *   git show 247ebd7:utils/game-logic.js > /tmp/erbs-old-logic.js
 *   node tools/audit-diff.js /tmp/erbs-old-logic.js
 */

const path = require('node:path');
const OLD = require(process.argv[2]);
const NEW = require(path.join(__dirname, '..', 'core', 'index.js'));
const NEW_AI = require(path.join(__dirname, '..', 'engine', 'ai-player.js'));

// 可复现随机数（mulberry32）
function rng(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let diffs = 0;
const report = (fn, ctx, oldV, newV) => {
  if (diffs < 40) console.log(`DIFF ${fn} | ${ctx}\n  old=${JSON.stringify(oldV)}\n  new=${JSON.stringify(newV)}`);
  diffs++;
};

const SUITS = ['♠', '♥', '♣', '♦'];
const RANKS = ['A', '2', '5', '7', '8', '9', '10', 'J', 'Q', 'K'];
const SUBS = [null, '♠', '♥', '♣', '♦'];

function randCard(r) {
  if (r() < 0.05) {
    const t = r() < 0.5 ? 'big' : 'small';
    return { suit: t === 'big' ? '🃏' : '🎴', rank: t === 'big' ? '大' : '小', joker: true, jokerType: t, uid: 1000 + Math.floor(r() * 100000) };
  }
  return { suit: SUITS[Math.floor(r() * 4)], rank: RANKS[Math.floor(r() * 10)], joker: false, uid: 1000 + Math.floor(r() * 100000) };
}

function randHand(r, n) {
  const h = [];
  for (let i = 0; i < n; i++) h.push(randCard(r));
  return h;
}

const key = c => c.joker ? 'J' + c.jokerType : c.suit + c.rank;
const playKeyOf = play => play.map(key).sort().join(',');
const seqsKey = seqs => seqs.map(s => playKeyOf(s.play) + '@' + s.minRank).sort().join('|');
const pairsKey = ps => ps && ps.length ? ps.map(p => playKeyOf(p)).sort().join('|') : 'null';
const handKey = h => h.map(key).join(',');

const r = rng(20261206);

// 1. 单牌函数
for (let i = 0; i < 20000; i++) {
  const c = randCard(r);
  const sub = SUBS[Math.floor(r() * 5)];
  for (const fn of ['cardRank', 'cardCat', 'cardScore']) {
    const o = OLD[fn](c, sub), n = NEW[fn](c, sub);
    if (o !== n) report(fn, `${key(c)} sub=${sub}`, o, n);
  }
}

// 2. 手牌级函数
for (let i = 0; i < 3000; i++) {
  const hand = randHand(r, 3 + Math.floor(r() * 18));
  const sub = SUBS[Math.floor(r() * 5)];
  const other = randHand(r, 4);

  // sortHand
  const so = OLD.sortHand(hand, sub), sn = NEW.sortHand(hand, sub);
  if (handKey(so) !== handKey(sn)) report('sortHand', `sub=${sub} hand=${handKey(hand)}`, handKey(so), handKey(sn));

  // findPairs
  const po = OLD.findPairs(hand), pn = NEW.findPairs(hand);
  if (pairsKey(po) !== pairsKey(pn)) report('findPairs', `hand=${handKey(hand)}`, pairsKey(po), pairsKey(pn));

  // findAllSeqs（len 2..5）
  for (let len = 2; len <= 5; len++) {
    const so2 = OLD.findAllSeqs(hand, len, sub), sn2 = NEW.findAllSeqs(hand, len, sub);
    if (seqsKey(so2) !== seqsKey(sn2)) report('findAllSeqs', `len=${len} sub=${sub} hand=${handKey(hand)}`, seqsKey(so2), seqsKey(sn2));
  }

  // getPlayType
  const plays = [];
  for (const p of NEW.findPairs(hand)) plays.push(p);
  for (let len = 2; len <= 4; len++) for (const s of NEW.findAllSeqs(hand, len, sub)) plays.push(s.play);
  for (const c of hand) plays.push([c]);
  plays.push([hand[0], hand[Math.floor(r() * hand.length)]]);
  if (hand.length >= 4) plays.push([hand[0], hand[1], hand[2], hand[3]]);
  for (const p of plays) {
    const to = OLD.getPlayType(p, sub), tn = NEW.getPlayType(p, sub);
    if (JSON.stringify(to) !== JSON.stringify(tn)) report('getPlayType', `play=${playKeyOf(p)} sub=${sub}`, to, tn);
  }

  // pickFillN
  for (let n = 1; n <= 4; n++) {
    const fo = OLD.pickFillN(hand, n, sub), fn2 = NEW.pickFillN(hand, n, sub);
    if (handKey(fo) !== handKey(fn2)) report('pickFillN', `n=${n} sub=${sub} hand=${handKey(hand)}`, handKey(fo), handKey(fn2));
  }

  // comparePlay（随机两手 + 随机 roundCat/roundType）
  const rts = [
    { type: 'single', len: 1 },
    { type: 'pair', len: 1 },
    { type: 'pair', len: 2 },
  ];
  const rt = rts[Math.floor(r() * 3)];
  const roundCat = SUBS[Math.floor(r() * 5)];
  for (let k = 0; k < 6; k++) {
    const a = plays[Math.floor(r() * plays.length)];
    const b = plays[Math.floor(r() * plays.length)];
    const co = OLD.comparePlay(a, 1, b, 0, roundCat, rt, sub);
    const cn = NEW.comparePlay(a, 1, b, 0, roundCat, rt, sub);
    if (co !== cn) report('comparePlay', `a=${playKeyOf(a)} b=${playKeyOf(b)} rc=${roundCat} rt=${rt.type}/${rt.len} sub=${sub}`, co, cn);
  }

  // pickShout / pickReverse / getRevPairCards / revBeats
  const sho = OLD.aiPickShout(hand), shn = NEW_AI.pickShout(hand);
  if (sho !== shn) report('aiPickShout', handKey(hand), sho, shn);
  const curBest = [null, '♦', '♠', 'smalljoker'][Math.floor(r() * 4)];
  const rvo = OLD.aiPickReverse(hand, curBest), rvn = NEW_AI.pickReverse(hand, curBest);
  if (rvo !== rvn) report('aiPickReverse', `cur=${curBest} hand=${handKey(hand)}`, rvo, rvn);
  for (const kk of ['♦', '♣', '♥', '♠', 'smalljoker', 'bigjoker']) {
    const gpo = OLD.getRevPairCards(hand, kk), gpn = NEW.getRevPairCards(hand, kk);
    if ((gpo ? playKeyOf(gpo) : 'null') !== (gpn ? playKeyOf(gpn) : 'null'))
      report('getRevPairCards', `key=${kk} hand=${handKey(hand)}`, gpo ? playKeyOf(gpo) : null, gpn ? playKeyOf(gpn) : null);
    const bo = OLD.revBeats(kk, curBest), bn = NEW.revBeats(kk, curBest);
    if (bo !== bn) report('revBeats', `k=${kk} cur=${curBest}`, bo, bn);
  }

  // isPair
  const c1 = hand[Math.floor(r() * hand.length)], c2 = other[Math.floor(r() * other.length)];
  if (OLD.isPair(c1, c2) !== NEW.isPair(c1, c2)) report('isPair', `${key(c1)} ${key(c2)}`);
}

console.log(diffs === 0 ? 'PURE FUNCTIONS: NO DIFFS' : `PURE FUNCTIONS: ${diffs} diffs`);
