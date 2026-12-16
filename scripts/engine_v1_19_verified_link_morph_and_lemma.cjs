/**
 * scripts/engine_v1_19_verified_link_morph_and_lemma.cjs
 *
 * Engine v1.19: Verified-Link (lexical=1 & sourceLocator=1) Two-Slice Completion Engine
 * (Isolated trial on approved v399 DB: scratch/v399_approved_backup.db)
 *
 * TWO STRICTLY SEPARATED SLICES:
 *   - Slice A (Derived Morphology Only, from 946 morphOnly candidates):
 *       LOCKS: strongs_id, orig_word_position, verified_locator, ar_word, orig_surface,
 *              orig_morphology, orig_word, verified_source, morph_source, orig_word_lang,
 *              relation_type, grammar_notes, word_mapping_strongs.
 *       UPDATES ONLY: derived morph_* columns (morph_pos, morph_stem, morph_tense,
 *              morph_voice, morph_mood, morph_person, morph_number, morph_gender, morph_case)
 *              strictly derived from tok.morph (requiring orig_morphology === tok.morph).
 *              Preserves morph_pos='preposition' on HR/Sp* / AR/Sp* while filling suffix
 *              person/gender/number; leaves inapplicable fields NULL on Greek nouns.
 *   - Slice B (Lexical Lemma orig_word Only, from 1,529 surfOnly candidates):
 *       LOCKS: strongs_id, orig_word_position, verified_locator, ar_word, orig_surface,
 *              orig_morphology, morph_*, verified_source, morph_source, orig_word_lang,
 *              relation_type, grammar_notes, word_mapping_strongs.
 *       UPDATES ONLY: orig_word to the canonical lexicon lemma for the SAME strongs_id
 *              (strongs_entries.original_word for OT; SBLGNT tok.lemma NFC for NT),
 *              STRICTLY requiring orig_surface & wms.orig_component to ALREADY match tok!
 *
 * STRICT UNIVERSAL GUARDS (BOTH SLICES):
 *   1. Protected 92 adjudicated verses excluded + verified via verifyProtectedFingerprintsEqual.
 *   2. TR, OSHB '+' compounds, compound_phrase, and multi-component WMS excluded.
 *   3. Full old-locator identity lock (validateOldLocatorIdentity).
 *   4. Independent contextual Arabic-to-source proof (checkFullContextualGuards +
 *      pure-conjunction content-word guard + cleanWitnessCount >= 1).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const {
  loadAllSources,
  OT_BOOK_MAP,
  TR_BOOK_OSIS_MAP,
  getBhsChapterVerse,
  isBiblicalAramaicVerse,
  verifyHebrewStrongsAgainstLemma,
  greekStrongsMatchesLemma,
  canonHebSurface,
  normGreekWord,
  findOshbCompoundSpanAt,
  deriveCanonicalMorphFields,
  strongsHebrewMap
} = require('./full_66_books_audit_helpers.cjs');
const {
  getSqlitePath,
  buildCleanCorpusWitnessIndex,
  checkFullContextualGuards
} = require('./engine_v1_11_atomic_closed_pair_swap.cjs');
const { canonArabicWord } = require('./whole_verse_general_repair_engine.cjs');
const {
  loadProtectedAdjudicatedVerses,
  computeProtectedRegistryFingerprint
} = require('./protected_adjudicated_registry.cjs');
const {
  validateOldLocatorIdentity,
  verifyProtectedFingerprintsEqual,
  getCleanWitnessCount,
  parseLocatorPositions
} = require('./engine_v1_18_strict_monotonic_exact_triple.cjs');

const AR_VALID_CONJ_RE = /^(?:[وف])?(?:و|ف|ثم|او|ام|بل|لكن|اما|ايضا|كي|لكي|لئلا|حتى|اذا|اذ|لو|لولا|كما|بينما|لما|انما|حيث|الا|(?:ل|ب)?ان(?:ي|ني|ك|كم|كن|كما|ه|ها|هم|هن|هما|نا)?|لكن(?:ي|ني|ك|كم|كن|كما|ه|ها|هم|هن|هما|نا)?)$/;
const AR_PLURAL_REL_RE = /^(?:[وف])?(?:ب|ل|ك)?(?:الذين|اللذين|اللواتي|اللاتي|اللائي)$/;

const AR_PREP_STEMS_FOR_SUFFIX = '(?:من|عن|الي|علي|ال|عل|في|مع|ب|ل|عند|بين|تحت|فوق|امام|وراء|خلف|حول|بعد|قبل|دون|نحو|قدام|مثل|ضد|لدن|اجل|لاجل|تجاه|وسط)';
const AR_PREP_SUFFIX_PATTERNS = [
  { re: new RegExp(`^[وف]?${AR_PREP_STEMS_FOR_SUFFIX}(?:نا)$`), person: '1', number: 'plural' },
  { re: new RegExp(`^[وف]?${AR_PREP_STEMS_FOR_SUFFIX}(?:ني|ي)$`), person: '1', number: 'singular' },
  { re: new RegExp(`^[وف]?${AR_PREP_STEMS_FOR_SUFFIX}(?:كم|كن|كما)$`), person: '2', number: 'plural' },
  { re: new RegExp(`^[وف]?${AR_PREP_STEMS_FOR_SUFFIX}(?:ك)$`), person: '2', number: 'singular' },
  { re: new RegExp(`^[وف]?${AR_PREP_STEMS_FOR_SUFFIX}(?:هم|هن|هما)$`), person: '3', number: 'plural' },
  { re: new RegExp(`^[وف]?${AR_PREP_STEMS_FOR_SUFFIX}(?:ه|ها)$`), person: '3', number: 'singular' }
];

function parseArabicPrepSuffixPersonNumber(rawArWord) {
  const arClean = canonArabicWord(rawArWord);
  if (!arClean) return null;
  // Special handling for عَلَيَّ / إِلَيَّ / فِيَّ (ending in ي with shadda = 1s) vs bare على / إلى / في
  const rawClean = String(rawArWord || '').replace(/[.,;:!?«»""''()\[\]—\-،؛؟]/g, '').trim();
  if (/^[وف]?(?:على|إلى|الى|في)$/.test(arClean)) {
    if (/ي[\u064B-\u0650\u0652]*\u0651|\u0651[\u064B-\u0650\u0652]*ي$/.test(rawClean)) {
      return { person: '1', number: 'singular' };
    }
    return null;
  }
  // Handle عليّ / إليّ normalized to علي / الي
  if (/^[وف]?(?:علي|الي|في)$/.test(arClean)) {
    if (/ي[\u064B-\u0650\u0652]*\u0651|\u0651[\u064B-\u0650\u0652]*ي$/.test(rawClean)) {
      return { person: '1', number: 'singular' };
    }
    return null;
  }
  for (const pat of AR_PREP_SUFFIX_PATTERNS) {
    if (pat.re.test(arClean)) return { person: pat.person, number: pat.number };
  }
  return null;
}

function checkVerseCleanAnchorCrossing(r, verseCleanAnchors) {
  if (!verseCleanAnchors || verseCleanAnchors.length === 0 || !r.origPos) return null;
  for (const a of verseCleanAnchors) {
    if (a.id === r.id) continue;
    if (a.arPos < r.arPos && a.maxPos > r.origPos) {
      return `DEFERRED_CROSSES_CLEAN_ANCHOR(row=#${r.arPos}@w${r.origPos},anchor=#${a.arPos}@w${a.maxPos})`;
    }
    if (a.arPos > r.arPos && a.minPos < r.origPos) {
      return `DEFERRED_CROSSES_CLEAN_ANCHOR(row=#${r.arPos}@w${r.origPos},anchor=#${a.arPos}@w${a.minPos})`;
    }
  }
  return null;
}

function sha256File(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

function sv(v) {
  return (v === null || v === undefined || v === '') ? 'NULL' : `'${String(v).replace(/'/g, "''")}'`;
}

function normNull(v) {
  return (v === null || v === undefined || v === '') ? null : String(v);
}

/**
 * Derive strict canonical morphology for Slice A, explicitly enforcing:
 *   - HR/Sp* / AR/Sp* keeps morphPos='preposition' and fills suffix person/gender/number.
 *   - Greek nouns (N-) fill ONLY morphPos/case/number/gender (stem/tense/voice/mood/person = NULL).
 */
