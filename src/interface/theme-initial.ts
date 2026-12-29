// Chargé avant l'affichage pour éviter un éclair blanc quand le thème sombre est choisi à la main.
import { apparence, appliquerApparence } from "./theme.ts";

appliquerApparence(apparence());
