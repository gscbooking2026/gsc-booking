"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { createClient } from "@/lib/supabase/client";
import { dateToShortDate } from "@/lib/time";

type Profile = {
  name: string;
  email: string;
  roleName: string;
  lastUsedAt: string | null;
  createdAt: string | null;
};

export function ProfileClient({ profile }: { profile: Profile }) {
  const router = useRouter();
  const [name, setName] = useState(profile.name);
  const [email, setEmail] = useState(profile.email);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [saving, setSaving] = useState(false);

  const emailChanged = email.trim() !== profile.email;
  const changingPassword = newPassword.length > 0;
  // Only sign-in credentials need re-confirmation — renaming yourself doesn't.
  const needsCurrentPassword = emailChanged || changingPassword;

  const passwordMismatch = changingPassword && confirmPassword !== newPassword;
  const dirty = name.trim() !== profile.name || emailChanged || changingPassword;
  const canSave =
    dirty &&
    name.trim().length > 0 &&
    email.trim().length > 0 &&
    !passwordMismatch &&
    (!changingPassword || newPassword.length >= 8) &&
    (!needsCurrentPassword || currentPassword.length > 0);

  function resetPasswordFields() {
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
  }

  async function handleSave() {
    setSaving(true);
    const nextEmail = email.trim();
    const res = await fetch("/api/admin/profile", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: name.trim(),
        email: nextEmail,
        currentPassword: needsCurrentPassword ? currentPassword : "",
        newPassword,
      }),
    });

    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      toast.error(body.error ?? "Failed to save your profile.");
      setSaving(false);
      return;
    }

    // Changing the credential Supabase issued this session's tokens against can
    // invalidate them, so trade the new credentials straight back for a fresh
    // session rather than letting the next request bounce to /admin/login.
    if (changingPassword) {
      const supabase = createClient();
      const { error } = await supabase.auth.signInWithPassword({ email: nextEmail, password: newPassword });
      if (error) {
        toast.success("Profile updated. Please sign in again.");
        router.push("/admin/login");
        return;
      }
    }

    toast.success("Profile updated.");
    resetPasswordFields();
    setSaving(false);
    router.refresh();
  }

  return (
    <div className="max-w-[560px] space-y-4">
      <section className="rounded-xl border border-[#E4E1DA] bg-white p-5">
        <h2 className="mb-1 text-[15px] font-bold">Account</h2>
        <p className="mb-4 text-[11.5px] text-[#8A8598]">
          Your role and permissions are managed in Settings &rsaquo; Users &amp; Roles.
        </p>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="profile-name" required>Name</Label>
            <Input id="profile-name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="profile-email" required>Email</Label>
            <Input
              id="profile-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="off"
            />
            <p className="text-[11.5px] text-[#8A8598]">This is the email you sign in with.</p>
          </div>

          <div className="flex items-center justify-between rounded-lg border border-[#E4E1DA] px-3 py-2.5">
            <div>
              <div className="text-[13px] font-semibold text-[#16151F]">Role</div>
              <div className="text-[11.5px] text-[#8A8598]">
                Member since {dateToShortDate(profile.createdAt)}
                {profile.lastUsedAt ? ` · Last active ${dateToShortDate(profile.lastUsedAt)}` : ""}
              </div>
            </div>
            <Badge className="rounded-lg bg-[#F3E8FC] px-2.5 py-1 text-[12px] font-bold text-[#9B4FE0] hover:bg-[#F3E8FC]">
              {profile.roleName}
            </Badge>
          </div>
        </div>
      </section>

      <section className="rounded-xl border border-[#E4E1DA] bg-white p-5">
        <h2 className="mb-1 text-[15px] font-bold">Change Password</h2>
        <p className="mb-4 text-[11.5px] text-[#8A8598]">Leave blank to keep your current password.</p>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="profile-new-password">New password</Label>
            <Input
              id="profile-new-password"
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              autoComplete="new-password"
              placeholder="At least 8 characters"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="profile-confirm-password" required={changingPassword}>Confirm new password</Label>
            <Input
              id="profile-confirm-password"
              type="password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              autoComplete="new-password"
              disabled={!changingPassword}
            />
            {passwordMismatch ? (
              <p className="text-[11.5px] font-medium text-[#C0392B]">Those passwords don&apos;t match.</p>
            ) : null}
          </div>
        </div>
      </section>

      {needsCurrentPassword ? (
        <section className="rounded-xl border border-[#E4E1DA] bg-white p-5">
          <h2 className="mb-1 flex items-center gap-2 text-[15px] font-bold">
            <ShieldCheck className="h-4 w-4 text-[#1E3FBF]" strokeWidth={2.25} />
            Confirm It&apos;s You
          </h2>
          <p className="mb-4 text-[11.5px] text-[#8A8598]">
            {changingPassword && emailChanged
              ? "Changing your email and password requires your current password."
              : changingPassword
                ? "Changing your password requires your current password."
                : "Changing your email requires your current password."}
          </p>
          <div className="space-y-1.5">
            <Label htmlFor="profile-current-password" required>Current password</Label>
            <Input
              id="profile-current-password"
              type="password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              autoComplete="current-password"
            />
          </div>
        </section>
      ) : null}

      <div className="flex items-center gap-2">
        <Button onClick={handleSave} disabled={saving || !canSave} variant="gradient">
          {saving ? "Saving…" : "Save"}
        </Button>
        <Button
          variant="outline"
          disabled={saving || !dirty}
          onClick={() => {
            setName(profile.name);
            setEmail(profile.email);
            resetPasswordFields();
          }}
        >
          Cancel
        </Button>
      </div>
    </div>
  );
}
