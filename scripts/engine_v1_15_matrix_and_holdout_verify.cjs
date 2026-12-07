/**
 * scripts/engine_v1_15_matrix_and_holdout_verify.cjs
 *
 * Computes:
 *   1. Exact 2x2 Impact Matrix across all 434,351 records / 31,102 verses:
 *        - Cell 1: Old Frozen Auditor x v396 Fixed DB
 *        - Cell 2: Old Frozen Auditor x v1.15 Isolated DB
 *        - Cell 3: New Contextual Auditor x v396 Fixed DB
 *        - Cell 4: New Contextual Auditor x v1.15 Isolated DB
 *   2. Exact per-axis pa/ap (Cell 3 -> Cell 4 under the SAME New Auditor), broken down by:
 *        - Class 1 rows (9)
 *        - Class 2 rows (88)
 *        - Unmodified neighbor rows (434,254)
 *      Fails if pa > 0 on ANY axis!
 *   3. Post-freeze independent holdout sample (15 new verses with ZERO overlap with
 *      engine_v1_15_holdout_exclusion_list.json [3,541 keys]), covering BOTH accepted
 *      (Class 1 & Class 2) and deferred cases from the eligible B/C/D population.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const V396_DB = path.join(ROOT, 'scratch/v396_approved_backup.db');
const V15_DB = path.join(ROOT, 'scratch/isolated_full_66books_engine_v1_15.db');
const OLD_AUDITOR = path.join(ROOT, 'scripts/audit_full_66_books_readonly_v396_frozen.cjs');
const NEW_AUDITOR = path.join(ROOT, 'scripts/audit_full_66_books_readonly.cjs');
const DIFF_PATH = path.join(ROOT, 'scripts/engine_v1_15_frozen_diff.jsonl');
const SUMMARY_PATH = path.join(ROOT, 'scripts/engine_v1_15_isolated_summary.json');
const EXCL_V15_PATH = path.join(ROOT, 'scripts/engine_v1_15_holdout_exclusion_list.json');
const INV_PATH = path.join(ROOT, 'scripts/engine_v1_15_oshb_plus_inventory_report.json');
const OUT_REPORT = path.join(ROOT, 'scripts/engine_v1_15_2x2_matrix_and_holdout_report.json');

function runAuditorCell(label, auditorPath, dbPath, dumpFile) {
  console.log(`Running ${label}...`);
  const out = execFileSync(process.execPath, [auditorPath, '--dump-status', dumpFile], {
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
  for (const line of fs.readFileSync(dumpFile, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    const [id, ref, arWord, overall, lex, surf, morph, loc] = line.split('\t');
    const vk = ref.split('#')[0];
    map.set(id, {
      id, ref, vk, arWord,
      overall: overall === '1',
      lexical: lex === '1',
      lemmaSurface: surf === '1',
      morphology: morph === '1',
      sourceLocator: loc === '1'
    });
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
    map
  };
}

const c1 = runAuditorCell('Cell 1: Old Auditor x v396 Fixed', OLD_AUDITOR, V396_DB, path.join(ROOT, 'scratch/m_c1.tsv'));
const c2 = runAuditorCell('Cell 2: Old Auditor x v1.15 Isolated', OLD_AUDITOR, V15_DB, path.join(ROOT, 'scratch/m_c2.tsv'));
const c3 = runAuditorCell('Cell 3: New Auditor x v396 Fixed', NEW_AUDITOR, V396_DB, path.join(ROOT, 'scratch/m_c3.tsv'));
const c4 = runAuditorCell('Cell 4: New Auditor x v1.15 Isolated', NEW_AUDITOR, V15_DB, path.join(ROOT, 'scratch/m_c4.tsv'));

// Load diff rows to classify Class 1 vs Class 2 vs Unmodified
const diffRows = fs.readFileSync(DIFF_PATH, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
const classById = new Map();
for (const d of diffRows) classById.set(d.id, d.class);

function compareMaps(beforeMap, afterMap) {
  const axes = ['overall', 'lexical', 'lemmaSurface', 'morphology', 'sourceLocator'];
  const totals = {};
  const byBucket = { CLASS1: {}, CLASS2: {}, NEIGHBOR_UNMODIFIED: {} };
  for (const a of axes) {
    totals[a] = { ap: 0, pa: 0, net: 0 };
    for (const b of Object.keys(byBucket)) byBucket[b][a] = { ap: 0, pa: 0, net: 0 };
  }
  const regressions = [];
  const neighborGains = [];

  for (const [id, bRow] of beforeMap.entries()) {
    const aRow = afterMap.get(id);
    if (!aRow) throw new Error(`Missing row ${id} in afterMap`);
    const bucket = classById.get(id) || 'NEIGHBOR_UNMODIFIED';
    for (const a of axes) {
      if (!bRow[a] && aRow[a]) {
        totals[a].ap++;
        totals[a].net++;
        byBucket[bucket][a].ap++;
        byBucket[bucket][a].net++;
        if (bucket === 'NEIGHBOR_UNMODIFIED' && a === 'overall') {
          neighborGains.push({ id, ref: aRow.ref, arWord: aRow.arWord });
        }
      } else if (bRow[a] && !aRow[a]) {
        totals[a].pa++;
        totals[a].net--;
        byBucket[bucket][a].pa++;
        byBucket[bucket][a].net--;
        if (regressions.length < 30) {
          regressions.push({ id, ref: aRow.ref, arWord: aRow.arWord, axis: a, bucket });
        }
      }
    }
  }
  return { totals, byBucket, regressions, neighborGains };
}

const validatorDeltaOnV396 = compareMaps(c1.map, c3.map);
const dataDeltaUnderNewAuditor = compareMaps(c3.map, c4.map);

// Check pa === 0 under New Auditor (Cell 3 -> Cell 4)
const paFailed = ['overall', 'lexical', 'lemmaSurface', 'morphology', 'sourceLocator'].some(a => dataDeltaUnderNewAuditor.totals[a].pa > 0);

// Build post-freeze independent holdout sample (15 new verses, ZERO overlap with 3,541 sampling exclusion registry)
const exclV15 = JSON.parse(fs.readFileSync(EXCL_V15_PATH, 'utf8'));
const exclSet = new Set(exclV15.excludedKeys);
const exclSha = crypto.createHash('sha256').update(fs.readFileSync(EXCL_V15_PATH)).digest('hex');

const summary = JSON.parse(fs.readFileSync(SUMMARY_PATH, 'utf8'));
const inv = JSON.parse(fs.readFileSync(INV_PATH, 'utf8'));

// Eligible accepted verses (Class 1 & Class 2) not in exclSet
const acceptedClass1Verses = [...new Set(summary.class1Items.map(x => x.vk))].filter(vk => !exclSet.has(vk)).sort();
const acceptedClass2Verses = [...new Set(summary.class2Items.map(x => x.vk))].filter(vk => !exclSet.has(vk)).sort();
const acceptedAllSet = new Set([...acceptedClass1Verses, ...acceptedClass2Verses]);

// Eligible deferred B/C/D verses not in exclSet and not in acceptedAllSet
const deferredCandidateVerses = new Set();
for (const pat of ['B_SINGLE_AR_FIRST_PART', 'C_SINGLE_AR_LAST_PART', 'D_TWO_OR_MORE_AR_SPLIT']) {
  for (const u of (inv.sampleByPattern[pat] || [])) {
    if (u.vk && !exclSet.has(u.vk) && !acceptedAllSet.has(u.vk)) deferredCandidateVerses.add(u.vk);
  }
}
const deferredVersesList = [...deferredCandidateVerses].sort();

// Deterministic selection: up to 4 Class 1 + 7 Class 2 + 4 Deferred = 15 fresh unseen verses
const pickEvenly = (arr, k) => {
  if (arr.length <= k) return arr.slice();
  const out = [];
  for (let i = 0; i < k; i++) {
    const idx = Math.floor((i * arr.length) / k);
    out.push(arr[idx]);
  }
  return out;
};

const pickedC1 = pickEvenly(acceptedClass1Verses, 4);
const pickedC2 = pickEvenly(acceptedClass2Verses, 7);
const pickedDef = pickEvenly(deferredVersesList, Math.max(0, 15 - pickedC1.length - pickedC2.length));
const holdoutVerses = [
  ...pickedC1.map(vk => ({ vk, stratum: 'ACCEPTED_CLASS1' })),
  ...pickedC2.map(vk => ({ vk, stratum: 'ACCEPTED_CLASS2' })),
  ...pickedDef.map(vk => ({ vk, stratum: 'DEFERRED_BCD' }))
];

// Verify ZERO overlap with exclusion list
const overlapCount = holdoutVerses.filter(v => exclSet.has(v.vk)).length;
if (overlapCount !== 0) throw new Error(`CRITICAL: Holdout overlap with exclusion registry: ${overlapCount}`);

// Compute whole-verse before/after under New Auditor (Cell 3 -> Cell 4) for each holdout verse
const rowsByVkC3 = new Map();
const rowsByVkC4 = new Map();
for (const r of c3.map.values()) {
  if (!rowsByVkC3.has(r.vk)) rowsByVkC3.set(r.vk, []);
  rowsByVkC3.get(r.vk).push(r);
}
for (const r of c4.map.values()) {
  if (!rowsByVkC4.has(r.vk)) rowsByVkC4.set(r.vk, []);
  rowsByVkC4.get(r.vk).push(r);
}

let holdoutBeforeClean = 0, holdoutAfterClean = 0, holdoutTotalRows = 0;
const holdoutItems = holdoutVerses.map(hv => {
  const bRows = rowsByVkC3.get(hv.vk) || [];
  const aRows = rowsByVkC4.get(hv.vk) || [];
  const bClean = bRows.filter(x => x.overall).length;
  const aClean = aRows.filter(x => x.overall).length;
  holdoutBeforeClean += bClean;
  holdoutAfterClean += aClean;
  holdoutTotalRows += bRows.length;
  const diffsInVerse = diffRows.filter(d => d.vk === hv.vk).map(d => ({
    class: d.class, arPos: d.arPos, arWord: d.arWord, strongsId: d.strongsId,
    beforeLocator: d.before.verifiedLocator, afterLocator: d.after.verifiedLocator,
    beforeSurf: d.before.origSurface, afterSurf: d.after.origSurface,
    beforeMorph: d.before.origMorph, afterMorph: d.after.origMorph,
    wmsCountAfter: d.after.wms.length
  }));
  return {
    vk: hv.vk,
    stratum: hv.stratum,
    totalRows: bRows.length,
    cleanBeforeNewAuditor: bClean,
    cleanAfterNewAuditor: aClean,
    deltaClean: aClean - bClean,
    modifiedRows: diffsInVerse
  };
});

const stripMap = c => ({
  label: c.label, cleanRecords: c.cleanRecords, totalRecords: c.totalRecords,
  cleanPct: c.cleanPct, cleanVerses: c.cleanVerses, totalVerses: c.totalVerses, axes: c.axes
});

const report = {
  generatedAt: new Date().toISOString(),
  matrix2x2: {
    cell1_oldAuditor_v396: stripMap(c1),
    cell2_oldAuditor_v15: stripMap(c2),
    cell3_newAuditor_v396: stripMap(c3),
    cell4_newAuditor_v15: stripMap(c4)
  },
  validatorUpgradeDeltaOnV396: {
    netCleanRecords: c3.cleanRecords - c1.cleanRecords,
    totals: validatorDeltaOnV396.totals
  },
  dataImpactUnderNewAuditor: {
    paZeroAllAxes: !paFailed,
    netCleanRecords: c4.cleanRecords - c3.cleanRecords,
    netCleanVerses: c4.cleanVerses - c3.cleanVerses,
    totals: dataDeltaUnderNewAuditor.totals,
    byBucket: dataDeltaUnderNewAuditor.byBucket,
    neighborGains: dataDeltaUnderNewAuditor.neighborGains,
    regressions: dataDeltaUnderNewAuditor.regressions
  },
  independentHoldout: {
    samplingExclusionListPath: 'scripts/engine_v1_15_holdout_exclusion_list.json',
    samplingExclusionListSha256: exclSha,
    samplingExclusionUniqueVerses: exclSet.size,
    overlapWithExclusionList: overlapCount,
    sampleCount: holdoutItems.length,
    strataCounts: {
      ACCEPTED_CLASS1: pickedC1.length,
      ACCEPTED_CLASS2: pickedC2.length,
      DEFERRED_BCD: pickedDef.length
    },
    wholeVerseCleanBefore: holdoutBeforeClean,
    wholeVerseCleanAfter: holdoutAfterClean,
    wholeVerseTotalRecords: holdoutTotalRows,
    items: holdoutItems
  }
};

fs.writeFileSync(OUT_REPORT, JSON.stringify(report, null, 2), 'utf8');

console.log('\n================ 2x2 IMPACT MATRIX (434,351 RECORDS) ================');
console.log(`Cell 1 (Old Auditor x v396) : ${c1.cleanRecords}/${c1.totalRecords} (${c1.cleanPct}%) | Clean Verses: ${c1.cleanVerses}`);
console.log(`Cell 2 (Old Auditor x v1.15): ${c2.cleanRecords}/${c2.totalRecords} (${c2.cleanPct}%) | Clean Verses: ${c2.cleanVerses}`);
console.log(`Cell 3 (New Auditor x v396) : ${c3.cleanRecords}/${c3.totalRecords} (${c3.cleanPct}%) | Clean Verses: ${c3.cleanVerses}  [Validator delta: ${c3.cleanRecords - c1.cleanRecords}]`);
console.log(`Cell 4 (New Auditor x v1.15): ${c4.cleanRecords}/${c4.totalRecords} (${c4.cleanPct}%) | Clean Verses: ${c4.cleanVerses}  [Data delta: +${c4.cleanRecords - c3.cleanRecords}, +${c4.cleanVerses - c3.cleanVerses} verses]`);
console.log('\n--- DATA IMPACT UNDER NEW AUDITOR (CELL 3 -> CELL 4) ---');
console.log('Totals:', JSON.stringify(dataDeltaUnderNewAuditor.totals));
console.log('By Bucket (overall):', JSON.stringify({
  CLASS1: dataDeltaUnderNewAuditor.byBucket.CLASS1.overall,
  CLASS2: dataDeltaUnderNewAuditor.byBucket.CLASS2.overall,
  NEIGHBOR_UNMODIFIED: dataDeltaUnderNewAuditor.byBucket.NEIGHBOR_UNMODIFIED.overall
}));
console.log('Neighbor Unblocked Gains:', JSON.stringify(dataDeltaUnderNewAuditor.neighborGains));
console.log(`pa === 0 across ALL axes: ${!paFailed}`);
console.log(`\n--- INDEPENDENT HOLDOUT (${holdoutItems.length} NEW VERSES, 0 OVERLAP WITH ${exclSet.size} EXCLUDED) ---`);
console.log(`Strata: C1=${pickedC1.length}, C2=${pickedC2.length}, Deferred=${pickedDef.length} | Whole-verse clean: ${holdoutBeforeClean} -> ${holdoutAfterClean} / ${holdoutTotalRows}`);
if (paFailed) {
  console.error('REGRESSIONS FOUND:', JSON.stringify(dataDeltaUnderNewAuditor.regressions, null, 2));
  process.exit(1);
}
