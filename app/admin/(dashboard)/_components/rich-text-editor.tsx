"use client";

import { useRef, useState } from "react";
import { EditorContent, useEditor, useEditorState, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import TiptapImage from "@tiptap/extension-image";
import { toast } from "sonner";
import {
  Bold,
  Heading2,
  Heading3,
  ImagePlus,
  Italic,
  Link as LinkIcon,
  List,
  ListOrdered,
  Loader2,
  Underline,
  type LucideIcon,
} from "lucide-react";
import { IMAGE_TYPES, imagePathFromUrl } from "@/lib/storage-images";
import { stripForeignImages } from "@/lib/rich-text-images";
import { cn } from "@/lib/utils";
import { uploadImage } from "./image-upload-field";

const ACCEPT = Object.keys(IMAGE_TYPES).join(",");

function ToolbarButton({
  label,
  icon: Icon,
  active = false,
  disabled = false,
  onClick,
}: {
  label: string;
  icon: LucideIcon;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={active}
      disabled={disabled}
      // Keep the selection in the text: a mousedown would move focus here first.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={cn(
        "flex h-7 w-7 items-center justify-center rounded-md border text-[#16151F] transition-colors disabled:opacity-50",
        active ? "border-brand-blue bg-[#EEF1FB] text-brand-blue" : "border-[#E4E1DA] bg-white hover:bg-[#F5F6F8]",
      )}
    >
      <Icon className="h-3.5 w-3.5" />
    </button>
  );
}

/** Asks for a link address. Blank removes the link; anything that isn't
 *  http/https is refused — saving would strip it anyway. */
function editLink(editor: Editor) {
  const previous = (editor.getAttributes("link").href as string | undefined) ?? "";
  const answer = window.prompt("Link address (https://…). Leave blank to remove the link.", previous);
  if (answer === null) return;
  const typed = answer.trim();
  if (typed === "") {
    editor.chain().focus().extendMarkRange("link").unsetLink().run();
    return;
  }
  const href = /^[a-z][a-z0-9+.-]*:/i.test(typed) ? typed : `https://${typed}`;
  if (!/^https?:\/\//i.test(href)) {
    toast.error("Links must start with http:// or https://");
    return;
  }
  editor.chain().focus().extendMarkRange("link").setLink({ href }).run();
}

/**
 * The rich-text box for an admin drawer (2026-11-27, announcement
 * descriptions): bold, italic, underline, two heading sizes, lists, links and
 * photos. Gives back HTML through `onChange`; the server cleans it on save
 * (lib/rich-text.ts), so this toolbar is the whole set of things that survive.
 *
 * `value` is read once, when the editor mounts — give it a new `key` to load
 * different content. Photos upload the way ImageUploadField's do, into
 * `bucket`; `onPendingChange(+1/-1)` lets the drawer hold Save meanwhile.
 * Photos pasted from elsewhere are taken out as they're pasted, so the box
 * never shows one that saving would drop.
 */
