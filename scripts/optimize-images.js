#!/usr/bin/env node
/*
 * Shrinks oversized product photos IN PLACE — same path, same file name, same
 * format — so every URL stored in expert_products / expert_photos keeps working.
 * (Never rename or move files here: see the image-folder gotcha in CLAUDE.md.)
 *
 * A file is rewritten only when it is bigger than MIN_KB or wider/taller than
 * MAX_PX, and only if the result is actually smaller. Aspect ratio is kept and
 * images are never enlarged.
 *
 * Needs the `sharp` package, which this repo does not depend on (no package.json).
 * Install it somewhere outside the repo and point SHARP_PATH at it:
 *   SHARP_PATH=/path/to/node_modules/sharp node scripts/optimize-images.js --dry-run
 *
 * Usage: node scripts/optimize-images.js [--dry-run] [--dir expert-products] [--max-px 900] [--min-kb 120]
 */
const fs = require('fs');
const path = require('path');
const sharp = require(process.env.SHARP_PATH || 'sharp');
// On Windows sharp keeps a file handle open on path inputs, which makes the
// in-place overwrite below fail (EUNKNOWN -4094). Read into memory + no cache.
sharp.cache(false);

const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const DRY = flag('--dry-run');
const DIR = path.resolve(ROOT, opt('--dir', 'expert-products'));
const MAX_PX = parseInt(opt('--max-px', '900'), 10);
const MIN_BYTES = parseInt(opt('--min-kb', '120'), 10) * 1024;

function* walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else if (/\.(jpe?g|png|webp)$/i.test(e.name)) yield p;
  }
}

async function main() {
  let seen = 0, changed = 0, before = 0, after = 0, failed = 0;
  for (const file of walk(DIR)) {
    seen++;
    const size = fs.statSync(file).size;
    const input = fs.readFileSync(file);
    let meta;
    try { meta = await sharp(input).metadata(); } catch (_) { failed++; continue; }
    const tooBig = size > MIN_BYTES;
    const tooWide = Math.max(meta.width || 0, meta.height || 0) > MAX_PX;
    if (!tooBig && !tooWide) continue;

    let img = sharp(input).rotate();
    if (tooWide) img = img.resize({ width: MAX_PX, height: MAX_PX, fit: 'inside', withoutEnlargement: true });
    const ext = path.extname(file).toLowerCase();
    let buf;
    try {
      if (ext === '.png') buf = await img.png({ compressionLevel: 9, palette: true, quality: 85, effort: 8 }).toBuffer();
      else if (ext === '.webp') buf = await img.webp({ quality: 82 }).toBuffer();
      else buf = await img.jpeg({ quality: 82, mozjpeg: true }).toBuffer();
    } catch (e) { failed++; console.warn('skip (encode failed):', path.relative(ROOT, file), e.message); continue; }

    if (buf.length >= size) continue; // never make a file bigger
    before += size; after += buf.length; changed++;
    if (!DRY) fs.writeFileSync(file, buf);
  }
  const mb = (n) => (n / 1048576).toFixed(1) + ' MB';
  console.log(`${DRY ? '[dry-run] ' : ''}scanned ${seen} images, ${changed} ${DRY ? 'would be ' : ''}shrunk (${failed} unreadable).`);
  console.log(`${mb(before)} -> ${mb(after)}  (saves ${mb(before - after)}, ${before ? Math.round((1 - after / before) * 100) : 0}%)`);
}
main().catch((e) => { console.error(e); process.exit(1); });
