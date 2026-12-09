import { msg } from "@openodeon/i18n";

const title = msg("site.schedule.title", "Schedule");
const count = msg("site.schedule.count", "{count, plural, one {# session} other {# sessions}}");

export const Schedule = ({ t, n }: { t: (m: unknown, v?: unknown) => string; n: number }) => (
  <section aria-label={t(title)}>
    <h1>{t(title)}</h1>
    <p>{t(count, { count: n })} ·</p>
    <img src="/logo.svg" alt="" />
    <code>GET /api</code> {/* i18n-ignore */}
  </section>
);
