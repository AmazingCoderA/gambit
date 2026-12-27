import { Check, Eye, Music2, RotateCcw, Sparkles, Volume2, VolumeX } from 'lucide-react';
import { ANIMATION_SPEEDS, BOARD_THEMES, PIECE_SETS, SERVER_ENGINE_MODES, SITE_THEMES, SOUND_PACKS } from '../lib/constants';
import { pieceImage } from '../lib/chessUtils';
import { sound } from '../lib/sounds';
import { useSettings } from '../lib/settingsContext';
import type { Settings } from '../types';
import { Modal } from './Modal';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
}

interface ToggleRowProps {
  icon: typeof Eye;
  label: string;
  description: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}

function ToggleRow({ icon: Icon, label, description, checked, onChange }: ToggleRowProps) {
  return (
    <div className="setting-row">
      <span className="setting-icon" aria-hidden="true">
        <Icon size={18} />
      </span>
      <span className="setting-copy">
        <span className="setting-label">{label}</span>
        <span className="setting-desc">{description}</span>
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        className={`switch ${checked ? 'on' : ''}`}
        onClick={() => onChange(!checked)}
      >
        <span className="switch-thumb" />
      </button>
    </div>
  );
}

export function SettingsModal({ open, onClose }: SettingsModalProps) {
  const { settings, updateSettings, resetSettings } = useSettings();

  const set = <K extends keyof Settings>(key: K, value: Settings[K]) => updateSettings({ [key]: value } as Partial<Settings>);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Настройки"
      subtitle="Темы сайта, доски и фигур — соберите арену под себя"
      size="lg"
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={resetSettings}>
            <RotateCcw size={15} aria-hidden="true" /> Сбросить
          </button>
          <button type="button" className="btn btn-primary" onClick={onClose}>
            Готово
          </button>
        </>
      }
    >
      <section className="settings-section">
        <h3 className="section-label">Тема сайта · {SITE_THEMES.length}</h3>
        <div className="site-theme-grid">
          {SITE_THEMES.map((theme) => {
            const active = settings.siteTheme === theme.id;
            return (
              <button
                key={theme.id}
                type="button"
                className={`site-theme-card ${active ? 'active' : ''}`}
                onClick={() => set('siteTheme', theme.id)}
                aria-pressed={active}
                data-site-theme-option={theme.id}
                title={theme.hint}
              >
                <span className="site-swatch" style={{ background: theme.swatch[0] }}>
                  <i style={{ background: theme.swatch[1] }} />
                  <i style={{ background: theme.swatch[2] }} />
                  <i className="site-swatch-line" style={{ background: theme.mode === 'light' ? 'rgba(15,23,42,.35)' : 'rgba(255,255,255,.4)' }} />
                </span>
                <span className="site-theme-name">
                  <b>{theme.name}</b>
                  <small>{theme.mode === 'light' ? 'светлая' : 'тёмная'}</small>
                </span>
                {active && (
                  <span className="site-theme-check" aria-hidden="true">
                    <Check size={12} />
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </section>

      <section className="settings-section">
        <h3 className="section-label">Доска · {BOARD_THEMES.length} расцветок</h3>
        <div className="theme-grid board-theme-grid">
          {BOARD_THEMES.map((theme) => {
            const active = settings.boardTheme === theme.id;
            return (
              <button
                key={theme.id}
                type="button"
                className={`theme-card ${active ? 'active' : ''}`}
                onClick={() => set('boardTheme', theme.id)}
                aria-pressed={active}
                data-board-theme-option={theme.id}
              >
                <span className="theme-preview" style={{ ['--pv-light' as string]: theme.light, ['--pv-dark' as string]: theme.dark }}>
                  {Array.from({ length: 12 }).map((_, i) => (
                    <span key={i} style={{ background: (Math.floor(i / 3) + (i % 3)) % 2 === 0 ? theme.light : theme.dark }} />
                  ))}
                </span>
                <span className="theme-name">
                  {theme.name}
                  {active && <Check size={14} aria-hidden="true" />}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      <section className="settings-section">
        <h3 className="section-label">Набор фигур · {PIECE_SETS.length} стилей</h3>
        <div className="piece-grid">
          {PIECE_SETS.map((pieceSetOption) => {
            const active = settings.pieceSet === pieceSetOption.id;
            return (
              <button
                key={pieceSetOption.id}
                type="button"
                className={`piece-card ${active ? 'active' : ''}`}
                onClick={() => set('pieceSet', pieceSetOption.id)}
                aria-pressed={active}
                data-piece-set-option={pieceSetOption.id}
                title={pieceSetOption.hint}
              >
                <span className={`piece-preview set-${pieceSetOption.id}`}>
                  <img src={pieceImage({ color: 'w', type: 'n' }, pieceSetOption.id)} alt="" />
                  <img src={pieceImage({ color: 'b', type: 'q' }, pieceSetOption.id)} alt="" />
                  <img src={pieceImage({ color: 'w', type: 'k' }, pieceSetOption.id)} alt="" />
                </span>
                <span className="piece-name">
                  <b>{pieceSetOption.name}</b>
                  <small>{pieceSetOption.hint}</small>
                </span>
                {active && (
                  <span className="site-theme-check" aria-hidden="true">
                    <Check size={12} />
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </section>

      <section className="settings-section">
        <h3 className="section-label">Звуки · {SOUND_PACKS.length} наборов</h3>
        <div className="sound-pack-grid">
          {SOUND_PACKS.map((pack) => {
            const active = settings.soundPack === pack.id;
            return (
              <button
                key={pack.id}
                type="button"
                className={`sound-pack-card ${active ? 'active' : ''}`}
                aria-pressed={active}
                data-sound-pack-option={pack.id}
                onClick={() => {
                  set('soundPack', pack.id);
                  if (!settings.sound) set('sound', true);
                  sound.setEnabled(true);
                  sound.setPack(pack.id);
                  sound.play('move');
                  window.setTimeout(() => sound.play('capture'), 170);
                }}
              >
                <b>
                  {pack.name} {active && <Check size={13} aria-hidden="true" />}
                </b>
                <small>{pack.hint}</small>
              </button>
            );
          })}
        </div>
      </section>

      <section className="settings-section">
        <h3 className="section-label">Серверный Stockfish · резервный расчёт</h3>
        <p className="settings-section-lead">
          Если локальный движок не запустился или молчит 30 секунд, ход бота и оценку тренера может посчитать сервер (до 500 расчётов в
          очереди). В каждом запросе серверу сообщается, запущен ли ваш локальный бот.
        </p>
        <div className="sound-pack-grid">
          {SERVER_ENGINE_MODES.map((mode) => {
            const active = settings.serverEngineMode === mode.id;
            return (
              <button
                key={mode.id}
                type="button"
                className={`sound-pack-card ${active ? 'active' : ''}`}
                aria-pressed={active}
                data-server-engine-option={mode.id}
                onClick={() => set('serverEngineMode', mode.id)}
              >
                <b>
                  {mode.name} {active && <Check size={13} aria-hidden="true" />}
                </b>
                <small>{mode.hint}</small>
              </button>
            );
          })}
        </div>
      </section>

      <section className="settings-section">
        <h3 className="section-label">Игровой опыт</h3>
        <div className="settings-list">
          <ToggleRow
            icon={Eye}
            label="Координаты на доске"
            description="Вертикали и горизонтали по краям доски"
            checked={settings.showCoordinates}
            onChange={(value) => set('showCoordinates', value)}
          />
          <ToggleRow
            icon={settings.sound ? Volume2 : VolumeX}
            label="Звуки ходов"
            description="Мягкие акценты для ходов, взятий и шаха"
            checked={settings.sound}
            onChange={(value) => set('sound', value)}
          />
          <ToggleRow
            icon={Sparkles}
            label="Плавные анимации"
            description="Подсветка ходов и переходы интерфейса"
            checked={settings.animations}
            onChange={(value) => set('animations', value)}
          />
        </div>
        <div className="anim-speed-row" role="radiogroup" aria-label="Скорость передвижения фигур">
          <span className="anim-speed-label">Скорость хода фигур</span>
          <div className="anim-speed-chips">
            {ANIMATION_SPEEDS.map((speed) => {
              const active = settings.animationSpeed === speed.ms;
              return (
                <button
                  key={speed.ms}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  className={`tc-chip ${active ? 'active' : ''}`}
                  onClick={() => set('animationSpeed', speed.ms)}
                  data-animation-speed-option={speed.ms}
                  title={speed.hint}
                >
                  <Sparkles size={13} aria-hidden="true" />
                  <span>{speed.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      <div className="settings-note">
        <Music2 size={16} aria-hidden="true" />
        <span>
          Движок: <b>Stockfish 19 Lite</b> (WASM, single-thread) работает прямо в браузере — анализ не требует интернета и не отправляет ваши
          партии на сторонние серверы.
        </span>
      </div>
    </Modal>
  );
}
