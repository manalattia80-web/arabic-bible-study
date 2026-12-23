/**
 * scripts/engine_v1_29_consolidated_slices.cjs
 *
 * Engine v1.29 — Consolidated High-Impact 3-Slice Batch on Approved v408 Baseline:
 *   Slice 1 (`slice1_joint_k2k_closed_sets`):
 *     - Whole-Verse Joint Closed Sets & Shift Blocks combining:
 *       - 1A: Unique Exact / Consonantal-Morph-Lexical Content & Strictly-Monotonic Function Words
 *       - 1B: Unique-in-Verse Lexical Content Words (with full morph/surface completion from OSHB/SBLGNT)
 *       - 1C: Coupled Co-Moving Bracketed Repeated Members inside Multi-Row Shift Blocks
 *       - 1D (NEW): Whole-Verse Equal-Count (k-to-k) Monotonic Exact/ConsMorph Repeated Groups
 *                   participating jointly inside the closed-set fixed-point pruner!
 *     - Expanded Content-Word Arabic Morphological Stemmer (`contentMorphStemsV129`, >=3 stem letters,
 *       strictly requiring independent outside-verse v408 clean witness >= 1).
 *   Slice 2 (`slice2_standalone_k2k_and_bracketed_repeated`):
 *     - Standalone Repeated Words strictly disjoint from Slice 1 (S1 ∩ S2 = ∅, reserving S1 targets):
 *       - 2A: Bracketed 1-to-1 repeated words
 *       - 2B: Bracketed k-to-k equal-count monotonic repeated groups
 *       - 2C (NEW): Whole-verse k-to-k equal-count monotonic repeated groups (all k targets free)
 *   Slice 3 (`slice3_verified_position_completion`):
 *     - Verified-Link Completion (0 position moves, strictly disjoint from S1 & S2):
 *       - 3A: Derived morphology completion (1101, mEq=1)
 *       - 3B: Consonantal vocalization/diacritic surface & canonical orig_word lemma sync (1011, mEq=1)
 *       - 3C (NEW): Strictly-NULL orig_morphology completion on consonantal-identical verified links
 *                   (1101/1001/1100/1000 with orig_morphology IS NULL & cEq=1, never overwriting non-null morph!)
 *       - 3D: Verified canonical locator & wms[0].orig_word_position sync (1110, mEq=1)
 *
 * Strict invariants:
 *   - Untouched v408 baseline DB SHA-256 = 81be960802e6fe95635d8e65b65d94898ab234a4fb78ebe8f0d174300a0ae77d.
 *   - All 92 protected adjudicated verses (1,477 rows) bitwise identical across all 4 isolated DBs.
 *   - All previous negative contextual guards preserved (including Gate 145 copula, Gate 146 John 19:10
 *     anchor inversion, Gate 148 prefix-only H4480 & definite-ال-on-/Sp, Gate 149 Rev 18:1 conjunction-on-prep,
 *     and Gate 150 Luke 23:43 AR_SYNTACTIC real-WMS reservation!).
 *   - Dedicated atomic SQLite applier (`applyV128DiffRecordsAtomically`) locking both word_mappings & WMS.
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
const {
  isContentWordMorph
} = require('./engine_v1_27_high_impact_tracks.cjs');
const { canonArabicWord } = require('./whole_verse_general_repair_engine.cjs');
const {
  contentMorphStems,
  verifyAuditorDerivedMorphExact,
  deriveSafeAuditorMorph,
  checkTokenMatchWithConsonantalSurface,
  checkArabicConjunctionOnPrepositionGuard,
  applyV128DiffRecordsAtomically
} = require('./engine_v1_28_consolidated_slices.cjs');

const ROOT = path.resolve(__dirname, '..');
const EXPECTED_V409_SHA = '37e759c50c9ff6958bb451379058fec81e9c2746bf4fe7076b800d097980a2da';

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

/**
 * Expanded Arabic content-word morphological stemmer for Engine v1.29.
 * Strictly for content words (>= 3 non-stopword stem letters).
 * Adds verbal plural+object suffixes (وها/وهم/وه/ونها/ونهم/ونه/تموها/تموهم/تموه/ناها/ناهم/ناه/تها/تهم/ته)
 * and imperfect/imperative prefix normalization so inflected Arabic verbs/nouns match their
 * independent outside-verse v408 clean witnesses!
 */
function contentMorphStemsV129(rawArWord, isVerb) {
  const out = new Set(contentMorphStems(rawArWord, isVerb));
  const s0 = canonArabicWord(rawArWord);
  if (!s0 || s0.length < 3) return [...out];

  const bases = new Set([s0]);
  if (/^[وف]/.test(s0) && s0.length >= 4) bases.add(s0.slice(1));
  if (/^(?:[وف])?(?:لل|بال|كال|فال|وال)/.test(s0)) {
    const t = s0.replace(/^(?:[وف])?(?:لل|بال|كال|فال|وال)/, '');
    if (t.length >= 3) bases.add(t);
  }
  if (/^(?:[وف])?ال/.test(s0)) {
    const t = s0.replace(/^(?:[وف])?ال/, '');
    if (t.length >= 3) bases.add(t);
  }
  if (!isVerb && /^[وف]?[بكلس]/.test(s0)) {
    const t = s0.replace(/^[وف]?[بكلس]/, '');
    if (t.length >= 3) bases.add(t);
  }
  if (isVerb && /^[وف]?س/.test(s0)) {
    const t = s0.replace(/^[وف]?س/, '');
    if (t.length >= 3) bases.add(t);
  }

  const addIf = (cand) => {
    if (!cand || cand.length < 3) return;
    if (STEM_STOPWORDS.has(cand)) return;
    out.add(cand);
  };

  const verbObjSuf = ['تموها', 'تموهم', 'تموه', 'ونها', 'ونهم', 'ونه', 'وها', 'وهم', 'وه', 'ناها', 'ناهم', 'ناه', 'تها', 'تهم', 'ته', 'ني', 'نا', 'كم', 'كن', 'هم', 'هن', 'ها', 'هما', 'تما', 'تم', 'تن', 'ون', 'وا', 'تا', 'ت', 'ه', 'ك'];
  const nounSuf = ['اتهما', 'اتكم', 'اتهم', 'اتها', 'اتنا', 'اتك', 'اته', 'يهما', 'يكم', 'يهم', 'يها', 'ينا', 'يك', 'يه', 'هما', 'كم', 'كن', 'هم', 'هن', 'ها', 'نا', 'ات', 'ون', 'ين', 'ان', 'ة', 'ي', 'ك', 'ه'];

  for (const b of bases) {
    addIf(b);
    const sufList = isVerb ? verbObjSuf : nounSuf;
    for (const suf of sufList) {
      if (b.endsWith(suf) && b.length - suf.length >= 3) {
        const st = b.slice(0, -suf.length);
        addIf(st);
        if (!isVerb && st.endsWith('ت') && st.length >= 3) addIf(st.slice(0, -1) + 'ة');
        if (isVerb && /^[ايتن]/.test(st) && st.length >= 4) addIf(st.slice(1));
      }
    }
    if (isVerb && /^[ايتن]/.test(b) && b.length >= 4) {
      const stripped = b.slice(1);
      addIf(stripped);
      for (const suf of verbObjSuf) {
        if (stripped.endsWith(suf) && stripped.length - suf.length >= 3) addIf(stripped.slice(0, -suf.length));
      }
    }
  }
  return [...out];
}

function buildContentStemWitnessIndexV129(rowsIter) {
  const stemPairCount = new Map();
  const stemPairVerseCount = new Map();
  for (const r of rowsIter) {
    if (!r.st || !r.st.overall || !r.strongsId || !r.arWord) continue;
    const isV = r.morphPos === 'verb';
    const seen = new Set();
    for (const st of contentMorphStemsV129(r.arWord, isV)) {
      if (seen.has(st)) continue;
      seen.add(st);
      const k = `${r.strongsId}|${st}`;
      stemPairCount.set(k, (stemPairCount.get(k) || 0) + 1);
      const kv = `${k}|${r.vk}`;
      stemPairVerseCount.set(kv, (stemPairVerseCount.get(kv) || 0) + 1);
    }
  }
  return { stemPairCount, stemPairVerseCount };
}

function computeCanonicalOrigWord(r, tok, isGreek) {
  if (isGreek) return tok.lemma || r.origWord;
  if (r.st && !r.st.lemmaSurface && r.strongsId && strongsHebrewMap && strongsHebrewMap.has(r.strongsId)) {
    return strongsHebrewMap.get(r.strongsId);
  }
  return r.origWord;
}

