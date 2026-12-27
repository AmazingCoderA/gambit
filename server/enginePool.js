import os from 'node:os';
import { Worker } from 'node:worker_threads';
import { Chess } from 'chess.js';

/**
 * Server-side Stockfish pool — a safety net for players whose PC / browser cannot load
 * the in-browser WASM engine. The very same Stockfish 19 Lite build is executed inside Node:
 * a small number of WASM instances process a bounded queue of bot-move requests.
 *
 * The queue (active + waiting) is hard-capped at ENGINE_QUEUE_LIMIT = 500 calculations.
 */

export const ENGINE_QUEUE_LIMIT = 500;
export const ENGINE_QUEUE_LIMIT_MS = 80;
export const ENGINE_QUEUE_MAX_MS = 2500;

/** Error whose message is safe to show to the player. */
export class BotRequestError extends Error {
  constructor(message) {
    super(message);
    this.name = 'BotRequestError';
    this.expose = true;
  }
}

export class EngineOverloadError extends Error {
  constructor(message) {
    super(message);
    this.name = 'EngineOverloadError';
    this.expose = true;
  }
}

const clampInt = (value, min, max, fallback) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
};

const isUciMove = (token) => /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(token);

// ------------------------------------------------------------------ one engine instance (worker thread)

const WORKER_URL = new URL('./engineWorker.js', import.meta.url);
const ENGINE_START_TIMEOUT_MS = 30_000;

/**
 * A single Stockfish instance living in its own worker thread. Communicates with
 * server/engineWorker.js via messages; the pool treats it as { init, search, dispose }.
 */
class WorkerEngine {
  constructor() {
    this.worker = new Worker(WORKER_URL);
    // Do not keep the Node process alive only because of an idle engine worker.
    this.worker.unref?.();
    this.ready = false;
    this.broken = false;
    this.nextId = 1;
    this.pending = new Map();
    this.startTimer = null;
    this.resolveReady = null;
    this.rejectReady = null;
    this.initPromise = null;

    this.worker.on('message', (msg) => this.onMessage(msg));
    this.worker.on('error', (err) => this.onCrash(err));
    this.worker.on('exit', (code) => {
      if (!this.disposed) this.onCrash(new Error('Серверный Stockfish завершился с кодом ' + code));
    });
  }

  init() {
    if (this.initPromise) return this.initPromise;
    this.initPromise = new Promise((resolve, reject) => {
      this.resolveReady = resolve;
      this.rejectReady = reject;
      this.startTimer = setTimeout(() => {
        if (!this.ready) this.onCrash(new Error('Серверный Stockfish не ответил вовремя'));
      }, ENGINE_START_TIMEOUT_MS);
      this.startTimer.unref?.();
    });
    return this.initPromise;
  }

  onMessage(msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'ready') {
      if (this.ready) return;
      this.ready = true;
      if (this.startTimer) clearTimeout(this.startTimer);
      this.resolveReady?.();
      return;
    }
    if (msg.type === 'fatal') {
      this.onCrash(new Error(msg.message || 'Серверный Stockfish не запустился'));
      return;
    }
    const job = msg.id !== undefined ? this.pending.get(msg.id) : null;
    if (!job) return;
    this.pending.delete(msg.id);
    if (msg.type === 'result') {
      const { type, id, ...result } = msg;
      job.resolve(result);
    } else {
      job.reject(new Error(msg.message || 'Ошибка серверного Stockfish'));
    }
  }

  onCrash(err) {
    const error = err instanceof Error ? err : new Error('Серверный Stockfish недоступен');
    this.broken = true;
    this.ready = false;
    if (this.startTimer) clearTimeout(this.startTimer);
    this.rejectReady?.(error);
    const jobs = [...this.pending.values()];
    this.pending.clear();
    for (const job of jobs) job.reject(error);
  }

  search(request) {
    if (this.broken || !this.ready) return Promise.reject(new Error('Серверный Stockfish недоступен'));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage({ type: 'search', id, request });
    });
  }

  dispose() {
    this.disposed = true;
    if (this.startTimer) clearTimeout(this.startTimer);
    this.onCrash(new Error('Серверный Stockfish остановлен'));
    try {
      this.worker.terminate();
    } catch {
      /* ignore */
    }
  }
}

// ------------------------------------------------------------------ request validation

/**
 * Validate and normalise a `bot:move` payload coming from a browser.
 * `localBot` is the client's honest report whether its own Stockfish worker is running:
 * the server stores it with the calculation and returns it in the reply.
 */
export function normalizeBotRequest(payload = {}) {
  const fenRaw = typeof payload.fen === 'string' ? payload.fen.trim().slice(0, 160) : '';
  if (!fenRaw) throw new BotRequestError('Не передана позиция для расчёта');
  let chess;
  try {
    chess = new Chess(fenRaw);
  } catch {
    throw new BotRequestError('Некорректная позиция FEN');
  }
  if (chess.moves().length === 0) throw new BotRequestError('В этой позиции ходов больше нет');

  const d = payload.difficulty && typeof payload.difficulty === 'object' ? payload.difficulty : {};
  const depth = clampInt(d.depth, 1, 20, 6);
  const skill = clampInt(d.skill, 0, 20, 10);
  const eloNumber = Number(d.elo);
  const elo =
    d.elo === undefined || d.elo === null || !Number.isFinite(eloNumber) ? null : clampInt(eloNumber, 1320, 3190, null);
  const movetimeRaw = Number(payload.movetime);
  const movetime = Number.isFinite(movetimeRaw)
    ? clampInt(movetimeRaw, ENGINE_QUEUE_LIMIT_MS, ENGINE_QUEUE_MAX_MS, 400)
    : clampInt(120 + depth * 75, 120, 2000, 400);

  return {
    fen: chess.fen(),
    difficulty: { depth, skill, elo },
    movetime,
    // Was the player's own Stockfish worker running when the request was sent?
    localBot: payload.localBot === true,
  };
}

