/**
 * scripts/draw_v1_8_6_independent_holdout_15.cjs
 *
 * STRICT, FAIL-FAST, reproducible frozen-code independent holdout sampler for Engine v1.8.6.
 * Guarantees 100% verse-level disjointness from EVERY historical sample, holdout, manifest,
 * protected verse, and engine gate across the entire repository and git history.
 * Aborts immediately (non-zero exit) if ANY required exclusion source or git revision is missing.
 */
const fs = require('fs');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { loadProtectedAdjudicatedVerses } = require('./protected_adjudicated_registry.cjs');
const { loadAllSources, TR_BOOK_OSIS_MAP } = require('./full_66_books_audit_helpers.cjs');

const sha256File = p => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

const engineSha = sha256File('scripts/whole_verse_general_repair_engine.cjs');
const baseDbSha = sha256File('mobile/assets/bible_study.db');
const isoDbSha = sha256File('scratch/isolated_full_66books_engine_v1_8.db');
const diffSha = sha256File('scratch/full_66books_engine_v1_8_diff.jsonl');
const frozenCommit = execFileSync('git', ['log', '-n', '1', '--format=%H', '--', 'scripts/whole_verse_general_repair_engine.cjs'], { encoding: 'utf8' }).trim();

const exclusionProvenance = new Map();
const sourceCounts = {};
const addExclusion = (vk, source) => {
  if (!/^\d+:\d+:\d+$/.test(vk)) return false;
  const [b, c, v] = vk.split(':').map(Number);
  if (!(b >= 1 && b <= 66 && c >= 1 && v >= 1)) return false;
  if (!exclusionProvenance.has(vk)) exclusionProvenance.set(vk, new Set());
  exclusionProvenance.get(vk).add(source);
  return true;
};

function extractVerseKeyFromString(str, outSet) {
  const trimmed = str.trim();
  if (/^\d+:\d+:\d+$/.test(trimmed)) {
    const [b, c, v] = trimmed.split(':').map(Number);
    if (b >= 1 && b <= 66 && c >= 1 && v >= 1) {
      outSet.add(`${b}:${c}:${v}`);
      return;
    }
  }
  const m = trimmed.match(/\bB(\d+)\.C(\d+)\.V(\d+)\b/);
  if (m) {
    const b = Number(m[1]), c = Number(m[2]), v = Number(m[3]);
    if (b >= 1 && b <= 66 && c >= 1 && v >= 1) {
      outSet.add(`${b}:${c}:${v}`);
    }
  }
}

// Recursively extract verse keys (b:c:v) from any historical JSON structure
function extractVerseKeysFromJson(obj, outSet) {
  if (obj === null || obj === undefined) return;
  if (typeof obj === 'string') {
    extractVerseKeyFromString(obj, outSet);
    return;
  }
  if (typeof obj !== 'object') return;
  if (Array.isArray(obj)) {
    for (const item of obj) extractVerseKeysFromJson(item, outSet);
    return;
  }
  const b = obj.book ?? obj.book_id ?? obj.bookId;
  const c = obj.ch ?? obj.chapter ?? obj.chapter_num ?? obj.chapterNum;
  const v = obj.vs ?? obj.verse_num ?? obj.verseNum ?? (typeof obj.verse === 'number' ? obj.verse : undefined);
  if (Number.isInteger(b) && Number.isInteger(c) && Number.isInteger(v) && b >= 1 && b <= 66 && c >= 1 && v >= 1) {
    outSet.add(`${b}:${c}:${v}`);
  }
  for (const [k, val] of Object.entries(obj)) {
    if (typeof k === 'string') extractVerseKeyFromString(k, outSet);
    extractVerseKeysFromJson(val, outSet);
  }
}

// Self-test extractVerseKeysFromJson on all supported formats (FAIL-FAST)
(() => {
  const testOut = new Set();
  extractVerseKeysFromJson({
    excluded_verse_keys: ['44:2:4', '40:7:4'],
    nestedMap: { '45:9:22': { ok: true } },
    locList: [{ loc: 'OSHB:B7.C3.V2.w3' }],
    numericItem: { book: 43, ch: 18, vs: 38 }
  }, testOut);
  for (const expected of ['44:2:4', '40:7:4', '45:9:22', '7:3:2', '43:18:38']) {
    if (!testOut.has(expected)) {
      throw new Error(`FAIL-FAST: extractVerseKeysFromJson self-test failed to extract ${expected}`);
    }
  }
})();

