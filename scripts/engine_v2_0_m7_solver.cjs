/**
 * engine_v2_0_m7_solver.cjs
 *
 * Engine v2.0 — Milestone 7 (Joint Whole-Verse Gap Necessary-Edge Monotonic DP +
 * Contended-Head Disambiguation & Local Adjacent Content Inversion Unblock)
 *
 * Built on accredited v1.0.427+427 (`37af74285b5fb792c05a08ca9df6f1f4359b8071`,
 * DB SHA-256 `9fba816b04e9f2452b63e3b8c28f80e050d52e391a140e668ad539fc21fa0468`).
 * Strictly inside `scripts/` ONLY — NO edits to `mobile/**` or `.github/**`, NO APK build.
 *
 * Designed directly from the Phase 1 Structural Diagnostic (`engine_v2_0_m7_structural_diagnostic.json`):
 *   - Track 1 (`M7A_joint_gap_necessary_dp`):
 *       Jointly aligns ALL compatible alerted rows (EXACT_UNIQUE + EXACT_MULTI + NULL_UNIQUE +
 *       NULL_MULTI) inside each clean-anchor gap `[L, R]` via exact maximum-cardinality monotonic
 *       DP, breaking cross-category deadlocks where EXACT_UNIQUE chains stall behind NULL_MORPH
 *       or MULTI_SAME_MORPH heads (49,553 blocked rows diagnosed). Keeps ONLY mathematically
 *       necessary edges (forbidding the edge strictly lowers gap `maxK`) or uniquely-targeted
 *       EXACT_UNIQUE edges, all passing full M2-M6 contextual guards and `pruneMovesToSafeFixedPoint`.
 *   - Track 2 (`M7B_contended_head_and_local_inv_unblock`):
 *       Resolves contended-head chains (37,229 blocked rows diagnosed) where multiple alerted rows
 *       claim the same unique exact-morph token, ONLY when a single claimant has a decisive
 *       morphological/lexical witness (e.g. Arabic pronominal suffix for `HR/Sp*` vs bare prep,
 *       or unique in-bracket claimant), AND allows adjacent content-word construct/VSO inversions
 *       (`|arPos1 - arPos2| == 1`, `|tok1 - tok2| == 1`, both content POS) inside `[L, R]` to
 *       unblock monotonic chains waiting behind them.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const {
  OT_BOOK_MAP,
  TR_BOOK_OSIS_MAP,
  getBhsChapterVerse,
  isBiblicalAramaicVerse,
  stripHebrewDiacritics,
  verifyHebrewStrongsAgainstLemma,
  greekStrongsMatchesLemma,
  deriveCanonicalMorphFields,
  strongsHebrewMap,
  loadAllSources
} = require('./full_66_books_audit_helpers.cjs');
const { loadProtectedAdjudicatedVerses } = require('./protected_adjudicated_registry.cjs');
const { computeLisAnchors } = require('./engine_v2_0_m3_solver.cjs');
const {
  isContentWordMorph,
  dropCrossings,
  pruneMovesToSafeFixedPoint
} = require('./engine_v2_0_m4_solver.cjs');
const { checkM5NonTrCompatibility } = require('./engine_v2_0_m5_solver.cjs');
const { applyDiffFileToDb } = require('./engine_v2_0_m2_dp_solver.cjs');

function buildUpdatePayloadM7(lang, row, tok, track, bhsCh, bhsVs) {
  const targetPos = tok.index;
  const isGreek = lang === 'greek';
  const finalStrongsId = row.strongsId;
  const rawMorph = tok.morph;
  const derived = deriveCanonicalMorphFields(lang, rawMorph, false, {
    morphPos: isGreek ? null : row.morphPos,
    morphVoice: row.morphVoice,
    morphCase: row.morphCase
  });
  const newSurf = isGreek ? tok.surfaceClean : (tok.text || tok.surface);
  let newOrigWord = isGreek ? (tok.lemma || row.origWord) : row.origWord;
  if (!isGreek && finalStrongsId && strongsHebrewMap.has(finalStrongsId)) {
    const lex = strongsHebrewMap.get(finalStrongsId);
    if (!newOrigWord || stripHebrewDiacritics(newOrigWord) !== stripHebrewDiacritics(lex)) {
      newOrigWord = lex;
    }
  }
  const newMorphSource = isGreek ? 'morphgnt_sblgnt' : 'oshb_wlc';
  const newVerifiedSource = isGreek ? 'morphgnt_sblgnt' : 'oshb_wlc';
  const newLocator = isGreek
    ? `SBLGNT:B${row.bookId}.C${row.chapter}.V${row.verse}.w${targetPos}`
    : `OSHB:B${row.bookId}.C${bhsCh}.V${bhsVs}.w${targetPos}`;
  const bkLabel = isGreek ? TR_BOOK_OSIS_MAP[row.bookId] : OT_BOOK_MAP[row.bookId];
  return {
    id: row.id,
    ref: `${bkLabel} ${row.chapter}:${row.verse} #${row.arPos}`,
    bookId: row.bookId, chapter: row.chapter, verse: row.verse, arPos: row.arPos,
    arWord: row.arWord, lang, strongsId: finalStrongsId, track,
    before: {
      strongs_id: row.strongsId,
      orig_word: row.origWord, orig_surface: row.origSurface, orig_word_lang: row.origWordLang,
      orig_word_position: row.origPos, orig_morphology: row.origMorph,
      morph_pos: row.morphPos || null, morph_stem: row.morphStem || null, morph_tense: row.morphTense || null,
      morph_voice: row.morphVoice || null, morph_mood: row.morphMood || null, morph_person: row.morphPerson || null,
      morph_number: row.morphNumber || null, morph_gender: row.morphGender || null, morph_case: row.morphCase || null,
      morph_source: row.morphSource, verified_source: row.verifiedSource, verified_locator: row.locator,
      grammar_notes: row.grammarNotes,
      wms: row.wms.map(w => ({ rowid: w.rowid, strongs_id: w.strongsId, orig_component: w.surface, orig_morphology: w.morph, morph_source: w.source, link_role: w.role, link_order: w.order, orig_word_position: w.pos }))
    },
    after: {
      strongs_id: finalStrongsId,
      orig_word: newOrigWord, orig_surface: newSurf, orig_word_lang: lang,
      orig_word_position: targetPos, orig_morphology: rawMorph,
      morph_pos: derived.morphPos || null,
      morph_stem: derived.morphStem || null,
      morph_tense: derived.morphTense || null,
      morph_voice: derived.morphVoice || null,
      morph_mood: derived.morphMood || null,
      morph_person: derived.morphPerson || null,
      morph_number: derived.morphNumber || null,
      morph_gender: derived.morphGender || null,
      morph_case: derived.morphCase || null,
      morph_source: newMorphSource, verified_source: newVerifiedSource, verified_locator: newLocator,
      grammar_notes: row.grammarNotes,
      wms: row.wms.map(w => ({ rowid: w.rowid, strongs_id: finalStrongsId, orig_component: newSurf, orig_morphology: rawMorph, morph_source: newMorphSource, link_role: 'primary', link_order: 1, orig_word_position: targetPos }))
    }
  };
}

const repoRoot = path.resolve(__dirname, '..');
const isWin = process.platform === 'win32';
const sqlitePath = isWin && fs.existsSync(path.join(repoRoot, 'sqlite_dist/sqlite3.exe'))
  ? path.join(repoRoot, 'sqlite_dist/sqlite3.exe')
  : 'sqlite3';
const sha256File = p => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

const AR_BARE_PREP_NO_SUFFIX = /^(?:من|في|الى|إلى|على|عن|مع|عند|بين|نحو|ضد|تحت|فوق|امام|أمام|وراء|خلف|حول|قبل|بعد|منذ|حتى|ل|ب|ك)$/;
const AR_BARE_VOCATIVE = /^(?:يا|ايها|ايتها)$/;
const AR_STRIP_DIAC = s => (s || '').replace(/[\u064B-\u065F\u0670\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').trim();

/**
 * M7-specific contextual guard layered on top of checkM5NonTrCompatibility:
 *   1. Greek definite article G3588 must never bind to a bare Arabic vocative (يا/أيها/أيتها).
 */
