/**
 * scripts/engine_v1_39_consolidated_slices.cjs
 *
 * Engine v1.39 — Built on Accredited v414 (`a29cbd3b...`, isolated DB `e33f9e88...`),
 * without modifying `mobile/**`, `.github/**`, or building an APK:
 *
 * 4 Pairwise-Disjoint Slices (0 overlap, 0 clean rows touched, 0 AR_SYNTACTIC touched, 0 non-NULL morph overwrites):
 *   - Slice 1 (`slice1_3b_remaining_and_3a_greek_null_morph_heb_grk`):
 *       1A: Greek `DEFERRED_3A_GREEK_NULL_MORPH` — canonical Strong's & NULL-morph completion when exact
 *           surface matches unique SBLGNT token (at curPos or free slot), NEVER overwriting non-NULL morph.
 *       1B: Remaining verified Hebrew `3B` in-place exact-surface Strong's pairs (13 new verified pairs with
 *           canonical `strongsHebrewMap` lemmas + strict Gate 168 collision & anchor-crossing guard).
 *   - Slice 2 (`slice2_d_other_zero_match_taxonomy_and_d1_shifted_heb_grk`):
 *       Complete sub-taxonomy of `D_otherZeroMatchUnaligned` in `engine_v1_39_inventory_and_summary.json`
 *       (`D1` shifted exact-surface diff-Strongs, `D2` plene/defective matres, `D3` prefix-stripped,
 *       `D4` Greek elision/polytonic, `D5` true paraphrase/unaligned), and deterministic repair ONLY on
 *       verified `D1` shifted free slots (using the combined verified Hebrew Strong's pairs across v1.37–v1.39).
 *   - Slice 3 (`slice3_morph_distinct_dup_arabic_peers_heb_grk`):
 *       Focused unblock of `DEFERRED_UNSEPARATED_DUPLICATE_ARABIC_PEER` ONLY when EVERY alerted same-Arabic
 *       peer has a strictly different non-NULL `orig_morphology` (and strict Vav parity for Hebrew/Aramaic!),
 *       moving unique exact-triple rows onto free slots with zero anchor crossing or inversion.
 *   - Slice 4 (`slice4_aramaic_complementary_v139`):
 *       Dedicated Biblical Aramaic track (`lang === 'aramaic'`) applying Slices 1–3 exclusively to Aramaic verses.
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
  greekStrongsMatchesLemma,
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
const { deriveSafeAuditorMorph } = require('./engine_v1_28_consolidated_slices.cjs');
const { buildContentStemWitnessIndexV129 } = require('./engine_v1_29_consolidated_slices.cjs');
const { buildLexiconArabicStemIndexV131, contentMorphStemsV131 } = require('./engine_v1_31_consolidated_slices.cjs');
const { applyV137DiffRecordsAtomically } = require('./engine_v1_37_consolidated_slices.cjs');
const { canonArabicWord } = require('./whole_verse_general_repair_engine.cjs');
require('./ensure_scrivener_tr.cjs');

const ROOT = path.resolve(__dirname, '..');
const BASE_DB = path.join(ROOT, 'scratch/v414_isolated_base.db');
const BASE_STATUS = path.join(ROOT, 'scratch/v414_base_status.tsv');
const EXPECTED_V414_SHA = 'e33f9e889bd0aec0f0a0f9ac1968cd403e704d97e1a622d0a22df85f055effda';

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

const AR_FUNCTION_WORDS = new Set([
  'في','من','الي','علي','على','عن','مع','بين','عند','تحت','فوق','امام','وراء','حول','بعد','قبل','دون','نحو','مثل','ضد','اجل','حتي','لكي',
  'ان','ما','لا','لم','لن','لو','او','ام','بل','ثم','قد','هل','كم','كي','اذ','اذا','كل','بعض','غير','سوي','هذا','هذه','ذلك','تلك','هؤلاء',
  'هو','هي','هم','هن','انت','انتم','انتن','انا','نحن','الذي','التي','الذين','كان','يكون','صار','ليس','فان','وان','ولما','لما','اما','فاما','واما'
]);

// 13 new verified Hebrew Strong's normalization pairs (exact strongsHebrewMap lemmas)
const VERIFIED_HEB_STRONGS_NEW_V139 = new Map([
  ['H8199->H4941', { label: 'shaphat_to_mishpat', lemma: 'מִשְׁפָּט' }],
  ['H3756->H3754', { label: 'false_carmi_to_kerem', lemma: 'כֶּרֶם' }],
  ['H1129->H1121', { label: 'false_banah_to_ben', lemma: 'בֵּן' }],
  ['H2677->H4276', { label: 'chetsi_to_machatsith', lemma: 'מַחֲצִית' }],
  ['H5869->H4599', { label: 'ayin_to_mayan', lemma: 'מַעְיָן' }],
  ['H5787->H5788', { label: 'ivver_to_ivvaron', lemma: 'עִוָּרוֹן' }],
  ['H1581->H1583', { label: 'gamal_to_gamliel', lemma: 'גַּמְלִיאֵל' }],
  ['H6002->H6003', { label: 'amalek_to_amalekite', lemma: 'עֲמָלֵקִי' }],
  ['H8027->H7992', { label: 'shalash_to_shelishi', lemma: 'שְׁלִישִׁי' }],
  ['H2506->H2513', { label: 'cheleq_to_chelqah', lemma: 'חֶלְקָה' }],
  ['H3715->H3716', { label: 'kephira_orthography', lemma: 'כְּפִירָה' }],
  ['H6412->H6413', { label: 'palit_to_peletah', lemma: 'פְּלֵיטָה' }],
  ['H354->H355', { label: 'ayyal_to_ayyalah', lemma: 'אַיָּלָה' }]
]);

// Combined verified Hebrew pairs (v1.37 + v1.38 + v1.39) for Slice 2 D1 shifted exact-surface repair
const VERIFIED_HEB_STRONGS_ALL = new Map([
  ['H6235->H6240', { label: 'hebrew_teen_ten', lemma: 'עָשָׂר' }],
  ['H6240->H6235', { label: 'hebrew_ten_teen', lemma: 'עֶשֶׂר' }],
  ['H3390->H3389', { label: 'jerusalem_ara_to_heb', lemma: strongsHebrewMap.get('H3389') || 'יְרוּשָׁלַ͏ִם' }],
  ['H3389->H3390', { label: 'jerusalem_heb_to_ara', lemma: 'יְרוּשְׁלֵם' }],
  ['H430->H426', { label: 'elohim_to_elah', lemma: 'אֱלָהּ' }],
  ['H426->H430', { label: 'elah_to_elohim', lemma: 'אֱלֹהִים' }],
  ['H136->H113', { label: 'adonay_to_adon', lemma: 'אָדוֹן' }],
  ['H3845->H1121', { label: 'false_libni_to_ben', lemma: 'בֵּן' }],
  ['H1137->H1121', { label: 'false_bani_to_ben', lemma: 'בֵּן' }],
  ['H3878->H3881', { label: 'levi_to_levite', lemma: 'לֵוִיִּי' }],
  ['H3169->H2396', { label: 'hezekiah_orthography', lemma: 'חִזְקִיָּה' }],
  ['H4714->H4713', { label: 'egypt_to_egyptian', lemma: 'מִצְרִי' }],
  ['H606->H376', { label: 'enash_to_ish', lemma: 'אִישׁ' }],
  ['H6698->H6865', { label: 'tyre_orthography', lemma: 'צֹר' }],
  ['H4118->H4120', { label: 'maher_to_meherah', lemma: 'מְהֵרָה' }],
  ['H6485->H6486', { label: 'paqad_to_pequddah', lemma: 'פְּקֻדָּה' }],
  ['H7122->H7125', { label: 'qara_to_qirah', lemma: 'קִרְאָה' }],
  ['H6955->H6956', { label: 'kohath_to_kohathite', lemma: 'קֳהָתִי' }],
  ['H562->H565', { label: 'omer_to_imrah', lemma: 'אִמְרָה' }],
  ['H1401->H1368', { label: 'gibbar_to_gibbor', lemma: 'גִּבּוֹר' }],
  ['H1904->H1905', { label: 'hagar_to_hagrite', lemma: 'הַגְרִי' }],
  ['H5716->H5718', { label: 'adi_to_adaiah', lemma: 'עֲדָיָה' }],
  ...VERIFIED_HEB_STRONGS_NEW_V139.entries()
]);

// Verified Greek NULL-morph canonical Strong's / spelling normalization pairs
const VERIFIED_GRK_NULL_MORPH_V139 = new Map([
  ['G3440', { newStrongs: 'G3441', lemmaBase: 'μονος', canonicalLemma: 'μόνος' }],
  ['G4412', { newStrongs: 'G4413', lemmaBase: 'πρωτος', canonicalLemma: 'πρῶτος' }],
  ['G3427', { newStrongs: 'G1473', lemmaBase: 'εγω', canonicalLemma: 'ἐγώ' }],
  ['G2036', { newStrongs: 'G3004', lemmaBase: 'λεγω', canonicalLemma: 'λέγω' }],
  ['G2046', { newStrongs: 'G3004', lemmaBase: 'λεγω', canonicalLemma: 'λέγω' }],
  ['G4119', { newStrongs: 'G4183', lemmaBase: 'πολυς', canonicalLemma: 'πολύς' }],
  ['G770', { newStrongs: 'G772', lemmaBase: 'ασθενης', canonicalLemma: 'ἀσθενής' }],
  ['G1543', { newStrongs: 'G1543', lemmaBase: 'εκατονταρχος', canonicalLemma: 'ἑκατόνταρχος' }],
  ['G1138', { newStrongs: 'G1138', lemmaBase: 'δαυιδ', canonicalLemma: 'Δαυίδ' }]
]);

const OSIS_NT_BOOK_ID = {
  Matt:40, Mark:41, Luke:42, John:43, Acts:44, Rom:45, '1Cor':46, '2Cor':47, Gal:48, Eph:49,
  Phil:50, Col:51, '1Thess':52, '2Thess':53, '1Tim':54, '2Tim':55, Titus:56, Phlm:57, Heb:58,
  Jas:59, '1Pet':60, '2Pet':61, '1John':62, '2John':63, '3John':64, Jude:65, Rev:66
};

function sha256File(p) { return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'); }
function normNull(v) { return (v === null || v === undefined || v === '') ? null : String(v); }
function normStrongs(s) { return s ? String(s).trim().toUpperCase().replace(/^([HG])0+(\d+)/, '$1$2') : ''; }
function foldGreekBase(s) { return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[’'ʼ]/g, ''); }
function stripMatres(s) { return stripHebrewDiacritics(s || '').replace(/[וי]/g, ''); }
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
function tokStrongsMatch(t, sNorm, isGreek) {
  if (!sNorm) return false;
  if (!isGreek) return Boolean(t.lemma && verifyHebrewStrongsAgainstLemma(sNorm, t.lemma));
  return Boolean(t.lemma && greekStrongsMatchesLemma(sNorm, t.lemma));
}
function getRowClaimedPositions(r) {
  if (!r.st.overall) {
    const s = new Set();
    if (r.origPos && r.origPos > 0) s.add(r.origPos);
    for (const w of r.wms || []) if (w.role !== 'primary' && w.origPos && w.origPos > 0) s.add(w.origPos);
    return [...s].sort((a, b) => a - b);
  }
  return parseLocatorPositions(r.locator, r.origPos, r.wms);
}
function computeInversionSpans(cleanAnchors) {
  const spans = [];
  for (let i = 0; i < cleanAnchors.length; i++) {
    for (let j = i + 1; j < cleanAnchors.length; j++) {
      if (cleanAnchors[j].minPos < cleanAnchors[i].maxPos) {
        spans.push({ arMin: cleanAnchors[i].arPos, arMax: cleanAnchors[j].arPos, posMin: cleanAnchors[j].minPos, posMax: cleanAnchors[i].maxPos });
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
function checkVavParity(r, tok, isGreek) {
  if (isGreek) return true;
  const arC = canonArabicWord(r.arWord || '');
  return /^[وف]/.test(arC) === /^[HA]C\//.test(tok.morph || '');
}

function checkV139Guards({ r, tok, lang, isGreek, witnessIdx, stemIdx, lexIdx, overrideStrongsId }) {
  const strongsCheck = overrideStrongsId || r.strongsId;
  const effMorph = r.origMorph || (tok && tok.morph) || '';
  const arC = canonArabicWord(r.arWord || '');
  const isContent = isContentWordMorph(isGreek, effMorph);

  if (!isGreek && /^[HA](?:C\/)?R$/.test(effMorph)) {
    const isStandardBarePrep = /^(?:[وف])?(?:الى|الي|على|علي|في|من|عن|مع|عند|نحو|بين|تحت|فوق|امام|قدام|وراء|بعد|قبل|حتى|ل|ب|ك)$/.test(arC);
    const extra = HEB_BARE_PREP_STRONGS_EXTRA[strongsCheck];
    if (!isStandardBarePrep && !(extra && extra.has(arC))) return { ok: false, reason: 'DEFERRED_HEBREW_BARE_PREP_NON_BARE_PREP_ARABIC' };
  }
  if (!isGreek && /\/Sp\d/.test(effMorph) && /^(?:[وفبكل]|لل)?ال/.test(arC)) return { ok: false, reason: 'DEFERRED_DEFINITE_ARABIC_ON_SUFFIXED_HEBREW_TOKEN' };
  if (/^(?:[وفبل])?كل$/.test(arC) && !/^(?:H3605|H3606|G3956|G1538)$/.test(strongsCheck || '')) return { ok: false, reason: 'DEFERRED_QUANTIFIER_KULL_WRONG_STRONGS' };
  if (/^(?:[وفل])?قد$/.test(arC) && (isGreek ? /^V-(?:\s|$)/.test(effMorph) : /^[HA](?:C\/)?(?:R\/)?V/.test(effMorph))) return { ok: false, reason: 'DEFERRED_ARABIC_ASPECT_PARTICLE_QAD_ON_VERB' };
  if (/^(?:[وف])?اما$/.test(arC) && (isGreek ? /^(?:P-|RP|RD|RI)(?:\s|$)/.test(effMorph) : /^[HA](?:C\/)?(?:R|P)/.test(effMorph))) return { ok: false, reason: 'DEFERRED_ARABIC_TOPIC_PARTICLE_ON_PREP_OR_PRON' };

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
        for (const st of stems) if (lexBase.has(st)) return { ok: true, witnessCount: 1, viaStem: `lex:${st}` };
      }
    }
  }
  return { ok: false, reason: g.reason || 'DEFERRED_CONTEXTUAL_GUARD' };
}

function buildDiffRecordV139({
  slice, subSlice, verseSetId, verseSetSize,
  r, tok, targetPos, targetLocator, lang, isGreek,
  witnessCount, viaStem, fillNullMorph, newStrongsId, updateOrigWord
}) {
  const primaryWms = (r.wms || []).find(w => w.role === 'primary');
  if (!primaryWms) return null;
  if (fillNullMorph && r.origMorph) return null; // NEVER overwrite non-NULL orig_morphology!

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
  const tokSurf = isGreek ? (tok.surfaceClean || tok.surface || tok.text) : (tok.text || tok.surface);
  if (tokSurf && normNull(tokSurf) !== normNull(r.origSurface)) { before.orig_surface = normNull(r.origSurface); after.orig_surface = normNull(tokSurf); }
  if (newStrongsId && normNull(newStrongsId) !== normNull(r.strongsId)) { before.strongs_id = normNull(r.strongsId); after.strongs_id = normNull(newStrongsId); }
  if (updateOrigWord && normNull(updateOrigWord) !== normNull(r.origWord)) { before.orig_word = normNull(r.origWord); after.orig_word = normNull(updateOrigWord); }
  if (fillNullMorph) {
    if (!tok.morph) return null;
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
    engine: 'v1.39', slice, subSlice, verseSetId, verseSetSize,
    id: r.id, vk: r.vk, lang, arPos: r.arPos, arWord: r.arWord,
    wmsPrimaryId: primaryWms.id, wmsPrimaryOldPos: primaryWms.origPos, wmsPrimaryNewPos: targetPos,
    wmsPrimaryNewStrongs: newStrongsId || null,
    wmsPrimaryNewMorph: fillNullMorph ? tok.morph : null,
    wmsPrimaryNewComp: (tokSurf && normNull(tokSurf) !== normNull(primaryWms.origComponent)) ? tokSurf : null,
    witnessCount, viaStem: Boolean(viaStem), locks, before, after
  };
}

/**
 * SLICE 1: Remaining Verified Hebrew 3B Pairs (in-place) + Greek 3A NULL-Morph Completion
 */
