/**
 * scripts/engine_v1_10_verified_link_normalizer.cjs
 *
 * Engine v1.10 (Option B): Verified-Link Deterministic Normalization.
 *
 * STRICT INVARIANTS:
 *   1. Link identity is 100% LOCKED: strongs_id and orig_word_position NEVER change.
 *   2. Edition is 100% LOCKED: OSHB stays OSHB, SBLGNT stays SBLGNT, TR stays TR.
 *      Locator normalization is allowed ONLY to canonicalize BHS versification or format
 *      while pointing to the exact same edition, book, chapter, verse, and word.
 *   3. Protected 92 adjudicated verses, grammar_notes, compound_phrase, syntactic_ar,
 *      range locators, split-prefix H900x rows/tokens, duplicate primary collisions,
 *      and multi-primary WMS rows are NEVER modified (deferred cleanly).
 *   4. All secondary components in word_mapping_strongs are preserved atomically.
 *   5. Freezes the full candidate manifest BEFORE applying any isolated DB update.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const {
  loadAllSources,
  isBiblicalAramaicVerse,
  OT_BOOK_MAP,
  TR_BOOK_OSIS_MAP,
  getBhsChapterVerse,
  verifyHebrewStrongsAgainstLemma,
  greekStrongsMatchesLemma,
  deriveCanonicalMorphFields
} = require('./full_66_books_audit_helpers.cjs');
const {
  loadStrongsLexicon,
  buildAtomicWmsSql,
  checkArabicSourceContextualCompatibility,
  canonArabicWord,
  AR_PURE_PREPS,
  AR_SUBJ_PRONOUN_AGREEMENT
} = require('./whole_verse_general_repair_engine.cjs');
const {
  loadProtectedAdjudicatedVerses,
  computeProtectedRegistryFingerprint
} = require('./protected_adjudicated_registry.cjs');

const canonSemiticConsonants = s => String(s || '')
  .replace(/[\u0591-\u05C7\u05BE\u05C0\u05C3\u05C6\/\-]/g, '')
  .trim();

const canonGreekLocal = s => String(s || '')
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .replace(/[.,;·⸂⸃\[\]()—\-:'"«»]/g, '')
  .toLowerCase()
  .replace(/ς/g, 'σ')
  .trim();

const FUNCTION_WORD_POS = new Set([
  'article', 'conjunction', 'preposition', 'pronoun',
  'relative_pronoun', 'demonstrative', 'particle'
]);

// Engine v1.10.2: General Arabic preposition + pronominal suffix forms (never map to a bare conjunction)
const AR_PREP_PRONOUNS = new Set([
  'لي', 'لك', 'له', 'لها', 'لنا', 'لكم', 'لهم', 'لهن', 'لكما', 'لهما',
  'بي', 'بك', 'به', 'بها', 'بنا', 'بكم', 'بهم', 'بهن', 'بكما', 'بهما',
  'فيك', 'فيه', 'فيها', 'فينا', 'فيكم', 'فيهم', 'فيهن', 'فيكما', 'فيهما',
  'عليك', 'عليه', 'عليها', 'علينا', 'عليكم', 'عليهم', 'عليهن', 'عليكما', 'عليهما',
  'مني', 'منك', 'منه', 'منها', 'منا', 'منكم', 'منهم', 'منهن', 'منكما', 'منهما',
  'اليك', 'اليه', 'اليها', 'الينا', 'اليكم', 'اليهم', 'اليهن', 'اليكما', 'اليهما',
  'عني', 'عنك', 'عنه', 'عنها', 'عنا', 'عنكم', 'عنهم', 'عنهن', 'عنكما', 'عنهما',
  'معي', 'معك', 'معه', 'معها', 'معنا', 'معكم', 'معهم', 'معهن', 'معكما', 'معهما',
  'لدي', 'لديك', 'لديه', 'لديها', 'لدينا', 'لديكم', 'لديهم', 'لديهن'
]);

const AR_COMPOUND_PREP_STEMS = [
  'لاجل', 'اجل', 'عند', 'بين', 'تحت', 'فوق', 'امام', 'وراء',
  'حول', 'بعد', 'قبل', 'دون', 'نحو', 'قدام', 'خلف', 'مثل', 'ضد', 'لدن'
];
const AR_COMPOUND_PREP_PRON_RE = new RegExp(
  `^[وف]?(?:${AR_COMPOUND_PREP_STEMS.join('|')})(?:ي|ني|ك|كما|كم|كن|ه|ها|هما|هم|هن|نا)$`
);

function isArabicPrepPronoun(arClean, rawArWord = '') {
  if (!arClean) return false;
  if (AR_PREP_PRONOUNS.has(arClean)) return true;
  const bare = /^[وف]/.test(arClean) ? arClean.slice(1) : arClean;
  if (AR_PREP_PRONOUNS.has(bare)) return true;
  if (AR_COMPOUND_PREP_PRON_RE.test(arClean)) return true;
  // Engine v1.10.7: Distinguish bare prepositions 'إِلَى'/'عَلَى'/'فِي' from 1sg pronominal forms
  // 'إِلَيَّ'/'عَلَيَّ'/'فِيَّ' using the ORIGINAL unstripped Arabic word (shadda U+0651 on final ي).
  if ((bare === 'الي' || bare === 'علي' || bare === 'في') && rawArWord) {
    const rawClean = String(rawArWord).replace(/[.,;:!?«»""''()\[\]—\-،؛؟]/g, '').trim();
    if (/ي[\u064B-\u0650\u0652]*\u0651/.test(rawClean) || /\u0651[\u064B-\u0650\u0652]*ي$/.test(rawClean)) {
      return true;
    }
  }
  return false;
}

function oshbLemmaMatchesStrongsIncludingPlus(strongsId, rawLemma) {
  if (!rawLemma) return false;
  const cleaned = String(rawLemma).replace(/\+/g, '');
  return verifyHebrewStrongsAgainstLemma(strongsId, cleaned);
}

function oshbLemmaHasPlusForStrongs(strongsId, rawLemma) {
  if (!rawLemma || !String(rawLemma).includes('+')) return false;
  const segs = String(rawLemma).split('/');
  for (const seg of segs) {
    if (seg.includes('+')) {
      const stripped = seg.replace(/\+/g, '').trim();
      if (stripped && verifyHebrewStrongsAgainstLemma(strongsId, stripped)) return true;
    }
  }
  return false;
}

// Engine v1.10.3: Standalone Arabic pure conjunctions that NEVER map to a standalone verb without compound documentation
const AR_PURE_CONJ_NO_VERB = new Set([
  'ثم', 'او', 'بل', 'لكن', 'ولكن', 'اما', 'واما', 'ايضا', 'وايضا'
]);

// Engine v1.10.4: Arabic complementizers (never map to a bare adverb such as עוֹד)
const AR_COMPLEMENTIZERS_LOCAL = new Set([
  'ان', 'انك', 'انكم', 'انه', 'انها', 'انهم', 'اننا', 'اني', 'انني',
  'بان', 'لان', 'لانه', 'لانها', 'لانهم', 'لئلا', 'فان', 'فانه', 'وان', 'وانه'
]);

// Engine v1.10.4: Explicit Arabic plural construct/noun forms (never map to a singular source noun)
const AR_EXPLICIT_PLURAL_NOUNS = new Set([
  'بني', 'وبني', 'فبني', 'لبني', 'كبني', 'ابناء', 'وابناء', 'فابناء', 'لابناء',
  'بنو', 'وبنو', 'فبنو', 'بنات', 'وبنات', 'فبنات', 'اخوة', 'واخوة', 'اخوته', 'واخوته'
]);

const sqlVal = v => (v === null || v === undefined || v === '') ? 'NULL' : `'${String(v).replace(/'/g, "''")}'`;

/**
 * Evaluate a single verse's verified-link normalization candidates.
 * Only evaluates rows flagged as verified-link alerted (lexical=1, overall=0) OR when
 * opts.evaluateAllRows is true (for unit gate tests).
 */
