/**
 * scripts/engine_v1_24_1_holdout_and_review.cjs
 *
 * 1. Preserves prior v1.24 holdout report untouched and builds updated exclusion registry:
 *    scripts/engine_v1_24_1_holdout_exclusion_list.json
 *    (v1.24 3,863 + v1.24 20 Hebrew holdout verses + v1.24.1 Gate 135 verses 62:3:12, 66:7:12, 43:2:25, 40:12:29).
 * 2. Draws a fresh SHA-256 seeded 20-verse MULTILINGUAL holdout sample (0 overlap) explicitly
 *    stratified by BOTH slice AND language (Hebrew, Greek, Aramaic):
 *      - Slice 1 Greek (up to 4) + Slice 1 Aramaic (up to 1) + Slice 1 Hebrew (fill to 8)
 *      - Slice 2 Aramaic (up to 2) + Slice 2 Hebrew (fill to 6)
 *      - Slice 3 Greek (up to 2) + Slice 3 Hebrew (fill to 3)
 *      - Deferred unmodified: 1 Greek + 2 Hebrew (3)
 * 3. Documents exact per-language & per-slice pool availability and prints EVERY modified row for review.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { loadAllSources, OT_BOOK_MAP, getBhsChapterVerse, isBiblicalAramaicVerse } = require('./full_66_books_audit_helpers.cjs');

const ROOT = path.resolve(__dirname, '..');
const BASE_STATUS = path.join(ROOT, 'scratch/v1_23_singletons_status.tsv');
const OUT_STATUS = path.join(ROOT, 'scratch/v1_24_union_status.tsv');
const DIFF_PATH = path.join(ROOT, 'scripts/engine_v1_24_union_frozen_diff.jsonl');
const PREV_EXCL = path.join(ROOT, 'scripts/engine_v1_24_holdout_exclusion_list.json');
const PREV_HOLDOUT = path.join(ROOT, 'scripts/engine_v1_24_holdout_and_review_report.json');
const NEW_EXCL = path.join(ROOT, 'scripts/engine_v1_24_1_holdout_exclusion_list.json');
const OUT_REPORT = path.join(ROOT, 'scripts/engine_v1_24_1_holdout_and_review_report.json');

const SEED = 'engine-v1.24.1-multilingual-holdout-2026-12-16';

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
  if (prevItems.length !== 20) throw new Error(`Expected 20 v1.24 holdout verses, got ${prevItems.length}`);
  for (const v of prevItems) if (v.vk) exclSet.add(v.vk);

  const gate135Vks = ['62:3:12', '66:7:12', '43:2:25', '40:12:29'];
  for (const vk of gate135Vks) exclSet.add(vk);

  const sortedExcl = [...exclSet].sort();
  fs.writeFileSync(NEW_EXCL, JSON.stringify({
    generatedAt: new Date().toISOString(),
    previousRegistryCount: (prevExclObj.excludedKeys || []).length,
    v1_24_holdoutAdded: prevItems.length,
    addedGate135Verses: gate135Vks,
    totalExcluded: sortedExcl.length,
    excludedKeys: sortedExcl
  }, null, 2), 'utf8');

  const diffRows = fs.readFileSync(DIFF_PATH, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
  const diffByVk = new Map();
  for (const r of diffRows) {
    if (!diffByVk.has(r.vk)) diffByVk.set(r.vk, []);
    diffByVk.get(r.vk).push(r);
  }

  const getPool = (slice, lang) => [...new Set(diffRows.filter(r => r.slice === slice && r.lang === lang && !exclSet.has(r.vk)).map(r => r.vk))];

  const pools = {
    s1_greek: getPool('slice1_v123_positions', 'greek'),
    s1_aramaic: getPool('slice1_v123_positions', 'aramaic'),
    s1_hebrew: getPool('slice1_v123_positions', 'hebrew'),
    s2_aramaic: getPool('slice2_derived_morph', 'aramaic'),
    s2_hebrew: getPool('slice2_derived_morph', 'hebrew'),
    s3_greek: getPool('slice3_canonical_lemma', 'greek'),
    s3_hebrew: getPool('slice3_canonical_lemma', 'hebrew')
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

  const pS1G = pickUnique(pools.s1_greek, 4, 's1g', 'slice1_positions_greek', 'greek');
  const pS1A = pickUnique(pools.s1_aramaic, 1, 's1a', 'slice1_positions_aramaic', 'aramaic');
  const pS1H = pickUnique(pools.s1_hebrew, 8 - pS1G.length - pS1A.length, 's1h', 'slice1_positions_hebrew', 'hebrew');

  const pS2A = pickUnique(pools.s2_aramaic, 2, 's2a', 'slice2_morph_aramaic', 'aramaic');
  const pS2H = pickUnique(pools.s2_hebrew, 6 - pS2A.length, 's2h', 'slice2_morph_hebrew', 'hebrew');

  const pS3G = pickUnique(pools.s3_greek, 2, 's3g', 'slice3_lemma_greek', 'greek');
  const pS3H = pickUnique(pools.s3_hebrew, 3 - pS3G.length, 's3h', 'slice3_lemma_hebrew', 'hebrew');

  const pDefG = pickUnique(defGreek, 1, 'defg', 'deferred_unmodified_greek', 'greek');
  const pDefH = pickUnique(defHeb, 2, 'defh', 'deferred_unmodified_hebrew', 'hebrew');

  const selected = [...pS1G, ...pS1A, ...pS1H, ...pS2A, ...pS2H, ...pS3G, ...pS3H, ...pDefG, ...pDefH];

  const overlap = selected.filter(s => exclSet.has(s.vk));
  if (overlap.length > 0) throw new Error(`HOLDOUT_OVERLAP: ${JSON.stringify(overlap)}`);

  const sources = loadAllSources();
  const sampleVerses = [];
  let totRecs = 0, baseClean = 0, outClean = 0, paCount = 0;
  const byLanguageCounts = { hebrew: 0, greek: 0, aramaic: 0 };

  for (const item of selected) {
    byLanguageCounts[item.lang]++;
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
    else {
      const [bc, bv] = getBhsChapterVerse(b, c, v);
      tokens = sources.oshbByBook[b] ? sources.oshbByBook[b].get(`${OT_BOOK_MAP[b]}.${bc}.${bv}`) : null;
    }
    const tokMap = new Map((tokens || []).map(t => [t.index, t]));

    const mods = (diffByVk.get(item.vk) || []).map(m => {
      const pos = m.after.orig_word_position || m.origPos;
      const t = tokMap.get(pos);
      const or = outMap.get(m.id);
      return {
        slice: m.slice, lang: m.lang, arPos: m.arPos, arWord: m.arWord, strongsId: m.strongsId,
        origSurface: m.origSurface, origMorph: m.origMorph,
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
    sampleByLanguage: byLanguageCounts,
    totalRecords: totRecs,
    baseClean, outClean, deltaClean: outClean - baseClean, pa: paCount,
    sampleVerses
  };
  fs.writeFileSync(OUT_REPORT, JSON.stringify(report, null, 2), 'utf8');

  console.log(`\n=== ENGINE v1.24.1 MULTILINGUAL HOLDOUT (${sampleVerses.length} VERSES: ${JSON.stringify(byLanguageCounts)}, 0 OVERLAP WITH ${sortedExcl.length} EXCLUDED) ===`);
  console.log(`Eligible pools: ${JSON.stringify(report.eligiblePoolCountsAfterExclusions)}`);
  console.log(`Records: ${baseClean} -> ${outClean} (+${outClean - baseClean}) of ${totRecs} | pa=${paCount}`);
  for (const sv of sampleVerses) {
    console.log(`\n[${sv.stratum}] ${sv.vk} (${sv.baseClean}->${sv.outClean}/${sv.totalRecords}) | ${sv.arVerseText}`);
    for (const m of sv.modifiedRows) {
      console.log(`   [${m.slice}/${m.lang}] #${m.arPos} "${m.arWord}" | ${m.strongsId} ${m.origSurface} (${m.origMorph}) | ${m.reason} | before=${JSON.stringify(m.before)} -> after=${JSON.stringify(m.after)} | src=${m.sourceTokenAtPos} | clean=${m.cleanAfter}`);
    }
  }
}

main();
