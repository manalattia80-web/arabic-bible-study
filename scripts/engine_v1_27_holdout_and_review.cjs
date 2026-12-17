/**
 * scripts/engine_v1_27_holdout_and_review.cjs
 *
 * 1. Builds updated cumulative exclusion registry: scripts/engine_v1_27_holdout_exclusion_list.json
 *    (v1.26.1's 3,979 + v1.26.1's 20 holdout verses = 3,999 exclusions).
 * 2. Draws a fresh post-freeze SHA-256 seeded 25-verse MULTILINGUAL holdout sample (0 overlap)
 *    spanning ALL 3 tracks & ALL 3 languages (Hebrew, Greek, Aramaic) + deferred unmodified:
 *      - Track 1 Content Closed Sets (Hebrew, Greek, Aramaic)
 *      - Track 2 Anchor-Bracketed Repeated (Hebrew, Greek, Aramaic)
 *      - Track 3 Unlocked Cascade (3A + 3B, Hebrew + Greek)
 *      - Deferred Unmodified (Hebrew + Greek)
 * 3. Prints EVERY modified row with full Arabic verse & OSHB/SBLGNT source context for review.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { loadAllSources, OT_BOOK_MAP, getBhsChapterVerse, isBiblicalAramaicVerse } = require('./full_66_books_audit_helpers.cjs');

const ROOT = path.resolve(__dirname, '..');
const BASE_STATUS = path.join(ROOT, 'scratch/v1_26_union_status.tsv');
const OUT_STATUS = path.join(ROOT, 'scratch/v1_27_union_status.tsv');
const DIFF_PATH = path.join(ROOT, 'scripts/engine_v1_27_union_frozen_diff.jsonl');
const PREV_EXCL = path.join(ROOT, 'scripts/engine_v1_26_1_holdout_exclusion_list.json');
const PREV_HOLDOUT = path.join(ROOT, 'scripts/engine_v1_26_1_holdout_and_review_report.json');
const NEW_EXCL = path.join(ROOT, 'scripts/engine_v1_27_holdout_exclusion_list.json');
const OUT_REPORT = path.join(ROOT, 'scripts/engine_v1_27_holdout_and_review_report.json');

const SEED = 'engine-v1.27-post-freeze-multilingual-holdout-25v-r2-2026-12-17';

function seededShuffle(arr, tag) {
  return [...arr].sort((a, b) => {
    const ha = crypto.createHash('sha256').update(`${SEED}|${tag}|${a}`).digest('hex');
    const hb = crypto.createHash('sha256').update(`${SEED}|${tag}|${b}`).digest('hex');
    return ha < hb ? -1 : (ha > hb ? 1 : 0);
  });
}

function loadStatusByVerse(tsvPath) {
  const byVk = new Map();
  for (const l of fs.readFileSync(tsvPath, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const [id, ref, arWord, overall, lex, surf, morph, loc] = l.split('\t');
    const vk = ref.split('#')[0];
    if (!byVk.has(vk)) byVk.set(vk, []);
    byVk.get(vk).push({
      id, ref, arWord,
      overall: overall === '1', lexical: lex === '1', lemmaSurface: surf === '1', morphology: morph === '1', sourceLocator: loc === '1'
    });
  }
  return byVk;
}

function main() {
  const prevExclObj = JSON.parse(fs.readFileSync(PREV_EXCL, 'utf8'));
  const exclSet = new Set(prevExclObj.excludedKeys || []);

  const prevRep = JSON.parse(fs.readFileSync(PREV_HOLDOUT, 'utf8'));
  const prevItems = prevRep.sampleVerses || [];
  for (const v of prevItems) if (v.vk) exclSet.add(v.vk);

  // Also exclude the 25 pre-guard reviewed verses (including Gate 144 Rev 3:17 = 66:3:17)
  const r1ReviewedVks = [
    '26:41:11','26:28:2','24:49:19','23:10:32','3:19:8',
    '45:12:5','44:25:7','66:3:17','42:2:4','27:3:19','27:2:29',
    '3:1:7','20:1:28','23:39:2','45:13:13','40:10:27','41:4:31','27:3:5',
    '5:15:4','26:5:17','29:1:13','45:6:13','44:26:17','5:6:16','52:3:2'
  ];
  for (const vk of r1ReviewedVks) exclSet.add(vk);

  const sortedExcl = [...exclSet].sort();
  fs.writeFileSync(NEW_EXCL, JSON.stringify({
    generatedAt: new Date().toISOString(),
    previousRegistryCount: (prevExclObj.excludedKeys || []).length,
    v1_26_1_holdoutAdded: prevItems.length,
    totalExcluded: sortedExcl.length,
    excludedKeys: sortedExcl
  }, null, 2) + '\n', 'utf8');

  const diffRows = fs.readFileSync(DIFF_PATH, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
  const diffByVk = new Map();
  for (const r of diffRows) {
    if (!diffByVk.has(r.vk)) diffByVk.set(r.vk, []);
    diffByVk.get(r.vk).push(r);
  }

  const getPool = (pred) => [...new Set(diffRows.filter(r => pred(r) && !exclSet.has(r.vk)).map(r => r.vk))];
  const pools = {
    t1_hebrew: getPool(r => r.track === 'track1_content_closed_sets' && r.lang === 'hebrew'),
    t1_greek: getPool(r => r.track === 'track1_content_closed_sets' && r.lang === 'greek'),
    t1_aramaic: getPool(r => r.track === 'track1_content_closed_sets' && r.lang === 'aramaic'),
    t2_hebrew: getPool(r => r.track === 'track2_bracketed_repeated' && r.lang === 'hebrew'),
    t2_greek: getPool(r => r.track === 'track2_bracketed_repeated' && r.lang === 'greek'),
    t2_aramaic: getPool(r => r.track === 'track2_bracketed_repeated' && r.lang === 'aramaic'),
    t3_hebrew: getPool(r => r.track === 'track3_unlocked_cascade' && r.lang === 'hebrew'),
    t3_greek: getPool(r => r.track === 'track3_unlocked_cascade' && r.lang === 'greek')
  };

  const baseByVk = loadStatusByVerse(BASE_STATUS);
  const outByVk = loadStatusByVerse(OUT_STATUS);

  const defGreek = [], defHeb = [];
  for (const [vk, rows] of baseByVk.entries()) {
    if (exclSet.has(vk) || diffByVk.has(vk)) continue;
    if (rows.filter(r => !r.overall).length < 2) continue;
    const [b, c, v] = vk.split(':').map(Number);
    if (b >= 40) defGreek.push(vk);
    else if (!isBiblicalAramaicVerse(b, c, v)) defHeb.push(vk);
  }

  const used = new Set();
  const pickUnique = (pool, n, tag, stratum, lang) => {
    const out = [];
    for (const vk of seededShuffle(pool, tag)) {
      if (used.has(vk)) continue;
      used.add(vk);
      out.push({ vk, stratum, lang });
      if (out.length >= n) break;
    }
    return out;
  };

  const picked = [
    ...pickUnique(pools.t1_hebrew, 5, 't1h', 'track1_content_hebrew', 'hebrew'),
    ...pickUnique(pools.t1_greek, 4, 't1g', 'track1_content_greek', 'greek'),
    ...pickUnique(pools.t1_aramaic, 2, 't1a', 'track1_content_aramaic', 'aramaic'),
    ...pickUnique(pools.t2_hebrew, 3, 't2h', 'track2_bracketed_hebrew', 'hebrew'),
    ...pickUnique(pools.t2_greek, 3, 't2g', 'track2_bracketed_greek', 'greek'),
    ...pickUnique(pools.t2_aramaic, 1, 't2a', 'track2_bracketed_aramaic', 'aramaic'),
    ...pickUnique(pools.t3_hebrew, 3, 't3h', 'track3_cascade_hebrew', 'hebrew'),
    ...pickUnique(pools.t3_greek, 2, 't3g', 'track3_cascade_greek', 'greek'),
    ...pickUnique(defHeb, 1, 'dh', 'deferred_unmodified_hebrew', 'hebrew'),
    ...pickUnique(defGreek, 1, 'dg', 'deferred_unmodified_greek', 'greek')
  ];

  const overlap = picked.filter(p => exclSet.has(p.vk));
  if (overlap.length > 0) throw new Error(`HOLDOUT_OVERLAP_ERROR: ${overlap.map(x => x.vk).join(',')}`);

  const { oshbByBook, sblByBook } = loadAllSources();

  let totalRows = 0, baseClean = 0, outClean = 0, regressed = 0, totalModifiedRows = 0;
  const sampleVerses = [];

  for (const p of picked) {
    const [b, c, v] = p.vk.split(':').map(Number);
    const isGreek = b >= 40;
    const [bhsCh, bhsVs] = isGreek ? [c, v] : getBhsChapterVerse(b, c, v);
    const tokens = isGreek
      ? (sblByBook[b].get(`${c}:${v}`) || [])
      : (oshbByBook[b].get(`${OT_BOOK_MAP[b]}.${bhsCh}.${bhsVs}`) || []);

    const bRows = baseByVk.get(p.vk) || [];
    const oRows = outByVk.get(p.vk) || [];
    const mods = diffByVk.get(p.vk) || [];
    totalRows += bRows.length;
    totalModifiedRows += mods.length;

    let vBaseClean = 0, vOutClean = 0, vReg = 0;
    for (let i = 0; i < bRows.length; i++) {
      if (bRows[i].overall) vBaseClean++;
      if (oRows[i].overall) vOutClean++;
      if (bRows[i].overall && !oRows[i].overall) vReg++;
    }
    baseClean += vBaseClean;
    outClean += vOutClean;
    regressed += vReg;

    const arVerse = bRows.map((r, idx) => `#${idx + 1}:${r.arWord}`).join(' ');
    const srcVerse = tokens.map(t => `w${t.index}:${isGreek ? (t.surfaceClean || t.surface) : (t.text || t.surface)}(${t.morph || ''})`).join(' ');

    sampleVerses.push({
      vk: p.vk, stratum: p.stratum, lang: p.lang,
      rowsTotal: bRows.length, baseClean: vBaseClean, outClean: vOutClean,
      deltaClean: vOutClean - vBaseClean, regressed: vReg, modifiedCount: mods.length,
      arVerse, srcVerse,
      modifiedDetails: mods.map(m => ({
        track: m.track, subTrack: m.subTrack || null, arPos: m.arPos, arWord: m.arWord,
        strongsId: m.strongsId, origSurface: m.origSurface, origMorph: m.origMorph,
        before: m.before, after: m.after
      }))
    });
  }

  const report = {
    engine: 'Engine v1.27',
    seed: SEED,
    exclusionRegistryCount: sortedExcl.length,
    overlapWithExclusions: overlap.length,
    sampleVerseCount: sampleVerses.length,
    totalRows, baseClean, outClean, deltaClean: outClean - baseClean,
    regressed, totalModifiedRows,
    poolSizes: Object.fromEntries(Object.entries(pools).map(([k, v]) => [k, v.length])),
    sampleVerses
  };
  fs.writeFileSync(OUT_REPORT, JSON.stringify(report, null, 2) + '\n', 'utf8');

  console.log(`\n=== ENGINE v1.27 POST-FREEZE MULTILINGUAL HOLDOUT (${sampleVerses.length} VERSES, ${totalRows} ROWS, 0 OVERLAP WITH ${sortedExcl.length} EXCLUSIONS) ===`);
  console.log(`Clean: ${baseClean} -> ${outClean} (+${outClean - baseClean}) | Regressed: ${regressed} | Modified rows in sample: ${totalModifiedRows}`);
  console.log('Pool sizes:', report.poolSizes);
  for (const sv of sampleVerses) {
    console.log(`\n--- [${sv.stratum}] ${sv.vk} (${sv.lang}) | clean ${sv.baseClean}->${sv.outClean} (+${sv.deltaClean}) | mods=${sv.modifiedCount} ---`);
    console.log(`  AR : ${sv.arVerse}`);
    console.log(`  SRC: ${sv.srcVerse}`);
    for (const m of sv.modifiedDetails) {
      console.log(`  MOD: #${m.arPos} "${m.arWord}" [${m.strongsId} ${m.origSurface} ${m.origMorph}] (${m.subTrack || m.track}) | ${JSON.stringify(m.before)} -> ${JSON.stringify(m.after)}`);
    }
  }
}

main();
