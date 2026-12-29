// Le plateau : une question par rangée de trois cases, une case par moteur. Un contour vert dit que la case est acquise,
// un fond vert que le dernier relevé la donne à la marque. Les deux ensemble : elle est tenue.

import { FICHES, MOTEURS } from "../../commun/moteurs.ts";
import { positionDe, type Position } from "../../commun/jeu.ts";
import type { CaseTerrain, Couleur, VueTerrain } from "../../commun/types.ts";
import { compter, typo } from "../format.ts";
import { NomMoteur } from "./moteur.tsx";
import { Traits } from "./traits.tsx";

export const POSITIONS: Record<Position, string> = {
  tenue: "Tenue", a_defendre: "À défendre", a_confirmer: "À confirmer", disputee: "Disputée", adverse: "Prise", libre: "Libre",
};
/** Ce que dit chaque état, dans l'ordre où l'on progresse. */
export const REGLES: ReadonlyArray<readonly [Position, string]> = [
  ["libre", "Aucune marque suivie n'est nommée dans plus de la moitié des réponses"],
  ["adverse", "Un concurrent passe la moitié, et la marque n'est jamais nommée"],
  ["disputee", "La marque est nommée, un concurrent l'est davantage"],
  ["a_confirmer", "La marque passe la moitié, sans concurrent devant elle. Le relevé d'avant ne la donnait pas"],
  ["tenue", "La même chose à deux relevés de suite : la case est acquise"],
  ["a_defendre", "Case acquise que le dernier relevé ne donne plus à la marque. Un deuxième la fera perdre"],
];

export const Pion = ({ position }: { position: Position }) => <span class={`pion ${position}`} aria-hidden="true" />;

type Nom = { id: string; nom: string; couleur: Couleur };
/** Ce qui s'écrit dans la case : le nom de qui la tient quand ce n'est pas le client. */
const legender = (position: Position, rival: Nom | undefined): string => (position === "adverse" ? (rival?.nom ?? POSITIONS.adverse) : POSITIONS[position]);

function Contenu({ passe, rival, traits, muette = false }: { passe: string; rival: Nom | undefined; traits: string; muette?: boolean }) {
  const position = positionDe(passe);
  return <span class={`face ${position}`}><span class="etat">{legender(position, rival)}</span>{traits ? <Traits petit traits={traits} libelle="" /> : muette && <span class="muette">Sans réponse</span>}</span>;
}

/** Un concurrent est nommé dans plus de la moitié des réponses, et la marque ne mène pas. Ils peuvent être plusieurs à la même hauteur. */
export const estFace = (c: CaseTerrain, concurrent: string): boolean => c.rivaux.includes(concurrent) && ["adverse", "disputee", "a_defendre"].includes(positionDe(c.passe));

/** `rang` : ordre dans lequel la case se retourne pendant le dévoilement. Absent : elle n'a pas changé. */
function Tuile({ c, rival, face, rang, titre, choisir }: { c: CaseTerrain; rival: Nom | undefined; face: Nom | null; rang: number | undefined; titre: string; choisir: () => void }) {
  const position = positionDe(c.passe);
  const vise = face !== null && estFace(c, face.id);
  const etat = position === "adverse" && rival ? `prise par ${rival.nom}${c.rivaux.length > 1 ? ` et ${compter(c.rivaux.length - 1, "autre")}` : ""}` : legender(position, rival).toLowerCase();
  return (
    <button
      type="button" class={`tuile ${rang === undefined ? "" : "tourne"} ${face ? (vise ? "visee" : "eteinte") : ""}`} onClick={choisir}
      style={{ ...(rang !== undefined && { "--rang": rang }), ...(vise && face.couleur && { "--rivale": `var(--teinte-${face.couleur})` }) }}
      title={`${etat.replace(/^./, (l) => l.toUpperCase())}${c.n === 0 ? ", sans réponse à ce relevé" : ""}`} aria-label={`${titre} ${FICHES[c.moteur].nom} : ${etat}. ${c.n === 0 ? "Pas de réponse à ce relevé, position gardée" : `Marque nommée dans ${compter(c.nomme, "réponse")} sur ${c.n}`}`} data-change={rang === undefined ? undefined : ""}
    >
      {rang !== undefined && <span class="avant" aria-hidden="true"><Contenu passe={c.passe.slice(0, -1)} rival={undefined} traits="" /></span>}
      <Contenu passe={c.passe} rival={rival} traits={c.traits} muette={c.n === 0} />
    </button>
  );
}

/** Cases dont la position a changé à la dernière manche, dans l'ordre du plateau. */
export const casesChangees = (v: VueTerrain): CaseTerrain[] => {
  const ordre = new Map(v.questions.map((q, i) => [q.id, i]));
  return v.cases.filter((c) => c.passe.replaceAll(".", "").length > 1 && positionDe(c.passe) !== positionDe(c.passe.slice(0, -1)))
    .sort((a, b) => ordre.get(a.question)! - ordre.get(b.question)! || MOTEURS.indexOf(a.moteur) - MOTEURS.indexOf(b.moteur));
};

/** `devoile` : les cases qui ont changé partent de leur position d'avant. `attend` : elles la montrent, sans se retourner encore. */
export function Plateau({ v, theme, face, devoile, attend, choisir }: { v: VueTerrain; theme: string | null; face: string | null; devoile: boolean; attend: boolean; choisir: (c: CaseTerrain) => void }) {
  const marques = new Map(v.marques.map((m) => [m.id, m]));
  const visee = face ? (marques.get(face) ?? null) : null;
  const rangs = new Map(devoile ? casesChangees(v).map((c, i) => [c, i]) : []);
  const parQuestion = new Map<string, CaseTerrain[]>();
  for (const c of v.cases) parQuestion.set(c.question, [...(parQuestion.get(c.question) ?? []), c]);
  const questions = v.questions.filter((q) => theme === null || (q.theme ?? "") === theme);
  const themes = [...new Set(questions.map((q) => q.theme ?? ""))];
  const moteurs = MOTEURS.filter((m) => v.cases.some((c) => c.moteur === m));
  return (
    <div class={`plateau ${attend ? "attend" : ""} ${v.cases.some((c) => c.traits.length > 5) ? "serre" : ""}`} style={{ "--moteurs": moteurs.length }}>
      <div class="tete" aria-hidden="true">{moteurs.map((m) => <span key={m}><NomMoteur moteur={m} /></span>)}</div>
      {themes.map((nom) => {
        const siennes = questions.filter((q) => (q.theme ?? "") === nom);
        return (
          <section key={nom}>
            {(themes.length > 1 || nom) && <h3>{nom || "En cours de classement"}</h3>}
            <ul>{siennes.map((q) => (
              <li key={q.id}>
                <p>{typo(q.texte)}</p>
                <div class="tuiles">{moteurs.map((m) => {
                  const c = parQuestion.get(q.id)?.find((x) => x.moteur === m);
                  return c ? <Tuile key={m} c={c} rival={c.rival ? marques.get(c.rival.id) : undefined} face={visee} rang={rangs.get(c)} titre={typo(q.texte)} choisir={() => choisir(c)} /> : <span key={m} class="hors-jeu" title={`${FICHES[m].nom} n'a pas répondu à ce relevé`} />;
                })}</div>
              </li>
            ))}</ul>
          </section>
        );
      })}
    </div>
  );
}
