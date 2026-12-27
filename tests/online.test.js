import assert from 'node:assert/strict';
import test from 'node:test';
import { io as ioClient } from 'socket.io-client';
import { createGambitServer } from '../server/app.js';
import { DISCONNECT_FORFEIT_MS, QUEUE_TTL_MS, RoomManager, UserError } from '../server/rooms.js';

// ------------------------------------------------------------------ helpers

async function startServer() {
  const server = createGambitServer({ timerMs: 30 });
  await new Promise((resolve) => server.httpServer.listen(0, '127.0.0.1', resolve));
  const { port } = server.httpServer.address();
  const sockets = [];
  return {
    port,
    server,
    sockets,
    async close() {
      for (const socket of sockets) socket.disconnect();
      await server.close();
    },
  };
}

function connect(ctx, url = `http://127.0.0.1:${ctx.port}`) {
  return new Promise((resolve, reject) => {
    const socket = ioClient(url, { transports: ['websocket'], reconnection: false, forceNew: true });
    ctx.sockets.push(socket);
    socket.latest = null;
    socket.on('room:state', (state) => {
      socket.latest = state;
    });
    socket.on('connect', () => resolve(socket));
    socket.on('connect_error', reject);
  });
}

function emitAck(socket, event, payload) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout waiting for ack of ${event}`)), 4000);
    socket.emit(event, payload, (response) => {
      clearTimeout(timer);
      resolve(response);
    });
  });
}

async function ok(socket, event, payload) {
  const response = await emitAck(socket, event, payload);
  assert.equal(response.ok, true, `${event} should succeed: ${response.error ?? ''}`);
  return response.data;
}

async function fail(socket, event, payload) {
  const response = await emitAck(socket, event, payload);
  assert.equal(response.ok, false, `${event} should fail`);
  return response.error;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(predicate, label = 'condition', timeoutMs = 4000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = await predicate();
    if (value) return value;
    await sleep(15);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

// ------------------------------------------------------------------ HTTP endpoints

test('HTTP: health and network endpoints respond', async () => {
  const ctx = await startServer();
  try {
    const health = await (await fetch(`http://127.0.0.1:${ctx.port}/api/health`)).json();
    assert.equal(health.ok, true);
    assert.equal(health.name, 'gambit');
    assert.equal(typeof health.version, 'string');

    const network = await (await fetch(`http://127.0.0.1:${ctx.port}/api/network`)).json();
    assert.equal(network.port, ctx.port);
    assert.ok(Array.isArray(network.lanUrls));
    assert.equal(typeof network.hostname, 'string');
  } finally {
    await ctx.close();
  }
});

// ------------------------------------------------------------------ full online flow

