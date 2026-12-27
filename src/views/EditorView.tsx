import {
  ArrowRight,
  Check,
  CircleAlert,
  Copy,
  Eraser,
  Hand,
  Info,
  Layers,
  RotateCcw,
  ScanSearch,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { Chess, type Color, type PieceSymbol, type Square } from 'chess.js';
import { useCallback, useMemo, useRef, useState } from 'react';
import { Board } from '../components/Board';
import { useToast } from '../components/Toast';
import { START_FEN, pieceImage } from '../lib/chessUtils';
import { useNavigation, useSettings } from '../lib/settingsContext';

interface EditorViewProps {
  active: boolean;
}

interface SquarePiece {
  color: Color;
  type: PieceSymbol;
}

type BoardMap = Partial<Record<Square, SquarePiece>>;

type Tool = { kind: 'place'; color: Color; type: PieceSymbol } | { kind: 'erase' } | { kind: 'move' };

interface Castling {
  K: boolean;
  Q: boolean;
  k: boolean;
  q: boolean;
}

interface EditorState {
  board: BoardMap;
  side: Color;
  castling: Castling;
  ep: string;
  halfmove: number;
  fullmove: number;
  orientation: Color;
}

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const;
const RANKS = ['8', '7', '6', '5', '4', '3', '2', '1'] as const;
const PIECE_ORDER: PieceSymbol[] = ['k', 'q', 'r', 'b', 'n', 'p'];
const PIECE_LABELS: Record<PieceSymbol, string> = { k: 'Король', q: 'Ферзь', r: 'Ладья', b: 'Слон', n: 'Конь', p: 'Пешка' };
const PIECE_SHORT: Record<PieceSymbol, string> = { k: 'Кр', q: 'Ф', r: 'Л', b: 'С', n: 'К', p: 'П' };

const NO_CASTLING: Castling = { K: false, Q: false, k: false, q: false };
const FULL_CASTLING: Castling = { K: true, Q: true, k: true, q: true };

function mapFromChess(chess: Chess): BoardMap {
  const map: BoardMap = {};
  for (const row of chess.board()) {
    for (const cell of row) {
      if (cell) map[cell.square as Square] = { color: cell.color as Color, type: cell.type as PieceSymbol };
    }
  }
  return map;
}

function stateFromFen(fen: string, orientation: Color = 'w'): EditorState {
  const chess = new Chess(fen);
  const parts = chess.fen().split(' ');
  const castlingRaw = parts[2] ?? '-';
  return {
    board: mapFromChess(chess),
    side: parts[1] === 'b' ? 'b' : 'w',
    castling: {
      K: castlingRaw.includes('K'),
      Q: castlingRaw.includes('Q'),
      k: castlingRaw.includes('k'),
      q: castlingRaw.includes('q'),
    },
    ep: parts[3] && parts[3] !== '-' ? parts[3] : '-',
    halfmove: Number(parts[4] ?? 0) || 0,
    fullmove: Number(parts[5] ?? 1) || 1,
    orientation,
  };
}

function initialState(): EditorState {
  return { ...stateFromFen(START_FEN), castling: { ...FULL_CASTLING } };
}

function boardToFen(board: BoardMap, side: Color, castling: Castling, ep: string, halfmove: number, fullmove: number): string {
  const rows: string[] = [];
  for (const rank of RANKS) {
    let row = '';
    let empty = 0;
    for (const file of FILES) {
      const piece = board[`${file}${rank}` as Square];
      if (!piece) {
        empty += 1;
        continue;
      }
      if (empty > 0) {
        row += String(empty);
        empty = 0;
      }
      row += piece.color === 'w' ? piece.type.toUpperCase() : piece.type;
    }
    if (empty > 0) row += String(empty);
    rows.push(row);
  }
  const castlingStr = `${castling.K ? 'K' : ''}${castling.Q ? 'Q' : ''}${castling.k ? 'k' : ''}${castling.q ? 'q' : ''}` || '-';
  return `${rows.join('/')} ${side} ${castlingStr} ${ep || '-'} ${Math.max(0, halfmove)} ${Math.max(1, fullmove)}`;
}

/** Try to validate the composed FEN and translate chess.js errors into friendly Russian. */
function checkFen(fen: string): { fen: string; error: string | null } {
  try {
    const chess = new Chess(fen);
    return { fen: chess.fen(), error: null };
  } catch (err) {
    const message = err instanceof Error ? err.message : '';
    let friendly = 'Позиция недопустима по правилам шахмат.';
    if (/kings/i.test(message)) friendly = 'На доске должно быть ровно по одному королю каждого цвета.';
    else if (/pawns/i.test(message)) friendly = 'Пешки не могут находиться на 1-й или 8-й горизонтали.';
    else if (/in check|opponent/i.test(message)) friendly = 'Соперник, который только что ходил, оставлен под шахом — так позиция возникнуть не могла.';
    else if (/fen/i.test(message)) friendly = 'Не удалось разобрать FEN.';
    return { fen, error: friendly };
  }
}

const cloneBoard = (board: BoardMap): BoardMap => ({ ...board });

export function EditorView({ active }: EditorViewProps) {
  const { settings } = useSettings();
  const { openAnalysis } = useNavigation();
  const toast = useToast();

  const [state, setState] = useState<EditorState>(initialState);
  const [tool, setTool] = useState<Tool>({ kind: 'place', color: 'w', type: 'q' });
  const [moveFrom, setMoveFrom] = useState<Square | null>(null);
  const [fenDraft, setFenDraft] = useState<string | null>(null);
  const [fenError, setFenError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const stateRef = useRef(state);
  stateRef.current = state;

  const composedFen = useMemo(
    () => boardToFen(state.board, state.side, state.castling, state.ep, state.halfmove, state.fullmove),
    [state],
  );
  const validation = useMemo(() => checkFen(composedFen), [composedFen]);
  const shownFen = fenDraft ?? composedFen;
  const legalFen = validation.error ? null : validation.fen;

  const positionInfo = useMemo(() => {
    if (!legalFen) return null;
    try {
      const chess = new Chess(legalFen);
      if (chess.isCheckmate()) return { label: 'Мат', tone: 'danger' as const };
      if (chess.isStalemate()) return { label: 'Пат', tone: 'amber' as const };
      if (chess.isInsufficientMaterial()) return { label: 'Недостаточно материала', tone: 'amber' as const };
      if (chess.inCheck()) return { label: 'Шах', tone: 'danger' as const };
      return { label: 'Позиция легальна', tone: 'ok' as const };
    } catch {
      return null;
    }
  }, [legalFen]);

  const commit = useCallback((updater: (prev: EditorState) => EditorState) => {
    setFenDraft(null);
    setFenError(null);
    setState((prev) => {
      const next = updater(prev);
      stateRef.current = next;
      return next;
    });
  }, []);

  // ---------------------------------------------------------------- board interactions
  const handleSquareClick = (square: Square) => {
    const current = stateRef.current;
    if (tool.kind === 'erase') {
      if (!current.board[square]) return;
      commit((prev) => {
        const board = cloneBoard(prev.board);
        delete board[square];
        return { ...prev, board };
      });
      return;
    }
    if (tool.kind === 'place') {
      commit((prev) => ({ ...prev, board: { ...prev.board, [square]: { color: tool.color, type: tool.type } } }));
      return;
    }
    // Move tool: pick a piece up, then put it down on another square.
    if (!moveFrom) {
      if (current.board[square]) setMoveFrom(square);
      return;
    }
    if (moveFrom === square) {
      setMoveFrom(null);
      return;
    }
    const picked = current.board[moveFrom];
    setMoveFrom(null);
    if (!picked) return;
    commit((prev) => {
      const board = cloneBoard(prev.board);
      delete board[moveFrom];
      board[square] = picked;
      return { ...prev, board };
    });
  };

  const handleSquareContext = (square: Square) => {
    if (!stateRef.current.board[square]) return;
    setMoveFrom(null);
    commit((prev) => {
      const board = cloneBoard(prev.board);
      delete board[square];
      return { ...prev, board };
    });
  };

  // ---------------------------------------------------------------- actions
  const resetToStart = () => {
    setMoveFrom(null);
    commit(() => initialState());
    toast.info('Начальная позиция восстановлена');
  };

  const clearBoard = () => {
    setMoveFrom(null);
    commit((prev) => ({
      ...prev,
      board: {},
      castling: { ...NO_CASTLING },
      ep: '-',
      halfmove: 0,
      fullmove: 1,
    }));
  };

  const flip = () => commit((prev) => ({ ...prev, orientation: prev.orientation === 'w' ? 'b' : 'w' }));

  const setSide = (side: Color) => {
    commit((prev) => ({
      ...prev,
      side,
      // En passant target only makes sense on the rank right behind a double-pushed pawn.
      ep: prev.ep !== '-' && !FILES.includes(prev.ep[0] as (typeof FILES)[number]) ? '-' : prev.ep,
    }));
  };

  const toggleCastling = (key: keyof Castling) => {
    commit((prev) => ({ ...prev, castling: { ...prev.castling, [key]: !prev.castling[key] } }));
  };

  const selectTool = (next: Tool) => {
    setTool(next);
    if (next.kind !== 'move') setMoveFrom(null);
  };

  const applyFenDraft = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    try {
      const chess = new Chess(trimmed);
      const parsed = stateFromFen(chess.fen(), stateRef.current.orientation);
      setMoveFrom(null);
      setFenDraft(null);
      setFenError(null);
      setState(parsed);
      toast.success('Позиция загружена из FEN');
    } catch (err) {
      const message = err instanceof Error ? err.message : '';
      setFenError(
        /kings/i.test(message)
          ? 'В FEN должно быть по одному королю каждого цвета.'
          : 'Не удалось применить FEN — проверьте запись позиции.',
      );
    }
  };

  const copyFen = async () => {
    const text = shownFen.trim();
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
      toast.success('FEN скопирован в буфер обмена');
    } catch {
      toast.error('Буфер обмена недоступен — скопируйте FEN вручную из поля');
    }
  };

  const sendToAnalysis = () => {
    if (!legalFen) {
      toast.error(validation.error ?? 'Позиция недопустима');
      return;
    }
    openAnalysis({ fen: legalFen, autoRun: true });
  };

  const epOptions = useMemo(() => {
    const rank = state.side === 'w' ? '6' : '3';
    return ['-', ...FILES.map((file) => `${file}${rank}`)];
  }, [state.side]);

  const pieceCount = Object.keys(state.board).length;
  const activeBrushKey = tool.kind === 'place' ? `${tool.color}${tool.type}` : tool.kind;

  return (
    <div className="view view-editor page-enter">
      <div className="page-head">
        <div>
          <span className="eyebrow">
            <Sparkles size={14} aria-hidden="true" /> Редактор доски
          </span>
          <h1 className="page-title">
            Соберите <span className="text-gradient">свою позицию</span>
          </h1>
          <p className="page-lead">
            Расставьте фигуры, выберите очередь хода, рокировки и взятие на проходе. Готовую позицию можно скопировать как FEN или сразу
            отправить в анализ Stockfish.
          </p>
        </div>
      </div>

      <div className="editor-layout">
        <section className="editor-board-col">
          <div className="board-stage">
            <div className="board-wrap">
              <Board
                fen={composedFen}
                orientation={state.orientation}
                interactive={false}
                showCoordinates={settings.showCoordinates}
                onSquareClick={(square) => handleSquareClick(square)}
                onSquareContextMenu={handleSquareContext}
                highlightSquare={moveFrom}
              />
            </div>
          </div>

          <div className="editor-board-bar">
            <div className="editor-board-buttons">
              <button type="button" className="btn btn-secondary btn-sm" onClick={resetToStart} data-testid="editor-start">
                <RotateCcw size={15} aria-hidden="true" /> Начальная позиция
              </button>
              <button type="button" className="btn btn-secondary btn-sm" onClick={clearBoard} data-testid="editor-clear">
                <Trash2 size={15} aria-hidden="true" /> Очистить доску
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={flip} data-testid="editor-flip">
                <Layers size={15} aria-hidden="true" /> Перевернуть
              </button>
            </div>
            <span className="editor-count">
              Фигур на доске: <b>{pieceCount}</b>
            </span>
          </div>

          <p className="editor-hint">
            <Info size={14} aria-hidden="true" />
            Левый клик — поставить выбранную фигуру или переместить её (инструмент «Переместить»). Правый клик по фигуре — убрать её с доски.
          </p>
        </section>

        <aside className="editor-side">
          <section className="panel editor-panel">
            <span className="side-eyebrow">Палитра</span>
            <h2>Фигуры и инструменты</h2>

            <div className="editor-tools" role="toolbar" aria-label="Инструменты редактора">
              <button
                type="button"
                className={`editor-tool ${activeBrushKey === 'move' ? 'active' : ''}`}
                onClick={() => selectTool({ kind: 'move' })}
                data-testid="editor-tool-move"
                title="Выберите фигуру на доске, затем клетку, куда её переместить"
              >
                <Hand size={16} aria-hidden="true" /> Переместить
              </button>
              <button
                type="button"
                className={`editor-tool ${activeBrushKey === 'erase' ? 'active' : ''}`}
                onClick={() => selectTool({ kind: 'erase' })}
                data-testid="editor-tool-erase"
                title="Клик по фигуре убирает её с доски"
              >
                <Eraser size={16} aria-hidden="true" /> Ластик
              </button>
            </div>

            {(['w', 'b'] as Color[]).map((color) => (
              <div key={color} className="editor-palette-group">
                <span className="editor-palette-label">
                  <i className={`color-dot ${color}`} aria-hidden="true" /> {color === 'w' ? 'Белые' : 'Чёрные'}
                </span>
                <div className="editor-palette" role="radiogroup" aria-label={color === 'w' ? 'Белые фигуры' : 'Чёрные фигуры'}>
                  {PIECE_ORDER.map((type) => {
                    const key = `${color}${type}`;
                    const selected = tool.kind === 'place' && tool.color === color && tool.type === type;
                    return (
                      <button
                        key={key}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        aria-label={`${PIECE_LABELS[type]} · ${color === 'w' ? 'белые' : 'чёрные'}`}
                        title={`${PIECE_LABELS[type]} (${PIECE_SHORT[type]})`}
                        className={`editor-piece ${selected ? 'active' : ''}`}
                        onClick={() => selectTool({ kind: 'place', color, type })}
                        data-testid={`editor-piece-${key}`}
                      >
                        <img src={pieceImage({ color, type }, settings.pieceSet)} alt="" draggable={false} />
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
            <p className="editor-active-tool">
              Активный инструмент:{' '}
              <b>
                {tool.kind === 'move'
                  ? moveFrom
                    ? `перемещение с ${moveFrom}`
                    : 'перемещение фигуры'
                  : tool.kind === 'erase'
                    ? 'ластик'
                    : `${PIECE_LABELS[tool.type]} · ${tool.color === 'w' ? 'белые' : 'чёрные'}`}
              </b>
            </p>
          </section>

          <section className="panel editor-panel">
            <span className="side-eyebrow">Правила позиции</span>
            <h2>Ход и права</h2>

            <div className="editor-row">
              <span className="editor-row-label">Очередь хода</span>
              <div className="editor-segment" role="radiogroup" aria-label="Очередь хода">
                {(['w', 'b'] as Color[]).map((color) => (
                  <button
                    key={color}
                    type="button"
                    role="radio"
                    aria-checked={state.side === color}
                    className={`editor-seg-btn ${state.side === color ? 'active' : ''}`}
                    onClick={() => setSide(color)}
                    data-testid={`editor-side-${color}`}
                  >
                    {color === 'w' ? 'Белые' : 'Чёрные'}
                  </button>
                ))}
              </div>
            </div>

            <div className="editor-row stacked">
              <span className="editor-row-label">Рокировки</span>
              <div className="editor-castling">
                {(
                  [
                    ['K', 'Белые · короткая'],
                    ['Q', 'Белые · длинная'],
                    ['k', 'Чёрные · короткая'],
                    ['q', 'Чёрные · длинная'],
                  ] as Array<[keyof Castling, string]>
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    role="checkbox"
                    aria-checked={state.castling[key]}
                    className={`editor-check ${state.castling[key] ? 'active' : ''}`}
                    onClick={() => toggleCastling(key)}
                    data-testid={`editor-castle-${key}`}
                    title={label}
                  >
                    <span className="editor-check-box" aria-hidden="true">
                      {state.castling[key] && <Check size={12} />}
                    </span>
                    <span>
                      <b>{key}</b> <small>{label}</small>
                    </span>
                  </button>
                ))}
              </div>
            </div>

            <div className="editor-row">
              <label className="editor-row-label" htmlFor="editor-ep">
                Взятие на проходе
              </label>
              <select
                id="editor-ep"
                className="editor-select"
                value={epOptions.includes(state.ep) ? state.ep : '-'}
                onChange={(event) => commit((prev) => ({ ...prev, ep: event.target.value }))}
                data-testid="editor-ep"
              >
                {epOptions.map((option) => (
                  <option key={option} value={option}>
                    {option === '-' ? 'нет' : option}
                  </option>
                ))}
              </select>
            </div>
          </section>

          <section className="panel editor-panel">
            <span className="side-eyebrow">FEN</span>
            <h2>Позиция в одну строку</h2>
            <div className="editor-fen-row">
              <input
                className={`editor-fen-input mono ${fenError ? 'invalid' : ''}`}
                value={shownFen}
                spellCheck={false}
                onChange={(event) => {
                  setFenDraft(event.target.value);
                  setFenError(null);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    applyFenDraft(shownFen);
                  }
                }}
                aria-label="FEN позиции"
                data-testid="editor-fen"
              />
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={copyFen}
                title="Скопировать FEN"
                data-testid="editor-copy-fen"
              >
                {copied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />} {copied ? 'Скопировано' : 'Копировать'}
              </button>
            </div>

            {fenDraft !== null && fenDraft.trim() !== composedFen && (
              <div className="editor-fen-actions">
                {fenError && (
                  <span className="editor-error" role="alert">
                    <CircleAlert size={14} aria-hidden="true" /> {fenError}
                  </span>
                )}
                <button type="button" className="btn btn-primary btn-sm" onClick={() => applyFenDraft(shownFen)} data-testid="editor-apply-fen">
                  <ArrowRight size={15} aria-hidden="true" /> Применить FEN
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => {
                    setFenDraft(null);
                    setFenError(null);
                  }}
                >
                  Вернуть текущую
                </button>
              </div>
            )}

            {validation.error ? (
              <div className="editor-status danger" role="alert" data-testid="editor-status">
                <CircleAlert size={16} aria-hidden="true" />
                <span>{validation.error} Позицию можно доработать, но анализ и экспорт станут доступны после исправления.</span>
              </div>
            ) : (
              <div className={`editor-status ${positionInfo?.tone ?? 'ok'}`} data-testid="editor-status">
                <Check size={16} aria-hidden="true" />
                <span>
                  {positionInfo?.label ?? 'Позиция легальна'} · ход {state.side === 'w' ? 'белых' : 'чёрных'}
                </span>
              </div>
            )}

            <button
              type="button"
              className="btn btn-primary btn-lg btn-block editor-analyze"
              onClick={sendToAnalysis}
              disabled={!legalFen}
              data-testid="editor-analyze"
            >
              <ScanSearch size={18} aria-hidden="true" /> Анализировать позицию
            </button>
          </section>
        </aside>
      </div>

      <span className="sr-only" aria-live="polite">
        {active ? `Редактор доски. ${positionInfo?.label ?? validation.error ?? ''}` : ''}
      </span>
    </div>
  );
}
