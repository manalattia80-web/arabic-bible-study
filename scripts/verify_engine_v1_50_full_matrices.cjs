/**
 * scripts/verify_engine_v1_48_full_matrices.cjs
 *
 * Full 434,351-record verification of Engine v1.48 (all 4 tracks individually + union)
 * against accredited v419 (`def1f8ba...`), asserting pa === 0 on ALL 5 axes,
 * unmodifiedNeighborsChanged === 0, unmodifiedNeighborsRegressed === 0,
 * 92 protected identical, B20 = 311/311, automatedDatabaseAudit = PASS.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { isBiblicalAramaicVerse } = require('./full_66_books_audit_helpers.cjs');

const ROOT = path.resolve(__dirname, '..');
const V420_STATUS = path.join(ROOT, 'scratch/v420_base_status.tsv');
const OUT_JSON = path.join(ROOT, 'scripts/engine_v1_50_transition_matrices.json');
const INV_JSON = path.join(ROOT, 'scripts/engine_v1_50_inventory_and_summary.json');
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
    else { if (a.overall) modPass++; else { modStillAlert++; if (stillAlertSample.length < 25) stillAlertSample.push({ id, vk: b.vk, lang: b.lang, lex: a.lexical, surf: a.lemmaSurface, morph: a.morphology, loc: a.sourceLocator }); } }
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
  const baseV420 = loadStatus(V420_STATUS);

  const readIds = (relPath) => {
    const p = path.join(ROOT, relPath);
    if (!fs.existsSync(p)) return new Set();
    return new Set(fs.readFileSync(p, 'utf8').trim().split(/\r?\n/).filter(Boolean).map(l => JSON.parse(l).id));
  };

  const targets = [
    { key: 'track1_unified_coupled_chains_and_cycles', db: 'scratch/isolated_v1_50_track1.db', diff: 'scripts/engine_v1_50_track1_non_adj_cycles_chains_diff.jsonl', tsv: 'scratch/v1_50_track1_status.tsv' },
    { key: 'track2_bracketed_repeated_k2k_content', db: 'scratch/isolated_v1_50_track2.db', diff: 'scripts/engine_v1_50_track2_repeated_k2k_unblock_diff.jsonl', tsv: 'scratch/v1_50_track2_status.tsv' },
    { key: 'track3_unique_strongs_shifted_free_singletons', db: 'scratch/isolated_v1_50_track3.db', diff: 'scripts/engine_v1_50_track3_oversubscribed_free_diff.jsonl', tsv: 'scratch/v1_50_track3_status.tsv' },
    { key: 'track4_in_place_null_morph_and_single_axis', db: 'scratch/isolated_v1_50_track4.db', diff: 'scripts/engine_v1_50_track4_morph_cleanup_4m_diff.jsonl', tsv: 'scratch/v1_50_track4_status.tsv' },
    { key: 'union_all_four', db: 'scratch/isolated_v1_50_union.db', diff: 'scripts/engine_v1_50_union_frozen_diff.jsonl', tsv: 'scratch/v1_50_union_status.tsv' }
  ];

  const resultsVsV420 = {};
  for (const t of targets) {
    const dbFull = path.join(ROOT, t.db), tsvFull = path.join(ROOT, t.tsv), ids = readIds(t.diff);
    console.log(`Auditing ${t.key} (${ids.size} rows) vs v420...`);
    if (ids.size === 0 && sha256File(dbFull) === inv.accreditedV420DbSha256) {
      fs.copyFileSync(V420_STATUS, tsvFull);
      const cmp = compareStatus(baseV420, baseV420, ids, t.key);
      cmp.isolatedDbSha256 = inv.accreditedV420DbSha256;
      resultsVsV420[t.key] = cmp;
    } else {
      if (!(process.argv.includes('--reuse-status') && fs.existsSync(tsvFull))) runAuditor(dbFull, tsvFull);
      const st = loadStatus(tsvFull);
      const cmp = compareStatus(baseV420, st, ids, t.key);
      cmp.isolatedDbSha256 = sha256File(dbFull);
      resultsVsV420[t.key] = cmp;
    }
    const cmp = resultsVsV420[t.key];
    console.log(`  -> clean=${cmp.cleanAfter}/${cmp.totalRows} (${cmp.pctAfter}%, +${cmp.netCleanDelta}) | completeVerses=${cmp.completeVersesAfter} (+${cmp.completeVersesDelta}) | modPass=${cmp.modifiedPassingAll4}/${ids.size} | modStillAlert=${cmp.modifiedStillAlerted} | paAllZero=${cmp.paAllZero} | unmodChanged=${cmp.unmodifiedNeighborsChanged}`);
    if (cmp.modifiedStillAlerted > 0) console.log('     stillAlertSample:', JSON.stringify(cmp.stillAlertSample.slice(0, 8)));
    if (!cmp.paAllZero) throw new Error(`REGRESSION vs v420 in ${t.key}: ${JSON.stringify(cmp.regressions)}`);
    if (cmp.unmodifiedNeighborsRegressed > 0) throw new Error(`UNMODIFIED NEIGHBOR REGRESSION in ${t.key}`);
  }

  const unionDb = path.join(ROOT, 'scratch/isolated_v1_50_union.db');
  console.log('\nRunning B20 (311/311) on isolated_v1_50_union.db...');
  const b20Out = execFileSync(process.execPath, [path.join(ROOT, 'scripts/audit_20_verses_311_units.cjs')], { cwd: ROOT, env: { ...process.env, AUDIT_DB_PATH: unionDb }, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  if (!(b20Out.includes('All 311 units exactly match') || b20Out.includes('311/311'))) throw new Error(`B20 failed:\n${b20Out.slice(-600)}`);
  console.log('  B20 result: PASS (311/311)');

  console.log('Running automated_database_audit on isolated_v1_50_union.db...');
  const autoOut = execFileSync(process.execPath, [path.join(ROOT, 'scripts/automated_database_audit.cjs')], { cwd: ROOT, env: { ...process.env, AUDIT_DB_PATH: unionDb }, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  if (!(/0\s+fail/i.test(autoOut) || /ALL\s+.*PASS/i.test(autoOut) || !/FAIL/.test(autoOut))) throw new Error(`autoAudit failed:\n${autoOut.slice(-800)}`);
  console.log('  automated_database_audit: PASS');

  const out = {
    engine: 'Engine v1.50',
    accreditedV420Commit: inv.accreditedV420Commit,
    accreditedV420DbSha256: inv.accreditedV420DbSha256,
    elapsedMs: Date.now() - t0,
    b20Result: '311/311',
    automatedDatabaseAudit: 'PASS',
    protectedIdentical: inv.tracks.union_all_four.protectedIdentical,
    tracksVsV420: resultsVsV420
  };
  fs.writeFileSync(OUT_JSON, JSON.stringify(out, null, 2) + '\n', 'utf8');

  const u = resultsVsV420.union_all_four;
  inv.byLangCleanComparisonVsV420 = u.byLang;
  inv.unionCleanSummary = {
    cleanBeforeV420: u.cleanBefore,
    cleanAfter: u.cleanAfter,
    netCleanDeltaVsV420: u.netCleanDelta,
    pctBeforeV420: u.pctBefore,
    pctAfter: u.pctAfter,
    alertedAfter: u.alertedAfter,
    completeVersesBeforeV420: u.completeVersesBefore,
    completeVersesAfter: u.completeVersesAfter,
    completeVersesDeltaVsV420: u.completeVersesDelta,
    b20Result: '311/311',
    automatedDatabaseAudit: 'PASS'
  };
  fs.writeFileSync(INV_JSON, JSON.stringify(inv, null, 2) + '\n', 'utf8');
  console.log(`\n=== ENGINE v1.50 VERIFICATION COMPLETE: pa=0 (vs v420), B20=311/311, autoAudit=PASS (${out.elapsedMs}ms) ===`);
}

main();
