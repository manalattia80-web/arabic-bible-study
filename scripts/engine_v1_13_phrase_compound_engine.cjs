/**
 * scripts/engine_v1_13_phrase_compound_engine.cjs
 *
 * Engine v1.13: Phrase-Level & Compound-Unit Alignment Engine + Post-Link Morphology Derivation
 *
 * Strictly Arabic-meaning & context-first (never relies blindly on corpus witness counts):
 *   - Rule V13-A (TWO_AR_TO_ONE_HEB_COMPOUND):
 *     Two adjacent Arabic words (preposition + noun, e.g., «فِي الصَّبَاحِ») mapped atomically
 *     to one compound Hebrew OSHB token (e.g., בַּבֹּקֶר, b/1242, HRd/Ncmsa), where:
 *       * The Arabic noun is already 4-axis CLEAN at wN (indisputably establishing the head token).
 *       * The preceding Arabic preposition is currently ALERTED (not clean) and matches the EXACT
 *         OSHB inseparable prefix (b/->H9003, l/->H9005, k/->H9004, m/->H4480) with strict Vav (c/)
 *         parity (if Arabic has leading و/ف, OSHB must have c/ and secondary H9002/וְ/HC is attached;
 *         if Arabic lacks و/ف, OSHB must not have c/).
 *       * Both halves receive relation_type='compound_phrase' and clear Arabic grammar_notes;
 *         the preposition receives its exact OSHB prefix morph segment (HR/HRd/Rd) and morph_pos='preposition'.
 *
 *   - Rule V13-B (GREEK_CONJ_VERB_COMPOUND):
 *     Conjunction-prefixed Arabic narrative verb (e.g., «فَقَالَ», «وَقَالَ», «فَجَاءَ», «وَقَامَ»)
 *     currently mislinked onto bare Greek conjunction (G2532 καί / G1161 δέ) or missing locator:
 *       * Explicit Arabic-verb <-> Greek-lemma semantic map + strict person/number/tense agreement.
 *       * Unoccupied SBLGNT verb token w_v with TR === SBLGNT lemma count parity and strict
 *         clean-anchor monotonicity (prevClean.origPos < w_v < nextClean.origPos).
 *       * Paired unclaimed Greek conjunction w_c (καί/δέ within distance <= 2 of w_v) stored as
 *         secondary component in word_mapping_strongs; ALL morphology derived from SBLGNT after linking.
 *
 *   - Rule V13-C (GREEK_VERB_OBJ_PRONOUN_COMPOUND):
 *     Arabic verb with attached object pronoun suffix (e.g., «رَآهُ», «سَمِعَهُ», «أَرْسَلَهُمْ»)
 *     currently mislinked onto bare conjunction or missing/out-of-range locator:
 *       * Explicit Arabic-verb <-> Greek-lemma semantic map + person/number agreement + explicit
 *         Arabic suffix <-> Greek object pronoun person/number/gender agreement at adjacent w_p = w_v + 1.
 *       * Primary = Greek verb @ w_v (derived morph), Secondary = Greek pronoun @ w_p (+ optional
 *         conjunction @ w_c if و/ف prefixed and unclaimed).
 *
 * Hard Invariants:
 *   - Base v393 DB (074cd32f...) is NEVER modified; runs strictly on isolated copy.
 *   - Protected 92 adjudicated verses (1,477 rows) strictly untouched.
 *   - Zero multiple_primary_components; zero regressions (pa = 0) across all 4 axes.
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
  greekStrongsMatchesLemma,
  deriveCanonicalMorphFields,
  verifyHebrewStrongsAgainstLemma
} = require('./full_66_books_audit_helpers.cjs');
const {
  loadStrongsLexicon,
  canonArabicWord,
  buildAtomicWmsSql
} = require('./whole_verse_general_repair_engine.cjs');
const {
  oshbHeadMatchesStrongs,
  getSqlitePath
} = require('./engine_v1_11_atomic_closed_pair_swap.cjs');
const {
  loadProtectedAdjudicatedVerses,
  computeProtectedRegistryFingerprint
} = require('./protected_adjudicated_registry.cjs');

const ROOT = path.resolve(__dirname, '..');
const BASE_DB = path.join(ROOT, 'mobile/assets/bible_study.db');
const ISO_DB = path.join(ROOT, 'scratch/isolated_full_66books_engine_v1_13.db');
const DIFF_PATH = path.join(ROOT, 'scripts/engine_v1_13_frozen_diff.jsonl');
const SUMMARY_PATH = path.join(ROOT, 'scripts/engine_v1_13_isolated_summary.json');
const CANDIDATES_PATH = path.join(ROOT, 'scripts/engine_v1_13_candidate_inventory.json');

const sqlVal = v => (v === null || v === undefined || v === '') ? 'NULL' : `'${String(v).replace(/'/g, "''")}'`;

// ── V13-A: Strict Arabic Preposition -> Hebrew Inseparable Prefix Map ──
const AR_PREP_TO_HEB_PREFIX = {
  'في':  { prefCode: 'b', strongs: 'H9003', origWord: 'בְּ', arLabel: 'في' },
  'ب':   { prefCode: 'b', strongs: 'H9003', origWord: 'בְּ', arLabel: 'بـ' },
  'ل':   { prefCode: 'l', strongs: 'H9005', origWord: 'לְ', arLabel: 'لـ' },
  'الى': { prefCode: 'l', strongs: 'H9005', origWord: 'לְ', arLabel: 'إلى' },
  'ك':   { prefCode: 'k', strongs: 'H9004', origWord: 'כְּ', arLabel: 'كـ' },
  'مثل': { prefCode: 'k', strongs: 'H9004', origWord: 'כְּ', arLabel: 'مثل' },
  'من':  { prefCode: 'm', strongs: 'H4480', origWord: 'מִן', arLabel: 'من' }
};

function parseArabicPrepWithOptionalConj(rawArWord) {
  const c = canonArabicWord(rawArWord);
  if (!c) return null;
  if (AR_PREP_TO_HEB_PREFIX[c]) {
    return { hasConj: false, conjChar: null, basePrep: c, spec: AR_PREP_TO_HEB_PREFIX[c] };
  }
  if ((c.startsWith('و') || c.startsWith('ف')) && c.length >= 2) {
    const rest = c.slice(1);
    if (AR_PREP_TO_HEB_PREFIX[rest]) {
      return { hasConj: true, conjChar: c[0], basePrep: rest, spec: AR_PREP_TO_HEB_PREFIX[rest] };
    }
  }
  return null;
}

// Extract exact OSHB prefix morph segment for a given prefix code (b/l/k/m)
function extractOshbPrefixMorph(tokLemma, tokMorph, prefCode) {
  const lemmaParts = String(tokLemma || '').split('/');
  const morphParts = String(tokMorph || '').split('/');
  const prefIdx = lemmaParts.indexOf(prefCode);
  if (prefIdx < 0) return null;
  // Determine if OSHB has leading c/ (Vav) before the preposition
  const hasLeadingC = lemmaParts[0] === 'c';
  // Find the R/HR/HRd/Rd segment corresponding to the preposition
  for (let i = 0; i < morphParts.length; i++) {
    const mp = morphParts[i];
    const clean = mp.replace(/^H/, '');
    if (clean === 'R' || clean === 'Rd') {
      // If first segment, keep 'HR' / 'HRd'; if after 'HC/', 'Rd' or 'HR' (normDb='R' matches 'R')
      if (clean === 'Rd') return i === 0 ? 'HRd' : 'Rd';
      return 'HR';
    }
  }
  return null;
}

// ── V13-B & V13-C: Explicit Arabic Verb -> Greek Lemma Semantic Map + Person/Number ──
// Format: stem -> { strongs: [...], person: '3'|'1'|'2', number: 'singular'|'plural', tenseGroup: 'past'|'present' }
const AR_VERB_SEMANTIC_MAP = {
  // Say / Speak
  'قال':     { strongs: ['G3004', 'G2036', 'G5346'], person: '3', number: 'singular', tenseGroup: 'past' },
  'قالت':    { strongs: ['G3004', 'G2036', 'G5346'], person: '3', number: 'singular', tenseGroup: 'past' },
  'قالوا':   { strongs: ['G3004', 'G2036', 'G5346'], person: '3', number: 'plural',   tenseGroup: 'past' },
  'يقول':    { strongs: ['G3004', 'G5346'],          person: '3', number: 'singular', tenseGroup: 'present' },
  'تقول':    { strongs: ['G3004', 'G5346'],          person: '3', number: 'singular', tenseGroup: 'present' },
  'يقولون':  { strongs: ['G3004', 'G5346'],          person: '3', number: 'plural',   tenseGroup: 'present' },
  // Answer
  'اجاب':    { strongs: ['G611'],                    person: '3', number: 'singular', tenseGroup: 'past' },
  'اجابت':   { strongs: ['G611'],                    person: '3', number: 'singular', tenseGroup: 'past' },
  'اجابوا':  { strongs: ['G611'],                    person: '3', number: 'plural',   tenseGroup: 'past' },
  // Come / Approach
  'جاء':     { strongs: ['G2064', 'G4334', 'G2240'], person: '3', number: 'singular', tenseGroup: 'past' },
  'جاءت':    { strongs: ['G2064', 'G4334', 'G2240'], person: '3', number: 'singular', tenseGroup: 'past' },
  'جاءوا':   { strongs: ['G2064', 'G4334', 'G2240'], person: '3', number: 'plural',   tenseGroup: 'past' },
  'اتى':     { strongs: ['G2064', 'G4334', 'G2240'], person: '3', number: 'singular', tenseGroup: 'past' },
  'اتوا':    { strongs: ['G2064', 'G4334', 'G2240'], person: '3', number: 'plural',   tenseGroup: 'past' },
  // Go out / Enter
  'خرج':     { strongs: ['G1831'],                   person: '3', number: 'singular', tenseGroup: 'past' },
  'خرجوا':   { strongs: ['G1831'],                   person: '3', number: 'plural',   tenseGroup: 'past' },
  'دخل':     { strongs: ['G1525'],                   person: '3', number: 'singular', tenseGroup: 'past' },
  'دخلوا':   { strongs: ['G1525'],                   person: '3', number: 'plural',   tenseGroup: 'past' },
  // Rise / Stand up
  'قام':     { strongs: ['G450', 'G1453'],           person: '3', number: 'singular', tenseGroup: 'past' },
  'قامت':    { strongs: ['G450', 'G1453'],           person: '3', number: 'singular', tenseGroup: 'past' },
  'قاموا':   { strongs: ['G450', 'G1453'],           person: '3', number: 'plural',   tenseGroup: 'past' },
  // Go / Depart
  'ذهب':     { strongs: ['G565', 'G4198', 'G5217'],  person: '3', number: 'singular', tenseGroup: 'past' },
  'ذهبوا':   { strongs: ['G565', 'G4198', 'G5217'],  person: '3', number: 'plural',   tenseGroup: 'past' },
  'مضى':     { strongs: ['G565', 'G4198', 'G5217'],  person: '3', number: 'singular', tenseGroup: 'past' },
  'مضوا':    { strongs: ['G565', 'G4198', 'G5217'],  person: '3', number: 'plural',   tenseGroup: 'past' },
  // See / Hear / Take / Send
  'راى':     { strongs: ['G3708', 'G1492', 'G991', 'G2334'], person: '3', number: 'singular', tenseGroup: 'past' },
  'راوا':    { strongs: ['G3708', 'G1492', 'G991', 'G2334'], person: '3', number: 'plural',   tenseGroup: 'past' },
  'سمع':     { strongs: ['G191'],                    person: '3', number: 'singular', tenseGroup: 'past' },
  'سمعوا':   { strongs: ['G191'],                    person: '3', number: 'plural',   tenseGroup: 'past' },
  'اخذ':     { strongs: ['G2983', 'G3880'],          person: '3', number: 'singular', tenseGroup: 'past' },
  'اخذوا':   { strongs: ['G2983', 'G3880'],          person: '3', number: 'plural',   tenseGroup: 'past' },
  'ارسل':    { strongs: ['G649', 'G3992'],           person: '3', number: 'singular', tenseGroup: 'past' },
  'ارسلوا':  { strongs: ['G649', 'G3992'],           person: '3', number: 'plural',   tenseGroup: 'past' }
};

// Explicit Arabic attached object pronoun suffixes -> Greek pronoun constraints
const AR_OBJ_PRONOUN_SUFFIXES = [
  { suf: 'هم', strongs: 'G846', person: '3', number: 'plural',   gender: 'masculine' },
  { suf: 'ها', strongs: 'G846', person: '3', number: 'singular', gender: 'feminine' },
  { suf: 'ه',  strongs: 'G846', person: '3', number: 'singular', gender: 'masculine' },
  { suf: 'كم', strongs: 'G4771', person: '2', number: 'plural',   gender: null },
  { suf: 'نا', strongs: 'G1473', person: '1', number: 'plural',   gender: null },
  { suf: 'ني', strongs: 'G1473', person: '1', number: 'singular', gender: null },
  { suf: 'ك',  strongs: 'G4771', person: '2', number: 'singular', gender: null }
];

function parseArabicConjVerb(rawArWord) {
  const c = canonArabicWord(rawArWord);
  if (!c || c.length < 4) return null;
  if (!c.startsWith('و') && !c.startsWith('ف')) return null;
  const conjChar = c[0];
  const stem = c.slice(1);
  if (AR_VERB_SEMANTIC_MAP[stem]) {
    return { conjChar, stem, verbSpec: AR_VERB_SEMANTIC_MAP[stem], objPron: null };
  }
  // Check stem + attached object pronoun (e.g., فاخذه, ورآه, فسمعهم, فارسلهم)
  for (const p of AR_OBJ_PRONOUN_SUFFIXES) {
    if (stem.endsWith(p.suf) && stem.length > p.suf.length + 2) {
      let base = stem.slice(0, -p.suf.length);
      // Arabic orthography: رأى + ه -> رآه / راه
      if (base === 'را' || base === 'رآ') base = 'راى';
      if (AR_VERB_SEMANTIC_MAP[base]) {
        return { conjChar, stem: base, verbSpec: AR_VERB_SEMANTIC_MAP[base], objPron: p };
      }
    }
  }
  return null;
}

function greekVerbMatchesSpec(tok, verbSpec, strongsLexicon) {
  if (!tok || !String(tok.morph || '').startsWith('V-')) return null;
  const derived = deriveCanonicalMorphFields('greek', tok.morph);
  if (!derived || derived.morphPos !== 'verb') return null;
  // Exclude participles/infinitives for finite Arabic narrative verbs unless participle is NOT matched
  if (derived.morphMood === 'participle' || derived.morphMood === 'infinitive') return null;
  if (derived.morphPerson !== verbSpec.person) return null;
  if (derived.morphNumber !== verbSpec.number) return null;
  // Tense check: Arabic past accepts aorist/imperfect/perfect/pluperfect/historical-present (λέγει in narrative!)
  // Arabic present accepts present/future
  if (verbSpec.tenseGroup === 'present' && derived.morphTense !== 'present' && derived.morphTense !== 'future') return null;
  // Find matching canonical Strong's ID from semantic set
  for (const sid of verbSpec.strongs) {
    if (greekStrongsMatchesLemma(sid, tok.lemma, strongsLexicon)) {
      return { strongsId: sid, derived };
    }
  }
  return null;
}

function greekPronounMatchesSpec(tok, objPron, strongsLexicon) {
  if (!tok || !String(tok.morph || '').startsWith('RP')) return null;
  const derived = deriveCanonicalMorphFields('greek', tok.morph);
  if (!derived || derived.morphPos !== 'pronoun') return null;
  // Object pronouns must be oblique case (accusative, dative, or genitive — never nominative!)
  if (!['accusative', 'dative', 'genitive'].includes(derived.morphCase)) return null;
  if (derived.morphNumber !== objPron.number) return null;
  if (objPron.gender && derived.morphGender && derived.morphGender !== objPron.gender) return null;
  if (!greekStrongsMatchesLemma(objPron.strongs, tok.lemma, strongsLexicon)) return null;
  return { strongsId: objPron.strongs, derived };
}

function evaluateVerseV13(verseMeta, dbRows, sources, strongsLexicon, opts = {}) {
  const { book, ch, vs, lang, name } = verseMeta;
  const protectedVerseKeys = opts.protectedVerseKeys || new Set();
  const statusMap = opts.statusMap || null;
  const vk = `${book}:${ch}:${vs}`;
  const isGreek = lang === 'greek';

  const result = {
    vk, lang, name,
    accepted: [],
    deferred: []
  };

  if (protectedVerseKeys.has(vk)) {
    return result;
  }

  let tokens = null, trTokens = null;
  let bhsCh = ch, bhsVs = vs;
  if (isGreek) {
    tokens = sources.sblByBook[book] ? sources.sblByBook[book].get(`${ch}:${vs}`) : null;
    const trOsis = TR_BOOK_OSIS_MAP[book];
    trTokens = (trOsis && sources.trByOsis) ? (sources.trByOsis.get(`${trOsis}:${ch}:${vs}`) || null) : null;
  } else {
    [bhsCh, bhsVs] = getBhsChapterVerse(book, ch, vs);
    tokens = sources.oshbByBook[book] ? sources.oshbByBook[book].get(`${OT_BOOK_MAP[book]}.${bhsCh}.${bhsVs}`) : null;
  }
  if (!tokens || tokens.length === 0) return result;

  const byOrigPos = new Map();
  const cleanAnchors = [];
  for (const r of dbRows) {
    if (r.origPos !== null && r.origPos !== undefined && r.origPos >= 1 && r.origPos <= tokens.length) {
      if (!byOrigPos.has(r.origPos)) byOrigPos.set(r.origPos, []);
      byOrigPos.get(r.origPos).push(r);
    }
    const isClean = statusMap ? Boolean(statusMap.get(r.id)?.overall) : Boolean(r.verifiedSource && r.origPos && r.origMorph && r.strongsId);
    if (isClean && r.origPos && r.origPos >= 1 && r.origPos <= tokens.length) {
      cleanAnchors.push({ arPos: r.arPos, origPos: r.origPos, id: r.id });
    }
  }
  cleanAnchors.sort((a, b) => a.arPos - b.arPos);

  const claimedTargets = new Set();

  // ── RULE V13-A: Two Arabic Words <-> One Compound Hebrew Token ──
  if (lang === 'hebrew') {
    const allowedPrepRels = new Set(['', 'direct', 'preposition_particle', 'preposition', 'preposition_prefix']);
    const allowedNounRels = new Set(['', 'direct']);

    for (let i = 0; i + 1 < dbRows.length; i++) {
      const rPrep = dbRows[i];
      const rNoun = dbRows[i + 1];
      if (rNoun.arPos !== rPrep.arPos + 1) continue;

      const parsedPrep = parseArabicPrepWithOptionalConj(rPrep.arWord);
      if (!parsedPrep) continue;

      // Require rNoun to have a real Hebrew Strong's ID
      if (!rNoun.strongsId || !/^H\d+/.test(rNoun.strongsId) || /^H900\d$/.test(rNoun.strongsId)) continue;
      if (!rNoun.origPos || rNoun.origPos < 1 || rNoun.origPos > tokens.length) continue;

      const tok = tokens[rNoun.origPos - 1];
      if (!tok) continue;
      const lemmaParts = String(tok.lemma || '').split('/');
      if (!lemmaParts.includes(parsedPrep.spec.prefCode)) continue;
      if (!oshbHeadMatchesStrongs(rNoun.strongsId, tok.lemma)) continue;

      // Now this pair is an ELIGIBLE candidate for V13-A! Check all strict acceptance guards:
      const prepClean = statusMap ? Boolean(statusMap.get(rPrep.id)?.overall) : false;
      const nounClean = statusMap ? Boolean(statusMap.get(rNoun.id)?.overall) : Boolean(rNoun.verifiedSource && rNoun.origPos && rNoun.origMorph && rNoun.strongsId);

      if (prepClean) {
        result.deferred.push({ vk, rule: 'V13-A', arPos: rPrep.arPos, arWord: rPrep.arWord, reason: 'ALREADY_CLEAN' });
        continue;
      }
      if (!nounClean) {
        result.deferred.push({ vk, rule: 'V13-A', arPos: rPrep.arPos, arWord: rPrep.arWord, reason: 'DEFERRED_NOUN_HEAD_NOT_CLEAN' });
        continue;
      }
      if (rPrep.grammarNotes && rPrep.grammarNotes.trim().length > 0) {
        result.deferred.push({ vk, rule: 'V13-A', arPos: rPrep.arPos, arWord: rPrep.arWord, reason: 'DEFERRED_EXISTING_GRAMMAR_NOTE' });
        continue;
      }
      if (rNoun.grammarNotes && rNoun.grammarNotes.trim().length > 0) {
        result.deferred.push({ vk, rule: 'V13-A', arPos: rPrep.arPos, arWord: rPrep.arWord, reason: 'DEFERRED_NOUN_EXISTING_GRAMMAR_NOTE' });
        continue;
      }
      if (!allowedPrepRels.has(rPrep.relationType || '') || !allowedNounRels.has(rNoun.relationType || '')) {
        result.deferred.push({ vk, rule: 'V13-A', arPos: rPrep.arPos, arWord: rPrep.arWord, reason: 'DEFERRED_SPECIAL_RELATION_TYPE' });
        continue;
      }
      if (rPrep.primaryWmsCount > 1 || rNoun.primaryWmsCount > 1) {
        result.deferred.push({ vk, rule: 'V13-A', arPos: rPrep.arPos, arWord: rPrep.arWord, reason: 'DEFERRED_MULTI_PRIMARY_WMS' });
        continue;
      }

      // Strict Vav (c/) parity: Arabic و/ف <-> OSHB c/
      const tokHasVav = lemmaParts[0] === 'c';
      if (parsedPrep.hasConj && !tokHasVav) {
        result.deferred.push({ vk, rule: 'V13-A', arPos: rPrep.arPos, arWord: rPrep.arWord, reason: 'DEFERRED_ARABIC_CONJ_WITHOUT_OSHB_VAV' });
        continue;
      }
      if (!parsedPrep.hasConj && tokHasVav) {
        result.deferred.push({ vk, rule: 'V13-A', arPos: rPrep.arPos, arWord: rPrep.arWord, reason: 'DEFERRED_OSHB_VAV_WITHOUT_ARABIC_CONJ' });
        continue;
      }

      // Strict old-token safety: rPrep must NOT currently point to a DIFFERENT valid OSHB token
      // that genuinely carries the same preposition Strong's (to prevent stealing from a separate preposition)
      if (rPrep.origPos && rPrep.origPos !== rNoun.origPos && rPrep.origPos >= 1 && rPrep.origPos <= tokens.length) {
        const oldTok = tokens[rPrep.origPos - 1];
        if (oldTok && rPrep.strongsId && verifyHebrewStrongsAgainstLemma(rPrep.strongsId, oldTok.lemma, rPrep.origMorph || 'HR')) {
          result.deferred.push({ vk, rule: 'V13-A', arPos: rPrep.arPos, arWord: rPrep.arWord, reason: 'DEFERRED_PREP_HAS_VALID_SEPARATE_TOKEN' });
          continue;
        }
      }

      // No third claimant on wN
      const claimantsOnW = (byOrigPos.get(rNoun.origPos) || []).filter(x => x.id !== rNoun.id && x.id !== rPrep.id);
      if (claimantsOnW.length > 0 || claimedTargets.has(rNoun.origPos)) {
        result.deferred.push({ vk, rule: 'V13-A', arPos: rPrep.arPos, arWord: rPrep.arWord, reason: 'DEFERRED_THIRD_CLAIMANT_ON_TARGET' });
        continue;
      }

      const prefMorph = extractOshbPrefixMorph(tok.lemma, tok.morph, parsedPrep.spec.prefCode);
      if (!prefMorph) {
        result.deferred.push({ vk, rule: 'V13-A', arPos: rPrep.arPos, arWord: rPrep.arWord, reason: 'DEFERRED_UNRECOGNIZED_PREFIX_MORPH' });
        continue;
      }
      if (!verifyHebrewStrongsAgainstLemma(parsedPrep.spec.strongs, tok.lemma, prefMorph)) {
        result.deferred.push({ vk, rule: 'V13-A', arPos: rPrep.arPos, arWord: rPrep.arWord, reason: 'DEFERRED_PREFIX_VERIFY_FAILED' });
        continue;
      }

      // Contextual repeated-occurrence guard (Engine v1.13.1):
      // Passing 4-axis audit on rNoun does NOT prove rNoun points to the RIGHT occurrence when
      // rNoun's Strong's head appears multiple times in the verse (e.g., Jer 32:44, Neh 8:16,
      // Josh 8:22, Ps 114:7). Require strict uniqueness in BOTH OSHB and Arabic rows.
      const oshbHeadOccCount = tokens.filter(t => oshbHeadMatchesStrongs(rNoun.strongsId, t.lemma)).length;
      const arStrongsOccCount = dbRows.filter(x => x.strongsId === rNoun.strongsId).length;
      if (oshbHeadOccCount !== 1 || arStrongsOccCount !== 1) {
        result.deferred.push({ vk, rule: 'V13-A', arPos: rPrep.arPos, arWord: rPrep.arWord, reason: 'DEFERRED_REPEATED_NOUN_HEAD_IN_VERSE' });
        continue;
      }

      // Clean-anchor monotonicity for BOTH sides of the compound unit
      const prevClean = [...cleanAnchors].reverse().find(a => a.arPos < rPrep.arPos);
      const nextClean = cleanAnchors.find(a => a.arPos > rNoun.arPos);
      if ((prevClean && prevClean.origPos >= rNoun.origPos) || (nextClean && nextClean.origPos <= rNoun.origPos)) {
        result.deferred.push({ vk, rule: 'V13-A', arPos: rPrep.arPos, arWord: rPrep.arWord, reason: 'DEFERRED_MONOTONICITY_CROSSING' });
        continue;
      }

      claimedTargets.add(rNoun.origPos);
      const targetLocator = `OSHB:B${book}.C${bhsCh}.V${bhsVs}.w${tok.index}`;
      const prepNote = parsedPrep.hasConj
        ? `وحدة مركبة مشتركة مع «${rNoun.arWord}» (#${rNoun.arPos}) على اللفظ العبري «${tok.text}» (w${tok.index}): البادئة العبرية (${parsedPrep.spec.origWord}) مع واو العطف (וְ / H9002).`
        : `وحدة مركبة مشتركة مع «${rNoun.arWord}» (#${rNoun.arPos}) على اللفظ العبري «${tok.text}» (w${tok.index}): البادئة العبرية المتصلة (${parsedPrep.spec.origWord}).`;
      const nounNote = `وحدة مركبة مشتركة مع حرف الجر السابق «${rPrep.arWord}» (#${rPrep.arPos}) على اللفظ العبري «${tok.text}» (w${tok.index}).`;

      const rawParts = tok.rawParts || [tok.text];
      const prefIdx = lemmaParts.indexOf(parsedPrep.spec.prefCode);
      const actualPrefComp = (prefIdx >= 0 && rawParts[prefIdx]) ? rawParts[prefIdx] : parsedPrep.spec.origWord;
      const actualVavComp = (tokHasVav && rawParts[0]) ? rawParts[0] : 'וְ';
      const prepComponents = [
        { order: 1, role: 'primary', strongsId: parsedPrep.spec.strongs, comp: actualPrefComp, pos: tok.index, morph: prefMorph, morphSource: 'oshb_wlc' }
      ];
      if (parsedPrep.hasConj && tokHasVav) {
        prepComponents.push({ order: 2, role: 'secondary', strongsId: 'H9002', comp: actualVavComp, pos: tok.index, morph: 'HC', morphSource: 'oshb_wlc' });
      }

      result.accepted.push({
        vk, lang: 'hebrew', rule: 'V13-A', kind: 'TWO_AR_TO_ONE_HEB_COMPOUND',
        pairGroupId: `${vk}#${rPrep.arPos}+${rNoun.arPos}`,
        members: [
          {
            role: 'prep_half',
            id: rPrep.id, arPos: rPrep.arPos, arWord: rPrep.arWord,
            before: snapshotRow(rPrep),
            after: {
              strongsId: parsedPrep.spec.strongs,
              origPos: tok.index,
              origWord: parsedPrep.spec.origWord,
              origSurface: tok.text,
              origMorph: prefMorph,
              morphPos: 'preposition',
              morphStem: null, morphTense: null, morphVoice: null, morphMood: null,
              morphPerson: null, morphNumber: null, morphGender: null, morphCase: null,
              verifiedLocator: targetLocator,
              verifiedSource: 'oshb_wlc',
              morphSource: 'oshb_wlc',
              origWordLang: 'hebrew',
              relationType: 'compound_phrase',
              grammarNotes: prepNote
            },
            wmsComponents: prepComponents,
            sourceWitness: { edition: 'oshb_wlc', locator: targetLocator, tokenSurface: tok.text, tokenLemma: tok.lemma, tokenMorph: tok.morph }
          },
          {
            role: 'noun_half',
            id: rNoun.id, arPos: rNoun.arPos, arWord: rNoun.arWord,
            before: snapshotRow(rNoun),
            after: {
              ...snapshotRow(rNoun),
              relationType: 'compound_phrase',
              grammarNotes: nounNote
            },
            wmsComponents: null, // keep existing verified WMS untouched!
            sourceWitness: { edition: 'oshb_wlc', locator: targetLocator, tokenSurface: tok.text, tokenLemma: tok.lemma, tokenMorph: tok.morph }
          }
        ]
      });
    }
  }

  // ── RULE V13-B & V13-C: Greek Conjunction+Verb & Verb+ObjectPronoun ──
  if (isGreek) {
    const allowedGreekRels = new Set(['', 'direct', 'verb_finite', 'verb', 'conjunction']);
    for (const r of dbRows) {
      const parsed = parseArabicConjVerb(r.arWord);
      if (!parsed) continue;

      const isBareConjMislink = (r.strongsId === 'G2532' || r.strongsId === 'G1161');
      const isMissingOrOor = !r.origPos || r.origPos < 1 || r.origPos > tokens.length || !r.verifiedLocator;
      if (!isBareConjMislink && !isMissingOrOor) continue;

      const isClean = statusMap ? Boolean(statusMap.get(r.id)?.overall) : false;
      const ruleName = parsed.objPron ? 'V13-C' : 'V13-B';

      if (r.verifiedSource === 'morphgnt_tr' || r.morphSource === 'morphgnt_tr' || String(r.verifiedLocator || '').startsWith('TR:')) {
        result.deferred.push({ vk, rule: ruleName, arPos: r.arPos, arWord: r.arWord, reason: 'DEFERRED_TR_EDITION_LOCKED' });
        continue;
      }
      if (r.grammarNotes && r.grammarNotes.trim().length > 0) {
        result.deferred.push({ vk, rule: ruleName, arPos: r.arPos, arWord: r.arWord, reason: 'DEFERRED_EXISTING_GRAMMAR_NOTE' });
        continue;
      }
      if (!allowedGreekRels.has(r.relationType || '')) {
        result.deferred.push({ vk, rule: ruleName, arPos: r.arPos, arWord: r.arWord, reason: 'DEFERRED_SPECIAL_RELATION_TYPE' });
        continue;
      }
      if (r.primaryWmsCount > 1) {
        result.deferred.push({ vk, rule: ruleName, arPos: r.arPos, arWord: r.arWord, reason: 'DEFERRED_MULTI_PRIMARY_WMS' });
        continue;
      }

      // Find all SBLGNT verb tokens matching Arabic verb semantics + person/number
      const verbMatches = [];
      for (const tok of tokens) {
        const m = greekVerbMatchesSpec(tok, parsed.verbSpec, strongsLexicon);
        if (m) verbMatches.push({ tok, ...m });
      }
      if (verbMatches.length === 0) {
        result.deferred.push({ vk, rule: ruleName, arPos: r.arPos, arWord: r.arWord, reason: 'DEFERRED_NO_MATCHING_GREEK_VERB' });
        continue;
      }

      // Filter to UNOCCUPIED verb tokens within clean-anchor bracket
      const prevClean = [...cleanAnchors].reverse().find(a => a.arPos < r.arPos);
      const nextClean = cleanAnchors.find(a => a.arPos > r.arPos);
      const freeBracketed = verbMatches.filter(vm => {
        const w = vm.tok.index;
        if (claimedTargets.has(w)) return false;
        const occ = (byOrigPos.get(w) || []).filter(x => x.id !== r.id);
        if (occ.length > 0) return false;
        if (prevClean && w <= prevClean.origPos) return false;
        if (nextClean && w >= nextClean.origPos) return false;
        return true;
      });

      if (freeBracketed.length === 0) {
        result.deferred.push({ vk, rule: ruleName, arPos: r.arPos, arWord: r.arWord, reason: 'DEFERRED_NO_FREE_BRACKETED_VERB' });
        continue;
      }
      if (freeBracketed.length > 1) {
        result.deferred.push({ vk, rule: ruleName, arPos: r.arPos, arWord: r.arWord, reason: 'DEFERRED_MULTIPLE_CANDIDATE_VERBS' });
        continue;
      }

      const chosen = freeBracketed[0];
      const wV = chosen.tok.index;

      // Strict TR === SBLGNT parity on the verb lemma count
      if (trTokens && trTokens.length > 0) {
        const sblVerbCnt = tokens.filter(t => greekStrongsMatchesLemma(chosen.strongsId, t.lemma, strongsLexicon)).length;
        const trVerbCnt = trTokens.filter(t => t.strongsId && t.strongsId.toUpperCase() === chosen.strongsId).length;
        if (trVerbCnt !== sblVerbCnt) {
          result.deferred.push({ vk, rule: ruleName, arPos: r.arPos, arWord: r.arWord, reason: 'DEFERRED_TR_SBLGNT_PARITY_MISMATCH' });
          continue;
        }
      }

      // Find paired unclaimed Greek conjunction IMMEDIATELY ADJACENT to wV:
      // - Proclitic καί (G2532) at wV - 1 (e.g., καὶ λέγει / καὶ εἶπεν)
      // - Postpositive δέ (G1161) at wV + 1 (e.g., εἶπεν δέ / λέγει δέ)
      // Never jump across an intervening word (e.g., ὁ δὲ ἀποκριθεὶς εἶπεν).
      let conjTok = null;
      let conjSid = null;
      const conjCandidates = [
        { pos: wV - 1, expectedSid: 'G2532' },
        { pos: wV + 1, expectedSid: 'G1161' }
      ];
      for (const cand of conjCandidates) {
        if (cand.pos < 1 || cand.pos > tokens.length) continue;
        const ct = tokens[cand.pos - 1];
        if (!ct || !String(ct.morph || '').startsWith('C-')) continue;
        if (!greekStrongsMatchesLemma(cand.expectedSid, ct.lemma, strongsLexicon)) continue;
        const occC = (byOrigPos.get(cand.pos) || []).filter(x => x.id !== r.id);
        if (occC.length > 0 || claimedTargets.has(cand.pos)) continue;
        conjTok = ct;
        conjSid = cand.expectedSid;
        break;
      }
      if (!conjTok) {
        result.deferred.push({ vk, rule: ruleName, arPos: r.arPos, arWord: r.arWord, reason: 'DEFERRED_NO_ADJACENT_UNCLAIMED_CONJUNCTION' });
        continue;
      }

      // If V13-C (attached object pronoun), require adjacent unoccupied pronoun at wV + 1 (or wV - 1)
      let pronMatch = null;
      if (parsed.objPron) {
        for (const pDelta of [1, -1]) {
          const pp = wV + pDelta;
          if (pp < 1 || pp > tokens.length || pp === conjTok.index) continue;
          const occP = (byOrigPos.get(pp) || []).filter(x => x.id !== r.id);
          if (occP.length > 0 || claimedTargets.has(pp)) continue;
          const pm = greekPronounMatchesSpec(tokens[pp - 1], parsed.objPron, strongsLexicon);
          if (pm) {
            pronMatch = { tok: tokens[pp - 1], ...pm };
            break;
          }
        }
        if (!pronMatch) {
          result.deferred.push({ vk, rule: 'V13-C', arPos: r.arPos, arWord: r.arWord, reason: 'DEFERRED_NO_ADJACENT_MATCHING_PRONOUN' });
          continue;
        }
      }

      // All strict guards passed! Claim tokens and build post-link derived record
      claimedTargets.add(wV);
      claimedTargets.add(conjTok.index);
      if (pronMatch) claimedTargets.add(pronMatch.tok.index);

      const targetLocator = `SBLGNT:B${book}.C${ch}.V${vs}.w${wV}`;
      const lexEntry = strongsLexicon.get(chosen.strongsId);
      const targetOrigWord = (lexEntry && lexEntry.word) ? lexEntry.word : chosen.tok.lemma;

      const wmsComponents = [
        { order: 1, role: 'primary', strongsId: chosen.strongsId, comp: chosen.tok.surfaceClean, pos: wV, morph: chosen.tok.morph, morphSource: 'morphgnt_sblgnt' },
        { order: 2, role: 'secondary', strongsId: conjSid, comp: conjTok.surfaceClean, pos: conjTok.index, morph: conjTok.morph, morphSource: 'morphgnt_sblgnt' }
      ];
      let note = `وحدة مركبة: الفعل الرئيسي «${chosen.tok.surfaceClean}» (${chosen.strongsId} @ w${wV}) مع حرف العطف اليوناني «${conjTok.surfaceClean}» (${conjSid} @ w${conjTok.index}) المقابل للسابقة العربية «${parsed.conjChar}ـ».`;
      if (pronMatch) {
        wmsComponents.push({ order: 3, role: 'secondary', strongsId: pronMatch.strongsId, comp: pronMatch.tok.surfaceClean, pos: pronMatch.tok.index, morph: pronMatch.tok.morph, morphSource: 'morphgnt_sblgnt' });
        note = `وحدة مركبة: الفعل الرئيسي «${chosen.tok.surfaceClean}» (${chosen.strongsId} @ w${wV}) مع حرف العطف «${conjTok.surfaceClean}» (${conjSid} @ w${conjTok.index}) وضمير المفعول «${pronMatch.tok.surfaceClean}» (${pronMatch.strongsId} @ w${pronMatch.tok.index}).`;
      }

      result.accepted.push({
        vk, lang: 'greek', rule: ruleName,
        kind: parsed.objPron ? 'GREEK_VERB_OBJ_PRONOUN_COMPOUND' : 'GREEK_CONJ_VERB_COMPOUND',
        pairGroupId: `${vk}#${r.arPos}`,
        members: [
          {
            role: 'compound_verb',
            id: r.id, arPos: r.arPos, arWord: r.arWord,
            before: snapshotRow(r),
            after: {
              strongsId: chosen.strongsId,
              origPos: wV,
              origWord: targetOrigWord,
              origSurface: chosen.tok.surfaceClean,
              origMorph: chosen.tok.morph,
              morphPos: chosen.derived.morphPos,
              morphStem: chosen.derived.morphStem || null,
              morphTense: chosen.derived.morphTense || null,
              morphVoice: chosen.derived.morphVoice || null,
              morphMood: chosen.derived.morphMood || null,
              morphPerson: chosen.derived.morphPerson || null,
              morphNumber: chosen.derived.morphNumber || null,
              morphGender: chosen.derived.morphGender || null,
              morphCase: chosen.derived.morphCase || null,
              verifiedLocator: targetLocator,
              verifiedSource: 'morphgnt_sblgnt',
              morphSource: 'morphgnt_sblgnt',
              origWordLang: 'greek',
              relationType: r.relationType || null,
              grammarNotes: note
            },
            wmsComponents,
            sourceWitness: {
              edition: 'morphgnt_sblgnt',
              locator: targetLocator,
              verbToken: { pos: wV, surface: chosen.tok.surfaceClean, lemma: chosen.tok.lemma, morph: chosen.tok.morph },
              conjToken: { pos: conjTok.index, surface: conjTok.surfaceClean, strongsId: conjSid },
              pronToken: pronMatch ? { pos: pronMatch.tok.index, surface: pronMatch.tok.surfaceClean, strongsId: pronMatch.strongsId } : null
            }
          }
        ]
      });
    }
  }

  return result;
}

function snapshotRow(r) {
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
    grammarNotes: r.grammarNotes || null
  };
}

function buildMemberSql(m) {
  const a = m.after;
  const stmts = [];
  stmts.push(`UPDATE word_mappings SET
    strongs_id = ${sqlVal(a.strongsId)},
    orig_word_position = ${a.origPos},
    orig_word = ${sqlVal(a.origWord)},
    orig_surface = ${sqlVal(a.origSurface)},
    orig_morphology = ${sqlVal(a.origMorph)},
    morph_pos = ${sqlVal(a.morphPos)},
    morph_stem = ${sqlVal(a.morphStem)},
    morph_tense = ${sqlVal(a.morphTense)},
    morph_voice = ${sqlVal(a.morphVoice)},
    morph_mood = ${sqlVal(a.morphMood)},
    morph_person = ${sqlVal(a.morphPerson)},
    morph_number = ${sqlVal(a.morphNumber)},
    morph_gender = ${sqlVal(a.morphGender)},
    morph_case = ${sqlVal(a.morphCase)},
    verified_locator = ${sqlVal(a.verifiedLocator)},
    verified_source = ${sqlVal(a.verifiedSource)},
    morph_source = ${sqlVal(a.morphSource)},
    orig_word_lang = ${sqlVal(a.origWordLang)},
    relation_type = ${sqlVal(a.relationType)},
    grammar_notes = ${sqlVal(a.grammarNotes)}
    WHERE id = ${sqlVal(m.id)};`);

  if (m.wmsComponents && m.wmsComponents.length > 0) {
    stmts.push(`DELETE FROM word_mapping_strongs WHERE mapping_id = ${sqlVal(m.id)};`);
    for (const c of m.wmsComponents) {
      stmts.push(`INSERT INTO word_mapping_strongs (mapping_id, strongs_id, link_order, link_role, orig_component, orig_word_position, orig_morphology, morph_source)
        VALUES (${sqlVal(m.id)}, ${sqlVal(c.strongsId)}, ${c.order}, ${sqlVal(c.role)}, ${sqlVal(c.comp)}, ${c.pos}, ${sqlVal(c.morph)}, ${sqlVal(c.morphSource)});`);
    }
  }
  return stmts.join('\n');
}

function loadAllVerseRows(dbPath) {
  const sqlite = getSqlitePath(ROOT);
  const sql = `
    SELECT v.book_id, v.chapter_num, v.verse_num,
           wm.id, wm.ar_word_position, wm.ar_word, wm.strongs_id,
           wm.orig_word_position, wm.orig_word, wm.orig_surface, wm.orig_morphology,
           wm.morph_pos, wm.morph_stem, wm.morph_tense, wm.morph_voice, wm.morph_mood,
           wm.morph_person, wm.morph_number, wm.morph_gender, wm.morph_case,
           wm.verified_locator, wm.verified_source, wm.morph_source, wm.orig_word_lang,
           wm.relation_type, wm.grammar_notes,
           (SELECT COUNT(*) FROM word_mapping_strongs wms WHERE wms.mapping_id = wm.id AND wms.link_role = 'primary') AS primary_wms_cnt
    FROM word_mappings wm
    JOIN verses v ON v.id = wm.verse_id
    ORDER BY v.book_id, v.chapter_num, v.verse_num, wm.ar_word_position;
  `;
  const raw = execFileSync(sqlite, ['-separator', '\t', dbPath, sql], { maxBuffer: 256 * 1024 * 1024, encoding: 'utf8' });
  const byVerse = new Map();
  for (const line of raw.split(/\r?\n/)) {
    if (!line) continue;
    const p = line.split('\t');
    const vk = `${p[0]}:${p[1]}:${p[2]}`;
    if (!byVerse.has(vk)) byVerse.set(vk, []);
    byVerse.get(vk).push({
      bookId: Number(p[0]), chapterNum: Number(p[1]), verseNum: Number(p[2]),
      id: p[3], arPos: Number(p[4]), arWord: p[5] || '', strongsId: p[6] || '',
      origPos: p[7] === '' ? null : Number(p[7]),
      origWord: p[8] || '', origSurface: p[9] || '', origMorph: p[10] || '',
      morphPos: p[11] || '', morphStem: p[12] || '', morphTense: p[13] || '',
      morphVoice: p[14] || '', morphMood: p[15] || '', morphPerson: p[16] || '',
      morphNumber: p[17] || '', morphGender: p[18] || '', morphCase: p[19] || '',
      verifiedLocator: p[20] || '', verifiedSource: p[21] || '', morphSource: p[22] || '',
      origWordLang: p[23] || '', relationType: p[24] || '', grammarNotes: p[25] || '',
      primaryWmsCount: Number(p[26] || 0)
    });
  }
  return byVerse;
}

function runFullIsolated() {
  const baseSha = crypto.createHash('sha256').update(fs.readFileSync(BASE_DB)).digest('hex');
  console.log(`[Engine v1.13] Base v393 DB SHA-256: ${baseSha}`);
  const protectedVerses = loadProtectedAdjudicatedVerses();
  const protBefore = computeProtectedRegistryFingerprint(BASE_DB, protectedVerses);

  const statusTsv = path.join(ROOT, 'scratch/status_434351_v393_baseline.tsv');
  if (!fs.existsSync(statusTsv)) {
    throw new Error('Missing scratch/status_434351_v393_baseline.tsv — run audit_full_66_books_readonly.cjs with DUMP_STATUS_TSV first.');
  }
  const statusMap = new Map();
  for (const line of fs.readFileSync(statusTsv, 'utf8').trim().split(/\r?\n/)) {
    const f = line.split('\t');
    statusMap.set(f[0], { overall: f[3] === '1', lexical: f[4] === '1' });
  }

  const sources = loadAllSources();
  const lexicon = loadStrongsLexicon(BASE_DB);
  const byVerse = loadAllVerseRows(BASE_DB);

  const acceptedGroups = [];
  const deferralCounts = {};
  const ruleStats = {
    'V13-A': { groups: 0, records: 0, verses: new Set() },
    'V13-B': { groups: 0, records: 0, verses: new Set() },
    'V13-C': { groups: 0, records: 0, verses: new Set() }
  };
  const eligibleVersesAll = new Set();

  for (const [vk, rows] of byVerse.entries()) {
    const first = rows[0];
    const lang = first.bookId <= 39
      ? (isBiblicalAramaicVerse(first.bookId, first.chapterNum, first.verseNum) ? 'aramaic' : 'hebrew')
      : 'greek';
    const res = evaluateVerseV13(
      { book: first.bookId, ch: first.chapterNum, vs: first.verseNum, lang, name: vk },
      rows, sources, lexicon,
      { protectedVerseKeys: protectedVerses, statusMap }
    );
    if (res.accepted.length > 0 || res.deferred.length > 0) {
      eligibleVersesAll.add(vk);
    }
    for (const d of res.deferred) {
      const k = `${d.rule}:${d.reason}`;
      deferralCounts[k] = (deferralCounts[k] || 0) + 1;
    }
    for (const g of res.accepted) {
      acceptedGroups.push(g);
      ruleStats[g.rule].groups++;
      ruleStats[g.rule].records += g.members.length;
      ruleStats[g.rule].verses.add(vk);
    }
  }

  // Write isolated copy and apply atomically
  fs.copyFileSync(BASE_DB, ISO_DB);
  const sqlParts = ['BEGIN TRANSACTION;'];
  const diffLines = [];
  for (const g of acceptedGroups) {
    for (const m of g.members) {
      sqlParts.push(buildMemberSql(m));
      diffLines.push(JSON.stringify({
        vk: g.vk, lang: g.lang, rule: g.rule, kind: g.kind,
        pairGroupId: g.pairGroupId, role: m.role,
        id: m.id, arPos: m.arPos, arWord: m.arWord,
        before: m.before, after: m.after,
        wmsComponents: m.wmsComponents,
        sourceWitness: m.sourceWitness
      }));
    }
  }
  sqlParts.push('COMMIT;');

  const sqlFile = path.join(ROOT, 'scratch/apply_engine_v1_13.sql');
  fs.writeFileSync(sqlFile, sqlParts.join('\n') + '\n', 'utf8');
  const sqlite = getSqlitePath(ROOT);
  execFileSync(sqlite, [ISO_DB, `.read ${sqlFile.replace(/\\/g, '/')}`], { encoding: 'utf8' });

  const diffContent = diffLines.join('\n') + '\n';
  fs.writeFileSync(DIFF_PATH, diffContent, 'utf8');
  const diffSha = crypto.createHash('sha256').update(diffContent).digest('hex');
  const isoSha = crypto.createHash('sha256').update(fs.readFileSync(ISO_DB)).digest('hex');
  const protAfter = computeProtectedRegistryFingerprint(ISO_DB, protectedVerses);
  const baseShaAfter = crypto.createHash('sha256').update(fs.readFileSync(BASE_DB)).digest('hex');

  const multiPrim = Number(execFileSync(sqlite, [ISO_DB, "SELECT COUNT(*) FROM (SELECT mapping_id FROM word_mapping_strongs WHERE link_role='primary' GROUP BY mapping_id HAVING COUNT(*) > 1);"], { encoding: 'utf8' }).trim());

  const isHex64 = s => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s);
  const protectedIdentical =
    isHex64(protBefore.wordMappingsSha256) &&
    isHex64(protAfter.wordMappingsSha256) &&
    isHex64(protBefore.wordMappingStrongsSha256) &&
    isHex64(protAfter.wordMappingStrongsSha256) &&
    protBefore.protectedVerseCount === 92 &&
    protAfter.protectedVerseCount === 92 &&
    protBefore.protectedRowCount === 1477 &&
    protAfter.protectedRowCount === 1477 &&
    protBefore.wordMappingsSha256 === protAfter.wordMappingsSha256 &&
    protBefore.wordMappingStrongsSha256 === protAfter.wordMappingStrongsSha256;
  if (!protectedIdentical) {
    throw new Error(`FATAL: Protected 92-verse registry fingerprint mismatch! before=${JSON.stringify(protBefore)} after=${JSON.stringify(protAfter)}`);
  }

  const summary = {
    engineVersion: 'v1.13.1',
    baseDbSha256: baseSha,
    baseDbUntouched: baseSha === baseShaAfter,
    isolatedDbSha256: isoSha,
    diffLogPath: 'scripts/engine_v1_13_frozen_diff.jsonl',
    diffLogSha256: diffSha,
    totalEligibleVerses: eligibleVersesAll.size,
    totalAcceptedGroups: acceptedGroups.length,
    totalModifiedRecords: diffLines.length,
    totalModifiedVerses: new Set(acceptedGroups.map(g => g.vk)).size,
    byRule: {
      'V13-A': { groups: ruleStats['V13-A'].groups, records: ruleStats['V13-A'].records, verses: ruleStats['V13-A'].verses.size },
      'V13-B': { groups: ruleStats['V13-B'].groups, records: ruleStats['V13-B'].records, verses: ruleStats['V13-B'].verses.size },
      'V13-C': { groups: ruleStats['V13-C'].groups, records: ruleStats['V13-C'].records, verses: ruleStats['V13-C'].verses.size }
    },
    deferralReasons: deferralCounts,
    protectedRegistry92VersesIdentical: protectedIdentical,
    protectedRegistryWordMappingsSha256: protAfter.wordMappingsSha256,
    protectedRegistryWmsSha256: protAfter.wordMappingStrongsSha256,
    protectedRegistryRowCount: protAfter.protectedRowCount,
    multiPrimaryWmsCount: multiPrim
  };

  fs.writeFileSync(SUMMARY_PATH, JSON.stringify(summary, null, 2) + '\n', 'utf8');
  fs.writeFileSync(CANDIDATES_PATH, JSON.stringify({
    eligibleVerses: [...eligibleVersesAll].sort(),
    modifiedVerses: [...new Set(acceptedGroups.map(g => g.vk))].sort(),
    deferralReasons: deferralCounts
  }, null, 2) + '\n', 'utf8');

  console.log(JSON.stringify(summary, null, 2));
}

if (require.main === module) {
  runFullIsolated();
}

module.exports = {
  evaluateVerseV13,
  parseArabicPrepWithOptionalConj,
  parseArabicConjVerb,
  extractOshbPrefixMorph,
  AR_PREP_TO_HEB_PREFIX,
  AR_VERB_SEMANTIC_MAP
};
