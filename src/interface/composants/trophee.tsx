// Les signes des trophées. Tous sont faits des traits de la notation : le vert nomme le client, le bleu cite son site, le gris est quelqu'un d'autre.

import type { ComponentChildren } from "preact";
import type { GenreTrophee } from "../../commun/jeu.ts";
import type { Trophee, VueTrophees } from "../../commun/types.ts";
import { datePleine, typo } from "../format.ts";
import { nommerTrophee } from "../jeu.ts";
import { Lien } from "../routeur.tsx";
import { NomMoteur } from "./moteur.tsx";
import { surligner } from "./texte.tsx";

const oui = (x: number, y: number, h: number, l = 4) => <rect class="oui" x={x} y={y} width={l} height={h} />;
const non = (x: number, y: number, h = 4, l = 4) => <rect class="non" x={x} y={y} width={l} height={h} />;

const SIGNES: Record<GenreTrophee, ComponentChildren> = {
  premier_mot: oui(18, 4, 32),
  premiere_source: <>{oui(18, 4, 26)}<rect class="cite" x="8" y="33" width="24" height="4" /></>,
  trois_voix: <>{oui(8, 16, 20)}{oui(18, 10, 26)}{oui(28, 4, 32)}</>,
  seul_en_scene: <>{non(2, 32)}{non(10, 32)}{oui(18, 4, 32)}{non(26, 32)}{non(34, 32)}</>,
  carton_plein: [0, 1, 2].map((l) => [0, 1, 2].map((c) => <rect key={`${l}${c}`} class="oui" x={6 + c * 12} y={4 + l * 12} width="4" height="8" />)),
  renversement: <>{non(2, 8, 28)}{non(10, 18, 18)}{oui(22, 18, 18)}{oui(32, 4, 32)}</>,
  // Le cinquième trait barre les quatre autres, comme on compte des bâtons.
  cinq_de_suite: <>{oui(5, 6, 28)}{oui(13, 6, 28)}{oui(21, 6, 28)}{oui(29, 6, 28)}<path class="barre-du-compte" d="M1 30 39 10" /></>,
  devant: <>{oui(12, 4, 32)}{non(24, 16, 20)}</>,
  theme: <><path class="cadre-du-theme" d="M4 4H36V36H4Z" />{oui(11, 11, 18)}{oui(18, 11, 18)}{oui(25, 11, 18)}</>,
  moitie: <><rect class="oui" x="4" y="4" width="16" height="32" /><path class="cadre-du-theme" d="M20 6H34V34H20" /></>,
  portes_ouvertes: <>{oui(4, 4, 32)}{oui(32, 4, 32)}<rect class="cite" x="12" y="32" width="16" height="4" /></>,
  mission: <><rect class="non" x="2" y="22" width="36" height="2" />{oui(18, 4, 32)}{non(8, 26, 10)}{non(28, 26, 10)}</>,
};

export const Signature = ({ genre, taille = 40 }: { genre: GenreTrophee; taille?: number }) => (
  <svg class="traits signature" width={taille} height={taille} viewBox="0 0 40 40" aria-hidden="true">{SIGNES[genre]}</svg>
);

/** Un trophée et la phrase qui l'a gagné. `rang` : son tour dans le dévoilement, où le nom se surligne sous les yeux. */
export function LigneTrophee({ t, v, rang }: { t: Trophee; v: VueTrophees; rang?: number | undefined }) {
  const date = datePleine(t.preuve?.cree ?? t.gagne);
  return (
    <li class={rang === undefined ? undefined : "balaye"} style={rang === undefined ? undefined : { "--rang": rang }}>
      <Signature genre={t.genre} taille={48} />
      <div>
        <h3>{nommerTrophee(t)}</h3>
        {t.preuve && <blockquote>{surligner(typo(t.preuve.extrait), { marques: v.marques })}</blockquote>}
        {t.genre === "mission" && t.sujet && <p>{typo(t.sujet)}</p>}
        <p class="discret">{t.preuve ? <><NomMoteur moteur={t.preuve.moteur} />, le {date}</> : `Le ${date}`}</p>
        {t.preuve && <p class="discret"><Lien vers={`/clients/${v.client.id}/questions/${t.preuve.questionId}`}>{typo(t.preuve.question)}</Lien></p>}
      </div>
    </li>
  );
}
