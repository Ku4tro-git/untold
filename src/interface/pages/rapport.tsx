import { useEffect, useState } from "preact/hooks";
import type { PeriodeToute, Rapport } from "../../commun/types.ts";
import { envoyer, messageDe } from "../api.ts";
import { Avis, Bouton, Selection, Squelette, useTitre } from "../composants/base.tsx";
import { PiedLegal } from "../composants/cadre.tsx";
import { avecLogos } from "../composants/moteur.tsx";
import { Logo } from "../composants/logo.tsx";
import { Coupure } from "../filtres.tsx";
import { dateLongue, datePleine } from "../format.ts";
import { prendreSecret } from "../routeur.tsx";
import { PERIODES, reference } from "../textes.ts";
import { Evolution, Incomplet, Mouvements, ParCategorie, PartsDeVoix, QuiEstNomme, SourcesCitees, TableauPointage } from "./pointage.tsx";

/** Rapport ouvert avec un lien. Le jeton est effacé de la barre d'adresse et vit dans la page. */
export function PageRapport() {
  const [jeton] = useState(prendreSecret);
  const [periode, setPeriode] = useState<PeriodeToute>("dernier");
  const [rapport, setRapport] = useState<Rapport | null>(null);
  const [refus, setRefus] = useState<string | null>(null);
  useEffect(() => {
    if (!jeton) { setRefus("Ce lien est incomplet ou a déjà été ouvert dans cet onglet. Rouvrez-le depuis le message reçu."); return; }
    envoyer<Rapport>("POST", "/api/rapport", { jeton, periode }).then(setRapport, (e: unknown) => setRefus(messageDe(e)));
  }, [jeton, periode]);
  useTitre(rapport ? `Rapport, ${rapport.pointage.client.nom}` : "Rapport");
  const p = rapport?.pointage;
  const dernier = p?.releve ?? p?.releves.find((r) => r.statut !== "encours");
  return (
    <main class="rapport" id="contenu">
      <Logo />
      {refus ? <Avis type="erreur">{refus}</Avis> : !p ? <Squelette lignes={8} /> : (
        <>
          <header class="entete">
            <div><h1>{p.client.nom}</h1><p class="discret">{avecLogos("Présence dans les réponses de ChatGPT, Gemini et Claude.")}{rapport.agence ? ` Rapport préparé par ${rapport.agence}.` : ""} {dernier ? `Dernier relevé le ${dateLongue(dernier.cree)}.` : ""}</p></div>
            <div class="actions sans-papier"><Selection discret libelle="Période" valeur={periode} onChange={setPeriode} options={PERIODES} />{!__DEMO__ && <Bouton onClick={() => print()}>Imprimer ou enregistrer en PDF</Bouton>}</div>
          </header>
          {p.total.n === 0 ? <div class="vide"><p>Aucune réponse sur la période</p></div> : (
            <>
              <Coupure depuis={p.depuis} />
              <Incomplet p={p} />
              <TableauPointage p={p} lier={false} contre={reference(periode)} />
              <QuiEstNomme p={p} />
              <Evolution p={p} />
              <PartsDeVoix p={p} />
              <ParCategorie p={p} />
              <div class="duo"><Mouvements p={p} lier={false} /><SourcesCitees p={p} /></div>
              <p class="aide">Mesure faite par les API des trois moteurs. Leurs applications grand public peuvent répondre autrement. Lien valable jusqu'au {datePleine(rapport.expire)}.</p>
            </>
          )}
        </>
      )}
      <PiedLegal />
    </main>
  );
}
