// Match our hardware catalogue against the Epsilon crawl (scripts/crawl-epsilon-skus.js)
// and work out which products should take Epsilon's SKU.
//
//   node scripts/match-epsilon-skus.js <epsilon.json> <out-dir>
//
// Read-only: reads expert_products + expert_settings.sku_map with the public anon key and
// writes report files into <out-dir>. Nothing is written to Supabase — the generated
// sku-merge.sql is applied separately.
//
// Matching: exact name after normalising case/punctuation first, then a "compact" key
// (letters+digits only) so "KDJZ05-13 EM" / "KDJZ05-13EM" style differences still match.
// A match is only used when it is unambiguous on BOTH sides; anything else goes to the
// ambiguous report for a human to look at.

const fs = require('fs');
const path = require('path');

const [epsFile, outDir] = process.argv.slice(2);
if (!epsFile || !outDir) { console.error('usage: node scripts/match-epsilon-skus.js <epsilon.json> <out-dir>'); process.exit(1); }

const src = fs.readFileSync(path.join(__dirname, '..', 'code', 'js', '01-config-data.js'), 'utf8');
const SB_URL = src.match(/const\s+SB_URL\s*=\s*'([^']+)'/)[1];
const keyM = src.match(/const\s+SB_KEY\s*=\s*(?:atob\('([^']+)'\)|'([^']+)')/);
const SB_KEY = keyM[1] ? Buffer.from(keyM[1], 'base64').toString('utf8') : keyM[2];

async function getAll(query) {
  let all = [];
  for (let off = 0; ; off += 1000) {
    const r = await fetch(`${SB_URL}/rest/v1/${query}&limit=1000&offset=${off}`, { headers: { apikey: SB_KEY, Authorization: 'Bearer ' + SB_KEY } });
    if (!r.ok) throw new Error(query + ' -> HTTP ' + r.status);
    const page = await r.json();
    all = all.concat(page);
    if (page.length < 1000) break;
  }
  return all;
}

const norm = (t) => String(t || '').toLowerCase().replace(/&amp;/g, '&').replace(/[^a-z0-9]+/g, ' ').trim();
const compact = (t) => norm(t).replace(/ /g, '');
const group = (arr, keyFn) => { const m = new Map(); for (const x of arr) { const k = keyFn(x); if (!k) continue; if (!m.has(k)) m.set(k, []); m.get(k).push(x); } return m; };

(async () => {
  const eps = JSON.parse(fs.readFileSync(epsFile, 'utf8')).filter((e) => e.name && e.sku);
  const ours = await getAll('expert_products?select=id,name,category&order=id&or=(id.lt.1000,id.gte.100000)');
  const sm = await getAll('expert_settings?select=key,value&key=eq.sku_map');
  const skuMap = sm[0] ? JSON.parse(sm[0].value) : {};

  const epsByNorm = group(eps, (e) => norm(e.name)), epsByCompact = group(eps, (e) => compact(e.name));
  const ourByNorm = group(ours, (p) => norm(p.name)), ourByCompact = group(ours, (p) => compact(p.name));

  const res = { update: [], same: [], ambiguous: [], none: [] };
  const usedEps = new Set();
  for (const p of ours) {
    let how = 'exact', m = epsByNorm.get(norm(p.name)), peers = ourByNorm.get(norm(p.name));
    if (!m) { how = 'compact'; m = epsByCompact.get(compact(p.name)); peers = ourByCompact.get(compact(p.name)); }
    if (!m) { res.none.push({ id: p.id, name: p.name, category: p.category }); continue; }
    const skus = [...new Set(m.map((x) => x.sku))];
    if (skus.length > 1 || peers.length > 1) {
      res.ambiguous.push({ id: p.id, name: p.name, epsilon: m.map((x) => x.name + ' | ' + x.sku), ourDuplicates: peers.length });
      continue;
    }
    usedEps.add(m[0].url);
    const old = skuMap[String(p.id)] || null;
    (old === skus[0] ? res.same : res.update).push({ id: p.id, name: p.name, how, old, new: skus[0] });
  }
  const unmatchedEps = eps.filter((e) => !usedEps.has(e.url));

  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'sku-updates.json'), JSON.stringify(res.update, null, 1));
  fs.writeFileSync(path.join(outDir, 'sku-ambiguous.json'), JSON.stringify(res.ambiguous, null, 1));
  fs.writeFileSync(path.join(outDir, 'sku-ours-unmatched.json'), JSON.stringify(res.none, null, 1));
  fs.writeFileSync(path.join(outDir, 'sku-epsilon-only.json'), JSON.stringify(unmatchedEps.map((e) => ({ name: e.name, sku: e.sku, url: e.url })), null, 1));

  // One merge statement: existing sku_map || {id: newSku, ...}. Dollar-quoted so SKUs containing quotes are safe.
  const patch = {}; res.update.forEach((u) => { patch[String(u.id)] = u.new; });
  fs.writeFileSync(path.join(outDir, 'sku-merge.sql'),
    `update expert_settings set value = ((value::jsonb) || $sku$${JSON.stringify(patch)}$sku$::jsonb)::text where key = 'sku_map';\n`);

  console.log('our hardware products:', ours.length, '| epsilon products:', eps.length);
  console.log('to update:', res.update.length, '(changing an existing SKU:', res.update.filter((u) => u.old).length, ', from default SKU-id:', res.update.filter((u) => !u.old).length, ', via compact-name match:', res.update.filter((u) => u.how === 'compact').length, ')');
  console.log('already equal:', res.same.length, '| ambiguous:', res.ambiguous.length, '| ours not on epsilon:', res.none.length, '| epsilon not matched to us:', unmatchedEps.length);
})().catch((e) => { console.error(e); process.exit(1); });
