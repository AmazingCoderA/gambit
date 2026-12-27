import {
  ArrowRight,
  Bot,
  Clock3,
  Cpu,
  Gauge,
  Globe2,
  LayoutGrid,
  LineChart,
  Play,
  Puzzle,
  ScanSearch,
  ShieldCheck,
  Sparkles,
  Swords,
  Trash2,
  Trophy,
  Users,
  UsersRound,
} from 'lucide-react';
import { useState } from 'react';
import { Board } from '../components/Board';
import { ConfirmModal } from '../components/Modal';
import { useToast } from '../components/Toast';
import { BOT_PERSONAS, SAMPLE_PGN } from '../lib/constants';
import { useNavigation, useSettings } from '../lib/settingsContext';
import type { SavedGame } from '../lib/storage';

interface HomeViewProps {
  history: SavedGame[];
  onRemoveHistory: (id: string) => void;
  onClearHistory: () => void;
}

const HERO_FEN = 'r1bq1rk1/ppp2ppp/2np1n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 4 8';

const MODES = [
  {
    id: 'bot',
    tone: 'lime',
    icon: Bot,
    eyebrow: 'Арена ботов',
    title: 'Игра с ботом',
    text: 'Шестнадцать характеров — от супер-нубов Чайника и Нубика до полной силы Stockfish 19. Открывайте несколько досок сразу: партии в фоне ждут возвращения.',
    tags: [`${BOT_PERSONAS.length} соперников`, 'Несколько досок', 'Подсказки и тренер'],
    cta: 'Начать партию',
  },
  {
    id: 'offline',
    tone: 'sky',
    icon: UsersRound,
    eyebrow: 'Оффлайн',
    title: 'Партия по очереди',
    text: 'Играйте вдвоём за одним устройством: доска сама переворачивается к тому, чей ход, а партию можно отменить, сохранить и отправить в разбор.',
    tags: ['Hot-seat на одном экране', 'Автоповорот доски', 'Без интернета'],
    cta: 'Играть вдвоём',
  },
  {
    id: 'online',
    tone: 'teal',
    icon: Globe2,
    eyebrow: 'Мультиплеер',
    title: 'Сетевая арена',
    text: 'Найдите соперника через быстрый поиск или создайте стол и позовите друга: локальная сеть, белый IP, пароль, чат, часы и реванш.',
    tags: ['Быстрый поиск', 'LAN и белый IP', 'Пароль и чат'],
    cta: 'Найти игру',
  },
  {
    id: 'puzzles',
    tone: 'violet',
    icon: Puzzle,
    eyebrow: 'Тренажёр',
    title: 'Шахматные задачи',
    text: 'Маты в один и два хода и тактические удары: играйте белыми, соперник отвечает сам, а подсказка покажет стрелкой нужный ход. Прогресс сохраняется.',
    tags: ['Мат в 1 и в 2', 'Тактические вилки', 'Подсказки и прогресс'],
    cta: 'Решать задачи',
  },
  {
    id: 'editor',
    tone: 'rose',
    icon: LayoutGrid,
    eyebrow: 'Конструктор',
    title: 'Редактор доски',
    text: 'Расставьте фигуры как угодно, задайте очередь хода, рокировки и взятие на проходе — и отправьте позицию в анализ Stockfish одним нажатием.',
    tags: ['Свободная расстановка', 'FEN туда и обратно', 'Передать в анализ'],
    cta: 'Открыть редактор',
  },
  {
    id: 'analysis',
    tone: 'amber',
    icon: ScanSearch,
    eyebrow: 'Лаборатория',
    title: 'Глубокий анализ',
    text: 'Загрузите PGN или FEN — Stockfish оценит каждый ход, найдёт неточности, ошибки и зевки, посчитает точность и построит график партии.',
    tags: ['Точность игроков', 'Ошибки и зевки', 'График оценки'],
    cta: 'Разобрать партию',
  },
] as const;

function formatDate(timestamp: number): string {
  try {
    return new Date(timestamp).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
  } catch {
    return '';
  }
}

