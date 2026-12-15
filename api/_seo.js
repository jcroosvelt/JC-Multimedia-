// Module SEO central — utilisé par api/article.js, api/share.js et
// api/sitemap-fiches.js (le préfixe « _ » empêche Vercel d'en faire une route).
// Un seul endroit pour : adresse du site, image par défaut, échappement,
// balises <head> (titre, description, canonical, Open Graph, Twitter) et JSON-LD.
// La clé « anon » est publique par conception (la sécurité repose sur la RLS).

const SUPABASE_URL = "https://tkwrklboqspkzxtlvnzh.supabase.co";
const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRrd3JrbGJvcXNwa3p4dGx2bnpoIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODkxNzk5MzUsImV4cCI6MjEwNDc1NTkzNX0.dt3AQzMMwE02V5wyADCMQBcqL-8mNqKYIvcZOq8WuTw";
const SITE_URL = "https://www.jcmultimedia.online";
const SITE_NAME = "JC Multimedia";
const DEFAULT_IMAGE = { url: `${SITE_URL}/og-image.png`, width: 1200, height: 630, type: "image/png", alt: "JC Multimedia — impression, personnalisation et graphisme à Port-au-Prince" };
const THEME_COLOR = "#0B2158";

function esc(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

// Texte brut, espaces normalisés, coupé proprement à ~155 caractères.
function cleanText(s, max) {
  const t = String(s == null ? "" : s).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  if (!max || t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  const sp = cut.lastIndexOf(" ");
  return (sp > max * 0.6 ? cut.slice(0, sp) : cut).replace(/[\s,;:.\-–—]+$/, "") + "…";
}

// Une image n'est acceptée que si c'est une adresse https publique de notre stockage
// ou de notre site (pas d'image distante arbitraire dans les aperçus).
function safeImageUrl(u) {
  try {
    const url = new URL(String(u));
    if (url.protocol !== "https:") return null;
    const host = url.hostname;
    if (host === "tkwrklboqspkzxtlvnzh.supabase.co" || host === "www.jcmultimedia.online" || host === "jcmultimedia.online") return url.href;
  } catch (_) { /* adresse invalide */ }
  return null;
}

// JSON-LD sûr à insérer dans une balise <script> (aucun « </script> » possible).
function jsonLdTag(obj, id) {
  const json = JSON.stringify(obj).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026");
  return `<script type="application/ld+json"${id ? ` id="${esc(id)}"` : ""}>${json}</script>`;
}

/* Bloc <head> complet. Les attributs id sont ceux que app.js met à jour côté
   navigateur (metaDescriptionTag, ogTitleMeta, canonicalLink…) : on les garde. */
function headBlock(o) {
  const img = o.image || DEFAULT_IMAGE;
  const robots = o.robots || "index, follow, max-image-preview:large";
  const lines = [
    `<title>${esc(o.title)}</title>`,
    `<meta name="description" id="metaDescriptionTag" content="${esc(o.description)}">`,
    `<meta name="robots" content="${esc(robots)}">`,
    `<meta name="theme-color" content="${THEME_COLOR}">`,
    `<link rel="canonical" id="canonicalLink" href="${esc(o.url)}">`,
    `<meta property="og:type" content="${esc(o.ogType || "website")}">`,
    `<meta property="og:site_name" content="${SITE_NAME}">`,
    `<meta property="og:locale" content="fr_FR">`,
    `<meta property="og:title" id="ogTitleMeta" content="${esc(o.title)}">`,
    `<meta property="og:description" id="ogDescriptionMeta" content="${esc(o.description)}">`,
    `<meta property="og:url" id="ogUrlMeta" content="${esc(o.url)}">`,
    `<meta property="og:image" id="ogImageMeta" content="${esc(img.url)}">`,
    `<meta property="og:image:secure_url" content="${esc(img.url)}">`,
  ];
  if (img.type) lines.push(`<meta property="og:image:type" content="${esc(img.type)}">`);
  if (img.width) lines.push(`<meta property="og:image:width" content="${img.width}">`);
  if (img.height) lines.push(`<meta property="og:image:height" content="${img.height}">`);
  lines.push(`<meta property="og:image:alt" content="${esc(img.alt || o.title)}">`);
  (o.ogExtra || []).forEach(([k, v]) => lines.push(`<meta property="${esc(k)}" content="${esc(v)}">`));
  lines.push(
    `<meta name="twitter:card" content="summary_large_image">`,
    `<meta name="twitter:title" id="twitterTitleMeta" content="${esc(o.title)}">`,
    `<meta name="twitter:description" id="twitterDescriptionMeta" content="${esc(o.description)}">`,
    `<meta name="twitter:image" id="twitterImageMeta" content="${esc(img.url)}">`,
    `<meta name="twitter:image:alt" content="${esc(img.alt || o.title)}">`
  );
  return lines.join("\n");
}

// Même logique que injectItemStructuredData() dans app.js (une seule vérité).
function itemJsonLd(item, url, description, rating) {
  const isService = item.kind === "services";
  const data = {
    "@context": "https://schema.org",
    "@type": isService ? "Service" : "Product",
    name: item.name,
    url,
  };
  if (description) data.description = description;
  const images = (Array.isArray(item.image_urls) ? item.image_urls : []).map(safeImageUrl).filter(Boolean);
  if (images.length) data.image = images;
  if (item.code) data[isService ? "serviceType" : "sku"] = item.code;
  if (isService) {
    data.provider = { "@type": "LocalBusiness", name: SITE_NAME, url: SITE_URL };
    data.areaServed = { "@type": "Country", name: "Haïti" };
  } else {
    data.brand = { "@type": "Brand", name: SITE_NAME };
  }
  if (rating && Number(rating.rating_count) > 0) {
    data.aggregateRating = { "@type": "AggregateRating", ratingValue: rating.avg_rating, reviewCount: rating.rating_count };
  }
  const price = Number(isService ? item.starting_price : item.price);
  if (!isService) {
    if (!item.is_dimension_based && Number.isFinite(price)) {
      data.offers = {
        "@type": "Offer", priceCurrency: "HTG", price,
        availability: item.in_stock === false ? "https://schema.org/OutOfStock" : "https://schema.org/InStock",
        url,
      };
    }
  } else if (item.is_dimension_based && Number(item.price_per_sqft) > 0) {
    data.offers = {
      "@type": "Offer",
      priceSpecification: { "@type": "UnitPriceSpecification", price: Number(item.price_per_sqft), priceCurrency: "HTG", unitText: "pi²" },
      url,
    };
  } else if (Number.isFinite(price)) {
    data.offers = { "@type": "Offer", priceCurrency: "HTG", price, url };
  }
  return data;
}

function breadcrumbJsonLd(crumbs) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: crumbs.map((c, i) => ({ "@type": "ListItem", position: i + 1, name: c.name, item: c.url })),
  };
}