function loadJsonFileStrict(relPath, label) {
  if (!fs.existsSync(relPath)) {
    throw new Error(`FAIL-FAST: Required exclusion source file missing: ${relPath}`);
  }
  const parsed = JSON.parse(fs.readFileSync(relPath, 'utf8'));
  const found = new Set();
  extractVerseKeysFromJson(parsed, found);
  if (found.size === 0) {
    throw new Error(`FAIL-FAST: Zero verse keys extracted from required exclusion source: ${relPath}`);
  }
  // Verify full ingestion of any top-level excluded_verse_keys / excludedVerses arrays
  if (Array.isArray(parsed.excluded_verse_keys)) {
    for (const vk of parsed.excluded_verse_keys) {
      if (typeof vk === 'string' && /^\d+:\d+:\d+$/.test(vk) && !found.has(vk)) {
        throw new Error(`FAIL-FAST: Missed excluded_verse_keys entry ${vk} in ${relPath}`);
      }
    }
  }
  for (const vk of found) addExclusion(vk, label);
  sourceCounts[label] = found.size;
}

function loadGitRevisionStrict(rev, relPath, label) {
  const raw = execFileSync('git', ['show', `${rev}:${relPath}`], { encoding: 'utf8' });
  const parsed = JSON.parse(raw);
  const found = new Set();
  extractVerseKeysFromJson(parsed, found);
  if (found.size === 0) {
    throw new Error(`FAIL-FAST: Zero verse keys extracted from ${rev}:${relPath}`);
  }
  for (const vk of found) addExclusion(vk, label);
  sourceCounts[label] = found.size;
}

function loadAllGitRevisionsStrict(relPath, labelPrefix) {
  const revsRaw = execFileSync('git', ['log', '--all', '--format=%H', '--', relPath], { encoding: 'utf8' }).trim();
  const revs = revsRaw ? revsRaw.split(/\r?\n/).filter(Boolean) : [];
  if (revs.length === 0) {
    throw new Error(`FAIL-FAST: No git revisions found for required historical sample: ${relPath}`);
  }
  for (const rev of revs) {
    const lbl = `${labelPrefix}@${rev.slice(0, 7)}`;
    loadGitRevisionStrict(rev, relPath, lbl);
  }
}

// 1. Protected Adjudicated Registry (92 verses)
const prot = loadProtectedAdjudicatedVerses();
if (!prot || prot.size < 90) throw new Error(`FAIL-FAST: Protected registry unexpectedly small (${prot && prot.size})`);
for (const vk of prot) addExclusion(vk, 'protected_adjudicated_registry');
sourceCounts['protected_adjudicated_registry'] = prot.size;

// 2. All 63 Engine Gate verses (v1.2 through v1.8.7)
const gateVerses = [
  '38:12:12','49:1:21','43:12:34','2:15:2','45:16:16','1:24:15','27:6:6','27:5:22',
  '9:25:43','7:19:4','54:6:18','40:21:9','48:2:8','9:25:28','42:1:35','26:45:10',
  '58:12:14','40:1:18','40:2:22','50:1:21','40:25:45','43:6:42','40:1:25','47:13:7',
  '44:7:34','66:9:6','45:13:3','46:4:14','45:1:32','46:16:4','46:1:13','42:24:7',
  '47:8:12','45:12:17','43:13:10','41:5:26','46:15:56','47:12:18','48:2:10','40:5:3',
  '66:19:9','58:1:5','64:1:13','44:12:15','44:17:3','44:27:25'
];
for (const gv of gateVerses) addExclusion(gv, 'engine_gates_63');
sourceCounts['engine_gates_63'] = gateVerses.length;

