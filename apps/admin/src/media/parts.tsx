/**
 * Pieces of the media library shared by its page and the media picker of forms: thumbnails from
 * the signed variant URLs, uploads with progress, and the unused media.
 */
import { msg } from "@openodeon/i18n";
import type { ImageSize } from "@openodeon/schema";
import type { MediaResource } from "@openodeon/sdk";
import { Button, cn, Dialog, Field, FileDrop, Input, Progress, useToast } from "@openodeon/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CircleAlert,
  CircleCheck,
  FileText,
  Film,
  ImageOff,
  Link2,
  Type,
  Upload,
} from "lucide-react";
import { useState } from "react";
import { api } from "../api/client.ts";
import { useOrg } from "../auth/session.tsx";
import { useWrite } from "../api/write.ts";
import { uploadErrorMessage } from "../i18n/errors.ts";
import { useFormat } from "../i18n/format.ts";
import { useT } from "../i18n/i18n.tsx";
import { MEDIA_ACCEPT, uploadMedia } from "./upload.ts";
import { isVideo } from "./label.ts";
import { mediaKeys, unusedMediaQuery } from "./queries.ts";
import { noteAdded } from "./scope.tsx";
import { thumbSources, type MediaLike } from "./variants.ts";
import { useKeepMedia } from "./by-id.ts";

export const MD = {
  drop: msg("admin.media.drop", "Drop images, PDF files or short videos here"),
  dropOne: msg("admin.media.drop_one", "Drop an image or a PDF file here"),
  pick: msg("admin.media.pick", "Choose files"),
  pickOne: msg("admin.media.pick_one", "Choose a file"),
  types: msg("admin.media.types", "JPEG, PNG, WebP, AVIF, GIF, SVG, PDF, MP4 or WebM"),
  onlyTypes: msg("admin.media.only_types", "Only {types} files go here."),
  uploading: msg("admin.media.uploading", "Uploading {name}"),
  uploaded: msg("admin.media.uploaded", "{name} added to the library."),
  uploadedCount: msg(
    "admin.media.uploaded_count",
    "{count, plural, one {# file added to the library.} other {# files added to the library.}}",
  ),
  failed: msg("admin.media.failed", "{name}: {reason}"),
  size: msg("admin.media.recommended.size", "Recommended size: {width} × {height} pixels"),
  width: msg("admin.media.recommended.width", "Recommended width: {width} pixels"),
  importUrl: msg("admin.media.import_url", "Add from a URL"),
  importUrlTitle: msg("admin.media.import_url.title", "Add a file from a URL"),
  importUrlHelp: msg(
    "admin.media.import_url.help",
    "The server downloads the file. Only public http and https addresses work.",
  ),
  url: msg("admin.media.url", "Address of the file"),
  alt: msg("admin.media.alt_in", "Alternative text ({language})"),
  add: msg("admin.media.add", "Add"),
  cancel: msg("admin.status.cancel", "Cancel"),
  added: msg("admin.media.added", "Added to the library."),
  required: msg("admin.form.required", "required"),
};

