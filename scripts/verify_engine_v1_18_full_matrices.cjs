/**
 * scripts/verify_engine_v1_18_full_matrices.cjs
 *
 * Independent full-corpus (434,351 records / 31,102 verses) transition matrix
 * verifier comparing untouched v398 DB vs isolated Engine v1.18 DB under the
 * frozen 4-axis contextual validator.
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { loadProtectedAdjudicatedVerses, computeProtectedRegistryFingerprint } = require('./protected_adjudicated_registry.cjs');
const { verifyProtectedFingerprintsEqual } = require('./engine_v1_18_strict_monotonic_exact_triple.cjs');

const ROOT = path.resolve(__dirname, '..');
const BASE_DB = path.join(ROOT, 'scratch/v398_approved_backup.db');
const V18_DB = path.join(ROOT, 'scratch/isolated_full_66books_engine_v1_18.db');
const AUDITOR = path.join(ROOT, 'scripts/audit_full_66_books_readonly.cjs');
const BASE_STATUS = path.join(ROOT, 'scratch/v398_status_cached.tsv');
const V18_STATUS = path.join(ROOT, 'scratch/v18_status_isolated.tsv');
const REPORT_PATH = path.join(ROOT, 'scripts/engine_v1_18_transition_matrices.json');

if (!fs.existsSync(BASE_STATUS)) {
  console.log('Running frozen auditor on v398 baseline...');
  execFileSync(process.execPath, [AUDITOR, '--dump-status', BASE_STATUS], {
    env: { ...process.env, AUDIT_DB_PATH: BASE_DB },
    maxBuffer: 64 * 1024 * 1024
  });
}

console.log('Running frozen auditor on isolated Engine v1.18 DB...');
const v18AuditOut = execFileSync(process.execPath, [AUDITOR, '--dump-status', V18_STATUS], {
  env: { ...process.env, AUDIT_DB_PATH: V18_DB },
  maxBuffer: 64 * 1024 * 1024
}).toString('utf8');

function loadStatus(p) {
  const m = new Map();
  const verses = new Map();
  for (const l of fs.readFileSync(p, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const [id, ref, arWord, overall, lex, surf, morph, loc] = l.split('\t');
    const vk = ref.split('#')[0];
    const obj = {
      id, ref, arWord, vk,
      overall: overall === '1',
      lexical: lex === '1',
      lemmaSurface: surf === '1',
      morphology: morph === '1',
      sourceLocator: loc === '1'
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
const v18 = loadStatus(V18_STATUS);

const axes = ['overall', 'lexical', 'lemmaSurface', 'morphology', 'sourceLocator'];
const matrices = {};
for (const ax of axes) {
  matrices[ax] = { cleanToClean: 0, alertToClean: 0, cleanToAlert_pa: 0, alertToAlert: 0, baseClean: 0, v18Clean: 0, netDelta: 0 };
}

const regressions = [];
const diffSet = new Set();
for (const l of fs.readFileSync(path.join(ROOT, 'scripts/engine_v1_18_frozen_diff.jsonl'), 'utf8').split('\n')) {
  if (!l.trim()) continue;
  diffSet.add(JSON.parse(l).id);
}

let modifiedAlertToClean = 0;
let modifiedStillAlert = 0;
const modifiedStillAlertSamples = [];
let unmodifiedChanged = 0;

for (const [id, b] of base.m.entries()) {
  const a = v18.m.get(id);
  if (!a) throw new Error(`Missing record in v18: ${id}`);
  for (const ax of axes) {
    const mx = matrices[ax];
    if (b[ax]) mx.baseClean++;
    if (a[ax]) mx.v18Clean++;
    if (b[ax] && a[ax]) mx.cleanToClean++;
    else if (!b[ax] && a[ax]) mx.alertToClean++;
    else if (b[ax] && !a[ax]) {
      mx.cleanToAlert_pa++;
      if (regressions.length < 20) regressions.push({ axis: ax, ref: b.ref, arWord: b.arWord, id });
    } else mx.alertToAlert++;
  }
  if (diffSet.has(id)) {
    if (!b.overall && a.overall) modifiedAlertToClean++;
    else {
      modifiedStillAlert++;
      if (modifiedStillAlertSamples.length < 15) modifiedStillAlertSamples.push({ ref: b.ref, arWord: b.arWord, after: a });
    }
  } else {
    if (b.overall !== a.overall || b.lexical !== a.lexical || b.lemmaSurface !== a.lemmaSurface || b.morphology !== a.morphology || b.sourceLocator !== a.sourceLocator) {
      unmodifiedChanged++;
    }
  }
}

for (const ax of axes) {
  matrices[ax].netDelta = matrices[ax].v18Clean - matrices[ax].baseClean;
}

const protectedSet = loadProtectedAdjudicatedVerses();
const fpBase = computeProtectedRegistryFingerprint(BASE_DB, protectedSet);
const fpV18 = computeProtectedRegistryFingerprint(V18_DB, protectedSet);
const protCheck = verifyProtectedFingerprintsEqual(fpBase, fpV18);

// Check overlap with approved v1.17 frozen diff
const v17DiffPath = path.join(ROOT, 'scripts/engine_v1_17_frozen_diff.jsonl');
let v17OverlapVerses = 0;
let v17OverlapRows = 0;
if (fs.existsSync(v17DiffPath)) {
  const v18Verses = new Set();
  for (const l of fs.readFileSync(path.join(ROOT, 'scripts/engine_v1_18_frozen_diff.jsonl'), 'utf8').split('\n')) {
    if (!l.trim()) continue;
    v18Verses.add(JSON.parse(l).verseKey);
  }
  const seenV17V = new Set();
  for (const l of fs.readFileSync(v17DiffPath, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const obj = JSON.parse(l);
    if (diffSet.has(obj.id)) v17OverlapRows++;
    if (v18Verses.has(obj.verseKey) && !seenV17V.has(obj.verseKey)) {
      seenV17V.add(obj.verseKey);
      v17OverlapVerses++;
    }
  }
}

const report = {
  generatedAt: new Date().toISOString(),
  totalRecords: base.m.size,
  totalVerses: base.totalVerses,
  baseCleanVerses: base.cleanVerses,
  v18CleanVerses: v18.cleanVerses,
  addedCleanVerses: v18.cleanVerses - base.cleanVerses,
  baseCleanPct: Number(((matrices.overall.baseClean / base.m.size) * 100).toFixed(2)),
  v18CleanPct: Number(((matrices.overall.v18Clean / base.m.size) * 100).toFixed(2)),
  modifiedRowsTotal: diffSet.size,
  modifiedAlertToClean,
  modifiedStillAlert,
  modifiedStillAlertSamples,
  unmodifiedNeighborRowsChanged: unmodifiedChanged,
  allAxesPaZero: axes.every(ax => matrices[ax].cleanToAlert_pa === 0),
  regressions,
  protected92VersesIdentical: protCheck.identical,
  protectedWordMappingsSha256: protCheck.wordMappingsSha256,
  protectedWordMappingStrongsSha256: protCheck.wordMappingStrongsSha256,
  overlapWithApprovedV17: { verses: v17OverlapVerses, rows: v17OverlapRows },
  matrices
};

fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2) + '\n', 'utf8');
console.log('\n=== ENGINE v1.18 FULL 434,351 TRANSITION MATRICES ===');
console.log(JSON.stringify(report, null, 2));
if (!report.allAxesPaZero || !report.protected92VersesIdentical) {
  process.exit(1);
}
