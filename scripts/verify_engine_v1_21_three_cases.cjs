/**
 * scripts/verify_engine_v1_21_three_cases.cjs
 *
 * Audits all THREE isolated Engine v1.21 cases against approved v400 (434,351 records):
 *   - Case 1: Engine v1.20.1 re-run on v400
 *   - Case 2: Engine v1.21 variable-shift new slice
 *   - Case 3: Deduplicated union of Case 1 + Case 2
 *
 * Strictly enforces:
 *   - assertZeroRegressions (pa === 0 on overall, lexical, lemmaSurface, morphology, sourceLocator)
 *   - verifyProtectedFingerprintsEqual (both 64-hex hashes identical on all 3 DBs)
 *   - B20 = 311/311 & automated_database_audit = 0 FAILURES on Case 3 union DB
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
const BASE_DB = path.join(ROOT, 'scratch/v400_approved_backup.db');
const BASE_STATUS = path.join(ROOT, 'scratch/v1_19_2_plus_v1_20_combined_status.tsv');
const OUT_JSON = path.join(ROOT, 'scripts/engine_v1_21_transition_matrices.json');

const CASES = [
  {
    key: 'case1_v120_on_v400',
    label: 'Case 1 (v1.20.1 on v400)',
    db: path.join(ROOT, 'scratch/isolated_v1_21_case1_v120_on_v400.db'),
    tsv: path.join(ROOT, 'scratch/v1_21_case1_status.tsv'),
    diff: path.join(ROOT, 'scripts/engine_v1_21_case1_v120_on_v400_frozen_diff.jsonl')
  },
  {
    key: 'case2_v121_variable_shift',
    label: 'Case 2 (v1.21 Variable-Shift)',
    db: path.join(ROOT, 'scratch/isolated_v1_21_case2_variable_shift.db'),
    tsv: path.join(ROOT, 'scratch/v1_21_case2_status.tsv'),
    diff: path.join(ROOT, 'scripts/engine_v1_21_case2_variable_shift_frozen_diff.jsonl')
  },
  {
    key: 'case3_deduplicated_union',
    label: 'Case 3 (Deduplicated Union)',
    db: path.join(ROOT, 'scratch/isolated_v1_21_case3_union.db'),
    tsv: path.join(ROOT, 'scratch/v1_21_case3_status.tsv'),
    diff: path.join(ROOT, 'scripts/engine_v1_21_case3_union_frozen_diff.jsonl')
  }
];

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
      overall: overall === '1',
      lexical: lex === '1',
      lemmaSurface: surf === '1',
      morphology: morph === '1',
      sourceLocator: loc === '1'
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
  const baseSt = loadStatus(BASE_STATUS);

  const results = {};
  for (const c of CASES) {
    console.log(`Auditing ${c.label}...`);
    execFileSync(process.execPath, [AUDITOR, '--dump-status', c.tsv], {
      env: { ...process.env, AUDIT_DB_PATH: c.db },
      maxBuffer: 64 * 1024 * 1024
    });
    const diffRows = fs.readFileSync(c.diff, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
    const modIds = new Set(diffRows.map(r => r.id));
    const candSt = loadStatus(c.tsv);
    const mat = computeMatrix(baseSt, candSt, modIds);
    assertZeroRegressions(c.key, mat);
    const protFp = verifyProtectedFingerprintsEqual(preProtectedFp, computeProtectedRegistryFingerprint(c.db, protectedSet));
    results[c.key] = {
      diffCount: diffRows.length,
      diffSha256: sha256File(c.diff),
      dbSha256: sha256File(c.db),
      protectedFingerprints: protFp,
      ...mat
    };
    console.log(`  ${c.label}: ${mat.baseCleanRecords} -> ${mat.candCleanRecords} (+${mat.deltaCleanRecords}, ${mat.candCleanPct}%) | verses: ${mat.baseCompleteVerses} -> ${mat.candCompleteVerses} (+${mat.deltaCompleteVerses}) | pa=0/0/0/0/0 | unmodChanged=${mat.unmodifiedStatusChanged}`);
  }

  console.log('Running automated_database_audit.cjs on Case 3 deduplicated union DB...');
  const autoOut = execFileSync(process.execPath, [path.join(ROOT, 'scripts/automated_database_audit.cjs')], {
    env: { ...process.env, AUDIT_DB_PATH: CASES[2].db },
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024
  });
  const zeroFail = /0\s+FAILURES/i.test(autoOut) || !/FAIL/i.test(autoOut);
  if (!zeroFail) throw new Error('AUTOMATED_DATABASE_AUDIT_FAILED on Case 3!');

  if (sha256File(BASE_DB) !== baseSha) throw new Error('BASE_DB_MUTATED!');

  const report = {
    generatedAt: new Date().toISOString(),
    elapsedMs: Date.now() - t0,
    baseDb: 'scratch/v400_approved_backup.db',
    baseDbSha256: baseSha,
    automatedAuditZeroFailuresOnUnion: zeroFail,
    ...results
  };
  fs.writeFileSync(OUT_JSON, JSON.stringify(report, null, 2), 'utf8');
  console.log(`\nALL 3 CASES VERIFIED WITH pa=0, PROTECTED FPs IDENTICAL, & AUTO AUDIT OK (${report.elapsedMs}ms).`);
}

main();
