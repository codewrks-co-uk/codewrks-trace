import React from 'react';

interface CodewrksLogoProps {
  className?: string;
}

/**
 * Official unmodified CODEWRKS Monolith emblem (1:1 aspect ratio, transparent see-through background).
 */
export const CodewrksLogo: React.FC<CodewrksLogoProps> = ({ className = 'size-11' }) => (
  <div className={`inline-flex items-center justify-center overflow-visible bg-transparent ${className}`}>
    <img
      src="/codewrks-monolith.svg"
      alt="CODEWRKS Monolith logo"
      className="w-full h-full scale-125 select-none object-contain bg-transparent [filter:drop-shadow(0_1px_2.5px_rgba(0,0,0,0.32))]"
      draggable={false}
    />
  </div>
);
