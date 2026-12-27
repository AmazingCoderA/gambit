import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Navbar } from './components/Navbar';
import { SettingsModal } from './components/SettingsModal';
import { BOARD_THEME_IDS, PIECE_SET_IDS, SITE_THEMES, SITE_THEME_IDS } from './lib/constants';
import { analysisEngine, botEngine, type EngineStatus } from './lib/engine';
import { NavigationContext, SettingsContext, type NavigationContextValue, type SettingsContextValue } from './lib/settingsContext';
import { sound } from './lib/sounds';
import {
  DEFAULT_SETTINGS,
  clearHistory,
  loadHistory,
  loadSettings,
  removeGameFromHistory,
  saveSettings,
  type SavedGame,
} from './lib/storage';
import type { AnalysisImport, Settings, ViewName } from './types';
import { AnalysisView } from './views/AnalysisView';
import { BotGameView } from './views/BotGameView';
import { EditorView } from './views/EditorView';
import { PuzzlesView } from './views/PuzzlesView';
import { HomeView } from './views/HomeView';
import { OfflineView } from './views/OfflineView';
import { OnlineView } from './views/OnlineView';

const VIEWS: ViewName[] = ['home', 'bot', 'offline', 'online', 'puzzles', 'analysis', 'editor'];

const TITLES: Record<ViewName, string> = {
  home: 'ГАМБИТ — шахматная арена',
  bot: 'Арена ботов — ГАМБИТ',
  offline: 'Оффлайн-партия — ГАМБИТ',
  online: 'Сетевая арена — ГАМБИТ',
  puzzles: 'Задачи — ГАМБИТ',
  analysis: 'Анализ партии — ГАМБИТ',
  editor: 'Редактор доски — ГАМБИТ',
};

