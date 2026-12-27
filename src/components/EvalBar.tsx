import type { Color } from '../types';
import { clamp } from '../lib/analysis';

interface EvalBarProps {
  winPct: number;
  orientation?: Color;
  label?: string;
  muted?: boolean;
}

/** Vertical advantage bar: white's expected score fills from white's side of the board. */
export function EvalBar({ winPct, orientation = 'w', label, muted = false }: EvalBarProps) {
  const white = clamp(winPct, 0, 100);
  const whiteAtBottom = orientation === 'w';
  // Which colour occupies the top end of the bar (where the score tag lives).
  const topIsWhite = whiteAtBottom ? white > 55 : white < 45;
  const topIsDark = whiteAtBottom ? white < 45 : white > 55;

  return (
    <div
      className={`eval-bar ${muted ? 'eval-bar-muted' : ''}`}
      role="meter"
      aria-label="Оценка позиции"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(white)}
      title={label ? `Оценка: ${label}` : 'Оценка позиции'}
    >
      <div
        className="eval-bar-white"
        style={{
          height: `${white}%`,
          ...(whiteAtBottom ? { bottom: 0 } : { top: 0 }),
        }}
      />
      <div className="eval-bar-mid" aria-hidden="true" />
      {label && (
        <span className={`eval-bar-tag ${topIsWhite ? 'tag-on-light' : topIsDark ? 'tag-on-dark' : 'tag-on-neutral'}`}>
          {label}
        </span>
      )}
    </div>
  );
}
