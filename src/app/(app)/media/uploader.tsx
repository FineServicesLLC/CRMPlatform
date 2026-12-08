"use client";

import { useRef, useState } from "react";
import { uploadMediaAction } from "./actions";

const ACCEPT = "image/jpeg,image/png,image/webp,image/gif,application/pdf";
/** Photos are scaled so their long side is at most this, which keeps them sharp on any screen and quick to open. */
const LONG_SIDE = 2000;
const SHRINK_OVER = 900 * 1024;

/** Scales a large photo down in the browser before it is sent. Anything it cannot read is sent as it is. */
async function shrink(file: File): Promise<File> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size <= SHRINK_OVER) return file;
  try {
    const picture = await createImageBitmap(file, { imageOrientation: "from-image" });
    const scale = Math.min(1, LONG_SIDE / Math.max(picture.width, picture.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(picture.width * scale);
    canvas.height = Math.round(picture.height * scale);
    canvas.getContext("2d")?.drawImage(picture, 0, 0, canvas.width, canvas.height);
    picture.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], file.name.replace(/\.[A-Za-z0-9]{1,5}$/, "") + ".jpg", { type: "image/jpeg" });
  } catch {
    return file;
  }
}

type Progress = { done: number; total: number; failed: { name: string; why: string }[] };

export function Uploader({ contacts, contactId, maxLabel }: { contacts: { id: string; label: string }[]; contactId: string; maxLabel: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [filed, setFiled] = useState(contactId);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [over, setOver] = useState(false);
  const busy = progress !== null && progress.done < progress.total;

  async function send(list: FileList | File[] | null) {
    const files = [...(list ?? [])].slice(0, 30);
    if (!files.length || busy) return;
    const state: Progress = { done: 0, total: files.length, failed: [] };
    setProgress({ ...state });
    for (const original of files) {
      let why = "";
      try {
        const form = new FormData();
        form.set("file", await shrink(original));
        form.set("contactId", filed);
        const result = await uploadMediaAction(form);
        if (!result.ok) why = result.error ?? "It could not be saved.";
      } catch {
        why = "It did not get through. It may be too big, or the connection dropped.";
      }
      state.done += 1;
      if (why) state.failed = [...state.failed, { name: original.name, why }];
      setProgress({ ...state });
    }
    if (input.current) input.current.value = "";
  }

  return (
    <div className="flex flex-col gap-3">
      <label className="flex min-w-0 flex-col gap-1 text-xs text-muted">
        File under (optional)
        <select
          value={filed}
          onChange={(event) => setFiled(event.target.value)}
          className="h-10 w-full min-w-0 rounded-md border border-line bg-background px-3 text-sm text-foreground"
        >
          <option value="">No contact</option>
          {contacts.map((contact) => (
            <option key={contact.id} value={contact.id}>
              {contact.label}
            </option>
          ))}
        </select>
      </label>
      <label
        onDragOver={(event) => {
          event.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(event) => {
          event.preventDefault();
          setOver(false);
          void send(event.dataTransfer.files);
        }}
        className={`flex cursor-pointer flex-col items-center gap-1 rounded-lg border-2 border-dashed p-6 text-center text-sm ${
          over ? "border-accent bg-surface" : "border-line"
        } ${busy ? "pointer-events-none opacity-60" : "hover:border-accent"}`}
      >
        <span className="font-semibold text-accent">{busy ? `Saving ${Math.min(progress.done + 1, progress.total)} of ${progress.total}…` : "Add photos or files"}</span>
        <span className="text-xs text-muted">Tap to choose, or drop them here. Photos and PDFs, up to {maxLabel} each.</span>
        <input ref={input} type="file" multiple accept={ACCEPT} className="sr-only" disabled={busy} onChange={(event) => void send(event.target.files)} />
      </label>
      {progress && !busy ? (
        <p role="status" className="text-sm">
          {progress.total - progress.failed.length > 0 ? `Saved ${progress.total - progress.failed.length} ${progress.total - progress.failed.length === 1 ? "file" : "files"}.` : ""}
        </p>
      ) : null}
      {progress?.failed.length ? (
        <ul role="alert" className="flex flex-col gap-1 text-sm text-danger">
          {progress.failed.map((item, index) => (
            <li key={index} className="break-words">
              {item.name}: {item.why}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
