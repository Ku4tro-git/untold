// Relier Google : l'accord d'un administrateur dans les réglages, puis les propriétés de chaque site.

import { useEffect, useRef, useState } from "preact/hooks";
import type { LienGoogle, ProprietesGoogle, VueGoogle } from "../../commun/types.ts";
import { envoyer, useAction, useDonnees } from "../api.ts";
import { Attendre, Avis, Bouton, BoutonCopier, Confirmer, Formulaire, Selection, useAnnonce, useTitre } from "../composants/base.tsx";
import { useSession } from "../composants/cadre.tsx";
import { LienExterne } from "../composants/texte.tsx";
import { datePleine } from "../format.ts";
import { useSite } from "../filtres.tsx";
import { aller, Lien } from "../routeur.tsx";
import { erreurGoogle } from "../textes.ts";

// Google rend la personne à l'adresse de l'application, suivie d'un code à usage unique. Il quitte aussitôt la barre d'adresse et l'historique.
type Retour = { code: string | null; etat: string };
function prendreRetour(): Retour | null {
  if (__DEMO__) return null;
  const recu = new URLSearchParams(location.search);
  const etat = recu.get("state");
  if (!etat || !(recu.has("code") || recu.has("error"))) return null;
  history.replaceState(null, "", location.pathname + location.hash);
  return { code: recu.get("code"), etat };
}
const recu = prendreRetour();
export const attendRetourGoogle = (): boolean => recu !== null;

