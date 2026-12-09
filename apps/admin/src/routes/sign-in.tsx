import { msg } from "@openodeon/i18n";
import { Alert, Button, Field, Input, OdeonLogo, OdeonSymbol } from "@openodeon/ui";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { auth } from "../api/auth.ts";
import { authKeys } from "../auth/queries.ts";
import { errorMessage } from "../i18n/errors.ts";
import { useT } from "../i18n/i18n.tsx";
import { useDocumentTitle } from "../shell/page.tsx";

const S = {
  title: msg("admin.signin.title", "Sign in"),
  intro: msg("admin.signin.intro", "Enter your email address. We will send you a six-digit code."),
  email: msg("admin.signin.email", "Email address"),
  send: msg("admin.signin.send", "Send the code"),
  code: msg("admin.signin.code", "Code"),
  codeHelp: msg("admin.signin.code_help", "Sent to {email}. It is valid for ten minutes."),
  submit: msg("admin.signin.submit", "Sign in"),
  otherEmail: msg("admin.signin.other_email", "Use another email address"),
  resend: msg("admin.signin.resend", "Send a new code"),
  resent: msg("admin.signin.resent", "A new code is on its way."),
};

const PRODUCT = "openodeon"; // i18n-ignore: the product's name, the same in every language

/** Email code sign-in: the server mails the code, or logs it on an install without SMTP. */
export function SignInPage() {
  const t = useT();
  useDocumentTitle(t(S.title));
  const navigate = useNavigate();
  const qc = useQueryClient();
  const search = useSearch({ strict: false }) as { next?: string };
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"email" | "code">("email");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const send = async (e?: FormEvent) => {
    e?.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await auth.sendCode(email.trim().toLowerCase());
      if (step === "code") setNotice(t(S.resent));
      setStep("code");
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const signIn = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await auth.signIn(email.trim().toLowerCase(), code.trim());
      await qc.invalidateQueries({ queryKey: authKeys.all });
      const next =
        search.next && search.next.startsWith("/") && !search.next.startsWith("//")
          ? search.next
          : "/";
      await navigate({ to: next });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    // Two halves from desktop width: the house on graphite, as the website shows it, and the form.
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <div className="dark hidden flex-col bg-rail p-10 lg:flex">
        <OdeonLogo way="spotlight" title={PRODUCT} className="w-40" />
        <div className="flex flex-1 items-center justify-center">
          <OdeonSymbol way="spotlight" className="w-[min(62%,24rem)]" />
        </div>
      </div>
      <div className="flex items-center justify-center px-5 py-10">
        <div className="w-full max-w-sm">
          <OdeonLogo title={PRODUCT} className="mb-12 w-36 lg:hidden" />
          <h1 className="ui-display text-4xl">{t(S.title)}</h1>
          <p className="mt-3 mb-8 text-sm text-pretty text-muted-foreground">{t(S.intro)}</p>
          {step === "email" ? (
            <form onSubmit={send} className="flex flex-col gap-4">
              <Field label={t(S.email)}>
                <Input
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  autoCapitalize="none"
                  spellCheck={false}
                  required
                  autoFocus
                  className="h-11"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </Field>
              {error ? <Alert tone="danger">{errorMessage(t, error)}</Alert> : null}
              <Button type="submit" size="lg" disabled={busy || !email} aria-busy={busy}>
                {t(S.send)}
              </Button>
            </form>
          ) : (
            <form onSubmit={signIn} className="flex flex-col gap-4">
              <Field label={t(S.code)} help={t(S.codeHelp, { email })}>
                <Input
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  required
                  autoFocus
                  spellCheck={false}
                  className="h-12 text-center font-mono text-xl tracking-[0.4em]"
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                />
              </Field>
              {error ? <Alert tone="danger">{errorMessage(t, error)}</Alert> : null}
              {notice && !error ? <Alert tone="info">{notice}</Alert> : null}
              <Button type="submit" size="lg" disabled={busy || code.length !== 6} aria-busy={busy}>
                {t(S.submit)}
              </Button>
              <div className="flex flex-wrap justify-between gap-2">
                <Button
                  variant="link"
                  className="h-auto px-0"
                  onClick={() => {
                    setStep("email");
                    setCode("");
                    setError(null);
                    setNotice(null);
                  }}
                >
                  {t(S.otherEmail)}
                </Button>
                <Button
                  variant="link"
                  className="h-auto px-0"
                  disabled={busy}
                  onClick={() => void send()}
                >
                  {t(S.resend)}
                </Button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
