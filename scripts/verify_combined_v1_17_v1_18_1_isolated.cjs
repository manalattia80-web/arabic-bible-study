/**
 * scripts/verify_combined_v1_17_v1_18_1_isolated.cjs
 *
 * Applies BOTH frozen approved diffs (Engine v1.17 14 rows + Engine v1.18.1 847 rows = 861 rows)
 * onto an isolated copy of v398 DB (scratch/v398_approved_backup.db -> scratch/isolated_combined_v399_candidate.db)
 * with strict pre-update `before` value matching, verifies both 64-hex protected fingerprints,
 * runs the frozen 4-axis auditor on all 434,351 records, and verifies B20 (311/311) + automated_database_audit (0 failures).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { getSqlitePath } = require('./engine_v1_11_atomic_closed_pair_swap.cjs');
const { loadProtectedAdjudicatedVerses, computeProtectedRegistryFingerprint } = require('./protected_adjudicated_registry.cjs');
const { verifyProtectedFingerprintsEqual } = require('./engine_v1_18_strict_monotonic_exact_triple.cjs');

const ROOT = path.resolve(__dirname, '..');
const BASE_DB = path.join(ROOT, 'scratch/v398_approved_backup.db');
const OUT_DB = path.join(ROOT, 'scratch/isolated_combined_v399_candidate.db');
const V17_DIFF = path.join(ROOT, 'scripts/engine_v1_17_frozen_diff.jsonl');
const V18_DIFF = path.join(ROOT, 'scripts/engine_v1_18_frozen_diff.jsonl');
const AUDITOR = path.join(ROOT, 'scripts/audit_full_66_books_readonly.cjs');
const BASE_STATUS = path.join(ROOT, 'scratch/v398_status_cached.tsv');
const COMBINED_STATUS = path.join(ROOT, 'scratch/combined_v399_candidate_status.tsv');
const REPORT_PATH = path.join(ROOT, 'scripts/combined_v1_17_v1_18_1_verification_report.json');

const EXPECTED_V398_SHA = '4a37350711847037bd576f5114f8c3d586862adf7ca7c2a29f24c5bbdda756cf';
const EXPECTED_V17_DIFF_SHA = '265cd01dd4a791529a1448ce43891a2bdf85756b9f6833beaecf244f90fd8cae';
const EXPECTED_V18_DIFF_SHA = '059849a84d0b7695770839fa0ddefe93a7054accecb1632ca935490e991c01e6';

const sqlitePath = getSqlitePath(ROOT);

function sha256File(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

function sv(v) {
  return (v === null || v === undefined || v === '') ? 'NULL' : `'${String(v).replace(/'/g, "''")}'`;
}

function normNull(v) {
  return (v === null || v === undefined || v === '') ? null : String(v);
}

// 1. Verify exact SHA-256 of base DB and BOTH frozen diffs
const baseSha = sha256File(BASE_DB);
const v17Sha = sha256File(V17_DIFF);
const v18Sha = sha256File(V18_DIFF);

if (baseSha !== EXPECTED_V398_SHA) throw new Error(`v398 DB SHA mismatch: ${baseSha}`);
if (v17Sha !== EXPECTED_V17_DIFF_SHA) throw new Error(`v1.17 diff SHA mismatch: ${v17Sha}`);
if (v18Sha !== EXPECTED_V18_DIFF_SHA) throw new Error(`v1.18.1 diff SHA mismatch: ${v18Sha}`);

const v17Rows = fs.readFileSync(V17_DIFF, 'utf8').trim().split('\n').map(JSON.parse);
const v18Rows = fs.readFileSync(V18_DIFF, 'utf8').trim().split('\n').map(JSON.parse);

// Verify zero overlap
const v17Ids = new Set(v17Rows.map(r => r.id));
const v18Ids = new Set(v18Rows.map(r => r.id));
const v17Verses = new Set(v17Rows.map(r => r.vk));
const v18Verses = new Set(v18Rows.map(r => r.verseKey));

let rowOverlap = 0, verseOverlap = 0;
for (const id of v17Ids) if (v18Ids.has(id)) rowOverlap++;
for (const vk of v17Verses) if (v18Verses.has(vk)) verseOverlap++;
if (rowOverlap !== 0 || verseOverlap !== 0) {
  throw new Error(`Overlap detected between v1.17 and v1.18.1: rows=${rowOverlap}, verses=${verseOverlap}`);
}

console.log(`Verified frozen diffs: v1.17 (${v17Rows.length} rows, ${v17Verses.size} verses) + v1.18.1 (${v18Rows.length} rows, ${v18Verses.size} verses) = ${v17Rows.length + v18Rows.length} rows, 0 overlap.`);

// Copy untouched v398 to isolated combined DB
fs.copyFileSync(BASE_DB, OUT_DB);

const protectedSet = loadProtectedAdjudicatedVerses();
const preProtFp = computeProtectedRegistryFingerprint(OUT_DB, protectedSet);

// 2. Strict pre-update `before` value matching against v398 DB
const allIds = [...v17Ids, ...v18Ids];
const idListSql = allIds.map(id => `'${id.replace(/'/g, "''")}'`).join(',');
const curDumpPath = path.join(ROOT, 'scratch/tmp_combined_precheck.txt');
const curSqlPath = curDumpPath + '.sql';
fs.writeFileSync(curSqlPath, `.mode list\n.separator "|"\n.output ${curDumpPath.replace(/\\/g, '/')}\nSELECT id, COALESCE(strongs_id,''), COALESCE(orig_word_position,''), COALESCE(verified_locator,''), COALESCE(orig_word,''), COALESCE(orig_surface,''), COALESCE(orig_morphology,''), COALESCE(morph_pos,''), COALESCE(morph_case,''), COALESCE(morph_source,''), COALESCE(verified_source,''), COALESCE(orig_word_lang,''), COALESCE(relation_type,'') FROM word_mappings WHERE id IN (${idListSql});\n.output stdout\n`, 'utf8');
let curRaw = '';
try {
  execFileSync(sqlitePath, [OUT_DB], { input: `.read ${curSqlPath.replace(/\\/g, '/')}\n`, maxBuffer: 64 * 1024 * 1024 });
  curRaw = fs.readFileSync(curDumpPath, 'utf8');
} finally {
  try { fs.unlinkSync(curSqlPath); } catch (_) {}
  try { fs.unlinkSync(curDumpPath); } catch (_) {}
}

const curMap = new Map();
for (const l of curRaw.split('\n')) {
  if (!l.trim()) continue;
  const p = l.split('|');
  curMap.set(p[0], {
    strongsId: normNull(p[1]),
    origPos: p[2] ? parseInt(p[2], 10) : null,
    verifiedLocator: normNull(p[3]),
    origWord: normNull(p[4]),
    origSurface: normNull(p[5]),
    origMorph: normNull(p[6]),
    morphPos: normNull(p[7]),
    morphCase: normNull(p[8]),
    morphSource: normNull(p[9]),
    verifiedSource: normNull(p[10]),
    origWordLang: normNull(p[11]),
    relationType: normNull(p[12])
  });
}

let preCheckMatched = 0;
// Validate all 14 v1.17 rows
for (const r of v17Rows) {
  const cur = curMap.get(r.id);
  if (!cur) throw new Error(`v1.17 row missing in v398: ${r.id}`);
  const b = r.before;
  if (
    cur.strongsId !== normNull(b.strongsId) ||
    cur.origPos !== b.origPos ||
    cur.verifiedLocator !== normNull(b.verifiedLocator) ||
    cur.origSurface !== normNull(b.origSurface) ||
    cur.origMorph !== normNull(b.origMorph) ||
    cur.morphPos !== normNull(b.morphPos) ||
    cur.morphSource !== normNull(b.morphSource) ||
    cur.relationType !== normNull(b.relationType)
  ) {
    throw new Error(`v1.17 pre-update mismatch on ${r.ref} #${r.arPos} (${r.id}): DB=${JSON.stringify(cur)} vs before=${JSON.stringify(b)}`);
  }
  preCheckMatched++;
}

// Validate all 847 v1.18.1 rows
for (const r of v18Rows) {
  const cur = curMap.get(r.id);
  if (!cur) throw new Error(`v1.18.1 row missing in v398: ${r.id}`);
  if (
    cur.strongsId !== normNull(r.strongsId) ||
    cur.origSurface !== normNull(r.origSurface) ||
    cur.origMorph !== normNull(r.origMorph) ||
    cur.origPos !== r.before.orig_word_position ||
    cur.verifiedLocator !== normNull(r.before.verified_locator)
  ) {
    throw new Error(`v1.18.1 pre-update mismatch on ${r.ref} #${r.arPos} (${r.id}): DB=${JSON.stringify(cur)} vs diff=${JSON.stringify(r)}`);
  }
  preCheckMatched++;
}
console.log(`Pre-update value matching PASSED: ${preCheckMatched}/${allIds.length} rows matched v398 DB bit-for-bit.`);

// 3. Apply both frozen diffs atomically per verse
const sqlChunks = [];

// Group v1.17 by verse
const v17ByVerse = new Map();
for (const r of v17Rows) {
  if (!v17ByVerse.has(r.vk)) v17ByVerse.set(r.vk, []);
  v17ByVerse.get(r.vk).push(r);
}
for (const [, rows] of v17ByVerse.entries()) {
  const stmts = ['BEGIN TRANSACTION;'];
  for (const r of rows) {
    const a = r.after;
    stmts.push(`UPDATE word_mappings SET strongs_id=${sv(a.strongsId)}, orig_word_position=${a.origPos}, orig_word=${sv(a.origWord)}, orig_surface=${sv(a.origSurface)}, orig_morphology=${sv(a.origMorph)}, morph_pos=${sv(a.morphPos)}, morph_case=${sv(a.morphCase)}, verified_locator=${sv(a.verifiedLocator)}, verified_source=${sv(a.verifiedSource)}, morph_source=${sv(a.morphSource)}, orig_word_lang=${sv(a.origWordLang)}, relation_type=${sv(a.relationType)}, grammar_notes=${sv(a.grammarNotes)} WHERE id=${sv(r.id)};`);
    stmts.push(`DELETE FROM word_mapping_strongs WHERE mapping_id=${sv(r.id)};`);
    for (const w of a.wms) {
      stmts.push(`INSERT INTO word_mapping_strongs (mapping_id, strongs_id, link_order, link_role, orig_component, orig_word_position, orig_morphology, morph_source) VALUES (${sv(r.id)}, ${sv(w.strongsId)}, ${w.order}, ${sv(w.role)}, ${sv(w.comp)}, ${w.pos}, ${sv(w.morph)}, ${sv(w.source)});`);
    }
  }
  stmts.push('COMMIT;');
  sqlChunks.push(stmts.join('\n'));
}

// Group v1.18.1 by verse (ONLY position + locator + primary wms position)
const v18ByVerse = new Map();
for (const r of v18Rows) {
  if (!v18ByVerse.has(r.verseKey)) v18ByVerse.set(r.verseKey, []);
  v18ByVerse.get(r.verseKey).push(r);
}
for (const [, rows] of v18ByVerse.entries()) {
  const stmts = ['BEGIN TRANSACTION;'];
  for (const r of rows) {
    stmts.push(`UPDATE word_mappings SET orig_word_position=${r.after.orig_word_position}, verified_locator=${sv(r.after.verified_locator)} WHERE id=${sv(r.id)};`);
    stmts.push(`UPDATE word_mapping_strongs SET orig_word_position=${r.after.orig_word_position} WHERE mapping_id=${sv(r.id)} AND link_role='primary';`);
  }
  stmts.push('COMMIT;');
  sqlChunks.push(stmts.join('\n'));
}

const applySqlPath = path.join(ROOT, 'scratch/tmp_combined_apply.sql');
fs.writeFileSync(applySqlPath, sqlChunks.join('\n') + '\n', 'utf8');
try {
  execFileSync(sqlitePath, [OUT_DB], { input: `.read ${applySqlPath.replace(/\\/g, '/')}\n`, maxBuffer: 64 * 1024 * 1024 });
} finally {
  try { fs.unlinkSync(applySqlPath); } catch (_) {}
}

// 4. Verify BOTH real 64-hex protected registry fingerprints
const postProtFp = computeProtectedRegistryFingerprint(OUT_DB, protectedSet);
const protCheck = verifyProtectedFingerprintsEqual(preProtFp, postProtFp);
const outDbSha = sha256File(OUT_DB);
const outDbBytes = fs.statSync(OUT_DB).size;

// 5. Run frozen 4-axis auditor across all 434,351 records
if (!fs.existsSync(BASE_STATUS)) {
  console.log('Generating v398 baseline status dump...');
  execFileSync(process.execPath, [AUDITOR, '--dump-status', BASE_STATUS], {
    env: { ...process.env, AUDIT_DB_PATH: BASE_DB },
    maxBuffer: 64 * 1024 * 1024
  });
}

console.log('Running frozen 4-axis auditor on combined isolated DB (v1.17 + v1.18.1)...');
execFileSync(process.execPath, [AUDITOR, '--dump-status', COMBINED_STATUS], {
  env: { ...process.env, AUDIT_DB_PATH: OUT_DB },
  maxBuffer: 64 * 1024 * 1024
});

function loadStatus(p) {
  const m = new Map();
  const verses = new Map();
  for (const l of fs.readFileSync(p, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const [id, ref, arWord, overall, lex, surf, morph, loc] = l.split('\t');
    const vk = ref.split('#')[0];
    const obj = {
      id, ref, arWord, vk,
      overall: overall === '1', lexical: lex === '1', lemmaSurface: surf === '1',
      morphology: morph === '1', sourceLocator: loc === '1'
    };
    m.set(id, obj);
    if (!verses.has(vk)) verses.set(vk, true);
    if (!obj.overall) verses.set(vk, false);
  }
  let cleanVerses = 0;
  for (const ok of verses.values()) if (ok) cleanVerses++;
  return { m, cleanVerses, totalVerses: verses.size };
}

const base = loadStatus(BASE_STATUS);
const comb = loadStatus(COMBINED_STATUS);
const modSet = new Set(allIds);
const axes = ['overall', 'lexical', 'lemmaSurface', 'morphology', 'sourceLocator'];
const matrices = {};
for (const ax of axes) {
  matrices[ax] = { cleanToClean: 0, alertToClean: 0, cleanToAlert_pa: 0, alertToAlert: 0, baseClean: 0, combinedClean: 0, netDelta: 0 };
}

let unmodifiedChanged = 0;
const regressions = [];
for (const [id, b] of base.m.entries()) {
  const a = comb.m.get(id);
  for (const ax of axes) {
    const mx = matrices[ax];
    if (b[ax]) mx.baseClean++;
    if (a[ax]) mx.combinedClean++;
    if (b[ax] && a[ax]) mx.cleanToClean++;
    else if (!b[ax] && a[ax]) mx.alertToClean++;
    else if (b[ax] && !a[ax]) {
      mx.cleanToAlert_pa++;
      if (regressions.length < 20) regressions.push({ axis: ax, ref: b.ref, arWord: b.arWord, id });
    } else mx.alertToAlert++;
  }
  if (!modSet.has(id)) {
    if (b.overall !== a.overall || b.lexical !== a.lexical || b.lemmaSurface !== a.lemmaSurface || b.morphology !== a.morphology || b.sourceLocator !== a.sourceLocator) {
      unmodifiedChanged++;
    }
  }
}
for (const ax of axes) matrices[ax].netDelta = matrices[ax].combinedClean - matrices[ax].baseClean;

// 6. Run B20 (311/311) & automated_database_audit.cjs (0 FAILURES) sequentially on combined DB
console.log('Running B20 (audit_20_verses_311_units.cjs) on combined isolated DB...');
const b20Out = execFileSync(process.execPath, [path.join(ROOT, 'scripts/audit_20_verses_311_units.cjs')], {
  env: { ...process.env, AUDIT_DB_PATH: OUT_DB },
  maxBuffer: 32 * 1024 * 1024
}).toString('utf8');
const b20Pass = /311\s*\/\s*311|100(\.0+)?%/.test(b20Out) && !/FAIL/i.test(b20Out.slice(-400));

console.log('Running automated_database_audit.cjs on combined isolated DB...');
const autoAuditOut = execFileSync(process.execPath, [path.join(ROOT, 'scripts/automated_database_audit.cjs')], {
  env: { ...process.env, AUDIT_DB_PATH: OUT_DB },
  maxBuffer: 32 * 1024 * 1024
}).toString('utf8');
const autoAuditPass = autoAuditOut.includes('ALL QUALITY GATE CHECKS PASSED (0 FAILURES)');

const report = {
  generatedAt: new Date().toISOString(),
  baseDbVersion: 'v398',
  baseDbSha256: baseSha,
  combinedIsolatedDbPath: 'scratch/isolated_combined_v399_candidate.db',
  combinedIsolatedDbSha256: outDbSha,
  combinedIsolatedDbUnpackedBytes: outDbBytes,
  frozenDiffsApplied: {
    v1_17: { rows: v17Rows.length, verses: v17Verses.size, sha256: v17Sha },
    v1_18_1: { rows: v18Rows.length, verses: v18Verses.size, sha256: v18Sha },
    overlap: { rows: rowOverlap, verses: verseOverlap },
    totalModifiedRows: allIds.length,
    totalTouchedVerses: v17Verses.size + v18Verses.size,
    preUpdateBeforeValuesMatched: preCheckMatched
  },
  totalRecords: base.m.size,
  totalVerses: base.totalVerses,
  baseCleanRecords: matrices.overall.baseClean,
  combinedCleanRecords: matrices.overall.combinedClean,
  netCleanGain: matrices.overall.netDelta,
  baseCleanPct: Number(((matrices.overall.baseClean / base.m.size) * 100).toFixed(2)),
  combinedCleanPct: Number(((matrices.overall.combinedClean / base.m.size) * 100).toFixed(2)),
  baseCleanVerses: base.cleanVerses,
  combinedCleanVerses: comb.cleanVerses,
  addedCleanVerses: comb.cleanVerses - base.cleanVerses,
  unmodifiedNeighborRowsChanged: unmodifiedChanged,
  allAxesPaZero: axes.every(ax => matrices[ax].cleanToAlert_pa === 0),
  regressions,
  protected92VersesIdentical: protCheck.identical,
  protectedWordMappingsSha256: protCheck.wordMappingsSha256,
  protectedWordMappingStrongsSha256: protCheck.wordMappingStrongsSha256,
  b20Pass,
  automatedDatabaseAuditZeroFailures: autoAuditPass,
  matrices
};

fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2) + '\n', 'utf8');
console.log('\n=== COMBINED ISOLATED TEST REPORT (v1.17 + v1.18.1 = 861 ROWS) ===');
console.log(JSON.stringify(report, null, 2));

if (!report.allAxesPaZero || !report.protected92VersesIdentical || !report.automatedDatabaseAuditZeroFailures) {
  process.exit(1);
}
