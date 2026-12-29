// La synthèse en tête de l'aperçu : quelques phrases tirées des chiffres par des règles fixes, sans IA ni appel payant.
// Une phrase ne sort que si les données la portent : un écart qui peut tenir au hasard est dit comme tel.

import { FICHES, MOTEURS, type MoteurId } from "../commun/moteurs.ts";
import { comparer } from "../commun/statistiques.ts";
import type { Periode, Pointage } from "../commun/types.ts";
import { compter, enumerer, nombre, taux } from "./format.ts";
import { PAR_RAPPORT } from "./textes.ts";

const MOTEURS_PROCHES = "D'un moteur à l'autre, l'écart est trop petit pour conclure.";
const sansSuite = (periode: Periode): string => `L'écart ${PAR_RAPPORT[periode]} est trop petit pour conclure.`;

const pourcent = (k: number, n: number): string => taux(k, n).replace("<", "moins de").replace(">", "plus de");

/** "Sur 72 réponses, 29 nomment Tessandrel, soit 40 %." puis le moteur qui le fait plus que les autres, s'il y en a un. */
function presence({ client, total, parMoteur }: Pointage): string[] {
  const { n, nomme } = total;
  if (n === 1) return [`La seule réponse reçue ${nomme === 1 ? "nomme" : "ne nomme pas"} ${client.nom}.`];
  if (nomme === 0) return [`Aucune des ${nombre(n)} réponses ne nomme ${client.nom}.`];
  const phrases = [`Sur ${compter(n, "réponse")}, ${nomme === 1 ? "une seule nomme" : `${nombre(nomme)} nomment`} ${client.nom}, soit ${pourcent(nomme, n)}.`];
  const moteurs = MOTEURS.flatMap((m): Array<{ m: MoteurId; k: number; n: number }> => (parMoteur[m] ? [{ m, k: parMoteur[m].nomme, n: parMoteur[m].n }] : []))
    .sort((a, b) => b.k / b.n - a.k / a.n);
  const [premier, dernier] = [moteurs[0], moteurs.at(-1)];
  if (!premier || !dernier || premier === dernier) return phrases;
  if (comparer(premier.k, premier.n, dernier.k, dernier.n)?.net) {
    phrases.push(`${FICHES[premier.m].nom} le fait dans ${pourcent(premier.k, premier.n)} des cas, ${FICHES[dernier.m].nom} dans ${pourcent(dernier.k, dernier.n)}.`);
  } else if (premier.k * dernier.n !== dernier.k * premier.n) phrases.push(MOTEURS_PROCHES);
  return phrases;
}

function changement({ client, comparaison }: Pointage, periode: Periode): string[] {
  if (!comparaison) return [];
  const { avant, apres } = comparaison.nomme;
  const lu = comparer(apres[0], apres[1], avant[0], avant[1]);
  if (!lu) return [];
  const ecart = apres[0] / apres[1] - avant[0] / avant[1];
  if (Math.abs(ecart) < 1e-9) return [`La présence de ${client.nom} ne bouge pas ${PAR_RAPPORT[periode]}.`];
  if (!lu.net) return [sansSuite(periode)];
  const points = Math.abs(lu.points);
  return [`La présence de ${client.nom} ${ecart > 0 ? "gagne" : "perd"} ${points === 0 ? "moins d'un\u00A0point" : `${nombre(points)}\u00A0${points < 2 ? "point" : "points"}`} ${PAR_RAPPORT[periode]}, un écart trop grand pour tenir au hasard.`];
}

/** Marques de la fiche nommées dans plus de réponses que le client. Une réponse ou deux de plus ne font pas un classement. */
function devant({ marques, total }: Pointage): string[] {
  const client = marques.find((m) => m.estClient);
  const autres = marques.filter((m) => !m.estClient);
  if (!client || autres.length === 0) return [];
  const passees = autres.filter((m) => m.n > client.n);
  if (passees.length === 0) return total.nomme > 0 ? ["Aucune marque suivie n'est nommée plus souvent."] : [];
  const nettes = passees.filter((m) => comparer(m.n, total.n, client.n, total.n)?.net);
  const [un, deux, ...reste] = nettes.length > 0 ? nettes : passees;
  const noms = enumerer([`${un!.nom} (${nombre(un!.n)})`, ...(deux ? [`${deux.nom} (${nombre(deux.n)})`] : []), ...(reste.length > 0 ? [compter(reste.length, "autre marque suivie", "autres marques suivies")] : [])]);
  if (nettes.length === 0) return [`${noms} ${deux ? "sont nommées" : "est nommée"} un peu plus souvent que ${client.nom} (${nombre(client.n)}), sans qu'on puisse conclure.`];
  return [deux ? `${noms} passent devant.` : `${un!.nom} passe devant, avec ${compter(un!.n, "réponse")}.`];
}

/** `site` : la fiche du client porte au moins un domaine. Sans lui, aucune citation ne peut lui revenir. */
function citation({ total }: Pointage, site: boolean): string[] {
  if (total.citables === 0) return [];
  if (!site) return ["Aucun site n'est enregistré dans la fiche : ses citations ne peuvent pas se compter."];
  if (total.citables === 1) return [`Son site ${total.cite === 1 ? "est" : "n'est pas"} cité dans la seule réponse donnée avec une recherche web.`];
  return [total.cite === 0
    ? `Son site n'est cité dans aucune des ${nombre(total.citables)} réponses données avec une recherche web.`
    : `Son site est cité dans ${pourcent(total.cite, total.citables)} des réponses données avec une recherche web.`];
}

export function resumer(p: Pointage, periode: Periode, site = true): string[] {
  if (p.total.n === 0) return [];
  const phrases = [...presence(p), ...changement(p, periode)];
  // Deux écarts trop petits à la suite se disent en une phrase.
  if (phrases.at(-2) === MOTEURS_PROCHES && phrases.at(-1) === sansSuite(periode)) phrases.splice(-2, 2, `D'un moteur à l'autre comme ${PAR_RAPPORT[periode]}, l'écart est trop petit pour conclure.`);
  return [...phrases, ...devant(p), ...citation(p, site)];
}

/** Questions où aucun moteur ne nomme le client. */
export const questionsSansClient = (p: Pointage): Pointage["questions"] => p.questions.filter((q) => {
  const cases = Object.values(q.cases);
  return cases.length > 0 && cases.every((c) => c.nomme === 0);
});
