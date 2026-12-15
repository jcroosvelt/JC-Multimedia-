#!/usr/bin/env node
// Complète le <head> des pages statiques à partir de seo.config.json.
// - Ne touche jamais aux titres/descriptions/canonical déjà écrits dans chaque page.
// - Ajoute seulement ce qui manque : og:locale, dimensions/type de l'image par défaut,
//   theme-color, twitter:image:alt, robots, fil d'Ariane (BreadcrumbList), WebSite (accueil).
// - Passe twitter:card en « summary_large_image » quand l'image est l'aperçu 1200×630.
// - Idempotent : le bloc géré est entre <!-- seo:extra --> et <!-- /seo:extra -->.
// Utilisation : node scripts/apply-seo.js   (puis commiter le résultat)
const fs = require("fs");
const path = require("path");
const seo = require("../api/_seo");
const cfg = require("../seo.config.json");
const root = path.join(__dirname, "..");
const START = "<!-- seo:extra -->", END = "<!-- /seo:extra -->";
const has = (html, re) => re.test(html);

let changed = 0;
for (const p of cfg.pages) {
  const file = path.join(root, p.file);
  let html = fs.readFileSync(file, "utf8");
  html = html.replace(new RegExp(`\\s*${START}[\\s\\S]*?${END}`), "");

  const usesDefault = has(html, /property="og:image"[^>]*content="https:\/\/www\.jcmultimedia\.online\/og-image\.png"/);
  if (usesDefault) html = html.replace(/(<meta name="twitter:card" content=)"summary"/, '$1"summary_large_image"');

  const extra = [];
  if (!has(html, /property="og:locale"/)) extra.push(`<meta property="og:locale" content="fr_FR">`);
  if (usesDefault) {
    if (!has(html, /property="og:image:width"/)) extra.push(`<meta property="og:image:width" content="1200">`, `<meta property="og:image:height" content="630">`);
    if (!has(html, /property="og:image:type"/)) extra.push(`<meta property="og:image:type" content="image/png">`);
    if (!has(html, /property="og:image:secure_url"/)) extra.push(`<meta property="og:image:secure_url" content="${seo.DEFAULT_IMAGE.url}">`);
    if (!has(html, /property="og:image:alt"/)) extra.push(`<meta property="og:image:alt" content="${seo.esc(seo.DEFAULT_IMAGE.alt)}">`);
    if (!has(html, /name="twitter:image:alt"/)) extra.push(`<meta name="twitter:image:alt" content="${seo.esc(seo.DEFAULT_IMAGE.alt)}">`);
  }
  if (!has(html, /name="theme-color"/)) extra.push(`<meta name="theme-color" content="${seo.THEME_COLOR}">`);
  if (p.robots && !has(html, /name="robots"/)) extra.push(`<meta name="robots" content="${p.robots}">`);

  if (p.breadcrumb) {
    extra.push(seo.jsonLdTag(seo.breadcrumbJsonLd([
      { name: "Accueil", url: `${cfg.siteUrl}/` },
      { name: p.breadcrumb, url: cfg.siteUrl + p.path },
    ])));
  }
  if (p.path === "/") {
    extra.push(seo.jsonLdTag({
      "@context": "https://schema.org", "@type": "WebSite",
      name: seo.SITE_NAME, url: `${cfg.siteUrl}/`, inLanguage: "fr",
    }));
  }

  if (extra.length) {
    html = html.replace("</head>", `${START}\n${extra.join("\n")}\n${END}\n</head>`);
  }
  if (html !== fs.readFileSync(file, "utf8")) { fs.writeFileSync(file, html); changed++; console.log("mis à jour :", p.file); }
}
console.log(changed ? `${changed} page(s) modifiée(s)` : "rien à changer (déjà à jour)");
