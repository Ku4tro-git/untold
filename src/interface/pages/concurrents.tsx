// Qui les moteurs nomment, à côté du client ou à sa place.

import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { MOTEURS } from "../../commun/moteurs.ts";
import type { FicheClient, Pointage } from "../../commun/types.ts";
import { situer } from "../../commun/position.ts";
import { envoyer, useAction, useDonnees } from "../api.ts";
import { Attendre, Avis, useAnnonce, useTitre } from "../composants/base.tsx";
import { EnteteSite, useSession } from "../composants/cadre.tsx";
import { Jauge } from "../composants/graphiques.tsx";
import { NomMoteur } from "../composants/moteur.tsx";
import { Lien } from "../routeur.tsx";
import { BarreFiltres, ChoixMarques, Coupure, useComparees, useFiltres, useSite, type Comparees } from "../filtres.tsx";
import { compter, enumerer, nombre, taux } from "../format.ts";
import { Depouillement, Evolution, FaceAFace, lire, nommerPeriode, ParCategorie, PartDeVoix, PartsDeVoix, QuiEstNomme, type Comptee } from "./pointage.tsx";

/** Qui est nommé, puis où la marque manque pendant qu'un concurrent est là. */
export const VuesConcurrents = ({ id, ici }: { id: string; ici: "marques" | "ecart" }) => (
  <nav class="choix vues" aria-label="Concurrents">
    <Lien vers={`/clients/${id}/concurrents`} aria-current={ici === "marques" ? "page" : undefined}>Marques nommées</Lien>
    <Lien vers={`/clients/${id}/ecart`} aria-current={ici === "ecart" ? "page" : undefined}>Écart concurrentiel</Lien>
  </nav>
);

/** Sous les marques suivies, ce que cette vue ne montre pas. */
export function HorsFiche({ p, voir }: { p: Pointage; voir?: () => void }) {
  const autres = p.geo?.marques.filter((m) => !m.suivie).map((m) => m.nom) ?? [];
  if (autres.length === 0) return null;
  const reste = autres.length - 3;
  return (
    <p class="aide">Les moteurs nomment aussi {enumerer(reste > 0 ? [...autres.slice(0, 3), compter(reste, "autre marque", "autres marques")] : autres)}, hors de la fiche{voir ? <>. <button type="button" class="lien" onClick={voir}>Voir les concurrents GEO</button></> : ""}</p>
  );
}

const PREMIERS = 10;

