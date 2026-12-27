import type { BotDifficulty, BotPersona, BoardThemeId, PieceSetId, ServerEngineMode, SiteThemeId, SoundPackId } from '../types';

export const BOT_LEVELS: BotDifficulty[] = [
  {
    id: 'rookie',
    name: 'Новичок',
    tagline: 'Только учится играть. Прощает почти всё.',
    rating: '~800',
    skill: 0,
    depth: 2,
    elo: 1320,
    accent: '#8bd3ff',
  },
  {
    id: 'amateur',
    name: 'Любитель',
    tagline: 'Знает правила, но иногда зевает фигуры.',
    rating: '~1200',
    skill: 4,
    depth: 4,
    elo: 1500,
    accent: '#8ee6a8',
  },
  {
    id: 'club',
    name: 'Клубный игрок',
    tagline: 'Уверенная тактика и здоровая игра.',
    rating: '~1700',
    skill: 9,
    depth: 7,
    elo: 1850,
    accent: '#c8f25a',
  },
  {
    id: 'expert',
    name: 'Эксперт',
    tagline: 'Наказывает за неточности без жалости.',
    rating: '~2150',
    skill: 14,
    depth: 11,
    elo: 2250,
    accent: '#ffcf6b',
  },
  {
    id: 'master',
    name: 'Мастер',
    tagline: 'Глубокий расчёт, тонкие позиционные решения.',
    rating: '~2550',
    skill: 18,
    depth: 15,
    elo: 2650,
    accent: '#ff9f6b',
  },
  {
    id: 'stockfish',
    name: 'Stockfish Max',
    tagline: 'Полная сила двигателя. Проверка на прочность.',
    rating: '3000+',
    skill: 20,
    depth: 18,
    accent: '#ff6b7a',
  },
];

/**
 * «Арена ботов»: 16 характеров с разной силой игры.
 * Супер-нубы (blunder 0.4–0.8, глубина 1–2, без ограничения Elo) специально часто играют
 * случайный легальный ход — так новичку реально выиграть первую партию.
 */
