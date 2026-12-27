import {
  ArrowLeft,
  Bot as BotIcon,
  Clock3,
  Download,
  Handshake,
  Pause,
  Play,
  RotateCcw,
  ScanSearch,
  Sparkles,
  Swords,
  Timer,
  Zap,
} from 'lucide-react';
import { Chess, type Color, type Move } from 'chess.js';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Board } from '../components/Board';
import { MoveList } from '../components/MoveList';
import { useToast } from '../components/Toast';
import { buildPgn, detectGameEnd, findKingSquare, parseUci, pieceImage, turnOfFen } from '../lib/chessUtils';
import { BOT_PERSONAS, personaDifficulty } from '../lib/constants';
import { botEngine } from '../lib/engine';
import { useNavigation, useSettings } from '../lib/settingsContext';
import { sound } from '../lib/sounds';
import type { BotDifficulty, BotPersona, GameResult } from '../types';
import { BOT_THINK_OPTIONS } from './BotSession';

interface BotBattleProps {
  active: boolean;
  onHistoryChange: () => void;
}

/** «Мгновенно» + the same pause options as in a game against the bot. */
const BATTLE_THINK_OPTIONS: Array<{ ms: number; label: string }> = [{ ms: 0, label: 'Мгновенно' }, ...BOT_THINK_OPTIONS];

interface BattleGame {
  id: string;
  white: BotDifficulty;
  black: BotDifficulty;
  thinkMs: number;
  fen: string;
  moves: Move[];
  lastMove: { from: string; to: string } | null;
  status: 'playing' | 'finished';
  result: GameResult | null;
  paused: boolean;
  thinkingColor: Color | null;
}

const pickPersona = (id: string, fallback: number): BotPersona => BOT_PERSONAS.find((p) => p.id === id) ?? BOT_PERSONAS[Math.min(fallback, BOT_PERSONAS.length - 1)];

