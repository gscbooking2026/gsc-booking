"use client";

import { useState } from "react";
import { User } from "lucide-react";

/** Telegram avatars come from unpredictable CDN hosts, so next/image (which
 *  requires allowlisting remote domains) doesn't fit — a plain <img> with a
 *  plain person-icon fallback (docs/screens/GSC Mini App - Booking Flow.html,
 *  screen 01's top-right icon) covers both the photo and no-photo cases.
 *  The photo is `photo_url` from Telegram's launch data, absent when the
 *  customer has no photo or hides it in their Telegram privacy settings; a
 *  URL that fails to load falls back to the icon too. */
export function UserAvatar({ name, photoUrl }: { name: string; photoUrl?: string | null }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const showPhoto = !!photoUrl && photoUrl !== failedUrl;

  return (
    <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full border border-white/20 bg-black/30 backdrop-blur-md">
      {showPhoto ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={photoUrl}
          alt={name}
          referrerPolicy="no-referrer"
          onError={() => setFailedUrl(photoUrl)}
          className="h-full w-full object-cover"
        />
      ) : (
        <User className="h-4.5 w-4.5 text-white" />
      )}
    </div>
  );
}