// ------------------------------------------------------------------ pool

export class ServerEnginePool {
  constructor({ size, limit = ENGINE_QUEUE_LIMIT, engineFactory = null, now = () => Date.now(), logger = console } = {}) {
    const cpus = typeof os.availableParallelism === 'function' ? os.availableParallelism() : (os.cpus()?.length ?? 2);
    this.size = clampInt(size ?? process.env.BOT_ENGINE_WORKERS ?? Math.min(8, Math.max(2, cpus)), 1, 16, 4);
    this.limit = clampInt(limit, 1, 100_000, ENGINE_QUEUE_LIMIT);
    this.engineFactory = engineFactory ?? (() => new WorkerEngine());
    this.now = now;
    this.logger = logger;
    this.engines = [];
    this.queue = [];
    this.active = 0;
    this.starting = null;
    this.disposed = false;
    this.totalRequests = 0;
    this.completed = 0;
    this.rejectedOverload = 0;
    this.localBotOnline = 0;
    this.localBotOffline = 0;
  }

  /** Public counters (also exposed via GET /api/engine and /api/health). */
  stats() {
    return {
      limit: this.limit,
      active: this.active,
      queued: this.queue.length,
      total: this.active + this.queue.length,
      free: Math.max(0, this.limit - this.active - this.queue.length),
      workers: this.engines.length,
      workersReady: this.engines.filter((e) => e.ok).length,
      completed: this.completed,
      rejectedOverload: this.rejectedOverload,
      totalRequests: this.totalRequests,
      // How many requests reported their local Stockfish as running / not running.
      localBotOnline: this.localBotOnline,
      localBotOffline: this.localBotOffline,
    };
  }

  ensureStarted() {
    if (this.engines.length > 0 || this.starting || this.disposed) return;
    try {
      for (let i = 0; i < this.size; i++) {
        this.engines.push({ inst: this.engineFactory(), busy: false, ok: false, error: null });
      }
    } catch (err) {
      this.failQueue(err instanceof Error ? err : new Error('Серверный Stockfish не запустился'));
      return;
    }
    this.starting = Promise.all(
      this.engines.map(async (engine) => {
        try {
          await engine.inst.init();
          engine.ok = true;
        } catch (err) {
          engine.error = err instanceof Error ? err : new Error('Серверный Stockfish не запустился');
          if (!this.disposed) this.logger?.warn?.('[engine] воркер не запустился:', engine.error.message);
        }
      }),
    ).then(() => {
      this.starting = null;
      if (this.disposed) return;
      if (this.engines.every((e) => !e.ok)) {
        this.failQueue(this.engines[0]?.error ?? new Error('Серверный Stockfish не запустился'));
        return;
      }
      this.pump();
    });
  }

  failQueue(error) {
    const jobs = this.queue;
    this.queue = [];
    for (const job of jobs) job.reject(error);
  }

  pump() {
    if (this.disposed) return;
    for (const engine of this.engines) {
      if (engine.ok && !engine.busy && this.queue.length > 0) {
        const job = this.queue.shift();
        engine.busy = true;
        this.active += 1;
        Promise.resolve()
          .then(() => engine.inst.search(job.request))
          .then(
            (res) => {
              this.completed += 1;
              job.resolve({
                ...res,
                localBot: job.request.localBot,
                queuedMs: job.searchStartedAt - job.enqueuedAt,
                servedMs: this.now() - job.enqueuedAt,
              });
            },
            (err) => {
              engine.ok = false;
              job.reject(err instanceof Error ? err : new Error('Ошибка серверного Stockfish'));
            },
          )
          .finally(() => {
            engine.busy = false;
            this.active -= 1;
            this.pump();
          });
        job.searchStartedAt = this.now();
      }
    }
  }

  /**
   * Queue a bot-move calculation. Throws EngineOverloadError when the 500-calculation
   * cap is reached; returns a Promise resolving with the engine reply otherwise.
   */
  submit(payload) {
    const request = normalizeBotRequest(payload);
    if (this.disposed) throw new EngineOverloadError('Серверный движок остановлен');
    if (this.active + this.queue.length >= this.limit) {
      this.rejectedOverload += 1;
      throw new EngineOverloadError(
        `Серверный Stockfish загружен: уже ${this.limit} расчётов в работе. Попробуйте через несколько секунд.`,
      );
    }
    this.totalRequests += 1;
    if (request.localBot) this.localBotOnline += 1;
    else this.localBotOffline += 1;

    const promise = new Promise((resolve, reject) => {
      this.queue.push({ request, resolve, reject, enqueuedAt: this.now(), searchStartedAt: null });
    });
    // Errors here mean the pool could not even start: fail the queued job instead of hanging.
    this.ensureStarted();
    this.pump();
    return promise;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.failQueue(new Error('Сервер остановлен'));
    for (const engine of this.engines) {
      try {
        engine.inst.dispose?.();
      } catch {
        /* ignore */
      }
    }
  }
}
