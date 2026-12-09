/**
 * scripts/engine_v1_18_strict_monotonic_exact_triple.cjs
 *
 * Engine v1.18: Strict Monotonic Full-Verse Exact-Triple Bijection Re-Indexer
 * (Isolated trial on v398 DB: scratch/v398_approved_backup.db)
 *
 * STRICT INVARIANTS:
 *   1. Full-Verse Strict Monotonicity:
 *      Includes moved rows, already-clean rows, fixed neighbors, and ALL secondary
 *      component positions in word_mapping_strongs (and OSHB + compound ranges).
 *      A target position occupied by a neighbor is accepted ONLY if that neighbor is
 *      part of the SAME verse's moving set with its own resolved unique target, and
 *      the entire verse is updated atomically inside one transaction per verse.
 *   2. Identity & Content Lock:
 *      NEVER changes strongs_id, orig_surface, orig_morphology, orig_word, morph_*,
 *      edition (OSHB/SBLGNT only; TR strictly excluded), book/chapter/verse,
 *      relation_type, grammar_notes, or ar_word.
 *      ONLY updates word_mappings.orig_word_position, word_mappings.verified_locator,
 *      and word_mapping_strongs.orig_word_position (primary component).
 *   3. Explicit Exact-Triple Normalization:
 *      - Lexical: verifyHebrewStrongsAgainstLemma (OT, non-OSHB-+ compound) /
 *                 greekStrongsMatchesLemma (SBLGNT NT).
 *      - Surface: canonHebSurface (OT cantillation/punctuation strip) /
 *                 normGreekWord (NT NFC + lowercase + punctuation strip).
 *      - Morphology: exact string equality orig_morphology === tok.morph.
 *   4. Contextual Arabic-to-Source Proof:
 *      Every moved row MUST pass checkFullContextualGuards (POS, clitic, diacritized
 *      POS consistency) AND have >= 1 independent clean-corpus witness for
 *      (strongs_id, arWordVariant) in the verified clean corpus.
 *   5. Protected Registry & Exclusion:
 *      92 adjudicated verses are never touched. Output is written ONLY to an isolated
 *      copy (scratch/isolated_full_66books_engine_v1_18.db).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const {
  loadAllSources,
  OT_BOOK_MAP,
  TR_BOOK_OSIS_MAP,
  getBhsChapterVerse,
  isBiblicalAramaicVerse,
  verifyHebrewStrongsAgainstLemma,
  greekStrongsMatchesLemma,
  canonHebSurface,
  normGreekWord,
  findOshbCompoundSpanAt,
  deriveCanonicalMorphFields
} = require('./full_66_books_audit_helpers.cjs');
const {
  getSqlitePath,
  buildCleanCorpusWitnessIndex,
  checkFullContextualGuards
} = require('./engine_v1_11_atomic_closed_pair_swap.cjs');
const { canonArabicWord } = require('./whole_verse_general_repair_engine.cjs');
const {
  loadProtectedAdjudicatedVerses,
  computeProtectedRegistryFingerprint
} = require('./protected_adjudicated_registry.cjs');

function sha256File(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

function witnessArVariants(rawArWord) {
  const s = canonArabicWord(rawArWord);
  if (!s) return [];
  const out = new Set([s]);
  if (/^[وف]/.test(s) && s.length > 2) out.add(s.slice(1));
  for (const x of [...out]) {
    if (/^[بلك]/.test(x) && x.length > 3 && !x.startsWith('ال')) out.add(x.slice(1));
  }
  return [...out];
}

function getCleanWitnessCount(witnessIdx, arWord, strongsId) {
  if (!witnessIdx) return 99;
  let maxC = 0;
  for (const v of witnessArVariants(arWord)) {
    const c = witnessIdx.pairCount.get(`${strongsId}|${v}`) || 0;
    if (c > maxC) maxC = c;
  }
  return maxC;
}

function parseLocatorPositions(locator, origPos, wmsList) {
  const positions = new Set();
  if (origPos && origPos > 0) positions.add(origPos);
  if (locator) {
    const rangeM = /\.w(\d+)-w(\d+)$/.exec(locator);
    if (rangeM) {
      const a = parseInt(rangeM[1], 10);
      const b = parseInt(rangeM[2], 10);
      for (let k = Math.min(a, b); k <= Math.max(a, b); k++) positions.add(k);
    } else {
      const singleM = /\.w(\d+)$/.exec(locator);
      if (singleM) positions.add(parseInt(singleM[1], 10));
    }
  }
  for (const c of (wmsList || [])) {
    if (c.origPos && c.origPos > 0) positions.add(c.origPos);
  }
  return [...positions].sort((a, b) => a - b);
}

const HEX64_RE = /^[0-9a-f]{64}$/i;

function verifyProtectedFingerprintsEqual(preFp, postFp) {
  if (!preFp || !postFp) {
    throw new Error('PROTECTED_FINGERPRINT_MISSING: preFp or postFp is null/undefined');
  }
  const fields = ['wordMappingsSha256', 'wordMappingStrongsSha256'];
  for (const f of fields) {
    if (typeof preFp[f] !== 'string' || !HEX64_RE.test(preFp[f])) {
      throw new Error(`PROTECTED_FINGERPRINT_INVALID: preFp.${f} missing or not 64-hex (got ${String(preFp[f])})`);
    }
    if (typeof postFp[f] !== 'string' || !HEX64_RE.test(postFp[f])) {
      throw new Error(`PROTECTED_FINGERPRINT_INVALID: postFp.${f} missing or not 64-hex (got ${String(postFp[f])})`);
    }
    if (preFp[f] !== postFp[f]) {
      throw new Error(`PROTECTED_FINGERPRINT_MISMATCH: ${f} changed (${preFp[f]} !== ${postFp[f]})`);
    }
  }
  return {
    identical: true,
    wordMappingsSha256: postFp.wordMappingsSha256,
    wordMappingStrongsSha256: postFp.wordMappingStrongsSha256
  };
}

const CANONICAL_SINGLE_LOCATOR_RE = /^(OSHB|SBLGNT):B(\d+)\.C(\d+)\.V(\d+)\.w(\d+)$/;

function validateOldLocatorIdentity(r, { book, ch, vs, bhsCh, bhsVs, isGreek }) {
  if (!r || !r.locator || typeof r.locator !== 'string') {
    return 'MISSING_OLD_LOCATOR';
  }
  const m = CANONICAL_SINGLE_LOCATOR_RE.exec(r.locator.trim());
  if (!m) {
    return `MALFORMED_OLD_LOCATOR(${r.locator})`;
  }
  const [, edition, bStr, cStr, vStr, wStr] = m;
  const expectedEd = isGreek ? 'SBLGNT' : 'OSHB';
  if (edition !== expectedEd) {
    return `EDITION_MISMATCH(${edition}!=${expectedEd})`;
  }
  const locB = parseInt(bStr, 10);
  const locC = parseInt(cStr, 10);
  const locV = parseInt(vStr, 10);
  const locW = parseInt(wStr, 10);
  if (locB !== book) {
    return `BOOK_MISMATCH(B${locB}!=B${book})`;
  }
  const cvMatchesBhs = (locC === bhsCh && locV === bhsVs);
  const cvMatchesAr = (!isGreek && locC === ch && locV === vs);
  if (!cvMatchesBhs && !cvMatchesAr) {
    return `CHAPTER_VERSE_MISMATCH(C${locC}.V${locV}!=C${bhsCh}.V${bhsVs})`;
  }
  if (!r.origPos || r.origPos <= 0 || locW !== r.origPos) {
    return `OLD_POS_MISMATCH(locW=${locW}!=origPos=${r.origPos})`;
  }
  if (r.wms && r.wms.length === 1 && r.wms[0].origPos !== r.origPos) {
    return `OLD_WMS_POS_MISMATCH(wmsPos=${r.wms[0].origPos}!=origPos=${r.origPos})`;
  }
  return null;
}

const AR_VALID_CONJ_OR_COMPLEMENTIZER_RE = /^(?:[وف])?(?:و|ف|ثم|او|ام|بل|لكن|اما|ايضا|كي|لكي|لئلا|حتى|اذا|اذ|لو|لولا|كما|بينما|لما|انما|حيث|الا|(?:ل|ب)?ان(?:ي|ني|ك|كم|كن|كما|ه|ها|هم|هن|هما|نا)?|لكن(?:ي|ني|ك|كم|كن|كما|ه|ها|هم|هن|هما|نا)?)$/;

function checkPureConjunctionArabicGuard(arWord, derived) {
  if (!derived || derived.morphPos !== 'conjunction') return null;
  const arClean = canonArabicWord(arWord);
  if (!arClean || !AR_VALID_CONJ_OR_COMPLEMENTIZER_RE.test(arClean)) {
    return `DEFERRED_PURE_CONJ_ON_CONTENT_WORD(ar=${arClean})`;
  }
  return null;
}

/**
 * Pure, testable verse-level evaluator for Engine v1.18.
 * Returns { accepted: boolean, reason: string|null, moves: Array, candidatePoolCount: number }
 */
