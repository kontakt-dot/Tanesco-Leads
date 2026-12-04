/**
 * Arbeitsbereich der Rolle „Agent“ (v438, Wunsch 04.12.: Agenten sehen ihre eigenen Gespräche und die Bestenliste): genau zwei Seiten.
 * „Meine Gespräche“ – die eigenen Gespräche anhören und sehen, wie sie bewertet wurden (nur ansehen, nichts entscheiden).
 * „Bestenliste“ – wo der Agent im Team steht; seine Zeile ist markiert. Alles andere zeigt die Seite nicht – und der Server sperrt es auch über
 * die Schnittstelle (shared/agent-role.ts). Welche Gespräche seine sind, sagt sein Name im Dialer (Team → Agent).
 * Ein Admin, der sich per „Als Benutzer einloggen“ als dieser Agent anmeldet, sieht genau diese Ansicht (Banner mit „Zurück zum Admin“).
 */
import { useAuth } from "@/_core/hooks/useAuth";
import AppearanceMenu from "@/components/AppearanceMenu";
import { AvatarContent, useAvatarPicker, useOwnAvatar } from "@/components/AvatarUpload";
import CallQaWorkspace from "@/components/CallQaWorkspace";
import HelpButton from "@/components/HelpButton";
import LeadOperationsTerminologyGuard from "@/components/LeadOperationsTerminologyGuard";
import AgentLeaderboard from "@/components/AgentLeaderboard";
import { IMPERSONATION_RETURN_PAGE_KEY } from "@/components/MemberDirectory";
import { MobileTabBar, useEyebrowIcons, useMobileTables } from "@/components/MobileAppShell";
import PasswordDialog from "@/components/PasswordDialog";
import { TanescoLogo } from "@/components/TanescoLogo";
import { trpc } from "@/lib/trpc";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../server/routers";
import { Camera, ChevronDown, ChevronsLeft, ImageOff, LogOut, Menu, PhoneCall, Trophy, UserRoundCog, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { AGENT_LABEL } from "../../../shared/agent-role";

type Access = inferRouterOutputs<AppRouter>["leadops"]["customerAccess"];
/** Seiten des Agenten. In der Adresse heißt „Meine Gespräche“ wie bei allen „Gespräche“ (so funktionieren Links auf ein Gespräch). */
export type AgentPage = "Gespräche" | "Bestenliste";
const PAGES: Array<{ page: AgentPage; label: string; icon: typeof PhoneCall; hint: string }> = [
  { page: "Gespräche", label: "Meine Gespräche", icon: PhoneCall, hint: "Deine Gespräche anhören und sehen, wie sie bewertet wurden" },
  { page: "Bestenliste", label: "Bestenliste", icon: Trophy, hint: "Wo du im Team stehst" },
];
/** Welche Seite die Adresse meint – alles andere (alte Lesezeichen wie „Dashboard“) führt zu „Gespräche“. */
export const agentPageOf = (search: string): AgentPage => new URLSearchParams(search).get("page") === "Bestenliste" ? "Bestenliste" : "Gespräche";

export default function AgentWorkspace({ access }: { access: Access }) {
  const { user, logout } = useAuth();
  const utils = trpc.useUtils();
  const [page, setPage] = useState<AgentPage>(() => agentPageOf(window.location.search));
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [passwordDialogOpen, setPasswordDialogOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false); const profileMenuRef = useRef<HTMLDivElement>(null);
  const ownAvatar = useOwnAvatar(); const avatarPicker = useAvatarPicker(ownAvatar.set);
  const avatarUrl = (user as { avatarUrl?: string | null } | null | undefined)?.avatarUrl ?? null;
  const name = user?.name ?? access.name ?? AGENT_LABEL;
  const initials = name.split(/\s+/).map((part) => part[0] ?? "").join("").slice(0, 2).toUpperCase() || "AG";
  const me = (access as { agentName?: string | null }).agentName ?? null; // Name im Dialer – seine Zeile in der Bestenliste
  const stopImpersonation = trpc.auth.stopImpersonation.useMutation({ onSuccess: (result) => { const stored = window.sessionStorage.getItem("tanesco.impersonationReturn"); window.sessionStorage.removeItem("tanesco.impersonationReturn"); const membershipId = result.membershipId ?? (stored ? Number(stored) : null); window.sessionStorage.removeItem(IMPERSONATION_RETURN_PAGE_KEY); window.location.assign(membershipId ? `/?page=Team&member=${membershipId}` : "/?page=Team"); utils.invalidate(); }, onError: (error) => toast.error(error.message) });
  useMobileTables(); // Tabellen auf dem Handy als Karten
  useEyebrowIcons(); // passendes Symbol an jeder Überschrift
  // Eine fremde Seite in der Adresse (z. B. ein altes Lesezeichen) wird zu „Gespräche“ – so stimmt die Adresse mit der Seite überein
  useEffect(() => { const requested = new URLSearchParams(window.location.search).get("page"); if (requested !== "Bestenliste" && requested !== "Gespräche") { try { window.history.replaceState(null, "", `/?${new URLSearchParams({ page: "Gespräche" }).toString()}`); } catch { /* ohne Verlauf weiter */ } } }, []);
  // Browser-Zurück und Links innerhalb der Seiten („Lead öffnen“ im Gespräch): Seite aus der Adresse übernehmen
  useEffect(() => { const onPop = () => setPage(agentPageOf(window.location.search)); window.addEventListener("popstate", onPop); return () => window.removeEventListener("popstate", onPop); }, []);
  useEffect(() => { if (!profileMenuOpen) return; const onDown = (event: PointerEvent) => { if (!profileMenuRef.current?.contains(event.target as Node)) setProfileMenuOpen(false); }; const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setProfileMenuOpen(false); }; window.addEventListener("pointerdown", onDown); window.addEventListener("keydown", onKey); return () => { window.removeEventListener("pointerdown", onDown); window.removeEventListener("keydown", onKey); }; }, [profileMenuOpen]);
  const navigate = (next: AgentPage) => { setPage(next); setSidebarOpen(false); const url = `/?${new URLSearchParams({ page: next }).toString()}`; try { if (next !== page) window.history.pushState(null, "", url); else window.history.replaceState(null, "", url); } catch { /* ohne Verlauf weiter */ } };
  return <div className="flux-shell quality-shell agent-shell"><LeadOperationsTerminologyGuard />
    {passwordDialogOpen && <PasswordDialog onClose={() => setPasswordDialogOpen(false)} />}
    <aside className={`flux-sidebar ${sidebarOpen ? "mobile-open" : ""}`}>
      <div className="brand"><span className="brand-logo-full"><TanescoLogo logoUrl={access.logoUrl ?? null} /></span><span className="brand-logo-compact"><TanescoLogo variant="mark" logoUrl={access.logoUrl ?? null} /></span><button className="mobile-close" aria-label="Menü schließen" onClick={() => setSidebarOpen(false)}><X /></button></div>
      <div className="tenant-chip"><span className="tenant-avatar">AG</span><div className="tenant-copy"><strong>{access.tenantName}</strong><small>{AGENT_LABEL}</small></div></div>
      <nav><section className="nav-group"><span className="nav-group-label">CALLCENTER</span>{PAGES.map(({ page: item, label, icon: Icon, hint }) => <button key={item} type="button" title={hint} className={page === item ? "nav-item active" : "nav-item"} aria-current={page === item ? "page" : undefined} onClick={() => navigate(item)}><Icon /><span>{label}</span></button>)}</section></nav>
      <div className="sidebar-bottom"><button type="button" className="nav-item" onClick={() => setPasswordDialogOpen(true)}><UserRoundCog /><span>Passwort ändern</span></button><button type="button" className="nav-item" onClick={() => logout()}><LogOut /><span>Abmelden</span></button></div>
    </aside>
    <main className="workspace">
      {user?.impersonatedBy && <div className="impersonation-banner" role="status"><span className="imp-who"><span className="imp-icon" aria-hidden="true"><UserRoundCog /></span><span><span className="imp-line">Du siehst die Plattform als <strong>{name}</strong>.</span><small>Genau so, wie dieser Agent sie sieht – nur seine eigenen Gespräche und die Bestenliste.</small></span></span><button type="button" onClick={() => stopImpersonation.mutate()} disabled={stopImpersonation.isPending}><ChevronsLeft aria-hidden="true" />Zurück zum Admin</button></div>}
      <header className="workspace-top"><button className="menu-button" aria-label="Menü öffnen" onClick={() => setSidebarOpen((open) => !open)}><Menu /></button><div className="flex-1" /><div className="top-actions"><AppearanceMenu /><HelpButton /><span className="top-divider" />
        <div className="profile-orb-wrap" ref={profileMenuRef}><button type="button" className={`profile-orb ${profileMenuOpen ? "is-open" : ""}`} aria-haspopup="menu" aria-expanded={profileMenuOpen} title="Profilbild, Passwort, Abmelden" onClick={() => setProfileMenuOpen((value) => !value)}><span><AvatarContent avatarUrl={avatarUrl} initials={initials} /></span><div><strong>{name}</strong><small>{user?.email ?? access.email}</small></div><ChevronDown className="profile-orb-chevron" /></button>{avatarPicker.input}
          {profileMenuOpen && <div className="profile-menu" role="menu" aria-label="Profil">
            <div className="profile-menu-head"><button type="button" className="profile-menu-pic" title={avatarUrl ? "Profilbild ändern" : "Profilbild hochladen"} aria-label={avatarUrl ? "Profilbild ändern" : "Profilbild hochladen"} disabled={ownAvatar.busy || avatarPicker.working} onClick={avatarPicker.open}><span><AvatarContent avatarUrl={avatarUrl} initials={initials} /></span><i aria-hidden="true"><Camera /></i></button><div><strong>{name}</strong><small>{AGENT_LABEL}</small></div></div>
            <button type="button" role="menuitem" className="profile-menu-avatar" disabled={ownAvatar.busy || avatarPicker.working} onClick={avatarPicker.open}><Camera /> {avatarPicker.working || ownAvatar.busy ? "Bild wird gespeichert …" : avatarUrl ? "Profilbild ändern" : "Profilbild hochladen"}</button>
            {avatarUrl && <button type="button" role="menuitem" className="profile-menu-avatar-remove" disabled={ownAvatar.busy} onClick={() => ownAvatar.remove()}><ImageOff /> Profilbild entfernen</button>}
            <button type="button" role="menuitem" onClick={() => { setProfileMenuOpen(false); setPasswordDialogOpen(true); }}><UserRoundCog /> Passwort ändern</button>
            <div className="profile-menu-sep" />
            <button type="button" role="menuitem" className="is-danger" onClick={() => { setProfileMenuOpen(false); logout(); }}><LogOut /> Abmelden</button>
          </div>}
        </div>
      </div></header>
      <div className="content-area ph-heads" data-page={page}>{page === "Gespräche" ? <CallQaWorkspace agent /> : <>
        <header className="page-intro compact"><div><span className="eyebrow">CALLCENTER</span><h1>Bestenliste</h1><p>{me ? "Wo du im Team stehst – deine Zeile ist markiert. Ein Lead ist ein freigegebenes Gespräch." : "Wo das Team steht. Sobald dein Name im Dialer hinterlegt ist, ist deine Zeile markiert."}</p></div></header>
        <AgentLeaderboard readOnly me={me} onShowCalls={() => navigate("Gespräche")} />
      </>}</div>
      <MobileTabBar items={PAGES.map(({ page: item, label, icon }) => ({ page: item, label, icon }))} active={page} onSelect={(next) => navigate(next)} onMenu={() => setSidebarOpen(true)} />
    </main>
  </div>;
}
