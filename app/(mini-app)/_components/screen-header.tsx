import Image from "next/image";

/**
 * Round 6 header pattern (docs/DESIGN.md): flat page background, logo badge on
 * top, Anton headline below with the gradient accent on one word only — the
 * screen's single "gradient moment" unless it also has a hero number.
 */
export function ScreenHeader({
  eyebrow,
  title,
  accent,
  action,
}: {
  eyebrow?: string;
  title: string;
  accent?: string;
  action?: React.ReactNode;
}) {
  return (
    <header className="px-5 pt-5 pb-3">
      <div className="flex items-center justify-between">
        <div className="h-9 w-9 overflow-hidden rounded-xl">
          <Image
            src="/brand/logo-mark.png"
            alt="Grand Sports Center"
            width={36}
            height={36}
            className="h-full w-full object-cover"
          />
        </div>
        {action}
      </div>
      {eyebrow ? <p className="mt-4 text-[13px] text-[#6B685F]">{eyebrow}</p> : null}
      <h1
        className="mt-1 text-[26px] leading-none uppercase text-[#16151F]"
        style={{ fontFamily: "var(--font-display)" }}
      >
        {title}
        {accent ? <span className="brand-gradient-text"> {accent}</span> : null}
      </h1>
    </header>
  );
}
