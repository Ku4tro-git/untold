import { useEffect, useId, useRef, useState } from "preact/hooks";
import { remplir, tracer, type Point } from "../../commun/lissage.ts";
import { marge } from "../../commun/statistiques.ts";
import type { Couleur, Pointage } from "../../commun/types.ts";
import { compter, dateCourte, dateLongue, taux } from "../format.ts";

export type MarqueTracee = { id: string; nom: string; estClient: boolean; couleur: Couleur; n: number };
type Serie = { id: string; nom: string; estClient: boolean; couleur: Couleur; valeurs: number[] };

/** À côté du client, autant de marques que de couleurs. */
const AUTRES = 5;
/** Largeur de la bulle : la plus longue étiquette y tient. */
const BULLE = 248;
/** Une marque sans couleur, hors de la fiche ou à partir du sixième concurrent, se trace en gris interrompu. */
const TIRETS = ["7 5", "1 5", "12 5", "7 5 1 5", "3 5"];

/** Classe qui donne sa couleur à une marque. Les cinq teintes ne servent qu'aux courbes et au camembert. */
export const teinte = (m: { estClient: boolean; couleur: Couleur }): string => (m.estClient ? "cliente" : m.couleur ? `teinte-${m.couleur}` : "");

/** Une action terminée, posée sur la courbe à sa date. */
export type Repere = { le: number; titre: string };
/** Sous cet écart, en pixels, deux repères partagent un trait : leurs numéros se toucheraient. */
const ECART_REPERES = 28;
const REPERES_MONTRES = 6;

/** "indice" : sur 100 réponses, celles qui nomment la marque. "voix" : sur 100 mentions, celles de la marque. */
export type MesureTracee = "indice" | "voix";
const MESURES: Record<MesureTracee, { titre: string; base: [string, string]; colonne: string }> = {
  indice: { titre: "Indice de visibilité de chaque marque, de 0 à 100, relevé par relevé.", base: ["réponse", "réponses"], colonne: "Réponses" },
  voix: { titre: "Part de voix de chaque marque, relevé par relevé.", base: ["mention", "mentions"], colonne: "Mentions" },
};

/**
 * Le client et les cinq premières autres marques, sur une seule échelle. L'indice de visibilité porte la marge du client. Les lignes sont lissées entre deux
 * relevés et passent par chaque valeur mesurée : la bulle et le tableau donnent toujours les chiffres d'origine.
 */
