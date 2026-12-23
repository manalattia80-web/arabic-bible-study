/**
 * scripts/engine_v1_31_holdout_and_review.cjs
 *
 * 1. Builds updated cumulative exclusion registry: `scripts/engine_v1_31_holdout_exclusion_list.json`
 *    (v1.30's 4,252 + v1.30's 25 R2 holdout verses = 4,277).
 * 2. Draws a fresh post-freeze SHA-256 seeded 25-verse MULTILINGUAL holdout sample (0 overlap)
 *    spanning ALL 5 slices & ALL 3 languages (Hebrew, Greek, Aramaic) + deferred unmodified.
 * 3. Prints EVERY modified row with full Arabic verse & OSHB/SBLGNT source context for review.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { loadAllSources, OT_BOOK_MAP, getBhsChapterVerse, isBiblicalAramaicVerse } = require('./full_66_books_audit_helpers.cjs');

const ROOT = path.resolve(__dirname, '..');
const BASE_STATUS = path.join(ROOT, 'scratch/v1_30_union_status.tsv');
const OUT_STATUS = path.join(ROOT, 'scratch/v1_31_union_status.tsv');
const DIFF_PATH = path.join(ROOT, 'scripts/engine_v1_31_union_frozen_diff.jsonl');
const PREV_EXCL = path.join(ROOT, 'scripts/engine_v1_30_holdout_exclusion_list.json');
const PREV_HOLDOUT = path.join(ROOT, 'scripts/engine_v1_30_holdout_and_review_report.json');
const NEW_EXCL = path.join(ROOT, 'scripts/engine_v1_31_holdout_exclusion_list.json');
const OUT_REPORT = path.join(ROOT, 'scripts/engine_v1_31_holdout_and_review_report.json');

const SEED = 'engine-v1.31-post-freeze-multilingual-holdout-r3-25v-2026-12-23';

// 25 R1 + 25 R2 pre-fix holdout verses (used to catch 1 Cor 15:40 #9, Gen 42:16 #13, Dan 4:32 #19) —
// excluded from R3 so R3 is 100% fresh post-freeze with 0 overlap!
const R1_R2_HOLDOUT_VERSES = [
  '14:19:10', '1:41:52', '19:105:23', '26:39:8', '44:17:25',
  '46:15:40', '26:12:23', '11:14:2', '26:39:14', '1:30:8',
  '20:24:28', '50:4:20', '46:9:17', '15:6:7', '27:4:3',
  '27:4:18', '24:9:22', '50:2:16', '2:32:11', '14:13:20',
  '24:8:10', '12:16:3', '19:119:28', '24:14:20', '4:21:5',
  '3:25:2', '1:8:13', '6:8:14', '5:24:8', '41:14:58',
  '49:1:13', '14:18:15', '16:13:18', '3:19:20', '3:22:21',
  '20:16:19', '43:9:22', '41:4:14', '27:4:16', '27:5:30',
  '27:4:32', '4:13:12', '44:4:19', '26:28:26', '5:27:4',
  '13:17:19', '23:49:8', '19:73:9', '14:32:4', '1:42:16'
];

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
  for (const vk of R1_R2_HOLDOUT_VERSES) exclSet.add(vk);

  const sortedExcl = [...exclSet].sort();
  fs.writeFileSync(NEW_EXCL, JSON.stringify({
    generatedAt: new Date().toISOString(),
    previousRegistryCount: (prevExclObj.excludedKeys || []).length,
    v1_30_holdoutAdded: prevItems.length,
    v1_31_preFreezeHoldoutsAdded: R1_R2_HOLDOUT_VERSES.length,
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
    s1_hebrew: getPool(r => r.slice === 'slice1_competing_arabic_claims_resolution' && r.lang === 'hebrew'),
    s1_greek: getPool(r => r.slice === 'slice1_competing_arabic_claims_resolution' && r.lang === 'greek'),
    s2_hebrew: getPool(r => r.slice === 'slice2_repeated_strongs_verified_completion' && r.lang === 'hebrew'),
    s2_greek: getPool(r => r.slice === 'slice2_repeated_strongs_verified_completion' && r.lang === 'greek'),
    s3_hebrew: getPool(r => r.slice === 'slice3_local_syntactic_anchor_inversion' && r.lang === 'hebrew'),
    s3_greek: getPool(r => r.slice === 'slice3_local_syntactic_anchor_inversion' && r.lang === 'greek'),
    s4_hebrew: getPool(r => r.slice === 'slice4_narrow_internal_lexicon_witness' && r.lang === 'hebrew'),
    s4_greek: getPool(r => r.slice === 'slice4_narrow_internal_lexicon_witness' && r.lang === 'greek'),
    s5_aramaic: getPool(r => r.slice === 'slice5_aramaic_focused_track')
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
  const pickUnique = (pool, n, tag, stratum, langOverride) => {
    const out = [];
    for (const vk of seededShuffle(pool, tag)) {
      if (used.has(vk)) continue;
      used.add(vk);
      const [b, c, v] = vk.split(':').map(Number);
      const lang = langOverride || (b >= 40 ? 'greek' : (isBiblicalAramaicVerse(b, c, v) ? 'aramaic' : 'hebrew'));
      out.push({ vk, stratum, lang });
      if (out.length >= n) break;
    }
    return out;
  };

  let picked = [
    ...pickUnique(pools.s1_hebrew, 4, 's1h', 'slice1_competing_hebrew', 'hebrew'),
    ...pickUnique(pools.s1_greek, 2, 's1g', 'slice1_competing_greek', 'greek'),
    ...pickUnique(pools.s2_hebrew, 2, 's2h', 'slice2_repeated_hebrew', 'hebrew'),
    ...pickUnique(pools.s2_greek, 1, 's2g', 'slice2_repeated_greek', 'greek'),
    ...pickUnique(pools.s3_hebrew, 4, 's3h', 'slice3_inversion_hebrew', 'hebrew'),
    ...pickUnique(pools.s3_greek, 2, 's3g', 'slice3_inversion_greek', 'greek'),
    ...pickUnique(pools.s4_hebrew, 3, 's4h', 'slice4_lexicon_hebrew', 'hebrew'),
    ...pickUnique(pools.s4_greek, 2, 's4g', 'slice4_lexicon_greek', 'greek'),
    ...pickUnique(pools.s5_aramaic, 3, 's5a', 'slice5_aramaic', 'aramaic'),
    ...pickUnique(defHeb, 1, 'dh', 'deferred_unmodified_hebrew', 'hebrew'),
    ...pickUnique(defGreek, 1, 'dg', 'deferred_unmodified_greek', 'greek')
  ];
  const fallbackPool = [...pools.s3_hebrew, ...pools.s1_hebrew, ...pools.s4_hebrew, ...pools.s2_hebrew];
  if (picked.length < 25) {
    picked = [...picked, ...pickUnique(fallbackPool, 25 - picked.length, 'fill', 'slice_fill', null)];
  }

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
        slice: m.slice, subSlice: m.subSlice, arPos: m.arPos, arWord: m.arWord,
        strongsId: m.strongsId, viaStem: m.viaStem || null,
        before: m.before, after: m.after
      }))
    });
  }

  const report = {
    engine: 'Engine v1.31',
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

  console.log(`\n=== ENGINE v1.31 POST-FREEZE MULTILINGUAL HOLDOUT (${sampleVerses.length} VERSES, ${totalRows} ROWS, 0 OVERLAP WITH ${sortedExcl.length} EXCLUSIONS) ===`);
  console.log(`Clean: ${baseClean} -> ${outClean} (+${outClean - baseClean}) | Regressed: ${regressed} | Modified rows in sample: ${totalModifiedRows}`);
  console.log('Pool sizes:', report.poolSizes);
  for (const sv of sampleVerses) {
    console.log(`\n--- [${sv.stratum}] ${sv.vk} (${sv.lang}) | clean ${sv.baseClean}->${sv.outClean} (+${sv.deltaClean}) | mods=${sv.modifiedCount} ---`);
    console.log(`  AR : ${sv.arVerse}`);
    console.log(`  SRC: ${sv.srcVerse}`);
    for (const m of sv.modifiedDetails) {
      console.log(`  MOD: #${m.arPos} "${m.arWord}" [${m.strongsId}] (${m.subSlice}) | via=${m.viaStem || 'direct'} | ${JSON.stringify(m.before)} -> ${JSON.stringify(m.after)}`);
    }
  }
}

main();
