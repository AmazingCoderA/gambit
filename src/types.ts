import type { Color, Square } from 'chess.js';

export type { Color, Square };

export type ViewName = 'home' | 'bot' | 'offline' | 'online' | 'puzzles' | 'analysis' | 'editor';

export interface EngineLine {
  multipv: number;
  depth: number;
  scoreType: 'cp' | 'mate';
  value: number;
  pv: string[];
  nodes?: number;
  nps?: number;
}

export interface EngineEvaluation {
  lines: EngineLine[];
  bestMove?: string;
  depth: number;
}

export type GameEndReason =
  | 'checkmate'
  | 'stalemate'
  | 'repetition'
  | 'insufficient'
  | 'fifty'
  | 'draw'
  | 'timeout'
  | 'resign'
  | 'agreement'
  | 'disconnect'
  | 'abandoned';

export interface GameResult {
  winner: Color | null;
  reason: GameEndReason;
  score: '1-0' | '0-1' | '1/2-1/2';
  title: string;
  detail: string;
}

export interface BoardArrow {
  from: Square;
  to: Square;
  color?: string;
  width?: number;
}

export interface BoardMark {
  label?: string;
  tone?: 'best' | 'excellent' | 'good' | 'inaccuracy' | 'mistake' | 'blunder' | 'brilliant';
}

export type SiteThemeId =
  | 'emerald'
  | 'midnight'
  | 'sunset'
  | 'royal'
  | 'neon'
  | 'paper'
  | 'snow'
  | 'sepia'
  | 'mint'
  | 'lavender';

export type BoardThemeId =
  | 'emerald'
  | 'graphite'
  | 'walnut'
  | 'neon'
  | 'classic'
  | 'blue'
  | 'purple'
  | 'coral'
  | 'sand'
  | 'midnight'
  | 'ice'
  | 'matcha'
  | 'ocean'
  | 'berry'
  | 'olive'
  | 'amber';

export type SoundPackId = 'classic' | 'wood' | 'synth' | 'cosmic' | 'arcade';

/** How the app uses the server-side Stockfish: accept automatically, ask first, or never. */
export type ServerEngineMode = 'auto' | 'ask' | 'off';

export type PieceSetId =
  | 'staunty'
  | 'cburnett'
  | 'merida'
  | 'alpha'
  | 'chessnut'
  | 'letter'
  | 'maestro'
  | 'california'
  | 'cardinal'
  | 'riohacha'
  | 'fantasy'
  | 'horsey'
  | 'dubrovny';

export interface Settings {
  siteTheme: SiteThemeId;
  boardTheme: BoardThemeId;
  pieceSet: PieceSetId;
  showCoordinates: boolean;
  sound: boolean;
  soundPack: SoundPackId;
  animations: boolean;
  /** Duration of the piece slide animation in milliseconds. */
  animationSpeed: number;
  /** Server-side Stockfish fallback behaviour for bot moves and the coach. */
  serverEngineMode: ServerEngineMode;
}

export interface BotDifficulty {
  id: string;
  name: string;
  tagline: string;
  rating: string;
  skill: number;
  depth: number;
  elo?: number;
  /** Probability (0..1) that the bot plays a random legal move instead of the engine's choice. */
  blunder?: number;
  accent: string;
  emoji?: string;
}

/** A friendly bot opponent from the «Арена ботов» roster. */
export interface BotPersona {
  id: string;
  name: string;
  emoji: string;
  levelId: string;
  rating: string;
  accent: string;
  tagline: string;
  /** Optional strength overrides for super-noob personas. */
  skill?: number;
  depth?: number;
  /** `null` explicitly disables the Elo cap for this persona. */
  elo?: number | null;
  blunder?: number;
}

export interface QueueState {
  searching: boolean;
  count: number;
  timeControl: { initial: number; increment: number };
  joinedAt: number | null;
}

export interface QueueStat {
  initial: number;
  increment: number;
  count: number;
}

export interface TimeControlOption {
  id: string;
  label: string;
  initial: number; // seconds
  increment: number; // seconds
}

// ---------- Online ----------
export type SeatColor = Color | 'spectator';
export type RoomStatus = 'waiting' | 'playing' | 'finished';

export interface OnlinePlayer {
  name: string;
  connected: boolean;
  isHost: boolean;
  color: Color;
  disconnectedAt?: number | null;
}

export interface OnlineMove {
  from: Square;
  to: Square;
  promotion?: string;
  san: string;
  color: Color;
}

export interface OnlineClock {
  w: number;
  b: number;
  ticking: boolean;
  turn: Color;
}

export interface OnlineChatMessage {
  id: string;
  color: SeatColor;
  name: string;
  text: string;
  at: number;
  system?: boolean;
}

export interface OnlineResult {
  winner: Color | null;
  reason: GameEndReason;
  score: '1-0' | '0-1' | '1/2-1/2';
}

export interface OnlineRoom {
  id: string;
  name: string;
  hasPassword: boolean;
  isPublic: boolean;
  status: RoomStatus;
  createdAt: number;
  timeControl: { initial: number; increment: number };
  white: OnlinePlayer | null;
  black: OnlinePlayer | null;
  spectators: number;
  fen: string;
  initialFen: string;
  turn: Color;
  moves: OnlineMove[];
  lastMove: { from: Square; to: Square } | null;
  checkSquare: Square | null;
  clocks: OnlineClock;
  result: OnlineResult | null;
  pgn: string;
  drawOfferBy: Color | null;
  rematchVotes: { w: boolean; b: boolean };
  /** Grace period before an absent opponent is forfeited automatically (100 s). */
  disconnectForfeitMs?: number;
  /** Server timestamp when the automatic forfeit fires (null while both players are online). */
  forfeitAt?: number | null;
  chat: OnlineChatMessage[];
  startedAt: number | null;
  you: { color: SeatColor; name: string };
}

export interface PublicRoom {
  id: string;
  name: string;
  hasPassword: boolean;
  status: 'waiting' | 'playing';
  hostName: string;
  timeControl: { initial: number; increment: number };
  whiteName: string | null;
  blackName: string | null;
  spectators: number;
  createdAt: number;
}

export interface NetworkInfo {
  port: number;
  lanUrls: string[];
  publicUrl: string | null;
  hostname: string;
}

export interface AnalysisImport {
  key: number;
  pgn?: string;
  fen?: string;
  autoRun?: boolean;
}
