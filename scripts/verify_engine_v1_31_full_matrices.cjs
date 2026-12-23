/**
 * scripts/verify_engine_v1_31_full_matrices.cjs
 *
 * Independently verifies ALL SIX full 434,351-record transition matrices for Engine v1.31
 * against untouched v410 (`scratch/v1_30_union_status.tsv`):
 *   1. `slice1_competing_arabic_claims_resolution`
 *   2. `slice2_repeated_strongs_verified_completion`
 *   3. `slice3_local_syntactic_anchor_inversion`
 *   4. `slice4_narrow_internal_lexicon_witness`
 *   5. `slice5_aramaic_focused_track`
 *   6. `union_all_five`
 *
 * Enforces `pa === 0` on all 5 axes, `unmodifiedNeighborsRegressed === 0`,
 * protected fingerprints identical across all 6 DBs, `B20 = 311/311`,
 * `automated_database_audit = PASS`, untouched `v410` SHA-256, and writes
 * per-language `cleanBefore / cleanAfter / cleanPercentAfter` into BOTH JSON reports.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { isBiblicalAramaicVerse } = require('./full_66_books_audit_helpers.cjs');
const {
  loadProtectedAdjudicatedVerses,
  computeProtectedRegistryFingerprint
} = require('./protected_adjudicated_registry.cjs');
const { verifyProtectedFingerprintsEqual } = require('./engine_v1_18_strict_monotonic_exact_triple.cjs');

const ROOT = path.resolve(__dirname, '..');
const EXPECTED_V410_SHA = '9f9fb6b8bf81f5b700bfdff191732f1ef1b6bf96a313accebed0acb37753eeee';

function sha256File(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

function loadStatusTsv(tsvPath) {
  const map = new Map();
  const byVerse = new Map();
  const byLang = {
    hebrew: { total: 0, clean: 0, alerted: 0 },
    aramaic: { total: 0, clean: 0, alerted: 0 },
    greek: { total: 0, clean: 0, alerted: 0 }
  };
  let total = 0, clean = 0;
  for (const line of fs.readFileSync(tsvPath, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    const [id, ref, , ov, lex, surf, morph, loc] = line.split('\t');
    const vk = ref.split('#')[0];
    const [bId, ch, vs] = vk.split(':').map(Number);
    const lang = bId >= 40 ? 'greek' : (isBiblicalAramaicVerse(bId, ch, vs) ? 'aramaic' : 'hebrew');
    const st = {
      vk, ref, lang,
      overall: ov === '1', lexical: lex === '1', lemmaSurface: surf === '1',
      morphology: morph === '1', sourceLocator: loc === '1'
    };
    map.set(id, st);
    total++;
    byLang[lang].total++;
    if (st.overall) { clean++; byLang[lang].clean++; }
    else { byLang[lang].alerted++; }
    if (!byVerse.has(vk)) byVerse.set(vk, true);
    if (!st.overall) byVerse.set(vk, false);
  }
  let completeVerses = 0;
  for (const ok of byVerse.values()) if (ok) completeVerses++;
  return { map, total, clean, completeVerses, byLang };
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

function buildLangSummary(baseByLang, newByLang) {
  const out = {};
  for (const lang of ['hebrew', 'aramaic', 'greek']) {
    const b = baseByLang[lang];
    const n = newByLang[lang];
    out[lang] = {
      total: n.total,
      cleanBefore: b.clean,
      cleanPercentBefore: Number(((b.clean / b.total) * 100).toFixed(4)),
      cleanAfter: n.clean,
      alertedAfter: n.alerted,
      deltaClean: n.clean - b.clean,
      cleanPercentAfter: Number(((n.clean / n.total) * 100).toFixed(4))
    };
  }
  return out;
}

function main() {
  const t0 = Date.now();
  const BASE_DB = path.join(ROOT, 'scratch/v410_promoted_backup.db');
  const BASE_TSV = path.join(ROOT, 'scratch/v1_30_union_status.tsv');

  const v410Sha = sha256File(BASE_DB);
  if (v410Sha !== EXPECTED_V410_SHA) throw new Error(`v410 backup SHA drifted: ${v410Sha}`);

  const protectedSet = loadProtectedAdjudicatedVerses(ROOT);
  const baseFp = computeProtectedRegistryFingerprint(BASE_DB, protectedSet);

  const baseStatus = loadStatusTsv(BASE_TSV);
  if (baseStatus.total !== 434351 || baseStatus.clean !== 219806 || baseStatus.completeVerses !== 3033) {
    throw new Error(`Unexpected v410 baseline counts: ${JSON.stringify({ total: baseStatus.total, clean: baseStatus.clean, completeVerses: baseStatus.completeVerses })}`);
  }

  const targets = [
    { key: 'slice1_competing_arabic_claims_resolution', db: path.join(ROOT, 'scratch/isolated_v1_31_slice1.db'), diff: path.join(ROOT, 'scripts/engine_v1_31_slice1_competing_claims_diff.jsonl'), tsv: path.join(ROOT, 'scratch/v1_31_slice1_status.tsv') },
    { key: 'slice2_repeated_strongs_verified_completion', db: path.join(ROOT, 'scratch/isolated_v1_31_slice2.db'), diff: path.join(ROOT, 'scripts/engine_v1_31_slice2_repeated_verified_diff.jsonl'), tsv: path.join(ROOT, 'scratch/v1_31_slice2_status.tsv') },
    { key: 'slice3_local_syntactic_anchor_inversion', db: path.join(ROOT, 'scratch/isolated_v1_31_slice3.db'), diff: path.join(ROOT, 'scripts/engine_v1_31_slice3_local_inversion_diff.jsonl'), tsv: path.join(ROOT, 'scratch/v1_31_slice3_status.tsv') },
    { key: 'slice4_narrow_internal_lexicon_witness', db: path.join(ROOT, 'scratch/isolated_v1_31_slice4.db'), diff: path.join(ROOT, 'scripts/engine_v1_31_slice4_narrow_lexicon_diff.jsonl'), tsv: path.join(ROOT, 'scratch/v1_31_slice4_status.tsv') },
    { key: 'slice5_aramaic_focused_track', db: path.join(ROOT, 'scratch/isolated_v1_31_slice5.db'), diff: path.join(ROOT, 'scripts/engine_v1_31_slice5_aramaic_track_diff.jsonl'), tsv: path.join(ROOT, 'scratch/v1_31_slice5_status.tsv') },
    { key: 'union_all_five', db: path.join(ROOT, 'scratch/isolated_v1_31_union.db'), diff: path.join(ROOT, 'scripts/engine_v1_31_union_frozen_diff.jsonl'), tsv: path.join(ROOT, 'scratch/v1_31_union_status.tsv') }
  ];

  const useCachedTsvs = process.argv.includes('--use-cached-tsvs');
  const results = {};
  for (const tgt of targets) {
    if (useCachedTsvs && fs.existsSync(tgt.tsv)) {
      console.log(`Reusing cached 4-axis status TSV for ${tgt.key}...`);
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
    const byLang = buildLangSummary(baseStatus.byLang, st.byLang);
    console.log(`  [${tgt.key}] Clean: ${baseStatus.clean} -> ${st.clean} (+${st.clean - baseStatus.clean}, ${pct}%) | Heb: ${byLang.hebrew.cleanAfter} (${byLang.hebrew.cleanPercentAfter}%, +${byLang.hebrew.deltaClean}) | Ara: ${byLang.aramaic.cleanAfter} (${byLang.aramaic.cleanPercentAfter}%, +${byLang.aramaic.deltaClean}) | Grk: ${byLang.greek.cleanAfter} (${byLang.greek.cleanPercentAfter}%, +${byLang.greek.deltaClean}) | Complete: ${baseStatus.completeVerses} -> ${st.completeVerses} (+${st.completeVerses - baseStatus.completeVerses}) | pa=${paList.join('/')} | unmodChanged=${tm.unmodifiedChanged}`);

    if (paList.some(v => v > 0) || tm.unmodifiedRegressed > 0) {
      throw new Error(`REGRESSION_DETECTED in ${tgt.key}: pa=${paList.join('/')}, regressions=${JSON.stringify(tm.regressions)}`);
    }

    results[tgt.key] = {
      modifiedRows: diffRows.length,
      diffSha256: sha256File(tgt.diff),
      isolatedDbSha256: sha256File(tgt.db),
      cleanBefore: baseStatus.clean,
      cleanAfter: st.clean,
      alertedAfter: st.total - st.clean,
      deltaClean: st.clean - baseStatus.clean,
      cleanPercentAfter: Number(pct),
      completeVersesBefore: baseStatus.completeVerses,
      completeVersesAfter: st.completeVerses,
      deltaCompleteVerses: st.completeVerses - baseStatus.completeVerses,
      unmodifiedNeighborsChanged: tm.unmodifiedChanged,
      unmodifiedNeighborsRegressed: tm.unmodifiedRegressed,
      protectedIdentical: true,
      byLanguage: byLang,
      matrix: tm.matrix
    };
  }

  const UNION_DB = path.join(ROOT, 'scratch/isolated_v1_31_union.db');
  console.log('Running B20 (audit_20_verses_311_units.cjs) on isolated_v1_31_union.db...');
  const b20Out = execFileSync(process.execPath, [path.join(ROOT, 'scripts/audit_20_verses_311_units.cjs')], {
    cwd: ROOT,
    env: { ...process.env, AUDIT_DB_PATH: UNION_DB },
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024
  });
  if (!/All 311 units exactly match canonical manifest/.test(b20Out) || !/Correct\):\s+311/.test(b20Out)) {
    throw new Error(`B20 did not report 311/311:\n${b20Out.slice(-600)}`);
  }

  console.log('Running automated_database_audit.cjs on isolated_v1_31_union.db...');
  execFileSync(process.execPath, [path.join(ROOT, 'scripts/automated_database_audit.cjs')], {
    cwd: ROOT,
    env: { ...process.env, AUDIT_DB_PATH: UNION_DB },
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024
  });

  if (sha256File(BASE_DB) !== EXPECTED_V410_SHA) {
    throw new Error('v410 BASE_DB mutated during verification!');
  }

  const out = {
    engine: 'Engine v1.31',
    baselineVersion: 'v1.0.410+410',
    v410UntouchedDbSha256: EXPECTED_V410_SHA,
    totalCorpusRecords: 434351,
    b20Benchmark: '311/311',
    automatedDatabaseAudit: 'PASS',
    protectedFingerprints: {
      identicalAcrossAllSixDbs: true,
      wordMappingsSha256: baseFp.wordMappingsSha256,
      wordMappingStrongsSha256: baseFp.wordMappingStrongsSha256
    },
    elapsedMs: Date.now() - t0,
    matrices: results
  };

  const OUT_PATH = path.join(ROOT, 'scripts/engine_v1_31_transition_matrices.json');
  fs.writeFileSync(OUT_PATH, JSON.stringify(out, null, 2) + '\n', 'utf8');

  const INV_PATH = path.join(ROOT, 'scripts/engine_v1_31_inventory_and_summary.json');
  if (fs.existsSync(INV_PATH)) {
    const inv = JSON.parse(fs.readFileSync(INV_PATH, 'utf8'));
    inv.postUnionMeasuredStats = {
      totalRows: 434351,
      cleanBefore: results.union_all_five.cleanBefore,
      cleanAfter: results.union_all_five.cleanAfter,
      alertedAfter: results.union_all_five.alertedAfter,
      deltaClean: results.union_all_five.deltaClean,
      cleanPercentAfter: results.union_all_five.cleanPercentAfter,
      completeVersesBefore: results.union_all_five.completeVersesBefore,
      completeVersesAfter: results.union_all_five.completeVersesAfter,
      deltaCompleteVerses: results.union_all_five.deltaCompleteVerses,
      byLanguage: results.union_all_five.byLanguage
    };
    fs.writeFileSync(INV_PATH, JSON.stringify(inv, null, 2) + '\n', 'utf8');
  }

  console.log(`\nALL 6 FULL-CORPUS MATRICES VERIFIED (pa=0 on all axes, B20=311/311, autoAudit=PASS) in ${out.elapsedMs}ms!`);
  console.log(`Saved: ${OUT_PATH}`);
}

main();