function evaluateVerseVerifiedLinkNormalization(verseMeta, dbRows, sources, strongsLexicon, opts = {}) {
  const { book, ch, vs, lang, name } = verseMeta;
  const protectedVerseKeys = opts.protectedVerseKeys || new Set();
  const statusMap = opts.statusMap || null;
  const vk = `${book}:${ch}:${vs}`;
  const isGreek = lang === 'greek';

  const decisions = [];

  if (protectedVerseKeys.has(vk)) {
    for (const r of dbRows) {
      if (statusMap && !isEligibleByStatus(statusMap.get(r.id))) continue;
      decisions.push({ id: r.id, arPos: r.arPos, decision: 'DEFERRED_PROTECTED_VERSE', inclusionReason: getInclusionReason(statusMap && statusMap.get(r.id)) });
    }
    return { verse: name, book, ch, vs, lang, decisions };
  }

  // Pre-scan verse for split-prefix H900x tokens, duplicate primary positions,
  // adjacent Arabic words sharing the same strongs_id (v1.10.3), and per-Strongs claim counts (v1.10.4)
  const splitPrefixTokens = new Set();
  const primaryPosCount = new Map();
  const dbStrongsClaimCount = new Map();
  const adjacentSharedStrongsArPos = new Set();
  const sortedByArPos = [...dbRows].sort((a, b) => a.arPos - b.arPos);
  for (let i = 0; i < sortedByArPos.length - 1; i++) {
    const a = sortedByArPos[i];
    const b = sortedByArPos[i + 1];
    if (a.strongsId && b.strongsId && a.strongsId === b.strongsId && (b.arPos - a.arPos) === 1) {
      adjacentSharedStrongsArPos.add(a.arPos);
      adjacentSharedStrongsArPos.add(b.arPos);
    }
  }
  for (const r of dbRows) {
    if (r.strongsId && r.relationType !== 'compound_phrase' && r.relationType !== 'syntactic_ar' && r.verifiedSource !== 'syntactic_ar') {
      dbStrongsClaimCount.set(r.strongsId, (dbStrongsClaimCount.get(r.strongsId) || 0) + 1);
    }
    if (r.strongsId && /^H900\d$/.test(r.strongsId) && r.origPos !== null) {
      splitPrefixTokens.add(r.origPos);
    }
    if (r.origPos !== null && r.relationType !== 'compound_phrase' && r.relationType !== 'syntactic_ar' && r.verifiedSource !== 'syntactic_ar') {
      const ed = getLocatorEdition(r.verifiedLocator, isGreek, r.morphSource);
      const key = `${ed}:${r.origPos}`;
      primaryPosCount.set(key, (primaryPosCount.get(key) || 0) + 1);
    }
  }

  // Load source tokens for this verse
  let oshbTokens = null, sblTokens = null, trTokens = null;
  let bhsCh = ch, bhsVs = vs;
  if (isGreek) {
    sblTokens = sources.sblByBook[book] ? sources.sblByBook[book].get(`${ch}:${vs}`) : null;
    const trOsis = TR_BOOK_OSIS_MAP[book];
    trTokens = (trOsis && sources.trByOsis) ? sources.trByOsis.get(`${trOsis}:${ch}:${vs}`) : null;
  } else {
    [bhsCh, bhsVs] = getBhsChapterVerse(book, ch, vs);
    const osis = `${OT_BOOK_MAP[book]}.${bhsCh}.${bhsVs}`;
    oshbTokens = sources.oshbByBook[book] ? sources.oshbByBook[book].get(osis) : null;
  }

  for (const r of dbRows) {
    const st = statusMap ? statusMap.get(r.id) : null;
    if (statusMap && !isEligibleByStatus(st)) continue;
    const inclusionReason = getInclusionReason(st);

    const defer = (reason) => {
      decisions.push({
        id: r.id, arPos: r.arPos, arWord: r.arWord,
        inclusionReason, decision: reason,
        before: snapshotRow(r), after: null, sourceWitness: null
      });
    };

    // Structural preservation guards
    if (r.grammarNotes) { defer('DEFERRED_EXPLICIT_GRAMMAR_NOTES'); continue; }
    if (r.relationType === 'compound_phrase' || r.relationType === 'syntactic_ar' || r.verifiedSource === 'syntactic_ar' || r.morphPos === 'syntactic_ar') {
      defer('DEFERRED_SPECIAL_RELATION'); continue;
    }
    if (r.verifiedLocator && r.verifiedLocator.includes('-')) {
      defer('DEFERRED_RANGE_OR_ARROW_LOCATOR'); continue;
    }
    if (!r.strongsId || r.origPos === null || r.origPos === undefined) {
      defer('DEFERRED_MISSING_STRONGS_OR_POS'); continue;
    }
    if (!isGreek && (/^H900\d$/.test(r.strongsId) || splitPrefixTokens.has(r.origPos))) {
      defer('DEFERRED_SPLIT_PREFIX_ISOLATION'); continue;
    }
    const existingPrims = (r.existingWms || []).filter(w => w.role === 'primary');
    if (existingPrims.length > 1) {
      defer('DEFERRED_MULTIPLE_EXISTING_PRIMARIES'); continue;
    }

    // Strict full locator identity & edition lock (v1.10.1):
    // Parse EDITION:B<book>.C<ch>.V<vs>.w<word> and verify EVERY component before accepting.
    const loc = String(r.verifiedLocator || '').trim();
    const locMatch = loc.match(/^(OSHB|SBLGNT|TR):B(\d+)\.C(\d+)\.V(\d+)\.w(\d+)$/);
    if (!locMatch) {
      defer('DEFERRED_NON_CANONICAL_OR_NULL_LOCATOR'); continue;
    }
    const ed = locMatch[1];
    const locBook = parseInt(locMatch[2], 10);
    const locCh = parseInt(locMatch[3], 10);
    const locVs = parseInt(locMatch[4], 10);
    const locWord = parseInt(locMatch[5], 10);
    if ((isGreek && ed === 'OSHB') || (!isGreek && ed !== 'OSHB')) {
      defer('DEFERRED_EDITION_LANGUAGE_MISMATCH'); continue;
    }
    if (locBook !== book || locWord !== r.origPos) {
      defer('DEFERRED_LOCATOR_IDENTITY_MISMATCH'); continue;
    }
    if (isGreek) {
      if (locCh !== ch || locVs !== vs) {
        defer('DEFERRED_LOCATOR_IDENTITY_MISMATCH'); continue;
      }
    } else {
      const matchesStd = (locCh === ch && locVs === vs);
      const matchesBhs = (locCh === bhsCh && locVs === bhsVs);
      if (!matchesStd && !matchesBhs) {
        defer('DEFERRED_LOCATOR_IDENTITY_MISMATCH'); continue;
      }
    }

    // Do not touch duplicate primary locator collisions
    if ((primaryPosCount.get(`${ed}:${r.origPos}`) || 0) > 1) {
      defer('DEFERRED_DUPLICATE_PRIMARY_COLLISION'); continue;
    }

    // Resolve exact source token at locked w${r.origPos}
    let srcTok = null;
    let targetLocator = null;
    let targetMorphSource = null;
    let targetVerifiedSource = null;
    let targetOrigWord = null;
    let targetOrigSurface = null;
    let targetOrigMorph = null;
    let isTr = false;

    if (ed === 'OSHB') {
      if (!oshbTokens) { defer('DEFERRED_NO_OSHB_TOKENS'); continue; }
      srcTok = oshbTokens.find(t => t.index === r.origPos);
      if (!srcTok || !srcTok.morph) { defer('DEFERRED_OSHB_TOKEN_NOT_FOUND'); continue; }
      // Double-check lexical match at locked w${r.origPos}
      const lexOk = verifyHebrewStrongsAgainstLemma(r.strongsId, srcTok.lemma);
      if (!lexOk) { defer('DEFERRED_OSHB_LEXICAL_VERIFY_FAILED'); continue; }
      // Rule 3 guard: If OSHB lemma is a compound prefix+root (e.g. m/1129, m/639), ensure r.strongsId
      // matches the content ROOT segment (not solely a prefix like m/=H4480) so we never derive verb/noun morph for a preposition!
      if (srcTok.lemma && String(srcTok.lemma).includes('/')) {
        const rootSegs = String(srcTok.lemma).split('/').filter(seg => /\d/.test(seg));
        const rootOnlyLemma = rootSegs.join('/');
        if (rootOnlyLemma && !verifyHebrewStrongsAgainstLemma(r.strongsId, rootOnlyLemma)) {
          defer('DEFERRED_PREFIX_ONLY_STRONGS_ON_COMPOUND_OSHB_TOKEN'); continue;
        }
      }
      const lexLemma = strongsLexicon && strongsLexicon.get(r.strongsId);
      if (!lexLemma) { defer('DEFERRED_MISSING_LEXICON_ENTRY'); continue; }
      const storedCons = canonSemiticConsonants(r.origWord);
      const lexCons = canonSemiticConsonants(lexLemma);
      if (storedCons.length >= 2 && lexCons.length >= 2 && storedCons !== lexCons) {
        defer('DEFERRED_STORED_LEMMA_CONFLICTS_WITH_LEXICON'); continue;
      }
      const rawSurf = srcTok.text || srcTok.surface || '';
      if (!rawSurf) { defer('DEFERRED_EMPTY_OSHB_SURFACE'); continue; }
      targetLocator = `OSHB:B${book}.C${bhsCh}.V${bhsVs}.w${r.origPos}`;
      targetMorphSource = 'oshb_wlc';
      targetVerifiedSource = 'oshb_wlc';
      targetOrigWord = lexLemma;
      targetOrigSurface = (r.origSurface && r.origSurface.endsWith('־') && canonSemiticConsonants(r.origSurface) === canonSemiticConsonants(rawSurf))
        ? r.origSurface
        : rawSurf;
      targetOrigMorph = srcTok.morph;
    } else if (ed === 'SBLGNT') {
      if (!sblTokens) { defer('DEFERRED_NO_SBLGNT_TOKENS'); continue; }
      srcTok = sblTokens.find(t => t.index === r.origPos);
      if (!srcTok || !srcTok.morph) { defer('DEFERRED_SBLGNT_TOKEN_NOT_FOUND'); continue; }
      if (!greekStrongsMatchesLemma(r.strongsId, srcTok.lemma)) {
        defer('DEFERRED_SBLGNT_LEXICAL_VERIFY_FAILED'); continue;
      }
      targetLocator = `SBLGNT:B${book}.C${ch}.V${vs}.w${r.origPos}`;
      targetMorphSource = 'morphgnt_sblgnt';
      targetVerifiedSource = 'morphgnt_sblgnt';
      targetOrigWord = srcTok.lemma;
      targetOrigSurface = srcTok.surfaceClean || srcTok.surface || '';
      targetOrigMorph = srcTok.morph;
    } else if (ed === 'TR') {
      isTr = true;
      if (!trTokens) { defer('DEFERRED_NO_TR_TOKENS'); continue; }
      srcTok = trTokens[r.origPos - 1];
      if (!srcTok || !srcTok.grammar) { defer('DEFERRED_TR_TOKEN_NOT_FOUND'); continue; }
      if (srcTok.strongsId && srcTok.strongsId !== r.strongsId) {
        defer('DEFERRED_TR_STRONGS_MISMATCH'); continue;
      }
      const lexLemma = strongsLexicon && strongsLexicon.get(r.strongsId);
      if (!lexLemma || !greekStrongsMatchesLemma(r.strongsId, lexLemma)) {
        defer('DEFERRED_TR_LEXICON_VERIFY_FAILED'); continue;
      }
      targetLocator = `TR:B${book}.C${ch}.V${vs}.w${r.origPos}`;
      targetMorphSource = 'morphgnt_tr';
      targetVerifiedSource = 'scrivener_tr';
      targetOrigWord = srcTok.lemma || lexLemma;
      targetOrigSurface = String(srcTok.surface || '').replace(/[.,;·⸂⸃\[\]()]/g, '').trim() || srcTok.surface;
      targetOrigMorph = srcTok.grammar;
    }

    // Derive canonical morphology fields from exact source token
    const d = deriveCanonicalMorphFields(lang, targetOrigMorph, isTr, {
      morphPos: r.morphPos,
      morphNumber: r.morphNumber
    });
    let finalMorphPos = (isGreek && !isTr && targetOrigMorph.startsWith('N-')) ? 'noun' : d.morphPos;
    if (isGreek && !isTr && targetOrigMorph.startsWith('RI') && (r.morphPos === 'pronoun' || r.strongsId === 'G5100')) {
      finalMorphPos = 'pronoun';
    }
    if (!finalMorphPos) { defer('DEFERRED_UNABLE_TO_DERIVE_MORPH_POS'); continue; }

    // Engine v1.10.1 Guard 1: Arabic-to-Source contextual compatibility (blocks legacy wrong links
    // such as Arabic copula 'كَانَ' -> Greek conjunction δέ, Arabic subject pronoun 'هُوَ' -> bare article τοῖς,
    // or pure Arabic preposition 'فِي' -> noun head בְּמִדְבַּר from being normalized into 4-axis PASS).
    const arCtxReject = checkArabicSourceContextualCompatibility(
      r.arWord, finalMorphPos, 'V1_10_NORMALIZE', r.morphPos, isGreek, r.strongsId, d
    );
    if (arCtxReject) {
      defer(`DEFERRED_ARABIC_CONTEXT_MISMATCH:${arCtxReject}`); continue;
    }
    const arClean = canonArabicWord(r.arWord);
    if (AR_SUBJ_PRONOUN_AGREEMENT[arClean] && finalMorphPos === 'article') {
      defer('DEFERRED_ARABIC_PRONOUN_ON_BARE_ARTICLE'); continue;
    }
    if (AR_PURE_PREPS.has(arClean) && finalMorphPos === 'noun') {
      defer('DEFERRED_ARABIC_PREP_ON_NOUN_HEAD'); continue;
    }
    // Engine v1.10.2 Guard 1B: Arabic preposition+pronoun (e.g. 'لِي' in Ps 31:4 #6) NEVER maps to a bare conjunction (כִּי / δέ).
    if (isArabicPrepPronoun(arClean, r.arWord) && finalMorphPos === 'conjunction') {
      defer('DEFERRED_ARABIC_PREP_PRONOUN_ON_CONJUNCTION'); continue;
    }
    // Engine v1.10.3 Guard 1C: Standalone Arabic pure conjunction (e.g. 'ثُمَّ' in Ezek 46:12 #25) NEVER maps to a standalone verb (וְיָצָא) without compound documentation.
    if (AR_PURE_CONJ_NO_VERB.has(arClean) && finalMorphPos === 'verb') {
      defer('DEFERRED_ARABIC_PURE_CONJ_ON_VERB'); continue;
    }
    // Engine v1.10.4 Guard 1D: Arabic complementizer (e.g. 'أَنْ' in Eccl 4:13 #12) NEVER maps to a bare adverb (עוֹד HD).
    if (AR_COMPLEMENTIZERS_LOCAL.has(arClean) && finalMorphPos === 'adverb') {
      defer('DEFERRED_ARABIC_COMPLEMENTIZER_ON_ADVERB'); continue;
    }
    // Engine v1.10.4 Guard 1E: Explicit Arabic plural construct/noun (e.g. 'بَنِي' in Ezra 10:18 #10) NEVER maps to a singular source noun (בֶּן HNcmsc).
    if (AR_EXPLICIT_PLURAL_NOUNS.has(arClean) && d.morphNumber === 'singular') {
      defer('DEFERRED_ARABIC_PLURAL_ON_SINGULAR_SOURCE'); continue;
    }
    // Engine v1.10.4 Guard 1F: Compound Arabic conjunction+verb/pronoun (e.g. 'وَقَالَ', 'فَقَالَ', 'وَأَنَا') on a bare Greek conjunction (καί/δέ) without secondary lexical head component.
    if (isGreek && finalMorphPos === 'conjunction' && /^(و|ف)(قال|قالت|قالوا|انا|انت|هو|هي|نحن|هم)$/.test(arClean) && (r.existingWms || []).filter(w => w.role !== 'primary').length === 0) {
      defer('DEFERRED_COMPOUND_CONJ_MISSING_LEXICAL_HEAD'); continue;
    }
    // Engine v1.10.6 Guard 1G: Unverified Greek conjunctions, conditionals, and particles (CONJ/COND/PRT/C-)
    // without prior contextual verification (e.g. 1Cor 3:2 #12 'أَيْضًا' -> καί @ w4, Matt 20:27 #3 'أَنْ' -> ἐὰν COND) MUST be deferred.
    if (isGreek && !r.verifiedSource && (finalMorphPos === 'conjunction' || finalMorphPos === 'particle' || /^(COND|CONJ|PRT|C-)/.test(targetOrigMorph))) {
      defer('DEFERRED_GREEK_CONJ_OR_COND_UNVERIFIED_CONTEXT'); continue;
    }
    // Engine v1.10.6/v1.10.7 Guard 1H: Arabic preposition+pronoun (e.g. Luke 19:45 #10 'فِيهِ', Col 2:1 #8 'لأَجْلِكُمْ',
    // 1Thess 5:10 #3 'لأَجْلِنَا', Rev 21:9 #3 'إِلَيَّ') on a bare Greek preposition without secondary pronominal component.
    // Preserves bare prepositions such as Luke 2:42 #8 'إِلَى' (no shadda on ي).
    if (isGreek && finalMorphPos === 'preposition' && isArabicPrepPronoun(arClean, r.arWord) && (r.existingWms || []).filter(w => w.role !== 'primary').length === 0) {
      defer('DEFERRED_GREEK_PREP_PRONOUN_MISSING_PRONOUN_COMPONENT'); continue;
    }

    // Engine v1.10.1/v1.10.2 Guard 2: Repeated-occurrence, OSHB '+' compound-split, and alignment-witness guards.
    let sameLemmaCount = 1;
    let sameSurfaceCount = 1;
    let storedSurfaceMatched = false;
    if (ed === 'OSHB') {
      // Engine v1.10.2 Guard 2B: OSHB multi-token '+' compound lemmas (e.g. Judg 21:2 w3='1008+' בֵּית + w4='1008' אֵל)
      // must NOT be single-token normalized; defer for proper compound-unit documentation.
      const hasPlusCompound = oshbTokens.some(t => t.lemma && oshbLemmaHasPlusForStrongs(r.strongsId, t.lemma));
      if (hasPlusCompound) {
        defer('DEFERRED_COMPOUND_PLUS_OSHB_LEMMA_SPLIT'); continue;
      }
      const targetCons = canonSemiticConsonants(targetOrigSurface);
      sameLemmaCount = oshbTokens.filter(t => t.lemma && oshbLemmaMatchesStrongsIncludingPlus(r.strongsId, t.lemma)).length;
      sameSurfaceCount = oshbTokens.filter(t => canonSemiticConsonants(t.text || t.surface) === targetCons).length;
      storedSurfaceMatched = Boolean(r.origSurface && canonSemiticConsonants(r.origSurface) === targetCons);
    } else if (ed === 'SBLGNT') {
      const targetGrk = canonGreekLocal(targetOrigSurface);
      sameLemmaCount = sblTokens.filter(t => t.lemma && greekStrongsMatchesLemma(r.strongsId, t.lemma)).length;
      sameSurfaceCount = sblTokens.filter(t => canonGreekLocal(t.surfaceClean || t.surface) === targetGrk).length;
      storedSurfaceMatched = Boolean(r.origSurface && canonGreekLocal(r.origSurface) === targetGrk);
    } else if (ed === 'TR') {
      const targetGrk = canonGreekLocal(targetOrigSurface);
      sameLemmaCount = trTokens.filter(t =>
        (t.strongsId && t.strongsId === r.strongsId) ||
        (t.lemma && greekStrongsMatchesLemma(r.strongsId, t.lemma))
      ).length;
      sameSurfaceCount = trTokens.filter(t => canonGreekLocal(t.surface) === targetGrk).length;
      storedSurfaceMatched = Boolean(r.origSurface && canonGreekLocal(r.origSurface) === targetGrk);
    }
    // Engine v1.10.3 Guard 3A: Adjacent Arabic words sharing the exact same strongs_id without documented compound_phrase
    // (e.g. Gen 39:20 #6-#7 'بَيْتِ السِّجْنِ' both H1004; Prov 25:27 #8-#10 'النَّاسِ مَجْدَ أَنْفُسِهِمْ' all H3519;
    // Ezek 46:12 #25-#26 'ثُمَّ يَخْرُجُ' both H3318) MUST be deferred rather than promoting a legacy smeared link to 4-axis PASS.
    if (adjacentSharedStrongsArPos.has(r.arPos)) {
      defer('DEFERRED_ADJACENT_SHARED_STRONGS_UNVERIFIED_UNIT'); continue;
    }
    // Engine v1.10.4 Guard 3B: More Arabic rows in this verse claim this strongs_id than there are tokens of it in the source verse
    // (e.g. Eccl 4:13: 2 rows claim H5750 vs 1 in OSHB; Ezra 10:18: 4 rows claim H1121 vs 3 in OSHB).
    if ((dbStrongsClaimCount.get(r.strongsId) || 0) > sameLemmaCount) {
      defer('DEFERRED_STRONGS_OVERCLAIMED_IN_VERSE'); continue;
    }
    if (sameLemmaCount > 1) {
      if (FUNCTION_WORD_POS.has(finalMorphPos)) {
        defer('DEFERRED_REPEATED_FUNCTION_WORD_UNVERIFIED_CONTEXT'); continue;
      }
      // Engine v1.10.4/v1.10.5 Guard 3C: On a repeated lemma in the verse, an uninflected citation-form copy
      // (origSurface === origWord under Unicode NFC normalization, e.g. Greek oxia εἰμί vs tonos εἰμί in Phil 4:11 #11,
      // or Hebrew בֵּן == בֵּן with origMorph=null and verifiedSource=null) is NOT an inflected surface witness.
      if (!r.origMorph && !r.verifiedSource && r.origSurface && r.origWord &&
          String(r.origSurface).trim().normalize('NFC') === String(r.origWord).trim().normalize('NFC')) {
        defer('DEFERRED_CITATION_FORM_COPY_ON_REPEATED_LEMMA'); continue;
      }
      if (sameSurfaceCount > 1 || !storedSurfaceMatched) {
        defer('DEFERRED_REPEATED_LEMMA_UNVERIFIED_CONTEXT'); continue;
      }
      // Engine v1.10.6 Guard 3D: Repeated verbs in the verse (e.g. Luke 8:30 #6 'فَقَالَ' -> λέγων @ w6 vs εἶπεν @ w13)
      // require independent same-edition verified contextual anchors strictly bracketing r.origPos (prev.origPos < r.origPos < next.origPos).
      if (finalMorphPos === 'verb') {
        const hasPrevAnchor = dbRows.some(a =>
          a.arPos < r.arPos && a.origPos !== null && a.origPos < r.origPos &&
          a.verifiedSource && a.strongsId !== r.strongsId &&
          getLocatorEdition(a.verifiedLocator, isGreek, a.morphSource) === ed
        );
        const hasNextAnchor = dbRows.some(a =>
          a.arPos > r.arPos && a.origPos !== null && a.origPos > r.origPos &&
          a.verifiedSource && a.strongsId !== r.strongsId &&
          getLocatorEdition(a.verifiedLocator, isGreek, a.morphSource) === ed
        );
        if (!hasPrevAnchor || !hasNextAnchor) {
          defer('DEFERRED_REPEATED_VERB_NO_CONTEXTUAL_ANCHOR'); continue;
        }
      }
    }
    // Engine v1.10.2 Guard 2C: Require at least ONE independent alignment witness before normalizing
    // a legacy link into 4-axis PASS (stored origMorph, OR verifiedSource, OR stored inflected surface
    // matching the verse token). Blocks shifted unverified citation-form copies such as Luke 23:6 #4
    // ('ذِكْرَ' -> TR: Γαλιλαίαν with origMorph=null, verifiedSource=null, origSurface=Γαλιλαία),
    // while preserving legitimate TR readings that carry a real surface/alignment witness (e.g. Col 1:27 #6, Matt 1:1 #6, Heb 10:8 #6).
    if (!r.origMorph && !r.verifiedSource && !storedSurfaceMatched) {
      defer('DEFERRED_UNVERIFIED_LINK_NO_ALIGNMENT_WITNESS'); continue;
    }

    // Preserve pronominal suffix person/gender/number on OSHB /Sp* prepositions if already present
    const hasSpSuffix = !isGreek && /\/Sp\d/.test(targetOrigMorph);
    const finalPerson = (hasSpSuffix && !d.morphPerson && r.morphPerson) ? r.morphPerson : d.morphPerson;
    const finalGender = (hasSpSuffix && !d.morphGender && r.morphGender) ? r.morphGender : d.morphGender;
    const finalNumber = (hasSpSuffix && !d.morphNumber && r.morphNumber) ? r.morphNumber : d.morphNumber;

    // For multi-component rows with existing secondary components, preserve them atomically!
    const proposed = {
      strongsId: r.strongsId,           // LOCKED!
      origWord: targetOrigWord,
      origSurface: targetOrigSurface,
      origPos: r.origPos,               // LOCKED!
      origMorph: targetOrigMorph,
      morphPos: finalMorphPos,
      morphStem: d.morphStem || null,
      morphTense: d.morphTense || null,
      morphVoice: d.morphVoice || null,
      morphMood: d.morphMood || null,
      morphPerson: finalPerson || null,
      morphNumber: finalNumber || null,
      morphGender: finalGender || null,
      morphCase: d.morphCase || null,
      verifiedLocator: targetLocator,
      verifiedSource: targetVerifiedSource,
      morphSource: targetMorphSource,
      origWordLang: lang
    };

    // Assert link-identity lock!
    if (proposed.strongsId !== r.strongsId || proposed.origPos !== r.origPos) {
      throw new Error(`FATAL INVARIANT VIOLATION: Link identity mutated on ${vk}#${r.arPos}`);
    }

    // Check if anything actually changed (word_mappings fields OR primary WMS completeness)
    const beforeSnap = snapshotRow(r);
    const changedFields = diffSnapshots(beforeSnap, proposed);
    if (changedFields.length === 0 && r.hasCleanPrimaryWms) {
      defer('DEFERRED_NO_OP_ALREADY_CANONICAL'); continue;
    }

    decisions.push({
      id: r.id,
      arPos: r.arPos,
      arWord: r.arWord,
      inclusionReason,
      decision: 'ACCEPTED_V1_10_VERIFIED_LINK_NORMALIZATION',
      changedFields,
      before: beforeSnap,
      after: proposed,
      existingWms: r.existingWms || [],
      sourceWitness: {
        edition: ed,
        locator: targetLocator,
        tokenSurface: targetOrigSurface,
        tokenLemma: isGreek ? (srcTok.lemma || targetOrigWord) : srcTok.lemma,
        tokenMorph: targetOrigMorph
      }
    });
  }

  return { verse: name, book, ch, vs, lang, decisions };
}

