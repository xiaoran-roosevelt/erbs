/**
 * tests/core.test.js — 纯规则层测试
 * 覆盖：牌组、分值、类别、权值、对子/连队、牌型识别、校验规则、提示
 */

const { test } = require('node:test');
const assert = require('node:assert');
const {
  SUITS,
  makeDeck, cardScore, cardCat, cardRank, isPair, cardLabel,
  sortHand, findPairs, findAllSeqs, getPlayType, totalScore, pickFillN,
  revBeats, getRevPairCards, comparePlay, validatePlay, buildHints,
} = require('../core');

let uidSeq = 0;
function mk(suit, rank) { return { suit, rank, joker: false, uid: ++uidSeq }; }
function mkJoker(type) { return { suit: type === 'big' ? '🃏' : '🎴', rank: type === 'big' ? '大' : '小', joker: true, jokerType: type, uid: ++uidSeq }; }

test('牌组：84 张、总分 240、结构正确', () => {
  const deck = makeDeck();
  assert.strictEqual(deck.length, 84);
  assert.strictEqual(totalScore(deck), 240);
  const uids = new Set(deck.map(c => c.uid));
  assert.strictEqual(uids.size, 84, 'uid 应唯一');
  assert.strictEqual(deck.filter(c => c.joker).length, 4);
  assert.strictEqual(deck.filter(c => c.rank === '3' || c.rank === '4' || c.rank === '6').length, 0);
});

test('分值：5=5分、10/K/王=10分、其余 0', () => {
  assert.strictEqual(cardScore(mk('♠', '5')), 5);
  assert.strictEqual(cardScore(mk('♠', '10')), 10);
  assert.strictEqual(cardScore(mk('♠', 'K')), 10);
  assert.strictEqual(cardScore(mkJoker('big')), 10);
  assert.strictEqual(cardScore(mk('♠', 'A')), 0);
});

test('类别：10/2 恒为主牌，副主花色其余牌为主牌', () => {
  assert.strictEqual(cardCat(mk('♠', '10'), null), 'main');
  assert.strictEqual(cardCat(mk('♠', '2'), '♥'), 'main');
  assert.strictEqual(cardCat(mk('♠', 'A'), '♠'), 'main');
  assert.strictEqual(cardCat(mk('♠', 'A'), '♥'), '♠');
  assert.strictEqual(cardCat(mkJoker('big'), null), 'main');
});

test('权值：副主模式下 大王>小王>副主10>其他10>副主2>其他2>副主A', () => {
  const sub = '♠';
  const seq = [
    mkJoker('big'), mkJoker('small'),
    mk('♠', '10'), mk('♥', '10'), mk('♠', '2'), mk('♥', '2'), mk('♠', 'A'),
  ].map(c => cardRank(c, sub));
  for (let i = 1; i < seq.length; i++) {
    assert.ok(seq[i - 1] > seq[i], `第 ${i} 项应大于第 ${i + 1} 项`);
  }
});

test('正主模式下：王最大、10 按 ♦♣♥♠ 升序、所有10大于所有2', () => {
  const big = cardRank(mkJoker('big'), null);
  const small = cardRank(mkJoker('small'), null);
  assert.ok(big > small, '大王 > 小王');
  // 与反牌等级一致：♦10 < ♣10 < ♥10 < ♠10（原版规则）
  assert.deepStrictEqual(
    ['♦', '♣', '♥', '♠'].map(s => cardRank(mk(s, '10'), null)),
    [13, 14, 15, 16]
  );
  assert.deepStrictEqual(
    ['♦', '♣', '♥', '♠'].map(s => cardRank(mk(s, '2'), null)),
    [9, 10, 11, 12]
  );
  assert.ok(cardRank(mk('♠', '10'), null) > cardRank(mk('♥', '10'), null), '正主下 ♠10 应大于 ♥10');
  assert.ok(Math.min(...['♦', '♣', '♥', '♠'].map(s => cardRank(mk(s, '10'), null))) >
    Math.max(...['♦', '♣', '♥', '♠'].map(s => cardRank(mk(s, '2'), null))), '所有 10 都大于所有 2');
});

test('正主对10：后出 ♠10 应压过先出的 ♥10 并赢得分值', () => {
  // 用户报告场景：打正主，对方出 ♥10，我跟 ♠10，分值应归我
  const h10 = mk('♥', '10');
  const s10 = mk('♠', '10');
  const single = { type: 'single', len: 1 };
  const cmp = comparePlay([s10], 1, [h10], 0, 'main', single, null);
  assert.ok(cmp > 0, '♠10（后出）应压过 ♥10（先出）');
});

test('对子：同花色同点数或同类型王', () => {
  assert.ok(isPair(mk('♠', 'A'), mk('♠', 'A')));
  assert.ok(!isPair(mk('♠', 'A'), mk('♥', 'A')));
  assert.ok(!isPair(mk('♠', 'A'), mk('♠', 'K')));
  assert.ok(isPair(mkJoker('big'), mkJoker('big')));
  assert.ok(!isPair(mkJoker('big'), mkJoker('small')));
});