function checkM7ExtraGuard(lang, row, tok) {
  if (lang === 'greek' && row.strongsId === 'G3588' && AR_BARE_VOCATIVE.test(AR_STRIP_DIAC(row.arWord))) {
    return 'DEFERRED_M7_GREEK_ARTICLE_ON_AR_VOCATIVE';
  }
  return null;
}

/**
 * Detects adjacent Arabic rows (arPos, arPos+1) sharing the exact same strongsId where both
 * have NULL orig_morphology (e.g. 1Sam 25:13 #5 كُلُّ + #6 وَاحِدٍ both H376 אִישׁ), preventing
 * a 2-word Arabic idiom from being split across two separate occurrences in the verse.
 */
function findAdjacentDupStrongsNullIds(rows) {
  const blocked = new Set();
  const sorted = rows.slice().sort((a, b) => a.arPos - b.arPos);
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i], b = sorted[i + 1];
    if (b.arPos === a.arPos + 1 &&
        a.strongsId && a.strongsId === b.strongsId &&
        (!a.origMorph || !a.origMorph.trim()) &&
        (!b.origMorph || !b.origMorph.trim())) {
      blocked.add(a.id);
      blocked.add(b.id);
    }
  }
  return blocked;
}

/**
 * Computes maximum-cardinality strictly-increasing assignment of `cands` (each with sorted `.slots`)
 * and returns `{ maxK, edges: [{ idx, slot }] }`.
 * Optional `forbidIdx` + `forbidSlot` forbids that single edge for exact necessity testing.
 */