function isEligibleByStatus(st) {
  if (!st || st.overall || !st.lexical) return false;
  const isMorphSurfOnly = st.sourceLocator && (!st.morphology || !st.lemmaSurface);
  const isLocOnly = !st.sourceLocator && st.morphology && st.lemmaSurface;
  return isMorphSurfOnly || isLocOnly;
}

function getInclusionReason(st) {
  if (!st) return 'UNIT_TEST';
  if (!st.sourceLocator && st.morphology && st.lemmaSurface) return 'LOCATOR_FORMAT_OR_VERSIFICATION_ONLY';
  if (!st.morphology && !st.lemmaSurface) return 'MORPH_AND_SURFACE_NORMALIZATION';
  if (!st.morphology) return 'MORPHOLOGY_ONLY_NORMALIZATION';
  return 'LEMMA_SURFACE_ONLY_NORMALIZATION';
}

function getLocatorEdition(loc, isGreek, morphSource) {
  if (!isGreek) return 'OSHB';
  if (loc && loc.startsWith('TR:')) return 'TR';
  if (loc && loc.startsWith('SBLGNT:')) return 'SBLGNT';
  return (morphSource === 'morphgnt_tr') ? 'TR' : 'SBLGNT';
}

function snapshotRow(r) {
  return {
    strongsId: r.strongsId || null,
    origWord: r.origWord || null,
    origSurface: r.origSurface || null,
    origPos: r.origPos === undefined ? null : r.origPos,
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
    origWordLang: r.origWordLang || null
  };
}