test('连队：同类别权值相邻即成连队（主链连续，含 10/2 与王对边界）', () => {
  const seq = findAllSeqs([mk('♥', '5'), mk('♥', '5'), mk('♥', '7'), mk('♥', '7')], 2, null);
  assert.strictEqual(seq.length, 1);
  const crossSuit = findAllSeqs([mk('♥', '7'), mk('♥', '7'), mk('♠', '8'), mk('♠', '8')], 2, null);
  assert.strictEqual(crossSuit.length, 0, '跨花色不成连队');
  // 副主♠：♠A(8)+♣2(9)、♠2(10)+♦10(11) 相邻 → 连队；♠10(12)+♠2(10) 不相邻 → 不成
  assert.strictEqual(getPlayType([mk('♠', 'A'), mk('♠', 'A'), mk('♣', '2'), mk('♣', '2')], '♠').type, 'pair');
  assert.strictEqual(getPlayType([mk('♠', '2'), mk('♠', '2'), mk('♦', '10'), mk('♦', '10')], '♠').type, 'pair');
  assert.strictEqual(getPlayType([mk('♠', '10'), mk('♠', '10'), mk('♠', '2'), mk('♠', '2')], '♠').type, 'fill');
  // 副主♠：小王(13)+大王(14) 相邻 → 连队
  assert.strictEqual(getPlayType([mkJoker('small'), mkJoker('small'), mkJoker('big'), mkJoker('big')], '♠').type, 'pair');
  // 正主：♠2(12)+♦10(13) 相邻 → 连队；♦2(9)+♦10(13) 不相邻 → 不成
  assert.strictEqual(getPlayType([mk('♠', '2'), mk('♠', '2'), mk('♦', '10'), mk('♦', '10')], null).type, 'pair');
  assert.strictEqual(getPlayType([mk('♦', '2'), mk('♦', '2'), mk('♦', '10'), mk('♦', '10')], null).type, 'fill');
});

test('牌型识别：单张/对子/连队/fill', () => {
  assert.deepStrictEqual(getPlayType([mk('♠', 'A')], null), { type: 'single', cat: '♠', rank: 8, len: 1 });
  assert.strictEqual(getPlayType([mk('♠', 'A'), mk('♠', 'A')], null).type, 'pair');
  assert.strictEqual(
    getPlayType([mk('♥', '5'), mk('♥', '5'), mk('♥', '7'), mk('♥', '7')], null).len,
    2
  );
  assert.strictEqual(getPlayType([mk('♠', 'A'), mk('♥', 'A')], null).type, 'fill');
  assert.strictEqual(getPlayType([mk('♠', 'A'), mk('♠', 'K')], null).type, 'fill');
});

test('排序：主牌在前，同类别权值降序', () => {
  const hand = [mk('♦', 'A'), mk('♥', '10'), mk('♠', '5'), mk('♠', 'K'), mk('♦', '7')];
  const sorted = sortHand(hand, '♠');
  assert.strictEqual(cardCat(sorted[0], '♠'), 'main');
  assert.strictEqual(cardCat(sorted[1], '♠'), 'main');
});

test('填牌：优先非分值小牌', () => {
  const pool = [mk('♦', 'K'), mk('♦', '5'), mk('♦', '7'), mk('♦', 'A')];
  const fill = pickFillN(pool, 2, null);
  assert.deepStrictEqual(fill.map(c => c.rank), ['7', 'A']);
});

test('反牌等级：♦<♣<♥<♠<小王对<大王对', () => {
  assert.ok(revBeats('♠', '♦'));
  assert.ok(revBeats('smalljoker', '♠'));
  assert.ok(revBeats('bigjoker', 'smalljoker'));
  assert.ok(!revBeats('♦', '♠'));
  assert.ok(revBeats('♦', null), '无当前反牌时 ♦ 可反');
});

test('反牌对子查找', () => {
  const hand = [mk('♥', '10'), mk('♥', '10'), mk('♠', '10')];
  const pair = getRevPairCards(hand, '♥');
  assert.ok(pair && pair.length === 2 && pair[0].suit === '♥');
  assert.strictEqual(getRevPairCards(hand, '♠'), null, '单张 ♠10 不成对');
});

test('比较：主牌压花色、同牌型比权值、后出同点胜', () => {
  const sub = '♠';
  const single = { type: 'single', len: 1 };
  const trump = mk('♠', '5');
  const plain = mk('♦', 'A');
  const cmp = comparePlay([trump], 1, [plain], 0, '♦', single, sub);
  assert.ok(cmp > 0, '主牌应压花色牌');
  const tie = comparePlay([mk('♦', 'A')], 1, [mk('♦', 'A')], 0, '♦', single, sub);
  assert.ok(tie < 0, '同点同花色时先出者胜（后出者比较结果为负）');
});

// ── 场景一：副主♠，领出♦J，无方块，手牌全是主牌 ──
test('主牌不视为垫牌：分值主牌可自由出', () => {
  const hand = [
    mk('♥', '10'),
    mk('♠', 'K'), mk('♠', 'Q'), mk('♠', '9'), mk('♠', '8'), mk('♠', '7'), mk('♠', '5'),
  ];
  const G = {
    sub: '♠',
    roundCat: '♦', roundType: { type: 'single', len: 1 },
    roundBestRank: 5, roundBestCatScore: 1,
    hands: [hand, [], [], []],
  };
  assert.strictEqual(validatePlay([hand[0]], G, 0, false), null, '♥10（分值主牌）应可出');
  assert.strictEqual(validatePlay([hand[6]], G, 0, false), null, '♠5（分值主牌）应可出');
  const hints = buildHints(hand, G, false);
  assert.strictEqual(hints.length, 7, '提示应包含全部 7 张主牌');
});

