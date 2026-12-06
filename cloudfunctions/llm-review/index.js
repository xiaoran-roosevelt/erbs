/**
 * 云函数：LLM 复盘点评
 * 部署到微信云开发后，配环境变量：
 *   LLM_API_KEY   必填，LLM 服务商 API Key（如 DeepSeek/通义/OpenAI）
 *   LLM_BASE_URL  可选，默认 https://api.deepseek.com（OpenAI 兼容接口）
 *   LLM_MODEL     可选，默认 deepseek-chat
 * 前端在小程序「复盘设置」里填入该云函数的 HTTP 触发地址即可。
 */

const https = require('https');

const RULES = [
  '《二百四》规则简介：',
  '- 两副牌去掉 3/4/6，共 84 张，总分 240 分（5=5分，10/K/王牌=10分）',
  '- 主牌等级：大王 > 小王 > 所有10 > 所有2 > 副主花色牌',
  '- 牌型：单张、对子（两张完全相同的牌）、连队（2对及以上连续对子）',
  '- 领出定牌型；跟牌须同花色同牌型；无同花色可出主牌压，或填牌（有非分值牌时不能主动填分）',
  '- 每局结束各人得分减 60 计入累计账',
].join('\n');

function formatRecap(recap) {
  let s = '第' + recap.round + '局。你的手牌：' + (recap.myHand || []).join(' ') + '\n';
  for (const ev of recap.events || []) {
    if (ev[0] === 'shout') s += ev[1] + ' 喊 ' + ev[2] + ' 副主\n';
    else if (ev[0] === 'reverse') s += ev[1] + ' 反牌：' + ev[2] + '\n';
    else if (ev[0] === 'play') {
      const cards = Array.isArray(ev[2]) ? ev[2].join(' ') : String(ev[2] == null ? '' : ev[2]);
      s += ev[1] + ' 出 [' + cards + ']\n';
    }
    else if (ev[0] === 'trick') s += '→ ' + ev[1] + ' 赢得本轮 +' + ev[2] + '分\n';
    else if (ev[0] === 'end') {
      const sc = Array.isArray(ev[1]) ? ev[1].join('/') : String(ev[1] == null ? '' : ev[1]);
      s += '本局得分（你/AI一/AI二/AI三）：' + sc + '\n';
    }
  }
  return s;
}

exports.main = async (event) => {
  const apiKey = process.env.LLM_API_KEY;
  if (!apiKey) return { text: '服务端未配置 LLM_API_KEY。本地模式请编辑 tools/.review-server.env；云端请在云函数环境变量中设置。' };

  const baseUrl = (process.env.LLM_BASE_URL || 'https://api.deepseek.com').replace(/\/$/, '');
  const model = process.env.LLM_MODEL || 'deepseek-chat';

  const recap = event.recap || {};
  const userMsg = RULES + '\n\n本局牌谱：\n' + formatRecap(recap) +
    '\n请从人类玩家「你」的视角点评本局：指出 1-2 个关键好手或失误，并给出一条下局建议。120 字以内，直接输出点评正文。';

  const body = JSON.stringify({
    model: model,
    messages: [
      { role: 'system', content: '你是《二百四》扑克牌游戏的专业复盘教练，点评精炼、具体、有建设性。' },
      { role: 'user', content: userMsg },
    ],
    max_tokens: 500,
    temperature: 0.6,
  });

  const resp = await new Promise((resolve, reject) => {
    let u;
    try { u = new URL(baseUrl + '/chat/completions'); }
    catch (e) { reject(new Error('LLM_BASE_URL 无效: ' + baseUrl)); return; }
    const req = https.request({
      hostname: u.hostname,
      path: u.pathname + u.search,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + apiKey,
        'Content-Length': Buffer.byteLength(body),
      },
      timeout: 50000,
    }, (res) => {
      let data = '';
      res.on('data', (ch) => { data += ch; });
      res.on('end', () => resolve({ status: res.statusCode, data: data }));
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(new Error('请求超时')); });
    req.write(body);
    req.end();
  }).catch((e) => ({ status: 0, data: String(e && e.message || e) }));

  if (resp.status !== 200) {
    return { text: 'LLM 服务返回错误（' + resp.status + '）：' + resp.data.slice(0, 200) };
  }
  try {
    const json = JSON.parse(resp.data);
    const content = json.choices && json.choices[0] && json.choices[0].message
      && json.choices[0].message.content;
    return { text: content || '模型返回为空' };
  } catch (e) {
    return { text: '解析模型响应失败' };
  }
};
