import type { ComponentChildren } from "preact";
import { createContext } from "preact";
import { useContext, useEffect, useRef, useState } from "preact/hooks";
import type { LigneClient, Moi, Projet } from "../../commun/types.ts";
import type { Ressource } from "../api.ts";
import { taux } from "../format.ts";
import { deconnecter } from "../identite.ts";
import { aller, correspondre, Lien, provenance, useChemin } from "../routeur.tsx";
import { BoutonIcone } from "./base.tsx";
import { Icone } from "./icones.tsx";
import { Logo } from "./logo.tsx";

type Contexte = { moi: Moi; clients: Ressource<LigneClient[]>; quitter: () => void };
const Session = createContext<Contexte | null>(null);
export const FournisseurSession = Session.Provider;
export const useSession = (): Contexte => useContext(Session)!;

export const PiedLegal = () => (
  <footer class="legal">
    <Lien vers="/mentions-legales">Mentions légales</Lien><Lien vers="/confidentialite">Confidentialité</Lien><Lien vers="/conditions">Conditions d'utilisation</Lien>
  </footer>
);

/** Onglets d'un site : où l'on en est, ce qu'on y fait, puis de quoi comprendre. `aussi` : les vues rangées sous un onglet. */
const ONGLETS: ReadonlyArray<{ page: string; nom: string; aussi?: string; agence?: true }> = [
  { page: "", nom: "Aperçu" },
  { page: "/terrain", nom: "Terrain", aussi: "/trophees" },
  // Réservés à l'agence : par où commencer, son travail en cours, le ton des réponses, et la fiche qui permet de tout modifier.
  { page: "/plan", nom: "Plan d'actions", agence: true },
  { page: "/missions", nom: "Missions", agence: true },
  { page: "/questions", nom: "Query fan-outs", aussi: "/verbatims" },
  { page: "/sentiment", nom: "Sentiment", agence: true },
  { page: "/sources", nom: "Sources", aussi: "/robots" },
  { page: "/performance", nom: "Performance" },
  { page: "/concurrents", nom: "Concurrents", aussi: "/ecart" },
  { page: "/fiche", nom: "Fiche", agence: true },
];

const Onglets = ({ id, fermer }: { id: string; fermer?: () => void }) => {
  const { moi, clients } = useSession();
  const chemin = useChemin();
  const base = `/clients/${id}`;
  const agence = moi.role !== "client";
  // Pour un compte client, le terrain n'apparaît que si l'agence le montre et qu'un relevé l'a rempli.
  const terrain = agence || clients.donnees?.find((c) => c.id === id)?.jeu != null;
  // Le trafic non plus, tant que son site n'est pas relié à Google.
  const performance = agence || clients.donnees?.find((c) => c.id === id)?.google === true;
  return <>{ONGLETS.filter((o) => (agence || !o.agence) && (terrain || o.page !== "/terrain") && (performance || o.page !== "/performance")).map(({ page, nom, aussi }) => {
    const vers = `${base}${page}`;
    const ici = chemin === vers || (aussi !== undefined && chemin === `${base}${aussi}`) || (page === "/questions" && chemin.startsWith(`${vers}/`));
    return <Lien key={page} vers={vers} aria-current={ici ? "page" : undefined} {...(fermer && { onClick: fermer })}>{nom}</Lien>;
  })}</>;
};

/** Réunit les sites par projet, dans l'ordre reçu du serveur. */
export function parProjet(sites: LigneClient[]): Array<Projet & { sites: LigneClient[] }> {
  const projets = new Map<string, Projet & { sites: LigneClient[] }>();
  for (const site of sites) {
    const projet = projets.get(site.projet.id) ?? { ...site.projet, sites: [] };
    projet.sites.push(site);
    projets.set(projet.id, projet);
  }
  return [...projets.values()];
}

const presence = ({ moteurs }: LigneClient): string => {
  const total = Object.values(moteurs).reduce((t, m) => ({ n: t.n + m.n, nomme: t.nomme + m.nomme }), { n: 0, nomme: 0 });
  return total.n > 0 ? taux(total.nomme, total.n) : "";
};

