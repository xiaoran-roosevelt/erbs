/**
 * core — 纯游戏规则层统一出口
 */

const card = require('./card');
const deck = require('./deck');
const hand = require('./hand');
const rules = require('./rules');

module.exports = {
  ...card,
  ...deck,
  ...hand,
  ...rules,
};
