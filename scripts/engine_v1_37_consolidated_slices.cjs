/**
 * scripts/engine_v1_37_consolidated_slices.cjs
 *
 * Engine v1.37 — Structural Pivot to Untouched High-Volume Blocks on Isolated v413 (`af56cae2...`),
 * without modifying `mobile/**`, `.github/**`, or building an APK:
 *
 * 4 Pairwise-Disjoint Slices (0 overlap, 0 clean rows touched, 0 non-NULL orig_morphology overwrites):
 *   - Slice 1 (`slice1_unique_shifted_null_morph_heb_grk`):
 *       `UNIQUE_SHIFTED_NULL_MORPH` — Alerted rows with `orig_morphology IS NULL` matching a unique
 *       OSHB/SBLGNT token by `(strongs + consonantal surface)`, with strict 1-to-1 claimant uniqueness,
 *       clean-anchor-separated duplicate peer guard, outside-verse clean witness, full contextual guards,
 *       and atomic alerted-occupant unblocking (`1A` at-pos/free + `1B` atomic alerted chains).
 *   - Slice 2 (`slice2_repeated_lemma_bipartite_heb_grk`):
 *       `REPEATED_LEMMA_IN_VERSE` — Verse-level anchor-constrained monotonic assignment solver for
 *       repeated-lemma tokens:
 *       `2A`: Repeated-lemma disambiguated by unique `(strongs, surface, morph)` (free or atomic chain);
 *       `2B`: Clean-anchor-bounded exact-count `k-to-k` monotonic bijection (`k >= 2`, same normalized
 *             Arabic word/stem across occurrences, zero anchor inversions);
 *       `2C`: Clean-anchor-bounded unique exact-triple singleton inside `(loSrc, hiSrc)` onto free slot.
 *   - Slice 3 (`slice3_lemma0_taxonomy_and_deterministic_b_heb_grk`):
 *       Quantitative classification of all `LEMMA_0_MATCHES` & `TR-locked` rows into:
 *       (A) Van Dyck supplied/expansions, (B) Deterministic Strong's/normalization mismatch,
 *       (C) Edition divergence (TR vs SBLGNT), (D) Other 0-match unaligned rows;
 *       and deterministic repair ONLY on verified `(B)` (`3A` Greek lemma spelling normalization,
 *       `3B` Hebrew in-place exact-surface Strong's normalization).
 *   - Slice 4 (`slice4_aramaic_structural_v137`):
 *       Dedicated Biblical Aramaic track (`lang === 'aramaic'`) running Slices 1, 2, and 3B exclusively
 *       on Aramaic verses.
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
const { deriveSafeAuditorMorph } = require('./engine_v1_28_consolidated_slices.cjs');
const { buildContentStemWitnessIndexV129 } = require('./engine_v1_29_consolidated_slices.cjs');
const { buildLexiconArabicStemIndexV131, contentMorphStemsV131 } = require('./engine_v1_31_consolidated_slices.cjs');
const { checkDupPeerWithCleanAnchorSeparation } = require('./engine_v1_36_consolidated_slices.cjs');
const { canonArabicWord } = require('./whole_verse_general_repair_engine.cjs');
require('./ensure_scrivener_tr.cjs');

const ROOT = path.resolve(__dirname, '..');
const BASE_DB = path.join(ROOT, 'scratch/v413_isolated_base.db');
const BASE_STATUS = path.join(ROOT, 'scratch/v413_base_status.tsv');
const EXPECTED_V413_SHA = 'af56cae21f18a48fc233680cc224ffb8c763b0b39f331fd5230268540cea9a8a';

const MORPH_COLS = [
  'morph_pos', 'morph_stem', 'morph_tense', 'morph_voice', 'morph_mood',
  'morph_person', 'morph_number', 'morph_gender', 'morph_case'
];
const MORPH_CAMEL = [
  'morphPos', 'morphStem', 'morphTense', 'morphVoice', 'morphMood',
  'morphPerson', 'morphNumber', 'morphGender', 'morphCase'
];

const COPULA_IDS = new Set(['G1510', 'G1096', 'H1961', 'H1934']);
const AR_COPULA_VERB_RE = /^(?:[وفل])?(?:كان|كانت|كانوا|كانا|كانتا|كنت|كنتم|كنا|يكون|تكون|يكونوا|يكونون|اكون|نكون|صار|صارت|صاروا|صرت|يصير|تصير|ليس|ليست|ليسوا|لست|لستم|لسنا)$/;
const HEB_BARE_PREP_ALLOWED_AR = new Set([
  'في','من','الي','على','علي','عن','مع','بين','عند','تحت','فوق','امام','وراء','حول','بعد','قبل','دون','نحو','مثل','ضد','لدي','وسط','داخل','خارج','اثناء','خلال','حسب','بسبب','اجل','لاجل','منذ','نحوه','معه','فيه','منه','عليه','اليه','عنه','ب','ل','ك',
  'وفي','ومن','والي','وعلى','وعلي','وعن','ومع','وبين','وعند','وتحت','وفوق','وامام','ووراء','وحول','وبعد','وقبل','ودون','ونحو','ومثل','وضد','واجل','ولاجل','ومنذ',
  'ففي','فمن','فالي','فعلى','فعلي','فعن','فمع','فبين','فعند','فبعد','فقبل','فمثل'
]);
const HEB_BARE_PREP_STRONGS_EXTRA = {
  'H5704': new Set(['حتي', 'وحتي', 'فحتي']),
  'H4616': new Set(['لكي', 'ولكي', 'فلكي'])
};
const AR_FUNCTION_WORDS = new Set([
  'في','من','الي','علي','على','عن','مع','بين','عند','تحت','فوق','امام','وراء','حول','بعد','قبل','دون','نحو','مثل','ضد','اجل','حتي','لكي',
  'ان','ما','لا','لم','لن','لو','او','ام','بل','ثم','قد','هل','كم','كي','اذ','اذا','كل','بعض','غير','سوي','هذا','هذه','ذلك','تلك','هؤلاء',
  'هو','هي','هم','هن','انت','انتم','انتن','انا','نحن','الذي','التي','الذين','كان','يكون','صار','ليس','فان','وان','ولما','لما','اما','فاما','واما'
]);

// Verified deterministic Hebrew Strong's normalization pairs (same root/lexeme, OSHB canonical number)
const VERIFIED_HEB_STRONGS_NORM_PAIRS = new Map([
  ['H6235->H6240', { label: 'hebrew_teen_ten_canonical', lemma: 'עָשָׂר' }],
  ['H6240->H6235', { label: 'hebrew_ten_teen_canonical', lemma: 'עֶשֶׂר' }],
  ['H3390->H3389', { label: 'jerusalem_aramaic_to_hebrew', lemma: 'יְרוּשָׁלַיִם' }],
  ['H3389->H3390', { label: 'jerusalem_hebrew_to_aramaic', lemma: 'יְרוּשְׁלֵם' }],
  ['H430->H426', { label: 'elohim_hebrew_to_aramaic', lemma: 'אֱלָהּ' }],
  ['H426->H430', { label: 'elah_aramaic_to_hebrew', lemma: 'אֱלֹהִים' }]
]);

// Verified Greek lemma spelling variants (same Strong's, SBLGNT orthography)
const VERIFIED_GREEK_LEMMA_EQUIV = new Map([
  ['G3475', new Set(['μωυσης', 'μωσης'])],
  ['G1138', new Set(['δαυιδ', 'δαβιδ'])],
  ['G2036', new Set(['λεγω', 'ειπον'])],
  ['G2046', new Set(['λεγω', 'ερω'])],
  ['G2424', new Set(['ιησους'])],
  ['G2414', new Set(['ιεροσολυμα', 'ιερουσαλημ'])],
  ['G2419', new Set(['ιερουσαλημ', 'ιεροσολυμα'])],
  ['G3708', new Set(['οραω', 'ειδον'])],
  ['G1492', new Set(['οιδα', 'ειδω', 'οραω'])],
  ['G2064', new Set(['ερχομαι', 'ηλθον'])]
]);

const OSIS_NT_BOOK_ID = {
  Matt:40, Mark:41, Luke:42, John:43, Acts:44, Rom:45, '1Cor':46, '2Cor':47, Gal:48, Eph:49,
  Phil:50, Col:51, '1Thess':52, '2Thess':53, '1Tim':54, '2Tim':55, Titus:56, Phlm:57, Heb:58,
  Jas:59, '1Pet':60, '2Pet':61, '1John':62, '2John':63, '3John':64, Jude:65, Rev:66
};

function sha256File(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}
function normNull(v) {
  return (v === null || v === undefined || v === '') ? null : String(v);
}
function foldGreekBase(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}
function extractOshbStrongsNums(tok) {
  if (!tok) return [];
  if (tok.strongsNums && tok.strongsNums.length) return tok.strongsNums.map(n => `H${n}`);
  const m = String(tok.lemma || '').match(/\d+/g);
  return m ? m.map(n => `H${n}`) : [];
}
function resolveSqliteBin() {
  const localWin = path.join(ROOT, 'sqlite_dist', 'sqlite3.exe');
  if (fs.existsSync(localWin)) return localWin;
  return 'sqlite3';
}
function normStrongs(s) {
  if (!s) return '';
  return String(s).trim().toUpperCase().replace(/^([HG])0+(\d+)/, '$1$2');
}
function sqlVal(v) {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number') return String(v);
  return `'${String(v).replace(/'/g, "''")}'`;
}
function sqlEq(col, v) {
  return (v === null || v === undefined) ? `${col} IS NULL` : `${col}=${sqlVal(v)}`;
}
function stripArStem(w) {
  let s = canonArabicWord(w || '');
  s = s.replace(/^[وفبل]+(?=.{3,})/, '').replace(/^ال(?=.{3,})/, '');
  return s;
}
function isArabicCopulaOrAux(r) {
  if (!r) return false;
  if (COPULA_IDS.has(r.strongsId)) return true;
  const arC = canonArabicWord(r.arWord || '');
  return Boolean(arC && AR_COPULA_VERB_RE.test(arC));
}
function tokenConsEq(r, t, isGreek) {
  const s = isGreek ? (t.surfaceClean || t.surface || t.text) : (t.text || t.surface);
  if (!r.origSurface || !s) return false;
  return isGreek ? normGreekWord(r.origSurface) === normGreekWord(s) : stripHebrewDiacritics(r.origSurface) === stripHebrewDiacritics(s);
}
function tokStrongsMatch(t, strongsNorm, isGreek) {
  if (!strongsNorm) return false;
  if (!isGreek) {
    if (t.strongsNums && t.strongsNums.some(n => `H${n}` === strongsNorm)) return true;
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

function checkV137ContextualGuards({ r, tok, targetPos, lang, isGreek, witnessIdx, stemIdx, lexIdx, rows, cleanAnchors, overrideStrongsId }) {
  const strongsCheck = overrideStrongsId || r.strongsId;
  const effMorph = r.origMorph || (tok && tok.morph) || '';
  const arC = canonArabicWord(r.arWord || '');
  const isContent = isContentWordMorph(isGreek, effMorph);

  // Hebrew/Aramaic bare preposition guard (with حتي H5704 & لكي H4616 allowlist)
  if (!isGreek && /^[HA](?:C\/)?R$/.test(effMorph)) {
    const isStandardBarePrep = /^(?:[وف])?(?:الى|الي|على|علي|في|من|عن|مع|عند|نحو|بين|تحت|فوق|امام|قدام|وراء|بعد|قبل|حتى|ل|ب|ك)$/.test(arC);
    const extra = HEB_BARE_PREP_STRONGS_EXTRA[strongsCheck];
    if (!isStandardBarePrep && !(extra && extra.has(arC))) {
      return { ok: false, reason: 'DEFERRED_HEBREW_BARE_PREP_NON_BARE_PREP_ARABIC' };
    }
  }

  // Arabic definite article on Hebrew/Aramaic suffixed token
  if (!isGreek && /\/Sp\d/.test(effMorph) && /^(?:[وفبكل]|لل)?ال/.test(arC)) {
    return { ok: false, reason: 'DEFERRED_DEFINITE_ARABIC_ON_SUFFIXED_HEBREW_TOKEN' };
  }
  // Quantifier كل wrong Strong's
  if (/^(?:[وفبل])?كل$/.test(arC) && !/^(?:H3605|H3606|G3956|G1538)$/.test(strongsCheck || '')) {
    return { ok: false, reason: 'DEFERRED_QUANTIFIER_KULL_WRONG_STRONGS' };
  }
  // Arabic aspect particle قَدْ on verb / topic particle أَمَّا on prep/pronoun
  if (/^(?:[وفل])?قد$/.test(arC) && (isGreek ? /^V-(?:\s|$)/.test(effMorph) : /^[HA](?:C\/)?(?:R\/)?V/.test(effMorph))) {
    return { ok: false, reason: 'DEFERRED_ARABIC_ASPECT_PARTICLE_QAD_ON_VERB' };
  }
  if (/^(?:[وف])?اما$/.test(arC) && (isGreek ? /^(?:P-|RP|RD|RI)(?:\s|$)/.test(effMorph) : /^[HA](?:C\/)?(?:R|P)/.test(effMorph))) {
    return { ok: false, reason: 'DEFERRED_ARABIC_TOPIC_PARTICLE_ON_PREP_OR_PRON' };
  }

  // Standard v1.20 contextual guards + outside-verse clean witness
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

function buildDiffRecordV137({
  slice, subSlice, verseSetId, verseSetSize,
  r, tok, targetPos, targetLocator, lang, isGreek,
  witnessCount, viaStem, fillNullMorph, newStrongsId, updateOrigWord
}) {
  const primaryWms = (r.wms || []).find(w => w.role === 'primary');
  if (!primaryWms) return null;

  // NEVER overwrite an existing non-NULL orig_morphology!
  if (fillNullMorph && r.origMorph) return null;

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
    engine: 'v1.37',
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
 * Atomic SQLite applier for Engine v1.37 diff records (supports strongs_id + orig_morphology NULL->tok + MORPH_COLS
 * + primary WMS sync inside a single BEGIN IMMEDIATE transaction per verseSetId with CHECK guard).
 */
