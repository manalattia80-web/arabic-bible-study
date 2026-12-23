/**
 * scripts/engine_v1_32_holdout_and_review.cjs
 *
 * 1. Builds updated cumulative exclusion registry: `scripts/engine_v1_32_holdout_exclusion_list.json`
 *    (v1.31's 4,327 + v1.31's 25 R3 holdout verses = 4,352).
 * 2. Draws a fresh post-freeze SHA-256 seeded 25-verse MULTILINGUAL holdout sample (0 overlap)
 *    spanning ALL 4 slices & ALL 3 languages (Hebrew, Greek, Aramaic) + deferred unmodified.
 * 3. Prints EVERY modified row with full Arabic verse & OSHB/SBLGNT source context for review.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { loadAllSources, OT_BOOK_MAP, getBhsChapterVerse, isBiblicalAramaicVerse } = require('./full_66_books_audit_helpers.cjs');

const ROOT = path.resolve(__dirname, '..');
const BASE_STATUS = path.join(ROOT, 'scratch/v1_31_union_status.tsv');
const OUT_STATUS = path.join(ROOT, 'scratch/v1_32_union_status.tsv');
const DIFF_PATH = path.join(ROOT, 'scripts/engine_v1_32_union_frozen_diff.jsonl');
const PREV_EXCL = path.join(ROOT, 'scripts/engine_v1_31_holdout_exclusion_list.json');
const PREV_HOLDOUT = path.join(ROOT, 'scripts/engine_v1_31_holdout_and_review_report.json');
const NEW_EXCL = path.join(ROOT, 'scripts/engine_v1_32_holdout_exclusion_list.json');
const OUT_REPORT = path.join(ROOT, 'scripts/engine_v1_32_holdout_and_review_report.json');

const SEED = 'engine-v1.32-post-freeze-multilingual-holdout-r2-25v-2026-12-23';

// 25 R1 pre-fix holdout verses (used to catch Ps 78:38 #11 non-adjacent tie-break bug) —
// excluded from R2 so R2 is 100% fresh post-freeze with 0 overlap!
const R1_HOLDOUT_VERSES = [
  '18:26:5', '7:1:11', '24:36:11', '19:113:2', '4:3:50',
  '17:1:5', '19:78:38', '19:110:1', '44:2:14', '40:20:1',
  '26:17:24', '24:27:4', '26:24:13', '26:11:17', '26:42:13',
  '26:4:2', '66:3:18', '1:34:10', '58:7:28', '19:118:23',
  '2:36:29', '4:21:12', '26:40:39', '12:5:25', '46:7:13'
];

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
  for (const vk of R1_HOLDOUT_VERSES) exclSet.add(vk);

  const sortedExcl = [...exclSet].sort();
  fs.writeFileSync(NEW_EXCL, JSON.stringify({
    generatedAt: new Date().toISOString(),
    previousRegistryCount: (prevExclObj.excludedKeys || []).length,
    v1_31_r3HoldoutAdded: prevItems.length,
    v1_32_r1HoldoutAdded: R1_HOLDOUT_VERSES.length,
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
    s1_h4480: getPool(r => r.slice === 'slice1_h4480_prefix_safe_completion'),
    s2_tie_heb: getPool(r => r.slice === 'slice2_competing_claims_tie_resolution' && r.lang === 'hebrew'),
    s2_tie_grk: getPool(r => r.slice === 'slice2_competing_claims_tie_resolution' && r.lang === 'greek'),
    s3_k2k_heb: getPool(r => r.slice === 'slice3_closed_bracket_k_to_k_repeated' && r.lang === 'hebrew'),
    s3_k2k_grk: getPool(r => r.slice === 'slice3_closed_bracket_k_to_k_repeated' && r.lang === 'greek'),
    s3_k2k_ara: getPool(r => r.slice === 'slice3_closed_bracket_k_to_k_repeated' && r.lang === 'aramaic'),
    s4_aramaic: getPool(r => r.slice === 'slice4_aramaic_complementary_track')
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
  const pickUnique = (pool, n, tag, stratum, langOverride) => {
    const out = [];
    for (const vk of seededShuffle(pool, tag)) {
      if (used.has(vk)) continue;
      used.add(vk);
      const [b, c, v] = vk.split(':').map(Number);
      const lang = langOverride || (b >= 40 ? 'greek' : (isBiblicalAramaicVerse(b, c, v) ? 'aramaic' : 'hebrew'));
      out.push({ vk, stratum, lang });
      if (out.length >= n) break;
    }
    return out;
  };

  let picked = [
    ...pickUnique(pools.s1_h4480, 5, 's1h', 'slice1_h4480_safe_prefix', 'hebrew'),
    ...pickUnique(pools.s2_tie_heb, 3, 's2h', 'slice2_tie_hebrew', 'hebrew'),
    ...pickUnique(pools.s2_tie_grk, 2, 's2g', 'slice2_tie_greek', 'greek'),
    ...pickUnique(pools.s3_k2k_heb, 6, 's3h', 'slice3_k2k_hebrew', 'hebrew'),
    ...pickUnique(pools.s3_k2k_grk, 4, 's3g', 'slice3_k2k_greek', 'greek'),
    ...pickUnique(pools.s3_k2k_ara, 1, 's3a', 'slice3_k2k_aramaic', 'aramaic'),
    ...pickUnique(pools.s4_aramaic, 2, 's4a', 'slice4_aramaic', 'aramaic'),
    ...pickUnique(defHeb, 1, 'dh', 'deferred_unmodified_hebrew', 'hebrew'),
    ...pickUnique(defGreek, 1, 'dg', 'deferred_unmodified_greek', 'greek')
  ];
  if (picked.length < 25) {
    const allModPool = getPool(() => true);
    picked = [...picked, ...pickUnique(allModPool, 25 - picked.length, 'fill', 'slice_fill', null)];
  }
  if (picked.length !== 25) throw new Error(`Expected 25 holdout verses, got ${picked.length}`);

  const overlapCount = picked.filter(p => exclSet.has(p.vk)).length;
  if (overlapCount !== 0) throw new Error(`Holdout overlap detected: ${overlapCount}`);

  const { oshbByBook, sblByBook } = loadAllSources();
  let totalRows = 0, cleanBefore = 0, cleanAfter = 0, regressed = 0, totalModified = 0;
  const detailed = [];

  for (const item of picked) {
    const bRows = baseByVk.get(item.vk) || [];
    const aRows = outByVk.get(item.vk) || [];
    const mods = diffByVk.get(item.vk) || [];
    totalRows += bRows.length;
    totalModified += mods.length;
    const cb = bRows.filter(r => r.overall).length;
    const ca = aRows.filter(r => r.overall).length;
    cleanBefore += cb;
    cleanAfter += ca;
    for (let i = 0; i < bRows.length; i++) {
      if (bRows[i].overall && !aRows[i].overall) regressed++;
    }

    const [book, ch, vs] = item.vk.split(':').map(Number);
    const isGreek = book >= 40;
    let srcTokens = [];
    if (isGreek) srcTokens = (sblByBook[book] && sblByBook[book].get(`${ch}:${vs}`)) || [];
    else {
      const [bhsCh, bhsVs] = getBhsChapterVerse(book, ch, vs);
      srcTokens = (oshbByBook[book] && oshbByBook[book].get(`${OT_BOOK_MAP[book]}.${bhsCh}.${bhsVs}`)) || [];
    }

    detailed.push({
      vk: item.vk,
      stratum: item.stratum,
      lang: item.lang,
      totalRows: bRows.length,
      cleanBefore: cb,
      cleanAfter: ca,
      deltaClean: ca - cb,
      arabicText: bRows.map((r, idx) => `#${idx + 1}:${r.arWord}`).join(' '),
      sourceTokens: srcTokens.map(t => `w${t.index}:${isGreek ? (t.surfaceClean || t.surface) : (t.text || t.surface)}(${t.morph})`).join(' '),
      modifiedRows: mods.map(m => ({
        arPos: m.arPos, arWord: m.arWord, strongsId: m.strongsId,
        slice: m.slice, subSlice: m.subSlice, viaStem: m.viaStem,
        before: m.before, after: m.after
      }))
    });
  }

  const report = {
    engine: 'Engine v1.32',
    seed: SEED,
    exclusionRegistryPath: 'scripts/engine_v1_32_holdout_exclusion_list.json',
    totalExclusions: sortedExcl.length,
    overlapWithExclusions: overlapCount,
    sampleVerseCount: picked.length,
    totalRowsInSample: totalRows,
    modifiedRowsInSample: totalModified,
    cleanBefore,
    cleanAfter,
    deltaClean: cleanAfter - cleanBefore,
    regressed,
    poolSizes: Object.fromEntries(Object.entries(pools).map(([k, v]) => [k, v.length])),
    sampleVerses: detailed
  };
  fs.writeFileSync(OUT_REPORT, JSON.stringify(report, null, 2) + '\n', 'utf8');

  console.log(`\n=== ENGINE v1.32 POST-FREEZE MULTILINGUAL HOLDOUT (${picked.length} VERSES, ${totalRows} ROWS, 0 OVERLAP WITH ${sortedExcl.length} EXCLUSIONS) ===`);
  console.log(`Clean: ${cleanBefore} -> ${cleanAfter} (+${cleanAfter - cleanBefore}) | Regressed: ${regressed} | Modified rows in sample: ${totalModified}`);
  console.log('Pool sizes:', report.poolSizes);
  for (const v of detailed) {
    console.log(`\n--- [${v.stratum}] ${v.vk} (${v.lang}) | clean ${v.cleanBefore}->${v.cleanAfter} (+${v.deltaClean}) | mods=${v.modifiedRows.length} ---`);
    console.log(`  AR : ${v.arabicText}`);
    console.log(`  SRC: ${v.sourceTokens}`);
    for (const m of v.modifiedRows) {
      console.log(`  MOD: #${m.arPos} "${m.arWord}" [${m.strongsId}] (${m.subSlice}) | via=${m.viaStem || 'direct'} | ${JSON.stringify(m.before)} -> ${JSON.stringify(m.after)}`);
    }
  }
}

main();
