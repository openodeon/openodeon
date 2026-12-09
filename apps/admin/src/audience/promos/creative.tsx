/**
 * A banner's image as the editor shows it: the image per language with the safe zone drawn over it
 * (`PromoImageRow`), and the banner as it will look (`PromoPreview`): the image alone, at the width
 * of the content column at its own ratio, in a phone frame or at page width.
 *
 * The preview draws this one banner. Which banner a slot shows, and where a list puts them, is
 * decided by the picking rules of the Rust core, which the preview does not run.
 */
import { msg } from "@openodeon/i18n";
import { cn } from "@openodeon/ui";
import { ImageOff, Smartphone, Monitor } from "lucide-react";
import { useContext, useState } from "react";
import { itemLabel, useLookup } from "../../content/context.tsx";
import type { FieldDesc } from "../../forms/describe.ts";
import { FieldRow, type Values } from "../../forms/schema-form.tsx";
import type { FormErrors } from "../../forms/validate.ts";
import { EditLocale } from "../../forms/widget.ts";
import { useFormat } from "../../i18n/format.ts";
import { languageName, useI18n, useT } from "../../i18n/i18n.tsx";
import { Segmented } from "../../lists/segmented.tsx";
import { previewSource, type MediaLike } from "../../media/variants.ts";
import { RECOMMENDED, SAFE_INSET, SAFE_ZONE } from "./model.ts";

export const CR = {
  safeZoneHelp: msg(
    "admin.promos.image.safe_zone_help",
    "The dashed frame is the middle {safe}: keep text and logos inside it.",
  ),
  size: msg("admin.promos.image.size", "{width} × {height} pixels"),
  recommended: msg("admin.promos.image.recommended", "The recommended size."),
  otherRatio: msg(
    "admin.promos.image.other_ratio",
    "Not the recommended {width} × {height}: it shows at its own proportions, nothing is cropped.",
  ),
  small: msg(
    "admin.promos.image.small",
    "Narrower than {width} pixels: it may look blurred at page width.",
  ),
  phone: msg("admin.promos.preview.phone", "Phone"),
  page: msg("admin.promos.preview.page", "Page"),
  device: msg("admin.promos.preview.device", "Shown on"),
  shownAt: msg(
    "admin.promos.preview.shown_at",
    "{width} × {height} pixels on a {screen} pixels wide screen.",
  ),
  noImage: msg("admin.promos.preview.no_image", "Choose an image to see the banner."),
  inLanguage: msg("admin.promos.preview.in_language", "In {language}"),
};

/** The screen widths the preview shows, and the content's width on them, in CSS pixels. */
const PHONE = { screen: 393, content: 393 - 2 * 16 };
const PAGE = { screen: 1280, content: 1280 - 2 * 51 };

type Images = Record<string, string> | undefined;

/** The image a locale shows: its own, else the default locale's. */
export function imageOf(images: Images, locale: string, defaultLocale: string): string | null {
  return images?.[locale] ?? images?.[defaultLocale] ?? null;
}

const sizeOf = (m: MediaLike | undefined) =>
  typeof m?.width === "number" && typeof m?.height === "number"
    ? { width: m.width, height: m.height }
    : null;

/**
 * The image field of a promo: the media picker of the locale being edited (the default locale's
 * image shows where a locale has none), then the image with its safe zone, its size, and what
 * differs from the recommended one.
 */
export function PromoImageRow({
  field,
  values,
  set,
  errors,
  disabled,
  locales,
}: {
  field: FieldDesc;
  values: Values;
  set: (name: string, value: unknown) => void;
  errors: FormErrors;
  disabled: boolean;
  locales: string[];
}) {
  const t = useT();
  const f = useFormat();
  const locale = useContext(EditLocale) ?? locales[0] ?? "";
  const media = useLookup("media");
  const images = values[field.name] as Images;
  const id = imageOf(images, locale, locales[0] ?? locale);
  const item = id ? media.byId.get(id) : undefined;
  const size = sizeOf(item);
  const src = item ? previewSource(item, 600) : null;
  const exact = size?.width === RECOMMENDED.width && size.height === RECOMMENDED.height;
  const sameRatio =
    size && Math.abs(size.width / size.height - RECOMMENDED.width / RECOMMENDED.height) < 0.01;
  return (
    <div className="flex flex-col gap-3">
      <FieldRow
        field={field}
        value={values[field.name]}
        onChange={(v) => set(field.name, v)}
        error={errors[field.name]}
        locales={locales}
        locale={locale}
        disabled={disabled}
      />
      {id ? (
        <figure className="flex max-w-lg flex-col gap-2" data-testid="promo-creative">
          <div
            className="relative w-full overflow-hidden rounded-md border bg-muted"
            style={{ aspectRatio: size ? `${size.width} / ${size.height}` : "10 / 3" }}
          >
            {src ? (
              <img src={src} alt="" className="absolute inset-0 size-full object-cover" />
            ) : null}
            <span
              aria-hidden="true"
              className="pointer-events-none absolute rounded-sm border-2 border-dashed border-white mix-blend-difference"
              style={{
                insetInline: `${SAFE_INSET.x * 100}%`,
                insetBlock: `${SAFE_INSET.y * 100}%`,
              }}
            />
          </div>
          <figcaption className="flex flex-col gap-0.5 text-xs text-muted-foreground">
            <span>
              {t(CR.safeZoneHelp, {
                safe: t(CR.size, {
                  width: f.number(SAFE_ZONE.width),
                  height: f.number(SAFE_ZONE.height),
                }),
              })}
            </span>
            {size ? (
              <span>
                {t(CR.size, { width: f.number(size.width), height: f.number(size.height) })}
                {". "}
                {exact
                  ? t(CR.recommended)
                  : sameRatio
                    ? null
                    : t(CR.otherRatio, {
                        width: f.number(RECOMMENDED.width),
                        height: f.number(RECOMMENDED.height),
                      })}
              </span>
            ) : null}
            {size && size.width < RECOMMENDED.width ? (
              <span className="text-warning">
                {t(CR.small, { width: f.number(RECOMMENDED.width) })}
              </span>
            ) : null}
          </figcaption>
        </figure>
      ) : null}
    </div>
  );
}