export const BOT_PERSONAS: BotPersona[] = [
  { id: 'chaynik', name: 'Чайник', emoji: '🫖', levelId: 'rookie', rating: '~200', accent: '#9fb3c8', blunder: 0.8, depth: 1, skill: 0, elo: null, tagline: 'Первый день за доской: путает клетки и теряет фигуры почти каждый ход.' },
  { id: 'nubik', name: 'Нубик', emoji: '🍼', levelId: 'rookie', rating: '~300', accent: '#a3b8c8', blunder: 0.7, depth: 1, skill: 0, elo: null, tagline: 'Знает, как ходят фигуры, но пока не понимает зачем. Ошибается в 7 ходах из 10.' },
  { id: 'sonya', name: 'Соня', emoji: '😪', levelId: 'rookie', rating: '~450', accent: '#b7a6ff', blunder: 0.55, depth: 1, skill: 0, elo: null, tagline: 'Иногда просыпается и находит неплохой ход, но чаще играет наугад.' },
  { id: 'peshkin', name: 'Пешкин', emoji: '🐣', levelId: 'rookie', rating: '~600', accent: '#8bd3ff', tagline: 'Едва научился ходить пешкой. Идеальный первый соперник.' },
  { id: 'pervoklashka', name: 'Первоклашка', emoji: '🎒', levelId: 'rookie', rating: '~700', accent: '#7dd3fc', blunder: 0.35, depth: 2, skill: 0, elo: null, tagline: 'Уже решает простые задачки, но зевает фигуры и не считает варианты.' },
  { id: 'zevochka', name: 'Зевочка', emoji: '😴', levelId: 'rookie', rating: '~850', accent: '#8bd3ff', tagline: 'Часто зевает ферзя и очень этому удивляется.' },
  { id: 'slonyara', name: 'Слоняра', emoji: '🐘', levelId: 'amateur', rating: '~1150', accent: '#8ee6a8', tagline: 'Любит слонов и длинные диагонали. Тактику пока недоучил.' },
  { id: 'konvpalto', name: 'Конь в пальто', emoji: '🐴', levelId: 'amateur', rating: '~1300', accent: '#8ee6a8', tagline: 'Прыгает по всему полю и неожиданно ставит вилки.' },
  { id: 'turaladya', name: 'Тура-Ладья', emoji: '🏰', levelId: 'amateur', rating: '~1450', accent: '#8ee6a8', tagline: 'Обожает открытые линии и седьмую горизонталь.' },
  { id: 'ferzek', name: 'Ферзёк', emoji: '👑', levelId: 'club', rating: '~1650', accent: '#c8f25a', tagline: 'Тащит ферзя в бой с первых ходов. Наказывает за жадность.' },
  { id: 'rokirovo4ka', name: 'Рокировочка', emoji: '🛡️', levelId: 'club', rating: '~1800', accent: '#c8f25a', tagline: 'Сначала безопасность короля, потом всё остальное.' },
  { id: 'mistermat', name: 'Мистер Мат', emoji: '🎯', levelId: 'expert', rating: '~2100', accent: '#ffcf6b', tagline: 'Ищет матовые идеи в каждой позиции. Ошибок почти не прощает.' },
  { id: 'sendtaktik', name: 'Сеньор Тактик', emoji: '🦊', levelId: 'expert', rating: '~2250', accent: '#ffcf6b', tagline: 'Комбинации, жертвы, двойные удары — его стихия.' },
  { id: 'ggambit', name: 'Гроссмейстер Гамбит', emoji: '🧙', levelId: 'master', rating: '~2500', accent: '#ff9f6b', tagline: 'Тонкая позиционная игра и глубокий расчёт.' },
  { id: 'arhimag', name: 'Архимаг', emoji: '🔮', levelId: 'master', rating: '~2650', accent: '#ff9f6b', tagline: 'Почти непобедим: использует малейшую неточность.' },
  { id: 'stockfishmax', name: 'Stockfish Max', emoji: '🔥', levelId: 'stockfish', rating: '3000+', accent: '#ff6b7a', tagline: 'Полная сила двигателя. Проверка на прочность.' },
];

export function personaDifficulty(persona: BotPersona): BotDifficulty {
  const level = BOT_LEVELS.find((l) => l.id === persona.levelId) ?? BOT_LEVELS[2];
  // `elo: null` on a persona means "no Elo cap" (super-noob bots are weakened by random blunders instead).
  const elo = persona.elo === null ? undefined : (persona.elo ?? level.elo);
  return {
    ...level,
    id: persona.id,
    name: persona.name,
    rating: persona.rating,
    tagline: persona.tagline,
    accent: persona.accent,
    emoji: persona.emoji,
    skill: persona.skill ?? level.skill,
    depth: persona.depth ?? level.depth,
    elo,
    blunder: persona.blunder ?? 0,
  };
}

export const DEFAULT_PERSONA = BOT_PERSONAS.find((p) => p.id === 'rokirovo4ka') ?? BOT_PERSONAS[0];

