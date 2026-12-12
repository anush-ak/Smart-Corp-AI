import React, { useId } from 'react';

export interface SmartCorpLogoProps {
  variant?: 'icon' | 'dark' | 'light';
  size?: number;
  className?: string;
}

export const SmartCorpLogo: React.FC<SmartCorpLogoProps> = ({
  variant = 'dark',
  size = 32,
  className = '',
}) => {
  const uid = useId().replace(/:/g, '');
  const tealGradId = `sc-teal-${uid}`;
  const mintGradId = `sc-mint-${uid}`;

  const usesWhiteBadge = variant === 'icon' || variant === 'dark';
  const glyphSize = usesWhiteBadge ? Math.max(18, Math.round(size * 0.72)) : size;

  const emblemSvg = (
    <svg
      width={glyphSize}
      height={glyphSize}
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className="shrink-0"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={tealGradId} x1="8" y1="5" x2="22" y2="26" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#0D9488" />
          <stop offset="100%" stopColor="#0F766E" />
        </linearGradient>
        <linearGradient id={mintGradId} x1="3" y1="25" x2="28" y2="5" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#0D9488" />
          <stop offset="55%" stopColor="#10B981" />
          <stop offset="100%" stopColor="#34D399" />
        </linearGradient>
      </defs>

      {/* Three Stepped Corporate Towers (Deep Pine #0F2924 & Rich Teal #0D9488) */}
      <path d="M5 26.5V14.2L10.8 11.8V26.5H5Z" fill="#0F2924" />
      <path d="M5 26.5V14.2L8 12.95V26.5H5Z" fill="#0D9488" />

      <path d="M11.8 26.5V6L16.3 3.8L20.4 6V26.5H11.8Z" fill="#0F2924" />
      <path d="M11.8 26.5V6L16.3 3.8V26.5H11.8Z" fill={`url(#${tealGradId})`} />

      <path d="M21.4 26.5V12L26.8 14.3V26.5H21.4Z" fill="#0F2924" />
      <path d="M21.4 26.5V12L24.2 13.2V26.5H21.4Z" fill="#0D9488" />

      {/* Crisp Architectural Base Line */}
      <path d="M3.5 26.8H28.5" stroke="#0F2924" strokeWidth="1.25" strokeLinecap="round" strokeOpacity="0.75" />

      {/* Sweeping Diagonal Mint-Green Orbital Ring */}
      <path
        d="M3.2 22.8C5.8 26.6 14.6 24.6 21.4 18C26.4 13.1 29.1 7.8 27.8 5"
        stroke={`url(#${mintGradId})`}
        strokeWidth="2.1"
        strokeLinecap="round"
      />
      <path
        d="M5.2 13.6C9.4 9.2 16 6.6 22 6.2"
        stroke="#34D399"
        strokeWidth="1.35"
        strokeLinecap="round"
        strokeOpacity="0.85"
      />

      {/* Upper-Right Four-Point AI Spark Star */}
      <path
        d="M26.2 2L27.15 4.85L30 5.8L27.15 6.75L26.2 9.6L25.25 6.75L22.4 5.8L25.25 4.85L26.2 2Z"
        fill="#34D399"
        stroke="#0D9488"
        strokeWidth="0.4"
      />
    </svg>
  );

  const badgeNode = usesWhiteBadge ? (
    <span className="bg-white rounded-lg p-1.5 flex items-center justify-center shrink-0 border border-black/10 shadow-xs">
      {emblemSvg}
    </span>
  ) : (
    <span className="bg-white rounded-lg p-1 flex items-center justify-center shrink-0 border border-[#E4E4E7] shadow-2xs">
      {emblemSvg}
    </span>
  );

  if (variant === 'icon') {
    return (
      <span className={`inline-flex items-center justify-center shrink-0 ${className}`}>
        {badgeNode}
      </span>
    );
  }

  const brandTextColor = variant === 'dark' ? '#FFFFFF' : '#0F1F1C';
  const aiTextColor = variant === 'dark' ? '#34D399' : '#0D9488';

  return (
    <span
      className={`inline-flex items-center gap-2.5 select-none shrink-0 ${className}`}
      aria-label="SmartCorp AI"
    >
      {badgeNode}
      <span className="font-semibold tracking-tight leading-none text-base">
        <span style={{ color: brandTextColor }}>SmartCorp</span>{' '}
        <span style={{ color: aiTextColor }}>AI</span>
      </span>
    </span>
  );
};
