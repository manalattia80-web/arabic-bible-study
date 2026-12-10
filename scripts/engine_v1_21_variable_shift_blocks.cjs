/**
 * scripts/engine_v1_21_variable_shift_blocks.cjs
 *
 * Engine v1.21: Isolated 3-Case Runner on Approved v400 DB (scratch/v400_approved_backup.db)
 *
 * Measures and freezes THREE isolated cases (v400 DB NEVER mutated):
 *   - Case 1 (v1.20.1 Uniform-Shift Engine re-run on v400):
 *       scripts/engine_v1_21_case1_v120_on_v400_frozen_diff.jsonl
 *       scratch/isolated_v1_21_case1_v120_on_v400.db
 *   - Case 2 (v1.21 Variable-Shift Monotonic Blocks only):
 *       scripts/engine_v1_21_case2_variable_shift_frozen_diff.jsonl
 *       scratch/isolated_v1_21_case2_variable_shift.db
 *   - Case 3 (Deduplicated Union of Case 1 + Case 2):
 *       scripts/engine_v1_21_case3_union_frozen_diff.jsonl
 *       scratch/isolated_v1_21_case3_union.db
 *
 * Also documents the exact isolated effect of the AR_VALID_CONJ_RE normalization fix
 * (حتى -> حت[ىي], e.g. Exod 3:11 #10 "وَحَتَّى" -> وحتي) separately!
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
  verifyHebrewStrongsAgainstLemma,
  greekStrongsMatchesLemma,
  canonHebSurface,
  normGreekWord,
  findOshbCompoundSpanAt
} = require('./full_66_books_audit_helpers.cjs');
const { getSqlitePath } = require('./engine_v1_11_atomic_closed_pair_swap.cjs');
const {
  loadProtectedAdjudicatedVerses,
  computeProtectedRegistryFingerprint
} = require('./protected_adjudicated_registry.cjs');
const {
  validateOldLocatorIdentity,
  verifyProtectedFingerprintsEqual,
  parseLocatorPositions
} = require('./engine_v1_18_strict_monotonic_exact_triple.cjs');
const {
  evaluateVerseUniformShiftBlocks,
  buildOutsideVerseCleanWitnessIndex,
  checkV120ContextualGuards
} = require('./engine_v1_20_uniform_shift_blocks.cjs');
const { canonArabicWord } = require('./whole_verse_general_repair_engine.cjs');

function sha256File(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

/**
 * Pure, testable verse-level evaluator for Engine v1.21 Variable-Shift Monotonic Exact-Triple Blocks.
 * Requires >= 2 contiguous alerted non-syntactic rows, EVERY row unique exact-triple in source verse,
 * Δ != 0, >= 2 distinct Δ values (variable shift), strictly increasing targetPos, full outside-block
 * reservation (incl. alerted neighbors & real WMS on AR_SYNTACTIC), full-verse monotonicity,
 * identity/edition lock, all contextual guards through v1.20.1 + normalized AR_VALID_CONJ_RE,
 * and independent outside-verse clean witness (strictly rejecting null witnessIdx).
 */