export function RichTextEditor({
  id,
  value,
  onChange,
  uploadUrl,
  bucket,
  onPendingChange,
}: {
  id: string;
  value: string;
  onChange: (html: string) => void;
  uploadUrl: string;
  bucket: string;
  onPendingChange: (delta: number) => void;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);

  const editor = useEditor({
    // Next renders this on the server first; Tiptap must wait for the browser.
    immediatelyRender: false,
    extensions: [
      StarterKit.configure({
        heading: { levels: [2, 3] },
        blockquote: false,
        code: false,
        codeBlock: false,
        horizontalRule: false,
        link: {
          openOnClick: false,
          autolink: true,
          defaultProtocol: "https",
          // http/https only — a typed e-mail address would otherwise become a
          // mailto: link, which saving unwraps and Telegram can't open.
          isAllowedUri: (url) => /^https?:\/\//i.test(url),
          shouldAutoLink: (url) => /^https?:\/\//i.test(url),
        },
      }),
      TiptapImage.configure({ allowBase64: false }),
    ],
    content: value,
    editorProps: {
      attributes: { id, class: "rich-text min-h-[180px] px-3 py-2.5 text-[13.5px] outline-none" },
      transformPastedHTML: (html) => stripForeignImages(html, (src) => imagePathFromUrl(bucket, src) != null),
      // A dropped or pasted file would land as a browser-local picture that
      // can't be saved — photos come in through the button.
      handleDrop: (_view, event) => {
        if (!event.dataTransfer?.files.length) return false;
        event.preventDefault();
        return true;
      },
      handlePaste: (_view, event) =>
        !!event.clipboardData?.files.length && !event.clipboardData.getData("text/html"),
    },
    onUpdate: ({ editor }) => onChange(editor.getHTML()),
  });

  const active = useEditorState({
    editor,
    selector: ({ editor }) =>
      editor
        ? {
            bold: editor.isActive("bold"),
            italic: editor.isActive("italic"),
            underline: editor.isActive("underline"),
            h2: editor.isActive("heading", { level: 2 }),
            h3: editor.isActive("heading", { level: 3 }),
            bulletList: editor.isActive("bulletList"),
            orderedList: editor.isActive("orderedList"),
            link: editor.isActive("link"),
          }
        : null,
  });

  async function handleFile(file: File) {
    if (!editor) return;
    onPendingChange(1);
    setUploading(true);
    try {
      const image = await uploadImage(file, uploadUrl, bucket);
      // The drawer may have closed while the file was on its way.
      if (!editor.isDestroyed) editor.chain().focus().setImage({ src: image.url, alt: "" }).run();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Upload failed.");
    } finally {
      setUploading(false);
      onPendingChange(-1);
    }
  }

  const off = !editor;

  return (
    <div className="space-y-1.5">
      <div className="overflow-hidden rounded-lg border border-[#E4E1DA] bg-white focus-within:border-brand-blue focus-within:ring-2 focus-within:ring-brand-blue/20">
        <div className="flex flex-wrap items-center gap-1 border-b border-[#E4E1DA] bg-[#FAFAF8] px-2 py-1.5">
          <ToolbarButton label="Bold" icon={Bold} active={active?.bold} disabled={off} onClick={() => editor?.chain().focus().toggleBold().run()} />
          <ToolbarButton label="Italic" icon={Italic} active={active?.italic} disabled={off} onClick={() => editor?.chain().focus().toggleItalic().run()} />
          <ToolbarButton label="Underline" icon={Underline} active={active?.underline} disabled={off} onClick={() => editor?.chain().focus().toggleUnderline().run()} />
          <span className="mx-1 h-5 w-px bg-[#E4E1DA]" />
          <ToolbarButton label="Heading" icon={Heading2} active={active?.h2} disabled={off} onClick={() => editor?.chain().focus().toggleHeading({ level: 2 }).run()} />
          <ToolbarButton label="Sub-heading" icon={Heading3} active={active?.h3} disabled={off} onClick={() => editor?.chain().focus().toggleHeading({ level: 3 }).run()} />
          <span className="mx-1 h-5 w-px bg-[#E4E1DA]" />
          <ToolbarButton label="Bullet list" icon={List} active={active?.bulletList} disabled={off} onClick={() => editor?.chain().focus().toggleBulletList().run()} />
          <ToolbarButton label="Numbered list" icon={ListOrdered} active={active?.orderedList} disabled={off} onClick={() => editor?.chain().focus().toggleOrderedList().run()} />
          <span className="mx-1 h-5 w-px bg-[#E4E1DA]" />
          <ToolbarButton label="Link" icon={LinkIcon} active={active?.link} disabled={off} onClick={() => editor && editLink(editor)} />
          <ToolbarButton
            label={uploading ? "Uploading photo…" : "Add photo"}
            icon={uploading ? Loader2 : ImagePlus}
            disabled={off || uploading}
            onClick={() => fileInput.current?.click()}
          />
        </div>
        <EditorContent editor={editor} />
      </div>
      <input
        ref={fileInput}
        type="file"
        accept={ACCEPT}
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) handleFile(file);
        }}
      />
      <p className="text-[11.5px] text-[#8A8598]">Add photos with the image button — JPG, PNG or WebP, max 5 MB.</p>
    </div>
  );
}
