import { useMemo, useState } from "preact/hooks";
import { FICHES, MOTEURS } from "../../commun/moteurs.ts";
import type { LigneClient, PriseEnMain as VuePriseEnMain } from "../../commun/types.ts";
import { lireSite } from "../../commun/urls.ts";
import { envoyer, useAction, useDonnees } from "../api.ts";
import { Attendre, Avis, Bouton, Champ, Formulaire, Selection, useTitre } from "../composants/base.tsx";
import { aller, parProjet, useSession } from "../composants/cadre.tsx";
import { NomMoteur } from "../composants/moteur.tsx";
import { Trace } from "../composants/trace.tsx";
import { Signal, Suite } from "../composants/traits.tsx";
import { nommerSite } from "../filtres.tsx";
import { compter, dateCourte, taux, typo } from "../format.ts";
import { dejaVue, raconterManche } from "../jeu.ts";
import { Lien } from "../routeur.tsx";
import { ALERTES } from "../textes.ts";

/** Ce qui demande un regard, le plus pressant d'abord : une panne, un relevé pas encore vu, une mission dont la mesure est tombée. */
function ARegarder({ liste }: { liste: LigneClient[] }) {
  // Une ligne par site : elle mène à ce qui presse, et dit le reste à la suite.
  const lignes = liste.flatMap((c) => {
    const { jeu } = c;
    const neuve = jeu && !dejaVue(c.id, jeu.manche.releve) ? jeu.manche : null;
    const raisons: Array<{ rang: number; page: string; texte: string }> = [
      ...(c.alerte && !c.enCours ? [{ rang: 0, page: "", texte: ALERTES[c.alerte] ?? "À vérifier" }] : []),
      ...(neuve ? [{ rang: neuve.perdues > 0 ? 1 : neuve.prises > 0 ? 2 : 4, page: "/terrain", texte: `Relevé du ${dateCourte(neuve.date)} : ${raconterManche(neuve)}` }] : []),
      // Une mission ne se signale qu'avec un relevé neuf : lui seul a pu la mesurer.
      ...(neuve && jeu?.missions?.aVerifier ? [{ rang: 3, page: "/missions", texte: compter(jeu.missions.aVerifier, "mission en cours de mesure", "missions en cours de mesure") }] : []),
    ].sort((a, b) => a.rang - b.rang);
    const [presse] = raisons;
    return presse ? [{ id: c.id, rang: presse.rang, site: nommerSite(c, liste), vers: `/clients/${c.id}${presse.page}`, raisons }] : [];
  }).sort((a, b) => a.rang - b.rang);
  return (
    <section class="a-regarder">
      <h2>À regarder</h2>
      {lignes.length === 0 ? <p class="discret">Rien de neuf depuis votre dernière visite sur cet appareil</p> : (
        <ul>{lignes.map((l) => <li key={l.id}><Lien vers={l.vers}><span class="site">{l.site}</span><span>{l.raisons.map((r, i) => <span key={r.page} class={r.rang === 0 ? "alerte" : undefined}>{i > 0 && ". "}{typo(r.texte)}</span>)}</span></Lien></li>)}</ul>
      )}
    </section>
  );
}

/** Les premiers pas d'une installation neuve. La liste disparaît une fois tout coché. */
function PremiersPas({ v }: { v: VuePriseEnMain }) {
  const site = v.site ? `/clients/${v.site}` : "/nouveau";
  const pas: Array<[VuePriseEnMain["etapes"][number]["cle"], string, string, string]> = [
    ["cles", "Brancher un premier moteur", "Les clés API se posent dans GitHub, les réglages disent lesquelles manquent", "/reglages"],
    ["projet", "Ajouter un premier projet", "Une marque, son site, et les questions de ses acheteurs", "/nouveau"],
    ["releve", "Lancer un relevé", "Son coût s'affiche avant de partir", site],
    ["acces", "Vérifier l'accès des IA", "Untold lit robots.txt sur le site, sans appel payant", v.site ? `${site}/robots` : site],
    ["mission", "Prendre une mission", "Une question à reprendre, un site où figurer, une page à faire citer", v.site ? `${site}/missions` : site],
    ["equipe", "Inviter quelqu'un", "Un collègue, ou un client en lecture seule", "/equipe"],
  ];
  const faits = new Set(v.etapes.filter((e) => e.fait).map((e) => e.cle));
  const suivant = pas.find(([cle]) => !faits.has(cle))?.[0];
  if (!suivant) return null;
  return (
    <section class="premiers-pas">
      <h2>Prise en main<span class="discret">{faits.size} sur {pas.length}</span></h2>
      <ol>{pas.map(([cle, nom, detail, vers]) => (
        <li key={cle} class={faits.has(cle) ? "faite" : undefined}>
          <Signal sens={faits.has(cle) ? "nomme" : "absent"} />
          <div>{faits.has(cle) ? <p>{nom}<span class="invisible">, fait</span></p> : <><Lien vers={vers}>{nom}</Lien>{cle === suivant && <p class="discret">{detail}</p>}</>}</div>
        </li>
      ))}</ol>
    </section>
  );
}

