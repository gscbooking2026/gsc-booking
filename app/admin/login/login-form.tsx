"use client";

import { useState } from "react";
import { Loader2, CheckCircle2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createClient } from "@/lib/supabase/client";

type Status = "idle" | "loading" | "success";

const DEFAULT_NEXT = "/admin/live-courts";

/** Only ever navigate to an in-app admin path — never an attacker-supplied absolute URL. */
function safeNext(next: string) {
  return /^\/admin(\/|$)/.test(next) ? next : DEFAULT_NEXT;
}

export function LoginForm({ next }: { next: string }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<Status>("idle");

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setStatus("loading");

    const supabase = createClient();
    const { error: signInError } = await supabase.auth.signInWithPassword({ email, password });

    if (signInError) {
      setError("Invalid email or password.");
      setStatus("idle");
      return;
    }

    setStatus("success");
    // Brief settle so the success state is visible before navigating away.
    setTimeout(() => {
      // A hard navigation, not router.push: the client router cache still holds
      // the proxy's login redirect for `next` from before we had a session, so a
      // soft push would replay it and bounce straight back here.
      window.location.assign(safeNext(next));
    }, 450);
  }

  return (
    <form onSubmit={handleSubmit} className="w-[380px] rounded-[18px] bg-white/98 p-8 shadow-[0_30px_70px_-20px_rgba(0,0,0,0.55)]">
      <div className="text-[16px] font-extrabold text-[#16151F]">Sign in to your account</div>
      <div className="mb-6 mt-1 text-[12px] text-[#8A8598]">The Grand Sports Center — Admin</div>

      <div className="mb-4 space-y-1.5">
        <Label htmlFor="email" required className="text-[11px] font-bold uppercase tracking-wide text-[#6B685F]">
          Email
        </Label>
        <Input
          id="email"
          type="email"
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="rounded-[10px] border-[#E1DDD3] text-[13.5px]"
          disabled={status !== "idle"}
          required
          suppressHydrationWarning
        />
      </div>

      <div className="mb-1.5 space-y-1.5">
        <Label htmlFor="password" required className="text-[11px] font-bold uppercase tracking-wide text-[#6B685F]">
          Password
        </Label>
        <Input
          id="password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="rounded-[10px] border-[#E1DDD3] text-[13.5px]"
          disabled={status !== "idle"}
          required
        />
      </div>

      {error ? <p className="mt-3 text-[12px] font-medium text-[#C0392B]">{error}</p> : null}

      <button
        type="submit"
        disabled={status !== "idle"}
        className="brand-gradient-bg mt-5 flex w-full cursor-pointer items-center justify-center gap-2 rounded-[10px] border-none py-3.5 text-[13.5px] font-extrabold uppercase tracking-wide text-white shadow-[0_10px_24px_-8px_rgba(30,63,191,0.5)] transition-[transform,opacity] duration-150 active:scale-[0.98] disabled:cursor-default disabled:opacity-90"
      >
        {status === "loading" ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            Signing in…
          </>
        ) : status === "success" ? (
          <>
            <CheckCircle2 className="h-4 w-4 animate-in zoom-in-50 duration-300" />
            Welcome back
          </>
        ) : (
          "Sign In"
        )}
      </button>

      <div className="mt-4.5 text-center text-[11.5px] text-[#8A8598]">
        Forgot your password? Contact your branch manager.
      </div>
    </form>
  );
}
