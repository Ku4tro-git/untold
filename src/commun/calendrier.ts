// Prochaine date de relevé, dans le fuseau du client et sans dérive au changement d'heure.

export type Frequence = "quotidien" | "hebdomadaire" | "mensuel" | "manuel";

/** `jour` : 1 (lundi) à 7 pour un rythme hebdomadaire, 1 à 28 pour un rythme mensuel. */
export type Rythme = { frequence: Frequence; jour: number; heure: number; fuseau: string };

type Local = { annee: number; mois: number; jour: number; heure: number; minute: number };

function lireLocal(instant: number, fuseau: string): Local {
  const morceaux = new Intl.DateTimeFormat("en-GB", {
    timeZone: fuseau, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  }).formatToParts(instant);
  const valeur = (type: string): number => Number(morceaux.find((m) => m.type === type)!.value);
  return { annee: valeur("year"), mois: valeur("month"), jour: valeur("day"), heure: valeur("hour"), minute: valeur("minute") };
}

/** Instant UTC d'une heure murale donnée. Deux passes suffisent à absorber un changement d'heure. */
function versInstant(annee: number, mois: number, jour: number, heure: number, fuseau: string): number {
  const vise = Date.UTC(annee, mois - 1, jour, heure);
  let instant = vise;
  for (let i = 0; i < 2; i++) {
    const vu = lireLocal(instant, fuseau);
    instant += vise - Date.UTC(vu.annee, vu.mois - 1, vu.jour, vu.heure, vu.minute);
  }
  return instant;
}

export function prochainReleve(rythme: Rythme, maintenant: number): number | null {
  if (rythme.frequence === "manuel") return null;
  const { annee, mois, jour } = lireLocal(maintenant, rythme.fuseau);
  if (rythme.frequence === "mensuel") {
    for (let ajout = 0; ajout <= 2; ajout++) {
      const instant = versInstant(annee, mois + ajout, Math.min(rythme.jour, 28), rythme.heure, rythme.fuseau);
      if (instant > maintenant) return instant;
    }
    return null;
  }
  for (let ajout = 0; ajout <= 8; ajout++) {
    const instant = versInstant(annee, mois, jour + ajout, rythme.heure, rythme.fuseau);
    if (instant <= maintenant) continue;
    if (rythme.frequence === "quotidien") return instant;
    const jourDeSemaine = new Date(Date.UTC(annee, mois - 1, jour + ajout)).getUTCDay() || 7;
    if (jourDeSemaine === rythme.jour) return instant;
  }
  return null;
}

/** Nombre moyen de relevés par mois, pour estimer une dépense. */
export const relevesParMois = (frequence: Frequence): number =>
  ({ quotidien: 30.4, hebdomadaire: 4.35, mensuel: 1, manuel: 0 })[frequence];

/** Mois comptable au format "2026-12", en UTC comme la facturation des trois fournisseurs. */
export const moisDe = (instant: number): string => new Date(instant).toISOString().slice(0, 7);

export function moisPrecedent(mois: string): string {
  const [annee, numero] = mois.split("-").map(Number) as [number, number];
  return moisDe(Date.UTC(annee, numero - 2, 1));
}