// ── 场景二：副主♠，领出小王，跟主牌单张 ──
test('有能压过的牌时不能垫分值：♣K+♣5 跟 ♣9，出 ♣5 被拒（用户场景）', () => {
  // 副主♦：领出 ♣9（0分）；手牌 ♣K（能压、分值）和 ♣5（压不过、分值）
  const hand = [mk('♣', 'K'), mk('♣', '5')];
  const G = {
    sub: '♦',
    roundCat: '♣', roundType: { type: 'single', len: 1 },
    roundBestRank: 4, roundBestCatScore: 1,
    subPlays: { 1: { cards: [mk('♣', '9')] } },
    hands: [hand, [], [], []],
  };
  assert.strictEqual(validatePlay([hand[1]], G, 0, false), '有能压过的牌，不能主动垫分', '♣5 应被拒（♣K 能压）');
  assert.strictEqual(validatePlay([hand[0]], G, 0, false), null, '♣K 压应合法');
  const hints = buildHints(hand, G, false);
  assert.deepStrictEqual(hints.map(h => h.map(c => cardLabel(c))), [['♣K']], '提示应只剩能压的 ♣K');
  // 出压不过的非分值牌不受限（可保留大牌）：♣K+♣7 跟 ♣9 出 ♣7 合法
  const hand2 = [mk('♣', 'K'), mk('♣', '7')];
  const G2 = { ...G, hands: [hand2, [], [], []] };
  assert.strictEqual(validatePlay([hand2[1]], G2, 0, false), null, '♣7 非分值应可出');
});

test('有能压过的牌时（反例）：都压不过且无非分值替代，允许出分值（且垫最小的）', () => {
  // 领出 ♣A（♣K 也压不过）；手牌 ♣K+♣5 全分值、无替代 → 放行，但必须垫最小（♣5）
  const hand = [mk('♣', 'K'), mk('♣', '5')];
  const G = {
    sub: '♦',
    roundCat: '♣', roundType: { type: 'single', len: 1 },
    roundBestRank: 8, roundBestCatScore: 1,
    subPlays: { 1: { cards: [mk('♣', 'A')] } },
    hands: [hand, [], [], []],
  };
  assert.strictEqual(validatePlay([hand[0]], G, 0, false), '垫分必须垫分值最小的牌', '♣K 应被拒（♣5 分更小）');
  assert.strictEqual(validatePlay([hand[1]], G, 0, false), null);
});

test('有能压过的对子时不能垫分值对：♣K对+♣5对 跟 ♣9对', () => {
  const hand = [mk('♣', 'K'), mk('♣', 'K'), mk('♣', '5'), mk('♣', '5')];
  const G = {
    sub: '♦',
    roundCat: '♣', roundType: { type: 'pair', len: 1 },
    roundBestRank: 4, roundBestCatScore: 1,
    subPlays: { 1: { cards: [mk('♣', '9'), mk('♣', '9')] } },
    hands: [hand, [], [], []],
  };
  assert.strictEqual(validatePlay([hand[2], hand[3]], G, 0, false), '有能压过的牌，不能主动垫分');
  assert.strictEqual(validatePlay([hand[0], hand[1]], G, 0, false), null, '♣K对 压应合法');
});

test('垫分必须垫最小（单张）：♥10+♠5 跟 大王，出 ♥10 被拒（用户场景）', () => {
  // 副主♠：桌上已有人出大王（当前最大），我手牌 ♥10（10分）和 ♠5（5分）均压不过
  const hand = [mk('♥', '10'), mk('♠', '5')];
  const G = {
    sub: '♠',
    roundCat: 'main', roundType: { type: 'single', len: 1 },
    roundBestRank: 14, roundBestCatScore: 2,
    subPlays: { 3: { cards: [mkJoker('big')] } },
    hands: [hand, [], [], []],
  };
  assert.strictEqual(validatePlay([hand[0]], G, 0, false), '垫分必须垫分值最小的牌', '♥10 应被拒，须垫 ♠5');
  assert.strictEqual(validatePlay([hand[1]], G, 0, false), null, '♠5 应合法');
  const hints = buildHints(hand, G, false);
  assert.deepStrictEqual(hints.map(h => h.map(c => cardLabel(c))), [['♠5']], '提示应只剩最小分 ♠5');
});

test('垫分必须垫最小（同分不强制）：♥10+♠K 跟 大王，出任意一张均合法', () => {
  // 副主♠：♥10（其他10，10分）与 ♠K（副主主牌，10分）同分，均压不过大王
  const hand = [mk('♥', '10'), mk('♠', 'K')];
  const G = {
    sub: '♠',
    roundCat: 'main', roundType: { type: 'single', len: 1 },
    roundBestRank: 14, roundBestCatScore: 2,
    subPlays: { 3: { cards: [mkJoker('big')] } },
    hands: [hand, [], [], []],
  };
  assert.strictEqual(validatePlay([hand[0]], G, 0, false), null, '同 10 分不强制换');
  assert.strictEqual(validatePlay([hand[1]], G, 0, false), null);
});