// Lecture REST publique (clé anon) avec délai maximal.
async function rest(path, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs || 4000);
  try {
    const resp = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` },
      signal: ctrl.signal,
    });
    if (!resp.ok) throw new Error(`supabase ${resp.status}`);
    return await resp.json();
  } finally {
    clearTimeout(timer);
  }
}

const ITEM_FIELDS = "id,kind,slug,name,seo_title,seo_description,utility,description,image_urls,price,starting_price,in_stock,is_dimension_based,price_per_sqft,code";

function sectionOf(item) { return item.kind === "services" ? "services" : "boutique"; }

function itemMeta(item) {
  const section = sectionOf(item);
  const url = `${SITE_URL}/${section}/${encodeURIComponent(item.slug)}`;
  // Titre/description saisis dans l'admin : utilisés seulement s'ils sont assez complets
  // (un titre « Heat gun » partagé par deux produits créerait des doublons pour Google).
  const customTitle = cleanText(item.seo_title, 70);
  const title = customTitle.length >= 25 ? customTitle : `${cleanText(item.name, 60)} — ${SITE_NAME}`;
  const customDesc = cleanText(item.seo_description, 160);
  const description = (customDesc.length >= 50 ? customDesc : "")
    || cleanText(item.utility, 160) || cleanText(item.description, 160)
    || `${cleanText(item.name, 80)} — disponible chez ${SITE_NAME}, Port-au-Prince.`;
  const photo = (Array.isArray(item.image_urls) ? item.image_urls : []).map(safeImageUrl).find(Boolean);
  const image = photo ? { url: photo, alt: cleanText(item.name, 100) } : DEFAULT_IMAGE;
  const ogExtra = [];
  const price = Number(item.price);
  if (item.kind !== "services" && !item.is_dimension_based && Number.isFinite(price)) {
    ogExtra.push(["product:price:amount", String(price)], ["product:price:currency", "HTG"],
      ["product:availability", item.in_stock === false ? "out of stock" : "in stock"]);
  }
  return { section, url, title, description, image, ogExtra, ogType: item.kind === "services" ? "website" : "product" };
}

module.exports = {
  SITE_URL, SITE_NAME, DEFAULT_IMAGE, THEME_COLOR, ITEM_FIELDS,
  esc, cleanText, safeImageUrl, jsonLdTag, headBlock, itemJsonLd, breadcrumbJsonLd,
  rest, sectionOf, itemMeta,
};
