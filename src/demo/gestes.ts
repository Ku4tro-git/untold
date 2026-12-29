// Suivre, écarter ou remettre une marque dans la démonstration : l'effet se voit, et s'oublie en fermant la page.

import type { MarqueGeo, Pointage } from "../commun/types.ts";

/** `ordre[a][b]` : nombre de réponses qui nomment `b` avant `a`. `ordre[a][a]` : nombre de réponses qui nomment `a`. */
export type Ordre = Record<string, Record<string, number>>;
export type Geste = "suivie" | "ecartee" | "remise";

const gestes = new Map<string, Geste>();
export const noter = (marqueId: string, geste: Geste): void => { gestes.set(marqueId, geste); };

/** Refait les deux vues avec les gestes du visiteur. Le rang moyen d'une marque compte celles qui la précèdent. */
export function appliquer(p: Pointage, ordre: Ordre): Pointage {
  const { geo } = p;
  if (!geo || gestes.size === 0) return p;
  const toutes: MarqueGeo[] = [...geo.marques, ...geo.ecartes.map((e) => ({ ...e, estClient: false, suivie: false, couleur: null, rang: null, proche: null, premier: 0, moteurs: { chatgpt: 0, gemini: 0, claude: 0 } }))];
  const ecartee = (m: MarqueGeo): boolean => {
    const geste = gestes.get(m.id);
    return geste ? geste === "ecartee" : geo.ecartes.some((e) => e.id === m.id);
  };
  // Une marque suivie prend la première couleur libre, comme sur le serveur.
  const libres = [1, 2, 3, 4, 5].filter((c) => !p.marques.some((m) => m.couleur === c));
  const promues = [...gestes].filter(([id, geste]) => geste === "suivie" && id.endsWith(`-${p.client.id}`)).map(([id]) => id);
  const presentes = toutes.filter((m) => !ecartee(m)).map((m) => (promues.includes(m.id) ? { ...m, suivie: true, couleur: libres[promues.indexOf(m.id)] ?? null } : m));
  const classer = (marques: MarqueGeo[]): MarqueGeo[] => marques.map((m) => {
    const avant = marques.reduce((t, autre) => t + (autre.id === m.id ? 0 : (ordre[m.id]?.[autre.id] ?? 0)), 0);
    return { ...m, rang: m.n > 0 ? Math.round((1 + avant / m.n) * 10) / 10 : null };
  }).sort((a, b) => b.n - a.n);
  const connues = new Map(p.marques.map((m) => [m.id, m]));
  const suivies = classer([...presentes.filter((m) => m.suivie), ...p.marques.filter((m) => !presentes.some((x) => x.id === m.id)).map((m) => ({ ...m, suivie: true, proche: null }))]);
  const mentions = suivies.reduce((t, m) => t + m.n, 0);
  return {
    ...p, total: { ...p.total, rang: suivies.find((m) => m.estClient)?.rang ?? null, voix: [p.total.voix[0], mentions] },
    // Le détail par thème d'une marque que l'on vient de suivre demanderait de relire les réponses.
    marques: suivies.map(({ id, nom, estClient, couleur, n, rang, premier, moteurs }) => ({ id, nom, estClient, couleur, n, rang, premier: connues.get(id)?.premier ?? premier, moteurs, themes: connues.get(id)?.themes ?? {} })),
    evolution: p.evolution.map((e) => ({ ...e, marques: { ...e.marques, ...geo.parReleve[e.releveId] } })),
    geo: { ...geo, marques: classer(presentes), ecartes: toutes.filter(ecartee).map(({ id, nom, n }) => ({ id, nom, n })).sort((a, b) => b.n - a.n) },
  };
}
