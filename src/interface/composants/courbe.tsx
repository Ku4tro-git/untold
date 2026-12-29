import { useEffect, useId, useRef, useState } from "preact/hooks";
import { remplir, tracer, type Point } from "../../commun/lissage.ts";
import { marge } from "../../commun/statistiques.ts";
import type { Couleur, Pointage } from "../../commun/types.ts";
import { compter, dateCourte, taux } from "../format.ts";

export type MarqueTracee = { id: string; nom: string; estClient: boolean; couleur: Couleur; n: number };
type Serie = { id: string; nom: string; estClient: boolean; couleur: Couleur; valeurs: number[] };

/** À côté du client, autant de marques que de couleurs. */
const AUTRES = 5;
/** À partir de cette largeur, les noms et les valeurs se rangent à droite de la courbe. En dessous, ils passent sous elle. */
const A_COTE = 720;
/** Une marque sans couleur, hors de la fiche ou à partir du sixième concurrent, se trace en gris interrompu. */
const TIRETS = ["7 5", "1 5", "12 5", "7 5 1 5", "3 5"];

/** Classe qui donne sa couleur à une marque. Les cinq teintes ne servent qu'aux courbes et à l'anneau. */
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
 * relevés et passent par chaque valeur mesurée. La légende donne les chiffres d'origine du relevé visé, ou du dernier. Toucher un nom isole sa ligne.
 */