/** Les marques que les moteurs nomment d'eux-mêmes, avec les gestes pour les suivre, les réunir ou les écarter. Réservé à l'agence. */
function ConcurrentsGeo({ p, recharger }: { p: Pointage; recharger: () => Promise<void> }) {
  const annoncer = useAnnonce();
  const [tout, setTout] = useState(false);
  const base = `/api/clients/${p.client.id}`;
  const agir = useAction(async (geste: "suivre" | "ecarter" | "remettre", m: { id: string; nom: string }) => {
    if (geste === "suivre") await envoyer("POST", `${base}/marques`, { nom: m.nom, variantes: [], domaines: [], casse: false });
    else await envoyer("PATCH", `${base}/concurrents-geo/${m.id}`, { ecarte: geste === "ecarter" });
    annoncer(geste === "suivre" ? `${m.nom} rejoint les marques suivies. L'historique se relit dans les minutes qui viennent.`
      : geste === "ecarter" ? `${m.nom} ne compte plus dans les concurrents GEO.` : `${m.nom} compte à nouveau dans les concurrents GEO.`);
    await recharger();
  });
  /** Le nom rejoint les autres écritures d'une marque suivie, au lieu de passer pour un concurrent. */
  const reunir = useAction(async (nom: string, cible: { id: string; nom: string }) => {
    const { marques: fiche } = await envoyer<FicheClient>("GET", base);
    const { variantes, domaines, casse } = fiche.find((x) => x.id === cible.id)!;
    await envoyer("PATCH", `${base}/marques/${cible.id}`, { nom: cible.nom, variantes: [...variantes, nom], domaines, casse });
    annoncer(`${nom} compte pour ${cible.nom}. L'historique se relit dans les minutes qui viennent.`);
    await recharger();
  });
  const occupe = agir.enCours || reunir.enCours;
  const { n, marques, ecartes, enCours } = p.geo!;
  const nommees = marques.filter((m) => m.n > 0);
  const autres = nommees.filter((m) => !m.suivie).length;
  const oubliees = p.marques.filter((m) => !m.estClient && !nommees.some((x) => x.id === m.id)).map((m) => m.nom);
  const visibles = tout ? marques : marques.filter((m, i) => i < PREMIERS || m.estClient);
  return (
    <section class="bloc">
      <h2>Qui est nommé</h2>
      {enCours && <Avis>Les noms des dernières réponses sont en cours de tri. La liste se complète dans quelques minutes.</Avis>}
      <Depouillement marques={visibles} n={n}
        precision={(m) => m.proche && <span class="proche">Une autre écriture de {m.proche.nom} ? <button type="button" class="lien" aria-label={`Réunir ${m.nom} et ${m.proche.nom}`} disabled={occupe} onClick={() => void reunir.lancer(m.nom, m.proche!)}>Réunir</button></span>}
        gestes={(m) => m.suivie === false && (
          <>
            <button type="button" class="lien" aria-label={`Suivre ${m.nom}`} disabled={occupe} onClick={() => void agir.lancer("suivre", m)}>Suivre</button>
            <button type="button" class="lien" aria-label={`Écarter ${m.nom}`} disabled={occupe} onClick={() => void agir.lancer("ecarter", m)}>Écarter</button>
          </>
        )} />
      {(agir.erreur ?? reunir.erreur) && <Avis type="erreur">{agir.erreur ?? reunir.erreur}</Avis>}
      {visibles.length < marques.length && <button type="button" class="lien" onClick={() => setTout(true)}>Voir les {marques.length} marques</button>}
      <PartDeVoix marques={marques} />
      <p class="aide">{autres === 0 ? "Les moteurs ne nomment aucune marque hors de la fiche sur cette période" : `${compter(nommees.length, "marque nommée", "marques nommées")}, dont ${autres} hors de la fiche`}{n < p.total.n ? `, dans les ${nombre(n)} réponses les plus récentes` : ""}</p>
      {oubliees.length > 0 && <p class="aide">Suivies mais jamais nommées : {enumerer(oubliees)}</p>}
      {ecartes.length > 0 && (
        <details class="ecartes">
          <summary>{compter(ecartes.length, "nom écarté", "noms écartés")}</summary>
          <p class="aide">Réseaux sociaux, annuaires, labels et mots courants sont écartés d'office. Ils ne comptent dans aucun chiffre.</p>
          <ul>{ecartes.map((m) => (
            <li key={m.id}><span>{m.nom} <span class="discret">{compter(m.n, "réponse")}</span></span><button type="button" class="lien" aria-label={`Remettre ${m.nom}`} disabled={occupe} onClick={() => void agir.lancer("remettre", m)}>Remettre</button></li>
          ))}</ul>
        </details>
      )}
    </section>
  );
}

