/**
 * Where a new form starts: a template to pick, before the builder. Nothing is created by picking
 * one: the builder opens on the template's fields and texts, and the form exists once it is saved.
 */
import { msg } from "@openodeon/i18n";
import { cn } from "@openodeon/ui";
import {
  ClipboardList,
  FilePlus,
  HandHeart,
  Mail,
  MessageSquare,
  PackageSearch,
  Trophy,
  type LucideIcon,
} from "lucide-react";
import { useT } from "../../i18n/i18n.tsx";
import { TEMPLATES, type FormTemplate, type TemplateId } from "./templates.ts";

const NF = {
  heading: msg("admin.forms.template.heading", "Start from a template"),
  intro: msg(
    "admin.forms.template.intro",
    "Pick the closest one: everything in it can be changed. Nothing is created until you save.",
  ),
};

const ICONS: Record<TemplateId, LucideIcon> = {
  contact: MessageSquare,
  volunteers: HandHeart,
  contest: Trophy,
  survey: ClipboardList,
  newsletter: Mail,
  "lost-and-found": PackageSearch,
  blank: FilePlus,
};

export function TemplateChooser({
  onChoose,
  busy,
}: {
  onChoose(template: FormTemplate): void;
  /** A template was picked and its texts are being read. */
  busy: boolean;
}) {
  const t = useT();
  return (
    <section aria-labelledby="form-templates-heading" className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 id="form-templates-heading" className="text-base font-semibold">
          {t(NF.heading)}
        </h2>
        <p className="text-sm text-muted-foreground">{t(NF.intro)}</p>
      </div>
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" data-testid="form-templates">
        {TEMPLATES.map((template) => {
          const Icon = ICONS[template.id];
          return (
            <li key={template.id} className="flex">
              <button
                type="button"
                disabled={busy}
                onClick={() => onChoose(template)}
                data-testid={`form-template-${template.id}`}
                className={cn(
                  "group flex w-full flex-col gap-3 rounded-lg border bg-surface p-4 text-start transition-[border-color,box-shadow] duration-150 hover:border-foreground hover:shadow-sm disabled:opacity-60",
                  template.id === "blank" && "border-dashed",
                )}
              >
                <span className="flex items-center gap-3">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-muted text-foreground">
                    <Icon className="size-[1.125rem]" aria-hidden="true" />
                  </span>
                  <span className="text-[0.9375rem] font-semibold">{t(template.name)}</span>
                </span>
                <span className="text-sm text-pretty text-muted-foreground">
                  {t(template.summary)}
                </span>
                {template.contains.length ? (
                  <ul className="flex flex-col gap-1 text-[0.8125rem] text-muted-foreground">
                    {template.contains.map((line) => (
                      <li key={line.id} className="flex gap-2">
                        <span
                          aria-hidden="true"
                          className="mt-[0.45rem] size-1 shrink-0 rounded-full bg-current opacity-60"
                        />
                        {t(line)}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