test('垫分必须垫最小（垫牌）：无 ♦ 时 ♥K+♣5，垫 ♥K 被拒', () => {
  const hand = [mk('♥', 'K'), mk('♣', '5')];
  const G = {
    sub: '♠',
    roundCat: '♦', roundType: { type: 'single', len: 1 },
    roundBestRank: 4, roundBestCatScore: 1,
    subPlays: { 1: { cards: [mk('♦', '9')] } },
    hands: [hand, [], [], []],
  };
  assert.strictEqual(validatePlay([hand[0]], G, 0, false), '垫分必须垫分值最小的牌', '垫 ♥K 应被拒');
  assert.strictEqual(validatePlay([hand[1]], G, 0, false), null, '垫 ♣5 应合法');
});

test('垫分必须垫最小（对子）：♣K对+♣5对 跟 ♣A对，出 ♣K对 被拒', () => {
  const hand = [mk('♣', 'K'), mk('♣', 'K'), mk('♣', '5'), mk('♣', '5')];
  const G = {
    sub: '♦',
    roundCat: '♣', roundType: { type: 'pair', len: 1 },
    roundBestRank: 8, roundBestCatScore: 1,
    subPlays: { 1: { cards: [mk('♣', 'A'), mk('♣', 'A')] } },
    hands: [hand, [], [], []],
  };
  assert.strictEqual(validatePlay([hand[0], hand[1]], G, 0, false), '垫分必须垫分值最小的牌');
  assert.strictEqual(validatePlay([hand[2], hand[3]], G, 0, false), null, '♣5对 应合法');
});

test('垫分必须垫最小（防误拒）：被迫带出的分值对子不受限', () => {
  // 领出 ♣A 2连队（n=4）；同花色只有 ♣K对（被迫全出），补齐 ♥5♥7
  const hand = [mk('♣', 'K'), mk('♣', 'K'), mk('♥', '5'), mk('♥', '7')];
  const G = {
    sub: '♦',
    roundCat: '♣', roundType: { type: 'pair', len: 2 },
    roundBestRank: 8, roundBestCatScore: 1,
    subPlays: { 1: { cards: [mk('♣', 'A'), mk('♣', 'A'), mk('♣', '9'), mk('♣', '9')] } },
    hands: [hand, [], [], []],
  };
  assert.strictEqual(validatePlay([hand[0], hand[1], hand[2], hand[3]], G, 0, false), null,
    '♣K对 是被迫带出（同花色不足须全出），不受垫最小限制');
});

test('压不过且手中有非分值主牌时，不能主动出分值牌', () => {
  const hand = [
    mk('♥', '10'),
    mk('♠', 'K'), mk('♠', 'Q'), mk('♠', '9'), mk('♠', '8'), mk('♠', '7'),
  ];
  const G = {
    sub: '♠',
    roundCat: 'main', roundType: { type: 'single', len: 1 },
    roundBestRank: 13, roundBestCatScore: 2,
    hands: [hand, [], [], []],
  };
  assert.strictEqual(validatePlay([hand[0]], G, 0, false), '有非分值同花色牌，不能主动填分');
  assert.strictEqual(validatePlay([hand[1]], G, 0, false), '有非分值同花色牌，不能主动填分');
  assert.strictEqual(validatePlay([hand[2]], G, 0, false), null);
  const hints = buildHints(hand, G, false);
  const keys = hints.map(h => h[0].suit + h[0].rank);
  assert.ok(!keys.includes('♥10'), '提示不应包含红桃10');
  assert.ok(!keys.includes('♠K'), '提示不应包含黑桃K');
});

test('能压过时分值单张可出', () => {
  const hand = [mk('♥', '10'), mk('♠', '7')];
  const G = {
    sub: '♠',
    roundCat: 'main', roundType: { type: 'single', len: 1 },
    roundBestRank: 9, roundBestCatScore: 2,
    hands: [hand, [], [], []],
  };
  assert.strictEqual(validatePlay([hand[0]], G, 0, false), null);
});

test('对子跟牌无死锁：全是压不过的分值对时，必须允许出一个', () => {
  // 副主♠：♥10对/♠K对/♠7 全是主牌；领出大王对（roundCat main, best rank 14）
  const hand = [
    mk('♥', '10'), mk('♥', '10'),
    mk('♠', 'K'), mk('♠', 'K'),
    mk('♠', '7'),
  ];
  const G = {
    sub: '♠',
    roundCat: 'main', roundType: { type: 'pair', len: 1 },
    roundBestRank: 14, roundBestCatScore: 2,
    hands: [hand, [], [], []],
  };
  // 单张♠7 不构成对子替代，两个分值对都应可出（否则无牌可出）
  assert.strictEqual(validatePlay([hand[0], hand[1]], G, 0, false), null);
  assert.strictEqual(validatePlay([hand[2], hand[3]], G, 0, false), null);
  const hints = buildHints(hand, G, false);
  assert.strictEqual(hints.length, 2, '提示应包含两个分值对');
});

