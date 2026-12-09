/**
 * scripts/engine_v1_17_multipart_3_4_compound_engine.cjs
 *
 * Engine v1.17: General Multi-Part (3-Part & 4-Part) Fixed-Position OSHB '+' Compounds Engine
 *
 * Targets contiguous, cleanly closed OSHB '+' compound spans of length N >= 3 (3 or 4 parts)
 * on an isolated copy of v398 DB where:
 *   1. OSHB '+' compound has N >= 3 parts (wStart..wEnd), closed & contiguous, unique in verse.
 *   2. Exact N non-syntactic Arabic rows sit in-place at wStart..wEnd in strictly contiguous
 *      ascending order (r_k.arPos === r_0.arPos + k, r_k.origPos === wStart + k), all passing
 *      validateCanonicalLocator on OSHB (single-token locators), with ZERO external claims.
 *   3. Clean-anchor monotonicity (excluding AR_SYNTACTIC anchors).
 *   4. Independent Arabic consonantal witness on ALL N parts (arMatchesHebPart for every k=0..N-1),
 *      rejecting bare Arabic stopwords and fused single-word names.
 *   5. Full representation preserved atomically: exact per-part OSHB surface, morphology,
 *      derived morph fields (never forcing proper_noun), and existing valid secondary components.
 *   6. Strict protection of the 92 adjudicated verses (real SHA-256 verification before & after).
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
const BASE_V398_DB = path.join(ROOT, 'scratch/v398_approved_backup.db');
const ISO_DB = path.join(ROOT, 'scratch/isolated_full_66books_engine_v1_17.db');
const DIFF_PATH = path.join(ROOT, 'scripts/engine_v1_17_frozen_diff.jsonl');
const SUMMARY_PATH = path.join(ROOT, 'scripts/engine_v1_17_isolated_summary.json');
const STATUS_DUMP = path.join(ROOT, 'scratch/v398_frozen_auditor_status_for_v17.tsv');

const sqlitePath = getSqlitePath(ROOT);
const sqlVal = v => (v === null || v === undefined || v === '') ? 'NULL' : `'${String(v).replace(/'/g, "''")}'`;

const BARE_AR_STOPWORDS = new Set([
  'في', 'من', 'الى', 'إلى', 'على', 'عن', 'مع', 'عند', 'ان', 'أن', 'إن',
  'لا', 'لم', 'لن', 'ما', 'هو', 'هي', 'هم', 'كان', 'قال', 'كل', 'هذا', 'هذه', 'ذلك', 'الذي', 'التي', 'ها'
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
 * Evaluate a single OT verse for Engine v1.17 (N >= 3 multi-part compounds).
 * Exported for direct unit testing in test_general_repair_engine_gates.cjs!
 */
