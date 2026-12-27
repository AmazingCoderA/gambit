import { Chess } from 'chess.js';
import type { Color, EngineEvaluation, EngineLine, BoardMark } from '../types';
import { moveToUci, type Move, type PieceSymbol, type Square } from './chessUtils';

export type MoveQuality = 'brilliant' | 'best' | 'excellent' | 'good' | 'inaccuracy' | 'mistake' | 'blunder';

export interface QualityMeta {
  label: string;
  short: string;
  tone: BoardMark['tone'];
  glyph: string;
}

export const QUALITY_META: Record<MoveQuality, QualityMeta> = {
  brilliant: { label: 'Блестящий ход', short: 'Блестяще', tone: 'brilliant', glyph: '!!' },
  best: { label: 'Лучший ход', short: 'Лучший', tone: 'best', glyph: '★' },
  excellent: { label: 'Отличный ход', short: 'Отлично', tone: 'excellent', glyph: '✓' },
  good: { label: 'Хороший ход', short: 'Хорошо', tone: 'good', glyph: '✓' },
  inaccuracy: { label: 'Неточность', short: 'Неточность', tone: 'inaccuracy', glyph: '?!' },
  mistake: { label: 'Ошибка', short: 'Ошибка', tone: 'mistake', glyph: '?' },
  blunder: { label: 'Зияющая ошибка', short: 'Зевок', tone: 'blunder', glyph: '??' },
};

export const QUALITY_ORDER: MoveQuality[] = [
  'brilliant',
  'best',
  'excellent',
  'good',
  'inaccuracy',
  'mistake',
  'blunder',
];

export interface MoveReport {
  ply: number; // 1-based ply index of the move
  uci: string;
  san: string;
  color: Color;
  quality: MoveQuality;
  winLoss: number;
  cpLoss: number;
  accuracy: number;
  bestUci?: string;
  bestSan?: string;
}

export interface AnalysisReport {
  moves: MoveReport[];
  accuracy: { w: number; b: number };
  counts: Record<Color, Record<MoveQuality, number>>;
  winByPly: number[]; // win probability for white, index = position index
  depth: number;
  durationMs: number;
}

export function emptyCounts(): Record<MoveQuality, number> {
  return { brilliant: 0, best: 0, excellent: 0, good: 0, inaccuracy: 0, mistake: 0, blunder: 0 };
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Raw engine score (side-to-move POV) → centipawns from White's point of view. Mate is mapped to a large finite value. */
export function lineToWhiteCp(line: EngineLine | undefined, turn: Color): number {
  if (!line) return 0;
  const sign = turn === 'w' ? 1 : -1;
  if (line.scoreType === 'mate') {
    const whiteMate = line.value * sign;
    const distance = Math.max(1, Math.min(12, Math.abs(line.value)));
    return Math.sign(whiteMate || 1) * (800 + (12 - distance) * 15);
  }
  return line.value * sign;
}

export function evalToWhiteCp(evaluation: EngineEvaluation | null | undefined, turn: Color): number {
  return lineToWhiteCp(evaluation?.lines[0], turn);
}

/** White's expected score (0..100) based on the top engine line. */
export function winProbabilityWhite(evaluation: EngineEvaluation | null | undefined, turn: Color): number {
  const line = evaluation?.lines[0];
  if (!line) return 50;
  const sign = turn === 'w' ? 1 : -1;
  if (line.scoreType === 'mate') {
    return line.value * sign > 0 ? 100 : 0;
  }
  const cp = line.value * sign;
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}

/** Win probability for White, taking terminal positions into account. */
export function winProbabilityWhiteOfFen(fen: string, evaluation: EngineEvaluation | null | undefined): number {
  try {
    const chess = new Chess(fen);
    if (chess.isCheckmate()) return chess.turn() === 'w' ? 0 : 100;
    if (chess.isDraw()) return 50;
    return winProbabilityWhite(evaluation, chess.turn());
  } catch {
    return 50;
  }
}

/** White-POV centipawns for a position, with terminal positions mapped appropriately. */
export function whiteCpOfFen(fen: string, evaluation: EngineEvaluation | null | undefined): number {
  try {
    const chess = new Chess(fen);
    if (chess.isCheckmate()) return chess.turn() === 'w' ? -1500 : 1500;
    if (chess.isDraw()) return 0;
    return evalToWhiteCp(evaluation, chess.turn());
  } catch {
    return 0;
  }
}

/** Format an evaluation in white POV for the eval badge. Example: +1.25, -0.40, #3. */
export function formatEvalNumber(evaluation: EngineEvaluation | null | undefined, turn: Color, precision = 2): string {
  const line = evaluation?.lines[0];
  if (!line) return '0.00';
  const sign = turn === 'w' ? 1 : -1;
  if (line.scoreType === 'mate') {
    const whiteMate = line.value * sign;
    return `${whiteMate > 0 ? '+' : '-'}#${Math.abs(line.value)}`;
  }
  const whiteCp = line.value * sign;
  const pawns = whiteCp / 100;
  const text = Math.abs(pawns).toFixed(precision);
  return `${whiteCp >= 0 ? '+' : '-'}${text}`;
}

/** Signed evaluation in white POV as a number (pawns). Mate → ±(10 + distance bonus). */
export function evalPawns(evaluation: EngineEvaluation | null | undefined, turn: Color): number {
  return evalToWhiteCp(evaluation, turn) / 100;
}

export function formatScorePawns(cpWhite: number): string {
  const pawns = cpWhite / 100;
  return `${pawns >= 0 ? '+' : '-'}${Math.abs(pawns).toFixed(2)}`;
}

export function formatLineScore(line: EngineLine, turn: Color): string {
  const sign = turn === 'w' ? 1 : -1;
  if (line.scoreType === 'mate') {
    const whiteMate = line.value * sign;
    return `${whiteMate > 0 ? '+' : '-'}#${Math.abs(line.value)}`;
  }
  const cp = line.value * sign;
  return `${cp >= 0 ? '+' : '-'}${(Math.abs(cp) / 100).toFixed(2)}`;
}

/** Lichess-style per-move accuracy derived from the drop in expected score. */
export function accuracyFromWinLoss(winLoss: number): number {
  if (winLoss <= 0) return 100;
  return clamp(103.1668 * Math.exp(-0.04354 * winLoss) - 3.1669, 0, 100);
}

export interface ClassifyParams {
  fenBefore: string;
  fenAfter: string;
  before: EngineEvaluation | null | undefined;
  after: EngineEvaluation | null | undefined;
  move: Pick<Move, 'from' | 'to' | 'promotion' | 'color' | 'captured' | 'piece'> & { san: string };
  engineBestUci?: string;
}

export interface ClassifyResult {
  quality: MoveQuality;
  winLoss: number;
  cpLoss: number;
  accuracy: number;
  bestUci?: string;
}

/** Heuristic for a true sacrifice: the moved piece can be won by a cheaper attacker and material was given up. */
function looksLikeSacrifice(fenAfter: string, move: ClassifyParams['move']): boolean {
  try {
    const chess = new Chess(fenAfter);
    const placed = chess.get(move.to as Square);
    if (!placed) return false;
    const values: Record<PieceSymbol, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 99 };
    const attackers = chess.attackers(move.to as Square, chess.turn());
    if (attackers.length === 0) return false;
    const attackerValues = attackers
      .map((sq) => chess.get(sq))
      .filter((p): p is NonNullable<typeof p> => Boolean(p))
      .map((p) => values[p.type]);
    if (attackerValues.length === 0) return false;
    const capturedValue = move.captured ? values[move.captured] : 0;
    const cheapest = Math.min(...attackerValues);
    // Giving up at least a pawn and a half of material compared to the cheapest attacker.
    return values[placed.type] - capturedValue - cheapest >= 1.5;
  } catch {
    return false;
  }
}

