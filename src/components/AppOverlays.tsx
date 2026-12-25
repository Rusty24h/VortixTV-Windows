import React from 'react';
import type { AutoUpdateStatus } from '../shared/types/profile';
import type { EpgReminder } from '../core/epgScheduler';
import { getDesktopBridge } from '../core/desktopBridge';

interface AppOverlaysProps {
  activeReminderBanner: { reminder: EpgReminder; countdownSec: number } | null;
  onTuneReminderNow: (rem: EpgReminder) => void;
  onDismissReminder: () => void;
  updaterStatus: AutoUpdateStatus | null;
  updateBannerDismissedVer: string;
  onDismissUpdateBanner: (key: string) => void;
  toast: string;
}

export const AppOverlays: React.FC<AppOverlaysProps> = ({
  activeReminderBanner,
  onTuneReminderNow,
  onDismissReminder,
  updaterStatus,
  updateBannerDismissedVer,
  onDismissUpdateBanner,
  toast,
}) => (
  <>
    {activeReminderBanner && (
      <div
        role="alert"
        className="fixed top-14 right-4 z-50 w-80 rounded-2xl border border-amber-400/50 bg-[#0b1022]/95 backdrop-blur-xl shadow-2xl p-3.5 space-y-2.5"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[10px] font-bold uppercase tracking-wider text-amber-300">
              Starting Soon · Auto-Tune in {activeReminderBanner.countdownSec}s
            </div>
            <div className="text-xs font-bold text-white truncate mt-0.5">
              {activeReminderBanner.reminder.programTitle}
            </div>
            <div className="text-[11px] text-slate-400 truncate">
              {activeReminderBanner.reminder.channelName}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onTuneReminderNow(activeReminderBanner.reminder)}
            className="flex-1 py-1.5 rounded-lg text-xs font-semibold text-white cursor-pointer"
            style={{ background: 'var(--accent-primary)' }}
          >
            Tune Now
          </button>
          <button
            type="button"
            onClick={onDismissReminder}
            className="px-3 py-1.5 rounded-lg text-xs text-slate-300 bg-white/10 hover:bg-white/20 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      </div>
    )}

    {updaterStatus &&
      (updaterStatus.state === 'available' || updaterStatus.state === 'downloaded') &&
      updaterStatus.availableVersion &&
      updateBannerDismissedVer !== `${updaterStatus.state}:${updaterStatus.availableVersion}` && (
        <div
          role="status"
          className="fixed bottom-14 right-4 z-50 w-80 rounded-2xl border border-emerald-400/45 bg-[#0b1022]/95 backdrop-blur-xl shadow-2xl p-3.5 space-y-2.5"
        >
          <div className="space-y-0.5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-300">
              {updaterStatus.state === 'downloaded'
                ? `Update Ready · v${updaterStatus.availableVersion}`
                : `New Update Available · v${updaterStatus.availableVersion}`}
            </div>
            <div className="text-xs text-slate-200 leading-snug">
              {updaterStatus.message || `VortixTV v${updaterStatus.availableVersion} is available.`}
            </div>
          </div>
          <div className="flex items-center gap-2">
            {updaterStatus.state === 'downloaded' ? (
              <button
                type="button"
                onClick={() => void getDesktopBridge()?.updater.install()}
                className="flex-1 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
              >
                Restart &amp; Install
              </button>
            ) : updaterStatus.supportedSelfUpdate ? (
              <button
                type="button"
                onClick={() => void getDesktopBridge()?.updater.download()}
                className="flex-1 py-1.5 rounded-lg text-xs font-semibold text-white cursor-pointer"
                style={{ background: 'var(--accent-primary)' }}
              >
                Download Now
              </button>
            ) : (
              <button
                type="button"
                onClick={() =>
                  void getDesktopBridge()?.app.openExternal(
                    updaterStatus.releaseUrl ||
                      'https://github.com/Rusty24h/VortixTV-Windows/releases'
                  )
                }
                className="flex-1 py-1.5 rounded-lg text-xs font-semibold text-white cursor-pointer"
                style={{ background: 'var(--accent-primary)' }}
              >
                Download Release
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                onDismissUpdateBanner(
                  `${updaterStatus.state}:${updaterStatus.availableVersion || ''}`
                )
              }
              className="px-3 py-1.5 rounded-lg text-xs text-slate-300 bg-white/10 hover:bg-white/20 cursor-pointer"
            >
              Later
            </button>
          </div>
        </div>
      )}

    {toast && (
      <div
        role="status"
        aria-live="polite"
        className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 max-w-md px-4 py-2 rounded-xl border vtx-panel-strong shadow-2xl text-xs font-medium text-white break-words"
      >
        {toast}
      </div>
    )}
  </>
);
