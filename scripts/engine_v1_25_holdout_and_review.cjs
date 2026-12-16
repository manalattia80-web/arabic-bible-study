/**
 * scripts/engine_v1_25_holdout_and_review.cjs
 *
 * 1. Builds updated exclusion registry: scripts/engine_v1_25_holdout_exclusion_list.json
 *    (v1.24.1 3,886 + v1.24.1 20 multilingual holdout verses + Gate 136/137 verses 1:9:19, 1:1:20).
 * 2. Draws a fresh SHA-256 seeded 20-verse MULTILINGUAL holdout sample (0 overlap) spanning ALL 3 slices:
 *      - Slice 1B Adjacent Swaps (Hebrew + Greek)
 *      - Slice 1C Adjacent-Clean Inversions (Hebrew + Greek)
 *      - Slice 2 Derived Morph (Hebrew + Aramaic)
 *      - Slice 3 Canonical Lemma (Hebrew + Greek)
 *      - Deferred unmodified (Hebrew + Greek)
 * 3. Prints EVERY modified row with full Arabic verse & source token context for review.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { loadAllSources, OT_BOOK_MAP, getBhsChapterVerse, isBiblicalAramaicVerse } = require('./full_66_books_audit_helpers.cjs');

const ROOT = path.resolve(__dirname, '..');
const BASE_STATUS = path.join(ROOT, 'scratch/v1_24_union_status.tsv');
const OUT_STATUS = path.join(ROOT, 'scratch/v1_25_union_status.tsv');
const DIFF_PATH = path.join(ROOT, 'scripts/engine_v1_25_union_frozen_diff.jsonl');
const PREV_EXCL = path.join(ROOT, 'scripts/engine_v1_24_1_holdout_exclusion_list.json');
const PREV_HOLDOUT = path.join(ROOT, 'scripts/engine_v1_24_1_holdout_and_review_report.json');
const NEW_EXCL = path.join(ROOT, 'scripts/engine_v1_25_holdout_exclusion_list.json');
const OUT_REPORT = path.join(ROOT, 'scripts/engine_v1_25_holdout_and_review_report.json');

const SEED = 'engine-v1.25-multilingual-holdout-v2-2026-12-16';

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
  if (prevItems.length !== 20) throw new Error(`Expected 20 v1.24.1 holdout verses, got ${prevItems.length}`);
  for (const v of prevItems) if (v.vk) exclSet.add(v.vk);

  const gateVks = ['1:9:19', '1:1:20', '48:1:23', '49:6:21'];
  for (const vk of gateVks) exclSet.add(vk);

  const sortedExcl = [...exclSet].sort();
  fs.writeFileSync(NEW_EXCL, JSON.stringify({
    generatedAt: new Date().toISOString(),
    previousRegistryCount: (prevExclObj.excludedKeys || []).length,
    v1_24_1_holdoutAdded: prevItems.length,
    addedGate136Verses: gateVks,
    totalExcluded: sortedExcl.length,
    excludedKeys: sortedExcl
  }, null, 2), 'utf8');

  const diffRows = fs.readFileSync(DIFF_PATH, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
  const diffByVk = new Map();
  for (const r of diffRows) {
    if (!diffByVk.has(r.vk)) diffByVk.set(r.vk, []);
    diffByVk.get(r.vk).push(r);
  }

  const getPool = (pred) => [...new Set(diffRows.filter(r => pred(r) && !exclSet.has(r.vk)).map(r => r.vk))];
  const pools = {
    s1B_greek: getPool(r => r.subSlice === '1B_adjacent_exact_triple_swap' && r.lang === 'greek'),
    s1B_hebrew: getPool(r => r.subSlice === '1B_adjacent_exact_triple_swap' && r.lang === 'hebrew'),
    s1C_greek: getPool(r => r.subSlice === '1C_adjacent_clean_inversion_singleton' && r.lang === 'greek'),
    s1C_hebrew: getPool(r => r.subSlice === '1C_adjacent_clean_inversion_singleton' && r.lang === 'hebrew'),
    s2_aramaic: getPool(r => r.slice === 'slice2_derived_morph' && r.lang === 'aramaic'),
    s2_hebrew: getPool(r => r.slice === 'slice2_derived_morph' && r.lang === 'hebrew'),
    s3_greek: getPool(r => r.slice === 'slice3_canonical_lemma' && r.lang === 'greek'),
    s3_hebrew: getPool(r => r.slice === 'slice3_canonical_lemma' && r.lang === 'hebrew')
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

  const p1BG = pickUnique(pools.s1B_greek, 2, '1bg', 'slice1B_swap_greek', 'greek');
  const p1BH = pickUnique(pools.s1B_hebrew, 3, '1bh', 'slice1B_swap_hebrew', 'hebrew');
  const p1CG = pickUnique(pools.s1C_greek, 2, '1cg', 'slice1C_inv_greek', 'greek');
  const p1CH = pickUnique(pools.s1C_hebrew, 3, '1ch', 'slice1C_inv_hebrew', 'hebrew');
  const p2A = pickUnique(pools.s2_aramaic, 2, '2a', 'slice2_morph_aramaic', 'aramaic');
  const p2H = pickUnique(pools.s2_hebrew, 5 - p2A.length, '2h', 'slice2_morph_hebrew', 'hebrew');
  const p3G = pickUnique(pools.s3_greek, 2, '3g', 'slice3_lemma_greek', 'greek');
  const p3H = pickUnique(pools.s3_hebrew, 1, '3h', 'slice3_lemma_hebrew', 'hebrew');
  const pDefG = pickUnique(defGreek, 1, 'dg', 'deferred_unmodified_greek', 'greek');
  const pDefH = pickUnique(defHeb, 20 - (p1BG.length + p1BH.length + p1CG.length + p1CH.length + p2A.length + p2H.length + p3G.length + p3H.length + pDefG.length), 'dh', 'deferred_unmodified_hebrew', 'hebrew');

  const selected = [...p1BG, ...p1BH, ...p1CG, ...p1CH, ...p2A, ...p2H, ...p3G, ...p3H, ...pDefG, ...pDefH];
  const overlap = selected.filter(s => exclSet.has(s.vk));
  if (overlap.length > 0) throw new Error(`HOLDOUT_OVERLAP: ${JSON.stringify(overlap)}`);

  const sources = loadAllSources();
  const sampleVerses = [];
  let totRecs = 0, baseClean = 0, outClean = 0, paCount = 0;
  const byLang = { hebrew: 0, greek: 0, aramaic: 0 };

  for (const item of selected) {
    byLang[item.lang]++;
    const [b, c, v] = item.vk.split(':').map(Number);
    const isGreek = b >= 40;
    const baseRows = baseByVk.get(item.vk) || [];
    const outRows = outByVk.get(item.vk) || [];
    const outMap = new Map(outRows.map(r => [r.id, r]));
    let vBase = 0, vOut = 0, vPa = 0;
    for (const br of baseRows) {
      const or = outMap.get(br.id);
      totRecs++;
      if (br.overall) { baseClean++; vBase++; }
      if (or && or.overall) { outClean++; vOut++; }
      if (br.overall && (!or || !or.overall)) { paCount++; vPa++; }
    }
    let tokens = null;
    if (isGreek) tokens = sources.sblByBook[b] ? sources.sblByBook[b].get(`${c}:${v}`) : null;
    else { const [bc, bv] = getBhsChapterVerse(b, c, v); tokens = sources.oshbByBook[b] ? sources.oshbByBook[b].get(`${OT_BOOK_MAP[b]}.${bc}.${bv}`) : null; }
    const tokMap = new Map((tokens || []).map(t => [t.index, t]));

    const mods = (diffByVk.get(item.vk) || []).map(m => {
      const pos = m.after.orig_word_position || m.origPos;
      const t = tokMap.get(pos);
      const or = outMap.get(m.id);
      return {
        slice: m.slice, subSlice: m.subSlice || null, lang: m.lang, arPos: m.arPos, arWord: m.arWord,
        strongsId: m.strongsId, origSurface: m.origSurface, origMorph: m.origMorph,
        reason: m.reason, before: m.before, after: m.after,
        sourceTokenAtPos: t ? (isGreek ? (t.surfaceClean || t.surface) : (t.text || t.surface)) : null,
        cleanAfter: !!(or && or.overall)
      };
    });
    sampleVerses.push({
      vk: item.vk, stratum: item.stratum, lang: item.lang, totalRecords: baseRows.length,
      baseClean: vBase, outClean: vOut, deltaClean: vOut - vBase, pa: vPa,
      arVerseText: baseRows.map(r => r.arWord).join(' '),
      modifiedRows: mods
    });
  }

  const report = {
    generatedAt: new Date().toISOString(),
    seed: SEED,
    exclusionRegistryCount: sortedExcl.length,
    overlapWithExclusionRegistry: overlap.length,
    eligiblePoolCountsAfterExclusions: Object.fromEntries(Object.entries(pools).map(([k, v]) => [k, v.length])),
    sampleVerseCount: sampleVerses.length,
    sampleByLanguage: byLang,
    totalRecords: totRecs,
    baseClean, outClean, deltaClean: outClean - baseClean, pa: paCount,
    sampleVerses
  };
  fs.writeFileSync(OUT_REPORT, JSON.stringify(report, null, 2), 'utf8');

  console.log(`\n=== ENGINE v1.25 MULTILINGUAL HOLDOUT (${sampleVerses.length} VERSES: ${JSON.stringify(byLang)}, 0 OVERLAP WITH ${sortedExcl.length} EXCLUDED) ===`);
  console.log(`Records: ${baseClean} -> ${outClean} (+${outClean - baseClean}) of ${totRecs} | pa=${paCount}`);
  for (const sv of sampleVerses) {
    console.log(`\n[${sv.stratum}] ${sv.vk} (${sv.baseClean}->${sv.outClean}/${sv.totalRecords}) | ${sv.arVerseText}`);
    for (const m of sv.modifiedRows) {
      console.log(`   [${m.subSlice || m.slice}/${m.lang}] #${m.arPos} "${m.arWord}" | ${m.strongsId} ${m.origSurface} (${m.origMorph}) | before=${JSON.stringify(m.before)} -> after=${JSON.stringify(m.after)} | src=${m.sourceTokenAtPos} | clean=${m.cleanAfter}`);
    }
  }
}

main();
