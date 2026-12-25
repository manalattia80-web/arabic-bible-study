/**
 * scripts/engine_v1_41_consolidated_slices.cjs
 *
 * Engine v1.41 — Built on Accredited v415 (`e04fb90e...`, isolated DB `8bd3593a...`),
 * strictly inside `scripts/` (NO modifications to `mobile/**`, `.github/**`, or APK build).
 *
 * 3 Pairwise-Disjoint Slices (0 overlap, 0 clean rows touched, 0 AR_SYNTACTIC touched, 0 non-NULL morph overwrites):
 *   - Slice 1 (`slice1_d1_hebrew_v141_verified_pairs`):
 *       32 newly verified Hebrew Strong's pairs inside `DEFERRED_D1_STRONGS_PAIR_NOT_VERIFIED`, requiring
 *       exact consonantal surface match, unique shifted free slot, zero anchor crossing/inversion,
 *       strict Vav parity, canonical `strongsHebrewMap` lemmas, and independent outside-verse Arabic witness.
 *   - Slice 2 (`slice2_d2_hebrew_v141_matres_pairs`):
 *       23 newly verified Hebrew plene/defective matres-lectionis (`ו`/`י`) pairs inside
 *       `DEFERRED_D2_STRONGS_PAIR_NOT_VERIFIED` with zero non-NULL morphology overwrites.
 *   - Slice 3 (`slice3_aramaic_priority_and_d3_v141`):
 *       3A: Dedicated Biblical Aramaic in-place 3B verified pairs (14 pairs, lifting Aramaic cleanly above 36.38%).
 *       3B: Dedicated Biblical Aramaic D2 matres-lectionis verified pairs (4 pairs).
 *       3C: Remaining verified Hebrew D3 prefix-stripped pair (`H4581->H5797`).
 *
 * Explicitly out-of-scope (remain 100% deferred):
 *   - `D5_true_paraphrase_or_unaligned` (22,047), Van Dyck additions (12,320), TR vs SBLGNT differences (2,311).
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
const BASE_V415_DB = path.join(ROOT, 'scratch/v415_isolated_base.db');
const BASE_V415_STATUS = path.join(ROOT, 'scratch/v415_base_status.tsv');
const EXPECTED_V415_SHA = '8bd3593a3cbf97237ca3c85560b4f42e02696195e8886ba1507bc87bef5810dc';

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

// Slice 1: 32 newly verified Hebrew Strong's pairs for D1 shifted exact-surface repair
const VERIFIED_D1_HEB_V141 = new Map([
  ['H982->H983',   { label: 'batach_v_to_betach_n', lemma: canonHebLemma('H983') }],
  ['H7253->H7251', { label: 'reva_to_rava_square', lemma: canonHebLemma('H7251') }],
  ['H7340->H7344', { label: 'rechov_to_rechovot', lemma: canonHebLemma('H7344') }],
  ['H4436->H4435', { label: 'malkah_to_milkah', lemma: canonHebLemma('H4435') }],
  ['H3369->H3370', { label: 'yaqosh_to_yoqshan', lemma: canonHebLemma('H3370') }],
  ['H8179->H8180', { label: 'shaar_gate_to_measure', lemma: canonHebLemma('H8180') }],
  ['H6718->H6720', { label: 'tsayid_to_tsedah', lemma: canonHebLemma('H6720') }],
  ['H3278->H3281', { label: 'yael_to_yalam', lemma: canonHebLemma('H3281') }],
  ['H2267->H2268', { label: 'chever_common_to_proper', lemma: canonHebLemma('H2268') }],
  ['H317->H319',   { label: 'ochori_to_acharit', lemma: canonHebLemma('H319') }],
  ['H8199->H8201', { label: 'shaphat_to_shephet', lemma: canonHebLemma('H8201') }],
  ['H1258->H1259', { label: 'barad_v_to_n', lemma: canonHebLemma('H1259') }],
  ['H398->H402',   { label: 'akal_to_oklah', lemma: canonHebLemma('H402') }],
  ['H7651->H7637', { label: 'sheva_to_shevii', lemma: canonHebLemma('H7637') }],
  ['H4801->H7350', { label: 'merchaq_to_rachoq', lemma: canonHebLemma('H7350') }],
  ['H7004->H6999', { label: 'qetoret_to_qatar', lemma: canonHebLemma('H6999') }],
  ['H6944->H6918', { label: 'qodesh_to_qadosh', lemma: canonHebLemma('H6918') }],
  ['H6944->H6942', { label: 'qodesh_to_qadash', lemma: canonHebLemma('H6942') }],
  ['H1624->H1625', { label: 'garah_to_gerah', lemma: canonHebLemma('H1625') }],
  ['H7253->H7250', { label: 'reva_to_rava_lie', lemma: canonHebLemma('H7250') }],
  ['H4374->H4372', { label: 'mekasseh_to_mikseh', lemma: canonHebLemma('H4372') }],
  ['H1310->H1311', { label: 'bashal_v_to_adj', lemma: canonHebLemma('H1311') }],
  ['H7503->H7504', { label: 'raphah_v_to_adj', lemma: canonHebLemma('H7504') }],
  ['H3577->H3579', { label: 'kazav_to_kozbi', lemma: canonHebLemma('H3579') }],
  ['H6213->H4639', { label: 'asah_to_maaseh', lemma: canonHebLemma('H4639') }],
  ['H4279->H4283', { label: 'machar_to_mochorat', lemma: canonHebLemma('H4283') }],
  ['H5869->H5871', { label: 'ayin_common_to_proper', lemma: canonHebLemma('H5871') }],
  ['H2690->H2698', { label: 'chatsar_to_chatserot', lemma: canonHebLemma('H2698') }],
  ['H4124->H4125', { label: 'moav_to_moavi', lemma: canonHebLemma('H4125') }],
  ['H8313->H8314', { label: 'saraph_v_to_n', lemma: canonHebLemma('H8314') }],
  ['H935->H3996',  { label: 'bo_to_mavo', lemma: canonHebLemma('H3996') }],
  ['H5787->H5786', { label: 'ivver_adj_to_verb', lemma: canonHebLemma('H5786') }]
]);

// Slice 2: 23 newly verified Hebrew plene/defective matres-lectionis pairs (D2)
const VERIFIED_D2_MATRES_V141 = new Map([
  ['H7227->H7235', { label: 'rav_to_ravah', lemma: canonHebLemma('H7235') }],
  ['H2896->H3190', { label: 'tov_to_yatav', lemma: canonHebLemma('H3190') }],
  ['H7300->H7287', { label: 'rud_to_radah', lemma: canonHebLemma('H7287') }],
  ['H3190->H2896', { label: 'yatav_to_tov', lemma: canonHebLemma('H2896') }],
  ['H5871->H5859', { label: 'ayin_to_iyyon', lemma: canonHebLemma('H5859') }],
  ['H7503->H7509', { label: 'raphah_to_rephayah', lemma: canonHebLemma('H7509') }],
  ['H1447->H1446', { label: 'gader_to_gedor', lemma: canonHebLemma('H1446') }],
  ['H7622->H7678', { label: 'shevut_to_shabbetay', lemma: canonHebLemma('H7678') }],
  ['H4966->H4986', { label: 'matoq_to_meteq', lemma: canonHebLemma('H4986') }],
  ['H7431->H7430', { label: 'remes_to_ramas', lemma: canonHebLemma('H7430') }],
  ['H3206->H2056', { label: 'yeled_to_valad', lemma: canonHebLemma('H2056') }],
  ['H7747->H7744', { label: 'shuchi_to_shuach', lemma: canonHebLemma('H7744') }],
  ['H1961->H1933', { label: 'hayah_to_hava', lemma: canonHebLemma('H1933') }],
  ['H5170->H5152', { label: 'nachar_to_nachor', lemma: canonHebLemma('H5152') }],
  ['H357->H356',   { label: 'ayyalon_to_elon', lemma: canonHebLemma('H356') }],
  ['H8251->H8263', { label: 'shiquts_to_sheqets', lemma: canonHebLemma('H8263') }],
  ['H7536->H7556', { label: 'roq_to_raqaq', lemma: canonHebLemma('H7556') }],
  ['H3190->H2895', { label: 'yatav_to_tov_v', lemma: canonHebLemma('H2895') }],
  ['H2658->H2660', { label: 'chaphar_to_chepher', lemma: canonHebLemma('H2660') }],
  ['H8042->H8040', { label: 'semali_to_semol', lemma: canonHebLemma('H8040') }],
  ['H7966->H8005', { label: 'shillum_to_shillem', lemma: canonHebLemma('H8005') }],
  ['H7617->H7633', { label: 'shavah_to_shivyah', lemma: canonHebLemma('H7633') }],
  ['H3091->H1954', { label: 'yehoshua_to_hoshea', lemma: canonHebLemma('H1954') }]
]);

// Slice 3A: 14 verified Biblical Aramaic in-place 3B pairs
const VERIFIED_ARA_INPLACE_3B_V141 = new Map([
  ['H107->H104',   { label: 'ara_iggeret_to_iggera', lemma: canonHebLemma('H104') }],
  ['H4438->H4437', { label: 'heb_malkut_to_ara_malku', lemma: canonHebLemma('H4437') }],
  ['H6572->H6573', { label: 'heb_parshegen_to_ara', lemma: canonHebLemma('H6573') }],
  ['H589->H3984',  { label: 'false_ani_to_ara_man_vessel', lemma: canonHebLemma('H3984') }],
  ['H1790->H1791', { label: 'ara_dak_to_dek', lemma: canonHebLemma('H1791') }],
  ['H5921->H5922', { label: 'heb_al_to_ara_al', lemma: canonHebLemma('H5922') }],
  ['H2535->H2528', { label: 'heb_chammah_to_ara_chema', lemma: canonHebLemma('H2528') }],
  ['H7714->H7715', { label: 'heb_shadrak_to_ara_shadrak', lemma: canonHebLemma('H7715') }],
  ['H354->H363',   { label: 'heb_ayyal_to_ara_ilan', lemma: canonHebLemma('H363') }],
  ['H8460->H8479', { label: 'ara_techot_to_tachat', lemma: canonHebLemma('H8479') }],
  ['H6042->H6033', { label: 'false_unni_to_ara_anah_poor', lemma: canonHebLemma('H6033') }],
  ['H5648->H4567', { label: 'ara_avad_to_mavad', lemma: canonHebLemma('H4567') }],
  ['H7122->H7123', { label: 'heb_qara_to_ara_qera', lemma: canonHebLemma('H7123') }],
  ['H6633->H6634', { label: 'heb_tsava_to_ara_tseva', lemma: canonHebLemma('H6634') }]
]);

// Slice 3B: 4 verified Biblical Aramaic D2 matres-lectionis pairs
const VERIFIED_ARA_D2_MATRES_V141 = new Map([
  ['H3792->H3790', { label: 'ara_ketav_n_to_v', lemma: canonHebLemma('H3790') }],
  ['H4481->H4479', { label: 'ara_min_to_man_who', lemma: canonHebLemma('H4479') }],
  ['H4100->H4101', { label: 'heb_mah_to_ara_mah', lemma: canonHebLemma('H4101') }],
  ['H7312->H7313', { label: 'heb_rum_to_ara_rum', lemma: canonHebLemma('H7313') }]
]);

// Slice 3C: Verified Hebrew D3 extra pair
const VERIFIED_D3_HEB_V141 = new Map([
  ['H4581->H5797', { label: 'maoz_to_oz', lemma: canonHebLemma('H5797') }]
]);

function sha256File(p) { return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'); }
function normNull(v) { return (v === null || v === undefined || v === '') ? null : String(v); }
function normStrongs(s) { return s ? String(s).trim().toUpperCase().replace(/^([HG])0+(\d+)/, '$1$2') : ''; }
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
function checkVavParity(r, tok) {
  const arC = canonArabicWord(r.arWord || '');
  return /^[وف]/.test(arC) === /^[HA]C\//.test(tok.morph || '');
}
function isInPlaceFreeOfOtherClaims(r, targetPos, rows) {
  for (const o of rows) {
    if (o.id === r.id) continue;
    const oPos = getRowClaimedPositions(o);
    if (oPos.includes(targetPos)) return false;
  }
  return true;
}

function checkV141Guards({ r, tok, lang, witnessIdx, stemIdx, lexIdx, overrideStrongsId }) {
  const strongsCheck = overrideStrongsId || r.strongsId;
  const effMorph = r.origMorph || (tok && tok.morph) || '';
  const arC = canonArabicWord(r.arWord || '');
  const isContent = isContentWordMorph(false, effMorph);

  if (/^[HA](?:C\/)?R$/.test(effMorph)) {
    const isStandardBarePrep = /^(?:[وف])?(?:الى|الي|على|علي|في|من|عن|مع|عند|نحو|بين|تحت|فوق|امام|قدام|وراء|بعد|قبل|حتى|ل|ب|ك|ضد)$/.test(arC);
    const extra = HEB_BARE_PREP_STRONGS_EXTRA[strongsCheck];
    if (!isStandardBarePrep && !(extra && extra.has(arC))) return { ok: false, reason: 'DEFERRED_HEBREW_BARE_PREP_NON_BARE_PREP_ARABIC' };
  }
  if (/\/Sp\d/.test(effMorph) && /^(?:[وفبكل]|لل)?ال/.test(arC)) return { ok: false, reason: 'DEFERRED_DEFINITE_ARABIC_ON_SUFFIXED_HEBREW_TOKEN' };
  if (/^(?:[وفبل])?كل$/.test(arC) && !/^(?:H3605|H3606|G3956|G1538)$/.test(strongsCheck || '')) return { ok: false, reason: 'DEFERRED_QUANTIFIER_KULL_WRONG_STRONGS' };
  if (/^(?:[وفل])?قد$/.test(arC) && /^[HA](?:C\/)?(?:R\/)?V/.test(effMorph)) return { ok: false, reason: 'DEFERRED_ARABIC_ASPECT_PARTICLE_QAD_ON_VERB' };
  if (/^(?:[وف])?اما$/.test(arC) && /^[HA](?:C\/)?(?:R|P)/.test(effMorph)) return { ok: false, reason: 'DEFERRED_ARABIC_TOPIC_PARTICLE_ON_PREP_OR_PRON' };

  const virt = { ...r, strongsId: strongsCheck, origMorph: effMorph, origSurface: tok.text || tok.surface };
  const g = checkV120ContextualGuards(virt, tok, lang, r.vk, witnessIdx);
  if (g.ok) return { ok: true, witnessCount: g.witnessCount || 1, viaStem: null };

  if (g.reason === 'DEFERRED_ZERO_OUTSIDE_VERSE_CLEAN_WITNESS' && isContent) {
    const isV = (virt.morphPos === 'verb') || /(?:^|\/)[HA]?V/.test(effMorph);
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

function buildDiffRecordV141({
  slice, subSlice, verseSetId, verseSetSize,
  r, tok, targetPos, targetLocator, lang,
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
  const tokSurf = tok.text || tok.surface;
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
    engine: 'v1.41', slice, subSlice, verseSetId, verseSetSize,
    id: r.id, vk: r.vk, lang, arPos: r.arPos, arWord: r.arWord,
    wmsPrimaryId: primaryWms.id, wmsPrimaryOldPos: primaryWms.origPos, wmsPrimaryNewPos: targetPos,
    wmsPrimaryNewStrongs: newStrongsId || null,
    wmsPrimaryNewMorph: fillNullMorph ? tok.morph : null,
    wmsPrimaryNewComp: (tokSurf && normNull(tokSurf) !== normNull(primaryWms.origComponent)) ? tokSurf : null,
    witnessCount, viaStem: Boolean(viaStem), locks, before, after
  };
}

// =========================================================================
// SLICE 1: D1 Hebrew Verified Pairs (32 new pairs)
// =========================================================================
function solveVerseSlice1D1HebV141({ sliceName, book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx, stemIdx, lexIdx, excludeRowIds, reservedTargetPositions }) {
  if (isProtected || lang !== 'hebrew') return { moves: [], rejected: [] };
  const tokList = tokens.map((t, i) => ({ ...t, pos: t.pos || (i + 1) }));
  const oshbOsis = OT_BOOK_MAP[book], vk = `${book}:${ch}:${vs}`;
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
    const vPair = VERIFIED_D1_HEB_V141.get(`${sNorm}->${nums[0]}`);
    if (!vPair || !vPair.lemma) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D1_STRONGS_PAIR_NOT_VERIFIED' }); continue; }

    if (localTargets.has(t.pos) || cleanOccupied.has(t.pos) || alertedOccupied.has(t.pos) || secondaryOccupied.has(t.pos)) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D1_TARGET_OCCUPIED' }); continue;
    }
    if (crossesAnyAnchor(r.arPos, t.pos, cleanAnchors) || inAnyInvSpan(r.arPos, t.pos, invSpans)) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D1_CROSSES_OR_INVERSION' }); continue;
    }
    if (!checkVavParity(r, t)) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D1_VAV_PARITY_MISMATCH' }); continue; }
    if (r.origMorph && r.origMorph !== t.morph) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_NON_NULL_MORPH_OVERWRITE_BLOCKED' }); continue; }
    if (validateOldLocatorIdentity(r, { book, ch, vs, bhsCh, bhsVs, isGreek: false })) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_OLD_LOCATOR_IDENTITY' }); continue; }

    const targetLocator = mkLoc(t.pos);
    if (!validateCanonicalLocator({ locator: targetLocator, isSyntactic: false, lang, book, ch, vs, oshbOsis, arPos: r.arPos, origPos: t.pos, morphSource: r.morphSource, tokenCount: tokList.length }).ok) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_CANONICAL_LOCATOR' }); continue;
    }
    const g = checkV141Guards({ r, tok: t, lang, witnessIdx, stemIdx, lexIdx, overrideStrongsId: nums[0] });
    if (!g.ok) { rejected.push({ arPos: r.arPos, reason: g.reason }); continue; }

    const rec = buildDiffRecordV141({
      slice: sliceName, subSlice: '1A_d1_hebrew_v141_verified_pairs',
      verseSetId: `v141_s1_${vk}_${++setIdx}`, verseSetSize: 1,
      r, tok: t, targetPos: t.pos, targetLocator, lang,
      witnessCount: g.witnessCount, viaStem: g.viaStem,
      fillNullMorph: !r.origMorph, newStrongsId: nums[0], updateOrigWord: vPair.lemma
    });
    if (rec) { moves.push(rec); localTargets.add(t.pos); }
  }
  return { moves, rejected };
}

// =========================================================================
// SLICE 2: D2 Hebrew Plene/Defective Matres Lectionis (23 new pairs)
// =========================================================================
function solveVerseSlice2D2MatresV141({ sliceName, book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx, stemIdx, lexIdx, excludeRowIds, reservedTargetPositions }) {
  if (isProtected || lang !== 'hebrew') return { moves: [], rejected: [] };
  const tokList = tokens.map((t, i) => ({ ...t, pos: t.pos || (i + 1) }));
  const oshbOsis = OT_BOOK_MAP[book], vk = `${book}:${ch}:${vs}`;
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
    if (cons && tokList.some(t => t.pos !== r.origPos && stripHebrewDiacritics(t.text || t.surface || '') === cons)) continue;

    const matres = stripMatres(r.origSurface);
    if (matres.length < 2) continue;
    const d2Hits = tokList.filter(t => stripMatres(t.text || t.surface || '') === matres);
    if (d2Hits.length === 0) continue;
    if (d2Hits.length > 1) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D2_NOT_UNIQUE_MATRES' }); continue; }

    const t = d2Hits[0];
    const nums = extractOshbStrongsNums(t);
    if (nums.length !== 1) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D2_MULTI_STRONGS_TOKEN' }); continue; }
    const vPair = VERIFIED_D2_MATRES_V141.get(`${sNorm}->${nums[0]}`);
    if (!vPair || !vPair.lemma) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D2_STRONGS_PAIR_NOT_VERIFIED' }); continue; }

    const isInPlace = t.pos === r.origPos;
    const slotFree = isInPlace
      ? (isInPlaceFreeOfOtherClaims(r, t.pos, rows) && !localTargets.has(t.pos))
      : (!localTargets.has(t.pos) && !cleanOccupied.has(t.pos) && !alertedOccupied.has(t.pos) && !secondaryOccupied.has(t.pos));
    if (!slotFree) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D2_TARGET_OCCUPIED_OR_COLLISION' }); continue; }
    if (crossesAnyAnchor(r.arPos, t.pos, cleanAnchors) || inAnyInvSpan(r.arPos, t.pos, invSpans)) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D2_CROSSES_OR_INVERSION' }); continue;
    }
    if (!checkVavParity(r, t)) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D2_VAV_PARITY_MISMATCH' }); continue; }
    if (r.origMorph && r.origMorph !== t.morph) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_NON_NULL_MORPH_OVERWRITE_BLOCKED' }); continue; }
    if (validateOldLocatorIdentity(r, { book, ch, vs, bhsCh, bhsVs, isGreek: false })) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_OLD_LOCATOR_IDENTITY' }); continue; }

    const targetLocator = mkLoc(t.pos);
    if (!validateCanonicalLocator({ locator: targetLocator, isSyntactic: false, lang, book, ch, vs, oshbOsis, arPos: r.arPos, origPos: t.pos, morphSource: r.morphSource, tokenCount: tokList.length }).ok) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_CANONICAL_LOCATOR' }); continue;
    }
    const g = checkV141Guards({ r, tok: t, lang, witnessIdx, stemIdx, lexIdx, overrideStrongsId: nums[0] });
    if (!g.ok) { rejected.push({ arPos: r.arPos, reason: g.reason }); continue; }

    const rec = buildDiffRecordV141({
      slice: sliceName, subSlice: '2A_d2_hebrew_v141_matres_pairs',
      verseSetId: `v141_s2_${vk}_${++setIdx}`, verseSetSize: 1,
      r, tok: t, targetPos: t.pos, targetLocator, lang,
      witnessCount: g.witnessCount, viaStem: g.viaStem,
      fillNullMorph: !r.origMorph, newStrongsId: nums[0], updateOrigWord: vPair.lemma
    });
    if (rec) { moves.push(rec); localTargets.add(t.pos); }
  }
  return { moves, rejected };
}

// =========================================================================
// SLICE 3: Aramaic Priority Track (3A In-Place 3B + 3B D2 Matres) & Hebrew 3C D3
// =========================================================================
function solveVerseSlice3AramaicAndD3V141({ sliceName, book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx, stemIdx, lexIdx, excludeRowIds, reservedTargetPositions }) {
  if (isProtected || (lang !== 'aramaic' && lang !== 'hebrew')) return { moves: [], rejected: [] };
  const tokList = tokens.map((t, i) => ({ ...t, pos: t.pos || (i + 1) }));
  const oshbOsis = OT_BOOK_MAP[book], vk = `${book}:${ch}:${vs}`;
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

    if (lang === 'aramaic') {
      const curTok = r.origPos ? tokList.find(t => t.pos === r.origPos) : null;
      // 3A: Aramaic in-place 3B verified pairs
      if (curTok && tokenConsEq(r, curTok, false)) {
        if (tokList.filter(t => tokenConsEq(r, t, false)).length !== 1) {
          rejected.push({ arPos: r.arPos, reason: 'DEFERRED_ARA_3B_NOT_UNIQUE_IN_VERSE' }); continue;
        }
        const nums = extractOshbStrongsNums(curTok);
        if (nums.length !== 1) continue;
        const vPair = VERIFIED_ARA_INPLACE_3B_V141.get(`${sNorm}->${nums[0]}`);
        if (!vPair || !vPair.lemma) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_ARA_3B_STRONGS_PAIR_NOT_VERIFIED' }); continue; }
        if (!isInPlaceFreeOfOtherClaims(r, curTok.pos, rows) || localTargets.has(curTok.pos)) {
          rejected.push({ arPos: r.arPos, reason: 'DEFERRED_ARA_3B_IN_PLACE_COLLISION' }); continue;
        }
        if (crossesAnyAnchor(r.arPos, curTok.pos, cleanAnchors) || inAnyInvSpan(r.arPos, curTok.pos, invSpans)) {
          rejected.push({ arPos: r.arPos, reason: 'DEFERRED_ARA_3B_CROSSES_OR_INVERSION' }); continue;
        }
        if (!checkVavParity(r, curTok)) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_ARA_3B_VAV_PARITY_MISMATCH' }); continue; }
        if (r.origMorph && r.origMorph !== curTok.morph) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_NON_NULL_MORPH_OVERWRITE_BLOCKED' }); continue; }
        if (validateOldLocatorIdentity(r, { book, ch, vs, bhsCh, bhsVs, isGreek: false })) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_OLD_LOCATOR_IDENTITY' }); continue; }
        const targetLocator = mkLoc(curTok.pos);
        if (!validateCanonicalLocator({ locator: targetLocator, isSyntactic: false, lang, book, ch, vs, oshbOsis, arPos: r.arPos, origPos: curTok.pos, morphSource: r.morphSource, tokenCount: tokList.length }).ok) {
          rejected.push({ arPos: r.arPos, reason: 'DEFERRED_CANONICAL_LOCATOR' }); continue;
        }
        const g = checkV141Guards({ r, tok: curTok, lang, witnessIdx, stemIdx, lexIdx, overrideStrongsId: nums[0] });
        if (!g.ok) { rejected.push({ arPos: r.arPos, reason: g.reason }); continue; }
        const rec = buildDiffRecordV141({
          slice: sliceName, subSlice: '3A_aramaic_inplace_3b_verified',
          verseSetId: `v141_s3a_${vk}_${++setIdx}`, verseSetSize: 1,
          r, tok: curTok, targetPos: curTok.pos, targetLocator, lang,
          witnessCount: g.witnessCount, viaStem: g.viaStem,
          fillNullMorph: !r.origMorph, newStrongsId: nums[0], updateOrigWord: vPair.lemma
        });
        if (rec) { moves.push(rec); localTargets.add(curTok.pos); }
        continue;
      }

      // 3B: Aramaic D2 matres-lectionis verified pairs
      const matres = stripMatres(r.origSurface);
      if (matres.length < 2) continue;
      const d2Hits = tokList.filter(t => stripMatres(t.text || t.surface || '') === matres);
      if (d2Hits.length !== 1) continue;
      const t = d2Hits[0];
      const nums = extractOshbStrongsNums(t);
      if (nums.length !== 1) continue;
      const vPair = VERIFIED_ARA_D2_MATRES_V141.get(`${sNorm}->${nums[0]}`);
      if (!vPair || !vPair.lemma) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_ARA_D2_STRONGS_PAIR_NOT_VERIFIED' }); continue; }
      const isInPlace = t.pos === r.origPos;
      const slotFree = isInPlace
        ? (isInPlaceFreeOfOtherClaims(r, t.pos, rows) && !localTargets.has(t.pos))
        : (!localTargets.has(t.pos) && !cleanOccupied.has(t.pos) && !alertedOccupied.has(t.pos) && !secondaryOccupied.has(t.pos));
      if (!slotFree) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_ARA_D2_TARGET_OCCUPIED' }); continue; }
      if (crossesAnyAnchor(r.arPos, t.pos, cleanAnchors) || inAnyInvSpan(r.arPos, t.pos, invSpans)) {
        rejected.push({ arPos: r.arPos, reason: 'DEFERRED_ARA_D2_CROSSES_OR_INVERSION' }); continue;
      }
      if (!checkVavParity(r, t)) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_ARA_D2_VAV_PARITY_MISMATCH' }); continue; }
      if (r.origMorph && r.origMorph !== t.morph) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_NON_NULL_MORPH_OVERWRITE_BLOCKED' }); continue; }
      if (validateOldLocatorIdentity(r, { book, ch, vs, bhsCh, bhsVs, isGreek: false })) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_OLD_LOCATOR_IDENTITY' }); continue; }
      const targetLocator = mkLoc(t.pos);
      if (!validateCanonicalLocator({ locator: targetLocator, isSyntactic: false, lang, book, ch, vs, oshbOsis, arPos: r.arPos, origPos: t.pos, morphSource: r.morphSource, tokenCount: tokList.length }).ok) {
        rejected.push({ arPos: r.arPos, reason: 'DEFERRED_CANONICAL_LOCATOR' }); continue;
      }
      const g = checkV141Guards({ r, tok: t, lang, witnessIdx, stemIdx, lexIdx, overrideStrongsId: nums[0] });
      if (!g.ok) { rejected.push({ arPos: r.arPos, reason: g.reason }); continue; }
      const rec = buildDiffRecordV141({
        slice: sliceName, subSlice: '3B_aramaic_d2_matres_verified',
        verseSetId: `v141_s3b_${vk}_${++setIdx}`, verseSetSize: 1,
        r, tok: t, targetPos: t.pos, targetLocator, lang,
        witnessCount: g.witnessCount, viaStem: g.viaStem,
        fillNullMorph: !r.origMorph, newStrongsId: nums[0], updateOrigWord: vPair.lemma
      });
      if (rec) { moves.push(rec); localTargets.add(t.pos); }
    } else {
      // 3C: Hebrew D3 extra verified pair
      const cons = stripHebrewDiacritics(r.origSurface);
      if (cons.length < 3) continue;
      const d3Hits = tokList.filter(t => {
        const tc = stripHebrewDiacritics(t.text || t.surface || '');
        return tc.length >= 3 && (tc.endsWith(cons) || cons.endsWith(tc));
      });
      if (d3Hits.length !== 1) continue;
      const t = d3Hits[0];
      const nums = extractOshbStrongsNums(t);
      if (nums.length !== 1) continue;
      const vPair = VERIFIED_D3_HEB_V141.get(`${sNorm}->${nums[0]}`);
      if (!vPair || !vPair.lemma) continue;
      const isInPlace = t.pos === r.origPos;
      const slotFree = isInPlace
        ? (isInPlaceFreeOfOtherClaims(r, t.pos, rows) && !localTargets.has(t.pos))
        : (!localTargets.has(t.pos) && !cleanOccupied.has(t.pos) && !alertedOccupied.has(t.pos) && !secondaryOccupied.has(t.pos));
      if (!slotFree || crossesAnyAnchor(r.arPos, t.pos, cleanAnchors) || inAnyInvSpan(r.arPos, t.pos, invSpans)) continue;
      if (!checkVavParity(r, t) || (r.origMorph && r.origMorph !== t.morph)) continue;
      if (validateOldLocatorIdentity(r, { book, ch, vs, bhsCh, bhsVs, isGreek: false })) continue;
      const targetLocator = mkLoc(t.pos);
      if (!validateCanonicalLocator({ locator: targetLocator, isSyntactic: false, lang, book, ch, vs, oshbOsis, arPos: r.arPos, origPos: t.pos, morphSource: r.morphSource, tokenCount: tokList.length }).ok) continue;
      const g = checkV141Guards({ r, tok: t, lang, witnessIdx, stemIdx, lexIdx, overrideStrongsId: nums[0] });
      if (!g.ok) { rejected.push({ arPos: r.arPos, reason: g.reason }); continue; }
      const rec = buildDiffRecordV141({
        slice: sliceName, subSlice: '3C_hebrew_d3_verified_extra',
        verseSetId: `v141_s3c_${vk}_${++setIdx}`, verseSetSize: 1,
        r, tok: t, targetPos: t.pos, targetLocator, lang,
        witnessCount: g.witnessCount, viaStem: g.viaStem,
        fillNullMorph: !r.origMorph, newStrongsId: nums[0], updateOrigWord: vPair.lemma
      });
      if (rec) { moves.push(rec); localTargets.add(t.pos); }
    }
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

  if (!fs.existsSync(BASE_V415_DB)) throw new Error(`Missing isolated v415 base DB: ${BASE_V415_DB}`);
  const actualBaseSha = sha256File(BASE_V415_DB);
  if (actualBaseSha !== EXPECTED_V415_SHA) throw new Error(`v415 base DB SHA mismatch: expected ${EXPECTED_V415_SHA}, got ${actualBaseSha}`);
  console.log(`Verified v415 isolated base DB SHA-256: ${actualBaseSha}`);

  const protectedSet = loadProtectedAdjudicatedVerses();
  const baseProtectedFp = computeProtectedRegistryFingerprint(BASE_V415_DB, protectedSet, sqlitePath);
  const { oshbByBook } = loadAllSources();

  const statusMap = new Map();
  let totalRows = 0, cleanRows = 0, alertedRows = 0;
  for (const l of fs.readFileSync(BASE_V415_STATUS, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const [id, , , ov, lex, surf, morph, loc] = l.split('\t');
    const st = { overall: ov === '1', lexical: lex === '1', lemmaSurface: surf === '1', morphology: morph === '1', sourceLocator: loc === '1' };
    statusMap.set(id, st);
    totalRows++;
    if (st.overall) cleanRows++; else alertedRows++;
  }

  const witnessIdx = buildOutsideVerseCleanWitnessIndex(BASE_V415_DB, statusMap, sqlitePath, ROOT);
  const tmpSql = path.join(ROOT, 'scratch/_tmp_v141_dump.sql');
  const tmpWm = path.join(ROOT, 'scratch/_tmp_v141_wm.tsv');
  const tmpWms = path.join(ROOT, 'scratch/_tmp_v141_wms.tsv');
  fs.writeFileSync(tmpSql,
    `.mode tabs\n.headers off\n` +
    `.output ${tmpWm.replace(/\\/g, '/')}\n` +
    `SELECT wm.id, vr.book_id, vr.chapter_num, vr.verse_num, wm.ar_word_position, wm.ar_word, COALESCE(wm.orig_word_position,''), COALESCE(wm.strongs_id,''), COALESCE(wm.orig_word,''), COALESCE(wm.orig_surface,''), COALESCE(wm.orig_morphology,''), COALESCE(wm.morph_pos,''), COALESCE(wm.morph_stem,''), COALESCE(wm.morph_tense,''), COALESCE(wm.morph_voice,''), COALESCE(wm.morph_mood,''), COALESCE(wm.morph_person,''), COALESCE(wm.morph_number,''), COALESCE(wm.morph_gender,''), COALESCE(wm.morph_case,''), COALESCE(wm.verified_locator,''), COALESCE(wm.morph_source,''), COALESCE(wm.verified_source,''), COALESCE(wm.relation_type,'') FROM verses vr JOIN word_mappings wm ON wm.verse_id = vr.id ORDER BY vr.book_id, vr.chapter_num, vr.verse_num, wm.ar_word_position;\n` +
    `.output ${tmpWms.replace(/\\/g, '/')}\n` +
    `SELECT rowid, mapping_id, COALESCE(strongs_id,''), COALESCE(orig_word_position,''), COALESCE(link_role,''), COALESCE(link_order,1), COALESCE(orig_component,''), COALESCE(orig_morphology,''), COALESCE(morph_source,'') FROM word_mapping_strongs ORDER BY mapping_id, link_order;\n`,
    'utf8'
  );
  execFileSync(sqlitePath, [BASE_V415_DB], { input: `.read ${tmpSql.replace(/\\/g, '/')}\n`, maxBuffer: 64 * 1024 * 1024 });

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
  const lexIdx = buildLexiconArabicStemIndexV131(BASE_V415_DB, sqlitePath);

  const s1 = [], s2 = [], s3 = [];
  const deferredReasons = { slice1: {}, slice2: {}, slice3: {} };
  const incRej = (b, r) => { b[r] = (b[r] || 0) + 1; };

  for (const [vk, rows] of byVerse.entries()) {
    if (protectedSet.has(vk)) continue;
    const [book, ch, vs] = vk.split(':').map(Number);
    if (book >= 40) continue;
    const lang = isBiblicalAramaicVerse(book, ch, vs) ? 'aramaic' : 'hebrew';
    const [bhsCh, bhsVs] = getBhsChapterVerse(book, ch, vs);
    const tokens = oshbByBook[book] ? oshbByBook[book].get(`${OT_BOOK_MAP[book]}.${bhsCh}.${bhsVs}`) : null;
    if (!tokens || !tokens.length) continue;

    const usedIds = new Set(), usedTargets = new Set();
    const addMoves = (arr, ms) => { for (const m of ms) { arr.push(m); usedIds.add(m.id); usedTargets.add(m.wmsPrimaryNewPos); } };

    if (lang === 'aramaic') {
      const r3 = solveVerseSlice3AramaicAndD3V141({ sliceName: 'slice3_aramaic_priority_and_d3_v141', book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexIdx, excludeRowIds: usedIds, reservedTargetPositions: usedTargets });
      addMoves(s3, r3.moves); for (const x of r3.rejected) incRej(deferredReasons.slice3, x.reason);
    } else {
      const r1 = solveVerseSlice1D1HebV141({ sliceName: 'slice1_d1_hebrew_v141_verified_pairs', book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexIdx, excludeRowIds: usedIds, reservedTargetPositions: usedTargets });
      addMoves(s1, r1.moves); for (const x of r1.rejected) incRej(deferredReasons.slice1, x.reason);
      const r2 = solveVerseSlice2D2MatresV141({ sliceName: 'slice2_d2_hebrew_v141_matres_pairs', book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexIdx, excludeRowIds: usedIds, reservedTargetPositions: usedTargets });
      addMoves(s2, r2.moves); for (const x of r2.rejected) incRej(deferredReasons.slice2, x.reason);
      const r3 = solveVerseSlice3AramaicAndD3V141({ sliceName: 'slice3_aramaic_priority_and_d3_v141', book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexIdx, excludeRowIds: usedIds, reservedTargetPositions: usedTargets });
      addMoves(s3, r3.moves); for (const x of r3.rejected) incRej(deferredReasons.slice3, x.reason);
    }
  }

  const idSets = [s1, s2, s3].map(a => new Set(a.map(x => x.id)));
  let overlap = 0;
  for (let i = 0; i < idSets.length; i++) for (let j = i + 1; j < idSets.length; j++) for (const id of idSets[i]) if (idSets[j].has(id)) overlap++;
  if (overlap > 0) throw new Error(`Pairwise slice overlap detected: ${overlap}`);

  const unionDiffs = [...s1, ...s2, ...s3];
  const writeDiff = (relPath, arr) => {
    const full = path.join(ROOT, relPath);
    fs.writeFileSync(full, arr.map(x => JSON.stringify(x)).join('\n') + (arr.length ? '\n' : ''), 'utf8');
    return { path: relPath, sha256: sha256File(full) };
  };

  const f1 = writeDiff('scripts/engine_v1_41_slice1_d1_heb_diff.jsonl', s1);
  const f2 = writeDiff('scripts/engine_v1_41_slice2_d2_matres_diff.jsonl', s2);
  const f3 = writeDiff('scripts/engine_v1_41_slice3_ara_d3_diff.jsonl', s3);
  const fU = writeDiff('scripts/engine_v1_41_union_frozen_diff.jsonl', unionDiffs);

  const buildIsoDb = (relOut, arr) => {
    const outPath = path.join(ROOT, relOut);
    fs.copyFileSync(BASE_V415_DB, outPath);
    if (arr.length > 0) applyV137DiffRecordsAtomically(outPath, arr, sqlitePath);
    const afterFp = computeProtectedRegistryFingerprint(outPath, protectedSet, sqlitePath);
    const eq = verifyProtectedFingerprintsEqual(baseProtectedFp, afterFp);
    if (!eq.identical) throw new Error(`Protected fingerprint drifted on ${relOut}: ${JSON.stringify(eq)}`);
    return { path: relOut, isolatedDbSha256: sha256File(outPath), protectedIdentical: eq };
  };

  const d1 = buildIsoDb('scratch/isolated_v1_41_slice1.db', s1);
  const d2 = buildIsoDb('scratch/isolated_v1_41_slice2.db', s2);
  const d3 = buildIsoDb('scratch/isolated_v1_41_slice3.db', s3);
  const dU = buildIsoDb('scratch/isolated_v1_41_union.db', unionDiffs);

  const sortMapObj = o => Object.fromEntries(Object.entries(o).sort((a, b) => b[1] - a[1]));
  const summary = {
    engine: 'Engine v1.41',
    accreditedV415Commit: 'e04fb90ed229949c0dd2cab0f657175a0fb6ec6d',
    accreditedV415DbSha256: actualBaseSha,
    baselineV415Stats: { totalRows, cleanRows, alertedRows },
    explicitlyOutOfScopeDeferred: {
      D5_true_paraphrase_or_unaligned: 22047,
      van_dyck_additions: 12320,
      tr_vs_sblgnt_edition_differences: 2311
    },
    elapsedMs: Date.now() - t0,
    deferredReasonsBySlice: {
      slice1: sortMapObj(deferredReasons.slice1),
      slice2: sortMapObj(deferredReasons.slice2),
      slice3: sortMapObj(deferredReasons.slice3)
    },
    slices: {
      slice1_d1_hebrew_v141_verified_pairs: { ...summarizeSlice(s1), diffPath: f1.path, diffSha256: f1.sha256, isolatedDbSha256: d1.isolatedDbSha256, protectedIdentical: d1.protectedIdentical },
      slice2_d2_hebrew_v141_matres_pairs: { ...summarizeSlice(s2), diffPath: f2.path, diffSha256: f2.sha256, isolatedDbSha256: d2.isolatedDbSha256, protectedIdentical: d2.protectedIdentical },
      slice3_aramaic_priority_and_d3_v141: { ...summarizeSlice(s3), diffPath: f3.path, diffSha256: f3.sha256, isolatedDbSha256: d3.isolatedDbSha256, protectedIdentical: d3.protectedIdentical },
      union_all_three: { ...summarizeSlice(unionDiffs), diffPath: fU.path, diffSha256: fU.sha256, isolatedDbSha256: dU.isolatedDbSha256, protectedIdentical: dU.protectedIdentical, pairwiseOverlap: overlap }
    }
  };
  fs.writeFileSync(path.join(ROOT, 'scripts/engine_v1_41_inventory_and_summary.json'), JSON.stringify(summary, null, 2), 'utf8');
  console.log('\n=== Engine v1.41 Generation Summary ===');
  console.log('Slice 1 (D1 Heb):    ', s1.length, 'rows /', summary.slices.slice1_d1_hebrew_v141_verified_pairs.verses, 'verses');
  console.log('Slice 2 (D2 Matres): ', s2.length, 'rows /', summary.slices.slice2_d2_hebrew_v141_matres_pairs.verses, 'verses');
  console.log('Slice 3 (Ara + D3):  ', s3.length, 'rows /', summary.slices.slice3_aramaic_priority_and_d3_v141.verses, 'verses', JSON.stringify(summary.slices.slice3_aramaic_priority_and_d3_v141.subSlices));
  console.log('UNION (v1.41):       ', unionDiffs.length, 'rows /', summary.slices.union_all_three.verses, 'verses, overlap:', overlap);
  console.log('Union Diff SHA-256:  ', fU.sha256);
  console.log('Union DB SHA-256:    ', dU.isolatedDbSha256);
  console.log(`Done in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

if (require.main === module) main();

module.exports = {
  solveVerseSlice1D1HebV141,
  solveVerseSlice2D2MatresV141,
  solveVerseSlice3AramaicAndD3V141,
  VERIFIED_D1_HEB_V141,
  VERIFIED_D2_MATRES_V141,
  VERIFIED_ARA_INPLACE_3B_V141,
  VERIFIED_ARA_D2_MATRES_V141,
  VERIFIED_D3_HEB_V141
};
