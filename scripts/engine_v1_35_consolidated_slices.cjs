/**
 * scripts/engine_v1_35_consolidated_slices.cjs
 *
 * Engine v1.35 — Unpacking the Top v1.34 Structural Blockers on Accredited v412 (`288d7f2`, DB `cac08909...`):
 *   - Slice 1 (`slice1_occupied_outside_joint_unblock_heb_grk`):
 *       Unpacks `DEFERRED_CHAIN_TARGET_OCCUPIED_OUTSIDE` (74,195) with an ABSOLUTE BAN on touching
 *       any `clean` occupant:
 *         1A (`1A_repeated_exact_triple_occupant_unblock`):
 *            Alerted occupant `o` is itself an exact-triple match to a repeated token (`>1` occurrences),
 *            and once the exact-triple chain claims `o`'s current position, `o` has a UNIQUE monotonic,
 *            bracketed, non-inversion-zone exact-triple target `w_b` (0 morph edits!).
 *         1B (`1B_null_morph_content_occupant_unblock`):
 *            Alerted occupant `o` (`orig_morphology IS NULL`, `strongsId !== 'H4480'`) is a content word
 *            (noun/verb/adj/proper noun) with a unique verified token `t_o` (strict Vav parity, definite-article
 *            & suffix parity, direct outside-verse clean witness, NEVER overwriting any non-NULL morph),
 *            whose atomic move jointly unlocks the exact-triple shift(s) behind it!
 *   - Slice 2 (`slice2_null_blocker_h4480_joint_unblock`):
 *       Unpacks `DEFERRED_NULL_BLOCKER_H4480` (9,089):
 *       Alerted `H4480` (`orig_morphology IS NULL`, bare Arabic `من`/`ومن`) occupant blocking an exact-triple
 *       shift, when `o` can be safely moved/completed onto its unique safe `H4480` token (`HR/Np`, `HC/R/Np`,
 *       `HR/Pdx*`, `HR/Pr*`, `HR/Ti`, `HR/Tr`, `HR/R`, `HC/R/D`, `HR/D`) with next-Arabic-word stem verification
 *       and ZERO derived `morph_*` edits (`forbidDerivedMorphChange: true`), jointly unlocking the shift(s) behind it.
 *   - Slice 3 (`slice3_local_non_monotonic_closed_inversions`):
 *       Unpacks `DEFERRED_CHAIN_NON_MONOTONIC` (3,570):
 *       Closed local 2-way or 3-way same-clause inversions (`max(arPos)-min(arPos) <= 3` and
 *       `max(targetPos)-min(targetPos) <= 3`, ZERO clause-boundary tokens inside the span, ZERO clean-anchor
 *       crossings outside the span) where EVERY member is an exact-triple unique match with an independent witness
 *       (0 morph edits, 0 clean-row edits).
 *   - Slice 4 (`slice4_aramaic_complementary_unblock`):
 *       Dedicated Biblical Aramaic track (`lang === 'aramaic'`) applying Slices 1–3 exclusively to Aramaic.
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
  stripHebrewDiacritics,
  normGreekWord,
  canonHebSurface,
  verifyHebrewStrongsAgainstLemma,
  greekStrongsMatchesLemma,
  findOshbCompoundSpanAt,
  strongsHebrewMap
} = require('./full_66_books_audit_helpers.cjs');
const { validateCanonicalLocator } = require('./locator_validator_helper.cjs');
const {
  loadProtectedAdjudicatedVerses,
  computeProtectedRegistryFingerprint
} = require('./protected_adjudicated_registry.cjs');
const {
  validateOldLocatorIdentity,
  parseLocatorPositions,
  verifyProtectedFingerprintsEqual
} = require('./engine_v1_18_strict_monotonic_exact_triple.cjs');
const {
  buildOutsideVerseCleanWitnessIndex,
  checkV120ContextualGuards
} = require('./engine_v1_20_uniform_shift_blocks.cjs');
const { isContentWordMorph } = require('./engine_v1_27_high_impact_tracks.cjs');
const { canonArabicWord } = require('./whole_verse_general_repair_engine.cjs');
const {
  verifyAuditorDerivedMorphExact,
  deriveSafeAuditorMorph,
  checkArabicConjunctionOnPrepositionGuard,
  applyV128DiffRecordsAtomically
} = require('./engine_v1_28_consolidated_slices.cjs');
const {
  buildContentStemWitnessIndexV129,
  checkArabicKinshipLexicalConflictGuard,
  checkPrefixOnlyPrepOnCompoundTokenGuard,
  checkArabicTopicParticleOnPronounGuard,
  isProperNounTokenV130
} = require('./engine_v1_30_consolidated_slices.cjs');
const {
  contentMorphStemsV131,
  buildLexiconArabicStemIndexV131
} = require('./engine_v1_31_consolidated_slices.cjs');

const ROOT = path.resolve(__dirname, '..');
const EXPECTED_V412_SHA = 'cac0890927045d967dd55b81a7f1a92612949297dbbce4a6791e3ac2bfca4ef9';
const BASE_DB = path.join(ROOT, 'scratch/isolated_v412_base.db');
const BASE_STATUS = path.join(ROOT, 'scratch/v412_base_status.tsv');
const AR_H4480_BARE_PREP_RE = /^(?:من|ومن|فمن|عن|وعن|فعن)$/;
const COPULA_IDS = new Set(['G1510', 'G1096', 'H1961', 'H1934']);
const AR_COPULA_VERB_RE = /^(?:[وفل])?(?:كان|كانت|كانوا|كانا|كانتا|كنت|كنتم|كنا|يكون|تكون|يكونوا|يكونون|اكون|نكون|صار|صارت|صاروا|صرت|يصير|تصير|ليس|ليست|ليسوا|لست|لستم|لسنا)$/;

function resolveSqliteBin() {
  const winLocal = path.join(ROOT, 'sqlite_dist/sqlite3.exe');
  if (fs.existsSync(winLocal)) return winLocal;
  return 'sqlite3';
}
function sha256File(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}
function normNull(v) {
  return v === undefined || v === null || v === '' ? null : String(v);
}
function getRealOutsidePositions(r) {
  const isSynt = r.morphPos === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'));
  if (isSynt) {
    const s = new Set();
    for (const c of (r.wms || [])) {
      if (c.origPos && c.origPos > 0 && c.strongsId && /^[HG]\d+/.test(c.strongsId)) s.add(c.origPos);
    }
    return [...s].sort((a, b) => a - b);
  }
  return parseLocatorPositions(r.locator, r.origPos, r.wms);
}
function isCopulaOrAuxRow(r) {
  if (!r) return false;
  if (COPULA_IDS.has(r.strongsId)) return true;
  const arC = canonArabicWord(r.arWord || '');
  return Boolean(arC && AR_COPULA_VERB_RE.test(arC));
}
function isClauseBoundaryToken(isGreek, tok) {
  if (!tok || !tok.morph) return false;
  const m = tok.morph.trim();
  if (isGreek) return /^(?:C-|RR)\b/.test(m) || (tok.surfacePunct && /[.,;·]/.test(tok.surfacePunct));
  return /^(?:H|A)(?:C|Tr)$/.test(m);
}
function tokenConsEq(r, t, isGreek) {
  const s = isGreek ? (t.surfaceClean || t.surface || t.text) : (t.text || t.surface);
  if (!r.origSurface || !s) return false;
  return isGreek ? normGreekWord(r.origSurface) === normGreekWord(s) : stripHebrewDiacritics(r.origSurface) === stripHebrewDiacritics(s);
}
function computeInversionSpans(cleanAnchors) {
  const spans = [];
  for (let i = 0; i < cleanAnchors.length; i++) {
    for (let j = i + 1; j < cleanAnchors.length; j++) {
      if (cleanAnchors[j].minPos < cleanAnchors[i].maxPos) {
        spans.push({
          arMin: cleanAnchors[i].arPos, arMax: cleanAnchors[j].arPos,
          posMin: cleanAnchors[j].minPos, posMax: cleanAnchors[i].maxPos
        });
      }
    }
  }
  return spans;
}
function inAnyInvSpan(arPos, srcPos, spans) {
  for (const sp of spans) {
    if (arPos >= sp.arMin && arPos <= sp.arMax) return true;
    if (srcPos >= sp.posMin && srcPos <= sp.posMax) return true;
  }
  return false;
}
function crossesAnyAnchor(arPos, targetPos, cleanAnchors, excludeId) {
  for (const a of cleanAnchors) {
    if (excludeId && a.id === excludeId) continue;
    if (a.arPos < arPos && a.maxPos >= targetPos) return true;
    if (a.arPos > arPos && a.minPos <= targetPos) return true;
  }
  return false;
}
function checkVavParity(r, tok, isGreek) {
  const arCanon = canonArabicWord(r.arWord || '');
  const arConj = /^[وف]/.test(arCanon);
  if (isGreek) {
    return true; // Greek conjunctions are separate tokens (καί / δέ)
  }
  const hebConj = /^[HA]C\//.test(tok.morph || '');
  return arConj === hebConj;
}
function checkDefAndSuffixParityNullMorph(r, tok, isGreek) {
  if (isGreek) return true;
  const arCanon = canonArabicWord(r.arWord || '');
  const m = tok.morph || '';
  const hasPronSuf = /\/Sp\d/.test(m);
  const arHasDef = /^(?:[وفبكل]|لل)?ال/.test(arCanon);
  // Hebrew token with pronominal suffix cannot map to an Arabic definite noun with الـ (e.g. البيت vs بيته)
  if (hasPronSuf && arHasDef) return false;
  return true;
}

function stripArabicLeadingPrepConj(w) {
  let s = w;
  if (/^[وف]/.test(s) && s.length >= 5) s = s.slice(1);
  if (/^[بلك]/.test(s) && s.length >= 5) s = s.slice(1);
  return s;
}
function hasDuplicateArabicWithAlertedPeer(r, rows) {
  const arCanon = canonArabicWord(r.arWord || '');
  if (!arCanon) return false;
  const arStem = stripArabicLeadingPrepConj(arCanon);
  for (const o of rows) {
    if (o.id === r.id) continue;
    if (o.st && o.st.overall) continue;
    const oCanon = canonArabicWord(o.arWord || '');
    if (oCanon === arCanon) return true;
    if (arStem.length >= 4 && stripArabicLeadingPrepConj(oCanon) === arStem) return true;
  }
  return false;
}

function checkGuardsV135(r, tok, lang, vk, witnessIdx, stemIdx, isContent, lexIdx, opts = {}) {
  const isGreek = lang === 'greek';
  const conjPrep = checkArabicConjunctionOnPrepositionGuard(r, tok, isGreek);
  if (!conjPrep.ok) return conjPrep;
  const topPron = checkArabicTopicParticleOnPronounGuard(r, tok, isGreek);
  if (!topPron.ok) return topPron;
  if (!opts.allowH4480SafePrefix) {
    const pOnly = checkPrefixOnlyPrepOnCompoundTokenGuard(r, tok, isGreek);
    if (!pOnly.ok) return pOnly;
  }
  const kin = checkArabicKinshipLexicalConflictGuard(r);
  if (!kin.ok) return kin;
  const arCanon = canonArabicWord(r.arWord || '');
  if (!isGreek && /\/Sp\d/.test(tok.morph || '') && /^(?:[وفبكل]|لل)?ال/.test(arCanon)) {
    return { ok: false, reason: 'DEFERRED_DEFINITE_ARABIC_ON_SUFFIXED_HEBREW_TOKEN' };
  }
  if (/^(?:[وفبل])?كل$/.test(arCanon) && !/^(?:H3605|H3606|G3956|G1538)$/.test(r.strongsId || '')) {
    return { ok: false, reason: 'DEFERRED_QUANTIFIER_KULL_WRONG_STRONGS' };
  }
  // Guard: Arabic topic particle أمّا / وأمّا / فأمّا NEVER maps to a source preposition (HR/AR/P-)
  // (Closes Exod 19:3 #1 "وَأَمَّا" -> H413 אֶל HR while preserving Rom 7:6 #1 "وَأَمَّا" -> G1161 δὲ C-)
  if (/^(?:[وف])?اما$/.test(arCanon) && (isGreek ? /^P-(?:\s|$)/.test(tok.morph || '') : /^[HA](?:C\/)?R(?:\s|$)/.test(tok.morph || ''))) {
    return { ok: false, reason: 'DEFERRED_ARABIC_TOPIC_PARTICLE_ON_PREPOSITION' };
  }
  // Guard: Arabic aspect particle قد / فقد / وقد / لقد NEVER maps to a main content verb
  // (Closes Col 3:3 #2 "قَدْ" -> G599 ἀπεθάνετε V- 2AAI-P-- when the actual verb #3 مُتُّمْ follows)
  if (/^(?:[وفل])?قد$/.test(arCanon) && (isGreek ? /^V-(?:\s|$)/.test(tok.morph || '') : /^[HA](?:C\/)?(?:R\/)?V/.test(tok.morph || ''))) {
    return { ok: false, reason: 'DEFERRED_ARABIC_ASPECT_PARTICLE_QAD_ON_VERB' };
  }
  // Guard: Bare Hebrew/Aramaic preposition (`HR`, `HC/R`, `AR`, `AC/R` WITHOUT `/Sp` or stem)
  // MUST map to a bare Arabic preposition (NEVER a verb like وَمَاتَ, interrogative مَا/أَلاَ,
  // complementizer أَنْ, topic particle أَمَّا, or suffixed pronoun-prep like لَهُ/إِلَيْهِ/إِلَيْهِمْ!)
  if (!isGreek && /^[HA](?:C\/)?R$/.test(tok.morph || '') &&
      !/^(?:[وف])?(?:الى|الي|على|علي|في|من|عن|مع|عند|نحو|بين|تحت|فوق|امام|قدام|وراء|بعد|قبل|حتى|ل|ب|ك)$/.test(arCanon)) {
    return { ok: false, reason: 'DEFERRED_HEBREW_BARE_PREP_NON_BARE_PREP_ARABIC' };
  }

  const virt = {
    ...r,
    morphPos: (isGreek && r.morphPos === 'proper_noun' && /^N-\s/.test(tok.morph || '')) ? 'noun' : r.morphPos,
    origMorph: tok.morph,
    origSurface: isGreek ? (tok.surfaceClean || tok.surface) : (tok.text || tok.surface)
  };
  const g = checkV120ContextualGuards(virt, tok, lang, vk, witnessIdx);
  if (g.ok) return { ok: true, witnessCount: g.witnessCount || 1, viaStem: null };

  if (opts.strictDirectWitnessOnly) return g;

  if (g.reason === 'DEFERRED_ZERO_OUTSIDE_VERSE_CLEAN_WITNESS' && isContent) {
    const isV = r.morphPos === 'verb';
    const stems = contentMorphStemsV131(r.arWord, isV);
    if (stemIdx && stemIdx.stemPairCount) {
      for (const st of stems) {
        const k = `${r.strongsId}|${st}`;
        const tot = stemIdx.stemPairCount.get(k) || 0;
        const inV = stemIdx.stemPairVerseCount.get(`${k}|${vk}`) || 0;
        if (tot - inV >= 1) return { ok: true, witnessCount: tot - inV, viaStem: st };
      }
    }
    if (lexIdx) {
      const lexBase = lexIdx.lexStemsBase.get(r.strongsId);
      if (lexBase) {
        for (const st of stems) {
          if (lexBase.has(st)) return { ok: true, witnessCount: 1, viaStem: `lex:${st}` };
        }
      }
      if (isProperNounTokenV130(tok, isGreek) && lexIdx.properPronStems) {
        const pSet = lexIdx.properPronStems.get(r.strongsId);
        if (pSet) {
          for (const st of stems) {
            if (pSet.has(st)) return { ok: true, witnessCount: 1, viaStem: `pron:${st}` };
          }
        }
      }
    }
  }
  return g;
}

function buildRowDiffRecordV135({
  slice, subSlice, verseSetId, verseSetSize, r, tok, targetPos, targetLocator, lang, isGreek, witnessCount, viaStem,
  allowMorphRawUpdate, forbidDerivedMorphChange
}) {
  const wms0 = (r.wms || [])[0];
  if (!wms0 || wms0.role !== 'primary' || wms0.strongsId !== r.strongsId) return null;

  const targetSurface = isGreek ? (tok.surfaceClean || tok.surface) : (tok.text || tok.surface);
  const targetMorphRaw = tok.morph || r.origMorph;
  let targetOrigWord = r.origWord;
  if (isGreek) targetOrigWord = tok.lemma || r.origWord;
  else if (r.st && !r.st.lemmaSurface && r.strongsId && strongsHebrewMap && strongsHebrewMap.has(r.strongsId)) {
    targetOrigWord = strongsHebrewMap.get(r.strongsId);
  }

  const before = {};
  const after = {};

  if (r.origPos !== targetPos) { before.orig_word_position = r.origPos; after.orig_word_position = targetPos; }
  if (r.locator !== targetLocator) { before.verified_locator = r.locator; after.verified_locator = targetLocator; }
  if (wms0.origPos !== targetPos) { before.wms_orig_word_position = wms0.origPos; after.wms_orig_word_position = targetPos; }
  if (r.origSurface !== targetSurface) { before.orig_surface = r.origSurface; after.orig_surface = targetSurface; }
  if (wms0.origComponent !== targetSurface) { before.wms_orig_component = wms0.origComponent; after.wms_orig_component = targetSurface; }
  if (targetOrigWord && r.origWord !== targetOrigWord) { before.orig_word = r.origWord; after.orig_word = targetOrigWord; }

  const morphRawChanged = targetMorphRaw && r.origMorph !== targetMorphRaw;
  if (morphRawChanged) {
    if (!allowMorphRawUpdate || r.origMorph) return null; // NEVER overwrite non-NULL orig_morphology!
    before.orig_morphology = r.origMorph;
    after.orig_morphology = targetMorphRaw;
  }
  if (targetMorphRaw && wms0.origMorph !== targetMorphRaw) {
    if (!allowMorphRawUpdate && r.origMorph !== targetMorphRaw) return null;
    before.wms_orig_morphology = wms0.origMorph;
    after.wms_orig_morphology = targetMorphRaw;
  }

  if (!(r.st && r.st.morphology && !morphRawChanged)) {
    const curDerivedCamel = {
      morphPos: normNull(r.morphPos), morphStem: normNull(r.morphStem), morphTense: normNull(r.morphTense),
      morphVoice: normNull(r.morphVoice), morphMood: normNull(r.morphMood), morphPerson: normNull(r.morphPerson),
      morphNumber: normNull(r.morphNumber), morphGender: normNull(r.morphGender), morphCase: normNull(r.morphCase)
    };
    const curErr = verifyAuditorDerivedMorphExact(lang, targetMorphRaw, targetMorphRaw, curDerivedCamel);
    if (curErr !== null) {
      if (forbidDerivedMorphChange) return null;
      const derived = deriveSafeAuditorMorph(lang, targetMorphRaw, r);
      if (!derived) return null;
      const PAIRS = [
        ['morph_pos', 'morphPos'], ['morph_stem', 'morphStem'], ['morph_tense', 'morphTense'],
        ['morph_voice', 'morphVoice'], ['morph_mood', 'morphMood'], ['morph_person', 'morphPerson'],
        ['morph_number', 'morphNumber'], ['morph_gender', 'morphGender'], ['morph_case', 'morphCase']
      ];
      for (const [snk, cml] of PAIRS) {
        if (normNull(curDerivedCamel[cml]) !== normNull(derived[cml])) {
          before[snk] = normNull(curDerivedCamel[cml]);
          after[snk] = normNull(derived[cml]);
        }
      }
    }
  }

  if (Object.keys(after).length === 0) return null;

  return {
    slice, subSlice, verseSetId, verseSetSize,
    vk: r.vk, book: r.book, chapter: r.ch, verse: r.vs, lang,
    id: r.id, arPos: r.arPos, arWord: r.arWord, strongsId: r.strongsId,
    wmsPrimaryId: wms0.id,
    witnessCount: witnessCount || 0,
    viaStem: viaStem || null,
    locks: {
      strongs_id: r.strongsId,
      orig_word_position: r.origPos,
      verified_locator: r.locator,
      orig_surface: r.origSurface,
      orig_morphology: r.origMorph,
      orig_word: r.origWord,
      wms_orig_word_position: wms0.origPos,
      wms_orig_component: wms0.origComponent,
      wms_orig_morphology: wms0.origMorph,
      morph_source: r.morphSource
    },
    before, after
  };
}

function getVerseContext(book, ch, vs, bhsCh, bhsVs, lang, tokens, rows) {
  const isGreek = lang === 'greek';
  const expectedMorphSource = isGreek ? 'morphgnt_sblgnt' : 'oshb_wlc';
  const oshbOsis = !isGreek ? `${OT_BOOK_MAP[book]}.${bhsCh}.${bhsVs}` : null;
  const mkLoc = (p) => isGreek ? `SBLGNT:B${book}.C${ch}.V${vs}.w${p}` : `OSHB:B${book}.C${bhsCh}.V${bhsVs}.w${p}`;

  const cleanAnchors = [];
  for (const r of rows) {
    const posList = getRealOutsidePositions(r);
    if (r.st && r.st.overall && posList.length > 0) {
      cleanAnchors.push({ id: r.id, arPos: r.arPos, minPos: posList[0], maxPos: posList[posList.length - 1], row: r });
    }
  }
  cleanAnchors.sort((a, b) => a.arPos - b.arPos);
  const invSpans = computeInversionSpans(cleanAnchors);
  return { isGreek, expectedMorphSource, oshbOsis, mkLoc, cleanAnchors, invSpans };
}

function isRowEligibleBase(r, expectedMorphSource, book, ch, vs, bhsCh, bhsVs, isGreek) {
  if (!r.st || r.st.overall || !r.strongsId) return false; // ABSOLUTE BAN on touching clean rows!
  if (r.morphPos === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'))) return false;
  if ((r.locator && r.locator.startsWith('TR:')) || r.morphSource === 'morphgnt_tr' || r.verifiedSource === 'morphgnt_tr') return false;
  if ((r.morphSource && r.morphSource !== expectedMorphSource) || (r.verifiedSource && r.verifiedSource !== expectedMorphSource)) return false;
  if (r.relType === 'compound_phrase') return false;
  if (isGreek && r.morphPos === 'proper_noun' && !r.st.morphology) return false;
  if (isGreek && r.strongsId === 'G3588') return false;
  const wms = r.wms || [];
  if (wms.length !== 1 || wms[0].role !== 'primary' || wms[0].strongsId !== r.strongsId) return false;
  if (r.locator && validateOldLocatorIdentity(r, { book, ch, vs, bhsCh, bhsVs, isGreek })) return false;
  return true;
}

function checkBracketingAndAnchors(r, targetPos, cleanAnchors, invSpans, tokens, isGreek, isContent) {
  if (inAnyInvSpan(r.arPos, targetPos, invSpans)) return { ok: false, reason: 'DEFERRED_BRACKET_IN_INVERSION_ZONE' };
  if (crossesAnyAnchor(r.arPos, targetPos, cleanAnchors, r.id)) return { ok: false, reason: 'DEFERRED_CROSSES_CLEAN_ANCHOR' };
  if (isCopulaOrAuxRow(r) && r.origPos > 0) {
    const lo = Math.min(r.origPos, targetPos), hi = Math.max(r.origPos, targetPos);
    if (tokens.some(tk => tk.index > lo && tk.index < hi && isClauseBoundaryToken(isGreek, tk))) {
      return { ok: false, reason: 'DEFERRED_COPULA_CROSSES_CLAUSE_BOUNDARY' };
    }
  }
  if (!isContent) {
    let leftA = null, rightA = null;
    for (const a of cleanAnchors) {
      if (a.id === r.id) continue;
      if (a.arPos < r.arPos && a.maxPos < targetPos) leftA = a;
      else if (a.arPos > r.arPos && a.minPos > targetPos && !rightA) rightA = a;
    }
    if (!leftA || !rightA || (r.arPos - leftA.arPos) > 2 || (rightA.arPos - r.arPos) > 2 ||
        (targetPos - leftA.maxPos) > 3 || (rightA.minPos - targetPos) > 3) {
      return { ok: false, reason: 'DEFERRED_FUNCTION_WORD_UNBRACKETED' };
    }
  }
  return { ok: true };
}

function findExactTripleUnique(r, tokens, isGreek) {
  if (!r.origMorph) return null;
  const ms = tokens.filter(t => {
    if (!isGreek && findOshbCompoundSpanAt(tokens, t.index)) return false;
    const sm = isGreek
      ? greekStrongsMatchesLemma(r.strongsId, t.lemma, t.morph)
      : (t.lemma && verifyHebrewStrongsAgainstLemma(r.strongsId, t.lemma, r.origMorph));
    return sm && tokenConsEq(r, t, isGreek) && r.origMorph === t.morph;
  });
  return ms.length === 1 ? ms[0] : null;
}

/**
 * SLICE 1 (`1A` + `1B`): Joint Atomic Unblocking of `DEFERRED_CHAIN_TARGET_OCCUPIED_OUTSIDE`
 *   - 0 clean rows touched (strictly enforced).
 *   - Every accepted component MUST include at least one exact-triple shift AND at least one
 *     unblocked outside occupant (`repeated_exact_triple` or `null_morph_content`), all moving
 *     atomically and monotonically with zero outside collisions.
 */
