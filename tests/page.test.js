/**
 * tests/page.test.js — 视图层测试（模拟小程序运行时）
 * 用 Page/wx mock 加载真实 pages/game/game.js：
 *   1. onLoad 初始化
 *   2. startGame 后到达人类回合，点击选牌/取消（string uid）
 *   3. 用「提示出牌」驱动完整一局直到结算
 * 即时定时器：所有 setTimeout 同步执行，发牌链/AI 延迟/倒计时即时触发。
 */

const { test } = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

// ── 全局 mock（必须在 require game.js 之前） ──
const storage = { erbs_muted: true }; // 静音跳过音效生成，加快测试

global.wx = {
  getStorageSync(key) { return storage[key] !== undefined ? storage[key] : ''; },
  setStorageSync(key, val) { storage[key] = val; },
  getSystemInfoSync() { return { windowWidth: 812, windowHeight: 375 }; },
  vibrateShort() {},
  showModal() {},
  request() {},
  createInnerAudioContext() {
    return { src: '', play() {}, stop() {}, destroy() {}, onEnded() {}, onStop() {}, onError() {} };
  },
};

let pageConfig = null;
global.Page = function (cfg) { pageConfig = cfg; };

// 即时定时器：全部同步执行（发牌链/倒计时/AI 拟人延迟即时触发）
const realSetTimeout = setTimeout;
global.setTimeout = function (fn) { fn(); return 1; };
global.clearTimeout = function () {};

require(path.join(__dirname, '..', 'pages', 'game', 'game.js'));

assert.ok(pageConfig, 'game.js 应注册 Page 配置');

/** 创建独立的页面实例（深拷贝 data，注入 setData 路径更新） */
function makePage() {
  const page = Object.assign({}, pageConfig);
  page.data = JSON.parse(JSON.stringify(pageConfig.data));
  page.timers = {};
  page.cumScores = [0, 0, 0, 0];
  page.sel = [];
  page.hintList = [];
  page.hintIdx = 0;
  page.toastId = 0;
  page.reviewApi = '';
  page._lastBlockedTap = 0;
  page._toasts = [];
  const origToast = page.toast;
  page.toast = function (msg, dur, cls) {
    page._toasts.push(String(msg));
    origToast.call(this, msg, dur, cls);
  };
  page.setData = function (updates) {
    for (const k of Object.keys(updates)) {
      const m = k.match(/^([A-Za-z_][\w]*)\[(\d+)\]\.(\w+)$/);
      if (m) this.data[m[1]][Number(m[2])][m[3]] = updates[k];
      else this.data[k] = updates[k];
    }
  };
  return page;
}

/**
 * 驱动游戏直到需要人类决策：
 *  - 处理喊牌/反牌面板（一律放弃，保证确定性）
 *  - 返回 'human'（轮到你出牌）或 'end'（本局结束）
 */
function driveToHuman(page) {
  let guard = 0;
  while (guard++ < 3000) {
    const phase = page.engine.phase;
    if (phase === 'end') return 'end';
    if (page.data.showShoutPanel) { page.humanPassShout(); continue; }
    if (page.data.showRevPanel) { page.humanRev({ currentTarget: { dataset: { key: 'pass' } } }); continue; }
    if (phase === 'play' && page.engine.currentSeat() === 0 && page.data.canSelectCards) return 'human';
    throw new Error('驱动停滞: phase=' + phase + ' seat=' + page.engine.currentSeat());
  }
  throw new Error('驱动超时');
}

test('页面加载：onLoad 创建引擎、进入大厅', () => {
  const page = makePage();
  page.onLoad();
  assert.strictEqual(page.data.phase, 'lobby');
  assert.ok(page.engine, '应创建 GameEngine');
  assert.strictEqual(page.data.muted, true);
  assert.strictEqual(page.data.isLandscape, true);
});

test('选牌交互：startGame 到达人类回合，点击选中/取消（string uid）', () => {  const page = makePage();
  page.onLoad();
  page.startGame(); // 即时定时器把发牌/喊牌/反牌/AI 出牌全部同步推进

  const st = driveToHuman(page);
  assert.strictEqual(st, 'human');
  assert.strictEqual(page.data.canSelectCards, true);
  const hand = page.engine.G.hands[0];
  assert.strictEqual(page.data.myHand.length, hand.length, '手牌展示与引擎一致');

  // WXML dataset 传来的是字符串 uid，onCardTap 需做 Number 归一
  const uidStr = String(hand[0].uid);
  page.onCardTap({ currentTarget: { dataset: { uid: uidStr } } });
  assert.strictEqual(page.data.selectedCount, 1);
  assert.strictEqual(page.sel.length, 1);
  assert.strictEqual(page.data.myHand.find(c => c.uid === hand[0].uid).selected, true);

  // 再点一次取消选中
  page.onCardTap({ currentTarget: { dataset: { uid: uidStr } } });
  assert.strictEqual(page.data.selectedCount, 0);
  assert.strictEqual(page.sel.length, 0);

  // 非本人回合点击无效
  page.data.canSelectCards = false;
  page.onCardTap({ currentTarget: { dataset: { uid: uidStr } } });
  assert.strictEqual(page.data.selectedCount, 0);
});

