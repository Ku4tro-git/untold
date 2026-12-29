// Où se place la marque du client parmi celles de sa fiche. Untold ne connaît que ces marques-là : la place ne dit rien du secteur entier.

import { comparer } from "./statistiques.ts";
import type { MarqueMesuree } from "./types.ts";

export type Voisine = { nom: string; n: number; /** Faux quand l'écart avec le client peut tenir au hasard. */ net: boolean };
export type Position = {
  client: string; n: number;
  /** 1 pour la marque nommée dans le plus de réponses. À égalité, deux marques ont la même place. */
  place: number; exaequo: number; sur: number;
  /** Concurrents nommés dans moins de réponses que le client. */
  derriere: number;
  /** Le concurrent juste au-dessus, et le suivant en dessous. */
  devant: Voisine | null; suivant: Voisine | null;
};

/** Nul sans concurrent suivi ou sans réponse : il n'y a alors rien à situer. */
export function situer(marques: MarqueMesuree[], total: number): Position | null {
  const client = marques.find((m) => m.estClient);
  const rivales = marques.filter((m) => !m.estClient).sort((a, b) => b.n - a.n);
  if (!client || rivales.length === 0 || total === 0) return null;
  const voisine = (m: MarqueMesuree | undefined): Voisine | null => (m ? { nom: m.nom, n: m.n, net: comparer(client.n, total, m.n, total)?.net ?? false } : null);
  const dessus = rivales.filter((m) => m.n > client.n);
  const dessous = rivales.filter((m) => m.n < client.n);
  return {
    client: client.nom, n: client.n, place: dessus.length + 1, exaequo: rivales.length - dessus.length - dessous.length, sur: marques.length,
    derriere: dessous.length, devant: voisine(dessus.at(-1)), suivant: voisine(dessous[0]),
  };
}
