import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { createPalClient, RequestError } from './lib/pal.mjs';

const localhost = '127.0.0.1';
const files = new Map([
  ['/', ['web/index.html', 'text/html; charset=utf-8']],
  ['/app.mjs', ['web/app.mjs', 'text/javascript; charset=utf-8']],
  ['/demo.mjs', ['web/demo.mjs', 'text/javascript; charset=utf-8']],
  ['/match.mjs', ['lib/match.mjs', 'text/javascript; charset=utf-8']],
  ['/style.css', ['web/style.css', 'text/css; charset=utf-8']],
]);
const actions = new Map([['/api/search', 'search'], ['/api/list', 'list'], ['/api/detail', 'detail']]);

function send(response, status, data) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(data));
}

async function readInput(request) {
  let body = '';
  for await (const buffer of request) {
    body += buffer.toString('latin1');
    if (body.length > 24_576) throw new RequestError(413, '请求文件过大。');
  }
  try {
    const input = JSON.parse(Buffer.from(body, 'latin1').toString('utf8'));
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error();
    return input;
  } catch {
    throw new RequestError(400, '请求必须是有效的 JSON 对象。');
  }
}

export function createApp(client = createPalClient()) {
  return createServer(async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' https://game.gtimg.cn; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    try {
      const { host, origin } = request.headers;
      const validHosts = ['127.0.0.1', 'localhost'].map(name => name + ':' + request.socket.localPort);
      if (!validHosts.includes(host)) throw new RequestError(403, '请从本机工具地址访问。');

      const path = request.url?.split('?', 1)[0];
      const asset = files.get(path);
      if (request.method === 'GET' && asset) {
        const [filename, contentType] = asset;
        const content = await readFile(new URL(filename, import.meta.url));
        response.writeHead(200, { 'Content-Type': contentType });
        response.end(content);
        return;
      }

      const action = actions.get(path);
      if (request.method !== 'POST' || !action) throw new RequestError(404, '页面不存在。');
      if (origin !== 'http://' + host) throw new RequestError(403, '请从本机工具页面发起查询。');
      if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] ?? '')) {
        throw new RequestError(415, '请求类型需为 application/json。');
      }

      const input = await readInput(request);
      send(response, 200, await client[action](input));
    } catch (error) {
      if (!response.destroyed) send(response, error instanceof RequestError ? error.status : 500, {
        error: error instanceof RequestError ? error.message : '本机工具处理请求失败，请重试。',
      });
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT || 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    process.stderr.write('PORT 必须是 1 到 65535 的整数。\n');
    process.exitCode = 1;
  } else {
    const app = createApp();
    app.on('error', () => {
      process.stderr.write('启动失败。请检查端口占用，或设置另一个 PORT。\n');
      process.exitCode = 1;
    });
    app.listen(port, localhost, () => {
      process.stdout.write('符文大乱斗复盘台 · http://' + localhost + ':' + port + '\n');
    });
  }
}