function deriveStrictSliceAMorph(lang, rawMorph, curRow) {
  const isGreek = lang === 'greek';
  if (!isGreek && rawMorph) {
    const segs = rawMorph.split('/');
    if (segs.length >= 2 && /^(HR|AR|R)$/.test(segs[segs.length - 2]) && /^Sp/.test(segs[segs.length - 1]) && (segs.length === 2 || /^(HC|AC|C)$/.test(segs[0]))) {
      const spTag = segs[segs.length - 1];
      const pMap = { '1': '1', '2': '2', '3': '3' };
      const gMap = { m: 'masculine', f: 'feminine', c: 'common', b: 'both' };
      const nMap = { s: 'singular', p: 'plural', d: 'dual' };
      return {
        morphPos: 'preposition',
        morphStem: null,
        morphTense: null,
        morphVoice: null,
        morphMood: null,
        morphPerson: pMap[spTag[2]] || null,
        morphGender: gMap[spTag[3]] || null,
        morphNumber: nMap[spTag[4]] || null,
        morphCase: null
      };
    }
  }
  const d = deriveCanonicalMorphFields(lang, rawMorph, false, curRow);
  if (!d || !d.morphPos) return null;
  if (isGreek && /^N-/.test(rawMorph || '')) {
    return {
      morphPos: curRow.morphPos === 'proper_noun' ? 'proper_noun' : 'noun',
      morphStem: null,
      morphTense: null,
      morphVoice: null,
      morphMood: null,
      morphPerson: null,
      morphNumber: d.morphNumber || null,
      morphGender: d.morphGender || null,
      morphCase: d.morphCase || null
    };
  }
  return {
    morphPos: d.morphPos,
    morphStem: d.morphStem || null,
    morphTense: d.morphTense || null,
    morphVoice: d.morphVoice || null,
    morphMood: d.morphMood || null,
    morphPerson: d.morphPerson || null,
    morphNumber: d.morphNumber || null,
    morphGender: d.morphGender || null,
    morphCase: d.morphCase || null
  };
}

