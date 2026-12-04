// One-off maintenance script: re-hosts every product image that is hotlinked
// from expertshardware.com into expert-products/expertshardware/<filename>.
//
// Why: the apex expertshardware.com now points at GitHub Pages (this site), so
// https://expertshardware.com/media/catalog/product/... 404s. The old Magento
// server still answers on www.expertshardware.com, so we download from there.
//
// Files are named by the LAST path segment of the old URL (Magento paths are
// /cache/<hash>/<a>/<b>/<filename>, where <a>/<b> are the filename's first two
// letters, so the filename alone is unique). That makes the DB rewrite a pure
// regexp (see the SQL printed at the end) — no per-row mapping needed.
//
// Does NOT touch the database. Resumable: files already on disk are skipped.
//
// Run with: node scripts/rehost-expertshardware-images.js [--dry-run]

const fs = require('fs');
const path = require('path');

const SB_URL = 'https://qhebhvllkovfbkqrcnmm.supabase.co';
const SB_KEY = Buffer.from('c2JfcHVibGlzaGFibGVfakN3cnAteTE2VFdWblg4QWszcjFtd19laEtBU2lwZA==', 'base64').toString('utf8');
const HEADERS = { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}` };
const OUT_DIR = path.resolve(__dirname, '..', 'expert-products', 'expertshardware');
const NEW_BASE = 'https://mukarramkebra.github.io/Hardware-Website/expert-products/expertshardware/';
const CONCURRENCY = 6;
const RETRIES = 2;
const DRY_RUN = process.argv.includes('--dry-run');

async function fetchWithRetry(url, opts = {}, tries = RETRIES) {
  let lastErr;
  for (let i = 0; i <= tries; i++) {
    try {
      const res = await fetch(url, opts);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res;
    } catch (e) {
      lastErr = e;
      if (i < tries) await new Promise(r => setTimeout(r, 600 * (i + 1)));
    }
  }
  throw lastErr;
}

(async () => {
  // Page through every product hotlinking the old domain.
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const chunk = await fetchWithRetry(
      `${SB_URL}/rest/v1/expert_products?img_url=ilike.*expertshardware.com*&select=id,name,img_url&order=id`,
      { headers: { ...HEADERS, Range: `${from}-${from + 999}` } }
    ).then(r => r.json());
    rows.push(...chunk);
    if (chunk.length < 1000) break;
  }
  console.log(`${rows.length} products hotlink expertshardware.com`);

  const jobs = new Map(); // filename -> { filename, url, ids[] }
  const odd = [];
  for (const r of rows) {
    const u = r.img_url.split('?')[0];
    const filename = u.substring(u.lastIndexOf('/') + 1);
    if (!/^[A-Za-z0-9._-]+$/.test(filename)) { odd.push({ id: r.id, filename }); continue; }
    const url = u.replace(/^https?:\/\/(www\.)?expertshardware\.com/i, 'https://www.expertshardware.com');
    if (!jobs.has(filename)) jobs.set(filename, { filename, url, ids: [] });
    jobs.get(filename).ids.push(r.id);
  }
  console.log(`${jobs.size} unique files to host; ${odd.length} with unsafe filenames (left alone)`);
  if (odd.length) console.log('Unsafe filenames:', odd.slice(0, 20));

  const todo = [...jobs.values()].filter(j => !fs.existsSync(path.join(OUT_DIR, j.filename)));
  console.log(`${jobs.size - todo.length} already on disk, ${todo.length} to download`);

  if (DRY_RUN) {
    todo.slice(0, 8).forEach(j => console.log(`  ${j.filename}  <-  ${j.url}`));
    return;
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });
  let done = 0, saved = 0;
  const failures = [];
  async function worker(queue) {
    while (queue.length) {
      const job = queue.shift();
      try {
        const res = await fetchWithRetry(job.url);
        const type = res.headers.get('content-type') || '';
        const buf = Buffer.from(await res.arrayBuffer());
        if (!type.startsWith('image/')) throw new Error(`not an image (${type})`);
        if (buf.length < 200) throw new Error(`suspiciously small (${buf.length} bytes)`);
        fs.writeFileSync(path.join(OUT_DIR, job.filename), buf);
        saved++;
      } catch (e) {
        failures.push({ filename: job.filename, ids: job.ids, url: job.url, error: String(e.message || e) });
      } finally {
        done++;
        if (done % 50 === 0 || done === todo.length) console.log(`  ${done}/${todo.length} (${saved} saved, ${failures.length} failed)`);
      }
    }
  }
  const queue = [...todo];
  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker(queue)));

  // Only filenames that are actually on disk may be rewritten in the DB.
  const onDisk = [...jobs.keys()].filter(f => fs.existsSync(path.join(OUT_DIR, f)));
  fs.writeFileSync(path.resolve(__dirname, '..', '.rehost-manifest.json'),
    JSON.stringify({ hosted: onDisk, failed: failures }, null, 2));
  console.log(`\n${onDisk.length}/${jobs.size} files on disk, ${failures.length} failed`);
  failures.slice(0, 20).forEach(f => console.log(`  ${f.filename} :: ${f.error}`));
  console.log(`\nAfter the files are pushed and live, rewrite the DB with:\n`);
  console.log(`update expert_products set img_url = '${NEW_BASE}' || regexp_replace(split_part(img_url,'?',1), '^.*/', '')`);
  console.log(`where img_url ilike '%expertshardware.com/media/catalog/product/%' and regexp_replace(split_part(img_url,'?',1), '^.*/', '') in (<hosted filenames>);`);
})().catch(e => { console.error(e); process.exit(1); });