/** Un site mène à l'onglet déjà ouvert : on compare deux sites sans revenir chaque fois à l'aperçu. */
function LienSite({ site, nom, actif, onglet, fermer }: { site: LigneClient; nom: string; actif: string | undefined; onglet: string; fermer: () => void }) {
  return (
    <Lien vers={`/clients/${site.id}${onglet}`} class={site.id === actif ? "actif" : undefined} title={nom} onClick={fermer}>
      <span class="nom">{nom}</span><span class="part">{presence(site)}</span>
    </Lien>
  );
}

/** Un projet de plusieurs sites se déplie. Un projet d'un seul site est un lien, sans rien à déplier. */
function LigneProjet({ projet, actif, onglet, fermer }: { projet: Projet & { sites: LigneClient[] }; actif: string | undefined; onglet: string; fermer: () => void }) {
  const contient = projet.sites.some((s) => s.id === actif);
  const [ouvert, setOuvert] = useState(contient);
  useEffect(() => { if (contient) setOuvert(true); }, [contient]);
  const [seul] = projet.sites;
  if (projet.sites.length === 1) return <li><LienSite site={seul!} nom={projet.nom} actif={actif} onglet={onglet} fermer={fermer} /></li>;
  return (
    <li>
      <button type="button" class={contient && !ouvert ? "actif" : undefined} aria-expanded={ouvert} onClick={() => setOuvert(!ouvert)}>
        <span class="nom">{projet.nom}</span><span class="part">{projet.sites.length} sites</span><Icone nom="chevron" />
      </button>
      {ouvert && <ul class="sites-du-projet">{projet.sites.map((site) => <li key={site.id}><LienSite site={site} nom={site.domaine ?? site.nom} actif={actif} onglet={onglet} fermer={fermer} /></li>)}</ul>}
    </li>
  );
}

/** Au-delà, la liste reçoit un champ de recherche. */
const LISTE_COURTE = 10;

function ListeProjets({ sites, actif, onglet, fermer }: { sites: LigneClient[]; actif: string | undefined; onglet: string; fermer: () => void }) {
  const [cherche, setCherche] = useState("");
  const liste = useRef<HTMLUListElement>(null);
  // Le site ouvert reste visible quand la liste défile.
  useEffect(() => {
    const [cadre, ligne] = [liste.current, liste.current?.querySelector<HTMLElement>(".actif")];
    if (!cadre || !ligne) return;
    const [bas, haut] = [ligne.offsetTop + ligne.offsetHeight - cadre.clientHeight, ligne.offsetTop];
    if (cadre.scrollTop < bas || cadre.scrollTop > haut) cadre.scrollTop = haut - cadre.clientHeight / 2;
  }, [actif]);
  const projets = parProjet(sites);
  const mot = cherche.trim().toLowerCase();
  const visibles = mot ? projets.filter((p) => [p.nom, ...p.sites.flatMap((s) => [s.nom, s.domaine ?? ""])].some((t) => t.toLowerCase().includes(mot))) : projets;
  return (
    <>
      {projets.length > LISTE_COURTE && <input class="cherche" type="search" placeholder="Rechercher" aria-label="Rechercher un projet" value={cherche} onInput={(e) => setCherche(e.currentTarget.value)} />}
      <ul class="projets" ref={liste}>{visibles.map((projet) => <LigneProjet key={projet.id} projet={projet} actif={actif} onglet={onglet} fermer={fermer} />)}</ul>
    </>
  );
}

