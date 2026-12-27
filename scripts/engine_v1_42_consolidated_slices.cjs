/**
 * scripts/engine_v1_42_consolidated_slices.cjs
 *
 * Engine v1.42 — Built on Frozen Engine v1.41 (`eb134fdb...`, isolated DB `b6411801...`),
 * strictly inside `scripts/` (NO modifications to `mobile/**`, `.github/**`, or APK build).
 *
 * 4 Pairwise-Disjoint Slices (0 overlap, 0 clean rows touched, 0 AR_SYNTACTIC touched, 0 non-NULL morph overwrites):
 *   - Slice 1 (`slice1_d1_hebrew_v142_verified_pairs`):
 *       46 newly verified Hebrew Strong's pairs inside `DEFERRED_D1_STRONGS_PAIR_NOT_VERIFIED`, requiring
 *       exact consonantal surface match, unique shifted free slot, zero anchor crossing/inversion,
 *       strict Vav parity, canonical `strongsHebrewMap` lemmas, and independent outside-verse Arabic witness.
 *   - Slice 2 (`slice2_d2_hebrew_v142_matres_pairs`):
 *       42 newly verified Hebrew plene/defective matres-lectionis (`ו`/`י`) pairs inside
 *       `DEFERRED_D2_STRONGS_PAIR_NOT_VERIFIED` with zero non-NULL morphology overwrites.
 *   - Slice 3 (`slice3_aramaic_v142_verified_3b_d2`):
 *       Verified Biblical Aramaic 3B/D2 pairs (`H7110->H7109`, `H7652->H7655`, `H7985->H7990`) with
 *       `DEFERRED_ARA_3B_NOT_UNIQUE_IN_VERSE` strictly enforced.
 *   - Slice 4 (`slice4_d3_d4_tracking_and_telemetry`):
 *       Restores explicit D3 (Hebrew prefix-stripped) and D4 (Greek elision/polytonic fold) counters in
 *       `engine_v1_42_inventory_and_summary.json`, while keeping D5 (22,047), Van Dyck additions (12,320),
 *       and TR vs SBLGNT edition differences (2,311) explicitly out-of-scope and deferred.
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
const { VERIFIED_D4_GRK_V140 } = require('./engine_v1_40_consolidated_slices.cjs');
const { canonArabicWord } = require('./whole_verse_general_repair_engine.cjs');
require('./ensure_scrivener_tr.cjs');

const ROOT = path.resolve(__dirname, '..');
const BASE_V141_DB = path.join(ROOT, 'scratch/isolated_v1_41_union.db');
const BASE_V141_STATUS = path.join(ROOT, 'scratch/v1_41_union_status.tsv');
const EXPECTED_V141_SHA = 'b641180124ea7a47ea683616473fe4bf636e72620f0e9e356768b1288f349c39';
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

// Slice 1: 46 newly verified Hebrew Strong's pairs for D1 shifted exact-surface repair
const VERIFIED_D1_HEB_V142 = new Map([
  ['H7126->H7131', { label: 'qarav_v_to_qarev_adj', lemma: canonHebLemma('H7131') }],
  ['H7991->H7992', { label: 'shalish_to_shelishi', lemma: canonHebLemma('H7992') }],
  ['H4144->H4146', { label: 'mosad_to_mosadah', lemma: canonHebLemma('H4146') }],
  ['H4808->H4809', { label: 'merivah_common_to_proper', lemma: canonHebLemma('H4809') }],
  ['H7646->H7649', { label: 'sava_v_to_savea_adj', lemma: canonHebLemma('H7649') }],
  ['H1348->H1346', { label: 'geut_to_gaavah', lemma: canonHebLemma('H1346') }],
  ['H7073->H7074', { label: 'qenaz_to_qenizzi', lemma: canonHebLemma('H7074') }],
  ['H8068->H8069', { label: 'shamir_common_to_proper', lemma: canonHebLemma('H8069') }],
  ['H663->H664',   { label: 'apheq_to_apheqah', lemma: canonHebLemma('H664') }],
  ['H270->H272',   { label: 'achaz_to_achuzzah', lemma: canonHebLemma('H272') }],
  ['H2388->H2394', { label: 'chazaq_v_to_chozqah', lemma: canonHebLemma('H2394') }],
  ['H6946->H6943', { label: 'qadesh_to_qedesh', lemma: canonHebLemma('H6943') }],
  ['H518->H517',   { label: 'im_if_to_em_mother', lemma: canonHebLemma('H517') }],
  ['H7272->H4772', { label: 'regel_to_margelah', lemma: canonHebLemma('H4772') }],
  ['H2389->H2394', { label: 'chazaq_adj_to_chozqah', lemma: canonHebLemma('H2394') }],
  ['H7251->H7253', { label: 'rava_v_to_reva_n', lemma: canonHebLemma('H7253') }],
  ['H5288->H5291', { label: 'naar_to_naarah', lemma: canonHebLemma('H5291') }],
  ['H2939->H2938', { label: 'ara_team_to_heb_taam', lemma: canonHebLemma('H2938') }],
  ['H5102->H5104', { label: 'nahar_v_to_n', lemma: canonHebLemma('H5104') }],
  ['H3847->H3830', { label: 'lavash_to_levush', lemma: canonHebLemma('H3830') }],
  ['H875->H953',   { label: 'beer_to_bor', lemma: canonHebLemma('H953') }],
  ['H6505->H6506', { label: 'pered_to_pirdah', lemma: canonHebLemma('H6506') }],
  ['H8055->H8056', { label: 'samach_v_to_adj', lemma: canonHebLemma('H8056') }],
  ['H5458->H5462', { label: 'segor_to_sagar', lemma: canonHebLemma('H5462') }],
  ['H1561->H1557', { label: 'gelele_to_galal', lemma: canonHebLemma('H1557') }],
  ['H7253->H7255', { label: 'reva_to_rova', lemma: canonHebLemma('H7255') }],
  ['H2859->H2860', { label: 'chatan_v_to_n', lemma: canonHebLemma('H2860') }],
  ['H6643->H6645', { label: 'tsevi_to_tsivyah', lemma: canonHebLemma('H6645') }],
  ['H3418->H3419', { label: 'yereq_to_yaraq', lemma: canonHebLemma('H3419') }],
  ['H5117->H4494', { label: 'nuach_to_manoach', lemma: canonHebLemma('H4494') }],
  ['H1596->H1597', { label: 'genaz_to_ginzak', lemma: canonHebLemma('H1597') }],
  ['H1433->H1420', { label: 'godel_to_gedullah', lemma: canonHebLemma('H1420') }],
  ['H5861->H5862', { label: 'ayit_to_etam', lemma: canonHebLemma('H5862') }],
  ['H6153->H6163', { label: 'erev_to_aravi', lemma: canonHebLemma('H6163') }],
  ['H3568->H3569', { label: 'kush_to_kushi', lemma: canonHebLemma('H3569') }],
  ['H4605->H5921', { label: 'maal_to_al', lemma: canonHebLemma('H5921') }],
  ['H6385->H6391', { label: 'palag_to_peluggah', lemma: canonHebLemma('H6391') }],
  ['H8248->H4945', { label: 'shaqah_to_mashqeh', lemma: canonHebLemma('H4945') }],
  ['H6944->H4720', { label: 'qodesh_to_miqdash', lemma: canonHebLemma('H4720') }],
  ['H7304->H7305', { label: 'ravach_v_to_revach_n', lemma: canonHebLemma('H7305') }],
  ['H5650->H5657', { label: 'eved_to_avuddah', lemma: canonHebLemma('H5657') }],
  ['H562->H561',   { label: 'omer_to_emer', lemma: canonHebLemma('H561') }],
  ['H6466->H6467', { label: 'paal_v_to_poal_n', lemma: canonHebLemma('H6467') }],
  ['H6342->H6343', { label: 'pachad_v_to_n', lemma: canonHebLemma('H6343') }],
  ['H5715->H5713', { label: 'edut_to_edah', lemma: canonHebLemma('H5713') }],
  ['H3468->H3444', { label: 'yesha_to_yeshuah', lemma: canonHebLemma('H3444') }]
]);

// Slice 2: 42 newly verified Hebrew plene/defective matres-lectionis pairs (D2)
const VERIFIED_D2_MATRES_V142 = new Map([
  ['H7067->H7072', { label: 'qanna_to_qanno', lemma: canonHebLemma('H7072') }],
  ['H3176->H2342', { label: 'yachal_to_chul', lemma: canonHebLemma('H2342') }],
  ['H8269->H7786', { label: 'sar_to_sur', lemma: canonHebLemma('H7786') }],
  ['H3083->H3129', { label: 'yehonatan_to_yonatan', lemma: canonHebLemma('H3129') }],
  ['H4899->H4886', { label: 'mashiach_to_mashach', lemma: canonHebLemma('H4886') }],
  ['H977->H972',   { label: 'bachar_to_bachir', lemma: canonHebLemma('H972') }],
  ['H5324->H5333', { label: 'natsav_to_netsiv', lemma: canonHebLemma('H5333') }],
  ['H3748->H3773', { label: 'keritut_to_karutah', lemma: canonHebLemma('H3773') }],
  ['H4005->H4004', { label: 'mivchar_to_mivchor', lemma: canonHebLemma('H4004') }],
  ['H3169->H2396', { label: 'yechizqiyah_to_chizqiyah', lemma: canonHebLemma('H2396') }],
  ['H4318->H4320', { label: 'mikah_to_mikayah', lemma: canonHebLemma('H4320') }],
  ['H1540->H1473', { label: 'galah_to_golah', lemma: canonHebLemma('H1473') }],
  ['H1789->H1787', { label: 'dishan_to_dishon', lemma: canonHebLemma('H1787') }],
  ['H5071->H5072', { label: 'nedavah_to_nedavyah', lemma: canonHebLemma('H5072') }],
  ['H3612->H3620', { label: 'kalev_to_keluv', lemma: canonHebLemma('H3620') }],
  ['H5151->H5163', { label: 'nachum_to_nacham', lemma: canonHebLemma('H5163') }],
  ['H7887->H7956', { label: 'shiloh_to_shelah', lemma: canonHebLemma('H7956') }],
  ['H3273->H3262', { label: 'yeiel_to_yeuel', lemma: canonHebLemma('H3262') }],
  ['H4922->H4921', { label: 'meshullemet_to_meshillemit', lemma: canonHebLemma('H4921') }],
  ['H5703->H5714', { label: 'ad_to_iddo', lemma: canonHebLemma('H5714') }],
  ['H3865->H3850', { label: 'lud_to_lod', lemma: canonHebLemma('H3850') }],
  ['H1228->H1227', { label: 'baqbuq_orthography', lemma: canonHebLemma('H1227') }],
  ['H7227->H7228', { label: 'rav_adj_to_rav_archer', lemma: canonHebLemma('H7228') }],
  ['H3018->H3022', { label: 'yegia_to_yaga', lemma: canonHebLemma('H3022') }],
  ['H3847->H3830', { label: 'lavash_to_levush_d2', lemma: canonHebLemma('H3830') }],
  ['H3418->H3387', { label: 'yereq_to_yaroq', lemma: canonHebLemma('H3387') }],
  ['H3256->H3250', { label: 'yasar_to_yissor', lemma: canonHebLemma('H3250') }],
  ['H5828->H5826', { label: 'ezer_to_azar', lemma: canonHebLemma('H5826') }],
  ['H340->H341',   { label: 'ayav_to_oyev_d2', lemma: canonHebLemma('H341') }],
  ['H7230->H7231', { label: 'rov_to_ravav', lemma: canonHebLemma('H7231') }],
  ['H1995->H1993', { label: 'hamon_to_hamah', lemma: canonHebLemma('H1993') }],
  ['H855->H857',   { label: 'et_to_atah', lemma: canonHebLemma('H857') }],
  ['H7227->H7231', { label: 'rav_to_ravav', lemma: canonHebLemma('H7231') }],
  ['H3233->H3225', { label: 'yemani_to_yamin', lemma: canonHebLemma('H3225') }],
  ['H7393->H7398', { label: 'rekev_to_rekuv', lemma: canonHebLemma('H7398') }],
  ['H6217->H6231', { label: 'ashuq_to_ashaq', lemma: canonHebLemma('H6231') }],
  ['H5273->H5278', { label: 'naim_to_noam', lemma: canonHebLemma('H5278') }],
  ['H5216->H5215', { label: 'nir_lamp_to_nir', lemma: canonHebLemma('H5215') }],
  ['H7941->H7910', { label: 'shekar_to_shikkor', lemma: canonHebLemma('H7910') }],
  ['H3498->H3148', { label: 'yatar_to_yoter', lemma: canonHebLemma('H3148') }],
  ['H7985->H7983', { label: 'ara_sholtan_to_heb_shilton', lemma: canonHebLemma('H7983') }],
  ['H6467->H6466', { label: 'poal_n_to_paal_v', lemma: canonHebLemma('H6466') }]
]);

// Slice 3: Verified Biblical Aramaic 3B pairs (DEFERRED_ARA_3B_NOT_UNIQUE_IN_VERSE enforced)
const VERIFIED_ARA_3B_V142 = new Map([
  ['H7110->H7109', { label: 'heb_qetseph_to_ara_qetsaph', lemma: canonHebLemma('H7109') }],
  ['H7652->H7655', { label: 'heb_sheva_to_ara_shivah', lemma: canonHebLemma('H7655') }],
  ['H7985->H7990', { label: 'ara_sholtan_to_shallit', lemma: canonHebLemma('H7990') }]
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

function checkV142Guards({ r, tok, lang, witnessIdx, stemIdx, lexIdx, overrideStrongsId }) {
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

function buildDiffRecordV142({
  slice, subSlice, verseSetId, verseSetSize,
  r, tok, targetPos, targetLocator, lang,
  witnessCount, viaStem, fillNullMorph, newStrongsId, updateOrigWord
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
    engine: 'v1.42', slice, subSlice, verseSetId, verseSetSize,
    id: r.id, vk: r.vk, lang, arPos: r.arPos, arWord: r.arWord,
    wmsPrimaryId: primaryWms.id, wmsPrimaryOldPos: primaryWms.origPos, wmsPrimaryNewPos: targetPos,
    wmsPrimaryNewStrongs: newStrongsId || null,
    wmsPrimaryNewMorph: fillNullMorph ? tok.morph : null,
    wmsPrimaryNewComp: (tokSurf && normNull(tokSurf) !== normNull(primaryWms.origComponent)) ? tokSurf : null,
    witnessCount, viaStem: Boolean(viaStem), locks, before, after
  };
}

// =========================================================================
// SLICE 1: D1 Hebrew Verified Pairs (46 new pairs)
// =========================================================================
function solveVerseSlice1D1HebV142({ sliceName, book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx, stemIdx, lexIdx, excludeRowIds, reservedTargetPositions }) {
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
    const vPair = VERIFIED_D1_HEB_V142.get(`${sNorm}->${nums[0]}`);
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
    const g = checkV142Guards({ r, tok: t, lang, witnessIdx, stemIdx, lexIdx, overrideStrongsId: nums[0] });
    if (!g.ok) { rejected.push({ arPos: r.arPos, reason: g.reason }); continue; }

    const rec = buildDiffRecordV142({
      slice: sliceName, subSlice: '1A_d1_hebrew_v142_verified_pairs',
      verseSetId: `v142_s1_${vk}_${++setIdx}`, verseSetSize: 1,
      r, tok: t, targetPos: t.pos, targetLocator, lang,
      witnessCount: g.witnessCount, viaStem: g.viaStem,
      fillNullMorph: !r.origMorph, newStrongsId: nums[0], updateOrigWord: vPair.lemma
    });
    if (rec) { moves.push(rec); localTargets.add(t.pos); }
  }
  return { moves, rejected };
}

// =========================================================================
// SLICE 2: D2 Hebrew Plene/Defective Matres Lectionis (42 new pairs)
// =========================================================================
function solveVerseSlice2D2MatresV142({ sliceName, book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx, stemIdx, lexIdx, excludeRowIds, reservedTargetPositions }) {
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
    const vPair = VERIFIED_D2_MATRES_V142.get(`${sNorm}->${nums[0]}`);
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
    const g = checkV142Guards({ r, tok: t, lang, witnessIdx, stemIdx, lexIdx, overrideStrongsId: nums[0] });
    if (!g.ok) { rejected.push({ arPos: r.arPos, reason: g.reason }); continue; }

    const rec = buildDiffRecordV142({
      slice: sliceName, subSlice: '2A_d2_hebrew_v142_matres_pairs',
      verseSetId: `v142_s2_${vk}_${++setIdx}`, verseSetSize: 1,
      r, tok: t, targetPos: t.pos, targetLocator, lang,
      witnessCount: g.witnessCount, viaStem: g.viaStem,
      fillNullMorph: !r.origMorph, newStrongsId: nums[0], updateOrigWord: vPair.lemma
    });
    if (rec) { moves.push(rec); localTargets.add(t.pos); }
  }
  return { moves, rejected };
}

// =========================================================================
// SLICE 3: Aramaic 3B/D2 Verified Pairs (DEFERRED_ARA_3B_NOT_UNIQUE_IN_VERSE enforced)
// =========================================================================
function solveVerseSlice3AramaicV142({ sliceName, book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx, stemIdx, lexIdx, excludeRowIds, reservedTargetPositions }) {
  if (isProtected || lang !== 'aramaic') return { moves: [], rejected: [] };
  const tokList = tokens.map((t, i) => ({ ...t, pos: t.pos || (i + 1) }));
  const oshbOsis = OT_BOOK_MAP[book], vk = `${book}:${ch}:${vs}`;
  const mkLoc = (pos) => `OSHB:B${String(book).padStart(2, '0')}.C${bhsCh}.V${bhsVs}.w${pos}`;

  const cleanAnchors = [];
  for (const r of rows) {
    const posList = getRowClaimedPositions(r);
    if (r.st.overall && posList.length) cleanAnchors.push({ id: r.id, arPos: r.arPos, minPos: Math.min(...posList), maxPos: Math.max(...posList) });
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
    if (curTok && tokenConsEq(r, curTok, false)) {
      if (tokList.filter(t => tokenConsEq(r, t, false)).length !== 1) {
        rejected.push({ arPos: r.arPos, reason: 'DEFERRED_ARA_3B_NOT_UNIQUE_IN_VERSE' }); continue;
      }
      const nums = extractOshbStrongsNums(curTok);
      if (nums.length !== 1) continue;
      const vPair = VERIFIED_ARA_3B_V142.get(`${sNorm}->${nums[0]}`);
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
      const g = checkV142Guards({ r, tok: curTok, lang, witnessIdx, stemIdx, lexIdx, overrideStrongsId: nums[0] });
      if (!g.ok) { rejected.push({ arPos: r.arPos, reason: g.reason }); continue; }

      const rec = buildDiffRecordV142({
        slice: sliceName, subSlice: '3A_aramaic_inplace_3b_v142',
        verseSetId: `v142_s3_${vk}_${++setIdx}`, verseSetSize: 1,
        r, tok: curTok, targetPos: curTok.pos, targetLocator, lang,
        witnessCount: g.witnessCount, viaStem: g.viaStem,
        fillNullMorph: !r.origMorph, newStrongsId: nums[0], updateOrigWord: vPair.lemma
      });
      if (rec) { moves.push(rec); localTargets.add(curTok.pos); }
      continue;
    }

    const matres = stripMatres(r.origSurface);
    if (matres.length >= 2 && tokList.filter(t => stripMatres(t.text || t.surface || '') === matres).length === 1) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_ARA_D2_STRONGS_PAIR_NOT_VERIFIED' });
    }
  }
  return { moves, rejected };
}

// =========================================================================
// SLICE 4: Explicit D3 (Hebrew prefix) & D4 (Greek fold) Telemetry Tracking
// =========================================================================
function trackVerseSlice4D3D4Telemetry({ lang, tokens, rows, isProtected, telemetry }) {
  if (isProtected) return { moves: [], rejected: [] };
  const isGreek = lang === 'greek';
  const tokList = tokens.map((t, i) => ({ ...t, pos: t.pos || (i + 1) }));
  const cleanAnchors = [], claimedCount = new Map();
  for (const r of rows) {
    const posList = getRowClaimedPositions(r);
    for (const p of posList) claimedCount.set(p, (claimedCount.get(p) || 0) + 1);
    if (r.st.overall && posList.length) cleanAnchors.push({ arPos: r.arPos, minPos: Math.min(...posList), maxPos: Math.max(...posList) });
  }
  const rejected = [];

  for (const r of rows) {
    if (r.st.overall || r.relType === 'ar_syntactic' || !r.strongsId || !r.origSurface) continue;
    if (r.morphSource === 'manual_review' || r.morphSource === 'scrivener_tr' || r.morphSource === 'strongs_lexicon') continue;
    if ((r.wms || []).length !== 1) continue;
    const sNorm = normStrongs(r.strongsId);
    if (tokList.some(t => tokStrongsMatch(t, sNorm, isGreek))) continue;

    if (!isGreek) {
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
      telemetry.d3TotalRemaining++;
      if (d3Hits.length > 1) { telemetry.d3NotUnique++; rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D3_NOT_UNIQUE_PREFIX' }); }
      else { telemetry.d3UnverifiedPair++; rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D3_STRONGS_PAIR_NOT_VERIFIED' }); }
    } else {
      const vGrk = VERIFIED_D4_GRK_V140.get(sNorm);
      if (!vGrk) continue;
      const gf = foldGreekBase(r.origSurface);
      if (!gf) continue;
      const d4Hits = tokList.filter(t => {
        const tf = foldGreekBase(t.surfaceClean || t.surface || t.text || '');
        if (!tf) return false;
        const surfOk = (tf === gf) || (tf + 'ς' === gf) || (gf + 'ς' === tf) || (tf + 'ν' === gf) || (gf + 'ν' === tf);
        return surfOk && foldGreekBase(t.lemma || '') === vGrk.lemmaBase;
      });
      if (d4Hits.length === 0) continue;
      telemetry.d4VerifiedStrongsTotalRemaining++;
      if (d4Hits.length > 1) { telemetry.d4NotUnique++; rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D4_GREEK_NOT_UNIQUE' }); continue; }
      const t = d4Hits[0];
      const isInPlace = t.pos === r.origPos;
      const slotFree = isInPlace ? isInPlaceFreeOfOtherClaims(r, t.pos, rows) : ((claimedCount.get(t.pos) || 0) === 0);
      if (!slotFree) { telemetry.d4TargetOccupied++; rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D4_GREEK_TARGET_OCCUPIED' }); continue; }
      if (crossesAnyAnchor(r.arPos, t.pos, cleanAnchors)) { telemetry.d4CrossesOrInversion++; rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D4_GREEK_CROSSES_OR_INVERSION' }); continue; }
      telemetry.d4OtherGuardDeferred++;
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D4_GREEK_CONTEXT_OR_MORPH_GUARD' });
    }
  }
  return { moves: [], rejected };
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

  if (!fs.existsSync(BASE_V141_DB)) throw new Error(`Missing isolated v1.41 base DB: ${BASE_V141_DB}`);
  const actualBaseSha = sha256File(BASE_V141_DB);
  if (actualBaseSha !== EXPECTED_V141_SHA) throw new Error(`v1.41 base DB SHA mismatch: expected ${EXPECTED_V141_SHA}, got ${actualBaseSha}`);
  console.log(`Verified v1.41 isolated base DB SHA-256: ${actualBaseSha}`);

  const protectedSet = loadProtectedAdjudicatedVerses();
  const baseProtectedFp = computeProtectedRegistryFingerprint(BASE_V141_DB, protectedSet, sqlitePath);
  const { oshbByBook, sblByBook } = loadAllSources();

  const statusMap = new Map();
  let totalRows = 0, cleanRows = 0, alertedRows = 0;
  for (const l of fs.readFileSync(BASE_V141_STATUS, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const [id, , , ov, lex, surf, morph, loc] = l.split('\t');
    const st = { overall: ov === '1', lexical: lex === '1', lemmaSurface: surf === '1', morphology: morph === '1', sourceLocator: loc === '1' };
    statusMap.set(id, st);
    totalRows++;
    if (st.overall) cleanRows++; else alertedRows++;
  }

  const witnessIdx = buildOutsideVerseCleanWitnessIndex(BASE_V141_DB, statusMap, sqlitePath, ROOT);
  const tmpSql = path.join(ROOT, 'scratch/_tmp_v142_dump.sql');
  const tmpWm = path.join(ROOT, 'scratch/_tmp_v142_wm.tsv');
  const tmpWms = path.join(ROOT, 'scratch/_tmp_v142_wms.tsv');
  fs.writeFileSync(tmpSql,
    `.mode tabs\n.headers off\n` +
    `.output ${tmpWm.replace(/\\/g, '/')}\n` +
    `SELECT wm.id, vr.book_id, vr.chapter_num, vr.verse_num, wm.ar_word_position, wm.ar_word, COALESCE(wm.orig_word_position,''), COALESCE(wm.strongs_id,''), COALESCE(wm.orig_word,''), COALESCE(wm.orig_surface,''), COALESCE(wm.orig_morphology,''), COALESCE(wm.morph_pos,''), COALESCE(wm.morph_stem,''), COALESCE(wm.morph_tense,''), COALESCE(wm.morph_voice,''), COALESCE(wm.morph_mood,''), COALESCE(wm.morph_person,''), COALESCE(wm.morph_number,''), COALESCE(wm.morph_gender,''), COALESCE(wm.morph_case,''), COALESCE(wm.verified_locator,''), COALESCE(wm.morph_source,''), COALESCE(wm.verified_source,''), COALESCE(wm.relation_type,'') FROM verses vr JOIN word_mappings wm ON wm.verse_id = vr.id ORDER BY vr.book_id, vr.chapter_num, vr.verse_num, wm.ar_word_position;\n` +
    `.output ${tmpWms.replace(/\\/g, '/')}\n` +
    `SELECT rowid, mapping_id, COALESCE(strongs_id,''), COALESCE(orig_word_position,''), COALESCE(link_role,''), COALESCE(link_order,1), COALESCE(orig_component,''), COALESCE(orig_morphology,''), COALESCE(morph_source,'') FROM word_mapping_strongs ORDER BY mapping_id, link_order;\n`,
    'utf8'
  );
  execFileSync(sqlitePath, [BASE_V141_DB], { input: `.read ${tmpSql.replace(/\\/g, '/')}\n`, maxBuffer: 64 * 1024 * 1024 });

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
  const lexIdx = buildLexiconArabicStemIndexV131(BASE_V141_DB, sqlitePath);

  const s1 = [], s2 = [], s3 = [], s4 = [];
  const deferredReasons = { slice1: {}, slice2: {}, slice3: {}, slice4: {} };
  const incRej = (b, r) => { b[r] = (b[r] || 0) + 1; };
  const d3AndD4RemainingTelemetry = {
    d3TotalRemaining: 0, d3NotUnique: 0, d3UnverifiedPair: 0,
    d4VerifiedStrongsTotalRemaining: 0, d4NotUnique: 0, d4TargetOccupied: 0, d4CrossesOrInversion: 0, d4OtherGuardDeferred: 0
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

    const usedIds = new Set(), usedTargets = new Set();
    const addMoves = (arr, ms) => { for (const m of ms) { arr.push(m); usedIds.add(m.id); usedTargets.add(m.wmsPrimaryNewPos); } };

    if (lang === 'hebrew') {
      const r1 = solveVerseSlice1D1HebV142({ sliceName: 'slice1_d1_hebrew_v142_verified_pairs', book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexIdx, excludeRowIds: usedIds, reservedTargetPositions: usedTargets });
      addMoves(s1, r1.moves); for (const x of r1.rejected) incRej(deferredReasons.slice1, x.reason);
      const r2 = solveVerseSlice2D2MatresV142({ sliceName: 'slice2_d2_hebrew_v142_matres_pairs', book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexIdx, excludeRowIds: usedIds, reservedTargetPositions: usedTargets });
      addMoves(s2, r2.moves); for (const x of r2.rejected) incRej(deferredReasons.slice2, x.reason);
      const r4 = trackVerseSlice4D3D4Telemetry({ lang, tokens, rows, isProtected: false, telemetry: d3AndD4RemainingTelemetry });
      for (const x of r4.rejected) incRej(deferredReasons.slice4, x.reason);
    } else if (lang === 'aramaic') {
      const r3 = solveVerseSlice3AramaicV142({ sliceName: 'slice3_aramaic_v142_verified_3b_d2', book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexIdx, excludeRowIds: usedIds, reservedTargetPositions: usedTargets });
      addMoves(s3, r3.moves); for (const x of r3.rejected) incRej(deferredReasons.slice3, x.reason);
    } else {
      const r4 = trackVerseSlice4D3D4Telemetry({ lang, tokens, rows, isProtected: false, telemetry: d3AndD4RemainingTelemetry });
      for (const x of r4.rejected) incRej(deferredReasons.slice4, x.reason);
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

  const f1 = writeDiff('scripts/engine_v1_42_slice1_d1_heb_diff.jsonl', s1);
  const f2 = writeDiff('scripts/engine_v1_42_slice2_d2_matres_diff.jsonl', s2);
  const f3 = writeDiff('scripts/engine_v1_42_slice3_ara_3b_diff.jsonl', s3);
  const f4 = writeDiff('scripts/engine_v1_42_slice4_d3_d4_diff.jsonl', s4);
  const fU = writeDiff('scripts/engine_v1_42_union_frozen_diff.jsonl', unionDiffs);

  const buildIsoDb = (relOut, arr) => {
    const outPath = path.join(ROOT, relOut);
    fs.copyFileSync(BASE_V141_DB, outPath);
    if (arr.length > 0) applyV137DiffRecordsAtomically(outPath, arr, sqlitePath);
    const afterFp = computeProtectedRegistryFingerprint(outPath, protectedSet, sqlitePath);
    const eq = verifyProtectedFingerprintsEqual(baseProtectedFp, afterFp);
    if (!eq.identical) throw new Error(`Protected fingerprint drifted on ${relOut}: ${JSON.stringify(eq)}`);
    return { path: relOut, isolatedDbSha256: sha256File(outPath), protectedIdentical: eq };
  };

  const d1 = buildIsoDb('scratch/isolated_v1_42_slice1.db', s1);
  const d2 = buildIsoDb('scratch/isolated_v1_42_slice2.db', s2);
  const d3 = buildIsoDb('scratch/isolated_v1_42_slice3.db', s3);
  const d4 = buildIsoDb('scratch/isolated_v1_42_slice4.db', s4);
  const dU = buildIsoDb('scratch/isolated_v1_42_union.db', unionDiffs);

  const sortMapObj = o => Object.fromEntries(Object.entries(o).sort((a, b) => b[1] - a[1]));
  const summary = {
    engine: 'Engine v1.42',
    frozenV141Commit: 'eb134fdb562878104e765ac51374dfd8bf53c73c',
    frozenV141DbSha256: actualBaseSha,
    accreditedV415Commit: 'e04fb90ed229949c0dd2cab0f657175a0fb6ec6d',
    accreditedV415DbSha256: EXPECTED_V415_SHA,
    baselineV141Stats: { totalRows, cleanRows, alertedRows },
    deferredCounterShiftNoteV140ToV141:
      'Because each engine version loads only its newly added verified-pair map (without re-listing earlier versions\' already-occupied pairs), rows whose pairs were verified in v1.40 but blocked by TARGET_OCCUPIED (D1: 252->68; D2: 47->15) were reclassified under STRONGS_PAIR_NOT_VERIFIED in v1.41 (D1: 4,132->4,309; D2: 670->693). Total remaining alerted rows strictly decreased.',
    d3AndD4RemainingTelemetry,
    explicitlyOutOfScopeDeferred: {
      D5_true_paraphrase_or_unaligned: 22047,
      van_dyck_additions: 12320,
      tr_vs_sblgnt_edition_differences: 2311
    },
    elapsedMs: Date.now() - t0,
    deferredReasonsBySlice: {
      slice1: sortMapObj(deferredReasons.slice1),
      slice2: sortMapObj(deferredReasons.slice2),
      slice3: sortMapObj(deferredReasons.slice3),
      slice4: sortMapObj(deferredReasons.slice4)
    },
    slices: {
      slice1_d1_hebrew_v142_verified_pairs: { ...summarizeSlice(s1), diffPath: f1.path, diffSha256: f1.sha256, isolatedDbSha256: d1.isolatedDbSha256, protectedIdentical: d1.protectedIdentical },
      slice2_d2_hebrew_v142_matres_pairs: { ...summarizeSlice(s2), diffPath: f2.path, diffSha256: f2.sha256, isolatedDbSha256: d2.isolatedDbSha256, protectedIdentical: d2.protectedIdentical },
      slice3_aramaic_v142_verified_3b_d2: { ...summarizeSlice(s3), diffPath: f3.path, diffSha256: f3.sha256, isolatedDbSha256: d3.isolatedDbSha256, protectedIdentical: d3.protectedIdentical },
      slice4_d3_d4_tracking_and_telemetry: { ...summarizeSlice(s4), diffPath: f4.path, diffSha256: f4.sha256, isolatedDbSha256: d4.isolatedDbSha256, protectedIdentical: d4.protectedIdentical },
      union_all_four: { ...summarizeSlice(unionDiffs), diffPath: fU.path, diffSha256: fU.sha256, isolatedDbSha256: dU.isolatedDbSha256, protectedIdentical: dU.protectedIdentical, pairwiseOverlap: overlap }
    }
  };
  fs.writeFileSync(path.join(ROOT, 'scripts/engine_v1_42_inventory_and_summary.json'), JSON.stringify(summary, null, 2), 'utf8');
  console.log('\n=== Engine v1.42 Generation Summary ===');
  console.log('Slice 1 (D1 Heb):     ', s1.length, 'rows /', summary.slices.slice1_d1_hebrew_v142_verified_pairs.verses, 'verses');
  console.log('Slice 2 (D2 Matres):  ', s2.length, 'rows /', summary.slices.slice2_d2_hebrew_v142_matres_pairs.verses, 'verses');
  console.log('Slice 3 (Aramaic 3B): ', s3.length, 'rows /', summary.slices.slice3_aramaic_v142_verified_3b_d2.verses, 'verses');
  console.log('Slice 4 (D3/D4 Tele): ', s4.length, 'rows | telemetry:', JSON.stringify(d3AndD4RemainingTelemetry));
  console.log('UNION (v1.42):        ', unionDiffs.length, 'rows /', summary.slices.union_all_four.verses, 'verses, overlap:', overlap);
  console.log('Union Diff SHA-256:   ', fU.sha256);
  console.log('Union DB SHA-256:     ', dU.isolatedDbSha256);
  console.log(`Done in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

if (require.main === module) main();

module.exports = {
  solveVerseSlice1D1HebV142,
  solveVerseSlice2D2MatresV142,
  solveVerseSlice3AramaicV142,
  trackVerseSlice4D3D4Telemetry,
  VERIFIED_D1_HEB_V142,
  VERIFIED_D2_MATRES_V142,
  VERIFIED_ARA_3B_V142
};
