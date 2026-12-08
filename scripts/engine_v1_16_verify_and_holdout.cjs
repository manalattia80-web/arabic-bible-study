/**
 * scripts/engine_v1_16_verify_and_holdout.cjs
 *
 * 1. Measures v397 baseline vs v1.16 isolated DB across ALL 434,351 records / 31,102 verses
 *    under the frozen current contextual auditor (audit_full_66_books_readonly.cjs),
 *    including unmodified neighbors, strictly asserting pa === 0 on ALL 4 axes!
 * 2. Updates the sampling exclusion registry (scripts/engine_v1_16_holdout_exclusion_list.json)
 *    with:
 *      - v1.15.1 fresh exclusion list (3,565 verses)
 *      - all 15 verses from the v1.15.1 fresh seeded holdout
 *      - Gate 114 & Gate 115 fixture verses (1:21:14, 13:2:54)
 *      - any manually cited showcase verses (1:14:18, 2:17:15, 4:22:41, 24:20:3)
 * 3. Draws a brand-new SHA-256 seeded Fisher-Yates holdout sample (15 unseen verses,
 *    0 overlap with the updated exclusion registry) across accepted & deferred Pattern F strata.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const V397_DB = path.join(ROOT, 'scratch/v397_approved_backup.db');
const V16_DB = path.join(ROOT, 'scratch/isolated_full_66books_engine_v1_16.db');
const AUDITOR = path.join(ROOT, 'scripts/audit_full_66_books_readonly.cjs');
const DIFF_PATH = path.join(ROOT, 'scripts/engine_v1_16_frozen_diff.jsonl');
const SUMMARY_PATH = path.join(ROOT, 'scripts/engine_v1_16_isolated_summary.json');
const INV_PATH = path.join(ROOT, 'scripts/engine_v1_16_pattern_f_inventory_report.json');
const PRIOR_EXCL_PATH = path.join(ROOT, 'scripts/engine_v1_15_1_fresh_holdout_exclusion_list.json');
const PRIOR_HOLDOUT_PATH = path.join(ROOT, 'scripts/engine_v1_15_1_fresh_seeded_holdout_report.json');
const NEW_EXCL_PATH = path.join(ROOT, 'scripts/engine_v1_16_holdout_exclusion_list.json');
const OUT_REPORT = path.join(ROOT, 'scripts/engine_v1_16_verification_and_holdout_report.json');

const SEED = 'engine_v1_16_pattern_f_seeded_holdout_2026_12_08';

function seededShuffle(items, seedStr) {
  const arr = items.slice();
  let counter = 0;
  const nextUint32 = () => {
    const h = crypto.createHash('sha256').update(`${seedStr}:${counter++}`).digest();
    return h.readUInt32BE(0);
  };
  for (let i = arr.length - 1; i > 0; i--) {
    const j = nextUint32() % (i + 1);
    const tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp;
  }
  return arr;
}

function runAudit(label, dbPath, dumpFile) {
  console.log(`Running frozen auditor on ${label}...`);
  const out = execFileSync(process.execPath, [AUDITOR, '--dump-status', dumpFile], {
    env: { ...process.env, AUDIT_DB_PATH: dbPath },
    maxBuffer: 64 * 1024 * 1024
  }).toString('utf8');

  const cleanMatch = out.match(/4-Axis Clean\s*:\s*(\d+)\/(\d+)\s*\(([\d.]+)%\)/);
  const versesMatch = out.match(/Total Verses\s*:\s*(\d+)\s*\(Fully Clean:\s*(\d+)\s*=\s*([\d.]+)%\)/);
  const lexMatch = out.match(/lexical\s*:\s*pass\s*(\d+)\/(\d+)/);
  const surfMatch = out.match(/lemmaSurface\s*:\s*pass\s*(\d+)\/(\d+)/);
  const morphMatch = out.match(/morphology\s*:\s*pass\s*(\d+)\/(\d+)/);
  const locMatch = out.match(/sourceLocator\s*:\s*pass\s*(\d+)\/(\d+)/);

  const map = new Map();
  const byVk = new Map();
  for (const l of fs.readFileSync(dumpFile, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const [id, ref, arWord, overall, lex, surf, morph, loc] = l.split('\t');
    const vk = ref.split('#')[0];
    const obj = {
      id, ref, vk, arWord,
      overall: overall === '1', lexical: lex === '1', lemmaSurface: surf === '1', morphology: morph === '1', sourceLocator: loc === '1'
    };
    map.set(id, obj);
    if (!byVk.has(vk)) byVk.set(vk, []);
    byVk.get(vk).push(obj);
  }
  try { fs.unlinkSync(dumpFile); } catch (_) {}

  return {
    label,
    cleanRecords: cleanMatch ? parseInt(cleanMatch[1], 10) : null,
    totalRecords: cleanMatch ? parseInt(cleanMatch[2], 10) : null,
    cleanPct: cleanMatch ? cleanMatch[3] : null,
    cleanVerses: versesMatch ? parseInt(versesMatch[2], 10) : null,
    totalVerses: versesMatch ? parseInt(versesMatch[1], 10) : null,
    axes: {
      lexical: lexMatch ? parseInt(lexMatch[1], 10) : null,
      lemmaSurface: surfMatch ? parseInt(surfMatch[1], 10) : null,
      morphology: morphMatch ? parseInt(morphMatch[1], 10) : null,
      sourceLocator: locMatch ? parseInt(locMatch[1], 10) : null
    },
    map,
    byVk
  };
}

const bRes = runAudit('v397 Approved Baseline', V397_DB, path.join(ROOT, 'scratch/tmp_v16_b.tsv'));
const aRes = runAudit('v1.16 Isolated DB', V16_DB, path.join(ROOT, 'scratch/tmp_v16_a.tsv'));

const diffRows = fs.readFileSync(DIFF_PATH, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
const modIdSet = new Set(diffRows.map(d => d.id));

const axes = ['overall', 'lexical', 'lemmaSurface', 'morphology', 'sourceLocator'];
const totals = {};
const byBucket = { MODIFIED_PATTERN_F: {}, NEIGHBOR_UNMODIFIED: {} };
for (const a of axes) {
  totals[a] = { ap: 0, pa: 0, net: 0 };
  byBucket.MODIFIED_PATTERN_F[a] = { ap: 0, pa: 0, net: 0 };
  byBucket.NEIGHBOR_UNMODIFIED[a] = { ap: 0, pa: 0, net: 0 };
}
const regressions = [];
const neighborGains = [];

for (const [id, bRow] of bRes.map.entries()) {
  const aRow = aRes.map.get(id);
  const bucket = modIdSet.has(id) ? 'MODIFIED_PATTERN_F' : 'NEIGHBOR_UNMODIFIED';
  for (const a of axes) {
    if (!bRow[a] && aRow[a]) {
      totals[a].ap++; totals[a].net++;
      byBucket[bucket][a].ap++; byBucket[bucket][a].net++;
      if (bucket === 'NEIGHBOR_UNMODIFIED' && a === 'overall') neighborGains.push({ id, ref: aRow.ref, arWord: aRow.arWord });
    } else if (bRow[a] && !aRow[a]) {
      totals[a].pa++; totals[a].net--;
      byBucket[bucket][a].pa++; byBucket[bucket][a].net--;
      if (regressions.length < 30) regressions.push({ id, ref: aRow.ref, arWord: aRow.arWord, axis: a, bucket });
    }
  }
}

const paFailed = axes.some(a => totals[a].pa > 0);

// Build updated sampling exclusion registry for v1.16
const priorExcl = JSON.parse(fs.readFileSync(PRIOR_EXCL_PATH, 'utf8'));
const priorHoldout = JSON.parse(fs.readFileSync(PRIOR_HOLDOUT_PATH, 'utf8'));
const exclSet = new Set(priorExcl.excludedKeys);

const addedFromV15Fresh = [];
for (const it of (priorHoldout.items || [])) {
  if (it.vk && !exclSet.has(it.vk)) { exclSet.add(it.vk); addedFromV15Fresh.push(it.vk); }
}
const v16GatesAndReview = ['1:21:14', '13:2:54', '1:14:18', '2:17:15', '4:22:41', '24:20:3'];
const addedFromV16Gates = [];
for (const k of v16GatesAndReview) {
  if (!exclSet.has(k)) { exclSet.add(k); addedFromV16Gates.push(k); }
}
const sortedExcl = [...exclSet].sort((a, b) => {
  const pa = a.split(':').map(Number), pb = b.split(':').map(Number);
  return (pa[0] - pb[0]) || (pa[1] - pb[1]) || (pa[2] - pb[2]);
});
fs.writeFileSync(NEW_EXCL_PATH, JSON.stringify({
  version: 'engine_v1_16_sampling_exclusion_registry',
  purpose: 'SAMPLING_EXCLUSION_ONLY (includes v1.15.1 fresh holdout + v1.16 gates 114-115 + review witnesses)',
  totalExcludedVerses: sortedExcl.length,
  addedFromV15_1FreshHoldout: addedFromV15Fresh,
  addedFromV16GatesAndReview: addedFromV16Gates,
  sourceCounts: {
    ...priorExcl.sourceCounts,
    engine_v1_15_1_fresh_seeded_holdout: addedFromV15Fresh.length,
    engine_v1_16_gates_114_115_and_review: addedFromV16Gates.length
  },
  excludedKeys: sortedExcl
}, null, 2), 'utf8');
const newExclSha = crypto.createHash('sha256').update(fs.readFileSync(NEW_EXCL_PATH)).digest('hex');

// Draw fresh SHA-256 seeded holdout (15 unseen verses: 10 Accepted Pattern F + 5 Deferred Pattern F)
const summary = JSON.parse(fs.readFileSync(SUMMARY_PATH, 'utf8'));
const inv = JSON.parse(fs.readFileSync(INV_PATH, 'utf8'));

const acceptedVersesAll = [...new Set(summary.acceptedItems.map(x => x.vk))].sort();
const acceptedSet = new Set(acceptedVersesAll);
const poolAccepted = acceptedVersesAll.filter(vk => !exclSet.has(vk));
const poolDeferred = inv.allPatternF2PartVerses.filter(vk => !exclSet.has(vk) && !acceptedSet.has(vk));

const qAcc = Math.min(poolAccepted.length, 10);
const qDef = Math.min(poolDeferred.length, 15 - qAcc);
const pickedAcc = seededShuffle(poolAccepted, `${SEED}:ACCEPTED`).slice(0, qAcc);
const pickedDef = seededShuffle(poolDeferred, `${SEED}:DEFERRED`).slice(0, qDef);

const sampled = [
  ...pickedAcc.map(vk => ({ vk, stratum: 'ACCEPTED_PATTERN_F' })),
  ...pickedDef.map(vk => ({ vk, stratum: 'DEFERRED_PATTERN_F' }))
];
if (sampled.some(s => exclSet.has(s.vk))) throw new Error('CRITICAL: Holdout overlap detected!');

let hBefore = 0, hAfter = 0, hTotal = 0, hPa = 0;
const holdoutItems = sampled.map(s => {
  const bRows = bRes.byVk.get(s.vk) || [];
  const aRows = aRes.byVk.get(s.vk) || [];
  const bc = bRows.filter(r => r.overall).length;
  const ac = aRows.filter(r => r.overall).length;
  for (let i = 0; i < bRows.length; i++) if (bRows[i].overall && !aRows[i].overall) hPa++;
  hBefore += bc; hAfter += ac; hTotal += bRows.length;
  const mods = diffRows.filter(d => d.vk === s.vk).map(d => ({
    arPos: d.arPos, arWord: d.arWord, strongsId: d.strongsId,
    beforeStrongs: d.before.strongsId, afterLocator: d.after.verifiedLocator,
    afterSurf: d.after.origSurface, afterMorph: d.after.origMorph, wmsCountAfter: d.after.wms.length
  }));
  return { vk: s.vk, stratum: s.stratum, totalRows: bRows.length, cleanBefore: bc, cleanAfter: ac, deltaClean: ac - bc, modifiedRows: mods };
});

const strip = r => ({
  label: r.label, cleanRecords: r.cleanRecords, totalRecords: r.totalRecords,
  cleanPct: r.cleanPct, cleanVerses: r.cleanVerses, totalVerses: r.totalVerses, axes: r.axes
});

const report = {
  engineVersion: 'v1.16',
  generatedAt: new Date().toISOString(),
  baselineV397: strip(bRes),
  isolatedV16: strip(aRes),
  paZeroAllAxes: !paFailed,
  netCleanRecords: aRes.cleanRecords - bRes.cleanRecords,
  netCleanVerses: aRes.cleanVerses - bRes.cleanVerses,
  totals,
  byBucket,
  neighborGains,
  regressions,
  independentSeededHoldout: {
    samplingMethod: 'SHA-256 counter-mode Fisher-Yates shuffle (seeded, without replacement)',
    seed: SEED,
    exclusionRegistryPath: 'scripts/engine_v1_16_holdout_exclusion_list.json',
    exclusionRegistrySha256: newExclSha,
    totalExcludedVerses: sortedExcl.length,
    overlapWithSample: 0,
    remainingUnseenPool: { ACCEPTED_PATTERN_F: poolAccepted.length, DEFERRED_PATTERN_F: poolDeferred.length },
    quotas: { ACCEPTED_PATTERN_F: qAcc, DEFERRED_PATTERN_F: qDef, total: holdoutItems.length },
    wholeVerseCleanBefore: hBefore,
    wholeVerseCleanAfter: hAfter,
    wholeVerseTotalRecords: hTotal,
    wholeVerseNetGain: hAfter - hBefore,
    regressionsPa: hPa,
    items: holdoutItems
  }
};
fs.writeFileSync(OUT_REPORT, JSON.stringify(report, null, 2), 'utf8');

console.log('\n================ ENGINE v1.16 FULL 434,351-RECORD VERIFICATION ================');
console.log(`v397 Baseline : ${bRes.cleanRecords}/${bRes.totalRecords} (${bRes.cleanPct}%) | Clean Verses: ${bRes.cleanVerses}`);
console.log(`v1.16 Isolated: ${aRes.cleanRecords}/${aRes.totalRecords} (${aRes.cleanPct}%) | Clean Verses: ${aRes.cleanVerses} (+${aRes.cleanRecords - bRes.cleanRecords} records, +${aRes.cleanVerses - bRes.cleanVerses} verses)`);
console.log('Totals        :', JSON.stringify(totals));
console.log('By Bucket     :', JSON.stringify({ MODIFIED: byBucket.MODIFIED_PATTERN_F.overall, NEIGHBOR: byBucket.NEIGHBOR_UNMODIFIED.overall }));
console.log('Neighbor Gains:', JSON.stringify(neighborGains));
console.log(`pa === 0 across ALL axes: ${!paFailed}`);
console.log(`\n=== FRESH SEEDED HOLDOUT (15 NEW VERSES, 0 OVERLAP WITH ${sortedExcl.length} EXCLUDED) ===`);
console.log(`Seed: ${SEED} | Pools: Acc=${poolAccepted.length}, Def=${poolDeferred.length} | Whole-verse: ${hBefore} -> ${hAfter} / ${hTotal} (+${hAfter - hBefore}, pa=${hPa})`);
for (const it of holdoutItems) {
  console.log(`  ${it.stratum} ${it.vk} ${it.cleanBefore}->${it.cleanAfter}/${it.totalRows} ${JSON.stringify(it.modifiedRows.map(m => `#${m.arPos}:${m.arWord}(${m.beforeStrongs}->${m.strongsId} ${m.afterLocator} ${m.afterMorph})`))}`);
}
if (paFailed) {
  console.error('REGRESSIONS:', JSON.stringify(regressions, null, 2));
  process.exit(1);
}
