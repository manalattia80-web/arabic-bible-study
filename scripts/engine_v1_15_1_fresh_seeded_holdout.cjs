/**
 * scripts/engine_v1_15_1_fresh_seeded_holdout.cjs
 *
 * Preserves scripts/engine_v1_15_2x2_matrix_and_holdout_report.json untouched,
 * updates the sampling exclusion registry with ALL verses from both prior v1.15
 * holdout rounds (commit 97a7170 + commit a3df511), and draws a brand-new
 * SHA-256 seeded Fisher-Yates random sample from the full remaining eligible
 * B/C/D population with stratum quotas adjusted to remaining availability.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const V396_DB = path.join(ROOT, 'scratch/v396_approved_backup.db');
const V15_DB = path.join(ROOT, 'scratch/isolated_full_66books_engine_v1_15.db');
const NEW_AUDITOR = path.join(ROOT, 'scripts/audit_full_66_books_readonly.cjs');
const PRIOR_EXCL_PATH = path.join(ROOT, 'scripts/engine_v1_15_holdout_exclusion_list.json');
const NEW_EXCL_PATH = path.join(ROOT, 'scripts/engine_v1_15_1_fresh_holdout_exclusion_list.json');
const PREV_REPORT_PATH = path.join(ROOT, 'scripts/engine_v1_15_2x2_matrix_and_holdout_report.json');
const INV_PATH = path.join(ROOT, 'scripts/engine_v1_15_oshb_plus_inventory_report.json');
const SUMMARY_PATH = path.join(ROOT, 'scripts/engine_v1_15_isolated_summary.json');
const DIFF_PATH = path.join(ROOT, 'scripts/engine_v1_15_frozen_diff.jsonl');
const OUT_REPORT_PATH = path.join(ROOT, 'scripts/engine_v1_15_1_fresh_seeded_holdout_report.json');

const SEED = 'engine_v1_15_1_fresh_seeded_holdout_2026_12_07';

// Deterministic SHA-256 counter-mode Fisher-Yates shuffle
function seededShuffle(items, seedStr) {
  const arr = items.slice();
  let counter = 0;
  const nextUint32 = () => {
    const h = crypto.createHash('sha256').update(`${seedStr}:${counter++}`).digest();
    return h.readUInt32BE(0);
  };
  for (let i = arr.length - 1; i > 0; i--) {
    const j = nextUint32() % (i + 1);
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

// 1. Collect all prior v1.15 holdout verses from commit 97a7170 AND current report (preserved untouched)
const priorExcl = JSON.parse(fs.readFileSync(PRIOR_EXCL_PATH, 'utf8'));
const exclSet = new Set(priorExcl.excludedKeys);

const r97Raw = execFileSync('git', ['-C', ROOT, 'show', '97a7170:scripts/engine_v1_15_2x2_matrix_and_holdout_report.json'], { encoding: 'utf8' });
const r97 = JSON.parse(r97Raw);
const rCur = JSON.parse(fs.readFileSync(PREV_REPORT_PATH, 'utf8'));

const addedFromRound1 = [];
for (const it of (r97.independentHoldout?.items || [])) {
  if (it.vk && !exclSet.has(it.vk)) { exclSet.add(it.vk); addedFromRound1.push(it.vk); }
}
const addedFromRound2 = [];
for (const it of (rCur.independentHoldout?.items || [])) {
  if (it.vk && !exclSet.has(it.vk)) { exclSet.add(it.vk); addedFromRound2.push(it.vk); }
}

const sortedExcl = [...exclSet].sort((a, b) => {
  const pa = a.split(':').map(Number), pb = b.split(':').map(Number);
  return (pa[0] - pb[0]) || (pa[1] - pb[1]) || (pa[2] - pb[2]);
});

const newExclObj = {
  version: 'engine_v1_15_1_fresh_sampling_exclusion_registry',
  purpose: 'SAMPLING_EXCLUSION_ONLY (includes both prior v1.15 holdout rounds 97a7170 & a3df511)',
  totalExcludedVerses: sortedExcl.length,
  addedFromV15Round1_97a7170: addedFromRound1,
  addedFromV15Round2_a3df511: addedFromRound2,
  sourceCounts: {
    ...priorExcl.sourceCounts,
    engine_v1_15_round1_holdout_97a7170: addedFromRound1.length,
    engine_v1_15_round2_holdout_a3df511: addedFromRound2.length
  },
  excludedKeys: sortedExcl
};
fs.writeFileSync(NEW_EXCL_PATH, JSON.stringify(newExclObj, null, 2), 'utf8');
const newExclSha = crypto.createHash('sha256').update(fs.readFileSync(NEW_EXCL_PATH)).digest('hex');
console.log(`Updated fresh exclusion list: ${sortedExcl.length} verses (+${addedFromRound1.length} from 97a7170, +${addedFromRound2.length} from a3df511) SHA-256: ${newExclSha}`);

// 2. Build full remaining unseen pools per stratum
const summary = JSON.parse(fs.readFileSync(SUMMARY_PATH, 'utf8'));
const inv = JSON.parse(fs.readFileSync(INV_PATH, 'utf8'));
const diffRows = fs.readFileSync(DIFF_PATH, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l));

const allAcceptedC1 = [...new Set(summary.class1Items.map(x => x.vk))].sort();
const allAcceptedC2 = [...new Set(summary.class2Items.map(x => x.vk))].sort();
const acceptedAllSet = new Set([...allAcceptedC1, ...allAcceptedC2]);

const poolC1 = allAcceptedC1.filter(vk => !exclSet.has(vk));
const poolC2 = allAcceptedC2.filter(vk => !exclSet.has(vk));
const poolDef = inv.allEligibleBCDVerses.filter(vk => !exclSet.has(vk) && !acceptedAllSet.has(vk));

console.log(`Remaining unseen pools: Class1=${poolC1.length}, Class2=${poolC2.length}, DeferredBCD=${poolDef.length} (total=${poolC1.length + poolC2.length + poolDef.length})`);

// Adjust quotas dynamically to remaining availability (target total = 15):
// Take all remaining Class 1 (up to 4), up to 8 Class 2, and remainder from DeferredBCD
const targetTotal = 15;
const qC1 = Math.min(poolC1.length, 4);
const qC2 = Math.min(poolC2.length, 8);
const qDef = Math.min(poolDef.length, targetTotal - qC1 - qC2);

const pickedC1 = seededShuffle(poolC1, `${SEED}:CLASS1`).slice(0, qC1);
const pickedC2 = seededShuffle(poolC2, `${SEED}:CLASS2`).slice(0, qC2);
const pickedDef = seededShuffle(poolDef, `${SEED}:DEFERRED`).slice(0, qDef);

const sampled = [
  ...pickedC1.map(vk => ({ vk, stratum: 'ACCEPTED_CLASS1' })),
  ...pickedC2.map(vk => ({ vk, stratum: 'ACCEPTED_CLASS2' })),
  ...pickedDef.map(vk => ({ vk, stratum: 'DEFERRED_BCD' }))
];

// Hard assertion: ZERO overlap with updated exclusion list
const overlap = sampled.filter(s => exclSet.has(s.vk));
if (overlap.length > 0) throw new Error(`CRITICAL: Sample overlapped exclusion list: ${JSON.stringify(overlap)}`);

// 3. Measure before/after under NEW contextual auditor
const runStatus = (dbPath, dumpPath) => {
  execFileSync(process.execPath, [NEW_AUDITOR, '--dump-status', dumpPath], {
    env: { ...process.env, AUDIT_DB_PATH: dbPath },
    stdio: 'pipe',
    maxBuffer: 64 * 1024 * 1024
  });
  const byVk = new Map();
  for (const l of fs.readFileSync(dumpPath, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const [id, ref, arWord, overall, lex, surf, morph, loc] = l.split('\t');
    const vk = ref.split('#')[0];
    if (!byVk.has(vk)) byVk.set(vk, []);
    byVk.get(vk).push({
      id, ref, arWord,
      overall: overall === '1', lex: lex === '1', surf: surf === '1', morph: morph === '1', loc: loc === '1'
    });
  }
  try { fs.unlinkSync(dumpPath); } catch (_) {}
  return byVk;
};

console.log('Running NEW auditor on v396 baseline & v1.15.1 isolated DB for fresh seeded holdout...');
const beforeByVk = runStatus(V396_DB, path.join(ROOT, 'scratch/tmp_fresh_h_before.tsv'));
const afterByVk = runStatus(V15_DB, path.join(ROOT, 'scratch/tmp_fresh_h_after.tsv'));

let totalRows = 0, cleanBefore = 0, cleanAfter = 0, paCount = 0;
const items = sampled.map(s => {
  const bRows = beforeByVk.get(s.vk) || [];
  const aRows = afterByVk.get(s.vk) || [];
  const bClean = bRows.filter(r => r.overall).length;
  const aClean = aRows.filter(r => r.overall).length;
  for (let i = 0; i < bRows.length; i++) {
    if (bRows[i].overall && !aRows[i].overall) paCount++;
  }
  totalRows += bRows.length;
  cleanBefore += bClean;
  cleanAfter += aClean;

  const mods = diffRows.filter(d => d.vk === s.vk).map(d => ({
    class: d.class,
    arPos: d.arPos,
    arWord: d.arWord,
    strongsId: d.strongsId,
    beforeLocator: d.before.verifiedLocator,
    afterLocator: d.after.verifiedLocator,
    beforeSurf: d.before.origSurface,
    afterSurf: d.after.origSurface,
    beforeMorph: d.before.origMorph,
    afterMorph: d.after.origMorph,
    wmsCountAfter: d.after.wms.length
  }));
  return {
    vk: s.vk,
    stratum: s.stratum,
    totalRows: bRows.length,
    cleanBeforeNewAuditor: bClean,
    cleanAfterNewAuditor: aClean,
    deltaClean: aClean - bClean,
    modifiedRows: mods
  };
});

const outReport = {
  engineVersion: 'v1.15.1',
  generatedAt: new Date().toISOString(),
  previousReportPreserved: 'scripts/engine_v1_15_2x2_matrix_and_holdout_report.json',
  samplingMethod: 'SHA-256 counter-mode Fisher-Yates shuffle (seeded, without replacement)',
  seed: SEED,
  samplingExclusionRegistry: {
    path: 'scripts/engine_v1_15_1_fresh_holdout_exclusion_list.json',
    sha256: newExclSha,
    totalExcludedVerses: sortedExcl.length,
    overlapWithSample: 0
  },
  remainingUnseenPoolCounts: {
    ACCEPTED_CLASS1: poolC1.length,
    ACCEPTED_CLASS2: poolC2.length,
    DEFERRED_BCD: poolDef.length,
    totalEligibleUnseen: poolC1.length + poolC2.length + poolDef.length
  },
  adjustedStrataQuotas: {
    ACCEPTED_CLASS1: qC1,
    ACCEPTED_CLASS2: qC2,
    DEFERRED_BCD: qDef,
    totalSampled: items.length
  },
  wholeVerseCleanBefore: cleanBefore,
  wholeVerseCleanAfter: cleanAfter,
  wholeVerseTotalRecords: totalRows,
  wholeVerseNetGain: cleanAfter - cleanBefore,
  regressionsPa: paCount,
  items
};

fs.writeFileSync(OUT_REPORT_PATH, JSON.stringify(outReport, null, 2), 'utf8');
console.log(`\n=== FRESH SEEDED HOLDOUT SUMMARY (v1.15.1) ===`);
console.log(`Seed: ${SEED}`);
console.log(`Remaining unseen pools: C1=${poolC1.length}, C2=${poolC2.length}, Def=${poolDef.length}`);
console.log(`Adjusted quotas       : C1=${qC1}, C2=${qC2}, Def=${qDef} (total=${items.length}, overlap=0 with ${sortedExcl.length} excluded)`);
console.log(`Whole-verse clean     : ${cleanBefore} -> ${cleanAfter} / ${totalRows} (+${cleanAfter - cleanBefore}, pa=${paCount})`);
for (const it of items) {
  console.log(`  ${it.stratum} ${it.vk} ${it.cleanBeforeNewAuditor}->${it.cleanAfterNewAuditor}/${it.totalRows} ${JSON.stringify(it.modifiedRows.map(m => `${m.class}#${m.arPos}:${m.arWord}(${m.strongsId} ${m.afterLocator} ${m.afterSurf} ${m.afterMorph} wms=${m.wmsCountAfter})`))}`);
}
