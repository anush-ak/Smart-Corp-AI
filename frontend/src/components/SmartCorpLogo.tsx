import React from 'react';

export interface SmartCorpLogoProps {
  variant?: 'icon' | 'dark' | 'light';
  size?: number;
  showText?: boolean;
  className?: string;
}

export const SmartCorpLogo: React.FC<SmartCorpLogoProps> = ({
  variant = 'dark',
  size = 32,
  showText,
  className = '',
}) => {
  const isLightSurface = variant === 'light';
  const contrastFill = isLightSurface ? '#111318' : '#FFFFFF';
  const emeraldFill = '#10B981';
  const shouldShowText = showText ?? variant !== 'icon';

  const prismMark = (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className="shrink-0"
      aria-hidden="true"
    >
      {/* Left & bottom-left L-bar */}
      <path
        fill={contrastFill}
        d="M12.88 8.2L1.8 27.4H18.8L16.61 23.6H8.38L15.07 12L12.88 8.2Z"
      />
      {/* Right & bottom-right bar */}
      <path
        fill={emeraldFill}
        d="M16 2.8L30.2 27.4H20.65L18.46 23.6H23.62L13.81 6.6L16 2.8Z"
      />
      {/* Inner interlocking triangle */}
      <path
        fill={emeraldFill}
        d="M16 13.6L20.85 22H11.15L16 13.6Z"
      />
    </svg>
  );

  if (!shouldShowText) {
    return (
      <span
        className={`inline-flex items-center justify-center shrink-0 ${className}`}
        aria-label="SmartCorp AI"
      >
        {prismMark}
      </span>
    );
  }

  return (
    <span
      className={`inline-flex items-center gap-2.5 select-none shrink-0 ${className}`}
      aria-label="SmartCorp AI"
    >
      {prismMark}
      <span className="font-semibold tracking-tight leading-none text-base">
        <span style={{ color: contrastFill }}>SmartCorp</span>{' '}
        <span style={{ color: emeraldFill }}>AI</span>
      </span>
    </span>
  );
};
