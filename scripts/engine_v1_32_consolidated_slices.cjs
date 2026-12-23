/**
 * scripts/engine_v1_32_consolidated_slices.cjs
 *
 * Engine v1.32 — 4 Targeted Pairwise-Disjoint Slices on Frozen Engine v1.31 Baseline:
 *   - Frozen v1.31 Baseline DB: `scratch/isolated_v1_31_union.db`
 *     SHA-256 = 15b3aed2ba5ddeacae02264409e52913a9e5d8feee31a3637f0478af9885ce59
 *     (220,331 / 434,351 clean [50.7265%], 3,036 complete verses, built atop accredited v410 9f9fb6b8...)
 *
 *   Slice 1 (`slice1_h4480_prefix_safe_completion`):
 *     - Safe resolution of `DEFERRED_PREFIX_ONLY_H4480_ON_COMPOUND_TOKEN` (0 position moves, 0 derived `morph_*` changes):
 *       ONLY for Arabic `مِنْ`/`عَنْ` (`H4480`, `morph_pos === 'preposition'`, `orig_morphology === null`, `st.lexical === true`,
 *       `tok.lemma` matches `^(?:c/)?m/`), ONLY when `verifyAuditorDerivedMorphExact` passes WITHOUT modifying ANY existing
 *       derived `morph_*` column (so `HR/R`, `HC/R/R`, `HR/Np`, `HC/R/Np`, `HR/D`, `HC/R/D` succeed while `HR/Ncmsc`,
 *       `HR/Ncmsa`, `HR/Vqc`, etc. are strictly deferred with `DEFERRED_H4480_COMPOUND_REQUIRES_STEM_MORPH` — never
 *       corrupting the preposition with stem noun/verb morphology or touching any peer component row!).
 *
 *   Slice 2 (`slice2_competing_claims_tie_resolution`):
 *     - Deterministic tie-breaking of 2-party `DEFERRED_COMPETING_ARABIC_CLAIMS_TIE` (never 3+ parties, never guessing):
 *       (2A) Direct outside-verse clean witness (`viaStem === null && witnessCount >= 2`) strictly beats stem/lexicon witness.
 *       (2B) Exact vocalized surface match (`origSurface === tok.text`) OR exact conjunction-vav/f-parity strictly beats non-exact peer.
 *       (Strictly preserves 1 Cor 15:40 #6/#9 `DEFERRED_COMPETING_ARABIC_CLAIMS_LEXICAL_TIE` & Gen 42:16 #13 unbracketed function word!)
 *
 *   Slice 3 (`slice3_closed_bracket_k_to_k_repeated`):
 *     - Closed-bracket `k-to-k` repeated Strong's (`k >= 2`, Hebrew + Greek + Aramaic):
 *       Strictly between two consecutive clean anchors `(L, R)` (`L.arPos < R.arPos`, `L.maxPos < R.minPos`, 0 inversion span),
 *       EXACT `k === innerToks.length` bijection, ZERO outside claims on any `innerToks[i].index` (including `AR_SYNTACTIC` real WMS),
 *       every member satisfies either 0-move verified-position completion or exact-triple monotonic alignment + all contextual guards,
 *       function words strictly restricted to 0-move or `|delta| <= 2` with 0 clause boundaries, atomic all-or-nothing per group!
 *
 *   Slice 4 (`slice4_aramaic_complementary_track`):
 *     - Complementary Biblical Aramaic track:
 *       (4A) `DEFERRED_ARAMAIC_REPEATED_STRONGS_IN_VERSE` verified-position completion (0 moves) ONLY when unique inside
 *            its closed clean-anchor bracket `(L, R)` (`innerMatches.length === 1`) — preserves Dan 4:32 #19 rejection!
 *       (4B) Aramaic verified-position `NULL`-morph / surface / BHS-locator completion with extended lexicon & cognate witness.
 *
 * Slice 3 non-adjacent anchor-crossing prohibition from v1.31 remains strictly enforced.
 * All previous guards (Rev 18:1, Luke 23:43, John 19:10, Matt 25:20 #18, Ps 75:9 #1, Zech 13:3 #8,
 * 1 Cor 15:40 #9, Gen 42:16 #13, Dan 4:32 #19) strictly preserved.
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
  verifyProtectedFingerprintsEqual
} = require('./engine_v1_18_strict_monotonic_exact_triple.cjs');
const { buildOutsideVerseCleanWitnessIndex } = require('./engine_v1_20_uniform_shift_blocks.cjs');
const { isContentWordMorph } = require('./engine_v1_27_high_impact_tracks.cjs');
const { canonArabicWord } = require('./whole_verse_general_repair_engine.cjs');
const {
  verifyAuditorDerivedMorphExact,
  deriveSafeAuditorMorph,
  applyV128DiffRecordsAtomically
} = require('./engine_v1_28_consolidated_slices.cjs');
const { buildContentStemWitnessIndexV129 } = require('./engine_v1_30_consolidated_slices.cjs');
const {
  buildLexiconArabicStemIndexV131
} = require('./engine_v1_31_consolidated_slices.cjs');

const ROOT = path.resolve(__dirname, '..');
const EXPECTED_V131_SHA = '15b3aed2ba5ddeacae02264409e52913a9e5d8feee31a3637f0478af9885ce59';
const EXPECTED_V410_SHA = '9f9fb6b8bf81f5b700bfdff191732f1ef1b6bf96a313accebed0acb37753eeee';

const AR_H4480_BARE_PREP_RE = /^(?:[وف])?(?:من|عن)$/;

function sha256File(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}
function normNull(v) {
  return (v === null || v === undefined || v === '') ? null : String(v);
}

// Re-use exact helpers from v1.31 / v1.28
const {
  checkV120ContextualGuards
} = require('./engine_v1_20_uniform_shift_blocks.cjs');
const {
  checkArabicConjunctionOnPrepositionGuard
} = require('./engine_v1_28_consolidated_slices.cjs');
const {
  checkArabicKinshipLexicalConflictGuard,
  checkPrefixOnlyPrepOnCompoundTokenGuard,
  checkArabicTopicParticleOnPronounGuard,
  isProperNounTokenV130
} = require('./engine_v1_30_consolidated_slices.cjs');
const { contentMorphStemsV131 } = require('./engine_v1_31_consolidated_slices.cjs');
const { parseLocatorPositions } = require('./engine_v1_18_strict_monotonic_exact_triple.cjs');

const COPULA_IDS = new Set(['G1510', 'G1096', 'H1961', 'H1934']);
const AR_COPULA_VERB_RE = /^(?:[وفل])?(?:كان|كانت|كانوا|كانا|كانتا|كنت|كنتم|كنا|يكون|تكون|يكونوا|يكونون|اكون|نكون|صار|صارت|صاروا|صرت|يصير|تصير|ليس|ليست|ليسوا|لست|لستم|لسنا)$/;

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
function crossesAnyAnchor(arPos, targetPos, anchors, selfId) {
  for (const a of anchors) {
    if (a.id === selfId) continue;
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

function checkGuardsV132(r, tok, lang, vk, witnessIdx, stemIdx, isContent, lexIdx, opts = {}) {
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
      if (opts.allowExtendedLexiconWitness && lexIdx.lexStemsV131) {
        const lexExt = lexIdx.lexStemsV131.get(r.strongsId);
        if (lexExt) {
          for (const st of stems) {
            if (st.length >= 3 && lexExt.has(st)) return { ok: true, witnessCount: 1, viaStem: `lex131:${st}` };
          }
        }
      }
      if (lang === 'aramaic' && lexIdx.aramaicCognateMap) {
        const cogs = lexIdx.aramaicCognateMap.get(r.strongsId);
        if (cogs) {
          for (const hebId of cogs) {
            for (const st of stems) {
              const k = `${hebId}|${st}`;
              if (stemIdx && stemIdx.stemPairCount && (stemIdx.stemPairCount.get(k) || 0) >= 1) {
                return { ok: true, witnessCount: stemIdx.stemPairCount.get(k), viaStem: `ar_cog:${hebId}:${st}` };
              }
              const hLex = lexIdx.lexStemsV131.get(hebId);
              if (hLex && st.length >= 3 && hLex.has(st)) {
                return { ok: true, witnessCount: 1, viaStem: `ar_cog_lex:${hebId}:${st}` };
              }
            }
          }
        }
      }
    }
  }
  return g;
}

function buildRowDiffRecordV132({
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

  if (r.origPos !== targetPos) {
    before.orig_word_position = r.origPos;
    after.orig_word_position = targetPos;
  }
  if (r.locator !== targetLocator) {
    before.verified_locator = r.locator;
    after.verified_locator = targetLocator;
  }
  if (wms0.origPos !== targetPos) {
    before.wms_orig_word_position = wms0.origPos;
    after.wms_orig_word_position = targetPos;
  }
  if (r.origSurface !== targetSurface) {
    before.orig_surface = r.origSurface;
    after.orig_surface = targetSurface;
  }
  if (wms0.origComponent !== targetSurface) {
    before.wms_orig_component = wms0.origComponent;
    after.wms_orig_component = targetSurface;
  }
  if (targetOrigWord && r.origWord !== targetOrigWord) {
    before.orig_word = r.origWord;
    after.orig_word = targetOrigWord;
  }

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
      morphPos: normNull(r.morphPos),
      morphStem: normNull(r.morphStem),
      morphTense: normNull(r.morphTense),
      morphVoice: normNull(r.morphVoice),
      morphMood: normNull(r.morphMood),
      morphPerson: normNull(r.morphPerson),
      morphNumber: normNull(r.morphNumber),
      morphGender: normNull(r.morphGender),
      morphCase: normNull(r.morphCase)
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
  for (const r of rows) {
    const posList = getRealOutsidePositions(r);
    for (const p of posList) posClaimers.set(p, (posClaimers.get(p) || 0) + 1);
    if (r.st && r.st.overall && posList.length > 0) {
      cleanAnchors.push({ id: r.id, arPos: r.arPos, minPos: posList[0], maxPos: posList[posList.length - 1], row: r });
    }
  }
  cleanAnchors.sort((a, b) => a.arPos - b.arPos);
  const invSpans = computeInversionSpans(cleanAnchors);
  return { isGreek, expectedMorphSource, oshbOsis, mkLoc, cleanAnchors, posClaimers, invSpans };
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
 * SLICE 1: Safe Prefix-Only H4480 on Compound Token (`0` moves, `0` derived `morph_*` edits!)
 *   - Strictly preserves all existing derived morphology columns (`forbidDerivedMorphChange: true`),
 *     so ONLY compound tokens that do NOT require noun/verb/adjective stem morphology (`HR/R`, `HC/R/R`,
 *     `HR/Np`, `HC/R/Np`, `HR/D`, `HC/R/D`, `HR/Pdx*`, etc.) are accepted, while `HR/Ncmsc`, `HR/Vqc`,
 *     etc. are strictly rejected (`DEFERRED_H4480_COMPOUND_REQUIRES_STEM_MORPH`).
 */
