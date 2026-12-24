import React, { useEffect, useRef } from 'react';
import { ExternalLink, Film, X } from 'lucide-react';
import { getDesktopBridge } from '../core/desktopBridge';

interface TrailerModalProps {
  open: boolean;
  youtubeId: string | null;
  title: string;
  onClose: () => void;
}

const VALID_YT_ID_RE = /^[A-Za-z0-9_-]{11}$/;

export const TrailerModal: React.FC<TrailerModalProps> = ({
  open,
  youtubeId,
  title,
  onClose,
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const safeId = youtubeId && VALID_YT_ID_RE.test(youtubeId) ? youtubeId : null;

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open && safeId && !dlg.open) {
      dlg.showModal();
    } else if ((!open || !safeId) && dlg.open) {
      dlg.close();
    }
  }, [open, safeId]);

  const watchUrl = safeId ? `https://www.youtube.com/watch?v=${safeId}` : '';
  const embedUrl = safeId
    ? `https://www.youtube-nocookie.com/embed/${safeId}?autoplay=1&rel=0&modestbranding=1`
    : '';

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="vtx-trailer-dialog-title"
      {...({ closedby: 'any' } as Record<string, string>)}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) onClose();
      }}
      className="vtx-dialog w-[860px]"
    >
      <div className="flex flex-col">
        <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <Film className="w-4 h-4 shrink-0" style={{ color: 'var(--accent-light)' }} />
            <h1 id="vtx-trailer-dialog-title" className="text-sm font-bold text-white truncate">
              Trailer — {title}
            </h1>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {watchUrl && (
              <button
                type="button"
                onClick={() => void getDesktopBridge()?.app.openExternal(watchUrl)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium bg-white/10 hover:bg-white/15 text-slate-200 hover:text-white cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5" /> Open on YouTube
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg hover:bg-white/10 text-slate-400 hover:text-white cursor-pointer"
              aria-label="Close trailer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="aspect-video w-full bg-black relative">
          {open && embedUrl && (
            <iframe
              src={embedUrl}
              title={`Trailer for ${title}`}
              className="w-full h-full border-0"
              referrerPolicy="strict-origin-when-cross-origin"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
              allowFullScreen
            />
          )}
        </div>
      </div>
    </dialog>
  );
};