export const SITE_THEMES: Array<{ id: SiteThemeId; name: string; mode: 'dark' | 'light'; swatch: [string, string, string]; hint: string }> = [
  { id: 'emerald', name: 'Изумруд', mode: 'dark', swatch: ['#0a100e', '#c8f25a', '#2dd4bf'], hint: 'тёмная · лайм' },
  { id: 'midnight', name: 'Полночь', mode: 'dark', swatch: ['#0a1020', '#7aa2ff', '#38bdf8'], hint: 'тёмная · синяя' },
  { id: 'sunset', name: 'Закат', mode: 'dark', swatch: ['#160d0c', '#ffb454', '#ff6f91'], hint: 'тёмная · янтарь' },
  { id: 'royal', name: 'Королевская', mode: 'dark', swatch: ['#100b1c', '#d7b56d', '#a78bfa'], hint: 'тёмная · золото' },
  { id: 'neon', name: 'Неон', mode: 'dark', swatch: ['#07070f', '#22d3ee', '#ff4fd8'], hint: 'тёмная · киберпанк' },
  { id: 'paper', name: 'Бумага', mode: 'light', swatch: ['#f6f3ea', '#4f7a2a', '#0f8a7a'], hint: 'светлая · зелёная' },
  { id: 'snow', name: 'Снег', mode: 'light', swatch: ['#f4f7fb', '#2563eb', '#0891b2'], hint: 'светлая · синяя' },
  { id: 'sepia', name: 'Сепия', mode: 'light', swatch: ['#f3ead9', '#9a5b2d', '#a16207'], hint: 'светлая · тёплая' },
  { id: 'mint', name: 'Мята', mode: 'light', swatch: ['#effaf5', '#0f9d76', '#0e7490'], hint: 'светлая · мятная' },
  { id: 'lavender', name: 'Лаванда', mode: 'light', swatch: ['#f5f2fc', '#7c3aed', '#c026d3'], hint: 'светлая · сиреневая' },
];

export const SITE_THEME_IDS = SITE_THEMES.map((t) => t.id);

export const BOARD_THEMES: Array<{ id: BoardThemeId; name: string; light: string; dark: string; accent: string }> = [
  { id: 'emerald', name: 'Изумруд', light: '#e9eedc', dark: '#4f7a66', accent: '#c8f25a' },
  { id: 'graphite', name: 'Графит', light: '#dfe4ea', dark: '#5b6778', accent: '#8bd3ff' },
  { id: 'walnut', name: 'Орех', light: '#ecd5b4', dark: '#a4744d', accent: '#ffcf6b' },
  { id: 'neon', name: 'Неон', light: '#d5e7e4', dark: '#2c5e5a', accent: '#5eead4' },
  { id: 'classic', name: 'Классика', light: '#f0d9b5', dark: '#b58863', accent: '#c8f25a' },
  { id: 'blue', name: 'Синева', light: '#dee3e6', dark: '#8ca2ad', accent: '#8bd3ff' },
  { id: 'purple', name: 'Сирень', light: '#e8e1f2', dark: '#8877b5', accent: '#c4b5fd' },
  { id: 'coral', name: 'Коралл', light: '#fbe6dd', dark: '#d98b7c', accent: '#ff9f6b' },
  { id: 'sand', name: 'Песок', light: '#f6e9c9', dark: '#c9a96a', accent: '#ffcf6b' },
  { id: 'midnight', name: 'Полночь', light: '#9fb0d0', dark: '#3f4f78', accent: '#8bd3ff' },
  { id: 'ice', name: 'Лёд', light: '#eef4f8', dark: '#86a8bd', accent: '#7dd3fc' },
  { id: 'matcha', name: 'Матча', light: '#eef0d5', dark: '#8a9a56', accent: '#d9f99d' },
  { id: 'ocean', name: 'Океан', light: '#dbeafe', dark: '#2f6fae', accent: '#38bdf8' },
  { id: 'berry', name: 'Ягода', light: '#f6dbe8', dark: '#a24b7c', accent: '#f472b6' },
  { id: 'olive', name: 'Олива', light: '#e9e6c6', dark: '#6f7f3c', accent: '#a3e635' },
  { id: 'amber', name: 'Янтарь', light: '#f9e3b4', dark: '#b5772a', accent: '#fbbf24' },
];

export const BOARD_THEME_IDS = BOARD_THEMES.map((t) => t.id);

/** Звуковые наборы (синтезируются в браузере, без внешних файлов). */
export const SOUND_PACKS: Array<{ id: SoundPackId; name: string; hint: string }> = [
  { id: 'classic', name: 'Классика', hint: 'мягкие треугольные акценты' },
  { id: 'wood', name: 'Дерево', hint: 'глухие деревянные стуки' },
  { id: 'synth', name: 'Синт', hint: 'тёплые квадратные волны' },
  { id: 'cosmic', name: 'Космос', hint: 'синусоидальные переливы' },
  { id: 'arcade', name: 'Аркада', hint: '8-битные пиксельные сигналы' },
];

