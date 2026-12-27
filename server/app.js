import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server } from 'socket.io';
import { RoomManager, UserError } from './rooms.js';
import { ServerEnginePool } from './enginePool.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DIST_DIR = path.resolve(__dirname, '..', 'dist');

export function getLanUrls(port) {
  const urls = [];
  const interfaces = os.networkInterfaces();
  for (const entries of Object.values(interfaces)) {
    for (const entry of entries ?? []) {
      const isV4 = entry.family === 'IPv4' || entry.family === 4;
      if (!isV4 || entry.internal) continue;
      if (entry.address.startsWith('169.254.')) continue;
      urls.push(`http://${entry.address}:${port}`);
    }
  }
  const score = (url) => (url.includes('://192.168.') ? 0 : url.includes('://10.') ? 1 : /:\/\/172\.(1[6-9]|2\d|3[01])\./.test(url) ? 2 : 3);
  return [...new Set(urls)].sort((a, b) => score(a) - score(b));
}

function safeSummary(result) {
  if (!result || typeof result !== 'object') return {};
  if (Array.isArray(result)) return result;
  if (typeof result.roomId === 'string') {
    return typeof result.matched === 'boolean' ? { roomId: result.roomId, matched: result.matched } : { roomId: result.roomId };
  }
  if (result.players) return { roomId: result.id };
  if (result.room?.id) return { roomId: result.room.id };
  if (result.engine && typeof result.engine === 'object' && typeof result.engine.limit === 'number') return result.engine;
  if (result.source === 'server-engine') {
    return {
      source: 'server-engine',
      bestMove: typeof result.bestMove === 'string' ? result.bestMove : null,
      depth: Number(result.depth) || 0,
      scoreType: result.scoreType === 'cp' || result.scoreType === 'mate' ? result.scoreType : null,
      scoreValue: Number.isFinite(result.scoreValue) ? result.scoreValue : null,
      pv: Array.isArray(result.pv) ? result.pv.slice(0, 8).map(String) : [],
      servedMs: Math.max(0, Number(result.servedMs) || 0),
      searchMs: Math.max(0, Number(result.searchMs) || 0),
      // Whether the player's own Stockfish worker was running when the request was submitted.
      localBot: result.localBot === true,
    };
  }
  return {};
}

