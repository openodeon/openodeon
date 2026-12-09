/** What an order holds: its tickets with what staff do to each, or its lines before it is paid. */
import type { OrderDetail } from "@openodeon/sdk";
import { Badge, Button, Table, TBody, Td, Th, THead, Tr } from "@openodeon/ui";
import { useOrg } from "../../auth/session.tsx";
import { useEventCtx } from "../../content/context.tsx";
import { useFormat } from "../../i18n/format.ts";
import { useT } from "../../i18n/i18n.tsx";
import { TicketStateBadge } from "../order-parts.tsx";
import { useMoney } from "../shared.tsx";
import { canRefundState as refundState, discountCodeOf, refundable, type Dialog } from "./model.ts";
import { Section } from "./section.tsx";
import { OD } from "./strings.ts";

/** A session of the order, and it in words: its title, its start and its place. */
function useSessionText(d: OrderDetail) {
  const f = useFormat();
  const ctx = useEventCtx();
  const at = (v: string) => f.dateTime(v, ctx.timeZone);
  const sessionOf = (id: string | undefined) => d.sessions.find((s) => s.id === id);
  const sessionText = (id: string | undefined) => {
    const s = sessionOf(id);
    if (!s) return "";
    return [s.title ?? s.label, s.startsAt ? at(s.startsAt) : null, s.placeName]
      .filter(Boolean)
      .join(" · ");
  };
  return { sessionOf, sessionText };
}

/** The order's tickets, a pass followed by its bookings. */
export function TicketsSection({
  detail: d,
  setDialog,
}: {
  detail: OrderDetail;
  setDialog: (dialog: Dialog) => void;
}) {
  const t = useT();
  const f = useFormat();
  const money = useMoney();
  const { can } = useOrg();
  const { sessionOf, sessionText } = useSessionText(d);
  const cur = d.order.currency;
  const write = can("orders:write");
  const refund = can("orders:refund");
  const scan = can("checkin:scan");
  // A pass's bookings follow it, by their sessions' start as the server gives them.
  const bookingsOf = (id: string) => d.tickets.filter((x) => x.bookedWith === id);
  const ticketRows = d.tickets
    .filter((x) => !x.bookedWith || !d.tickets.some((p) => p.id === x.bookedWith))
    .flatMap((x) => [x, ...bookingsOf(x.id)]);
  const nameOf = (id: string) => d.tickets.find((x) => x.id === id)?.name ?? "";
  const canRefundState = refundState(d.order);
  const discountCode = discountCodeOf(d);
  return (
    <Section id="tickets" title={t(OD.tickets)}>
      <Table>
        <THead>
          <Tr>
            <Th>{t(OD.type)}</Th>
            <Th>{t(OD.session)}</Th>
            <Th>{t(OD.holder)}</Th>
            <Th className="text-end">{t(OD.price)}</Th>
            <Th>{t(OD.state)}</Th>
            {write || refund || scan ? (
              <Th>
                <span className="sr-only">{t(OD.actions)}</span>
              </Th>
            ) : null}
          </Tr>
        </THead>
        <TBody>
          {ticketRows.map((x) => (
            <Tr key={x.id}>
              <Td className={x.bookedWith ? "ps-8" : undefined}>
                <span className="flex flex-col">
                  <span className="font-medium">{x.name}</span>
                  {x.bookedWith ? (
                    <span className="text-xs text-muted-foreground">
                      {t(OD.bookedWith, { name: nameOf(x.bookedWith) })}
                    </span>
                  ) : null}
                  {x.pass ? (
                    <span className="text-xs text-muted-foreground">
                      {x.pass.maxUses !== undefined
                        ? t(OD.passUsesOf, {
                            uses: f.number(x.pass.uses),
                            max: f.number(x.pass.maxUses),
                          })
                        : t(OD.passUses, { uses: x.pass.uses })}
                    </span>
                  ) : null}
                </span>
              </Td>
              <Td className="text-sm">
                {sessionText(x.sessionId)}
                {sessionOf(x.sessionId)?.cancelled ? (
                  <Badge tone="warning" className="ms-1">
                    {t(OD.sessionCancelled)}
                  </Badge>
                ) : null}
              </Td>
              <Td className="text-sm">{x.holderName ?? ""}</Td>
              <Td className="text-end tabular-nums">
                <span className="flex flex-col items-end">
                  <span>{money(x.price, cur)}</span>
                  {x.discount > 0 ? (
                    <span className="text-xs text-muted-foreground">
                      {t(OD.discount, {
                        amount: money(x.discount, cur),
                        code: discountCode ?? "",
                      })}
                    </span>
                  ) : null}
                </span>
              </Td>
              <Td>
                <TicketStateBadge ticket={x} />
              </Td>
              {write || refund || scan ? (
                <Td className="text-end whitespace-nowrap">
                  {scan && x.state === "valid" ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={t(OD.checkInLabel, { name: x.name })}
                      onClick={() => setDialog({ kind: "checkIn", ticket: x })}
                    >
                      {t(OD.checkIn)}
                    </Button>
                  ) : null}
                  {write && x.state !== "cancelled" ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={t(OD.cancelTicketLabel, { name: x.name })}
                      onClick={() => setDialog({ kind: "cancelTicket", ticket: x })}
                    >
                      {t(OD.cancelTicket)}
                    </Button>
                  ) : null}
                  {refund && canRefundState && refundable(x) ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={t(OD.refundTicketLabel, { name: x.name })}
                      onClick={() => setDialog({ kind: "refund", ticket: x })}
                    >
                      {t(OD.refund)}
                    </Button>
                  ) : null}
                </Td>
              ) : null}
            </Tr>
          ))}
        </TBody>
      </Table>
    </Section>
  );
}

/** The lines of an order not paid yet. */
export function LinesSection({ detail: d }: { detail: OrderDetail }) {
  const t = useT();
  const f = useFormat();
  const money = useMoney();
  const { sessionText } = useSessionText(d);
  const cur = d.order.currency;
  return (
    <Section id="lines" title={t(OD.lines)} help={t(OD.linesHelp)}>
      <Table>
        <THead>
          <Tr>
            <Th>{t(OD.type)}</Th>
            <Th>{t(OD.session)}</Th>
            <Th className="text-end">{t(OD.quantity)}</Th>
            <Th className="text-end">{t(OD.price)}</Th>
            <Th className="text-end">{t(OD.total)}</Th>
          </Tr>
        </THead>
        <TBody>
          {d.lines.map((l) => (
            <Tr key={l.id}>
              <Td className="font-medium">{l.name}</Td>
              <Td className="text-sm">{sessionText(l.sessionId)}</Td>
              <Td className="text-end tabular-nums">{f.number(l.quantity)}</Td>
              <Td className="text-end tabular-nums">{money(l.price, cur)}</Td>
              <Td className="text-end tabular-nums">{money(l.total, cur)}</Td>
            </Tr>
          ))}
        </TBody>
      </Table>
    </Section>
  );
}