function solveVerseSlice1OccupiedOutsideV135({
  sliceName, book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected,
  witnessIdx, stemIdx, lexIdx, excludeRowIds, reservedTargetPositions
}) {
  if (isProtected) return { moves: [], rejected: [] };
  const vk = `${book}:${ch}:${vs}`;
  const ctx = getVerseContext(book, ch, vs, bhsCh, bhsVs, lang, tokens, rows);
  const { isGreek, expectedMorphSource, oshbOsis, mkLoc, cleanAnchors, invSpans } = ctx;
  const reserved = new Set(reservedTargetPositions || []);
  const rejected = [];

  // Map every position to all rows claiming it
  const posToRows = new Map();
  for (const r of rows) {
    for (const p of getRealOutsidePositions(r)) {
      if (!posToRows.has(p)) posToRows.set(p, []);
      posToRows.get(p).push(r);
    }
  }

  // Step 1: Collect eligible exact-triple rows
  const exactMap = new Map();
  for (const r of rows) {
    if (excludeRowIds && excludeRowIds.has(r.id)) continue;
    if (!isRowEligibleBase(r, expectedMorphSource, book, ch, vs, bhsCh, bhsVs, isGreek)) continue;
    const tok = findExactTripleUnique(r, tokens, isGreek);
    if (!tok || tok.index === r.origPos) continue;
    if (reserved.has(tok.index)) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_TARGET_RESERVED' }); continue; }
    if (hasDuplicateArabicWithAlertedPeer(r, rows)) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_DUPLICATE_ARABIC_WORD_WITH_ALERTED_PEER' }); continue; }
    const isC = isContentWordMorph(isGreek, tok.morph);
    const ba = checkBracketingAndAnchors(r, tok.index, cleanAnchors, invSpans, tokens, isGreek, isC);
    if (!ba.ok) { rejected.push({ arPos: r.arPos, reason: ba.reason }); continue; }
    const g = checkGuardsV135(r, tok, lang, vk, witnessIdx, stemIdx, isC, lexIdx);
    if (!g.ok) { rejected.push({ arPos: r.arPos, reason: g.reason }); continue; }
    exactMap.set(r.id, {
      r, tok, targetPos: tok.index, witnessCount: g.witnessCount, viaStem: g.viaStem,
      roleKind: 'exact_triple', allowMorphRawUpdate: false, forbidDerivedMorphChange: false
    });
  }
  if (exactMap.size === 0) return { moves: [], rejected };

  // Step 2: Inspect outside alerted occupants blocking exactMap targets
  const candMap = new Map(exactMap);
  const exactTargets = new Set([...exactMap.values()].map(c => c.targetPos));

  for (const { r: blockedRow, targetPos: neededPos } of exactMap.values()) {
    const occs = (posToRows.get(neededPos) || []).filter(o => o.id !== blockedRow.id && !candMap.has(o.id));
    if (occs.length !== 1) continue;
    const o = occs[0];
    if (o.st && o.st.overall) {
      rejected.push({ arPos: blockedRow.arPos, reason: 'DEFERRED_OCCUPIED_BY_CLEAN_ROW_FORBIDDEN' });
      continue;
    }
    if (excludeRowIds && excludeRowIds.has(o.id)) continue;
    if (!isRowEligibleBase(o, expectedMorphSource, book, ch, vs, bhsCh, bhsVs, isGreek)) {
      rejected.push({ arPos: blockedRow.arPos, reason: 'DEFERRED_OCCUPANT_INELIGIBLE_TYPE' });
      continue;
    }
    if (hasDuplicateArabicWithAlertedPeer(o, rows)) {
      rejected.push({ arPos: o.arPos, reason: 'DEFERRED_DUPLICATE_ARABIC_WORD_WITH_ALERTED_PEER' });
      continue;
    }

    // Mode 1A: Alerted occupant is an exact-triple match to a REPEATED token (>1 occs)
    if (o.origMorph) {
      const repMatches = tokens.filter(t => {
        if (!isGreek && findOshbCompoundSpanAt(tokens, t.index)) return false;
        const sm = isGreek
          ? greekStrongsMatchesLemma(o.strongsId, t.lemma, t.morph)
          : (t.lemma && verifyHebrewStrongsAgainstLemma(o.strongsId, t.lemma, o.origMorph));
        return sm && tokenConsEq(o, t, isGreek) && o.origMorph === t.morph;
      });
      if (repMatches.length > 1) {
        // Check ALL matching occurrences inside o's clean-anchor bracket (excluding neededPos) —
        // NEVER eliminate a competing occurrence just because an alerted outside row currently sits on it!
        const isC = isContentWordMorph(isGreek, o.origMorph);
        const inBracket = repMatches.filter(t => {
          if (t.index === neededPos) return false;
          const ba = checkBracketingAndAnchors(o, t.index, cleanAnchors, invSpans, tokens, isGreek, isC);
          return ba.ok;
        });
        if (inBracket.length !== 1) {
          rejected.push({ arPos: o.arPos, reason: inBracket.length === 0 ? 'DEFERRED_REPEATED_OCC_NO_FREE_BRACKETED_TARGET' : 'DEFERRED_REPEATED_OCC_AMBIGUOUS_IN_BRACKET' });
          continue;
        }
        const t = inBracket[0];
        if (exactTargets.has(t.index) || reserved.has(t.index)) continue;
        const tOccs = (posToRows.get(t.index) || []).filter(x => x.id !== o.id && !exactMap.has(x.id));
        if (tOccs.length > 0) {
          rejected.push({ arPos: o.arPos, reason: 'DEFERRED_REPEATED_OCC_UNIQUE_BRACKET_TARGET_OCCUPIED' });
          continue;
        }
        const g = checkGuardsV135(o, t, lang, vk, witnessIdx, stemIdx, isC, lexIdx);
        if (g.ok) {
          candMap.set(o.id, {
            r: o, tok: t, targetPos: t.index, witnessCount: g.witnessCount, viaStem: g.viaStem,
            roleKind: '1A_repeated_exact_triple_occupant_unblock',
            allowMorphRawUpdate: false, forbidDerivedMorphChange: false
          });
        } else {
          rejected.push({ arPos: o.arPos, reason: g.reason });
        }
      }
      continue;
    }

    // Mode 1B: Alerted occupant has `orig_morphology IS NULL` (non-H4480) and is a verified CONTENT word
    if (!o.origMorph && o.strongsId !== 'H4480') {
      const ms = tokens.filter(t => {
        if (!isGreek && findOshbCompoundSpanAt(tokens, t.index)) return false;
        return isGreek
          ? greekStrongsMatchesLemma(o.strongsId, t.lemma, t.morph)
          : (t.lemma && verifyHebrewStrongsAgainstLemma(o.strongsId, t.lemma, t.morph));
      });
      if (ms.length !== 1) {
        rejected.push({ arPos: o.arPos, reason: ms.length === 0 ? 'DEFERRED_NULL_OCC_NO_TOKEN' : 'DEFERRED_NULL_OCC_REPEATED_LEMMA' });
        continue;
      }
      const t = ms[0];
      if (t.index === neededPos || reserved.has(t.index)) continue;
      if (!isContentWordMorph(isGreek, t.morph)) {
        rejected.push({ arPos: o.arPos, reason: 'DEFERRED_NULL_OCC_NOT_CONTENT_WORD' });
        continue;
      }
      if (!checkVavParity(o, t, isGreek)) {
        rejected.push({ arPos: o.arPos, reason: 'DEFERRED_NULL_OCC_VAV_PARITY_MISMATCH' });
        continue;
      }
      if (!checkDefAndSuffixParityNullMorph(o, t, isGreek)) {
        rejected.push({ arPos: o.arPos, reason: 'DEFERRED_NULL_OCC_DEF_SUFFIX_CONFLICT' });
        continue;
      }
      // Require surface consonantal match OR empty/bare-lemma surface (never a contradictory different word surface)
      const consMatch = tokenConsEq(o, t, isGreek);
      const bareLemmaMatch = !o.origSurface || (!isGreek && strongsHebrewMap && strongsHebrewMap.has(o.strongsId) &&
        canonHebSurface(o.origSurface) === canonHebSurface(strongsHebrewMap.get(o.strongsId)));
      if (!consMatch && !bareLemmaMatch) {
        rejected.push({ arPos: o.arPos, reason: 'DEFERRED_NULL_OCC_SURFACE_MISMATCH' });
        continue;
      }
      const ba = checkBracketingAndAnchors(o, t.index, cleanAnchors, invSpans, tokens, isGreek, true);
      if (!ba.ok) { rejected.push({ arPos: o.arPos, reason: ba.reason }); continue; }
      const g = checkGuardsV135(o, t, lang, vk, witnessIdx, stemIdx, true, lexIdx, { strictDirectWitnessOnly: true });
      if (!g.ok) { rejected.push({ arPos: o.arPos, reason: g.reason }); continue; }
      candMap.set(o.id, {
        r: o, tok: t, targetPos: t.index, witnessCount: g.witnessCount, viaStem: g.viaStem,
        roleKind: '1B_null_morph_content_occupant_unblock',
        allowMorphRawUpdate: true, forbidDerivedMorphChange: false
      });
    }
  }

  return pruneAndEmitMonotonicComponents({
    candMap, rows, tokens, isGreek, lang, oshbOsis, mkLoc, sliceName, rejected,
    requireSpecialKind: true, specialKinds: new Set(['1A_repeated_exact_triple_occupant_unblock', '1B_null_morph_content_occupant_unblock'])
  });
}