function buildLexiconArabicStemIndex(dbPath, sqlitePath) {
  const lexStems = new Map();
  const properPronStems = new Map();
  const aramaicCognateMap = new Map();
  const rowsRaw = execFileSync(sqlitePath, ['-separator', '\t', dbPath,
    `SELECT strongs_id, REPLACE(REPLACE(COALESCE(pronunciation_ar,''), char(10), ' '), char(13), ' '), REPLACE(REPLACE(COALESCE(definition_ar,''), char(10), ' '), char(13), ' '), REPLACE(REPLACE(COALESCE(lexical_def_ar,''), char(10), ' '), char(13), ' '), REPLACE(REPLACE(COALESCE(contextual_usage_ar,''), char(10), ' '), char(13), ' ') FROM strongs_ar_translations;`
  ], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  for (const line of rowsRaw.split('\n')) {
    if (!line.trim()) continue;
    const parts = line.split('\t');
    const sid = (parts[0] || '').trim();
    const pronAr = parts[1] || '';
    const defAr = parts[2] || '';
    const lexDefAr = parts[3] || '';
    const ctxUsageAr = parts[4] || '';
    if (!sid) continue;

    // 1. Content-word stems from definition_ar + lexical_def_ar + contextual_usage_ar
    const stems = new Set();
    const combinedDef = `${defAr} ${lexDefAr} ${ctxUsageAr}`;
    for (const tok of combinedDef.split(/[^ء-ي\u064B-\u065F\u0670]+/)) {
      const c = canonArabicWord(tok);
      if (!c || c.length < 3 || STEM_STOPWORDS.has(c)) continue;
      for (const st of contentMorphStemsV129(c, false)) stems.add(st);
      for (const st of contentMorphStemsV129(c, true)) stems.add(st);
      // Arabic Form-IV masdar `اخضاع` -> `اخضع`, `خضع`
      const cNoAl = c.replace(/^ال/, '');
      if (/^ا[^اوي]{2}ا[^اوي]$/.test(cNoAl)) {
        stems.add('ا' + cNoAl[1] + cNoAl[2] + cNoAl[4]);
        stems.add(cNoAl[1] + cNoAl[2] + cNoAl[4]);
      }
    }
    if (stems.size > 0) lexStems.set(sid, stems);

    // 2. Proper-noun pronunciation stems (ONLY consulted for genuine proper nouns)
    const pStems = new Set();
    for (const tok of pronAr.split(/[^ء-ي\u064B-\u065F\u0670]+/)) {
      const c = canonArabicWord(tok);
      if (!c || c.length < 3 || STEM_STOPWORDS.has(c)) continue;
      pStems.add(c);
      for (const st of contentMorphStemsV129(c, false)) pStems.add(st);
    }
    if (pStems.size > 0) properPronStems.set(sid, pStems);

    // 3. Explicit Aramaic -> Hebrew cognate Strong's ID reference in definition_ar
    if (sid.startsWith('H') && /(?:آرامي|آرامية)/.test(defAr)) {
      const mCog = defAr.match(/(?:العبرية|العبري|نظير العبرية)[^()]{0,45}\((H\d+)\)/);
      if (mCog && mCog[1] && mCog[1] !== sid) {
        aramaicCognateMap.set(sid, mCog[1]);
      }
    }
  }
  return { lexStems, properPronStems, aramaicCognateMap };
}

function isProperNounTokenV130(tok, isGreek) {
  if (!tok) return false;
  const m = tok.morph || '';
  if (!isGreek) return /(?:^|\/)[HA]?Np/.test(m);
  const lemma = tok.lemma || '';
  return /^N-\s/.test(m) && /^[Α-ΩἈ-ὯἘ-ἝἨ-ὯἸ-ἿὈ-ὍὙ-ὟὨ-Ὧ]/.test(lemma);
}

// Engine v1.30 Guard: Hebrew/Aramaic prefix-only preposition (H4480 מִן or H900x or prep)
// cannot be promoted onto a compound content token (HR/N*, HR/V*, HR/A*, HR/D*, HC/R/N*, HC/R/D*)
// where the preposition is only a prefix of a larger noun/verb/adverb (extends Gate 148).
function checkPrefixOnlyPrepOnCompoundTokenGuard(r, tok, isGreek) {
  if (isGreek || !tok || !tok.morph) return { ok: true };
  const m = tok.morph;
  if (r.strongsId === 'H4480' && /^(?:[HA]C\/)?[HA]?R\/(?!Sp)/.test(m)) {
    return { ok: false, reason: 'DEFERRED_PREFIX_ONLY_H4480_ON_COMPOUND_TOKEN' };
  }
  if (/^(?:[HA]C\/)?[HA]?R\/(?:[HA]?[NVAD]|Td)/.test(m) && (r.morphPos === 'preposition' || r.strongsId === 'H4480' || /^H900/.test(r.strongsId || ''))) {
    return { ok: false, reason: 'DEFERRED_PREFIX_ONLY_PREP_ON_COMPOUND_TOKEN' };
  }
  return { ok: true };
}

// Engine v1.29: standalone Arabic topic/contrastive particle ("أَمَّا" / "وَأَمَّا" / "فَأَمَّا")
// introduces a clause/topic (e.g. "أَمَّا أَنَا" = וַאֲנִי in Ps 75:9 #1) and can NEVER be the
// contextual counterpart of a personal pronoun (HPp/APp/RP); the pronoun belongs to "أَنَا".
const AR_TOPIC_PARTICLES = new Set(['اما', 'واما', 'فاما']);
function checkArabicTopicParticleOnPronounGuard(r, tok, isGreek) {
  const c = canonArabicWord(r.arWord || '');
  if (!AR_TOPIC_PARTICLES.has(c)) return { ok: true };
  const m = (tok && tok.morph) || '';
  const isPron = isGreek ? /^RP\b/.test(m) : /(?:^|\/)(?:[HA])?Pp/.test(m);
  if (isPron) return { ok: false, reason: 'DEFERRED_ARABIC_TOPIC_PARTICLE_ON_PRONOUN' };
  return { ok: true };
}

// Engine v1.30 Guard: Explicit cross-gender kinship lexical conflict guard
// (e.g., Zech 13:3 #8 "وَأُمَّهُ" [his mother] must NEVER be promoted onto H1 אָבִיו [his father]!)
const KINSHIP_CONFLICT_RULES = [
  { strongs: new Set(['H1', 'H2', 'G3962']), arRe: /^(?:[وفبكل]|لل)?(?:ال)?ام(?:ه|ها|هم|هن|ك|كم|كن|ي|نا|هات|هاتهم|هاتكم|هاتنا)?$/, label: 'mother_on_father' },
  { strongs: new Set(['H517', 'G3384']), arRe: /^(?:[وفبكل]|لل)?(?:ال)?اب(?:وه|اه|يه|ي|وك|اك|يك|ونا|انا|ينا|اء|ائهم|اءهم|ائكم|اءكم|ائنا|اءنا)?$/, label: 'father_on_mother' },
  { strongs: new Set(['H1121', 'H1247', 'G5207']), arRe: /^(?:[وفبكل]|لل)?(?:ال)?(?:بنت|بنات)/, label: 'daughter_on_son' },
  { strongs: new Set(['H1323', 'G2364']), arRe: /^(?:[وفبكل]|لل)?(?:ال)?(?:ابن(?:ه|ها|هم|ك|كم|ي|نا)?|بني|بنو|ابناء)/, label: 'son_on_daughter' },
  { strongs: new Set(['H251', 'H252', 'G80']), arRe: /^(?:[وفبكل]|لل)?(?:ال)?(?:اخت|اخوات)/, label: 'sister_on_brother' },
  { strongs: new Set(['H269', 'G79']), arRe: /^(?:[وفبكل]|لل)?(?:ال)?(?:اخ(?:وه|اه|يه|ي|وك|اك|يك|وة|وت)?)/, label: 'brother_on_sister' },
  { strongs: new Set(['H376', 'G435']), arRe: /^(?:[وفبكل]|لل)?(?:ال)?(?:امراه|نساء)/, label: 'woman_on_man' },
  { strongs: new Set(['H802', 'G1135']), arRe: /^(?:[وفبكل]|لل)?(?:ال)?(?:رجل|رجال)/, label: 'man_on_woman' }
];
function checkArabicKinshipLexicalConflictGuard(r) {
  if (!r || !r.strongsId || !r.arWord) return { ok: true };
  const c = canonArabicWord(r.arWord);
  if (!c) return { ok: true };
  for (const rule of KINSHIP_CONFLICT_RULES) {
    if (rule.strongs.has(r.strongsId) && rule.arRe.test(c)) {
      return { ok: false, reason: `DEFERRED_ARABIC_KINSHIP_LEXICAL_CONFLICT(${rule.label})` };
    }
  }
  return { ok: true };
}

function checkContextualAndStemGuardsV129(r, tok, lang, vk, witnessIdx, stemIdx, isContent, lexArIdx) {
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
  // Engine v1.30: Greek SBLGNT tags all nouns (including proper nouns like Παῦλος/Ἰωάννης) as `N-` (`noun`).
  // Normalize virtual morphPos `proper_noun` -> `noun` ONLY during POS-consistency guard when tok.morph is `N-`.
  const virt = {
    ...r,
    morphPos: (isGreek && r.morphPos === 'proper_noun' && /^N-\s/.test(tok.morph || '')) ? 'noun' : r.morphPos,
    origMorph: tok.morph,
    origSurface: isGreek ? (tok.surfaceClean || tok.surface) : (tok.text || tok.surface)
  };
  const g = checkV120ContextualGuards(virt, tok, lang, vk, witnessIdx);
  if (g.ok) return { ok: true, witnessCount: g.witnessCount, viaStem: null };
  if (isContent && g.reason === 'DEFERRED_ZERO_OUTSIDE_VERSE_CLEAN_WITNESS') {
    const isV = isGreek ? /^V-/.test(tok.morph || '') : /(?:^|\/)[HA]?V/.test(tok.morph || '');
    const arStems = contentMorphStemsV129(r.arWord, isV);
    if (stemIdx) {
      for (const st of arStems) {
        const k = `${r.strongsId}|${st}`;
        const outC = (stemIdx.stemPairCount.get(k) || 0) - (stemIdx.stemPairVerseCount.get(`${k}|${vk}`) || 0);
        if (outC >= 1) return { ok: true, witnessCount: outC, viaStem: st };
      }
    }
    const lexMap = lexArIdx && lexArIdx.lexStems ? lexArIdx.lexStems : lexArIdx;
    if (lexMap && r.strongsId && lexMap.has(r.strongsId)) {
      const lexStems = lexMap.get(r.strongsId);
      for (const st of arStems) {
        if (st.length >= 3 && !STEM_STOPWORDS.has(st) && lexStems.has(st)) {
          return { ok: true, witnessCount: 1, viaStem: `lex:${st}` };
        }
      }
    }
    // Proper-noun pronunciation witness (strictly for genuine proper nouns)
    if (lexArIdx && lexArIdx.properPronStems && r.strongsId && isProperNounTokenV130(tok, isGreek) && lexArIdx.properPronStems.has(r.strongsId)) {
      const pStems = lexArIdx.properPronStems.get(r.strongsId);
      for (const st of arStems) {
        if (st.length >= 3 && !STEM_STOPWORDS.has(st) && pStems.has(st)) {
          return { ok: true, witnessCount: 1, viaStem: `pron:${st}` };
        }
      }
    }
    // Aramaic -> Hebrew cognate outside-verse clean witness (strictly for Aramaic content words)
    if (lang === 'aramaic' && lexArIdx && lexArIdx.aramaicCognateMap && r.strongsId && lexArIdx.aramaicCognateMap.has(r.strongsId) && stemIdx) {
      const hebCog = lexArIdx.aramaicCognateMap.get(r.strongsId);
      for (const st of arStems) {
        const k = `${hebCog}|${st}`;
        const outC = (stemIdx.stemPairCount.get(k) || 0) - (stemIdx.stemPairVerseCount.get(`${k}|${vk}`) || 0);
        if (outC >= 1) return { ok: true, witnessCount: outC, viaStem: `cog:${hebCog}:${st}` };
      }
    }
  }
  return g;
}

function buildRowDiffRecordV129({
  slice, subSlice, verseSetId, verseSetSize, r, tok, targetPos, targetLocator, lang, isGreek, witnessCount, viaStem, allowMorphRawUpdate
}) {
  const wms0 = (r.wms || [])[0];
  if (!wms0 || wms0.role !== 'primary' || wms0.strongsId !== r.strongsId) return null;

  const targetSurface = isGreek ? (tok.surfaceClean || tok.surface) : (tok.text || tok.surface);
  const targetMorphRaw = tok.morph || r.origMorph;
  const targetOrigWord = computeCanonicalOrigWord(r, tok, isGreek);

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

  // Preserve already-passing derived morphology when orig_morphology did not change!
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
      const MORPH_FIELD_PAIRS = [
        ['morph_pos', 'morphPos'],
        ['morph_stem', 'morphStem'],
        ['morph_tense', 'morphTense'],
        ['morph_voice', 'morphVoice'],
        ['morph_mood', 'morphMood'],
        ['morph_person', 'morphPerson'],
        ['morph_number', 'morphNumber'],
        ['morph_gender', 'morphGender'],
        ['morph_case', 'morphCase']
      ];
      for (const [snk, cml] of MORPH_FIELD_PAIRS) {
        if (normNull(curDerivedCamel[cml]) !== normNull(derived[cml])) {
          before[snk] = normNull(curDerivedCamel[cml]);
          after[snk] = normNull(derived[cml]);
        }
      }
    }
  }

  if (Object.keys(after).length === 0) return null;

  return {
    slice,
    subSlice,
    verseSetId,
    verseSetSize,
    vk: r.vk,
    book: r.book,
    chapter: r.ch,
    verse: r.vs,
    lang,
    id: r.id,
    arPos: r.arPos,
    arWord: r.arWord,
    strongsId: r.strongsId,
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
      wms_orig_morphology: wms0.origMorph
    },
    before,
    after
  };
}

