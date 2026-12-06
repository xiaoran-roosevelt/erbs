/**
 * core/deck — 牌组生成与洗牌
 */

const { SUITS, NORMAL_RANKS } = require('./card');

/**
 * 两副标准扑克牌（去掉 3/4/6），共 84 张：
 * 普通牌 80 张 + 大王×2 + 小王×2
 */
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

/**
 * Fisher-Yates 洗牌（不改动入参数组）
 */
function shuffle(a) {
  const b = [...a];
  for (let i = b.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [b[i], b[j]] = [b[j], b[i]];
  }
  return b;
}

module.exports = { makeDeck, shuffle };
