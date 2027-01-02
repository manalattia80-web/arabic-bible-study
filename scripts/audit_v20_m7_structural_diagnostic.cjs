/**
 * audit_v20_m7_structural_diagnostic.cjs
 *
 * Phase 1 Mandatory Structural Diagnostic for Engine v2.0 — Milestone 7.
 * Strictly READ-ONLY against isolated v1.0.427+427 DB (`9fba816b...`).
 *
 * Deeply decomposes the three stagnant remaining blocks:
 *   1. EXACT_MORPH_UNIQUE_BLOCKED_BY_ORDER_OR_OCC (107,710) + 30-verse annotated sample
 *   2. STRONGS_0_MATCHES_IN_SOURCE (35,308)
 *   3. remTR (7,235: STRONGS_0_MATCHES_IN_TR 5,471 + UNIQUE_STRONGS_DEFERRED_BY_GUARDS_OR_OCC 1,347 + MULTI 415)
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const {
  OT_BOOK_MAP,
  TR_BOOK_OSIS_MAP,
  getBhsChapterVerse,
  isBiblicalAramaicVerse,
  stripHebrewDiacritics,
  verifyHebrewStrongsAgainstLemma,
  greekStrongsMatchesLemma,
  loadAllSources
} = require('./full_66_books_audit_helpers.cjs');
const { loadProtectedAdjudicatedVerses } = require('./protected_adjudicated_registry.cjs');
const { computeLisAnchors } = require('./engine_v2_0_m3_solver.cjs');
const { isContentWordMorph } = require('./engine_v2_0_m4_solver.cjs');
const { checkM5NonTrCompatibility } = require('./engine_v2_0_m5_solver.cjs');

const repoRoot = path.resolve(__dirname, '..');
const isWin = process.platform === 'win32';
const sqlitePath = isWin && fs.existsSync(path.join(repoRoot, 'sqlite_dist/sqlite3.exe'))
  ? path.join(repoRoot, 'sqlite_dist/sqlite3.exe')
  : 'sqlite3';

function stripGreekAccents(s) {
  if (!s) return '';
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^α-ως]/g, '');
}

function stripHebrewPrefixes(cons) {
  if (!cons || cons.length <= 2) return cons;
  return cons.replace(/^[ובלכמהש]+/, '');
}

function extractOshbCoreStrongs(lemma) {
  if (!lemma) return null;
  const segs = lemma.split('/');
  for (let i = segs.length - 1; i >= 0; i--) {
    const m = segs[i].match(/(\d+)/);
    if (m) return `H${m[1]}`;
  }
  return null;
}

function inc(obj, key, n = 1) {
  obj[key] = (obj[key] || 0) + n;
}

function topN(obj, n = 25) {
  return Object.entries(obj)
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([key, count]) => ({ key, count }));
}

function getVerseTokens(sources, bookId, ch, vs, isTr) {
  if (bookId >= 40) {
    if (isTr) {
      return sources.trByOsis.get(`${TR_BOOK_OSIS_MAP[bookId]}:${ch}:${vs}`) || null;
    }
    const sblBook = sources.sblByBook instanceof Map ? sources.sblByBook.get(bookId) : sources.sblByBook[bookId];
    return sblBook ? (sblBook instanceof Map ? (sblBook.get(`${ch}:${vs}`) || null) : (sblBook[`${ch}:${vs}`] || null)) : null;
  }
  const [bhsCh, bhsVs] = getBhsChapterVerse(bookId, ch, vs);
  const oshbBook = sources.oshbByBook[bookId];
  return oshbBook ? (oshbBook.get(`${OT_BOOK_MAP[bookId]}.${bhsCh}.${bhsVs}`) || null) : null;
}

function tokenMatchesStrongs(lang, strongsId, tok) {
  if (!strongsId) return false;
  if (lang === 'greek') return greekStrongsMatchesLemma(strongsId, tok.lemma);
  return verifyHebrewStrongsAgainstLemma(strongsId, tok.lemma);
}

function main() {
  const dbPath = path.join(repoRoot, 'scratch/v427_isolated_m7.db');
  const statusPath = path.join(repoRoot, 'scratch/v2_0_m6_union_all_four_status.tsv');
  if (!fs.existsSync(dbPath)) throw new Error('Missing ' + dbPath);
  if (!fs.existsSync(statusPath)) throw new Error('Missing ' + statusPath);

  console.log('Loading sources, protected registry, status TSV, and v427 DB...');
  const sources = loadAllSources();
  const protectedSet = loadProtectedAdjudicatedVerses();

  const statusMap = new Map();
  for (const line of fs.readFileSync(statusPath, 'utf8').split(/\r?\n/)) {
    if (!line) continue;
    const p = line.split('\t');
    statusMap.set(p[0], { overall: p[3] === '1', lex: p[4] === '1', ls: p[5] === '1', morph: p[6] === '1', loc: p[7] === '1' });
  }

  const wmOut = path.join(repoRoot, `scratch/_tmp_v20_m7_diag_wm_${process.pid}.tsv`);
  const wmsOut = path.join(repoRoot, `scratch/_tmp_v20_m7_diag_wms_${process.pid}.tsv`);
  const sql = `
.mode tabs
.output ${wmOut.replace(/\\/g, '/')}
SELECT wm.id, v.book_id, b.name_en, v.chapter_num, v.verse_num, wm.ar_word_position, wm.ar_word,
       COALESCE(wm.strongs_id,''), COALESCE(wm.orig_word,''), COALESCE(wm.orig_surface,''),
       COALESCE(wm.orig_word_lang,''), COALESCE(wm.orig_word_position,''), COALESCE(wm.orig_morphology,''),
       COALESCE(wm.verified_locator,''), COALESCE(wm.relation_type,''),
       REPLACE(REPLACE(COALESCE(wm.grammar_notes,''), char(10), ' '), char(9), ' ')
FROM word_mappings wm
JOIN verses v ON v.id = wm.verse_id
JOIN books b ON b.id = v.book_id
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
    const loc = p[13] || '';
    const r = {
      id: p[0], bookId: Number(p[1]), bookName: p[2], chapter: Number(p[3]), verse: Number(p[4]),
      arPos: Number(p[5]), arWord: p[6], strongsId: p[7], origWord: p[8], origSurface: p[9],
      origWordLang: p[10], origPos: p[11] ? Number(p[11]) : null, origMorph: p[12],
      locator: loc, relationType: p[14], grammarNotes: p[15] || '',
      isTr: loc.startsWith('TR:')
    };
    r.wms = wmsByWm.get(r.id) || [];
    r.st = statusMap.get(r.id);
    const vk = `${r.bookId}:${r.chapter}:${r.verse}`;
    if (!byVerse.has(vk)) byVerse.set(vk, []);
    byVerse.get(vk).push(r);
  }
  try { fs.unlinkSync(wmOut); fs.unlinkSync(wmsOut); } catch (_) {}
  console.log(`Loaded ${byVerse.size} verses, ${statusMap.size} status rows.`);

  const block1 = {
    total: 0,
    byLanguage: {},
    byFailedAxesMask: {},
    byOrigPosRelation: {},
    byBracketAndOccupancy: {},
    byFreeGuardReason: {},
    byOutOfBracketDist: {},
    byOutOfBracketCrossed: {},
    byCleanOccupantRelation: {},
    byAlertedOccupantCategory: {},
    byAlertedOccupantTargetStatus: {},
    byContentVsFunction: {},
    annotated30VerseSample: []
  };

  const block2 = {
    total: 0,
    byLanguage: {},
    bySubCause: {},
    topStrongsPairsWithExactConsonantMatch: {},
    topStrongsPairsWithPrefixStrippedMatch: {},
    topStrongsNoMatchByLang: {},
    topOshbCompoundPlusStrongs: {}
  };

  const block3 = {
    totalRemTr: 0,
    byCategory: {},
    zeroMatchInTrBreakdown: {},
    topZeroMatchInTrStrongs: {},
    uniqueDeferredBreakdown: {},
    uniqueDeferredFreeGuardOrDist: {},
    multiMatchInTrBreakdown: {}
  };

  const sampleVersesPicked = new Set();
  const sampleQuota = {
    ALREADY_AT_TARGET_COLLISION: 6,
    OCCUPIED_BY_CLEAN: 6,
    OCCUPIED_BY_ALERTED_IN_BRACKET: 6,
    FREE_OUT_OF_BRACKET: 6,
    FREE_IN_BRACKET_GUARD: 6
  };
  const sampleCounts = {
    ALREADY_AT_TARGET_COLLISION: 0,
    OCCUPIED_BY_CLEAN: 0,
    OCCUPIED_BY_ALERTED_IN_BRACKET: 0,
    FREE_OUT_OF_BRACKET: 0,
    FREE_IN_BRACKET_GUARD: 0
  };

  function classifyRowQuickCategory(row, lang, tokens, isProtected) {
    if (!row.st || row.st.overall) return 'CLEAN';
    if (isProtected) return 'PROTECTED_92_VERSE';
    if (row.relationType === 'AR_SYNTACTIC') return 'AR_SYNTACTIC_ALERTED';
    if (row.wms.length === 0) return 'EMPTY_WMS';
    if (row.wms.length > 1) return 'MULTI_WMS_COMPOUND';
    if (!tokens || tokens.length === 0) return 'NO_SOURCE_TOKENS';
    const lexMatches = tokens.filter(t => tokenMatchesStrongs(lang, row.strongsId, t));
    if (lexMatches.length === 0) return 'STRONGS_0_MATCHES_IN_SOURCE';
    if (!row.origMorph || !row.origMorph.trim()) {
      return lexMatches.length === 1 ? 'NULL_MORPH_UNIQUE_LEX' : 'NULL_MORPH_MULTI_LEX';
    }
    const exactMorph = lexMatches.filter(t => (t.morph || '').trim() === row.origMorph.trim());
    if (exactMorph.length === 1) return 'EXACT_MORPH_UNIQUE';
    if (exactMorph.length > 1) return 'EXACT_MORPH_MULTI_SAME_MORPH';
    return 'EXACT_MORPH_0_MATCHES_MORPH_DIFF';
  }

  for (const [vk, rows] of byVerse.entries()) {
    const first = rows[0];
    const b = first.bookId, ch = first.chapter, vs = first.verse;
    const lang = b >= 40 ? 'greek' : (isBiblicalAramaicVerse(b, ch, vs) ? 'aramaic' : 'hebrew');
    const isProtected = protectedSet.has(vk);
    const nonTrTokens = getVerseTokens(sources, b, ch, vs, false) || [];
    const trTokens = b >= 40 ? (getVerseTokens(sources, b, ch, vs, true) || []) : [];

    const oshbSplitSecondHalf = new Set();
    if (lang !== 'greek') {
      for (let i = 1; i < nonTrTokens.length; i++) {
        if (nonTrTokens[i - 1].lemma && nonTrTokens[i - 1].lemma.includes('+')) oshbSplitSecondHalf.add(nonTrTokens[i].index);
      }
    }

    const occByPosNonTr = new Map();
    const occByPosTr = new Map();
    const cleanNonTrRows = [];
    const cleanTrRows = [];
    const quickCatById = new Map();

    for (const r of rows) {
      const toks = r.isTr ? trTokens : nonTrTokens;
      const cat = classifyRowQuickCategory(r, lang, toks, isProtected);
      quickCatById.set(r.id, cat);

      if (r.origPos != null) {
        const occMap = r.isTr ? occByPosTr : occByPosNonTr;
        if (!occMap.has(r.origPos)) occMap.set(r.origPos, []);
        occMap.get(r.origPos).push(r);
      }
      if (r.st && r.st.overall && r.origPos != null) {
        if (r.isTr) cleanTrRows.push({ arPos: r.arPos, origPos: r.origPos });
        else cleanNonTrRows.push({ arPos: r.arPos, origPos: r.origPos });
      }
    }

    const lisNonTr = computeLisAnchors(cleanNonTrRows);
    const lisTr = computeLisAnchors(cleanTrRows);

    function getBracket(lis, arPos, maxPos) {
      let L = 1, R = maxPos;
      for (const a of lis) {
        if (a.arPos < arPos) L = Math.max(L, a.origPos + 1);
        else if (a.arPos > arPos) {
          R = Math.min(R, a.origPos - 1);
          break;
        }
      }
      return { L, R };
    }

    function countCrossedAnchors(lis, arPos, targetPos) {
      let crossed = 0;
      for (const a of lis) {
        if (a.arPos < arPos && a.origPos > targetPos) crossed++;
        else if (a.arPos > arPos && a.origPos < targetPos) crossed++;
      }
      return crossed;
    }

    const ctx = {
      oshbSplitSecondHalf,
      rows,
      tokens: nonTrTokens,
      lang
    };

    for (const r of rows) {
      if (!r.st || r.st.overall) continue;

      // ── BLOCK 3: remTR ───────────────────────────────────────────────────────
      if (r.isTr) {
        block3.totalRemTr++;
        if (r.relationType === 'AR_SYNTACTIC') {
          inc(block3.byCategory, 'AR_SYNTACTIC');
          continue;
        }
        const trMatches = trTokens.filter(t => tokenMatchesStrongs('greek', r.strongsId, t));
        if (trMatches.length === 0) {
          inc(block3.byCategory, 'STRONGS_0_MATCHES_IN_TR');
          inc(block3.topZeroMatchInTrStrongs, `${r.strongsId} (${r.origWord || r.arWord})`);
          const inSbl = nonTrTokens.some(t => tokenMatchesStrongs('greek', r.strongsId, t));
          if (inSbl) {
            inc(block3.zeroMatchInTrBreakdown, 'EXISTS_IN_SBLGNT_SAME_VERSE');
          } else {
            const prevTr = getVerseTokens(sources, b, ch, vs - 1, true) || [];
            const nextTr = getVerseTokens(sources, b, ch, vs + 1, true) || [];
            const inAdj = prevTr.some(t => tokenMatchesStrongs('greek', r.strongsId, t)) ||
                          nextTr.some(t => tokenMatchesStrongs('greek', r.strongsId, t));
            if (inAdj) inc(block3.zeroMatchInTrBreakdown, 'EXISTS_IN_TR_ADJACENT_VERSE_VERSIFICATION');
            else if (trTokens.length === 0) inc(block3.zeroMatchInTrBreakdown, 'TR_VERSE_MISSING');
            else {
              const dbSurf = stripGreekAccents(r.origSurface || '');
              const surfHit = dbSurf && trTokens.some(t => stripGreekAccents(t.text || t.surface || '') === dbSurf);
              if (surfHit) inc(block3.zeroMatchInTrBreakdown, 'TR_SURFACE_MATCH_DIFF_STRONGS');
              else inc(block3.zeroMatchInTrBreakdown, 'MISSING_IN_BOTH_TR_AND_SBLGNT');
            }
          }
        } else if (trMatches.length === 1) {
          inc(block3.byCategory, 'UNIQUE_STRONGS_DEFERRED_BY_GUARDS_OR_OCC');
          const tok = trMatches[0];
          const tPos = tok.index;
          const occs = (occByPosTr.get(tPos) || []).filter(o => o.id !== r.id);
          const { L, R } = getBracket(lisTr, r.arPos, trTokens.length);
          const inBr = tPos >= L && tPos <= R;
          const dist = r.origPos != null ? Math.abs(tPos - r.origPos) : 99;
          if (r.origPos === tPos) {
            const failMask = `lex=${r.st.lex?1:0},surf=${r.st.ls?1:0},morph=${r.st.morph?1:0},loc=${r.st.loc?1:0}`;
            inc(block3.uniqueDeferredBreakdown, `ALREADY_AT_TARGET (${failMask})`);
          } else if (occs.some(o => o.st && o.st.overall)) {
            inc(block3.uniqueDeferredBreakdown, 'OCCUPIED_BY_CLEAN');
          } else if (occs.length > 0) {
            inc(block3.uniqueDeferredBreakdown, inBr ? 'OCCUPIED_BY_ALERTED_IN_BRACKET' : 'OCCUPIED_BY_ALERTED_OUT_OF_BRACKET');
          } else {
            inc(block3.uniqueDeferredBreakdown, inBr ? 'FREE_IN_BRACKET_GUARD' : 'FREE_OUT_OF_BRACKET');
            const isContent = isContentWordMorph('greek', tok.morph || '');
            inc(block3.uniqueDeferredFreeGuardOrDist, `${inBr ? 'IN_BR' : 'OUT_BR'}|${isContent ? 'CONTENT' : 'FUNC'}|dist=${dist <= 2 ? '1-2' : dist <= 5 ? '3-5' : '6+'}`);
          }
        } else {
          inc(block3.byCategory, 'STRONGS_MULTI_MATCHES_IN_TR');
          const freeToks = trMatches.filter(t => !(occByPosTr.get(t.index) || []).some(o => o.id !== r.id && o.st && o.st.overall));
          if (freeToks.length === 0) inc(block3.multiMatchInTrBreakdown, 'ALL_OCCUPIED_BY_CLEAN');
          else if (freeToks.length === 1) inc(block3.multiMatchInTrBreakdown, 'UNIQUE_AFTER_EXCLUDING_CLEAN');
          else inc(block3.multiMatchInTrBreakdown, 'MULTI_REMAINING_AFTER_CLEAN');
        }
        continue;
      }

      const cat = quickCatById.get(r.id);

      // ── BLOCK 1: EXACT_MORPH_UNIQUE_BLOCKED_BY_ORDER_OR_OCC ──────────────────
      if (cat === 'EXACT_MORPH_UNIQUE') {
        block1.total++;
        inc(block1.byLanguage, lang);
        const failAxes = [];
        if (!r.st.lex) failAxes.push('lex');
        if (!r.st.ls) failAxes.push('surf');
        if (!r.st.morph) failAxes.push('morph');
        if (!r.st.loc) failAxes.push('loc');
        const failMask = failAxes.join('+') || 'none';
        inc(block1.byFailedAxesMask, failMask);

        const lexMatches = nonTrTokens.filter(t => tokenMatchesStrongs(lang, r.strongsId, t));
        const tok = lexMatches.find(t => (t.morph || '').trim() === r.origMorph.trim());
        const tPos = tok.index;
        const { L, R } = getBracket(lisNonTr, r.arPos, nonTrTokens.length);
        const inBr = tPos >= L && tPos <= R;
        const crossed = countCrossedAnchors(lisNonTr, r.arPos, tPos);
        const dist = r.origPos != null ? Math.abs(tPos - r.origPos) : 99;
        const isContent = isContentWordMorph(lang, tok.morph || '');
        inc(block1.byContentVsFunction, `${lang}|${isContent ? 'CONTENT' : 'FUNC'}`);

        const occs = (occByPosNonTr.get(tPos) || []).filter(o => o.id !== r.id);
        const cleanOccs = occs.filter(o => o.st && o.st.overall);
        const alertedOccs = occs.filter(o => !(o.st && o.st.overall));

        let sampleBucket = null;

        if (r.origPos === tPos) {
          inc(block1.byOrigPosRelation, 'ALREADY_AT_TARGET_POS');
          const sub = cleanOccs.length > 0
            ? 'AT_TARGET_COLLIDES_WITH_CLEAN'
            : alertedOccs.length > 0
              ? 'AT_TARGET_COLLIDES_WITH_ALERTED'
              : `AT_TARGET_NO_COLLISION_FAIL_${failMask}`;
          inc(block1.byBracketAndOccupancy, sub);
          sampleBucket = 'ALREADY_AT_TARGET_COLLISION';
        } else {
          inc(block1.byOrigPosRelation, r.origPos == null ? 'NULL_ORIG_POS' : 'SHIFTED_FROM_TARGET_POS');
          if (cleanOccs.length > 0) {
            inc(block1.byBracketAndOccupancy, inBr ? 'IN_BRACKET_OCCUPIED_BY_CLEAN' : 'OUT_OF_BRACKET_OCCUPIED_BY_CLEAN');
            const sameStr = cleanOccs.some(o => o.strongsId === r.strongsId);
            inc(block1.byCleanOccupantRelation, `${lang}|${sameStr ? 'SAME_STRONGS_CLEAN' : 'DIFF_STRONGS_CLEAN'}`);
            sampleBucket = 'OCCUPIED_BY_CLEAN';
          } else if (alertedOccs.length > 0) {
            inc(block1.byBracketAndOccupancy, inBr ? 'IN_BRACKET_OCCUPIED_BY_ALERTED' : 'OUT_OF_BRACKET_OCCUPIED_BY_ALERTED');
            const primaryOcc = alertedOccs[0];
            const occCat = quickCatById.get(primaryOcc.id);
            inc(block1.byAlertedOccupantCategory, `${inBr ? 'IN_BR' : 'OUT_BR'}|${occCat}`);

            if (occCat === 'EXACT_MORPH_UNIQUE') {
              const occLex = nonTrTokens.filter(t => tokenMatchesStrongs(lang, primaryOcc.strongsId, t));
              const occTok = occLex.find(t => (t.morph || '').trim() === primaryOcc.origMorph.trim());
              if (occTok) {
                const occTargetOccs = (occByPosNonTr.get(occTok.index) || []).filter(o => o.id !== primaryOcc.id);
                if (occTok.index === primaryOcc.origPos) inc(block1.byAlertedOccupantTargetStatus, 'OCC_ALREADY_AT_ITS_TARGET');
                else if (occTargetOccs.some(o => o.st && o.st.overall)) inc(block1.byAlertedOccupantTargetStatus, 'OCC_TARGET_IS_CLEAN');
                else if (occTargetOccs.length > 0) inc(block1.byAlertedOccupantTargetStatus, 'OCC_TARGET_IS_ALERTED');
                else inc(block1.byAlertedOccupantTargetStatus, 'OCC_TARGET_IS_FREE');
              }
            }
            if (inBr) sampleBucket = 'OCCUPIED_BY_ALERTED_IN_BRACKET';
          } else {
            if (inBr) {
              inc(block1.byBracketAndOccupancy, 'IN_BRACKET_FREE_GUARD_BLOCKED');
              const guardErr = checkM5NonTrCompatibility(lang, r, tok, ctx, false) || 'PASSED_M5_CHECK_CONTENDED_OR_CROSSING';
              inc(block1.byFreeGuardReason, `${lang}|${guardErr}`);
              sampleBucket = 'FREE_IN_BRACKET_GUARD';
            } else {
              inc(block1.byBracketAndOccupancy, 'OUT_OF_BRACKET_FREE');
              const dBucket = dist <= 2 ? 'dist_1_2' : dist <= 5 ? 'dist_3_5' : dist <= 10 ? 'dist_6_10' : 'dist_11_plus';
              const cBucket = crossed === 1 ? 'crossed_1' : crossed === 2 ? 'crossed_2' : crossed <= 4 ? 'crossed_3_4' : 'crossed_5_plus';
              inc(block1.byOutOfBracketDist, `${lang}|${isContent ? 'CONTENT' : 'FUNC'}|${dBucket}`);
              inc(block1.byOutOfBracketCrossed, `${lang}|${isContent ? 'CONTENT' : 'FUNC'}|${cBucket}`);
              const guardErr = checkM5NonTrCompatibility(lang, r, tok, ctx, false) || 'GUARD_OK';
              if (guardErr !== 'GUARD_OK') inc(block1.byFreeGuardReason, `OUT_BR|${lang}|${guardErr}`);
              sampleBucket = 'FREE_OUT_OF_BRACKET';
            }
          }
        }

        if (sampleBucket && sampleCounts[sampleBucket] < sampleQuota[sampleBucket] && !sampleVersesPicked.has(vk)) {
          sampleVersesPicked.add(vk);
          sampleCounts[sampleBucket]++;
          block1.annotated30VerseSample.push({
            bucket: sampleBucket,
            ref: `${first.bookName} ${ch}:${vs} #${r.arPos}`,
            lang,
            arWord: r.arWord,
            strongsId: r.strongsId,
            origSurface: r.origSurface,
            origMorph: r.origMorph,
            origPos: r.origPos,
            targetPos: tPos,
            targetSurface: tok.text || tok.surface || '',
            targetMorph: tok.morph || '',
            bracket: [L, R],
            inBracket: inBr,
            crossedAnchors: crossed,
            failedAxes: failMask,
            occupantsAtTarget: occs.map(o => ({
              arPos: o.arPos,
              arWord: o.arWord,
              strongsId: o.strongsId,
              clean: Boolean(o.st && o.st.overall),
              category: quickCatById.get(o.id)
            })),
            guardCheck: checkM5NonTrCompatibility(lang, r, tok, ctx, false) || 'PASS'
          });
        }
      }

      // ── BLOCK 2: STRONGS_0_MATCHES_IN_SOURCE ─────────────────────────────────
      if (cat === 'STRONGS_0_MATCHES_IN_SOURCE') {
        block2.total++;
        inc(block2.byLanguage, lang);

        if (lang === 'greek') {
          const dbSurf = stripGreekAccents(r.origSurface || '');
          const exactSurfTok = dbSurf ? nonTrTokens.find(t => stripGreekAccents(t.text || t.surface || '') === dbSurf) : null;
          if (exactSurfTok) {
            inc(block2.bySubCause, 'GREEK_EXACT_SURFACE_DIFF_STRONGS');
            inc(block2.topStrongsPairsWithExactConsonantMatch, `grk:${r.strongsId}->${exactSurfTok.lemma}`);
          } else {
            const inTr = trTokens.some(t => tokenMatchesStrongs('greek', r.strongsId, t));
            if (inTr) {
              inc(block2.bySubCause, 'GREEK_SBLGNT_MISSING_BUT_EXISTS_IN_TR');
            } else {
              const prevSbl = getVerseTokens(sources, b, ch, vs - 1, false) || [];
              const nextSbl = getVerseTokens(sources, b, ch, vs + 1, false) || [];
              const inAdj = prevSbl.some(t => tokenMatchesStrongs('greek', r.strongsId, t)) ||
                            nextSbl.some(t => tokenMatchesStrongs('greek', r.strongsId, t));
              if (inAdj) inc(block2.bySubCause, 'GREEK_ADJACENT_VERSE_VERSIFICATION');
              else {
                inc(block2.bySubCause, 'GREEK_NO_MATCH_TRANSLATIONAL_OR_WRONG_STRONGS');
                inc(block2.topStrongsNoMatchByLang, `grk:${r.strongsId} (${r.arWord})`);
              }
            }
          }
        } else {
          const dbCons = stripHebrewDiacritics(r.origSurface || '');
          const dbStripped = stripHebrewPrefixes(dbCons);
          const exactConsTok = dbCons ? nonTrTokens.find(t => stripHebrewDiacritics(t.text || t.surface || '') === dbCons) : null;
          if (exactConsTok) {
            const tokStr = extractOshbCoreStrongs(exactConsTok.lemma) || exactConsTok.lemma;
            if (exactConsTok.lemma && exactConsTok.lemma.includes('+')) {
              inc(block2.bySubCause, 'HEB_ARA_EXACT_CONSONANT_OSHB_COMPOUND_PLUS');
              inc(block2.topOshbCompoundPlusStrongs, `${r.strongsId}->${exactConsTok.lemma}`);
            } else {
              inc(block2.bySubCause, 'HEB_ARA_EXACT_CONSONANT_DIFF_STRONGS');
              inc(block2.topStrongsPairsWithExactConsonantMatch, `${lang}:${r.strongsId}->${tokStr}`);
            }
          } else {
            const prefTok = (dbStripped && dbStripped.length >= 2)
              ? nonTrTokens.find(t => stripHebrewPrefixes(stripHebrewDiacritics(t.text || t.surface || '')) === dbStripped)
              : null;
            if (prefTok) {
              const tokStr = extractOshbCoreStrongs(prefTok.lemma) || prefTok.lemma;
              if (prefTok.lemma && prefTok.lemma.includes('+')) {
                inc(block2.bySubCause, 'HEB_ARA_PREFIX_STRIPPED_OSHB_COMPOUND_PLUS');
              } else {
                inc(block2.bySubCause, 'HEB_ARA_PREFIX_STRIPPED_CONSONANT_MATCH');
                inc(block2.topStrongsPairsWithPrefixStrippedMatch, `${lang}:${r.strongsId}->${tokStr}`);
              }
            } else {
              const prevToks = getVerseTokens(sources, b, ch, vs - 1, false) || [];
              const nextToks = getVerseTokens(sources, b, ch, vs + 1, false) || [];
              const inAdj = prevToks.some(t => tokenMatchesStrongs(lang, r.strongsId, t)) ||
                            nextToks.some(t => tokenMatchesStrongs(lang, r.strongsId, t));
              if (inAdj) {
                inc(block2.bySubCause, 'HEB_ARA_ADJACENT_VERSE_VERSIFICATION');
              } else if (/^H900[1-9]$/.test(r.strongsId)) {
                inc(block2.bySubCause, 'HEB_ARA_LEGACY_H900X_PREFIX_CODE');
              } else {
                inc(block2.bySubCause, 'HEB_ARA_NO_MATCH_TRANSLATIONAL_OR_WRONG_STRONGS');
                inc(block2.topStrongsNoMatchByLang, `${lang}:${r.strongsId} (${r.arWord})`);
              }
            }
          }
        }
      }
    }
  }

  const report = {
    generatedAt: new Date().toISOString(),
    baseline: {
      version: 'v1.0.427+427',
      commit: '37af74285b5fb792c05a08ca9df6f1f4359b8071',
      dbSha256: '9fba816b04e9f2452b63e3b8c28f80e050d52e391a140e668ad539fc21fa0468'
    },
    block1_EXACT_MORPH_UNIQUE_BLOCKED_BY_ORDER_OR_OCC: {
      total: block1.total,
      byLanguage: block1.byLanguage,
      byFailedAxesMask: block1.byFailedAxesMask,
      byOrigPosRelation: block1.byOrigPosRelation,
      byBracketAndOccupancy: block1.byBracketAndOccupancy,
      byContentVsFunction: block1.byContentVsFunction,
      byCleanOccupantRelation: block1.byCleanOccupantRelation,
      byAlertedOccupantCategoryTop20: topN(block1.byAlertedOccupantCategory, 20),
      byAlertedOccupantTargetStatus: block1.byAlertedOccupantTargetStatus,
      byOutOfBracketDist: block1.byOutOfBracketDist,
      byOutOfBracketCrossed: block1.byOutOfBracketCrossed,
      byFreeGuardReasonTop25: topN(block1.byFreeGuardReason, 25),
      annotated30VerseSampleCount: block1.annotated30VerseSample.length,
      annotated30VerseSample: block1.annotated30VerseSample
    },
    block2_STRONGS_0_MATCHES_IN_SOURCE: {
      total: block2.total,
      byLanguage: block2.byLanguage,
      bySubCause: block2.bySubCause,
      top25StrongsPairsExactConsonant: topN(block2.topStrongsPairsWithExactConsonantMatch, 25),
      top25StrongsPairsPrefixStripped: topN(block2.topStrongsPairsWithPrefixStrippedMatch, 25),
      top20OshbCompoundPlus: topN(block2.topOshbCompoundPlusStrongs, 20),
      top25NoMatchStrongs: topN(block2.topStrongsNoMatchByLang, 25)
    },
    block3_remTR: {
      totalRemTr: block3.totalRemTr,
      byCategory: block3.byCategory,
      zeroMatchInTrBreakdown: block3.zeroMatchInTrBreakdown,
      top20ZeroMatchInTrStrongs: topN(block3.topZeroMatchInTrStrongs, 20),
      uniqueDeferredBreakdown: block3.uniqueDeferredBreakdown,
      uniqueDeferredFreeGuardOrDist: block3.uniqueDeferredFreeGuardOrDist,
      multiMatchInTrBreakdown: block3.multiMatchInTrBreakdown
    }
  };

  const outPath = path.join(repoRoot, 'scripts/engine_v2_0_m7_structural_diagnostic.json');
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.log('\nWrote structural diagnostic to:', outPath);
  console.log('\n=== BLOCK 1 (EXACT_MORPH_UNIQUE_BLOCKED_BY_ORDER_OR_OCC) ===');
  console.log('Total:', block1.total, '| By lang:', block1.byLanguage);
  console.log('By failedAxes:', block1.byFailedAxesMask);
  console.log('By origPosRel:', block1.byOrigPosRelation);
  console.log('By bracket&Occ:', block1.byBracketAndOccupancy);
  console.log('By cleanOccRel:', block1.byCleanOccupantRelation);
  console.log('By alertedOccTargetStatus:', block1.byAlertedOccupantTargetStatus);
  console.log('By outOfBracketCrossed:', block1.byOutOfBracketCrossed);
  console.log('Top 10 freeGuardReason:', topN(block1.byFreeGuardReason, 10));
  console.log('\n=== BLOCK 2 (STRONGS_0_MATCHES_IN_SOURCE) ===');
  console.log('Total:', block2.total, '| By lang:', block2.byLanguage);
  console.log('By subCause:', block2.bySubCause);
  console.log('\n=== BLOCK 3 (remTR) ===');
  console.log('Total:', block3.totalRemTr, '| By cat:', block3.byCategory);
  console.log('ZeroMatchInTR:', block3.zeroMatchInTrBreakdown);
  console.log('UniqueDeferred:', block3.uniqueDeferredBreakdown);
  console.log('MultiInTR:', block3.multiMatchInTrBreakdown);
}

main();
