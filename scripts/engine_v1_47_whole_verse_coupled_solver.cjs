/**
 * scripts/engine_v1_47_whole_verse_coupled_solver.cjs
 *
 * Engine v1.47 — Whole-Verse Coupled Multi-Track Repair Engine
 * Built on Accredited v1.0.418+418 (`a85b10cc2a70acdca743893f3d7a8223cf7b8f32`,
 * DB SHA-256 `70ad4733af1813c2eb19360a3b1458ec4e8663a744b83fe3f0ae02230bf9962d`),
 * strictly inside `scripts/` (NO modifications to `mobile/**`, `.github/**`, or APK build).
 *
 * 4 Pairwise-Disjoint High-Impact Tracks (0 overlap, 0 clean rows touched, 0 AR_SYNTACTIC touched,
 * 0 non-NULL morph overwrites, 0 protected verses touched, diacritic-sensitive witness guard active):
 *   - Track 1 (`track1_whole_verse_exact_triple_chains_and_cycles`):
 *       1A: Whole-verse exact-triple chains to free (len 2..30) with longest-clean-suffix truncation.
 *       1B: Whole-verse exact-triple closed cycles (adjacent non-Vav content 2-cycles & content k-cycles).
 *   - Track 2 (`track2_joint_unblock_repeated_and_diff_surface`):
 *       2A: Bracketed monotonic k-to-k repeated exact-triple matching between clean anchors.
 *       2B: Joint chain unblock where head blocker is a unique-Strongs different-surface row moving to a free slot.
 *   - Track 3 (`track3_in_place_null_morph_and_canon_locator`):
 *       3A: In-place `orig_morphology IS NULL` completion when Strongs matches at `orig_word_position`.
 *       3B: Single-axis `sourceLocator`-only canonicalization (e.g. BHS versification offset / unpadded book).
 *   - Track 4 (`track4_exact_triple_free_singletons`):
 *       Exact-triple shifted singletons into free slots (including BHS-offset & stem-witnessed content words).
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
const { applyV137DiffRecordsAtomically } = require('./engine_v1_37_consolidated_slices.cjs');
const {
  arabicInternalDiacKey,
  buildDiacritizedCleanWitnessIndexV146
} = require('./engine_v1_46_batch_miner.cjs');
const { canonArabicWord } = require('./whole_verse_general_repair_engine.cjs');
require('./ensure_scrivener_tr.cjs');

const ROOT = path.resolve(__dirname, '..');
const BASE_V418_DB = path.join(ROOT, 'mobile/assets/bible_study.db');
const BASE_V418_STATUS = path.join(ROOT, 'scratch/v418_base_status.tsv');
const EXPECTED_V418_SHA = '70ad4733af1813c2eb19360a3b1458ec4e8663a744b83fe3f0ae02230bf9962d';
const MAX_CHAIN_LEN = 30;

const MORPH_COLS = [
  'morph_pos', 'morph_stem', 'morph_tense', 'morph_voice', 'morph_mood',
  'morph_person', 'morph_number', 'morph_gender', 'morph_case'
];
const MORPH_CAMEL = [
  'morphPos', 'morphStem', 'morphTense', 'morphVoice', 'morphMood',
  'morphPerson', 'morphNumber', 'morphGender', 'morphCase'
];
const HEB_BARE_PREP_STRONGS_EXTRA = {
  'H5704': new Set(['حتي', 'وحتي', 'فحتي', 'الي', 'إلى', 'الى']),
  'H4616': new Set(['لكي', 'ولكي', 'فلكي'])
};
const NT_OSIS_TO_BOOK_ID = {
  Matt: 40, Mark: 41, Luke: 42, John: 43, Acts: 44, Rom: 45, '1Cor': 46, '2Cor': 47, Gal: 48,
  Eph: 49, Phil: 50, Col: 51, '1Thess': 52, '2Thess': 53, '1Tim': 54, '2Tim': 55, Titus: 56,
  Phlm: 57, Heb: 58, Jas: 59, '1Pet': 60, '2Pet': 61, '1John': 62, '2John': 63, '3John': 64,
  Jude: 65, Rev: 66
};
let _trStrongsCountByVerse = null;
function getTrStrongsCountByVerse() {
  if (_trStrongsCountByVerse) return _trStrongsCountByVerse;
  const m = new Map();
  const trPath = path.join(ROOT, 'scripts/data/gnt_scrivener.json');
  if (fs.existsSync(trPath)) {
    const arr = JSON.parse(fs.readFileSync(trPath, 'utf8'));
    for (const v of arr) {
      const b = NT_OSIS_TO_BOOK_ID[v.book_name_osis];
      if (!b) continue;
      const vk = `${b}:${v.chapter}:${v.verse}`;
      const counts = new Map();
      for (const w of (v.words || [])) {
        if (w.strong) {
          const sk = `G${parseInt(w.strong, 10)}`;
          counts.set(sk, (counts.get(sk) || 0) + 1);
        }
      }
      m.set(vk, counts);
    }
  }
  _trStrongsCountByVerse = m;
  return _trStrongsCountByVerse;
}

function resolveSqliteBin() {
  const winLocal = path.join(ROOT, 'sqlite_dist/sqlite3.exe');
  if (fs.existsSync(winLocal)) return winLocal;
  return 'sqlite3';
}
function sha256File(p) { return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'); }
function normNull(v) { return (v === null || v === undefined || v === '') ? null : String(v); }
function normStrongs(s) {
  if (!s) return null;
  const m = String(s).trim().toUpperCase().match(/^([HG])0*(\d+)$/);
  return m ? `${m[1]}${parseInt(m[2], 10)}` : String(s).trim().toUpperCase();
}
function foldGreekBase(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^α-ω]/g, '').replace(/ς/g, 'σ');
}
function tokStrongsMatch(tok, sNorm, isGreek) {
  if (isGreek) return greekStrongsMatchesLemma(sNorm, tok.lemma || '');
  return verifyHebrewStrongsAgainstLemma(sNorm, tok.lemma || tok.strongs || '');
}
function tokSurfMatch(tok, origSurface, isGreek) {
  if (!origSurface) return false;
  if (isGreek) return foldGreekBase(tok.surfaceClean || tok.surface || tok.text || '') === foldGreekBase(origSurface);
  return stripHebrewDiacritics(tok.text || tok.surface || '') === stripHebrewDiacritics(origSurface);
}
function hasArabicVavPrefix(arWord) { const c = canonArabicWord(arWord); return c.startsWith('و') || c.startsWith('ف'); }
function hasHebrewVavMorph(morph) { return Boolean(morph && /^[HA]C\//.test(String(morph))); }
function hasInternalArabicDiacritics(dk) { return /[\u064E-\u0652]/.test(dk || ''); }

function getRowClaimedPositions(r) {
  const s = new Set();
  if (r.origPos > 0) s.add(r.origPos);
  for (const w of (r.wms || [])) if (w.origPos > 0) s.add(w.origPos);
  if (r.locator) for (const p of parseLocatorPositions(r.locator)) if (p > 0) s.add(p);
  return [...s];
}
function crossesAnyAnchor(arPos, targetPos, cleanAnchors) {
  for (const a of cleanAnchors) {
    if (a.arPos < arPos && targetPos <= a.maxPos) return true;
    if (a.arPos > arPos && targetPos >= a.minPos) return true;
  }
  return false;
}
function isInPlaceFreeOfOtherClaims(r, pos, rows) {
  for (const o of rows) {
    if (o.id === r.id) continue;
    if (getRowClaimedPositions(o).includes(pos)) return false;
  }
  return true;
}
function isEligibleRow(r, isGreek) {
  if (!r || r.st.overall || r.relType === 'ar_syntactic' || !r.strongsId) return false;
  if ((r.wms || []).length !== 1) return false;
  if (r.morphSource === 'manual_review' || r.morphSource === 'scrivener_tr' || r.morphSource === 'strongs_lexicon') return false;
  if (isGreek && (String(r.locator || '').startsWith('TR:') || r.morphSource === 'morphgnt_tr')) return false;
  return true;
}

function checkV147Guards({ r, tok, lang, witnessIdx, diacWitnessIdx, stemIdx, lexIdx }) {
  const isGreek = lang === 'greek';
  const strongsCheck = normStrongs(r.strongsId);
  const effMorph = r.origMorph || (tok && tok.morph) || '';
  const arC = canonArabicWord(r.arWord || '');
  if (!arC) return { ok: false, reason: 'DEFERRED_EMPTY_ARABIC' };
  const isContent = isContentWordMorph(isGreek, effMorph);

  if (!isGreek) {
    if (strongsCheck === 'H4480' && !r.origMorph && /^m\/\d/.test(String((tok && (tok.lemma || tok.strongs)) || ''))) {
      return { ok: false, reason: 'DEFERRED_PREFIX_ONLY_H4480_ON_COMPOUND_TOKEN' };
    }
    if (hasHebrewVavMorph(effMorph) !== hasArabicVavPrefix(r.arWord)) {
      return { ok: false, reason: 'DEFERRED_VAV_PARITY_MISMATCH' };
    }
    if (/^[HA](?:C\/)?R$/.test(effMorph)) {
      const isStd = /^(?:[وف])?(?:الى|الي|على|علي|في|من|عن|مع|عند|نحو|بين|تحت|فوق|امام|قدام|وراء|بعد|قبل|حتى|ل|ب|ك|ضد)$/.test(arC);
      const extra = HEB_BARE_PREP_STRONGS_EXTRA[strongsCheck];
      if (!isStd && !(extra && extra.has(arC))) return { ok: false, reason: 'DEFERRED_HEBREW_BARE_PREP_NON_BARE_PREP_ARABIC' };
    }
    if (/\/Sp\d/.test(effMorph) && /^(?:[وفبكل]|لل)?ال/.test(arC)) return { ok: false, reason: 'DEFERRED_DEFINITE_ARABIC_ON_SUFFIXED_HEBREW_TOKEN' };
    if (/^(?:[وفبل])?كل$/.test(arC) && !/^(?:H3605|H3606|G3956|G1538)$/.test(strongsCheck || '')) return { ok: false, reason: 'DEFERRED_QUANTIFIER_KULL_WRONG_STRONGS' };
    if (/^(?:[وفل])?قد$/.test(arC) && /^[HA](?:C\/)?(?:R\/)?V/.test(effMorph)) return { ok: false, reason: 'DEFERRED_ARABIC_ASPECT_PARTICLE_QAD_ON_VERB' };
    if (/^(?:[وف])?اما$/.test(arC) && /^[HA](?:C\/)?(?:R|P)/.test(effMorph)) return { ok: false, reason: 'DEFERRED_ARABIC_TOPIC_PARTICLE_ON_PREP_OR_PRON' };
    if (/^(?:[وفبكل])?(?:الذي|التي|الذين|اللذين|اللواتي|اللاتي)$/.test(arC) && !/(?:^|\/)[HA]Tr/.test(effMorph)) return { ok: false, reason: 'DEFERRED_ARABIC_RELATIVE_PRONOUN_NON_REL_MORPH' };
  }

  // Diacritic-sensitive Arabic lexical witness guard (v1.46.1):
  // If the exact vocalized Arabic form is well-attested (>= 5 clean rows) in the Bible,
  // reject if < 5% of its clean occurrences map to strongsCheck (blocks homographs like مُلْكِ vs مَلِكِ).
  if (diacWitnessIdx && diacWitnessIdx.diacTotalCount) {
    const dk = arabicInternalDiacKey(r.arWord);
    if (dk && hasInternalArabicDiacritics(dk)) {
      const diacTotAll = diacWitnessIdx.diacTotalCount.get(dk) || 0;
      if (diacTotAll >= 5) {
        const pk = `${strongsCheck}|${dk}`;
        const diacPair = (diacWitnessIdx.diacPairCount.get(pk) || 0) - (diacWitnessIdx.diacPairVerseCount.get(`${pk}|${r.vk}`) || 0);
        if (diacPair === 0 || (diacPair / diacTotAll) < 0.05) {
          return { ok: false, reason: `DEFERRED_DIACRITIZED_LEXICAL_WITNESS_MISMATCH(ar=${dk},target=${strongsCheck})` };
        }
      }
    }
  }

  const virt = { ...r, strongsId: strongsCheck, origMorph: effMorph, origSurface: tok.surfaceClean || tok.surface || tok.text };
  const g = checkV120ContextualGuards(virt, tok, lang, r.vk, witnessIdx);
  if (g.ok) return { ok: true, witnessCount: g.witnessCount || 1, viaStem: null };

  if (g.reason === 'DEFERRED_ZERO_OUTSIDE_VERSE_CLEAN_WITNESS' && isContent) {
    const isV = isGreek ? /^V-/.test(effMorph) : ((virt.morphPos === 'verb') || /(?:^|\/)[HA]?V/.test(effMorph));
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
      if (lexBase) for (const st of stems) if (lexBase.has(st)) return { ok: true, witnessCount: 1, viaStem: `lex:${st}` };
    }
  }
  return { ok: false, reason: g.reason || 'DEFERRED_CONTEXTUAL_GUARD' };
}

function buildDiffRecordV147({
  slice, subSlice, verseSetId, verseSetSize,
  r, tok, targetPos, targetLocator, lang,
  witnessCount, viaStem, fillNullMorph, updateSurface = true
}) {
  const primaryWms = (r.wms || []).find(w => w.role === 'primary');
  if (!primaryWms) return null;
  if (fillNullMorph && r.origMorph) return null;

  const before = {}, after = {};
  const locks = {
    strongs_id: normNull(r.strongsId),
    orig_word_position: r.origPos,
    verified_locator: normNull(r.locator),
    orig_surface: normNull(r.origSurface),
    orig_morphology: normNull(r.origMorph),
    orig_word: normNull(r.origWord)
  };
  if (targetPos !== r.origPos) { before.orig_word_position = r.origPos; after.orig_word_position = targetPos; }
  if (normNull(targetLocator) !== normNull(r.locator)) { before.verified_locator = normNull(r.locator); after.verified_locator = normNull(targetLocator); }
  const tokSurf = tok ? (tok.surfaceClean || tok.surface || tok.text) : null;
  if (updateSurface && tokSurf && normNull(tokSurf) !== normNull(r.origSurface)) {
    before.orig_surface = normNull(r.origSurface);
    after.orig_surface = normNull(tokSurf);
  }
  if (fillNullMorph) {
    if (!tok || !tok.morph) return null;
    const derived = deriveSafeAuditorMorph(lang, tok.morph, r);
    if (!derived) return null;
    before.orig_morphology = null;
    after.orig_morphology = tok.morph;
    for (let i = 0; i < MORPH_COLS.length; i++) {
      const col = MORPH_COLS[i], camel = MORPH_CAMEL[i];
      const oldV = normNull(r[camel]), newV = normNull(derived[camel]);
      if (oldV !== newV) { before[col] = oldV; after[col] = newV; }
    }
  }
  if (Object.keys(after).length === 0) return null;

  return {
    engine: 'v1.47', slice, subSlice, verseSetId, verseSetSize,
    id: r.id, vk: r.vk, lang, arPos: r.arPos, arWord: r.arWord,
    wmsPrimaryId: primaryWms.id, wmsPrimaryOldPos: primaryWms.origPos, wmsPrimaryNewPos: targetPos,
    wmsPrimaryNewStrongs: null,
    wmsPrimaryNewMorph: fillNullMorph ? tok.morph : null,
    wmsPrimaryNewComp: (updateSurface && tokSurf && normNull(tokSurf) !== normNull(primaryWms.origComponent)) ? tokSurf : null,
    witnessCount, viaStem: Boolean(viaStem), locks, before, after
  };
}

function buildVerseContext(book, ch, vs, bhsCh, bhsVs, lang, tokens, rows) {
  const isGreek = lang === 'greek';
  const tokList = tokens.map((t, i) => ({ ...t, pos: t.pos || (i + 1) }));
  const oshbOsis = isGreek ? null : `${OT_BOOK_MAP[book]}.${bhsCh}.${bhsVs}`;
  const mkLoc = (p) => isGreek
    ? `SBLGNT:B${String(book).padStart(2, '0')}.C${ch}.V${vs}.w${p}`
    : `OSHB:B${String(book).padStart(2, '0')}.C${bhsCh}.V${bhsVs}.w${p}`;

  const cleanAnchors = [], claimedCount = new Map(), claimantsByPos = new Map();
  for (const r of rows) {
    const posList = getRowClaimedPositions(r);
    for (const p of posList) {
      claimedCount.set(p, (claimedCount.get(p) || 0) + 1);
      if (!claimantsByPos.has(p)) claimantsByPos.set(p, []);
      claimantsByPos.get(p).push(r);
    }
    if (r.st.overall && posList.length) {
      cleanAnchors.push({ arPos: r.arPos, minPos: Math.min(...posList), maxPos: Math.max(...posList) });
    }
  }
  cleanAnchors.sort((a, b) => a.arPos - b.arPos);

  // Exact-triple unique target map
  const exactTgtById = new Map();
  for (const r of rows) {
    if (!isEligibleRow(r, isGreek) || !r.origSurface) continue;
    const sNorm = normStrongs(r.strongsId);
    const hits = tokList.filter(t => tokStrongsMatch(t, sNorm, isGreek) && tokSurfMatch(t, r.origSurface, isGreek) && (!r.origMorph || t.morph === r.origMorph));
    if (hits.length === 1 && hits[0].pos !== r.origPos) exactTgtById.set(r.id, hits[0]);
  }
  return { isGreek, tokList, rows, oshbOsis, mkLoc, cleanAnchors, claimedCount, claimantsByPos, exactTgtById };
}

function isOshbSplitCompoundToken(tok, tokList, strongsId) {
  if (!tok) return false;
  const num = String(normStrongs(strongsId) || '').replace(/^H/, '');
  const hasPlus = (t) => Boolean(t && String(t.lemma || t.strongs || '').includes('+'));
  if (hasPlus(tok)) return true;
  const prevTk = tokList[tok.pos - 2], nextTk = tokList[tok.pos];
  if (prevTk && hasPlus(prevTk) && (!num || String(prevTk.lemma || '').includes(`${num}+`))) return true;
  if (nextTk && hasPlus(nextTk) && (!num || String(nextTk.lemma || '').includes(`${num}+`))) return true;
  return false;
}

function getCleanAnchorBracket(arPos, cleanAnchors, tokenCount) {
  let arMin = 1, arMax = Infinity, srcMin = 1, srcMax = tokenCount;
  for (const a of cleanAnchors) {
    if (a.arPos < arPos) { arMin = Math.max(arMin, a.arPos + 1); srcMin = Math.max(srcMin, a.maxPos + 1); }
    else if (a.arPos > arPos) { arMax = Math.min(arMax, a.arPos - 1); srcMax = Math.min(srcMax, a.minPos - 1); break; }
  }
  return { arMin, arMax, srcMin, srcMax };
}

function validateMemberMove({ r, tok, ctx, book, ch, vs, bhsCh, bhsVs, lang, witnessIdx, diacWitnessIdx, stemIdx, lexIdx, allowRepeatedLemmaInBracket = false }) {
  if (!ctx.isGreek && isOshbSplitCompoundToken(tok, ctx.tokList, r.strongsId)) return { ok: false, reason: 'DEFERRED_OSHB_SPLIT_COMPOUND_TOKEN' };
  if (crossesAnyAnchor(r.arPos, tok.pos, ctx.cleanAnchors)) return { ok: false, reason: 'DEFERRED_CROSSES_ANCHOR' };
  // General occurrence-identity & competing-claimant guards (v1.47.1):
  // (a) When relocating (tok.pos !== r.origPos) or filling NULL morph in place (!r.origMorph),
  //     if the same Strongs lemma occurs >= 2 times inside the clean-anchor bracket, reject
  //     (blocks Gen 40:20 H3117, Rom 8:11 G3588, 1Cor 15:10 G1473, Num 14:24 H935).
  // (b) If >= 2 alerted rows inside the same clean-anchor bracket share the same Strongs lemma,
  //     reject unilateral assignment (blocks Amos 6:8 H3068, Rev 14:2 G2788, Ps 92:5 H3068).
  if (!allowRepeatedLemmaInBracket) {
    const sNorm = normStrongs(r.strongsId);
    const br = getCleanAnchorBracket(r.arPos, ctx.cleanAnchors, ctx.tokList.length);
    if (tok.pos !== r.origPos || !r.origMorph) {
      const lemmaHitsInBracket = ctx.tokList.filter(tk => tk.pos >= br.srcMin && tk.pos <= br.srcMax && tokStrongsMatch(tk, sNorm, ctx.isGreek));
      if (lemmaHitsInBracket.length > 1) {
        return { ok: false, reason: 'DEFERRED_REPEATED_LEMMA_IN_BRACKET' };
      }
    }
    const competingRows = (ctx.rows || []).filter(other => !other.st.overall && other.arPos >= br.arMin && other.arPos <= br.arMax && normStrongs(other.strongsId) === sNorm);
    if (competingRows.length > 1) {
      return { ok: false, reason: 'DEFERRED_COMPETING_ALERTED_ROWS_SAME_STRONGS_IN_BRACKET' };
    }
  }
  // General Greek adverbial-kai (D- --------) vs Arabic conjunction & conjunction-kai (C- --------) vs Arabic adverb guards (v1.47.1/v1.47.2):
  if (ctx.isGreek && normStrongs(r.strongsId) === 'G2532') {
    const arC = canonArabicWord(r.arWord || '');
    if (String(tok.morph || '').startsWith('D-') && /^(?:و|ف|ثم|فان|وان|ولما|فلما|وبعد|فبعد)$/.test(arC)) {
      return { ok: false, reason: 'DEFERRED_GREEK_ADVERBIAL_KAI_MISMATCH' };
    }
    if (String(tok.morph || '').startsWith('C-') && /^(?:و|ف)?ايضا$/.test(arC)) {
      return { ok: false, reason: 'DEFERRED_GREEK_CONJUNCTION_KAI_ON_ARABIC_ADVERB' };
    }
  }
  // General Greek standalone preposition POS-parity guard (v1.47.2, blocks Heb 9:5 #6 أَشْيَاءُ -> περὶ[P-]):
  if (ctx.isGreek && /^P-/.test(tok.morph || '')) {
    const arC = canonArabicWord(r.arWord || '');
    const isArPrep = /^(?:و|ف)?(?:في|من|الي|علي|عن|مع|بعد|قبل|تحت|فوق|عند|بين|حول|نحو|ضد|خارج|داخل|امام|وراء|لاجل|منذ|حتي|لكي|بسبب|بحسب|حسب|عوض|بدل|دون|بدون|بلا|مثل|كمثل|الي(?:ه|ها|هم|هما|هن|ك|كم|كما|كن|نا|ي)?|علي(?:ه|ها|هم|هما|هن|ك|كم|كما|كن|نا|ي)?|عن(?:ه|ها|هم|هما|هن|ك|كم|كما|كن|نا|ي)?|من(?:ه|ها|هم|هما|هن|ك|كم|كما|كن|نا|ي)?|في(?:ه|ها|هم|هما|هن|ك|كم|كما|كن|نا|ي)?|مع(?:ه|ها|هم|هما|هن|ك|كم|كما|كن|نا|ي)?|ب(?:ه|ها|هم|هما|هن|ك|كم|كما|كن|نا|ي)|ل(?:ه|ها|هم|هما|هن|ك|كم|كما|كن|نا|ي))$/.test(arC);
    if (!isArPrep) {
      return { ok: false, reason: 'DEFERRED_GREEK_BARE_PREP_NON_PREP_ARABIC' };
    }
  }
  // General function-word long relocation & prep/conj verb-crossing guards (v1.47.2, blocks Ezek 21:21 #19, Acts 7:19 #6, Luke 23:15 #3):
  if (tok.pos !== r.origPos && !isContentWordMorph(ctx.isGreek, tok.morph || '')) {
    if (Math.abs(tok.pos - r.origPos) > 4) {
      return { ok: false, reason: 'DEFERRED_FUNCTION_WORD_LONG_RELOCATION_JUMP' };
    }
    const isPrepOrConj = ctx.isGreek
      ? /^(?:P-|C-)/.test(tok.morph || '')
      : /^(?:[HA](?:R|C)(?:$|\/))/.test(tok.morph || '');
    if (isPrepOrConj) {
      const lo = Math.min(r.origPos, tok.pos), hi = Math.max(r.origPos, tok.pos);
      const crossesVerb = ctx.tokList.some(tk => tk.pos > lo && tk.pos < hi && (ctx.isGreek ? /^V-/.test(tk.morph || '') : /^[HA](?:C\/)?V/.test(tk.morph || '')));
      if (crossesVerb) {
        return { ok: false, reason: 'DEFERRED_PREP_OR_CONJ_CROSSES_VERB' };
      }
    }
  }
  // General Greek TR-vs-SBLGNT Strongs occurrence-count parity guard (v1.47.2, blocks Rev 21:3 #23 إِلهًا TR=3 vs SBLGNT=2):
  if (ctx.isGreek && (tok.pos !== r.origPos || !r.origMorph)) {
    const sNorm = normStrongs(r.strongsId);
    const trCounts = getTrStrongsCountByVerse().get(`${book}:${ch}:${vs}`);
    if (trCounts && sNorm) {
      const trCnt = trCounts.get(sNorm) || 0;
      const sblCnt = ctx.tokList.filter(tk => tokStrongsMatch(tk, sNorm, true)).length;
      if (trCnt !== sblCnt) {
        return { ok: false, reason: 'DEFERRED_GREEK_TR_SBLGNT_STRONGS_COUNT_MISMATCH' };
      }
    }
  }
  // General Hebrew Kaf-prefix ("like/as") parity guard (v1.47.1, blocks Mic 5:8 الأَسَدِ -> כְּאַרְיֵה):
  if (!ctx.isGreek && !r.origMorph && /^(?:c\/)?k\//.test(String(tok.lemma || tok.strongs || '')) && /^[HA](?:C\/)?R\//.test(String(tok.morph || ''))) {
    const arC = canonArabicWord(r.arWord || '');
    if (!/^(?:[وف])?ك/.test(arC)) {
      return { ok: false, reason: 'DEFERRED_HEBREW_KAF_PREP_PREFIX_MISMATCH' };
    }
  }
  if (validateOldLocatorIdentity(r, { book, ch, vs, bhsCh, bhsVs, isGreek: ctx.isGreek })) return { ok: false, reason: 'DEFERRED_OLD_LOCATOR_IDENTITY' };
  const targetLocator = ctx.mkLoc(tok.pos);
  if (!validateCanonicalLocator({ locator: targetLocator, isSyntactic: false, lang, book, ch, vs, oshbOsis: ctx.oshbOsis, arPos: r.arPos, origPos: tok.pos, morphSource: r.morphSource, tokenCount: ctx.tokList.length }).ok) {
    return { ok: false, reason: 'DEFERRED_CANONICAL_LOCATOR' };
  }
  const g = checkV147Guards({ r, tok, lang, witnessIdx, diacWitnessIdx, stemIdx, lexIdx });
  if (!g.ok) return { ok: false, reason: g.reason };
  return { ok: true, targetLocator, witnessCount: g.witnessCount, viaStem: g.viaStem };
}

// =========================================================================
// TRACK 1: Whole-Verse Exact-Triple Chains to Free (with Suffix Truncation) + Closed Cycles
// =========================================================================
function solveVerseTrack1ChainsAndCyclesV147({
  sliceName, book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected,
  witnessIdx, diacWitnessIdx, stemIdx, lexIdx, excludeRowIds, reservedTargetPositions
}) {
  if (isProtected) return { moves: [], rejected: [] };
  const vk = `${book}:${ch}:${vs}`;
  const ctx = buildVerseContext(book, ch, vs, bhsCh, bhsVs, lang, tokens, rows);
  const moves = [], rejected = [], localUsed = new Set(), localTargets = new Set();
  let setIdx = 0;

  const isAvailRow = (id) => !localUsed.has(id) && !(excludeRowIds && excludeRowIds.has(id));
  const isAvailPos = (p) => !localTargets.has(p) && !(reservedTargetPositions && reservedTargetPositions.has(p));

  // Build maximal chains ending at a FREE slot, then take the LONGEST clean monotonic suffix!
  const targetedByExact = new Set([...ctx.exactTgtById.values()].map(t => t.pos));
  const chainVisited = new Set();

  // First pass: start from chain tails (origPos not targeted by any exact-triple row)
  const startOrder = [
    ...rows.filter(r => ctx.exactTgtById.has(r.id) && !targetedByExact.has(r.origPos)),
    ...rows.filter(r => ctx.exactTgtById.has(r.id) && targetedByExact.has(r.origPos))
  ];

  for (const startRow of startOrder) {
    if (chainVisited.has(startRow.id) || !isAvailRow(startRow.id)) continue;
    const rawChain = [];
    const seen = new Set();
    let cur = startRow, endType = null;
    while (cur && rawChain.length < MAX_CHAIN_LEN) {
      if (seen.has(cur.id)) { endType = 'CYCLE'; break; }
      if (!isAvailRow(cur.id)) { endType = 'USED'; break; }
      const t = ctx.exactTgtById.get(cur.id);
      if (!t) { endType = 'NON_TRIPLE'; break; }
      seen.add(cur.id);
      rawChain.push({ r: cur, tok: t });
      const rawOccs = (ctx.claimantsByPos.get(t.pos) || []).filter(o => o.id !== cur.id);
      if (rawOccs.length === 0) { endType = 'FREE'; break; }
      if (rawOccs.length > 1) { endType = 'MULTI'; break; }
      if (rawOccs[0].st.overall) { endType = 'CLEAN'; break; }
      if (seen.has(rawOccs[0].id)) { cur = rawOccs[0]; endType = 'CYCLE'; break; }
      cur = rawOccs[0];
    }

    // 1A: Chain ending at FREE slot (with longest-clean-monotonic-suffix truncation!)
    if (endType === 'FREE' && rawChain.length >= 2) {
      for (const m of rawChain) chainVisited.add(m.r.id);
      // Validate from head (last element, moving into FREE) backwards to find longest valid monotonic suffix!
      const validatedSuffix = [];
      let failReason = null;
      for (let idx = rawChain.length - 1; idx >= 0; idx--) {
        const m = rawChain[idx];
        if (!isAvailPos(m.tok.pos)) { failReason = 'DEFERRED_TARGET_RESERVED'; break; }
        const v = validateMemberMove({ r: m.r, tok: m.tok, ctx, book, ch, vs, bhsCh, bhsVs, lang, witnessIdx, diacWitnessIdx, stemIdx, lexIdx });
        if (!v.ok) { failReason = v.reason; break; }
        // Check monotonicity with all already-accepted suffix members
        let monoOk = true;
        for (const acc of validatedSuffix) {
          if ((m.r.arPos < acc.r.arPos) !== (m.tok.pos < acc.tok.pos)) { monoOk = false; break; }
        }
        if (!monoOk) { failReason = 'DEFERRED_CHAIN_INTERNAL_INVERSION'; break; }
        validatedSuffix.unshift({ ...m, v });
      }
      if (validatedSuffix.length >= 2) {
        const vsId = `v147_t1a_${vk}_${++setIdx}`;
        const subSlice = validatedSuffix.length === 2 ? '1A_exact_triple_2row_chain' : '1A_exact_triple_krow_chain';
        const recs = [];
        let okAll = true;
        for (const m of validatedSuffix) {
          const rec = buildDiffRecordV147({
            slice: sliceName, subSlice, verseSetId: vsId, verseSetSize: validatedSuffix.length,
            r: m.r, tok: m.tok, targetPos: m.tok.pos, targetLocator: m.v.targetLocator, lang,
            witnessCount: m.v.witnessCount, viaStem: m.v.viaStem, fillNullMorph: !m.r.origMorph
          });
          if (!rec) { okAll = false; break; }
          recs.push(rec);
        }
        if (okAll && recs.length === validatedSuffix.length) {
          for (const rec of recs) { moves.push(rec); localUsed.add(rec.id); localTargets.add(rec.wmsPrimaryNewPos); }
        }
      } else if (failReason) {
        rejected.push({ arPos: startRow.arPos, reason: failReason });
      }
      continue;
    }

    // 1B: Pure Closed Cycle (extract exact cycle portion)
    if (endType === 'CYCLE' && cur) {
      const cycStart = rawChain.findIndex(x => x.r.id === cur.id);
      if (cycStart < 0) continue;
      const cyc = rawChain.slice(cycStart);
      for (const m of cyc) chainVisited.add(m.r.id);
      if (cyc.length < 2 || cyc.length > 10) continue;
      // Verify every node's origPos has claimedCount === 1 (closed permutation, no external claimants)
      let closedOk = true;
      for (const m of cyc) {
        if ((ctx.claimedCount.get(m.r.origPos) || 0) !== 1 || !isAvailPos(m.tok.pos)) { closedOk = false; break; }
      }
      if (!closedOk) { rejected.push({ arPos: cyc[0].r.arPos, reason: 'DEFERRED_CYCLE_EXTERNAL_CLAIMANT' }); continue; }
      // Strict cycle guards:
      // - For 2-cycle swap: adjacent content words, NO Vav clause boundary!
      // - For k-cycle (k>=3): ALL members must be content words & NO Vav boundary swap!
      if (cyc.length === 2) {
        const m0 = cyc[0], m1 = cyc[1];
        if (Math.abs(m0.r.arPos - m1.r.arPos) !== 1 || !isContentWordMorph(ctx.isGreek, m0.tok.morph || '') || !isContentWordMorph(ctx.isGreek, m1.tok.morph || '')) {
          rejected.push({ arPos: m0.r.arPos, reason: 'DEFERRED_SWAP_REQUIRES_ADJACENT_CONTENT_WORDS' }); continue;
        }
        if (!ctx.isGreek && (hasHebrewVavMorph(m0.tok.morph) || hasHebrewVavMorph(m1.tok.morph))) {
          rejected.push({ arPos: m0.r.arPos, reason: 'DEFERRED_SWAP_CROSSES_VAV_CLAUSE_BOUNDARY' }); continue;
        }
        // General negation-crossing-verb 2-cycle swap guard (v1.47.1, blocks Matt 20:13 οὐκ/ἀδικῶ):
        const isNeg = (m) => /^(?:G3756|G3361|H3808|H408|H369)$/.test(normStrongs(m.r.strongsId) || '');
        const isVerbTok = (m) => ctx.isGreek ? /^V-/.test(m.tok.morph || '') : /^[HA](?:C\/)?V/.test(m.tok.morph || '');
        if ((isNeg(m0) && isVerbTok(m1)) || (isNeg(m1) && isVerbTok(m0))) {
          rejected.push({ arPos: m0.r.arPos, reason: 'DEFERRED_2CYCLE_SWAP_NEGATION_CROSSES_VERB' }); continue;
        }
        // General poetic/clause-boundary participle swap guard (v1.47.1, blocks Prov 16:17 נַפְשׁוֹ | נֹצֵר):
        if (!ctx.isGreek) {
          const [firstAr, secondAr] = m0.r.arPos < m1.r.arPos ? [m0, m1] : [m1, m0];
          if (/^[HA]Vqr/.test(firstAr.tok.morph || '') && /^[HA]N[^/]*\/Sp/.test(secondAr.tok.morph || '')) {
            rejected.push({ arPos: firstAr.r.arPos, reason: 'DEFERRED_2CYCLE_SWAP_PARTICIPLE_AFTER_SUFFIXED_NOUN' }); continue;
          }
        }
      } else {
        const arPositions = cyc.map(m => m.r.arPos);
        const span = Math.max(...arPositions) - Math.min(...arPositions);
        if (span !== cyc.length - 1) {
          rejected.push({ arPos: cyc[0].r.arPos, reason: 'DEFERRED_KCYCLE_NON_CONTIGUOUS' }); continue;
        }
        if (cyc.some(m => !isContentWordMorph(ctx.isGreek, m.tok.morph || ''))) {
          rejected.push({ arPos: cyc[0].r.arPos, reason: 'DEFERRED_KCYCLE_NON_CONTENT_WORD' }); continue;
        }
        if (!ctx.isGreek && cyc.some(m => hasHebrewVavMorph(m.tok.morph))) {
          rejected.push({ arPos: cyc[0].r.arPos, reason: 'DEFERRED_SWAP_CROSSES_VAV_CLAUSE_BOUNDARY' }); continue;
        }
        // General k-cycle pre-verbal clause jump guard (v1.47.1, blocks Jer 4:20 بَغْتَةً jumping past verb+subject to רֶגַע):
        const isFiniteVerbTok = (m) => ctx.isGreek ? /^V-/.test(m.tok.morph || '') : /^[HA](?:C\/)?V[^r]/.test(m.tok.morph || '');
        const verbM = cyc.find(isFiniteVerbTok);
        if (verbM) {
          const maxPos = Math.max(...cyc.map(m => m.tok.pos));
          const preVerbJumpsToEnd = cyc.some(m => m !== verbM && m.r.arPos < verbM.r.arPos && m.tok.pos === maxPos && m.tok.pos > verbM.tok.pos);
          if (preVerbJumpsToEnd) {
            rejected.push({ arPos: cyc[0].r.arPos, reason: 'DEFERRED_KCYCLE_PREVERBAL_JUMPS_PAST_VERB_CLAUSE' }); continue;
          }
        }
      }
      const valCyc = [];
      let failR = null;
      for (const m of cyc) {
        const v = validateMemberMove({ r: m.r, tok: m.tok, ctx, book, ch, vs, bhsCh, bhsVs, lang, witnessIdx, diacWitnessIdx, stemIdx, lexIdx });
        if (!v.ok) { failR = v.reason; break; }
        valCyc.push({ ...m, v });
      }
      if (failR) { rejected.push({ arPos: cyc[0].r.arPos, reason: failR }); continue; }
      const vsId = `v147_t1b_${vk}_${++setIdx}`;
      const subSlice = cyc.length === 2 ? '1B_exact_triple_2cycle_swap' : '1B_exact_triple_kcycle';
      const recs = [];
      let okAll = true;
      for (const m of valCyc) {
        const rec = buildDiffRecordV147({
          slice: sliceName, subSlice, verseSetId: vsId, verseSetSize: valCyc.length,
          r: m.r, tok: m.tok, targetPos: m.tok.pos, targetLocator: m.v.targetLocator, lang,
          witnessCount: m.v.witnessCount, viaStem: m.v.viaStem, fillNullMorph: !m.r.origMorph
        });
        if (!rec) { okAll = false; break; }
        recs.push(rec);
      }
      if (okAll && recs.length === valCyc.length) {
        for (const rec of recs) { moves.push(rec); localUsed.add(rec.id); localTargets.add(rec.wmsPrimaryNewPos); }
      }
    }
  }
  return { moves, rejected };
}

// =========================================================================
// TRACK 2: Joint Unblock (2A Bracketed Monotonic Repeated Exact-Triple + 2B Diff-Surface Head Unblock)
// =========================================================================
function solveVerseTrack2JointUnblockV147({
  sliceName, book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected,
  witnessIdx, diacWitnessIdx, stemIdx, lexIdx, excludeRowIds, reservedTargetPositions
}) {
  if (isProtected) return { moves: [], rejected: [] };
  const vk = `${book}:${ch}:${vs}`;
  const ctx = buildVerseContext(book, ch, vs, bhsCh, bhsVs, lang, tokens, rows);
  const moves = [], rejected = [], localUsed = new Set(), localTargets = new Set();
  let setIdx = 0;

  const isAvailRow = (id) => !localUsed.has(id) && !(excludeRowIds && excludeRowIds.has(id));
  const isAvailPos = (p) => !localTargets.has(p) && !(reservedTargetPositions && reservedTargetPositions.has(p));

  // 2A: Bracketed Monotonic k-to-k Repeated Exact-Triple Matching between clean anchors
  const brackets = [];
  let prevAr = 0, prevSrc = 0;
  for (const a of ctx.cleanAnchors) {
    if (a.arPos > prevAr + 1 && a.minPos > prevSrc + 1) {
      brackets.push({ arMin: prevAr + 1, arMax: a.arPos - 1, srcMin: prevSrc + 1, srcMax: a.minPos - 1 });
    }
    prevAr = a.arPos;
    prevSrc = Math.max(prevSrc, a.maxPos);
  }
  brackets.push({ arMin: prevAr + 1, arMax: 9999, srcMin: prevSrc + 1, srcMax: ctx.tokList.length });

  for (const br of brackets) {
    const brRows = rows.filter(r => r.arPos >= br.arMin && r.arPos <= br.arMax && isEligibleRow(r, ctx.isGreek) && isAvailRow(r.id) && r.origSurface && !ctx.exactTgtById.has(r.id));
    if (brRows.length < 2) continue;
    const brToks = ctx.tokList.filter(t => t.pos >= br.srcMin && t.pos <= br.srcMax);
    if (brToks.length < 2) continue;

    // Group eligible repeated rows by (sNorm | surfaceKey | morph-or-ANY)
    const groups = new Map();
    for (const r of brRows) {
      const sNorm = normStrongs(r.strongsId);
      const surfKey = ctx.isGreek ? foldGreekBase(r.origSurface) : stripHebrewDiacritics(r.origSurface);
      if (!surfKey) continue;
      const gk = `${sNorm}|${surfKey}|${r.origMorph || '*'}`;
      if (!groups.has(gk)) groups.set(gk, { sNorm, surfKey, origMorph: r.origMorph || null, rows: [] });
      groups.get(gk).rows.push(r);
    }
    for (const grp of groups.values()) {
      if (grp.rows.length < 2) continue;
      const matchingToks = brToks.filter(t =>
        tokStrongsMatch(t, grp.sNorm, ctx.isGreek) &&
        tokSurfMatch(t, grp.rows[0].origSurface, ctx.isGreek) &&
        (!grp.origMorph || t.morph === grp.origMorph)
      );
      if (matchingToks.length !== grp.rows.length) continue;
      // Require content words for repeated-lemma k-to-k (avoid bare articles/preps swapping ambiguously)
      if (matchingToks.some(t => !isContentWordMorph(ctx.isGreek, t.morph || ''))) continue;

      const sortedRows = [...grp.rows].sort((a, b) => a.arPos - b.arPos);
      const sortedToks = [...matchingToks].sort((a, b) => a.pos - b.pos);
      const grpIds = new Set(sortedRows.map(r => r.id));

      // Check that every target slot is free OR claimed ONLY by members of this same group!
      let slotsOk = true;
      for (let i = 0; i < sortedRows.length; i++) {
        const tgtPos = sortedToks[i].pos;
        if (!isAvailPos(tgtPos)) { slotsOk = false; break; }
        const extOccs = (ctx.claimantsByPos.get(tgtPos) || []).filter(o => !grpIds.has(o.id));
        if (extOccs.length > 0) { slotsOk = false; break; }
      }
      if (!slotsOk) { rejected.push({ arPos: sortedRows[0].arPos, reason: 'DEFERRED_2A_SLOT_OCCUPIED' }); continue; }

      const valList = [];
      let failR = null;
      for (let i = 0; i < sortedRows.length; i++) {
        const v = validateMemberMove({ r: sortedRows[i], tok: sortedToks[i], ctx, book, ch, vs, bhsCh, bhsVs, lang, witnessIdx, diacWitnessIdx, stemIdx, lexIdx, allowRepeatedLemmaInBracket: true });
        if (!v.ok) { failR = v.reason; break; }
        valList.push({ r: sortedRows[i], tok: sortedToks[i], v });
      }
      if (failR) { rejected.push({ arPos: sortedRows[0].arPos, reason: failR }); continue; }

      const vsId = `v147_t2a_${vk}_${++setIdx}`;
      const recs = [];
      let okAll = true;
      for (const m of valList) {
        const rec = buildDiffRecordV147({
          slice: sliceName, subSlice: '2A_bracketed_repeated_exact_triple', verseSetId: vsId, verseSetSize: valList.length,
          r: m.r, tok: m.tok, targetPos: m.tok.pos, targetLocator: m.v.targetLocator, lang,
          witnessCount: m.v.witnessCount, viaStem: m.v.viaStem, fillNullMorph: !m.r.origMorph
        });
        if (!rec) { okAll = false; break; }
        recs.push(rec);
      }
      if (okAll && recs.length === valList.length) {
        for (const rec of recs) { moves.push(rec); localUsed.add(rec.id); localTargets.add(rec.wmsPrimaryNewPos); }
      }
    }
  }

  // 2B: Joint Chain Unblock where head blocker is a UNIQUE_STRONGS_DIFF_SURF row moving to a FREE slot!
  const targetedByExact = new Set([...ctx.exactTgtById.values()].map(t => t.pos));
  const chainVisited = new Set();
  for (const startRow of rows.filter(r => ctx.exactTgtById.has(r.id) && !targetedByExact.has(r.origPos))) {
    if (chainVisited.has(startRow.id) || !isAvailRow(startRow.id)) continue;
    const rawChain = [];
    const seen = new Set();
    let cur = startRow, headBlocker = null;
    while (cur && rawChain.length < MAX_CHAIN_LEN) {
      if (seen.has(cur.id) || !isAvailRow(cur.id)) break;
      const t = ctx.exactTgtById.get(cur.id);
      if (!t) { headBlocker = cur; break; }
      seen.add(cur.id);
      rawChain.push({ r: cur, tok: t });
      const occs = (ctx.claimantsByPos.get(t.pos) || []).filter(o => !seen.has(o.id));
      if (occs.length !== 1 || occs[0].st.overall) break;
      cur = occs[0];
    }
    if (!headBlocker || rawChain.length < 1 || !isEligibleRow(headBlocker, ctx.isGreek) || !isAvailRow(headBlocker.id)) continue;
    if (/\s/.test(headBlocker.origSurface || '') || /\s/.test(headBlocker.origWord || '')) continue;
    const hNorm = normStrongs(headBlocker.strongsId);
    const hHits = ctx.tokList.filter(tk => tokStrongsMatch(tk, hNorm, ctx.isGreek) && (!headBlocker.origMorph || tk.morph === headBlocker.origMorph));
    if (hHits.length !== 1) continue;
    const hTok = hHits[0];
    if (!ctx.isGreek) {
      const prevTk = ctx.tokList[hTok.pos - 2], nextTk = ctx.tokList[hTok.pos];
      if (String(hTok.lemma || '').includes('+') || (prevTk && String(prevTk.lemma || '').includes('+') && tokStrongsMatch(prevTk, hNorm, false)) || (nextTk && String(nextTk.lemma || '').includes('+') && tokStrongsMatch(nextTk, hNorm, false))) {
        rejected.push({ arPos: headBlocker.arPos, reason: 'DEFERRED_2B_HEAD_OSHB_SPLIT_COMPOUND' }); continue;
      }
    }
    if (hTok.pos === headBlocker.origPos) continue;
    if (Math.abs(hTok.pos - headBlocker.origPos) > 4) {
      rejected.push({ arPos: headBlocker.arPos, reason: 'DEFERRED_2B_HEAD_LONG_JUMP' }); continue;
    }
    if ((ctx.claimedCount.get(hTok.pos) || 0) !== 0 || !isAvailPos(hTok.pos)) continue;

    // Validate headBlocker + longest valid monotonic suffix of rawChain!
    const vHead = validateMemberMove({ r: headBlocker, tok: hTok, ctx, book, ch, vs, bhsCh, bhsVs, lang, witnessIdx, diacWitnessIdx, stemIdx, lexIdx });
    if (!vHead.ok) { rejected.push({ arPos: headBlocker.arPos, reason: `DEFERRED_2B_HEAD:${vHead.reason}` }); continue; }

    const fullSeq = [{ r: headBlocker, tok: hTok, v: vHead }];
    for (let idx = rawChain.length - 1; idx >= 0; idx--) {
      const m = rawChain[idx];
      if (!isAvailPos(m.tok.pos)) break;
      const vm = validateMemberMove({ r: m.r, tok: m.tok, ctx, book, ch, vs, bhsCh, bhsVs, lang, witnessIdx, diacWitnessIdx, stemIdx, lexIdx });
      if (!vm.ok) break;
      let monoOk = true;
      for (const acc of fullSeq) {
        if ((m.r.arPos < acc.r.arPos) !== (m.tok.pos < acc.tok.pos)) { monoOk = false; break; }
      }
      if (!monoOk) break;
      fullSeq.unshift({ ...m, v: vm });
    }
    if (fullSeq.length < 2) continue;
    for (const m of fullSeq) chainVisited.add(m.r.id);

    const vsId = `v147_t2b_${vk}_${++setIdx}`;
    const recs = [];
    let okAll = true;
    for (const m of fullSeq) {
      const rec = buildDiffRecordV147({
        slice: sliceName, subSlice: '2B_joint_diff_surface_head_chain', verseSetId: vsId, verseSetSize: fullSeq.length,
        r: m.r, tok: m.tok, targetPos: m.tok.pos, targetLocator: m.v.targetLocator, lang,
        witnessCount: m.v.witnessCount, viaStem: m.v.viaStem, fillNullMorph: !m.r.origMorph
      });
      if (!rec) { okAll = false; break; }
      recs.push(rec);
    }
    if (okAll && recs.length === fullSeq.length) {
      for (const rec of recs) { moves.push(rec); localUsed.add(rec.id); localTargets.add(rec.wmsPrimaryNewPos); }
    }
  }
  return { moves, rejected };
}

// =========================================================================
// TRACK 3: In-Place `orig_morphology IS NULL` Completion + Single-Axis `sourceLocator`-Only Repair
// =========================================================================
function solveVerseTrack3InPlaceAndLocatorV147({
  sliceName, book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected,
  witnessIdx, diacWitnessIdx, stemIdx, lexIdx, excludeRowIds, reservedTargetPositions
}) {
  if (isProtected) return { moves: [], rejected: [] };
  const vk = `${book}:${ch}:${vs}`;
  const ctx = buildVerseContext(book, ch, vs, bhsCh, bhsVs, lang, tokens, rows);
  const moves = [], rejected = [], localUsed = new Set();
  let setIdx = 0;

  for (const r of rows) {
    if (!isEligibleRow(r, ctx.isGreek)) continue;
    if (localUsed.has(r.id) || (excludeRowIds && excludeRowIds.has(r.id))) continue;
    if (r.origPos < 1 || r.origPos > ctx.tokList.length) continue;
    if (!isInPlaceFreeOfOtherClaims(r, r.origPos, rows)) continue;
    if (reservedTargetPositions && reservedTargetPositions.has(r.origPos)) continue;

    const tok = ctx.tokList[r.origPos - 1];
    if (!tok || tok.pos !== r.origPos) continue;
    const sNorm = normStrongs(r.strongsId);
    if (!tokStrongsMatch(tok, sNorm, ctx.isGreek)) continue;

    // 3B: Single-axis sourceLocator-only repair (already passes lexical, lemmaSurface, AND morphology!)
    if (r.st.lexical && r.st.lemmaSurface && r.st.morphology && !r.st.sourceLocator) {
      const br3b = getCleanAnchorBracket(r.arPos, ctx.cleanAnchors, ctx.tokList.length);
      const competing3b = (ctx.rows || []).filter(other => !other.st.overall && other.arPos >= br3b.arMin && other.arPos <= br3b.arMax && normStrongs(other.strongsId) === sNorm);
      if (competing3b.length > 1) {
        rejected.push({ arPos: r.arPos, reason: 'DEFERRED_COMPETING_ALERTED_ROWS_SAME_STRONGS_IN_BRACKET' }); continue;
      }
      if (validateOldLocatorIdentity(r, { book, ch, vs, bhsCh, bhsVs, isGreek: ctx.isGreek })) {
        rejected.push({ arPos: r.arPos, reason: 'DEFERRED_3B_OLD_LOCATOR_IDENTITY' }); continue;
      }
      const targetLocator = ctx.mkLoc(r.origPos);
      if (!validateCanonicalLocator({ locator: targetLocator, isSyntactic: false, lang, book, ch, vs, oshbOsis: ctx.oshbOsis, arPos: r.arPos, origPos: r.origPos, morphSource: r.morphSource, tokenCount: ctx.tokList.length }).ok) {
        rejected.push({ arPos: r.arPos, reason: 'DEFERRED_3B_CANONICAL_LOCATOR' }); continue;
      }
      const rec = buildDiffRecordV147({
        slice: sliceName, subSlice: '3B_single_axis_locator_only', verseSetId: `v147_t3b_${vk}_${++setIdx}`, verseSetSize: 1,
        r, tok, targetPos: r.origPos, targetLocator, lang, witnessCount: 1, viaStem: false, fillNullMorph: false, updateSurface: false
      });
      if (rec) { moves.push(rec); localUsed.add(r.id); }
      continue;
    }

    // 3A: In-place orig_morphology IS NULL completion (requires full contextual + diacritic + Vav guards!)
    if (!r.origMorph) {
      const v = validateMemberMove({ r, tok, ctx, book, ch, vs, bhsCh, bhsVs, lang, witnessIdx, diacWitnessIdx, stemIdx, lexIdx });
      if (!v.ok) { rejected.push({ arPos: r.arPos, reason: `DEFERRED_3A:${v.reason}` }); continue; }
      const rec = buildDiffRecordV147({
        slice: sliceName, subSlice: '3A_in_place_null_morph', verseSetId: `v147_t3a_${vk}_${++setIdx}`, verseSetSize: 1,
        r, tok, targetPos: r.origPos, targetLocator: v.targetLocator, lang,
        witnessCount: v.witnessCount, viaStem: v.viaStem, fillNullMorph: true, updateSurface: true
      });
      if (rec) { moves.push(rec); localUsed.add(r.id); }
    }
  }
  return { moves, rejected };
}

// =========================================================================
// TRACK 4: Exact-Triple Shifted Free Singletons (stem-witnessed & BHS-offset aware)
// =========================================================================
function solveVerseTrack4FreeSingletonsV147({
  sliceName, book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected,
  witnessIdx, diacWitnessIdx, stemIdx, lexIdx, excludeRowIds, reservedTargetPositions
}) {
  if (isProtected) return { moves: [], rejected: [] };
  const vk = `${book}:${ch}:${vs}`;
  const ctx = buildVerseContext(book, ch, vs, bhsCh, bhsVs, lang, tokens, rows);
  const moves = [], rejected = [], localUsed = new Set(), localTargets = new Set();
  let setIdx = 0;

  for (const r of rows) {
    if (localUsed.has(r.id) || (excludeRowIds && excludeRowIds.has(r.id))) continue;
    const tok = ctx.exactTgtById.get(r.id);
    if (!tok) continue;
    if ((ctx.claimedCount.get(tok.pos) || 0) !== 0) continue;
    if (localTargets.has(tok.pos) || (reservedTargetPositions && reservedTargetPositions.has(tok.pos))) continue;

    const v = validateMemberMove({ r, tok, ctx, book, ch, vs, bhsCh, bhsVs, lang, witnessIdx, diacWitnessIdx, stemIdx, lexIdx });
    if (!v.ok) { rejected.push({ arPos: r.arPos, reason: v.reason }); continue; }
    const rec = buildDiffRecordV147({
      slice: sliceName, subSlice: '4A_exact_triple_free_singleton', verseSetId: `v147_t4_${vk}_${++setIdx}`, verseSetSize: 1,
      r, tok, targetPos: tok.pos, targetLocator: v.targetLocator, lang,
      witnessCount: v.witnessCount, viaStem: v.viaStem, fillNullMorph: !r.origMorph
    });
    if (rec) { moves.push(rec); localUsed.add(r.id); localTargets.add(tok.pos); }
  }
  return { moves, rejected };
}

function summarizeSlice(arr) {
  const verses = new Set(arr.map(x => x.vk)).size;
  const subSlices = {}, byLang = {};
  for (const x of arr) { subSlices[x.subSlice] = (subSlices[x.subSlice] || 0) + 1; byLang[x.lang] = (byLang[x.lang] || 0) + 1; }
  return { rows: arr.length, verses, subSlices, byLang };
}

function main() {
  const t0 = Date.now();
  const sqlitePath = resolveSqliteBin();
  if (!fs.existsSync(BASE_V418_DB)) throw new Error(`Missing v418 base DB: ${BASE_V418_DB}`);
  const actualBaseSha = sha256File(BASE_V418_DB);
  if (actualBaseSha !== EXPECTED_V418_SHA) throw new Error(`v418 base DB SHA mismatch: expected ${EXPECTED_V418_SHA}, got ${actualBaseSha}`);

  const protectedSet = loadProtectedAdjudicatedVerses();
  const baseProtectedFp = computeProtectedRegistryFingerprint(BASE_V418_DB, protectedSet, sqlitePath);
  const { oshbByBook, sblByBook } = loadAllSources();

  const statusMap = new Map();
  let totalRows = 0, cleanRows = 0, alertedRows = 0;
  for (const l of fs.readFileSync(BASE_V418_STATUS, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const [id, , , ov, lex, surf, morph, loc] = l.split('\t');
    const st = { overall: ov === '1', lexical: lex === '1', lemmaSurface: surf === '1', morphology: morph === '1', sourceLocator: loc === '1' };
    statusMap.set(id, st);
    totalRows++;
    if (st.overall) cleanRows++; else alertedRows++;
  }

  const witnessIdx = buildOutsideVerseCleanWitnessIndex(BASE_V418_DB, statusMap, sqlitePath, ROOT);
  const tmpSql = path.join(ROOT, 'scratch/_tmp_v147_dump.sql');
  const tmpWm = path.join(ROOT, 'scratch/_tmp_v147_full_wm.tsv');
  const tmpWms = path.join(ROOT, 'scratch/_tmp_v147_full_wms.tsv');
  fs.writeFileSync(tmpSql,
    `.mode tabs\n.headers off\n` +
    `.output ${tmpWm.replace(/\\/g, '/')}\n` +
    `SELECT wm.id, vr.book_id, vr.chapter_num, vr.verse_num, wm.ar_word_position, wm.ar_word, COALESCE(wm.orig_word_position,''), COALESCE(wm.strongs_id,''), COALESCE(wm.orig_word,''), COALESCE(wm.orig_surface,''), COALESCE(wm.orig_morphology,''), COALESCE(wm.morph_pos,''), COALESCE(wm.morph_stem,''), COALESCE(wm.morph_tense,''), COALESCE(wm.morph_voice,''), COALESCE(wm.morph_mood,''), COALESCE(wm.morph_person,''), COALESCE(wm.morph_number,''), COALESCE(wm.morph_gender,''), COALESCE(wm.morph_case,''), COALESCE(wm.verified_locator,''), COALESCE(wm.morph_source,''), COALESCE(wm.verified_source,''), COALESCE(wm.relation_type,'') FROM verses vr JOIN word_mappings wm ON wm.verse_id = vr.id ORDER BY vr.book_id, vr.chapter_num, vr.verse_num, wm.ar_word_position;\n` +
    `.output ${tmpWms.replace(/\\/g, '/')}\n` +
    `SELECT rowid, mapping_id, COALESCE(strongs_id,''), COALESCE(orig_word_position,''), COALESCE(link_role,''), COALESCE(link_order,1), COALESCE(orig_component,''), COALESCE(orig_morphology,''), COALESCE(morph_source,'') FROM word_mapping_strongs ORDER BY mapping_id, link_order;\n`,
    'utf8'
  );
  execFileSync(sqlitePath, [BASE_V418_DB], { input: `.read ${tmpSql.replace(/\\/g, '/')}\n`, maxBuffer: 64 * 1024 * 1024 });

  const wmsByMap = new Map();
  for (const l of fs.readFileSync(tmpWms, 'utf8').replace(/\r/g, '').split('\n')) {
    if (!l.trim()) continue;
    const [rid, mid, sid, opos, role, lord, comp, om, msrc] = l.split('\t');
    if (!wmsByMap.has(mid)) wmsByMap.set(mid, []);
    wmsByMap.get(mid).push({ id: +rid, strongsId: sid || null, origPos: opos ? +opos : null, role: role || null, linkOrder: +lord || 1, origComponent: comp || null, origMorph: om || null, morphSource: msrc || null });
  }
  const byVerse = new Map(), allRows = [];
  for (const l of fs.readFileSync(tmpWm, 'utf8').replace(/\r/g, '').split('\n')) {
    if (!l.trim()) continue;
    const p = l.split('\t');
    const id = p[0], book = +p[1], ch = +p[2], vs = +p[3], vk = `${book}:${ch}:${vs}`;
    const r = {
      id, book, ch, vs, vk, arPos: +p[4], arWord: p[5], origPos: p[6] ? +p[6] : 0,
      strongsId: p[7] || null, origWord: p[8] || null, origSurface: p[9] || null, origMorph: p[10] || null,
      morphPos: p[11] || null, morphStem: p[12] || null, morphTense: p[13] || null, morphVoice: p[14] || null,
      morphMood: p[15] || null, morphPerson: p[16] || null, morphNumber: p[17] || null, morphGender: p[18] || null, morphCase: p[19] || null,
      locator: p[20] || null, morphSource: p[21] || null, verifiedSource: p[22] || null, relType: p[23] || null,
      wms: wmsByMap.get(id) || [], st: statusMap.get(id) || { overall: false }
    };
    if (!byVerse.has(vk)) byVerse.set(vk, []);
    byVerse.get(vk).push(r);
    allRows.push(r);
  }
  const diacWitnessIdx = buildDiacritizedCleanWitnessIndexV146(allRows);
  const stemIdx = buildContentStemWitnessIndexV129(allRows);
  const lexIdx = buildLexiconArabicStemIndexV131(BASE_V418_DB, sqlitePath);

  const t1 = [], t2 = [], t3 = [], t4 = [];
  const deferredReasons = { track1: {}, track2: {}, track3: {}, track4: {} };
  const incRej = (b, reason) => { b[reason] = (b[reason] || 0) + 1; };

  for (const [vk, rows] of byVerse.entries()) {
    if (protectedSet.has(vk)) continue;
    const { book, ch, vs } = rows[0];
    const isGreek = book >= 40;
    const lang = isGreek ? 'greek' : (isBiblicalAramaicVerse(book, ch, vs) ? 'aramaic' : 'hebrew');
    let bhsCh = ch, bhsVs = vs, tokens = null;
    if (isGreek) tokens = sblByBook[book] ? sblByBook[book].get(`${ch}:${vs}`) : null;
    else {
      [bhsCh, bhsVs] = getBhsChapterVerse(book, ch, vs);
      tokens = oshbByBook[book] ? oshbByBook[book].get(`${OT_BOOK_MAP[book]}.${bhsCh}.${bhsVs}`) : null;
    }
    if (!tokens || !tokens.length) continue;

    const usedIds = new Set(), usedTargets = new Set();
    const addM = (arr, ms) => { for (const m of ms) { arr.push(m); usedIds.add(m.id); usedTargets.add(m.wmsPrimaryNewPos); } };

    const r1 = solveVerseTrack1ChainsAndCyclesV147({ sliceName: 'track1_whole_verse_exact_triple_chains_and_cycles', book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, diacWitnessIdx, stemIdx, lexIdx, excludeRowIds: usedIds, reservedTargetPositions: usedTargets });
    addM(t1, r1.moves); for (const x of r1.rejected) incRej(deferredReasons.track1, x.reason);

    const r2 = solveVerseTrack2JointUnblockV147({ sliceName: 'track2_joint_unblock_repeated_and_diff_surface', book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, diacWitnessIdx, stemIdx, lexIdx, excludeRowIds: usedIds, reservedTargetPositions: usedTargets });
    addM(t2, r2.moves); for (const x of r2.rejected) incRej(deferredReasons.track2, x.reason);

    const r3 = solveVerseTrack3InPlaceAndLocatorV147({ sliceName: 'track3_in_place_null_morph_and_canon_locator', book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, diacWitnessIdx, stemIdx, lexIdx, excludeRowIds: usedIds, reservedTargetPositions: usedTargets });
    addM(t3, r3.moves); for (const x of r3.rejected) incRej(deferredReasons.track3, x.reason);

    const r4 = solveVerseTrack4FreeSingletonsV147({ sliceName: 'track4_exact_triple_free_singletons', book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, diacWitnessIdx, stemIdx, lexIdx, excludeRowIds: usedIds, reservedTargetPositions: usedTargets });
    addM(t4, r4.moves); for (const x of r4.rejected) incRej(deferredReasons.track4, x.reason);
  }

  const idSets = [t1, t2, t3, t4].map(a => new Set(a.map(x => x.id)));
  let overlap = 0;
  for (let i = 0; i < idSets.length; i++) for (let j = i + 1; j < idSets.length; j++) for (const id of idSets[i]) if (idSets[j].has(id)) overlap++;
  if (overlap > 0) throw new Error(`Pairwise track overlap detected: ${overlap}`);

  const unionDiffs = [...t1, ...t2, ...t3, ...t4];
  const writeDiff = (relPath, arr) => {
    const full = path.join(ROOT, relPath);
    fs.writeFileSync(full, arr.map(x => JSON.stringify(x)).join('\n') + (arr.length ? '\n' : ''), 'utf8');
    return { path: relPath, sha256: sha256File(full) };
  };

  const f1 = writeDiff('scripts/engine_v1_47_track1_chains_cycles_diff.jsonl', t1);
  const f2 = writeDiff('scripts/engine_v1_47_track2_joint_unblock_diff.jsonl', t2);
  const f3 = writeDiff('scripts/engine_v1_47_track3_inplace_locator_diff.jsonl', t3);
  const f4 = writeDiff('scripts/engine_v1_47_track4_free_singletons_diff.jsonl', t4);
  const fU = writeDiff('scripts/engine_v1_47_union_frozen_diff.jsonl', unionDiffs);

  const buildIsoDb = (relOut, arr) => {
    const outPath = path.join(ROOT, relOut);
    fs.copyFileSync(BASE_V418_DB, outPath);
    if (arr.length > 0) applyV137DiffRecordsAtomically(outPath, arr, sqlitePath);
    const afterFp = computeProtectedRegistryFingerprint(outPath, protectedSet, sqlitePath);
    const eq = verifyProtectedFingerprintsEqual(baseProtectedFp, afterFp);
    if (!eq.identical) throw new Error(`Protected fingerprint drifted on ${relOut}: ${JSON.stringify(eq)}`);
    return { path: relOut, isolatedDbSha256: sha256File(outPath), protectedIdentical: eq };
  };

  const d1 = buildIsoDb('scratch/isolated_v1_47_track1.db', t1);
  const d2 = buildIsoDb('scratch/isolated_v1_47_track2.db', t2);
  const d3 = buildIsoDb('scratch/isolated_v1_47_track3.db', t3);
  const d4 = buildIsoDb('scratch/isolated_v1_47_track4.db', t4);
  const dU = buildIsoDb('scratch/isolated_v1_47_union.db', unionDiffs);

  const sortTop = o => Object.fromEntries(Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, 20));
  const summary = {
    engine: 'Engine v1.47 (Whole-Verse Coupled Multi-Track Solver)',
    accreditedV418Commit: 'a85b10cc2a70acdca743893f3d7a8223cf7b8f32',
    accreditedV418DbSha256: actualBaseSha,
    baselineV418Stats: { totalRows, cleanRows, alertedRows },
    elapsedMs: Date.now() - t0,
    deferredReasonsTop20ByTrack: {
      track1: sortTop(deferredReasons.track1),
      track2: sortTop(deferredReasons.track2),
      track3: sortTop(deferredReasons.track3),
      track4: sortTop(deferredReasons.track4)
    },
    tracks: {
      track1_whole_verse_exact_triple_chains_and_cycles: { ...summarizeSlice(t1), diffPath: f1.path, diffSha256: f1.sha256, isolatedDbSha256: d1.isolatedDbSha256, protectedIdentical: d1.protectedIdentical },
      track2_joint_unblock_repeated_and_diff_surface: { ...summarizeSlice(t2), diffPath: f2.path, diffSha256: f2.sha256, isolatedDbSha256: d2.isolatedDbSha256, protectedIdentical: d2.protectedIdentical },
      track3_in_place_null_morph_and_canon_locator: { ...summarizeSlice(t3), diffPath: f3.path, diffSha256: f3.sha256, isolatedDbSha256: d3.isolatedDbSha256, protectedIdentical: d3.protectedIdentical },
      track4_exact_triple_free_singletons: { ...summarizeSlice(t4), diffPath: f4.path, diffSha256: f4.sha256, isolatedDbSha256: d4.isolatedDbSha256, protectedIdentical: d4.protectedIdentical },
      union_all_four: { ...summarizeSlice(unionDiffs), diffPath: fU.path, diffSha256: fU.sha256, isolatedDbSha256: dU.isolatedDbSha256, protectedIdentical: dU.protectedIdentical, pairwiseOverlap: overlap }
    }
  };
  fs.writeFileSync(path.join(ROOT, 'scripts/engine_v1_47_inventory_and_summary.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8');

  console.log('\n=== Engine v1.47 Whole-Verse Coupled Multi-Track Summary ===');
  console.log('Track 1 (Chains & Cycles):   ', t1.length, 'rows /', summary.tracks.track1_whole_verse_exact_triple_chains_and_cycles.verses, 'verses', JSON.stringify(summary.tracks.track1_whole_verse_exact_triple_chains_and_cycles.subSlices), JSON.stringify(summary.tracks.track1_whole_verse_exact_triple_chains_and_cycles.byLang));
  console.log('Track 2 (Joint Unblock 2A/B):', t2.length, 'rows /', summary.tracks.track2_joint_unblock_repeated_and_diff_surface.verses, 'verses', JSON.stringify(summary.tracks.track2_joint_unblock_repeated_and_diff_surface.subSlices), JSON.stringify(summary.tracks.track2_joint_unblock_repeated_and_diff_surface.byLang));
  console.log('Track 3 (InPlace + Locator): ', t3.length, 'rows /', summary.tracks.track3_in_place_null_morph_and_canon_locator.verses, 'verses', JSON.stringify(summary.tracks.track3_in_place_null_morph_and_canon_locator.subSlices), JSON.stringify(summary.tracks.track3_in_place_null_morph_and_canon_locator.byLang));
  console.log('Track 4 (Free Singletons):   ', t4.length, 'rows /', summary.tracks.track4_exact_triple_free_singletons.verses, 'verses', JSON.stringify(summary.tracks.track4_exact_triple_free_singletons.byLang));
  console.log('UNION (v1.47):               ', unionDiffs.length, 'rows /', summary.tracks.union_all_four.verses, 'verses | overlap:', overlap);
  console.log('Union Diff SHA-256:          ', fU.sha256);
  console.log('Union DB SHA-256:            ', dU.isolatedDbSha256);
  console.log(`Done in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

if (require.main === module) main();

module.exports = {
  solveVerseTrack1ChainsAndCyclesV147,
  solveVerseTrack2JointUnblockV147,
  solveVerseTrack3InPlaceAndLocatorV147,
  solveVerseTrack4FreeSingletonsV147
};
