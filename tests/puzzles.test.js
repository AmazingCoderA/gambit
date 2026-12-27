import assert from 'node:assert/strict';
import test from 'node:test';
import { Chess } from 'chess.js';
import { PUZZLES, PUZZLE_THEME_LABELS } from '../src/lib/puzzles.ts';

test('puzzles: every solution line is legal and mate puzzles really end in checkmate', () => {
  assert.ok(PUZZLES.length >= 12, 'в наборе должно быть не меньше 12 задач');
  const ids = new Set();
  const themes = new Set();
  for (const puzzle of PUZZLES) {
    assert.ok(puzzle.id && !ids.has(puzzle.id), `уникальный id: ${puzzle.id}`);
    ids.add(puzzle.id);
    themes.add(puzzle.theme);
    assert.ok(PUZZLE_THEME_LABELS[puzzle.theme], `известная тема: ${puzzle.theme}`);
    assert.ok(puzzle.title && puzzle.hint && puzzle.goal, `${puzzle.id}: заполнены title/hint/goal`);

    const chess = new Chess(puzzle.fen);
    assert.equal(chess.turn(), 'w', `${puzzle.id}: игрок всегда играет белыми`);
    assert.equal(puzzle.line.length % 2, 1, `${puzzle.id}: линия начинается и заканчивается ходом игрока`);
    for (const san of puzzle.line) {
      const move = chess.move(san); // throws on an illegal move
      assert.ok(move, `${puzzle.id}: ход ${san} легален`);
    }
    if (puzzle.theme === 'mate1') {
      assert.equal(puzzle.line.length, 1, `${puzzle.id}: мат в 1 — ровно один ход`);
      assert.ok(chess.isCheckmate(), `${puzzle.id}: после хода мат`);
    }
    if (puzzle.theme === 'mate2') {
      assert.equal(puzzle.line.length, 3, `${puzzle.id}: мат в 2 — три полухода`);
      assert.ok(chess.isCheckmate(), `${puzzle.id}: после второго хода мат`);
    }
  }
  assert.deepEqual([...themes].sort(), ['mate1', 'mate2', 'tactic']);
  const counts = PUZZLES.reduce((acc, p) => ({ ...acc, [p.theme]: (acc[p.theme] ?? 0) + 1 }), {});
  assert.ok((counts.mate1 ?? 0) >= 6 && (counts.mate2 ?? 0) >= 2 && (counts.tactic ?? 0) >= 2, JSON.stringify(counts));
});
