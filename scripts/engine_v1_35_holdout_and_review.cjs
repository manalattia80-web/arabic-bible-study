/**
 * scripts/engine_v1_35_holdout_and_review.cjs
 *
 * 1. Builds updated cumulative exclusion registry: `scripts/engine_v1_35_holdout_exclusion_list.json`
 *    (v1.34's 4,577 + v1.34's 25 R2 holdout verses = 4,602).
 * 2. Draws a fresh post-freeze SHA-256 seeded 25-verse MULTILINGUAL holdout sample (0 overlap).
 * 3. Prints EVERY modified row with full Arabic verse & OSHB/SBLGNT source context for review.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { loadAllSources, OT_BOOK_MAP, getBhsChapterVerse, isBiblicalAramaicVerse } = require('./full_66_books_audit_helpers.cjs');

const ROOT = path.resolve(__dirname, '..');
const BASE_STATUS = path.join(ROOT, 'scratch/v412_base_status.tsv');
const OUT_STATUS = path.join(ROOT, 'scratch/v1_35_union_status.tsv');
const DIFF_PATH = path.join(ROOT, 'scripts/engine_v1_35_union_frozen_diff.jsonl');
const PREV_EXCL = path.join(ROOT, 'scripts/engine_v1_34_holdout_exclusion_list.json');
const PREV_HOLDOUT = path.join(ROOT, 'scripts/engine_v1_34_holdout_and_review_report.json');
const NEW_EXCL = path.join(ROOT, 'scripts/engine_v1_35_holdout_exclusion_list.json');
const OUT_REPORT = path.join(ROOT, 'scripts/engine_v1_35_holdout_and_review_report.json');

const SEED = 'engine-v1.35-post-freeze-final-multilingual-holdout-25v-2026-12-24';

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

  const sortedExcl = [...exclSet].sort();
  fs.writeFileSync(NEW_EXCL, JSON.stringify({
    generatedAt: new Date().toISOString(),
    previousRegistryCount: (prevExclObj.excludedKeys || []).length,
    v1_34_r2HoldoutAdded: prevItems.length,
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
    s1a_rep: getPool(r => r.slice === 'slice1_occupied_outside_joint_unblock_heb_grk' && r.subSlice === '1A_repeated_exact_triple_occupant_unblock'),
    s1b_null: getPool(r => r.slice === 'slice1_occupied_outside_joint_unblock_heb_grk' && r.subSlice === '1B_null_morph_content_occupant_unblock'),
    s2_h4480: getPool(r => r.slice === 'slice2_null_blocker_h4480_joint_unblock'),
    s3_inv_heb: getPool(r => r.slice === 'slice3_local_non_monotonic_closed_inversions' && r.lang === 'hebrew'),
    s3_inv_grk: getPool(r => r.slice === 'slice3_local_non_monotonic_closed_inversions' && r.lang === 'greek'),
    s4_ara: getPool(r => r.slice === 'slice4_aramaic_complementary_unblock')
  };

  const baseByVk = loadStatusByVerse(BASE_STATUS);
  const outByVk = loadStatusByVerse(OUT_STATUS);

  const chosen = [];
  const chosenSet = new Set();
  const take = (arr, n, tag) => {
    for (const vk of seededShuffle(arr, tag)) {
      if (chosen.length >= 25 || n <= 0) break;
      if (chosenSet.has(vk)) continue;
      chosenSet.add(vk);
      chosen.push(vk);
      n--;
    }
  };
  take(pools.s4_ara, 3, 's4_ara');
  take(pools.s2_h4480, 4, 's2_h4480');
  take(pools.s1a_rep, 5, 's1a_rep');
  take(pools.s1b_null, 5, 's1b_null');
  take(pools.s3_inv_grk, 4, 's3_inv_grk');
  take(pools.s3_inv_heb, 4, 's3_inv_heb');
  const allRem = getPool(() => true);
  take(allRem, 25 - chosen.length, 'fill');

  const { oshbByBook, sblByBook } = loadAllSources();
  let totalSampleRows = 0, cleanBefore = 0, cleanAfter = 0, regressed = 0, overlapCount = 0;
  const sampleVerses = [];

  for (const vk of chosen) {
    if (exclSet.has(vk)) overlapCount++;
    const [b, c, v] = vk.split(':').map(Number);
    const isGreek = b >= 40;
    const lang = isGreek ? 'greek' : (isBiblicalAramaicVerse(b, c, v) ? 'aramaic' : 'hebrew');
    let tokens = null;
    if (isGreek) tokens = sblByBook[b] ? sblByBook[b].get(`${c}:${v}`) : [];
    else {
      const [bc, bv] = getBhsChapterVerse(b, c, v);
      tokens = oshbByBook[b] ? oshbByBook[b].get(`${OT_BOOK_MAP[b]}.${bc}.${bv}`) : [];
    }
    const bRows = baseByVk.get(vk) || [];
    const aRows = outByVk.get(vk) || [];
    const aMap = new Map(aRows.map(x => [x.id, x]));
    let vBefore = 0, vAfter = 0;
    for (const br of bRows) {
      const ar = aMap.get(br.id);
      totalSampleRows++;
      if (br.overall) { cleanBefore++; vBefore++; }
      if (ar && ar.overall) { cleanAfter++; vAfter++; }
      if (br.overall && (!ar || !ar.overall)) regressed++;
    }
    const mods = (diffByVk.get(vk) || []).map(m => {
      const ar = aMap.get(m.id);
      const tPos = m.after.orig_word_position !== undefined ? m.after.orig_word_position : m.locks.orig_word_position;
      const tk = (tokens || []).find(t => t.index === tPos);
      return {
        arPos: m.arPos, arWord: m.arWord, strongsId: m.strongsId,
        slice: m.slice, subSlice: m.subSlice, verseSetId: m.verseSetId,
        fromPos: m.locks.orig_word_position, toPos: tPos,
        origSurfaceAfter: m.after.orig_surface || m.locks.orig_surface,
        origMorphBefore: m.locks.orig_morphology,
        origMorphAfter: m.after.orig_morphology || m.locks.orig_morphology,
        tokenAtTarget: tk ? `${tk.index}:${isGreek ? (tk.surfaceClean || tk.surface) : tk.text}(${tk.morph})` : null,
        witnessCount: m.witnessCount, viaStem: m.viaStem,
        cleanAfter: !!(ar && ar.overall)
      };
    });
    sampleVerses.push({
      vk, lang,
      arText: bRows.map((x, idx) => `#${idx + 1}:${x.arWord}`).join(' '),
      srcTokens: (tokens || []).map(t => `w${t.index}:${isGreek ? (t.surfaceClean || t.surface) : t.text}[${t.morph}]`).join(' '),
      totalRows: bRows.length, cleanBefore: vBefore, cleanAfter: vAfter,
      modifiedCount: mods.length,
      modifications: mods
    });
  }

  const report = {
    engine: 'Engine v1.35',
    seed: SEED,
    exclusionRegistryCount: sortedExcl.length,
    overlapWithExclusionList: overlapCount,
    sampleVerseCount: sampleVerses.length,
    totalSampleRows,
    cleanBefore, cleanAfter, deltaClean: cleanAfter - cleanBefore,
    regressed,
    totalModifiedInSample: sampleVerses.reduce((a, v) => a + v.modifiedCount, 0),
    sampleVerses
  };
  fs.writeFileSync(OUT_REPORT, JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.log(`\n=== ENGINE v1.35 FINAL POST-FREEZE HOLDOUT REPORT (25 VERSES) ===`);
  console.log(`Verses: ${report.sampleVerseCount} | Rows: ${totalSampleRows} | Clean: ${cleanBefore} -> ${cleanAfter} (+${cleanAfter - cleanBefore}) | Regressed: ${regressed} | Overlap: ${overlapCount} | Modified rows in sample: ${report.totalModifiedInSample}`);
  for (const sv of sampleVerses) {
    console.log(`\n[${sv.vk}] (${sv.lang}) ${sv.cleanBefore}->${sv.cleanAfter}/${sv.totalRows}`);
    console.log(`  AR : ${sv.arText}`);
    console.log(`  SRC: ${sv.srcTokens}`);
    for (const m of sv.modifications) {
      console.log(`  MOD #${m.arPos} "${m.arWord}" (${m.strongsId}) w${m.fromPos}->w${m.toPos} [${m.subSlice}] tok=${m.tokenAtTarget} morph=${m.origMorphBefore || 'NULL'}->${m.origMorphAfter} wit=${m.witnessCount} via=${m.viaStem || 'direct'} clean=${m.cleanAfter}`);
    }
  }
}

main();
