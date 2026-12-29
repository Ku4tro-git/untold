// Lisse une courbe sans inventer de valeur : le tracé passe par chaque point mesuré, et ne monte ni ne
// descend jamais au-delà des deux points qui l'encadrent (interpolation cubique monotone de Steffen).

export type Point = [x: number, y: number];
/** Un arc de Bézier : ses deux poignées, puis le point d'arrivée. */
export type Arc = [Point, Point, Point];

function pentes(points: Point[]): number[] {
  const n = points.length;
  const ecarts = Array.from({ length: n - 1 }, (_, i) => ({ h: points[i + 1]![0] - points[i]![0], s: (points[i + 1]![1] - points[i]![1]) / (points[i + 1]![0] - points[i]![0] || 1) }));
  const milieu = Array.from({ length: n }, (_, i) => {
    if (i === 0 || i === n - 1) return 0;
    const [a, b] = [ecarts[i - 1]!, ecarts[i]!];
    const p = (a.s * b.h + b.s * a.h) / (a.h + b.h || 1);
    // Un sommet ou un creux mesuré reste un sommet ou un creux : la pente y est nulle.
    return (Math.sign(a.s) + Math.sign(b.s)) * Math.min(Math.abs(a.s), Math.abs(b.s), Math.abs(p) / 2);
  });
  if (n === 2) return [ecarts[0]!.s, ecarts[0]!.s];
  milieu[0] = (3 * ecarts[0]!.s - milieu[1]!) / 2;
  milieu[n - 1] = (3 * ecarts[n - 2]!.s - milieu[n - 2]!) / 2;
  return milieu;
}

export function arcs(points: Point[]): Arc[] {
  if (points.length < 2) return [];
  const m = pentes(points);
  return points.slice(1).map(([x, y], i) => {
    const [x0, y0] = points[i]!;
    const tiers = (x - x0) / 3;
    return [[x0 + tiers, y0 + tiers * m[i]!], [x - tiers, y - tiers * m[i + 1]!], [x, y]];
  });
}

const ecrire = (p: Point): string => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`;
const suivre = (liste: Arc[]): string => liste.map(([a, b, c]) => `C${ecrire(a)} ${ecrire(b)} ${ecrire(c)}`).join("");

/** Tracé SVG d'une ligne lissée. */
export const tracer = (points: Point[]): string => (points.length === 0 ? "" : `M${ecrire(points[0]!)}${suivre(arcs(points))}`);

/** Surface entre deux lignes lissées, celle du haut à l'aller, celle du bas au retour. */
export function remplir(haut: Point[], bas: Point[]): string {
  if (haut.length < 2) return "";
  const aller = arcs(bas);
  const retour = aller.map(([a, b], i): Arc => [b, a, bas[i]!]).reverse();
  return `${tracer(haut)}L${ecrire(bas.at(-1)!)}${suivre(retour)}Z`;
}