export function HomeView({ history, onRemoveHistory, onClearHistory }: HomeViewProps) {
  const { navigate, openAnalysis } = useNavigation();
  const { settings } = useSettings();
  const toast = useToast();
  const [confirmClear, setConfirmClear] = useState(false);

  const openMode = (mode: (typeof MODES)[number]['id']) => {
    if (mode === 'analysis') openAnalysis({ pgn: SAMPLE_PGN, autoRun: false });
    else navigate(mode);
  };

  const analyzeSaved = (game: SavedGame) => {
    if (!game.pgn) {
      toast.error('У этой партии нет PGN для разбора');
      return;
    }
    openAnalysis({ pgn: game.pgn, autoRun: true });
  };

  return (
    <div className="view view-home page-enter">
      <section className="hero">
        <div className="hero-copy">
          <span className="eyebrow">
            <Sparkles size={14} aria-hidden="true" /> Шахматы нового уровня
          </span>
          <h1 className="hero-title">
            Ход за <span className="text-gradient">тобой.</span>
          </h1>
          <p className="hero-lead">
            ГАМБИТ — это мощный движок Stockfish, глубокий разбор каждой партии и живые дуэли по сети. Всё в одном месте: играйте, учитесь и
            побеждайте.
          </p>
          <div className="hero-actions">
            <button type="button" className="btn btn-primary btn-xl" onClick={() => navigate('bot')} data-testid="hero-play-bot">
              <Swords size={20} aria-hidden="true" /> Играть с ботом
            </button>
            <button type="button" className="btn btn-secondary btn-xl" onClick={() => navigate('online')} data-testid="hero-online">
              <Globe2 size={19} aria-hidden="true" /> Сетевая партия
            </button>
          </div>
          <div className="hero-stats">
            <div>
              <strong>{BOT_PERSONAS.length}</strong>
              <span>ботов, битва ботов и 6 досок сразу</span>
            </div>
            <div>
              <strong>10</strong>
              <span>тем сайта · 16 досок · 13 наборов фигур · 5 звуков</span>
            </div>
            <div>
              <strong>LAN / IP</strong>
              <span>по сети или быстрый поиск</span>
            </div>
          </div>
        </div>

        <div className="hero-visual" aria-hidden="true">
          <div className="hero-glow" />
          <div className="hero-board">
            <Board
              fen={HERO_FEN}
              orientation="w"
              interactive={false}
              arrows={[{ from: 'f3', to: 'g5', color: 'var(--lime)', width: 17 }]}
              showCoordinates={false}
              className="hero-board-inner"
            />
          </div>
          <div className="hero-float float-eval">
            <span className="float-label">Оценка Stockfish</span>
            <div className="float-eval-row">
              <b>+1.4</b>
              <span className="float-bar">
                <i style={{ width: '68%' }} />
              </span>
            </div>
          </div>
          <div className="hero-float float-best">
            <span className="float-icon">
              <Sparkles size={16} />
            </span>
            <div>
              <span className="float-label">Лучший ход</span>
              <b>Кf3–g5!</b>
            </div>
          </div>
          <div className="hero-float float-acc">
            <span className="float-icon amber">
              <Gauge size={16} />
            </span>
            <div>
              <span className="float-label">Точность партии</span>
              <b>94%</b>
            </div>
          </div>
        </div>
      </section>

      <section className="modes-section">
        <div className="section-head">
          <div>
            <span className="eyebrow">Режимы</span>
            <h2>Выберите, как провести партию</h2>
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => navigate('analysis')}>
            Открыть лабораторию <ArrowRight size={15} aria-hidden="true" />
          </button>
        </div>
        <div className="modes-grid">
          {MODES.map((mode) => {
            const Icon = mode.icon;
            return (
              <article key={mode.id} className={`mode-card mode-${mode.tone}`} data-mode={mode.id}>
                <div className="mode-top">
                  <span className="mode-icon">
                    <Icon size={24} aria-hidden="true" />
                  </span>
                  <span className="mode-eyebrow">{mode.eyebrow}</span>
                </div>
                <h3>{mode.title}</h3>
                <p>{mode.text}</p>
                <ul className="mode-tags">
                  {mode.tags.map((tag) => (
                    <li key={tag}>{tag}</li>
                  ))}
                </ul>
                <button type="button" className="mode-cta" onClick={() => openMode(mode.id)} data-testid={`mode-${mode.id}`}>
                  <Play size={15} aria-hidden="true" /> {mode.cta}
                  <ArrowRight size={16} className="mode-arrow" aria-hidden="true" />
                </button>
              </article>
            );
          })}
        </div>
      </section>

      <section className="steps-strip panel">
        <div className="step-item">
          <span className="step-badge">01</span>
          <div>
            <b>Выберите соперника</b>
            <p>Бот любой силы или живой игрок по сети — с часами и паролем на стол.</p>
          </div>
        </div>
        <div className="step-item">
          <span className="step-badge">02</span>
          <div>
            <b>Сыграйте партию</b>
            <p>Удобная доска, плавные анимации, подсказки, чат и защита от нечестных ходов на сервере.</p>
          </div>
        </div>
        <div className="step-item">
          <span className="step-badge">03</span>
          <div>
            <b>Разберите каждый ход</b>
            <p>Точность, ошибки, зевки, график оценки и лучшие продолжения от Stockfish.</p>
          </div>
        </div>
      </section>

      <section className="feature-strip">
        <div className="feature-item">
          <Cpu size={19} aria-hidden="true" />
          <div>
            <b>Stockfish 19 в браузере</b>
            <span>Анализ работает локально и не отправляет партии третьим лицам.</span>
          </div>
        </div>
        <div className="feature-item">
          <ShieldCheck size={19} aria-hidden="true" />
          <div>
            <b>Честная игра</b>
            <span>Ходы, часы и результат онлайн-партий проверяет сервер.</span>
          </div>
        </div>
        <div className="feature-item">
          <LineChart size={19} aria-hidden="true" />
          <div>
            <b>Наглядный прогресс</b>
            <span>История партий и разбор показывают, где вы растёте.</span>
          </div>
        </div>
      </section>

      <section className="history-section">
        <div className="section-head">
          <div>
            <span className="eyebrow">Ваша история</span>
            <h2>Последние партии</h2>
          </div>
          {history.length > 0 && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConfirmClear(true)}>
              <Trash2 size={15} aria-hidden="true" /> Очистить историю
            </button>
          )}
        </div>

        {history.length === 0 ? (
          <div className="history-empty panel">
            <span className="history-empty-icon" aria-hidden="true">
              <Trophy size={26} />
            </span>
            <div>
              <b>Здесь появятся ваши партии</b>
              <p>Сыграйте с ботом или по сети — сохраним результат и PGN, чтобы вы могли вернуться к разбору в любой момент.</p>
            </div>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => navigate('bot')}>
              <Bot size={16} aria-hidden="true" /> Сыграть первую партию
            </button>
          </div>
        ) : (
          <div className="history-list" data-testid="history-list">
            {history.map((game) => {
              const ModeIcon = game.mode === 'bot' ? Bot : game.mode === 'online' ? Users : game.mode === 'offline' ? UsersRound : ScanSearch;
              const moves = Math.ceil(game.moves / 2);
              return (
                <article key={game.id} className={`history-row result-${game.result}`}>
                  <span className="history-mode-icon" aria-hidden="true">
                    <ModeIcon size={19} />
                  </span>
                  <div className="history-main">
                    <div className="history-title">
                      <b>{game.mode === 'bot' || game.mode === 'online' ? `Против ${game.opponent}` : game.opponent}</b>
                      <span className={`result-tag tag-${game.result}`}>{game.resultLabel}</span>
                      <span className="mode-tag">{game.mode === 'bot' ? 'с ботом' : game.mode === 'online' ? 'по сети' : game.mode === 'offline' ? 'оффлайн' : 'разбор'}</span>
                    </div>
                    <div className="history-meta">
                      <span>
                        <Clock3 size={13} aria-hidden="true" /> {formatDate(game.date)}
                      </span>
                      <span>·</span>
                      <span>{moves} {moves === 1 ? 'ход' : moves < 5 ? 'хода' : 'ходов'}</span>
                      <span>·</span>
                      <span>{game.detail}</span>
                    </div>
                  </div>
                  <div className="history-actions">
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => analyzeSaved(game)} data-testid={`history-analyze-${game.id}`}>
                      <ScanSearch size={15} aria-hidden="true" /> Разбор
                    </button>
                    <button
                      type="button"
                      className="icon-btn danger-ghost"
                      onClick={() => {
                        onRemoveHistory(game.id);
                        toast.info('Партия удалена из истории');
                      }}
                      aria-label="Удалить партию из истории"
                      title="Удалить из истории"
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <ConfirmModal
        open={confirmClear}
        title="Очистить историю?"
        message="Все сохранённые партии будут удалены с этого устройства. Это действие нельзя отменить."
        confirmLabel="Очистить"
        tone="danger"
        onConfirm={() => {
          onClearHistory();
          setConfirmClear(false);
          toast.info('История очищена');
        }}
        onCancel={() => setConfirmClear(false)}
      />
    </div>
  );
}