function evaluateVerseV132Slice1H4480SafePrefix({
  book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx, stemIdx, lexIdx
}) {
  if (isProtected || lang === 'greek') return { records: [], rejected: [] };
  const vk = `${book}:${ch}:${vs}`;
  const ctx = getVerseContext(book, ch, vs, bhsCh, bhsVs, lang, tokens, rows);
  const { expectedMorphSource, oshbOsis, mkLoc, cleanAnchors } = ctx;
  const records = [];
  const rejected = [];

  for (const r of rows) {
    if (!r.st || r.st.overall || !r.st.lexical || r.strongsId !== 'H4480') continue;
    if (r.morphPos !== 'preposition') {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_H4480_NOT_PREPOSITION_POS' });
      continue;
    }
    if (r.relType === 'compound_phrase') continue;
    if ((r.morphSource && r.morphSource !== expectedMorphSource) || (r.verifiedSource && r.verifiedSource !== expectedMorphSource)) continue;
    const wms = r.wms || [];
    if (wms.length !== 1 || wms[0].role !== 'primary' || wms[0].strongsId !== 'H4480') continue;
    if (!r.origPos || r.origPos <= 0 || r.origPos > tokens.length) continue;

    const tok = tokens.find(t => t.index === r.origPos);
    if (!tok || !tok.morph || !tok.lemma) continue;
    if (findOshbCompoundSpanAt(tokens, tok.index)) continue;
    // Must be a compound token with leading m/ prefix (prefix-only H4480 case!)
    if (checkPrefixOnlyPrepOnCompoundTokenGuard(r, tok, false).ok) continue;
    if (!/^(?:c\/)?m\//.test(tok.lemma.trim())) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_H4480_NO_M_PREFIX_LEMMA' });
      continue;
    }
    const arCanon = canonArabicWord(r.arWord || '');
    if (!AR_H4480_BARE_PREP_RE.test(arCanon)) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_H4480_ARABIC_NOT_BARE_MIN_AN' });
      continue;
    }
    // Never overwrite existing non-NULL orig_morphology unless it already equals tok.morph
    const allowNullMorph = !r.origMorph;
    if (!allowNullMorph && r.origMorph !== tok.morph) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_H4480_NON_NULL_MORPH_CONFLICT' });
      continue;
    }
    // No other H4480 row at the same token position
    const sameH4480AtPos = rows.filter(o => o.strongsId === 'H4480' && o.origPos === r.origPos).length;
    if (sameH4480AtPos !== 1) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_H4480_DUPLICATE_AT_POS' });
      continue;
    }
    if (crossesAnyAnchor(r.arPos, r.origPos, cleanAnchors, r.id)) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_CROSSES_CLEAN_ANCHOR' });
      continue;
    }

    const mask = `${r.st.lexical ? 1 : 0}${r.st.lemmaSurface ? 1 : 0}${r.st.morphology ? 1 : 0}${r.st.sourceLocator ? 1 : 0}`;
    const needsLocSync = mask === '1000' || mask === '1100' || mask === '1010' || mask === '1110';
    const targetLoc = needsLocSync ? mkLoc(r.origPos) : r.locator;
    if (needsLocSync) {
      const lr = validateCanonicalLocator({ locator: targetLoc, isSyntactic: false, lang, book, ch, vs, oshbOsis, arPos: r.arPos, origPos: r.origPos, morphSource: r.morphSource, tokenCount: tokens.length });
      if (!lr.ok) continue;
    } else if (validateOldLocatorIdentity(r, { book, ch, vs, bhsCh, bhsVs, isGreek: false })) continue;

    // Pre-check: existing derived morph columns MUST already satisfy auditor for tok.morph (ZERO morph_* edits!)
    const curDerived = {
      morphPos: normNull(r.morphPos), morphStem: normNull(r.morphStem), morphTense: normNull(r.morphTense),
      morphVoice: normNull(r.morphVoice), morphMood: normNull(r.morphMood), morphPerson: normNull(r.morphPerson),
      morphNumber: normNull(r.morphNumber), morphGender: normNull(r.morphGender), morphCase: normNull(r.morphCase)
    };
    if (verifyAuditorDerivedMorphExact(lang, tok.morph, tok.morph, curDerived) !== null) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_H4480_COMPOUND_REQUIRES_STEM_MORPH' });
      continue;
    }

    const g = checkGuardsV132(r, tok, lang, vk, witnessIdx, stemIdx, false, lexIdx, { allowH4480SafePrefix: true });
    if (!g.ok) { rejected.push({ arPos: r.arPos, reason: g.reason }); continue; }

    const subSlice = /^(?:HC\/)?(?:HR\/)?R$/.test(tok.morph)
      ? '1A_h4480_compound_preposition_HR_R'
      : (/\/Np(?:$|\/)/.test(tok.morph) ? '1B_h4480_prefix_on_proper_noun' : '1C_h4480_prefix_on_adverb_or_particle');

    const rec = buildRowDiffRecordV132({
      slice: 'slice1_h4480_prefix_safe_completion', subSlice,
      verseSetId: `${r.id}#S1`, verseSetSize: 1,
      r, tok, targetPos: r.origPos, targetLocator: targetLoc,
      lang, isGreek: false, witnessCount: g.witnessCount, viaStem: g.viaStem,
      allowMorphRawUpdate: allowNullMorph, forbidDerivedMorphChange: true
    });
    if (rec) records.push(rec);
  }
  return { records, rejected };
}

