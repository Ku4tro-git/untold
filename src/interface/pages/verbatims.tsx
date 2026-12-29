// Ce que les moteurs disent du client, dans leurs mots : la phrase où chaque réponse le nomme.

import { useMemo, useState } from "preact/hooks";
import { compterMots, contientMot, sansAccent } from "../../commun/mots.ts";
import { MOTEURS, type MoteurId } from "../../commun/moteurs.ts";
import type { VueVerbatims } from "../../commun/types.ts";
import { useDonnees } from "../api.ts";
import { Attendre, useTitre } from "../composants/base.tsx";
import { EnteteSite } from "../composants/cadre.tsx";
import { NomsMoteurs } from "../composants/moteur.tsx";
import { surligner } from "../composants/texte.tsx";
import { BarreFiltres, Coupure, useFiltres, useSite } from "../filtres.tsx";
import { compter, dateCourte, nombre, typo } from "../format.ts";
import { Lien } from "../routeur.tsx";
import { VuesRecherches } from "./recherches.tsx";

type Phrase = VueVerbatims["phrases"][number];
/** La même phrase, reprise dans plusieurs réponses. */
type Reprise = { cle: string; texte: string; reponses: Phrase[]; moteurs: Set<MoteurId> };

const MONTREES = 25;

function Liste({ v, cherche }: { v: VueVerbatims; cherche: string }) {
  const [touche, setTouche] = useState<string | null>(null);
  const [tout, setTout] = useState(false);
  const { reprises, mots } = useMemo(() => {
    const parTexte = new Map<string, Reprise>();
    for (const p of v.phrases) {
      const cle = sansAccent(p.extrait).replace(/[^a-z0-9]+/g, " ").trim();
      const reprise = parTexte.get(cle) ?? { cle, texte: p.extrait, reponses: [], moteurs: new Set<MoteurId>() };
      reprise.reponses.push(p);
      reprise.moteurs.add(p.moteur);
      parTexte.set(cle, reprise);
    }
    const connus = v.marques.flatMap((m) => [m.nom, ...m.variantes]).join(" ");
    return {
      reprises: [...parTexte.values()].sort((a, b) => b.reponses.length - a.reponses.length || b.reponses[0]!.cree - a.reponses[0]!.cree),
      mots: compterMots(v.phrases.map((p) => ({ texte: p.extrait, n: 1, connus }))).filter((m) => m.n > 1 && !/^\d+$/.test(m.cle)).slice(0, 24),
    };
  }, [v]);
  // Un filtre peut faire disparaître le mot choisi : il ne retient alors plus rien.
  const mot = mots.find((m) => m.cle === touche)?.cle ?? null;
  const voulu = sansAccent(cherche.trim());
  const choisies = reprises.filter((r) => (!mot || contientMot(r.texte, mot)) && (!voulu || sansAccent(r.texte).includes(voulu)));
  const visibles = tout ? choisies : choisies.slice(0, MONTREES);
  return (
    <>
      {mots.length > 0 && (
        <section class="bloc">
          <h2>Mots associés au client</h2>
          <ul class="mots">{mots.map((m) => <li key={m.cle}><button type="button" aria-pressed={mot === m.cle} onClick={() => setTouche(mot === m.cle ? null : m.cle)}>{m.mot} <span>{m.n}</span></button></li>)}</ul>
        </section>
      )}
      <section class="bloc">
        <h2>{mot ? `${compter(choisies.length, "phrase différente", "phrases différentes")} avec "${mots.find((m) => m.cle === mot)?.mot}", dans ${compter(choisies.reduce((t, r) => t + r.reponses.length, 0), "réponse")}` : compter(choisies.length, "phrase différente", "phrases différentes")}</h2>
        {choisies.length === 0 ? <p class="discret">Aucune phrase ne contient ces mots</p> : (
          <ul class="verbatims">{visibles.map((r) => {
            const [derniere] = r.reponses;
            const fois = r.reponses.length;
            return (
              <li key={r.cle}>
                <p>{surligner(typo(r.texte), { marques: v.marques.filter((m) => m.estClient) })}</p>
                <p class="discret"><NomsMoteurs moteurs={MOTEURS.filter((m) => r.moteurs.has(m))} />, {fois > 1 ? `${nombre(fois)} réponses, la dernière le ${dateCourte(derniere!.cree)}` : `le ${dateCourte(derniere!.cree)}`}{fois === 1 && derniere!.rang ? `, place ${derniere!.rang}` : ""}{fois === 1 && derniere!.cite ? ", site cité" : ""}</p>
                <p class="discret"><Lien vers={`/clients/${v.client.id}/questions/${derniere!.question}`}>{typo(derniere!.texte)}</Lien></p>
              </li>
            );
          })}</ul>
        )}
        {visibles.length < choisies.length && <button type="button" class="lien" onClick={() => setTout(true)}>Voir les {nombre(choisies.length)} phrases</button>}
        {v.phrases.length < v.n && <p class="discret note">Tirées des {nombre(v.phrases.length)} réponses les plus récentes, sur {nombre(v.n)} qui nomment {v.client.nom}</p>}
      </section>
    </>
  );
}

export function PageVerbatims({ id }: { id: string }) {
  const site = useSite(id);
  const { filtres, changer, adresse } = useFiltres(id);
  const [cherche, setCherche] = useState("");
  const ressource = useDonnees<VueVerbatims>(`/api/clients/${id}/verbatims?${adresse}`, true);
  useTitre(`Verbatims, ${site?.nom ?? ""}`);
  return (
    <>
      <EnteteSite id={id} titre="Query fan-outs" />
      <VuesRecherches id={id} ici="verbatims" />
      <BarreFiltres site={id} filtres={filtres} changer={changer}>
        <input class="cherche" type="search" placeholder="Rechercher" aria-label="Rechercher dans les phrases" value={cherche} onInput={(e) => setCherche(e.currentTarget.value)} />
      </BarreFiltres>
      <Attendre ressource={ressource} lignes={8}>{(v) => v.phrases.length === 0
        ? <div class="vide"><p>{v.n === 0 ? `Aucune réponse ne nomme ${v.client.nom} sur la période` : "Le texte de ces réponses a été effacé à la fin de sa durée de conservation"}</p></div>
        : <><Coupure depuis={v.depuis} /><Liste v={v} cherche={cherche} /></>}</Attendre>
    </>
  );
}
