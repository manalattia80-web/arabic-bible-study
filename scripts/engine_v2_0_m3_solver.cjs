/**
 * engine_v2_0_m3_solver.cjs
 *
 * Engine v2.0 — Milestone 3 (Ordered Monotonic TR DP + Joint-Verse & LIS-Anchor Expanded DP)
 *
 * Built on accredited v1.0.423+423 (`492ddf59fe780e2760201c9d85d9dc7796b90ca3`,
 * DB SHA-256 `208ea0275c5c0fa5037a0830a0f0062c44d4f72a58fec9cd4d0d08ac0448ba78`).
 * Strictly inside `scripts/` ONLY — NO edits to `mobile/**` or `.github/**`, NO APK build.
 *
 * Four Pairwise-Disjoint, 100% Standalone Tracks:
 *   - M3A_tr_monotonic_dp_and_chain:
 *       Ordered Monotonic DP & atomic chain unblock for remaining solvable Scrivener TR rows
 *       (UNIQUE_STRONGS_DEFERRED_BY_GUARDS_OR_OCC + STRONGS_MULTI_MATCHES_IN_TR),
 *       keeping STRONGS_0_MATCHES_IN_TR deferred, preserving 100% of grammar_notes,
 *       with all M1 contextual guards + anti-SBLGNT-mixing active.
 *   - M3B_joint_verse_dp_unblock:
 *       Whole-verse joint multi-bracket occupancy resolution (fixed-point pruning) unlocking
 *       strictly monotonic DP brackets that were mutually blocked in M2.
 *   - M3C_lis_anchor_relaxed_clean_dp:
 *       True Longest Increasing Subsequence (LIS) of clean anchors, allowing non-monotonic
 *       clean rows inside a bracket to remain completely untouched (excluded from bracketRows
 *       and bracketToks) while solving the remaining alerted rows via exact unique monotonic DP.
 *   - M3D_necessary_edges_dp:
 *       Forward × Backward DP extracting mathematically necessary edges (appearing in 100% of
 *       all valid monotonic full matchings when totalWays > 1) with strict whole-verse occupancy.
 *
 * Also computes an exact Pareto breakdown of ALL remaining alerted rows outside TR:
 * (`remainingNonTrDeferralBreakdown`) plus `remainingTrDiagnostic`.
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
  normGreekWord,
  normGreekPolytonicFold,
  verifyHebrewStrongsAgainstLemma,
  greekStrongsMatchesLemma,
  deriveCanonicalMorphFields,
  strongsHebrewMap,
  loadAllSources
} = require('./full_66_books_audit_helpers.cjs');
const { loadProtectedAdjudicatedVerses } = require('./protected_adjudicated_registry.cjs');
const {
  validateTrContextualGuards,
  deriveTrColumns,
  stripGreekTrailingPunct
} = require('./engine_v2_0_m1_tr_solver.cjs');
const {
  checkDpTokenCompatibility,
  solveBracketMonotonicDp,
  applyDiffFileToDb
} = require('./engine_v2_0_m2_dp_solver.cjs');

const repoRoot = path.resolve(__dirname, '..');
const isWin = process.platform === 'win32';
const sqlitePath = isWin && fs.existsSync(path.join(repoRoot, 'sqlite_dist/sqlite3.exe'))
  ? path.join(repoRoot, 'sqlite_dist/sqlite3.exe')
  : 'sqlite3';
const sha256File = p => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

/**
 * Exact Longest Increasing Subsequence (LIS) on `anchors` (already sorted by arPos)
 * ordered strictly increasing by `srcPos`.
 */
function computeLisAnchors(anchors) {
  const n = anchors.length;
  if (n <= 1) return anchors.slice();
  const dp = new Array(n).fill(1);
  const prev = new Array(n).fill(-1);
  let bestIdx = 0;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < i; j++) {
      if (anchors[j].srcPos < anchors[i].srcPos && dp[j] + 1 > dp[i]) {
        dp[i] = dp[j] + 1;
        prev[i] = j;
      }
    }
    if (dp[i] > dp[bestIdx]) bestIdx = i;
  }
  const out = [];
  for (let cur = bestIdx; cur !== -1; cur = prev[cur]) out.push(anchors[cur]);
  out.reverse();
  return out;
}

/**
 * Check TR token compatibility for M3A Ordered Monotonic TR DP.
 */
