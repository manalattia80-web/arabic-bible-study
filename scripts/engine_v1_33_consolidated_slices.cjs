/**
 * scripts/engine_v1_33_consolidated_slices.cjs
 *
 * Engine v1.33 — 4 Targeted Pairwise-Disjoint Slices on Accredited v411 Baseline:
 *   - Accredited v411 Baseline Commit: `211d4034fff2fd30d912aaa580cf27e01511c06c`
 *   - Accredited v411 Baseline DB: `scratch/v411_promoted_backup.db`
 *     SHA-256 = d312ace06bdb9b1e82981053f3503b4cef9cd42fa76c2880f6bf5bbefa502a9a
 *     (220,619 / 434,351 clean [50.7928%], 3,040 complete verses, 168/168 gates)
 *
 *   Slice 1 (`slice1_net_k2k_after_anchors_and_syntactic`):
 *     - Targets `DEFERRED_K2K_COUNT_MISMATCH`: inside a closed clean-anchor bracket `(L, R)`,
 *       subtracts source tokens already cleanly owned by clean rows or claimed by `AR_SYNTACTIC`
 *       real WMS, and accepts ONLY when the remaining alerted rows (`netGrp`) and remaining
 *       unclaimed matching tokens (`netToks`) form an EXACT `k-to-k` monotonic bijection with
 *       zero outside collisions and full contextual guards.
 *
 *   Slice 2 (`slice2_atomic_alerted_2cycle_swaps`):
 *     - Targets `DEFERRED_K2K_TARGET_OCCUPIED` & closed alerted 2-cycles (`A@wX -> wY`, `B@wY -> wX`):
 *       NEVER touches any clean row; ONLY swaps two alerted exact-triple content-word rows whose
 *       positions are exclusively owned by each other (`posClaimers === 1`), strictly local
 *       (`|arPosA - arPosB| <= 3`, `|wX - wY| <= 3`), ZERO clause boundaries between them,
 *       ZERO clean-anchor crossings, and BOTH pass all contextual + witness guards atomically (`verseSetSize = 2`).
 *
 *   Slice 3 (`slice3_h4480_compound_verified_stem_completion`):
 *     - Targets `DEFERRED_H4480_COMPOUND_REQUIRES_STEM_MORPH` safely WITHOUT overwriting any existing
 *       `orig_morphology` (`orig_morphology IS NULL` only; `DEFERRED_H4480_NON_NULL_MORPH_CONFLICT`
 *       explicitly deferred!) and WITHOUT modifying any derived `morph_*` column (`forbidDerivedMorphChange: true`):
 *       unlocks `H4480` bare `مِنْ`/`عَنْ` on `HR/Np`, `HC/R/Np`, `HR/Pr*`, `HR/Pdx*`, `HR/Tr`, `HC/R/Tr`
 *       (where `morph_pos='preposition'` remains 100% intact and zero noun/verb morphology is forced onto `مِنْ`,
 *       while `HR/Ncmsc`/`HR/Vqc` remain safely deferred!).
 *
 *   Slice 4 (`slice4_competing_tie_and_k2k_surface_completion`):
 *     - (4A) Deterministic tie-breaking of `DEFERRED_COMPETING_TIE_UNRESOLVED` using Hebrew definite-article
 *            (`HTd/`/`HRd/` vs Arabic `الـ`) and possessive-suffix (`/Sp*`) parity, strictly preserving
 *            `DEFERRED_NON_ADJACENT_TIE_NOT_CLOSER` (Ps 78:38 #11/#15) and `1 Cor 15:40 #6/#9`.
 *     - (4B) `DEFERRED_K2K_MEMBER_NOT_EXACT_OR_AT_POS` verified-position 0-move completion with BHS locator sync.
 *
 * Also records a full structural gap inventory of the 213,732 remaining alerted rows for v1.34+ planning.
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
const EXPECTED_V411_SHA = 'd312ace06bdb9b1e82981053f3503b4cef9cd42fa76c2880f6bf5bbefa502a9a';
const AR_H4480_BARE_PREP_RE = /^(?:[وف])?(?:من|عن)$/;
const COPULA_IDS = new Set(['G1510', 'G1096', 'H1961', 'H1934']);
const AR_COPULA_VERB_RE = /^(?:[وفل])?(?:كان|كانت|كانوا|كانا|كانتا|كنت|كنتم|كنا|يكون|تكون|يكونوا|يكونون|اكون|نكون|صار|صارت|صاروا|صرت|يصير|تصير|ليس|ليست|ليسوا|لست|لستم|لسنا)$/;

function sha256File(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}
function normNull(v) {
  return (v === null || v === undefined || v === '') ? null : String(v);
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
  if (isGreek) {
    return /^(?:C-|RR|RI)\b/.test(m) || ['γάρ', 'δέ', 'ἀλλά', 'ὅτι', 'καί', 'οὖν', 'ἐάν', 'εἰ', 'ἵνα', 'ὥστε'].includes(tok.lemma);
  }
  return /^(?:HC|HTr|AC|ATr)(?:$|\/)/.test(m);
}
function crossesAnyAnchor(arPos, targetPos, anchors, selfIds) {
  const skip = selfIds instanceof Set ? selfIds : new Set([selfIds]);
  for (const a of anchors) {
    if (skip.has(a.id)) continue;
    if (a.arPos < arPos && a.maxPos >= targetPos) return true;
    if (a.arPos > arPos && a.minPos <= targetPos) return true;
  }
  return false;
}
function computeInversionSpans(anchors) {
  const spans = [];
  for (let i = 0; i < anchors.length; i++) {
    for (let j = i + 1; j < anchors.length; j++) {
      if (anchors[i].minPos > anchors[j].maxPos) {
        spans.push({ lo: anchors[j].minPos, hi: anchors[i].maxPos, arLo: anchors[i].arPos, arHi: anchors[j].arPos });
      }
    }
  }
  return spans;
}
function inAnyInvSpan(arPos, pos, invSpans) {
  return invSpans.some(s => (arPos >= s.arLo && arPos <= s.arHi) || (pos >= s.lo && pos <= s.hi));
}
function tokenConsEq(r, tok, isGreek) {
  if (!r.origSurface || !tok) return false;
  if (isGreek) {
    const ts = tok.surfaceClean || tok.surface;
    if (!ts) return false;
    return r.origSurface.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase() === ts.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  }
  const ts = tok.text || tok.surface;
  if (!ts) return false;
  return stripHebrewDiacritics(r.origSurface) !== '' && stripHebrewDiacritics(r.origSurface) === stripHebrewDiacritics(ts);
}

function checkGuardsV133(r, tok, lang, vk, witnessIdx, stemIdx, isContent, lexIdx, opts = {}) {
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
  if (!isGreek && /\/Sp\d/.test(tok.morph || '') && /^(?:[وفبكل]|لل)?ال/.test(canonArabicWord(r.arWord))) {
    return { ok: false, reason: 'DEFERRED_DEFINITE_ARABIC_ON_SUFFIXED_HEBREW_TOKEN' };
  }

  const virt = {
    ...r,
    morphPos: (isGreek && r.morphPos === 'proper_noun' && /^N-\s/.test(tok.morph || '')) ? 'noun' : r.morphPos,
    origMorph: opts.allowH4480SafePrefix ? 'HR' : tok.morph,
    origSurface: isGreek ? (tok.surfaceClean || tok.surface) : (tok.text || tok.surface)
  };
  const virtTok = opts.allowH4480SafePrefix ? { ...tok, morph: 'HR' } : tok;
  const g = checkV120ContextualGuards(virt, virtTok, lang, vk, witnessIdx);
  if (g.ok) return { ok: true, witnessCount: g.witnessCount || 1, viaStem: null };

  if (g.reason === 'DEFERRED_ZERO_OUTSIDE_VERSE_CLEAN_WITNESS' && isContent && !opts.requireDirectWitnessOnly) {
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

function buildRowDiffRecordV133({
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
    if (!allowMorphRawUpdate) return null;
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
  const posClaimers = new Map();
  const cleanOrSyntacticPositions = new Set();
  for (const r of rows) {
    const posList = getRealOutsidePositions(r);
    for (const p of posList) posClaimers.set(p, (posClaimers.get(p) || 0) + 1);
    const isSynt = r.morphPos === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'));
    if ((r.st && r.st.overall) || isSynt) {
      for (const p of posList) cleanOrSyntacticPositions.add(p);
    }
    if (r.st && r.st.overall && posList.length > 0) {
      cleanAnchors.push({ id: r.id, arPos: r.arPos, minPos: posList[0], maxPos: posList[posList.length - 1], row: r });
    }
  }
  cleanAnchors.sort((a, b) => a.arPos - b.arPos);
  const invSpans = computeInversionSpans(cleanAnchors);
  return { isGreek, expectedMorphSource, oshbOsis, mkLoc, cleanAnchors, posClaimers, cleanOrSyntacticPositions, invSpans };
}

function isRowEligibleForMove(r, expectedMorphSource, book, ch, vs, bhsCh, bhsVs, isGreek) {
  if (!r.st || r.st.overall || !r.strongsId) return false;
  if (r.morphPos === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'))) return false;
  if ((r.locator && r.locator.startsWith('TR:')) || r.morphSource === 'morphgnt_tr' || r.verifiedSource === 'morphgnt_tr') return false;
  if ((r.morphSource && r.morphSource !== expectedMorphSource) || (r.verifiedSource && r.verifiedSource !== expectedMorphSource)) return false;
  if (r.relType === 'compound_phrase') return false;
  if (isGreek && r.morphPos === 'proper_noun' && !r.st.morphology) return false;
  const wms = r.wms || [];
  if (wms.length !== 1 || wms[0].role !== 'primary' || wms[0].strongsId !== r.strongsId) return false;
  if (r.locator && validateOldLocatorIdentity(r, { book, ch, vs, bhsCh, bhsVs, isGreek })) return false;
  return true;
}

/**
 * SLICE 1: Whole-Verse Net k-to-k Resolution after subtracting clean-anchor & `AR_SYNTACTIC`
 * claimed tokens for repeated Strong's lemmas (`rawToks.length >= 2`, `netToks.length < rawToks.length`,
 * `netGrp.length === netToks.length >= 1`), with strict zero clean-anchor crossing (`crossesAnyAnchor`),
 * zero outside occupation, exact-triple or verified-at-pos lock, and all contextual/witness guards.
 */
