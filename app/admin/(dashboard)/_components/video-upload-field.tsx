"use client";

import { useRef, useState } from "react";
import { toast } from "sonner";
import { Loader2, RefreshCw, Trash2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { VIDEO_TYPES, type StoredImage } from "@/lib/storage-images";
import { uploadVideo } from "./image-upload-field";

const ACCEPT = Object.keys(VIDEO_TYPES).join(",");

/**
 * One optional video for an admin drawer (2026-11-27, announcements) — the
 * video twin of ImageUploadField, kept plain: a row to pick a file, then a
 * player to check it with Replace and Remove. The file uploads as soon as
 * it's picked; the record only changes when the drawer is saved.
 * `onPendingChange(+1/-1)` lets the drawer hold Save while it uploads.
 */
export function VideoUploadField({
  label,
  uploadUrl,
  bucket,
  video,
  setVideo,
  onPendingChange,
}: {
  label: string;
  uploadUrl: string;
  bucket: string;
  video: StoredImage | null;
  setVideo: (video: StoredImage | null) => void;
  onPendingChange: (delta: number) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);

  async function handleFile(file: File) {
    onPendingChange(1);
    setUploading(true);
    try {
      setVideo(await uploadVideo(file, uploadUrl, bucket));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Upload failed.");
    } finally {
      setUploading(false);
      onPendingChange(-1);
    }
  }

  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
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
      {video ? (
        <div className="space-y-2">
          <div className="relative aspect-video w-full overflow-hidden rounded-lg border border-[#E4E1DA] bg-black">
            {/* Keyed so a replaced video loads instead of the old one staying up. */}
            <video
              key={video.url}
              src={video.url}
              controls
              playsInline
              preload="metadata"
              className="h-full w-full object-contain"
            />
            {uploading ? (
              <div className="absolute inset-0 flex items-center justify-center bg-white/60">
                <Loader2 className="h-5 w-5 animate-spin" />
              </div>
            ) : null}
          </div>
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-[12px] text-[#6B685F]">{video.name}</span>
            <Button type="button" variant="outline" size="sm" disabled={uploading} onClick={() => input.current?.click()}>
              <RefreshCw className="h-3.5 w-3.5" />
              Replace
            </Button>
            <Button type="button" variant="outline" size="sm" disabled={uploading} onClick={() => setVideo(null)}>
              <Trash2 className="h-3.5 w-3.5" />
              Remove
            </Button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          disabled={uploading}
          onClick={() => input.current?.click()}
          className="flex w-full cursor-pointer items-center gap-3 rounded-lg border border-dashed border-[#C9C5BB] bg-[#FAFAF8] px-3 py-2.5 text-left transition-colors hover:border-brand-blue hover:bg-[#F5F6F8] disabled:cursor-default"
        >
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#E4E1DA] bg-white">
            {uploading ? (
              <Loader2 className="h-4 w-4 animate-spin text-brand-blue" />
            ) : (
              <Upload className="h-4 w-4 text-brand-blue" />
            )}
          </span>
          <span className="text-[12.5px] font-medium text-[#16151F]">
            {uploading ? "Uploading…" : "Click to add a video"}
          </span>
        </button>
      )}
      <p className="text-[11.5px] text-[#8A8598]">
        MP4, max 30 MB. Plays in place of the banner when a customer opens the announcement.
      </p>
    </div>
  );
}
