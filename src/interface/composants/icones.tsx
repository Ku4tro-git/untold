// Icônes Lucide 1.96 (licence ISC, https://lucide.dev), recopiées pour ne rien charger d'extérieur. Aucune à côté d'un mot qui dit déjà la même chose.
import type { ComponentChildren } from "preact";

const TRACES = {
  fermer: <><path d="M18 6 6 18" /><path d="m6 6 12 12" /></>,
  menu: <><path d="M4 5h16" /><path d="M4 12h16" /><path d="M4 19h16" /></>,
  chevron: <><path d="m6 9 6 6 6-6" /></>,
  alerte: <><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3" /><path d="M12 9v4" /><path d="M12 17h.01" /></>,
  oeil: <><path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0" /><circle cx="12" cy="12" r="3" /></>,
  oeilBarre: <><path d="M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.8 10.8 0 0 1-1.444 2.49" /><path d="M14.084 14.158a3 3 0 0 1-4.242-4.242" /><path d="M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143" /><path d="m2 2 20 20" /></>,
} satisfies Record<string, ComponentChildren>;

export type NomIcone = keyof typeof TRACES;

/** Toujours muette pour un lecteur d'écran : c'est le bouton, le champ ou l'avis qui est nommé. */
export const Icone = ({ nom }: { nom: NomIcone }) => (
  <svg class="icone" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"
    stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    {TRACES[nom]}
  </svg>
);
