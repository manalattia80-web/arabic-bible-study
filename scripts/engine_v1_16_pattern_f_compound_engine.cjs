/**
 * scripts/engine_v1_16_pattern_f_compound_engine.cjs
 *
 * Engine v1.16: Qualified Pattern F (Lexically Split 2-Part OSHB '+' Compounds) Engine
 *
 * Targets 2-part OSHB '+' compounds on an isolated copy of v397 DB where:
 *   1. OSHB '+' compound has exact length 2 (wStart..wEnd), closed & contiguous, unique in verse.
 *   2. Pattern F: no row in the verse currently carries the compound strongs_id (parts were
 *      previously mapped to separate literal Strong's IDs, e.g. بَيْتِ H1004 + لَحْمٍ H3899 -> H1035).
 *   3. Exact positions, canonical OSHB locators/edition, and ascending part order:
 *      r1.origPos === wStart, r2.origPos === wEnd, r2.arPos === r1.arPos + 1,
 *      both pass validateCanonicalLocator on OSHB (single-token locators, non-syntactic),
 *      zero external claims on wStart or wEnd.
 *   4. Clean-anchor monotonicity (excluding AR_SYNTACTIC anchors).
 *   5. Independent Arabic consonantal witness on BOTH halves (rejecting fused single-word names
 *      and bare Arabic function words).
 *   6. Full representation preserved atomically: exact per-part OSHB surface, morphology,
 *      derived morph fields (never blindly forcing proper_noun), and any existing valid
 *      secondary word_mapping_strongs components preserved.
 *   7. Strict protection of the 92 adjudicated verses (real SHA-256 check before & after).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const {
  loadAllSources,
  OT_BOOK_MAP,
  getBhsChapterVerse,
  isBiblicalAramaicVerse,
  strongsHebrewMap,
  findOshbCompoundSpanAt,
  deriveCanonicalMorphFields
} = require('./full_66_books_audit_helpers.cjs');
const { validateCanonicalLocator } = require('./locator_validator_helper.cjs');
const { canonArabicWord } = require('./whole_verse_general_repair_engine.cjs');
const {
  arMatchesHebPart,
  arMatchesFullCompoundSingleWord
} = require('./engine_v1_15_oshb_plus_compound_engine.cjs');
const { getSqlitePath } = require('./engine_v1_11_atomic_closed_pair_swap.cjs');
const {
  loadProtectedAdjudicatedVerses,
  computeProtectedRegistryFingerprint
} = require('./protected_adjudicated_registry.cjs');

const ROOT = path.resolve(__dirname, '..');
const BASE_V397_DB = path.join(ROOT, 'scratch/v397_approved_backup.db');
const ISO_DB = path.join(ROOT, 'scratch/isolated_full_66books_engine_v1_16.db');
const DIFF_PATH = path.join(ROOT, 'scripts/engine_v1_16_frozen_diff.jsonl');
const SUMMARY_PATH = path.join(ROOT, 'scripts/engine_v1_16_isolated_summary.json');
const STATUS_DUMP = path.join(ROOT, 'scratch/v397_frozen_auditor_status_for_v16.tsv');

const sqlitePath = getSqlitePath(ROOT);
const sqlVal = v => (v === null || v === undefined || v === '') ? 'NULL' : `'${String(v).replace(/'/g, "''")}'`;

const BARE_AR_STOPWORDS = new Set([
  'في', 'من', 'الى', 'إلى', 'على', 'عن', 'مع', 'عند', 'ان', 'أن', 'إن',
  'لا', 'لم', 'لن', 'ما', 'هو', 'هي', 'هم', 'كان', 'قال', 'كل', 'هذا', 'هذه', 'ذلك'
]);

function snapshotRow(r, wmsList) {
  return {
    strongsId: r.strongsId || null,
    origPos: r.origPos,
    origWord: r.origWord || null,
    origSurface: r.origSurface || null,
    origMorph: r.origMorph || null,
    morphPos: r.morphPos || null,
    morphStem: r.morphStem || null,
    morphTense: r.morphTense || null,
    morphVoice: r.morphVoice || null,
    morphMood: r.morphMood || null,
    morphPerson: r.morphPerson || null,
    morphNumber: r.morphNumber || null,
    morphGender: r.morphGender || null,
    morphCase: r.morphCase || null,
    verifiedLocator: r.verifiedLocator || null,
    verifiedSource: r.verifiedSource || null,
    morphSource: r.morphSource || null,
    origWordLang: r.origWordLang || null,
    relationType: r.relationType || null,
    grammarNotes: r.grammarNotes || null,
    wms: (wmsList || []).map(w => ({ ...w }))
  };
}

/**
 * Evaluate a single OT verse for Engine v1.16 (Pattern F 2-part compounds).
 * Exported for direct unit testing in test_general_repair_engine_gates.cjs!
 */
