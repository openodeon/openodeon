/**
 * The organizations of the operator API, as `/v1/instance/organizations` reads and
 * writes them. The same schemas validate the `odeon org` commands' input.
 */
import { apiAddress } from "@openodeon/schema";
import { z } from "zod";
import { limitsInputSchema } from "../limits/index.ts";
import { organizationWhiteLabelSchema } from "../license/index.ts";
import { organizationMcpSchema } from "../mcp/organization.ts";
import { listSchema } from "../page.ts";

/** An organization's address part, as Better Auth and `odeon init` take it. */
export const ORG_SLUG = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** Days an invitation the operator sends stays open; resending opens it for as long again. */
export const OPERATOR_INVITATION_DAYS = 7;

export const ORGANIZATION_STATUSES = ["active", "suspended", "deleting"] as const;
export const MEMBER_STATES = ["invited", "active"] as const;

export const organizationOwnerSchema = z.object({
  email: z.string(),
  state: z.enum(MEMBER_STATES),
});

export const organizationSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    slug: z.string(),
    status: z
      .enum(ORGANIZATION_STATUSES)
      .describe(
        "`suspended` while the operator has suspended it: dark on every public surface. `deleting` once the operator deleted it: dark the same way, with no members, until the deletion job removes it.",
      ),
    suspendedAt: z.string().nullable(),
    suspendedReason: z
      .string()
      .nullable()
      .describe("What the operator gave when suspending it; null when active or given none."),
    deletingAt: z.string().nullable().describe("When the operator deleted it; null otherwise."),
    createdAt: z.string(),
    owners: z
      .array(organizationOwnerSchema)
      .describe("Members with the owner role, and open invitations to be one."),
    mcp: organizationMcpSchema.describe(
      "Its MCP and API clients under the install's switch: the operator sets them with `PUT .../mcp`.",
    ),
    whiteLabel: organizationWhiteLabelSchema.describe(
      "Whether it goes without the openodeon attribution: the operator sets it with `PUT .../white-label`, under the install's license.",
    ),
  })
  .meta({ id: "Organization" });
export type Organization = z.infer<typeof organizationSchema>;

export const organizationInputSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    slug: z
      .string()
      .regex(ORG_SLUG)
      .optional()
      .describe("Lowercase letters, digits and dashes; made from `name` when absent."),
    ownerEmail: z.email().max(254),
    limits: limitsInputSchema
      .optional()
      .describe(
        "Overrides of the install's default limits, set with the organization; null or absent leaves the default.",
      ),
  })
  .strict()
  .meta({ id: "OrganizationInput" });
export type OrganizationInput = z.infer<typeof organizationInputSchema>;

export const organizationListQuerySchema = z.object({
  cursor: z.string().max(400).optional().describe("`nextCursor` of the previous page."),
  limit: z.coerce.number().int().min(1).max(500).optional(),
  q: z
    .string()
    .max(200)
    .optional()
    .describe("Part of the name, the slug, or a member's or invitee's email, ignoring case."),
});
export type OrganizationListQuery = z.input<typeof organizationListQuerySchema>;

export const organizationPageSchema = z
  .object({
    items: z.array(organizationSchema),
    nextCursor: z.string().nullable(),
  })
  .meta({ id: "OrganizationList" });
export type OrganizationPage = z.infer<typeof organizationPageSchema>;

export const organizationMemberSchema = z
  .object({
    email: z.string(),
    name: z.string().nullable().describe("Null for someone invited who has no account yet."),
    role: z.string(),
    state: z.enum(MEMBER_STATES),
    lastSignInAt: z
      .string()
      .nullable()
      .describe("The last sign-in the organization's audit log holds; null for none."),
    invitationId: z
      .string()
      .nullable()
      .describe("The open invitation of someone invited, for resending it; null for a member."),
    expiresAt: z.string().nullable().describe("When the open invitation expires."),
    supportExpiresAt: z
      .string()
      .nullable()
      .describe("When a support access membership (role `support`) ends; null for any other."),
  })
  .meta({ id: "OrganizationMember" });
export type OrganizationMember = z.infer<typeof organizationMemberSchema>;

export const organizationMembersSchema = listSchema(
  organizationMemberSchema,
  "OrganizationMemberList",
);

export const ownerInputSchema = z
  .object({ email: z.email().max(254) })
  .strict()
  .meta({ id: "OrganizationOwnerInput" });

