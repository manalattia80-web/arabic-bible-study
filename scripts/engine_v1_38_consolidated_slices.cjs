/**
 * scripts/engine_v1_38_consolidated_slices.cjs
 *
 * Engine v1.38 — Built on Frozen Engine v1.37 (`d1eea4e3...`, isolated DB `7ede2a3b...`),
 * targeting the top v1.37 blockers without modifying `v413` (`af56cae2...`), `mobile/**`, or `.github/**`:
 *
 * 4 Pairwise-Disjoint Slices (0 overlap, 0 clean rows touched, 0 AR_SYNTACTIC touched, 0 non-NULL morph overwrites):
 *   - Slice 1 (`slice1_2a_bipartite_chain_unblock_heb_grk`):
 *       Unified verse-level atomic chain/cycle unblock for `DEFERRED_2A_OCCUPIED_OUTSIDE` (Hebrew & Greek),
 *       coupling `2A` repeated-lemma disambiguated rows with alerted co-movers (`exact-triple`, `2C` bracket-unique,
 *       and `NULL-morph` unique-cons rows) in monotonic/closed components containing >= 1 `2A` member.
 *   - Slice 2 (`slice2_null_morph_occupied_round2_heb_grk`):
 *       Round 2 on `DEFERRED_NULL_MORPH_OCCUPIED_OUTSIDE` (Hebrew & Greek, strictly disjoint from Slice 1):
 *       Couples `NULL-morph` unique-cons rows with alerted co-movers (`2C` bracket-unique, `exact-triple`,
 *       or other `NULL-morph` peers) without ever overwriting any non-NULL `orig_morphology`.
 *   - Slice 3 (`slice3_lemma0_part_b_expanded_heb_grk`):
 *       Expanded deterministic Part (B) of `LEMMA_0_MATCHES` (strictly disjoint from Slices 1 & 2):
 *       - `3A`: Verified Greek inflected/adverbial Strong's -> canonical SBLGNT lemma Strong's
 *               (`G2036/G2046 -> G3004 λέγω`, `G3427 -> G1473 ἐγώ`, `G4412 -> G4413 πρῶτος`, `G3440 -> G3441 μόνος`)
 *               at current position or free slot, with exact surface + morph match and outside-verse clean witness.
 *       - `3B`: Verified Hebrew in-place exact-surface Strong's normalization pairs (16 verified lexical/orthographic
 *               pairs such as `H136->H113`, `H3845/H1137->H1121`, `H3878->H3881`, `H3169->H2396`, `H4714->H4713`,
 *               `H606->H376`, `H6698->H6865`, `H4118->H4120`, `H6485->H6486`, `H7122->H7125`, `H6955->H6956`,
 *               `H562->H565`, `H1401->H1368`, `H1904->H1905`, `H5716->H5718`) with strict in-place collision &
 *               anchor-crossing guard (Gate 168 preserved!).
 *   - Slice 4 (`slice4_aramaic_complementary_v138`):
 *       Dedicated Biblical Aramaic track (`lang === 'aramaic'`) applying Slices 1, 2, and 3B exclusively
 *       to Aramaic verses.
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
  verifyHebrewStrongsAgainstLemma,
  greekStrongsMatchesLemma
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
const { deriveSafeAuditorMorph } = require('./engine_v1_28_consolidated_slices.cjs');
const { buildContentStemWitnessIndexV129 } = require('./engine_v1_29_consolidated_slices.cjs');
const { buildLexiconArabicStemIndexV131, contentMorphStemsV131 } = require('./engine_v1_31_consolidated_slices.cjs');
const { checkDupPeerWithCleanAnchorSeparation } = require('./engine_v1_36_consolidated_slices.cjs');
const { applyV137DiffRecordsAtomically } = require('./engine_v1_37_consolidated_slices.cjs');
const { canonArabicWord } = require('./whole_verse_general_repair_engine.cjs');

const ROOT = path.resolve(__dirname, '..');
const BASE_DB = path.join(ROOT, 'scratch/isolated_v1_37_union.db');
const BASE_STATUS = path.join(ROOT, 'scratch/v1_37_union_status.tsv');
const EXPECTED_V137_SHA = '7ede2a3be827fa71b807e32a086fdc7c56396339ce0aff16990b7fdd0133b9ec';

const MORPH_COLS = [
  'morph_pos', 'morph_stem', 'morph_tense', 'morph_voice', 'morph_mood',
  'morph_person', 'morph_number', 'morph_gender', 'morph_case'
];
const MORPH_CAMEL = [
  'morphPos', 'morphStem', 'morphTense', 'morphVoice', 'morphMood',
  'morphPerson', 'morphNumber', 'morphGender', 'morphCase'
];

const HEB_BARE_PREP_STRONGS_EXTRA = {
  'H5704': new Set(['حتي', 'وحتي', 'فحتي']),
  'H4616': new Set(['لكي', 'ولكي', 'فلكي'])
};

// Verified deterministic Hebrew Strong's normalization pairs (exact lexical/orthographic equivalence)
const VERIFIED_HEB_STRONGS_NORM_V138 = new Map([
  ['H136->H113', { label: 'adonay_to_adon', lemma: 'אָדוֹן' }],
  ['H3845->H1121', { label: 'false_libni_to_ben', lemma: 'בֵּן' }],
  ['H1137->H1121', { label: 'false_bani_to_ben', lemma: 'בֵּן' }],
  ['H3878->H3881', { label: 'levi_to_levite', lemma: 'לֵוִיִּי' }],
  ['H3169->H2396', { label: 'hezekiah_orthography', lemma: 'חִזְקִיָּה' }],
  ['H4714->H4713', { label: 'egypt_to_egyptian', lemma: 'מִצְרִי' }],
  ['H606->H376', { label: 'enash_to_ish_men', lemma: 'אִישׁ' }],
  ['H6698->H6865', { label: 'tyre_orthography', lemma: 'צֹר' }],
  ['H4118->H4120', { label: 'maher_to_meherah', lemma: 'מְהֵרָה' }],
  ['H6485->H6486', { label: 'paqad_to_pequddah', lemma: 'פְּקֻדָּה' }],
  ['H7122->H7125', { label: 'qara_to_qirah_meet', lemma: 'קִרְאָה' }],
  ['H6955->H6956', { label: 'kohath_to_kohathite', lemma: 'קֳהָתִי' }],
  ['H562->H565', { label: 'omer_to_imrah', lemma: 'אִמְרָה' }],
  ['H1401->H1368', { label: 'gibbar_to_gibbor', lemma: 'גִּבּוֹר' }],
  ['H1904->H1905', { label: 'hagar_to_hagrite', lemma: 'הַגְרִי' }],
  ['H5716->H5718', { label: 'adi_to_adaiah', lemma: 'עֲדָיָה' }]
]);

// Verified deterministic Greek Strong's normalization pairs (inflected/adverbial -> canonical SBLGNT lemma Strong's)
const VERIFIED_GRK_STRONGS_NORM_V138 = new Map([
  ['G2036', { newStrongs: 'G3004', lemmaBase: 'λεγω', canonicalLemma: 'λέγω' }],
  ['G2046', { newStrongs: 'G3004', lemmaBase: 'λεγω', canonicalLemma: 'λέγω' }],
  ['G3427', { newStrongs: 'G1473', lemmaBase: 'εγω', canonicalLemma: 'ἐγώ' }],
  ['G4412', { newStrongs: 'G4413', lemmaBase: 'πρωτος', canonicalLemma: 'πρῶτος' }],
  ['G3440', { newStrongs: 'G3441', lemmaBase: 'μονος', canonicalLemma: 'μόνος' }]
]);

function sha256File(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}
function normNull(v) {
  return (v === null || v === undefined || v === '') ? null : String(v);
}
function normStrongs(s) {
  if (!s) return '';
  return String(s).trim().toUpperCase().replace(/^([HG])0+(\d+)/, '$1$2');
}
function foldGreekBase(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}
function extractOshbStrongsNums(tok) {
  if (!tok) return [];
  const m = String(tok.lemma || '').match(/\d+/g);
  return m ? m.map(n => `H${n}`) : [];
}
function resolveSqliteBin() {
  const localWin = path.join(ROOT, 'sqlite_dist', 'sqlite3.exe');
  if (fs.existsSync(localWin)) return localWin;
  return 'sqlite3';
}
function tokenConsEq(r, t, isGreek) {
  const s = isGreek ? (t.surfaceClean || t.surface || t.text) : (t.text || t.surface);
  if (!r.origSurface || !s) return false;
  return isGreek ? normGreekWord(r.origSurface) === normGreekWord(s) : stripHebrewDiacritics(r.origSurface) === stripHebrewDiacritics(s);
}
function tokStrongsMatch(t, strongsNorm, isGreek) {
  if (!strongsNorm) return false;
  if (!isGreek) {
    if (t.lemma && verifyHebrewStrongsAgainstLemma(strongsNorm, t.lemma)) return true;
    return false;
  }
  return Boolean(t.lemma && greekStrongsMatchesLemma(strongsNorm, t.lemma));
}
function getRowClaimedPositions(r) {
  if (!r.st.overall) {
    const s = new Set();
    if (r.origPos && r.origPos > 0) s.add(r.origPos);
    for (const w of r.wms || []) {
      if (w.role !== 'primary' && w.origPos && w.origPos > 0) s.add(w.origPos);
    }
    return [...s].sort((a, b) => a - b);
  }
  return parseLocatorPositions(r.locator, r.origPos, r.wms);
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
function crossesAnyAnchor(arPos, targetPos, cleanAnchors) {
  for (const a of cleanAnchors) {
    if (a.arPos < arPos && targetPos <= a.maxPos) return true;
    if (a.arPos > arPos && targetPos >= a.minPos) return true;
  }
  return false;
}

function checkV138Guards({ r, tok, lang, isGreek, witnessIdx, stemIdx, lexIdx, overrideStrongsId }) {
  const strongsCheck = overrideStrongsId || r.strongsId;
  const effMorph = r.origMorph || (tok && tok.morph) || '';
  const arC = canonArabicWord(r.arWord || '');
  const isContent = isContentWordMorph(isGreek, effMorph);

  if (!isGreek && /^[HA](?:C\/)?R$/.test(effMorph)) {
    const isStandardBarePrep = /^(?:[وف])?(?:الى|الي|على|علي|في|من|عن|مع|عند|نحو|بين|تحت|فوق|امام|قدام|وراء|بعد|قبل|حتى|ل|ب|ك)$/.test(arC);
    const extra = HEB_BARE_PREP_STRONGS_EXTRA[strongsCheck];
    if (!isStandardBarePrep && !(extra && extra.has(arC))) {
      return { ok: false, reason: 'DEFERRED_HEBREW_BARE_PREP_NON_BARE_PREP_ARABIC' };
    }
  }
  if (!isGreek && /\/Sp\d/.test(effMorph) && /^(?:[وفبكل]|لل)?ال/.test(arC)) {
    return { ok: false, reason: 'DEFERRED_DEFINITE_ARABIC_ON_SUFFIXED_HEBREW_TOKEN' };
  }
  if (/^(?:[وفبل])?كل$/.test(arC) && !/^(?:H3605|H3606|G3956|G1538)$/.test(strongsCheck || '')) {
    return { ok: false, reason: 'DEFERRED_QUANTIFIER_KULL_WRONG_STRONGS' };
  }
  if (/^(?:[وفل])?قد$/.test(arC) && (isGreek ? /^V-(?:\s|$)/.test(effMorph) : /^[HA](?:C\/)?(?:R\/)?V/.test(effMorph))) {
    return { ok: false, reason: 'DEFERRED_ARABIC_ASPECT_PARTICLE_QAD_ON_VERB' };
  }
  if (/^(?:[وف])?اما$/.test(arC) && (isGreek ? /^(?:P-|RP|RD|RI)(?:\s|$)/.test(effMorph) : /^[HA](?:C\/)?(?:R|P)/.test(effMorph))) {
    return { ok: false, reason: 'DEFERRED_ARABIC_TOPIC_PARTICLE_ON_PREP_OR_PRON' };
  }

  const virt = {
    ...r,
    strongsId: strongsCheck,
    morphPos: (isGreek && r.morphPos === 'proper_noun' && /^N-\s/.test(effMorph)) ? 'noun' : r.morphPos,
    origMorph: effMorph,
    origSurface: isGreek ? (tok.surfaceClean || tok.surface) : (tok.text || tok.surface)
  };
  const g = checkV120ContextualGuards(virt, tok, lang, r.vk, witnessIdx);
  if (g.ok) return { ok: true, witnessCount: g.witnessCount || 1, viaStem: null };

  if (g.reason === 'DEFERRED_ZERO_OUTSIDE_VERSE_CLEAN_WITNESS' && isContent) {
    const isV = (virt.morphPos === 'verb') || (isGreek ? /^V-/.test(effMorph) : /(?:^|\/)[HA]?V/.test(effMorph));
    const stems = contentMorphStemsV131(r.arWord, isV);
    if (stemIdx && stemIdx.stemPairCount) {
      for (const st of stems) {
        const k = `${strongsCheck}|${st}`;
        const tot = stemIdx.stemPairCount.get(k) || 0;
        const inV = stemIdx.stemPairVerseCount.get(`${k}|${r.vk}`) || 0;
        if (tot - inV >= 1) return { ok: true, witnessCount: tot - inV, viaStem: st };
      }
    }
    if (lexIdx && lexIdx.lexStemsBase) {
      const lexBase = lexIdx.lexStemsBase.get(strongsCheck);
      if (lexBase) {
        for (const st of stems) {
          if (lexBase.has(st)) return { ok: true, witnessCount: 1, viaStem: `lex:${st}` };
        }
      }
    }
  }
  return { ok: false, reason: g.reason || 'DEFERRED_CONTEXTUAL_GUARD' };
}

function buildDiffRecordV138({
  slice, subSlice, verseSetId, verseSetSize,
  r, tok, targetPos, targetLocator, lang, isGreek,
  witnessCount, viaStem, fillNullMorph, newStrongsId, updateOrigWord
}) {
  const primaryWms = (r.wms || []).find(w => w.role === 'primary');
  if (!primaryWms) return null;
  if (fillNullMorph && r.origMorph) return null; // NEVER overwrite non-NULL orig_morphology!

  const before = {};
  const after = {};
  const locks = {
    strongs_id: normNull(r.strongsId),
    orig_word_position: r.origPos,
    verified_locator: normNull(r.locator),
    orig_surface: normNull(r.origSurface),
    orig_morphology: normNull(r.origMorph),
    orig_word: normNull(r.origWord)
  };

  if (targetPos !== r.origPos) {
    before.orig_word_position = r.origPos;
    after.orig_word_position = targetPos;
  }
  if (normNull(targetLocator) !== normNull(r.locator)) {
    before.verified_locator = normNull(r.locator);
    after.verified_locator = normNull(targetLocator);
  }
  const tokSurf = isGreek ? (tok.surfaceClean || tok.surface || tok.text) : (tok.text || tok.surface);
  if (tokSurf && normNull(tokSurf) !== normNull(r.origSurface)) {
    before.orig_surface = normNull(r.origSurface);
    after.orig_surface = normNull(tokSurf);
  }
  if (newStrongsId && normNull(newStrongsId) !== normNull(r.strongsId)) {
    before.strongs_id = normNull(r.strongsId);
    after.strongs_id = normNull(newStrongsId);
  }
  if (updateOrigWord && normNull(updateOrigWord) !== normNull(r.origWord)) {
    before.orig_word = normNull(r.origWord);
    after.orig_word = normNull(updateOrigWord);
  }
  if (fillNullMorph) {
    if (!tok.morph) return null;
    const derived = deriveSafeAuditorMorph(lang, tok.morph, r);
    if (!derived) return null;
    before.orig_morphology = null;
    after.orig_morphology = tok.morph;
    for (let i = 0; i < MORPH_COLS.length; i++) {
      const col = MORPH_COLS[i];
      const camel = MORPH_CAMEL[i];
      const oldV = normNull(r[camel]);
      const newV = normNull(derived[camel]);
      if (oldV !== newV) {
        before[col] = oldV;
        after[col] = newV;
      }
    }
  }
  if (Object.keys(after).length === 0) return null;

  return {
    engine: 'v1.38',
    slice,
    subSlice,
    verseSetId,
    verseSetSize,
    id: r.id,
    vk: r.vk,
    lang,
    arPos: r.arPos,
    arWord: r.arWord,
    wmsPrimaryId: primaryWms.id,
    wmsPrimaryOldPos: primaryWms.origPos,
    wmsPrimaryNewPos: targetPos,
    wmsPrimaryNewStrongs: newStrongsId || null,
    wmsPrimaryNewMorph: fillNullMorph ? tok.morph : null,
    wmsPrimaryNewComp: (tokSurf && normNull(tokSurf) !== normNull(primaryWms.origComponent)) ? tokSurf : null,
    witnessCount,
    viaStem: Boolean(viaStem),
    locks,
    before,
    after
  };
}

/**
 * UNIFIED VERSE-LEVEL ATOMIC CHAIN/CYCLE UNBLOCK SOLVER FOR SLICE 1 & SLICE 2:
 *   mode === '2a_bipartite_chain' -> emits components containing >= 1 `2A` repeated-lemma member (len >= 2)
 *   mode === 'null_morph_round2'  -> emits components containing >= 1 `NULL-morph` member (coupled with 2C/exact/null peers)
 * Strictly forbids touching ANY `clean` row, ANY `ar_syntactic` row, or overwriting ANY non-NULL `orig_morphology`.
 */
