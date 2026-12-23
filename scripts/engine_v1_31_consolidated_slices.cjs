/**
 * scripts/engine_v1_31_consolidated_slices.cjs
 *
 * Engine v1.31 — 5 Targeted Pairwise-Disjoint Slices on Accredited v410 Baseline:
 *   Baseline: v1.0.410+410 (e4d726d), DB SHA-256 = 9f9fb6b8bf81f5b700bfdff191732f1ef1b6bf96a313accebed0acb37753eeee
 *
 *   Slice 1 (`slice1_competing_arabic_claims_resolution`):
 *     - Deterministic resolution of 2-party `DEFERRED_COMPETING_ARABIC_CLAIMS` ONLY (never 3+ parties):
 *       (1A) Unique exact triple (`cEq && mEq && lOk`) beats partial (`1B` lexical-only)
 *       (1B) Strict 2-party tie-breaker where EXACTLY ONE party passes all contextual guards + independent witness + monotonicity
 *            while the other party fails contextual/witness/monotonicity (ties strictly deferred!)
 *       (1C) Closed atomic 2-to-2 bijection when 2 Arabic rows mutually claim 2 distinct source positions
 *   Slice 2 (`slice2_repeated_strongs_verified_completion`):
 *     - Verified-position completion (0 position moves) on repeated-Strong's verses ONLY when strictly bracketed
 *       between two clean anchors (`leftMax > 0 && rightMin <= tokens.length`) with matching consonantal surface
 *       and distinct morphology/consonants inside the bracket (identical unanchored occurrences strictly deferred!).
 *   Slice 3 (`slice3_local_syntactic_anchor_inversion`):
 *     - Local single-anchor syntactic inversion ONLY (`|arPos - anchor.arPos| === 1`, `|targetPos - anchorPos| <= 2`,
 *       crosses EXACTLY ONE clean anchor, BOTH moving row and crossed anchor are content words, ZERO clause boundaries,
 *       NO copula, NO Greek A-/RD right-anchor inversion, DIRECT outside-verse clean witness >= 2, targetPos free).
 *   Slice 4 (`slice4_narrow_internal_lexicon_witness`):
 *     - Narrow internal lexicon witness strictly for content words (>= 3 non-stopword stem letters, Form-V/VII/VIII/X
 *       & participle stem normalization against `strongs_ar_translations` def+lex+ctx+notes) paired with exact triple,
 *       POS/morph match, and strict clean-anchor bracketing (`leftMax > 0 && rightMin <= tokens.length`).
 *       Function words, prepositions, particles, and short words strictly deferred.
 *   Slice 5 (`slice5_aramaic_focused_track`):
 *     - Focused Biblical Aramaic track (Daniel, Ezra, Jer 10:11):
 *       (5A) Deterministic Aramaic verified-position morph/surface/BHS-locator completion (`0` moves, never overwriting non-null morph)
 *       (5B) Aramaic unique exact-triple alignment with Aramaic->Hebrew cognate witness & strict monotonicity.
 *
 * Explicitly deferred to v1.32: `DEFERRED_PREFIX_ONLY_H4480_ON_COMPOUND_TOKEN` (never modified in v1.31).
 * All previous guards (Rev 18:1, Luke 23:43, John 19:10, Matt 25:20 #18, Ps 75:9 #1, Zech 13:3 #8) strictly preserved.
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
  contentMorphStemsV129,
  buildContentStemWitnessIndexV129,
  isProperNounTokenV130,
  checkPrefixOnlyPrepOnCompoundTokenGuard,
  checkArabicKinshipLexicalConflictGuard,
  checkArabicTopicParticleOnPronounGuard
} = require('./engine_v1_30_consolidated_slices.cjs');

const ROOT = path.resolve(__dirname, '..');
const EXPECTED_V410_SHA = '9f9fb6b8bf81f5b700bfdff191732f1ef1b6bf96a313accebed0acb37753eeee';

const COPULA_IDS = new Set(['H1961', 'H1934', 'G1510', 'G1096']);
const AR_COPULA_VERB_RE = /^(?:[وفل]|ول|فل)?(?:كان|كانت|كانوا|كانتا|كنت|كنتم|كنا|يكون|تكون|يكونون|تكونون|يكونوا|تكونوا|اكون|نكون|يصير|تصير|صار|صارت|صاروا|صرت|صرنا|كن|كونوا)$/;
const STEM_STOPWORDS = new Set([
  'في', 'من', 'الي', 'علي', 'عن', 'مع', 'بين', 'عند', 'لدن', 'لدي', 'نحو', 'فوق', 'تحت', 'امام', 'وراء', 'خلف', 'حول', 'قبل', 'بعد', 'منذ', 'حتي', 'مثل',
  'هو', 'هي', 'هم', 'هن', 'هما', 'انت', 'انتم', 'انتن', 'انتما', 'انا', 'نحن', 'هذا', 'هذه', 'هؤلاء', 'ذلك', 'تلك', 'اولئك',
  'الذي', 'التي', 'الذين', 'اللواتي', 'اللاتي', 'ما', 'من', 'كل', 'بعض', 'غير', 'سوي', 'ان', 'انما', 'لان', 'لانه', 'لانهم', 'لكن', 'ولكن', 'بل', 'او', 'ام', 'ثم', 'اذا', 'اذ', 'لو', 'لولا', 'كي', 'لكي', 'لا', 'لم', 'لن', 'ليس', 'قد', 'هل', 'يا', 'ايها', 'ايتها',
  'له', 'لها', 'لهم', 'لهن', 'لك', 'لكم', 'لي', 'لنا', 'به', 'بها', 'بهم', 'بك', 'بكم', 'بي', 'بنا', 'فيه', 'فيها', 'فيهم', 'فيك', 'فيكم', 'فيي', 'فينا',
  'منه', 'منها', 'منهم', 'منك', 'منكم', 'مني', 'منا', 'عليه', 'عليها', 'عليهم', 'عليك', 'عليكم', 'عليي', 'علينا', 'اليه', 'اليها', 'اليهم', 'اليك', 'اليكم', 'اليي', 'الينا',
  'كان', 'كانت', 'كانوا', 'يكون', 'تكون', 'اكون', 'نكون', 'صار', 'صارت', 'يصير'
]);

function sha256File(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}
function normNull(v) {
  return (v === undefined || v === null || v === '') ? null : v;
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
  if (!tok) return false;
  const m = tok.morph || '';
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

/**
 * Engine v1.31 strict content-word Arabic morphological stemmer (for Slice 4 internal lexicon witness).
 * Adds Form-V (تـ), Form-VII (انـ), Form-X (استـ), and participle (متـ / مستـ / مـ) stripping,
 * strictly requiring >= 3 remaining non-stopword stem letters (NEVER applied to function words!).
 */
function contentMorphStemsV131(rawArWord, isVerb) {
  const baseStems = contentMorphStemsV129(rawArWord, isVerb);
  const out = new Set(baseStems);
  const addIf = (cand) => {
    if (!cand || cand.length < 3) return;
    if (STEM_STOPWORDS.has(cand)) return;
    out.add(cand);
  };
  for (const s of baseStems) {
    if (s.length >= 6 && s.startsWith('مست')) addIf(s.slice(3));
    if (s.length >= 6 && s.startsWith('است')) addIf(s.slice(3));
    if (s.length >= 5 && s.startsWith('مت')) addIf(s.slice(2));
    if (s.length >= 5 && (s.startsWith('ان') || s.startsWith('يت') || s.startsWith('تت'))) addIf(s.slice(2));
    if (!isVerb && s.length >= 4 && s.startsWith('م')) addIf(s.slice(1));
    if (isVerb && s.length >= 4 && s.startsWith('ت')) addIf(s.slice(1));
    // Form-VIII `اC1تC2C3` -> `C1C2C3`
    if (s.length === 5 && s[0] === 'ا' && s[2] === 'ت') addIf(s[1] + s[3] + s[4]);
    // Broken plural / masdar `اC1C2اC3` -> `C1C2C3`
    if (s.length === 5 && s[0] === 'ا' && s[3] === 'ا') addIf(s[1] + s[2] + s[4]);
    // Participle `C1اC2C3` -> `C1C2C3` (4-letter active participle like قاتل -> قتل, كاتب -> كتب)
    if (s.length === 4 && s[1] === 'ا' && !/[اوي]/.test(s[0]) && !/[اوي]/.test(s[2]) && !/[اوي]/.test(s[3])) {
      addIf(s[0] + s[2] + s[3]);
    }
  }
  return [...out];
}