test('跟对子散出：有非分值牌时不能垫分值（用户场景：♥A/K/7/5 跟 ♥8 对）', () => {
  const hand = [mk('♥', 'A'), mk('♥', 'K'), mk('♥', '7'), mk('♥', '5')];
  const G = {
    sub: '♠',
    roundCat: '♥', roundType: { type: 'pair', len: 1 },
    roundBestRank: 3, roundBestCatScore: 1,
    hands: [hand, [], [], []],
  };
  assert.strictEqual(validatePlay([hand[1], hand[2]], G, 0, false), '有非分值同花色牌，不能主动填分', '♥K+♥7 应被禁止');
  assert.strictEqual(validatePlay([hand[1], hand[3]], G, 0, false), '有非分值同花色牌，不能主动填分', '♥K+♥5 应被禁止');
  assert.strictEqual(validatePlay([hand[0], hand[2]], G, 0, false), null, '♥A+♥7 全非分值应可出');
  const hints = buildHints(hand, G, false);
  assert.strictEqual(hints.length, 1, '提示应只剩全非分值散出');
  assert.deepStrictEqual(hints[0].map(c => c.rank).sort(), ['7', 'A']);
});

test('跟对子散出防死锁：非分值牌不够替换时，必须允许垫分值', () => {
  // 只有两张♥（1分值+1非分值），跟♥8对：必须全出，无全非分值替代
  const hand = [mk('♥', 'K'), mk('♥', '7')];
  const G = {
    sub: '♠',
    roundCat: '♥', roundType: { type: 'pair', len: 1 },
    roundBestRank: 3, roundBestCatScore: 1,
    hands: [hand, [], [], []],
  };
  assert.strictEqual(validatePlay([hand[0], hand[1]], G, 0, false), null);
  const hints = buildHints(hand, G, false);
  assert.strictEqual(hints.length, 1);
});

test('跟对子全出防死锁：被迫带出的分值对不受限制', () => {
  // 手上唯一的♥对是♥K对（分值），跟♥8对必须全出该对
  const hand = [mk('♥', 'K'), mk('♥', 'K'), mk('♥', '7'), mk('♥', 'A')];
  const G = {
    sub: '♠',
    roundCat: '♥', roundType: { type: 'pair', len: 1 },
    roundBestRank: 3, roundBestCatScore: 1,
    hands: [hand, [], [], []],
  };
  assert.strictEqual(validatePlay([hand[0], hand[1]], G, 0, false), null, '♥K对是全出要求，必须放行');
});

test('连队全出：散出部分须优先非分值，但对子部分不受限', () => {
  // 跟 2 连队：♥K对被迫带出，散出两张必须是 ♥7♥A 而非 ♥5
  const hand = [mk('♥', 'K'), mk('♥', 'K'), mk('♥', '5'), mk('♥', '7'), mk('♥', 'A')];
  const G = {
    sub: null,
    roundCat: '♥', roundType: { type: 'pair', len: 2 },
    roundBestRank: 3, roundBestCatScore: 1,
    hands: [hand, [], [], []],
  };
  assert.strictEqual(validatePlay([hand[0], hand[1], hand[2], hand[3]], G, 0, false),
    '有非分值同花色牌，不能主动填分', '散出含♥5应被禁止');
  assert.strictEqual(validatePlay([hand[0], hand[1], hand[3], hand[4]], G, 0, false), null, '♥K对+♥7♥A 应可出');
});

test('对子跟牌：存在非分值对时，仍禁止主动出分值对', () => {
  const hand = [
    mk('♥', '10'), mk('♥', '10'),
    mk('♠', 'K'), mk('♠', 'K'),
    mk('♠', '7'), mk('♠', '7'),
  ];
  const G = {
    sub: '♠',
    roundCat: 'main', roundType: { type: 'pair', len: 1 },
    roundBestRank: 14, roundBestCatScore: 2,
    hands: [hand, [], [], []],
  };
  assert.strictEqual(validatePlay([hand[0], hand[1]], G, 0, false), '有非分值同花色牌，不能主动填分');
  assert.strictEqual(validatePlay([hand[4], hand[5]], G, 0, false), null);
  const hints = buildHints(hand, G, false);
  assert.strictEqual(hints.length, 1, '提示只应包含非分值对');
});

test('有分值必压（单张）：桌上有 ♦K，手上有主牌时不能垫牌（用户场景）', () => {
  // 副主♠：有人领出 ♦K（10分），我手上有 ♠K（主牌，能压）和 ♥J
  const hand = [mk('♠', 'K'), mk('♥', 'J')];
  const G = {
    sub: '♠',
    roundCat: '♦', roundType: { type: 'single', len: 1 },
    roundBestRank: 7, roundBestCatScore: 1,
    subPlays: { 1: { cards: [mk('♦', 'K')] } },
    hands: [hand, [], [], []],
  };
  assert.strictEqual(validatePlay([hand[1]], G, 0, false), '本轮已有分值，能压必须压', '垫 ♥J 应被禁止');
  assert.strictEqual(validatePlay([hand[0]], G, 0, false), null, '出 ♠K 压应合法');
  const hints = buildHints(hand, G, false);
  assert.deepStrictEqual(hints.map(h => h.map(c => cardLabel(c))), [['♠K']], '提示应只剩能压的主牌');
});

test('有分值必压：桌上无分值时仍可自由垫牌', () => {
  // 领出 ♦9（0分）：垫 ♥J 不受限
  const hand = [mk('♠', 'K'), mk('♥', 'J')];
  const G = {
    sub: '♠',
    roundCat: '♦', roundType: { type: 'single', len: 1 },
    roundBestRank: 4, roundBestCatScore: 1,
    subPlays: { 1: { cards: [mk('♦', '9')] } },
    hands: [hand, [], [], []],
  };
  assert.strictEqual(validatePlay([hand[1]], G, 0, false), null);
});

