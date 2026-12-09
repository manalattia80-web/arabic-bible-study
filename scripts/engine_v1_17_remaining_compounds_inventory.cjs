/**
 * scripts/engine_v1_17_remaining_compounds_inventory.cjs
 *
 * Comprehensive read-only inventory of ALL 784 OSHB '+' compounds remaining on v398
 * (after v1.15.1 + v1.16), separating:
 *   - Already 4-axis clean compounds
 *   - Remaining alerted compounds by exact deferral reason & affected record count
 *   - Full inspection of ALL 3-part (13) and 4-part (2) compounds
 *   - Breakdown of remaining fixed-position 2-part compounds (including Aramaic H5665 & translated names)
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
const { validateCanonicalLocator } = require('./locator_validator_helper.cjs');
const { getSqlitePath } = require('./engine_v1_11_atomic_closed_pair_swap.cjs');
const { loadProtectedAdjudicatedVerses } = require('./protected_adjudicated_registry.cjs');

const ROOT = path.resolve(__dirname, '..');
const V398_DB = path.join(ROOT, 'scratch/v398_approved_backup.db');
const AUDITOR = path.join(ROOT, 'scripts/audit_full_66_books_readonly.cjs');
const STATUS_DUMP = path.join(ROOT, 'scratch/v398_audit_status_v17_inv.tsv');
const REPORT_PATH = path.join(ROOT, 'scripts/engine_v1_17_remaining_compounds_inventory_report.json');
const sqlitePath = getSqlitePath(ROOT);

function queryToFile(sql, outPath) {
  const sf = outPath + '.sql';
  fs.writeFileSync(sf, `.mode list\n.separator "|"\n.output ${outPath.replace(/\\/g, '/')}\n${sql}\n.output stdout\n`, 'utf8');
  try {
    execFileSync(sqlitePath, [V398_DB], { input: `.read ${sf.replace(/\\/g, '/')}\n`, maxBuffer: 64 * 1024 * 1024 });
    return fs.readFileSync(outPath, 'utf8');
  } finally {
    try { fs.unlinkSync(sf); } catch (_) {}
    try { fs.unlinkSync(outPath); } catch (_) {}
  }
}

console.log('Running frozen contextual auditor on approved v398 DB...');
execFileSync(process.execPath, [AUDITOR, '--dump-status', STATUS_DUMP], {
  env: { ...process.env, AUDIT_DB_PATH: V398_DB },
  stdio: 'pipe',
  maxBuffer: 64 * 1024 * 1024
});
const statusMap = new Map();
for (const l of fs.readFileSync(STATUS_DUMP, 'utf8').split('\n')) {
  if (!l.trim()) continue;
  const [id, , , overall, lex, surf, morph, loc] = l.split('\t');
  statusMap.set(id, {
    overall: overall === '1', lexical: lex === '1', lemmaSurface: surf === '1', morphology: morph === '1', sourceLocator: loc === '1'
  });
}
try { fs.unlinkSync(STATUS_DUMP); } catch (_) {}

const { oshbByBook } = loadAllSources();
const protectedSet = loadProtectedAdjudicatedVerses();

const wmRaw = queryToFile(`
  SELECT vr.book_id, vr.chapter_num, vr.verse_num, wm.id, wm.ar_word_position, wm.ar_word,
         COALESCE(wm.strongs_id,''), COALESCE(wm.orig_word_position,''), COALESCE(wm.verified_locator,''),
         COALESCE(wm.orig_morphology,''), COALESCE(wm.morph_pos,''), COALESCE(wm.relation_type,''),
         COALESCE(wm.morph_source,'')
  FROM verses vr
  JOIN word_mappings wm ON wm.verse_id = vr.id
  WHERE vr.book_id <= 39
  ORDER BY vr.book_id, vr.chapter_num, vr.verse_num, wm.ar_word_position;
`, path.join(ROOT, 'scratch/tmp_v17_inv_wm.txt'));

const versesByBhsKey = new Map();
for (const line of wmRaw.split('\n')) {
  if (!line) continue;
  const [bStr, chStr, vsStr, id, arPosStr, arWord, strongsId, origPosStr, locator, origMorph, morphPos, relType, morphSource] = line.split('|');
  const b = parseInt(bStr, 10), ch = parseInt(chStr, 10), vs = parseInt(vsStr, 10);
  const [bhsCh, bhsVs] = getBhsChapterVerse(b, ch, vs);
  const bhsKey = `${b}:${bhsCh}:${bhsVs}`;
  if (!versesByBhsKey.has(bhsKey)) versesByBhsKey.set(bhsKey, { book: b, ch, vs, bhsCh, bhsVs, vk: `${b}:${ch}:${vs}`, rows: [] });
  versesByBhsKey.get(bhsKey).rows.push({
    id, arPos: parseInt(arPosStr, 10), arWord,
    strongsId: strongsId || null,
    origPos: origPosStr ? parseInt(origPosStr, 10) : null,
    locator: locator || null,
    origMorph: origMorph || null,
    morphPos: morphPos || null,
    relType: relType || null,
    morphSource: morphSource || null,
    status: statusMap.get(id) || null
  });
}

const stats = {
  totalCompoundsInOshb: 0,
  alreadyCleanOnV398: 0,
  alreadyCleanRowsOnV398: 0,
  remainingAlertedCompounds: 0,
  remainingByReason: {}, // reason -> { compounds, affectedRows }
  multiPart34Count: 0
};

const addReason = (reason, affectedRows) => {
  if (!stats.remainingByReason[reason]) stats.remainingByReason[reason] = { compounds: 0, affectedRows: 0 };
  stats.remainingByReason[reason].compounds++;
  stats.remainingByReason[reason].affectedRows += affectedRows;
};

const multiPart34Details = [];
const fixedPositionRemainingSamples = {};

for (let b = 1; b <= 39; b++) {
  const bk = OT_BOOK_MAP[b];
  const vMap = oshbByBook[b];
  for (const [osis, tokens] of vMap.entries()) {
    const om = osis.match(/\.(\d+)\.(\d+)$/);
    if (!om) continue;
    const bhsCh = parseInt(om[1], 10), bhsVs = parseInt(om[2], 10);
    const bhsKey = `${b}:${bhsCh}:${bhsVs}`;

    const spans = [];
    const seenStarts = new Set();
    const spanCnt = new Map();
    for (const t of tokens) {
      const sp = findOshbCompoundSpanAt(tokens, t.index);
      if (!sp || seenStarts.has(sp.startIdx)) continue;
      seenStarts.add(sp.startIdx);
      spans.push(sp);
      spanCnt.set(sp.strongsId, (spanCnt.get(sp.strongsId) || 0) + 1);
    }
    if (spans.length === 0) continue;

    const vObj = versesByBhsKey.get(bhsKey);
    for (const sp of spans) {
      stats.totalCompoundsInOshb++;
      if (!vObj) {
        stats.remainingAlertedCompounds++;
        addReason('OSHB_PSALM_SUPERSCRIPTION', 0);
        continue;
      }

      const { ch, vs, vk, rows } = vObj;
      const lang = isBiblicalAramaicVerse(b, ch, vs) ? 'aramaic' : 'hebrew';
      const inSpanRows = rows.filter(r => r.origPos && r.origPos >= sp.startIdx && r.origPos <= sp.endIdx && r.morphPos !== 'syntactic_ar');
      const sameStrongsInSpan = inSpanRows.filter(r => r.strongsId === sp.strongsId);

      // Check if already clean on v398 (either Class 1 range clean or Class 2 full partners clean)
      const isCleanClass1 = sameStrongsInSpan.length === 1 &&
        sameStrongsInSpan[0].locator && sameStrongsInSpan[0].locator.endsWith(`.w${sp.startIdx}-w${sp.endIdx}`) &&
        sameStrongsInSpan[0].status?.overall;
      const isCleanClass2 = sameStrongsInSpan.length === sp.parts.length &&
        sameStrongsInSpan.every(r => r.status?.overall);

      if (isCleanClass1 || isCleanClass2) {
        stats.alreadyCleanOnV398++;
        stats.alreadyCleanRowsOnV398 += sameStrongsInSpan.length;
        continue;
      }

      stats.remainingAlertedCompounds++;
      const affectedRows = inSpanRows.length;

      // Record ALL 3-part & 4-part compounds in detail
      if (sp.parts.length >= 3) {
        stats.multiPart34Count++;
        multiPart34Details.push({
          ref: `${bk} ${ch}:${vs}`,
          vk,
          lang,
          strongsId: sp.strongsId,
          lexicon: strongsHebrewMap.get(sp.strongsId) || null,
          partCount: sp.parts.length,
          span: `w${sp.startIdx}-w${sp.endIdx}`,
          isProtected: protectedSet.has(vk),
          isRepeatedInVerse: spanCnt.get(sp.strongsId) > 1,
          oshbParts: sp.parts.map(p => ({ w: p.index, text: p.text, morph: p.morph })),
          inSpanDbRows: inSpanRows.map(r => ({
            arPos: r.arPos, arWord: r.arWord, strongsId: r.strongsId, origPos: r.origPos, locator: r.locator, clean: r.status?.overall
          })),
          allSameStrongsInVerse: rows.filter(r => r.strongsId === sp.strongsId).map(r => ({
            arPos: r.arPos, arWord: r.arWord, origPos: r.origPos, locator: r.locator
          }))
        });
      }

      // Classify primary deferral reason
      let reason = 'OTHER';
      if (protectedSet.has(vk)) {
        reason = 'PROTECTED_92_VERSES';
      } else if (spanCnt.get(sp.strongsId) > 1) {
        reason = 'REPEATED_COMPOUND_IN_VERSE';
      } else if (sp.parts.length >= 3) {
        reason = `MULTI_PART_${sp.parts.length}_PARTS`;
      } else if (inSpanRows.length === 0) {
        reason = 'DISPLACED_OR_NO_ROWS_AT_SPAN';
      } else if (inSpanRows.length === 1) {
        const r0 = inSpanRows[0];
        if (r0.strongsId === sp.strongsId && arMatchesFullCompoundSingleWord(r0.arWord, sp.parts)) {
          reason = 'FIXED_POS_SINGLE_AR_WORD_OTHER_GUARD';
        } else if (lang === 'aramaic' && arMatchesFullCompoundSingleWord(r0.arWord, sp.parts)) {
          reason = 'FIXED_POS_ARAMAIC_SINGLE_AR_WORD_PATTERN_F';
        } else if (arMatchesFullCompoundSingleWord(r0.arWord, sp.parts)) {
          reason = 'FIXED_POS_HEBREW_SINGLE_AR_WORD_PATTERN_F';
        } else {
          reason = 'PARTIAL_SPAN_COVERAGE_1_ROW_AT_SPAN';
        }
      } else if (inSpanRows.length === 2) {
        const sorted = inSpanRows.slice().sort((a, b) => a.arPos - b.arPos);
        const exactOrder = sorted[0].origPos === sp.startIdx && sorted[1].origPos === sp.endIdx && sorted[1].arPos === sorted[0].arPos + 1;
        if (!exactOrder) {
          reason = 'NON_ADJACENT_OR_INVERTED_2_ROWS_AT_SPAN';
        } else {
          const lr1 = validateCanonicalLocator({
            locator: sorted[0].locator, isSyntactic: false, lang, book: b, ch, vs, oshbOsis: osis,
            arPos: sorted[0].arPos, origPos: sorted[0].origPos, morphSource: sorted[0].morphSource, tokenCount: tokens.length
          });
          const lr2 = validateCanonicalLocator({
            locator: sorted[1].locator, isSyntactic: false, lang, book: b, ch, vs, oshbOsis: osis,
            arPos: sorted[1].arPos, origPos: sorted[1].origPos, morphSource: sorted[1].morphSource, tokenCount: tokens.length
          });
          if (!lr1.ok || !lr2.ok) {
            reason = 'FIXED_POS_2_ROWS_LOCATOR_OR_VERSIFICATION_MISMATCH';
          } else if (arMatchesFullCompoundSingleWord(sorted[0].arWord, sp.parts) || arMatchesFullCompoundSingleWord(sorted[1].arWord, sp.parts)) {
            reason = 'FIXED_POS_2_ROWS_ONE_IS_FUSED_FULL_NAME';
          } else {
            reason = 'FIXED_POS_2_ROWS_ARABIC_WITNESS_OR_TRANSLATED_NAME';
          }
        }
      } else {
        reason = 'COLLISION_3_PLUS_ROWS_AT_SPAN';
      }

      addReason(reason, affectedRows);
      if (reason.startsWith('FIXED_POS_')) {
        if (!fixedPositionRemainingSamples[reason]) fixedPositionRemainingSamples[reason] = [];
        if (fixedPositionRemainingSamples[reason].length < 15) {
          fixedPositionRemainingSamples[reason].push({
            ref: `${bk} ${ch}:${vs}`, vk, lang, strongsId: sp.strongsId,
            lexicon: strongsHebrewMap.get(sp.strongsId) || null,
            span: `w${sp.startIdx}-w${sp.endIdx}`,
            oshbSurface: sp.parts.map(p => p.text).join(' '),
            rows: inSpanRows.map(r => `#${r.arPos}:${r.arWord}(${r.strongsId}@w${r.origPos})`)
          });
        }
      }
    }
  }
}

const report = {
  generatedAt: new Date().toISOString(),
  baseDb: 'v398 (4a37350711847037bd576f5114f8c3d586862adf7ca7c2a29f24c5bbdda756cf)',
  stats,
  multiPart34Details,
  fixedPositionRemainingSamples
};
fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2), 'utf8');

console.log('\n=== ENGINE v1.17 REMAINING OSHB "+" COMPOUNDS INVENTORY (v398) ===');
console.log(JSON.stringify(stats, null, 2));
console.log('\n=== ALL 3-PART & 4-PART COMPOUNDS ===');
for (const m of multiPart34Details) {
  console.log(`  [${m.partCount}p] ${m.ref} ${m.strongsId} (${m.lexicon}) ${m.span} rep=${m.isRepeatedInVerse} | inSpan=${JSON.stringify(m.inSpanDbRows.map(r=>`#${r.arPos}:${r.arWord}(${r.strongsId}@w${r.origPos})`))}`);
}