function buildLexiconArabicStemIndexV131(dbPath, sqlitePath) {
  const lexStemsBase = new Map();
  const lexStemsV131 = new Map();
  const properPronStems = new Map();
  const aramaicCognateMap = new Map();
  const rowsRaw = execFileSync(sqlitePath, ['-separator', '\t', dbPath,
    `SELECT strongs_id, REPLACE(REPLACE(COALESCE(pronunciation_ar,''), char(10), ' '), char(13), ' '), REPLACE(REPLACE(COALESCE(definition_ar,''), char(10), ' '), char(13), ' '), REPLACE(REPLACE(COALESCE(lexical_def_ar,''), char(10), ' '), char(13), ' '), REPLACE(REPLACE(COALESCE(contextual_usage_ar,''), char(10), ' '), char(13), ' '), REPLACE(REPLACE(COALESCE(notes_ar,''), char(10), ' '), char(13), ' ') FROM strongs_ar_translations;`
  ], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

  for (const line of rowsRaw.split('\n')) {
    if (!line.trim()) continue;
    const parts = line.split('\t');
    const sid = (parts[0] || '').trim();
    const pronAr = parts[1] || '';
    const defAr = parts[2] || '';
    const lexDefAr = parts[3] || '';
    const ctxUsageAr = parts[4] || '';
    const notesAr = parts[5] || '';
    if (!sid) continue;

    const baseSet = new Set();
    const extSet = new Set();
    const combinedBase = `${defAr} ${lexDefAr} ${ctxUsageAr}`;
    const combinedExt = `${defAr} ${lexDefAr} ${ctxUsageAr} ${notesAr}`;

    for (const tok of combinedBase.split(/[^ء-ي\u064B-\u065F\u0670]+/)) {
      const c = canonArabicWord(tok);
      if (!c || c.length < 3 || STEM_STOPWORDS.has(c)) continue;
      for (const st of contentMorphStemsV129(c, false)) baseSet.add(st);
      for (const st of contentMorphStemsV129(c, true)) baseSet.add(st);
    }
    for (const tok of combinedExt.split(/[^ء-ي\u064B-\u065F\u0670]+/)) {
      const c = canonArabicWord(tok);
      if (!c || c.length < 3 || STEM_STOPWORDS.has(c)) continue;
      for (const st of contentMorphStemsV131(c, false)) extSet.add(st);
      for (const st of contentMorphStemsV131(c, true)) extSet.add(st);
    }
    if (baseSet.size > 0) lexStemsBase.set(sid, baseSet);
    if (extSet.size > 0) lexStemsV131.set(sid, extSet);

    const pStems = new Set();
    for (const tok of pronAr.split(/[^ء-ي\u064B-\u065F\u0670]+/)) {
      const c = canonArabicWord(tok);
      if (!c || c.length < 3 || STEM_STOPWORDS.has(c)) continue;
      pStems.add(c);
      for (const st of contentMorphStemsV129(c, false)) pStems.add(st);
    }
    if (pStems.size > 0) properPronStems.set(sid, pStems);

    if (sid.startsWith('H') && /(?:آرامي|آرامية)/.test(defAr)) {
      const mCog = defAr.match(/(?:العبرية|العبري|نظير العبرية)[^()]{0,45}\((H\d+)\)/);
      if (mCog && mCog[1] && mCog[1] !== sid) aramaicCognateMap.set(sid, mCog[1]);
    }
  }
  return { lexStemsBase, lexStemsV131, properPronStems, aramaicCognateMap };
}

function checkGuardsV131(r, tok, lang, vk, witnessIdx, stemIdx, isContent, lexIdx, opts = {}) {
  const isGreek = lang === 'greek';
  const cg = checkArabicConjunctionOnPrepositionGuard(r, tok, isGreek);
  if (!cg.ok) return cg;
  const tg = checkArabicTopicParticleOnPronounGuard(r, tok, isGreek);
  if (!tg.ok) return tg;
  const pg = checkPrefixOnlyPrepOnCompoundTokenGuard(r, tok, isGreek);
  if (!pg.ok) return pg;
  const kg = checkArabicKinshipLexicalConflictGuard(r);
  if (!kg.ok) return kg;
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
  if (g.ok) return { ok: true, witnessCount: g.witnessCount, viaStem: null };
  if (opts.requireDirectWitnessOnly) return g;

  if (isContent && g.reason === 'DEFERRED_ZERO_OUTSIDE_VERSE_CLEAN_WITNESS') {
    const isV = isGreek ? /^V-/.test(tok.morph || '') : /(?:^|\/)[HA]?V/.test(tok.morph || '');
    const arStemsBase = contentMorphStemsV129(r.arWord, isV);
    if (stemIdx) {
      for (const st of arStemsBase) {
        const k = `${r.strongsId}|${st}`;
        const outC = (stemIdx.stemPairCount.get(k) || 0) - (stemIdx.stemPairVerseCount.get(`${k}|${vk}`) || 0);
        if (outC >= 1) return { ok: true, witnessCount: outC, viaStem: st };
      }
    }
    if (lexIdx && lexIdx.lexStemsBase && r.strongsId && lexIdx.lexStemsBase.has(r.strongsId)) {
      const ls = lexIdx.lexStemsBase.get(r.strongsId);
      for (const st of arStemsBase) {
        if (st.length >= 3 && !STEM_STOPWORDS.has(st) && ls.has(st)) {
          return { ok: true, witnessCount: 1, viaStem: `lex:${st}` };
        }
      }
    }
    if (lexIdx && lexIdx.properPronStems && r.strongsId && isProperNounTokenV130(tok, isGreek) && lexIdx.properPronStems.has(r.strongsId)) {
      const ps = lexIdx.properPronStems.get(r.strongsId);
      for (const st of arStemsBase) {
        if (st.length >= 3 && !STEM_STOPWORDS.has(st) && ps.has(st)) {
          return { ok: true, witnessCount: 1, viaStem: `pron:${st}` };
        }
      }
    }
    if (lang === 'aramaic' && lexIdx && lexIdx.aramaicCognateMap && r.strongsId && lexIdx.aramaicCognateMap.has(r.strongsId) && stemIdx) {
      const hebCog = lexIdx.aramaicCognateMap.get(r.strongsId);
      for (const st of arStemsBase) {
        const k = `${hebCog}|${st}`;
        const outC = (stemIdx.stemPairCount.get(k) || 0) - (stemIdx.stemPairVerseCount.get(`${k}|${vk}`) || 0);
        if (outC >= 1) return { ok: true, witnessCount: outC, viaStem: `cog:${hebCog}:${st}` };
      }
    }
    // Slice 4 ONLY: Narrow extended content-word lexicon stem witness (Form-V/VII/VIII/X & participle)
    if (opts.allowExtendedLexiconWitness && lexIdx && lexIdx.lexStemsV131 && r.strongsId && lexIdx.lexStemsV131.has(r.strongsId)) {
      const extStems = contentMorphStemsV131(r.arWord, isV);
      const lsExt = lexIdx.lexStemsV131.get(r.strongsId);
      for (const st of extStems) {
        if (st.length >= 3 && !STEM_STOPWORDS.has(st) && lsExt.has(st)) {
          return { ok: true, witnessCount: 1, viaStem: `lex131:${st}` };
        }
      }
    }
  }
  return g;
}

function buildRowDiffRecordV131({
  slice, subSlice, verseSetId, verseSetSize, r, tok, targetPos, targetLocator, lang, isGreek, witnessCount, viaStem, allowMorphRawUpdate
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
  const occupiedAll = new Set();
  for (const r of rows) {
    const posList = getRealOutsidePositions(r);
    for (const p of posList) {
      posClaimers.set(p, (posClaimers.get(p) || 0) + 1);
      occupiedAll.add(p);
    }
    if (r.st && r.st.overall && posList.length > 0) {
      cleanAnchors.push({ id: r.id, arPos: r.arPos, minPos: posList[0], maxPos: posList[posList.length - 1], row: r });
    }
  }
  cleanAnchors.sort((a, b) => a.arPos - b.arPos);
  const invSpans = computeInversionSpans(cleanAnchors);
  return { isGreek, expectedMorphSource, oshbOsis, mkLoc, cleanAnchors, posClaimers, occupiedAll, invSpans };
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
 * SLICE 1: Deterministic 2-Party Competing Arabic Claims Resolution
 */
function evaluateVerseV131Slice1CompetingClaims({
  book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx, stemIdx, lexIdx
}) {
  if (isProtected) return { moves: [], rejected: [] };
  const vk = `${book}:${ch}:${vs}`;
  const ctx = getVerseContext(book, ch, vs, bhsCh, bhsVs, lang, tokens, rows);
  const { isGreek, expectedMorphSource, oshbOsis, mkLoc, cleanAnchors, invSpans } = ctx;

  const claimsByPos = new Map();
  const rowTargetExact = new Map();
  const rejected = [];

  for (const r of rows) {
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
      rowTargetExact.set(r.id, t);
      if (!claimsByPos.has(t.index)) claimsByPos.set(t.index, []);
      claimsByPos.get(t.index).push({ r, t, exact: true });
    }
  }

  // Only inspect target positions with >= 2 competing claims!
  const candidates = [];
  for (const [pos, arr] of claimsByPos.entries()) {
    if (arr.length < 2) continue;
    if (arr.length >= 3) {
      for (const x of arr) rejected.push({ arPos: x.r.arPos, reason: 'DEFERRED_COMPETING_3PLUS_PARTIES' });
      continue;
    }
    // Strictly 2-party competition: {a, b}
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
        // Function words / particles (e.g. Gen 42:16 #13 "وَإِلاَّ" -> w17 כִּי) must NEVER jump across
        // unanchored content words in 2-party competition: require tight 2-sided clean-anchor bracketing.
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
      const g = checkGuardsV131(r, t, lang, vk, witnessIdx, stemIdx, isC, lexIdx);
      return g;
    };

    const e0 = evalOne(arr[0]);
    const e1 = evalOne(arr[1]);
    if (e0.ok && e1.ok) {
      rejected.push({ arPos: arr[0].r.arPos, reason: 'DEFERRED_COMPETING_ARABIC_CLAIMS_TIE' });
      rejected.push({ arPos: arr[1].r.arPos, reason: 'DEFERRED_COMPETING_ARABIC_CLAIMS_TIE' });
      continue;
    }
    if (!e0.ok && !e1.ok) {
      rejected.push({ arPos: arr[0].r.arPos, reason: e0.reason || 'DEFERRED_COMPETING_BOTH_FAILED' });
      rejected.push({ arPos: arr[1].r.arPos, reason: e1.reason || 'DEFERRED_COMPETING_BOTH_FAILED' });
      continue;
    }
    const winIdx = e0.ok ? 0 : 1;
    const loseIdx = 1 - winIdx;
    const win = arr[winIdx], lose = arr[loseIdx];
    const winG = winIdx === 0 ? e0 : e1;
    const loseG = loseIdx === 0 ? e0 : e1;

    // Extra strict safety: if loser only failed because it was ALREADY_AT_POS, never steal its slot!
    if (loseG.reason === 'ALREADY_AT_POS') {
      rejected.push({ arPos: win.r.arPos, reason: 'DEFERRED_COMPETING_TARGET_OWNED_BY_PEER' });
      continue;
    }
    // Extra strict safety (1 Cor 15:40 #6/#9 lexical-tie guard):
    // If loser only failed monotonicity / inversion-zone (not contextual/witness guards),
    // check whether loser is ALSO contextually valid for this token. If so, both Arabic words
    // genuinely match the same unique source token (e.g. Arabic ellipsis restatement across a
    // local syntactic inversion) — strictly defer BOTH instead of letting the peer steal the token.
    if (loseG.reason === 'DEFERRED_CROSSES_CLEAN_ANCHOR' || loseG.reason === 'DEFERRED_BRACKET_IN_INVERSION_ZONE') {
      const loseCtx = checkGuardsV131(lose.r, lose.t, lang, vk, witnessIdx, stemIdx, isContentWordMorph(isGreek, lose.t.morph), lexIdx);
      if (loseCtx.ok) {
        rejected.push({ arPos: win.r.arPos, reason: 'DEFERRED_COMPETING_ARABIC_CLAIMS_LEXICAL_TIE' });
        rejected.push({ arPos: lose.r.arPos, reason: 'DEFERRED_COMPETING_ARABIC_CLAIMS_LEXICAL_TIE' });
        continue;
      }
    }
    candidates.push({ row: win.r, tok: win.t, targetPos: win.t.index, witnessCount: winG.witnessCount, viaStem: winG.viaStem, subSlice: '1B_2party_guard_and_monotonic_winner' });
    rejected.push({ arPos: lose.r.arPos, reason: `DEFERRED_COMPETING_2PARTY_LOSER:${String(loseG.reason || '').split('(')[0]}` });
  }

  // Fixed-point collision/monotonicity check against ALL outside rows (including AR_SYNTACTIC real WMS!)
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
  const verseSetId = `${vk}#S1`;
  for (const x of active) {
    const newLoc = mkLoc(x.targetPos);
    const lr = validateCanonicalLocator({ locator: newLoc, isSyntactic: false, lang, book, ch, vs, oshbOsis, arPos: x.row.arPos, origPos: x.targetPos, morphSource: x.row.morphSource, tokenCount: tokens.length });
    if (!lr.ok) continue;
    const rec = buildRowDiffRecordV131({
      slice: 'slice1_competing_arabic_claims_resolution', subSlice: x.subSlice,
      verseSetId, verseSetSize: active.length,
      r: x.row, tok: x.tok, targetPos: x.targetPos, targetLocator: newLoc,
      lang, isGreek, witnessCount: x.witnessCount, viaStem: x.viaStem, allowMorphRawUpdate: false
    });
    if (rec) moves.push(rec);
  }
  if (moves.length !== active.length) return { moves: [], rejected };
  return { moves, rejected };
}

/**
 * SLICE 2: Repeated Strong's Verified-Position Completion (0 moves, strictly two-sided clean-anchor bracketed)
 */
function evaluateVerseV131Slice2RepeatedVerified({
  book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx, stemIdx, lexIdx,
  excludeRowIds, reservedTargetPositions
}) {
  if (isProtected) return { records: [], rejected: [] };
  const vk = `${book}:${ch}:${vs}`;
  const ctx = getVerseContext(book, ch, vs, bhsCh, bhsVs, lang, tokens, rows);
  const { isGreek, expectedMorphSource, oshbOsis, mkLoc, cleanAnchors, posClaimers } = ctx;
  const reserved = new Set(reservedTargetPositions || []);
  const records = [];
  const rejected = [];

  for (const r of rows) {
    if (!r.st || r.st.overall || !r.st.lexical || !r.strongsId) continue;
    if (excludeRowIds && excludeRowIds.has(r.id)) continue;
    if (r.morphPos === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'))) continue;
    if ((r.locator && r.locator.startsWith('TR:')) || r.morphSource === 'morphgnt_tr' || r.verifiedSource === 'morphgnt_tr') continue;
    if ((r.morphSource && r.morphSource !== expectedMorphSource) || (r.verifiedSource && r.verifiedSource !== expectedMorphSource)) continue;
    if (r.relType === 'compound_phrase') continue;
    const wms = r.wms || [];
    if (wms.length !== 1 || wms[0].role !== 'primary' || wms[0].strongsId !== r.strongsId) continue;
    if (!r.origPos || r.origPos <= 0 || r.origPos > tokens.length) continue;
    if ((posClaimers.get(r.origPos) || 0) !== 1 || reserved.has(r.origPos)) continue;

    const tok = tokens.find(t => t.index === r.origPos);
    if (!tok || !tok.morph) continue;
    if (!isGreek && findOshbCompoundSpanAt(tokens, tok.index)) continue;
    if (isGreek && (/^RA\b/.test(tok.morph || '') || r.strongsId === 'G3588')) continue;

    const sameStrongs = tokens.filter(t =>
      isGreek ? (t.lemma && greekStrongsMatchesLemma(r.strongsId, t.lemma)) : (t.lemma && verifyHebrewStrongsAgainstLemma(r.strongsId, t.lemma, r.origMorph || t.morph))
    );
    if (sameStrongs.length <= 1) continue; // Slice 2 targets repeated-Strong's verses specifically

    if (crossesAnyAnchor(r.arPos, r.origPos, cleanAnchors, r.id)) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_CROSSES_CLEAN_ANCHOR' });
      continue;
    }

    // Require strict two-sided clean-anchor bracket [leftMax+1 .. rightMin-1]
    let leftMax = 0, rightMin = tokens.length + 1;
    for (const a of cleanAnchors) {
      if (a.arPos < r.arPos && a.maxPos > leftMax) leftMax = a.maxPos;
      if (a.arPos > r.arPos && a.minPos < rightMin) rightMin = a.minPos;
    }
    const twoSidedBracket = leftMax > 0 && rightMin <= tokens.length && r.origPos > leftMax && r.origPos < rightMin;
    if (!twoSidedBracket) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_REPEATED_UNANCHORED_IDENTICAL' });
      continue;
    }

    const cEq = tokenConsEq(r, tok, isGreek);
    const isLemmaAsSurf = Boolean(r.origSurface && r.origWord && (r.origSurface === r.origWord || (!isGreek && stripHebrewDiacritics(r.origSurface) === stripHebrewDiacritics(r.origWord))));
    if (!cEq && !isLemmaAsSurf) continue;

    const inBracketSameS = sameStrongs.filter(t => t.index > leftMax && t.index < rightMin);
    const distinctMorphInBracket = Boolean(r.origMorph && r.origMorph === tok.morph && inBracketSameS.filter(t => t.morph === r.origMorph).length === 1);
    const distinctConsInBracket = Boolean(cEq && inBracketSameS.filter(t => tokenConsEq(r, t, isGreek)).length === 1);
    if (!distinctMorphInBracket && !distinctConsInBracket) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_REPEATED_IDENTICAL_IN_BRACKET' });
      continue;
    }

    const mask = `${r.st.lexical ? 1 : 0}${r.st.lemmaSurface ? 1 : 0}${r.st.morphology ? 1 : 0}${r.st.sourceLocator ? 1 : 0}`;
    const allowNullMorph = !r.origMorph && (mask === '1101' || mask === '1001' || mask === '1100' || mask === '1000');
    const keepEqMorph = Boolean(r.origMorph && r.origMorph === tok.morph && (mask === '1101' || mask === '1011' || mask === '1001'));
    if (!allowNullMorph && !keepEqMorph) continue;

    if ((tok.morph && /(?:^|\/)Sd(?:$|\/)/.test(tok.morph)) || normNull(r.morphCase) === 'directional') {
      if (!r.st.morphology) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_DIRECTIONAL_HE' }); continue; }
    }
    if (isGreek && r.morphPos === 'proper_noun' && !r.st.morphology) continue;

    const needsLocSync = mask === '1100' || mask === '1000';
    if (!needsLocSync && validateOldLocatorIdentity(r, { book, ch, vs, bhsCh, bhsVs, isGreek })) continue;
    const targetLoc = needsLocSync ? mkLoc(r.origPos) : r.locator;
    if (needsLocSync) {
      let locOk = !validateOldLocatorIdentity(r, { book, ch, vs, bhsCh, bhsVs, isGreek });
      if (!locOk && !isGreek && r.locator) {
        const mLeg = r.locator.match(/^([A-Za-z0-9]+)\.(\d+)\.(\d+)#ar(\d+)->orig#(\d+)\s+\((H\d+)(?:,\s*([^)]+))?\)$/);
        if (mLeg && mLeg[1] === OT_BOOK_MAP[book] && +mLeg[4] === r.arPos && +mLeg[5] === r.origPos && mLeg[6] === r.strongsId) locOk = true;
      }
      if (!locOk) continue;
      const lr = validateCanonicalLocator({ locator: targetLoc, isSyntactic: false, lang, book, ch, vs, oshbOsis, arPos: r.arPos, origPos: r.origPos, morphSource: r.morphSource, tokenCount: tokens.length });
      if (!lr.ok) continue;
    }

    const isC = isContentWordMorph(isGreek, tok.morph);
    const g = checkGuardsV131(r, tok, lang, vk, witnessIdx, stemIdx, isC, lexIdx);
    if (!g.ok) { rejected.push({ arPos: r.arPos, reason: g.reason }); continue; }

    const rec = buildRowDiffRecordV131({
      slice: 'slice2_repeated_strongs_verified_completion',
      subSlice: distinctMorphInBracket ? '2A_bracket_distinct_morph' : '2B_bracket_distinct_cons',
      verseSetId: `${r.id}#S2`, verseSetSize: 1,
      r, tok, targetPos: r.origPos, targetLocator: targetLoc,
      lang, isGreek, witnessCount: g.witnessCount, viaStem: g.viaStem,
      allowMorphRawUpdate: allowNullMorph
    });
    if (rec) records.push(rec);
  }
  return { records, rejected };
}

