/**
 * The duplicate report (H7), a tab of check-in, read with `checkin:scan`: each ticket admitted
 * more than once on one list, by phones that decided offline or in fast mode, with every such
 * scan's device and time. The order's code links to the order for a role that reads orders, and
 * the server names the holder for that role only. A scan of the report can be undone here, which
 * takes it out of the report.
 */
import { msg } from "@openodeon/i18n";
import type { CheckInScan } from "@openodeon/sdk";
import {
  Badge,
  Button,
  EmptyState,
  Field,
  Select,
  Table,
  TBody,
  Td,
  Th,
  THead,
  Tr,
} from "@openodeon/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { CopyCheck, Undo2 } from "lucide-react";
import { useState } from "react";
import { api } from "../api/client.ts";
import { useOrg } from "../auth/session.tsx";
import { pickText, useEventCtx } from "../content/context.tsx";
import { useFormat } from "../i18n/format.ts";
import { useT } from "../i18n/i18n.tsx";
import { Loading, LoadError, PageHeader, useDocumentTitle } from "../shell/page.tsx";
import {
  CheckInForbidden,
  CheckInTabs,
  CI,
  UndoScan,
  useDeviceText,
  useListName,
  useListViews,
} from "./checkin.tsx";
import { useTicketPaths } from "./paths.ts";
import { allTypesQuery, checkInKeys } from "./queries.ts";

export const DU = {
  intro: msg(
    "admin.tickets.checkin.duplicates.intro",
    "Tickets that got in more than once on the same list. Online, a ticket gets in once; two phones that decided offline, or a list in fast mode, can each let it in before they upload. Check the order, and undo a scan that was a mistake.",
  ),
  list: msg("admin.tickets.checkin.duplicates.list", "List"),
  anyList: msg("admin.tickets.checkin.duplicates.any_list", "Every list"),
  none: msg("admin.tickets.checkin.duplicates.none", "No ticket got in twice on one list."),
  colTicket: msg("admin.tickets.checkin.column.ticket", "Ticket"),
  colScans: msg("admin.tickets.checkin.duplicates.column.scans", "Its scans"),
};

export function CheckInDuplicatesScreen() {
  const t = useT();
  const { can } = useOrg();
  useDocumentTitle(t(CI.duplicates));
  if (!can("checkin:scan")) return <CheckInForbidden />;
  return <Duplicates />;
}

function Duplicates() {
  const t = useT();
  const f = useFormat();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const paths = useTicketPaths();
  const listName = useListName();
  const deviceText = useDeviceText();
  const { views } = useListViews();
  const types = useQuery(allTypesQuery(org.id, ctx.edition!.id));
  const [list, setList] = useState("");
  const [undoing, setUndoing] = useState<CheckInScan | null>(null);
  const edition = ctx.edition!.id;
  const q = useQuery({
    queryKey: checkInKeys.duplicates(org.id, edition, list),
    queryFn: () => api.checkin.duplicates({ edition, ...(list ? { list } : {}) }),
  });
  const orders = can("orders:read");
  const nameOfList = (id: string) => {
    const v = views.find((x) => x.id === id);
    return v ? listName(v.live) : "";
  };
  const typeName = (id: string) =>
    pickText(types.data?.find((x) => x.id === id)?.name, ctx.locales) ?? "";
  return (
    <>
      <PageHeader title={t(CI.title)} description={t(DU.intro)} />
      <CheckInTabs current="duplicates" />
      <div className="mb-4 flex flex-wrap items-end gap-2">
        <Field label={t(DU.list)}>
          <Select
            value={list}
            className="w-auto max-w-80"
            onChange={(e) => setList(e.target.value)}
          >
            <option value="">{t(DU.anyList)}</option>
            {views.map((v) => (
              <option key={v.id} value={v.id}>
                {listName(v.live)}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      {q.isLoading ? (
        <Loading shape="table" />
      ) : q.error ? (
        <LoadError error={q.error} retry={() => void q.refetch()} />
      ) : !q.data?.items.length ? (
        <EmptyState icon={<CopyCheck aria-hidden="true" />} title={t(DU.none)} />
      ) : (
        <Table>
          <THead>
            <Tr>
              <Th>{t(DU.colTicket)}</Th>
              <Th>{t(CI.colOrder)}</Th>
              <Th>{t(DU.list)}</Th>
              <Th>{t(DU.colScans)}</Th>
            </Tr>
          </THead>
          <TBody>
            {q.data.items.map((d) => (
              <Tr key={`${d.ticketId}:${d.listId}`}>
                <Td className="align-top text-sm">
                  <span className="flex flex-col">
                    <span className="font-medium">{typeName(d.ticketTypeId)}</span>
                    {d.holderName ? (
                      <span className="text-xs text-muted-foreground">{d.holderName}</span>
                    ) : null}
                  </span>
                </Td>
                <Td className="align-top font-mono text-sm">
                  {orders ? (
                    <Link to={paths.order(d.orderId)} className="hover:underline">
                      {d.orderCode}
                    </Link>
                  ) : (
                    d.orderCode
                  )}
                </Td>
                <Td className="align-top text-sm">
                  <Link to={paths.checkInList(d.listId)} className="hover:underline">
                    {nameOfList(d.listId)}
                  </Link>
                </Td>
                <Td className="text-sm">
                  <ul className="flex flex-col gap-1">
                    {d.scans.map((s) => (
                      <li key={s.id} className="flex flex-wrap items-center gap-2">
                        <span className="tabular-nums">
                          {f.dateTime(s.scannedAt, ctx.timeZone)}
                        </span>
                        <span>{deviceText(s)}</span>
                        {s.offline ? <Badge tone="neutral">{t(CI.offline)}</Badge> : null}
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={t(CI.undoOf, {
                            ticket: typeName(d.ticketTypeId),
                            time: f.dateTime(s.scannedAt, ctx.timeZone),
                          })}
                          onClick={() => setUndoing(s)}
                        >
                          <Undo2 aria-hidden="true" />
                          {t(CI.undo)}
                        </Button>
                      </li>
                    ))}
                  </ul>
                </Td>
              </Tr>
            ))}
          </TBody>
        </Table>
      )}
      <UndoScan scan={undoing} onClose={() => setUndoing(null)} />
    </>
  );
}