function diffSnapshots(b, a) {
  const keys = Object.keys(a);
  const changed = [];
  for (const k of keys) {
    if ((b[k] ?? null) !== (a[k] ?? null)) changed.push(k);
  }
  return changed;
}

function buildUpdateSqlForDecision(d) {
  const pr = d.after;
  const stmts = [
    `UPDATE word_mappings SET orig_word = ${sqlVal(pr.origWord)}, orig_surface = ${sqlVal(pr.origSurface)}, orig_morphology = ${sqlVal(pr.origMorph)}, morph_pos = ${sqlVal(pr.morphPos)}, morph_stem = ${sqlVal(pr.morphStem)}, morph_tense = ${sqlVal(pr.morphTense)}, morph_voice = ${sqlVal(pr.morphVoice)}, morph_mood = ${sqlVal(pr.morphMood)}, morph_person = ${sqlVal(pr.morphPerson)}, morph_number = ${sqlVal(pr.morphNumber)}, morph_gender = ${sqlVal(pr.morphGender)}, morph_case = ${sqlVal(pr.morphCase)}, verified_locator = ${sqlVal(pr.verifiedLocator)}, verified_source = ${sqlVal(pr.verifiedSource)}, morph_source = ${sqlVal(pr.morphSource)}, orig_word_lang = ${sqlVal(pr.origWordLang)} WHERE id = ${sqlVal(d.id)};`
  ];
  stmts.push(...buildAtomicWmsSql(d.id, pr, d.existingWms));
  return stmts;
}