/**
 * SLICE 2: Deterministic Tie-Breaker for 2-Party Competing Claims (`TIE` only — never 3+ parties, never guessing!)
 *   - Only activates when BOTH {a, b} passed monotonicity + guards for the same unique exact-triple token `t`
 *     (which v1.31 deferred as `DEFERRED_COMPETING_ARABIC_CLAIMS_TIE`).
 *   - Explicit deterministic tie-breakers (strictly 1 winner, else keep deferred!):
 *     (2A) Direct outside-verse clean witness (`viaStem === null && witnessCount >= 2`) beats stem/lexicon witness.
 *     (2B) Exact vocalized surface match (`r.origSurface === tokSurface`) beats non-exact surface.
 *     (2C) Exact Arabic vav/f-conjunction parity (`hasArConj === hasSrcConj`) beats parity mismatch.
 */
function evaluateVerseV132Slice2CompetingTieResolution({
  book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx, stemIdx, lexIdx,
  excludeRowIds, reservedTargetPositions
}) {
  if (isProtected) return { moves: [], rejected: [] };
  const vk = `${book}:${ch}:${vs}`;
  const ctx = getVerseContext(book, ch, vs, bhsCh, bhsVs, lang, tokens, rows);
  const { isGreek, expectedMorphSource, oshbOsis, mkLoc, cleanAnchors, invSpans } = ctx;
  const reserved = new Set(reservedTargetPositions || []);
  const rejected = [];

  const claimsByPos = new Map();
  for (const r of rows) {
    if (excludeRowIds && excludeRowIds.has(r.id)) continue;
    if (!isRowEligibleForMove(r, expectedMorphSource, book, ch, vs, bhsCh, bhsVs, isGreek)) continue;
    const exactMatches = tokens.filter(t => {
      if (isGreek && (/^RA\b/.test(t.morph || '') || r.strongsId === 'G3588')) return false;
      if (!isGreek && findOshbCompoundSpanAt(tokens, t.index)) return false;
      const lOk = isGreek ? (t.lemma && greekStrongsMatchesLemma(r.strongsId, t.lemma)) : (t.lemma && verifyHebrewStrongsAgainstLemma(r.strongsId, t.lemma, r.origMorph || t.morph));
      if (!lOk) return false;
      return tokenConsEq(r, t, isGreek) && r.origMorph && r.origMorph === t.morph;
    });
    if (exactMatches.length === 1) {
      const t = exactMatches[0];
      if (!claimsByPos.has(t.index)) claimsByPos.set(t.index, []);
      claimsByPos.get(t.index).push({ r, t });
    }
  }

  const evalOne = ({ r, t }) => {
    if (t.index === r.origPos) return { ok: false, reason: 'ALREADY_AT_POS' };
    if (inAnyInvSpan(r.arPos, t.index, invSpans)) return { ok: false, reason: 'DEFERRED_BRACKET_IN_INVERSION_ZONE' };
    if (crossesAnyAnchor(r.arPos, t.index, cleanAnchors, r.id)) return { ok: false, reason: 'DEFERRED_CROSSES_CLEAN_ANCHOR' };
    if (isCopulaOrAuxRow(r) && r.origPos && r.origPos > 0) {
      const lo = Math.min(r.origPos, t.index), hi = Math.max(r.origPos, t.index);
      if (tokens.some(tk => tk.index > lo && tk.index < hi && isClauseBoundaryToken(isGreek, tk))) {
        return { ok: false, reason: 'DEFERRED_COPULA_CROSSES_CLAUSE_BOUNDARY' };
      }
    }
    const isC = isContentWordMorph(isGreek, t.morph);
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
    return checkGuardsV132(r, t, lang, vk, witnessIdx, stemIdx, isC, lexIdx);
  };

  const candidates = [];
  for (const [pos, arr] of claimsByPos.entries()) {
    if (arr.length !== 2 || reserved.has(pos)) continue;
    const e0 = evalOne(arr[0]);
    const e1 = evalOne(arr[1]);
    // Only tie-break genuine 2-party TIES (both ok)
    if (!(e0.ok && e1.ok)) continue;

    const r0 = arr[0].r, r1 = arr[1].r, t = arr[0].t;
    const tokSurf = isGreek ? (t.surfaceClean || t.surface) : (t.text || t.surface);
    let winIdx = -1, subSlice = null;

    // 2A: Direct witness (>= 2) strictly beats stem/lexicon witness
    const dir0 = !e0.viaStem && (e0.witnessCount || 0) >= 2;
    const dir1 = !e1.viaStem && (e1.witnessCount || 0) >= 2;
    if (dir0 !== dir1 && (Boolean(e0.viaStem) !== Boolean(e1.viaStem))) {
      winIdx = dir0 ? 0 : 1;
      subSlice = '2A_direct_witness_beats_stem';
    }
    // 2B: Exact vocalized surface match beats non-exact surface
    if (winIdx === -1) {
      const s0 = r0.origSurface === tokSurf;
      const s1 = r1.origSurface === tokSurf;
      if (s0 !== s1) {
        winIdx = s0 ? 0 : 1;
        subSlice = '2B_exact_vocalized_surface_beats_non_exact';
      }
    }
    // 2C: Exact Hebrew/Aramaic Vav-conjunction parity (`HC/`/`AC/` vs Arabic leading `و`/`ف`)
    if (winIdx === -1 && !isGreek) {
      const srcHasConj = /^(?:HC|AC)\//.test(t.morph || '');
      const ar0 = canonArabicWord(r0.arWord || '');
      const ar1 = canonArabicWord(r1.arWord || '');
      // Only check leading conjunction when stripping it leaves >= 3 letters (avoid root و words like ولد/وقف)
      const c0 = ar0.length >= 4 && /^[وف]/.test(ar0);
      const c1 = ar1.length >= 4 && /^[وف]/.test(ar1);
      const p0 = c0 === srcHasConj;
      const p1 = c1 === srcHasConj;
      if (p0 !== p1) {
        winIdx = p0 ? 0 : 1;
        subSlice = '2C_vav_conjunction_parity_tiebreak';
      }
    }

    if (winIdx === -1) {
      rejected.push({ arPos: r0.arPos, reason: 'DEFERRED_COMPETING_TIE_UNRESOLVED' });
      rejected.push({ arPos: r1.arPos, reason: 'DEFERRED_COMPETING_TIE_UNRESOLVED' });
      continue;
    }

    const win = arr[winIdx], lose = arr[1 - winIdx], winG = winIdx === 0 ? e0 : e1;
    // Non-adjacent tie-break safety guard (Ps 78:38 #11 "غَضَبَهُ" vs #15 "سَخَطِهِ" -> w13 חֲמָתוֹ):
    // When competing Arabic rows are NOT adjacent (`|r1.arPos - r0.arPos| > 1`), require the winner
    // to be strictly closer to `t.index` than the loser (both in arPos and origPos) so an earlier-clause
    // word can never steal a later-clause synonym's token across intervening words.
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

  let active = candidates;
  let changed = true;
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
      if (ok) next.push(x);
      else changed = true;
    }
    active = next;
  }

  const moves = [];
  const verseSetId = `${vk}#S2`;
  for (const x of active) {
    const newLoc = mkLoc(x.targetPos);
    const lr = validateCanonicalLocator({ locator: newLoc, isSyntactic: false, lang, book, ch, vs, oshbOsis, arPos: x.row.arPos, origPos: x.targetPos, morphSource: x.row.morphSource, tokenCount: tokens.length });
    if (!lr.ok) continue;
    const rec = buildRowDiffRecordV132({
      slice: 'slice2_competing_claims_tie_resolution', subSlice: x.subSlice,
      verseSetId, verseSetSize: active.length,
      r: x.row, tok: x.tok, targetPos: x.targetPos, targetLocator: newLoc,
      lang, isGreek, witnessCount: x.witnessCount, viaStem: x.viaStem,
      allowMorphRawUpdate: false, forbidDerivedMorphChange: false
    });
    if (rec) moves.push(rec);
  }
  if (moves.length !== active.length) return { moves: [], rejected };
  return { moves, rejected };
}