function solveVerseUnifiedChainV138({
  mode, sliceName, book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected,
  witnessIdx, stemIdx, lexIdx, excludeRowIds, reservedTargetPositions
}) {
  if (isProtected) return { moves: [], rejected: [] };
  const isGreek = lang === 'greek';
  const oshbOsis = !isGreek ? OT_BOOK_MAP[book] : null;
  const vk = `${book}:${ch}:${vs}`;
  const mkLoc = (pos) => isGreek
    ? `SBLGNT:B${String(book).padStart(2, '0')}.C${ch}.V${vs}.w${pos}`
    : `OSHB:B${String(book).padStart(2, '0')}.C${bhsCh}.V${bhsVs}.w${pos}`;

  const cleanAnchors = [];
  const cleanOccupied = new Set();
  const syntacticOccupied = new Set();
  const secondaryOccupied = new Set();
  const alertedByPos = new Map();

  for (const r of rows) {
    const posList = getRowClaimedPositions(r);
    if (r.st.overall) {
      if (posList.length) {
        cleanAnchors.push({ id: r.id, arPos: r.arPos, minPos: Math.min(...posList), maxPos: Math.max(...posList) });
        for (const p of posList) cleanOccupied.add(p);
      }
    } else {
      if (r.relType === 'ar_syntactic' && r.origPos > 0) syntacticOccupied.add(r.origPos);
      if (r.origPos > 0) {
        if (!alertedByPos.has(r.origPos)) alertedByPos.set(r.origPos, []);
        alertedByPos.get(r.origPos).push(r);
      }
      for (const w of r.wms || []) {
        if (w.role !== 'primary' && w.origPos > 0) secondaryOccupied.add(w.origPos);
      }
    }
  }
  const invSpans = computeInversionSpans(cleanAnchors);

  // Build unified candidate pool:
  //   - `2A_rep_disambig`: lemmaMatches >= 2, exactTriple === 1
  //   - `2C_bracket_unique`: exactTriple >= 2, unique unclaimed exactTriple inside clean-anchor bracket (loSrc, hiSrc)
  //   - `null_morph_unique`: origMorph IS NULL, strongs+cons === 1, wms.length === 1, safe derivation
  //   - `exact_triple_unique`: lemmaMatches === 1, exactTriple === 1
  const candMap = new Map();
  const targetClaimants = new Map();
  const rejected = [];

  for (const r of rows) {
    if (r.st.overall) continue;
    if (excludeRowIds && excludeRowIds.has(r.id)) continue;
    if (r.relType === 'ar_syntactic') continue;
    if (!r.strongsId || !r.origSurface) continue;
    if (r.morphSource === 'manual_review' || r.morphSource === 'scrivener_tr' || r.morphSource === 'strongs_lexicon') continue;

    const sNorm = normStrongs(r.strongsId);
    const isNullMorph = !r.origMorph;
    const lemmaToks = [];
    const consToks = [];
    const exactToks = [];

    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      const pos = i + 1;
      if (!tokStrongsMatch(t, sNorm, isGreek)) continue;
      lemmaToks.push({ pos, tok: t });
      if (tokenConsEq(r, t, isGreek)) {
        consToks.push({ pos, tok: t });
        if (!isNullMorph && r.origMorph === t.morph) exactToks.push({ pos, tok: t });
      }
    }

    let roleKind = null;
    let chosen = null;

    if (isNullMorph) {
      if ((r.wms || []).length !== 1) continue;
      if (consToks.length === 1) {
        roleKind = 'null_morph_unique';
        chosen = consToks[0];
      }
    } else if (exactToks.length === 1) {
      roleKind = lemmaToks.length >= 2 ? '2A_rep_disambig' : 'exact_triple_unique';
      chosen = exactToks[0];
    } else if (exactToks.length >= 2) {
      // Check clean-anchor bracket (loSrc, hiSrc) for unique unclaimed token
      let loSrc = 0, hiSrc = tokens.length + 1;
      for (const a of cleanAnchors) {
        if (a.arPos < r.arPos && a.maxPos > loSrc) loSrc = a.maxPos;
        if (a.arPos > r.arPos && a.minPos < hiSrc) hiSrc = a.minPos;
      }
      const inBrk = exactToks.filter(x => x.pos > loSrc && x.pos < hiSrc && !cleanOccupied.has(x.pos) && !syntacticOccupied.has(x.pos));
      if (inBrk.length === 1) {
        roleKind = '2C_bracket_unique';
        chosen = inBrk[0];
      }
    }

    if (!roleKind || !chosen) continue;
    const { pos: targetPos, tok } = chosen;
    const isPrimaryRole = (mode === '2a_bipartite_chain' && roleKind === '2A_rep_disambig') ||
                          (mode === 'null_morph_round2' && roleKind === 'null_morph_unique');

    if (reservedTargetPositions && reservedTargetPositions.has(targetPos)) {
      if (isPrimaryRole) rejected.push({ arPos: r.arPos, reason: 'DEFERRED_TARGET_RESERVED' });
      continue;
    }
    if (cleanOccupied.has(targetPos)) {
      if (isPrimaryRole) rejected.push({ arPos: r.arPos, reason: 'DEFERRED_TARGET_OCCUPIED_BY_CLEAN' });
      continue;
    }
    if (syntacticOccupied.has(targetPos)) {
      if (isPrimaryRole) rejected.push({ arPos: r.arPos, reason: 'DEFERRED_TARGET_OCCUPIED_BY_SYNTACTIC' });
      continue;
    }
    if (secondaryOccupied.has(targetPos) && targetPos !== r.origPos) {
      if (isPrimaryRole) rejected.push({ arPos: r.arPos, reason: 'DEFERRED_TARGET_OCCUPIED_BY_SECONDARY' });
      continue;
    }
    if (crossesAnyAnchor(r.arPos, targetPos, cleanAnchors)) {
      if (isPrimaryRole) rejected.push({ arPos: r.arPos, reason: 'DEFERRED_CROSSES_CLEAN_ANCHOR' });
      continue;
    }
    if (inAnyInvSpan(r.arPos, targetPos, invSpans)) {
      if (isPrimaryRole) rejected.push({ arPos: r.arPos, reason: 'DEFERRED_IN_CLEAN_INVERSION_SPAN' });
      continue;
    }
    if (targetPos !== r.origPos && r.locator) {
      const oldErr = validateOldLocatorIdentity(r, { book: r.book, ch: r.ch, vs: r.vs, bhsCh, bhsVs, isGreek });
      if (oldErr) { if (isPrimaryRole) rejected.push({ arPos: r.arPos, reason: `DEFERRED_OLD_LOCATOR_INVALID` }); continue; }
    }
    const dupChk = checkDupPeerWithCleanAnchorSeparation(r, rows, cleanAnchors);
    if (!dupChk.ok) { if (isPrimaryRole) rejected.push({ arPos: r.arPos, reason: dupChk.reason }); continue; }

    const cg = checkV138Guards({ r, tok, lang, isGreek, witnessIdx, stemIdx, lexIdx });
    if (!cg.ok) { if (isPrimaryRole) rejected.push({ arPos: r.arPos, reason: cg.reason }); continue; }

    if (isNullMorph && !deriveSafeAuditorMorph(lang, tok.morph, r)) {
      if (isPrimaryRole) rejected.push({ arPos: r.arPos, reason: 'DEFERRED_NULL_MORPH_UNSAFE_DERIVATION' });
      continue;
    }

    candMap.set(r.id, { r, tok, targetPos, roleKind, isNullMorph, witnessCount: cg.witnessCount, viaStem: cg.viaStem });
    if (!targetClaimants.has(targetPos)) targetClaimants.set(targetPos, []);
    targetClaimants.get(targetPos).push(r.id);
  }

  // Strict 1-to-1 claimant uniqueness
  for (const [, ids] of targetClaimants.entries()) {
    if (ids.length > 1) {
      for (const id of ids) {
        const c = candMap.get(id);
        if (c) rejected.push({ arPos: c.r.arPos, reason: 'DEFERRED_UNIFIED_MULTI_CLAIMANT' });
        candMap.delete(id);
      }
    }
  }

  // Iterative pruning: every alerted occupant at targetPos must be in candMap, and all candidates must be monotonic
  let changed = true;
  while (changed) {
    changed = false;
    const toDrop = [];
    const list = [...candMap.values()].sort((a, b) => a.r.arPos - b.r.arPos);
    for (const c of list) {
      const occs = alertedByPos.get(c.targetPos) || [];
      if (occs.some(o => o.id !== c.r.id && !candMap.has(o.id))) {
        toDrop.push([c.r.id, mode === '2a_bipartite_chain' ? 'DEFERRED_2A_OCCUPIED_OUTSIDE' : 'DEFERRED_NULL_MORPH_OCCUPIED_OUTSIDE']);
      }
    }
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        if (list[i].targetPos >= list[j].targetPos) {
          toDrop.push([list[i].r.id, 'DEFERRED_UNIFIED_CAND_CROSSING']);
          toDrop.push([list[j].r.id, 'DEFERRED_UNIFIED_CAND_CROSSING']);
        }
      }
    }
    if (toDrop.length) {
      for (const [id, reason] of toDrop) {
        const c = candMap.get(id);
        if (c) { rejected.push({ arPos: c.r.arPos, reason }); candMap.delete(id); }
      }
      changed = true;
    }
  }

  // Connected components via occupant dependency
  const list = [...candMap.values()].sort((a, b) => a.r.arPos - b.r.arPos);
  const posToCand = new Map();
  for (const c of list) if (c.r.origPos > 0) posToCand.set(c.r.origPos, c.r.id);
  const adj = new Map();
  for (const c of list) adj.set(c.r.id, new Set());
  for (const c of list) {
    const owner = posToCand.get(c.targetPos);
    if (owner && owner !== c.r.id) { adj.get(c.r.id).add(owner); adj.get(owner).add(c.r.id); }
  }

  const visited = new Set();
  const moves = [];
  let setIdx = 0;
  for (const c of list) {
    if (visited.has(c.r.id)) continue;
    const comp = [], stack = [c.r.id];
    visited.add(c.r.id);
    while (stack.length) {
      const cur = stack.pop();
      comp.push(candMap.get(cur));
      for (const nb of adj.get(cur)) if (!visited.has(nb)) { visited.add(nb); stack.push(nb); }
    }
    if (comp.length < 2) continue;
    if (mode === '2a_bipartite_chain' && !comp.some(x => x.roleKind === '2A_rep_disambig')) continue;
    if (mode === 'null_morph_round2' && !comp.some(x => x.roleKind === 'null_morph_unique')) continue;

    comp.sort((a, b) => a.r.arPos - b.r.arPos);
    setIdx++;
    const hasNull = comp.some(x => x.isNullMorph);
    const has2C = comp.some(x => x.roleKind === '2C_bracket_unique');
    const subSlice = mode === '2a_bipartite_chain'
      ? (hasNull ? '1A_2a_coupled_with_null_morph' : (has2C ? '1B_2a_coupled_with_2c_bracket' : '1C_2a_coupled_exact_chain'))
      : '2A_null_morph_coupled_with_2c_or_peer';

    const built = [];
    let allOk = true;
    for (const m of comp) {
      const targetLoc = mkLoc(m.targetPos);
      const lr = validateCanonicalLocator({
        locator: targetLoc, isSyntactic: false, lang, book: m.r.book, ch: m.r.ch, vs: m.r.vs,
        oshbOsis, arPos: m.r.arPos, origPos: m.targetPos, morphSource: m.r.morphSource, tokenCount: tokens.length
      });
      if (!lr.ok) { allOk = false; break; }
      const rec = buildDiffRecordV138({
        slice: sliceName, subSlice, verseSetId: `${vk}#${sliceName}#S${setIdx}`, verseSetSize: comp.length,
        r: m.r, tok: m.tok, targetPos: m.targetPos, targetLocator: targetLoc,
        lang, isGreek, witnessCount: m.witnessCount, viaStem: m.viaStem,
        fillNullMorph: m.isNullMorph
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
 * SLICE 3: Expanded Deterministic Part (B) of LEMMA_0_MATCHES (3A Greek + 3B Hebrew)
 */
function solveVerseSlice3ExpandedPartBV138({
  sliceName, book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected,
  witnessIdx, stemIdx, lexIdx, excludeRowIds, reservedTargetPositions
}) {
  if (isProtected) return { moves: [], rejected: [] };
  const isGreek = lang === 'greek';
  const oshbOsis = !isGreek ? OT_BOOK_MAP[book] : null;
  const vk = `${book}:${ch}:${vs}`;
  const mkLoc = (pos) => isGreek
    ? `SBLGNT:B${String(book).padStart(2, '0')}.C${ch}.V${vs}.w${pos}`
    : `OSHB:B${String(book).padStart(2, '0')}.C${bhsCh}.V${bhsVs}.w${pos}`;

  const cleanAnchors = [];
  const cleanOccupied = new Set();
  const alertedOccupied = new Set();
  const secondaryOccupied = new Set();
  for (const r of rows) {
    const posList = getRowClaimedPositions(r);
    if (r.st.overall) {
      if (posList.length) {
        cleanAnchors.push({ id: r.id, arPos: r.arPos, minPos: Math.min(...posList), maxPos: Math.max(...posList) });
        for (const p of posList) cleanOccupied.add(p);
      }
    } else {
      if (r.origPos > 0) alertedOccupied.add(r.origPos);
      for (const w of r.wms || []) {
        if (w.role !== 'primary' && w.origPos > 0) secondaryOccupied.add(w.origPos);
      }
    }
  }
  const invSpans = computeInversionSpans(cleanAnchors);

  const moves = [];
  const rejected = [];
  const localTargets = new Set(reservedTargetPositions ? [...reservedTargetPositions] : []);
  let setIdx = 0;

  for (const r of rows) {
    if (r.st.overall) continue;
    if (excludeRowIds && excludeRowIds.has(r.id)) continue;
    if (r.relType === 'ar_syntactic') continue;
    if (r.morphSource === 'manual_review' || r.morphSource === 'scrivener_tr' || r.morphSource === 'strongs_lexicon') continue;
    if ((r.wms || []).length !== 1) continue;
    if (!r.strongsId || !r.origSurface) continue;

    const sNorm = normStrongs(r.strongsId);
    if (tokens.some(t => tokStrongsMatch(t, sNorm, isGreek))) continue;

    if (isGreek) {
      const gInfo = VERIFIED_GRK_STRONGS_NORM_V138.get(sNorm);
      if (!gInfo) continue;
      if (!r.origMorph) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_3A_GREEK_NULL_MORPH' }); continue; }

      const sm = [];
      for (let i = 0; i < tokens.length; i++) {
        const t = tokens[i];
        if (tokenConsEq(r, t, true) && r.origMorph === t.morph && foldGreekBase(t.lemma || '') === gInfo.lemmaBase) {
          sm.push({ pos: i + 1, tok: t });
        }
      }
      if (sm.length !== 1) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_3A_NOT_UNIQUE_SURF_MORPH' }); continue; }
      const { pos: targetPos, tok } = sm[0];
      if (targetPos !== r.origPos) {
        if (localTargets.has(targetPos) || cleanOccupied.has(targetPos) || alertedOccupied.has(targetPos) || secondaryOccupied.has(targetPos)) {
          rejected.push({ arPos: r.arPos, reason: 'DEFERRED_3A_TARGET_OCCUPIED' }); continue;
        }
        if (crossesAnyAnchor(r.arPos, targetPos, cleanAnchors) || inAnyInvSpan(r.arPos, targetPos, invSpans)) {
          rejected.push({ arPos: r.arPos, reason: 'DEFERRED_3A_CROSSES_OR_INVERSION' }); continue;
        }
      } else {
        const otherAtPos = rows.some(o => o.id !== r.id && o.origPos === r.origPos);
        if (otherAtPos || cleanOccupied.has(r.origPos) || crossesAnyAnchor(r.arPos, r.origPos, cleanAnchors)) {
          rejected.push({ arPos: r.arPos, reason: 'DEFERRED_3A_IN_PLACE_COLLISION_OR_CROSSING' }); continue;
        }
      }

      const cg = checkV138Guards({ r, tok, lang, isGreek: true, witnessIdx, stemIdx, lexIdx, overrideStrongsId: gInfo.newStrongs });
      if (!cg.ok) { rejected.push({ arPos: r.arPos, reason: cg.reason }); continue; }

      const targetLoc = mkLoc(targetPos);
      const lr = validateCanonicalLocator({
        locator: targetLoc, isSyntactic: false, lang, book: r.book, ch: r.ch, vs: r.vs,
        oshbOsis, arPos: r.arPos, origPos: targetPos, morphSource: r.morphSource, tokenCount: tokens.length
      });
      if (!lr.ok) continue;

      setIdx++;
      const rec = buildDiffRecordV138({
        slice: sliceName, subSlice: '3A_greek_canonical_strongs_norm',
        verseSetId: `${vk}#${sliceName}#S${setIdx}`, verseSetSize: 1,
        r, tok, targetPos, targetLocator: targetLoc, lang, isGreek: true,
        witnessCount: cg.witnessCount, viaStem: cg.viaStem,
        fillNullMorph: false, newStrongsId: gInfo.newStrongs, updateOrigWord: gInfo.canonicalLemma
      });
      if (rec) { moves.push(rec); localTargets.add(targetPos); }
    } else {
      const curTok = (r.origPos >= 1 && r.origPos <= tokens.length) ? tokens[r.origPos - 1] : null;
      if (!curTok || !tokenConsEq(r, curTok, false)) continue;

      // Preserve Gate 168 collision & anchor-crossing guard!
      const otherAtSamePos = rows.some(o => o.id !== r.id && o.origPos === r.origPos);
      if (otherAtSamePos || cleanOccupied.has(r.origPos) || crossesAnyAnchor(r.arPos, r.origPos, cleanAnchors)) {
        rejected.push({ arPos: r.arPos, reason: 'DEFERRED_3B_IN_PLACE_COLLISION_OR_CROSSING' });
        continue;
      }
      const tokNums = extractOshbStrongsNums(curTok);
      if (tokNums.length !== 1) continue;
      const newS = tokNums[0];
      const pairInfo = VERIFIED_HEB_STRONGS_NORM_V138.get(`${sNorm}->${newS}`);
      if (!pairInfo) {
        rejected.push({ arPos: r.arPos, reason: 'DEFERRED_3B_STRONGS_PAIR_NOT_VERIFIED' });
        continue;
      }
      if (r.origMorph && r.origMorph !== curTok.morph) {
        rejected.push({ arPos: r.arPos, reason: 'DEFERRED_3B_NON_NULL_MORPH_MISMATCH' });
        continue;
      }
      const cg = checkV138Guards({ r, tok: curTok, lang, isGreek: false, witnessIdx, stemIdx, lexIdx, overrideStrongsId: newS });
      if (!cg.ok) { rejected.push({ arPos: r.arPos, reason: cg.reason }); continue; }

      const targetLoc = mkLoc(r.origPos);
      const lr = validateCanonicalLocator({
        locator: targetLoc, isSyntactic: false, lang, book: r.book, ch: r.ch, vs: r.vs,
        oshbOsis, arPos: r.arPos, origPos: r.origPos, morphSource: r.morphSource, tokenCount: tokens.length
      });
      if (!lr.ok) continue;

      setIdx++;
      const rec = buildDiffRecordV138({
        slice: sliceName, subSlice: '3B_hebrew_expanded_strongs_norm_at_pos',
        verseSetId: `${vk}#${sliceName}#S${setIdx}`, verseSetSize: 1,
        r, tok: curTok, targetPos: r.origPos, targetLocator: targetLoc, lang, isGreek: false,
        witnessCount: cg.witnessCount, viaStem: cg.viaStem,
        fillNullMorph: !r.origMorph, newStrongsId: newS, updateOrigWord: pairInfo.lemma
      });
      if (rec) { moves.push(rec); localTargets.add(r.origPos); }
    }
  }

  return { moves, rejected };
}

function runIsolatedV138() {
  const t0 = Date.now();
  const sqlitePath = resolveSqliteBin();

  const actualBaseSha = sha256File(BASE_DB);
  if (actualBaseSha !== EXPECTED_V137_SHA) {
    throw new Error(`v1.37 baseline DB SHA mismatch: expected ${EXPECTED_V137_SHA}, got ${actualBaseSha}`);
  }
  console.log(`Verified frozen v1.37 isolated DB SHA-256: ${actualBaseSha}`);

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
  const tmpSql = path.join(ROOT, 'scratch/_tmp_v138_dump.sql');
  const tmpWm = path.join(ROOT, 'scratch/_tmp_v138_wm.tsv');
  const tmpWms = path.join(ROOT, 'scratch/_tmp_v138_wms.tsv');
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
    const p = l.split('\t');
    const id = p[0], book = +p[1], ch = +p[2], vs = +p[3], vk = `${book}:${ch}:${vs}`;
    const r = {
      id, book, ch, vs, vk, arPos: +p[4], arWord: p[5], origPos: p[6] ? +p[6] : 0,
      strongsId: p[7] || null, origWord: p[8] || null, origSurface: p[9] || null, origMorph: p[10] || null,
      morphPos: p[11] || null, morphStem: p[12] || null, morphTense: p[13] || null, morphVoice: p[14] || null,
      morphMood: p[15] || null, morphPerson: p[16] || null, morphNumber: p[17] || null, morphGender: p[18] || null,
      morphCase: p[19] || null, locator: p[20] || null, morphSource: p[21] || null, verifiedSource: p[22] || null,
      relType: p[23] || null,
      wms: wmsByMap.get(id) || [],
      st: statusMap.get(id) || { overall: false, lexical: false, lemmaSurface: false, morphology: false, sourceLocator: false }
    };
    if (!byVerse.has(vk)) byVerse.set(vk, []);
    byVerse.get(vk).push(r);
    allRows.push(r);
  }
  for (const p of [tmpSql, tmpWm, tmpWms]) if (fs.existsSync(p)) fs.unlinkSync(p);

  const stemIdx = buildContentStemWitnessIndexV129(allRows);
  const lexIdx = buildLexiconArabicStemIndexV131(BASE_DB, sqlitePath);

  const s1 = [], s2 = [], s3 = [], s4 = [];
  const deferredReasons = { slice1: {}, slice2: {}, slice3: {}, slice4: {} };
  const incRej = (b, r) => { b[r] = (b[r] || 0) + 1; };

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
    const addMoves = (arr, ms) => {
      for (const m of ms) { arr.push(m); usedIds.add(m.id); usedTargets.add(m.wmsPrimaryNewPos); }
    };

    if (lang === 'aramaic') {
      const r4a = solveVerseUnifiedChainV138({
        mode: '2a_bipartite_chain', sliceName: 'slice4_aramaic_complementary_v138',
        book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexIdx,
        excludeRowIds: usedIds, reservedTargetPositions: usedTargets
      });
      addMoves(s4, r4a.moves);
      for (const x of r4a.rejected) incRej(deferredReasons.slice4, x.reason);

      const r4b = solveVerseUnifiedChainV138({
        mode: 'null_morph_round2', sliceName: 'slice4_aramaic_complementary_v138',
        book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexIdx,
        excludeRowIds: usedIds, reservedTargetPositions: usedTargets
      });
      addMoves(s4, r4b.moves);
      for (const x of r4b.rejected) incRej(deferredReasons.slice4, x.reason);

      const r4c = solveVerseSlice3ExpandedPartBV138({
        sliceName: 'slice4_aramaic_complementary_v138',
        book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexIdx,
        excludeRowIds: usedIds, reservedTargetPositions: usedTargets
      });
      addMoves(s4, r4c.moves);
      for (const x of r4c.rejected) incRej(deferredReasons.slice4, x.reason);
    } else {
      const r1 = solveVerseUnifiedChainV138({
        mode: '2a_bipartite_chain', sliceName: 'slice1_2a_bipartite_chain_unblock_heb_grk',
        book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexIdx,
        excludeRowIds: usedIds, reservedTargetPositions: usedTargets
      });
      addMoves(s1, r1.moves);
      for (const x of r1.rejected) incRej(deferredReasons.slice1, x.reason);

      const r2 = solveVerseUnifiedChainV138({
        mode: 'null_morph_round2', sliceName: 'slice2_null_morph_occupied_round2_heb_grk',
        book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexIdx,
        excludeRowIds: usedIds, reservedTargetPositions: usedTargets
      });
      addMoves(s2, r2.moves);
      for (const x of r2.rejected) incRej(deferredReasons.slice2, x.reason);

      const r3 = solveVerseSlice3ExpandedPartBV138({
        sliceName: 'slice3_lemma0_part_b_expanded_heb_grk',
        book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexIdx,
        excludeRowIds: usedIds, reservedTargetPositions: usedTargets
      });
      addMoves(s3, r3.moves);
      for (const x of r3.rejected) incRej(deferredReasons.slice3, x.reason);
    }
  }

  const idSets = [s1, s2, s3, s4].map(a => new Set(a.map(x => x.id)));
  let overlap = 0;
  for (let i = 0; i < idSets.length; i++) {
    for (let j = i + 1; j < idSets.length; j++) {
      for (const id of idSets[i]) if (idSets[j].has(id)) overlap++;
    }
  }
  if (overlap > 0) throw new Error(`Pairwise slice overlap detected: ${overlap}`);

  const unionDiffs = [...s1, ...s2, ...s3, ...s4];
  const writeDiff = (relPath, arr) => {
    const full = path.join(ROOT, relPath);
    fs.writeFileSync(full, arr.map(x => JSON.stringify(x)).join('\n') + (arr.length ? '\n' : ''), 'utf8');
    return { path: relPath, sha256: sha256File(full) };
  };

  const f1 = writeDiff('scripts/engine_v1_38_slice1_2a_chains_diff.jsonl', s1);
  const f2 = writeDiff('scripts/engine_v1_38_slice2_null_r2_diff.jsonl', s2);
  const f3 = writeDiff('scripts/engine_v1_38_slice3_lemma0_b_exp_diff.jsonl', s3);
  const f4 = writeDiff('scripts/engine_v1_38_slice4_aramaic_diff.jsonl', s4);
  const fU = writeDiff('scripts/engine_v1_38_union_frozen_diff.jsonl', unionDiffs);

  const buildIsoDb = (relOut, arr) => {
    const outPath = path.join(ROOT, relOut);
    fs.copyFileSync(BASE_DB, outPath);
    if (arr.length > 0) applyV137DiffRecordsAtomically(outPath, arr, sqlitePath);
    const afterFp = computeProtectedRegistryFingerprint(outPath, protectedSet, sqlitePath);
    const eq = verifyProtectedFingerprintsEqual(baseProtectedFp, afterFp);
    if (!eq.identical) throw new Error(`Protected fingerprint drifted on ${relOut}: ${JSON.stringify(eq)}`);
    return { path: relOut, isolatedDbSha256: sha256File(outPath), protectedIdentical: eq };
  };

  const d1 = buildIsoDb('scratch/isolated_v1_38_slice1.db', s1);
  const d2 = buildIsoDb('scratch/isolated_v1_38_slice2.db', s2);
  const d3 = buildIsoDb('scratch/isolated_v1_38_slice3.db', s3);
  const d4 = buildIsoDb('scratch/isolated_v1_38_slice4.db', s4);
  const dU = buildIsoDb('scratch/isolated_v1_38_union.db', unionDiffs);

  const summarize = (arr, fObj, dObj) => {
    const byLang = {}, subSlices = {};
    for (const x of arr) {
      byLang[x.lang] = (byLang[x.lang] || 0) + 1;
      subSlices[x.subSlice] = (subSlices[x.subSlice] || 0) + 1;
    }
    return {
      rows: arr.length,
      verses: new Set(arr.map(x => x.vk)).size,
      subSlices, byLang,
      diffPath: fObj.path, diffSha256: fObj.sha256,
      isolatedDbSha256: dObj.isolatedDbSha256,
      protectedIdentical: dObj.protectedIdentical
    };
  };

  const sortTop = (obj, lim = 25) => Object.fromEntries(Object.entries(obj).sort((a, b) => b[1] - a[1]).slice(0, lim));

  const summary = {
    engine: 'Engine v1.38',
    baselineFrozenV137Commit: 'd1eea4e3cca34731427e047112609332ca7b3b4f',
    baselineFrozenV137DbSha256: actualBaseSha,
    accreditedV413Commit: 'ac71b79aebbcb34f56b85c3c8c44b487f7ce197a',
    accreditedV413DbSha256: 'af56cae21f18a48fc233680cc224ffb8c763b0b39f331fd5230268540cea9a8a',
    baselineV137Stats: { totalRows, cleanRows, alertedRows },
    elapsedMs: Date.now() - t0,
    deferredReasonsBySlice: {
      slice1: sortTop(deferredReasons.slice1, 25),
      slice2: sortTop(deferredReasons.slice2, 25),
      slice3: sortTop(deferredReasons.slice3, 25),
      slice4: sortTop(deferredReasons.slice4, 25)
    },
    slices: {
      slice1_2a_bipartite_chain_unblock_heb_grk: summarize(s1, f1, d1),
      slice2_null_morph_occupied_round2_heb_grk: summarize(s2, f2, d2),
      slice3_lemma0_part_b_expanded_heb_grk: summarize(s3, f3, d3),
      slice4_aramaic_complementary_v138: summarize(s4, f4, d4),
      union_all_four: {
        ...summarize(unionDiffs, fU, dU),
        pairwiseOverlap: overlap
      }
    }
  };

  fs.writeFileSync(path.join(ROOT, 'scripts/engine_v1_38_inventory_and_summary.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8');

  console.log('\n=== ENGINE v1.38 CONSOLIDATED 4-SLICE FROZEN DIFFS & ISOLATED DBs ===');
  console.log(`Slice 1 (2A Chains)      : ${s1.length} rows / ${summary.slices.slice1_2a_bipartite_chain_unblock_heb_grk.verses} verses | sub=${JSON.stringify(summary.slices.slice1_2a_bipartite_chain_unblock_heb_grk.subSlices)}`);
  console.log(`Slice 2 (NULL-Morph R2)  : ${s2.length} rows / ${summary.slices.slice2_null_morph_occupied_round2_heb_grk.verses} verses | sub=${JSON.stringify(summary.slices.slice2_null_morph_occupied_round2_heb_grk.subSlices)}`);
  console.log(`Slice 3 (Lemma0-B Exp)   : ${s3.length} rows / ${summary.slices.slice3_lemma0_part_b_expanded_heb_grk.verses} verses | sub=${JSON.stringify(summary.slices.slice3_lemma0_part_b_expanded_heb_grk.subSlices)}`);
  console.log(`Slice 4 (Aramaic)        : ${s4.length} rows / ${summary.slices.slice4_aramaic_complementary_v138.verses} verses | sub=${JSON.stringify(summary.slices.slice4_aramaic_complementary_v138.subSlices)}`);
  console.log(`Union (1+2+3+4, ov=0)    : ${unionDiffs.length} rows / ${summary.slices.union_all_four.verses} verses | byLang=${JSON.stringify(summary.slices.union_all_four.byLang)}`);
  console.log(`Union Diff SHA-256       : ${fU.sha256}`);
  console.log(`Union Isolated DB SHA    : ${dU.isolatedDbSha256}`);
  console.log(`Elapsed                  : ${summary.elapsedMs}ms`);
}

if (require.main === module) {
  runIsolatedV138();
}

module.exports = {
  solveVerseUnifiedChainV138,
  solveVerseSlice3ExpandedPartBV138
};
