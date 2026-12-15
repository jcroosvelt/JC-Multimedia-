// Anciens liens de partage /partage/<section>/<nom> (déjà envoyés sur WhatsApp, etc.).
// Ils continuent de fonctionner : aperçu complet pour les robots, puis redirection
// immédiate vers l'adresse officielle /boutique/<nom> ou /services/<nom>, qui sert
// désormais elle-même les mêmes métadonnées (api/article.js). Cette page est en
// « noindex » et pointe sa canonical vers l'adresse officielle : pas de doublon Google.
const seo = require("./_seo");

const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,120}$/i;

function page(head, pageUrl, label) {
  return `<!doctype html>
<html lang="fr">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
${head}
<meta http-equiv="refresh" content="0; url=${seo.esc(pageUrl)}">
</head>
<body><p>${seo.SITE_NAME} — <a href="${seo.esc(pageUrl)}">${seo.esc(label)}</a></p></body>
</html>`;
}

module.exports = async (req, res) => {
  const q = req.query || {};
  const section = q.section === "services" ? "services" : "boutique";
  const slug = typeof q.slug === "string" ? q.slug : "";

  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400");

  const fallback = (url) => seo.headBlock({
    title: `${seo.SITE_NAME} — Impression, personnalisation, graphisme & solutions digitales`,
    description: "Studio créatif à Port-au-Prince, Haïti : impression, personnalisation, graphisme, branding et web design.",
    url, robots: "noindex, follow",
  });

  if (!SLUG_RE.test(slug)) {
    res.status(200).send(page(fallback(seo.SITE_URL + "/"), seo.SITE_URL + "/", seo.SITE_NAME));
    return;
  }
  const pageUrl = `${seo.SITE_URL}/${section}/${encodeURIComponent(slug)}`;
  try {
    const rows = await seo.rest(`catalog_items?slug=eq.${encodeURIComponent(slug)}&select=${seo.ITEM_FIELDS}&limit=1`);
    const item = Array.isArray(rows) ? rows[0] : null;
    if (!item) { res.status(200).send(page(fallback(pageUrl), pageUrl, seo.SITE_NAME)); return; }
    const meta = seo.itemMeta(item);
    res.status(200).send(page(seo.headBlock({ ...meta, robots: "noindex, follow" }), meta.url, item.name));
  } catch (e) {
    res.status(200).send(page(fallback(pageUrl), pageUrl, seo.SITE_NAME));
  }
};