/**
 * SLICE 3: Local Single-Anchor Syntactic Inversion (`|arPos - anchor.arPos| === 1`, `|targetPos - anchorPos| <= 2`)
 */
function evaluateVerseV131Slice3LocalInversion({
  book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx, stemIdx, lexIdx,
  excludeRowIds, reservedTargetPositions
}) {
  if (isProtected) return { moves: [], rejected: [] };
  const vk = `${book}:${ch}:${vs}`;
  const ctx = getVerseContext(book, ch, vs, bhsCh, bhsVs, lang, tokens, rows);
  const { isGreek, expectedMorphSource, oshbOsis, mkLoc, cleanAnchors } = ctx;
  const reserved = new Set(reservedTargetPositions || []);
  const rejected = [];

  const exactClaims = new Map();
  const cands = [];
  for (const r of rows) {
    if (excludeRowIds && excludeRowIds.has(r.id)) continue;
    if (!isRowEligibleForMove(r, expectedMorphSource, book, ch, vs, bhsCh, bhsVs, isGreek)) continue;
    if (isCopulaOrAuxRow(r)) continue;
    const exactMatches = tokens.filter(t => {
      if (isGreek && (/^RA\b/.test(t.morph || '') || r.strongsId === 'G3588')) return false;
      if (!isGreek && findOshbCompoundSpanAt(tokens, t.index)) return false;
      const lOk = isGreek ? (t.lemma && greekStrongsMatchesLemma(r.strongsId, t.lemma)) : (t.lemma && verifyHebrewStrongsAgainstLemma(r.strongsId, t.lemma, r.origMorph || t.morph));
      if (!lOk) return false;
      return tokenConsEq(r, t, isGreek) && r.origMorph && r.origMorph === t.morph;
    });
    if (exactMatches.length === 1) {
      const t = exactMatches[0];
      exactClaims.set(t.index, (exactClaims.get(t.index) || 0) + 1);
      if (t.index !== r.origPos) cands.push({ r, t });
    }
  }

  // 3A: Single-anchor local content inversion + 3B: Closed atomic 2-to-2 adjacent content swap!
  const swaps = [];
  const swapIds = new Set();
  for (let i = 0; i < cands.length; i++) {
    for (let j = i + 1; j < cands.length; j++) {
      const a = cands[i], b = cands[j];
      if (swapIds.has(a.r.id) || swapIds.has(b.r.id)) continue;
      if ((exactClaims.get(a.t.index) || 0) > 1 || (exactClaims.get(b.t.index) || 0) > 1) continue;
      if (reserved.has(a.t.index) || reserved.has(b.t.index)) continue;
      if (!(a.t.index === b.r.origPos && b.t.index === a.r.origPos)) continue;
      if (Math.abs(a.r.arPos - b.r.arPos) !== 1 || Math.abs(a.t.index - b.t.index) > 2) continue;
      if (!isContentWordMorph(isGreek, a.t.morph) || !isContentWordMorph(isGreek, b.t.morph)) continue;
      if (crossesAnyAnchor(a.r.arPos, a.t.index, cleanAnchors, a.r.id) || crossesAnyAnchor(b.r.arPos, b.t.index, cleanAnchors, b.r.id)) continue;
      const lo = Math.min(a.t.index, b.t.index), hi = Math.max(a.t.index, b.t.index);
      if (tokens.some(tk => tk.index > lo && tk.index < hi && isClauseBoundaryToken(isGreek, tk))) {
        rejected.push({ arPos: a.r.arPos, reason: 'DEFERRED_INVERSION_CROSSES_CLAUSE_BOUNDARY' });
        continue;
      }
      // Preserve Gate 152: never allow Greek A-/RD right-anchor inversion!
      const rightPeer = a.r.arPos > b.r.arPos ? a : b;
      if (isGreek && /^(?:A-|RD)(?:\s|$)/.test(rightPeer.t.morph || '')) {
        rejected.push({ arPos: a.r.arPos, reason: 'DEFERRED_GREEK_ADJECTIVE_RIGHT_ANCHOR_INVERSION' });
        continue;
      }
      const ga = checkGuardsV131(a.r, a.t, lang, vk, witnessIdx, stemIdx, true, lexIdx, { requireDirectWitnessOnly: true });
      const gb = checkGuardsV131(b.r, b.t, lang, vk, witnessIdx, stemIdx, true, lexIdx, { requireDirectWitnessOnly: true });
      if (!ga.ok || !gb.ok || (ga.witnessCount || 0) < 2 || (gb.witnessCount || 0) < 2) {
        rejected.push({ arPos: a.r.arPos, reason: 'DEFERRED_INVERSION_WEAK_WITNESS' });
        continue;
      }
      // Verify neither target slot is occupied by ANY third outside row (including AR_SYNTACTIC real WMS!)
      const pairIds = new Set([a.r.id, b.r.id]);
      let thirdOcc = false;
      for (const o of rows) {
        if (pairIds.has(o.id)) continue;
        const ps = getRealOutsidePositions(o);
        if (ps.includes(a.t.index) || ps.includes(b.t.index)) { thirdOcc = true; break; }
      }
      if (thirdOcc) continue;
      swaps.push([
        { row: a.r, tok: a.t, targetPos: a.t.index, witnessCount: ga.witnessCount },
        { row: b.r, tok: b.t, targetPos: b.t.index, witnessCount: gb.witnessCount }
      ]);
      swapIds.add(a.r.id);
      swapIds.add(b.r.id);
    }
  }

  const moves = [];
  for (const [x1, x2] of swaps) {
    const loc1 = mkLoc(x1.targetPos), loc2 = mkLoc(x2.targetPos);
    const lr1 = validateCanonicalLocator({ locator: loc1, isSyntactic: false, lang, book, ch, vs, oshbOsis, arPos: x1.row.arPos, origPos: x1.targetPos, morphSource: x1.row.morphSource, tokenCount: tokens.length });
    const lr2 = validateCanonicalLocator({ locator: loc2, isSyntactic: false, lang, book, ch, vs, oshbOsis, arPos: x2.row.arPos, origPos: x2.targetPos, morphSource: x2.row.morphSource, tokenCount: tokens.length });
    if (!lr1.ok || !lr2.ok) continue;
    const setId = `${vk}#S3B_${x1.row.arPos}_${x2.row.arPos}`;
    const rec1 = buildRowDiffRecordV131({ slice: 'slice3_local_syntactic_anchor_inversion', subSlice: '3B_atomic_2to2_local_content_swap', verseSetId: setId, verseSetSize: 2, r: x1.row, tok: x1.tok, targetPos: x1.targetPos, targetLocator: loc1, lang, isGreek, witnessCount: x1.witnessCount, viaStem: null, allowMorphRawUpdate: false });
    const rec2 = buildRowDiffRecordV131({ slice: 'slice3_local_syntactic_anchor_inversion', subSlice: '3B_atomic_2to2_local_content_swap', verseSetId: setId, verseSetSize: 2, r: x2.row, tok: x2.tok, targetPos: x2.targetPos, targetLocator: loc2, lang, isGreek, witnessCount: x2.witnessCount, viaStem: null, allowMorphRawUpdate: false });
    if (rec1 && rec2) { moves.push(rec1, rec2); }
  }

  const active = [];
  for (const { r, t } of cands) {
    if (swapIds.has(r.id)) continue;
    if ((exactClaims.get(t.index) || 0) > 1 || reserved.has(t.index)) continue;
    if (!isContentWordMorph(isGreek, t.morph)) continue;
    // Must cross EXACTLY ONE clean anchor
    const crossed = cleanAnchors.filter(a => a.id !== r.id && ((a.arPos < r.arPos && a.maxPos >= t.index) || (a.arPos > r.arPos && a.minPos <= t.index)));
    if (crossed.length !== 1) continue;
    const a = crossed[0];
    // Adjacent in Arabic (distance 1) and local in source (distance <= 2)
    if (Math.abs(r.arPos - a.arPos) !== 1) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_NON_ADJACENT_ANCHOR_CROSSING' });
      continue;
    }
    if (Math.abs(t.index - a.minPos) > 2 || Math.abs(t.index - a.maxPos) > 2) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_WIDE_SOURCE_ANCHOR_CROSSING' });
      continue;
    }
    // Crossed anchor MUST also be a content word (never cross prepositions/conjunctions/particles!)
    const aTok = tokens.find(tk => tk.index === a.minPos);
    if (!aTok || !isContentWordMorph(isGreek, aTok.morph)) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_CROSSED_ANCHOR_NON_CONTENT' });
      continue;
    }
    // Preserve Gate 152: never allow Greek A-/RD right-anchor inversion!
    if (isGreek && a.arPos > r.arPos && /^(?:A-|RD)(?:\s|$)/.test(aTok.morph || '')) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_GREEK_ADJECTIVE_RIGHT_ANCHOR_INVERSION' });
      continue;
    }
    // Zero clause boundaries between targetPos & crossed anchor OR between r.origPos & targetPos
    const lo1 = Math.min(t.index, a.minPos), hi1 = Math.max(t.index, a.maxPos);
    if (tokens.some(tk => tk.index > lo1 && tk.index < hi1 && isClauseBoundaryToken(isGreek, tk))) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_INVERSION_CROSSES_CLAUSE_BOUNDARY' });
      continue;
    }
    if (r.origPos && r.origPos > 0) {
      const lo2 = Math.min(r.origPos, t.index), hi2 = Math.max(r.origPos, t.index);
      if (tokens.some(tk => tk.index > lo2 && tk.index < hi2 && isClauseBoundaryToken(isGreek, tk))) {
        rejected.push({ arPos: r.arPos, reason: 'DEFERRED_INVERSION_CROSSES_CLAUSE_BOUNDARY' });
        continue;
      }
    }
    // Require DIRECT outside-verse clean witness >= 2 (no stem guessing on inversions!)
    const g = checkGuardsV131(r, t, lang, vk, witnessIdx, stemIdx, true, lexIdx, { requireDirectWitnessOnly: true });
    if (!g.ok || (g.witnessCount || 0) < 2) {
      rejected.push({ arPos: r.arPos, reason: g.ok ? 'DEFERRED_INVERSION_WEAK_WITNESS' : g.reason });
      continue;
    }
    active.push({ row: r, tok: t, targetPos: t.index, witnessCount: g.witnessCount, viaStem: null });
  }

  // Filter out any collision with outside rows (including AR_SYNTACTIC real WMS) or other active targets
  let kept = active;
  let changed = true;
  while (changed && kept.length > 0) {
    changed = false;
    const ids = new Set(kept.map(x => x.row.id));
    const outsideOcc = new Set();
    for (const o of rows) {
      if (ids.has(o.id)) continue;
      for (const p of getRealOutsidePositions(o)) outsideOcc.add(p);
    }
    const tCounts = new Map();
    for (const x of kept) tCounts.set(x.targetPos, (tCounts.get(x.targetPos) || 0) + 1);
    const next = kept.filter(x => (tCounts.get(x.targetPos) || 0) === 1 && !outsideOcc.has(x.targetPos));
    if (next.length !== kept.length) changed = true;
    kept = next;
  }

  for (const x of kept) {
    const newLoc = mkLoc(x.targetPos);
    const lr = validateCanonicalLocator({ locator: newLoc, isSyntactic: false, lang, book, ch, vs, oshbOsis, arPos: x.row.arPos, origPos: x.targetPos, morphSource: x.row.morphSource, tokenCount: tokens.length });
    if (!lr.ok) continue;
    const rec = buildRowDiffRecordV131({
      slice: 'slice3_local_syntactic_anchor_inversion', subSlice: '3A_adjacent_content_single_anchor_inversion',
      verseSetId: `${x.row.id}#S3`, verseSetSize: 1,
      r: x.row, tok: x.tok, targetPos: x.targetPos, targetLocator: newLoc,
      lang, isGreek, witnessCount: x.witnessCount, viaStem: null, allowMorphRawUpdate: false
    });
    if (rec) moves.push(rec);
  }
  return { moves, rejected };
}

