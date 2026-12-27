import { CheckCircle2, ChevronLeft, ChevronRight, Eye, Lightbulb, Puzzle as PuzzleIcon, RotateCcw, Sparkles, Trophy } from 'lucide-react';
import { Chess, type Move } from 'chess.js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Board, type MoveTarget, type PromotionPiece } from '../components/Board';
import { useToast } from '../components/Toast';
import { findKingSquare, type Square } from '../lib/chessUtils';
import { PUZZLES, PUZZLE_THEME_LABELS, type PuzzleTheme } from '../lib/puzzles';
import { useSettings } from '../lib/settingsContext';
import { sound } from '../lib/sounds';

const STORAGE_KEY = 'gambit.puzzles.v1';
type Filter = 'all' | PuzzleTheme;
const FILTERS: Array<{ id: Filter; label: string }> = [
  { id: 'all', label: 'Все' },
  { id: 'mate1', label: 'Мат в 1' },
  { id: 'mate2', label: 'Мат в 2' },
  { id: 'tactic', label: 'Тактика' },
];

function loadSolved(): string[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function saveSolved(ids: string[]) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(ids));
  } catch {
    /* storage may be unavailable */
  }
}

function playMoveSound(move: Move) {
  if (move.san.includes('+') || move.san.includes('#')) sound.play('check');
  else if (move.captured) sound.play('capture');
  else sound.play('move');
}

/**
 * «Задачи»: маты в 1–2 хода и тактические удары. Игрок ведёт белых, соперник
 * автоматически отвечает по линии решения; прогресс хранится в localStorage.
 */
