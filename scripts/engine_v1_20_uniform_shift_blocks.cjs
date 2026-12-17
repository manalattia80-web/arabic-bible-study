/**
 * scripts/engine_v1_20_uniform_shift_blocks.cjs
 *
 * Engine v1.20: Strict Monotonic Contiguous Uniform-Shift Exact-Triple Blocks
 * (Isolated trial on approved v399 DB: scratch/v399_approved_backup.db)
 *
 * STRICT INVARIANTS:
 *   1. Contiguous Uniform-Shift Block (>= 2 rows, Δ != 0):
 *      Maximal contiguous sub-block of >= 2 alerted non-syntactic rows sharing the
 *      exact same non-zero shift Δ = targetPos - origPos, where EVERY row's full
 *      source triple (strongs_id, normalized orig_surface, exact orig_morphology)
 *      is unique across the entire source verse (matches.length === 1).
 *   2. Full Outside-Block Reservation (Including Alerted/Pending Neighbors):
 *      ALL positions (origPos, locator spans, and ALL word_mapping_strongs positions)
 *      of EVERY row outside the block — including alerted/pending neighbors — are
 *      STRICTLY RESERVED. A neighbor's position is NEVER treated as free because
 *      it failed automated audit. Competing blocks in a verse are BOTH rejected.
 *      Accepted blocks are applied atomically per verse (BEGIN TRANSACTION; ... COMMIT;).
 *   3. Full-Verse Strict Monotonicity & Identity/Content Lock:
 *      Moved blocks NEVER cross clean anchors, fixed/pending neighbors outside the
 *      block, or secondary WMS components. Edition, book/ch/vs, old-locator identity
 *      (validateOldLocatorIdentity), strongs_id, orig_surface, orig_morphology,
 *      orig_word, morph_*, ar_word, relation_type, and grammar_notes are LOCKED.
 *      ONLY orig_word_position, verified_locator, and primary wms.orig_word_position
 *      are updated.
 *   4. Contextual Guards Through v1.19.2 + Outside-Verse Clean Witness:
 *      Every moved row MUST pass checkFullContextualGuards, AR_VALID_CONJ_RE,
 *      AR_PLURAL_REL_RE, HR/Sp* bare-prep / suffix person-number / 2s gender guards,
 *      AND have >= 1 independent clean witness in v399 strictly OUTSIDE the candidate verse.
 *   5. Protected 92 adjudicated verses, TR, OSHB '+' compounds, compound_phrase,
 *      AR_SYNTACTIC, and multi-component WMS are strictly excluded.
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
  verifyHebrewStrongsAgainstLemma,
  greekStrongsMatchesLemma,
  canonHebSurface,
  normGreekWord,
  findOshbCompoundSpanAt
} = require('./full_66_books_audit_helpers.cjs');
const {
  getSqlitePath,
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
  parseLocatorPositions
} = require('./engine_v1_18_strict_monotonic_exact_triple.cjs');
const {
  deriveStrictSliceAMorph,
  parseArabicPrepSuffixPersonNumber,
  checkGreekG5100G5101Guard
} = require('./engine_v1_19_verified_link_morph_and_lemma.cjs');

const AR_VALID_CONJ_RE = /^(?:[وف])?(?:و|ف|ثم|او|ام|بل|لكن|اما|ايضا|كي|لكي|لئلا|حت[ىي]|اذا|اذ|لو|لولا|كما|بينما|لما|انما|حيث|الا|(?:ل|ب)?ان(?:ي|ني|ك|كم|كن|كما|ه|ها|هم|هن|هما|نا)?|لكن(?:ي|ني|ك|كم|كن|كما|ه|ها|هم|هن|هما|نا)?)$/;
const AR_PLURAL_REL_RE = /^(?:[وف])?(?:ب|ل|ك)?(?:الذين|اللذين|اللواتي|اللاتي|اللائي)$/;
// Engine v1.20.1: Standalone Arabic nominative pronouns (incl. circumstantial وَهُوَ / وَهِيَ / وَهُمْ)
// NEVER map to Greek oblique-case personal pronouns (RP in genitive/dative/accusative, e.g. Luke 18:43 #5 وَهُوَ -> αὐτῷ).
const AR_NOMINATIVE_INDEP_PRON_RE = /^(?:[وف])?(?:هو|هي|هم|هن|هما|انا|انت|انتم|انتن|انتما|نحن)$/;

function parseArabic2sDiacritizedGender(rawArWord) {
  const rawClean = String(rawArWord || '').replace(/[.,;:!?«»""''()\[\]—\-،؛؟\u0640]/g, '').trim();
  if (/ك\u0651?\u064E$/.test(rawClean)) return 'masculine';
  if (/ك\u0651?\u0650$/.test(rawClean)) return 'feminine';
  return null;
}

function sha256File(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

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

function normDiacritizedAr(rawArWord) {
  let s = String(rawArWord || '').replace(/[.,;:!?«»""''()\[\]—\-،؛؟\u0640]/g, '').trim();
  s = s.replace(/^[وف][\u064E\u064F\u0650]?/, (m) => (s.length > m.length + 2 ? '' : m));
  return s;
}

/**
 * Build clean-corpus witness index with per-verse counts AND diacritized POS counts
 * so we can strictly exclude the candidate verse itself when verifying an independent witness
 * AND support checkDiacritizedPosConsistency inside checkFullContextualGuards.
 */
