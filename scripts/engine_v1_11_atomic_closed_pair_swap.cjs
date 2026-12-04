/**
 * scripts/engine_v1_11_atomic_closed_pair_swap.cjs
 *
 * Engine v1.11: Atomic Closed-Pair Swap Engine (Isolated on v391).
 *
 * STRICT INVARIANTS:
 *   1. Strong's identity is 100% LOCKED: strongs_id NEVER changes for either record.
 *   2. Closed 2-cycle only: A at wA uniquely matches wB (OSHB head-only / SBLGNT exact)
 *      AND B at wB uniquely matches wA, with wA != wB, sA != sB, and exclusive occupancy
 *      of wA and wB. Both A and B must be currently alerted (never touch already-clean rows).
 *   3. Edition is 100% LOCKED: OSHB stays OSHB, SBLGNT stays SBLGNT, TR is NEVER modified.
 *   4. Protected 92 adjudicated verses, grammar_notes, compound_phrase, syntactic_ar,
 *      range locators, split-prefix H900x rows/tokens, multi-primary WMS, adjacent shared
 *      Strong's, and verses with a viable rival claimant are NEVER modified (deferred cleanly).
 *   5. Both A -> tokB and B -> tokA MUST pass all contextual compatibility guards AND
 *      empirical clean-corpus witness + diacritized POS consistency checks.
 *   6. Atomicity: BOTH A and B are updated together or NEITHER is modified.
 *   7. Secondary components in word_mapping_strongs are preserved atomically.
 *   8. Freezes the full candidate manifest BEFORE applying any isolated DB update.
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
  canonArabicWord
} = require('./whole_verse_general_repair_engine.cjs');
const {
  loadProtectedAdjudicatedVerses,
  computeProtectedRegistryFingerprint
} = require('./protected_adjudicated_registry.cjs');

const AR_PREP_PRONOUNS = new Set([
  'لي', 'لك', 'له', 'لها', 'لنا', 'لكم', 'لهم', 'لهن', 'لكما', 'لهما',
  'بي', 'بك', 'به', 'بها', 'بنا', 'بكم', 'بهم', 'بهن', 'بكما', 'بهما',
  'فيك', 'فيه', 'فيها', 'فينا', 'فيكم', 'فيهم', 'فيهن', 'فيكما', 'فيهما',
  'عليك', 'عليه', 'عليها', 'علينا', 'عليكم', 'عليهم', 'عليهن', 'عليكما', 'عليهما',
  'مني', 'منك', 'منه', 'منها', 'منا', 'منكم', 'منهم', 'منهن', 'منكما', 'منهما',
  'اليك', 'اليه', 'اليها', 'الينا', 'اليكم', 'اليهم', 'اليها', 'اليهن', 'اليكما', 'اليهما',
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

const AR_PURE_CONJ_NO_VERB = new Set([
  'ثم', 'او', 'بل', 'لكن', 'ولكن', 'اما', 'واما', 'ايضا', 'وايضا'
]);

const AR_COMPLEMENTIZERS = new Set([
  'ان', 'انك', 'انكم', 'انه', 'انها', 'انهم', 'اننا', 'اني', 'انني',
  'بان', 'لان', 'لانه', 'لانها', 'لانهم', 'لئلا', 'فان', 'فانه', 'وان', 'وانه'
]);

const AR_EXPLICIT_PLURAL_NOUNS = new Set([
  'بني', 'وبني', 'فبني', 'لبني', 'كبني', 'ابناء', 'وابناء', 'فابناء', 'لابناء',
  'بنو', 'وبنو', 'فبنو', 'بنات', 'وبنات', 'فبنات', 'اخوة', 'واخوة', 'اخوته', 'واخوته'
]);

// Engine v1.11 general contextual guards
const AR_CLITIC_PURE_PREPS = new Set([
  'على', 'وعلى', 'فعلى', 'الي', 'والي', 'فالي', 'من', 'ومن', 'فمن',
  'في', 'وفي', 'ففي', 'عن', 'وعن', 'فعن', 'مع', 'ومع', 'فمع',
  'حسب', 'وحسب', 'فحسب', 'بحسب', 'وبحسب'
]);

const AR_TEMPORAL_CONJS = new Set([
  'لما', 'ولما', 'فلما', 'عندما', 'وعندما', 'حينما', 'وحينما',
  'بينما', 'وبينما', 'اذ', 'واذ', 'فاذ'
]);

const AR_DEMONSTRATIVES = new Set([
  'هذا', 'هذه', 'ذلك', 'تلك', 'هؤلاء', 'اولئك', 'هذان', 'هاتان', 'هذين', 'هاتين'
]);

function isArabicPrepPronoun(arClean, rawArWord = '') {
  if (!arClean) return false;
  if (AR_PREP_PRONOUNS.has(arClean)) return true;
  const bare = /^[وف]/.test(arClean) ? arClean.slice(1) : arClean;
  if (AR_PREP_PRONOUNS.has(bare)) return true;
  if (AR_COMPOUND_PREP_PRON_RE.test(arClean)) return true;
  if ((bare === 'الي' || bare === 'علي' || bare === 'في') && rawArWord) {
    const rawClean = String(rawArWord).replace(/[.,;:!?«»""''()\[\]—\-،؛؟]/g, '').trim();
    if (/ي[\u064B-\u0650\u0652]*\u0651/.test(rawClean) || /\u0651[\u064B-\u0650\u0652]*ي$/.test(rawClean)) {
      return true;
    }
  }
  return false;
}

function isArabicDemonstrative(arClean) {
  if (!arClean) return false;
  if (AR_DEMONSTRATIVES.has(arClean)) return true;
  const b1 = /^[وف]/.test(arClean) ? arClean.slice(1) : arClean;
  if (AR_DEMONSTRATIVES.has(b1)) return true;
  const b2 = /^[بلك]/.test(b1) ? b1.slice(1) : b1;
  return AR_DEMONSTRATIVES.has(b2);
}

function isArabicQuantifierKull(rawArWord) {
  const rawClean = String(rawArWord || '').replace(/[.,;:!?«»""''()\[\]—\-،؛؟]/g, '').trim();
  const stripped = canonArabicWord(rawClean);
  const bare = (stripped.length > 2 && /^[وفبلك]/.test(stripped)) ? stripped.slice(1) : stripped;
  if (bare !== 'كل') return false;
  return /ل[\u064B-\u0650\u0652]*\u0651|\u0651[\u064B-\u0650\u0652]*$/.test(rawClean);
}

// Engine v1.11.3: Explicit diacritized Arabic 3ms perfect verb 'أَمَرَ' (fatha U+064E on م)
// is strictly a verb and must NEVER map to a source noun (e.g. H1697 דָּבָר = 'أَمْر').
function isArabicDiacritizedVerbAmara(rawArWord) {
  const rawClean = String(rawArWord || '').replace(/[.,;:!?«»""''()\[\]—\-،؛؟]/g, '').trim();
  return /^(?:[وف]\u064E?)?[أا]\u064E?م\u064Eر\u064E?$/.test(rawClean);
}

// Strict OSHB HEAD-ONLY Strong's matcher (forbids prefix-only b/l/k/m/c/d and '+' compound split)
function oshbHeadMatchesStrongs(strongsId, rawLemma) {
  if (!rawLemma || !strongsId) return false;
  if (String(rawLemma).includes('+')) return false;
  const parts = String(rawLemma).split('/');
  const head = parts[parts.length - 1].trim();
  if (!head || !/\d/.test(head)) return false;
  return verifyHebrewStrongsAgainstLemma(strongsId, head);
}

// Normalize diacritized Arabic word by stripping punctuation and optional leading وَ/فَ (preserving internal diacritics!)
function normDiacritizedAr(rawArWord) {
  let s = String(rawArWord || '').replace(/[.,;:!?«»""''()\[\]—\-،؛؟\u0640]/g, '').trim();
  s = s.replace(/^[وف][\u064E\u064F\u0650]?/, (m) => (s.length > m.length + 2 ? '' : m));
  return s;
}

// Witness variants: strip ONLY leading و/ف (and optional ب/ل/ك), NEVER strip ال (prevents أَمَرَ borrowing الأَمْر!)
function witnessArVariants(rawArWord) {
  const s = canonArabicWord(rawArWord);
  if (!s) return [];
  const out = new Set([s]);
  if (/^[وف]/.test(s) && s.length > 2) out.add(s.slice(1));
  for (const x of [...out]) {
    if (/^[بلك]/.test(x) && x.length > 3 && !x.startsWith('ال')) out.add(x.slice(1));
  }
  return [...out];
}

function buildCleanCorpusWitnessIndex(allRows, statusMap) {
  const pairCount = new Map();       // `${strongsId}|${arVariant}` -> count
  const diacPosCount = new Map();    // `${diacAr}|${morphPos}` -> count
  const diacTotalCount = new Map();  // `${diacAr}` -> total count

  for (const r of allRows) {
    const st = statusMap.get(r.id);
    if (!st || !st.overall || !r.strongsId) continue;
    for (const v of witnessArVariants(r.arWord)) {
      const k = `${r.strongsId}|${v}`;
      pairCount.set(k, (pairCount.get(k) || 0) + 1);
    }
    const dAr = normDiacritizedAr(r.arWord);
    if (dAr && r.morphPos) {
      diacTotalCount.set(dAr, (diacTotalCount.get(dAr) || 0) + 1);
      const pk = `${dAr}|${r.morphPos}`;
      diacPosCount.set(pk, (diacPosCount.get(pk) || 0) + 1);
    }
  }
  return { pairCount, diacPosCount, diacTotalCount };
}

function getCleanWitnessCount(witnessIdx, arWord, strongsId) {
  if (!witnessIdx) return 99; // Unit test bypass when no corpus index supplied
  let maxC = 0;
  for (const v of witnessArVariants(arWord)) {
    const c = witnessIdx.pairCount.get(`${strongsId}|${v}`) || 0;
    if (c > maxC) maxC = c;
  }
  return maxC;
}

function checkDiacritizedPosConsistency(witnessIdx, arWord, targetPos) {
  if (!witnessIdx || !targetPos) return null;
  const dAr = normDiacritizedAr(arWord);
  if (!dAr) return null;
  const tot = witnessIdx.diacTotalCount.get(dAr) || 0;
  if (tot >= 5) {
    const posCnt = witnessIdx.diacPosCount.get(`${dAr}|${targetPos}`) || 0;
    if (posCnt === 0) {
      return `DEFERRED_DIACRITIZED_POS_MISMATCH(ar=${dAr},targetPos=${targetPos},cleanTot=${tot})`;
    }
  }
  return null;
}

function checkFullContextualGuards(r, srcTok, derived, isGreek, witnessIdx) {
  const arClean = canonArabicWord(r.arWord);
  const pos = derived.morphPos;

  const baseRej = checkArabicSourceContextualCompatibility(
    r.arWord, pos, 'V1_11_ATOMIC_SWAP', r.morphPos, isGreek, r.strongsId, derived
  );
  if (baseRej) return baseRej;

  // v1.10 hardened guards
  if (AR_PURE_CONJ_NO_VERB.has(arClean) && pos === 'verb') {
    return 'DEFERRED_PURE_CONJ_ON_VERB';
  }
  if (AR_COMPLEMENTIZERS.has(arClean) && (pos === 'verb' || pos === 'adverb')) {
    return 'DEFERRED_COMPLEMENTIZER_MISMATCH';
  }
  if (AR_EXPLICIT_PLURAL_NOUNS.has(arClean) && pos === 'noun' && derived.morphNumber === 'singular') {
    return 'DEFERRED_EXPLICIT_PLURAL_ON_SINGULAR';
  }
  if (isArabicPrepPronoun(arClean, r.arWord)) {
    if (pos === 'conjunction') return 'DEFERRED_PREP_PRONOUN_ON_CONJUNCTION';
    if (isGreek && pos === 'preposition') {
      const hasSecondaryPron = (r.existingWms || []).some(w => w.role !== 'primary');
      if (!hasSecondaryPron) return 'DEFERRED_GREEK_PREP_PRONOUN_INCOMPLETE';
    }
  }

  // v1.11 new general contextual guards
  if (AR_CLITIC_PURE_PREPS.has(arClean) && (pos === 'noun' || pos === 'verb' || pos === 'adjective' || pos === 'proper_noun')) {
    return 'DEFERRED_CLITIC_PREP_ON_CONTENT_WORD';
  }
  if (AR_TEMPORAL_CONJS.has(arClean) && pos === 'noun') {
    return 'DEFERRED_TEMPORAL_CONJ_ON_NOUN';
  }
  if (isArabicDemonstrative(arClean) && pos === 'noun') {
    return 'DEFERRED_DEMONSTRATIVE_ON_NOUN';
  }
  if (isArabicQuantifierKull(r.arWord) && pos === 'verb') {
    return 'DEFERRED_QUANTIFIER_KULL_ON_VERB';
  }
  if (isArabicDiacritizedVerbAmara(r.arWord) && pos === 'noun') {
    return 'DEFERRED_DIACRITIZED_VERB_AMARA_ON_NOUN';
  }

  // Diacritized POS consistency check
  const diacRej = checkDiacritizedPosConsistency(witnessIdx, r.arWord, pos);
  if (diacRej) return diacRej;

  return null;
}

function buildProposedRow(r, srcTok, derived, lang, isGreek, book, ch, vs, bhsCh, bhsVs, strongsLexicon) {
  const targetVerifiedSource = isGreek ? 'morphgnt_sblgnt' : 'oshb_wlc';
  const targetMorphSource = isGreek ? 'morphgnt_sblgnt' : 'oshb_wlc';
  const targetOrigSurface = isGreek ? (srcTok.surfaceClean || srcTok.surface || '') : (srcTok.text || srcTok.surface || '');
  const lexLemma = !isGreek && strongsLexicon ? strongsLexicon.get(r.strongsId) : null;
  const targetOrigWord = isGreek ? String(srcTok.lemma || targetOrigSurface).normalize('NFC') : (lexLemma || targetOrigSurface);
  const targetOrigMorph = srcTok.morph;
  const targetLocator = isGreek
    ? `SBLGNT:B${book}.C${ch}.V${vs}.w${srcTok.index}`
    : `OSHB:B${book}.C${bhsCh}.V${bhsVs}.w${srcTok.index}`;

  // Preserve pronominal suffix person/gender/number on OSHB /Sp* prepositions if already present
  const hasSpSuffix = !isGreek && /\/Sp\d/.test(targetOrigMorph);
  const finalPerson = (hasSpSuffix && !derived.morphPerson && r.morphPerson) ? r.morphPerson : derived.morphPerson;
  const finalGender = (hasSpSuffix && !derived.morphGender && r.morphGender) ? r.morphGender : derived.morphGender;
  const finalNumber = (hasSpSuffix && !derived.morphNumber && r.morphNumber) ? r.morphNumber : derived.morphNumber;

  return {
    strongsId: r.strongsId,
    origPos: srcTok.index,
    origWord: targetOrigWord,
    origSurface: targetOrigSurface,
    origMorph: targetOrigMorph,
    morphPos: derived.morphPos,
    morphStem: derived.morphStem || null,
    morphTense: derived.morphTense || null,
    morphVoice: derived.morphVoice || null,
    morphMood: derived.morphMood || null,
    morphPerson: finalPerson || null,
    morphNumber: finalNumber || null,
    morphGender: finalGender || null,
    morphCase: derived.morphCase || null,
    verifiedLocator: targetLocator,
    verifiedSource: targetVerifiedSource,
    morphSource: targetMorphSource,
    origWordLang: lang
  };
}

function snapshotRow(r) {
  return {
    strongsId: r.strongsId,
    origPos: r.origPos,
    origWord: r.origWord,
    origSurface: r.origSurface,
    origMorph: r.origMorph,
    morphPos: r.morphPos,
    morphStem: r.morphStem,
    morphTense: r.morphTense,
    morphVoice: r.morphVoice,
    morphMood: r.morphMood,
    morphPerson: r.morphPerson,
    morphNumber: r.morphNumber,
    morphGender: r.morphGender,
    morphCase: r.morphCase,
    verifiedLocator: r.verifiedLocator,
    verifiedSource: r.verifiedSource,
    morphSource: r.morphSource,
    origWordLang: r.origWordLang
  };
}

/**
 * Evaluate a single verse for atomic closed-pair swaps.
 */
