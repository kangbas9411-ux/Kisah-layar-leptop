import React from 'react';

interface IconProps {
  size?: number;
  className?: string;
}

export const YouTubeIcon: React.FC<IconProps> = ({ size = 22, className }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    className={className}
    aria-hidden="true"
  >
    <rect x="2" y="4.5" width="20" height="15" rx="4.2" fill="#FF0033" />
    <path d="M10 9.1L15.6 12L10 14.9V9.1Z" fill="#FFFFFF" />
  </svg>
);

export const YouTubeShortsIcon: React.FC<IconProps> = ({ size = 22, className }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    className={className}
    aria-hidden="true"
  >
    <path
      d="M17.2 3.4C15.9 2.6 14.2 2.8 13.0 3.5L6.8 7.2C5.2 8.1 4.4 9.8 5.0 11.4C5.4 12.4 6.2 13.1 7.1 13.5L6.5 13.8C5.1 14.6 4.4 16.3 5.1 17.9C5.8 19.6 7.8 20.6 9.6 19.8C10.0 19.6 10.3 19.5 10.7 19.3L17.2 15.4C18.8 14.5 19.5 12.8 18.9 11.2C18.5 10.2 17.7 9.5 16.8 9.1L17.4 8.8C18.9 7.9 19.6 6.1 18.8 4.6C18.4 4.1 17.8 3.7 17.2 3.4Z"
      fill="#FF2D55"
    />
    <path d="M10.2 8.8L15.1 11.6L10.2 14.4V8.8Z" fill="#FFFFFF" />
  </svg>
);

export const FacebookIcon: React.FC<IconProps> = ({ size = 22, className }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    className={className}
    aria-hidden="true"
  >
    <circle cx="12" cy="12" r="10" fill="#1877F2" />
    <path
      d="M13.6 19.8V12.8H15.9L16.3 10.1H13.6V8.4C13.6 7.6 13.9 7.1 15.0 7.1H16.4V4.7C16.1 4.6 15.3 4.5 14.3 4.5C12.2 4.5 10.8 5.8 10.8 8.1V10.1H8.4V12.8H10.8V19.8H13.6Z"
      fill="#FFFFFF"
    />
  </svg>
);
