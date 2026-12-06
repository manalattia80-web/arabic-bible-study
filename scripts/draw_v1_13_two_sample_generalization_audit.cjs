/**
 * scripts/draw_v1_13_two_sample_generalization_audit.cjs
 *
 * FAIL-FAST Two-Sample Independent Generalization Audit for Engine v1.13.1:
 *   - Builds exhaustive canonical exclusion set (>= 3,380 unique verse keys) from:
 *       1. scripts/engine_v1_10_holdout_exclusion_list.json (full historical exclusion registry)
 *       2. scripts/protected_adjudicated_registry.cjs (92 protected verses)
 *       3. scripts/engine_v1_12_holdout_15_verses_report.json (all 15 v1.12 holdout verses)
 *       4. scripts/engine_v1_12_v392_gate_fixtures.json & scripts/engine_v1_13_v393_gate_fixtures.json
 *       5. ALL verse keys referenced in scripts/test_general_repair_engine_gates.cjs (Gates 1-108)
 *       6. Explicit v1.11-v1.13.1 reviewed/gate verses (incl. Jer 32:44, Neh 8:16, Josh 8:22, Ps 114:7)
 *   - Fails fast if exclusion list < 3,380 or if ANY overlap exists in Sample A or Sample B.
 *   - Sample A (20 modified groups: 10 V13-A Hebrew compound pairs + 10 V13-B Greek conj+verb)
 *   - Sample B (20 unbiased eligible verses drawn from ALL 2,007 eligible verses)
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { loadAllSources, OT_BOOK_MAP, getBhsChapterVerse } = require('./full_66_books_audit_helpers.cjs');
const { getSqlitePath } = require('./engine_v1_11_atomic_closed_pair_swap.cjs');
const { loadProtectedAdjudicatedVerses } = require('./protected_adjudicated_registry.cjs');

const ROOT = path.resolve(__dirname, '..');
const ISO_DB = path.join(ROOT, 'scratch/isolated_full_66books_engine_v1_13.db');
const DIFF_PATH = path.join(ROOT, 'scripts/engine_v1_13_frozen_diff.jsonl');
const CAND_PATH = path.join(ROOT, 'scripts/engine_v1_13_candidate_inventory.json');
const OUT_PATH = path.join(ROOT, 'scripts/engine_v1_13_two_sample_audit_report.json');

const hashSort = (seed, item) => crypto.createHash('sha256').update(`${seed}|${item}`).digest('hex');

function buildExhaustiveExclusionSet() {
  const excluded = new Set();
  const sourceCounts = {};
  const addKey = (vk, bucket) => {
    if (!/^\d+:\d+:\d+$/.test(vk)) return;
    const [b, c, v] = vk.split(':').map(Number);
    if (b >= 1 && b <= 66 && c >= 1 && v >= 1) {
      excluded.add(vk);
      sourceCounts[bucket] = (sourceCounts[bucket] || 0) + 1;
    }
  };

  // 1. Exhaustive v1.12 canonical exclusion registry (3,372+ keys)
  for (const [rel, label] of [
    ['scripts/engine_v1_12_holdout_exclusion_list.json', 'v1_12_exhaustive_registry'],
    ['scripts/engine_v1_11_holdout_exclusion_list.json', 'v1_11_exhaustive_registry'],
    ['scripts/engine_v1_10_holdout_exclusion_list.json', 'v1_10_exhaustive_registry']
  ]) {
    const p = path.join(ROOT, rel);
    if (!fs.existsSync(p)) throw new Error(`FAIL-FAST: Missing ${rel}`);
    const data = JSON.parse(fs.readFileSync(p, 'utf8'));
    const list = data.excludedVerses || data.excludedKeys || data.keys || (Array.isArray(data) ? data : []);
    for (const entry of list) {
      addKey(typeof entry === 'string' ? entry : (entry.key || entry.vk || ''), label);
    }
  }

  // 2. Protected 92 adjudicated verses
  for (const vk of loadProtectedAdjudicatedVerses()) addKey(vk, 'protected_92_verses');

  // 3. v1.12 holdout report passedVerses
  const v12ReportPath = path.join(ROOT, 'scripts/engine_v1_12_holdout_15_verses_report.json');
  if (!fs.existsSync(v12ReportPath)) throw new Error('FAIL-FAST: Missing scripts/engine_v1_12_holdout_15_verses_report.json');
  const v12Report = JSON.parse(fs.readFileSync(v12ReportPath, 'utf8'));
  for (const s of (v12Report.passedVerses || [])) {
    const m = String(s).match(/^(\d+:\d+:\d+)/);
    if (m) addKey(m[1], 'v1_12_holdout_15');
  }

  // 4. All v1.12 & v1.13 gate fixtures
  for (const [rel, label] of [
    ['scripts/engine_v1_12_v392_gate_fixtures.json', 'v1_12_gate_fixtures'],
    ['scripts/engine_v1_13_v393_gate_fixtures.json', 'v1_13_gate_fixtures']
  ]) {
    const p = path.join(ROOT, rel);
    if (fs.existsSync(p)) {
      const obj = JSON.parse(fs.readFileSync(p, 'utf8'));
      for (const k of Object.keys(obj)) addKey(k, label);
    }
  }

  // 5. Parse ALL book/ch/vs references directly from scripts/test_general_repair_engine_gates.cjs
  const gatesSrc = fs.readFileSync(path.join(ROOT, 'scripts/test_general_repair_engine_gates.cjs'), 'utf8');
  for (const m of gatesSrc.matchAll(/book:\s*(\d+),\s*ch:\s*(\d+),\s*vs:\s*(\d+)/g)) {
    addKey(`${m[1]}:${m[2]}:${m[3]}`, 'test_gates_book_ch_vs');
  }
  for (const m of gatesSrc.matchAll(/loadVerseRows\([^,]+,\s*(\d+),\s*(\d+),\s*(\d+)\)/g)) {
    addKey(`${m[1]}:${m[2]}:${m[3]}`, 'test_gates_loadVerseRows');
  }
  for (const m of gatesSrc.matchAll(/['"](\d+:\d+:\d+)['"]/g)) {
    addKey(m[1], 'test_gates_vk_literals');
  }

  // 6. Archived prior v1.13 (7281895) and v1.13.1 (668273e) two-sample reports (ALL Sample A + Sample B verses!)
  for (const [rel, label] of [
    ['scripts/engine_v1_13_0_two_sample_audit_report_7281895.json', 'v1_13_0_two_sample_7281895'],
    ['scripts/engine_v1_13_1_two_sample_audit_report_668273e.json', 'v1_13_1_two_sample_668273e']
  ]) {
    const p = path.join(ROOT, rel);
    if (!fs.existsSync(p)) throw new Error(`FAIL-FAST: Missing archived sample report ${rel}`);
    const r = JSON.parse(fs.readFileSync(p, 'utf8'));
    for (const item of (r.sampleA_modifiedBatchContextualAudit?.items || [])) addKey(item.vk, label + '_A');
    for (const item of (r.sampleB_unbiasedEligiblePopulationAudit?.items || [])) addKey(item.vk, label + '_B');
  }

  // 7. Explicit v1.11-v1.13.1 reviewed/adjudicated/negative-gate verses
  const explicitRecent = [
    '1:22:1', '4:27:13', '47:11:2', '2:8:4', '9:1:4', '6:22:24', '3:25:7',
    '40:19:16', '42:8:47', '44:13:9', '44:20:29', '66:7:16', '57:1:18', '42:11:30',
    '5:33:15', '1:49:27', '3:9:6', '10:15:8', '2:6:6', '2:10:1',
    '43:1:41', '59:4:11', '40:18:14',
    '1:2:3', '24:23:8', '43:1:43', '42:12:22', '40:12:39',
    '24:32:44', '16:8:16', '6:8:22', '19:114:7'
  ];
  for (const vk of explicitRecent) addKey(vk, 'explicit_v1_11_to_v1_13_1');

  if (excluded.size < 3450) {
    throw new Error(`FAIL-FAST: Cumulative exclusion list too small (${excluded.size} < 3450)!`);
  }

  const sortedKeys = [...excluded].sort((a, b) => {
    const [ab, ac, av] = a.split(':').map(Number);
    const [bb, bc, bv] = b.split(':').map(Number);
    return ab - bb || ac - bc || av - bv;
  });
  const exclPayload = JSON.stringify({
    version: 'engine_v1.13.1_cumulative_holdout_exclusion_list',
    frozenEngineCommit: '668273e0698f24f372ded60f49252e051bde4997',
    totalExcludedVerses: sortedKeys.length,
    sourceCounts,
    excludedKeys: sortedKeys
  }, null, 2) + '\n';
  const exclOutPath = path.join(ROOT, 'scripts/engine_v1_13_holdout_exclusion_list.json');
  fs.writeFileSync(exclOutPath, exclPayload, 'utf8');
  const exclusionListSha256 = crypto.createHash('sha256').update(exclPayload).digest('hex');

  return { excluded, sourceCounts, exclusionListSha256 };
}

function loadVerseArabic(sqlite, dbPath, vk) {
  const [b, c, v] = vk.split(':').map(Number);
  const raw = execFileSync(sqlite, ['-separator', '\t', dbPath,
    `SELECT wm.ar_word_position, wm.ar_word, COALESCE(wm.strongs_id,''), COALESCE(wm.orig_word_position,''), COALESCE(wm.orig_surface,'')
     FROM word_mappings wm JOIN verses vr ON vr.id = wm.verse_id
     WHERE vr.book_id=${b} AND vr.chapter_num=${c} AND vr.verse_num=${v}
     ORDER BY wm.ar_word_position;`], { encoding: 'utf8' });
  return raw.trim().split(/\r?\n/).filter(Boolean).map(l => {
    const p = l.split('\t');
    return { arPos: Number(p[0]), arWord: p[1], strongsId: p[2], origPos: p[3], origSurface: p[4] };
  });
}

function loadStatusByVerse(tsvPath) {
  const map = new Map();
  for (const line of fs.readFileSync(tsvPath, 'utf8').trim().split(/\r?\n/)) {
    const f = line.split('\t');
    const vk = f[1].split('#')[0];
    if (!map.has(vk)) map.set(vk, { total: 0, clean: 0 });
    const s = map.get(vk);
    s.total++;
    if (f[3] === '1') s.clean++;
  }
  return map;
}

function main() {
  const sources = loadAllSources();
  const sqlite = getSqlitePath(ROOT);
  const { excluded, sourceCounts, exclusionListSha256 } = buildExhaustiveExclusionSet();

  const diffRows = fs.readFileSync(DIFF_PATH, 'utf8').trim().split(/\r?\n/).filter(Boolean).map(l => JSON.parse(l));
  const groupsById = new Map();
  for (const d of diffRows) {
    if (!groupsById.has(d.pairGroupId)) groupsById.set(d.pairGroupId, { vk: d.vk, rule: d.rule, lang: d.lang, pairGroupId: d.pairGroupId, members: [] });
    groupsById.get(d.pairGroupId).members.push(d);
  }

  const v13aGroups = [...groupsById.values()].filter(g => g.rule === 'V13-A' && !excluded.has(g.vk))
    .sort((a, b) => hashSort('V1_13_1_CUMULATIVE_FRESH_A_HEB', a.pairGroupId).localeCompare(hashSort('V1_13_1_CUMULATIVE_FRESH_A_HEB', b.pairGroupId)));
  const v13bGroups = [...groupsById.values()].filter(g => g.rule === 'V13-B' && !excluded.has(g.vk))
    .sort((a, b) => hashSort('V1_13_1_CUMULATIVE_FRESH_A_GRK', a.pairGroupId).localeCompare(hashSort('V1_13_1_CUMULATIVE_FRESH_A_GRK', b.pairGroupId)));

  const sampleAGroups = [...v13aGroups.slice(0, 10), ...v13bGroups.slice(0, 10)];
  const sampleAVerses = new Set(sampleAGroups.map(g => g.vk));

  const cand = JSON.parse(fs.readFileSync(CAND_PATH, 'utf8'));
  const modifiedVerseSet = new Set(cand.modifiedVerses);
  const eligiblePool = cand.eligibleVerses.filter(vk => !excluded.has(vk) && !sampleAVerses.has(vk))
    .sort((a, b) => hashSort('V1_13_1_CUMULATIVE_FRESH_B_UNBIASED', a).localeCompare(hashSort('V1_13_1_CUMULATIVE_FRESH_B_UNBIASED', b)));
  const sampleBVerses = eligiblePool.slice(0, 20);

  // Fail-fast overlap checks
  const overlapA = sampleAGroups.filter(g => excluded.has(g.vk)).length;
  const overlapB = sampleBVerses.filter(vk => excluded.has(vk)).length;
  const overlapAB = sampleBVerses.filter(vk => sampleAVerses.has(vk)).length;
  if (overlapA !== 0 || overlapB !== 0 || overlapAB !== 0) {
    throw new Error(`FATAL: Overlap detected! overlapA=${overlapA} overlapB=${overlapB} overlapAB=${overlapAB}`);
  }

  const baseStatus = loadStatusByVerse(path.join(ROOT, 'scratch/status_434351_v393_baseline.tsv'));
  const isoStatus = loadStatusByVerse(path.join(ROOT, 'scratch/status_434351_v1_13_isolated.tsv'));

  function getSourceLine(vk) {
    const [b, c, v] = vk.split(':').map(Number);
    if (b <= 39) {
      const [bc, bv] = getBhsChapterVerse(b, c, v);
      const toks = (sources.oshbByBook[b] && sources.oshbByBook[b].get(`${OT_BOOK_MAP[b]}.${bc}.${bv}`)) || [];
      return toks.map(t => `w${t.index}:${t.text}(${t.lemma}|${t.morph})`).join(' ');
    }
    const toks = (sources.sblByBook[b] && sources.sblByBook[b].get(`${c}:${v}`)) || [];
    return toks.map(t => `w${t.index}:${t.surfaceClean}(${t.lemma}|${t.morph})`).join(' ');
  }

  const sampleADetails = sampleAGroups.map(g => {
    const arRows = loadVerseArabic(sqlite, ISO_DB, g.vk);
    return {
      vk: g.vk, rule: g.rule, lang: g.lang, pairGroupId: g.pairGroupId,
      arabicVerse: arRows.map(r => `#${r.arPos}:${r.arWord}`).join(' '),
      sourceTokens: getSourceLine(g.vk),
      changes: g.members.map(m => ({
        role: m.role, arPos: m.arPos, arWord: m.arWord,
        before: { strongsId: m.before.strongsId, origPos: m.before.origPos, origSurface: m.before.origSurface, origMorph: m.before.origMorph },
        after: { strongsId: m.after.strongsId, origPos: m.after.origPos, origSurface: m.after.origSurface, origMorph: m.after.origMorph, relationType: m.after.relationType },
        wmsComponents: m.wmsComponents
      })),
      wholeVerseBefore: baseStatus.get(g.vk),
      wholeVerseAfter: isoStatus.get(g.vk)
    };
  });

  const sampleBDetails = sampleBVerses.map(vk => {
    const wasModified = modifiedVerseSet.has(vk);
    const modGroups = [...groupsById.values()].filter(g => g.vk === vk);
    const bSt = baseStatus.get(vk) || { total: 0, clean: 0 };
    const iSt = isoStatus.get(vk) || { total: 0, clean: 0 };
    return {
      vk,
      lang: Number(vk.split(':')[0]) <= 39 ? 'hebrew' : 'greek',
      wasModified,
      modifiedGroupCount: modGroups.length,
      rulesApplied: [...new Set(modGroups.map(g => g.rule))],
      wholeVerseBefore: bSt,
      wholeVerseAfter: iSt,
      cleanDelta: iSt.clean - bSt.clean
    };
  });

  const report = {
    engineVersion: 'v1.13.1',
    frozenEngineCommit: '668273e0698f24f372ded60f49252e051bde4997',
    frozenDiffSha256: crypto.createHash('sha256').update(fs.readFileSync(DIFF_PATH)).digest('hex'),
    cumulativeExclusionListPath: 'scripts/engine_v1_13_holdout_exclusion_list.json',
    cumulativeExclusionListSha256: exclusionListSha256,
    exclusionListUniqueKeys: excluded.size,
    archivedPriorReports: [
      'scripts/engine_v1_13_0_two_sample_audit_report_7281895.json',
      'scripts/engine_v1_13_1_two_sample_audit_report_668273e.json'
    ],
    exclusionSourceCounts: sourceCounts,
    overlapSampleAWithExclusions: overlapA,
    overlapSampleBWithExclusions: overlapB,
    overlapSampleAWithSampleB: overlapAB,
    sampleA_modifiedBatchContextualAudit: {
      seed: 'V1_13_1_CUMULATIVE_FRESH_A_HEB / V1_13_1_CUMULATIVE_FRESH_A_GRK',
      count: sampleADetails.length,
      v13aCount: sampleADetails.filter(x => x.rule === 'V13-A').length,
      v13bCount: sampleADetails.filter(x => x.rule === 'V13-B').length,
      wholeVerseCleanRecordsBefore: sampleADetails.reduce((s, x) => s + (x.wholeVerseBefore?.clean || 0), 0),
      wholeVerseCleanRecordsAfter: sampleADetails.reduce((s, x) => s + (x.wholeVerseAfter?.clean || 0), 0),
      wholeVerseTotalRecords: sampleADetails.reduce((s, x) => s + (x.wholeVerseAfter?.total || 0), 0),
      items: sampleADetails
    },
    sampleB_unbiasedEligiblePopulationAudit: {
      seed: 'V1_13_1_CUMULATIVE_FRESH_B_UNBIASED',
      eligiblePopulationSize: cand.eligibleVerses.length,
      eligibleDisjointPoolSize: eligiblePool.length,
      count: sampleBDetails.length,
      modifiedVersesInSample: sampleBDetails.filter(x => x.wasModified).length,
      deferredOnlyVersesInSample: sampleBDetails.filter(x => !x.wasModified).length,
      wholeVerseCleanRecordsBefore: sampleBDetails.reduce((s, x) => s + x.wholeVerseBefore.clean, 0),
      wholeVerseCleanRecordsAfter: sampleBDetails.reduce((s, x) => s + x.wholeVerseAfter.clean, 0),
      wholeVerseTotalRecords: sampleBDetails.reduce((s, x) => s + x.wholeVerseAfter.total, 0),
      items: sampleBDetails
    }
  };

  fs.writeFileSync(OUT_PATH, JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.log(`Cumulative exclusion list: ${excluded.size} unique keys (SHA-256: ${exclusionListSha256}) | overlapA=${overlapA} | overlapB=${overlapB} | overlapAB=${overlapAB}`);
  console.log('=== SAMPLE A (20 Disjoint Modified Groups: 10 V13-A + 10 V13-B) ===');
  for (const x of sampleADetails) {
    const c0 = x.changes[0];
    console.log(`[${x.rule}] ${x.vk} #${c0.arPos} «${c0.arWord}»: ${c0.before.strongsId}@w${c0.before.origPos} -> ${c0.after.strongsId}@w${c0.after.origPos}(${c0.after.origSurface}|${c0.after.origMorph}) wms=${JSON.stringify(c0.wmsComponents.map(w => w.strongsId+'@w'+w.pos))}`);
  }
  console.log('=== SAMPLE B (20 Disjoint Unbiased Eligible Verses) ===');
  console.log(`Modified: ${report.sampleB_unbiasedEligiblePopulationAudit.modifiedVersesInSample}/20 | Deferred-only: ${report.sampleB_unbiasedEligiblePopulationAudit.deferredOnlyVersesInSample}/20 | Clean: ${report.sampleB_unbiasedEligiblePopulationAudit.wholeVerseCleanRecordsBefore} -> ${report.sampleB_unbiasedEligiblePopulationAudit.wholeVerseCleanRecordsAfter} / ${report.sampleB_unbiasedEligiblePopulationAudit.wholeVerseTotalRecords}`);
}

main();