/**
 * SLICE 2: Joint Atomic Unblocking of `DEFERRED_NULL_BLOCKER_H4480`
 *   - Strictly `orig_morphology IS NULL`, `strongsId === 'H4480'`, `morphPos === 'preposition'`, bare Arabic `من`/`ومن`.
 *   - Strictly `forbidDerivedMorphChange: true` (0 `morph_*` edits!) + `verifyAuditorDerivedMorphExact === null`.
 *   - Safe token morphs: `HR/R`, `HC/R/D`, `HR/D`, `HR/Np`, `HC/R/Np`, `HR/Pdx*`, `HR/Pr*`, `HR/Ti`, `HR/Tr`, `HC/R/Tr`.
 *   - For `Np`/`Tr`/`Pdx`/`Pr`/`Ti`: requires `nextArRow` (`arPos + 1`) to match the stem of the SAME compound token!
 */
function solveVerseSlice2H4480NullBlockerV135({
  sliceName, book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected,
  witnessIdx, stemIdx, lexIdx, excludeRowIds, reservedTargetPositions
}) {
  if (isProtected || lang === 'greek') return { moves: [], rejected: [] };
  const vk = `${book}:${ch}:${vs}`;
  const ctx = getVerseContext(book, ch, vs, bhsCh, bhsVs, lang, tokens, rows);
  const { expectedMorphSource, oshbOsis, mkLoc, cleanAnchors, invSpans } = ctx;
  const reserved = new Set(reservedTargetPositions || []);
  const rejected = [];

  const posToRows = new Map();
  for (const r of rows) {
    for (const p of getRealOutsidePositions(r)) {
      if (!posToRows.has(p)) posToRows.set(p, []);
      posToRows.get(p).push(r);
    }
  }

  const exactMap = new Map();
  for (const r of rows) {
    if (excludeRowIds && excludeRowIds.has(r.id)) continue;
    if (!isRowEligibleBase(r, expectedMorphSource, book, ch, vs, bhsCh, bhsVs, false)) continue;
    const tok = findExactTripleUnique(r, tokens, false);
    if (!tok || tok.index === r.origPos || reserved.has(tok.index)) continue;
    if (hasDuplicateArabicWithAlertedPeer(r, rows)) continue;
    const isC = isContentWordMorph(false, tok.morph);
    const ba = checkBracketingAndAnchors(r, tok.index, cleanAnchors, invSpans, tokens, false, isC);
    if (!ba.ok) continue;
    const g = checkGuardsV135(r, tok, lang, vk, witnessIdx, stemIdx, isC, lexIdx);
    if (!g.ok) continue;
    exactMap.set(r.id, {
      r, tok, targetPos: tok.index, witnessCount: g.witnessCount, viaStem: g.viaStem,
      roleKind: 'exact_triple', allowMorphRawUpdate: false, forbidDerivedMorphChange: false
    });
  }
  if (exactMap.size === 0) return { moves: [], rejected };

  const candMap = new Map(exactMap);
  for (const { r: blockedRow, targetPos: neededPos } of exactMap.values()) {
    const occs = (posToRows.get(neededPos) || []).filter(o => o.id !== blockedRow.id && !candMap.has(o.id));
    if (occs.length !== 1) continue;
    const o = occs[0];
    if (o.st && o.st.overall) continue;
    if (o.strongsId !== 'H4480' || o.origMorph || o.morphPos !== 'preposition') continue;
    if (excludeRowIds && excludeRowIds.has(o.id)) continue;
    if (!isRowEligibleBase(o, expectedMorphSource, book, ch, vs, bhsCh, bhsVs, false)) continue;

    const arCanon = canonArabicWord(o.arWord || '');
    if (!AR_H4480_BARE_PREP_RE.test(arCanon)) {
      rejected.push({ arPos: o.arPos, reason: 'DEFERRED_H4480_ARABIC_NOT_BARE_MIN_AN' });
      continue;
    }
    const arConj = /^[وف]/.test(arCanon);

    const curDerived = {
      morphPos: normNull(o.morphPos), morphStem: normNull(o.morphStem), morphTense: normNull(o.morphTense),
      morphVoice: normNull(o.morphVoice), morphMood: normNull(o.morphMood), morphPerson: normNull(o.morphPerson),
      morphNumber: normNull(o.morphNumber), morphGender: normNull(o.morphGender), morphCase: normNull(o.morphCase)
    };

    const nextArRow = rows.find(x => x.arPos === o.arPos + 1);
    const viable = tokens.filter(t => {
      if (t.index === neededPos || reserved.has(t.index)) return false;
      if (findOshbCompoundSpanAt(tokens, t.index)) return false;
      if (!t.morph || !t.lemma) return false;
      if (!verifyHebrewStrongsAgainstLemma('H4480', t.lemma, t.morph)) return false;
      if (!/^(?:c\/)?m(?:\/|$)/.test(t.lemma.trim()) && t.lemma.trim() !== '4480 a') return false;
      const hebConj = /^[HA]C\/R/.test(t.morph);
      if (hebConj !== arConj) return false;
      // Must be pure HR or safe compound prefix (`HR/R`, `HR/D`, `HC/R/D`, `HR/Np`, `HC/R/Np`, `HR/Pdx*`, `HR/Pr*`, `HR/Ti`, `HR/Tr`)
      const isPureOrSafe = /^[HA](?:C\/)?R(?:\/(?:R|D|Np|Tr|Pdx\w*|Pr\w*|Ti|Tn|Tm))?$/.test(t.morph);
      if (!isPureOrSafe) return false;
      // Must pass auditor derived morph with ZERO derived morph_* changes!
      if (verifyAuditorDerivedMorphExact(lang, t.morph, t.morph, curDerived) !== null) return false;
      // If compound (contains `/` after R), verify next Arabic word matches the compound stem (for Np/Pdx/Pr/Ti/Tr)!
      if (/(?:^|\/)(?:Np|Tr|Pdx|Pr|Ti|Tn|Tm)/.test(t.morph)) {
        if (!nextArRow || !nextArRow.strongsId || !verifyHebrewStrongsAgainstLemma(nextArRow.strongsId, t.lemma, t.morph)) {
          return false;
        }
      }
      if (crossesAnyAnchor(o.arPos, t.index, cleanAnchors, o.id)) return false;
      if (inAnyInvSpan(o.arPos, t.index, invSpans)) return false;
      return true;
    });

    if (viable.length !== 1) {
      rejected.push({ arPos: o.arPos, reason: viable.length === 0 ? 'DEFERRED_H4480_NO_SAFE_STEM_TARGET' : 'DEFERRED_H4480_AMBIGUOUS_SAFE_TARGETS' });
      continue;
    }
    const t = viable[0];
    candMap.set(o.id, {
      r: o, tok: t, targetPos: t.index, witnessCount: 1, viaStem: `h4480:${t.morph}`,
      roleKind: '2A_h4480_null_blocker_unblock',
      allowMorphRawUpdate: true, forbidDerivedMorphChange: true
    });
  }

  return pruneAndEmitMonotonicComponents({
    candMap, rows, tokens, isGreek: false, lang, oshbOsis, mkLoc, sliceName, rejected,
    requireSpecialKind: true, specialKinds: new Set(['2A_h4480_null_blocker_unblock'])
  });
}

