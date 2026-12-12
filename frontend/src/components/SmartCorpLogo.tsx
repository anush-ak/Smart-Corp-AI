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

  const iconSvg = (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className="shrink-0"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={tealGradId} x1="8" y1="6" x2="22" y2="26" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#14B8A6" />
          <stop offset="100%" stopColor="#0D9488" />
        </linearGradient>
        <linearGradient id={mintGradId} x1="4" y1="24" x2="28" y2="7" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#0D9488" />
          <stop offset="55%" stopColor="#34D399" />
          <stop offset="100%" stopColor="#6EE7B7" />
        </linearGradient>
      </defs>

      {/* Rounded dark obsidian emblem badge */}
      <rect width="32" height="32" rx="6" fill="#0F1F1C" />
      <rect x="0.5" y="0.5" width="31" height="31" rx="5.5" stroke="#1E3A34" strokeOpacity="0.7" />

      {/* Three faceted geometric corporate towers */}
      <path d="M6.5 25V14.5L11.5 12.5V25H6.5Z" fill="#0F2924" />
      <path d="M6.5 25V14.5L9.2 13.4V25H6.5Z" fill="#0D9488" fillOpacity="0.85" />

      <path d="M12.5 25V7.5L16.5 5.5L20 7.5V25H12.5Z" fill="#0F2924" />
      <path d="M12.5 25V7.5L16.5 5.5V25H12.5Z" fill={`url(#${tealGradId})`} />

      <path d="M21 25V12.5L25.5 14.5V25H21Z" fill="#0F2924" />
      <path d="M21 25V12.5L23.4 13.5V25H21Z" fill="#0D9488" fillOpacity="0.9" />

      {/* Base datum line */}
      <path d="M5 25.2H27" stroke="#34D399" strokeWidth="1.1" strokeLinecap="round" strokeOpacity="0.55" />

      {/* Sweeping diagonal mint-green orbital ring */}
      <path
        d="M4.5 21.8C6.8 25.2 14.6 23.4 20.6 17.5C25.2 13 27.6 8.2 26.5 5.7"
        stroke={`url(#${mintGradId})`}
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <path
        d="M6.2 13.8C9.8 9.9 15.8 7.5 21.2 7.2"
        stroke="#34D399"
        strokeWidth="1.15"
        strokeLinecap="round"
        strokeOpacity="0.45"
      />

      {/* Upper-right four-point AI spark star */}
      <path
        d="M25.2 3.2L26.05 5.65L28.5 6.5L26.05 7.35L25.2 9.8L24.35 7.35L21.9 6.5L24.35 5.65L25.2 3.2Z"
        fill="#34D399"
      />
      <circle cx="25.2" cy="6.5" r="0.8" fill="#ECFDF5" />
    </svg>
  );

  if (variant === 'icon') {
    return (
      <span className={`inline-flex items-center justify-center shrink-0 ${className}`}>
        {iconSvg}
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
      {iconSvg}
      <span className="font-semibold tracking-tight leading-none text-base">
        <span style={{ color: brandTextColor }}>SmartCorp</span>{' '}
        <span style={{ color: aiTextColor }}>AI</span>
      </span>
    </span>
  );
};
