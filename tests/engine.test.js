import assert from 'node:assert/strict';
import test from 'node:test';
import { io as ioClient } from 'socket.io-client';
import { createGambitServer } from '../server/app.js';
import {
  BotRequestError,
  ENGINE_QUEUE_LIMIT,
  EngineOverloadError,
  ServerEnginePool,
  normalizeBotRequest,
} from '../server/enginePool.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

/** Fake engine instances with the same tiny interface the pool expects. */
function makeFakeFactory({ searchDelay = 30, initDelay = 5, failInit = false } = {}) {
  const created = [];
  const factory = () => {
    const engine = {
      searches: [],
      disposed: false,
      async init() {
        await sleep(initDelay);
        if (failInit) throw new Error('fake engine failed to start');
      },
      search(request) {
        engine.searches.push(request);
        return sleep(searchDelay).then(() => ({
          source: 'server-engine',
          bestMove: 'e2e4',
          depth: request.difficulty.depth,
          scoreType: 'cp',
          scoreValue: 24,
          pv: ['e2e4', 'e7e5'],
          searchMs: searchDelay,
        }));
      },
      dispose() {
        engine.disposed = true;
      },
    };
    created.push(engine);
    return engine;
  };
  return { factory, created };
}

// ------------------------------------------------------------------ validation

test('enginePool: normalizeBotRequest validates FEN and records whether the local bot is running', () => {
  assert.equal(ENGINE_QUEUE_LIMIT, 500);

  const ok = normalizeBotRequest({
    fen: START_FEN,
    difficulty: { skill: 3, depth: 2, elo: 1320 },
    localBot: true,
  });
  assert.equal(ok.fen, START_FEN);
  assert.deepEqual(ok.difficulty, { depth: 2, skill: 3, elo: 1320 });
  assert.equal(ok.localBot, true);
  assert.ok(ok.movetime >= 80 && ok.movetime <= 2500);

  // Non-boolean localBot is treated as "not running"; elo is optional and clamped.
  const noLocal = normalizeBotRequest({ fen: START_FEN, difficulty: { skill: 99, depth: 99 }, elo: 9000, localBot: 'yes' });
  assert.equal(noLocal.localBot, false);
  assert.equal(noLocal.difficulty.skill, 20);
  assert.equal(noLocal.difficulty.depth, 20);
  assert.equal(noLocal.difficulty.elo, null);
  assert.equal(normalizeBotRequest({ fen: START_FEN, difficulty: { elo: 9000 } }).difficulty.elo, 3190);

  assert.throws(() => normalizeBotRequest({}), BotRequestError);
  assert.throws(() => normalizeBotRequest({ fen: 'not a fen' }), BotRequestError);
  // Checkmate position: no legal moves left, nothing to calculate.
  assert.throws(() => normalizeBotRequest({ fen: '7k/5Q2/6K1/8/8/8/8/8 b - - 0 1' }), /ходов больше нет/);
});

// ------------------------------------------------------------------ pool: cap, queue, localBot report

