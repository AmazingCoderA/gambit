import { Bot as BotIcon, Plus, Swords, X } from 'lucide-react';
import { useCallback, useRef, useState } from 'react';
import { useToast } from '../components/Toast';
import { BotBattle } from './BotBattle';
import { BotSession, type BotSessionMeta } from './BotSession';

type ArenaMode = 'me' | 'battle';

interface BotGameViewProps {
  active: boolean;
  onHistoryChange: () => void;
}

interface Session {
  id: string;
}

const MAX_SESSIONS = 6;

let sessionSeq = 0;
function newSessionId(): string {
  sessionSeq += 1;
  return `board-${Date.now().toString(36)}-${sessionSeq}`;
}

/**
 * «Арена ботов»: несколько партий с ботами одновременно. Каждая доска живёт в своей вкладке
 * и остаётся смонтированной, поэтому счёт, часы и позиция сохраняются при переключении.
 * Партии в фоне ставятся на паузу (бот и часы ждут возвращения).
 */
export function BotGameView({ active, onHistoryChange }: BotGameViewProps) {
  const toast = useToast();
  const [mode, setMode] = useState<ArenaMode>('me');
  const [sessions, setSessions] = useState<Session[]>(() => [{ id: newSessionId() }]);
  const [activeId, setActiveId] = useState<string>(() => sessions[0].id);
  const [meta, setMeta] = useState<Record<string, BotSessionMeta>>({});
  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;

  const handleMeta = useCallback((id: string, next: BotSessionMeta) => {
    setMeta((prev) => {
      const current = prev[id];
      if (
        current &&
        current.label === next.label &&
        current.emoji === next.emoji &&
        current.accent === next.accent &&
        current.status === next.status &&
        current.detail === next.detail &&
        current.moves === next.moves &&
        current.turn === next.turn
      ) {
        return prev;
      }
      return { ...prev, [id]: next };
    });
  }, []);

  const addSession = () => {
    const current = sessionsRef.current;
    if (current.length >= MAX_SESSIONS) {
      toast.info(`Можно держать открытыми до ${MAX_SESSIONS} партий. Закройте завершённую вкладку, чтобы открыть новую.`);
      return;
    }
    const id = newSessionId();
    setSessions((prev) => [...prev, { id }]);
    setActiveId(id);
  };

  const closeSession = (id: string) => {
    const current = sessionsRef.current;
    if (current.length <= 1) return;
    const index = current.findIndex((s) => s.id === id);
    const next = current.filter((s) => s.id !== id);
    setSessions(next);
    setMeta((prev) => {
      const copy = { ...prev };
      delete copy[id];
      return copy;
    });
    if (activeId === id) {
      const fallback = next[Math.min(index, next.length - 1)] ?? next[0];
      setActiveId(fallback.id);
    }
  };

  const activeIndex = Math.max(0, sessions.findIndex((s) => s.id === activeId));
  const activeMeta = meta[activeId];

  return (
    <div className="view view-bot page-enter">
      <div className="arena-mode-switch" role="tablist" aria-label="Режим арены ботов" data-testid="arena-mode">
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'me'}
          className={`arena-mode-btn ${mode === 'me' ? 'active' : ''}`}
          onClick={() => setMode('me')}
          data-testid="mode-me"
        >
          <BotIcon size={16} aria-hidden="true" />
          <span>
            <b>Я против бота</b>
            <small>до 6 партий на вкладках</small>
          </span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'battle'}
          className={`arena-mode-btn ${mode === 'battle' ? 'active' : ''}`}
          onClick={() => setMode('battle')}
          data-testid="mode-battle"
        >
          <Swords size={16} aria-hidden="true" />
          <span>
            <b>Бот против бота</b>
            <small>битва характеров</small>
          </span>
        </button>
      </div>

      {mode === 'battle' && <BotBattle active={active} onHistoryChange={onHistoryChange} />}

      <div className="arena-me-pane" hidden={mode !== 'me'}>
      <div className="board-tabs" role="tablist" aria-label="Открытые партии с ботами" data-testid="bot-tabs">
        <div className="board-tabs-scroll">
          {sessions.map((session, index) => {
            const m = meta[session.id];
            const selected = session.id === activeId;
            const turnClass = m?.status === 'finished' ? 'is-finished' : m?.turn === 'user' ? 'is-your-turn' : m?.turn === 'bot' ? 'is-bot-turn' : 'is-setup';
            return (
              <div
                key={session.id}
                className={`board-tab ${selected ? 'active' : ''} ${turnClass}`}
                style={{ ['--tab-accent' as string]: m?.accent ?? '#c8f25a' }}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  className="board-tab-main"
                  onClick={() => setActiveId(session.id)}
                  data-testid={`bot-tab-${index}`}
                  title={m ? `${m.label} · ${m.detail}` : 'Партия с ботом'}
                >
                  <span className="board-tab-avatar" aria-hidden="true">
                    {m?.emoji ?? '🤖'}
                  </span>
                  <span className="board-tab-copy">
                    <b>{m?.label ?? 'Новая партия'}</b>
                    <small>
                      {m ? `${m.detail}${m.moves > 0 ? ` · ${Math.ceil(m.moves / 2)} х.` : ''}` : 'загрузка…'}
                    </small>
                  </span>
                  {m && m.status !== 'setup' && (
                    <span className={`board-tab-dot ${m.status === 'finished' ? 'done' : m.turn === 'user' ? 'your' : 'bot'}`} aria-hidden="true" />
                  )}
                </button>
                {sessions.length > 1 && (
                  <button
                    type="button"
                    className="board-tab-close"
                    onClick={() => closeSession(session.id)}
                    aria-label={`Закрыть вкладку «${m?.label ?? 'Новая партия'}»`}
                    title="Закрыть доску"
                    data-testid={`bot-tab-close-${index}`}
                  >
                    <X size={13} />
                  </button>
                )}
              </div>
            );
          })}
        </div>
        <button type="button" className="board-tab-add" onClick={addSession} data-testid="bot-tab-add" title="Открыть ещё одну доску">
          <Plus size={15} aria-hidden="true" /> Новая партия
        </button>
      </div>

      {sessions.map((session) => (
        <div key={session.id} className="bot-session-slot" hidden={mode !== 'me' || session.id !== activeId}>
          <BotSession
            sessionId={session.id}
            active={active && mode === 'me' && session.id === activeId}
            onMeta={handleMeta}
            onHistoryChange={onHistoryChange}
          />
        </div>
      ))}
      </div>

      <span className="sr-only" aria-live="polite">
        {activeMeta ? `${activeMeta.label}: ${activeMeta.detail}. Открыто досок: ${sessions.length}. Активная — ${activeIndex + 1}.` : ''}
      </span>
    </div>
  );
}
