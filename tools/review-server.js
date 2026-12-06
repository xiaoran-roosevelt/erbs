/**
 * 本地复盘服务：复用 llm-review 云函数逻辑，跑在本地 HTTP 服务上（开发阶段用）
 *
 * 用法：node tools/review-server.js [端口]
 * 配置：环境变量 LLM_API_KEY / LLM_BASE_URL / LLM_MODEL，
 *      或 tools/.review-server.env 文件（KEY=VALUE 每行，不提交 git）
 * 前端：大厅「复盘设置」填入 http://127.0.0.1:8787/review
 *      开发者工具需勾选「详情 → 本地设置 → 不校验合法域名」
 */

const http = require('http');
const fs = require('fs');
const path = require('path');

// ── 读取 .env 文件（已存在的环境变量优先） ──
function loadEnvFile() {
  const p = path.join(__dirname, '.review-server.env');
  if (!fs.existsSync(p)) return;
  const lines = fs.readFileSync(p, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
}
loadEnvFile();

const review = require('../cloudfunctions/llm-review/index.js');

const PORT = Number(process.argv[2]) || 8787;

const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
  if (req.method !== 'POST' || req.url.split('?')[0] !== '/review') {
    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ text: '仅支持 POST /review' }));
    return;
  }

  let body = '';
  req.on('data', (c) => {
    body += c;
    if (body.length > 1e6) req.destroy();
  });
  req.on('end', async () => {
    try {
      const event = JSON.parse(body || '{}');
      const result = await review.main(event);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(result));
    } catch (e) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ text: '服务异常: ' + (e && e.message) }));
    }
  });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log('[review-server] 本地复盘服务: http://127.0.0.1:' + PORT + '/review');
  console.log('[review-server] LLM: ' + (process.env.LLM_BASE_URL || 'https://api.deepseek.com') +
    ' / ' + (process.env.LLM_MODEL || 'deepseek-chat'));
  console.log('[review-server] API Key: ' +
    (process.env.LLM_API_KEY ? '已配置' : '未配置！请编辑 tools/.review-server.env 填写 LLM_API_KEY'));
});
