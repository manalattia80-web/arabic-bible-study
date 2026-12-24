/**
 * scripts/engine_v1_34_holdout_and_review.cjs
 *
 * 1. Builds updated cumulative exclusion registry: `scripts/engine_v1_34_holdout_exclusion_list.json`
 *    (v1.33's 4,527 + v1.33's 25 R6 holdout verses = 4,552).
 * 2. Draws a fresh post-freeze SHA-256 seeded 25-verse MULTILINGUAL holdout sample (0 overlap).
 * 3. Prints EVERY modified row with full Arabic verse & OSHB/SBLGNT source context for review.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { loadAllSources, OT_BOOK_MAP, getBhsChapterVerse, isBiblicalAramaicVerse } = require('./full_66_books_audit_helpers.cjs');

const ROOT = path.resolve(__dirname, '..');
const BASE_STATUS = path.join(ROOT, 'scratch/v1_33_union_status.tsv');
const OUT_STATUS = path.join(ROOT, 'scratch/v1_34_union_status.tsv');
const DIFF_PATH = path.join(ROOT, 'scripts/engine_v1_34_union_frozen_diff.jsonl');
const PREV_EXCL = path.join(ROOT, 'scripts/engine_v1_33_holdout_exclusion_list.json');
const PREV_HOLDOUT = path.join(ROOT, 'scripts/engine_v1_33_holdout_and_review_report.json');
const NEW_EXCL = path.join(ROOT, 'scripts/engine_v1_34_holdout_exclusion_list.json');
const OUT_REPORT = path.join(ROOT, 'scripts/engine_v1_34_holdout_and_review_report.json');

const SEED = 'engine-v1.34-post-freeze-multilingual-holdout-r2-25v-2026-12-24';
const V134_R1_EXCLUDED = [
  '38:8:3', '5:15:5', '17:1:2', '24:14:4', '4:21:20', '24:29:7', '11:14:14', '7:12:12',
  '41:12:44', '45:12:3', '46:16:12', '46:9:7', '45:8:6', '40:14:28',
  '5:23:16', '5:29:23', '2:36:35', '45:6:21',
  '14:32:2', '7:12:3', '13:23:31', '41:10:24', '56:2:7', '11:3:12', '66:18:14'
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
  for (const line of fs.readFileSync(tsvPath, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    const [id, ref, arWord, overall, lex, surf, morph, loc] = line.split('\t');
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
  for (const vk of V134_R1_EXCLUDED) exclSet.add(vk);

  const sortedExcl = [...exclSet].sort();
  fs.writeFileSync(NEW_EXCL, JSON.stringify({
    generatedAt: new Date().toISOString(),
    previousRegistryCount: (prevExclObj.excludedKeys || []).length,
    v1_33_r6HoldoutAdded: prevItems.length,
    v1_34_r1HoldoutAdded: V134_R1_EXCLUDED.length,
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
    s1_heb: getPool(r => r.slice === 'slice1_closed_exact_triple_chains_heb_grk' && r.lang === 'hebrew'),
    s1_grk: getPool(r => r.slice === 'slice1_closed_exact_triple_chains_heb_grk' && r.lang === 'greek'),
    s2_null_heb: getPool(r => r.slice === 'slice2_null_morph_blocker_joint_unblock_heb_grk' && r.lang === 'hebrew'),
    s2_null_grk: getPool(r => r.slice === 'slice2_null_morph_blocker_joint_unblock_heb_grk' && r.lang === 'greek'),
    s3_ara: getPool(r => r.slice === 'slice3_aramaic_closed_chains_and_null_unblock')
  };

  const baseByVk = loadStatusByVerse(BASE_STATUS);
  const outByVk = loadStatusByVerse(OUT_STATUS);

  const defHeb = [], defGrk = [];
  for (const [vk, rows] of baseByVk.entries()) {
    if (exclSet.has(vk) || diffByVk.has(vk)) continue;
    if (!rows.some(r => !r.overall)) continue;
    const b = +vk.split(':')[0];
    if (b >= 40) defGrk.push(vk); else defHeb.push(vk);
  }

  const chosen = [];
  const picked = new Set();
  const pick = (pool, n, stratum) => {
    for (const vk of seededShuffle(pool, stratum)) {
      if (picked.has(vk)) continue;
      picked.add(vk);
      chosen.push({ vk, stratum });
      if (chosen.filter(x => x.stratum === stratum).length >= n) break;
    }
  };

  pick(pools.s1_heb, 8, 'slice1_exact_chains_hebrew');
  pick(pools.s1_grk, 6, 'slice1_exact_chains_greek');
  pick(pools.s2_null_heb, 5, 'slice2_null_unblock_hebrew');
  pick(pools.s2_null_grk, 2, 'slice2_null_unblock_greek');
  pick(pools.s3_ara, 2, 'slice3_aramaic');
  pick(defHeb, 1, 'deferred_unmodified_hebrew');
  pick(defGrk, 1, 'deferred_unmodified_greek');

  if (chosen.length < 25) {
    const allMod = [...new Set(diffRows.filter(r => !exclSet.has(r.vk)).map(r => r.vk))];
    pick(allMod, 25 - chosen.length, 'slice_fill');
  }

  const overlapCount = chosen.filter(x => exclSet.has(x.vk)).length;
  if (overlapCount !== 0) throw new Error(`Holdout overlap violation: ${overlapCount}`);

  const { oshbByBook, sblByBook } = loadAllSources();
  const sampleVerses = [];
  let totalRows = 0, cleanBefore = 0, cleanAfter = 0, regressed = 0, modifiedInSample = 0;

  for (const item of chosen) {
    const [b, ch, vs] = item.vk.split(':').map(Number);
    const isGreek = b >= 40;
    const lang = isGreek ? 'greek' : (isBiblicalAramaicVerse(b, ch, vs) ? 'aramaic' : 'hebrew');
    const bRows = baseByVk.get(item.vk) || [];
    const aRows = outByVk.get(item.vk) || [];
    const aById = new Map(aRows.map(r => [r.id, r]));

    let vCleanB = 0, vCleanA = 0, vReg = 0;
    for (const r of bRows) {
      const a = aById.get(r.id);
      totalRows++;
      if (r.overall) { cleanBefore++; vCleanB++; }
      if (a && a.overall) { cleanAfter++; vCleanA++; }
      if (r.overall && a && !a.overall) { regressed++; vReg++; }
    }

    let tokens = [];
    if (isGreek) tokens = sblByBook[b] ? (sblByBook[b].get(`${ch}:${vs}`) || []) : [];
    else {
      const [bhsCh, bhsVs] = getBhsChapterVerse(b, ch, vs);
      tokens = oshbByBook[b] ? (oshbByBook[b].get(`${OT_BOOK_MAP[b]}.${bhsCh}.${bhsVs}`) || []) : [];
    }

    const mods = (diffByVk.get(item.vk) || []).sort((x, y) => x.arPos - y.arPos);
    modifiedInSample += mods.length;

    sampleVerses.push({
      vk: item.vk, stratum: item.stratum, lang,
      totalRows: bRows.length, cleanBefore: vCleanB, cleanAfter: vCleanA, regressed: vReg,
      arabicText: bRows.map((r, i) => `#${i + 1}:${r.arWord}`).join(' '),
      sourceTokens: tokens.map(t => `w${t.index}:${isGreek ? (t.surfaceClean || t.word || t.text) : t.text}(${t.morph})`).join(' '),
      modifications: mods.map(m => ({
        arPos: m.arPos, arWord: m.arWord, strongsId: m.strongsId,
        slice: m.slice, subSlice: m.subSlice, verseSetId: m.verseSetId, verseSetSize: m.verseSetSize,
        witnessCount: m.witnessCount, viaStem: m.viaStem,
        before: m.before, after: m.after
      }))
    });
  }

  const report = {
    engine: 'Engine v1.34',
    seed: SEED,
    generatedAt: new Date().toISOString(),
    exclusionRegistryCount: sortedExcl.length,
    overlapWithExclusionRegistry: overlapCount,
    sampleVerseCount: sampleVerses.length,
    sampleRowCount: totalRows,
    modifiedRowsInSample: modifiedInSample,
    cleanBefore, cleanAfter, deltaClean: cleanAfter - cleanBefore,
    regressed,
    poolSizes: Object.fromEntries(Object.entries(pools).map(([k, v]) => [k, v.length])),
    sampleVerses
  };
  fs.writeFileSync(OUT_REPORT, JSON.stringify(report, null, 2) + '\n', 'utf8');

  console.log(`\n=== ENGINE v1.34 POST-FREEZE MULTILINGUAL HOLDOUT (${sampleVerses.length} VERSES, ${totalRows} ROWS, 0 OVERLAP WITH ${sortedExcl.length} EXCLUSIONS) ===`);
  console.log(`Clean: ${cleanBefore} -> ${cleanAfter} (+${cleanAfter - cleanBefore}) | Regressed: ${regressed} | Modified rows in sample: ${modifiedInSample}`);
  console.log('Pool sizes:', report.poolSizes);
  for (const sv of sampleVerses) {
    console.log(`\n--- [${sv.stratum}] ${sv.vk} (${sv.lang}) | clean ${sv.cleanBefore}->${sv.cleanAfter} (+${sv.cleanAfter - sv.cleanBefore}) | mods=${sv.modifications.length} ---`);
    console.log(`  AR : ${sv.arabicText}`);
    console.log(`  SRC: ${sv.sourceTokens}`);
    for (const m of sv.modifications) {
      console.log(`  MOD: #${m.arPos} "${m.arWord}" [${m.strongsId}] (${m.subSlice}, set=${m.verseSetSize}) | via=${m.viaStem || 'direct'} | ${JSON.stringify(m.before)} -> ${JSON.stringify(m.after)}`);
    }
  }
}

main();
