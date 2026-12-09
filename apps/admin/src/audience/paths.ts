/**
 * The addresses of the banners' and the forms' screens, under an edition: its banners (`promos`)
 * and the event's forms. Partners keep the edition's list of entries (`/partners`, routes/edition.tsx).
 */
import { useBasePath } from "../routes/content.tsx";

export interface AudiencePaths {
  promos: string;
  promo: (promoId: string) => string;
  forms: string;
  /** Every form's submissions together. "inbox" is no form's id, as "new" is none. */
  formsInbox: string;
  form: (formId: string) => string;
}

export function audiencePaths(edition: string): AudiencePaths {
  return {
    promos: `${edition}/promos`,
    promo: (id) => `${edition}/promos/${id}`,
    forms: `${edition}/forms`,
    formsInbox: `${edition}/forms/inbox`,
    form: (id) => `${edition}/forms/${id}`,
  };
}

export function useAudiencePaths(): AudiencePaths {
  return audiencePaths(useBasePath());
}