function pruneAndEmitMonotonicComponents({
  candMap, rows, tokens, isGreek, lang, oshbOsis, mkLoc, sliceName, rejected,
  requireSpecialKind, specialKinds
}) {
  // Iterative fixed-point pruning for monotonicity, outside-collision, and duplicate target
  let changed = true;
  while (changed && candMap.size > 0) {
    changed = false;
    const activeIds = new Set(candMap.keys());
    const outsideOcc = new Set();
    for (const o of rows) {
      if (activeIds.has(o.id)) continue;
      for (const p of getRealOutsidePositions(o)) outsideOcc.add(p);
    }
    const targetCounts = new Map();
    for (const c of candMap.values()) targetCounts.set(c.targetPos, (targetCounts.get(c.targetPos) || 0) + 1);

    const toDrop = [];
    for (const [id, c] of candMap.entries()) {
      if ((targetCounts.get(c.targetPos) || 0) !== 1) {
        toDrop.push([id, 'DEFERRED_CHAIN_COMPETING_TARGET']); continue;
      }
      if (outsideOcc.has(c.targetPos)) {
        toDrop.push([id, 'DEFERRED_CHAIN_TARGET_OCCUPIED_OUTSIDE']); continue;
      }
      let monoOk = true;
      for (const [oid, oc] of candMap.entries()) {
        if (oid === id) continue;
        if ((oc.r.arPos < c.r.arPos && oc.targetPos >= c.targetPos) ||
            (oc.r.arPos > c.r.arPos && oc.targetPos <= c.targetPos)) {
          monoOk = false; break;
        }
      }
      if (!monoOk) { toDrop.push([id, 'DEFERRED_CHAIN_NON_MONOTONIC']); continue; }
    }
    if (toDrop.length > 0) {
      for (const [id, reason] of toDrop) {
        const c = candMap.get(id);
        if (c) rejected.push({ arPos: c.r.arPos, reason });
        candMap.delete(id);
      }
      changed = true;
    }
  }

  if (candMap.size < 2) return { moves: [], rejected };

  // Split into connected components by dependency (c.targetPos === other.r.origPos)
  const list = [...candMap.values()].sort((a, b) => a.r.arPos - b.r.arPos);
  const posToCand = new Map();
  for (const c of list) if (c.r.origPos > 0) posToCand.set(c.r.origPos, c.r.id);

  const adj = new Map();
  for (const c of list) adj.set(c.r.id, new Set());
  for (const c of list) {
    const owner = posToCand.get(c.targetPos);
    if (owner && owner !== c.r.id) {
      adj.get(c.r.id).add(owner);
      adj.get(owner).add(c.r.id);
    }
  }

  const visited = new Set();
  const moves = [];
  let compIdx = 0;

  for (const c of list) {
    if (visited.has(c.r.id)) continue;
    const comp = [];
    const stack = [c.r.id];
    visited.add(c.r.id);
    while (stack.length > 0) {
      const cur = stack.pop();
      comp.push(candMap.get(cur));
      for (const nb of adj.get(cur)) {
        if (!visited.has(nb)) { visited.add(nb); stack.push(nb); }
      }
    }
    if (comp.length < 2) continue;
    const hasExact = comp.some(x => x.roleKind === 'exact_triple');
    const specialMember = comp.find(x => specialKinds.has(x.roleKind));
    if (requireSpecialKind && !(hasExact && specialMember)) continue;

    comp.sort((a, b) => a.r.arPos - b.r.arPos);
    compIdx++;
    const vSetId = `${comp[0].r.vk}#${sliceName}#C${compIdx}`;
    const subSlice = specialMember ? specialMember.roleKind : 'exact_chain';
    const built = [];
    let allOk = true;
    for (const m of comp) {
      const targetLoc = mkLoc(m.targetPos);
      const lr = validateCanonicalLocator({
        locator: targetLoc, isSyntactic: false, lang, book: m.r.book, ch: m.r.ch, vs: m.r.vs,
        oshbOsis, arPos: m.r.arPos, origPos: m.targetPos, morphSource: m.r.morphSource, tokenCount: tokens.length
      });
      if (!lr.ok) { allOk = false; break; }
      const rec = buildRowDiffRecordV135({
        slice: sliceName, subSlice, verseSetId: vSetId, verseSetSize: comp.length,
        r: m.r, tok: m.tok, targetPos: m.targetPos, targetLocator: targetLoc,
        lang, isGreek, witnessCount: m.witnessCount, viaStem: m.viaStem,
        allowMorphRawUpdate: m.allowMorphRawUpdate, forbidDerivedMorphChange: m.forbidDerivedMorphChange
      });
      if (!rec) { allOk = false; break; }
      built.push(rec);
    }
    if (allOk && built.length === comp.length) {
      for (const rec of built) moves.push(rec);
    }
  }
  return { moves, rejected };
}