/** Content types as people name them: `image/png` is PNG. */
export const typeNames = (types: readonly string[]) =>
  types.map((type) => type.replace(/^.*\//, "").replace(/\+.*$/, "").toUpperCase()).join(", ");

/** A square thumbnail of a media item, `size` CSS pixels, from its signed variant URLs. */
export function MediaThumb({
  media,
  size = 56,
  className,
}: {
  media: MediaLike | undefined;
  size?: number;
  className?: string;
}) {
  const src = media ? thumbSources(media, size) : null;
  const pdf = media?.contentType === "application/pdf";
  return (
    <span
      className={cn(
        "flex shrink-0 items-center justify-center overflow-hidden rounded-md border bg-muted",
        className,
      )}
      style={{ width: size, height: size }}
    >
      {src ? (
        <img
          src={src.src}
          srcSet={src.srcSet}
          alt=""
          width={size}
          height={size}
          className="size-full object-cover"
          loading="lazy"
          decoding="async"
        />
      ) : pdf ? (
        <FileText className="size-1/3 text-muted-foreground" aria-hidden="true" />
      ) : media && isVideo(media) ? (
        <Film className="size-1/3 text-muted-foreground" aria-hidden="true" />
      ) : typeof media?.contentType === "string" && media.contentType.startsWith("font/") ? (
        <Type className="size-1/3 text-muted-foreground" aria-hidden="true" />
      ) : (
        <ImageOff className="size-1/3 text-muted-foreground" aria-hidden="true" />
      )}
    </span>
  );
}

/** Live media no live row refers to, by id (`GET /v1/media/unused`). */
export function useUnusedMedia() {
  const { org } = useOrg();
  return useQuery(unusedMediaQuery(org.id));
}

/**
 * What a place that asks for an image says about the size to give it: both sides where the image
 * is cropped to a shape, the width alone where it keeps its own.
 */
export function useImageSizeText(): (image: ImageSize) => string {
  const t = useT();
  return (image) =>
    image.height
      ? t(MD.size, { width: image.width, height: image.height })
      : t(MD.width, { width: image.width });
}

/** Refreshes everything that lists media after a change. */
export function useRefreshMedia() {
  const qc = useQueryClient();
  const { org } = useOrg();
  return async () => {
    await Promise.all(
      mediaKeys.changed(org.id).map((queryKey) => qc.invalidateQueries({ queryKey })),
    );
  };
}

interface Job {
  key: number;
  name: string;
  progress: number;
  error?: string;
  done?: boolean;
}

/**
 * A file's type as the picker knows it. A browser names a font file in several ways or not at
 * all, so its extension decides; the server sniffs the bytes whatever is said here.
 */
export function fileType(file: File): string {
  const name = file.name.toLowerCase();
  if (name.endsWith(".ttf")) return "font/ttf";
  if (name.endsWith(".otf")) return "font/otf";
  return file.type;
}

/**
 * A field's types as a file dialog's `accept`: a font type also by its extension, since a system
 * that names no type for `.ttf` would grey the file out.
 */
export const acceptAttribute = (types: readonly string[]) =>
  types
    .flatMap((type) =>
      type === "font/ttf" ? [type, ".ttf"] : type === "font/otf" ? [type, ".otf"] : [type],
    )
    .join(",");

/**
 * Drop or pick files to upload; each shows its progress, and its error mapped from the API's code.
 * `onUploaded` gets each new item.
 */
export function MediaUploader({
  multiple = true,
  onUploaded,
  compact,
  accept,
}: {
  multiple?: boolean;
  onUploaded?: (m: MediaResource) => void;
  compact?: boolean;
  /** The content types the place this uploads for takes; a file of another is not sent. */
  accept?: readonly string[];
}) {
  const t = useT();
  const f = useFormat();
  const toast = useToast();
  const refresh = useRefreshMedia();
  const keep = useKeepMedia();
  const { org } = useOrg();
  const [jobs, setJobs] = useState<Job[]>([]);
  const busy = jobs.some((j) => !j.done && !j.error);
  const patch = (key: number, p: Partial<Job>) =>
    setJobs((js) => js.map((j) => (j.key === key ? { ...j, ...p } : j)));
  const start = async (files: File[]) => {
    const next = files.map((f, i) => ({ key: Date.now() + i, name: f.name, progress: 0 }));
    setJobs((js) => [...js.filter((j) => !j.done), ...next]);
    let ok = 0;
    // One at a time: the server measures and stores each before the next.
    for (const [i, file] of files.entries()) {
      const key = next[i]!.key;
      if (accept && !accept.includes(fileType(file))) {
        patch(key, { error: t(MD.onlyTypes, { types: typeNames(accept) }) });
        continue;
      }
      try {
        const m = await uploadMedia(file, {}, (p) => patch(key, { progress: p }));
        patch(key, { progress: 1, done: true });
        ok++;
        noteAdded(org.id, m);
        keep(m);
        onUploaded?.(m);
      } catch (err) {
        patch(key, { error: uploadErrorMessage(t, f.bytes, err) });
      }
    }
    if (ok) {
      toast({
        title:
          files.length === 1
            ? t(MD.uploaded, { name: files[0]!.name })
            : t(MD.uploadedCount, { count: ok }),
        tone: "success",
      });
      await refresh();
    }
  };
  return (
    <div className="flex flex-col gap-2">
      <FileDrop
        onFiles={(f) => void start(f)}
        accept={accept ? acceptAttribute(accept) : MEDIA_ACCEPT}
        multiple={multiple}
        disabled={busy && !multiple}
        pickLabel={multiple ? t(MD.pick) : t(MD.pickOne)}
        className={compact ? "p-4" : undefined}
      >
        <Upload className="size-6" aria-hidden="true" />
        <span>
          <span className="block font-medium text-foreground">
            {multiple ? t(MD.drop) : t(MD.dropOne)}
          </span>
          <span className="block text-xs">{accept ? typeNames(accept) : t(MD.types)}</span>
        </span>
      </FileDrop>
      {jobs.length ? (
        <ul className="flex flex-col gap-2" aria-live="polite">
          {jobs.map((j) => (
            <li key={j.key} className="flex flex-col gap-1 text-sm">
              <span className="flex items-center gap-2">
                {j.error ? (
                  <CircleAlert className="size-4 shrink-0 text-destructive" aria-hidden="true" />
                ) : j.done ? (
                  <CircleCheck className="size-4 shrink-0 text-success" aria-hidden="true" />
                ) : null}
                {/* A file name is cut to one line; a reason is read whole. */}
                <span
                  className={cn(
                    "min-w-0 flex-1",
                    j.error ? "break-words text-destructive" : "truncate",
                  )}
                >
                  {j.error ? t(MD.failed, { name: j.name, reason: j.error }) : j.name}
                </span>
              </span>
              {!j.error && !j.done ? (
                <Progress
                  value={Math.round(j.progress * 100)}
                  max={100}
                  label={t(MD.uploading, { name: j.name })}
                />
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** Adds a file the server downloads from a URL (`POST /v1/media/import`). */
export function UrlImportDialog({
  defaultLocale,
  languageName,
  onAdded,
}: {
  defaultLocale: string;
  languageName: string;
  onAdded?: (m: MediaResource) => void;
}) {
  const t = useT();
  const f = useFormat();
  const { org } = useOrg();
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState("");
  const [alt, setAlt] = useState("");
  const [error, setError] = useState<string | null>(null);
  const add = useWrite({
    run: async () => {
      const m = await api.media.import({
        url: url.trim(),
        ...(alt.trim() ? { alt: { [defaultLocale]: alt.trim() } } : {}),
      });
      noteAdded(org.id, m);
      return m;
    },
    done: t(MD.added),
    invalidates: mediaKeys.changed(org.id),
    after: (m) => {
      onAdded?.(m);
      setOpen(false);
      setUrl("");
      setAlt("");
    },
    failure: (err) => setError(uploadErrorMessage(t, f.bytes, err)),
  });
  const busy = add.isPending;
  const submit = () => {
    setError(null);
    add.mutate();
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setError(null);
      }}
      title={t(MD.importUrlTitle)}
      description={t(MD.importUrlHelp)}
      trigger={
        <Button variant="outline" size="sm">
          <Link2 aria-hidden="true" />
          <span>{t(MD.importUrl)}</span>
        </Button>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Field label={t(MD.url)} requiredLabel={t(MD.required)} error={error ?? undefined}>
          <Input
            type="url"
            inputMode="url"
            required
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            placeholder="https://" // i18n-ignore: the start of an address
            disabled={busy}
          />
        </Field>
        <Field label={t(MD.alt, { language: languageName })}>
          <Input
            value={alt}
            onChange={(e) => setAlt(e.target.value)}
            lang={defaultLocale}
            disabled={busy}
          />
        </Field>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" onClick={() => setOpen(false)} disabled={busy}>
            {t(MD.cancel)}
          </Button>
          <Button type="submit" disabled={busy || !url.trim()} aria-busy={busy || undefined}>
            {t(MD.add)}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
