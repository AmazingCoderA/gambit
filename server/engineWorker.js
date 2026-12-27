import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { parentPort } from 'node:worker_threads';

/**
 * One Stockfish 19 Lite (WASM) instance running in its own worker thread.
 *
 * Every thread evaluates its own copy of public/engine/stockfish-19-lite-single.js, so
 * instances never share module state and a long search never blocks the HTTP/Socket.IO server.
 * The pool (server/enginePool.js) talks to this thread with messages:
 *   main -> worker: { type: 'search', id, request }
 *   worker -> main: { type: 'ready' } | { type: 'result', id, ... } | { type: 'error', id, message }
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ENGINE_JS = path.resolve(__dirname, '..', 'public', 'engine', 'stockfish-19-lite-single.js');

const realRequire = createRequire(import.meta.url);
// Inside a worker thread the bundle would pick its web-worker entry (which has no processCommand).
// Pretending to be the main thread makes it export the command-queue handle that we need.
const requireForBundle = (id) => (id === 'node:worker_threads' ? { workerData: null } : realRequire(id));

let handle = null;
try {
  const code = fs.readFileSync(ENGINE_JS, 'utf8');
  const mod = { exports: {} };
  // The Emscripten bundle picks its Node library branch when module/require/__dirname exist.
  new Function('require', '__dirname', '__filename', 'module', 'exports', code)(
    requireForBundle,
    path.dirname(ENGINE_JS),
    ENGINE_JS,
    mod,
    mod.exports,
  );
  if (typeof mod.exports !== 'function') throw new Error('Не удалось загрузить серверный Stockfish');
  handle = mod.exports();
} catch (err) {
  parentPort.postMessage({ type: 'fatal', message: err instanceof Error ? err.message : String(err) });
}

const isUciMove = (token) => /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(token);
const clampInt = (value, min, max, fallback) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
};

let ready = false;
let uciSeen = false;
let current = null;

function finish(bestMove) {
  if (!current) return;
  const job = current;
  current = null;
  if (job.timer) clearTimeout(job.timer);
  if (job.stopTimer) clearTimeout(job.stopTimer);
  const best = job.best;
  parentPort.postMessage({
    type: 'result',
    id: job.id,
    source: 'server-engine',
    bestMove: bestMove ?? best?.pv?.[0] ?? null,
    depth: best?.depth ?? 0,
    scoreType: best?.scoreType ?? null,
    scoreValue: best?.scoreValue ?? null,
    pv: best?.pv?.slice(0, 8) ?? [],
    searchMs: Date.now() - job.startedAt,
  });
}

function onSearchLine(line) {
  if (!current) return;
  if (line.startsWith('bestmove')) {
    const m = /^bestmove\s+(\S+)/.exec(line);
    finish(m && m[1] !== '(none)' ? m[1] : null);
    return;
  }
  if (!line.startsWith('info ') || !line.includes(' score ') || !line.includes(' pv ')) return;
  if (/\b(lowerbound|upperbound)\b/.test(line)) return;
  const scoreMatch = / score (cp|mate) (-?\d+)/.exec(line);
  if (!scoreMatch) return;
  const pvIndex = line.indexOf(' pv ');
  const pv = line
    .slice(pvIndex + 4)
    .trim()
    .split(/\s+/)
    .filter(isUciMove);
  if (pv.length === 0) return;
  const depthMatch = /(?:^|\s)depth (\d+)/.exec(line);
  current.best = {
    depth: depthMatch ? Number(depthMatch[1]) : 0,
    scoreType: scoreMatch[1],
    scoreValue: Number(scoreMatch[2]),
    pv,
  };
}

function onLine(text) {
  // The Node build sometimes delivers several UCI tokens glued together ("uciokuciokreadyok"),
  // so restore line breaks between known tokens before parsing.
  const normalized = String(text)
    .replace(/(uciok|readyok)(?=.)/g, '$1\n')
    .replace(/(?<=\S)(bestmove )/g, '\n$1')
    .replace(/(?<=\S)(info depth )/g, '\n$1');
  for (const raw of normalized.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('uciok')) {
      // React to the first uciok only; defer "isready" to the next tick (the bundle replays
      // commands sent from inside its output callback).
      if (!uciSeen) {
        uciSeen = true;
        setTimeout(() => {
          try {
            if (!ready && handle) handle.processCommand('isready');
          } catch {
            /* the pool has its own start timeout */
          }
        }, 0);
      }
      continue;
    }
    if (line.startsWith('readyok')) {
      if (!ready) {
        ready = true;
        parentPort.postMessage({ type: 'ready' });
      }
      continue;
    }
    onSearchLine(line);
  }
}

function startSearch(msg) {
  const { id, request } = msg;
  if (!handle || !ready) {
    parentPort.postMessage({ type: 'error', id, message: 'Серверный Stockfish ещё не готов' });
    return;
  }
  // One search per worker; the pool guarantees this, but be defensive.
  if (current) finish(current.best?.pv?.[0] ?? null);
  const movetime = clampInt(request?.movetime, 80, 2500, 400);
  const difficulty = request?.difficulty ?? {};
  const job = { id, best: null, startedAt: Date.now(), timer: null, stopTimer: null };
  current = job;
  try {
    handle.processCommand('setoption name MultiPV value 1');
    handle.processCommand('setoption name Skill Level value ' + clampInt(difficulty.skill, 0, 20, 10));
    if (difficulty.elo) {
      handle.processCommand('setoption name UCI_LimitStrength value true');
      handle.processCommand('setoption name UCI_Elo value ' + clampInt(difficulty.elo, 1320, 3190, 1320));
    } else {
      handle.processCommand('setoption name UCI_LimitStrength value false');
    }
    handle.processCommand('position fen ' + request.fen);
    handle.processCommand('go movetime ' + movetime);
  } catch (err) {
    current = null;
    parentPort.postMessage({ type: 'error', id, message: err instanceof Error ? err.message : String(err) });
    return;
  }
  // Safety net: never let a stuck search hold a pool slot forever.
  job.timer = setTimeout(() => {
    if (current !== job) return;
    try {
      handle.processCommand('stop');
    } catch {
      /* ignore */
    }
    job.stopTimer = setTimeout(() => {
      if (current === job) finish(job.best?.pv?.[0] ?? null);
    }, 1500);
  }, movetime + 6000);
}

if (handle) {
  handle.listener = (line) => onLine(line);
  parentPort.on('message', (msg) => {
    if (msg?.type === 'search') startSearch(msg);
  });
  // The bundle sets `fetch = null` in its Node branch; nothing here needs fetch.
  handle.processCommand('uci');
}
