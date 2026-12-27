import type { EngineEvaluation, EngineLine } from '../types';

export type EngineStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface AnalyzeOptions {
  fen: string;
  depth?: number;
  movetime?: number;
  multipv?: number;
  skill?: number;
  elo?: number;
  onInfo?: (evaluation: EngineEvaluation) => void;
}

export interface AnalyzeHandle {
  promise: Promise<EngineEvaluation>;
  cancel: () => void;
}

interface Job {
  options: AnalyzeOptions;
  lines: Map<number, EngineLine>;
  depth: number;
  resolve: (evaluation: EngineEvaluation) => void;
  reject: (error: Error) => void;
  cancelled: boolean;
  settled: boolean;
  guardTimer: ReturnType<typeof setTimeout> | null;
}

const EMPTY_EVALUATION: EngineEvaluation = { lines: [], depth: 0 };

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function isUciMove(token: string): boolean {
  return /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(token);
}

/**
 * A tiny, dependable UCI client around the Stockfish 19 Lite (single-threaded WASM) worker.
 * One search runs at a time; analysis requests are queued and cancellable.
 */
export class UciEngine {
  readonly name: string;
  private readonly url: string;
  private worker: Worker | null = null;
  private status: EngineStatus = 'idle';
  private ready = false;
  private initPromise: Promise<void> | null = null;
  private queue: Job[] = [];
  private current: Job | null = null;
  private listeners = new Set<(status: EngineStatus) => void>();

  constructor(name: string, url = 'engine/stockfish-19-lite-single.js') {
    this.name = name;
    this.url = url;
  }

  getStatus(): EngineStatus {
    return this.status;
  }

  subscribe(listener: (status: EngineStatus) => void): () => void {
    this.listeners.add(listener);
    listener(this.status);
    return () => this.listeners.delete(listener);
  }

  private setStatus(status: EngineStatus) {
    if (this.status === status) return;
    this.status = status;
    for (const listener of this.listeners) listener(status);
  }

