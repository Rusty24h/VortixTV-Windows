import React from 'react';
import type { SubtitlePositionKind } from '../../shared/types/profile';

interface PlayerSubtitleOverlayProps {
  primaryText: string;
  secondaryText: string;
  position?: SubtitlePositionKind;
  cueStyle: React.CSSProperties;
}

export const PlayerSubtitleOverlay: React.FC<PlayerSubtitleOverlayProps> = ({
  primaryText,
  secondaryText,
  position,
  cueStyle,
}) => {
  if (!primaryText && !secondaryText) return null;

  return (
    <div
      data-subtitle-overlay="true"
      className={`absolute inset-x-6 z-20 flex flex-col items-center pointer-events-none gap-1.5 ${
        position === 'top' ? 'top-16' : position === 'raised' ? 'bottom-28' : 'bottom-16'
      }`}
    >
      {secondaryText && (
        <div
          dir="auto"
          className="px-3 py-1 rounded-md text-center whitespace-pre-line max-w-[85%] leading-snug opacity-95"
          style={{ ...cueStyle, fontSize: '0.95rem' }}
        >
          {secondaryText}
        </div>
      )}
      {primaryText && (
        <div
          dir="auto"
          className="px-3.5 py-1 rounded-md text-center whitespace-pre-line max-w-[85%] leading-snug"
          style={cueStyle}
        >
          {primaryText}
        </div>
      )}
    </div>
  );
};
