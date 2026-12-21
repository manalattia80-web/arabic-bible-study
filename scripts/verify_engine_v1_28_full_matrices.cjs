/**
 * scripts/verify_engine_v1_28_full_matrices.cjs
 *
 * Independently verifies ALL FOUR full 434,351-record transition matrices for Engine v1.28
 * against untouched v407 (`scratch/v1_27_union_status.tsv`):
 *   1. `slice1_closed_sets_and_blocks` (`scratch/isolated_v1_28_slice1.db`)
 *   2. `slice2_bracketed_repeated` (`scratch/isolated_v1_28_slice2.db`)
 *   3. `slice3_morph_surface_completion` (`scratch/isolated_v1_28_slice3.db`)
 *   4. `union_all_three` (`scratch/isolated_v1_28_union.db`)
 *
 * Enforces:
 *   - `pa === 0` on ALL 5 axes (`overall`, `lexical`, `lemmaSurface`, `morphology`, `sourceLocator`)
 *     for EVERY slice individually AND for the Union!
 *   - Protected 92 adjudicated verses (1,477 rows) bitwise identical on all 4 isolated DBs!
 *   - `B20 = 311/311` (`audit_20_verses_311_units.cjs`) on `isolated_v1_28_union.db`.
 *   - `automated_database_audit.cjs` = `0` failures (`PASS`) on `isolated_v1_28_union.db`.
 *   - Untouched `scratch/v407_promoted_backup.db` SHA-256 = `e325398afb4438eadfa01fa88c86a11f1bdf1c56bbd285a63e39dea457a31a29`.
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

const ROOT = path.resolve(__dirname, '..');
const EXPECTED_V407_SHA = 'e325398afb4438eadfa01fa88c86a11f1bdf1c56bbd285a63e39dea457a31a29';

function sha256File(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

function loadStatusTsv(tsvPath) {
  const map = new Map();
  const byVerse = new Map();
  let total = 0, clean = 0;
  for (const line of fs.readFileSync(tsvPath, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    const [id, ref, , ov, lex, surf, morph, loc] = line.split('\t');
    const vk = ref.split('#')[0];
    const st = {
      vk, ref,
      overall: ov === '1',
      lexical: lex === '1',
      lemmaSurface: surf === '1',
      morphology: morph === '1',
      sourceLocator: loc === '1'
    };
    map.set(id, st);
    total++;
    if (st.overall) clean++;
    if (!byVerse.has(vk)) byVerse.set(vk, true);
    if (!st.overall) byVerse.set(vk, false);
  }
  let completeVerses = 0;
  for (const ok of byVerse.values()) if (ok) completeVerses++;
  return { map, total, clean, completeVerses };
}

function computeTransitionMatrix(baseMap, newMap, modifiedIdSet) {
  const axes = ['overall', 'lexical', 'lemmaSurface', 'morphology', 'sourceLocator'];
  const matrix = {};
  for (const ax of axes) matrix[ax] = { pp: 0, pa: 0, ap: 0, aa: 0 };
  let unmodifiedChanged = 0, unmodifiedRegressed = 0;
  const regressions = [];

  for (const [id, b] of baseMap.entries()) {
    const n = newMap.get(id);
    if (!n) throw new Error(`Missing row ${id} in audited status TSV`);
    const isMod = modifiedIdSet.has(id);
    if (!isMod && b.overall !== n.overall) {
      unmodifiedChanged++;
      if (b.overall && !n.overall) unmodifiedRegressed++;
    }
    for (const ax of axes) {
      const bv = b[ax], nv = n[ax];
      if (bv && nv) matrix[ax].pp++;
      else if (bv && !nv) {
        matrix[ax].pa++;
        if (regressions.length < 25) regressions.push({ id, ref: b.ref, axis: ax, isMod });
      }
      else if (!bv && nv) matrix[ax].ap++;
      else matrix[ax].aa++;
    }
  }
  return { matrix, unmodifiedChanged, unmodifiedRegressed, regressions };
}

function main() {
  const t0 = Date.now();
  const BASE_DB = path.join(ROOT, 'scratch/v407_promoted_backup.db');
  const BASE_TSV = path.join(ROOT, 'scratch/v1_27_union_status.tsv');

  const v407Sha = sha256File(BASE_DB);
  if (v407Sha !== EXPECTED_V407_SHA) throw new Error(`v407 backup SHA drifted: ${v407Sha}`);

  const protectedSet = loadProtectedAdjudicatedVerses(ROOT);
  const baseFp = computeProtectedRegistryFingerprint(BASE_DB, protectedSet);

  const baseStatus = loadStatusTsv(BASE_TSV);
  if (baseStatus.total !== 434351 || baseStatus.clean !== 207835 || baseStatus.completeVerses !== 2654) {
    throw new Error(`Unexpected v407 baseline counts: ${JSON.stringify({ total: baseStatus.total, clean: baseStatus.clean, completeVerses: baseStatus.completeVerses })}`);
  }

  const targets = [
    {
      key: 'slice1_closed_sets_and_blocks',
      db: path.join(ROOT, 'scratch/isolated_v1_28_slice1.db'),
      diff: path.join(ROOT, 'scripts/engine_v1_28_slice1_closed_sets_diff.jsonl'),
      tsv: path.join(ROOT, 'scratch/v1_28_slice1_status.tsv')
    },
    {
      key: 'slice2_bracketed_repeated',
      db: path.join(ROOT, 'scratch/isolated_v1_28_slice2.db'),
      diff: path.join(ROOT, 'scripts/engine_v1_28_slice2_bracketed_repeated_diff.jsonl'),
      tsv: path.join(ROOT, 'scratch/v1_28_slice2_status.tsv')
    },
    {
      key: 'slice3_morph_surface_completion',
      db: path.join(ROOT, 'scratch/isolated_v1_28_slice3.db'),
      diff: path.join(ROOT, 'scripts/engine_v1_28_slice3_morph_surface_diff.jsonl'),
      tsv: path.join(ROOT, 'scratch/v1_28_slice3_status.tsv')
    },
    {
      key: 'union_all_three',
      db: path.join(ROOT, 'scratch/isolated_v1_28_union.db'),
      diff: path.join(ROOT, 'scripts/engine_v1_28_union_frozen_diff.jsonl'),
      tsv: path.join(ROOT, 'scratch/v1_28_union_status.tsv')
    }
  ];

  const useCachedTsvs = process.argv.includes('--use-cached-tsvs');
  const results = {};
  for (const tgt of targets) {
    if (useCachedTsvs && fs.existsSync(tgt.tsv)) {
      console.log(`Reusing cached 4-axis status TSV for ${tgt.key} (${path.relative(ROOT, tgt.tsv)})...`);
    } else {
      console.log(`Running frozen 4-axis auditor on ${tgt.key} (${path.relative(ROOT, tgt.db)})...`);
      execFileSync(process.execPath, [
        path.join(ROOT, 'scripts/audit_full_66_books_readonly.cjs'),
        '--dump-status', tgt.tsv
      ], {
        cwd: ROOT,
        env: { ...process.env, AUDIT_DB_PATH: tgt.db },
        maxBuffer: 64 * 1024 * 1024
      });
    }

    const fp = computeProtectedRegistryFingerprint(tgt.db, protectedSet);
    if (!verifyProtectedFingerprintsEqual(baseFp, fp)) {
      throw new Error(`PROTECTED_FINGERPRINT_MISMATCH on ${tgt.key}!`);
    }

    const diffLines = fs.readFileSync(tgt.diff, 'utf8').trim();
    const diffRows = diffLines ? diffLines.split('\n').map(l => JSON.parse(l)) : [];
    const modSet = new Set(diffRows.map(r => r.id));

    const st = loadStatusTsv(tgt.tsv);
    const tm = computeTransitionMatrix(baseStatus.map, st.map, modSet);
    const paList = ['overall', 'lexical', 'lemmaSurface', 'morphology', 'sourceLocator'].map(a => tm.matrix[a].pa);
    const pct = ((st.clean / st.total) * 100).toFixed(4);
    console.log(`  [${tgt.key}] Clean: ${baseStatus.clean} -> ${st.clean} (+${st.clean - baseStatus.clean}, ${pct}%) | Complete: ${baseStatus.completeVerses} -> ${st.completeVerses} (+${st.completeVerses - baseStatus.completeVerses}) | pa=${paList.join('/')} | unmodChanged=${tm.unmodifiedChanged}`);

    if (paList.some(v => v > 0) || tm.unmodifiedRegressed > 0) {
      throw new Error(`REGRESSION_DETECTED in ${tgt.key}: pa=${paList.join('/')}, regressions=${JSON.stringify(tm.regressions)}`);
    }

    results[tgt.key] = {
      modifiedRows: diffRows.length,
      diffSha256: sha256File(tgt.diff),
      isolatedDbSha256: sha256File(tgt.db),
      cleanBefore: baseStatus.clean,
      cleanAfter: st.clean,
      deltaClean: st.clean - baseStatus.clean,
      cleanPercentAfter: Number(pct),
      completeVersesBefore: baseStatus.completeVerses,
      completeVersesAfter: st.completeVerses,
      deltaCompleteVerses: st.completeVerses - baseStatus.completeVerses,
      unmodifiedNeighborsChanged: tm.unmodifiedChanged,
      unmodifiedNeighborsRegressed: tm.unmodifiedRegressed,
      protectedIdentical: true,
      matrix: tm.matrix
    };
  }

  // Run B20 and automated_database_audit.cjs on isolated_v1_28_union.db
  const UNION_DB = path.join(ROOT, 'scratch/isolated_v1_28_union.db');
  console.log('Running B20 (audit_20_verses_311_units.cjs) on isolated_v1_28_union.db...');
  const b20Out = execFileSync(process.execPath, [path.join(ROOT, 'scripts/audit_20_verses_311_units.cjs')], {
    cwd: ROOT,
    env: { ...process.env, AUDIT_DB_PATH: UNION_DB },
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024
  });
  if (!/All 311 units exactly match canonical manifest/.test(b20Out) || !/Correct\):\s+311/.test(b20Out)) {
    throw new Error(`B20 did not report 311/311:\n${b20Out.slice(-600)}`);
  }

  console.log('Running automated_database_audit.cjs on isolated_v1_28_union.db...');
  execFileSync(process.execPath, [path.join(ROOT, 'scripts/automated_database_audit.cjs')], {
    cwd: ROOT,
    env: { ...process.env, AUDIT_DB_PATH: UNION_DB },
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024
  });

  if (sha256File(BASE_DB) !== EXPECTED_V407_SHA) {
    throw new Error('v407 BASE_DB mutated during verification!');
  }

  const out = {
    engine: 'Engine v1.28.2',
    baselineVersion: 'v1.0.407+407',
    v407UntouchedDbSha256: EXPECTED_V407_SHA,
    totalCorpusRecords: 434351,
    b20Benchmark: '311/311',
    automatedDatabaseAudit: 'PASS',
    protectedFingerprints: {
      identicalAcrossAllFourDbs: true,
      wordMappingsSha256: baseFp.wordMappingsSha256,
      wordMappingStrongsSha256: baseFp.wordMappingStrongsSha256
    },
    elapsedMs: Date.now() - t0,
    matrices: results
  };

  const OUT_PATH = path.join(ROOT, 'scripts/engine_v1_28_transition_matrices.json');
  fs.writeFileSync(OUT_PATH, JSON.stringify(out, null, 2) + '\n', 'utf8');
  console.log(`\nALL 4 FULL-CORPUS MATRICES VERIFIED (pa=0 on all axes, B20=311/311, autoAudit=PASS) in ${out.elapsedMs}ms!`);
  console.log(`Saved: ${OUT_PATH}`);
}

main();
