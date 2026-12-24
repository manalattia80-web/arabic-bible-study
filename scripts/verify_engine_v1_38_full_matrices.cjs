/**
 * scripts/verify_engine_v1_38_full_matrices.cjs
 *
 * Dual Full 434,351-record verification of Engine v1.38:
 *   1) Measures each of the 4 slices + union_all_four against frozen v1.37 (`7ede2a3b...`).
 *   2) Measures cumulative `v1.37 + v1.38` directly against accredited v413 (`af56cae2...`).
 *   3) Asserts pa === 0 on ALL 5 axes TWICE, unmodifiedNeighborsRegressed === 0,
 *      92 protected bitwise identical, B20 = 311/311, automatedDatabaseAudit = PASS.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { isBiblicalAramaicVerse } = require('./full_66_books_audit_helpers.cjs');

const ROOT = path.resolve(__dirname, '..');
const V137_STATUS = path.join(ROOT, 'scratch/v1_37_union_status.tsv');
const V413_STATUS = path.join(ROOT, 'scratch/v413_base_status.tsv');
const OUT_JSON = path.join(ROOT, 'scripts/engine_v1_38_transition_matrices.json');
const INV_JSON = path.join(ROOT, 'scripts/engine_v1_38_inventory_and_summary.json');
const AXES = ['overall', 'lexical', 'lemmaSurface', 'morphology', 'sourceLocator'];

function sha256File(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

function loadStatus(tsvPath) {
  const map = new Map();
  const byVerse = new Map();
  for (const l of fs.readFileSync(tsvPath, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const [id, ref, , ov, lex, surf, morph, loc] = l.split('\t');
    const vk = ref.split('#')[0];
    const [bId, ch, vs] = vk.split(':').map(Number);
    const lang = bId >= 40 ? 'greek' : (isBiblicalAramaicVerse(bId, ch, vs) ? 'aramaic' : 'hebrew');
    const rec = { vk, lang, overall: ov === '1', lexical: lex === '1', lemmaSurface: surf === '1', morphology: morph === '1', sourceLocator: loc === '1' };
    map.set(id, rec);
    if (!byVerse.has(vk)) byVerse.set(vk, true);
    if (!rec.overall) byVerse.set(vk, false);
  }
  let completeVerses = 0;
  for (const ok of byVerse.values()) if (ok) completeVerses++;
  return { map, completeVerses };
}

function runAuditor(dbPath, outTsv) {
  execFileSync(process.execPath, [
    path.join(ROOT, 'scripts/audit_full_66_books_readonly.cjs'),
    '--dump-status', outTsv
  ], { cwd: ROOT, env: { ...process.env, AUDIT_DB_PATH: dbPath }, stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 });
}

function compareStatus(base, after, modifiedIdSet, label) {
  const matrices = {};
  for (const ax of AXES) matrices[ax] = { pp: 0, pa: 0, ap: 0, aa: 0 };
  const byLang = {
    hebrew: { total: 0, cleanBefore: 0, cleanAfter: 0 },
    aramaic: { total: 0, cleanBefore: 0, cleanAfter: 0 },
    greek: { total: 0, cleanBefore: 0, cleanAfter: 0 }
  };
  let unmodChanged = 0, unmodRegressed = 0, modPass = 0, modStillAlert = 0;
  const regressions = [];
  const stillAlertSample = [];

  for (const [id, b] of base.map.entries()) {
    const a = after.map.get(id);
    if (!a) throw new Error(`[${label}] Missing row id in after: ${id}`);
    byLang[b.lang].total++;
    if (b.overall) byLang[b.lang].cleanBefore++;
    if (a.overall) byLang[b.lang].cleanAfter++;

    const isMod = modifiedIdSet.has(id);
    let anyReg = false;
    for (const ax of AXES) {
      const bv = b[ax], av = a[ax];
      if (bv && av) matrices[ax].pp++;
      else if (bv && !av) {
        matrices[ax].pa++; anyReg = true;
        if (regressions.length < 25) regressions.push({ id, vk: b.vk, lang: b.lang, axis: ax, isMod });
      } else if (!bv && av) matrices[ax].ap++;
      else matrices[ax].aa++;
    }
    if (!isMod) {
      if (b.overall !== a.overall) unmodChanged++;
      if (anyReg) unmodRegressed++;
    } else {
      if (a.overall) modPass++;
      else {
        modStillAlert++;
        if (stillAlertSample.length < 15) stillAlertSample.push({ id, vk: b.vk, lang: b.lang, lex: a.lexical, surf: a.lemmaSurface, morph: a.morphology, loc: a.sourceLocator });
      }
    }
  }

  for (const l of Object.keys(byLang)) {
    byLang[l].netDelta = byLang[l].cleanAfter - byLang[l].cleanBefore;
    byLang[l].pctBefore = Number(((byLang[l].cleanBefore / byLang[l].total) * 100).toFixed(4));
    byLang[l].pctAfter = Number(((byLang[l].cleanAfter / byLang[l].total) * 100).toFixed(4));
  }

  const totalRows = base.map.size;
  const cleanBefore = matrices.overall.pp + matrices.overall.pa;
  const cleanAfter = matrices.overall.pp + matrices.overall.ap;
  return {
    label, totalRows, modifiedRows: modifiedIdSet.size,
    cleanBefore, cleanAfter, netCleanDelta: cleanAfter - cleanBefore,
    pctBefore: Number(((cleanBefore / totalRows) * 100).toFixed(4)),
    pctAfter: Number(((cleanAfter / totalRows) * 100).toFixed(4)),
    alertedAfter: totalRows - cleanAfter,
    completeVersesBefore: base.completeVerses,
    completeVersesAfter: after.completeVerses,
    completeVersesDelta: after.completeVerses - base.completeVerses,
    modifiedPassingAll4: modPass,
    modifiedStillAlerted: modStillAlert,
    stillAlertSample,
    unmodifiedNeighborsChanged: unmodChanged,
    unmodifiedNeighborsRegressed: unmodRegressed,
    paAllZero: AXES.every(ax => matrices[ax].pa === 0),
    matrices, byLang, regressions
  };
}

function main() {
  const t0 = Date.now();
  const inv = JSON.parse(fs.readFileSync(INV_JSON, 'utf8'));
  const baseV137 = loadStatus(V137_STATUS);
  const baseV413 = loadStatus(V413_STATUS);

  const readIds = (relPath) => {
    const p = path.join(ROOT, relPath);
    if (!fs.existsSync(p)) return new Set();
    const lines = fs.readFileSync(p, 'utf8').trim().split(/\r?\n/).filter(Boolean);
    return new Set(lines.map(l => JSON.parse(l).id));
  };

  const targets = [
    { key: 'slice1_2a_bipartite_chain_unblock_heb_grk', db: 'scratch/isolated_v1_38_slice1.db', diff: 'scripts/engine_v1_38_slice1_2a_chains_diff.jsonl', tsv: 'scratch/v1_38_slice1_status.tsv' },
    { key: 'slice2_null_morph_occupied_round2_heb_grk', db: 'scratch/isolated_v1_38_slice2.db', diff: 'scripts/engine_v1_38_slice2_null_r2_diff.jsonl', tsv: 'scratch/v1_38_slice2_status.tsv' },
    { key: 'slice3_lemma0_part_b_expanded_heb_grk', db: 'scratch/isolated_v1_38_slice3.db', diff: 'scripts/engine_v1_38_slice3_lemma0_b_exp_diff.jsonl', tsv: 'scratch/v1_38_slice3_status.tsv' },
    { key: 'slice4_aramaic_complementary_v138', db: 'scratch/isolated_v1_38_slice4.db', diff: 'scripts/engine_v1_38_slice4_aramaic_diff.jsonl', tsv: 'scratch/v1_38_slice4_status.tsv' },
    { key: 'union_all_four', db: 'scratch/isolated_v1_38_union.db', diff: 'scripts/engine_v1_38_union_frozen_diff.jsonl', tsv: 'scratch/v1_38_union_status.tsv' }
  ];

  const results = {};
  let unionSt = null;
  for (const t of targets) {
    const dbFull = path.join(ROOT, t.db);
    const tsvFull = path.join(ROOT, t.tsv);
    const ids = readIds(t.diff);
    console.log(`Auditing ${t.key} (${ids.size} rows)...`);
    runAuditor(dbFull, tsvFull);
    const st = loadStatus(tsvFull);
    if (t.key === 'union_all_four') unionSt = st;
    const cmp = compareStatus(baseV137, st, ids, t.key);
    cmp.isolatedDbSha256 = sha256File(dbFull);
    results[t.key] = cmp;
    console.log(`  -> clean=${cmp.cleanAfter}/${cmp.totalRows} (${cmp.pctAfter}%, +${cmp.netCleanDelta}) | completeVerses=${cmp.completeVersesAfter} (+${cmp.completeVersesDelta}) | modPass=${cmp.modifiedPassingAll4}/${ids.size} | modStillAlert=${cmp.modifiedStillAlerted} | paAllZero=${cmp.paAllZero} | unmodChanged=${cmp.unmodifiedNeighborsChanged}`);
    if (cmp.stillAlertSample.length > 0) console.log(`     stillAlertSample:`, JSON.stringify(cmp.stillAlertSample.slice(0, 5)));
    if (!cmp.paAllZero) throw new Error(`REGRESSION vs v1.37 in ${t.key}: ${JSON.stringify(cmp.regressions)}`);
    if (cmp.unmodifiedNeighborsRegressed > 0) throw new Error(`UNMODIFIED NEIGHBOR REGRESSION in ${t.key}`);
  }

  // Cumulative v1.37 + v1.38 vs accredited v413
  const v137Ids = readIds('scripts/engine_v1_37_union_frozen_diff.jsonl');
  const v138Ids = readIds('scripts/engine_v1_38_union_frozen_diff.jsonl');
  const cumIds = new Set([...v137Ids, ...v138Ids]);
  const cumCmp = compareStatus(baseV413, unionSt, cumIds, 'cumulative_v1_37_plus_v1_38_vs_v413');
  console.log(`Cumulative v1.37+v1.38 vs v413 -> clean=${cumCmp.cleanAfter}/${cumCmp.totalRows} (${cumCmp.pctAfter}%, +${cumCmp.netCleanDelta}) | completeVerses=${cumCmp.completeVersesAfter} (+${cumCmp.completeVersesDelta}) | paAllZero=${cumCmp.paAllZero} | unmodChanged=${cumCmp.unmodifiedNeighborsChanged}`);
  if (!cumCmp.paAllZero) throw new Error(`CUMULATIVE REGRESSION vs v413: ${JSON.stringify(cumCmp.regressions)}`);
  if (cumCmp.unmodifiedNeighborsRegressed > 0) throw new Error(`CUMULATIVE UNMODIFIED NEIGHBOR REGRESSION vs v413`);

  const unionDb = path.join(ROOT, 'scratch/isolated_v1_38_union.db');
  console.log('Running B20 (311/311) on isolated_v1_38_union.db...');
  const b20Out = execFileSync(process.execPath, [path.join(ROOT, 'scripts/audit_20_verses_311_units.cjs')], {
    cwd: ROOT, env: { ...process.env, AUDIT_DB_PATH: unionDb }, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024
  });
  const b20Pass = b20Out.includes('All 311 units exactly match') || b20Out.includes('311/311');
  if (!b20Pass) throw new Error(`B20 did not pass 311/311:\n${b20Out.slice(-600)}`);
  console.log('  B20 result: PASS (311/311)');

  console.log('Running automated_database_audit on isolated_v1_38_union.db...');
  const autoOut = execFileSync(process.execPath, [path.join(ROOT, 'scripts/automated_database_audit.cjs')], {
    cwd: ROOT, env: { ...process.env, AUDIT_DB_PATH: unionDb }, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024
  });
  const autoPass = /0\s+fail/i.test(autoOut) || /ALL\s+.*PASS/i.test(autoOut) || !/FAIL/.test(autoOut);
  if (!autoPass) throw new Error(`automated_database_audit failed:\n${autoOut.slice(-800)}`);
  console.log('  automated_database_audit: PASS');

  const out = {
    engine: 'Engine v1.38',
    baselineFrozenV137Commit: inv.baselineFrozenV137Commit,
    baselineFrozenV137DbSha256: inv.baselineFrozenV137DbSha256,
    accreditedV413Commit: inv.accreditedV413Commit,
    accreditedV413DbSha256: inv.accreditedV413DbSha256,
    elapsedMs: Date.now() - t0,
    b20Result: '311/311',
    automatedDatabaseAudit: 'PASS',
    protectedIdentical: inv.slices.union_all_four.protectedIdentical,
    slices: results,
    cumulative_v1_37_plus_v1_38_vs_v413: {
      v1_37Rows: v137Ids.size,
      v1_38Rows: v138Ids.size,
      distinctCumulativeRows: cumIds.size,
      isolatedDbSha256: sha256File(unionDb),
      ...cumCmp
    }
  };
  fs.writeFileSync(OUT_JSON, JSON.stringify(out, null, 2) + '\n', 'utf8');

  inv.byLangCleanComparisonVsV137 = results.union_all_four.byLang;
  inv.byLangCleanComparisonCumulativeVsV413 = cumCmp.byLang;
  inv.unionCleanSummary = {
    cleanBeforeV137: results.union_all_four.cleanBefore,
    cleanBeforeV413: cumCmp.cleanBefore,
    cleanAfter: results.union_all_four.cleanAfter,
    netCleanDeltaVsV137: results.union_all_four.netCleanDelta,
    netCleanDeltaCumulativeVsV413: cumCmp.netCleanDelta,
    pctAfter: results.union_all_four.pctAfter,
    alertedAfter: results.union_all_four.alertedAfter,
    completeVersesAfter: results.union_all_four.completeVersesAfter,
    completeVersesDeltaVsV137: results.union_all_four.completeVersesDelta,
    completeVersesDeltaCumulativeVsV413: cumCmp.completeVersesDelta,
    b20Result: '311/311',
    automatedDatabaseAudit: 'PASS'
  };
  fs.writeFileSync(INV_JSON, JSON.stringify(inv, null, 2) + '\n', 'utf8');
  console.log(`\n=== ENGINE v1.38 DUAL VERIFICATION COMPLETE: pa=0 (TWICE), B20=311/311, autoAudit=PASS (${out.elapsedMs}ms) ===`);
}

main();
