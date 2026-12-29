import { classer, extraire, trouver, type Marque } from "../commun/detection.ts";
import { reperer, type NomConnu } from "../commun/reperage.ts";
import type { MarqueSuivie } from "../commun/types.ts";
import { appartientA } from "../commun/urls.ts";
import type { SourceBrute } from "./moteurs/commun.ts";

export type LigneMarque = {
  id: string; client_id: string; nom: string; est_client: number; casse: number; variantes: string; domaines: string; couleur: number | null;
};

export const versMarque = (ligne: LigneMarque): MarqueSuivie => ({
  id: ligne.id, nom: ligne.nom, estClient: ligne.est_client === 1, casse: ligne.casse === 1,
  variantes: JSON.parse(ligne.variantes) as string[], domaines: JSON.parse(ligne.domaines) as string[], couleur: ligne.couleur,
});

export type LigneGeo = { cle: string; nom: string; ecarte: number };
export const versConnu = ({ cle, nom, ecarte }: LigneGeo): NomConnu => ({ cle, nom, ecarte: ecarte === 1 });

/** Source enregistrée : `m` est la marque suivie à qui appartient le domaine, s'il y en a une. */
export type SourceSuivie = SourceBrute & { m: string | null };

export type Analyse = {
  nomme: 0 | 1;
  cite: 0 | 1;
  rang: number | null;
  extrait: string | null;
  mentions: string;
  sources: string;
  geo: string;
};

function proprietaire(domaine: string, marques: Marque[]): string | null {
  if (!domaine) return null;
  let retenu: { id: string; longueur: number } | null = null;
  for (const marque of marques) {
    for (const reference of marque.domaines) {
      if (appartientA(domaine, reference) && reference.length > (retenu?.longueur ?? 0)) retenu = { id: marque.id, longueur: reference.length };
    }
  }
  return retenu?.id ?? null;
}

/** Ce que l'analyse doit savoir du client : ses marques suivies, les noms déjà retenus chez lui, sa ville et sa région. */
export type Reperes = { marques: Marque[]; connus: NomConnu[]; lieux: Array<string | null> };

/**
 * Mesure une réponse : la marque du client est-elle nommée, à quel rang, son site est-il cité, et quelles
 * autres marques le moteur nomme-t-il de lui-même ? La position `p` permet de les classer toutes ensemble.
 */
export function analyser(texte: string, sources: SourceBrute[], { marques, connus, lieux }: Reperes): Analyse {
  const occurrences = trouver(texte, marques);
  const classement = classer(occurrences);
  const cliente = marques.find((marque) => marque.estClient);
  const premiere = (id: string | undefined) => occurrences.find((occurrence) => occurrence.marqueId === id);
  const place = classement.find((ligne) => ligne.marqueId === cliente?.id);
  const suivies: SourceSuivie[] = sources.map(({ n, u, d, t, c }) => ({ n, u, d, t, c, m: proprietaire(d, marques) }));
  return {
    nomme: place ? 1 : 0,
    cite: cliente && suivies.some((source) => source.c && source.m === cliente.id) ? 1 : 0,
    rang: place?.rang ?? null,
    extrait: place ? extraire(texte, premiere(cliente?.id)!) : null,
    mentions: JSON.stringify(classement.map(({ marqueId, rang, occurrences: o }) => ({ m: marqueId, r: rang, o, p: premiere(marqueId)!.debut }))),
    sources: JSON.stringify(suivies),
    geo: JSON.stringify(reperer(texte, occurrences, connus, lieux)),
  };
}
