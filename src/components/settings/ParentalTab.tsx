import React, { useState } from 'react';
import { Lock, Unlock } from 'lucide-react';
import type { AppSettings } from '../../shared/types/profile';
import { getDesktopBridge } from '../../core/desktopBridge';
import {
  INPUT_CLASS,
  SettingsGroup,
  SettingsPageHeader,
  SettingsRow,
  SettingsToggleRow,
} from './SettingsPrimitives';

interface ParentalTabProps {
  settings: AppSettings;
  parentalUnlocked: boolean;
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  onRefreshSettings?: () => Promise<void>;
  onLockParentalNow?: () => void;
  onRequestParentalUnlock?: () => void;
  onStatusMessage: (msg: string) => void;
}

export const ParentalTab: React.FC<ParentalTabProps> = ({
  settings,
  parentalUnlocked,
  onUpdateSettings,
  onRefreshSettings,
  onLockParentalNow,
  onRequestParentalUnlock,
  onStatusMessage,
}) => {
  const [currentPinInput, setCurrentPinInput] = useState('');
  const [newPinInput, setNewPinInput] = useState('');
  const [confirmPinInput, setConfirmPinInput] = useState('');
  const [parentalError, setParentalError] = useState('');

  const handleSaveParentalPin = async (e: React.FormEvent) => {
    e.preventDefault();
    const bridge = getDesktopBridge();
    if (!bridge) return;
    setParentalError('');
    if (newPinInput !== confirmPinInput) {
      setParentalError('New PIN and confirmation do not match.');
      return;
    }
    const res = await bridge.parental.setPin({
      newPin: newPinInput,
      currentPin: settings.parentalPinSet ? currentPinInput : undefined,
    });
    if (!res.ok) {
      setParentalError(res.error || 'Could not update PIN.');
      return;
    }
    setCurrentPinInput('');
    setNewPinInput('');
    setConfirmPinInput('');
    await onRefreshSettings?.();
    onStatusMessage('Parental PIN saved and enabled.');
  };

  const handleDisableParental = async () => {
    const bridge = getDesktopBridge();
    if (!bridge) return;
    setParentalError('');
    const res = await bridge.parental.disable(currentPinInput);
    if (!res.ok) {
      setParentalError(res.error || 'Enter your current PIN to disable parental lock.');
      return;
    }
    setCurrentPinInput('');
    await onRefreshSettings?.();
    onStatusMessage('Parental PIN lock disabled.');
  };

  return (
    <>
      <SettingsPageHeader
        title="Parental Control & PIN Lock"
        subtitle="Adult / 18+ categories and channels are locked by default (default PIN: 0000). Change or disable your PIN anytime below."
        badge={
          <span
            className={`px-2.5 py-1 rounded-full text-[11px] font-semibold ${
              settings.parentalEnabled
                ? parentalUnlocked
                  ? 'bg-amber-500/20 text-amber-300'
                  : 'bg-emerald-500/20 text-emerald-300'
                : 'bg-white/10 text-slate-400'
            }`}
          >
            {settings.parentalEnabled
              ? parentalUnlocked
                ? 'Session Unlocked'
                : 'Active · Locked'
              : 'Disabled'}
          </span>
        }
      />

      {settings.parentalEnabled && (
        <SettingsGroup title="Session controls">
          <SettingsToggleRow
            title="Hide locked adult categories & items completely"
            description="Conceals protected items from channel lists, VOD grids, and search results while locked."
            checked={Boolean(settings.parentalHideLocked)}
            onChange={(next) => void onUpdateSettings({ parentalHideLocked: next })}
          />
          <SettingsRow
            title="Current session access"
            description={
              parentalUnlocked
                ? 'Protected categories are temporarily accessible until locked or app restart.'
                : 'Protected categories require your PIN before opening.'
            }
            action={
              parentalUnlocked ? (
                <button
                  type="button"
                  onClick={() => onLockParentalNow?.()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 cursor-pointer"
                >
                  <Lock className="w-3.5 h-3.5" /> Lock Now
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => onRequestParentalUnlock?.()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                >
                  <Unlock className="w-3.5 h-3.5" /> Unlock for Session
                </button>
              )
            }
          />
        </SettingsGroup>
      )}

      <SettingsGroup
        title={settings.parentalPinSet ? 'Change or disable Parental PIN' : 'Enable Parental PIN'}
      >
        <form onSubmit={(e) => void handleSaveParentalPin(e)} className="p-4 space-y-3">
          {settings.parentalPinSet && (
            <input
              type="password"
              inputMode="numeric"
              maxLength={8}
              value={currentPinInput}
              onChange={(e) => setCurrentPinInput(e.target.value.replace(/\D+/g, ''))}
              placeholder="Current PIN (required to change or disable)"
              className={`${INPUT_CLASS} font-mono w-full`}
            />
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <input
              type="password"
              inputMode="numeric"
              maxLength={8}
              value={newPinInput}
              onChange={(e) => setNewPinInput(e.target.value.replace(/\D+/g, ''))}
              placeholder="New PIN (4–8 digits)"
              className={`${INPUT_CLASS} font-mono`}
            />
            <input
              type="password"
              inputMode="numeric"
              maxLength={8}
              value={confirmPinInput}
              onChange={(e) => setConfirmPinInput(e.target.value.replace(/\D+/g, ''))}
              placeholder="Confirm New PIN"
              className={`${INPUT_CLASS} font-mono`}
            />
          </div>

          {parentalError && <p className="text-xs text-red-400">{parentalError}</p>}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white cursor-pointer"
              style={{ background: 'var(--accent-primary)' }}
            >
              <Lock className="w-3.5 h-3.5" />
              {settings.parentalPinSet ? 'Update PIN' : 'Set & Enable PIN'}
            </button>

            {settings.parentalPinSet && (
              <button
                type="button"
                onClick={() => void handleDisableParental()}
                className="px-3.5 py-2 rounded-xl text-xs font-medium bg-red-500/15 hover:bg-red-500/25 text-red-300 cursor-pointer"
              >
                Disable Parental Lock
              </button>
            )}
          </div>
        </form>
      </SettingsGroup>
    </>
  );
};
