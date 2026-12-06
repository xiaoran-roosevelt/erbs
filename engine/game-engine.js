/**
 * engine/game-engine — 游戏流程状态机
 * 持有权威游戏状态，负责 phase 流转与规则执行，通过事件对外通知。
 * 引擎本身同步步进、不管理计时器；「思考延迟/展示节奏」由页面层控制：
 *   - 人类输入：页面直接调用对应方法
 *   - AI 行动：页面 setTimeout 拟人延迟后调用
 * 可在 Node 中独立测试（无需小程序环境）。
 */

const { EventEmitter } = require('../utils/event-emitter');
const {
  cardCat, cardLabel, PNAME,
  makeDeck, shuffle, sortHand,
  getPlayType, totalScore,
  comparePlay, validatePlay,
} = require('../core/index.js');

const PHASES = {
  IDLE: 'idle',
  DEAL: 'deal',
  SHOUT: 'shout',
  REVERSE: 'reverse',
  PLAY: 'play',
  END: 'end',
};

class GameEngine extends EventEmitter {
  constructor({ highScoreSeat = 0 } = {}) {
    super();
    this.highScoreSeat = highScoreSeat;
    this.G = null;
    this.recap = null;
    this.round = 0;
    this._recentWinner = -1;
    this.resetState();
  }

  // ── 状态初始化 ──

  resetState() {
    this.G = {
      phase: PHASES.IDLE,
      deck: [],
      hands: [[], [], [], []],
      sub: null, shouter: -1,
      revBest: null, revWinner: -1,
      revPhaseStep: 0, revOtherArr: [], revOtherIdx: 0,
      mustLeadPair: null, firstSeat: 0,
      leader: -1, turnOrder: [], turnIdx: 0,
      roundCat: null, roundType: null,
      roundBestRank: -1, roundBestCatScore: -1,
      subPlays: {}, subPlayCount: 0,
      scores: [0, 0, 0, 0],
      dealIdx: 0, dealSeat: 0,
    };
  }

  get phase() { return this.G.phase; }

  /**
   * 开始一局：洗牌、初始化、进入发牌阶段
   */
  startRound() {
    this.resetState();
    this.round++;
    this._recentWinner = -1;
    const G = this.G;
    G.phase = PHASES.DEAL;
    G.deck = shuffle(makeDeck());
    G.firstSeat = this.highScoreSeat;
    G.dealSeat = this.highScoreSeat;
    this.recap = { round: this.round, events: [] };
    this.emit('round-start', { round: this.round, firstSeat: G.firstSeat });
  }

  /**
   * 发一张牌。返回 { seat, card, done }；done=true 表示发牌完成。
   * 发牌完成后手牌自动排序，进入喊牌阶段并发 deal-done 事件。
   */
  dealOne() {
    const G = this.G;
    if (G.dealIdx >= 84) {
      this._finishDeal();
      return { seat: -1, card: null, done: true };
    }
    const seat = G.dealSeat;
    const card = G.deck[G.dealIdx++];
    G.dealSeat = (G.dealSeat + 1) % 4;
    G.hands[seat].push(card);
    this.emit('deal-card', { seat, card });
    if (G.dealIdx >= 84) this._finishDeal();
    return { seat, card, done: G.dealIdx >= 84 };
  }

  _finishDeal() {
    const G = this.G;
    for (let i = 0; i < 4; i++) G.hands[i] = sortHand(G.hands[i], G.sub);
    G.phase = PHASES.SHOUT;
    if (this.recap) this.recap.myHand = G.hands[0].map(cardLabel);
    if (G.shouter >= 0) {
      // 发牌中已有人喊牌：直接进入反牌阶段
      this.beginReverse();
    }
    this.emit('deal-done', { shouter: G.shouter });
  }

  /**
   * 某座位手中是否有可喊的 10
   */
  hasTens(seat) {
    return this.G.hands[seat].some(c => !c.joker && c.rank === '10');
  }

  // ── 喊牌 ──

  /**
   * 喊牌：设定副主花色。发牌中喊牌只登记，发牌完成后进入反牌阶段。
   */
  shout(seat, suit) {
    const G = this.G;
    if (G.shouter >= 0) return false;
    G.shouter = seat;
    G.sub = suit;
    for (let i = 0; i < 4; i++) G.hands[i] = sortHand(G.hands[i], G.sub);
    if (this.recap) this.recap.events.push(['shout', PNAME[seat], suit]);
    this.emit('shout', { seat, suit });
    if (G.dealIdx >= 84) this.beginReverse();
    return true;
  }

