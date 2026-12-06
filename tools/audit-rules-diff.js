/**
 * tools/audit-rules-diff.js — 重构差分审计：规则校验层（一次性/复查工具）
 * 对比旧 validatePlay/buildHints（247ebd7，人类专用签名）与新 core/rules.js，
 * 枚举全部差异。预期差异全部属于「故意修复」清单（场景一/二、四类防死锁放宽、
 * 手牌不足全出、对子全出<=），其余任何差异都要人工排查。
 * 附安全不变量：新 buildHints 的每条提示必须通过新 validatePlay。
 * 用法：
 *   git show 247ebd7:utils/game-logic.js > /tmp/erbs-old-logic.js
 *   node tools/audit-rules-diff.js /tmp/erbs-old-logic.js
 */

const path = require('node:path');
const OLD = require(process.argv[2]);
const NEW = require(path.join(__dirname, '..', 'core', 'index.js'));

function rng(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SUITS = ['♠', '♥', '♣', '♦'];
const RANKS = ['A', '2', '5', '7', '8', '9', '10', 'J', 'Q', 'K'];
const SUBS = [null, '♠', '♥', '♣', '♦'];
let uidSeq = 900000;

function randCard(r) {
  if (r() < 0.05) {
    const t = r() < 0.5 ? 'big' : 'small';
    return { suit: '🃏', rank: t === 'big' ? '大' : '小', joker: true, jokerType: t, uid: uidSeq++ };
  }
  return { suit: SUITS[Math.floor(r() * 4)], rank: RANKS[Math.floor(r() * 10)], joker: false, uid: uidSeq++ };
}
function randHand(r, n) {
  const h = [];
  for (let i = 0; i < n; i++) h.push(randCard(r));
  return h;
}

const key = c => c.joker ? 'J' + c.jokerType : c.suit + c.rank;
const playKeyOf = play => play.map(key).sort().join(',');
const hintsKey = hs => hs.map(playKeyOf).sort().join('|');

const r = rng(424242);
let diffs = 0;
const byKind = {};
const report = (kind, ctx, oldV, newV) => {
  byKind[kind] = (byKind[kind] || 0) + 1;
  if (diffs < 400) console.log(`DIFF [${kind}] ${ctx}\n  old=${JSON.stringify(oldV)}\n  new=${JSON.stringify(newV)}`);
  diffs++;
};

for (let i = 0; i < 4000; i++) {
  const hand = randHand(r, 2 + Math.floor(r() * 12));
  const sub = SUBS[Math.floor(r() * 5)];
  const rts = [{ type: 'single', len: 1 }, { type: 'pair', len: 1 }, { type: 'pair', len: 2 }, { type: 'pair', len: 3 }];
  const rt = rts[Math.floor(r() * 4)];
  const n = rt.len * (rt.type === 'single' ? 1 : 2);
  // 领出：从 hand 取合法单张/对子/连队作为「当前最佳」
  const leadPool = [];
  for (const c of hand) leadPool.push([c]);
  for (const p of NEW.findPairs(hand)) leadPool.push(p);
  for (const s of NEW.findAllSeqs(hand, rt.len, sub)) leadPool.push(s.play);
  const lead = leadPool.length ? leadPool[Math.floor(r() * leadPool.length)] : [hand[0]];
  const pt = NEW.getPlayType(lead, sub);
  const roundCat = NEW.cardCat(lead[0], sub);
  const cs = cat => (cat === 'main' ? 2 : cat === roundCat ? 1 : 0);

  const base = {
    sub,
    roundCat,
    roundType: { type: pt.type, len: Math.max(1, pt.len) },
    roundBestRank: pt.rank,
    roundBestCatScore: cs(pt.cat),
    mustLeadPair: null,
    hands: [hand, [], [], []],
  };

  // 跟牌校验：遍历候选出法
  const cands = [];
  for (const c of hand) cands.push([c]);
  for (const p of NEW.findPairs(hand)) cands.push(p);
  for (let len = 2; len <= 3; len++) for (const s of NEW.findAllSeqs(hand, len, sub)) cands.push(s.play);
  if (hand.length >= 2) cands.push([hand[0], hand[1]]);
  if (hand.length >= n) cands.push(NEW.pickFillN(hand, n, sub));
  if (hand.length >= 4) cands.push([hand[0], hand[1], hand[2], hand[3]]);

  for (const cand of cands) {
    const oldG = { ...base, isLeader: false };
    const eo = OLD.validatePlay(cand, oldG);
    const en = NEW.validatePlay(cand, base, 0, false);
    if (eo !== en) {
      const kind =
        (eo === null && en === '有非分值同花色牌，不能主动填分') ? '场景二：单张/对子反填分收紧（故意）' :
        (eo === '有非分值牌，填牌不能出分值牌' && en === null) ? '垫分值牌防死锁放宽（故意）' :
        (eo && eo.startsWith('必须出') && en === null && hand.length < n) ? '手牌不足全出（故意新规则）' :
        (eo === '同花色对子不足，需将所有同花色对子全部出完' && en === null) ? '对子全出放宽（故意）' :
        (eo === '有非分值牌，填牌不能出分值牌' && en === '有非分值牌，填牌不能出分值牌' && false) ? 'x' :
        '其他：需排查';
      report(kind, `hand=${hand.map(key).join(',')} sub=${sub} rc=${roundCat} rt=${rt.type}/${rt.len} best=${pt.rank}/${pt.cat} cand=${playKeyOf(cand)}`, eo, en);
    }
  }

  // 提示对比
  const oldG2 = { ...base, isLeader: false };
  const ho = OLD.buildHints(hand, oldG2);
  const hn = NEW.buildHints(hand, base, false);
  if (hintsKey(ho) !== hintsKey(hn)) {
    report('buildHints差异（需逐个核对）', `hand=${hand.map(key).join(',')} sub=${sub} rc=${roundCat} rt=${rt.type}/${rt.len}`, hintsKey(ho), hintsKey(hn));
  }
  // 安全不变量：新提示必须全部通过新校验（任何一条失败都是 bug）
  for (const h of hn) {
    const err = NEW.validatePlay(h, base, 0, false);
    if (err) report('新提示未通过校验（BUG!）', `hand=${hand.map(key).join(',')} rc=${roundCat} rt=${rt.type}/${rt.len} hint=${playKeyOf(h)} err=${err}`, '应通过', err);
  }
}

console.log('\n=== 差异统计 ===');
console.log('总数:', diffs);
for (const k of Object.keys(byKind)) console.log(`  ${byKind[k]} × ${k}`);
