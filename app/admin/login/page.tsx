import Image from "next/image";
import { LoginForm } from "./login-form";

export default async function LoginPage({ searchParams }: PageProps<"/admin/login">) {
  const params = await searchParams;
  const next = typeof params.next === "string" ? params.next : "/admin/live-courts";

  return (
    <div className="relative flex min-h-screen items-center overflow-hidden bg-[#0C0B16]">
      <Image
        src="/brand/photo-exterior-night.jpg"
        alt=""
        fill
        priority
        className="object-cover"
      />
      <div
        className="absolute inset-0"
        style={{
          background:
            "linear-gradient(100deg, rgba(10,9,20,0.88) 0%, rgba(12,11,22,0.55) 46%, rgba(12,11,22,0.2) 100%)",
        }}
      />

      <div className="relative z-10 mx-auto w-full max-w-[1200px] px-20">
        <div className="mb-9 h-11 w-11 overflow-hidden rounded-[11px] shadow-[0_8px_20px_rgba(0,0,0,0.4)]">
          <Image src="/brand/logo-mark.png" alt="Grand Sports Center" width={44} height={44} className="h-full w-full object-cover" />
        </div>

        <div className="mb-2.5 text-[12px] font-bold uppercase tracking-wide text-white/55">
          Staff Portal
        </div>

        <div
          className="mb-9 inline-block -skew-x-3 text-[40px] uppercase leading-[1.02] text-white"
          style={{ fontFamily: "var(--font-display)" }}
        >
          Run The
          <br />
          <span className="brand-gradient-text">Grand</span>
        </div>

        <LoginForm next={next} />
      </div>
    </div>
  );
}
