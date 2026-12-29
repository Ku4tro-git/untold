// Le tracé d'un site : le U d'Untold, dessiné par ses résultats. Chaque branche est un moteur et avance avec les cases
// que le client y tient. Toutes tenues, les trois se rejoignent et le signe est complet.

import { FICHES, MOTEURS, type MoteurId } from "../../commun/moteurs.ts";
import type { ResumeJeu } from "../../commun/types.ts";
import { compter, enumerer } from "../format.ts";

/** L'axe de chaque branche du logo, de l'extérieur vers l'intérieur : trois demi-cercles qui se rangent côte à côte à droite. */
const BRANCHES: Record<MoteurId, string> = {
  chatgpt: "M2.5 20V29.677A27.5 27.5 0 0 0 57.5 29.677V0",
  gemini: "M12.5 10V29.677A20 20 0 0 0 52.5 29.677V0",
  claude: "M22.5 0V29.677A12.5 12.5 0 0 0 47.5 29.677V0",
};

export type Avancee = ResumeJeu["parMoteur"];

/** Au lieu de "3 sur 8 chez ChatGPT" trois fois : une phrase pour un lecteur d'écran. */
const decrire = (avancee: Avancee): string => enumerer(MOTEURS.flatMap((m) => (avancee[m] ? [`${compter(avancee[m].tenues, "case")} sur ${avancee[m].cases} chez ${FICHES[m].nom}`] : [])));

/** `muet` : le nombre est écrit à côté, le dessin n'a pas à être lu. */
export function Trace({ avancee, taille, muet = false }: { avancee: Avancee; taille: number; muet?: boolean }) {
  return (
    <svg class="trace" width={taille} height={taille} viewBox="0 0 60 60" {...(muet ? { "aria-hidden": "true" as const } : { role: "img" as const, "aria-label": decrire(avancee) })}>
      {MOTEURS.map((m) => {
        const { tenues, aConfirmer, cases } = avancee[m] ?? { tenues: 0, aConfirmer: 0, cases: 0 };
        const part = (n: number): string => `${cases > 0 ? (n / cases) * 100 : 0} 200`;
        return (
          <g key={m}>
            <path class="chemin" d={BRANCHES[m]} />
            {aConfirmer > 0 && <path class="attendue" d={BRANCHES[m]} pathLength={100} style={{ strokeDasharray: part(tenues + aConfirmer) }} />}
            <path class="acquise" d={BRANCHES[m]} pathLength={100} style={{ strokeDasharray: part(tenues) }} />
          </g>
        );
      })}
    </svg>
  );
}