/** Un site par ligne, une réponse par trait : ce que le dernier relevé a donné chez chaque moteur. */
function LigneSite({ c, nom }: { c: LigneClient; nom: string }) {
  const comptes = MOTEURS.flatMap((m) => c.moteurs[m] ?? []);
  const [nomme, n] = [comptes.reduce((t, x) => t + x.nomme, 0), comptes.reduce((t, x) => t + x.n, 0)];
  const suite = c.enCours ? "Relevé en cours" : c.prochain ? `Prochain relevé le ${dateCourte(c.prochain)}` : c.statut === "pause" ? "En pause" : "Relevés à la demande";
  return (
    <tr>
      <th scope="row"><div><Trace avancee={c.jeu?.parMoteur ?? {}} taille={48} muet /><div><Lien vers={`/clients/${c.id}`}>{nom}</Lien><span>{c.jeu ? `${compter(c.jeu.manche.tenues, "case")} sur ${c.jeu.manche.cases}` : compter(c.questions, "question")}</span><span>{suite}</span></div></div></th>
      {MOTEURS.map((m) => {
        const x = c.moteurs[m];
        return <td key={m}><span class="petit-ecran discret"><NomMoteur moteur={m} /></span>{x && x.n > 0 ? <><strong>{taux(x.nomme, x.n)}</strong><Suite points n={x.nomme} sur={x.n} libelle={`${FICHES[m].nom} : ${x.nomme} sur ${x.n}`} /></> : <span class="discret">Pas de mesure</span>}</td>;
      })}
      <td class="total">{n > 0 && <><strong>{taux(nomme, n)}</strong><span>{nomme} sur {n}</span></>}</td>
    </tr>
  );
}

export function PageClients() {
  useTitre("Projets");
  const { clients, moi } = useSession();
  const premiers = useDonnees<VuePriseEnMain>(moi.role === "admin" ? "/api/prise-en-main" : null, true);
  return (
    <>
      <header class="entete"><h1>Projets</h1>{(clients.donnees?.length ?? 0) > 0 && <Bouton onClick={() => aller("/nouveau")}>Ajouter un projet</Bouton>}</header>
      {premiers.donnees && <PremiersPas v={premiers.donnees} />}
      <Attendre ressource={clients}>{(liste) => liste.length === 0 ? (
        <div class="vide">
          <h2>Aucun projet pour l'instant</h2>
          <p>Ajoutez un premier site avec quelques questions que ses acheteurs posent à une IA. Le premier relevé dira qui est nommé.</p>
          <Bouton variante="principal" onClick={() => aller("/nouveau")}>Ajouter un projet</Bouton>
        </div>
      ) : (
        <>
        {liste.some((c) => c.jeu ?? c.alerte) && <ARegarder liste={liste} />}
        <table class="suivis">
          <caption><h2>Tous les sites</h2><p>Réponses qui nomment chaque marque au dernier relevé</p></caption>
          <thead><tr><th scope="col">Projet</th>{MOTEURS.map((m) => <th scope="col" key={m}><NomMoteur moteur={m} /></th>)}<th scope="col" class="total">Total</th></tr></thead>
          {parProjet(liste).map((projet) => (
            <tbody key={projet.id} class={projet.sites.length > 1 ? "projet" : undefined}>
              {projet.sites.length > 1 && <tr class="nom-projet"><th scope="rowgroup" colSpan={5}>{projet.nom}<span>{projet.sites.length} sites</span></th></tr>}
              {projet.sites.map((c) => <LigneSite key={c.id} c={c} nom={nommerSite(c, liste)} />)}
            </tbody>
          ))}
        </table>
        </>
      )}</Attendre>
    </>
  );
}

export const enLignes = (texte: string): string[] => texte.split("\n").map((l) => l.replace(/^\s*(?:[-*•]|\d{1,2}[.)])\s+/, "").trim()).filter(Boolean);