test('enginePool: caps the queue at the limit, reports localBot and processes jobs in order', async () => {
  let now = 5_000_000;
  const { factory, created } = makeFakeFactory({ searchDelay: 40 });
  const pool = new ServerEnginePool({
    size: 2,
    limit: 3,
    engineFactory: factory,
    now: () => now,
    logger: { warn() {} },
  });
  assert.equal(pool.stats().limit, 3);

  const p1 = pool.submit({ fen: START_FEN, difficulty: { depth: 4, skill: 5 }, localBot: true });
  const p2 = pool.submit({ fen: START_FEN, difficulty: { depth: 4, skill: 5 }, localBot: false });
  const p3 = pool.submit({ fen: START_FEN, difficulty: { depth: 4, skill: 5 }, localBot: false });
  // The fourth concurrent request is rejected: 2 are being calculated, 1 is waiting, the cap is 3.
  assert.throws(() => pool.submit({ fen: START_FEN, localBot: false }), EngineOverloadError);

  await sleep(15);
  let stats = pool.stats();
  assert.equal(stats.active, 2);
  assert.equal(stats.queued, 1);
  assert.equal(stats.total, 3);
  assert.equal(stats.free, 0);
  assert.equal(stats.rejectedOverload, 1);
  assert.equal(stats.localBotOnline, 1);
  // The overloaded 4th request is rejected before counters change: p2 + p3 reported "local bot not running".
  assert.equal(stats.localBotOffline, 2);
  assert.equal(stats.totalRequests, 3);

  now += 25;
  const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
  assert.equal(r1.source, 'server-engine');
  assert.equal(r1.bestMove, 'e2e4');
  assert.equal(r1.localBot, true); // request said the local bot was running
  assert.equal(r2.localBot, false);
  assert.equal(r3.localBot, false);
  assert.equal(r3.queuedMs, 25); // third job waited one search slot before starting
  assert.ok(r3.servedMs >= r3.queuedMs);

  stats = pool.stats();
  assert.equal(stats.active, 0);
  assert.equal(stats.queued, 0);
  assert.equal(stats.completed, 3);
  assert.equal(stats.workers, 2);
  assert.equal(stats.workersReady, 2);
  assert.equal(created.length, 2);

  // Slots are free again after completion.
  const r4 = await pool.submit({ fen: START_FEN, localBot: true });
  assert.equal(r4.localBot, true);

  pool.dispose();
  assert.ok(created.every((engine) => engine.disposed));
  assert.throws(() => pool.submit({ fen: START_FEN, localBot: false }), EngineOverloadError);
});

test('enginePool: reports engine start failure to every waiting request', async () => {
  const { factory } = makeFakeFactory({ failInit: true, initDelay: 1 });
  const pool = new ServerEnginePool({ size: 2, limit: 5, engineFactory: factory, logger: { warn() {} } });
  const p1 = pool.submit({ fen: START_FEN, localBot: false });
  const p2 = pool.submit({ fen: START_FEN, localBot: false });
  await assert.rejects(p1, /fake engine failed to start/);
  await assert.rejects(p2, /fake engine failed to start/);
  assert.equal(pool.stats().queued, 0);
  assert.equal(pool.stats().active, 0);
  pool.dispose();
});

test('enginePool: dispose rejects queued jobs and terminates workers', async () => {
  const { factory, created } = makeFakeFactory({ searchDelay: 60 });
  const pool = new ServerEnginePool({ size: 1, limit: 5, engineFactory: factory, logger: { warn() {} } });
  const running = pool.submit({ fen: START_FEN, localBot: true });
  const queued = pool.submit({ fen: START_FEN, localBot: false });
  await sleep(15);
  assert.equal(pool.stats().active, 1);
  assert.equal(pool.stats().queued, 1);
  pool.dispose();
  await assert.rejects(queued, /остановлен/);
  await running.catch(() => undefined);
  assert.ok(created[0].disposed);
});

// ------------------------------------------------------------------ real Stockfish via Socket.IO

async function startServer(overrides = {}) {
  const server = createGambitServer({ timerMs: 50, ...overrides });
  await new Promise((resolve) => server.httpServer.listen(0, '127.0.0.1', resolve));
  const { port } = server.httpServer.address();
  return {
    port,
    server,
    url: `http://127.0.0.1:${port}`,
    async close() {
      await server.close();
    },
  };
}

