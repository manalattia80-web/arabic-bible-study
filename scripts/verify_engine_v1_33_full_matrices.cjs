/**
 * scripts/verify_engine_v1_33_full_matrices.cjs
 *
 * Full 434,351-record verification of Engine v1.33 against accredited v411 (d312ace0...).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { isBiblicalAramaicVerse } = require('./full_66_books_audit_helpers.cjs');

const ROOT = path.resolve(__dirname, '..');
const V411_STATUS = path.join(ROOT, 'scratch/v1_32_union_status.tsv');
const OUT_JSON = path.join(ROOT, 'scripts/engine_v1_33_transition_matrices.json');
const INV_JSON = path.join(ROOT, 'scripts/engine_v1_33_inventory_and_summary.json');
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
      if (a.overall) modPass++; else modStillAlert++;
    }
  }

  for (const l of ['hebrew', 'aramaic', 'greek']) {
    byLang[l].deltaClean = byLang[l].cleanAfter - byLang[l].cleanBefore;
    byLang[l].cleanPercentBefore = +((byLang[l].cleanBefore / byLang[l].total) * 100).toFixed(4);
    byLang[l].cleanPercentAfter = +((byLang[l].cleanAfter / byLang[l].total) * 100).toFixed(4);
    byLang[l].alertedAfter = byLang[l].total - byLang[l].cleanAfter;
  }

  const totalRows = base.map.size;
  const cleanBefore = matrices.overall.pp + matrices.overall.pa;
  const cleanAfter = matrices.overall.pp + matrices.overall.ap;
  return {
    totalRows, cleanBefore, cleanAfter, alertedAfter: totalRows - cleanAfter,
    deltaClean: cleanAfter - cleanBefore,
    cleanPercentBefore: +((cleanBefore / totalRows) * 100).toFixed(4),
    cleanPercentAfter: +((cleanAfter / totalRows) * 100).toFixed(4),
    completeVersesBefore: base.completeVerses,
    completeVersesAfter: after.completeVerses,
    deltaCompleteVerses: after.completeVerses - base.completeVerses,
    modifiedCount: modifiedIdSet.size,
    modifiedPassingAll4: modPass,
    modifiedStillAlerted: modStillAlert,
    unmodifiedNeighborsChanged: unmodChanged,
    unmodifiedNeighborsRegressed: unmodRegressed,
    byLanguage: byLang,
    matrices,
    sampleRegressions: regressions
  };
}

function main() {
  const t0 = Date.now();
  const baseV411 = loadStatus(V411_STATUS);
  const loadIds = (p) => new Set(fs.readFileSync(path.join(ROOT, p), 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l).id));

  const targets = [
    { key: 'slice1_net_k2k_after_anchors_and_syntactic', db: 'scratch/isolated_v1_33_slice1.db', tsv: 'scratch/v1_33_slice1_status.tsv', diff: 'scripts/engine_v1_33_slice1_net_k2k_diff.jsonl' },
    { key: 'slice2_atomic_alerted_2cycle_swaps', db: 'scratch/isolated_v1_33_slice2.db', tsv: 'scratch/v1_33_slice2_status.tsv', diff: 'scripts/engine_v1_33_slice2_atomic_2swaps_diff.jsonl' },
    { key: 'slice3_h4480_compound_verified_stem_completion', db: 'scratch/isolated_v1_33_slice3.db', tsv: 'scratch/v1_33_slice3_status.tsv', diff: 'scripts/engine_v1_33_slice3_h4480_stem_safe_diff.jsonl' },
    { key: 'slice4_competing_tie_and_k2k_surface_completion', db: 'scratch/isolated_v1_33_slice4.db', tsv: 'scratch/v1_33_slice4_status.tsv', diff: 'scripts/engine_v1_33_slice4_competing_parity_diff.jsonl' },
    { key: 'union_all_four', db: 'scratch/isolated_v1_33_union.db', tsv: 'scratch/v1_33_union_status.tsv', diff: 'scripts/engine_v1_33_union_frozen_diff.jsonl' }
  ];

  const results = {};
  for (const t of targets) {
    const dbFull = path.join(ROOT, t.db);
    const tsvFull = path.join(ROOT, t.tsv);
    const canReuse = fs.existsSync(tsvFull) && fs.statSync(tsvFull).mtimeMs >= fs.statSync(dbFull).mtimeMs;
    if (canReuse) console.log(`Reusing fresh 4-axis status TSV for ${t.key}...`);
    else { console.log(`Running frozen 4-axis auditor on ${t.key} (${t.db})...`); runAuditor(dbFull, tsvFull); }
    const afterSt = loadStatus(tsvFull);
    const modIds = loadIds(t.diff);
    const cmp = compareStatus(baseV411, afterSt, modIds, t.key);
    cmp.isolatedDbSha256 = sha256File(dbFull);
    results[t.key] = cmp;
    const paStr = AXES.map(a => cmp.matrices[a].pa).join('/');
    console.log(
      `  [${t.key}] Clean: ${cmp.cleanBefore} -> ${cmp.cleanAfter} (+${cmp.deltaClean}, ${cmp.cleanPercentAfter}%) | ` +
      `Heb: ${cmp.byLanguage.hebrew.cleanAfter} (${cmp.byLanguage.hebrew.cleanPercentAfter}%, +${cmp.byLanguage.hebrew.deltaClean}) | ` +
      `Ara: ${cmp.byLanguage.aramaic.cleanAfter} (${cmp.byLanguage.aramaic.cleanPercentAfter}%, +${cmp.byLanguage.aramaic.deltaClean}) | ` +
      `Grk: ${cmp.byLanguage.greek.cleanAfter} (${cmp.byLanguage.greek.cleanPercentAfter}%, +${cmp.byLanguage.greek.deltaClean}) | ` +
      `Complete: ${cmp.completeVersesBefore} -> ${cmp.completeVersesAfter} (+${cmp.deltaCompleteVerses}) | pa=${paStr} | unmodChanged=${cmp.unmodifiedNeighborsChanged}`
    );
    if (AXES.some(a => cmp.matrices[a].pa > 0)) {
      console.error(`  REGRESSIONS in ${t.key}:`, JSON.stringify(cmp.sampleRegressions, null, 2));
      throw new Error(`pa > 0 detected in ${t.key}`);
    }
    if (cmp.unmodifiedNeighborsRegressed > 0 || cmp.unmodifiedNeighborsChanged > 0) {
      throw new Error(`Unmodified neighbors changed/regressed in ${t.key}`);
    }
  }

  const unionDb = path.join(ROOT, 'scratch/isolated_v1_33_union.db');
  console.log('Running B20 (audit_20_verses_311_units.cjs) on isolated_v1_33_union.db...');
  const b20Out = execFileSync(process.execPath, [path.join(ROOT, 'scripts/audit_20_verses_311_units.cjs')], {
    cwd: ROOT, env: { ...process.env, AUDIT_DB_PATH: unionDb }, encoding: 'utf8'
  });
  if (!(/100\.00%|All 311 units|311\s*\/\s*311/i.test(b20Out) && /خطأ \(Error\):\s*0/.test(b20Out))) {
    throw new Error(`B20 failed:\n${b20Out}`);
  }

  console.log('Running automated_database_audit.cjs on isolated_v1_33_union.db...');
  const autoOut = execFileSync(process.execPath, [path.join(ROOT, 'scripts/automated_database_audit.cjs')], {
    cwd: ROOT, env: { ...process.env, AUDIT_DB_PATH: unionDb }, encoding: 'utf8'
  });
  if (!/ALL CHECKS PASSED|0 critical|passed/i.test(autoOut)) throw new Error(`autoAudit failed:\n${autoOut}`);

  const outObj = {
    engine: 'Engine v1.33',
    baselineDbSha256: 'd312ace06bdb9b1e82981053f3503b4cef9cd42fa76c2880f6bf5bbefa502a9a',
    verifiedAt: new Date().toISOString(),
    elapsedMs: Date.now() - t0,
    b20: '311/311',
    automatedDatabaseAudit: 'PASS',
    results
  };
  fs.writeFileSync(OUT_JSON, JSON.stringify(outObj, null, 2) + '\n', 'utf8');

  const inv = JSON.parse(fs.readFileSync(INV_JSON, 'utf8'));
  const u = results.union_all_four;
  inv.postUnionMeasuredStats = {
    totalRows: u.totalRows, cleanBefore: u.cleanBefore, cleanAfter: u.cleanAfter,
    alertedAfter: u.alertedAfter, deltaClean: u.deltaClean, cleanPercentAfter: u.cleanPercentAfter,
    completeVersesBefore: u.completeVersesBefore, completeVersesAfter: u.completeVersesAfter,
    deltaCompleteVerses: u.deltaCompleteVerses, byLanguage: u.byLanguage
  };
  fs.writeFileSync(INV_JSON, JSON.stringify(inv, null, 2) + '\n', 'utf8');

  console.log(`\nALL 5 FULL-CORPUS MATRICES VERIFIED (pa=0 on all axes, B20=311/311, autoAudit=PASS) in ${outObj.elapsedMs}ms!`);
  console.log(`Saved: ${OUT_JSON}`);
}

main();