function evaluateVerseV17(verseMeta, dbRows, oshbTokens, opts = {}) {
  const { book, ch, vs, bhsCh, bhsVs, lang } = verseMeta;
  const protectedVerseKeys = opts.protectedVerseKeys || new Set();
  const statusMap = opts.statusMap || null;
  const wmsByMapping = opts.wmsByMapping || new Map();
  const vk = `${book}:${ch}:${vs}`;
  const oshbOsis = `${OT_BOOK_MAP[book]}.${bhsCh}.${bhsVs}`;

  const result = { vk, lang, accepted: [], deferred: [] };
  if (protectedVerseKeys.has(vk)) return result;
  if (!oshbTokens || oshbTokens.length === 0) return result;

  const spans = [];
  const seenStarts = new Set();
  const spanStrongsCount = new Map();
  for (const t of oshbTokens) {
    const sp = findOshbCompoundSpanAt(oshbTokens, t.index);
    if (!sp || seenStarts.has(sp.startIdx)) continue;
    seenStarts.add(sp.startIdx);
    spans.push(sp);
    spanStrongsCount.set(sp.strongsId, (spanStrongsCount.get(sp.strongsId) || 0) + 1);
  }
  const multiSpans = spans.filter(sp => sp.parts.length >= 3);
  if (multiSpans.length === 0) return result;

  // Build clean anchors (excluding AR_SYNTACTIC) and position claimers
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

  for (const sp of multiSpans) {
    const nParts = sp.parts.length;
    const lexWord = strongsHebrewMap.get(sp.strongsId);
    if (!lexWord) {
      result.deferred.push({ span: `w${sp.startIdx}-w${sp.endIdx}`, strongsId: sp.strongsId, partCount: nParts, reason: 'MISSING_LEXICON_ENTRY' });
      continue;
    }
    if (spanStrongsCount.get(sp.strongsId) !== 1) {
      result.deferred.push({ span: `w${sp.startIdx}-w${sp.endIdx}`, strongsId: sp.strongsId, partCount: nParts, reason: 'REPEATED_COMPOUND_IN_VERSE' });
      continue;
    }

    // Collect exact 1-to-1 in-place non-syntactic rows for every position wStart..wEnd
    const partRows = [];
    let missingOrDup = false;
    for (let k = 0; k < nParts; k++) {
      const targetPos = sp.startIdx + k;
      const cands = dbRows.filter(r => !claimedRowIds.has(r.id) && r.origPos === targetPos && r.morphPos !== 'syntactic_ar');
      if (cands.length !== 1) { missingOrDup = true; break; }
      partRows.push(cands[0]);
    }
    if (missingOrDup) {
      result.deferred.push({ span: `w${sp.startIdx}-w${sp.endIdx}`, strongsId: sp.strongsId, partCount: nParts, reason: 'MISSING_OR_DUPLICATE_IN_PLACE_ROWS' });
      continue;
    }

    // Skip if already all 4-axis clean
    if (partRows.every(r => statusMap && statusMap.get(r.id)?.overall)) continue;

    // Strictly contiguous ascending Arabic order: r_k.arPos === r_0.arPos + k
    let arOrderOk = true;
    for (let k = 0; k < nParts; k++) {
      if (partRows[k].arPos !== partRows[0].arPos + k) { arOrderOk = false; break; }
    }
    if (!arOrderOk) {
      result.deferred.push({ span: `w${sp.startIdx}-w${sp.endIdx}`, strongsId: sp.strongsId, partCount: nParts, reason: 'NON_ADJACENT_OR_INVERTED_AR_POS' });
      continue;
    }

    // Strict canonical OSHB locator & edition check on ALL N rows
    let locAllOk = true;
    for (let k = 0; k < nParts; k++) {
      const rk = partRows[k];
      const lr = validateCanonicalLocator({
        locator: rk.verifiedLocator, isSyntactic: false, lang, book, ch, vs, oshbOsis,
        arPos: rk.arPos, origPos: rk.origPos, morphSource: rk.morphSource, tokenCount: oshbTokens.length
      });
      if (!lr.ok || lr.locWEnd !== null || lr.edition !== 'OSHB') { locAllOk = false; break; }
    }
    if (!locAllOk) {
      result.deferred.push({ span: `w${sp.startIdx}-w${sp.endIdx}`, strongsId: sp.strongsId, partCount: nParts, reason: 'INVALID_OR_NON_OSHB_LOCATOR' });
      continue;
    }

    // Zero external claims on any position in wStart..wEnd
    const groupIds = new Set(partRows.map(r => r.id));
    let extClaim = false;
    for (let p = sp.startIdx; p <= sp.endIdx; p++) {
      const cs = posClaimers.get(p);
      if (cs && [...cs].some(id => !groupIds.has(id))) { extClaim = true; break; }
    }
    if (extClaim) {
      result.deferred.push({ span: `w${sp.startIdx}-w${sp.endIdx}`, strongsId: sp.strongsId, partCount: nParts, reason: 'EXTERNAL_POSITION_CLAIM' });
      continue;
    }

    // Clean-anchor monotonicity
    if (!checkMonotonicity(partRows[0].arPos, partRows[nParts - 1].arPos, sp.startIdx, sp.endIdx, groupIds)) {
      result.deferred.push({ span: `w${sp.startIdx}-w${sp.endIdx}`, strongsId: sp.strongsId, partCount: nParts, reason: 'MONOTONICITY_FAIL' });
      continue;
    }

    // Reject bare Arabic stopwords & verify independent Arabic consonantal witness on EVERY part k=0..N-1
    let stopwordHit = false;
    let arWitnessOk = true;
    let fusedHit = false;
    for (let k = 0; k < nParts; k++) {
      const rk = partRows[k];
      if (BARE_AR_STOPWORDS.has(canonArabicWord(rk.arWord))) { stopwordHit = true; break; }
      if (arMatchesFullCompoundSingleWord(rk.arWord, sp.parts)) { fusedHit = true; break; }
      if (!arMatchesHebPart(rk.arWord, sp.parts[k])) { arWitnessOk = false; break; }
    }
    if (stopwordHit || fusedHit || !arWitnessOk) {
      result.deferred.push({
        span: `w${sp.startIdx}-w${sp.endIdx}`, strongsId: sp.strongsId, partCount: nParts,
        arWords: partRows.map(r => r.arWord),
        reason: stopwordHit ? 'BARE_ARABIC_STOPWORD' : (fusedHit ? 'FUSED_SINGLE_WORD_ARABIC' : 'ARABIC_PART_WITNESS_FAIL')
      });
      continue;
    }

    // Build atomic updates preserving exact per-part OSHB surface, morphology, and existing valid secondaries
    const updates = [];
    let morphOk = true;
    for (let k = 0; k < nParts; k++) {
      const rk = partRows[k];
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
          strongsId: w.strongsId, order: idx + 2, role: w.role,
          pos: w.pos, comp: w.comp, morph: w.morph, source: w.source || 'oshb_wlc'
        }));

      const newWms = [
        {
          strongsId: sp.strongsId, order: 1, role: 'primary',
          pos: tk.index, comp: tk.text, morph: tk.morph, source: 'oshb_wlc'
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
          : `جزء ${k + 1} من ${nParts} في الاسم المركّب ${lexWord} (w${sp.startIdx}-w${sp.endIdx})`,
        wms: newWms
      };

      updates.push({
        id: rk.id,
        vk,
        arPos: rk.arPos,
        arWord: rk.arWord,
        partIndex: k + 1,
        partCount: nParts,
        span: `w${sp.startIdx}-w${sp.endIdx}`,
        pattern: 'V17-MULTIPART-N34-COMPOUND-PHRASE',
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
        partCount: nParts,
        span: `w${sp.startIdx}-w${sp.endIdx}`,
        oshbMorphs: sp.parts.map(p => p.morph),
        updates
      });
      for (const id of groupIds) claimedRowIds.add(id);
    }
  }

  return result;
}