function evaluateVerseStrictMonotonicExactTriple({
  book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx
}) {
  if (isProtected) return { accepted: false, reason: 'DEFERRED_PROTECTED_VERSE', moves: [], inStrictPool: false };
  if (!tokens || tokens.length === 0) return { accepted: false, reason: 'DEFERRED_NO_SOURCE_TOKENS', moves: [], inStrictPool: false };

  const isGreek = lang === 'greek';
  const expectedEditionPrefix = isGreek ? 'SBLGNT:' : 'OSHB:';
  const expectedMorphSource = isGreek ? 'morphgnt_sblgnt' : 'oshb_wlc';

  const nonSynt = rows.filter(r => {
    const isSynt = r.morphPos === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'));
    return !isSynt;
  });

  const cleanRows = nonSynt.filter(r => r.st && r.st.overall);
  const alertedRows = nonSynt.filter(r => r.st && !r.st.overall);
  if (alertedRows.length === 0) {
    return { accepted: false, reason: 'ALREADY_CLEAN', moves: [], inStrictPool: false };
  }

  // Edition & relation guards
  for (const r of alertedRows) {
    if ((r.locator && r.locator.startsWith('TR:')) || r.morphSource === 'morphgnt_tr' || r.verifiedSource === 'morphgnt_tr') {
      return { accepted: false, reason: 'DEFERRED_EDITION_TR_EXCLUDED', moves: [], inStrictPool: false };
    }
    if (r.morphSource && r.morphSource !== expectedMorphSource) {
      return { accepted: false, reason: 'DEFERRED_EDITION_MISMATCH', moves: [], inStrictPool: false };
    }
    if (r.verifiedSource && r.verifiedSource !== expectedMorphSource) {
      return { accepted: false, reason: 'DEFERRED_EDITION_MISMATCH', moves: [], inStrictPool: false };
    }
    if (r.locator && !r.locator.startsWith(expectedEditionPrefix) && /^(OSHB|SBLGNT|TR):/.test(r.locator)) {
      return { accepted: false, reason: 'DEFERRED_EDITION_MISMATCH', moves: [], inStrictPool: false };
    }
    if (r.relType === 'compound_phrase') {
      return { accepted: false, reason: 'DEFERRED_COMPOUND_PHRASE', moves: [], inStrictPool: false };
    }
    const oldLocErr = validateOldLocatorIdentity(r, { book, ch, vs, bhsCh, bhsVs, isGreek });
    if (oldLocErr) {
      return { accepted: false, reason: `DEFERRED_INVALID_OR_MISMATCHED_OLD_LOCATOR:${oldLocErr}`, moves: [], inStrictPool: false };
    }
  }

  // Build fixed occupied positions from ALL clean rows AND ALL their WMS components (primary + secondary)
  const fixedOccupied = new Set();
  const cleanSpans = [];
  for (const r of cleanRows) {
    const posArr = parseLocatorPositions(r.locator, r.origPos, r.wms);
    for (const p of posArr) fixedOccupied.add(p);
    if (posArr.length > 0) {
      cleanSpans.push({ arPos: r.arPos, minPos: posArr[0], maxPos: posArr[posArr.length - 1], id: r.id });
    }
  }

  // Check single-primary WMS invariant on every alerted row
  for (const r of alertedRows) {
    const wms = r.wms || [];
    if (wms.length !== 1 || wms[0].role !== 'primary' || wms[0].strongsId !== r.strongsId) {
      return { accepted: false, reason: 'DEFERRED_MULTI_OR_NON_PRIMARY_WMS', moves: [], inStrictPool: false };
    }
    if (r.st.lexical || !r.strongsId || !r.origSurface || !r.origMorph) {
      return { accepted: false, reason: 'DEFERRED_NOT_DISPLACED_EXACT_TRIPLE', moves: [], inStrictPool: false };
    }
  }

  // Match each alerted row by exact triple (strongs_id, normalized surface, exact morph)
  const rawMoves = [];
  const normSurf = (s) => isGreek ? normGreekWord(s || '') : canonHebSurface(s || '');

  for (const r of alertedRows) {
    const ns = normSurf(r.origSurface);
    const matches = [];
    for (const t of tokens) {
      if (!isGreek && findOshbCompoundSpanAt(tokens, t.index)) continue;
      const lexOk = isGreek
        ? (t.lemma && greekStrongsMatchesLemma(r.strongsId, t.lemma))
        : (t.lemma && verifyHebrewStrongsAgainstLemma(r.strongsId, t.lemma, r.origMorph));
      if (!lexOk) continue;
      const tSurf = isGreek
        ? normSurf(t.surfaceClean || t.surfaceNorm || t.surfacePunct || t.surface || '')
        : normSurf(t.text || t.surface || '');
      if (tSurf === ns && (t.morph || '') === r.origMorph) {
        matches.push(t);
      }
    }

    if (matches.length === 0) {
      return { accepted: false, reason: 'DEFERRED_NO_EXACT_TRIPLE_MATCH', moves: [], inStrictPool: false };
    }
    if (matches.length > 1) {
      return { accepted: false, reason: 'DEFERRED_REPEATED_EXACT_TRIPLE_IN_SOURCE', moves: [], inStrictPool: false };
    }
    const targetTok = matches[0];
    if (fixedOccupied.has(targetTok.index)) {
      return { accepted: false, reason: 'DEFERRED_EXTERNAL_CLAIMANT_OCCUPIES_TARGET', moves: [], inStrictPool: false };
    }
    if (targetTok.index === r.origPos) {
      return { accepted: false, reason: 'DEFERRED_ALREADY_AT_TARGET_POS', moves: [], inStrictPool: false };
    }
    rawMoves.push({ row: r, targetTok, targetPos: targetTok.index });
  }

  // Strict 1-to-1 bijection across all alerted rows in the verse
  const targetSet = new Set(rawMoves.map(m => m.targetPos));
  if (targetSet.size !== rawMoves.length) {
    return { accepted: false, reason: 'DEFERRED_BIJECTION_COLLISION', moves: [], inStrictPool: false };
  }

  // Full-verse strict monotonicity across ALL clean anchors (incl. secondary WMS spans) + ALL moved rows
  const combined = [
    ...cleanSpans,
    ...rawMoves.map(m => ({ arPos: m.row.arPos, minPos: m.targetPos, maxPos: m.targetPos, id: m.row.id }))
  ];
  combined.sort((a, b) => a.arPos - b.arPos);
  for (let i = 1; i < combined.length; i++) {
    if (combined[i].minPos <= combined[i - 1].maxPos) {
      return { accepted: false, reason: 'DEFERRED_ANCHOR_CROSSING_OR_NON_MONOTONIC', moves: [], inStrictPool: false };
    }
  }

  // At this point, the verse is in the Strict Monotonic Exact-Triple Bijection candidate pool (~1,711 rows / 488 verses)
  // Now enforce Contextual Arabic-to-Source Proof on EVERY moved row in the verse!
  const finalMoves = [];
  for (const m of rawMoves) {
    const r = m.row;
    const tok = m.targetTok;
    const derived = deriveCanonicalMorphFields(lang, tok.morph, false, r);
    if (!derived || !derived.morphPos) {
      return { accepted: false, reason: 'DEFERRED_MORPH_DERIVATION_FAIL', moves: [], inStrictPool: true, poolCount: rawMoves.length };
    }
    const guardRej = checkFullContextualGuards(r, tok, derived, isGreek, witnessIdx)
      || checkPureConjunctionArabicGuard(r.arWord, derived);
    if (guardRej) {
      return { accepted: false, reason: `DEFERRED_CONTEXTUAL_GUARD:${guardRej}`, moves: [], inStrictPool: true, poolCount: rawMoves.length };
    }
    const wCount = getCleanWitnessCount(witnessIdx, r.arWord, r.strongsId);
    if (wCount < 1) {
      return { accepted: false, reason: 'DEFERRED_ZERO_CLEAN_ARABIC_WITNESS', moves: [], inStrictPool: true, poolCount: rawMoves.length };
    }

    const newLocator = isGreek
      ? `SBLGNT:B${book}.C${ch}.V${vs}.w${m.targetPos}`
      : `OSHB:B${book}.C${bhsCh}.V${bhsVs}.w${m.targetPos}`;

    finalMoves.push({
      id: r.id,
      arPos: r.arPos,
      arWord: r.arWord,
      strongsId: r.strongsId,
      origSurface: r.origSurface,
      origMorph: r.origMorph,
      fromPos: r.origPos,
      toPos: m.targetPos,
      fromLocator: r.locator,
      toLocator: newLocator,
      wmsPrimaryId: r.wms[0].id,
      cleanWitnessCount: wCount
    });
  }

  return { accepted: true, reason: null, moves: finalMoves, inStrictPool: true, poolCount: rawMoves.length };
}

