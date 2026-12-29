// Les sites et les pages sur lesquels les moteurs s'appuient, du plus cité au moins cité.

import { useMemo, useState } from "preact/hooks";
import { sansAccent } from "../../commun/mots.ts";
import { comparer } from "../../commun/statistiques.ts";
import { GENRES, genreDe, NOMS_GENRES, type Genre } from "../../commun/typologie.ts";
import type { LignePage, LigneSource, PageSource, VueSources } from "../../commun/types.ts";
import { useDonnees } from "../api.ts";
import { Attendre, Selection, useTitre } from "../composants/base.tsx";
import { EnteteSite } from "../composants/cadre.tsx";
import { NomMoteur } from "../composants/moteur.tsx";
import { LienExterne } from "../composants/texte.tsx";
import { BarreFiltres, Coupure, useFiltres, useRetenu, useSite } from "../filtres.tsx";
import { compter, nombre, taux } from "../format.ts";
import { Lien } from "../routeur.tsx";
import { reference } from "../textes.ts";

type Genree<T> = T & { genre: Genre };
type Affichage = "tous" | "nouveaux" | "hausse" | "baisse" | "lus";

export function Pages({ id, domaine, filtres }: { id: string; domaine: string; filtres: string }) {
  const pages = useDonnees<PageSource[]>(`/api/clients/${id}/pages?${filtres}&domaine=${encodeURIComponent(domaine)}`);
  return (
    <Attendre ressource={pages} lignes={2}>{(liste) => (
      <ul class="pages">{liste.map((p) => <li key={p.url}><LienExterne url={p.url}>{p.titre || p.url}</LienExterne> <span class="discret">{[p.n > 0 ? `citée dans ${compter(p.n, "réponse")}` : "", p.lues > 0 ? `lue sans être citée dans ${nombre(p.lues)}` : ""].filter(Boolean).join(", ")}</span></li>)}</ul>
    )}</Attendre>
  );
}

/** Ce que les moteurs citent, et ce que le site leur laisse lire. */
export const VuesSources = ({ id, ici }: { id: string; ici: "citations" | "robots" }) => (
  <nav class="choix vues" aria-label="Sources">
    <Lien vers={`/clients/${id}/sources`} aria-current={ici === "citations" ? "page" : undefined}>Citations</Lien>
    <Lien vers={`/clients/${id}/robots`} aria-current={ici === "robots" ? "page" : undefined}>Accès des IA</Lien>
  </nav>
);

/** Qui possède les sources citées. Une ligne par genre de site, qui sert aussi de filtre. */
function Origine({ sources, citations, genre, choisir }: { sources: Array<Genree<LigneSource>>; citations: number; genre: Genre | "tous"; choisir: (g: Genre | "tous") => void }) {
  const parts = GENRES.map((g) => ({ g, n: sources.filter((s) => s.genre === g).reduce((t, s) => t + s.citations, 0), sites: sources.filter((s) => s.genre === g && s.citee > 0).length }))
    .filter((p) => p.n > 0 || p.g === "client").sort((a, b) => b.n - a.n);
  const plus = Math.max(...parts.map((p) => p.n), 1);
  return (
    <section class="bloc">
      <h2>D'où viennent les citations</h2>
      <ul class="parts">{parts.map(({ g, n, sites }) => (
        <li key={g} class={g === "client" ? "du-client" : undefined}>
          <button type="button" class="lien" aria-pressed={genre === g} onClick={() => choisir(genre === g ? "tous" : g)}>{NOMS_GENRES[g]}</button>
          <span class="piste"><span class="faite" style={{ width: `${(n / plus) * 100}%` }} /></span>
          <strong>{taux(n, citations)}</strong>
          <span class="discret">{n === 0 ? "aucune citation" : `${compter(n, "citation")}, ${compter(sites, "site")}`}</span>
        </li>
      ))}</ul>
    </section>
  );
}

/**
 * Part des réponses qui citent ce site, contre la période d'avant. Des nombres de réponses ne se comparent pas : une
 * question posée plus souvent ferait monter tous les sites. Nul quand la période d'avant ne dit rien de lui.
 */
const ecartDe = (s: LigneSource, v: VueSources): { points: number; net: boolean } | null =>
  (s.avant === null ? null : comparer(s.citee, v.citables, s.avant, v.citablesAvant));

const Evolution = ({ s, v }: { s: LigneSource; v: VueSources }) => {
  const ecart = ecartDe(s, v);
  if (!ecart) return <span class="discret">n. d.</span>;
  if (s.avant === 0 && s.citee > 0) return <span class="variation hausse">Nouveau</span>;
  if (ecart.points === 0) return <span class="discret">Stable</span>;
  return <><span class={ecart.net ? `variation ${ecart.points > 0 ? "hausse" : "baisse"}` : "discret"}>{ecart.points > 0 ? "+" : "\u2212"}{Math.abs(ecart.points)}</span><span class="discret sous">{Math.abs(ecart.points) < 2 ? "point" : "points"}</span></>;
};