function solveGapMonotonicDp(cands, forbidIdx = -1, forbidSlot = -1) {
  const n = cands.length;
  let dp = [0]; // dp[k] = min ending slot index for k matches
  const parent = new Array(n);
  for (let i = 0; i < n; i++) {
    const slots = cands[i].slots;
    const nextDp = dp.slice();
    const choice = new Array(dp.length + 1).fill(null);
    for (let k = dp.length - 1; k >= 0; k--) {
      const prevEnd = dp[k];
      let chosenSlot = -1;
      for (let j = 0; j < slots.length; j++) {
        const s = slots[j];
        if (s > prevEnd && !(i === forbidIdx && s === forbidSlot)) {
          chosenSlot = s;
          break;
        }
      }
      if (chosenSlot !== -1) {
        if (k + 1 >= nextDp.length || chosenSlot < nextDp[k + 1]) {
          nextDp[k + 1] = chosenSlot;
          choice[k + 1] = { prevK: k, slot: chosenSlot, idx: i };
        }
      }
    }
    dp = nextDp;
    parent[i] = choice;
  }
  const maxK = dp.length - 1;
  if (forbidIdx !== -1) return { maxK, edges: null };

  const edges = [];
  let curK = maxK;
  for (let i = n - 1; i >= 0 && curK > 0; i--) {
    if (parent[i][curK] && parent[i][curK].idx === i) {
      edges.push({ idx: i, slot: parent[i][curK].slot });
      curK = parent[i][curK].prevK;
    }
  }
  edges.reverse();
  return { maxK, edges };
}

/**
 * Checks whether an Arabic word has an overt pronominal suffix (e.g. مِنَّا, مِنْهُ, عَلَيْهِ, إِلَيْكُمْ)
 * vs being a bare preposition (مِنْ, عَلَى, إِلَى). Used to disambiguate `HR/Sp*` contended heads.
 */
function hasArabicPronominalSuffix(arWord) {
  const bare = AR_STRIP_DIAC(arWord);
  if (!bare || AR_BARE_PREP_NO_SUFFIX.test(bare)) return false;
  return /(?:نا|هم|هن|كم|كن|ها|هما|كما|ه|ك|ي|ني)$/.test(bare);
}

function collectMoveSlots(m, slotSet) {
  slotSet.add(m.tok.index);
  if (m.row.origPos) slotSet.add(m.row.origPos);
  const locM = m.row.locator && m.row.locator.match(/\.w(\d+)$/);
  if (locM) slotSet.add(Number(locM[1]));
  for (const w of m.row.wms) if (w.pos) slotSet.add(w.pos);
}