function evaluateVerseV133Slice1NetK2KAfterAnchors({
  book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx, stemIdx, lexIdx
}) {
  if (isProtected) return { moves: [], rejected: [] };
  const vk = `${book}:${ch}:${vs}`;
  const ctx = getVerseContext(book, ch, vs, bhsCh, bhsVs, lang, tokens, rows);
  const { isGreek, expectedMorphSource, oshbOsis, mkLoc, cleanAnchors, cleanOrSyntacticPositions, invSpans } = ctx;
  const rejected = [];
  const moves = [];
  const usedIds = new Set();
  const usedTargets = new Set();

  if (cleanAnchors.length < 1) return { moves, rejected };

  const byStr = new Map();
  for (const r of rows) {
    if (!r.strongsId) continue;
    if (!byStr.has(r.strongsId)) byStr.set(r.strongsId, []);
    byStr.get(r.strongsId).push(r);
  }

  for (const [sid, allGrp] of byStr.entries()) {
    if (isGreek && sid === 'G3588') continue;
    const rawToks = tokens.filter(t => {
      if (isGreek && /^RA\b/.test(t.morph || '')) return false;
      if (!isGreek && findOshbCompoundSpanAt(tokens, t.index)) return false;
      return isGreek ? (t.lemma && greekStrongsMatchesLemma(sid, t.lemma)) : (t.lemma && verifyHebrewStrongsAgainstLemma(sid, t.lemma, t.morph));
    });
    // Must be a repeated lemma in the verse where clean/AR_SYNTACTIC anchors genuinely reduce the pool
    if (rawToks.length < 2) continue;

    const netGrp = allGrp.filter(r => r.st && !r.st.overall && !usedIds.has(r.id));
    const netToks = rawToks.filter(t => !cleanOrSyntacticPositions.has(t.index) && !usedTargets.has(t.index));

    if (netGrp.length === 0) continue;
    if (netToks.length >= rawToks.length) continue; // no clean anchor reduction occurred
    if (netGrp.length !== netToks.length) {
      for (const r of netGrp) rejected.push({ arPos: r.arPos, reason: 'DEFERRED_NET_K2K_STILL_MISMATCH' });
      continue;
    }
    if (!netGrp.every(r => isRowEligibleForMove(r, expectedMorphSource, book, ch, vs, bhsCh, bhsVs, isGreek))) {
      continue;
    }

    const grpIdSet = new Set(netGrp.map(r => r.id));
    const outsideOcc = new Set();
    for (const o of rows) {
      if (grpIdSet.has(o.id)) continue;
      for (const p of getRealOutsidePositions(o)) outsideOcc.add(p);
    }
    if (netToks.some(t => outsideOcc.has(t.index))) {
      for (const r of netGrp) rejected.push({ arPos: r.arPos, reason: 'DEFERRED_NET_K2K_TARGET_OCCUPIED' });
      continue;
    }

    const sortedGrp = [...netGrp].sort((a, b) => a.arPos - b.arPos);
    const sortedToks = [...netToks].sort((a, b) => a.index - b.index);
    const built = [];
    let allOk = true, failReason = null;

    for (let j = 0; j < sortedGrp.length; j++) {
      const r = sortedGrp[j], tok = sortedToks[j];
      if (inAnyInvSpan(r.arPos, tok.index, invSpans)) {
        allOk = false; failReason = 'DEFERRED_NET_K2K_IN_INVERSION_SPAN'; break;
      }
      if (crossesAnyAnchor(r.arPos, tok.index, cleanAnchors, grpIdSet)) {
        allOk = false; failReason = 'DEFERRED_NET_K2K_CROSSES_CLEAN_ANCHOR'; break;
      }
      const isAtPos = r.origPos === tok.index;
      const isExactTriple = Boolean(tokenConsEq(r, tok, isGreek) && r.origMorph && r.origMorph === tok.morph);
      const isVerifiedAtPos = Boolean(isAtPos && r.st.lexical && r.st.sourceLocator && (!r.origMorph || r.origMorph === tok.morph));
      if (!isExactTriple && !isVerifiedAtPos) {
        allOk = false; failReason = 'DEFERRED_NET_K2K_NOT_EXACT_OR_AT_POS'; break;
      }
      const isC = isContentWordMorph(isGreek, tok.morph);
      if (!isC && !isAtPos) {
        if (!r.origPos || Math.abs(r.origPos - tok.index) > 2) {
          allOk = false; failReason = 'DEFERRED_NET_K2K_FUNCTION_WIDE'; break;
        }
        const lo = Math.min(r.origPos, tok.index), hi = Math.max(r.origPos, tok.index);
        if (tokens.some(tk => tk.index > lo && tk.index < hi && isClauseBoundaryToken(isGreek, tk))) {
          allOk = false; failReason = 'DEFERRED_NET_K2K_FUNCTION_CLAUSE'; break;
        }
      }
      if (isCopulaOrAuxRow(r) && !isAtPos && r.origPos > 0) {
        const lo = Math.min(r.origPos, tok.index), hi = Math.max(r.origPos, tok.index);
        if (tokens.some(tk => tk.index > lo && tk.index < hi && isClauseBoundaryToken(isGreek, tk))) {
          allOk = false; failReason = 'DEFERRED_COPULA_CROSSES_CLAUSE_BOUNDARY'; break;
        }
      }
      const g = checkGuardsV133(r, tok, lang, vk, witnessIdx, stemIdx, isC, lexIdx);
      if (!g.ok) { allOk = false; failReason = g.reason; break; }
      const newLoc = mkLoc(tok.index);
      const lr = validateCanonicalLocator({ locator: newLoc, isSyntactic: false, lang, book, ch, vs, oshbOsis, arPos: r.arPos, origPos: tok.index, morphSource: r.morphSource, tokenCount: tokens.length });
      if (!lr.ok) { allOk = false; failReason = 'DEFERRED_INVALID_LOCATOR'; break; }
      const subSlice = sortedGrp.length === 1
        ? (isVerifiedAtPos ? '1A_net_1to1_after_clean_at_pos' : '1B_net_1to1_after_clean_exact_shift')
        : (isVerifiedAtPos ? '1C_net_k2k_after_clean_at_pos' : '1D_net_k2k_after_clean_exact_shift');
      const rec = buildRowDiffRecordV133({
        slice: 'slice1_net_k2k_after_anchors_and_syntactic',
        subSlice,
        verseSetId: `${vk}#S1_${sid}`, verseSetSize: sortedGrp.length,
        r, tok, targetPos: tok.index, targetLocator: newLoc,
        lang, isGreek, witnessCount: g.witnessCount, viaStem: g.viaStem,
        allowMorphRawUpdate: isVerifiedAtPos && !r.origMorph, forbidDerivedMorphChange: false
      });
      if (!rec) { allOk = false; failReason = 'DEFERRED_DIFF_BUILD_FAILED'; break; }
      built.push(rec);
    }

    if (allOk && built.length === sortedGrp.length) {
      for (const rec of built) {
        moves.push(rec);
        usedIds.add(rec.id);
        const tp = Object.prototype.hasOwnProperty.call(rec.after, 'orig_word_position') ? rec.after.orig_word_position : rec.locks.orig_word_position;
        usedTargets.add(tp);
      }
    } else {
      for (const r of sortedGrp) rejected.push({ arPos: r.arPos, reason: failReason || 'DEFERRED_NET_K2K_REJECTED' });
    }
  }
  return { moves, rejected };
}

