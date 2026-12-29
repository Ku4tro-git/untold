// L'aperçu d'un site : la synthèse en phrases, le bilan par moteur, puis ce que chaque onglet détaille.

import { useMemo, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { MOTEURS, type MoteurId } from "../../commun/moteurs.ts";
import type { Bilan, LigneClient, Periode, Pointage, RepereAction } from "../../commun/types.ts";
import { useAction, useDonnees } from "../api.ts";
import { Attendre, Avis, Bouton, Dialogue, useAnnonce, useTitre } from "../composants/base.tsx";
import { aller, EnteteSite, useSession } from "../composants/cadre.tsx";
import { avecLogos, NomMoteur } from "../composants/moteur.tsx";
import { LancerReleve, Progression, useAvancement } from "../composants/releve.tsx";
import { Trace } from "../composants/trace.tsx";
import { Signal } from "../composants/traits.tsx";
import { exporter } from "../export.ts";
import { reference, type Reference } from "../textes.ts";
import { BarreFiltres, ChoixMarques, Coupure, retenir, useComparees, useFiltres, useSite } from "../filtres.tsx";
import { compter, dateCourte, dateLongue, decimal, fourchette, nombre, taux, typo } from "../format.ts";
import { enjeux, raconterManche } from "../jeu.ts";
import { intitulerAction } from "../plan.ts";
import { Lien } from "../routeur.tsx";
import { questionsSansClient, resumer } from "../synthese.ts";
import { HorsFiche } from "./concurrents.tsx";
import { Partages } from "./fiche.tsx";
import { Depouillement, EcartApplication, Evolution, FaceAFace, Incomplet, lire, Mouvements, nommerPeriode, ParCategorie, PartsDeVoix, SourcesCitees, Variation } from "./pointage.tsx";

/** Quatre ou cinq phrases, puis la question qu'elles posent. */
function Synthese({ p, periode, avecSite }: { p: Pointage; periode: Periode; avecSite: boolean }) {
  const { id, nom } = p.client;
  const sans = questionsSansClient(p);
  // Une seule question se lit tout de suite. Plusieurs ouvrent leur liste, déjà filtrée.
  const voir = (): void => {
    if (sans.length === 1) return aller(`/clients/${id}/questions/${sans[0]!.id}`);
    retenir(`presence:${id}`, "jamais");
    retenir(`vue-recherches:${id}`, "question");
    aller(`/clients/${id}/questions`);
  };
  return (
    <section class="synthese">
      <h2 class="invisible">Synthèse</h2>
      <p>{avecLogos(resumer(p, periode, avecSite).join(" "))}</p>
      {sans.length > 0 && sans.length < p.questions.length && (
        <p>{sans.length === 1 ? "Une question reste" : `${nombre(sans.length)} questions restent`} sans aucune réponse qui nomme {nom}. <button type="button" class="lien" onClick={voir}>{sans.length === 1 ? "Lire ses réponses" : "Voir ces questions"}</button></p>
      )}
    </section>
  );
}

/** Où en est le terrain : le tracé, le compte, ce que le dernier relevé a changé et ce que le prochain décidera. */
function EtatDuTerrain({ site }: { site: LigneClient }) {
  const { manche, parMoteur, objectif } = site.jeu!;
  const attendus = enjeux(manche);
  return (
    <section class="etat-du-terrain">
      <h2 class="invisible">Terrain</h2>
      <Trace avancee={parMoteur} taille={88} />
      <div>
        <p class="grand-compte"><strong>{nombre(manche.tenues)}</strong> {manche.tenues < 2 ? "case acquise" : "cases acquises"} sur {nombre(manche.cases)}</p>
        {objectif && objectif.atteint === null && objectif.echeance > Date.now() && <p class="discret">Objectif : {nombre(objectif.cible)} d'ici le {dateCourte(objectif.echeance)}</p>}
      </div>
      <p>{typo(`Relevé du ${dateCourte(manche.date)} : ${raconterManche(manche)}.${attendus && ` ${site.prochain ? `Prochain le ${dateCourte(site.prochain)}` : "Au prochain"} : ${attendus}.`}`)}</p>
      <Lien class="lien" vers={`/clients/${site.id}/terrain`}>Ouvrir le terrain</Lien>
    </section>
  );
}

/** Le bilan : une mesure par ligne, un moteur par colonne. La première ligne porte la mesure principale. */
function TableauBilan({ p, contre, avecSite }: { p: Pointage; contre: Reference; avecSite: boolean }) {
  const { total, comparaison, parMoteur } = p;
  const moteurs = MOTEURS.filter((m) => parMoteur[m]);
  const plusieurs = moteurs.length > 1;
  const part = (k: number, n: number, vide = "Sans recherche web"): ComponentChildren => (n > 0 ? <><strong>{taux(k, n)}</strong><span>{nombre(k)}{"\u00A0"}sur{"\u00A0"}{nombre(n)}</span></> : <span>{vide}</span>);
  const ligne = (classe: string, titre: ComponentChildren, precision: ComponentChildren, cellule: (b: Bilan) => ComponentChildren) => (
    <tr class={classe}>
      <th scope="row"><span class="titre">{titre}</span>{precision}</th>
      {moteurs.map((m) => <td key={m}>{cellule(parMoteur[m]!)}</td>)}
      {plusieurs && <td class="total">{cellule(total)}</td>}
    </tr>
  );
  const variation = (sens: "nomme" | "cite", n: number): ComponentChildren => n > 0 && (
    <><Variation ecart={comparaison?.[sens]} partielle={comparaison?.partielle ?? false} contre={contre} /><span>Marge d'erreur : {fourchette(total[sens], n)}</span></>
  );
  const suivies = p.marques.length > 1;
  return (
    <section class="bloc feuille">
      <h2 class="invisible">Bilan par moteur</h2>
      <table class="pointage bilan" style={{ "--moteurs": moteurs.length }}>
        <thead><tr><td />{moteurs.map((m) => <th key={m} scope="col"><NomMoteur moteur={m} /></th>)}{plusieurs && <th class="total" scope="col">Total</th>}</tr></thead>
        <tbody class="totaux">
          {ligne("nomme", <><Signal sens="nomme" />Nomment {p.client.nom}</>, variation("nomme", total.n), (b) => part(b.nomme, b.n))}
          {ligne("cite", <><Signal sens="cite" />Citent son site</>, avecSite ? variation("cite", total.citables) : <span>Aucun site n'est enregistré dans la fiche</span>, (b) => (avecSite ? part(b.cite, b.citables) : <span>n. d.</span>))}
          {suivies && ligne("", "Le nomment en premier", <span>Avant toute autre marque suivie</span>, (b) => part(b.premier, b.n))}
          {suivies && ligne("", "Place moyenne", <span>Quand il est nommé</span>, (b) => (b.rang === null ? <span>Jamais nommé</span> : <strong>{decimal(b.rang)}</strong>))}
          {suivies && ligne("", "Part de voix", <span>Ses mentions, sur celles des marques suivies</span>, (b) => part(b.voix[0], b.voix[1], "Aucune mention"))}
        </tbody>
      </table>
    </section>
  );
}

/** Présence du client catégorie par catégorie, chez chaque moteur. Toucher une catégorie filtre toute la page. */
function ParTheme({ p, themes, filtrer }: { p: Pointage; themes: string[]; filtrer: (theme: string) => void }) {
  const moteurs = MOTEURS.filter((m) => p.parMoteur[m]);
  const compte = (theme: string, m: MoteurId | null): { k: number; n: number } => p.questions.filter((q) => (q.theme ?? "") === theme)
    .flatMap((q) => (m ? (q.cases[m] ? [q.cases[m]] : []) : Object.values(q.cases))).reduce((t, c) => ({ k: t.k + c.nomme, n: t.n + c.n }), { k: 0, n: 0 });
  const presents = themes.filter((theme) => compte(theme, null).n > 0);
  if (presents.length < 2) return null;
  return (
    <section class="bloc">
      <h2>Par catégorie, chez chaque fournisseur</h2>
      <table class="matrice" style={{ "--colonnes": moteurs.length + 1 }}>
        <thead><tr><th scope="col">Catégorie</th>{moteurs.map((m) => <th scope="col" class="droite" key={m}><NomMoteur moteur={m} /></th>)}<th scope="col" class="droite">Total</th></tr></thead>
        <tbody>{presents.map((theme) => (
          <tr key={theme}>
            <th scope="row"><button type="button" class="lien" onClick={() => filtrer(theme)}>{theme || "En cours de classement"}</button></th>
            {[...moteurs, null].map((m) => {
              const { k, n } = compte(theme, m);
              return <td key={m ?? "total"} class={`droite ${m === null ? "haute" : ""} ${k === 0 ? "nulle" : ""}`} title={`${k} sur ${n}`}>{taux(k, n)}</td>;
            })}
          </tr>
        ))}</tbody>
      </table>
    </section>
  );
}

const PREMIERES = 3;

export function PageApercu({ id }: { id: string }) {
  const { moi, clients } = useSession();
  const agence = moi.role !== "client";
  const site = useSite(id);
  const { filtres, changer, adresse } = useFiltres(id);
  const [choisies, setComparees] = useComparees(id);
  const comparees = agence ? choisies : "suivies";
  const [dialogue, setDialogue] = useState<"releve" | "partage" | null>(null);
  const ressource = useDonnees<Pointage>(`/api/clients/${id}/pointage?${adresse}`, true);
  // Un compte client ne voit ni les missions ni le plan : la courbe reste sans repère.
  const reperes = useDonnees<RepereAction[]>(agence ? `/api/clients/${id}/reperes` : null, true);
  const annoncer = useAnnonce();
  const avancement = useAvancement(id, () => {
    void ressource.recharger();
    void clients.recharger();
    annoncer("Relevé terminé, l'aperçu est à jour");
  });
  const nom = site?.nom ?? ressource.donnees?.client.nom ?? "Site";
  const telecharger = useAction(() => exporter(id, nom, adresse));
  useTitre(`Aperçu, ${nom}`);
  const enCours = avancement.donnees?.releve?.statut === "encours";
  const dernier = useMemo(() => ressource.donnees?.releve ?? ressource.donnees?.releves.find((r) => r.statut !== "encours"), [ressource.donnees]);
  const suite = site?.prochain ? `prochain le ${dateCourte(site.prochain)}` : site?.statut === "pause" ? "suivi en pause" : "relevés à la demande";
  const avecSite = site?.domaine != null;
  const filtrer = (theme: string): void => { changer({ theme }); scrollTo({ top: 0 }); };
  const onglet = (page: string): string => `/clients/${id}/${page}`;
  return (
    <>
      <EnteteSite id={id} precision={`${dernier ? `Relevé du ${dateLongue(dernier.cree)}` : "Aucun relevé terminé"}, ${suite}`}>
        <Bouton variante="lien" enCours={telecharger.enCours} disabled={!ressource.donnees?.total.n} onClick={() => void telecharger.lancer()}>Exporter</Bouton>
        {agence && dernier && <Bouton variante="lien" onClick={() => setDialogue("partage")}>Partager</Bouton>}
        {/* Un relevé se paie : le bouton ne se détache que pour le premier, sans lequel rien ne s'affiche. */}
        {agence && <Bouton variante={dernier || !ressource.donnees ? "secondaire" : "principal"} disabled={enCours} onClick={() => setDialogue("releve")}>{enCours ? "Relevé en cours" : "Lancer un relevé"}</Bouton>}
      </EnteteSite>
      {avancement.donnees && <Progression a={avancement.donnees} id={id} affiche={ressource.donnees?.releve?.id} agence={agence} recharger={() => void avancement.recharger()} />}
      <BarreFiltres site={id} filtres={filtres} changer={changer} comparable />
      {telecharger.erreur && <Avis type="erreur">{telecharger.erreur}</Avis>}
      <Attendre ressource={ressource} lignes={8}>{(p) => {
        if (p.total.n === 0) {
          return (
            <div class="vide">
              {enCours ? <p>L'aperçu se remplira à la fin du relevé</p> : (
                <>
                  <h2>Rien à montrer sur cette période</h2>
                  <p>{p.questions.length === 0 ? "Ajoutez des questions dans la fiche, puis lancez un relevé." : `${compter(p.questions.length, "question prête", "questions prêtes")}. Le premier relevé dira qui est nommé, chez quel moteur, et quels sites sont cités.`}</p>
                </>
              )}
            </div>
          );
        }
        const { marques, n } = lire(p, comparees);
        const premieres = marques.filter((m, i) => i < PREMIERES || m.estClient);
        return (
          <>
            <Coupure depuis={p.depuis} />
            <Incomplet p={p} />
            <div class={site?.jeu ? "tete-apercu" : undefined}>
              {site?.jeu && <EtatDuTerrain site={site} />}
              <Synthese p={p} periode={filtres.periode} avecSite={avecSite} />
            </div>
            {p.mouvements.length > 0 && <Mouvements p={p} lier />}
            <TableauBilan p={p} contre={reference(filtres.periode, p.enFace)} avecSite={avecSite} />
            <FaceAFace p={p} periode={nommerPeriode(p, filtres.periode)} />
            <Evolution p={p} comparees={comparees} {...(reperes.donnees && { reperes: reperes.donnees.map((r) => ({ le: r.le, titre: r.cle ? intitulerAction(r.cle) : `Mission : ${typo(r.titre ?? "")}` })) })} />
            <PartsDeVoix p={p} />
            <ParCategorie p={p} {...(filtres.theme === null && { filtrer })} />
            <section class="bloc carte">
              <header class="sous-entete"><h2>Qui est nommé</h2>{agence && <ChoixMarques valeur={comparees} onChange={setComparees} />}</header>
              <Depouillement marques={premieres} n={n} />
              {agence && comparees === "suivies" && <HorsFiche p={p} />}
              <Lien class="lien" vers={onglet("concurrents")}>Comparer les marques</Lien>
            </section>
            {filtres.theme === null && <ParTheme p={p} themes={site?.themes ?? []} filtrer={filtrer} />}
            <div class="duo">
              <SourcesCitees p={p}><Lien class="lien" vers={onglet("sources")}>Voir toutes les sources</Lien></SourcesCitees>
              <EcartApplication p={p} />
            </div>
          </>
        );
      }}</Attendre>
      {dialogue === "partage" && <Dialogue titre="Partager le rapport" onFermer={() => setDialogue(null)}><Partages id={id} /></Dialogue>}
      {dialogue === "releve" && <LancerReleve id={id} onFermer={() => setDialogue(null)} lance={() => { void avancement.recharger(); void clients.recharger(); }} />}
    </>
  );
}
