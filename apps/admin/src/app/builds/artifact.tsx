/** The download of the store file a build kept on the server (a build made as a file). */
import { msg } from "@openodeon/i18n";
import type { Build } from "@openodeon/sdk";
import { Button } from "@openodeon/ui";
import { Download } from "lucide-react";
import { useT } from "../../i18n/i18n.tsx";

export const AD = {
  download: msg("admin.app.lanes.download", "Download {name}"),
};

/**
 * The link that downloads the store file a `file` build kept. A link of the browser's own, under
 * the member's session: the file is in its downloads from the first byte, with its progress.
 */
export function ArtifactDownload({ build, name }: { build: Build; name: string }) {
  const t = useT();
  return (
    <Button asChild variant="outline" size="sm">
      <a
        href={`/v1/builds/${build.id}/artifacts/${encodeURIComponent(name)}/file`}
        download={name}
        data-testid="artifact-download"
      >
        <Download aria-hidden="true" />
        {t(AD.download, { name })}
      </a>
    </Button>
  );
}
