/**
 * core/card — 牌的基础定义
 * 常量、分值、类别、权值、对子判定。
 * 纯函数、无副作用，可在 Node 与小程序中直接运行。
 */

const SUITS = ['♠', '♥', '♣', '♦'];
const NORMAL_RANKS = ['A', '2', '5', '7', '8', '9', '10', 'J', 'Q', 'K'];
const PNAME = ['你', 'AI一', 'AI二', 'AI三'];
// 反牌等级：♦10对 < ♣10对 < ♥10对 < ♠10对 < 小王对 < 大王对
const REV_ORDER = ['♦', '♣', '♥', '♠', 'smalljoker', 'bigjoker'];

/**
 * 分值：5=5分，10/K/王牌=10分，其余 0 分
 */
function cardScore(c) {
  if (c.joker) return 10;
  if (c.rank === '10') return 10;
  if (c.rank === 'K') return 10;
  if (c.rank === '5') return 5;
  return 0;
}

/**
 * 牌的类别：
 * 王牌 / 所有10 / 所有2 恒为主牌（main）；
 * 有副主时副主花色的其余牌为主牌；
 * 其他牌为自身花色。
 */
function cardCat(c, sub) {
  if (c.joker) return 'main';
  if (c.rank === '10' || c.rank === '2') return 'main';
  if (sub && c.suit === sub) return 'main';
  return c.suit;
}

/**
 * 牌的权值：同类别内比较大小用。
 * 副主模式：大王14 > 小王13 > 副主10(12) > 其他10(11) > 副主2(10) > 其他2(9) > 副主A(8)..副主5(1)
 * 正主模式：大王18 > 小王17 > 10(13+花色位) > 2(9+花色位) > 副牌A(8)..5(1)
 *   花色位按反牌等级 REV_ORDER（♦<♣<♥<♠）：♠10=16 最大、♦10=13 最小（与原版一致）
 */
function cardRank(c, sub) {
  if (c.joker) return c.jokerType === 'big' ? (sub ? 14 : 18) : (sub ? 13 : 17);

  if (c.rank === '10') {
    if (!sub) return 13 + REV_ORDER.indexOf(c.suit);
    return c.suit === sub ? 12 : 11;
  }

  if (c.rank === '2') {
    if (!sub) return 9 + REV_ORDER.indexOf(c.suit);
    return c.suit === sub ? 10 : 9;
  }

  const T = { 5: 1, 7: 2, 8: 3, 9: 4, J: 5, Q: 6, K: 7, A: 8 };
  return T[c.rank] || 0;
}

/**
 * 对子：两张完全相同的牌（同花色同点数），或两张同类型的王
 */
function isPair(a, b) {
  if (!a || !b || a.uid === b.uid) return false;
  if (a.joker && b.joker) return a.jokerType === b.jokerType;
  if (a.joker || b.joker) return false;
  return a.rank === b.rank && a.suit === b.suit;
}

/**
 * 牌的文本标签（复盘、无障碍朗读用）
 */
function cardLabel(c) {
  if (c.joker) return c.jokerType === 'big' ? '大王' : '小王';
  return c.suit + c.rank;
}

module.exports = {
  SUITS,
  NORMAL_RANKS,
  PNAME,
  REV_ORDER,
  cardScore,
  cardCat,
  cardRank,
  isPair,
  cardLabel,
};
