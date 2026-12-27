import { Chess, type Color, type Move, type PieceSymbol, type Square } from 'chess.js';
import type { GameResult, TimeControlOption } from '../types';

export type { Color, Move, PieceSymbol, Square };

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export const TIME_CONTROLS: TimeControlOption[] = [
  { id: 'unlimited', label: 'Без часов', initial: 0, increment: 0 },
  { id: 'bullet', label: '1 + 0', initial: 60, increment: 0 },
  { id: 'blitz3', label: '3 + 2', initial: 180, increment: 2 },
  { id: 'blitz5', label: '5 + 3', initial: 300, increment: 3 },
  { id: 'rapid10', label: '10 + 0', initial: 600, increment: 0 },
  { id: 'rapid15', label: '15 + 10', initial: 900, increment: 10 },
];

export const PIECE_VALUES: Record<PieceSymbol, number> = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 0,
};

export function pieceImage(piece: { color: Color; type: PieceSymbol } | null | undefined, set = 'staunty'): string {
  if (!piece) return '';
  return `pieces/${set || 'staunty'}/${piece.color}${piece.type.toUpperCase()}.svg`;
}

export function moveToUci(move: { from: string; to: string; promotion?: string }): string {
  return `${move.from}${move.to}${move.promotion ?? ''}`;
}

export function parseUci(uci: string): { from: Square; to: Square; promotion?: 'q' | 'r' | 'b' | 'n' } | null {
  const m = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/.exec(uci);
  if (!m) return null;
  return {
    from: m[1] as Square,
    to: m[2] as Square,
    promotion: m[3] as 'q' | 'r' | 'b' | 'n' | undefined,
  };
}

export function findKingSquare(chess: Chess, color: Color): Square | null {
  for (const row of chess.board()) {
    for (const cell of row) {
      if (cell && cell.type === 'k' && cell.color === color) return cell.square;
    }
  }
  return null;
}

export function detectGameEnd(chess: Chess): GameResult | null {
  const turn = chess.turn();
  if (chess.isCheckmate()) {
    const winner = turn === 'w' ? 'b' : 'w';
    return {
      winner,
      reason: 'checkmate',
      score: winner === 'w' ? '1-0' : '0-1',
      title: 'Мат',
      detail: winner === 'w' ? 'Белые ставят мат' : 'Чёрные ставят мат',
    };
  }
  if (chess.isStalemate()) {
    return { winner: null, reason: 'stalemate', score: '1/2-1/2', title: 'Пат', detail: 'Ничья: у соперника нет ходов' };
  }
  if (chess.isInsufficientMaterial()) {
    return {
      winner: null,
      reason: 'insufficient',
      score: '1/2-1/2',
      title: 'Ничья',
      detail: 'Недостаточно материала для мата',
    };
  }
  if (chess.isThreefoldRepetition()) {
    return { winner: null, reason: 'repetition', score: '1/2-1/2', title: 'Ничья', detail: 'Троекратное повторение позиции' };
  }
  if (chess.isDrawByFiftyMoves()) {
    return { winner: null, reason: 'fifty', score: '1/2-1/2', title: 'Ничья', detail: 'Правило 50 ходов' };
  }
  if (chess.isDraw()) {
    return { winner: null, reason: 'draw', score: '1/2-1/2', title: 'Ничья', detail: 'Ничья' };
  }
  return null;
}

export function resultForPlayer(result: GameResult | null, color: Color | 'spectator'): 'win' | 'loss' | 'draw' | null {
  if (!result) return null;
  if (result.winner === null || color === 'spectator') return 'draw';
  return result.winner === color ? 'win' : 'loss';
}

export function resultHeadline(result: GameResult, color: Color | 'spectator'): string {
  if (color === 'spectator') {
    if (result.winner === 'w') return 'Победа белых';
    if (result.winner === 'b') return 'Победа чёрных';
    return 'Ничья';
  }
  const outcome = resultForPlayer(result, color);
  if (outcome === 'win') return 'Победа!';
  if (outcome === 'loss') return 'Поражение';
  return 'Ничья';
}