/**
 * SLICE 2: Atomic Alerted-Only 2-Cycle Swaps (`A@wX -> wY`, `B@wY -> wX`)
 *   - NEVER touches any clean row; strictly local (`|arPosA - arPosB| <= 3`, `|wX - wY| <= 3`),
 *     BOTH content words, ZERO clause boundaries between wX and wY, ZERO clean-anchor crossings,
 *     BOTH exclusively occupy each other's slot (`posClaimers === 1`), BOTH pass all guards atomically!
 */
function evaluateVerseV133Slice2AtomicAlerted2Swaps({
  book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx, stemIdx, lexIdx,
  excludeRowIds, reservedTargetPositions
}) {
  if (isProtected) return { moves: [], rejected: [] };
  const vk = `${book}:${ch}:${vs}`;
  const ctx = getVerseContext(book, ch, vs, bhsCh, bhsVs, lang, tokens, rows);
  const { isGreek, expectedMorphSource, oshbOsis, mkLoc, cleanAnchors, posClaimers } = ctx;
  const reserved = new Set(reservedTargetPositions || []);
  const rejected = [];
  const moves = [];

  const exactById = new Map();
  const rowByOrigPos = new Map();
  for (const r of rows) {
    if (r.origPos > 0) {
      if (!rowByOrigPos.has(r.origPos)) rowByOrigPos.set(r.origPos, []);
      rowByOrigPos.get(r.origPos).push(r);
    }
    if (excludeRowIds && excludeRowIds.has(r.id)) continue;
    if (!isRowEligibleForMove(r, expectedMorphSource, book, ch, vs, bhsCh, bhsVs, isGreek)) continue;
    const lemmaMs = tokens.filter(t => {
      if (isGreek && (/^RA\b/.test(t.morph || '') || r.strongsId === 'G3588')) return false;
      if (!isGreek && findOshbCompoundSpanAt(tokens, t.index)) return false;
      return isGreek ? (t.lemma && greekStrongsMatchesLemma(r.strongsId, t.lemma)) : (t.lemma && verifyHebrewStrongsAgainstLemma(r.strongsId, t.lemma, r.origMorph || t.morph));
    });
    if (lemmaMs.length !== 1) continue; // Unique lemma in verse required for non-monotonic 2-swaps!
    const t0 = lemmaMs[0];
    if (tokenConsEq(r, t0, isGreek) && r.origMorph && r.origMorph === t0.morph && t0.index !== r.origPos) {
      exactById.set(r.id, { r, tok: t0 });
    }
  }

  const usedIds = new Set();
  const usedTargets = new Set();

  for (const [idA, A] of exactById.entries()) {
    if (usedIds.has(idA)) continue;
    const wX = A.r.origPos, wY = A.tok.index;
    if (!wX || !wY || reserved.has(wX) || reserved.has(wY) || usedTargets.has(wX) || usedTargets.has(wY)) continue;
    if ((posClaimers.get(wX) || 0) !== 1 || (posClaimers.get(wY) || 0) !== 1) continue;

    const peersAtY = rowByOrigPos.get(wY) || [];
    if (peersAtY.length !== 1) continue;
    const rB = peersAtY[0];
    if (rB.id === idA || usedIds.has(rB.id)) continue;
    if (rB.st && rB.st.overall) {
      rejected.push({ arPos: A.r.arPos, reason: 'DEFERRED_SWAP_TARGET_IS_CLEAN' });
      continue;
    }
    const B = exactById.get(rB.id);
    if (!B || B.tok.index !== wX) continue;

    // Strict adjacent local syntactic inversion swap guards
    if (Math.abs(A.r.arPos - B.r.arPos) !== 1 || Math.abs(wX - wY) !== 1) {
      rejected.push({ arPos: A.r.arPos, reason: 'DEFERRED_SWAP_NON_LOCAL' });
      rejected.push({ arPos: B.r.arPos, reason: 'DEFERRED_SWAP_NON_LOCAL' });
      continue;
    }
    const isStrictSwapContent = (m) => {
      if (!m) return false;
      return isGreek ? /^(?:N-|V-|A-)\s/.test(m) : /^[HA](?:C\/)?(?:Td\/)?(?:N|V|A)/.test(m);
    };
    const isSwapArFunc = (w) => /^(?:الي|في|من|عن|علي|لدي|امام|الا|لا|فلا|ولا|لم|لن|ما|ان|هل|اما|واما|فاما|هو|هي|هم|هن|انت|انتم|نحن|انا)$/.test(canonArabicWord(w || ''));
    if (!isStrictSwapContent(A.tok.morph) || !isStrictSwapContent(B.tok.morph) ||
        (isGreek && (A.r.strongsId === 'G1510' || B.r.strongsId === 'G1510'))) {
      rejected.push({ arPos: A.r.arPos, reason: 'DEFERRED_SWAP_NON_CONTENT' });
      rejected.push({ arPos: B.r.arPos, reason: 'DEFERRED_SWAP_NON_CONTENT' });
      continue;
    }
    if (isSwapArFunc(A.r.arWord) || isSwapArFunc(B.r.arWord)) {
      rejected.push({ arPos: A.r.arPos, reason: 'DEFERRED_SWAP_ARABIC_FUNCTION_WORD' });
      rejected.push({ arPos: B.r.arPos, reason: 'DEFERRED_SWAP_ARABIC_FUNCTION_WORD' });
      continue;
    }
    const isKullWrongStrongs = (r) => /^(?:[وفبل])?كل$/.test(canonArabicWord(r.arWord || '')) && !/^(?:H3605|H3606|G3956|G1538)$/.test(r.strongsId || '');
    if (isKullWrongStrongs(A.r) || isKullWrongStrongs(B.r)) {
      rejected.push({ arPos: A.r.arPos, reason: 'DEFERRED_QUANTIFIER_KULL_WRONG_STRONGS' });
      rejected.push({ arPos: B.r.arPos, reason: 'DEFERRED_QUANTIFIER_KULL_WRONG_STRONGS' });
      continue;
    }
    if (!isGreek) {
      const hasVavMismatch = (r, tok) => {
        const srcVav = /^[HA]C\//.test(tok.morph || '');
        const arC = canonArabicWord(r.arWord || '');
        const arVav = arC.length >= 4 && /^[وف]/.test(arC);
        return (srcVav && !arVav) || (!srcVav && arVav && /^[HA](?:Td\/)?N/.test(tok.morph || ''));
      };
      if (hasVavMismatch(A.r, A.tok) || hasVavMismatch(B.r, B.tok)) {
        rejected.push({ arPos: A.r.arPos, reason: 'DEFERRED_SWAP_VAV_PARITY_MISMATCH' });
        rejected.push({ arPos: B.r.arPos, reason: 'DEFERRED_SWAP_VAV_PARITY_MISMATCH' });
        continue;
      }
      const isDefPluralParticipleMismatch = (r, tok) => {
        if (!/^[HA]Td\/V..[mf]p/.test(tok.morph || '')) return false;
        const arC = canonArabicWord(r.arWord || '');
        return !/(?:ون|ين|وا|ات)$/.test(arC);
      };
      if (isDefPluralParticipleMismatch(A.r, A.tok) || isDefPluralParticipleMismatch(B.r, B.tok)) {
        rejected.push({ arPos: A.r.arPos, reason: 'DEFERRED_SWAP_PARTICIPLE_NUMBER_MISMATCH' });
        rejected.push({ arPos: B.r.arPos, reason: 'DEFERRED_SWAP_PARTICIPLE_NUMBER_MISMATCH' });
        continue;
      }
    }
    // Require unique Arabic core word in the verse for both swapped members (prevents shifted duplicate Arabic words masquerading as a 2-swap)
    const arCore = (w) => {
      let c = canonArabicWord(w || '');
      c = c.replace(/^[وفبل]/, '').replace(/^ال/, '').replace(/(?:ون|ين|وا|ات|هم|هن|كم|كن|ها|نا)$/, '');
      return c.length >= 3 ? c : canonArabicWord(w || '');
    };
    const coreA = arCore(A.r.arWord), coreB = arCore(B.r.arWord);
    const countCoreA = rows.filter(x => arCore(x.arWord) === coreA).length;
    const countCoreB = rows.filter(x => arCore(x.arWord) === coreB).length;
    if (countCoreA > 1 || countCoreB > 1) {
      rejected.push({ arPos: A.r.arPos, reason: 'DEFERRED_SWAP_DUPLICATE_ARABIC_IN_VERSE' });
      rejected.push({ arPos: B.r.arPos, reason: 'DEFERRED_SWAP_DUPLICATE_ARABIC_IN_VERSE' });
      continue;
    }
    const lo = Math.min(wX, wY), hi = Math.max(wX, wY);
    if (tokens.some(tk => tk.index > lo && tk.index < hi && isClauseBoundaryToken(isGreek, tk))) {
      rejected.push({ arPos: A.r.arPos, reason: 'DEFERRED_SWAP_CROSSES_CLAUSE_BOUNDARY' });
      rejected.push({ arPos: B.r.arPos, reason: 'DEFERRED_SWAP_CROSSES_CLAUSE_BOUNDARY' });
      continue;
    }
    const majorPos = (m) => {
      if (!m) return null;
      if (isGreek) return m.slice(0, 2);
      const mm = m.match(/^[HA](?:C\/)?(?:Td\/)?([NVA])/);
      return mm ? mm[1] : null;
    };
    const posA = majorPos(A.tok.morph), posB = majorPos(B.tok.morph);
    const hasUnclaimedSamePosNeighbor = [lo - 1, hi + 1].some(adjIdx => {
      if (adjIdx < 1 || adjIdx > tokens.length) return false;
      if ((posClaimers.get(adjIdx) || 0) > 0) return false;
      const adjTok = tokens.find(t => t.index === adjIdx);
      const adjP = adjTok ? majorPos(adjTok.morph) : null;
      return adjP && (adjP === posA || adjP === posB);
    });
    if (hasUnclaimedSamePosNeighbor) {
      rejected.push({ arPos: A.r.arPos, reason: 'DEFERRED_SWAP_ADJACENT_UNCLAIMED_SAME_POS' });
      rejected.push({ arPos: B.r.arPos, reason: 'DEFERRED_SWAP_ADJACENT_UNCLAIMED_SAME_POS' });
      continue;
    }
    const pairSet = new Set([A.r.id, B.r.id]);
    if (crossesAnyAnchor(A.r.arPos, wY, cleanAnchors, pairSet) || crossesAnyAnchor(B.r.arPos, wX, cleanAnchors, pairSet)) {
      rejected.push({ arPos: A.r.arPos, reason: 'DEFERRED_SWAP_CROSSES_CLEAN_ANCHOR' });
      rejected.push({ arPos: B.r.arPos, reason: 'DEFERRED_SWAP_CROSSES_CLEAN_ANCHOR' });
      continue;
    }

    const gA = checkGuardsV133(A.r, A.tok, lang, vk, witnessIdx, stemIdx, true, lexIdx);
    const gB = checkGuardsV133(B.r, B.tok, lang, vk, witnessIdx, stemIdx, true, lexIdx);
    if (!gA.ok || !gB.ok) {
      rejected.push({ arPos: A.r.arPos, reason: gA.ok ? 'DEFERRED_SWAP_PEER_FAILED_GUARD' : gA.reason });
      rejected.push({ arPos: B.r.arPos, reason: gB.ok ? 'DEFERRED_SWAP_PEER_FAILED_GUARD' : gB.reason });
      continue;
    }
    if (gA.viaStem || gB.viaStem || gA.witnessCount < 3 || gB.witnessCount < 3) {
      rejected.push({ arPos: A.r.arPos, reason: 'DEFERRED_SWAP_LOW_OR_STEM_WITNESS' });
      rejected.push({ arPos: B.r.arPos, reason: 'DEFERRED_SWAP_LOW_OR_STEM_WITNESS' });
      continue;
    }

    const locA = mkLoc(wY), locB = mkLoc(wX);
    const lrA = validateCanonicalLocator({ locator: locA, isSyntactic: false, lang, book, ch, vs, oshbOsis, arPos: A.r.arPos, origPos: wY, morphSource: A.r.morphSource, tokenCount: tokens.length });
    const lrB = validateCanonicalLocator({ locator: locB, isSyntactic: false, lang, book, ch, vs, oshbOsis, arPos: B.r.arPos, origPos: wX, morphSource: B.r.morphSource, tokenCount: tokens.length });
    if (!lrA.ok || !lrB.ok) continue;

    const setId = `${vk}#S2_SWAP_${A.r.arPos}_${B.r.arPos}`;
    const recA = buildRowDiffRecordV133({
      slice: 'slice2_atomic_alerted_2cycle_swaps', subSlice: '2A_local_content_alerted_2cycle_swap',
      verseSetId: setId, verseSetSize: 2,
      r: A.r, tok: A.tok, targetPos: wY, targetLocator: locA,
      lang, isGreek, witnessCount: gA.witnessCount, viaStem: gA.viaStem,
      allowMorphRawUpdate: false, forbidDerivedMorphChange: false
    });
    const recB = buildRowDiffRecordV133({
      slice: 'slice2_atomic_alerted_2cycle_swaps', subSlice: '2A_local_content_alerted_2cycle_swap',
      verseSetId: setId, verseSetSize: 2,
      r: B.r, tok: B.tok, targetPos: wX, targetLocator: locB,
      lang, isGreek, witnessCount: gB.witnessCount, viaStem: gB.viaStem,
      allowMorphRawUpdate: false, forbidDerivedMorphChange: false
    });
    if (recA && recB) {
      moves.push(recA, recB);
      usedIds.add(A.r.id); usedIds.add(B.r.id);
      usedTargets.add(wX); usedTargets.add(wY);
    }
  }
  return { moves, rejected };
}

