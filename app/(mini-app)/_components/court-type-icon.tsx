/**
 * The sport icon on a court type chip. Court types carry a size suffix
 * ("Badminton-L", "Pickleball-M"), so — like the Telegram notice's
 * `sportEmoji` (lib/core/booking-notice.ts) — the sport is the word anywhere
 * in the name, any case, and anything that isn't badminton is pickleball.
 *
 * Lucide has no shuttlecock, so both are drawn here in its stroke style
 * (24-unit box, round caps, `currentColor`) to sit alike on a selected and
 * an unselected chip.
 */
export function CourtTypeIcon({
  name,
  size = 23,
}: {
  name: string;
  size?: number;
}) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {/badminton/i.test(name) ? (
        // Shuttlecock, tilted: curved feather skirt, two feather lines and a
        // band, over a rounded cork.
        <g transform="rotate(35 12 12)">
          <path d="M8.5 15 5 4.5Q12 2 19 4.5L15.5 15" />
          <path d="M8.5 15h7v1.5a3.5 3.5 0 0 1-7 0z" />
          <path d="M10.7 15 10 3.6" />
          <path d="M13.3 15l.7-11.4" />
          <path d="M6.6 9.5h10.8" />
        </g>
      ) : (
        // Pickleball: paddle and ball (Lucide's bat-ball).
        <>
          <circle cx="18" cy="18" r="4" />
          <path d="m4 8 10 10" />
          <path d="M20.8 15.2c1.9-3.4 1.4-7.7-1.4-10.6-3.5-3.5-9.1-3.5-12.5 0-4.7 4.7-5.1 6.9-1.4 11.1l-2.9 2.9c-.8.8-.8 2 0 2.8.8.8 2 .8 2.8 0l2.9-2.9c2.6 2.3 4.5 3 6.6 2.1" />
        </>
      )}
    </svg>
  );
}
