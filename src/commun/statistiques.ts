// Un moteur ne répond pas deux fois la même chose : un taux sur 3 réponses ne vaut pas un taux
// sur 60. Chaque pourcentage affiché est accompagné de sa marge.

const Z = 1.96;

/** Intervalle de Wilson à 95 %, bornes entre 0 et 1. */
export function marge(favorables: number, total: number): [number, number] {
  if (total <= 0) return [0, 1];
  const p = favorables / total;
  const z2 = Z * Z;
  const centre = p + z2 / (2 * total);
  const demi = Z * Math.sqrt((p * (1 - p)) / total + z2 / (4 * total * total));
  const base = 1 + z2 / total;
  return [Math.max(0, (centre - demi) / base), Math.min(1, (centre + demi) / base)];
}

/** Écart en points entre deux périodes, et si cet écart dépasse le hasard de l'échantillon. */
export function comparer(
  k1: number, n1: number, k2: number, n2: number,
): { points: number; net: boolean } | null {
  if (n1 <= 0 || n2 <= 0) return null;
  const p1 = k1 / n1;
  const p2 = k2 / n2;
  const commun = (k1 + k2) / (n1 + n2);
  const ecartType = Math.sqrt(commun * (1 - commun) * (1 / n1 + 1 / n2));
  return { points: Math.round((p1 - p2) * 100), net: ecartType > 0 && Math.abs(p1 - p2) / ecartType >= Z };
}
