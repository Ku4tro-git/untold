// L'anneau des parts de voix, la jauge des places, l'histogramme des catégories, les répartitions en blocs et les colonnes par jour.
// La courbe a son propre fichier. Toutes les couleurs viennent de style.css.

import { useState } from "preact/hooks";
import type { Couleur, LigneCategorie } from "../../commun/types.ts";
import { compter, jourCourt, nombre, taux } from "../format.ts";
import { teinte } from "./courbe.tsx";

/** Arrondi des coins d'un secteur : son contour, de la même couleur, le déborde d'autant. */
const COIN = 3;
const polaire = (centre: number, rayon: number, tours: number): string => `${(centre + rayon * Math.sin(2 * Math.PI * tours)).toFixed(2)} ${(centre - rayon * Math.cos(2 * Math.PI * tours)).toFixed(2)}`;
/** Un secteur d'anneau, en tours depuis midi. `vide`, en pixels, sépare deux voisins. Un secteur trop mince garde un filet visible. */
function secteur(centre: number, dedans: number, dehors: number, debut: number, fin: number, vide: number): string {
  const [petit, grand] = [dedans + COIN, dehors - COIN];
  const bords = (rayon: number): [number, number] => {
    const marge = Math.min((vide / 2 + COIN) / (2 * Math.PI * rayon), (fin - debut) / 2 - 0.0005);
    return [debut + marge, fin - marge];
  };
  const [[a, b], [c, d]] = [bords(grand), bords(petit)];
  return `M${polaire(centre, grand, a)}A${grand} ${grand} 0 ${b - a > 0.5 ? 1 : 0} 1 ${polaire(centre, grand, b)}L${polaire(centre, petit, d)}A${petit} ${petit} 0 ${d - c > 0.5 ? 1 : 0} 0 ${polaire(centre, petit, c)}Z`;
}
const [CENTRE, DEDANS, DEHORS] = [104, 70, 100];

type Part = { cle: string; nom: string; classe: string; n: number };

/** Le client d'abord, puis les concurrents du plus nommé au moins nommé. Ceux qui n'ont pas de teinte se réunissent en une part. Le milieu donne la part du client, ou celle qu'on vise. */
export function Camembert({ marques }: { marques: Array<{ id: string; nom: string; estClient: boolean; couleur: Couleur; n: number }> }) {
  const [visee, setVisee] = useState<string | null>(null);
  const total = marques.reduce((t, m) => t + m.n, 0);
  if (total === 0) return <p class="discret">Aucune marque de la fiche n'est nommée à ce relevé</p>;
  const teintees = marques.filter((m) => m.estClient || m.couleur !== null).sort((a, b) => Number(b.estClient) - Number(a.estClient) || b.n - a.n);
  const autres = marques.filter((m) => !m.estClient && m.couleur === null);
  const parts: Part[] = [
    ...teintees.map((m) => ({ cle: m.id, nom: m.nom, classe: teinte(m), n: m.n })),
    ...(autres.length > 0 ? [{ cle: "autres", nom: autres.length === 1 ? autres[0]!.nom : compter(autres.length, "autre marque suivie", "autres marques suivies"), classe: "", n: autres.reduce((t, m) => t + m.n, 0) }] : []),
  ];
  let pose = 0;
  const traces = parts.filter((p) => p.n > 0).map((p) => { const debut = pose; pose += p.n / total; return { ...p, debut, fin: pose }; });
  const lue = parts.find((p) => p.cle === visee) ?? parts[0]!;
  const viser = (cle: string) => ({ onPointerEnter: () => setVisee(cle), onPointerLeave: () => setVisee(null) });
  const nuance = (cle: string): string => (visee && visee !== cle ? " estompee" : "");
  return (
    <div class="camembert">
      <div class="anneau">
        <svg width={2 * CENTRE} height={2 * CENTRE} viewBox={`0 0 ${2 * CENTRE} ${2 * CENTRE}`} role="img" aria-label={`Parts de voix : ${traces.map((p) => `${p.nom} ${taux(p.n, total)}`).join(", ")}`}>
          {traces.map((p) => (traces.length === 1
            ? <circle key={p.cle} class={`part-voix entiere ${p.classe}`} cx={CENTRE} cy={CENTRE} r={(DEDANS + DEHORS) / 2} />
            : <path key={p.cle} class={`part-voix ${p.classe}${nuance(p.cle)}`} d={secteur(CENTRE, DEDANS, DEHORS, p.debut, p.fin, 3)} {...viser(p.cle)} />))}
        </svg>
        <p aria-hidden="true"><strong>{taux(lue.n, total)}</strong><span>{lue.nom}</span></p>
      </div>
      <div>
        <ul>{parts.map((p) => (
          <li key={p.cle} class={`${p.classe}${nuance(p.cle)}`} {...viser(p.cle)}><span class="pastille" aria-hidden="true" /><span>{p.nom}</span><strong>{taux(p.n, total)}</strong><span class="discret">{nombre(p.n)}</span></li>
        ))}</ul>
        <p class="discret">{compter(total, "mention")} en tout</p>
      </div>
    </div>
  );
}

