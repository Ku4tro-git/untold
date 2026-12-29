import { FICHES } from "../commun/moteurs.ts";
import type { LigneExport } from "../commun/types.ts";
import { envoyer, ErreurApi } from "./api.ts";

/**
 * Un tableur exécute une cellule qui commence par =, +, - ou @. Le texte d'un moteur pourrait en
 * profiter : une apostrophe devant ce signe force la lecture en texte. Elle est posée en tête de
 * cellule, et aussi après une virgule ou une tabulation, là où un tableur réglé autrement que sur le
 * point-virgule couperait la phrase.
 */
export const cellule = (valeur: string | number | boolean | null): string => {
  if (valeur === null) return "";
  if (typeof valeur !== "string") return typeof valeur === "number" ? String(valeur) : valeur ? "oui" : "non";
  const neutre = valeur.replace(/(^|[,;\t\r\n])(\s*)(?=[=+\-@])/g, "$1$2'");
  return `"${neutre.replace(/"/g, '""')}"`;
};

const COLONNES = ["Date", "Question", "Catégorie", "Moteur", "Modèle", "Origine", "Nommé", "Site cité", "Rang", "Extrait", "Sources citées", "Marques suivies nommées"];

export function versCsv(lignes: LigneExport[]): string {
  // Le compte d'un client ne reçoit pas les concurrents GEO : la colonne n'existe alors pas.
  const geo = lignes.some((l) => l.geo !== null);
  return [
    (geo ? [...COLONNES, "Concurrents GEO nommés"] : COLONNES).map(cellule).join(";"),
    ...lignes.map((l) => [
      new Date(l.date).toISOString().slice(0, 16).replace("T", " "), l.question, l.theme, FICHES[l.moteur].nom, l.modele,
      l.origine === "api" ? "API" : "Application", l.nomme, l.cite, l.rang, l.extrait, l.sources.map((u) => u.replaceAll(",", "%2C")).join(" "),
      l.marques.join(" | "), ...(geo ? [(l.geo ?? []).join(" | ")] : []),
    ].map(cellule).join(";")),
  ].join("\r\n");
}

/** `filtres` : la suite d'adresse des filtres en cours, comme pour les onglets. */
export async function exporter(id: string, nom: string, filtres: string): Promise<void> {
  if (__DEMO__) throw new ErreurApi(0, "demo", "L'export CSV n'est pas proposé dans la démonstration. Il fonctionne dans l'application installée.");
  const lignes: LigneExport[] = [];
  let suite: string | null = null;
  do {
    const page: { lignes: LigneExport[]; suite: string | null } = await envoyer("GET", `/api/clients/${id}/export?${filtres}${suite ? `&apres=${suite}` : ""}`);
    lignes.push(...page.lignes);
    suite = page.suite;
  } while (suite);
  // L'indicateur d'ordre des octets en tête fait lire les accents correctement par Excel.
  const url = URL.createObjectURL(new Blob(["\uFEFF", versCsv(lignes)], { type: "text/csv;charset=utf-8" }));
  const fichier = nom.normalize("NFD").replace(/[\u0300-\u036F]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  Object.assign(document.createElement("a"), { href: url, download: `untold-${fichier || "client"}.csv` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