export function Courbe({ evolution: tous, marques, note, mesure = "indice", reperes = [] }: Pick<Pointage, "evolution"> & { marques: MarqueTracee[]; note: string; mesure?: MesureTracee; reperes?: Repere[] }) {
  // Sans aucune mention, une part de voix n'existe pas : la courbe saute ce relevé au lieu d'y tomber à zéro.
  const evolution = mesure === "indice" ? tous
    : tous.flatMap((e) => { const n = marques.reduce((t, m) => t + (e.marques[m.id] ?? 0), 0); return n > 0 ? [{ ...e, n }] : []; });
  const ecrire = (k: number, n: number): string => (mesure === "voix" ? taux(k, n) : taux(k, n).replace("\u00A0%", ""));
  const [boite, cadre] = [useRef<HTMLDivElement>(null), useRef<HTMLDivElement>(null)];
  const [largeur, setLargeur] = useState(0);
  const [aCote, setACote] = useState(false);
  const [vise, setVise] = useState<number | null>(null);
  // Une marque survolée passe devant celle qui a été choisie.
  const [survolee, setSurvolee] = useState<string | null>(null);
  const [choisie, setChoisie] = useState<string | null>(null);
  const [tousReperes, setTousReperes] = useState(false);
  const id = useId();
  useEffect(() => {
    const observateur = new ResizeObserver(() => {
      setACote(boite.current!.clientWidth >= A_COTE);
      setLargeur(cadre.current!.clientWidth);
    });
    for (const e of [boite, cadre]) observateur.observe(e.current!);
    return () => observateur.disconnect();
  }, []);

  const cliente = marques.find((m) => m.estClient);
  const suivies = [...(cliente ? [cliente] : []), ...marques.filter((m) => !m.estClient && m.n > 0).slice(0, AUTRES)];
  const series: Serie[] = suivies.map(({ id: marque, nom, estClient, couleur }) => ({ id: marque, nom, estClient, couleur, valeurs: evolution.map((e) => (e.marques[marque] ?? 0) / e.n) }));
  const marges = cliente && mesure === "indice" ? evolution.map((e) => marge(e.marques[cliente.id] ?? 0, e.n)) : [];

  const large = largeur >= 520;
  // Au-delà de quatre lignes, un peu plus de hauteur les écarte.
  const hauteur = (large ? 296 : 232) + (series.length > 4 ? 40 : 0);
  // Seules les actions entre deux relevés tracés ont une place. Les autres attendent leur mesure, ou la précèdent.
  const poses = evolution.length < 2 ? [] : reperes.filter((r) => r.le >= evolution[0]!.date && r.le <= evolution.at(-1)!.date).sort((a, b) => a.le - b.le);
  const bord = { haut: 32, bas: 32, gauche: mesure === "voix" ? 44 : 32, droite: 12 };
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

  const viser = (clientX: number): void => {
    const gauche = cadre.current!.getBoundingClientRect().left;
    const part = (clientX - gauche - bord.gauche) / (largeur - bord.gauche - bord.droite);
    setVise(Math.max(0, Math.min(evolution.length - 1, Math.round(part * (evolution.length - 1)))));
  };
  const grises = series.filter((s) => !teinte(s));
  const isolee = survolee ?? choisie;
  const ligne = (s: Serie) => ({ class: `ligne ${teinte(s)}${isolee && isolee !== s.id ? " estompee" : ""}`, "stroke-dasharray": TIRETS[grises.indexOf(s)] });
  const fin = evolution.length - 1;
  const lu = vise ?? fin;
  // Du plus haut au plus bas à la fin de la courbe, dans l'ordre où l'œil arrive au bout des lignes.
  const classees = [...series].sort((a, b) => (b.valeurs.at(-1) ?? 0) - (a.valeurs.at(-1) ?? 0));
  const cliente0 = series[0]?.estClient ? series[0] : null;

  return (
    <div class="courbe" ref={boite}>
      <div class={`dessin-et-noms${aCote ? " a-cote" : ""}`}>
        <div class="dessin" ref={cadre}>
          {largeur > 0 && (
            <svg width={largeur} height={hauteur} viewBox={`0 0 ${largeur} ${hauteur}`} role="img" aria-labelledby={id} tabIndex={0}
              onPointerMove={(e) => viser(e.clientX)} onPointerDown={(e) => viser(e.clientX)} onPointerLeave={() => setVise(null)} onBlur={() => setVise(null)}
              onFocus={() => setVise((v) => v ?? fin)}
              onKeyDown={(e) => {
                const sens = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
                if (!sens) return;
                e.preventDefault();
                setVise((v) => Math.max(0, Math.min(fin, (v ?? fin) + sens)));
              }}>
              <title id={id}>{MESURES[mesure].titre} Flèches gauche et droite pour lire les valeurs.</title>
              {graduations.map((g) => (
                <g key={g}><line class={g === 0 ? "grille socle" : "grille"} x1={bord.gauche} x2={largeur - bord.droite} y1={y(g)} y2={y(g)} /><text class="axe" x={bord.gauche - 12} y={y(g) + 4} text-anchor="end">{Math.round(g * 100)}{mesure === "voix" && "\u00A0%"}</text></g>
              ))}
              {dates.map((i) => (
                <text key={i} class="axe" x={x(i)} y={hauteur - 8} text-anchor={i === 0 ? "start" : i === fin ? "end" : "middle"}>{dateCourte(evolution[i]!.date)}</text>
              ))}
              {marges.length > 1 && <path class={`marge${isolee && isolee !== cliente0?.id ? " estompee" : ""}`} d={remplir(situer(marges.map(([, h]) => h)), situer(marges.map(([b]) => b)))} />}
              {[...series].reverse().map((s) => <path key={s.id} {...ligne(s)} d={tracer(situer(s.valeurs))} />)}
              {groupes.map((g) => {
                const nom = g.debut === g.fin ? `${g.debut + 1}` : `${g.debut + 1} à ${g.fin + 1}`;
                const demi = nom.length > 1 ? 4 * nom.length + 4 : 10;
                return <g key={g.debut} class="action-posee"><line x1={g.x} x2={g.x} y1={24} y2={hauteur - bord.bas} /><rect x={g.x - demi} y={3} width={2 * demi} height={20} rx={10} /><text x={g.x} y={17.5} text-anchor="middle">{nom}</text></g>;
              })}
              {vise !== null && <line class="viseur" x1={x(vise)} x2={x(vise)} y1={bord.haut - 8} y2={hauteur - bord.bas} />}
              {[...series].reverse().map((s) => <circle key={s.id} class={`point ${teinte(s)}${isolee && isolee !== s.id ? " estompee" : ""}`} cx={x(lu)} cy={y(s.valeurs[lu]!)} r={s.estClient ? 5.5 : 4.5} />)}
            </svg>
          )}
        </div>
        <div class="noms">
          <p class="discret">{dateCourte(evolution[lu]!.date)}, {compter(evolution[lu]!.n, ...MESURES[mesure].base)}</p>
          <ul>{classees.map((s) => (
            <li key={s.id}>
              <button type="button" class={s.estClient ? "cliente" : undefined} aria-pressed={choisie === s.id} title={choisie === s.id ? "Montrer toutes les lignes" : "Isoler cette ligne"}
                onClick={() => setChoisie(choisie === s.id ? null : s.id)} onPointerEnter={(e) => { if (e.pointerType === "mouse") setSurvolee(s.id); }} onPointerLeave={() => setSurvolee(null)}>
                <svg width="16" height="8" aria-hidden="true"><line class={`ligne ${teinte(s)}`} stroke-dasharray={TIRETS[grises.indexOf(s)]} x1="2" x2="14" y1="4" y2="4" /></svg>
                <span>{s.nom}</span><strong>{ecrire(evolution[lu]!.marques[s.id] ?? 0, evolution[lu]!.n)}</strong>
              </button>
            </li>
          ))}</ul>
        </div>
      </div>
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
