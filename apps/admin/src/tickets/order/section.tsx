/** The frame of an order's page: a section with its heading, and a list of terms. */
import type { ReactNode } from "react";

/** A section of the order's page: a heading and what it holds. */
export function Section({
  id,
  title,
  help,
  children,
}: {
  id: string;
  title: string;
  help?: string;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={`order-${id}`} className="flex min-w-0 flex-col gap-2">
      <h2 id={`order-${id}`} className="text-base font-semibold">
        {title}
      </h2>
      {help ? <p className="text-sm text-muted-foreground">{help}</p> : null}
      {children}
    </section>
  );
}

/** Terms and their values, two columns from tablet width. */
export function Facts({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-2 rounded-lg border bg-surface p-4 text-sm sm:grid-cols-[max-content_1fr]">
      {items.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-muted-foreground">{k}</dt>
          <dd className="min-w-0 wrap-anywhere">{v}</dd>
        </div>
      ))}
    </dl>
  );
}
