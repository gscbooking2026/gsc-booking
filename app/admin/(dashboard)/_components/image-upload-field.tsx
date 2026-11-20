"use client";

import { useRef, useState } from "react";
import Image from "next/image";
import { toast } from "sonner";
import { Loader2, RefreshCw, Trash2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { createClient } from "@/lib/supabase/client";
import { IMAGE_TYPES, checkImage, type StoredImage } from "@/lib/storage-images";

const ACCEPT = Object.keys(IMAGE_TYPES).join(",");

/** Uploads one file: checks it, gets a signed URL from `uploadUrl`, then sends
 *  the file straight to Supabase Storage. Throws a message fit for a toast. */
async function uploadImage(file: File, uploadUrl: string, bucket: string): Promise<StoredImage> {
  const problem = checkImage({ contentType: file.type, size: file.size });
  if (problem) throw new Error(`${file.name}: ${problem}`);

  const res = await fetch(uploadUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ contentType: file.type, size: file.size }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${file.name}: ${body.error ?? "Upload failed."}`);

  const { error } = await createClient()
    .storage.from(bucket)
    .uploadToSignedUrl(body.path, body.token, file, { contentType: file.type });
  if (error) throw new Error(`${file.name}: ${error.message}`);
  return { name: file.name, url: body.publicUrl };
}

/**
 * One image for an admin drawer (branch banner, Home banner). The file uploads
 * as soon as it's picked; the record only changes when the drawer is saved.
 * `onPendingChange(+1/-1)` lets the drawer disable Save while uploading.
 * `required` hides Remove — the image can only be replaced.
 */
export function ImageUploadField({
  label,
  uploadUrl,
  bucket,
  image,
  setImage,
  onPendingChange,
  required = false,
}: {
  label: string;
  uploadUrl: string;
  bucket: string;
  image: StoredImage | null;
  setImage: (image: StoredImage | null) => void;
  onPendingChange: (delta: number) => void;
  required?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);

  async function handleFile(file: File) {
    onPendingChange(1);
    setUploading(true);
    try {
      setImage(await uploadImage(file, uploadUrl, bucket));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Upload failed.");
    } finally {
      setUploading(false);
      onPendingChange(-1);
    }
  }

  return (
    <div className="space-y-1.5">
      <Label required={required}>{label}</Label>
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
      {image ? (
        <div className="space-y-2">
          <div className="relative h-32 overflow-hidden rounded-lg border border-[#E4E1DA]">
            <Image src={image.url} alt={image.name} fill unoptimized className="object-cover" />
            {uploading ? (
              <div className="absolute inset-0 flex items-center justify-center bg-white/60">
                <Loader2 className="h-5 w-5 animate-spin" />
              </div>
            ) : null}
          </div>
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-[12px] text-[#6B685F]">{image.name}</span>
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
            {required ? null : (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={uploading}
                onClick={() => setImage(null)}
              >
                <Trash2 className="h-3.5 w-3.5" />
                Remove
              </Button>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-1">
          <Button type="button" variant="outline" disabled={uploading} onClick={() => input.current?.click()}>
            {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
            {uploading ? "Uploading…" : `Upload ${label.toLowerCase()}`}
          </Button>
          <p className="text-[11.5px] text-[#8A8598]">JPG, PNG or WebP, max 5 MB.</p>
        </div>
      )}
    </div>
  );
}