function applyV137DiffRecordsAtomically(dbPath, diffRecords, sqlitePath) {
  if (!diffRecords || diffRecords.length === 0) return { setsApplied: 0, rowsApplied: 0, sqlStatements: 0 };

  const bySet = new Map();
  for (const r of diffRecords) {
    if (!r.id || !r.verseSetId || !r.verseSetSize || !r.locks || !r.before || !r.after || !r.wmsPrimaryId) {
      throw new Error(`INVALID_V137_DIFF_RECORD: ${JSON.stringify(r)}`);
    }
    if (!bySet.has(r.verseSetId)) bySet.set(r.verseSetId, []);
    bySet.get(r.verseSetId).push(r);
  }
  for (const [setId, recs] of bySet.entries()) {
    if (recs.length !== recs[0].verseSetSize) {
      throw new Error(`INCOMPLETE_V137_SET(${setId}): expected ${recs[0].verseSetSize}, got ${recs.length}`);
    }
  }

  const WM_UPDATABLE = [
    'strongs_id', 'orig_word_position', 'verified_locator', 'orig_surface', 'orig_word', 'orig_morphology',
    ...MORPH_COLS
  ];

  const stmts = [
    '.bail on',
    'CREATE TEMP TABLE IF NOT EXISTS _v137_tx_guard (ok INTEGER CHECK (ok = 1));'
  ];
  let sqlStatements = 0;

  for (const [, recs] of bySet.entries()) {
    stmts.push('BEGIN IMMEDIATE;');
    for (const m of recs) {
      const wmSets = [];
      const wmWhere = [
        `id=${sqlVal(m.id)}`,
        sqlEq('strongs_id', m.locks.strongs_id),
        `orig_word_position=${m.locks.orig_word_position}`,
        sqlEq('verified_locator', m.locks.verified_locator),
        sqlEq('orig_surface', m.locks.orig_surface),
        sqlEq('orig_morphology', m.locks.orig_morphology),
        sqlEq('orig_word', m.locks.orig_word)
      ];
      for (const col of WM_UPDATABLE) {
        if (Object.prototype.hasOwnProperty.call(m.after, col)) {
          wmSets.push(`${col}=${sqlVal(m.after[col])}`);
        }
      }
      if (wmSets.length === 0) throw new Error(`EMPTY_WM_UPDATE: ${m.id}`);
      stmts.push(`UPDATE word_mappings SET ${wmSets.join(', ')} WHERE ${wmWhere.join(' AND ')};`);
      stmts.push(`INSERT INTO _v137_tx_guard SELECT CASE WHEN changes() = 1 THEN 1 ELSE 0 END;`);
      sqlStatements += 2;

      const wmsSets = [];
      if (m.wmsPrimaryNewPos !== undefined && m.wmsPrimaryNewPos !== m.wmsPrimaryOldPos) {
        wmsSets.push(`orig_word_position=${m.wmsPrimaryNewPos}`);
      }
      if (m.wmsPrimaryNewStrongs) {
        wmsSets.push(`strongs_id=${sqlVal(m.wmsPrimaryNewStrongs)}`);
      }
      if (m.wmsPrimaryNewMorph) {
        wmsSets.push(`orig_morphology=${sqlVal(m.wmsPrimaryNewMorph)}`);
      }
      if (m.wmsPrimaryNewComp) {
        wmsSets.push(`orig_component=${sqlVal(m.wmsPrimaryNewComp)}`);
      }
      if (wmsSets.length > 0) {
        const wmsWhere = [
          `rowid=${m.wmsPrimaryId}`,
          `mapping_id=${sqlVal(m.id)}`,
          `link_role='primary'`
        ];
        stmts.push(`UPDATE word_mapping_strongs SET ${wmsSets.join(', ')} WHERE ${wmsWhere.join(' AND ')};`);
        stmts.push(`INSERT INTO _v137_tx_guard SELECT CASE WHEN changes() = 1 THEN 1 ELSE 0 END;`);
        sqlStatements += 2;
      }
    }
    stmts.push('COMMIT;');
  }

  const tmpSql = path.join(ROOT, `scratch/_tmp_apply_v137_${process.pid}_${Date.now()}.sql`);
  fs.writeFileSync(tmpSql, stmts.join('\n') + '\n', 'utf8');
  try {
    execFileSync(sqlitePath || resolveSqliteBin(), [dbPath], {
      input: `.read ${tmpSql.replace(/\\/g, '/')}\n`,
      maxBuffer: 128 * 1024 * 1024,
      stdio: ['pipe', 'pipe', 'pipe']
    });
  } finally {
    if (fs.existsSync(tmpSql)) fs.unlinkSync(tmpSql);
  }
  return { setsApplied: bySet.size, rowsApplied: diffRecords.length, sqlStatements };
}

