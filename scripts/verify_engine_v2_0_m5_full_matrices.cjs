/**
 * verify_engine_v2_0_m5_full_matrices.cjs
 *
 * Independent full-database (434,351 rows) verification for Engine v2.0 — Milestone 5.
 * Evaluates each of the 4 tracks individually + the 4-track union on isolated copies of v425 DB:
 *   - 5-axis transition matrices (overall, lexical, lemmaSurface, morphology, sourceLocator), pa = 0
 *   - unmodifiedNeighborsChanged = 0, unmodifiedNeighborsRegressed = 0
 *   - 92 protected verses fingerprints identical
 *   - B20 = 311/311
 *   - automated_database_audit.cjs = PASS (0 failures)
 *   - Embeds `m5CompanionDiagnosticForM6`, `remainingTrAfterM5`, and `remainingNonTrParetoAfterM5`
 * Produces:
 *   - scripts/engine_v2_0_m5_inventory_and_summary.json
 *   - scripts/engine_v2_0_m5_transition_matrices.json
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { applyDiffFileToDb } = require('./engine_v2_0_m5_solver.cjs');
const { loadProtectedAdjudicatedVerses, computeProtectedRegistryFingerprint } = require('./protected_adjudicated_registry.cjs');

const repoRoot = path.resolve(__dirname, '..');
const nodeExe = process.execPath;
const sha256File = p => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

const baseDbPath = process.env.BASE_DB_PATH || path.join(repoRoot, 'scratch/v425_isolated_m5.db');
const baseStatusPath = process.env.BASE_STATUS_PATH || path.join(repoRoot, 'scratch/v2_0_m4_union_all_four_status.tsv');
const EXPECTED_BASE_SHA = 'e73b7b547dbc4c6fd980d415fbc3c64172ec14184ca9089cf36b9f8bd0d0bcb1';
const EXPECTED_PROT_WM = '6094611ca006423a8cf729087f3d2eecdfea84b0e7aada8a0c91137a1667e8d4';
const EXPECTED_PROT_WMS = 'd0e789d1321fac83da71be513a978ae4a7b4924127618a18fb6da4d5d20b4627';

const actualBaseSha = sha256File(baseDbPath);
if (actualBaseSha !== EXPECTED_BASE_SHA) {
  throw new Error(`Base DB SHA mismatch: got ${actualBaseSha}, expected ${EXPECTED_BASE_SHA}`);
}
const protectedKeys = loadProtectedAdjudicatedVerses();
const paretoSidecar = JSON.parse(fs.readFileSync(path.join(repoRoot, 'scratch/v2_0_m5_pareto_sidecar.json'), 'utf8'));

function loadStatusTsv(p) {
  const m = new Map();
  for (const line of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
    if (!line) continue;
    const cols = line.split('\t');
    m.set(cols[0], {
      ref: cols[1], arWord: cols[2],
      overall: cols[3] === '1' ? 1 : 0,
      lexical: cols[4] === '1' ? 1 : 0,
      lemmaSurface: cols[5] === '1' ? 1 : 0,
      morphology: cols[6] === '1' ? 1 : 0,
      sourceLocator: cols[7] === '1' ? 1 : 0
    });
  }
  return m;
}

function computeMatrix(baseMap, afterMap, modifiedIds) {
  const axes = ['overall', 'lexical', 'lemmaSurface', 'morphology', 'sourceLocator'];
  const matrix = {};
  for (const ax of axes) matrix[ax] = { pp: 0, pa: 0, ap: 0, aa: 0 };
  let unmodifiedNeighborsChanged = 0;
  let unmodifiedNeighborsRegressed = 0;
  const regressions = [];
  const unmodChangedSample = [];

  for (const [id, b] of baseMap.entries()) {
    const a = afterMap.get(id);
    if (!a) throw new Error(`Missing id ${id} in after status`);
    const isMod = modifiedIds.has(id);
    let anyChanged = false, anyReg = false;
    for (const ax of axes) {
      const bv = b[ax], av = a[ax];
      if (bv === 1 && av === 1) matrix[ax].pp++;
      else if (bv === 1 && av === 0) {
        matrix[ax].pa++;
        anyReg = true;
        if (regressions.length < 25) regressions.push({ id, ref: b.ref, arWord: b.arWord, axis: ax, isMod });
      } else if (bv === 0 && av === 1) {
        matrix[ax].ap++;
        anyChanged = true;
      } else matrix[ax].aa++;
      if (bv !== av) anyChanged = true;
    }
    if (!isMod && anyChanged) {
      unmodifiedNeighborsChanged++;
      if (unmodChangedSample.length < 15) unmodChangedSample.push({ id, ref: b.ref, arWord: b.arWord, b, a });
    }
    if (!isMod && anyReg) unmodifiedNeighborsRegressed++;
  }
  return { matrix, unmodifiedNeighborsChanged, unmodifiedNeighborsRegressed, regressions, unmodChangedSample };
}

function runFullAudit(dbFilePath, statusOutPath) {
  const env = { ...process.env, AUDIT_DB_PATH: dbFilePath };
  execFileSync(nodeExe, [
    path.join(repoRoot, 'scripts/audit_full_66_books_readonly.cjs'),
    '--dump-status', statusOutPath
  ], { env, encoding: 'utf8', maxBuffer: 50 * 1024 * 1024 });
  const reportPath = path.join(repoRoot, 'scripts/full_db_434351_audit_preview_v379.json');
  return JSON.parse(fs.readFileSync(reportPath, 'utf8'));
}

const baseStatus = loadStatusTsv(baseStatusPath);

const tracks = [
  { key: 'track1_multi_head_k2k', name: 'M5A_multi_head_k2k_and_suffixed_chain', diff: 'scripts/engine_v2_0_m5_track1_multi_head_k2k_frozen_diff.jsonl' },
  { key: 'track2_content_vso_expanded', name: 'M5B_content_vso_expanded_unblock', diff: 'scripts/engine_v2_0_m5_track2_content_vso_expanded_frozen_diff.jsonl' },
  { key: 'track3_contention_winner', name: 'M5C_contention_winner_and_peer_isolation', diff: 'scripts/engine_v2_0_m5_track3_contention_winner_frozen_diff.jsonl' },
  { key: 'track4_refined_conj_prep', name: 'M5D_refined_conj_prep_witness_unblock', diff: 'scripts/engine_v2_0_m5_track4_refined_conj_prep_frozen_diff.jsonl' },
  { key: 'union_all_four', name: 'union_all_four', diff: 'scripts/engine_v2_0_m5_union_frozen_diff.jsonl' }
];

const results = {};
const matricesOut = {};
let unionDbPath = null, unionAuditSummary = null, unionDbSha = null;

for (const t of tracks) {
  const diffFull = path.join(repoRoot, t.diff);
  const diffLines = fs.readFileSync(diffFull, 'utf8').split(/\r?\n/).filter(Boolean);
  const modIds = new Set(diffLines.map(l => JSON.parse(l).id));
  const workDb = path.join(repoRoot, `scratch/v2_0_m5_${t.key}.db`);
  const statusOut = path.join(repoRoot, `scratch/v2_0_m5_${t.key}_status.tsv`);

  fs.copyFileSync(baseDbPath, workDb);
  console.log(`[v2.0 M5] Applying ${t.key} (${diffLines.length} rows)...`);
  applyDiffFileToDb(workDb, diffFull);

  const protFp = computeProtectedRegistryFingerprint(workDb, protectedKeys);
  const protectedIdentical = (protFp.wordMappingsSha256 === EXPECTED_PROT_WM && protFp.wordMappingStrongsSha256 === EXPECTED_PROT_WMS);

  console.log(`[v2.0 M5] Running full 434,351 audit for ${t.key}...`);
  const summary = runFullAudit(workDb, statusOut);
  const afterStatus = loadStatusTsv(statusOut);
  const { matrix, unmodifiedNeighborsChanged, unmodifiedNeighborsRegressed, regressions, unmodChangedSample } = computeMatrix(baseStatus, afterStatus, modIds);

  const afterSha = sha256File(workDb);
  const convertedToClean = matrix.overall.ap;
  const conversionRatePct = diffLines.length ? Number(((convertedToClean / diffLines.length) * 100).toFixed(2)) : 100;

  results[t.key] = {
    trackName: t.name,
    diffFile: t.diff,
    diffSha256: sha256File(diffFull),
    rowsModified: diffLines.length,
    convertedToClean,
    remainingAlertedModified: diffLines.length - convertedToClean,
    conversionRatePct,
    paZeroAllFiveAxes: Object.values(matrix).every(m => m.pa === 0),
    unmodifiedNeighborsChanged,
    unmodifiedNeighborsRegressed,
    protectedIdentical,
    protectedFingerprints: protFp,
    afterCleanRecords: summary.cleanRecords,
    afterTotalRecords: summary.totalRecords,
    afterCleanPct: Number(((summary.cleanRecords / summary.totalRecords) * 100).toFixed(4)),
    afterCompleteVerses: summary.fullyCleanVerses,
    afterDbSha256: afterSha,
    regressionsSample: regressions,
    unmodChangedSample
  };
  matricesOut[t.key] = {
    rowsModified: diffLines.length,
    unmodifiedNeighborsChanged,
    unmodifiedNeighborsRegressed,
    matrix
  };

  if (t.key === 'union_all_four') {
    unionDbPath = workDb;
    unionAuditSummary = summary;
    unionDbSha = afterSha;
  } else {
    try { fs.unlinkSync(workDb); } catch (_) {}
  }
}

console.log('[v2.0 M5] Running B20 benchmark on union DB...');
const b20Out = execFileSync(nodeExe, [path.join(repoRoot, 'scripts/audit_20_verses_311_units.cjs')], {
  env: { ...process.env, AUDIT_DB_PATH: unionDbPath, BIBLE_DB_PATH: unionDbPath },
  encoding: 'utf8', maxBuffer: 20 * 1024 * 1024
});
const b20Pass = b20Out.includes('All 311 units exactly match') || b20Out.includes('311/311') || b20Out.includes('311 / 311');

console.log('[v2.0 M5] Running automated_database_audit.cjs on union DB...');
let autoAuditPass = false, autoAuditSummary = '';
try {
  const autoOut = execFileSync(nodeExe, [path.join(repoRoot, 'scripts/automated_database_audit.cjs')], {
    env: { ...process.env, BIBLE_DB_PATH: unionDbPath, AUDIT_DB_PATH: unionDbPath },
    encoding: 'utf8', maxBuffer: 20 * 1024 * 1024
  });
  autoAuditPass = !autoOut.includes('FAIL') || /0\s+fail/i.test(autoOut) || /ALL.*PASS/i.test(autoOut);
  autoAuditSummary = autoOut.split(/\r?\n/).slice(-12).join('\n');
} catch (e) {
  autoAuditPass = false;
  autoAuditSummary = (e.stdout || '') + '\n' + (e.stderr || '');
}

const inventoryReport = {
  engineVersion: 'Engine v2.0 — Milestone 5 (Multi-Head k-to-k & Suffixed-Chain Unblock + Expanded Content VSO + Contention Winner + Refined Pure Arabic Conj/Prep Witness)',
  baseVersion: 'v1.0.425+425',
  baseCommit: 'a22ed8402f06e104ef65d9095e3ccbb7fd7a7ed0',
  baseDbSha256: EXPECTED_BASE_SHA,
  baseStats: {
    totalRecords: 434351,
    cleanRecords: 244469,
    cleanPct: 56.2837,
    completeVerses: 4169,
    hebrewClean: 170922,
    hebrewTotal: 320227,
    aramaicClean: 1914,
    aramaicTotal: 4981,
    greekClean: 71633,
    greekTotal: 109143
  },
  unionStats: {
    totalRecords: unionAuditSummary.totalRecords,
    cleanRecords: unionAuditSummary.cleanRecords,
    cleanDelta: unionAuditSummary.cleanRecords - 244469,
    cleanPct: Number(((unionAuditSummary.cleanRecords / unionAuditSummary.totalRecords) * 100).toFixed(4)),
    completeVerses: unionAuditSummary.fullyCleanVerses,
    completeVersesDelta: unionAuditSummary.fullyCleanVerses - 4169,
    byLanguage: {
      hebrew: {
        clean: unionAuditSummary.byLanguage.hebrew.clean,
        total: unionAuditSummary.byLanguage.hebrew.total,
        delta: unionAuditSummary.byLanguage.hebrew.clean - 170922,
        pct: Number(((unionAuditSummary.byLanguage.hebrew.clean / unionAuditSummary.byLanguage.hebrew.total) * 100).toFixed(4))
      },
      aramaic: {
        clean: unionAuditSummary.byLanguage.aramaic.clean,
        total: unionAuditSummary.byLanguage.aramaic.total,
        delta: unionAuditSummary.byLanguage.aramaic.clean - 1914,
        pct: Number(((unionAuditSummary.byLanguage.aramaic.clean / unionAuditSummary.byLanguage.aramaic.total) * 100).toFixed(4))
      },
      greek: {
        clean: unionAuditSummary.byLanguage.greek.clean,
        total: unionAuditSummary.byLanguage.greek.total,
        delta: unionAuditSummary.byLanguage.greek.clean - 71633,
        pct: Number(((unionAuditSummary.byLanguage.greek.clean / unionAuditSummary.byLanguage.greek.total) * 100).toFixed(4))
      }
    },
    unionDbSha256: unionDbSha
  },
  m5CompanionDiagnosticForM6: paretoSidecar.m5CompanionDiagnosticForM6,
  remainingTrAfterM5: paretoSidecar.remainingTrAfterM5,
  remainingNonTrParetoAfterM5: paretoSidecar.remainingNonTrParetoAfterM5,
  byTrackAndLang: paretoSidecar.byTrackAndLang,
  checks: {
    paZeroAllTracksAndUnion: Object.values(results).every(r => r.paZeroAllFiveAxes),
    unmodifiedNeighborsZeroAllTracks: Object.values(results).every(r => r.unmodifiedNeighborsChanged === 0 && r.unmodifiedNeighborsRegressed === 0),
    protected92IdenticalAllTracks: Object.values(results).every(r => r.protectedIdentical),
    b20Pass,
    b20Summary: b20Pass ? '311/311' : 'FAIL',
    automatedDatabaseAuditPass: autoAuditPass,
    automatedDatabaseAuditTail: autoAuditSummary
  },
  tracks: results
};

fs.writeFileSync(path.join(repoRoot, 'scripts/engine_v2_0_m5_inventory_and_summary.json'), JSON.stringify(inventoryReport, null, 2) + '\n', 'utf8');
fs.writeFileSync(path.join(repoRoot, 'scripts/engine_v2_0_m5_transition_matrices.json'), JSON.stringify({
  engineVersion: inventoryReport.engineVersion,
  baseVersion: 'v1.0.425+425',
  baseDbSha256: EXPECTED_BASE_SHA,
  unionDbSha256: unionDbSha,
  matrices: matricesOut
}, null, 2) + '\n', 'utf8');

console.log('\n=== ENGINE v2.0 M5 VERIFICATION SUMMARY ===');
console.log(JSON.stringify({
  unionStats: inventoryReport.unionStats,
  checks: {
    paZeroAllTracksAndUnion: inventoryReport.checks.paZeroAllTracksAndUnion,
    unmodifiedNeighborsZeroAllTracks: inventoryReport.checks.unmodifiedNeighborsZeroAllTracks,
    protected92IdenticalAllTracks: inventoryReport.checks.protected92IdenticalAllTracks,
    b20Pass: inventoryReport.checks.b20Pass,
    automatedDatabaseAuditPass: inventoryReport.checks.automatedDatabaseAuditPass
  },
  tracks: Object.fromEntries(Object.entries(results).map(([k, v]) => [k, {
    rowsModified: v.rowsModified,
    convertedToClean: v.convertedToClean,
    conversionRatePct: v.conversionRatePct,
    paZero: v.paZeroAllFiveAxes,
    unmodChg: v.unmodifiedNeighborsChanged,
    unmodReg: v.unmodifiedNeighborsRegressed,
    afterCompleteVerses: v.afterCompleteVerses,
    regressionsSampleCount: v.regressionsSample.length
  }]))
}, null, 2));
