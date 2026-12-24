/**
 * scripts/engine_v1_34_consolidated_slices.cjs
 *
 * Engine v1.34 — Closed Exact-Triple Shift Chains, Alerted NULL-Morph Blocker Unblocking,
 * and Dedicated Biblical Aramaic Track, built on frozen Engine v1.33 (`6a27387`, DB `87a5d05d...`).
 *
 * 3 Pairwise-Disjoint Slices (0 overlap, atomic per-verse connected components):
 *   - Slice 1 (`slice1_closed_exact_triple_chains_heb_grk`):
 *       Monotonic closed exact-triple shift chains (len >= 2, including non-contiguous chains
 *       across Hebrew & Greek) where every member's target is either empty or exclusively vacated
 *       by another member of the same atomic chain, with 0 clean-row edits, 0 clean-anchor
 *       crossings, and all v1.28–v1.33 contextual & witness guards.
 *   - Slice 2 (`slice2_null_morph_blocker_joint_unblock_heb_grk`):
 *       Joint atomic unblocking of exact-triple shifts blocked by an alerted `orig_morphology IS NULL`
 *       occupant (Hebrew & Greek), where moving the NULL-morph occupant to its unique verified
 *       lemma token (filling NULL `orig_morphology` & canonical `morph_*` without overwriting any
 *       existing morph) jointly unlocks the exact-triple shift(s) behind it.
 *   - Slice 3 (`slice3_aramaic_closed_chains_and_null_unblock`):
 *       Dedicated Biblical Aramaic track applying both closed exact-triple chains and joint
 *       NULL-morph unblocking exclusively to `lang === 'aramaic'` (measuring progress above 36.26%).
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
const EXPECTED_V133_SHA = '87a5d05d3359cc0c55d04662e269440fbd041a1c2aca8b74a57504921c9ee0d0';
const EXPECTED_V411_SHA = 'd312ace06bdb9b1e82981053f3503b4cef9cd42fa76c2880f6bf5bbefa502a9a';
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
function crossesAnyAnchor(arPos, targetPos, cleanAnchors, excludeIdSet) {
  for (const a of cleanAnchors) {
    if (excludeIdSet && excludeIdSet.has(a.id)) continue;
    if (a.arPos < arPos && a.maxPos >= targetPos) return true;
    if (a.arPos > arPos && a.minPos <= targetPos) return true;
  }
  return false;
}

function checkGuardsV134(r, tok, lang, vk, witnessIdx, stemIdx, isContent, lexIdx, opts = {}) {
  const isGreek = lang === 'greek';
  const conjPrep = checkArabicConjunctionOnPrepositionGuard(r, tok, isGreek);
  if (!conjPrep.ok) return conjPrep;
  const topPron = checkArabicTopicParticleOnPronounGuard(r, tok, isGreek);
  if (!topPron.ok) return topPron;
  const pOnly = checkPrefixOnlyPrepOnCompoundTokenGuard(r, tok, isGreek);
  if (!pOnly.ok) return pOnly;
  const kin = checkArabicKinshipLexicalConflictGuard(r);
  if (!kin.ok) return kin;
  const arCanon = canonArabicWord(r.arWord || '');
  if (!isGreek && /\/Sp\d/.test(tok.morph || '') && /^(?:[وفبكل]|لل)?ال/.test(arCanon)) {
    return { ok: false, reason: 'DEFERRED_DEFINITE_ARABIC_ON_SUFFIXED_HEBREW_TOKEN' };
  }
  if (/^(?:[وفبل])?كل$/.test(arCanon) && !/^(?:H3605|H3606|G3956|G1538)$/.test(r.strongsId || '')) {
    return { ok: false, reason: 'DEFERRED_QUANTIFIER_KULL_WRONG_STRONGS' };
  }

  const virt = {
    ...r,
    morphPos: (isGreek && r.morphPos === 'proper_noun' && /^N-\s/.test(tok.morph || '')) ? 'noun' : r.morphPos,
    origMorph: tok.morph,
    origSurface: isGreek ? (tok.surfaceClean || tok.surface) : (tok.text || tok.surface)
  };
  const g = checkV120ContextualGuards(virt, tok, lang, vk, witnessIdx);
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

function buildRowDiffRecordV134({
  slice, subSlice, verseSetId, verseSetSize, r, tok, targetPos, targetLocator, lang, isGreek, witnessCount, viaStem,
  allowMorphRawUpdate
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

function solveVerseClosedShiftGraphV134({
  mode, sliceName, book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected,
  witnessIdx, stemIdx, lexIdx, excludeRowIds, reservedTargetPositions
}) {
  if (isProtected) return { moves: [], rejected: [] };
  const vk = `${book}:${ch}:${vs}`;
  const ctx = getVerseContext(book, ch, vs, bhsCh, bhsVs, lang, tokens, rows);
  const { isGreek, expectedMorphSource, oshbOsis, mkLoc, cleanAnchors, invSpans } = ctx;
  const reserved = new Set(reservedTargetPositions || []);
  const rejected = [];

  const allowNullMorph = (mode === 'null_unblock');
  const candById = new Map();

  for (const r of rows) {
    if (excludeRowIds && excludeRowIds.has(r.id)) continue;
    if (!isRowEligibleForMove(r, expectedMorphSource, book, ch, vs, bhsCh, bhsVs, isGreek)) continue;
    if (isGreek && r.strongsId === 'G3588') continue;

    let tok = null;
    let isNullBlocker = false;

    if (r.origMorph) {
      const ms = tokens.filter(t => {
        if (isGreek && /^RA\b/.test(t.morph || '')) return false;
        if (!isGreek && findOshbCompoundSpanAt(tokens, t.index)) return false;
        const lOk = isGreek ? (t.lemma && greekStrongsMatchesLemma(r.strongsId, t.lemma)) : (t.lemma && verifyHebrewStrongsAgainstLemma(r.strongsId, t.lemma, r.origMorph));
        return lOk && tokenConsEq(r, t, isGreek) && r.origMorph === t.morph;
      });
      if (ms.length !== 1 || ms[0].index === r.origPos) continue;
      tok = ms[0];
    } else if (allowNullMorph) {
      if (!isGreek && r.strongsId === 'H4480') {
        rejected.push({ arPos: r.arPos, reason: 'DEFERRED_NULL_BLOCKER_H4480' });
        continue;
      }
      const ms = tokens.filter(t => {
        if (isGreek && /^RA\b/.test(t.morph || '')) return false;
        if (!isGreek && findOshbCompoundSpanAt(tokens, t.index)) return false;
        return isGreek ? (t.lemma && greekStrongsMatchesLemma(r.strongsId, t.lemma)) : (t.lemma && verifyHebrewStrongsAgainstLemma(r.strongsId, t.lemma, t.morph));
      });
      if (ms.length !== 1 || ms[0].index === r.origPos) continue;
      tok = ms[0];
      isNullBlocker = true;
      if (!isContentWordMorph(isGreek, tok.morph)) {
        rejected.push({ arPos: r.arPos, reason: 'DEFERRED_NULL_BLOCKER_NON_CONTENT' });
        continue;
      }
      // Require exact consonantal surface match (never bare-lemma fallback like Deut 29:23 #23 חֵמָה -> וּבַחֲמָתוֹ)
      if (!tokenConsEq(r, tok, isGreek)) {
        rejected.push({ arPos: r.arPos, reason: 'DEFERRED_NULL_BLOCKER_SURFACE_MISMATCH' });
        continue;
      }
      // Require Vav-conjunction parity on Hebrew/Aramaic NULL-morph blockers
      if (!isGreek && /^[HA]C\//.test(tok.morph || '') && !/^[وف]/.test(canonArabicWord(r.arWord || ''))) {
        rejected.push({ arPos: r.arPos, reason: 'DEFERRED_NULL_BLOCKER_VAV_MISMATCH' });
        continue;
      }
    } else {
      continue;
    }

    if (reserved.has(tok.index)) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_TARGET_RESERVED' });
      continue;
    }
    if (inAnyInvSpan(r.arPos, tok.index, invSpans)) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_IN_CLEAN_INVERSION_SPAN' });
      continue;
    }
    if (crossesAnyAnchor(r.arPos, tok.index, cleanAnchors, null)) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_CROSSES_CLEAN_ANCHOR' });
      continue;
    }

    const isC = isContentWordMorph(isGreek, tok.morph);
    if (!isC) {
      if (!r.origPos || Math.abs(r.origPos - tok.index) > 3) {
        rejected.push({ arPos: r.arPos, reason: 'DEFERRED_FUNCTION_WORD_WIDE_MOVE' });
        continue;
      }
      const lo = Math.min(r.origPos, tok.index), hi = Math.max(r.origPos, tok.index);
      if (tokens.some(tk => tk.index > lo && tk.index < hi && isClauseBoundaryToken(isGreek, tk))) {
        rejected.push({ arPos: r.arPos, reason: 'DEFERRED_FUNCTION_WORD_CROSSES_CLAUSE' });
        continue;
      }
    }
    if (isCopulaOrAuxRow(r) && r.origPos > 0) {
      const lo = Math.min(r.origPos, tok.index), hi = Math.max(r.origPos, tok.index);
      if (tokens.some(tk => tk.index > lo && tk.index < hi && isClauseBoundaryToken(isGreek, tk))) {
        rejected.push({ arPos: r.arPos, reason: 'DEFERRED_COPULA_CROSSES_CLAUSE_BOUNDARY' });
        continue;
      }
    }

    // Guard against duplicate Arabic content words where another alerted occurrence exists in the same verse
    // (closes Rev 18:14 #6 "وَذَهَبَ" stealing w9 ἀπῆλθεν from alerted #1 "وَذَهَبَ")
    const arC = canonArabicWord(r.arWord || '');
    if (isC && arC.length >= 4) {
      const otherAlertedSameAr = rows.some(o => o.id !== r.id && o.st && !o.st.overall && canonArabicWord(o.arWord || '') === arC);
      if (otherAlertedSameAr) {
        rejected.push({ arPos: r.arPos, reason: 'DEFERRED_DUPLICATE_ARABIC_WORD_WITH_ALERTED_PEER' });
        continue;
      }
    }

    const g = checkGuardsV134(r, tok, lang, vk, witnessIdx, stemIdx, isC, lexIdx, { requireDirectWitnessOnly: isNullBlocker });
    if (!g.ok) {
      rejected.push({ arPos: r.arPos, reason: g.reason });
      continue;
    }

    const newLoc = mkLoc(tok.index);
    const lr = validateCanonicalLocator({
      locator: newLoc, isSyntactic: false, lang, book, ch, vs, oshbOsis,
      arPos: r.arPos, origPos: tok.index, morphSource: r.morphSource, tokenCount: tokens.length
    });
    if (!lr.ok) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_INVALID_LOCATOR' });
      continue;
    }

    candById.set(r.id, {
      r, tok, targetPos: tok.index, targetLocator: newLoc,
      isNullBlocker, witnessCount: g.witnessCount, viaStem: g.viaStem
    });
  }

  if (candById.size === 0) return { moves: [], rejected };

  let active = new Map(candById);
  let changed = true;
  while (changed && active.size > 0) {
    changed = false;
    const activeIds = new Set(active.keys());
    const outsideOcc = new Set();
    for (const o of rows) {
      if (activeIds.has(o.id)) continue;
      for (const p of getRealOutsidePositions(o)) outsideOcc.add(p);
    }
    const tCount = new Map();
    for (const x of active.values()) tCount.set(x.targetPos, (tCount.get(x.targetPos) || 0) + 1);

    const toDrop = new Set();
    for (const [id, x] of active.entries()) {
      if (outsideOcc.has(x.targetPos)) {
        toDrop.add(id);
        rejected.push({ arPos: x.r.arPos, reason: 'DEFERRED_CHAIN_TARGET_OCCUPIED_OUTSIDE' });
      } else if (tCount.get(x.targetPos) !== 1) {
        toDrop.add(id);
        rejected.push({ arPos: x.r.arPos, reason: 'DEFERRED_CHAIN_COMPETING_TARGET' });
      }
    }
    const sorted = [...active.values()].filter(x => !toDrop.has(x.r.id)).sort((a, b) => a.r.arPos - b.r.arPos);
    for (let i = 0; i < sorted.length; i++) {
      for (let j = i + 1; j < sorted.length; j++) {
        if (sorted[j].targetPos <= sorted[i].targetPos) {
          toDrop.add(sorted[i].r.id);
          toDrop.add(sorted[j].r.id);
          rejected.push({ arPos: sorted[i].r.arPos, reason: 'DEFERRED_CHAIN_NON_MONOTONIC' });
          rejected.push({ arPos: sorted[j].r.arPos, reason: 'DEFERRED_CHAIN_NON_MONOTONIC' });
        }
      }
    }
    if (toDrop.size > 0) {
      for (const id of toDrop) active.delete(id);
      changed = true;
    }
  }

  if (active.size === 0) return { moves: [], rejected };

  const origPosToActive = new Map();
  for (const x of active.values()) {
    if (x.r.origPos > 0) origPosToActive.set(x.r.origPos, x.r.id);
  }
  const adj = new Map();
  for (const id of active.keys()) adj.set(id, new Set());
  for (const [id, x] of active.entries()) {
    const depId = origPosToActive.get(x.targetPos);
    if (depId && depId !== id) {
      adj.get(id).add(depId);
      adj.get(depId).add(id);
    }
  }

  const visited = new Set();
  const moves = [];
  let compIdx = 0;

  for (const startId of [...active.keys()]) {
    if (visited.has(startId)) continue;
    const compIds = [];
    const q = [startId];
    visited.add(startId);
    while (q.length > 0) {
      const u = q.shift();
      compIds.push(u);
      for (const v of adj.get(u)) {
        if (!visited.has(v)) { visited.add(v); q.push(v); }
      }
    }
    const comp = compIds.map(id => active.get(id)).sort((a, b) => a.r.arPos - b.r.arPos);

    if (mode === 'null_unblock') {
      const hasNull = comp.some(x => x.isNullBlocker);
      const hasExact = comp.some(x => !x.isNullBlocker);
      if (!hasNull || !hasExact) continue;
    } else {
      if (lang !== 'aramaic' && comp.length < 2) continue;
    }

    compIdx++;
    const setId = `${vk}#${mode === 'null_unblock' ? 'S2_NULL' : 'S1_CHAIN'}_${compIdx}`;
    const built = [];
    let allOk = true;
    for (const x of comp) {
      const subSlice = mode === 'null_unblock'
        ? (x.isNullBlocker ? '2A_null_morph_blocker_moved_and_filled' : '2B_exact_triple_unblocked_by_null_mover')
        : (comp.length >= 3 ? '1A_closed_monotonic_exact_chain_3plus' : (comp.length === 2 ? '1B_closed_monotonic_exact_chain_2' : '3A_aramaic_singleton_exact_shift'));
      const rec = buildRowDiffRecordV134({
        slice: sliceName, subSlice,
        verseSetId: setId, verseSetSize: comp.length,
        r: x.r, tok: x.tok, targetPos: x.targetPos, targetLocator: x.targetLocator,
        lang, isGreek, witnessCount: x.witnessCount, viaStem: x.viaStem,
        allowMorphRawUpdate: x.isNullBlocker
      });
      if (!rec) { allOk = false; break; }
      built.push(rec);
    }
    if (allOk && built.length === comp.length) {
      moves.push(...built);
    }
  }

  return { moves, rejected };
}

function runIsolatedV134() {
  const t0 = Date.now();
  const sqlitePath = (process.platform === 'win32' && fs.existsSync(path.join(ROOT, 'sqlite_dist/sqlite3.exe')))
    ? path.join(ROOT, 'sqlite_dist/sqlite3.exe') : 'sqlite3';

  const BASE_DB = path.join(ROOT, 'scratch/isolated_v1_33_union.db');
  const V133_STATUS = path.join(ROOT, 'scratch/v1_33_union_status.tsv');

  if (!fs.existsSync(BASE_DB)) throw new Error(`Missing frozen v1.33 DB: ${BASE_DB}`);
  const baseSha = sha256File(BASE_DB);
  if (baseSha !== EXPECTED_V133_SHA) throw new Error(`v1.33 DB SHA mismatch: expected ${EXPECTED_V133_SHA}, got ${baseSha}`);
  console.log(`Verified frozen v1.33 isolated DB SHA-256: ${baseSha}`);

  const protectedSet = loadProtectedAdjudicatedVerses();
  const baseProtectedFp = computeProtectedRegistryFingerprint(BASE_DB, protectedSet, sqlitePath);
  const { oshbByBook, sblByBook } = loadAllSources();

  const statusMap = new Map();
  let totalRows = 0, cleanRows = 0, alertedRows = 0;
  for (const l of fs.readFileSync(V133_STATUS, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const [id, , , ov, lex, surf, morph, loc] = l.split('\t');
    const st = { overall: ov === '1', lexical: lex === '1', lemmaSurface: surf === '1', morphology: morph === '1', sourceLocator: loc === '1' };
    statusMap.set(id, st);
    totalRows++;
    if (st.overall) cleanRows++; else alertedRows++;
  }

  const witnessIdx = buildOutsideVerseCleanWitnessIndex(BASE_DB, statusMap, sqlitePath, ROOT);
  const tmpSql = path.join(ROOT, 'scratch/_tmp_v134_dump.sql');
  const tmpWm = path.join(ROOT, 'scratch/_tmp_v134_wm.tsv');
  const tmpWms = path.join(ROOT, 'scratch/_tmp_v134_wms.tsv');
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

  const s1 = [], s2 = [], s3 = [];
  const deferredReasons = { slice1: {}, slice2: {}, slice3: {} };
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

    if (lang === 'aramaic') {
      const r3a = solveVerseClosedShiftGraphV134({
        mode: 'exact_chains', sliceName: 'slice3_aramaic_closed_chains_and_null_unblock',
        book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexIdx
      });
      for (const m of r3a.moves) { s3.push(m); usedIds.add(m.id); usedTargets.add(getTargetPos(m)); }
      for (const x of r3a.rejected) incRej(deferredReasons.slice3, x.reason);

      const r3b = solveVerseClosedShiftGraphV134({
        mode: 'null_unblock', sliceName: 'slice3_aramaic_closed_chains_and_null_unblock',
        book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexIdx,
        excludeRowIds: usedIds, reservedTargetPositions: usedTargets
      });
      for (const m of r3b.moves) { s3.push(m); usedIds.add(m.id); usedTargets.add(getTargetPos(m)); }
      for (const x of r3b.rejected) incRej(deferredReasons.slice3, x.reason);
    } else {
      const r1 = solveVerseClosedShiftGraphV134({
        mode: 'exact_chains', sliceName: 'slice1_closed_exact_triple_chains_heb_grk',
        book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexIdx
      });
      for (const m of r1.moves) { s1.push(m); usedIds.add(m.id); usedTargets.add(getTargetPos(m)); }
      for (const x of r1.rejected) incRej(deferredReasons.slice1, x.reason);

      const r2 = solveVerseClosedShiftGraphV134({
        mode: 'null_unblock', sliceName: 'slice2_null_morph_blocker_joint_unblock_heb_grk',
        book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexIdx,
        excludeRowIds: usedIds, reservedTargetPositions: usedTargets
      });
      for (const m of r2.moves) { s2.push(m); usedIds.add(m.id); usedTargets.add(getTargetPos(m)); }
      for (const x of r2.rejected) incRej(deferredReasons.slice2, x.reason);
    }
  }

  const idSets = [s1, s2, s3].map(arr => new Set(arr.map(x => x.id)));
  const overlap = {
    s1_s2: [...idSets[0]].filter(id => idSets[1].has(id)).length,
    s1_s3: [...idSets[0]].filter(id => idSets[2].has(id)).length,
    s2_s3: [...idSets[1]].filter(id => idSets[2].has(id)).length
  };
  if (overlap.s1_s2 || overlap.s1_s3 || overlap.s2_s3) {
    throw new Error(`Slice overlap detected: ${JSON.stringify(overlap)}`);
  }

  const unionDiffs = [...s1, ...s2, ...s3];
  const writeDiff = (relPath, arr) => {
    const full = path.join(ROOT, relPath);
    fs.writeFileSync(full, arr.map(x => JSON.stringify(x)).join('\n') + (arr.length ? '\n' : ''), 'utf8');
    return { path: relPath, sha256: sha256File(full) };
  };

  const f1 = writeDiff('scripts/engine_v1_34_slice1_exact_chains_diff.jsonl', s1);
  const f2 = writeDiff('scripts/engine_v1_34_slice2_null_unblock_diff.jsonl', s2);
  const f3 = writeDiff('scripts/engine_v1_34_slice3_aramaic_diff.jsonl', s3);
  const fU = writeDiff('scripts/engine_v1_34_union_frozen_diff.jsonl', unionDiffs);

  const buildIsoDb = (relOut, arr) => {
    const outPath = path.join(ROOT, relOut);
    fs.copyFileSync(BASE_DB, outPath);
    if (arr.length > 0) applyV128DiffRecordsAtomically(outPath, arr, sqlitePath);
    const afterFp = computeProtectedRegistryFingerprint(outPath, protectedSet, sqlitePath);
    const eqRes = verifyProtectedFingerprintsEqual(baseProtectedFp, afterFp);
    const identical = typeof eqRes === 'boolean' ? eqRes : Boolean(eqRes && eqRes.ok !== false && eqRes.identical !== false && baseProtectedFp.wordMappingsSha256 === afterFp.wordMappingsSha256 && baseProtectedFp.wordMappingStrongsSha256 === afterFp.wordMappingStrongsSha256);
    if (!identical) throw new Error(`PROTECTED_VERSES_MODIFIED in ${relOut}`);
    return {
      isolatedDbSha256: sha256File(outPath),
      protectedIdentical: { identical, ...afterFp }
    };
  };

  const d1 = buildIsoDb('scratch/isolated_v1_34_slice1.db', s1);
  const d2 = buildIsoDb('scratch/isolated_v1_34_slice2.db', s2);
  const d3 = buildIsoDb('scratch/isolated_v1_34_slice3.db', s3);
  const dU = buildIsoDb('scratch/isolated_v1_34_union.db', unionDiffs);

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
    engine: 'Engine v1.34',
    baselineFrozenV133Commit: '6a27387f51160c35f2589c5d6da7515cd5f96276',
    baselineFrozenV133DbSha256: EXPECTED_V133_SHA,
    accreditedV411Commit: '211d4034fff2fd30d912aaa580cf27e01511c06c',
    accreditedV411DbSha256: EXPECTED_V411_SHA,
    baselineV133Stats: { totalRows, cleanRows, alertedRows, completeVerses: 3041 },
    elapsedMs: Date.now() - t0,
    deferredReasonsBySlice: {
      slice1: sortObj(deferredReasons.slice1),
      slice2: sortObj(deferredReasons.slice2),
      slice3: sortObj(deferredReasons.slice3)
    },
    slices: {
      slice1_closed_exact_triple_chains_heb_grk: summarizeSlice(s1, f1, d1),
      slice2_null_morph_blocker_joint_unblock_heb_grk: summarizeSlice(s2, f2, d2),
      slice3_aramaic_closed_chains_and_null_unblock: summarizeSlice(s3, f3, d3),
      union_all_three: {
        rows: unionDiffs.length,
        verses: new Set(unionDiffs.map(x => x.vk)).size,
        byLang: unionDiffs.reduce((acc, x) => { acc[x.lang] = (acc[x.lang] || 0) + 1; return acc; }, {}),
        overlapBetweenSlices: overlap,
        diffPath: fU.path, diffSha256: fU.sha256,
        isolatedDbSha256: dU.isolatedDbSha256,
        protectedIdentical: dU.protectedIdentical,
        protectedWordMappingsSha256: baseProtectedFp.wordMappingsSha256,
        protectedWordMappingStrongsSha256: baseProtectedFp.wordMappingStrongsSha256
      }
    }
  };

  fs.writeFileSync(path.join(ROOT, 'scripts/engine_v1_34_inventory_and_summary.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8');

  console.log('\n=== ENGINE v1.34 CONSOLIDATED 3-SLICE FROZEN DIFFS & ISOLATED DBs ===');
  console.log(`Slice 1 (Exact Chains H/G)  : ${s1.length} rows / ${summary.slices.slice1_closed_exact_triple_chains_heb_grk.verses} verses | byLang=${JSON.stringify(summary.slices.slice1_closed_exact_triple_chains_heb_grk.byLang)}`);
  console.log(`Slice 2 (NULL Unblock H/G)  : ${s2.length} rows / ${summary.slices.slice2_null_morph_blocker_joint_unblock_heb_grk.verses} verses | byLang=${JSON.stringify(summary.slices.slice2_null_morph_blocker_joint_unblock_heb_grk.byLang)}`);
  console.log(`Slice 3 (Aramaic Dedicated) : ${s3.length} rows / ${summary.slices.slice3_aramaic_closed_chains_and_null_unblock.verses} verses | sub=${JSON.stringify(summary.slices.slice3_aramaic_closed_chains_and_null_unblock.subSlices)}`);
  console.log(`Union v1.34 (1..3, 0 ovl)   : ${unionDiffs.length} rows / ${summary.slices.union_all_three.verses} verses | byLang=${JSON.stringify(summary.slices.union_all_three.byLang)} | SHA=${summary.slices.union_all_three.diffSha256.slice(0, 12)}...`);
  console.log(`Protected FPs               : identical=${summary.slices.union_all_three.protectedIdentical.identical}`);
  console.log(`Elapsed                     : ${summary.elapsedMs}ms`);
}

if (require.main === module) {
  runIsolatedV134();
}

module.exports = {
  solveVerseClosedShiftGraphV134
};