/**
 * SLICE 3: Closed Local Non-Monotonic 2-Way / 3-Way Same-Clause Inversions (`DEFERRED_CHAIN_NON_MONOTONIC`)
 *   - Every member is an alerted EXACT-TRIPLE unique match (0 morph edits, 0 clean-row edits).
 *   - Closed connected component of size 2 or 3 where every target is empty or vacated by the component.
 *   - Local same-clause: `arMax - arMin <= 3` AND `origMax - origMin <= 3` AND ZERO clause-boundary tokens
 *     strictly between `origMin` and `origMax`.
 *   - ZERO clean-anchor crossings outside the inversion span; no clean anchor inside `origMin..origMax`
 *     unless its `arPos` is outside? No — strictly ZERO clean anchors strictly inside `[origMin, origMax]`
 *     or `[arMin, arMax]` (a pure local contiguous/near-contiguous inversion block with no clean anchor caught in the middle!).
 */
function solveVerseSlice3LocalInversionsV135({
  sliceName, book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected,
  witnessIdx, stemIdx, lexIdx, excludeRowIds, reservedTargetPositions
}) {
  if (isProtected) return { moves: [], rejected: [] };
  const vk = `${book}:${ch}:${vs}`;
  const ctx = getVerseContext(book, ch, vs, bhsCh, bhsVs, lang, tokens, rows);
  const { isGreek, expectedMorphSource, oshbOsis, mkLoc, cleanAnchors } = ctx;
  const reserved = new Set(reservedTargetPositions || []);
  const rejected = [];

  const exactMap = new Map();
  for (const r of rows) {
    if (excludeRowIds && excludeRowIds.has(r.id)) continue;
    if (!isRowEligibleBase(r, expectedMorphSource, book, ch, vs, bhsCh, bhsVs, isGreek)) continue;
    const tok = findExactTripleUnique(r, tokens, isGreek);
    if (!tok || tok.index === r.origPos || reserved.has(tok.index)) continue;
    if (hasDuplicateArabicWithAlertedPeer(r, rows)) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_DUPLICATE_ARABIC_WORD_WITH_ALERTED_PEER' });
      continue;
    }
    const isC = isContentWordMorph(isGreek, tok.morph);
    if (isCopulaOrAuxRow(r) && r.origPos > 0) {
      const lo = Math.min(r.origPos, tok.index), hi = Math.max(r.origPos, tok.index);
      if (tokens.some(tk => tk.index > lo && tk.index < hi && isClauseBoundaryToken(isGreek, tk))) {
        rejected.push({ arPos: r.arPos, reason: 'DEFERRED_COPULA_CROSSES_CLAUSE_BOUNDARY' });
        continue;
      }
    }
    const g = checkGuardsV135(r, tok, lang, vk, witnessIdx, stemIdx, isC, lexIdx);
    if (!g.ok) { rejected.push({ arPos: r.arPos, reason: g.reason }); continue; }
    exactMap.set(r.id, { r, tok, targetPos: tok.index, witnessCount: g.witnessCount, viaStem: g.viaStem, isContent: isC });
  }
  if (exactMap.size < 2) return { moves: [], rejected };

  // Prune competing targets & outside-occupied targets (WITHOUT pruning non-monotonicity!)
  let changed = true;
  while (changed && exactMap.size > 0) {
    changed = false;
    const activeIds = new Set(exactMap.keys());
    const outsideOcc = new Set();
    for (const o of rows) {
      if (activeIds.has(o.id)) continue;
      for (const p of getRealOutsidePositions(o)) outsideOcc.add(p);
    }
    const tCounts = new Map();
    for (const c of exactMap.values()) tCounts.set(c.targetPos, (tCounts.get(c.targetPos) || 0) + 1);
    const toDrop = [];
    for (const [id, c] of exactMap.entries()) {
      if ((tCounts.get(c.targetPos) || 0) !== 1 || outsideOcc.has(c.targetPos)) toDrop.push(id);
    }
    if (toDrop.length > 0) {
      for (const id of toDrop) exactMap.delete(id);
      changed = true;
    }
  }
  if (exactMap.size < 2) return { moves: [], rejected };

  // Build connected components via occupancy dependency (targetPos === other.origPos)
  const list = [...exactMap.values()].sort((a, b) => a.r.arPos - b.r.arPos);
  const posToId = new Map();
  for (const c of list) if (c.r.origPos > 0) posToId.set(c.r.origPos, c.r.id);

  const adj = new Map();
  for (const c of list) adj.set(c.r.id, new Set());
  for (const c of list) {
    const owner = posToId.get(c.targetPos);
    if (owner && owner !== c.r.id) {
      adj.get(c.r.id).add(owner);
      adj.get(owner).add(c.r.id);
    }
  }

  const visited = new Set();
  const moves = [];
  let invIdx = 0;

  for (const c of list) {
    if (visited.has(c.r.id)) continue;
    const comp = [];
    const stack = [c.r.id];
    visited.add(c.r.id);
    while (stack.length > 0) {
      const cur = stack.pop();
      comp.push(exactMap.get(cur));
      for (const nb of adj.get(cur)) {
        if (!visited.has(nb)) { visited.add(nb); stack.push(nb); }
      }
    }
    if (comp.length < 2 || comp.length > 3) continue;
    comp.sort((a, b) => a.r.arPos - b.r.arPos);

    // Must actually be non-monotonic! (Monotonic ones were already handled in v1.34)
    let hasInversion = false;
    for (let i = 0; i < comp.length; i++) {
      for (let j = i + 1; j < comp.length; j++) {
        if (comp[i].targetPos > comp[j].targetPos) hasInversion = true;
      }
    }
    if (!hasInversion) continue;

    // Strict local contiguous bijection check: ZERO skipped Arabic words and ZERO skipped source tokens!
    // (Closes Lev 11:1, Jer 26:16, Esth 1:12, Num 22:33 where a function word jumped over an unaligned word!)
    const arMin = comp[0].r.arPos, arMax = comp[comp.length - 1].r.arPos;
    const origMin = Math.min(...comp.map(x => x.targetPos));
    const origMax = Math.max(...comp.map(x => x.targetPos));
    if ((arMax - arMin) !== (comp.length - 1) || (origMax - origMin) !== (comp.length - 1)) {
      rejected.push({ arPos: arMin, reason: 'DEFERRED_NON_MONO_NOT_CONTIGUOUS_BIJECTION' });
      continue;
    }

    // Reject bare Arabic preposition/comparison word mapped onto a Hebrew compound prep+noun (`HRd/N*`, `HR/N*`)
    // (Closes Exod 9:18 #4 "مِثْلَ" on H6256 כָּעֵת HRd/Ncbsa where Arabic splits כְּ="مثل" + הָעֵת="الآن")
    if (!isGreek && comp.some(x => /^(?:مثل|ومثل|في|وفي|على|وعلى|إلى|وإلى|من|ومن|عن|وعن)$/.test(canonArabicWord(x.r.arWord || '')) && /^[HA](?:C\/)?Rd?\/N/.test(x.tok.morph || ''))) {
      rejected.push({ arPos: arMin, reason: 'DEFERRED_BARE_PREP_ON_COMPOUND_NOUN' });
      continue;
    }

    // Reject Hebrew/Aramaic conjunction `HC/` / `AC/` at the RIGHT boundary (`targetPos > origMin`) when
    // the Arabic word mapped to it has no leading conjunction (marks start of the NEXT clause! Closes Prov 13:2 #5->w6 וְנֶפֶשׁ)
    if (!isGreek && comp.some(x => x.targetPos > origMin && /^[HA]C\//.test(x.tok.morph || '') && !/^[وف]/.test(canonArabicWord(x.r.arWord || '')))) {
      rejected.push({ arPos: arMin, reason: 'DEFERRED_NON_MONO_HEBREW_CONJ_AT_RIGHT_BOUNDARY' });
      continue;
    }

    // In 3-way inversions (`3B`), reject a Hebrew/Aramaic preposition+pronoun (`HR/Sp*`) jumping >= 2 positions
    // across two content/verb words (Closes Isa 44:17 #8 لَهُ->w10 אֵלָיו and Isa 49:5 #8 لَهُ->w10 אֵלָיו,
    // while preserving all 2-way verb/subject+لَهُ swaps like Deut 34:4, 1 Kgs 19:15, Zech 11:15!)
    if (!isGreek && comp.length === 3 && comp.some(x => /^[HA](?:C\/)?R\/Sp/.test(x.tok.morph || '') && Math.abs(x.targetPos - x.r.origPos) >= 2)) {
      rejected.push({ arPos: arMin, reason: 'DEFERRED_NON_MONO_3WAY_PREP_PRONOUN_JUMP' });
      continue;
    }

    // Reject a bare Hebrew/Aramaic preposition (`HR`) jumping BACKWARDS onto `origMin` when `comp[0]`
    // already carries an Arabic `لِـ` prefix (Closes Exod 4:27 #5 إِلَى->w3 אֶל before #3 لِهَارُونَ and
    // Exod 16:28 #4 إِلَى->w3 אֶל before #3 لِمُوسَى, where Arabic fused `אֶל` into `لِـ`!)
    if (!isGreek && /^ل/.test(canonArabicWord(comp[0].r.arWord || '')) &&
        comp.some(x => x.r.arPos > arMin && x.targetPos === origMin && /^[HA](?:C\/)?R$/.test(x.tok.morph || ''))) {
      rejected.push({ arPos: arMin, reason: 'DEFERRED_NON_MONO_BARE_PREP_STOLEN_FROM_LI_PREFIX' });
      continue;
    }

    // Zero clause-boundary tokens strictly inside (origMin, origMax)
    if (tokens.some(tk => tk.index > origMin && tk.index < origMax && isClauseBoundaryToken(isGreek, tk))) {
      rejected.push({ arPos: arMin, reason: 'DEFERRED_NON_MONO_CROSSES_CLAUSE_BOUNDARY' });
      continue;
    }

    // Strict clean-anchor safety:
    //   - Every clean anchor with arPos < arMin MUST have maxPos < origMin
    //   - Every clean anchor with arPos > arMax MUST have minPos > origMax
    //   - NO clean anchor may lie inside [arMin, arMax] or [origMin, origMax]
    let anchorOk = true;
    for (const a of cleanAnchors) {
      if (a.arPos < arMin) {
        if (a.maxPos >= origMin) { anchorOk = false; break; }
      } else if (a.arPos > arMax) {
        if (a.minPos <= origMax) { anchorOk = false; break; }
      } else {
        // Clean anchor inside [arMin, arMax]: forbidden in local inversion!
        anchorOk = false; break;
      }
    }
    if (!anchorOk) {
      rejected.push({ arPos: arMin, reason: 'DEFERRED_NON_MONO_CROSSES_CLEAN_ANCHOR' });
      continue;
    }

    // At least one member must be a content word (prevent pure function-word swaps!)
    if (!comp.some(x => x.isContent)) {
      rejected.push({ arPos: arMin, reason: 'DEFERRED_NON_MONO_NO_CONTENT_WORD' });
      continue;
    }

    invIdx++;
    const vSetId = `${vk}#${sliceName}#I${invIdx}`;
    const subSlice = comp.length === 2 ? '3A_local_2way_closed_inversion' : '3B_local_3way_closed_inversion';
    const built = [];
    let allOk = true;
    for (const m of comp) {
      const targetLoc = mkLoc(m.targetPos);
      const lr = validateCanonicalLocator({
        locator: targetLoc, isSyntactic: false, lang, book: m.r.book, ch: m.r.ch, vs: m.r.vs,
        oshbOsis, arPos: m.r.arPos, origPos: m.targetPos, morphSource: m.r.morphSource, tokenCount: tokens.length
      });
      if (!lr.ok) { allOk = false; break; }
      const rec = buildRowDiffRecordV135({
        slice: sliceName, subSlice, verseSetId: vSetId, verseSetSize: comp.length,
        r: m.r, tok: m.tok, targetPos: m.targetPos, targetLocator: targetLoc,
        lang, isGreek, witnessCount: m.witnessCount, viaStem: m.viaStem,
        allowMorphRawUpdate: false, forbidDerivedMorphChange: false
      });
      if (!rec) { allOk = false; break; }
      built.push(rec);
    }
    if (allOk && built.length === comp.length) {
      for (const rec of built) moves.push(rec);
    }
  }
  return { moves, rejected };
}