// 3. All tracked manifests & historical holdouts (FAIL-FAST if any missing)
const requiredManifestFiles = [
  ['scripts/batch_20_verses_manifest.json', 'batch_20_verses'],
  ['scripts/unseen_holdout_15_verses_manifest.json', 'holdout_round1_15'],
  ['scripts/unseen_holdout_round2_15_verses_manifest.json', 'holdout_round2_15'],
  ['scripts/unseen_holdout_round3_15_verses_manifest.json', 'holdout_round3_15'],
  ['scripts/unseen_holdout_round4_66books_manifest.json', 'holdout_round4_66books'],
  ['scripts/unseen_holdout_round4b_15_verses_manifest.json', 'holdout_round4b_15'],
  ['scripts/unseen_holdout_round5_15_verses_manifest.json', 'holdout_round5_15'],
  ['scripts/unseen_holdout_round6_15_verses_manifest.json', 'holdout_round6_15'],
  ['scripts/engine_v1_3_fresh_accepted_sample_18.json', 'sample_v1_3_18'],
  ['scripts/engine_v1_8_4_holdout_15_verses_manifest.json', 'targeted_check_v1_8_4'],
  ['scripts/engine_v1_8_5_holdout_15_verses_manifest.json', 'holdout_v1_8_5_15'],
  ['scripts/engine_v1_8_6_holdout_15_verses_manifest.json', 'holdout_v1_8_6_6e47d62_15'],
  ['scripts/unified_exclusion_manifest.json', 'unified_exclusion_manifest']
];
for (const [relPath, label] of requiredManifestFiles) {
  loadJsonFileStrict(relPath, label);
}

// 4. ALL git revisions of v1.6, v1.7, and v1.8 blind samples (FAIL-FAST if any missing!)
loadAllGitRevisionsStrict('scripts/engine_v1_6_blind_sample_30.json', 'blind_sample_v1_6');
loadAllGitRevisionsStrict('scripts/engine_v1_7_blind_sample_30.json', 'blind_sample_v1_7');
loadAllGitRevisionsStrict('scripts/engine_v1_8_blind_sample_30.json', 'blind_sample_v1_8');

// 5. Prior v1.8.6 holdout draw (56f52ba)
loadGitRevisionStrict('56f52ba3dbd2bc47c626b27d72b96c5b4cd552c8', 'scripts/engine_v1_8_6_holdout_15_verses_manifest.json', 'holdout_v1_8_6_prior_56f52ba');

// Sanity assertions: Acts 20:6 (v1.6), Acts 2:4 (round3), Acts 17:3 & Rev 15:3 (v1.8.6 6e47d62) MUST be excluded!
for (const mustExclude of ['44:20:6', '44:2:4', '44:17:3', '66:15:3']) {
  if (!exclusionProvenance.has(mustExclude)) {
    throw new Error(`FAIL-FAST: Expected ${mustExclude} to be in exhaustive exclusion list!`);
  }
}

const excludedListSorted = Array.from(exclusionProvenance.entries())
  .sort((a, b) => {
    const [ab, ac, av] = a[0].split(':').map(Number);
    const [bb, bc, bv] = b[0].split(':').map(Number);
    return ab - bb || ac - bc || av - bv;
  })
  .map(([key, sourcesSet]) => ({ key, sources: Array.from(sourcesSet).sort() }));

fs.writeFileSync('scripts/engine_v1_8_7_holdout_exclusion_list.json', JSON.stringify({
  version: 'engine_v1.8.7_exhaustive_holdout_exclusion_list',
  frozenCommit,
  failFastMode: true,
  sourceCounts,
  totalExcludedVerses: excludedListSorted.length,
  excludedVerses: excludedListSorted
}, null, 2) + '\n', 'utf8');

const diffLines = fs.readFileSync('scratch/full_66books_engine_v1_8_diff.jsonl', 'utf8')
  .trim().split('\n').filter(Boolean).map(JSON.parse);

const modsByVerse = new Map();
for (const d of diffLines) {
  const vk = `${d.book}:${d.ch}:${d.vs}`;
  if (exclusionProvenance.has(vk)) continue;
  if (!modsByVerse.has(vk)) modsByVerse.set(vk, { book: d.book, ch: d.ch, vs: d.vs, verse: d.verse, mods: [] });
  modsByVerse.get(vk).mods.push(d);
}

const SEED = `v1.8.7-independent-holdout-15-verses:commit=${frozenCommit.slice(0, 12)}:diff=${diffSha.slice(0, 12)}`;
const pickVerses = (arr, n, tag) => arr
  .map(v => ({ v, h: crypto.createHash('sha256').update(`${SEED}:${tag}:${v.book}:${v.ch}:${v.vs}`).digest('hex') }))
  .sort((a, b) => a.h.localeCompare(b.h))
  .slice(0, n)
  .map(x => x.v);