/**
 * SLICE 1: UNIQUE_SHIFTED_NULL_MORPH (orig_morphology IS NULL, unique strongs+consonant token)
 * Supports 1A (at-pos or free) and 1B (atomic alerted-occupant unblock chains, 0 clean touched).
 */
function solveVerseSlice1NullMorphV137({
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

  // Build candidate map (both NULL-morph unique cons matches AND exact-triple alerted peers for 1B unblocking)
  const candMap = new Map();
  const targetClaimants = new Map();
  const rejected = [];

  for (const r of rows) {
    if (r.st.overall) continue;
    if (excludeRowIds && excludeRowIds.has(r.id)) continue;
    if (!r.strongsId || !r.origSurface) continue;
    if (r.relType === 'ar_syntactic') continue;
    if (r.morphSource === 'manual_review' || r.morphSource === 'scrivener_tr' || r.morphSource === 'strongs_lexicon') continue;
    if ((r.wms || []).length !== 1) continue;

    const sNorm = normStrongs(r.strongsId);
    const isNullMorph = !r.origMorph;

    // Check matching tokens
    const matches = [];
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      const pos = i + 1;
      if (!tokStrongsMatch(t, sNorm, isGreek)) continue;
      if (!tokenConsEq(r, t, isGreek)) continue;
      if (!isNullMorph && r.origMorph !== t.morph) continue;
      matches.push({ pos, tok: t });
    }
    if (matches.length !== 1) continue;

    const { pos: targetPos, tok } = matches[0];
    if (reservedTargetPositions && reservedTargetPositions.has(targetPos)) {
      if (isNullMorph) rejected.push({ arPos: r.arPos, reason: 'DEFERRED_TARGET_RESERVED_BY_PRIOR_SLICE' });
      continue;
    }
    if (cleanOccupied.has(targetPos)) {
      if (isNullMorph) rejected.push({ arPos: r.arPos, reason: 'DEFERRED_TARGET_OCCUPIED_BY_CLEAN' });
      continue;
    }
    if (secondaryOccupied.has(targetPos) && targetPos !== r.origPos) {
      if (isNullMorph) rejected.push({ arPos: r.arPos, reason: 'DEFERRED_TARGET_OCCUPIED_BY_SECONDARY' });
      continue;
    }
    if (crossesAnyAnchor(r.arPos, targetPos, cleanAnchors)) {
      if (isNullMorph) rejected.push({ arPos: r.arPos, reason: 'DEFERRED_CROSSES_CLEAN_ANCHOR' });
      continue;
    }
    if (inAnyInvSpan(r.arPos, targetPos, invSpans)) {
      if (isNullMorph) rejected.push({ arPos: r.arPos, reason: 'DEFERRED_IN_CLEAN_INVERSION_SPAN' });
      continue;
    }
    // Check old locator identity if moving
    if (targetPos !== r.origPos && r.locator) {
      const oldErr = validateOldLocatorIdentity(r, { book: r.book, ch: r.ch, vs: r.vs, bhsCh, bhsVs, isGreek });
      if (oldErr) {
        if (isNullMorph) rejected.push({ arPos: r.arPos, reason: `DEFERRED_OLD_LOCATOR_INVALID:${oldErr}` });
        continue;
      }
    }
    // Check duplicate Arabic peer separation
    const dupChk = checkDupPeerWithCleanAnchorSeparation(r, rows, cleanAnchors);
    if (!dupChk.ok) {
      if (isNullMorph) rejected.push({ arPos: r.arPos, reason: dupChk.reason });
      continue;
    }
    // Contextual guards + witness
    const cg = checkV137ContextualGuards({ r, tok, targetPos, lang, isGreek, witnessIdx, stemIdx, lexIdx, rows, cleanAnchors });
    if (!cg.ok) {
      if (isNullMorph) rejected.push({ arPos: r.arPos, reason: cg.reason });
      continue;
    }
    // Verify safe morph derivation upfront for NULL-morph rows
    if (isNullMorph) {
      const derived = deriveSafeAuditorMorph(lang, tok.morph, r);
      if (!derived) {
        rejected.push({ arPos: r.arPos, reason: 'DEFERRED_NULL_MORPH_UNSAFE_DERIVATION' });
        continue;
      }
    }

    candMap.set(r.id, { r, tok, targetPos, isNullMorph, witnessCount: cg.witnessCount, viaStem: cg.viaStem });
    if (!targetClaimants.has(targetPos)) targetClaimants.set(targetPos, []);
    targetClaimants.get(targetPos).push(r.id);
  }

  // Enforce strict 1-to-1 claimant uniqueness (blocks Gen 4:2 multi-claimant!)
  for (const [tp, ids] of targetClaimants.entries()) {
    if (ids.length > 1) {
      for (const id of ids) {
        const c = candMap.get(id);
        if (c && c.isNullMorph) rejected.push({ arPos: c.r.arPos, reason: 'DEFERRED_NULL_MORPH_MULTI_CLAIMANT' });
        candMap.delete(id);
      }
    }
  }

  // Iteratively prune candidates whose targetPos is occupied by an alerted row NOT in candMap, or which cross another candidate
  let changed = true;
  while (changed) {
    changed = false;
    const toDrop = [];
    const list = [...candMap.values()].sort((a, b) => a.r.arPos - b.r.arPos);
    for (const c of list) {
      const occs = alertedByPos.get(c.targetPos) || [];
      const blocking = occs.filter(o => o.id !== c.r.id && !candMap.has(o.id));
      if (blocking.length > 0) {
        toDrop.push([c.r.id, 'DEFERRED_NULL_MORPH_OCCUPIED_OUTSIDE']);
      }
    }
    // Monotonicity between candidates
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        if (list[i].targetPos >= list[j].targetPos) {
          toDrop.push([list[i].r.id, 'DEFERRED_NULL_MORPH_CAND_CROSSING']);
          toDrop.push([list[j].r.id, 'DEFERRED_NULL_MORPH_CAND_CROSSING']);
        }
      }
    }
    if (toDrop.length > 0) {
      for (const [id, reason] of toDrop) {
        const c = candMap.get(id);
        if (c) {
          if (c.isNullMorph) rejected.push({ arPos: c.r.arPos, reason });
          candMap.delete(id);
        }
      }
      changed = true;
    }
  }

  // Build connected components via alerted-occupant dependency; emit ONLY components containing >= 1 NULL-morph row!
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
    // Must contain at least one NULL-morph row (Slice 1 purpose!)
    if (!comp.some(x => x.isNullMorph)) continue;
    comp.sort((a, b) => a.r.arPos - b.r.arPos);
    setIdx++;
    const subSlice = comp.length === 1
      ? (comp[0].targetPos === comp[0].r.origPos ? '1A_null_morph_in_place' : '1A_null_morph_free_shift')
      : '1B_null_morph_atomic_alerted_unblock';

    const built = [];
    let allOk = true;
    for (const m of comp) {
      const targetLoc = mkLoc(m.targetPos);
      const lr = validateCanonicalLocator({
        locator: targetLoc, isSyntactic: false, lang, book: m.r.book, ch: m.r.ch, vs: m.r.vs,
        oshbOsis, arPos: m.r.arPos, origPos: m.targetPos, morphSource: m.r.morphSource, tokenCount: tokens.length
      });
      if (!lr.ok) { allOk = false; break; }
      const rec = buildDiffRecordV137({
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
 * SLICE 2: REPEATED_LEMMA_IN_VERSE (Bipartite / Monotonic Anchor-Constrained Assignment)
 *   - 2A: Repeated lemma disambiguated by unique `(strongs, surface, morph)` (free or atomic alerted chain)
 *   - 2B: Clean-anchor-bounded exact-count `k-to-k` monotonic bijection (`k >= 2`, same Arabic stem, 0 inversions)
 *   - 2C: Clean-anchor-bounded unique exact-triple singleton inside `(loSrc, hiSrc)` onto free slot
 */
function solveVerseSlice2RepeatedLemmaV137({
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

  const localUsedIds = new Set(excludeRowIds ? [...excludeRowIds] : []);
  const localUsedTargets = new Set(reservedTargetPositions ? [...reservedTargetPositions] : []);
  const moves = [];
  const rejected = [];
  let setIdx = 0;

  // --- 2A: Repeated-lemma rows disambiguated by unique (strongs, surface, morph) + exact-triple alerted co-movers ---
  const cand2A = new Map();
  const claim2A = new Map();
  for (const r of rows) {
    if (r.st.overall || localUsedIds.has(r.id)) continue;
    if (!r.strongsId || !r.origSurface || !r.origMorph) continue;
    if (r.relType === 'ar_syntactic') continue;
    if (r.morphSource === 'manual_review' || r.morphSource === 'scrivener_tr' || r.morphSource === 'strongs_lexicon') continue;

    const sNorm = normStrongs(r.strongsId);
    const lemmaToks = [];
    const exactToks = [];
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      const pos = i + 1;
      if (!tokStrongsMatch(t, sNorm, isGreek)) continue;
      lemmaToks.push({ pos, tok: t });
      if (tokenConsEq(r, t, isGreek) && r.origMorph === t.morph) exactToks.push({ pos, tok: t });
    }
    if (exactToks.length !== 1) continue;
    const isRepLemma = lemmaToks.length >= 2;

    const { pos: targetPos, tok } = exactToks[0];
    if (targetPos === r.origPos) continue;
    if (localUsedTargets.has(targetPos) || cleanOccupied.has(targetPos) || secondaryOccupied.has(targetPos)) {
      if (isRepLemma) rejected.push({ arPos: r.arPos, reason: 'DEFERRED_2A_TARGET_OCCUPIED' });
      continue;
    }
    if (crossesAnyAnchor(r.arPos, targetPos, cleanAnchors)) {
      if (isRepLemma) rejected.push({ arPos: r.arPos, reason: 'DEFERRED_2A_CROSSES_CLEAN_ANCHOR' });
      continue;
    }
    if (inAnyInvSpan(r.arPos, targetPos, invSpans)) {
      if (isRepLemma) rejected.push({ arPos: r.arPos, reason: 'DEFERRED_2A_IN_INVERSION_SPAN' });
      continue;
    }
    if (r.locator) {
      const oldErr = validateOldLocatorIdentity(r, { book: r.book, ch: r.ch, vs: r.vs, bhsCh, bhsVs, isGreek });
      if (oldErr) { if (isRepLemma) rejected.push({ arPos: r.arPos, reason: 'DEFERRED_2A_OLD_LOCATOR_INVALID' }); continue; }
    }
    const dupChk = checkDupPeerWithCleanAnchorSeparation(r, rows, cleanAnchors);
    if (!dupChk.ok) { if (isRepLemma) rejected.push({ arPos: r.arPos, reason: dupChk.reason }); continue; }

    const cg = checkV137ContextualGuards({ r, tok, targetPos, lang, isGreek, witnessIdx, stemIdx, lexIdx, rows, cleanAnchors });
    if (!cg.ok) { if (isRepLemma) rejected.push({ arPos: r.arPos, reason: cg.reason }); continue; }

    cand2A.set(r.id, { r, tok, targetPos, isRepLemma, witnessCount: cg.witnessCount, viaStem: cg.viaStem });
    if (!claim2A.has(targetPos)) claim2A.set(targetPos, []);
    claim2A.get(targetPos).push(r.id);
  }

  for (const [, ids] of claim2A.entries()) {
    if (ids.length > 1) {
      for (const id of ids) {
        const c = cand2A.get(id);
        if (c) rejected.push({ arPos: c.r.arPos, reason: 'DEFERRED_2A_MULTI_CLAIMANT' });
        cand2A.delete(id);
      }
    }
  }

  let chg = true;
  while (chg) {
    chg = false;
    const drop = [];
    const list = [...cand2A.values()].sort((a, b) => a.r.arPos - b.r.arPos);
    for (const c of list) {
      const occs = alertedByPos.get(c.targetPos) || [];
      if (occs.some(o => o.id !== c.r.id && !cand2A.has(o.id))) drop.push([c.r.id, 'DEFERRED_2A_OCCUPIED_OUTSIDE']);
    }
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        if (list[i].targetPos >= list[j].targetPos) {
          drop.push([list[i].r.id, 'DEFERRED_2A_CROSSING']);
          drop.push([list[j].r.id, 'DEFERRED_2A_CROSSING']);
        }
      }
    }
    if (drop.length) {
      for (const [id, reason] of drop) {
        const c = cand2A.get(id);
        if (c) { rejected.push({ arPos: c.r.arPos, reason }); cand2A.delete(id); }
      }
      chg = true;
    }
  }

  // Emit 2A connected components
  const list2A = [...cand2A.values()].sort((a, b) => a.r.arPos - b.r.arPos);
  const posTo2A = new Map();
  for (const c of list2A) if (c.r.origPos > 0) posTo2A.set(c.r.origPos, c.r.id);
  const adj2A = new Map();
  for (const c of list2A) adj2A.set(c.r.id, new Set());
  for (const c of list2A) {
    const owner = posTo2A.get(c.targetPos);
    if (owner && owner !== c.r.id) { adj2A.get(c.r.id).add(owner); adj2A.get(owner).add(c.r.id); }
  }
  const vis2A = new Set();
  for (const c of list2A) {
    if (vis2A.has(c.r.id)) continue;
    const comp = [], st = [c.r.id];
    vis2A.add(c.r.id);
    while (st.length) {
      const cur = st.pop();
      comp.push(cand2A.get(cur));
      for (const nb of adj2A.get(cur)) if (!vis2A.has(nb)) { vis2A.add(nb); st.push(nb); }
    }
    // Emit ONLY components containing at least one repeated-lemma (2A) member!
    if (!comp.some(x => x.isRepLemma)) continue;
    comp.sort((a, b) => a.r.arPos - b.r.arPos);
    setIdx++;
    const subSlice = comp.length === 1 ? '2A_rep_lemma_disambig_free' : '2A_rep_lemma_disambig_chain';
    const built = [];
    let allOk = true;
    for (const m of comp) {
      const targetLoc = mkLoc(m.targetPos);
      const lr = validateCanonicalLocator({
        locator: targetLoc, isSyntactic: false, lang, book: m.r.book, ch: m.r.ch, vs: m.r.vs,
        oshbOsis, arPos: m.r.arPos, origPos: m.targetPos, morphSource: m.r.morphSource, tokenCount: tokens.length
      });
      if (!lr.ok) { allOk = false; break; }
      const rec = buildDiffRecordV137({
        slice: sliceName, subSlice, verseSetId: `${vk}#${sliceName}#S${setIdx}`, verseSetSize: comp.length,
        r: m.r, tok: m.tok, targetPos: m.targetPos, targetLocator: targetLoc,
        lang, isGreek, witnessCount: m.witnessCount, viaStem: m.viaStem, fillNullMorph: false
      });
      if (!rec) { allOk = false; break; }
      built.push(rec);
    }
    if (allOk && built.length === comp.length) {
      for (const rec of built) {
        moves.push(rec);
        localUsedIds.add(rec.id);
        localUsedTargets.add(rec.wmsPrimaryNewPos);
      }
    }
  }

  // --- 2B & 2C: Clean-anchor-bounded repeated exact-triple k-to-k monotonic bijection & unique-in-bracket ---
  // Group alerted rows with >= 2 exact-triple tokens in verse by (strongsNorm, bracket loSrc:hiSrc)
  const brkGroups = new Map();
  for (const r of rows) {
    if (r.st.overall || localUsedIds.has(r.id)) continue;
    if (!r.strongsId || !r.origSurface || !r.origMorph) continue;
    if (r.relType === 'ar_syntactic') continue;
    if (r.morphSource === 'manual_review' || r.morphSource === 'scrivener_tr' || r.morphSource === 'strongs_lexicon') continue;

    const sNorm = normStrongs(r.strongsId);
    const exactToks = [];
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      const pos = i + 1;
      if (tokStrongsMatch(t, sNorm, isGreek) && tokenConsEq(r, t, isGreek) && r.origMorph === t.morph) {
        exactToks.push({ pos, tok: t });
      }
    }
    if (exactToks.length < 2) continue;

    let loSrc = 0, hiSrc = tokens.length + 1;
    let loAr = 0, hiAr = 100000;
    for (const a of cleanAnchors) {
      if (a.arPos < r.arPos && a.maxPos > loSrc) { loSrc = a.maxPos; loAr = a.arPos; }
      if (a.arPos > r.arPos && a.minPos < hiSrc) { hiSrc = a.minPos; hiAr = a.arPos; }
    }
    if (loSrc >= hiSrc) continue;
    const key = `${sNorm}|${r.origMorph}|${loSrc}:${hiSrc}|${loAr}:${hiAr}`;
    if (!brkGroups.has(key)) brkGroups.set(key, { sNorm, loSrc, hiSrc, loAr, hiAr, items: [], exactToks });
    brkGroups.get(key).items.push({ r, exactToks });
  }

  for (const [, grp] of brkGroups.entries()) {
    const { sNorm, loSrc, hiSrc, loAr, hiAr, items } = grp;
    items.sort((a, b) => a.r.arPos - b.r.arPos);

    // Ensure NO other alerted row in this Arabic bracket shares the same Strong's (prevents partial count mismatch)
    const otherSameStrongsInBrk = rows.some(x =>
      !x.st.overall && x.arPos > loAr && x.arPos < hiAr &&
      normStrongs(x.strongsId) === sNorm && !items.some(it => it.r.id === x.id)
    );
    if (otherSameStrongsInBrk) {
      for (const it of items) rejected.push({ arPos: it.r.arPos, reason: 'DEFERRED_2B_OTHER_SAME_STRONGS_IN_BRACKET' });
      continue;
    }

    // Available unclaimed tokens in (loSrc, hiSrc) matching the first item's exact triple
    const availToks = items[0].exactToks.filter(x =>
      x.pos > loSrc && x.pos < hiSrc &&
      !cleanOccupied.has(x.pos) && !localUsedTargets.has(x.pos) && !secondaryOccupied.has(x.pos)
    );
    if (availToks.length !== items.length) {
      for (const it of items) rejected.push({ arPos: it.r.arPos, reason: 'DEFERRED_2B_BRACKET_COUNT_MISMATCH' });
      continue;
    }

    // For k >= 2, require identical Arabic stem across all k items (immune to TR/SBLGNT clause-order swap!)
    if (items.length >= 2) {
      const stem0 = stripArStem(items[0].r.arWord);
      if (!stem0 || !items.every(it => stripArStem(it.r.arWord) === stem0)) {
        for (const it of items) rejected.push({ arPos: it.r.arPos, reason: 'DEFERRED_2B_K2K_DIFFERENT_ARABIC_STEMS' });
        continue;
      }
      // Require no clean anchor inversion in span
      if (items.some((it, idx) => inAnyInvSpan(it.r.arPos, availToks[idx].pos, invSpans))) {
        for (const it of items) rejected.push({ arPos: it.r.arPos, reason: 'DEFERRED_2B_IN_INVERSION_SPAN' });
        continue;
      }
    } else {
      // k === 1 (2C): must pass duplicate-Arabic peer separation + no inversion
      const it0 = items[0];
      if (inAnyInvSpan(it0.r.arPos, availToks[0].pos, invSpans)) {
        rejected.push({ arPos: it0.r.arPos, reason: 'DEFERRED_2C_IN_INVERSION_SPAN' });
        continue;
      }
      const dupChk = checkDupPeerWithCleanAnchorSeparation(it0.r, rows, cleanAnchors);
      if (!dupChk.ok) { rejected.push({ arPos: it0.r.arPos, reason: dupChk.reason }); continue; }
    }

    // Verify all k targets are free (or occupied ONLY by members of this exact k-group!) and pass guards
    const groupIds = new Set(items.map(it => it.r.id));
    let groupOk = true;
    const built = [];
    setIdx++;
    const subSlice = items.length >= 2 ? '2B_rep_exact_triple_bracket_k2k_monotonic' : '2C_rep_exact_triple_bracket_unique_free';
    for (let idx = 0; idx < items.length; idx++) {
      const r = items[idx].r;
      const { pos: targetPos, tok } = availToks[idx];
      if (!tokenConsEq(r, tok, isGreek) || r.origMorph !== tok.morph) { groupOk = false; break; }
      if (crossesAnyAnchor(r.arPos, targetPos, cleanAnchors)) { groupOk = false; break; }
      const occs = alertedByPos.get(targetPos) || [];
      if (occs.some(o => !groupIds.has(o.id))) { groupOk = false; break; }
      if (r.locator) {
        const oldErr = validateOldLocatorIdentity(r, { book: r.book, ch: r.ch, vs: r.vs, bhsCh, bhsVs, isGreek });
        if (oldErr) { groupOk = false; break; }
      }
      const cg = checkV137ContextualGuards({ r, tok, targetPos, lang, isGreek, witnessIdx, stemIdx, lexIdx, rows, cleanAnchors });
      if (!cg.ok) { rejected.push({ arPos: r.arPos, reason: cg.reason }); groupOk = false; break; }

      const targetLoc = mkLoc(targetPos);
      const lr = validateCanonicalLocator({
        locator: targetLoc, isSyntactic: false, lang, book: r.book, ch: r.ch, vs: r.vs,
        oshbOsis, arPos: r.arPos, origPos: targetPos, morphSource: r.morphSource, tokenCount: tokens.length
      });
      if (!lr.ok) { groupOk = false; break; }
      const rec = buildDiffRecordV137({
        slice: sliceName, subSlice, verseSetId: `${vk}#${sliceName}#S${setIdx}`, verseSetSize: items.length,
        r, tok, targetPos, targetLocator: targetLoc,
        lang, isGreek, witnessCount: cg.witnessCount, viaStem: cg.viaStem, fillNullMorph: false
      });
      if (!rec) { groupOk = false; break; }
      built.push(rec);
    }

    if (groupOk && built.length === items.length) {
      for (const rec of built) {
        moves.push(rec);
        localUsedIds.add(rec.id);
        localUsedTargets.add(rec.wmsPrimaryNewPos);
      }
    }
  }

  return { moves, rejected };
}

