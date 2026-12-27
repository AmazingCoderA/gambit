import {
  ArrowLeft,
  Crown,
  Download,
  Flag,
  FlipVertical2,
  Handshake,
  PencilLine,
  Play,
  RotateCcw,
  ScanSearch,
  Swords,
  Undo2,
  UserRound,
  UsersRound,
} from 'lucide-react';
import { Chess, type Color, type Move, type PieceSymbol, type Square } from 'chess.js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Board, type MoveTarget, type PromotionPiece } from '../components/Board';
import { ConfirmModal, Modal } from '../components/Modal';
import { MoveList } from '../components/MoveList';
import { useToast } from '../components/Toast';
import {
  PIECE_VALUES,
  START_FEN,
  buildPgn,
  capturedPieces,
  detectGameEnd,
  findKingSquare,
  pieceImage,
  turnOfFen,
} from '../lib/chessUtils';
import { useNavigation, useSettings } from '../lib/settingsContext';
import { sound } from '../lib/sounds';
import { saveGameToHistory } from '../lib/storage';
import type { GameResult } from '../types';

const opposite = (color: Color): Color => (color === 'w' ? 'b' : 'w');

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

interface OfflineViewProps {
  active: boolean;
  onHistoryChange: () => void;
}

interface Players {
  w: string;
  b: string;
}

const resultHeadlineFor = (result: GameResult): string =>
  result.winner === 'w' ? 'Победа белых!' : result.winner === 'b' ? 'Победа чёрных!' : 'Ничья';

/**
 * Оффлайн-партия на одном устройстве (hot-seat): игроки ходят по очереди,
 * при желании доска автоматически переворачивается к тому, чей ход.
 */