/**
 * SLICE 3: Closed-Bracket k-to-k Repeated Strong's Bijection (`k >= 2`, joint monotonic closed-bracket fixed-point)
 *   - Within a closed clean-anchor bracket `(L, R)`, multiple `k-to-k` groups (and exact-triple peers inside the same
 *     bracket that vacate a `k-to-k` target slot) are resolved jointly in a strict monotonic fixed-point loop so
 *     coupled shifts inside `(L, R)` vacate each other's old slots atomically while preserving 0 outside collisions.
 *   - Every `k-to-k` group is kept or evicted atomically as a whole unit; brackets with no accepted `k-to-k` group emit 0 rows.
 */
function evaluateVerseV132Slice3ClosedBracketKtoK({
  book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx, stemIdx, lexIdx,
  excludeRowIds, reservedTargetPositions
}) {
  if (isProtected) return { moves: [], rejected: [] };
  const vk = `${book}:${ch}:${vs}`;
  const ctx = getVerseContext(book, ch, vs, bhsCh, bhsVs, lang, tokens, rows);
  const { isGreek, expectedMorphSource, oshbOsis, mkLoc, cleanAnchors, invSpans } = ctx;
  const reserved = new Set(reservedTargetPositions || []);
  const rejected = [];

  if (cleanAnchors.length < 2) return { moves: [], rejected };

  const groupMoves = [];
  const usedIdsLocal = new Set();
  const usedTargetsLocal = new Set();

  for (let i = 0; i < cleanAnchors.length - 1; i++) {
    const L = cleanAnchors[i], R = cleanAnchors[i + 1];
    if (R.arPos <= L.arPos + 1 || R.minPos <= L.maxPos + 1) continue;
    if (inAnyInvSpan(L.arPos, L.maxPos, invSpans) || inAnyInvSpan(R.arPos, R.minPos, invSpans)) continue;

    const bracketRows = rows.filter(r => r.arPos > L.arPos && r.arPos < R.arPos);
    const byStr = new Map();
    for (const r of bracketRows) {
      if (!r.strongsId) continue;
      if (!byStr.has(r.strongsId)) byStr.set(r.strongsId, []);
      byStr.get(r.strongsId).push(r);
    }

    // Build candidate items in this bracket:
    //  - k-to-k repeated groups (k >= 2, atomic groupKey = `K2K:${sid}`)
    //  - single exact-triple helper peers inside the same bracket (only used if a k-to-k group succeeds in this bracket)
    const bracketItems = [];
    let hasAnyK2K = false;

    for (const [sid, allGrp] of byStr.entries()) {
      if (isGreek && sid === 'G3588') continue;
      if (allGrp.some(r => !r.st || r.st.overall || (excludeRowIds && excludeRowIds.has(r.id)) || usedIdsLocal.has(r.id))) {
        continue;
      }
      if (!allGrp.every(r => isRowEligibleForMove(r, expectedMorphSource, book, ch, vs, bhsCh, bhsVs, isGreek))) {
        continue;
      }

      const innerToks = tokens.filter(t => {
        if (t.index <= L.maxPos || t.index >= R.minPos) return false;
        if (isGreek && /^RA\b/.test(t.morph || '')) return false;
        if (!isGreek && findOshbCompoundSpanAt(tokens, t.index)) return false;
        return isGreek ? (t.lemma && greekStrongsMatchesLemma(sid, t.lemma)) : (t.lemma && verifyHebrewStrongsAgainstLemma(sid, t.lemma, t.morph));
      });

      const isK2K = allGrp.length >= 2;
      if (innerToks.length !== allGrp.length) {
        if (isK2K) for (const r of allGrp) rejected.push({ arPos: r.arPos, reason: 'DEFERRED_K2K_COUNT_MISMATCH' });
        continue;
      }

      const sortedGrp = [...allGrp].sort((a, b) => a.arPos - b.arPos);
      const sortedToks = [...innerToks].sort((a, b) => a.index - b.index);
      const groupKey = isK2K ? `K2K:${sid}` : `PEER:${sortedGrp[0].id}`;
      const built = [];
      let allOk = true;
      let failReason = null;

      for (let j = 0; j < sortedGrp.length; j++) {
        const r = sortedGrp[j], tok = sortedToks[j];
        const isAtPos = r.origPos === tok.index;
        const isExactTriple = Boolean(tokenConsEq(r, tok, isGreek) && r.origMorph && r.origMorph === tok.morph);
        const isVerifiedAtPos = Boolean(isK2K && isAtPos && r.st.lexical && r.st.sourceLocator && (!r.origMorph || r.origMorph === tok.morph));

        if (!isExactTriple && !isVerifiedAtPos) {
          allOk = false; failReason = 'DEFERRED_K2K_MEMBER_NOT_EXACT_OR_AT_POS'; break;
        }
        const isC = isContentWordMorph(isGreek, tok.morph);
        if (!isC && !isAtPos) {
          if (!r.origPos || Math.abs(r.origPos - tok.index) > 2) {
            allOk = false; failReason = 'DEFERRED_K2K_FUNCTION_WORD_WIDE_MOVE'; break;
          }
          const lo = Math.min(r.origPos, tok.index), hi = Math.max(r.origPos, tok.index);
          if (tokens.some(tk => tk.index > lo && tk.index < hi && isClauseBoundaryToken(isGreek, tk))) {
            allOk = false; failReason = 'DEFERRED_K2K_FUNCTION_WORD_CROSSES_CLAUSE'; break;
          }
        }
        if (isCopulaOrAuxRow(r) && !isAtPos && r.origPos > 0) {
          const lo = Math.min(r.origPos, tok.index), hi = Math.max(r.origPos, tok.index);
          if (tokens.some(tk => tk.index > lo && tk.index < hi && isClauseBoundaryToken(isGreek, tk))) {
            allOk = false; failReason = 'DEFERRED_COPULA_CROSSES_CLAUSE_BOUNDARY'; break;
          }
        }
        const g = checkGuardsV132(r, tok, lang, vk, witnessIdx, stemIdx, isC, lexIdx);
        if (!g.ok) {
          allOk = false; failReason = g.reason; break;
        }
        const newLoc = mkLoc(tok.index);
        const lr = validateCanonicalLocator({ locator: newLoc, isSyntactic: false, lang, book, ch, vs, oshbOsis, arPos: r.arPos, origPos: tok.index, morphSource: r.morphSource, tokenCount: tokens.length });
        if (!lr.ok) {
          allOk = false; failReason = 'DEFERRED_INVALID_LOCATOR'; break;
        }
        built.push({
          r, tok, targetPos: tok.index, targetLoc: newLoc, isK2K, groupKey,
          allowNullMorph: isVerifiedAtPos && !r.origMorph,
          subSlice: isK2K ? (isVerifiedAtPos ? '3A_k2k_verified_pos_completion' : '3B_k2k_monotonic_exact_triple_shift') : '3C_k2k_coupled_bracket_peer',
          witnessCount: g.witnessCount, viaStem: g.viaStem
        });
      }

      if (allOk && built.length === sortedGrp.length) {
        if (isK2K) hasAnyK2K = true;
        for (const it of built) bracketItems.push(it);
      } else if (isK2K) {
        for (const r of sortedGrp) rejected.push({ arPos: r.arPos, reason: failReason || 'DEFERRED_K2K_GROUP_REJECTED' });
      }
    }

    if (!hasAnyK2K || bracketItems.length === 0) continue;

    // Joint fixed-point eviction inside bracket (L, R): atomic per groupKey!
    let active = bracketItems;
    let changed = true;
    while (changed && active.length > 0) {
      changed = false;
      const activeIds = new Set(active.map(x => x.r.id));
      const outsideOcc = new Set();
      for (const o of rows) {
        if (activeIds.has(o.id)) continue;
        for (const p of getRealOutsidePositions(o)) outsideOcc.add(p);
      }
      const tCounts = new Map();
      for (const x of active) tCounts.set(x.targetPos, (tCounts.get(x.targetPos) || 0) + 1);
      const badGroups = new Set();
      for (const x of active) {
        let ok = (tCounts.get(x.targetPos) || 0) === 1 && !outsideOcc.has(x.targetPos) && !reserved.has(x.targetPos) && !usedTargetsLocal.has(x.targetPos);
        if (ok) {
          for (const y of active) {
            if (x.r.id === y.r.id) continue;
            if ((y.r.arPos < x.r.arPos && y.targetPos >= x.targetPos) || (y.r.arPos > x.r.arPos && y.targetPos <= x.targetPos)) {
              ok = false; break;
            }
          }
        }
        if (!ok) badGroups.add(x.groupKey);
      }
      if (badGroups.size > 0) {
        for (const x of active) {
          if (badGroups.has(x.groupKey) && x.isK2K) {
            rejected.push({ arPos: x.r.arPos, reason: 'DEFERRED_K2K_TARGET_OCCUPIED' });
          }
        }
        active = active.filter(x => !badGroups.has(x.groupKey));
        changed = true;
      }
    }

    // Must still have at least one accepted k-to-k group in this bracket!
    if (!active.some(x => x.isK2K)) continue;

    const verseSetId = `${vk}#S3_${L.arPos}_${R.arPos}`;
    const builtRecs = [];
    let buildOk = true;
    for (const x of active) {
      const rec = buildRowDiffRecordV132({
        slice: 'slice3_closed_bracket_k_to_k_repeated', subSlice: x.subSlice,
        verseSetId, verseSetSize: active.length,
        r: x.r, tok: x.tok, targetPos: x.targetPos, targetLocator: x.targetLoc,
        lang, isGreek, witnessCount: x.witnessCount, viaStem: x.viaStem,
        allowMorphRawUpdate: x.allowNullMorph, forbidDerivedMorphChange: false
      });
      if (!rec) { buildOk = false; break; }
      builtRecs.push(rec);
    }
    if (buildOk && builtRecs.length === active.length) {
      for (const rec of builtRecs) {
        groupMoves.push(rec);
        usedIdsLocal.add(rec.id);
        const tp = Object.prototype.hasOwnProperty.call(rec.after, 'orig_word_position') ? rec.after.orig_word_position : rec.locks.orig_word_position;
        usedTargetsLocal.add(tp);
      }
    }
  }
  return { moves: groupMoves, rejected };
}

