"use client";

import { useRef, useState } from "react";
import Image from "next/image";
import { toast } from "sonner";
import { Loader2, RefreshCw, Trash2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { createClient } from "@/lib/supabase/client";
import {
  IMAGE_TYPES,
  checkImage,
  checkVideo,
  type StoredImage,
} from "@/lib/storage-images";

const ACCEPT = Object.keys(IMAGE_TYPES).join(",");

/** Uploads one file: checks it, gets a signed URL from `uploadUrl`, then sends
 *  the file straight to Supabase Storage. Throws a message fit for a toast. */
async function uploadFile(
  file: File,
  uploadUrl: string,
  bucket: string,
  check: (file: { contentType: string; size: number }) => string | null,
): Promise<StoredImage> {
  const problem = check({ contentType: file.type, size: file.size });
  if (problem) throw new Error(`${file.name}: ${problem}`);

  const res = await fetch(uploadUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ contentType: file.type, size: file.size }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok)
    throw new Error(`${file.name}: ${body.error ?? "Upload failed."}`);

  const { error } = await createClient()
    .storage.from(bucket)
    .uploadToSignedUrl(body.path, body.token, file, { contentType: file.type });
  if (error) throw new Error(`${file.name}: ${error.message}`);
  return { name: file.name, url: body.publicUrl };
}

export function uploadImage(file: File, uploadUrl: string, bucket: string) {
  return uploadFile(file, uploadUrl, bucket, checkImage);
}

/** The same for a video (see video-upload-field.tsx). */
export function uploadVideo(file: File, uploadUrl: string, bucket: string) {
  return uploadFile(file, uploadUrl, bucket, checkVideo);
}

/** Box shape for the image: what the customer's screen crops it to. */
const ASPECT_CLASS = { "16/9": "aspect-video", "3/2": "aspect-[3/2]", "1/1": "aspect-square" } as const;

/**
 * One image for an admin drawer (branch banner, Home banner). Empty, it's a
 * dashed dropzone in the image's shape — click or drag a file onto it. The
 * file uploads as soon as it's picked; the record only changes when the drawer
 * is saved. `onPendingChange(+1/-1)` lets the drawer disable Save while
 * uploading. `required` hides Remove — the image can only be replaced.
 * `sizeHint` is the recommended upload size, e.g. "1290 × 720 px".
 */
export function ImageUploadField({
  label,
  uploadUrl,
  bucket,
  image,
  setImage,
  onPendingChange,
  aspect,
  sizeHint,
  required = false,
}: {
  label: string;
  uploadUrl: string;
  bucket: string;
  image: StoredImage | null;
  setImage: (image: StoredImage | null) => void;
  onPendingChange: (delta: number) => void;
  aspect: keyof typeof ASPECT_CLASS;
  sizeHint: string;
  required?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);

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

  // Drag & drop onto the box — empty or with a preview (drop = replace).
  const dropHandlers = {
    onDragOver: (e: React.DragEvent) => {
      e.preventDefault();
      if (!uploading) setDragging(true);
    },
    // Moving over the icon or text inside also fires dragleave — only clear
    // the highlight once the pointer has left the box itself.
    onDragLeave: (e: React.DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null))
        setDragging(false);
    },
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      setDragging(false);
      const file = e.dataTransfer.files?.[0];
      if (file && !uploading) handleFile(file);
    },
  };

  const box = `relative w-full overflow-hidden rounded-lg ${ASPECT_CLASS[aspect]}`;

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
          <div
            {...dropHandlers}
            className={`${box} border ${dragging ? "border-brand-blue ring-2 ring-brand-blue/30" : "border-[#E4E1DA]"}`}
          >
            <Image
              src={image.url}
              alt={image.name}
              fill
              unoptimized
              className="object-cover"
            />
            {uploading ? (
              <div className="absolute inset-0 flex items-center justify-center bg-white/60">
                <Loader2 className="h-5 w-5 animate-spin" />
              </div>
            ) : null}
          </div>
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-[12px] text-[#6B685F]">
              {image.name}
            </span>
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
          <p className="text-[11.5px] text-[#8A8598]">
            {sizeHint} recommended · JPG, PNG or WebP, max 5 MB
          </p>
        </div>
      ) : (
        <button
          type="button"
          {...dropHandlers}
          disabled={uploading}
          onClick={() => input.current?.click()}
          className={`${box} flex cursor-pointer flex-col items-center justify-center gap-1 border border-dashed px-4 text-center transition-colors disabled:cursor-default ${
            dragging
              ? "border-brand-blue bg-[#EEF1FB]"
              : "border-[#C9C5BB] bg-[#FAFAF8] hover:border-brand-blue hover:bg-[#F5F6F8]"
          }`}
        >
          {uploading ? (
            <>
              <Loader2 className="h-5 w-5 animate-spin text-brand-blue" />
              <span className="text-[12.5px] font-medium text-[#16151F]">
                Uploading…
              </span>
            </>
          ) : (
            <>
              <span className="mb-1 flex h-9 w-9 items-center justify-center rounded-full border border-[#E4E1DA] bg-white">
                <Upload className="h-4 w-4 text-brand-blue" />
              </span>
              <span className="text-[12.5px] font-medium text-[#16151F]">
                Click or drag an image here
              </span>
              <span className="text-[11.5px] text-[#6B685F]">
                {sizeHint} recommended
              </span>
              <span className="text-[11.5px] text-[#8A8598]">
                JPG, PNG or WebP · max 5 MB
              </span>
            </>
          )}
        </button>
      )}
    </div>
  );
}