export function classifyMove(params: ClassifyParams): ClassifyResult {
  const { fenBefore, fenAfter, before, after, move } = params;
  const turnBefore = move.color;
  const beforeUci = moveToUci(move);
  const engineBest = params.engineBestUci ?? before?.bestMove;
  const isBest = Boolean(engineBest && engineBest.slice(0, 4) === beforeUci.slice(0, 4) && (engineBest.length === 4 || engineBest === beforeUci));

  const beforeWhiteP = winProbabilityWhiteOfFen(fenBefore, before);
  const afterWhiteP = winProbabilityWhiteOfFen(fenAfter, after);
  const beforeMoverP = turnBefore === 'w' ? beforeWhiteP : 100 - beforeWhiteP;
  const afterMoverP = turnBefore === 'w' ? afterWhiteP : 100 - afterWhiteP;
  const winLoss = Math.max(0, beforeMoverP - afterMoverP);

  const beforeCp = whiteCpOfFen(fenBefore, before);
  const afterCp = whiteCpOfFen(fenAfter, after);
  const beforeMoverCp = turnBefore === 'w' ? beforeCp : -beforeCp;
  const afterMoverCp = turnBefore === 'w' ? afterCp : -afterCp;
  const cpLoss = Math.max(0, beforeMoverCp - afterMoverCp);

  // If the engine had no opinion about the position (e.g., loading), don't punish the move.
  const hadEval = Boolean(before?.lines.length);

  let quality: MoveQuality;
  if (!hadEval) {
    quality = isBest ? 'best' : 'good';
  } else if (isBest) {
    quality = 'best';
  } else if (winLoss < 2) {
    quality = 'excellent';
  } else if (winLoss < 5) {
    quality = 'good';
  } else if (winLoss < 10) {
    quality = 'inaccuracy';
  } else if (winLoss < 20) {
    quality = 'mistake';
  } else {
    quality = 'blunder';
  }

  if (
    hadEval &&
    (quality === 'best' || quality === 'excellent') &&
    winLoss <= 1 &&
    beforeMoverP < 97 &&
    looksLikeSacrifice(fenAfter, move)
  ) {
    quality = 'brilliant';
  }

  return {
    quality,
    winLoss,
    cpLoss,
    accuracy: accuracyFromWinLoss(winLoss),
    bestUci: engineBest,
  };
}

/** Find the SAN of the engine's best move in a given position. */
export function bestMoveSan(fen: string, bestUci: string | undefined): string | undefined {
  if (!bestUci) return undefined;
  const m = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/.exec(bestUci);
  if (!m) return undefined;
  try {
    const chess = new Chess(fen);
    const move = chess.move({ from: m[1] as Square, to: m[2] as Square, promotion: m[3] as 'q' | 'r' | 'b' | 'n' | undefined });
    return move.san;
  } catch {
    return undefined;
  }
}

export function hasReport(report: AnalysisReport | null | undefined, movesLength: number): report is AnalysisReport {
  return Boolean(report && report.moves.length === movesLength && movesLength > 0);
}
