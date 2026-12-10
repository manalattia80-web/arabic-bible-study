/**
 * scripts/engine_v1_21_holdout_and_review.cjs
 *
 * 1. Builds updated exclusion registry: scripts/engine_v1_21_holdout_exclusion_list.json
 *    (v1.20.1 3,709 + v1.20.1 18 holdout verses + v1.21 inventory 20 examples + Gate 127/128 verses).
 * 2. Draws a fresh SHA-256 seeded 20-verse stratified holdout sample (0 overlap):
 *      - 8 Hebrew Case 2 (variable-shift) accepted verses
 *      - 5 Greek Case 2 (variable-shift) accepted verses
 *      - 4 Case 1 (v1.20.1 uniform residual on v400) accepted verses
 *      - 3 Deferred unmodified verses
 * 3. Measures v400 baseline vs Case 3 (deduplicated union) on all 20 verses and prints
 *    EVERY modified row with full Arabic verse text + source tokens for contextual review.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { loadAllSources, OT_BOOK_MAP, getBhsChapterVerse } = require('./full_66_books_audit_helpers.cjs');

const ROOT = path.resolve(__dirname, '..');
const BASE_STATUS = path.join(ROOT, 'scratch/v1_19_2_plus_v1_20_combined_status.tsv');
const C3_STATUS = path.join(ROOT, 'scratch/v1_21_case3_status.tsv');
const DIFF_C1 = path.join(ROOT, 'scripts/engine_v1_21_case1_v120_on_v400_frozen_diff.jsonl');
const DIFF_C2 = path.join(ROOT, 'scripts/engine_v1_21_case2_variable_shift_frozen_diff.jsonl');
const DIFF_C3 = path.join(ROOT, 'scripts/engine_v1_21_case3_union_frozen_diff.jsonl');
const PREV_EXCL = path.join(ROOT, 'scripts/engine_v1_20_1_holdout_exclusion_list.json');
const PREV_HOLDOUT = path.join(ROOT, 'scripts/engine_v1_20_1_holdout_and_review_report.json');
const INV_REPORT = path.join(ROOT, 'scripts/engine_v1_21_inventory_report.json');
const NEW_EXCL = path.join(ROOT, 'scripts/engine_v1_21_holdout_exclusion_list.json');
const OUT_REPORT = path.join(ROOT, 'scripts/engine_v1_21_holdout_and_review_report.json');

const SEED = 'engine-v1.21-variable-shift-union-holdout-2026-12-10';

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

  // Add v1.20.1 18 holdout verses
  const prevRep = JSON.parse(fs.readFileSync(PREV_HOLDOUT, 'utf8'));
  for (const v of (prevRep.sampleVerses || prevRep.items || [])) {
    if (v.vk) exclSet.add(v.vk);
  }
  // Add v1.21 inventory 20 example verses
  const invRep = JSON.parse(fs.readFileSync(INV_REPORT, 'utf8'));
  for (const v of [...(invRep.examples.accepted10 || []), ...(invRep.examples.rejected10 || [])]) {
    if (v.vk) exclSet.add(v.vk);
  }
  // Add Gate 127 & Gate 128 verses
  const gateVks = ['1:45:19', '42:7:31', '3:25:32', '2:3:11', '1:2:5', '40:2:7', '1:3:3', '1:1:22'];
  for (const vk of gateVks) exclSet.add(vk);

  const sortedExcl = [...exclSet].sort();
  fs.writeFileSync(NEW_EXCL, JSON.stringify({
    generatedAt: new Date().toISOString(),
    previousRegistryCount: (prevExclObj.excludedKeys || []).length,
    totalExcluded: sortedExcl.length,
    addedGateVerses: gateVks,
    excludedKeys: sortedExcl
  }, null, 2), 'utf8');

  const readJsonl = (p) => fs.readFileSync(p, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
  const c1Rows = readJsonl(DIFF_C1);
  const c2Rows = readJsonl(DIFF_C2);
  const c3Rows = readJsonl(DIFF_C3);

  const c3ByVk = new Map();
  for (const r of c3Rows) {
    if (!c3ByVk.has(r.vk)) c3ByVk.set(r.vk, []);
    c3ByVk.get(r.vk).push(r);
  }

  const c2HebVks = [...new Set(c2Rows.filter(r => r.lang === 'hebrew' && !exclSet.has(r.vk)).map(r => r.vk))];
  const c2GrkVks = [...new Set(c2Rows.filter(r => r.lang === 'greek' && !exclSet.has(r.vk)).map(r => r.vk))];
  const c2VkSet = new Set(c2Rows.map(r => r.vk));
  const c1OnlyVks = [...new Set(c1Rows.filter(r => !exclSet.has(r.vk) && !c2VkSet.has(r.vk)).map(r => r.vk))];

  const baseByVk = loadStatusByVerse(BASE_STATUS);
  const c3ByVkSt = loadStatusByVerse(C3_STATUS);

  const deferredPool = [];
  for (const [vk, rows] of baseByVk.entries()) {
    if (exclSet.has(vk) || c3ByVk.has(vk)) continue;
    if (rows.filter(r => !r.overall).length >= 2) deferredPool.push(vk);
  }

  const selected = [
    ...seededShuffle(c2HebVks, 'c2-heb').slice(0, 8).map(vk => ({ vk, stratum: 'case2_hebrew_variable' })),
    ...seededShuffle(c2GrkVks, 'c2-grk').slice(0, 5).map(vk => ({ vk, stratum: 'case2_greek_variable' })),
    ...seededShuffle(c1OnlyVks, 'c1-uni').slice(0, 4).map(vk => ({ vk, stratum: 'case1_uniform_residual' })),
    ...seededShuffle(deferredPool, 'def').slice(0, 3).map(vk => ({ vk, stratum: 'deferred_unmodified' }))
  ];

  const overlap = selected.filter(s => exclSet.has(s.vk));
  if (overlap.length > 0) throw new Error(`HOLDOUT_OVERLAP: ${JSON.stringify(overlap)}`);

  const sources = loadAllSources();
  const sampleVerses = [];
  let totRecs = 0, baseClean = 0, c3Clean = 0, paCount = 0;

  for (const item of selected) {
    const [b, c, v] = item.vk.split(':').map(Number);
    const isGreek = b >= 40;
    const baseRows = baseByVk.get(item.vk) || [];
    const c3RowsSt = c3ByVkSt.get(item.vk) || [];
    const c3Map = new Map(c3RowsSt.map(r => [r.id, r]));

    let vBase = 0, vC3 = 0, vPa = 0;
    for (const br of baseRows) {
      const cr = c3Map.get(br.id);
      totRecs++;
      if (br.overall) { baseClean++; vBase++; }
      if (cr && cr.overall) { c3Clean++; vC3++; }
      if (br.overall && (!cr || !cr.overall)) { paCount++; vPa++; }
    }

    let tokens = null;
    if (isGreek) tokens = sources.sblByBook[b] ? sources.sblByBook[b].get(`${c}:${v}`) : [];
    else {
      const [bhsCh, bhsVs] = getBhsChapterVerse(b, c, v);
      tokens = sources.oshbByBook[b] ? sources.oshbByBook[b].get(`${OT_BOOK_MAP[b]}.${bhsCh}.${bhsVs}`) : [];
    }
    const tokByIdx = new Map((tokens || []).map(t => [t.index, t]));

    const mods = (c3ByVk.get(item.vk) || []).map(m => {
      const t = tokByIdx.get(m.after.orig_word_position);
      const afterSt = c3Map.get(m.id);
      return {
        arPos: m.arPos, arWord: m.arWord, strongsId: m.strongsId,
        origSurface: m.origSurface, origMorph: m.origMorph,
        fromPos: m.before.orig_word_position, toPos: m.after.orig_word_position,
        delta: m.delta, deltaSeq: m.deltaSeq || null, sourceCase: m.sourceCase,
        outsideWitnessCount: m.outsideVerseCleanWitnessCount,
        targetSourceSurface: t ? (isGreek ? (t.surfaceClean || t.surface) : (t.text || t.surface)) : null,
        targetSourceLemma: t ? t.lemma : null,
        afterClean: afterSt ? afterSt.overall : null
      };
    });

    sampleVerses.push({
      vk: item.vk, stratum: item.stratum,
      totalWords: baseRows.length, baseClean: vBase, unionClean: vC3, pa: vPa,
      arVerseText: baseRows.map(r => r.arWord).join(' '),
      modifiedRows: mods
    });
  }

  const report = {
    engineVersion: 'Engine v1.21',
    generatedAt: new Date().toISOString(),
    seed: SEED,
    exclusionRegistryCount: sortedExcl.length,
    overlapWithExclusionRegistry: 0,
    eligiblePools: {
      case2Hebrew: c2HebVks.length,
      case2Greek: c2GrkVks.length,
      case1UniformOnly: c1OnlyVks.length,
      deferredAlerted: deferredPool.length
    },
    totals: { verses: sampleVerses.length, records: totRecs, baseClean, unionClean: c3Clean, delta: c3Clean - baseClean, pa: paCount },
    sampleVerses
  };
  fs.writeFileSync(OUT_REPORT, JSON.stringify(report, null, 2), 'utf8');

  console.log(`\n=== ENGINE v1.21 FRESH HOLDOUT SAMPLE (20 VERSES, 0 OVERLAP WITH ${sortedExcl.length} EXCLUDED) ===`);
  console.log(`Records: ${baseClean} -> ${c3Clean} (+${c3Clean - baseClean}) of ${totRecs} | pa=${paCount}`);
  for (const sv of sampleVerses) {
    console.log(`\n[${sv.stratum}] ${sv.vk} (${sv.baseClean}->${sv.unionClean}/${sv.totalWords}) | ${sv.arVerseText}`);
    for (const m of sv.modifiedRows) {
      console.log(`   #${m.arPos} "${m.arWord}" | ${m.strongsId} ${m.origSurface} (${m.origMorph}) | w${m.fromPos}->w${m.toPos} (Δ=${m.delta}, wit=${m.outsideWitnessCount}, ${m.sourceCase}) | src=${m.targetSourceSurface} | clean=${m.afterClean}`);
    }
  }
}

main();
