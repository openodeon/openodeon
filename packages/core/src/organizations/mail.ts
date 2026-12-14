/**
 * The organization's mail identity: the name mail sent on its behalf goes out
 * under and the address replies go to. Invitations and form notifications use it; sign-in codes
 * are no organization's and keep the install's identity. The sender address stays the install's
 * `ODEON_MAIL_FROM`, which the install's SPF and DKIM cover; the organization only names it and
 * sets `Reply-To`.
 *
 * Its owners and admins write it (`members:manage`, which tokens and support access never hold);
 * every member reads it, and the operator API reads it. A value can never break a header: the
 * name refuses control characters (so no line break can start another header) and the mailer
 * quotes or encodes it; the reply address is a plain `local@domain` without spaces, control
 * characters, angle brackets, quotes, commas or semicolons. The table's checks say the same.
 */
import { schema, type Db, type Tx } from "@openodeon/db";
import { eq } from "drizzle-orm";
import { z } from "zod";
import type { CallerContext } from "../access/context.ts";
import { runRead, runWrite } from "../write/path.ts";

export const MAIL_FROM_NAME_MAX = 100;

/** No control character (C0, DEL, C1): nothing that could end a header line. */
const NO_CONTROL = /^[^\p{Cc}]*$/u;
/**
 * One address, `local@domain`, nothing a header could read as a second one or a comment: the
 * rule for the organization's reply address, which the mailer checks again before it sends.
 */
export const PLAIN_MAIL_ADDRESS =
  /^[^\s\p{Cc}<>(),;:"@]+@[^\s\p{Cc}<>(),;:"@]+\.[^\s\p{Cc}<>(),;:"@]+$/u;

export const mailIdentitySchema = z
  .object({
    fromName: z
      .string()
      .nullable()
      .describe(
        "The name mail sent on the organization's behalf goes out under, with the install's sender address; null: the install's.",
      ),
    replyTo: z
      .string()
      .nullable()
      .describe("Where replies to that mail go; null: none (replies go to the sender address)."),
  })
  .meta({ id: "MailIdentity" });
export type MailIdentity = z.infer<typeof mailIdentitySchema>;

export const mailIdentityInputSchema = z
  .object({
    fromName: z
      .string()
      .trim()
      .min(1)
      .max(MAIL_FROM_NAME_MAX)
      .regex(NO_CONTROL)
      .nullable()
      .describe(
        `Up to ${MAIL_FROM_NAME_MAX} characters, no line breaks or other control characters; null removes it.`,
      ),
    replyTo: z
      .email()
      .max(254)
      .regex(PLAIN_MAIL_ADDRESS)
      .nullable()
      .describe("One plain address (`name@example.org`); null removes it."),
  })
  .strict()
  .meta({ id: "MailIdentityInput" });
export type MailIdentityInput = z.infer<typeof mailIdentityInputSchema>;

const NONE: MailIdentity = { fromName: null, replyTo: null };

/** The organization's identity, in its withOrg. */
export async function readMailIdentity(tx: Tx): Promise<MailIdentity> {
  const [row] = await tx
    .select({
      fromName: schema.organizationMail.fromName,
      replyTo: schema.organizationMail.replyTo,
    })
    .from(schema.organizationMail)
    .limit(1);
  return row ?? NONE;
}

/** `GET /v1/mail-identity`: any member. */
export function getMailIdentity(db: Db, ctx: CallerContext): Promise<MailIdentity> {
  return runRead(db, ctx, readMailIdentity, "content:read");
}

/** `PUT /v1/mail-identity`: owners and admins (`members:manage`). Audited as `organization.mail_update`. */
export function setMailIdentity(
  db: Db,
  ctx: CallerContext,
  input: MailIdentityInput,
): Promise<MailIdentity> {
  return runWrite(db, ctx, "members:manage", async (w) => {
    const before = await readMailIdentity(w.tx);
    const value = { fromName: input.fromName, replyTo: input.replyTo };
    if (before.fromName === value.fromName && before.replyTo === value.replyTo) return before;
    if (value.fromName === null && value.replyTo === null) {
      await w.tx
        .delete(schema.organizationMail)
        .where(eq(schema.organizationMail.orgId, ctx.orgId));
    } else {
      await w.tx
        .insert(schema.organizationMail)
        .values({ orgId: ctx.orgId, ...value })
        .onConflictDoUpdate({
          target: schema.organizationMail.orgId,
          set: { ...value, updatedAt: new Date() },
        });
    }
    w.audit({
      action: "organization.mail_update",
      entityType: "organization",
      entityId: ctx.orgId,
      summary: { fromName: value.fromName, replyTo: value.replyTo },
    });
    return value;
  });
}