test('有分值必压：压不过时（无主牌）仍可垫牌，不制造死锁', () => {
  // 领出 ♦K（10分），我只有 ♥J 和 ♦9（非分值垫牌）
  const hand = [mk('♥', 'J'), mk('♦', '9')];
  const G = {
    sub: '♠',
    roundCat: '♦', roundType: { type: 'single', len: 1 },
    roundBestRank: 7, roundBestCatScore: 1,
    subPlays: { 1: { cards: [mk('♦', 'K')] } },
    hands: [hand, [], [], []],
  };
  // ♦9 是同花色须跟 ♦9；再验证无 ♦ 时垫 ♥J 也合法
  assert.strictEqual(validatePlay([hand[1]], G, 0, false), null);
  const hand2 = [mk('♥', 'J'), mk('♣', '9')];
  const G2 = { ...G, hands: [hand2, [], [], []] };
  assert.strictEqual(validatePlay([hand2[0]], G2, 0, false), null);
});

test('有分值必压（对子）：手上有主对时，垫散出被禁止', () => {
  // 领出 ♦K对（20分），我有 ♠7对（主对，副主♠）和散牌 ♥9/♥J
  const hand = [mk('♠', '7'), mk('♠', '7'), mk('♥', '9'), mk('♥', 'J')];
  const G = {
    sub: '♠',
    roundCat: '♦', roundType: { type: 'pair', len: 1 },
    roundBestRank: 7, roundBestCatScore: 1,
    subPlays: { 1: { cards: [mk('♦', 'K'), mk('♦', 'K')] } },
    hands: [hand, [], [], []],
  };
  assert.strictEqual(validatePlay([hand[2], hand[3]], G, 0, false), '本轮已有分值，能压必须压', '垫 ♥9+♥J 应被禁止');
  assert.strictEqual(validatePlay([hand[0], hand[1]], G, 0, false), null, '出 ♠7对 压应合法');
  const hints = buildHints(hand, G, false);
  for (const h of hints) assert.strictEqual(validatePlay(h, G, 0, false), null);
  assert.ok(hints.some(h => h.length === 2 && h.every(c => c.suit === '♠')), '提示应包含主对');
});

test('有分值必压（连队）：手上有能压的连队时，散出被禁止', () => {
  // 领出 ♦K对+♦A对（20分，2连队）；我有 main 连队 ♠7对+♠8对（副主♠）和散牌
  const hand = [mk('♠', '7'), mk('♠', '7'), mk('♠', '8'), mk('♠', '8'), mk('♥', '9'), mk('♥', 'J')];
  const G = {
    sub: '♠',
    roundCat: '♦', roundType: { type: 'pair', len: 2 },
    roundBestRank: 7, roundBestCatScore: 1,
    subPlays: { 1: { cards: [mk('♦', 'K'), mk('♦', 'K'), mk('♦', 'A'), mk('♦', 'A')] } },
    hands: [hand, [], [], []],
  };
  assert.strictEqual(validatePlay([hand[0], hand[1], hand[4], hand[5]], G, 0, false), '本轮已有分值，能压必须压', '散出应被禁止');
  assert.strictEqual(validatePlay([hand[0], hand[1], hand[2], hand[3]], G, 0, false), null, '出连队压应合法');
});

test('有分值必压（连队压不过）：无更大连队时散出仍允许', () => {
  // 领出 main 连队 ♠K对+♠A对（20分，正主模式 rank 7/8）；我只有 ♦10对（一对）+ 散张
  const hand = [mk('♦', '10'), mk('♦', '10'), mk('♥', '9'), mk('♥', 'J'), mk('♣', '5')];
  const G = {
    sub: null,
    roundCat: 'main', roundType: { type: 'pair', len: 2 },
    roundBestRank: 7, roundBestCatScore: 2,
    subPlays: { 1: { cards: [mk('♠', 'K'), mk('♠', 'K'), mk('♠', 'A'), mk('♠', 'A')] } },
    hands: [hand, [], [], []],
  };
  // 同花色（main）对子 1 对 ≤ 2 对：全出 ♦10对 + 补齐 ♥9♥J（fill，压不过；无更大连队）
  const play = [hand[0], hand[1], hand[2], hand[3]];
  assert.strictEqual(validatePlay(play, G, 0, false), null);
});

test('副牌垫分值仍受限；主牌不受限', () => {
  const hand = [mk('♣', 'K'), mk('♥', '7'), mk('♠', 'K')];
  const G = {
    sub: '♠',
    roundCat: '♦', roundType: { type: 'single', len: 1 },
    roundBestRank: 5, roundBestCatScore: 1,
    hands: [hand, [], [], []],
  };
  assert.strictEqual(validatePlay([hand[2]], G, 0, false), null, '♠K 主牌应可出');
  assert.strictEqual(validatePlay([hand[0]], G, 0, false), '有非分值牌，填牌不能出分值牌');
  assert.strictEqual(validatePlay([hand[1]], G, 0, false), null);
});

