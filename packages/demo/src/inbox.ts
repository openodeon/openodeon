/**
 * The local inbox: Mailpit (https://mailpit.axllent.org) in a container, an SMTP server that
 * delivers nothing and shows every mail it is given on a web page, with its HTML, its plain text,
 * its headers and a check of the HTML against what mail clients support. One inbox serves every
 * install on this machine (`pnpm demo --mail`, a scratch install, `pnpm mail:samples`): each
 * sends from an address of its own, which tells their mails apart.
 *
 * The container is started when nothing answers on its port and is left running: it holds no
 * state worth keeping (`docker rm -f openodeon-mail` removes it and its mails).
 */
import { execFileSync } from "node:child_process";

const CONTAINER = "openodeon-mail";
const port = (name: string, fallback: number) => Number(process.env[name] || fallback);

export interface Inbox {
  /** The page that shows the mails. */
  url: string;
  /** What `ODEON_SMTP_URL` is set to. */
  smtpUrl: string;
}

const answers = async (url: string) => {
  try {
    return (await fetch(`${url}/api/v1/info`, { signal: AbortSignal.timeout(1000) })).ok;
  } catch {
    return false;
  }
};

/** The inbox, started when it does not run. Needs Docker for the start. */
export async function ensureInbox(log: (s: string) => void = () => {}): Promise<Inbox> {
  const web = port("ODEON_DEMO_MAIL_PORT", 8025);
  const smtp = port("ODEON_DEMO_SMTP_PORT", 1025);
  const inbox = { url: `http://localhost:${web}`, smtpUrl: `smtp://127.0.0.1:${smtp}` };
  if (await answers(inbox.url)) return inbox;
  log("starting the inbox (Mailpit)");
  const docker = (args: string[]) => execFileSync("docker", args, { stdio: "pipe" });
  try {
    // One that was stopped, with the mails it held.
    docker(["start", CONTAINER]);
  } catch {
    try {
      docker([
        "run",
        "-d",
        "--name",
        CONTAINER,
        "--label",
        "openodeon.demo=1",
        "-p",
        `127.0.0.1:${web}:8025`,
        "-p",
        `127.0.0.1:${smtp}:1025`,
        "axllent/mailpit",
      ]);
    } catch (e) {
      const detail = (e as { stderr?: Buffer }).stderr?.toString().trim() || (e as Error).message;
      throw new Error(
        `the inbox did not start: ${detail}\nIt needs Docker and the ports ${web} and ${smtp} (ODEON_DEMO_MAIL_PORT, ODEON_DEMO_SMTP_PORT).`,
        { cause: e },
      );
    }
  }
  const end = Date.now() + 30_000;
  while (!(await answers(inbox.url))) {
    if (Date.now() > end) throw new Error(`the inbox does not answer at ${inbox.url}`);
    await new Promise((r) => setTimeout(r, 250));
  }
  return inbox;
}

interface Summary {
  ID: string;
  Subject: string;
  From: { Address: string } | null;
  To: { Address: string }[] | null;
}

/** The newest mails `from` sent, oldest first. */
export async function mailsFrom(inbox: Inbox, from: string, limit = 50): Promise<Summary[]> {
  const res = await fetch(
    `${inbox.url}/api/v1/search?${new URLSearchParams({ query: `from:"${from}"`, limit: String(limit) })}`,
  );
  if (!res.ok) throw new Error(`the inbox answered ${res.status}`);
  return ((await res.json()) as { messages: Summary[] }).messages.toReversed();
}

/**
 * The codes among those mails: a code mail has its six digits in its subject, in every language.
 * Each with its mail's id, so a reader can tell the ones it has seen.
 */
export async function codesFrom(
  inbox: Inbox,
  from: string,
): Promise<{ id: string; email: string; code: string }[]> {
  return (await mailsFrom(inbox, from)).flatMap((m) => {
    const code = /(?<!\d)\d{6}(?!\d)/.exec(m.Subject)?.[0];
    const email = m.To?.[0]?.Address;
    return code && email ? [{ id: m.ID, email, code }] : [];
  });
}

/**
 * What Mailpit's check of a mail's HTML found: how much of it mail clients support, and what a
 * tenth of them or more do not have at all (nearly everything is "partly" supported somewhere,
 * which says little).
 */
export async function htmlCheck(
  inbox: Inbox,
  id: string,
): Promise<{ supported: number; missing: string[] }> {
  const res = await fetch(`${inbox.url}/api/v1/message/${id}/html-check`);
  if (!res.ok) throw new Error(`the inbox answered ${res.status}`);
  const check = (await res.json()) as {
    Total: { Supported: number };
    Warnings: { Title: string; Score: { Unsupported: number } }[];
  };
  return {
    supported: check.Total.Supported,
    missing: check.Warnings.filter((w) => w.Score.Unsupported >= 10).map(
      (w) => `${w.Title}: ${Math.round(w.Score.Unsupported)} % of clients without`,
    ),
  };
}