function emitAck(socket, event, payload, timeoutMs = 30_000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout waiting for ack of ${event}`)), timeoutMs);
    socket.emit(event, payload, (response) => {
      clearTimeout(timer);
      resolve(response);
    });
  });
}

test('online: bot:move is calculated by the real server Stockfish (WASM in Node) and echoes localBot', async () => {
  const pool = new ServerEnginePool({ size: 1, logger: { warn() {} } });
  const ctx = await startServer({ enginePool: pool });
  const socket = ioClient(ctx.url, { transports: ['websocket'], reconnection: false, forceNew: true });
  try {
    await new Promise((resolve, reject) => {
      socket.on('connect', resolve);
      socket.on('connect_error', reject);
    });

    // Status endpoint: empty pool, limit 500 calculations.
    const before = await (await fetch(`${ctx.url}/api/engine`)).json();
    assert.equal(before.ok, true);
    assert.equal(before.limit, 500);
    assert.equal(before.total, 0);
    const health = await (await fetch(`${ctx.url}/api/health`)).json();
    assert.equal(health.engine.limit, 500);

    // A player whose local Stockfish did NOT start asks the server for a move (weak bot, short search).
    const reply = await emitAck(socket, 'bot:move', {
      fen: START_FEN,
      difficulty: { skill: 0, depth: 1, elo: null },
      movetime: 150,
      localBot: false,
    });
    assert.equal(reply.ok, true, reply.error ?? '');
    assert.equal(reply.data.source, 'server-engine');
    assert.equal(reply.data.localBot, false);
    assert.match(reply.data.bestMove, /^[a-h][1-8][a-h][1-8][qrbn]?$/);
    assert.ok(reply.data.depth >= 1);
    assert.ok(reply.data.pv.length >= 1);
    assert.equal(reply.data.pv[0], reply.data.bestMove);
    assert.ok(reply.data.servedMs >= 140);
    assert.ok(reply.data.searchMs >= 100);

    // The returned move must be legal in the given position.
    const { Chess } = await import('chess.js');
    const chess = new Chess(START_FEN);
    const move = reply.data.bestMove;
    assert.ok(chess.move({ from: move.slice(0, 2), to: move.slice(2, 4), promotion: move.slice(4) || undefined }));

    // Second request honestly reports that the local bot IS running now.
    const reply2 = await emitAck(socket, 'bot:move', {
      fen: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1',
      difficulty: { skill: 0, depth: 1, elo: null },
      movetime: 120,
      localBot: true,
    });
    assert.equal(reply2.ok, true, reply2.error ?? '');
    assert.equal(reply2.data.localBot, true);
    assert.equal(reply2.data.source, 'server-engine');

    const stats = await (await fetch(`${ctx.url}/api/engine`)).json();
    assert.equal(stats.totalRequests, 2);
    assert.equal(stats.completed, 2);
    assert.equal(stats.localBotOnline, 1);
    assert.equal(stats.localBotOffline, 1);
    assert.equal(stats.limit, 500);
    assert.equal(stats.workersReady, 1);

    // Invalid position is rejected with a readable error, not a crash.
    const bad = await emitAck(socket, 'bot:move', { fen: 'oops', localBot: false });
    assert.equal(bad.ok, false);
    assert.match(bad.error, /FEN/);

    // Coach fallback: bot:analyze evaluates a position on the server Stockfish (full strength, short search).
    const analysis = await emitAck(socket, 'bot:analyze', {
      fen: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1',
      depth: 6,
      movetime: 300,
      localBot: false,
    });
    assert.equal(analysis.ok, true, analysis.error ?? '');
    assert.equal(analysis.data.source, 'server-engine');
    assert.equal(analysis.data.localBot, false);
    assert.match(analysis.data.bestMove, /^[a-h][1-8][a-h][1-8][qrbn]?$/);
    assert.ok(['cp', 'mate'].includes(analysis.data.scoreType));
    assert.equal(typeof analysis.data.scoreValue, 'number');
    assert.ok(analysis.data.pv.length >= 1);
    assert.ok(analysis.data.searchMs >= 250);

    // No legal moves in the position: the coach request is rejected cleanly.
    const noMoves = await emitAck(socket, 'bot:analyze', { fen: '7k/5Q2/6K1/8/8/8/8/8 b - - 0 1', localBot: true });
    assert.equal(noMoves.ok, false);
    assert.match(noMoves.error, /ходов больше нет/);

    const stats2 = await (await fetch(`${ctx.url}/api/engine`)).json();
    // Only valid requests are counted: 2 bot:move + 1 bot:analyze (the invalid ones are rejected before queueing).
    assert.equal(stats2.completed, 3);
    assert.equal(stats2.totalRequests, 3);
    assert.equal(stats2.localBotOnline, 1);
    assert.equal(stats2.localBotOffline, 2);
  } finally {
    socket.disconnect();
    await ctx.close();
  }
});