test('垫牌含牌型不符的主牌：♥8对领出，♠10对+♥7 必须出 ♥7+♠10 散出（用户场景）', () => {
  // 手牌剩 3 张：♠10对（主对）+ ♥7；领出 ♥8对
  const hand = [mk('♠', '10'), mk('♠', '10'), mk('♥', '7')];
  const lead = [mk('♥', '8'), mk('♥', '8')];
  const G = {
    sub: null,
    roundCat: '♥', roundType: { type: 'pair', len: 1 },
    roundBestRank: 3, roundBestCatScore: 1,
    subPlays: { 1: { cards: lead } },
    hands: [hand, [], [], []],
  };
  // 必须带 ♥7：主对不能成对出（同花色不足须全出）
  assert.strictEqual(validatePlay([hand[0], hand[1]], G, 0, false), '同花色不足，需出完全部同花色牌');
  assert.strictEqual(validatePlay([hand[1], hand[2]], G, 0, false), null, '♥7+♠10 散出应合法');
  assert.strictEqual(validatePlay([hand[0], hand[2]], G, 0, false), null, '♥7+另一张♠10 同样合法');
  // 比较：散出（fill）永远小于成型对子
  assert.ok(comparePlay([hand[2], hand[0]], 1, lead, 0, '♥', G.roundType, null) < 0, '散出应小于领出的 ♥8对');
  const hints = buildHints(hand, G, false);
  for (const h of hints) assert.strictEqual(validatePlay(h, G, 0, false), null);
  assert.strictEqual(hints.length, 1, '提示应给出唯一的散出组合（两张♠10牌面相同会去重）');
  assert.deepStrictEqual(hints[0].map(c => cardLabel(c)).sort(), ['♠10', '♥7']);
});

test('散出中的主牌是垫牌：有非分值牌可替代时，不能补分值主牌', () => {
  // 领出 ♥8对；手牌 ♠10对（分值主）+ ♠7（非分值主）+ ♥7
  const hand = [mk('♠', '10'), mk('♠', '10'), mk('♠', '7'), mk('♥', '7')];
  const G = {
    sub: null,
    roundCat: '♥', roundType: { type: 'pair', len: 1 },
    roundBestRank: 3, roundBestCatScore: 1,
    subPlays: { 1: { cards: [mk('♥', '8'), mk('♥', '8')] } },
    hands: [hand, [], [], []],
  };
  // ♥7 必须带；补齐可选 ♠7 或 ♠10——有 ♠7 时不能垫分值主牌 ♠10
  assert.strictEqual(validatePlay([hand[3], hand[0]], G, 0, false), '有非分值牌，填牌不能出分值牌');
  assert.strictEqual(validatePlay([hand[3], hand[2]], G, 0, false), null, '♥7+♠7 应合法');
});

test('首出必须包含反牌对子', () => {
  const pair = [mk('♥', '10'), mk('♥', '10')];
  const other = mk('♠', '7');
  const G = {
    sub: null, mustLeadPair: '♥',
    hands: [[pair[0], pair[1], other], [], [], []],
  };
  assert.strictEqual(validatePlay([other], G, 0, true), '首出必须包含反牌对子');
  assert.strictEqual(validatePlay([pair[0], pair[1]], G, 0, true), null);
});

test('跟牌必须张数一致、有同花色必须跟', () => {
  const hand = [mk('♦', '7'), mk('♥', '5')];
  const G = {
    sub: '♠',
    roundCat: '♦', roundType: { type: 'single', len: 1 },
    roundBestRank: 3, roundBestCatScore: 1,
    hands: [hand, [], [], []],
  };
  assert.strictEqual(validatePlay([mk('♥', '5')], G, 0, false), '有同花色牌，必须出同花色牌');
  assert.strictEqual(validatePlay([hand[0]], G, 0, false), null);
});

test('连队跟牌：同花色对子数恰好等于要求但不成连队时，须全出对子', () => {
  // 领出 2 连队（4张）；手牌同花色恰有 ♠7对 + ♠A对（权值 2 与 8，不成连队）
  const hand = [mk('♠', '7'), mk('♠', '7'), mk('♠', 'A'), mk('♠', 'A'), mk('♠', '9')];
  const G = {
    sub: null,
    roundCat: '♠', roundType: { type: 'pair', len: 2 },
    roundBestRank: 3, roundBestCatScore: 1,
    hands: [hand, [], [], []],
  };
  // 只出一对 → 拒绝；两对全出 → 合法
  assert.strictEqual(validatePlay([hand[0], hand[1], hand[2], hand[4]], G, 0, false),
    '同花色对子不足，需将所有同花色对子全部出完');
  assert.strictEqual(validatePlay([hand[0], hand[1], hand[2], hand[3]], G, 0, false), null);
  const hints = buildHints(hand, G, false);
  const hasAllPairs = hints.some(h => h.length === 4 && h.every(c => c.rank !== '9'));
  assert.ok(hasAllPairs, '提示应包含两对全出的组合');
});

test('连队跟牌防死锁：对子多于要求但凑不出连队时，允许任选散出（用户场景）', () => {
  // 副主♠，领出 main 2连队（♠A对+♣2对）；手牌 ♠7对+大王对+♦10对（权值 2/14/11，无连续对）
  const hand = [mk('♠', '7'), mk('♠', '7'), mkJoker('big'), mkJoker('big'), mk('♦', '10'), mk('♦', '10')];
  const G = {
    sub: '♠',
    roundCat: 'main', roundType: { type: 'pair', len: 2 },
    roundBestRank: 8, roundBestCatScore: 2,
    hands: [hand, [], [], []],
  };
  // 任选两对都应合法（此前被「必须出其中2对」误拦成死锁）
  assert.strictEqual(validatePlay([hand[0], hand[1], hand[2], hand[3]], G, 0, false), null, '♠7对+大王对');
  assert.strictEqual(validatePlay([hand[0], hand[1], hand[4], hand[5]], G, 0, false), null, '♠7对+♦10对');
  assert.strictEqual(validatePlay([hand[2], hand[3], hand[4], hand[5]], G, 0, false), null, '大王对+♦10对');
  const hints = buildHints(hand, G, false);
  assert.ok(hints.length >= 3, '提示应包含各对子散出组合，实际 ' + hints.length);
  for (const h of hints) assert.strictEqual(validatePlay(h, G, 0, false), null);
});

