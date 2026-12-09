import { msg } from "@openodeon/i18n";
import { Button } from "@openodeon/ui";
import { Link } from "@tanstack/react-router";
import { SearchX } from "lucide-react";
import { useT } from "../i18n/i18n.tsx";
import { StatePanel, useDocumentTitle } from "../shell/page.tsx";

const N = {
  title: msg("admin.notfound.title", "Page not found"),
  body: msg(
    "admin.notfound.body",
    "This address does not lead anywhere. It may have changed, or the item was deleted.",
  ),
  home: msg("admin.notfound.home", "Go to the start page"),
};

export function NotFoundPage() {
  const t = useT();
  useDocumentTitle(t(N.title));
  return (
    <StatePanel icon={<SearchX />} title={t(N.title)} description={t(N.body)}>
      <Button asChild variant="outline">
        <Link to="/">{t(N.home)}</Link>
      </Button>
    </StatePanel>
  );
}