export function PuzzlesView() {
  const { settings } = useSettings();
  const toast = useToast();

  const [filter, setFilter] = useState<Filter>('all');
  const [index, setIndex] = useState(0);
  const [solved, setSolved] = useState<string[]>(() => loadSolved());

  const list = useMemo(() => (filter === 'all' ? PUZZLES : PUZZLES.filter((p) => p.theme === filter)), [filter]);
  const safeIndex = Math.min(Math.max(index, 0), Math.max(0, list.length - 1));
  const puzzle = list[safeIndex];

  const [fen, setFen] = useState(puzzle.fen);
  const [linePos, setLinePos] = useState(0);
  const [lastMove, setLastMove] = useState<{ from: string; to: string } | null>(null);
  const [status, setStatus] = useState<'solving' | 'solved' | 'shown'>('solving');
  const [wrong, setWrong] = useState(false);
  const [showHint, setShowHint] = useState(false);
  const [busy, setBusy] = useState(false);
  const [hintOpen, setHintOpen] = useState(false);

  const chessRef = useRef<Chess>(new Chess(puzzle.fen));
  const linePosRef = useRef(0);
  const tokenRef = useRef(0);
  const replyTimerRef = useRef<number | null>(null);

  const resetPuzzle = useCallback((next: typeof puzzle) => {
    tokenRef.current += 1;
    if (replyTimerRef.current) window.clearTimeout(replyTimerRef.current);
    replyTimerRef.current = null;
    chessRef.current = new Chess(next.fen);
    linePosRef.current = 0;
    setFen(next.fen);
    setLinePos(0);
    setLastMove(null);
    setStatus('solving');
    setWrong(false);
    setShowHint(false);
    setHintOpen(false);
    setBusy(false);
  }, []);

  useEffect(() => {
    resetPuzzle(puzzle);
    return () => {
      tokenRef.current += 1;
      if (replyTimerRef.current) window.clearTimeout(replyTimerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [puzzle.id]);

  const markSolved = useCallback((p: typeof puzzle) => {
    setStatus('solved');
    sound.play(p.theme === 'tactic' ? 'win' : 'check');
    setSolved((prev) => {
      if (prev.includes(p.id)) return prev;
      const next = [...prev, p.id];
      saveSolved(next);
      return next;
    });
    toast.success(`Задача «${p.title}» решена!`);
  }, [toast]);

  const handleMove = useCallback(
    (move: { from: Square; to: Square; promotion?: PromotionPiece }) => {
      if (status !== 'solving' || busy) return;
      const p = puzzle;
      const expected = p.line[linePosRef.current];
      if (!expected) return;
      const chess = chessRef.current;
      let mv: Move;
      try {
        mv = chess.move({ from: move.from, to: move.to, promotion: move.promotion });
      } catch {
        return;
      }
      if (mv.san !== expected) {
        chess.undo();
        setWrong(true);
        setShowHint(false);
        sound.play('notify');
        return;
      }
      setWrong(false);
      setShowHint(false);
      playMoveSound(mv);
      const token = tokenRef.current;
      const nextPos = linePosRef.current + 1;
      linePosRef.current = nextPos;
      setLinePos(nextPos);
      setFen(chess.fen());
      setLastMove({ from: mv.from, to: mv.to });
      if (nextPos >= p.line.length) {
        markSolved(p);
        return;
      }
      // Opponent's forced reply according to the puzzle line.
      setBusy(true);
      replyTimerRef.current = window.setTimeout(() => {
        if (token !== tokenRef.current) return;
        let reply: Move | null = null;
        try {
          reply = chess.move(p.line[nextPos]);
        } catch {
          reply = null;
        }
        setBusy(false);
        if (!reply) return;
        playMoveSound(reply);
        const afterPos = nextPos + 1;
        linePosRef.current = afterPos;
        setLinePos(afterPos);
        setFen(chess.fen());
        setLastMove({ from: reply.from, to: reply.to });
        if (afterPos >= p.line.length) markSolved(p);
      }, 520);
    },
    [puzzle, status, busy, markSolved],
  );

  const handleHint = () => {
    if (status !== 'solving' || busy) return;
    setShowHint(true);
    setHintOpen(true);
  };

  const handleShowSolution = () => {
    if (status !== 'solving') return;
    tokenRef.current += 1;
    if (replyTimerRef.current) window.clearTimeout(replyTimerRef.current);
    const p = puzzle;
    const chess = chessRef.current;
    let last: Move | null = null;
    for (let i = linePosRef.current; i < p.line.length; i++) {
      try {
        last = chess.move(p.line[i]);
      } catch {
        break;
      }
    }
    linePosRef.current = p.line.length;
    setLinePos(p.line.length);
    setFen(chess.fen());
    if (last) setLastMove({ from: last.from, to: last.to });
    setBusy(false);
    setWrong(false);
    setShowHint(false);
    setStatus('shown');
    sound.play('notify');
  };

  const goTo = (delta: number) => {
    if (list.length === 0) return;
    setIndex((safeIndex + delta + list.length) % list.length);
  };

  const changeFilter = (next: Filter) => {
    setFilter(next);
    setIndex(0);
  };

  const expectedMove = useMemo(() => {
    if (status !== 'solving' || linePos >= puzzle.line.length) return null;
    try {
      return chessRef.current.moves({ verbose: true }).find((m) => m.san === puzzle.line[linePos]) ?? null;
    } catch {
      return null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [puzzle, linePos, fen, status]);

  const arrows = showHint && expectedMove ? [{ from: expectedMove.from as Square, to: expectedMove.to as Square, color: 'var(--lime)', width: 16 }] : [];

  const checkSquare = useMemo(() => {
    try {
      const c = new Chess(fen);
      return c.inCheck() ? findKingSquare(c, c.turn()) : null;
    } catch {
      return null;
    }
  }, [fen]);

  const targetsFor = useCallback(
    (square: Square): MoveTarget[] => {
      if (status !== 'solving' || busy) return [];
      try {
        return chessRef.current.moves({ square, verbose: true }).map((m) => ({ to: m.to as Square, promotion: m.promotion as PromotionPiece | undefined }));
      } catch {
        return [];
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [status, busy, fen],
  );

  const solvedTotal = PUZZLES.filter((p) => solved.includes(p.id)).length;
  const solvedHere = list.filter((p) => solved.includes(p.id)).length;
  const progress = Math.round((solvedTotal / PUZZLES.length) * 100);
  const isTurning = status === 'solving' && linePos === 0 && !busy;

  return (
    <div className="view view-puzzles page-enter" data-testid="puzzles-view">
      <div className="page-head">
        <div>
          <span className="eyebrow">
            <PuzzleIcon size={14} aria-hidden="true" /> Задачи и тактика
          </span>
          <h1 className="page-title">
            Шахматные <span className="text-gradient">задачи</span>
          </h1>
          <p className="page-lead">
            Маты в один и два хода и тактические удары. Вы играете белыми: кликните по фигуре и сделайте ход — соперник ответит сам.
            Решённые задачи сохраняются в браузере.
          </p>
        </div>
        <div className="panel puzzle-progress-card" data-testid="puzzle-progress">
          <span className="puzzle-progress-icon" aria-hidden="true">
            <Trophy size={20} />
          </span>
          <div>
            <b>
              Решено {solvedTotal} из {PUZZLES.length}
            </b>
            <span className="puzzle-progress-bar" aria-hidden="true">
              <i style={{ width: `${progress}%` }} />
            </span>
            <small>{progress}% всех задач</small>
          </div>
        </div>
      </div>

      <div className="puzzle-filter-row" role="tablist" aria-label="Тип задач">
        {FILTERS.map((f) => {
          const total = f.id === 'all' ? PUZZLES.length : PUZZLES.filter((p) => p.theme === f.id).length;
          const done = f.id === 'all' ? solvedTotal : PUZZLES.filter((p) => p.theme === f.id && solved.includes(p.id)).length;
          const active = filter === f.id;
          return (
            <button
              key={f.id}
              type="button"
              role="tab"
              aria-selected={active}
              className={`puzzle-filter-chip ${active ? 'active' : ''}`}
              onClick={() => changeFilter(f.id)}
              data-testid={`puzzle-filter-${f.id}`}
            >
              {f.label}
              <span>
                {done}/{total}
              </span>
            </button>
          );
        })}
      </div>

      {puzzle && (
        <div className="puzzle-layout">
          <section className="panel puzzle-board-panel">
            <div className="puzzle-board-top">
              <span className={`puzzle-theme-badge theme-${puzzle.theme}`}>{PUZZLE_THEME_LABELS[puzzle.theme]}</span>
              <span className="puzzle-counter" data-testid="puzzle-counter">
                Задача {safeIndex + 1} из {list.length}
              </span>
              {solved.includes(puzzle.id) && status !== 'solved' && (
                <span className="puzzle-solved-mark">
                  <CheckCircle2 size={14} aria-hidden="true" /> уже решена
                </span>
              )}
            </div>
            <div className="board-wrap">
              <Board
                fen={fen}
                orientation="w"
                interactive={status === 'solving' && !busy}
                targetsFor={targetsFor}
                onMove={handleMove}
                lastMove={lastMove}
                checkSquare={checkSquare}
                arrows={arrows}
                showCoordinates={settings.showCoordinates}
              />
            </div>
            <div className="puzzle-nav">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => goTo(-1)} data-testid="puzzle-prev">
                <ChevronLeft size={16} aria-hidden="true" /> Предыдущая
              </button>
              <span className="puzzle-nav-dots" aria-hidden="true">
                {list.map((p, i) => (
                  <i key={p.id} className={`${i === safeIndex ? 'active' : ''} ${solved.includes(p.id) ? 'done' : ''}`} />
                ))}
              </span>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => goTo(1)} data-testid="puzzle-next">
                Следующая <ChevronRight size={16} aria-hidden="true" />
              </button>
            </div>
          </section>

          <aside className="panel puzzle-side">
            <span className="side-eyebrow">
              {PUZZLE_THEME_LABELS[puzzle.theme]} · задача {safeIndex + 1}
            </span>
            <h2 data-testid="puzzle-title">{puzzle.title}</h2>
            <p className="puzzle-goal">{puzzle.goal}</p>

            {status === 'solved' && (
              <div className="puzzle-banner solved" data-testid="puzzle-solved" role="status">
                <CheckCircle2 size={20} aria-hidden="true" />
                <div>
                  <b>Решено! Отличная работа.</b>
                  <span>Решение: {puzzle.line.join(' ')}</span>
                </div>
              </div>
            )}
            {status === 'shown' && (
              <div className="puzzle-banner shown" data-testid="puzzle-shown" role="status">
                <Eye size={20} aria-hidden="true" />
                <div>
                  <b>Решение показано</b>
                  <span>{puzzle.line.join(' ')}</span>
                </div>
              </div>
            )}
            {status === 'solving' && wrong && (
              <div className="puzzle-banner wrong" data-testid="puzzle-wrong" role="alert">
                <span>Не то! Попробуйте другой ход — или возьмите подсказку.</span>
              </div>
            )}
            {status === 'solving' && busy && (
              <div className="puzzle-banner thinking" role="status">
                <span className="spinner-dot" aria-hidden="true" />
                <span>Соперник отвечает…</span>
              </div>
            )}
            {status === 'solving' && !busy && (
              <p className="puzzle-turn" data-testid="puzzle-turn">
                {isTurning ? 'Ваш ход — начните решение.' : `Ваш ход (${linePos + 1}-й ход решения из ${puzzle.line.length}).`}
              </p>
            )}

            {hintOpen && status === 'solving' && (
              <div className="puzzle-hint-box" data-testid="puzzle-hint-box">
                <Lightbulb size={16} aria-hidden="true" />
                <span>
                  {puzzle.hint}
                  {showHint && expectedMove ? (
                    <>
                      {' '}
                      <b>
                        Подсказка-стрелка: {expectedMove.from} → {expectedMove.to}
                      </b>
                    </>
                  ) : null}
                </span>
              </div>
            )}

            <div className="puzzle-actions">
              {status === 'solving' ? (
                <>
                  <button type="button" className="btn btn-secondary btn-block" onClick={handleHint} data-testid="puzzle-hint">
                    <Lightbulb size={16} aria-hidden="true" /> Подсказка
                  </button>
                  <div className="puzzle-actions-row">
                    <button type="button" className="btn btn-ghost btn-sm" onClick={handleShowSolution} data-testid="puzzle-solution">
                      <Eye size={15} aria-hidden="true" /> Показать решение
                    </button>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => resetPuzzle(puzzle)} data-testid="puzzle-reset">
                      <RotateCcw size={15} aria-hidden="true" /> Сбросить
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <button type="button" className="btn btn-primary btn-block" onClick={() => goTo(1)} data-testid="puzzle-next-main">
                    <Sparkles size={16} aria-hidden="true" /> Следующая задача
                  </button>
                  <div className="puzzle-actions-row">
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => resetPuzzle(puzzle)} data-testid="puzzle-retry">
                      <RotateCcw size={15} aria-hidden="true" /> Решить заново
                    </button>
                    {status === 'solved' && (
                      <button type="button" className="btn btn-ghost btn-sm" onClick={handleShowSolution} data-testid="puzzle-solution">
                        <Eye size={15} aria-hidden="true" /> Показать решение
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>

            <p className="puzzle-tip">
              <Sparkles size={14} aria-hidden="true" /> В разделе «Все» решено {solvedHere} из {list.length} — переключайте типы задач чипами выше.
            </p>
          </aside>
        </div>
      )}
    </div>
  );
}