function checkSharedGuards({ r, tok, lang, book, ch, vs, bhsCh, bhsVs, isProtected, isCompound, witnessIdx, derived, verseCleanAnchors }) {
  if (isProtected) return 'DEFERRED_PROTECTED_VERSE';
  const isGreek = lang === 'greek';
  const expectedMorphSource = isGreek ? 'morphgnt_sblgnt' : 'oshb_wlc';

  if ((r.locator && r.locator.startsWith('TR:')) || r.morphSource === 'morphgnt_tr' || r.verifiedSource === 'morphgnt_tr') {
    return 'DEFERRED_EDITION_TR_EXCLUDED';
  }
  if ((r.morphSource && r.morphSource !== expectedMorphSource) || (r.verifiedSource && r.verifiedSource !== expectedMorphSource)) {
    return 'DEFERRED_EDITION_MISMATCH';
  }
  if (isCompound || r.relType === 'compound_phrase') {
    return 'DEFERRED_COMPOUND_EXCLUDED';
  }
  if (!r.wms || r.wms.length !== 1 || r.wms[0].role !== 'primary' || r.wms[0].strongsId !== r.strongsId) {
    return 'DEFERRED_MULTI_OR_NON_PRIMARY_WMS';
  }
  const oldLocErr = validateOldLocatorIdentity(r, { book, ch, vs, bhsCh, bhsVs, isGreek });
  if (oldLocErr) {
    return `DEFERRED_LOCATOR_IDENTITY:${oldLocErr}`;
  }
  // v1.19.1 Guard 1: Reject rows whose link crosses a clean anchor in the same verse (e.g. Mark 2:21 #7 @ w18)
  const crossErr = checkVerseCleanAnchorCrossing(r, verseCleanAnchors);
  if (crossErr) return crossErr;
  if (!tok) return 'DEFERRED_NO_SOURCE_TOKEN';

  // Re-verify lexical match independently
  const lexOk = isGreek
    ? (tok.lemma && greekStrongsMatchesLemma(r.strongsId, tok.lemma))
    : (tok.lemma && verifyHebrewStrongsAgainstLemma(r.strongsId, tok.lemma, r.origMorph || tok.morph));
  if (!lexOk) return 'DEFERRED_LEXICAL_REVERIFY_FAIL';

  // Lock orig_morphology === tok.morph
  if (!r.origMorph || !tok.morph || r.origMorph !== tok.morph) {
    return 'DEFERRED_ORIG_MORPH_LOCKED_MISMATCH';
  }
  // Lock wms.orig_morphology === tok.morph
  if (r.wms[0].origMorph !== tok.morph) {
    return 'DEFERRED_WMS_MORPH_LOCKED_MISMATCH';
  }

  // Independent contextual Arabic-to-source proof
  if (!derived || !derived.morphPos) return 'DEFERRED_MORPH_DERIVATION_FAIL';
  const ctxRej = checkFullContextualGuards(r, tok, derived, isGreek, witnessIdx);
  if (ctxRej) return `DEFERRED_CONTEXTUAL_GUARD:${ctxRej}`;
  if (derived.morphPos === 'conjunction') {
    const arC = canonArabicWord(r.arWord);
    if (!arC || !AR_VALID_CONJ_RE.test(arC)) return `DEFERRED_PURE_CONJ_ON_CONTENT_WORD(ar=${arC})`;
  }
  const arCleanRel = canonArabicWord(r.arWord);
  if (AR_PLURAL_REL_RE.test(arCleanRel) && derived.morphNumber === 'singular') {
    return `DEFERRED_PLURAL_ARABIC_REL_ON_SINGULAR_SOURCE(ar=${arCleanRel})`;
  }
  const wCnt = getCleanWitnessCount(witnessIdx, r.arWord, r.strongsId);
  if (wCnt < 1) return 'DEFERRED_ZERO_CLEAN_ARABIC_WITNESS';

  return null;
}

function parseArabic2sDiacritizedGender(rawArWord) {
  const rawClean = String(rawArWord || '').replace(/[.,;:!?«»""''()\[\]—\-،؛؟\u0640]/g, '').trim();
  if (/ك\u0651?\u064E$/.test(rawClean)) return 'masculine';
  if (/ك\u0651?\u0650$/.test(rawClean)) return 'feminine';
  return null;
}

function checkRepeatedStrongsInSourceVerse(r, tokens, verseCleanAnchors) {
  if (!tokens || !tokens.length || !r.strongsId) return null;
  const isGreek = r.book >= 40;
  const matching = [];
  for (const t of tokens) {
    const ok = isGreek
      ? (t.lemma && greekStrongsMatchesLemma(r.strongsId, t.lemma))
      : (t.lemma && verifyHebrewStrongsAgainstLemma(r.strongsId, t.lemma, r.origMorph || t.morph));
    if (ok) matching.push(t.index);
  }
  if (matching.length <= 1) return null;
  const cleanPosSet = new Set();
  for (const a of (verseCleanAnchors || [])) {
    for (let p = a.minPos; p <= a.maxPos; p++) cleanPosSet.add(p);
  }
  const otherUnverified = matching.filter(idx => idx !== r.origPos && !cleanPosSet.has(idx));
  if (otherUnverified.length > 0) {
    return `DEFERRED_REPEATED_STRONGS_IN_SOURCE_VERSE(${r.strongsId}@w${r.origPos},otherUnverified=${otherUnverified.join(',')})`;
  }
  return null;
}

/**
 * Pure evaluator for Slice A (Derived Morphology Only).
 */
