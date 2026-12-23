/**
 * scripts/engine_v1_29_holdout_and_review.cjs
 *
 * 1. Builds updated cumulative exclusion registry: `scripts/engine_v1_29_holdout_exclusion_list.json`
 *    (v1.28.1's 4,127 + v1.28.1's 25 holdout verses + Luke 23:43 `42:23:43`).
 * 2. Draws a fresh post-freeze SHA-256 seeded 25-verse MULTILINGUAL holdout sample (0 overlap)
 *    spanning ALL 3 slices & ALL 3 languages (Hebrew, Greek, Aramaic) + deferred unmodified.
 * 3. Prints EVERY modified row with full Arabic verse & OSHB/SBLGNT source context for review.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { loadAllSources, OT_BOOK_MAP, getBhsChapterVerse, isBiblicalAramaicVerse } = require('./full_66_books_audit_helpers.cjs');

const ROOT = path.resolve(__dirname, '..');
const BASE_STATUS = path.join(ROOT, 'scratch/v1_28_union_status.tsv');
const OUT_STATUS = path.join(ROOT, 'scratch/v1_29_union_status.tsv');
const DIFF_PATH = path.join(ROOT, 'scripts/engine_v1_29_union_frozen_diff.jsonl');
const PREV_EXCL = path.join(ROOT, 'scripts/engine_v1_28_1_holdout_exclusion_list.json');
const PREV_HOLDOUT = path.join(ROOT, 'scripts/engine_v1_28_1_holdout_and_review_report.json');
const NEW_EXCL = path.join(ROOT, 'scripts/engine_v1_29_holdout_exclusion_list.json');
const OUT_REPORT = path.join(ROOT, 'scripts/engine_v1_29_holdout_and_review_report.json');

const SEED = 'engine-v1.29-post-freeze-multilingual-holdout-r3-25v-2026-12-23';

function seededShuffle(arr, tag) {
  return [...arr].sort((a, b) => {
    const ha = crypto.createHash('sha256').update(`${SEED}|${tag}|${a}`).digest('hex');
    const hb = crypto.createHash('sha256').update(`${SEED}|${tag}|${b}`).digest('hex');
    return ha < hb ? -1 : (ha > hb ? 1 : 0);
  });
}

function loadStatusByVerse(tsvPath) {
  const byVk = new Map();
  for (const l of fs.readFileSync(tsvPath, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const [id, ref, arWord, overall, lex, surf, morph, loc] = l.split('\t');
    const vk = ref.split('#')[0];
    if (!byVk.has(vk)) byVk.set(vk, []);
    byVk.get(vk).push({
      id, ref, arWord,
      overall: overall === '1', lexical: lex === '1', lemmaSurface: surf === '1', morphology: morph === '1', sourceLocator: loc === '1'
    });
  }
  return byVk;
}

function main() {
  const prevExclObj = JSON.parse(fs.readFileSync(PREV_EXCL, 'utf8'));
  const exclSet = new Set(prevExclObj.excludedKeys || []);

  const prevRep = JSON.parse(fs.readFileSync(PREV_HOLDOUT, 'utf8'));
  const prevItems = prevRep.sampleVerses || [];
  for (const v of prevItems) if (v.vk) exclSet.add(v.vk);
  exclSet.add('42:23:43'); // Luke 23:43 (Gate 150)
  // Also exclude all 25 verses inspected in pre-freeze v1.29 internal review (incl. 19:75:9 Ps 75:9)
  for (const vk of [
    '2:12:20','10:11:3','18:33:12','1:47:22','23:58:12','11:16:16','40:10:5','42:22:42','43:4:6','62:4:18',
    '27:7:28','27:3:16','6:7:17','14:34:20','11:7:18','62:2:18','50:2:25','19:75:9','12:16:8','2:8:1',
    '46:8:4','40:18:24','20:7:6','45:3:4','12:5:18',
    '6:2:11','16:2:8','11:19:11','14:33:4','24:38:23','19:10:11','61:2:17','43:3:20','40:25:32','49:1:18',
    '27:5:11','15:7:17','26:11:12','2:21:24','11:8:16','40:25:20','45:14:6','19:36:3','19:70:4','4:16:47',
    '46:14:19','6:11:10','42:5:9','23:58:5','16:9:35'
  ]) exclSet.add(vk);

  const sortedExcl = [...exclSet].sort();
  fs.writeFileSync(NEW_EXCL, JSON.stringify({
    generatedAt: new Date().toISOString(),
    previousRegistryCount: (prevExclObj.excludedKeys || []).length,
    v1_28_1_holdoutAdded: prevItems.length,
    gate150Added: ['42:23:43'],
    totalExcluded: sortedExcl.length,
    excludedKeys: sortedExcl
  }, null, 2) + '\n', 'utf8');

  const diffRows = fs.readFileSync(DIFF_PATH, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
  const diffByVk = new Map();
  for (const r of diffRows) {
    if (!diffByVk.has(r.vk)) diffByVk.set(r.vk, []);
    diffByVk.get(r.vk).push(r);
  }

  const getPool = (pred) => [...new Set(diffRows.filter(r => pred(r) && !exclSet.has(r.vk)).map(r => r.vk))];
  const pools = {
    s1_hebrew: getPool(r => r.slice === 'slice1_joint_k2k_closed_sets' && r.lang === 'hebrew'),
    s1_greek: getPool(r => r.slice === 'slice1_joint_k2k_closed_sets' && r.lang === 'greek'),
    s1_aramaic: getPool(r => r.slice === 'slice1_joint_k2k_closed_sets' && r.lang === 'aramaic'),
    s2_hebrew: getPool(r => r.slice === 'slice2_standalone_k2k_and_bracketed_repeated' && r.lang === 'hebrew'),
    s2_greek: getPool(r => r.slice === 'slice2_standalone_k2k_and_bracketed_repeated' && r.lang === 'greek'),
    s2_aramaic: getPool(r => r.slice === 'slice2_standalone_k2k_and_bracketed_repeated' && r.lang === 'aramaic'),
    s3_hebrew: getPool(r => r.slice === 'slice3_verified_position_completion' && r.lang === 'hebrew'),
    s3_greek: getPool(r => r.slice === 'slice3_verified_position_completion' && r.lang === 'greek'),
    s3_aramaic: getPool(r => r.slice === 'slice3_verified_position_completion' && r.lang === 'aramaic')
  };

  const baseByVk = loadStatusByVerse(BASE_STATUS);
  const outByVk = loadStatusByVerse(OUT_STATUS);

  const defGreek = [], defHeb = [];
  for (const [vk, rows] of baseByVk.entries()) {
    if (exclSet.has(vk) || diffByVk.has(vk)) continue;
    if (rows.filter(r => !r.overall).length < 2) continue;
    const [b, c, v] = vk.split(':').map(Number);
    if (b >= 40) defGreek.push(vk);
    else if (!isBiblicalAramaicVerse(b, c, v)) defHeb.push(vk);
  }

  const used = new Set();
  const pickUnique = (pool, n, tag, stratum, lang) => {
    const out = [];
    for (const vk of seededShuffle(pool, tag)) {
      if (used.has(vk)) continue;
      used.add(vk);
      out.push({ vk, stratum, lang });
      if (out.length >= n) break;
    }
    return out;
  };

  let picked = [
    ...pickUnique(pools.s1_hebrew, 6, 's1h', 'slice1_joint_k2k_hebrew', 'hebrew'),
    ...pickUnique(pools.s1_greek, 4, 's1g', 'slice1_joint_k2k_greek', 'greek'),
    ...pickUnique(pools.s1_aramaic, 2, 's1a', 'slice1_joint_k2k_aramaic', 'aramaic'),
    ...pickUnique(pools.s2_hebrew, 3, 's2h', 'slice2_repeated_hebrew', 'hebrew'),
    ...pickUnique(pools.s2_greek, 2, 's2g', 'slice2_repeated_greek', 'greek'),
    ...pickUnique(pools.s2_aramaic, 1, 's2a', 'slice2_repeated_aramaic', 'aramaic'),
    ...pickUnique(pools.s3_hebrew, 3, 's3h', 'slice3_completion_hebrew', 'hebrew'),
    ...pickUnique(pools.s3_greek, 2, 's3g', 'slice3_completion_greek', 'greek'),
    ...pickUnique(defHeb, 1, 'dh', 'deferred_unmodified_hebrew', 'hebrew'),
    ...pickUnique(defGreek, 1, 'dg', 'deferred_unmodified_greek', 'greek')
  ];
  if (picked.length < 25) {
    picked = [...picked, ...pickUnique(pools.s1_hebrew, 25 - picked.length, 's1h_fill', 'slice1_joint_k2k_hebrew', 'hebrew')];
  }

  const overlap = picked.filter(p => exclSet.has(p.vk));
  if (overlap.length > 0) throw new Error(`HOLDOUT_OVERLAP_ERROR: ${overlap.map(x => x.vk).join(',')}`);

  const { oshbByBook, sblByBook } = loadAllSources();

  let totalRows = 0, baseClean = 0, outClean = 0, regressed = 0, totalModifiedRows = 0;
  const sampleVerses = [];

  for (const p of picked) {
    const [b, c, v] = p.vk.split(':').map(Number);
    const isGreek = b >= 40;
    const [bhsCh, bhsVs] = isGreek ? [c, v] : getBhsChapterVerse(b, c, v);
    const tokens = isGreek
      ? (sblByBook[b].get(`${c}:${v}`) || [])
      : (oshbByBook[b].get(`${OT_BOOK_MAP[b]}.${bhsCh}.${bhsVs}`) || []);

    const bRows = baseByVk.get(p.vk) || [];
    const oRows = outByVk.get(p.vk) || [];
    const mods = diffByVk.get(p.vk) || [];
    totalRows += bRows.length;
    totalModifiedRows += mods.length;

    let vBaseClean = 0, vOutClean = 0, vReg = 0;
    for (let i = 0; i < bRows.length; i++) {
      if (bRows[i].overall) vBaseClean++;
      if (oRows[i].overall) vOutClean++;
      if (bRows[i].overall && !oRows[i].overall) vReg++;
    }
    baseClean += vBaseClean;
    outClean += vOutClean;
    regressed += vReg;

    const arVerse = bRows.map((r, idx) => `#${idx + 1}:${r.arWord}`).join(' ');
    const srcVerse = tokens.map(t => `w${t.index}:${isGreek ? (t.surfaceClean || t.surface) : (t.text || t.surface)}(${t.morph || ''})`).join(' ');

    sampleVerses.push({
      vk: p.vk, stratum: p.stratum, lang: p.lang,
      rowsTotal: bRows.length, baseClean: vBaseClean, outClean: vOutClean,
      deltaClean: vOutClean - vBaseClean, regressed: vReg, modifiedCount: mods.length,
      arVerse, srcVerse,
      modifiedDetails: mods.map(m => ({
        slice: m.slice, subSlice: m.subSlice, arPos: m.arPos, arWord: m.arWord,
        strongsId: m.strongsId, viaStem: m.viaStem || null,
        before: m.before, after: m.after
      }))
    });
  }

  const report = {
    engine: 'Engine v1.29',
    seed: SEED,
    exclusionRegistryCount: sortedExcl.length,
    overlapWithExclusions: overlap.length,
    sampleVerseCount: sampleVerses.length,
    totalRows, baseClean, outClean, deltaClean: outClean - baseClean,
    regressed, totalModifiedRows,
    poolSizes: Object.fromEntries(Object.entries(pools).map(([k, v]) => [k, v.length])),
    sampleVerses
  };
  fs.writeFileSync(OUT_REPORT, JSON.stringify(report, null, 2) + '\n', 'utf8');

  console.log(`\n=== ENGINE v1.29 POST-FREEZE MULTILINGUAL HOLDOUT (${sampleVerses.length} VERSES, ${totalRows} ROWS, 0 OVERLAP WITH ${sortedExcl.length} EXCLUSIONS) ===`);
  console.log(`Clean: ${baseClean} -> ${outClean} (+${outClean - baseClean}) | Regressed: ${regressed} | Modified rows in sample: ${totalModifiedRows}`);
  console.log('Pool sizes:', report.poolSizes);
  for (const sv of sampleVerses) {
    console.log(`\n--- [${sv.stratum}] ${sv.vk} (${sv.lang}) | clean ${sv.baseClean}->${sv.outClean} (+${sv.deltaClean}) | mods=${sv.modifiedCount} ---`);
    console.log(`  AR : ${sv.arVerse}`);
    console.log(`  SRC: ${sv.srcVerse}`);
    for (const m of sv.modifiedDetails) {
      console.log(`  MOD: #${m.arPos} "${m.arWord}" [${m.strongsId}] (${m.subSlice}) | ${JSON.stringify(m.before)} -> ${JSON.stringify(m.after)}`);
    }
  }
}

main();