export const suspendInputSchema = z
  .object({ reason: z.string().trim().max(500).optional() })
  .strict()
  .meta({ id: "OrganizationSuspendInput" });

/** Support access: how long it lasts by default and at most, in minutes. */
export const SUPPORT_MINUTES_DEFAULT = 60;
export const SUPPORT_MINUTES_MAX = 480;

export const supportInputSchema = z
  .object({
    email: z
      .email()
      .max(254)
      .describe("The staff member's address; they sign in with it by email code."),
    minutes: z
      .int()
      .min(1)
      .max(SUPPORT_MINUTES_MAX)
      .optional()
      .describe(`How long the access lasts; ${SUPPORT_MINUTES_DEFAULT} when absent.`),
  })
  .strict()
  .meta({ id: "SupportAccessInput" });

export const supportAccessSchema = z
  .object({
    expiresAt: z.string().describe("When the access ends by itself."),
    adminUrl: z
      .string()
      .describe("The organization in the admin: signing in there by email code lands in it."),
  })
  .meta({ id: "SupportAccess" });

export const EXPORT_STATUSES = ["queued", "running", "done", "failed", "expired"] as const;

export const organizationExportSchema = z
  .object({
    id: z.string(),
    organizationId: z.string(),
    status: z
      .enum(EXPORT_STATUSES)
      .describe("`expired` once the archive is removed, its `expiresAt` past."),
    progress: z
      .object({
        done: z.int(),
        total: z.int().nullable().describe("Tables plus files; null until the job counted them."),
      })
      .describe("Parts written so far."),
    bytes: z.number().nullable().describe("The archive's size once done."),
    sha256: z.string().nullable().describe("The archive's sha256 once done."),
    error: z.string().nullable().describe("A machine code once failed."),
    requestedBy: z.string().describe("`token:<name>`, `user:<id>` or `odeon`."),
    createdAt: z.string(),
    startedAt: z.string().nullable(),
    finishedAt: z.string().nullable(),
    expiresAt: z.string().describe("When the archive is removed."),
    downloadUrl: z
      .string()
      .nullable()
      .describe(
        "While done and not expired: a URL that answers the archive (a tar) without the operator token, signed and valid for an hour or until expiresAt. Ask again for a fresh one.",
      ),
  })
  .meta({ id: "OrganizationExport" });
export type OrganizationExport = z.infer<typeof organizationExportSchema>;

export const deleteInputSchema = z
  .object({
    confirmSlug: z.string().describe("The organization's slug, as a confirmation."),
    exportId: z.uuid().describe("A finished, unexpired export of this organization."),
    movedTo: apiAddress
      .optional()
      .describe(
        "The API address on the install that imported the organization (its `ODEON_BASE_URL`, which `odeon org import` prints): the apps of its events are sent there. Can be set later with `PUT .../deletion/moved-to`.",
      ),
  })
  .strict()
  .meta({ id: "OrganizationDeleteInput" });

export const movedToInputSchema = z
  .object({
    movedTo: apiAddress
      .nullable()
      .describe(
        "The API address on the install that imported the organization; null stops sending its apps anywhere.",
      ),
  })
  .strict()
  .meta({ id: "OrganizationMovedToInput" });

export const organizationDeletionSchema = z
  .object({
    organizationId: z.string(),
    slug: z.string(),
    name: z.string(),
    exportId: z.string().describe("The export the deletion was made with."),
    requestedBy: z.string().describe("`token:<name>`, `user:<id>` or `odeon`."),
    requestedAt: z.string(),
    status: z.enum(["running", "done"]),
    step: z
      .enum(["rows", "files", "identity", "done"])
      .describe("Rows, then files, then memberships, the organization and orphaned accounts."),
    rowsDeleted: z.number(),
    filesDeleted: z.int(),
    usersDeleted: z.int(),
    finishedAt: z.string().nullable(),
    movedTo: z
      .string()
      .nullable()
      .describe(
        "Where the apps of its events are sent: `308` to the same path there. Null: nowhere.",
      ),
    movedUntil: z
      .string()
      .describe(
        "Until when they are sent there: 24 months (`ODEON_MOVED_MONTHS`) after the deletion, or after `movedTo` was last set.",
      ),
    events: z.int().describe("The events whose apps are sent on, while `movedTo` is set."),
  })
  .meta({ id: "OrganizationDeletion" });
export type OrganizationDeletion = z.infer<typeof organizationDeletionSchema>;
