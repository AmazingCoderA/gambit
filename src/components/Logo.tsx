import { useId } from 'react';

export function Logo({ compact = false }: { compact?: boolean }) {
  const id = useId().replace(/:/g, '');
  return (
    <span className={`brand ${compact ? 'brand-compact' : ''}`} aria-label="ГАМБИТ">
      <span className="brand-mark" aria-hidden="true">
        <svg viewBox="0 0 48 48" role="img">
          <defs>
            <linearGradient id={`lg-${id}`} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#d4ff6a" />
              <stop offset="1" stopColor="#28c9a6" />
            </linearGradient>
          </defs>
          <rect x="1" y="1" width="46" height="46" rx="14" fill="rgba(200,242,90,0.08)" stroke="rgba(200,242,90,0.28)" />
          <path
            d="M14.5 36.5h19v-4.6h-7.2V22c0-3.7-1.5-6-4.4-6l4.5-6.7-4.6-1.5-3 6-5.2-3-2.2 5.2 6.7 3c-2.9 2.2-3.7 5.8-3.7 10.3v2.6h-6.4v4.6h6.5z"
            fill={`url(#lg-${id})`}
          />
          <circle cx="36.5" cy="11.5" r="3.2" fill="#f5b84b" />
        </svg>
      </span>
      {!compact && (
        <span className="brand-text">
          <span className="brand-name">ГАМБИТ</span>
          <span className="brand-sub">шахматная арена</span>
        </span>
      )}
    </span>
  );
}
