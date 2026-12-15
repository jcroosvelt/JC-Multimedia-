// Fiches /boutique/<nom> et /services/<nom> (et anciennes adresses /article/<id>).
// Le HTML renvoyé contient DÈS LA RÉPONSE les vraies balises de la fiche
// (titre, description, canonical, Open Graph, Twitter, JSON-LD) : les robots de
// WhatsApp, Facebook, Messenger, Telegram, LinkedIn, X et Discord n'exécutent pas
// JavaScript et ne verraient sinon que l'aperçu générique.
// Même HTML pour tout le monde (aucun « cloaking ») ; app.js continue de
// remplir la page comme avant. En cas de panne de la base, la page est servie
// telle quelle, sans métadonnées dynamiques, plutôt que de ne rien afficher.

const fs = require("fs");
const path = require("path");
const seo = require("./_seo");

const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,120}$/i;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const SECTIONS = new Set(["boutique", "services"]);

function loadTemplateFromDisk() {
  const candidates = [
    path.join(process.cwd(), "article.html"),
    path.join(__dirname, "..", "article.html"),
  ];
  for (const f of candidates) {
    try { return fs.readFileSync(f, "utf8"); } catch (_) { /* on essaie le suivant */ }
  }
  return null;
}

// Plan de secours : si le fichier n'est pas embarqué avec la fonction, on relit la page
// statique /article.html sur le même site (hôtes de confiance uniquement).
async function loadTemplate(req) {
  const disk = loadTemplateFromDisk();
  if (disk) return disk;
  const host = String((req.headers && req.headers.host) || "");
  if (!/^([a-z0-9-]+\.)*(vercel\.app|jcmultimedia\.online)$/i.test(host)) throw new Error("hôte non autorisé");
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 3000);
  try {
    const resp = await fetch(`https://${host}/article.html`, { signal: ctrl.signal });
    if (!resp.ok) throw new Error("article.html " + resp.status);
    return await resp.text();
  } finally { clearTimeout(timer); }
}

// Retire les balises que headBlock() va remplacer (le JSON-LD existant du site est conservé).
function stripManagedTags(html) {
  return html
    .replace(/<title>[\s\S]*?<\/title>\s*/i, "")
    .replace(/<meta\s+name="description"[^>]*>\s*/gi, "")
    .replace(/<meta\s+name="robots"[^>]*>\s*/gi, "")
    .replace(/<meta\s+name="theme-color"[^>]*>\s*/gi, "")
    .replace(/<meta\s+property="og:[^"]*"[^>]*>\s*/gi, "")
    .replace(/<meta\s+name="twitter:[^"]*"[^>]*>\s*/gi, "")
    .replace(/<link\s+rel="canonical"[^>]*>\s*/gi, "");
}

function inject(html, block) {
  const stripped = stripManagedTags(html);
  return stripped.includes("</head>") ? stripped.replace("</head>", `${block}\n</head>`) : block + stripped;
}

function send(res, status, html, cache) {
  res.statusCode = status;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", cache);
  res.end(html);
}

const CACHE_OK = "public, max-age=0, s-maxage=300, stale-while-revalidate=86400";
const CACHE_NOT_FOUND = "public, max-age=0, s-maxage=60";

module.exports = async (req, res) => {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.statusCode = 405; res.setHeader("Allow", "GET, HEAD"); return res.end("Method Not Allowed");
  }
  const q = req.query || Object.fromEntries(new URL(req.url, "http://x").searchParams);
  const section = SECTIONS.has(q.section) ? q.section : null;
  const slug = typeof q.slug === "string" ? q.slug : "";
  const id = typeof q.id === "string" ? q.id : "";

  let template;
  try { template = await loadTemplate(req); } catch (e) { console.error("article: gabarit indisponible:", String(e).slice(0, 150)); res.statusCode = 500; return res.end("Template indisponible"); }

  const notFound = () => {
    const block = seo.headBlock({
      title: `Article introuvable — ${seo.SITE_NAME}`,
      description: "Cette page n'existe pas ou n'est plus disponible. Découvrez nos produits et services.",
      url: `${seo.SITE_URL}/boutique`, robots: "noindex, follow",
    });
    send(res, 404, inject(template, block), CACHE_NOT_FOUND);
  };

  // Adresse invalide : jamais de requête vers la base.
  if (id ? !ID_RE.test(id) : !(section && SLUG_RE.test(slug))) return notFound();

  let item = null;
  try {
    const filter = id ? `or=(id.eq.${encodeURIComponent(id)},slug.eq.${encodeURIComponent(id)})` : `slug=eq.${encodeURIComponent(slug)}`;
    const rows = await seo.rest(`catalog_items?${filter}&select=${seo.ITEM_FIELDS}&limit=1`);
    item = Array.isArray(rows) ? rows[0] || null : null;
    if (!Array.isArray(rows)) throw new Error("réponse inattendue");
  } catch (e) {
    // Base indisponible : page sans métadonnées dynamiques, jamais mise en cache.
    console.error("article: lecture catalogue impossible:", String(e).slice(0, 200));
    return send(res, 200, template, "no-store");
  }

  if (!item || !item.slug) return notFound();

  const canonicalPath = `/${seo.sectionOf(item)}/${encodeURIComponent(item.slug)}`;
  // Ancienne adresse (/article/<id>) ou mauvaise section : redirection permanente vers la bonne.
  if (id || section !== seo.sectionOf(item) || slug !== item.slug) {
    res.statusCode = 301;
    res.setHeader("Location", canonicalPath);
    res.setHeader("Cache-Control", "public, max-age=0, s-maxage=3600");
    return res.end();
  }

  let rating = null;
  try {
    const r = await seo.rest(`item_rating_summary?catalog_item_id=eq.${encodeURIComponent(item.id)}&select=avg_rating,rating_count&limit=1`, 2500);
    rating = Array.isArray(r) ? r[0] || null : null;
  } catch (_) { /* pas de note : on n'en invente pas */ }

  const meta = seo.itemMeta(item);
  const crumbs = [
    { name: "Accueil", url: `${seo.SITE_URL}/` },
    { name: meta.section === "services" ? "Nos services" : "Boutique", url: `${seo.SITE_URL}/${meta.section}` },
    { name: seo.cleanText(item.name, 80), url: meta.url },
  ];
  const block = [
    seo.headBlock({ ...meta }),
    seo.jsonLdTag(seo.itemJsonLd(item, meta.url, meta.description, rating), "itemStructuredData"),
    seo.jsonLdTag(seo.breadcrumbJsonLd(crumbs)),
  ].join("\n");

  send(res, 200, inject(template, block), CACHE_OK);
};

module.exports._inject = inject; // pour les tests