/** Une répartition qui fait cent : des blocs côte à côte, chacun avec sa part. Un bloc trop étroit ne l'écrit pas, la liste qui l'accompagne la donne toujours. */
export function Blocs({ parts, libelle }: { parts: Array<{ cle: string; nom: string; n: number; classe: string }>; libelle: string }) {
  const total = parts.reduce((t, p) => t + p.n, 0);
  const pleins = parts.filter((p) => p.n > 0);
  if (total === 0) return null;
  return (
    <div class="blocs" role="img" aria-label={`${libelle} : ${pleins.map((p) => `${p.nom} ${taux(p.n, total)}`).join(", ")}`}>
      {pleins.map((p) => <span key={p.cle} class={p.classe} style={{ flexGrow: p.n }} title={`${p.nom} : ${taux(p.n, total)}`}>{p.n / total >= 0.12 && taux(p.n, total)}</span>)}
    </div>
  );
}

/** Une ligne d'un classement : la barre passe derrière le texte, à l'échelle de la plus longue. */
export const Fond = ({ n, plus }: { n: number; plus: number }) => <span class="fond" aria-hidden="true"><span style={{ width: `${plus > 0 ? (n / plus) * 100 : 0}%` }} /></span>;

/** Trois barres par catégorie. Celle des réponses sans source a sa propre base, écrite au survol : un moteur sans recherche web n'y entre pas. */
export function Histogramme({ lignes, client, concurrents, choisir }: { lignes: LigneCategorie[]; client: string; concurrents: boolean; choisir?: (theme: string) => void }) {
  const barres: Array<{ cle: "client" | "concurrents" | "sansSource"; nom: string }> = [
    { cle: "client", nom: `${client} est nommé` },
    ...(concurrents ? [{ cle: "concurrents" as const, nom: "Au moins un concurrent est nommé" }] : []),
    ...(lignes.some((l) => l.citables > 0) ? [{ cle: "sansSource" as const, nom: "Aucune source citée" }] : []),
  ];
  return (
    <figure class="histogramme">
      <ul class="cles">{barres.map((b) => <li key={b.cle}><span class={`pastille ${b.cle}`} aria-hidden="true" />{b.nom}</li>)}</ul>
      <ul class={lignes.length > 3 ? "groupes nombreux" : "groupes"}>{lignes.map((l) => {
        const nom = l.theme || "En cours de classement";
        return (
          <li key={l.theme}>
            <div class="barres">{barres.map((b) => {
              const base = b.cle === "sansSource" ? l.citables : l.n;
              return (
                <div key={b.cle} title={base > 0 ? `${nom}. ${b.nom} : ${compter(l[b.cle], "réponse")} sur ${nombre(base)}` : `${nom}. ${b.nom} : non mesuré`}>
                  <span class="valeur"><span class="invisible">{b.nom} : </span>{base > 0 ? taux(l[b.cle], base) : "n.\u00A0d."}</span>
                  <span class="rail">{base > 0 && <span class={`barre ${b.cle}`} style={{ "--part": `${(l[b.cle] / base) * 100}%` }} />}</span>
                </div>
              );
            })}</div>
            <p>{choisir ? <button type="button" class="lien" onClick={() => choisir(l.theme)}>{nom}</button> : <span>{nom}</span>}<span class="discret">{compter(l.n, "réponse")}</span></p>
          </li>
        );
      })}</ul>
    </figure>
  );
}

export type Barre = { du: string; au: string; n: number };
/** L'écart entre deux graduations : 1, 2 ou 5 fois une puissance de dix, pour quatre intervalles au plus. 13 donne 5, 86 donne 50. */
function pasRond(n: number): number {
  const rang = 10 ** Math.max(0, Math.floor(Math.log10(n)) - 1);
  return [1, 2, 5, 10, 20, 50].map((x) => x * rang).find((x) => n / x <= 4) ?? 100 * rang;
}

/**
 * Une seule grandeur au fil du temps, jour par jour ou semaine par semaine. Une seule couleur, neutre : le vert et le bleu disent
 * déjà autre chose. La barre visée s'écrit au-dessus, à la souris, au doigt et aux flèches du clavier.
 */
