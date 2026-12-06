/**
 * scripts/draw_v1_13_two_sample_generalization_audit.cjs
 *
 * Two-Sample Independent Generalization Audit for Engine v1.13:
 *   - Sample A (20 modified groups: 10 V13-A Hebrew compound pairs + 10 V13-B Greek conj+verb):
 *     Drawn from modified verses with ZERO overlap with all historical excluded keys.
 *   - Sample B (20 unbiased eligible verses):
 *     Drawn from the ENTIRE eligible population (2,007 verses) WITHOUT conditioning on
 *     whether Engine v1.13 modified or deferred them — measuring unbiased recall, precision,
 *     and deferral quality.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { loadAllSources, OT_BOOK_MAP, getBhsChapterVerse } = require('./full_66_books_audit_helpers.cjs');
const { getSqlitePath } = require('./engine_v1_11_atomic_closed_pair_swap.cjs');

const ROOT = path.resolve(__dirname, '..');
const ISO_DB = path.join(ROOT, 'scratch/isolated_full_66books_engine_v1_13.db');
const DIFF_PATH = path.join(ROOT, 'scripts/engine_v1_13_frozen_diff.jsonl');
const CAND_PATH = path.join(ROOT, 'scripts/engine_v1_13_candidate_inventory.json');
const EXCLUDED_PATH = path.join(ROOT, 'scripts/engine_v1_12_holdout_15_verses_report.json');
const OUT_PATH = path.join(ROOT, 'scripts/engine_v1_13_two_sample_audit_report.json');

const hashSort = (seed, item) => crypto.createHash('sha256').update(`${seed}|${item}`).digest('hex');

function loadVerseArabic(sqlite, dbPath, vk) {
  const [b, c, v] = vk.split(':').map(Number);
  const raw = execFileSync(sqlite, ['-separator', '\t', dbPath,
    `SELECT wm.ar_word_position, wm.ar_word, COALESCE(wm.strongs_id,''), COALESCE(wm.orig_word_position,''), COALESCE(wm.orig_surface,'')
     FROM word_mappings wm JOIN verses vr ON vr.id = wm.verse_id
     WHERE vr.book_id=${b} AND vr.chapter_num=${c} AND vr.verse_num=${v}
     ORDER BY wm.ar_word_position;`], { encoding: 'utf8' });
  return raw.trim().split(/\r?\n/).filter(Boolean).map(l => {
    const p = l.split('\t');
    return { arPos: Number(p[0]), arWord: p[1], strongsId: p[2], origPos: p[3], origSurface: p[4] };
  });
}

function loadStatusByVerse(tsvPath) {
  const map = new Map();
  for (const line of fs.readFileSync(tsvPath, 'utf8').trim().split(/\r?\n/)) {
    const f = line.split('\t');
    const vk = f[1].split('#')[0];
    if (!map.has(vk)) map.set(vk, { total: 0, clean: 0 });
    const s = map.get(vk);
    s.total++;
    if (f[3] === '1') s.clean++;
  }
  return map;
}

function main() {
  const sources = loadAllSources();
  const sqlite = getSqlitePath(ROOT);

  // Load historical excluded verse keys from v1.12 holdout report if present
  const excluded = new Set();
  if (fs.existsSync(EXCLUDED_PATH)) {
    const prev = JSON.parse(fs.readFileSync(EXCLUDED_PATH, 'utf8'));
    for (const k of (prev.excludedKeysSample || [])) excluded.add(k);
    for (const v of (prev.verses || [])) if (v.vk) excluded.add(v.vk);
  }

  const diffRows = fs.readFileSync(DIFF_PATH, 'utf8').trim().split(/\r?\n/).filter(Boolean).map(l => JSON.parse(l));
  const groupsById = new Map();
  for (const d of diffRows) {
    if (!groupsById.has(d.pairGroupId)) groupsById.set(d.pairGroupId, { vk: d.vk, rule: d.rule, lang: d.lang, pairGroupId: d.pairGroupId, members: [] });
    groupsById.get(d.pairGroupId).members.push(d);
  }

  const v13aGroups = [...groupsById.values()].filter(g => g.rule === 'V13-A' && !excluded.has(g.vk))
    .sort((a, b) => hashSort('V1_13_SAMPLE_A_HEB', a.pairGroupId).localeCompare(hashSort('V1_13_SAMPLE_A_HEB', b.pairGroupId)));
  const v13bGroups = [...groupsById.values()].filter(g => g.rule === 'V13-B' && !excluded.has(g.vk))
    .sort((a, b) => hashSort('V1_13_SAMPLE_A_GRK', a.pairGroupId).localeCompare(hashSort('V1_13_SAMPLE_A_GRK', b.pairGroupId)));

  const sampleAGroups = [...v13aGroups.slice(0, 10), ...v13bGroups.slice(0, 10)];
  const sampleAVerses = new Set(sampleAGroups.map(g => g.vk));

  const cand = JSON.parse(fs.readFileSync(CAND_PATH, 'utf8'));
  const modifiedVerseSet = new Set(cand.modifiedVerses);
  const eligiblePool = cand.eligibleVerses.filter(vk => !excluded.has(vk) && !sampleAVerses.has(vk))
    .sort((a, b) => hashSort('V1_13_SAMPLE_B_UNBIASED', a).localeCompare(hashSort('V1_13_SAMPLE_B_UNBIASED', b)));
  const sampleBVerses = eligiblePool.slice(0, 20);

  const baseStatus = loadStatusByVerse(path.join(ROOT, 'scratch/status_434351_v393_baseline.tsv'));
  const isoStatus = loadStatusByVerse(path.join(ROOT, 'scratch/status_434351_v1_13_isolated.tsv'));

  function getSourceLine(vk) {
    const [b, c, v] = vk.split(':').map(Number);
    if (b <= 39) {
      const [bc, bv] = getBhsChapterVerse(b, c, v);
      const toks = (sources.oshbByBook[b] && sources.oshbByBook[b].get(`${OT_BOOK_MAP[b]}.${bc}.${bv}`)) || [];
      return toks.map(t => `w${t.index}:${t.text}(${t.lemma}|${t.morph})`).join(' ');
    }
    const toks = (sources.sblByBook[b] && sources.sblByBook[b].get(`${c}:${v}`)) || [];
    return toks.map(t => `w${t.index}:${t.surfaceClean}(${t.lemma}|${t.morph})`).join(' ');
  }

  const sampleADetails = sampleAGroups.map(g => {
    const arRows = loadVerseArabic(sqlite, ISO_DB, g.vk);
    return {
      vk: g.vk, rule: g.rule, lang: g.lang, pairGroupId: g.pairGroupId,
      arabicVerse: arRows.map(r => `#${r.arPos}:${r.arWord}`).join(' '),
      sourceTokens: getSourceLine(g.vk),
      changes: g.members.map(m => ({
        role: m.role, arPos: m.arPos, arWord: m.arWord,
        before: { strongsId: m.before.strongsId, origPos: m.before.origPos, origSurface: m.before.origSurface, origMorph: m.before.origMorph },
        after: { strongsId: m.after.strongsId, origPos: m.after.origPos, origSurface: m.after.origSurface, origMorph: m.after.origMorph, relationType: m.after.relationType },
        wmsComponents: m.wmsComponents
      })),
      wholeVerseBefore: baseStatus.get(g.vk),
      wholeVerseAfter: isoStatus.get(g.vk)
    };
  });

  const sampleBDetails = sampleBVerses.map(vk => {
    const wasModified = modifiedVerseSet.has(vk);
    const modGroups = [...groupsById.values()].filter(g => g.vk === vk);
    const bSt = baseStatus.get(vk) || { total: 0, clean: 0 };
    const iSt = isoStatus.get(vk) || { total: 0, clean: 0 };
    return {
      vk,
      lang: Number(vk.split(':')[0]) <= 39 ? 'hebrew' : 'greek',
      wasModified,
      modifiedGroupCount: modGroups.length,
      rulesApplied: [...new Set(modGroups.map(g => g.rule))],
      wholeVerseBefore: bSt,
      wholeVerseAfter: iSt,
      cleanDelta: iSt.clean - bSt.clean
    };
  });

  const report = {
    engineVersion: 'v1.13',
    sampleA_modifiedBatchContextualAudit: {
      seed: 'V1_13_SAMPLE_A_HEB / V1_13_SAMPLE_A_GRK',
      count: sampleADetails.length,
      v13aCount: sampleADetails.filter(x => x.rule === 'V13-A').length,
      v13bCount: sampleADetails.filter(x => x.rule === 'V13-B').length,
      wholeVerseCleanRecordsBefore: sampleADetails.reduce((s, x) => s + (x.wholeVerseBefore?.clean || 0), 0),
      wholeVerseCleanRecordsAfter: sampleADetails.reduce((s, x) => s + (x.wholeVerseAfter?.clean || 0), 0),
      wholeVerseTotalRecords: sampleADetails.reduce((s, x) => s + (x.wholeVerseAfter?.total || 0), 0),
      items: sampleADetails
    },
    sampleB_unbiasedEligiblePopulationAudit: {
      seed: 'V1_13_SAMPLE_B_UNBIASED',
      eligiblePopulationSize: cand.eligibleVerses.length,
      count: sampleBDetails.length,
      modifiedVersesInSample: sampleBDetails.filter(x => x.wasModified).length,
      deferredOnlyVersesInSample: sampleBDetails.filter(x => !x.wasModified).length,
      wholeVerseCleanRecordsBefore: sampleBDetails.reduce((s, x) => s + x.wholeVerseBefore.clean, 0),
      wholeVerseCleanRecordsAfter: sampleBDetails.reduce((s, x) => s + x.wholeVerseAfter.clean, 0),
      wholeVerseTotalRecords: sampleBDetails.reduce((s, x) => s + x.wholeVerseAfter.total, 0),
      items: sampleBDetails
    }
  };

  fs.writeFileSync(OUT_PATH, JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.log('=== SAMPLE A (20 Modified Groups: 10 V13-A + 10 V13-B) ===');
  for (const x of sampleADetails) {
    console.log(`\n[${x.rule}] ${x.vk}`);
    console.log(`  AR : ${x.arabicVerse}`);
    console.log(`  SRC: ${x.sourceTokens}`);
    for (const c of x.changes) {
      console.log(`  CHG (${c.role}) #${c.arPos} «${c.arWord}»: ${c.before.strongsId}@w${c.before.origPos}(${c.before.origSurface}) -> ${c.after.strongsId}@w${c.after.origPos}(${c.after.origSurface}|${c.after.origMorph}) wms=${JSON.stringify(c.wmsComponents ? c.wmsComponents.map(w => w.strongsId+'@w'+w.pos) : 'unchanged')}`);
    }
  }
  console.log('\n=== SAMPLE B (20 Unbiased Eligible Verses) ===');
  console.log(`Modified: ${report.sampleB_unbiasedEligiblePopulationAudit.modifiedVersesInSample}/20 | Deferred-only: ${report.sampleB_unbiasedEligiblePopulationAudit.deferredOnlyVersesInSample}/20 | Clean records: ${report.sampleB_unbiasedEligiblePopulationAudit.wholeVerseCleanRecordsBefore} -> ${report.sampleB_unbiasedEligiblePopulationAudit.wholeVerseCleanRecordsAfter} / ${report.sampleB_unbiasedEligiblePopulationAudit.wholeVerseTotalRecords}`);
}

main();
