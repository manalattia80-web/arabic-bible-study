/**
 * scripts/engine_v1_37_holdout_and_review.cjs
 *
 * Draws a fresh 25-verse stratified holdout sample from Engine v1.37 union modified verses,
 * strictly disjoint (0 overlap) from the cumulative exclusion list (4,627 verses in v1.36),
 * audits each modified row with full Arabic/source context, and writes:
 *   - scripts/engine_v1_37_holdout_and_review_report.json
 *   - scripts/engine_v1_37_holdout_exclusion_list.json
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { loadAllSources, OT_BOOK_MAP, getBhsChapterVerse } = require('./full_66_books_audit_helpers.cjs');

const ROOT = path.resolve(__dirname, '..');
const PREV_EXCL = path.join(ROOT, 'scripts/engine_v1_36_holdout_exclusion_list.json');
const UNION_DIFF = path.join(ROOT, 'scripts/engine_v1_37_union_frozen_diff.jsonl');
const BASE_STATUS = path.join(ROOT, 'scratch/v413_base_status.tsv');
const AFTER_STATUS = path.join(ROOT, 'scratch/v1_37_union_status.tsv');
const AFTER_DB = path.join(ROOT, 'scratch/isolated_v1_37_union.db');
const OUT_REPORT = path.join(ROOT, 'scripts/engine_v1_37_holdout_and_review_report.json');
const OUT_EXCL = path.join(ROOT, 'scripts/engine_v1_37_holdout_exclusion_list.json');

function resolveSqliteBin() {
  const localWin = path.join(ROOT, 'sqlite_dist', 'sqlite3.exe');
  if (fs.existsSync(localWin)) return localWin;
  return 'sqlite3';
}
function loadStatus(p) {
  const m = new Map();
  for (const l of fs.readFileSync(p, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const [id, ref, , ov, lex, surf, morph, loc] = l.split('\t');
    m.set(id, { vk: ref.split('#')[0], overall: ov === '1', lexical: lex === '1', lemmaSurface: surf === '1', morphology: morph === '1', sourceLocator: loc === '1' });
  }
  return m;
}
function detScore(vk) {
  return crypto.createHash('sha256').update(`v1.37-holdout-r1|${vk}`).digest('hex');
}

function main() {
  const prevExclObj = JSON.parse(fs.readFileSync(PREV_EXCL, 'utf8'));
  const prevExclList = Array.isArray(prevExclObj) ? prevExclObj : (prevExclObj.excludedKeys || prevExclObj.excludedVerses || prevExclObj.verses || []);
  const prevExclSet = new Set(prevExclList);
  if (prevExclSet.size < 4627) throw new Error(`Expected >= 4627 previous exclusions, got ${prevExclSet.size}`);

  const diffs = fs.readFileSync(UNION_DIFF, 'utf8').trim().split(/\r?\n/).filter(Boolean).map(l => JSON.parse(l));
  const byVk = new Map();
  for (const d of diffs) {
    if (!byVk.has(d.vk)) byVk.set(d.vk, []);
    byVk.get(d.vk).push(d);
  }

  // Filter eligible verses (0 overlap with prevExclSet)
  const eligible = [];
  for (const [vk, list] of byVk.entries()) {
    if (prevExclSet.has(vk)) continue;
    const slices = [...new Set(list.map(x => x.slice))];
    const langs = [...new Set(list.map(x => x.lang))];
    eligible.push({ vk, list, slices, langs, score: detScore(vk) });
  }
  eligible.sort((a, b) => a.score.localeCompare(b.score));

  // Stratified pick up to 25 verses covering all active slices & languages
  const picked = [];
  const pickedSet = new Set();
  const takeWhere = (pred, maxN) => {
    let n = 0;
    for (const e of eligible) {
      if (picked.length >= 25 || n >= maxN) break;
      if (pickedSet.has(e.vk)) continue;
      if (pred(e)) { picked.push(e); pickedSet.add(e.vk); n++; }
    }
  };

  takeWhere(e => e.langs.includes('aramaic'), 2);
  takeWhere(e => e.slices.some(s => s.startsWith('slice3_')), 6);
  takeWhere(e => e.slices.some(s => s.startsWith('slice1_')) && e.langs.includes('hebrew'), 6);
  takeWhere(e => e.slices.some(s => s.startsWith('slice1_')) && e.langs.includes('greek'), 4);
  takeWhere(e => e.slices.some(s => s.startsWith('slice2_')) && e.langs.includes('hebrew'), 4);
  takeWhere(e => e.slices.some(s => s.startsWith('slice2_')) && e.langs.includes('greek'), 4);
  takeWhere(() => true, 25);

  const overlapCount = picked.filter(p => prevExclSet.has(p.vk)).length;
  if (overlapCount !== 0) throw new Error(`Holdout overlap detected: ${overlapCount}`);

  const baseSt = loadStatus(BASE_STATUS);
  const afterSt = loadStatus(AFTER_STATUS);
  const { oshbByBook, sblByBook } = loadAllSources();
  const sqlitePath = resolveSqliteBin();

  let totalRowsInSample = 0, cleanBefore = 0, cleanAfter = 0, regressed = 0, totalModifiedInSample = 0;
  const versesReport = [];

  for (const p of picked) {
    const [book, ch, vs] = p.vk.split(':').map(Number);
    const isGreek = book >= 40;
    const raw = execFileSync(sqlitePath, ['-batch', '-noheader', '-separator', '\t', AFTER_DB,
      `SELECT wm.id, wm.ar_word_position, wm.ar_word, COALESCE(wm.orig_word_position,0), COALESCE(wm.strongs_id,''), COALESCE(wm.orig_word,''), COALESCE(wm.orig_surface,''), COALESCE(wm.orig_morphology,'') FROM word_mappings wm JOIN verses vr ON vr.id=wm.verse_id WHERE vr.book_id=${book} AND vr.chapter_num=${ch} AND vr.verse_num=${vs} ORDER BY wm.ar_word_position;`
    ], { encoding: 'utf8' });

    const rows = raw.trim().split('\n').filter(Boolean).map(l => {
      const a = l.split('\t');
      return { id: a[0], arPos: +a[1], arWord: a[2], origPos: +a[3], strongsId: a[4], origWord: a[5], origSurface: a[6], origMorph: a[7] };
    });
    const arText = rows.map(r => `#${r.arPos}:${r.arWord}`).join(' ');

    let tokens = null;
    if (isGreek) tokens = sblByBook[book] ? sblByBook[book].get(`${ch}:${vs}`) : [];
    else {
      const [bCh, bVs] = getBhsChapterVerse(book, ch, vs);
      tokens = oshbByBook[book] ? oshbByBook[book].get(`${OT_BOOK_MAP[book]}.${bCh}.${bVs}`) : [];
    }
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
      return {
        id: d.id, slice: d.slice, subSlice: d.subSlice, lang: d.lang,
        arPos: d.arPos, arWord: d.arWord,
        before: d.before, after: d.after,
        strongsLocked: d.locks.strongs_id,
        nowClean: Boolean(a && a.overall)
      };
    });

    versesReport.push({
      vk: p.vk, lang: p.langs[0], slices: p.slices,
      arabicVerse: arText,
      sourceTokens: srcText,
      modifiedRows: modDetails
    });
  }

  const newExcl = [...prevExclSet, ...picked.map(p => p.vk)].sort();
  fs.writeFileSync(OUT_EXCL, JSON.stringify({
    engine: 'Engine v1.37',
    generatedAt: new Date().toISOString(),
    previousRegistryCount: prevExclSet.size,
    v1_37HoldoutAdded: picked.length,
    totalExcluded: newExcl.length,
    excludedKeys: newExcl
  }, null, 2) + '\n', 'utf8');

  const report = {
    engine: 'Engine v1.37',
    round: 'R1',
    previousExclusionCount: prevExclSet.size,
    overlapWithPreviousExclusions: overlapCount,
    eligibleModifiedVerses: eligible.length,
    sampledVerses: picked.length,
    totalRowsInSample,
    cleanBefore,
    cleanAfter,
    netCleanGainInSample: cleanAfter - cleanBefore,
    regressedInSample: regressed,
    totalModifiedRowsInSample: totalModifiedInSample,
    verses: versesReport
  };
  fs.writeFileSync(OUT_REPORT, JSON.stringify(report, null, 2) + '\n', 'utf8');

  console.log(`\n=== ENGINE v1.37 R1 HOLDOUT COMPLETE ===`);
  console.log(`Sampled: ${picked.length} verses / ${totalRowsInSample} rows | clean ${cleanBefore} -> ${cleanAfter} (+${cleanAfter - cleanBefore}) | regressed=${regressed} | overlap=${overlapCount} | modifiedInSample=${totalModifiedInSample}`);
  console.log(`Updated cumulative exclusions: ${prevExclSet.size} -> ${newExcl.length}`);
  for (const v of versesReport) {
    console.log(`\n[${v.vk} | ${v.lang} | ${v.slices.join(',')}]`);
    console.log(`  AR : ${v.arabicVerse}`);
    console.log(`  SRC: ${v.sourceTokens}`);
    for (const m of v.modifiedRows) {
      console.log(`  MOD: #${m.arPos} ${m.arWord} (${m.subSlice}) | S=${m.strongsLocked} | before=${JSON.stringify(m.before)} -> after=${JSON.stringify(m.after)} | clean=${m.nowClean}`);
    }
  }
}

main();