export function RetourGoogle({ fini }: { fini: () => void }) {
  useTitre("Relier Google");
  const annoncer = useAnnonce();
  const parti = useRef(false);
  const conclure = useAction(async () => {
    if (!recu?.code) throw new Error("refus");
    await envoyer("POST", "/api/google/retour", { code: recu.code, etat: recu.etat });
    annoncer("Google est relié");
    aller("/reglages", true);
    fini();
  });
  useEffect(() => {
    // Le code ne sert qu'une fois : un second envoi serait refusé.
    if (parti.current || !recu?.code) return;
    parti.current = true;
    void conclure.lancer();
  }, []);
  const souci = recu?.code ? conclure.erreur : "Vous n'avez pas donné votre accord chez Google. Rien n'a été relié.";
  return (
    <>
      <header class="entete"><h1>Relier Google</h1></header>
      {souci ? <><Avis type="erreur">{souci}</Avis><div class="actions"><Bouton variante="principal" onClick={() => { aller("/reglages", true); fini(); }}>Revenir aux réglages</Bouton></div></> : <p class="aide" role="status">Enregistrement de l'accord</p>}
    </>
  );
}

const Etapes = ({ retour }: { retour: string }) => (
  <>
    <p class="aide">Untold lira vos visites et vos conversions, sans rien pouvoir modifier chez Google. À préparer une fois, une dizaine de minutes.</p>
    <ol class="etapes-google">
      <li>Dans <LienExterne url="https://console.cloud.google.com/projectcreate">Google Cloud</LienExterne>, créez un projet nommé Untold, avec le compte Google qui voit vos sites dans Search Console et Analytics.</li>
      <li>Dans <LienExterne url="https://console.cloud.google.com/apis/library">APIs & Services, Library</LienExterne>, activez Google Search Console API, Google Analytics Data API et Google Analytics Admin API.</li>
      <li>Dans <LienExterne url="https://console.cloud.google.com/auth/overview">Google Auth Platform</LienExterne>, cliquez sur Get started. Au choix Audience, prenez Personal. S'il manque, prenez External, puis cliquez sur Publish app : sans quoi l'accord expire tous les sept jours.</li>
      <li>Dans <LienExterne url="https://console.cloud.google.com/auth/clients">Clients</LienExterne>, cliquez sur Create client, puis Web application. Sous Authorized redirect URIs, collez cette adresse :
        <div class="adresse-retour"><code>{retour}</code><BoutonCopier texte={retour}>Copier l'adresse</BoutonCopier></div></li>
      <li>Chez Cloudflare, dans Workers & Pages, untold, Settings, Variables and Secrets, ajoutez les deux valeurs reçues sous les noms GOOGLE_CLIENT_ID et GOOGLE_CLIENT_SECRET, de type Secret. Cliquez sur Deploy, puis rechargez cette page.</li>
    </ol>
  </>
);

export function ReglagesGoogle() {
  const ressource = useDonnees<VueGoogle>("/api/google");
  const annoncer = useAnnonce();
  const [retirer, setRetirer] = useState(false);
  const relier = useAction(async () => {
    const { adresse } = await envoyer<{ adresse: string }>("POST", "/api/google/accord");
    if (!adresse.startsWith("https://accounts.google.com/")) throw new Error("adresse inattendue");
    location.assign(adresse);
  });
  const oublier = useAction(async () => {
    const { revoque } = await envoyer<{ revoque: boolean }>("DELETE", "/api/google");
    annoncer(revoque ? "Google est délié" : "Google est délié ici. Retirez aussi Untold dans les réglages de votre compte Google.");
    setRetirer(false);
    await ressource.recharger();
  });
  return (
    <section class="bloc" id="google">
      <h2>Search Console et Analytics</h2>
      <Attendre ressource={ressource} lignes={2}>{(v) => (
        <>
          {!v.configuree && <Etapes retour={v.retour} />}
          {v.configuree && !v.connexion && <p class="aide">Les secrets sont enregistrés. Donnez maintenant votre accord chez Google, avec le compte qui voit vos sites.</p>}
          {v.connexion && (
            <>
              <p class="aide">Relié par {v.connexion.par} le {datePleine(v.connexion.le)}, en lecture seule. Les propriétés se choisissent dans l'onglet Performance de chaque site.</p>
              {v.connexion.rompue && <Avis type="attention">Google ne reconnaît plus cet accord. Reliez le compte à nouveau.</Avis>}
              {!v.connexion.rompue && !v.connexion.gsc && <Avis type="attention">{erreurGoogle("gsc", "portee")}</Avis>}
              {!v.connexion.rompue && !v.connexion.ga4 && <Avis type="attention">{erreurGoogle("ga4", "portee")}</Avis>}
            </>
          )}
          {relier.erreur && <Avis type="erreur">{relier.erreur}</Avis>}
          <div class="actions">
            {v.configuree && <Bouton enCours={relier.enCours} onClick={() => void relier.lancer()}>{v.connexion ? "Relier à nouveau" : "Relier Google"}</Bouton>}
            {v.connexion && <Bouton variante="lien" onClick={() => setRetirer(true)}>Délier Google</Bouton>}
          </div>
        </>
      )}</Attendre>
      {retirer && (
        <Confirmer titre="Délier Google" action="Délier" onOui={() => void oublier.lancer()} onFermer={() => setRetirer(false)} enCours={oublier.enCours} erreur={oublier.erreur}>
          <p>L'onglet Performance se vide pour tous les sites, et le choix de leurs propriétés est oublié. Rien ne change dans Search Console ni dans Analytics.</p>
        </Confirmer>
      )}
    </section>
  );
}

const nomGsc = (site: string): string => (site.startsWith("sc-domain:") ? `${site.slice(10)}, tout le domaine` : site);

function Choix({ id, lien, proprietes, fait }: { id: string; lien: LienGoogle; proprietes: ProprietesGoogle; fait: () => Promise<void> }) {
  const site = useSite(id);
  const annoncer = useAnnonce();
  // Au premier passage, la propriété qui porte le domaine du site est proposée.
  const neuf = !lien.gsc && !lien.ga4;
  const domaine = site?.domaine ?? "";
  const propose = neuf && domaine ? {
    gsc: proprietes.gsc.find((p) => p === `sc-domain:${domaine}`) ?? proprietes.gsc.find((p) => p.includes(`/${domaine}`) || p.includes(`.${domaine}`)),
    ga4: proprietes.ga4.find((p) => [domaine, site!.nom].some((n) => p.nom.toLowerCase().includes(n.toLowerCase())))?.id,
  } : {};
  const [gsc, setGsc] = useState(lien.gsc ?? propose.gsc ?? "");
  const [ga4, setGa4] = useState(lien.ga4?.id ?? propose.ga4 ?? "");
  const enregistrer = useAction(async () => {
    await envoyer("POST", `/api/clients/${id}/google`, { gsc: gsc || null, ga4: ga4 || null });
    annoncer(gsc || ga4 ? "Propriétés enregistrées" : "Ce site n'est plus relié à Google");
    await fait();
  });
  // Une propriété déjà choisie reste dans la liste, même quand Google ne la rend plus.
  const listeGsc = [...new Set([...(lien.gsc ? [lien.gsc] : []), ...proprietes.gsc])];
  const listeGa4 = [...(lien.ga4 && !proprietes.ga4.some((p) => p.id === lien.ga4!.id) ? [{ ...lien.ga4, compte: "" }] : []), ...proprietes.ga4];
  return (
    <Formulaire onEnvoi={() => void enregistrer.lancer()}>
      {proprietes.soucis.gsc && <Avis type="attention">{erreurGoogle("gsc", proprietes.soucis.gsc)}</Avis>}
      {proprietes.soucis.ga4 && proprietes.soucis.ga4 !== proprietes.soucis.gsc && <Avis type="attention">{erreurGoogle("ga4", proprietes.soucis.ga4)}</Avis>}
      <div class="grille-champs">
        <Selection libelle="Propriété Search Console" valeur={gsc} onChange={setGsc} options={[["", "Aucune"], ...listeGsc.map((p): [string, string] => [p, nomGsc(p)])]} aide="Pour les affichages dans l'IA de Google." />
        <Selection libelle="Propriété Analytics" valeur={ga4} onChange={setGa4} options={[["", "Aucune"], ...listeGa4.map((p): [string, string] => [p.id, p.compte ? `${p.nom}, compte ${p.compte}` : p.nom])]} aide="Pour les visites et les conversions. Prenez une propriété qui ne mesure que ce site." />
      </div>
      {enregistrer.erreur && <Avis type="erreur">{enregistrer.erreur}</Avis>}
      <div class="actions"><Bouton type="submit" variante="principal" enCours={enregistrer.enCours}>Enregistrer</Bouton></div>
    </Formulaire>
  );
}

/** Les propriétés d'un site, ou ce qui manque avant de pouvoir les choisir. */
export function RelierSite({ id, lien, reliee, fait }: { id: string; lien: LienGoogle; reliee: boolean; fait: () => Promise<void> }) {
  const { moi } = useSession();
  const proprietes = useDonnees<ProprietesGoogle>(reliee ? "/api/google/proprietes" : null);
  if (!reliee) {
    return (
      <div class="vide">
        <p>Reliez Google pour voir quelles pages les IA reprennent, combien de visites elles envoient et combien se transforment en conversions</p>
        {moi.role === "admin" ? <Bouton variante="principal" onClick={() => aller("/reglages")}>Ouvrir les réglages</Bouton> : <p class="discret">Un administrateur donne cet accès une seule fois, dans Réglages</p>}
      </div>
    );
  }
  return <Attendre ressource={proprietes} lignes={3}>{(p) => (p.gsc.length + p.ga4.length === 0 && !p.soucis.gsc && !p.soucis.ga4
    ? <div class="vide"><p>Le compte Google relié ne voit aucune propriété. Donnez-lui accès dans Search Console ou Analytics, ou <Lien vers="/reglages">reliez un autre compte</Lien></p></div>
    : <Choix id={id} lien={lien} proprietes={p} fait={fait} />)}</Attendre>;
}
