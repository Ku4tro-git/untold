// Les manches d'un site : lesquelles compter, comment lire leurs cases dans les réponses, et sous quelle forme les garder.

import { ABSENTE, ECART_ENTRE_MANCHES, lireCase, MANCHES_GARDEES, rejouer } from "../commun/jeu.ts";
import type { MoteurId } from "../commun/moteurs.ts";
import type { ControleAcces, Manche, ResumeJeu } from "../commun/types.ts";
import { PORTEE } from "./vues.ts";

// Choix des relevés

/**
 * Manches relues avant la première montrée. Sans elles, chaque nouveau relevé ferait repartir l'histoire de zéro : la plus
 * ancienne manche n'aurait jamais de case acquise, et la suivante semblerait les prendre toutes.
 */
export const AMORCE = 4;
/** Assez pour seize relevés de cent questions posées trois fois, ou pour cinq relevés de cent questions posées dix fois. */
const REPONSES_ARBITREES = 15_000;
/** De combien un second relevé du même jour doit dépasser le premier pour prendre sa place. Quelques réponses de plus, après une panne, ne suffisent pas. */
const PLUS_COMPLET = 1.1;
/** Une réponse partie juste avant l'arrêt d'un relevé peut arriver après le début du suivant. */
const RETARD = 10 * 60_000;

/** Un relevé retenu, et les dates entre lesquelles ses réponses sont arrivées. */
export type Fenetre = { releve: string; date: number; fin: number };
export type ReleveFini = { id: string; cree_le: number; recues: number; prevues: number };

/** `releves` va du plus récent au plus ancien, le résultat dans l'autre sens. `complet` : aucune manche plus ancienne n'a été laissée de côté. */
export function choisirManches(releves: ReleveFini[]): { fenetres: Fenetre[]; complet: boolean } {
  // Du plus ancien au plus récent : un relevé de plus ne peut pas changer les manches d'avant.
  const retenus: number[] = [];
  for (let i = releves.length - 1; i >= 0; i--) {
    const r = releves[i]!;
    const avant = releves[retenus.at(-1) ?? -1];
    if (r.recues * 2 < r.prevues) continue;
    if (!avant || r.cree_le >= avant.cree_le + ECART_ENTRE_MANCHES) retenus.push(i);
    else if (r.recues > PLUS_COMPLET * avant.recues) retenus[retenus.length - 1] = i;
  }
  const fenetres: Fenetre[] = [];
  let lues = 0;
  for (const i of retenus.reverse()) {
    const r = releves[i]!;
    lues += r.recues;
    if (fenetres.length === MANCHES_GARDEES + AMORCE || (fenetres.length >= 2 && lues > REPONSES_ARBITREES)) return { fenetres, complet: false };
    fenetres.unshift({ releve: r.id, date: r.cree_le, fin: Math.min(r.cree_le + PORTEE, (releves[i - 1]?.cree_le ?? Infinity) + RETARD) });
  }
  return { fenetres, complet: true };
}

/** Réponses des relevés choisis, passés en JSON dans ?2. CROSS JOIN impose l'ordre de lecture : le relevé, puis ses réponses par leur index. */
export const REPONSES_DES_MANCHES = `(SELECT key AS rang, json_extract(value, '$.releve') AS releve, json_extract(value, '$.date') AS date, json_extract(value, '$.fin') AS fin FROM json_each(?2)) f
  CROSS JOIN reponses p ON p.client_id = ?1 AND p.cree_le >= f.date AND p.cree_le < f.fin AND p.releve_id = f.releve AND p.origine = 'api'`;

// Lecture

/**
 * Ce qu'une manche dit d'une case. `rival` : rang du concurrent le plus présent, à égalité le premier déclaré, et `face` les
 * réponses qui le nomment. `masque` : un bit par concurrent nommé dans plus de la moitié des réponses, vingt au plus.
 */
type Lue = [rang: number, n: number, nomme: number, traits: string, face: number, rival: number, masque: number];
/**
 * Une case, manche après manche. `lues[i]` manque quand le moteur n'a rien dit. `mains[i]` : acquise ou non après la manche i,
 * et `avant` avant la première, dont `veille` est la lecture d'avant. `presente[i]` : la case compte à cette manche, parce qu'on l'a lue ou que seul son moteur a
 * manqué. Une panne d'un relevé ne rétrécit pas le terrain : la case garde sa position. À la deuxième de suite, elle s'en va.
 */
export type Histoire = { question: string; moteur: MoteurId; passe: string; mains: boolean[]; avant: boolean; veille: Lue | undefined; lues: Array<Lue | undefined>; presente: boolean[] };
/** Toutes ses réponses : celles qui nomment le client, celles qui citent son site, celles qui ne nomment que lui, et celles qui nomment chaque concurrent. */
export type MancheLue = Fenetre & { n: number; nomme: number; cite: number; seul: number; rivaux: number[] };
export type Relecture = {
  manches: MancheLue[]; histoires: Histoire[];
  /** Version des marques avec laquelle ces manches ont été lues, plus ancienne que celle de la fiche quand tous leurs textes sont effacés. */
  lecture: number;
  /** Manches plus anciennes écartées, faute de pouvoir être relues avec les mêmes marques. Elles disent encore qui tenait chaque case. */
  ecartees: number;
};

