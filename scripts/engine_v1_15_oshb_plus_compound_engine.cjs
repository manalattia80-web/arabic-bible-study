/**
 * scripts/engine_v1_15_oshb_plus_compound_engine.cjs
 *
 * Engine v1.15: OSHB '+' Split-Compound Names Engine (Class 1 + Class 2)
 *
 * Targets qualified B/C/D candidates on an isolated copy of v396 DB:
 *   - Class 1 (V15-CLASS1-COMPOUND-RANGE): Single Arabic word <-> full contiguous OSHB '+' span (wStart-wEnd)
 *       * Updates word_mappings: orig_word_position=wStart, verified_locator=OSHB:B..wStart-wEnd,
 *         orig_word=lexicon, orig_surface=full joined OSHB surface, orig_morphology=wStart.morph (preserved),
 *         derived morph fields from wStart.morph (never blindly forcing proper_noun).
 *       * Atomically updates word_mapping_strongs: 1 'primary' at wStart + 'compound_part' for wStart+1..wEnd,
 *         each preserving its exact OSHB orig_component and orig_morphology.
 *   - Class 2 (V15-CLASS2-COMPOUND-PHRASE): Adjacent Arabic pair <-> 2-part OSHB '+' span (wStart, wEnd)
 *       * Updates both word_mappings rows with compound strongs_id, orig_word=lexicon,
 *         relation_type='compound_phrase', exact per-part orig_surface & orig_morphology & derived morph fields,
 *         and explanatory grammar_notes.
 *       * Atomically updates word_mapping_strongs for both rows (1 'primary' each at its exact part position).
 *
 * Strict Guards:
 *   1. Contiguous, cleanly closed OSHB '+' span verified contextually against the full verse.
 *   2. Strict verse uniqueness: compound strongs_id occurs EXACTLY ONCE as a compound span in the verse (rejects repeats).
 *   3. Zero stealing of source positions belonging to other rows.
 *   4. Clean-anchor monotonicity (prevClean.origPos < wStart && wEnd < nextClean.origPos).
 *   5. Independent Semitic consonantal correspondence guard:
 *        - Class 1: single Arabic word must match consonantal anchors from BOTH first & last OSHB parts
 *          (rejects split halves like bare بَيْتِ / إِيلَ / فَدَّانَ / عُوبِيدَ).
 *        - Class 2: adjacent Arabic pair must match wStart & wEnd respectively (rejects non-name neighbors like مِنْ / فِي).
 *   6. Strict protection of the 92 adjudicated verses (real SHA-256 check on word_mappings & word_mapping_strongs).
 *   7. Full before/after frozen diff written to scripts/engine_v1_15_frozen_diff.jsonl.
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
  stripHebrewDiacritics,
  findOshbCompoundSpanAt,
  deriveCanonicalMorphFields
} = require('./full_66_books_audit_helpers.cjs');
const { canonArabicWord } = require('./whole_verse_general_repair_engine.cjs');
const { getSqlitePath } = require('./engine_v1_11_atomic_closed_pair_swap.cjs');
const {
  loadProtectedAdjudicatedVerses,
  computeProtectedRegistryFingerprint
} = require('./protected_adjudicated_registry.cjs');

const ROOT = path.resolve(__dirname, '..');
const BASE_V396_DB = path.join(ROOT, 'scratch/v396_approved_backup.db');
const ISO_DB = path.join(ROOT, 'scratch/isolated_full_66books_engine_v1_15.db');
const DIFF_PATH = path.join(ROOT, 'scripts/engine_v1_15_frozen_diff.jsonl');
const SUMMARY_PATH = path.join(ROOT, 'scripts/engine_v1_15_isolated_summary.json');
const STATUS_DUMP = path.join(ROOT, 'scratch/v396_new_auditor_status_for_v15.tsv');

const sqlitePath = getSqlitePath(ROOT);
const sqlVal = v => (v === null || v === undefined || v === '') ? 'NULL' : `'${String(v).replace(/'/g, "''")}'`;

// General Semitic Hebrew -> Arabic consonant correspondence table (for independent contextual verification)
const HEB_TO_AR_CONS = {
  'א': ['ا', 'أ', 'إ', 'آ', 'ئ', 'ء', 'ع', 'ي', 'و'],
  'ב': ['ب'],
  'ג': ['ج', 'غ', 'ك'],
  'ד': ['د', 'ذ'],
  'ה': ['ه', 'ا', 'ى', 'ة'],
  'ו': ['و', 'ا'],
  'ז': ['ز', 'ذ'],
  'ח': ['ح', 'خ'],
  'ט': ['ط', 'ت'],
  'י': ['ي', 'ا', 'ئ', 'ى'],
  'כ': ['ك', 'خ'], 'ך': ['ك', 'خ'],
  'ל': ['ل'],
  'מ': ['م'], 'ם': ['م'],
  'נ': ['ن'], 'ן': ['ن'],
  'ס': ['س', 'ص'],
  'ע': ['ع', 'غ', 'ا'],
  'פ': ['ف', 'ب'], 'ף': ['ف', 'ب'],
  'צ': ['ص', 'س', 'ز'], 'ץ': ['ص', 'س', 'ز'],
  'ק': ['ق', 'ك'],
  'ר': ['ر'],
  'ש': ['ش', 'س'],
  'ת': ['ت', 'ث', 'ط']
};

function stripArPrefixesForName(arWord) {
  let s = canonArabicWord(arWord);
  if (!s) return '';
  // Strip common Arabic proclitic conjunction/preposition if word remains long enough
  if (/^[وف]/.test(s) && s.length > 3) s = s.slice(1);
  if (/^[بلك]/.test(s) && s.length > 3 && !s.startsWith('بيت') && !s.startsWith('بئر') && !s.startsWith('بن') && !s.startsWith('بث') && !s.startsWith('بعل') && !s.startsWith('بام')) {
    // Only strip prep if it doesn't destroy the root initial (e.g. لِرَبْشَاقَى -> ربشاقى)
    if (/^[ل]/.test(s) && s.length > 4) s = s.slice(1);
    else if (/^[بك]/.test(s) && s.length > 4 && s.startsWith('بال')) s = s.slice(1);
  }
  if (s.startsWith('ال') && s.length > 4) s = s.slice(2);
  return s;
}

function getHebPartStemConsonants(tok) {
  // Strip OSHB inseparable prefix parts (c/, b/, l/, k/, d/) using rawParts when lemma has '/'
  const lemmaParts = String(tok.lemma || '').split('/');
  const rawParts = tok.rawParts || [tok.text];
  let coreText = tok.text;
  if (lemmaParts.length > 1 && rawParts.length === lemmaParts.length) {
    // Find the head lexical part (the numeric one)
    for (let i = lemmaParts.length - 1; i >= 0; i--) {
      if (/^\d+/.test(lemmaParts[i].trim())) {
        coreText = rawParts[i];
        break;
      }
    }
  }
  const cons = stripHebrewDiacritics(coreText).replace(/[^א-ת]/g, '');
  // Return strong (non-mater-lectionis) consonants + all consonants
  const strong = cons.split('').filter(c => !['א', 'ה', 'ו', 'י'].includes(c));
  return { all: cons.split(''), strong };
}

/**
 * Checks if an Arabic word contains an ordered subsequence matching the strong consonants
 * of a Hebrew compound part.
 */
