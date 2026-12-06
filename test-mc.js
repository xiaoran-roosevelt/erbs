/* 临时冒烟测试：模拟完整一局（MC 推演版），验证逻辑正确性与性能 */
const L = require('./utils/game-logic');

function simOneRound() {
  const deck = L.shuffle(L.makeDeck());
  const hands = [[], [], [], []];
  for (let i = 0; i < 84; i++) hands[i % 4].push(deck[i]);
  for (let i = 0; i < 4; i++) hands[i] = L.sortHand(hands[i], null);

  // 喊牌（简化：AI 有10必喊，人类不喊）
  let sub = null, shouter = -1, revBest = null, revWinner = -1, mustLeadPair = null;
  for (let seat = 1; seat < 4; seat++) {
    const s = L.aiPickShout(hands[seat]);
    if (s) { shouter = seat; sub = s; break; }
  }
  // 反牌（按座位顺序）
  if (shouter >= 0) {
    const order = [(shouter + 1) % 4, (shouter + 2) % 4, (shouter + 3) % 4, shouter];
    for (const seat of order) {
      const key = L.aiPickReverse(hands[seat], revBest);
      if (key && L.revBeats(key, revBest)) {
        revBest = key; revWinner = seat;
        if (key === 'bigjoker' || key === 'smalljoker') break;
      }
    }
    if (revBest) {
      sub = (revBest === 'bigjoker' || revBest === 'smalljoker') ? null : revBest;
      mustLeadPair = revBest;
    }
  }
  for (let i = 0; i < 4; i++) hands[i] = L.sortHand(hands[i], sub);

  // 出牌循环
  const scores = [0, 0, 0, 0];
  let leader = revWinner >= 0 ? revWinner : 0;
  let tricks = 0;
  const G = {
    sub, subPlays: {}, leader: -1, roundCat: null, roundType: null,
    roundBestRank: -1, roundBestCatScore: -1, mustLeadPair: null,
    hands: hands,
  };

  while (true) {
    G.subPlays = {};
    G.leader = leader;
    G.roundCat = null; G.roundType = null;
    G.roundBestRank = -1; G.roundBestCatScore = -1;
    G.mustLeadPair = mustLeadPair; mustLeadPair = null;

    let subPlayCount = 0;
    for (let i = 0; i < 4; i++) {
      const seat = (leader + i) % 4;
      const isLead = i === 0;
      let play;
      if (isLead && G.mustLeadPair) {
        play = L.getRevPairCards(hands[seat], G.mustLeadPair);
        G.mustLeadPair = null;
      } else {
        if (!isLead) {
          G.hands = hands;
        }
        play = L.mcChoosePlay(hands[seat], G, isLead, seat);
      }
      if (!play || !play.length) throw new Error('seat ' + seat + ' 无牌可出');
      // 记录
      G.subPlays[seat] = { cards: play, orderIdx: subPlayCount++ };
      const uidSet = {};
      for (const c of play) uidSet[c.uid] = 1;
      hands[seat] = hands[seat].filter(c => !uidSet[c.uid]);
      if (isLead) {
        G.roundCat = L.cardCat(play[0], sub);
        G.roundType = L.getPlayType(play, sub);
        G.roundBestRank = G.roundType.rank;
        G.roundBestCatScore = G.roundType.cat === 'main' ? 2 : 1;
      }
    }

    // 结算
    const sKeys = Object.keys(G.subPlays).map(Number);
    let winner = sKeys[0];
    for (let i = 1; i < sKeys.length; i++) {
      const s = sKeys[i];
      if (L.comparePlay(G.subPlays[s].cards, G.subPlays[s].orderIdx,
          G.subPlays[winner].cards, G.subPlays[winner].orderIdx,
          G.roundCat, G.roundType, sub) > 0) winner = s;
    }
    let gained = 0;
    for (const s of sKeys) gained += L.totalScore(G.subPlays[s].cards);
    scores[winner] += gained;
    tricks++;
    leader = winner;

    if (hands.every(h => h.length === 0)) break;
    if (tricks > 30) throw new Error('死循环');
  }

  const total = scores[0] + scores[1] + scores[2] + scores[3];
  if (total !== 240) throw new Error('总分不等于 240: ' + total);
  return { scores, tricks };
}

// 连跑 5 局验证
for (let g = 1; g <= 5; g++) {
  const t0 = Date.now();
  const r = simOneRound();
  console.log('第' + g + '局: 得分=' + JSON.stringify(r.scores) + ' 轮数=' + r.tricks + ' 耗时=' + (Date.now() - t0) + 'ms');
}
console.log('SMOKE TEST PASS');
