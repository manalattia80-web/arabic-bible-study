/**
 * scripts/engine_v1_46_holdout_and_review.cjs
 * Up-to-50-verse (100% exhaustive when eligible <= 50) Holdout for Engine v1.46,
 * strictly disjoint (0 overlap) from the 4,852 cumulative exclusions.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { loadAllSources, OT_BOOK_MAP, getBhsChapterVerse } = require('./full_66_books_audit_helpers.cjs');

const ROOT = path.resolve(__dirname, '..');
const PREV_EXCL = path.join(ROOT, 'scripts/engine_v1_45_holdout_exclusion_list.json');
const UNION_DIFF = path.join(ROOT, 'scripts/engine_v1_46_union_frozen_diff.jsonl');
const BASE_STATUS = path.join(ROOT, 'scratch/v1_45_union_status.tsv');
const AFTER_STATUS = path.join(ROOT, 'scratch/v1_46_union_status.tsv');
const AFTER_DB = path.join(ROOT, 'scratch/isolated_v1_46_union.db');
const OUT_REPORT = path.join(ROOT, 'scripts/engine_v1_46_holdout_and_review_report.json');
const OUT_EXCL = path.join(ROOT, 'scripts/engine_v1_46_holdout_exclusion_list.json');
const TARGET_SAMPLE_SIZE = 50;

function resolveSqliteBin() {
  const localWin = path.join(ROOT, 'sqlite_dist', 'sqlite3.exe');
  if (fs.existsSync(localWin)) return localWin;
  return 'sqlite3';
}
function loadStatus(p) {
  const m = new Map();
  for (const l of fs.readFileSync(p, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const [id, ref, , ov] = l.split('\t');
    m.set(id, { vk: ref.split('#')[0], overall: ov === '1' });
  }
  return m;
}
function detScore(vk) { return crypto.createHash('sha256').update(`v1.46-holdout-r1|${vk}`).digest('hex'); }

function main() {
  const prevExclObj = JSON.parse(fs.readFileSync(PREV_EXCL, 'utf8'));
  const prevExclSet = new Set(prevExclObj.excludedKeys || []);
  if (prevExclSet.size < 4852) throw new Error(`Expected >= 4852 previous exclusions, got ${prevExclSet.size}`);

  const diffs = fs.readFileSync(UNION_DIFF, 'utf8').trim().split(/\r?\n/).filter(Boolean).map(l => JSON.parse(l));
  const byVk = new Map();
  for (const d of diffs) { if (!byVk.has(d.vk)) byVk.set(d.vk, []); byVk.get(d.vk).push(d); }

  const eligible = [];
  for (const [vk, list] of byVk.entries()) {
    if (prevExclSet.has(vk)) continue;
    eligible.push({ vk, list, slices: [...new Set(list.map(x => x.slice))], subSlices: [...new Set(list.map(x => x.subSlice))], langs: [...new Set(list.map(x => x.lang))], score: detScore(vk) });
  }
  eligible.sort((a, b) => a.score.localeCompare(b.score));

  const picked = [], pickedSet = new Set();
  const takeWhere = (pred, maxN) => {
    let n = 0;
    for (const e of eligible) {
      if (picked.length >= TARGET_SAMPLE_SIZE || n >= maxN) break;
      if (pickedSet.has(e.vk)) continue;
      if (pred(e)) { picked.push(e); pickedSet.add(e.vk); n++; }
    }
  };
  takeWhere(e => e.slices.some(s => s.startsWith('slice3_')), 10);
  takeWhere(e => e.slices.some(s => s.startsWith('slice2_')), 15);
  takeWhere(e => e.subSlices.some(s => s.includes('2row') || s.includes('2cycle')), 15);
  takeWhere(() => true, TARGET_SAMPLE_SIZE);

  const overlapCount = picked.filter(p => prevExclSet.has(p.vk)).length;
  if (overlapCount !== 0) throw new Error(`Holdout overlap detected: ${overlapCount}`);

  const baseSt = loadStatus(BASE_STATUS), afterSt = loadStatus(AFTER_STATUS);
  const { oshbByBook, sblByBook } = loadAllSources();
  const sqlitePath = resolveSqliteBin();

  let totalRowsInSample = 0, cleanBefore = 0, cleanAfter = 0, regressed = 0, totalModifiedInSample = 0;
  const versesReport = [];

  for (const p of picked) {
    const [book, ch, vs] = p.vk.split(':').map(Number);
    const isGreek = book >= 40;
    const raw = execFileSync(sqlitePath, ['-batch', '-noheader', '-separator', '\t', AFTER_DB,
      `SELECT wm.id, wm.ar_word_position, wm.ar_word FROM word_mappings wm JOIN verses vr ON vr.id=wm.verse_id WHERE vr.book_id=${book} AND vr.chapter_num=${ch} AND vr.verse_num=${vs} ORDER BY wm.ar_word_position;`
    ], { encoding: 'utf8' });
    const rows = raw.trim().split('\n').filter(Boolean).map(l => { const a = l.split('\t'); return { id: a[0], arPos: +a[1], arWord: a[2] }; });
    const arText = rows.map(r => `#${r.arPos}:${r.arWord}`).join(' ');

    let tokens = null;
    if (isGreek) tokens = sblByBook[book] ? sblByBook[book].get(`${ch}:${vs}`) : [];
    else { const [bCh, bVs] = getBhsChapterVerse(book, ch, vs); tokens = oshbByBook[book] ? oshbByBook[book].get(`${OT_BOOK_MAP[book]}.${bCh}.${bVs}`) : []; }
    const srcText = (tokens || []).map((t, i) => `w${i + 1}:${isGreek ? (t.surfaceClean || t.surface) : (t.text || t.surface)}(${t.lemma || ''}|${t.morph || ''})`).join(' ');

    for (const r of rows) {
      totalRowsInSample++;
      const b = baseSt.get(r.id), a = afterSt.get(r.id);
      if (b && b.overall) cleanBefore++;
      if (a && a.overall) cleanAfter++;
      if (b && b.overall && a && !a.overall) regressed++;
    }
    const modDetails = p.list.map(d => {
      totalModifiedInSample++;
      const a = afterSt.get(d.id);
      return { id: d.id, slice: d.slice, subSlice: d.subSlice, lang: d.lang, arPos: d.arPos, arWord: d.arWord, witnessCount: d.witnessCount, before: d.before, after: d.after, strongsLocked: d.locks.strongs_id, nowClean: Boolean(a && a.overall) };
    });
    versesReport.push({ vk: p.vk, lang: p.langs[0], slices: p.slices, arabicVerse: arText, sourceTokens: srcText, modifiedRows: modDetails });
  }

  const newExcl = [...prevExclSet, ...picked.map(p => p.vk)].sort();
  fs.writeFileSync(OUT_EXCL, JSON.stringify({ engine: 'Engine v1.46', generatedAt: new Date().toISOString(), previousRegistryCount: prevExclSet.size, v1_46HoldoutAdded: picked.length, totalExcluded: newExcl.length, excludedKeys: newExcl }, null, 2) + '\n', 'utf8');

  const report = {
    engine: 'Engine v1.46', round: 'R1', targetSampleSize: TARGET_SAMPLE_SIZE,
    exhaustiveCoverageOfEligible: picked.length === eligible.length,
    previousExclusionCount: prevExclSet.size, overlapWithPreviousExclusions: overlapCount,
    eligibleModifiedVerses: eligible.length, sampledVerses: picked.length, totalRowsInSample, cleanBefore, cleanAfter,
    netCleanGainInSample: cleanAfter - cleanBefore, regressedInSample: regressed, totalModifiedRowsInSample: totalModifiedInSample, verses: versesReport
  };
  fs.writeFileSync(OUT_REPORT, JSON.stringify(report, null, 2) + '\n', 'utf8');

  console.log(`\n=== ENGINE v1.46 R1 HOLDOUT COMPLETE ===`);
  console.log(`Sampled: ${picked.length}/${eligible.length} eligible verses (exhaustive=${picked.length === eligible.length}) / ${totalRowsInSample} rows | clean ${cleanBefore} -> ${cleanAfter} (+${cleanAfter - cleanBefore}) | regressed=${regressed} | overlap=${overlapCount} | modifiedInSample=${totalModifiedInSample}`);
  console.log(`Updated cumulative exclusions: ${prevExclSet.size} -> ${newExcl.length}`);
}

main();