/**
 * SLICE 4: Narrow Internal Lexicon Witness (Content words >= 3 stem letters + Exact Triple + Strict 2-Sided Clean-Anchor Bracketing)
 */
function evaluateVerseV131Slice4NarrowLexiconWitness({
  book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx, stemIdx, lexIdx,
  excludeRowIds, reservedTargetPositions
}) {
  if (isProtected) return { moves: [], rejected: [] };
  const vk = `${book}:${ch}:${vs}`;
  const ctx = getVerseContext(book, ch, vs, bhsCh, bhsVs, lang, tokens, rows);
  const { isGreek, expectedMorphSource, oshbOsis, mkLoc, cleanAnchors, invSpans } = ctx;
  const reserved = new Set(reservedTargetPositions || []);
  const rejected = [];

  const exactClaims = new Map();
  const cands = [];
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
      exactClaims.set(t.index, (exactClaims.get(t.index) || 0) + 1);
      if (t.index !== r.origPos) cands.push({ r, t });
    }
  }

  const active = [];
  for (const { r, t } of cands) {
    if ((exactClaims.get(t.index) || 0) > 1 || reserved.has(t.index)) continue;
    const isC = isContentWordMorph(isGreek, t.morph);
    if (!isC) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_SLICE4_FUNCTION_WORD_EXCLUDED' });
      continue;
    }
    const arCanon = canonArabicWord(r.arWord || '');
    if (!arCanon || arCanon.length < 3 || STEM_STOPWORDS.has(arCanon)) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_SLICE4_SHORT_OR_STOPWORD' });
      continue;
    }
    if (inAnyInvSpan(r.arPos, t.index, invSpans) || crossesAnyAnchor(r.arPos, t.index, cleanAnchors, r.id)) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_SLICE4_NOT_BRACKETED' });
      continue;
    }
    // Require at least one clean anchor bracketing in monotonic order (zero crossing, zero inversion zone)
    let leftMax = 0, rightMin = tokens.length + 1;
    for (const a of cleanAnchors) {
      if (a.arPos < r.arPos && a.maxPos > leftMax) leftMax = a.maxPos;
      if (a.arPos > r.arPos && a.minPos < rightMin) rightMin = a.minPos;
    }
    if (!((leftMax > 0 || rightMin <= tokens.length) && t.index > leftMax && t.index < rightMin)) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_SLICE4_UNBRACKETED_EDGE' });
      continue;
    }
    const g = checkGuardsV131(r, t, lang, vk, witnessIdx, stemIdx, true, lexIdx, { allowExtendedLexiconWitness: true });
    if (!g.ok) { rejected.push({ arPos: r.arPos, reason: g.reason }); continue; }
    active.push({ row: r, tok: t, targetPos: t.index, witnessCount: g.witnessCount, viaStem: g.viaStem });
  }

  let kept = active;
  let changed = true;
  while (changed && kept.length > 0) {
    changed = false;
    const ids = new Set(kept.map(x => x.row.id));
    const outsideOcc = new Set();
    for (const o of rows) {
      if (ids.has(o.id)) continue;
      for (const p of getRealOutsidePositions(o)) outsideOcc.add(p);
    }
    const tCounts = new Map();
    for (const x of kept) tCounts.set(x.targetPos, (tCounts.get(x.targetPos) || 0) + 1);
    const next = kept.filter(x => (tCounts.get(x.targetPos) || 0) === 1 && !outsideOcc.has(x.targetPos));
    if (next.length !== kept.length) changed = true;
    kept = next;
  }

  const moves = [];
  for (const x of kept) {
    const newLoc = mkLoc(x.targetPos);
    const lr = validateCanonicalLocator({ locator: newLoc, isSyntactic: false, lang, book, ch, vs, oshbOsis, arPos: x.row.arPos, origPos: x.targetPos, morphSource: x.row.morphSource, tokenCount: tokens.length });
    if (!lr.ok) continue;
    const rec = buildRowDiffRecordV131({
      slice: 'slice4_narrow_internal_lexicon_witness', subSlice: '4A_bracketed_content_lex131_witness',
      verseSetId: `${x.row.id}#S4`, verseSetSize: 1,
      r: x.row, tok: x.tok, targetPos: x.targetPos, targetLocator: newLoc,
      lang, isGreek, witnessCount: x.witnessCount, viaStem: x.viaStem, allowMorphRawUpdate: false
    });
    if (rec) moves.push(rec);
  }
  if (moves.length !== kept.length) return { moves: [], rejected };
  return { moves, rejected };
}