/** La place du client parmi les marques de sa fiche, et ce qui le sépare de ses deux voisins. */
function Place({ p }: { p: Pointage }) {
  const situation = situer(p.marques, p.total.n);
  if (!situation) return null;
  const { client, n, place, sur, exaequo, derriere, devant, suivant } = situation;
  const total = p.total.n;
  const doute = (net: boolean): string => (net ? "" : ", trop peu pour conclure");
  return (
    <section class="bloc carte">
      <h2>Place parmi les marques suivies</h2>
      <div class="place">
        <Jauge place={place} sur={sur} nom={client} />
        <div>
          <p>{client} est nommé dans {taux(n, total)} des réponses. {derriere === 0 ? "Aucun concurrent suivi ne l'est moins souvent" : `${compter(derriere, "concurrent suivi", "concurrents suivis")} sur ${sur - 1} ${derriere < 2 ? "l'est" : "le sont"} moins souvent`}{exaequo > 0 ? `, et ${exaequo < 2 ? "un autre l'est autant" : `${exaequo} autres le sont autant`}` : ""}.</p>
          {devant && <p>Juste devant, {devant.nom} : {taux(devant.n, total)}{doute(devant.net)}. {compter(devant.n - n + 1, "réponse")} de plus {devant.n - n + 1 < 2 ? "suffirait" : "suffiraient"} pour le dépasser.</p>}
          {suivant && <p>Juste derrière, {suivant.nom} : {taux(suivant.n, total)}{doute(suivant.net)}.</p>}
          <p class="discret note">Sur {compter(total, "réponse")}. La comparaison s'arrête aux concurrents de la fiche et ne situe pas la marque dans tout son secteur.</p>
        </div>
      </div>
    </section>
  );
}

/** Le client et les marques qui comptent, huit au plus : au-delà, un tableau à plusieurs colonnes ne se lit plus. */
const LIGNES = 8;
const retenir = (marques: Comptee[]): Comptee[] => {
  const nommees = marques.filter((m) => m.n > 0 || m.estClient);
  return nommees.filter((m, i) => i < LIGNES || m.estClient);
};
/** La valeur la plus haute d'une colonne se lit à sa graisse. */
const plusHaute = (valeurs: number[]): number => Math.max(...valeurs, 0);

function SelonLeMoteur({ p, comparees }: { p: Pointage; comparees: Comparees }) {
  const { marques, n } = lire(p, comparees);
  const moteurs = MOTEURS.filter((m) => p.parMoteur[m]);
  const retenues = retenir(marques);
  // Sur une période trop longue, le classement GEO s'arrête aux réponses récentes : leur part par moteur n'est plus connue.
  if (retenues.length < 2 || n < p.total.n) return null;
  const mentions = marques.reduce((t, m) => t + m.n, 0);
  const colonnes: Array<{ cle: string; nom: ComponentChildren; valeur: (x: Comptee) => number; sur: number; large?: true }> = [
    ...moteurs.map((m) => ({ cle: m, nom: <NomMoteur moteur={m} />, valeur: (x: Comptee) => x.moteurs[m], sur: p.parMoteur[m]!.n })),
    { cle: "premier", nom: "En premier", valeur: (x: Comptee) => x.premier, sur: n, large: true },
    { cle: "voix", nom: "Part de voix", valeur: (x: Comptee) => x.n, sur: mentions },
  ];
  return (
    <section class="bloc">
      <h2>Selon le moteur</h2>
      <table class="matrice" style={{ "--colonnes": colonnes.length }}>
        <thead><tr><th scope="col">Marque</th>{colonnes.map((c) => <th scope="col" class={`droite ${c.large ? "grand-ecran" : ""}`} key={c.cle}>{c.nom}</th>)}</tr></thead>
        <tbody>{retenues.map((m) => (
          <tr key={m.id} class={m.estClient ? "cliente" : undefined}>
            <th scope="row">{m.nom}</th>
            {colonnes.map((c) => {
              const k = c.valeur(m);
              return <td key={c.cle} class={`droite ${c.large ? "grand-ecran" : ""} ${k > 0 && k === plusHaute(retenues.map(c.valeur)) ? "haute" : k === 0 ? "nulle" : ""}`} title={`${nombre(k)} sur ${nombre(c.sur)}`}>{taux(k, c.sur)}</td>;
            })}
          </tr>
        ))}</tbody>
      </table>
      <p class="discret note"><span class="grand-ecran-ligne">En premier : part des réponses qui nomment cette marque avant les autres. </span>Part de voix : ses mentions sur celles de toutes les marques {comparees === "geo" ? "nommées" : "suivies"}.</p>
    </section>
  );
}

