/**
 * scripts/engine_v1_36_consolidated_slices.cjs
 *
 * Engine v1.36 — Built on Frozen Engine v1.35 (`797fc10`, isolated DB `2c51425e...`),
 * targeting the top v1.35 deferral pools without touching `v412` (`cac08909...`), `mobile/**`, or `.github/**`:
 *
 * 4 Pairwise-Disjoint Slices (0 overlap, 0 clean rows touched, 0 non-NULL morph overwrites):
 *   - Slice 1 (`slice1_anchor_separated_dup_peer_and_hatta_inversions_heb_grk`):
 *       1A (`1A_anchor_sep_dup_peer_singleton_free`): Exact-triple rows previously blocked ONLY by
 *          `DEFERRED_DUPLICATE_ARABIC_WORD_WITH_ALERTED_PEER`, where EVERY alerted same-Arabic/same-stem peer
 *          is strictly separated by at least one `clean` anchor (so stealing the peer's token is impossible),
 *          moving to a completely free target.
 *       1B (`1B_anchor_sep_dup_peer_local_inversions`): Contiguous local 2-way / 3-way closed inversions
 *          unlocked by clean-anchor-separated duplicate peers + fixing `حتي` (`H5704 עַד`) / `لكي` (`H4616 لְמַעַן`)
 *          in the bare-preposition whitelist (keeping `H413`/`H5921` strictly locked!).
 *   - Slice 2 (`slice2_null_occ_content_unblock_and_taxonomy_heb_grk`):
 *       Classifies `DEFERRED_NULL_OCC_NO_TOKEN` (7,712+135) cleanly in `nullOccNoTokenTaxonomy` (confirming
 *       supplied Arabic words & Strong's mismatches are NEVER fabricated) and unlocks ONLY deterministic
 *       NULL-morph content-word occupants (whose unique token matches by `strongs` + `Vav` + `def/suffix` parity
 *       + direct outside-verse clean witness) jointly with clean-anchor-separated exact-triple shifts!
 *   - Slice 3 (`slice3_occupied_outside_closed_chains_round2_heb_grk`):
 *       Second round on `DEFERRED_CHAIN_TARGET_OCCUPIED_OUTSIDE` (62,537):
 *       Monotonic closed exact-triple chains (`len >= 2`) + repeated-exact-triple occupant unblocks unlocked
 *       once clean-anchor-separated duplicate-Arabic members & `حتي`/`لكي` join the shift graph (0 clean touched!).
 *   - Slice 4 (`slice4_aramaic_complementary_round2`):
 *       Dedicated Biblical Aramaic track (`lang === 'aramaic'`) applying all v1.36 unlock rules exclusively
 *       to Aramaic verses (measuring progress above 36.34%).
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
const EXPECTED_V135_SHA = '2c51425eec631b1209feee831bcbef3f3782a19117adbbe9e941a1ae355a059f';
const EXPECTED_V412_SHA = 'cac0890927045d967dd55b81a7f1a92612949297dbbce4a6791e3ac2bfca4ef9';
const BASE_DB = path.join(ROOT, 'scratch/isolated_v1_35_union.db');
const BASE_STATUS = path.join(ROOT, 'scratch/v1_35_union_status.tsv');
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
function stripArabicLeadingPrepConj(w) {
  let s = w;
  if (/^[وف]/.test(s) && s.length >= 5) s = s.slice(1);
  if (/^[بلك]/.test(s) && s.length >= 5) s = s.slice(1);
  return s;
}

/**
 * Clean-Anchor-Separated Duplicate-Arabic Guard (Engine v1.36):
 *   - Returns `{ ok: true, wasAnchorSeparatedDup: false }` if NO alerted peer shares the Arabic word/stem.
 *   - Returns `{ ok: true, wasAnchorSeparatedDup: true }` if alerted same-stem peer(s) exist,
 *     AND EVERY SINGLE such peer is strictly separated from `r` by at least one `clean` anchor!
 *   - Otherwise returns `{ ok: false, reason: 'DEFERRED_UNSEPARATED_DUPLICATE_ARABIC_PEER' }`
 *     (strictly preserving Rev 18:14 #6 & 1 Pet 2:14 #10 rejections!).
 */
function checkDupPeerWithCleanAnchorSeparation(r, rows, cleanAnchors) {
  const arCanon = canonArabicWord(r.arWord || '');
  if (!arCanon) return { ok: true, wasAnchorSeparatedDup: false };
  const arStem = stripArabicLeadingPrepConj(arCanon);
  const peers = [];
  for (const o of rows) {
    if (o.id === r.id) continue;
    if (o.st && o.st.overall) continue;
    const oCanon = canonArabicWord(o.arWord || '');
    if (oCanon === arCanon || (arStem.length >= 4 && stripArabicLeadingPrepConj(oCanon) === arStem)) {
      peers.push(o);
    }
  }
  if (peers.length === 0) return { ok: true, wasAnchorSeparatedDup: false };
  for (const p of peers) {
    const lo = Math.min(r.arPos, p.arPos), hi = Math.max(r.arPos, p.arPos);
    const hasSep = cleanAnchors.some(a => a.arPos > lo && a.arPos < hi);
    if (!hasSep) return { ok: false, reason: 'DEFERRED_UNSEPARATED_DUPLICATE_ARABIC_PEER' };
  }
  return { ok: true, wasAnchorSeparatedDup: true };
}