function runIsolatedV18() {
  const t0 = Date.now();
  const ROOT = path.resolve(__dirname, '..');
  const BASE_DB = path.join(ROOT, 'scratch/v398_approved_backup.db');
  const OUT_DB = path.join(ROOT, 'scratch/isolated_full_66books_engine_v1_18.db');
  const STATUS_DUMP = path.join(ROOT, 'scratch/v398_status_cached.tsv');
  const AUDITOR = path.join(ROOT, 'scripts/audit_full_66_books_readonly.cjs');
  const DIFF_PATH = path.join(ROOT, 'scripts/engine_v1_18_frozen_diff.jsonl');
  const SUMMARY_PATH = path.join(ROOT, 'scripts/engine_v1_18_summary.json');
  const sqlitePath = getSqlitePath(ROOT);

  if (!fs.existsSync(BASE_DB)) throw new Error(`Missing base DB: ${BASE_DB}`);
  const baseSha = sha256File(BASE_DB);

  // Copy untouched v398 DB to isolated target
  fs.copyFileSync(BASE_DB, OUT_DB);

  if (!fs.existsSync(STATUS_DUMP)) {
    console.log('Generating v398 baseline status dump...');
    execFileSync(process.execPath, [AUDITOR, '--dump-status', STATUS_DUMP], {
      env: { ...process.env, AUDIT_DB_PATH: BASE_DB },
      maxBuffer: 64 * 1024 * 1024
    });
  }

  const statusMap = new Map();
  for (const l of fs.readFileSync(STATUS_DUMP, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const [id, , , overall, lex, surf, morph, loc] = l.split('\t');
    statusMap.set(id, {
      overall: overall === '1', lexical: lex === '1', lemmaSurface: surf === '1', morphology: morph === '1', sourceLocator: loc === '1'
    });
  }

  function queryToFile(dbPath, sql, outPath) {
    const sf = outPath + '.sql';
    fs.writeFileSync(sf, `.mode list\n.separator "|"\n.output ${outPath.replace(/\\/g, '/')}\n${sql}\n.output stdout\n`, 'utf8');
    try {
      execFileSync(sqlitePath, [dbPath], { input: `.read ${sf.replace(/\\/g, '/')}\n`, maxBuffer: 128 * 1024 * 1024 });
      return fs.readFileSync(outPath, 'utf8');
    } finally {
      try { fs.unlinkSync(sf); } catch (_) {}
      try { fs.unlinkSync(outPath); } catch (_) {}
    }
  }

  console.log('Loading sources, protected registry, and v398 word_mappings + word_mapping_strongs...');
  const { oshbByBook, sblByBook } = loadAllSources();
  const protectedSet = loadProtectedAdjudicatedVerses();
  const preProtFp = computeProtectedRegistryFingerprint(OUT_DB, protectedSet);

  const wmsRaw = queryToFile(BASE_DB, `
    SELECT rowid, mapping_id, COALESCE(strongs_id,''), COALESCE(link_role,''), COALESCE(orig_word_position,'')
    FROM word_mapping_strongs
    ORDER BY mapping_id, link_order;
  `, path.join(ROOT, 'scratch/tmp_v18_wms.txt'));
  const wmsByMapping = new Map();
  for (const l of wmsRaw.split('\n')) {
    if (!l) continue;
    const [id, mid, sid, role, opos] = l.split('|');
    if (!wmsByMapping.has(mid)) wmsByMapping.set(mid, []);
    wmsByMapping.get(mid).push({
      id, strongsId: sid || null, role: role || null, origPos: opos ? parseInt(opos, 10) : null
    });
  }

  const wmRaw = queryToFile(BASE_DB, `
    SELECT vr.book_id, vr.chapter_num, vr.verse_num, wm.id, wm.ar_word_position, wm.ar_word,
           COALESCE(wm.strongs_id,''), COALESCE(wm.orig_word_position,''), COALESCE(wm.verified_locator,''),
           COALESCE(wm.orig_surface,''), COALESCE(wm.orig_morphology,''), COALESCE(wm.morph_pos,''),
           COALESCE(wm.morph_source,''), COALESCE(wm.verified_source,''), COALESCE(wm.relation_type,'')
    FROM verses vr
    JOIN word_mappings wm ON wm.verse_id = vr.id
    ORDER BY vr.book_id, vr.chapter_num, vr.verse_num, wm.ar_word_position;
  `, path.join(ROOT, 'scratch/tmp_v18_wm.txt'));

  const allRows = [];
  const versesMap = new Map();
  for (const l of wmRaw.split('\n')) {
    if (!l) continue;
    const p = l.split('|');
    const b = parseInt(p[0], 10), ch = parseInt(p[1], 10), vs = parseInt(p[2], 10);
    const vk = `${b}:${ch}:${vs}`;
    const row = {
      id: p[3], arPos: parseInt(p[4], 10), arWord: p[5],
      strongsId: p[6] || null, origPos: p[7] ? parseInt(p[7], 10) : null,
      locator: p[8] || null, origSurface: p[9] || null, origMorph: p[10] || null,
      morphPos: p[11] || null, morphSource: p[12] || null, verifiedSource: p[13] || null,
      relType: p[14] || null,
      wms: wmsByMapping.get(p[3]) || [],
      st: statusMap.get(p[3])
    };
    allRows.push(row);
    if (!versesMap.has(vk)) versesMap.set(vk, { book: b, ch, vs, rows: [] });
    versesMap.get(vk).rows.push(row);
  }

  console.log('Building clean-corpus Arabic witness index from 185,367 verified clean records...');
  const witnessIdx = buildCleanCorpusWitnessIndex(allRows, statusMap);

  const strictPoolStats = { verses: 0, rows: 0, byLang: { hebrew: 0, aramaic: 0, greek: 0 } };
  const acceptedStats = { verses: 0, rows: 0, byLang: { hebrew: 0, aramaic: 0, greek: 0 } };
  const deferredFromStrictPool = {};
  const deferredFromStrictPoolRows = {};
  const diffLines = [];
  const sqlChunks = [];

  for (const [vk, vObj] of versesMap.entries()) {
    const { book, ch, vs, rows } = vObj;
    const lang = book >= 40 ? 'greek' : (isBiblicalAramaicVerse(book, ch, vs) ? 'aramaic' : 'hebrew');
    const bk = book <= 39 ? OT_BOOK_MAP[book] : TR_BOOK_OSIS_MAP[book];
    let tokens = null;
    let bhsCh = ch, bhsVs = vs;
    if (book <= 39) {
      [bhsCh, bhsVs] = getBhsChapterVerse(book, ch, vs);
      tokens = oshbByBook[book] ? oshbByBook[book].get(`${bk}.${bhsCh}.${bhsVs}`) : null;
    } else {
      tokens = sblByBook[book] ? sblByBook[book].get(`${ch}:${vs}`) : null;
    }

    const res = evaluateVerseStrictMonotonicExactTriple({
      book, ch, vs, bhsCh, bhsVs, lang, tokens, rows,
      isProtected: protectedSet.has(vk),
      witnessIdx
    });

    if (res.inStrictPool) {
      strictPoolStats.verses++;
      strictPoolStats.rows += res.poolCount;
      strictPoolStats.byLang[lang] += res.poolCount;
    }

    if (res.accepted) {
      acceptedStats.verses++;
      acceptedStats.rows += res.moves.length;
      acceptedStats.byLang[lang] += res.moves.length;

      // Build atomic per-verse SQL transaction (ONLY position + locator + primary wms position!)
      const stmts = ['BEGIN TRANSACTION;'];
      for (const m of res.moves) {
        const escLoc = m.toLocator.replace(/'/g, "''");
        const escId = m.id.replace(/'/g, "''");
        stmts.push(`UPDATE word_mappings SET orig_word_position = ${m.toPos}, verified_locator = '${escLoc}' WHERE id = '${escId}';`);
        stmts.push(`UPDATE word_mapping_strongs SET orig_word_position = ${m.toPos} WHERE mapping_id = '${escId}' AND link_role = 'primary';`);
        diffLines.push(JSON.stringify({
          verseKey: vk,
          ref: `${bk} ${ch}:${vs}`,
          lang,
          id: m.id,
          arPos: m.arPos,
          arWord: m.arWord,
          strongsId: m.strongsId,
          origSurface: m.origSurface,
          origMorph: m.origMorph,
          before: { orig_word_position: m.fromPos, verified_locator: m.fromLocator },
          after: { orig_word_position: m.toPos, verified_locator: m.toLocator },
          cleanWitnessCount: m.cleanWitnessCount
        }));
      }
      stmts.push('COMMIT;');
      sqlChunks.push(stmts.join('\n'));
    } else if (res.inStrictPool) {
      const reasonKey = res.reason || 'DEFERRED_UNKNOWN';
      deferredFromStrictPool[reasonKey] = (deferredFromStrictPool[reasonKey] || 0) + 1;
      deferredFromStrictPoolRows[reasonKey] = (deferredFromStrictPoolRows[reasonKey] || 0) + res.poolCount;
    }
  }

  // Freeze diff manifest BEFORE applying SQL
  fs.writeFileSync(DIFF_PATH, diffLines.join('\n') + (diffLines.length ? '\n' : ''), 'utf8');
  const diffSha = sha256File(DIFF_PATH);

  // Apply atomic per-verse transactions to isolated DB
  if (sqlChunks.length > 0) {
    const sqlFile = path.join(ROOT, 'scratch/tmp_v18_apply.sql');
    fs.writeFileSync(sqlFile, sqlChunks.join('\n') + '\n', 'utf8');
    try {
      execFileSync(sqlitePath, [OUT_DB], { input: `.read ${sqlFile.replace(/\\/g, '/')}\n`, maxBuffer: 64 * 1024 * 1024 });
    } finally {
      try { fs.unlinkSync(sqlFile); } catch (_) {}
    }
  }

  const postProtFp = computeProtectedRegistryFingerprint(OUT_DB, protectedSet);
  const protVerification = verifyProtectedFingerprintsEqual(preProtFp, postProtFp);
  const outSha = sha256File(OUT_DB);

  const summary = {
    engine: 'Engine v1.18.1 (Strict Monotonic Full-Verse Exact-Triple Bijection)',
    generatedAt: new Date().toISOString(),
    baseDbVersion: 'v398',
    baseDbSha256: baseSha,
    isolatedDbPath: 'scratch/isolated_full_66books_engine_v1_18.db',
    isolatedDbSha256: outSha,
    frozenDiffPath: 'scripts/engine_v1_18_frozen_diff.jsonl',
    frozenDiffSha256: diffSha,
    allowedNormalizationSpec: {
      lexicalOT: 'verifyHebrewStrongsAgainstLemma(strongs_id, tok.lemma, orig_morphology), excluding OSHB + compounds',
      lexicalNT: 'greekStrongsMatchesLemma(strongs_id, tok.lemma) on SBLGNT only (TR excluded)',
      surfaceOT: 'canonHebSurface(orig_surface) === canonHebSurface(tok.text) (cantillation/punctuation strip, preserves letters/nikkud)',
      surfaceNT: 'normGreekWord(orig_surface) === normGreekWord(tok.surfaceClean|surfaceNorm|surfacePunct) (NFC + lowercase + punctuation strip)',
      morphology: 'exact string equality orig_morphology === tok.morph',
      oldLocatorIdentityLock: 'strict ^(OSHB|SBLGNT):B{book}.C{bhsCh|ch}.V{bhsVs|vs}.w{origPos}$ + primary wms pos agreement (allows out-of-bounds origPos within same verse)',
      contextualArabicProof: 'checkFullContextualGuards + checkPureConjunctionArabicGuard + cleanWitnessCount(strongs_id, arWordVariant) >= 1'
    },
    strictMonotonicCandidatePool: strictPoolStats,
    accepted: acceptedStats,
    deferredFromStrictPoolVersesByReason: deferredFromStrictPool,
    deferredFromStrictPoolRowsByReason: deferredFromStrictPoolRows,
    protectedRegistry92VersesIdentical: protVerification.identical,
    protectedWordMappingsSha256: protVerification.wordMappingsSha256,
    protectedWordMappingStrongsSha256: protVerification.wordMappingStrongsSha256,
    elapsedMs: Date.now() - t0
  };

  fs.writeFileSync(SUMMARY_PATH, JSON.stringify(summary, null, 2) + '\n', 'utf8');
  console.log('\n=== ENGINE v1.18 ISOLATED TRIAL SUMMARY ===');
  console.log(JSON.stringify(summary, null, 2));
}

if (require.main === module) {
  runIsolatedV18();
}

module.exports = {
  evaluateVerseStrictMonotonicExactTriple,
  validateOldLocatorIdentity,
  verifyProtectedFingerprintsEqual,
  getCleanWitnessCount,
  parseLocatorPositions
};
