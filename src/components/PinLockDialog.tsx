import React, { useEffect, useRef, useState } from 'react';
import { Lock, ShieldAlert, X } from 'lucide-react';

interface PinLockDialogProps {
  open: boolean;
  title?: string;
  description?: string;
  onCancel: () => void;
  onVerify: (pin: string) => Promise<boolean>;
}

export const PinLockDialog: React.FC<PinLockDialogProps> = ({
  open,
  title = 'Parental Control PIN Required',
  description = 'Enter your 4–8 digit parental PIN (default: 0000) to unlock restricted channels and categories for this session.',
  onCancel,
  onVerify,
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [verifying, setVerifying] = useState(false);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open && !dlg.open) {
      setPin('');
      setError('');
      setVerifying(false);
      dlg.showModal();
      setTimeout(() => inputRef.current?.focus(), 15);
    } else if (!open && dlg.open) {
      dlg.close();
    }
  }, [open]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = pin.trim();
    if (!clean) {
      setError('Enter your PIN.');
      return;
    }
    setVerifying(true);
    setError('');
    try {
      const ok = await onVerify(clean);
      if (!ok) {
        setError('Incorrect PIN. Please try again.');
        setPin('');
        inputRef.current?.focus();
      }
    } finally {
      setVerifying(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="vtx-pin-dialog-title"
      {...({ closedby: 'any' } as Record<string, string>)}
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) onCancel();
      }}
      className="vtx-dialog w-[400px]"
    >
      {open && (
      <form onSubmit={(e) => void handleSubmit(e)} className="p-5 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div
              className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
              style={{
                background: 'var(--accent-surface)',
                border: '1px solid var(--accent-border)',
              }}
            >
              <Lock className="w-4 h-4" style={{ color: 'var(--accent-light)' }} />
            </div>
            <div>
              <h1 id="vtx-pin-dialog-title" className="text-sm font-bold text-white">
                {title}
              </h1>
              <p className="text-[11px] text-slate-400 mt-0.5 leading-snug">{description}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="p-1 rounded-lg hover:bg-white/10 text-slate-400 hover:text-white cursor-pointer"
            aria-label="Close PIN dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="vtx-parental-pin-input" className="sr-only">
            Parental Control PIN
          </label>
          <input
            id="vtx-parental-pin-input"
            ref={inputRef}
            type="password"
            inputMode="numeric"
            autoComplete="off"
            maxLength={8}
            value={pin}
            onChange={(e) => {
              setPin(e.target.value.replace(/\D+/g, ''));
              if (error) setError('');
            }}
            placeholder="••••"
            className="w-full px-4 py-2.5 rounded-xl text-center text-lg tracking-[0.45em] font-mono bg-black/40 border border-white/15 text-white focus:outline-none focus:border-blue-400"
          />
          <div className="min-h-[18px] flex items-center gap-1.5 text-xs text-red-400">
            {error && (
              <>
                <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                <span>{error}</span>
              </>
            )}
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onCancel}
            className="px-3.5 py-1.5 rounded-xl text-xs font-medium bg-white/5 hover:bg-white/10 text-slate-300 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={verifying || pin.length < 4}
            className="px-4 py-1.5 rounded-xl text-xs font-semibold text-white disabled:opacity-45 cursor-pointer"
            style={{ background: 'var(--accent-primary)' }}
          >
            {verifying ? 'Verifying…' : 'Unlock Session'}
          </button>
        </div>
      </form>
      )}
    </dialog>
  );
};
