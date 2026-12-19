/** The download of the store file a build kept on the server (a build made as a file). */
import { msg } from "@openodeon/i18n";
import type { Build } from "@openodeon/sdk";
import { Button } from "@openodeon/ui";
import { Download } from "lucide-react";
import { api } from "../../api/client.ts";
import { useWrite } from "../../api/write.ts";
import { useT } from "../../i18n/i18n.tsx";

export const AD = {
  download: msg("admin.app.lanes.download", "Download {name}"),
};

/** Downloads the file a build kept, under its own name. */
async function downloadArtifact(buildId: string, name: string) {
  const res = await api.builds.artifactFile(buildId, name);
  const href = URL.createObjectURL(await res.blob());
  const a = document.createElement("a");
  a.href = href;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}

/** The button that downloads the store file a `file` build kept. */
export function ArtifactDownload({ build, name }: { build: Build; name: string }) {
  const t = useT();
  const get = useWrite({ run: () => downloadArtifact(build.id, name) });
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={get.isPending}
      onClick={() => get.mutate()}
      data-testid="artifact-download"
    >
      <Download aria-hidden="true" />
      {t(AD.download, { name })}
    </Button>
  );
}