test('连队跟牌防死锁（反例）：对子多于要求且存在连队时，仍必须出连队', () => {
  // 正主，领出 ♠ 2连队；手牌 ♠7/8/9 三对（权值 2/3/4，存在连队）
  const hand = [mk('♠', '7'), mk('♠', '7'), mk('♠', '8'), mk('♠', '8'), mk('♠', '9'), mk('♠', '9')];
  const G = {
    sub: null,
    roundCat: '♠', roundType: { type: 'pair', len: 2 },
    roundBestRank: 3, roundBestCatScore: 1,
    hands: [hand, [], [], []],
  };
  // 不连续的 ♠7对+♠9对 → 拒绝；连续的 ♠7对+♠8对 → 合法
  assert.strictEqual(validatePlay([hand[0], hand[1], hand[4], hand[5]], G, 0, false),
    '有3对同花色牌，必须出其中2对');
  assert.strictEqual(validatePlay([hand[0], hand[1], hand[2], hand[3]], G, 0, false), null);
  assert.strictEqual(validatePlay([hand[2], hand[3], hand[4], hand[5]], G, 0, false), null);
  const hints = buildHints(hand, G, false);
  for (const h of hints) assert.strictEqual(validatePlay(h, G, 0, false), null);
  assert.strictEqual(hints.length, 2, '提示应只剩两个连队：' + JSON.stringify(hints.map(h => h.map(c => cardLabel(c)))));
});

test('手牌不足本轮要求张数：必须全出', () => {
  // 领出 2 连队（4张），手牌只剩 3 张
  const hand = [mk('♠', '7'), mk('♠', '7'), mk('♥', 'K')];
  const G = {
    sub: null,
    roundCat: '♠', roundType: { type: 'pair', len: 2 },
    roundBestRank: 3, roundBestCatScore: 1,
    hands: [hand, [], [], []],
  };
  assert.strictEqual(validatePlay([hand[0], hand[1]], G, 0, false), '手牌不足4张，需全出');
  assert.strictEqual(validatePlay([hand[0], hand[1], hand[2]], G, 0, false), null);
  const hints = buildHints(hand, G, false);
  assert.deepStrictEqual(hints, [hand], '唯一提示就是全出');
});

test('垫分值牌防死锁：唯一对子是分值对时，必须允许出（单张非分值不构成替代）', () => {
  // 领出 ♦ 对子；手牌无 ♦：只有 ♣K对 + 单张 ♠9
  const hand = [mk('♣', 'K'), mk('♣', 'K'), mk('♠', '9')];
  const G = {
    sub: null,
    roundCat: '♦', roundType: { type: 'pair', len: 1 },
    roundBestRank: 8, roundBestCatScore: 1,
    hands: [hand, [], [], []],
  };
  assert.strictEqual(validatePlay([hand[0], hand[1]], G, 0, false), null, '唯一可出组合必须放行');
  const hints = buildHints(hand, G, false);
  assert.ok(hints.length >= 1, '提示不能为空');
});

test('垫分值牌：有可替换的非分值牌时，仍禁止垫分值', () => {
  // 领出 ♦ 对子；无 ♦：♣K对 + ♠9 + ♥7，可用两张非分值散出替代
  const hand = [mk('♣', 'K'), mk('♣', 'K'), mk('♠', '9'), mk('♥', '7')];
  const G = {
    sub: null,
    roundCat: '♦', roundType: { type: 'pair', len: 1 },
    roundBestRank: 8, roundBestCatScore: 1,
    hands: [hand, [], [], []],
  };
  assert.strictEqual(validatePlay([hand[0], hand[1]], G, 0, false), '有非分值牌，填牌不能出分值牌');
  assert.strictEqual(validatePlay([hand[2], hand[3]], G, 0, false), null);
});

test('对子跟牌：同花色仅 1 张时，提示须补齐到 2 张', () => {
  // 领出 ♦ 对子；手牌 ♦ 只有 1 张
  const hand = [mk('♦', '7'), mk('♠', '9'), mk('♠', '8')];
  const G = {
    sub: null,
    roundCat: '♦', roundType: { type: 'pair', len: 1 },
    roundBestRank: 8, roundBestCatScore: 1,
    hands: [hand, [], [], []],
  };
  assert.strictEqual(validatePlay([hand[0]], G, 0, false), '必须出2张');
  const hints = buildHints(hand, G, false);
  assert.strictEqual(hints.length, 1, '应恰好给出一个合法组合');
  assert.strictEqual(hints[0].length, 2, '提示必须是 2 张');
  assert.ok(hints[0].some(c => c.uid === hand[0].uid), '须包含同花色那张');
  assert.strictEqual(validatePlay(hints[0], G, 0, false), null, '提示必须能通过校验');
});
