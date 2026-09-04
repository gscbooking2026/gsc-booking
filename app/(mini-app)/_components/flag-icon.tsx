/** Hand-drawn, simplified — emoji flags render as two-letter codes on some
 *  platforms (older Android/Windows), so the language pill needs real SVG.
 *  Each flag fills its box via `slice`, so the circular wrapper in
 *  `FlagIcon` crops it the way a real flag badge does. */
function FlagUK() {
  return (
    <svg viewBox="0 0 20 14" preserveAspectRatio="xMidYMid slice" className="h-full w-full">
      <rect width="20" height="14" fill="#012169" />
      <path d="M0 0L20 14M20 0L0 14" stroke="#fff" strokeWidth="2.8" />
      <path
        d="M0 0L8.4 5.9M20 0L11.6 5.9M0 14L8.4 8.1M20 14L11.6 8.1"
        stroke="#C8102E"
        strokeWidth="1.4"
      />
      <path d="M10 0V14M0 7H20" stroke="#fff" strokeWidth="4.6" />
      <path d="M10 0V14M0 7H20" stroke="#C8102E" strokeWidth="2.4" />
    </svg>
  );
}

/** Simplified five-tower silhouette standing in for Angkor Wat on the flag's
 *  red band — recognizable at icon size without tracing the real temple. */
function FlagKH() {
  return (
    <svg viewBox="0 0 20 14" preserveAspectRatio="xMidYMid slice" className="h-full w-full">
      <rect width="20" height="14" fill="#032ea1" />
      <rect y="3.5" width="20" height="7" fill="#e00025" />
      <g fill="#fff">
        <rect x="8.2" y="5.3" width="0.7" height="3" />
        <rect x="9.15" y="4.6" width="0.7" height="3.7" />
        <rect x="10.15" y="4.2" width="0.7" height="4.1" />
        <rect x="11.15" y="4.6" width="0.7" height="3.7" />
        <rect x="12.1" y="5.3" width="0.7" height="3" />
        <rect x="7.8" y="8.3" width="4.9" height="0.6" />
      </g>
    </svg>
  );
}

const FLAG_ICONS = { EN: FlagUK, KH: FlagKH } as const;

/** Renders as a circular badge — matches the reference's round flag chip,
 *  cropping the rectangular flag art via `overflow-hidden rounded-full`. */
export function FlagIcon({
  code,
  className,
}: {
  code: keyof typeof FLAG_ICONS;
  className?: string;
}) {
  const Icon = FLAG_ICONS[code];
  return (
    <span className={`inline-block shrink-0 overflow-hidden rounded-full ${className ?? ""}`}>
      <Icon />
    </span>
  );
}