export const SOUND_PACK_IDS = SOUND_PACKS.map((p) => p.id);

/** Скорость перелёта фигуры при ходе (длительность анимации в мс). */
export const ANIMATION_SPEEDS: Array<{ ms: number; label: string; hint: string }> = [
  { ms: 110, label: 'Быстро', hint: 'почти мгновенно' },
  { ms: 220, label: 'Обычно', hint: 'сбалансированно' },
  { ms: 380, label: 'Плавно', hint: 'хорошо видно путь фигуры' },
  { ms: 600, label: 'Медленно', hint: 'не спеша, с расстановкой' },
];
export const ANIMATION_SPEED_IDS = ANIMATION_SPEEDS.map((s) => s.ms);

/** Режим серверного Stockfish: автопринятие, вопрос или только локальный движок. */
export const SERVER_ENGINE_MODES: Array<{ id: ServerEngineMode; name: string; hint: string }> = [
  { id: 'auto', name: 'Автоматически', hint: 'по умолчанию: ход бота и оценка тренера уходят на сервер сами, если локальный движок молчит 30 с или упал' },
  { id: 'ask', name: 'Спрашивать', hint: 'показывать баннер «Принять / Отклонить / Ждать локально»' },
  { id: 'off', name: 'Выключено', hint: 'только локальный Stockfish в браузере, сервер не используется' },
];
export const SERVER_ENGINE_MODE_IDS = SERVER_ENGINE_MODES.map((m) => m.id);

export const PIECE_SETS: Array<{ id: PieceSetId; name: string; hint: string }> = [
  { id: 'staunty', name: 'Staunty', hint: 'современный минимализм' },
  { id: 'cburnett', name: 'Классика', hint: 'канонический cburnett' },
  { id: 'merida', name: 'Мерида', hint: 'строгая классика' },
  { id: 'alpha', name: 'Альфа', hint: 'плоский и контрастный' },
  { id: 'chessnut', name: 'Орех', hint: 'резные фигуры' },
  { id: 'letter', name: 'Буквы', hint: 'для быстрого чтения' },
  { id: 'maestro', name: 'Маэстро', hint: 'элегантные тени' },
  { id: 'california', name: 'Калифорния', hint: 'тёплый ретро-стиль' },
  { id: 'cardinal', name: 'Кардинал', hint: 'смелые формы' },
  { id: 'riohacha', name: 'Риоача', hint: 'ювелирная детализация' },
  { id: 'fantasy', name: 'Фэнтези', hint: 'сказочные персонажи' },
  { id: 'horsey', name: 'Лошадки', hint: 'забавные и характерные' },
  { id: 'dubrovny', name: 'Дубровный', hint: 'лёгкие графичные' },
];

export const PIECE_SET_IDS = PIECE_SETS.map((p) => p.id);

export const SAMPLE_PGN = `[Event "Бессмертная партия"]
[Site "Лондон, Англия"]
[Date "1851.06.21"]
[White "Адольф Андерсен"]
[Black "Лионель Кизерицкий"]
[Result "1-0"]

1. e4 e5 2. f4 exf4 3. Bc4 Qh4+ 4. Kf1 b5 5. Bxb5 Nf6 6. Nf3 Qh6 7. d3 Nh5
8. Nh4 Qg5 9. Nf5 c6 10. g4 Nf6 11. Rg1 cxb5 12. h4 Qg6 13. h5 Qg5 14. Qf3 Ng8
15. Bxf4 Qf6 16. Nc3 Bc5 17. Nd5 Qxb2 18. Bd6 Bxg1 19. e5 Qxa1+ 20. Ke2 Na6
21. Nxg7+ Kd8 22. Qf6+ Nxf6 23. Be7# 1-0`;

export const BOT_PLAYER_NAME = 'Вы';
