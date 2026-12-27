import { useMemo, type MouseEvent } from 'react';
import { clamp, QUALITY_META, type AnalysisReport } from '../lib/analysis';

interface EvalGraphProps {
  winByPly: number[];
  report?: AnalysisReport | null;
  cursor: number | null;
  onSelect?: (positionIndex: number) => void;
}

const W = 640;
const H = 132;
const PAD_X = 10;
const PAD_Y = 12;

const QUALITY_COLOR: Record<string, string> = {
  brilliant: '#5eead4',
  best: 'var(--lime)',
  excellent: '#9be37a',
  good: '#d7e3cf',
  inaccuracy: '#ffcf6b',
  mistake: '#ff9f6b',
  blunder: '#ff6b7a',
};

export function EvalGraph({ winByPly, report = null, cursor, onSelect }: EvalGraphProps) {
  const points = useMemo(() => {
    const values = winByPly.length > 1 ? winByPly : [50, 50];
    const count = values.length;
    return values.map((p, index) => {
      const x = count === 1 ? W / 2 : PAD_X + (index / (count - 1)) * (W - PAD_X * 2);
      const win = clamp(p, 0, 100);
      const y = PAD_Y + (1 - win / 100) * (H - PAD_Y * 2);
      return { x, y, value: win, index };
    });
  }, [winByPly]);

  const linePath = useMemo(() => {
    if (points.length === 0) return '';
    // Smooth curve through midpoints (keeps the graph monotonic and free of overshoot).
    let d = `M ${points[0].x} ${points[0].y}`;
    for (let i = 1; i < points.length; i++) {
      const prev = points[i - 1];
      const cur = points[i];
      const midX = (prev.x + cur.x) / 2;
      d += ` C ${midX} ${prev.y}, ${midX} ${cur.y}, ${cur.x} ${cur.y}`;
    }
    return d;
  }, [points]);

  const areaPath = `${linePath} L ${points[points.length - 1]?.x ?? W - PAD_X} ${H - PAD_Y} L ${points[0]?.x ?? PAD_X} ${H - PAD_Y} Z`;
  const cursorPoint = cursor !== null && cursor >= 0 && cursor < points.length ? points[cursor] : null;
  const values = winByPly.length > 1 ? winByPly : [50, 50];

  const handleClick = (event: MouseEvent<SVGSVGElement>) => {
    if (!onSelect) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const ratio = clamp((event.clientX - rect.left) / rect.width, 0, 1);
    const index = Math.round(ratio * (values.length - 1));
    onSelect(clamp(index, 0, values.length - 1));
  };

  return (
    <div className="eval-graph">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label="График оценки партии. Нажмите, чтобы перейти к позиции."
        onClick={handleClick}
        style={{ cursor: onSelect ? 'pointer' : 'default' }}
      >
        <defs>
          <linearGradient id="evalGraphFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="var(--lime)" stopOpacity="0.28" />
            <stop offset="1" stopColor="var(--lime)" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {[0, 25, 50, 75, 100].map((p) => {
          const y = PAD_Y + (1 - p / 100) * (H - PAD_Y * 2);
          return (
            <line
              key={p}
              x1={PAD_X}
              x2={W - PAD_X}
              y1={y}
              y2={y}
              stroke={p === 50 ? 'rgba(255,255,255,0.2)' : 'rgba(255,255,255,0.07)'}
              strokeDasharray={p === 50 ? '5 6' : undefined}
              strokeWidth="1"
            />
          );
        })}
        <path d={areaPath} fill="url(#evalGraphFill)" />
        <path d={linePath} fill="none" stroke="var(--lime)" strokeWidth="2.4" strokeLinecap="round" />
        {points.slice(1).map((point) => {
          const quality = report?.moves[point.index - 1]?.quality;
          if (!quality) return null;
          const color = QUALITY_COLOR[quality] ?? '#d7e3cf';
          const important = quality === 'inaccuracy' || quality === 'mistake' || quality === 'blunder' || quality === 'brilliant';
          const r = important ? 4.6 : 2.4;
          return (
            <circle key={point.index} cx={point.x} cy={point.y} r={r} fill={color} stroke="rgba(8,12,11,0.85)" strokeWidth="1.4">
              <title>{`${point.index}. ${report?.moves[point.index - 1]?.san ?? ''} — ${QUALITY_META[quality].label}`}</title>
            </circle>
          );
        })}
        {cursorPoint && (
          <g>
            <line
              x1={cursorPoint.x}
              x2={cursorPoint.x}
              y1={PAD_Y - 4}
              y2={H - PAD_Y + 4}
              stroke="rgba(255,255,255,0.55)"
              strokeWidth="1.2"
              strokeDasharray="3 4"
            />
            <circle cx={cursorPoint.x} cy={cursorPoint.y} r="6" fill="none" stroke="#ffffff" strokeWidth="2" />
          </g>
        )}
      </svg>
      <div className="eval-graph-axis">
        <span>0</span>
        <span>Середина партии</span>
        <span>{Math.max(0, winByPly.length - 1)}</span>
      </div>
    </div>
  );
}
