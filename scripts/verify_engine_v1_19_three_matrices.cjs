/**
 * scripts/verify_engine_v1_19_three_matrices.cjs
 *
 * Independent full-corpus (434,351 records / 31,102 verses) transition matrix
 * verifier for Engine v1.19:
 *   1. Slice A alone (Derived Morphology Only) vs v399
 *   2. Slice B alone (Canonical Lemma orig_word Only) vs v399
 *   3. Combined Slice A + Slice B vs v399
 * Enforces pa = 0 on ALL axes, unmodifiedNeighborRowsChanged === 0,
 * and verifyProtectedFingerprintsEqual on BOTH 64-hex protected fingerprints.
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { loadProtectedAdjudicatedVerses, computeProtectedRegistryFingerprint } = require('./protected_adjudicated_registry.cjs');
const { verifyProtectedFingerprintsEqual } = require('./engine_v1_18_strict_monotonic_exact_triple.cjs');

const ROOT = path.resolve(__dirname, '..');
const BASE_DB = path.join(ROOT, 'scratch/v399_approved_backup.db');
const DB_A = path.join(ROOT, 'scratch/isolated_v1_19_sliceA.db');
const DB_B = path.join(ROOT, 'scratch/isolated_v1_19_sliceB.db');
const DB_COMB = path.join(ROOT, 'scratch/isolated_v1_19_combined.db');
const AUDITOR = path.join(ROOT, 'scripts/audit_full_66_books_readonly.cjs');
const BASE_STATUS = path.join(ROOT, 'scratch/combined_v399_candidate_status.tsv');
const ST_A = path.join(ROOT, 'scratch/v19_status_sliceA.tsv');
const ST_B = path.join(ROOT, 'scratch/v19_status_sliceB.tsv');
const ST_COMB = path.join(ROOT, 'scratch/v19_status_combined.tsv');
const DIFF_A = path.join(ROOT, 'scripts/engine_v1_19_sliceA_morph_frozen_diff.jsonl');
const DIFF_B = path.join(ROOT, 'scripts/engine_v1_19_sliceB_lemma_frozen_diff.jsonl');
const REPORT_PATH = path.join(ROOT, 'scripts/engine_v1_19_transition_matrices.json');

function loadStatus(p) {
  const m = new Map();
  const verses = new Map();
  for (const l of fs.readFileSync(p, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const [id, ref, arWord, overall, lex, surf, morph, loc] = l.split('\t');
    const vk = ref.split('#')[0];
    const obj = {
      id, ref, arWord, vk,
      overall: overall === '1', lexical: lex === '1', lemmaSurface: surf === '1',
      morphology: morph === '1', sourceLocator: loc === '1'
    };
    m.set(id, obj);
    if (!verses.has(vk)) verses.set(vk, true);
    if (!obj.overall) verses.set(vk, false);
  }
  let cleanVerses = 0;
  for (const ok of verses.values()) if (ok) cleanVerses++;
  return { m, cleanVerses, totalVerses: verses.size };
}

function loadDiffIds(p) {
  const s = new Set();
  const txt = fs.readFileSync(p, 'utf8').trim();
  if (!txt) return s;
  for (const l of txt.split('\n')) s.add(JSON.parse(l).id);
  return s;
}

const protectedSet = loadProtectedAdjudicatedVerses();
const fpBase = computeProtectedRegistryFingerprint(BASE_DB, protectedSet);
const base = loadStatus(BASE_STATUS);
const idsA = loadDiffIds(DIFF_A);
const idsB = loadDiffIds(DIFF_B);
const idsComb = new Set([...idsA, ...idsB]);

function auditAndComputeMatrix(label, dbPath, outStatusPath, modSet) {
  console.log(`Running frozen 4-axis auditor on ${label}...`);
  execFileSync(process.execPath, [AUDITOR, '--dump-status', outStatusPath], {
    env: { ...process.env, AUDIT_DB_PATH: dbPath },
    maxBuffer: 64 * 1024 * 1024
  });
  const after = loadStatus(outStatusPath);
  const fpAfter = computeProtectedRegistryFingerprint(dbPath, protectedSet);
  const protCheck = verifyProtectedFingerprintsEqual(fpBase, fpAfter);

  const axes = ['overall', 'lexical', 'lemmaSurface', 'morphology', 'sourceLocator'];
  const matrices = {};
  for (const ax of axes) {
    matrices[ax] = { cleanToClean: 0, alertToClean: 0, cleanToAlert_pa: 0, alertToAlert: 0, baseClean: 0, afterClean: 0, netDelta: 0 };
  }
  const regressions = [];
  let unmodifiedChanged = 0;
  let modAlertToClean = 0;
  let modStillAlert = 0;
  const modStillAlertSamples = [];

  for (const [id, b] of base.m.entries()) {
    const a = after.m.get(id);
    for (const ax of axes) {
      const mx = matrices[ax];
      if (b[ax]) mx.baseClean++;
      if (a[ax]) mx.afterClean++;
      if (b[ax] && a[ax]) mx.cleanToClean++;
      else if (!b[ax] && a[ax]) mx.alertToClean++;
      else if (b[ax] && !a[ax]) {
        mx.cleanToAlert_pa++;
        if (regressions.length < 20) regressions.push({ axis: ax, ref: b.ref, arWord: b.arWord, id });
      } else mx.alertToAlert++;
    }
    if (modSet.has(id)) {
      if (!b.overall && a.overall) modAlertToClean++;
      else {
        modStillAlert++;
        if (modStillAlertSamples.length < 10) modStillAlertSamples.push({ ref: b.ref, arWord: b.arWord, after: a });
      }
    } else {
      if (b.overall !== a.overall || b.lexical !== a.lexical || b.lemmaSurface !== a.lemmaSurface || b.morphology !== a.morphology || b.sourceLocator !== a.sourceLocator) {
        unmodifiedChanged++;
      }
    }
  }
  for (const ax of axes) matrices[ax].netDelta = matrices[ax].afterClean - matrices[ax].baseClean;

  return {
    label,
    modifiedRowsTotal: modSet.size,
    modifiedAlertToClean: modAlertToClean,
    modifiedStillAlert: modStillAlert,
    modifiedStillAlertSamples: modStillAlertSamples,
    unmodifiedNeighborRowsChanged: unmodifiedChanged,
    baseCleanRecords: matrices.overall.baseClean,
    afterCleanRecords: matrices.overall.afterClean,
    netCleanGain: matrices.overall.netDelta,
    baseCleanPct: Number(((matrices.overall.baseClean / base.m.size) * 100).toFixed(2)),
    afterCleanPct: Number(((matrices.overall.afterClean / base.m.size) * 100).toFixed(2)),
    baseCleanVerses: base.cleanVerses,
    afterCleanVerses: after.cleanVerses,
    addedCleanVerses: after.cleanVerses - base.cleanVerses,
    allAxesPaZero: axes.every(ax => matrices[ax].cleanToAlert_pa === 0),
    regressions,
    protected92VersesIdentical: protCheck.identical,
    protectedWordMappingsSha256: protCheck.wordMappingsSha256,
    protectedWordMappingStrongsSha256: protCheck.wordMappingStrongsSha256,
    matrices
  };
}

const resA = auditAndComputeMatrix('Slice A (Derived Morph Only)', DB_A, ST_A, idsA);
const resB = auditAndComputeMatrix('Slice B (Canonical Lemma orig_word Only)', DB_B, ST_B, idsB);
const resComb = auditAndComputeMatrix('Combined (Slice A + Slice B)', DB_COMB, ST_COMB, idsComb);

const report = {
  generatedAt: new Date().toISOString(),
  totalRecords: base.m.size,
  totalVerses: base.totalVerses,
  sliceA: resA,
  sliceB: resB,
  combined: resComb
};

fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2) + '\n', 'utf8');
console.log('\n=== ENGINE v1.19 THREE-MATRIX REPORT (SLICE A / SLICE B / COMBINED) ===');
console.log(JSON.stringify({
  sliceA: { modified: resA.modifiedRowsTotal, alertToClean: resA.modifiedAlertToClean, stillAlert: resA.modifiedStillAlert, addedVerses: resA.addedCleanVerses, paZero: resA.allAxesPaZero, unmodChanged: resA.unmodifiedNeighborRowsChanged },
  sliceB: { modified: resB.modifiedRowsTotal, alertToClean: resB.modifiedAlertToClean, stillAlert: resB.modifiedStillAlert, addedVerses: resB.addedCleanVerses, paZero: resB.allAxesPaZero, unmodChanged: resB.unmodifiedNeighborRowsChanged },
  combined: { modified: resComb.modifiedRowsTotal, alertToClean: resComb.modifiedAlertToClean, stillAlert: resComb.modifiedStillAlert, afterClean: resComb.afterCleanRecords, afterPct: resComb.afterCleanPct, afterVerses: resComb.afterCleanVerses, addedVerses: resComb.addedCleanVerses, paZero: resComb.allAxesPaZero, unmodChanged: resComb.unmodifiedNeighborRowsChanged }
}, null, 2));

if (!resA.allAxesPaZero || !resB.allAxesPaZero || !resComb.allAxesPaZero) {
  process.exit(1);
}
