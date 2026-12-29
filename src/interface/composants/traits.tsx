// La signature d'Untold. Une réponse vaut un trait :
//   trait vert           la réponse nomme le client
//   soulignement bleu    elle cite son site, comme on souligne un lien
//   point gris           elle ne le nomme pas

import type { RefObject } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";

type Dessin = { pas: number; trait: number; haut: number; vide: number; lien: number };
const GRAND: Dessin = { pas: 18, trait: 8, haut: 32, vide: 4, lien: 4 };
/** Au-delà de cinq réponses, ou quand la colonne est étroite, les traits se resserrent : du plus aéré au plus serré. */
const SERRES: readonly Dessin[] = [[10, 4], [8, 4], [6, 3], [5, 3], [4, 2], [3, 2]].map(([pas, trait]) => ({ ...GRAND, pas: pas!, trait: trait! }));
const PETIT: Dessin = { pas: 10, trait: 4, haut: 16, vide: 3, lien: 3 };

/** Largeur d'une colonne de moteur : toutes les cases d'un tableau tracent leurs traits à la même mesure. */
export function useColonne(): [RefObject<HTMLTableElement | null>, number] {
  const tableau = useRef<HTMLTableElement>(null);
  const [place, setPlace] = useState(Infinity);
  useLayoutEffect(() => {
    const colonne = tableau.current?.querySelector<HTMLElement>("thead th");
    if (!colonne) return;
    const mesurer = (): void => setPlace(Math.floor(colonne.getBoundingClientRect().width - parseFloat(getComputedStyle(colonne).paddingRight)));
    mesurer();
    const observateur = new ResizeObserver(mesurer);
    observateur.observe(colonne);
    return () => observateur.disconnect();
  }, []);
  return [tableau, place];
}

/** `traits` : une réponse par chiffre, 0 rien, 1 nommé, 2 site cité, 3 les deux. `place` : largeur disponible. */
export function Traits({ traits, libelle, petit = false, place = Infinity }: { traits: string; libelle: string; petit?: boolean; place?: number }) {
  const d = petit ? PETIT : traits.length <= 5 && traits.length * GRAND.pas <= place ? GRAND : SERRES.find((s) => traits.length * s.pas <= place) ?? SERRES.at(-1)!;
  const [largeur, hauteur, bord] = [traits.length * d.pas, d.haut + d.vide + d.lien, (d.pas - d.trait) / 2];
  return (
    <svg class="traits" width={largeur} height={hauteur} viewBox={`0 0 ${largeur} ${hauteur}`} style={{ marginLeft: `${-bord}px` }} role="img" aria-label={libelle}>
      <title>{libelle}</title>
      {[...traits].map((trait, i) => {
        const [code, x] = [Number(trait), i * d.pas];
        return (
          <g key={i}>
            {code & 1 ? <rect class="oui" x={x + bord} y={0} width={d.trait} height={d.haut} /> : <rect class="non" x={x + bord} y={d.haut - d.trait} width={d.trait} height={d.trait} />}
            {code & 2 ? <rect class="cite" x={x} y={d.haut + d.vide} width={d.pas} height={d.lien} /> : null}
          </g>
        );
      })}
    </svg>
  );
}

/** Les trois signes, un par un : devant un total, ou réunis en légende. */
export const Signal = ({ sens }: { sens: "nomme" | "cite" | "absent" }) => (
  <svg class="traits signal" width="14" height="16" viewBox="0 0 14 16" aria-hidden="true">
    {sens === "nomme" ? <rect class="oui" x="5" width="4" height="16" /> : sens === "cite" ? <rect class="cite" y="13" width="14" height="3" /> : <rect class="non" x="5" y="12" width="4" height="4" />}
  </svg>
);

export const Legende = () => (
  <ul class="legende"><li><Signal sens="nomme" />nommé</li><li><Signal sens="cite" />son site est cité</li><li><Signal sens="absent" />absent</li></ul>
);

/** Largeur d'un trait et du vide qui le suit, du plus aéré au plus serré. */
const PAS: ReadonlyArray<readonly [trait: number, vide: number]> = [[4, 4], [4, 3], [3, 3], [3, 2], [2, 2], [2, 1]];

/**
 * Une suite de traits par paquets de cinq, comme on dépouille un vote. Sa longueur se lit sur l'échelle de `sur`.
 * Quand les traits ne tiennent plus côte à côte, la suite devient une barre de même longueur.
 */
export function Suite({ n, sur, libelle, points = false }: { n: number; sur: number; libelle: string; points?: boolean }) {
  const cadre = useRef<HTMLSpanElement>(null);
  const [largeur, setLargeur] = useState(0);
  useLayoutEffect(() => {
    const mesurer = (): void => setLargeur(Math.floor(cadre.current!.getBoundingClientRect().width));
    mesurer();
    const observateur = new ResizeObserver(mesurer);
    observateur.observe(cadre.current!);
    return () => observateur.disconnect();
  }, []);
  const haut = points ? 16 : 24;
  // Entre deux paquets, le vide d'un trait en plus.
  const placer = (i: number, [trait, vide]: readonly [number, number]): number => i * (trait + vide) + Math.floor(i / 5) * (trait + vide);
  const choisi = PAS.find((p) => placer(sur - 1, p) + p[0] <= largeur);
  const tracer = (de: number, a: number, [trait, vide]: readonly [number, number], h: number): string =>
    Array.from({ length: Math.max(0, a - de) }, (_, i) => `M${placer(de + i, [trait, vide])} ${haut - h}h${trait}v${h}h-${trait}z`).join("");
  return (
    <span class="suite" ref={cadre}>
      {largeur > 0 && (
        <svg width={largeur} height={haut} viewBox={`0 0 ${largeur} ${haut}`} preserveAspectRatio="none" role="img" aria-label={libelle}>
          <title>{libelle}</title>
          {choisi ? <path class="oui" d={tracer(0, n, choisi, haut)} /> : <rect class="oui" width={(n / Math.max(sur, 1)) * largeur} height={haut} />}
          {choisi && points && <path class="non" d={tracer(n, sur, choisi, choisi[0])} />}
        </svg>
      )}
    </span>
  );
}