export function Courbe({ evolution: tous, marques, note, mesure = "indice", reperes = [] }: Pick<Pointage, "evolution"> & { marques: MarqueTracee[]; note: string; mesure?: MesureTracee; reperes?: Repere[] }) {
  // Sans aucune mention, une part de voix n'existe pas : la courbe saute ce relevé au lieu d'y tomber à zéro.
  const evolution = mesure === "indice" ? tous
    : tous.flatMap((e) => { const n = marques.reduce((t, m) => t + (e.marques[m.id] ?? 0), 0); return n > 0 ? [{ ...e, n }] : []; });
  const ecrire = (k: number, n: number): string => (mesure === "voix" ? taux(k, n) : taux(k, n).replace("\u00A0%", ""));
  const cadre = useRef<HTMLDivElement>(null);
  const [largeur, setLargeur] = useState(0);
  const [vise, setVise] = useState<number | null>(null);
  const [tousReperes, setTousReperes] = useState(false);
  const id = useId();
  useEffect(() => {
    const observateur = new ResizeObserver(([entree]) => setLargeur(Math.floor(entree!.contentRect.width)));
    observateur.observe(cadre.current!);
    return () => observateur.disconnect();
  }, []);

  const cliente = marques.find((m) => m.estClient);
  const suivies = [...(cliente ? [cliente] : []), ...marques.filter((m) => !m.estClient && m.n > 0).slice(0, AUTRES)];
  const series: Serie[] = suivies.map(({ id: marque, nom, estClient, couleur }) => ({ id: marque, nom, estClient, couleur, valeurs: evolution.map((e) => (e.marques[marque] ?? 0) / e.n) }));
  const marges = cliente && mesure === "indice" ? evolution.map((e) => marge(e.marques[cliente.id] ?? 0, e.n)) : [];

  const large = largeur >= 560;
  // Au-delà de quatre lignes, un peu plus de hauteur les écarte.
  const hauteur = (large ? 304 : 240) + (series.length > 4 ? 56 : 0);
  const abreger = (nom: string): string => (nom.length > 24 ? `${nom.slice(0, 23)}…` : nom);
  // Seules les actions entre deux relevés tracés ont une place. Les autres attendent leur mesure, ou la précèdent.
  const poses = evolution.length < 2 ? [] : reperes.filter((r) => r.le >= evolution[0]!.date && r.le <= evolution.at(-1)!.date).sort((a, b) => a.le - b.le);
  const bord = { haut: poses.length > 0 ? 28 : 12, bas: 32, gauche: 48, droite: large ? Math.max(...series.map((s) => abreger(s.nom).length)) * 8 + 24 : 12 };
  const sommet = [0.2, 0.5, 0.75, 1].find((p) => p >= Math.max(...series.flatMap((s) => s.valeurs), ...marges.map(([, h]) => h)) - 0.02) ?? 1;
  const x = (i: number): number => bord.gauche + (evolution.length < 2 ? 0 : (i / (evolution.length - 1)) * (largeur - bord.gauche - bord.droite));
  const y = (v: number): number => bord.haut + (1 - Math.min(v, sommet) / sommet) * (hauteur - bord.haut - bord.bas);
  const situer = (valeurs: number[]): Point[] => valeurs.map((v, i) => [x(i), y(v)]);
  // Les relevés sont espacés également, quel que soit leur écart en jours : une date se place entre les deux qui l'encadrent.
  const dater = (le: number): number => {
    const apres = Math.max(1, evolution.findIndex((e) => e.date >= le));
    const [a, b] = [evolution[apres - 1]!.date, evolution[apres]!.date];
    return x(apres - 1 + (b > a ? (le - a) / (b - a) : 0));
  };
  const groupes: Array<{ x: number; debut: number; fin: number }> = [];
  for (const [i, r] of poses.entries()) {
    const ici = dater(r.le);
    const dernier = groupes.at(-1);
    if (dernier && ici - dernier.x < ECART_REPERES) dernier.fin = i;
    else groupes.push({ x: ici, debut: i, fin: i });
  }
  const pas = sommet === 0.2 ? 0.1 : 0.25;
  const graduations = Array.from({ length: Math.round(sommet / pas) + 1 }, (_, i) => i * pas);
  const dates = evolution.length <= (large ? 7 : 4) ? evolution.map((_, i) => i) : [0, Math.floor((evolution.length - 1) / 2), evolution.length - 1];

  // Étiquettes de fin de ligne, écartées de 20 px au moins et reliées à leur ligne si elles bougent.
  const etiquettes = series.map((s) => ({ s, vrai: y(s.valeurs.at(-1) ?? 0), pose: y(s.valeurs.at(-1) ?? 0) })).sort((a, b) => a.vrai - b.vrai);
  for (let i = 1; i < etiquettes.length; i++) etiquettes[i]!.pose = Math.max(etiquettes[i]!.pose, etiquettes[i - 1]!.pose + 20);
  const trop = Math.max(0, (etiquettes.at(-1)?.pose ?? 0) - (hauteur - bord.bas));
  for (let i = etiquettes.length - 1, limite = Infinity; i >= 0; i--) {
    etiquettes[i]!.pose = Math.min(etiquettes[i]!.pose - (i === etiquettes.length - 1 ? trop : 0), limite);
    limite = etiquettes[i]!.pose - 20;
  }

  const viser = (clientX: number): void => {
    const gauche = cadre.current!.getBoundingClientRect().left;
    const part = (clientX - gauche - bord.gauche) / (largeur - bord.gauche - bord.droite);
    setVise(Math.max(0, Math.min(evolution.length - 1, Math.round(part * (evolution.length - 1)))));
  };
  // La bulle se pose à côté du viseur, du côté où il reste de la place, pour laisser voir les points.
  const placer = (ici: number): number => Math.max(0, Math.min(largeur - BULLE, ici < largeur / 2 ? ici + 12 : ici - BULLE - 12));
  const grises = series.filter((s) => !teinte(s));
  const ligne = (s: Serie) => ({ class: `ligne ${teinte(s)}`, "stroke-dasharray": TIRETS[grises.indexOf(s)] });

  return (
    <div class="courbe" ref={cadre}>
      {largeur > 0 && !large && (
        <ul class="cles">{series.map((s) => (
          <li key={s.id}><svg width="20" height="8" aria-hidden="true"><path {...ligne(s)} d="M2 4h16" /></svg>{s.nom}</li>
        ))}</ul>
      )}
      {largeur > 0 && (
        <svg width={largeur} height={hauteur} viewBox={`0 0 ${largeur} ${hauteur}`} role="img" aria-labelledby={id} tabIndex={0}
          onPointerMove={(e) => viser(e.clientX)} onPointerDown={(e) => viser(e.clientX)} onPointerLeave={() => setVise(null)} onBlur={() => setVise(null)}
          onFocus={() => setVise((v) => v ?? evolution.length - 1)}
          onKeyDown={(e) => {
            const sens = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
            if (!sens) return;
            e.preventDefault();
            setVise((v) => Math.max(0, Math.min(evolution.length - 1, (v ?? evolution.length - 1) + sens)));
          }}>
          <title id={id}>{MESURES[mesure].titre} Flèches gauche et droite pour lire les valeurs.</title>
          {graduations.map((g) => (
            <g key={g}><line class="grille" x1={bord.gauche} x2={largeur - bord.droite} y1={y(g)} y2={y(g)} /><text class="axe" x={bord.gauche - 12} y={y(g) + 4} text-anchor="end">{Math.round(g * 100)}{mesure === "voix" && "\u00A0%"}</text></g>
          ))}
          {dates.map((i) => (
            <text key={i} class="axe" x={x(i)} y={hauteur - 8} text-anchor={i === 0 ? "start" : i === evolution.length - 1 ? "end" : "middle"}>{dateCourte(evolution[i]!.date)}</text>
          ))}
          {groupes.map((g) => (
            <g key={g.debut} class="action-posee"><line x1={g.x} x2={g.x} y1={bord.haut - 8} y2={hauteur - bord.bas} /><text x={g.x} y={bord.haut - 14} text-anchor="middle">{g.debut === g.fin ? g.debut + 1 : `${g.debut + 1} à ${g.fin + 1}`}</text></g>
          ))}
          {marges.length > 1 && <path class="marge" d={remplir(situer(marges.map(([, h]) => h)), situer(marges.map(([b]) => b)))} />}
          {[...series].reverse().map((s) => (
            <path key={s.id} {...ligne(s)} d={tracer(situer(s.valeurs))} />
          ))}
          {large && etiquettes.map(({ s, vrai, pose }) => (
            <g key={s.id}>
              {Math.abs(vrai - pose) > 2 && <path class="renvoi-ligne" d={`M${largeur - bord.droite + 6} ${vrai}L${largeur - bord.droite + 14} ${pose}`} />}
              <text class={s.estClient ? "nom cliente" : "nom"} x={largeur - bord.droite + 18} y={pose + 5}>{abreger(s.nom)}</text>
            </g>
          ))}
          {series[0]?.estClient && <circle class="point cliente" cx={x(evolution.length - 1)} cy={y(series[0].valeurs.at(-1) ?? 0)} r="4.5" />}
          {vise !== null && (
            <g><line class="viseur" x1={x(vise)} x2={x(vise)} y1={bord.haut} y2={hauteur - bord.bas} />
              {series.map((s) => <circle key={s.id} class={`point ${teinte(s)}`} cx={x(vise)} cy={y(s.valeurs[vise]!)} r="4.5" />)}</g>
          )}
        </svg>
      )}
      {vise !== null && largeur > 0 && (
        <div class="bulle" style={{ left: `${placer(x(vise))}px`, width: `${BULLE}px` }}>
          <p>{dateLongue(evolution[vise]!.date)}</p>
          <ul>{series.map((s) => <li key={s.id}><svg width="12" height="8" aria-hidden="true"><path {...ligne(s)} d="M2 4h8" /></svg><strong>{ecrire(evolution[vise]!.marques[s.id] ?? 0, evolution[vise]!.n)}</strong><span>{s.nom}</span></li>)}</ul>
          <p class="discret">{compter(evolution[vise]!.n, ...MESURES[mesure].base)}</p>
        </div>
      )}
      <p class="discret note">{note}</p>
      {poses.length > 0 && (
        <div class="actions-posees">
          <h3>Actions terminées</h3>
          <ol>{poses.map((r, i) => (tousReperes || i >= poses.length - REPERES_MONTRES) && <li key={i} value={i + 1}><span>{i + 1}</span><span>{r.titre}</span><span class="discret">{dateCourte(r.le)}</span></li>)}</ol>
          {!tousReperes && poses.length > REPERES_MONTRES && <button type="button" class="lien" onClick={() => setTousReperes(true)}>Voir les {poses.length} actions</button>}
          <p class="discret note">Une hausse qui suit une action ne prouve pas qu'elle en vient</p>
        </div>
      )}
      <details class="chiffres">
        <summary>Voir les chiffres</summary>
        <div class="defile" tabIndex={0} role="region" aria-label="Chiffres de la courbe"><table>
          <thead><tr><th>Relevé</th><th class="droite">{MESURES[mesure].colonne}</th>{series.map((s) => <th class="droite" key={s.id}>{s.nom}</th>)}</tr></thead>
          <tbody>{[...evolution].reverse().map((e) => (
            <tr key={e.releveId}><td>{dateCourte(e.date)}</td><td class="droite">{e.n}</td>{series.map((s) => <td class="droite" key={s.id}>{ecrire(e.marques[s.id] ?? 0, e.n)}</td>)}</tr>
          ))}</tbody>
        </table></div>
      </details>
    </div>
  );
}