  /**
   * 喊牌阶段结束且无人喊：打正主直接开局
   */
  finishShoutPhase() {
    const G = this.G;
    if (G.shouter >= 0) return;
    G.sub = null;
    for (let i = 0; i < 4; i++) G.hands[i] = sortHand(G.hands[i], null);
    this.startPlay();
    this.emit('shout-phase-done', { sub: null });
  }

  // ── 反牌 ──

  beginReverse() {
    const G = this.G;
    G.phase = PHASES.REVERSE;
    G.revWinner = G.shouter;
    G.revOtherArr = [(G.shouter + 1) % 4, (G.shouter + 2) % 4, (G.shouter + 3) % 4];
    G.revOtherIdx = 0;
    G.revPhaseStep = 0;
    this.emit('reverse-turn', { seat: G.revOtherArr[0], isShouter: false });
  }

  /**
   * 应用反牌
   */
  reverse(seat, key) {
    const G = this.G;
    G.revBest = key;
    G.revWinner = seat;
    const isJoker = key === 'bigjoker' || key === 'smalljoker';
    G.sub = isJoker ? null : key;
    for (let i = 0; i < 4; i++) G.hands[i] = sortHand(G.hands[i], G.sub);
    if (this.recap) {
      const label = isJoker ? (key === 'bigjoker' ? '大王对' : '小王对') : key + '10对';
      this.recap.events.push(['reverse', PNAME[seat], label]);
    }
    this.emit('reverse', { seat, key, isJoker });
    if (isJoker) this.finishReverse();
    else this._advanceReverse();
    return true;
  }

  /**
   * 当前座位放弃反牌
   */
  reversePass(seat) {
    this.emit('reverse-pass', { seat });
    this._advanceReverse();
  }

  _advanceReverse() {
    const G = this.G;
    if (G.revPhaseStep === 0) {
      G.revOtherIdx++;
      if (G.revOtherIdx < 3) {
        this.emit('reverse-turn', { seat: G.revOtherArr[G.revOtherIdx], isShouter: false });
        return;
      }
      G.revPhaseStep = 1;
      if (G.revBest !== null) {
        // 有人反过：喊牌者最后还有一次反的机会
        this.emit('reverse-turn', { seat: G.shouter, isShouter: true });
        return;
      }
      this.finishReverse();
      return;
    }
    this.finishReverse();
  }

  finishReverse() {
    const G = this.G;
    if (G.revBest) G.mustLeadPair = G.revBest;
    this.emit('reverse-done', { sub: G.sub, revWinner: G.revWinner, mustLeadPair: G.mustLeadPair });
  }

  // ── 出牌 ──

  startPlay() {
    const G = this.G;
    G.phase = PHASES.PLAY;
    G.leader = G.revWinner >= 0 ? G.revWinner : G.firstSeat;
    this.beginTrick();
  }

  beginTrick() {
    const G = this.G;
    G.turnOrder = [];
    for (let i = 0; i < 4; i++) G.turnOrder.push((G.leader + i) % 4);
    G.turnIdx = 0;
    G.roundCat = null;
    G.roundType = null;
    G.roundBestRank = -1;
    G.roundBestCatScore = -1;
    G.subPlays = {};
    G.subPlayCount = 0;
    this.emit('trick-begin', { leader: G.leader });
    this.emit('turn', { seat: G.turnOrder[0], isLeader: true });
  }

  /**
   * 当前该出牌的座位；无人（本轮已齐）时返回 -1
   */
  currentSeat() {
    const G = this.G;
    return G.phase === PHASES.PLAY && G.turnIdx < 4 ? G.turnOrder[G.turnIdx] : -1;
  }

