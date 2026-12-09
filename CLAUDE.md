# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 项目概述

《二百四》是一个四人捡分制扑克牌游戏，微信小程序实现。人类玩家 vs 3 个 AI。

> 原网页版（`erbs.html`）已归档于 git tag `v0.1-web`。

## 如何运行

在微信开发者工具中打开项目根目录，编译运行即可。无需安装依赖。

## 如何测试

```bash
npm test        # 等价于 node --test tests/core.test.js tests/engine.test.js tests/ai.test.js tests/page.test.js
```

- 全部测试基于 Node 内置 `node --test`，零依赖。
- `tests/helpers.js` 提供标准开局（`setupRound`）与整局模拟（`playFullGame`）等共享工具。
- `tests/page.test.js` 用 Page/wx mock + 即时定时器加载真实 `pages/game/game.js`，可把一整局（发牌→喊牌→反牌→出牌→结算）同步跑完。
- 测试目录与 `package.json` 已通过 `project.config.json` 的 `packOptions.ignore` 排除，不会打进小程序包。
- `tools/audit-diff.js` / `tools/audit-rules-diff.js`：对旧基线（`git show 247ebd7:utils/game-logic.js`）做差分审计，重构规则层后可用它们确认无意外回归。

## 项目结构（分层架构）

```
├── app.js / app.json / app.wxss   # 小程序入口、配置、全局样式
├── project.config.json            # 开发者工具配置（packOptions 排除 tests/tools 等）
├── package.json                   # 仅声明 npm test 脚本，小程序本身无 npm 依赖
├── RULES.md                       # 权威规则文档（完整、严谨版；规则实现以 core/rules.js 为准）
├── core/                          # 纯规则层（无副作用，Node 与小程序通用）
│   ├── card.js                    # 常量、分值、类别、权值、对子判定
│   ├── deck.js                    # 84 张牌组生成与洗牌
│   ├── hand.js                    # 排序、对子/连队查找、牌型识别、填牌
│   ├── rules.js                   # validatePlay 校验 / comparePlay 比较 / buildHints 提示
│   └── index.js                   # 统一出口
├── engine/                        # 决策与流程层（依赖 core，无 UI 依赖）
│   ├── game-engine.js             # 游戏流程状态机（EventEmitter 事件驱动）
│   ├── mc-simulator.js            # 蒙特卡洛推演（候选生成 + rollout 模拟）
│   └── ai-player.js               # AI 决策入口（喊牌/反牌/MC 出牌 + 贪心兜底）
├── pages/game/                    # 视图层（仅订阅引擎事件 → setData，不含规则逻辑）
│   ├── game.js                    # 页面逻辑：状态同步 + 节奏控制（发牌间隔/AI 拟人延迟）
│   ├── game.wxml                  # WXML 模板（四座位牌桌）
│   └── game.wxss                  # 页面样式（rpx 手机适配）
├── components/playing-card/       # 卡牌自定义组件（四种尺寸、正/背面、选中/提示态）
├── utils/
│   ├── audio.js                   # WAV 数据 URI 音效（实例池化 + 静音开关）
│   └── event-emitter.js           # 轻量事件订阅（小程序与 Node 通用）
├── tests/                         # node:test 测试套件（core/engine/ai/page 四层）
├── cloudfunctions/llm-review/     # LLM 复盘服务（本地跑 tools/review-server.js；云端部署见其 README）
└── tools/
    ├── review-server.js           # 本地复盘 HTTP 服务（POST /review 复盘 + POST /log 日志采集；开发阶段用）
    └── .review-server.env         # DeepSeek Key 等配置（gitignore 保护，不入库）
```

## 分层职责

| 层 | 文件 | 职责 | 禁止 |
| --- | --- | --- | --- |
| core | `core/*` | 纯规则函数 | 副作用、setData、定时器 |
| engine | `engine/game-engine.js` | 权威状态 G、phase 流转、事件发出 | UI、定时器（节奏由页面层控制） |
| engine | `engine/ai-player.js` + `mc-simulator.js` | AI 决策 | 同上 |
| view | `pages/game/game.js` | 订阅事件同步 data、拟人延迟、倒计时 | 规则判断 |

- 引擎同步步进：人类输入由页面直接调用引擎方法；AI 行动由页面 `setTimeout` 拟人延迟后调用。
- 引擎事件：`round-start / deal-card / deal-done / shout / shout-phase-done / reverse-turn / reverse / reverse-done / trick-begin / turn / play / trick-end / round-end`。
- AI 出牌兜底链（`ai-player.choosePlay`）：反牌对子首出 → MC 推演（候选已按 `validatePlay` 过滤）→ 贪心 → `buildHints` 提示（保证合法）。引擎拒绝 AI 出牌属防御路径，正常不应触发。

