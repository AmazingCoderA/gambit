import { Chess, type Color, type PieceSymbol, type Square } from 'chess.js';
import { useEffect, useId, useMemo, useRef, useState, type DragEvent, type MouseEvent } from 'react';
import { pieceImage } from '../lib/chessUtils';
import { useSettings } from '../lib/settingsContext';
import type { BoardArrow, BoardMark } from '../types';

export type PromotionPiece = 'q' | 'r' | 'b' | 'n';

export interface MoveTarget {
  to: Square;
  promotion?: PromotionPiece;
}

interface BoardProps {
  fen: string;
  orientation: Color;
  targetsFor?: (square: Square) => MoveTarget[];
  onMove?: (move: { from: Square; to: Square; promotion?: PromotionPiece }) => void;
  interactive?: boolean;
  lastMove?: { from: string; to: string } | null;
  checkSquare?: Square | null;
  arrows?: BoardArrow[];
  marks?: Partial<Record<Square, BoardMark>>;
  showCoordinates?: boolean;
  className?: string;
  /** Editor mode: receive clicks/right-clicks on squares even when the board is not interactive for moves. */
  onSquareClick?: (square: Square, event: MouseEvent<HTMLButtonElement>) => void;
  onSquareContextMenu?: (square: Square) => void;
  /** Extra highlighted square (e.g., the selected piece in the board editor). */
  highlightSquare?: Square | null;
}

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const;
const PIECE_NAMES: Record<PieceSymbol, string> = { p: 'пешка', n: 'конь', b: 'слон', r: 'ладья', q: 'ферзь', k: 'король' };
const PROMO_ORDER: PromotionPiece[] = ['q', 'r', 'b', 'n'];
const PROMO_LABELS: Record<PromotionPiece, string> = { q: 'Ферзь', r: 'Ладья', b: 'Слон', n: 'Конь' };

interface PromotionState {
  from: Square;
  to: Square;
  color: Color;
  options: PromotionPiece[];
}

function squareCenter(square: string, orientation: Color) {
  const file = square.charCodeAt(0) - 97;
  const rank = Number(square[1]) - 1;
  const col = orientation === 'w' ? file : 7 - file;
  const row = orientation === 'w' ? 7 - rank : rank;
  return { x: (col + 0.5) * 100, y: (row + 0.5) * 100 };
}