function evaluateVerseAtomicClosedPairSwaps(verseMeta, dbRows, sources, strongsLexicon, opts = {}) {
  const { book, ch, vs, lang, name } = verseMeta;
  const protectedVerseKeys = opts.protectedVerseKeys || new Set();
  const statusMap = opts.statusMap || null;
  const witnessIdx = opts.witnessIdx || null;
  const minCleanWitness = opts.minCleanWitness !== undefined ? opts.minCleanWitness : 2;
  const vk = `${book}:${ch}:${vs}`;
  const isGreek = lang === 'greek';

  const pairDecisions = [];

  if (protectedVerseKeys.has(vk)) {
    return { verse: name, book, ch, vs, lang, pairDecisions: [{ vk, decision: 'DEFERRED_PROTECTED_VERSE' }] };
  }

  let tokens = null;
  let trTokens = null;
  let bhsCh = ch, bhsVs = vs;
  if (isGreek) {
    tokens = sources.sblByBook[book] ? sources.sblByBook[book].get(`${ch}:${vs}`) : null;
    const trOsis = TR_BOOK_OSIS_MAP[book];
    trTokens = (trOsis && sources.trByOsis) ? (sources.trByOsis.get(`${trOsis}:${ch}:${vs}`) || null) : null;
  } else {
    [bhsCh, bhsVs] = getBhsChapterVerse(book, ch, vs);
    const osis = `${OT_BOOK_MAP[book]}.${bhsCh}.${bhsVs}`;
    tokens = sources.oshbByBook[book] ? sources.oshbByBook[book].get(osis) : null;
  }
  if (!tokens) return { verse: name, book, ch, vs, lang, pairDecisions };

  // Pre-scan occupancy, split-prefix H900x, and adjacent shared Strong's
  const byOrigPos = new Map();
  const splitPrefixTokens = new Set();
  const adjacentSharedStrongsArPos = new Set();
  const sortedByArPos = [...dbRows].sort((a, b) => a.arPos - b.arPos);
  for (let i = 0; i < sortedByArPos.length - 1; i++) {
    const a = sortedByArPos[i], b = sortedByArPos[i + 1];
    if (a.strongsId && b.strongsId && a.strongsId === b.strongsId && (b.arPos - a.arPos) === 1) {
      adjacentSharedStrongsArPos.add(a.arPos);
      adjacentSharedStrongsArPos.add(b.arPos);
    }
  }
  for (const r of dbRows) {
    if (r.origPos !== null && r.origPos !== undefined) {
      if (!byOrigPos.has(r.origPos)) byOrigPos.set(r.origPos, []);
      byOrigPos.get(r.origPos).push(r);
      if (!isGreek && r.strongsId && /^H900\d$/.test(r.strongsId)) {
        splitPrefixTokens.add(r.origPos);
      }
    }
  }

  // Unique target token per row (OSHB head-only, SBLGNT exact)
  const wantTok = new Map();
  for (const r of dbRows) {
    if (!r.strongsId || r.origPos === null || r.origPos === undefined) continue;
    const matches = [];
    for (const t of tokens) {
      const ok = isGreek
        ? greekStrongsMatchesLemma(r.strongsId, t.lemma, strongsLexicon)
        : oshbHeadMatchesStrongs(r.strongsId, t.lemma);
      if (ok) matches.push(t);
    }
    if (matches.length === 1 && matches[0].index !== r.origPos) {
      wantTok.set(r.id, matches[0]);
    }
  }

  const seenPairs = new Set();
  const claimedIds = new Set();

  for (const rA of dbRows) {
    const tokForA = wantTok.get(rA.id);
    if (!tokForA) continue;
    const wA = rA.origPos;
    const wB = tokForA.index;
    const occAtA = byOrigPos.get(wA) || [];
    const occAtB = byOrigPos.get(wB) || [];
    if (occAtA.length !== 1 || occAtB.length !== 1) continue;
    const rB = occAtB[0];
    if (rB.id === rA.id) continue;
    const tokForB = wantTok.get(rB.id);
    if (!tokForB || tokForB.index !== wA) continue;

    const pk = rA.id < rB.id ? `${rA.id}|${rB.id}` : `${rB.id}|${rA.id}`;
    if (seenPairs.has(pk)) continue;
    seenPairs.add(pk);

    const deferPair = (reason) => {
      pairDecisions.push({
        vk, lang, decision: reason,
        A: { id: rA.id, arPos: rA.arPos, arWord: rA.arWord, strongsId: rA.strongsId, wFrom: wA, wTo: wB },
        B: { id: rB.id, arPos: rB.arPos, arWord: rB.arWord, strongsId: rB.strongsId, wFrom: wB, wTo: wA }
      });
    };

    if (claimedIds.has(rA.id) || claimedIds.has(rB.id)) { deferPair('DEFERRED_OVERLAPPING_PAIR'); continue; }
    if (rA.strongsId === rB.strongsId) { deferPair('DEFERRED_IDENTICAL_STRONGS'); continue; }

    // Structural preservation guards on BOTH A and B
    const checkStruct = (r) => {
      if (r.grammarNotes) return 'DEFERRED_EXPLICIT_GRAMMAR_NOTES';
      if (r.relationType === 'compound_phrase' || r.relationType === 'syntactic_ar' || r.verifiedSource === 'syntactic_ar' || r.morphPos === 'syntactic_ar') {
        return 'DEFERRED_SPECIAL_RELATION';
      }
      if (r.verifiedLocator && r.verifiedLocator.includes('-')) return 'DEFERRED_RANGE_OR_ARROW_LOCATOR';
      if ((r.verifiedLocator && r.verifiedLocator.startsWith('TR:')) || r.morphSource === 'TR' || r.verifiedSource === 'TR') {
        return 'DEFERRED_TR_EDITION_LOCKED';
      }
      if (!isGreek && (/^H900\d$/.test(r.strongsId) || splitPrefixTokens.has(r.origPos))) {
        return 'DEFERRED_SPLIT_PREFIX_ISOLATION';
      }
      const prims = (r.existingWms || []).filter(w => w.role === 'primary');
      if (prims.length > 1) return 'DEFERRED_MULTIPLE_EXISTING_PRIMARIES';
      if (adjacentSharedStrongsArPos.has(r.arPos)) return 'DEFERRED_ADJACENT_SHARED_STRONGS';
      return null;
    };
    const sRejA = checkStruct(rA);
    if (sRejA) { deferPair(sRejA); continue; }
    const sRejB = checkStruct(rB);
    if (sRejB) { deferPair(sRejB); continue; }
    if (splitPrefixTokens.has(wA) || splitPrefixTokens.has(wB)) {
      deferPair('DEFERRED_SPLIT_PREFIX_TARGET'); continue;
    }

    // Both A and B must be currently alerted (never touch already-clean rows)
    if (statusMap) {
      const stA = statusMap.get(rA.id);
      const stB = statusMap.get(rB.id);
      if (!stA || !stB || stA.overall || stB.overall) {
        deferPair('DEFERRED_ALREADY_CLEAN_MEMBER'); continue;
      }
    }

    // Derive canonical morphology for BOTH swapped targets
    const dA = deriveCanonicalMorphFields(lang, tokForA.morph, false, { morphPos: rA.morphPos });
    const dB = deriveCanonicalMorphFields(lang, tokForB.morph, false, { morphPos: rB.morphPos });
    if (!dA || !dB || !dA.morphPos || !dB.morphPos) {
      deferPair('DEFERRED_UNPARSEABLE_SOURCE_MORPH'); continue;
    }

    // Engine v1.11.1 Guard 1 (TR vs SBLGNT Textual Variant Guard):
    // For NT Greek pairs, both Strong's IDs must have the exact same occurrence count (1) in Scrivener TR
    // as in SBLGNT, preventing TR-only readings (e.g. Matt 19:16 ἀγαθέ vs ἀγαθὸν) from swapping onto SBLGNT tokens.
    if (isGreek) {
      if (!trTokens) { deferPair('DEFERRED_NO_TR_WITNESS_FOR_VARIANT_CHECK'); continue; }
      const trCntA = trTokens.filter(t => t.strongsId === rA.strongsId).length;
      const trCntB = trTokens.filter(t => t.strongsId === rB.strongsId).length;
      if (trCntA !== 1 || trCntB !== 1) {
        deferPair(`DEFERRED_TR_SBLGNT_VARIANT_MISMATCH(trA=${trCntA},trB=${trCntB})`); continue;
      }
      // Engine v1.11.1 Guard 2 (Greek Preposition Swap Guard):
      // Bare Greek prepositions (P-) govern case-marked noun phrases while Arabic frequently inserts
      // syntactic prepositions (فِي/مِنَ/عَلَى) for Greek genitives/adverbials (e.g. Luke 8:47, Acts 13:9,
      // Acts 20:29, Rev 7:16). Defer any Greek pair involving a preposition atomically.
      if (dA.morphPos === 'preposition' || dB.morphPos === 'preposition') {
        deferPair('DEFERRED_GREEK_PREPOSITION_SWAP_UNSAFE'); continue;
      }
    }

    // Engine v1.11.3 Guard (Cross-Clause Verb Boundary Guard):
    // For non-adjacent swaps (|wA - wB| > 1) where one endpoint carries a clause-initial Hebrew/Aramaic
    // conjunction prefix (HC/ or AC/, e.g. Gen 49:27 וְלָעֶרֶב) AND an intervening finite verb separates
    // the two tokens (e.g. יְחַלֵּק), the pair crosses a clause boundary and MUST be deferred atomically.
    if (!isGreek && Math.abs(wA - wB) > 1) {
      const hasClauseConj = /^(?:HC|AC)\//.test(tokForA.morph || '') || /^(?:HC|AC)\//.test(tokForB.morph || '');
      if (hasClauseConj) {
        const lo = Math.min(wA, wB), hi = Math.max(wA, wB);
        const crossesVerb = tokens.some(t => {
          if (t.index <= lo || t.index >= hi) return false;
          const dm = deriveCanonicalMorphFields(lang, t.morph, false, {});
          return dm && dm.morphPos === 'verb';
        });
        if (crossesVerb) {
          deferPair('DEFERRED_CROSS_CLAUSE_VERB_BOUNDARY_SWAP'); continue;
        }
      }
    }

    // Viable rival claimant check across all other rows in the verse (Engine v1.11.2):
    // NEVER dismiss a rival claimant rC based on statistical clean-corpus witness or diacritized
    // POS frequency (e.g. Deut 33:15 #8 'الأَبَدِيَّةِ' H5769 vs #4 'الْقَدِيمَةِ' H5769, where
    // 'الأَبَدِيَّةِ' appears as Greek adjective αἰώνιος in clean corpus but legitimately translates
    // Hebrew noun עוֹלָם). Pass witnessIdx=null so only hard grammatical contradictions are excluded.
    let rivalRej = false;
    for (const rC of dbRows) {
      if (rC.id === rA.id || rC.id === rB.id) continue;
      if (rC.strongsId === rA.strongsId) {
        const rejC = checkFullContextualGuards(rC, tokForA, dA, isGreek, null);
        if (!rejC) { rivalRej = true; break; }
      }
      if (rC.strongsId === rB.strongsId) {
        const rejC = checkFullContextualGuards(rC, tokForB, dB, isGreek, null);
        if (!rejC) { rivalRej = true; break; }
      }
    }
    if (rivalRej) { deferPair('DEFERRED_VIABLE_RIVAL_CLAIMANT'); continue; }

    // Full contextual & linguistic compatibility check on BOTH A -> tokForA and B -> tokForB
    const ctxRejA = checkFullContextualGuards(rA, tokForA, dA, isGreek, witnessIdx);
    if (ctxRejA) { deferPair(`A:${ctxRejA}`); continue; }
    const ctxRejB = checkFullContextualGuards(rB, tokForB, dB, isGreek, witnessIdx);
    if (ctxRejB) { deferPair(`B:${ctxRejB}`); continue; }

    // Empirical clean-corpus witness check on BOTH A and B
    const wCntA = getCleanWitnessCount(witnessIdx, rA.arWord, rA.strongsId);
    const wCntB = getCleanWitnessCount(witnessIdx, rB.arWord, rB.strongsId);
    if (wCntA < minCleanWitness || wCntB < minCleanWitness) {
      deferPair(`DEFERRED_INSUFFICIENT_CLEAN_WITNESS(A=${wCntA},B=${wCntB})`); continue;
    }

    // Build proposed atomic records for BOTH A and B
    const propA = buildProposedRow(rA, tokForA, dA, lang, isGreek, book, ch, vs, bhsCh, bhsVs, strongsLexicon);
    const propB = buildProposedRow(rB, tokForB, dB, lang, isGreek, book, ch, vs, bhsCh, bhsVs, strongsLexicon);

    // Assert Strong's lock & exact position swap invariant
    if (propA.strongsId !== rA.strongsId || propB.strongsId !== rB.strongsId ||
        propA.origPos !== wB || propB.origPos !== wA) {
      throw new Error(`FATAL INVARIANT VIOLATION on ${vk}`);
    }

    claimedIds.add(rA.id);
    claimedIds.add(rB.id);

    pairDecisions.push({
      vk, lang,
      decision: 'ACCEPTED_V1_11_ATOMIC_CLOSED_PAIR_SWAP',
      A: {
        id: rA.id, arPos: rA.arPos, arWord: rA.arWord, cleanWitnessCount: wCntA,
        before: snapshotRow(rA), after: propA, existingWms: rA.existingWms || [],
        sourceWitness: {
          edition: propA.verifiedSource, locator: propA.verifiedLocator,
          tokenSurface: propA.origSurface, tokenLemma: isGreek ? tokForA.lemma : tokForA.lemma, tokenMorph: propA.origMorph
        }
      },
      B: {
        id: rB.id, arPos: rB.arPos, arWord: rB.arWord, cleanWitnessCount: wCntB,
        before: snapshotRow(rB), after: propB, existingWms: rB.existingWms || [],
        sourceWitness: {
          edition: propB.verifiedSource, locator: propB.verifiedLocator,
          tokenSurface: propB.origSurface, tokenLemma: isGreek ? tokForB.lemma : tokForB.lemma, tokenMorph: propB.origMorph
        }
      }
    });
  }

  return { verse: name, book, ch, vs, lang, pairDecisions };
}

