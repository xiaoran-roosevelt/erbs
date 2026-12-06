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
const requests = []; // wx.request 捕获
let requestRespond = { statusCode: 200, data: { ok: true } }; // 可配置的响应

global.wx = {
  getStorageSync(key) { return storage[key] !== undefined ? storage[key] : ''; },
  setStorageSync(key, val) { storage[key] = val; },
  getSystemInfoSync() { return { windowWidth: 812, windowHeight: 375 }; },
  vibrateShort() {},
  showModal() {},
  request(opts) {
    requests.push(opts);
    if (opts.success) opts.success(requestRespond);
  },
  createInnerAudioContext() {
    return { src: '', play() {}, stop() {}, destroy() {}, onEnded() {}, onStop() {}, onError() {} };
  },
};

let pageConfig = null;
global.Page = function (cfg) { pageConfig = cfg; };

// 即时定时器：全部同步执行（发牌链/倒计时/AI 拟人延迟即时触发）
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
  page.logApi = '';
  page.trace = null;
  page._traceT0 = {};
  page._roundStartTs = 0;
  page._trickNo = 0;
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

/** 构造一张测试牌 */
function mkCard(suit, rank, uid) { return { suit, rank, joker: false, uid }; }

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

test('发牌中人类拿到10：面板弹出且不阻塞发牌，新花色自动新增选项', () => {
  const page = makePage();
  page.onLoad();
  page.engine.startRound();
  page.engine.G.dealIdx = 40; // 模拟发牌中途
  const ten1 = { suit: '♥', rank: '10', joker: false, uid: 999901 };
  page.engine.G.hands[0].push(ten1);
  page._onDealCard({ seat: 0, card: ten1 });
  assert.strictEqual(page.data.showShoutPanel, true, '拿到10应弹出喊牌面板');
  assert.strictEqual(page.data.shoutSuits.length, 1);
  assert.strictEqual(page.data.shoutSuits[0].suit, '♥');
  assert.ok(!page._dealPaused, '人类喊牌面板不应阻塞发牌');
  // 再来一张不同花色的 10：新增选项
  const ten2 = { suit: '♠', rank: '10', joker: false, uid: 999902 };
  page.engine.G.hands[0].push(ten2);
  page._onDealCard({ seat: 0, card: ten2 });
  assert.strictEqual(page.data.shoutSuits.length, 2, '新花色应新增喊牌选项');
  assert.deepStrictEqual(page.data.shoutSuits.map(s => s.suit).sort(), ['♠', '♥']);
  // 喊牌：登记副主、面板关闭
  page.humanShout({ currentTarget: { dataset: { suit: '♠' } } });
  assert.strictEqual(page.engine.G.shouter, 0);
  assert.strictEqual(page.engine.G.sub, '♠');
  assert.strictEqual(page.data.showShoutPanel, false);
});

test('放弃喊牌：发牌中仅关面板，发牌结束后打正主开局', () => {
  const page = makePage();
  page.onLoad();
  page.engine.startRound();
  page.engine.G.dealIdx = 40;
  const ten = { suit: '♥', rank: '10', joker: false, uid: 999903 };
  page.engine.G.hands[0].push(ten);
  page._onDealCard({ seat: 0, card: ten });
  assert.strictEqual(page.data.showShoutPanel, true);
  // 发牌中放弃：仅关闭面板，不结束喊牌阶段
  page.humanPassShout();
  assert.strictEqual(page.data.showShoutPanel, false);
  assert.strictEqual(page.engine.phase, 'deal', '发牌中放弃不应结束喊牌');
  assert.strictEqual(page.engine.G.shouter, -1);
  // 发牌结束后放弃：打正主开局
  page.engine.G.phase = 'shout';
  page.humanPassShout();
  assert.strictEqual(page.engine.phase, 'play', '发牌已结束且放弃喊牌应打正主开局');
});