  init(): Promise<void> {
    if (this.initPromise) return this.initPromise;
    this.setStatus('loading');
    this.initPromise = new Promise<void>((resolve, reject) => {
      try {
        this.worker = new Worker(this.url);
      } catch (err) {
        this.resetAfterFailure();
        this.setStatus('error');
        reject(err instanceof Error ? err : new Error('Не удалось запустить движок'));
        return;
      }

      let handshakeDone = false;
      let failed = false;
      const fail = (error: Error) => {
        if (failed) return;
        failed = true;
        this.setStatus('error');
        if (!handshakeDone) reject(error);
        this.failAll(error);
        // Allow the next analyze()/init() call to start a fresh worker:
        // a failed engine can be retried without reloading the page.
        this.resetAfterFailure();
      };

      this.worker.onerror = (event) => {
        const message = event.message ? `Ошибка движка: ${event.message}` : 'Не удалось загрузить Stockfish';
        fail(new Error(message));
      };

      this.worker.onmessage = (event: MessageEvent) => {
        const raw = typeof event.data === 'string' ? event.data : String(event.data ?? '');
        for (const line of raw.split('\n')) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          if (trimmed === 'uciok') {
            this.send('isready');
            continue;
          }
          if (trimmed === 'readyok' && !this.ready) {
            this.ready = true;
            handshakeDone = true;
            this.setStatus('ready');
            resolve();
            this.pump();
            continue;
          }
          this.handleLine(trimmed);
        }
      };

      this.send('uci');
    });
    return this.initPromise;
  }

  /** Drop the broken worker so the next init() starts from a clean slate. */
  private resetAfterFailure() {
    try {
      this.worker?.terminate();
    } catch {
      /* ignore */
    }
    this.worker = null;
    this.ready = false;
    this.initPromise = null;
  }

  private send(command: string) {
    try {
      this.worker?.postMessage(command);
    } catch (err) {
      this.failAll(err instanceof Error ? err : new Error('Движок недоступен'));
    }
  }

  private failAll(error: Error) {
    const jobs = [...this.queue, ...(this.current ? [this.current] : [])];
    this.queue = [];
    this.current = null;
    for (const job of jobs) {
      if (job.guardTimer) clearTimeout(job.guardTimer);
      if (!job.settled) {
        job.settled = true;
        job.cancelled = true;
        job.reject(error);
      }
    }
  }

  analyze(options: AnalyzeOptions): AnalyzeHandle {
    const job: Job = {
      options: { multipv: 1, depth: 16, ...options },
      lines: new Map(),
      depth: 0,
      resolve: () => undefined,
      reject: () => undefined,
      cancelled: false,
      settled: false,
      guardTimer: null,
    };

    const promise = new Promise<EngineEvaluation>((resolve, reject) => {
      job.resolve = (evaluation) => {
        if (job.settled) return;
        job.settled = true;
        if (job.guardTimer) clearTimeout(job.guardTimer);
        resolve(evaluation);
      };
      job.reject = (error) => {
        if (job.settled) return;
        job.settled = true;
        if (job.guardTimer) clearTimeout(job.guardTimer);
        reject(error);
      };
    });

    // Avoid unhandled rejections when callers cancel/ignore the promise.
    void promise.catch(() => undefined);

    const cancel = () => {
      if (job.settled) return;
      job.cancelled = true;
      if (this.current === job) {
        this.send('stop');
      } else {
        const index = this.queue.indexOf(job);
        if (index >= 0) this.queue.splice(index, 1);
        job.resolve(EMPTY_EVALUATION);
      }
    };

    if (this.status === 'error') {
      job.reject(new Error('Движок не загрузился. Перезагрузите страницу.'));
      return { promise, cancel };
    }

    this.queue.push(job);
    void this.init()
      .then(() => this.pump())
      .catch((err) => {
        // init() rejects the caller; fail queued jobs here as well.
        job.reject(err instanceof Error ? err : new Error('Движок недоступен'));
      });

    return { promise, cancel };
  }

  private pump() {
    if (!this.ready || this.current || this.queue.length === 0) return;
    const job = this.queue.shift()!;
    if (job.settled || job.cancelled) {
      job.resolve(EMPTY_EVALUATION);
      this.pump();
      return;
    }
    this.current = job;
    const o = job.options;
    const multipv = clamp(Math.round(o.multipv ?? 1), 1, 5);

    this.send('setoption name MultiPV value ' + multipv);
    if (o.skill !== undefined) {
      this.send('setoption name Skill Level value ' + clamp(Math.round(o.skill), 0, 20));
    } else {
      this.send('setoption name Skill Level value 20');
    }
    if (o.elo !== undefined) {
      this.send('setoption name UCI_LimitStrength value true');
      this.send('setoption name UCI_Elo value ' + clamp(Math.round(o.elo), 1320, 3190));
    } else {
      this.send('setoption name UCI_LimitStrength value false');
    }

    this.send('position fen ' + o.fen);
    if (o.movetime) {
      this.send('go movetime ' + Math.max(20, Math.round(o.movetime)));
    } else if (o.depth) {
      this.send('go depth ' + clamp(Math.round(o.depth), 1, 40));
    } else {
      this.send('go infinite');
    }

    // Safety net so a stuck WASM worker can never freeze the UI forever.
    job.guardTimer = setTimeout(() => {
      if (this.current === job && !job.settled) {
        this.send('stop');
        setTimeout(() => {
          if (this.current === job) this.finishJob(job, job.lines.get(1)?.pv[0]);
        }, 1200);
      }
    }, 120000);
  }

  private handleLine(line: string) {
    const job = this.current;
    if (!job) return;

    if (line.startsWith('bestmove')) {
      const m = /^bestmove\s+(\S+)/.exec(line);
      const best = m && m[1] !== '(none)' ? m[1] : undefined;
      this.finishJob(job, best);
      return;
    }

    if (!line.startsWith('info ') || !line.includes(' score ') || !line.includes(' pv ')) return;
    if (job.cancelled) return;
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
    const multipvMatch = / multipv (\d+)/.exec(line);
    const nodesMatch = / nodes (\d+)/.exec(line);
    const npsMatch = / nps (\d+)/.exec(line);
    const multipv = multipvMatch ? Number(multipvMatch[1]) : 1;
    const depth = depthMatch ? Number(depthMatch[1]) : job.depth;

    const entry: EngineLine = {
      multipv,
      depth,
      scoreType: scoreMatch[1] as 'cp' | 'mate',
      value: Number(scoreMatch[2]),
      pv,
      nodes: nodesMatch ? Number(nodesMatch[1]) : undefined,
      nps: npsMatch ? Number(npsMatch[1]) : undefined,
    };

    const existing = job.lines.get(multipv);
    // Ignore stale info lines from an earlier, deeper iteration of the same line.
    if (existing && existing.depth > depth && existing.pv.length >= pv.length) return;
    job.lines.set(multipv, entry);
    job.depth = Math.max(job.depth, depth);

    const evaluation = this.snapshot(job);
    job.options.onInfo?.(evaluation);
  }

  private snapshot(job: Job): EngineEvaluation {
    const lines = [...job.lines.values()].sort((a, b) => a.multipv - b.multipv).map((l) => ({ ...l }));
    return {
      lines,
      depth: job.depth,
      bestMove: lines[0]?.pv[0],
    };
  }

  private finishJob(job: Job, best?: string) {
    if (this.current !== job) return;
    this.current = null;
    job.depth = Math.max(job.depth, 0);
    const evaluation = this.snapshot(job);
    evaluation.bestMove = best ?? evaluation.lines[0]?.pv[0];
    job.resolve(evaluation);
    // Let promise callbacks enqueue follow-up work before starting the next job.
    queueMicrotask(() => this.pump());
  }

  /** Cancel the current search and drop everything waiting in the queue. */
  cancelAll() {
    const queued = this.queue;
    this.queue = [];
    for (const job of queued) {
      job.cancelled = true;
      job.resolve(EMPTY_EVALUATION);
    }
    if (this.current) {
      this.current.cancelled = true;
      this.send('stop');
    }
  }

  /** Start a fresh game (clears engine transposition table and heuristics). */
  newGame() {
    if (!this.ready) return;
    if (this.current) {
      this.cancelAll();
      // ucinewgame is sent after the pending search finishes in pump().
      const wait = () => {
        if (this.current) setTimeout(wait, 30);
        else this.send('ucinewgame');
      };
      wait();
    } else {
      this.send('ucinewgame');
    }
  }
}

export const analysisEngine = new UciEngine('Аналитик');
export const botEngine = new UciEngine('Соперник');