function BattlePicker({
  side,
  label,
  persona,
  onChange,
}: {
  side: Color;
  label: string;
  persona: BotPersona;
  onChange: (persona: BotPersona) => void;
}) {
  return (
    <div className={`battle-picker side-${side}`} style={{ ['--pick-accent' as string]: persona.accent }} data-testid={`battle-picker-${side}`}>
      <div className="battle-picker-head">
        <span className={`battle-side-dot side-${side}`} aria-hidden="true" />
        <b>{label}</b>
        <span className="battle-picker-current" data-testid={`battle-current-${side}`}>
          {persona.emoji} {persona.name} <em>{persona.rating}</em>
        </span>
      </div>
      <div className="battle-picker-list" role="radiogroup" aria-label={`Соперник за ${side === 'w' ? 'белых' : 'чёрных'}`}>
        {BOT_PERSONAS.map((p) => {
          const active = p.id === persona.id;
          return (
            <button
              key={p.id}
              type="button"
              role="radio"
              aria-checked={active}
              className={`battle-persona ${active ? 'active' : ''}`}
              style={{ ['--bot-accent' as string]: p.accent }}
              onClick={() => onChange(p)}
              data-persona={p.id}
              data-testid={`battle-${side}-${p.id}`}
              title={p.tagline}
            >
              <span className="battle-persona-emoji" aria-hidden="true">
                {p.emoji}
              </span>
              <span className="battle-persona-name">{p.name}</span>
              <em>{p.rating}</em>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/**
 * «Битва ботов»: два характера из арены играют друг с другом.
 * Оба соперника настраиваются независимо, а минимальное время на ход задаётся для обоих сразу.
 */
export function BotBattle({ active, onHistoryChange }: BotBattleProps) {
  const { settings } = useSettings();
  const { openAnalysis } = useNavigation();
  const toast = useToast();

  const [phase, setPhase] = useState<'setup' | 'game'>('setup');
  const [whitePersona, setWhitePersona] = useState<BotPersona>(() => pickPersona('peshkin', 0));
  const [blackPersona, setBlackPersona] = useState<BotPersona>(() => pickPersona('rokirovo4ka', 6));
  const [thinkMs, setThinkMs] = useState(800);
  const [game, setGame] = useState<BattleGame | null>(null);

  const gameRef = useRef<BattleGame | null>(null);
  const chessRef = useRef<Chess>(new Chess());
  const seqRef = useRef(0);
  const handleRef = useRef<ReturnType<typeof botEngine.analyze> | null>(null);
  const engineWarnedRef = useRef(false);
  const [hasHistory, setHasHistory] = useState(false);

  useEffect(() => {
    setHasHistory(Boolean(gameRef.current && gameRef.current.moves.length > 0));
  }, [game?.moves.length]);

  useEffect(() => {
    if (!active) return;
    onHistoryChange();
  }, [active, onHistoryChange]);

  const startBattle = useCallback((white: BotPersona, black: BotPersona, think: number) => {
    seqRef.current += 1;
    botEngine.cancelAll();
    handleRef.current = null;
    engineWarnedRef.current = false;
    const chess = new Chess();
    chessRef.current = chess;
    const fresh: BattleGame = {
      id: `battle-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      white: personaDifficulty(white),
      black: personaDifficulty(black),
      thinkMs: think,
      fen: chess.fen(),
      moves: [],
      lastMove: null,
      status: 'playing',
      result: null,
      paused: false,
      thinkingColor: null,
    };
    gameRef.current = fresh;
    setGame(fresh);
    setPhase('game');
    sound.play('start');
  }, []);

  // ---------------------------------------------------------------- bot-vs-bot loop
  useEffect(() => {
    const g = gameRef.current;
    if (phase !== 'game' || !active || !g || g.status !== 'playing' || g.paused) return;
    const side = turnOfFen(g.fen);
    const difficulty = side === 'w' ? g.white : g.black;
    const gameId = g.id;
    const expectedFen = g.fen;
    const chess = chessRef.current;
    let cancelled = false;
    const seq = ++seqRef.current;

    const patch = (fn: (cur: BattleGame) => BattleGame) => {
      const cur = gameRef.current;
      if (!cur || cur.id !== gameId || cur.status !== 'playing' || cur.fen !== expectedFen) return;
      const next = fn(cur);
      gameRef.current = next;
      setGame(next);
    };
    patch((cur) => ({ ...cur, thinkingColor: side }));

    // Super-noob personas sometimes play a random legal move instead of asking Stockfish.
    const blunder = difficulty.blunder ?? 0;
    const playRandom = blunder > 0 && Math.random() < blunder;
    const delay = Math.max(g.thinkMs, playRandom ? 420 + Math.random() * 480 : 380);

    const commit = (uci: string | null) => {
      if (cancelled || seq !== seqRef.current) return;
      const cur = gameRef.current;
      if (!cur || cur.id !== gameId || cur.status !== 'playing' || cur.fen !== expectedFen) return;
      let move: Move | null = null;
      const parsed = uci ? parseUci(uci) : null;
      if (parsed) {
        try {
          move = chess.move({ from: parsed.from, to: parsed.to, promotion: parsed.promotion });
        } catch {
          move = null;
        }
      }
      if (!move) {
        // Engine gave nothing usable — any legal move keeps the battle going.
        const legal = chess.moves({ verbose: true });
        if (legal.length > 0) move = chess.move(legal[Math.floor(Math.random() * legal.length)]);
      }
      if (!move) return;
      const end = detectGameEnd(chess);
      const next: BattleGame = {
        ...cur,
        fen: chess.fen(),
        moves: [...cur.moves, move],
        lastMove: { from: move.from, to: move.to },
        thinkingColor: null,
        status: end ? 'finished' : 'playing',
        result: end,
        paused: end ? false : cur.paused,
      };
      gameRef.current = next;
      setGame(next);
      if (move.san.includes('+') || move.san.includes('#')) sound.play('check');
      else if (move.captured) sound.play('capture');
      else sound.play('move');
      if (end) {
        handleRef.current = null;
        sound.play(end.winner ? 'win' : 'draw');
      }
    };

    const timer = window.setTimeout(() => {
      if (cancelled || seq !== seqRef.current) return;
      if (playRandom) {
        commit(null);
        return;
      }
      try {
        const handle = botEngine.analyze({
          fen: expectedFen,
          depth: difficulty.depth,
          skill: difficulty.skill,
          elo: difficulty.elo,
          multipv: 1,
        });
        handleRef.current = handle;
        handle.promise
          .then((evaluation) => commit(evaluation.bestMove ?? null))
          .catch((err) => {
            if (cancelled || seq !== seqRef.current) return;
            console.warn('Battle engine error:', err);
            if (!engineWarnedRef.current) {
              engineWarnedRef.current = true;
              toast.error('Локальный Stockfish не ответил — боты продолжают играть, но ходы могут быть случайными.');
            }
            commit(null);
          });
      } catch (err) {
        console.warn('Battle engine error:', err);
        commit(null);
      }
    }, delay);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      handleRef.current?.cancel();
      handleRef.current = null;
    };
    // Only react to a new position / game state — not to thinking flags.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, active, game?.id, game?.fen, game?.status, game?.paused]);

  if (phase === 'setup' || !game) {
    const whiteDifficulty = personaDifficulty(whitePersona);
    const blackDifficulty = personaDifficulty(blackPersona);
    return (
      <div className="battle-wrap" data-testid="battle-setup">
        <div className="bot-setup-grid battle-setup-grid">
          <section className="panel setup-panel">
            <div className="panel-heading">
              <span className="step-badge">
                <BotIcon size={16} />
              </span>
              <div>
                <h2>Битва ботов: кто против кого?</h2>
                <p>
                  Два характера из арены играют друг с другом. Соперника для белых и для чёрных выбирайте по отдельности — силы могут быть
                  любыми, от супер-нуба до Stockfish Max.
                </p>
              </div>
            </div>

            <div className="battle-pickers">
              <BattlePicker side="w" label="Белые" persona={whitePersona} onChange={setWhitePersona} />
              <BattlePicker side="b" label="Чёрные" persona={blackPersona} onChange={setBlackPersona} />
            </div>

            <div className="panel-heading second">
              <span className="step-badge">02</span>
              <div>
                <h2>Минимальное время на ход</h2>
                <p>Пауза перед каждым ходом обоих ботов — чтобы сильные движки не выносили партию мгновенно. Работает и в игре против бота.</p>
              </div>
            </div>
            <div className="tc-grid" role="radiogroup" aria-label="Минимальное время на ход">
              {BATTLE_THINK_OPTIONS.map((option) => {
                const active = thinkMs === option.ms;
                const Icon = option.ms === 0 ? Zap : Clock3;
                return (
                  <button
                    key={option.ms}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={`tc-chip ${active ? 'active' : ''}`}
                    onClick={() => setThinkMs(option.ms)}
                    data-think-ms={option.ms}
                    data-testid={`battle-think-${option.ms}`}
                  >
                    <Icon size={15} aria-hidden="true" />
                    <span>{option.label}</span>
                  </button>
                );
              })}
            </div>
          </section>

          <aside className="panel setup-summary">
            <span className="summary-label">Битва ботов</span>
            <div className="battle-vs-card">
              {[whiteDifficulty, blackDifficulty].map((bot, index) => (
                <div key={index} className="battle-vs-bot" style={{ ['--bot-accent' as string]: bot.accent }}>
                  <span className="summary-bot-avatar" aria-hidden="true">
                    {bot.emoji}
                  </span>
                  <div>
                    <b>
                      {bot.name} <em>{bot.rating}</em>
                    </b>
                    <span>{index === 0 ? 'Белые' : 'Чёрные'}</span>
                  </div>
                </div>
              ))}
              <span className="battle-vs-mark" aria-hidden="true">
                <Swords size={18} />
              </span>
            </div>

            <dl className="summary-list">
              <div>
                <dt>Формат</dt>
                <dd>Бот против бота</dd>
              </div>
              <div>
                <dt>Время на ход</dt>
                <dd>{BATTLE_THINK_OPTIONS.find((o) => o.ms === thinkMs)?.label ?? `${thinkMs / 1000} с`}</dd>
              </div>
              <div>
                <dt>Движок</dt>
                <dd>Stockfish 19 Lite · локальный</dd>
              </div>
            </dl>
            <p className="summary-hint">
              <Sparkles size={14} aria-hidden="true" /> Партию можно поставить на паузу, перезапустить, скачать в PGN или отправить в разбор.
            </p>

            <button
              type="button"
              className="btn btn-primary btn-xl btn-block"
              onClick={() => startBattle(whitePersona, blackPersona, thinkMs)}
              data-testid="battle-start"
            >
              <Swords size={19} aria-hidden="true" /> Начать битву
            </button>
            <p className="summary-hint">
              <Timer size={14} aria-hidden="true" /> Совет: «Чайник» против «Нубика» — весёлый хаос, а «Рокировочка» против «Гроссмейстера» —
              честная проверка сил.
            </p>

            <div className="summary-pieces" aria-hidden="true">
              <img src={pieceImage({ color: 'w', type: 'n' }, settings.pieceSet)} alt="" />
              <img src={pieceImage({ color: 'w', type: 'q' }, settings.pieceSet)} alt="" />
              <img src={pieceImage({ color: 'b', type: 'n' }, settings.pieceSet)} alt="" />
            </div>
          </aside>
        </div>
      </div>
    );
  }

  const turn = turnOfFen(game.fen);
  const checkSquare = (() => {
    try {
      const chess = new Chess(game.fen);
      return chess.inCheck() ? findKingSquare(chess, turn) : null;
    } catch {
      return null;
    }
  })();
  const white = game.white;
  const black = game.black;
  const thinkLabel = BATTLE_THINK_OPTIONS.find((o) => o.ms === game.thinkMs)?.label ?? `${game.thinkMs / 1000} с`;
  const playerCard = (bot: BotDifficulty, color: Color) => {
    const isTurn = game.status === 'playing' && turn === color;
    const thinking = isTurn && !game.paused && game.thinkingColor === color;
    return (
      <div className={`player-card bot battle-player ${isTurn ? 'is-turn' : ''}`} data-testid={`battle-player-${color}`}>
        <div className="player-avatar persona" aria-hidden="true" style={{ ['--bot-accent' as string]: bot.accent }}>
          {bot.emoji ?? '🤖'}
        </div>
        <div className="player-info">
          <div className="player-name-row">
            <b>{bot.name}</b>
            <span className="player-rating">{bot.rating}</span>
            <span className={`battle-color-chip side-${color}`}>{color === 'w' ? 'белые' : 'чёрные'}</span>
          </div>
          <div className="player-sub">
            {game.status === 'finished' ? (
              'Партия завершена'
            ) : game.paused ? (
              'Пауза'
            ) : thinking ? (
              <span className="thinking">
                <span className="spinner-dot" aria-hidden="true" /> Думает…
              </span>
            ) : isTurn ? (
              'Готовится к ходу'
            ) : (
              'Ждёт хода соперника'
            )}
          </div>
        </div>
      </div>
    );
  };

  const handleBack = () => {
    seqRef.current += 1;
    botEngine.cancelAll();
    handleRef.current = null;
    setPhase('setup');
  };

  const handleRestart = () => {
    const current = gameRef.current;
    if (!current) return;
    const whiteP = BOT_PERSONAS.find((p) => p.id === current.white.id) ?? whitePersona;
    const blackP = BOT_PERSONAS.find((p) => p.id === current.black.id) ?? blackPersona;
    startBattle(whiteP, blackP, current.thinkMs);
  };

  const handleRematchSwap = () => {
    const current = gameRef.current;
    if (!current) return;
    const whiteP = BOT_PERSONAS.find((p) => p.id === current.black.id) ?? blackPersona;
    const blackP = BOT_PERSONAS.find((p) => p.id === current.white.id) ?? whitePersona;
    startBattle(whiteP, blackP, current.thinkMs);
  };

  const handlePause = () => {
    const current = gameRef.current;
    if (!current || current.status !== 'playing') return;
    const next: BattleGame = { ...current, paused: !current.paused, thinkingColor: null };
    gameRef.current = next;
    setGame(next);
    if (next.paused) {
      seqRef.current += 1;
      handleRef.current?.cancel();
      handleRef.current = null;
    }
  };

  const handleExport = () => {
    if (!game || game.moves.length === 0) return;
    const pgn = buildPgn(chessRef.current, {
      white: white.name,
      black: black.name,
      event: 'ГАМБИТ — битва ботов',
      result: game.result?.score ?? '*',
    });
    const blob = new Blob([pgn], { type: 'application/x-chess-pgn;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `gambit-battle-${white.id}-vs-${black.id}.pgn`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  };

  const handleAnalyze = () => {
    if (!game || game.moves.length === 0) return;
    const pgn = buildPgn(chessRef.current, {
      white: white.name,
      black: black.name,
      event: 'ГАМБИТ — битва ботов',
      result: game.result?.score ?? '*',
    });
    openAnalysis({ pgn, autoRun: true });
  };

  const movesCount = Math.ceil(game.moves.length / 2);
  const winnerBot = game.result?.winner === 'w' ? white : game.result?.winner === 'b' ? black : null;

  return (
    <div className="battle-wrap" data-testid="battle-game">
      <div className="game-topline">
        <button type="button" className="btn btn-ghost btn-sm" onClick={handleBack} data-testid="battle-back">
          <ArrowLeft size={16} aria-hidden="true" /> К настройке битвы
        </button>
        <div className="game-meta-pills">
          <span className="meta-pill accent">
            <Swords size={14} aria-hidden="true" /> Битва ботов
          </span>
          <span className="meta-pill">
            <Timer size={14} aria-hidden="true" /> Пауза на ход: {thinkLabel}
          </span>
          {game.paused && game.status === 'playing' && (
            <span className="meta-pill battle-paused-pill" data-testid="battle-paused-pill">
              <Pause size={14} aria-hidden="true" /> Пауза
            </span>
          )}
        </div>
      </div>

      <div className="game-layout">
        <section className="game-board-col">
          {playerCard(black, 'b')}
          <div className="board-stage">
            <div className="board-wrap">
              <Board
                fen={game.fen}
                orientation="w"
                interactive={false}
                lastMove={game.lastMove}
                checkSquare={checkSquare}
                showCoordinates={settings.showCoordinates}
              />
            </div>
          </div>
          {playerCard(white, 'w')}

          <div className="game-controls battle-controls">
            {game.status === 'playing' ? (
              <button type="button" className="btn btn-control" onClick={handlePause} data-testid="battle-pause">
                {game.paused ? <Play size={16} aria-hidden="true" /> : <Pause size={16} aria-hidden="true" />}
                <span>{game.paused ? 'Продолжить' : 'Пауза'}</span>
              </button>
            ) : (
              <button type="button" className="btn btn-primary" onClick={handleRematchSwap} data-testid="battle-rematch">
                <RotateCcw size={16} aria-hidden="true" /> <span>Реванш (поменять цветами)</span>
              </button>
            )}
            <button type="button" className="btn btn-control" onClick={handleRestart} data-testid="battle-restart">
              <RotateCcw size={16} aria-hidden="true" /> <span>Заново</span>
            </button>
            <button type="button" className="btn btn-control" onClick={handleBack} data-testid="battle-setup">
              <Swords size={16} aria-hidden="true" /> <span>Другие боты</span>
            </button>
          </div>
        </section>

        <aside className="game-side panel">
          <div className="side-head">
            <div>
              <span className="side-eyebrow">Битва ботов</span>
              <h2>
                {white.name} <span className="battle-vs-inline">vs</span> {black.name}
              </h2>
            </div>
            <span className="battle-moves-count">{movesCount} х.</span>
          </div>

          {game.status === 'finished' && game.result && (
            <div className={`result-banner result-${winnerBot ? 'win' : 'draw'}`} data-testid="battle-result">
              <span className="result-banner-icon" aria-hidden="true">
                {winnerBot ? winnerBot.emoji : <Handshake size={20} />}
              </span>
              <div>
                <b>{winnerBot ? `${winnerBot.name} побеждает!` : 'Ничья'}</b>
                <span>
                  {game.result.detail} · {game.result.score}
                </span>
              </div>
              <button type="button" className="btn btn-primary btn-sm" onClick={handleRematchSwap}>
                <RotateCcw size={14} aria-hidden="true" /> Реванш
              </button>
            </div>
          )}

          <div className="moves-card">
            <div className="moves-head">
              <span>Ходы</span>
              <span>{game.moves.length > 0 ? `${movesCount} ${movesCount === 1 ? 'ход' : movesCount < 5 ? 'хода' : 'ходов'}` : 'начало'}</span>
            </div>
            <MoveList moves={game.moves} emptyText="Боты ещё не сделали ни одного хода." />
          </div>

          <div className="side-actions">
            <button type="button" className="btn btn-secondary btn-block" onClick={handleAnalyze} disabled={!hasHistory} data-testid="battle-analyze">
              <ScanSearch size={17} aria-hidden="true" /> Разобрать партию
            </button>
            <button type="button" className="btn btn-ghost btn-block" onClick={handleExport} disabled={!hasHistory}>
              <Download size={16} aria-hidden="true" /> Скачать PGN
            </button>
          </div>
        </aside>
      </div>
    </div>
  );
}
