/**
 * pages/game — 视图层
 * 职责：订阅引擎事件 → 同步展示数据 → 控制游戏节奏（发牌间隔/AI 拟人延迟/倒计时）。
 * 所有游戏规则与流程判断都在 engine/ 与 core/ 中，本文件不含规则逻辑。
 */

const { GameEngine } = require('../../engine/game-engine');
const ai = require('../../engine/ai-player');
// 注意：小程序模块系统不支持目录 require（无 Node 的 index.js 解析），必须写全路径
const { buildHints, revBeats, findPairs, totalScore, PNAME } = require('../../core/index.js');
const Audio = require('../../utils/audio');

const SEAT_POS = { 0: 'rp-bottom', 1: 'rp-right', 2: 'rp-top', 3: 'rp-left' };

function defaultPlayers() {
  return [
    { name: '你', score: 0, handCount: 0, active: false, rolePill: '', rolePillClass: '', handCards: [] },
    { name: 'AI一', score: 0, handCount: 0, active: false, rolePill: '', rolePillClass: '', handCards: [] },
    { name: 'AI二', score: 0, handCount: 0, active: false, rolePill: '', rolePillClass: '', handCards: [] },
    { name: 'AI三', score: 0, handCount: 0, active: false, rolePill: '', rolePillClass: '', handCards: [] },
  ];
}

// 计时器键名
const T_DEAL = 'deal';         // 发牌链
const T_SHOUT = 'shout';       // AI 发牌中喊牌延迟
const T_CD = 'countdown';      // 喊牌倒计时
const T_REV = 'reverse';       // AI 反牌延迟
const T_AI = 'aiPlay';         // AI 出牌延迟
const T_TRICK = 'trick';       // 轮间展示
const T_PLAY = 'playStart';    // 反牌结束到开局
const T_SHAKE = 'shake';       // 抖动复位
const T_TOAST = 'toast_' + Math.random().toString(36).slice(2); // toast 前缀