/**
 * SLICE 4: Complementary Biblical Aramaic Track (4A bracket-unique repeated + 4B extended cognate/lexicon NULL completion)
 */
function evaluateVerseV132Slice4AramaicComplementary({
  book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx, stemIdx, lexIdx,
  excludeRowIds, reservedTargetPositions
}) {
  if (isProtected || lang !== 'aramaic') return { records: [], rejected: [] };
  const vk = `${book}:${ch}:${vs}`;
  const ctx = getVerseContext(book, ch, vs, bhsCh, bhsVs, lang, tokens, rows);
  const { expectedMorphSource, oshbOsis, mkLoc, cleanAnchors, posClaimers } = ctx;
  const reserved = new Set(reservedTargetPositions || []);
  const records = [];
  const rejected = [];

  for (const r of rows) {
    if (excludeRowIds && excludeRowIds.has(r.id)) continue;
    if (!r.st || r.st.overall || !r.st.lexical || !r.strongsId) continue;
    if (r.morphPos === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'))) continue;
    if ((r.morphSource && r.morphSource !== expectedMorphSource) || (r.verifiedSource && r.verifiedSource !== expectedMorphSource)) continue;
    if (r.relType === 'compound_phrase') continue;
    const wms = r.wms || [];
    if (wms.length !== 1 || wms[0].role !== 'primary' || wms[0].strongsId !== r.strongsId) continue;
    if (!r.origPos || r.origPos <= 0 || r.origPos > tokens.length) continue;
    if ((posClaimers.get(r.origPos) || 0) !== 1 || reserved.has(r.origPos)) continue;

    const tok = tokens.find(t => t.index === r.origPos);
    if (!tok || !tok.morph) continue;
    if (findOshbCompoundSpanAt(tokens, tok.index)) continue;
    if (!verifyHebrewStrongsAgainstLemma(r.strongsId, tok.lemma, r.origMorph || tok.morph)) continue;
    if (crossesAnyAnchor(r.arPos, r.origPos, cleanAnchors, r.id)) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_CROSSES_CLEAN_ANCHOR' });
      continue;
    }

    const mask = `${r.st.lexical ? 1 : 0}${r.st.lemmaSurface ? 1 : 0}${r.st.morphology ? 1 : 0}${r.st.sourceLocator ? 1 : 0}`;
    const allowNullMorph = !r.origMorph && (mask === '1101' || mask === '1001' || mask === '1100' || mask === '1000');
    const keepEqMorph = Boolean(r.origMorph && r.origMorph === tok.morph && (mask === '1101' || mask === '1011' || mask === '1001' || mask === '1110'));
    if (!allowNullMorph && !keepEqMorph) continue;

    // Check repeated Strong's: MUST be unique inside its closed clean-anchor bracket (L, R)!
    const nonAdjRepeats = tokens.filter(tk => tk.index !== tok.index && Math.abs(tk.index - tok.index) > 1 && verifyHebrewStrongsAgainstLemma(r.strongsId, tk.lemma, tk.morph));
    let subSlice = '4B_aramaic_unique_verified_completion';
    if (nonAdjRepeats.length > 0) {
      let leftMax = 0, rightMin = tokens.length + 1;
      for (const a of cleanAnchors) {
        if (a.id === r.id) continue;
        if (a.arPos < r.arPos && a.maxPos > leftMax) leftMax = a.maxPos;
        if (a.arPos > r.arPos && a.minPos < rightMin) rightMin = a.minPos;
      }
      if (!(leftMax > 0 && rightMin <= tokens.length && tok.index > leftMax && tok.index < rightMin)) {
        rejected.push({ arPos: r.arPos, reason: 'DEFERRED_ARAMAIC_REPEATED_UNBRACKETED' });
        continue;
      }
      const inBracketRepeats = nonAdjRepeats.filter(tk => tk.index > leftMax && tk.index < rightMin);
      if (inBracketRepeats.length > 0) {
        rejected.push({ arPos: r.arPos, reason: 'DEFERRED_ARAMAIC_REPEATED_AMBIGUOUS_IN_BRACKET' });
        continue;
      }
      subSlice = '4A_aramaic_bracket_unique_repeated_completion';
    }

    const needsLocSync = mask === '1100' || mask === '1000' || mask === '1110';
    const targetLoc = needsLocSync ? mkLoc(r.origPos) : r.locator;
    if (needsLocSync) {
      const lr = validateCanonicalLocator({ locator: targetLoc, isSyntactic: false, lang, book, ch, vs, oshbOsis, arPos: r.arPos, origPos: r.origPos, morphSource: r.morphSource, tokenCount: tokens.length });
      if (!lr.ok) continue;
    } else if (validateOldLocatorIdentity(r, { book, ch, vs, bhsCh, bhsVs, isGreek: false })) continue;

    const isC = isContentWordMorph(false, tok.morph);
    const g = checkGuardsV132(r, tok, lang, vk, witnessIdx, stemIdx, isC, lexIdx, { allowExtendedLexiconWitness: isC });
    if (!g.ok) { rejected.push({ arPos: r.arPos, reason: g.reason }); continue; }

    const rec = buildRowDiffRecordV132({
      slice: 'slice4_aramaic_complementary_track', subSlice,
      verseSetId: `${r.id}#S4`, verseSetSize: 1,
      r, tok, targetPos: r.origPos, targetLocator: targetLoc,
      lang, isGreek: false, witnessCount: g.witnessCount, viaStem: g.viaStem,
      allowMorphRawUpdate: allowNullMorph, forbidDerivedMorphChange: false
    });
    if (rec) {
      records.push(rec);
      reserved.add(r.origPos);
    }
  }
  return { records, rejected };
}

