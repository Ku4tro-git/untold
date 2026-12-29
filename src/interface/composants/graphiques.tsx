// Le camembert des parts de voix, la jauge des places et l'histogramme des catégories. La courbe a son propre fichier.

import { useState } from "preact/hooks";
import type { Couleur, LigneCategorie } from "../../commun/types.ts";
import { compter, jourCourt, nombre, taux } from "../format.ts";
import { teinte } from "./courbe.tsx";

const [RAYON, CENTRE] = [92, 96];
/** Bord d'une part, en tours depuis midi. */
const bord = (tours: number): string => `${CENTRE + RAYON * Math.sin(2 * Math.PI * tours)} ${CENTRE - RAYON * Math.cos(2 * Math.PI * tours)}`;

type Part = { cle: string; nom: string; classe: string; n: number };

/** Le client d'abord, puis les concurrents du plus nommé au moins nommé. Ceux qui n'ont pas de teinte se réunissent en une part. */
export function Camembert({ marques }: { marques: Array<{ id: string; nom: string; estClient: boolean; couleur: Couleur; n: number }> }) {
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
  return (
    <div class="camembert">
      <svg width={2 * CENTRE} height={2 * CENTRE} viewBox={`0 0 ${2 * CENTRE} ${2 * CENTRE}`} role="img" aria-label={`Parts de voix : ${traces.map((p) => `${p.nom} ${taux(p.n, total)}`).join(", ")}`}>
        {traces.map((p) => (traces.length === 1
          ? <circle key={p.cle} class={`part-voix ${p.classe}`} cx={CENTRE} cy={CENTRE} r={RAYON} />
          : <path key={p.cle} class={`part-voix ${p.classe}`} d={`M${CENTRE} ${CENTRE}L${bord(p.debut)}A${RAYON} ${RAYON} 0 ${p.fin - p.debut > 0.5 ? 1 : 0} 1 ${bord(p.fin)}Z`}><title>{p.nom} : {taux(p.n, total)}, {compter(p.n, "mention")} sur {nombre(total)}</title></path>))}
      </svg>
      <ul>{parts.map((p) => (
        <li key={p.cle} class={p.classe}><span class="pastille" aria-hidden="true" /><span>{p.nom}</span><strong>{taux(p.n, total)}</strong></li>
      ))}</ul>
      <p class="discret">{compter(total, "mention")} en tout</p>
    </div>
  );
}

/** Trois barres par catégorie. Celle des réponses sans source a sa propre base, écrite dans la bulle : un moteur sans recherche web n'y entre pas. */
export function Histogramme({ lignes, client, concurrents, choisir }: { lignes: LigneCategorie[]; client: string; concurrents: boolean; choisir?: (theme: string) => void }) {
  const barres: Array<{ cle: "client" | "concurrents" | "sansSource"; nom: string }> = [
    { cle: "client", nom: `${client} est nommé` },
    ...(concurrents ? [{ cle: "concurrents" as const, nom: "Au moins un concurrent est nommé" }] : []),
    ...(lignes.some((l) => l.citables > 0) ? [{ cle: "sansSource" as const, nom: "Aucune source citée" }] : []),
  ];
  return (
    <figure class="histogramme">
      <ul class="cles">{barres.map((b) => <li key={b.cle}><span class={`pastille ${b.cle}`} aria-hidden="true" />{b.nom}</li>)}</ul>
      <div class="defile" tabIndex={0} role="region" aria-label="Présence par catégorie de questions">
        <ul class="groupes" style={{ "--groupes": lignes.length }}>{lignes.map((l) => {
          const nom = l.theme || "En cours de classement";
          return (
            <li key={l.theme}>
              <div class="barres">{barres.map((b) => {
                const base = b.cle === "sansSource" ? l.citables : l.n;
                return (
                  <div key={b.cle} title={base > 0 ? `${nom}. ${b.nom} : ${compter(l[b.cle], "réponse")} sur ${nombre(base)}` : `${nom}. ${b.nom} : non mesuré`}>
                    <span class="valeur"><span class="invisible">{b.nom} : </span>{base > 0 ? taux(l[b.cle], base) : <span class="invisible">non mesuré</span>}</span>
                    {base > 0 && <span class={`barre ${b.cle}`} style={{ height: `${(l[b.cle] / base) * 160}px` }} />}
                  </div>
                );
              })}</div>
              {choisir ? <button type="button" class="lien" onClick={() => choisir(l.theme)}>{nom}</button> : <span>{nom}</span>}
              <span class="discret">{compter(l.n, "réponse")}</span>
            </li>
          );
        })}</ul>
      </div>
    </figure>
  );
}

