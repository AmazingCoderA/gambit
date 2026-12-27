import { Cpu } from 'lucide-react';
import { formatLineScore } from '../lib/analysis';
import { pvToSan, turnOfFen } from '../lib/chessUtils';
import type { EngineEvaluation } from '../types';

interface EngineLinesProps {
  evaluation: EngineEvaluation | null;
  fen: string;
  selectedLine?: number | null;
  onSelectLine?: (index: number | null) => void;
  maxLines?: number;
  compact?: boolean;
}

export function EngineLines({ evaluation, fen, selectedLine = null, onSelectLine, maxLines = 3, compact = false }: EngineLinesProps) {
  const turn = turnOfFen(fen);
  const lines = evaluation?.lines.slice(0, maxLines) ?? [];

  if (lines.length === 0) {
    return (
      <div className={`engine-lines engine-lines-empty ${compact ? 'compact' : ''}`}>
        <div className="engine-skeleton" />
        <div className="engine-skeleton short" />
        {!compact && <div className="engine-skeleton shorter" />}
      </div>
    );
  }

  return (
    <div className={`engine-lines ${compact ? 'compact' : ''}`}>
      {lines.map((line, index) => {
        const san = pvToSan(fen, line.pv, compact ? 7 : 12);
        const isSelected = selectedLine === index;
        const content = (
          <>
            <span className={`engine-score depth-${index}`}>{formatLineScore(line, turn)}</span>
            <span className="engine-pv">
              {san.length > 0 ? san.join(' ') : line.pv.slice(0, 4).join(' ')}
            </span>
          </>
        );
        return onSelectLine ? (
          <button
            key={`${line.multipv}-${line.pv[0] ?? index}`}
            type="button"
            className={`engine-line ${isSelected ? 'selected' : ''}`}
            onClick={() => onSelectLine(isSelected ? null : index)}
            title="Показать этот вариант на доске"
          >
            {content}
          </button>
        ) : (
          <div key={`${line.multipv}-${line.pv[0] ?? index}`} className="engine-line">
            {content}
          </div>
        );
      })}
      {!compact && (
        <div className="engine-footnote">
          <Cpu size={12} aria-hidden="true" /> Нажмите на вариант, чтобы увидеть стрелку
        </div>
      )}
    </div>
  );
}
