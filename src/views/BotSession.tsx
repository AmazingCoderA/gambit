import {
  ArrowLeft,
  Bot as BotIcon,
  Clock3,
  Cpu,
  Crown,
  Download,
  Eye,
  EyeOff,
  Flame,
  Flag,
  Frown,
  Handshake,
  Lightbulb,
  RotateCcw,
  ScanSearch,
  Server,
  Smile,
  Sparkles,
  Sprout,
  Swords,
  Undo2,
  User,
} from 'lucide-react';
import { Chess, type Color, type Move } from 'chess.js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Board, type MoveTarget, type PromotionPiece } from '../components/Board';
import { EvalBar } from '../components/EvalBar';
import { EngineLines } from '../components/EngineLines';
import { ConfirmModal, Modal } from '../components/Modal';
import { MoveList } from '../components/MoveList';
import { useToast } from '../components/Toast';
import { evalToWhiteCp, formatEvalNumber, winProbabilityWhite } from '../lib/analysis';
import {
  TIME_CONTROLS,
  buildPgn,
  capturedPieces,
  detectGameEnd,
  findKingSquare,
  formatClock,
  parseUci,
  pieceImage,
  PIECE_VALUES,
  resultForPlayer,
  resultHeadline,
  turnOfFen,
  type PieceSymbol,
  type Square,
} from '../lib/chessUtils';
import { BOT_LEVELS, BOT_PERSONAS, DEFAULT_PERSONA, personaDifficulty } from '../lib/constants';
import { analysisEngine, botEngine, type AnalyzeHandle } from '../lib/engine';
import { errorMessage, request } from '../lib/online';
import { useNavigation, useSettings } from '../lib/settingsContext';
import { sound } from '../lib/sounds';
import { saveGameToHistory } from '../lib/storage';
import type { BotDifficulty, BotPersona, EngineEvaluation, GameResult, TimeControlOption } from '../types';

const LEVEL_ICONS: Record<string, typeof Sprout> = { rookie: Sprout, amateur: Smile, club: Swords, expert: Flame, master: Crown, stockfish: Cpu };

const opposite = (color: Color): Color => (color === 'w' ? 'b' : 'w');

/** If the local Stockfish has not answered in 30 s, the player is offered a server-side calculation. */
const BOT_FALLBACK_AFTER_MS = 30_000;
const SERVER_MOVE_TIMEOUT_MS = 45_000;
/** If the local analysis engine has not evaluated the position in 10 s, the coach asks the server. */
const COACH_FALLBACK_AFTER_MS = 10_000;
const SERVER_ANALYZE_TIMEOUT_MS = 15_000;
/** Server search time derived from the persona's depth (super-noobs think briefly, masters longer). */
const serverMoveTime = (depth: number) => Math.max(120, Math.min(2000, 120 + depth * 75));

/** Minimum thinking time before a bot may make its move (so super-fast engines don't blurt moves instantly). */
export const BOT_THINK_OPTIONS: Array<{ ms: number; label: string }> = [
  { ms: 400, label: '0.4 с' },
  { ms: 800, label: '0.8 с' },
  { ms: 1500, label: '1.5 с' },
  { ms: 2500, label: '2.5 с' },
  { ms: 4000, label: '4 с' },
];
const DEFAULT_THINK_MS = 400;

type ServerFallbackPhase = 'idle' | 'offer' | 'waiting' | 'error';

interface ServerFallback {
  phase: ServerFallbackPhase;
  reason?: 'timeout' | 'error';
  /** True when the request was sent automatically (serverEngineMode = 'auto'). */
  auto?: boolean;
  /** Whether the player's own Stockfish worker was running when the server request was sent. */
  localBot?: boolean;
  message?: string;
}

const IDLE_FALLBACK: ServerFallback = { phase: 'idle' };

interface ServerBotReply {
  source: 'server-engine';
  bestMove: string | null;
  depth: number;
  scoreType: 'cp' | 'mate' | null;
  scoreValue: number | null;
  pv: string[];
  servedMs: number;
  searchMs: number;
  localBot: boolean;
}

export interface BotSessionMeta {
  label: string;
  emoji: string;
  accent: string;
  status: 'setup' | 'playing' | 'finished';
  detail: string;
  moves: number;
  turn: 'user' | 'bot' | 'none';
}

interface BotGame {
  id: string;
  difficulty: BotDifficulty;
  userColor: Color;
  timeControl: TimeControlOption;
  coach: boolean;
  /** Minimum pause before the bot moves — lets the player follow the game instead of instant replies. */
  thinkMs: number;
  fen: string;
  moves: Move[];
  lastMove: { from: string; to: string } | null;
  status: 'playing' | 'finished';
  result: GameResult | null;
  clocks: { w: number; b: number };
  botThinking: boolean;
  coachEval: EngineEvaluation | null;
  coachEvalFen: string | null;
  /** Where the current coach evaluation came from (local browser engine or the server fallback). */
  coachSource: 'local' | 'server' | null;
  hint: { from: Square; to: Square } | null;
  hintFen: string | null;
}

interface SetupConfig {
  persona: BotPersona;
  color: Color | 'random';
  timeControl: TimeControlOption;
  coach: boolean;
  thinkMs: number;
}

const DEFAULT_SETUP: SetupConfig = {
  persona: DEFAULT_PERSONA,
  color: 'w',
  timeControl: TIME_CONTROLS[3],
  coach: true,
  thinkMs: DEFAULT_THINK_MS,
};

interface BotSessionProps {
  sessionId: string;
  active: boolean;
  onMeta: (id: string, meta: BotSessionMeta) => void;
  onHistoryChange: () => void;
}

