// Les trophées d'un site. Chacun garde la phrase qui l'a déclenché : la preuve compte plus que la récompense.

import { GENRES_TROPHEE, type GenreTrophee } from "../../commun/jeu.ts";
import type { VueTrophees } from "../../commun/types.ts";
import { useDonnees } from "../api.ts";
import { Attendre, useTitre } from "../composants/base.tsx";
import { EnteteSite } from "../composants/cadre.tsx";
import { Suite } from "../composants/traits.tsx";
import { LigneTrophee, Signature } from "../composants/trophee.tsx";
import { useSite } from "../filtres.tsx";
import { compter } from "../format.ts";
import { TROPHEES } from "../jeu.ts";
import { VuesTerrain } from "./terrain.tsx";

/** Ces deux genres peuvent se gagner plusieurs fois : un concurrent, un thème après l'autre. */
const REPETES: ReadonlySet<GenreTrophee> = new Set(["devant", "theme"]);

export function PageTrophees({ id }: { id: string }) {
  const site = useSite(id);
  const ressource = useDonnees<VueTrophees>(`/api/clients/${id}/trophees`, true);
  useTitre(`Trophées, ${site?.nom ?? ""}`);
  return (
    <>
      <EnteteSite id={id} titre="Terrain" />
      <VuesTerrain id={id} ici="trophees" />
      <Attendre ressource={ressource} lignes={6}>{(v) => {
        const genres = new Set(v.gagnes.map((t) => t.genre));
        const restants = GENRES_TROPHEE.filter((g) => !genres.has(g) || (REPETES.has(g) && v.progres[g]));
        return (
          <>
            <section class="bloc">
              <h2>{v.gagnes.length === 0 ? "Aucun trophée pour l'instant" : compter(v.gagnes.length, "trophée gagné", "trophées gagnés")}</h2>
              {v.gagnes.length === 0 ? <p class="discret">Le premier arrive avec la première réponse qui nomme la marque</p> : <ul class="trophees">{v.gagnes.map((t) => <LigneTrophee key={t.id} t={t} v={v} />)}</ul>}
            </section>
            {restants.length > 0 && (
              <section class="bloc">
                <h2>À gagner</h2>
                <ul class="a-gagner">{restants.map((g) => {
                  const [fait, sur] = v.progres[g] ?? [0, 0];
                  const { unite } = TROPHEES[g];
                  return (
                    <li key={g}>
                      <Signature genre={g} taille={32} />
                      <div><h3>{TROPHEES[g].nom}</h3><p class="discret">{TROPHEES[g].condition}</p></div>
                      {sur > 0 && (unite ? <div class="avancee"><span>{fait} sur {sur} {unite}</span><Suite points n={fait} sur={sur} libelle={`${fait} sur ${sur} ${unite}`} /></div> : <div class="avancee"><span>Une mission est ouverte</span></div>)}
                    </li>
                  );
                })}</ul>
              </section>
            )}
          </>
        );
      }}</Attendre>
    </>
  );
}