const MONTREES = 40;

function TableSites({ sources, v, id, adresse, contre }: { sources: Array<Genree<LigneSource>>; v: VueSources; id: string; adresse: string; contre: string }) {
  const [ouvert, setOuvert] = useState<string | null>(null);
  const [tout, setTout] = useState(false);
  const visibles = tout ? sources : sources.slice(0, MONTREES);
  return (
    <>
      <table class="liste sources-liste" style={{ "--colonnes": 4 }}>
        <thead><tr>
          <th scope="col">Site</th><th scope="col" class="droite">Cité dans</th><th scope="col" class="droite">Évolution</th><th scope="col" class="droite grand-ecran">Citations</th><th scope="col" class="droite">Questions</th>
          {v.moteurs.map((m) => <th scope="col" class="droite grand-ecran" key={m}><NomMoteur moteur={m} /></th>)}<th scope="col" class="droite">Lu, pas cité</th>
        </tr></thead>
        <tbody>{visibles.map((s) => (
          <tr key={s.domaine} class={s.marque?.estClient ? "cliente" : undefined}>
            <td class="principal">
              <button type="button" aria-expanded={ouvert === s.domaine} onClick={() => setOuvert(ouvert === s.domaine ? null : s.domaine)}>{s.domaine}</button>
              <span class="discret genre">{s.marque && !s.marque.estClient ? `${s.marque.nom}, concurrent` : NOMS_GENRES[s.genre]}</span>
              {ouvert === s.domaine && <Pages id={id} domaine={s.domaine} filtres={adresse} />}
            </td>
            <td class="droite"><strong>{taux(s.citee, v.citables)}</strong><span class="discret sous">{compter(s.citee, "réponse")}</span></td>
            <td class="droite"><Evolution s={s} v={v} /></td>
            <td class="droite grand-ecran">{nombre(s.citations)}</td>
            <td class="droite">{s.questions || <span class="discret">0</span>}</td>
            {v.moteurs.map((m) => <td class="droite grand-ecran" key={m}>{s.moteurs[m] || <span class="discret">0</span>}</td>)}
            <td class="droite">{s.consultee - s.citee || <span class="discret">0</span>}</td>
          </tr>
        ))}</tbody>
      </table>
      {visibles.length < sources.length && <button type="button" class="lien" onClick={() => setTout(true)}>Voir les {nombre(sources.length)} sites</button>}
      <p class="discret note">Cité dans : part des {compter(v.citables, "réponse")} données avec une recherche web. Évolution : en points, {contre}, en gris quand l'écart peut tenir au hasard. Citations : une par page citée dans une réponse. Lu, pas cité : réponses où le moteur a ouvert le site sans y renvoyer.</p>
    </>
  );
}

function TablePages({ pages, v }: { pages: Array<Genree<LignePage>>; v: VueSources }) {
  return (
    <>
      <table class="liste sources-liste" style={{ "--colonnes": 3 }}>
        <thead><tr><th scope="col">Page</th><th scope="col" class="droite">Citée dans</th><th scope="col" class="droite">Questions</th>{v.moteurs.map((m) => <th scope="col" class="droite grand-ecran" key={m}><NomMoteur moteur={m} /></th>)}<th scope="col" class="droite">Lue, pas citée</th></tr></thead>
        <tbody>{pages.map((p) => (
          <tr key={p.url} class={p.marque?.estClient ? "cliente" : undefined}>
            <td class="principal"><LienExterne url={p.url}>{p.titre || p.url}</LienExterne><span class="discret genre">{p.domaine}, {p.marque && !p.marque.estClient ? `${p.marque.nom}, concurrent` : NOMS_GENRES[p.genre].toLowerCase()}</span></td>
            <td class="droite"><strong>{taux(p.citee, v.citables)}</strong><span class="discret sous">{compter(p.citee, "réponse")}</span></td>
            <td class="droite">{p.questions || <span class="discret">0</span>}</td>
            {v.moteurs.map((m) => <td class="droite grand-ecran" key={m}>{p.moteurs[m] || <span class="discret">0</span>}</td>)}
            <td class="droite">{p.consultee - p.citee || <span class="discret">0</span>}</td>
          </tr>
        ))}</tbody>
      </table>
      {v.pages.length >= 100 && <p class="discret note">Les cent pages les plus citées</p>}
    </>
  );
}