export function Chronologie({ barres, titre, unite, note }: { barres: Barre[]; titre: string; unite: [string, string]; note?: string }) {
  const [vise, setVise] = useState<number | null>(null);
  const sommet = Math.max(...barres.map((b) => b.n), 1);
  const total = barres.reduce((t, b) => t + b.n, 0);
  const pas = pasRond(sommet);
  const haut = Math.ceil(sommet / pas) * pas;
  const quand = (b: Barre): string => (b.du === b.au ? jourCourt(b.du) : `Du ${jourCourt(b.du)} au ${jourCourt(b.au)}`);
  const lue = vise === null ? null : barres[vise];
  return (
    <figure class="chronologie">
      <p class="lecture" aria-live="polite"><strong>{compter(lue ? lue.n : total, ...unite)}</strong> <span class="discret">{lue ? quand(lue) : `${barres[0]?.du === barres[0]?.au ? "Par jour" : "Par semaine"}, ${nombre(sommet)} au plus haut`}</span></p>
      <div class="cadran">
        {Array.from({ length: haut / pas + 1 }, (_, i) => haut - i * pas).map((g) => <span key={g} class="graduation" style={{ bottom: `${(g / haut) * 100}%` }} aria-hidden="true"><i>{nombre(g)}</i></span>)}
        <div class="barres-dates" role="img" tabIndex={0} aria-label={`${titre} : ${compter(total, ...unite)}. Flèches gauche et droite pour lire les valeurs.`}
        onPointerLeave={() => setVise(null)} onBlur={() => setVise(null)} onFocus={() => setVise((v) => v ?? barres.length - 1)}
        onKeyDown={(e) => {
          const sens = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
          if (!sens) return;
          e.preventDefault();
          setVise((v) => Math.max(0, Math.min(barres.length - 1, (v ?? barres.length - 1) + sens)));
        }}>
        {barres.map((b, i) => <span key={b.du} class={vise === i ? "visee" : undefined} onPointerEnter={() => setVise(i)} onPointerDown={() => setVise(i)}><i style={{ height: `${(b.n / haut) * 100}%` }} /></span>)}
        </div>
      </div>
      <p class="bornes discret"><span>{jourCourt(barres[0]!.du)}</span><span>{jourCourt(barres.at(-1)!.au)}</span></p>
      {note && <p class="discret note">{note}</p>}
      <details class="chiffres"><summary>Voir les chiffres</summary>
        <div class="defile" tabIndex={0} role="region" aria-label={titre}><table>
          <thead><tr><th>Période</th><th class="droite">{unite[1][0]!.toUpperCase() + unite[1].slice(1)}</th></tr></thead>
          <tbody>{[...barres].reverse().map((b) => <tr key={b.du}><td>{quand(b)}</td><td class="droite">{nombre(b.n)}</td></tr>)}</tbody>
        </table></div>
      </details>
    </figure>
  );
}

/** Demi-ouverture de la jauge, en tours de part et d'autre de midi. */
const OUVERTURE = 0.3;
const [MILIEU, JAUGE_DEDANS, JAUGE_DEHORS] = [120, 88, 108];

/** Une case par marque suivie, de la dernière à gauche à la première à droite. Celle du client est verte, et l'aiguille la montre. */
export function Jauge({ place, sur, nom }: { place: number; sur: number; nom: string }) {
  const pas = (2 * OUVERTURE) / sur;
  const ordinal = (n: number): string => (n === 1 ? "1re" : `${n}e`);
  const aiguille = -OUVERTURE + (sur - place + 0.5) * pas;
  const cote = 98 * Math.sin(2 * Math.PI * OUVERTURE);
  return (
    <svg class="jauge" width={2 * MILIEU} height={184} viewBox={`0 0 ${2 * MILIEU} 184`} role="img" aria-label={`${nom} : ${ordinal(place)} place sur ${sur} marques suivies`}>
      {Array.from({ length: sur }, (_, i) => {
        const debut = -OUVERTURE + i * pas;
        return <path key={i} class={sur - i === place ? "case ici" : "case"} d={secteur(MILIEU, JAUGE_DEDANS, JAUGE_DEHORS, debut, debut + pas, 4)} />;
      })}
      <path class="aiguille" d={`M${polaire(MILIEU, JAUGE_DEDANS - 6, aiguille)}L${polaire(MILIEU, JAUGE_DEHORS + 4, aiguille)}`} />
      <text class="grand" x={MILIEU} y={122}>{ordinal(place)}</text>
      <text x={MILIEU} y={146}>sur {sur}</text>
      {sur > 1 && <><text class="borne" x={MILIEU - cote} y={176}>{ordinal(sur)}</text><text class="borne" x={MILIEU + cote} y={176}>1re</text></>}
    </svg>
  );
}
