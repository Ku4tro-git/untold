// Le camembert des parts de voix et l'histogramme des catégories. La courbe a son propre fichier.

import type { Couleur, LigneCategorie } from "../../commun/types.ts";
import { compter, nombre, taux } from "../format.ts";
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

/** Trois barres par catégorie. Le contour en tirets dit une place libre, comme sur le terrain. */
export function Histogramme({ lignes, client, concurrents, choisir }: { lignes: LigneCategorie[]; client: string; concurrents: boolean; choisir?: (theme: string) => void }) {
  const barres: Array<{ cle: "client" | "concurrents" | "aucune"; nom: string }> = [
    { cle: "client", nom: `${client} est nommé` },
    ...(concurrents ? [{ cle: "concurrents" as const, nom: "Au moins un concurrent est nommé" }] : []),
    { cle: "aucune", nom: concurrents ? "Ni l'un ni l'autre" : "La marque n'est pas nommée" },
  ];
  return (
    <figure class="histogramme">
      <ul class="cles">{barres.map((b) => <li key={b.cle}><span class={`pastille ${b.cle}`} aria-hidden="true" />{b.nom}</li>)}</ul>
      <div class="defile" tabIndex={0} role="region" aria-label="Présence par catégorie de questions">
        <ul class="groupes" style={{ "--groupes": lignes.length }}>{lignes.map((l) => {
          const nom = l.theme || "En cours de classement";
          return (
            <li key={l.theme}>
              <div class="barres">{barres.map((b) => (
                <div key={b.cle} title={`${nom}. ${b.nom} : ${compter(l[b.cle], "réponse")} sur ${nombre(l.n)}`}>
                  <span class="valeur"><span class="invisible">{b.nom} : </span>{taux(l[b.cle], l.n)}</span>
                  <span class={`barre ${b.cle}`} style={{ height: `${(l[b.cle] / l.n) * 160}px` }} />
                </div>
              ))}</div>
              {choisir ? <button type="button" class="lien" onClick={() => choisir(l.theme)}>{nom}</button> : <span>{nom}</span>}
              <span class="discret">{compter(l.n, "réponse")}</span>
            </li>
          );
        })}</ul>
      </div>
    </figure>
  );
}
