/**
 * TranscriptAll — servidor local estático (sem dependências).
 *
 * Uso:
 *   npm start            → sobe o servidor e abre o navegador
 *   node server.js       → idem
 *   node server.js --no-open   → não abre o navegador
 *   PORT=9000 node server.js   → outra porta
 *
 * O servidor existe porque o navegador exige um contexto seguro (http://localhost)
 * para capturar áudio e rodar WebGPU/Worklets.
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 8787;
const SHOULD_OPEN = !process.argv.includes('--no-open');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.wav': 'audio/wav',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
};

function send(res, status, body, type = 'text/plain; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': type, 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

const server = http.createServer((req, res) => {
  try {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    let pathname = decodeURIComponent(url.pathname);
    if (pathname.endsWith('/')) pathname += 'index.html';

    const filePath = path.normalize(path.join(ROOT, pathname));
    if (filePath !== ROOT && !filePath.startsWith(ROOT + path.sep)) {
      send(res, 403, 'Proibido');
      return;
    }

    let stat;
    try {
      stat = fs.statSync(filePath);
    } catch {
      send(res, 404, 'Não encontrado');
      return;
    }

    if (stat.isDirectory()) {
      send(res, 404, 'Não encontrado');
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] ?? 'application/octet-stream',
      'Content-Length': stat.size,
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    });

    const stream = fs.createReadStream(filePath);
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  } catch (error) {
    if (!res.headersSent) send(res, 500, 'Erro interno do servidor');
    console.error(error);
  }
});

server.listen(PORT, '127.0.0.1', () => {
  const address = `http://localhost:${PORT}`;
  console.log('');
  console.log('  ┌──────────────────────────────────────────────┐');
  console.log('  │  TranscriptAll — transcrição em tempo real   │');
  console.log('  └──────────────────────────────────────────────┘');
  console.log(`  ▸ Servidor local: ${address}`);
  console.log('  ▸ Pressione Ctrl+C para encerrar.');
  console.log('');

  if (SHOULD_OPEN) openBrowser(address);
});

function openBrowser(url) {
  const [command, args] =
    process.platform === 'win32'
      ? ['cmd', ['/c', 'start', '', url]]
      : process.platform === 'darwin'
        ? ['open', [url]]
        : ['xdg-open', [url]];

  try {
    const child = spawn(command, args, { detached: true, stdio: 'ignore' });
    child.on('error', () => {
      console.log(`  ▸ Abra manualmente: ${url}`);
    });
    child.unref();
  } catch {
    console.log(`  ▸ Abra manualmente: ${url}`);
  }
}
