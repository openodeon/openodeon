/**
 * The way back from a site screen to its list (a page to the pages, a form to the forms): a small
 * link above the screen's title.
 */
import { Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";

export function SiteBackLink({ to, label }: { to: string; label: string }) {
  return (
    <Link
      to={to}
      className="inline-flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
    >
      <ArrowLeft className="size-4" aria-hidden="true" />
      {label}
    </Link>
  );
}