test('发牌中人类拿到10：暂停发牌弹出面板，喊牌登记副主', () => {
  // 用真实定时器验证「发牌暂停」这一可见行为
  global.setTimeout = realSetTimeout;
  try {
    const page = makePage();
    page.onLoad();
    page.engine.startRound();
    page.engine.G.dealIdx = 40; // 模拟发牌中途
    const ten = { suit: '♥', rank: '10', joker: false, uid: 999901 };
    page.engine.G.hands[0].push(ten);
    page._onDealCard({ seat: 0, card: ten });
    assert.strictEqual(page.data.showShoutPanel, true, '发牌中拿到10应立即弹出喊牌面板');
    assert.strictEqual(page.data.showCountdown, true, '应显示喊牌倒计时');
    assert.strictEqual(page._dealPaused, true, '发牌链应暂停');
    // 喊牌：登记副主、面板关闭（把 dealIdx 设满避免恢复发牌链跑真实定时器）
    page.engine.G.dealIdx = 84;
    page.humanShout({ currentTarget: { dataset: { suit: '♥' } } });
    assert.strictEqual(page.engine.G.shouter, 0);
    assert.strictEqual(page.engine.G.sub, '♥');
    assert.strictEqual(page.data.showShoutPanel, false);
    page._clearAllTimers();
  } finally {
    global.setTimeout = function (fn) { fn(); return 1; };
  }
});

test('发牌中放弃喊牌（发牌已结束时）：打正主开局', () => {
  global.setTimeout = realSetTimeout;
  try {
    const page = makePage();
    page.onLoad();
    page.engine.startRound();
    page.engine.G.dealIdx = 40;
    const ten = { suit: '♥', rank: '10', joker: false, uid: 999902 };
    page.engine.G.hands[0].push(ten);
    page._onDealCard({ seat: 0, card: ten });
    assert.strictEqual(page.data.showShoutPanel, true);
    // 暂停期间发牌已发完（dealIdx=84），此时放弃 → 直接打正主
    page.engine.G.dealIdx = 84;
    page.humanPassShout();
    assert.strictEqual(page.data.showShoutPanel, false);
    assert.strictEqual(page.engine.G.shouter, -1);
    assert.strictEqual(page.engine.phase, 'play', '发牌已结束且放弃喊牌应打正主开局');
    page._clearAllTimers();
  } finally {
    global.setTimeout = function (fn) { fn(); return 1; };
  }
});

test('整局打通：提示出牌驱动整局至结算，总分 240、累计账正确', () => {
  const page = makePage();
  page.onLoad();
  page.startGame();

  let guard = 0;
  while (guard++ < 5000) {
    const st = driveToHuman(page);
    if (st === 'end') break;
    assert.strictEqual(st, 'human');
    page.doHint();
    assert.ok(page.sel.length > 0, '提示应给出可选牌');
    page.doPlay();
    assert.strictEqual(
      page.sel.length, 0,
      '出牌成功后被 play 事件清空；近期提示: ' + JSON.stringify(page._toasts.slice(-3)) +
      ' phase=' + page.engine.phase + ' turnIdx=' + page.engine.G.turnIdx
    );
  }

  assert.ok(guard < 5000, '应在有限步内结束');
  assert.strictEqual(page.engine.phase, 'end');
  assert.strictEqual(page.data.phase, 'end');
  assert.strictEqual(page.data.showEndScreen, true);
  assert.strictEqual(page.data.endRows.length, 4);
  const sum = page.data.endRows.reduce((a, r) => a + r.score, 0);
  const trickSum = page.engine.recap.events.filter(ev => ev[0] === 'trick').reduce((a, ev) => a + ev[2], 0);
  assert.strictEqual(sum, trickSum, '入账总分等于各轮得分之和');
  assert.ok(sum <= 240 && sum > 0, '总分不超过 240（原版规则：有人先出完即结束，余牌不计分）');
  assert.strictEqual(page.cumScores[0], page.data.endRows[0].cum, '累计账与结算行一致');
  assert.ok(page.engine.recap.events.length > 0, '牌谱事件已记录');
});
