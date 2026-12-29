import { Lien, useChemin } from "../interface/routeur.tsx";

export function Bandeau() {
  const rapport = useChemin() === "/rapport";
  return (
    <p class="bandeau-demo">
      <span>Démonstration : entreprises, réponses et chiffres inventés.</span>
      {rapport ? <Lien vers="/">Revenir à l'application</Lien> : <Lien vers="/rapport">Voir le rapport envoyé au client</Lien>}
    </p>
  );
}
