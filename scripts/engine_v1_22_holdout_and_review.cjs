/**
 * scripts/engine_v1_22_holdout_and_review.cjs
 *
 * 1. Builds updated exclusion registry: scripts/engine_v1_22_holdout_exclusion_list.json
 *    (v1.21 3,738 + v1.21 20 holdout + v1.22 inventory 20 examples + v1.22 summary multilingual
 *    examples + Gate 129/130 verses).
 * 2. Draws a fresh SHA-256 seeded stratified holdout sample (0 overlap) across Hebrew,
 *    Greek, (Aramaic if unseen), and deferred unmodified verses.
 * 3. Measures v401 baseline vs v1.22 coupled groups on the holdout sample and prints EVERY
 *    modified row with full Arabic verse text + source tokens for contextual review.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { loadAllSources, OT_BOOK_MAP, getBhsChapterVerse } = require('./full_66_books_audit_helpers.cjs');

const ROOT = path.resolve(__dirname, '..');
const BASE_STATUS = path.join(ROOT, 'scratch/v1_21_case3_status.tsv');
const OUT_STATUS = path.join(ROOT, 'scratch/v1_22_coupled_status.tsv');
const DIFF_PATH = path.join(ROOT, 'scripts/engine_v1_22_frozen_diff.jsonl');
const PREV_EXCL = path.join(ROOT, 'scripts/engine_v1_21_holdout_exclusion_list.json');
const PREV_HOLDOUT = path.join(ROOT, 'scripts/engine_v1_21_holdout_and_review_report.json');
const INV_REPORT = path.join(ROOT, 'scripts/engine_v1_22_inventory_report.json');
const SUM_REPORT = path.join(ROOT, 'scripts/engine_v1_22_summary.json');
const NEW_EXCL = path.join(ROOT, 'scripts/engine_v1_22_holdout_exclusion_list.json');
const OUT_REPORT = path.join(ROOT, 'scripts/engine_v1_22_holdout_and_review_report.json');

const SEED = 'engine-v1.22-coupled-atomic-components-holdout-2026-12-15';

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
  for (const v of (prevRep.sampleVerses || prevRep.items || [])) if (v.vk) exclSet.add(v.vk);

  const invRep = JSON.parse(fs.readFileSync(INV_REPORT, 'utf8'));
  for (const v of [...(invRep.examples.accepted10 || []), ...(invRep.examples.rejected10 || [])]) if (v.vk) exclSet.add(v.vk);

  const sumRep = JSON.parse(fs.readFileSync(SUM_REPORT, 'utf8'));
  for (const lang of ['hebrew', 'greek', 'aramaic']) {
    for (const v of (sumRep.multilingualExamples[lang] || [])) if (v.vk) exclSet.add(v.vk);
  }

  const gateVks = ['2:2:14', '41:5:21', '15:6:12', '1:1:29', '1:4:25', '1:1:20'];
  for (const vk of gateVks) exclSet.add(vk);

  const sortedExcl = [...exclSet].sort();
  fs.writeFileSync(NEW_EXCL, JSON.stringify({
    generatedAt: new Date().toISOString(),
    previousRegistryCount: (prevExclObj.excludedKeys || []).length,
    totalExcluded: sortedExcl.length,
    addedGateVerses: gateVks,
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

  const pickAra = seededShuffle(araPool, 'ara').slice(0, 2);
  const hebQuota = 12 - pickAra.length;
  const selected = [
    ...seededShuffle(hebPool, 'heb').slice(0, hebQuota).map(vk => ({ vk, stratum: 'hebrew_coupled' })),
    ...seededShuffle(grkPool, 'grk').slice(0, 5).map(vk => ({ vk, stratum: 'greek_coupled' })),
    ...pickAra.map(vk => ({ vk, stratum: 'aramaic_coupled' })),
    ...seededShuffle(deferredPool, 'def').slice(0, 3).map(vk => ({ vk, stratum: 'deferred_unmodified' }))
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
        delta: m.delta, deltaSeq: m.deltaSeq, componentSize: m.componentSize,
        outsideWitnessCount: m.outsideVerseCleanWitnessCount,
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
    engineVersion: 'Engine v1.22',
    generatedAt: new Date().toISOString(),
    seed: SEED,
    exclusionRegistryCount: sortedExcl.length,
    overlapWithExclusionRegistry: 0,
    eligiblePools: { hebrewCoupled: hebPool.length, greekCoupled: grkPool.length, aramaicCoupled: araPool.length, deferredAlerted: deferredPool.length },
    totals: { verses: sampleVerses.length, records: totRecs, baseClean, afterClean: outClean, delta: outClean - baseClean, pa: paCount },
    sampleVerses
  };
  fs.writeFileSync(OUT_REPORT, JSON.stringify(report, null, 2), 'utf8');

  console.log(`\n=== ENGINE v1.22 FRESH HOLDOUT SAMPLE (${sampleVerses.length} VERSES, 0 OVERLAP WITH ${sortedExcl.length} EXCLUDED) ===`);
  console.log(`Records: ${baseClean} -> ${outClean} (+${outClean - baseClean}) of ${totRecs} | pa=${paCount}`);
  for (const sv of sampleVerses) {
    console.log(`\n[${sv.stratum}] ${sv.vk} (${sv.baseClean}->${sv.afterClean}/${sv.totalWords}) | ${sv.arVerseText}`);
    for (const m of sv.modifiedRows) {
      console.log(`   #${m.arPos} "${m.arWord}" | ${m.strongsId} ${m.origSurface} (${m.origMorph}) | w${m.fromPos}->w${m.toPos} (Δ=${m.delta}, size=${m.componentSize}, wit=${m.outsideWitnessCount}) | src=${m.targetSourceSurface} | clean=${m.afterClean}`);
    }
  }
}

main();
