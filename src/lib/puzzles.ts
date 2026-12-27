export type PuzzleTheme = 'mate1' | 'mate2' | 'tactic';

export interface Puzzle {
  id: string;
  title: string;
  theme: PuzzleTheme;
  /** Starting position; the side to move is the one the player controls. */
  fen: string;
  /**
   * Solution in SAN, alternating: player's move, opponent's forced reply, player's move…
   * Every move was verified with chess.js (legality + checkmate for mate puzzles).
   */
  line: string[];
  hint: string;
  /** Shown while solving: what the player is looking for. */
  goal: string;
}

export const PUZZLE_THEME_LABELS: Record<PuzzleTheme, string> = {
  mate1: 'Мат в 1',
  mate2: 'Мат в 2',
  tactic: 'Тактика',
};

export const PUZZLES: Puzzle[] = [
  // ---------------------------------------------------------------- мат в 1
  {
    id: 'm1-backrank',
    title: 'Последняя горизонталь',
    theme: 'mate1',
    fen: '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1',
    line: ['Ra8#'],
    hint: 'Ладья любит открытые линии. Восьмая горизонталь у чёрного короля совсем пустая.',
    goal: 'Мат в 1 ход. Ваши фигуры — белые.',
  },
  {
    id: 'm1-scholar',
    title: 'Мат учёного',
    theme: 'mate1',
    fen: 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5Q2/PPPP1PPP/RNB1K1NR w KQkq - 4 4',
    line: ['Qxf7#'],
    hint: 'Ферзь и слон уже смотрят на f7. Кто защищает это поле у чёрных?',
    goal: 'Мат в 1 ход. Классическая ловушка для начинающих.',
  },
  {
    id: 'm1-smothered',
    title: 'Спёртый мат',
    theme: 'mate1',
    fen: '6rk/6pp/8/6N1/8/8/8/6K1 w - - 0 1',
    line: ['Nf7#'],
    hint: 'Чёрного короля заперли собственные фигуры. Коню осталось только прыгнуть.',
    goal: 'Мат в 1 ход. Найдите прыжок коня.',
  },
  {
    id: 'm1-qe8',
    title: 'Ферзь на восьмой',
    theme: 'mate1',
    fen: '6k1/4Qppp/8/8/8/8/8/6K1 w - - 0 1',
    line: ['Qe8#'],
    hint: 'Пешки f7, g7, h7 не дают королю выхода. Используйте это.',
    goal: 'Мат в 1 ход ферзём.',
  },
  {
    id: 'm1-rd8',
    title: 'Ладья на d8',
    theme: 'mate1',
    fen: '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1',
    line: ['Rd8#'],
    hint: 'Ладья в одну секунду преодолевает любую открытую вертикаль.',
    goal: 'Мат в 1 ход. Ваши фигуры — белые.',
  },
  {
    id: 'm1-rxc8',
    title: 'Взять и заматовать',
    theme: 'mate1',
    fen: '2r3k1/5ppp/8/8/8/8/5PPP/2R1Q1K1 w - - 0 1',
    line: ['Rxc8#'],
    hint: 'Ладья соперника на c8 — не помеха, а добыча.',
    goal: 'Мат в 1 ход. Не забудьте про взятие.',
  },
  {
    id: 'm1-rxa8',
    title: 'Ответная ладья',
    theme: 'mate1',
    fen: 'r5k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1',
    line: ['Rxa8#'],
    hint: 'Соперник первым поставил ладью на восьмую горизонталь. Ошибка?',
    goal: 'Мат в 1 ход. Ваши фигуры — белые.',
  },
  {
    id: 'm1-qd8',
    title: 'Ферзь с тыла',
    theme: 'mate1',
    fen: '6k1/5ppp/8/8/8/8/5PPP/3Q2K1 w - - 0 1',
    line: ['Qd8#'],
    hint: 'Ферзь работает и по диагонали, и по прямой — выберите идеальное поле.',
    goal: 'Мат в 1 ход ферзём.',
  },
  // ---------------------------------------------------------------- мат в 2
  {
    id: 'm2-qc4',
    title: 'Шах и ладья',
    theme: 'mate2',
    fen: '6k1/2R3pp/5p2/8/5Q2/8/8/7K w - - 0 1',
    line: ['Qc4+', 'Kh8', 'Rc8#'],
    hint: 'Первый ход — шах ферзём по диагонали, который отгоняет короля назад.',
    goal: 'Мат в 2 хода. Первый ход — ваш, соперник отвечает лучшей защитой.',
  },
  {
    id: 'm2-rb8',
    title: 'Ладья и ферзь',
    theme: 'mate2',
    fen: '7k/5p1p/1R6/8/8/8/7K/2Q5 w - - 0 1',
    line: ['Rb8+', 'Kg7', 'Qg5#'],
    hint: 'Шах ладьёй по восьмой горизонтали заставит короля выйти на g7.',
    goal: 'Мат в 2 хода. Ваши фигуры — белые.',
  },
  {
    id: 'm2-qg5',
    title: 'Ферзь и ладья',
    theme: 'mate2',
    fen: '6k1/5p1p/8/3R1Q2/8/8/8/6K1 w - - 0 1',
    line: ['Qg5+', 'Kh8', 'Rd8#'],
    hint: 'Ферзь на g5 даёт шах и запирает короля в углу.',
    goal: 'Мат в 2 хода. Ваши фигуры — белые.',
  },
  // ---------------------------------------------------------------- тактика
  {
    id: 't-nc7',
    title: 'Вилка на короля и ладью',
    theme: 'tactic',
    fen: 'r3k2r/ppp2ppp/8/1N6/8/8/PPP2PPP/R3K2R w KQkq - 0 1',
    line: ['Nxc7+', 'Kd8', 'Nxa8'],
    hint: 'Конь умеет нападать на две крупные цели сразу. Одна из них — король.',
    goal: 'Тактика: получите решающее материальное преимущество. Первый ход — шах с вилкой.',
  },
  {
    id: 't-nxf7',
    title: 'Конь съедает f7',
    theme: 'tactic',
    fen: 'r1bqk2r/pppp1ppp/2n5/6N1/2B1P3/8/PPPP1PPP/RNBQK2R w KQkq - 0 1',
    line: ['Nxf7', 'Qe7', 'Nxh8'],
    hint: 'Пешка f7 — одновременно лакомый кусочек для коня и «вилка» на ферзя с ладьёй.',
    goal: 'Тактика: конь прыгает на f7 и собирает урожай. Король не сможет его взять — почему?',
  },
];

export const PUZZLE_IDS = PUZZLES.map((p) => p.id);