function evaluateRowSliceAMorph({ r, tok, tokens, lang, book, ch, vs, bhsCh, bhsVs, isProtected, isCompound, witnessIdx, verseCleanAnchors }) {
  if (!r.st || !(r.st.lexical && r.st.sourceLocator && r.st.lemmaSurface && !r.st.morphology)) {
    return { accepted: false, reason: 'NOT_IN_SLICE_A', inSlicePool: false };
  }
  // v1.19.1 Guard 3: Never overwrite Directional He (Sd) / morph_case='directional' with 'absolute'
  if ((r.origMorph && /(?:^|\/)Sd(?:$|\/)/.test(r.origMorph)) || normNull(r.morphCase) === 'directional') {
    return { accepted: false, reason: 'DEFERRED_DIRECTIONAL_HE_CASE_CONFLICT', inSlicePool: true };
  }
  const derived = tok ? deriveStrictSliceAMorph(lang, tok.morph, r) : null;
  const err = checkSharedGuards({ r, tok, lang, book, ch, vs, bhsCh, bhsVs, isProtected, isCompound, witnessIdx, derived, verseCleanAnchors });
  if (err) return { accepted: false, reason: err, inSlicePool: true };

  // v1.19.1 + v1.19.2 Guards on HR/Sp* / AR/Sp* pronominal suffixes (checked BEFORE verse-level repetition for precise diagnostics)
  if (lang !== 'greek' && r.origMorph && /\/Sp\d/.test(r.origMorph) && derived.morphPos === 'preposition') {
    const arPn = parseArabicPrepSuffixPersonNumber(r.arWord);
    // v1.19.2 Guard A1: Bare Arabic preposition without attached pronoun cannot receive suffix person/gender/number (Exod 24:12 #6, Jer 44:29 #9, Amos 3:2 #10)
    if (!arPn) {
      return {
        accepted: false,
        reason: `DEFERRED_BARE_ARABIC_PREP_ON_SUFFIXED_SOURCE(ar=${canonArabicWord(r.arWord)},src=${r.origMorph})`,
        inSlicePool: true
      };
    }
    if (arPn.person !== derived.morphPerson || arPn.number !== derived.morphNumber) {
      return {
        accepted: false,
        reason: `DEFERRED_ARABIC_SOURCE_SUFFIX_CONFLICT(ar=${arPn.person}${arPn.number[0]},src=${derived.morphPerson}${(derived.morphNumber || '?')[0]})`,
        inSlicePool: true
      };
    }
    // v1.19.2 Guard A3: Diacritized 2ms (ـكَ) vs 2fs (ـكِ) gender conflict (catches pausal עִמָּךְ in 1Sam 20:13 #19!)
    if (derived.morphPerson === '2' && derived.morphNumber === 'singular' && (derived.morphGender === 'masculine' || derived.morphGender === 'feminine')) {
      const ar2sG = parseArabic2sDiacritizedGender(r.arWord);
      if (ar2sG && ar2sG !== derived.morphGender) {
        return {
          accepted: false,
          reason: `DEFERRED_ARABIC_2S_GENDER_CONFLICT(ar=${ar2sG},src=${derived.morphGender})`,
          inSlicePool: true
        };
      }
    }
  }

  // v1.24.1 G5100/G5101 guard
  const g5100ErrA = (lang === 'greek') ? checkGreekG5100G5101Guard(r, tok) : null;
  if (g5100ErrA) return { accepted: false, reason: g5100ErrA, inSlicePool: true };

  // v1.19.2 Guard A2: Reject repeated Strong's in source verse when another occurrence is unverified (e.g. Isa 48:11 #2)
  const repErr = checkRepeatedStrongsInSourceVerse(r, tokens, verseCleanAnchors);
  if (repErr) return { accepted: false, reason: repErr, inSlicePool: true };

  const before = {
    morph_pos: normNull(r.morphPos),
    morph_stem: normNull(r.morphStem),
    morph_tense: normNull(r.morphTense),
    morph_voice: normNull(r.morphVoice),
    morph_mood: normNull(r.morphMood),
    morph_person: normNull(r.morphPerson),
    morph_number: normNull(r.morphNumber),
    morph_gender: normNull(r.morphGender),
    morph_case: normNull(r.morphCase)
  };
  const after = {
    morph_pos: normNull(derived.morphPos),
    morph_stem: normNull(derived.morphStem),
    morph_tense: normNull(derived.morphTense),
    morph_voice: normNull(derived.morphVoice),
    morph_mood: normNull(derived.morphMood),
    morph_person: normNull(derived.morphPerson),
    morph_number: normNull(derived.morphNumber),
    morph_gender: normNull(derived.morphGender),
    morph_case: normNull(derived.morphCase)
  };

  const changedFields = Object.keys(before).filter(k => before[k] !== after[k]);
  if (changedFields.length === 0) {
    return { accepted: false, reason: 'DEFERRED_NO_DERIVED_MORPH_DELTA', inSlicePool: true };
  }

  return {
    accepted: true,
    reason: null,
    inSlicePool: true,
    changedFields,
    before,
    after,
    cleanWitnessCount: getCleanWitnessCount(witnessIdx, r.arWord, r.strongsId)
  };
}

/**
 * v1.24.1 Guard: Distinguish Greek G5100 (indefinite τις "someone/أَحَدٌ") vs G5101 (interrogative τίς "who/what/مَا/مَنْ").
 * Rejects G5100 on Arabic interrogatives or accented interrogative surfaces (e.g. John 2:25 #12 "مَا" -> τί),
 * and rejects G5101 on indefinite Arabic words (e.g. "أَحَدٌ"), while preserving valid G5100 "أَحَدٌ" -> τις.
 */
const AR_INTERROGATIVE_G5101_RE = /^(?:[وفلبك])?(?:ما|ماذا|من|اي|اية|لماذا|بماذا|فيم|بم|لم)$/;
const AR_INDEFINITE_G5100_RE = /^(?:[وفلبك])?(?:احد|احدا|احدهم|احدكم|احدنا|بعض|بعضهم|بعضكم|شيء|شيئا|انسان|انسانا|رجل|واحد|واحدا|قليل|نوع)$/;

