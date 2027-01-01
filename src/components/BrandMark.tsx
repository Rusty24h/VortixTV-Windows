import React from 'react';
import vortixIconUrl from '../assets/vortix-icon.png';

interface BrandMarkProps {
  size?: number;
  showWordmark?: boolean;
  className?: string;
}

export const BrandMark: React.FC<BrandMarkProps> = ({
  size = 24,
  showWordmark = true,
  className = '',
}) => (
  <div className={`inline-flex items-center gap-2 select-none ${className}`}>
    <img
      src={vortixIconUrl}
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
      draggable={false}
      className="shrink-0 object-contain drop-shadow-[0_2px_6px_rgba(56,189,248,0.28)]"
      style={{ width: size, height: size }}
    />
    {showWordmark && (
      <span className="font-bold tracking-tight text-sm text-white">
        Vortix
        <span style={{ color: 'var(--accent-light)' }}>TV</span>
      </span>
    )}
  </div>
);
