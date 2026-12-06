/**
 * scripts/draw_v1_14_independent_holdout_15.cjs
 *
 * FAIL-FAST cumulative exclusion registry (>= 3,520 unique keys) + 15-verse independent
 * holdout sampler for Engine v1.14 (reviewing BOTH modified records AND auto-passing
 * records in each sampled verse).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { loadAllSources, OT_BOOK_MAP, getBhsChapterVerse } = require('./full_66_books_audit_helpers.cjs');
const { getSqlitePath } = require('./engine_v1_11_atomic_closed_pair_swap.cjs');
const { loadProtectedAdjudicatedVerses } = require('./protected_adjudicated_registry.cjs');

const ROOT = path.resolve(__dirname, '..');
const ISO_DB = path.join(ROOT, 'scratch/isolated_full_66books_engine_v1_14.db');
const DIFF_PATH = path.join(ROOT, 'scripts/engine_v1_14_frozen_diff.jsonl');
const OUT_EXCL = path.join(ROOT, 'scripts/engine_v1_14_holdout_exclusion_list.json');
const OUT_REPORT = path.join(ROOT, 'scripts/engine_v1_14_holdout_15_verses_report.json');

const hashSort = (seed, item) => crypto.createHash('sha256').update(`${seed}|${item}`).digest('hex');

function buildCumulativeExclusionList() {
  const excluded = new Set();
  const sourceCounts = {};
  const addKey = (vk, bucket) => {
    if (!/^\d+:\d+:\d+$/.test(vk)) return;
    const [b, c, v] = vk.split(':').map(Number);
    if (b >= 1 && b <= 66 && c >= 1 && v >= 1) {
      excluded.add(vk);
      sourceCounts[bucket] = (sourceCounts[bucket] || 0) + 1;
    }
  };

  // 1. Cumulative v1.13.1 exclusion registry (3,484 keys)
  const v13Excl = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/engine_v1_13_holdout_exclusion_list.json'), 'utf8'));
  for (const k of (v13Excl.excludedKeys || [])) addKey(k, 'v1_13_1_cumulative_registry');

  // 2. Latest v1.13.1 fresh two-sample report (40 verses from e2f2212)
  const v13Latest = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/engine_v1_13_two_sample_audit_report.json'), 'utf8'));
  for (const x of (v13Latest.sampleA_modifiedBatchContextualAudit?.items || [])) addKey(x.vk, 'v1_13_1_latest_A');
  for (const x of (v13Latest.sampleB_unbiasedEligiblePopulationAudit?.items || [])) addKey(x.vk, 'v1_13_1_latest_B');

  // 3. Protected 92 verses + v1.14 gate fixtures
  for (const vk of loadProtectedAdjudicatedVerses()) addKey(vk, 'protected_92');
  const v14Fix = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/engine_v1_14_v395_gate_fixtures.json'), 'utf8'));
  for (const k of Object.keys(v14Fix)) addKey(k, 'v1_14_gate_fixtures');

  if (excluded.size < 3520) throw new Error(`FAIL-FAST: Cumulative exclusion list too small (${excluded.size} < 3520)`);

  const sortedKeys = [...excluded].sort((a, b) => {
    const [ab, ac, av] = a.split(':').map(Number);
    const [bb, bc, bv] = b.split(':').map(Number);
    return ab - bb || ac - bc || av - bv;
  });
  const payload = JSON.stringify({
    version: 'engine_v1.14_cumulative_holdout_exclusion_list',
    totalExcludedVerses: sortedKeys.length,
    sourceCounts,
    excludedKeys: sortedKeys
  }, null, 2) + '\n';
  fs.writeFileSync(OUT_EXCL, payload, 'utf8');
  const sha = crypto.createHash('sha256').update(payload).digest('hex');
  return { excluded, sha };
}

function loadStatusByVerse(tsvPath) {
  const m = new Map();
  for (const l of fs.readFileSync(tsvPath, 'utf8').trim().split(/\r?\n/)) {
    const f = l.split('\t');
    const vk = f[1].split('#')[0];
    if (!m.has(vk)) m.set(vk, { total: 0, clean: 0, rows: [] });
    const s = m.get(vk);
    s.total++;
    if (f[3] === '1') s.clean++;
    s.rows.push({ id: f[0], arWord: f[2], clean: f[3] === '1' });
  }
  return m;
}

function main() {
  const { excluded, sha } = buildCumulativeExclusionList();
  const sources = loadAllSources();
  const sq = getSqlitePath(ROOT);

  const diffs = fs.readFileSync(DIFF_PATH, 'utf8').trim().split(/\r?\n/).filter(Boolean).map(JSON.parse);
  const diffSha = crypto.createHash('sha256').update(fs.readFileSync(DIFF_PATH)).digest('hex');
  const eligibleDiffs = diffs.filter(d => !excluded.has(d.vk))
    .sort((a, b) => hashSort('V1_14_INDEPENDENT_HOLDOUT_15', a.vk).localeCompare(hashSort('V1_14_INDEPENDENT_HOLDOUT_15', b.vk)));

  const sampled = eligibleDiffs.slice(0, 15);
  const overlap = sampled.filter(d => excluded.has(d.vk)).length;
  if (overlap !== 0) throw new Error(`FATAL: Overlap detected (${overlap})`);

  const baseSt = loadStatusByVerse(path.join(ROOT, 'scratch/status_434351_v395_baseline.tsv'));
  const isoSt = loadStatusByVerse(path.join(ROOT, 'scratch/status_434351_v1_14_isolated.tsv'));

  const items = sampled.map(d => {
    const [b, c, v] = d.vk.split(':').map(Number);
    const [bc, bv] = getBhsChapterVerse(b, c, v);
    const toks = (sources.oshbByBook[b] && sources.oshbByBook[b].get(`${OT_BOOK_MAP[b]}.${bc}.${bv}`)) || [];
    const arRaw = execFileSync(sq, ['-separator', '\t', ISO_DB,
      `SELECT wm.ar_word_position, wm.ar_word, COALESCE(wm.strongs_id,''), COALESCE(wm.orig_word_position,''), COALESCE(wm.orig_surface,'')
       FROM word_mappings wm JOIN verses vr ON vr.id=wm.verse_id
       WHERE vr.book_id=${b} AND vr.chapter_num=${c} AND vr.verse_num=${v} ORDER BY wm.ar_word_position;`], { encoding: 'utf8' });
    const arRows = arRaw.trim().split(/\r?\n/).filter(Boolean).map(l => {
      const p = l.split('\t');
      return { arPos: +p[0], arWord: p[1], strongsId: p[2], origPos: p[3], origSurface: p[4] };
    });
    return {
      vk: d.vk,
      arPos: d.arPos,
      arWord: d.arWord,
      strongsId: d.after.strongsId,
      origPos: d.after.origPos,
      before: { origWord: d.before.origWord, origSurface: d.before.origSurface, origMorph: d.before.origMorph },
      after: { origWord: d.after.origWord, origSurface: d.after.origSurface, origMorph: d.after.origMorph, morphPos: d.after.morphPos, morphCase: d.after.morphCase },
      arabicVerse: arRows.map(r => `#${r.arPos}:${r.arWord}(${r.strongsId}@w${r.origPos})`).join(' '),
      sourceTokens: toks.map(t => `w${t.index}:${t.text}(${t.lemma}|${t.morph})`).join(' '),
      wholeVerseBefore: { clean: baseSt.get(d.vk).clean, total: baseSt.get(d.vk).total },
      wholeVerseAfter: { clean: isoSt.get(d.vk).clean, total: isoSt.get(d.vk).total }
    };
  });

  const report = {
    engineVersion: 'v1.14',
    frozenDiffSha256: diffSha,
    cumulativeExclusionListPath: 'scripts/engine_v1_14_holdout_exclusion_list.json',
    cumulativeExclusionListSha256: sha,
    exclusionListUniqueKeys: excluded.size,
    overlapWithExclusionList: overlap,
    sampleCount: items.length,
    wholeVerseCleanBefore: items.reduce((s, x) => s + x.wholeVerseBefore.clean, 0),
    wholeVerseCleanAfter: items.reduce((s, x) => s + x.wholeVerseAfter.clean, 0),
    wholeVerseTotalRecords: items.reduce((s, x) => s + x.wholeVerseAfter.total, 0),
    items
  };
  fs.writeFileSync(OUT_REPORT, JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.log(`Cumulative exclusions: ${excluded.size} (SHA-256: ${sha}) | overlap=${overlap} | sampled=${items.length}`);
  for (const x of items) {
    console.log(`${x.vk} #${x.arPos} «${x.arWord}» ${x.strongsId}@w${x.origPos}: (${x.before.origWord}|${x.before.origSurface}|${x.before.origMorph}) -> (${x.after.origWord}|${x.after.origSurface}|${x.after.origMorph}) | verse clean ${x.wholeVerseBefore.clean}->${x.wholeVerseAfter.clean}/${x.wholeVerseAfter.total}`);
  }
}

main();