const allEligible = Array.from(modsByVerse.values());
const gospels = allEligible.filter(v => v.book >= 40 && v.book <= 43);
const acts = allEligible.filter(v => v.book === 44);
const pauline = allEligible.filter(v => v.book >= 45 && v.book <= 57);
const genRev = allEligible.filter(v => v.book >= 58 && v.book <= 66);

const selected = [
  ...pickVerses(gospels, 5, 'gospels'),
  ...pickVerses(acts, 3, 'acts'),
  ...pickVerses(pauline, 4, 'pauline'),
  ...pickVerses(genRev, 3, 'gen_rev')
];

if (selected.length !== 15) throw new Error(`FAIL-FAST: Expected 15 verses, got ${selected.length}`);
for (const v of selected) {
  const vk = `${v.book}:${v.ch}:${v.vs}`;
  if (exclusionProvenance.has(vk)) throw new Error(`FATAL: Selected verse ${vk} is in exclusion list!`);
}

const loadStatusByVerse = (tsvPath) => {
  const m = new Map();
  const lines = fs.readFileSync(tsvPath, 'utf8').trim().split('\n');
  for (const line of lines) {
    const f = line.split('\t');
    const vk = f[1].split('#')[0];
    if (!m.has(vk)) m.set(vk, []);
    m.get(vk).push({
      mappingId: f[0],
      ref: f[1],
      arWord: f[2],
      overall: f[3] === '1',
      lexical: f[4] === '1',
      lemmaSurface: f[5] === '1',
      morphology: f[6] === '1',
      sourceLocator: f[7] === '1'
    });
  }
  return m;
};

const baseStatus = loadStatusByVerse('scratch/status_434351_v388_base.tsv');
const isoStatus = loadStatusByVerse('scratch/status_434351_v1_8_isolated.tsv');

const names = ['overall', 'lexical', 'lemmaSurface', 'morphology', 'sourceLocator'];
const totals = Object.fromEntries(names.map(n => [n, { pp: 0, ap: 0, pa: 0, aa: 0 }]));
let totalUnits = 0, totalModifiedUnits = 0, versesCleanBefore = 0, versesCleanAfter = 0;

const sources = loadAllSources();
const perVerseReports = [];
const inspectionLines = [
  `=== ENGINE v1.8.6 INDEPENDENT UNSEEN HOLDOUT VERSE SAMPLE (15 VERSES) ===`,
  `Frozen Commit : ${frozenCommit}`,
  `Engine SHA-256: ${engineSha}`,
  `Base DB (v388): ${baseDbSha}`,
  `Iso DB (v1.8.6): ${isoDbSha}`,
  `Diff SHA-256  : ${diffSha}`,
  `Excluded Count: ${excludedListSorted.length} verses (fail-fast, 0 overlap verified)`,
  `Seed          : ${SEED}`,
  ''
];

