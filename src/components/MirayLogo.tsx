import React from 'react';

interface MirayLogoProps {
  size?: number;
  className?: string;
}

/**
 * Original minimalist MIRAY emblem combining a vinyl disc ring, geometric soundwave M, and #B9FF38 signal dot.
 */
export const MirayLogo: React.FC<MirayLogoProps> = ({ size = 36, className = '' }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 64 64"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
    className={className}
  >
    <rect width="64" height="64" rx="16" fill="#0F0F13" />
    <rect
      x="1"
      y="1"
      width="62"
      height="62"
      rx="15"
      stroke="rgba(255,255,255,0.14)"
      strokeWidth="1.5"
    />
    <circle cx="32" cy="32" r="21" stroke="rgba(255,255,255,0.14)" strokeWidth="1.4" />
    <circle cx="32" cy="32" r="14" stroke="rgba(185,255,56,0.28)" strokeWidth="1" />
    <path
      d="M18 42V22L27.5 34.5L32 28.5L36.5 34.5L46 22V42"
      stroke="#FFFFFF"
      strokeWidth="3.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <circle cx="32" cy="17.5" r="2.75" fill="#B9FF38" />
  </svg>
);
