import React from 'react';

interface MirayLogoProps {
  size?: number;
  withWordmark?: boolean;
  className?: string;
}

/**
 * MIRAY Night theatrical brand mark: tilted ivory rabbit emblem (/brand/emblem.svg)
 * optionally paired with the distressed poster wordmark (/brand/miray.svg).
 */
export const MirayLogo: React.FC<MirayLogoProps> = ({
  size = 40,
  withWordmark = false,
  className = '',
}) => (
  <span className={`inline-flex items-center gap-2 ${className}`}>
    <img
      src="/brand/emblem.svg"
      alt=""
      aria-hidden="true"
      width={size}
      height={Math.round(size * 0.96)}
      className="shrink-0 -rotate-[8deg] select-none"
      style={{ width: size, height: 'auto' }}
    />
    {withWordmark && (
      <img
        src="/brand/miray.svg"
        alt="MIRAY"
        width={96}
        height={28}
        className="h-auto w-[76px] sm:w-[96px] shrink-0 select-none"
      />
    )}
  </span>
);
