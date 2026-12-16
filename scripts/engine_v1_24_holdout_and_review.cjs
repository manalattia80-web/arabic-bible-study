/**
 * scripts/engine_v1_24_holdout_and_review.cjs
 *
 * 1. Builds updated exclusion registry: scripts/engine_v1_24_holdout_exclusion_list.json
 *    (v1.23 3,827 + v1.23 20 holdout + v1.24 Gate 133/134 verses + v1.24 inventory examples).
 * 2. Draws a fresh SHA-256 seeded 20-verse multilingual holdout sample (0 overlap) spanning ALL 3 slices:
 *      -  7 Slice 1 (v1.23 re-eval positions: Hebrew + Greek + Aramaic)
 *      -  7 Slice 2 (derived morphology: Hebrew + Aramaic)
 *      -  3 Slice 3 (canonical lemma orig_word: Hebrew + Greek)
 *      -  3 Deferred unmodified verses
 * 3. Measures v403 baseline vs v1.24 union and prints EVERY modified row with full context for review.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { loadAllSources, OT_BOOK_MAP, getBhsChapterVerse } = require('./full_66_books_audit_helpers.cjs');

const ROOT = path.resolve(__dirname, '..');
const BASE_STATUS = path.join(ROOT, 'scratch/v1_23_singletons_status.tsv');
const OUT_STATUS = path.join(ROOT, 'scratch/v1_24_union_status.tsv');
const DIFF_PATH = path.join(ROOT, 'scripts/engine_v1_24_union_frozen_diff.jsonl');
const PREV_EXCL = path.join(ROOT, 'scripts/engine_v1_23_holdout_exclusion_list.json');
const PREV_HOLDOUT = path.join(ROOT, 'scripts/engine_v1_23_holdout_and_review_report.json');
const INV_REPORT = path.join(ROOT, 'scripts/engine_v1_24_inventory_report.json');
const NEW_EXCL = path.join(ROOT, 'scripts/engine_v1_24_holdout_exclusion_list.json');
const OUT_REPORT = path.join(ROOT, 'scripts/engine_v1_24_holdout_and_review_report.json');

const SEED = 'engine-v1.24-combined-slices-holdout-2026-12-16';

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
  const prevItems = prevRep.sampleVerses || prevRep.items || [];
  if (prevItems.length !== 20) throw new Error(`Expected 20 v1.23 holdout verses, got ${prevItems.length}`);
  for (const v of prevItems) if (v.vk) exclSet.add(v.vk);

  const invRep = JSON.parse(fs.readFileSync(INV_REPORT, 'utf8'));
  for (const lang of ['hebrew', 'greek', 'aramaic']) {
    for (const v of (invRep.track1_v123ReevaluationOnV403.acceptedExamples[lang] || [])) if (v.vk) exclSet.add(v.vk);
    for (const v of (invRep.track3_derivedMorphReevaluationOnV403.sliceAExamples[lang] || [])) if (v.vk) exclSet.add(v.vk);
  }
  for (const v of (invRep.track3_derivedMorphReevaluationOnV403.sliceBExamples || [])) if (v.vk) exclSet.add(v.vk);

  const gateVks = ['1:24:31', '1:1:20'];
  for (const vk of gateVks) exclSet.add(vk);

  const sortedExcl = [...exclSet].sort();
  fs.writeFileSync(NEW_EXCL, JSON.stringify({
    generatedAt: new Date().toISOString(),
    previousRegistryCount: (prevExclObj.excludedKeys || []).length,
    v1_23_holdoutAdded: prevItems.length,
    addedGateVerses: gateVks,
    totalExcluded: sortedExcl.length,
    excludedKeys: sortedExcl
  }, null, 2), 'utf8');

  const diffRows = fs.readFileSync(DIFF_PATH, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
  const diffByVk = new Map();
  for (const r of diffRows) {
    if (!diffByVk.has(r.vk)) diffByVk.set(r.vk, []);
    diffByVk.get(r.vk).push(r);
  }

  const s1Pool = [...new Set(diffRows.filter(r => r.slice === 'slice1_v123_positions' && !exclSet.has(r.vk)).map(r => r.vk))];
  const s2Pool = [...new Set(diffRows.filter(r => r.slice === 'slice2_derived_morph' && !exclSet.has(r.vk)).map(r => r.vk))];
  const s3Pool = [...new Set(diffRows.filter(r => r.slice === 'slice3_canonical_lemma' && !exclSet.has(r.vk)).map(r => r.vk))];

  const baseByVk = loadStatusByVerse(BASE_STATUS);
  const outByVk = loadStatusByVerse(OUT_STATUS);

  const deferredPool = [];
  for (const [vk, rows] of baseByVk.entries()) {
    if (exclSet.has(vk) || diffByVk.has(vk)) continue;
    if (rows.filter(r => !r.overall).length >= 2) deferredPool.push(vk);
  }

  const used = new Set();
  const pickUnique = (pool, n, tag, stratum) => {
    const out = [];
    for (const vk of seededShuffle(pool, tag)) {
      if (used.has(vk)) continue;
      used.add(vk);
      out.push({ vk, stratum });
      if (out.length >= n) break;
    }
    return out;
  };

  const selected = [
    ...pickUnique(s1Pool, 7, 's1-v124', 'slice1_positions'),
    ...pickUnique(s2Pool, 7, 's2-v124', 'slice2_derived_morph'),
    ...pickUnique(s3Pool, 3, 's3-v124', 'slice3_canonical_lemma'),
    ...pickUnique(deferredPool, 3, 'def-v124', 'deferred_unmodified')
  ];

  const overlap = selected.filter(s => exclSet.has(s.vk));
  if (overlap.length > 0) throw new Error(`HOLDOUT_OVERLAP: ${JSON.stringify(overlap)}`);

  const sources = loadAllSources();
  const sampleVerses = [];
  let totRecs = 0, baseClean = 0, outClean = 0, paCount = 0;

  for (const item of selected) {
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
        slice: m.slice, arPos: m.arPos, arWord: m.arWord, strongsId: m.strongsId,
        origSurface: m.origSurface, origMorph: m.origMorph,
        reason: m.reason, before: m.before, after: m.after,
        sourceTokenAtPos: t ? (isGreek ? (t.surfaceClean || t.surface) : (t.text || t.surface)) : null,
        cleanAfter: !!(or && or.overall)
      };
    });

    sampleVerses.push({
      vk: item.vk, stratum: item.stratum, totalRecords: baseRows.length,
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
    sampleVerseCount: sampleVerses.length,
    totalRecords: totRecs,
    baseClean, outClean, deltaClean: outClean - baseClean, pa: paCount,
    sampleVerses
  };
  fs.writeFileSync(OUT_REPORT, JSON.stringify(report, null, 2), 'utf8');

  console.log(`\n=== ENGINE v1.24 FRESH HOLDOUT SAMPLE (${sampleVerses.length} VERSES, 0 OVERLAP WITH ${sortedExcl.length} EXCLUDED) ===`);
  console.log(`Records: ${baseClean} -> ${outClean} (+${outClean - baseClean}) of ${totRecs} | pa=${paCount}`);
  for (const sv of sampleVerses) {
    console.log(`\n[${sv.stratum}] ${sv.vk} (${sv.baseClean}->${sv.outClean}/${sv.totalRecords}) | ${sv.arVerseText}`);
    for (const m of sv.modifiedRows) {
      console.log(`   [${m.slice}] #${m.arPos} "${m.arWord}" | ${m.strongsId} ${m.origSurface} (${m.origMorph}) | ${m.reason} | before=${JSON.stringify(m.before)} -> after=${JSON.stringify(m.after)} | src=${m.sourceTokenAtPos} | clean=${m.cleanAfter}`);
    }
  }
}

main();
