import { useId } from "react";

export interface VeilCashLogoProps {
  size?: number;
  showWordmark?: boolean;
  className?: string;
}

export function VeilCashLogo({
  size = 32,
  showWordmark = false,
  className = "",
}: VeilCashLogoProps) {
  const uid = useId().replace(/:/g, "");
  const bgId = `vc-bg-${uid}`;
  const ringId = `vc-ring-${uid}`;
  const frontId = `vc-front-${uid}`;
  const backId = `vc-back-${uid}`;
  const keyId = `vc-key-${uid}`;

  const mark = (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 64 64"
      width={size}
      height={size}
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <defs>
        <linearGradient id={bgId} x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#171511" />
          <stop offset="100%" stopColor="#0C0B09" />
        </linearGradient>
        <linearGradient id={ringId} x1="6" y1="4" x2="58" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#F3DC8B" />
          <stop offset="50%" stopColor="#C99E2C" />
          <stop offset="100%" stopColor="#8F6A16" />
        </linearGradient>
        <linearGradient id={frontId} x1="14" y1="16" x2="36" y2="50" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#F5DF8E" />
          <stop offset="55%" stopColor="#D4AF37" />
          <stop offset="100%" stopColor="#B08720" />
        </linearGradient>
        <linearGradient id={backId} x1="50" y1="16" x2="28" y2="50" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#D9B44A" />
          <stop offset="55%" stopColor="#B38822" />
          <stop offset="100%" stopColor="#7C5A10" />
        </linearGradient>
        <linearGradient id={keyId} x1="28" y1="16" x2="36" y2="26" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FAF0BF" />
          <stop offset="100%" stopColor="#D4AF37" />
        </linearGradient>
      </defs>

      <rect
        x="2"
        y="2"
        width="60"
        height="60"
        rx="14"
        fill={`url(#${bgId})`}
        stroke={`url(#${ringId})`}
        strokeWidth="1.5"
      />

      <path
        d="M9 14V10.5A1.5 1.5 0 0 1 10.5 9H14"
        stroke="#D4AF37"
        strokeOpacity="0.35"
        strokeWidth="0.9"
        strokeLinecap="round"
      />
      <path
        d="M55 14V10.5A1.5 1.5 0 0 0 53.5 9H50"
        stroke="#D4AF37"
        strokeOpacity="0.35"
        strokeWidth="0.9"
        strokeLinecap="round"
      />
      <path
        d="M9 50V53.5A1.5 1.5 0 0 0 10.5 55H14"
        stroke="#D4AF37"
        strokeOpacity="0.35"
        strokeWidth="0.9"
        strokeLinecap="round"
      />
      <path
        d="M55 50V53.5A1.5 1.5 0 0 1 53.5 55H50"
        stroke="#D4AF37"
        strokeOpacity="0.35"
        strokeWidth="0.9"
        strokeLinecap="round"
      />

      <path d="M49.5 18H40.5L28 45.5L32 50L49.5 18Z" fill={`url(#${backId})`} />
      <path d="M32 50L28 45.5L32 37.5L36.2 42.3L32 50Z" fill="#0C0B09" fillOpacity="0.35" />
      <path d="M14.5 18H23.5L36.2 42.3L32 50L14.5 18Z" fill={`url(#${frontId})`} />
      <path d="M23.5 18L36.2 42.3" stroke="#FCF3CC" strokeOpacity="0.55" strokeWidth="0.7" />
      <path d="M32 16.5L36 21.5L32 26.5L28 21.5L32 16.5Z" fill={`url(#${keyId})`} />
    </svg>
  );

  if (!showWordmark) {
    return mark;
  }

  return (
    <span className={`inline-flex items-center gap-2.5 ${className}`}>
      {mark}
      <span className="text-lg font-semibold tracking-tight text-[var(--vc-text-primary)]">
        VeilCash
      </span>
    </span>
  );
}
