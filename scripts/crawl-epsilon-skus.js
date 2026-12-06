// Crawl epsilonhardware.com (Magento) and write { name, sku, url } for every product
// to a JSON file. Read-only against Epsilon; touches nothing in Supabase.
//
//   node scripts/crawl-epsilon-skus.js <out.json> [--dry-run]
//
// --dry-run: only walk the category listings and print how many product URLs were found.
// Polite by design: sequential requests with a delay between each.

const fs = require('fs');

const BASE = 'https://epsilonhardware.com/';
const UA = 'Mozilla/5.0 (compatible; ExpertHardware-sku-sync)';
const DELAY_MS = 350;
const out = process.argv[2];
const DRY = process.argv.includes('--dry-run');
if (!out && !DRY) { console.error('usage: node scripts/crawl-epsilon-skus.js <out.json> [--dry-run]'); process.exit(1); }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function get(url) {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA }, redirect: 'follow' });
      if (r.ok) return await r.text();
      if (r.status === 404) return null;
    } catch (_) { /* retry */ }
    await sleep(1000 * (i + 1));
  }
  return null;
}
const decode = (s) => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();

function productLinks(html) {
  const links = new Set();
  const re = /<a[^>]*class="product-item-link"[^>]*href="([^"]+)"|<a[^>]*href="([^"]+)"[^>]*class="product-item-link"/g;
  let m;
  while ((m = re.exec(html))) links.add(m[1] || m[2]);
  return links;
}

(async () => {
  // Categories are discovered recursively: sub-categories (e.g. tls/cordless-tools/20vmax)
  // are only linked from their parent's page, never from the homepage, so a homepage-only
  // list silently misses whole ranges (this is how the DCK cordless tools were missed).
  const home = await get(BASE);
  const catRe = /href="(https:\/\/epsilonhardware\.com\/product\/[^"#?]+\.html)(?:\?[^"]*)?"/g;
  const cats = new Set([...home.matchAll(catRe)].map((m) => m[1]));
  const queue = [...cats];
  const urls = new Set();
  for (let qi = 0; qi < queue.length; qi++) {
    await sleep(DELAY_MS);
    const html = await get(queue[qi]);
    if (!html) continue;
    for (const m of html.matchAll(catRe)) if (!cats.has(m[1])) { cats.add(m[1]); queue.push(m[1]); }
  }
  console.log('categories found (recursive):', cats.size);

  for (const cat of cats) {
    for (let p = 1; p <= 60; p++) {
      await sleep(DELAY_MS);
      const html = await get(`${cat}?p=${p}&product_list_limit=36`);
      if (!html) break;
      const found = productLinks(html);
      let added = 0;
      found.forEach((u) => { if (!urls.has(u)) { urls.add(u); added++; } });
      if (!found.size || !added) break; // empty page, or Magento re-serving the last page
    }
    console.log(`  ${cat.replace(BASE, '')}: total urls so far ${urls.size}`);
  }
  console.log('product urls:', urls.size);
  if (DRY) return;

  const rows = [];
  let i = 0;
  for (const url of urls) {
    await sleep(DELAY_MS);
    const html = await get(url);
    i++;
    if (!html) { rows.push({ url, name: null, sku: null }); continue; }
    const title = (html.match(/<title>([^<]*)<\/title>/) || [])[1];
    const h1 = (html.match(/<h1[^>]*>[\s\S]*?<span[^>]*itemprop="name"[^>]*>([^<]*)<\/span>/) || html.match(/<h1[^>]*>\s*(?:<span[^>]*>)?([^<]+)/) || [])[1];
    const sku = (html.match(/<div class="sku"><label>SKU :<\/label><span class="value">([^<]*)<\/span>/) || [])[1];
    rows.push({ url, name: decode(h1 || title || ''), sku: sku ? decode(sku) : null });
    if (i % 50 === 0) console.log(`  fetched ${i}/${urls.size}`);
  }
  fs.writeFileSync(out, JSON.stringify(rows, null, 1));
  console.log('wrote', rows.length, 'rows;', rows.filter((r) => r.sku).length, 'with a SKU ->', out);
})();