/**
 * SLICE 3: LEMMA_0_MATCHES & TR-locked Classification + Deterministic (B) Repair ONLY
 */
function solveVerseSlice3Lemma0V137({
  sliceName, book, ch, vs, bhsCh, bhsVs, lang, tokens, trToks, rows, isProtected,
  witnessIdx, stemIdx, lexIdx, excludeRowIds, reservedTargetPositions, taxonomy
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
    if (isGreek && r.morphSource === 'scrivener_tr') taxonomy.trLockedMorphSourceCount++;

    const sNorm = normStrongs(r.strongsId);
    const hasAnyLemmaMatch = tokens.some(t => tokStrongsMatch(t, sNorm, isGreek));
    if (hasAnyLemmaMatch) continue;

    taxonomy.totalZeroLemmaMatches++;
    taxonomy.byLang[lang]++;

    const curTok = (r.origPos >= 1 && r.origPos <= tokens.length) ? tokens[r.origPos - 1] : null;
    const curSurfMatch = curTok && tokenConsEq(r, curTok, isGreek);

    // Check TR presence for Greek
    let inTr = false;
    if (isGreek && Array.isArray(trToks) && trToks.length) {
      const rCons = normGreekWord(r.origSurface || '');
      const rLem = normGreekWord(r.origWord || '');
      inTr = trToks.some(tt => {
        const tg = normGreekWord(tt.greek || tt.surface || tt.word || '');
        const ts = normStrongs(tt.strongs || tt.strongs_id || '');
        return (sNorm && ts && sNorm === ts) || (rCons && tg && rCons === tg) || (rLem && tg && rLem === tg);
      });
    }

    const arC = canonArabicWord(r.arWord || '');
    if (r.relType === 'ar_syntactic' || !sNorm) {
      taxonomy.A_vanDyckSuppliedOrExpansion.A1_arSyntacticOrNoStrongs++;
      continue;
    }

    // Check B1 (at curPos exact surface match) or B2 (unique shifted surface+morph)
    const surfMorphMatches = [];
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      if (tokenConsEq(r, t, isGreek) && (!r.origMorph || r.origMorph === t.morph)) {
        surfMorphMatches.push({ pos: i + 1, tok: t });
      }
    }

    if (curSurfMatch) {
      taxonomy.B_deterministicStrongsOrNormMismatch.B1_atCurPosExactSurface++;
    } else if (surfMorphMatches.length === 1 && !cleanOccupied.has(surfMorphMatches[0].pos) && !alertedOccupied.has(surfMorphMatches[0].pos)) {
      taxonomy.B_deterministicStrongsOrNormMismatch.B2_shiftedFreeExactSurfaceMorph++;
    } else if (isGreek && inTr) {
      taxonomy.C_editionDivergenceTrVsSblgnt.greekPresentInTrAbsentInSblgnt++;
      continue;
    } else if (AR_FUNCTION_WORDS.has(arC) || isArabicCopulaOrAux(r)) {
      taxonomy.A_vanDyckSuppliedOrExpansion.A2_suppliedFunctionOrCopulaNoSourceToken++;
      continue;
    } else {
      taxonomy.D_otherZeroMatchUnaligned++;
      continue;
    }

    // --- Attempt deterministic (B) repair ONLY if not already used by Slices 1/2 ---
    if (excludeRowIds && excludeRowIds.has(r.id)) continue;
    if (r.morphSource === 'manual_review' || r.morphSource === 'scrivener_tr' || r.morphSource === 'strongs_lexicon') continue;
    if ((r.wms || []).length !== 1) continue;

    if (isGreek) {
      // 3A: Greek lemma spelling normalization (same Strong's, verified spelling variant, exact surface + morph!)
      if (!r.origMorph) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_3A_GREEK_NULL_MORPH' }); continue; }
      const equivSet = VERIFIED_GREEK_LEMMA_EQUIV.get(sNorm);
      if (!equivSet) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_3A_GREEK_NOT_IN_VERIFIED_EQUIV' }); continue; }
      if (surfMorphMatches.length !== 1) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_3A_GREEK_NOT_UNIQUE_SURF_MORPH' }); continue; }
      const { pos: targetPos, tok } = surfMorphMatches[0];
      const tokLemNorm = foldGreekBase(tok.lemma || '');
      if (!equivSet.has(tokLemNorm)) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_3A_GREEK_LEMMA_NOT_IN_EQUIV' }); continue; }
      if (targetPos !== r.origPos) {
        if (localTargets.has(targetPos) || cleanOccupied.has(targetPos) || alertedOccupied.has(targetPos) || secondaryOccupied.has(targetPos)) {
          rejected.push({ arPos: r.arPos, reason: 'DEFERRED_3A_TARGET_OCCUPIED' }); continue;
        }
        if (crossesAnyAnchor(r.arPos, targetPos, cleanAnchors) || inAnyInvSpan(r.arPos, targetPos, invSpans)) {
          rejected.push({ arPos: r.arPos, reason: 'DEFERRED_3A_CROSSES_OR_INVERSION' }); continue;
        }
      }
      const cg = checkV137ContextualGuards({ r, tok, targetPos, lang, isGreek, witnessIdx, stemIdx, lexIdx, rows, cleanAnchors });
      if (!cg.ok) { rejected.push({ arPos: r.arPos, reason: cg.reason }); continue; }

      const targetLoc = mkLoc(targetPos);
      const lr = validateCanonicalLocator({
        locator: targetLoc, isSyntactic: false, lang, book: r.book, ch: r.ch, vs: r.vs,
        oshbOsis, arPos: r.arPos, origPos: targetPos, morphSource: r.morphSource, tokenCount: tokens.length
      });
      if (!lr.ok) continue;

      setIdx++;
      const rec = buildDiffRecordV137({
        slice: sliceName, subSlice: '3A_greek_lemma_spelling_norm',
        verseSetId: `${vk}#${sliceName}#S${setIdx}`, verseSetSize: 1,
        r, tok, targetPos, targetLocator: targetLoc, lang, isGreek,
        witnessCount: cg.witnessCount, viaStem: cg.viaStem,
        fillNullMorph: false, updateOrigWord: tok.lemma.normalize('NFC')
      });
      if (rec) { moves.push(rec); localTargets.add(targetPos); }
    } else if (curSurfMatch && curTok) {
      // 3B: Hebrew/Aramaic in-place exact-surface verified Strong's normalization (position NEVER moves!)
      // Guard: origPos must NOT collide with any other row (clean or alerted) and must NOT cross any clean anchor!
      const otherAtSamePos = rows.some(o => o.id !== r.id && o.origPos === r.origPos);
      if (otherAtSamePos || cleanOccupied.has(r.origPos) || crossesAnyAnchor(r.arPos, r.origPos, cleanAnchors)) {
        rejected.push({ arPos: r.arPos, reason: 'DEFERRED_3B_IN_PLACE_COLLISION_OR_CROSSING' });
        continue;
      }
      const tokNums = extractOshbStrongsNums(curTok);
      if (tokNums.length !== 1) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_3B_COMPOUND_OR_NO_STRONGS' }); continue; }
      const newS = tokNums[0];
      const pairKey = `${sNorm}->${newS}`;
      const pairInfo = VERIFIED_HEB_STRONGS_NORM_PAIRS.get(pairKey);
      if (!pairInfo) {
        rejected.push({ arPos: r.arPos, reason: 'DEFERRED_3B_STRONGS_PAIR_NOT_VERIFIED' });
        continue;
      }
      if (r.origMorph && r.origMorph !== curTok.morph) {
        rejected.push({ arPos: r.arPos, reason: 'DEFERRED_3B_NON_NULL_MORPH_MISMATCH' });
        continue;
      }
      // Require outside-verse clean witness for the NEW Strong's!
      const cg = checkV137ContextualGuards({
        r, tok: curTok, targetPos: r.origPos, lang, isGreek: false,
        witnessIdx, stemIdx, lexIdx, rows, cleanAnchors, overrideStrongsId: newS
      });
      if (!cg.ok) { rejected.push({ arPos: r.arPos, reason: cg.reason }); continue; }

      const newOrigWord = pairInfo.lemma;
      const targetLoc = mkLoc(r.origPos);
      const lr = validateCanonicalLocator({
        locator: targetLoc, isSyntactic: false, lang, book: r.book, ch: r.ch, vs: r.vs,
        oshbOsis, arPos: r.arPos, origPos: r.origPos, morphSource: r.morphSource, tokenCount: tokens.length
      });
      if (!lr.ok) continue;

      setIdx++;
      const rec = buildDiffRecordV137({
        slice: sliceName, subSlice: '3B_hebrew_exact_surface_strongs_norm_at_pos',
        verseSetId: `${vk}#${sliceName}#S${setIdx}`, verseSetSize: 1,
        r, tok: curTok, targetPos: r.origPos, targetLocator: targetLoc, lang, isGreek: false,
        witnessCount: cg.witnessCount, viaStem: cg.viaStem,
        fillNullMorph: !r.origMorph, newStrongsId: newS, updateOrigWord: newOrigWord
      });
      if (rec) { moves.push(rec); localTargets.add(r.origPos); }
    }
  }

  return { moves, rejected };
}