export function formatClock(ms: number): string {
  const safe = Math.max(0, ms);
  const totalSeconds = Math.ceil(safe / 1000);
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  if (m >= 60) {
    const h = Math.floor(m / 60);
    return `${h}:${String(m % 60).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  if (safe < 20000 && safe > 0) {
    const tenths = Math.floor((safe % 1000) / 100);
    return `${m}:${String(s).padStart(2, '0')}.${tenths}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function timeControlLabel(tc: { initial: number; increment: number }): string {
  if (!tc.initial) return 'Без часов';
  return `${Math.round(tc.initial / 60)} + ${tc.increment}`;
}

export function normalizePgn(pgn: string): string {
  return pgn.replace(/\r\n/g, '\n').trim();
}

/** Build a clean PGN with fallback headers for client-side games. */
export function buildPgn(
  chess: Chess,
  meta: { white: string; black: string; event?: string; result?: string; date?: string },
): string {
  try {
    chess.setHeader('Event', meta.event ?? 'ГАМБИТ');
    chess.setHeader('Site', 'ГАМБИТ — шахматная арена');
    chess.setHeader('Date', meta.date ?? new Date().toISOString().slice(0, 10).replace(/-/g, '.'));
    chess.setHeader('White', meta.white || 'Белые');
    chess.setHeader('Black', meta.black || 'Чёрные');
    chess.setHeader('Result', meta.result ?? '*');
    return chess.pgn({ maxWidth: 86 });
  } catch {
    return chess.pgn();
  }
}

export interface ParsedGame {
  headers: Record<string, string>;
  moves: Move[];
  startFen: string;
  finalFen: string;
  pgn: string;
}

/**
 * Parse PGN or a bare move list. Throws a Russian-language error for invalid input.
 */
export function parsePgnInput(input: string): ParsedGame {
  const cleaned = normalizePgn(input);
  if (!cleaned) throw new Error('Вставьте PGN или ходы партии');

  const attempts: Array<() => Chess> = [
    () => {
      const c = new Chess();
      c.loadPgn(cleaned);
      return c;
    },
    () => {
      // Bare move list: prepend a Result header if missing.
      const c = new Chess();
      const text = /^\s*1\./.test(cleaned) ? `[Result "*"]\n\n${cleaned}` : `[Result "*"]\n\n1. ${cleaned}`;
      c.loadPgn(text);
      return c;
    },
  ];

  let lastError: unknown = null;
  for (const attempt of attempts) {
    try {
      const chess = attempt();
      if (chess.history().length === 0 && !/^\s*\[FEN /.test(cleaned)) {
        throw new Error('В PGN нет ходов');
      }
      const startFen = parseStartFenFromPgn(cleaned);
      return {
        headers: chess.getHeaders() as Record<string, string>,
        moves: chess.history({ verbose: true }),
        startFen,
        finalFen: chess.fen(),
        pgn: cleaned,
      };
    } catch (err) {
      lastError = err;
    }
  }
  console.error('PGN parse error:', lastError);
  throw new Error('Не удалось разобрать PGN. Проверьте запись ходов и попробуйте ещё раз.');
}

function parseStartFenFromPgn(pgn: string): string {
  const m = /^\s*\[FEN\s+"([^"]+)"\]/m.exec(pgn);
  if (m) {
    try {
      const c = new Chess(m[1]);
      return c.fen();
    } catch {
      /* ignore */
    }
  }
  return START_FEN;
}

export function validateFenInput(fen: string): string {
  const trimmed = fen.trim();
  try {
    const chess = new Chess(trimmed);
    return chess.fen();
  } catch (err) {
    const message = err instanceof Error ? err.message : '';
    if (/kings/i.test(message)) throw new Error('Некорректный FEN: на доске должно быть по одному королю каждого цвета.');
    throw new Error('Некорректный FEN. Проверьте расстановку фигур и активную сторону.');
  }
}

export function getMoveNumber(fen: string): number {
  return Number(fen.split(' ')[5] ?? 1) || 1;
}

export function turnOfFen(fen: string): Color {
  return fen.split(' ')[1] === 'b' ? 'b' : 'w';
}

/** Convert a UCI principal variation to readable SAN tokens. */
export function pvToSan(fen: string, pv: string[], maxPlies = 10): string[] {
  const tokens: string[] = [];
  let chess: Chess;
  try {
    chess = new Chess(fen);
  } catch {
    return tokens;
  }
  let moveNumber = getMoveNumber(fen);
  let turn = chess.turn();
  for (let i = 0; i < pv.length && i < maxPlies; i++) {
    const parsed = parseUci(pv[i]);
    if (!parsed) break;
    try {
      const move = chess.move(parsed);
      if (turn === 'w') tokens.push(`${moveNumber}. ${move.san}`);
      else if (i === 0) tokens.push(`${moveNumber}... ${move.san}`);
      else tokens.push(move.san);
      if (turn === 'b') moveNumber += 1;
      turn = chess.turn();
    } catch {
      break;
    }
  }
  return tokens;
}

/** Extract captures summary (pieces captured by each side) from a movelist. */
export function capturedPieces(moves: Pick<Move, 'color' | 'captured' | 'promotion'>[]): { w: PieceSymbol[]; b: PieceSymbol[] } {
  const result: { w: PieceSymbol[]; b: PieceSymbol[] } = { w: [], b: [] };
  for (const move of moves) {
    if (move.captured) {
      // A capture by white takes a black piece, so it belongs to white's collection.
      result[move.color].push(move.captured);
    }
  }
  const order: Record<PieceSymbol, number> = { q: 0, r: 1, b: 2, n: 3, p: 4, k: 5 };
  result.w.sort((a, b) => order[a] - order[b]);
  result.b.sort((a, b) => order[a] - order[b]);
  return result;
}
