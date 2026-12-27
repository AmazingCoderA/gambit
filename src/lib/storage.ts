import { ANIMATION_SPEED_IDS, BOARD_THEME_IDS, PIECE_SET_IDS, SERVER_ENGINE_MODE_IDS, SITE_THEME_IDS, SOUND_PACK_IDS } from './constants';
import type { BoardThemeId, PieceSetId, ServerEngineMode, Settings, SiteThemeId, SoundPackId } from '../types';

const SETTINGS_KEY = 'gambit.settings.v2';
const LEGACY_SETTINGS_KEY = 'gambit.settings.v1';
const HISTORY_KEY = 'gambit.history.v1';
const NAME_KEY = 'gambit.player.name';
const TOKEN_KEY = 'gambit.player.token';
const SESSION_KEY = 'gambit.online.session';

export const DEFAULT_SETTINGS: Settings = {
  siteTheme: 'emerald',
  boardTheme: 'emerald',
  pieceSet: 'staunty',
  showCoordinates: true,
  sound: true,
  soundPack: 'classic',
  animations: true,
  animationSpeed: 220,
  serverEngineMode: 'auto',
};

function safeGet(storage: 'local' | 'session', key: string): string | null {
  try {
    const store = storage === 'local' ? window.localStorage : window.sessionStorage;
    return store.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(storage: 'local' | 'session', key: string, value: string) {
  try {
    const store = storage === 'local' ? window.localStorage : window.sessionStorage;
    store.setItem(key, value);
  } catch {
    /* storage may be unavailable in private mode */
  }
}

function safeRemove(storage: 'local' | 'session', key: string) {
  try {
    const store = storage === 'local' ? window.localStorage : window.sessionStorage;
    store.removeItem(key);
  } catch {
    /* ignore */
  }
}

export function loadSettings(): Settings {
  const raw = safeGet('local', SETTINGS_KEY) ?? safeGet('local', LEGACY_SETTINGS_KEY);
  if (!raw) return DEFAULT_SETTINGS;
  try {
    const parsed = JSON.parse(raw) as Partial<Settings>;
    const pick = <T extends string>(value: unknown, allowed: T[], fallback: T): T =>
      typeof value === 'string' && (allowed as string[]).includes(value) ? (value as T) : fallback;
    return {
      siteTheme: pick<SiteThemeId>(parsed.siteTheme, SITE_THEME_IDS, DEFAULT_SETTINGS.siteTheme),
      boardTheme: pick<BoardThemeId>(parsed.boardTheme, BOARD_THEME_IDS, DEFAULT_SETTINGS.boardTheme),
      pieceSet: pick<PieceSetId>(parsed.pieceSet, PIECE_SET_IDS, DEFAULT_SETTINGS.pieceSet),
      showCoordinates: parsed.showCoordinates ?? true,
      sound: parsed.sound ?? true,
      soundPack: pick<SoundPackId>(parsed.soundPack, SOUND_PACK_IDS, DEFAULT_SETTINGS.soundPack),
      animations: parsed.animations ?? true,
      animationSpeed: (ANIMATION_SPEED_IDS as number[]).includes(Number(parsed.animationSpeed)) ? Number(parsed.animationSpeed) : DEFAULT_SETTINGS.animationSpeed,
      serverEngineMode: pick<ServerEngineMode>(parsed.serverEngineMode, SERVER_ENGINE_MODE_IDS, DEFAULT_SETTINGS.serverEngineMode),
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(settings: Settings) {
  safeSet('local', SETTINGS_KEY, JSON.stringify(settings));
}

export function loadPlayerName(): string {
  return safeGet('local', NAME_KEY) || '';
}

export function savePlayerName(name: string) {
  safeSet('local', NAME_KEY, name.trim().slice(0, 24));
}

export function randomId(length = 16): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let out = '';
  try {
    const bytes = new Uint8Array(length);
    window.crypto.getRandomValues(bytes);
    for (let i = 0; i < length; i++) out += alphabet[bytes[i] % alphabet.length];
    return out;
  } catch {
    for (let i = 0; i < length; i++) out += alphabet[Math.floor(Math.random() * alphabet.length)];
    return out;
  }
}

/** Stable anonymous identity for this browser tab (used for reconnects). */
export function getPlayerToken(): string {
  let token = safeGet('session', TOKEN_KEY);
  if (!token) {
    token = randomId(24);
    safeSet('session', TOKEN_KEY, token);
  }
  return token;
}

export interface SavedGame {
  id: string;
  date: number;
  mode: 'bot' | 'online' | 'offline' | 'analysis';
  opponent: string;
  difficulty?: string;
  userColor?: 'w' | 'b' | 'spectator';
  result: 'win' | 'loss' | 'draw';
  resultLabel: string;
  detail: string;
  moves: number;
  pgn: string;
  accuracy?: { w: number; b: number };
}

export function loadHistory(): SavedGame[] {
  const raw = safeGet('local', HISTORY_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SavedGame[]).slice(0, 20) : [];
  } catch {
    return [];
  }
}

export function saveGameToHistory(game: SavedGame) {
  const history = loadHistory().filter((g) => g.id !== game.id);
  history.unshift(game);
  safeSet('local', HISTORY_KEY, JSON.stringify(history.slice(0, 20)));
}

export function removeGameFromHistory(id: string) {
  const history = loadHistory().filter((g) => g.id !== id);
  safeSet('local', HISTORY_KEY, JSON.stringify(history));
}

export function clearHistory() {
  safeRemove('local', HISTORY_KEY);
}

export interface OnlineSession {
  roomId: string;
  name: string;
}

export function loadOnlineSession(): OnlineSession | null {
  const raw = safeGet('session', SESSION_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<OnlineSession>;
    if (typeof parsed.roomId === 'string' && typeof parsed.name === 'string') {
      return { roomId: parsed.roomId, name: parsed.name };
    }
  } catch {
    /* ignore */
  }
  return null;
}

export function saveOnlineSession(session: OnlineSession) {
  safeSet('session', SESSION_KEY, JSON.stringify(session));
}

export function clearOnlineSession() {
  safeRemove('session', SESSION_KEY);
}