function SelonLaCategorie({ p, themes }: { p: Pointage; themes: string[] }) {
  const presents = themes.map((theme) => ({ theme, n: p.questions.filter((q) => (q.theme ?? "") === theme).flatMap((q) => Object.values(q.cases)).reduce((t, c) => t + c.n, 0) })).filter((t) => t.n > 0);
  const marques = [...p.marques.filter((m) => m.estClient), ...p.marques.filter((m) => !m.estClient && m.n > 0).slice(0, 4)];
  if (presents.length < 2 || marques.length < 2) return null;
  return (
    <section class="bloc">
      <h2>Selon la catégorie</h2>
      <div class="defile" tabIndex={0} role="region" aria-label="Présence de chaque marque selon la catégorie"><table class="matrice large">
        <thead><tr><th scope="col">Catégorie</th>{marques.map((m) => <th scope="col" class="droite" key={m.id}>{m.nom}</th>)}</tr></thead>
        <tbody>{presents.map(({ theme, n }) => {
          const valeurs = marques.map((m) => m.themes[theme] ?? 0);
          return (
            <tr key={theme}><th scope="row">{theme || "En cours de classement"}</th>{marques.map((m, i) => (
              <td key={m.id} class={`droite ${m.estClient ? "cliente" : ""} ${valeurs[i]! > 0 && valeurs[i] === plusHaute(valeurs) ? "haute" : valeurs[i] === 0 ? "nulle" : ""}`} title={`${valeurs[i]} sur ${n}`}>{taux(valeurs[i]!, m.n > 0 && Object.keys(m.themes).length === 0 ? 0 : n)}</td>
            ))}</tr>
          );
        })}</tbody>
      </table></div>
    </section>
  );
}

export function PageConcurrents({ id }: { id: string }) {
  const agence = useSession().moi.role !== "client";
  const site = useSite(id);
  const { filtres, changer, adresse } = useFiltres(id);
  const [choisies, setComparees] = useComparees(id);
  const comparees = agence ? choisies : "suivies";
  const ressource = useDonnees<Pointage>(`/api/clients/${id}/pointage?${adresse}`);
  useTitre(`Concurrents, ${site?.nom ?? ""}`);
  const suivies = (p: Pointage): ComponentChildren => <QuiEstNomme p={p}>{agence && <HorsFiche p={p} voir={() => setComparees("geo")} />}</QuiEstNomme>;
  return (
    <>
      <EnteteSite id={id} titre="Concurrents" />
      <VuesConcurrents id={id} ici="marques" />
      <BarreFiltres site={id} filtres={filtres} changer={changer} comparable>{agence && <ChoixMarques valeur={comparees} onChange={setComparees} />}</BarreFiltres>
      <Attendre ressource={ressource} lignes={8}>{(p) => p.total.n === 0 ? <div class="vide"><p>Aucune réponse sur la période</p></div> : (
        <>
          <Coupure depuis={p.depuis} />
          {comparees === "suivies" && <Place p={p} />}
          {comparees === "geo" && p.geo ? <ConcurrentsGeo p={p} recharger={ressource.recharger} /> : suivies(p)}
          <SelonLeMoteur p={p} comparees={comparees} />
          <FaceAFace p={p} periode={nommerPeriode(p, filtres.periode)} />
          <Evolution p={p} comparees={comparees} />
          <PartsDeVoix p={p} />
          <ParCategorie p={p} {...(filtres.theme === null && { filtrer: (theme: string) => { changer({ theme }); scrollTo({ top: 0 }); } })} />
          {comparees === "suivies" && <SelonLaCategorie p={p} themes={site?.themes ?? []} />}
        </>
      )}</Attendre>
    </>
  );
}
