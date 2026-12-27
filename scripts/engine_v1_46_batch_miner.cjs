/**
 * scripts/engine_v1_46_batch_miner.cjs
 *
 * Engine v1.46 — Deterministic Automated Pair Batch Miner for D1 / D2 / Aramaic 3B & D2.
 * Built on Frozen Engine v1.45 (`73541485...`, isolated DB `10803a47...`),
 * strictly inside `scripts/` (NO modifications to `mobile/**`, `.github/**`, or APK build).
 *
 * Instead of small hand-curated pair lists, automatically mines & verifies Strong's pairs
 * under strict deterministic guards:
 *   1. Direct outside-verse clean witness count >= minCleanWitnesses (applied at N=3;
 *      dry-run telemetry reported at N=2, 3, 5).
 *   2. Zero contextual/POS/definite-on-suffixed/pronoun/Vav-parity conflict.
 *   3. No multi-word compound proper-name split (`!targetLemma.includes(' ')`).
 *   4. Unique surface match in verse, no anchor crossing/inversion, single-Strong's target token.
 *   5. Target unoccupied OR safe atomic 2-row chain/swap unblock touching zero clean rows.
 *   6. `orig_morphology IS NULL`, zero `AR_SYNTACTIC`, zero 92 protected verses.
 *   7. Keeps D4 (48 occupied), D5 (22,047), Van Dyck (12,320), TR/SBLGNT (2,311) out of scope.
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
const { applyV137DiffRecordsAtomically } = require('./engine_v1_37_consolidated_slices.cjs');
const { canonArabicWord } = require('./whole_verse_general_repair_engine.cjs');
require('./ensure_scrivener_tr.cjs');

const ROOT = path.resolve(__dirname, '..');
const BASE_V145_DB = path.join(ROOT, 'scratch/isolated_v1_45_union.db');
const BASE_V145_STATUS = path.join(ROOT, 'scratch/v1_45_union_status.tsv');
const EXPECTED_V145_SHA = '10803a476351ea1d1c07973b7e8512ce76b991090f157290d4adfae7b3da19b1';
const EXPECTED_V417_SHA = '6eddfefbf51197ea1f539bbbf6abf92ce29383f1b8d9bc5d01f390583f4978a5';
const APPLY_MIN_CLEAN_WITNESSES = 3;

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
  const out = [];
  for (const p of String(raw).split('/').filter(Boolean)) {
    const m = p.match(/^(\d+)/);
    if (m) out.push('H' + String(parseInt(m[1], 10)));
  }
  return out;
}
function stripMatres(s) { return stripHebrewDiacritics(s || '').replace(/[וי]/g, ''); }
function hasArabicVavPrefix(arWord) { const c = canonArabicWord(arWord); return c.startsWith('و') || c.startsWith('ف'); }
function hasHebrewVavMorph(morph) { return Boolean(morph && /^[HA]C\//.test(String(morph))); }

/**
 * Preserves meaning-bearing internal Arabic diacritics (fatha/damma/kasra/sukun/shadda on non-final letters)
 * while stripping punctuation, tatweel, and final case-ending harakat/tanwin on the last letter.
 * Distinguishes e.g. مُلْكِ ("reign/kingdom" -> مُلْك) from مَلِكِ ("king" -> مَلِك).
 */
