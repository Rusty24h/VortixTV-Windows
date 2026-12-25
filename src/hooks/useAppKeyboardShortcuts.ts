import { useEffect } from 'react';
import type { AppSettings } from '../shared/types/profile';
import { getDesktopBridge, type ActivePlaybackMedia, type AppNavTab } from '../core/desktopBridge';
import { resolveKeymap } from '../core/systemTools';

interface UseAppKeyboardShortcutsOptions {
  settingsRef: React.MutableRefObject<AppSettings>;
  activeMediaRef: React.MutableRefObject<ActivePlaybackMedia | null>;
  settingsOpen: boolean;
  commandPaletteOpen: boolean;
  profilePickerOpen: boolean;
  setSettings: React.Dispatch<React.SetStateAction<AppSettings>>;
  setCommandPaletteOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setEpgGridOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setChannelDrawerOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setEpisodesDrawerOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setActiveTab: React.Dispatch<React.SetStateAction<AppNavTab>>;
  showToast: (msg: string) => void;
}

export function useAppKeyboardShortcuts({
  settingsRef,
  activeMediaRef,
  settingsOpen,
  commandPaletteOpen,
  profilePickerOpen,
  setSettings,
  setCommandPaletteOpen,
  setEpgGridOpen,
  setChannelDrawerOpen,
  setEpisodesDrawerOpen,
  setActiveTab,
  showToast,
}: UseAppKeyboardShortcutsOptions) {
  useEffect(() => {
    const applyScaleStep = (nextScale: number) => {
      const clamped = Math.max(85, Math.min(150, Math.round(nextScale)));
      setSettings((s) => ({ ...s, uiScale: clamped }));
      const bridge = getDesktopBridge();
      if (bridge) {
        void bridge.profiles.updateSettings({ uiScale: clamped }).then((saved) => setSettings(saved));
      }
      showToast(`UI Scale: ${clamped}%`);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F11') {
        e.preventDefault();
        void getDesktopBridge()?.window.toggleFullscreen();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandPaletteOpen((v) => !v);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.altKey) {
        if (e.key === '=' || e.key === '+') {
          e.preventDefault();
          applyScaleStep((settingsRef.current.uiScale || 100) + 10);
          return;
        }
        if (e.key === '-' || e.key === '_') {
          e.preventDefault();
          applyScaleStep((settingsRef.current.uiScale || 100) - 10);
          return;
        }
        if (e.key === '0') {
          e.preventDefault();
          applyScaleStep(100);
          return;
        }
      }

      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (inInput || settingsOpen || commandPaletteOpen || profilePickerOpen) return;

      const km = resolveKeymap(settingsRef.current.keymap);
      const key = e.key.toLowerCase();
      if (key === km.epg && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        setEpgGridOpen((v) => !v);
      } else if (key === km.channels && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        setChannelDrawerOpen((v) => !v);
      } else if (key === km.episodes && !e.ctrlKey && !e.altKey) {
        if (activeMediaRef.current?.kind === 'series') {
          e.preventDefault();
          setEpisodesDrawerOpen((v) => !v);
        }
      } else if (key === km.multiview && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        setEpgGridOpen(false);
        setActiveTab((t) => (t === 'multiview' ? 'live' : 'multiview'));
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    settingsRef,
    activeMediaRef,
    settingsOpen,
    commandPaletteOpen,
    profilePickerOpen,
    setSettings,
    setCommandPaletteOpen,
    setEpgGridOpen,
    setChannelDrawerOpen,
    setEpisodesDrawerOpen,
    setActiveTab,
    showToast,
  ]);
}
