import { createContext, useContext } from 'react';
import type { Settings, ViewName } from '../types';

export interface SettingsContextValue {
  settings: Settings;
  updateSettings: (patch: Partial<Settings>) => void;
  resetSettings: () => void;
}

export const SettingsContext = createContext<SettingsContextValue>({
  settings: {
    siteTheme: 'emerald',
    boardTheme: 'emerald',
    pieceSet: 'staunty',
    showCoordinates: true,
    sound: true,
    soundPack: 'classic',
    animations: true,
    animationSpeed: 220,
    serverEngineMode: 'auto',
  },
  updateSettings: () => undefined,
  resetSettings: () => undefined,
});

export function useSettings() {
  return useContext(SettingsContext);
}

export interface NavigationContextValue {
  view: ViewName;
  navigate: (view: ViewName) => void;
  openAnalysis: (payload: { pgn?: string; fen?: string; autoRun?: boolean }) => void;
}

export const NavigationContext = createContext<NavigationContextValue>({
  view: 'home',
  navigate: () => undefined,
  openAnalysis: () => undefined,
});

export function useNavigation() {
  return useContext(NavigationContext);
}
