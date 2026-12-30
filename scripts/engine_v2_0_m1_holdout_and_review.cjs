/**
 * engine_v2_0_m1_holdout_and_review.cjs
 *
 * Draws an expanded 100-verse blind Greek holdout sample from Engine v2.0 — Milestone 1 (Scrivener TR)
 * with strictly 0 overlap with the 5,193 cumulative exclusion list (engine_v1_51_holdout_exclusion_list.json).
 * Outputs:
 *   - scripts/engine_v2_0_m1_holdout_and_review_report.json
 *   - scripts/engine_v2_0_m1_holdout_exclusion_list.json (5,293 verses)
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { TR_BOOK_OSIS_MAP } = require('./full_66_books_audit_helpers.cjs');

const repoRoot = path.resolve(__dirname, '..');
const isWin = process.platform === 'win32';
const sqlitePath = isWin && fs.existsSync(path.join(repoRoot, 'sqlite_dist/sqlite3.exe'))
  ? path.join(repoRoot, 'sqlite_dist/sqlite3.exe')
  : 'sqlite3';

const unionDiffPath = path.join(repoRoot, 'scripts/engine_v2_0_m1_union_frozen_diff.jsonl');
const prevExclPath = path.join(repoRoot, 'scripts/engine_v1_51_holdout_exclusion_list.json');
const dbPath = path.join(repoRoot, 'mobile/assets/bible_study.db');

const prevExclJson = JSON.parse(fs.readFileSync(prevExclPath, 'utf8'));
const prevList = Array.isArray(prevExclJson) ? prevExclJson : (prevExclJson.excludedKeys || prevExclJson.excludedVerses || prevExclJson.verses || prevExclJson.keys || []);
if (prevList.length !== 5193) throw new Error(`Expected 5,193 previous exclusions, got ${prevList.length}`);
const prevExclSet = new Set(prevList);

const unionDiffs = fs.readFileSync(unionDiffPath, 'utf8').split(/\r?\n/).filter(Boolean).map(JSON.parse);

const byVerse = new Map();
for (const d of unionDiffs) {
  const vk = `${d.bookId}:${d.chapter}:${d.verse}`;
  if (!byVerse.has(vk)) byVerse.set(vk, []);
  byVerse.get(vk).push(d);
}

const eligibleVerses = [];
for (const [vk, items] of byVerse.entries()) {
  if (prevExclSet.has(vk)) continue;
  const tracks = Array.from(new Set(items.map(x => x.track))).sort();
  const h = crypto.createHash('sha256').update(`engine_v2_0_m1_holdout_100_v1:${vk}`).digest('hex');
  eligibleVerses.push({ vk, items, tracks, hash: h });
}

// Stratified draw of 100 verses across all 4 tracks (ensuring M1A, M1B, M1C, M1D are all well represented)
const selected = [];
const selectedSet = new Set();
const pickFrom = (pred, limit) => {
  const pool = eligibleVerses.filter(v => !selectedSet.has(v.vk) && pred(v)).sort((a, b) => a.hash.localeCompare(b.hash));
  for (const v of pool) {
    if (selected.length >= 100 || limit <= 0) break;
    selected.push(v);
    selectedSet.add(v.vk);
    limit--;
  }
};

pickFrom(v => v.tracks.includes('M1A_tr_in_place_completion'), 20);
pickFrom(v => v.tracks.includes('M1D_tr_atomic_chain_unblock'), 20);
pickFrom(v => v.tracks.includes('M1B_tr_unique_exact_surface_relocation'), 30);
pickFrom(v => v.tracks.includes('M1C_tr_unique_lemma_surface_relocation'), 30);
pickFrom(() => true, 100 - selected.length);

selected.sort((a, b) => {
  const [ab, ac, av] = a.vk.split(':').map(Number);
  const [bb, bc, bv] = b.vk.split(':').map(Number);
  return ab - bb || ac - bc || av - bv;
});

// Verify 0 overlap with prevExclSet
const overlapCount = selected.filter(v => prevExclSet.has(v.vk)).length;
if (overlapCount !== 0) throw new Error(`Holdout overlap detected: ${overlapCount}`);
if (selected.length !== 100) throw new Error(`Expected 100 holdout verses, got ${selected.length}`);

// Fetch Arabic verse text from DB for context
const whereSql = selected.map(v => {
  const [b, c, vs] = v.vk.split(':');
  return `(book_id=${b} AND chapter_num=${c} AND verse_num=${vs})`;
}).join(' OR ');
const verseTextMap = new Map();
const rawTexts = execFileSync(sqlitePath, [dbPath], {
  input: `.mode tabs\nSELECT book_id || ':' || chapter_num || ':' || verse_num, REPLACE(COALESCE(text_avd_ar,''), char(10), ' ') FROM verses WHERE ${whereSql};\n.quit\n`,
  encoding: 'utf8'
}).replace(/\r/g, '').trim();
for (const line of rawTexts.split('\n')) {
  if (!line) continue;
  const idx = line.indexOf('\t');
  verseTextMap.set(line.slice(0, idx), line.slice(idx + 1));
}

const trackCounts = {};
let totalSampledRows = 0;
const entries = selected.map(v => {
  const [b, ch, vs] = v.vk.split(':').map(Number);
  const ref = `${TR_BOOK_OSIS_MAP[b]} ${ch}:${vs}`;
  const edits = v.items.map(d => {
    totalSampledRows++;
    trackCounts[d.track] = (trackCounts[d.track] || 0) + 1;
    return {
      id: d.id,
      arPos: d.arPos,
      arWord: d.arWord,
      strongsId: d.strongsId,
      track: d.track,
      oldPos: d.before.orig_word_position,
      newPos: d.after.orig_word_position,
      oldSurface: d.before.orig_surface,
      newSurface: d.after.orig_surface,
      newLemma: d.after.orig_word,
      newRobinson: d.after.orig_morphology,
      newMorphPos: d.after.morph_pos,
      newLocator: d.after.verified_locator,
      grammarNotesPreserved: d.before.grammar_notes === d.after.grammar_notes
    };
  });
  return {
    verseKey: v.vk,
    ref,
    arabicVerse: verseTextMap.get(v.vk) || '',
    modifiedRowCount: edits.length,
    edits
  };
});

const report = {
  engineVersion: 'Engine v2.0 — Milestone 1 (Scrivener TR)',
  seed: 'engine_v2_0_m1_holdout_100_v1',
  previousExclusionCount: prevExclSet.size,
  eligibleUnseenVerses: eligibleVerses.length,
  sampledVerseCount: entries.length,
  sampledModifiedRowCount: totalSampledRows,
  overlapWithPreviousExclusions: overlapCount,
  newCumulativeExclusionCount: prevExclSet.size + entries.length,
  trackDistributionInSample: trackCounts,
  allGrammarNotesPreserved: entries.every(e => e.edits.every(x => x.grammarNotesPreserved)),
  entries
};

const reportPath = path.join(repoRoot, 'scripts/engine_v2_0_m1_holdout_and_review_report.json');
fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n', 'utf8');

const newExclList = Array.from(new Set([...prevList, ...selected.map(v => v.vk)])).sort();
const newExclPath = path.join(repoRoot, 'scripts/engine_v2_0_m1_holdout_exclusion_list.json');
fs.writeFileSync(newExclPath, JSON.stringify({
  engine: 'Engine v2.0 — Milestone 1 (Scrivener TR)',
  previousRegistryCount: prevExclSet.size,
  v20M1HoldoutAdded: entries.length,
  totalExcluded: newExclList.length,
  excludedKeys: newExclList
}, null, 2) + '\n', 'utf8');

console.log(JSON.stringify({
  sampledVerseCount: report.sampledVerseCount,
  sampledModifiedRowCount: report.sampledModifiedRowCount,
  eligibleUnseenVerses: report.eligibleUnseenVerses,
  overlapWithPreviousExclusions: report.overlapWithPreviousExclusions,
  newCumulativeExclusionCount: report.newCumulativeExclusionCount,
  trackDistributionInSample: report.trackDistributionInSample,
  allGrammarNotesPreserved: report.allGrammarNotesPreserved
}, null, 2));