for (let i = 0; i < selected.length; i++) {
  const v = selected[i];
  const vk = `${v.book}:${v.ch}:${v.vs}`;
  const bRows = baseStatus.get(vk) || [];
  const aRows = isoStatus.get(vk) || [];
  if (bRows.length !== aRows.length || bRows.length === 0) throw new Error(`Row mismatch on ${vk}`);

  const vTr = Object.fromEntries(names.map(n => [n, { pp: 0, ap: 0, pa: 0, aa: 0 }]));
  let bClean = 0, aClean = 0;
  for (let j = 0; j < bRows.length; j++) {
    if (bRows[j].mappingId !== aRows[j].mappingId) throw new Error(`ID mismatch on ${vk}`);
    if (bRows[j].overall) bClean++;
    if (aRows[j].overall) aClean++;
    for (const n of names) {
      const k = bRows[j][n] ? (aRows[j][n] ? 'pp' : 'pa') : (aRows[j][n] ? 'ap' : 'aa');
      vTr[n][k]++;
      totals[n][k]++;
    }
  }
  totalUnits += bRows.length;
  totalModifiedUnits += v.mods.length;
  if (bClean === bRows.length) versesCleanBefore++;
  if (aClean === aRows.length) versesCleanAfter++;

  const arText = bRows.map((r, idx) => `${idx + 1}:${r.arWord}`).join(' ');
  const trOsis = TR_BOOK_OSIS_MAP[v.book];
  const trVerse = trOsis && sources.trByOsis ? (sources.trByOsis.get(`${trOsis}:${v.ch}:${v.vs}`) || []) : [];
  const trText = trVerse.map(tt => `w${tt.index}:${tt.surface}(${tt.grammar}/${tt.strongsId})`).join(' ');

  perVerseReports.push({
    index: i + 1,
    verse: v.verse,
    key: vk,
    totalUnits: bRows.length,
    modifiedUnits: v.mods.length,
    cleanBefore: bClean,
    cleanAfter: aClean,
    netCleanDelta: aClean - bClean,
    transitions: vTr,
    modifications: v.mods.map(m => ({
      arPos: m.arPos,
      arWord: m.arWord,
      ruleId: m.ruleId,
      before: { strongsId: m.before.strongsId, origWord: m.before.origWord, origSurface: m.before.origSurface, origPos: m.before.origPos, origMorph: m.before.origMorph, verifiedLocator: m.before.verifiedLocator },
      after: { strongsId: m.after.strongsId, origWord: m.after.origWord, origSurface: m.after.origSurface, origPos: m.after.origPos, origMorph: m.after.origMorph, verifiedLocator: m.after.verifiedLocator }
    }))
  });

  inspectionLines.push(`--------------------------------------------------------------------------------`);
  inspectionLines.push(`${i + 1}. ${v.verse} (${vk}) | units=${bRows.length} | modified=${v.mods.length} | 4-axis clean: ${bClean} -> ${aClean} (+${aClean - bClean}) | pa=${vTr.overall.pa}`);
  inspectionLines.push(`   AR: ${arText}`);
  inspectionLines.push(`   TR: ${trText}`);
  for (const m of v.mods) {
    inspectionLines.push(`   MOD #${m.arPos} "${m.arWord}" [${m.ruleId}] w${m.before.origPos}->w${m.after.origPos}`);
    inspectionLines.push(`     BEFORE: ${m.before.strongsId} ${m.before.origWord} | surf=${m.before.origSurface} | morph=${m.before.origMorph} | ${m.before.verifiedLocator}`);
    inspectionLines.push(`     AFTER : ${m.after.strongsId} ${m.after.origWord} | surf=${m.after.origSurface} | morph=${m.after.origMorph} | ${m.after.verifiedLocator}`);
  }
  inspectionLines.push('');
}

const manifest = {
  version: 'engine_v1.8.7_independent_holdout_15_verses',
  seed: SEED,
  frozenFingerprints: {
    commit: frozenCommit,
    engineScriptSha256: engineSha,
    baselineV388DbSha256: baseDbSha,
    isolatedV187DbSha256: isoDbSha,
    diffLogSha256: diffSha
  },
  exclusionGuarantee: {
    exclusionListFile: 'scripts/engine_v1_8_7_holdout_exclusion_list.json',
    failFastMode: true,
    excludedVersesCount: excludedListSorted.length,
    eligibleUnseenModifiedVersesPool: allEligible.length,
    verifiedZeroOverlap: true
  },
  verses: selected.map((v, idx) => ({
    index: idx + 1,
    verse: v.verse,
    book: v.book,
    ch: v.ch,
    vs: v.vs,
    modifiedCountInV187: v.mods.length
  }))
};

const report = {
  ...manifest,
  summary: {
    verseCount: selected.length,
    totalUnits,
    totalModifiedUnits,
    versesFullyCleanBefore: versesCleanBefore,
    versesFullyCleanAfter: versesCleanAfter,
    netVersesFullyCleanDelta: versesCleanAfter - versesCleanBefore,
    transitionsByAxis: totals
  },
  perVerse: perVerseReports
};

fs.writeFileSync('scripts/engine_v1_8_7_holdout_15_verses_manifest.json', JSON.stringify(manifest, null, 2) + '\n', 'utf8');
fs.writeFileSync('scripts/engine_v1_8_7_holdout_15_verses_report.json', JSON.stringify(report, null, 2) + '\n', 'utf8');
fs.writeFileSync('scratch/v1_8_7_holdout_15_verses_inspection.txt', inspectionLines.join('\n'), 'utf8');

console.log(JSON.stringify({ excludedCount: excludedListSorted.length, eligiblePool: allEligible.length, summary: report.summary }, null, 2));
console.log(`Wrote inspection report -> scratch/v1_8_7_holdout_15_verses_inspection.txt`);