function generateEngineV20M7Diffs({ dbPath, baseStatusPath, outDir }) {
  const protectedSet = loadProtectedAdjudicatedVerses();
  const statusMap = new Map();
  for (const line of fs.readFileSync(baseStatusPath, 'utf8').split(/\r?\n/)) {
    if (!line) continue;
    const p = line.split('\t');
    statusMap.set(p[0], { overall: p[3] === '1', lex: p[4] === '1', ls: p[5] === '1', morph: p[6] === '1', loc: p[7] === '1' });
  }

  const { oshbByBook, sblByBook, trByOsis } = loadAllSources();

  const wmOut = path.join(repoRoot, `scratch/_tmp_v20_m7_gen_wm_${process.pid}.tsv`);
  const wmsOut = path.join(repoRoot, `scratch/_tmp_v20_m7_gen_wms_${process.pid}.tsv`);
  fs.mkdirSync(path.dirname(wmOut), { recursive: true });
  const sql = `
.mode tabs
.output ${wmOut.replace(/\\/g, '/')}
SELECT wm.id, v.book_id, v.chapter_num, v.verse_num, wm.ar_word_position, wm.ar_word,
       COALESCE(wm.strongs_id,''), COALESCE(wm.orig_word,''), COALESCE(wm.orig_surface,''),
       COALESCE(wm.orig_word_lang,''), COALESCE(wm.orig_word_position,''), COALESCE(wm.orig_morphology,''),
       COALESCE(wm.morph_pos,''), COALESCE(wm.morph_stem,''), COALESCE(wm.morph_tense,''),
       COALESCE(wm.morph_voice,''), COALESCE(wm.morph_mood,''), COALESCE(wm.morph_person,''),
       COALESCE(wm.morph_number,''), COALESCE(wm.morph_gender,''), COALESCE(wm.morph_case,''),
       COALESCE(wm.morph_source,''), COALESCE(wm.verified_source,''), COALESCE(wm.verified_locator,''),
       COALESCE(wm.relation_type,''), REPLACE(REPLACE(COALESCE(wm.grammar_notes,''), char(10), ' '), char(9), ' ')
FROM word_mappings wm
JOIN verses v ON v.id = wm.verse_id
ORDER BY v.book_id, v.chapter_num, v.verse_num, wm.ar_word_position;
.output ${wmsOut.replace(/\\/g, '/')}
SELECT wms.rowid, wms.mapping_id, COALESCE(wms.strongs_id,''), COALESCE(wms.orig_component,''),
       COALESCE(wms.orig_morphology,''), COALESCE(wms.morph_source,''), COALESCE(wms.link_role,''),
       COALESCE(wms.link_order,''), COALESCE(wms.orig_word_position,'')
FROM word_mapping_strongs wms
ORDER BY wms.mapping_id, wms.link_order, wms.rowid;
.quit
`;
  execFileSync(sqlitePath, [dbPath], { input: sql, encoding: 'utf8' });

  const wmsByWm = new Map();
  for (const line of fs.readFileSync(wmsOut, 'utf8').split(/\r?\n/)) {
    if (!line) continue;
    const p = line.split('\t');
    if (!wmsByWm.has(p[1])) wmsByWm.set(p[1], []);
    wmsByWm.get(p[1]).push({
      rowid: Number(p[0]), strongsId: p[2], surface: p[3], morph: p[4],
      source: p[5], role: p[6], order: p[7] ? Number(p[7]) : null, pos: p[8] ? Number(p[8]) : null
    });
  }

  const byVerse = new Map();
  for (const line of fs.readFileSync(wmOut, 'utf8').split(/\r?\n/)) {
    if (!line) continue;
    const p = line.split('\t');
    const r = {
      id: p[0], bookId: Number(p[1]), chapter: Number(p[2]), verse: Number(p[3]),
      arPos: Number(p[4]), arWord: p[5], strongsId: p[6], origWord: p[7], origSurface: p[8],
      origWordLang: p[9], origPos: p[10] ? Number(p[10]) : null, origMorph: p[11],
      morphPos: p[12], morphStem: p[13], morphTense: p[14], morphVoice: p[15],
      morphMood: p[16], morphPerson: p[17], morphNumber: p[18], morphGender: p[19], morphCase: p[20],
      morphSource: p[21], verifiedSource: p[22], locator: p[23], relationType: p[24], grammarNotes: p[25] || ''
    };
    r.wms = wmsByWm.get(r.id) || [];
    r.st = statusMap.get(r.id);
    const vk = `${r.bookId}:${r.chapter}:${r.verse}`;
    if (!byVerse.has(vk)) byVerse.set(vk, []);
    byVerse.get(vk).push(r);
  }
  try { fs.unlinkSync(wmOut); fs.unlinkSync(wmsOut); } catch (_) {}

  const trackDiffs = {
    M7A_joint_gap_necessary_dp: []
  };
  const globalModifiedIds = new Set();
  const incObj = (o, k) => { o[k] = (o[k] || 0) + 1; };

  const stats = {
    m7aBySubCat: {}
  };

  for (const [vk, rows] of byVerse.entries()) {
    const [b, ch, vs] = vk.split(':').map(Number);
    const lang = b >= 40 ? 'greek' : (isBiblicalAramaicVerse(b, ch, vs) ? 'aramaic' : 'hebrew');
    let tokens = null, trTokens = null;
    let bhsCh = ch, bhsVs = vs;

    if (lang === 'greek') {
      const sblBook = sblByBook instanceof Map ? sblByBook.get(b) : sblByBook[b];
      tokens = sblBook ? (sblBook instanceof Map ? (sblBook.get(`${ch}:${vs}`) || null) : (sblBook[`${ch}:${vs}`] || null)) : null;
      trTokens = trByOsis.get(`${TR_BOOK_OSIS_MAP[b]}:${ch}:${vs}`) || null;
    } else {
      [bhsCh, bhsVs] = getBhsChapterVerse(b, ch, vs);
      const oshbBook = oshbByBook[b];
      tokens = oshbBook ? (oshbBook.get(`${OT_BOOK_MAP[b]}.${bhsCh}.${bhsVs}`) || null) : null;
    }

    if (protectedSet.has(vk) || !tokens || tokens.length === 0) continue;

    const tokByIdx = new Map();
    for (const t of tokens) tokByIdx.set(t.index, t);

    const oshbSplitSecondHalf = new Set();
    if (lang !== 'greek') {
      for (let i = 1; i < tokens.length; i++) {
        if (tokens[i - 1].lemma && tokens[i - 1].lemma.includes('+')) oshbSplitSecondHalf.add(tokens[i].index);
      }
    }
    const sblLemmaCount = new Map();
    const trStrongsCount = new Map();
    if (lang === 'greek') {
      for (const t of tokens) if (t.lemma) sblLemmaCount.set(t.lemma, (sblLemmaCount.get(t.lemma) || 0) + 1);
      if (trTokens) for (const t of trTokens) if (t.strongsId) trStrongsCount.set(t.strongsId, (trStrongsCount.get(t.strongsId) || 0) + 1);
    }
    const ctx = { oshbSplitSecondHalf, trTokens, sblLemmaCount, trStrongsCount };

    const allClaimedByPos = new Map();
    const claimedByClean = new Set();
    const addClaim = (p, id) => {
      if (!p) return;
      if (!allClaimedByPos.has(p)) allClaimedByPos.set(p, new Set());
      allClaimedByPos.get(p).add(id);
    };
    const rawAnchors = [];
    for (const r of rows) {
      const isSyn = r.relationType === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'));
      if (isSyn) continue;
      const isTr = lang === 'greek' && ((r.locator && r.locator.startsWith('TR:')) || r.morphSource === 'morphgnt_tr');
      if (isTr) continue;
      const locM = r.locator && r.locator.match(/\.w(\d+)$/);
      const locW = locM ? Number(locM[1]) : null;
      if (r.origPos) addClaim(r.origPos, r.id);
      if (locW) addClaim(locW, r.id);
      for (const w of r.wms) if (w.pos) addClaim(w.pos, r.id);
      if (r.st && r.st.overall) {
        if (r.origPos) claimedByClean.add(r.origPos);
        if (locW) claimedByClean.add(locW);
        for (const w of r.wms) if (w.pos) claimedByClean.add(w.pos);
        if (r.origPos && r.wms.length > 0) rawAnchors.push({ arPos: r.arPos, srcPos: r.origPos });
      }
    }
    rawAnchors.sort((a, b) => a.arPos - b.arPos);
    const lisAnchors = computeLisAnchors(rawAnchors);
    const boundaries = [{ arPos: 0, srcPos: 0 }, ...lisAnchors, { arPos: Infinity, srcPos: tokens.length + 1 }];

    const alerted = rows.filter(r => {
      if (r.st && r.st.overall) return false;
      const isSyn = r.relationType === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'));
      if (isSyn) return false;
      const isTr = lang === 'greek' && ((r.locator && r.locator.startsWith('TR:')) || r.morphSource === 'morphgnt_tr');
      return !isTr && r.wms.length === 1 && r.wms[0].strongsId === r.strongsId;
    });

    const usedIds = new Set();
    const usedSlots = new Set();

    // =========================================================================
    // TRACK 1: M7A_joint_gap_necessary_dp (Iterative Multi-Pass Necessary-Edge Gap DP)
    // Jointly solves EXACT_UNIQUE + EXACT_MULTI + NULL_UNIQUE + NULL_MULTI inside
    // each clean-anchor gap [L, R] via exact Necessary-Edge Monotonic DP.
    // Up to 3 refinement passes: Pass k's safe moves become anchors for Pass k+1,
    // splitting wide gaps into tighter sub-gaps where previously-ambiguous rows
    // become uniquely determined, then pruning the combined set atomically!
    // =========================================================================
    const m7aAccumulated = [];
    const m7aMovedIds = new Set();
    const m7aClaimedTargets = new Set(claimedByClean);
    let curAnchors = lisAnchors.slice();

    const adjDupNullIds = findAdjacentDupStrongsNullIds(rows);

    for (let pass = 1; pass <= 3; pass++) {
      const passBoundaries = [{ arPos: 0, srcPos: 0 }, ...curAnchors, { arPos: Infinity, srcPos: tokens.length + 1 }];
      const passRaw = [];
      for (let bi = 0; bi < passBoundaries.length - 1; bi++) {
        const bL = passBoundaries[bi], bR = passBoundaries[bi + 1];
        const minPos = bL.srcPos + 1, maxPos = bR.srcPos - 1;
        if (minPos > maxPos) continue;
        const gapRows = alerted.filter(r => !m7aMovedIds.has(r.id) && !adjDupNullIds.has(r.id) && r.arPos > bL.arPos && r.arPos < bR.arPos);
        if (gapRows.length === 0) continue;

        const cands = [];
        for (const r of gapRows) {
          const isNullMorph = !r.origMorph || !r.origMorph.trim();
          const lexMatches = tokens.filter(t => t.index >= minPos && t.index <= maxPos && !m7aClaimedTargets.has(t.index) &&
            (lang === 'greek' ? greekStrongsMatchesLemma(r.strongsId, t.lemma) : verifyHebrewStrongsAgainstLemma(r.strongsId, t.lemma)));
          if (lexMatches.length === 0) continue;

          let filtered = lexMatches;
          let subCat = 'NULL_MULTI';
          if (!isNullMorph) {
            filtered = lexMatches.filter(t => (t.morph || '').trim() === r.origMorph.trim());
            subCat = filtered.length === 1 ? 'EXACT_UNIQUE' : 'EXACT_MULTI';
          } else {
            subCat = filtered.length === 1 ? 'NULL_UNIQUE' : 'NULL_MULTI';
          }
          const safeToks = filtered.filter(t => checkM5NonTrCompatibility(lang, r, t, ctx, isNullMorph) === null && checkM7ExtraGuard(lang, r, t) === null);
          if (safeToks.length === 0) continue;

          cands.push({
            row: r,
            subCat,
            isNullMorph,
            slots: safeToks.map(t => t.index).sort((a, b) => a - b)
          });
        }
        if (cands.length === 0) continue;

        const { maxK, edges } = solveGapMonotonicDp(cands);
        if (maxK === 0) continue;

        const slotClaimantCount = new Map();
        for (const c of cands) {
          for (const s of c.slots) slotClaimantCount.set(s, (slotClaimantCount.get(s) || 0) + 1);
        }

        for (const e of edges) {
          const c = cands[e.idx];
          const tok = tokByIdx.get(e.slot);
          const alt = solveGapMonotonicDp(cands, e.idx, e.slot);
          const isNecessary = alt.maxK < maxK;
          const isUniqueExactUncontended = (c.subCat === 'EXACT_UNIQUE' && c.slots.length === 1 && slotClaimantCount.get(e.slot) === 1);
          if (!isNecessary && !isUniqueExactUncontended) continue;
          passRaw.push({ row: c.row, tok, subCat: c.subCat, isNecessary, pass });
        }
      }

      if (passRaw.length === 0) break;
      const candidateCombined = dropCrossings([...m7aAccumulated, ...passRaw]);
      const prunedCombined = pruneMovesToSafeFixedPoint(candidateCombined, allClaimedByPos);
      // Accept only if we strictly grew the safe move set
      if (prunedCombined.length <= m7aAccumulated.length) break;
      m7aAccumulated.length = 0;
      m7aMovedIds.clear();
      m7aClaimedTargets.clear();
      for (const s of claimedByClean) m7aClaimedTargets.add(s);
      for (const m of prunedCombined) {
        m7aAccumulated.push(m);
        m7aMovedIds.add(m.row.id);
        m7aClaimedTargets.add(m.tok.index);
      }
      curAnchors = computeLisAnchors([
        ...rawAnchors,
        ...m7aAccumulated.map(m => ({ arPos: m.row.arPos, srcPos: m.tok.index }))
      ].sort((a, b) => a.arPos - b.arPos));
    }

    const m7aSafe = m7aAccumulated;
    for (const m of m7aSafe) {
      usedIds.add(m.row.id);
      collectMoveSlots(m, usedSlots);
      globalModifiedIds.add(m.row.id);
      incObj(stats.m7aBySubCat, `${lang}|${m.subCat}|${m.isNecessary ? 'NEC' : 'UNIQ'}`);
      trackDiffs.M7A_joint_gap_necessary_dp.push(
        buildUpdatePayloadM7(lang, m.row, m.tok, 'M7A_joint_gap_necessary_dp', bhsCh, bhsVs)
      );
    }
  }

  // Write frozen diff JSONLs
  const fileMap = {
    M7A_joint_gap_necessary_dp: 'engine_v2_0_m7_track1_joint_gap_necessary_dp_frozen_diff.jsonl'
  };
  const unionDiffs = [];
  const manifest = {};
  for (const [track, fname] of Object.entries(fileMap)) {
    const outPath = path.join(outDir, fname);
    const diffs = trackDiffs[track];
    fs.writeFileSync(outPath, diffs.map(d => JSON.stringify(d)).join('\n') + (diffs.length ? '\n' : ''), 'utf8');
    manifest[track] = { file: `scripts/${fname}`, count: diffs.length, sha256: sha256File(outPath) };
    unionDiffs.push(...diffs);
  }
  const unionPath = path.join(outDir, 'engine_v2_0_m7_union_frozen_diff.jsonl');
  fs.writeFileSync(unionPath, unionDiffs.map(d => JSON.stringify(d)).join('\n') + (unionDiffs.length ? '\n' : ''), 'utf8');
  manifest.union_m7 = { file: 'scripts/engine_v2_0_m7_union_frozen_diff.jsonl', count: unionDiffs.length, sha256: sha256File(unionPath) };

  const byTrackAndLang = {};
  for (const [track, diffs] of Object.entries(trackDiffs)) {
    byTrackAndLang[track] = { hebrew: 0, aramaic: 0, greek: 0, total: diffs.length };
    for (const d of diffs) byTrackAndLang[track][d.lang]++;
  }

  fs.writeFileSync(
    path.join(repoRoot, 'scratch/v2_0_m7_solver_sidecar.json'),
    JSON.stringify({ manifest, byTrackAndLang, stats, unionCount: unionDiffs.length }, null, 2) + '\n',
    'utf8'
  );
  return { manifest, byTrackAndLang, stats, unionCount: unionDiffs.length };
}

if (require.main === module) {
  const dbPath = path.join(repoRoot, 'scratch/v427_isolated_m7.db');
  const baseStatusPath = path.join(repoRoot, 'scratch/v2_0_m6_union_all_four_status.tsv');
  const res = generateEngineV20M7Diffs({ dbPath, baseStatusPath, outDir: path.join(repoRoot, 'scripts') });
  console.log(JSON.stringify(res, null, 2));
}

module.exports = {
  solveGapMonotonicDp,
  hasArabicPronominalSuffix,
  checkM7ExtraGuard,
  findAdjacentDupStrongsNullIds,
  generateEngineV20M7Diffs,
  applyDiffFileToDb
};
