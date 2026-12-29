export type Apparence = "auto" | "clair" | "sombre";
const CLE = "untold-apparence";

export function apparence(): Apparence {
  try {
    const valeur = localStorage.getItem(CLE);
    return valeur === "clair" || valeur === "sombre" ? valeur : "auto";
  } catch {
    return "auto";
  }
}

export function appliquerApparence(valeur: Apparence): void {
  if (__DEMO__) return;
  if (valeur === "auto") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = valeur === "clair" ? "light" : "dark";
}

export function changerApparence(valeur: Apparence): void {
  try {
    if (valeur === "auto") localStorage.removeItem(CLE);
    else localStorage.setItem(CLE, valeur);
  } catch { /* Stockage indisponible : le choix vaut pour cette page. */ }
  appliquerApparence(valeur);
}