export function Board({
  fen,
  orientation,
  targetsFor,
  onMove,
  interactive = false,
  lastMove = null,
  checkSquare = null,
  arrows = [],
  marks = {},
  showCoordinates = true,
  className = '',
  onSquareClick,
  onSquareContextMenu,
  highlightSquare = null,
}: BoardProps) {
  const { settings } = useSettings();
  const pieceSet = settings.pieceSet;
  const [selected, setSelected] = useState<Square | null>(null);
  const [promotion, setPromotion] = useState<PromotionState | null>(null);
  const [dragOver, setDragOver] = useState<Square | null>(null);
  const [dragSource, setDragSource] = useState<Square | null>(null);
  const markerId = useId().replace(/:/g, '');

  const position = useMemo(() => {
    try {
      const chess = new Chess(fen);
      const pieces = new Map<Square, { type: PieceSymbol; color: Color }>();
      for (const row of chess.board()) {
        for (const cell of row) {
          if (cell) pieces.set(cell.square, { type: cell.type, color: cell.color });
        }
      }
      return { pieces };
    } catch {
      return { pieces: new Map<Square, { type: PieceSymbol; color: Color }>() };
    }
  }, [fen]);

  // Slide animation: when the position changes and the mover is known, a ghost piece glides
  // from `lastMove.from` to `lastMove.to` while the real piece on `to` waits for it to arrive.
  const slideMs = Math.max(60, Math.min(1200, settings.animationSpeed || 220));
  const [ghost, setGhost] = useState<{
    id: number;
    from: string;
    to: string;
    /** Waypoint for the knight: the piece goes along the long leg first, then turns (L-shape). */
    mid: string | null;
    color: Color;
    type: PieceSymbol;
  } | null>(null);
  const prevFenRef = useRef(fen);
  useEffect(() => {
    const prev = prevFenRef.current;
    prevFenRef.current = fen;
    if (!settings.animations || !lastMove || prev === fen) return;
    const arriving = position.pieces.get(lastMove.to as Square);
    if (!arriving) return;
    const from = lastMove.from;
    const to = lastMove.to;
    let mid: string | null = null;
    if (arriving.type === 'n') {
      const dFile = to.charCodeAt(0) - from.charCodeAt(0);
      const dRank = Number(to[1]) - Number(from[1]);
      if (Math.abs(dFile) === 2 && Math.abs(dRank) === 1) {
        // Long (horizontal) leg first: along the rank, then one square up/down.
        mid = `${String.fromCharCode(from.charCodeAt(0) + dFile)}${from[1]}`;
      } else if (Math.abs(dFile) === 1 && Math.abs(dRank) === 2) {
        // Long (vertical) leg first: along the file, then one square left/right.
        mid = `${from[0]}${Number(from[1]) + dRank}`;
      }
    }
    setGhost({ id: Date.now() + Math.random(), from, to, mid, color: arriving.color, type: arriving.type });
    const timer = window.setTimeout(() => setGhost(null), slideMs + 30);
    return () => window.clearTimeout(timer);
  }, [fen, lastMove, settings.animations, position, slideMs]);

  useEffect(() => {
    setSelected(null);
    setPromotion(null);
    setDragOver(null);
    setDragSource(null);
  }, [fen]);

  useEffect(() => {
    if (!interactive) {
      setSelected(null);
      setPromotion(null);
    }
  }, [interactive]);

  const targets = useMemo<MoveTarget[]>(() => {
    if (!selected || !targetsFor) return [];
    try {
      return targetsFor(selected);
    } catch {
      return [];
    }
  }, [selected, targetsFor]);

  const targetMap = useMemo(() => {
    const map = new Map<Square, MoveTarget[]>();
    for (const target of targets) {
      const list = map.get(target.to) ?? [];
      list.push(target);
      map.set(target.to, list);
    }
    return map;
  }, [targets]);

  const canMoveFrom = (square: Square): boolean => {
    if (!interactive || !targetsFor) return false;
    try {
      return targetsFor(square).length > 0;
    } catch {
      return false;
    }
  };

  const finishMove = (from: Square, to: Square) => {
    const options = targetMap.get(to);
    if (!options || options.length === 0) return false;
    const piece = position.pieces.get(from);
    if (!piece || !onMove) return false;
    const promos = PROMO_ORDER.filter((p) => options.some((o) => o.promotion === p));
    if (promos.length > 1) {
      setPromotion({ from, to, color: piece.color, options: promos });
      return true;
    }
    onMove({ from, to, promotion: options[0].promotion });
    setSelected(null);
    return true;
  };

  const handleSquareClick = (square: Square, event: MouseEvent<HTMLButtonElement>) => {
    if (onSquareClick) {
      onSquareClick(square, event);
      return;
    }
    if (!interactive || promotion) return;
    if (selected) {
      if (square === selected) {
        setSelected(null);
        return;
      }
      if (finishMove(selected, square)) return;
    }
    if (canMoveFrom(square)) {
      setSelected(square);
    } else {
      setSelected(null);
    }
  };

  const handleDragStart = (event: DragEvent<HTMLButtonElement>, square: Square) => {
    if (!interactive || !canMoveFrom(square) || promotion) {
      event.preventDefault();
      return;
    }
    setSelected(square);
    setDragSource(square);
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', square);
    const img = event.currentTarget.querySelector('img');
    if (img) {
      try {
        event.dataTransfer.setDragImage(img, img.width / 2 || 36, img.height / 2 || 36);
      } catch {
        /* setDragImage may be unavailable */
      }
    }
  };

  const handleDragOver = (event: DragEvent<HTMLButtonElement>, square: Square) => {
    if (!interactive || !selected || promotion) return;
    if (!targetMap.has(square)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    if (dragOver !== square) setDragOver(square);
  };

  const handleDrop = (event: DragEvent<HTMLButtonElement>, square: Square) => {
    event.preventDefault();
    const from = (event.dataTransfer.getData('text/plain') || dragSource || selected) as Square | null;
    setDragOver(null);
    setDragSource(null);
    if (!from || !interactive || promotion) return;
    if (from === square) {
      setSelected(null);
      return;
    }
    if (from !== selected) {
      // Recompute targets for the dragged square (drag may start before React commits selection).
      try {
        const fromTargets = targetsFor?.(from) ?? [];
        const options = fromTargets.filter((t) => t.to === square);
        if (options.length > 0) {
          const piece = position.pieces.get(from);
          const promos = PROMO_ORDER.filter((p) => options.some((o) => o.promotion === p));
          if (piece && promos.length > 1) {
            setSelected(from);
            setPromotion({ from, to: square, color: piece.color, options: promos });
          } else if (onMove) {
            onMove({ from, to: square, promotion: options[0].promotion });
            setSelected(null);
          }
        } else {
          setSelected(null);
        }
      } catch {
        setSelected(null);
      }
      return;
    }
    if (!finishMove(from, square)) setSelected(null);
  };

  const handleDragEnd = () => {
    setDragOver(null);
    setDragSource(null);
    if (!promotion) setSelected(null);
  };

  const choosePromotion = (piece: PromotionPiece) => {
    if (!promotion || !onMove) return;
    onMove({ from: promotion.from, to: promotion.to, promotion: piece });
    setPromotion(null);
    setSelected(null);
  };

  const ranks = orientation === 'w' ? [8, 7, 6, 5, 4, 3, 2, 1] : [1, 2, 3, 4, 5, 6, 7, 8];
  const files = orientation === 'w' ? FILES : [...FILES].reverse();

  return (
    <div className={`board-frame ${className}`}>
      <div className="board-grid" role="grid" aria-label="Шахматная доска">
        {ranks.map((rank, rowIndex) =>
          files.map((file, colIndex) => {
            const square = `${file}${rank}` as Square;
            const piece = position.pieces.get(square);
            const fileIndex = file.charCodeAt(0) - 97;
            const isDark = (fileIndex + rank - 1) % 2 === 0;
            const isSelected = selected === square || highlightSquare === square;
            const hasTarget = targetMap.has(square) && selected !== null;
            const isCaptureTarget = hasTarget && Boolean(piece);
            const isLast = lastMove !== null && (lastMove.from === square || lastMove.to === square);
            const isCheck = checkSquare === square;
            const mark = marks[square];
            const movable = interactive && !promotion && canMoveFrom(square);
            const classes = [
              'sq',
              isDark ? 'sq-dark' : 'sq-light',
              isSelected ? 'sq-selected' : '',
              isLast ? 'sq-last' : '',
              isCheck ? 'sq-check' : '',
              dragOver === square ? 'sq-dragover' : '',
              dragSource === square ? 'sq-dragging' : '',
              hasTarget && piece ? 'sq-capture-target' : '',
            ]
              .filter(Boolean)
              .join(' ');

            return (
              <button
                key={square}
                type="button"
                className={classes}
                data-square={square}
                data-piece={piece ? `${piece.color}${piece.type}` : undefined}
                role="gridcell"
                aria-label={`${square}${piece ? `, ${piece.color === 'w' ? 'белые' : 'чёрные'} ${PIECE_NAMES[piece.type]}` : ', пусто'}`}
                aria-pressed={isSelected}
                disabled={!interactive && !onSquareClick}
                draggable={movable}
                onClick={(event) => handleSquareClick(square, event)}
                onContextMenu={
                  onSquareContextMenu
                    ? (event) => {
                        event.preventDefault();
                        onSquareContextMenu(square);
                      }
                    : undefined
                }
                onDragStart={(event) => handleDragStart(event, square)}
                onDragOver={(event) => handleDragOver(event, square)}
                onDrop={(event) => handleDrop(event, square)}
                onDragEnd={handleDragEnd}
              >
                {showCoordinates && colIndex === 0 && <span className="coord coord-rank">{rank}</span>}
                {showCoordinates && rowIndex === 7 && <span className="coord coord-file">{file}</span>}
                {isLast && <span className="sq-last-glow" aria-hidden="true" />}
                {isCheck && <span className="sq-check-glow" aria-hidden="true" />}
                {hasTarget && !piece && <span className="hint-dot" aria-hidden="true" />}
                {isCaptureTarget && <span className="hint-capture" aria-hidden="true" />}
                {piece && (
                  <img
                    src={pieceImage(piece, pieceSet)}
                    alt=""
                    className={`piece-img piece-${piece.color} ${movable ? 'piece-movable' : ''} ${ghost && ghost.to === square ? 'piece-arriving' : ''}`}
                    draggable={false}
                  />
                )}
                {mark && (
                  <span className={`sq-mark mark-${mark.tone ?? 'good'}`} aria-hidden="true">
                    {mark.label}
                  </span>
                )}
              </button>
            );
          }),
        )}
      </div>

      {ghost &&
        (() => {
          const from = squareCenter(ghost.from, orientation);
          const to = squareCenter(ghost.to, orientation);
          // `translate(%)` is relative to the ghost itself, and one square is 12.5% of the board
          // (the ghost is 12.5% wide), so board-percent deltas are multiplied by 8.
          const style: Record<string, string> = {
            left: `${to.x - 6.25}%`,
            top: `${to.y - 6.25}%`,
            ['--slide-x']: `${(from.x - to.x) * 8}%`,
            ['--slide-y']: `${(from.y - to.y) * 8}%`,
            animationDuration: `${slideMs}ms`,
          };
          if (ghost.mid) {
            const mid = squareCenter(ghost.mid, orientation);
            style['--mid-x'] = `${(mid.x - to.x) * 8}%`;
            style['--mid-y'] = `${(mid.y - to.y) * 8}%`;
          }
          return (
            <span
              key={ghost.id}
              className={`piece-ghost ${ghost.mid ? 'piece-ghost-bent' : ''}`}
              style={style}
              aria-hidden="true"
              data-testid="piece-ghost"
            >
              <img src={pieceImage({ color: ghost.color, type: ghost.type }, pieceSet)} alt="" draggable={false} />
            </span>
          );
        })()}

      {arrows.length > 0 && (
        <svg className="board-arrows" viewBox="0 0 800 800" aria-hidden="true" focusable="false">
          <defs>
            {arrows.map((arrow, index) => (
              <marker
                key={index}
                id={`${markerId}-${index}`}
                markerUnits="userSpaceOnUse"
                markerWidth="38"
                markerHeight="38"
                refX="7.5"
                refY="5"
                orient="auto"
                viewBox="0 0 10 10"
              >
                <path d="M0 0.6 L10 5 L0 9.4 Z" fill={arrow.color ?? 'var(--lime)'} />
              </marker>
            ))}
          </defs>
          {arrows.map((arrow, index) => {
            const a = squareCenter(arrow.from, orientation);
            const b = squareCenter(arrow.to, orientation);
            const dx = b.x - a.x;
            const dy = b.y - a.y;
            const len = Math.hypot(dx, dy);
            if (len < 1) return null;
            const ux = dx / len;
            const uy = dy / len;
            const start = { x: a.x + ux * 30, y: a.y + uy * 30 };
            const end = { x: b.x - ux * 34, y: b.y - uy * 34 };
            return (
              <line
                key={index}
                x1={start.x}
                y1={start.y}
                x2={end.x}
                y2={end.y}
                stroke={arrow.color ?? 'var(--lime)'}
                strokeWidth={arrow.width ?? 15}
                strokeLinecap="round"
                opacity="0.86"
                markerEnd={`url(#${markerId}-${index})`}
              />
            );
          })}
        </svg>
      )}

      {promotion && (
        <div className="promotion-backdrop" role="presentation" onClick={() => setPromotion(null)}>
          <div className="promotion-card" role="menu" aria-label="Выберите фигуру для превращения пешки" onClick={(event) => event.stopPropagation()}>
            <div className="promotion-title">Превращение пешки</div>
            <div className="promotion-options">
              {promotion.options.map((piece) => (
                <button
                  key={piece}
                  type="button"
                  className="promotion-btn"
                  role="menuitem"
                  data-promotion={piece}
                  onClick={() => choosePromotion(piece)}
                  aria-label={PROMO_LABELS[piece]}
                  title={PROMO_LABELS[piece]}
                >
                  <img src={pieceImage({ color: promotion.color, type: piece }, pieceSet)} alt={PROMO_LABELS[piece]} />
                </button>
              ))}
            </div>
            <button type="button" className="promotion-cancel" onClick={() => setPromotion(null)}>
              Отмена
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