export function OfflineView({ active, onHistoryChange }: OfflineViewProps) {
  const { settings } = useSettings();
  const { openAnalysis } = useNavigation();
  const toast = useToast();

  const [phase, setPhase] = useState<'setup' | 'game'>('setup');
  const [setupNames, setSetupNames] = useState<Players>({ w: 'Игрок 1', b: 'Игрок 2' });
  const [autoFlip, setAutoFlip] = useState(true);

  const [players, setPlayers] = useState<Players>({ w: 'Игрок 1', b: 'Игрок 2' });
  const [fen, setFen] = useState(START_FEN);
  const [moves, setMoves] = useState<Move[]>([]);
  const [lastMove, setLastMove] = useState<{ from: string; to: string } | null>(null);
  const [status, setStatus] = useState<'playing' | 'finished'>('playing');
  const [result, setResult] = useState<GameResult | null>(null);
  const [orientation, setOrientation] = useState<Color>('w');
  const [showResult, setShowResult] = useState(false);
  const [confirmAbort, setConfirmAbort] = useState(false);

  const chessRef = useRef(new Chess());
  const playersRef = useRef(players);
  playersRef.current = players;
  const gameIdRef = useRef('');
  const statusRef = useRef(status);
  statusRef.current = status;

  const startGame = useCallback(
    (names: Players, flipRule: boolean, orientationStart: Color = 'w') => {
      const chess = new Chess();
      chessRef.current = chess;
      gameIdRef.current = `offline-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      playersRef.current = names;
      setPlayers(names);
      setFen(chess.fen());
      setMoves([]);
      setLastMove(null);
      setStatus('playing');
      setResult(null);
      setShowResult(false);
      setAutoFlip(flipRule);
      setOrientation(orientationStart);
      setPhase('game');
      sound.play('start');
    },
    [],
  );

  const currentPgn = useCallback((forResult?: GameResult | null): string => {
    const names = playersRef.current;
    return buildPgn(chessRef.current, {
      white: names.w || 'Белые',
      black: names.b || 'Чёрные',
      event: 'ГАМБИТ — оффлайн-партия',
      result: (forResult ?? null)?.score ?? '*',
    });
  }, []);

  const finishGame = useCallback(
    (end: GameResult) => {
      if (statusRef.current === 'finished') return;
      statusRef.current = 'finished';
      setStatus('finished');
      setResult(end);
      const names = playersRef.current;
      const movesList = chessRef.current.history({ verbose: true });
      const pgn = buildPgn(chessRef.current, {
        white: names.w || 'Белые',
        black: names.b || 'Чёрные',
        event: 'ГАМБИТ — оффлайн-партия',
        result: end.score,
      });
      const whiteOutcome: 'win' | 'loss' | 'draw' = end.winner === 'w' ? 'win' : end.winner === 'b' ? 'loss' : 'draw';
      try {
        saveGameToHistory({
          id: gameIdRef.current,
          date: Date.now(),
          mode: 'offline',
          opponent: `${names.w || 'Белые'} — ${names.b || 'Чёрные'}`,
          userColor: 'w',
          result: whiteOutcome,
          resultLabel: end.score === '1/2-1/2' ? 'Ничья' : end.score,
          detail: end.detail,
          moves: movesList.length,
          pgn,
        });
        onHistoryChange();
      } catch {
        /* history is best-effort */
      }
      sound.play(whiteOutcome === 'win' ? 'win' : whiteOutcome === 'loss' ? 'lose' : 'draw');
      setShowResult(true);
    },
    [onHistoryChange],
  );

  const refreshFromChess = useCallback(() => {
    const chess = chessRef.current;
    const history = chess.history({ verbose: true });
    const last = history[history.length - 1];
    setFen(chess.fen());
    setMoves(history);
    setLastMove(last ? { from: last.from, to: last.to } : null);
  }, []);

  const handleMove = useCallback(
    (move: { from: Square; to: Square; promotion?: PromotionPiece }) => {
      if (statusRef.current !== 'playing') return;
      const chess = chessRef.current;
      let made: Move;
      try {
        made = chess.move({ from: move.from, to: move.to, promotion: move.promotion });
      } catch {
        return;
      }
      refreshFromChess();
      if (chess.inCheck()) sound.play('check');
      else if (made.isPromotion()) sound.play('promote');
      else if (made.isCapture()) sound.play('capture');
      else if (made.isKingsideCastle() || made.isQueensideCastle()) sound.play('castle');
      else sound.play('move');

      const end = detectGameEnd(chess);
      if (end) {
        finishGame(end);
        return;
      }
      // Hot-seat: auto-flip the board towards the player who moves next.
      if (autoFlip) setOrientation(opposite(chess.turn() as Color));
    },
    [autoFlip, finishGame, refreshFromChess],
  );

  const handleUndo = () => {
    if (statusRef.current !== 'playing') return;
    const chess = chessRef.current;
    if (chess.history().length === 0) return;
    chess.undo();
    refreshFromChess();
    if (autoFlip) setOrientation(chess.turn() as Color);
    sound.play('notify');
  };

  const handleDrawAgreement = () => {
    if (statusRef.current !== 'playing') return;
    finishGame({
      winner: null,
      reason: 'agreement',
      score: '1/2-1/2',
      title: 'Ничья',
      detail: 'Ничья по договорённости игроков',
    });
  };

  const handleRematch = () => {
    const current = playersRef.current;
    startGame({ w: current.b, b: current.w }, autoFlip, 'w');
  };

  const handleAnalyze = () => {
    if (chessRef.current.history().length === 0) return;
    setShowResult(false);
    openAnalysis({ pgn: currentPgn(result), autoRun: true });
  };

  const handleExport = () => {
    if (chessRef.current.history().length === 0) return;
    downloadText(`gambit-offline-${new Date().toISOString().slice(0, 10)}.pgn`, currentPgn(result));
    toast.success('PGN сохранён');
  };

  const requestNewGame = () => {
    if (statusRef.current === 'playing' && chessRef.current.history().length > 0) setConfirmAbort(true);
    else {
      setShowResult(false);
      setPhase('setup');
    }
  };

  // ---------------------------------------------------------------- derived
  const turn = turnOfFen(fen);
  const interactive = status === 'playing' && phase === 'game';

  const checkSquare = useMemo<Square | null>(() => {
    try {
      const chess = new Chess(fen);
      return chess.inCheck() ? findKingSquare(chess, chess.turn()) : null;
    } catch {
      return null;
    }
  }, [fen]);

  const targetsFor = useCallback(
    (square: Square): MoveTarget[] => {
      if (statusRef.current !== 'playing') return [];
      const chess = chessRef.current;
      if (chess.fen() !== fen) return [];
      try {
        return chess.moves({ square, verbose: true }).map((m) => ({ to: m.to, promotion: m.promotion as PromotionPiece | undefined }));
      } catch {
        return [];
      }
    },
    [fen],
  );

  const captured = useMemo(() => capturedPieces(moves), [moves]);
  const material = useMemo(() => {
    const w = captured.w.reduce((sum, p) => sum + PIECE_VALUES[p as PieceSymbol], 0);
    const b = captured.b.reduce((sum, p) => sum + PIECE_VALUES[p as PieceSymbol], 0);
    return { w: w - b, b: b - w };
  }, [captured]);

  // Escape closes the result modal only when this view is visible.
  useEffect(() => {
    if (!active) setShowResult(false);
  }, [active]);

  // ---------------------------------------------------------------- render: setup
  if (phase === 'setup') {
    return (
      <div className="view view-offline page-enter">
        <div className="page-head">
          <div>
            <span className="eyebrow">
              <UsersRound size={14} aria-hidden="true" /> Оффлайн · на одном устройстве
            </span>
            <h1 className="page-title">
              Партия <span className="text-gradient">по очереди</span>
            </h1>
            <p className="page-lead">
              Играйте вдвоём за одним компьютером или телефоном: ходы делаются по очереди, доска сама переворачивается к тому, чей ход. Без
              интернета, движка и ожидания.
            </p>
          </div>
        </div>

        <div className="offline-setup-grid">
          <section className="panel offline-setup-panel">
            <div className="panel-heading">
              <span className="step-badge">01</span>
              <div>
                <h2>Имена игроков</h2>
                <p>Так партия подпишется в истории и PGN. Можно оставить как есть.</p>
              </div>
            </div>
            <div className="offline-names">
              <label className="field">
                <span>
                  <i className="color-dot w" aria-hidden="true" /> Белые
                </span>
                <input
                  value={setupNames.w}
                  onChange={(event) => setSetupNames((prev) => ({ ...prev, w: event.target.value }))}
                  placeholder="Игрок 1"
                  maxLength={24}
                  data-testid="offline-white-name"
                />
              </label>
              <button
                type="button"
                className="icon-btn bordered offline-swap"
                onClick={() => setSetupNames((prev) => ({ w: prev.b, b: prev.w }))}
                aria-label="Поменять игроков местами"
                title="Поменять игроков местами"
              >
                <FlipVertical2 size={17} />
              </button>
              <label className="field">
                <span>
                  <i className="color-dot b" aria-hidden="true" /> Чёрные
                </span>
                <input
                  value={setupNames.b}
                  onChange={(event) => setSetupNames((prev) => ({ ...prev, b: event.target.value }))}
                  placeholder="Игрок 2"
                  maxLength={24}
                  data-testid="offline-black-name"
                />
              </label>
            </div>

            <div className="panel-heading second">
              <span className="step-badge">02</span>
              <div>
                <h2>Поворот доски</h2>
                <p>Автоповорот помогает, когда игроки сидят напротив друг друга.</p>
              </div>
            </div>
            <div className="setting-row">
              <span className="setting-icon" aria-hidden="true">
                <FlipVertical2 size={18} />
              </span>
              <span className="setting-copy">
                <span className="setting-label">Переворачивать доску после каждого хода</span>
                <span className="setting-desc">Ходящий игрок всегда видит свои фигуры снизу. Можно перевернуть вручную в любой момент.</span>
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={autoFlip}
                aria-label="Автоповорот доски"
                className={`switch ${autoFlip ? 'on' : ''}`}
                onClick={() => setAutoFlip((value) => !value)}
                data-testid="offline-autoflip"
              >
                <span className="switch-thumb" />
              </button>
            </div>

            <button
              type="button"
              className="btn btn-primary btn-xl btn-block offline-start"
              onClick={() => startGame({ w: setupNames.w.trim() || 'Белые', b: setupNames.b.trim() || 'Чёрные' }, autoFlip, 'w')}
              data-testid="offline-start"
            >
              <Play size={19} aria-hidden="true" /> Начать партию
            </button>
          </section>

          <aside className="panel offline-rules">
            <span className="summary-label">Как это работает</span>
            <ul className="offline-rules-list">
              <li>
                <span className="offline-rule-icon">
                  <UserRound size={18} aria-hidden="true" />
                </span>
                <div>
                  <b>Ходят по очереди</b>
                  <p>Белые начинают, затем ход переходит сопернику. Запрещённые ходы просто не делаются.</p>
                </div>
              </li>
              <li>
                <span className="offline-rule-icon">
                  <FlipVertical2 size={18} aria-hidden="true" />
                </span>
                <div>
                  <b>Доска разворачивается сама</b>
                  <p>После хода ориентация меняется, если включён автоповорот. Кнопка «Перевернуть» работает всегда.</p>
                </div>
              </li>
              <li>
                <span className="offline-rule-icon">
                  <PencilLine size={18} aria-hidden="true" />
                </span>
                <div>
                  <b>Отмена и разбор</b>
                  <p>Ошиблись ходом — отмените его. А после партии отправьте её в анализ Stockfish одним нажатием.</p>
                </div>
              </li>
            </ul>
          </aside>
        </div>
      </div>
    );
  }

  // ---------------------------------------------------------------- render: game
  const topColor = opposite(orientation);
  const bottomColor = orientation;
  const topName = players[topColor] || (topColor === 'w' ? 'Белые' : 'Чёрные');
  const bottomName = players[bottomColor] || (bottomColor === 'w' ? 'Белые' : 'Чёрные');
  const movesCount = Math.ceil(moves.length / 2);
  const tone: 'win' | 'loss' | 'draw' = result ? (result.winner === 'w' ? 'win' : result.winner === 'b' ? 'loss' : 'draw') : 'draw';
  const headline = result ? resultHeadlineFor(result) : '';

  const renderPlayerCard = (color: Color, name: string) => {
    const isTurn = status === 'playing' && turn === color;
    const capturedOfColor = captured[color];
    const enemySymbol: Color = opposite(color);
    return (
      <div className={`player-card offline-player ${isTurn ? 'turn-active' : ''}`} data-testid={`offline-seat-${color}`}>
        <div className={`player-avatar ${color === 'w' ? 'offline-avatar-w' : 'offline-avatar-b'}`} aria-hidden="true">
          {name.trim().charAt(0).toUpperCase() || (color === 'w' ? 'Б' : 'Ч')}
        </div>
        <div className="player-info">
          <div className="player-name-row">
            <b>{name}</b>
            <span className="player-rating">
              <i className={`color-dot ${color}`} aria-hidden="true" /> {color === 'w' ? 'белые' : 'чёрные'}
            </span>
          </div>
          <div className="player-sub">
            {status === 'finished' ? result?.detail ?? 'Партия завершена' : isTurn ? 'Ходит' : 'Ожидает хода'}
          </div>
        </div>
        <div className="player-captured" aria-label="Взятые фигуры">
          {capturedOfColor.map((p, i) => (
            <img key={`${p}-${i}`} src={pieceImage({ color: enemySymbol, type: p as PieceSymbol }, settings.pieceSet)} alt="" />
          ))}
          {material[color] > 0 && <span className="material-plus">+{material[color]}</span>}
        </div>
      </div>
    );
  };

  return (
    <div className="view view-offline page-enter">
      <div className="game-topline">
        <button type="button" className="btn btn-ghost btn-sm" onClick={requestNewGame} data-testid="offline-new">
          <ArrowLeft size={16} aria-hidden="true" /> К настройке партии
        </button>
        <div className="game-meta-pills">
          <span className="meta-pill">
            <UsersRound size={14} aria-hidden="true" /> Оффлайн · по очереди
          </span>
          <span className="meta-pill">
            <FlipVertical2 size={14} aria-hidden="true" /> Автоповорот {autoFlip ? 'вкл' : 'выкл'}
          </span>
          <span className="meta-pill">
            <Swords size={14} aria-hidden="true" /> Ход {movesCount + (status === 'playing' ? 1 : 0)}
          </span>
        </div>
      </div>

      <div className="game-layout">
        <section className="game-board-col">
          {renderPlayerCard(topColor, topName)}

          <div className="board-stage">
            <div className="board-wrap">
              <Board
                fen={fen}
                orientation={orientation}
                targetsFor={targetsFor}
                onMove={handleMove}
                interactive={interactive}
                lastMove={lastMove}
                checkSquare={checkSquare}
                showCoordinates={settings.showCoordinates}
              />
            </div>
          </div>

          {renderPlayerCard(bottomColor, bottomName)}

          <div className="game-controls">
            <button type="button" className="btn btn-control" onClick={handleUndo} disabled={!interactive || moves.length === 0} data-testid="offline-undo">
              <Undo2 size={16} aria-hidden="true" /> <span>Отменить ход</span>
            </button>
            <button
              type="button"
              className="btn btn-control"
              onClick={() => setOrientation((prev) => opposite(prev))}
              data-testid="offline-flip"
            >
              <FlipVertical2 size={16} aria-hidden="true" /> <span>Перевернуть</span>
            </button>
            <button
              type="button"
              className="btn btn-control"
              onClick={handleDrawAgreement}
              disabled={!interactive}
              data-testid="offline-draw"
            >
              <Handshake size={16} aria-hidden="true" /> <span>Ничья</span>
            </button>
            <button type="button" className="btn btn-control danger" onClick={requestNewGame} data-testid="offline-resign">
              <Flag size={16} aria-hidden="true" /> <span>Новая партия</span>
            </button>
          </div>
        </section>

        <aside className="game-side panel">
          <div className="side-head">
            <div>
              <span className="side-eyebrow">Оффлайн-партия</span>
              <h2>Ход за ходом</h2>
            </div>
            <button type="button" className="btn btn-ghost btn-sm" onClick={requestNewGame}>
              Новая
            </button>
          </div>

          {status === 'finished' && result && (
            <div className={`result-banner result-${tone}`} data-testid="offline-result">
              <span className="result-banner-icon" aria-hidden="true">
                {tone === 'draw' ? <Handshake size={20} /> : <Crown size={20} />}
              </span>
              <div>
                <b>{headline}</b>
                <span>{result.detail}</span>
              </div>
              <button type="button" className="btn btn-primary btn-sm" onClick={handleRematch}>
                <RotateCcw size={14} aria-hidden="true" /> Реванш
              </button>
            </div>
          )}

          {status === 'playing' && (
            <div className="offline-turn-card">
              <span className={`offline-turn-dot ${turn}`} aria-hidden="true" />
              <div>
                <b>
                  Ход {turn === 'w' ? 'белых' : 'чёрных'} · {players[turn] || (turn === 'w' ? 'Белые' : 'Чёрные')}
                </b>
                <span>Передайте устройство сопернику или просто сделайте ход на доске.</span>
              </div>
            </div>
          )}

          <div className="moves-card">
            <div className="moves-head">
              <span>Ходы</span>
              <span>{moves.length > 0 ? `${movesCount} ${movesCount === 1 ? 'ход' : movesCount < 5 ? 'хода' : 'ходов'}` : 'начало'}</span>
            </div>
            <MoveList moves={moves} emptyText="Ходов пока нет. Белые начинают!" />
          </div>

          <div className="side-actions">
            <button type="button" className="btn btn-secondary btn-block" onClick={handleAnalyze} disabled={moves.length === 0} data-testid="offline-analyze">
              <ScanSearch size={17} aria-hidden="true" /> Разобрать партию
            </button>
            <button type="button" className="btn btn-ghost btn-block" onClick={handleExport} disabled={moves.length === 0}>
              <Download size={16} aria-hidden="true" /> Скачать PGN
            </button>
          </div>
        </aside>
      </div>

      <Modal
        open={active && showResult && Boolean(result)}
        onClose={() => setShowResult(false)}
        size="sm"
        className="result-modal"
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setPhase('setup')}>
              Настройки
            </button>
            <button type="button" className="btn btn-secondary" onClick={handleAnalyze} disabled={moves.length === 0}>
              <ScanSearch size={16} aria-hidden="true" /> Разбор
            </button>
            <button type="button" className="btn btn-primary" onClick={handleRematch} data-testid="offline-rematch">
              <RotateCcw size={16} aria-hidden="true" /> Реванш
            </button>
          </>
        }
      >
        {result && (
          <div className={`result-modal-body result-${tone}`}>
            <span className="result-emblem" aria-hidden="true">
              {tone === 'draw' ? <Handshake size={38} /> : <Crown size={38} />}
            </span>
            <h2>{headline}</h2>
            <p>{result.detail}</p>
            <div className="result-facts">
              <span>
                Белые: <b>{players.w || 'Белые'}</b>
              </span>
              <span>
                Чёрные: <b>{players.b || 'Чёрные'}</b>
              </span>
              <span>
                Ходов: <b>{movesCount}</b>
              </span>
            </div>
            <p className="result-tip">
              {tone === 'draw'
                ? 'Отправьте партию в разбор — Stockfish покажет, где можно было дожать соперника.'
                : 'Разбор партии покажет переломные моменты и лучшие продолжения для обоих игроков.'}
            </p>
          </div>
        )}
      </Modal>

      <ConfirmModal
        open={active && confirmAbort}
        title="Начать новую партию?"
        message="Текущая оффлайн-партия не сохранится в историю. Вы вернётесь к выбору имён игроков."
        confirmLabel="К настройкам"
        tone="danger"
        onConfirm={() => {
          setConfirmAbort(false);
          setPhase('setup');
        }}
        onCancel={() => setConfirmAbort(false)}
      />
    </div>
  );
}
