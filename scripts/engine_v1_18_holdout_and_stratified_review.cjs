/**
 * scripts/engine_v1_18_holdout_and_stratified_review.cjs
 *
 * 1. Updates sampling exclusion registry (v1.17 3,605 + v1.17 7 holdout verses + v1.18 gate verses).
 * 2. Draws a fresh SHA-256 counter-mode Fisher-Yates seeded holdout sample (20 verses:
 *    10 ACCEPTED_HEBREW, 5 ACCEPTED_GREEK, 5 DEFERRED_STRICT_POOL) with ZERO overlap.
 * 3. Measures exact whole-verse before/after 4-axis cleanliness & pa=0 on the holdout sample
 *    and prints full contextual evidence for every modified row in both languages.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const {
  loadAllSources,
  OT_BOOK_MAP,
  TR_BOOK_OSIS_MAP,
  getBhsChapterVerse,
  isBiblicalAramaicVerse
} = require('./full_66_books_audit_helpers.cjs');
const { getSqlitePath, buildCleanCorpusWitnessIndex } = require('./engine_v1_11_atomic_closed_pair_swap.cjs');
const { loadProtectedAdjudicatedVerses } = require('./protected_adjudicated_registry.cjs');
const { evaluateVerseStrictMonotonicExactTriple } = require('./engine_v1_18_strict_monotonic_exact_triple.cjs');

const ROOT = path.resolve(__dirname, '..');
const V17_EXCL_PATH = path.join(ROOT, 'scripts/engine_v1_17_holdout_exclusion_list.json');
const V18_EXCL_PATH = path.join(ROOT, 'scripts/engine_v1_18_holdout_exclusion_list.json');
const DIFF_PATH = path.join(ROOT, 'scripts/engine_v1_18_frozen_diff.jsonl');
const BASE_STATUS = path.join(ROOT, 'scratch/v398_status_cached.tsv');
const V18_STATUS = path.join(ROOT, 'scratch/v18_status_isolated.tsv');
const BASE_DB = path.join(ROOT, 'scratch/v398_approved_backup.db');
const REPORT_PATH = path.join(ROOT, 'scripts/engine_v1_18_holdout_and_review_report.json');
const SEED = 'engine_v1_18_strict_monotonic_exact_triple_holdout_2026_12_09';

function sha256File(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

// Deterministic SHA-256 counter-mode Fisher-Yates shuffle
function seededShuffle(arr, seedStr) {
  const out = [...arr];
  let counter = 0;
  function nextU32() {
    const h = crypto.createHash('sha256').update(`${seedStr}:${counter++}`).digest();
    return h.readUInt32BE(0);
  }
  for (let i = out.length - 1; i > 0; i--) {
    const j = nextU32() % (i + 1);
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return out;
}

// 1. Update exclusion registry (compatible with v1.17 schema: excludedKeys)
const v17Excl = JSON.parse(fs.readFileSync(V17_EXCL_PATH, 'utf8'));
const exclSet = new Set(v17Excl.excludedKeys || v17Excl.excludedVerses || []);
if (exclSet.size < 3600) throw new Error(`Expected >= 3600 v1.17 excluded keys, got ${exclSet.size}`);
const addedFromV17Holdout = ['23:8:3', '1:24:62', '12:15:29', '1:16:14', '10:21:16', '5:10:6', '6:13:17'];
const addedFromV18Gates = ['1:1:10', '40:8:19', '41:8:24'];
for (const vk of [...addedFromV17Holdout, ...addedFromV18Gates]) exclSet.add(vk);

const v18ExclObj = {
  version: 'engine_v1_18_sampling_exclusion_registry',
  purpose: 'SAMPLING_EXCLUSION_ONLY (includes v1.17 3,605 + v1.17 7 holdout verses + v1.18 gate verses)',
  totalExcludedVerses: exclSet.size,
  addedFromV17Holdout,
  addedFromV18Gates,
  excludedKeys: [...exclSet].sort()
};
fs.writeFileSync(V18_EXCL_PATH, JSON.stringify(v18ExclObj, null, 2) + '\n', 'utf8');
const exclSha = sha256File(V18_EXCL_PATH);

// 2. Load before/after statuses
function loadStatusByVerse(p) {
  const byVerse = new Map();
  for (const l of fs.readFileSync(p, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const [id, ref, arWord, overall, lex, surf, morph, loc] = l.split('\t');
    const vk = ref.split('#')[0];
    if (!byVerse.has(vk)) byVerse.set(vk, []);
    byVerse.get(vk).push({
      id, ref, arWord,
      overall: overall === '1', lexical: lex === '1', lemmaSurface: surf === '1',
      morphology: morph === '1', sourceLocator: loc === '1'
    });
  }
  return byVerse;
}

const baseByV = loadStatusByVerse(BASE_STATUS);
const v18ByV = loadStatusByVerse(V18_STATUS);

// Load accepted diffs grouped by verse
const acceptedByVerse = new Map();
for (const l of fs.readFileSync(DIFF_PATH, 'utf8').split('\n')) {
  if (!l.trim()) continue;
  const obj = JSON.parse(l);
  if (!acceptedByVerse.has(obj.verseKey)) acceptedByVerse.set(obj.verseKey, { lang: obj.lang, ref: obj.ref, rows: [] });
  acceptedByVerse.get(obj.verseKey).rows.push(obj);
}

// Re-identify deferred strict pool verses cleanly
const sqlitePath = getSqlitePath(ROOT);
function queryToFile(sql, outPath) {
  const sf = outPath + '.sql';
  fs.writeFileSync(sf, `.mode list\n.separator "|"\n.output ${outPath.replace(/\\/g, '/')}\n${sql}\n.output stdout\n`, 'utf8');
  try {
    execFileSync(sqlitePath, [BASE_DB], { input: `.read ${sf.replace(/\\/g, '/')}\n`, maxBuffer: 128 * 1024 * 1024 });
    return fs.readFileSync(outPath, 'utf8');
  } finally {
    try { fs.unlinkSync(sf); } catch (_) {}
    try { fs.unlinkSync(outPath); } catch (_) {}
  }
}

const statusMap = new Map();
for (const arr of baseByV.values()) for (const r of arr) statusMap.set(r.id, r);

const wmsRaw = queryToFile(`
  SELECT rowid, mapping_id, COALESCE(strongs_id,''), COALESCE(link_role,''), COALESCE(orig_word_position,'')
  FROM word_mapping_strongs ORDER BY mapping_id, link_order;
`, path.join(ROOT, 'scratch/tmp_v18_rev_wms.txt'));
const wmsByMapping = new Map();
for (const l of wmsRaw.split('\n')) {
  if (!l) continue;
  const [rid, mid, sid, role, opos] = l.split('|');
  if (!wmsByMapping.has(mid)) wmsByMapping.set(mid, []);
  wmsByMapping.get(mid).push({ id: rid, strongsId: sid || null, role: role || null, origPos: opos ? parseInt(opos, 10) : null });
}

const wmRaw = queryToFile(`
  SELECT vr.book_id, vr.chapter_num, vr.verse_num, wm.id, wm.ar_word_position, wm.ar_word,
         COALESCE(wm.strongs_id,''), COALESCE(wm.orig_word_position,''), COALESCE(wm.verified_locator,''),
         COALESCE(wm.orig_surface,''), COALESCE(wm.orig_morphology,''), COALESCE(wm.morph_pos,''),
         COALESCE(wm.morph_source,''), COALESCE(wm.verified_source,''), COALESCE(wm.relation_type,'')
  FROM verses vr JOIN word_mappings wm ON wm.verse_id = vr.id
  ORDER BY vr.book_id, vr.chapter_num, vr.verse_num, wm.ar_word_position;
`, path.join(ROOT, 'scratch/tmp_v18_rev_wm.txt'));

const allRows = [];
const versesMap = new Map();
for (const l of wmRaw.split('\n')) {
  if (!l) continue;
  const p = l.split('|');
  const b = parseInt(p[0], 10), ch = parseInt(p[1], 10), vs = parseInt(p[2], 10);
  const vk = `${b}:${ch}:${vs}`;
  const row = {
    id: p[3], arPos: parseInt(p[4], 10), arWord: p[5],
    strongsId: p[6] || null, origPos: p[7] ? parseInt(p[7], 10) : null,
    locator: p[8] || null, origSurface: p[9] || null, origMorph: p[10] || null,
    morphPos: p[11] || null, morphSource: p[12] || null, verifiedSource: p[13] || null,
    relType: p[14] || null, wms: wmsByMapping.get(p[3]) || [], st: statusMap.get(p[3])
  };
  allRows.push(row);
  if (!versesMap.has(vk)) versesMap.set(vk, { book: b, ch, vs, rows: [] });
  versesMap.get(vk).rows.push(row);
}

const { oshbByBook, sblByBook } = loadAllSources();
const protectedSet = loadProtectedAdjudicatedVerses();
const witnessIdx = buildCleanCorpusWitnessIndex(allRows, statusMap);

const deferredStrictPool = [];
for (const [vk, vObj] of versesMap.entries()) {
  if (exclSet.has(vk)) continue;
  if (acceptedByVerse.has(vk)) continue;
  const { book, ch, vs, rows } = vObj;
  const lang = book >= 40 ? 'greek' : (isBiblicalAramaicVerse(book, ch, vs) ? 'aramaic' : 'hebrew');
  const bk = book <= 39 ? OT_BOOK_MAP[book] : TR_BOOK_OSIS_MAP[book];
  let tokens = null, bhsCh = ch, bhsVs = vs;
  if (book <= 39) {
    [bhsCh, bhsVs] = getBhsChapterVerse(book, ch, vs);
    tokens = oshbByBook[book] ? oshbByBook[book].get(`${bk}.${bhsCh}.${bhsVs}`) : null;
  } else {
    tokens = sblByBook[book] ? sblByBook[book].get(`${ch}:${vs}`) : null;
  }
  const res = evaluateVerseStrictMonotonicExactTriple({
    book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: protectedSet.has(vk), witnessIdx
  });
  if (res.inStrictPool && !res.accepted) {
    deferredStrictPool.push({ vk, ref: `${bk} ${ch}:${vs}`, lang, reason: res.reason });
  }
}

const poolHebAcc = [...acceptedByVerse.entries()]
  .filter(([vk, v]) => !exclSet.has(vk) && v.lang === 'hebrew')
  .map(([vk, v]) => ({ vk, ref: v.ref, lang: 'hebrew' }))
  .sort((a, b) => a.vk.localeCompare(b.vk));

const poolGrkAcc = [...acceptedByVerse.entries()]
  .filter(([vk, v]) => !exclSet.has(vk) && v.lang === 'greek')
  .map(([vk, v]) => ({ vk, ref: v.ref, lang: 'greek' }))
  .sort((a, b) => a.vk.localeCompare(b.vk));

const poolDef = deferredStrictPool.sort((a, b) => a.vk.localeCompare(b.vk));

const sampledHeb = seededShuffle(poolHebAcc, `${SEED}:ACCEPTED_HEBREW`).slice(0, 10);
const sampledGrk = seededShuffle(poolGrkAcc, `${SEED}:ACCEPTED_GREEK`).slice(0, 5);
const sampledDef = seededShuffle(poolDef, `${SEED}:DEFERRED_STRICT_POOL`).slice(0, 5);

const allSampled = [
  ...sampledHeb.map(x => ({ ...x, stratum: 'ACCEPTED_HEBREW' })),
  ...sampledGrk.map(x => ({ ...x, stratum: 'ACCEPTED_GREEK' })),
  ...sampledDef.map(x => ({ ...x, stratum: 'DEFERRED_STRICT_POOL' }))
];

let totalRows = 0, cleanBefore = 0, cleanAfter = 0, paCount = 0;
let overlap = 0;
const items = [];

for (const s of allSampled) {
  if (exclSet.has(s.vk)) overlap++;
  const bRows = baseByV.get(s.vk) || [];
  const aRows = v18ByV.get(s.vk) || [];
  const aMap = new Map(aRows.map(r => [r.id, r]));
  let vB = 0, vA = 0, vPa = 0;
  for (const br of bRows) {
    const ar = aMap.get(br.id);
    if (br.overall) vB++;
    if (ar && ar.overall) vA++;
    if (br.overall && ar && !ar.overall) vPa++;
  }
  totalRows += bRows.length;
  cleanBefore += vB;
  cleanAfter += vA;
  paCount += vPa;

  const mods = acceptedByVerse.has(s.vk) ? acceptedByVerse.get(s.vk).rows : [];
  items.push({
    vk: s.vk,
    ref: s.ref,
    lang: s.lang,
    stratum: s.stratum,
    deferredReason: s.reason || null,
    totalRows: bRows.length,
    cleanBefore: vB,
    cleanAfter: vA,
    deltaClean: vA - vB,
    pa: vPa,
    modifiedRows: mods.map(m => ({
      arPos: m.arPos,
      arWord: m.arWord,
      strongsId: m.strongsId,
      origSurface: m.origSurface,
      origMorph: m.origMorph,
      move: `w${m.before.orig_word_position}->w${m.after.orig_word_position}`,
      cleanWitnessCount: m.cleanWitnessCount
    }))
  });
}

const report = {
  engineVersion: 'v1.18',
  generatedAt: new Date().toISOString(),
  samplingMethod: 'SHA-256 counter-mode Fisher-Yates shuffle (seeded, without replacement)',
  seed: SEED,
  exclusionRegistryPath: 'scripts/engine_v1_18_holdout_exclusion_list.json',
  exclusionRegistrySha256: exclSha,
  totalExcludedVerses: exclSet.size,
  overlapWithSample: overlap,
  unseenEligiblePoolCounts: {
    ACCEPTED_HEBREW: poolHebAcc.length,
    ACCEPTED_GREEK: poolGrkAcc.length,
    DEFERRED_STRICT_POOL: poolDef.length
  },
  quotas: { ACCEPTED_HEBREW: sampledHeb.length, ACCEPTED_GREEK: sampledGrk.length, DEFERRED_STRICT_POOL: sampledDef.length, total: allSampled.length },
  wholeVerseTotalRecords: totalRows,
  wholeVerseCleanBefore: cleanBefore,
  wholeVerseCleanAfter: cleanAfter,
  wholeVerseNetGain: cleanAfter - cleanBefore,
  regressionsPa: paCount,
  items
};

fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2) + '\n', 'utf8');
console.log('\n=== ENGINE v1.18 FRESH SEEDED HOLDOUT & STRATIFIED REVIEW ===');
console.log(JSON.stringify({
  seed: report.seed,
  totalExcludedVerses: report.totalExcludedVerses,
  exclusionRegistrySha256: report.exclusionRegistrySha256,
  overlapWithSample: report.overlapWithSample,
  unseenEligiblePoolCounts: report.unseenEligiblePoolCounts,
  quotas: report.quotas,
  wholeVerseTotalRecords: report.wholeVerseTotalRecords,
  wholeVerseCleanBefore: report.wholeVerseCleanBefore,
  wholeVerseCleanAfter: report.wholeVerseCleanAfter,
  wholeVerseNetGain: report.wholeVerseNetGain,
  regressionsPa: report.regressionsPa
}, null, 2));
console.log('\n--- Sampled Verses & Modified Rows ---');
for (const it of items) {
  console.log(`[${it.stratum}] ${it.ref} (${it.vk}): ${it.cleanBefore}->${it.cleanAfter}/${it.totalRows} (delta=${it.deltaClean}, pa=${it.pa})${it.deferredReason ? ' reason=' + it.deferredReason : ''}`);
  for (const m of it.modifiedRows) {
    console.log(`   #${m.arPos} ${m.arWord} | ${m.strongsId} | ${m.origSurface} | ${m.origMorph} | ${m.move} | witness=${m.cleanWitnessCount}`);
  }
}
