# llm-review 复盘服务

给《二百四》小程序提供「AI 复盘」能力：局后把牌谱发给 LLM，返回一句点评。

## 本地运行（开发阶段，当前使用方式）

无需云开发环境，直接复用云函数逻辑跑本地 HTTP 服务：

```bash
# 1. 复制模板并填入 DeepSeek API Key
cp tools/.review-server.env.example tools/.review-server.env   # 编辑填 key

# 2. 启动服务（默认 8787 端口）
node tools/review-server.js
```

- 小程序「大厅 → 复盘设置」填入 `http://127.0.0.1:8787/review`
- 微信开发者工具需勾选「详情 → 本地设置 → 不校验合法域名」
- 仅开发者工具内可用（127.0.0.1）；真机/发布需部署云端（见下）

## 部署（微信云开发，真机/发布用）

1. 在微信开发者工具中开通云开发，把 `cloudfunctions` 设为云函数根目录（`project.config.json` 已配 `cloudfunctionRoot`）
2. 上传部署 `llm-review` 云函数
3. 在云开发控制台 → 云函数 → llm-review → 配置 → 环境变量，设置：
   - `LLM_API_KEY`：LLM 服务商的 API Key（必填）
   - `LLM_BASE_URL`：OpenAI 兼容接口地址，默认 `https://api.deepseek.com`
   - `LLM_MODEL`：模型名，默认 `deepseek-chat`
4. 创建 HTTP 触发路径（如 `/review`），得到形如
   `https://你的环境ID.service.tcloudbase.com/review` 的地址
5. 在小程序「大厅 → 复盘设置」里填入该地址并保存（需在小程序后台把该域名加入 request 合法域名，开发阶段可在开发者工具勾选「不校验合法域名」）
6. 对局结束后点「AI 复盘」即可

## 部署到自有服务器（可选）

本目录代码是零依赖 Node 脚本，也可以用 Express 包一层：

```js
const fn = require('./index');
app.post('/review', async (req, res) => {
  const r = await fn.main(req.body);
  res.json(r);
});
```

环境变量配置同上。

## 请求/响应格式

- 请求：`POST { recap: { round, myHand, events } }`（由小程序自动生成）
- 响应：`{ text: '点评正文' }`

支持任何 OpenAI 兼容接口（DeepSeek / 通义千问 / Kimi / OpenAI 等），换 `LLM_BASE_URL` + `LLM_MODEL` 即可。