/**
 * SLICE 5: Focused Biblical Aramaic Track (Daniel, Ezra, Jer 10:11)
 *   - 5A: Aramaic verified-position morph/surface/BHS-locator completion (0 moves, incl. emphatic/determined `/Td` & `orig_morphology IS NULL`)
 *   - 5B: Aramaic unique exact-triple alignment with Aramaic->Hebrew cognate or lexicon stem witness & strict monotonicity
 */
function evaluateVerseV131Slice5AramaicTrack({
  book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx, stemIdx, lexIdx,
  excludeRowIds, reservedTargetPositions
}) {
  if (isProtected || lang !== 'aramaic') return { moves: [], rejected: [] };
  const vk = `${book}:${ch}:${vs}`;
  const ctx = getVerseContext(book, ch, vs, bhsCh, bhsVs, lang, tokens, rows);
  const { expectedMorphSource, oshbOsis, mkLoc, cleanAnchors, posClaimers, invSpans } = ctx;
  const reserved = new Set(reservedTargetPositions || []);
  const moves = [];
  const rejected = [];

  // 5A: Verified-position Aramaic completion (0 moves, never overwriting non-null morph)
  const s5aIds = new Set();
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
    // Guard against repeated Aramaic Strong's in the same verse (e.g. Dan 4:32 #19 "أَنَّ" H1768 דִּי at w19 vs w21):
    // Ignore adjacent Ketiv/Qere pairs (|idx - tok.index| === 1); for any non-adjacent repeat, require BOTH
    // distinct surface/morphology AND two-sided clean-anchor bracketing.
    const nonAdjRepeats = tokens.filter(tk => tk.index !== tok.index && Math.abs(tk.index - tok.index) > 1 && verifyHebrewStrongsAgainstLemma(r.strongsId, tk.lemma, tk.morph));
    if (nonAdjRepeats.length > 0) {
      const hasIdenticalRepeat = nonAdjRepeats.some(tk => stripHebrewDiacritics(tk.surface || '') === stripHebrewDiacritics(tok.surface || '') && tk.morph === tok.morph);
      const hasLeftA = cleanAnchors.some(a => a.id !== r.id && a.arPos < r.arPos && a.maxPos < tok.index);
      const hasRightA = cleanAnchors.some(a => a.id !== r.id && a.arPos > r.arPos && a.minPos > tok.index);
      if (hasIdenticalRepeat || !hasLeftA || !hasRightA) {
        rejected.push({ arPos: r.arPos, reason: 'DEFERRED_ARAMAIC_REPEATED_STRONGS_IN_VERSE' });
        continue;
      }
    }

    const mask = `${r.st.lexical ? 1 : 0}${r.st.lemmaSurface ? 1 : 0}${r.st.morphology ? 1 : 0}${r.st.sourceLocator ? 1 : 0}`;
    const allowNullMorph = !r.origMorph && (mask === '1101' || mask === '1001' || mask === '1100' || mask === '1000');
    const keepEqMorph = Boolean(r.origMorph && r.origMorph === tok.morph && (mask === '1101' || mask === '1011' || mask === '1001' || mask === '1110'));
    if (!allowNullMorph && !keepEqMorph) continue;

    const needsLocSync = mask === '1100' || mask === '1000' || mask === '1110';
    const targetLoc = needsLocSync ? mkLoc(r.origPos) : r.locator;
    if (needsLocSync) {
      const lr = validateCanonicalLocator({ locator: targetLoc, isSyntactic: false, lang, book, ch, vs, oshbOsis, arPos: r.arPos, origPos: r.origPos, morphSource: r.morphSource, tokenCount: tokens.length });
      if (!lr.ok) continue;
    } else if (validateOldLocatorIdentity(r, { book, ch, vs, bhsCh, bhsVs, isGreek: false })) continue;

    const isC = isContentWordMorph(false, tok.morph);
    const g = checkGuardsV131(r, tok, lang, vk, witnessIdx, stemIdx, isC, lexIdx, { allowExtendedLexiconWitness: isC });
    if (!g.ok) { rejected.push({ arPos: r.arPos, reason: g.reason }); continue; }

    const rec = buildRowDiffRecordV131({
      slice: 'slice5_aramaic_focused_track', subSlice: allowNullMorph ? '5A_aramaic_null_morph_completion' : '5A_aramaic_derived_morph_or_surface',
      verseSetId: `${r.id}#S5A`, verseSetSize: 1,
      r, tok, targetPos: r.origPos, targetLocator: targetLoc,
      lang, isGreek: false, witnessCount: g.witnessCount, viaStem: g.viaStem,
      allowMorphRawUpdate: allowNullMorph
    });
    if (rec) {
      moves.push(rec);
      s5aIds.add(r.id);
      reserved.add(r.origPos);
    }
  }

  // 5B: Aramaic unique exact-triple alignment with extended lexicon/cognate witness & strict monotonicity
  const exactClaims = new Map();
  const cands = [];
  for (const r of rows) {
    if ((excludeRowIds && excludeRowIds.has(r.id)) || s5aIds.has(r.id)) continue;
    if (!isRowEligibleForMove(r, expectedMorphSource, book, ch, vs, bhsCh, bhsVs, false)) continue;
    const exactMatches = tokens.filter(t => {
      if (findOshbCompoundSpanAt(tokens, t.index)) return false;
      if (!(t.lemma && verifyHebrewStrongsAgainstLemma(r.strongsId, t.lemma, r.origMorph || t.morph))) return false;
      return tokenConsEq(r, t, false) && r.origMorph && r.origMorph === t.morph;
    });
    if (exactMatches.length === 1) {
      const t = exactMatches[0];
      exactClaims.set(t.index, (exactClaims.get(t.index) || 0) + 1);
      if (t.index !== r.origPos) cands.push({ r, t });
    }
  }

  const active = [];
  for (const { r, t } of cands) {
    if ((exactClaims.get(t.index) || 0) > 1 || reserved.has(t.index)) continue;
    if (inAnyInvSpan(r.arPos, t.index, invSpans) || crossesAnyAnchor(r.arPos, t.index, cleanAnchors, r.id)) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_CROSSES_CLEAN_ANCHOR' });
      continue;
    }
    const isC = isContentWordMorph(false, t.morph);
    const g = checkGuardsV131(r, t, lang, vk, witnessIdx, stemIdx, isC, lexIdx, { allowExtendedLexiconWitness: isC });
    if (!g.ok) { rejected.push({ arPos: r.arPos, reason: g.reason }); continue; }
    active.push({ row: r, tok: t, targetPos: t.index, witnessCount: g.witnessCount, viaStem: g.viaStem });
  }

  let kept = active;
  let changed = true;
  while (changed && kept.length > 0) {
    changed = false;
    const ids = new Set(kept.map(x => x.row.id));
    const outsideOcc = new Set();
    for (const o of rows) {
      if (ids.has(o.id)) continue;
      for (const p of getRealOutsidePositions(o)) outsideOcc.add(p);
    }
    const tCounts = new Map();
    for (const x of kept) tCounts.set(x.targetPos, (tCounts.get(x.targetPos) || 0) + 1);
    const next = kept.filter(x => (tCounts.get(x.targetPos) || 0) === 1 && !outsideOcc.has(x.targetPos));
    if (next.length !== kept.length) changed = true;
    kept = next;
  }

  for (const x of kept) {
    const newLoc = mkLoc(x.targetPos);
    const lr = validateCanonicalLocator({ locator: newLoc, isSyntactic: false, lang, book, ch, vs, oshbOsis, arPos: x.row.arPos, origPos: x.targetPos, morphSource: x.row.morphSource, tokenCount: tokens.length });
    if (!lr.ok) continue;
    const rec = buildRowDiffRecordV131({
      slice: 'slice5_aramaic_focused_track', subSlice: '5B_aramaic_exact_triple_cognate_or_lex',
      verseSetId: `${x.row.id}#S5B`, verseSetSize: 1,
      r: x.row, tok: x.tok, targetPos: x.targetPos, targetLocator: newLoc,
      lang, isGreek: false, witnessCount: x.witnessCount, viaStem: x.viaStem, allowMorphRawUpdate: false
    });
    if (rec) moves.push(rec);
  }
  return { moves, rejected };
}