function arabicInternalDiacKey(arWord) {
  let s = String(arWord || '').trim()
    .replace(/[^\u0621-\u0652\u0670]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي');
  // Strip trailing case-ending vowels/tanwin/sukun on the final letter (keep shadda if any)
  s = s.replace(/[\u064B-\u0650\u0652\u0670]+$/g, '');
  return s;
}
function hasInternalArabicDiacritics(diacKey) {
  return /[\u064E-\u0652]/.test(diacKey || '');
}
function buildDiacritizedCleanWitnessIndexV146(allRows) {
  const diacPairCount = new Map();
  const diacPairVerseCount = new Map();
  const diacTotalCount = new Map();
  for (const r of allRows) {
    if (!r.st || !r.st.overall || !r.strongsId || !r.arWord) continue;
    const dk = arabicInternalDiacKey(r.arWord);
    if (!dk || !hasInternalArabicDiacritics(dk)) continue;
    const sid = normStrongs(r.strongsId);
    if (!sid) continue;
    const pk = `${sid}|${dk}`;
    diacPairCount.set(pk, (diacPairCount.get(pk) || 0) + 1);
    const pvk = `${pk}|${r.vk}`;
    diacPairVerseCount.set(pvk, (diacPairVerseCount.get(pvk) || 0) + 1);
    diacTotalCount.set(dk, (diacTotalCount.get(dk) || 0) + 1);
  }
  return { diacPairCount, diacPairVerseCount, diacTotalCount };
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

// Strict automated miner guard: requires direct outside-verse clean witness >= minCleanWitnesses
// AND diacritic-sensitive Arabic lexical witness agreement (prevents homograph conflation like مُلْكِ vs مَلِكِ).
function checkBatchMinerGuardsV146({ r, tok, lang, witnessIdx, diacWitnessIdx, overrideStrongsId, minCleanWitnesses }) {
  const strongsCheck = normStrongs(overrideStrongsId || r.strongsId);
  const effMorph = r.origMorph || (tok && tok.morph) || '';
  const arC = canonArabicWord(r.arWord || '');
  if (!arC) return { ok: false, reason: 'DEFERRED_EMPTY_ARABIC' };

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

  // Check lexical/contextual guards via v1.20 witness engine (direct clean witness only, no stem fallback!)
  const virt = { ...r, strongsId: strongsCheck, origMorph: effMorph, origSurface: tok.surfaceClean || tok.surface || tok.text };
  const g = checkV120ContextualGuards(virt, tok, lang, r.vk, witnessIdx);
  if (!g.ok) return { ok: false, reason: g.reason || 'DEFERRED_CONTEXTUAL_GUARD' };
  const wc = g.witnessCount || 0;
  if (wc < minCleanWitnesses) return { ok: false, reason: `DEFERRED_BELOW_MIN_WITNESS(min=${minCleanWitnesses},got=${wc})`, witnessCount: wc };

  // Diacritic-sensitive Arabic lexical witness guard (v1.46.1):
  // When the Arabic word carries internal diacritics AND the diacritized index is provided,
  // verify that the vocalized form itself is attested for targetSid (blocks e.g. مُلْكِ -> H4428 مَلِكِ).
  if (diacWitnessIdx && diacWitnessIdx.diacPairCount) {
    const dk = arabicInternalDiacKey(r.arWord);
    if (dk && hasInternalArabicDiacritics(dk)) {
      const pk = `${strongsCheck}|${dk}`;
      const diacTotForPair = (diacWitnessIdx.diacPairCount.get(pk) || 0) - (diacWitnessIdx.diacPairVerseCount.get(`${pk}|${r.vk}`) || 0);
      const diacTotAll = diacWitnessIdx.diacTotalCount.get(dk) || 0;
      if (diacTotForPair < 1) {
        return { ok: false, reason: `DEFERRED_DIACRITIZED_LEXICAL_WITNESS_MISMATCH(ar=${dk},target=${strongsCheck},diacPair=0,diacAll=${diacTotAll})` };
      }
      if (diacTotAll >= 5 && (diacTotForPair / diacTotAll) < 0.05) {
        return { ok: false, reason: `DEFERRED_DIACRITIZED_LEXICAL_WITNESS_MISMATCH(ar=${dk},target=${strongsCheck},diacPair=${diacTotForPair},diacAll=${diacTotAll})` };
      }
    }
  }
  return { ok: true, witnessCount: wc };
}

function buildDiffRecordV146({
  slice, subSlice, verseSetId, verseSetSize,
  r, tok, targetPos, targetLocator, lang,
  witnessCount, fillNullMorph, newStrongsId, updateOrigWord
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
    engine: 'v1.46', slice, subSlice, verseSetId, verseSetSize,
    id: r.id, vk: r.vk, lang, arPos: r.arPos, arWord: r.arWord,
    wmsPrimaryId: primaryWms.id, wmsPrimaryOldPos: primaryWms.origPos, wmsPrimaryNewPos: targetPos,
    wmsPrimaryNewStrongs: newStrongsId || null,
    wmsPrimaryNewMorph: fillNullMorph ? tok.morph : null,
    wmsPrimaryNewComp: (tokSurf && normNull(tokSurf) !== normNull(primaryWms.origComponent)) ? tokSurf : null,
    witnessCount, viaStem: false, locks, before, after
  };
}

/**
 * Deterministic Automated Batch Miner for a single verse across:
 *   mode = 'd1_hebrew' | 'd2_hebrew' | 'ara_3b' | 'ara_d2'
 * Enforces:
 *   - direct outside-verse clean witness >= minCleanWitnesses
 *   - zero multi-word compound proper-name split (`!targetLemma.includes(' ')`)
 *   - zero contextual/POS/definite-on-suffixed/Vav-parity conflict
 *   - unique surface in verse, no anchor crossing, orig_morphology IS NULL
 *   - free slot OR safe atomic 2-row unblock touching zero clean rows
 */
function mineVersePairsV146({
  mode, sliceName, book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected,
  witnessIdx, diacWitnessIdx, minCleanWitnesses = 3, excludeRowIds, reservedTargetPositions
}) {
  if (isProtected) return { moves: [], rejected: [], minedPairs: [] };
  if ((mode === 'd1_hebrew' || mode === 'd2_hebrew') && lang !== 'hebrew') return { moves: [], rejected: [], minedPairs: [] };
  if ((mode === 'ara_3b' || mode === 'ara_d2') && lang !== 'aramaic') return { moves: [], rejected: [], minedPairs: [] };

  const vk = `${book}:${ch}:${vs}`;
  const tokList = tokens.map((t, i) => ({ ...t, pos: t.pos || (i + 1) }));
  const oshbOsis = `${OT_BOOK_MAP[book]}.${bhsCh}.${bhsVs}`;
  const mkLoc = (p) => `OSHB:B${String(book).padStart(2, '0')}.C${bhsCh}.V${bhsVs}.w${p}`;

  const cleanAnchors = [], claimedCount = new Map(), claimantsByPos = new Map();
  for (const r of rows) {
    const posList = getRowClaimedPositions(r);
    for (const p of posList) {
      claimedCount.set(p, (claimedCount.get(p) || 0) + 1);
      if (!claimantsByPos.has(p)) claimantsByPos.set(p, []);
      claimantsByPos.get(p).push(r);
    }
    if (r.st.overall && posList.length) cleanAnchors.push({ arPos: r.arPos, minPos: Math.min(...posList), maxPos: Math.max(...posList) });
  }

  const moves = [], rejected = [], minedPairs = [], localUsedIds = new Set(), localTargets = new Set();
  let setIdx = 0;

  for (const r of rows) {
    if (r.st.overall || r.relType === 'ar_syntactic' || !r.strongsId || !r.origSurface) continue;
    if (localUsedIds.has(r.id) || (excludeRowIds && excludeRowIds.has(r.id))) continue;
    if (r.morphSource === 'manual_review' || r.morphSource === 'scrivener_tr' || r.morphSource === 'strongs_lexicon') continue;
    if ((r.wms || []).length !== 1) continue;
    const sNorm = normStrongs(r.strongsId);
    if (tokList.some(t => verifyHebrewStrongsAgainstLemma(sNorm, t.lemma || t.strongs || ''))) continue;

    const cons = stripHebrewDiacritics(r.origSurface);
    const exactHits = cons ? tokList.filter(t => stripHebrewDiacritics(t.text || t.surface || '') === cons) : [];

    let t = null;
    if (mode === 'd1_hebrew' || mode === 'ara_3b') {
      if (exactHits.length === 0) continue;
      if (exactHits.length > 1) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_NOT_UNIQUE_EXACT_SURFACE' }); continue; }
      t = exactHits[0];
    } else {
      if (exactHits.length > 0) continue;
      const matres = stripMatres(r.origSurface);
      if (matres.length < 2) continue;
      const matHits = tokList.filter(tk => stripMatres(tk.text || tk.surface || '') === matres);
      if (matHits.length === 0) continue;
      if (matHits.length > 1) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_NOT_UNIQUE_MATRES' }); continue; }
      t = matHits[0];
    }

    const nums = extractOshbNumbers(t.lemma || t.strongs);
    if (nums.length !== 1) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_MULTI_STRONGS_TOKEN' }); continue; }
    const targetSid = nums[0];
    if (targetSid === sNorm) continue;

    // General compound-proper-name split guards:
    // (1) target Strongs lemma must be a single word;
    // (2) on proper nouns (Np), target lemma must share >= 2 consonants with token surface (blocks e.g. אֲרָם -> H6307 פַּדָּן).
    const targetLemma = strongsHebrewMap.get(targetSid);
    if (!targetLemma) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_NO_TARGET_LEMMA' }); continue; }
    if (/\s/.test(targetLemma.trim())) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_COMPOUND_MULTIWORD_TARGET_LEMMA' }); continue; }
    if (/(?:^|\/)[HA]Np/.test(t.morph || '')) {
      const tokConsSet = new Set(stripHebrewDiacritics(t.text || t.surface || '').split(''));
      const lemCons = stripHebrewDiacritics(targetLemma).split('');
      let shared = 0;
      for (const ch of new Set(lemCons)) if (tokConsSet.has(ch)) shared++;
      if (shared < 2) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_PROPER_NOUN_COMPOUND_LEMMA_MISMATCH' }); continue; }
    }

    if (r.origMorph) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_NON_NULL_MORPH' }); continue; }
    if (crossesAnyAnchor(r.arPos, t.pos, cleanAnchors)) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_CROSSES_OR_INVERSION' }); continue; }
    if (hasHebrewVavMorph(t.morph) !== hasArabicVavPrefix(r.arWord)) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_VAV_PARITY_MISMATCH' }); continue; }
    if (validateOldLocatorIdentity(r, { book, ch, vs, bhsCh, bhsVs, isGreek: false })) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_OLD_LOCATOR_IDENTITY' }); continue; }

    const targetLocator = mkLoc(t.pos);
    if (!validateCanonicalLocator({ locator: targetLocator, isSyntactic: false, lang, book, ch, vs, oshbOsis, arPos: r.arPos, origPos: t.pos, morphSource: r.morphSource, tokenCount: tokList.length }).ok) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_CANONICAL_LOCATOR' }); continue;
    }

    const isInPlace = t.pos === r.origPos;
    const slotFree = isInPlace ? isInPlaceFreeOfOtherClaims(r, t.pos, rows) : ((claimedCount.get(t.pos) || 0) === 0);

    // Path A: Free slot
    if (slotFree && !localTargets.has(t.pos) && !(reservedTargetPositions && reservedTargetPositions.has(t.pos))) {
      const g = checkBatchMinerGuardsV146({ r, tok: t, lang, witnessIdx, diacWitnessIdx, overrideStrongsId: targetSid, minCleanWitnesses });
      if (!g.ok) { rejected.push({ arPos: r.arPos, reason: g.reason }); continue; }
      const rec = buildDiffRecordV146({
        slice: sliceName, subSlice: `${mode}_mined_free`,
        verseSetId: `v146_${mode}_${vk}_${++setIdx}`, verseSetSize: 1,
        r, tok: t, targetPos: t.pos, targetLocator, lang,
        witnessCount: g.witnessCount, fillNullMorph: true, newStrongsId: targetSid, updateOrigWord: targetLemma
      });
      if (rec) {
        moves.push(rec);
        minedPairs.push({ pair: `${sNorm}->${targetSid}`, mode, vk, arWord: r.arWord, witnessCount: g.witnessCount });
        localUsedIds.add(r.id); localTargets.add(t.pos);
      }
      continue;
    }

    // Path B: Safe atomic 2-row unblock (only when occupied by 1 alerted exact-triple row, 0 clean rows touched)
    const occs = (claimantsByPos.get(t.pos) || []).filter(o => o.id !== r.id);
    if (occs.length !== 1) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_TARGET_OCCUPIED' }); continue; }
    const o = occs[0];
    if (o.st.overall || o.relType === 'ar_syntactic' || localUsedIds.has(o.id) || (excludeRowIds && excludeRowIds.has(o.id))) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_TARGET_OCCUPIED' }); continue;
    }
    if (o.morphSource === 'manual_review' || o.morphSource === 'scrivener_tr' || o.morphSource === 'strongs_lexicon' || (o.wms || []).length !== 1) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_TARGET_OCCUPIED' }); continue;
    }
    const oNorm = normStrongs(o.strongsId);
    const oCons = stripHebrewDiacritics(o.origSurface || '');
    if (!oNorm || !oCons) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_TARGET_OCCUPIED' }); continue; }
    const oHits = tokList.filter(tk =>
      stripHebrewDiacritics(tk.text || tk.surface || '') === oCons &&
      verifyHebrewStrongsAgainstLemma(oNorm, tk.lemma || tk.strongs || '') &&
      (!o.origMorph || tk.morph === o.origMorph)
    );
    if (oHits.length !== 1 || oHits[0].pos === t.pos) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_TARGET_OCCUPIED' }); continue; }
    const oTok = oHits[0];
    const oTgt = oTok.pos;
    const oTgtFree = (claimedCount.get(oTgt) || 0) === 0;
    const oTgtSwap = (oTgt === r.origPos) && ((claimedCount.get(r.origPos) || 0) === 1);
    if (!oTgtFree && !oTgtSwap) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_TARGET_OCCUPIED' }); continue; }
    if (oTgtSwap) {
      if (Math.abs(r.arPos - o.arPos) !== 1 || !isContentWordMorph(false, t.morph || '') || !isContentWordMorph(false, oTok.morph || '')) {
        rejected.push({ arPos: r.arPos, reason: 'DEFERRED_SWAP_REQUIRES_ADJACENT_CONTENT_WORDS' }); continue;
      }
      if (hasHebrewVavMorph(t.morph) || hasHebrewVavMorph(oTok.morph)) {
        rejected.push({ arPos: r.arPos, reason: 'DEFERRED_SWAP_CROSSES_VAV_CLAUSE_BOUNDARY' }); continue;
      }
    } else {
      if ((r.arPos < o.arPos) !== (t.pos < oTgt)) {
        rejected.push({ arPos: r.arPos, reason: 'DEFERRED_CHAIN_NON_MONOTONIC' }); continue;
      }
    }
    if (localTargets.has(t.pos) || localTargets.has(oTgt) || (reservedTargetPositions && (reservedTargetPositions.has(t.pos) || reservedTargetPositions.has(oTgt)))) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_TARGET_OCCUPIED' }); continue;
    }
    if (crossesAnyAnchor(o.arPos, oTgt, cleanAnchors)) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_UNBLOCK_OCC_CROSSES' }); continue; }
    if (hasHebrewVavMorph(oTok.morph) !== hasArabicVavPrefix(o.arWord)) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_UNBLOCK_OCC_VAV_MISMATCH' }); continue; }
    if (validateOldLocatorIdentity(o, { book, ch, vs, bhsCh, bhsVs, isGreek: false })) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_OLD_LOCATOR_IDENTITY' }); continue; }
    const oLoc = mkLoc(oTgt);
    if (!validateCanonicalLocator({ locator: oLoc, isSyntactic: false, lang, book, ch, vs, oshbOsis, arPos: o.arPos, origPos: oTgt, morphSource: o.morphSource, tokenCount: tokList.length }).ok) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_CANONICAL_LOCATOR' }); continue;
    }

    const gR = checkBatchMinerGuardsV146({ r, tok: t, lang, witnessIdx, diacWitnessIdx, overrideStrongsId: targetSid, minCleanWitnesses });
    if (!gR.ok) { rejected.push({ arPos: r.arPos, reason: gR.reason }); continue; }
    const gO = checkBatchMinerGuardsV146({ r: o, tok: oTok, lang, witnessIdx, diacWitnessIdx, overrideStrongsId: oNorm, minCleanWitnesses: 1 });
    if (!gO.ok) { rejected.push({ arPos: r.arPos, reason: `DEFERRED_UNBLOCK_OCC:${gO.reason}` }); continue; }

    const vsId = `v146_${mode}_2row_${vk}_${++setIdx}`;
    const subSlice = oTgtSwap ? `${mode}_mined_2cycle_swap` : `${mode}_mined_2row_chain`;
    const recR = buildDiffRecordV146({
      slice: sliceName, subSlice, verseSetId: vsId, verseSetSize: 2,
      r, tok: t, targetPos: t.pos, targetLocator, lang,
      witnessCount: gR.witnessCount, fillNullMorph: true, newStrongsId: targetSid, updateOrigWord: targetLemma
    });
    const recO = buildDiffRecordV146({
      slice: sliceName, subSlice, verseSetId: vsId, verseSetSize: 2,
      r: o, tok: oTok, targetPos: oTgt, targetLocator: oLoc, lang,
      witnessCount: gO.witnessCount, fillNullMorph: !o.origMorph, newStrongsId: null, updateOrigWord: null
    });
    if (recR && recO) {
      moves.push(recR, recO);
      minedPairs.push({ pair: `${sNorm}->${targetSid}`, mode, vk, arWord: r.arWord, witnessCount: gR.witnessCount, atomic2Row: true });
      localUsedIds.add(r.id); localUsedIds.add(o.id);
      localTargets.add(t.pos); localTargets.add(oTgt);
    } else {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_TARGET_OCCUPIED' });
    }
  }
  return { moves, rejected, minedPairs };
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
  if (!fs.existsSync(BASE_V145_DB)) throw new Error(`Missing isolated v1.45 base DB: ${BASE_V145_DB}`);
  const actualBaseSha = sha256File(BASE_V145_DB);
  if (actualBaseSha !== EXPECTED_V145_SHA) throw new Error(`v1.45 base DB SHA mismatch: expected ${EXPECTED_V145_SHA}, got ${actualBaseSha}`);

  const protectedSet = loadProtectedAdjudicatedVerses();
  const baseProtectedFp = computeProtectedRegistryFingerprint(BASE_V145_DB, protectedSet, sqlitePath);
  const { oshbByBook } = loadAllSources();

  const statusMap = new Map();
  let totalRows = 0, cleanRows = 0, alertedRows = 0;
  for (const l of fs.readFileSync(BASE_V145_STATUS, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const [id, , , ov, lex, surf, morph, loc] = l.split('\t');
    const st = { overall: ov === '1', lexical: lex === '1', lemmaSurface: surf === '1', morphology: morph === '1', sourceLocator: loc === '1' };
    statusMap.set(id, st);
    totalRows++;
    if (st.overall) cleanRows++; else alertedRows++;
  }

  const witnessIdx = buildOutsideVerseCleanWitnessIndex(BASE_V145_DB, statusMap, sqlitePath, ROOT);
  const tmpSql = path.join(ROOT, 'scratch/_tmp_v146_dump.sql');
  const tmpWm = path.join(ROOT, 'scratch/_tmp_v146_wm.tsv');
  const tmpWms = path.join(ROOT, 'scratch/_tmp_v146_wms.tsv');
  fs.writeFileSync(tmpSql,
    `.mode tabs\n.headers off\n` +
    `.output ${tmpWm.replace(/\\/g, '/')}\n` +
    `SELECT wm.id, vr.book_id, vr.chapter_num, vr.verse_num, wm.ar_word_position, wm.ar_word, COALESCE(wm.orig_word_position,''), COALESCE(wm.strongs_id,''), COALESCE(wm.orig_word,''), COALESCE(wm.orig_surface,''), COALESCE(wm.orig_morphology,''), COALESCE(wm.morph_pos,''), COALESCE(wm.morph_stem,''), COALESCE(wm.morph_tense,''), COALESCE(wm.morph_voice,''), COALESCE(wm.morph_mood,''), COALESCE(wm.morph_person,''), COALESCE(wm.morph_number,''), COALESCE(wm.morph_gender,''), COALESCE(wm.morph_case,''), COALESCE(wm.verified_locator,''), COALESCE(wm.morph_source,''), COALESCE(wm.verified_source,''), COALESCE(wm.relation_type,'') FROM verses vr JOIN word_mappings wm ON wm.verse_id = vr.id ORDER BY vr.book_id, vr.chapter_num, vr.verse_num, wm.ar_word_position;\n` +
    `.output ${tmpWms.replace(/\\/g, '/')}\n` +
    `SELECT rowid, mapping_id, COALESCE(strongs_id,''), COALESCE(orig_word_position,''), COALESCE(link_role,''), COALESCE(link_order,1), COALESCE(orig_component,''), COALESCE(orig_morphology,''), COALESCE(morph_source,'') FROM word_mapping_strongs ORDER BY mapping_id, link_order;\n`,
    'utf8'
  );
  execFileSync(sqlitePath, [BASE_V145_DB], { input: `.read ${tmpSql.replace(/\\/g, '/')}\n`, maxBuffer: 64 * 1024 * 1024 });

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

  // Run dry-run threshold comparison at minCleanWitnesses = 2, 3, 5
  const runThreshold = (minW) => {
    const s1 = [], s2 = [], s3 = [];
    const deferred = { slice1: {}, slice2: {}, slice3: {} };
    const minedAll = [];
    const incRej = (b, r) => { b[r] = (b[r] || 0) + 1; };

    for (const [vk, rows] of byVerse.entries()) {
      if (protectedSet.has(vk)) continue;
      const { book, ch, vs } = rows[0];
      if (book >= 40) continue; // Greek D4/TR/SBLGNT explicitly out of scope in v1.46 batch miner
      const lang = isBiblicalAramaicVerse(book, ch, vs) ? 'aramaic' : 'hebrew';
      const [bhsCh, bhsVs] = getBhsChapterVerse(book, ch, vs);
      const tokens = oshbByBook[book] ? oshbByBook[book].get(`${OT_BOOK_MAP[book]}.${bhsCh}.${bhsVs}`) : null;
      if (!tokens || !tokens.length) continue;

      const usedIds = new Set(), usedTargets = new Set();
      const addM = (arr, res) => {
        for (const m of res.moves) { arr.push(m); usedIds.add(m.id); usedTargets.add(m.wmsPrimaryNewPos); }
        for (const mp of res.minedPairs) minedAll.push(mp);
      };

      if (lang === 'hebrew') {
        const r1 = mineVersePairsV146({ mode: 'd1_hebrew', sliceName: 'slice1_d1_hebrew_mined_pairs', book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, diacWitnessIdx, minCleanWitnesses: minW, excludeRowIds: usedIds, reservedTargetPositions: usedTargets });
        addM(s1, r1); for (const x of r1.rejected) incRej(deferred.slice1, x.reason);
        const r2 = mineVersePairsV146({ mode: 'd2_hebrew', sliceName: 'slice2_d2_hebrew_mined_matres', book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, diacWitnessIdx, minCleanWitnesses: minW, excludeRowIds: usedIds, reservedTargetPositions: usedTargets });
        addM(s2, r2); for (const x of r2.rejected) incRej(deferred.slice2, x.reason);
      } else {
        const r3a = mineVersePairsV146({ mode: 'ara_3b', sliceName: 'slice3_aramaic_mined_3b_d2', book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, diacWitnessIdx, minCleanWitnesses: minW, excludeRowIds: usedIds, reservedTargetPositions: usedTargets });
        addM(s3, r3a); for (const x of r3a.rejected) incRej(deferred.slice3, x.reason);
        const r3b = mineVersePairsV146({ mode: 'ara_d2', sliceName: 'slice3_aramaic_mined_3b_d2', book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, diacWitnessIdx, minCleanWitnesses: minW, excludeRowIds: usedIds, reservedTargetPositions: usedTargets });
        addM(s3, r3b); for (const x of r3b.rejected) incRej(deferred.slice3, x.reason);
      }
    }
    return { s1, s2, s3, deferred, minedAll };
  };

  console.log('Running dry-run threshold sweeps (minCleanWitnesses = 2, 3, 5)...');
  const t2 = runThreshold(2);
  const t3 = runThreshold(3);
  const t5 = runThreshold(5);

  const batchMinerThresholdTelemetry = {
    appliedThreshold: APPLY_MIN_CLEAN_WITNESSES,
    minCleanWitnesses_2_dryRunOnly: {
      totalRows: t2.s1.length + t2.s2.length + t2.s3.length,
      slice1_d1_hebrew: t2.s1.length,
      slice2_d2_hebrew: t2.s2.length,
      slice3_aramaic: t2.s3.length,
      distinctPairs: new Set(t2.minedAll.map(x => x.pair)).size
    },
    minCleanWitnesses_3_APPLIED: {
      totalRows: t3.s1.length + t3.s2.length + t3.s3.length,
      slice1_d1_hebrew: t3.s1.length,
      slice2_d2_hebrew: t3.s2.length,
      slice3_aramaic: t3.s3.length,
      distinctPairs: new Set(t3.minedAll.map(x => x.pair)).size
    },
    minCleanWitnesses_5_dryRunOnly: {
      totalRows: t5.s1.length + t5.s2.length + t5.s3.length,
      slice1_d1_hebrew: t5.s1.length,
      slice2_d2_hebrew: t5.s2.length,
      slice3_aramaic: t5.s3.length,
      distinctPairs: new Set(t5.minedAll.map(x => x.pair)).size
    }
  };

  const { s1, s2, s3, deferred, minedAll } = t3;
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

  const f1 = writeDiff('scripts/engine_v1_46_slice1_d1_heb_diff.jsonl', s1);
  const f2 = writeDiff('scripts/engine_v1_46_slice2_d2_matres_diff.jsonl', s2);
  const f3 = writeDiff('scripts/engine_v1_46_slice3_ara_3b_d2_diff.jsonl', s3);
  const fU = writeDiff('scripts/engine_v1_46_union_frozen_diff.jsonl', unionDiffs);

  const buildIsoDb = (relOut, arr) => {
    const outPath = path.join(ROOT, relOut);
    fs.copyFileSync(BASE_V145_DB, outPath);
    if (arr.length > 0) applyV137DiffRecordsAtomically(outPath, arr, sqlitePath);
    const afterFp = computeProtectedRegistryFingerprint(outPath, protectedSet, sqlitePath);
    const eq = verifyProtectedFingerprintsEqual(baseProtectedFp, afterFp);
    if (!eq.identical) throw new Error(`Protected fingerprint drifted on ${relOut}: ${JSON.stringify(eq)}`);
    return { path: relOut, isolatedDbSha256: sha256File(outPath), protectedIdentical: eq };
  };

  const d1 = buildIsoDb('scratch/isolated_v1_46_slice1.db', s1);
  const d2 = buildIsoDb('scratch/isolated_v1_46_slice2.db', s2);
  const d3 = buildIsoDb('scratch/isolated_v1_46_slice3.db', s3);
  const dU = buildIsoDb('scratch/isolated_v1_46_union.db', unionDiffs);

  const pairCounts = {};
  for (const mp of minedAll) pairCounts[mp.pair] = (pairCounts[mp.pair] || 0) + 1;
  const topMinedPairs = Object.entries(pairCounts).sort((a, b) => b[1] - a[1]).slice(0, 30).map(([pair, count]) => ({ pair, count }));
  const sortMapObj = o => Object.fromEntries(Object.entries(o).sort((a, b) => b[1] - a[1]));

  const summary = {
    engine: 'Engine v1.46 (Deterministic Automated Pair Batch Miner)',
    frozenV145Commit: '73541485b89af4d4acb64774c095ea78b780ab16',
    frozenV145DbSha256: actualBaseSha,
    accreditedV417Commit: '5638027638cbe416e03f314bb1b5b705b0340448',
    accreditedV417DbSha256: EXPECTED_V417_SHA,
    baselineV145Stats: { totalRows, cleanRows, alertedRows },
    batchMinerThresholdTelemetry,
    distinctMinedPairsApplied: Object.keys(pairCounts).length,
    topMinedPairsApplied: topMinedPairs,
    explicitlyOutOfScopeDeferred: {
      D4_greek_occupied_resolved_in_v145: 48,
      D5_true_paraphrase_or_unaligned: 22047,
      van_dyck_additions: 12320,
      tr_vs_sblgnt_edition_differences: 2311
    },
    elapsedMs: Date.now() - t0,
    deferredReasonsBySlice: {
      slice1: sortMapObj(deferred.slice1),
      slice2: sortMapObj(deferred.slice2),
      slice3: sortMapObj(deferred.slice3)
    },
    slices: {
      slice1_d1_hebrew_mined_pairs: { ...summarizeSlice(s1), diffPath: f1.path, diffSha256: f1.sha256, isolatedDbSha256: d1.isolatedDbSha256, protectedIdentical: d1.protectedIdentical },
      slice2_d2_hebrew_mined_matres: { ...summarizeSlice(s2), diffPath: f2.path, diffSha256: f2.sha256, isolatedDbSha256: d2.isolatedDbSha256, protectedIdentical: d2.protectedIdentical },
      slice3_aramaic_mined_3b_d2: { ...summarizeSlice(s3), diffPath: f3.path, diffSha256: f3.sha256, isolatedDbSha256: d3.isolatedDbSha256, protectedIdentical: d3.protectedIdentical },
      union_all_three: { ...summarizeSlice(unionDiffs), diffPath: fU.path, diffSha256: fU.sha256, isolatedDbSha256: dU.isolatedDbSha256, protectedIdentical: dU.protectedIdentical, pairwiseOverlap: overlap }
    }
  };
  fs.writeFileSync(path.join(ROOT, 'scripts/engine_v1_46_inventory_and_summary.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8');

  console.log('\n=== Engine v1.46 Automated Batch Miner Summary ===');
  console.log('Threshold Dry-Run Telemetry:', JSON.stringify(batchMinerThresholdTelemetry));
  console.log('Slice 1 (D1 Heb Mined):  ', s1.length, 'rows /', summary.slices.slice1_d1_hebrew_mined_pairs.verses, 'verses', JSON.stringify(summary.slices.slice1_d1_hebrew_mined_pairs.subSlices));
  console.log('Slice 2 (D2 Heb Mined):  ', s2.length, 'rows /', summary.slices.slice2_d2_hebrew_mined_matres.verses, 'verses');
  console.log('Slice 3 (Ara 3B/D2):     ', s3.length, 'rows /', summary.slices.slice3_aramaic_mined_3b_d2.verses, 'verses');
  console.log('UNION (v1.46, N>=3):     ', unionDiffs.length, 'rows /', summary.slices.union_all_three.verses, 'verses | distinct pairs:', Object.keys(pairCounts).length, '| overlap:', overlap);
  console.log('Union Diff SHA-256:      ', fU.sha256);
  console.log('Union DB SHA-256:        ', dU.isolatedDbSha256);
  console.log(`Done in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

if (require.main === module) main();

module.exports = {
  mineVersePairsV146,
  checkBatchMinerGuardsV146,
  arabicInternalDiacKey,
  buildDiacritizedCleanWitnessIndexV146,
  APPLY_MIN_CLEAN_WITNESSES
};