function solveVerseSlice1V139({
  sliceName, book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected,
  witnessIdx, stemIdx, lexIdx, excludeRowIds, reservedTargetPositions
}) {
  if (isProtected) return { moves: [], rejected: [] };
  const isGreek = lang === 'greek';
  const oshbOsis = !isGreek ? OT_BOOK_MAP[book] : null;
  const vk = `${book}:${ch}:${vs}`;
  const mkLoc = (pos) => isGreek ? `SBLGNT:B${String(book).padStart(2, '0')}.C${ch}.V${vs}.w${pos}` : `OSHB:B${String(book).padStart(2, '0')}.C${bhsCh}.V${bhsVs}.w${pos}`;

  const cleanAnchors = [], cleanOccupied = new Set(), alertedOccupied = new Set(), secondaryOccupied = new Set();
  for (const r of rows) {
    const posList = getRowClaimedPositions(r);
    if (r.st.overall) {
      if (posList.length) { cleanAnchors.push({ id: r.id, arPos: r.arPos, minPos: Math.min(...posList), maxPos: Math.max(...posList) }); for (const p of posList) cleanOccupied.add(p); }
    } else {
      if (r.origPos > 0) alertedOccupied.add(r.origPos);
      for (const w of r.wms || []) if (w.role !== 'primary' && w.origPos > 0) secondaryOccupied.add(w.origPos);
    }
  }
  const invSpans = computeInversionSpans(cleanAnchors);

  const moves = [], rejected = [];
  const localTargets = new Set(reservedTargetPositions ? [...reservedTargetPositions] : []);
  let setIdx = 0;

  for (const r of rows) {
    if (r.st.overall) continue;
    if (excludeRowIds && excludeRowIds.has(r.id)) continue;
    if (r.relType === 'ar_syntactic' || !r.strongsId || !r.origSurface) continue;
    if (r.morphSource === 'manual_review' || r.morphSource === 'scrivener_tr' || r.morphSource === 'strongs_lexicon') continue;
    if ((r.wms || []).length !== 1) continue;

    const sNorm = normStrongs(r.strongsId);
    if (tokens.some(t => tokStrongsMatch(t, sNorm, isGreek))) continue;

    if (isGreek) {
      // 1A: Greek 3A NULL-morph completion
      if (r.origMorph) continue;
      const gInfo = VERIFIED_GRK_NULL_MORPH_V139.get(sNorm);
      if (!gInfo) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_1A_GREEK_NULL_MORPH_UNVERIFIED_STRONGS' }); continue; }
      const sm = [];
      for (let i = 0; i < tokens.length; i++) {
        if (tokenConsEq(r, tokens[i], true) && foldGreekBase(tokens[i].lemma || '') === gInfo.lemmaBase) {
          sm.push({ pos: i + 1, tok: tokens[i] });
        }
      }
      if (sm.length !== 1) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_1A_GREEK_NULL_MORPH_NOT_UNIQUE' }); continue; }
      const { pos: targetPos, tok } = sm[0];
      if (targetPos !== r.origPos) {
        if (localTargets.has(targetPos) || cleanOccupied.has(targetPos) || alertedOccupied.has(targetPos) || secondaryOccupied.has(targetPos)) {
          rejected.push({ arPos: r.arPos, reason: 'DEFERRED_1A_TARGET_OCCUPIED' }); continue;
        }
        if (crossesAnyAnchor(r.arPos, targetPos, cleanAnchors) || inAnyInvSpan(r.arPos, targetPos, invSpans)) {
          rejected.push({ arPos: r.arPos, reason: 'DEFERRED_1A_CROSSES_OR_INVERSION' }); continue;
        }
      } else {
        const otherAtPos = rows.some(o => o.id !== r.id && o.origPos === r.origPos);
        if (otherAtPos || cleanOccupied.has(r.origPos) || crossesAnyAnchor(r.arPos, r.origPos, cleanAnchors)) {
          rejected.push({ arPos: r.arPos, reason: 'DEFERRED_1A_IN_PLACE_COLLISION_OR_CROSSING' }); continue;
        }
      }
      const cg = checkV139Guards({ r, tok, lang, isGreek: true, witnessIdx, stemIdx, lexIdx, overrideStrongsId: gInfo.newStrongs });
      if (!cg.ok) { rejected.push({ arPos: r.arPos, reason: cg.reason }); continue; }
      const targetLoc = mkLoc(targetPos);
      const lr = validateCanonicalLocator({
        locator: targetLoc, isSyntactic: false, lang, book: r.book, ch: r.ch, vs: r.vs,
        oshbOsis, arPos: r.arPos, origPos: targetPos, morphSource: r.morphSource, tokenCount: tokens.length
      });
      if (!lr.ok) continue;

      setIdx++;
      const rec = buildDiffRecordV139({
        slice: sliceName, subSlice: '1A_greek_3a_null_morph_completion',
        verseSetId: `${vk}#${sliceName}#S${setIdx}`, verseSetSize: 1,
        r, tok, targetPos, targetLocator: targetLoc, lang, isGreek: true,
        witnessCount: cg.witnessCount, viaStem: cg.viaStem,
        fillNullMorph: true, newStrongsId: gInfo.newStrongs !== sNorm ? gInfo.newStrongs : null,
        updateOrigWord: gInfo.canonicalLemma
      });
      if (rec) { moves.push(rec); localTargets.add(targetPos); }
    } else {
      // 1B: Remaining verified Hebrew 3B pairs (in-place, Gate 168 collision guard preserved!)
      const curTok = (r.origPos >= 1 && r.origPos <= tokens.length) ? tokens[r.origPos - 1] : null;
      if (!curTok || !tokenConsEq(r, curTok, false)) continue;
      const otherAtSamePos = rows.some(o => o.id !== r.id && o.origPos === r.origPos);
      if (otherAtSamePos || cleanOccupied.has(r.origPos) || crossesAnyAnchor(r.arPos, r.origPos, cleanAnchors)) {
        rejected.push({ arPos: r.arPos, reason: 'DEFERRED_1B_IN_PLACE_COLLISION_OR_CROSSING' }); continue;
      }
      const tokNums = extractOshbStrongsNums(curTok);
      if (tokNums.length !== 1) continue;
      const newS = tokNums[0];
      const pairInfo = VERIFIED_HEB_STRONGS_NEW_V139.get(`${sNorm}->${newS}`);
      if (!pairInfo) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_1B_STRONGS_PAIR_NOT_VERIFIED' }); continue; }
      if (r.origMorph && r.origMorph !== curTok.morph) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_1B_NON_NULL_MORPH_MISMATCH' }); continue; }
      const cg = checkV139Guards({ r, tok: curTok, lang, isGreek: false, witnessIdx, stemIdx, lexIdx, overrideStrongsId: newS });
      if (!cg.ok) { rejected.push({ arPos: r.arPos, reason: cg.reason }); continue; }
      const targetLoc = mkLoc(r.origPos);
      const lr = validateCanonicalLocator({
        locator: targetLoc, isSyntactic: false, lang, book: r.book, ch: r.ch, vs: r.vs,
        oshbOsis, arPos: r.arPos, origPos: r.origPos, morphSource: r.morphSource, tokenCount: tokens.length
      });
      if (!lr.ok) continue;

      setIdx++;
      const rec = buildDiffRecordV139({
        slice: sliceName, subSlice: '1B_hebrew_3b_remaining_verified_at_pos',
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

/**
 * SLICE 2: D_otherZeroMatchUnaligned Sub-Taxonomy + Deterministic (D1) Shifted Exact-Surface Verified Strong's Repair
 */
function solveVerseSlice2D1ShiftedV139({
  sliceName, book, ch, vs, bhsCh, bhsVs, lang, tokens, trToks, rows, isProtected,
  witnessIdx, stemIdx, lexIdx, excludeRowIds, reservedTargetPositions, dTaxonomy
}) {
  if (isProtected) return { moves: [], rejected: [] };
  const isGreek = lang === 'greek';
  const oshbOsis = !isGreek ? OT_BOOK_MAP[book] : null;
  const vk = `${book}:${ch}:${vs}`;
  const mkLoc = (pos) => isGreek ? `SBLGNT:B${String(book).padStart(2, '0')}.C${ch}.V${vs}.w${pos}` : `OSHB:B${String(book).padStart(2, '0')}.C${bhsCh}.V${bhsVs}.w${pos}`;

  const cleanAnchors = [], cleanOccupied = new Set(), alertedOccupied = new Set(), secondaryOccupied = new Set();
  for (const r of rows) {
    const posList = getRowClaimedPositions(r);
    if (r.st.overall) {
      if (posList.length) { cleanAnchors.push({ id: r.id, arPos: r.arPos, minPos: Math.min(...posList), maxPos: Math.max(...posList) }); for (const p of posList) cleanOccupied.add(p); }
    } else {
      if (r.origPos > 0) alertedOccupied.add(r.origPos);
      for (const w of r.wms || []) if (w.role !== 'primary' && w.origPos > 0) secondaryOccupied.add(w.origPos);
    }
  }
  const invSpans = computeInversionSpans(cleanAnchors);

  const cands = [], claimCount = new Map(), rejected = [];

  for (const r of rows) {
    if (r.st.overall) continue;
    if (r.relType === 'ar_syntactic' || !r.strongsId || !r.origSurface) continue;
    if (r.morphSource === 'manual_review' || r.morphSource === 'scrivener_tr' || r.morphSource === 'strongs_lexicon') continue;
    const sNorm = normStrongs(r.strongsId);
    if (tokens.some(t => tokStrongsMatch(t, sNorm, isGreek))) continue;

    const curTok = (r.origPos >= 1 && r.origPos <= tokens.length) ? tokens[r.origPos - 1] : null;
    const curSurf = curTok && tokenConsEq(r, curTok, isGreek);
    if (curSurf) continue;

    let inTr = false;
    if (isGreek && Array.isArray(trToks)) {
      const rc = normGreekWord(r.origSurface), rl = normGreekWord(r.origWord);
      inTr = trToks.some(tt => normStrongs(tt.strongs || '') === sNorm || normGreekWord(tt.greek || '') === rc || normGreekWord(tt.greek || '') === rl);
    }
    const arC = canonArabicWord(r.arWord || '');
    if ((isGreek && inTr) || AR_FUNCTION_WORDS.has(arC)) continue;

    // Classify into D sub-taxonomy
    dTaxonomy.totalD++;
    dTaxonomy.byLang[lang]++;

    if (!isGreek) {
      const exactConsToks = [];
      for (let i = 0; i < tokens.length; i++) if (tokenConsEq(r, tokens[i], false)) exactConsToks.push({ pos: i + 1, tok: tokens[i] });
      const rMat = stripMatres(r.origSurface);
      const matAny = rMat.length >= 2 && tokens.some(t => stripMatres(t.text || '') === rMat);
      const rStrip = stripHebrewDiacritics(r.origSurface).replace(/^[ובלכמה]/, '');
      const prefAny = rStrip.length >= 2 && tokens.some(t => stripHebrewDiacritics(t.text || '').replace(/^[ובלכמה]/, '') === rStrip);

      if (exactConsToks.length > 0) {
        dTaxonomy.D1_hebrew_shifted_exact_surface_diff_strongs++;
        // Deterministic D1 repair ONLY when unique token, free target, verified Hebrew Strong's pair, & monotonic!
        if (excludeRowIds && excludeRowIds.has(r.id)) continue;
        if ((r.wms || []).length !== 1) continue;
        if (exactConsToks.length !== 1) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D1_NOT_UNIQUE_EXACT_SURFACE' }); continue; }
        const { pos: targetPos, tok } = exactConsToks[0];
        if (targetPos === r.origPos) continue;
        const tokNums = extractOshbStrongsNums(tok);
        if (tokNums.length !== 1) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D1_COMPOUND_STRONGS' }); continue; }
        const newS = tokNums[0];
        const pairInfo = VERIFIED_HEB_STRONGS_ALL.get(`${sNorm}->${newS}`);
        if (!pairInfo) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D1_STRONGS_PAIR_NOT_VERIFIED' }); continue; }
        if (r.origMorph && r.origMorph !== tok.morph) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D1_NON_NULL_MORPH_MISMATCH' }); continue; }
        if ((reservedTargetPositions && reservedTargetPositions.has(targetPos)) || cleanOccupied.has(targetPos) || alertedOccupied.has(targetPos) || secondaryOccupied.has(targetPos)) {
          rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D1_TARGET_OCCUPIED' }); continue;
        }
        if (crossesAnyAnchor(r.arPos, targetPos, cleanAnchors) || inAnyInvSpan(r.arPos, targetPos, invSpans)) {
          rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D1_CROSSES_OR_INVERSION' }); continue;
        }
        const cg = checkV139Guards({ r, tok, lang, isGreek: false, witnessIdx, stemIdx, lexIdx, overrideStrongsId: newS });
        if (!cg.ok) { rejected.push({ arPos: r.arPos, reason: cg.reason }); continue; }

        cands.push({ r, tok, targetPos, newS, lemma: pairInfo.lemma, witnessCount: cg.witnessCount, viaStem: cg.viaStem });
        claimCount.set(targetPos, (claimCount.get(targetPos) || 0) + 1);
      } else if (matAny) {
        dTaxonomy.D2_hebrew_plene_defective_matres_match++;
      } else if (prefAny) {
        dTaxonomy.D3_hebrew_prefix_stripped_match++;
      } else {
        dTaxonomy.D5_true_paraphrase_or_unaligned++;
      }
    } else {
      const rf = foldGreekBase(r.origSurface);
      const gFold = rf.length >= 2 && tokens.some(t => foldGreekBase(t.surfaceClean || t.surface || '') === rf);
      if (gFold) dTaxonomy.D4_greek_elision_or_polytonic_fold++;
      else dTaxonomy.D5_true_paraphrase_or_unaligned++;
    }
  }

  const moves = [];
  let setIdx = 0;
  for (const c of cands) {
    if (claimCount.get(c.targetPos) > 1) { rejected.push({ arPos: c.r.arPos, reason: 'DEFERRED_D1_MULTI_CLAIMANT' }); continue; }
    const targetLoc = mkLoc(c.targetPos);
    const lr = validateCanonicalLocator({
      locator: targetLoc, isSyntactic: false, lang, book: c.r.book, ch: c.r.ch, vs: c.r.vs,
      oshbOsis, arPos: c.r.arPos, origPos: c.targetPos, morphSource: c.r.morphSource, tokenCount: tokens.length
    });
    if (!lr.ok) continue;
    setIdx++;
    const rec = buildDiffRecordV139({
      slice: sliceName, subSlice: '2A_d1_hebrew_shifted_verified_strongs_free',
      verseSetId: `${vk}#${sliceName}#S${setIdx}`, verseSetSize: 1,
      r: c.r, tok: c.tok, targetPos: c.targetPos, targetLocator: targetLoc, lang, isGreek: false,
      witnessCount: c.witnessCount, viaStem: c.viaStem,
      fillNullMorph: !c.r.origMorph, newStrongsId: c.newS, updateOrigWord: c.lemma
    });
    if (rec) moves.push(rec);
  }
  return { moves, rejected };
}

/**
 * SLICE 3: Morphologically-Disambiguated Unseparated Duplicate Arabic Peers (Free Targets Only, Vav Parity Enforced)
 */
function solveVerseSlice3MorphDistinctDupV139({
  sliceName, book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected,
  witnessIdx, stemIdx, lexIdx, excludeRowIds, reservedTargetPositions
}) {
  if (isProtected) return { moves: [], rejected: [] };
  const isGreek = lang === 'greek';
  const oshbOsis = !isGreek ? OT_BOOK_MAP[book] : null;
  const vk = `${book}:${ch}:${vs}`;
  const mkLoc = (pos) => isGreek ? `SBLGNT:B${String(book).padStart(2, '0')}.C${ch}.V${vs}.w${pos}` : `OSHB:B${String(book).padStart(2, '0')}.C${bhsCh}.V${bhsVs}.w${pos}`;

  const cleanAnchors = [], cleanOccupied = new Set(), alertedOccupied = new Set(), secondaryOccupied = new Set();
  for (const r of rows) {
    const posList = getRowClaimedPositions(r);
    if (r.st.overall) {
      if (posList.length) { cleanAnchors.push({ id: r.id, arPos: r.arPos, minPos: Math.min(...posList), maxPos: Math.max(...posList) }); for (const p of posList) cleanOccupied.add(p); }
    } else {
      if (r.origPos > 0) alertedOccupied.add(r.origPos);
      for (const w of r.wms || []) if (w.role !== 'primary' && w.origPos > 0) secondaryOccupied.add(w.origPos);
    }
  }
  const invSpans = computeInversionSpans(cleanAnchors);

  const cands = [], claimCount = new Map(), rejected = [];
  for (const r of rows) {
    if (r.st.overall) continue;
    if (excludeRowIds && excludeRowIds.has(r.id)) continue;
    if (r.relType === 'ar_syntactic' || !r.strongsId || !r.origSurface || !r.origMorph) continue;
    if (r.morphSource === 'manual_review' || r.morphSource === 'scrivener_tr' || r.morphSource === 'strongs_lexicon') continue;

    const sNorm = normStrongs(r.strongsId);
    const exactToks = [];
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      if (tokStrongsMatch(t, sNorm, isGreek) && tokenConsEq(r, t, isGreek) && r.origMorph === t.morph) {
        exactToks.push({ pos: i + 1, tok: t });
      }
    }
    if (exactToks.length !== 1) continue;
    const { pos: targetPos, tok } = exactToks[0];
    if (targetPos === r.origPos) continue;

    // Must have >= 1 unseparated alerted same-Arabic peer, AND EVERY such peer must have strictly different non-NULL origMorph!
    const arC = canonArabicWord(r.arWord || '');
    const peers = rows.filter(o => o.id !== r.id && !o.st.overall && canonArabicWord(o.arWord || '') === arC);
    if (peers.length === 0) continue;
    const hasUnsep = peers.some(p => {
      const lo = Math.min(r.arPos, p.arPos), hi = Math.max(r.arPos, p.arPos);
      return !cleanAnchors.some(a => a.arPos > lo && a.arPos < hi);
    });
    if (!hasUnsep) continue;
    if (!peers.every(p => p.origMorph && p.origMorph !== r.origMorph)) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_3_SAME_OR_NULL_PEER_MORPH' }); continue;
    }

    // Strict Vav parity for Hebrew/Aramaic (blocks 1 Sam 16:7 #27 إِلَى on HC/R!)
    if (!checkVavParity(r, tok, isGreek)) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_3_VAV_PARITY_MISMATCH' }); continue;
    }

    if ((reservedTargetPositions && reservedTargetPositions.has(targetPos)) || cleanOccupied.has(targetPos) || alertedOccupied.has(targetPos) || secondaryOccupied.has(targetPos)) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_3_TARGET_OCCUPIED' }); continue;
    }
    if (crossesAnyAnchor(r.arPos, targetPos, cleanAnchors) || inAnyInvSpan(r.arPos, targetPos, invSpans)) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_3_CROSSES_OR_INVERSION' }); continue;
    }
    if (r.locator) {
      const oldErr = validateOldLocatorIdentity(r, { book: r.book, ch: r.ch, vs: r.vs, bhsCh, bhsVs, isGreek });
      if (oldErr) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_3_OLD_LOCATOR_INVALID' }); continue; }
    }
    const cg = checkV139Guards({ r, tok, lang, isGreek, witnessIdx, stemIdx, lexIdx });
    if (!cg.ok) { rejected.push({ arPos: r.arPos, reason: cg.reason }); continue; }

    cands.push({ r, tok, targetPos, witnessCount: cg.witnessCount, viaStem: cg.viaStem });
    claimCount.set(targetPos, (claimCount.get(targetPos) || 0) + 1);
  }

  // Enforce monotonicity among slice-3 candidates too
  cands.sort((a, b) => a.r.arPos - b.r.arPos);
  const crossedIds = new Set();
  for (let i = 0; i < cands.length; i++) {
    for (let j = i + 1; j < cands.length; j++) {
      if (cands[i].targetPos >= cands[j].targetPos) { crossedIds.add(cands[i].r.id); crossedIds.add(cands[j].r.id); }
    }
  }

  const moves = [];
  let setIdx = 0;
  for (const c of cands) {
    if (claimCount.get(c.targetPos) > 1 || crossedIds.has(c.r.id)) {
      rejected.push({ arPos: c.r.arPos, reason: 'DEFERRED_3_MULTI_CLAIMANT_OR_CROSSING' }); continue;
    }
    const targetLoc = mkLoc(c.targetPos);
    const lr = validateCanonicalLocator({
      locator: targetLoc, isSyntactic: false, lang, book: c.r.book, ch: c.r.ch, vs: c.r.vs,
      oshbOsis, arPos: c.r.arPos, origPos: c.targetPos, morphSource: c.r.morphSource, tokenCount: tokens.length
    });
    if (!lr.ok) continue;
    setIdx++;
    const rec = buildDiffRecordV139({
      slice: sliceName, subSlice: '3A_morph_distinct_dup_arabic_peer_free',
      verseSetId: `${vk}#${sliceName}#S${setIdx}`, verseSetSize: 1,
      r: c.r, tok: c.tok, targetPos: c.targetPos, targetLocator: targetLoc, lang, isGreek,
      witnessCount: c.witnessCount, viaStem: c.viaStem, fillNullMorph: false
    });
    if (rec) moves.push(rec);
  }
  return { moves, rejected };
}