/** The banner in the phone frame or at page width, in the locale being edited. */
export function PromoPreview({ images, locales }: { images: Images; locales: string[] }) {
  const t = useT();
  const f = useFormat();
  const { locale: ui } = useI18n();
  const locale = useContext(EditLocale) ?? locales[0] ?? "";
  const media = useLookup("media");
  const [device, setDevice] = useState<"phone" | "page">("phone");
  const id = imageOf(images, locale, locales[0] ?? locale);
  const item = id ? media.byId.get(id) : undefined;
  const size = sizeOf(item);
  const frame = device === "phone" ? PHONE : PAGE;
  const src = item ? previewSource(item, device === "phone" ? 400 : 1200) : null;
  const alt = item ? itemLabel("media", item, [locale, ...locales], "") : "";
  const picture = (
    <div
      className="relative w-full overflow-hidden rounded-[inherit] bg-muted"
      style={{ aspectRatio: size ? `${size.width} / ${size.height}` : "10 / 3" }}
    >
      {src ? (
        <img src={src} alt={alt} className="absolute inset-0 size-full object-cover" />
      ) : (
        <span className="absolute inset-0 flex items-center justify-center text-muted-foreground">
          <ImageOff className="size-5" aria-hidden="true" />
        </span>
      )}
    </div>
  );
  const banner =
    device === "phone" ? (
      <div className="rounded-md border border-foreground/10" data-testid="promo-preview-figure">
        {picture}
      </div>
    ) : (
      <div className="rounded-[inherit]" data-testid="promo-preview-figure">
        {picture}
      </div>
    );
  // Grey lines stand for what is around the banner: the content above and under it.
  const lines = (n: number) =>
    Array.from({ length: n }, (_, i) => (
      <span
        key={i}
        aria-hidden="true"
        className={cn("block h-2 rounded-full bg-muted", i % 3 === 2 ? "w-2/3" : "w-full")}
      />
    ));
  return (
    <div className="flex flex-col gap-3" data-testid="promo-preview">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Segmented
          label={t(CR.device)}
          value={device}
          onChange={setDevice}
          options={[
            { value: "phone", label: t(CR.phone), mark: <Smartphone className="size-3.5" /> },
            { value: "page", label: t(CR.page), mark: <Monitor className="size-3.5" /> },
          ]}
        />
        {locales.length > 1 ? (
          <span className="text-xs text-muted-foreground">
            {t(CR.inLanguage, { language: languageName(locale, ui) })}
          </span>
        ) : null}
      </div>
      {!id ? (
        <p className="text-sm text-muted-foreground">{t(CR.noImage)}</p>
      ) : device === "phone" ? (
        <div className="mx-auto w-full max-w-[17rem] rounded-[2rem] border-[6px] border-foreground/85 bg-background p-3 pt-6 shadow-sm">
          <div className="flex flex-col gap-2.5">
            {lines(3)}
            {banner}
            {lines(4)}
          </div>
        </div>
      ) : (
        <div className="w-full overflow-hidden rounded-lg border bg-background shadow-sm">
          <div className="flex h-5 items-center gap-1 border-b bg-muted/60 px-2" aria-hidden="true">
            <span className="size-1.5 rounded-full bg-foreground/25" />
            <span className="size-1.5 rounded-full bg-foreground/25" />
            <span className="size-1.5 rounded-full bg-foreground/25" />
          </div>
          <div className="flex flex-col gap-2.5 px-[4%] py-4">
            {lines(2)}
            <div className="rounded-md">{banner}</div>
            {lines(3)}
          </div>
        </div>
      )}
      {id && size ? (
        <p className="text-xs text-muted-foreground">
          {t(CR.shownAt, {
            width: f.number(frame.content),
            height: f.number(Math.round((frame.content * size.height) / size.width)),
            screen: f.number(frame.screen),
          })}
        </p>
      ) : null}
    </div>
  );
}
