import { randomBytes, randomInt, scryptSync, timingSafeEqual } from 'node:crypto';
import { Chess } from 'chess.js';

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
// A disconnected player gets 100 seconds to come back; only then the game is forfeited automatically.
export const DISCONNECT_FORFEIT_MS = 100_000;
export const WAITING_DISCONNECT_TTL_MS = 10 * 60 * 1000;
export const WAITING_TTL_MS = 6 * 60 * 60 * 1000;
export const FINISHED_TTL_MS = 60 * 60 * 1000;
export const QUEUE_TTL_MS = 15 * 60 * 1000;

export class UserError extends Error {}

const clampInt = (value, min, max, fallback) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
};

export function cleanText(value, maxLength) {
  if (typeof value !== 'string') return '';
  // Strip control characters and collapse whitespace.
  return value
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

function cleanName(value, fallback = '') {
  const name = cleanText(value, 24);
  if (name.length < 2) {
    if (fallback) return fallback;
    throw new UserError('Укажите имя: от 2 до 24 символов');
  }
  return name;
}

function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 32);
  return { salt: salt.toString('hex'), hash: hash.toString('hex') };
}

function verifyPassword(password, stored) {
  if (!stored) return true;
  if (typeof password !== 'string' || password.length === 0) return false;
  try {
    const expected = Buffer.from(stored.hash, 'hex');
    const actual = scryptSync(password, Buffer.from(stored.salt, 'hex'), expected.length);
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

function sanitizePgnValue(value) {
  return String(value ?? '').replace(/["\r\n]/g, "'").slice(0, 60);
}

export function detectChessEnd(chess) {
  const turn = chess.turn();
  if (chess.isCheckmate()) {
    const winner = turn === 'w' ? 'b' : 'w';
    return { winner, reason: 'checkmate', score: winner === 'w' ? '1-0' : '0-1' };
  }
  if (chess.isStalemate()) return { winner: null, reason: 'stalemate', score: '1/2-1/2' };
  if (chess.isInsufficientMaterial()) return { winner: null, reason: 'insufficient', score: '1/2-1/2' };
  if (chess.isThreefoldRepetition()) return { winner: null, reason: 'repetition', score: '1/2-1/2' };
  if (chess.isDrawByFiftyMoves()) return { winner: null, reason: 'fifty', score: '1/2-1/2' };
  if (chess.isDraw()) return { winner: null, reason: 'draw', score: '1/2-1/2' };
  return null;
}

function kingSquare(chess, color) {
  for (const row of chess.board()) {
    for (const cell of row) {
      if (cell && cell.type === 'k' && cell.color === color) return cell.square;
    }
  }
  return null;
}

function resultText(result) {
  if (!result) return 'Партия завершена.';
  const who = result.winner === 'w' ? 'Победа белых' : result.winner === 'b' ? 'Победа чёрных' : 'Ничья';
  const why = {
    checkmate: 'мат',
    stalemate: 'пат',
    repetition: 'троекратное повторение',
    insufficient: 'недостаточно материала',
    fifty: 'правило 50 ходов',
    draw: 'ничья',
    timeout: 'время вышло',
    resign: 'сдача',
    agreement: 'по соглашению сторон',
    disconnect: 'соперник отключился',
    abandoned: 'партия прервана',
  }[result.reason] ?? result.reason;
  return `${who} (${why}).`;
}

export class RoomManager {
  constructor(io, { now = () => Date.now() } = {}) {
    this.io = io;
    this.now = now;
    this.rooms = new Map();
    // Quick-pairing queue: [{ socketId, token, name, timeControl, joinedAt }]
    this.queue = [];
  }

  // ---------------------------------------------------------------- helpers

  generateRoomId() {
    for (let attempt = 0; attempt < 100; attempt++) {
      let id = '';
      const bytes = randomBytes(6);
      for (let i = 0; i < 6; i++) id += ROOM_CODE_ALPHABET[bytes[i] % ROOM_CODE_ALPHABET.length];
      if (!this.rooms.has(id)) return id;
    }
    throw new Error('Не удалось создать комнату');
  }

  getRoom(roomId) {
    return this.rooms.get(String(roomId ?? '').trim().toUpperCase()) ?? null;
  }

  findSeatBySocket(room, socket) {
    for (const color of ['w', 'b']) {
      const p = room.players[color];
      if (!p) continue;
      if (p.socketId === socket.id) return color;
      // Fallback for the brief window during reconnect/takeover before socket.data is refreshed.
      if (socket.data?.roomId === room.id && socket.data?.token && p.token === socket.data.token) return color;
    }
    return null;
  }

  findSeatByToken(room, token) {
    if (!token) return null;
    for (const color of ['w', 'b']) {
      if (room.players[color]?.token === token) return color;
    }
    return null;
  }

  totalPlayers(room) {
    return (room.players.w ? 1 : 0) + (room.players.b ? 1 : 0);
  }

  effectiveClocks(room, now) {
    const tc = room.timeControl;
    if (!tc.initial) return { w: 0, b: 0, ticking: false, turn: room.chess.turn() };
    const turn = room.chess.turn();
    const elapsed = room.clocks.ticking && room.clocks.lastTickAt ? Math.max(0, now - room.clocks.lastTickAt) : 0;
    return {
      w: Math.max(0, room.clocks.w - (turn === 'w' ? elapsed : 0)),
      b: Math.max(0, room.clocks.b - (turn === 'b' ? elapsed : 0)),
      ticking: room.clocks.ticking,
      turn,
    };
  }

  freezeClocks(room, now) {
    if (!room.timeControl.initial || !room.clocks.ticking) return;
    const elapsed = room.clocks.lastTickAt ? Math.max(0, now - room.clocks.lastTickAt) : 0;
    const turn = room.chess.turn();
    room.clocks[turn] = Math.max(0, room.clocks[turn] - elapsed);
    room.clocks.ticking = false;
    room.clocks.lastTickAt = null;
  }

  resetClocks(room, now) {
    const initialMs = room.timeControl.initial * 1000;
    room.clocks = { w: initialMs, b: initialMs, ticking: initialMs > 0, lastTickAt: initialMs > 0 ? now : null };
  }

  exportPgn(room) {
    const chess = room.chess;
    const date = new Date(room.startedAt ?? room.createdAt);
    const pad = (n) => String(n).padStart(2, '0');
    try {
      chess.setHeader('Event', 'ГАМБИТ Online');
      chess.setHeader('Site', 'ГАМБИТ — шахматная арена');
      chess.setHeader('Date', `${date.getFullYear()}.${pad(date.getMonth() + 1)}.${pad(date.getDate())}`);
      chess.setHeader('White', sanitizePgnValue(room.players.w?.name ?? 'Белые'));
      chess.setHeader('Black', sanitizePgnValue(room.players.b?.name ?? 'Чёрные'));
      chess.setHeader('Result', room.result?.score ?? '*');
      return chess.pgn({ maxWidth: 86 });
    } catch {
      return chess.pgn();
    }
  }

  buildState(room, seat, displayName) {
    const now = this.now();
    const chess = room.chess;
    const moves = chess.history({ verbose: true }).map((m) => ({
      from: m.from,
      to: m.to,
      promotion: m.promotion,
      san: m.san,
      color: m.color,
    }));
    const last = moves[moves.length - 1];
    const playerInfo = (p) =>
      p
        ? {
            name: p.name,
            connected: Boolean(p.connected),
            isHost: Boolean(p.isHost),
            color: p.color,
            disconnectedAt: p.connected ? null : (p.disconnectedAt ?? null),
          }
        : null;
    // When the automatic forfeit for an absent opponent fires
    // (null while both players are online or once the game is no longer in progress).
    let forfeitAt = null;
    if (room.status === 'playing') {
      for (const color of ['w', 'b']) {
        const p = room.players[color];
        if (p && !p.connected && p.disconnectedAt) {
          const deadline = p.disconnectedAt + DISCONNECT_FORFEIT_MS;
          if (forfeitAt === null || deadline < forfeitAt) forfeitAt = deadline;
        }
      }
    }

    return {
      id: room.id,
      name: room.name,
      hasPassword: Boolean(room.password),
      isPublic: room.isPublic,
      status: room.status,
      createdAt: room.createdAt,
      timeControl: room.timeControl,
      white: playerInfo(room.players.w),
      black: playerInfo(room.players.b),
      spectators: room.spectators.size,
      fen: chess.fen(),
      initialFen: room.initialFen,
      turn: chess.turn(),
      moves,
      lastMove: last ? { from: last.from, to: last.to } : null,
      checkSquare: chess.inCheck() ? kingSquare(chess, chess.turn()) : null,
      clocks: this.effectiveClocks(room, now),
      result: room.result,
      pgn: this.exportPgn(room),
      drawOfferBy: room.drawOfferBy,
      rematchVotes: { ...room.rematchVotes },
      disconnectForfeitMs: DISCONNECT_FORFEIT_MS,
      forfeitAt,
      chat: room.chat.slice(-80),
      startedAt: room.startedAt,
      you: { color: seat ?? 'spectator', name: displayName ?? '' },
    };
  }

  emitRoom(room) {
    if (!this.rooms.has(room.id)) return;
    for (const color of ['w', 'b']) {
      const player = room.players[color];
      if (player?.socketId) {
        this.io.to(player.socketId).emit('room:state', this.buildState(room, color, player.name));
      }
    }
    for (const spectator of room.spectators.values()) {
      if (!spectator.socketId) continue;
      this.io.to(spectator.socketId).emit('room:state', this.buildState(room, 'spectator', spectator.name));
    }
  }

  publicRooms() {
    const now = this.now();
    const list = [];
    for (const room of this.rooms.values()) {
      if (!room.isPublic || room.status === 'finished') continue;
      if (room.status === 'waiting' && now - room.createdAt > WAITING_TTL_MS) continue;
      const host = room.players.w ?? room.players.b;
      // A waiting host who lost connection briefly (e.g., page refresh) is not shown in the lobby
      // until they come back and reclaim their seat.
      if (room.status === 'waiting' && host && !host.connected) continue;
      list.push({
        id: room.id,
        name: room.name,
        hasPassword: Boolean(room.password),
        status: room.status,
        hostName: host?.name ?? 'Игрок',
        timeControl: room.timeControl,
        whiteName: room.players.w?.name ?? null,
        blackName: room.players.b?.name ?? null,
        spectators: room.spectators.size,
        createdAt: room.createdAt,
      });
    }
    // Waiting tables first (newest first), then games in progress.
    list.sort((a, b) => {
      if (a.status !== b.status) return a.status === 'waiting' ? -1 : 1;
      return b.createdAt - a.createdAt;
    });
    return list;
  }

  broadcastLobby() {
    this.io.emit('lobby:rooms', this.publicRooms());
  }

  addSystemChat(room, text) {
    room.chat.push({
      id: randomBytes(6).toString('hex'),
      color: 'spectator',
      name: 'Система',
      text,
      at: this.now(),
      system: true,
    });
    if (room.chat.length > 120) room.chat.splice(0, room.chat.length - 120);
  }

  // ---------------------------------------------------------------- lifecycle

  startGame(room, now) {
    room.chess = new Chess();
    room.status = 'playing';
    room.startedAt = now;
    room.result = null;
    room.drawOfferBy = null;
    room.rematchVotes = { w: false, b: false };
    room.chat = [];
    this.resetClocks(room, now);
    const white = room.players.w?.name ?? 'Белые';
    const black = room.players.b?.name ?? 'Чёрные';
    this.addSystemChat(room, `Партия началась: ${white} (белые) против ${black} (чёрных). Удачи!`);
  }

  finishRoom(room, result, now) {
    if (room.status === 'finished') return;
    this.freezeClocks(room, now);
    room.status = 'finished';
    room.finishedAt = now;
    room.result = result;
    room.drawOfferBy = null;
    room.rematchVotes = { w: false, b: false };
    this.addSystemChat(room, resultText(result));
  }

  resetForRematch(room, now) {
    // Swap colors; host status travels with the player.
    const oldW = room.players.w;
    const oldB = room.players.b;
    room.players.w = oldB ? { ...oldB, color: 'w' } : null;
    room.players.b = oldW ? { ...oldW, color: 'b' } : null;
    this.startGame(room, now);
    this.addSystemChat(room, 'Реванш! Игроки поменялись цветами.');
    for (const color of ['w', 'b']) {
      const p = room.players[color];
      if (p?.socketId) {
        const s = this.io.sockets.sockets.get(p.socketId);
        if (s) s.data.roomId = room.id;
      }
    }
  }

  deleteRoom(room) {
    this.rooms.delete(room.id);
    for (const color of ['w', 'b']) {
      const p = room.players[color];
      const s = p?.socketId ? this.io.sockets.sockets.get(p.socketId) : null;
      if (s && s.data.roomId === room.id) s.data.roomId = null;
    }
    for (const spectator of room.spectators.values()) {
      const s = spectator.socketId ? this.io.sockets.sockets.get(spectator.socketId) : null;
      if (s) {
        if (s.data.roomId === room.id) s.data.roomId = null;
        s.emit('room:closed');
      }
    }
    this.broadcastLobby();
  }

  leaveRoom(socket, { onlyIfDifferentThan = null } = {}) {
    const roomId = socket.data?.roomId;
    if (!roomId) return null;
    if (onlyIfDifferentThan && roomId === onlyIfDifferentThan) return null;
    const room = this.getRoom(roomId);
    socket.data.roomId = null;
    if (!room) return null;

    const now = this.now();
    const seat = this.findSeatBySocket(room, socket);

    // Spectator leaves quietly.
    if (!seat) {
      for (const [key, spectator] of room.spectators) {
        if (spectator.socketId === socket.id) room.spectators.delete(key);
      }
      this.emitRoom(room);
      this.broadcastLobby();
      return room;
    }

    const player = room.players[seat];
    if (room.status === 'playing') {
      // Abandoning an ongoing game counts as a resignation.
      player.socketId = null;
      player.connected = false;
      const winner = seat === 'w' ? 'b' : 'w';
      if (room.players[winner]) {
        this.finishRoom(room, { winner, reason: 'resign', score: winner === 'w' ? '1-0' : '0-1' }, now);
        this.addSystemChat(room, `${player.name} покинул партию.`);
      } else {
        delete this.rooms.get(room.id);
      }
      this.emitRoom(room);
      this.broadcastLobby();
      return room;
    }

    if (room.status === 'waiting') {
      if (player.isHost) {
        // The host closed the table while waiting for an opponent.
        room.players[seat] = null;
      } else {
        room.players[seat] = null;
      }
      if (!room.players.w && !room.players.b) {
        this.deleteRoom(room);
      } else {
        this.emitRoom(room);
      }
      this.broadcastLobby();
      return room;
    }

    // Finished room: free the seat, keep the result for the remaining player / spectators.
    room.players[seat] = null;
    room.rematchVotes = { w: false, b: false };
    if (!room.players.w && !room.players.b && room.spectators.size === 0) {
      this.deleteRoom(room);
    } else {
      this.emitRoom(room);
    }
    this.broadcastLobby();
    return room;
  }

  // ---------------------------------------------------------------- quick pairing queue

  queueStats() {
    const buckets = new Map();
    for (const entry of this.queue) {
      const key = `${entry.timeControl.initial}+${entry.timeControl.increment}`;
      const bucket = buckets.get(key) ?? { initial: entry.timeControl.initial, increment: entry.timeControl.increment, count: 0 };
      bucket.count += 1;
      buckets.set(key, bucket);
    }
    return [...buckets.values()];
  }

  queueStateFor(entry) {
    const players = this.queue.filter(
      (e) => e.timeControl.initial === entry.timeControl.initial && e.timeControl.increment === entry.timeControl.increment,
    );
    return {
      searching: true,
      count: players.length,
      timeControl: { ...entry.timeControl },
      joinedAt: entry.joinedAt,
    };
  }

  /** Push personal queue state to everyone waiting plus anonymous bucket stats to all clients. */
  broadcastQueue(extra = []) {
    const now = this.now();
    for (const entry of this.queue) {
      const state = this.queueStateFor(entry);
      state.waitedMs = Math.max(0, now - entry.joinedAt);
      this.io.to(entry.socketId).emit('queue:state', state);
    }
    for (const { socketId, state } of extra) {
      this.io.to(socketId).emit('queue:state', state);
    }
    this.io.emit('queue:stats', this.queueStats());
  }

  removeFromQueue(socketId, { silent = false } = {}) {
    const index = this.queue.findIndex((entry) => entry.socketId === socketId);
    if (index < 0) return false;
    this.queue.splice(index, 1);
    const socket = this.io.sockets.sockets.get(socketId);
    if (socket) socket.data.inQueue = false;
    if (!silent) {
      this.broadcastQueue([
        {
          socketId,
          state: { searching: false, count: 0, timeControl: { initial: 0, increment: 0 }, joinedAt: null, waitedMs: 0 },
        },
      ]);
    }
    return true;
  }

  queueJoin(socket, payload = {}) {
    const now = this.now();
    const name = cleanName(payload.name, 'Игрок');
    const token = cleanText(payload.token, 64);
    if (token.length < 8) throw new UserError('Некорректный идентификатор игрока');

    const initial = clampInt(payload.timeControl?.initial, 30, 3 * 60 * 60, 180);
    const increment = clampInt(payload.timeControl?.increment, 0, 60, 0);
    const timeControl = { initial, increment };

    // A player can wait for one game at a time and cannot be seated at a table while searching.
    if (socket.data?.roomId) this.leaveRoom(socket);
    this.removeFromQueue(socket.id, { silent: true });

    const opponentIndex = this.queue.findIndex(
      (entry) =>
        entry.socketId !== socket.id &&
        entry.timeControl.initial === initial &&
        entry.timeControl.increment === increment &&
        this.io.sockets.sockets.has(entry.socketId),
    );

    if (opponentIndex >= 0) {
      const [opponent] = this.queue.splice(opponentIndex, 1);
      const room = this.createMatchedRoom(opponent, { socketId: socket.id, token, name, timeControl, joinedAt: now }, now);
      socket.data.inQueue = false;
      const opponentSocket = this.io.sockets.sockets.get(opponent.socketId);
      if (opponentSocket) opponentSocket.data.inQueue = false;
      for (const entry of [opponent, { socketId: socket.id }]) {
        this.io.to(entry.socketId).emit('queue:matched', { roomId: room.id, timeControl });
        this.io.to(entry.socketId).emit('queue:state', {
          searching: false,
          count: 0,
          timeControl,
          joinedAt: null,
          waitedMs: 0,
        });
      }
      this.emitRoom(room);
      this.broadcastLobby();
      this.broadcastQueue();
      return { roomId: room.id, matched: true };
    }

    this.queue.push({ socketId: socket.id, token, name, timeControl, joinedAt: now });
    socket.data.inQueue = true;
    this.broadcastQueue();
    return {};
  }

  queueLeave(socket) {
    this.removeFromQueue(socket.id);
    return {};
  }

  createMatchedRoom(entryA, entryB, now) {
    const initial = entryA.timeControl.initial;
    const increment = entryA.timeControl.increment;
    const firstIsWhite = randomInt(2) === 0;
    const colorA = firstIsWhite ? 'w' : 'b';
    const colorB = firstIsWhite ? 'b' : 'w';
    const makePlayer = (entry, color, isHost) => ({
      token: entry.token,
      name: entry.name,
      socketId: entry.socketId,
      connected: true,
      isHost,
      disconnectedAt: null,
      color,
    });
    const room = {
      id: this.generateRoomId(),
      name: `Быстрая партия · ${Math.round(initial / 60)}+${increment}`,
      password: null,
      isPublic: true,
      status: 'waiting',
      createdAt: now,
      updatedAt: now,
      finishedAt: null,
      startedAt: null,
      timeControl: { initial, increment },
      chess: new Chess(),
      initialFen: START_FEN,
      players: { w: null, b: null },
      spectators: new Map(),
      chat: [],
      clocks: { w: 0, b: 0, ticking: false, lastTickAt: null },
      result: null,
      drawOfferBy: null,
      rematchVotes: { w: false, b: false },
    };
    room.players[colorA] = makePlayer(entryA, colorA, true);
    room.players[colorB] = makePlayer(entryB, colorB, false);
    this.rooms.set(room.id, room);
    for (const color of ['w', 'b']) {
      const player = room.players[color];
      const s = player?.socketId ? this.io.sockets.sockets.get(player.socketId) : null;
      if (s) {
        s.data.roomId = room.id;
        s.data.token = player.token;
      }
    }
    this.startGame(room, now);
    this.addSystemChat(room, 'Соперник найден! Партия началась автоматически.');
    return room;
  }

  // ---------------------------------------------------------------- socket handlers

  createRoom(socket, payload = {}) {
    this.leaveRoom(socket);
    // Sitting down at a new table cancels any quick-pairing search.
    this.removeFromQueue(socket.id);
    const now = this.now();
    const name = cleanName(payload.name, 'Игрок');
    let roomName = cleanText(payload.roomName, 40);
    if (!roomName) roomName = `Стол ${name}`;
    const token = cleanText(payload.token, 64);
    if (token.length < 8) throw new UserError('Некорректный идентификатор игрока');

    let password = null;
    if (typeof payload.password === 'string' && payload.password.length > 0) {
      if (payload.password.length < 4) throw new UserError('Пароль должен содержать минимум 4 символа');
      if (payload.password.length > 64) throw new UserError('Пароль слишком длинный (максимум 64 символа)');
      password = hashPassword(payload.password);
    }

    const initial = clampInt(payload.timeControl?.initial, 0, 3 * 60 * 60, 300);
    const increment = initial === 0 ? 0 : clampInt(payload.timeControl?.increment, 0, 60, 0);
    const requestedColor = payload.color === 'w' || payload.color === 'b' ? payload.color : randomInt(2) === 0 ? 'w' : 'b';

    const room = {
      id: this.generateRoomId(),
      name: roomName,
      password,
      isPublic: payload.isPublic !== false,
      status: 'waiting',
      createdAt: now,
      updatedAt: now,
      finishedAt: null,
      startedAt: null,
      timeControl: { initial, increment },
      chess: new Chess(),
      initialFen: START_FEN,
      players: { w: null, b: null },
      spectators: new Map(),
      chat: [],
      clocks: { w: 0, b: 0, ticking: false, lastTickAt: null },
      result: null,
      drawOfferBy: null,
      rematchVotes: { w: false, b: false },
    };
    this.resetClocks(room, now);
    room.clocks.ticking = false;
    room.clocks.lastTickAt = null;

    room.players[requestedColor] = {
      token,
      name,
      socketId: socket.id,
      connected: true,
      isHost: true,
      disconnectedAt: null,
      color: requestedColor,
    };

    this.rooms.set(room.id, room);
    socket.data.roomId = room.id;
    socket.data.token = token;
    this.addSystemChat(room, `${name} открыл стол. Ожидаем соперника…`);
    this.emitRoom(room);
    this.broadcastLobby();
    return room;
  }

  joinRoom(socket, payload = {}, { rejoin = false } = {}) {
    const roomId = String(payload.roomId ?? '').trim().toUpperCase();
    const room = this.rooms.get(roomId);
    if (!room) {
      if (socket.data?.roomId) socket.data.roomId = null;
      throw new UserError(rejoin ? 'Стол уже закрыт' : 'Стол не найден. Проверьте код комнаты.');
    }

    const token = cleanText(payload.token, 64);
    if (token.length < 8) throw new UserError('Некорректный идентификатор игрока');

    // Leaving a different room before taking a seat elsewhere (only after the target room was found).
    if (socket.data?.roomId && socket.data.roomId !== room.id) {
      this.leaveRoom(socket);
    }

    // Reconnect to an existing seat by token (works for players even without a password).
    const existingSeat = this.findSeatByToken(room, token);
    if (existingSeat) {
      const current = room.players[existingSeat];
      // If this token is already connected from another socket, take over the seat (e.g., after a refresh).
      if (current.socketId && current.socketId !== socket.id) {
        const oldSocket = this.io.sockets.sockets.get(current.socketId);
        if (oldSocket) oldSocket.data.roomId = null;
      }
      current.socketId = socket.id;
      current.connected = true;
      current.disconnectedAt = null;
      socket.data.roomId = room.id;
      socket.data.token = token;
      this.emitRoom(room);
      this.broadcastLobby();
      return room;
    }

    // Password check.
    if (room.password) {
      if (typeof payload.password !== 'string' || payload.password.length === 0) {
        throw new UserError('Стол защищён паролем. Введите пароль.');
      }
      if (!verifyPassword(payload.password, room.password)) {
        throw new UserError('Неверный пароль. Попробуйте ещё раз.');
      }
    }

    if (rejoin) {
      // A saved session that isn't tied to a seat anymore (e.g., spectator after refresh).
      throw new UserError('Сессия больше не активна');
    }

    const name = cleanName(payload.name, 'Гость');
    const now = this.now();

    // Finished rooms and full tables accept spectators.
    const openSeat = room.status !== 'finished' ? (room.players.w ? (room.players.b ? null : 'b') : 'w') : null;

    if (!openSeat) {
      // Spectator.
      const spectator = { name, token, socketId: socket.id };
      // Remove an older spectator entry with the same token (reconnect with a new socket).
      for (const [key, existing] of room.spectators) {
        if (existing.token === token) room.spectators.delete(key);
      }
      room.spectators.set(socket.id, spectator);
      socket.data.roomId = room.id;
      socket.data.token = token;
      this.addSystemChat(room, `${name} присоединился как наблюдатель.`);
      this.emitRoom(room);
      this.broadcastLobby();
      return room;
    }

    room.players[openSeat] = {
      token,
      name,
      socketId: socket.id,
      connected: true,
      isHost: false,
      disconnectedAt: null,
      color: openSeat,
    };
    socket.data.roomId = room.id;
    socket.data.token = token;

    if (room.players.w && room.players.b) {
      this.startGame(room, now);
    } else {
      this.addSystemChat(room, `${name} присоединился к столу.`);
    }
    this.emitRoom(room);
    this.broadcastLobby();
    return room;
  }

  roomAndSeat(socket) {
    const room = this.getRoom(socket.data?.roomId);
    if (!room) throw new UserError('Вы не находитесь за столом');
    const seat = this.findSeatBySocket(room, socket);
    return { room, seat };
  }

  move(socket, payload = {}) {
    const { room, seat } = this.roomAndSeat(socket);
    if (!seat) throw new UserError('Наблюдатели не могут ходить');
    if (room.status === 'waiting') throw new UserError('Соперник ещё не присоединился');
    if (room.status === 'finished') throw new UserError('Партия уже завершена');
    if (room.chess.turn() !== seat) throw new UserError('Сейчас не ваш ход');

    const now = this.now();
    let remaining = null;
    if (room.timeControl.initial > 0 && room.clocks.ticking) {
      const elapsed = Math.max(0, now - room.clocks.lastTickAt);
      remaining = room.clocks[seat] - elapsed;
      if (remaining <= 0) {
        // Flag falls before the move is made.
        room.clocks[seat] = 0;
        room.clocks.ticking = false;
        room.clocks.lastTickAt = null;
        const winner = seat === 'w' ? 'b' : 'w';
        this.finishRoom(room, { winner, reason: 'timeout', score: winner === 'w' ? '1-0' : '0-1' }, now);
        this.addSystemChat(room, `Время ${room.players[seat]?.name ?? 'игрока'} истекло.`);
        this.emitRoom(room);
        this.broadcastLobby();
        throw new UserError('Время вышло');
      }
    }

    const from = String(payload.from ?? '');
    const to = String(payload.to ?? '');
    const promotion = ['q', 'r', 'b', 'n'].includes(payload.promotion) ? payload.promotion : undefined;
    let move;
    try {
      move = room.chess.move({ from, to, promotion });
    } catch {
      throw new UserError('Невозможный ход');
    }

    // Add increment and switch the running clock.
    if (room.timeControl.initial > 0 && remaining !== null) {
      room.clocks[seat] = remaining + room.timeControl.increment * 1000;
      room.clocks.lastTickAt = now;
      room.clocks.ticking = true;
    }

    room.drawOfferBy = null;
    room.updatedAt = now;

    const end = detectChessEnd(room.chess);
    if (end) {
      this.finishRoom(room, end, now);
      this.emitRoom(room);
      this.broadcastLobby();
    } else {
      this.emitRoom(room);
    }
    return { room, move };
  }

  drawOffer(socket) {
    const { room, seat } = this.roomAndSeat(socket);
    if (!seat) throw new UserError('Наблюдатели не могут предлагать ничью');
    if (room.status !== 'playing') throw new UserError('Партия не идёт');
    // The opponent is offline: nobody can decline, so the draw is accepted automatically.
    // This lets the remaining player finish as a draw instead of waiting for the 100-second forfeit.
    const opponentColor = seat === 'w' ? 'b' : 'w';
    const opponent = room.players[opponentColor];
    if (opponent && !opponent.connected) {
      this.finishRoom(room, { winner: null, reason: 'agreement', score: '1/2-1/2' }, this.now());
      this.addSystemChat(room, `${opponent.name} не вернулся — ничья зафиксирована автоматически.`);
      this.emitRoom(room);
      this.broadcastLobby();
      return room;
    }
    if (room.drawOfferBy === seat) return room;
    if (room.drawOfferBy) {
      // Opponent already offered — treat this as acceptance.
      return this.acceptDraw(socket);
    }
    room.drawOfferBy = seat;
    this.addSystemChat(room, `${room.players[seat]?.name} предлагает ничью.`);
    this.emitRoom(room);
    return room;
  }

  acceptDraw(socket) {
    const { room, seat } = this.roomAndSeat(socket);
    if (!seat) throw new UserError('Наблюдатели не могут принять ничью');
    if (room.status !== 'playing') throw new UserError('Партия не идёт');
    if (!room.drawOfferBy || room.drawOfferBy === seat) throw new UserError('Нет предложения ничьей от соперника');
    this.finishRoom(room, { winner: null, reason: 'agreement', score: '1/2-1/2' }, this.now());
    this.emitRoom(room);
    this.broadcastLobby();
    return room;
  }

  declineDraw(socket) {
    const { room, seat } = this.roomAndSeat(socket);
    if (!seat) throw new UserError('Наблюдатели не могут отклонить ничью');
    if (room.status !== 'playing') throw new UserError('Партия не идёт');
    if (!room.drawOfferBy || room.drawOfferBy === seat) throw new UserError('Нет предложения ничьей от соперника');
    room.drawOfferBy = null;
    this.addSystemChat(room, `${room.players[seat]?.name} отклонил предложение ничьей.`);
    this.emitRoom(room);
    return room;
  }

  resign(socket) {
    const { room, seat } = this.roomAndSeat(socket);
    if (!seat) throw new UserError('Наблюдатели не могут сдаться');
    if (room.status !== 'playing') throw new UserError('Партия не идёт');
    const winner = seat === 'w' ? 'b' : 'w';
    this.finishRoom(room, { winner, reason: 'resign', score: winner === 'w' ? '1-0' : '0-1' }, this.now());
    this.addSystemChat(room, `${room.players[seat]?.name} сдался.`);
    this.emitRoom(room);
    this.broadcastLobby();
    return room;
  }

  claimDisconnect(socket) {
    const { room, seat } = this.roomAndSeat(socket);
    if (!seat) throw new UserError('Наблюдатели не могут присудить победу');
    if (room.status !== 'playing') throw new UserError('Партия не идёт');
    const opponent = seat === 'w' ? 'b' : 'w';
    const other = room.players[opponent];
    if (!other || other.connected) throw new UserError('Соперник на связи');
    this.finishRoom(room, { winner: seat, reason: 'disconnect', score: seat === 'w' ? '1-0' : '0-1' }, this.now());
    this.addSystemChat(room, `${other.name} не вернулся. Победа присуждена ${room.players[seat]?.name}.`);
    this.emitRoom(room);
    this.broadcastLobby();
    return room;
  }

  rematch(socket) {
    const { room, seat } = this.roomAndSeat(socket);
    if (!seat) throw new UserError('Наблюдатели не могут запросить реванш');
    if (room.status !== 'finished') throw new UserError('Реванш доступен после окончания партии');
    if (!room.players.w || !room.players.b) throw new UserError('Соперник уже покинул стол');
    if (room.rematchVotes[seat]) return room;
    const now = this.now();
    room.rematchVotes[seat] = true;
    const other = seat === 'w' ? 'b' : 'w';
    const otherPlayer = room.players[other];
    if (room.rematchVotes[other] && otherPlayer?.connected) {
      this.resetForRematch(room, now);
      this.broadcastLobby();
      this.emitRoom(room);
    } else {
      this.addSystemChat(room, `${room.players[seat]?.name} хочет реванш.`);
      this.emitRoom(room);
    }
    return room;
  }

  chat(socket, payload = {}) {
    const room = this.getRoom(socket.data?.roomId);
    if (!room) throw new UserError('Вы не находитесь за столом');
    const text = cleanText(payload.text, 300);
    if (!text) throw new UserError('Сообщение пустое');
    const now = this.now();
    if (socket.data.lastChatAt && now - socket.data.lastChatAt < 350) {
      throw new UserError('Слишком часто. Подождите секунду.');
    }
    socket.data.lastChatAt = now;
    const seat = this.findSeatBySocket(room, socket);
    let name = 'Наблюдатель';
    if (seat) name = room.players[seat]?.name ?? name;
    else {
      const spec = room.spectators.get(socket.id);
      if (spec) name = spec.name;
    }
    room.chat.push({
      id: randomBytes(6).toString('hex'),
      color: seat ?? 'spectator',
      name,
      text,
      at: now,
    });
    if (room.chat.length > 120) room.chat.splice(0, room.chat.length - 120);
    this.emitRoom(room);
    return room;
  }

  handleDisconnect(socket) {
    this.removeFromQueue(socket.id);
    const room = this.getRoom(socket.data?.roomId);
    if (!room) return;
    const now = this.now();
    let changed = false;
    for (const color of ['w', 'b']) {
      const player = room.players[color];
      if (player && player.socketId === socket.id) {
        player.socketId = null;
        player.connected = false;
        player.disconnectedAt = now;
        changed = true;
        if (room.status === 'playing') {
          this.addSystemChat(room, `${player.name} потерял соединение. Ждём возвращения…`);
        }
      }
    }
    if (room.spectators.delete(socket.id)) changed = true;
    if (changed) {
      this.emitRoom(room);
      this.broadcastLobby();
    }
  }

  // ---------------------------------------------------------------- background timer

  tick() {
    const now = this.now();
    // Drop stale or disconnected quick-pairing entries.
    const queueBefore = this.queue.length;
    this.queue = this.queue.filter(
      (entry) => this.io.sockets.sockets.has(entry.socketId) && now - entry.joinedAt < QUEUE_TTL_MS,
    );
    if (this.queue.length !== queueBefore) this.broadcastQueue();
    for (const room of [...this.rooms.values()]) {
      if (room.status === 'playing') {
        // Flag fall.
        if (room.timeControl.initial > 0 && room.clocks.ticking) {
          const turn = room.chess.turn();
          const elapsed = Math.max(0, now - room.clocks.lastTickAt);
          if (room.clocks[turn] - elapsed <= 0) {
            room.clocks[turn] = 0;
            room.clocks.ticking = false;
            room.clocks.lastTickAt = null;
            const winner = turn === 'w' ? 'b' : 'w';
            this.finishRoom(room, { winner, reason: 'timeout', score: winner === 'w' ? '1-0' : '0-1' }, now);
            this.addSystemChat(room, `Время ${room.players[turn]?.name ?? 'игрока'} истекло.`);
            this.emitRoom(room);
            this.broadcastLobby();
            continue;
          }
        }
        // Disconnect forfeit.
        for (const color of ['w', 'b']) {
          const player = room.players[color];
          const opponent = room.players[color === 'w' ? 'b' : 'w'];
          if (player && !player.connected && player.disconnectedAt && opponent && now - player.disconnectedAt >= DISCONNECT_FORFEIT_MS) {
            this.finishRoom(room, { winner: opponent.color, reason: 'disconnect', score: opponent.color === 'w' ? '1-0' : '0-1' }, now);
            this.addSystemChat(room, `${player.name} не вернулся. Победа присуждена ${opponent.name}.`);
            this.emitRoom(room);
            this.broadcastLobby();
            break;
          }
        }
      }
    }
    // Expire stale rooms.
    for (const room of [...this.rooms.values()]) {
      const empty = !room.players.w && !room.players.b && room.spectators.size === 0;
      const waitingExpired = room.status === 'waiting' && now - room.createdAt > WAITING_TTL_MS;
      const finishedExpired = room.status === 'finished' && room.finishedAt && now - room.finishedAt > FINISHED_TTL_MS;
      const waitingPlayers = [room.players.w, room.players.b].filter(Boolean);
      const lastSeen = Math.max(0, ...waitingPlayers.map((p) => p.disconnectedAt ?? (p.connected ? now : 0)));
      const waitingAbandoned =
        room.status === 'waiting' && waitingPlayers.length > 0 && waitingPlayers.every((p) => !p.connected) && now - lastSeen > WAITING_DISCONNECT_TTL_MS;
      if (empty || waitingExpired || finishedExpired || waitingAbandoned) {
        this.deleteRoom(room);
      }
    }
  }
}
