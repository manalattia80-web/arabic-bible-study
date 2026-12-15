/**
 * scripts/engine_v1_23_holdout_and_review.cjs
 *
 * 1. Builds updated exclusion registry: scripts/engine_v1_23_holdout_exclusion_list.json
 *    (v1.22.1 3,799 + v1.22.1 20 holdout + v1.23 summary multilingual examples + Gate 131/132 verses).
 * 2. Draws a fresh SHA-256 seeded 20-verse multilingual holdout sample (0 overlap):
 *      - 10 Hebrew independent singletons
 *      -  5 Greek independent singletons
 *      -  2 Aramaic independent singletons
 *      -  3 Deferred unmodified verses
 * 3. Measures v402 baseline vs v1.23 singletons and prints EVERY modified row for contextual review.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { loadAllSources, OT_BOOK_MAP, getBhsChapterVerse } = require('./full_66_books_audit_helpers.cjs');

const ROOT = path.resolve(__dirname, '..');
const BASE_STATUS = path.join(ROOT, 'scratch/v1_22_coupled_status.tsv');
const OUT_STATUS = path.join(ROOT, 'scratch/v1_23_singletons_status.tsv');
const DIFF_PATH = path.join(ROOT, 'scripts/engine_v1_23_frozen_diff.jsonl');
const PREV_EXCL = path.join(ROOT, 'scripts/engine_v1_22_1_holdout_exclusion_list.json');
const PREV_HOLDOUT = path.join(ROOT, 'scripts/engine_v1_22_1_holdout_and_review_report.json');
const SUM_REPORT = path.join(ROOT, 'scripts/engine_v1_23_summary.json');
const NEW_EXCL = path.join(ROOT, 'scripts/engine_v1_23_holdout_exclusion_list.json');
const OUT_REPORT = path.join(ROOT, 'scripts/engine_v1_23_holdout_and_review_report.json');

const SEED = 'engine-v1.23-independent-singletons-holdout-v2-2026-12-15';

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
  if (prevItems.length !== 20) throw new Error(`Expected 20 v1.22.1 holdout verses, got ${prevItems.length}`);
  for (const v of prevItems) if (v.vk) exclSet.add(v.vk);

  const sumRep = JSON.parse(fs.readFileSync(SUM_REPORT, 'utf8'));
  for (const lang of ['hebrew', 'greek', 'aramaic']) {
    for (const v of (sumRep.multilingualExamples[lang] || [])) if (v.vk) exclSet.add(v.vk);
  }
  const gateVks = ['3:2:4', '43:1:1', '15:5:2', '10:11:15', '62:3:11', '57:1:12'];
  for (const vk of gateVks) exclSet.add(vk);

  const sortedExcl = [...exclSet].sort();
  fs.writeFileSync(NEW_EXCL, JSON.stringify({
    generatedAt: new Date().toISOString(),
    previousRegistryCount: (prevExclObj.excludedKeys || []).length,
    v1_22_1_holdoutAdded: prevItems.length,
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

  const hebPool = [...new Set(diffRows.filter(r => r.lang === 'hebrew' && !exclSet.has(r.vk)).map(r => r.vk))];
  const grkPool = [...new Set(diffRows.filter(r => r.lang === 'greek' && !exclSet.has(r.vk)).map(r => r.vk))];
  const araPool = [...new Set(diffRows.filter(r => r.lang === 'aramaic' && !exclSet.has(r.vk)).map(r => r.vk))];

  const baseByVk = loadStatusByVerse(BASE_STATUS);
  const outByVk = loadStatusByVerse(OUT_STATUS);

  const deferredPool = [];
  for (const [vk, rows] of baseByVk.entries()) {
    if (exclSet.has(vk) || diffByVk.has(vk)) continue;
    if (rows.filter(r => !r.overall).length >= 2) deferredPool.push(vk);
  }

  const pickAra = seededShuffle(araPool, 'ara-v123').slice(0, 2);
  const hebQuota = 12 - pickAra.length;
  const selected = [
    ...seededShuffle(hebPool, 'heb-v123').slice(0, hebQuota).map(vk => ({ vk, stratum: 'hebrew_singleton' })),
    ...seededShuffle(grkPool, 'grk-v123').slice(0, 5).map(vk => ({ vk, stratum: 'greek_singleton' })),
    ...pickAra.map(vk => ({ vk, stratum: 'aramaic_singleton' })),
    ...seededShuffle(deferredPool, 'def-v123').slice(0, 3).map(vk => ({ vk, stratum: 'deferred_unmodified' }))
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
    if (isGreek) tokens = sources.sblByBook[b] ? sources.sblByBook[b].get(`${c}:${v}`) : [];
    else {
      const [bhsCh, bhsVs] = getBhsChapterVerse(b, c, v);
      tokens = sources.oshbByBook[b] ? sources.oshbByBook[b].get(`${OT_BOOK_MAP[b]}.${bhsCh}.${bhsVs}`) : [];
    }
    const tokByIdx = new Map((tokens || []).map(t => [t.index, t]));

    const mods = (diffByVk.get(item.vk) || []).map(m => {
      const t = tokByIdx.get(m.after.orig_word_position);
      const afterSt = outMap.get(m.id);
      return {
        arPos: m.arPos, arWord: m.arWord, strongsId: m.strongsId,
        origSurface: m.origSurface, origMorph: m.origMorph,
        fromPos: m.before.orig_word_position, toPos: m.after.orig_word_position,
        delta: m.delta, outsideWitnessCount: m.outsideVerseCleanWitnessCount,
        targetSourceSurface: t ? (isGreek ? (t.surfaceClean || t.surface) : (t.text || t.surface)) : null,
        afterClean: afterSt ? afterSt.overall : null
      };
    });

    sampleVerses.push({
      vk: item.vk, stratum: item.stratum,
      totalWords: baseRows.length, baseClean: vBase, afterClean: vOut, pa: vPa,
      arVerseText: baseRows.map(r => r.arWord).join(' '),
      modifiedRows: mods
    });
  }

  const report = {
    engineVersion: 'Engine v1.23',
    generatedAt: new Date().toISOString(),
    seed: SEED,
    exclusionRegistryCount: sortedExcl.length,
    overlapWithExclusionRegistry: 0,
    eligiblePools: { hebrewSingletons: hebPool.length, greekSingletons: grkPool.length, aramaicSingletons: araPool.length, deferredAlerted: deferredPool.length },
    totals: { verses: sampleVerses.length, records: totRecs, baseClean, afterClean: outClean, delta: outClean - baseClean, pa: paCount },
    sampleVerses
  };
  fs.writeFileSync(OUT_REPORT, JSON.stringify(report, null, 2), 'utf8');

  console.log(`\n=== ENGINE v1.23 FRESH HOLDOUT SAMPLE (${sampleVerses.length} VERSES, 0 OVERLAP WITH ${sortedExcl.length} EXCLUDED) ===`);
  console.log(`Records: ${baseClean} -> ${outClean} (+${outClean - baseClean}) of ${totRecs} | pa=${paCount}`);
  for (const sv of sampleVerses) {
    console.log(`\n[${sv.stratum}] ${sv.vk} (${sv.baseClean}->${sv.afterClean}/${sv.totalWords}) | ${sv.arVerseText}`);
    for (const m of sv.modifiedRows) {
      console.log(`   #${m.arPos} "${m.arWord}" | ${m.strongsId} ${m.origSurface} (${m.origMorph}) | w${m.fromPos}->w${m.toPos} (Δ=${m.delta}, wit=${m.outsideWitnessCount}) | src=${m.targetSourceSurface} | clean=${m.afterClean}`);
    }
  }
}

main();