function runIsolatedV137() {
  const t0 = Date.now();
  const sqlitePath = resolveSqliteBin();

  const actualBaseSha = sha256File(BASE_DB);
  if (actualBaseSha !== EXPECTED_V413_SHA) {
    throw new Error(`v413 baseline DB SHA mismatch: expected ${EXPECTED_V413_SHA}, got ${actualBaseSha}`);
  }
  console.log(`Verified v413 isolated DB SHA-256: ${actualBaseSha}`);

  const protectedSet = loadProtectedAdjudicatedVerses();
  const baseProtectedFp = computeProtectedRegistryFingerprint(BASE_DB, protectedSet, sqlitePath);
  const { oshbByBook, sblByBook } = loadAllSources();

  // Load Scrivener TR verse map (keyed by book:ch:vs)
  const trRaw = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/data/gnt_scrivener.json'), 'utf8'));
  const trByVk = new Map();
  for (const item of trRaw) {
    const bId = OSIS_NT_BOOK_ID[item.book_name_osis];
    if (bId && item.chapter && item.verse) {
      trByVk.set(`${bId}:${item.chapter}:${item.verse}`, item.words || []);
    }
  }
  console.log(`Loaded Scrivener TR verses: ${trByVk.size}`);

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
  const tmpSql = path.join(ROOT, 'scratch/_tmp_v137_dump.sql');
  const tmpWm = path.join(ROOT, 'scratch/_tmp_v137_wm.tsv');
  const tmpWms = path.join(ROOT, 'scratch/_tmp_v137_wms.tsv');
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

  const lemma0AndTrTaxonomy = {
    totalZeroLemmaMatches: 0,
    byLang: { hebrew: 0, aramaic: 0, greek: 0 },
    trLockedMorphSourceCount: 0,
    A_vanDyckSuppliedOrExpansion: {
      A1_arSyntacticOrNoStrongs: 0,
      A2_suppliedFunctionOrCopulaNoSourceToken: 0
    },
    B_deterministicStrongsOrNormMismatch: {
      B1_atCurPosExactSurface: 0,
      B2_shiftedFreeExactSurfaceMorph: 0
    },
    C_editionDivergenceTrVsSblgnt: {
      greekPresentInTrAbsentInSblgnt: 0
    },
    D_otherZeroMatchUnaligned: 0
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

    const usedIds = new Set();
    const usedTargets = new Set();
    const addMoves = (arr, ms) => {
      for (const m of ms) { arr.push(m); usedIds.add(m.id); usedTargets.add(m.wmsPrimaryNewPos); }
    };

    if (lang === 'aramaic') {
      const r4a = solveVerseSlice1NullMorphV137({
        sliceName: 'slice4_aramaic_structural_v137', book, ch, vs, bhsCh, bhsVs, lang, tokens, rows,
        isProtected: false, witnessIdx, stemIdx, lexIdx, excludeRowIds: usedIds, reservedTargetPositions: usedTargets
      });
      addMoves(s4, r4a.moves);
      for (const x of r4a.rejected) incRej(deferredReasons.slice4, x.reason);

      const r4b = solveVerseSlice2RepeatedLemmaV137({
        sliceName: 'slice4_aramaic_structural_v137', book, ch, vs, bhsCh, bhsVs, lang, tokens, rows,
        isProtected: false, witnessIdx, stemIdx, lexIdx, excludeRowIds: usedIds, reservedTargetPositions: usedTargets
      });
      addMoves(s4, r4b.moves);
      for (const x of r4b.rejected) incRej(deferredReasons.slice4, x.reason);

      const r4c = solveVerseSlice3Lemma0V137({
        sliceName: 'slice4_aramaic_structural_v137', book, ch, vs, bhsCh, bhsVs, lang, tokens, trToks: null, rows,
        isProtected: false, witnessIdx, stemIdx, lexIdx, excludeRowIds: usedIds, reservedTargetPositions: usedTargets,
        taxonomy: lemma0AndTrTaxonomy
      });
      addMoves(s4, r4c.moves);
      for (const x of r4c.rejected) incRej(deferredReasons.slice4, x.reason);
    } else {
      const r1 = solveVerseSlice1NullMorphV137({
        sliceName: 'slice1_unique_shifted_null_morph_heb_grk', book, ch, vs, bhsCh, bhsVs, lang, tokens, rows,
        isProtected: false, witnessIdx, stemIdx, lexIdx, excludeRowIds: usedIds, reservedTargetPositions: usedTargets
      });
      addMoves(s1, r1.moves);
      for (const x of r1.rejected) incRej(deferredReasons.slice1, x.reason);

      const r2 = solveVerseSlice2RepeatedLemmaV137({
        sliceName: 'slice2_repeated_lemma_bipartite_heb_grk', book, ch, vs, bhsCh, bhsVs, lang, tokens, rows,
        isProtected: false, witnessIdx, stemIdx, lexIdx, excludeRowIds: usedIds, reservedTargetPositions: usedTargets
      });
      addMoves(s2, r2.moves);
      for (const x of r2.rejected) incRej(deferredReasons.slice2, x.reason);

      const r3 = solveVerseSlice3Lemma0V137({
        sliceName: 'slice3_lemma0_taxonomy_and_deterministic_b_heb_grk', book, ch, vs, bhsCh, bhsVs, lang, tokens, trToks, rows,
        isProtected: false, witnessIdx, stemIdx, lexIdx, excludeRowIds: usedIds, reservedTargetPositions: usedTargets,
        taxonomy: lemma0AndTrTaxonomy
      });
      addMoves(s3, r3.moves);
      for (const x of r3.rejected) incRej(deferredReasons.slice3, x.reason);
    }
  }

  // Verify 0 pairwise overlap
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

  const f1 = writeDiff('scripts/engine_v1_37_slice1_null_morph_diff.jsonl', s1);
  const f2 = writeDiff('scripts/engine_v1_37_slice2_rep_lemma_diff.jsonl', s2);
  const f3 = writeDiff('scripts/engine_v1_37_slice3_lemma0_b_diff.jsonl', s3);
  const f4 = writeDiff('scripts/engine_v1_37_slice4_aramaic_diff.jsonl', s4);
  const fU = writeDiff('scripts/engine_v1_37_union_frozen_diff.jsonl', unionDiffs);

  const buildIsoDb = (relOut, arr) => {
    const outPath = path.join(ROOT, relOut);
    fs.copyFileSync(BASE_DB, outPath);
    if (arr.length > 0) applyV137DiffRecordsAtomically(outPath, arr, sqlitePath);
    const afterFp = computeProtectedRegistryFingerprint(outPath, protectedSet, sqlitePath);
    const eq = verifyProtectedFingerprintsEqual(baseProtectedFp, afterFp);
    if (!eq.identical) throw new Error(`Protected fingerprint drifted on ${relOut}: ${JSON.stringify(eq)}`);
    return { path: relOut, isolatedDbSha256: sha256File(outPath), protectedIdentical: eq };
  };

  const d1 = buildIsoDb('scratch/isolated_v1_37_slice1.db', s1);
  const d2 = buildIsoDb('scratch/isolated_v1_37_slice2.db', s2);
  const d3 = buildIsoDb('scratch/isolated_v1_37_slice3.db', s3);
  const d4 = buildIsoDb('scratch/isolated_v1_37_slice4.db', s4);
  const dU = buildIsoDb('scratch/isolated_v1_37_union.db', unionDiffs);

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
    engine: 'Engine v1.37',
    accreditedV413Commit: 'ac71b79aebbcb34f56b85c3c8c44b487f7ce197a',
    accreditedV413DbSha256: actualBaseSha,
    baselineV413Stats: { totalRows, cleanRows, alertedRows },
    elapsedMs: Date.now() - t0,
    lemma0AndTrTaxonomy,
    deferredReasonsBySlice: {
      slice1: sortTop(deferredReasons.slice1, 25),
      slice2: sortTop(deferredReasons.slice2, 25),
      slice3: sortTop(deferredReasons.slice3, 25),
      slice4: sortTop(deferredReasons.slice4, 25)
    },
    slices: {
      slice1_unique_shifted_null_morph_heb_grk: summarize(s1, f1, d1),
      slice2_repeated_lemma_bipartite_heb_grk: summarize(s2, f2, d2),
      slice3_lemma0_taxonomy_and_deterministic_b_heb_grk: summarize(s3, f3, d3),
      slice4_aramaic_structural_v137: summarize(s4, f4, d4),
      union_all_four: {
        ...summarize(unionDiffs, fU, dU),
        pairwiseOverlap: overlap
      }
    }
  };

  fs.writeFileSync(path.join(ROOT, 'scripts/engine_v1_37_inventory_and_summary.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8');

  console.log('\n=== ENGINE v1.37 STRUCTURAL 4-SLICE FROZEN DIFFS & ISOLATED DBs ===');
  console.log(`Slice 1 (NULL-Morph)     : ${s1.length} rows / ${summary.slices.slice1_unique_shifted_null_morph_heb_grk.verses} verses | sub=${JSON.stringify(summary.slices.slice1_unique_shifted_null_morph_heb_grk.subSlices)}`);
  console.log(`Slice 2 (Rep-Lemma)      : ${s2.length} rows / ${summary.slices.slice2_repeated_lemma_bipartite_heb_grk.verses} verses | sub=${JSON.stringify(summary.slices.slice2_repeated_lemma_bipartite_heb_grk.subSlices)}`);
  console.log(`Slice 3 (Lemma0-B)       : ${s3.length} rows / ${summary.slices.slice3_lemma0_taxonomy_and_deterministic_b_heb_grk.verses} verses | sub=${JSON.stringify(summary.slices.slice3_lemma0_taxonomy_and_deterministic_b_heb_grk.subSlices)}`);
  console.log(`Slice 4 (Aramaic)        : ${s4.length} rows / ${summary.slices.slice4_aramaic_structural_v137.verses} verses | sub=${JSON.stringify(summary.slices.slice4_aramaic_structural_v137.subSlices)}`);
  console.log(`Union (1+2+3+4, ov=0)    : ${unionDiffs.length} rows / ${summary.slices.union_all_four.verses} verses | byLang=${JSON.stringify(summary.slices.union_all_four.byLang)}`);
  console.log(`Union Diff SHA-256       : ${fU.sha256}`);
  console.log(`Union Isolated DB SHA    : ${dU.isolatedDbSha256}`);
  console.log(`LEMMA_0 & TR Taxonomy    : ${JSON.stringify(lemma0AndTrTaxonomy)}`);
  console.log(`Elapsed                  : ${summary.elapsedMs}ms`);
}

if (require.main === module) {
  runIsolatedV137();
}

module.exports = {
  solveVerseSlice1NullMorphV137,
  solveVerseSlice2RepeatedLemmaV137,
  solveVerseSlice3Lemma0V137,
  applyV137DiffRecordsAtomically
};