const sqlVal = v => (v === null || v === undefined || v === '') ? 'NULL' : `'${String(v).replace(/'/g, "''")}'`;

function buildUpdateSqlForRow(rec) {
  const a = rec.after;
  const stmts = [];
  stmts.push(
    `UPDATE word_mappings SET ` +
    `orig_word = ${sqlVal(a.origWord)}, ` +
    `orig_surface = ${sqlVal(a.origSurface)}, ` +
    `orig_word_position = ${a.origPos}, ` +
    `orig_morphology = ${sqlVal(a.origMorph)}, ` +
    `morph_pos = ${sqlVal(a.morphPos)}, ` +
    `morph_stem = ${sqlVal(a.morphStem)}, ` +
    `morph_tense = ${sqlVal(a.morphTense)}, ` +
    `morph_voice = ${sqlVal(a.morphVoice)}, ` +
    `morph_mood = ${sqlVal(a.morphMood)}, ` +
    `morph_person = ${sqlVal(a.morphPerson)}, ` +
    `morph_number = ${sqlVal(a.morphNumber)}, ` +
    `morph_gender = ${sqlVal(a.morphGender)}, ` +
    `morph_case = ${sqlVal(a.morphCase)}, ` +
    `verified_locator = ${sqlVal(a.verifiedLocator)}, ` +
    `verified_source = ${sqlVal(a.verifiedSource)}, ` +
    `morph_source = ${sqlVal(a.morphSource)}, ` +
    `orig_word_lang = ${sqlVal(a.origWordLang)} ` +
    `WHERE id = ${sqlVal(rec.id)};`
  );
  // Preserve all secondary WMS components atomically while updating primary component
  const wmsSql = buildAtomicWmsSql(rec.id, a, rec.existingWms || []);
  for (const s of wmsSql) stmts.push(s);
  return stmts;
}