function buildCleanAnchorsAndInvSpans(rows) {
  const cleanAnchors = rows
    .filter(r => r.st && r.st.overall && !(r.morphPos === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'))) && r.origPos > 0)
    .map(r => {
      const ps = getRealOutsidePositions(r);
      return { id: r.id, arPos: r.arPos, minPos: ps[0] || r.origPos, maxPos: ps[ps.length - 1] || r.origPos };
    })
    .sort((a, b) => a.arPos - b.arPos);

  const invSpans = [];
  for (let i = 0; i < cleanAnchors.length; i++) {
    for (let j = i + 1; j < cleanAnchors.length; j++) {
      if (cleanAnchors[i].minPos > cleanAnchors[j].maxPos) {
        invSpans.push({ lo: cleanAnchors[j].minPos, hi: cleanAnchors[i].maxPos, arLo: cleanAnchors[i].arPos, arHi: cleanAnchors[j].arPos });
      }
    }
  }
  return { cleanAnchors, invSpans };
}

function crossesAnyAnchor(arPos, targetPos, anchors, selfId) {
  for (const a of anchors) {
    if (a.id === selfId) continue;
    if ((a.arPos < arPos && a.maxPos >= targetPos) || (a.arPos > arPos && a.minPos <= targetPos)) return true;
  }
  return false;
}

function inAnyInvSpan(arPos, targetPos, invSpans) {
  return invSpans.some(s => (arPos >= s.arLo && arPos <= s.arHi) || (targetPos >= s.lo && targetPos <= s.hi));
}

/**
 * Pure, testable verse evaluator for Slice 1 (`Engine v1.29`):
 * Joint Whole-Verse Closed Sets & Shift Blocks with 1A + 1B + 1C + 1D (whole-verse k-to-k equal-count repeated)!
 */
function evaluateVerseV129Slice1JointClosedSets({
  book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx, stemIdx, lexArIdx
}) {
  const vk = `${book}:${ch}:${vs}`;
  if (isProtected) return { moves: [], rejected: [], reason: 'DEFERRED_PROTECTED_VERSE' };
  if (!tokens || !tokens.length) return { moves: [], rejected: [], reason: 'DEFERRED_NO_SOURCE_TOKENS' };
  if (!witnessIdx || !witnessIdx.pairCount) return { moves: [], rejected: [], reason: 'DEFERRED_MISSING_WITNESS_INDEX' };

  const isGreek = lang === 'greek';
  const expectedMorphSource = isGreek ? 'morphgnt_sblgnt' : 'oshb_wlc';
  const expectedEdPrefix = isGreek ? 'SBLGNT:' : 'OSHB:';
  const mkLoc = (pos) => isGreek ? `SBLGNT:B${book}.C${ch}.V${vs}.w${pos}` : `OSHB:B${book}.C${bhsCh}.V${bhsVs}.w${pos}`;

  const { cleanAnchors, invSpans } = buildCleanAnchorsAndInvSpans(rows);
  const cleanPosSet = new Set();
  for (const a of cleanAnchors) for (let p = a.minPos; p <= a.maxPos; p++) cleanPosSet.add(p);

  const rejected = [];
  const uniqueClaimCount = new Map();
  const rowMatches = new Map();

  for (const r of rows) {
    if (!r.st || r.st.overall) continue;
    if (r.morphPos === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'))) continue;
    if ((r.locator && r.locator.startsWith('TR:')) || r.morphSource === 'morphgnt_tr' || r.verifiedSource === 'morphgnt_tr') continue;
    if ((r.morphSource && r.morphSource !== expectedMorphSource) || (r.verifiedSource && r.verifiedSource !== expectedMorphSource)) continue;
    if (r.locator && !r.locator.startsWith(expectedEdPrefix) && /^(OSHB|SBLGNT|TR):/.test(r.locator)) continue;
    if (r.relType === 'compound_phrase') continue;
    const wms = r.wms || [];
    if (wms.length !== 1 || wms[0].role !== 'primary' || wms[0].strongsId !== r.strongsId) continue;
    if (!r.strongsId) continue;

    const consMs = [];
    const lexMs = [];
    for (const t of tokens) {
      if (!isGreek && findOshbCompoundSpanAt(tokens, t.index)) continue;
      const tm = checkTokenMatchWithConsonantalSurface(r, t, isGreek);
      if (tm.consMorph) consMs.push(t);
      const lexOk = isGreek
        ? (t.lemma && greekStrongsMatchesLemma(r.strongsId, t.lemma))
        : (t.lemma && verifyHebrewStrongsAgainstLemma(r.strongsId, t.lemma, r.origMorph || t.morph));
      if (lexOk) lexMs.push(t);
    }

    const freeConsMs = consMs.filter(t => !cleanPosSet.has(t.index));
    const freeLexMs = lexMs.filter(t => !cleanPosSet.has(t.index));
    if (consMs.length === 1) {
      rowMatches.set(r.id, { kind: '1A_unique_triple_or_consmorph', matches: consMs });
      uniqueClaimCount.set(consMs[0].index, (uniqueClaimCount.get(consMs[0].index) || 0) + 1);
    } else if (consMs.length >= 2 && freeConsMs.length === 1) {
      // Unique remaining unclaimed occurrence after clean anchors already occupy the other occurrence(s)!
      rowMatches.set(r.id, { kind: '1A_unique_after_clean_anchors', matches: freeConsMs });
      uniqueClaimCount.set(freeConsMs[0].index, (uniqueClaimCount.get(freeConsMs[0].index) || 0) + 1);
    } else if (consMs.length >= 2) {
      rowMatches.set(r.id, { kind: 'REPEATED_CONSMORPH', matches: consMs });
    } else if (freeLexMs.length === 1 && isContentWordMorph(isGreek, freeLexMs[0].morph)) {
      if (!isGreek && r.strongsId === 'H4480' && !/^(?:HC\/)?HR(?:\/Sp\d[a-z]{2})?$/.test(freeLexMs[0].morph || '')) continue;
      const lexWithTokMorphOk = isGreek
        ? greekStrongsMatchesLemma(r.strongsId, freeLexMs[0].lemma)
        : verifyHebrewStrongsAgainstLemma(r.strongsId, freeLexMs[0].lemma, freeLexMs[0].morph);
      if (!lexWithTokMorphOk) continue;
      rowMatches.set(r.id, { kind: lexMs.length === 1 ? '1B_unique_in_verse_lexical_content' : '1B_unique_lexical_after_clean_anchors', matches: freeLexMs });
      uniqueClaimCount.set(freeLexMs[0].index, (uniqueClaimCount.get(freeLexMs[0].index) || 0) + 1);
    }
  }

  let active = [];
  const inplaceUniqueAnchors = [];

  // 1) Collect 1A & 1B unique candidates (with 1A Exact-Triple Dominance over 1B Lexical-Only)
  const unique1AClaimCount = new Map();
  for (const r of rows) {
    const info = rowMatches.get(r.id);
    if (!info) continue;
    if (info.kind === '1A_unique_triple_or_consmorph' || info.kind === '1A_unique_after_clean_anchors') {
      const idx = info.matches[0].index;
      unique1AClaimCount.set(idx, (unique1AClaimCount.get(idx) || 0) + 1);
    }
  }
  for (const r of rows) {
    const info = rowMatches.get(r.id);
    if (!info || info.kind === 'REPEATED_CONSMORPH') continue;
    const tok = info.matches[0];
    const is1A = info.kind === '1A_unique_triple_or_consmorph' || info.kind === '1A_unique_after_clean_anchors';
    let wonOver1B = false;
    if ((uniqueClaimCount.get(tok.index) || 0) > 1) {
      if (is1A && (unique1AClaimCount.get(tok.index) || 0) === 1) {
        wonOver1B = true;
      } else {
        rejected.push({ arPos: r.arPos, reason: (!is1A && (unique1AClaimCount.get(tok.index) || 0) === 1) ? 'DEFERRED_LOST_TO_EXACT_TRIPLE_1A' : 'DEFERRED_COMPETING_ARABIC_CLAIMS' });
        continue;
      }
    }
    if (isGreek && (/^RA\b/.test(tok.morph || '') || r.strongsId === 'G3588')) continue;

    const isContent = isContentWordMorph(isGreek, tok.morph);
    const isCopula = isCopulaOrAuxRow(r);

    if ((info.kind === '1A_unique_after_clean_anchors' || info.kind === '1B_unique_lexical_after_clean_anchors' || wonOver1B) && inAnyInvSpan(r.arPos, tok.index, invSpans)) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_BRACKET_IN_INVERSION_ZONE' });
      continue;
    }
    if ((wonOver1B || !isContent || isCopula || info.kind === '1B_unique_in_verse_lexical_content' || info.kind === '1B_unique_lexical_after_clean_anchors' || info.kind === '1A_unique_after_clean_anchors') && crossesAnyAnchor(r.arPos, tok.index, cleanAnchors, r.id)) {
      rejected.push({ arPos: r.arPos, reason: isCopula ? 'DEFERRED_COPULA_CROSSES_CLEAN_ANCHOR' : 'DEFERRED_CROSSES_CLEAN_ANCHOR' });
      continue;
    }
    if (isCopula && r.origPos && r.origPos > 0) {
      const lo = Math.min(r.origPos, tok.index), hi = Math.max(r.origPos, tok.index);
      if (tokens.some(t => t.index > lo && t.index < hi && isClauseBoundaryToken(isGreek, t))) {
        rejected.push({ arPos: r.arPos, reason: 'DEFERRED_COPULA_CROSSES_CLAUSE_BOUNDARY' });
        continue;
      }
    }
    if (tok.index === r.origPos) {
      inplaceUniqueAnchors.push({ id: r.id, arPos: r.arPos, minPos: tok.index, maxPos: tok.index });
      continue;
    }

    const g = checkContextualAndStemGuardsV129(r, tok, lang, vk, witnessIdx, stemIdx, isContent, lexArIdx);
    if (!g.ok) {
      rejected.push({ arPos: r.arPos, reason: g.reason });
      continue;
    }
    active.push({ row: r, tok, targetPos: tok.index, kind: info.kind, isContent, witnessCount: g.witnessCount, viaStem: g.viaStem, groupKey: null });
  }

  // 2) NEW (1D): Collect Whole-Verse Equal-Count (k-to-k) Monotonic ConsMorph Repeated Groups!
  //    Group all alerted REPEATED_CONSMORPH rows by (strongsId + non-clean-anchor matching token indices).
  //    If rows.length === freeToks.length >= 2 and NO member overlaps an anchor inversion span or crosses a clean anchor,
  //    map rows[0..k-1] -> freeToks[0..k-1] strictly monotonically and include them in the joint closed-set pruner!
  const k2kGroups = new Map();
  const tokenRepClaimCount = new Map();
  for (const r of rows) {
    const info = rowMatches.get(r.id);
    if (!info || info.kind !== 'REPEATED_CONSMORPH') continue;
    const freeToks = info.matches.filter(t => !cleanPosSet.has(t.index)).sort((a, b) => a.index - b.index);
    if (freeToks.length < 2) continue;
    const key = `${r.strongsId}|${freeToks.map(t => t.index).join(',')}`;
    if (!k2kGroups.has(key)) k2kGroups.set(key, { key, rows: [], toks: freeToks });
    k2kGroups.get(key).rows.push(r);
    for (const t of freeToks) tokenRepClaimCount.set(t.index, (tokenRepClaimCount.get(t.index) || 0) + 1);
  }

  const k2kMemberIds = new Set();
  for (const grp of k2kGroups.values()) {
    if (grp.rows.length !== grp.toks.length) continue;
    // Reject if any target token is also claimed by a DIFFERENT k2k group or a unique 1A/1B claim!
    if (grp.toks.some(t => (tokenRepClaimCount.get(t.index) || 0) > grp.rows.length || (uniqueClaimCount.get(t.index) || 0) > 0)) continue;
    grp.rows.sort((a, b) => a.arPos - b.arPos);

    let allOk = true;
    const members = [];
    for (let i = 0; i < grp.rows.length; i++) {
      const rw = grp.rows[i], tk = grp.toks[i];
      if (isGreek && (/^RA\b/.test(tk.morph || '') || rw.strongsId === 'G3588')) { allOk = false; break; }
      if (inAnyInvSpan(rw.arPos, tk.index, invSpans)) { allOk = false; break; }
      if (crossesAnyAnchor(rw.arPos, tk.index, cleanAnchors, rw.id)) { allOk = false; break; }
      if (isCopulaOrAuxRow(rw) && rw.origPos && rw.origPos > 0) {
        const lo = Math.min(rw.origPos, tk.index), hi = Math.max(rw.origPos, tk.index);
        if (tokens.some(t => t.index > lo && t.index < hi && isClauseBoundaryToken(isGreek, t))) { allOk = false; break; }
      }
      const isC = isContentWordMorph(isGreek, tk.morph);
      const g = checkContextualAndStemGuardsV129(rw, tk, lang, vk, witnessIdx, stemIdx, isC, lexArIdx);
      if (!g.ok) { allOk = false; break; }
      members.push({ row: rw, tok: tk, targetPos: tk.index, kind: '1D_whole_verse_k2k_repeated', isContent: isC, witnessCount: g.witnessCount, viaStem: g.viaStem, groupKey: grp.key });
    }
    if (!allOk) continue;
    // Only add to Slice 1 if at least one member actually moves (origPos !== targetPos)
    const movers = members.filter(m => m.targetPos !== m.row.origPos);
    if (movers.length === 0) continue;
    for (const m of movers) {
      k2kMemberIds.add(m.row.id);
      active.push(m);
    }
  }

  // 3) Coupled Bracketed Repeated (1C) helper
  function resolveCoupledRepeated(curActive) {
    const dynAnchors = [
      ...cleanAnchors,
      ...inplaceUniqueAnchors,
      ...curActive.filter(x => x.kind !== '1C_coupled_bracketed_repeated').map(x => ({ id: x.row.id, arPos: x.row.arPos, minPos: x.targetPos, maxPos: x.targetPos }))
    ].sort((a, b) => a.arPos - b.arPos);

    const dynInvSpans = [];
    for (let i = 0; i < dynAnchors.length; i++) {
      for (let j = i + 1; j < dynAnchors.length; j++) {
        if (dynAnchors[i].minPos > dynAnchors[j].maxPos) {
          dynInvSpans.push({ lo: dynAnchors[j].minPos, hi: dynAnchors[i].maxPos, arLo: dynAnchors[i].arPos, arHi: dynAnchors[j].arPos });
        }
      }
    }

    const groups = new Map();
    for (const r of rows) {
      if (k2kMemberIds.has(r.id)) continue;
      const info = rowMatches.get(r.id);
      if (!info || info.kind !== 'REPEATED_CONSMORPH') continue;
      let leftA = null, rightA = null;
      for (const a of dynAnchors) {
        if (a.arPos < r.arPos) leftA = a;
        else if (a.arPos > r.arPos && !rightA) { rightA = a; break; }
      }
      const lo = leftA ? leftA.maxPos : 0;
      const hi = rightA ? rightA.minPos : (tokens.length + 1);
      if (lo >= hi) continue;
      if (dynInvSpans.some(s => (r.arPos >= s.arLo && r.arPos <= s.arHi) || (lo < s.hi && hi > s.lo))) continue;
      const key = `${lo}|${hi}|${r.strongsId}|${r.origMorph || ''}`;
      if (!groups.has(key)) groups.set(key, { lo, hi, rows: [], matches: info.matches });
      groups.get(key).rows.push(r);
    }

    const repOut = [];
    for (const grp of groups.values()) {
      const inBr = grp.matches.filter(t => t.index > grp.lo && t.index < grp.hi).sort((a, b) => a.index - b.index);
      if (inBr.length !== grp.rows.length || inBr.length === 0) continue;
      grp.rows.sort((a, b) => a.arPos - b.arPos);
      let allOk = true;
      const members = [];
      for (let i = 0; i < grp.rows.length; i++) {
        const rw = grp.rows[i], tk = inBr[i];
        if (isGreek && (/^RA\b/.test(tk.morph || '') || rw.strongsId === 'G3588')) { allOk = false; break; }
        if (isCopulaOrAuxRow(rw) && rw.origPos && rw.origPos > 0) {
          const lo = Math.min(rw.origPos, tk.index), hi = Math.max(rw.origPos, tk.index);
          if (tokens.some(t => t.index > lo && t.index < hi && isClauseBoundaryToken(isGreek, t))) { allOk = false; break; }
        }
        const isC = isContentWordMorph(isGreek, tk.morph);
        const g = checkContextualAndStemGuardsV129(rw, tk, lang, vk, witnessIdx, stemIdx, isC, lexArIdx);
        if (!g.ok) { allOk = false; break; }
        members.push({ row: rw, tok: tk, targetPos: tk.index, kind: '1C_coupled_bracketed_repeated', isContent: isC, witnessCount: g.witnessCount, viaStem: g.viaStem, groupKey: null });
      }
      if (!allOk) continue;
      for (const m of members) if (m.targetPos !== m.row.origPos) repOut.push(m);
    }
    return repOut;
  }

  active = [...active, ...resolveCoupledRepeated(active)];

  // Joint Fixed-Point Pruning
  const initialOccupiedOnBase = new Set();
  for (const r of rows) for (const p of getRealOutsidePositions(r)) initialOccupiedOnBase.add(p);

  let changed = true;
  while (changed && active.length > 0) {
    changed = false;
    const validReps = resolveCoupledRepeated(active);
    const validRepMap = new Map(validReps.map(m => [m.row.id, m.targetPos]));

    const tCounts = new Map();
    for (const x of active) tCounts.set(x.targetPos, (tCounts.get(x.targetPos) || 0) + 1);

    const activeIds = new Set(active.map(x => x.row.id));
    // Include ALL non-active rows (including AR_SYNTACTIC rows with real WMS!) -> Gate 150!
    const outsideRows = rows.filter(r => !activeIds.has(r.id));
    const outsideOcc = new Set();
    for (const o of outsideRows) for (const p of getRealOutsidePositions(o)) outsideOcc.add(p);

    const otherActiveTargets = new Map();
    for (const x of active) otherActiveTargets.set(x.targetPos, x.row.id);

    const droppedGroupKeys = new Set();
    const keepMap = new Map();

    for (const x of active) {
      let ok = true;
      if (x.kind === '1C_coupled_bracketed_repeated') {
        if (validRepMap.get(x.row.id) !== x.targetPos) ok = false;
        else {
          const targetWasOccupied = initialOccupiedOnBase.has(x.targetPos);
          const oldSlotClaimed = x.row.origPos && otherActiveTargets.has(x.row.origPos) && otherActiveTargets.get(x.row.origPos) !== x.row.id;
          let cleanLeft = 0, cleanRight = Infinity;
          for (const a of cleanAnchors) {
            if (a.arPos < x.row.arPos && a.maxPos > cleanLeft) cleanLeft = a.maxPos;
            if (a.arPos > x.row.arPos && a.minPos < cleanRight) cleanRight = a.minPos;
          }
          const repInfo = rowMatches.get(x.row.id);
          const cleanBracketCount = (cleanLeft < cleanRight && repInfo)
            ? repInfo.matches.filter(t => t.index > cleanLeft && t.index < cleanRight).length
            : 99;
          const neededActiveAnchor = cleanBracketCount !== 1;
          if (!targetWasOccupied && !oldSlotClaimed && !neededActiveAnchor) ok = false;
        }
      }
      if (ok && (tCounts.get(x.targetPos) || 0) > 1) ok = false;
      if (ok && outsideOcc.has(x.targetPos)) ok = false;

      // 1C coupled repeated members MUST be strictly monotonic with ALL outside rows & ALL active rows.
      // 1A/1D function words & whole-verse k-to-k repeated members MUST be strictly monotonic with
      // ALL clean anchors & ALL active rows (and NEVER collide with any outside row or AR_SYNTACTIC
      // real WMS — checked above via outsideOcc!).
      if (ok && x.kind === '1C_coupled_bracketed_repeated') {
        let crosses = false;
        for (const o of outsideRows) {
          const ps = getRealOutsidePositions(o);
          if (!ps.length) continue;
          if ((o.arPos < x.row.arPos && ps[ps.length - 1] >= x.targetPos) || (o.arPos > x.row.arPos && ps[0] <= x.targetPos)) {
            crosses = true; break;
          }
        }
        if (!crosses) {
          for (const y of active) {
            if (y.row.id === x.row.id) continue;
            if ((y.row.arPos < x.row.arPos && y.targetPos >= x.targetPos) || (y.row.arPos > x.row.arPos && y.targetPos <= x.targetPos)) {
              crosses = true; break;
            }
          }
        }
        if (crosses) ok = false;
      } else if (ok && (!x.isContent || x.kind === '1D_whole_verse_k2k_repeated')) {
        let crosses = crossesAnyAnchor(x.row.arPos, x.targetPos, cleanAnchors, x.row.id);
        if (!crosses) {
          for (const y of active) {
            if (y.row.id === x.row.id) continue;
            if ((y.row.arPos < x.row.arPos && y.targetPos >= x.targetPos) || (y.row.arPos > x.row.arPos && y.targetPos <= x.targetPos)) {
              crosses = true; break;
            }
          }
        }
        if (crosses) ok = false;
      }

      if (!ok) {
        changed = true;
      } else {
        keepMap.set(x.row.id, x);
      }
    }

    const next = [];
    for (const x of active) {
      if (!keepMap.has(x.row.id)) continue;
      next.push(x);
    }

    // Check coupling for surviving 1D groups
    const byG = new Map();
    for (const x of next) {
      if (x.groupKey) {
        if (!byG.has(x.groupKey)) byG.set(x.groupKey, []);
        byG.get(x.groupKey).push(x);
      }
    }
    const standaloneG = new Set();
    for (const [gk, members] of byG.entries()) {
      const gIds = new Set(members.map(m => m.row.id));
      const coupled = members.some(m =>
        initialOccupiedOnBase.has(m.targetPos) ||
        (m.row.origPos && otherActiveTargets.has(m.row.origPos) && !gIds.has(otherActiveTargets.get(m.row.origPos)))
      );
      if (!coupled) {
        standaloneG.add(gk);
        changed = true;
      }
    }
    active = standaloneG.size > 0 ? next.filter(x => !x.groupKey || !standaloneG.has(x.groupKey)) : next;
  }

  if (active.length === 0) return { moves: [], rejected, reason: 'NONE' };

  const moves = [];
  const verseSetId = `${vk}#S1`;
  for (const x of active) {
    const rec = buildRowDiffRecordV129({
      slice: 'slice1_joint_k2k_closed_sets',
      subSlice: x.kind,
      verseSetId,
      verseSetSize: active.length,
      r: x.row,
      tok: x.tok,
      targetPos: x.targetPos,
      targetLocator: mkLoc(x.targetPos),
      lang,
      isGreek,
      witnessCount: x.witnessCount,
      viaStem: x.viaStem,
      allowMorphRawUpdate: x.kind === '1B_unique_in_verse_lexical_content' || x.kind === '1B_unique_lexical_after_clean_anchors'
    });
    if (!rec) return { moves: [], rejected, reason: 'DEFERRED_RECORD_BUILD_ABORT' };
    moves.push(rec);
  }
  return { moves, rejected, reason: 'ACCEPTED' };
}

/**
 * Pure, testable verse evaluator for Slice 2 (`Engine v1.29`):
 * Standalone Repeated Words (`2A` bracketed 1-to-1, `2B` bracketed k-to-k, & NEW `2C` whole-verse k-to-k free)!
 */
function evaluateVerseV129Slice2Repeated({
  book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx, stemIdx, lexArIdx, excludeRowIds, reservedTargetPositions
}) {
  const vk = `${book}:${ch}:${vs}`;
  if (isProtected) return { moves: [], rejected: [], reason: 'DEFERRED_PROTECTED_VERSE' };
  if (!tokens || !tokens.length) return { moves: [], rejected: [], reason: 'DEFERRED_NO_SOURCE_TOKENS' };
  if (!witnessIdx || !witnessIdx.pairCount) return { moves: [], rejected: [], reason: 'DEFERRED_MISSING_WITNESS_INDEX' };

  const isGreek = lang === 'greek';
  const expectedMorphSource = isGreek ? 'morphgnt_sblgnt' : 'oshb_wlc';
  const expectedEdPrefix = isGreek ? 'SBLGNT:' : 'OSHB:';
  const mkLoc = (pos) => isGreek ? `SBLGNT:B${book}.C${ch}.V${vs}.w${pos}` : `OSHB:B${book}.C${bhsCh}.V${bhsVs}.w${pos}`;

  const { cleanAnchors, invSpans } = buildCleanAnchorsAndInvSpans(rows);
  const cleanPosSet = new Set();
  for (const a of cleanAnchors) for (let p = a.minPos; p <= a.maxPos; p++) cleanPosSet.add(p);

  const allOccupied = new Set(reservedTargetPositions || []);
  for (const r of rows) for (const p of getRealOutsidePositions(r)) allOccupied.add(p);

  const rejected = [];
  const candidates = [];
  const claimedInS2 = new Set();

  // Pass A: Bracketed 1-to-1 and k-to-k (identical to v1.28.2 Slice 2 with v1.29 stemmer)
  const bracketGroups = new Map();
  for (const r of rows) {
    if (!r.st || r.st.overall) continue;
    if (excludeRowIds && excludeRowIds.has(r.id)) continue;
    if (r.morphPos === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'))) continue;
    if ((r.locator && r.locator.startsWith('TR:')) || r.morphSource === 'morphgnt_tr' || r.verifiedSource === 'morphgnt_tr') continue;
    if ((r.morphSource && r.morphSource !== expectedMorphSource) || (r.verifiedSource && r.verifiedSource !== expectedMorphSource)) continue;
    if (r.locator && !r.locator.startsWith(expectedEdPrefix) && /^(OSHB|SBLGNT|TR):/.test(r.locator)) continue;
    if (r.relType === 'compound_phrase') continue;
    const wms = r.wms || [];
    if (wms.length !== 1 || wms[0].role !== 'primary' || wms[0].strongsId !== r.strongsId) continue;
    if (!r.strongsId) continue;

    const matchingToks = tokens.filter(t => !(!isGreek && findOshbCompoundSpanAt(tokens, t.index)) && checkTokenMatchWithConsonantalSurface(r, t, isGreek).consMorph);
    if (matchingToks.length < 2) continue;

    let leftA = null, rightA = null;
    for (const a of cleanAnchors) {
      if (a.arPos < r.arPos) leftA = a;
      else if (a.arPos > r.arPos && !rightA) { rightA = a; break; }
    }
    if (leftA && cleanAnchors.some(a => a.arPos < leftA.arPos && a.minPos > leftA.maxPos)) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_BRACKET_LEFT_ANCHOR_INVERSION' }); continue;
    }
    if (rightA && cleanAnchors.some(a => a.arPos > rightA.arPos && a.maxPos < rightA.minPos)) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_BRACKET_RIGHT_ANCHOR_INVERSION' }); continue;
    }
    if (invSpans.some(s => r.arPos >= s.arLo && r.arPos <= s.arHi)) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_BRACKET_IN_INVERSION_ZONE' }); continue;
    }
    const lo = leftA ? leftA.maxPos : 0;
    const hi = rightA ? rightA.minPos : (tokens.length + 1);
    if (lo >= hi) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_INVERTED_OR_EMPTY_BRACKET' }); continue; }
    if (invSpans.some(s => lo < s.hi && hi > s.lo)) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_BRACKET_IN_INVERSION_ZONE' }); continue; }

    if (rightA && isGreek && rightA.arPos === r.arPos + 1) {
      const rightRow = rows.find(x => x.id === rightA.id);
      if (rightRow && rightRow.origMorph && /^(?:A-|RD)(?:\s|$)/.test(rightRow.origMorph)) {
        rejected.push({ arPos: r.arPos, reason: 'DEFERRED_GREEK_ADJECTIVE_RIGHT_ANCHOR_INVERSION' }); continue;
      }
    }
    const gKey = `${lo}|${hi}|${r.strongsId}|${r.origMorph || ''}`;
    if (!bracketGroups.has(gKey)) bracketGroups.set(gKey, { lo, hi, arLo: leftA ? leftA.arPos : 0, arHi: rightA ? rightA.arPos : Infinity, strongsId: r.strongsId, rows: [], matchingToks });
    bracketGroups.get(gKey).rows.push(r);
  }

  for (const grp of bracketGroups.values()) {
    const grpIds = new Set(grp.rows.map(r => r.id));
    // Reject if another non-clean row with the SAME strongsId sits inside the same Arabic bracket (arLo, arHi) outside grp.rows!
    const hasUnclaimedSameStrongs = rows.some(x =>
      !grpIds.has(x.id) && (!x.st || !x.st.overall) && x.strongsId === grp.strongsId &&
      x.arPos > grp.arLo && x.arPos < grp.arHi
    );
    if (hasUnclaimedSameStrongs) continue;
    const inBr = grp.matchingToks.filter(t => t.index > grp.lo && t.index < grp.hi).sort((a, b) => a.index - b.index);
    if (inBr.length !== grp.rows.length || inBr.length === 0) continue;
    grp.rows.sort((a, b) => a.arPos - b.arPos);
    const groupOldSlots = new Set(grp.rows.map(r => r.origPos).filter(Boolean));

    let allOk = true;
    const grpMembers = [];
    for (let i = 0; i < grp.rows.length; i++) {
      const rw = grp.rows[i], tk = inBr[i];
      if (isGreek && (/^RA\b/.test(tk.morph || '') || rw.strongsId === 'G3588')) { allOk = false; break; }
      if (allOccupied.has(tk.index) && !groupOldSlots.has(tk.index)) { allOk = false; break; }
      if (isCopulaOrAuxRow(rw) && rw.origPos && rw.origPos > 0) {
        const lo = Math.min(rw.origPos, tk.index), hi = Math.max(rw.origPos, tk.index);
        if (tokens.some(t => t.index > lo && t.index < hi && isClauseBoundaryToken(isGreek, t))) { allOk = false; break; }
      }
      const isC = isContentWordMorph(isGreek, tk.morph);
      const g = checkContextualAndStemGuardsV129(rw, tk, lang, vk, witnessIdx, stemIdx, isC, lexArIdx);
      if (!g.ok) { allOk = false; break; }
      grpMembers.push({ rw, tk, witnessCount: g.witnessCount, viaStem: g.viaStem, subSlice: grp.rows.length === 1 ? '2A_bracketed_1to1' : `2B_bracketed_${grp.rows.length}to${grp.rows.length}` });
    }
    if (!allOk) continue;
    for (const m of grpMembers) {
      if (m.tk.index !== m.rw.origPos) {
        candidates.push(m);
        claimedInS2.add(m.rw.id);
      }
    }
  }

  // Pass B (NEW 2C): Whole-Verse Equal-Count k-to-k Free Standalone Repeated Groups!
  const k2kGroups = new Map();
  const tokenRepClaimCount = new Map();
  for (const r of rows) {
    if (!r.st || r.st.overall) continue;
    if (claimedInS2.has(r.id) || (excludeRowIds && excludeRowIds.has(r.id))) continue;
    if (r.morphPos === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'))) continue;
    if ((r.locator && r.locator.startsWith('TR:')) || r.morphSource === 'morphgnt_tr' || r.verifiedSource === 'morphgnt_tr') continue;
    if ((r.morphSource && r.morphSource !== expectedMorphSource) || (r.verifiedSource && r.verifiedSource !== expectedMorphSource)) continue;
    if (r.locator && !r.locator.startsWith(expectedEdPrefix) && /^(OSHB|SBLGNT|TR):/.test(r.locator)) continue;
    if (r.relType === 'compound_phrase') continue;
    const wms = r.wms || [];
    if (wms.length !== 1 || wms[0].role !== 'primary' || wms[0].strongsId !== r.strongsId) continue;
    if (!r.strongsId) continue;

    const freeToks = tokens
      .filter(t => !(!isGreek && findOshbCompoundSpanAt(tokens, t.index)) && checkTokenMatchWithConsonantalSurface(r, t, isGreek).consMorph && !cleanPosSet.has(t.index))
      .sort((a, b) => a.index - b.index);
    if (freeToks.length < 2) continue;

    const key = `${r.strongsId}|${freeToks.map(t => t.index).join(',')}`;
    if (!k2kGroups.has(key)) k2kGroups.set(key, { rows: [], toks: freeToks });
    k2kGroups.get(key).rows.push(r);
    for (const t of freeToks) tokenRepClaimCount.set(t.index, (tokenRepClaimCount.get(t.index) || 0) + 1);
  }

  for (const grp of k2kGroups.values()) {
    if (grp.rows.length !== grp.toks.length) continue;
    if (grp.toks.some(t => (tokenRepClaimCount.get(t.index) || 0) > grp.rows.length)) continue;
    grp.rows.sort((a, b) => a.arPos - b.arPos);
    const groupOldSlots = new Set(grp.rows.map(r => r.origPos).filter(Boolean));
    let allOk = true;
    const members = [];
    for (let i = 0; i < grp.rows.length; i++) {
      const rw = grp.rows[i], tk = grp.toks[i];
      if (isGreek && (/^RA\b/.test(tk.morph || '') || rw.strongsId === 'G3588')) { allOk = false; break; }
      if (inAnyInvSpan(rw.arPos, tk.index, invSpans) || crossesAnyAnchor(rw.arPos, tk.index, cleanAnchors, rw.id)) { allOk = false; break; }
      if (allOccupied.has(tk.index) && !groupOldSlots.has(tk.index)) { allOk = false; break; }
      if (isCopulaOrAuxRow(rw) && rw.origPos && rw.origPos > 0) {
        const lo = Math.min(rw.origPos, tk.index), hi = Math.max(rw.origPos, tk.index);
        if (tokens.some(t => t.index > lo && t.index < hi && isClauseBoundaryToken(isGreek, t))) { allOk = false; break; }
      }
      const isC = isContentWordMorph(isGreek, tk.morph);
      const g = checkContextualAndStemGuardsV129(rw, tk, lang, vk, witnessIdx, stemIdx, isC, lexArIdx);
      if (!g.ok) { allOk = false; break; }
      members.push({ rw, tk, witnessCount: g.witnessCount, viaStem: g.viaStem, subSlice: `2C_whole_verse_${grp.rows.length}to${grp.rows.length}` });
    }
    if (!allOk) continue;
    for (const m of members) if (m.tk.index !== m.rw.origPos) candidates.push(m);
  }

  // Filter competing targets & internal crossings
  const targetCount = new Map();
  for (const c of candidates) targetCount.set(c.tk.index, (targetCount.get(c.tk.index) || 0) + 1);
  const candIds = new Set(candidates.map(c => c.rw.id));
  const outsideRows = rows.filter(r => !candIds.has(r.id));

  const valid = [];
  for (const c of candidates) {
    if ((targetCount.get(c.tk.index) || 0) > 1) continue;
    let crosses = false;
    for (const other of candidates) {
      if (other.rw.id === c.rw.id) continue;
      if ((other.rw.arPos < c.rw.arPos && other.tk.index >= c.tk.index) || (other.rw.arPos > c.rw.arPos && other.tk.index <= c.tk.index)) {
        crosses = true; break;
      }
    }
    if (!crosses && !c.subSlice.startsWith('2C_')) {
      for (const o of outsideRows) {
        const ps = getRealOutsidePositions(o);
        if (!ps.length) continue;
        if ((o.arPos < c.rw.arPos && ps[ps.length - 1] >= c.tk.index) || (o.arPos > c.rw.arPos && ps[0] <= c.tk.index)) {
          crosses = true; break;
        }
      }
    }
    if (!crosses) valid.push(c);
  }

  const moves = [];
  const verseSetId = `${vk}#S2`;
  for (const c of valid) {
    const rec = buildRowDiffRecordV129({
      slice: 'slice2_standalone_k2k_and_bracketed_repeated',
      subSlice: c.subSlice,
      verseSetId,
      verseSetSize: valid.length,
      r: c.rw,
      tok: c.tk,
      targetPos: c.tk.index,
      targetLocator: mkLoc(c.tk.index),
      lang,
      isGreek,
      witnessCount: c.witnessCount,
      viaStem: c.viaStem,
      allowMorphRawUpdate: false
    });
    if (rec) moves.push(rec);
  }
  for (const m of moves) m.verseSetSize = moves.length;
  return { moves, rejected, reason: moves.length > 0 ? 'ACCEPTED' : 'NONE' };
}

/**
 * Pure, testable verse evaluator for Slice 3 (`Engine v1.29`):
 * Expanded Verified-Position Completion (0 position moves):
 *   - 3A: Derived morph (`1101`, mEq=1)
 *   - 3B: Surface & canonical lemma (`1011`, mEq=1, cEq=1)
 *   - 3C (NEW): Strictly-NULL `orig_morphology` completion on consonantal-identical verified links
 *               (`1101`/`1001`/`1100`/`1000` where `orig_morphology IS NULL` & `cEq=1`!)
 *   - 3D: Verified canonical locator & wms[0] sync (`1110`, mEq=1)
 */
function evaluateVerseV129Slice3Completion({
  book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx, stemIdx, lexArIdx, excludeRowIds, reservedTargetPositions
}) {
  const vk = `${book}:${ch}:${vs}`;
  if (isProtected || !tokens || !tokens.length || !witnessIdx) return { records: [], rejected: [] };

  const isGreek = lang === 'greek';
  const expectedMorphSource = isGreek ? 'morphgnt_sblgnt' : 'oshb_wlc';
  const oshbOsis = isGreek ? null : `${OT_BOOK_MAP[book]}.${bhsCh}.${bhsVs}`;
  const mkLoc = (pos) => isGreek ? `SBLGNT:B${book}.C${ch}.V${vs}.w${pos}` : `OSHB:B${book}.C${bhsCh}.V${bhsVs}.w${pos}`;

  const { cleanAnchors } = buildCleanAnchorsAndInvSpans(rows);
  const posClaimers = new Map();
  for (const r of rows) {
    for (const p of getRealOutsidePositions(r)) posClaimers.set(p, (posClaimers.get(p) || 0) + 1);
  }
  const reserved = new Set(reservedTargetPositions || []);

  const records = [];
  const rejected = [];

  for (const r of rows) {
    if (!r.st || r.st.overall || !r.st.lexical) continue;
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
    if (!tok) continue;
    if (!isGreek && findOshbCompoundSpanAt(tokens, tok.index)) continue;
    if (isGreek && (/^RA\b/.test(tok.morph || '') || r.strongsId === 'G3588')) continue;

    if (crossesAnyAnchor(r.arPos, r.origPos, cleanAnchors, r.id)) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_CROSSES_CLEAN_ANCHOR' });
      continue;
    }

    const cEq = isGreek
      ? Boolean(r.origSurface && tok.surfaceClean && r.origSurface.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase() === tok.surfaceClean.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase())
      : Boolean(r.origSurface && tok.text && stripHebrewDiacritics(r.origSurface) === stripHebrewDiacritics(tok.text));

    const sameStrongs = tokens.filter(t =>
      isGreek ? (t.lemma && greekStrongsMatchesLemma(r.strongsId, t.lemma)) : (t.lemma && verifyHebrewStrongsAgainstLemma(r.strongsId, t.lemma, r.origMorph || t.morph))
    );
    if (sameStrongs.length > 1) {
      const cleanPosSet = new Set();
      for (const a of cleanAnchors) for (let p = a.minPos; p <= a.maxPos; p++) cleanPosSet.add(p);
      if (sameStrongs.some(t => t.index !== r.origPos && !cleanPosSet.has(t.index))) {
        // Engine v1.30: Bracket-Unique OR Unique-(Strongs, Consonants) Repeated-Strongs Allowance
        let leftMax = 0, rightMin = tokens.length + 1;
        for (const a of cleanAnchors) {
          if (a.arPos < r.arPos && a.maxPos > leftMax) leftMax = a.maxPos;
          if (a.arPos > r.arPos && a.minPos < rightMin) rightMin = a.minPos;
        }
        const insideBracket = sameStrongs.filter(t => t.index > leftMax && t.index < rightMin);
        const bracketUnique = (leftMax > 0 || rightMin <= tokens.length) &&
          r.origPos > leftMax && r.origPos < rightMin &&
          insideBracket.length === 1 && insideBracket[0].index === r.origPos;
        const sameCons = cEq ? sameStrongs.filter(t => isGreek
          ? Boolean(t.surfaceClean && r.origSurface.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase() === t.surfaceClean.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase())
          : Boolean(t.text && stripHebrewDiacritics(r.origSurface) === stripHebrewDiacritics(t.text))
        ) : [];
        const uniqueConsInVerse = cEq && sameCons.length === 1 && sameCons[0].index === r.origPos;
        if (!bracketUnique && !uniqueConsInVerse) {
          rejected.push({ arPos: r.arPos, reason: 'DEFERRED_REPEATED_STRONGS_IN_VERSE' });
          continue;
        }
      }
    }

    const mask = `${r.st.lexical ? 1 : 0}${r.st.lemmaSurface ? 1 : 0}${r.st.morphology ? 1 : 0}${r.st.sourceLocator ? 1 : 0}`;

    // Check locator validity (standard or verified 5-field legacy)
    const checkLocId = () => {
      if (!validateOldLocatorIdentity(r, { book, ch, vs, bhsCh, bhsVs, isGreek })) return true;
      if (!isGreek && r.locator) {
        const mLeg = r.locator.match(/^([A-Za-z0-9]+)\.(\d+)\.(\d+)#ar(\d+)->orig#(\d+)\s+\((H\d+)(?:,\s*([^)]+))?\)$/);
        if (mLeg) {
          const [, legBk, legC, legV, legAr, legOrig, legSid, legMorph] = mLeg;
          if (
            legBk === OT_BOOK_MAP[book] &&
            ((+legC === ch && +legV === vs) || (+legC === bhsCh && +legV === bhsVs)) &&
            +legAr === r.arPos && +legOrig === r.origPos && legSid === r.strongsId &&
            (!r.origMorph || (legMorph && legMorph.trim() === r.origMorph))
          ) return true;
        }
      }
      return false;
    };

    if ((mask === '1101' || mask === '1011' || mask === '1001') && r.origMorph && r.origMorph === tok.morph && cEq) {
      if (validateOldLocatorIdentity(r, { book, ch, vs, bhsCh, bhsVs, isGreek })) continue;
      if ((tok.morph && /(?:^|\/)Sd(?:$|\/)/.test(tok.morph)) || normNull(r.morphCase) === 'directional') {
        if (!r.st.morphology) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_DIRECTIONAL_HE' }); continue; }
      }
      if (isGreek && r.morphPos === 'proper_noun' && !r.st.morphology) continue;

      const isC = isContentWordMorph(isGreek, tok.morph);
      const g = checkContextualAndStemGuardsV129(r, tok, lang, vk, witnessIdx, stemIdx, isC, lexArIdx);
      if (!g.ok) { rejected.push({ arPos: r.arPos, reason: g.reason }); continue; }

      const subSlice = mask === '1101' ? '3A_derived_morph' : (mask === '1011' ? '3B_surface_and_lemma' : '3C_combined_surface_and_morph');
      const rec = buildRowDiffRecordV129({
        slice: 'slice3_verified_position_completion', subSlice, verseSetId: `${r.id}#S3`, verseSetSize: 1,
        r, tok, targetPos: r.origPos, targetLocator: r.locator, lang, isGreek,
        witnessCount: g.witnessCount, viaStem: g.viaStem, allowMorphRawUpdate: false
      });
      if (rec) records.push(rec);
    } else if ((mask === '1101' || mask === '1001' || mask === '1100' || mask === '1000') && !r.origMorph && cEq && tok.morph) {
      // NEW 3C: Strictly-NULL orig_morphology completion on consonantal-identical verified links!
      if (!checkLocId()) continue;
      if (!isGreek && !verifyHebrewStrongsAgainstLemma(r.strongsId, tok.lemma, tok.morph)) continue;
      if ((tok.morph && /(?:^|\/)Sd(?:$|\/)/.test(tok.morph)) || normNull(r.morphCase) === 'directional') {
        rejected.push({ arPos: r.arPos, reason: 'DEFERRED_DIRECTIONAL_HE' }); continue;
      }
      if (isGreek && r.morphPos === 'proper_noun') continue;

      const isC = isContentWordMorph(isGreek, tok.morph);
      const g = checkContextualAndStemGuardsV129(r, tok, lang, vk, witnessIdx, stemIdx, isC, lexArIdx);
      if (!g.ok) { rejected.push({ arPos: r.arPos, reason: g.reason }); continue; }

      const targetLoc = (mask === '1100' || mask === '1000') ? mkLoc(r.origPos) : r.locator;
      if (mask === '1100' || mask === '1000') {
        const lr = validateCanonicalLocator({ locator: targetLoc, isSyntactic: false, lang, book, ch, vs, oshbOsis, arPos: r.arPos, origPos: r.origPos, morphSource: r.morphSource, tokenCount: tokens.length });
        if (!lr.ok) continue;
      }
      const rec = buildRowDiffRecordV129({
        slice: 'slice3_verified_position_completion', subSlice: '3C_null_morph_consonantal_completion', verseSetId: `${r.id}#S3`, verseSetSize: 1,
        r, tok, targetPos: r.origPos, targetLocator: targetLoc, lang, isGreek,
        witnessCount: g.witnessCount, viaStem: g.viaStem, allowMorphRawUpdate: true
      });
      if (rec) records.push(rec);
    } else if (mask === '1110' && r.origMorph && r.origMorph === tok.morph && cEq) {
      if (!checkLocId()) continue;
      const isC = isContentWordMorph(isGreek, tok.morph);
      const g = checkContextualAndStemGuardsV129(r, tok, lang, vk, witnessIdx, stemIdx, isC, lexArIdx);
      if (!g.ok) continue;
      const newLoc = mkLoc(r.origPos);
      const lrCheck = validateCanonicalLocator({
        locator: newLoc, isSyntactic: false, lang, book, ch, vs, oshbOsis, arPos: r.arPos, origPos: r.origPos, morphSource: r.morphSource, tokenCount: tokens.length
      });
      if (!lrCheck.ok) continue;
      const rec = buildRowDiffRecordV129({
        slice: 'slice3_verified_position_completion', subSlice: '3D_canonical_locator_and_wms_sync', verseSetId: `${r.id}#S3`, verseSetSize: 1,
        r, tok, targetPos: r.origPos, targetLocator: newLoc, lang, isGreek,
        witnessCount: g.witnessCount, viaStem: g.viaStem, allowMorphRawUpdate: false
      });
      if (rec) records.push(rec);
    }
  }
  return { records, rejected };
}

/**
 * Engine v1.30 — Slice 4 (`slice4_lemma_as_surface_verified_completion`):
 * Verified-position completion (0 position moves, strictly disjoint from Slices 1, 2, 3)
 * for `1011` (`origMorph === tok.morph`) and `1001` (`origMorph IS NULL`) rows where the
 * dictionary lemma was stored as `orig_surface` (`r.origSurface === r.origWord`), strictly guarded by:
 *   - Unique position claim (`posClaimers === 1`, not reserved), single primary WMS matching `strongs_id`
 *   - `r.origSurface === r.origWord` (exact lemma-as-surface artifact)
 *   - Never overwriting any non-null `orig_morphology`
 *   - Prefix-only preposition guard (`H4480` / `H900x` / prep on compound `HR/N*`, `HC/R/D*`, etc.)
 *   - Unique or clean-anchor bracket-unique occurrence of `strongs_id` with `crossesAnyAnchor === false`
 *   - Full contextual guards + independent outside-verse/lexicon/proper-noun/cognate witness.
 */
function evaluateVerseV130Slice4LemmaAsSurface({
  book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx, stemIdx, lexArIdx,
  excludeRowIds, reservedTargetPositions
}) {
  if (isProtected) return { records: [], rejected: [] };
  const isGreek = lang === 'greek';
  const vk = `${book}:${ch}:${vs}`;
  const expectedMorphSource = isGreek ? 'morphgnt_sblgnt' : 'oshb_wlc';

  const cleanAnchors = [];
  const posClaimers = new Map();
  for (const r of rows) {
    const posList = getRealOutsidePositions(r);
    for (const p of posList) posClaimers.set(p, (posClaimers.get(p) || 0) + 1);
    if (r.st && r.st.overall && posList.length > 0) {
      cleanAnchors.push({ id: r.id, arPos: r.arPos, minPos: posList[0], maxPos: posList[posList.length - 1] });
    }
  }
  const reserved = new Set(reservedTargetPositions || []);
  const records = [];
  const rejected = [];

  for (const r of rows) {
    if (!r.st || r.st.overall || !r.st.lexical || r.st.lemmaSurface) continue;
    if (excludeRowIds && excludeRowIds.has(r.id)) continue;
    if (r.morphPos === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'))) continue;
    if ((r.locator && r.locator.startsWith('TR:')) || r.morphSource === 'morphgnt_tr' || r.verifiedSource === 'morphgnt_tr') continue;
    if ((r.morphSource && r.morphSource !== expectedMorphSource) || (r.verifiedSource && r.verifiedSource !== expectedMorphSource)) continue;
    if (r.relType === 'compound_phrase') continue;
    const wms = r.wms || [];
    if (wms.length !== 1 || wms[0].role !== 'primary' || wms[0].strongsId !== r.strongsId) continue;
    if (!r.origPos || r.origPos <= 0 || r.origPos > tokens.length) continue;
    if ((posClaimers.get(r.origPos) || 0) !== 1 || reserved.has(r.origPos)) continue;
    if (!r.origSurface || !r.origWord) continue;
    const isLemmaAsSurface = r.origSurface === r.origWord ||
      (!isGreek && stripHebrewDiacritics(r.origSurface) !== '' && stripHebrewDiacritics(r.origSurface) === stripHebrewDiacritics(r.origWord));
    if (!isLemmaAsSurface) continue;

    const tok = tokens.find(t => t.index === r.origPos);
    if (!tok || !tok.morph) continue;
    if (!isGreek && findOshbCompoundSpanAt(tokens, tok.index)) continue;
    if (isGreek && (/^RA\b/.test(tok.morph || '') || r.strongsId === 'G3588')) continue;

    const mask = `${r.st.lexical ? 1 : 0}${r.st.lemmaSurface ? 1 : 0}${r.st.morphology ? 1 : 0}${r.st.sourceLocator ? 1 : 0}`;
    const is1011 = mask === '1011' && r.origMorph && r.origMorph === tok.morph;
    const is1001NullMorph = mask === '1001' && !r.origMorph;
    const is1000NullMorph = mask === '1000' && !r.origMorph;
    if (!is1011 && !is1001NullMorph && !is1000NullMorph) continue;

    const oshbOsis = !isGreek ? `${OT_BOOK_MAP[book]}.${bhsCh}.${bhsVs}` : null;
    const mkLoc = (p) => isGreek ? `SBLGNT:B${book}.C${ch}.V${vs}.w${p}` : `OSHB:B${book}.C${bhsCh}.V${bhsVs}.w${p}`;
    if (is1000NullMorph) {
      let locOk = !validateOldLocatorIdentity(r, { book, ch, vs, bhsCh, bhsVs, isGreek });
      if (!locOk && !isGreek && r.locator) {
        const mLeg = r.locator.match(/^([A-Za-z0-9]+)\.(\d+)\.(\d+)#ar(\d+)->orig#(\d+)\s+\((H\d+)(?:,\s*([^)]+))?\)$/);
        if (mLeg) {
          const [, legBk, legC, legV, legAr, legOrig, legSid] = mLeg;
          if (legBk === OT_BOOK_MAP[book] && ((+legC === ch && +legV === vs) || (+legC === bhsCh && +legV === bhsVs)) && +legAr === r.arPos && +legOrig === r.origPos && legSid === r.strongsId) locOk = true;
        }
      }
      if (!locOk) continue;
      const lr = validateCanonicalLocator({ locator: mkLoc(r.origPos), isSyntactic: false, lang, book, ch, vs, oshbOsis, arPos: r.arPos, origPos: r.origPos, morphSource: r.morphSource, tokenCount: tokens.length });
      if (!lr.ok) continue;
    } else {
      if (validateOldLocatorIdentity(r, { book, ch, vs, bhsCh, bhsVs, isGreek })) continue;
    }

    if (!isGreek && !verifyHebrewStrongsAgainstLemma(r.strongsId, tok.lemma, tok.morph)) continue;
    if (isGreek && !(tok.lemma && greekStrongsMatchesLemma(r.strongsId, tok.lemma))) continue;

    if ((tok.morph && /(?:^|\/)Sd(?:$|\/)/.test(tok.morph)) || normNull(r.morphCase) === 'directional') {
      if (!r.st.morphology) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_DIRECTIONAL_HE' }); continue; }
    }
    if (isGreek && r.morphPos === 'proper_noun' && !r.st.morphology) continue;

    if (crossesAnyAnchor(r.arPos, r.origPos, cleanAnchors, r.id)) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_CROSSES_CLEAN_ANCHOR' });
      continue;
    }

    const sameStrongs = tokens.filter(t =>
      isGreek ? (t.lemma && greekStrongsMatchesLemma(r.strongsId, t.lemma)) : (t.lemma && verifyHebrewStrongsAgainstLemma(r.strongsId, t.lemma, tok.morph))
    );
    if (sameStrongs.length > 1) {
      const cleanPosSet = new Set();
      for (const a of cleanAnchors) for (let p = a.minPos; p <= a.maxPos; p++) cleanPosSet.add(p);
      if (sameStrongs.some(t => t.index !== r.origPos && !cleanPosSet.has(t.index))) {
        let leftMax = 0, rightMin = tokens.length + 1;
        for (const a of cleanAnchors) {
          if (a.arPos < r.arPos && a.maxPos > leftMax) leftMax = a.maxPos;
          if (a.arPos > r.arPos && a.minPos < rightMin) rightMin = a.minPos;
        }
        const insideBracket = sameStrongs.filter(t => t.index > leftMax && t.index < rightMin);
        const bracketUnique = (leftMax > 0 || rightMin <= tokens.length) &&
          r.origPos > leftMax && r.origPos < rightMin &&
          insideBracket.length === 1 && insideBracket[0].index === r.origPos;
        const sameMorph = is1011 ? sameStrongs.filter(t => t.morph === r.origMorph) : [];
        const uniqueMorphInVerse = is1011 && sameMorph.length === 1 && sameMorph[0].index === r.origPos;
        if (!bracketUnique && !uniqueMorphInVerse) {
          rejected.push({ arPos: r.arPos, reason: 'DEFERRED_REPEATED_STRONGS_IN_VERSE' });
          continue;
        }
      }
    }

    const isC = isContentWordMorph(isGreek, tok.morph);
    const g = checkContextualAndStemGuardsV129(r, tok, lang, vk, witnessIdx, stemIdx, isC, lexArIdx);
    if (!g.ok) { rejected.push({ arPos: r.arPos, reason: g.reason }); continue; }

    const rec = buildRowDiffRecordV129({
      slice: 'slice4_lemma_as_surface_verified_completion',
      subSlice: is1011 ? '4A_1011_lemma_as_surface_morph_eq' : (is1001NullMorph ? '4B_1001_lemma_as_surface_null_morph' : '4C_1000_lemma_as_surface_null_morph_loc'),
      verseSetId: `${r.id}#S4`,
      verseSetSize: 1,
      r, tok, targetPos: r.origPos, targetLocator: is1000NullMorph ? mkLoc(r.origPos) : r.locator, lang, isGreek,
      witnessCount: g.witnessCount, viaStem: g.viaStem,
      allowMorphRawUpdate: is1001NullMorph || is1000NullMorph
    });
    if (rec) records.push(rec);
  }
  return { records, rejected };
}

function runIsolatedV130() {
  const t0 = Date.now();
  const sqlitePath = (process.platform === 'win32' && fs.existsSync(path.join(ROOT, 'sqlite_dist/sqlite3.exe')))
    ? path.join(ROOT, 'sqlite_dist/sqlite3.exe')
    : 'sqlite3';
  const BASE_DB = path.join(ROOT, 'scratch/v409_promoted_backup.db');
  const V409_STATUS = path.join(ROOT, 'scratch/v1_29_union_status.tsv');

  if (!fs.existsSync(BASE_DB)) throw new Error(`Missing approved v409 DB: ${BASE_DB}`);
  const baseSha = sha256File(BASE_DB);
  if (baseSha !== EXPECTED_V409_SHA) throw new Error(`v409 DB SHA mismatch: ${baseSha}`);
  console.log(`Verified untouched v409 backup DB SHA-256: ${baseSha}`);

  const protectedSet = loadProtectedAdjudicatedVerses(ROOT);
  const baseProtectedFp = computeProtectedRegistryFingerprint(BASE_DB, protectedSet);

  const statusMap = new Map();
  let totalRows = 0, cleanRows = 0, alertedRows = 0;
  const inventoryByLang = {
    hebrew: { total: 0, clean: 0, alerted: 0, bitmasks: {} },
    aramaic: { total: 0, clean: 0, alerted: 0, bitmasks: {} },
    greek: { total: 0, clean: 0, alerted: 0, bitmasks: {} }
  };

  for (const l of fs.readFileSync(V409_STATUS, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const [id, ref, , ov, lex, surf, morph, loc] = l.split('\t');
    const [bS, cS, vS] = ref.split('#')[0].split(':');
    const b = +bS, c = +cS, v = +vS;
    const lang = b >= 40 ? 'greek' : (isBiblicalAramaicVerse(b, c, v) ? 'aramaic' : 'hebrew');
    const mask = `${lex}${surf}${morph}${loc}`;
    const st = { overall: ov === '1', lexical: lex === '1', lemmaSurface: surf === '1', morphology: morph === '1', sourceLocator: loc === '1', mask };
    statusMap.set(id, st);
    totalRows++;
    inventoryByLang[lang].total++;
    if (st.overall) { cleanRows++; inventoryByLang[lang].clean++; }
    else { alertedRows++; inventoryByLang[lang].alerted++; inventoryByLang[lang].bitmasks[mask] = (inventoryByLang[lang].bitmasks[mask] || 0) + 1; }
  }
  if (totalRows !== 434351 || cleanRows !== 217659) {
    throw new Error(`v409 status mismatch: total=${totalRows}, clean=${cleanRows}`);
  }

  const witnessIdx = buildOutsideVerseCleanWitnessIndex(BASE_DB, statusMap, sqlitePath, ROOT);
  const { oshbByBook, sblByBook } = loadAllSources();

  const tmpSql = path.join(ROOT, 'scratch/_tmp_v129_dump.sql');
  const tmpWm = path.join(ROOT, 'scratch/_tmp_v129_wm.tsv');
  const tmpWms = path.join(ROOT, 'scratch/_tmp_v129_wms.tsv');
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
    wmsByMid.get(mid).push({
      id: +rid, strongsId: sid || null, origPos: opos ? +opos : null,
      role: role || null, linkOrder: +lord || 1, origComponent: comp || null, origMorph: om || null, morphSource: msrc || null
    });
  }

  const byVerse = new Map();
  const allRowsList = [];
  for (const l of fs.readFileSync(tmpWm, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const [
      id, bS, cS, vS, apS, arWord, opS, sid, origWord, origSurface, origMorph,
      morphPos, morphStem, morphTense, morphVoice, morphMood, morphPerson, morphNumber, morphGender, morphCase,
      locator, morphSource, verifiedSource, relType
    ] = l.split('\t');
    const book = +bS, ch = +cS, vs = +vS;
    const vk = `${book}:${ch}:${vs}`;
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
  const lexArIdx = buildLexiconArabicStemIndex(BASE_DB, sqlitePath);
  console.log(`Built Strong's Arabic lexical stem index: ${lexArIdx.lexStems.size} lex, ${lexArIdx.properPronStems.size} pron, ${lexArIdx.aramaicCognateMap.size} Aramaic cognates.`);

  const slice1Diffs = [];
  const slice2Diffs = [];
  const slice3Diffs = [];
  const slice4Diffs = [];
  const deferredReasons = { slice1: {}, slice2: {}, slice3: {}, slice4: {} };
  const incRej = (bucket, reason) => {
    const k = String(reason || 'UNKNOWN').split('(')[0];
    bucket[k] = (bucket[k] || 0) + 1;
  };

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

    const res1 = evaluateVerseV129Slice1JointClosedSets({
      book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexArIdx
    });
    for (const m of res1.moves) slice1Diffs.push(m);
    for (const rj of res1.rejected) incRej(deferredReasons.slice1, rj.reason);

    const s1RowIds = new Set(res1.moves.map(m => m.id));
    const s1Targets = new Set(res1.moves.map(m => Object.prototype.hasOwnProperty.call(m.after, 'orig_word_position') ? m.after.orig_word_position : m.locks.orig_word_position));

    const res2 = evaluateVerseV129Slice2Repeated({
      book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexArIdx,
      excludeRowIds: s1RowIds, reservedTargetPositions: s1Targets
    });
    for (const m of res2.moves) slice2Diffs.push(m);
    for (const rj of res2.rejected) incRej(deferredReasons.slice2, rj.reason);

    const s12RowIds = new Set([...s1RowIds, ...res2.moves.map(m => m.id)]);
    const s12Targets = new Set([
      ...s1Targets,
      ...res2.moves.map(m => Object.prototype.hasOwnProperty.call(m.after, 'orig_word_position') ? m.after.orig_word_position : m.locks.orig_word_position)
    ]);

    const res3 = evaluateVerseV129Slice3Completion({
      book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexArIdx,
      excludeRowIds: s12RowIds, reservedTargetPositions: s12Targets
    });
    for (const rec of res3.records) slice3Diffs.push(rec);
    for (const rj of res3.rejected) incRej(deferredReasons.slice3, rj.reason);

    const s123RowIds = new Set([...s12RowIds, ...res3.records.map(m => m.id)]);
    const s123Targets = new Set([
      ...s12Targets,
      ...res3.records.map(m => Object.prototype.hasOwnProperty.call(m.after, 'orig_word_position') ? m.after.orig_word_position : m.locks.orig_word_position)
    ]);

    const res4 = evaluateVerseV130Slice4LemmaAsSurface({
      book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexArIdx,
      excludeRowIds: s123RowIds, reservedTargetPositions: s123Targets
    });
    for (const rec of res4.records) slice4Diffs.push(rec);
    for (const rj of res4.rejected) incRej(deferredReasons.slice4, rj.reason);
  }

  const sets = [
    new Set(slice1Diffs.map(x => x.id)),
    new Set(slice2Diffs.map(x => x.id)),
    new Set(slice3Diffs.map(x => x.id)),
    new Set(slice4Diffs.map(x => x.id))
  ];
  const ov = {};
  for (let i = 0; i < sets.length; i++) {
    for (let j = i + 1; j < sets.length; j++) {
      const c = [...sets[i]].filter(id => sets[j].has(id)).length;
      ov[`s${i + 1}_s${j + 1}`] = c;
      if (c > 0) throw new Error(`SLICE_OVERLAP_DETECTED: s${i + 1}_s${j + 1}=${c}`);
    }
  }

  const unionDiffs = [...slice1Diffs, ...slice2Diffs, ...slice3Diffs, ...slice4Diffs];

  const P_S1 = path.join(ROOT, 'scripts/engine_v1_30_slice1_joint_k2k_closed_sets_diff.jsonl');
  const P_S2 = path.join(ROOT, 'scripts/engine_v1_30_slice2_standalone_repeated_diff.jsonl');
  const P_S3 = path.join(ROOT, 'scripts/engine_v1_30_slice3_verified_cons_completion_diff.jsonl');
  const P_S4 = path.join(ROOT, 'scripts/engine_v1_30_slice4_lemma_as_surface_diff.jsonl');
  const P_UN = path.join(ROOT, 'scripts/engine_v1_30_union_frozen_diff.jsonl');

  fs.writeFileSync(P_S1, slice1Diffs.map(r => JSON.stringify(r)).join('\n') + (slice1Diffs.length ? '\n' : ''), 'utf8');
  fs.writeFileSync(P_S2, slice2Diffs.map(r => JSON.stringify(r)).join('\n') + (slice2Diffs.length ? '\n' : ''), 'utf8');
  fs.writeFileSync(P_S3, slice3Diffs.map(r => JSON.stringify(r)).join('\n') + (slice3Diffs.length ? '\n' : ''), 'utf8');
  fs.writeFileSync(P_S4, slice4Diffs.map(r => JSON.stringify(r)).join('\n') + (slice4Diffs.length ? '\n' : ''), 'utf8');
  fs.writeFileSync(P_UN, unionDiffs.map(r => JSON.stringify(r)).join('\n') + (unionDiffs.length ? '\n' : ''), 'utf8');

  const DB_S1 = path.join(ROOT, 'scratch/isolated_v1_30_slice1.db');
  const DB_S2 = path.join(ROOT, 'scratch/isolated_v1_30_slice2.db');
  const DB_S3 = path.join(ROOT, 'scratch/isolated_v1_30_slice3.db');
  const DB_S4 = path.join(ROOT, 'scratch/isolated_v1_30_slice4.db');
  const DB_UN = path.join(ROOT, 'scratch/isolated_v1_30_union.db');

  const applied = {};
  for (const [label, dbOut, recs] of [
    ['slice1', DB_S1, slice1Diffs],
    ['slice2', DB_S2, slice2Diffs],
    ['slice3', DB_S3, slice3Diffs],
    ['slice4', DB_S4, slice4Diffs],
    ['union', DB_UN, unionDiffs]
  ]) {
    fs.copyFileSync(BASE_DB, dbOut);
    const res = applyV128DiffRecordsAtomically(dbOut, recs, sqlitePath);
    const fp = computeProtectedRegistryFingerprint(dbOut, protectedSet);
    const protOk = verifyProtectedFingerprintsEqual(baseProtectedFp, fp);
    if (!protOk) throw new Error(`PROTECTED_FINGERPRINT_DRIFT on ${label}!`);
    applied[label] = { ...res, dbSha256: sha256File(dbOut), protectedIdentical: protOk };
  }

  if (sha256File(BASE_DB) !== EXPECTED_V409_SHA) throw new Error('v409 BASE_DB mutated!');

  const countBy = (arr, fn) => {
    const m = {};
    for (const x of arr) { const k = fn(x); m[k] = (m[k] || 0) + 1; }
    return m;
  };
  const sortDesc = obj => Object.fromEntries(Object.entries(obj).sort((a, b) => b[1] - a[1]));

  const summary = {
    engine: 'Engine v1.30',
    baselineVersion: 'v1.0.409+409',
    baselineDbSha256: baseSha,
    baselineStats: { totalRows, cleanRows, alertedRows, completeVerses: 2953, inventoryByLang },
    elapsedMs: Date.now() - t0,
    deferredReasonsBySlice: {
      slice1: sortDesc(deferredReasons.slice1),
      slice2: sortDesc(deferredReasons.slice2),
      slice3: sortDesc(deferredReasons.slice3),
      slice4: sortDesc(deferredReasons.slice4)
    },
    slices: {
      slice1_joint_k2k_closed_sets: {
        rows: slice1Diffs.length,
        verses: new Set(slice1Diffs.map(x => x.vk)).size,
        subSlices: countBy(slice1Diffs, x => x.subSlice),
        byLang: countBy(slice1Diffs, x => x.lang),
        viaStemWitnessCount: slice1Diffs.filter(x => x.viaStem).length,
        diffPath: 'scripts/engine_v1_30_slice1_joint_k2k_closed_sets_diff.jsonl',
        diffSha256: sha256File(P_S1),
        isolatedDbSha256: applied.slice1.dbSha256,
        protectedIdentical: applied.slice1.protectedIdentical
      },
      slice2_standalone_k2k_and_bracketed_repeated: {
        rows: slice2Diffs.length,
        verses: new Set(slice2Diffs.map(x => x.vk)).size,
        subSlices: countBy(slice2Diffs, x => x.subSlice),
        byLang: countBy(slice2Diffs, x => x.lang),
        viaStemWitnessCount: slice2Diffs.filter(x => x.viaStem).length,
        diffPath: 'scripts/engine_v1_30_slice2_standalone_repeated_diff.jsonl',
        diffSha256: sha256File(P_S2),
        isolatedDbSha256: applied.slice2.dbSha256,
        protectedIdentical: applied.slice2.protectedIdentical
      },
      slice3_verified_position_completion: {
        rows: slice3Diffs.length,
        verses: new Set(slice3Diffs.map(x => x.vk)).size,
        subSlices: countBy(slice3Diffs, x => x.subSlice),
        byLang: countBy(slice3Diffs, x => x.lang),
        viaStemWitnessCount: slice3Diffs.filter(x => x.viaStem).length,
        diffPath: 'scripts/engine_v1_30_slice3_verified_cons_completion_diff.jsonl',
        diffSha256: sha256File(P_S3),
        isolatedDbSha256: applied.slice3.dbSha256,
        protectedIdentical: applied.slice3.protectedIdentical
      },
      slice4_lemma_as_surface_verified_completion: {
        rows: slice4Diffs.length,
        verses: new Set(slice4Diffs.map(x => x.vk)).size,
        subSlices: countBy(slice4Diffs, x => x.subSlice),
        byLang: countBy(slice4Diffs, x => x.lang),
        viaStemWitnessCount: slice4Diffs.filter(x => x.viaStem).length,
        diffPath: 'scripts/engine_v1_30_slice4_lemma_as_surface_diff.jsonl',
        diffSha256: sha256File(P_S4),
        isolatedDbSha256: applied.slice4.dbSha256,
        protectedIdentical: applied.slice4.protectedIdentical
      },
      union_all_four: {
        rows: unionDiffs.length,
        verses: new Set(unionDiffs.map(x => x.vk)).size,
        byLang: countBy(unionDiffs, x => x.lang),
        overlapBetweenSlices: ov,
        diffPath: 'scripts/engine_v1_30_union_frozen_diff.jsonl',
        diffSha256: sha256File(P_UN),
        isolatedDbSha256: applied.union.dbSha256,
        protectedIdentical: applied.union.protectedIdentical,
        protectedWordMappingsSha256: baseProtectedFp.wordMappingsSha256,
        protectedWordMappingStrongsSha256: baseProtectedFp.wordMappingStrongsSha256
      }
    }
  };

  const OUT_JSON = path.join(ROOT, 'scripts/engine_v1_30_inventory_and_summary.json');
  fs.writeFileSync(OUT_JSON, JSON.stringify(summary, null, 2) + '\n', 'utf8');

  console.log('\n=== ENGINE v1.30 CONSOLIDATED 4-SLICE FROZEN DIFFS & ISOLATED DBs ===');
  console.log(`Slice 1 (Joint k2k Sets)  : ${slice1Diffs.length} rows / ${summary.slices.slice1_joint_k2k_closed_sets.verses} verses | byLang=${JSON.stringify(summary.slices.slice1_joint_k2k_closed_sets.byLang)} | sub=${JSON.stringify(summary.slices.slice1_joint_k2k_closed_sets.subSlices)}`);
  console.log(`Slice 2 (Standalone Rep)  : ${slice2Diffs.length} rows / ${summary.slices.slice2_standalone_k2k_and_bracketed_repeated.verses} verses | byLang=${JSON.stringify(summary.slices.slice2_standalone_k2k_and_bracketed_repeated.byLang)}`);
  console.log(`Slice 3 (Verified Cons)   : ${slice3Diffs.length} rows / ${summary.slices.slice3_verified_position_completion.verses} verses | byLang=${JSON.stringify(summary.slices.slice3_verified_position_completion.byLang)} | sub=${JSON.stringify(summary.slices.slice3_verified_position_completion.subSlices)}`);
  console.log(`Slice 4 (Lemma-as-Surface): ${slice4Diffs.length} rows / ${summary.slices.slice4_lemma_as_surface_verified_completion.verses} verses | byLang=${JSON.stringify(summary.slices.slice4_lemma_as_surface_verified_completion.byLang)} | sub=${JSON.stringify(summary.slices.slice4_lemma_as_surface_verified_completion.subSlices)}`);
  console.log(`Union (1+2+3+4, 0 ovlp)   : ${unionDiffs.length} rows / ${summary.slices.union_all_four.verses} verses | byLang=${JSON.stringify(summary.slices.union_all_four.byLang)} | SHA=${summary.slices.union_all_four.diffSha256.slice(0, 12)}...`);
  console.log(`Protected FPs             : identical=${summary.slices.union_all_four.protectedIdentical.identical} (${baseProtectedFp.wordMappingsSha256.slice(0, 12)}... / ${baseProtectedFp.wordMappingStrongsSha256.slice(0, 12)}...)`);
  console.log(`Elapsed                   : ${summary.elapsedMs}ms`);
}

if (require.main === module) {
  runIsolatedV130();
}

module.exports = {
  contentMorphStemsV129,
  buildContentStemWitnessIndexV129,
  buildLexiconArabicStemIndex,
  isProperNounTokenV130,
  checkPrefixOnlyPrepOnCompoundTokenGuard,
  checkArabicKinshipLexicalConflictGuard,
  checkArabicTopicParticleOnPronounGuard,
  evaluateVerseV129Slice1JointClosedSets,
  evaluateVerseV129Slice2Repeated,
  evaluateVerseV129Slice3Completion,
  evaluateVerseV130Slice4LemmaAsSurface
};