function evaluateVerseVariableShiftBlocks({
  book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx
}) {
  const vk = `${book}:${ch}:${vs}`;
  if (isProtected) {
    return { acceptedBlocks: [], deferredBlocks: [], moves: [], verseReason: 'DEFERRED_PROTECTED_VERSE' };
  }
  if (!tokens || tokens.length === 0) {
    return { acceptedBlocks: [], deferredBlocks: [], moves: [], verseReason: 'DEFERRED_NO_SOURCE_TOKENS' };
  }

  const isGreek = lang === 'greek';
  const expectedEditionPrefix = isGreek ? 'SBLGNT:' : 'OSHB:';
  const expectedMorphSource = isGreek ? 'morphgnt_sblgnt' : 'oshb_wlc';
  const normSurf = (s) => isGreek ? normGreekWord(s || '') : canonHebSurface(s || '');

  const nonSynt = rows
    .filter(r => !(r.morphPos === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'))))
    .sort((a, b) => a.arPos - b.arPos);

  if (!nonSynt.some(r => r.st && !r.st.overall)) {
    return { acceptedBlocks: [], deferredBlocks: [], moves: [], verseReason: 'ALREADY_CLEAN' };
  }

  const rowAnalysis = nonSynt.map(r => {
    const isClean = !!(r.st && r.st.overall);
    if (isClean) return { row: r, isClean: true, eligible: false, delta: null, targetTok: null };
    if ((r.locator && r.locator.startsWith('TR:')) || r.morphSource === 'morphgnt_tr' || r.verifiedSource === 'morphgnt_tr') {
      return { row: r, isClean: false, eligible: false, delta: null, targetTok: null };
    }
    if ((r.morphSource && r.morphSource !== expectedMorphSource) || (r.verifiedSource && r.verifiedSource !== expectedMorphSource)) {
      return { row: r, isClean: false, eligible: false, delta: null, targetTok: null };
    }
    if (r.locator && !r.locator.startsWith(expectedEditionPrefix) && /^(OSHB|SBLGNT|TR):/.test(r.locator)) {
      return { row: r, isClean: false, eligible: false, delta: null, targetTok: null };
    }
    if (r.relType === 'compound_phrase') {
      return { row: r, isClean: false, eligible: false, delta: null, targetTok: null };
    }
    const wms = r.wms || [];
    if (wms.length !== 1 || wms[0].role !== 'primary' || wms[0].strongsId !== r.strongsId) {
      return { row: r, isClean: false, eligible: false, delta: null, targetTok: null };
    }
    if (validateOldLocatorIdentity(r, { book, ch, vs, bhsCh, bhsVs, isGreek })) {
      return { row: r, isClean: false, eligible: false, delta: null, targetTok: null };
    }
    if (!r.strongsId || !r.origSurface || !r.origMorph) {
      return { row: r, isClean: false, eligible: false, delta: null, targetTok: null };
    }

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
      if (tSurf === ns && (t.morph || '') === r.origMorph) matches.push(t);
    }
    if (matches.length !== 1) {
      return { row: r, isClean: false, eligible: false, delta: null, targetTok: null };
    }
    const targetTok = matches[0];
    const delta = targetTok.index - r.origPos;
    if (delta === 0) {
      return { row: r, isClean: false, eligible: false, delta: 0, targetTok };
    }
    return { row: r, isClean: false, eligible: true, delta, targetTok, targetPos: targetTok.index };
  });

  // Partition into maximal contiguous eligible runs (len >= 2, Δ != 0), keeping ONLY variable-shift blocks (>= 2 distinct Δ)
  const rawBlocks = [];
  let cur = [];
  for (const item of rowAnalysis) {
    if (item.eligible) {
      cur.push(item);
    } else {
      if (cur.length >= 2 && new Set(cur.map(x => x.delta)).size >= 2) rawBlocks.push(cur);
      cur = [];
    }
  }
  if (cur.length >= 2 && new Set(cur.map(x => x.delta)).size >= 2) rawBlocks.push(cur);

  if (rawBlocks.length === 0) {
    return { acceptedBlocks: [], deferredBlocks: [], moves: [], verseReason: 'NO_VARIABLE_SHIFT_BLOCK' };
  }

  const validatedBlocks = [];
  const deferredBlocks = [];

  for (let bi = 0; bi < rawBlocks.length; bi++) {
    const blk = rawBlocks[bi];
    const deltas = blk.map(x => x.delta);
    const deltaSeq = deltas.map(d => (d > 0 ? `+${d}` : String(d))).join(',');
    const allPos = deltas.every(d => d > 0);
    const allNeg = deltas.every(d => d < 0);
    const signClass = allPos ? 'all_positive' : (allNeg ? 'all_negative' : 'mixed_sign');
    const blkIds = new Set(blk.map(x => x.row.id));

    // 1. Internal bijection & strict monotonicity inside the block
    const targetSet = new Set(blk.map(x => x.targetPos));
    if (targetSet.size !== blk.length) {
      deferredBlocks.push({ blockIndex: bi, length: blk.length, deltaSeq, signClass, reason: 'DEFERRED_BLOCK_INTERNAL_COLLISION', rowIds: [...blkIds] });
      continue;
    }
    let monoOk = true;
    for (let k = 1; k < blk.length; k++) {
      if (blk[k].targetPos <= blk[k - 1].targetPos) { monoOk = false; break; }
    }
    if (!monoOk) {
      deferredBlocks.push({ blockIndex: bi, length: blk.length, deltaSeq, signClass, reason: 'DEFERRED_BLOCK_INTERNAL_NON_MONOTONIC', rowIds: [...blkIds] });
      continue;
    }

    // 2. Full outside-block reservation (incl. alerted neighbors & real WMS on AR_SYNTACTIC)
    const outsideOccupied = new Set();
    const outsideSpans = [];
    for (const r of rows) {
      if (blkIds.has(r.id)) continue;
      const isSynt = r.morphPos === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'));
      let posArr;
      if (isSynt) {
        const realWmsPos = new Set();
        for (const c of (r.wms || [])) {
          if (c.origPos && c.origPos > 0 && c.strongsId && /^[HG]\d+/.test(c.strongsId)) {
            realWmsPos.add(c.origPos);
          }
        }
        posArr = [...realWmsPos].sort((a, b) => a - b);
      } else {
        posArr = parseLocatorPositions(r.locator, r.origPos, r.wms);
      }
      for (const p of posArr) outsideOccupied.add(p);
      if (posArr.length > 0) {
        outsideSpans.push({ id: r.id, arPos: r.arPos, minPos: posArr[0], maxPos: posArr[posArr.length - 1], isClean: !!(r.st && r.st.overall) });
      }
    }

    let colRej = null;
    for (const x of blk) {
      if (outsideOccupied.has(x.targetPos)) {
        colRej = `DEFERRED_TARGET_OCCUPIED_BY_OUTSIDE_ROW_OR_WMS(row=#${x.row.arPos}->w${x.targetPos})`;
        break;
      }
    }
    if (colRej) {
      deferredBlocks.push({ blockIndex: bi, length: blk.length, deltaSeq, signClass, reason: colRej, rowIds: [...blkIds] });
      continue;
    }

    // 3. Full-verse strict monotonicity against ALL outside rows
    let crossRej = null;
    for (const x of blk) {
      for (const o of outsideSpans) {
        if (o.arPos < x.row.arPos && o.maxPos >= x.targetPos) {
          crossRej = `DEFERRED_CROSSES_OUTSIDE_NEIGHBOR(moved=#${x.row.arPos}->w${x.targetPos},outside=#${o.arPos}@w${o.maxPos},clean=${o.isClean})`;
          break;
        }
        if (o.arPos > x.row.arPos && o.minPos <= x.targetPos) {
          crossRej = `DEFERRED_CROSSES_OUTSIDE_NEIGHBOR(moved=#${x.row.arPos}->w${x.targetPos},outside=#${o.arPos}@w${o.minPos},clean=${o.isClean})`;
          break;
        }
      }
      if (crossRej) break;
    }
    if (crossRej) {
      deferredBlocks.push({ blockIndex: bi, length: blk.length, deltaSeq, signClass, reason: crossRej, rowIds: [...blkIds] });
      continue;
    }

    // 4. Contextual guards through v1.20.1 + normalized AR_VALID_CONJ_RE + outside-verse clean witness
    let ctxRej = null;
    const blockMoves = [];
    for (const x of blk) {
      const r = x.row;
      const g = checkV120ContextualGuards(r, x.targetTok, lang, vk, witnessIdx);
      if (!g.ok) { ctxRej = g.reason; break; }
      const newLocator = isGreek
        ? `SBLGNT:B${book}.C${ch}.V${vs}.w${x.targetPos}`
        : `OSHB:B${book}.C${bhsCh}.V${bhsVs}.w${x.targetPos}`;
      blockMoves.push({
        id: r.id,
        arPos: r.arPos,
        arWord: r.arWord,
        strongsId: r.strongsId,
        origSurface: r.origSurface,
        origMorph: r.origMorph,
        fromPos: r.origPos,
        toPos: x.targetPos,
        delta: x.delta,
        deltaSeq,
        signClass,
        blockLength: blk.length,
        fromLocator: r.locator,
        toLocator: newLocator,
        wmsPrimaryId: r.wms[0].id,
        outsideVerseCleanWitnessCount: g.witnessCount
      });
    }
    if (ctxRej) {
      deferredBlocks.push({ blockIndex: bi, length: blk.length, deltaSeq, signClass, reason: ctxRej, rowIds: [...blkIds] });
      continue;
    }

    validatedBlocks.push({ blockIndex: bi, length: blk.length, deltaSeq, signClass, moves: blockMoves, rowIds: [...blkIds], targetSet });
  }

  // 5. Inter-block competition check
  const rejectedIdx = new Set();
  for (let i = 0; i < validatedBlocks.length; i++) {
    for (let j = i + 1; j < validatedBlocks.length; j++) {
      const bi = validatedBlocks[i], bj = validatedBlocks[j];
      let conflict = false;
      for (const p of bi.targetSet) if (bj.targetSet.has(p)) { conflict = true; break; }
      if (!conflict) {
        const biMax = Math.max(...bi.moves.map(m => m.toPos));
        const bjMin = Math.min(...bj.moves.map(m => m.toPos));
        if (biMax >= bjMin) conflict = true;
      }
      if (conflict) { rejectedIdx.add(i); rejectedIdx.add(j); }
    }
  }

  const acceptedBlocks = [];
  const allMoves = [];
  for (let i = 0; i < validatedBlocks.length; i++) {
    const vb = validatedBlocks[i];
    if (rejectedIdx.has(i)) {
      deferredBlocks.push({ blockIndex: vb.blockIndex, length: vb.length, deltaSeq: vb.deltaSeq, signClass: vb.signClass, reason: 'DEFERRED_COMPETING_BLOCKS_IN_VERSE', rowIds: vb.rowIds });
    } else {
      acceptedBlocks.push(vb);
      for (const m of vb.moves) allMoves.push(m);
    }
  }
  return {
    acceptedBlocks,
    deferredBlocks,
    moves: allMoves,
    verseReason: acceptedBlocks.length > 0 ? 'ACCEPTED' : 'ALL_BLOCKS_DEFERRED'
  };
}

function applyDiffAtomicallyToCopy(baseDb, outDb, diffRecords, sqlitePath, protectedSet, preProtectedFp) {
  fs.copyFileSync(baseDb, outDb);
  const byVk = new Map();
  for (const r of diffRecords) {
    if (!byVk.has(r.vk)) byVk.set(r.vk, []);
    byVk.get(r.vk).push(r);
  }
  const stmts = [];
  for (const [, recs] of byVk.entries()) {
    stmts.push('BEGIN TRANSACTION;');
    for (const r of recs) {
      const idEsc = r.id.replace(/'/g, "''");
      const toLocEsc = r.after.verified_locator.replace(/'/g, "''");
      const fromLocEsc = r.before.verified_locator.replace(/'/g, "''");
      stmts.push(
        `UPDATE word_mappings SET orig_word_position = ${r.after.orig_word_position}, verified_locator = '${toLocEsc}' ` +
        `WHERE id = '${idEsc}' AND orig_word_position = ${r.before.orig_word_position} AND verified_locator = '${fromLocEsc}';`
      );
      stmts.push(
        `UPDATE word_mapping_strongs SET orig_word_position = ${r.after.orig_word_position} ` +
        `WHERE rowid = ${r.wmsPrimaryId} AND mapping_id = '${idEsc}' AND link_role = 'primary' AND orig_word_position = ${r.before.orig_word_position};`
      );
    }
    stmts.push('COMMIT;');
  }
  stmts.push('SELECT total_changes();');

  const tmpSql = outDb + '.apply.sql';
  fs.writeFileSync(tmpSql, stmts.join('\n') + '\n', 'utf8');
  const out = execFileSync(sqlitePath, [outDb], { input: `.read ${tmpSql.replace(/\\/g, '/')}\n`, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).trim();
  try { fs.unlinkSync(tmpSql); } catch (_) {}
  const actualChanges = parseInt(out.split(/\s+/).pop(), 10);
  const expectedChanges = diffRecords.length * 2;
  if (actualChanges !== expectedChanges) {
    throw new Error(`PREUPDATE_MATCH_FAILED on ${path.basename(outDb)}: expected ${expectedChanges}, got ${actualChanges}`);
  }
  const postFp = computeProtectedRegistryFingerprint(outDb, protectedSet);
  const protCheck = verifyProtectedFingerprintsEqual(preProtectedFp, postFp);
  return { dbSha256: sha256File(outDb), protectedFingerprints: protCheck };
}

function runIsolatedThreeCases() {
  const t0 = Date.now();
  const ROOT = path.resolve(__dirname, '..');
  const sqlitePath = getSqlitePath(ROOT);
  const BASE_DB = path.join(ROOT, 'scratch/v400_approved_backup.db');
  const V400_STATUS = path.join(ROOT, 'scratch/v1_19_2_plus_v1_20_combined_status.tsv');
  const AUDITOR = path.join(ROOT, 'scripts/audit_full_66_books_readonly.cjs');

  const DIFF_C1 = path.join(ROOT, 'scripts/engine_v1_21_case1_v120_on_v400_frozen_diff.jsonl');
  const DIFF_C2 = path.join(ROOT, 'scripts/engine_v1_21_case2_variable_shift_frozen_diff.jsonl');
  const DIFF_C3 = path.join(ROOT, 'scripts/engine_v1_21_case3_union_frozen_diff.jsonl');
  const DB_C1 = path.join(ROOT, 'scratch/isolated_v1_21_case1_v120_on_v400.db');
  const DB_C2 = path.join(ROOT, 'scratch/isolated_v1_21_case2_variable_shift.db');
  const DB_C3 = path.join(ROOT, 'scratch/isolated_v1_21_case3_union.db');
  const SUMMARY_PATH = path.join(ROOT, 'scripts/engine_v1_21_summary.json');

  const baseSha = sha256File(BASE_DB);
  if (!fs.existsSync(V400_STATUS)) {
    execFileSync(process.execPath, [AUDITOR, '--dump-status', V400_STATUS], {
      env: { ...process.env, AUDIT_DB_PATH: BASE_DB }, maxBuffer: 64 * 1024 * 1024
    });
  }

  const statusMap = new Map();
  for (const l of fs.readFileSync(V400_STATUS, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const [id, , , overall, lex, surf, morph, loc] = l.split('\t');
    statusMap.set(id, { overall: overall === '1', lexical: lex === '1', lemmaSurface: surf === '1', morphology: morph === '1', sourceLocator: loc === '1' });
  }

  const sources = loadAllSources();
  const protectedSet = loadProtectedAdjudicatedVerses();
  const preProtectedFp = computeProtectedRegistryFingerprint(BASE_DB, protectedSet);
  const witnessIdx = buildOutsideVerseCleanWitnessIndex(BASE_DB, statusMap, sqlitePath);

  // Load all verses from v400
  const tmpSql = path.join(ROOT, 'scratch/_tmp_v121_run_load.sql');
  const tmpWm = path.join(ROOT, 'scratch/_tmp_v121_run_wm.tsv');
  const tmpWms = path.join(ROOT, 'scratch/_tmp_v121_run_wms.tsv');
  fs.writeFileSync(tmpSql,
    `.mode tabs\n.headers off\n` +
    `.output ${tmpWm.replace(/\\/g, '/')}\n` +
    `SELECT wm.id, vr.book_id, vr.chapter_num, vr.verse_num, wm.ar_word_position, wm.ar_word, COALESCE(wm.orig_word_position,''), COALESCE(wm.strongs_id,''), COALESCE(wm.orig_surface,''), COALESCE(wm.orig_morphology,''), COALESCE(wm.morph_pos,''), COALESCE(wm.verified_locator,''), COALESCE(wm.morph_source,''), COALESCE(wm.verified_source,''), COALESCE(wm.relation_type,'') FROM verses vr JOIN word_mappings wm ON wm.verse_id = vr.id ORDER BY vr.book_id, vr.chapter_num, vr.verse_num, wm.ar_word_position;\n` +
    `.output ${tmpWms.replace(/\\/g, '/')}\n` +
    `SELECT rowid, mapping_id, COALESCE(strongs_id,''), COALESCE(orig_word_position,''), COALESCE(link_role,''), COALESCE(link_order,'') FROM word_mapping_strongs ORDER BY mapping_id, link_order;\n`,
    'utf8'
  );
  execFileSync(sqlitePath, [BASE_DB], { input: `.read ${tmpSql.replace(/\\/g, '/')}\n`, maxBuffer: 64 * 1024 * 1024 });

  const wmsByWm = new Map();
  for (const l of fs.readFileSync(tmpWms, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const [rid, wmId, sid, pos, role, ord] = l.split('\t');
    if (!wmsByWm.has(wmId)) wmsByWm.set(wmId, []);
    wmsByWm.get(wmId).push({ id: parseInt(rid, 10), strongsId: sid, origPos: pos ? parseInt(pos, 10) : null, role, linkOrder: parseInt(ord, 10) });
  }
  const verses = new Map();
  for (const l of fs.readFileSync(tmpWm, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const [id, b, c, v, arPos, arWord, origPos, sid, origSurf, origMorph, morphPos, loc, morphSrc, verSrc, relType] = l.split('\t');
    const vk = `${b}:${c}:${v}`;
    if (!verses.has(vk)) verses.set(vk, { book: +b, ch: +c, vs: +v, rows: [] });
    verses.get(vk).rows.push({
      id, book: +b, ch: +c, vs: +v, arPos: +arPos, arWord,
      origPos: origPos ? +origPos : null, strongsId: sid || null,
      origSurface: origSurf || null, origMorph: origMorph || null,
      morphPos: morphPos || null, locator: loc || null,
      morphSource: morphSrc || null, verifiedSource: verSrc || null,
      relType: relType || null, wms: wmsByWm.get(id) || [], st: statusMap.get(id) || null
    });
  }
  try { fs.unlinkSync(tmpSql); fs.unlinkSync(tmpWm); fs.unlinkSync(tmpWms); } catch (_) {}

  const case1Diff = [];
  const case2Diff = [];
  const hattaFixAddedCase1 = [];
  const hattaFixAddedCase2 = [];

  for (const [vk, vdata] of verses.entries()) {
    const { book, ch, vs, rows } = vdata;
    const isGreek = book >= 40;
    const lang = isGreek ? 'greek' : (isBiblicalAramaicVerse(book, ch, vs) ? 'aramaic' : 'hebrew');
    let tokens = null;
    let bhsCh = ch, bhsVs = vs;
    if (isGreek) {
      tokens = sources.sblByBook[book] ? sources.sblByBook[book].get(`${ch}:${vs}`) : null;
    } else {
      [bhsCh, bhsVs] = getBhsChapterVerse(book, ch, vs);
      tokens = sources.oshbByBook[book] ? sources.oshbByBook[book].get(`${OT_BOOK_MAP[book]}.${bhsCh}.${bhsVs}`) : null;
    }
    const isProtected = protectedSet.has(vk);

    const r1 = evaluateVerseUniformShiftBlocks({ book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx });
    for (const m of r1.moves) {
      const rec = {
        vk, book, ch, vs, lang, sourceCase: 'case1_v120_on_v400',
        id: m.id, arPos: m.arPos, arWord: m.arWord, strongsId: m.strongsId,
        origSurface: m.origSurface, origMorph: m.origMorph,
        delta: m.delta, blockLength: m.blockLength,
        outsideVerseCleanWitnessCount: m.outsideVerseCleanWitnessCount,
        wmsPrimaryId: m.wmsPrimaryId,
        before: { orig_word_position: m.fromPos, verified_locator: m.fromLocator },
        after: { orig_word_position: m.toPos, verified_locator: m.toLocator }
      };
      case1Diff.push(rec);
    }
    if (r1.moves.some(m => /^[وف]?حتي$/.test(canonArabicWord(m.arWord)))) {
      hattaFixAddedCase1.push({ vk, count: r1.moves.length, words: r1.moves.map(m => `#${m.arPos} ${m.arWord}`) });
    }

    const r2 = evaluateVerseVariableShiftBlocks({ book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx });
    for (const m of r2.moves) {
      const rec = {
        vk, book, ch, vs, lang, sourceCase: 'case2_v121_variable_shift',
        id: m.id, arPos: m.arPos, arWord: m.arWord, strongsId: m.strongsId,
        origSurface: m.origSurface, origMorph: m.origMorph,
        delta: m.delta, deltaSeq: m.deltaSeq, signClass: m.signClass, blockLength: m.blockLength,
        outsideVerseCleanWitnessCount: m.outsideVerseCleanWitnessCount,
        wmsPrimaryId: m.wmsPrimaryId,
        before: { orig_word_position: m.fromPos, verified_locator: m.fromLocator },
        after: { orig_word_position: m.toPos, verified_locator: m.toLocator }
      };
      case2Diff.push(rec);
    }
    if (r2.moves.some(m => /^[وف]?حتي$/.test(canonArabicWord(m.arWord)))) {
      hattaFixAddedCase2.push({ vk, count: r2.moves.length, words: r2.moves.map(m => `#${m.arPos} ${m.arWord}`) });
    }
  }

  // Build Case 3 (deduplicated union of Case 1 + Case 2), verifying exact target agreement on any overlapping row!
  const c1ById = new Map(case1Diff.map(r => [r.id, r]));
  const overlapIds = [];
  const unionDiff = [...case1Diff];
  for (const r of case2Diff) {
    if (c1ById.has(r.id)) {
      const prev = c1ById.get(r.id);
      if (prev.after.orig_word_position !== r.after.orig_word_position || prev.after.verified_locator !== r.after.verified_locator) {
        throw new Error(`CONFLICT_BETWEEN_CASE1_AND_CASE2 on ${r.id}`);
      }
      overlapIds.push(r.id);
    } else {
      unionDiff.push(r);
    }
  }

  const writeJsonl = (p, arr) => {
    fs.writeFileSync(p, arr.map(r => JSON.stringify(r)).join('\n') + (arr.length ? '\n' : ''), 'utf8');
    return sha256File(p);
  };
  const shaC1 = writeJsonl(DIFF_C1, case1Diff);
  const shaC2 = writeJsonl(DIFF_C2, case2Diff);
  const shaC3 = writeJsonl(DIFF_C3, unionDiff);

  const appC1 = applyDiffAtomicallyToCopy(BASE_DB, DB_C1, case1Diff, sqlitePath, protectedSet, preProtectedFp);
  const appC2 = applyDiffAtomicallyToCopy(BASE_DB, DB_C2, case2Diff, sqlitePath, protectedSet, preProtectedFp);
  const appC3 = applyDiffAtomicallyToCopy(BASE_DB, DB_C3, unionDiff, sqlitePath, protectedSet, preProtectedFp);

  if (sha256File(BASE_DB) !== baseSha) throw new Error('BASE_DB_MUTATED!');

  const countByLang = (arr) => {
    const o = { hebrew: 0, aramaic: 0, greek: 0 };
    for (const r of arr) o[r.lang]++;
    return o;
  };
  const countVerses = (arr) => new Set(arr.map(r => r.vk)).size;

  const summary = {
    engine: 'Engine v1.21 — 3-Case Isolated Trial on Approved v400 (Uniform Residual, Variable-Shift New Slice, & Deduplicated Union)',
    generatedAt: new Date().toISOString(),
    elapsedMs: Date.now() - t0,
    baseDb: 'scratch/v400_approved_backup.db',
    baseDbSha256: baseSha,
    hattaNormalizationFixEffect: {
      rule: 'AR_VALID_CONJ_RE: حتى -> حت[ىي] (aligned with canonArabicWord)',
      case1VersesAffected: hattaFixAddedCase1,
      case2VersesAffected: hattaFixAddedCase2,
      case1AddedRows: hattaFixAddedCase1.reduce((s, x) => s + x.count, 0),
      case2AddedRows: hattaFixAddedCase2.reduce((s, x) => s + x.count, 0)
    },
    case1_v120_on_v400: {
      rows: case1Diff.length,
      verses: countVerses(case1Diff),
      byLang: countByLang(case1Diff),
      diffPath: 'scripts/engine_v1_21_case1_v120_on_v400_frozen_diff.jsonl',
      diffSha256: shaC1,
      ...appC1
    },
    case2_v121_variable_shift: {
      rows: case2Diff.length,
      verses: countVerses(case2Diff),
      byLang: countByLang(case2Diff),
      diffPath: 'scripts/engine_v1_21_case2_variable_shift_frozen_diff.jsonl',
      diffSha256: shaC2,
      ...appC2
    },
    case3_deduplicated_union: {
      rows: unionDiff.length,
      verses: countVerses(unionDiff),
      byLang: countByLang(unionDiff),
      overlapWithCase1: overlapIds.length,
      strictlyNewFromCase2: case2Diff.length - overlapIds.length,
      diffPath: 'scripts/engine_v1_21_case3_union_frozen_diff.jsonl',
      diffSha256: shaC3,
      ...appC3
    }
  };
  fs.writeFileSync(SUMMARY_PATH, JSON.stringify(summary, null, 2), 'utf8');

  console.log('\n=== ENGINE v1.21 3-CASE ISOLATED TRIAL SUMMARY ===');
  console.log(`Hatta fix effect: case1=+${summary.hattaNormalizationFixEffect.case1AddedRows} rows, case2=+${summary.hattaNormalizationFixEffect.case2AddedRows} rows (${JSON.stringify(hattaFixAddedCase2)})`);
  console.log(`Case 1 (v1.20.1 on v400) : ${case1Diff.length} rows / ${summary.case1_v120_on_v400.verses} verses | ${JSON.stringify(summary.case1_v120_on_v400.byLang)} | SHA=${shaC1.slice(0, 12)}...`);
  console.log(`Case 2 (v1.21 variable)  : ${case2Diff.length} rows / ${summary.case2_v121_variable_shift.verses} verses | ${JSON.stringify(summary.case2_v121_variable_shift.byLang)} | SHA=${shaC2.slice(0, 12)}...`);
  console.log(`Case 3 (dedup union)     : ${unionDiff.length} rows / ${summary.case3_deduplicated_union.verses} verses (overlap=${overlapIds.length}, strictlyNew=${case2Diff.length - overlapIds.length}) | ${JSON.stringify(summary.case3_deduplicated_union.byLang)} | SHA=${shaC3.slice(0, 12)}...`);
  console.log(`Protected FPs (all 3 DBs): identical=true (${preProtectedFp.wordMappingsSha256.slice(0, 12)}... / ${preProtectedFp.wordMappingStrongsSha256.slice(0, 12)}...)`);
  console.log(`Elapsed: ${summary.elapsedMs}ms`);
}

module.exports = { evaluateVerseVariableShiftBlocks };

if (require.main === module) {
  runIsolatedThreeCases();
}
