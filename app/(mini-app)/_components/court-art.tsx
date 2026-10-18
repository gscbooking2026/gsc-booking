/** The receipt's "poster": a top-down court drawn in code rather than a static
 *  image, so the two labels are always the real branch and court the customer
 *  booked. Labels are HTML (not SVG text) so a long branch name truncates
 *  instead of running off the art. */
export function CourtArt({
  branch,
  court,
  className = "",
}: {
  branch: string;
  court: string;
  className?: string;
}) {
  return (
    <div
      aria-hidden="true"
      className={`flex aspect-[287/468] flex-col items-center justify-between overflow-hidden rounded-xl bg-[#9A9BD6] px-2 py-2.5 ${className}`}
      style={{ fontFamily: "var(--font-display)" }}
    >
      <span className="max-w-full truncate text-[13px] leading-none text-white">
        {branch}
      </span>
      <svg viewBox="0 0 170 308" className="w-[62%]">
        <rect x="0" y="0" width="170" height="308" fill="#8A4DFF" />
        {/* Non-volley zone ("kitchen") across the middle */}
        <rect x="0" y="124" width="170" height="64" fill="#C05AD6" />
        <g stroke="#fff" strokeWidth="4" fill="none">
          <rect x="2" y="2" width="166" height="304" />
          <line x1="0" y1="124" x2="170" y2="124" />
          <line x1="0" y1="188" x2="170" y2="188" />
          <line x1="85" y1="0" x2="85" y2="124" strokeWidth="2" />
          <line x1="85" y1="188" x2="85" y2="308" strokeWidth="2" />
        </g>
      </svg>
      <span className="max-w-full truncate text-[13px] leading-none text-white">
        {court}
      </span>
    </div>
  );
}