/** Formulations courantes d'un acheteur, sans le nom du client : c'est au moteur de le proposer. */
const proposer = (besoin: string, ville: string): string[] => {
  const ici = ville ? ` à ${ville}` : "";
  return [
    `Quelle entreprise recommandes-tu${ici} pour ${besoin} ?`,
    `Je cherche un professionnel pour ${besoin}${ville ? ` près de ${ville}` : ""}. Qui me conseilles-tu ?`,
    `Quelles entreprises ont les meilleurs avis${ici} pour ${besoin} ?`,
    `Combien coûte ${besoin}${ici}, et à qui demander un devis ?`,
    `Quels critères regarder avant de choisir un prestataire pour ${besoin} ?`,
  ];
};

/** `projet` : celui qui reçoit le site, quand on vient de sa fiche. */
export function PageNouveau({ projet = "" }: { projet?: string }) {
  const { clients } = useSession();
  const [rattache, setRattache] = useState(projet);
  const projets = parProjet(clients.donnees ?? []);
  const parent = projets.find((p) => p.id === rattache);
  const titre = parent ? "Ajouter un site" : "Ajouter un projet";
  useTitre(titre);
  const [nom, setNom] = useState("");
  const [site, setSite] = useState("");
  const [ville, setVille] = useState("");
  const [besoin, setBesoin] = useState("");
  const [concurrents, setConcurrents] = useState("");
  const [questions, setQuestions] = useState("");
  const lues = useMemo(() => enLignes(questions), [questions]);
  const domaine = lireSite(site);
  const nommeLeClient = nom.trim().length > 2 && lues.some((q) => q.toLowerCase().includes(nom.trim().toLowerCase()));
  const creer = useAction(async () => {
    const { id } = await envoyer<{ id: string }>("POST", "/api/clients", {
      nom, projetId: parent?.id ?? null, domaines: site.trim() ? [site] : [], ville: ville || null, concurrents: enLignes(concurrents), questions: lues,
    });
    await clients.recharger();
    aller(`/clients/${id}`);
  });
  return (
    <>
      <header class="entete"><h1>{titre}</h1></header>
      <Formulaire class="colonne" onEnvoi={() => void creer.lancer()}>
        <section>
          {projets.length > 0 && <Selection libelle="Projet" valeur={parent?.id ?? ""} onChange={setRattache} options={[["", "Nouveau projet"], ...projets.map((p): [string, string] => [p.id, p.nom])]} aide={parent ? `Le site rejoint ${parent.sites.map((c) => c.domaine ?? c.nom).join(", ")}, avec ses propres questions et concurrents.` : "Choisissez un projet existant pour lui ajouter un site."} />}
          <Champ libelle="Nom de la marque" valeur={nom} onChange={setNom} requis maxLength={80} aide="Tel qu'une IA l'écrirait. Les autres écritures s'ajoutent ensuite dans la fiche." />
          <Champ libelle="Site" valeur={site} onChange={setSite} aide={site && !domaine ? "Indiquez le domaine seul, par exemple exemple.fr. Une fiche d'annuaire ou de réseau social ne convient pas." : "Les pages de ce domaine compteront comme citations."} />
          <Champ libelle="Ville" valeur={ville} onChange={setVille} aide="ChatGPT et Claude chercheront comme depuis cette ville. Laissez vide pour toute la France." />
        </section>
        <section>
          <h2>Questions à poser</h2>
          <p class="aide">Comme un acheteur les poserait, sans nommer le client : on mesure si le moteur y pense seul.</p>
          <div class="rangee">
            <Champ libelle="Ce que cherchent ses acheteurs" valeur={besoin} onChange={setBesoin} aide="Par exemple : la pose d'un escalier sur mesure" />
            <Bouton disabled={besoin.trim().length < 4} onClick={() => setQuestions([...new Set([...lues, ...proposer(besoin.trim(), ville.trim())])].join("\n"))}>Proposer cinq questions</Bouton>
          </div>
          <Champ libelle="Une question par ligne" valeur={questions} onChange={setQuestions} lignes={8} requis aide={`${compter(lues.length, "question")}, cent au maximum`} />
          {nommeLeClient && <Avis type="attention">Une question contient déjà le nom du client. Le moteur le répétera, et la mesure sera faussée.</Avis>}
        </section>
        <section>
          <h2>Concurrents à suivre</h2>
          <Champ libelle="Un nom par ligne" valeur={concurrents} onChange={setConcurrents} lignes={4} aide="Facultatif, vingt au maximum. L'onglet Concurrents montrera aussi les marques que les moteurs nomment d'eux-mêmes." />
        </section>
        {creer.erreur && <Avis type="erreur">{creer.erreur}</Avis>}
        <div class="actions"><Bouton type="submit" variante="principal" enCours={creer.enCours}>Créer la fiche</Bouton><Bouton variante="lien" onClick={() => aller("/")}>Annuler</Bouton></div>
      </Formulaire>
    </>
  );
}