test('online: private room, moves, draw, rematch, resign, chat, spectator', async () => {
  const ctx = await startServer();
  try {
    const alice = await connect(ctx);
    const bob = await connect(ctx);
    const carol = await connect(ctx);

    // Create a password-protected room as white.
    const created = await ok(alice, 'room:create', {
      name: 'Алиса',
      roomName: 'Блиц-стол',
      password: 'secret',
      color: 'w',
      timeControl: { initial: 0, increment: 0 },
      isPublic: true,
      token: 'token-alice-123',
    });
    const roomId = created.roomId;
    assert.match(roomId, /^[A-Z2-9]{6}$/);

    const waiting = await waitFor(() => alice.latest?.id === roomId && alice.latest, 'alice waiting state');
    assert.equal(waiting.status, 'waiting');
    assert.equal(waiting.you.color, 'w');
    assert.equal(waiting.you.name, 'Алиса');
    assert.equal(waiting.white.name, 'Алиса');
    assert.equal(waiting.black, null);
    assert.equal(waiting.hasPassword, true);
    // The password (or its hash) must never leak to clients.
    assert.ok(!JSON.stringify(waiting).includes('secret'));
    assert.ok(!('password' in waiting));

    // The room appears in the lobby for other players.
    const lobby = await waitFor(async () => {
      const response = await emitAck(carol, 'lobby:list');
      return response.ok && Array.isArray(response.data) && response.data.some((r) => r.id === roomId) ? response.data : null;
    }, 'room in lobby');
    const listed = lobby.find((r) => r.id === roomId);
    assert.equal(listed.name, 'Блиц-стол');
    assert.equal(listed.hasPassword, true);
    assert.equal(listed.hostName, 'Алиса');
    assert.equal(listed.status, 'waiting');

    // Join validation.
    assert.match(await fail(bob, 'room:join', { roomId, name: 'Боб', token: 'token-bob-1234' }), /паролем/i);
    assert.match(await fail(bob, 'room:join', { roomId, name: 'Боб', token: 'token-bob-1234', password: 'wrong' }), /Неверный пароль/i);
    assert.match(await fail(bob, 'room:join', { roomId: 'ZZZZZZ', name: 'Боб', token: 'token-bob-1234' }), /не найден/i);

    await ok(bob, 'room:join', { roomId, name: 'Боб', token: 'token-bob-1234', password: 'secret' });
    const bobState = await waitFor(() => bob.latest?.id === roomId && bob.latest, 'bob state');
    assert.equal(bobState.status, 'playing');
    assert.equal(bobState.you.color, 'b');
    assert.equal(bobState.white.name, 'Алиса');
    assert.equal(bobState.black.name, 'Боб');
    assert.equal(bobState.turn, 'w');
    const aliceState = await waitFor(() => alice.latest?.status === 'playing' && alice.latest, 'alice playing state');
    assert.equal(aliceState.black.name, 'Боб');
    assert.equal(aliceState.clocks.ticking, false);

    // Lobby now lists the game as in progress.
    const playingLobby = await waitFor(async () => {
      const response = await emitAck(carol, 'lobby:list');
      const room = Array.isArray(response.data) ? response.data.find((r) => r.id === roomId) : null;
      return room?.status === 'playing' ? room : null;
    }, 'playing room in lobby');
    assert.equal(playingLobby.whiteName, 'Алиса');
    assert.equal(playingLobby.blackName, 'Боб');

    // Move legality and turns are enforced by the server.
    assert.match(await fail(bob, 'room:move', { from: 'e2', to: 'e4' }), /не ваш ход/i);
    await ok(alice, 'room:move', { from: 'e2', to: 'e4' });
    await waitFor(() => bob.latest?.moves.length === 1 && bob.latest.turn === 'b', 'bob sees e4');
    assert.match(await fail(bob, 'room:move', { from: 'e7', to: 'e4' }), /Невозможный ход/i);
    await ok(bob, 'room:move', { from: 'e7', to: 'e5' });
    await waitFor(() => alice.latest?.moves.length === 2 && alice.latest.turn === 'w', 'alice sees e5');
    assert.equal(alice.latest.lastMove.to, 'e5');

    // Chat.
    await ok(alice, 'room:chat', { text: 'Привет, Боб!' });
    await waitFor(() => bob.latest?.chat.some((m) => m.text === 'Привет, Боб!' && m.name === 'Алиса'), 'bob sees chat');

    // Spectator can watch but cannot move or chat as a player.
    await ok(carol, 'room:join', { roomId, name: 'Зритель', token: 'token-carol-12', password: 'secret' });
    const carolState = await waitFor(() => carol.latest?.id === roomId && carol.latest, 'carol spectator state');
    assert.equal(carolState.you.color, 'spectator');
    assert.equal(carolState.spectators, 1);
    assert.match(await fail(carol, 'room:move', { from: 'd2', to: 'd4' }), /Наблюдатели/i);
    assert.match(await fail(carol, 'room:resign'), /Наблюдатели/i);
    await ok(carol, 'room:chat', { text: 'Классная партия!' });

    // Draw offer and acceptance.
    await ok(alice, 'room:draw-offer');
    await waitFor(() => bob.latest?.drawOfferBy === 'w', 'bob sees draw offer');
    assert.match(await fail(alice, 'room:draw-accept'), /Нет предложения/i);
    await ok(bob, 'room:draw-accept');
    await waitFor(() => alice.latest?.status === 'finished' && alice.latest, 'alice finished');
    assert.deepEqual(alice.latest.result, { winner: null, reason: 'agreement', score: '1/2-1/2' });
    assert.match(alice.latest.pgn, /\[Result "1\/2-1\/2"\]/);
    assert.match(alice.latest.pgn, /1\. e4 e5/);

    // Rematch requires both votes and swaps colors.
    await ok(alice, 'room:rematch');
    await waitFor(() => bob.latest?.rematchVotes.w === true, 'bob sees rematch vote');
    assert.equal(bob.latest.status, 'finished');
    await ok(bob, 'room:rematch');
    const aliceRematch = await waitFor(() => alice.latest?.status === 'playing' && alice.latest.you.color === 'b' && alice.latest, 'alice swapped to black');
    assert.equal(aliceRematch.white.name, 'Боб');
    assert.equal(aliceRematch.black.name, 'Алиса');
    assert.equal(aliceRematch.moves.length, 0);
    assert.equal(aliceRematch.fen, 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
    const bobRematch = await waitFor(() => bob.latest?.status === 'playing' && bob.latest.you.color === 'w' && bob.latest, 'bob swapped to white');
    assert.equal(bobRematch.you.color, 'w');
    // A new game starts with a clean chat, including the rematch note.
    assert.ok(aliceRematch.chat.every((m) => !m.text.includes('Привет, Боб!')));

    // Resign as white (Bob) → black (Alice) wins.
    await ok(bob, 'room:resign');
    await waitFor(() => alice.latest?.status === 'finished', 'alice sees resign');
    assert.equal(alice.latest.result.reason, 'resign');
    assert.equal(alice.latest.result.winner, 'b');
    assert.equal(alice.latest.result.score, '0-1');
    assert.match(alice.latest.pgn, /\[Result "0-1"\]/);

    // Leaving the finished table frees the seat for the remaining player.
    await ok(alice, 'room:leave');
    await waitFor(() => bob.latest?.black === null, 'bob sees alice leave');
  } finally {
    await ctx.close();
  }
});

// ------------------------------------------------------------------ reconnect by token

test('online: a disconnected player can reclaim the seat by token', async () => {
  const ctx = await startServer();
  try {
    const alice = await connect(ctx);
    const bob = await connect(ctx);
    await ok(alice, 'room:create', {
      name: 'Алиса',
      color: 'w',
      timeControl: { initial: 0, increment: 0 },
      token: 'token-alice-123',
    });
    const roomId = await waitFor(() => alice.latest?.id, 'room id');
    await ok(bob, 'room:join', { roomId, name: 'Боб', token: 'token-bob-1234' });
    await waitFor(() => bob.latest?.status === 'playing', 'game start');

    // Bob disappears; Alice sees him disconnected.
    bob.disconnect();
    await waitFor(() => alice.latest?.black?.connected === false, 'alice sees bob offline');

    // Bob returns on a fresh socket with the same token and reclaims his seat (no password needed).
    const bobAgain = await connect(ctx);
    await ok(bobAgain, 'room:rejoin', { roomId, name: 'Боб', token: 'token-bob-1234' });
    const state = await waitFor(() => bobAgain.latest?.id === roomId && bobAgain.latest, 'bob rejoin state');
    assert.equal(state.you.color, 'b');
    assert.equal(state.you.name, 'Боб');
    assert.equal(state.black.connected, true);
    assert.equal(state.status, 'playing');
    await waitFor(() => alice.latest?.black?.connected === true, 'alice sees bob online again');

    // A wrong token cannot steal the seat: it becomes a spectator and needs the password (none here).
    const stranger = await connect(ctx);
    await ok(stranger, 'room:join', { roomId, name: 'Чужой', token: 'token-stranger-1' });
    const strangerState = await waitFor(() => stranger.latest?.id === roomId && stranger.latest, 'stranger state');
    assert.equal(strangerState.you.color, 'spectator');

    // Rejoining a room that does not exist gives a clear error.
    assert.match(await fail(bobAgain, 'room:rejoin', { roomId: 'AAAAAA', token: 'token-bob-1234' }), /закрыт/i);
  } finally {
    await ctx.close();
  }
});

// ------------------------------------------------------------------ disconnect claim

test('online: opponent can claim victory after a disconnect', async () => {
  const ctx = await startServer();
  try {
    const alice = await connect(ctx);
    const bob = await connect(ctx);
    await ok(alice, 'room:create', { name: 'Алиса', color: 'w', timeControl: { initial: 0, increment: 0 }, token: 'token-alice-123' });
    const roomId = await waitFor(() => alice.latest?.id, 'room id');
    await ok(bob, 'room:join', { roomId, name: 'Боб', token: 'token-bob-1234' });
    await waitFor(() => alice.latest?.status === 'playing', 'game start');

    bob.disconnect();
    await waitFor(() => alice.latest?.black?.connected === false, 'bob offline');
    // The absent player gets 100 seconds before an automatic forfeit; the state carries the deadline.
    assert.equal(DISCONNECT_FORFEIT_MS, 100_000);
    assert.equal(alice.latest.disconnectForfeitMs, 100_000);
    assert.equal(typeof alice.latest.forfeitAt, 'number');
    assert.equal(alice.latest.forfeitAt, alice.latest.black.disconnectedAt + 100_000);
    await ok(alice, 'room:claim');
    await waitFor(() => alice.latest?.status === 'finished', 'claim finished');
    assert.equal(alice.latest.result.reason, 'disconnect');
    assert.equal(alice.latest.result.winner, 'w');
    assert.equal(alice.latest.result.score, '1-0');
    assert.equal(alice.latest.forfeitAt, null);
  } finally {
    await ctx.close();
  }
});

test('online: draw offered to an offline opponent is accepted automatically', async () => {
  const ctx = await startServer();
  try {
    const alice = await connect(ctx);
    const bob = await connect(ctx);
    await ok(alice, 'room:create', { name: 'Алиса', color: 'w', timeControl: { initial: 180, increment: 0 }, token: 'token-alice-123' });
    const roomId = await waitFor(() => alice.latest?.id, 'room id');
    await ok(bob, 'room:join', { roomId, name: 'Боб', token: 'token-bob-1234' });
    await waitFor(() => alice.latest?.status === 'playing', 'game start');

    bob.disconnect();
    await waitFor(() => alice.latest?.black?.connected === false, 'bob offline');
    // Without waiting for the 100-second auto-forfeit Alice can press "Draw" — nobody can decline, so it is a draw.
    await ok(alice, 'room:draw-offer');
    await waitFor(() => alice.latest?.status === 'finished', 'draw finished');
    assert.deepEqual(alice.latest.result, { winner: null, reason: 'agreement', score: '1/2-1/2' });
    assert.ok(alice.latest.chat.some((m) => /не вернулся — ничья зафиксирована/i.test(m.text)));
  } finally {
    await ctx.close();
  }
});

// ------------------------------------------------------------------ quick pairing queue

function trackQueue(socket) {
  socket.queue = null;
  socket.matched = null;
  socket.queueStats = null;
  socket.on('queue:state', (state) => {
    socket.queue = state;
  });
  socket.on('queue:matched', (payload) => {
    socket.matched = payload;
  });
  socket.on('queue:stats', (stats) => {
    socket.queueStats = stats;
  });
}

test('online: quick pairing matches two players with the same time control', async () => {
  const ctx = await startServer();
  try {
    const alice = await connect(ctx);
    const bob = await connect(ctx);
    const carol = await connect(ctx);
    trackQueue(alice);
    trackQueue(bob);
    trackQueue(carol);

    // Alice waits alone in the 5+0 bucket.
    const first = await ok(alice, 'queue:join', {
      name: 'Алиса',
      token: 'token-alice-123',
      timeControl: { initial: 300, increment: 0 },
    });
    assert.equal(first.matched, undefined);
    const waiting = await waitFor(() => alice.queue?.searching && alice.queue, 'alice searching');
    assert.equal(waiting.count, 1);
    assert.deepEqual(waiting.timeControl, { initial: 300, increment: 0 });
    assert.equal(typeof waiting.joinedAt, 'number');

    // Carol looks for a different time control and must NOT be paired with Alice.
    await ok(carol, 'queue:join', { name: 'Карол', token: 'token-carol-123', timeControl: { initial: 60, increment: 0 } });
    await waitFor(() => carol.queue?.searching, 'carol searching');
    assert.equal(carol.matched, null);
    await waitFor(() => alice.queue?.count === 1, 'alice still alone in her bucket');
    const stats = await waitFor(() => Array.isArray(carol.queueStats) && carol.queueStats.length === 2 && carol.queueStats, 'queue stats');
    assert.deepEqual(
      stats
        .map((s) => `${s.initial}+${s.increment}:${s.count}`)
        .sort(),
      ['300+0:1', '60+0:1'],
    );

    // Bob enters the 5+0 queue: both get matched and seated at a public table.
    const second = await ok(bob, 'queue:join', {
      name: 'Боб',
      token: 'token-bob-1234',
      timeControl: { initial: 300, increment: 0 },
    });
    assert.equal(second.matched, true);
    const aliceMatch = await waitFor(() => alice.matched, 'alice matched');
    const bobMatch = await waitFor(() => bob.matched, 'bob matched');
    assert.equal(aliceMatch.roomId, second.roomId);
    assert.equal(bobMatch.roomId, second.roomId);
    assert.deepEqual(aliceMatch.timeControl, { initial: 300, increment: 0 });
    assert.equal(alice.queue.searching, false);

    const aliceRoom = await waitFor(() => alice.latest?.id === second.roomId && alice.latest, 'alice room state');
    const bobRoom = await waitFor(() => bob.latest?.id === second.roomId && bob.latest, 'bob room state');
    assert.equal(aliceRoom.status, 'playing');
    assert.equal(bobRoom.status, 'playing');
    assert.equal(aliceRoom.you.color === 'w' ? 'w' : 'b', aliceRoom.you.color);
    assert.notEqual(aliceRoom.you.color, bobRoom.you.color, 'colors are assigned to different players');
    assert.ok(['w', 'b'].includes(aliceRoom.you.color));
    assert.equal(aliceRoom.name, 'Быстрая партия · 5+0');
    assert.equal(aliceRoom.clocks.ticking, true);
    assert.equal(aliceRoom.moves.length, 0);
    assert.equal(aliceRoom.chat.some((m) => m.text.includes('Соперник найден')), true);

    // The matched table is public and listed in the lobby with both players.
    const lobby = await waitFor(async () => {
      const response = await emitAck(carol, 'lobby:list');
      const room = Array.isArray(response.data) ? response.data.find((r) => r.id === second.roomId) : null;
      return room?.status === 'playing' ? room : null;
    }, 'matched room in lobby');
    assert.equal(lobby.hasPassword, false);
    assert.ok(lobby.whiteName && lobby.blackName);
    assert.deepEqual(lobby.timeControl, { initial: 300, increment: 0 });

    // Carol is still waiting alone; leaving the queue clears her state.
    assert.equal(carol.queue.count, 1);
    await ok(carol, 'queue:leave');
    await waitFor(() => carol.queue && carol.queue.searching === false, 'carol left queue');
    const statsAfter = await waitFor(
      () => Array.isArray(alice.queueStats) && alice.queueStats.every((s) => s.count === 0 || (s.initial === 300 && s.count === 0)) && alice.queueStats,
      'queue stats cleared',
    );
    assert.equal(statsAfter.some((s) => s.initial === 60 && s.count > 0), false);

    // A matched player can make a move on the server-authoritative board.
    const white = aliceRoom.you.color === 'w' ? alice : bob;
    await ok(white, 'room:move', { from: 'e2', to: 'e4' });
    await waitFor(() => (white === alice ? bob.latest : alice.latest)?.moves.length === 1, 'matched game accepts moves');
  } finally {
    await ctx.close();
  }
});

test('online: queue rejects bad tokens, replaces own entry and drops disconnected players', async () => {
  const ctx = await startServer();
  try {
    const alice = await connect(ctx);
    const bob = await connect(ctx);
    trackQueue(alice);
    trackQueue(bob);

    assert.match(await fail(alice, 'queue:join', { name: 'Алиса', token: 'x', timeControl: { initial: 300, increment: 0 } }), /идентификатор/i);

    // Joining twice never pairs a player with themselves.
    await ok(alice, 'queue:join', { name: 'Алиса', token: 'token-alice-123', timeControl: { initial: 600, increment: 5 } });
    await waitFor(() => alice.queue?.searching && alice.queue.count === 1, 'alice in queue');
    const again = await ok(alice, 'queue:join', { name: 'Алиса', token: 'token-alice-123', timeControl: { initial: 600, increment: 5 } });
    assert.equal(again.matched, undefined);
    await waitFor(() => alice.queue?.count === 1, 'still a single entry');
    assert.equal(alice.matched, null);

    // Creating a private table removes the player from the queue.
    await ok(alice, 'room:create', { name: 'Алиса', color: 'w', timeControl: { initial: 600, increment: 5 }, token: 'token-alice-123' });
    await waitFor(() => alice.latest?.id, 'alice created a room');
    await waitFor(() => alice.queue?.searching === false, 'alice removed from queue after creating a room');

    // Bob waits, then disconnects — his queue entry disappears.
    await ok(bob, 'queue:join', { name: 'Боб', token: 'token-bob-1234', timeControl: { initial: 600, increment: 5 } });
    await waitFor(() => bob.queue?.searching && bob.queue.count === 1, 'bob in queue');
    bob.disconnect();
    await waitFor(() => alice.queueStats && alice.queueStats.every((s) => s.count === 0), 'bob removed from queue on disconnect');
  } finally {
    await ctx.close();
  }
});

test('RoomManager: queue pairs by exact time control, expires stale entries and ignores duplicates', () => {
  let now = 5_000_000;
  const io = createFakeIo();
  const manager = new RoomManager(io, { now: () => now });
  const alice = fakeSocket(io, 'sock-a', 'token-alice-123');
  const bob = fakeSocket(io, 'sock-b', 'token-bob-1234');
  const carol = fakeSocket(io, 'sock-c', 'token-carol-123');

  // Invalid token is rejected.
  assert.throws(() => manager.queueJoin(alice, { name: 'Алиса', token: 'short', timeControl: { initial: 300, increment: 0 } }), UserError);

  // First player waits.
  manager.queueJoin(alice, { name: 'Алиса', token: 'token-alice-123', timeControl: { initial: 300, increment: 2 } });
  assert.equal(manager.queue.length, 1);
  assert.deepEqual(manager.queueStats(), [{ initial: 300, increment: 2, count: 1 }]);

  // Same base time but different increment is a different bucket.
  manager.queueJoin(bob, { name: 'Боб', token: 'token-bob-1234', timeControl: { initial: 300, increment: 0 } });
  assert.equal(manager.queue.length, 2);
  assert.equal(manager.queueStats().find((s) => s.increment === 0).count, 1);

  // Re-joining only replaces the caller's own entry.
  manager.queueJoin(alice, { name: 'Алиса', token: 'token-alice-123', timeControl: { initial: 300, increment: 2 } });
  assert.equal(manager.queue.length, 2);
  assert.equal(manager.queue.filter((e) => e.socketId === 'sock-a').length, 1);

  // Carol picks the same clock as Bob → instant pairing and a started game.
  now += 4_000;
  const result = manager.queueJoin(carol, { name: 'Карол', token: 'token-carol-123', timeControl: { initial: 300, increment: 0 } });
  assert.equal(result.matched, true);
  const room = manager.rooms.get(result.roomId);
  assert.ok(room);
  assert.equal(room.status, 'playing');
  assert.equal(room.clocks.ticking, true);
  assert.equal(room.startedAt, now);
  assert.equal(room.isPublic, true);
  assert.equal(room.password, null);
  assert.equal(room.name, 'Быстрая партия · 5+0');
  assert.ok(room.players.w && room.players.b);
  assert.deepEqual(new Set([room.players.w.name, room.players.b.name]), new Set(['Боб', 'Карол']));
  assert.equal(manager.queue.length, 1, 'only Alice is left waiting');
  assert.equal(manager.queue[0].socketId, 'sock-a');
  assert.equal(carol.data.roomId, room.id);
  assert.equal(bob.data.roomId, room.id);

  // Public summary exposes both players but never the token.
  const summary = manager.publicRooms().find((r) => r.id === room.id);
  assert.equal(summary.status, 'playing');
  assert.ok(!JSON.stringify(summary).includes('token-bob'));

  // Stale queue entries are dropped by tick() after QUEUE_TTL_MS.
  now += QUEUE_TTL_MS + 1;
  manager.tick();
  assert.equal(manager.queue.length, 0);
  assert.deepEqual(manager.queueStats(), []);

  // Leaving the queue explicitly broadcasts a "not searching" state.
  manager.queueJoin(alice, { name: 'Алиса', token: 'token-alice-123', timeControl: { initial: 60, increment: 0 } });
  manager.queueLeave(alice);
  assert.equal(manager.queue.length, 0);
  const lastToAlice = io.delivered.filter((d) => d.to === 'sock-a' && d.event === 'queue:state').pop();
  assert.equal(lastToAlice.payload.searching, false);

  // A player waiting in the queue who joins a table leaves the queue.
  manager.queueJoin(alice, { name: 'Алиса', token: 'token-alice-123', timeControl: { initial: 180, increment: 0 } });
  manager.createRoom(alice, { name: 'Алиса', color: 'w', token: 'token-alice-123' });
  assert.equal(manager.queue.some((e) => e.socketId === 'sock-a'), false);
});

// ------------------------------------------------------------------ deterministic clock / forfeit rules

function createFakeIo() {
  const delivered = [];
  const sockets = new Map();
  return {
    delivered,
    sockets: { sockets },
    emit(event, payload) {
      delivered.push({ event, payload });
    },
    to(id) {
      return {
        emit(event, payload) {
          delivered.push({ to: id, event, payload });
        },
      };
    },
  };
}

function fakeSocket(io, id, token) {
  const socket = { id, data: { token } };
  io.sockets.sockets.set(id, socket);
  return socket;
}

test('RoomManager: flag fall, auto-forfeit on disconnect, and waiting-room cleanup', () => {
  let now = 1_000_000;
  const io = createFakeIo();
  const manager = new RoomManager(io, { now: () => now });
  const alice = fakeSocket(io, 'sock-a', 'token-alice-123');
  const bob = fakeSocket(io, 'sock-b', 'token-bob-1234');

  const room = manager.createRoom(alice, {
    name: 'Алиса',
    color: 'w',
    timeControl: { initial: 180, increment: 0 },
    token: 'token-alice-123',
  });
  assert.equal(room.status, 'waiting');
  assert.equal(room.clocks.ticking, false);

  manager.joinRoom(bob, { roomId: room.id, name: 'Боб', token: 'token-bob-1234' });
  assert.equal(room.status, 'playing');
  assert.equal(room.clocks.ticking, true);

  // 40 seconds pass; white makes a move just in time. No increment.
  now += 40_000;
  manager.tick();
  assert.equal(room.status, 'playing');
  manager.move(alice, { from: 'e2', to: 'e4' });
  assert.equal(room.clocks.w, 140_000);
  assert.equal(room.chess.turn(), 'b');

  // Black thinks for 30 seconds, moves; white now has 140 seconds, black 150.
  now += 30_000;
  manager.tick();
  assert.deepEqual({ w: manager.effectiveClocks(room, now).w, b: manager.effectiveClocks(room, now).b }, { w: 140_000, b: 150_000 });
  manager.move(bob, { from: 'e7', to: 'e5' });
  assert.equal(room.clocks.b, 150_000);

  // White runs out of time: black wins on time.
  now += 140_001;
  manager.tick();
  assert.equal(room.status, 'finished');
  assert.deepEqual(room.result, { winner: 'b', reason: 'timeout', score: '0-1' });
  assert.equal(room.clocks.w, 0);
  assert.equal(manager.effectiveClocks(room, now).ticking, false);

  // Rematch swaps colors: Alice is black now, Bob is white.
  manager.rematch(alice);
  manager.rematch(bob);
  assert.equal(room.status, 'playing');
  assert.equal(room.players.w.name, 'Боб');
  assert.equal(room.players.b.name, 'Алиса');
  assert.equal(room.rematchVotes.w, false);

  // White (Bob) disconnects. Nothing happens for 100 s; only then the game is forfeited automatically.
  manager.handleDisconnect(bob);
  assert.equal(room.players.w.connected, false);
  assert.equal(DISCONNECT_FORFEIT_MS, 100_000);
  const forfeitState = manager.buildState(room, 'b', 'Алиса');
  assert.equal(forfeitState.forfeitAt, now + 100_000);
  now += 60_000;
  manager.tick();
  assert.equal(room.status, 'playing');
  now += DISCONNECT_FORFEIT_MS - 60_000 - 100;
  manager.tick();
  assert.equal(room.status, 'playing');
  now += 101;
  manager.tick();
  assert.equal(room.status, 'finished');
  assert.deepEqual(room.result, { winner: 'b', reason: 'disconnect', score: '0-1' });

  // Invalid moves never mutate the game.
  manager.rematch(alice);
  manager.rematch(bob);
  const fenBefore = room.chess.fen();
  // After two swaps the original colors are restored: Alice is white and it is her turn.
  assert.equal(room.players.w.name, 'Алиса');
  assert.throws(() => manager.move(bob, { from: 'e7', to: 'e5' }), UserError); // not Bob's turn
  assert.throws(() => manager.move(alice, { from: 'e2', to: 'e5' }), UserError); // illegal move
  assert.equal(room.chess.fen(), fenBefore);
  manager.move(alice, { from: 'e2', to: 'e4' });
  assert.equal(room.chess.history().length, 1);

  // A waiting table abandoned by its host is cleaned up after the grace period.
  const carol = fakeSocket(io, 'sock-c', 'token-carol-123');
  const waitingRoom = manager.createRoom(carol, { name: 'Карол', color: 'w', token: 'token-carol-123' });
  now = manager.now();
  manager.handleDisconnect(carol);
  assert.equal(manager.publicRooms().some((r) => r.id === waitingRoom.id), false);
  now += 11 * 60 * 1000;
  manager.tick();
  assert.equal(manager.rooms.has(waitingRoom.id), false);
});