function runIsolatedV131() {
  const t0 = Date.now();
  const sqlitePath = (process.platform === 'win32' && fs.existsSync(path.join(ROOT, 'sqlite_dist/sqlite3.exe')))
    ? path.join(ROOT, 'sqlite_dist/sqlite3.exe')
    : 'sqlite3';
  const BASE_DB = path.join(ROOT, 'scratch/v410_promoted_backup.db');
  const V410_STATUS = path.join(ROOT, 'scratch/v1_30_union_status.tsv');

  if (!fs.existsSync(BASE_DB)) throw new Error(`Missing accredited v410 DB: ${BASE_DB}`);
  const baseSha = sha256File(BASE_DB);
  if (baseSha !== EXPECTED_V410_SHA) throw new Error(`v410 DB SHA mismatch: ${baseSha}`);
  console.log(`Verified untouched v410 backup DB SHA-256: ${baseSha}`);

  const protectedSet = loadProtectedAdjudicatedVerses(ROOT);
  const baseProtectedFp = computeProtectedRegistryFingerprint(BASE_DB, protectedSet);

  const statusMap = new Map();
  let totalRows = 0, cleanRows = 0, alertedRows = 0;
  const inventoryByLang = {
    hebrew: { total: 0, clean: 0, alerted: 0, bitmasks: {} },
    aramaic: { total: 0, clean: 0, alerted: 0, bitmasks: {} },
    greek: { total: 0, clean: 0, alerted: 0, bitmasks: {} }
  };
  for (const l of fs.readFileSync(V410_STATUS, 'utf8').split('\n')) {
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
  if (totalRows !== 434351 || cleanRows !== 219806) {
    throw new Error(`v410 status mismatch: total=${totalRows}, clean=${cleanRows}`);
  }

  const witnessIdx = buildOutsideVerseCleanWitnessIndex(BASE_DB, statusMap, sqlitePath, ROOT);
  const { oshbByBook, sblByBook } = loadAllSources();

  const tmpSql = path.join(ROOT, 'scratch/_tmp_v131_dump.sql');
  const tmpWm = path.join(ROOT, 'scratch/_tmp_v131_wm.tsv');
  const tmpWms = path.join(ROOT, 'scratch/_tmp_v131_wms.tsv');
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
    const [id, bS, cS, vS, apS, arWord, opS, sid, origWord, origSurface, origMorph, morphPos, morphStem, morphTense, morphVoice, morphMood, morphPerson, morphNumber, morphGender, morphCase, locator, morphSource, verifiedSource, relType] = l.split('\t');
    const book = +bS, ch = +cS, vs = +vS, vk = `${book}:${ch}:${vs}`;
    const r = {
      id, book, ch, vs, vk, arPos: +apS, arWord, origPos: opS ? +opS : null,
      strongsId: sid || null, origWord: origWord || null, origSurface: origSurface || null, origMorph: origMorph || null,
      morphPos: morphPos || null, morphStem: morphStem || null, morphTense: morphTense || null,
      morphVoice: morphVoice || null, morphMood: morphMood || null, morphPerson: morphPerson || null,
      morphNumber: morphNumber || null, morphGender: morphGender || null, morphCase: morphCase || null,
      locator: locator || null, morphSource: morphSource || null, verifiedSource: verifiedSource || null, relType: relType || null,
      wms: wmsByMid.get(id) || [], st: statusMap.get(id)
    };
    allRowsList.push(r);
    if (!byVerse.has(vk)) byVerse.set(vk, []);
    byVerse.get(vk).push(r);
  }
  try { fs.unlinkSync(tmpSql); fs.unlinkSync(tmpWm); fs.unlinkSync(tmpWms); } catch (_) {}

  const stemIdx = buildContentStemWitnessIndexV129(allRowsList);
  const lexIdx = buildLexiconArabicStemIndexV131(BASE_DB, sqlitePath);
  console.log(`Built v1.31 lexicon index: ${lexIdx.lexStemsBase.size} base, ${lexIdx.lexStemsV131.size} ext, ${lexIdx.properPronStems.size} pron, ${lexIdx.aramaicCognateMap.size} Aramaic cognates.`);

  const s1 = [], s2 = [], s3 = [], s4 = [], s5 = [];
  const deferredReasons = { slice1: {}, slice2: {}, slice3: {}, slice4: {}, slice5: {} };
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

    const r1 = evaluateVerseV131Slice1CompetingClaims({ book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexIdx });
    for (const m of r1.moves) { s1.push(m); usedIds.add(m.id); usedTargets.add(getTargetPos(m)); }
    for (const rj of r1.rejected) incRej(deferredReasons.slice1, rj.reason);

    const r2 = evaluateVerseV131Slice2RepeatedVerified({ book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexIdx, excludeRowIds: usedIds, reservedTargetPositions: usedTargets });
    for (const m of r2.records) { s2.push(m); usedIds.add(m.id); usedTargets.add(getTargetPos(m)); }
    for (const rj of r2.rejected) incRej(deferredReasons.slice2, rj.reason);

    const r3 = evaluateVerseV131Slice3LocalInversion({ book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexIdx, excludeRowIds: usedIds, reservedTargetPositions: usedTargets });
    for (const m of r3.moves) { s3.push(m); usedIds.add(m.id); usedTargets.add(getTargetPos(m)); }
    for (const rj of r3.rejected) incRej(deferredReasons.slice3, rj.reason);

    const r4 = evaluateVerseV131Slice4NarrowLexiconWitness({ book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexIdx, excludeRowIds: usedIds, reservedTargetPositions: usedTargets });
    for (const m of r4.moves) { s4.push(m); usedIds.add(m.id); usedTargets.add(getTargetPos(m)); }
    for (const rj of r4.rejected) incRej(deferredReasons.slice4, rj.reason);

    const r5 = evaluateVerseV131Slice5AramaicTrack({ book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexIdx, excludeRowIds: usedIds, reservedTargetPositions: usedTargets });
    for (const m of r5.moves) { s5.push(m); usedIds.add(m.id); usedTargets.add(getTargetPos(m)); }
    for (const rj of r5.rejected) incRej(deferredReasons.slice5, rj.reason);
  }

  const allSlices = [s1, s2, s3, s4, s5];
  const sets = allSlices.map(arr => new Set(arr.map(x => x.id)));
  const ov = {};
  for (let i = 0; i < sets.length; i++) {
    for (let j = i + 1; j < sets.length; j++) {
      const c = [...sets[i]].filter(id => sets[j].has(id)).length;
      ov[`s${i + 1}_s${j + 1}`] = c;
      if (c > 0) throw new Error(`SLICE_OVERLAP: s${i + 1}_s${j + 1}=${c}`);
    }
  }
  const unionDiffs = [...s1, ...s2, ...s3, ...s4, ...s5];

  const paths = {
    s1: path.join(ROOT, 'scripts/engine_v1_31_slice1_competing_claims_diff.jsonl'),
    s2: path.join(ROOT, 'scripts/engine_v1_31_slice2_repeated_verified_diff.jsonl'),
    s3: path.join(ROOT, 'scripts/engine_v1_31_slice3_local_inversion_diff.jsonl'),
    s4: path.join(ROOT, 'scripts/engine_v1_31_slice4_narrow_lexicon_diff.jsonl'),
    s5: path.join(ROOT, 'scripts/engine_v1_31_slice5_aramaic_track_diff.jsonl'),
    un: path.join(ROOT, 'scripts/engine_v1_31_union_frozen_diff.jsonl')
  };
  for (const [k, arr] of [['s1', s1], ['s2', s2], ['s3', s3], ['s4', s4], ['s5', s5], ['un', unionDiffs]]) {
    fs.writeFileSync(paths[k], arr.map(r => JSON.stringify(r)).join('\n') + (arr.length ? '\n' : ''), 'utf8');
  }

  const dbs = {
    s1: path.join(ROOT, 'scratch/isolated_v1_31_slice1.db'),
    s2: path.join(ROOT, 'scratch/isolated_v1_31_slice2.db'),
    s3: path.join(ROOT, 'scratch/isolated_v1_31_slice3.db'),
    s4: path.join(ROOT, 'scratch/isolated_v1_31_slice4.db'),
    s5: path.join(ROOT, 'scratch/isolated_v1_31_slice5.db'),
    un: path.join(ROOT, 'scratch/isolated_v1_31_union.db')
  };

  const applied = {};
  for (const [k, arr] of [['s1', s1], ['s2', s2], ['s3', s3], ['s4', s4], ['s5', s5], ['un', unionDiffs]]) {
    fs.copyFileSync(BASE_DB, dbs[k]);
    const res = applyV128DiffRecordsAtomically(dbs[k], arr, sqlitePath);
    const fp = computeProtectedRegistryFingerprint(dbs[k], protectedSet);
    const protOk = verifyProtectedFingerprintsEqual(baseProtectedFp, fp);
    if (!protOk) throw new Error(`PROTECTED_DRIFT on ${k}!`);
    applied[k] = { ...res, dbSha256: sha256File(dbs[k]), protectedIdentical: protOk };
  }
  if (sha256File(BASE_DB) !== EXPECTED_V410_SHA) throw new Error('v410 BASE_DB mutated!');

  const countBy = (arr, fn) => { const m = {}; for (const x of arr) { const k = fn(x); m[k] = (m[k] || 0) + 1; } return m; };
  const sortDesc = obj => Object.fromEntries(Object.entries(obj).sort((a, b) => b[1] - a[1]));
  const mkSliceInfo = (arr, p, app) => ({
    rows: arr.length,
    verses: new Set(arr.map(x => x.vk)).size,
    subSlices: countBy(arr, x => x.subSlice),
    byLang: countBy(arr, x => x.lang),
    viaStemWitnessCount: arr.filter(x => x.viaStem).length,
    diffPath: path.relative(ROOT, p).replace(/\\/g, '/'),
    diffSha256: sha256File(p),
    isolatedDbSha256: app.dbSha256,
    protectedIdentical: app.protectedIdentical
  });

  const summary = {
    engine: 'Engine v1.31',
    baselineVersion: 'v1.0.410+410',
    baselineDbSha256: baseSha,
    baselineStats: { totalRows, cleanRows, alertedRows, completeVerses: 3033, inventoryByLang },
    explicitlyDeferredToV132: ['DEFERRED_PREFIX_ONLY_H4480_ON_COMPOUND_TOKEN'],
    elapsedMs: Date.now() - t0,
    deferredReasonsBySlice: {
      slice1: sortDesc(deferredReasons.slice1),
      slice2: sortDesc(deferredReasons.slice2),
      slice3: sortDesc(deferredReasons.slice3),
      slice4: sortDesc(deferredReasons.slice4),
      slice5: sortDesc(deferredReasons.slice5)
    },
    slices: {
      slice1_competing_arabic_claims_resolution: mkSliceInfo(s1, paths.s1, applied.s1),
      slice2_repeated_strongs_verified_completion: mkSliceInfo(s2, paths.s2, applied.s2),
      slice3_local_syntactic_anchor_inversion: mkSliceInfo(s3, paths.s3, applied.s3),
      slice4_narrow_internal_lexicon_witness: mkSliceInfo(s4, paths.s4, applied.s4),
      slice5_aramaic_focused_track: mkSliceInfo(s5, paths.s5, applied.s5),
      union_all_five: {
        rows: unionDiffs.length,
        verses: new Set(unionDiffs.map(x => x.vk)).size,
        byLang: countBy(unionDiffs, x => x.lang),
        overlapBetweenSlices: ov,
        diffPath: 'scripts/engine_v1_31_union_frozen_diff.jsonl',
        diffSha256: sha256File(paths.un),
        isolatedDbSha256: applied.un.dbSha256,
        protectedIdentical: applied.un.protectedIdentical,
        protectedWordMappingsSha256: baseProtectedFp.wordMappingsSha256,
        protectedWordMappingStrongsSha256: baseProtectedFp.wordMappingStrongsSha256
      }
    }
  };

  const OUT_JSON = path.join(ROOT, 'scripts/engine_v1_31_inventory_and_summary.json');
  fs.writeFileSync(OUT_JSON, JSON.stringify(summary, null, 2) + '\n', 'utf8');

  console.log('\n=== ENGINE v1.31 CONSOLIDATED 5-SLICE FROZEN DIFFS & ISOLATED DBs ===');
  console.log(`Slice 1 (2-Party Competing) : ${s1.length} rows / ${summary.slices.slice1_competing_arabic_claims_resolution.verses} verses | byLang=${JSON.stringify(summary.slices.slice1_competing_arabic_claims_resolution.byLang)}`);
  console.log(`Slice 2 (Repeated Verified) : ${s2.length} rows / ${summary.slices.slice2_repeated_strongs_verified_completion.verses} verses | byLang=${JSON.stringify(summary.slices.slice2_repeated_strongs_verified_completion.byLang)}`);
  console.log(`Slice 3 (Local Inversion)   : ${s3.length} rows / ${summary.slices.slice3_local_syntactic_anchor_inversion.verses} verses | byLang=${JSON.stringify(summary.slices.slice3_local_syntactic_anchor_inversion.byLang)}`);
  console.log(`Slice 4 (Narrow Lexicon)    : ${s4.length} rows / ${summary.slices.slice4_narrow_internal_lexicon_witness.verses} verses | byLang=${JSON.stringify(summary.slices.slice4_narrow_internal_lexicon_witness.byLang)}`);
  console.log(`Slice 5 (Aramaic Focused)   : ${s5.length} rows / ${summary.slices.slice5_aramaic_focused_track.verses} verses | byLang=${JSON.stringify(summary.slices.slice5_aramaic_focused_track.byLang)} | sub=${JSON.stringify(summary.slices.slice5_aramaic_focused_track.subSlices)}`);
  console.log(`Union (1..5, 0 overlap)     : ${unionDiffs.length} rows / ${summary.slices.union_all_five.verses} verses | byLang=${JSON.stringify(summary.slices.union_all_five.byLang)} | SHA=${summary.slices.union_all_five.diffSha256.slice(0, 12)}...`);
  console.log(`Protected FPs               : identical=${summary.slices.union_all_five.protectedIdentical.identical}`);
  console.log(`Elapsed                     : ${summary.elapsedMs}ms`);
}

if (require.main === module) {
  runIsolatedV131();
}

module.exports = {
  contentMorphStemsV131,
  buildLexiconArabicStemIndexV131,
  evaluateVerseV131Slice1CompetingClaims,
  evaluateVerseV131Slice2RepeatedVerified,
  evaluateVerseV131Slice3LocalInversion,
  evaluateVerseV131Slice4NarrowLexiconWitness,
  evaluateVerseV131Slice5AramaicTrack
};
