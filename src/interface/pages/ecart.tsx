// L'écart concurrentiel : les questions où la marque manque pendant qu'un concurrent est nommé, et chez quel fournisseur.

import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { FICHES, type MoteurId } from "../../commun/moteurs.ts";
import type { VueEcart } from "../../commun/types.ts";
import { useDonnees } from "../api.ts";
import { Attendre, useTitre } from "../composants/base.tsx";
import { EnteteSite, useSession } from "../composants/cadre.tsx";
import { Icone } from "../composants/icones.tsx";
import { LogoMoteur } from "../composants/moteur.tsx";
import { BarreFiltres, Coupure, useFiltres, useSite } from "../filtres.tsx";
import { compter, nombre, typo } from "../format.ts";
import { Lien } from "../routeur.tsx";
import { VuesConcurrents } from "./concurrents.tsx";

type Ligne = VueEcart["lignes"][number];
/** "question", "nombre", ou l'identifiant d'un concurrent. */
type Tri = { colonne: string; croissant: boolean };

const somme = (parMoteur: Partial<Record<MoteurId, number>> | undefined): number => Object.values(parMoteur ?? {}).reduce((t, n) => t + n, 0);
const nommes = (l: Ligne): number => Object.values(l.nommes).filter((m) => somme(m) > 0).length;

function Tableau({ v }: { v: VueEcart }) {
  const [tri, setTri] = useState<Tri>({ colonne: "nombre", croissant: false });
  // Un concurrent jamais nommé dans ces questions n'aurait qu'une colonne vide.
  const presents = v.concurrents.filter((c) => v.lignes.some((l) => somme(l.nommes[c.id]) > 0));
  const absents = v.concurrents.length - presents.length;
  const valeur = (l: Ligne): number => (tri.colonne === "nombre" ? nommes(l) : somme(l.nommes[tri.colonne]) / Math.max(1, somme(l.n)));
  const parTexte = (a: Ligne, b: Ligne): number => a.texte.localeCompare(b.texte, "fr");
  const lignes = [...v.lignes].sort((a, b) => {
    const ecart = tri.colonne === "question" ? parTexte(a, b) : valeur(a) - valeur(b);
    return (tri.croissant ? ecart : -ecart) || parTexte(a, b);
  });
  const entete = (colonne: string, nom: ComponentChildren, classe = "") => {
    const ici = tri.colonne === colonne;
    return (
      <th scope="col" key={colonne} class={classe} aria-sort={ici ? (tri.croissant ? "ascending" : "descending") : undefined}>
        <button type="button" onClick={() => setTri({ colonne, croissant: ici ? !tri.croissant : colonne === "question" })}><span>{nom}</span><Icone nom="chevron" /></button>
      </th>
    );
  };
  return (
    <>
      <div class="defile" tabIndex={0} role="region" aria-label="Écart concurrentiel"><table class="face-aux-autres">
        <thead><tr>{entete("question", "Question")}{presents.map((c) => entete(c.id, c.nom))}{entete("nombre", "Concurrents", "droite")}</tr></thead>
        <tbody>{lignes.map((l) => (
          <tr key={l.id}>
            <th scope="row"><Lien vers={`/clients/${v.client.id}/questions/${l.id}`}>{typo(l.texte)}</Lien><span class="discret">{l.theme ?? "En cours de classement"}</span></th>
            {presents.map((c) => (
              <td key={c.id}><ul class="logos">{v.moteurs.map((m) => {
                const [k, n] = [l.nommes[c.id]?.[m] ?? 0, l.n[m] ?? 0];
                const phrase = n === 0 ? `${FICHES[m].nom} : pas de réponse` : k === 0 ? `${FICHES[m].nom} ne le nomme pas` : `${FICHES[m].nom} le nomme dans ${compter(k, "réponse")} sur ${nombre(n)}`;
                return <li key={m} class={k > 0 ? "nomme" : undefined} title={phrase}><LogoMoteur moteur={m} /><span class="invisible">{phrase}</span></li>;
              })}</ul></td>
            ))}
            <td class="droite"><span class="compte-rond">{nommes(l)}</span></td>
          </tr>
        ))}</tbody>
      </table></div>
      <p class="discret note">Un logo en couleur : ce fournisseur nomme le concurrent dans au moins une réponse. En gris : il ne le nomme pas.{absents > 0 ? ` ${compter(absents, "concurrent suivi n'apparaît", "concurrents suivis n'apparaissent")} dans aucune de ces questions.` : ""}</p>
    </>
  );
}

export function PageEcart({ id }: { id: string }) {
  const agence = useSession().moi.role !== "client";
  const site = useSite(id);
  const { filtres, changer, adresse } = useFiltres(id);
  const ressource = useDonnees<VueEcart>(`/api/clients/${id}/ecart?${adresse}`, true);
  useTitre(`Écart concurrentiel, ${site?.nom ?? ""}`);
  return (
    <>
      <EnteteSite id={id} titre="Concurrents" />
      <VuesConcurrents id={id} ici="ecart" />
      <BarreFiltres site={id} filtres={filtres} changer={changer} />
      <Attendre ressource={ressource} lignes={8}>{(v) => (
        <>
          <Coupure depuis={v.depuis} />
          <section class="bloc">
            <h2>Écart concurrentiel{v.lignes.length > 0 && <span class="discret">{nombre(v.lignes.length)} sur {compter(v.mesurees, "question mesurée", "questions mesurées")}</span>}</h2>
            <p class="aide">Questions dont aucune réponse ne nomme {v.client.nom}, et où au moins un concurrent est mentionné</p>
            {v.mesurees === 0 ? <p class="discret">Aucune réponse sur la période</p>
              : v.concurrents.length === 0 ? <p class="discret">Aucun concurrent n'est suivi.{agence && <> <Lien class="lien" vers={`/clients/${id}/fiche`}>En ajouter dans la fiche</Lien></>}</p>
                : v.lignes.length === 0 ? <p class="discret">Aucune question dans ce cas : partout où un concurrent est nommé, {v.client.nom} l'est aussi{filtres.moteur === "tous" ? ". Choisissez un seul fournisseur pour voir où il l'oublie" : ""}</p> : <Tableau v={v} />}
          </section>
        </>
      )}</Attendre>
    </>
  );
}