function arMatchesHebPart(arWord, tok, minRatio = 0.6) {
  const ar = stripArPrefixesForName(arWord);
  if (!ar || ar.length < 2) return false;
  const { all, strong } = getHebPartStemConsonants(tok);
  // Require strong (non-mater-lectionis) consonants whenever at least 1 strong consonant exists,
  // so vowel letters (א/ה/ו/י) can never falsely match an unrelated Arabic word like بَنْيَامِينَ -> אִישׁ.
  const target = strong.length >= 1 ? strong : all;
  if (target.length === 0) return false;

  let arIdx = 0;
  let matched = 0;
  for (const hc of target) {
    const allowed = HEB_TO_AR_CONS[hc] || [];
    let found = -1;
    for (let k = arIdx; k < ar.length; k++) {
      if (allowed.includes(ar[k])) { found = k; break; }
    }
    if (found !== -1) {
      matched++;
      arIdx = found + 1;
    }
  }
  if (target.length === 1) return matched === 1;
  if (target.length === 2) return matched === 2;
  return (matched / target.length) >= minRatio && matched >= 2;
}

/**
 * Checks if a SINGLE Arabic word matches the FULL compound (ordered consonants across ALL parts).
 */
function arMatchesFullCompoundSingleWord(arWord, spanParts) {
  const ar = stripArPrefixesForName(arWord);
  if (!ar || ar.length < 5) return false; // Fused compound proper names in Arabic are >= 5 letters
  const firstPart = spanParts[0];
  const lastPart = spanParts[spanParts.length - 1];

  // Must match consonantal subsequence of first part followed by consonantal subsequence of last part
  const { all: fAll, strong: fStrong } = getHebPartStemConsonants(firstPart);
  const { all: lAll, strong: lStrong } = getHebPartStemConsonants(lastPart);
  const fTarget = fStrong.length >= 1 ? fStrong : fAll;
  const lTarget = lStrong.length >= 1 ? lStrong : lAll;
  if (fTarget.length === 0 || lTarget.length === 0) return false;

  let arIdx = 0;
  let fMatched = 0;
  for (const hc of fTarget) {
    const allowed = HEB_TO_AR_CONS[hc] || [];
    for (let k = arIdx; k < ar.length; k++) {
      if (allowed.includes(ar[k])) { fMatched++; arIdx = k + 1; break; }
    }
  }
  let lMatched = 0;
  for (const hc of lTarget) {
    const allowed = HEB_TO_AR_CONS[hc] || [];
    for (let k = arIdx; k < ar.length; k++) {
      if (allowed.includes(ar[k])) { lMatched++; arIdx = k + 1; break; }
    }
  }

  const fReq = fTarget.length <= 2 ? fTarget.length : Math.ceil(fTarget.length * 0.6);
  const lReq = lTarget.length <= 2 ? lTarget.length : Math.ceil(lTarget.length * 0.6);
  return fMatched >= fReq && lMatched >= lReq;
}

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
 * Evaluate a single OT verse for Engine v1.15 (Class 1 & Class 2).
 * Exported for direct unit testing in test_general_repair_engine_gates.cjs!
 */
