/**
 * scripts/engine_v1_40_consolidated_slices.cjs
 *
 * Engine v1.40 — Built on Frozen Engine v1.39 (`8f3380ff...`, isolated DB `b69c5f28...`),
 * without modifying v414 (`e33f9e88...`), `mobile/**`, `.github/**`, or building an APK.
 *
 * 4 Pairwise-Disjoint Slices (0 overlap, 0 clean rows touched, 0 AR_SYNTACTIC touched, 0 non-NULL morph overwrites):
 *   - Slice 1 (`slice1_d1_hebrew_expanded_verified_pairs`):
 *       Expands D1 (`DEFERRED_D1_STRONGS_PAIR_NOT_VERIFIED`: 3,242) using 32 newly verified Hebrew Strong's pairs
 *       with canonical `strongsHebrewMap` lemmas, exact consonantal surface match, unique shifted free slot,
 *       zero anchor crossing/inversion, strict Vav parity, and independent outside-verse Arabic witness.
 *   - Slice 2 (`slice2_d2_hebrew_plene_defective_matres`):
 *       Deterministic Hebrew plene/defective matres-lectionis (`ו`/`י`) matching (`D2`) strictly restricted to
 *       lexically verified pairs (preventing accidental matres collisions such as `H1961->H3068`), requiring
 *       unique match, free/non-colliding slot, zero anchor crossing, strict Vav parity, and outside-verse witness.
 *   - Slice 3 (`slice3_d3_hebrew_prefix_and_d4_greek_fold`):
 *       3A: Verified Hebrew prefix-stripped / corrupted-prefix-artifact pairs (`D3`) with strict prefix/Vav/article
 *           compatibility against the Arabic word.
 *       3B: Greek polytonic/case/accent/movable-nu-sigma fold (`D4`) on 12 verified canonical Greek Strong's pairs,
 *           requiring unique match, compatible/NULL morphology, free/non-colliding slot, zero anchor crossing,
 *           and independent outside-verse Arabic witness.
 *   - Slice 4 (`slice4_d1_aramaic_verified_pairs`):
 *       Dedicated Biblical Aramaic `D1` track (`lang === 'aramaic'`) on verified Aramaic Strong's pairs.
 *       `D5` (true paraphrase / unaligned) remains 100% deferred.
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
  strongsHebrewMap,
  strongsGreekMap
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
const BASE_V139_DB = path.join(ROOT, 'scratch/isolated_v1_39_union.db');
const BASE_V139_STATUS = path.join(ROOT, 'scratch/v1_39_union_status.tsv');
const EXPECTED_V139_SHA = 'b69c5f28ef27f144c6fd13fae20e5cfa03cf6c8d28c7ceaa432688cf010572f1';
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

function canonHebLemma(sid) { return strongsHebrewMap.get(sid) || null; }
function canonGrkLemma(sid) { return strongsGreekMap.get(sid) || null; }

// Slice 1: 32 newly verified Hebrew Strong's pairs for D1 shifted exact-surface repair
const VERIFIED_D1_HEB_V140 = new Map([
  ['H3068->H3069', { label: 'yhwh_qere_elohim', lemma: canonHebLemma('H3069') }],
  ['H4437->H4427', { label: 'ara_malku_to_malak', lemma: canonHebLemma('H4427') }],
  ['H6189->H6190', { label: 'arel_to_orlah', lemma: canonHebLemma('H6190') }],
  ['H1859->H1755', { label: 'ara_dar_to_dor', lemma: canonHebLemma('H1755') }],
  ['H2931->H2930', { label: 'tame_adj_to_verb', lemma: canonHebLemma('H2930') }],
  ['H29->H1',      { label: 'false_abiyah_to_av', lemma: canonHebLemma('H1') }],
  ['H400->H3978',  { label: 'okel_to_maakal', lemma: canonHebLemma('H3978') }],
  ['H7628->H7633', { label: 'shevi_to_shivyah', lemma: canonHebLemma('H7633') }],
  ['H4515->H4514', { label: 'minal_to_manul', lemma: canonHebLemma('H4514') }],
  ['H3731->H3732', { label: 'kaphtor_to_kaphtori', lemma: canonHebLemma('H3732') }],
  ['H5695->H5699', { label: 'egel_to_agalah', lemma: canonHebLemma('H5699') }],
  ['H6381->H6382', { label: 'pala_to_pele', lemma: canonHebLemma('H6382') }],
  ['H5957->H5769', { label: 'ara_alam_to_olam', lemma: canonHebLemma('H5769') }],
  ['H6429->H6430', { label: 'peleshet_to_pelishti', lemma: canonHebLemma('H6430') }],
  ['H8247->H8246', { label: 'shaqed_noun_to_verb', lemma: canonHebLemma('H8246') }],
  ['H2403->H2401', { label: 'chattaah_orthography', lemma: canonHebLemma('H2401') }],
  ['H340->H341',   { label: 'ayav_to_oyev', lemma: canonHebLemma('H341') }],
  ['H351->H349',   { label: 'eykoh_to_eyk', lemma: canonHebLemma('H349') }],
  ['H8058->H8059', { label: 'shamat_to_shemittah', lemma: canonHebLemma('H8059') }],
  ['H4437->H4428', { label: 'ara_malku_to_melek', lemma: canonHebLemma('H4428') }],
  ['H4022->H4023', { label: 'meged_to_megiddo', lemma: canonHebLemma('H4023') }],
  ['H3803->H3805', { label: 'katar_to_koteret', lemma: canonHebLemma('H3805') }],
  ['H5731->H5729', { label: 'eden_orthography', lemma: canonHebLemma('H5729') }],
  ['H4437->H4438', { label: 'ara_malku_to_malkut', lemma: canonHebLemma('H4438') }],
  ['H5020->H5019', { label: 'nebuchadnezzar_orthography', lemma: canonHebLemma('H5019') }],
  ['H6933->H6934', { label: 'qadmay_to_qadmiel', lemma: canonHebLemma('H6934') }],
  ['H3908->H3907', { label: 'lachash_noun_to_verb', lemma: canonHebLemma('H3907') }],
  ['H2270->H2267', { label: 'chaver_to_chever', lemma: canonHebLemma('H2267') }],
  ['H4708->H4709', { label: 'mitspeh_to_mitspah', lemma: canonHebLemma('H4709') }],
  ['H121->H120',   { label: 'adam_proper_to_common', lemma: canonHebLemma('H120') }],
  ['H6951->H6952', { label: 'qahal_to_qehillah', lemma: canonHebLemma('H6952') }],
  ['H5647->H5650', { label: 'avad_to_eved', lemma: canonHebLemma('H5650') }]
]);

// Slice 2: Verified Hebrew plene/defective matres-lectionis pairs (D2)
const VERIFIED_D2_MATRES_V140 = new Map([
  ['H582->H376',   { label: 'enosh_to_ish_anshei', lemma: canonHebLemma('H376') }],
  ['H5237->H5236', { label: 'nokri_to_nekar', lemma: canonHebLemma('H5236') }],
  ['H2438->H2361', { label: 'chiram_to_churam', lemma: canonHebLemma('H2361') }],
  ['H1077->H1097', { label: 'bal_to_beli', lemma: canonHebLemma('H1097') }],
  ['H1859->H1755', { label: 'ara_dar_to_dor_matres', lemma: canonHebLemma('H1755') }],
  ['H7032->H6963', { label: 'ara_qal_to_qol', lemma: canonHebLemma('H6963') }],
  ['H7074->H7073', { label: 'qenizzi_to_qenaz', lemma: canonHebLemma('H7073') }],
  ['H1074->H1075', { label: 'bokeru_to_bikri', lemma: canonHebLemma('H1075') }],
  ['H3206->H3211', { label: 'yeled_to_yalid', lemma: canonHebLemma('H3211') }],
  ['H2850->H2845', { label: 'chitti_to_chet', lemma: canonHebLemma('H2845') }],
  ['H6871->H6881', { label: 'tseruah_to_tsorah', lemma: canonHebLemma('H6881') }],
  ['H6003->H6002', { label: 'amaleqi_to_amaleq', lemma: canonHebLemma('H6002') }],
  ['H7937->H7910', { label: 'shakar_to_shikkor', lemma: canonHebLemma('H7910') }],
  ['H5117->H3240', { label: 'nuach_to_yanach', lemma: canonHebLemma('H3240') }],
  ['H251->H283',   { label: 'ach_to_achyo', lemma: canonHebLemma('H283') }],
  ['H2525->H2552', { label: 'cham_to_chamam', lemma: canonHebLemma('H2552') }],
  ['H8671->H8672', { label: 'teshii_to_tesha', lemma: canonHebLemma('H8672') }]
]);

// Slice 3A: Verified Hebrew prefix-stripped / corrupted-prefix-artifact pairs (D3)
const VERIFIED_D3_PREFIX_V140 = new Map([
  ['H587->H5168',  { label: 'anachnu_to_nachnu', lemma: canonHebLemma('H5168') }],
  ['H4541->H4539', { label: 'massekah_to_masak', lemma: canonHebLemma('H4539') }],
  ['H1145->H3227', { label: 'ben_yemini_to_yemini_3227', lemma: canonHebLemma('H3227') }],
  ['H1145->H3228', { label: 'ben_yemini_to_yemini_3228', lemma: canonHebLemma('H3228') }],
  ['H1841->H1840', { label: 'ara_daniel_to_heb_daniel', lemma: canonHebLemma('H1840') }],
  ['H3368->H3366', { label: 'yaqar_adj_to_noun', lemma: canonHebLemma('H3366') }],
  ['H7468->H7464', { label: 'reut_to_reah', lemma: canonHebLemma('H7464') }],
  ['H7081->H7080', { label: 'qesem_to_qasam', lemma: canonHebLemma('H7080') }]
]);

// Slice 3B: Verified Greek canonical Strong's pairs for D4 polytonic/case/elision/movable-nu-sigma fold
const VERIFIED_D4_GRK_V140 = new Map([
  ['G3427', { newStrongs: 'G1473', lemmaBase: 'εγω', canonicalLemma: canonGrkLemma('G1473') }],
  ['G2411', { newStrongs: 'G2413', lemmaBase: 'ιερος', canonicalLemma: canonGrkLemma('G2413') }],
  ['G5315', { newStrongs: 'G2068', lemmaBase: 'εσθιω', canonicalLemma: canonGrkLemma('G2068') }],
  ['G4119', { newStrongs: 'G4183', lemmaBase: 'πολυς', canonicalLemma: canonGrkLemma('G4183') }],
  ['G2448', { newStrongs: 'G2455', lemmaBase: 'ιουδας', canonicalLemma: canonGrkLemma('G2455') }],
  ['G3112', { newStrongs: 'G3117', lemmaBase: 'μακρος', canonicalLemma: canonGrkLemma('G3117') }],
  ['G5305', { newStrongs: 'G5306', lemmaBase: 'υστερος', canonicalLemma: canonGrkLemma('G5306') }],
  ['G3440', { newStrongs: 'G3441', lemmaBase: 'μονος', canonicalLemma: canonGrkLemma('G3441') }],
  ['G4412', { newStrongs: 'G4413', lemmaBase: 'πρωτος', canonicalLemma: canonGrkLemma('G4413') }],
  ['G2036', { newStrongs: 'G3004', lemmaBase: 'λεγω', canonicalLemma: canonGrkLemma('G3004') }],
  ['G2046', { newStrongs: 'G3004', lemmaBase: 'λεγω', canonicalLemma: canonGrkLemma('G3004') }],
  ['G770',  { newStrongs: 'G772',  lemmaBase: 'ασθενης', canonicalLemma: canonGrkLemma('G772') }]
]);

// Slice 4: Verified Biblical Aramaic Strong's pairs for D1
const VERIFIED_D1_ARA_V140 = new Map([
  ['H5921->H5922', { label: 'heb_al_to_ara_al', lemma: canonHebLemma('H5922') }],
  ['H4481->H4479', { label: 'ara_min_to_man_who', lemma: canonHebLemma('H4479') }],
  ['H4482->H4481', { label: 'heb_men_to_ara_min', lemma: canonHebLemma('H4481') }],
  ['H2270->H2273', { label: 'heb_chaver_to_ara_chavrah', lemma: canonHebLemma('H2273') }],
  ['H6590->H6591', { label: 'ara_peshar_v_to_n', lemma: canonHebLemma('H6591') }],
  ['H6592->H6591', { label: 'heb_pesher_to_ara_peshar', lemma: canonHebLemma('H6591') }],
  ['H3808->H3809', { label: 'heb_lo_to_ara_la', lemma: canonHebLemma('H3809') }],
  ['H7714->H7715', { label: 'heb_shadrak_to_ara_shadrak', lemma: canonHebLemma('H7715') }],
  ['H860->H861',   { label: 'heb_aton_to_ara_attun', lemma: canonHebLemma('H861') }],
  ['H107->H104',   { label: 'heb_iggeret_to_ara_iggera', lemma: canonHebLemma('H104') }],
  ['H2507->H2508', { label: 'heb_cheleq_to_ara_chalaq', lemma: canonHebLemma('H2508') }]
]);

function sha256File(p) { return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'); }
function normNull(v) { return (v === null || v === undefined || v === '') ? null : String(v); }
function normStrongs(s) { return s ? String(s).trim().toUpperCase().replace(/^([HG])0+(\d+)/, '$1$2') : ''; }
function foldGreekBase(s) { return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[’'ʼ.,;·:]/g, ''); }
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
function checkD3PrefixCompatibility(r, tok) {
  const arC = canonArabicWord(r.arWord || '');
  const m = tok.morph || '';
  if (/^[HA]C\//.test(m) !== /^[وف]/.test(arC)) return false;
  if (/^HTd\//.test(m)) {
    const bare = arC.replace(/^[وف]/, '');
    if (!bare.startsWith('ال')) return false;
  }
  const origCons = stripHebrewDiacritics(r.origSurface || '').replace(/^[([]+/, '');
  const tokCons = stripHebrewDiacritics(tok.text || tok.surface || '');
  if (/^[HA]R\//.test(m) && tokCons.length > origCons.length) {
    const addedPref = tokCons.slice(0, tokCons.length - origCons.length);
    if (/^[בכלמ]/.test(addedPref)) {
      const bare = arC.replace(/^[وف]/, '');
      if (!/^[بكل]/.test(bare)) return false;
    }
  }
  return true;
}

function checkV140Guards({ r, tok, lang, isGreek, witnessIdx, stemIdx, lexIdx, overrideStrongsId }) {
  const strongsCheck = overrideStrongsId || r.strongsId;
  const effMorph = r.origMorph || (tok && tok.morph) || '';
  const arC = canonArabicWord(r.arWord || '');
  const isContent = isContentWordMorph(isGreek, effMorph);

  if (!isGreek && /^[HA](?:C\/)?R$/.test(effMorph)) {
    const isStandardBarePrep = /^(?:[وف])?(?:الى|الي|على|علي|في|من|عن|مع|عند|نحو|بين|تحت|فوق|امام|قدام|وراء|بعد|قبل|حتى|ل|ب|ك|ضد)$/.test(arC);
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

function buildDiffRecordV140({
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
    engine: 'v1.40', slice, subSlice, verseSetId, verseSetSize,
    id: r.id, vk: r.vk, lang, arPos: r.arPos, arWord: r.arWord,
    wmsPrimaryId: primaryWms.id, wmsPrimaryOldPos: primaryWms.origPos, wmsPrimaryNewPos: targetPos,
    wmsPrimaryNewStrongs: newStrongsId || null,
    wmsPrimaryNewMorph: fillNullMorph ? tok.morph : null,
    wmsPrimaryNewComp: (tokSurf && normNull(tokSurf) !== normNull(primaryWms.origComponent)) ? tokSurf : null,
    witnessCount, viaStem: Boolean(viaStem), locks, before, after
  };
}

function isInPlaceFreeOfOtherClaims(r, targetPos, rows) {
  for (const o of rows) {
    if (o.id === r.id) continue;
    const oPos = getRowClaimedPositions(o);
    if (oPos.includes(targetPos)) return false;
  }
  return true;
}

// =========================================================================
// SLICE 1: D1 Expanded Verified Hebrew Pairs (shifted exact surface, free slot)
// =========================================================================
function solveVerseSlice1D1HebV140({ sliceName, book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx, stemIdx, lexIdx, excludeRowIds, reservedTargetPositions }) {
  if (isProtected || lang !== 'hebrew') return { moves: [], rejected: [] };
  const tokList = tokens.map((t, i) => ({ ...t, pos: t.pos || (i + 1) }));
  const oshbOsis = OT_BOOK_MAP[book];
  const vk = `${book}:${ch}:${vs}`;
  const mkLoc = (pos) => `OSHB:B${String(book).padStart(2, '0')}.C${bhsCh}.V${bhsVs}.w${pos}`;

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

  const moves = [], rejected = [], localTargets = new Set(reservedTargetPositions ? [...reservedTargetPositions] : []);
  let setIdx = 0;

  for (const r of rows) {
    if (r.st.overall || (excludeRowIds && excludeRowIds.has(r.id))) continue;
    if (r.relType === 'ar_syntactic' || !r.strongsId || !r.origSurface) continue;
    if (r.morphSource === 'manual_review' || r.morphSource === 'scrivener_tr' || r.morphSource === 'strongs_lexicon') continue;
    if ((r.wms || []).length !== 1) continue;

    const sNorm = normStrongs(r.strongsId);
    if (tokList.some(t => tokStrongsMatch(t, sNorm, false))) continue;
    const curTok = r.origPos ? tokList.find(t => t.pos === r.origPos) : null;
    if (curTok && tokenConsEq(r, curTok, false)) continue;

    const cons = stripHebrewDiacritics(r.origSurface);
    if (!cons) continue;
    const d1Hits = tokList.filter(t => t.pos !== r.origPos && stripHebrewDiacritics(t.text || t.surface || '') === cons);
    if (d1Hits.length === 0) continue;
    if (d1Hits.length > 1) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D1_NOT_UNIQUE_EXACT_SURFACE' }); continue; }

    const t = d1Hits[0];
    const nums = extractOshbStrongsNums(t);
    if (nums.length !== 1) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D1_MULTI_STRONGS_TOKEN' }); continue; }
    const pairKey = `${sNorm}->${nums[0]}`;
    const vPair = VERIFIED_D1_HEB_V140.get(pairKey);
    if (!vPair || !vPair.lemma) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D1_STRONGS_PAIR_NOT_VERIFIED' }); continue; }

    if (localTargets.has(t.pos) || cleanOccupied.has(t.pos) || alertedOccupied.has(t.pos) || secondaryOccupied.has(t.pos)) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D1_TARGET_OCCUPIED' }); continue;
    }
    if (crossesAnyAnchor(r.arPos, t.pos, cleanAnchors) || inAnyInvSpan(r.arPos, t.pos, invSpans)) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D1_CROSSES_OR_INVERSION' }); continue;
    }
    if (!checkVavParity(r, t, false)) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D1_VAV_PARITY_MISMATCH' }); continue;
    }
    if (r.origMorph && r.origMorph !== t.morph) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_NON_NULL_MORPH_OVERWRITE_BLOCKED' }); continue;
    }
    if (validateOldLocatorIdentity(r, { book, ch, vs, bhsCh, bhsVs, isGreek: false })) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_OLD_LOCATOR_IDENTITY' }); continue;
    }
    const targetLocator = mkLoc(t.pos);
    if (!validateCanonicalLocator({ locator: targetLocator, isSyntactic: false, lang, book, ch, vs, oshbOsis, arPos: r.arPos, origPos: t.pos, morphSource: r.morphSource, tokenCount: tokList.length }).ok) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_CANONICAL_LOCATOR' }); continue;
    }

    const g = checkV140Guards({ r, tok: t, lang, isGreek: false, witnessIdx, stemIdx, lexIdx, overrideStrongsId: nums[0] });
    if (!g.ok) { rejected.push({ arPos: r.arPos, reason: g.reason }); continue; }

    const rec = buildDiffRecordV140({
      slice: sliceName, subSlice: '1A_d1_hebrew_expanded_verified_pairs',
      verseSetId: `v140_s1_${vk}_${++setIdx}`, verseSetSize: 1,
      r, tok: t, targetPos: t.pos, targetLocator, lang, isGreek: false,
      witnessCount: g.witnessCount, viaStem: g.viaStem,
      fillNullMorph: !r.origMorph, newStrongsId: nums[0], updateOrigWord: vPair.lemma
    });
    if (rec) { moves.push(rec); localTargets.add(t.pos); }
  }
  return { moves, rejected };
}

// =========================================================================
// SLICE 2: D2 Hebrew Plene/Defective Matres Lectionis (ו/י) Verified Pairs
// =========================================================================
function solveVerseSlice2D2MatresV140({ sliceName, book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx, stemIdx, lexIdx, excludeRowIds, reservedTargetPositions }) {
  if (isProtected || lang !== 'hebrew') return { moves: [], rejected: [] };
  const tokList = tokens.map((t, i) => ({ ...t, pos: t.pos || (i + 1) }));
  const oshbOsis = OT_BOOK_MAP[book];
  const vk = `${book}:${ch}:${vs}`;
  const mkLoc = (pos) => `OSHB:B${String(book).padStart(2, '0')}.C${bhsCh}.V${bhsVs}.w${pos}`;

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

  const moves = [], rejected = [], localTargets = new Set(reservedTargetPositions ? [...reservedTargetPositions] : []);
  let setIdx = 0;

  for (const r of rows) {
    if (r.st.overall || (excludeRowIds && excludeRowIds.has(r.id))) continue;
    if (r.relType === 'ar_syntactic' || !r.strongsId || !r.origSurface) continue;
    if (r.morphSource === 'manual_review' || r.morphSource === 'scrivener_tr' || r.morphSource === 'strongs_lexicon') continue;
    if ((r.wms || []).length !== 1) continue;

    const sNorm = normStrongs(r.strongsId);
    if (tokList.some(t => tokStrongsMatch(t, sNorm, false))) continue;
    const curTok = r.origPos ? tokList.find(t => t.pos === r.origPos) : null;
    if (curTok && tokenConsEq(r, curTok, false)) continue;

    const cons = stripHebrewDiacritics(r.origSurface);
    if (cons && tokList.some(t => t.pos !== r.origPos && stripHebrewDiacritics(t.text || t.surface || '') === cons)) continue; // D1

    const matres = stripMatres(r.origSurface);
    if (matres.length < 2) continue;
    const d2Hits = tokList.filter(t => stripMatres(t.text || t.surface || '') === matres);
    if (d2Hits.length === 0) continue;
    if (d2Hits.length > 1) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D2_NOT_UNIQUE_MATRES' }); continue; }

    const t = d2Hits[0];
    const nums = extractOshbStrongsNums(t);
    if (nums.length !== 1) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D2_MULTI_STRONGS_TOKEN' }); continue; }
    const pairKey = `${sNorm}->${nums[0]}`;
    const vPair = VERIFIED_D2_MATRES_V140.get(pairKey);
    if (!vPair || !vPair.lemma) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D2_STRONGS_PAIR_NOT_VERIFIED' }); continue; }

    const isInPlace = t.pos === r.origPos;
    const slotFree = isInPlace
      ? (isInPlaceFreeOfOtherClaims(r, t.pos, rows) && !localTargets.has(t.pos))
      : (!localTargets.has(t.pos) && !cleanOccupied.has(t.pos) && !alertedOccupied.has(t.pos) && !secondaryOccupied.has(t.pos));
    if (!slotFree) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D2_TARGET_OCCUPIED_OR_COLLISION' }); continue;
    }
    if (crossesAnyAnchor(r.arPos, t.pos, cleanAnchors) || inAnyInvSpan(r.arPos, t.pos, invSpans)) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D2_CROSSES_OR_INVERSION' }); continue;
    }
    if (!checkVavParity(r, t, false)) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D2_VAV_PARITY_MISMATCH' }); continue;
    }
    if (r.origMorph && r.origMorph !== t.morph) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_NON_NULL_MORPH_OVERWRITE_BLOCKED' }); continue;
    }
    if (validateOldLocatorIdentity(r, { book, ch, vs, bhsCh, bhsVs, isGreek: false })) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_OLD_LOCATOR_IDENTITY' }); continue;
    }
    const targetLocator = mkLoc(t.pos);
    if (!validateCanonicalLocator({ locator: targetLocator, isSyntactic: false, lang, book, ch, vs, oshbOsis, arPos: r.arPos, origPos: t.pos, morphSource: r.morphSource, tokenCount: tokList.length }).ok) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_CANONICAL_LOCATOR' }); continue;
    }

    const g = checkV140Guards({ r, tok: t, lang, isGreek: false, witnessIdx, stemIdx, lexIdx, overrideStrongsId: nums[0] });
    if (!g.ok) { rejected.push({ arPos: r.arPos, reason: g.reason }); continue; }

    const rec = buildDiffRecordV140({
      slice: sliceName, subSlice: '2A_d2_hebrew_plene_defective_matres',
      verseSetId: `v140_s2_${vk}_${++setIdx}`, verseSetSize: 1,
      r, tok: t, targetPos: t.pos, targetLocator, lang, isGreek: false,
      witnessCount: g.witnessCount, viaStem: g.viaStem,
      fillNullMorph: !r.origMorph, newStrongsId: nums[0], updateOrigWord: vPair.lemma
    });
    if (rec) { moves.push(rec); localTargets.add(t.pos); }
  }
  return { moves, rejected };
}

// =========================================================================
// SLICE 3: D3 Hebrew Prefix-Stripped + D4 Greek Elision/Polytonic Fold
// =========================================================================
function solveVerseSlice3D3D4V140({ sliceName, book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx, stemIdx, lexIdx, excludeRowIds, reservedTargetPositions }) {
  if (isProtected || (lang !== 'hebrew' && lang !== 'greek')) return { moves: [], rejected: [] };
  const isGreek = lang === 'greek';
  const tokList = tokens.map((t, i) => ({ ...t, pos: t.pos || (i + 1) }));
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

  const moves = [], rejected = [], localTargets = new Set(reservedTargetPositions ? [...reservedTargetPositions] : []);
  let setIdx = 0;

  for (const r of rows) {
    if (r.st.overall || (excludeRowIds && excludeRowIds.has(r.id))) continue;
    if (r.relType === 'ar_syntactic' || !r.strongsId || !r.origSurface) continue;
    if (r.morphSource === 'manual_review' || r.morphSource === 'scrivener_tr' || r.morphSource === 'strongs_lexicon') continue;
    if ((r.wms || []).length !== 1) continue;

    const sNorm = normStrongs(r.strongsId);
    if (tokList.some(t => tokStrongsMatch(t, sNorm, isGreek))) continue;

    if (!isGreek) {
      // 3A: D3 Hebrew prefix-stripped / corrupted-prefix-artifact match
      const curTok = r.origPos ? tokList.find(t => t.pos === r.origPos) : null;
      if (curTok && tokenConsEq(r, curTok, false)) continue;
      const cons = stripHebrewDiacritics(r.origSurface);
      const matres = stripMatres(r.origSurface);
      if (cons && tokList.some(t => stripHebrewDiacritics(t.text || t.surface || '') === cons)) continue;
      if (matres.length >= 2 && tokList.some(t => stripMatres(t.text || t.surface || '') === matres)) continue;
      if (cons.length < 3) continue;

      const d3Hits = tokList.filter(t => {
        const tc = stripHebrewDiacritics(t.text || t.surface || '');
        return tc.length >= 3 && (tc.endsWith(cons) || cons.endsWith(tc));
      });
      if (d3Hits.length === 0) continue;
      if (d3Hits.length > 1) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D3_NOT_UNIQUE_PREFIX' }); continue; }

      const t = d3Hits[0];
      const nums = extractOshbStrongsNums(t);
      if (nums.length !== 1) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D3_MULTI_STRONGS_TOKEN' }); continue; }
      const pairKey = `${sNorm}->${nums[0]}`;
      const vPair = VERIFIED_D3_PREFIX_V140.get(pairKey);
      if (!vPair || !vPair.lemma) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D3_STRONGS_PAIR_NOT_VERIFIED' }); continue; }

      if (!checkD3PrefixCompatibility(r, t)) {
        rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D3_PREFIX_OR_VAV_INCOMPATIBLE' }); continue;
      }
      const isInPlace = t.pos === r.origPos;
      const slotFree = isInPlace
        ? (isInPlaceFreeOfOtherClaims(r, t.pos, rows) && !localTargets.has(t.pos))
        : (!localTargets.has(t.pos) && !cleanOccupied.has(t.pos) && !alertedOccupied.has(t.pos) && !secondaryOccupied.has(t.pos));
      if (!slotFree) {
        rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D3_TARGET_OCCUPIED_OR_COLLISION' }); continue;
      }
      if (crossesAnyAnchor(r.arPos, t.pos, cleanAnchors) || inAnyInvSpan(r.arPos, t.pos, invSpans)) {
        rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D3_CROSSES_OR_INVERSION' }); continue;
      }
      if (r.origMorph && r.origMorph !== t.morph) {
        rejected.push({ arPos: r.arPos, reason: 'DEFERRED_NON_NULL_MORPH_OVERWRITE_BLOCKED' }); continue;
      }
      if (validateOldLocatorIdentity(r, { book, ch, vs, bhsCh, bhsVs, isGreek: false })) {
        rejected.push({ arPos: r.arPos, reason: 'DEFERRED_OLD_LOCATOR_IDENTITY' }); continue;
      }
      const targetLocator = mkLoc(t.pos);
      if (!validateCanonicalLocator({ locator: targetLocator, isSyntactic: false, lang, book, ch, vs, oshbOsis, arPos: r.arPos, origPos: t.pos, morphSource: r.morphSource, tokenCount: tokList.length }).ok) {
        rejected.push({ arPos: r.arPos, reason: 'DEFERRED_CANONICAL_LOCATOR' }); continue;
      }

      const g = checkV140Guards({ r, tok: t, lang, isGreek: false, witnessIdx, stemIdx, lexIdx, overrideStrongsId: nums[0] });
      if (!g.ok) { rejected.push({ arPos: r.arPos, reason: g.reason }); continue; }

      const rec = buildDiffRecordV140({
        slice: sliceName, subSlice: '3A_d3_hebrew_prefix_stripped',
        verseSetId: `v140_s3a_${vk}_${++setIdx}`, verseSetSize: 1,
        r, tok: t, targetPos: t.pos, targetLocator, lang, isGreek: false,
        witnessCount: g.witnessCount, viaStem: g.viaStem,
        fillNullMorph: !r.origMorph, newStrongsId: nums[0], updateOrigWord: vPair.lemma
      });
      if (rec) { moves.push(rec); localTargets.add(t.pos); }
    } else {
      // 3B: D4 Greek elision / polytonic / movable-nu-sigma fold
      const vGrk = VERIFIED_D4_GRK_V140.get(sNorm);
      if (!vGrk || !vGrk.canonicalLemma) continue;

      const gf = foldGreekBase(r.origSurface);
      if (!gf) continue;
      const d4Hits = tokList.filter(t => {
        const tf = foldGreekBase(t.surfaceClean || t.surface || t.text || '');
        if (!tf) return false;
        const surfOk = (tf === gf) || (tf + 'ς' === gf) || (gf + 'ς' === tf) || (tf + 'ν' === gf) || (gf + 'ν' === tf);
        return surfOk && foldGreekBase(t.lemma || '') === vGrk.lemmaBase;
      });
      if (d4Hits.length === 0) continue;
      if (d4Hits.length > 1) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D4_GREEK_NOT_UNIQUE' }); continue; }

      const t = d4Hits[0];
      if (!greekStrongsMatchesLemma(vGrk.newStrongs, t.lemma)) {
        rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D4_GREEK_LEMMA_MISMATCH' }); continue;
      }
      if (r.origMorph && r.origMorph !== t.morph) {
        rejected.push({ arPos: r.arPos, reason: 'DEFERRED_NON_NULL_MORPH_OVERWRITE_BLOCKED' }); continue;
      }
      const isInPlace = t.pos === r.origPos;
      const slotFree = isInPlace
        ? (isInPlaceFreeOfOtherClaims(r, t.pos, rows) && !localTargets.has(t.pos))
        : (!localTargets.has(t.pos) && !cleanOccupied.has(t.pos) && !alertedOccupied.has(t.pos) && !secondaryOccupied.has(t.pos));
      if (!slotFree) {
        rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D4_GREEK_TARGET_OCCUPIED' }); continue;
      }
      if (crossesAnyAnchor(r.arPos, t.pos, cleanAnchors) || inAnyInvSpan(r.arPos, t.pos, invSpans)) {
        rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D4_GREEK_CROSSES_OR_INVERSION' }); continue;
      }
      if (validateOldLocatorIdentity(r, { book, ch, vs, bhsCh, bhsVs, isGreek: true })) {
        rejected.push({ arPos: r.arPos, reason: 'DEFERRED_OLD_LOCATOR_IDENTITY' }); continue;
      }
      const targetLocator = mkLoc(t.pos);
      if (!validateCanonicalLocator({ locator: targetLocator, isSyntactic: false, lang, book, ch, vs, oshbOsis: null, arPos: r.arPos, origPos: t.pos, morphSource: r.morphSource, tokenCount: tokList.length }).ok) {
        rejected.push({ arPos: r.arPos, reason: 'DEFERRED_CANONICAL_LOCATOR' }); continue;
      }

      const g = checkV140Guards({ r, tok: t, lang, isGreek: true, witnessIdx, stemIdx, lexIdx, overrideStrongsId: vGrk.newStrongs });
      if (!g.ok) { rejected.push({ arPos: r.arPos, reason: g.reason }); continue; }

      const rec = buildDiffRecordV140({
        slice: sliceName, subSlice: '3B_d4_greek_elision_polytonic_fold',
        verseSetId: `v140_s3b_${vk}_${++setIdx}`, verseSetSize: 1,
        r, tok: t, targetPos: t.pos, targetLocator, lang, isGreek: true,
        witnessCount: g.witnessCount, viaStem: g.viaStem,
        fillNullMorph: !r.origMorph, newStrongsId: vGrk.newStrongs, updateOrigWord: vGrk.canonicalLemma
      });
      if (rec) { moves.push(rec); localTargets.add(t.pos); }
    }
  }
  return { moves, rejected };
}

// =========================================================================
// SLICE 4: D1 Biblical Aramaic Verified Pairs
// =========================================================================
function solveVerseSlice4D1AramaicV140({ sliceName, book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx, stemIdx, lexIdx, excludeRowIds, reservedTargetPositions }) {
  if (isProtected || lang !== 'aramaic') return { moves: [], rejected: [] };
  const tokList = tokens.map((t, i) => ({ ...t, pos: t.pos || (i + 1) }));
  const oshbOsis = OT_BOOK_MAP[book];
  const vk = `${book}:${ch}:${vs}`;
  const mkLoc = (pos) => `OSHB:B${String(book).padStart(2, '0')}.C${bhsCh}.V${bhsVs}.w${pos}`;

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

  const moves = [], rejected = [], localTargets = new Set(reservedTargetPositions ? [...reservedTargetPositions] : []);
  let setIdx = 0;

  for (const r of rows) {
    if (r.st.overall || (excludeRowIds && excludeRowIds.has(r.id))) continue;
    if (r.relType === 'ar_syntactic' || !r.strongsId || !r.origSurface) continue;
    if (r.morphSource === 'manual_review' || r.morphSource === 'scrivener_tr' || r.morphSource === 'strongs_lexicon') continue;
    if ((r.wms || []).length !== 1) continue;

    const sNorm = normStrongs(r.strongsId);
    if (tokList.some(t => tokStrongsMatch(t, sNorm, false))) continue;
    const curTok = r.origPos ? tokList.find(t => t.pos === r.origPos) : null;
    if (curTok && tokenConsEq(r, curTok, false)) continue;

    const cons = stripHebrewDiacritics(r.origSurface);
    if (!cons) continue;
    const d1Hits = tokList.filter(t => t.pos !== r.origPos && stripHebrewDiacritics(t.text || t.surface || '') === cons);
    if (d1Hits.length === 0) continue;
    if (d1Hits.length > 1) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_ARA_D1_NOT_UNIQUE' }); continue; }

    const t = d1Hits[0];
    const nums = extractOshbStrongsNums(t);
    if (nums.length !== 1) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_ARA_D1_MULTI_STRONGS' }); continue; }
    const pairKey = `${sNorm}->${nums[0]}`;
    const vPair = VERIFIED_D1_ARA_V140.get(pairKey);
    if (!vPair || !vPair.lemma) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_ARA_D1_STRONGS_PAIR_NOT_VERIFIED' }); continue; }

    if (localTargets.has(t.pos) || cleanOccupied.has(t.pos) || alertedOccupied.has(t.pos) || secondaryOccupied.has(t.pos)) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_ARA_D1_TARGET_OCCUPIED' }); continue;
    }
    if (crossesAnyAnchor(r.arPos, t.pos, cleanAnchors) || inAnyInvSpan(r.arPos, t.pos, invSpans)) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_ARA_D1_CROSSES_OR_INVERSION' }); continue;
    }
    if (!checkVavParity(r, t, false)) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_ARA_D1_VAV_PARITY_MISMATCH' }); continue;
    }
    if (r.origMorph && r.origMorph !== t.morph) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_NON_NULL_MORPH_OVERWRITE_BLOCKED' }); continue;
    }
    if (validateOldLocatorIdentity(r, { book, ch, vs, bhsCh, bhsVs, isGreek: false })) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_OLD_LOCATOR_IDENTITY' }); continue;
    }
    const targetLocator = mkLoc(t.pos);
    if (!validateCanonicalLocator({ locator: targetLocator, isSyntactic: false, lang, book, ch, vs, oshbOsis, arPos: r.arPos, origPos: t.pos, morphSource: r.morphSource, tokenCount: tokList.length }).ok) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_CANONICAL_LOCATOR' }); continue;
    }

    const g = checkV140Guards({ r, tok: t, lang, isGreek: false, witnessIdx, stemIdx, lexIdx, overrideStrongsId: nums[0] });
    if (!g.ok) { rejected.push({ arPos: r.arPos, reason: g.reason }); continue; }

    const rec = buildDiffRecordV140({
      slice: sliceName, subSlice: '4A_d1_aramaic_verified_pairs',
      verseSetId: `v140_s4_${vk}_${++setIdx}`, verseSetSize: 1,
      r, tok: t, targetPos: t.pos, targetLocator, lang, isGreek: false,
      witnessCount: g.witnessCount, viaStem: g.viaStem,
      fillNullMorph: !r.origMorph, newStrongsId: nums[0], updateOrigWord: vPair.lemma
    });
    if (rec) { moves.push(rec); localTargets.add(t.pos); }
  }
  return { moves, rejected };
}

function summarizeSlice(arr) {
  const verses = new Set(arr.map(x => x.vk)).size;
  const subSlices = {}, byLang = {};
  for (const x of arr) {
    subSlices[x.subSlice] = (subSlices[x.subSlice] || 0) + 1;
    byLang[x.lang] = (byLang[x.lang] || 0) + 1;
  }
  return { rows: arr.length, verses, subSlices, byLang };
}

function main() {
  const t0 = Date.now();
  const sqlitePath = resolveSqliteBin();

  if (!fs.existsSync(BASE_V139_DB)) throw new Error(`Missing isolated v1.39 base DB: ${BASE_V139_DB}`);
  const actualBaseSha = sha256File(BASE_V139_DB);
  if (actualBaseSha !== EXPECTED_V139_SHA) {
    throw new Error(`v1.39 base DB SHA mismatch: expected ${EXPECTED_V139_SHA}, got ${actualBaseSha}`);
  }
  console.log(`Verified v1.39 isolated base DB SHA-256: ${actualBaseSha}`);

  const protectedSet = loadProtectedAdjudicatedVerses();
  const baseProtectedFp = computeProtectedRegistryFingerprint(BASE_V139_DB, protectedSet, sqlitePath);
  const { oshbByBook, sblByBook } = loadAllSources();

  const statusMap = new Map();
  let totalRows = 0, cleanRows = 0, alertedRows = 0;
  for (const l of fs.readFileSync(BASE_V139_STATUS, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const [id, , , ov, lex, surf, morph, loc] = l.split('\t');
    const st = { overall: ov === '1', lexical: lex === '1', lemmaSurface: surf === '1', morphology: morph === '1', sourceLocator: loc === '1' };
    statusMap.set(id, st);
    totalRows++;
    if (st.overall) cleanRows++; else alertedRows++;
  }

  const witnessIdx = buildOutsideVerseCleanWitnessIndex(BASE_V139_DB, statusMap, sqlitePath, ROOT);
  const tmpSql = path.join(ROOT, 'scratch/_tmp_v140_dump.sql');
  const tmpWm = path.join(ROOT, 'scratch/_tmp_v140_wm.tsv');
  const tmpWms = path.join(ROOT, 'scratch/_tmp_v140_wms.tsv');
  fs.writeFileSync(tmpSql,
    `.mode tabs\n.headers off\n` +
    `.output ${tmpWm.replace(/\\/g, '/')}\n` +
    `SELECT wm.id, vr.book_id, vr.chapter_num, vr.verse_num, wm.ar_word_position, wm.ar_word, COALESCE(wm.orig_word_position,''), COALESCE(wm.strongs_id,''), COALESCE(wm.orig_word,''), COALESCE(wm.orig_surface,''), COALESCE(wm.orig_morphology,''), COALESCE(wm.morph_pos,''), COALESCE(wm.morph_stem,''), COALESCE(wm.morph_tense,''), COALESCE(wm.morph_voice,''), COALESCE(wm.morph_mood,''), COALESCE(wm.morph_person,''), COALESCE(wm.morph_number,''), COALESCE(wm.morph_gender,''), COALESCE(wm.morph_case,''), COALESCE(wm.verified_locator,''), COALESCE(wm.morph_source,''), COALESCE(wm.verified_source,''), COALESCE(wm.relation_type,'') FROM verses vr JOIN word_mappings wm ON wm.verse_id = vr.id ORDER BY vr.book_id, vr.chapter_num, vr.verse_num, wm.ar_word_position;\n` +
    `.output ${tmpWms.replace(/\\/g, '/')}\n` +
    `SELECT rowid, mapping_id, COALESCE(strongs_id,''), COALESCE(orig_word_position,''), COALESCE(link_role,''), COALESCE(link_order,1), COALESCE(orig_component,''), COALESCE(orig_morphology,''), COALESCE(morph_source,'') FROM word_mapping_strongs ORDER BY mapping_id, link_order;\n`,
    'utf8'
  );
  execFileSync(sqlitePath, [BASE_V139_DB], { input: `.read ${tmpSql.replace(/\\/g, '/')}\n`, maxBuffer: 64 * 1024 * 1024 });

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
  const lexIdx = buildLexiconArabicStemIndexV131(BASE_V139_DB, sqlitePath);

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

    const usedIds = new Set(), usedTargets = new Set();
    const addMoves = (arr, ms) => { for (const m of ms) { arr.push(m); usedIds.add(m.id); usedTargets.add(m.wmsPrimaryNewPos); } };

    if (lang === 'aramaic') {
      const r4 = solveVerseSlice4D1AramaicV140({ sliceName: 'slice4_d1_aramaic_verified_pairs', book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexIdx, excludeRowIds: usedIds, reservedTargetPositions: usedTargets });
      addMoves(s4, r4.moves); for (const x of r4.rejected) incRej(deferredReasons.slice4, x.reason);
    } else if (lang === 'hebrew') {
      const r1 = solveVerseSlice1D1HebV140({ sliceName: 'slice1_d1_hebrew_expanded_verified_pairs', book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexIdx, excludeRowIds: usedIds, reservedTargetPositions: usedTargets });
      addMoves(s1, r1.moves); for (const x of r1.rejected) incRej(deferredReasons.slice1, x.reason);
      const r2 = solveVerseSlice2D2MatresV140({ sliceName: 'slice2_d2_hebrew_plene_defective_matres', book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexIdx, excludeRowIds: usedIds, reservedTargetPositions: usedTargets });
      addMoves(s2, r2.moves); for (const x of r2.rejected) incRej(deferredReasons.slice2, x.reason);
      const r3 = solveVerseSlice3D3D4V140({ sliceName: 'slice3_d3_hebrew_prefix_and_d4_greek_fold', book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexIdx, excludeRowIds: usedIds, reservedTargetPositions: usedTargets });
      addMoves(s3, r3.moves); for (const x of r3.rejected) incRej(deferredReasons.slice3, x.reason);
    } else {
      const r3 = solveVerseSlice3D3D4V140({ sliceName: 'slice3_d3_hebrew_prefix_and_d4_greek_fold', book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexIdx, excludeRowIds: usedIds, reservedTargetPositions: usedTargets });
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

  const f1 = writeDiff('scripts/engine_v1_40_slice1_d1_heb_diff.jsonl', s1);
  const f2 = writeDiff('scripts/engine_v1_40_slice2_d2_matres_diff.jsonl', s2);
  const f3 = writeDiff('scripts/engine_v1_40_slice3_d3_d4_diff.jsonl', s3);
  const f4 = writeDiff('scripts/engine_v1_40_slice4_d1_ara_diff.jsonl', s4);
  const fU = writeDiff('scripts/engine_v1_40_union_frozen_diff.jsonl', unionDiffs);

  const buildIsoDb = (relOut, arr) => {
    const outPath = path.join(ROOT, relOut);
    fs.copyFileSync(BASE_V139_DB, outPath);
    if (arr.length > 0) applyV137DiffRecordsAtomically(outPath, arr, sqlitePath);
    const afterFp = computeProtectedRegistryFingerprint(outPath, protectedSet, sqlitePath);
    const eq = verifyProtectedFingerprintsEqual(baseProtectedFp, afterFp);
    if (!eq.identical) throw new Error(`Protected fingerprint drifted on ${relOut}: ${JSON.stringify(eq)}`);
    return { path: relOut, isolatedDbSha256: sha256File(outPath), protectedIdentical: eq };
  };

  const d1 = buildIsoDb('scratch/isolated_v1_40_slice1.db', s1);
  const d2 = buildIsoDb('scratch/isolated_v1_40_slice2.db', s2);
  const d3 = buildIsoDb('scratch/isolated_v1_40_slice3.db', s3);
  const d4 = buildIsoDb('scratch/isolated_v1_40_slice4.db', s4);
  const dU = buildIsoDb('scratch/isolated_v1_40_union.db', unionDiffs);

  const sortMapObj = o => Object.fromEntries(Object.entries(o).sort((a, b) => b[1] - a[1]));
  const summary = {
    engine: 'Engine v1.40',
    frozenV139Commit: '8f3380ff0d7e55fbdc3fdb3f5b4561e1ef8f8bb6',
    frozenV139DbSha256: actualBaseSha,
    accreditedV414Commit: 'a29cbd3b8f704313a4e1e61229e0ab31d255c150',
    accreditedV414DbSha256: EXPECTED_V414_SHA,
    baselineV139Stats: { totalRows, cleanRows, alertedRows },
    elapsedMs: Date.now() - t0,
    deferredReasonsBySlice: {
      slice1: sortMapObj(deferredReasons.slice1),
      slice2: sortMapObj(deferredReasons.slice2),
      slice3: sortMapObj(deferredReasons.slice3),
      slice4: sortMapObj(deferredReasons.slice4)
    },
    slices: {
      slice1_d1_hebrew_expanded_verified_pairs: { ...summarizeSlice(s1), diffPath: f1.path, diffSha256: f1.sha256, isolatedDbSha256: d1.isolatedDbSha256, protectedIdentical: d1.protectedIdentical },
      slice2_d2_hebrew_plene_defective_matres: { ...summarizeSlice(s2), diffPath: f2.path, diffSha256: f2.sha256, isolatedDbSha256: d2.isolatedDbSha256, protectedIdentical: d2.protectedIdentical },
      slice3_d3_hebrew_prefix_and_d4_greek_fold: { ...summarizeSlice(s3), diffPath: f3.path, diffSha256: f3.sha256, isolatedDbSha256: d3.isolatedDbSha256, protectedIdentical: d3.protectedIdentical },
      slice4_d1_aramaic_verified_pairs: { ...summarizeSlice(s4), diffPath: f4.path, diffSha256: f4.sha256, isolatedDbSha256: d4.isolatedDbSha256, protectedIdentical: d4.protectedIdentical },
      union_all_four: { ...summarizeSlice(unionDiffs), diffPath: fU.path, diffSha256: fU.sha256, isolatedDbSha256: dU.isolatedDbSha256, protectedIdentical: dU.protectedIdentical, pairwiseOverlap: overlap }
    }
  };
  fs.writeFileSync(path.join(ROOT, 'scripts/engine_v1_40_inventory_and_summary.json'), JSON.stringify(summary, null, 2), 'utf8');
  console.log('\n=== Engine v1.40 Generation Summary ===');
  console.log('Slice 1 (D1 Heb):   ', s1.length, 'rows /', summary.slices.slice1_d1_hebrew_expanded_verified_pairs.verses, 'verses');
  console.log('Slice 2 (D2 Matres):', s2.length, 'rows /', summary.slices.slice2_d2_hebrew_plene_defective_matres.verses, 'verses');
  console.log('Slice 3 (D3+D4):    ', s3.length, 'rows /', summary.slices.slice3_d3_hebrew_prefix_and_d4_greek_fold.verses, 'verses', JSON.stringify(summary.slices.slice3_d3_hebrew_prefix_and_d4_greek_fold.subSlices));
  console.log('Slice 4 (D1 Ara):   ', s4.length, 'rows /', summary.slices.slice4_d1_aramaic_verified_pairs.verses, 'verses');
  console.log('UNION (v1.40):      ', unionDiffs.length, 'rows /', summary.slices.union_all_four.verses, 'verses, overlap:', overlap);
  console.log('Union Diff SHA-256: ', fU.sha256);
  console.log('Union DB SHA-256:   ', dU.isolatedDbSha256);
  console.log(`Done in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

if (require.main === module) main();

module.exports = {
  solveVerseSlice1D1HebV140,
  solveVerseSlice2D2MatresV140,
  solveVerseSlice3D3D4V140,
  solveVerseSlice4D1AramaicV140,
  VERIFIED_D1_HEB_V140,
  VERIFIED_D2_MATRES_V140,
  VERIFIED_D3_PREFIX_V140,
  VERIFIED_D4_GRK_V140,
  VERIFIED_D1_ARA_V140
};