function getTargetPos(rec) {
  return rec.after.orig_word_position !== undefined ? rec.after.orig_word_position : rec.locks.orig_word_position;
}

function runIsolatedV135() {
  const t0 = Date.now();
  const sqlitePath = resolveSqliteBin();

  const actualBaseSha = sha256File(BASE_DB);
  if (actualBaseSha !== EXPECTED_V412_SHA) {
    throw new Error(`v412 baseline DB SHA mismatch: expected ${EXPECTED_V412_SHA}, got ${actualBaseSha}`);
  }
  console.log(`Verified accredited v412 isolated DB SHA-256: ${actualBaseSha}`);

  const protectedSet = loadProtectedAdjudicatedVerses();
  const baseProtectedFp = computeProtectedRegistryFingerprint(BASE_DB, protectedSet, sqlitePath);
  const { oshbByBook, sblByBook } = loadAllSources();

  const statusMap = new Map();
  let totalRows = 0, cleanRows = 0, alertedRows = 0;
  for (const l of fs.readFileSync(BASE_STATUS, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const [id, , , ov, lex, surf, morph, loc] = l.split('\t');
    const st = { overall: ov === '1', lexical: lex === '1', lemmaSurface: surf === '1', morphology: morph === '1', sourceLocator: loc === '1' };
    statusMap.set(id, st);
    totalRows++;
    if (st.overall) cleanRows++; else alertedRows++;
  }

  const witnessIdx = buildOutsideVerseCleanWitnessIndex(BASE_DB, statusMap, sqlitePath, ROOT);
  const tmpSql = path.join(ROOT, 'scratch/_tmp_v135_dump.sql');
  const tmpWm = path.join(ROOT, 'scratch/_tmp_v135_wm.tsv');
  const tmpWms = path.join(ROOT, 'scratch/_tmp_v135_wms.tsv');
  fs.writeFileSync(tmpSql,
    `.mode tabs\n.headers off\n` +
    `.output ${tmpWm.replace(/\\/g, '/')}\n` +
    `SELECT wm.id, vr.book_id, vr.chapter_num, vr.verse_num, wm.ar_word_position, wm.ar_word, COALESCE(wm.orig_word_position,''), COALESCE(wm.strongs_id,''), COALESCE(wm.orig_word,''), COALESCE(wm.orig_surface,''), COALESCE(wm.orig_morphology,''), COALESCE(wm.morph_pos,''), COALESCE(wm.morph_stem,''), COALESCE(wm.morph_tense,''), COALESCE(wm.morph_voice,''), COALESCE(wm.morph_mood,''), COALESCE(wm.morph_person,''), COALESCE(wm.morph_number,''), COALESCE(wm.morph_gender,''), COALESCE(wm.morph_case,''), COALESCE(wm.verified_locator,''), COALESCE(wm.morph_source,''), COALESCE(wm.verified_source,''), COALESCE(wm.relation_type,'') FROM verses vr JOIN word_mappings wm ON wm.verse_id = vr.id ORDER BY vr.book_id, vr.chapter_num, vr.verse_num, wm.ar_word_position;\n` +
    `.output ${tmpWms.replace(/\\/g, '/')}\n` +
    `SELECT rowid, mapping_id, COALESCE(strongs_id,''), COALESCE(orig_word_position,''), COALESCE(link_role,''), COALESCE(link_order,1), COALESCE(orig_component,''), COALESCE(orig_morphology,''), COALESCE(morph_source,'') FROM word_mapping_strongs ORDER BY mapping_id, link_order;\n`,
    'utf8'
  );
  execFileSync(sqlitePath, [BASE_DB], { input: `.read ${tmpSql.replace(/\\/g, '/')}\n`, maxBuffer: 64 * 1024 * 1024 });

  const wmsByMap = new Map();
  for (const l of fs.readFileSync(tmpWms, 'utf8').replace(/\r/g, '').split('\n')) {
    if (!l.trim()) continue;
    const [rid, mid, sid, opos, role, lord, comp, om, msrc] = l.split('\t');
    if (!wmsByMap.has(mid)) wmsByMap.set(mid, []);
    wmsByMap.get(mid).push({
      id: +rid, strongsId: sid || null, origPos: opos ? +opos : null, role: role || null, linkOrder: +lord || 1,
      origComponent: comp || null, origMorph: om || null, morphSource: msrc || null
    });
  }
  const byVerse = new Map();
  const allRows = [];
  for (const l of fs.readFileSync(tmpWm, 'utf8').replace(/\r/g, '').split('\n')) {
    if (!l.trim()) continue;
    const [id, b, c, v, arP, arW, oP, sid, oW, oS, oM, mPos, mSt, mT, mVo, mMo, mPe, mNu, mGe, mCa, loc, mSrc, vSrc, rel] = l.split('\t');
    const book = +b, ch = +c, vs = +v;
    const vk = `${book}:${ch}:${vs}`;
    const row = {
      vk, book, ch, vs, id, arPos: +arP, arWord: arW,
      origPos: oP ? +oP : null, strongsId: sid || null, origWord: oW || null, origSurface: oS || null, origMorph: oM || null,
      morphPos: mPos || null, morphStem: mSt || null, morphTense: mT || null,
      morphVoice: mVo || null, morphMood: mMo || null, morphPerson: mPe || null,
      morphNumber: mNu || null, morphGender: mGe || null, morphCase: mCa || null,
      locator: loc || null, morphSource: mSrc || null, verifiedSource: vSrc || null,
      relType: rel || null,
      wms: wmsByMap.get(id) || [],
      st: statusMap.get(id)
    };
    if (!byVerse.has(vk)) byVerse.set(vk, []);
    byVerse.get(vk).push(row);
    allRows.push(row);
  }
  for (const p of [tmpSql, tmpWm, tmpWms]) if (fs.existsSync(p)) fs.unlinkSync(p);

  const stemIdx = buildContentStemWitnessIndexV129(allRows);
  const lexIdx = buildLexiconArabicStemIndexV131(BASE_DB, sqlitePath);

  const s1 = [], s2 = [], s3 = [], s4 = [];
  const deferredReasons = { slice1: {}, slice2: {}, slice3: {}, slice4: {} };
  const incRej = (bucket, reason) => { bucket[reason] = (bucket[reason] || 0) + 1; };

  for (const [vk, rows] of byVerse.entries()) {
    if (protectedSet.has(vk)) continue;
    const [book, ch, vs] = vk.split(':').map(Number);
    const isGreek = book >= 40;
    const lang = isGreek ? 'greek' : (isBiblicalAramaicVerse(book, ch, vs) ? 'aramaic' : 'hebrew');
    let bhsCh = ch, bhsVs = vs, tokens = null;
    if (isGreek) tokens = sblByBook[book] ? sblByBook[book].get(`${ch}:${vs}`) : null;
    else {
      [bhsCh, bhsVs] = getBhsChapterVerse(book, ch, vs);
      tokens = oshbByBook[book] ? oshbByBook[book].get(`${OT_BOOK_MAP[book]}.${bhsCh}.${bhsVs}`) : null;
    }
    if (!tokens || !tokens.length) continue;

    const usedIds = new Set();
    const usedTargets = new Set();
    const addMoves = (targetArr, moves) => {
      for (const m of moves) { targetArr.push(m); usedIds.add(m.id); usedTargets.add(getTargetPos(m)); }
    };

    if (lang === 'aramaic') {
      const r4a = solveVerseSlice1OccupiedOutsideV135({
        sliceName: 'slice4_aramaic_complementary_unblock',
        book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexIdx,
        excludeRowIds: usedIds, reservedTargetPositions: usedTargets
      });
      addMoves(s4, r4a.moves);
      for (const x of r4a.rejected) incRej(deferredReasons.slice4, x.reason);

      const r4b = solveVerseSlice2H4480NullBlockerV135({
        sliceName: 'slice4_aramaic_complementary_unblock',
        book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexIdx,
        excludeRowIds: usedIds, reservedTargetPositions: usedTargets
      });
      addMoves(s4, r4b.moves);
      for (const x of r4b.rejected) incRej(deferredReasons.slice4, x.reason);

      const r4c = solveVerseSlice3LocalInversionsV135({
        sliceName: 'slice4_aramaic_complementary_unblock',
        book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexIdx,
        excludeRowIds: usedIds, reservedTargetPositions: usedTargets
      });
      addMoves(s4, r4c.moves);
      for (const x of r4c.rejected) incRej(deferredReasons.slice4, x.reason);
    } else {
      const r1 = solveVerseSlice1OccupiedOutsideV135({
        sliceName: 'slice1_occupied_outside_joint_unblock_heb_grk',
        book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexIdx,
        excludeRowIds: usedIds, reservedTargetPositions: usedTargets
      });
      addMoves(s1, r1.moves);
      for (const x of r1.rejected) incRej(deferredReasons.slice1, x.reason);

      const r2 = solveVerseSlice2H4480NullBlockerV135({
        sliceName: 'slice2_null_blocker_h4480_joint_unblock',
        book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexIdx,
        excludeRowIds: usedIds, reservedTargetPositions: usedTargets
      });
      addMoves(s2, r2.moves);
      for (const x of r2.rejected) incRej(deferredReasons.slice2, x.reason);

      const r3 = solveVerseSlice3LocalInversionsV135({
        sliceName: 'slice3_local_non_monotonic_closed_inversions',
        book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexIdx,
        excludeRowIds: usedIds, reservedTargetPositions: usedTargets
      });
      addMoves(s3, r3.moves);
      for (const x of r3.rejected) incRej(deferredReasons.slice3, x.reason);
    }
  }

  const slicesArr = [s1, s2, s3, s4];
  const idSets = slicesArr.map(arr => new Set(arr.map(x => x.id)));
  let totalOverlap = 0;
  for (let i = 0; i < idSets.length; i++) {
    for (let j = i + 1; j < idSets.length; j++) {
      for (const id of idSets[i]) if (idSets[j].has(id)) totalOverlap++;
    }
  }
  if (totalOverlap > 0) throw new Error(`Slice overlap detected: ${totalOverlap}`);

  const unionDiffs = [...s1, ...s2, ...s3, ...s4];
  const writeDiff = (relPath, arr) => {
    const full = path.join(ROOT, relPath);
    fs.writeFileSync(full, arr.map(x => JSON.stringify(x)).join('\n') + (arr.length ? '\n' : ''), 'utf8');
    return { path: relPath, sha256: sha256File(full) };
  };

  const f1 = writeDiff('scripts/engine_v1_35_slice1_occupied_unblock_diff.jsonl', s1);
  const f2 = writeDiff('scripts/engine_v1_35_slice2_h4480_unblock_diff.jsonl', s2);
  const f3 = writeDiff('scripts/engine_v1_35_slice3_local_inversions_diff.jsonl', s3);
  const f4 = writeDiff('scripts/engine_v1_35_slice4_aramaic_diff.jsonl', s4);
  const fU = writeDiff('scripts/engine_v1_35_union_frozen_diff.jsonl', unionDiffs);

  const buildIsoDb = (relOut, arr) => {
    const outPath = path.join(ROOT, relOut);
    fs.copyFileSync(BASE_DB, outPath);
    if (arr.length > 0) applyV128DiffRecordsAtomically(outPath, arr, sqlitePath);
    const afterFp = computeProtectedRegistryFingerprint(outPath, protectedSet, sqlitePath);
    const eq = verifyProtectedFingerprintsEqual(baseProtectedFp, afterFp);
    if (!eq.identical) throw new Error(`Protected fingerprint drifted on ${relOut}: ${JSON.stringify(eq)}`);
    return { path: relOut, isolatedDbSha256: sha256File(outPath), protectedIdentical: eq };
  };

  const d1 = buildIsoDb('scratch/isolated_v1_35_slice1.db', s1);
  const d2 = buildIsoDb('scratch/isolated_v1_35_slice2.db', s2);
  const d3 = buildIsoDb('scratch/isolated_v1_35_slice3.db', s3);
  const d4 = buildIsoDb('scratch/isolated_v1_35_slice4.db', s4);
  const dU = buildIsoDb('scratch/isolated_v1_35_union.db', unionDiffs);

  const summarizeSlice = (arr, fObj, dObj) => {
    const byLang = {}, subSlices = {};
    let viaStemCount = 0;
    for (const x of arr) {
      byLang[x.lang] = (byLang[x.lang] || 0) + 1;
      subSlices[x.subSlice] = (subSlices[x.subSlice] || 0) + 1;
      if (x.viaStem) viaStemCount++;
    }
    return {
      rows: arr.length,
      verses: new Set(arr.map(x => x.vk)).size,
      subSlices, byLang, viaStemWitnessCount: viaStemCount,
      diffPath: fObj.path, diffSha256: fObj.sha256,
      isolatedDbSha256: dObj.isolatedDbSha256,
      protectedIdentical: dObj.protectedIdentical
    };
  };
  const sortObj = (o) => Object.fromEntries(Object.entries(o).sort((a, b) => b[1] - a[1]));

  const summary = {
    engine: 'Engine v1.35',
    accreditedV412Commit: '288d7f2a2a7d8c73f9122760e4bf6a4ab41f1cae',
    accreditedV412DbSha256: EXPECTED_V412_SHA,
    baselineV412Stats: { totalRows, cleanRows, alertedRows, completeVerses: 3041 },
    elapsedMs: Date.now() - t0,
    deferredReasonsBySlice: {
      slice1: sortObj(deferredReasons.slice1),
      slice2: sortObj(deferredReasons.slice2),
      slice3: sortObj(deferredReasons.slice3),
      slice4: sortObj(deferredReasons.slice4)
    },
    slices: {
      slice1_occupied_outside_joint_unblock_heb_grk: summarizeSlice(s1, f1, d1),
      slice2_null_blocker_h4480_joint_unblock: summarizeSlice(s2, f2, d2),
      slice3_local_non_monotonic_closed_inversions: summarizeSlice(s3, f3, d3),
      slice4_aramaic_complementary_unblock: summarizeSlice(s4, f4, d4),
      union_all_four: {
        rows: unionDiffs.length,
        verses: new Set(unionDiffs.map(x => x.vk)).size,
        byLang: unionDiffs.reduce((acc, x) => { acc[x.lang] = (acc[x.lang] || 0) + 1; return acc; }, {}),
        overlapBetweenSlices: totalOverlap,
        diffPath: fU.path, diffSha256: fU.sha256,
        isolatedDbSha256: dU.isolatedDbSha256,
        protectedIdentical: dU.protectedIdentical,
        protectedWordMappingsSha256: baseProtectedFp.wordMappingsSha256,
        protectedWordMappingStrongsSha256: baseProtectedFp.wordMappingStrongsSha256
      }
    }
  };

  fs.writeFileSync(path.join(ROOT, 'scripts/engine_v1_35_inventory_and_summary.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8');

  console.log('\n=== ENGINE v1.35 CONSOLIDATED 4-SLICE FROZEN DIFFS & ISOLATED DBs ===');
  console.log(`Slice 1 (Occupied Unblock)  : ${s1.length} rows / ${summary.slices.slice1_occupied_outside_joint_unblock_heb_grk.verses} verses | sub=${JSON.stringify(summary.slices.slice1_occupied_outside_joint_unblock_heb_grk.subSlices)} | byLang=${JSON.stringify(summary.slices.slice1_occupied_outside_joint_unblock_heb_grk.byLang)}`);
  console.log(`Slice 2 (H4480 NULL Unblock): ${s2.length} rows / ${summary.slices.slice2_null_blocker_h4480_joint_unblock.verses} verses | byLang=${JSON.stringify(summary.slices.slice2_null_blocker_h4480_joint_unblock.byLang)}`);
  console.log(`Slice 3 (Local Inversions)  : ${s3.length} rows / ${summary.slices.slice3_local_non_monotonic_closed_inversions.verses} verses | sub=${JSON.stringify(summary.slices.slice3_local_non_monotonic_closed_inversions.subSlices)} | byLang=${JSON.stringify(summary.slices.slice3_local_non_monotonic_closed_inversions.byLang)}`);
  console.log(`Slice 4 (Aramaic Track)     : ${s4.length} rows / ${summary.slices.slice4_aramaic_complementary_unblock.verses} verses | sub=${JSON.stringify(summary.slices.slice4_aramaic_complementary_unblock.subSlices)}`);
  console.log(`Union v1.35 (1..4, 0 ovl)   : ${unionDiffs.length} rows / ${summary.slices.union_all_four.verses} verses | byLang=${JSON.stringify(summary.slices.union_all_four.byLang)} | SHA=${summary.slices.union_all_four.diffSha256.slice(0, 12)}...`);
  console.log(`Protected FPs               : identical=${summary.slices.union_all_four.protectedIdentical.identical}`);
  console.log(`Elapsed                     : ${summary.elapsedMs}ms`);
}

if (require.main === module) {
  runIsolatedV135();
}

module.exports = {
  solveVerseSlice1OccupiedOutsideV135,
  solveVerseSlice2H4480NullBlockerV135,
  solveVerseSlice3LocalInversionsV135
};