function checkVavParity(r, tok, isGreek) {
  if (isGreek) return true;
  const arCanon = canonArabicWord(r.arWord || '');
  return /^[وف]/.test(arCanon) === /^[HA]C\//.test(tok.morph || '');
}
function checkDefAndSuffixParityNullMorph(r, tok, isGreek) {
  if (isGreek) return true;
  const arCanon = canonArabicWord(r.arWord || '');
  const m = tok.morph || '';
  if (/\/Sp\d/.test(m) && /^(?:[وفبكل]|لل)?ال/.test(arCanon)) return false;
  return true;
}

function checkGuardsV136(r, tok, lang, vk, witnessIdx, stemIdx, isContent, lexIdx, opts = {}) {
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
  if (/^(?:[وف])?اما$/.test(arCanon) && (isGreek ? /^P-(?:\s|$)/.test(tok.morph || '') : /^[HA](?:C\/)?R(?:\s|$)/.test(tok.morph || ''))) {
    return { ok: false, reason: 'DEFERRED_ARABIC_TOPIC_PARTICLE_ON_PREPOSITION' };
  }
  if (/^(?:[وفل])?قد$/.test(arCanon) && (isGreek ? /^V-(?:\s|$)/.test(tok.morph || '') : /^[HA](?:C\/)?(?:R\/)?V/.test(tok.morph || ''))) {
    return { ok: false, reason: 'DEFERRED_ARABIC_ASPECT_PARTICLE_QAD_ON_VERB' };
  }
  // Bare Hebrew/Aramaic preposition whitelist (v1.36: adds normalized `حتي` ONLY for H5704 עַד and `لكي` ONLY for H4616 לְמַעַן)
  if (!isGreek && /^[HA](?:C\/)?R$/.test(tok.morph || '')) {
    const isStandardBarePrep = /^(?:[وف])?(?:الى|الي|على|علي|في|من|عن|مع|عند|نحو|بين|تحت|فوق|امام|قدام|وراء|بعد|قبل|حتى|ل|ب|ك)$/.test(arCanon);
    const isHattaOnH5704 = /^(?:[وف])?حتي$/.test(arCanon) && r.strongsId === 'H5704';
    const isLikayOnH4616 = /^(?:[وف])?لكي$/.test(arCanon) && r.strongsId === 'H4616';
    if (!isStandardBarePrep && !isHattaOnH5704 && !isLikayOnH4616) {
      return { ok: false, reason: 'DEFERRED_HEBREW_BARE_PREP_NON_BARE_PREP_ARABIC' };
    }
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

function buildRowDiffRecordV136({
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

function isRowEligibleBase(r, expectedMorphSource, book, ch, vs, bhsCh, bhsVs, isGreek) {
  if (!r.st || r.st.overall || !r.strongsId) return false;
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
 * SLICE 1 (`1A` + `1B`): Clean-Anchor-Separated Duplicate-Arabic Singletons & Contiguous Local Inversions (+ `حتي`/`لكي`)
 */
function solveVerseSlice1V136({
  sliceName, book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected,
  witnessIdx, stemIdx, lexIdx, excludeRowIds, reservedTargetPositions
}) {
  if (isProtected) return { moves: [], rejected: [] };
  const vk = `${book}:${ch}:${vs}`;
  const ctx = getVerseContext(book, ch, vs, bhsCh, bhsVs, lang, tokens, rows);
  const { isGreek, expectedMorphSource, oshbOsis, mkLoc, cleanAnchors, invSpans } = ctx;
  const reserved = new Set(reservedTargetPositions || []);
  const rejected = [];
  const moves = [];
  const usedIds = new Set(excludeRowIds || []);

  const posToRows = new Map();
  for (const r of rows) for (const p of getRealOutsidePositions(r)) {
    if (!posToRows.has(p)) posToRows.set(p, []);
    posToRows.get(p).push(r);
  }

  // --- 1A: Clean-anchor-separated duplicate-Arabic exact-triple singletons to FREE targets ---
  const s1aCands = [];
  for (const r of rows) {
    if (usedIds.has(r.id)) continue;
    if (!isRowEligibleBase(r, expectedMorphSource, book, ch, vs, bhsCh, bhsVs, isGreek)) continue;
    const tok = findExactTripleUnique(r, tokens, isGreek);
    if (!tok || tok.index === r.origPos || reserved.has(tok.index)) continue;
    const dup = checkDupPeerWithCleanAnchorSeparation(r, rows, cleanAnchors);
    if (!dup.ok) { rejected.push({ arPos: r.arPos, reason: dup.reason }); continue; }
    const isHattaOrLikay = !isGreek && /^[HA](?:C\/)?R$/.test(tok.morph || '') && (r.strongsId === 'H5704' || r.strongsId === 'H4616');
    if (!dup.wasAnchorSeparatedDup && !isHattaOrLikay) continue; // Only newly unlocked v1.36 cases!

    const occs = (posToRows.get(tok.index) || []).filter(o => o.id !== r.id);
    if (occs.length > 0) continue; // Free target only in 1A (occupied goes to Slice 3!)

    const isC = isContentWordMorph(isGreek, tok.morph);
    const ba = checkBracketingAndAnchors(r, tok.index, cleanAnchors, invSpans, tokens, isGreek, isC);
    if (!ba.ok) { rejected.push({ arPos: r.arPos, reason: ba.reason }); continue; }
    const g = checkGuardsV136(r, tok, lang, vk, witnessIdx, stemIdx, isC, lexIdx);
    if (!g.ok) { rejected.push({ arPos: r.arPos, reason: g.reason }); continue; }

    s1aCands.push({
      r, tok, targetPos: tok.index, witnessCount: g.witnessCount, viaStem: g.viaStem,
      subSlice: dup.wasAnchorSeparatedDup ? '1A_anchor_sep_dup_peer_singleton_free' : '1C_hatta_likay_bare_prep_free'
    });
  }

  // Ensure mutual monotonicity & no duplicate target among 1A candidates
  const tCount1a = new Map();
  for (const c of s1aCands) tCount1a.set(c.targetPos, (tCount1a.get(c.targetPos) || 0) + 1);
  for (const c of s1aCands) {
    if ((tCount1a.get(c.targetPos) || 0) !== 1) continue;
    const monoConflict = s1aCands.some(o => o.r.id !== c.r.id &&
      ((o.r.arPos < c.r.arPos && o.targetPos >= c.targetPos) || (o.r.arPos > c.r.arPos && o.targetPos <= c.targetPos)));
    if (monoConflict) continue;
    const targetLoc = mkLoc(c.targetPos);
    const lr = validateCanonicalLocator({
      locator: targetLoc, isSyntactic: false, lang, book: c.r.book, ch: c.r.ch, vs: c.r.vs,
      oshbOsis, arPos: c.r.arPos, origPos: c.targetPos, morphSource: c.r.morphSource, tokenCount: tokens.length
    });
    if (!lr.ok) continue;
    const rec = buildRowDiffRecordV136({
      slice: sliceName, subSlice: c.subSlice, verseSetId: `${vk}#${sliceName}#S${c.r.arPos}`, verseSetSize: 1,
      r: c.r, tok: c.tok, targetPos: c.targetPos, targetLocator: targetLoc,
      lang, isGreek, witnessCount: c.witnessCount, viaStem: c.viaStem, allowMorphRawUpdate: false
    });
    if (rec) {
      moves.push(rec);
      usedIds.add(c.r.id);
      reserved.add(c.targetPos);
    }
  }

  // --- 1B: Contiguous Local 2-way / 3-way Closed Inversions unlocked by clean-anchor-separated dup peers / حتي ---
  const exactMap = new Map();
  for (const r of rows) {
    if (usedIds.has(r.id)) continue;
    if (!isRowEligibleBase(r, expectedMorphSource, book, ch, vs, bhsCh, bhsVs, isGreek)) continue;
    const tok = findExactTripleUnique(r, tokens, isGreek);
    if (!tok || tok.index === r.origPos || reserved.has(tok.index)) continue;
    const dup = checkDupPeerWithCleanAnchorSeparation(r, rows, cleanAnchors);
    if (!dup.ok) { rejected.push({ arPos: r.arPos, reason: dup.reason }); continue; }
    const isC = isContentWordMorph(isGreek, tok.morph);
    if (isCopulaOrAuxRow(r) && r.origPos > 0) {
      const lo = Math.min(r.origPos, tok.index), hi = Math.max(r.origPos, tok.index);
      if (tokens.some(tk => tk.index > lo && tk.index < hi && isClauseBoundaryToken(isGreek, tk))) continue;
    }
    const g = checkGuardsV136(r, tok, lang, vk, witnessIdx, stemIdx, isC, lexIdx);
    if (!g.ok) { rejected.push({ arPos: r.arPos, reason: g.reason }); continue; }
    exactMap.set(r.id, { r, tok, targetPos: tok.index, witnessCount: g.witnessCount, viaStem: g.viaStem, isContent: isC });
  }

  if (exactMap.size >= 2) {
    let changed = true;
    while (changed && exactMap.size > 0) {
      changed = false;
      const activeIds = new Set(exactMap.keys());
      const outsideOcc = new Set();
      for (const o of rows) if (!activeIds.has(o.id)) for (const p of getRealOutsidePositions(o)) outsideOcc.add(p);
      const tc = new Map();
      for (const c of exactMap.values()) tc.set(c.targetPos, (tc.get(c.targetPos) || 0) + 1);
      const drop = [];
      for (const [id, c] of exactMap.entries()) if ((tc.get(c.targetPos) || 0) !== 1 || outsideOcc.has(c.targetPos)) drop.push(id);
      if (drop.length) { for (const id of drop) exactMap.delete(id); changed = true; }
    }
    const list = [...exactMap.values()].sort((a, b) => a.r.arPos - b.r.arPos);
    const posToId = new Map();
    for (const c of list) if (c.r.origPos > 0) posToId.set(c.r.origPos, c.r.id);
    const adj = new Map();
    for (const c of list) adj.set(c.r.id, new Set());
    for (const c of list) {
      const owner = posToId.get(c.targetPos);
      if (owner && owner !== c.r.id) { adj.get(c.r.id).add(owner); adj.get(owner).add(c.r.id); }
    }
    const vis = new Set();
    let invIdx = 0;
    for (const c of list) {
      if (vis.has(c.r.id)) continue;
      const comp = [], stack = [c.r.id];
      vis.add(c.r.id);
      while (stack.length) {
        const cur = stack.pop();
        comp.push(exactMap.get(cur));
        for (const nb of adj.get(cur)) if (!vis.has(nb)) { vis.add(nb); stack.push(nb); }
      }
      if (comp.length < 2 || comp.length > 3) continue;
      comp.sort((a, b) => a.r.arPos - b.r.arPos);
      let hasInv = false;
      for (let i = 0; i < comp.length; i++) for (let j = i + 1; j < comp.length; j++) if (comp[i].targetPos > comp[j].targetPos) hasInv = true;
      if (!hasInv) continue;

      const arMin = comp[0].r.arPos, arMax = comp[comp.length - 1].r.arPos;
      const origMin = Math.min(...comp.map(x => x.targetPos)), origMax = Math.max(...comp.map(x => x.targetPos));
      if ((arMax - arMin) !== (comp.length - 1) || (origMax - origMin) !== (comp.length - 1)) continue;
      if (!isGreek && comp.some(x => /^(?:مثل|ومثل|في|وفي|على|وعلى|إلى|وإلى|من|ومن|عن|وعن)$/.test(canonArabicWord(x.r.arWord || '')) && /^[HA](?:C\/)?Rd?\/N/.test(x.tok.morph || ''))) continue;
      if (!isGreek && comp.some(x => x.targetPos > origMin && /^[HA]C\//.test(x.tok.morph || '') && !/^[وف]/.test(canonArabicWord(x.r.arWord || '')))) continue;
      if (!isGreek && comp.length === 3 && comp.some(x => /^[HA](?:C\/)?R\/Sp/.test(x.tok.morph || '') && Math.abs(x.targetPos - x.r.origPos) >= 2)) continue;
      if (!isGreek && /^ل/.test(canonArabicWord(comp[0].r.arWord || '')) && comp.some(x => x.r.arPos > arMin && x.targetPos === origMin && /^[HA](?:C\/)?R$/.test(x.tok.morph || ''))) continue;
      if (tokens.some(tk => tk.index > origMin && tk.index < origMax && isClauseBoundaryToken(isGreek, tk))) continue;
      if (!comp.some(x => x.isContent)) continue;

      let anchorOk = true;
      for (const a of cleanAnchors) {
        if (a.arPos < arMin) { if (a.maxPos >= origMin) { anchorOk = false; break; } }
        else if (a.arPos > arMax) { if (a.minPos <= origMax) { anchorOk = false; break; } }
        else { anchorOk = false; break; }
      }
      if (!anchorOk) continue;

      invIdx++;
      const built = [];
      let allOk = true;
      for (const m of comp) {
        const targetLoc = mkLoc(m.targetPos);
        const lr = validateCanonicalLocator({
          locator: targetLoc, isSyntactic: false, lang, book: m.r.book, ch: m.r.ch, vs: m.r.vs,
          oshbOsis, arPos: m.r.arPos, origPos: m.targetPos, morphSource: m.r.morphSource, tokenCount: tokens.length
        });
        if (!lr.ok) { allOk = false; break; }
        const rec = buildRowDiffRecordV136({
          slice: sliceName, subSlice: '1B_anchor_sep_dup_peer_local_inversions',
          verseSetId: `${vk}#${sliceName}#I${invIdx}`, verseSetSize: comp.length,
          r: m.r, tok: m.tok, targetPos: m.targetPos, targetLocator: targetLoc,
          lang, isGreek, witnessCount: m.witnessCount, viaStem: m.viaStem, allowMorphRawUpdate: false
        });
        if (!rec) { allOk = false; break; }
        built.push(rec);
      }
      if (allOk && built.length === comp.length) {
        for (const rec of built) { moves.push(rec); usedIds.add(rec.id); }
      }
    }
  }

  return { moves, rejected };
}

/**
 * SLICE 2 & SLICE 3:
 *   - `mode === 'null_content_unblock'`: Joint atomic unblocking with NULL-morph content occupants
 *     (and collects `nullOccNoTokenTaxonomy` for the 7,712+135 rows without a matching source token).
 *   - `mode === 'occupied_chains_round2'`: Second round on `DEFERRED_CHAIN_TARGET_OCCUPIED_OUTSIDE`
 *     (monotonic closed chains + repeated-exact-triple occupant unblocks unlocked by clean-anchor-separated peers!).
 */
function solveVerseMonotonicUnblockV136({
  mode, sliceName, book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected,
  witnessIdx, stemIdx, lexIdx, excludeRowIds, reservedTargetPositions, nullNoTokTax
}) {
  if (isProtected) return { moves: [], rejected: [] };
  const vk = `${book}:${ch}:${vs}`;
  const ctx = getVerseContext(book, ch, vs, bhsCh, bhsVs, lang, tokens, rows);
  const { isGreek, expectedMorphSource, oshbOsis, mkLoc, cleanAnchors, invSpans } = ctx;
  const reserved = new Set(reservedTargetPositions || []);
  const rejected = [];

  const posToRows = new Map();
  for (const r of rows) for (const p of getRealOutsidePositions(r)) {
    if (!posToRows.has(p)) posToRows.set(p, []);
    posToRows.get(p).push(r);
  }

  const exactMap = new Map();
  for (const r of rows) {
    if (excludeRowIds && excludeRowIds.has(r.id)) continue;
    if (!isRowEligibleBase(r, expectedMorphSource, book, ch, vs, bhsCh, bhsVs, isGreek)) continue;
    const tok = findExactTripleUnique(r, tokens, isGreek);
    if (!tok || tok.index === r.origPos || reserved.has(tok.index)) continue;
    const dup = checkDupPeerWithCleanAnchorSeparation(r, rows, cleanAnchors);
    if (!dup.ok) { rejected.push({ arPos: r.arPos, reason: dup.reason }); continue; }
    const isC = isContentWordMorph(isGreek, tok.morph);
    const ba = checkBracketingAndAnchors(r, tok.index, cleanAnchors, invSpans, tokens, isGreek, isC);
    if (!ba.ok) { rejected.push({ arPos: r.arPos, reason: ba.reason }); continue; }
    const g = checkGuardsV136(r, tok, lang, vk, witnessIdx, stemIdx, isC, lexIdx);
    if (!g.ok) { rejected.push({ arPos: r.arPos, reason: g.reason }); continue; }
    exactMap.set(r.id, {
      r, tok, targetPos: tok.index, witnessCount: g.witnessCount, viaStem: g.viaStem,
      roleKind: 'exact_triple', allowMorphRawUpdate: false, wasDupSep: dup.wasAnchorSeparatedDup
    });
  }
  if (exactMap.size === 0) return { moves: [], rejected };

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
    if (!isRowEligibleBase(o, expectedMorphSource, book, ch, vs, bhsCh, bhsVs, isGreek)) continue;
    const oDup = checkDupPeerWithCleanAnchorSeparation(o, rows, cleanAnchors);
    if (!oDup.ok) { rejected.push({ arPos: o.arPos, reason: oDup.reason }); continue; }

    if (mode === 'occupied_chains_round2' && o.origMorph) {
      const repMatches = tokens.filter(t => {
        if (!isGreek && findOshbCompoundSpanAt(tokens, t.index)) return false;
        const sm = isGreek ? greekStrongsMatchesLemma(o.strongsId, t.lemma, t.morph) : (t.lemma && verifyHebrewStrongsAgainstLemma(o.strongsId, t.lemma, o.origMorph));
        return sm && tokenConsEq(o, t, isGreek) && o.origMorph === t.morph;
      });
      if (repMatches.length > 1) {
        const isC = isContentWordMorph(isGreek, o.origMorph);
        const inBracket = repMatches.filter(t => t.index !== neededPos && checkBracketingAndAnchors(o, t.index, cleanAnchors, invSpans, tokens, isGreek, isC).ok);
        if (inBracket.length === 1) {
          const t = inBracket[0];
          if (!exactTargets.has(t.index) && !reserved.has(t.index)) {
            const tOccs = (posToRows.get(t.index) || []).filter(x => x.id !== o.id && !exactMap.has(x.id));
            if (tOccs.length === 0) {
              const g = checkGuardsV136(o, t, lang, vk, witnessIdx, stemIdx, isC, lexIdx);
              if (g.ok) {
                candMap.set(o.id, {
                  r: o, tok: t, targetPos: t.index, witnessCount: g.witnessCount, viaStem: g.viaStem,
                  roleKind: '3B_repeated_exact_occ_unblock_r2', allowMorphRawUpdate: false
                });
              }
            }
          }
        }
      }
    } else if (mode === 'null_content_unblock' && !o.origMorph && o.strongsId !== 'H4480') {
      const ms = tokens.filter(t => {
        if (!isGreek && findOshbCompoundSpanAt(tokens, t.index)) return false;
        return isGreek ? greekStrongsMatchesLemma(o.strongsId, t.lemma, t.morph) : (t.lemma && verifyHebrewStrongsAgainstLemma(o.strongsId, t.lemma, t.morph));
      });
      if (ms.length === 0) {
        rejected.push({ arPos: o.arPos, reason: 'DEFERRED_NULL_OCC_NO_TOKEN' });
        if (nullNoTokTax) {
          const k = `${lang}|${o.strongsId}|${o.morphPos || 'null'}`;
          nullNoTokTax[k] = (nullNoTokTax[k] || 0) + 1;
        }
        continue;
      }
      if (ms.length !== 1) continue;
      const t = ms[0];
      if (t.index === neededPos || reserved.has(t.index)) continue;
      if (!isContentWordMorph(isGreek, t.morph)) continue;
      if (!checkVavParity(o, t, isGreek)) continue;
      if (!checkDefAndSuffixParityNullMorph(o, t, isGreek)) continue;
      const consMatch = tokenConsEq(o, t, isGreek);
      const bareLemmaMatch = !o.origSurface || (!isGreek && strongsHebrewMap && strongsHebrewMap.has(o.strongsId) &&
        canonHebSurface(o.origSurface) === canonHebSurface(strongsHebrewMap.get(o.strongsId)));
      if (!consMatch && !bareLemmaMatch) continue;
      if (!checkBracketingAndAnchors(o, t.index, cleanAnchors, invSpans, tokens, isGreek, true).ok) continue;
      const g = checkGuardsV136(o, t, lang, vk, witnessIdx, stemIdx, true, lexIdx, { strictDirectWitnessOnly: true });
      if (!g.ok) continue;
      candMap.set(o.id, {
        r: o, tok: t, targetPos: t.index, witnessCount: g.witnessCount, viaStem: g.viaStem,
        roleKind: '2A_null_morph_content_occ_unblock', allowMorphRawUpdate: true
      });
    }
  }

  // Iterative fixed-point pruning for monotonicity, outside-collision, and duplicate target
  let changed = true;
  while (changed && candMap.size > 0) {
    changed = false;
    const activeIds = new Set(candMap.keys());
    const outsideOcc = new Set();
    for (const o of rows) if (!activeIds.has(o.id)) for (const p of getRealOutsidePositions(o)) outsideOcc.add(p);
    const tc = new Map();
    for (const c of candMap.values()) tc.set(c.targetPos, (tc.get(c.targetPos) || 0) + 1);
    const toDrop = [];
    for (const [id, c] of candMap.entries()) {
      if ((tc.get(c.targetPos) || 0) !== 1) { toDrop.push([id, 'DEFERRED_CHAIN_COMPETING_TARGET']); continue; }
      if (outsideOcc.has(c.targetPos)) { toDrop.push([id, 'DEFERRED_CHAIN_TARGET_OCCUPIED_OUTSIDE']); continue; }
      let monoOk = true;
      for (const [oid, oc] of candMap.entries()) {
        if (oid === id) continue;
        if ((oc.r.arPos < c.r.arPos && oc.targetPos >= c.targetPos) || (oc.r.arPos > c.r.arPos && oc.targetPos <= c.targetPos)) {
          monoOk = false; break;
        }
      }
      if (!monoOk) { toDrop.push([id, 'DEFERRED_CHAIN_NON_MONOTONIC']); continue; }
    }
    if (toDrop.length) {
      for (const [id, reason] of toDrop) {
        const c = candMap.get(id);
        if (c) rejected.push({ arPos: c.r.arPos, reason });
        candMap.delete(id);
      }
      changed = true;
    }
  }

  if (candMap.size < 2) return { moves: [], rejected };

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
  let compIdx = 0;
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
    if (mode === 'null_content_unblock') {
      if (!comp.some(x => x.roleKind === '2A_null_morph_content_occ_unblock') || !comp.some(x => x.roleKind === 'exact_triple')) continue;
    }

    comp.sort((a, b) => a.r.arPos - b.r.arPos);
    compIdx++;
    const subSlice = mode === 'null_content_unblock'
      ? '2A_null_morph_content_occ_unblock'
      : (comp.some(x => x.roleKind === '3B_repeated_exact_occ_unblock_r2') ? '3B_repeated_exact_occ_unblock_r2' : '3A_anchor_sep_closed_monotonic_chain');
    const built = [];
    let allOk = true;
    for (const m of comp) {
      const targetLoc = mkLoc(m.targetPos);
      const lr = validateCanonicalLocator({
        locator: targetLoc, isSyntactic: false, lang, book: m.r.book, ch: m.r.ch, vs: m.r.vs,
        oshbOsis, arPos: m.r.arPos, origPos: m.targetPos, morphSource: m.r.morphSource, tokenCount: tokens.length
      });
      if (!lr.ok) { allOk = false; break; }
      const rec = buildRowDiffRecordV136({
        slice: sliceName, subSlice, verseSetId: `${vk}#${sliceName}#C${compIdx}`, verseSetSize: comp.length,
        r: m.r, tok: m.tok, targetPos: m.targetPos, targetLocator: targetLoc,
        lang, isGreek, witnessCount: m.witnessCount, viaStem: m.viaStem,
        allowMorphRawUpdate: m.allowMorphRawUpdate
      });
      if (!rec) { allOk = false; break; }
      built.push(rec);
    }
    if (allOk && built.length === comp.length) for (const rec of built) moves.push(rec);
  }
  return { moves, rejected };
}

function getTargetPos(rec) {
  return rec.after.orig_word_position !== undefined ? rec.after.orig_word_position : rec.locks.orig_word_position;
}

function runIsolatedV136() {
  const t0 = Date.now();
  const sqlitePath = resolveSqliteBin();

  const actualBaseSha = sha256File(BASE_DB);
  if (actualBaseSha !== EXPECTED_V135_SHA) {
    throw new Error(`v1.35 baseline DB SHA mismatch: expected ${EXPECTED_V135_SHA}, got ${actualBaseSha}`);
  }
  console.log(`Verified frozen v1.35 isolated DB SHA-256: ${actualBaseSha}`);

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
  const tmpSql = path.join(ROOT, 'scratch/_tmp_v136_dump.sql');
  const tmpWm = path.join(ROOT, 'scratch/_tmp_v136_wm.tsv');
  const tmpWms = path.join(ROOT, 'scratch/_tmp_v136_wms.tsv');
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
  const nullNoTokTax = {};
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
      const r4a = solveVerseSlice1V136({
        sliceName: 'slice4_aramaic_complementary_round2',
        book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexIdx,
        excludeRowIds: usedIds, reservedTargetPositions: usedTargets
      });
      addMoves(s4, r4a.moves);
      for (const x of r4a.rejected) incRej(deferredReasons.slice4, x.reason);

      const r4b = solveVerseMonotonicUnblockV136({
        mode: 'occupied_chains_round2', sliceName: 'slice4_aramaic_complementary_round2',
        book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexIdx,
        excludeRowIds: usedIds, reservedTargetPositions: usedTargets
      });
      addMoves(s4, r4b.moves);
      for (const x of r4b.rejected) incRej(deferredReasons.slice4, x.reason);

      const r4c = solveVerseMonotonicUnblockV136({
        mode: 'null_content_unblock', sliceName: 'slice4_aramaic_complementary_round2',
        book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexIdx,
        excludeRowIds: usedIds, reservedTargetPositions: usedTargets, nullNoTokTax
      });
      addMoves(s4, r4c.moves);
      for (const x of r4c.rejected) incRej(deferredReasons.slice4, x.reason);
    } else {
      const r1 = solveVerseSlice1V136({
        sliceName: 'slice1_anchor_separated_dup_peer_and_hatta_inversions_heb_grk',
        book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexIdx,
        excludeRowIds: usedIds, reservedTargetPositions: usedTargets
      });
      addMoves(s1, r1.moves);
      for (const x of r1.rejected) incRej(deferredReasons.slice1, x.reason);

      const r2 = solveVerseMonotonicUnblockV136({
        mode: 'null_content_unblock', sliceName: 'slice2_null_occ_content_unblock_and_taxonomy_heb_grk',
        book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexIdx,
        excludeRowIds: usedIds, reservedTargetPositions: usedTargets, nullNoTokTax
      });
      addMoves(s2, r2.moves);
      for (const x of r2.rejected) incRej(deferredReasons.slice2, x.reason);

      const r3 = solveVerseMonotonicUnblockV136({
        mode: 'occupied_chains_round2', sliceName: 'slice3_occupied_outside_closed_chains_round2_heb_grk',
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

  const f1 = writeDiff('scripts/engine_v1_36_slice1_anchor_sep_diff.jsonl', s1);
  const f2 = writeDiff('scripts/engine_v1_36_slice2_null_unblock_diff.jsonl', s2);
  const f3 = writeDiff('scripts/engine_v1_36_slice3_chains_r2_diff.jsonl', s3);
  const f4 = writeDiff('scripts/engine_v1_36_slice4_aramaic_diff.jsonl', s4);
  const fU = writeDiff('scripts/engine_v1_36_union_frozen_diff.jsonl', unionDiffs);

  const buildIsoDb = (relOut, arr) => {
    const outPath = path.join(ROOT, relOut);
    fs.copyFileSync(BASE_DB, outPath);
    if (arr.length > 0) applyV128DiffRecordsAtomically(outPath, arr, sqlitePath);
    const afterFp = computeProtectedRegistryFingerprint(outPath, protectedSet, sqlitePath);
    const eq = verifyProtectedFingerprintsEqual(baseProtectedFp, afterFp);
    if (!eq.identical) throw new Error(`Protected fingerprint drifted on ${relOut}: ${JSON.stringify(eq)}`);
    return { path: relOut, isolatedDbSha256: sha256File(outPath), protectedIdentical: eq };
  };

  const d1 = buildIsoDb('scratch/isolated_v1_36_slice1.db', s1);
  const d2 = buildIsoDb('scratch/isolated_v1_36_slice2.db', s2);
  const d3 = buildIsoDb('scratch/isolated_v1_36_slice3.db', s3);
  const d4 = buildIsoDb('scratch/isolated_v1_36_slice4.db', s4);
  const dU = buildIsoDb('scratch/isolated_v1_36_union.db', unionDiffs);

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
    engine: 'Engine v1.36',
    baselineFrozenV135Commit: '797fc108bf8d1fb9bff9823a85375ca2bde4b3fa',
    baselineFrozenV135DbSha256: EXPECTED_V135_SHA,
    accreditedV412Commit: '288d7f2a2a7d8c73f9122760e4bf6a4ab41f1cae',
    accreditedV412DbSha256: EXPECTED_V412_SHA,
    baselineV135Stats: { totalRows, cleanRows, alertedRows, completeVerses: 3045 },
    elapsedMs: Date.now() - t0,
    nullOccNoTokenTaxonomyTop25: Object.fromEntries(Object.entries(nullNoTokTax).sort((a, b) => b[1] - a[1]).slice(0, 25)),
    deferredReasonsBySlice: {
      slice1: sortObj(deferredReasons.slice1),
      slice2: sortObj(deferredReasons.slice2),
      slice3: sortObj(deferredReasons.slice3),
      slice4: sortObj(deferredReasons.slice4)
    },
    slices: {
      slice1_anchor_separated_dup_peer_and_hatta_inversions_heb_grk: summarizeSlice(s1, f1, d1),
      slice2_null_occ_content_unblock_and_taxonomy_heb_grk: summarizeSlice(s2, f2, d2),
      slice3_occupied_outside_closed_chains_round2_heb_grk: summarizeSlice(s3, f3, d3),
      slice4_aramaic_complementary_round2: summarizeSlice(s4, f4, d4),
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

  fs.writeFileSync(path.join(ROOT, 'scripts/engine_v1_36_inventory_and_summary.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8');

  console.log('\n=== ENGINE v1.36 CONSOLIDATED 4-SLICE FROZEN DIFFS & ISOLATED DBs ===');
  console.log(`Slice 1 (Anchor-Sep + Hatta): ${s1.length} rows / ${summary.slices.slice1_anchor_separated_dup_peer_and_hatta_inversions_heb_grk.verses} verses | sub=${JSON.stringify(summary.slices.slice1_anchor_separated_dup_peer_and_hatta_inversions_heb_grk.subSlices)} | byLang=${JSON.stringify(summary.slices.slice1_anchor_separated_dup_peer_and_hatta_inversions_heb_grk.byLang)}`);
  console.log(`Slice 2 (NULL Content Unblk): ${s2.length} rows / ${summary.slices.slice2_null_occ_content_unblock_and_taxonomy_heb_grk.verses} verses | byLang=${JSON.stringify(summary.slices.slice2_null_occ_content_unblock_and_taxonomy_heb_grk.byLang)}`);
  console.log(`Slice 3 (Occupied Chains R2): ${s3.length} rows / ${summary.slices.slice3_occupied_outside_closed_chains_round2_heb_grk.verses} verses | sub=${JSON.stringify(summary.slices.slice3_occupied_outside_closed_chains_round2_heb_grk.subSlices)} | byLang=${JSON.stringify(summary.slices.slice3_occupied_outside_closed_chains_round2_heb_grk.byLang)}`);
  console.log(`Slice 4 (Aramaic Track R2)  : ${s4.length} rows / ${summary.slices.slice4_aramaic_complementary_round2.verses} verses | sub=${JSON.stringify(summary.slices.slice4_aramaic_complementary_round2.subSlices)}`);
  console.log(`Union v1.36 (1..4, 0 ovl)   : ${unionDiffs.length} rows / ${summary.slices.union_all_four.verses} verses | byLang=${JSON.stringify(summary.slices.union_all_four.byLang)} | SHA=${summary.slices.union_all_four.diffSha256.slice(0, 12)}...`);
  console.log(`Protected FPs               : identical=${summary.slices.union_all_four.protectedIdentical.identical}`);
  console.log(`Elapsed                     : ${summary.elapsedMs}ms`);
}

if (require.main === module) {
  runIsolatedV136();
}

module.exports = {
  checkDupPeerWithCleanAnchorSeparation,
  solveVerseSlice1V136,
  solveVerseMonotonicUnblockV136
};