function checkTrDpCompatibility(row, trTok, ctx) {
  if (!row.strongsId || !trTok.strongsId || row.strongsId !== trTok.strongsId) return 'DEFERRED_TR_STRONGS_MISMATCH';
  const trSurfNorm = normGreekWord(trTok.surface);
  if (ctx.cleanSblClaimsSameLemmaSet && ctx.cleanSblClaimsSameLemmaSet.has(row.strongsId)) {
    return 'DEFERRED_TR_CONTESTED_SBL_LEMMA';
  }
  if (ctx.trSurfaceCount && ctx.trSurfaceCount.get(trSurfNorm) === 1 && ctx.cleanSblNormSurfaces && ctx.cleanSblNormSurfaces.has(trSurfNorm)) {
    return 'DEFERRED_TR_CONTESTED_SBL_SURFACE';
  }
  const surfExact = Boolean(row.origSurface && normGreekWord(row.origSurface) === trSurfNorm);
  const isLemmaInSurf = Boolean(
    row.origSurface && (
      (row.origWord && normGreekPolytonicFold(row.origSurface) === normGreekPolytonicFold(row.origWord)) ||
      (trTok.lemma && normGreekPolytonicFold(row.origSurface) === normGreekPolytonicFold(trTok.lemma))
    )
  );
  if (!surfExact && !isLemmaInSurf) return 'DEFERRED_TR_DIFF_SURF_NOT_LEMMA';
  const mode = (row.origPos === trTok.index) ? 'M1A' : (surfExact ? 'M1B' : 'M1C');
  const gErr = validateTrContextualGuards(row, trTok, mode);
  if (gErr) return gErr;
  return null;
}

/**
 * Solve a TR bracket using exact Monotonic Counting DP (accepts ONLY when totalWays === 1).
 */
function solveTrBracketMonotonicDp(bracketRows, bracketToks, ctx) {
  const m = bracketRows.length;
  const n = bracketToks.length;
  if (m === 0 || n < m || m > 20 || n > 40) return { status: 'DEFERRED_TR_BRACKET_SIZE', totalWays: 0 };

  const compat = Array.from({ length: m }, (_, i) =>
    Array.from({ length: n }, (_, j) => checkTrDpCompatibility(bracketRows[i], bracketToks[j], ctx) === null)
  );

  const fwd = Array.from({ length: m }, () => new Array(n).fill(0));
  for (let j = 0; j < n; j++) fwd[0][j] = compat[0][j] ? 1 : 0;
  for (let i = 1; i < m; i++) {
    let pref = 0;
    for (let j = 0; j < n; j++) {
      if (compat[i][j]) fwd[i][j] = Math.min(pref, 1000000);
      pref = Math.min(pref + fwd[i - 1][j], 1000000);
    }
  }
  let totalWays = 0;
  for (let j = 0; j < n; j++) totalWays = Math.min(totalWays + fwd[m - 1][j], 1000000);

  if (totalWays === 0) return { status: 'DEFERRED_TR_DP_NO_MATCH', totalWays: 0 };
  if (totalWays > 1) return { status: 'DEFERRED_TR_DP_AMBIGUOUS', totalWays };

  const assignment = new Array(m);
  let curJ = -1;
  for (let j = 0; j < n; j++) if (fwd[m - 1][j] === 1) { curJ = j; break; }
  assignment[m - 1] = { row: bracketRows[m - 1], tok: bracketToks[curJ] };
  for (let i = m - 2; i >= 0; i--) {
    let prevJ = -1;
    for (let j = 0; j < curJ; j++) if (fwd[i][j] === 1) { prevJ = j; break; }
    assignment[i] = { row: bracketRows[i], tok: bracketToks[prevJ] };
    curJ = prevJ;
  }

  // Adjacent same-Strongs split-across-clause guard
  for (let i = 0; i < assignment.length - 1; i++) {
    const a = assignment[i], b = assignment[i + 1];
    if (a.row.strongsId === b.row.strongsId && b.row.arPos === a.row.arPos + 1 && (b.tok.index - a.tok.index) > 2) {
      return { status: 'DEFERRED_TR_ADJACENT_SAME_STRONGS_SPLIT', totalWays: 1 };
    }
  }

  return { status: 'SOLVED_UNIQUE', totalWays: 1, assignment };
}

const AR_PREP_FOR_G3588_BAN = /^(في|من|علي|الي|عن|مع|عند|بين|فوق|تحت)(ه|ها|هم|هن|ك|كم|كن|نا|ي)?$/;