export function PageSources({ id }: { id: string }) {
  const site = useSite(id);
  const { filtres, changer, adresse } = useFiltres(id);
  const [vue, setVue] = useRetenu<"sites" | "pages">(`vue-sources:${id}`, "sites");
  const [genre, setGenre] = useState<Genre | "tous">("tous");
  const [affichage, setAffichage] = useState<Affichage>("tous");
  const [cherche, setCherche] = useState("");
  const ressource = useDonnees<VueSources>(`/api/clients/${id}/sources?${adresse}`, true);
  useTitre(`Sources, ${site?.nom ?? ""}`);
  const choix = (valeur: typeof vue, libelle: string) => <button type="button" aria-pressed={vue === valeur} onClick={() => setVue(valeur)}>{libelle}</button>;
  const { sources, pages } = useMemo(() => ({
    sources: (ressource.donnees?.sources ?? []).map((s) => ({ ...s, genre: genreDe(s.domaine, s.marque) })),
    pages: (ressource.donnees?.pages ?? []).map((p) => ({ ...p, genre: genreDe(p.domaine, p.marque) })),
  }), [ressource.donnees]);
  const mot = sansAccent(cherche.trim());
  const points = (s: LigneSource): number => ecartDe(s, ressource.donnees!)?.points ?? 0;
  const garder: Record<Affichage, (s: LigneSource) => boolean> = {
    tous: () => true, nouveaux: (s) => s.avant === 0 && s.citee > 0, hausse: (s) => s.avant !== 0 && points(s) > 0, baisse: (s) => points(s) < 0, lus: (s) => s.citee === 0,
  };
  const visibles = sources.filter((s) => (genre === "tous" || s.genre === genre) && garder[affichage](s) && (!mot || sansAccent(s.domaine).includes(mot)));
  const pagesVisibles = pages.filter((p) => (genre === "tous" || p.genre === genre) && (!mot || sansAccent(`${p.titre} ${p.url}`).includes(mot)));
  const presents = GENRES.filter((g) => sources.some((s) => s.genre === g));
  return (
    <>
      <EnteteSite id={id} titre="Sources" />
      <VuesSources id={id} ici="citations" />
      <BarreFiltres site={id} filtres={filtres} changer={changer} comparable>
        <Selection discret libelle="Genre de site" valeur={genre} onChange={setGenre} options={[["tous", "Tous les genres de sites"], ...presents.map((g): [Genre, string] => [g, NOMS_GENRES[g]])]} />
        <input class="cherche" type="search" placeholder="Rechercher" aria-label="Rechercher un site ou une page" value={cherche} onInput={(e) => setCherche(e.currentTarget.value)} />
      </BarreFiltres>
      <Attendre ressource={ressource} lignes={8}>{(v) => v.n === 0 ? <div class="vide"><p>Aucune réponse sur la période</p></div>
        : v.sources.length === 0 ? <div class="vide"><p>{v.effacees > 0 ? "Les sources de ces réponses ont été effacées à la fin de leur durée de conservation" : "Aucune source : les moteurs ont répondu sans chercher sur le web"}</p></div> : (
          <>
            <Coupure depuis={v.depuis} />
            {v.effacees > 0 && <p class="discret coupure">{compter(v.effacees, "réponse plus ancienne a perdu ses sources", "réponses plus anciennes ont perdu leurs sources")} à la fin de leur durée de conservation, et ne {v.effacees < 2 ? "compte" : "comptent"} pas ici</p>}
            <Origine sources={sources} citations={v.citations} genre={genre} choisir={setGenre} />
            <section class="bloc">
              <header class="sous-entete"><h2>Classement</h2><div class="choix" role="group" aria-label="Présentation">{choix("sites", "Sites")}{choix("pages", "Pages")}</div>
                {vue === "sites" && <Selection discret libelle="Sites affichés" valeur={affichage} onChange={setAffichage} options={[["tous", "Tous les sites"], ["nouveaux", "Nouveaux"], ["hausse", "En hausse"], ["baisse", "En baisse"], ["lus", "Lus sans être cités"]]} />}</header>
              {(vue === "sites" ? visibles : pagesVisibles).length === 0 ? <p class="discret">Rien dans ce cas</p>
                : vue === "sites" ? <TableSites sources={visibles} v={v} id={id} adresse={adresse} contre={reference(filtres.periode, null, filtres.comparer !== null).rapport} /> : <TablePages pages={pagesVisibles} v={v} />}
              {vue === "sites" && affichage === "tous" && genre === "tous" && !mot && v.perdus.length > 0 && (
                <p class="aide perdus">Cités avant, absents cette fois : {v.perdus.slice(0, 8).map((p) => `${p.domaine} (${p.avant})`).join(", ")}{v.perdus.length > 8 ? `, et ${v.perdus.length - 8} de plus` : ""}</p>
              )}
            </section>
          </>
        )}</Attendre>
    </>
  );
}