function runIsolatedV139() {
  const t0 = Date.now();
  const sqlitePath = resolveSqliteBin();

  const actualBaseSha = sha256File(BASE_DB);
  if (actualBaseSha !== EXPECTED_V414_SHA) {
    throw new Error(`v414 baseline DB SHA mismatch: expected ${EXPECTED_V414_SHA}, got ${actualBaseSha}`);
  }
  console.log(`Verified v414 isolated DB SHA-256: ${actualBaseSha}`);

  const protectedSet = loadProtectedAdjudicatedVerses();
  const baseProtectedFp = computeProtectedRegistryFingerprint(BASE_DB, protectedSet, sqlitePath);
  const { oshbByBook, sblByBook } = loadAllSources();

  const trRaw = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/data/gnt_scrivener.json'), 'utf8'));
  const trByVk = new Map();
  for (const item of trRaw) {
    const bId = OSIS_NT_BOOK_ID[item.book_name_osis];
    if (bId && item.chapter && item.verse) trByVk.set(`${bId}:${item.chapter}:${item.verse}`, item.words || []);
  }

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
  const tmpSql = path.join(ROOT, 'scratch/_tmp_v139_dump.sql');
  const tmpWm = path.join(ROOT, 'scratch/_tmp_v139_wm.tsv');
  const tmpWms = path.join(ROOT, 'scratch/_tmp_v139_wms.tsv');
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
      morphMood: p[15] || null, morphPerson: p[16] || null, morphNumber: p[17] || null, morphGender: p[18] || null,
      morphCase: p[19] || null, locator: p[20] || null, morphSource: p[21] || null, verifiedSource: p[22] || null,
      relType: p[23] || null, wms: wmsByMap.get(id) || [],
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

  const dOtherZeroMatchSubTaxonomy = {
    totalD: 0,
    byLang: { hebrew: 0, aramaic: 0, greek: 0 },
    D1_hebrew_shifted_exact_surface_diff_strongs: 0,
    D2_hebrew_plene_defective_matres_match: 0,
    D3_hebrew_prefix_stripped_match: 0,
    D4_greek_elision_or_polytonic_fold: 0,
    D5_true_paraphrase_or_unaligned: 0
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
    const trToks = isGreek ? trByVk.get(vk) : null;

    const usedIds = new Set(), usedTargets = new Set();
    const addMoves = (arr, ms) => { for (const m of ms) { arr.push(m); usedIds.add(m.id); usedTargets.add(m.wmsPrimaryNewPos); } };

    if (lang === 'aramaic') {
      const r4a = solveVerseSlice1V139({ sliceName: 'slice4_aramaic_complementary_v139', book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexIdx, excludeRowIds: usedIds, reservedTargetPositions: usedTargets });
      addMoves(s4, r4a.moves); for (const x of r4a.rejected) incRej(deferredReasons.slice4, x.reason);
      const r4b = solveVerseSlice2D1ShiftedV139({ sliceName: 'slice4_aramaic_complementary_v139', book, ch, vs, bhsCh, bhsVs, lang, tokens, trToks: null, rows, isProtected: false, witnessIdx, stemIdx, lexIdx, excludeRowIds: usedIds, reservedTargetPositions: usedTargets, dTaxonomy: dOtherZeroMatchSubTaxonomy });
      addMoves(s4, r4b.moves); for (const x of r4b.rejected) incRej(deferredReasons.slice4, x.reason);
      const r4c = solveVerseSlice3MorphDistinctDupV139({ sliceName: 'slice4_aramaic_complementary_v139', book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexIdx, excludeRowIds: usedIds, reservedTargetPositions: usedTargets });
      addMoves(s4, r4c.moves); for (const x of r4c.rejected) incRej(deferredReasons.slice4, x.reason);
    } else {
      const r1 = solveVerseSlice1V139({ sliceName: 'slice1_3b_remaining_and_3a_greek_null_morph_heb_grk', book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexIdx, excludeRowIds: usedIds, reservedTargetPositions: usedTargets });
      addMoves(s1, r1.moves); for (const x of r1.rejected) incRej(deferredReasons.slice1, x.reason);
      const r2 = solveVerseSlice2D1ShiftedV139({ sliceName: 'slice2_d_other_zero_match_taxonomy_and_d1_shifted_heb_grk', book, ch, vs, bhsCh, bhsVs, lang, tokens, trToks, rows, isProtected: false, witnessIdx, stemIdx, lexIdx, excludeRowIds: usedIds, reservedTargetPositions: usedTargets, dTaxonomy: dOtherZeroMatchSubTaxonomy });
      addMoves(s2, r2.moves); for (const x of r2.rejected) incRej(deferredReasons.slice2, x.reason);
      const r3 = solveVerseSlice3MorphDistinctDupV139({ sliceName: 'slice3_morph_distinct_dup_arabic_peers_heb_grk', book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexIdx, excludeRowIds: usedIds, reservedTargetPositions: usedTargets });
      addMoves(s3, r3.moves); for (const x of r3.rejected) incRej(deferredReasons.slice3, x.reason);
    }
  }

  const idSets = [s1, s2, s3, s4].map(a => new Set(a.map(x => x.id)));
  let overlap = 0;
  for (let i = 0; i < idSets.length; i++) for (let j = i + 1; j < idSets.length; j++) for (const id of idSets[i]) if (idSets[j].has(id)) overlap++;
  if (overlap > 0) throw new Error(`Pairwise slice overlap detected: ${overlap}`);

  const unionDiffs = [...s1, ...s2, ...s3, ...s4];
  const writeDiff = (relPath, arr) => {
    const full = path.join(ROOT, relPath);
    fs.writeFileSync(full, arr.map(x => JSON.stringify(x)).join('\n') + (arr.length ? '\n' : ''), 'utf8');
    return { path: relPath, sha256: sha256File(full) };
  };

  const f1 = writeDiff('scripts/engine_v1_39_slice1_3b_3a_null_diff.jsonl', s1);
  const f2 = writeDiff('scripts/engine_v1_39_slice2_d1_shifted_diff.jsonl', s2);
  const f3 = writeDiff('scripts/engine_v1_39_slice3_morph_dup_diff.jsonl', s3);
  const f4 = writeDiff('scripts/engine_v1_39_slice4_aramaic_diff.jsonl', s4);
  const fU = writeDiff('scripts/engine_v1_39_union_frozen_diff.jsonl', unionDiffs);

  const buildIsoDb = (relOut, arr) => {
    const outPath = path.join(ROOT, relOut);
    fs.copyFileSync(BASE_DB, outPath);
    if (arr.length > 0) applyV137DiffRecordsAtomically(outPath, arr, sqlitePath);
    const afterFp = computeProtectedRegistryFingerprint(outPath, protectedSet, sqlitePath);
    const eq = verifyProtectedFingerprintsEqual(baseProtectedFp, afterFp);
    if (!eq.identical) throw new Error(`Protected fingerprint drifted on ${relOut}: ${JSON.stringify(eq)}`);
    return { path: relOut, isolatedDbSha256: sha256File(outPath), protectedIdentical: eq };
  };

  const d1 = buildIsoDb('scratch/isolated_v1_39_slice1.db', s1);
  const d2 = buildIsoDb('scratch/isolated_v1_39_slice2.db', s2);
  const d3 = buildIsoDb('scratch/isolated_v1_39_slice3.db', s3);
  const d4 = buildIsoDb('scratch/isolated_v1_39_slice4.db', s4);
  const dU = buildIsoDb('scratch/isolated_v1_39_union.db', unionDiffs);

  const summarize = (arr, fObj, dObj) => {
    const byLang = {}, subSlices = {};
    for (const x of arr) { byLang[x.lang] = (byLang[x.lang] || 0) + 1; subSlices[x.subSlice] = (subSlices[x.subSlice] || 0) + 1; }
    return { rows: arr.length, verses: new Set(arr.map(x => x.vk)).size, subSlices, byLang, diffPath: fObj.path, diffSha256: fObj.sha256, isolatedDbSha256: dObj.isolatedDbSha256, protectedIdentical: dObj.protectedIdentical };
  };
  const sortTop = (obj, lim = 25) => Object.fromEntries(Object.entries(obj).sort((a, b) => b[1] - a[1]).slice(0, lim));

  const summary = {
    engine: 'Engine v1.39',
    accreditedV414Commit: 'a29cbd3b8f704313a4e1e61229e0ab31d255c150',
    accreditedV414DbSha256: actualBaseSha,
    baselineV414Stats: { totalRows, cleanRows, alertedRows },
    elapsedMs: Date.now() - t0,
    dOtherZeroMatchSubTaxonomy,
    deferredReasonsBySlice: {
      slice1: sortTop(deferredReasons.slice1, 25),
      slice2: sortTop(deferredReasons.slice2, 25),
      slice3: sortTop(deferredReasons.slice3, 25),
      slice4: sortTop(deferredReasons.slice4, 25)
    },
    slices: {
      slice1_3b_remaining_and_3a_greek_null_morph_heb_grk: summarize(s1, f1, d1),
      slice2_d_other_zero_match_taxonomy_and_d1_shifted_heb_grk: summarize(s2, f2, d2),
      slice3_morph_distinct_dup_arabic_peers_heb_grk: summarize(s3, f3, d3),
      slice4_aramaic_complementary_v139: summarize(s4, f4, d4),
      union_all_four: { ...summarize(unionDiffs, fU, dU), pairwiseOverlap: overlap }
    }
  };
  fs.writeFileSync(path.join(ROOT, 'scripts/engine_v1_39_inventory_and_summary.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8');

  console.log('\n=== ENGINE v1.39 CONSOLIDATED 4-SLICE FROZEN DIFFS & ISOLATED DBs ===');
  console.log(`Slice 1 (3B+3A-NULL)     : ${s1.length} rows / ${summary.slices.slice1_3b_remaining_and_3a_greek_null_morph_heb_grk.verses} verses | sub=${JSON.stringify(summary.slices.slice1_3b_remaining_and_3a_greek_null_morph_heb_grk.subSlices)}`);
  console.log(`Slice 2 (D1 Shifted)     : ${s2.length} rows / ${summary.slices.slice2_d_other_zero_match_taxonomy_and_d1_shifted_heb_grk.verses} verses | sub=${JSON.stringify(summary.slices.slice2_d_other_zero_match_taxonomy_and_d1_shifted_heb_grk.subSlices)}`);
  console.log(`Slice 3 (Morph-Dup)      : ${s3.length} rows / ${summary.slices.slice3_morph_distinct_dup_arabic_peers_heb_grk.verses} verses | sub=${JSON.stringify(summary.slices.slice3_morph_distinct_dup_arabic_peers_heb_grk.subSlices)}`);
  console.log(`Slice 4 (Aramaic)        : ${s4.length} rows / ${summary.slices.slice4_aramaic_complementary_v139.verses} verses | sub=${JSON.stringify(summary.slices.slice4_aramaic_complementary_v139.subSlices)}`);
  console.log(`Union (1+2+3+4, ov=0)    : ${unionDiffs.length} rows / ${summary.slices.union_all_four.verses} verses | byLang=${JSON.stringify(summary.slices.union_all_four.byLang)}`);
  console.log(`Union Diff SHA-256       : ${fU.sha256}`);
  console.log(`Union Isolated DB SHA    : ${dU.isolatedDbSha256}`);
  console.log(`D Sub-Taxonomy           : ${JSON.stringify(dOtherZeroMatchSubTaxonomy)}`);
  console.log(`Elapsed                  : ${summary.elapsedMs}ms`);
}

if (require.main === module) {
  runIsolatedV139();
}

module.exports = {
  solveVerseSlice1V139,
  solveVerseSlice2D1ShiftedV139,
  solveVerseSlice3MorphDistinctDupV139
};