test('有人喊牌后发牌加速（65ms → 30ms）', () => {
  const page = makePage();
  page.onLoad();
  page.engine.startRound();
  assert.strictEqual(page._dealDelay(), 65);
  page.engine.shout(1, '♦'); // AI 喊牌（引擎不校验是否有10）
  assert.strictEqual(page._dealDelay(), 30, '有人喊牌后发牌应加快');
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

test('牌局日志：选牌与被拒出牌被记录（含错误文案与手牌快照）', () => {
  storage['erbs_log_api'] = '';
  storage['erbs_log_pending'] = [];
  const page = makePage();
  page.onLoad();
  page.engine.startRound();
  // 手动构造跟对子局面：领出 ♥8对，人类手牌有 1 张 ♥K
  const G = page.engine.G;
  G.phase = 'play';
  G.hands[0] = [mkCard('♥', 'K', 9001), mkCard('♠', '7', 9002), mkCard('♦', '9', 9003)];
  G.hands[1] = [mkCard('♣', '8', 9101), mkCard('♣', '9', 9102)];
  G.hands[2] = [mkCard('♠', 'Q', 9201)];
  G.hands[3] = [mkCard('♦', 'A', 9301)];
  G.roundCat = '♥';
  G.roundType = { type: 'pair', len: 1 };
  G.roundBestRank = 3;
  G.roundBestCatScore = 1;
  G.turnOrder = [1, 0, 2, 3];
  G.turnIdx = 1; // 座位1 已领出 ♥8对，轮到人类跟牌
  page._humanPlayTurn(false);

  // 选 1 张牌出牌 → 被拒（必须出2张）
  page.onCardTap({ currentTarget: { dataset: { uid: '9001' } } });
  page.doPlay();
  const selEv = page.trace.events.find(ev => ev.type === 'sel');
  assert.deepStrictEqual([selEv.card, selEv.on], ['♥K', true], '选牌事件应记录牌与动作');
  const rej = page.trace.events.find(ev => ev.type === 'reject');
  assert.ok(rej, '被拒出牌应记录');
  assert.deepStrictEqual(rej.cards, ['♥K']);
  assert.strictEqual(rej.err, '必须出2张');
  // 被拒后仍可继续：提示出牌应可打出
  page.doHint();
  assert.ok(page.sel.length > 0, '被拒后提示仍可用');
});

test('牌局日志：整局打通后上传到配置地址（含各家手牌快照）', () => {
  requests.length = 0;
  storage['erbs_log_api'] = 'http://127.0.0.1:8787/log';
  storage['erbs_log_pending'] = [];
  const page = makePage();
  page.onLoad();
  assert.strictEqual(page.logApi, 'http://127.0.0.1:8787/log', '日志地址应从缓存加载');
  page.startGame();

  let guard = 0;
  while (guard++ < 5000) {
    const st = driveToHuman(page);
    if (st === 'end') break;
    assert.strictEqual(st, 'human');
    page.doHint();
    assert.ok(page.sel.length > 0, '提示应给出可选牌');
    page.doPlay();
  }

  assert.ok(guard < 5000, '应在有限步内结束');
  assert.strictEqual(page.engine.phase, 'end');
  // 事件类型齐全：发牌/喊牌/反牌/出牌/结算
  const types = new Set(page.trace.events.map(ev => ev.type));
  for (const t of ['deal', 'deal-done', 'trick-begin', 'turn', 'play', 'trick-end', 'end'])
    assert.ok(types.has(t), '缺少事件 ' + t);
  const te = page.trace.events.find(ev => ev.type === 'trick-end');
  assert.strictEqual(te.hands.length, 4, '每轮结束应有 4 家剩余手牌快照');
  for (const h of te.hands) assert.ok(Array.isArray(h), '手牌快照应为牌面数组');
  // 局末信息齐全
  assert.ok(page.trace.sub !== undefined && page.trace.revWinner !== undefined);
  assert.strictEqual(page.trace.finalHands.length, 4);
  assert.strictEqual(page.trace.round, page.engine.round);
  // 已上传
  const up = requests.find(r => r.url === 'http://127.0.0.1:8787/log');
  assert.ok(up, '局末应上传日志');
  assert.strictEqual(up.method, 'POST');
  assert.strictEqual(up.data.traces.length, 1);
  assert.strictEqual(up.data.traces[0].events.length, page.trace.events.length);
  assert.strictEqual(storage['erbs_log_pending'].length, 0, '上传成功后待传队列应清空');
  // 本地保存最近一局
  assert.ok(storage['erbs_log_last'] && storage['erbs_log_last'].events.length > 0, '本地应保存最近一局');
});

test('牌局日志：上传被拒（404/旧服务）时待传队列保留，不吞数据', () => {
  requests.length = 0;
  storage['erbs_log_pending'] = [];
  const page = makePage();
  page.logApi = 'http://127.0.0.1:8787/log';
  const fakeTrace = { ver: 1, ts: 't', events: [{ t: 0, type: 'end' }] };

  // 旧服务响应（404 + 无 ok 字段）：不得清空队列
  const prevRespond = requestRespond;
  requestRespond = { statusCode: 404, data: { text: '仅支持 POST /review' } };
  try {
    page._uploadPending([fakeTrace]);
  } finally {
    requestRespond = prevRespond;
  }
  assert.strictEqual(storage['erbs_log_pending'].length, 1, '404 响应不得清空待传队列');

  // 正常 2xx ok 响应：清空队列
  page._uploadPending([fakeTrace]);
  assert.strictEqual(storage['erbs_log_pending'].length, 0, '2xx ok 响应应清空队列');
});