export function createGambitServer({ timerMs = 250, enginePool = null } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '32kb' }));

  const httpServer = http.createServer(app);
  const io = new Server(httpServer, {
    serveClient: false,
    pingInterval: 10_000,
    pingTimeout: 8_000,
    maxHttpBufferSize: 100_000,
  });
  const manager = new RoomManager(io);
  // Server-side Stockfish safety net (up to 500 queued calculations). Engines start lazily.
  const pool = enginePool ?? new ServerEnginePool();

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      name: 'gambit',
      version: '1.0.0',
      rooms: manager.rooms.size,
      engine: pool.stats(),
      now: Date.now(),
    });
  });

  // Server-side Stockfish status: { limit: 500, active, queued, total, free, workers… }.
  app.get('/api/engine', (_req, res) => {
    res.json({ ok: true, ...pool.stats() });
  });

  app.get('/api/network', (req, res) => {
    const port = req.socket.localPort || Number(process.env.PORT) || 3000;
    const publicUrl = process.env.PUBLIC_URL ? process.env.PUBLIC_URL.replace(/\/+$/, '') : null;
    res.json({
      port,
      lanUrls: getLanUrls(port),
      publicUrl,
      hostname: os.hostname(),
    });
  });

  // Catch malformed JSON bodies without crashing the request handler.
  app.use((err, _req, res, next) => {
    if (err?.type === 'entity.parse.failed' || err instanceof SyntaxError) {
      res.status(400).json({ ok: false, error: 'Некорректный JSON' });
      return;
    }
    next(err);
  });

  // Production client build (in development Vite serves the client and proxies /api and /socket.io).
  const indexHtml = path.join(DIST_DIR, 'index.html');
  if (fs.existsSync(indexHtml)) {
    app.use(
      express.static(DIST_DIR, {
        setHeaders(res, filePath) {
          if (filePath.endsWith('.wasm')) {
            res.setHeader('Content-Type', 'application/wasm');
            res.setHeader('Cache-Control', 'public, max-age=86400');
          }
          if (filePath.endsWith('.html')) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      }),
    );
  }

  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      next();
      return;
    }
    if (req.path.startsWith('/api') || req.path.startsWith('/socket.io')) {
      next();
      return;
    }
    if (fs.existsSync(indexHtml)) {
      res.sendFile(indexHtml);
    } else {
      res
        .status(503)
        .type('html')
        .send(
          '<!doctype html><html lang="ru"><meta charset="utf-8"><title>ГАМБИТ</title><body style="background:#080c0b;color:#eef3ea;font:16px/1.6 system-ui;padding:48px;max-width:720px;margin:auto"><h1 style="color:#c8f25a">ГАМБИТ</h1><p>Сервер запущен, но клиент ещё не собран.</p><p>Для разработки откройте <b>http://localhost:5173</b> (npm run dev) или выполните <code>npm run build</code> и перезапустите сервер.</p></body></html>',
        );
    }
  });

  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    console.error('[http]', err);
    res.status(500).json({ ok: false, error: 'Внутренняя ошибка сервера' });
  });

  io.on('connection', (socket) => {
    socket.data.roomId = null;
    socket.data.token = null;
    socket.data.inQueue = false;
    socket.emit('lobby:rooms', manager.publicRooms());
    socket.emit('queue:stats', manager.queueStats());
    socket.emit('server:hello', { now: Date.now(), version: '1.0.0' });

    const register = (event, handler) => {
      socket.on(event, (payload, ack) => {
        if (typeof payload === 'function') {
          ack = payload;
          payload = {};
        }
        const safePayload = payload && typeof payload === 'object' ? payload : {};
        const succeed = (result) => {
          if (typeof ack === 'function') ack({ ok: true, data: safeSummary(result) });
        };
        const fail = (err) => {
          if (err instanceof UserError || err?.expose === true) {
            if (typeof ack === 'function') ack({ ok: false, error: err.message });
          } else {
            console.error(`[socket:${event}]`, err);
            if (typeof ack === 'function') ack({ ok: false, error: 'Внутренняя ошибка сервера' });
          }
        };
        try {
          const result = handler(socket, safePayload);
          // Async handlers (e.g. bot:move waiting for the server Stockfish pool) resolve later.
          if (result && typeof result.then === 'function') {
            result.then(succeed, fail);
          } else {
            succeed(result);
          }
        } catch (err) {
          fail(err);
        }
      });
    };

    register('lobby:list', () => manager.publicRooms());
    register('room:create', (s, p) => manager.createRoom(s, p));
    register('room:join', (s, p) => manager.joinRoom(s, p));
    register('room:rejoin', (s, p) => manager.joinRoom(s, p, { rejoin: true }));
    register('room:leave', (s) => {
      manager.leaveRoom(s);
      return {};
    });
    register('room:move', (s, p) => manager.move(s, p));
    register('room:draw-offer', (s) => manager.drawOffer(s));
    register('room:draw-accept', (s) => manager.acceptDraw(s));
    register('room:draw-decline', (s) => manager.declineDraw(s));
    register('room:resign', (s) => manager.resign(s));
    register('room:claim', (s) => manager.claimDisconnect(s));
    register('room:rematch', (s) => manager.rematch(s));
    register('room:chat', (s, p) => manager.chat(s, p));
    register('queue:join', (s, p) => manager.queueJoin(s, p));
    register('queue:leave', (s) => manager.queueLeave(s));
    // Server-side Stockfish: fallback calculation for players whose local bot did not start.
    // Payload: { fen, difficulty: { skill, depth, elo }, movetime, localBot }.
    register('bot:move', (_s, p) => {
      const localBot = p.localBot === true;
      if (!localBot) console.info('[bot:move] запрос на серверный Stockfish: локальный бот не запущен');
      return pool.submit(p).catch((err) => {
        // Engine failures are reported to the player in plain language instead of a generic 500.
        const wrapped = new Error(err?.message || 'Серверный Stockfish не смог посчитать ход');
        wrapped.expose = true;
        throw wrapped;
      });
    });
    // Server-side Stockfish evaluation for the coach panel (full strength, single best line).
    // Payload: { fen, depth, movetime, localBot }; reply has the same shape as bot:move.
    register('bot:analyze', (_s, p) => {
      const depth = Math.max(1, Math.min(16, Math.round(Number(p.depth) || 12)));
      const movetime = Math.max(200, Math.min(2500, Math.round(Number(p.movetime) || 1200)));
      return pool
        .submit({ fen: p.fen, difficulty: { skill: 20, depth, elo: null }, movetime, localBot: p.localBot === true })
        .catch((err) => {
          const wrapped = new Error(err?.message || 'Серверный Stockfish не смог оценить позицию');
          wrapped.expose = true;
          throw wrapped;
        });
    });
    register('bot:engine-status', () => ({ engine: pool.stats() }));

    socket.on('disconnect', () => {
      manager.handleDisconnect(socket);
    });
  });

  const timer = setInterval(() => {
    try {
      manager.tick();
    } catch (err) {
      console.error('[timer]', err);
    }
  }, timerMs);
  timer.unref?.();

  const close = () =>
    new Promise((resolve) => {
      clearInterval(timer);
      try {
        pool.dispose();
      } catch (err) {
        console.error('[engine] dispose:', err);
      }
      io.close(() => resolve());
    });

  return { app, httpServer, io, manager, pool, close };
}
