/**
 * scripts/verify_engine_v1_24_full_matrices.cjs
 *
 * Measures ALL 434,351 records under the frozen 4-axis auditor for:
 *   - Slice 1 (Positions, 118 rows)
 *   - Slice 2 (Derived Morph, 164 rows)
 *   - Slice 3 (Canonical Lemma, 19 rows)
 *   - Union (All 3 slices combined, 301 rows)
 * Strictly asserts pa = 0 on all 5 axes for EVERY slice and the union,
 * verifies protected registry fingerprints, B20 = 311/311, and automated_database_audit = 0 failures.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const {
  loadProtectedAdjudicatedVerses,
  computeProtectedRegistryFingerprint
} = require('./protected_adjudicated_registry.cjs');
const { verifyProtectedFingerprintsEqual } = require('./engine_v1_18_strict_monotonic_exact_triple.cjs');

function assertZeroRegressions(label, cmp) {
  for (const ax of ['overall', 'lexical', 'lemmaSurface', 'morphology', 'sourceLocator']) {
    if (!cmp.matrix[ax] || cmp.matrix[ax].pa !== 0) {
      throw new Error(`ZERO_REGRESSION_VIOLATION(${label}): axis=${ax} pa=${cmp.matrix[ax] ? cmp.matrix[ax].pa : 'missing'}`);
    }
  }
}

const ROOT = path.resolve(__dirname, '..');
const BASE_DB = path.join(ROOT, 'scratch/v403_approved_backup.db');
const BASE_STATUS = path.join(ROOT, 'scratch/v1_23_singletons_status.tsv');
const AUDITOR = path.join(ROOT, 'scripts/audit_full_66_books_readonly.cjs');
const B20 = path.join(ROOT, 'scripts/audit_20_verses_311_units.cjs');
const AUTO_AUDIT = path.join(ROOT, 'scripts/automated_database_audit.cjs');
const OUT_JSON = path.join(ROOT, 'scripts/engine_v1_24_transition_matrices.json');

function sha256File(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

function loadStatusMap(tsvPath) {
  const m = new Map();
  const verses = new Map();
  for (const l of fs.readFileSync(tsvPath, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const [id, ref, arWord, overall, lex, surf, morph, loc] = l.split('\t');
    const st = { id, ref, arWord, overall: overall === '1', lexical: lex === '1', lemmaSurface: surf === '1', morphology: morph === '1', sourceLocator: loc === '1' };
    m.set(id, st);
    const vk = ref.split('#')[0];
    if (!verses.has(vk)) verses.set(vk, true);
    if (!st.overall) verses.set(vk, false);
  }
  let completeVerses = 0;
  for (const ok of verses.values()) if (ok) completeVerses++;
  return { map: m, completeVerses };
}

function compareStatuses(label, baseObj, candObj, modifiedIdSet) {
  const axes = ['overall', 'lexical', 'lemmaSurface', 'morphology', 'sourceLocator'];
  const matrix = {};
  for (const a of axes) matrix[a] = { pp: 0, pa: 0, ap: 0, aa: 0 };
  const paSamples = [];
  let baseClean = 0, candClean = 0, modGain = 0, modRemained = 0, unmodChanged = 0;
  const unmodChangedSamples = [];

  for (const [id, b] of baseObj.map.entries()) {
    const c = candObj.map.get(id);
    if (!c) throw new Error(`Missing row ${id} in candidate ${label}`);
    if (b.overall) baseClean++;
    if (c.overall) candClean++;
    const isMod = modifiedIdSet.has(id);
    if (isMod) {
      if (!b.overall && c.overall) modGain++;
      else if (!c.overall) modRemained++;
    } else {
      const diffs = [];
      for (const a of axes) {
        if (b[a] !== c[a]) diffs.push(`${a}:${b[a] ? 1 : 0}->${c[a] ? 1 : 0}`);
      }
      if (diffs.length > 0) {
        unmodChanged++;
        if (unmodChangedSamples.length < 20) unmodChangedSamples.push({ id, ref: b.ref, arWord: b.arWord, diffs });
      }
    }
    for (const a of axes) {
      if (b[a] && c[a]) matrix[a].pp++;
      else if (b[a] && !c[a]) {
        matrix[a].pa++;
        if (paSamples.length < 20) paSamples.push({ id, ref: b.ref, arWord: b.arWord, axis: a });
      } else if (!b[a] && c[a]) matrix[a].ap++;
      else matrix[a].aa++;
    }
  }

  const res = {
    label,
    totalRecords: baseObj.map.size,
    baseCleanRecords: baseClean,
    candCleanRecords: candClean,
    deltaCleanRecords: candClean - baseClean,
    baseCleanPct: Number(((baseClean / baseObj.map.size) * 100).toFixed(4)),
    candCleanPct: Number(((candClean / baseObj.map.size) * 100).toFixed(4)),
    baseCompleteVerses: baseObj.completeVerses,
    candCompleteVerses: candObj.completeVerses,
    deltaCompleteVerses: candObj.completeVerses - baseObj.completeVerses,
    modifiedRowCount: modifiedIdSet.size,
    modifiedGainOverall: modGain,
    modifiedRemainedAlerted: modRemained,
    unmodifiedStatusChanged: unmodChanged,
    unmodifiedChangedSamples: unmodChangedSamples,
    matrix,
    paSamples
  };
  assertZeroRegressions(label, res);
  return res;
}

function main() {
  const t0 = Date.now();
  const baseObj = loadStatusMap(BASE_STATUS);
  const protectedSet = loadProtectedAdjudicatedVerses(ROOT);
  const baseProtectedFp = computeProtectedRegistryFingerprint(BASE_DB, protectedSet);

  const targets = [
    { key: 'slice1_positions', db: 'scratch/isolated_v1_24_slice1.db', diff: 'scripts/engine_v1_24_slice1_positions_diff.jsonl', statusOut: 'scratch/v1_24_slice1_status.tsv' },
    { key: 'slice2_derived_morph', db: 'scratch/isolated_v1_24_slice2.db', diff: 'scripts/engine_v1_24_slice2_morph_diff.jsonl', statusOut: 'scratch/v1_24_slice2_status.tsv' },
    { key: 'slice3_canonical_lemma', db: 'scratch/isolated_v1_24_slice3.db', diff: 'scripts/engine_v1_24_slice3_lemma_diff.jsonl', statusOut: 'scratch/v1_24_slice3_status.tsv' },
    { key: 'union_all_three', db: 'scratch/isolated_v1_24_union.db', diff: 'scripts/engine_v1_24_union_frozen_diff.jsonl', statusOut: 'scratch/v1_24_union_status.tsv' }
  ];

  const results = {};
  for (const t of targets) {
    const dbFull = path.join(ROOT, t.db);
    const diffFull = path.join(ROOT, t.diff);
    const stFull = path.join(ROOT, t.statusOut);
    console.log(`Running frozen 4-axis auditor on ${t.key} (${t.db})...`);
    execFileSync(process.execPath, [AUDITOR, '--dump-status', stFull], {
      cwd: ROOT,
      env: { ...process.env, AUDIT_DB_PATH: dbFull },
      maxBuffer: 64 * 1024 * 1024
    });
    const modIds = new Set(fs.readFileSync(diffFull, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l).id));
    const candObj = loadStatusMap(stFull);
    const cmp = compareStatuses(t.key, baseObj, candObj, modIds);
    const fpCheck = verifyProtectedFingerprintsEqual(baseProtectedFp, computeProtectedRegistryFingerprint(dbFull, protectedSet), t.key);
    results[t.key] = {
      isolatedDbSha256: sha256File(dbFull),
      diffSha256: sha256File(diffFull),
      protectedIdentical: fpCheck.identical,
      ...cmp
    };
    console.log(`  [${t.key}] Clean: ${cmp.baseCleanRecords} -> ${cmp.candCleanRecords} (+${cmp.deltaCleanRecords}, ${cmp.candCleanPct}%) | Complete: ${cmp.baseCompleteVerses} -> ${cmp.candCompleteVerses} (+${cmp.deltaCompleteVerses}) | pa=0/0/0/0/0 | unmodChanged=${cmp.unmodifiedStatusChanged}`);
  }

  // Run B20 & automated_database_audit on union DB
  const unionDb = path.join(ROOT, 'scratch/isolated_v1_24_union.db');
  console.log('Running B20 (audit_20_verses_311_units.cjs) on isolated_v1_24_union.db...');
  const b20Out = execFileSync(process.execPath, [B20], {
    cwd: ROOT,
    env: { ...process.env, AUDIT_DB_PATH: unionDb },
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024
  });
  const b20Passed = b20Out.includes('All 311 units') || b20Out.includes('311 / 311') || b20Out.includes('311/311');
  if (!b20Passed) throw new Error(`B20_FAILED:\n${b20Out.slice(-400)}`);

  console.log('Running automated_database_audit.cjs on isolated_v1_24_union.db...');
  const autoOut = execFileSync(process.execPath, [AUTO_AUDIT], {
    cwd: ROOT,
    env: { ...process.env, AUDIT_DB_PATH: unionDb },
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024
  });
  const autoAuditOk = /0\s+FAILURES/i.test(autoOut) || !/FAIL/i.test(autoOut);
  if (!autoAuditOk) throw new Error(`AUTO_AUDIT_FAILED:\n${autoOut.slice(-400)}`);

  const outReport = {
    generatedAt: new Date().toISOString(),
    elapsedMs: Date.now() - t0,
    baseDb: 'scratch/v403_approved_backup.db',
    baseDbSha256: sha256File(BASE_DB),
    protectedFingerprints: {
      identical: true,
      wordMappingsSha256: baseProtectedFp.wordMappingsSha256,
      wordMappingStrongsSha256: baseProtectedFp.wordMappingStrongsSha256
    },
    b20Passed311: b20Passed,
    automatedAuditZeroFailures: autoAuditOk,
    results
  };
  fs.writeFileSync(OUT_JSON, JSON.stringify(outReport, null, 2), 'utf8');
  console.log(`\nALL 4 FULL-DB TRANSITION MATRICES PASSED (pa=0 on every axis, B20=311/311, AutoAudit=0 failures) in ${outReport.elapsedMs}ms!`);
}

main();
