#!/usr/bin/env node
/*
 * generate-product-pages.js
 * ---------------------------------------------------------------------------
 * Static SEO page generator for Expert Hardware.
 *
 * WHY: the storefront (index.html) renders every product client-side from
 * Supabase, so no individual product has a crawlable URL and Google cannot
 * surface individual products. This script pre-renders one real, static HTML
 * page per product into /product/<slug>.html — each with its own <title>,
 * meta description, canonical, Open Graph / Twitter tags and JSON-LD Product
 * schema visible in the initial HTML (no JS required) — and rebuilds
 * sitemap.xml so Google can discover them all.
 *
 * It has NO external dependencies (built-in fetch + fs only) so it runs
 * anywhere Node 18+ is available (locally and in GitHub Actions).
 *
 * Data source: the live Supabase project. The URL + public anon key are read
 * straight out of code/js/01-config-data.js (the same values the site itself uses)
 * so there is no second copy of any secret to keep in sync.
 *
 * Local testing: set SEO_FIXTURE=/path/to/fixture.json to render from a local
 * JSON snapshot instead of hitting Supabase (used by the sandbox test — a
 * no-op in production where the env var is unset).
 * ---------------------------------------------------------------------------
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
// SEO_OUT redirects output to a scratch dir for local testing; unset in
// production, where pages are written into the repo for GitHub Pages to serve.
const OUT_BASE = process.env.SEO_OUT ? path.resolve(process.env.SEO_OUT) : ROOT;
const OUT_DIR = path.join(OUT_BASE, 'product');
const MANIFEST_PATH = path.join(OUT_BASE, 'sitemap-manifest.json');
const SITE_BASE = 'https://expertshardware.com/';
const TODAY = new Date().toISOString().slice(0, 10);
// Floor for the empty-data guard. If the generator ever ends up with fewer
// products than this (RLS flip, Supabase outage returning [], bad fixture),
// we hard-fail instead of overwriting the sitemap with next-to-nothing and
// quietly de-indexing the whole catalog. SEO_MIN_PRODUCTS=0 disables it for
// the rare case where you really do want to publish an empty-catalog site.
const MIN_PRODUCTS = Number.isFinite(parseInt(process.env.SEO_MIN_PRODUCTS, 10))
  ? parseInt(process.env.SEO_MIN_PRODUCTS, 10)
  : 500;

// ── Supabase config (read from the site's own file — no separate secret) ────
function readSupabaseConfig() {
  const src = fs.readFileSync(path.join(ROOT, 'code', 'js', '01-config-data.js'), 'utf8');
  const urlM = src.match(/const\s+SB_URL\s*=\s*'([^']+)'/);
  const keyM = src.match(/const\s+SB_KEY\s*=\s*(?:atob\('([^']+)'\)|'([^']+)')/);
  if (!urlM || !keyM) throw new Error('Could not read SB_URL / SB_KEY from code/js/01-config-data.js');
  const SB_URL = urlM[1];
  const SB_KEY = keyM[1] ? Buffer.from(keyM[1], 'base64').toString('utf8') : keyM[2];
  return { SB_URL, SB_KEY };
}

async function sbGet(SB_URL, SB_KEY, query) {
  const res = await fetch(SB_URL + '/rest/v1/' + query, {
    headers: { apikey: SB_KEY, Authorization: 'Bearer ' + SB_KEY }
  });
  if (!res.ok) throw new Error('Supabase ' + query + ' -> HTTP ' + res.status);
  return res.json();
}

// Paged fetch. Supabase caps a single REST response at 1000 rows, so a plain
// sbGet silently truncates any table larger than that (expert_products has
// ~1600 rows here, expert_stock ~1700). `orderCol` gives a stable page order.
async function sbGetAll(SB_URL, SB_KEY, query, orderCol) {
  const PAGE = 1000;
  const sep = query.includes('?') ? '&' : '?';
  const all = [];
  for (let offset = 0; ; offset += PAGE) {
    const page = await sbGet(SB_URL, SB_KEY,
      query + sep + 'order=' + orderCol + '.asc&limit=' + PAGE + '&offset=' + offset);
    all.push(...page);
    if (page.length < PAGE) return all;
  }
}

// Soft wrapper: for tables whose absence shouldn't kill the whole regen
// (reviews, aux settings), log the error and fall back to an empty value.
// Hard-failing on these would mean one 5xx on a non-essential table silently
// prevents sitemap updates for a day.
async function sbGetSoft(SB_URL, SB_KEY, query, fallback) {
  try {
    return await sbGet(SB_URL, SB_KEY, query);
  } catch (e) {
    console.warn('WARN: non-critical Supabase query failed (' + query + '): ' + e.message + ' — using fallback');
    return fallback;
  }
}

// ── Load everything the pages need, from Supabase or a local fixture ────────
async function loadData() {
  if (process.env.SEO_FIXTURE) {
    const fx = JSON.parse(fs.readFileSync(process.env.SEO_FIXTURE, 'utf8'));
    return {
      products: fx.products || [],
      photos: fx.photos || [],
      hidden: fx.hidden || [],
      stock: fx.stock || [],
      reviews: fx.reviews || [],
      skuMap: fx.skuMap || {},
      brandMap: fx.brandMap || {},
      keywords: fx.keywords || {},
      hiddenPrices: fx.hiddenPrices || {},
      variantMap: fx.variantMap || {}
    };
  }
  const { SB_URL, SB_KEY } = readSupabaseConfig();
  // Critical tables (products, photos, hidden, stock): if any of these fail
  // we hard-fail the run, because the sitemap/pages would be meaningfully
  // wrong without them. Aux tables (reviews, settings) use soft fallbacks:
  // missing reviews just drop the aggregateRating; missing settings just
  // drop brand/SKU/variant/keyword enrichment — none of that would wipe
  // the catalog, so one flaky aux query shouldn't block a whole day of
  // sitemap updates.
  const [products, photos, hidden, stock, reviews, settings] = await Promise.all([
    // Shared Supabase project: auto-parts uses IDs 1006-4680, so keep only this store's (base < 1000, catalog >= 100000).
    sbGetAll(SB_URL, SB_KEY, 'expert_products?select=id,name,category,price,img_url,hidden,description,created_at&or=(id.lt.1000,id.gte.100000)', 'id'),
    sbGetAll(SB_URL, SB_KEY, 'expert_photos?select=product_id,img_url', 'product_id'),
    sbGetAll(SB_URL, SB_KEY, 'expert_hidden?select=product_id', 'product_id'),
    sbGetAll(SB_URL, SB_KEY, 'expert_stock?select=product_id,qty', 'product_id'),
    sbGetSoft(SB_URL, SB_KEY, 'expert_reviews?select=product_id,rating', []),
    sbGetSoft(SB_URL, SB_KEY, 'expert_settings?key=in.(sku_map,brand_map,product_keywords,hidden_prices,product_variants,cat_hidden,cat_labels)&select=key,value', [])
  ]);
  const settingVal = (k) => {
    const row = settings.find((s) => s.key === k);
    if (!row || !row.value) return {};
    try { return JSON.parse(row.value) || {}; } catch (_) { return {}; }
  };
  return {
    products, photos, hidden, stock, reviews,
    skuMap: settingVal('sku_map'),
    brandMap: settingVal('brand_map'),
    keywords: settingVal('product_keywords'),
    hiddenPrices: settingVal('hidden_prices'),
    variantMap: settingVal('product_variants'),
    catHidden: settingVal('cat_hidden'),
    catLabels: settingVal('cat_labels')
  };
}

// ── Manifest (prev hash + lastmod per product) ──────────────────────────────
// Keeps lastmod honest: a product's lastmod only bumps to TODAY when its
// generated content actually changed. Google ignores lastmod when it's
// "consistently inaccurate" — this prevents the daily workflow from
// rewriting every URL to today's date on every run.
function loadManifest() {
  try {
    const raw = fs.readFileSync(MANIFEST_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    return (parsed && typeof parsed === 'object') ? parsed : {};
  } catch (_) {
    return {};
  }
}
function hashProduct(p) {
  // Fields that materially affect the generated page or sitemap entry.
  // Order matters so the hash is stable across runs.
  const payload = JSON.stringify([
    p.name, p.brand, p.category, p.price, p.priceHidden,
    p.desc, p.image, p.sku, p.keywords, p.variants,
    p.availability, Math.round((p.reviewAvg || 0) * 10) / 10, p.reviewCount || 0
  ]);
  return crypto.createHash('sha1').update(payload).digest('hex');
}

// ── Helpers ─────────────────────────────────────────────────────────────────
// slugify + productSlug are mirrored verbatim in code/js/02-catalog-render.js so the
// storefront's card links point at exactly the files this script writes.
function slugify(s) {
  return String(s == null ? '' : s)
    .normalize('NFKD').replace(/[̀-ͯ]/g, '') // strip accents
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')
    .slice(0, 80)
    .replace(/-+$/, '');
}
// A trailing "-<id>" guarantees a unique, collision-free URL without needing a
// global dedupe pass, and lets the client compute the identical slug from just
// the product's name + id. Arabic / empty names fall back to "product-<id>".
function productSlug(p) {
  return (slugify(p.name) || 'product') + '-' + p.id;
}

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function isHttp(u) { return typeof u === 'string' && (u.startsWith('http://') || u.startsWith('https://')); }
// Most img_url values in the DB are absolute links on the OLD GitHub Pages host,
// which now only 301s (twice) to this domain. Point crawlers straight at the real URL.
function fixImg(u) {
  return typeof u === 'string'
    ? u.replace(/^https?:\/\/mukarramkebra\.github\.io\/Hardware-Website\//i, SITE_BASE)
    : u;
}
const WA_NUMBER = '96597474193';
// Names come from the storefront's category tiles (index.html), overridden by
// the admin's renames (cat_labels), so pages and links match what visitors see.
const CAT_LABELS = {};
function loadCatLabels(renames) {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  for (const m of html.matchAll(/data-cat="([^"]+)"[^>]*>\s*<h3>([^<]+)<\/h3>/g)) CAT_LABELS[m[1]] = m[2].trim();
  Object.assign(CAT_LABELS, renames);
}
function catLabel(slug) {
  return CAT_LABELS[slug] || String(slug || 'products').replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}
function catUrl(slug) { return slugify(catLabel(slug)) || slug; }
function clip(s, n) { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s; }

function skuLabel(id, skuMap) {
  const val = skuMap[String(id)];
  if (val === undefined || val === null || val === '') return 'SKU-' + String(id).padStart(4, '0');
  return /^\d{1,4}$/.test(String(val)) ? 'SKU-' + String(val).padStart(4, '0') : String(val);
}

// Flags products whose generated <title> would be identical to another's, so
// renderPage() can disambiguate them with the SKU (duplicate titles compete
// with each other in search results).
function markDuplicateTitles(products) {
  const key = (p) => {
    const brandTxt = (p.brand && p.brand !== 'Generic') ? p.brand : '';
    return clip(brandTxt ? p.name + ' — ' + brandTxt : p.name, 65).toLowerCase();
  };
  const counts = {};
  for (const p of products) counts[key(p)] = (counts[key(p)] || 0) + 1;
  for (const p of products) p.dupTitle = counts[key(p)] > 1;
}

// ── Page template ───────────────────────────────────────────────────────────
function renderPage(p) {
  const url = SITE_BASE + 'product/' + p.slug + '.html';
  const brandTxt = (p.brand && p.brand !== 'Generic') ? p.brand : '';
  const catTxt = p.category ? catLabel(p.category) : '';
  const titleName = brandTxt ? p.name + ' — ' + brandTxt : p.name;
  // Products whose name/brand collapse to an identical title (size/pack variants
  // listed as separate products) get their SKU appended — see markDuplicateTitles().
  const title = p.dupTitle
    ? clip(titleName, 50) + ' (' + p.sku + ') | Expert Hardware Kuwait'
    : clip(titleName, 65) + ' | Expert Hardware Kuwait';
  const descBase = p.desc
    ? p.desc
    : [brandTxt, p.name, catTxt ? 'in ' + catTxt : '', 'Buy from Expert Hardware, a wholesale & retail hardware store in Kuwait City.']
        .filter(Boolean).join(' ');
  const metaDesc = clip(descBase, 155);
  const priceShown = (p.price > 0 && !p.priceHidden);
  const inStock = p.availability !== 'out-of-stock';
  const ogImage = isHttp(p.image) ? p.image : SITE_BASE + 'logo.png';

  // JSON-LD Product — same shape as _injectProductSchema() in the storefront
  const product = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: p.name,
    description: p.desc || undefined,
    sku: p.sku,
    brand: brandTxt ? { '@type': 'Brand', name: brandTxt } : undefined,
    category: p.category ? catLabel(p.category) : undefined,
    keywords: p.keywords || undefined,
    image: isHttp(p.image) ? p.image : undefined,
    aggregateRating: (p.reviewCount > 0) ? {
      '@type': 'AggregateRating',
      ratingValue: Math.round(p.reviewAvg * 10) / 10,
      reviewCount: p.reviewCount
    } : undefined,
    offers: priceShown ? {
      '@type': 'Offer',
      priceCurrency: 'KWD',
      price: p.price,
      priceValidUntil: new Date(Date.now() + 365 * 864e5).toISOString().slice(0, 10),
      itemCondition: 'https://schema.org/NewCondition',
      availability: inStock ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
      url: url
    } : undefined
  };
  const breadcrumb = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: p.category ? [
      { '@type': 'ListItem', position: 1, name: 'Home', item: SITE_BASE },
      { '@type': 'ListItem', position: 2, name: catLabel(p.category), item: SITE_BASE + 'category/' + catUrl(p.category) + '.html' },
      { '@type': 'ListItem', position: 3, name: p.name, item: url }
    ] : [
      { '@type': 'ListItem', position: 1, name: 'Home', item: SITE_BASE },
      { '@type': 'ListItem', position: 2, name: p.name, item: url }
    ]
  };
  const jsonld = (o) => JSON.stringify(o, (k, v) => v === undefined ? undefined : v);

  const priceHtml = priceShown
    ? `<p class="p-price">${p.price.toFixed(3)} <span>KWD</span></p>`
    : `<p class="p-price p-ask">Price on request</p>`;
  const availHtml = priceShown
    ? `<p class="p-avail ${inStock ? 'in' : 'out'}">${inStock ? '✔ In stock' : '✖ Out of stock'}</p>`
    : '';
  const imgHtml = `<img class="p-img" src="${esc(ogImage)}" alt="${esc(p.name)}" width="480" height="480" />`;
  // Mirrors the storefront's variant price gating (code/js/02-catalog-render.js
  // cardVariantChange / the select options): only show a per-option price
  // when prices aren't hidden and the option's price actually differs.
  const variantsHtml = (p.variants && p.variants.length)
    ? `<div class="p-variants">
        <p class="p-variants-label">Available options:</p>
        <ul class="p-variants-list">
          ${p.variants.map((v) => `<li>${esc(v.label)}${(priceShown && v.price > 0 && v.price !== p.price) ? ' — ' + v.price.toFixed(3) + ' KWD' : ''}</li>`).join('')}
        </ul>
      </div>`
    : '';

  return `<!DOCTYPE html>
<html lang="en" dir="ltr">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="color-scheme" content="light" />
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(metaDesc)}" />
  <link rel="canonical" href="${esc(url)}" />
  <meta name="robots" content="index, follow" />
  <meta property="og:type" content="product" />
  <meta property="og:site_name" content="Expert Hardware" />
  <meta property="og:title" content="${esc(titleName)}" />
  <meta property="og:description" content="${esc(metaDesc)}" />
  <meta property="og:url" content="${esc(url)}" />
  <meta property="og:image" content="${esc(ogImage)}" />
  ${priceShown ? `<meta property="product:price:amount" content="${p.price}" />
  <meta property="product:price:currency" content="KWD" />` : ''}
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${esc(titleName)}" />
  <meta name="twitter:description" content="${esc(metaDesc)}" />
  <meta name="twitter:image" content="${esc(ogImage)}" />
  <link rel="icon" type="image/png" href="../favicon.png" />
  <link rel="stylesheet" href="../code/css/01-base.css" />
  <script type="application/ld+json">${jsonld(product)}</script>
  <script type="application/ld+json">${jsonld(breadcrumb)}</script>
  <style>
    body{margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#1a1a1a;background:#f6f7f9}
    .p-header{display:flex;align-items:center;gap:10px;padding:14px 20px;background:#fff;border-bottom:1px solid #e5e7eb}
    .p-header img{height:34px;width:auto}
    .p-header a{display:flex;align-items:center;gap:10px;text-decoration:none;color:#c8151b;font-weight:800;font-size:18px}
    main{max-width:960px;margin:0 auto;padding:22px 20px 60px}
    .crumb{font-size:13px;color:#6b7280;margin:4px 0 18px}
    .crumb a{color:#6b7280;text-decoration:none}
    .p-wrap{display:flex;gap:32px;flex-wrap:wrap;background:#fff;border:1px solid #e5e7eb;border-radius:14px;padding:24px}
    .p-img{width:min(420px,100%);height:auto;object-fit:contain;border-radius:10px;background:#fafafa;border:1px solid #eee}
    .p-info{flex:1;min-width:260px}
    .p-brand{font-size:12px;font-weight:700;letter-spacing:.5px;color:#c8151b;text-transform:uppercase;margin:0 0 6px}
    h1{font-size:26px;line-height:1.25;margin:0 0 8px}
    .p-sku{font-size:12px;color:#9ca3af;margin:0 0 14px}
    .p-price{font-size:28px;font-weight:800;margin:0 0 4px}
    .p-price span{font-size:15px;font-weight:600;color:#6b7280}
    .p-price.p-ask{font-size:18px;color:#6b7280}
    .p-avail{font-size:14px;font-weight:700;margin:0 0 16px}
    .p-avail.in{color:#16a34a}.p-avail.out{color:#dc2626}
    .p-variants{margin:0 0 16px}
    .p-variants-label{font-size:13px;font-weight:700;color:#374151;margin:0 0 6px}
    .p-variants-list{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:8px}
    .p-variants-list li{font-size:13px;color:#374151;background:#f3f4f6;border:1px solid #e5e7eb;border-radius:8px;padding:6px 12px}
    .p-desc{font-size:15px;line-height:1.7;color:#374151;margin:0 0 22px;white-space:pre-line}
    .p-btn{display:inline-block;background:#c8151b;color:#fff;text-decoration:none;font-weight:700;padding:13px 22px;border-radius:10px;font-size:15px}
    .p-back{display:inline-block;margin-left:14px;color:#6b7280;text-decoration:none;font-size:14px}
    .p-wa{background:#16a34a}
    .p-related{margin-top:26px;background:#fff;border:1px solid #e5e7eb;border-radius:14px;padding:18px 24px}
    .p-related h2{font-size:17px;margin:0 0 10px}
    .p-related ul{margin:0 0 10px;padding-left:18px;columns:2;font-size:14px;line-height:1.9}
    .p-related a{color:#c8151b;text-decoration:none}
    footer{max-width:960px;margin:0 auto;padding:24px 20px;color:#6b7280;font-size:13px;line-height:1.7}
    @media(max-width:640px){.p-wrap{padding:16px}h1{font-size:22px}.p-related ul{columns:1}}
  </style>
</head>
<body>
  <header class="p-header">
    <a href="../"><img src="../logo.webp" alt="Expert Hardware Kuwait" />Expert Hardware</a>
  </header>
  <main>
    <nav class="crumb"><a href="../">Home</a> &rsaquo; ${p.category ? `<a href="../category/${esc(catUrl(p.category))}.html">${esc(catLabel(p.category))}</a>` : 'Products'} &rsaquo; ${esc(clip(p.name, 40))}</nav>
    <div class="p-wrap">
      ${imgHtml}
      <div class="p-info">
        ${brandTxt ? `<p class="p-brand">${esc(brandTxt)}</p>` : ''}
        <h1>${esc(p.name)}</h1>
        <p class="p-sku">${esc(p.sku)}</p>
        ${priceHtml}
        ${availHtml}
        ${variantsHtml}
        ${p.desc ? `<div class="p-desc">${esc(p.desc)}</div>` : ''}
        ${priceShown ? '' : `<p><a class="p-btn p-wa" href="https://wa.me/${WA_NUMBER}?text=${encodeURIComponent('Hi, I want this ' + p.name + ' (' + p.sku + ') price')}" rel="nofollow">Ask price on WhatsApp</a></p>`}
        <a class="p-btn" href="../?q=${encodeURIComponent(p.name)}">View in store &amp; order &rarr;</a>
        <a class="p-back" href="../catalog.html">&larr; Browse all products</a>
      </div>
    </div>
    ${(p.related && p.related.length) ? `<section class="p-related">
      <h2>More ${esc(catLabel(p.category))}</h2>
      <ul>
        ${p.related.map((r) => `<li><a href="${esc(r.slug)}.html">${esc(r.name)}</a></li>`).join('\n        ')}
      </ul>
      <p><a href="../category/${esc(catUrl(p.category))}.html">See all ${esc(catLabel(p.category))} &rarr;</a></p>
    </section>` : ''}
    <footer>
      <strong>Expert Hardware</strong> — wholesale &amp; retail hardware store in Kuwait City.
      Hand tools, power tools, welding machines, fasteners, safety gear and more.
      <br />This page is a catalog listing; browse the full store to order.
    </footer>
  </main>
</body>
</html>
`;
}

// ── Crawlable hub pages (/catalog.html + /category/<slug>.html) ─────────────
// The storefront is a JS single-page app, so before these existed the ONLY way
// Google could find a product page was the sitemap (hence "Discovered - currently
// not indexed"). These are plain static HTML with real <a href> links:
// home -> catalog -> category -> product, and every product links back up.
function renderHubShell({ title, desc, url, h1, intro, body, rootPrefix, crumbs, extraLd }) {
  const ld = [{
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: crumbs.map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, item: c.url }))
  }].concat(extraLd || []);
  return `<!DOCTYPE html>
<html lang="en" dir="ltr">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(desc)}" />
  <link rel="canonical" href="${esc(url)}" />
  <meta name="robots" content="index, follow" />
  <meta property="og:type" content="website" />
  <meta property="og:site_name" content="Expert Hardware" />
  <meta property="og:title" content="${esc(title)}" />
  <meta property="og:description" content="${esc(desc)}" />
  <meta property="og:url" content="${esc(url)}" />
  <link rel="icon" type="image/png" href="${rootPrefix}favicon.png" />
${ld.map((o) => `  <script type="application/ld+json">${JSON.stringify(o)}</script>`).join('\n')}
  <style>
    body{margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#1a1a1a;background:#f6f7f9}
    .p-header{display:flex;align-items:center;gap:10px;padding:14px 20px;background:#fff;border-bottom:1px solid #e5e7eb}
    .p-header img{height:34px;width:auto}
    .p-header a{display:flex;align-items:center;gap:10px;text-decoration:none;color:#c8151b;font-weight:800;font-size:18px}
    main{max-width:1000px;margin:0 auto;padding:22px 20px 60px}
    .crumb{font-size:13px;color:#6b7280;margin:4px 0 18px}.crumb a{color:#6b7280;text-decoration:none}
    h1{font-size:26px;margin:0 0 8px}.intro{color:#4b5563;line-height:1.6;margin:0 0 22px;max-width:760px}
    .grid{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:8px 18px}
    .grid li{font-size:14px;line-height:1.5;padding:4px 0;border-bottom:1px solid #eceef1}
    .grid a{color:#1a1a1a;text-decoration:none}.grid a:hover{color:#c8151b}
    .grid small{color:#9ca3af;margin-left:6px}
    .cats{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:12px}
    .cats a{display:block;background:#fff;border:1px solid #e5e7eb;border-radius:12px;padding:14px 16px;text-decoration:none;color:#1a1a1a;font-weight:700}
    .cats a span{display:block;font-weight:400;font-size:13px;color:#6b7280;margin-top:2px}
    .cats a:hover{border-color:#c8151b;color:#c8151b}
    footer{max-width:1000px;margin:0 auto;padding:24px 20px;color:#6b7280;font-size:13px;line-height:1.7}
  </style>
</head>
<body>
  <header class="p-header">
    <a href="${rootPrefix}"><img src="${rootPrefix}logo.webp" alt="Expert Hardware Kuwait" />Expert Hardware</a>
  </header>
  <main>
    <nav class="crumb">${crumbs.map((c, i) => i === crumbs.length - 1 ? esc(c.name) : `<a href="${esc(c.href)}">${esc(c.name)}</a>`).join(' &rsaquo; ')}</nav>
    <h1>${esc(h1)}</h1>
    <p class="intro">${intro}</p>
${body}
  </main>
  <footer>
    <strong>Expert Hardware</strong> — wholesale &amp; retail hardware store in Kuwait City.
    Order or ask for prices on WhatsApp: <a href="https://wa.me/${WA_NUMBER}" rel="nofollow">+965 9747 4193</a>.
  </footer>
</body>
</html>
`;
}

function renderCategoryPage(slug, items) {
  const label = catLabel(slug);
  const url = SITE_BASE + 'category/' + catUrl(slug) + '.html';
  return renderHubShell({
    title: `${label} in Kuwait | Expert Hardware Kuwait`,
    desc: clip(`Browse ${items.length} ${label.toLowerCase()} products at Expert Hardware, a wholesale & retail hardware store in Kuwait City. Ask for prices on WhatsApp.`, 155),
    url, h1: label, rootPrefix: '../',
    intro: `${items.length} ${esc(label.toLowerCase())} products available from Expert Hardware, Kuwait City. Open any product for details, or ask for the price on WhatsApp.`,
    crumbs: [
      { name: 'Home', href: '../', url: SITE_BASE },
      { name: 'All products', href: '../catalog.html', url: SITE_BASE + 'catalog.html' },
      { name: label, href: '', url }
    ],
    body: `    <ul class="grid">\n${items.map((p) => `      <li><a href="../product/${esc(p.slug)}.html">${esc(p.name)}</a></li>`).join('\n')}\n    </ul>`
  });
}

function renderCatalogPage(cats, total) {
  const url = SITE_BASE + 'catalog.html';
  return renderHubShell({
    title: 'All Products — Hardware, Tools & Building Materials | Expert Hardware Kuwait',
    desc: clip(`Browse all ${total} products from Expert Hardware Kuwait by category: tools, fasteners, welding, safety gear, plumbing, paint and more.`, 155),
    url, h1: 'All products', rootPrefix: './',
    intro: `Browse the full Expert Hardware catalog — ${total} products across ${cats.length} categories. Wholesale and retail, Kuwait City.`,
    crumbs: [
      { name: 'Home', href: './', url: SITE_BASE },
      { name: 'All products', href: '', url }
    ],
    body: `    <div class="cats">\n${cats.map((c) => `      <a href="category/${esc(catUrl(c.slug))}.html">${esc(catLabel(c.slug))}<span>${c.count} products</span></a>`).join('\n')}\n    </div>`
  });
}

// ── Sitemap ──────────────────────────────────────────────────────────────────
// Each product's lastmod comes from the manifest-derived value on `p`, not
// from TODAY — so unchanged products keep their old date and Google can
// actually trust this field. Homepage stays "today" because it's dynamic.
function renderSitemap(products, cats) {
  const urls = [
    `  <url>\n    <loc>${SITE_BASE}</loc>\n    <lastmod>${TODAY}</lastmod>\n    <changefreq>daily</changefreq>\n    <priority>1.0</priority>\n  </url>`,
    `  <url>\n    <loc>${SITE_BASE}catalog.html</loc>\n    <lastmod>${TODAY}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>0.9</priority>\n  </url>`
  ];
  for (const c of (cats || [])) {
    urls.push(
      `  <url>\n    <loc>${SITE_BASE}category/${catUrl(c.slug)}.html</loc>\n    <lastmod>${TODAY}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>0.9</priority>\n  </url>`
    );
  }
  for (const p of products) {
    urls.push(
      `  <url>\n    <loc>${SITE_BASE}product/${p.slug}.html</loc>\n    <lastmod>${p.lastmod || TODAY}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>0.8</priority>\n  </url>`
    );
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`;
}

// ── Google Merchant Center feed ─────────────────────────────────────────────
// RSS 2.0 + g: namespace, written to /feed/google-merchant.xml. Built from the
// SAME `built` list as the product pages, so it only ever contains this store's
// products (the ID filter in loadData() keeps auto-parts out). Read-only: nothing
// here writes to Supabase.
function feedImageUrl(img) {
  if (isHttp(img)) return img;
  // Relative repo-hosted photo (expert-products/…, Bahar-Products/…) → absolute URL.
  if (typeof img === 'string' && /^(?:\.\/)?(?:expert-products|Bahar-Products|product-images)\//.test(img)) {
    return SITE_BASE + img.replace(/^\.\//, '').split('/').map(encodeURIComponent).join('/');
  }
  return '';
}
function renderMerchantFeed(products) {
  const items = [];
  let skipped = 0;
  for (const p of products) {
    const image = feedImageUrl(p.image);
    // Merchant Center requires a price and an image; skip anything we can't state.
    if (!(p.price > 0) || p.priceHidden || !image) { skipped++; continue; }
    const brandTxt = (p.brand && p.brand !== 'Generic') ? p.brand : '';
    const catTxt = p.category ? catLabel(p.category) : '';
    const title = clip(brandTxt && !p.name.toLowerCase().includes(brandTxt.toLowerCase()) ? brandTxt + ' ' + p.name : p.name, 150);
    const desc = clip(p.desc || [brandTxt, p.name, catTxt ? 'in ' + catTxt : '', '— available from Expert Hardware, Kuwait City.'].filter(Boolean).join(' '), 4900);
    items.push(
`    <item>
      <g:id>EH-${p.id}</g:id>
      <g:title>${esc(title)}</g:title>
      <g:description>${esc(desc)}</g:description>
      <g:link>${esc(SITE_BASE + 'product/' + p.slug + '.html')}</g:link>
      <g:image_link>${esc(image)}</g:image_link>
      <g:availability>${p.availability === 'out-of-stock' ? 'out_of_stock' : 'in_stock'}</g:availability>
      <g:price>${p.price.toFixed(3)} KWD</g:price>
      <g:condition>new</g:condition>${brandTxt ? `\n      <g:brand>${esc(brandTxt)}</g:brand>` : ''}
      <g:identifier_exists>no</g:identifier_exists>${catTxt ? `\n      <g:product_type>${esc(catTxt)}</g:product_type>` : ''}
    </item>`);
  }
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">
  <channel>
    <title>Expert Hardware Kuwait</title>
    <link>${SITE_BASE}</link>
    <description>Wholesale &amp; retail hardware, tools and power tools in Kuwait City.</description>
${items.join('\n')}
  </channel>
</rss>
`;
  return { xml, count: items.length, skipped };
}

// ── Main ─────────────────────────────────────────────────────────────────────
async function main() {
  const data = await loadData();

  const hiddenSet = new Set((data.hidden || []).map((r) => r.product_id));
  const fullyHiddenCats = new Set(Object.keys(data.catHidden || {}).filter((s) => data.catHidden[s] === 'all'));
  const stockMap = {};
  (data.stock || []).forEach((r) => { stockMap[r.product_id] = r.qty; });
  const photoMap = {};
  (data.photos || []).forEach((r) => { if (isHttp(r.img_url)) photoMap[r.product_id] = r.img_url; });
  const reviewAgg = {};
  (data.reviews || []).forEach((r) => {
    const a = reviewAgg[r.product_id] || (reviewAgg[r.product_id] = { total: 0, count: 0 });
    a.total += r.rating; a.count++;
  });

  // Match the storefront's getAllProducts() visibility rules: not hidden, and
  // custom products keep IDs > 60 (IDs 1-60 are reserved base slots).
  const built = [];
  const seenSlug = new Set();
  let skipped = 0;
  for (const row of (data.products || [])) {
    const id = row.id;
    const name = (row.name || '').trim();
    if (!name) { skipped++; continue; }
    if (row.hidden === true) { skipped++; continue; }
    if (hiddenSet.has(id)) { skipped++; continue; }
    if (!(id > 60)) { skipped++; continue; }
    // A category hidden with 'all' (admin Categories tab / "Can't Find New") is
    // filtered off the whole storefront, so it gets no page or sitemap entry either.
    if (fullyHiddenCats.has((row.category || '').toLowerCase().replace(/[\s_]+/g, '-'))) { skipped++; continue; }

    const rawImg = fixImg(photoMap[id] || row.img_url || row.image || row.img || '');
    const qty = (stockMap[id] !== undefined) ? stockMap[id] : null;
    const rv = reviewAgg[id];
    let slug = productSlug({ name, id });
    // Defensive: id suffix already makes this unique, but guard anyway.
    while (seenSlug.has(slug)) slug += '-x';
    seenSlug.add(slug);

    built.push({
      id, name, slug,
      createdAt: row.created_at || null,
      brand: data.brandMap[String(id)] || row.brand || '',
      category: (row.category || '').toLowerCase().replace(/[\s_]+/g, '-'),
      price: parseFloat(row.price) || 0,
      priceHidden: !!data.hiddenPrices[String(id)],
      desc: row.description || row.desc || '',
      image: rawImg,
      sku: skuLabel(id, data.skuMap),
      keywords: data.keywords[String(id)] || '',
      variants: Array.isArray(data.variantMap[String(id)]) ? data.variantMap[String(id)] : [],
      availability: (qty !== null && qty <= 0) ? 'out-of-stock' : 'in-stock',
      reviewAvg: rv ? rv.total / rv.count : 0,
      reviewCount: rv ? rv.count : 0
    });
  }

  built.sort((a, b) => a.id - b.id);

  // Empty-data guard. If loadData silently returned [] (RLS flip, outage
  // serving an empty 200, bad fixture), bail BEFORE rmSync so the previous
  // sitemap and product pages stay intact. Without this, one flaky run
  // would push an empty sitemap and Google would deindex the whole catalog.
  if (built.length < MIN_PRODUCTS) {
    console.error(
      `generate-product-pages: refusing to overwrite with only ${built.length} products ` +
      `(floor is ${MIN_PRODUCTS}; set SEO_MIN_PRODUCTS=0 to override). ` +
      `Keeping previous sitemap and /product/ in place.`
    );
    process.exit(1);
  }

  // Per-product lastmod: if the content hash matches what the manifest
  // recorded last time, reuse the previous lastmod. Otherwise bump to
  // TODAY. New products that aren't in the manifest fall back to the
  // product's own created_at (if the DB has one) or TODAY. This keeps
  // <lastmod> trustworthy — unchanged products don't flip to today's
  // date every daily run.
  const prevManifest = loadManifest();
  const nextManifest = {};
  for (const p of built) {
    const h = hashProduct(p);
    const prev = prevManifest[String(p.id)];
    let lastmod;
    if (prev && prev.hash === h && /^\d{4}-\d{2}-\d{2}$/.test(prev.lastmod || '')) {
      lastmod = prev.lastmod;              // unchanged: reuse
    } else if (!prev && p.createdAt) {
      lastmod = String(p.createdAt).slice(0, 10);  // first time we see it: use DB created_at
    } else {
      lastmod = TODAY;                     // content changed, or no better signal
    }
    p.lastmod = lastmod;
    nextManifest[String(p.id)] = { hash: h, lastmod };
  }

  // Clear stale pages so products deleted in Supabase don't leave orphan files.
  // Wrapped because some mounts (e.g. the Cowork sandbox) block unlink; there,
  // we just overwrite in place — CI runs on a normal FS where this succeeds.
  markDuplicateTitles(built);
  loadCatLabels(data.catLabels);

  // Group by category for the hub pages, and give every product a few same-category
  // neighbours to link to (deterministic: the next 8 by id, wrapping around).
  const byCat = {};
  for (const p of built) { if (p.category) (byCat[p.category] = byCat[p.category] || []).push(p); }
  const cats = Object.keys(byCat).sort().map((slug) => ({ slug, count: byCat[slug].length }));
  for (const slug of Object.keys(byCat)) {
    const list = byCat[slug];
    list.forEach((p, i) => {
      p.related = [];
      for (let k = 1; k < list.length && p.related.length < 8; k++) {
        const r = list[(i + k) % list.length];
        p.related.push({ name: r.name, slug: r.slug });
      }
    });
  }

  try { fs.rmSync(OUT_DIR, { recursive: true, force: true }); } catch (_) {}
  fs.mkdirSync(OUT_DIR, { recursive: true });
  for (const p of built) {
    fs.writeFileSync(path.join(OUT_DIR, p.slug + '.html'), renderPage(p));
  }
  const CAT_DIR = path.join(OUT_BASE, 'category');
  try { fs.rmSync(CAT_DIR, { recursive: true, force: true }); } catch (_) {}
  fs.mkdirSync(CAT_DIR, { recursive: true });
  for (const c of cats) {
    const name = catUrl(c.slug);
    fs.writeFileSync(path.join(CAT_DIR, name + '.html'), renderCategoryPage(c.slug, byCat[c.slug]));
    // The old address (internal slug) may be indexed or shared: forward it.
    if (name !== c.slug) {
      const to = SITE_BASE + 'category/' + name + '.html';
      fs.writeFileSync(path.join(CAT_DIR, c.slug + '.html'),
        `<!DOCTYPE html><meta charset="utf-8"><title>Moved</title><link rel="canonical" href="${to}"><meta http-equiv="refresh" content="0; url=${to}">\n`);
    }
  }
  fs.writeFileSync(path.join(OUT_BASE, 'catalog.html'), renderCatalogPage(cats, built.length));
  fs.writeFileSync(path.join(OUT_BASE, 'sitemap.xml'), renderSitemap(built, cats));
  const feed = renderMerchantFeed(built);
  // Google Shopping needs a publicly visible price, so while every price is hidden
  // the feed is empty — publish no file rather than an empty one.
  const feedPath = path.join(OUT_BASE, 'feed', 'google-merchant.xml');
  if (feed.count > 0) {
    fs.mkdirSync(path.dirname(feedPath), { recursive: true });
    fs.writeFileSync(feedPath, feed.xml);
    console.log(`Wrote feed/google-merchant.xml with ${feed.count} items (skipped ${feed.skipped}: no price/image).`);
  } else {
    try { fs.rmSync(feedPath, { force: true }); } catch (_) {}
    console.log(`No feed written: 0 products have a public price (skipped ${feed.skipped}).`);
  }
  fs.writeFileSync(MANIFEST_PATH, JSON.stringify(nextManifest, null, 2) + '\n');

  const bumped = built.filter((p) => p.lastmod === TODAY).length;
  console.log(`Generated ${built.length} product pages into /product (skipped ${skipped}).`);
  console.log(`Wrote catalog.html + ${cats.length} category pages.`);
  console.log(`Wrote sitemap.xml with ${built.length + cats.length + 2} URLs (homepage + catalog + categories + products).`);
  console.log(`lastmod: ${bumped} bumped to ${TODAY}, ${built.length - bumped} reused from manifest.`);
}

main().catch((e) => { console.error('generate-product-pages failed:', e.message); process.exit(1); });
