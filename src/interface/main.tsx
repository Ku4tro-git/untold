import { render } from "preact";
import { useEffect, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import type { LigneClient, Moi } from "../commun/types.ts";
import { brancher, envoyer, ErreurApi, messageDe, oublierLectures, useAction, useDonnees } from "./api.ts";
import { Avis, Bouton, ChampMotDePasse, Dialogue, Formulaire, FournisseurAnnonces, Panne } from "./composants/base.tsx";
import { Cadre, FournisseurSession } from "./composants/cadre.tsx";
import { Logo, Signe } from "./composants/logo.tsx";
import { oublierChoix } from "./filtres.tsx";
import { aUneSession, clesDisponibles, confirmer, confirmerParCle, oublierRefusee } from "./identite.ts";
import { Connexion, Installation, PageInvitation, Recuperation } from "./pages/acces.tsx";
import { PageClients, PageNouveau } from "./pages/clients.tsx";
import { PageFiche } from "./pages/fiche.tsx";
import { PageCompte, PageDepenses, PageEquipe, PageJournal, PageReglages } from "./pages/gestion.tsx";
import { PageApercu } from "./pages/apercu.tsx";
import { PageConcurrents } from "./pages/concurrents.tsx";
import { PageEcart } from "./pages/ecart.tsx";
import { Conditions, Confidentialite, Introuvable, MentionsLegales } from "./pages/legal.tsx";
import { attendRetourGoogle, RetourGoogle } from "./pages/google.tsx";
import { PageMissions } from "./pages/missions.tsx";
import { PagePerformance } from "./pages/performance.tsx";
import { PagePlan } from "./pages/plan.tsx";
import { PageQuestion } from "./pages/question.tsx";
import { PageRapport } from "./pages/rapport.tsx";
import { PageRecherches } from "./pages/recherches.tsx";
import { PageRobots } from "./pages/robots.tsx";
import { PageSentiment } from "./pages/sentiment.tsx";
import { PageSources } from "./pages/sources.tsx";
import { PageTerrain } from "./pages/terrain.tsx";
import { PageTrophees } from "./pages/trophees.tsx";
import { PageVerbatims } from "./pages/verbatims.tsx";
import { Bandeau } from "../demo/bandeau.tsx";
import { aller, correspondre, useChemin } from "./routeur.tsx";
import { appliquerApparence, apparence } from "./theme.ts";

function Interieur({ moi, quitter }: { moi: Moi; quitter: () => void }) {
  const chemin = useChemin();
  const clients = useDonnees<LigneClient[]>("/api/clients");
  // Un compte client arrive directement sur son suivi.
  useEffect(() => { if (moi.role === "client" && chemin === "/") aller(`/clients/${moi.clientId}`, true); }, [moi, chemin]);

  const agence = moi.role !== "client";
  const admin = moi.role === "admin";
  const [retour, setRetour] = useState(attendRetourGoogle);
  const page = (): ComponentChildren => {
    if (admin && retour) return <RetourGoogle fini={() => setRetour(false)} />;
    if (agence && chemin === "/") return <PageClients />;
    if (agence && chemin === "/nouveau") return <PageNouveau />;
    if (agence && chemin === "/depenses") return <PageDepenses />;
    if (admin && chemin === "/equipe") return <PageEquipe />;
    if (admin && chemin === "/reglages") return <PageReglages />;
    if (admin && chemin === "/journal") return <PageJournal />;
    if (chemin === "/compte") return <PageCompte />;
    let p = correspondre("/nouveau/:projet", chemin);
    if (p && agence) return <PageNouveau key={p.projet} projet={p.projet!} />;
    p = correspondre("/clients/:id", chemin);
    if (p) return <PageApercu key={p.id} id={p.id!} />;
    p = correspondre("/clients/:id/questions/:question", chemin);
    if (p) return <PageQuestion key={p.question} id={p.id!} questionId={p.question!} />;
    p = correspondre("/clients/:id/:onglet", chemin);
    if (p) {
      const id = p.id!;
      if (p.onglet === "terrain") return <PageTerrain key={id} id={id} />;
      if (p.onglet === "trophees") return <PageTrophees key={id} id={id} />;
      if (p.onglet === "questions") return <PageRecherches key={id} id={id} />;
      if (p.onglet === "sources") return <PageSources key={id} id={id} />;
      if (p.onglet === "performance") return <PagePerformance key={id} id={id} />;
      if (p.onglet === "concurrents") return <PageConcurrents key={id} id={id} />;
      if (p.onglet === "ecart") return <PageEcart key={id} id={id} />;
      if (p.onglet === "verbatims") return <PageVerbatims key={id} id={id} />;
      if (p.onglet === "robots") return <PageRobots key={id} id={id} />;
      if (agence && p.onglet === "plan") return <PagePlan key={id} id={id} />;
      if (agence && p.onglet === "sentiment") return <PageSentiment key={id} id={id} />;
      if (agence && p.onglet === "missions") return <PageMissions key={id} id={id} />;
      if (agence && p.onglet === "fiche") return <PageFiche key={id} id={id} />;
    }
    return !agence && chemin === "/" ? null : <Introuvable />;
  };
  return <FournisseurSession value={{ moi, clients, quitter }}><Cadre>{page()}</Cadre></FournisseurSession>;
}

type Demande = { accorder: () => void; refuser: (erreur: ErreurApi) => void };

/** Redemande le mot de passe ou la clé d'accès avant une action sensible, puis la laisse repartir. */
function Confirmation({ accorder, refuser }: Demande) {
  const { donnees: moi, erreur } = useDonnees<Moi>("/api/moi");
  const [motDePasse, setMotDePasse] = useState("");
  const parMotDePasse = useAction(async () => { await confirmer(moi!.email ?? "", motDePasse); accorder(); });
  const parCle = useAction(async () => { await confirmerParCle(); accorder(); });
  const annuler = (): void => refuser(new ErreurApi(0, "annule", "Action annulée : votre identité n'a pas été confirmée."));
  const souci = parMotDePasse.erreur ?? parCle.erreur ?? erreur?.message;
  const cle = moi !== null && moi.cles > 0 && clesDisponibles();
  const boutonCle = (principal: boolean) => (
    <Bouton variante={principal ? "principal" : "secondaire"} enCours={parCle.enCours} onClick={() => { parMotDePasse.effacer(); void parCle.lancer(); }}>Utiliser ma clé d'accès</Bouton>
  );
  return (
    <Dialogue titre="Confirmez votre identité" onFermer={annuler}>
      <p class="aide">Votre dernière identification date de plus de dix minutes, trop pour une action sensible.</p>
      <Formulaire onEnvoi={() => { parCle.effacer(); void parMotDePasse.lancer(); }}>
        {moi?.motDePasse && <ChampMotDePasse valeur={motDePasse} onChange={setMotDePasse} />}
        {souci && <Avis type="erreur">{souci}</Avis>}
        <div class="actions">
          {moi?.motDePasse && <Bouton type="submit" variante="principal" enCours={parMotDePasse.enCours}>Confirmer</Bouton>}
          {cle && boutonCle(!moi.motDePasse)}
          <Bouton variante="lien" onClick={annuler}>Annuler</Bouton>
        </div>
      </Formulaire>
    </Dialogue>
  );
}

type Etat = { phase: "attente" } | { phase: "dehors" } | { phase: "dedans"; moi: Moi } | { phase: "panne"; erreur: ErreurApi };

function Application() {
  const chemin = useChemin();
  const [etat, setEtat] = useState<Etat>({ phase: "attente" });
  const [demande, setDemande] = useState<Demande | null>(null);
  // Un lien porte son secret après le nom de la page : "/rapport/abc".
  const page = `/${chemin.split("/")[1]}`;
  const publique = ["/rapport", "/installation", "/invitation", "/mentions-legales", "/confidentialite", "/conditions"].includes(page);
  const entrer = async (): Promise<void> => {
    try {
      if (await aUneSession()) setEtat({ phase: "dedans", moi: await envoyer<Moi>("GET", "/api/moi") });
      else setEtat({ phase: "dehors" });
    } catch (erreur) {
      if (erreur instanceof ErreurApi && erreur.code === "non_connecte") setEtat({ phase: "dehors" });
      else setEtat({ phase: "panne", erreur: erreur instanceof ErreurApi ? erreur : new ErreurApi(0, "erreur", messageDe(erreur)) });
    }
  };
  const accueillir = (): void => { aller("/", true); void entrer(); };
  useEffect(() => {
    brancher({
      confirmer: () => new Promise<void>((accorder, refuser) => setDemande({ accorder, refuser })).finally(() => setDemande(null)),
      deconnecter: () => { void oublierRefusee(); oublierChoix(); setEtat({ phase: "dehors" }); },
    });
  }, []);
  // Une page publique n'ouvre pas de session. En la quittant, on regarde s'il en existe une.
  useEffect(() => { if (!publique && etat.phase === "attente") void entrer(); }, [publique]);

  if (page === "/rapport") return <PageRapport />;
  if (page === "/mentions-legales") return <MentionsLegales />;
  if (page === "/confidentialite") return <Confidentialite />;
  if (page === "/conditions") return <Conditions />;
  if (page === "/installation") return <Installation entrer={accueillir} />;
  if (page === "/invitation") return <PageInvitation entrer={accueillir} />;
  if (etat.phase === "attente") return <div class="ouverture" role="status" aria-label="Ouverture"><Signe taille={40} /></div>;
  if (etat.phase === "panne") return <main class="rapport"><Panne erreur={etat.erreur} reessayer={() => void entrer()} /></main>;
  if (etat.phase === "dehors") return <Connexion entrer={() => void entrer()} />;
  if (etat.moi.restreinte) return <Recuperation entrer={() => void entrer()} />;
  return (
    <>
      <Interieur moi={etat.moi} quitter={() => { oublierLectures(); oublierChoix(); aller("/", true); setEtat({ phase: "dehors" }); }} />
      {demande && <Confirmation {...demande} />}
    </>
  );
}

/** Deux cas où l'application ne démarre pas : glissée dans la page d'un autre site, ou servie à une adresse que l'API ne connaît pas. */
function empechement(): ComponentChildren {
  if (__DEMO__) return null;
  if (top !== self) return <Avis type="erreur">L'application ne s'affiche pas à l'intérieur d'un autre site. <a href={location.href} target="_blank" rel="noreferrer">L'ouvrir dans son propre onglet</a></Avis>;
  if (new URL(__PAGE__).origin !== location.origin) {
    return <Avis type="erreur">L'application a changé d'adresse depuis sa dernière mise en ligne. Dans le dépôt GitHub, ouvrez l'onglet Actions et relancez "Mettre en ligne".</Avis>;
  }
  return null;
}

appliquerApparence(apparence());
const arret = empechement();
render(arret ? <main class="rapport"><Logo />{arret}</main> : <FournisseurAnnonces>{__DEMO__ && <Bandeau />}<Application /></FournisseurAnnonces>, document.getElementById("app")!);