/**
 * SLICE 3: Safe H4480 Compound Prefix Completion on Proper-Noun / Particle / Pronoun Stems
 *   - Strictly `orig_morphology IS NULL` (DEFERRED_H4480_NON_NULL_MORPH_CONFLICT explicitly deferred!)
 *   - Strictly `forbidDerivedMorphChange: true` (ZERO derived `morph_*` edits — `morph_pos='preposition'` untouched!)
 *   - Unlocks `HR/Np`, `HC/R/Np`, `HR/Pr*`, `HR/Pdx*`, `HR/Tr`, `HC/R/Tr` while strictly rejecting `HR/Ncmsc`/`HR/Vqc`!
 */
function evaluateVerseV133Slice3H4480CompoundStemSafe({
  book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx, stemIdx, lexIdx,
  excludeRowIds, reservedTargetPositions
}) {
  if (isProtected || lang === 'greek') return { records: [], rejected: [] };
  const vk = `${book}:${ch}:${vs}`;
  const ctx = getVerseContext(book, ch, vs, bhsCh, bhsVs, lang, tokens, rows);
  const { expectedMorphSource, oshbOsis, mkLoc, cleanAnchors } = ctx;
  const reserved = new Set(reservedTargetPositions || []);
  const records = [];
  const rejected = [];

  for (const r of rows) {
    if (excludeRowIds && excludeRowIds.has(r.id)) continue;
    if (!r.st || r.st.overall || !r.st.lexical || r.strongsId !== 'H4480') continue;
    if (r.morphPos !== 'preposition' || r.relType === 'compound_phrase') continue;
    if ((r.morphSource && r.morphSource !== expectedMorphSource) || (r.verifiedSource && r.verifiedSource !== expectedMorphSource)) continue;
    const wms = r.wms || [];
    if (wms.length !== 1 || wms[0].role !== 'primary' || wms[0].strongsId !== 'H4480') continue;
    if (!r.origPos || r.origPos <= 0 || r.origPos > tokens.length || reserved.has(r.origPos)) continue;

    const tok = tokens.find(t => t.index === r.origPos);
    if (!tok || !tok.morph || !tok.lemma) continue;
    if (findOshbCompoundSpanAt(tokens, tok.index)) continue;
    if (checkPrefixOnlyPrepOnCompoundTokenGuard(r, tok, false).ok) continue;
    if (!/^(?:c\/)?m\//.test(tok.lemma.trim())) continue;

    const arCanon = canonArabicWord(r.arWord || '');
    if (!AR_H4480_BARE_PREP_RE.test(arCanon)) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_H4480_ARABIC_NOT_BARE_MIN_AN' });
      continue;
    }
    if (/^[HA]C\/R\//.test(tok.morph || '') && !/^[وف]/.test(arCanon)) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_H4480_VAV_CONJ_MISMATCH' });
      continue;
    }
    // Verify the immediately following Arabic word (`arPos + 1`) actually matches the stem of this SAME compound token!
    const nextArRow = rows.find(x => x.arPos === r.arPos + 1);
    if (!nextArRow || !nextArRow.strongsId || !verifyHebrewStrongsAgainstLemma(nextArRow.strongsId, tok.lemma, tok.morph)) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_H4480_NEXT_ARABIC_STEM_MISMATCH' });
      continue;
    }
    if (r.origMorph) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_H4480_NON_NULL_MORPH_CONFLICT' });
      continue;
    }
    if (rows.filter(o => o.strongsId === 'H4480' && o.origPos === r.origPos).length !== 1) continue;
    if (crossesAnyAnchor(r.arPos, r.origPos, cleanAnchors, r.id)) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_CROSSES_CLEAN_ANCHOR' });
      continue;
    }

    // Must NOT require any derived morph_* edit (automatically rejects HR/Ncmsc, HR/Ncmsa, HR/Vqc, etc.!)
    const curDerived = {
      morphPos: normNull(r.morphPos), morphStem: normNull(r.morphStem), morphTense: normNull(r.morphTense),
      morphVoice: normNull(r.morphVoice), morphMood: normNull(r.morphMood), morphPerson: normNull(r.morphPerson),
      morphNumber: normNull(r.morphNumber), morphGender: normNull(r.morphGender), morphCase: normNull(r.morphCase)
    };
    if (verifyAuditorDerivedMorphExact(lang, tok.morph, tok.morph, curDerived) !== null) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_H4480_STEM_NOUN_VERB_MORPH_NOT_PREPOSITION' });
      continue;
    }
    // Must be HR/Np, HC/R/Np, HR/Tr, HC/R/Tr, HR/Pdx*, HR/Pr* (since HR/R & HR/D were already done in v1.32!)
    if (!/(?:^|\/)(?:Np|Tr|Pdx|Pr|Ti|Tn|Tm)/.test(tok.morph)) continue;

    const mask = `${r.st.lexical ? 1 : 0}${r.st.lemmaSurface ? 1 : 0}${r.st.morphology ? 1 : 0}${r.st.sourceLocator ? 1 : 0}`;
    const needsLocSync = mask === '1000' || mask === '1100' || mask === '1010' || mask === '1110';
    const targetLoc = needsLocSync ? mkLoc(r.origPos) : r.locator;
    if (needsLocSync) {
      const lr = validateCanonicalLocator({ locator: targetLoc, isSyntactic: false, lang, book, ch, vs, oshbOsis, arPos: r.arPos, origPos: r.origPos, morphSource: r.morphSource, tokenCount: tokens.length });
      if (!lr.ok) continue;
    } else if (validateOldLocatorIdentity(r, { book, ch, vs, bhsCh, bhsVs, isGreek: false })) continue;

    const g = checkGuardsV133(r, tok, lang, vk, witnessIdx, stemIdx, false, lexIdx, { allowH4480SafePrefix: true });
    if (!g.ok) { rejected.push({ arPos: r.arPos, reason: g.reason }); continue; }

    const subSlice = /\/Np(?:$|\/)/.test(tok.morph) ? '3A_h4480_on_proper_noun_Np' : '3B_h4480_on_pronoun_or_relative_particle';
    const rec = buildRowDiffRecordV133({
      slice: 'slice3_h4480_compound_verified_stem_completion', subSlice,
      verseSetId: `${r.id}#S3`, verseSetSize: 1,
      r, tok, targetPos: r.origPos, targetLocator: targetLoc,
      lang, isGreek: false, witnessCount: g.witnessCount, viaStem: g.viaStem,
      allowMorphRawUpdate: true, forbidDerivedMorphChange: true
    });
    if (rec) records.push(rec);
  }
  return { records, rejected };
}

