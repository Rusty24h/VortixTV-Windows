import React, { useEffect, useRef, useState } from 'react';
import { Check, ExternalLink, Sparkles } from 'lucide-react';
import type { TraktDeviceAuthStart } from '../../shared/types/media';
import type { AppSettings } from '../../shared/types/profile';
import { getDesktopBridge } from '../../core/desktopBridge';
import {
  INPUT_CLASS,
  SettingsGroup,
  SettingsPageHeader,
  SettingsRow,
  SettingsToggleRow,
} from './SettingsPrimitives';

interface IntegrationsTabProps {
  settings: AppSettings;
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  onRefreshSettings?: () => Promise<void>;
  onStatusMessage: (msg: string) => void;
}

export const IntegrationsTab: React.FC<IntegrationsTabProps> = ({
  settings,
  onUpdateSettings,
  onRefreshSettings,
  onStatusMessage,
}) => {
  const [tmdbKeyInput, setTmdbKeyInput] = useState(settings.tmdbApiKey || '');
  const [tmdbTesting, setTmdbTesting] = useState(false);
  const [tmdbStatus, setTmdbStatus] = useState('');
  const [traktClientIdInput, setTraktClientIdInput] = useState(settings.traktClientId || '');
  const [traktClientSecretInput, setTraktClientSecretInput] = useState(
    settings.traktClientSecret || ''
  );
  const [traktAuthCode, setTraktAuthCode] = useState<TraktDeviceAuthStart | null>(null);
  const [traktStatus, setTraktStatus] = useState('');
  const traktPollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    setTmdbKeyInput(settings.tmdbApiKey || '');
    setTraktClientIdInput(settings.traktClientId || '');
    setTraktClientSecretInput(settings.traktClientSecret || '');
  }, [settings.tmdbApiKey, settings.traktClientId, settings.traktClientSecret]);

  useEffect(() => {
    return () => {
      if (traktPollTimerRef.current) {
        clearInterval(traktPollTimerRef.current);
        traktPollTimerRef.current = null;
      }
    };
  }, []);

  const handleSaveTmdbKey = async () => {
    await onUpdateSettings({ tmdbApiKey: tmdbKeyInput.trim() || undefined });
    setTmdbStatus(tmdbKeyInput.trim() ? 'TMDB API key saved.' : 'TMDB API key cleared.');
    onStatusMessage('Updated TMDB configuration.');
  };

  const handleTestTmdbKey = async () => {
    const bridge = getDesktopBridge();
    if (!bridge || !tmdbKeyInput.trim()) {
      setTmdbStatus('Enter a TMDB v3 API key or v4 Read Access Token first.');
      return;
    }
    setTmdbTesting(true);
    setTmdbStatus('Testing TMDB key…');
    try {
      const res = await bridge.metadata.testTmdbKey(tmdbKeyInput.trim());
      setTmdbStatus(
        res.ok ? 'TMDB key verified successfully!' : `Verification failed: ${res.error}`
      );
    } finally {
      setTmdbTesting(false);
    }
  };

  const handleStartTraktAuth = async () => {
    const bridge = getDesktopBridge();
    const cid = traktClientIdInput.trim();
    const csec = traktClientSecretInput.trim();
    if (!bridge || !cid) {
      setTraktStatus('Enter your Trakt Client ID first.');
      return;
    }
    setTraktStatus('Requesting Trakt activation code…');
    try {
      const started = await bridge.trakt.startDeviceAuth(cid);
      setTraktAuthCode(started);
      setTraktStatus(`Enter code ${started.userCode} at ${started.verificationUrl}`);
      if (traktPollTimerRef.current) clearInterval(traktPollTimerRef.current);
      const intervalMs = Math.max(4000, (started.interval || 5) * 1000);
      traktPollTimerRef.current = setInterval(() => {
        void bridge.trakt
          .pollDeviceAuth({
            clientId: cid,
            clientSecret: csec || undefined,
            deviceCode: started.deviceCode,
          })
          .then(async (poll) => {
            if (poll.status === 'authorized') {
              if (traktPollTimerRef.current) {
                clearInterval(traktPollTimerRef.current);
                traktPollTimerRef.current = null;
              }
              setTraktAuthCode(null);
              await onRefreshSettings?.();
              setTraktStatus(`Connected Trakt as @${poll.username || 'user'}!`);
              onStatusMessage('Trakt.tv connected.');
            } else if (
              poll.status === 'expired' ||
              poll.status === 'denied' ||
              poll.status === 'error'
            ) {
              if (traktPollTimerRef.current) {
                clearInterval(traktPollTimerRef.current);
                traktPollTimerRef.current = null;
              }
              setTraktAuthCode(null);
              setTraktStatus(poll.error || `Trakt auth ${poll.status}.`);
            }
          })
          .catch(() => undefined);
      }, intervalMs);
    } catch (err) {
      setTraktStatus(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDisconnectTrakt = async () => {
    const bridge = getDesktopBridge();
    if (!bridge) return;
    await bridge.trakt.disconnect();
    await onRefreshSettings?.();
    setTraktAuthCode(null);
    setTraktStatus('Trakt account disconnected.');
  };

  return (
    <>
      <SettingsPageHeader
        title="Metadata & Trakt"
        subtitle="Enrich Movies & Series with TMDB artwork and trailers, and sync watch progress with Trakt.tv."
      />

      <SettingsGroup title="TMDB Rich Metadata & Trailers">
        <div className="p-4 space-y-3">
          <div className="flex items-start justify-between gap-3">
            <p className="text-xs text-slate-400 leading-relaxed">
              Enrich Movies &amp; Series with HD backdrops, cast photos, ratings, taglines, and
              official YouTube trailers. Supports both TMDB v3 API keys and v4 Read Access Tokens.
            </p>
            <button
              type="button"
              onClick={() =>
                void getDesktopBridge()?.app.openExternal('https://www.themoviedb.org/settings/api')
              }
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] bg-white/10 hover:bg-white/15 text-slate-200 shrink-0 cursor-pointer"
            >
              <ExternalLink className="w-3 h-3" /> Get Free Key
            </button>
          </div>

          <input
            type="password"
            value={tmdbKeyInput}
            onChange={(e) => setTmdbKeyInput(e.target.value)}
            placeholder="TMDB v3 API Key or v4 Bearer Token"
            className={`${INPUT_CLASS} font-mono w-full`}
          />

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleSaveTmdbKey()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-white cursor-pointer"
              style={{ background: 'var(--accent-primary)' }}
            >
              <Check className="w-3.5 h-3.5" /> Save TMDB Key
            </button>
            <button
              type="button"
              disabled={tmdbTesting}
              onClick={() => void handleTestTmdbKey()}
              className="px-3.5 py-2 rounded-xl text-xs font-medium bg-white/10 hover:bg-white/15 text-slate-200 disabled:opacity-50 cursor-pointer"
            >
              {tmdbTesting ? 'Testing…' : 'Test Key'}
            </button>
            {tmdbStatus && <span className="text-xs text-slate-300">{tmdbStatus}</span>}
          </div>
        </div>
      </SettingsGroup>

      <SettingsGroup title="Trakt.tv Scrobbling & Watchlist">
        <div className="p-4 space-y-3">
          <div className="flex items-start justify-between gap-3">
            <p className="text-xs text-slate-400 leading-relaxed">
              Automatically scrobble movies and episodes as you watch, mark titles watched, and
              sync to your Trakt Watchlist via Device Auth.
            </p>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() =>
                  void getDesktopBridge()?.app.openExternal('https://developer.trakt.tv/apps')
                }
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] bg-white/10 hover:bg-white/15 text-slate-200 cursor-pointer"
              >
                <ExternalLink className="w-3 h-3" /> Developer Apps
              </button>
              <span
                className={`px-2.5 py-1 rounded-full text-[11px] font-semibold ${
                  settings.traktToken
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : 'bg-white/10 text-slate-400'
                }`}
              >
                {settings.traktToken ? `Connected (@${settings.traktUser || 'user'})` : 'Not Connected'}
              </span>
            </div>
          </div>

          {!settings.traktToken && (
            <div className="space-y-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  type="text"
                  value={traktClientIdInput}
                  onChange={(e) => setTraktClientIdInput(e.target.value)}
                  placeholder="Trakt Client ID"
                  className={`${INPUT_CLASS} font-mono`}
                />
                <input
                  type="password"
                  value={traktClientSecretInput}
                  onChange={(e) => setTraktClientSecretInput(e.target.value)}
                  placeholder="Trakt Client Secret (optional for PKCE apps)"
                  className={`${INPUT_CLASS} font-mono`}
                />
              </div>

              {traktAuthCode ? (
                <div className="p-3.5 rounded-xl bg-black/40 border border-white/15 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-[11px] text-slate-400">
                      Enter this activation code at {traktAuthCode.verificationUrl}:
                    </div>
                    <div className="text-lg font-mono font-bold tracking-widest text-white mt-0.5">
                      {traktAuthCode.userCode}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      void getDesktopBridge()?.app.openExternal(traktAuthCode.verificationUrl)
                    }
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-white cursor-pointer"
                    style={{ background: 'var(--accent-primary)' }}
                  >
                    <ExternalLink className="w-3.5 h-3.5" /> Open trakt.tv/activate
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleStartTraktAuth()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white cursor-pointer"
                  style={{ background: 'var(--accent-primary)' }}
                >
                  <Sparkles className="w-3.5 h-3.5" /> Connect Trakt Account
                </button>
              )}
            </div>
          )}

          {traktStatus && <p className="text-xs text-slate-300">{traktStatus}</p>}
        </div>

        {settings.traktToken && (
          <>
            <SettingsToggleRow
              title="Auto-scrobble Movies & Series playback"
              description="Send playback start, pause, and completion updates to Trakt.tv automatically."
              checked={Boolean(settings.traktScrobbleEnabled)}
              onChange={(next) => void onUpdateSettings({ traktScrobbleEnabled: next })}
            />
            <SettingsRow
              title="Connected Trakt Account"
              description={`Signed in as @${settings.traktUser || 'user'}`}
              action={
                <button
                  type="button"
                  onClick={() => void handleDisconnectTrakt()}
                  className="px-3.5 py-1.5 rounded-xl text-xs font-medium bg-red-500/15 hover:bg-red-500/25 text-red-300 cursor-pointer"
                >
                  Disconnect Trakt
                </button>
              }
            />
          </>
        )}
      </SettingsGroup>
    </>
  );
};
