import { useEffect, useMemo, useRef } from 'react';
import { QUALITY_META, type AnalysisReport } from '../lib/analysis';
import type { Color } from '../types';

export interface MoveListItem {
  san: string;
  color: Color;
}

interface MoveListProps {
  moves: MoveListItem[];
  cursor?: number | null; // 0 = start position, n = after n plies
  onSelect?: (positionIndex: number) => void;
  report?: AnalysisReport | null;
  emptyText?: string;
  variant?: 'game' | 'analysis';
}

interface MoveRow {
  number: number;
  white?: { san: string; ply: number };
  black?: { san: string; ply: number };
}

export function MoveList({
  moves,
  cursor = moves.length,
  onSelect,
  report = null,
  emptyText = 'Ходов пока нет. Сделайте первый!',
  variant = 'game',
}: MoveListProps) {
  const scrollRef = useRef<HTMLDivElement>(null);

  const rows = useMemo<MoveRow[]>(() => {
    const result: MoveRow[] = [];
    moves.forEach((move, index) => {
      const ply = index + 1;
      if (move.color === 'w') {
        result.push({ number: (index >> 1) + 1, white: { san: move.san, ply } });
      } else {
        const last = result[result.length - 1];
        if (last && !last.black) last.black = { san: move.san, ply };
        else result.push({ number: (index >> 1) + 1, black: { san: move.san, ply } });
      }
    });
    return result;
  }, [moves]);

  useEffect(() => {
    if (cursor === null) return;
    const container = scrollRef.current;
    if (!container) return;
    const active = container.querySelector<HTMLElement>('[data-active="true"]');
    if (!active) return;
    // Scroll only the moves list itself — scrollIntoView would also scroll the page
    // when the active move is outside the viewport (e.g. right after importing a game).
    const view = container.getBoundingClientRect();
    const rect = active.getBoundingClientRect();
    if (rect.top < view.top) container.scrollTop -= view.top - rect.top + 6;
    else if (rect.bottom > view.bottom) container.scrollTop += rect.bottom - view.bottom + 6;
  }, [cursor, moves.length]);

  if (moves.length === 0 && !onSelect) {
    return <div className="moves-empty">{emptyText}</div>;
  }

  const renderMove = (move: { san: string; ply: number } | undefined) => {
    if (!move) return <span className="move-slot" aria-hidden="true" />;
    const quality = report?.moves[move.ply - 1]?.quality;
    const meta = quality ? QUALITY_META[quality] : null;
    const active = cursor === move.ply;
    const className = ['move-btn', active ? 'active' : '', meta ? `quality-${meta.tone}` : ''].filter(Boolean).join(' ');
    const label = meta ? `${move.san} — ${meta.label}` : move.san;
    return (
      <button
        type="button"
        className={className}
        data-active={active}
        data-ply={move.ply}
        data-quality={quality}
        onClick={() => onSelect?.(move.ply)}
        disabled={!onSelect && variant === 'analysis'}
        title={label}
        aria-label={label}
      >
        <span>{move.san}</span>
        {meta && <span className={`move-glyph glyph-${meta.tone}`}>{meta.glyph}</span>}
      </button>
    );
  };

  return (
    <div className={`moves-scroll ${variant}`} ref={scrollRef}>
      {onSelect && (
        <button
          type="button"
          className={`move-start ${cursor === 0 ? 'active' : ''}`}
          onClick={() => onSelect(0)}
          data-active={cursor === 0}
        >
          Начальная позиция
        </button>
      )}
      <div className="moves-table">
        {rows.map((row) => (
          <div className="move-row" key={row.number}>
            <span className="move-num">{row.number}.</span>
            {renderMove(row.white)}
            {renderMove(row.black)}
          </div>
        ))}
      </div>
      {moves.length === 0 && <div className="moves-empty">{emptyText}</div>}
    </div>
  );
}