function checkGreekG5100G5101Guard(r, tok) {
  if (!r || (r.strongsId !== 'G5100' && r.strongsId !== 'G5101')) return null;
  const arC = canonArabicWord(r.arWord || '');
  const surf = String((tok && (tok.surfaceClean || tok.surfaceNorm || tok.surface)) || r.origSurface || '').normalize('NFC').trim();
  if (r.strongsId === 'G5100') {
    if (AR_INTERROGATIVE_G5101_RE.test(arC)) {
      return `DEFERRED_G5100_INDEFINITE_ON_INTERROGATIVE_ARABIC(ar=${arC},surf=${surf})`;
    }
    if (/^τ[ίὶ]/i.test(surf) && !AR_INDEFINITE_G5100_RE.test(arC)) {
      return `DEFERRED_G5100_INDEFINITE_ON_ACCENTED_INTERROGATIVE_SURFACE(ar=${arC},surf=${surf})`;
    }
  } else if (r.strongsId === 'G5101') {
    if (AR_INDEFINITE_G5100_RE.test(arC)) {
      return `DEFERRED_G5101_INTERROGATIVE_ON_INDEFINITE_ARABIC(ar=${arC},surf=${surf})`;
    }
  }
  return null;
}

/**
 * Pure evaluator for Slice B (Lexical Lemma orig_word Only).
 */
function evaluateRowSliceBLemma({ r, tok, lang, book, ch, vs, bhsCh, bhsVs, isProtected, isCompound, witnessIdx, hebLexMap, verseCleanAnchors }) {
  if (!r.st || !(r.st.lexical && r.st.sourceLocator && r.st.morphology && !r.st.lemmaSurface)) {
    return { accepted: false, reason: 'NOT_IN_SLICE_B', inSlicePool: false };
  }
  const isGreek = lang === 'greek';
  const derived = tok ? deriveStrictSliceAMorph(lang, tok.morph, r) : null;
  const err = checkSharedGuards({ r, tok, lang, book, ch, vs, bhsCh, bhsVs, isProtected, isCompound, witnessIdx, derived, verseCleanAnchors });
  if (err) return { accepted: false, reason: err, inSlicePool: true };
  const g5100Err = isGreek ? checkGreekG5100G5101Guard(r, tok) : null;
  if (g5100Err) return { accepted: false, reason: g5100Err, inSlicePool: true };

  // Strict lock on orig_surface AND wms.orig_component: BOTH must ALREADY match the source token!
  if (isGreek) {
    const tNorms = [tok.surfacePunct, tok.surfaceClean, tok.surfaceNorm].filter(Boolean).map(normGreekWord);
    if (!r.origSurface || !tNorms.includes(normGreekWord(r.origSurface))) {
      return { accepted: false, reason: 'DEFERRED_ORIG_SURFACE_LOCKED_MISMATCH', inSlicePool: true };
    }
    if (!r.wms[0].origComponent || !tNorms.includes(normGreekWord(r.wms[0].origComponent))) {
      return { accepted: false, reason: 'DEFERRED_WMS_SURFACE_LOCKED_MISMATCH', inSlicePool: true };
    }
    const targetLemma = String(tok.lemma || '').normalize('NFC').trim();
    if (!targetLemma) return { accepted: false, reason: 'DEFERRED_MISSING_CANONICAL_LEMMA', inSlicePool: true };
    if (normNull(r.origWord) === targetLemma) {
      return { accepted: false, reason: 'DEFERRED_ORIG_WORD_ALREADY_CANONICAL', inSlicePool: true };
    }
    return {
      accepted: true,
      reason: null,
      inSlicePool: true,
      before: { orig_word: normNull(r.origWord) },
      after: { orig_word: targetLemma },
      cleanWitnessCount: getCleanWitnessCount(witnessIdx, r.arWord, r.strongsId)
    };
  } else {
    const srcSurfCanon = canonHebSurface(tok.text || tok.surface || '');
    if (!r.origSurface || canonHebSurface(r.origSurface) !== srcSurfCanon) {
      return { accepted: false, reason: 'DEFERRED_ORIG_SURFACE_LOCKED_MISMATCH', inSlicePool: true };
    }
    if (!r.wms[0].origComponent || canonHebSurface(r.wms[0].origComponent) !== srcSurfCanon) {
      return { accepted: false, reason: 'DEFERRED_WMS_SURFACE_LOCKED_MISMATCH', inSlicePool: true };
    }
    if (['H9002', 'H9003', 'H9004', 'H9005', 'H9009'].includes(r.strongsId)) {
      return { accepted: false, reason: 'DEFERRED_SPLIT_PREFIX_STRONGS', inSlicePool: true };
    }
    const targetLemma = (hebLexMap || strongsHebrewMap).get(r.strongsId);
    if (!targetLemma) return { accepted: false, reason: 'DEFERRED_MISSING_CANONICAL_LEMMA', inSlicePool: true };
    if (normNull(r.origWord) === targetLemma) {
      return { accepted: false, reason: 'DEFERRED_ORIG_WORD_ALREADY_CANONICAL', inSlicePool: true };
    }
    return {
      accepted: true,
      reason: null,
      inSlicePool: true,
      before: { orig_word: normNull(r.origWord) },
      after: { orig_word: targetLemma },
      cleanWitnessCount: getCleanWitnessCount(witnessIdx, r.arWord, r.strongsId)
    };
  }
}

