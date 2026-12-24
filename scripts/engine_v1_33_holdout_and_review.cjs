/**
 * scripts/engine_v1_33_holdout_and_review.cjs
 *
 * 1. Builds updated cumulative exclusion registry: `scripts/engine_v1_33_holdout_exclusion_list.json`
 *    (v1.32's 4,377 + v1.32's 25 R2 holdout verses = 4,402).
 * 2. Draws a fresh post-freeze SHA-256 seeded 25-verse MULTILINGUAL holdout sample (0 overlap).
 * 3. Prints EVERY modified row with full Arabic verse & OSHB/SBLGNT source context for review.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { loadAllSources, OT_BOOK_MAP, getBhsChapterVerse, isBiblicalAramaicVerse } = require('./full_66_books_audit_helpers.cjs');

const ROOT = path.resolve(__dirname, '..');
const BASE_STATUS = path.join(ROOT, 'scratch/v1_32_union_status.tsv');
const OUT_STATUS = path.join(ROOT, 'scratch/v1_33_union_status.tsv');
const DIFF_PATH = path.join(ROOT, 'scripts/engine_v1_33_union_frozen_diff.jsonl');
const PREV_EXCL = path.join(ROOT, 'scripts/engine_v1_32_holdout_exclusion_list.json');
const PREV_HOLDOUT = path.join(ROOT, 'scripts/engine_v1_32_holdout_and_review_report.json');
const NEW_EXCL = path.join(ROOT, 'scripts/engine_v1_33_holdout_exclusion_list.json');
const OUT_REPORT = path.join(ROOT, 'scripts/engine_v1_33_holdout_and_review_report.json');

const SEED = 'engine-v1.33-post-freeze-multilingual-holdout-r6-25v-2026-12-24';
const V133_PRIOR_ROUNDS_EXCLUDED = [
  // R1 (25 verses)
  '11:7:8', '24:2:23', '14:26:4', '41:15:34',
  '19:73:14', '23:32:11', '11:14:5', '3:14:11', '19:139:8', '38:8:16',
  '43:10:10', '46:15:13', '45:6:16', '46:10:7',
  '15:7:6', '19:50:2', '10:5:13', '6:17:7', '1:25:18',
  '11:22:36', '7:20:25', '7:1:10', '40:26:48', '6:16:7', '32:1:8',
  // R2 (25 verses)
  '23:53:7', '30:8:11', '13:6:41',
  '3:15:21', '20:31:30', '23:6:10', '24:30:16', '12:13:22', '19:107:18',
  '42:20:22', '51:4:11', '40:8:4', '46:9:25',
  '20:16:1', '38:10:1', '26:30:6', '4:20:16', '16:9:7',
  '13:4:14', '6:24:7', '18:14:5', '42:9:37', '7:11:13', '7:18:2', '5:9:26',
  // R3 (25 verses)
  '7:8:22', '12:5:21', '14:29:2',
  '20:29:7', '2:10:13', '6:24:19', '24:21:13', '4:23:19', '4:29:22',
  '60:1:17', '50:2:14',
  '26:28:3', '23:17:3', '19:110:2', '14:14:8', '14:1:17',
  '2:19:16', '6:5:5', '12:10:29', '47:9:3',
  '11:10:11', '4:19:13', '30:6:14', '2:12:37', '12:16:11',
  // R4 (25 verses)
  '37:1:1', '13:20:1',
  '19:33:13', '4:29:31', '4:28:22', '21:7:11', '7:18:31', '4:29:28',
  '24:8:16', '4:14:19', '5:1:2', '6:13:26', '10:2:13',
  '6:5:4', '20:24:13', '24:26:1', '43:20:23',
  '5:16:1', '5:3:12', '23:41:28', '1:49:10', '6:15:10', '10:15:11', '6:15:46', '19:80:8',
  // R5 (25 verses)
  '4:29:34', '2:12:44', '4:29:38', '24:26:20', '19:11:7', '15:2:3',
  '7:20:44', '14:9:19', '24:29:4', '10:17:11', '1:36:37',
  '12:25:18', '20:18:24', '45:1:10',
  '1:36:36', '23:16:1', '15:10:25', '1:10:30', '14:20:2', '6:16:1', '2:13:16', '23:37:32', '11:2:40', '2:38:15', '24:37:5'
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
  for (const vk of V133_PRIOR_ROUNDS_EXCLUDED) exclSet.add(vk);

  const sortedExcl = [...exclSet].sort();
  fs.writeFileSync(NEW_EXCL, JSON.stringify({
    generatedAt: new Date().toISOString(),
    previousRegistryCount: (prevExclObj.excludedKeys || []).length,
    v1_32_r2HoldoutAdded: prevItems.length,
    v1_33_priorRoundsHoldoutAdded: V133_PRIOR_ROUNDS_EXCLUDED.length,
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
    s1_net_k2k_heb: getPool(r => r.slice === 'slice1_net_k2k_after_anchors_and_syntactic' && r.lang === 'hebrew'),
    s1_net_k2k_grk: getPool(r => r.slice === 'slice1_net_k2k_after_anchors_and_syntactic' && r.lang === 'greek'),
    s2_swaps_heb: getPool(r => r.slice === 'slice2_atomic_alerted_2cycle_swaps' && r.lang === 'hebrew'),
    s2_swaps_grk: getPool(r => r.slice === 'slice2_atomic_alerted_2cycle_swaps' && r.lang === 'greek'),
    s2_swaps_ara: getPool(r => r.slice === 'slice2_atomic_alerted_2cycle_swaps' && r.lang === 'aramaic'),
    s3_h4480: getPool(r => r.slice === 'slice3_h4480_compound_verified_stem_completion'),
    s4_parity: getPool(r => r.slice === 'slice4_competing_tie_and_k2k_surface_completion')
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
    ...pickUnique(pools.s1_net_k2k_heb, 3, 's1h', 'slice1_net_k2k_hebrew', 'hebrew'),
    ...pickUnique(pools.s1_net_k2k_grk, 2, 's1g', 'slice1_net_k2k_greek', 'greek'),
    ...pickUnique(pools.s2_swaps_heb, 6, 's2h', 'slice2_2swap_hebrew', 'hebrew'),
    ...pickUnique(pools.s2_swaps_grk, 4, 's2g', 'slice2_2swap_greek', 'greek'),
    ...pickUnique(pools.s2_swaps_ara, 1, 's2a', 'slice2_2swap_aramaic', 'aramaic'),
    ...pickUnique(pools.s3_h4480, 5, 's3h', 'slice3_h4480_stem_safe', 'hebrew'),
    ...pickUnique(pools.s4_parity, 2, 's4h', 'slice4_parity_tiebreak', 'hebrew'),
    ...pickUnique(defHeb, 1, 'dh', 'deferred_unmodified_hebrew', 'hebrew'),
    ...pickUnique(defGreek, 1, 'dg', 'deferred_unmodified_greek', 'greek')
  ];
  if (picked.length < 25) {
    picked = [...picked, ...pickUnique(getPool(() => true), 25 - picked.length, 'fill', 'slice_fill', null)];
  }
  if (picked.length !== 25) throw new Error(`Expected 25 holdout verses, got ${picked.length}`);
  if (picked.some(p => exclSet.has(p.vk))) throw new Error('Holdout overlap detected');

  const { oshbByBook, sblByBook } = loadAllSources();
  let totalRows = 0, cleanBefore = 0, cleanAfter = 0, regressed = 0, totalModified = 0;
  const detailed = [];

  for (const item of picked) {
    const bRows = baseByVk.get(item.vk) || [];
    const aRows = outByVk.get(item.vk) || [];
    const mods = diffByVk.get(item.vk) || [];
    totalRows += bRows.length;
    totalModified += mods.length;
    const cb = bRows.filter(r => r.overall).length;
    const ca = aRows.filter(r => r.overall).length;
    cleanBefore += cb; cleanAfter += ca;
    for (let i = 0; i < bRows.length; i++) if (bRows[i].overall && !aRows[i].overall) regressed++;

    const [book, ch, vs] = item.vk.split(':').map(Number);
    const isGreek = book >= 40;
    let srcTokens = [];
    if (isGreek) srcTokens = (sblByBook[book] && sblByBook[book].get(`${ch}:${vs}`)) || [];
    else {
      const [bhsCh, bhsVs] = getBhsChapterVerse(book, ch, vs);
      srcTokens = (oshbByBook[book] && oshbByBook[book].get(`${OT_BOOK_MAP[book]}.${bhsCh}.${bhsVs}`)) || [];
    }

    detailed.push({
      vk: item.vk, stratum: item.stratum, lang: item.lang,
      totalRows: bRows.length, cleanBefore: cb, cleanAfter: ca, deltaClean: ca - cb,
      arabicText: bRows.map((r, idx) => `#${idx + 1}:${r.arWord}`).join(' '),
      sourceTokens: srcTokens.map(t => `w${t.index}:${isGreek ? (t.surfaceClean || t.surface) : (t.text || t.surface)}(${t.morph})`).join(' '),
      modifiedRows: mods.map(m => ({ arPos: m.arPos, arWord: m.arWord, strongsId: m.strongsId, slice: m.slice, subSlice: m.subSlice, viaStem: m.viaStem, before: m.before, after: m.after }))
    });
  }

  const report = {
    engine: 'Engine v1.33', seed: SEED,
    exclusionRegistryPath: 'scripts/engine_v1_33_holdout_exclusion_list.json',
    totalExclusions: sortedExcl.length, overlapWithExclusions: 0,
    sampleVerseCount: picked.length, totalRowsInSample: totalRows, modifiedRowsInSample: totalModified,
    cleanBefore, cleanAfter, deltaClean: cleanAfter - cleanBefore, regressed,
    poolSizes: Object.fromEntries(Object.entries(pools).map(([k, v]) => [k, v.length])),
    sampleVerses: detailed
  };
  fs.writeFileSync(OUT_REPORT, JSON.stringify(report, null, 2) + '\n', 'utf8');

  console.log(`\n=== ENGINE v1.33 POST-FREEZE MULTILINGUAL HOLDOUT (${picked.length} VERSES, ${totalRows} ROWS, 0 OVERLAP WITH ${sortedExcl.length} EXCLUSIONS) ===`);
  console.log(`Clean: ${cleanBefore} -> ${cleanAfter} (+${cleanAfter - cleanBefore}) | Regressed: ${regressed} | Modified rows in sample: ${totalModified}`);
  console.log('Pool sizes:', report.poolSizes);
  for (const v of detailed) {
    console.log(`\n--- [${v.stratum}] ${v.vk} (${v.lang}) | clean ${v.cleanBefore}->${v.cleanAfter} (+${v.deltaClean}) | mods=${v.modifiedRows.length} ---`);
    console.log(`  AR : ${v.arabicText}`);
    console.log(`  SRC: ${v.sourceTokens}`);
    for (const m of v.modifiedRows) {
      console.log(`  MOD: #${m.arPos} "${m.arWord}" [${m.strongsId}] (${m.subSlice}) | via=${m.viaStem || 'direct'} | ${JSON.stringify(m.before)} -> ${JSON.stringify(m.after)}`);
    }
  }
}

main();
