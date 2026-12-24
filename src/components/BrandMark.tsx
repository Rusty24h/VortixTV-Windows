import React from 'react';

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
    <span
      className="inline-flex items-center justify-center shrink-0"
      style={{ color: 'var(--accent-light)' }}
      aria-hidden="true"
    >
      <svg viewBox="0 0 28 28" width={size} height={size} fill="none">
        <rect
          x="1.5"
          y="1.5"
          width="25"
          height="25"
          rx="7"
          stroke="currentColor"
          strokeWidth="2"
          opacity="0.92"
        />
        <polygon points="10.5,8.5 20.5,14 10.5,19.5" fill="currentColor" />
      </svg>
    </span>
    {showWordmark && (
      <span className="font-bold tracking-tight text-sm text-white">
        Vortix
        <span style={{ color: 'var(--accent-light)' }}>TV</span>
      </span>
    )}
  </div>
);
