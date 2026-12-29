// Construit la démonstration publiable : une page, plus ses réponses enregistrées à côté.
import { build } from "esbuild";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const racine = fileURLToPath(new URL("..", import.meta.url));
const sortie = process.argv[2] ?? `${racine}demo`;
mkdirSync(sortie, { recursive: true });

const remplacer = { name: "demonstration", setup(b) {
  b.onResolve({ filter: /\/transport\.ts$/ }, (a) => (a.importer.includes("/src/interface/") ? { path: `${racine}src/demo/transport.ts` } : undefined));
  b.onResolve({ filter: /\/identite\.ts$/ }, () => ({ path: `${racine}src/demo/identite.ts` }));
} };
const commun = { absWorkingDir: racine, bundle: true, minify: true, write: false, target: ["es2022", "safari16.4"], loader: { ".woff2": "dataurl" }, charset: "utf8", legalComments: "none" };
const [js, css] = await Promise.all([
  build({ ...commun, entryPoints: [`${racine}src/interface/main.tsx`], format: "esm", jsx: "automatic", jsxImportSource: "preact", define: { __DEMO__: "true", __API__: '""', __PAGE__: '""' }, plugins: [remplacer] }),
  build({ ...commun, entryPoints: [`${racine}src/interface/style.css`] }),
]);
const icone = Buffer.from(readFileSync(`${racine}src/interface/public/icone.svg`)).toString("base64");
writeFileSync(`${sortie}/index.html`, `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Untold, démonstration</title>
<meta name="claude:search" content="Démonstration interactive d'Untold, une application qui suit la présence d'une marque dans les réponses de ChatGPT, Gemini et Claude (suivi GEO). On y parcourt trois projets fictifs, dont un à deux sites : aperçu, terrain et trophées, missions, query fan-outs, sources, performance, concurrents, verbatims, accès des robots, dépenses et rapport partagé.">
<link rel="icon" href="data:image/svg+xml;base64,${icone}">
<style>${css.outputFiles[0].text}</style>
</head>
<body>
<div id="app"></div>
<script type="module">${js.outputFiles[0].text.replaceAll("</script", "<\\/script")}</script>
</body>
</html>
`);
console.log("index.html", Math.round((js.outputFiles[0].contents.length + css.outputFiles[0].contents.length) / 1024), "Ko");