function evaluateVerseV15(verseMeta, dbRows, oshbTokens, opts = {}) {
  const { book, ch, vs, bhsCh, bhsVs, lang } = verseMeta;
  const protectedVerseKeys = opts.protectedVerseKeys || new Set();
  const statusMap = opts.statusMap || null;
  const wmsByMapping = opts.wmsByMapping || new Map();
  const vk = `${book}:${ch}:${vs}`;

  const result = { vk, lang, class1: [], class2: [], deferred: [] };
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

  // 2. Build clean anchors and position claimers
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
    const lexWord = strongsHebrewMap.get(sp.strongsId);
    if (!lexWord) {
      result.deferred.push({ span: `w${sp.startIdx}-w${sp.endIdx}`, strongsId: sp.strongsId, reason: 'MISSING_LEXICON_ENTRY' });
      continue;
    }
    // Guard: strict uniqueness in verse (reject repeated compound Strong's in same verse)
    if (spanStrongsCount.get(sp.strongsId) !== 1) {
      result.deferred.push({ span: `w${sp.startIdx}-w${sp.endIdx}`, strongsId: sp.strongsId, reason: 'REPEATED_COMPOUND_IN_VERSE' });
      continue;
    }

    const spanRows = dbRows.filter(r => r.origPos && r.origPos >= sp.startIdx && r.origPos <= sp.endIdx);
    const sameStrongsInSpan = spanRows.filter(r => r.strongsId === sp.strongsId);
    if (sameStrongsInSpan.length === 0) {
      // Pattern E or F -> out of scope for B/C/D phase
      continue;
    }

    // Check if ALL rows currently pointing to this span are already clean (skip if already clean)
    if (sameStrongsInSpan.every(r => statusMap && statusMap.get(r.id)?.overall)) continue;

    // --- TRY CLASS 2 FIRST (Adjacent Arabic pair/group covering all parts of the span) ---
    // Pattern D (both rows have span.strongsId) OR Pattern B/C with adjacent partner on the other span position
    let handledAsClass2 = false;
    if (sp.parts.length === 2) {
      const r1Candidates = dbRows.filter(r => !claimedRowIds.has(r.id) && r.origPos === sp.startIdx);
      const r2Candidates = dbRows.filter(r => !claimedRowIds.has(r.id) && r.origPos === sp.endIdx);
      if (r1Candidates.length === 1 && r2Candidates.length === 1) {
        const r1 = r1Candidates[0];
        const r2 = r2Candidates[0];
        if (r2.arPos === r1.arPos + 1 && (r1.strongsId === sp.strongsId || r2.strongsId === sp.strongsId)) {
          // Verify no third row claims wStart or wEnd
          const pairIds = new Set([r1.id, r2.id]);
          let externalClaim = false;
          for (let p = sp.startIdx; p <= sp.endIdx; p++) {
            const cs = posClaimers.get(p);
            if (cs && [...cs].some(id => !pairIds.has(id))) { externalClaim = true; break; }
          }
          // Verify neither row is syntactic_ar or has secondary components we would lose
          const r1Wms = wmsByMapping.get(r1.id) || [];
          const r2Wms = wmsByMapping.get(r2.id) || [];
          const hasExtraSec = r1Wms.some(w => w.role !== 'primary') || r2Wms.some(w => w.role !== 'primary');
          const hasSynt = r1.morphPos === 'syntactic_ar' || r2.morphPos === 'syntactic_ar';
          // Verify any row whose strongsId is changing is NOT already lexically clean
          const r1CleanLex = statusMap ? Boolean(statusMap.get(r1.id)?.lexical) : false;
          const r2CleanLex = statusMap ? Boolean(statusMap.get(r2.id)?.lexical) : false;
          const illegalSteal = (r1.strongsId !== sp.strongsId && r1CleanLex) || (r2.strongsId !== sp.strongsId && r2CleanLex);

          if (!externalClaim && !hasExtraSec && !hasSynt && !illegalSteal) {
            const monoOk = checkMonotonicity(r1.arPos, r2.arPos, sp.startIdx, sp.endIdx, pairIds);
            const ar1Ok = arMatchesHebPart(r1.arWord, sp.parts[0]);
            const ar2Ok = arMatchesHebPart(r2.arWord, sp.parts[1]);
            // Guard: neither Arabic word in a Class 2 split pair may already be a fused full-compound single word
            // (prevents pairing a full name like وَمَلْكِيشُوعَ or وَإِيشْبُوشَثَ with an unrelated neighbor!).
            const eitherIsAlreadyFullName =
              arMatchesFullCompoundSingleWord(r1.arWord, sp.parts) ||
              arMatchesFullCompoundSingleWord(r2.arWord, sp.parts);

            if (monoOk && ar1Ok && ar2Ok && !eitherIsAlreadyFullName) {
              const pairUpdates = [];
              let morphDeriveOk = true;
              const rowsPair = [r1, r2];
              for (let k = 0; k < 2; k++) {
                const rk = rowsPair[k];
                const tk = sp.parts[k];
                const derived = deriveCanonicalMorphFields(lang, tk.morph, {
                  morphPos: rk.morphPos, morphVoice: rk.morphVoice,
                  morphGender: rk.morphGender, morphNumber: rk.morphNumber, morphPerson: rk.morphPerson
                });
                if (!derived) { morphDeriveOk = false; break; }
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
                  wms: [{
                    strongsId: sp.strongsId,
                    order: 1,
                    role: 'primary',
                    pos: tk.index,
                    comp: tk.text,
                    morph: tk.morph,
                    source: 'oshb_wlc'
                  }]
                };
                pairUpdates.push({
                  id: rk.id,
                  vk,
                  arPos: rk.arPos,
                  arWord: rk.arWord,
                  partIndex: k + 1,
                  span: `w${sp.startIdx}-w${sp.endIdx}`,
                  pattern: 'V15-CLASS2-COMPOUND-PHRASE',
                  before: snapshotRow(rk, wmsByMapping.get(rk.id) || []),
                  after
                });
              }
              if (morphDeriveOk) {
                result.class2.push({
                  vk,
                  strongsId: sp.strongsId,
                  lexiconWord: lexWord,
                  span: `w${sp.startIdx}-w${sp.endIdx}`,
                  oshbMorphs: sp.parts.map(p => p.morph),
                  updates: pairUpdates
                });
                claimedRowIds.add(r1.id);
                claimedRowIds.add(r2.id);
                handledAsClass2 = true;
              }
            } else {
              result.deferred.push({
                span: `w${sp.startIdx}-w${sp.endIdx}`, strongsId: sp.strongsId,
                reason: !monoOk ? 'CLASS2_MONOTONICITY_FAIL' : 'CLASS2_ARABIC_PART_MISMATCH',
                arWords: [r1.arWord, r2.arWord]
              });
            }
          }
        }
      }
    }
    if (handledAsClass2) continue;

    // --- TRY CLASS 1 (Single Arabic word <-> full OSHB '+' compound span wStart-wEnd) ---
    if (sameStrongsInSpan.length === 1) {
      const r = sameStrongsInSpan[0];
      if (claimedRowIds.has(r.id)) continue;
      if (r.morphPos === 'syntactic_ar') continue;

      // Guard: NO other row in the verse claims ANY position in wStart..wEnd
      let externalClaim = false;
      for (let p = sp.startIdx; p <= sp.endIdx; p++) {
        const cs = posClaimers.get(p);
        if (cs && [...cs].some(id => id !== r.id)) { externalClaim = true; break; }
      }
      if (externalClaim) {
        result.deferred.push({ span: `w${sp.startIdx}-w${sp.endIdx}`, strongsId: sp.strongsId, arWord: r.arWord, reason: 'CLASS1_SPAN_POSITION_CLAIMED_BY_NEIGHBOR' });
        continue;
      }

      // Guard: Do not drop any non-compound secondary components
      const rWms = wmsByMapping.get(r.id) || [];
      if (rWms.some(w => w.role !== 'primary' && w.role !== 'compound_part' && w.role !== 'compound')) {
        result.deferred.push({ span: `w${sp.startIdx}-w${sp.endIdx}`, strongsId: sp.strongsId, arWord: r.arWord, reason: 'CLASS1_HAS_OTHER_SECONDARY_COMPONENTS' });
        continue;
      }

      // Guard: Clean-anchor monotonicity
      if (!checkMonotonicity(r.arPos, r.arPos, sp.startIdx, sp.endIdx, new Set([r.id]))) {
        result.deferred.push({ span: `w${sp.startIdx}-w${sp.endIdx}`, strongsId: sp.strongsId, arWord: r.arWord, reason: 'CLASS1_MONOTONICITY_FAIL' });
        continue;
      }

      // Guard: Single Arabic word must match consonantal anchors from BOTH first & last parts of the compound
      // (strictly prevents absorbing a 1-half split word like bare بَيْتِ / إِيلَ / فَدَّانَ / عُوبِيدَ!)
      if (!arMatchesFullCompoundSingleWord(r.arWord, sp.parts)) {
        result.deferred.push({ span: `w${sp.startIdx}-w${sp.endIdx}`, strongsId: sp.strongsId, arWord: r.arWord, reason: 'CLASS1_ARABIC_NOT_FULL_COMPOUND_WORD' });
        continue;
      }

      // Guard: Adjacent Arabic word must NOT be the unlinked second/first half of this compound
      const prevAr = dbRows.find(x => x.arPos === r.arPos - 1);
      const nextAr = dbRows.find(x => x.arPos === r.arPos + 1);
      if ((prevAr && arMatchesHebPart(prevAr.arWord, sp.parts[0], 0.8) && !arMatchesHebPart(r.arWord, sp.parts[0], 0.8)) ||
          (nextAr && arMatchesHebPart(nextAr.arWord, sp.parts[sp.parts.length - 1], 0.8) && !arMatchesHebPart(r.arWord, sp.parts[sp.parts.length - 1], 0.8))) {
        result.deferred.push({ span: `w${sp.startIdx}-w${sp.endIdx}`, strongsId: sp.strongsId, arWord: r.arWord, reason: 'CLASS1_ADJACENT_ARABIC_HALF_DETECTED' });
        continue;
      }

      // Derive head-level morphology faithfully from wStart.morph (never blindly forcing proper_noun!)
      const headTok = sp.parts[0];
      const derived = deriveCanonicalMorphFields(lang, headTok.morph, {
        morphPos: r.morphPos, morphVoice: r.morphVoice,
        morphGender: r.morphGender, morphNumber: r.morphNumber, morphPerson: r.morphPerson
      });
      if (!derived) {
        result.deferred.push({ span: `w${sp.startIdx}-w${sp.endIdx}`, strongsId: sp.strongsId, arWord: r.arWord, reason: 'CLASS1_MORPH_DERIVATION_FAIL' });
        continue;
      }

      const fullSurface = sp.parts.map(p => p.text).join(' ');
      const newWms = sp.parts.map((pt, idx) => ({
        strongsId: sp.strongsId,
        order: idx + 1,
        role: idx === 0 ? 'primary' : 'compound_part',
        pos: pt.index,
        comp: pt.text,
        morph: pt.morph,
        source: 'oshb_wlc'
      }));

      const after = {
        strongsId: sp.strongsId,
        origPos: sp.startIdx,
        origWord: lexWord,
        origSurface: fullSurface,
        origMorph: headTok.morph,
        morphPos: derived.morphPos,
        morphStem: derived.morphStem,
        morphTense: derived.morphTense,
        morphVoice: derived.morphVoice,
        morphMood: derived.morphMood,
        morphPerson: derived.morphPerson,
        morphNumber: derived.morphNumber,
        morphGender: derived.morphGender,
        morphCase: derived.morphCase,
        verifiedLocator: `OSHB:B${book}.C${bhsCh}.V${bhsVs}.w${sp.startIdx}-w${sp.endIdx}`,
        verifiedSource: 'oshb_wlc',
        morphSource: 'oshb_wlc',
        origWordLang: lang,
        relationType: r.relationType || null,
        grammarNotes: r.grammarNotes || null,
        wms: newWms
      };

      result.class1.push({
        id: r.id,
        vk,
        arPos: r.arPos,
        arWord: r.arWord,
        strongsId: sp.strongsId,
        lexiconWord: lexWord,
        span: `w${sp.startIdx}-w${sp.endIdx}`,
        oshbMorphs: sp.parts.map(p => p.morph),
        pattern: 'V15-CLASS1-COMPOUND-RANGE',
        before: snapshotRow(r, rWms),
        after
      });
      claimedRowIds.add(r.id);
    }
  }

  return result;
}