function buildOutsideVerseCleanWitnessIndex(dbPath, statusMap, sqlitePath) {
  const tmpSql = path.join(path.dirname(dbPath), '_tmp_v120_witness.sql');
  const tmpOut = path.join(path.dirname(dbPath), '_tmp_v120_witness.tsv');
  fs.writeFileSync(tmpSql,
    `.mode tabs\n.headers off\n.output ${tmpOut.replace(/\\/g, '/')}\n` +
    `SELECT wm.id, vr.book_id, vr.chapter_num, vr.verse_num, wm.strongs_id, wm.ar_word, COALESCE(wm.morph_pos,'') FROM word_mappings wm JOIN verses vr ON wm.verse_id = vr.id WHERE wm.strongs_id IS NOT NULL AND wm.strongs_id != '';\n`,
    'utf8'
  );
  execFileSync(sqlitePath, [dbPath], { input: `.read ${tmpSql.replace(/\\/g, '/')}\n`, maxBuffer: 64 * 1024 * 1024 });
  const pairCount = new Map();
  const pairVerseCount = new Map();
  const diacPosCount = new Map();
  const diacTotalCount = new Map();
  let cleanRowsIndexed = 0;

  for (const line of fs.readFileSync(tmpOut, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    const [id, b, c, v, sid, arWord, morphPos] = line.split('\t');
    const st = statusMap.get(id);
    if (!st || !st.overall) continue;
    cleanRowsIndexed++;
    const vk = `${b}:${c}:${v}`;
    for (const variant of witnessArVariants(arWord)) {
      const k = `${sid}|${variant}`;
      pairCount.set(k, (pairCount.get(k) || 0) + 1);
      const kv = `${k}|${vk}`;
      pairVerseCount.set(kv, (pairVerseCount.get(kv) || 0) + 1);
    }
    const dAr = normDiacritizedAr(arWord);
    if (dAr && morphPos) {
      diacTotalCount.set(dAr, (diacTotalCount.get(dAr) || 0) + 1);
      const pk = `${dAr}|${morphPos}`;
      diacPosCount.set(pk, (diacPosCount.get(pk) || 0) + 1);
    }
  }
  try { fs.unlinkSync(tmpSql); fs.unlinkSync(tmpOut); } catch (_) {}
  return { pairCount, pairVerseCount, diacPosCount, diacTotalCount, cleanRowsIndexed };
}

function getOutsideVerseCleanWitnessCount(witnessIdx, arWord, strongsId, candidateVk) {
  if (!witnessIdx || !witnessIdx.pairCount || !witnessIdx.pairVerseCount) return 0;
  let maxC = 0;
  for (const v of witnessArVariants(arWord)) {
    const k = `${strongsId}|${v}`;
    const total = witnessIdx.pairCount.get(k) || 0;
    const inSameVerse = candidateVk ? (witnessIdx.pairVerseCount.get(`${k}|${candidateVk}`) || 0) : 0;
    const outside = total - inSameVerse;
    if (outside > maxC) maxC = outside;
  }
  return maxC;
}

/**
 * Full contextual guard suite through v1.19.2 + v1.20.1 on a proposed target token.
 */
function checkV120ContextualGuards(r, targetTok, lang, candidateVk, witnessIdx) {
  if (!witnessIdx || !witnessIdx.pairCount || !witnessIdx.pairVerseCount || !witnessIdx.diacTotalCount) {
    return { ok: false, reason: 'DEFERRED_MISSING_WITNESS_INDEX', derived: null, witnessCount: 0 };
  }
  const isGreek = lang === 'greek';
  const derived = deriveStrictSliceAMorph(lang, targetTok.morph, r);
  if (!derived || !derived.morphPos) {
    return { ok: false, reason: 'DEFERRED_MORPH_DERIVATION_FAIL', derived: null, witnessCount: 0 };
  }
  const baseRej = checkFullContextualGuards(r, targetTok, derived, isGreek, witnessIdx);
  if (baseRej) {
    return { ok: false, reason: `DEFERRED_CONTEXTUAL_GUARD:${baseRej}`, derived, witnessCount: 0 };
  }
  if (derived.morphPos === 'conjunction') {
    const arC = canonArabicWord(r.arWord);
    if (!arC || !AR_VALID_CONJ_RE.test(arC)) {
      return { ok: false, reason: `DEFERRED_PURE_CONJ_ON_CONTENT_WORD(ar=${arC})`, derived, witnessCount: 0 };
    }
  }
  const arCleanRel = canonArabicWord(r.arWord);
  if (AR_PLURAL_REL_RE.test(arCleanRel) && derived.morphNumber === 'singular') {
    return { ok: false, reason: `DEFERRED_PLURAL_ARABIC_REL_ON_SINGULAR_SOURCE(ar=${arCleanRel})`, derived, witnessCount: 0 };
  }
  // v1.20.1 Guard: Standalone Arabic nominative pronoun (e.g. وَهُوَ) cannot map to Greek oblique RP (e.g. αὐτῷ dative in Luke 18:43 #5)
  if (isGreek && /^RP\b/.test(targetTok.morph || '') && derived.morphCase && derived.morphCase !== 'nominative') {
    if (AR_NOMINATIVE_INDEP_PRON_RE.test(arCleanRel)) {
      return {
        ok: false,
        reason: `DEFERRED_ARABIC_NOMINATIVE_PRON_ON_OBLIQUE_GREEK_RP(ar=${arCleanRel},case=${derived.morphCase})`,
        derived,
        witnessCount: 0
      };
    }
  }
  // v1.24.1 Guard: Greek G5100 (indefinite τις) vs G5101 (interrogative τίς)
  if (isGreek) {
    const g5100Err = checkGreekG5100G5101Guard(r, targetTok);
    if (g5100Err) return { ok: false, reason: g5100Err, derived, witnessCount: 0 };
  }
  // v1.23 Guard 1: Standalone Arabic nominative personal pronoun (e.g. هُوَ / وَهُوَ) cannot map to Greek definite article (RA, e.g. 1 John 3:11 #3 ἡ, Philemon 1:12 #5 τὰ)
  if (isGreek && /^RA\b/.test(targetTok.morph || '') && AR_NOMINATIVE_INDEP_PRON_RE.test(arCleanRel)) {
    return {
      ok: false,
      reason: `DEFERRED_ARABIC_NOMINATIVE_PRON_ON_GREEK_ARTICLE(ar=${arCleanRel},morph=${targetTok.morph})`,
      derived,
      witnessCount: 0
    };
  }
  // v1.25 Guard: Greek definite article RA (G3588) cannot map to an arbitrary Arabic content noun (e.g. Eph 6:21 #11 "شَيْءٍ" -> ὁ); only substantival relative/demonstrative forms allowed
  if (isGreek && /^RA\b/.test(targetTok.morph || '')) {
    const AR_SUBSTANTIVAL_ARTICLE_RE = /^(?:[وفلبك])?(?:الذي|التي|الذين|اللذين|اللتين|اللاتي|اللواتي|الذان|اللتان|هذا|هذه|هؤلاء|ذلك|تلك|اولئك|من|ما)$/;
    if (!AR_SUBSTANTIVAL_ARTICLE_RE.test(arCleanRel)) {
      return {
        ok: false,
        reason: `DEFERRED_CONTENT_WORD_ON_GREEK_ARTICLE(ar=${arCleanRel},morph=${targetTok.morph})`,
        derived,
        witnessCount: 0
      };
    }
  }
  // v1.27 Guard: Pure Arabic preposition+pronominal-suffix (e.g. لِي / لَكَ / فِيهِ / إِلَيْهِ) cannot map to a source VERB (e.g. Rev 3:17 #10 "لِي" -> G1510 εἶ V- 2PAI-S--)
  if (derived.morphPos === 'verb' && parseArabicPrepSuffixPersonNumber(r.arWord)) {
    return {
      ok: false,
      reason: `DEFERRED_ARABIC_PREP_PRONOUN_ON_VERB(ar=${arCleanRel},morph=${targetTok.morph})`,
      derived,
      witnessCount: 0
    };
  }
  // v1.25.1 Guard 1: Arabic prep+pronominal-suffix person/number MUST agree with Greek personal pronoun RP (e.g. Matt 28:9 #11 "لَكُمَا" 2d vs G846 αὐτοῦ 3s)
  if (isGreek && /^RP\b/.test(targetTok.morph || '')) {
    const arPnGrk = parseArabicPrepSuffixPersonNumber(r.arWord);
    if (arPnGrk) {
      let grkPerson = null;
      if (['G1473', 'G3427', 'G3450', 'G1698', 'G1700', 'G2248', 'G2249', 'G2254', 'G2257'].includes(r.strongsId)) grkPerson = '1';
      else if (['G4771', 'G4671', 'G4674', 'G4675', 'G5209', 'G5210', 'G5213', 'G5216'].includes(r.strongsId)) grkPerson = '2';
      else if (['G846', 'G1438'].includes(r.strongsId)) grkPerson = '3';
      const grkNum = derived.morphNumber || null;
      if ((grkPerson && arPnGrk.person !== grkPerson) ||
          (grkNum === 'singular' && (arPnGrk.number === 'plural' || arPnGrk.number === 'dual')) ||
          (grkNum === 'plural' && arPnGrk.number === 'singular')) {
        return {
          ok: false,
          reason: `DEFERRED_ARABIC_GREEK_RP_PERSON_NUMBER_CONFLICT(ar=${arPnGrk.person}${arPnGrk.number[0]},grk=${grkPerson || '?'}${(grkNum || '?')[0]})`,
          derived,
          witnessCount: 0
        };
      }
    }
  }
  // v1.25.1 Guard 2: Compound Arabic prep+quantifier (e.g. لِكُلِّ / بِكُلِّ) cannot map to a bare preposition (e.g. 2 Cor 9:11 #5 لِكُلِّ -> G1519 εἰς)
  if (derived.morphPos === 'preposition' && !(r.origMorph && /\/Sp\d/.test(r.origMorph))) {
    if (/^(?:[وف])?[بلك]كل$/.test(arCleanRel)) {
      return {
        ok: false,
        reason: `DEFERRED_COMPOUND_ARABIC_PREP_QUANTIFIER_ON_BARE_PREP(ar=${arCleanRel},src=${r.strongsId})`,
        derived,
        witnessCount: 0
      };
    }
  }
  // v1.25.1 Guard 3: Arabic "شَيْءٍ/شَيْئًا" ("thing") cannot map standalone to universal quantifier G3956 (πᾶς) / H3605 (כֹּל) (e.g. 2 Cor 9:11 #4 شَيْءٍ -> πᾶσαν)
  if ((r.strongsId === 'G3956' || r.strongsId === 'H3605') && /^(?:[وفبلك])?شيءا?$/.test(arCleanRel)) {
    return {
      ok: false,
      reason: `DEFERRED_ARABIC_SHAY_ON_UNIVERSAL_QUANTIFIER(ar=${arCleanRel},src=${r.strongsId})`,
      derived,
      witnessCount: 0
    };
  }
  // v1.23 Guard 2: Explicitly diacritized 3ms perfect Arabic verb كَتَبَ ("wrote") cannot map to a source noun (e.g. 2 Sam 11:15 #1 وَكَتَبَ -> H5612 בַּסֵּפֶר)
  const arDiacClean = (r.arWord || '').replace(/[^\u0621-\u065F\u0670]/g, '');
  if (/(?:^|[وف][\u064E\u064F\u0650]?)كَتَبَ$/.test(arDiacClean) && derived.morphPos === 'noun') {
    return {
      ok: false,
      reason: `DEFERRED_DIACRITIZED_VERB_KATABA_ON_NOUN(ar=${arDiacClean},src=${targetTok.morph})`,
      derived,
      witnessCount: 0
    };
  }
  // v1.25.2 Guard: Bare Hebrew direct-object marker H853 (HTo / HC/To, without pronominal suffix /Sp) has no standalone Arabic lexical counterpart (e.g. Gen 30:13 #6, Gen 36:35 #11, Gen 40:23 #7, Lev 8:18 #1, 1Sam 30:18 #4, 1Chr 16:24 #5)
  if (!isGreek && (r.strongsId === 'H853' || /^(?:HC\/)?H?To$/.test(targetTok.morph || '')) && /^(?:HC\/)?H?To$/.test(targetTok.morph || '')) {
    return {
      ok: false,
      reason: `DEFERRED_BARE_HEBREW_DIRECT_OBJECT_MARKER_H853(ar=${arCleanRel},morph=${targetTok.morph})`,
      derived,
      witnessCount: 0
    };
  }
  // v1.19.1 + v1.19.2 + v1.25.1 HR/Sp*, AR/Sp*, and HTo/Sp* pronominal suffix guards (e.g. Gen 40:8 #9 لَهُمَا 3d vs HTo/Sp3ms 3s)
  if (!isGreek && r.origMorph && /\/Sp\d/.test(r.origMorph) && (derived.morphPos === 'preposition' || /^HTo\/Sp\d/.test(r.origMorph))) {
    const arPn = parseArabicPrepSuffixPersonNumber(r.arWord);
    if (!arPn) {
      return {
        ok: false,
        reason: `DEFERRED_BARE_ARABIC_PREP_ON_SUFFIXED_SOURCE(ar=${canonArabicWord(r.arWord)},src=${r.origMorph})`,
        derived,
        witnessCount: 0
      };
    }
    const numConflict =
      (arPn.number === 'singular' && derived.morphNumber === 'plural') ||
      ((arPn.number === 'plural' || arPn.number === 'dual') && derived.morphNumber === 'singular') ||
      (arPn.number !== 'dual' && arPn.number !== derived.morphNumber);
    if (arPn.person !== derived.morphPerson || numConflict) {
      return {
        ok: false,
        reason: `DEFERRED_ARABIC_SOURCE_SUFFIX_CONFLICT(ar=${arPn.person}${arPn.number[0]},src=${derived.morphPerson}${(derived.morphNumber || '?')[0]})`,
        derived,
        witnessCount: 0
      };
    }
    if (derived.morphPerson === '2' && derived.morphNumber === 'singular' && (derived.morphGender === 'masculine' || derived.morphGender === 'feminine')) {
      const ar2sG = parseArabic2sDiacritizedGender(r.arWord);
      if (ar2sG && ar2sG !== derived.morphGender) {
        return {
          ok: false,
          reason: `DEFERRED_ARABIC_2S_GENDER_CONFLICT(ar=${ar2sG},src=${derived.morphGender})`,
          derived,
          witnessCount: 0
        };
      }
    }
  }

  const wCount = getOutsideVerseCleanWitnessCount(witnessIdx, r.arWord, r.strongsId, candidateVk);
  if (wCount < 1) {
    return { ok: false, reason: 'DEFERRED_ZERO_OUTSIDE_VERSE_CLEAN_WITNESS', derived, witnessCount: 0 };
  }

  return { ok: true, reason: null, derived, witnessCount: wCount };
}

/**
 * Pure, testable verse-level evaluator for Engine v1.20:
 * Strict Monotonic Contiguous Uniform-Shift Exact-Triple Blocks.
 */
function evaluateVerseUniformShiftBlocks({
  book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx
}) {
  const vk = `${book}:${ch}:${vs}`;
  if (isProtected) {
    return { acceptedBlocks: [], deferredBlocks: [], moves: [], verseReason: 'DEFERRED_PROTECTED_VERSE' };
  }
  if (!tokens || tokens.length === 0) {
    return { acceptedBlocks: [], deferredBlocks: [], moves: [], verseReason: 'DEFERRED_NO_SOURCE_TOKENS' };
  }

  const isGreek = lang === 'greek';
  const expectedEditionPrefix = isGreek ? 'SBLGNT:' : 'OSHB:';
  const expectedMorphSource = isGreek ? 'morphgnt_sblgnt' : 'oshb_wlc';
  const normSurf = (s) => isGreek ? normGreekWord(s || '') : canonHebSurface(s || '');

  const nonSynt = rows
    .filter(r => !(r.morphPos === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'))))
    .sort((a, b) => a.arPos - b.arPos);

  const alertedAny = nonSynt.some(r => r.st && !r.st.overall);
  if (!alertedAny) {
    return { acceptedBlocks: [], deferredBlocks: [], moves: [], verseReason: 'ALREADY_CLEAN' };
  }

  // Step 1: Precompute unique exact-triple target & shift Δ for every alerted row
  const rowAnalysis = nonSynt.map(r => {
    const isClean = !!(r.st && r.st.overall);
    if (isClean) return { row: r, isClean: true, eligible: false, delta: null, targetTok: null, skipReason: 'CLEAN' };

    if ((r.locator && r.locator.startsWith('TR:')) || r.morphSource === 'morphgnt_tr' || r.verifiedSource === 'morphgnt_tr') {
      return { row: r, isClean: false, eligible: false, delta: null, targetTok: null, skipReason: 'DEFERRED_EDITION_TR_EXCLUDED' };
    }
    if ((r.morphSource && r.morphSource !== expectedMorphSource) || (r.verifiedSource && r.verifiedSource !== expectedMorphSource)) {
      return { row: r, isClean: false, eligible: false, delta: null, targetTok: null, skipReason: 'DEFERRED_EDITION_MISMATCH' };
    }
    if (r.locator && !r.locator.startsWith(expectedEditionPrefix) && /^(OSHB|SBLGNT|TR):/.test(r.locator)) {
      return { row: r, isClean: false, eligible: false, delta: null, targetTok: null, skipReason: 'DEFERRED_EDITION_MISMATCH' };
    }
    if (r.relType === 'compound_phrase') {
      return { row: r, isClean: false, eligible: false, delta: null, targetTok: null, skipReason: 'DEFERRED_COMPOUND_PHRASE' };
    }
    const wms = r.wms || [];
    if (wms.length !== 1 || wms[0].role !== 'primary' || wms[0].strongsId !== r.strongsId) {
      return { row: r, isClean: false, eligible: false, delta: null, targetTok: null, skipReason: 'DEFERRED_MULTI_OR_NON_PRIMARY_WMS' };
    }
    const oldLocErr = validateOldLocatorIdentity(r, { book, ch, vs, bhsCh, bhsVs, isGreek });
    if (oldLocErr) {
      return { row: r, isClean: false, eligible: false, delta: null, targetTok: null, skipReason: `DEFERRED_OLD_LOCATOR_IDENTITY:${oldLocErr}` };
    }
    if (!r.strongsId || !r.origSurface || !r.origMorph) {
      return { row: r, isClean: false, eligible: false, delta: null, targetTok: null, skipReason: 'DEFERRED_INCOMPLETE_TRIPLE' };
    }

    const ns = normSurf(r.origSurface);
    const matches = [];
    for (const t of tokens) {
      if (!isGreek && findOshbCompoundSpanAt(tokens, t.index)) continue;
      const lexOk = isGreek
        ? (t.lemma && greekStrongsMatchesLemma(r.strongsId, t.lemma))
        : (t.lemma && verifyHebrewStrongsAgainstLemma(r.strongsId, t.lemma, r.origMorph));
      if (!lexOk) continue;
      const tSurf = isGreek
        ? normSurf(t.surfaceClean || t.surfaceNorm || t.surfacePunct || t.surface || '')
        : normSurf(t.text || t.surface || '');
      if (tSurf === ns && (t.morph || '') === r.origMorph) {
        matches.push(t);
      }
    }

    if (matches.length === 0) {
      return { row: r, isClean: false, eligible: false, delta: null, targetTok: null, skipReason: 'DEFERRED_NO_EXACT_TRIPLE_MATCH' };
    }
    if (matches.length > 1) {
      return { row: r, isClean: false, eligible: false, delta: null, targetTok: null, skipReason: 'DEFERRED_REPEATED_EXACT_TRIPLE_IN_SOURCE' };
    }
    const targetTok = matches[0];
    const delta = targetTok.index - r.origPos;
    if (delta === 0) {
      return { row: r, isClean: false, eligible: false, delta: 0, targetTok, skipReason: 'DEFERRED_ZERO_SHIFT' };
    }
    return { row: r, isClean: false, eligible: true, delta, targetTok, targetPos: targetTok.index, skipReason: null };
  });

  // Step 2: Partition into maximal contiguous uniform-shift blocks (length >= 2, Δ != 0)
  const rawBlocks = [];
  let curBlock = [];
  for (let i = 0; i < rowAnalysis.length; i++) {
    const item = rowAnalysis[i];
    if (item.eligible) {
      if (curBlock.length === 0 || curBlock[curBlock.length - 1].delta === item.delta) {
        curBlock.push(item);
      } else {
        if (curBlock.length >= 2) rawBlocks.push(curBlock);
        curBlock = [item];
      }
    } else {
      if (curBlock.length >= 2) rawBlocks.push(curBlock);
      curBlock = [];
    }
  }
  if (curBlock.length >= 2) rawBlocks.push(curBlock);

  if (rawBlocks.length === 0) {
    return { acceptedBlocks: [], deferredBlocks: [], moves: [], verseReason: 'NO_UNIFORM_SHIFT_BLOCK' };
  }

  // Step 3: Validate each candidate block individually against ALL outside-block reservations & monotonicity
  const validatedBlocks = [];
  const deferredBlocks = [];

  for (let bi = 0; bi < rawBlocks.length; bi++) {
    const blk = rawBlocks[bi];
    const delta = blk[0].delta;
    const blkIds = new Set(blk.map(x => x.row.id));

    // 3a. Internal bijection & strict monotonicity inside the block
    let internalOrderOk = true;
    const targetSet = new Set();
    for (let k = 0; k < blk.length; k++) {
      targetSet.add(blk[k].targetPos);
      if (k > 0 && blk[k].targetPos <= blk[k - 1].targetPos) {
        internalOrderOk = false;
      }
    }
    if (targetSet.size !== blk.length) {
      deferredBlocks.push({ blockIndex: bi, delta, length: blk.length, reason: 'DEFERRED_BLOCK_INTERNAL_COLLISION', rowIds: [...blkIds] });
      continue;
    }
    if (!internalOrderOk) {
      deferredBlocks.push({ blockIndex: bi, delta, length: blk.length, reason: 'DEFERRED_BLOCK_INTERNAL_NON_MONOTONIC', rowIds: [...blkIds] });
      continue;
    }

    // 3b. Reserve ALL positions of ALL rows outside this block — INCLUDING alerted/pending neighbors
    // AND real word_mapping_strongs components even on AR_SYNTACTIC rows (e.g. Luke 23:43 #3 يَسُوعُ: G2424@w3),
    // while ignoring dummy Arabic-position numbers in AR_SYNTACTIC:B..wN locators!
    const outsideOccupied = new Set();
    const outsideSpans = [];
    for (const r of rows) {
      if (blkIds.has(r.id)) continue;
      const isSynt = r.morphPos === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'));
      let posArr;
      if (isSynt) {
        const realWmsPos = new Set();
        for (const c of (r.wms || [])) {
          if (c.origPos && c.origPos > 0 && c.strongsId && /^[HG]\d+/.test(c.strongsId)) {
            realWmsPos.add(c.origPos);
          }
        }
        posArr = [...realWmsPos].sort((a, b) => a - b);
      } else {
        posArr = parseLocatorPositions(r.locator, r.origPos, r.wms);
      }
      for (const p of posArr) outsideOccupied.add(p);
      if (posArr.length > 0) {
        outsideSpans.push({
          id: r.id,
          arPos: r.arPos,
          minPos: posArr[0],
          maxPos: posArr[posArr.length - 1],
          isClean: !!(r.st && r.st.overall)
        });
      }
    }

    let collisionReason = null;
    for (const item of blk) {
      if (outsideOccupied.has(item.targetPos)) {
        collisionReason = `DEFERRED_TARGET_OCCUPIED_BY_OUTSIDE_ROW_OR_WMS(row=#${item.row.arPos}->w${item.targetPos})`;
        break;
      }
    }
    if (collisionReason) {
      deferredBlocks.push({ blockIndex: bi, delta, length: blk.length, reason: collisionReason, rowIds: [...blkIds] });
      continue;
    }

    // 3c. Full-verse strict monotonicity against ALL outside rows (clean anchors + alerted/pending neighbors + secondary WMS spans)
    let crossingReason = null;
    for (const item of blk) {
      for (const o of outsideSpans) {
        if (o.arPos < item.row.arPos && o.maxPos >= item.targetPos) {
          crossingReason = `DEFERRED_CROSSES_OUTSIDE_NEIGHBOR(moved=#${item.row.arPos}->w${item.targetPos},outside=#${o.arPos}@w${o.maxPos},clean=${o.isClean})`;
          break;
        }
        if (o.arPos > item.row.arPos && o.minPos <= item.targetPos) {
          crossingReason = `DEFERRED_CROSSES_OUTSIDE_NEIGHBOR(moved=#${item.row.arPos}->w${item.targetPos},outside=#${o.arPos}@w${o.minPos},clean=${o.isClean})`;
          break;
        }
      }
      if (crossingReason) break;
    }
    if (crossingReason) {
      deferredBlocks.push({ blockIndex: bi, delta, length: blk.length, reason: crossingReason, rowIds: [...blkIds] });
      continue;
    }

    // 3d. Contextual guards through v1.19.2 + outside-verse clean witness for EVERY row in the block
    let ctxReason = null;
    const blockMoves = [];
    for (const item of blk) {
      const r = item.row;
      const g = checkV120ContextualGuards(r, item.targetTok, lang, vk, witnessIdx);
      if (!g.ok) {
        ctxReason = g.reason;
        break;
      }
      const newLocator = isGreek
        ? `SBLGNT:B${book}.C${ch}.V${vs}.w${item.targetPos}`
        : `OSHB:B${book}.C${bhsCh}.V${bhsVs}.w${item.targetPos}`;
      blockMoves.push({
        id: r.id,
        arPos: r.arPos,
        arWord: r.arWord,
        strongsId: r.strongsId,
        origSurface: r.origSurface,
        origMorph: r.origMorph,
        fromPos: r.origPos,
        toPos: item.targetPos,
        delta,
        blockLength: blk.length,
        fromLocator: r.locator,
        toLocator: newLocator,
        wmsPrimaryId: r.wms[0].id,
        outsideVerseCleanWitnessCount: g.witnessCount
      });
    }
    if (ctxReason) {
      deferredBlocks.push({ blockIndex: bi, delta, length: blk.length, reason: ctxReason, rowIds: [...blkIds] });
      continue;
    }

    validatedBlocks.push({ blockIndex: bi, delta, length: blk.length, moves: blockMoves, rowIds: [...blkIds], targetSet });
  }

  // Step 4: Inter-block competition & joint monotonicity check within the verse
  // If two validated blocks compete for any target position or cross each other, reject BOTH!
  const rejectedIdx = new Set();
  for (let i = 0; i < validatedBlocks.length; i++) {
    for (let j = i + 1; j < validatedBlocks.length; j++) {
      const bi = validatedBlocks[i];
      const bj = validatedBlocks[j];
      let conflict = false;
      for (const p of bi.targetSet) {
        if (bj.targetSet.has(p)) { conflict = true; break; }
      }
      if (!conflict) {
        const biMaxTarget = Math.max(...bi.moves.map(m => m.toPos));
        const bjMinTarget = Math.min(...bj.moves.map(m => m.toPos));
        if (biMaxTarget >= bjMinTarget) conflict = true;
      }
      if (conflict) {
        rejectedIdx.add(i);
        rejectedIdx.add(j);
      }
    }
  }

  const acceptedBlocks = [];
  const allMoves = [];
  for (let i = 0; i < validatedBlocks.length; i++) {
    const vb = validatedBlocks[i];
    if (rejectedIdx.has(i)) {
      deferredBlocks.push({
        blockIndex: vb.blockIndex,
        delta: vb.delta,
        length: vb.length,
        reason: 'DEFERRED_COMPETING_BLOCKS_IN_VERSE',
        rowIds: vb.rowIds
      });
    } else {
      acceptedBlocks.push(vb);
      for (const m of vb.moves) allMoves.push(m);
    }
  }

  return {
    acceptedBlocks,
    deferredBlocks,
    moves: allMoves,
    verseReason: acceptedBlocks.length > 0 ? 'ACCEPTED' : 'ALL_BLOCKS_DEFERRED'
  };
}

function runIsolatedV120() {
  const t0 = Date.now();
  const ROOT = path.resolve(__dirname, '..');
  const BASE_DB = path.join(ROOT, 'scratch/v399_approved_backup.db');
  const OUT_DB = path.join(ROOT, 'scratch/isolated_v1_20_alone.db');
  const STATUS_DUMP = path.join(ROOT, 'scratch/combined_v399_candidate_status.tsv');
  const AUDITOR = path.join(ROOT, 'scripts/audit_full_66_books_readonly.cjs');
  const DIFF_PATH = path.join(ROOT, 'scripts/engine_v1_20_frozen_diff.jsonl');
  const SUMMARY_PATH = path.join(ROOT, 'scripts/engine_v1_20_summary.json');
  const sqlitePath = getSqlitePath(ROOT);

  if (!fs.existsSync(BASE_DB)) throw new Error(`Missing base DB: ${BASE_DB}`);
  const baseSha = sha256File(BASE_DB);
  fs.copyFileSync(BASE_DB, OUT_DB);

  if (!fs.existsSync(STATUS_DUMP)) {
    console.log('Generating v399 baseline status dump...');
    execFileSync(process.execPath, [AUDITOR, '--dump-status', STATUS_DUMP], {
      env: { ...process.env, AUDIT_DB_PATH: BASE_DB },
      maxBuffer: 64 * 1024 * 1024
    });
  }

  const statusMap = new Map();
  for (const l of fs.readFileSync(STATUS_DUMP, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const [id, , , overall, lex, surf, morph, loc] = l.split('\t');
    statusMap.set(id, {
      overall: overall === '1',
      lexical: lex === '1',
      lemmaSurface: surf === '1',
      morphology: morph === '1',
      sourceLocator: loc === '1'
    });
  }

  console.log('Loading sources, protected registry, and outside-verse v399 clean witness index...');
  const sources = loadAllSources();
  const protectedSet = loadProtectedAdjudicatedVerses();
  const preProtectedFp = computeProtectedRegistryFingerprint(BASE_DB, protectedSet);
  const witnessIdx = buildOutsideVerseCleanWitnessIndex(BASE_DB, statusMap, sqlitePath);
  console.log(`Indexed ${witnessIdx.cleanRowsIndexed} clean v399 rows for outside-verse witness lookup.`);

  // Load all word_mappings and word_mapping_strongs from BASE_DB
  const tmpSql = path.join(ROOT, 'scratch/_tmp_v120_load.sql');
  const tmpWm = path.join(ROOT, 'scratch/_tmp_v120_wm.tsv');
  const tmpWms = path.join(ROOT, 'scratch/_tmp_v120_wms.tsv');
  fs.writeFileSync(tmpSql,
    `.mode tabs\n.headers off\n` +
    `.output ${tmpWm.replace(/\\/g, '/')}\n` +
    `SELECT wm.id, vr.book_id, vr.chapter_num, vr.verse_num, wm.ar_word_position, wm.ar_word, COALESCE(wm.orig_word_position,''), COALESCE(wm.strongs_id,''), COALESCE(wm.orig_surface,''), COALESCE(wm.orig_morphology,''), COALESCE(wm.morph_pos,''), COALESCE(wm.verified_locator,''), COALESCE(wm.morph_source,''), COALESCE(wm.verified_source,''), COALESCE(wm.relation_type,''), COALESCE(wm.orig_word_lang,'') FROM verses vr JOIN word_mappings wm ON wm.verse_id = vr.id ORDER BY vr.book_id, vr.chapter_num, vr.verse_num, wm.ar_word_position;\n` +
    `.output ${tmpWms.replace(/\\/g, '/')}\n` +
    `SELECT rowid, mapping_id, COALESCE(strongs_id,''), COALESCE(orig_word_position,''), COALESCE(link_role,''), COALESCE(link_order,'') FROM word_mapping_strongs ORDER BY mapping_id, link_order;\n`,
    'utf8'
  );
  execFileSync(sqlitePath, [BASE_DB], { input: `.read ${tmpSql.replace(/\\/g, '/')}\n`, maxBuffer: 64 * 1024 * 1024 });

  const wmsByWm = new Map();
  for (const l of fs.readFileSync(tmpWms, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const [rid, wmId, sid, pos, role, ord] = l.split('\t');
    if (!wmsByWm.has(wmId)) wmsByWm.set(wmId, []);
    wmsByWm.get(wmId).push({
      id: parseInt(rid, 10),
      strongsId: sid,
      origPos: pos ? parseInt(pos, 10) : null,
      role,
      linkOrder: parseInt(ord, 10)
    });
  }

  const verses = new Map();
  for (const l of fs.readFileSync(tmpWm, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const [id, b, c, v, arPos, arWord, origPos, sid, origSurf, origMorph, morphPos, loc, morphSrc, verSrc, relType, langCol] = l.split('\t');
    const vk = `${b}:${c}:${v}`;
    if (!verses.has(vk)) verses.set(vk, { book: +b, ch: +c, vs: +v, rows: [] });
    verses.get(vk).rows.push({
      id,
      book: +b,
      ch: +c,
      vs: +v,
      arPos: +arPos,
      arWord,
      origPos: origPos ? +origPos : null,
      strongsId: sid || null,
      origSurface: origSurf || null,
      origMorph: origMorph || null,
      morphPos: morphPos || null,
      locator: loc || null,
      morphSource: morphSrc || null,
      verifiedSource: verSrc || null,
      relType: relType || null,
      origWordLang: langCol || null,
      wms: wmsByWm.get(id) || [],
      st: statusMap.get(id) || null
    });
  }
  try { fs.unlinkSync(tmpSql); fs.unlinkSync(tmpWm); fs.unlinkSync(tmpWms); } catch (_) {}

  const stats = {
    totalVersesScanned: 0,
    versesWithCandidateBlocks: 0,
    candidateBlocksTotal: 0,
    candidateRowsTotal: 0,
    acceptedVerses: 0,
    acceptedBlocks: 0,
    acceptedRows: 0,
    deferredBlocks: 0,
    deferredRows: 0,
    deferredReasons: {},
    byLang: {
      hebrew: { candidateBlocks: 0, candidateRows: 0, acceptedBlocks: 0, acceptedRows: 0, acceptedVerses: 0, deferredBlocks: 0, deferredRows: 0 },
      aramaic: { candidateBlocks: 0, candidateRows: 0, acceptedBlocks: 0, acceptedRows: 0, acceptedVerses: 0, deferredBlocks: 0, deferredRows: 0 },
      greek: { candidateBlocks: 0, candidateRows: 0, acceptedBlocks: 0, acceptedRows: 0, acceptedVerses: 0, deferredBlocks: 0, deferredRows: 0 }
    },
    acceptedByBlockLength: {},
    acceptedByDelta: {},
    candidateByBlockLength: {},
    candidateByDelta: {}
  };

  const diffRecords = [];
  const sqlStmts = [];

  for (const [vk, vdata] of verses.entries()) {
    stats.totalVersesScanned++;
    const { book, ch, vs, rows } = vdata;
    const isGreek = book >= 40;
    const lang = isGreek ? 'greek' : (isBiblicalAramaicVerse(book, ch, vs) ? 'aramaic' : 'hebrew');

    let tokens = null;
    let bhsCh = ch, bhsVs = vs;
    if (isGreek) {
      tokens = sources.sblByBook[book] ? sources.sblByBook[book].get(`${ch}:${vs}`) : null;
    } else {
      [bhsCh, bhsVs] = getBhsChapterVerse(book, ch, vs);
      const osis = `${OT_BOOK_MAP[book]}.${bhsCh}.${bhsVs}`;
      tokens = sources.oshbByBook[book] ? sources.oshbByBook[book].get(osis) : null;
    }

    const res = evaluateVerseUniformShiftBlocks({
      book, ch, vs, bhsCh, bhsVs, lang, tokens, rows,
      isProtected: protectedSet.has(vk),
      witnessIdx
    });

    const totalBlks = res.acceptedBlocks.length + res.deferredBlocks.length;
    if (totalBlks === 0) continue;

    stats.versesWithCandidateBlocks++;
    for (const b of res.acceptedBlocks) {
      stats.candidateBlocksTotal++;
      stats.candidateRowsTotal += b.length;
      stats.byLang[lang].candidateBlocks++;
      stats.byLang[lang].candidateRows += b.length;
      stats.candidateByBlockLength[String(b.length)] = (stats.candidateByBlockLength[String(b.length)] || 0) + 1;
      stats.candidateByDelta[String(b.delta)] = (stats.candidateByDelta[String(b.delta)] || 0) + 1;

      stats.acceptedBlocks++;
      stats.acceptedRows += b.length;
      stats.byLang[lang].acceptedBlocks++;
      stats.byLang[lang].acceptedRows += b.length;
      stats.acceptedByBlockLength[String(b.length)] = (stats.acceptedByBlockLength[String(b.length)] || 0) + 1;
      stats.acceptedByDelta[String(b.delta)] = (stats.acceptedByDelta[String(b.delta)] || 0) + 1;
    }
    for (const d of res.deferredBlocks) {
      stats.candidateBlocksTotal++;
      stats.candidateRowsTotal += d.length;
      stats.byLang[lang].candidateBlocks++;
      stats.byLang[lang].candidateRows += d.length;
      stats.candidateByBlockLength[String(d.length)] = (stats.candidateByBlockLength[String(d.length)] || 0) + 1;
      stats.candidateByDelta[String(d.delta)] = (stats.candidateByDelta[String(d.delta)] || 0) + 1;

      stats.deferredBlocks++;
      stats.deferredRows += d.length;
      stats.byLang[lang].deferredBlocks++;
      stats.byLang[lang].deferredRows += d.length;
      const reasonBucket = d.reason.split('(')[0];
      stats.deferredReasons[reasonBucket] = (stats.deferredReasons[reasonBucket] || 0) + 1;
    }

    if (res.moves.length > 0) {
      stats.acceptedVerses++;
      stats.byLang[lang].acceptedVerses++;
      sqlStmts.push('BEGIN TRANSACTION;');
      for (const m of res.moves) {
        const escLoc = m.toLocator.replace(/'/g, "''");
        const escId = m.id.replace(/'/g, "''");
        sqlStmts.push(`UPDATE word_mappings SET orig_word_position = ${m.toPos}, verified_locator = '${escLoc}' WHERE id = '${escId}';`);
        sqlStmts.push(`UPDATE word_mapping_strongs SET orig_word_position = ${m.toPos} WHERE rowid = ${m.wmsPrimaryId} AND mapping_id = '${escId}' AND link_role = 'primary';`);
        diffRecords.push({
          vk, book, ch, vs, lang,
          id: m.id,
          arPos: m.arPos,
          arWord: m.arWord,
          strongsId: m.strongsId,
          origSurface: m.origSurface,
          origMorph: m.origMorph,
          delta: m.delta,
          blockLength: m.blockLength,
          outsideVerseCleanWitnessCount: m.outsideVerseCleanWitnessCount,
          wmsPrimaryId: m.wmsPrimaryId,
          before: { orig_word_position: m.fromPos, verified_locator: m.fromLocator },
          after: { orig_word_position: m.toPos, verified_locator: m.toLocator }
        });
      }
      sqlStmts.push('COMMIT;');
    }
  }

  // Write frozen diff BEFORE applying to isolated DB
  fs.writeFileSync(DIFF_PATH, diffRecords.map(r => JSON.stringify(r)).join('\n') + (diffRecords.length ? '\n' : ''), 'utf8');
  const diffSha = sha256File(DIFF_PATH);

  // Apply atomically per verse to isolated copy
  if (sqlStmts.length > 0) {
    const applySql = path.join(ROOT, 'scratch/_tmp_v120_apply.sql');
    fs.writeFileSync(applySql, sqlStmts.join('\n') + '\n', 'utf8');
    execFileSync(sqlitePath, [OUT_DB], { input: `.read ${applySql.replace(/\\/g, '/')}\n`, maxBuffer: 64 * 1024 * 1024 });
    try { fs.unlinkSync(applySql); } catch (_) {}
  }

  const postProtectedFp = computeProtectedRegistryFingerprint(OUT_DB, protectedSet);
  const protectedCheck = verifyProtectedFingerprintsEqual(preProtectedFp, postProtectedFp);
  const baseShaAfter = sha256File(BASE_DB);
  if (baseShaAfter !== baseSha) throw new Error('BASE_DB_MUTATED!');
  const outSha = sha256File(OUT_DB);

  const summary = {
    engine: 'Engine v1.20.1 — Strict Monotonic Contiguous Uniform-Shift Exact-Triple Blocks',
    generatedAt: new Date().toISOString(),
    elapsedMs: Date.now() - t0,
    baseDb: 'scratch/v399_approved_backup.db',
    baseDbSha256: baseSha,
    isolatedOutDb: 'scratch/isolated_v1_20_alone.db',
    isolatedOutDbSha256: outSha,
    frozenDiffPath: 'scripts/engine_v1_20_frozen_diff.jsonl',
    frozenDiffSha256: diffSha,
    protectedFingerprints: protectedCheck,
    stats
  };
  fs.writeFileSync(SUMMARY_PATH, JSON.stringify(summary, null, 2), 'utf8');

  console.log('\n=== ENGINE v1.20 ISOLATED TRIAL SUMMARY ===');
  console.log(`Candidate blocks: ${stats.candidateBlocksTotal} (${stats.candidateRowsTotal} rows across ${stats.versesWithCandidateBlocks} verses)`);
  console.log(`Accepted blocks : ${stats.acceptedBlocks} (${stats.acceptedRows} rows across ${stats.acceptedVerses} verses)`);
  console.log(`Deferred blocks : ${stats.deferredBlocks} (${stats.deferredRows} rows)`);
  console.log('By language     :', JSON.stringify(stats.byLang));
  console.log('Accepted by len :', JSON.stringify(stats.acceptedByBlockLength));
  console.log('Accepted by Δ   :', JSON.stringify(stats.acceptedByDelta));
  console.log('Deferred reasons:', JSON.stringify(stats.deferredReasons));
  console.log(`Frozen diff SHA : ${diffSha}`);
  console.log(`Protected FPs   : wordMappings=${protectedCheck.wordMappingsSha256.slice(0, 12)}... wms=${protectedCheck.wordMappingStrongsSha256.slice(0, 12)}... (identical=${protectedCheck.identical})`);
  console.log(`Elapsed         : ${summary.elapsedMs}ms`);
}

module.exports = {
  evaluateVerseUniformShiftBlocks,
  checkV120ContextualGuards,
  buildOutsideVerseCleanWitnessIndex,
  getOutsideVerseCleanWitnessCount,
  AR_VALID_CONJ_RE,
  AR_PLURAL_REL_RE,
  parseArabic2sDiacritizedGender
};

if (require.main === module) {
  runIsolatedV120();
}
