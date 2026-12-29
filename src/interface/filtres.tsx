// Les filtres communs à tous les onglets d'un site. Ils restent en place quand on passe d'un onglet à l'autre.

import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { MOTEURS, type MoteurId } from "../commun/moteurs.ts";
import { lirePlage, type DateReleve, type FiltreMoteur, type Filtres, type LigneClient, type PeriodeToute, type Plage } from "../commun/types.ts";
import { useDonnees } from "./api.ts";
import { Avis, Selection } from "./composants/base.tsx";
import { useSession } from "./composants/cadre.tsx";
import { NomMoteur } from "./composants/moteur.tsx";
import { dateCourte, datePleine } from "./format.ts";
import { PERIODES } from "./textes.ts";

const NEUTRES: Filtres = { periode: "dernier", moteur: "tous", theme: null, comparer: null };
/** Un compte client passe une fois par mois environ : il ouvre sur trente jours, l'agence sur le relevé du moment. */
const NEUTRES_CLIENT: Filtres = { ...NEUTRES, periode: "30" };

/** Choix gardés d'un onglet à l'autre, jusqu'à la fermeture de la page. La clé porte l'identifiant du site. */
const memoire = new Map<string, unknown>();
export const oublierChoix = (): void => memoire.clear();
export const retenir = (cle: string, valeur: unknown): void => { memoire.set(cle, valeur); };
/** Lit un choix confié par la page d'avant, une seule fois : il ne doit pas resservir à la visite suivante. */
export function usePasse<T>(cle: string, defaut: T): [T, (valeur: T) => void] {
  const [valeur, setValeur] = useState<T>(() => (memoire.has(cle) ? (memoire.get(cle) as T) : defaut));
  useEffect(() => { memoire.delete(cle); }, [cle]);
  return [valeur, setValeur];
}
export function useRetenu<T>(cle: string, defaut: T): [T, (valeur: T) => void] {
  const [valeur, setValeur] = useState<T>(() => (memoire.has(cle) ? (memoire.get(cle) as T) : defaut));
  return [valeur, (suivante) => { retenir(cle, suivante); setValeur(suivante); }];
}

/** Suite d'adresse de ces filtres, pour l'API. */
export const versAdresse = ({ periode, moteur, theme, comparer }: Filtres): string =>
  `periode=${periode}&moteur=${moteur}${theme === null ? "" : `&theme=${encodeURIComponent(theme)}`}${comparer === null ? "" : `&comparer=${comparer}`}`;

export function useFiltres(site: string): { filtres: Filtres; changer: (suite: Partial<Filtres>) => void; adresse: string } {
  const themes = useSite(site)?.themes;
  const [lus, garder] = useRetenu(`filtres:${site}`, useSession().moi.role === "client" ? NEUTRES_CLIENT : NEUTRES);
  // Une catégorie disparue depuis ne filtre plus rien.
  const filtres = lus.theme !== null && themes && !themes.includes(lus.theme) ? { ...lus, theme: null } : lus;
  return { filtres, changer: (suite) => garder({ ...filtres, ...suite }), adresse: versAdresse(filtres) };
}

/** À qui le client est comparé, choix commun à l'aperçu et à l'onglet Concurrents. */
export type Comparees = "suivies" | "geo";
export const useComparees = (site: string): [Comparees, (valeur: Comparees) => void] => useRetenu<Comparees>(`comparees:${site}`, "suivies");
export const ChoixMarques = ({ valeur, onChange }: { valeur: Comparees; onChange: (valeur: Comparees) => void }) => (
  <div class="choix" role="group" aria-label="Marques comparées au client">
    <button type="button" aria-pressed={valeur === "suivies"} onClick={() => onChange("suivies")}>Marques suivies</button>
    <button type="button" aria-pressed={valeur === "geo"} onClick={() => onChange("geo")}>Concurrents GEO</button>
  </div>
);

export const useSite = (id: string): LigneClient | undefined => useSession().clients.donnees?.find((c) => c.id === id);

/** Nom d'un site dans son projet : le domaine quand le projet en a plusieurs, la marque sinon. */
export const nommerSite = (site: LigneClient, tous: LigneClient[]): string =>
  tous.some((c) => c.id !== site.id && c.projet.id === site.projet.id) ? (site.domaine ?? site.nom) : site.nom;

/** Le relevé dont on lit les réponses : le dernier de ceux qu'on a choisis, ou nul pour laisser le serveur prendre le plus récent. */
export const releveLu = (periode: Filtres["periode"]): string | null => lirePlage(periode)?.[1] ?? null;

/** Vrai quand ce filtre laisse passer ce moteur. */
export const retient = (filtre: FiltreMoteur, moteur: MoteurId): boolean => filtre === "tous" || filtre.split(",").includes(moteur);

/** Un, deux ou trois fournisseurs. "Tous" et les trois à la fois disent la même chose. */
function ChoixMoteurs({ valeur, onChange }: { valeur: FiltreMoteur; onChange: (valeur: FiltreMoteur) => void }) {
  const choisis = valeur === "tous" ? [] : MOTEURS.filter((m) => retient(valeur, m));
  const basculer = (moteur: MoteurId): void => {
    const suite = MOTEURS.filter((m) => choisis.includes(m) !== (m === moteur));
    onChange(suite.length === 0 || suite.length === MOTEURS.length ? "tous" : suite.join(","));
  };
  return (
    <div class="choix choix-moteurs" role="group" aria-label="Fournisseurs de réponses">
      <button type="button" aria-pressed={valeur === "tous"} onClick={() => onChange("tous")}>Tous</button>
      {MOTEURS.map((m) => <button type="button" key={m} aria-pressed={choisis.includes(m)} onClick={() => basculer(m)}><NomMoteur moteur={m} /></button>)}
    </div>
  );
}

