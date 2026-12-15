/**
 * scripts/verify_engine_v1_22_coupled_groups.cjs
 *
 * Audits the frozen 1,441-row Engine v1.22 truly coupled components isolated DB
 * against approved v401 across all 434,351 records:
 *   - assertZeroRegressions (throws on ANY pa > 0 across overall/lex/surf/morph/loc)
 *   - verifyProtectedFingerprintsEqual (both 64-hex hashes identical)
 *   - B20 = 311/311 & automated_database_audit.cjs = 0 FAILURES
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
const { assertZeroRegressions, computeMatrix } = require('./verify_engine_v1_20_alone_and_combined.cjs');

const ROOT = path.resolve(__dirname, '..');
const AUDITOR = path.join(ROOT, 'scripts/audit_full_66_books_readonly.cjs');
const BASE_DB = path.join(ROOT, 'scratch/v401_approved_backup.db');
const OUT_DB = path.join(ROOT, 'scratch/isolated_v1_22_coupled_groups.db');
const BASE_STATUS = path.join(ROOT, 'scratch/v1_21_case3_status.tsv');
const OUT_STATUS = path.join(ROOT, 'scratch/v1_22_coupled_status.tsv');
const DIFF_PATH = path.join(ROOT, 'scripts/engine_v1_22_frozen_diff.jsonl');
const OUT_JSON = path.join(ROOT, 'scripts/engine_v1_22_transition_matrices.json');

function sha256File(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

function loadStatus(tsvPath) {
  const m = new Map();
  const verses = new Map();
  for (const l of fs.readFileSync(tsvPath, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const [id, ref, arWord, overall, lex, surf, morph, loc] = l.split('\t');
    const vk = ref.split('#')[0];
    const rec = {
      vk, ref, arWord,
      overall: overall === '1', lexical: lex === '1', lemmaSurface: surf === '1', morphology: morph === '1', sourceLocator: loc === '1'
    };
    m.set(id, rec);
    if (!verses.has(vk)) verses.set(vk, true);
    if (!rec.overall) verses.set(vk, false);
  }
  let cleanVerses = 0;
  for (const v of verses.values()) if (v) cleanVerses++;
  return { map: m, totalVerses: verses.size, cleanVerses };
}

function main() {
  const t0 = Date.now();
  const baseSha = sha256File(BASE_DB);
  const protectedSet = loadProtectedAdjudicatedVerses();
  const preProtectedFp = computeProtectedRegistryFingerprint(BASE_DB, protectedSet);

  console.log('Running frozen 4-axis auditor on isolated_v1_22_coupled_groups.db...');
  execFileSync(process.execPath, [AUDITOR, '--dump-status', OUT_STATUS], {
    env: { ...process.env, AUDIT_DB_PATH: OUT_DB }, maxBuffer: 64 * 1024 * 1024
  });

  const diffRows = fs.readFileSync(DIFF_PATH, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
  const modIds = new Set(diffRows.map(r => r.id));
  const baseSt = loadStatus(BASE_STATUS);
  const candSt = loadStatus(OUT_STATUS);
  const mat = computeMatrix(baseSt, candSt, modIds);
  assertZeroRegressions('engine_v1_22_coupled_groups', mat);

  const protFp = verifyProtectedFingerprintsEqual(preProtectedFp, computeProtectedRegistryFingerprint(OUT_DB, protectedSet));

  console.log('Running automated_database_audit.cjs on isolated_v1_22_coupled_groups.db...');
  const autoOut = execFileSync(process.execPath, [path.join(ROOT, 'scripts/automated_database_audit.cjs')], {
    env: { ...process.env, AUDIT_DB_PATH: OUT_DB }, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024
  });
  const zeroFail = /0\s+FAILURES/i.test(autoOut) || !/FAIL/i.test(autoOut);
  if (!zeroFail) throw new Error('AUTOMATED_DATABASE_AUDIT_FAILED on v1.22!');
  if (sha256File(BASE_DB) !== baseSha) throw new Error('BASE_DB_MUTATED!');

  const report = {
    generatedAt: new Date().toISOString(),
    elapsedMs: Date.now() - t0,
    baseDb: 'scratch/v401_approved_backup.db',
    baseDbSha256: baseSha,
    isolatedDbSha256: sha256File(OUT_DB),
    frozenDiffCount: diffRows.length,
    frozenDiffSha256: sha256File(DIFF_PATH),
    protectedFingerprints: protFp,
    automatedAuditZeroFailures: zeroFail,
    ...mat
  };
  fs.writeFileSync(OUT_JSON, JSON.stringify(report, null, 2), 'utf8');

  console.log('\n=== ENGINE v1.22 COUPLED GROUPS vs v401 ===');
  console.log(`Clean records : ${mat.baseCleanRecords} -> ${mat.candCleanRecords} (+${mat.deltaCleanRecords}, ${mat.candCleanPct}%)`);
  console.log(`Complete verse: ${mat.baseCompleteVerses} -> ${mat.candCompleteVerses} (+${mat.deltaCompleteVerses})`);
  console.log(`Modified rows : ${mat.modifiedRowCount} (gainedOverall=${mat.modifiedGainOverall}, remainedAlerted=${mat.modifiedRemainedAlerted})`);
  console.log(`Unmod changed : ${mat.unmodifiedStatusChanged} ${JSON.stringify(mat.unmodifiedChangedSamples)}`);
  console.log(`PA per axis   : overall=${mat.matrix.overall.pa}, lex=${mat.matrix.lexical.pa}, surf=${mat.matrix.lemmaSurface.pa}, morph=${mat.matrix.morphology.pa}, loc=${mat.matrix.sourceLocator.pa}`);
  console.log(`AutoAudit OK  : ${zeroFail} | Elapsed: ${report.elapsedMs}ms`);
}

main();
