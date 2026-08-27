export function PlaceholderPage({ title, note }: { title: string; note?: string }) {
  return (
    <div>
      <h1 className="mb-6 text-[21px] uppercase" style={{ fontFamily: "var(--font-display)" }}>
        {title}
      </h1>
      <div className="rounded-xl border border-dashed border-[#E4E1DA] bg-white p-10 text-center text-[13px] text-[#8A8598]">
        {note ?? "Not built yet."}
      </div>
    </div>
  );
}
