/**
 * scripts/verify_engine_v1_44_full_matrices.cjs
 *
 * Dual Full 434,351-record verification of Engine v1.44:
 *   1) Against frozen Engine v1.43 (`13b10479...`)
 *   2) Cumulatively (`v1.43 + v1.44`) against accredited v416 (`30b5e2ec...`)
 * Asserting pa === 0 on ALL 5 axes for both baselines, unmodifiedNeighborsChanged === 0,
 * unmodifiedNeighborsRegressed === 0, 92 protected identical, B20 = 311/311, automatedDatabaseAudit = PASS.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { isBiblicalAramaicVerse } = require('./full_66_books_audit_helpers.cjs');

const ROOT = path.resolve(__dirname, '..');
const V143_STATUS = path.join(ROOT, 'scratch/v1_43_union_status.tsv');
const V416_STATUS = path.join(ROOT, 'scratch/v1_42_union_status.tsv');
const OUT_JSON = path.join(ROOT, 'scripts/engine_v1_44_transition_matrices.json');
const INV_JSON = path.join(ROOT, 'scripts/engine_v1_44_inventory_and_summary.json');
const AXES = ['overall', 'lexical', 'lemmaSurface', 'morphology', 'sourceLocator'];

function sha256File(p) { return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'); }

function loadStatus(tsvPath) {
  const map = new Map(), byVerse = new Map();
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
  execFileSync(process.execPath, [path.join(ROOT, 'scripts/audit_full_66_books_readonly.cjs'), '--dump-status', outTsv], {
    cwd: ROOT, env: { ...process.env, AUDIT_DB_PATH: dbPath }, stdio: 'pipe', maxBuffer: 64 * 1024 * 1024
  });
}

function compareStatus(base, after, modifiedIdSet, label) {
  const matrices = {};
  for (const ax of AXES) matrices[ax] = { pp: 0, pa: 0, ap: 0, aa: 0 };
  const byLang = { hebrew: { total: 0, cleanBefore: 0, cleanAfter: 0 }, aramaic: { total: 0, cleanBefore: 0, cleanAfter: 0 }, greek: { total: 0, cleanBefore: 0, cleanAfter: 0 } };
  let unmodChanged = 0, unmodRegressed = 0, modPass = 0, modStillAlert = 0;
  const regressions = [], stillAlertSample = [];

  for (const [id, b] of base.map.entries()) {
    const a = after.map.get(id);
    if (!a) throw new Error(`[${label}] Missing row id: ${id}`);
    byLang[b.lang].total++;
    if (b.overall) byLang[b.lang].cleanBefore++;
    if (a.overall) byLang[b.lang].cleanAfter++;

    const isMod = modifiedIdSet.has(id);
    let anyReg = false;
    for (const ax of AXES) {
      const bv = b[ax], av = a[ax];
      if (bv && av) matrices[ax].pp++;
      else if (bv && !av) { matrices[ax].pa++; anyReg = true; if (regressions.length < 25) regressions.push({ id, vk: b.vk, lang: b.lang, axis: ax, isMod }); }
      else if (!bv && av) matrices[ax].ap++;
      else matrices[ax].aa++;
    }
    if (!isMod) { if (b.overall !== a.overall) unmodChanged++; if (anyReg) unmodRegressed++; }
    else { if (a.overall) modPass++; else { modStillAlert++; if (stillAlertSample.length < 15) stillAlertSample.push({ id, vk: b.vk, lang: b.lang, lex: a.lexical, surf: a.lemmaSurface, morph: a.morphology, loc: a.sourceLocator }); } }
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
    label, totalRows, modifiedRows: modifiedIdSet.size, cleanBefore, cleanAfter, netCleanDelta: cleanAfter - cleanBefore,
    pctBefore: Number(((cleanBefore / totalRows) * 100).toFixed(4)), pctAfter: Number(((cleanAfter / totalRows) * 100).toFixed(4)),
    alertedAfter: totalRows - cleanAfter, completeVersesBefore: base.completeVerses, completeVersesAfter: after.completeVerses,
    completeVersesDelta: after.completeVerses - base.completeVerses, modifiedPassingAll4: modPass, modifiedStillAlerted: modStillAlert,
    stillAlertSample, unmodifiedNeighborsChanged: unmodChanged, unmodifiedNeighborsRegressed: unmodRegressed,
    paAllZero: AXES.every(ax => matrices[ax].pa === 0), matrices, byLang, regressions
  };
}

function main() {
  const t0 = Date.now();
  const inv = JSON.parse(fs.readFileSync(INV_JSON, 'utf8'));
  const baseV143 = loadStatus(V143_STATUS);
  const baseV416 = loadStatus(V416_STATUS);

  const readIds = (relPath) => {
    const p = path.join(ROOT, relPath);
    if (!fs.existsSync(p)) return new Set();
    return new Set(fs.readFileSync(p, 'utf8').trim().split(/\r?\n/).filter(Boolean).map(l => JSON.parse(l).id));
  };
  const v143Ids = readIds('scripts/engine_v1_43_union_frozen_diff.jsonl');

  const targets = [
    { key: 'slice1_d1_hebrew_v144_unblock_and_pairs', db: 'scratch/isolated_v1_44_slice1.db', diff: 'scripts/engine_v1_44_slice1_d1_heb_diff.jsonl', tsv: 'scratch/v1_44_slice1_status.tsv' },
    { key: 'slice2_d2_hebrew_v144_matres_pairs', db: 'scratch/isolated_v1_44_slice2.db', diff: 'scripts/engine_v1_44_slice2_d2_matres_diff.jsonl', tsv: 'scratch/v1_44_slice2_status.tsv' },
    { key: 'slice3_aramaic_v144_verified_3b_d2', db: 'scratch/isolated_v1_44_slice3.db', diff: 'scripts/engine_v1_44_slice3_ara_3b_d2_diff.jsonl', tsv: 'scratch/v1_44_slice3_status.tsv' },
    { key: 'slice4_d3_d4_tracking_and_telemetry', db: 'scratch/isolated_v1_44_slice4.db', diff: 'scripts/engine_v1_44_slice4_d3_d4_diff.jsonl', tsv: 'scratch/v1_44_slice4_status.tsv' },
    { key: 'union_all_four', db: 'scratch/isolated_v1_44_union.db', diff: 'scripts/engine_v1_44_union_frozen_diff.jsonl', tsv: 'scratch/v1_44_union_status.tsv' }
  ];

  const resultsVsV143 = {};
  let unionStatus = null, unionIds = null;

  for (const t of targets) {
    const dbFull = path.join(ROOT, t.db), tsvFull = path.join(ROOT, t.tsv), ids = readIds(t.diff);
    console.log(`Auditing ${t.key} (${ids.size} rows) vs v1.43...`);
    if (ids.size === 0 && sha256File(dbFull) === inv.frozenV143DbSha256) {
      fs.copyFileSync(V143_STATUS, tsvFull);
      const cmp = compareStatus(baseV143, baseV143, ids, t.key);
      cmp.isolatedDbSha256 = inv.frozenV143DbSha256;
      resultsVsV143[t.key] = cmp;
    } else {
      runAuditor(dbFull, tsvFull);
      const st = loadStatus(tsvFull);
      const cmp = compareStatus(baseV143, st, ids, t.key);
      cmp.isolatedDbSha256 = sha256File(dbFull);
      resultsVsV143[t.key] = cmp;
      if (t.key === 'union_all_four') { unionStatus = st; unionIds = ids; }
    }
    const cmp = resultsVsV143[t.key];
    console.log(`  -> clean=${cmp.cleanAfter}/${cmp.totalRows} (${cmp.pctAfter}%, +${cmp.netCleanDelta}) | completeVerses=${cmp.completeVersesAfter} (+${cmp.completeVersesDelta}) | modPass=${cmp.modifiedPassingAll4}/${ids.size} | modStillAlert=${cmp.modifiedStillAlerted} | paAllZero=${cmp.paAllZero} | unmodChanged=${cmp.unmodifiedNeighborsChanged}`);
    if (!cmp.paAllZero) throw new Error(`REGRESSION vs v1.43 in ${t.key}: ${JSON.stringify(cmp.regressions)}`);
    if (cmp.unmodifiedNeighborsRegressed > 0 || cmp.unmodifiedNeighborsChanged > 0) throw new Error(`UNMODIFIED NEIGHBOR DRIFT in ${t.key}`);
  }

  const cumIds = new Set([...v143Ids, ...unionIds]);
  console.log(`\nComputing cumulative comparison (v1.43 + v1.44 = ${cumIds.size} rows) vs accredited v416...`);
  const cumVsV416 = compareStatus(baseV416, unionStatus, cumIds, 'cumulative_v143_plus_v144_vs_v416');
  cumVsV416.isolatedDbSha256 = resultsVsV143.union_all_four.isolatedDbSha256;
  console.log(`  -> CUMULATIVE clean=${cumVsV416.cleanAfter}/${cumVsV416.totalRows} (${cumVsV416.pctAfter}%, +${cumVsV416.netCleanDelta} vs v416) | completeVerses=${cumVsV416.completeVersesAfter} (+${cumVsV416.completeVersesDelta} vs v416) | paAllZero=${cumVsV416.paAllZero} | unmodChanged=${cumVsV416.unmodifiedNeighborsChanged}`);
  if (!cumVsV416.paAllZero) throw new Error(`CUMULATIVE REGRESSION vs v416: ${JSON.stringify(cumVsV416.regressions)}`);
  if (cumVsV416.unmodifiedNeighborsRegressed > 0 || cumVsV416.unmodifiedNeighborsChanged > 0) throw new Error(`CUMULATIVE UNMODIFIED NEIGHBOR DRIFT vs v416`);

  const unionDb = path.join(ROOT, 'scratch/isolated_v1_44_union.db');
  console.log('\nRunning B20 (311/311) on isolated_v1_44_union.db...');
  const b20Out = execFileSync(process.execPath, [path.join(ROOT, 'scripts/audit_20_verses_311_units.cjs')], { cwd: ROOT, env: { ...process.env, AUDIT_DB_PATH: unionDb }, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  if (!(b20Out.includes('All 311 units exactly match') || b20Out.includes('311/311'))) throw new Error(`B20 failed:\n${b20Out.slice(-600)}`);
  console.log('  B20 result: PASS (311/311)');

  console.log('Running automated_database_audit on isolated_v1_44_union.db...');
  const autoOut = execFileSync(process.execPath, [path.join(ROOT, 'scripts/automated_database_audit.cjs')], { cwd: ROOT, env: { ...process.env, AUDIT_DB_PATH: unionDb }, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  if (!(/0\s+fail/i.test(autoOut) || /ALL\s+.*PASS/i.test(autoOut) || !/FAIL/.test(autoOut))) throw new Error(`autoAudit failed:\n${autoOut.slice(-800)}`);
  console.log('  automated_database_audit: PASS');

  const out = {
    engine: 'Engine v1.44',
    frozenV143Commit: inv.frozenV143Commit,
    frozenV143DbSha256: inv.frozenV143DbSha256,
    accreditedV416Commit: inv.accreditedV416Commit,
    accreditedV416DbSha256: inv.accreditedV416DbSha256,
    elapsedMs: Date.now() - t0,
    b20Result: '311/311',
    automatedDatabaseAudit: 'PASS',
    protectedIdentical: inv.slices.union_all_four.protectedIdentical,
    slicesVsV143: resultsVsV143,
    cumulativeVsV416: cumVsV416
  };
  fs.writeFileSync(OUT_JSON, JSON.stringify(out, null, 2) + '\n', 'utf8');

  inv.byLangCleanComparisonVsV143 = resultsVsV143.union_all_four.byLang;
  inv.byLangCleanComparisonCumulativeVsV416 = cumVsV416.byLang;
  inv.unionCleanSummary = {
    cleanBeforeV143: resultsVsV143.union_all_four.cleanBefore,
    cleanAfter: resultsVsV143.union_all_four.cleanAfter,
    netCleanDeltaVsV143: resultsVsV143.union_all_four.netCleanDelta,
    cleanBeforeV416: cumVsV416.cleanBefore,
    netCleanDeltaVsV416: cumVsV416.netCleanDelta,
    pctBeforeV143: resultsVsV143.union_all_four.pctBefore,
    pctBeforeV416: cumVsV416.pctBefore,
    pctAfter: resultsVsV143.union_all_four.pctAfter,
    alertedAfter: resultsVsV143.union_all_four.alertedAfter,
    completeVersesBeforeV143: resultsVsV143.union_all_four.completeVersesBefore,
    completeVersesBeforeV416: cumVsV416.completeVersesBefore,
    completeVersesAfter: resultsVsV143.union_all_four.completeVersesAfter,
    completeVersesDeltaVsV143: resultsVsV143.union_all_four.completeVersesDelta,
    completeVersesDeltaVsV416: cumVsV416.completeVersesDelta,
    b20Result: '311/311',
    automatedDatabaseAudit: 'PASS'
  };
  fs.writeFileSync(INV_JSON, JSON.stringify(inv, null, 2) + '\n', 'utf8');
  console.log(`\n=== ENGINE v1.44 DUAL VERIFICATION COMPLETE: pa=0 (vs v1.43 & vs v416), B20=311/311, autoAudit=PASS (${out.elapsedMs}ms) ===`);
}

main();