/**
 * Lit les relevés choisis et rejoue l'histoire de chaque case. Le compte se fait en SQL et rentre case par case : avec cent
 * questions, garder toutes les cases de chaque manche coûterait presque les dix millisecondes de calcul permises.
 */
export async function lireManches(db: D1Database, clientId: string, fenetres: Fenetre[], concurrents: string[], version: number): Promise<Relecture> {
  if (fenetres.length === 0) return { manches: [], histoires: [], lecture: version, ecartees: 0 };
  const chacun = (dire: (i: number) => string): string => concurrents.map((_, i) => dire(i)).join("");
  // Chaque marque est cherchée telle quelle dans les mentions : déplier la liste triplerait les lignes lues.
  const { results } = await db.prepare(
    `WITH lues AS MATERIALIZED (
       SELECT f.rang, p.question_id AS question, p.moteur, COUNT(*) AS n, SUM(p.nomme) AS nomme, substr(group_concat(p.nomme + 2 * p.cite, '' ORDER BY p.cree_le, p.id), -12) AS traits, SUM(p.cite) AS cite,
         SUM(p.nomme = 1 AND json_array_length(p.mentions) = 1) AS seul, MIN(CASE WHEN p.texte IS NULL THEN p.version_marques ELSE ?3 END) AS lecture${chacun((i) => `, SUM(instr(p.mentions, ?${i + 4}) > 0) AS c${i}`)}
       FROM ${REPONSES_DES_MANCHES} GROUP BY f.rang, p.question_id, p.moteur)
     SELECT rang, NULL AS question, NULL AS moteur, json_array(MIN(lecture), SUM(n), SUM(nomme), SUM(cite), SUM(seul)${chacun((i) => `, SUM(c${i})`)}) AS contenu FROM lues GROUP BY rang
     UNION ALL SELECT NULL, question, moteur, json_group_array(json_array(rang, n, nomme, traits, face, CASE face WHEN 0 THEN -1${chacun((i) => ` WHEN c${i} THEN ${i}`)} END, 0${chacun((i) => ` + ${1 << i} * (c${i} * 2 > n)`)}))
       FROM (SELECT *, max(0, 0${chacun((i) => `, c${i}`)}) AS face FROM lues) GROUP BY question, moteur
     ORDER BY question, moteur, rang`,
  ).bind(clientId, JSON.stringify(fenetres), version, ...concurrents.map((id) => `"m":${JSON.stringify(id)}`)).all<{ rang: number | null; question: string; moteur: MoteurId; contenu: string }>();
  const totaux = results.filter((l) => l.rang !== null).map((l) => ({ fenetre: fenetres[l.rang!]!, rang: l.rang!, chiffres: JSON.parse(l.contenu) as [number, number, number, number, number, ...number[]] }));
  // Un texte effacé ne se relit plus avec les marques d'aujourd'hui. Mise à côté d'une manche relue, sa manche ferait
  // passer un nom corrigé dans la fiche pour une case prise : l'histoire commence là où la lecture est la même.
  const lecture = totaux.at(-1)?.chiffres[0] ?? version;
  // Qui tenait une case se transmet quand même d'une lecture à l'autre : sinon un concurrent ajouté à la fiche viderait le terrain.
  const ecartees = totaux.findLastIndex((m) => m.chiffres[0] !== lecture) + 1;
  const places = new Map(totaux.map((m, i) => [m.rang, i]));

  const brutes = results.filter((l) => l.rang === null).map(({ question, moteur, contenu }) => {
    const lues: Histoire["lues"] = Array.from({ length: totaux.length });
    for (const lue of JSON.parse(contenu) as Lue[]) lues[places.get(lue[0])!] = lue;
    return { question, moteur, lues };
  });
  const posees = new Map<string, boolean[]>();
  for (const { question, lues } of brutes) {
    const siennes = posees.get(question) ?? [];
    lues.forEach((lue, i) => { siennes[i] ||= lue !== undefined; });
    posees.set(question, siennes);
  }
  const histoires: Histoire[] = [];
  for (const { question, moteur, lues } of brutes) {
    let passe = "";
    for (const lue of lues) passe += lue ? lireCase({ n: lue[1], nomme: lue[2], rival: lue[4] }) : ABSENTE;
    const mains = rejouer(passe);
    const presente = lues.map((lue, i) => lue !== undefined || (lues[i - 1] !== undefined && posees.get(question)![i] === true));
    if (!presente.includes(true, ecartees)) continue;
    histoires.push({ question, moteur, passe: passe.slice(ecartees), mains: mains.slice(ecartees), avant: mains[ecartees - 1] ?? false, veille: lues[ecartees - 1], lues: lues.slice(ecartees), presente: presente.slice(ecartees) });
  }
  return {
    lecture, ecartees, histoires,
    manches: totaux.slice(ecartees).map(({ fenetre, chiffres: [, n, nomme, cite, seul, ...rivaux] }) => ({ ...fenetre, n, nomme, cite, seul, rivaux })),
  };
}

