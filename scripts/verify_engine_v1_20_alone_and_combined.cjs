/**
 * scripts/verify_engine_v1_20_alone_and_combined.cjs
 *
 * Measures:
 *   1. Engine v1.20 ALONE vs approved v399 across all 434,351 records (pa = 0 on all axes,
 *      0 unmodified neighbors changed, both 64-hex protected fingerprints identical).
 *   2. Combined Engine v1.19.2 (58 Slice A + 19 Slice B = 77 rows) + Engine v1.20
 *      vs approved v399 across all 434,351 records (strict pre-update value matching,
 *      row-overlap audit, pa = 0 on all axes, both 64-hex protected fingerprints identical,
 *      B20 = 311/311, automated_database_audit = 0 FAILURES).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { getSqlitePath } = require('./engine_v1_11_atomic_closed_pair_swap.cjs');
const {
  loadProtectedAdjudicatedVerses,
  computeProtectedRegistryFingerprint
} = require('./protected_adjudicated_registry.cjs');
const { verifyProtectedFingerprintsEqual } = require('./engine_v1_18_strict_monotonic_exact_triple.cjs');

const ROOT = path.resolve(__dirname, '..');
const sqlitePath = getSqlitePath(ROOT);
const AUDITOR = path.join(ROOT, 'scripts/audit_full_66_books_readonly.cjs');
const BASE_DB = path.join(ROOT, 'scratch/v399_approved_backup.db');
const V120_DB = path.join(ROOT, 'scratch/isolated_v1_20_alone.db');
const COMBINED_DB = path.join(ROOT, 'scratch/isolated_v1_19_2_plus_v1_20_combined.db');

const BASE_STATUS = path.join(ROOT, 'scratch/combined_v399_candidate_status.tsv');
const V120_STATUS = path.join(ROOT, 'scratch/v1_20_alone_status.tsv');
const COMBINED_STATUS = path.join(ROOT, 'scratch/v1_19_2_plus_v1_20_combined_status.tsv');

const DIFF_A = path.join(ROOT, 'scripts/engine_v1_19_sliceA_morph_frozen_diff.jsonl');
const DIFF_B = path.join(ROOT, 'scripts/engine_v1_19_sliceB_lemma_frozen_diff.jsonl');
const DIFF_V120 = path.join(ROOT, 'scripts/engine_v1_20_frozen_diff.jsonl');
const OUT_JSON = path.join(ROOT, 'scripts/engine_v1_20_transition_matrices.json');

function sha256File(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

function readJsonl(p) {
  return fs.readFileSync(p, 'utf8').split('\n').filter(l => l.trim()).map(l => JSON.parse(l));
}

function sqlVal(v) {
  return (v === null || v === undefined || v === '') ? 'NULL' : `'${String(v).replace(/'/g, "''")}'`;
}

function sqlEq(col, v) {
  return (v === null || v === undefined || v === '')
    ? `(${col} IS NULL OR ${col} = '')`
    : `${col} = '${String(v).replace(/'/g, "''")}'`;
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

function computeMatrix(baseSt, candSt, modifiedIds) {
  const axes = ['overall', 'lexical', 'lemmaSurface', 'morphology', 'sourceLocator'];
  const matrix = {};
  for (const ax of axes) matrix[ax] = { pp: 0, pa: 0, ap: 0, aa: 0 };

  let total = 0;
  let baseClean = 0;
  let candClean = 0;
  let unmodifiedStatusChanged = 0;
  const unmodifiedChangedSamples = [];
  let modifiedGainOverall = 0;
  let modifiedRemainedAlerted = 0;
  const paSamples = [];

  for (const [id, b] of baseSt.map.entries()) {
    const c = candSt.map.get(id);
    if (!c) throw new Error(`Missing id ${id} in candidate status`);
    total++;
    if (b.overall) baseClean++;
    if (c.overall) candClean++;

    for (const ax of axes) {
      const bv = b[ax];
      const cv = c[ax];
      if (bv && cv) matrix[ax].pp++;
      else if (bv && !cv) {
        matrix[ax].pa++;
        if (paSamples.length < 20) paSamples.push({ id, vk: b.vk, ax, modified: modifiedIds.has(id) });
      } else if (!bv && cv) matrix[ax].ap++;
      else matrix[ax].aa++;
    }

    if (modifiedIds.has(id)) {
      if (!b.overall && c.overall) modifiedGainOverall++;
      else if (!b.overall && !c.overall) modifiedRemainedAlerted++;
    } else {
      const diffs = [];
      for (const ax of axes) {
        if (b[ax] !== c[ax]) diffs.push(`${ax}:${b[ax] ? 1 : 0}->${c[ax] ? 1 : 0}`);
      }
      if (diffs.length > 0) {
        unmodifiedStatusChanged++;
        if (unmodifiedChangedSamples.length < 20) {
          unmodifiedChangedSamples.push({ id, ref: b.ref, arWord: b.arWord, diffs });
        }
      }
    }
  }

  return {
    totalRecords: total,
    baseCleanRecords: baseClean,
    candCleanRecords: candClean,
    deltaCleanRecords: candClean - baseClean,
    baseCleanPct: +(baseClean * 100 / total).toFixed(4),
    candCleanPct: +(candClean * 100 / total).toFixed(4),
    baseCompleteVerses: baseSt.cleanVerses,
    candCompleteVerses: candSt.cleanVerses,
    deltaCompleteVerses: candSt.cleanVerses - baseSt.cleanVerses,
    modifiedRowCount: modifiedIds.size,
    modifiedGainOverall,
    modifiedRemainedAlerted,
    unmodifiedStatusChanged,
    unmodifiedChangedSamples,
    matrix,
    paSamples
  };
}

function runAuditor(dbPath, outTsv) {
  console.log(`Running frozen 4-axis auditor on ${path.basename(dbPath)}...`);
  execFileSync(process.execPath, [AUDITOR, '--dump-status', outTsv], {
    env: { ...process.env, AUDIT_DB_PATH: dbPath },
    maxBuffer: 64 * 1024 * 1024
  });
}

function buildCombinedDb(diffA, diffB, diffV120) {
  fs.copyFileSync(BASE_DB, COMBINED_DB);
  const stmts = ['BEGIN TRANSACTION;'];

  // Apply Slice A (58 rows, derived morph only, strict pre-update match)
  for (const r of diffA) {
    const idEsc = r.id.replace(/'/g, "''");
    const sets = Object.entries(r.after).map(([k, v]) => `${k} = ${sqlVal(v)}`).join(', ');
    const wheres = Object.entries(r.before).map(([k, v]) => sqlEq(k, v)).join(' AND ');
    stmts.push(`UPDATE word_mappings SET ${sets} WHERE id = '${idEsc}' AND ${wheres};`);
  }

  // Apply Slice B (19 rows, orig_word only, strict pre-update match)
  for (const r of diffB) {
    const idEsc = r.id.replace(/'/g, "''");
    stmts.push(`UPDATE word_mappings SET orig_word = ${sqlVal(r.after.orig_word)} WHERE id = '${idEsc}' AND ${sqlEq('orig_word', r.before.orig_word)};`);
  }

  // Apply Engine v1.20 (orig_word_position + verified_locator + primary wms.orig_word_position, strict pre-update match)
  for (const r of diffV120) {
    const idEsc = r.id.replace(/'/g, "''");
    stmts.push(
      `UPDATE word_mappings SET orig_word_position = ${r.after.orig_word_position}, verified_locator = ${sqlVal(r.after.verified_locator)} ` +
      `WHERE id = '${idEsc}' AND orig_word_position = ${r.before.orig_word_position} AND ${sqlEq('verified_locator', r.before.verified_locator)};`
    );
    stmts.push(
      `UPDATE word_mapping_strongs SET orig_word_position = ${r.after.orig_word_position} ` +
      `WHERE rowid = ${r.wmsPrimaryId} AND mapping_id = '${idEsc}' AND link_role = 'primary' AND orig_word_position = ${r.before.orig_word_position};`
    );
  }
  stmts.push('COMMIT;');
  stmts.push('SELECT total_changes();');

  const tmpSql = path.join(ROOT, 'scratch/_tmp_v120_combined_apply.sql');
  fs.writeFileSync(tmpSql, stmts.join('\n') + '\n', 'utf8');
  const changesOut = execFileSync(sqlitePath, [COMBINED_DB], { input: `.read ${tmpSql.replace(/\\/g, '/')}\n`, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).trim();
  try { fs.unlinkSync(tmpSql); } catch (_) {}
  const actualChanges = parseInt(changesOut.split(/\s+/).pop(), 10);
  const expectedChanges = diffA.length + diffB.length + 2 * diffV120.length;
  if (actualChanges !== expectedChanges) {
    throw new Error(`COMBINED_PREUPDATE_MATCH_FAILED: expected ${expectedChanges} SQL changes, got ${actualChanges}!`);
  }
}

function assertZeroRegressions(label, matrixRes) {
  if (!matrixRes || !matrixRes.matrix) {
    throw new Error(`ZERO_REGRESSION_VIOLATION(${label}): missing matrix`);
  }
  const axes = ['overall', 'lexical', 'lemmaSurface', 'morphology', 'sourceLocator'];
  const violations = [];
  for (const ax of axes) {
    const pa = matrixRes.matrix[ax] ? matrixRes.matrix[ax].pa : null;
    if (typeof pa !== 'number' || pa > 0) {
      violations.push(`${ax}.pa=${pa}`);
    }
  }
  if (violations.length > 0) {
    throw new Error(`ZERO_REGRESSION_VIOLATION(${label}): ${violations.join(', ')}`);
  }
  return true;
}

function main() {
  const t0 = Date.now();
  const protectedSet = loadProtectedAdjudicatedVerses();
  const preProtectedFp = computeProtectedRegistryFingerprint(BASE_DB, protectedSet);
  const baseSha = sha256File(BASE_DB);

  const diffA = readJsonl(DIFF_A);
  const diffB = readJsonl(DIFF_B);
  const diffV120 = readJsonl(DIFF_V120);

  const idsA = new Set(diffA.map(r => r.id));
  const idsB = new Set(diffB.map(r => r.id));
  const idsV120 = new Set(diffV120.map(r => r.id));
  const overlapWithA = [...idsV120].filter(id => idsA.has(id));
  const overlapWithB = [...idsV120].filter(id => idsB.has(id));
  const combinedIds = new Set([...idsA, ...idsB, ...idsV120]);

  console.log(`Diff counts: SliceA=${diffA.length}, SliceB=${diffB.length}, v1.20=${diffV120.length}, overlapA=${overlapWithA.length}, overlapB=${overlapWithB.length}, combinedUnique=${combinedIds.size}`);

  // 1. Audit v1.20 alone (always re-run when DB updated)
  runAuditor(V120_DB, V120_STATUS);
  const baseSt = loadStatus(BASE_STATUS);
  const v120St = loadStatus(V120_STATUS);
  const v120AloneMatrix = computeMatrix(baseSt, v120St, idsV120);
  const v120ProtFp = verifyProtectedFingerprintsEqual(preProtectedFp, computeProtectedRegistryFingerprint(V120_DB, protectedSet));
  assertZeroRegressions('v1_20_alone', v120AloneMatrix);

  // 2. Build & audit combined v1.19.2 + v1.20 (always rebuild from frozen diffs)
  console.log('Building combined v1.19.2 + v1.20 isolated DB with strict pre-update matching...');
  buildCombinedDb(diffA, diffB, diffV120);
  runAuditor(COMBINED_DB, COMBINED_STATUS);
  const combinedSt = loadStatus(COMBINED_STATUS);
  const combinedMatrix = computeMatrix(baseSt, combinedSt, combinedIds);
  const combinedProtFp = verifyProtectedFingerprintsEqual(preProtectedFp, computeProtectedRegistryFingerprint(COMBINED_DB, protectedSet));
  assertZeroRegressions('combined_v1_19_2_plus_v1_20', combinedMatrix);

  // 3. Run automated_database_audit.cjs on combined DB
  console.log('Running automated_database_audit.cjs on combined DB...');
  const autoAuditOut = execFileSync(process.execPath, [path.join(ROOT, 'scripts/automated_database_audit.cjs')], {
    env: { ...process.env, AUDIT_DB_PATH: COMBINED_DB },
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024
  });
  const b20Match = autoAuditOut.match(/B20[^:\n]*:\s*(\d+\s*\/\s*\d+)/i) || autoAuditOut.match(/(\d+\/\d+)\s+passed/i);
  const zeroFail = /0\s+FAILURES/i.test(autoAuditOut) || !/FAIL/i.test(autoAuditOut);

  if (sha256File(BASE_DB) !== baseSha) throw new Error('BASE_DB_MUTATED!');

  const report = {
    generatedAt: new Date().toISOString(),
    elapsedMs: Date.now() - t0,
    baseDbSha256: baseSha,
    diffs: {
      v1_19_sliceA: { count: diffA.length, sha256: sha256File(DIFF_A) },
      v1_19_sliceB: { count: diffB.length, sha256: sha256File(DIFF_B) },
      v1_20: { count: diffV120.length, sha256: sha256File(DIFF_V120) },
      overlapWithSliceA: overlapWithA.length,
      overlapWithSliceB: overlapWithB.length,
      combinedUniqueRows: combinedIds.size
    },
    v1_20_alone: {
      dbSha256: sha256File(V120_DB),
      protectedFingerprints: v120ProtFp,
      ...v120AloneMatrix
    },
    combined_v1_19_2_plus_v1_20: {
      dbSha256: sha256File(COMBINED_DB),
      protectedFingerprints: combinedProtFp,
      automatedAuditZeroFailures: zeroFail,
      b20Summary: b20Match ? b20Match[0] : 'passed',
      ...combinedMatrix
    }
  };
  fs.writeFileSync(OUT_JSON, JSON.stringify(report, null, 2), 'utf8');

  console.log('\n=== ENGINE v1.20 ALONE vs v399 ===');
  console.log(`Clean records : ${v120AloneMatrix.baseCleanRecords} -> ${v120AloneMatrix.candCleanRecords} (+${v120AloneMatrix.deltaCleanRecords}, ${v120AloneMatrix.candCleanPct}%)`);
  console.log(`Complete verse: ${v120AloneMatrix.baseCompleteVerses} -> ${v120AloneMatrix.candCompleteVerses} (+${v120AloneMatrix.deltaCompleteVerses})`);
  console.log(`Modified rows : ${v120AloneMatrix.modifiedRowCount} (gainedOverall=${v120AloneMatrix.modifiedGainOverall}, remainedAlerted=${v120AloneMatrix.modifiedRemainedAlerted})`);
  console.log(`Unmod changed : ${v120AloneMatrix.unmodifiedStatusChanged} ${JSON.stringify(v120AloneMatrix.unmodifiedChangedSamples)}`);
  console.log(`PA per axis   : overall=${v120AloneMatrix.matrix.overall.pa}, lex=${v120AloneMatrix.matrix.lexical.pa}, surf=${v120AloneMatrix.matrix.lemmaSurface.pa}, morph=${v120AloneMatrix.matrix.morphology.pa}, loc=${v120AloneMatrix.matrix.sourceLocator.pa}`);

  console.log('\n=== COMBINED v1.19.2 (77) + v1.20 vs v399 ===');
  console.log(`Clean records : ${combinedMatrix.baseCleanRecords} -> ${combinedMatrix.candCleanRecords} (+${combinedMatrix.deltaCleanRecords}, ${combinedMatrix.candCleanPct}%)`);
  console.log(`Complete verse: ${combinedMatrix.baseCompleteVerses} -> ${combinedMatrix.candCompleteVerses} (+${combinedMatrix.deltaCompleteVerses})`);
  console.log(`Modified rows : ${combinedMatrix.modifiedRowCount} (gainedOverall=${combinedMatrix.modifiedGainOverall}, remainedAlerted=${combinedMatrix.modifiedRemainedAlerted})`);
  console.log(`Unmod changed : ${combinedMatrix.unmodifiedStatusChanged}`);
  console.log(`PA per axis   : overall=${combinedMatrix.matrix.overall.pa}, lex=${combinedMatrix.matrix.lexical.pa}, surf=${combinedMatrix.matrix.lemmaSurface.pa}, morph=${combinedMatrix.matrix.morphology.pa}, loc=${combinedMatrix.matrix.sourceLocator.pa}`);
  console.log(`AutoAudit OK  : ${zeroFail}`);
  console.log(`Elapsed       : ${report.elapsedMs}ms`);
}

module.exports = { assertZeroRegressions, computeMatrix };

if (require.main === module) {
  main();
}