module.exports = {
  evaluateVerseVerifiedLinkNormalization,
  buildUpdateSqlForDecision
};

// CLI Execution: Freeze candidate manifest -> Apply to isolated DB copy -> Verify protected registry
if (require.main === module) {
  const repoRoot = path.resolve(__dirname, '..');
  const sqlitePath = process.platform === 'win32' && fs.existsSync(path.join(repoRoot, 'sqlite_dist/sqlite3.exe'))
    ? path.join(repoRoot, 'sqlite_dist/sqlite3.exe')
    : 'sqlite3';
  const prodDb = path.join(repoRoot, 'mobile/assets/bible_study.db');
  const outDb = path.join(repoRoot, 'scratch/isolated_full_66books_engine_v1_10.db');
  const frozenCandPath = path.join(repoRoot, 'scratch/engine_v1_10_candidate_manifest_frozen.jsonl');
  const diffPath = path.join(repoRoot, 'scratch/full_66books_engine_v1_10_diff.jsonl');
  const summaryPath = path.join(repoRoot, 'scripts/engine_v1_10_isolated_summary.json');
  const tmpSqlPath = path.join(repoRoot, 'scratch/tmp_full_66books_engine_v1_10.sql');

  const sha256File = p => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
  const t0 = Date.now();
  const baseSha = sha256File(prodDb);
  const protectedVerseKeys = loadProtectedAdjudicatedVerses();
  const preProtFp = computeProtectedRegistryFingerprint(prodDb, protectedVerseKeys);

  console.log(`=== ENGINE v1.10 VERIFIED-LINK DETERMINISTIC NORMALIZER (ISOLATED ON v390) ===`);
  console.log(`Base DB (UNTOUCHED): ${baseSha}`);

  const sources = loadAllSources();
  const strongsLexicon = loadStrongsLexicon(prodDb);

  const statusMap = new Map();
  for (const line of fs.readFileSync(path.join(repoRoot, 'scratch/status_434351_v1_9_isolated.tsv'), 'utf8').trim().split('\n')) {
    const f = line.split('\t');
    statusMap.set(f[0], {
      overall: f[3] === '1', lexical: f[4] === '1',
      lemmaSurface: f[5] === '1', morphology: f[6] === '1', sourceLocator: f[7] === '1'
    });
  }

  // Bulk load word_mapping_strongs
  const tmpWms = path.join(repoRoot, 'scratch/tmp_v110_wms.tsv');
  execFileSync(sqlitePath, [prodDb], {
    input: `.mode tabs\n.output ${tmpWms.replace(/\\/g, '/')}\nSELECT mapping_id, link_order, COALESCE(link_role,''), COALESCE(strongs_id,''), COALESCE(orig_component,''), COALESCE(orig_word_position,''), COALESCE(orig_morphology,''), COALESCE(morph_source,'') FROM word_mapping_strongs ORDER BY mapping_id, link_order;\n.output stdout\n`,
    encoding: 'utf8'
  });
  const wmsByMapping = new Map();
  for (const line of fs.readFileSync(tmpWms, 'utf8').replace(/\r/g, '').split('\n')) {
    if (!line) continue;
    const [mid, orderStr, role, sid, comp, posStr, morph, msrc] = line.split('\t');
    let arr = wmsByMapping.get(mid);
    if (!arr) { arr = []; wmsByMapping.set(mid, arr); }
    arr.push({ order: parseInt(orderStr, 10), role, sid, comp: comp || null, pos: posStr ? parseInt(posStr, 10) : null, morph: morph || null, msrc: msrc || null });
  }
  try { fs.unlinkSync(tmpWms); } catch (_) {}

  // Bulk load all 434,351 word_mappings
  const tmpWm = path.join(repoRoot, 'scratch/tmp_v110_wm.tsv');
  execFileSync(sqlitePath, [prodDb], {
    input: `.mode tabs\n.output ${tmpWm.replace(/\\/g, '/')}\nSELECT vr.book_id, vr.chapter_num, vr.verse_num, wm.id, wm.ar_word_position, wm.ar_word, COALESCE(wm.strongs_id,''), COALESCE(wm.orig_word,''), COALESCE(wm.orig_surface,''), COALESCE(wm.orig_word_position,''), COALESCE(wm.orig_morphology,''), COALESCE(wm.morph_pos,''), COALESCE(wm.morph_stem,''), COALESCE(wm.morph_tense,''), COALESCE(wm.morph_voice,''), COALESCE(wm.morph_mood,''), COALESCE(wm.morph_person,''), COALESCE(wm.morph_number,''), COALESCE(wm.morph_gender,''), COALESCE(wm.morph_case,''), COALESCE(wm.verified_locator,''), COALESCE(wm.verified_source,''), COALESCE(wm.morph_source,''), COALESCE(wm.orig_word_lang,''), COALESCE(wm.relation_type,''), COALESCE(replace(replace(wm.grammar_notes, char(10), ' '), char(9), ' '),'') FROM word_mappings wm JOIN verses vr ON wm.verse_id = vr.id ORDER BY vr.book_id ASC, vr.chapter_num ASC, vr.verse_num ASC, wm.ar_word_position ASC;\n.output stdout\n`,
    encoding: 'utf8'
  });

  const versesMap = new Map();
  for (const line of fs.readFileSync(tmpWm, 'utf8').replace(/\r/g, '').split('\n')) {
    if (!line) continue;
    const f = line.split('\t');
    const book = parseInt(f[0], 10), ch = parseInt(f[1], 10), vs = parseInt(f[2], 10);
    const vk = `${book}:${ch}:${vs}`;
    const existingWms = wmsByMapping.get(f[3]) || [];
    const prims = existingWms.filter(x => x.role === 'primary');
    const hasCleanPrimaryWms = prims.length === 1 && Boolean(prims[0].comp && prims[0].morph && prims[0].msrc && prims[0].pos);
    if (!versesMap.has(vk)) versesMap.set(vk, { book, ch, vs, rows: [] });
    versesMap.get(vk).rows.push({
      id: f[3], arPos: parseInt(f[4], 10), arWord: f[5],
      strongsId: f[6] || null, origWord: f[7] || null, origSurface: f[8] || null,
      origPos: f[9] ? parseInt(f[9], 10) : null, origMorph: f[10] || null,
      morphPos: f[11] || null, morphStem: f[12] || null, morphTense: f[13] || null,
      morphVoice: f[14] || null, morphMood: f[15] || null, morphPerson: f[16] || null,
      morphNumber: f[17] || null, morphGender: f[18] || null, morphCase: f[19] || null,
      verifiedLocator: f[20] || null, verifiedSource: f[21] || null, morphSource: f[22] || null,
      origWordLang: f[23] || null, relationType: f[24] || null, grammarNotes: f[25] || null,
      existingWms, hasCleanPrimaryWms
    });
  }
  try { fs.unlinkSync(tmpWm); } catch (_) {}

  const candidateLines = [];
  const diffLines = [];
  const sqlStmts = ['BEGIN TRANSACTION;'];
  const decisionCounts = {};
  const acceptedByLang = { hebrew: 0, aramaic: 0, greek: 0 };
  const acceptedByInclusion = {};
  let totalCandidates = 0, totalAccepted = 0;

  for (const [vk, vObj] of versesMap.entries()) {
    const { book, ch, vs, rows } = vObj;
    const lang = book >= 40 ? 'greek' : (isBiblicalAramaicVerse(book, ch, vs) ? 'aramaic' : 'hebrew');
    const name = book >= 40 ? `${TR_BOOK_OSIS_MAP[book] || book} ${ch}:${vs}` : `${OT_BOOK_MAP[book] || book} ${ch}:${vs}`;
    const res = evaluateVerseVerifiedLinkNormalization({ book, ch, vs, lang, name }, rows, sources, strongsLexicon, { protectedVerseKeys, statusMap });

    for (const d of res.decisions) {
      totalCandidates++;
      decisionCounts[d.decision] = (decisionCounts[d.decision] || 0) + 1;
      candidateLines.push(JSON.stringify({
        verse: name, book, ch, vs, lang,
        mappingId: d.id, arPos: d.arPos, arWord: d.arWord,
        inclusionReason: d.inclusionReason, decision: d.decision,
        changedFields: d.changedFields || [],
        before: d.before || null, after: d.after || null,
        sourceWitness: d.sourceWitness || null
      }));
      if (d.decision === 'ACCEPTED_V1_10_VERIFIED_LINK_NORMALIZATION') {
        totalAccepted++;
        acceptedByLang[lang]++;
        acceptedByInclusion[d.inclusionReason] = (acceptedByInclusion[d.inclusionReason] || 0) + 1;
        diffLines.push(JSON.stringify({
          verse: name, book, ch, vs, lang,
          mappingId: d.id, arPos: d.arPos, arWord: d.arWord,
          inclusionReason: d.inclusionReason,
          changedFields: d.changedFields,
          before: d.before, after: d.after,
          sourceWitness: d.sourceWitness
        }));
        sqlStmts.push(...buildUpdateSqlForDecision(d));
      }
    }
  }
  sqlStmts.push('COMMIT;');

  // 1. Freeze candidate manifest BEFORE applying!
  fs.writeFileSync(frozenCandPath, candidateLines.join('\n') + '\n', 'utf8');
  const frozenCandSha = sha256File(frozenCandPath);
  fs.writeFileSync(diffPath, diffLines.join('\n') + '\n', 'utf8');
  const diffSha = sha256File(diffPath);

  // 2. Apply atomically to isolated copy of v390 DB
  fs.copyFileSync(prodDb, outDb);
  fs.writeFileSync(tmpSqlPath, sqlStmts.join('\n') + '\n', 'utf8');
  execFileSync(sqlitePath, [outDb], { input: `.read ${tmpSqlPath.replace(/\\/g, '/')}\n`, encoding: 'utf8' });
  try { fs.unlinkSync(tmpSqlPath); } catch (_) {}

  const postProtFp = computeProtectedRegistryFingerprint(outDb, protectedVerseKeys);
  const multiPrimCnt = parseInt(execFileSync(sqlitePath, [outDb], {
    input: "SELECT COUNT(*) FROM (SELECT mapping_id FROM word_mapping_strongs WHERE link_role='primary' GROUP BY mapping_id HAVING COUNT(*) > 1);\n",
    encoding: 'utf8'
  }).trim(), 10);
  const postBaseSha = sha256File(prodDb);
  if (postBaseSha !== baseSha) throw new Error('FATAL: Production DB SHA changed!');
  if (multiPrimCnt !== 0) throw new Error(`FATAL: multiple_primary_components = ${multiPrimCnt}`);
  if (postProtFp.wordMappingsSha256 !== preProtFp.wordMappingsSha256 || postProtFp.wordMappingStrongsSha256 !== preProtFp.wordMappingStrongsSha256) {
    throw new Error('FATAL: Protected registry drifted!');
  }

  const summary = {
    engineVersion: 'engine_v1.10_verified_link_deterministic_normalizer',
    productionDbSha256Untouched: baseSha,
    isolatedDbSha256: sha256File(outDb),
    frozenCandidateManifestSha256: frozenCandSha,
    diffLogSha256: diffSha,
    totalCandidatesFrozen: totalCandidates,
    modifiedRecords: totalAccepted,
    acceptedByLang,
    acceptedByInclusion,
    decisionCounts,
    multiplePrimaryComponentsCount: multiPrimCnt,
    protectedRegistryBitwiseIdentical: true,
    elapsedSeconds: Number(((Date.now() - t0) / 1000).toFixed(1))
  };
  fs.writeFileSync(summaryPath, JSON.stringify(summary, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify(summary, null, 2));
}