// Forme gardée en base

export type Dressee = { manche: Manche; parMoteur: ResumeJeu["parMoteur"]; cases: LigneGardee[] | null };
type LigneGardee = [question: string, moteur: MoteurId, passe: string, n: number, nomme: number, traits: string, rival: string | null, face: number, rivaux: string[]];

/** Coupe une histoire à la première manche montrée, sans perdre qui tenait la case : la première lettre restante le dit par une majuscule (voir `rejouer`). */
function couper({ passe, mains }: Histoire, debut: number): string {
  let rang = debut;
  while (passe[rang] === ABSENTE) rang++;
  return mains[rang] && passe[rang] ? passe.slice(debut, rang) + passe[rang]!.toUpperCase() + passe.slice(rang + 1) : passe.slice(debut);
}

/** Dresse les manches à montrer, de rang `debut` à la dernière. Les cases ne se gardent qu'avec celle-ci : chacune y porte toute son histoire. */
export function dresser({ manches, histoires, ecartees }: Relecture, debut: number, concurrents: string[]): Dressee[] {
  return manches.slice(debut).map(({ releve, date }, k) => {
    const i = debut + k;
    const manche: Manche = { releve, date, cases: 0, tenues: 0, aDefendre: 0, aConfirmer: 0, disputees: 0, adverses: 0, libres: 0, prises: 0, perdues: 0 };
    const parMoteur: Dressee["parMoteur"] = {};
    for (const h of histoires) {
      if (!h.presente[i]) continue;
      const [lettre, acquise] = [derniereLettre(h.passe.slice(0, i + 1)), h.mains[i]!];
      const moteur = (parMoteur[h.moteur] ??= { tenues: 0, aConfirmer: 0, cases: 0 });
      manche.cases++;
      moteur.cases++;
      // Entre deux lectures faites avec des marques différentes, un changement de main ne raconte rien.
      if (acquise !== (i > 0 ? h.mains[i - 1]! : ecartees > 0 ? acquise : h.avant)) manche[acquise ? "prises" : "perdues"]++;
      if (acquise) {
        manche.tenues++;
        moteur.tenues++;
        if (lettre !== "t") manche.aDefendre++;
      } else if (lettre === "t") {
        manche.aConfirmer++;
        moteur.aConfirmer++;
      } else manche[lettre === "d" ? "disputees" : lettre === "a" ? "adverses" : "libres"]++;
    }
    const cases = i < manches.length - 1 ? null : histoires.flatMap((h): LigneGardee[] => {
      const lue = h.lues[i];
      // Muette, la case garde le nom de qui la tenait, sans réponse à montrer.
      const montree = lue ?? h.lues[i - 1] ?? h.veille;
      return h.presente[i] && montree ? [[h.question, h.moteur, couper(h, debut), lue?.[1] ?? 0, lue?.[2] ?? 0, lue?.[3] ?? "", concurrents[montree[5]] ?? null, lue?.[4] ?? 0, concurrents.filter((_, rang) => montree[6] & (1 << rang))]] : [];
    });
    return { manche, parMoteur, cases };
  });
}

/** Une case à la dernière manche. `passe` : ses lettres depuis la première manche montrée. */
export type CaseJouee = { question: string; moteur: MoteurId; passe: string; n: number; nomme: number; traits: string; rival: { id: string; n: number } | null; rivaux: string[] };
/** La dernière lettre entendue, en sautant les manches où le moteur n'a rien dit. */
const derniereLettre = (passe: string): string => passe.replaceAll(ABSENTE, "").slice(-1).toLowerCase();
export const lettreDe = (c: CaseJouee): string => derniereLettre(c.passe);
export const cleCase = (c: { question: string; moteur: MoteurId }): string => `${c.question}${c.moteur}`;
export type Derniere = { manche: Manche; cases: CaseJouee[] };
export const DERNIERE_MANCHE = "SELECT bilan, cases FROM manches WHERE client_id = ?1 ORDER BY date DESC LIMIT 1";
export function versDerniere(ligne: unknown): Derniere | null {
  const lue = ligne as { bilan: string; cases: string } | undefined;
  return lue ? {
    manche: JSON.parse(lue.bilan) as Manche,
    cases: (JSON.parse(lue.cases) as LigneGardee[]).map(([question, moteur, passe, n, nomme, traits, rival, face, rivaux]) =>
      ({ question, moteur, passe, n, nomme, traits, rival: rival === null ? null : { id: rival, n: face }, rivaux })),
  } : null;
}
export const estAcquise = (c: CaseJouee): boolean => rejouer(c.passe).at(-1) === true;

/** Dernière vérification de robots.txt, si elle porte sur un domaine encore inscrit dans la fiche. */
export function versControle(contenu: string | null | undefined, domaines: string[]): ControleAcces | null {
  const controle = contenu ? JSON.parse(contenu) as ControleAcces : null;
  return controle && domaines.includes(controle.domaine) ? controle : null;
}
