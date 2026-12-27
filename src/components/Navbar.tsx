import { Bot, Home, LayoutGrid, Puzzle, ScanSearch, Settings, Users, UsersRound } from 'lucide-react';
import type { EngineStatus } from '../lib/engine';
import { useNavigation } from '../lib/settingsContext';
import type { ViewName } from '../types';
import { Logo } from './Logo';

interface NavbarProps {
  engineStatus: EngineStatus;
  onOpenSettings: () => void;
}

const NAV_ITEMS: Array<{ view: ViewName; label: string; short: string; icon: typeof Home }> = [
  { view: 'home', label: 'Главная', short: 'Главная', icon: Home },
  { view: 'bot', label: 'Боты', short: 'Боты', icon: Bot },
  { view: 'offline', label: 'Оффлайн', short: 'Оффлайн', icon: UsersRound },
  { view: 'online', label: 'Онлайн', short: 'Онлайн', icon: Users },
  { view: 'puzzles', label: 'Задачи', short: 'Задачи', icon: Puzzle },
  { view: 'analysis', label: 'Анализ', short: 'Анализ', icon: ScanSearch },
  { view: 'editor', label: 'Редактор', short: 'Редактор', icon: LayoutGrid },
];

export function Navbar({ engineStatus, onOpenSettings }: NavbarProps) {
  const { view, navigate } = useNavigation();

  const engineLabel =
    engineStatus === 'ready'
      ? 'Stockfish 19 · готов'
      : engineStatus === 'error'
        ? 'Движок не загружен'
        : 'Загрузка Stockfish…';

  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <button type="button" className="brand-btn" onClick={() => navigate('home')} aria-label="ГАМБИТ — на главную">
            <Logo />
          </button>

          <nav className="nav-links" aria-label="Основная навигация">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = view === item.view;
              return (
                <button
                  key={item.view}
                  type="button"
                  className={`nav-link ${active ? 'active' : ''}`}
                  onClick={() => navigate(item.view)}
                  aria-current={active ? 'page' : undefined}
                  data-nav={item.view}
                >
                  <Icon size={16} strokeWidth={2.1} aria-hidden="true" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="topbar-actions">
            <div className={`engine-pill engine-${engineStatus}`} title={engineLabel}>
              <span className="engine-dot" aria-hidden="true" />
              <span className="engine-pill-text">
                <b>Stockfish 19</b>
                <small>{engineStatus === 'ready' ? 'Lite · готов' : engineStatus === 'error' ? 'ошибка' : 'загрузка…'}</small>
              </span>
            </div>
            <button type="button" className="icon-btn settings-btn" onClick={onOpenSettings} aria-label="Настройки" data-testid="open-settings">
              <Settings size={19} />
            </button>
          </div>
        </div>
      </header>

      <nav className="mobile-nav" aria-label="Мобильная навигация">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = view === item.view;
          return (
            <button
              key={item.view}
              type="button"
              className={`mobile-nav-link ${active ? 'active' : ''}`}
              onClick={() => navigate(item.view)}
              aria-current={active ? 'page' : undefined}
              data-nav-mobile={item.view}
            >
              <Icon size={19} strokeWidth={2.1} aria-hidden="true" />
              <span>{item.short}</span>
            </button>
          );
        })}
      </nav>
    </>
  );
}
