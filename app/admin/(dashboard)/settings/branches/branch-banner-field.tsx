"use client";

import { useRef, useState } from "react";
import Image from "next/image";
import { toast } from "sonner";
import { Loader2, RefreshCw, Trash2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { createClient } from "@/lib/supabase/client";
import {
  BRANCH_IMAGE_BUCKET,
  BRANCH_IMAGE_TYPES,
  checkBranchImage,
  type BranchImage,
} from "@/lib/branch-images";

const ACCEPT = Object.keys(BRANCH_IMAGE_TYPES).join(",");

/** Uploads one file: checks it, gets a signed URL from our API, then sends
 *  the file straight to Supabase Storage. Throws a message fit for a toast. */
async function uploadBranchBanner(file: File): Promise<BranchImage> {
  const problem = checkBranchImage({ contentType: file.type, size: file.size });
  if (problem) throw new Error(`${file.name}: ${problem}`);

  const res = await fetch("/api/admin/branches/uploads", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ contentType: file.type, size: file.size }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${file.name}: ${body.error ?? "Upload failed."}`);

  const { error } = await createClient()
    .storage.from(BRANCH_IMAGE_BUCKET)
    .uploadToSignedUrl(body.path, body.token, file, { contentType: file.type });
  if (error) throw new Error(`${file.name}: ${error.message}`);
  return { name: file.name, url: body.publicUrl };
}

/**
 * Banner for the branch drawer (Add + Edit). The file uploads as soon as it's
 * picked; the branch only changes when the drawer is saved.
 * `onPendingChange(+1/-1)` lets the drawer disable Save while uploading.
 */
export function BranchBannerField({
  banner,
  setBanner,
  onPendingChange,
}: {
  banner: BranchImage | null;
  setBanner: (banner: BranchImage | null) => void;
  onPendingChange: (delta: number) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);

  async function handleFile(file: File) {
    onPendingChange(1);
    setUploading(true);
    try {
      setBanner(await uploadBranchBanner(file));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Upload failed.");
    } finally {
      setUploading(false);
      onPendingChange(-1);
    }
  }

  return (
    <div className="space-y-1.5">
      <Label>Banner</Label>
      <input
        ref={input}
        type="file"
        accept={ACCEPT}
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) handleFile(file);
        }}
      />
      {banner ? (
        <div className="space-y-2">
          <div className="relative h-32 overflow-hidden rounded-lg border border-[#E4E1DA]">
            <Image src={banner.url} alt={banner.name} fill unoptimized className="object-cover" />
            {uploading ? (
              <div className="absolute inset-0 flex items-center justify-center bg-white/60">
                <Loader2 className="h-5 w-5 animate-spin" />
              </div>
            ) : null}
          </div>
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-[12px] text-[#6B685F]">{banner.name}</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={uploading}
              onClick={() => input.current?.click()}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Replace
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={uploading}
              onClick={() => setBanner(null)}
            >
              <Trash2 className="h-3.5 w-3.5" />
              Remove
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-1">
          <Button type="button" variant="outline" disabled={uploading} onClick={() => input.current?.click()}>
            {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
            {uploading ? "Uploading…" : "Upload banner"}
          </Button>
          <p className="text-[11.5px] text-[#8A8598]">JPG, PNG or WebP, max 5 MB.</p>
        </div>
      )}
    </div>
  );
}
