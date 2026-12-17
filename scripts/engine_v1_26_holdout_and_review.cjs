/**
 * scripts/engine_v1_26_holdout_and_review.cjs
 *
 * 1. Builds updated cumulative exclusion registry: scripts/engine_v1_26_holdout_exclusion_list.json
 *    (v1.25.1's 3,932 + v1.25.1's 20 holdout verses + v1.25.2's 6 bare-HTo gate verses +
 *     Engine v1.26 Gate 140/141 verses 1:32:9, 27:2:10).
 * 2. Draws a fresh post-freeze SHA-256 seeded 20-verse MULTILINGUAL holdout sample (0 overlap)
 *    spanning all active Engine v1.26 slices & languages:
 *      - Slice 1D Coupled Components (Hebrew + Greek)
 *      - Slice 1A Monotonic Singletons (Hebrew + Greek)
 *      - Slice 1B Adjacent Swaps (Hebrew)
 *      - Slice 1C Adjacent-Clean Inversions (Hebrew + Greek)
 *      - Slice 3 OSHB Versification Locator Normalization (Hebrew + Aramaic)
 *      - Deferred Unmodified (Hebrew + Greek)
 * 3. Prints EVERY modified row with full Arabic verse & OSHB/SBLGNT source context for review.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { loadAllSources, OT_BOOK_MAP, getBhsChapterVerse, isBiblicalAramaicVerse } = require('./full_66_books_audit_helpers.cjs');

const ROOT = path.resolve(__dirname, '..');
const BASE_STATUS = path.join(ROOT, 'scratch/v1_25_union_status.tsv');
const OUT_STATUS = path.join(ROOT, 'scratch/v1_26_union_status.tsv');
const DIFF_PATH = path.join(ROOT, 'scripts/engine_v1_26_union_frozen_diff.jsonl');
const PREV_EXCL = path.join(ROOT, 'scripts/engine_v1_25_1_holdout_exclusion_list.json');
const PREV_HOLDOUT = path.join(ROOT, 'scripts/engine_v1_25_1_holdout_and_review_report.json');
const NEW_EXCL = path.join(ROOT, 'scripts/engine_v1_26_holdout_exclusion_list.json');
const OUT_REPORT = path.join(ROOT, 'scripts/engine_v1_26_holdout_and_review_report.json');

const SEED = 'engine-v1.26-post-freeze-multilingual-holdout-2026-12-17';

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

  // Add v1.25.2 Gate 139 bare-HTo verses + v1.26 Gate 140/141 verses
  const extraGateVks = [
    '1:30:13', '1:36:35', '1:40:23', '3:8:18', '9:30:18', '13:16:24',
    '1:32:9', '27:2:10'
  ];
  for (const vk of extraGateVks) exclSet.add(vk);

  const sortedExcl = [...exclSet].sort();
  fs.writeFileSync(NEW_EXCL, JSON.stringify({
    generatedAt: new Date().toISOString(),
    previousRegistryCount: (prevExclObj.excludedKeys || []).length,
    v1_25_1_holdoutAdded: prevItems.length,
    addedGate139To141Verses: extraGateVks,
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
    s1D_hebrew: getPool(r => r.subSlice === '1D_v122_coupled_component' && r.lang === 'hebrew'),
    s1D_greek: getPool(r => r.subSlice === '1D_v122_coupled_component' && r.lang === 'greek'),
    s1A_hebrew: getPool(r => r.subSlice === '1A_v123_monotonic_singleton' && r.lang === 'hebrew'),
    s1A_greek: getPool(r => r.subSlice === '1A_v123_monotonic_singleton' && r.lang === 'greek'),
    s1B_any: getPool(r => r.subSlice === '1B_adjacent_exact_triple_swap'),
    s1C_any: getPool(r => r.subSlice === '1C_adjacent_clean_inversion_singleton'),
    s3_aramaic: getPool(r => r.slice === 'slice3_locator_sync' && r.lang === 'aramaic'),
    s3_hebrew: getPool(r => r.slice === 'slice3_locator_sync' && r.lang === 'hebrew')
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
      const [b, c, v] = vk.split(':').map(Number);
      const actualLang = lang || (b >= 40 ? 'greek' : (isBiblicalAramaicVerse(b, c, v) ? 'aramaic' : 'hebrew'));
      out.push({ vk, stratum, lang: actualLang });
      if (out.length >= n) break;
    }
    return out;
  };

  const picked = [
    ...pickUnique(pools.s1D_hebrew, 4, '1dh', 'slice1D_coupled_hebrew', 'hebrew'),
    ...pickUnique(pools.s1D_greek, 2, '1dg', 'slice1D_coupled_greek', 'greek'),
    ...pickUnique(pools.s1A_greek, 2, '1ag', 'slice1A_singleton_greek', 'greek'),
    ...pickUnique(pools.s1A_hebrew, 2, '1ah', 'slice1A_singleton_hebrew', 'hebrew'),
    ...pickUnique(pools.s1B_any, 1, '1b', 'slice1B_swap', null),
    ...pickUnique(pools.s1C_any, 2, '1c', 'slice1C_inversion', null),
    ...pickUnique(pools.s3_aramaic, 2, 's3a', 'slice3_locator_aramaic', 'aramaic'),
    ...pickUnique(pools.s3_hebrew, 3, 's3h', 'slice3_locator_hebrew', 'hebrew'),
    ...pickUnique(defHeb, 1, 'dh', 'deferred_unmodified_hebrew', 'hebrew'),
    ...pickUnique(defGreek, 1, 'dg', 'deferred_unmodified_greek', 'greek')
  ];
  // Top up to 20 from remaining s1A_hebrew or s3_hebrew if any stratum had fewer than requested
  while (picked.length < 20) {
    const extra = pickUnique(pools.s1A_hebrew, 1, `topup${picked.length}`, 'slice1A_singleton_hebrew', 'hebrew');
    if (extra.length) picked.push(...extra);
    else {
      const extra2 = pickUnique(pools.s3_hebrew, 1, `topup3_${picked.length}`, 'slice3_locator_hebrew', 'hebrew');
      if (extra2.length) picked.push(...extra2);
      else break;
    }
  }

  // Assert ZERO overlap with exclusion registry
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
      vk: p.vk,
      stratum: p.stratum,
      lang: p.lang,
      rowsTotal: bRows.length,
      baseClean: vBaseClean,
      outClean: vOutClean,
      deltaClean: vOutClean - vBaseClean,
      regressed: vReg,
      modifiedCount: mods.length,
      arVerse,
      srcVerse,
      modifiedDetails: mods.map(m => ({
        slice: m.slice,
        subSlice: m.subSlice,
        arPos: m.arPos,
        arWord: m.arWord,
        strongsId: m.strongsId,
        origSurface: m.origSurface,
        origMorph: m.origMorph,
        before: m.before,
        after: m.after
      }))
    });
  }

  const report = {
    engine: 'Engine v1.26',
    seed: SEED,
    exclusionRegistryCount: sortedExcl.length,
    overlapWithExclusions: overlap.length,
    sampleVerseCount: sampleVerses.length,
    totalRows,
    baseClean,
    outClean,
    deltaClean: outClean - baseClean,
    regressed,
    totalModifiedRows,
    poolSizes: Object.fromEntries(Object.entries(pools).map(([k, v]) => [k, v.length])),
    sampleVerses
  };
  fs.writeFileSync(OUT_REPORT, JSON.stringify(report, null, 2) + '\n', 'utf8');

  console.log(`\n=== ENGINE v1.26 POST-FREEZE MULTILINGUAL HOLDOUT (${sampleVerses.length} VERSES, ${totalRows} ROWS, 0 OVERLAP WITH ${sortedExcl.length} EXCLUSIONS) ===`);
  console.log(`Clean: ${baseClean} -> ${outClean} (+${outClean - baseClean}) | Regressed: ${regressed} | Modified rows in sample: ${totalModifiedRows}`);
  console.log('Pool sizes:', report.poolSizes);
  for (const sv of sampleVerses) {
    console.log(`\n--- [${sv.stratum}] ${sv.vk} (${sv.lang}) | clean ${sv.baseClean}->${sv.outClean} (+${sv.deltaClean}) | mods=${sv.modifiedCount} ---`);
    console.log(`  AR : ${sv.arVerse}`);
    console.log(`  SRC: ${sv.srcVerse}`);
    for (const m of sv.modifiedDetails) {
      console.log(`  MOD: #${m.arPos} "${m.arWord}" [${m.strongsId} ${m.origSurface} ${m.origMorph}] (${m.subSlice}) | ${JSON.stringify(m.before)} -> ${JSON.stringify(m.after)}`);
    }
  }
}

main();
