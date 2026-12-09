/** The questions asked before a selection is published, unpublished, scheduled or deleted. */
import { Alert, Button, ConfirmDialog, Dialog, Field, Input } from "@openodeon/ui";
import { useId, useState } from "react";
import { publicationState, ST } from "../../content/status.tsx";
import { fromZonedInput } from "../../forms/time.ts";
import { useT } from "../../i18n/i18n.tsx";
import { DL } from "./strings.ts";
import type { ListState } from "./use-data-list.ts";

export function BulkDialogs({ list, timeZone }: { list: ListState; timeZone: string }) {
  const t = useT();
  const { bulk, setBulk, scheduling, setScheduling, picked, runBulk } = list;
  return (
    <>
      <ConfirmDialog
        open={bulk !== null}
        onOpenChange={(o) => !o && setBulk(null)}
        title={
          bulk === "delete"
            ? t(DL.bulkDeleteTitle, { count: picked.length })
            : bulk === "unpublish"
              ? t(DL.bulkUnpublishTitle, { count: picked.length })
              : t(DL.bulkPublishTitle, { count: picked.length })
        }
        description={
          bulk === "delete"
            ? t(DL.bulkDeleteBody, { count: picked.length })
            : bulk === "unpublish"
              ? t(DL.bulkUnpublishBody, { count: picked.length })
              : t(DL.bulkPublishBody, { count: picked.length })
        }
        confirmLabel={
          bulk === "delete" ? t(ST.delete) : bulk === "unpublish" ? t(ST.unpublish) : t(ST.publish)
        }
        cancelLabel={t(DL.cancel)}
        destructive={bulk === "delete"}
        onConfirm={() => bulk && runBulk(bulk)}
      />
      <BulkSchedule
        open={scheduling}
        onOpenChange={setScheduling}
        count={picked.length}
        published={picked.filter((i) => publicationState(i) === "published").length}
        timeZone={timeZone}
        onConfirm={(at) => runBulk("schedule", at)}
      />
    </>
  );
}

/**
 * The time to publish a selection at, in the edition's time zone. Published items among them go
 * offline until then: the dialog says how many.
 */
function BulkSchedule({
  open,
  onOpenChange,
  count,
  published,
  timeZone,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  count: number;
  published: number;
  timeZone: string;
  onConfirm: (publishedAt: string) => Promise<void>;
}) {
  const t = useT();
  const form = useId();
  const [when, setWhen] = useState("");
  const [past, setPast] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (o) setWhen("");
        setPast(false);
        onOpenChange(o);
      }}
      title={t(DL.bulkScheduleTitle, { count })}
      description={t(DL.bulkScheduleBody, { count, zone: timeZone })}
      footer={
        <>
          <Button variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>
            {t(DL.cancel)}
          </Button>
          <Button type="submit" form={form} disabled={!when || busy} aria-busy={busy}>
            {t(ST.schedule)}
          </Button>
        </>
      }
    >
      {published ? (
        <Alert tone="warning">{t(DL.bulkScheduleOffline, { count: published })}</Alert>
      ) : null}
      <form
        id={form}
        onSubmit={async (e) => {
          e.preventDefault();
          const at = fromZonedInput(when, timeZone);
          if (!at || Date.parse(at) <= Date.now()) return setPast(true);
          setBusy(true);
          try {
            await onConfirm(at);
            onOpenChange(false);
          } finally {
            setBusy(false);
          }
        }}
      >
        <Field label={t(ST.scheduleAt)} error={past ? t(ST.schedulePast) : undefined}>
          <Input
            type="datetime-local"
            required
            autoFocus
            value={when}
            onChange={(e) => {
              setWhen(e.target.value);
              setPast(false);
            }}
            className="w-auto self-start"
          />
        </Field>
      </form>
    </Dialog>
  );
}