function Navigation({ fermer }: { fermer: () => void }) {
  const { moi, clients, quitter } = useSession();
  const chemin = useChemin();
  const agence = moi.role !== "client";
  const entree = (vers: string, nom: string) => <Lien vers={vers} aria-current={chemin === vers ? "page" : undefined} onClick={fermer}>{nom}</Lien>;
  const [, id, page = ""] = /^\/clients\/([^/]+)(\/[a-z]+)?/.exec(chemin) ?? [];
  const sites = clients.donnees ?? [];
  const site = sites.find((c) => c.id === id);
  return (
    <>
      {(agence || sites.length > 1) && (
        <nav aria-label="Projets" class="choix-site">
          {agence && entree("/", "Projets")}
          <ListeProjets sites={sites} actif={id} onglet={page} fermer={fermer} />
          {agence && entree("/nouveau", "Ajouter un projet")}
        </nav>
      )}
      {site && <nav aria-label={`Onglets de ${site.nom}`} class="onglets-site"><Onglets id={site.id} fermer={fermer} /></nav>}
      <nav aria-label="Gestion" class="gestion">
        {agence && entree("/depenses", "Dépenses")}
        {moi.role === "admin" && entree("/equipe", "Équipe et accès")}
        {moi.role === "admin" && entree("/reglages", "Réglages")}
        {moi.role === "admin" && entree("/journal", "Journal")}
        {entree("/compte", moi.nom)}
        <button type="button" onClick={() => { void deconnecter().then(quitter); }}>Se déconnecter</button>
      </nav>
    </>
  );
}

export function Cadre({ children }: { children: ComponentChildren }) {
  const [ouvert, setOuvert] = useState(false);
  const barre = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!ouvert) return;
    const fermer = (e: KeyboardEvent): void => {
      if (e.key !== "Escape") return;
      setOuvert(false);
      barre.current?.querySelector("button")?.focus();
    };
    addEventListener("keydown", fermer);
    return () => removeEventListener("keydown", fermer);
  }, [ouvert]);
  return (
    <div class="cadre">
      <a class="evitement" href="#contenu" onClick={(e) => { e.preventDefault(); document.getElementById("contenu")?.focus(); }}>Aller au contenu</a>
      <header class="barre" ref={barre}><Lien vers="/" onClick={() => setOuvert(false)}><Logo /></Lien><BoutonIcone deplie={ouvert} nom={ouvert ? "Fermer le menu" : "Ouvrir le menu"} icone={ouvert ? "fermer" : "menu"} onClick={() => setOuvert(!ouvert)} /></header>
      <aside class={ouvert ? "ouvert" : ""}><Lien vers="/" class="accueil" onClick={() => setOuvert(false)}><Logo /></Lien><Navigation fermer={() => setOuvert(false)} /></aside>
      <main id="contenu" tabIndex={-1}>{children}<PiedLegal /></main>
    </div>
  );
}

/** Sur téléphone, les onglets du site restent à portée sans ouvrir le menu. Sur grand écran, ils sont dans la colonne. */
export function OngletsSite({ id }: { id: string }) {
  const bande = useRef<HTMLElement>(null);
  useEffect(() => {
    const ici = bande.current?.querySelector<HTMLElement>("[aria-current]");
    if (ici) bande.current!.scrollLeft = ici.offsetLeft - 48;
  }, []);
  return <nav class="choix onglets" aria-label="Onglets du site" ref={bande}><Onglets id={id} /></nav>;
}

/** En-tête d'un onglet : son nom, puis le site dont il parle. L'aperçu porte le nom du site. */
export function EnteteSite({ id, titre, precision, children }: { id: string; titre?: string; precision?: ComponentChildren; children?: ComponentChildren }) {
  const site = useSession().clients.donnees?.find((c) => c.id === id);
  const nom = site?.nom ?? "";
  const plusieurs = useSession().clients.donnees?.some((c) => c.id !== id && c.projet.id === site?.projet.id);
  const precisions = [titre ? nom : "", plusieurs ? (site?.domaine ?? "") : ""].filter(Boolean).join(", ");
  return (
    <>
      <header class="entete">
        <div><h1>{titre ?? nom}</h1>{(precisions || precision) && <p class="discret">{precisions}{precisions && precision ? ". " : ""}{precision}</p>}</div>
        {children && <div class="actions">{children}</div>}
      </header>
      <OngletsSite id={id} />
    </>
  );
}

/** Ramène d'où l'on vient, à la même hauteur de page. `vers` sert quand la page a été ouverte directement. */
export const Retour = ({ vers, children }: { vers: string; children: ComponentChildren }) => <Lien vers={vers} revenir class="lien retour">{children}</Lien>;
export { aller, correspondre, provenance };