export type Barre = { du: string; au: string; n: number };
/**
 * Une seule grandeur au fil du temps, jour par jour ou semaine par semaine. Une seule couleur, neutre : le vert et le bleu disent
 * déjà autre chose. La barre visée s'écrit au-dessus, à la souris, au doigt et aux flèches du clavier.
 */
export function Chronologie({ barres, titre, unite, note }: { barres: Barre[]; titre: string; unite: [string, string]; note?: string }) {
  const [vise, setVise] = useState<number | null>(null);
  const sommet = Math.max(...barres.map((b) => b.n), 1);
  const total = barres.reduce((t, b) => t + b.n, 0);
  const quand = (b: Barre): string => (b.du === b.au ? jourCourt(b.du) : `Du ${jourCourt(b.du)} au ${jourCourt(b.au)}`);
  const lue = vise === null ? null : barres[vise];
  return (
    <figure class="chronologie">
      <p class="lecture" aria-live="polite">{lue ? <><strong>{compter(lue.n, ...unite)}</strong> <span class="discret">{quand(lue)}</span></> : <span class="discret">{barres[0]?.du === barres[0]?.au ? "Par jour" : "Par semaine"}, {nombre(sommet)} au plus haut</span>}</p>
      <div class="barres-dates" role="img" tabIndex={0} aria-label={`${titre} : ${compter(total, ...unite)}. Flèches gauche et droite pour lire les valeurs.`}
        onPointerLeave={() => setVise(null)} onBlur={() => setVise(null)} onFocus={() => setVise((v) => v ?? barres.length - 1)}
        onKeyDown={(e) => {
          const sens = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
          if (!sens) return;
          e.preventDefault();
          setVise((v) => Math.max(0, Math.min(barres.length - 1, (v ?? barres.length - 1) + sens)));
        }}>
        {barres.map((b, i) => <span key={b.du} class={vise === i ? "visee" : undefined} onPointerEnter={() => setVise(i)} onPointerDown={() => setVise(i)}><i style={{ height: `${(b.n / sommet) * 100}%` }} /></span>)}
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

/** Demi-ouverture de la jauge, en degrés de part et d'autre de midi. */
const OUVERTURE = 115;
const [ARC, MILIEU] = [88, 100];
const surArc = (degres: number): string => `${(MILIEU + ARC * Math.sin((degres * Math.PI) / 180)).toFixed(2)} ${(MILIEU - ARC * Math.cos((degres * Math.PI) / 180)).toFixed(2)}`;

/** Une case par marque suivie, de la dernière à gauche à la première à droite. Celle du client est verte. */
export function Jauge({ place, sur, nom }: { place: number; sur: number; nom: string }) {
  const pas = (2 * OUVERTURE) / sur;
  const vide = Math.min(3, pas / 4);
  const ordinal = place === 1 ? "1re" : `${place}e`;
  return (
    <svg class="jauge" width={2 * MILIEU} height={150} viewBox={`0 0 ${2 * MILIEU} 150`} role="img" aria-label={`${nom} : ${ordinal} place sur ${sur} marques suivies`}>
      {Array.from({ length: sur }, (_, i) => {
        const debut = -OUVERTURE + i * pas;
        return <path key={i} class={sur - i === place ? "ici" : undefined} d={`M${surArc(debut + vide / 2)}A${ARC} ${ARC} 0 ${pas - vide > 180 ? 1 : 0} 1 ${surArc(debut + pas - vide / 2)}`} />;
      })}
      <text class="grand" x={MILIEU} y={104}>{ordinal}</text>
      <text x={MILIEU} y={128}>sur {sur}</text>
    </svg>
  );
}