function getSqlitePath(repoRoot) {
  const isWin = process.platform === 'win32';
  const winSqlite = path.join(repoRoot, 'sqlite_dist/sqlite3.exe');
  return (isWin && fs.existsSync(winSqlite)) ? winSqlite : 'sqlite3';
}

function applyAtomicSwapsToIsolatedDb(sourceDb, targetDb, acceptedPairs, repoRoot) {
  const sqlitePath = getSqlitePath(repoRoot);
  fs.copyFileSync(sourceDb, targetDb);
  const tmpSqlPath = `${targetDb}.tmp_v1_11.sql`;
  const sqlLines = ['BEGIN TRANSACTION;'];
  for (const p of acceptedPairs) {
    for (const s of buildUpdateSqlForRow(p.A)) sqlLines.push(s);
    for (const s of buildUpdateSqlForRow(p.B)) sqlLines.push(s);
  }
  sqlLines.push('COMMIT;');
  fs.writeFileSync(tmpSqlPath, sqlLines.join('\n') + '\n', 'utf8');
  try {
    execFileSync(sqlitePath, [targetDb], { input: `.read ${tmpSqlPath.replace(/\\/g, '/')}\n`, encoding: 'utf8' });
  } finally {
    try { fs.unlinkSync(tmpSqlPath); } catch (_) {}
  }
}

