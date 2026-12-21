import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';
import { RoomManager } from './roomManager.js';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

export interface ServerInstance {
  server: http.Server;
  wss: WebSocketServer;
  roomManager: RoomManager;
  port: number;
  close: () => Promise<void>;
}

export async function startNecronomiconServer(options?: {
  port?: number;
  host?: string;
  dataDir?: string | null;
  clientDistDir?: string;
}): Promise<ServerInstance> {
  const port = options?.port ?? Number(process.env.PORT || 3000);
  const host = options?.host ?? process.env.HOST ?? '0.0.0.0';
  const dataDir =
    options?.dataDir !== undefined
      ? options.dataDir
      : process.env.DATA_DIR || path.resolve(process.cwd(), 'data');
  const clientDistDir =
    options?.clientDistDir ??
    path.resolve(process.cwd(), 'dist/client');

  const roomManager = new RoomManager({ dataDir });

  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);

    if (req.method === 'GET' && reqUrl.pathname === '/api/health') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(
        JSON.stringify({
          ok: true,
          rooms: roomManager.getRoomCount(),
          uptime: Math.round(process.uptime()),
        })
      );
      return;
    }

    if (req.method === 'GET' && reqUrl.pathname.startsWith('/api/room/')) {
      const code = decodeURIComponent(reqUrl.pathname.slice('/api/room/'.length));
      const summary = roomManager.getPublicRoomSummary(code);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(summary));
      return;
    }

    // Serve built client static files when available
    if (fs.existsSync(clientDistDir)) {
      const relativePath =
        reqUrl.pathname === '/' ? 'index.html' : reqUrl.pathname.replace(/^\/+/, '');
      const resolvedPath = path.resolve(clientDistDir, relativePath);

      // Prevent directory traversal
      if (
        resolvedPath.startsWith(clientDistDir) &&
        fs.existsSync(resolvedPath) &&
        fs.statSync(resolvedPath).isFile()
      ) {
        const ext = path.extname(resolvedPath).toLowerCase();
        const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
        const cacheControl = reqUrl.pathname.startsWith('/assets/')
          ? 'public, max-age=31536000, immutable'
          : 'no-cache';
        res.writeHead(200, {
          'Content-Type': contentType,
          'Cache-Control': cacheControl,
        });
        fs.createReadStream(resolvedPath).pipe(res);
        return;
      }

      // SPA fallback to index.html
      const indexFile = path.join(clientDistDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-cache',
        });
        fs.createReadStream(indexFile).pipe(res);
        return;
      }
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Necronomicon API running. Run `npm run build` to serve static client assets.');
  });

  const wss = new WebSocketServer({ noServer: true });
  const aliveSockets = new WeakSet<WebSocket>();

  wss.on('connection', (ws) => {
    aliveSockets.add(ws);
    ws.on('pong', () => aliveSockets.add(ws));
    roomManager.handleConnection(ws);
  });

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!aliveSockets.has(ws)) {
        ws.terminate();
        continue;
      }
      aliveSockets.delete(ws);
      ws.ping();
    }
  }, 25_000);
  heartbeat.unref?.();

  server.on('upgrade', (request, socket, head) => {
    const reqUrl = new URL(
      request.url ?? '/',
      `http://${request.headers.host ?? 'localhost'}`
    );
    if (reqUrl.pathname === '/ws') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    } else {
      socket.destroy();
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve());
  });

  const address = server.address();
  const actualPort = typeof address === 'object' && address ? address.port : port;

  return {
    server,
    wss,
    roomManager,
    port: actualPort,
    close: async () => {
      clearInterval(heartbeat);
      roomManager.destroy();
      for (const client of wss.clients) {
        client.terminate();
      }
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

// Direct CLI execution entrypoint
const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  startNecronomiconServer()
    .then((inst) => {
      console.log(`Necronomicon server listening on http://0.0.0.0:${inst.port}`);
    })
    .catch((err) => {
      console.error('Failed to start Necronomicon server:', err);
      process.exit(1);
    });
}