## AI 系统

- **实时出牌**：蒙特卡洛推演（`engine/mc-simulator.js` 中 `mcChoosePlay`）——对每个合法候选出牌，用随机策略（rollout）把剩余牌局模拟到结束，统计期望得分取最高。纯本地计算，每手 50-300ms，贪心策略（`ai-player.js` 中 `chooseGreedy`）兜底。
- **喊牌/反牌**：仍为简单规则（有10必喊、能反必反）。
- **LLM 复盘（可选）**：局后把牌谱（`recap`）POST 到用户配置的地址，云端 LLM 返回点评。前端入口：大厅「复盘设置」+ 结算屏「AI 复盘」。云函数参考实现见 `cloudfunctions/llm-review/`（需配 `LLM_API_KEY` 等环境变量）。

## 复盘牌谱格式

`this.recap = { round, myHand: ['♠A', ...], events: [...] }`，事件元组：
`['shout'|'reverse'|'play'|'trick'|'end', 玩家名, 参数]`

## 日志采集（牌局追踪，AI 训练数据 / 问题反馈）

页面层在每局记录 `page.trace = { ver, ts, round, sub, shouter, revWinner, finalHands, events: [...] }`，
事件 `{ t, type, ... }`（t = 距局开始的毫秒）：

- `deal {seat, card}` 每张发牌（保留发牌顺序，喊牌时机分析用）；`deal-done {hands}` 各家初始手牌
- `shout / shout-pass / shout-done / rev-turn / rev / rev-pass / rev-done` 喊牌反牌全程（引擎已补发 `reverse-pass` 事件）
- `trick-begin {leader, no} / turn {seat, isLeader, trick} / play {seat, cards, ms, trick}`（ms = 该座位本手耗时）
- `trick-end {winner, gained, hands}`（每轮结束各家剩余手牌快照）
- 人类操作：`sel {card, on}` 选/取消选牌、`hint {cards}` 用提示、`reject {cards, err}` 出牌被拒（含错误文案）
- `think {seat, ms}` AI 推演耗时；`end {scores, deltas, highSeat}` 结算

存储与上传（[pages/game/game.js](pages/game/game.js) 的 `_tracePush/_flushTrace/_uploadPending`）：

- 本地始终保存最近一局 `erbs_log_last`；大厅「日志设置」配置上传地址（storage `erbs_log_api`）
- 局末 POST `{ traces: [...] }` 到日志地址；失败进入待传队列 `erbs_log_pending`（≤20 局），下次启动/下局结束时补传
- 本地开发：`node tools/review-server.js` 提供 `POST /log`，逐局 JSONL 追加到 `tools/logs/erbs-YYYYMMDD.jsonl`（gitignore，不入库）；前端地址填 `http://127.0.0.1:8787/log`
- 正式环境可将日志地址指向云函数/自建服务入库（当前项目无云环境，JSONL 先落本地；后续可迁移 CloudBase 云开发数据库）

## 游戏规则概要

> 完整严谨的规则文档见 [RULES.md](RULES.md)。本节为开发速查摘要。

- **牌组**：两副标准扑克牌（去掉 3/4/6），共 84 张。大王×2、小王×2、普通牌 80 张
- **总分**：240 分。分牌：5=5分，10/K/王牌=10分
- **阶段流程**：发牌 → 喊牌（拿到10可喊副主花色，先拿先喊——发牌中人类拿到10即弹喊牌面板、不阻塞发牌、新花色自动新增选项；AI 拟人延迟 1.5~2.5s 喊牌；有人喊牌后发牌加速 65ms→30ms/张；发牌结束后无人喊则 15s（人类有10）/8s（无人有10）倒计时后打正主）→ 反牌（10对/王牌对反牌）→ 出牌（同步制，四人各出一手，胜者得分+领出）→ 结算
- **结束条件**：任意玩家手牌打空即结束本局（原版规则），余牌分值不计入
- **牌型**：单张、对子、连队（同花色或全主牌内的连续对子，跨花色不成连队）。主牌 > 副主花色 > 其他花色；副主模式下 副主10 > 其他10、副主2 > 其他2
- **跟牌约束**：须跟同花色同牌型；无同花色可出主牌压或垫牌——成型主牌是「出主」可自由出（含分值主牌），散出（fill）中非同花色的主牌属垫牌受分值约束，同花色被迫带出的分值牌不受限；**有分值必压**：本轮已有分值牌时，手上有能压过当前最大的出法（单张/对子/连队）必须出能压的牌，压不过时才允许垫牌/散出（防死锁）；垫牌时有非分值牌不能垫分值牌（以「可用非分值牌数量 ≥ 所垫分值牌数量」判断，避免无解死锁）；跟同花色（含主牌）时，若压不过当前最大且存在更优出法（能压过的牌，或可替换的非分值出法），不能主动出分值牌——单张看非分值单张/能压单张、成型对子/连队看非分值对子/连队或能压对子/连队、散出看未出的非分值散张（被迫带出的对子不受限）；**被迫垫分必须垫最小**：所有选择都垫分时，出的分值牌若可换成分值更小的同类合法出法（同分不强制）拒，被迫带出的对子不受限；对子多于连队要求时：能凑出连队则必须按连队出，凑不出连队则允许任选散出（防死锁，散出仍受反分值垫牌约束）；同花色对子数不超过连队对数时须全出（允许散出）；同花色不足张数时须出完全部同花色再补齐；手牌不足本轮要求张数时必须全出
- **AI 策略**：喊牌/反牌用规则（有10必喊、能反必反），出牌用蒙特卡洛推演（见「AI 系统」节）