  /**
   * 出牌（人类与 AI 统一入口，统一校验）
   * @returns { ok, err?, trickResolved?, winner?, gained? }
   */
  play(seat, cards) {
    const G = this.G;
    if (G.phase !== PHASES.PLAY) return { ok: false, err: '当前不在出牌阶段' };
    if (G.turnIdx >= 4) return { ok: false, err: '本轮已结束' };
    if (G.turnOrder[G.turnIdx] !== seat) return { ok: false, err: '未轮到该玩家' };

    const isLeader = G.turnIdx === 0;

    const err = validatePlay(cards, G, seat, isLeader);
    if (err) return { ok: false, err };

    if (isLeader) G.mustLeadPair = null;

    // 计入本轮状态
    const catScore = cat => (cat === 'main' ? 2 : cat === G.roundCat ? 1 : 0);
    if (isLeader) {
      let pt = getPlayType(cards, G.sub);
      if (pt.type === 'fill') {
        // 防御：校验层已拦截，理论上不可达；降级为单张避免死锁
        console.error('[engine] 领出非法牌型，降级为单张', cards);
        cards = [cards[0]];
        pt = getPlayType(cards, G.sub);
      }
      G.roundCat = cardCat(cards[0], G.sub);
      G.roundType = pt;
      G.roundBestRank = pt.rank;
      G.roundBestCatScore = catScore(pt.cat);
    } else {
      const pt2 = getPlayType(cards, G.sub);
      if (pt2.type !== 'fill' && pt2.type === G.roundType.type && pt2.len === G.roundType.len) {
        const myCS = catScore(pt2.cat);
        if (myCS > G.roundBestCatScore || (myCS === G.roundBestCatScore && pt2.rank > G.roundBestRank)) {
          G.roundBestRank = pt2.rank;
          G.roundBestCatScore = myCS;
        }
      }
    }

    const orderIdx = G.subPlayCount++;
    G.subPlays[seat] = { cards, orderIdx };
    const uidSet = {};
    for (const c of cards) uidSet[c.uid] = 1;
    G.hands[seat] = G.hands[seat].filter(c => !uidSet[c.uid]);
    if (this.recap) this.recap.events.push(['play', PNAME[seat], cards.map(cardLabel)]);

    G.turnIdx++;
    this.emit('play', { seat, cards, isLeader });

    if (G.turnIdx >= 4) {
      return Object.assign({ ok: true }, this.resolveTrick());
    }
    this.emit('turn', { seat: G.turnOrder[G.turnIdx], isLeader: false });
    return { ok: true, trickResolved: false };
  }

  /**
   * 结算本轮，返回 { trickResolved: true, winner, gained }
   */
  resolveTrick() {
    const G = this.G;
    const sKeys = Object.keys(G.subPlays);
    const seats = sKeys.map(Number);
    let winnerSeat = seats[0];

    for (let i = 1; i < seats.length; i++) {
      const s = seats[i];
      const cmp = comparePlay(
        G.subPlays[s].cards, G.subPlays[s].orderIdx,
        G.subPlays[winnerSeat].cards, G.subPlays[winnerSeat].orderIdx,
        G.roundCat, G.roundType, G.sub
      );
      if (cmp > 0) winnerSeat = s;
    }

    let gained = 0;
    for (const s of seats) gained += totalScore(G.subPlays[s].cards);
    if (gained > 0) G.scores[winnerSeat] += gained;
    if (this.recap) this.recap.events.push(['trick', PNAME[winnerSeat], gained]);
    this._recentWinner = winnerSeat;
    this.emit('trick-end', { winner: winnerSeat, gained, scores: G.scores.slice() });
    return { trickResolved: true, winner: winnerSeat, gained };
  }

  /**
   * 本轮结束后进入下一轮，或有人出完牌则结束本局
   */
  nextTrick() {
    const G = this.G;
    const anyEmpty = G.hands.some(h => h.length === 0);
    if (anyEmpty) {
      return this.endRound();
    }
    G.leader = this._recentWinner >= 0 ? this._recentWinner : G.firstSeat;
    this.beginTrick();
    return null;
  }

  /**
   * 结束本局，返回结算数据 { scores, deltas, highSeat }
   */
  endRound() {
    const G = this.G;
    G.phase = PHASES.END;

    let high = G.scores[0];
    let highSeat = 0;
    for (let i = 1; i < 4; i++) if (G.scores[i] > high) { high = G.scores[i]; highSeat = i; }
    this.highScoreSeat = highSeat;

    const deltas = G.scores.map(s => s - 60);
    if (this.recap) this.recap.events.push(['end', G.scores.slice()]);
    const result = { scores: G.scores.slice(), deltas, highSeat };
    this.emit('round-end', result);
    return result;
  }
}

module.exports = { GameEngine, PHASES };