if (require.main === module) {
  const repoRoot = path.resolve(__dirname, '..');
  const sqlitePath = getSqlitePath(repoRoot);
  const prodDb = path.join(repoRoot, 'mobile/assets/bible_study.db');
  const outDb = path.join(repoRoot, 'scratch/isolated_full_66books_engine_v1_11.db');
  const frozenCandPath = path.join(repoRoot, 'scratch/engine_v1_11_candidate_manifest_frozen.jsonl');
  const diffPath = path.join(repoRoot, 'scratch/full_66books_engine_v1_11_diff.jsonl');
  const summaryPath = path.join(repoRoot, 'scripts/engine_v1_11_isolated_summary.json');
  const tmpSqlPath = path.join(repoRoot, 'scratch/tmp_full_66books_engine_v1_11.sql');

  const sha256File = p => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
  const t0 = Date.now();
  const baseSha = sha256File(prodDb);
  const protectedVerseKeys = loadProtectedAdjudicatedVerses();
  const preProtFp = computeProtectedRegistryFingerprint(prodDb, protectedVerseKeys);

  console.log(`=== ENGINE v1.11.3 ATOMIC CLOSED-PAIR SWAP (ISOLATED ON v391) ===`);
  console.log(`Base DB (UNTOUCHED): ${baseSha}`);

  const sources = loadAllSources();
  const strongsLexicon = loadStrongsLexicon(prodDb);

  const statusMap = new Map();
  for (const line of fs.readFileSync(path.join(repoRoot, 'scratch/status_434351_v391_baseline.tsv'), 'utf8').trim().split(/\r?\n/)) {
    const f = line.split('\t');
    statusMap.set(f[0], {
      overall: f[3] === '1', lexical: f[4] === '1',
      lemmaSurface: f[5] === '1', morphology: f[6] === '1', sourceLocator: f[7] === '1'
    });
  }

  // Bulk load word_mapping_strongs
  const tmpWms = path.join(repoRoot, 'scratch/tmp_v111_wms.tsv');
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
  const tmpWm = path.join(repoRoot, 'scratch/tmp_v111_wm.tsv');
  execFileSync(sqlitePath, [prodDb], {
    input: `.mode tabs\n.output ${tmpWm.replace(/\\/g, '/')}\nSELECT vr.book_id, vr.chapter_num, vr.verse_num, wm.id, wm.ar_word_position, wm.ar_word, COALESCE(wm.strongs_id,''), COALESCE(wm.orig_word,''), COALESCE(wm.orig_surface,''), COALESCE(wm.orig_word_position,''), COALESCE(wm.orig_morphology,''), COALESCE(wm.morph_pos,''), COALESCE(wm.morph_stem,''), COALESCE(wm.morph_tense,''), COALESCE(wm.morph_voice,''), COALESCE(wm.morph_mood,''), COALESCE(wm.morph_person,''), COALESCE(wm.morph_number,''), COALESCE(wm.morph_gender,''), COALESCE(wm.morph_case,''), COALESCE(wm.verified_locator,''), COALESCE(wm.verified_source,''), COALESCE(wm.morph_source,''), COALESCE(wm.orig_word_lang,''), COALESCE(wm.relation_type,''), COALESCE(replace(replace(wm.grammar_notes, char(10), ' '), char(9), ' '),'') FROM word_mappings wm JOIN verses vr ON wm.verse_id = vr.id ORDER BY vr.book_id ASC, vr.chapter_num ASC, vr.verse_num ASC, wm.ar_word_position ASC;\n.output stdout\n`,
    encoding: 'utf8'
  });

  const versesMap = new Map();
  const allRows = [];
  for (const line of fs.readFileSync(tmpWm, 'utf8').replace(/\r/g, '').split('\n')) {
    if (!line) continue;
    const f = line.split('\t');
    const book = parseInt(f[0], 10), ch = parseInt(f[1], 10), vs = parseInt(f[2], 10);
    const vk = `${book}:${ch}:${vs}`;
    const existingWms = wmsByMapping.get(f[3]) || [];
    const row = {
      id: f[3], arPos: parseInt(f[4], 10), arWord: f[5],
      strongsId: f[6] || null, origWord: f[7] || null, origSurface: f[8] || null,
      origPos: f[9] ? parseInt(f[9], 10) : null, origMorph: f[10] || null,
      morphPos: f[11] || null, morphStem: f[12] || null, morphTense: f[13] || null,
      morphVoice: f[14] || null, morphMood: f[15] || null, morphPerson: f[16] || null,
      morphNumber: f[17] || null, morphGender: f[18] || null, morphCase: f[19] || null,
      verifiedLocator: f[20] || null, verifiedSource: f[21] || null, morphSource: f[22] || null,
      origWordLang: f[23] || null, relationType: f[24] || null, grammarNotes: f[25] || null,
      existingWms
    };
    allRows.push(row);
    if (!versesMap.has(vk)) versesMap.set(vk, { book, ch, vs, rows: [] });
    versesMap.get(vk).rows.push(row);
  }
  try { fs.unlinkSync(tmpWm); } catch (_) {}

  const witnessIdx = buildCleanCorpusWitnessIndex(allRows, statusMap);

  const acceptedPairs = [];
  const deferredByReason = {};
  const acceptedByLang = { hebrew: 0, aramaic: 0, greek: 0 };
  const touchedVerses = new Set();

  for (const [vk, v] of versesMap.entries()) {
    const lang = v.book >= 40 ? 'greek' : (isBiblicalAramaicVerse(v.book, v.ch, v.vs) ? 'aramaic' : 'hebrew');
    const res = evaluateVerseAtomicClosedPairSwaps(
      { book: v.book, ch: v.ch, vs: v.vs, lang, name: vk },
      v.rows, sources, strongsLexicon,
      { protectedVerseKeys, statusMap, witnessIdx, minCleanWitness: 2 }
    );
    for (const pd of res.pairDecisions) {
      if (pd.decision === 'ACCEPTED_V1_11_ATOMIC_CLOSED_PAIR_SWAP') {
        acceptedPairs.push(pd);
        acceptedByLang[lang]++;
        touchedVerses.add(vk);
      } else {
        deferredByReason[pd.decision] = (deferredByReason[pd.decision] || 0) + 1;
      }
    }
  }

  // Freeze candidate manifest BEFORE applying to isolated DB
  const candLines = acceptedPairs.map(p => JSON.stringify({
    vk: p.vk, lang: p.lang, decision: p.decision,
    A: { id: p.A.id, arPos: p.A.arPos, arWord: p.A.arWord, strongsId: p.A.before.strongsId, wFrom: p.A.before.origPos, wTo: p.A.after.origPos, cleanWitnessCount: p.A.cleanWitnessCount, sourceWitness: p.A.sourceWitness },
    B: { id: p.B.id, arPos: p.B.arPos, arWord: p.B.arWord, strongsId: p.B.before.strongsId, wFrom: p.B.before.origPos, wTo: p.B.after.origPos, cleanWitnessCount: p.B.cleanWitnessCount, sourceWitness: p.B.sourceWitness }
  }));
  fs.writeFileSync(frozenCandPath, candLines.join('\n') + (candLines.length ? '\n' : ''), 'utf8');
  const frozenCandSha = sha256File(frozenCandPath);

  // Copy untouched v391 DB to isolated DB and apply atomic swap SQL
  fs.copyFileSync(prodDb, outDb);
  const sqlLines = ['BEGIN TRANSACTION;'];
  const diffLines = [];
  for (const p of acceptedPairs) {
    for (const s of buildUpdateSqlForRow(p.A)) sqlLines.push(s);
    for (const s of buildUpdateSqlForRow(p.B)) sqlLines.push(s);
    for (const side of [p.A, p.B]) {
      diffLines.push(JSON.stringify({
        vk: p.vk, lang: p.lang, decision: p.decision,
        id: side.id, arPos: side.arPos, arWord: side.arWord,
        cleanWitnessCount: side.cleanWitnessCount,
        before: side.before, after: side.after, sourceWitness: side.sourceWitness
      }));
    }
  }
  sqlLines.push('COMMIT;');
  fs.writeFileSync(tmpSqlPath, sqlLines.join('\n') + '\n', 'utf8');
  execFileSync(sqlitePath, [outDb], { input: `.read ${tmpSqlPath.replace(/\\/g, '/')}\n`, encoding: 'utf8' });
  try { fs.unlinkSync(tmpSqlPath); } catch (_) {}

  fs.writeFileSync(diffPath, diffLines.join('\n') + (diffLines.length ? '\n' : ''), 'utf8');
  const diffSha = sha256File(diffPath);
  const postProtFp = computeProtectedRegistryFingerprint(outDb, protectedVerseKeys);
  const prodPostSha = sha256File(prodDb);
  if (prodPostSha !== baseSha) throw new Error('FATAL: Production DB v391 was mutated!');
  if (postProtFp.sha256 !== preProtFp.sha256) throw new Error('FATAL: Protected 92 adjudicated verses mutated!');

  // Check 0 multiple primary WMS
  const multiPrimCnt = parseInt(execFileSync(sqlitePath, [
    outDb,
    `SELECT COUNT(*) FROM (SELECT mapping_id FROM word_mapping_strongs WHERE link_role='primary' GROUP BY mapping_id HAVING COUNT(*) > 1);`
  ], { encoding: 'utf8' }).trim(), 10);

  const summary = {
    engine: 'Engine v1.11.3 (Atomic Closed-Pair Swap)',
    baseDbVersion: 'v391',
    baseDbSha256: baseSha,
    isolatedDbPath: 'scratch/isolated_full_66books_engine_v1_11.db',
    isolatedDbSha256: sha256File(outDb),
    frozenCandidateManifestSha256: frozenCandSha,
    diffLogSha256: diffSha,
    acceptedPairs: acceptedPairs.length,
    acceptedRecords: acceptedPairs.length * 2,
    touchedVerses: touchedVerses.size,
    acceptedPairsByLang: acceptedByLang,
    deferredPairsByReason: deferredByReason,
    protectedRegistry92VersesIdentical: postProtFp.sha256 === preProtFp.sha256,
    protectedRegistrySha256: postProtFp.sha256,
    multiPrimaryWmsCount: multiPrimCnt,
    elapsedMs: Date.now() - t0
  };
  fs.writeFileSync(summaryPath, JSON.stringify(summary, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify(summary, null, 2));
}

module.exports = {
  evaluateVerseAtomicClosedPairSwaps,
  applyAtomicSwapsToIsolatedDb,
  getSqlitePath,
  oshbHeadMatchesStrongs,
  buildCleanCorpusWitnessIndex,
  checkFullContextualGuards,
  isArabicDemonstrative,
  isArabicQuantifierKull
};
