/**
 * scripts/engine_v1_20_1_holdout_and_review.cjs
 *
 * 1. Builds complete exclusion list: scripts/engine_v1_20_1_holdout_exclusion_list.json
 *    - v1.19.1 exclusion registry (3,661)
 *    - v1.19.1 20 holdout verses (from `items` key — strictly asserted === 20!)
 *    - Gate 124 (5 verses) + Gate 125 (2 verses) => verifies pre-v1.20 union === 3,687
 *    - v1.20 20 holdout verses (from `sampleVerses` key — strictly asserted === 20!)
 *    - Gate 126 new verses (42:18:43, 42:23:43) => total 3,709 excluded verses
 * 2. Draws a fresh SHA-256 seeded stratified holdout sample (20 verses, 0 overlap):
 *      - 10 Hebrew accepted verses
 *      -  5 Greek accepted verses
 *      -  2 Aramaic accepted verses
 *      -  3 Deferred candidate verses (not modified)
 * 3. Measures v399 baseline vs v1.20.1 alone vs combined v1.19.2+v1.20.1 on the 20 holdout verses
 *    and outputs full Arabic verse text + source tokens for contextual review of EVERY modified row.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const {
  loadAllSources,
  OT_BOOK_MAP,
  getBhsChapterVerse
} = require('./full_66_books_audit_helpers.cjs');

const ROOT = path.resolve(__dirname, '..');
const BASE_STATUS = path.join(ROOT, 'scratch/combined_v399_candidate_status.tsv');
const V120_STATUS = path.join(ROOT, 'scratch/v1_20_alone_status.tsv');
const COMBINED_STATUS = path.join(ROOT, 'scratch/v1_19_2_plus_v1_20_combined_status.tsv');
const DIFF_V120 = path.join(ROOT, 'scripts/engine_v1_20_frozen_diff.jsonl');
const PREV_EXCL = path.join(ROOT, 'scripts/engine_v1_19_1_holdout_exclusion_list.json');
const PREV_V19_HOLDOUT = path.join(ROOT, 'scripts/engine_v1_19_1_holdout_and_review_report.json');
const PREV_V20_HOLDOUT = path.join(ROOT, 'scripts/engine_v1_20_holdout_and_review_report.json');
const NEW_EXCL = path.join(ROOT, 'scripts/engine_v1_20_1_holdout_exclusion_list.json');
const OUT_REPORT = path.join(ROOT, 'scripts/engine_v1_20_1_holdout_and_review_report.json');

const SEED = 'engine-v1.20.1-uniform-shift-blocks-holdout-2026-12-10';

function seededShuffle(arr, seedTag) {
  return [...arr].sort((a, b) => {
    const ha = crypto.createHash('sha256').update(`${SEED}|${seedTag}|${a}`).digest('hex');
    const hb = crypto.createHash('sha256').update(`${SEED}|${seedTag}|${b}`).digest('hex');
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
      overall: overall === '1',
      lexical: lex === '1',
      lemmaSurface: surf === '1',
      morphology: morph === '1',
      sourceLocator: loc === '1'
    });
  }
  return byVk;
}

function main() {
  const prevExclObj = JSON.parse(fs.readFileSync(PREV_EXCL, 'utf8'));
  const exclSet = new Set(prevExclObj.excludedKeys || []);

  // 1. Add v1.19.1 20 holdout verses (reads `items`!)
  const v19Rep = JSON.parse(fs.readFileSync(PREV_V19_HOLDOUT, 'utf8'));
  const v19Items = v19Rep.items || v19Rep.sampleVerses || v19Rep.verses || [];
  if (v19Items.length !== 20) throw new Error(`Expected 20 v1.19.1 holdout items, got ${v19Items.length}`);
  for (const v of v19Items) {
    if (!v.vk) throw new Error('Missing vk in v1.19.1 holdout item');
    exclSet.add(v.vk);
  }

  // 2. Add Gate 124 (5) & Gate 125 (2)
  for (const vk of ['2:24:12', '24:44:29', '30:3:2', '23:48:11', '9:20:13', '1:1:12', '40:3:3']) {
    exclSet.add(vk);
  }
  const preV20UnionCount = exclSet.size;
  if (preV20UnionCount !== 3687) {
    throw new Error(`Expected pre-v1.20 exclusion union === 3687, got ${preV20UnionCount}`);
  }

  // 3. Add v1.20 20 holdout verses (preserved report) + Gate 126 (42:18:43, 42:23:43)
  const v20Rep = JSON.parse(fs.readFileSync(PREV_V20_HOLDOUT, 'utf8'));
  const v20Items = v20Rep.sampleVerses || v20Rep.items || [];
  if (v20Items.length !== 20) throw new Error(`Expected 20 v1.20 holdout items, got ${v20Items.length}`);
  for (const v of v20Items) {
    if (!v.vk) throw new Error('Missing vk in v1.20 holdout item');
    exclSet.add(v.vk);
  }
  for (const vk of ['42:18:43', '42:23:43']) {
    exclSet.add(vk);
  }

  const sortedExcl = [...exclSet].sort();
  fs.writeFileSync(NEW_EXCL, JSON.stringify({
    generatedAt: new Date().toISOString(),
    previousRegistryCount: (prevExclObj.excludedKeys || []).length,
    v1_19_1_holdoutAdded: v19Items.length,
    preV20UnionCount,
    v1_20_holdoutAdded: v20Items.length,
    addedGateVerses: ['2:24:12', '24:44:29', '30:3:2', '23:48:11', '9:20:13', '1:1:12', '40:3:3', '42:18:43', '42:23:43'],
    totalExcluded: sortedExcl.length,
    excludedKeys: sortedExcl
  }, null, 2), 'utf8');

  const diffRows = fs.readFileSync(DIFF_V120, 'utf8').trim().split('\n').map(l => JSON.parse(l));
  const acceptedByVk = new Map();
  for (const r of diffRows) {
    if (!acceptedByVk.has(r.vk)) acceptedByVk.set(r.vk, { vk: r.vk, book: r.book, ch: r.ch, vs: r.vs, lang: r.lang, rows: [] });
    acceptedByVk.get(r.vk).rows.push(r);
  }

  const hebPool = [];
  const grkPool = [];
  const araPool = [];
  for (const [vk, info] of acceptedByVk.entries()) {
    if (exclSet.has(vk)) continue;
    if (info.lang === 'hebrew') hebPool.push(vk);
    else if (info.lang === 'greek') grkPool.push(vk);
    else if (info.lang === 'aramaic') araPool.push(vk);
  }

  const baseByVk = loadStatusByVerse(BASE_STATUS);
  const v120ByVk = loadStatusByVerse(V120_STATUS);
  const combByVk = loadStatusByVerse(COMBINED_STATUS);

  const deferredPool = [];
  for (const [vk, rows] of baseByVk.entries()) {
    if (exclSet.has(vk) || acceptedByVk.has(vk)) continue;
    if (rows.filter(r => !r.overall).length >= 2) deferredPool.push(vk);
  }

  const pickHeb = seededShuffle(hebPool, 'hebrew-accepted').slice(0, 10);
  const pickGrk = seededShuffle(grkPool, 'greek-accepted').slice(0, 5);
  const pickAra = seededShuffle(araPool, 'aramaic-accepted').slice(0, 2);
  const pickDef = seededShuffle(deferredPool, 'deferred-alerted').slice(0, 3);

  const selected = [
    ...pickHeb.map(vk => ({ vk, stratum: 'hebrew_accepted' })),
    ...pickGrk.map(vk => ({ vk, stratum: 'greek_accepted' })),
    ...pickAra.map(vk => ({ vk, stratum: 'aramaic_accepted' })),
    ...pickDef.map(vk => ({ vk, stratum: 'deferred_unmodified' }))
  ];

  const overlap = selected.filter(s => exclSet.has(s.vk));
  if (overlap.length > 0) throw new Error(`HOLDOUT_OVERLAP: ${JSON.stringify(overlap)}`);

  const sources = loadAllSources();
  const sampleVerses = [];
  let totRecs = 0, baseClean = 0, v120Clean = 0, combClean = 0, paCount = 0;

  for (const item of selected) {
    const [b, c, v] = item.vk.split(':').map(Number);
    const isGreek = b >= 40;
    const baseRows = baseByVk.get(item.vk) || [];
    const v120Rows = v120ByVk.get(item.vk) || [];
    const combRows = combByVk.get(item.vk) || [];
    const v120Map = new Map(v120Rows.map(r => [r.id, r]));
    const combMap = new Map(combRows.map(r => [r.id, r]));

    let vBaseClean = 0, vV120Clean = 0, vCombClean = 0, vPa = 0;
    for (const br of baseRows) {
      const vr = v120Map.get(br.id);
      const cr = combMap.get(br.id);
      totRecs++;
      if (br.overall) { baseClean++; vBaseClean++; }
      if (vr && vr.overall) { v120Clean++; vV120Clean++; }
      if (cr && cr.overall) { combClean++; vCombClean++; }
      if (br.overall && (!vr || !vr.overall || !cr || !cr.overall)) { paCount++; vPa++; }
    }

    const arText = baseRows.map(r => r.arWord).join(' ');
    let tokens = null;
    if (isGreek) {
      tokens = sources.sblByBook[b] ? sources.sblByBook[b].get(`${c}:${v}`) : [];
    } else {
      const [bhsCh, bhsVs] = getBhsChapterVerse(b, c, v);
      tokens = sources.oshbByBook[b] ? sources.oshbByBook[b].get(`${OT_BOOK_MAP[b]}.${bhsCh}.${bhsVs}`) : [];
    }
    const tokByIdx = new Map((tokens || []).map(t => [t.index, t]));

    const acc = acceptedByVk.get(item.vk);
    const modifiedDetails = acc ? acc.rows.map(m => {
      const t = tokByIdx.get(m.after.orig_word_position);
      const afterSt = v120Map.get(m.id);
      return {
        arPos: m.arPos,
        arWord: m.arWord,
        strongsId: m.strongsId,
        origSurface: m.origSurface,
        origMorph: m.origMorph,
        fromPos: m.before.orig_word_position,
        toPos: m.after.orig_word_position,
        delta: m.delta,
        blockLength: m.blockLength,
        outsideWitnessCount: m.outsideVerseCleanWitnessCount,
        targetSourceSurface: t ? (isGreek ? (t.surfaceClean || t.surface) : (t.text || t.surface)) : null,
        targetSourceLemma: t ? t.lemma : null,
        targetSourceMorph: t ? t.morph : null,
        afterClean: afterSt ? afterSt.overall : null
      };
    }) : [];

    sampleVerses.push({
      vk: item.vk,
      stratum: item.stratum,
      totalWords: baseRows.length,
      baseClean: vBaseClean,
      v120Clean: vV120Clean,
      combinedClean: vCombClean,
      pa: vPa,
      arVerseText: arText,
      modifiedRows: modifiedDetails
    });
  }

  const report = {
    engineVersion: 'Engine v1.20.1',
    generatedAt: new Date().toISOString(),
    seed: SEED,
    preV20UnionCount,
    exclusionRegistryCount: sortedExcl.length,
    overlapWithExclusionRegistry: 0,
    eligiblePools: {
      hebrewAccepted: hebPool.length,
      greekAccepted: grkPool.length,
      aramaicAccepted: araPool.length,
      deferredAlerted: deferredPool.length
    },
    totals: {
      verses: sampleVerses.length,
      records: totRecs,
      baseClean,
      v120Clean,
      combinedClean: combClean,
      deltaV120: v120Clean - baseClean,
      deltaCombined: combClean - baseClean,
      pa: paCount
    },
    sampleVerses
  };
  fs.writeFileSync(OUT_REPORT, JSON.stringify(report, null, 2), 'utf8');

  console.log(`\n=== ENGINE v1.20.1 FRESH HOLDOUT SAMPLE (20 VERSES, 0 OVERLAP WITH ${sortedExcl.length} EXCLUDED, preV20Union=${preV20UnionCount}) ===`);
  console.log(`Records: ${baseClean} -> ${v120Clean} (v1.20.1: +${v120Clean - baseClean}) / ${combClean} (combined: +${combClean - baseClean}) of ${totRecs} | pa=${paCount}`);
  for (const sv of sampleVerses) {
    console.log(`\n[${sv.stratum}] ${sv.vk} (${sv.baseClean}->${sv.v120Clean}/${sv.totalWords}) | ${sv.arVerseText}`);
    for (const m of sv.modifiedRows) {
      console.log(`   #${m.arPos} "${m.arWord}" | ${m.strongsId} ${m.origSurface} (${m.origMorph}) | w${m.fromPos}->w${m.toPos} (Δ=${m.delta}, len=${m.blockLength}, wit=${m.outsideWitnessCount}) | src=${m.targetSourceSurface} [${m.targetSourceLemma}] | clean=${m.afterClean}`);
    }
  }
}

main();