function runIsolatedV132() {
  const t0 = Date.now();
  const sqlitePath = (process.platform === 'win32' && fs.existsSync(path.join(ROOT, 'sqlite_dist/sqlite3.exe')))
    ? path.join(ROOT, 'sqlite_dist/sqlite3.exe') : 'sqlite3';

  const BASE_DB = path.join(ROOT, 'scratch/isolated_v1_31_union.db');
  const V131_STATUS = path.join(ROOT, 'scratch/v1_31_union_status.tsv');
  const V410_BACKUP = path.join(ROOT, 'scratch/v410_promoted_backup.db');

  if (!fs.existsSync(BASE_DB)) throw new Error(`Missing frozen v1.31 DB: ${BASE_DB}`);
  const baseSha = sha256File(BASE_DB);
  if (baseSha !== EXPECTED_V131_SHA) throw new Error(`v1.31 DB SHA mismatch: ${baseSha}`);
  if (fs.existsSync(V410_BACKUP) && sha256File(V410_BACKUP) !== EXPECTED_V410_SHA) {
    throw new Error('v410 backup DB SHA mismatch!');
  }
  console.log(`Verified frozen v1.31 DB SHA-256: ${baseSha}`);

  const protectedSet = loadProtectedAdjudicatedVerses(ROOT);
  const baseProtectedFp = computeProtectedRegistryFingerprint(BASE_DB, protectedSet);

  const statusMap = new Map();
  let totalRows = 0, cleanRows = 0, alertedRows = 0;
  const inventoryByLang = {
    hebrew: { total: 0, clean: 0, alerted: 0, bitmasks: {} },
    aramaic: { total: 0, clean: 0, alerted: 0, bitmasks: {} },
    greek: { total: 0, clean: 0, alerted: 0, bitmasks: {} }
  };
  for (const l of fs.readFileSync(V131_STATUS, 'utf8').split('\n')) {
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
  if (totalRows !== 434351 || cleanRows !== 220331) {
    throw new Error(`v1.31 status mismatch: total=${totalRows}, clean=${cleanRows}`);
  }

  const witnessIdx = buildOutsideVerseCleanWitnessIndex(BASE_DB, statusMap, sqlitePath, ROOT);
  const { oshbByBook, sblByBook } = loadAllSources();

  const tmpSql = path.join(ROOT, 'scratch/_tmp_v132_dump.sql');
  const tmpWm = path.join(ROOT, 'scratch/_tmp_v132_wm.tsv');
  const tmpWms = path.join(ROOT, 'scratch/_tmp_v132_wms.tsv');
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

    // Slice 1: Safe H4480 Prefix Completion
    const r1 = evaluateVerseV132Slice1H4480SafePrefix({ book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexIdx });
    for (const m of r1.records) { s1.push(m); usedIds.add(m.id); usedTargets.add(getTargetPos(m)); }
    for (const x of r1.rejected) incRej(deferredReasons.slice1, x.reason);

    // Slice 2: Deterministic 2-Party Competing Claims Tie-Resolution
    const r2 = evaluateVerseV132Slice2CompetingTieResolution({ book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexIdx, excludeRowIds: usedIds, reservedTargetPositions: usedTargets });
    for (const m of r2.moves) { s2.push(m); usedIds.add(m.id); usedTargets.add(getTargetPos(m)); }
    for (const x of r2.rejected) incRej(deferredReasons.slice2, x.reason);

    // Slice 3: Closed-Bracket k-to-k Repeated Strong's
    const r3 = evaluateVerseV132Slice3ClosedBracketKtoK({ book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexIdx, excludeRowIds: usedIds, reservedTargetPositions: usedTargets });
    for (const m of r3.moves) { s3.push(m); usedIds.add(m.id); usedTargets.add(getTargetPos(m)); }
    for (const x of r3.rejected) incRej(deferredReasons.slice3, x.reason);

    // Slice 4: Complementary Aramaic Track
    const r4 = evaluateVerseV132Slice4AramaicComplementary({ book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexIdx, excludeRowIds: usedIds, reservedTargetPositions: usedTargets });
    for (const m of r4.records) { s4.push(m); usedIds.add(m.id); usedTargets.add(getTargetPos(m)); }
    for (const x of r4.rejected) incRej(deferredReasons.slice4, x.reason);
  }

  // Assert zero pairwise overlap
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

  const f1 = writeDiff('engine_v1_32_slice1_h4480_safe_prefix_diff.jsonl', s1);
  const f2 = writeDiff('engine_v1_32_slice2_competing_tie_diff.jsonl', s2);
  const f3 = writeDiff('engine_v1_32_slice3_closed_bracket_k2k_diff.jsonl', s3);
  const f4 = writeDiff('engine_v1_32_slice4_aramaic_complementary_diff.jsonl', s4);
  const fU = writeDiff('engine_v1_32_union_frozen_diff.jsonl', unionDiffs);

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

  const d1 = buildIsoDb('isolated_v1_32_slice1.db', s1);
  const d2 = buildIsoDb('isolated_v1_32_slice2.db', s2);
  const d3 = buildIsoDb('isolated_v1_32_slice3.db', s3);
  const d4 = buildIsoDb('isolated_v1_32_slice4.db', s4);
  const dU = buildIsoDb('isolated_v1_32_union.db', unionDiffs);

  const summarizeSlice = (arr, fObj, dObj) => {
    const byLang = {};
    const subSlices = {};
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
    engine: 'Engine v1.32',
    v131BaselineCommit: 'ff9e575bb61e7dcce5ff232d70f21333312b0763',
    v131BaselineDbSha256: EXPECTED_V131_SHA,
    v410AccreditedDbSha256: EXPECTED_V410_SHA,
    baselineStatsV131: {
      totalRows, cleanRows, alertedRows,
      completeVerses: 3036,
      inventoryByLang
    },
    elapsedMs: Date.now() - t0,
    deferredReasonsBySlice: {
      slice1: sortObj(deferredReasons.slice1),
      slice2: sortObj(deferredReasons.slice2),
      slice3: sortObj(deferredReasons.slice3),
      slice4: sortObj(deferredReasons.slice4)
    },
    slices: {
      slice1_h4480_prefix_safe_completion: summarizeSlice(s1, f1, d1),
      slice2_competing_claims_tie_resolution: summarizeSlice(s2, f2, d2),
      slice3_closed_bracket_k_to_k_repeated: summarizeSlice(s3, f3, d3),
      slice4_aramaic_complementary_track: summarizeSlice(s4, f4, d4),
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

  const OUT_JSON = path.join(ROOT, 'scripts/engine_v1_32_inventory_and_summary.json');
  fs.writeFileSync(OUT_JSON, JSON.stringify(summary, null, 2) + '\n', 'utf8');

  console.log('\n=== ENGINE v1.32 CONSOLIDATED 4-SLICE FROZEN DIFFS & ISOLATED DBs ===');
  console.log(`Slice 1 (H4480 Safe Prefix) : ${s1.length} rows / ${summary.slices.slice1_h4480_prefix_safe_completion.verses} verses | sub=${JSON.stringify(summary.slices.slice1_h4480_prefix_safe_completion.subSlices)}`);
  console.log(`Slice 2 (2-Party Tie-Break) : ${s2.length} rows / ${summary.slices.slice2_competing_claims_tie_resolution.verses} verses | sub=${JSON.stringify(summary.slices.slice2_competing_claims_tie_resolution.subSlices)}`);
  console.log(`Slice 3 (Closed k-to-k)     : ${s3.length} rows / ${summary.slices.slice3_closed_bracket_k_to_k_repeated.verses} verses | byLang=${JSON.stringify(summary.slices.slice3_closed_bracket_k_to_k_repeated.byLang)}`);
  console.log(`Slice 4 (Aramaic Compl.)    : ${s4.length} rows / ${summary.slices.slice4_aramaic_complementary_track.verses} verses | sub=${JSON.stringify(summary.slices.slice4_aramaic_complementary_track.subSlices)}`);
  console.log(`Union v1.32 (1..4, 0 ovl)   : ${unionDiffs.length} rows / ${summary.slices.union_all_four.verses} verses | byLang=${JSON.stringify(summary.slices.union_all_four.byLang)} | SHA=${summary.slices.union_all_four.diffSha256.slice(0, 12)}...`);
  console.log(`Protected FPs               : identical=${summary.slices.union_all_four.protectedIdentical.identical}`);
  console.log(`Elapsed                     : ${summary.elapsedMs}ms`);
}

if (require.main === module) {
  runIsolatedV132();
}

module.exports = {
  evaluateVerseV132Slice1H4480SafePrefix,
  evaluateVerseV132Slice2CompetingTieResolution,
  evaluateVerseV132Slice3ClosedBracketKtoK,
  evaluateVerseV132Slice4AramaicComplementary
};