function checkM3NonTrCompatibility(lang, row, tok, ctx) {
  if (lang === 'greek' && (row.strongsId === 'G3588' || (tok.morph && tok.morph.startsWith('RA')))) {
    const arBare = (row.arWord || '').replace(/[\u064B-\u065F\u0670\u06D6-\u06ED]/g, '').replace(/[إأآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/[^\u0621-\u064A]/g, '');
    if (AR_PREP_FOR_G3588_BAN.test(arBare)) return 'DEFERRED_M3_GREEK_ARTICLE_ON_AR_PREP';
  }
  return checkDpTokenCompatibility(lang, row, tok, ctx);
}

/**
 * Forward × Backward DP to extract strictly necessary edges (appearing in 100% of all valid
 * monotonic full matchings when totalWays > 1).
 */
function solveBracketNecessaryEdgesDp(lang, bracketRows, bracketToks, ctx) {
  const m = bracketRows.length;
  const n = bracketToks.length;
  if (m === 0 || n < m || m > 25 || n > 40) return { status: 'DEFERRED_SIZE', edges: [] };

  const compat = Array.from({ length: m }, (_, i) =>
    Array.from({ length: n }, (_, j) => checkM3NonTrCompatibility(lang, bracketRows[i], bracketToks[j], ctx) === null)
  );

  const fwd = Array.from({ length: m }, () => new Array(n).fill(0));
  for (let j = 0; j < n; j++) fwd[0][j] = compat[0][j] ? 1 : 0;
  for (let i = 1; i < m; i++) {
    let pref = 0;
    for (let j = 0; j < n; j++) {
      if (compat[i][j]) fwd[i][j] = Math.min(pref, 1000000);
      pref = Math.min(pref + fwd[i - 1][j], 1000000);
    }
  }
  let totalWays = 0;
  for (let j = 0; j < n; j++) totalWays = Math.min(totalWays + fwd[m - 1][j], 1000000);
  if (totalWays <= 1 || totalWays >= 1000000) return { status: 'NOT_MULTI_WAY', edges: [] };

  const bwd = Array.from({ length: m }, () => new Array(n).fill(0));
  for (let j = 0; j < n; j++) bwd[m - 1][j] = compat[m - 1][j] ? 1 : 0;
  for (let i = m - 2; i >= 0; i--) {
    let suff = 0;
    for (let j = n - 1; j >= 0; j--) {
      if (compat[i][j]) bwd[i][j] = Math.min(suff, 1000000);
      suff = Math.min(suff + bwd[i + 1][j], 1000000);
    }
  }

  const edges = [];
  for (let i = 0; i < m; i++) {
    for (let j = 0; j < n; j++) {
      if (fwd[i][j] > 0 && bwd[i][j] > 0 && fwd[i][j] * bwd[i][j] === totalWays) {
        edges.push({ row: bracketRows[i], tok: bracketToks[j] });
        break;
      }
    }
  }
  return { status: edges.length > 0 ? 'SOLVED_NECESSARY' : 'NO_NECESSARY_EDGES', totalWays, edges };
}

function buildTrUpdatePayloadM3(row, trTok, track) {
  const trPos = trTok.index;
  const stripped = stripGreekTrailingPunct(trTok.surface);
  const cleanSurf = (stripped && normGreekWord(stripped) === normGreekWord(trTok.surface)) ? stripped : trTok.surface;
  const derived = deriveTrColumns(trTok.grammar, row.morphPos, row.morphVoice);
  const newOrigWord = (row.origWord && trTok.lemma && normGreekPolytonicFold(row.origWord) === normGreekPolytonicFold(trTok.lemma))
    ? row.origWord : (trTok.lemma || row.origWord);
  const newLocator = `TR:B${row.bookId}.C${row.chapter}.V${row.verse}.w${trPos}`;
  const newVerifiedSource = (row.verifiedSource && row.verifiedSource.trim() && row.verifiedSource !== 'morphgnt_sblgnt')
    ? row.verifiedSource : 'scrivener_tr';
  return {
    id: row.id,
    ref: `${TR_BOOK_OSIS_MAP[row.bookId]} ${row.chapter}:${row.verse} #${row.arPos}`,
    bookId: row.bookId, chapter: row.chapter, verse: row.verse, arPos: row.arPos,
    arWord: row.arWord, lang: 'greek', strongsId: row.strongsId, track,
    before: {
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
      orig_word: newOrigWord, orig_surface: cleanSurf, orig_word_lang: 'greek',
      orig_word_position: trPos, orig_morphology: trTok.grammar,
      ...derived,
      morph_source: 'morphgnt_tr', verified_source: newVerifiedSource, verified_locator: newLocator,
      grammar_notes: row.grammarNotes,
      wms: row.wms.map(w => ({ rowid: w.rowid, strongs_id: w.strongsId, orig_component: cleanSurf, orig_morphology: trTok.grammar, morph_source: 'morphgnt_tr', link_role: 'primary', link_order: 1, orig_word_position: trPos }))
    }
  };
}

function buildNonTrUpdatePayloadM3(lang, row, tok, track, bhsCh, bhsVs) {
  const targetPos = tok.index;
  const isGreek = lang === 'greek';
  const rawMorph = tok.morph;
  const derived = deriveCanonicalMorphFields(lang, rawMorph, false, {
    morphPos: isGreek ? null : row.morphPos,
    morphVoice: row.morphVoice,
    morphCase: row.morphCase
  });
  const newSurf = isGreek ? tok.surfaceClean : (tok.text || tok.surface);
  let newOrigWord = isGreek ? (tok.lemma || row.origWord) : row.origWord;
  if (!isGreek && row.strongsId && strongsHebrewMap.has(row.strongsId)) {
    const lex = strongsHebrewMap.get(row.strongsId);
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
    arWord: row.arWord, lang, strongsId: row.strongsId, track,
    before: {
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
      orig_word: newOrigWord, orig_surface: newSurf, orig_word_lang: lang,
      orig_word_position: targetPos, orig_morphology: rawMorph,
      morph_pos: derived.morphPos, morph_stem: derived.morphStem, morph_tense: derived.morphTense,
      morph_voice: derived.morphVoice, morph_mood: derived.morphMood, morph_person: derived.morphPerson,
      morph_number: derived.morphNumber, morph_gender: derived.morphGender, morph_case: derived.morphCase,
      morph_source: newMorphSource, verified_source: newVerifiedSource, verified_locator: newLocator,
      grammar_notes: row.grammarNotes,
      wms: row.wms.map(w => ({ rowid: w.rowid, strongs_id: w.strongsId, orig_component: newSurf, orig_morphology: rawMorph, morph_source: newMorphSource, link_role: 'primary', link_order: 1, orig_word_position: targetPos }))
    }
  };
}

/**
 * Fixed-point pruning of a list of atomic move groups (each group = Array<{row, tok}>)
 * against a verse-wide occupancy map `allClaimedByPos` (pos -> Set<row.id>).
 * Guarantees:
 *   1. No target pos is claimed by any unmoved row outside the surviving set.
 *   2. No two surviving moves target the same pos.
 *   3. No vacated old pos is shared with an unmoved row outside the surviving set (unmodifiedNeighborsChanged = 0).
 */
function pruneAtomicGroupsToSafeFixedPoint(groups, allClaimedByPos) {
  let active = groups.slice();
  let changed = true;
  while (changed && active.length > 0) {
    changed = false;
    const activeIds = new Set();
    const targetCounts = new Map();
    for (const g of active) {
      for (const m of g.moves) {
        activeIds.add(m.row.id);
        targetCounts.set(m.tok.index, (targetCounts.get(m.tok.index) || 0) + 1);
      }
    }
    const next = [];
    for (const g of active) {
      let ok = true;
      for (const m of g.moves) {
        const tPos = m.tok.index;
        if ((targetCounts.get(tPos) || 0) > 1) { ok = false; break; }
        const claimers = allClaimedByPos.get(tPos);
        if (claimers) {
          for (const cid of claimers) if (!activeIds.has(cid)) { ok = false; break; }
        }
        if (!ok) break;
        if (m.row.origPos && m.row.origPos !== tPos) {
          const oldClaimers = allClaimedByPos.get(m.row.origPos);
          if (oldClaimers) {
            for (const cid of oldClaimers) if (!activeIds.has(cid)) { ok = false; break; }
          }
        }
        if (!ok) break;
      }
      if (ok) next.push(g);
      else changed = true;
    }
    active = next;
  }
  return active;
}

function generateEngineV20M3Diffs({ dbPath, baseStatusPath, outDir }) {
  const protectedSet = loadProtectedAdjudicatedVerses();
  const statusMap = new Map();
  for (const line of fs.readFileSync(baseStatusPath, 'utf8').split(/\r?\n/)) {
    if (!line) continue;
    const p = line.split('\t');
    statusMap.set(p[0], { overall: p[3] === '1', lex: p[4] === '1', ls: p[5] === '1', morph: p[6] === '1', loc: p[7] === '1' });
  }

  const { oshbByBook, sblByBook, trByOsis } = loadAllSources();

  const wmOut = path.join(repoRoot, `scratch/_tmp_v20_m3_gen_wm_${process.pid}.tsv`);
  const wmsOut = path.join(repoRoot, `scratch/_tmp_v20_m3_gen_wms_${process.pid}.tsv`);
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
    M3A_tr_monotonic_dp_and_chain: [],
    M3B_joint_verse_dp_unblock: [],
    M3C_lis_anchor_relaxed_clean_dp: [],
    M3D_necessary_edges_dp: []
  };
  const globalModifiedIds = new Set();

  // Pareto breakdown of ALL remaining alerted rows outside TR (computed AFTER M3 selection!)
  const remainingTrAfterM3 = { totalRemainingTrAlerted: 0, byCategory: {} };
  const remainingNonTrPareto = {
    totalRemainingNonTrAlerted: 0,
    byLanguage: { hebrew: 0, aramaic: 0, greek: 0 },
    byCategory: {}
  };
  const incObj = (o, k) => { o[k] = (o[k] || 0) + 1; };

  for (const [vk, rows] of byVerse.entries()) {
    const [b, ch, vs] = vk.split(':').map(Number);
    const lang = b >= 40 ? 'greek' : (isBiblicalAramaicVerse(b, ch, vs) ? 'aramaic' : 'hebrew');
    let tokens = null, sblTokens = null, trTokens = null;
    let bhsCh = ch, bhsVs = vs;

    if (lang === 'greek') {
      const sblBook = sblByBook instanceof Map ? sblByBook.get(b) : sblByBook[b];
      sblTokens = sblBook ? (sblBook instanceof Map ? (sblBook.get(`${ch}:${vs}`) || null) : (sblBook[`${ch}:${vs}`] || null)) : null;
      trTokens = trByOsis.get(`${TR_BOOK_OSIS_MAP[b]}:${ch}:${vs}`) || null;
      tokens = sblTokens;
    } else {
      [bhsCh, bhsVs] = getBhsChapterVerse(b, ch, vs);
      const oshbBook = oshbByBook[b];
      tokens = oshbBook ? (oshbBook.get(`${OT_BOOK_MAP[b]}.${bhsCh}.${bhsVs}`) || null) : null;
    }

    const isProtected = protectedSet.has(vk);

    // =========================================================================
    // TRACK M3A: Ordered Monotonic TR DP (for remaining TR: Greek alerted rows)
    // =========================================================================
    if (!isProtected && lang === 'greek' && trTokens && trTokens.length > 0) {
      const trClaimedByPos = new Map();
      const addTrClaim = (pos, id) => {
        if (!pos) return;
        if (!trClaimedByPos.has(pos)) trClaimedByPos.set(pos, new Set());
        trClaimedByPos.get(pos).add(id);
      };
      const cleanTrAnchors = [];
      const claimedByCleanTr = new Set();
      const cleanSblLemmas = new Set();
      const cleanSblNormSurfaces = new Set();

      for (const r of rows) {
        const isTr = (r.locator && r.locator.startsWith('TR:')) || r.morphSource === 'morphgnt_tr' || !sblTokens;
        const isSyn = r.relationType === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'));
        if (!isTr && r.st && r.st.overall && sblTokens && r.origPos) {
          const st = sblTokens.byIndex ? sblTokens.byIndex.get(r.origPos) : null;
          if (st && st.lemma) cleanSblLemmas.add(st.lemma);
          if (st && st.surfaceClean) cleanSblNormSurfaces.add(normGreekWord(st.surfaceClean));
          if (r.origSurface) cleanSblNormSurfaces.add(normGreekWord(r.origSurface));
        }
        if (isTr && !isSyn) {
          addTrClaim(r.origPos, r.id);
          for (const w of r.wms) addTrClaim(w.pos, r.id);
          if (r.st && r.st.overall && r.origPos) {
            cleanTrAnchors.push({ arPos: r.arPos, srcPos: r.origPos });
            claimedByCleanTr.add(r.origPos);
            for (const w of r.wms) if (w.pos) claimedByCleanTr.add(w.pos);
          }
        }
      }

      const trSurfaceCount = new Map();
      for (const t of trTokens) {
        const ns = normGreekWord(t.surface);
        trSurfaceCount.set(ns, (trSurfaceCount.get(ns) || 0) + 1);
      }
      const cleanSblClaimsSameLemmaSet = new Set();
      for (const r of rows) {
        if (r.strongsId && [...cleanSblLemmas].some(lem => greekStrongsMatchesLemma(r.strongsId, lem))) {
          cleanSblClaimsSameLemmaSet.add(r.strongsId);
        }
      }
      const trCtx = { trSurfaceCount, cleanSblNormSurfaces, cleanSblClaimsSameLemmaSet };

      cleanTrAnchors.sort((a, b) => a.arPos - b.arPos);
      const lisTrAnchors = computeLisAnchors(cleanTrAnchors);
      const trBounds = [{ arPos: 0, srcPos: 0 }, ...lisTrAnchors, { arPos: 999999, srcPos: trTokens.length + 1 }];

      const trGroups = [];
      for (let bi = 0; bi < trBounds.length - 1; bi++) {
        const L = trBounds[bi], R = trBounds[bi + 1];
        const bRows = rows.filter(r => {
          if (r.arPos <= L.arPos || r.arPos >= R.arPos) return false;
          const isTr = (r.locator && r.locator.startsWith('TR:')) || r.morphSource === 'morphgnt_tr' || !sblTokens;
          const isSyn = r.relationType === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'));
          return isTr && !isSyn && !(r.st && r.st.overall);
        });
        if (bRows.length === 0) continue;
        if (bRows.some(r => r.wms.length !== 1 || r.wms[0].strongsId !== r.strongsId || r.morphSource === 'morphgnt_sblgnt')) continue;

        const bToks = trTokens.filter(t => t.index > L.srcPos && t.index < R.srcPos && !claimedByCleanTr.has(t.index));
        const res = solveTrBracketMonotonicDp(bRows, bToks, trCtx);
        if (res.status === 'SOLVED_UNIQUE') {
          trGroups.push({ moves: res.assignment });
        }
      }

      const safeTrGroups = pruneAtomicGroupsToSafeFixedPoint(trGroups, trClaimedByPos);
      for (const g of safeTrGroups) {
        for (const m of g.moves) {
          trackDiffs.M3A_tr_monotonic_dp_and_chain.push(buildTrUpdatePayloadM3(m.row, m.tok, 'M3A_tr_monotonic_dp_and_chain'));
          globalModifiedIds.add(m.row.id);
        }
      }
    }

    // =========================================================================
    // NON-TR EXPANDED WHOLE-VERSE DP (M3B, M3C, M3D)
    // =========================================================================
    if (!isProtected && tokens && tokens.length > 0) {
      const ctx = {};
      if (lang === 'greek') {
        ctx.trTokens = trTokens;
        ctx.sblLemmaCount = new Map();
        for (const t of tokens) if (t.lemma) ctx.sblLemmaCount.set(t.lemma, (ctx.sblLemmaCount.get(t.lemma) || 0) + 1);
        if (trTokens) {
          ctx.trStrongsCount = new Map();
          for (const t of trTokens) if (t.strongsId) ctx.trStrongsCount.set(t.strongsId, (ctx.trStrongsCount.get(t.strongsId) || 0) + 1);
        }
      } else {
        ctx.oshbSplitSecondHalf = new Set();
        for (let ti = 0; ti < tokens.length - 1; ti++) {
          if (tokens[ti].lemma && tokens[ti].lemma.includes('+')) ctx.oshbSplitSecondHalf.add(tokens[ti + 1].index);
        }
      }

      const cleanAnchors = [];
      const claimedByClean = new Set();
      const allClaimedByPos = new Map();
      const addClaim = (pos, id) => {
        if (!pos) return;
        if (!allClaimedByPos.has(pos)) allClaimedByPos.set(pos, new Set());
        allClaimedByPos.get(pos).add(id);
      };

      for (const r of rows) {
        const isTr = lang === 'greek' && ((r.locator && r.locator.startsWith('TR:')) || r.morphSource === 'morphgnt_tr');
        const isSyn = r.relationType === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'));
        if (isTr) continue;
        const locM = r.locator ? r.locator.match(/\.w(\d+)$/) : null;
        const locW = locM ? Number(locM[1]) : null;
        if (!isSyn) {
          addClaim(r.origPos, r.id);
          addClaim(locW, r.id);
          for (const w of r.wms) addClaim(w.pos, r.id);
        } else if (r.wms.length > 0) {
          for (const w of r.wms) { addClaim(w.pos, r.id); claimedByClean.add(w.pos); }
        }
        if (r.st && r.st.overall && !isSyn && (r.origPos || locW)) {
          const p = r.origPos || locW;
          cleanAnchors.push({ arPos: r.arPos, srcPos: p });
          claimedByClean.add(p);
          for (const w of r.wms) if (w.pos) claimedByClean.add(w.pos);
        }
      }
      cleanAnchors.sort((a, b) => a.arPos - b.arPos);

      // Compute TRUE LIS of clean anchors
      const lisAnchors = computeLisAnchors(cleanAnchors);
      const boundaries = [{ arPos: 0, srcPos: 0 }, ...lisAnchors, { arPos: 999999, srcPos: tokens.length + 1 }];

      // Track M3B vs M3C vs M3D: evaluate every LIS bracket in the verse
      const m3bGroups = []; // brackets with NO non-monotonic clean inside (joint multi-bracket unblock)
      const m3cGroups = []; // brackets WITH non-monotonic clean inside (LIS-relaxed clean anchor DP)
      const m3dGroups = []; // brackets with totalWays > 1 yielding necessary edges (fwd*bwd === totalWays)

      for (let bi = 0; bi < boundaries.length - 1; bi++) {
        const L = boundaries[bi], R = boundaries[bi + 1];
        const hasCleanInside = rows.some(r =>
          r.arPos > L.arPos && r.arPos < R.arPos && r.st && r.st.overall &&
          !(r.relationType === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC')))
        );
        const bracketRows = rows.filter(r => {
          if (r.arPos <= L.arPos || r.arPos >= R.arPos) return false;
          const isSyn = r.relationType === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'));
          if (isSyn || (r.st && r.st.overall)) return false;
          return true;
        });
        if (bracketRows.length === 0) continue;
        const hasUnsupported = bracketRows.some(r => {
          const isTr = lang === 'greek' && ((r.locator && r.locator.startsWith('TR:')) || r.morphSource === 'morphgnt_tr');
          return isTr || r.wms.length !== 1 || r.wms[0].strongsId !== r.strongsId;
        });
        if (hasUnsupported) continue;

        const bracketToks = tokens.filter(t => t.index > L.srcPos && t.index < R.srcPos && !claimedByClean.has(t.index));
        const res = solveBracketMonotonicDp(lang, bracketRows, bracketToks, ctx);
        if (res.status === 'SOLVED_UNIQUE') {
          if (res.assignment.some(a => checkM3NonTrCompatibility(lang, a.row, a.tok, ctx) !== null)) continue;
          if (hasCleanInside) m3cGroups.push({ moves: res.assignment });
          else m3bGroups.push({ moves: res.assignment });
        } else if (res.status === 'DEFERRED_DP_AMBIGUOUS_MULTI_WAYS') {
          const nec = solveBracketNecessaryEdgesDp(lang, bracketRows, bracketToks, ctx);
          if (nec.status === 'SOLVED_NECESSARY' && nec.edges.length > 0) {
            m3dGroups.push({ moves: nec.edges });
          }
        }
      }

      // Prune each track INDEPENDENTLY so every track is 100% standalone (pa=0, unmodChg=0)!
      // Also ensure disjointness between M3B, M3C, M3D (already disjoint by bracket classification!)
      const safeM3B = pruneAtomicGroupsToSafeFixedPoint(m3bGroups, allClaimedByPos);
      const safeM3C = pruneAtomicGroupsToSafeFixedPoint(m3cGroups, allClaimedByPos);
      const safeM3D = pruneAtomicGroupsToSafeFixedPoint(m3dGroups, allClaimedByPos);

      // Verify cross-track non-collision atomically per track (never split a track's coupled fixed-point groups!)
      const usedSlots = new Set();
      const emitSafe = (safeGroups, trackName) => {
        if (safeGroups.length === 0) return;
        for (const g of safeGroups) {
          for (const m of g.moves) {
            if (globalModifiedIds.has(m.row.id) || usedSlots.has(m.tok.index) || (m.row.origPos && usedSlots.has(m.row.origPos))) {
              return; // Cross-track slot conflict: skip entire track for this verse to preserve atomicity!
            }
          }
        }
        for (const g of safeGroups) {
          for (const m of g.moves) {
            trackDiffs[trackName].push(buildNonTrUpdatePayloadM3(lang, m.row, m.tok, trackName, bhsCh, bhsVs));
            globalModifiedIds.add(m.row.id);
            usedSlots.add(m.tok.index);
            if (m.row.origPos) usedSlots.add(m.row.origPos);
          }
        }
      };
      emitSafe(safeM3B, 'M3B_joint_verse_dp_unblock');
      emitSafe(safeM3C, 'M3C_lis_anchor_relaxed_clean_dp');
      emitSafe(safeM3D, 'M3D_necessary_edges_dp');
    }

    // =========================================================================
    // PARETO BREAKDOWN OF ALL REMAINING ALERTED ROWS (TR & NON-TR) AFTER M3
    // =========================================================================
    for (const r of rows) {
      if ((r.st && r.st.overall) || globalModifiedIds.has(r.id)) continue;
      const isTr = lang === 'greek' && ((r.locator && r.locator.startsWith('TR:')) || r.morphSource === 'morphgnt_tr' || !sblTokens);
      const isSyn = r.relationType === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'));

      if (isTr) {
        remainingTrAfterM3.totalRemainingTrAlerted++;
        if (isSyn) { incObj(remainingTrAfterM3.byCategory, 'AR_SYNTACTIC'); continue; }
        if (!trTokens) { incObj(remainingTrAfterM3.byCategory, 'NO_TR_TOKENS'); continue; }
        const matches = trTokens.filter(t => t.strongsId === r.strongsId);
        if (matches.length === 0) incObj(remainingTrAfterM3.byCategory, 'STRONGS_0_MATCHES_IN_TR');
        else if (matches.length > 1) incObj(remainingTrAfterM3.byCategory, 'STRONGS_MULTI_MATCHES_IN_TR');
        else incObj(remainingTrAfterM3.byCategory, 'UNIQUE_STRONGS_DEFERRED_BY_GUARDS_OR_OCC');
        continue;
      }

      remainingNonTrPareto.totalRemainingNonTrAlerted++;
      remainingNonTrPareto.byLanguage[lang]++;
      if (isProtected) { incObj(remainingNonTrPareto.byCategory, 'PROTECTED_92_VERSE'); continue; }
      if (isSyn) { incObj(remainingNonTrPareto.byCategory, 'AR_SYNTACTIC_ALERTED'); continue; }
      if (!tokens) { incObj(remainingNonTrPareto.byCategory, 'NO_SOURCE_TOKENS'); continue; }
      if (r.wms.length !== 1) { incObj(remainingNonTrPareto.byCategory, r.wms.length === 0 ? 'EMPTY_WMS' : 'MULTI_WMS_COMPOUND'); continue; }

      const isNullMorph = !r.origMorph || r.origMorph.trim() === '';
      let lexMatches = 0;
      let exactMorphMatches = 0;
      for (const t of tokens) {
        const lexOk = lang === 'greek'
          ? (t.lemma && greekStrongsMatchesLemma(r.strongsId, t.lemma))
          : (t.lemma && !t.lemma.includes('+') && verifyHebrewStrongsAgainstLemma(r.strongsId, t.lemma, isNullMorph ? t.morph : r.origMorph));
        if (lexOk) {
          lexMatches++;
          if (!isNullMorph) {
            const mOk = lang === 'greek' ? (t.morph && r.origMorph.trim() === t.morph.trim()) : (t.morph && r.origMorph.trim() === t.morph.trim());
            if (mOk) exactMorphMatches++;
          }
        }
      }
      if (lexMatches === 0) {
        incObj(remainingNonTrPareto.byCategory, 'STRONGS_0_MATCHES_IN_SOURCE');
      } else if (isNullMorph) {
        incObj(remainingNonTrPareto.byCategory, lexMatches === 1 ? 'NULL_MORPH_UNIQUE_LEX_IN_VERSE' : 'NULL_MORPH_MULTI_LEX_IN_VERSE');
      } else if (exactMorphMatches === 0) {
        incObj(remainingNonTrPareto.byCategory, 'EXACT_MORPH_0_MATCHES_MORPH_DIFF');
      } else if (exactMorphMatches === 1) {
        incObj(remainingNonTrPareto.byCategory, 'EXACT_MORPH_UNIQUE_BLOCKED_BY_ORDER_OR_OCC');
      } else {
        incObj(remainingNonTrPareto.byCategory, 'EXACT_MORPH_MULTI_SAME_MORPH_IN_VERSE');
      }
    }
  }

  const files = {};
  const unionRows = [];
  const seenIds = new Set();
  const trackOrder = [
    ['M3A_tr_monotonic_dp_and_chain', 'engine_v2_0_m3_track1_tr_dp_frozen_diff.jsonl'],
    ['M3B_joint_verse_dp_unblock', 'engine_v2_0_m3_track2_joint_verse_dp_frozen_diff.jsonl'],
    ['M3C_lis_anchor_relaxed_clean_dp', 'engine_v2_0_m3_track3_lis_relaxed_dp_frozen_diff.jsonl'],
    ['M3D_necessary_edges_dp', 'engine_v2_0_m3_track4_necessary_edges_dp_frozen_diff.jsonl']
  ];
  for (const [trackName, fileName] of trackOrder) {
    const arr = trackDiffs[trackName].sort((a, b) => a.bookId - b.bookId || a.chapter - b.chapter || a.verse - b.verse || a.arPos - b.arPos);
    const fullPath = path.join(outDir, fileName);
    fs.writeFileSync(fullPath, arr.map(x => JSON.stringify(x)).join('\n') + (arr.length ? '\n' : ''), 'utf8');
    files[trackName] = { path: fullPath, fileName, count: arr.length, sha256: sha256File(fullPath) };
    for (const item of arr) {
      if (seenIds.has(item.id)) throw new Error(`Overlap detected on id ${item.id}`);
      seenIds.add(item.id);
      unionRows.push(item);
    }
  }
  unionRows.sort((a, b) => a.bookId - b.bookId || a.chapter - b.chapter || a.verse - b.verse || a.arPos - b.arPos);
  const unionPath = path.join(outDir, 'engine_v2_0_m3_union_frozen_diff.jsonl');
  fs.writeFileSync(unionPath, unionRows.map(x => JSON.stringify(x)).join('\n') + (unionRows.length ? '\n' : ''), 'utf8');
  files.union = { path: unionPath, fileName: 'engine_v2_0_m3_union_frozen_diff.jsonl', count: unionRows.length, sha256: sha256File(unionPath) };

  const byLang = { hebrew: 0, aramaic: 0, greek: 0 };
  for (const r of unionRows) byLang[r.lang]++;

  // Save Pareto diagnostics sidecar for verifier
  fs.writeFileSync(path.join(repoRoot, 'scratch/v2_0_m3_pareto_sidecar.json'), JSON.stringify({
    remainingTrAfterM3,
    remainingNonTrPareto
  }, null, 2) + '\n', 'utf8');

  return {
    counts: {
      M3A_tr_monotonic_dp_and_chain: trackDiffs.M3A_tr_monotonic_dp_and_chain.length,
      M3B_joint_verse_dp_unblock: trackDiffs.M3B_joint_verse_dp_unblock.length,
      M3C_lis_anchor_relaxed_clean_dp: trackDiffs.M3C_lis_anchor_relaxed_clean_dp.length,
      M3D_necessary_edges_dp: trackDiffs.M3D_necessary_edges_dp.length,
      union: unionRows.length,
      byLanguage: byLang
    },
    remainingTrAfterM3,
    remainingNonTrPareto,
    files
  };
}

if (require.main === module) {
  const dbPath = process.env.BASE_DB_PATH || path.join(repoRoot, 'mobile/assets/bible_study.db');
  const baseStatusPath = process.env.BASE_STATUS_PATH || path.join(repoRoot, 'scratch/v423_base_status.tsv');
  const outDir = process.env.OUT_DIR || path.join(repoRoot, 'scripts');
  const res = generateEngineV20M3Diffs({ dbPath, baseStatusPath, outDir });
  console.log(JSON.stringify(res, null, 2));
}

module.exports = {
  generateEngineV20M3Diffs,
  applyDiffFileToDb,
  computeLisAnchors,
  checkTrDpCompatibility,
  checkM3NonTrCompatibility,
  solveTrBracketMonotonicDp,
  solveBracketNecessaryEdgesDp,
  pruneAtomicGroupsToSafeFixedPoint
};
