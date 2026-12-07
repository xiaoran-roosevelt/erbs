/**
 * pages/game — 视图层
 * 职责：订阅引擎事件 → 同步展示数据 → 控制游戏节奏（发牌间隔/AI 拟人延迟/倒计时）。
 * 所有游戏规则与流程判断都在 engine/ 与 core/ 中，本文件不含规则逻辑。
 */

const { GameEngine } = require('../../engine/game-engine');
const ai = require('../../engine/ai-player');
// 注意：小程序模块系统不支持目录 require（无 Node 的 index.js 解析），必须写全路径
const { buildHints, revBeats, findPairs, totalScore, PNAME, cardLabel } = require('../../core/index.js');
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
  logApi: '',
  trace: null,
  _traceT0: {},
  _roundStartTs: 0,
  _trickNo: 0,
  _lastBlockedTap: 0,

  // ══════════════════════════════════════════
  //  生命周期
  // ══════════════════════════════════════════

  onLoad: function () {
    Audio.initMuted();
    try { this.reviewApi = wx.getStorageSync('erbs_review_api') || ''; } catch (e) {}
    try { this.logApi = wx.getStorageSync('erbs_log_api') || ''; } catch (e) {}
    // 补传上次未成功上传的日志
    if (this.logApi) {
      try {
        var pending = wx.getStorageSync('erbs_log_pending') || [];
        if (pending && pending.length) this._uploadPending(pending);
      } catch (e) {}
    }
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
    // 面板不阻塞发牌；仅当发牌链与 AI 拟人延迟定时器都缺失时续发
    if (this.engine && this.engine.phase === 'deal' && !this.timers[T_DEAL] && !this.timers[T_SHOUT]) {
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
      self._trickNo = 0;
      self._traceT0 = {};
      self._traceInit();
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
      self._tracePush('deal', { seat: ev.seat, card: cardLabel(ev.card) });
      self._onDealCard(ev);
    });

    engine.on('deal-done', function (ev) {
      self._tracePush('deal-done', { hands: self._traceHands() });
      self._syncAllHands();
      if (ev.shouter < 0) self._startShoutCountdown();
    });

    engine.on('shout', function (ev) {
      var G = engine.G;
      self._tracePush('shout', { seat: ev.seat, suit: ev.suit });
      self.setData({ subSuitDisplay: ev.suit, subSuitGold: true, showShoutPanel: false, showCountdown: false });
      self._clearTimer(T_CD);
      self._showRolePill(ev.seat, '喊牌', 'rp-shout');
      self.toast(PNAME[ev.seat] + ' 喊了 ' + ev.suit + ' 副主！', 2200, 'tgold');
      Audio.SFX.shout();
      self.setData({ statusText: '进入反牌阶段，' + PNAME[ev.seat] + ' 喊牌' });
    });

    engine.on('shout-phase-done', function () {
      self._tracePush('shout-done', { sub: null });
      self.setData({ phase: 'play' });
      self.toast('打正主！', 1800, 'tgold');
      Audio.SFX.shout();
    });

    engine.on('reverse-turn', function (ev) {
      self._tracePush('rev-turn', { seat: ev.seat, isShouter: ev.isShouter });
      if (ev.seat === 0) {
        self._showRevPanel();
      } else {
        self.setData({ statusText: PNAME[ev.seat] + ' 考虑反牌...' });
        self._setTimer(T_REV, function () { self._aiRevStep(ev.seat); }, 500 + Math.random() * 500);
      }
    });

    engine.on('reverse', function (ev) {
      var G = engine.G;
      self._tracePush('rev', { seat: ev.seat, key: ev.key, isJoker: ev.isJoker });
      self.setData({
        subSuitDisplay: ev.isJoker ? '正主' : ev.key,
        subSuitGold: !ev.isJoker,
      });
      self._syncAllHands();
      self._showRolePill(ev.seat, '反牌', 'rp-rev');
      self.toast(ev.isJoker ? PNAME[ev.seat] + ' 王对反牌，反牌结束！' : PNAME[ev.seat] + ' 反了' + ev.key + '10！', 1800, 'tgold');
      Audio.SFX.shout();
    });

    engine.on('reverse-pass', function (ev) {
      self._tracePush('rev-pass', { seat: ev.seat });
    });

    engine.on('reverse-done', function (ev) {
      var G = engine.G;
      self._tracePush('rev-done', { sub: ev.sub, revWinner: ev.revWinner });
      self.setData({
        phase: 'play',
        showRevPanel: false,
        statusText: ev.sub ? '副主：' + ev.sub + ' · ' + PNAME[ev.revWinner] + ' 首出'
                           : '打正主 · ' + PNAME[ev.revWinner] + ' 首出',
      });
      self._setTimer(T_PLAY, function () { self.engine.startPlay(); }, 600);
    });

    engine.on('trick-begin', function (ev) {
      var G = engine.G;
      self._trickNo++;
      self._tracePush('trick-begin', { leader: ev.leader, no: self._trickNo });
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
      self._traceT0[ev.seat] = Date.now();
      self._tracePush('turn', { seat: ev.seat, isLeader: ev.isLeader, trick: self._trickNo });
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
      self._tracePush('play', {
        seat: ev.seat,
        cards: ev.cards.map(cardLabel),
        ms: Date.now() - (self._traceT0[ev.seat] || Date.now()),
        trick: self._trickNo,
      });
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
      self._tracePush('trick-end', { winner: ev.winner, gained: ev.gained, hands: self._traceHands() });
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
      self._tracePush('end', { scores: ev.scores, deltas: ev.deltas, highSeat: ev.highSeat });
      if (self.trace) {
        var G = engine.G;
        self.trace.sub = G.sub;
        self.trace.shouter = G.shouter;
        self.trace.revWinner = G.revWinner;
        self.trace.finalHands = self._traceHands();
        self._flushTrace();
      }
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
    // AI 拟人延迟暂停中：由 T_SHOUT 回调继续
    if (this._dealPaused) return;
    var self = this;
    this.timers[T_DEAL] = setTimeout(function () { self._dealLoop(); }, self._dealDelay());
  },

  /**
   * 发牌节奏：有人喊牌后加快（65ms → 30ms/张）
   */
  _dealDelay: function () {
    return this.engine.G.shouter >= 0 ? 30 : 65;
  },

  /**
   * 发到一张牌：更新手牌展示。
   * 先拿先喊：AI 拿到 10 拟人延迟 1.5~2.5s 后喊牌（期间暂停发牌）；
   * 人类拿到 10 只弹/更新喊牌面板（不阻塞发牌，新花色自动新增选项）。
   */
  _onDealCard: function (ev) {
    var engine = this.engine;
    var G = engine.G;
    this._addCardToHand(ev.seat, ev.card);
    if (G.dealIdx % 2 === 0) Audio.SFX.deal();

    if (G.shouter < 0 && !ev.card.joker && ev.card.rank === '10') {
      if (ev.seat === 0) {
        // 人类拿到 10：弹出/更新喊牌面板（不阻塞发牌）
        this._refreshShoutPanel();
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
  },

  humanPassShout: function () {
    if (this.engine.G.shouter >= 0) return;
    this._tracePush('shout-pass', { seat: 0, duringDeal: this.engine.G.phase === 'deal' });
    this.setData({ showShoutPanel: false, showCountdown: false });
    this._clearTimer(T_CD);
    // 发牌中放弃：仅关闭面板，发牌继续（再拿到新 10 会再次弹面板）
    if (this.engine.G.phase !== 'deal') {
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
    this._tracePush('think', { seat: seat, ms: ms, trick: this._trickNo });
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

    var card = null;
    for (var j = 0; j < G.hands[0].length; j++) {
      if (G.hands[0][j].uid === uid) { card = G.hands[0][j]; break; }
    }
    if (!card) return;

    Audio.SFX.pick();
    this.hintList = [];
    this.hintIdx = 0;
    var i = this.sel.indexOf(uid);
    if (i >= 0) this.sel.splice(i, 1);
    else this.sel.push(uid);
    this._tracePush('sel', { card: cardLabel(card), on: i < 0, trick: this._trickNo });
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
      this._tracePush('reject', { cards: cards.map(cardLabel), err: res.err, trick: this._trickNo });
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
    this._tracePush('hint', { cards: this.hintList[this.hintIdx].map(cardLabel), trick: this._trickNo });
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

  setupLog: function () {
    var self = this;
    wx.showModal({
      title: '牌局日志地址',
      editable: true,
      placeholderText: 'http://127.0.0.1:8787/log',
      content: this.logApi || '',
      success: function (res) {
        if (res.confirm && res.content && res.content.trim()) {
          self.logApi = res.content.trim();
          try { wx.setStorageSync('erbs_log_api', self.logApi); } catch (e) {}
          self.toast('日志地址已保存', 'tgreen');
        }
      },
    });
  },

  // ══════════════════════════════════════════
  //  牌局日志追踪（AI 训练数据 / 问题反馈）
  // ══════════════════════════════════════════

  _traceInit: function () {
    this._roundStartTs = Date.now();
    this.trace = { ver: 1, ts: new Date().toISOString(), round: this.engine.round, events: [] };
  },

  _tracePush: function (type, data) {
    if (!this.trace) return;
    var ev = { t: Date.now() - this._roundStartTs, type: type };
    for (var k in (data || {})) ev[k] = data[k];
    this.trace.events.push(ev);
  },

  _traceHands: function () {
    return this.engine.G.hands.map(function (h) { return h.map(cardLabel); });
  },

  /**
   * 局末落盘 + 上传：本地始终保存最近一局；配置了日志地址则 POST 上传，
   * 失败进入待传队列（下次启动或下局结束时补传）。
   */
  _flushTrace: function () {
    if (!this.trace || !this.trace.events.length) return;
    try { wx.setStorageSync('erbs_log_last', this.trace); } catch (e) {}
    if (!this.logApi) return;
    var pending = [];
    try { pending = wx.getStorageSync('erbs_log_pending') || []; } catch (e) {}
    pending.push(this.trace);
    if (pending.length > 20) pending = pending.slice(-20);
    this._uploadPending(pending);
  },

  _uploadPending: function (pending) {
    if (!this.logApi || !pending || !pending.length) return;
    var keep = pending.slice(-20);
    wx.request({
      url: this.logApi,
      method: 'POST',
      data: { traces: pending },
      timeout: 10000,
      success: function (res) {
        // 严格校验：2xx 且服务端确认 ok 才算成功（404/旧服务等响应不能吞掉队列）
        var okUpload = res && res.statusCode >= 200 && res.statusCode < 300 &&
          res.data && res.data.ok === true;
        if (okUpload) {
          try { wx.setStorageSync('erbs_log_pending', []); } catch (e) {}
        } else {
          try { wx.setStorageSync('erbs_log_pending', keep); } catch (e) {}
        }
      },
      fail: function () {
        try { wx.setStorageSync('erbs_log_pending', keep); } catch (e) {}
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