function runIsolatedV19() {
  const t0 = Date.now();
  const ROOT = path.resolve(__dirname, '..');
  const BASE_DB = path.join(ROOT, 'scratch/v399_approved_backup.db');
  const OUT_A_DB = path.join(ROOT, 'scratch/isolated_v1_19_sliceA.db');
  const OUT_B_DB = path.join(ROOT, 'scratch/isolated_v1_19_sliceB.db');
  const OUT_COMB_DB = path.join(ROOT, 'scratch/isolated_v1_19_combined.db');
  const STATUS_DUMP = path.join(ROOT, 'scratch/combined_v399_candidate_status.tsv');
  const DIFF_A_PATH = path.join(ROOT, 'scripts/engine_v1_19_sliceA_morph_frozen_diff.jsonl');
  const DIFF_B_PATH = path.join(ROOT, 'scripts/engine_v1_19_sliceB_lemma_frozen_diff.jsonl');
  const SUMMARY_PATH = path.join(ROOT, 'scripts/engine_v1_19_summary.json');
  const sqlitePath = getSqlitePath(ROOT);

  const baseSha = sha256File(BASE_DB);
  if (baseSha !== 'f6aa0fd63a24a48e7c15afa786f828cede98183274ba1488feb5a33221c0dbe5') {
    throw new Error(`v399 base DB SHA mismatch: ${baseSha}`);
  }

  const statusMap = new Map();
  for (const l of fs.readFileSync(STATUS_DUMP, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const [id, , , overall, lex, surf, morph, loc] = l.split('\t');
    statusMap.set(id, {
      overall: overall === '1', lexical: lex === '1', lemmaSurface: surf === '1', morphology: morph === '1', sourceLocator: loc === '1'
    });
  }

  function queryToFile(sql, outPath) {
    const sf = outPath + '.sql';
    fs.writeFileSync(sf, `.mode list\n.separator "|"\n.output ${outPath.replace(/\\/g, '/')}\n${sql}\n.output stdout\n`, 'utf8');
    try {
      execFileSync(sqlitePath, [BASE_DB], { input: `.read ${sf.replace(/\\/g, '/')}\n`, maxBuffer: 128 * 1024 * 1024 });
      return fs.readFileSync(outPath, 'utf8');
    } finally {
      try { fs.unlinkSync(sf); } catch (_) {}
      try { fs.unlinkSync(outPath); } catch (_) {}
    }
  }

  console.log('Loading sources, protected registry, and v399 DB rows...');
  const { oshbByBook, sblByBook } = loadAllSources();
  const protectedSet = loadProtectedAdjudicatedVerses();
  const preProtFp = computeProtectedRegistryFingerprint(BASE_DB, protectedSet);

  const wmsRaw = queryToFile(`
    SELECT rowid, mapping_id, COALESCE(strongs_id,''), COALESCE(link_role,''),
           COALESCE(orig_word_position,''), COALESCE(orig_component,''), COALESCE(orig_morphology,'')
    FROM word_mapping_strongs ORDER BY mapping_id, link_order;
  `, path.join(ROOT, 'scratch/tmp_v19_run_wms.txt'));
  const wmsByMapping = new Map();
  for (const l of wmsRaw.split('\n')) {
    if (!l) continue;
    const [rid, mid, sid, role, opos, comp, morph] = l.split('|');
    if (!wmsByMapping.has(mid)) wmsByMapping.set(mid, []);
    wmsByMapping.get(mid).push({
      id: rid, strongsId: sid || null, role: role || null,
      origPos: opos ? parseInt(opos, 10) : null,
      origComponent: comp || null, origMorph: morph || null
    });
  }

  const wmRaw = queryToFile(`
    SELECT vr.book_id, vr.chapter_num, vr.verse_num, wm.id, wm.ar_word_position, wm.ar_word,
           COALESCE(wm.strongs_id,''), COALESCE(wm.orig_word_position,''), COALESCE(wm.verified_locator,''),
           COALESCE(wm.orig_word,''), COALESCE(wm.orig_surface,''), COALESCE(wm.orig_morphology,''),
           COALESCE(wm.morph_pos,''), COALESCE(wm.morph_stem,''), COALESCE(wm.morph_tense,''),
           COALESCE(wm.morph_voice,''), COALESCE(wm.morph_mood,''), COALESCE(wm.morph_person,''),
           COALESCE(wm.morph_number,''), COALESCE(wm.morph_gender,''), COALESCE(wm.morph_case,''),
           COALESCE(wm.morph_source,''), COALESCE(wm.verified_source,''), COALESCE(wm.relation_type,'')
    FROM verses vr JOIN word_mappings wm ON wm.verse_id = vr.id
    ORDER BY vr.book_id, vr.chapter_num, vr.verse_num, wm.ar_word_position;
  `, path.join(ROOT, 'scratch/tmp_v19_run_wm.txt'));

  const allRows = [];
  for (const l of wmRaw.split('\n')) {
    if (!l) continue;
    const p = l.split('|');
    const b = parseInt(p[0], 10), ch = parseInt(p[1], 10), vs = parseInt(p[2], 10);
    allRows.push({
      book: b, ch, vs, vk: `${b}:${ch}:${vs}`,
      id: p[3], arPos: parseInt(p[4], 10), arWord: p[5],
      strongsId: p[6] || null, origPos: p[7] ? parseInt(p[7], 10) : null,
      locator: p[8] || null, origWord: p[9] || null, origSurface: p[10] || null,
      origMorph: p[11] || null, morphPos: p[12] || null, morphStem: p[13] || null,
      morphTense: p[14] || null, morphVoice: p[15] || null, morphMood: p[16] || null,
      morphPerson: p[17] || null, morphNumber: p[18] || null, morphGender: p[19] || null,
      morphCase: p[20] || null, morphSource: p[21] || null, verifiedSource: p[22] || null,
      relType: p[23] || null, wms: wmsByMapping.get(p[3]) || [], st: statusMap.get(p[3])
    });
  }

  console.log('Building enriched v399 clean-corpus witness index (186,209 clean records)...');
  const witnessIdx = buildCleanCorpusWitnessIndex(allRows, statusMap);

  // Build per-verse clean anchor spans (including secondary WMS positions) for Guard 1
  const cleanAnchorsByVerse = new Map();
  for (const r of allRows) {
    const isSynt = r.morphPos === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'));
    if (isSynt || !r.st || !r.st.overall) continue;
    const posArr = parseLocatorPositions(r.locator, r.origPos, r.wms);
    if (!posArr.length) continue;
    if (!cleanAnchorsByVerse.has(r.vk)) cleanAnchorsByVerse.set(r.vk, []);
    cleanAnchorsByVerse.get(r.vk).push({ id: r.id, arPos: r.arPos, minPos: posArr[0], maxPos: posArr[posArr.length - 1] });
  }

  const sliceAStats = { candidates: 0, accepted: 0, acceptedByLang: { hebrew: 0, aramaic: 0, greek: 0 }, deferredByReason: {}, touchedVerses: new Set() };
  const sliceBStats = { candidates: 0, accepted: 0, acceptedByLang: { hebrew: 0, aramaic: 0, greek: 0 }, deferredByReason: {}, touchedVerses: new Set() };
  const diffALines = [];
  const diffBLines = [];
  const sqlA = ['BEGIN TRANSACTION;'];
  const sqlB = ['BEGIN TRANSACTION;'];

  for (const r of allRows) {
    const isSynt = r.morphPos === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'));
    if (isSynt || !r.st || r.st.overall) continue;

    const lang = r.book >= 40 ? 'greek' : (isBiblicalAramaicVerse(r.book, r.ch, r.vs) ? 'aramaic' : 'hebrew');
    const bk = r.book <= 39 ? OT_BOOK_MAP[r.book] : TR_BOOK_OSIS_MAP[r.book];
    let tokens = null, bhsCh = r.ch, bhsVs = r.vs;
    if (r.book <= 39) {
      [bhsCh, bhsVs] = getBhsChapterVerse(r.book, r.ch, r.vs);
      tokens = oshbByBook[r.book] ? oshbByBook[r.book].get(`${bk}.${bhsCh}.${bhsVs}`) : null;
    } else {
      tokens = sblByBook[r.book] ? sblByBook[r.book].get(`${r.ch}:${r.vs}`) : null;
    }
    const tok = (tokens && r.origPos) ? tokens.find(t => t.index === r.origPos) : null;
    const isCompound = (lang !== 'greek' && tokens && r.origPos) ? Boolean(findOshbCompoundSpanAt(tokens, r.origPos)) : false;
    const isProtected = protectedSet.has(r.vk);

    const verseCleanAnchors = cleanAnchorsByVerse.get(r.vk) || [];

    if (r.st.lexical && r.st.sourceLocator && r.st.lemmaSurface && !r.st.morphology) {
      sliceAStats.candidates++;
      const resA = evaluateRowSliceAMorph({ r, tok, tokens, lang, book: r.book, ch: r.ch, vs: r.vs, bhsCh, bhsVs, isProtected, isCompound, witnessIdx, verseCleanAnchors });
      if (resA.accepted) {
        sliceAStats.accepted++;
        sliceAStats.acceptedByLang[lang]++;
        sliceAStats.touchedVerses.add(r.vk);
        const a = resA.after;
        sqlA.push(`UPDATE word_mappings SET morph_pos=${sv(a.morph_pos)}, morph_stem=${sv(a.morph_stem)}, morph_tense=${sv(a.morph_tense)}, morph_voice=${sv(a.morph_voice)}, morph_mood=${sv(a.morph_mood)}, morph_person=${sv(a.morph_person)}, morph_number=${sv(a.morph_number)}, morph_gender=${sv(a.morph_gender)}, morph_case=${sv(a.morph_case)} WHERE id=${sv(r.id)};`);
        diffALines.push(JSON.stringify({
          slice: 'V19_SLICE_A_DERIVED_MORPH',
          verseKey: r.vk, ref: `${bk} ${r.ch}:${r.vs}`, lang, id: r.id,
          arPos: r.arPos, arWord: r.arWord, strongsId: r.strongsId,
          locator: r.locator, origSurface: r.origSurface, origMorph: r.origMorph,
          changedFields: resA.changedFields, before: resA.before, after: resA.after,
          cleanWitnessCount: resA.cleanWitnessCount
        }));
      } else {
        sliceAStats.deferredByReason[resA.reason] = (sliceAStats.deferredByReason[resA.reason] || 0) + 1;
      }
    } else if (r.st.lexical && r.st.sourceLocator && r.st.morphology && !r.st.lemmaSurface) {
      sliceBStats.candidates++;
      const resB = evaluateRowSliceBLemma({ r, tok, lang, book: r.book, ch: r.ch, vs: r.vs, bhsCh, bhsVs, isProtected, isCompound, witnessIdx, hebLexMap: strongsHebrewMap, verseCleanAnchors });
      if (resB.accepted) {
        sliceBStats.accepted++;
        sliceBStats.acceptedByLang[lang]++;
        sliceBStats.touchedVerses.add(r.vk);
        sqlB.push(`UPDATE word_mappings SET orig_word=${sv(resB.after.orig_word)} WHERE id=${sv(r.id)};`);
        diffBLines.push(JSON.stringify({
          slice: 'V19_SLICE_B_CANONICAL_LEMMA',
          verseKey: r.vk, ref: `${bk} ${r.ch}:${r.vs}`, lang, id: r.id,
          arPos: r.arPos, arWord: r.arWord, strongsId: r.strongsId,
          locator: r.locator, origSurface: r.origSurface, origMorph: r.origMorph,
          before: resB.before, after: resB.after,
          cleanWitnessCount: resB.cleanWitnessCount
        }));
      } else {
        sliceBStats.deferredByReason[resB.reason] = (sliceBStats.deferredByReason[resB.reason] || 0) + 1;
      }
    }
  }

  sqlA.push('COMMIT;');
  sqlB.push('COMMIT;');

  // Freeze both diffs BEFORE applying
  fs.writeFileSync(DIFF_A_PATH, diffALines.join('\n') + (diffALines.length ? '\n' : ''), 'utf8');
  fs.writeFileSync(DIFF_B_PATH, diffBLines.join('\n') + (diffBLines.length ? '\n' : ''), 'utf8');
  const diffASha = sha256File(DIFF_A_PATH);
  const diffBSha = sha256File(DIFF_B_PATH);

  const applySql = (dbTarget, stmts) => {
    fs.copyFileSync(BASE_DB, dbTarget);
    if (stmts.length > 2) {
      const sf = path.join(ROOT, 'scratch/tmp_v19_apply.sql');
      fs.writeFileSync(sf, stmts.join('\n') + '\n', 'utf8');
      try {
        execFileSync(sqlitePath, [dbTarget], { input: `.read ${sf.replace(/\\/g, '/')}\n`, maxBuffer: 64 * 1024 * 1024 });
      } finally {
        try { fs.unlinkSync(sf); } catch (_) {}
      }
    }
    const postFp = computeProtectedRegistryFingerprint(dbTarget, protectedSet);
    const protCheck = verifyProtectedFingerprintsEqual(preProtFp, postFp);
    return { sha256: sha256File(dbTarget), protCheck };
  };

  const resDbA = applySql(OUT_A_DB, sqlA);
  const resDbB = applySql(OUT_B_DB, sqlB);
  const resDbComb = applySql(OUT_COMB_DB, [...sqlA, ...sqlB]);

  const summary = {
    engine: 'Engine v1.19.2 (Verified-Link Derived Morph Slice A Hardened + Approved Slice B 19 Rows)',
    generatedAt: new Date().toISOString(),
    baseDbVersion: 'v399',
    baseDbSha256: baseSha,
    sliceA: {
      name: 'Derived Morphology Only (morphOnly)',
      candidates: sliceAStats.candidates,
      accepted: sliceAStats.accepted,
      deferred: sliceAStats.candidates - sliceAStats.accepted,
      touchedVerses: sliceAStats.touchedVerses.size,
      acceptedByLang: sliceAStats.acceptedByLang,
      deferredByReason: sliceAStats.deferredByReason,
      frozenDiffPath: 'scripts/engine_v1_19_sliceA_morph_frozen_diff.jsonl',
      frozenDiffSha256: diffASha,
      isolatedDbSha256: resDbA.sha256
    },
    sliceB: {
      name: 'Canonical Lexical Lemma orig_word Only (surfOnly)',
      candidates: sliceBStats.candidates,
      accepted: sliceBStats.accepted,
      deferred: sliceBStats.candidates - sliceBStats.accepted,
      touchedVerses: sliceBStats.touchedVerses.size,
      acceptedByLang: sliceBStats.acceptedByLang,
      deferredByReason: sliceBStats.deferredByReason,
      frozenDiffPath: 'scripts/engine_v1_19_sliceB_lemma_frozen_diff.jsonl',
      frozenDiffSha256: diffBSha,
      isolatedDbSha256: resDbB.sha256
    },
    combined: {
      totalAccepted: sliceAStats.accepted + sliceBStats.accepted,
      isolatedDbSha256: resDbComb.sha256
    },
    protectedRegistry92VersesIdentical: true,
    protectedWordMappingsSha256: resDbComb.protCheck.wordMappingsSha256,
    protectedWordMappingStrongsSha256: resDbComb.protCheck.wordMappingStrongsSha256,
    elapsedMs: Date.now() - t0
  };

  fs.writeFileSync(SUMMARY_PATH, JSON.stringify(summary, null, 2) + '\n', 'utf8');
  console.log('\n=== ENGINE v1.19 ISOLATED TRIAL SUMMARY (SLICE A + SLICE B) ===');
  console.log(JSON.stringify(summary, null, 2));
}

if (require.main === module) {
  runIsolatedV19();
}

module.exports = {
  deriveStrictSliceAMorph,
  parseArabicPrepSuffixPersonNumber,
  checkVerseCleanAnchorCrossing,
  checkGreekG5100G5101Guard,
  evaluateRowSliceAMorph,
  evaluateRowSliceBLemma
};
