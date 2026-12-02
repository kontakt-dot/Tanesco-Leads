import { TanescoLogo } from "@/components/TanescoLogo";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { BarChart3, Eye, EyeOff, Loader2, LockKeyhole, Mail, ShieldCheck, UserRound, Zap } from "lucide-react";
import { useState } from "react";

/**
 * Anmeldung mit E-Mail und Passwort; Konto anlegen für den ersten Benutzer, bei offener Registrierung oder mit Einladungslink.
 * Seit v392 im Stil der roten Köpfe: links die rote (dunkel: lila) Fläche mit dem, wofür die Plattform steht, rechts das Formular.
 * Auf dem Handy steht die Fläche schmal oben, das Formular darunter.
 */
const FEATURES = [
  { icon: Zap, title: "In Echtzeit geliefert", text: "Jeder passende Lead geht sofort an den richtigen Käufer." },
  { icon: ShieldCheck, title: "Reklamationen mit klaren Regeln", text: "Gründe, Fristen und Entscheidungen bleiben nachvollziehbar." },
  { icon: BarChart3, title: "Alles auf einen Blick", text: "Zahlen, Auslieferungen und Rechnungen jederzeit aktuell." },
] as const;

export default function LoginScreen() {
  const utils = trpc.useUtils();
  const inviteToken = typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("invite") : null;
  const status = trpc.auth.registrationStatus.useQuery(undefined, { retry: false });
  const canRegister = Boolean(status.data?.open || inviteToken);
  const [mode, setMode] = useState<"login" | "register">(inviteToken ? "register" : "login");
  const [name, setName] = useState(""); const [email, setEmail] = useState(""); const [password, setPassword] = useState(""); const [error, setError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const login = trpc.auth.login.useMutation({ onSuccess: () => utils.auth.me.invalidate(), onError: (e) => setError(e.message) });
  const register = trpc.auth.register.useMutation({ onSuccess: () => utils.auth.me.invalidate(), onError: (e) => setError(e.message) });
  const pending = login.isPending || register.isPending;
  const submit = () => { setError(null); if (mode === "login") login.mutate({ email, password }); else register.mutate({ name, email, password, inviteToken: inviteToken ?? undefined }); };
  const effectiveMode = canRegister ? mode : "login";
  const lead = effectiveMode === "login" ? "Melden Sie sich mit E-Mail-Adresse und Passwort an." : status.data?.firstUser ? "Legen Sie das erste Konto an. Es erhält alle Rechte." : inviteToken ? "Sie wurden eingeladen. Legen Sie Ihr Konto an, um beizutreten." : "Konto anlegen.";
  return <main className="login-screen login-v2">
    <section className="lv-hero" aria-label="Tanesco Leads">
      <img className="lv-logo" src="/brand/tanesco-logo-white.svg" alt="Tanesco" />
      <div className="lv-copy">
        <span className="lv-chip">TANESCO LEADS</span>
        <h2>Die Plattform für Ihre Leads.</h2>
        <p>Leads annehmen, prüfen und in Echtzeit liefern – mit Auslieferungen, Reklamationen und Abrechnung an einem Ort.</p>
      </div>
      <ul className="lv-features">{FEATURES.map(({ icon: Icon, title, text }) => <li key={title}><span className="lv-feature-icon" aria-hidden="true"><Icon /></span><span><b>{title}</b><small>{text}</small></span></li>)}</ul>
      <p className="lv-foot">© {new Date().getFullYear()} Tanesco Digital · Geschützter Bereich</p>
    </section>
    <section className="lv-panel">
      <div className="lv-card">
        <div className="lv-card-logo"><TanescoLogo /></div>
        <span className="eyebrow lv-eyebrow">GESCHÜTZTER BEREICH</span>
        <h1>{effectiveMode === "login" ? "Anmelden" : "Konto anlegen"}</h1>
        <p className="lv-lead">{lead}</p>
        {canRegister && <div className="lv-tabs" role="tablist" aria-label="Anmelden oder Konto anlegen"><button type="button" role="tab" aria-selected={effectiveMode === "login"} className={effectiveMode === "login" ? "is-on" : ""} onClick={() => setMode("login")}>Anmelden</button><button type="button" role="tab" aria-selected={effectiveMode === "register"} className={effectiveMode === "register" ? "is-on" : ""} onClick={() => setMode("register")}>Konto anlegen</button></div>}
        <form className="lv-form" onSubmit={(event) => { event.preventDefault(); submit(); }}>
          {effectiveMode === "register" && <label className="lv-field">Name<span className="lv-input"><UserRound aria-hidden="true" /><input value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" required /></span></label>}
          <label className="lv-field">E-Mail-Adresse<span className="lv-input"><Mail aria-hidden="true" /><input type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" placeholder="name@firma.de" required /></span></label>
          <label className="lv-field">Passwort<span className="lv-input"><LockKeyhole aria-hidden="true" /><input type={showPassword ? "text" : "password"} value={password} onChange={(event) => setPassword(event.target.value)} autoComplete={effectiveMode === "login" ? "current-password" : "new-password"} required /><button type="button" className="lv-eye" aria-label={showPassword ? "Passwort verbergen" : "Passwort zeigen"} aria-pressed={showPassword} onClick={() => setShowPassword((value) => !value)}>{showPassword ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}</button></span></label>
          {effectiveMode === "register" && <p className="lv-note">Mindestens 10 Zeichen, Buchstaben und eine Ziffer.</p>}
          {error && <p className="lv-error" role="alert">{error}</p>}
          <Button className="flux-button lv-submit" type="submit" disabled={pending}>{pending ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}{effectiveMode === "login" ? "Anmelden" : "Konto erstellen"}</Button>
        </form>
        {!canRegister && status.data && <p className="lv-hint">Neue Zugänge werden per Einladungslink angelegt.</p>}
      </div>
    </section>
  </main>;
}