/** Du premier au dernier relevé voulu. Choisir un début après la fin déplace la fin, et l'inverse. */
function ChoixReleves({ dates, plage, onChange, noms }: { dates: DateReleve[]; plage: Plage | null; onChange: (plage: Plage) => void; noms: [string, string] }) {
  const [lu, luFin] = (plage && lirePlage(plage)) ?? [];
  const [du, au] = [lu ?? dates[0]!.id, luFin ?? dates[0]!.id];
  // La liste va du plus récent au plus ancien.
  const place = (id: string): number => dates.findIndex((d) => d.id === id);
  const nommer = (d: DateReleve): string => `${dateCourte(d.cree)}${d.recues < 0.9 * d.prevues ? ", incomplet" : ""}`;
  const options = (debut: string): Array<[string, string]> => dates.map((d) => [d.id, `${debut} ${nommer(d)}`]);
  return (
    <>
      <Selection discret libelle={noms[0]} valeur={du} onChange={(id) => onChange(`${id}~${place(id) < place(au) ? id : au}`)} options={options("du")} />
      <Selection discret libelle={noms[1]} valeur={au} onChange={(id) => onChange(`${place(id) > place(du) ? id : du}~${id}`)} options={options("au")} />
    </>
  );
}

/** Dit qu'une période trop longue n'a pas été lue en entier. */
export const Coupure = ({ depuis }: { depuis: number | null }) => (depuis === null ? null
  : <p class="discret coupure">Période trop longue pour être lue en entier : seuls les relevés depuis le {datePleine(depuis)} sont comptés</p>);

const CHOISIR = "choisir";

/** `children` : les filtres propres à l'onglet, à la suite des filtres communs. `comparable` : l'onglet montre des écarts avec une autre période. */
export function BarreFiltres({ site, filtres, changer, comparable = false, children }: { site: string; filtres: Filtres; changer: (suite: Partial<Filtres>) => void; comparable?: boolean; children?: ComponentChildren }) {
  const ligne = useSite(site);
  const themes = ligne?.themes ?? [];
  const plage = lirePlage(filtres.periode) ? (filtres.periode as Plage) : null;
  const [parDates, setParDates] = useState(plage !== null);
  const [compare, setCompare] = useState(filtres.comparer !== null);
  // La liste des dates ne se lit que si quelqu'un veut choisir.
  const liste = useDonnees<DateReleve[]>(parDates || compare ? `/api/clients/${site}/releves` : null, true);
  const dates = liste.donnees;
  // Tant que rien n'est choisi, la page garde ses chiffres : on part du dernier relevé, et on compare à celui d'avant.
  useEffect(() => { if (parDates && !plage && dates?.length) changer({ periode: `${dates[0]!.id}~${dates[0]!.id}` }); }, [parDates, dates]);
  useEffect(() => { if (compare && !filtres.comparer && dates?.length) { const autre = dates[1] ?? dates[0]!; changer({ comparer: `${autre.id}~${autre.id}` }); } }, [compare, dates]);
  // "*" ne peut pas être confondu avec une catégorie : elles le voient toujours suivi d'un nom.
  const options: Array<[string, string]> = [["*", "Toutes les catégories"], ...themes.map((t): [string, string] => [`=${t}`, t || "En cours de classement"])];
  const periodes: Array<[string, string]> = [...PERIODES.map(([v, nom]): [string, string] => [v, nom]), [CHOISIR, "Relevés choisis"]];
  return (
    <div class="filtres">
      <Selection discret libelle="Période" valeur={parDates ? CHOISIR : filtres.periode} options={periodes}
        onChange={(v) => { setParDates(v === CHOISIR); if (v !== CHOISIR) changer({ periode: v as PeriodeToute }); }} />
      {parDates && dates && dates.length > 0 && <ChoixReleves dates={dates} plage={plage} noms={["Premier relevé", "Dernier relevé"]} onChange={(periode) => changer({ periode })} />}
      {comparable && (
        <Selection discret libelle="Comparaison" valeur={compare ? CHOISIR : "avant"} options={[["avant", "Comparé à la période d'avant"], [CHOISIR, "Comparé aux relevés"]]}
          onChange={(v) => { setCompare(v === CHOISIR); if (v !== CHOISIR) changer({ comparer: null }); }} />
      )}
      {comparable && compare && dates && dates.length > 0 && <ChoixReleves dates={dates} plage={filtres.comparer} noms={["Premier relevé comparé", "Dernier relevé comparé"]} onChange={(comparer) => changer({ comparer })} />}
      {themes.length > 1 && <Selection discret libelle="Catégorie" valeur={filtres.theme === null ? "*" : `=${filtres.theme}`} onChange={(v) => changer({ theme: v === "*" ? null : v.slice(1) })} options={options} />}
      <ChoixMoteurs valeur={filtres.moteur} onChange={(moteur) => changer({ moteur })} />
      {children}
      {liste.erreur && <Avis type="erreur">{liste.erreur.message}</Avis>}
      {(parDates || compare) && dates?.length === 0 && <p class="discret">Aucun relevé à choisir pour l'instant</p>}
    </div>
  );
}