function runIsolated() {
  if (!fs.existsSync(BASE_V396_DB)) throw new Error(`Missing approved v396 backup: ${BASE_V396_DB}`);
  fs.copyFileSync(BASE_V396_DB, ISO_DB);
  const baseSha = crypto.createHash('sha256').update(fs.readFileSync(ISO_DB)).digest('hex');
  console.log(`Cloned v396 backup -> ${ISO_DB} (SHA-256: ${baseSha})`);

  // 1. Run NEW auditor on ISO_DB to get exact pre-engine 4-axis status
  console.log('Running NEW 4-axis auditor on v396 baseline to load exact pre-engine row statuses...');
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
      overall: overall === '1',
      lexical: lex === '1',
      lemmaSurface: surf === '1',
      morphology: morph === '1',
      sourceLocator: loc === '1'
    });
  }
  try { fs.unlinkSync(STATUS_DUMP); } catch (_) {}

  // 2. Compute protected 92-verse fingerprint BEFORE
  const protectedVerseKeys = loadProtectedAdjudicatedVerses();
  const fpBefore = computeProtectedRegistryFingerprint(ISO_DB, protectedVerseKeys);
  console.log(`Protected 92-verse fingerprint BEFORE: wm=${fpBefore.wordMappingsSha256.slice(0,12)} wms=${fpBefore.wordMappingStrongsSha256.slice(0,12)}`);

  // 3. Load OSHB and all OT rows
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
  `, path.join(ROOT, 'scratch/tmp_v15_eng_wm.txt'));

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
  `, path.join(ROOT, 'scratch/tmp_v15_eng_wms.txt'));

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
  const allClass1 = [];
  const allClass2Groups = [];
  const allDeferred = [];
  const deferredByReason = {};

  for (const [vk, vObj] of versesMap.entries()) {
    const { book, ch, vs, rows } = vObj;
    const [bhsCh, bhsVs] = getBhsChapterVerse(book, ch, vs);
    const oshbTokens = oshbByBook[book] ? oshbByBook[book].get(`${OT_BOOK_MAP[book]}.${bhsCh}.${bhsVs}`) : null;
    if (!oshbTokens) continue;
    const lang = isBiblicalAramaicVerse(book, ch, vs) ? 'aramaic' : 'hebrew';

    const res = evaluateVerseV15({ book, ch, vs, bhsCh, bhsVs, lang }, rows, oshbTokens, {
      protectedVerseKeys, statusMap, wmsByMapping
    });
    for (const c1 of res.class1) allClass1.push(c1);
    for (const c2 of res.class2) allClass2Groups.push(c2);
    for (const d of res.deferred) {
      allDeferred.push({ vk, ...d });
      deferredByReason[d.reason] = (deferredByReason[d.reason] || 0) + 1;
    }
  }

  const allDiffRows = [];
  for (const c1 of allClass1) {
    allDiffRows.push({
      class: 'CLASS1',
      pattern: c1.pattern,
      vk: c1.vk,
      id: c1.id,
      arPos: c1.arPos,
      arWord: c1.arWord,
      strongsId: c1.strongsId,
      lexiconWord: c1.lexiconWord,
      span: c1.span,
      oshbMorphs: c1.oshbMorphs,
      before: c1.before,
      after: c1.after
    });
  }
  for (const g of allClass2Groups) {
    for (const u of g.updates) {
      allDiffRows.push({
        class: 'CLASS2',
        pattern: u.pattern,
        vk: u.vk,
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

  const tmpApplySql = path.join(ROOT, 'scratch/tmp_v15_apply.sql');
  fs.writeFileSync(tmpApplySql, sqlLines.join('\n'), 'utf8');
  execFileSync(sqlitePath, [ISO_DB], { input: `.read ${tmpApplySql.replace(/\\/g, '/')}\n`, maxBuffer: 64 * 1024 * 1024 });
  try { fs.unlinkSync(tmpApplySql); } catch (_) {}

  // 6. Verify protected 92-verse fingerprint AFTER
  const fpAfter = computeProtectedRegistryFingerprint(ISO_DB, protectedVerseKeys);
  if (fpAfter.wordMappingsSha256 !== fpBefore.wordMappingsSha256 || fpAfter.wordMappingStrongsSha256 !== fpBefore.wordMappingStrongsSha256) {
    throw new Error('CRITICAL: Protected 92 adjudicated verses fingerprint changed!');
  }
  console.log(`Protected 92-verse fingerprint AFTER : UNCHANGED (exact 64-hex SHA-256 match)`);

  // 7. Save frozen diff JSONL and summary JSON
  fs.writeFileSync(DIFF_PATH, allDiffRows.map(r => JSON.stringify(r)).join('\n') + (allDiffRows.length ? '\n' : ''), 'utf8');
  const diffSha = crypto.createHash('sha256').update(fs.readFileSync(DIFF_PATH)).digest('hex');
  const isoSha = crypto.createHash('sha256').update(fs.readFileSync(ISO_DB)).digest('hex');

  const summary = {
    engineVersion: 'v1.15',
    generatedAt: new Date().toISOString(),
    baseV396Sha256: baseSha,
    isolatedDbSha256: isoSha,
    frozenDiffSha256: diffSha,
    class1Count: allClass1.length,
    class2GroupCount: allClass2Groups.length,
    class2RowCount: allClass2Groups.reduce((s, g) => s + g.updates.length, 0),
    totalModifiedRows: allDiffRows.length,
    totalDistinctVersesModified: new Set(allDiffRows.map(d => d.vk)).size,
    deferredCount: allDeferred.length,
    deferredByReason,
    protectedRegistryUnchanged: true,
    protectedFingerprint: fpAfter,
    class1Items: allClass1.map(c => ({ vk: c.vk, arPos: c.arPos, arWord: c.arWord, strongsId: c.strongsId, span: c.span, oshbMorphs: c.oshbMorphs, beforeSurf: c.before.origSurface, afterSurf: c.after.origSurface })),
    class2Items: allClass2Groups.map(g => ({ vk: g.vk, strongsId: g.strongsId, span: g.span, oshbMorphs: g.oshbMorphs, arPair: g.updates.map(u => `#${u.arPos} ${u.arWord} (${u.before.strongsId}->${u.after.strongsId})`) }))
  };
  fs.writeFileSync(SUMMARY_PATH, JSON.stringify(summary, null, 2), 'utf8');

  console.log('\n=== ENGINE v1.15 ISOLATED EXECUTION SUMMARY ===');
  console.log(`Class 1 (Single Arabic word -> wStart-wEnd) : ${summary.class1Count} compounds (${summary.class1Count} rows)`);
  console.log(`Class 2 (Adjacent Arabic pair -> compound_phrase): ${summary.class2GroupCount} compounds (${summary.class2RowCount} rows)`);
  console.log(`Combined Total Modified Rows                : ${summary.totalModifiedRows} rows across ${summary.totalDistinctVersesModified} verses`);
  console.log(`Deferred Candidates                         : ${summary.deferredCount} (${JSON.stringify(deferredByReason)})`);
  console.log(`Frozen Diff SHA-256                         : ${diffSha}`);
  console.log(`Isolated DB SHA-256                         : ${isoSha}`);
}

if (require.main === module) {
  runIsolated();
}

module.exports = {
  evaluateVerseV15,
  arMatchesHebPart,
  arMatchesFullCompoundSingleWord
};
