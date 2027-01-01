/**
 * engine_v2_0_m4_holdout_and_review.cjs
 *
 * Draws an expanded 100-verse blind holdout sample from Engine v2.0 — Milestone 4
 * with strictly 0 overlap with the 5,493 cumulative exclusion list (engine_v2_0_m3_holdout_exclusion_list.json).
 * Outputs:
 *   - scripts/engine_v2_0_m4_holdout_and_review_report.json
 *   - scripts/engine_v2_0_m4_holdout_exclusion_list.json (5,593 verses)
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { OT_BOOK_MAP, TR_BOOK_OSIS_MAP } = require('./full_66_books_audit_helpers.cjs');

const repoRoot = path.resolve(__dirname, '..');
const isWin = process.platform === 'win32';
const sqlitePath = isWin && fs.existsSync(path.join(repoRoot, 'sqlite_dist/sqlite3.exe'))
  ? path.join(repoRoot, 'sqlite_dist/sqlite3.exe')
  : 'sqlite3';

const unionDiffPath = path.join(repoRoot, 'scripts/engine_v2_0_m4_union_frozen_diff.jsonl');
const prevExclPath = path.join(repoRoot, 'scripts/engine_v2_0_m3_holdout_exclusion_list.json');
const dbPath = process.env.BASE_DB_PATH || path.join(repoRoot, 'scratch/v424_isolated_m4.db');

const prevExclJson = JSON.parse(fs.readFileSync(prevExclPath, 'utf8'));
const prevList = prevExclJson.excludedKeys || [];
if (prevList.length !== 5493) throw new Error(`Expected 5,493 previous exclusions, got ${prevList.length}`);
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
  const lang = items[0].lang;
  const h = crypto.createHash('sha256').update(`engine_v2_0_m4_holdout_100_v2:${vk}`).digest('hex');
  eligibleVerses.push({ vk, items, tracks, lang, hash: h });
}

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

// Stratified across all 3 languages + all 4 tracks (extra focus on M4C local VSO and Aramaic!)
pickFrom(v => v.lang === 'aramaic', 10);
pickFrom(v => v.tracks.includes('M4D_tr_partial_bracket_unique_chain'), 15);
pickFrom(v => v.tracks.includes('M4B_in_bracket_bracket_unique_chain'), 20);
pickFrom(v => v.tracks.includes('M4C_local_vso_content_word_unblock') && v.lang === 'hebrew', 15);
pickFrom(v => v.tracks.includes('M4C_local_vso_content_word_unblock') && v.lang === 'greek', 15);
pickFrom(v => v.tracks.includes('M4A_in_bracket_verse_unique_chain') && v.lang === 'hebrew', 15);
pickFrom(v => v.tracks.includes('M4A_in_bracket_verse_unique_chain') && v.lang === 'greek', 10);
pickFrom(() => true, 100 - selected.length);

selected.sort((a, b) => {
  const [ab, ac, av] = a.vk.split(':').map(Number);
  const [bb, bc, bv] = b.vk.split(':').map(Number);
  return ab - bb || ac - bc || av - bv;
});

const overlapCount = selected.filter(v => prevExclSet.has(v.vk)).length;
if (overlapCount !== 0) throw new Error(`Holdout overlap detected: ${overlapCount}`);
if (selected.length !== 100) throw new Error(`Expected 100 holdout verses, got ${selected.length}`);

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
const langCounts = { hebrew: 0, aramaic: 0, greek: 0 };
let totalSampledRows = 0;
const entries = selected.map(v => {
  const [b, ch, vs] = v.vk.split(':').map(Number);
  const ref = `${b >= 40 ? TR_BOOK_OSIS_MAP[b] : OT_BOOK_MAP[b]} ${ch}:${vs}`;
  const edits = v.items.map(d => {
    totalSampledRows++;
    trackCounts[d.track] = (trackCounts[d.track] || 0) + 1;
    langCounts[d.lang] = (langCounts[d.lang] || 0) + 1;
    return {
      id: d.id,
      arPos: d.arPos,
      arWord: d.arWord,
      lang: d.lang,
      strongsId: d.strongsId,
      track: d.track,
      oldPos: d.before.orig_word_position,
      newPos: d.after.orig_word_position,
      wasNullMorph: !d.before.orig_morphology,
      newMorph: d.after.orig_morphology,
      newSurface: d.after.orig_surface,
      newLocator: d.after.verified_locator,
      grammarNotesPreserved: d.before.grammar_notes === d.after.grammar_notes
    };
  });
  return {
    verseKey: v.vk,
    ref,
    lang: v.lang,
    arabicVerse: verseTextMap.get(v.vk) || '',
    modifiedRowCount: edits.length,
    edits
  };
});

const report = {
  engineVersion: 'Engine v2.0 — Milestone 4 (Partial-Bracket Monotonic Unique/Bracket-Unique Chains + Local Content-Word VSO/Construct Unblock + TR Partial-Bracket Chain)',
  seed: 'engine_v2_0_m4_holdout_100_v2',
  previousExclusionCount: prevExclSet.size,
  eligibleUnseenVerses: eligibleVerses.length,
  sampledVerseCount: entries.length,
  sampledModifiedRowCount: totalSampledRows,
  overlapWithPreviousExclusions: overlapCount,
  newCumulativeExclusionCount: prevExclSet.size + entries.length,
  trackDistributionInSample: trackCounts,
  langDistributionInSample: langCounts,
  allGrammarNotesPreserved: entries.every(e => e.edits.every(x => x.grammarNotesPreserved)),
  entries
};

fs.writeFileSync(path.join(repoRoot, 'scripts/engine_v2_0_m4_holdout_and_review_report.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');

const newExclList = Array.from(new Set([...prevList, ...selected.map(v => v.vk)])).sort();
fs.writeFileSync(path.join(repoRoot, 'scripts/engine_v2_0_m4_holdout_exclusion_list.json'), JSON.stringify({
  engine: report.engineVersion,
  previousRegistryCount: prevExclSet.size,
  v20M4HoldoutAdded: entries.length,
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
  langDistributionInSample: report.langDistributionInSample,
  allGrammarNotesPreserved: report.allGrammarNotesPreserved
}, null, 2));
