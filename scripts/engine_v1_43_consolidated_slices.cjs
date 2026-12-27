/**
 * scripts/engine_v1_43_consolidated_slices.cjs
 *
 * Engine v1.43 — Built on Accredited v1.0.416+416 (`81b49859...`, isolated DB `30b5e2ec...`),
 * strictly inside `scripts/` (NO modifications to `mobile/**`, `.github/**`, or APK build).
 *
 * 4 Pairwise-Disjoint Slices (0 overlap, 0 clean rows touched, 0 AR_SYNTACTIC touched, 0 non-NULL morph overwrites):
 *   - Slice 1 (`slice1_d1_hebrew_v143_verified_pairs`):
 *       61 newly verified Hebrew Strong's pairs inside `DEFERRED_D1_STRONGS_PAIR_NOT_VERIFIED`, requiring
 *       exact consonantal surface match, unique free slot, zero anchor crossing/inversion, strict Vav parity,
 *       orig_morphology IS NULL, canonical `strongsHebrewMap` lemmas, and independent outside-verse Arabic witness.
 *   - Slice 2 (`slice2_d2_hebrew_v143_matres_pairs`):
 *       31 newly verified Hebrew plene/defective matres-lectionis (`ו`/`י`) pairs inside
 *       `DEFERRED_D2_STRONGS_PAIR_NOT_VERIFIED` with zero non-NULL morphology overwrites.
 *   - Slice 3 (`slice3_aramaic_v143_verified_3b_d2`):
 *       11 newly verified Biblical Aramaic 3B & D2 pairs with `DEFERRED_ARA_3B_NOT_UNIQUE_IN_VERSE` strictly enforced.
 *   - Slice 4 (`slice4_d3_heb_and_d4_greek_v143`):
 *       4A: 4 verified Hebrew D3 prefix-stripped pairs (`orig_morphology IS NULL`).
 *       4B: 16 newly verified Greek D4 folded-surface pairs (`orig_morphology IS NULL`, moving Greek above 53.4876%).
 *       Preserves explicit `d3AndD4RemainingTelemetry` and `explicitlyOutOfScopeDeferred` counters.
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
const { VERIFIED_D4_GRK_V140 } = require('./engine_v1_40_consolidated_slices.cjs');
const { canonArabicWord } = require('./whole_verse_general_repair_engine.cjs');
require('./ensure_scrivener_tr.cjs');

const ROOT = path.resolve(__dirname, '..');
const BASE_V416_DB = path.join(ROOT, 'scratch/isolated_v416_base.db');
const BASE_V416_STATUS = path.join(ROOT, 'scratch/v1_42_union_status.tsv');
const EXPECTED_V416_SHA = '30b5e2ecda274a94b276c2e1981d7cc1e7777a002c6f29675a9cf3b1e55cb006';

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

// Slice 1: 61 newly verified Hebrew Strong's pairs for D1 exact-surface repair (orig_morphology IS NULL)
const VERIFIED_D1_HEB_V143 = new Map([
  ['H426->H430',   { label: 'ara_elah_to_heb_elohim', lemma: canonHebLemma('H430') }],
  ['H3845->H1121', { label: 'livni_to_ben', lemma: canonHebLemma('H1121') }],
  ['H136->H113',   { label: 'adonai_to_adon', lemma: canonHebLemma('H113') }],
  ['H3068->H3069', { label: 'yhwh_to_yehowih', lemma: canonHebLemma('H3069') }],
  ['H8027->H7969', { label: 'shalash_to_shalosh', lemma: canonHebLemma('H7969') }],
  ['H4437->H4427', { label: 'ara_malku_to_heb_malak', lemma: canonHebLemma('H4427') }],
  ['H7126->H7130', { label: 'qarav_to_qerev', lemma: canonHebLemma('H7130') }],
  ['H6189->H6190', { label: 'arel_to_orlah', lemma: canonHebLemma('H6190') }],
  ['H6213->H4639', { label: 'asah_to_maaseh', lemma: canonHebLemma('H4639') }],
  ['H4118->H4120', { label: 'maher_to_meherah', lemma: canonHebLemma('H4120') }],
  ['H6485->H6486', { label: 'paqad_to_pequddah', lemma: canonHebLemma('H6486') }],
  ['H270->H271',   { label: 'achaz_v_to_np', lemma: canonHebLemma('H271') }],
  ['H1847->H3045', { label: 'daat_to_yada', lemma: canonHebLemma('H3045') }],
  ['H7393->H4818', { label: 'rekev_to_merkavah', lemma: canonHebLemma('H4818') }],
  ['H4720->H6942', { label: 'miqdash_to_qadash', lemma: canonHebLemma('H6942') }],
  ['H4437->H4467', { label: 'malku_to_mamlakah', lemma: canonHebLemma('H4467') }],
  ['H4801->H7350', { label: 'merchaq_to_rachoq', lemma: canonHebLemma('H7350') }],
  ['H4279->H4283', { label: 'machar_to_mochorat', lemma: canonHebLemma('H4283') }],
  ['H4374->H4372', { label: 'mekasseh_to_mikseh', lemma: canonHebLemma('H4372') }],
  ['H1581->H1583', { label: 'gamal_to_gamliel', lemma: canonHebLemma('H1583') }],
  ['H6944->H4720', { label: 'qodesh_to_miqdash', lemma: canonHebLemma('H4720') }],
  ['H3715->H3716', { label: 'kefir_to_kefirah', lemma: canonHebLemma('H3716') }],
  ['H1219->H4013', { label: 'batsar_to_mivtsar', lemma: canonHebLemma('H4013') }],
  ['H5458->H5462', { label: 'segor_to_sagar', lemma: canonHebLemma('H5462') }],
  ['H7651->H7637', { label: 'sheva_to_shevii', lemma: canonHebLemma('H7637') }],
  ['H265->H266',   { label: 'achoach_to_achochi', lemma: canonHebLemma('H266') }],
  ['H4437->H4438', { label: 'ara_malku_to_heb_malkut', lemma: canonHebLemma('H4438') }],
  ['H3390->H3389', { label: 'ara_jerusalem_to_heb', lemma: canonHebLemma('H3389') }],
  ['H2530->H2532', { label: 'chamad_to_chemdah', lemma: canonHebLemma('H2532') }],
  ['H400->H3978',  { label: 'okel_to_maakal', lemma: canonHebLemma('H3978') }],
  ['H3046->H3048', { label: 'yeda_to_yedayah', lemma: canonHebLemma('H3048') }],
  ['H1954->H1955', { label: 'hoshea_to_hoshayah', lemma: canonHebLemma('H1955') }],
  ['H1348->H1346', { label: 'geut_to_gaavah', lemma: canonHebLemma('H1346') }],
  ['H7832->H7814', { label: 'sachaq_to_sechoq', lemma: canonHebLemma('H7814') }],
  ['H3731->H3732', { label: 'kaftor_to_kaftori', lemma: canonHebLemma('H3732') }],
  ['H8088->H4927', { label: 'shema_to_mishma', lemma: canonHebLemma('H4927') }],
  ['H3278->H3281', { label: 'yael_to_yalam', lemma: canonHebLemma('H3281') }],
  ['H3441->H3440', { label: 'yishvi_to_yishvi', lemma: canonHebLemma('H3440') }],
  ['H5797->H5794', { label: 'oz_to_az', lemma: canonHebLemma('H5794') }],
  ['H6429->H6430', { label: 'peleshet_to_pelishti', lemma: canonHebLemma('H6430') }],
  ['H8247->H8246', { label: 'shaqed_to_shaqad', lemma: canonHebLemma('H8246') }],
  ['H1137->H1121', { label: 'bani_to_ben', lemma: canonHebLemma('H1121') }],
  ['H7122->H7125', { label: 'qara_to_qirah', lemma: canonHebLemma('H7125') }],
  ['H3577->H3579', { label: 'kazav_to_kozbi', lemma: canonHebLemma('H3579') }],
  ['H398->H3978',  { label: 'akal_to_maakal', lemma: canonHebLemma('H3978') }],
  ['H4437->H4468', { label: 'malku_to_mamlakut', lemma: canonHebLemma('H4468') }],
  ['H7358->H7356', { label: 'rechem_to_racham', lemma: canonHebLemma('H7356') }],
  ['H2388->H2394', { label: 'chazaq_to_chozqah', lemma: canonHebLemma('H2394') }],
  ['H6459->H6456', { label: 'pesel_to_pesil', lemma: canonHebLemma('H6456') }],
  ['H5288->H5291', { label: 'naar_to_naarah', lemma: canonHebLemma('H5291') }],
  ['H4390->H4395', { label: 'male_to_meleah', lemma: canonHebLemma('H4395') }],
  ['H5895->H5896', { label: 'ayir_to_ira', lemma: canonHebLemma('H5896') }],
  ['H6698->H6865', { label: 'tsur_to_tsor', lemma: canonHebLemma('H6865') }],
  ['H1697->H1696', { label: 'davar_n_to_v', lemma: canonHebLemma('H1696') }],
  ['H6412->H6413', { label: 'palit_to_peletah', lemma: canonHebLemma('H6413') }],
  ['H1065->H1058', { label: 'beki_to_bakah', lemma: canonHebLemma('H1058') }],
  ['H3878->H3881', { label: 'levi_to_levii', lemma: canonHebLemma('H3881') }],
  ['H3474->H3477', { label: 'yashar_v_to_adj', lemma: canonHebLemma('H3477') }],
  ['H3286->H5774', { label: 'yaaf_to_uf_weary', lemma: canonHebLemma('H5774') }],
  ['H5439->H5437', { label: 'saviv_to_savav', lemma: canonHebLemma('H5437') }],
  ['H1696->H1697', { label: 'davar_v_to_n', lemma: canonHebLemma('H1697') }]
]);

// Slice 2: 31 newly verified Hebrew plene/defective matres-lectionis pairs (D2, orig_morphology IS NULL)
const VERIFIED_D2_MATRES_V143 = new Map([
  ['H5237->H5236', { label: 'nokri_to_nekar', lemma: canonHebLemma('H5236') }],
  ['H1077->H1097', { label: 'bal_to_beli', lemma: canonHebLemma('H1097') }],
  ['H251->H283',   { label: 'ach_to_achyo', lemma: canonHebLemma('H283') }],
  ['H2438->H2361', { label: 'chiram_to_churam', lemma: canonHebLemma('H2361') }],
  ['H3206->H3211', { label: 'yeled_to_yalid', lemma: canonHebLemma('H3211') }],
  ['H7937->H7910', { label: 'shakar_to_shikkor', lemma: canonHebLemma('H7910') }],
  ['H8671->H8672', { label: 'teshii_to_tesha', lemma: canonHebLemma('H8672') }],
  ['H5871->H5859', { label: 'ayin_to_iyyon', lemma: canonHebLemma('H5859') }],
  ['H7503->H7509', { label: 'rafah_to_refayah', lemma: canonHebLemma('H7509') }],
  ['H251->H277',   { label: 'ach_to_achi_np', lemma: canonHebLemma('H277') }],
  ['H7622->H7678', { label: 'shevut_to_shabbetai', lemma: canonHebLemma('H7678') }],
  ['H7431->H7430', { label: 'remes_to_ramas', lemma: canonHebLemma('H7430') }],
  ['H3206->H2056', { label: 'yeled_to_valad', lemma: canonHebLemma('H2056') }],
  ['H7747->H7744', { label: 'shuchi_to_shuach', lemma: canonHebLemma('H7744') }],
  ['H1961->H1933', { label: 'hayah_to_hava', lemma: canonHebLemma('H1933') }],
  ['H2658->H2660', { label: 'chafar_to_chefer', lemma: canonHebLemma('H2660') }],
  ['H8042->H8040', { label: 'semali_to_semol', lemma: canonHebLemma('H8040') }],
  ['H7617->H7633', { label: 'shavah_to_shivyah', lemma: canonHebLemma('H7633') }],
  ['H7243->H7254', { label: 'revii_to_reva_np', lemma: canonHebLemma('H7254') }],
  ['H3691->H3686', { label: 'kislev_to_kesil', lemma: canonHebLemma('H3686') }],
  ['H6810->H6730', { label: 'tsair_to_tsior', lemma: canonHebLemma('H6730') }],
  ['H1->H21',      { label: 'av_to_abi_np', lemma: canonHebLemma('H21') }],
  ['H5011->H5015', { label: 'nov_to_nevo', lemma: canonHebLemma('H5015') }],
  ['H2586->H2605', { label: 'chanun_to_chanan', lemma: canonHebLemma('H2605') }],
  ['H4521->H4490', { label: 'menat_to_manah', lemma: canonHebLemma('H4490') }],
  ['H1358->H1373', { label: 'gov_to_gabbai', lemma: canonHebLemma('H1373') }],
  ['H4922->H4919', { label: 'meshullemet_to_meshillemot', lemma: canonHebLemma('H4919') }],
  ['H1137->H1131', { label: 'bani_to_binnui', lemma: canonHebLemma('H1131') }],
  ['H4322->H4320', { label: 'mikayahu_to_mikayah', lemma: canonHebLemma('H4320') }],
  ['H1358->H1354', { label: 'gov_to_gav', lemma: canonHebLemma('H1354') }],
  ['H582->H376',   { label: 'enosh_to_ish', lemma: canonHebLemma('H376') }]
]);

// Slice 3: 11 newly verified Biblical Aramaic 3B & D2 pairs (with DEFERRED_ARA_3B_NOT_UNIQUE_IN_VERSE active)
const VERIFIED_ARA_3B_V143 = new Map([
  ['H5921->H5922', { label: 'heb_al_to_ara_al', lemma: canonHebLemma('H5922') }],
  ['H4481->H4479', { label: 'ara_min_to_man_who', lemma: canonHebLemma('H4479') }],
  ['H2535->H2528', { label: 'heb_chammah_to_ara_chema', lemma: canonHebLemma('H2528') }],
  ['H354->H363',   { label: 'ayyal_to_ara_ilan_tree', lemma: canonHebLemma('H363') }],
  ['H8460->H8479', { label: 'ara_techot_to_tachat', lemma: canonHebLemma('H8479') }],
  ['H4438->H4437', { label: 'heb_malkut_to_ara_malku', lemma: canonHebLemma('H4437') }],
  ['H6042->H6033', { label: 'unni_to_ara_anah_poor', lemma: canonHebLemma('H6033') }],
  ['H5648->H4567', { label: 'ara_avad_to_mavad_works', lemma: canonHebLemma('H4567') }],
  ['H7122->H7123', { label: 'heb_qara_to_ara_qera', lemma: canonHebLemma('H7123') }],
  ['H2270->H2273', { label: 'heb_chaver_to_ara_chavrah', lemma: canonHebLemma('H2273') }]
]);
const VERIFIED_ARA_D2_V143 = new Map([
  ['H7312->H7313', { label: 'ara_rum_n_to_v', lemma: canonHebLemma('H7313') }]
]);

// Slice 4A: 4 verified Hebrew D3 prefix-stripped pairs (orig_morphology IS NULL)
const VERIFIED_D3_HEB_V143 = new Map([
  ['H587->H5168',  { label: 'anachnu_to_nachnu', lemma: canonHebLemma('H5168') }],
  ['H4581->H5797', { label: 'maoz_to_oz', lemma: canonHebLemma('H5797') }],
  ['H136->H113',   { label: 'adonai_to_laadonai', lemma: canonHebLemma('H113') }],
  ['H7081->H7080', { label: 'qesem_to_qasam', lemma: canonHebLemma('H7080') }]
]);

// Slice 4B: 16 newly verified Greek D4 folded-surface pairs (orig_morphology IS NULL)
const VERIFIED_D4_GRK_V143 = new Map([
  ['G1492->G3708', { label: 'eido_to_horao', targetSid: 'G3708', lemma: canonGrkLemma('G3708') }],
  ['G1540->G1542', { label: 'hekaton_to_hekatontaplasion', targetSid: 'G1542', lemma: canonGrkLemma('G1542') }],
  ['G3427->G1473', { label: 'moi_to_ego', targetSid: 'G1473', lemma: canonGrkLemma('G1473') }],
  ['G3666->G3662', { label: 'homoioo_to_homoiazo', targetSid: 'G3662', lemma: canonGrkLemma('G3662') }],
  ['G4412->G4413', { label: 'proton_to_protos', targetSid: 'G4413', lemma: canonGrkLemma('G4413') }],
  ['G199->G197',   { label: 'akribos_to_akribesteron', targetSid: 'G197', lemma: canonGrkLemma('G197') }],
  ['G4113->G4116', { label: 'plateia_to_platys', targetSid: 'G4116', lemma: canonGrkLemma('G4116') }],
  ['G3666->G3664', { label: 'homoioo_to_homoios', targetSid: 'G3664', lemma: canonGrkLemma('G3664') }],
  ['G159->G158',   { label: 'aitios_to_aition', targetSid: 'G158', lemma: canonGrkLemma('G158') }],
  ['G4202->G4203', { label: 'porneia_to_porneuo', targetSid: 'G4203', lemma: canonGrkLemma('G4203') }],
  ['G2425->G2427', { label: 'hikanos_to_hikanoo', targetSid: 'G2427', lemma: canonGrkLemma('G2427') }],
  ['G2746->G2744', { label: 'kauchesis_to_kauchaomai', targetSid: 'G2744', lemma: canonGrkLemma('G2744') }],
  ['G2453->G2454', { label: 'ioudaios_to_ioudaismos', targetSid: 'G2454', lemma: canonGrkLemma('G2454') }],
  ['G2754->G2755', { label: 'kenodoxia_to_kenodoxos', targetSid: 'G2755', lemma: canonGrkLemma('G2755') }],
  ['G5042->G5041', { label: 'teknogonia_to_teknogoneo', targetSid: 'G5041', lemma: canonGrkLemma('G5041') }],
  ['G2788->G2790', { label: 'kithara_to_kitharodos', targetSid: 'G2790', lemma: canonGrkLemma('G2790') }]
]);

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
function extractOshbNumbers(raw) {
  if (!raw) return [];
  const parts = String(raw).split('/').filter(Boolean);
  const out = [];
  for (const p of parts) {
    const m = p.match(/^(\d+)/);
    if (m) out.push('H' + String(parseInt(m[1], 10)));
  }
  return out;
}
function stripMatres(s) { return stripHebrewDiacritics(s || '').replace(/[וי]/g, ''); }
function foldGreekBase(s) {
  return String(s || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^α-ω]/g, '').replace(/ς/g, 'σ');
}
function tokStrongsMatch(tok, sNorm, isGreek) {
  if (isGreek) return greekStrongsMatchesLemma(sNorm, tok.lemma || '');
  return verifyHebrewStrongsAgainstLemma(sNorm, tok.lemma || tok.strongs || '');
}
function hasArabicVavPrefix(arWord) {
  const c = canonArabicWord(arWord);
  return c.startsWith('و') || c.startsWith('ف');
}
function hasHebrewVavMorph(morph) {
  return Boolean(morph && /^[HA]C\//.test(String(morph)));
}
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

function checkV143Guards({ r, tok, lang, witnessIdx, stemIdx, lexIdx, overrideStrongsId }) {
  const isGreek = lang === 'greek';
  const strongsCheck = normStrongs(overrideStrongsId || r.strongsId);
  const effMorph = r.origMorph || (tok && tok.morph) || '';
  const arC = canonArabicWord(r.arWord || '');
  if (!arC) return { ok: false, reason: 'DEFERRED_EMPTY_ARABIC' };
  const isContent = isContentWordMorph(isGreek, effMorph);

  if (!isGreek) {
    if (/^[HA](?:C\/)?R$/.test(effMorph)) {
      const isStandardBarePrep = /^(?:[وف])?(?:الى|الي|على|علي|في|من|عن|مع|عند|نحو|بين|تحت|فوق|امام|قدام|وراء|بعد|قبل|حتى|ل|ب|ك|ضد)$/.test(arC);
      const extra = HEB_BARE_PREP_STRONGS_EXTRA[strongsCheck];
      if (!isStandardBarePrep && !(extra && extra.has(arC))) return { ok: false, reason: 'DEFERRED_HEBREW_BARE_PREP_NON_BARE_PREP_ARABIC' };
    }
    if (/\/Sp\d/.test(effMorph) && /^(?:[وفبكل]|لل)?ال/.test(arC)) return { ok: false, reason: 'DEFERRED_DEFINITE_ARABIC_ON_SUFFIXED_HEBREW_TOKEN' };
    if (/^(?:[وفبل])?كل$/.test(arC) && !/^(?:H3605|H3606|G3956|G1538)$/.test(strongsCheck || '')) return { ok: false, reason: 'DEFERRED_QUANTIFIER_KULL_WRONG_STRONGS' };
    if (/^(?:[وفل])?قد$/.test(arC) && /^[HA](?:C\/)?(?:R\/)?V/.test(effMorph)) return { ok: false, reason: 'DEFERRED_ARABIC_ASPECT_PARTICLE_QAD_ON_VERB' };
    if (/^(?:[وف])?اما$/.test(arC) && /^[HA](?:C\/)?(?:R|P)/.test(effMorph)) return { ok: false, reason: 'DEFERRED_ARABIC_TOPIC_PARTICLE_ON_PREP_OR_PRON' };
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
      if (lexBase) {
        for (const st of stems) if (lexBase.has(st)) return { ok: true, witnessCount: 1, viaStem: `lex:${st}` };
      }
    }
  }
  return { ok: false, reason: g.reason || 'DEFERRED_CONTEXTUAL_GUARD' };
}

function buildDiffRecordV143({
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
  const tokSurf = tok.surfaceClean || tok.surface || tok.text;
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
    engine: 'v1.43', slice, subSlice, verseSetId, verseSetSize,
    id: r.id, vk: r.vk, lang, arPos: r.arPos, arWord: r.arWord,
    wmsPrimaryId: primaryWms.id, wmsPrimaryOldPos: primaryWms.origPos, wmsPrimaryNewPos: targetPos,
    wmsPrimaryNewStrongs: newStrongsId || null,
    wmsPrimaryNewMorph: fillNullMorph ? tok.morph : null,
    wmsPrimaryNewComp: (tokSurf && normNull(tokSurf) !== normNull(primaryWms.origComponent)) ? tokSurf : null,
    witnessCount, viaStem: Boolean(viaStem), locks, before, after
  };
}

// =========================================================================
// SLICE 1: D1 Hebrew Verified Pairs (61 new pairs, orig_morphology IS NULL)
// =========================================================================
function solveVerseSlice1D1HebV143({
  sliceName, book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected,
  witnessIdx, stemIdx, lexIdx, excludeRowIds, reservedTargetPositions
}) {
  if (isProtected || lang !== 'hebrew') return { moves: [], rejected: [] };
  const vk = `${book}:${ch}:${vs}`;
  const tokList = tokens.map((t, i) => ({ ...t, pos: t.pos || (i + 1) }));
  const oshbOsis = OT_BOOK_MAP[book];
  const mkLoc = (p) => `OSHB:B${String(book).padStart(2, '0')}.C${bhsCh}.V${bhsVs}.w${p}`;

  const cleanAnchors = [], claimedCount = new Map();
  for (const r of rows) {
    const posList = getRowClaimedPositions(r);
    for (const p of posList) claimedCount.set(p, (claimedCount.get(p) || 0) + 1);
    if (r.st.overall && posList.length) cleanAnchors.push({ arPos: r.arPos, minPos: Math.min(...posList), maxPos: Math.max(...posList) });
  }

  const moves = [], rejected = [], localTargets = new Set();
  let setIdx = 0;

  for (const r of rows) {
    if (r.st.overall || r.relType === 'ar_syntactic' || !r.strongsId || !r.origSurface) continue;
    if (excludeRowIds && excludeRowIds.has(r.id)) continue;
    if (r.morphSource === 'manual_review' || r.morphSource === 'scrivener_tr' || r.morphSource === 'strongs_lexicon') continue;
    if ((r.wms || []).length !== 1) continue;
    const sNorm = normStrongs(r.strongsId);
    if (tokList.some(t => tokStrongsMatch(t, sNorm, false))) continue;

    const cons = stripHebrewDiacritics(r.origSurface);
    if (!cons) continue;
    const exactHits = tokList.filter(t => stripHebrewDiacritics(t.text || t.surface || '') === cons);
    if (exactHits.length === 0) continue;
    if (exactHits.length > 1) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D1_NOT_UNIQUE_EXACT_SURFACE' }); continue; }

    const t = exactHits[0];
    const nums = extractOshbNumbers(t.lemma || t.strongs);
    if (nums.length !== 1) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D1_MULTI_STRONGS_TOKEN' }); continue; }
    const targetSid = nums[0];
    const pairKey = `${sNorm}->${targetSid}`;
    const vPair = VERIFIED_D1_HEB_V143.get(pairKey);
    if (!vPair || !vPair.lemma) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D1_STRONGS_PAIR_NOT_VERIFIED' }); continue; }
    if (r.origMorph) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D1_NON_NULL_MORPH' }); continue; }

    const isInPlace = t.pos === r.origPos;
    const slotFree = isInPlace ? isInPlaceFreeOfOtherClaims(r, t.pos, rows) : ((claimedCount.get(t.pos) || 0) === 0);
    if (!slotFree || localTargets.has(t.pos) || (reservedTargetPositions && reservedTargetPositions.has(t.pos))) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D1_TARGET_OCCUPIED' }); continue;
    }
    if (crossesAnyAnchor(r.arPos, t.pos, cleanAnchors)) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D1_CROSSES_OR_INVERSION' }); continue; }
    if (hasHebrewVavMorph(t.morph) !== hasArabicVavPrefix(r.arWord)) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D1_VAV_PARITY_MISMATCH' }); continue; }
    if (validateOldLocatorIdentity(r, { book, ch, vs, bhsCh, bhsVs, isGreek: false })) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_OLD_LOCATOR_IDENTITY' }); continue; }

    const targetLocator = mkLoc(t.pos);
    if (!validateCanonicalLocator({ locator: targetLocator, isSyntactic: false, lang, book, ch, vs, oshbOsis, arPos: r.arPos, origPos: t.pos, morphSource: r.morphSource, tokenCount: tokList.length }).ok) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_CANONICAL_LOCATOR' }); continue;
    }
    const g = checkV143Guards({ r, tok: t, lang, witnessIdx, stemIdx, lexIdx, overrideStrongsId: targetSid });
    if (!g.ok) { rejected.push({ arPos: r.arPos, reason: g.reason }); continue; }

    const rec = buildDiffRecordV143({
      slice: sliceName, subSlice: '1A_d1_hebrew_v143_verified_pairs',
      verseSetId: `v143_s1_${vk}_${++setIdx}`, verseSetSize: 1,
      r, tok: t, targetPos: t.pos, targetLocator, lang,
      witnessCount: g.witnessCount, viaStem: g.viaStem,
      fillNullMorph: true, newStrongsId: targetSid, updateOrigWord: vPair.lemma
    });
    if (rec) { moves.push(rec); localTargets.add(t.pos); }
  }
  return { moves, rejected };
}

// =========================================================================
// SLICE 2: D2 Hebrew Matres-Lectionis Verified Pairs (31 new pairs)
// =========================================================================
function solveVerseSlice2D2MatresV143({
  sliceName, book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected,
  witnessIdx, stemIdx, lexIdx, excludeRowIds, reservedTargetPositions
}) {
  if (isProtected || lang !== 'hebrew') return { moves: [], rejected: [] };
  const vk = `${book}:${ch}:${vs}`;
  const tokList = tokens.map((t, i) => ({ ...t, pos: t.pos || (i + 1) }));
  const oshbOsis = OT_BOOK_MAP[book];
  const mkLoc = (p) => `OSHB:B${String(book).padStart(2, '0')}.C${bhsCh}.V${bhsVs}.w${p}`;

  const cleanAnchors = [], claimedCount = new Map();
  for (const r of rows) {
    const posList = getRowClaimedPositions(r);
    for (const p of posList) claimedCount.set(p, (claimedCount.get(p) || 0) + 1);
    if (r.st.overall && posList.length) cleanAnchors.push({ arPos: r.arPos, minPos: Math.min(...posList), maxPos: Math.max(...posList) });
  }

  const moves = [], rejected = [], localTargets = new Set();
  let setIdx = 0;

  for (const r of rows) {
    if (r.st.overall || r.relType === 'ar_syntactic' || !r.strongsId || !r.origSurface) continue;
    if (excludeRowIds && excludeRowIds.has(r.id)) continue;
    if (r.morphSource === 'manual_review' || r.morphSource === 'scrivener_tr' || r.morphSource === 'strongs_lexicon') continue;
    if ((r.wms || []).length !== 1) continue;
    const sNorm = normStrongs(r.strongsId);
    if (tokList.some(t => tokStrongsMatch(t, sNorm, false))) continue;

    const cons = stripHebrewDiacritics(r.origSurface);
    if (cons && tokList.some(t => stripHebrewDiacritics(t.text || t.surface || '') === cons)) continue;
    const matres = stripMatres(r.origSurface);
    if (matres.length < 2) continue;

    const matHits = tokList.filter(t => stripMatres(t.text || t.surface || '') === matres);
    if (matHits.length === 0) continue;
    if (matHits.length > 1) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D2_NOT_UNIQUE_MATRES' }); continue; }

    const t = matHits[0];
    const nums = extractOshbNumbers(t.lemma || t.strongs);
    if (nums.length !== 1) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D2_MULTI_STRONGS_TOKEN' }); continue; }
    const targetSid = nums[0];
    const pairKey = `${sNorm}->${targetSid}`;
    const vPair = VERIFIED_D2_MATRES_V143.get(pairKey);
    if (!vPair || !vPair.lemma) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D2_STRONGS_PAIR_NOT_VERIFIED' }); continue; }
    if (r.origMorph) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D2_NON_NULL_MORPH' }); continue; }

    const isInPlace = t.pos === r.origPos;
    const slotFree = isInPlace ? isInPlaceFreeOfOtherClaims(r, t.pos, rows) : ((claimedCount.get(t.pos) || 0) === 0);
    if (!slotFree || localTargets.has(t.pos) || (reservedTargetPositions && reservedTargetPositions.has(t.pos))) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D2_TARGET_OCCUPIED_OR_COLLISION' }); continue;
    }
    if (crossesAnyAnchor(r.arPos, t.pos, cleanAnchors)) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D2_CROSSES_OR_INVERSION' }); continue; }
    if (hasHebrewVavMorph(t.morph) !== hasArabicVavPrefix(r.arWord)) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D2_VAV_PARITY_MISMATCH' }); continue; }
    if (validateOldLocatorIdentity(r, { book, ch, vs, bhsCh, bhsVs, isGreek: false })) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_OLD_LOCATOR_IDENTITY' }); continue; }

    const targetLocator = mkLoc(t.pos);
    if (!validateCanonicalLocator({ locator: targetLocator, isSyntactic: false, lang, book, ch, vs, oshbOsis, arPos: r.arPos, origPos: t.pos, morphSource: r.morphSource, tokenCount: tokList.length }).ok) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_CANONICAL_LOCATOR' }); continue;
    }
    const g = checkV143Guards({ r, tok: t, lang, witnessIdx, stemIdx, lexIdx, overrideStrongsId: targetSid });
    if (!g.ok) { rejected.push({ arPos: r.arPos, reason: g.reason }); continue; }

    const rec = buildDiffRecordV143({
      slice: sliceName, subSlice: '2A_d2_hebrew_v143_matres_pairs',
      verseSetId: `v143_s2_${vk}_${++setIdx}`, verseSetSize: 1,
      r, tok: t, targetPos: t.pos, targetLocator, lang,
      witnessCount: g.witnessCount, viaStem: g.viaStem,
      fillNullMorph: true, newStrongsId: targetSid, updateOrigWord: vPair.lemma
    });
    if (rec) { moves.push(rec); localTargets.add(t.pos); }
  }
  return { moves, rejected };
}

// =========================================================================
// SLICE 3: Aramaic 3B & D2 (DEFERRED_ARA_3B_NOT_UNIQUE_IN_VERSE strictly enforced)
// =========================================================================
function solveVerseSlice3AramaicV143({
  sliceName, book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected,
  witnessIdx, stemIdx, lexIdx, excludeRowIds, reservedTargetPositions
}) {
  if (isProtected || lang !== 'aramaic') return { moves: [], rejected: [] };
  const vk = `${book}:${ch}:${vs}`;
  const tokList = tokens.map((t, i) => ({ ...t, pos: t.pos || (i + 1) }));
  const oshbOsis = OT_BOOK_MAP[book];
  const mkLoc = (p) => `OSHB:B${String(book).padStart(2, '0')}.C${bhsCh}.V${bhsVs}.w${p}`;

  const cleanAnchors = [], claimedCount = new Map();
  for (const r of rows) {
    const posList = getRowClaimedPositions(r);
    for (const p of posList) claimedCount.set(p, (claimedCount.get(p) || 0) + 1);
    if (r.st.overall && posList.length) cleanAnchors.push({ arPos: r.arPos, minPos: Math.min(...posList), maxPos: Math.max(...posList) });
  }

  const moves = [], rejected = [], localTargets = new Set();
  let setIdx = 0;

  for (const r of rows) {
    if (r.st.overall || r.relType === 'ar_syntactic' || !r.strongsId || !r.origSurface) continue;
    if (excludeRowIds && excludeRowIds.has(r.id)) continue;
    if (r.morphSource === 'manual_review' || r.morphSource === 'scrivener_tr' || r.morphSource === 'strongs_lexicon') continue;
    if ((r.wms || []).length !== 1) continue;
    const sNorm = normStrongs(r.strongsId);
    if (tokList.some(t => tokStrongsMatch(t, sNorm, false))) continue;

    const cons = stripHebrewDiacritics(r.origSurface);
    const exactHits = cons ? tokList.filter(t => stripHebrewDiacritics(t.text || t.surface || '') === cons) : [];
    if (exactHits.length > 1) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_ARA_3B_NOT_UNIQUE_IN_VERSE' }); continue; }
    if (exactHits.length === 1) {
      const t = exactHits[0];
      const nums = extractOshbNumbers(t.lemma || t.strongs);
      if (nums.length !== 1) continue;
      const targetSid = nums[0];
      const vPair = VERIFIED_ARA_3B_V143.get(`${sNorm}->${targetSid}`);
      if (!vPair || !vPair.lemma) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_ARA_3B_STRONGS_PAIR_NOT_VERIFIED' }); continue; }
      if (r.origMorph) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_ARA_3B_NON_NULL_MORPH' }); continue; }

      const isInPlace = t.pos === r.origPos;
      const slotFree = isInPlace ? isInPlaceFreeOfOtherClaims(r, t.pos, rows) : ((claimedCount.get(t.pos) || 0) === 0);
      if (!slotFree || localTargets.has(t.pos) || (reservedTargetPositions && reservedTargetPositions.has(t.pos))) {
        rejected.push({ arPos: r.arPos, reason: 'DEFERRED_ARA_3B_IN_PLACE_COLLISION' }); continue;
      }
      if (crossesAnyAnchor(r.arPos, t.pos, cleanAnchors)) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_ARA_3B_CROSSES_OR_INVERSION' }); continue; }
      if (hasHebrewVavMorph(t.morph) !== hasArabicVavPrefix(r.arWord)) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_ARA_3B_VAV_PARITY_MISMATCH' }); continue; }
      if (validateOldLocatorIdentity(r, { book, ch, vs, bhsCh, bhsVs, isGreek: false })) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_OLD_LOCATOR_IDENTITY' }); continue; }
      const targetLocator = mkLoc(t.pos);
      if (!validateCanonicalLocator({ locator: targetLocator, isSyntactic: false, lang, book, ch, vs, oshbOsis, arPos: r.arPos, origPos: t.pos, morphSource: r.morphSource, tokenCount: tokList.length }).ok) {
        rejected.push({ arPos: r.arPos, reason: 'DEFERRED_CANONICAL_LOCATOR' }); continue;
      }
      const g = checkV143Guards({ r, tok: t, lang, witnessIdx, stemIdx, lexIdx, overrideStrongsId: targetSid });
      if (!g.ok) { rejected.push({ arPos: r.arPos, reason: g.reason }); continue; }

      const rec = buildDiffRecordV143({
        slice: sliceName, subSlice: '3A_aramaic_3b_v143',
        verseSetId: `v143_s3_${vk}_${++setIdx}`, verseSetSize: 1,
        r, tok: t, targetPos: t.pos, targetLocator, lang,
        witnessCount: g.witnessCount, viaStem: g.viaStem,
        fillNullMorph: true, newStrongsId: targetSid, updateOrigWord: vPair.lemma
      });
      if (rec) { moves.push(rec); localTargets.add(t.pos); }
      continue;
    }

    // Aramaic D2 matres
    const matres = stripMatres(r.origSurface);
    if (matres.length >= 2) {
      const matHits = tokList.filter(t => stripMatres(t.text || t.surface || '') === matres);
      if (matHits.length === 1) {
        const t = matHits[0];
        const nums = extractOshbNumbers(t.lemma || t.strongs);
        if (nums.length !== 1) continue;
        const targetSid = nums[0];
        const vPair = VERIFIED_ARA_D2_V143.get(`${sNorm}->${targetSid}`);
        if (!vPair || !vPair.lemma) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_ARA_D2_STRONGS_PAIR_NOT_VERIFIED' }); continue; }
        if (r.origMorph) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_ARA_D2_NON_NULL_MORPH' }); continue; }
        const isInPlace = t.pos === r.origPos;
        const slotFree = isInPlace ? isInPlaceFreeOfOtherClaims(r, t.pos, rows) : ((claimedCount.get(t.pos) || 0) === 0);
        if (!slotFree || localTargets.has(t.pos) || (reservedTargetPositions && reservedTargetPositions.has(t.pos))) {
          rejected.push({ arPos: r.arPos, reason: 'DEFERRED_ARA_D2_TARGET_OCCUPIED' }); continue;
        }
        if (crossesAnyAnchor(r.arPos, t.pos, cleanAnchors)) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_ARA_D2_CROSSES_OR_INVERSION' }); continue; }
        if (hasHebrewVavMorph(t.morph) !== hasArabicVavPrefix(r.arWord)) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_ARA_D2_VAV_PARITY_MISMATCH' }); continue; }
        if (validateOldLocatorIdentity(r, { book, ch, vs, bhsCh, bhsVs, isGreek: false })) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_OLD_LOCATOR_IDENTITY' }); continue; }
        const targetLocator = mkLoc(t.pos);
        if (!validateCanonicalLocator({ locator: targetLocator, isSyntactic: false, lang, book, ch, vs, oshbOsis, arPos: r.arPos, origPos: t.pos, morphSource: r.morphSource, tokenCount: tokList.length }).ok) {
          rejected.push({ arPos: r.arPos, reason: 'DEFERRED_CANONICAL_LOCATOR' }); continue;
        }
        const g = checkV143Guards({ r, tok: t, lang, witnessIdx, stemIdx, lexIdx, overrideStrongsId: targetSid });
        if (!g.ok) { rejected.push({ arPos: r.arPos, reason: g.reason }); continue; }

        const rec = buildDiffRecordV143({
          slice: sliceName, subSlice: '3B_aramaic_d2_v143',
          verseSetId: `v143_s3_${vk}_${++setIdx}`, verseSetSize: 1,
          r, tok: t, targetPos: t.pos, targetLocator, lang,
          witnessCount: g.witnessCount, viaStem: g.viaStem,
          fillNullMorph: true, newStrongsId: targetSid, updateOrigWord: vPair.lemma
        });
        if (rec) { moves.push(rec); localTargets.add(t.pos); }
      }
    }
  }
  return { moves, rejected };
}

// =========================================================================
// SLICE 4: D3 Hebrew Prefix + D4 Greek Folded-Surface + Telemetry Tracking
// =========================================================================
function solveVerseSlice4D3D4V143({
  sliceName, book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected,
  witnessIdx, stemIdx, lexIdx, excludeRowIds, reservedTargetPositions, telemetry
}) {
  if (isProtected) return { moves: [], rejected: [] };
  const isGreek = lang === 'greek';
  const vk = `${book}:${ch}:${vs}`;
  const tokList = tokens.map((t, i) => ({ ...t, pos: t.pos || (i + 1) }));
  const oshbOsis = isGreek ? null : OT_BOOK_MAP[book];
  const mkLoc = (p) => isGreek
    ? `SBLGNT:B${String(book).padStart(2, '0')}.C${ch}.V${vs}.w${p}`
    : `OSHB:B${String(book).padStart(2, '0')}.C${bhsCh}.V${bhsVs}.w${p}`;

  const cleanAnchors = [], claimedCount = new Map();
  for (const r of rows) {
    const posList = getRowClaimedPositions(r);
    for (const p of posList) claimedCount.set(p, (claimedCount.get(p) || 0) + 1);
    if (r.st.overall && posList.length) cleanAnchors.push({ arPos: r.arPos, minPos: Math.min(...posList), maxPos: Math.max(...posList) });
  }

  const moves = [], rejected = [], localTargets = new Set();
  let setIdx = 0;

  for (const r of rows) {
    if (r.st.overall || r.relType === 'ar_syntactic' || !r.strongsId || !r.origSurface) continue;
    if (excludeRowIds && excludeRowIds.has(r.id)) continue;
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
      if (d3Hits.length > 1) {
        if (telemetry) { telemetry.d3TotalRemaining++; telemetry.d3NotUnique++; }
        rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D3_NOT_UNIQUE_PREFIX' }); continue;
      }
      const t = d3Hits[0];
      const nums = extractOshbNumbers(t.lemma || t.strongs);
      const targetSid = nums.length === 1 ? nums[0] : null;
      const vPair = targetSid ? VERIFIED_D3_HEB_V143.get(`${sNorm}->${targetSid}`) : null;
      if (!vPair || !vPair.lemma || r.origMorph) {
        if (telemetry) { telemetry.d3TotalRemaining++; telemetry.d3UnverifiedPair++; }
        rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D3_STRONGS_PAIR_NOT_VERIFIED' }); continue;
      }
      const isInPlace = t.pos === r.origPos;
      const slotFree = isInPlace ? isInPlaceFreeOfOtherClaims(r, t.pos, rows) : ((claimedCount.get(t.pos) || 0) === 0);
      if (!slotFree || localTargets.has(t.pos) || (reservedTargetPositions && reservedTargetPositions.has(t.pos)) || crossesAnyAnchor(r.arPos, t.pos, cleanAnchors)) {
        if (telemetry) { telemetry.d3TotalRemaining++; telemetry.d3UnverifiedPair++; }
        rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D3_OCCUPIED_OR_CROSSING' }); continue;
      }
      if (validateOldLocatorIdentity(r, { book, ch, vs, bhsCh, bhsVs, isGreek: false })) {
        if (telemetry) { telemetry.d3TotalRemaining++; telemetry.d3UnverifiedPair++; }
        rejected.push({ arPos: r.arPos, reason: 'DEFERRED_OLD_LOCATOR_IDENTITY' }); continue;
      }
      const targetLocator = mkLoc(t.pos);
      if (!validateCanonicalLocator({ locator: targetLocator, isSyntactic: false, lang, book, ch, vs, oshbOsis, arPos: r.arPos, origPos: t.pos, morphSource: r.morphSource, tokenCount: tokList.length }).ok) {
        if (telemetry) { telemetry.d3TotalRemaining++; telemetry.d3UnverifiedPair++; }
        rejected.push({ arPos: r.arPos, reason: 'DEFERRED_CANONICAL_LOCATOR' }); continue;
      }
      const g = checkV143Guards({ r, tok: t, lang, witnessIdx, stemIdx, lexIdx, overrideStrongsId: targetSid });
      if (!g.ok) {
        if (telemetry) { telemetry.d3TotalRemaining++; telemetry.d3UnverifiedPair++; }
        rejected.push({ arPos: r.arPos, reason: g.reason }); continue;
      }
      const rec = buildDiffRecordV143({
        slice: sliceName, subSlice: '4A_d3_hebrew_prefix_v143',
        verseSetId: `v143_s4_${vk}_${++setIdx}`, verseSetSize: 1,
        r, tok: t, targetPos: t.pos, targetLocator, lang,
        witnessCount: g.witnessCount, viaStem: g.viaStem,
        fillNullMorph: true, newStrongsId: targetSid, updateOrigWord: vPair.lemma
      });
      if (rec) { moves.push(rec); localTargets.add(t.pos); }
    } else {
      // Greek D4: First check new VERIFIED_D4_GRK_V143 pairs on folded surface
      const gf = foldGreekBase(r.origSurface);
      if (!gf) continue;

      let matchedNew = false;
      if (!r.origMorph && gf.length >= 2) {
        const gHits = tokList.filter(t => {
          const tf = foldGreekBase(t.surfaceClean || t.surface || t.text || '');
          if (!tf) return false;
          return (tf === gf) || (tf + 'σ' === gf) || (gf + 'σ' === tf) || (tf + 'ν' === gf) || (gf + 'ν' === tf);
        });
        if (gHits.length === 1) {
          const t = gHits[0];
          // Check if any VERIFIED_D4_GRK_V143 pair matches (sNorm -> targetSid) AND tok.lemma matches targetSid
          let chosenPair = null;
          for (const [pk, vp] of VERIFIED_D4_GRK_V143.entries()) {
            if (pk.startsWith(`${sNorm}->`) && greekStrongsMatchesLemma(vp.targetSid, t.lemma || '')) {
              chosenPair = vp; break;
            }
          }
          if (chosenPair && chosenPair.lemma) {
            const isInPlace = t.pos === r.origPos;
            const slotFree = isInPlace ? isInPlaceFreeOfOtherClaims(r, t.pos, rows) : ((claimedCount.get(t.pos) || 0) === 0);
            if (slotFree && !localTargets.has(t.pos) && !(reservedTargetPositions && reservedTargetPositions.has(t.pos)) && !crossesAnyAnchor(r.arPos, t.pos, cleanAnchors)) {
              if (!validateOldLocatorIdentity(r, { book, ch, vs, bhsCh: ch, bhsVs: vs, isGreek: true })) {
                const targetLocator = mkLoc(t.pos);
                if (validateCanonicalLocator({ locator: targetLocator, isSyntactic: false, lang, book, ch, vs, oshbOsis: null, arPos: r.arPos, origPos: t.pos, morphSource: r.morphSource, tokenCount: tokList.length }).ok) {
                  const g = checkV143Guards({ r, tok: t, lang, witnessIdx, stemIdx, lexIdx, overrideStrongsId: chosenPair.targetSid });
                  if (g.ok) {
                    const rec = buildDiffRecordV143({
                      slice: sliceName, subSlice: '4B_d4_greek_verified_pairs_v143',
                      verseSetId: `v143_s4_${vk}_${++setIdx}`, verseSetSize: 1,
                      r, tok: t, targetPos: t.pos, targetLocator, lang,
                      witnessCount: g.witnessCount, viaStem: g.viaStem,
                      fillNullMorph: true, newStrongsId: chosenPair.targetSid, updateOrigWord: chosenPair.lemma
                    });
                    if (rec) { moves.push(rec); localTargets.add(t.pos); matchedNew = true; }
                  }
                }
              }
            }
          }
        }
      }
      if (matchedNew) continue;

      // Telemetry for remaining VERIFIED_D4_GRK_V140
      const vGrk = VERIFIED_D4_GRK_V140.get(sNorm);
      if (!vGrk) continue;
      const d4Hits = tokList.filter(t => {
        const tf = foldGreekBase(t.surfaceClean || t.surface || t.text || '');
        if (!tf) return false;
        const surfOk = (tf === gf) || (tf + 'σ' === gf) || (gf + 'σ' === tf) || (tf + 'ν' === gf) || (gf + 'ν' === tf);
        return surfOk && foldGreekBase(t.lemma || '') === vGrk.lemmaBase;
      });
      if (d4Hits.length === 0) continue;
      if (telemetry) telemetry.d4VerifiedStrongsTotalRemaining++;
      if (d4Hits.length > 1) { if (telemetry) telemetry.d4NotUnique++; rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D4_GREEK_NOT_UNIQUE' }); continue; }
      const t = d4Hits[0];
      const isInPlace = t.pos === r.origPos;
      const slotFree = isInPlace ? isInPlaceFreeOfOtherClaims(r, t.pos, rows) : ((claimedCount.get(t.pos) || 0) === 0);
      if (!slotFree) { if (telemetry) telemetry.d4TargetOccupied++; rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D4_GREEK_TARGET_OCCUPIED' }); continue; }
      if (crossesAnyAnchor(r.arPos, t.pos, cleanAnchors)) { if (telemetry) telemetry.d4CrossesOrInversion++; rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D4_GREEK_CROSSES_OR_INVERSION' }); continue; }
      if (telemetry) telemetry.d4OtherGuardDeferred++;
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_D4_GREEK_CONTEXT_OR_MORPH_GUARD' });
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

  if (!fs.existsSync(BASE_V416_DB)) throw new Error(`Missing isolated v416 base DB: ${BASE_V416_DB}`);
  const actualBaseSha = sha256File(BASE_V416_DB);
  if (actualBaseSha !== EXPECTED_V416_SHA) throw new Error(`v416 base DB SHA mismatch: expected ${EXPECTED_V416_SHA}, got ${actualBaseSha}`);

  const protectedSet = loadProtectedAdjudicatedVerses();
  const baseProtectedFp = computeProtectedRegistryFingerprint(BASE_V416_DB, protectedSet, sqlitePath);
  const { oshbByBook, sblByBook } = loadAllSources();

  const statusMap = new Map();
  let totalRows = 0, cleanRows = 0, alertedRows = 0;
  for (const l of fs.readFileSync(BASE_V416_STATUS, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const [id, , , ov, lex, surf, morph, loc] = l.split('\t');
    const st = { overall: ov === '1', lexical: lex === '1', lemmaSurface: surf === '1', morphology: morph === '1', sourceLocator: loc === '1' };
    statusMap.set(id, st);
    totalRows++;
    if (st.overall) cleanRows++; else alertedRows++;
  }

  const witnessIdx = buildOutsideVerseCleanWitnessIndex(BASE_V416_DB, statusMap, sqlitePath, ROOT);
  const tmpSql = path.join(ROOT, 'scratch/_tmp_v143_dump.sql');
  const tmpWm = path.join(ROOT, 'scratch/_tmp_v143_wm.tsv');
  const tmpWms = path.join(ROOT, 'scratch/_tmp_v143_wms.tsv');
  fs.writeFileSync(tmpSql,
    `.mode tabs\n.headers off\n` +
    `.output ${tmpWm.replace(/\\/g, '/')}\n` +
    `SELECT wm.id, vr.book_id, vr.chapter_num, vr.verse_num, wm.ar_word_position, wm.ar_word, COALESCE(wm.orig_word_position,''), COALESCE(wm.strongs_id,''), COALESCE(wm.orig_word,''), COALESCE(wm.orig_surface,''), COALESCE(wm.orig_morphology,''), COALESCE(wm.morph_pos,''), COALESCE(wm.morph_stem,''), COALESCE(wm.morph_tense,''), COALESCE(wm.morph_voice,''), COALESCE(wm.morph_mood,''), COALESCE(wm.morph_person,''), COALESCE(wm.morph_number,''), COALESCE(wm.morph_gender,''), COALESCE(wm.morph_case,''), COALESCE(wm.verified_locator,''), COALESCE(wm.morph_source,''), COALESCE(wm.verified_source,''), COALESCE(wm.relation_type,'') FROM verses vr JOIN word_mappings wm ON wm.verse_id = vr.id ORDER BY vr.book_id, vr.chapter_num, vr.verse_num, wm.ar_word_position;\n` +
    `.output ${tmpWms.replace(/\\/g, '/')}\n` +
    `SELECT rowid, mapping_id, COALESCE(strongs_id,''), COALESCE(orig_word_position,''), COALESCE(link_role,''), COALESCE(link_order,1), COALESCE(orig_component,''), COALESCE(orig_morphology,''), COALESCE(morph_source,'') FROM word_mapping_strongs ORDER BY mapping_id, link_order;\n`,
    'utf8'
  );
  execFileSync(sqlitePath, [BASE_V416_DB], { input: `.read ${tmpSql.replace(/\\/g, '/')}\n`, maxBuffer: 64 * 1024 * 1024 });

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
  const stemIdx = buildContentStemWitnessIndexV129(allRows);
  const lexIdx = buildLexiconArabicStemIndexV131(BASE_V416_DB, sqlitePath);

  const s1 = [], s2 = [], s3 = [], s4 = [];
  const deferredReasons = { slice1: {}, slice2: {}, slice3: {}, slice4: {} };
  const incRej = (bucket, reason) => { bucket[reason] = (bucket[reason] || 0) + 1; };
  const d3AndD4RemainingTelemetry = {
    d3TotalRemaining: 0, d3NotUnique: 0, d3UnverifiedPair: 0,
    d4VerifiedStrongsTotalRemaining: 0, d4NotUnique: 0, d4TargetOccupied: 0,
    d4CrossesOrInversion: 0, d4OtherGuardDeferred: 0
  };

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
    const addMoves = (arr, ms) => { for (const m of ms) { arr.push(m); usedIds.add(m.id); usedTargets.add(m.wmsPrimaryNewPos); } };

    if (lang === 'hebrew') {
      const r1 = solveVerseSlice1D1HebV143({ sliceName: 'slice1_d1_hebrew_v143_verified_pairs', book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexIdx, excludeRowIds: usedIds, reservedTargetPositions: usedTargets });
      addMoves(s1, r1.moves); for (const x of r1.rejected) incRej(deferredReasons.slice1, x.reason);
      const r2 = solveVerseSlice2D2MatresV143({ sliceName: 'slice2_d2_hebrew_v143_matres_pairs', book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexIdx, excludeRowIds: usedIds, reservedTargetPositions: usedTargets });
      addMoves(s2, r2.moves); for (const x of r2.rejected) incRej(deferredReasons.slice2, x.reason);
      const r4 = solveVerseSlice4D3D4V143({ sliceName: 'slice4_d3_heb_and_d4_greek_v143', book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexIdx, excludeRowIds: usedIds, reservedTargetPositions: usedTargets, telemetry: d3AndD4RemainingTelemetry });
      addMoves(s4, r4.moves); for (const x of r4.rejected) incRej(deferredReasons.slice4, x.reason);
    } else if (lang === 'aramaic') {
      const r3 = solveVerseSlice3AramaicV143({ sliceName: 'slice3_aramaic_v143_verified_3b_d2', book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexIdx, excludeRowIds: usedIds, reservedTargetPositions: usedTargets });
      addMoves(s3, r3.moves); for (const x of r3.rejected) incRej(deferredReasons.slice3, x.reason);
    } else {
      const r4 = solveVerseSlice4D3D4V143({ sliceName: 'slice4_d3_heb_and_d4_greek_v143', book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx, lexIdx, excludeRowIds: usedIds, reservedTargetPositions: usedTargets, telemetry: d3AndD4RemainingTelemetry });
      addMoves(s4, r4.moves); for (const x of r4.rejected) incRej(deferredReasons.slice4, x.reason);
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

  const f1 = writeDiff('scripts/engine_v1_43_slice1_d1_heb_diff.jsonl', s1);
  const f2 = writeDiff('scripts/engine_v1_43_slice2_d2_matres_diff.jsonl', s2);
  const f3 = writeDiff('scripts/engine_v1_43_slice3_ara_3b_d2_diff.jsonl', s3);
  const f4 = writeDiff('scripts/engine_v1_43_slice4_d3_d4_diff.jsonl', s4);
  const fU = writeDiff('scripts/engine_v1_43_union_frozen_diff.jsonl', unionDiffs);

  const buildIsoDb = (relOut, arr) => {
    const outPath = path.join(ROOT, relOut);
    fs.copyFileSync(BASE_V416_DB, outPath);
    if (arr.length > 0) applyV137DiffRecordsAtomically(outPath, arr, sqlitePath);
    const afterFp = computeProtectedRegistryFingerprint(outPath, protectedSet, sqlitePath);
    const eq = verifyProtectedFingerprintsEqual(baseProtectedFp, afterFp);
    if (!eq.identical) throw new Error(`Protected fingerprint drifted on ${relOut}: ${JSON.stringify(eq)}`);
    return { path: relOut, isolatedDbSha256: sha256File(outPath), protectedIdentical: eq };
  };

  const d1 = buildIsoDb('scratch/isolated_v1_43_slice1.db', s1);
  const d2 = buildIsoDb('scratch/isolated_v1_43_slice2.db', s2);
  const d3 = buildIsoDb('scratch/isolated_v1_43_slice3.db', s3);
  const d4 = buildIsoDb('scratch/isolated_v1_43_slice4.db', s4);
  const dU = buildIsoDb('scratch/isolated_v1_43_union.db', unionDiffs);

  const sortMapObj = o => Object.fromEntries(Object.entries(o).sort((a, b) => b[1] - a[1]));
  const summary = {
    engine: 'Engine v1.43',
    accreditedV416Commit: '81b498597ebaef016e856488159eefd7f85fee37',
    accreditedV416DbSha256: actualBaseSha,
    baselineV416Stats: { totalRows, cleanRows, alertedRows },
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
      slice1_d1_hebrew_v143_verified_pairs: { ...summarizeSlice(s1), diffPath: f1.path, diffSha256: f1.sha256, isolatedDbSha256: d1.isolatedDbSha256, protectedIdentical: d1.protectedIdentical },
      slice2_d2_hebrew_v143_matres_pairs: { ...summarizeSlice(s2), diffPath: f2.path, diffSha256: f2.sha256, isolatedDbSha256: d2.isolatedDbSha256, protectedIdentical: d2.protectedIdentical },
      slice3_aramaic_v143_verified_3b_d2: { ...summarizeSlice(s3), diffPath: f3.path, diffSha256: f3.sha256, isolatedDbSha256: d3.isolatedDbSha256, protectedIdentical: d3.protectedIdentical },
      slice4_d3_heb_and_d4_greek_v143: { ...summarizeSlice(s4), diffPath: f4.path, diffSha256: f4.sha256, isolatedDbSha256: d4.isolatedDbSha256, protectedIdentical: d4.protectedIdentical },
      union_all_four: { ...summarizeSlice(unionDiffs), diffPath: fU.path, diffSha256: fU.sha256, isolatedDbSha256: dU.isolatedDbSha256, protectedIdentical: dU.protectedIdentical, pairwiseOverlap: overlap }
    }
  };
  fs.writeFileSync(path.join(ROOT, 'scripts/engine_v1_43_inventory_and_summary.json'), JSON.stringify(summary, null, 2), 'utf8');
  console.log('\n=== Engine v1.43 Generation Summary ===');
  console.log('Slice 1 (D1 Heb):       ', s1.length, 'rows /', summary.slices.slice1_d1_hebrew_v143_verified_pairs.verses, 'verses');
  console.log('Slice 2 (D2 Matres):    ', s2.length, 'rows /', summary.slices.slice2_d2_hebrew_v143_matres_pairs.verses, 'verses');
  console.log('Slice 3 (Aramaic 3B/D2):', s3.length, 'rows /', summary.slices.slice3_aramaic_v143_verified_3b_d2.verses, 'verses');
  console.log('Slice 4 (D3 Heb + D4 Gr):', s4.length, 'rows /', summary.slices.slice4_d3_heb_and_d4_greek_v143.verses, 'verses', JSON.stringify(summary.slices.slice4_d3_heb_and_d4_greek_v143.byLang));
  console.log('UNION (v1.43):          ', unionDiffs.length, 'rows /', summary.slices.union_all_four.verses, 'verses, overlap:', overlap);
  console.log('Union Diff SHA-256:     ', fU.sha256);
  console.log('Union DB SHA-256:       ', dU.isolatedDbSha256);
  console.log(`Done in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

if (require.main === module) main();

module.exports = {
  solveVerseSlice1D1HebV143,
  solveVerseSlice2D2MatresV143,
  solveVerseSlice3AramaicV143,
  solveVerseSlice4D3D4V143,
  VERIFIED_D1_HEB_V143,
  VERIFIED_D2_MATRES_V143,
  VERIFIED_ARA_3B_V143,
  VERIFIED_ARA_D2_V143,
  VERIFIED_D3_HEB_V143,
  VERIFIED_D4_GRK_V143
};
