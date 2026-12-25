import React, { useEffect, useId, useRef } from 'react';
import { Play, RotateCcw, X } from 'lucide-react';
import { formatTimeSec } from '../core/desktopBridge';

export interface ResumePromptTarget {
  title: string;
  subtitle?: string;
  poster?: string;
  positionSec: number;
  durationSec: number;
}

interface ResumePromptModalProps {
  target: ResumePromptTarget | null;
  onResume: () => void;
  onStartOver: () => void;
  onCancel: () => void;
}

export const ResumePromptModal: React.FC<ResumePromptModalProps> = ({
  target,
  onResume,
  onStartOver,
  onCancel,
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const handledRef = useRef(false);
  const titleId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (target && !dialog.open) {
      handledRef.current = false;
      dialog.returnValue = '';
      dialog.showModal();
    } else if (!target && dialog.open) {
      handledRef.current = true;
      dialog.close();
    }
  }, [target]);

  const finishWith = (action: 'resume' | 'restart' | 'cancel') => {
    if (handledRef.current) return;
    handledRef.current = true;
    const dialog = dialogRef.current;
    if (dialog?.open) {
      dialog.close(action);
    }
    if (action === 'resume') onResume();
    else if (action === 'restart') onStartOver();
    else onCancel();
  };

  if (!target) {
    return <dialog ref={dialogRef} className="hidden" aria-labelledby={titleId} />;
  }

  const pct =
    target.durationSec > 0
      ? Math.max(2, Math.min(99, Math.round((target.positionSec / target.durationSec) * 100)))
      : 0;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        finishWith('cancel');
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) {
          finishWith('cancel');
        }
      }}
      className="vtx-dialog w-[440px] max-w-[92vw] overflow-hidden text-slate-100"
    >
      <div className="overflow-hidden">
        <div className="p-4 flex gap-3.5 items-start border-b border-white/10">
          {target.poster && (
            <img
              src={target.poster}
              alt=""
              className="w-16 h-24 rounded-lg object-cover shrink-0 bg-slate-900 border border-white/10"
            />
          )}
          <div className="flex-1 min-w-0 space-y-1">
            <div className="flex items-start justify-between gap-2">
              <h1 id={titleId} className="text-sm font-bold text-white leading-snug line-clamp-2">
                Continue Watching?
              </h1>
              <button
                type="button"
                onClick={() => finishWith('cancel')}
                className="p-1 rounded-lg hover:bg-white/10 text-slate-400 hover:text-white cursor-pointer"
                aria-label="Cancel"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs font-medium text-slate-200 truncate">{target.title}</p>
            {target.subtitle && (
              <p className="text-[11px] text-slate-400 truncate">{target.subtitle}</p>
            )}
            <div className="pt-2 space-y-1">
              <div className="flex items-center justify-between text-[11px] font-mono text-slate-400">
                <span>Stopped at {formatTimeSec(target.positionSec)}</span>
                {target.durationSec > 0 && (
                  <span>
                    {pct}% · {formatTimeSec(target.durationSec)}
                  </span>
                )}
              </div>
              <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                <div
                  className="h-full rounded-full transition-all"
                  style={{
                    width: `${pct || 35}%`,
                    background: 'var(--accent-primary)',
                  }}
                />
              </div>
            </div>
          </div>
        </div>

        <div className="p-3.5 flex items-center justify-end gap-2 bg-black/25">
          <button
            type="button"
            onClick={() => finishWith('cancel')}
            className="px-3 py-2 rounded-xl text-xs font-medium bg-white/5 hover:bg-white/10 text-slate-300 border border-white/10 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => finishWith('restart')}
            className="px-3 py-2 rounded-xl text-xs font-semibold bg-white/10 hover:bg-white/20 text-white border border-white/15 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Start Over
          </button>
          <button
            type="button"
            autoFocus
            onClick={() => finishWith('resume')}
            className="px-4 py-2 rounded-xl text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer shadow-lg"
            style={{ background: 'var(--accent-primary)' }}
          >
            <Play className="w-3.5 h-3.5 fill-white" />
            Resume ({formatTimeSec(target.positionSec)})
          </button>
        </div>
      </div>
    </dialog>
  );
};