function downloadText(filename: string, text: string) {
  const blob = new Blob([text], { type: 'application/x-chess-pgn;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function BotSession({ sessionId, active, onMeta, onHistoryChange }: BotSessionProps) {
  const { settings } = useSettings();
  const { openAnalysis } = useNavigation();
  const toast = useToast();

  const [phase, setPhase] = useState<'setup' | 'game'>('setup');
  const [config, setConfig] = useState<SetupConfig>(DEFAULT_SETUP);
  const [game, setGame] = useState<BotGame | null>(null);
  const [hintLoading, setHintLoading] = useState(false);
  const [drawPending, setDrawPending] = useState(false);
  const [showResult, setShowResult] = useState(false);
  const [confirmResign, setConfirmResign] = useState(false);
  const [confirmAbort, setConfirmAbort] = useState(false);
  // Local engine health + server-side Stockfish fallback (for weak PCs / browsers where WASM fails).
  const [engineStatus, setEngineStatus] = useState(botEngine.getStatus());
  const [fallback, setFallback] = useState<ServerFallback>(IDLE_FALLBACK);
  const [botRetryTick, setBotRetryTick] = useState(0);

  const gameRef = useRef<BotGame | null>(null);
  const chessRef = useRef<Chess>(new Chess());
  const lastTickRef = useRef<number>(0);
  const botSeqRef = useRef(0);
  const botHandleRef = useRef<AnalyzeHandle | null>(null);
  const hintHandleRef = useRef<AnalyzeHandle | null>(null);
  const coachHandleRef = useRef<AnalyzeHandle | null>(null);
  const drawHandleRef = useRef<AnalyzeHandle | null>(null);

  // Track whether the in-browser Stockfish worker is idle / loading / ready / failed.
  useEffect(() => botEngine.subscribe((status) => setEngineStatus(status)), []);

  const patchGame = useCallback((updater: (current: BotGame) => BotGame): BotGame | null => {
    const current = gameRef.current;
    if (!current) return null;
    const next = updater(current);
    gameRef.current = next;
    setGame(next);
    return next;
  }, []);

  const currentPgn = useCallback((g: BotGame | null): string => {
    if (!g) return '';
    const white = g.userColor === 'w' ? 'Вы' : g.difficulty.name;
    const black = g.userColor === 'b' ? 'Вы' : g.difficulty.name;
    return buildPgn(chessRef.current, { white, black, event: 'ГАМБИТ — партия с ботом', result: g.result?.score ?? '*' });
  }, []);

  // Finish a game, persist to history and surface the result modal.
  const finishGame = useCallback(
    (result: GameResult) => {
      const current = gameRef.current;
      if (!current || current.status === 'finished') return;
      const next: BotGame = {
        ...current,
        status: 'finished',
        result,
        botThinking: false,
        hint: null,
        hintFen: null,
      };
      gameRef.current = next;
      setGame(next);
      setHintLoading(false);
      setDrawPending(false);
      setFallback(IDLE_FALLBACK);
      botEngine.cancelAll();
      hintHandleRef.current?.cancel();
      drawHandleRef.current?.cancel();
      coachHandleRef.current?.cancel();

      const outcome = resultForPlayer(result, current.userColor) ?? 'draw';
      const white = current.userColor === 'w' ? 'Вы' : current.difficulty.name;
      const black = current.userColor === 'b' ? 'Вы' : current.difficulty.name;
      const pgn = buildPgn(chessRef.current, {
        white,
        black,
        event: 'ГАМБИТ — партия с ботом',
        result: result.score,
      });
      try {
        saveGameToHistory({
          id: current.id,
          date: Date.now(),
          mode: 'bot',
          opponent: current.difficulty.name,
          difficulty: current.difficulty.name,
          userColor: current.userColor,
          result: outcome,
          resultLabel: outcome === 'win' ? 'Победа' : outcome === 'loss' ? 'Поражение' : 'Ничья',
          detail: result.detail,
          moves: current.moves.length,
          pgn,
        });
        onHistoryChange();
      } catch {
        /* history is best-effort */
      }
      sound.play(outcome === 'win' ? 'win' : outcome === 'loss' ? 'lose' : 'draw');
      setShowResult(true);
    },
    [onHistoryChange],
  );

  const startGame = useCallback(
    (difficulty: BotDifficulty, userColor: Color, timeControl: TimeControlOption, coach: boolean, thinkMs: number = DEFAULT_THINK_MS) => {
      botSeqRef.current += 1;
      botEngine.cancelAll();
      hintHandleRef.current?.cancel();
      coachHandleRef.current?.cancel();
      drawHandleRef.current?.cancel();
      botHandleRef.current = null;
      hintHandleRef.current = null;
      coachHandleRef.current = null;
      drawHandleRef.current = null;

      const chess = new Chess();
      chessRef.current = chess;
      const initialMs = timeControl.initial * 1000;
      const fresh: BotGame = {
        id: `bot-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        difficulty,
        userColor,
        timeControl,
        coach,
        thinkMs,
        fen: chess.fen(),
        moves: [],
        lastMove: null,
        status: 'playing',
        result: null,
        clocks: { w: initialMs, b: initialMs },
        botThinking: false,
        coachEval: null,
        coachEvalFen: null,
        coachSource: null,
        hint: null,
        hintFen: null,
      };
      lastTickRef.current = performance.now();
      gameRef.current = fresh;
      setGame(fresh);
      setPhase('game');
      setShowResult(false);
      setConfirmAbort(false);
      setConfirmResign(false);
      setHintLoading(false);
      setDrawPending(false);
      setFallback(IDLE_FALLBACK);
      sound.play('start');
    },
    [],
  );

  const handleStartFromSetup = () => {
    const color: Color = config.color === 'random' ? (Math.random() < 0.5 ? 'w' : 'b') : config.color;
    startGame(personaDifficulty(config.persona), color, config.timeControl, config.coach, config.thinkMs);
    if (config.color === 'random') toast.info(color === 'w' ? 'Жребий: вы играете белыми' : 'Жребий: вы играете чёрными');
  };

  // Report a compact summary to the parent so the board tabs stay up to date.
  const metaTurn: 'user' | 'bot' | 'none' = !game || game.status !== 'playing' ? 'none' : turnOfFen(game.fen) === game.userColor ? 'user' : 'bot';
  const metaDetail = !game
    ? 'настройка'
    : game.status === 'finished'
      ? 'завершена'
      : game.botThinking
        ? 'бот думает…'
        : metaTurn === 'user'
          ? 'ваш ход'
          : 'ход бота';
  useEffect(() => {
    if (phase === 'setup' || !game) {
      onMeta(sessionId, {
        label: 'Новая партия',
        emoji: '➕',
        accent: '#c8f25a',
        status: 'setup',
        detail: 'настройка',
        moves: 0,
        turn: 'none',
      });
      return;
    }
    onMeta(sessionId, {
      label: game.difficulty.name,
      emoji: game.difficulty.emoji ?? '🤖',
      accent: game.difficulty.accent,
      status: game.status,
      detail: metaDetail,
      moves: game.moves.length,
      turn: metaTurn,
    });
  }, [sessionId, phase, game?.id, game?.difficulty, game?.status, metaTurn, metaDetail, onMeta]);

  const rematch = useCallback(() => {
    const current = gameRef.current;
    if (!current) return;
    startGame(current.difficulty, opposite(current.userColor), current.timeControl, current.coach, current.thinkMs);
  }, [startGame]);

  const goToSetup = useCallback(() => {
    botSeqRef.current += 1;
    botEngine.cancelAll();
    hintHandleRef.current?.cancel();
    coachHandleRef.current?.cancel();
    drawHandleRef.current?.cancel();
    setHintLoading(false);
    setDrawPending(false);
    setFallback(IDLE_FALLBACK);
    setShowResult(false);
    setConfirmAbort(false);
    setConfirmResign(false);
    setPhase('setup');
  }, []);

  const requestNewGame = () => {
    const current = gameRef.current;
    if (current && current.status === 'playing' && current.moves.length > 0) {
      setConfirmAbort(true);
    } else {
      goToSetup();
    }
  };

  /** Apply a move for either side, handling clocks, sounds and game termination. */
  const performMove = useCallback(
    (from: Square, to: Square, promotion: PromotionPiece | undefined, by: 'user' | 'bot') => {
      const g = gameRef.current;
      if (!g || g.status !== 'playing') return false;
      const chess = chessRef.current;
      const mover = chess.turn();
      const expected: Color = by === 'user' ? g.userColor : opposite(g.userColor);
      if (mover !== expected) return false;

      const now = performance.now();
      const dt = Math.max(0, now - lastTickRef.current);
      lastTickRef.current = now;
      const clocks = { ...g.clocks };
      if (g.timeControl.initial > 0) {
        const remaining = clocks[mover] - dt;
        if (remaining <= 0) {
          clocks[mover] = 0;
          patchGame((cur) => ({ ...cur, clocks }));
          const winner = opposite(mover);
          finishGame({
            winner,
            reason: 'timeout',
            score: winner === 'w' ? '1-0' : '0-1',
            title: 'Время вышло',
            detail: mover === g.userColor ? 'Ваше время истекло' : 'Время соперника истекло',
          });
          return false;
        }
        clocks[mover] = remaining + g.timeControl.increment * 1000;
      }

      let move: Move;
      try {
        move = chess.move({ from, to, promotion });
      } catch {
        return false;
      }

      const newFen = chess.fen();
      const moves = chess.history({ verbose: true });
      setFallback(IDLE_FALLBACK);
      const next: BotGame = {
        ...g,
        fen: newFen,
        moves,
        lastMove: { from: move.from, to: move.to },
        clocks,
        hint: null,
        hintFen: null,
        botThinking: false,
        // The coach effect re-evaluates the new position; never reuse the bot's
        // pre-move evaluation here — its score and PV belong to the previous FEN.
        coachEval: g.coachEval,
        coachEvalFen: null,
        coachSource: null,
      };
      gameRef.current = next;
      setGame(next);

      if (chess.inCheck()) sound.play('check');
      else if (move.isPromotion()) sound.play('promote');
      else if (move.isCapture()) sound.play('capture');
      else if (move.isKingsideCastle() || move.isQueensideCastle()) sound.play('castle');
      else sound.play('move');

      const end = detectGameEnd(chess);
      if (end) finishGame(end);
      return true;
    },
    [finishGame, patchGame],
  );

  const handleUserMove = useCallback(
    (move: { from: Square; to: Square; promotion?: PromotionPiece }) => {
      const g = gameRef.current;
      if (!g || g.status !== 'playing') return;
      if (turnOfFen(g.fen) !== g.userColor) return;
      performMove(move.from, move.to, move.promotion, 'user');
    },
    [performMove],
  );

  // ---------------------------------------------------------------- bot turn effect
  useEffect(() => {
    const g = game;
    if (!active || !g || g.status !== 'playing' || phase !== 'game') return;
    const botColor = opposite(g.userColor);
    if (turnOfFen(g.fen) !== botColor) return;

    let cancelled = false;
    const seq = ++botSeqRef.current;
    const gameId = g.id;
    const expectedFen = g.fen;

    setFallback(IDLE_FALLBACK);
    patchGame((cur) => (cur.botThinking ? cur : { ...cur, botThinking: true, hint: null, hintFen: null }));

    // Apply a UCI move for the bot, or any legal move when the engine gave nothing usable.
    const applyBotMove = (uci: string | null | undefined): boolean => {
      const parsed = uci ? parseUci(uci) : null;
      if (parsed && performMove(parsed.from, parsed.to, parsed.promotion, 'bot')) return true;
      const legal = chessRef.current.moves({ verbose: true });
      if (legal.length === 0) return false;
      const randomMove = legal[Math.floor(Math.random() * legal.length)];
      return performMove(randomMove.from, randomMove.to, randomMove.promotion as PromotionPiece | undefined, 'bot');
    };

    // Super-noob bots: with probability `blunder` they play a random legal move instead of Stockfish's.
    const blunder = g.difficulty.blunder ?? 0;
    const playRandom = blunder > 0 && Math.random() < blunder;
    const delay = Math.max(g.thinkMs ?? 0, playRandom ? 420 + Math.random() * 480 : 380);

    // Server fallback mode: 'auto' accepts automatically, 'ask' shows the offer banner, 'off' disables the server.
    const serverMode = settings.serverEngineMode;
    const canUseServer = serverMode !== 'off';

    // Local Stockfish did not answer within 30 s — stop it and hand the move over according to the mode.
    const fallbackTimer = canUseServer
      ? window.setTimeout(() => {
          if (cancelled || seq !== botSeqRef.current) return;
          if (serverMode === 'auto') {
            // Default: no questions asked — the move is calculated on the server Stockfish right away.
            handleServerMove('timeout');
            return;
          }
          botHandleRef.current?.cancel();
          patchGame((cur) =>
            cur.id === gameId && cur.fen === expectedFen && cur.status === 'playing' ? { ...cur, botThinking: false } : cur,
          );
          setFallback({ phase: 'offer', reason: 'timeout' });
        }, BOT_FALLBACK_AFTER_MS)
      : null;

    const timer = window.setTimeout(() => {
      if (cancelled || seq !== botSeqRef.current) return;
      if (playRandom) {
        if (fallbackTimer) window.clearTimeout(fallbackTimer);
        const current = gameRef.current;
        if (!current || current.id !== gameId || current.status !== 'playing' || current.fen !== expectedFen) return;
        if (!applyBotMove(null)) {
          const end = detectGameEnd(chessRef.current);
          if (end) finishGame(end);
          else patchGame((cur) => ({ ...cur, botThinking: false }));
        }
        return;
      }
      const handle = botEngine.analyze({
        fen: expectedFen,
        depth: g.difficulty.depth,
        skill: g.difficulty.skill,
        elo: g.difficulty.elo,
        multipv: 1,
      });
      botHandleRef.current = handle;
      handle.promise
        .then((evaluation) => {
          if (cancelled || seq !== botSeqRef.current) return;
          const current = gameRef.current;
          if (!current || current.id !== gameId || current.status !== 'playing' || current.fen !== expectedFen) return;
          if (fallbackTimer) window.clearTimeout(fallbackTimer);
          const applied = applyBotMove(evaluation.bestMove ?? null);
          if (!applied) {
            const end = detectGameEnd(chessRef.current);
            if (end) finishGame(end);
            else patchGame((cur) => ({ ...cur, botThinking: false }));
          }
        })
        .catch((err) => {
          if (cancelled || seq !== botSeqRef.current) return;
          console.error('Bot engine error:', err);
          if (fallbackTimer) window.clearTimeout(fallbackTimer);
          if (serverMode === 'auto') {
            // Do not dead-end: on a broken local engine the server calculates the move automatically.
            handleServerMove('error');
            return;
          }
          patchGame((cur) =>
            cur.id === gameId && cur.fen === expectedFen && cur.status === 'playing' ? { ...cur, botThinking: false } : cur,
          );
          if (serverMode === 'ask') {
            setFallback({ phase: 'offer', reason: 'error' });
            return;
          }
          // Server fallback is switched off: play any legal move so the game never stalls.
          if (!applyBotMove(null)) {
            const end = detectGameEnd(chessRef.current);
            if (end) finishGame(end);
            else patchGame((cur) => ({ ...cur, botThinking: false }));
          }
          toast.error('Локальный Stockfish не ответил — сделан случайный ход. Включите «Серверный Stockfish» в настройках, чтобы считать такие ходы на сервере.');
        });
    }, delay);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      if (fallbackTimer) window.clearTimeout(fallbackTimer);
      botHandleRef.current?.cancel();
    };
    // Only react to a new position / game state — not to thinking flags or clock ticks.
    // Background sessions pause until they are brought to the front again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game?.fen, game?.id, game?.status, phase, active, botRetryTick]);

  // ---------------------------------------------------------------- game clock
  useEffect(() => {
    if (!active || !game || game.status !== 'playing' || !game.timeControl.initial || phase !== 'game') return;
    lastTickRef.current = performance.now();
    const timer = window.setInterval(() => {
      const g = gameRef.current;
      if (!g || g.status !== 'playing' || !g.timeControl.initial) return;
      const now = performance.now();
      const dt = Math.max(0, now - lastTickRef.current);
      lastTickRef.current = now;
      const turn = turnOfFen(g.fen);
      const left = g.clocks[turn] - dt;
      if (left <= 0) {
        patchGame((cur) => ({ ...cur, clocks: { ...cur.clocks, [turn]: 0 } }));
        const winner = opposite(turn);
        finishGame({
          winner,
          reason: 'timeout',
          score: winner === 'w' ? '1-0' : '0-1',
          title: 'Время вышло',
          detail: turn === g.userColor ? 'Ваше время истекло' : 'Время соперника истекло',
        });
        return;
      }
      patchGame((cur) => (cur.id === g.id && cur.status === 'playing' ? { ...cur, clocks: { ...cur.clocks, [turn]: left } } : cur));
    }, 100);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game?.id, game?.status, game?.timeControl.initial, phase, active]);

  // ---------------------------------------------------------------- coach evaluation
  useEffect(() => {
    const g = game;
    if (!active || !g || !g.coach || g.status !== 'playing' || g.botThinking || phase !== 'game') return;
    const fen = g.fen;
    const gameId = g.id;
    const canUseServer = settings.serverEngineMode !== 'off';
    let cancelled = false;
    let serverRequested = false;

    const applyEval = (evaluation: EngineEvaluation, source: 'local' | 'server') => {
      if (cancelled || !evaluation.lines.length) return;
      const current = gameRef.current;
      if (!current || current.id !== gameId || current.fen !== fen || !current.coach || current.status !== 'playing') return;
      patchGame((cur) => ({ ...cur, coachEval: evaluation, coachEvalFen: fen, coachSource: source }));
    };

    // Server coach: same Stockfish, calculated by the server pool when the local analysis engine is unavailable.
    const askServer = () => {
      if (cancelled || serverRequested || !canUseServer) return;
      serverRequested = true;
      const localStatus = analysisEngine.getStatus();
      request<ServerBotReply>(
        'bot:analyze',
        { fen, depth: 12, movetime: 1200, localBot: localStatus === 'loading' || localStatus === 'ready' },
        SERVER_ANALYZE_TIMEOUT_MS,
      )
        .then((reply) => {
          if (!reply || !reply.scoreType || !reply.pv || reply.pv.length === 0) return;
          applyEval(
            {
              lines: [
                {
                  multipv: 1,
                  depth: reply.depth || 0,
                  scoreType: reply.scoreType,
                  value: reply.scoreValue ?? 0,
                  pv: reply.pv,
                },
              ],
              bestMove: reply.bestMove ?? undefined,
              depth: reply.depth || 0,
            },
            'server',
          );
        })
        .catch(() => undefined);
    };

    let fallbackTimer: number | null = null;
    const timer = window.setTimeout(() => {
      const handle = analysisEngine.analyze({ fen, depth: 14, multipv: 1 });
      coachHandleRef.current = handle;
      handle.promise
        .then((evaluation) => {
          if (fallbackTimer) window.clearTimeout(fallbackTimer);
          applyEval(evaluation, 'local');
        })
        .catch(() => {
          if (fallbackTimer) window.clearTimeout(fallbackTimer);
          askServer();
        });
      if (canUseServer) {
        fallbackTimer = window.setTimeout(() => {
          const current = gameRef.current;
          if (cancelled || !current || current.coachEvalFen === fen) return;
          coachHandleRef.current?.cancel();
          askServer();
        }, COACH_FALLBACK_AFTER_MS);
      }
    }, 320);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      if (fallbackTimer) window.clearTimeout(fallbackTimer);
      coachHandleRef.current?.cancel();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game?.fen, game?.id, game?.coach, game?.status, game?.botThinking, phase, active, settings.serverEngineMode]);

  // ---------------------------------------------------------------- undo / hint / draw / resign
  const canUndo = Boolean(game && game.status === 'playing' && game.moves.length > 0 && phase === 'game');

  const handleUndo = () => {
    const g = gameRef.current;
    if (!g || g.status !== 'playing') return;
    botSeqRef.current += 1;
    botEngine.cancelAll();
    hintHandleRef.current?.cancel();
    const chess = chessRef.current;
    let undone = 0;
    while (chess.history().length > 0 && undone < 2) {
      chess.undo();
      undone += 1;
      if (chess.turn() === g.userColor) break;
    }
    if (undone === 0) return;
    const moves = chess.history({ verbose: true });
    const last = moves[moves.length - 1];
    lastTickRef.current = performance.now();
    setHintLoading(false);
    setFallback(IDLE_FALLBACK);
    patchGame((cur) => ({
      ...cur,
      fen: chess.fen(),
      moves,
      lastMove: last ? { from: last.from, to: last.to } : null,
      botThinking: false,
      hint: null,
      hintFen: null,
      coachEvalFen: null,
      coachSource: null,
    }));
    sound.play('notify');
  };

  const handleHint = () => {
    const g = gameRef.current;
    if (!g || g.status !== 'playing' || g.botThinking) return;
    if (turnOfFen(g.fen) !== g.userColor) return;
    if (g.hint && g.hintFen === g.fen) {
      patchGame((cur) => ({ ...cur, hint: null, hintFen: null }));
      return;
    }
    hintHandleRef.current?.cancel();
    setHintLoading(true);
    const fen = g.fen;
    const gameId = g.id;
    const handle = analysisEngine.analyze({ fen, depth: 18, multipv: 1 });
    hintHandleRef.current = handle;
    handle.promise
      .then((evaluation) => {
        setHintLoading(false);
        const current = gameRef.current;
        if (!current || current.id !== gameId || current.fen !== fen || current.status !== 'playing') return;
        const parsed = evaluation.bestMove ? parseUci(evaluation.bestMove) : null;
        if (!parsed) {
          toast.info('В этой позиции уже нет доступных ходов');
          return;
        }
        const chess = new Chess(fen);
        let san = '';
        try {
          san = chess.move({ from: parsed.from, to: parsed.to, promotion: parsed.promotion }).san;
        } catch {
          /* ignore */
        }
        patchGame((cur) => ({ ...cur, hint: { from: parsed.from, to: parsed.to }, hintFen: fen }));
        toast.info(san ? `Подсказка: ${san}` : 'Подсказка показана на доске');
      })
      .catch((err) => {
        setHintLoading(false);
        if (!(err instanceof Error && /cancel/i.test(err.message))) {
          console.error(err);
        }
      });
  };

  const handleDrawOffer = () => {
    const g = gameRef.current;
    if (!g || g.status !== 'playing' || g.botThinking || drawPending) return;
    if (turnOfFen(g.fen) !== g.userColor) {
      toast.info('Предложить ничью можно только в свой ход');
      return;
    }
    setDrawPending(true);
    const fen = g.fen;
    const gameId = g.id;
    const handle = analysisEngine.analyze({ fen, depth: 13, multipv: 1 });
    drawHandleRef.current = handle;
    handle.promise
      .then((evaluation) => {
        setDrawPending(false);
        const current = gameRef.current;
        if (!current || current.id !== gameId || current.fen !== fen || current.status !== 'playing') return;
        const turn = turnOfFen(fen);
        const whiteCp = evalToWhiteCp(evaluation, turn);
        const botPov = current.userColor === 'w' ? -whiteCp : whiteCp;
        const longGame = current.moves.length >= 80;
        const accepts = evaluation.lines.length > 0 && (botPov <= -120 || (longGame && Math.abs(botPov) <= 50));
        if (accepts) {
          finishGame({
            winner: null,
            reason: 'agreement',
            score: '1/2-1/2',
            title: 'Ничья',
            detail: 'Соперник согласился на ничью',
          });
        } else {
          toast.info('Stockfish оценивает позицию в свою пользу и отклоняет ничью.');
        }
      })
      .catch(() => setDrawPending(false));
  };

  const handleResignConfirm = () => {
    const g = gameRef.current;
    if (!g) return;
    setConfirmResign(false);
    const botColor = opposite(g.userColor);
    finishGame({
      winner: botColor,
      reason: 'resign',
      score: botColor === 'w' ? '1-0' : '0-1',
      title: 'Сдача',
      detail: 'Вы сдались. В следующий раз получится!',
    });
  };

  const handleAnalyze = () => {
    const g = gameRef.current;
    if (!g || g.moves.length === 0) return;
    setShowResult(false);
    openAnalysis({ pgn: currentPgn(g), autoRun: true });
  };

  const handleExport = () => {
    const g = gameRef.current;
    if (!g) return;
    downloadText(`gambit-bot-${new Date().toISOString().slice(0, 10)}.pgn`, currentPgn(g));
    toast.success('PGN сохранён');
  };

  // ---------------------------------------------------------------- derived values
  const turn = game ? turnOfFen(game.fen) : 'w';
  const botColor = game ? opposite(game.userColor) : 'b';
  const isUserTurn = Boolean(game && turn === game.userColor);
  const interactive = Boolean(game && game.status === 'playing' && isUserTurn && !game.botThinking && phase === 'game');

  const checkSquare = useMemo<Square | null>(() => {
    if (!game) return null;
    try {
      const chess = new Chess(game.fen);
      return chess.inCheck() ? findKingSquare(chess, chess.turn()) : null;
    } catch {
      return null;
    }
  }, [game?.fen]);

  const targetsFor = useCallback(
    (square: Square): MoveTarget[] => {
      const g = gameRef.current;
      if (!g || g.status !== 'playing') return [];
      const chess = chessRef.current;
      if (chess.fen() !== g.fen) return [];
      if (chess.turn() !== g.userColor) return [];
      try {
        return chess.moves({ square, verbose: true }).map((m) => ({ to: m.to, promotion: m.promotion as PromotionPiece | undefined }));
      } catch {
        return [];
      }
    },
    [],
  );

  const arrows = useMemo(() => {
    if (!game || !game.hint || game.hintFen !== game.fen) return [];
    return [{ from: game.hint.from, to: game.hint.to, color: 'var(--lime)', width: 16 }];
  }, [game?.hint, game?.hintFen, game?.fen]);

  const coachReady = Boolean(game && game.coach && game.coachEval && game.coachEvalFen === game.fen && game.coachEval.lines.length > 0);
  const winPct = coachReady && game?.coachEval ? winProbabilityWhite(game.coachEval, turn) : 50;
  const evalLabel = coachReady && game?.coachEval ? formatEvalNumber(game.coachEval, turn) : game?.coach && game.botThinking ? '…' : '0.00';

  const captured = useMemo(() => capturedPieces(game?.moves ?? []), [game?.moves]);
  const material = useMemo(() => {
    const w = captured.w.reduce((sum, p) => sum + PIECE_VALUES[p], 0);
    const b = captured.b.reduce((sum, p) => sum + PIECE_VALUES[p], 0);
    return { w: w - b, b: b - w };
  }, [captured]);

  // ---------------------------------------------------------------- server-side Stockfish fallback
  const localEngineLabel =
    engineStatus === 'ready'
      ? 'готов'
      : engineStatus === 'loading'
        ? 'загружается…'
        : engineStatus === 'error'
          ? 'не запустился'
          : 'не запущен';

  /** Ask the server Stockfish to calculate the bot's move. The request reports whether our local bot is up. */
  const handleServerMove = (reason?: 'timeout' | 'error') => {
    const g = gameRef.current;
    if (!g || g.status !== 'playing') return;
    const botColor = opposite(g.userColor);
    if (turnOfFen(g.fen) !== botColor) return;
    const expectedFen = g.fen;
    const gameId = g.id;
    // "localBot" answers the server's question: is the player's own Stockfish running or not?
    const localStatus = botEngine.getStatus();
    const localBot = localStatus === 'loading' || localStatus === 'ready';
    const seq = ++botSeqRef.current;
    botHandleRef.current?.cancel();
    setFallback({ phase: 'waiting', localBot, reason, auto: settings.serverEngineMode === 'auto' });
    patchGame((cur) => ({ ...cur, botThinking: true, hint: null, hintFen: null }));

    request<ServerBotReply>(
      'bot:move',
      {
        fen: expectedFen,
        difficulty: { skill: g.difficulty.skill, depth: g.difficulty.depth, elo: g.difficulty.elo ?? null },
        movetime: serverMoveTime(g.difficulty.depth),
        localBot,
      },
      SERVER_MOVE_TIMEOUT_MS,
    )
      .then((reply) => {
        if (seq !== botSeqRef.current) return;
        const current = gameRef.current;
        if (!current || current.id !== gameId || current.status !== 'playing' || current.fen !== expectedFen) return;
        setFallback(IDLE_FALLBACK);
        const parsed = reply?.bestMove ? parseUci(reply.bestMove) : null;
        let applied = parsed ? performMove(parsed.from, parsed.to, parsed.promotion, 'bot') : false;
        if (!applied) {
          // The server returned nothing usable — never stall: play any legal move.
          const legal = chessRef.current.moves({ verbose: true });
          if (legal.length > 0) {
            const randomMove = legal[Math.floor(Math.random() * legal.length)];
            applied = performMove(randomMove.from, randomMove.to, randomMove.promotion as PromotionPiece | undefined, 'bot');
          }
          if (!applied) {
            const end = detectGameEnd(chessRef.current);
            if (end) finishGame(end);
            else patchGame((cur) => ({ ...cur, botThinking: false }));
          }
        }
      })
      .catch((err) => {
        if (seq !== botSeqRef.current) return;
        const current = gameRef.current;
        if (!current || current.id !== gameId || current.fen !== expectedFen || current.status !== 'playing') return;
        patchGame((cur) => ({ ...cur, botThinking: false }));
        setFallback({ phase: 'error', localBot, message: errorMessage(err) });
      });
  };

  /** Decline the server offer for now: hide the banner; the game can be continued via undo / new game. */
  const handleDismissFallback = () => {
    setFallback(IDLE_FALLBACK);
  };

  /** Try the local Stockfish once more (restarts the bot-turn effect without changing the position). */
  const handleLocalRetry = () => {
    setFallback(IDLE_FALLBACK);
    setBotRetryTick((value) => value + 1);
  };

  // ---------------------------------------------------------------- render: setup
  if (phase === 'setup') {
    return (
      <div className="bot-session">
        <div className="page-head">
          <div>
            <span className="eyebrow">
              <Sparkles size={14} aria-hidden="true" /> Арена ботов · {BOT_PERSONAS.length} соперников
            </span>
            <h1 className="page-title">
              Выберите <span className="text-gradient">соперника</span>
            </h1>
            <p className="page-lead">
              От забавных новичков до полной силы Stockfish 19. Можно открыть несколько партий сразу — они живут во вкладках над доской, а
              партии в фоне ждут вашего возвращения.
            </p>
          </div>
        </div>

        <div className="bot-setup-grid">
          <section className="panel setup-panel">
            <div className="panel-heading">
              <span className="step-badge">01</span>
              <div>
                <h2>Выберите соперника</h2>
                <p>У каждого бота свой характер и рейтинг. Сила игры растёт слева направо и сверху вниз.</p>
              </div>
            </div>
            <div className="persona-grid" role="radiogroup" aria-label="Соперник">
              {BOT_PERSONAS.map((persona) => {
                const selected = config.persona.id === persona.id;
                const levelIndex = Math.max(0, BOT_LEVELS.findIndex((b) => b.id === persona.levelId));
                return (
                  <button
                    key={persona.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    className={`persona-card ${selected ? 'active' : ''}`}
                    style={{ ['--bot-accent' as string]: persona.accent }}
                    onClick={() => setConfig((prev) => ({ ...prev, persona }))}
                    data-persona={persona.id}
                    title={persona.tagline}
                  >
                    <span className="persona-avatar" aria-hidden="true">
                      {persona.emoji}
                    </span>
                    <span className="persona-body">
                      <span className="persona-top">
                        <b>{persona.name}</b>
                        <span className="difficulty-rating">{persona.rating}</span>
                      </span>
                      <span className="difficulty-tagline">{persona.tagline}</span>
                      <span className="skill-meter" aria-hidden="true">
                        {Array.from({ length: 10 }).map((_, i) => (
                          <i key={i} className={i < Math.max(1, Math.round(((levelIndex + 1) / BOT_LEVELS.length) * 10)) ? 'on' : ''} />
                        ))}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="panel-heading second">
              <span className="step-badge">02</span>
              <div>
                <h2>Ваш цвет</h2>
                <p>Играйте белыми, чёрными или доверьте выбор жребию.</p>
              </div>
            </div>
            <div className="segmented color-select" role="radiogroup" aria-label="Ваш цвет">
              {(
                [
                  { value: 'w', label: 'Белые', img: pieceImage({ color: 'w', type: 'k' }, settings.pieceSet) },
                  { value: 'random', label: 'Жребий', icon: Sparkles },
                  { value: 'b', label: 'Чёрные', img: pieceImage({ color: 'b', type: 'k' }, settings.pieceSet) },
                ] as Array<{ value: Color | 'random'; label: string; img?: string; icon?: typeof Sparkles }>
              ).map((option) => {
                const active = config.color === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={`segment ${active ? 'active' : ''}`}
                    onClick={() => setConfig((prev) => ({ ...prev, color: option.value }))}
                    data-color={option.value}
                  >
                    {option.img ? <img src={option.img} alt="" /> : option.icon ? <option.icon size={18} aria-hidden="true" /> : null}
                    <span>{option.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="panel-heading second">
              <span className="step-badge">03</span>
              <div>
                <h2>Контроль времени</h2>
                <p>Часы идут с первого хода. Инкремент добавляется после каждого вашего хода.</p>
              </div>
            </div>
            <div className="tc-grid" role="radiogroup" aria-label="Контроль времени">
              {TIME_CONTROLS.map((tc) => {
                const active = config.timeControl.id === tc.id;
                return (
                  <button
                    key={tc.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={`tc-chip ${active ? 'active' : ''}`}
                    onClick={() => setConfig((prev) => ({ ...prev, timeControl: tc }))}
                    data-time-control={tc.id}
                  >
                    <Clock3 size={15} aria-hidden="true" />
                    <span>{tc.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="panel-heading second">
              <span className="step-badge">04</span>
              <div>
                <h2>Время на ход</h2>
                <p>Минимальная пауза бота перед ходом — чтобы он не выпаливал ходы мгновенно. Сам поиск Stockfish идёт поверх паузы.</p>
              </div>
            </div>
            <div className="tc-grid" role="radiogroup" aria-label="Время на ход бота">
              {BOT_THINK_OPTIONS.map((option) => {
                const active = config.thinkMs === option.ms;
                return (
                  <button
                    key={option.ms}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={`tc-chip ${active ? 'active' : ''}`}
                    onClick={() => setConfig((prev) => ({ ...prev, thinkMs: option.ms }))}
                    data-think-ms={option.ms}
                    data-testid={`think-option-${option.ms}`}
                  >
                    <Clock3 size={15} aria-hidden="true" />
                    <span>{option.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="coach-option">
              <span className="setting-icon" aria-hidden="true">
                <Eye size={18} />
              </span>
              <span className="setting-copy">
                <span className="setting-label">Тренер во время партии</span>
                <span className="setting-desc">Оценка позиции, лучшие варианты от Stockfish и кнопка подсказки. Можно переключить в любой момент.</span>
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={config.coach}
                aria-label="Тренер во время партии"
                className={`switch ${config.coach ? 'on' : ''}`}
                onClick={() => setConfig((prev) => ({ ...prev, coach: !prev.coach }))}
              >
                <span className="switch-thumb" />
              </button>
            </div>
          </section>

          <aside className="panel setup-summary">
            <span className="summary-label">Ваш соперник</span>
            <div className="summary-bot" style={{ ['--bot-accent' as string]: config.persona.accent }}>
              <span className="summary-bot-avatar" aria-hidden="true">
                {config.persona.emoji}
              </span>
              <div>
                <h3>{config.persona.name}</h3>
                <p>{config.persona.tagline}</p>
              </div>
              <span className="difficulty-rating big">{config.persona.rating}</span>
            </div>

            <dl className="summary-list">
              <div>
                <dt>Ваш цвет</dt>
                <dd>{config.color === 'w' ? 'Белые' : config.color === 'b' ? 'Чёрные' : 'Жребий'}</dd>
              </div>
              <div>
                <dt>Контроль времени</dt>
                <dd>{config.timeControl.label}</dd>
              </div>
              <div>
                <dt>Время на ход</dt>
                <dd>{BOT_THINK_OPTIONS.find((o) => o.ms === config.thinkMs)?.label ?? `${config.thinkMs / 1000} с`}</dd>
              </div>
              <div>
                <dt>Тренер</dt>
                <dd>{config.coach ? 'Включён' : 'Выключен'}</dd>
              </div>
              <div>
                <dt>Движок</dt>
                <dd>
                  Stockfish 19 Lite <span data-testid="local-engine-label">· локальный {localEngineLabel}</span>
                </dd>
              </div>
            </dl>
            <p className="summary-hint engine-fallback-hint">
              <Server size={14} aria-hidden="true" /> Если локальный Stockfish не запустится или не ответит за 30 секунд, можно отправить расчёт хода
              на серверный Stockfish (до 500 расчётов одновременно).
            </p>

            <button type="button" className="btn btn-primary btn-xl btn-block" onClick={handleStartFromSetup} data-testid="start-bot-game">
              <Swords size={19} aria-hidden="true" /> Начать партию
            </button>
            <p className="summary-hint">
              <Lightbulb size={14} aria-hidden="true" /> Совет: начните с «Рокировочки» или «Ферзька» — при включённом тренере вы быстро
              увидите свои типичные ошибки.
            </p>

            <div className="summary-pieces" aria-hidden="true">
              <img src={pieceImage({ color: 'w', type: 'n' }, settings.pieceSet)} alt="" />
              <img src={pieceImage({ color: 'w', type: 'q' }, settings.pieceSet)} alt="" />
              <img src={pieceImage({ color: 'b', type: 'k' }, settings.pieceSet)} alt="" />
            </div>
          </aside>
        </div>
      </div>
    );
  }

  // ---------------------------------------------------------------- render: game
  if (!game) return null;

  const userOutcome = game.result ? resultForPlayer(game.result, game.userColor) : null;
  const userLost = userOutcome === 'loss';
  const tone = userOutcome === 'win' ? 'win' : userOutcome === 'loss' ? 'loss' : 'draw';
  const movesCount = Math.ceil(game.moves.length / 2);

  return (
    <div className="bot-session">
      <div className="game-topline">
        <button type="button" className="btn btn-ghost btn-sm" onClick={requestNewGame}>
          <ArrowLeft size={16} aria-hidden="true" /> К настройке партии
        </button>
        <div className="game-meta-pills">
          <span className="meta-pill">
            <BotIcon size={14} aria-hidden="true" /> {game.difficulty.name}
          </span>
          <span className="meta-pill">
            <Clock3 size={14} aria-hidden="true" /> {game.timeControl.label}
          </span>
          <span className={`meta-pill ${game.coach ? 'accent' : ''}`}>
            {game.coach ? <Eye size={14} aria-hidden="true" /> : <EyeOff size={14} aria-hidden="true" />} Тренер {game.coach ? 'вкл' : 'выкл'}
          </span>
          <span className={`meta-pill engine-status-pill status-${engineStatus}`} data-testid="engine-status" title="Локальный движок Stockfish в вашем браузере">
            <Cpu size={14} aria-hidden="true" /> Stockfish: {localEngineLabel}
          </span>
        </div>
      </div>

      <div className="game-layout">
        <section className="game-board-col">
          <div className="player-card bot">
            <div className="player-avatar persona" aria-hidden="true" style={{ ['--bot-accent' as string]: game.difficulty.accent }}>
              {game.difficulty.emoji ?? (() => {
                const Icon = LEVEL_ICONS[game.difficulty.id] ?? BotIcon;
                return <Icon size={22} />;
              })()}
            </div>
            <div className="player-info">
              <div className="player-name-row">
                <b>{game.difficulty.name}</b>
                <span className="player-rating">{game.difficulty.rating}</span>
              </div>
              <div className="player-sub">
                {game.status === 'finished' ? (
                  'Партия завершена'
                ) : game.botThinking ? (
                  <span className="thinking">
                    <span className="spinner-dot" aria-hidden="true" /> Думает…
                  </span>
                ) : turn === botColor ? (
                  'Ход соперника'
                ) : (
                  'Ожидает вашего хода'
                )}
              </div>
            </div>
            <div className="player-captured" aria-label="Взятые фигуры">
              {captured.b.map((p, i) => (
                <img key={`${p}-${i}`} src={pieceImage({ color: 'w', type: p as PieceSymbol }, settings.pieceSet)} alt="" />
              ))}
              {material.b > 0 && <span className="material-plus">+{material.b}</span>}
            </div>
            {game.timeControl.initial > 0 && (
              <div
                className={`player-clock ${game.status === 'playing' && turn === botColor ? 'active' : ''} ${
                  game.status === 'playing' && turn === botColor && game.clocks[botColor] < 20000 ? 'low' : ''
                }`}
                data-testid="bot-clock"
              >
                {formatClock(game.clocks[botColor])}
              </div>
            )}
          </div>

          <div className={`board-stage ${game.coach ? 'with-eval' : ''}`}>
            {game.coach && <EvalBar winPct={winPct} orientation={game.userColor} label={evalLabel} muted={!coachReady} />}
            <div className="board-wrap">
              <Board
                fen={game.fen}
                orientation={game.userColor}
                targetsFor={targetsFor}
                onMove={handleUserMove}
                interactive={interactive}
                lastMove={game.lastMove}
                checkSquare={checkSquare}
                arrows={arrows}
                showCoordinates={settings.showCoordinates}
              />
            </div>
          </div>

          {fallback.phase !== 'idle' && game.status === 'playing' && turn === botColor && (
            <div className={`engine-fallback ${fallback.phase}`} role="status" data-testid="server-bot-offer">
              <span className="engine-fallback-icon" aria-hidden="true">
                {fallback.phase === 'waiting' ? <span className="spinner-dot" /> : <Server size={18} />}
              </span>
              <div className="engine-fallback-copy">
                {fallback.phase === 'offer' && (
                  <>
                    <b>
                      {fallback.reason === 'error'
                        ? 'Локальный Stockfish не запустился'
                        : 'Локальный Stockfish не отвечает уже 30 секунд'}
                    </b>
                    <span>
                      Слабый компьютер или браузер не тянет движок? Примите расчёт на серверном Stockfish или отклоните его — в
                      заявке будет указано, что ваш бот {engineStatus === 'error' ? 'не запущен' : 'запущен'}. Сервер принимает до 500
                      расчётов одновременно.
                    </span>
                  </>
                )}
                {fallback.phase === 'waiting' && (
                  <>
                    <b>{fallback.auto ? 'Локальный Stockfish не ответил — ход считает серверный Stockfish…' : 'Серверный Stockfish считает ход…'}</b>
                    <span>
                      Заявка отправлена: ваш локальный бот {fallback.localBot ? 'запущен' : 'не запущен'}. Обычно ответ приходит за 1–3
                      секунды, при большой очереди — дольше.
                    </span>
                  </>
                )}
                {fallback.phase === 'error' && (
                  <>
                    <b>Серверный расчёт не удался</b>
                    <span>
                      {fallback.message || 'Попробуйте ещё раз чуть позже.'} Ваш локальный бот: {fallback.localBot ? 'запущен' : 'не запущен'}.
                    </span>
                  </>
                )}
              </div>
              <div className="engine-fallback-actions">
                {(fallback.phase === 'offer' || fallback.phase === 'error') && (
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => handleServerMove()} data-testid="server-bot-compute">
                    <Server size={14} aria-hidden="true" /> {fallback.phase === 'error' ? 'Повторить запрос' : 'Принять: посчитать на сервере'}
                  </button>
                )}
                {(fallback.phase === 'offer' || fallback.phase === 'error') && (
                  <button type="button" className="btn btn-secondary btn-sm" onClick={handleLocalRetry} data-testid="server-bot-local">
                    <RotateCcw size={14} aria-hidden="true" />{' '}
                    {fallback.reason === 'timeout' ? 'Ждать локально ещё 30 с' : 'Попробовать локально снова'}
                  </button>
                )}
                {(fallback.phase === 'offer' || fallback.phase === 'error') && (
                  <button type="button" className="btn btn-ghost btn-sm" onClick={handleDismissFallback} data-testid="server-bot-dismiss">
                    Отклонить
                  </button>
                )}
                {fallback.phase === 'waiting' && (
                  <button type="button" className="btn btn-ghost btn-sm" onClick={handleLocalRetry} data-testid="server-bot-cancel">
                    Отменить и попробовать локально
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="player-card user">
            <div className="player-avatar user-avatar" aria-hidden="true">
              <User size={22} />
            </div>
            <div className="player-info">
              <div className="player-name-row">
                <b>Вы</b>
                <span className="player-rating">{game.userColor === 'w' ? 'белые' : 'чёрные'}</span>
              </div>
              <div className="player-sub">
                {game.status === 'finished' ? game.result?.detail : isUserTurn ? (game.botThinking ? 'Ход соперника' : 'Ваш ход') : 'Ход соперника'}
              </div>
            </div>
            <div className="player-captured" aria-label="Взятые фигуры">
              {captured.w.map((p, i) => (
                <img key={`${p}-${i}`} src={pieceImage({ color: 'b', type: p as PieceSymbol }, settings.pieceSet)} alt="" />
              ))}
              {material.w > 0 && <span className="material-plus">+{material.w}</span>}
            </div>
            {game.timeControl.initial > 0 && (
              <div
                className={`player-clock ${game.status === 'playing' && isUserTurn ? 'active' : ''} ${
                  game.status === 'playing' && isUserTurn && game.clocks[game.userColor] < 20000 ? 'low' : ''
                }`}
                data-testid="user-clock"
              >
                {formatClock(game.clocks[game.userColor])}
              </div>
            )}
          </div>

          <div className="game-controls">
            <button
              type="button"
              className={`btn btn-control ${game.hint && game.hintFen === game.fen ? 'active' : ''}`}
              onClick={handleHint}
              disabled={!interactive || hintLoading}
              data-testid="hint-btn"
            >
              {hintLoading ? <span className="spinner-dot" aria-hidden="true" /> : <Lightbulb size={16} aria-hidden="true" />}
              <span>{hintLoading ? 'Ищу ход…' : game.hint && game.hintFen === game.fen ? 'Скрыть подсказку' : 'Подсказка'}</span>
            </button>
            <button type="button" className="btn btn-control" onClick={handleUndo} disabled={!canUndo} data-testid="undo-btn">
              <Undo2 size={16} aria-hidden="true" /> <span>Отменить ход</span>
            </button>
            <button type="button" className="btn btn-control" onClick={handleDrawOffer} disabled={!interactive || drawPending} data-testid="draw-btn">
              {drawPending ? <span className="spinner-dot" aria-hidden="true" /> : <Handshake size={16} aria-hidden="true" />}
              <span>{drawPending ? 'Спрашиваю…' : 'Ничья'}</span>
            </button>
            <button type="button" className="btn btn-control danger" onClick={() => setConfirmResign(true)} disabled={game.status !== 'playing'} data-testid="resign-btn">
              <Flag size={16} aria-hidden="true" /> <span>Сдаться</span>
            </button>
          </div>
        </section>

        <aside className="game-side panel">
          <div className="side-head">
            <div>
              <span className="side-eyebrow">Партия с ботом</span>
              <h2>Ход за ходом</h2>
            </div>
            <button type="button" className="btn btn-ghost btn-sm" onClick={requestNewGame}>
              Новая
            </button>
          </div>

          {game.status === 'finished' && game.result && (
            <div className={`result-banner result-${tone}`}>
              <span className="result-banner-icon" aria-hidden="true">
                {tone === 'win' ? <Crown size={20} /> : tone === 'loss' ? <Flag size={20} /> : <Handshake size={20} />}
              </span>
              <div>
                <b>{resultHeadline(game.result, game.userColor)}</b>
                <span>{game.result.detail}</span>
              </div>
              <button type="button" className="btn btn-primary btn-sm" onClick={rematch}>
                <RotateCcw size={14} aria-hidden="true" /> Реванш
              </button>
            </div>
          )}

          <div className="coach-card">
            <div className="coach-head">
              <span className="coach-title">
                <Cpu size={15} aria-hidden="true" /> Тренер Stockfish{game.coachSource === 'server' ? ' · сервер' : ''}
              </span>
              <button
                type="button"
                className={`mini-switch ${game.coach ? 'on' : ''}`}
                role="switch"
                aria-checked={game.coach}
                aria-label="Тренер"
                onClick={() => patchGame((cur) => ({ ...cur, coach: !cur.coach }))}
              >
                <span />
              </button>
            </div>
            {game.coach ? (
              <>
                <div className="coach-eval">
                  <span className={`coach-eval-value ${coachReady && winPct > 52 ? 'white-edge' : coachReady && winPct < 48 ? 'black-edge' : ''}`}>
                    {evalLabel}
                  </span>
                  <span className="coach-eval-note">
                    {!coachReady
                      ? game.botThinking
                        ? 'Соперник думает над ходом…'
                        : 'Оценка позиции считается…'
                      : winPct > 62
                        ? 'Белые близки к победе'
                        : winPct < 38
                          ? 'Чёрные близки к победе'
                          : 'Примерно равная игра'}
                  </span>
                  {coachReady && game.coachEval && (
                    <span className="coach-depth">глубина {game.coachEval.depth}</span>
                  )}
                </div>
                {coachReady && game.coachEval ? (
                  <EngineLines evaluation={game.coachEval} fen={game.fen} maxLines={2} compact />
                ) : (
                  <div className="engine-lines engine-lines-empty compact">
                    <div className="engine-skeleton" />
                    <div className="engine-skeleton short" />
                  </div>
                )}
              </>
            ) : (
              <p className="coach-off">
                Тренер выключен. Включите переключатель, чтобы видеть оценку позиции, лучшие варианты и использовать подсказки.
              </p>
            )}
          </div>

          <div className="moves-card">
            <div className="moves-head">
              <span>Ходы</span>
              <span>{game.moves.length > 0 ? `${movesCount} ${movesCount === 1 ? 'ход' : movesCount < 5 ? 'хода' : 'ходов'}` : 'начало'}</span>
            </div>
            <MoveList moves={game.moves} emptyText="Ходов пока нет. Сделайте первый!" />
          </div>

          <div className="side-actions">
            <button type="button" className="btn btn-secondary btn-block" onClick={handleAnalyze} disabled={game.moves.length === 0} data-testid="analyze-game">
              <ScanSearch size={17} aria-hidden="true" /> Разобрать партию
            </button>
            <button type="button" className="btn btn-ghost btn-block" onClick={handleExport} disabled={game.moves.length === 0}>
              <Download size={16} aria-hidden="true" /> Скачать PGN
            </button>
          </div>
        </aside>
      </div>

      <Modal
        open={active && showResult && Boolean(game.result)}
        onClose={() => setShowResult(false)}
        size="sm"
        className="result-modal"
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={goToSetup}>
              Новая партия
            </button>
            <button type="button" className="btn btn-secondary" onClick={handleAnalyze} disabled={game.moves.length === 0}>
              <ScanSearch size={16} aria-hidden="true" /> Разбор
            </button>
            <button type="button" className="btn btn-primary" onClick={rematch} data-testid="rematch-btn">
              <RotateCcw size={16} aria-hidden="true" /> Реванш
            </button>
          </>
        }
      >
        {game.result && (
          <div className={`result-modal-body result-${tone}`}>
            <span className="result-emblem" aria-hidden="true">
              {tone === 'win' ? <Crown size={38} /> : tone === 'loss' ? <Frown size={38} /> : <Handshake size={38} />}
            </span>
            <h2>{resultHeadline(game.result, game.userColor)}</h2>
            <p>{game.result.detail}</p>
            <div className="result-facts">
              <span>
                Соперник: <b>{game.difficulty.name}</b>
              </span>
              <span>
                Ходов: <b>{movesCount}</b>
              </span>
              <span>
                Счёт: <b>{game.result.score}</b>
              </span>
            </div>
            <p className="result-tip">
              {userLost
                ? 'Откройте разбор партии: Stockfish покажет, где именно оценка качнулась в пользу соперника.'
                : tone === 'win'
                  ? 'Отличная партия! Разбор покажет, были ли у соперника шансы и где вы сыграли особенно точно.'
                  : 'Разбор поможет понять, где можно было дожать соперника.'}
            </p>
          </div>
        )}
      </Modal>

      <ConfirmModal
        open={active && confirmResign}
        title="Сдаться?"
        message="Партия будет завершена, а победа достанется Stockfish. Вы сможете разобрать эту партию позже."
        confirmLabel="Сдаться"
        tone="danger"
        onConfirm={handleResignConfirm}
        onCancel={() => setConfirmResign(false)}
      />
      <ConfirmModal
        open={active && confirmAbort}
        title="Прервать партию?"
        message="Текущая партия не сохранится в историю. Вы вернётесь к выбору соперника и настроек."
        confirmLabel="Прервать"
        tone="danger"
        onConfirm={goToSetup}
        onCancel={() => setConfirmAbort(false)}
      />
    </div>
  );
}