Page({
  data: {
    phase: 'lobby',
    isLandscape: true,
    subSuitDisplay: '正主',
    subSuitGold: false,
    roundNum: 1,
    humanScore: 0,
    cumScore: 0,
    cumScoreText: '±0',
    statusText: '准备中...',

    players: defaultPlayers(),
    myHand: [],

    showShoutPanel: false,
    shoutSuits: [],
    showCountdown: false,
    countdownText: '',
    showRevPanel: false,
    revOptions: [
      { key: 'bigjoker', label: '大王对', disabled: true },
      { key: 'smalljoker', label: '小王对', disabled: true },
      { key: '♠', label: '♠10对', disabled: true },
      { key: '♥', label: '♥10对', disabled: true },
      { key: '♣', label: '♣10对', disabled: true },
      { key: '♦', label: '♦10对', disabled: true },
      { key: 'pass', label: '过', disabled: false },
    ],
    showActionBar: false,
    canSelectCards: false,
    selectedCount: 0,

    subPlays: [],
    subWinner: -1,
    roundScore: 0,
    toasts: [],

    showEndScreen: false,
    endEmoji: '',
    endTitle: '',
    endTitleClass: '',
    endSub: '',
    endRows: [],
    reviewText: '',
    reviewLoading: false,

    showRules: false,
    muted: false,
    handShake: false,
  },

  // ━━━ 内部状态 ━━━
  engine: null,
  cumScores: [0, 0, 0, 0],
  sel: [],
  hintList: [],
  hintIdx: 0,
  timers: {},
  toastId: 0,
  reviewApi: '',
  _lastBlockedTap: 0,

  // ══════════════════════════════════════════
  //  生命周期
  // ══════════════════════════════════════════

  onLoad: function () {
    Audio.initMuted();
    try { this.reviewApi = wx.getStorageSync('erbs_review_api') || ''; } catch (e) {}
    this.setData({ muted: Audio.getMuted() });
    this.engine = new GameEngine({ highScoreSeat: 0 });
    this._bindEngine();
    this._detectOrientation();
  },

  onHide: function () {
    // 保留发牌链计时器，避免切后台打断发牌；其余节奏计时器全部清理
    this._clearTimer(T_SHOUT);
    this._clearTimer(T_CD);
    this._clearTimer(T_REV);
    this._clearTimer(T_AI);
    this._clearTimer(T_TRICK);
    this._clearTimer(T_PLAY);
  },

  onShow: function () {
    // 面板打开时（发牌中喊牌面板）不自动恢复，等玩家决策；
    // AI 拟人延迟定时器若被 onHide 清理，则直接续发
    if (this.engine && this.engine.phase === 'deal' && !this.timers[T_DEAL] &&
        !this.timers[T_SHOUT] && !this.data.showShoutPanel && !this.data.showCountdown) {
      console.log('[onShow] 恢复发牌, dealIdx=' + this.engine.G.dealIdx);
      this._dealPaused = false;
      this._dealLoop();
    }
  },

  onUnload: function () {
    this._clearAllTimers();
    this.engine.removeAllListeners();
    Audio.disposePool();
  },

  onResize: function (res) {
    this.setData({ isLandscape: res.size.windowWidth > res.size.windowHeight });
  },

  _detectOrientation: function () {
    var info = wx.getSystemInfoSync();
    this.setData({ isLandscape: info.windowWidth > info.windowHeight });
  },

  // ══════════════════════════════════════════
  //  计时器管理
  // ══════════════════════════════════════════

  _setTimer: function (key, fn, ms) {
    this._clearTimer(key);
    this.timers[key] = setTimeout(fn, ms);
  },

  _clearTimer: function (key) {
    if (this.timers[key]) {
      clearTimeout(this.timers[key]);
      delete this.timers[key];
    }
  },

  _clearAllTimers: function () {
    for (const k in this.timers) {
      clearTimeout(this.timers[k]);
    }
    this.timers = {};
  },

  // ══════════════════════════════════════════
  //  引擎事件绑定（规则状态 → 展示数据）
  // ══════════════════════════════════════════

  _bindEngine: function () {
    var engine = this.engine;
    var self = this;

    engine.on('round-start', function (ev) {
      self.setData({
        phase: 'deal',
        roundNum: ev.round,
        subSuitDisplay: '正主',
        subSuitGold: false,
        humanScore: 0,
        cumScore: self.cumScores[0],
        cumScoreText: self._fmtDelta(self.cumScores[0]),
        statusText: '发牌中...',
        players: defaultPlayers(),
        myHand: [],
        showShoutPanel: false,
        showCountdown: false,
        showRevPanel: false,
        showActionBar: false,
        canSelectCards: false,
        selectedCount: 0,
        subPlays: [],
        subWinner: -1,
        roundScore: 0,
        toasts: [],
        showEndScreen: false,
        reviewText: '',
        reviewLoading: false,
      });
    });

    engine.on('deal-card', function (ev) {
      self._onDealCard(ev);
    });

    engine.on('deal-done', function (ev) {
      self._syncAllHands();
      if (ev.shouter < 0) self._startShoutCountdown();
    });

    engine.on('shout', function (ev) {
      var G = engine.G;
      self.setData({ subSuitDisplay: ev.suit, subSuitGold: true, showShoutPanel: false, showCountdown: false });
      self._clearTimer(T_CD);
      self._showRolePill(ev.seat, '喊牌', 'rp-shout');
      self.toast(PNAME[ev.seat] + ' 喊了 ' + ev.suit + ' 副主！', 2200, 'tgold');
      Audio.SFX.shout();
      self.setData({ statusText: '进入反牌阶段，' + PNAME[ev.seat] + ' 喊牌' });
    });

    engine.on('shout-phase-done', function () {
      self.toast('打正主！', 1800, 'tgold');
      Audio.SFX.shout();
    });

    engine.on('reverse-turn', function (ev) {
      if (ev.seat === 0) {
        self._showRevPanel();
      } else {
        self.setData({ statusText: PNAME[ev.seat] + ' 考虑反牌...' });
        self._setTimer(T_REV, function () { self._aiRevStep(ev.seat); }, 500 + Math.random() * 500);
      }
    });

    engine.on('reverse', function (ev) {
      var G = engine.G;
      self.setData({
        subSuitDisplay: ev.isJoker ? '正主' : ev.key,
        subSuitGold: !ev.isJoker,
      });
      self._syncAllHands();
      self._showRolePill(ev.seat, '反牌', 'rp-rev');
      self.toast(ev.isJoker ? PNAME[ev.seat] + ' 打正主！' : PNAME[ev.seat] + ' 反了' + ev.key + '10！', 1800, 'tgold');
      Audio.SFX.shout();
    });

    engine.on('reverse-done', function (ev) {
      var G = engine.G;
      self.setData({
        showRevPanel: false,
        statusText: ev.sub ? '副主：' + ev.sub + ' · ' + PNAME[ev.revWinner] + ' 首出'
                           : '打正主 · ' + PNAME[ev.revWinner] + ' 首出',
      });
      self._setTimer(T_PLAY, function () { self.engine.startPlay(); }, 600);
    });

    engine.on('trick-begin', function (ev) {
      var G = engine.G;
      self.setData({
        subPlays: [],
        subWinner: -1,
        roundScore: 0,
        selectedCount: 0,
        canSelectCards: false,
        showActionBar: false,
      });
      self.sel = [];
      self.hintList = [];
      self.hintIdx = 0;
      self._setActiveDot(ev.leader);
      self.setData({ statusText: PNAME[ev.leader] + ' 首出' });
    });

    engine.on('turn', function (ev) {
      self._setActiveDot(ev.seat);
      if (ev.seat === 0) {
        self._humanPlayTurn(ev.isLeader);
      } else {
        self.setData({
          statusText: PNAME[ev.seat] + ' 出牌中...',
          showActionBar: false,
          canSelectCards: false,
        });
        self._setTimer(T_AI, function () { self._aiPlayStep(ev.seat, ev.isLeader); }, 600 + Math.random() * 500);
      }
    });

    engine.on('play', function (ev) {
      Audio.SFX.play();
      self._updateHandDisplay(ev.seat);
      self._showSubPlay(ev.seat, ev.cards);
      if (ev.seat === 0) {
        self.sel = [];
        self.hintList = [];
        self.hintIdx = 0;
        self.setData({ showActionBar: false, canSelectCards: false, selectedCount: 0 });
      }
    });

    engine.on('trick-end', function (ev) {
      if (ev.gained > 0) Audio.SFX.score();
      self._updateScoreUI();
      self.setData({ subWinner: ev.winner });
      var scoreMsg = ev.gained > 0 ? ' +' + ev.gained + '分' : '';
      self.toast(PNAME[ev.winner] + ' 赢得本轮' + scoreMsg, 1600, ev.gained > 0 ? 'tgold' : '');
      self._setTimer(T_TRICK, function () { self.engine.nextTrick(); }, 1400);
    });

    engine.on('round-end', function (ev) {
      self._clearTimer(T_AI);
      self._clearTimer(T_TRICK);
      self.setData({ phase: 'end', canSelectCards: false, showActionBar: false, selectedCount: 0 });
      for (var i = 0; i < 4; i++) self.cumScores[i] += ev.deltas[i];
      self._showEndScreen(ev);
    });
  },

  // ══════════════════════════════════════════
  //  游戏入口与发牌节奏
  // ══════════════════════════════════════════

  startGame: function () {
    this.setData({ phase: 'game' });
    this.cumScores = [0, 0, 0, 0];
    this.sel = [];
    this.hintList = [];
    this.hintIdx = 0;
    this._clearAllTimers();
    this._dealPaused = false;
    this.engine.highScoreSeat = 0;
    this.engine.round = 0;
    this.engine.startRound();
    this._dealLoop();
  },

  _dealLoop: function () {
    var res = this.engine.dealOne();
    // dealIdx 判定覆盖两种结束：本张即最后一张，或暂停期间恢复路径已把牌发完（嵌套恢复）
    if (this.engine.G.dealIdx >= 84) {
      delete this.timers[T_DEAL];
      return;
    }
    // 喊牌面板/拟人延迟暂停中：由恢复入口（humanShout/humanPassShout/T_SHOUT 回调）继续
    if (this._dealPaused) return;
    var self = this;
    this.timers[T_DEAL] = setTimeout(function () { self._dealLoop(); }, 65);
  },

  /**
   * 发到一张牌：更新手牌展示。
   * 先拿先喊：AI 与人类拿到 10 都会暂停发牌给喊牌机会；
   * AI 拟人延迟 1.5~2.5s 后喊牌，人类弹出喊牌面板 + 倒计时（超时自动放弃）。
   */
  _onDealCard: function (ev) {
    var engine = this.engine;
    var G = engine.G;
    this._addCardToHand(ev.seat, ev.card);
    if (G.dealIdx % 2 === 0) Audio.SFX.deal();

    if (G.shouter < 0 && !ev.card.joker && ev.card.rank === '10') {
      if (ev.seat === 0) {
        // 人类拿到 10：暂停发牌，弹出喊牌面板（最后一张不暂停，交给 deal-done 倒计时）
        if (G.dealIdx < 84) {
          this._clearTimer(T_DEAL);
          this._dealPaused = true;
          this._refreshShoutPanel();
          this._startDealPauseCountdown();
        }
      } else {
        var want = ai.pickShout(G.hands[ev.seat]);
        if (want === ev.card.suit) {
          if (G.dealIdx >= 84) {
            // 最后一张：立即登记喊牌（deal-done 尚未触发，避免与喊牌倒计时竞争）
            engine.shout(ev.seat, want);
          } else {
            // 暂停发牌链，拟人延迟 1.5~2.5s 后喊牌
            this._clearTimer(T_DEAL);
            this._dealPaused = true;
            var self = this;
            this._setTimer(T_SHOUT, function () {
              self._dealPaused = false;
              if (self.engine.G.shouter < 0) self.engine.shout(ev.seat, want);
              if (self.engine.G.dealIdx < 84) self._dealLoop();
            }, 1500 + Math.random() * 1000);
          }
        }
      }
    }
  },

  // ══════════════════════════════════════════
  //  喊牌阶段（人类）
  // ══════════════════════════════════════════

  _startShoutCountdown: function () {
    var hasTens = this.engine.hasTens(0);
    if (hasTens) this._refreshShoutPanel();
    // 人类有 10 时给 15s 决策；无人可喊时 8s 展示后打正主
    var t = hasTens ? 15 : 8;
    var fs = this.engine.G.firstSeat;
    var self = this;
    var tick = function () {
      if (self.engine.G.shouter >= 0) return;
      if (t <= 0) {
        self.setData({ showCountdown: false, showShoutPanel: false });
        self.engine.finishShoutPhase();
        return;
      }
      self.setData({
        showCountdown: true,
        countdownText: hasTens
          ? '不喊将打正主 · 剩 ' + t + 's'
          : '无人喊牌 → 打正主，' + PNAME[fs] + ' 首出 · ' + t + 's',
        statusText: '无人喊牌——打正主，' + PNAME[fs] + ' 首出',
      });
      t--;
      self.timers[T_CD] = setTimeout(tick, 1000);
    };
    tick();
  },

  /**
   * 发牌中人类拿到 10：暂停发牌 + 倒计时，超时自动放弃并恢复发牌
   */
  _startDealPauseCountdown: function () {
    var t = 15;
    var self = this;
    var tick = function () {
      if (self.engine.G.shouter >= 0) { self.setData({ showCountdown: false }); return; }
      if (t <= 0) {
        // 超时未喊：放弃本次机会，恢复发牌
        self.setData({ showCountdown: false, showShoutPanel: false });
        delete self.timers[T_CD];
        if (self.engine.G.dealIdx < 84) {
          self._dealPaused = false;
          self._dealLoop();
        }
        return;
      }
      self.setData({ showCountdown: true, countdownText: '你拿到 10，可喊副主 · 剩 ' + t + 's' });
      t--;
      self.timers[T_CD] = setTimeout(tick, 1000);
    };
    tick();
  },

  _refreshShoutPanel: function () {
    var myTens = this.engine.G.hands[0].filter(function (c) { return !c.joker && c.rank === '10'; });
    if (!myTens.length) return;
    var suits = [];
    for (var i = 0; i < myTens.length; i++) {
      if (suits.indexOf(myTens[i].suit) < 0) suits.push(myTens[i].suit);
    }
    var suitName = { '♠': '黑桃', '♥': '红桃', '♣': '梅花', '♦': '方块' };
    this.setData({
      showShoutPanel: true,
      shoutSuits: suits.map(function (s) { return { suit: s, name: suitName[s] }; }),
    });
  },

  humanShout: function (e) {
    var suit = e.currentTarget.dataset.suit;
    if (this.engine.G.shouter >= 0) return;
    this.engine.shout(0, suit);
    this._clearTimer(T_CD);
    this.setData({ showShoutPanel: false, showCountdown: false });
    // 发牌中喊牌：恢复发牌链
    if (this.engine.G.phase === 'deal' && this.engine.G.dealIdx < 84) {
      this._dealPaused = false;
      this._dealLoop();
    }
  },

  humanPassShout: function () {
    if (this.engine.G.shouter >= 0) return;
    this.setData({ showShoutPanel: false, showCountdown: false });
    this._clearTimer(T_CD);
    if (this.engine.G.phase === 'deal' && this.engine.G.dealIdx < 84) {
      // 发牌中放弃喊牌：恢复发牌
      this._dealPaused = false;
      this._dealLoop();
    } else {
      this.engine.finishShoutPhase();
    }
  },

  // ══════════════════════════════════════════
  //  反牌阶段
  // ══════════════════════════════════════════

  _aiRevStep: function (seat) {
    var G = this.engine.G;
    var key = ai.pickReverse(G.hands[seat], G.revBest);
    if (key && revBeats(key, G.revBest)) {
      this.engine.reverse(seat, key);
    } else {
      this.engine.reversePass(seat);
    }
  },

  _showRevPanel: function () {
    var G = this.engine.G;
    var h = G.hands[0];
    var self = this;
    var beats = function (k) { return revBeats(k, G.revBest); };
    var hasPair = function (fn) { return findPairs(h.filter(fn)).length > 0; };

    var opts = this.data.revOptions.map(function (opt) {
      if (opt.key === 'pass') return { key: 'pass', label: '过', disabled: false };
      var ok = false;
      if (beats(opt.key)) {
        if (opt.key === 'bigjoker') ok = hasPair(function (c) { return c.joker && c.jokerType === 'big'; });
        else if (opt.key === 'smalljoker') ok = hasPair(function (c) { return c.joker && c.jokerType === 'small'; });
        else ok = hasPair(function (c) { return !c.joker && c.rank === '10' && c.suit === opt.key; });
      }
      return { key: opt.key, label: opt.label, disabled: !ok };
    });

    this.setData({ revOptions: opts, showRevPanel: true, statusText: '你是否反牌？' });
  },

  humanRev: function (e) {
    var key = e.currentTarget.dataset.key;
    if (key && key !== 'pass' && revBeats(key, this.engine.G.revBest)) {
      this.engine.reverse(0, key);
    } else {
      this.engine.reversePass(0);
    }
  },

  // ══════════════════════════════════════════
  //  出牌阶段（人类交互）
  // ══════════════════════════════════════════

  _humanPlayTurn: function (isLeader) {
    this.sel = [];
    this.hintList = [];
    this.hintIdx = 0;
    this.setData({
      showActionBar: true,
      canSelectCards: true,
      selectedCount: 0,
      statusText: isLeader ? '轮到你首出' : '轮到你跟牌',
    });
    this._syncMyHand();
  },

  _aiPlayStep: function (seat, isLeader) {
    var G = this.engine.G;
    var t0 = Date.now();
    var play = ai.choosePlay(G.hands[seat], G, isLeader, seat);
    var ms = Date.now() - t0;
    if (ms > 300) console.log('[AI] 推演耗时 ' + ms + 'ms seat=' + seat);
    var res = this.engine.play(seat, play);
    if (!res.ok) {
      // 防御：AI 出牌被规则拒绝时用最小合法牌兜底
      console.error('[AI] 出牌被拒 seat=' + seat + ' err=' + res.err, play);
      var fallback = ai.chooseGreedy(G.hands[seat], G, isLeader);
      var res2 = this.engine.play(seat, fallback);
      if (!res2.ok) console.error('[AI] 兜底出牌仍被拒:', res2.err);
    }
  },

  onCardTap: function (e) {
    var G = this.engine.G;
    var isHumanTurn = G && G.phase === 'play' &&
      G.turnOrder[G.turnIdx] === 0 && this.data.canSelectCards;

    if (!isHumanTurn) {
      var now = Date.now();
      if (now - this._lastBlockedTap > 1200) {
        this._lastBlockedTap = now;
        this.toast(G && G.phase === 'play' ? '还没轮到你，请等待其他玩家' : '当前阶段不能选择手牌', 1400);
      }
      return;
    }

    var rawUid = e.currentTarget && e.currentTarget.dataset ? e.currentTarget.dataset.uid : null;
    var uid = typeof rawUid === 'number' ? rawUid : Number(rawUid);
    if (!Number.isFinite(uid)) return;

    var exists = G.hands[0].some(function (c) { return c.uid === uid; });
    if (!exists) return;

    Audio.SFX.pick();
    this.hintList = [];
    this.hintIdx = 0;
    var i = this.sel.indexOf(uid);
    if (i >= 0) this.sel.splice(i, 1);
    else this.sel.push(uid);
    this._syncMyHand();
  },

  doPlay: function () {
    if (!this.sel.length) { this.toast('请先选牌', 'tred'); return; }
    var hand = this.engine.G.hands[0];
    var cards = this.sel.map(function (uid) {
      for (var i = 0; i < hand.length; i++) { if (hand[i].uid === uid) return hand[i]; }
      return null;
    }).filter(Boolean);

    var res = this.engine.play(0, cards);
    if (!res.ok) {
      this.toast(res.err, 'tred');
      this._shakeHand();
      return;
    }
    // 出牌成功：selection 状态由 play 事件统一清理
  },

  doHint: function () {
    var G = this.engine.G;
    var isLeader = G.turnIdx === 0;
    if (!this.hintList.length || this.hintIdx >= this.hintList.length) {
      this.hintList = buildHints(G.hands[0], G, isLeader);
      this.hintIdx = 0;
      if (!this.hintList.length) { this.toast('无提示', 'tred'); return; }
    }
    this.sel = this.hintList[this.hintIdx].map(function (c) { return c.uid; });
    this.hintIdx = (this.hintIdx + 1) % this.hintList.length;
    Audio.SFX.pick();
    this._syncMyHand();
  },

  // ══════════════════════════════════════════
  //  结算
  // ══════════════════════════════════════════

  _showEndScreen: function (ev) {
    var deltas = ev.deltas;
    var md = deltas[0];
    var isTop = true;
    for (var i = 1; i < deltas.length; i++) { if (deltas[i] > md) isTop = false; }

    this.setData({
      showEndScreen: true,
      endEmoji: isTop ? '🎉' : md > 0 ? '😊' : md < 0 ? '😔' : '😐',
      endTitle: isTop ? '你赢了！' : md > 0 ? '小胜' : md === 0 ? '持平' : '你输了',
      endTitleClass: md > 0 ? 'win' : md < 0 ? 'lose' : 'tie',
      endSub: '下一局首出：' + PNAME[ev.highSeat] + '（得分最高）',
      endRows: [0, 1, 2, 3].map(function (i) {
        return {
          seat: i,
          name: PNAME[i],
          score: ev.scores[i],
          delta: deltas[i],
          deltaText: (deltas[i] >= 0 ? '+' : '') + deltas[i],
          cum: this.cumScores[i],
          cumText: (this.cumScores[i] >= 0 ? '+' : '') + this.cumScores[i],
          isYou: i === 0,
        };
      }.bind(this)),
    });

    if (md > 0) Audio.SFX.win();
    else if (md < 0) Audio.SFX.lose();
  },

  nextRound: function () {
    this.setData({ showEndScreen: false });
    this._dealPaused = false;
    this.engine.startRound();
    this._dealLoop();
  },

  backLobby: function () {
    this.setData({
      phase: 'lobby',
      showEndScreen: false,
      reviewText: '',
      showActionBar: false,
      canSelectCards: false,
      selectedCount: 0,
    });
    this._clearAllTimers();
    this.engine.resetState();
  },

  // ══════════════════════════════════════════
  //  大厅设置与规则
  // ══════════════════════════════════════════

  showRules: function () {
    this.setData({ showRules: true });
  },

  hideRules: function () {
    this.setData({ showRules: false });
  },

  toggleMuted: function () {
    var m = !Audio.getMuted();
    Audio.setMuted(m);
    this.setData({ muted: m });
    if (!m) Audio.SFX.pick();
  },

  setupReview: function () {
    var self = this;
    wx.showModal({
      title: '复盘服务地址',
      editable: true,
      placeholderText: 'https://your-api.example.com/review',
      content: this.reviewApi || '',
      success: function (res) {
        if (res.confirm && res.content && res.content.trim()) {
          self.reviewApi = res.content.trim();
          try { wx.setStorageSync('erbs_review_api', self.reviewApi); } catch (e) {}
          self.toast('复盘地址已保存', 'tgreen');
        }
      },
    });
  },

  doReview: function () {
    if (!this.reviewApi) {
      this.toast('未配置复盘服务，正在打开设置', 'tred');
      this.setupReview();
      return;
    }
    if (this.data.reviewLoading || !this.engine.recap) return;
    this.setData({ reviewLoading: true });
    var self = this;
    wx.request({
      url: this.reviewApi,
      method: 'POST',
      data: { recap: this.engine.recap, rules: 'erbs' },
      timeout: 60000,
      success: function (res) {
        var d = res.data || {};
        var text = d.text || d.review || '复盘服务返回异常';
        self.setData({ reviewLoading: false, reviewText: text });
      },
      fail: function () {
        self.setData({ reviewLoading: false });
        self.toast('复盘请求失败，请检查服务地址/网络', 'tred');
      },
    });
  },

  // ══════════════════════════════════════════
  //  同步函数（引擎状态 → data）
  // ══════════════════════════════════════════

  _buildMyHandView: function () {
    var curHint = this.hintList.length
      ? this.hintList[(this.hintIdx - 1 + this.hintList.length) % this.hintList.length]
      : null;
    return this.engine.G.hands[0].map(function (c, index) {
      var selected = this.sel.indexOf(c.uid) >= 0;
      return {
        uid: c.uid,
        suit: c.suit,
        rank: c.rank,
        joker: c.joker,
        jokerType: c.jokerType,
        selected: selected,
        hintHighlight: !!(curHint && curHint.some(function (x) { return x.uid === c.uid; })),
        zIndex: selected ? 1000 + index : index + 1,
        ariaLabel: this._cardKey(c),
      };
    }.bind(this));
  },

  _syncMyHand: function () {
    var myHand = this._buildMyHandView();
    var selectedCount = myHand.reduce(function (n, c) { return n + (c.selected ? 1 : 0); }, 0);
    this.setData({ myHand: myHand, selectedCount: selectedCount });
  },

  _syncAllHands: function () {
    var G = this.engine.G;
    var players = this.data.players.map(function (p, i) {
      var hc = G.hands[i].length;
      return {
        name: p.name,
        score: G.scores[i],
        handCount: hc,
        active: p.active,
        rolePill: p.rolePill,
        rolePillClass: p.rolePillClass,
        handCards: i === 0 ? [] : G.hands[i].map(function (c) {
          return { uid: c.uid, suit: c.suit, rank: c.rank, joker: c.joker };
        }),
      };
    }.bind(this));
    this.setData({ players: players });
    this._syncMyHand();
  },

  _addCardToHand: function (seat, card) {
    if (seat === 0) {
      var upd = { myHand: this._buildMyHandView(), selectedCount: 0 };
      upd['players[0].handCount'] = this.engine.G.hands[0].length;
      this.setData(upd);
    } else {
      var handCards = this.data.players[seat].handCards.concat([
        { uid: card.uid, suit: card.suit, rank: card.rank, joker: card.joker },
      ]);
      var updates = {};
      updates['players[' + seat + '].handCards'] = handCards;
      updates['players[' + seat + '].handCount'] = this.engine.G.hands[seat].length;
      this.setData(updates);
    }
  },

  _updateHandDisplay: function (seat) {
    var G = this.engine.G;
    if (seat === 0) {
      this._syncMyHand();
      this.setData({ 'players[0].handCount': G.hands[0].length });
      return;
    }
    var handCards = G.hands[seat].map(function (c) {
      return { uid: c.uid, suit: c.suit, rank: c.rank, joker: c.joker };
    });
    var updates = {};
    updates['players[' + seat + '].handCount'] = G.hands[seat].length;
    updates['players[' + seat + '].handCards'] = handCards;
    this.setData(updates);
  },

  _showSubPlay: function (seat, cards) {
    var sp = this.data.subPlays.filter(function (s) { return s.seat !== seat; });
    sp.push({ seat: seat, pos: SEAT_POS[seat], cards: cards });
    var roundScore = sp.reduce(function (sum, play) {
      return sum + totalScore(play.cards);
    }, 0);
    this.setData({ subPlays: sp, roundScore: roundScore });
  },

  _updateScoreUI: function () {
    var G = this.engine.G;
    var updates = {};
    for (var i = 0; i < 4; i++) {
      updates['players[' + i + '].score'] = G.scores[i];
    }
    updates.humanScore = G.scores[0];
    updates.cumScore = this.cumScores[0];
    updates.cumScoreText = this._fmtDelta(this.cumScores[0]);
    this.setData(updates);
  },

  // ══════════════════════════════════════════
  //  UI 工具函数
  // ══════════════════════════════════════════

  toast: function (msg, dur, cls) {
    if (typeof dur === 'string') { cls = dur; dur = 2000; }
    dur = dur || 2000;
    var id = ++this.toastId;
    var toasts = this.data.toasts.concat({ id: id, text: msg, cls: cls || '', out: false });
    this.setData({ toasts: toasts });
    var self = this;
    setTimeout(function () {
      var ts = self.data.toasts.map(function (t) { return t.id === id ? { id: t.id, text: t.text, cls: t.cls, out: true } : t; });
      self.setData({ toasts: ts });
      setTimeout(function () {
        self.setData({ toasts: self.data.toasts.filter(function (t) { return t.id !== id; }) });
      }, 220);
    }, dur);
  },

  _setActiveDot: function (seat) {
    var updates = {};
    for (var i = 0; i < 4; i++) {
      updates['players[' + i + '].active'] = (i === seat);
    }
    this.setData(updates);
  },

  _showRolePill: function (seat, text, cls) {
    var updates = {};
    updates['players[' + seat + '].rolePill'] = text;
    updates['players[' + seat + '].rolePillClass'] = cls;
    this.setData(updates);
  },

  _shakeHand: function () {
    wx.vibrateShort && wx.vibrateShort({ type: 'light' });
    var self = this;
    this.setData({ handShake: true });
    this._setTimer(T_SHAKE, function () { self.setData({ handShake: false }); }, 320);
  },

  _cardKey: function (c) {
    if (c.joker) return c.jokerType === 'big' ? '大王' : '小王';
    return c.suit + c.rank;
  },

  _fmtDelta: function (v) {
    if (v === 0) return '±0';
    return (v >= 0 ? '+' : '') + v;
  },
});
