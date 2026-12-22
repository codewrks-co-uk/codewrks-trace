import React from 'react';

interface TraceLogoProps {
  className?: string;
}

/**
 * Official CODEWRKS Trace chamfered geometric "T" mark.
 */
export const TraceLogo: React.FC<TraceLogoProps> = ({ className = 'size-6' }) => (
  <svg
    viewBox="0 0 100 100"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-label="CODEWRKS Trace logo"
    role="img"
  >
    {/* Top horizontal chamfered bar */}
    <polygon
      points="12,13 88,13 94,19 94,25 6,25 6,19"
      fill="currentColor"
    />
    {/* Left chamfered L-stem */}
    <polygon
      points="6,31 47,31 47,91 41,91 35,85 35,43 12,43 6,37"
      fill="currentColor"
    />
    {/* Right chamfered L-stem */}
    <polygon
      points="53,31 94,31 94,37 88,43 65,43 65,85 59,91 53,91"
      fill="currentColor"
    />
  </svg>
);