function viewFromHash(): ViewName {
  const raw = window.location.hash.replace(/^#\/?/, '').split(/[?&]/)[0].toLowerCase();
  return (VIEWS as string[]).includes(raw) ? (raw as ViewName) : 'home';
}

/** Settings from localStorage, optionally overridden by shareable ?theme=&board=&pieces= params. */
function initialSettings(): Settings {
  const base = loadSettings();
  try {
    const params = new URLSearchParams(window.location.search);
    const theme = params.get('theme');
    const board = params.get('board');
    const pieces = params.get('pieces');
    return {
      ...base,
      siteTheme: theme && (SITE_THEME_IDS as string[]).includes(theme) ? (theme as Settings['siteTheme']) : base.siteTheme,
      boardTheme: board && (BOARD_THEME_IDS as string[]).includes(board) ? (board as Settings['boardTheme']) : base.boardTheme,
      pieceSet: pieces && (PIECE_SET_IDS as string[]).includes(pieces) ? (pieces as Settings['pieceSet']) : base.pieceSet,
    };
  } catch {
    return base;
  }
}

export function App() {
  const [view, setView] = useState<ViewName>(() => viewFromHash());
  const [visited, setVisited] = useState<Set<ViewName>>(() => new Set<ViewName>(['home', view]));
  const [settings, setSettings] = useState<Settings>(() => initialSettings());
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [engineStatus, setEngineStatus] = useState<EngineStatus>(() => analysisEngine.getStatus());
  const [history, setHistory] = useState<SavedGame[]>(() => loadHistory());
  const [analysisImport, setAnalysisImport] = useState<AnalysisImport | null>(null);
  const importKeyRef = useRef(0);

  // Keep state in sync with browser back/forward navigation.
  useEffect(() => {
    const onHashChange = () => {
      const next = viewFromHash();
      setView(next);
      setVisited((prev) => (prev.has(next) ? prev : new Set(prev).add(next)));
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  // Reflect the selected view in the URL hash without adding history spam for the same view.
  useEffect(() => {
    window.scrollTo(0, 0);
    const desired = view === 'home' ? '#/' : `#/${view}`;
    if (window.location.hash !== desired) {
      try {
        window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${desired}`);
      } catch {
        /* history API may be unavailable in sandboxed frames */
      }
    }
    document.title = TITLES[view] ?? TITLES.home;
  }, [view]);

  const navigate = useCallback((next: ViewName) => {
    setView(next);
    setVisited((prev) => (prev.has(next) ? prev : new Set(prev).add(next)));
    try {
      window.history.pushState(null, '', next === 'home' ? '#/' : `#/${next}`);
    } catch {
      window.location.hash = next === 'home' ? '#/' : `#/${next}`;
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  // Browser back/forward after pushState only fires popstate when the hash changes.
  useEffect(() => {
    const onPopState = () => {
      const next = viewFromHash();
      setView(next);
      setVisited((prev) => (prev.has(next) ? prev : new Set(prev).add(next)));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const openAnalysis = useCallback(
    (payload: { pgn?: string; fen?: string; autoRun?: boolean }) => {
      importKeyRef.current += 1;
      setAnalysisImport({ key: importKeyRef.current, ...payload });
      navigate('analysis');
    },
    [navigate],
  );

  // ---------------------------------------------------------------- settings side effects
  useEffect(() => {
    saveSettings(settings);
    const root = document.documentElement;
    const mode = SITE_THEMES.find((theme) => theme.id === settings.siteTheme)?.mode ?? 'dark';
    root.dataset.siteTheme = settings.siteTheme;
    root.dataset.colorMode = mode;
    root.dataset.boardTheme = settings.boardTheme;
    root.dataset.pieceSet = settings.pieceSet;
    root.dataset.animations = settings.animations ? 'on' : 'off';
    root.style.setProperty('--piece-slide-ms', `${settings.animationSpeed}ms`);
    root.style.colorScheme = mode;
    const themeColor = document.querySelector('meta[name="theme-color"]');
    if (themeColor) themeColor.setAttribute('content', mode === 'light' ? '#f4f1e8' : '#080c0b');
    sound.setEnabled(settings.sound);
    sound.setPack(settings.soundPack);
  }, [settings]);

  const updateSettings = useCallback((patch: Partial<Settings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  const resetSettings = useCallback(() => {
    setSettings(DEFAULT_SETTINGS);
  }, []);

  // ---------------------------------------------------------------- engine status
  useEffect(() => {
    let latest: EngineStatus = analysisEngine.getStatus();
    const unsubA = analysisEngine.subscribe((status) => {
      latest = status;
      setEngineStatus(status);
    });
    const unsubB = botEngine.subscribe((status) => {
      // The bot worker loads lazily; show it once the analysis worker is not the limiting factor.
      if (status === 'ready' && latest === 'idle') setEngineStatus(status);
    });
    return () => {
      unsubA();
      unsubB();
    };
  }, []);

  // Warm up the analysis engine in the background so the first evaluation is instant.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void analysisEngine.init().catch(() => undefined);
    }, 150);
    return () => window.clearTimeout(timer);
  }, []);

  // ---------------------------------------------------------------- history
  const refreshHistory = useCallback(() => {
    setHistory(loadHistory());
  }, []);

  const removeHistory = useCallback((id: string) => {
    removeGameFromHistory(id);
    setHistory(loadHistory());
  }, []);

  const clearAllHistory = useCallback(() => {
    clearHistory();
    setHistory([]);
  }, []);

  const settingsValue = useMemo<SettingsContextValue>(
    () => ({ settings, updateSettings, resetSettings }),
    [settings, updateSettings, resetSettings],
  );

  const navigationValue = useMemo<NavigationContextValue>(
    () => ({ view, navigate, openAnalysis }),
    [view, navigate, openAnalysis],
  );

  return (
    <SettingsContext.Provider value={settingsValue}>
      <NavigationContext.Provider value={navigationValue}>
        <div className="app-shell">
          <div className="app-backdrop" aria-hidden="true">
            <span className="backdrop-orb orb-a" />
            <span className="backdrop-orb orb-b" />
            <span className="backdrop-orb orb-c" />
            <span className="backdrop-grid" />
          </div>

          <Navbar engineStatus={engineStatus} onOpenSettings={() => setSettingsOpen(true)} />

          <main className="app-main" id="main">
            <div className="view-slot" hidden={view !== 'home'}>
              <HomeView history={history} onRemoveHistory={removeHistory} onClearHistory={clearAllHistory} />
            </div>

            {visited.has('bot') && (
              <div className="view-slot" hidden={view !== 'bot'}>
                <BotGameView active={view === 'bot'} onHistoryChange={refreshHistory} />
              </div>
            )}

            {visited.has('offline') && (
              <div className="view-slot" hidden={view !== 'offline'}>
                <OfflineView active={view === 'offline'} onHistoryChange={refreshHistory} />
              </div>
            )}

            {visited.has('online') && (
              <div className="view-slot" hidden={view !== 'online'}>
                <OnlineView active={view === 'online'} onHistoryChange={refreshHistory} />
              </div>
            )}

            {visited.has('puzzles') && (
              <div className="view-slot" hidden={view !== 'puzzles'}>
                <PuzzlesView />
              </div>
            )}

            {visited.has('analysis') && (
              <div className="view-slot" hidden={view !== 'analysis'}>
                <AnalysisView active={view === 'analysis'} initialImport={analysisImport} />
              </div>
            )}

            {visited.has('editor') && (
              <div className="view-slot" hidden={view !== 'editor'}>
                <EditorView active={view === 'editor'} />
              </div>
            )}
          </main>

          <footer className="app-footer">
            <div className="footer-inner">
              <span>
                <b>ГАМБИТ</b> · шахматная арена
              </span>
              <span className="footer-sep" aria-hidden="true" />
              <span>Stockfish 19 Lite работает в вашем браузере</span>
              <span className="footer-sep" aria-hidden="true" />
              <span>Темы, доски и фигуры — в настройках</span>
            </div>
          </footer>

          <SettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />
        </div>
      </NavigationContext.Provider>
    </SettingsContext.Provider>
  );
}
