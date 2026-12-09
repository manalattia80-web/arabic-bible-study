/**
 * scripts/engine_v1_19_holdout_and_review.cjs
 *
 * Updates the sampling exclusion registry (v1.18 3,615 + v1.18 20 holdout verses + v1.19 gate verses),
 * draws a fresh SHA-256 counter-mode Fisher-Yates seeded holdout sample (20 unseen verses:
 * 10 SLICE_A_ACCEPTED, 5 SLICE_B_ACCEPTED, 5 DEFERRED_V19) with ZERO overlap,
 * and measures exact whole-verse before/after 4-axis cleanliness & pa=0.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const V18_EXCL_PATH = path.join(ROOT, 'scripts/engine_v1_18_holdout_exclusion_list.json');
const V18_HOLDOUT_PATH = path.join(ROOT, 'scripts/engine_v1_18_holdout_and_review_report.json');
const V19_EXCL_PATH = path.join(ROOT, 'scripts/engine_v1_19_holdout_exclusion_list.json');
const DIFF_A = path.join(ROOT, 'scripts/engine_v1_19_sliceA_morph_frozen_diff.jsonl');
const DIFF_B = path.join(ROOT, 'scripts/engine_v1_19_sliceB_lemma_frozen_diff.jsonl');
const BASE_STATUS = path.join(ROOT, 'scratch/combined_v399_candidate_status.tsv');
const AFTER_STATUS = path.join(ROOT, 'scratch/v19_status_combined.tsv');
const REPORT_PATH = path.join(ROOT, 'scripts/engine_v1_19_holdout_and_review_report.json');
const SEED = 'engine_v1_19_verified_link_morph_and_lemma_holdout_2026_12_09';

function sha256File(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

function seededShuffle(arr, seedStr) {
  const out = [...arr];
  let counter = 0;
  const nextU32 = () => crypto.createHash('sha256').update(`${seedStr}:${counter++}`).digest().readUInt32BE(0);
  for (let i = out.length - 1; i > 0; i--) {
    const j = nextU32() % (i + 1);
    const tmp = out[i]; out[i] = out[j]; out[j] = tmp;
  }
  return out;
}

const v18Excl = JSON.parse(fs.readFileSync(V18_EXCL_PATH, 'utf8'));
const v18Holdout = JSON.parse(fs.readFileSync(V18_HOLDOUT_PATH, 'utf8'));
const exclSet = new Set(v18Excl.excludedKeys || []);
const addedFromV18Holdout = (v18Holdout.items || []).map(x => x.vk);
const addedFromV19Gates = ['1:8:17', '27:2:10', '43:6:22', '1:1:30', '41:2:21'];
for (const vk of [...addedFromV18Holdout, ...addedFromV19Gates]) exclSet.add(vk);

const v19ExclObj = {
  version: 'engine_v1_19_sampling_exclusion_registry',
  purpose: 'SAMPLING_EXCLUSION_ONLY (includes v1.18 3,615 + v1.18 20 holdout verses + v1.19 gate verses)',
  totalExcludedVerses: exclSet.size,
  addedFromV18Holdout,
  addedFromV19Gates,
  excludedKeys: [...exclSet].sort()
};
fs.writeFileSync(V19_EXCL_PATH, JSON.stringify(v19ExclObj, null, 2) + '\n', 'utf8');
const exclSha = sha256File(V19_EXCL_PATH);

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
const afterByV = loadStatusByVerse(AFTER_STATUS);

const sliceAByV = new Map();
for (const l of fs.readFileSync(DIFF_A, 'utf8').trim().split('\n')) {
  if (!l) continue;
  const obj = JSON.parse(l);
  if (!sliceAByV.has(obj.verseKey)) sliceAByV.set(obj.verseKey, { ref: obj.ref, lang: obj.lang, rows: [] });
  sliceAByV.get(obj.verseKey).rows.push(obj);
}
const sliceBByV = new Map();
for (const l of fs.readFileSync(DIFF_B, 'utf8').trim().split('\n')) {
  if (!l) continue;
  const obj = JSON.parse(l);
  if (!sliceBByV.has(obj.verseKey)) sliceBByV.set(obj.verseKey, { ref: obj.ref, lang: obj.lang, rows: [] });
  sliceBByV.get(obj.verseKey).rows.push(obj);
}

// Deferred G1 morphOnly/surfOnly pool (unseen, untouched by v1.19)
const deferredPool = [];
for (const [vk, rows] of baseByV.entries()) {
  if (exclSet.has(vk) || sliceAByV.has(vk) || sliceBByV.has(vk)) continue;
  const hasG1 = rows.some(r => !r.overall && r.lexical && r.sourceLocator && ((r.lemmaSurface && !r.morphology) || (!r.lemmaSurface && r.morphology)));
  if (hasG1) deferredPool.push({ vk });
}

const poolA = [...sliceAByV.entries()].filter(([vk]) => !exclSet.has(vk)).map(([vk, v]) => ({ vk, ref: v.ref, lang: v.lang })).sort((a, b) => a.vk.localeCompare(b.vk));
const poolB = [...sliceBByV.entries()].filter(([vk]) => !exclSet.has(vk)).map(([vk, v]) => ({ vk, ref: v.ref, lang: v.lang })).sort((a, b) => a.vk.localeCompare(b.vk));
const poolDef = deferredPool.sort((a, b) => a.vk.localeCompare(b.vk));

const sampledA = seededShuffle(poolA, `${SEED}:SLICE_A_ACCEPTED`).slice(0, 10);
const sampledB = seededShuffle(poolB, `${SEED}:SLICE_B_ACCEPTED`).slice(0, 5);
const sampledDef = seededShuffle(poolDef, `${SEED}:DEFERRED_G1`).slice(0, 5);

const allSampled = [
  ...sampledA.map(x => ({ ...x, stratum: 'SLICE_A_ACCEPTED' })),
  ...sampledB.map(x => ({ ...x, stratum: 'SLICE_B_ACCEPTED' })),
  ...sampledDef.map(x => ({ ...x, stratum: 'DEFERRED_G1' }))
];

let totalRows = 0, cleanBefore = 0, cleanAfter = 0, paCount = 0, overlap = 0;
const items = [];
for (const s of allSampled) {
  if (exclSet.has(s.vk)) overlap++;
  const bRows = baseByV.get(s.vk) || [];
  const aRows = afterByV.get(s.vk) || [];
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
  const mods = [
    ...(sliceAByV.get(s.vk)?.rows || []),
    ...(sliceBByV.get(s.vk)?.rows || [])
  ];
  items.push({
    vk: s.vk,
    ref: s.ref || s.vk,
    stratum: s.stratum,
    totalRows: bRows.length,
    cleanBefore: vB,
    cleanAfter: vA,
    deltaClean: vA - vB,
    pa: vPa,
    modifiedRows: mods.map(m => ({
      slice: m.slice, arPos: m.arPos, arWord: m.arWord, strongsId: m.strongsId,
      origSurface: m.origSurface, origMorph: m.origMorph,
      before: m.before, after: m.after, witness: m.cleanWitnessCount
    }))
  });
}

const report = {
  engineVersion: 'v1.19',
  generatedAt: new Date().toISOString(),
  samplingMethod: 'SHA-256 counter-mode Fisher-Yates shuffle (seeded, without replacement)',
  seed: SEED,
  exclusionRegistryPath: 'scripts/engine_v1_19_holdout_exclusion_list.json',
  exclusionRegistrySha256: exclSha,
  totalExcludedVerses: exclSet.size,
  overlapWithSample: overlap,
  unseenEligiblePoolCounts: { SLICE_A_ACCEPTED: poolA.length, SLICE_B_ACCEPTED: poolB.length, DEFERRED_G1: poolDef.length },
  quotas: { SLICE_A_ACCEPTED: sampledA.length, SLICE_B_ACCEPTED: sampledB.length, DEFERRED_G1: sampledDef.length, total: allSampled.length },
  wholeVerseTotalRecords: totalRows,
  wholeVerseCleanBefore: cleanBefore,
  wholeVerseCleanAfter: cleanAfter,
  wholeVerseNetGain: cleanAfter - cleanBefore,
  regressionsPa: paCount,
  items
};

fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2) + '\n', 'utf8');
console.log('\n=== ENGINE v1.19 FRESH SEEDED HOLDOUT REPORT ===');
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
for (const it of items) {
  console.log(`[${it.stratum}] ${it.ref} (${it.vk}): ${it.cleanBefore}->${it.cleanAfter}/${it.totalRows} (delta=${it.deltaClean}, pa=${it.pa})`);
  for (const m of it.modifiedRows) {
    console.log(`   #${m.arPos} ${m.arWord} | ${m.strongsId} | ${m.origSurface} | ${m.origMorph} | before=${JSON.stringify(m.before)} -> after=${JSON.stringify(m.after)}`);
  }
}