function evaluateVerseV16(verseMeta, dbRows, oshbTokens, opts = {}) {
  const { book, ch, vs, bhsCh, bhsVs, lang } = verseMeta;
  const protectedVerseKeys = opts.protectedVerseKeys || new Set();
  const statusMap = opts.statusMap || null;
  const wmsByMapping = opts.wmsByMapping || new Map();
  const vk = `${book}:${ch}:${vs}`;
  const oshbOsis = `${OT_BOOK_MAP[book]}.${bhsCh}.${bhsVs}`;

  const result = { vk, lang, accepted: [], deferred: [] };
  if (protectedVerseKeys.has(vk)) return result;
  if (!oshbTokens || oshbTokens.length === 0) return result;

  // 1. Discover all closed OSHB '+' compound spans in this verse
  const spans = [];
  const seenSpanStarts = new Set();
  const spanStrongsCount = new Map();
  for (const t of oshbTokens) {
    const sp = findOshbCompoundSpanAt(oshbTokens, t.index);
    if (!sp || seenSpanStarts.has(sp.startIdx)) continue;
    seenSpanStarts.add(sp.startIdx);
    spans.push(sp);
    spanStrongsCount.set(sp.strongsId, (spanStrongsCount.get(sp.strongsId) || 0) + 1);
  }
  if (spans.length === 0) return result;

  // 2. Build clean anchors (excluding AR_SYNTACTIC) and position claimers
  const cleanAnchors = [];
  const posClaimers = new Map();
  for (const r of dbRows) {
    const isSynt = r.morphPos === 'syntactic_ar' || (r.verifiedLocator && r.verifiedLocator.startsWith('AR_SYNTACTIC'));
    const isClean = statusMap ? Boolean(statusMap.get(r.id)?.overall) : false;
    if (!isSynt && isClean && r.origPos && r.origPos >= 1 && r.origPos <= oshbTokens.length) {
      cleanAnchors.push({ arPos: r.arPos, origPos: r.origPos, id: r.id });
    }
    if (!isSynt) {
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
  }
  cleanAnchors.sort((a, b) => a.arPos - b.arPos);

  const checkMonotonicity = (minArPos, maxArPos, wStart, wEnd, ignoreIds) => {
    let prevClean = null, nextClean = null;
    for (const a of cleanAnchors) {
      if (ignoreIds.has(a.id)) continue;
      if (a.arPos < minArPos) prevClean = a;
      else if (a.arPos > maxArPos && !nextClean) { nextClean = a; break; }
    }
    if (prevClean && prevClean.origPos >= wStart) return false;
    if (nextClean && nextClean.origPos <= wEnd) return false;
    return true;
  };

  const claimedRowIds = new Set();

  for (const sp of spans) {
    // Strictly Pattern F: NO row in the verse currently carries sp.strongsId
    if (dbRows.some(r => r.strongsId === sp.strongsId)) continue;

    // Strictly 2-part compounds only
    if (sp.parts.length !== 2) {
      result.deferred.push({ span: `w${sp.startIdx}-w${sp.endIdx}`, strongsId: sp.strongsId, reason: 'PATTERN_F_NOT_2_PART' });
      continue;
    }

    const lexWord = strongsHebrewMap.get(sp.strongsId);
    if (!lexWord) {
      result.deferred.push({ span: `w${sp.startIdx}-w${sp.endIdx}`, strongsId: sp.strongsId, reason: 'MISSING_LEXICON_ENTRY' });
      continue;
    }

    // Strict uniqueness in verse
    if (spanStrongsCount.get(sp.strongsId) !== 1) {
      result.deferred.push({ span: `w${sp.startIdx}-w${sp.endIdx}`, strongsId: sp.strongsId, reason: 'REPEATED_COMPOUND_IN_VERSE' });
      continue;
    }

    // Exact in-place rows at wStart and wEnd
    const r1Cands = dbRows.filter(r => !claimedRowIds.has(r.id) && r.origPos === sp.startIdx && r.morphPos !== 'syntactic_ar');
    const r2Cands = dbRows.filter(r => !claimedRowIds.has(r.id) && r.origPos === sp.endIdx && r.morphPos !== 'syntactic_ar');
    if (r1Cands.length !== 1 || r2Cands.length !== 1) {
      result.deferred.push({ span: `w${sp.startIdx}-w${sp.endIdx}`, strongsId: sp.strongsId, reason: 'MISSING_OR_DUPLICATE_IN_PLACE_ROWS' });
      continue;
    }
    const r1 = r1Cands[0], r2 = r2Cands[0];

    // Strict ascending adjacent Arabic order (rejects displaced or inverted order!)
    if (r2.arPos !== r1.arPos + 1) {
      result.deferred.push({ span: `w${sp.startIdx}-w${sp.endIdx}`, strongsId: sp.strongsId, reason: 'NON_ADJACENT_OR_INVERTED_AR_POS' });
      continue;
    }

    // Strict canonical OSHB locator & edition check on both rows
    const lr1 = validateCanonicalLocator({
      locator: r1.verifiedLocator, isSyntactic: false, lang, book, ch, vs, oshbOsis,
      arPos: r1.arPos, origPos: r1.origPos, morphSource: r1.morphSource, tokenCount: oshbTokens.length
    });
    const lr2 = validateCanonicalLocator({
      locator: r2.verifiedLocator, isSyntactic: false, lang, book, ch, vs, oshbOsis,
      arPos: r2.arPos, origPos: r2.origPos, morphSource: r2.morphSource, tokenCount: oshbTokens.length
    });
    if (!lr1.ok || lr1.locWEnd !== null || lr1.edition !== 'OSHB' ||
        !lr2.ok || lr2.locWEnd !== null || lr2.edition !== 'OSHB') {
      result.deferred.push({ span: `w${sp.startIdx}-w${sp.endIdx}`, strongsId: sp.strongsId, reason: 'INVALID_OR_NON_OSHB_LOCATOR' });
      continue;
    }

    // Zero external claims on wStart or wEnd
    const pairIds = new Set([r1.id, r2.id]);
    let extClaim = false;
    for (let p = sp.startIdx; p <= sp.endIdx; p++) {
      const cs = posClaimers.get(p);
      if (cs && [...cs].some(id => !pairIds.has(id))) { extClaim = true; break; }
    }
    if (extClaim) {
      result.deferred.push({ span: `w${sp.startIdx}-w${sp.endIdx}`, strongsId: sp.strongsId, reason: 'EXTERNAL_POSITION_CLAIM' });
      continue;
    }

    // Neither row may already be lexically verified/clean
    const r1CleanLex = statusMap ? Boolean(statusMap.get(r1.id)?.lexical) : false;
    const r2CleanLex = statusMap ? Boolean(statusMap.get(r2.id)?.lexical) : false;
    if (r1CleanLex || r2CleanLex) {
      result.deferred.push({ span: `w${sp.startIdx}-w${sp.endIdx}`, strongsId: sp.strongsId, reason: 'ROW_ALREADY_LEXICALLY_CLEAN' });
      continue;
    }

    // Clean-anchor monotonicity
    if (!checkMonotonicity(r1.arPos, r2.arPos, sp.startIdx, sp.endIdx, pairIds)) {
      result.deferred.push({ span: `w${sp.startIdx}-w${sp.endIdx}`, strongsId: sp.strongsId, reason: 'MONOTONICITY_FAIL' });
      continue;
    }

    // Reject bare Arabic stopwords
    const cAr1 = canonArabicWord(r1.arWord);
    const cAr2 = canonArabicWord(r2.arWord);
    if (BARE_AR_STOPWORDS.has(cAr1) || BARE_AR_STOPWORDS.has(cAr2)) {
      result.deferred.push({ span: `w${sp.startIdx}-w${sp.endIdx}`, strongsId: sp.strongsId, arWords: [r1.arWord, r2.arWord], reason: 'BARE_ARABIC_STOPWORD' });
      continue;
    }

    // Independent Arabic consonantal witness on BOTH halves, and neither is already a fused full name
    const ar1Ok = arMatchesHebPart(r1.arWord, sp.parts[0]);
    const ar2Ok = arMatchesHebPart(r2.arWord, sp.parts[1]);
    const eitherFused = arMatchesFullCompoundSingleWord(r1.arWord, sp.parts) || arMatchesFullCompoundSingleWord(r2.arWord, sp.parts);
    if (!ar1Ok || !ar2Ok || eitherFused) {
      result.deferred.push({
        span: `w${sp.startIdx}-w${sp.endIdx}`, strongsId: sp.strongsId, arWords: [r1.arWord, r2.arWord],
        reason: eitherFused ? 'FUSED_SINGLE_WORD_ARABIC' : 'ARABIC_PART_WITNESS_FAIL'
      });
      continue;
    }

    // Derive exact per-part morphology and build atomic updates (preserving existing valid secondary components!)
    const updates = [];
    let morphOk = true;
    const rowsPair = [r1, r2];
    for (let k = 0; k < 2; k++) {
      const rk = rowsPair[k];
      const tk = sp.parts[k];
      const derived = deriveCanonicalMorphFields(lang, tk.morph, {
        morphPos: rk.morphPos, morphVoice: rk.morphVoice,
        morphGender: rk.morphGender, morphNumber: rk.morphNumber, morphPerson: rk.morphPerson
      });
      if (!derived) { morphOk = false; break; }

      const existingWms = wmsByMapping.get(rk.id) || [];
      const preservedSecondaries = existingWms
        .filter(w => w.role !== 'primary' && w.pos === tk.index && w.strongsId !== sp.strongsId)
        .map((w, idx) => ({
          strongsId: w.strongsId,
          order: idx + 2,
          role: w.role,
          pos: w.pos,
          comp: w.comp,
          morph: w.morph,
          source: w.source || 'oshb_wlc'
        }));

      const newWms = [
        {
          strongsId: sp.strongsId,
          order: 1,
          role: 'primary',
          pos: tk.index,
          comp: tk.text,
          morph: tk.morph,
          source: 'oshb_wlc'
        },
        ...preservedSecondaries
      ];

      const after = {
        strongsId: sp.strongsId,
        origPos: tk.index,
        origWord: lexWord,
        origSurface: tk.text,
        origMorph: tk.morph,
        morphPos: derived.morphPos,
        morphStem: derived.morphStem,
        morphTense: derived.morphTense,
        morphVoice: derived.morphVoice,
        morphMood: derived.morphMood,
        morphPerson: derived.morphPerson,
        morphNumber: derived.morphNumber,
        morphGender: derived.morphGender,
        morphCase: derived.morphCase,
        verifiedLocator: `OSHB:B${book}.C${bhsCh}.V${bhsVs}.w${tk.index}`,
        verifiedSource: 'oshb_wlc',
        morphSource: 'oshb_wlc',
        origWordLang: lang,
        relationType: 'compound_phrase',
        grammarNotes: (rk.grammarNotes && rk.grammarNotes.trim())
          ? rk.grammarNotes.trim()
          : `جزء ${k + 1} من الاسم المركّب ${lexWord} (w${sp.startIdx}-w${sp.endIdx})`,
        wms: newWms
      };

      updates.push({
        id: rk.id,
        vk,
        arPos: rk.arPos,
        arWord: rk.arWord,
        partIndex: k + 1,
        span: `w${sp.startIdx}-w${sp.endIdx}`,
        pattern: 'V16-PATTERN-F-COMPOUND-PHRASE',
        before: snapshotRow(rk, existingWms),
        after
      });
    }

    if (morphOk) {
      result.accepted.push({
        vk,
        ref: `${OT_BOOK_MAP[book]} ${ch}:${vs}`,
        strongsId: sp.strongsId,
        lexiconWord: lexWord,
        span: `w${sp.startIdx}-w${sp.endIdx}`,
        oshbMorphs: sp.parts.map(p => p.morph),
        updates
      });
      claimedRowIds.add(r1.id);
      claimedRowIds.add(r2.id);
    }
  }

  return result;
}

function runIsolated() {
  if (!fs.existsSync(BASE_V397_DB)) throw new Error(`Missing approved v397 backup: ${BASE_V397_DB}`);
  fs.copyFileSync(BASE_V397_DB, ISO_DB);
  const baseSha = crypto.createHash('sha256').update(fs.readFileSync(ISO_DB)).digest('hex');
  console.log(`Cloned v397 backup -> ${ISO_DB} (SHA-256: ${baseSha})`);

  // 1. Run frozen current auditor on v397 baseline
  console.log('Running frozen current 4-axis auditor on v397 baseline...');
  execFileSync(process.execPath, [
    path.join(ROOT, 'scripts/audit_full_66_books_readonly.cjs'),
    '--dump-status', STATUS_DUMP
  ], {
    env: { ...process.env, AUDIT_DB_PATH: ISO_DB },
    stdio: 'pipe',
    maxBuffer: 64 * 1024 * 1024
  });
  const statusMap = new Map();
  for (const line of fs.readFileSync(STATUS_DUMP, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    const [id, , , overall, lex, surf, morph, loc] = line.split('\t');
    statusMap.set(id, {
      overall: overall === '1', lexical: lex === '1', lemmaSurface: surf === '1', morphology: morph === '1', sourceLocator: loc === '1'
    });
  }
  try { fs.unlinkSync(STATUS_DUMP); } catch (_) {}

  // 2. Protected 92-verse fingerprint BEFORE
  const protectedVerseKeys = loadProtectedAdjudicatedVerses();
  const fpBefore = computeProtectedRegistryFingerprint(ISO_DB, protectedVerseKeys);
  console.log(`Protected 92-verse fingerprint BEFORE: wm=${fpBefore.wordMappingsSha256.slice(0,12)} wms=${fpBefore.wordMappingStrongsSha256.slice(0,12)}`);

  // 3. Load OSHB & OT rows
  const { oshbByBook } = loadAllSources();
  const queryToFile = (sql, outPath) => {
    const sf = outPath + '.sql';
    fs.writeFileSync(sf, `.mode list\n.separator "|"\n.output ${outPath.replace(/\\/g, '/')}\n${sql}\n.output stdout\n`, 'utf8');
    try {
      execFileSync(sqlitePath, [ISO_DB], { input: `.read ${sf.replace(/\\/g, '/')}\n`, maxBuffer: 64 * 1024 * 1024 });
      return fs.readFileSync(outPath, 'utf8');
    } finally {
      try { fs.unlinkSync(sf); } catch (_) {}
      try { fs.unlinkSync(outPath); } catch (_) {}
    }
  };

  const wmRaw = queryToFile(`
    SELECT vr.book_id, vr.chapter_num, vr.verse_num, wm.id, wm.ar_word_position, wm.ar_word,
           COALESCE(wm.strongs_id,''), COALESCE(wm.orig_word_position,''), COALESCE(wm.orig_word,''),
           COALESCE(wm.orig_surface,''), COALESCE(wm.orig_morphology,''), COALESCE(wm.morph_pos,''),
           COALESCE(wm.morph_stem,''), COALESCE(wm.morph_tense,''), COALESCE(wm.morph_voice,''),
           COALESCE(wm.morph_mood,''), COALESCE(wm.morph_person,''), COALESCE(wm.morph_number,''),
           COALESCE(wm.morph_gender,''), COALESCE(wm.morph_case,''), COALESCE(wm.verified_locator,''),
           COALESCE(wm.verified_source,''), COALESCE(wm.morph_source,''), COALESCE(wm.orig_word_lang,''),
           COALESCE(wm.relation_type,''), REPLACE(COALESCE(wm.grammar_notes,''), char(10), ' ')
    FROM verses vr
    JOIN word_mappings wm ON wm.verse_id = vr.id
    WHERE vr.book_id <= 39
    ORDER BY vr.book_id, vr.chapter_num, vr.verse_num, wm.ar_word_position;
  `, path.join(ROOT, 'scratch/tmp_v16_eng_wm.txt'));

  const versesMap = new Map();
  for (const line of wmRaw.split('\n')) {
    if (!line) continue;
    const p = line.split('|');
    const b = parseInt(p[0], 10), ch = parseInt(p[1], 10), vs = parseInt(p[2], 10);
    const vk = `${b}:${ch}:${vs}`;
    if (!versesMap.has(vk)) versesMap.set(vk, { book: b, ch, vs, rows: [] });
    versesMap.get(vk).rows.push({
      id: p[3], arPos: parseInt(p[4], 10), arWord: p[5],
      strongsId: p[6] || null, origPos: p[7] ? parseInt(p[7], 10) : null,
      origWord: p[8] || null, origSurface: p[9] || null, origMorph: p[10] || null,
      morphPos: p[11] || null, morphStem: p[12] || null, morphTense: p[13] || null,
      morphVoice: p[14] || null, morphMood: p[15] || null, morphPerson: p[16] || null,
      morphNumber: p[17] || null, morphGender: p[18] || null, morphCase: p[19] || null,
      verifiedLocator: p[20] || null, verifiedSource: p[21] || null, morphSource: p[22] || null,
      origWordLang: p[23] || null, relationType: p[24] || null, grammarNotes: p[25] || null
    });
  }

  const wmsRaw = queryToFile(`
    SELECT wms.mapping_id, wms.strongs_id, COALESCE(wms.link_order,''), COALESCE(wms.link_role,''),
           COALESCE(wms.orig_word_position,''), COALESCE(wms.orig_component,''),
           COALESCE(wms.orig_morphology,''), COALESCE(wms.morph_source,'')
    FROM word_mapping_strongs wms
    JOIN word_mappings wm ON wm.id = wms.mapping_id
    JOIN verses vr ON vr.id = wm.verse_id
    WHERE vr.book_id <= 39
    ORDER BY wms.mapping_id, wms.link_order;
  `, path.join(ROOT, 'scratch/tmp_v16_eng_wms.txt'));

  const wmsByMapping = new Map();
  for (const line of wmsRaw.split('\n')) {
    if (!line) continue;
    const [mId, sId, ord, role, pos, comp, morph, src] = line.split('|');
    if (!wmsByMapping.has(mId)) wmsByMapping.set(mId, []);
    wmsByMapping.get(mId).push({
      strongsId: sId, order: ord ? parseInt(ord, 10) : null, role,
      pos: pos ? parseInt(pos, 10) : null, comp, morph, source: src
    });
  }

  // 4. Evaluate all OT verses
  const allAcceptedGroups = [];
  const allDeferred = [];
  const deferredByReason = {};

  for (const [vk, vObj] of versesMap.entries()) {
    const { book, ch, vs, rows } = vObj;
    const [bhsCh, bhsVs] = getBhsChapterVerse(book, ch, vs);
    const oshbTokens = oshbByBook[book] ? oshbByBook[book].get(`${OT_BOOK_MAP[book]}.${bhsCh}.${bhsVs}`) : null;
    if (!oshbTokens) continue;
    const lang = isBiblicalAramaicVerse(book, ch, vs) ? 'aramaic' : 'hebrew';

    const res = evaluateVerseV16({ book, ch, vs, bhsCh, bhsVs, lang }, rows, oshbTokens, {
      protectedVerseKeys, statusMap, wmsByMapping
    });
    for (const g of res.accepted) allAcceptedGroups.push(g);
    for (const d of res.deferred) {
      allDeferred.push({ vk, ...d });
      deferredByReason[d.reason] = (deferredByReason[d.reason] || 0) + 1;
    }
  }

  const allDiffRows = [];
  for (const g of allAcceptedGroups) {
    for (const u of g.updates) {
      allDiffRows.push({
        pattern: u.pattern,
        vk: u.vk,
        ref: g.ref,
        id: u.id,
        arPos: u.arPos,
        arWord: u.arWord,
        strongsId: g.strongsId,
        lexiconWord: g.lexiconWord,
        span: g.span,
        partIndex: u.partIndex,
        oshbMorphs: g.oshbMorphs,
        before: u.before,
        after: u.after
      });
    }
  }

  // 5. Apply atomically in a single SQLite transaction
  const sqlLines = ['BEGIN TRANSACTION;'];
  for (const d of allDiffRows) {
    const a = d.after;
    sqlLines.push(`UPDATE word_mappings SET ` +
      `strongs_id=${sqlVal(a.strongsId)}, orig_word_position=${a.origPos}, ` +
      `orig_word=${sqlVal(a.origWord)}, orig_surface=${sqlVal(a.origSurface)}, ` +
      `orig_morphology=${sqlVal(a.origMorph)}, morph_pos=${sqlVal(a.morphPos)}, ` +
      `morph_stem=${sqlVal(a.morphStem)}, morph_tense=${sqlVal(a.morphTense)}, ` +
      `morph_voice=${sqlVal(a.morphVoice)}, morph_mood=${sqlVal(a.morphMood)}, ` +
      `morph_person=${sqlVal(a.morphPerson)}, morph_number=${sqlVal(a.morphNumber)}, ` +
      `morph_gender=${sqlVal(a.morphGender)}, morph_case=${sqlVal(a.morphCase)}, ` +
      `verified_locator=${sqlVal(a.verifiedLocator)}, verified_source=${sqlVal(a.verifiedSource)}, ` +
      `morph_source=${sqlVal(a.morphSource)}, orig_word_lang=${sqlVal(a.origWordLang)}, ` +
      `relation_type=${sqlVal(a.relationType)}, grammar_notes=${sqlVal(a.grammarNotes)} ` +
      `WHERE id=${sqlVal(d.id)};`);
    sqlLines.push(`DELETE FROM word_mapping_strongs WHERE mapping_id=${sqlVal(d.id)};`);
    for (const w of a.wms) {
      sqlLines.push(`INSERT INTO word_mapping_strongs (mapping_id, strongs_id, link_order, link_role, orig_component, orig_word_position, orig_morphology, morph_source) ` +
        `VALUES (${sqlVal(d.id)}, ${sqlVal(w.strongsId)}, ${w.order}, ${sqlVal(w.role)}, ${sqlVal(w.comp)}, ${w.pos}, ${sqlVal(w.morph)}, ${sqlVal(w.source)});`);
    }
  }
  sqlLines.push('COMMIT;');

  const tmpApplySql = path.join(ROOT, 'scratch/tmp_v16_apply.sql');
  fs.writeFileSync(tmpApplySql, sqlLines.join('\n'), 'utf8');
  execFileSync(sqlitePath, [ISO_DB], { input: `.read ${tmpApplySql.replace(/\\/g, '/')}\n`, maxBuffer: 64 * 1024 * 1024 });
  try { fs.unlinkSync(tmpApplySql); } catch (_) {}

  // 6. Verify protected 92-verse fingerprint AFTER
  const fpAfter = computeProtectedRegistryFingerprint(ISO_DB, protectedVerseKeys);
  if (fpAfter.wordMappingsSha256 !== fpBefore.wordMappingsSha256 || fpAfter.wordMappingStrongsSha256 !== fpBefore.wordMappingStrongsSha256) {
    throw new Error('CRITICAL: Protected 92 adjudicated verses fingerprint changed!');
  }
  console.log(`Protected 92-verse fingerprint AFTER : UNCHANGED (exact 64-hex SHA-256 match)`);

  fs.writeFileSync(DIFF_PATH, allDiffRows.map(r => JSON.stringify(r)).join('\n') + (allDiffRows.length ? '\n' : ''), 'utf8');
  const diffSha = crypto.createHash('sha256').update(fs.readFileSync(DIFF_PATH)).digest('hex');
  const isoSha = crypto.createHash('sha256').update(fs.readFileSync(ISO_DB)).digest('hex');

  const summary = {
    engineVersion: 'v1.16',
    generatedAt: new Date().toISOString(),
    baseV397Sha256: baseSha,
    isolatedDbSha256: isoSha,
    frozenDiffSha256: diffSha,
    acceptedPairCount: allAcceptedGroups.length,
    totalModifiedRows: allDiffRows.length,
    totalDistinctVersesModified: new Set(allDiffRows.map(d => d.vk)).size,
    deferredCount: allDeferred.length,
    deferredByReason,
    protectedRegistryUnchanged: true,
    protectedFingerprint: fpAfter,
    acceptedItems: allAcceptedGroups.map(g => ({
      vk: g.vk, ref: g.ref, strongsId: g.strongsId, lexiconWord: g.lexiconWord,
      span: g.span, oshbMorphs: g.oshbMorphs,
      arPair: g.updates.map(u => `#${u.arPos} ${u.arWord} (${u.before.strongsId}->${u.after.strongsId})`)
    }))
  };
  fs.writeFileSync(SUMMARY_PATH, JSON.stringify(summary, null, 2), 'utf8');

  console.log('\n=== ENGINE v1.16 ISOLATED EXECUTION SUMMARY ===');
  console.log(`Accepted Pattern F 2-part pairs : ${summary.acceptedPairCount} compounds (${summary.totalModifiedRows} rows across ${summary.totalDistinctVersesModified} verses)`);
  console.log(`Deferred Candidates             : ${summary.deferredCount} (${JSON.stringify(deferredByReason)})`);
  console.log(`Frozen Diff SHA-256             : ${diffSha}`);
  console.log(`Isolated DB SHA-256             : ${isoSha}`);
}

if (require.main === module) {
  runIsolated();
}

module.exports = { evaluateVerseV16 };
