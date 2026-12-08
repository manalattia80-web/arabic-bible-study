/**
 * scripts/engine_v1_16_pattern_f_inventory.cjs
 *
 * Read-only inventory of Pattern F OSHB '+' compounds on the approved v397 DB
 * (scratch/v397_approved_backup.db), focusing specifically on 2-part compounds
 * whose two OSHB positions (wStart, wEnd) are aligned to two adjacent Arabic
 * words currently carrying separate literal Strong's IDs instead of the
 * compound Strong's ID.
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const {
  loadAllSources,
  OT_BOOK_MAP,
  getBhsChapterVerse,
  isBiblicalAramaicVerse,
  strongsHebrewMap,
  findOshbCompoundSpanAt
} = require('./full_66_books_audit_helpers.cjs');
const {
  arMatchesHebPart,
  arMatchesFullCompoundSingleWord
} = require('./engine_v1_15_oshb_plus_compound_engine.cjs');
const { getSqlitePath } = require('./engine_v1_11_atomic_closed_pair_swap.cjs');
const { loadProtectedAdjudicatedVerses } = require('./protected_adjudicated_registry.cjs');

const ROOT = path.resolve(__dirname, '..');
const V397_DB = path.join(ROOT, 'scratch/v397_approved_backup.db');
const REPORT_PATH = path.join(ROOT, 'scripts/engine_v1_16_pattern_f_inventory_report.json');
const sqlitePath = getSqlitePath(ROOT);

function queryToFile(sql, outPath) {
  const sf = outPath + '.sql';
  fs.writeFileSync(sf, `.mode list\n.separator "|"\n.output ${outPath.replace(/\\/g, '/')}\n${sql}\n.output stdout\n`, 'utf8');
  try {
    execFileSync(sqlitePath, [V397_DB], { input: `.read ${sf.replace(/\\/g, '/')}\n`, maxBuffer: 64 * 1024 * 1024 });
    return fs.readFileSync(outPath, 'utf8');
  } finally {
    try { fs.unlinkSync(sf); } catch (_) {}
    try { fs.unlinkSync(outPath); } catch (_) {}
  }
}

const { oshbByBook } = loadAllSources();
const protectedSet = loadProtectedAdjudicatedVerses();

const wmRaw = queryToFile(`
  SELECT vr.book_id, vr.chapter_num, vr.verse_num, wm.id, wm.ar_word_position, wm.ar_word,
         COALESCE(wm.strongs_id,''), COALESCE(wm.orig_word_position,''), COALESCE(wm.verified_locator,''),
         COALESCE(wm.orig_morphology,''), COALESCE(wm.morph_pos,''), COALESCE(wm.relation_type,'')
  FROM verses vr
  JOIN word_mappings wm ON wm.verse_id = vr.id
  WHERE vr.book_id <= 39
  ORDER BY vr.book_id, vr.chapter_num, vr.verse_num, wm.ar_word_position;
`, path.join(ROOT, 'scratch/tmp_v16_inv_wm.txt'));

const versesMap = new Map();
for (const line of wmRaw.split('\n')) {
  if (!line) continue;
  const [bStr, chStr, vsStr, id, arPosStr, arWord, strongsId, origPosStr, locator, origMorph, morphPos, relType] = line.split('|');
  const b = parseInt(bStr, 10), ch = parseInt(chStr, 10), vs = parseInt(vsStr, 10);
  const vk = `${b}:${ch}:${vs}`;
  if (!versesMap.has(vk)) versesMap.set(vk, { book: b, ch, vs, rows: [] });
  versesMap.get(vk).rows.push({
    id, arPos: parseInt(arPosStr, 10), arWord,
    strongsId: strongsId || null,
    origPos: origPosStr ? parseInt(origPosStr, 10) : null,
    locator: locator || null,
    origMorph: origMorph || null,
    morphPos: morphPos || null,
    relType: relType || null
  });
}

const wmsRaw = queryToFile(`
  SELECT wms.mapping_id, wms.strongs_id, COALESCE(wms.link_role,''), COALESCE(wms.orig_word_position,'')
  FROM word_mapping_strongs wms
  JOIN word_mappings wm ON wm.id = wms.mapping_id
  JOIN verses vr ON vr.id = wm.verse_id
  WHERE vr.book_id <= 39;
`, path.join(ROOT, 'scratch/tmp_v16_inv_wms.txt'));

const wmsByMapping = new Map();
for (const line of wmsRaw.split('\n')) {
  if (!line) continue;
  const [mId, sId, role, posStr] = line.split('|');
  if (!wmsByMapping.has(mId)) wmsByMapping.set(mId, []);
  wmsByMapping.get(mId).push({ strongsId: sId, role, pos: posStr ? parseInt(posStr, 10) : null });
}

const stats = {
  totalPatternFCompounds: 0,
  patternF_2Part: 0,
  patternF_3PlusPart: 0,
  patternF_inProtected: 0,
  patternF_repeatedInVerse: 0,
  patternF_2Part_unique_nonProtected: 0,
  qualifiedAdjacentInPlacePair: 0,
  qualifiedPassingArabicWitness: 0,
  deferredReasons: {}
};

const byStrongs = new Map();
const qualifiedExamples = [];
const allPatternF2PartVerses = new Set();

for (const [vk, vObj] of versesMap.entries()) {
  const { book, ch, vs, rows } = vObj;
  const [bhsCh, bhsVs] = getBhsChapterVerse(book, ch, vs);
  const oshbTokens = oshbByBook[book] ? oshbByBook[book].get(`${OT_BOOK_MAP[book]}.${bhsCh}.${bhsVs}`) : null;
  if (!oshbTokens) continue;
  const lang = isBiblicalAramaicVerse(book, ch, vs) ? 'aramaic' : 'hebrew';

  const spans = [];
  const seenStarts = new Set();
  const spanStrongsCnt = new Map();
  for (const t of oshbTokens) {
    const sp = findOshbCompoundSpanAt(oshbTokens, t.index);
    if (!sp || seenStarts.has(sp.startIdx)) continue;
    seenStarts.add(sp.startIdx);
    spans.push(sp);
    spanStrongsCnt.set(sp.strongsId, (spanStrongsCnt.get(sp.strongsId) || 0) + 1);
  }
  if (spans.length === 0) continue;

  const posClaimers = new Map();
  for (const r of rows) {
    const isSynt = r.morphPos === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'));
    if (isSynt) continue;
    if (r.origPos) {
      if (!posClaimers.has(r.origPos)) posClaimers.set(r.origPos, new Set());
      posClaimers.get(r.origPos).add(r.id);
    }
    for (const w of (wmsByMapping.get(r.id) || [])) {
      if (w.pos) {
        if (!posClaimers.has(w.pos)) posClaimers.set(w.pos, new Set());
        posClaimers.get(w.pos).add(r.id);
      }
    }
  }

  for (const sp of spans) {
    // Pattern F: NO row in the verse currently carries sp.strongsId
    if (rows.some(r => r.strongsId === sp.strongsId)) continue;
    stats.totalPatternFCompounds++;
    if (sp.parts.length !== 2) {
      stats.patternF_3PlusPart++;
      continue;
    }
    stats.patternF_2Part++;
    allPatternF2PartVerses.add(vk);

    if (protectedSet.has(vk)) { stats.patternF_inProtected++; continue; }
    if (spanStrongsCnt.get(sp.strongsId) !== 1) { stats.patternF_repeatedInVerse++; continue; }
    stats.patternF_2Part_unique_nonProtected++;

    const r1s = rows.filter(r => r.origPos === sp.startIdx && r.morphPos !== 'syntactic_ar');
    const r2s = rows.filter(r => r.origPos === sp.endIdx && r.morphPos !== 'syntactic_ar');
    if (r1s.length !== 1 || r2s.length !== 1) {
      stats.deferredReasons.MISSING_OR_DUPLICATE_IN_PLACE_ROWS = (stats.deferredReasons.MISSING_OR_DUPLICATE_IN_PLACE_ROWS || 0) + 1;
      continue;
    }
    const r1 = r1s[0], r2 = r2s[0];
    if (r2.arPos !== r1.arPos + 1) {
      stats.deferredReasons.NON_ADJACENT_OR_INVERTED_AR_POS = (stats.deferredReasons.NON_ADJACENT_OR_INVERTED_AR_POS || 0) + 1;
      continue;
    }
    const pairIds = new Set([r1.id, r2.id]);
    let extClaim = false;
    for (let p = sp.startIdx; p <= sp.endIdx; p++) {
      const cs = posClaimers.get(p);
      if (cs && [...cs].some(id => !pairIds.has(id))) { extClaim = true; break; }
    }
    if (extClaim) {
      stats.deferredReasons.EXTERNAL_POSITION_CLAIM = (stats.deferredReasons.EXTERNAL_POSITION_CLAIM || 0) + 1;
      continue;
    }
    stats.qualifiedAdjacentInPlacePair++;

    const ar1Ok = arMatchesHebPart(r1.arWord, sp.parts[0]);
    const ar2Ok = arMatchesHebPart(r2.arWord, sp.parts[1]);
    const fused = arMatchesFullCompoundSingleWord(r1.arWord, sp.parts) || arMatchesFullCompoundSingleWord(r2.arWord, sp.parts);
    if (!ar1Ok || !ar2Ok || fused) {
      const k = fused ? 'FUSED_SINGLE_WORD_ARABIC' : 'ARABIC_PART_WITNESS_FAIL';
      stats.deferredReasons[k] = (stats.deferredReasons[k] || 0) + 1;
      continue;
    }

    stats.qualifiedPassingArabicWitness++;
    if (!byStrongs.has(sp.strongsId)) {
      byStrongs.set(sp.strongsId, { strongsId: sp.strongsId, lexicon: strongsHebrewMap.get(sp.strongsId) || '?', lang, count: 0, samplePairs: [] });
    }
    const bs = byStrongs.get(sp.strongsId);
    bs.count++;
    if (bs.samplePairs.length < 3) bs.samplePairs.push(`${OT_BOOK_MAP[book]} ${ch}:${vs}: ${r1.arWord}(${r1.strongsId}) + ${r2.arWord}(${r2.strongsId})`);
    qualifiedExamples.push({
      vk, ref: `${OT_BOOK_MAP[book]} ${ch}:${vs}`, lang, strongsId: sp.strongsId,
      lexicon: strongsHebrewMap.get(sp.strongsId) || null,
      span: `w${sp.startIdx}-w${sp.endIdx}`,
      oshbMorphs: sp.parts.map(p => p.morph),
      r1: { arPos: r1.arPos, arWord: r1.arWord, strongsId: r1.strongsId, wmsCount: (wmsByMapping.get(r1.id) || []).length },
      r2: { arPos: r2.arPos, arWord: r2.arWord, strongsId: r2.strongsId, wmsCount: (wmsByMapping.get(r2.id) || []).length }
    });
  }
}

const topStrongs = [...byStrongs.values()].sort((a, b) => b.count - a.count);
const report = {
  generatedAt: new Date().toISOString(),
  baseDb: 'v397 (bfe7c468451245a96e80f06330988fcb44b59655dc365100a5692dd859fdcc9c)',
  stats,
  distinctQualifiedStrongs: topStrongs.length,
  topQualifiedStrongs: topStrongs,
  allPatternF2PartVerses: [...allPatternF2PartVerses].sort((a, b) => {
    const pa = a.split(':').map(Number), pb = b.split(':').map(Number);
    return (pa[0] - pb[0]) || (pa[1] - pb[1]) || (pa[2] - pb[2]);
  }),
  qualifiedExamples
};
fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2), 'utf8');
console.log('=== ENGINE v1.16 PATTERN F INVENTORY (v397) ===');
console.log(JSON.stringify(stats, null, 2));
console.log(`\nTop Qualified Pattern F Strong's (${topStrongs.length} distinct):`);
for (const s of topStrongs.slice(0, 20)) {
  console.log(`  ${s.strongsId} (${s.lexicon}) [${s.lang}]: ${s.count} pairs | ${s.samplePairs[0]}`);
}