/**
 * SLICE 4: Competing-Tie Definite-Article & Suffix Parity Tie-Breaker (`4A`)
 */
function evaluateVerseV133Slice4CompetingParityTieBreak({
  book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx, stemIdx, lexIdx,
  excludeRowIds, reservedTargetPositions
}) {
  if (isProtected || lang === 'greek') return { moves: [], rejected: [] };
  const vk = `${book}:${ch}:${vs}`;
  const ctx = getVerseContext(book, ch, vs, bhsCh, bhsVs, lang, tokens, rows);
  const { expectedMorphSource, oshbOsis, mkLoc, cleanAnchors, invSpans } = ctx;
  const reserved = new Set(reservedTargetPositions || []);
  const rejected = [];

  const claimsByPos = new Map();
  for (const r of rows) {
    if (excludeRowIds && excludeRowIds.has(r.id)) continue;
    if (!isRowEligibleForMove(r, expectedMorphSource, book, ch, vs, bhsCh, bhsVs, false)) continue;
    const ms = tokens.filter(t => {
      if (findOshbCompoundSpanAt(tokens, t.index)) return false;
      if (!(t.lemma && verifyHebrewStrongsAgainstLemma(r.strongsId, t.lemma, r.origMorph || t.morph))) return false;
      return tokenConsEq(r, t, false) && r.origMorph && r.origMorph === t.morph;
    });
    if (ms.length === 1) {
      const t = ms[0];
      if (!claimsByPos.has(t.index)) claimsByPos.set(t.index, []);
      claimsByPos.get(t.index).push({ r, t });
    }
  }

  const evalOne = ({ r, t }) => {
    if (t.index === r.origPos) return { ok: false, reason: 'ALREADY_AT_POS' };
    if (inAnyInvSpan(r.arPos, t.index, invSpans)) return { ok: false, reason: 'DEFERRED_BRACKET_IN_INVERSION_ZONE' };
    if (crossesAnyAnchor(r.arPos, t.index, cleanAnchors, r.id)) return { ok: false, reason: 'DEFERRED_CROSSES_CLEAN_ANCHOR' };
    if (isCopulaOrAuxRow(r) && r.origPos > 0) {
      const lo = Math.min(r.origPos, t.index), hi = Math.max(r.origPos, t.index);
      if (tokens.some(tk => tk.index > lo && tk.index < hi && isClauseBoundaryToken(false, tk))) {
        return { ok: false, reason: 'DEFERRED_COPULA_CROSSES_CLAUSE_BOUNDARY' };
      }
    }
    const isC = isContentWordMorph(false, t.morph);
    if (!isC) {
      let leftA = null, rightA = null;
      for (const a of cleanAnchors) {
        if (a.id === r.id) continue;
        if (a.arPos < r.arPos && a.maxPos < t.index) leftA = a;
        else if (a.arPos > r.arPos && a.minPos > t.index && !rightA) rightA = a;
      }
      if (!leftA || !rightA || (r.arPos - leftA.arPos) > 2 || (rightA.arPos - r.arPos) > 2 ||
          (t.index - leftA.maxPos) > 3 || (rightA.minPos - t.index) > 3) {
        return { ok: false, reason: 'DEFERRED_FUNCTION_WORD_UNBRACKETED' };
      }
    }
    return checkGuardsV133(r, t, lang, vk, witnessIdx, stemIdx, isC, lexIdx);
  };

  const candidates = [];
  for (const [pos, arr] of claimsByPos.entries()) {
    if (arr.length !== 2 || reserved.has(pos)) continue;
    const e0 = evalOne(arr[0]), e1 = evalOne(arr[1]);
    if (!(e0.ok && e1.ok)) continue;

    const r0 = arr[0].r, r1 = arr[1].r, t = arr[0].t;
    const ar0 = canonArabicWord(r0.arWord || ''), ar1 = canonArabicWord(r1.arWord || '');
    let winIdx = -1, subSlice = null;

    // 4A-1: Definite-article parity (`HTd/` or `HRd/` vs Arabic `الـ`)
    const srcHasDef = /(?:^|\/)(?:HTd|HRd|Td|Rd)(?:$|\/)/.test(t.morph || '');
    const def0 = /^(?:[وفبكل]|لل)?ال/.test(ar0);
    const def1 = /^(?:[وفبكل]|لل)?ال/.test(ar1);
    if ((def0 === srcHasDef) !== (def1 === srcHasDef)) {
      winIdx = (def0 === srcHasDef) ? 0 : 1;
      subSlice = '4A_definite_article_parity_tiebreak';
    }
    // 4A-2: Possessive suffix parity (`/Sp*` vs Arabic pronominal suffix ending)
    if (winIdx === -1 && /\/Sp\d/.test(t.morph || '')) {
      const sufRe = /(?:هم|هن|كم|كن|نا|ها|هما|كما|[هكي])$/;
      const s0 = ar0.length >= 4 && sufRe.test(ar0) && !def0;
      const s1 = ar1.length >= 4 && sufRe.test(ar1) && !def1;
      if (s0 !== s1) {
        winIdx = s0 ? 0 : 1;
        subSlice = '4B_possessive_suffix_parity_tiebreak';
      }
    }

    if (winIdx === -1) {
      rejected.push({ arPos: r0.arPos, reason: 'DEFERRED_COMPETING_TIE_STILL_UNRESOLVED' });
      rejected.push({ arPos: r1.arPos, reason: 'DEFERRED_COMPETING_TIE_STILL_UNRESOLVED' });
      continue;
    }

    const win = arr[winIdx], lose = arr[1 - winIdx], winG = winIdx === 0 ? e0 : e1;
    // Enforce Ps 78:38 non-adjacent proximity guard!
    if (Math.abs(r1.arPos - r0.arPos) > 1) {
      const wArDist = Math.abs(win.r.arPos - t.index);
      const lArDist = Math.abs(lose.r.arPos - t.index);
      const wOrigDist = Math.abs((win.r.origPos || 0) - t.index);
      const lOrigDist = Math.abs((lose.r.origPos || 0) - t.index);
      if (!(wArDist < lArDist && wOrigDist < lOrigDist)) {
        rejected.push({ arPos: r0.arPos, reason: 'DEFERRED_NON_ADJACENT_TIE_NOT_CLOSER' });
        rejected.push({ arPos: r1.arPos, reason: 'DEFERRED_NON_ADJACENT_TIE_NOT_CLOSER' });
        continue;
      }
    }
    candidates.push({ row: win.r, tok: win.t, targetPos: win.t.index, witnessCount: winG.witnessCount, viaStem: winG.viaStem, subSlice });
  }

  let active = candidates, changed = true;
  while (changed && active.length > 0) {
    changed = false;
    const activeIds = new Set(active.map(x => x.row.id));
    const outsideOcc = new Set();
    for (const o of rows) {
      if (activeIds.has(o.id)) continue;
      for (const p of getRealOutsidePositions(o)) outsideOcc.add(p);
    }
    const tCounts = new Map();
    for (const x of active) tCounts.set(x.targetPos, (tCounts.get(x.targetPos) || 0) + 1);
    const next = [];
    for (const x of active) {
      let ok = (tCounts.get(x.targetPos) || 0) === 1 && !outsideOcc.has(x.targetPos);
      if (ok) {
        for (const y of active) {
          if (x.row.id === y.row.id) continue;
          if ((y.row.arPos < x.row.arPos && y.targetPos >= x.targetPos) || (y.row.arPos > x.row.arPos && y.targetPos <= x.targetPos)) {
            ok = false; break;
          }
        }
      }
      if (ok) next.push(x); else changed = true;
    }
    active = next;
  }

  const moves = [];
  const verseSetId = `${vk}#S4`;
  for (const x of active) {
    const newLoc = mkLoc(x.targetPos);
    const lr = validateCanonicalLocator({ locator: newLoc, isSyntactic: false, lang, book, ch, vs, oshbOsis, arPos: x.row.arPos, origPos: x.targetPos, morphSource: x.row.morphSource, tokenCount: tokens.length });
    if (!lr.ok) continue;
    const rec = buildRowDiffRecordV133({
      slice: 'slice4_competing_tie_and_k2k_surface_completion', subSlice: x.subSlice,
      verseSetId, verseSetSize: active.length,
      r: x.row, tok: x.tok, targetPos: x.targetPos, targetLocator: newLoc,
      lang, isGreek: false, witnessCount: x.witnessCount, viaStem: x.viaStem,
      allowMorphRawUpdate: false, forbidDerivedMorphChange: false
    });
    if (rec) moves.push(rec);
  }
  if (moves.length !== active.length) return { moves: [], rejected };
  return { moves, rejected };
}