function runIsolated() {
  if (!fs.existsSync(BASE_V398_DB)) throw new Error(`Missing approved v398 backup: ${BASE_V398_DB}`);
  fs.copyFileSync(BASE_V398_DB, ISO_DB);
  const baseSha = crypto.createHash('sha256').update(fs.readFileSync(ISO_DB)).digest('hex');
  console.log(`Cloned v398 backup -> ${ISO_DB} (SHA-256: ${baseSha})`);

  console.log('Running frozen current 4-axis auditor on v398 baseline...');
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

  const protectedVerseKeys = loadProtectedAdjudicatedVerses();
  const fpBefore = computeProtectedRegistryFingerprint(ISO_DB, protectedVerseKeys);
  console.log(`Protected 92-verse fingerprint BEFORE: wm=${fpBefore.wordMappingsSha256.slice(0,12)} wms=${fpBefore.wordMappingStrongsSha256.slice(0,12)}`);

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
  `, path.join(ROOT, 'scratch/tmp_v17_eng_wm.txt'));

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
  `, path.join(ROOT, 'scratch/tmp_v17_eng_wms.txt'));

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

  const allAcceptedGroups = [];
  const allDeferred = [];
  const deferredByReason = {};

  for (const [vk, vObj] of versesMap.entries()) {
    const { book, ch, vs, rows } = vObj;
    const [bhsCh, bhsVs] = getBhsChapterVerse(book, ch, vs);
    const oshbTokens = oshbByBook[book] ? oshbByBook[book].get(`${OT_BOOK_MAP[book]}.${bhsCh}.${bhsVs}`) : null;
    if (!oshbTokens) continue;
    const lang = isBiblicalAramaicVerse(book, ch, vs) ? 'aramaic' : 'hebrew';

    const res = evaluateVerseV17({ book, ch, vs, bhsCh, bhsVs, lang }, rows, oshbTokens, {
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
        partCount: g.partCount,
        span: g.span,
        partIndex: u.partIndex,
        oshbMorphs: g.oshbMorphs,
        before: u.before,
        after: u.after
      });
    }
  }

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

  const tmpApplySql = path.join(ROOT, 'scratch/tmp_v17_apply.sql');
  fs.writeFileSync(tmpApplySql, sqlLines.join('\n'), 'utf8');
  execFileSync(sqlitePath, [ISO_DB], { input: `.read ${tmpApplySql.replace(/\\/g, '/')}\n`, maxBuffer: 64 * 1024 * 1024 });
  try { fs.unlinkSync(tmpApplySql); } catch (_) {}

  const fpAfter = computeProtectedRegistryFingerprint(ISO_DB, protectedVerseKeys);
  if (fpAfter.wordMappingsSha256 !== fpBefore.wordMappingsSha256 || fpAfter.wordMappingStrongsSha256 !== fpBefore.wordMappingStrongsSha256) {
    throw new Error('CRITICAL: Protected 92 adjudicated verses fingerprint changed!');
  }
  console.log(`Protected 92-verse fingerprint AFTER : UNCHANGED (exact 64-hex SHA-256 match)`);

  fs.writeFileSync(DIFF_PATH, allDiffRows.map(r => JSON.stringify(r)).join('\n') + (allDiffRows.length ? '\n' : ''), 'utf8');
  const diffSha = crypto.createHash('sha256').update(fs.readFileSync(DIFF_PATH)).digest('hex');
  const isoSha = crypto.createHash('sha256').update(fs.readFileSync(ISO_DB)).digest('hex');

  const summary = {
    engineVersion: 'v1.17',
    generatedAt: new Date().toISOString(),
    baseV398Sha256: baseSha,
    isolatedDbSha256: isoSha,
    frozenDiffSha256: diffSha,
    acceptedCompoundCount: allAcceptedGroups.length,
    accepted3PartCount: allAcceptedGroups.filter(g => g.partCount === 3).length,
    accepted4PartCount: allAcceptedGroups.filter(g => g.partCount === 4).length,
    totalModifiedRows: allDiffRows.length,
    totalDistinctVersesModified: new Set(allDiffRows.map(d => d.vk)).size,
    deferredCount: allDeferred.length,
    deferredByReason,
    protectedRegistryUnchanged: true,
    protectedFingerprint: fpAfter,
    acceptedItems: allAcceptedGroups.map(g => ({
      vk: g.vk, ref: g.ref, strongsId: g.strongsId, lexiconWord: g.lexiconWord,
      partCount: g.partCount, span: g.span, oshbMorphs: g.oshbMorphs,
      arParts: g.updates.map(u => `#${u.arPos} ${u.arWord} (${u.before.strongsId}->${u.after.strongsId} ${u.after.origMorph})`)
    })),
    deferredItems: allDeferred
  };
  fs.writeFileSync(SUMMARY_PATH, JSON.stringify(summary, null, 2), 'utf8');

  console.log('\n=== ENGINE v1.17 ISOLATED EXECUTION SUMMARY ===');
  console.log(`Accepted 3-4 part compounds : ${summary.acceptedCompoundCount} (${summary.accepted3PartCount} 3-part + ${summary.accepted4PartCount} 4-part = ${summary.totalModifiedRows} rows across ${summary.totalDistinctVersesModified} verses)`);
  console.log(`Deferred 3-4 part compounds : ${summary.deferredCount} (${JSON.stringify(deferredByReason)})`);
  console.log(`Frozen Diff SHA-256         : ${diffSha}`);
  console.log(`Isolated DB SHA-256         : ${isoSha}`);
  for (const it of summary.acceptedItems) {
    console.log(`  [${it.partCount}p] ${it.ref} ${it.strongsId} (${it.lexiconWord}) ${it.span} | ${it.arParts.join(' + ')}`);
  }
}

if (require.main === module) {
  runIsolated();
}

module.exports = { evaluateVerseV17 };