## 数据流架构

**两层状态分离**：

- `engine.G`（JS 内部，不在 data 中）— 权威游戏状态，含完整牌对象数组，高频变化
- `this.data`（WXML 绑定）— 仅存展示数据（扁平化），通过 `setData` 增量更新

**同步方法**（`pages/game/game.js`）：

- `_syncMyHand()` — 重建 `myHand` 数组（含 selected/hintHighlight），每次选牌/提示时调用
- `_syncPlayerInfo(seat)` — 路径更新单个玩家的 score/handCount/active
- `_syncAllHands()` — 全量刷新（喊牌/反牌后调用）

**游戏逻辑函数**（`core/` 与 `engine/`）全部为纯计算，不涉及 `setData`。

## 关键数据结构

- **牌对象**：`{ suit, rank, joker, jokerType, uid }`
- **游戏状态 `G`**：`phase`, `hands`, `sub`, `shouter`, `revBest`, `revWinner`, `leader`, `roundCat`, `roundType`, `scores` 等
- **页面 data**：`players[]`（四人展示数据）、`myHand[]`（人类手牌）、`subPlays[]`（本轮出牌）、面板可见性标志

## 手机布局要点

- 使用 `rpx` 单位（750rpx = 屏宽）
- 人类手牌：牌 52×74rpx（playing-card medium 尺寸），命中槽 26rpx 宽（重叠 26rpx，末尾牌 52rpx 露全），横屏下一屏看全 21 张并铺满中列（20×26+52+10=582rpx = 中列可用宽），`<scroll-view scroll-x>` 水平滚动兜底；槽 z-index 从左到右递增（选中不抬高），选中牌只上浮、右半被右邻自然遮挡不挡右邻
- AI 手牌：32×48rpx（顶部）/ 48×32rpx（左右），纯装饰背面
- 中央出牌区：CSS Grid 2列布局
- 面板（喊牌/反牌/操作栏）：绝对定位浮层

## 修改注意事项

- **小程序模块系统不支持目录 require**（没有 Node 的 index.js 解析）：`require('../core')` 会按 `core.js` 文件解析而报错，必须写全路径 `require('../core/index.js')`。tests/ 与 tools/ 跑在 Node 下不受此限。
- 修改游戏规则：先改 `core/rules.js`（校验/比较/提示），必要时同步 `engine/`（AI 候选与兜底链）与 `core/hand.js`；流程变更改 `engine/game-engine.js`
- 每处规则修改应同步补 `tests/core.test.js`（规则单测）+ 视情况补 `tests/engine.test.js`（流程）——注意别让校验规则制造「无牌可出」的死锁（提示/AI 候选与校验必须用同一套规则）
- **每处规则/流程修改必须同步更新文档**：先实测确认新行为（`node -e` 验证边界情况），再更新 `RULES.md`（权威规则文档，连队边界、跟牌约束等细节处容易写错）与本文档「游戏规则概要」；测试名与实际断言必须一致。后续新增联网游戏等功能时同样保持文档同步
- 修改 UI 布局改 `game.wxml` + `game.wxss`；页面交互逻辑在 `pages/game/game.js`（视图层，不要放规则判断）
- `playing-card` 组件被手牌区、出牌展示区等多处复用，改组件时注意兼容四种 size
- AI 决策在 `engine/ai-player.js`（`choosePlay` 兜底链）与 `engine/mc-simulator.js`（候选生成与推演）
- 音效在首次播放时懒初始化（生成 WAV 数据 URI），之后缓存复用
- 计时器在 `onHide` 时清理，避免后台累积
- 改完必须跑 `npm test`（含随机整局模拟，能暴露概率性死锁）；真机/模拟器验证可用 miniprogram-automator（IDE 服务端口或 `cli auto --auto-port 9420`）
