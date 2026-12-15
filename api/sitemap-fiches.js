// Sitemap des fiches /boutique/<nom> et /services/<nom>, généré depuis le catalogue
// (complète sitemap.xml qui liste les pages fixes). Uniquement des adresses
// canoniques, publiques, avec leur vraie image. Même règle de section que api/article.js.
const seo = require("./_seo");

module.exports = async (req, res) => {
  res.setHeader("Content-Type", "application/xml; charset=utf-8");
  res.setHeader("Cache-Control", "public, max-age=3600, s-maxage=21600, stale-while-revalidate=86400");
  let rows = [];
  try {
    const data = await seo.rest("catalog_items?select=slug,kind,name,image_urls&slug=not.is.null&order=kind,slug", 6000);
    if (Array.isArray(data)) rows = data;
  } catch (e) { console.error("sitemap-fiches:", String(e).slice(0, 200)); }

  const urls = rows.filter((r) => r.slug).map((r) => {
    const loc = `${seo.SITE_URL}/${seo.sectionOf(r)}/${encodeURIComponent(r.slug)}`;
    const img = (Array.isArray(r.image_urls) ? r.image_urls : []).map(seo.safeImageUrl).filter(Boolean)[0];
    return `  <url>
    <loc>${seo.esc(loc)}</loc>
    <changefreq>weekly</changefreq>
    <priority>0.7</priority>${img ? `
    <image:image><image:loc>${seo.esc(img)}</image:loc><image:title>${seo.esc(seo.cleanText(r.name, 100))}</image:title></image:image>` : ""}
  </url>`;
  });

  res.status(200).send(`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
${urls.join("\n")}
</urlset>`);
};
