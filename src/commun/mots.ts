// Compte les mots qui reviennent dans des recherches ou des phrases courtes, sans dictionnaire ni appel payant.

const VIDES = new Set((
  "a afin ai aider alors ans apres au aucun aucune aussi autre autres aux avant avec avez avoir avons beaucoup bien bon bonne car ce ceci cela celle celles celui ces cet cette ceux chaque chez ci comme comment dans de deja depuis des dessous dessus deux doit donc dont du elle elles en encore entre est et etaient etait etant ete etes etre eu eux faire fait faut font hors ici il ils je jusqu l la laquelle le lequel les lesquels leur leurs lors lorsqu lui ma mais me meme memes mes mieux moi moins mon ne ni non nos notre nous on ont or ou par parce parmi pas peu peut peuvent plus plusieurs pour pourquoi pres propose proposent proposer puis qu quand que quel quelle quelles quels qui quoi sa sans se selon sera ses si soit son sont souvent sous sur surtout ta tant te tel telle tes toi ton toujours tous tout toute toutes tres trois tu un une vers via voici voila vos votre vous y quatre cinq six sept huit neuf dix aupres notamment ainsi afin annonce annoncee cite citee consulte consultes connu connue"
  + " an and are as at be best by for from how in is it near of on or that the this to top vs what which who with you your"
).split(" "));

export const sansAccent = (texte: string): string => texte.toLowerCase().normalize("NFD").replace(/[\u0300-\u036F]/g, "").replace(/œ/g, "oe").replace(/æ/g, "ae");

/** "escaliers" et "escalier" comptent ensemble, "prix" garde son x. */
const racine = (mot: string): string => (mot.length > 4 ? mot.replace(/(?<=[^s])s$/, "").replace(/(?<=[ae]u)x$/, "") : mot);

export type Mot = { cle: string; mot: string };

/** Mots d'un texte, mots de liaison exclus. "l'escalier" donne "escalier", "Dijon" garde sa majuscule. */
export function motsDe(texte: string): Mot[] {
  return (texte.match(/[\p{L}\p{N}]+(?:-(?:[dl]['\u2019])?[\p{L}\p{N}]+)*/gu) ?? []).flatMap((mot) => {
    const nu = sansAccent(mot);
    return nu.length < 2 || VIDES.has(nu) || (/^\d+$/.test(nu) && !/^20\d\d$/.test(nu)) ? [] : [{ cle: racine(nu), mot }];
  });
}

/** Deux mots de la même famille : "menuisier" et "menuiserie". */
const parents = (a: string, b: string): boolean => a === b || (a.length > 5 && b.length > 5 && a.slice(0, 6) === b.slice(0, 6));

export type MotCompte = Mot & { n: number };

/**
 * Compte chaque mot une fois par texte, pondéré par `n`. `connus` : un texte dont les mots ne comptent pas, comme la
 * question d'où part une recherche. Le mot affiché est son écriture la plus fréquente.
 */
export function compterMots(textes: Array<{ texte: string; n: number; connus?: string }>): MotCompte[] {
  const total = new Map<string, { n: number; formes: Map<string, number> }>();
  for (const { texte, n, connus } of textes) {
    const deja = connus ? motsDe(connus).map((m) => m.cle) : [];
    const vus = new Set<string>();
    for (const { cle, mot } of motsDe(texte)) {
      if (vus.has(cle) || deja.some((c) => parents(c, cle))) continue;
      vus.add(cle);
      const compte = total.get(cle) ?? { n: 0, formes: new Map() };
      compte.n += n;
      compte.formes.set(mot, (compte.formes.get(mot) ?? 0) + n);
      total.set(cle, compte);
    }
  }
  return [...total].map(([cle, { n, formes }]) => ({ cle, n, mot: [...formes].sort((a, b) => b[1] - a[1])[0]![0] })).sort((a, b) => b.n - a.n || (a.cle < b.cle ? -1 : 1));
}

export const contientMot = (texte: string, cle: string): boolean => motsDe(texte).some((m) => m.cle === cle);
export const contientAnnee = (texte: string): boolean => /(^|\D)20\d\d(\D|$)/.test(texte);