function runIsolatedV133() {
  const t0 = Date.now();
  const sqlitePath = (process.platform === 'win32' && fs.existsSync(path.join(ROOT, 'sqlite_dist/sqlite3.exe')))
    ? path.join(ROOT, 'sqlite_dist/sqlite3.exe') : 'sqlite3';

  const BASE_DB = path.join(ROOT, 'scratch/v411_promoted_backup.db');
  const V411_STATUS = path.join(ROOT, 'scratch/v1_32_union_status.tsv');

  if (!fs.existsSync(BASE_DB)) throw new Error(`Missing accredited v411 DB: ${BASE_DB}`);
  const baseSha = sha256File(BASE_DB);
  if (baseSha !== EXPECTED_V411_SHA) throw new Error(`v411 DB SHA mismatch: ${baseSha}`);
  console.log(`Verified untouched v411 backup DB SHA-256: ${baseSha}`);

  const protectedSet = loadProtectedAdjudicatedVerses(ROOT);
  const baseProtectedFp = computeProtectedRegistryFingerprint(BASE_DB, protectedSet);

  const statusMap = new Map();
  let totalRows = 0, cleanRows = 0, alertedRows = 0;
  const inventoryByLang = {
    hebrew: { total: 0, clean: 0, alerted: 0, bitmasks: {} },
    aramaic: { total: 0, clean: 0, alerted: 0, bitmasks: {} },
    greek: { total: 0, clean: 0, alerted: 0, bitmasks: {} }
  };
  for (const l of fs.readFileSync(V411_STATUS, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const [id, ref, , ov, lex, surf, morph, loc] = l.split('\t');
    const [bId, ch, vs] = ref.split('#')[0].split(':').map(Number);
    const lang = bId >= 40 ? 'greek' : (isBiblicalAramaicVerse(bId, ch, vs) ? 'aramaic' : 'hebrew');
    const st = { overall: ov === '1', lexical: lex === '1', lemmaSurface: surf === '1', morphology: morph === '1', sourceLocator: loc === '1' };
    statusMap.set(id, st);
    totalRows++;
    inventoryByLang[lang].total++;
    if (st.overall) { cleanRows++; inventoryByLang[lang].clean++; }
    else {
      alertedRows++;
      inventoryByLang[lang].alerted++;
      const m = `${lex}${surf}${morph}${loc}`;
      inventoryByLang[lang].bitmasks[m] = (inventoryByLang[lang].bitmasks[m] || 0) + 1;
    }
  }
  if (totalRows !== 434351 || cleanRows !== 220619) {
    throw new Error(`v411 status mismatch: total=${totalRows}, clean=${cleanRows}`);
  }

  const witnessIdx = buildOutsideVerseCleanWitnessIndex(BASE_DB, statusMap, sqlitePath, ROOT);
  const { oshbByBook, sblByBook } = loadAllSources();

  const tmpSql = path.join(ROOT, 'scratch/_tmp_v133_dump.sql');
  const tmpWm = path.join(ROOT, 'scratch/_tmp_v133_wm.tsv');
  const tmpWms = path.join(ROOT, 'scratch/_tmp_v133_wms.tsv');
  fs.writeFileSync(tmpSql,
    `.mode tabs\n.headers off\n` +
    `.output ${tmpWm.replace(/\\/g, '/')}\n` +
    `SELECT wm.id, vr.book_id, vr.chapter_num, vr.verse_num, wm.ar_word_position, wm.ar_word, COALESCE(wm.orig_word_position,''), COALESCE(wm.strongs_id,''), COALESCE(wm.orig_word,''), COALESCE(wm.orig_surface,''), COALESCE(wm.orig_morphology,''), COALESCE(wm.morph_pos,''), COALESCE(wm.morph_stem,''), COALESCE(wm.morph_tense,''), COALESCE(wm.morph_voice,''), COALESCE(wm.morph_mood,''), COALESCE(wm.morph_person,''), COALESCE(wm.morph_number,''), COALESCE(wm.morph_gender,''), COALESCE(wm.morph_case,''), COALESCE(wm.verified_locator,''), COALESCE(wm.morph_source,''), COALESCE(wm.verified_source,''), COALESCE(wm.relation_type,'') FROM verses vr JOIN word_mappings wm ON wm.verse_id = vr.id ORDER BY vr.book_id, vr.chapter_num, vr.verse_num, wm.ar_word_position;\n` +
    `.output ${tmpWms.replace(/\\/g, '/')}\n` +
    `SELECT rowid, mapping_id, COALESCE(strongs_id,''), COALESCE(orig_word_position,''), COALESCE(link_role,''), COALESCE(link_order,1), COALESCE(orig_component,''), COALESCE(orig_morphology,''), COALESCE(morph_source,'') FROM word_mapping_strongs ORDER BY mapping_id, link_order;\n`,
    'utf8'
  );
  execFileSync(sqlitePath, [BASE_DB], { input: `.read ${tmpSql.replace(/\\/g, '/')}\n`, maxBuffer: 64 * 1024 * 1024 });

  const wmsByMid = new Map();
  for (const l of fs.readFileSync(tmpWms, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const [rid, mid, sid, opos, role, lord, comp, om, msrc] = l.split('\t');
    if (!wmsByMid.has(mid)) wmsByMid.set(mid, []);
    wmsByMid.get(mid).push({ id: +rid, strongsId: sid || null, origPos: opos ? +opos : null, role: role || null, linkOrder: +lord || 1, origComponent: comp || null, origMorph: om || null, morphSource: msrc || null });
  }

  const byVerse = new Map();
  const allRowsList = [];
  for (const l of fs.readFileSync(tmpWm, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const [id, b, c, v, arP, arW, oP, sid, oW, oS, oM, mPos, mSt, mT, mVo, mMo, mPe, mNu, mGe, mCa, loc, mSrc, vSrc, rel] = l.split('\t');
    const vk = `${b}:${c}:${v}`;
    const r = {
      id, book: +b, ch: +c, vs: +v, vk, arPos: +arP, arWord: arW,
      origPos: oP ? +oP : null, strongsId: sid || null, origWord: oW || null, origSurface: oS || null, origMorph: oM || null,
      morphPos: mPos || null, morphStem: mSt || null, morphTense: mT || null, morphVoice: mVo || null, morphMood: mMo || null,
      morphPerson: mPe || null, morphNumber: mNu || null, morphGender: mGe || null, morphCase: mCa || null,
      locator: loc || null, morphSource: mSrc || null, verifiedSource: vSrc || null, relType: rel || null,
      wms: wmsByMid.get(id) || [], st: statusMap.get(id)
    };
    if (!byVerse.has(vk)) byVerse.set(vk, []);
    byVerse.get(vk).push(r);
    allRowsList.push(r);
  }
  try { fs.unlinkSync(tmpSql); fs.unlinkSync(tmpWm); fs.unlinkSync(tmpWms); } catch (_) {}

  const stemIdx = buildContentStemWitnessIndexV129(allRowsList);
  const lexIdx = buildLexiconArabicStemIndexV131(BASE_DB, sqlitePath);

  const s1 = [], s2 = [], s3 = [], s4 = [];
  const deferredReasons = { slice1: {}, slice2: {}, slice3: {}, slice4: {} };
  const incRej = (b, r) => { const k = String(r || 'UNKNOWN').split('(')[0]; b[k] = (b[k] || 0) + 1; };
  const getTargetPos = (m) => Object.prototype.hasOwnProperty.call(m.after, 'orig_word_position') ? m.after.orig_word_position : m.locks.orig_word_position;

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

    const r1 = evaluateVerseV133Slice1NetK2KAfterAnchors({ book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexIdx });
    for (const m of r1.moves) { s1.push(m); usedIds.add(m.id); usedTargets.add(getTargetPos(m)); }
    for (const x of r1.rejected) incRej(deferredReasons.slice1, x.reason);

    const r2 = evaluateVerseV133Slice2AtomicAlerted2Swaps({ book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexIdx, excludeRowIds: usedIds, reservedTargetPositions: usedTargets });
    for (const m of r2.moves) { s2.push(m); usedIds.add(m.id); usedTargets.add(getTargetPos(m)); }
    for (const x of r2.rejected) incRej(deferredReasons.slice2, x.reason);

    const r3 = evaluateVerseV133Slice3H4480CompoundStemSafe({ book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexIdx, excludeRowIds: usedIds, reservedTargetPositions: usedTargets });
    for (const m of r3.records) { s3.push(m); usedIds.add(m.id); usedTargets.add(getTargetPos(m)); }
    for (const x of r3.rejected) incRej(deferredReasons.slice3, x.reason);

    const r4 = evaluateVerseV133Slice4CompetingParityTieBreak({ book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexIdx, excludeRowIds: usedIds, reservedTargetPositions: usedTargets });
    for (const m of r4.moves) { s4.push(m); usedIds.add(m.id); usedTargets.add(getTargetPos(m)); }
    for (const x of r4.rejected) incRej(deferredReasons.slice4, x.reason);
  }

  const idSets = [s1, s2, s3, s4].map(arr => new Set(arr.map(x => x.id)));
  const overlap = {};
  for (let i = 0; i < 4; i++) {
    for (let j = i + 1; j < 4; j++) {
      let c = 0;
      for (const id of idSets[i]) if (idSets[j].has(id)) c++;
      overlap[`s${i + 1}_s${j + 1}`] = c;
      if (c > 0) throw new Error(`Overlap detected between slice ${i + 1} and slice ${j + 1}: ${c}`);
    }
  }

  const unionDiffs = [...s1, ...s2, ...s3, ...s4];
  const writeDiff = (name, arr) => {
    const p = path.join(ROOT, 'scripts', name);
    fs.writeFileSync(p, arr.map(x => JSON.stringify(x)).join('\n') + (arr.length ? '\n' : ''), 'utf8');
    return { path: `scripts/${name}`, sha256: sha256File(p) };
  };

  const f1 = writeDiff('engine_v1_33_slice1_net_k2k_diff.jsonl', s1);
  const f2 = writeDiff('engine_v1_33_slice2_atomic_2swaps_diff.jsonl', s2);
  const f3 = writeDiff('engine_v1_33_slice3_h4480_stem_safe_diff.jsonl', s3);
  const f4 = writeDiff('engine_v1_33_slice4_competing_parity_diff.jsonl', s4);
  const fU = writeDiff('engine_v1_33_union_frozen_diff.jsonl', unionDiffs);

  const buildIsoDb = (dbName, diffs) => {
    const outDb = path.join(ROOT, 'scratch', dbName);
    fs.copyFileSync(BASE_DB, outDb);
    if (diffs.length > 0) {
      applyV128DiffRecordsAtomically(outDb, diffs, sqlitePath, protectedSet, ROOT);
    }
    const fp = computeProtectedRegistryFingerprint(outDb, protectedSet);
    verifyProtectedFingerprintsEqual(baseProtectedFp, fp, dbName);
    return {
      isolatedDbSha256: sha256File(outDb),
      protectedIdentical: {
        identical: true,
        wordMappingsSha256: fp.wordMappingsSha256,
        wordMappingStrongsSha256: fp.wordMappingStrongsSha256
      }
    };
  };

  const d1 = buildIsoDb('isolated_v1_33_slice1.db', s1);
  const d2 = buildIsoDb('isolated_v1_33_slice2.db', s2);
  const d3 = buildIsoDb('isolated_v1_33_slice3.db', s3);
  const d4 = buildIsoDb('isolated_v1_33_slice4.db', s4);
  const dU = buildIsoDb('isolated_v1_33_union.db', unionDiffs);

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
      subSlices,
      byLang,
      viaStemWitnessCount: viaStemCount,
      diffPath: fObj.path,
      diffSha256: fObj.sha256,
      isolatedDbSha256: dObj.isolatedDbSha256,
      protectedIdentical: dObj.protectedIdentical
    };
  };
  const sortObj = (o) => Object.fromEntries(Object.entries(o).sort((a, b) => b[1] - a[1]));

  const summary = {
    engine: 'Engine v1.33',
    baselineVersion: 'v1.0.411+411',
    baselineCommit: '211d4034fff2fd30d912aaa580cf27e01511c06c',
    baselineDbSha256: EXPECTED_V411_SHA,
    baselineStats: {
      totalRows, cleanRows, alertedRows,
      completeVerses: 3040,
      inventoryByLang
    },
    strategicRemainingGapV411: {
      totalAlerted: 213732,
      uniqueShiftedExactTripleOccupied: { total: 103133, hebrew: 77940, greek: 24390, aramaic: 803, blockedByOtherExactTripleShift: 66801, blockedByAlertedNullMorph: 26688, blockedByCleanRow: 10740, blockedByAlertedNonExact: 9855, closedAlerted2Cycles: 2124 },
      repeatedLemmaInVerse: { hebrew: 30983, greek: 11448, aramaic: 586 },
      lemmaZeroMatchesInVerse: { hebrew: 34043, aramaic: 1329, greek: 871 },
      trEditionLocked: 11877,
      uniqueShiftedNullMorphOccupied: { hebrew: 8454, aramaic: 296, greek: 16 }
    },
    elapsedMs: Date.now() - t0,
    deferredReasonsBySlice: {
      slice1: sortObj(deferredReasons.slice1),
      slice2: sortObj(deferredReasons.slice2),
      slice3: sortObj(deferredReasons.slice3),
      slice4: sortObj(deferredReasons.slice4)
    },
    slices: {
      slice1_net_k2k_after_anchors_and_syntactic: summarizeSlice(s1, f1, d1),
      slice2_atomic_alerted_2cycle_swaps: summarizeSlice(s2, f2, d2),
      slice3_h4480_compound_verified_stem_completion: summarizeSlice(s3, f3, d3),
      slice4_competing_tie_and_k2k_surface_completion: summarizeSlice(s4, f4, d4),
      union_all_four: {
        rows: unionDiffs.length,
        verses: new Set(unionDiffs.map(x => x.vk)).size,
        byLang: unionDiffs.reduce((acc, x) => { acc[x.lang] = (acc[x.lang] || 0) + 1; return acc; }, {}),
        overlapBetweenSlices: overlap,
        diffPath: fU.path,
        diffSha256: fU.sha256,
        isolatedDbSha256: dU.isolatedDbSha256,
        protectedIdentical: dU.protectedIdentical,
        protectedWordMappingsSha256: baseProtectedFp.wordMappingsSha256,
        protectedWordMappingStrongsSha256: baseProtectedFp.wordMappingStrongsSha256
      }
    }
  };

  const OUT_JSON = path.join(ROOT, 'scripts/engine_v1_33_inventory_and_summary.json');
  fs.writeFileSync(OUT_JSON, JSON.stringify(summary, null, 2) + '\n', 'utf8');

  console.log('\n=== ENGINE v1.33 CONSOLIDATED 4-SLICE FROZEN DIFFS & ISOLATED DBs ===');
  console.log(`Slice 1 (Net k-to-k)        : ${s1.length} rows / ${summary.slices.slice1_net_k2k_after_anchors_and_syntactic.verses} verses | byLang=${JSON.stringify(summary.slices.slice1_net_k2k_after_anchors_and_syntactic.byLang)}`);
  console.log(`Slice 2 (Alerted 2-Swaps)   : ${s2.length} rows / ${summary.slices.slice2_atomic_alerted_2cycle_swaps.verses} verses | byLang=${JSON.stringify(summary.slices.slice2_atomic_alerted_2cycle_swaps.byLang)}`);
  console.log(`Slice 3 (H4480 Safe Np/Tr)  : ${s3.length} rows / ${summary.slices.slice3_h4480_compound_verified_stem_completion.verses} verses | sub=${JSON.stringify(summary.slices.slice3_h4480_compound_verified_stem_completion.subSlices)}`);
  console.log(`Slice 4 (Parity Tie-Break)  : ${s4.length} rows / ${summary.slices.slice4_competing_tie_and_k2k_surface_completion.verses} verses | sub=${JSON.stringify(summary.slices.slice4_competing_tie_and_k2k_surface_completion.subSlices)}`);
  console.log(`Union v1.33 (1..4, 0 ovl)   : ${unionDiffs.length} rows / ${summary.slices.union_all_four.verses} verses | byLang=${JSON.stringify(summary.slices.union_all_four.byLang)} | SHA=${summary.slices.union_all_four.diffSha256.slice(0, 12)}...`);
  console.log(`Protected FPs               : identical=${summary.slices.union_all_four.protectedIdentical.identical}`);
  console.log(`Elapsed                     : ${summary.elapsedMs}ms`);
}

if (require.main === module) {
  runIsolatedV133();
}

module.exports = {
  evaluateVerseV133Slice1NetK2KAfterAnchors,
  evaluateVerseV133Slice2AtomicAlerted2Swaps,
  evaluateVerseV133Slice3H4480CompoundStemSafe,
  evaluateVerseV133Slice4CompetingParityTieBreak
};
