/**
 * scripts/engine_v1_23_independent_singletons.cjs
 *
 * Engine v1.23: Independent Displaced Exact-Triple Singletons onto Free Target Positions
 * (Isolated trial on approved v402 DB: scratch/v402_approved_backup.db — NEVER mutated!)
 *
 * STRICT INVARIANTS:
 *   1. Unique Exact-Triple & Non-Zero Shift (Δ != 0):
 *      Full source triple (strongs_id, normalized orig_surface, exact orig_morphology)
 *      is unique across the entire source verse (matches.length === 1), excluding OSHB '+' compounds.
 *   2. Completely Free Target & Strict Full-Verse Monotonicity (Independent Move):
 *      Target position MUST NOT be occupied by ANY other row in the verse (clean anchors,
 *      alerted/pending neighbors, OR real word_mapping_strongs components incl. on AR_SYNTACTIC).
 *      Move MUST NOT cross ANY other row's current position in the verse.
 *      If two independent singletons in the same verse claim the same target or cross each
 *      other, BOTH are rejected.
 *   3. Linguistic & Edition Lock:
 *      Excludes 92 protected verses, TR, edition mismatches, compound_phrase, multi-component WMS,
 *      and invalid old locators (validateOldLocatorIdentity).
 *      ONLY updates word_mappings.orig_word_position, word_mappings.verified_locator, and
 *      primary word_mapping_strongs.orig_word_position.
 *   4. Contextual Guards Through v1.22.1 + Outside-Verse v402 Clean Witness:
 *      Strictly requires witnessIdx (rejects null) and >= 1 clean witness outside the candidate verse.
 *   5. Dedicated Atomic Singleton Applier (applySingletonMovesAtomically):
 *      One transaction per singleton (word_mappings + primary word_mapping_strongs) with
 *      `.bail on` + in-transaction pre-COMMIT `changes() = 1` CHECK guard so failure of EITHER
 *      update rolls back BOTH 100% atomically!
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
  buildOutsideVerseCleanWitnessIndex,
  checkV120ContextualGuards
} = require('./engine_v1_20_uniform_shift_blocks.cjs');

function sha256File(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

function getRealOutsidePositions(r) {
  const isSynt = r.morphPos === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'));
  if (isSynt) {
    const s = new Set();
    for (const c of (r.wms || [])) {
      if (c.origPos && c.origPos > 0 && c.strongsId && /^[HG]\d+/.test(c.strongsId)) s.add(c.origPos);
    }
    return [...s].sort((a, b) => a - b);
  }
  return parseLocatorPositions(r.locator, r.origPos, r.wms);
}

/**
 * Pure, testable verse-level evaluator for Engine v1.23 Independent Singletons onto Free Targets.
 */
function evaluateVerseIndependentSingletons({
  book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx
}) {
  const vk = `${book}:${ch}:${vs}`;
  if (isProtected) return { moves: [], rejectedCandidates: [], verseReason: 'DEFERRED_PROTECTED_VERSE' };
  if (!tokens || tokens.length === 0) return { moves: [], rejectedCandidates: [], verseReason: 'DEFERRED_NO_SOURCE_TOKENS' };

  const isGreek = lang === 'greek';
  const expectedEditionPrefix = isGreek ? 'SBLGNT:' : 'OSHB:';
  const expectedMorphSource = isGreek ? 'morphgnt_sblgnt' : 'oshb_wlc';
  const normSurf = (s) => isGreek ? normGreekWord(s || '') : canonHebSurface(s || '');

  const nonSynt = rows
    .filter(r => !(r.morphPos === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'))))
    .sort((a, b) => a.arPos - b.arPos);

  if (!nonSynt.some(r => r.st && !r.st.overall)) {
    return { moves: [], rejectedCandidates: [], verseReason: 'ALREADY_CLEAN' };
  }

  // Precompute current positions of EVERY row in the verse (for strict independent free-target & no-crossing check)
  const rowPosList = rows.map(r => {
    const posArr = getRealOutsidePositions(r);
    return {
      id: r.id,
      arPos: r.arPos,
      posArr,
      minPos: posArr.length ? posArr[0] : null,
      maxPos: posArr.length ? posArr[posArr.length - 1] : null,
      isClean: !!(r.st && r.st.overall)
    };
  });

  const candidates = [];
  const rejected = [];

  // Pass 1 (v1.24.1 Pre-Guard Competing Claims Check):
  // Collect ALL alerted non-syntactic rows in the verse that match a unique source exact-triple
  // BEFORE filtering by occupancy/crossing/contextual guards, so a rejected rival (which may be
  // the true counterpart, e.g. 1 John 3:12 #12 vs #15, Rev 7:12 #8 vs #9) blocks the remaining claimant!
  const matchedRows = [];
  const claimCountByTargetPos = new Map();

  for (const r of nonSynt) {
    if (r.st && r.st.overall) continue;
    if ((r.locator && r.locator.startsWith('TR:')) || r.morphSource === 'morphgnt_tr' || r.verifiedSource === 'morphgnt_tr') continue;
    if ((r.morphSource && r.morphSource !== expectedMorphSource) || (r.verifiedSource && r.verifiedSource !== expectedMorphSource)) continue;
    if (r.locator && !r.locator.startsWith(expectedEditionPrefix) && /^(OSHB|SBLGNT|TR):/.test(r.locator)) continue;
    if (r.relType === 'compound_phrase') continue;
    const wms = r.wms || [];
    if (wms.length !== 1 || wms[0].role !== 'primary' || wms[0].strongsId !== r.strongsId) continue;
    if (validateOldLocatorIdentity(r, { book, ch, vs, bhsCh, bhsVs, isGreek })) continue;
    if (!r.strongsId || !r.origSurface || !r.origMorph) continue;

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
    if (matches.length !== 1) continue;
    const targetTok = matches[0];
    claimCountByTargetPos.set(targetTok.index, (claimCountByTargetPos.get(targetTok.index) || 0) + 1);
    matchedRows.push({ r, targetTok, delta: targetTok.index - r.origPos });
  }

  // Pass 2: Evaluate each displaced unique-triple candidate against competing claims, occupancy, crossing, and contextual guards
  for (const { r, targetTok, delta } of matchedRows) {
    if (delta === 0) continue;

    const totalClaimants = claimCountByTargetPos.get(targetTok.index) || 0;
    if (totalClaimants > 1) {
      rejected.push({
        row: r,
        targetPos: targetTok.index,
        delta,
        reason: `DEFERRED_COMPETING_ARABIC_CLAIMS_ON_SAME_TRIPLE(row=#${r.arPos}->w${targetTok.index},claimants=${totalClaimants})`
      });
      continue;
    }

    // 1. Target MUST be 100% FREE against EVERY other row in the verse (clean, alerted, or AR_SYNTACTIC real WMS)
    let occupiedByOther = false;
    let crossingReason = null;
    for (const o of rowPosList) {
      if (o.id === r.id || o.posArr.length === 0) continue;
      if (o.posArr.includes(targetTok.index)) {
        occupiedByOther = true;
        break;
      }
      if (o.arPos < r.arPos && o.maxPos >= targetTok.index) {
        crossingReason = `DEFERRED_CROSSES_OUTSIDE_NEIGHBOR(moved=#${r.arPos}->w${targetTok.index},outside=#${o.arPos}@w${o.maxPos},clean=${o.isClean})`;
      } else if (o.arPos > r.arPos && o.minPos <= targetTok.index) {
        crossingReason = `DEFERRED_CROSSES_OUTSIDE_NEIGHBOR(moved=#${r.arPos}->w${targetTok.index},outside=#${o.arPos}@w${o.minPos},clean=${o.isClean})`;
      }
    }
    if (occupiedByOther) {
      rejected.push({ row: r, targetPos: targetTok.index, delta, reason: `DEFERRED_TARGET_OCCUPIED_BY_OTHER_ROW_OR_WMS(row=#${r.arPos}->w${targetTok.index})` });
      continue;
    }
    if (crossingReason) {
      rejected.push({ row: r, targetPos: targetTok.index, delta, reason: crossingReason });
      continue;
    }

    // 2. Contextual guards through v1.22.1 + outside-verse clean witness (rejects null witnessIdx!)
    const g = checkV120ContextualGuards(r, targetTok, lang, vk, witnessIdx);
    if (!g.ok) {
      rejected.push({ row: r, targetPos: targetTok.index, delta, reason: g.reason });
      continue;
    }
    candidates.push({ row: r, targetTok, targetPos: targetTok.index, delta, witnessCount: g.witnessCount });
  }

  // 3. Reject competing independent singletons in the same verse (same free target or crossing each other)
  const targetCounts = new Map();
  for (const c of candidates) targetCounts.set(c.targetPos, (targetCounts.get(c.targetPos) || 0) + 1);
  const dropIds = new Map();
  for (const c of candidates) {
    if (targetCounts.get(c.targetPos) > 1) {
      dropIds.set(c.row.id, `DEFERRED_COMPETING_SINGLETON_TARGET(target=w${c.targetPos})`);
    }
  }
  for (let i = 0; i < candidates.length; i++) {
    for (let j = i + 1; j < candidates.length; j++) {
      const a = candidates[i], b = candidates[j];
      if ((a.row.arPos < b.row.arPos && a.targetPos >= b.targetPos) || (a.row.arPos > b.row.arPos && a.targetPos <= b.targetPos)) {
        if (!dropIds.has(a.row.id)) dropIds.set(a.row.id, 'DEFERRED_COMPETING_SINGLETON_CROSSING');
        if (!dropIds.has(b.row.id)) dropIds.set(b.row.id, 'DEFERRED_COMPETING_SINGLETON_CROSSING');
      }
    }
  }

  const moves = [];
  for (const c of candidates) {
    if (dropIds.has(c.row.id)) {
      rejected.push({ row: c.row, targetPos: c.targetPos, delta: c.delta, reason: dropIds.get(c.row.id) });
      continue;
    }
    const r = c.row;
    const newLocator = isGreek
      ? `SBLGNT:B${book}.C${ch}.V${vs}.w${c.targetPos}`
      : `OSHB:B${book}.C${bhsCh}.V${bhsVs}.w${c.targetPos}`;
    moves.push({
      id: r.id,
      arPos: r.arPos,
      arWord: r.arWord,
      strongsId: r.strongsId,
      origSurface: r.origSurface,
      origMorph: r.origMorph,
      fromPos: r.origPos,
      toPos: c.targetPos,
      delta: c.delta,
      fromLocator: r.locator,
      toLocator: newLocator,
      wmsPrimaryId: r.wms[0].id,
      outsideVerseCleanWitnessCount: c.witnessCount
    });
  }

  return {
    moves,
    rejectedCandidates: rejected,
    verseReason: moves.length > 0 ? 'ACCEPTED_INDEPENDENT_SINGLETON' : 'NO_ACCEPTED_SINGLETON'
  };
}

/**
 * Dedicated Atomic Singleton Applier (Engine v1.23):
 *   - 1 transaction per singleton covering BOTH `word_mappings` AND its primary `word_mapping_strongs`.
 *   - Pre-flight check rejects duplicate IDs, missing wmsPrimaryId, or zero-shift records.
 *   - Inside-transaction pre-COMMIT guard (`.bail on` + TEMP TABLE `_v123_guard` with `CHECK(ok=1)`
 *     verifying `changes() = 1` immediately after BOTH UPDATE statements BEFORE `COMMIT;`), so
 *     failure of EITHER update rolls back BOTH 100% atomically!
 */
function applySingletonMovesAtomically(dbPath, diffRecords, sqlitePath) {
  if (!Array.isArray(diffRecords)) throw new Error('INVALID_DIFF_RECORDS: expected array');
  const seenIds = new Set();
  for (const r of diffRecords) {
    if (!r || !r.id || !r.before || !r.after) throw new Error('INVALID_SINGLETON_RECORD: missing id/before/after');
    if (seenIds.has(r.id)) throw new Error(`DUPLICATE_SINGLETON_ID: ${r.id}`);
    seenIds.add(r.id);
    if (!r.wmsPrimaryId) throw new Error(`MISSING_WMS_PRIMARY_ID: ${r.id}`);
    if (r.before.orig_word_position === r.after.orig_word_position) {
      throw new Error(`ZERO_SHIFT_SINGLETON: ${r.id} @ w${r.before.orig_word_position}`);
    }
  }
  if (diffRecords.length === 0) return { singletonsApplied: 0, sqlChanges: 0 };

  const stmts = [
    '.bail on',
    'PRAGMA foreign_keys = ON;',
    'CREATE TEMP TABLE _v123_guard (ok INTEGER NOT NULL CHECK(ok = 1));'
  ];
  for (const r of diffRecords) {
    const idEsc = r.id.replace(/'/g, "''");
    const toLocEsc = r.after.verified_locator.replace(/'/g, "''");
    const fromLocEsc = r.before.verified_locator.replace(/'/g, "''");
    stmts.push('BEGIN IMMEDIATE TRANSACTION;');
    stmts.push(
      `UPDATE word_mappings SET orig_word_position = ${r.after.orig_word_position}, verified_locator = '${toLocEsc}' ` +
      `WHERE id = '${idEsc}' AND orig_word_position = ${r.before.orig_word_position} AND verified_locator = '${fromLocEsc}';`
    );
    stmts.push(`INSERT INTO _v123_guard(ok) VALUES (CASE WHEN changes() = 1 THEN 1 ELSE 0 END);`);
    stmts.push(
      `UPDATE word_mapping_strongs SET orig_word_position = ${r.after.orig_word_position} ` +
      `WHERE rowid = ${r.wmsPrimaryId} AND mapping_id = '${idEsc}' AND link_role = 'primary' AND orig_word_position = ${r.before.orig_word_position};`
    );
    stmts.push(`INSERT INTO _v123_guard(ok) VALUES (CASE WHEN changes() = 1 THEN 1 ELSE 0 END);`);
    stmts.push('COMMIT;');
  }
  stmts.push('SELECT COUNT(*) FROM _v123_guard;');

  const tmpSql = dbPath + '.v123_apply.sql';
  fs.writeFileSync(tmpSql, stmts.join('\n') + '\n', 'utf8');
  let out;
  try {
    out = execFileSync(sqlitePath, [dbPath], {
      input: `.read ${tmpSql.replace(/\\/g, '/')}\n`,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024
    }).trim();
  } catch (err) {
    throw new Error(`ATOMIC_TRANSACTION_ROLLED_BACK: ${err.stderr ? String(err.stderr).trim() : err.message}`);
  } finally {
    try { fs.unlinkSync(tmpSql); } catch (_) {}
  }
  const guardRows = parseInt(out.split(/\s+/).pop(), 10);
  const expectedUpdates = diffRecords.length * 2;
  if (guardRows !== expectedUpdates) {
    throw new Error(`ATOMIC_APPLY_MISMATCH: expected ${expectedUpdates} verified SQL updates, got ${guardRows}`);
  }
  return { singletonsApplied: diffRecords.length, sqlChanges: guardRows };
}

function runIsolatedV123() {
  const t0 = Date.now();
  const ROOT = path.resolve(__dirname, '..');
  const sqlitePath = getSqlitePath(ROOT);
  const BASE_DB = path.join(ROOT, 'scratch/v402_approved_backup.db');
  const OUT_DB = path.join(ROOT, 'scratch/isolated_v1_23_singletons.db');
  const V402_STATUS = path.join(ROOT, 'scratch/v1_22_coupled_status.tsv');
  const AUDITOR = path.join(ROOT, 'scripts/audit_full_66_books_readonly.cjs');
  const DIFF_PATH = path.join(ROOT, 'scripts/engine_v1_23_frozen_diff.jsonl');
  const SUMMARY_PATH = path.join(ROOT, 'scripts/engine_v1_23_summary.json');

  const baseSha = sha256File(BASE_DB);
  fs.copyFileSync(BASE_DB, OUT_DB);

  if (!fs.existsSync(V402_STATUS)) {
    execFileSync(process.execPath, [AUDITOR, '--dump-status', V402_STATUS], {
      env: { ...process.env, AUDIT_DB_PATH: BASE_DB }, maxBuffer: 64 * 1024 * 1024
    });
  }

  const statusMap = new Map();
  for (const l of fs.readFileSync(V402_STATUS, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const [id, , , overall, lex, surf, morph, loc] = l.split('\t');
    statusMap.set(id, { overall: overall === '1', lexical: lex === '1', lemmaSurface: surf === '1', morphology: morph === '1', sourceLocator: loc === '1' });
  }

  const sources = loadAllSources();
  const protectedSet = loadProtectedAdjudicatedVerses();
  const preProtectedFp = computeProtectedRegistryFingerprint(BASE_DB, protectedSet);
  const witnessIdx = buildOutsideVerseCleanWitnessIndex(BASE_DB, statusMap, sqlitePath);

  const tmpSql = path.join(ROOT, 'scratch/_tmp_v123_run.sql');
  const tmpWm = path.join(ROOT, 'scratch/_tmp_v123_run_wm.tsv');
  const tmpWms = path.join(ROOT, 'scratch/_tmp_v123_run_wms.tsv');
  fs.writeFileSync(tmpSql,
    `.mode tabs\n.headers off\n` +
    `.output ${tmpWm.replace(/\\/g, '/')}\n` +
    `SELECT wm.id, vr.book_id, vr.chapter_num, vr.verse_num, wm.ar_word_position, wm.ar_word, COALESCE(wm.orig_word_position,''), COALESCE(wm.strongs_id,''), COALESCE(wm.orig_word,''), COALESCE(wm.orig_surface,''), COALESCE(wm.orig_morphology,''), COALESCE(wm.morph_pos,''), COALESCE(wm.morph_stem,''), COALESCE(wm.morph_tense,''), COALESCE(wm.morph_voice,''), COALESCE(wm.morph_mood,''), COALESCE(wm.morph_person,''), COALESCE(wm.morph_number,''), COALESCE(wm.morph_gender,''), COALESCE(wm.morph_case,''), COALESCE(wm.verified_locator,''), COALESCE(wm.morph_source,''), COALESCE(wm.verified_source,''), COALESCE(wm.relation_type,'') FROM verses vr JOIN word_mappings wm ON wm.verse_id = vr.id ORDER BY vr.book_id, vr.chapter_num, vr.verse_num, wm.ar_word_position;\n` +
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
    const [id, b, c, v, arPos, arWord, origPos, sid, origWord, origSurf, origMorph, morphPos, morphStem, morphTense, morphVoice, morphMood, morphPerson, morphNumber, morphGender, morphCase, loc, morphSrc, verSrc, relType] = l.split('\t');
    const vk = `${b}:${c}:${v}`;
    if (!verses.has(vk)) verses.set(vk, { book: +b, ch: +c, vs: +v, rows: [] });
    verses.get(vk).rows.push({
      id, book: +b, ch: +c, vs: +v, arPos: +arPos, arWord,
      origPos: origPos ? +origPos : null, strongsId: sid || null, origWord: origWord || null,
      origSurface: origSurf || null, origMorph: origMorph || null,
      morphPos: morphPos || null, morphStem: morphStem || null, morphTense: morphTense || null,
      morphVoice: morphVoice || null, morphMood: morphMood || null, morphPerson: morphPerson || null,
      morphNumber: morphNumber || null, morphGender: morphGender || null, morphCase: morphCase || null,
      locator: loc || null, morphSource: morphSrc || null, verifiedSource: verSrc || null,
      relType: relType || null, wms: wmsByWm.get(id) || [], st: statusMap.get(id) || null
    });
  }
  try { fs.unlinkSync(tmpSql); fs.unlinkSync(tmpWm); fs.unlinkSync(tmpWms); } catch (_) {}

  const stats = {
    acceptedRows: 0,
    acceptedVerses: 0,
    rejectedCandidatesTotal: 0,
    byLang: {
      hebrew: { rows: 0, verses: 0 },
      aramaic: { rows: 0, verses: 0 },
      greek: { rows: 0, verses: 0 }
    },
    acceptedByDelta: {},
    deferredReasons: {}
  };

  const diffRecords = [];
  const examplesByLang = { hebrew: [], aramaic: [], greek: [] };

  for (const [vk, vdata] of verses.entries()) {
    const { book, ch, vs, rows } = vdata;
    const isGreek = book >= 40;
    const lang = isGreek ? 'greek' : (isBiblicalAramaicVerse(book, ch, vs) ? 'aramaic' : 'hebrew');
    let tokens = null;
    let bhsCh = ch, bhsVs = vs;
    if (isGreek) tokens = sources.sblByBook[book] ? sources.sblByBook[book].get(`${ch}:${vs}`) : null;
    else {
      [bhsCh, bhsVs] = getBhsChapterVerse(book, ch, vs);
      tokens = sources.oshbByBook[book] ? sources.oshbByBook[book].get(`${OT_BOOK_MAP[book]}.${bhsCh}.${bhsVs}`) : null;
    }

    const res = evaluateVerseIndependentSingletons({
      book, ch, vs, bhsCh, bhsVs, lang, tokens, rows,
      isProtected: protectedSet.has(vk), witnessIdx
    });

    for (const rej of res.rejectedCandidates) {
      stats.rejectedCandidatesTotal++;
      const bkt = rej.reason.split('(')[0];
      stats.deferredReasons[bkt] = (stats.deferredReasons[bkt] || 0) + 1;
    }

    if (res.moves.length > 0) {
      stats.acceptedVerses++;
      stats.byLang[lang].verses++;
      for (const m of res.moves) {
        stats.acceptedRows++;
        stats.byLang[lang].rows++;
        const dk = m.delta > 0 ? `+${m.delta}` : String(m.delta);
        stats.acceptedByDelta[dk] = (stats.acceptedByDelta[dk] || 0) + 1;
        diffRecords.push({
          vk, book, ch, vs, lang,
          id: m.id, arPos: m.arPos, arWord: m.arWord, strongsId: m.strongsId,
          origSurface: m.origSurface, origMorph: m.origMorph, delta: m.delta,
          outsideVerseCleanWitnessCount: m.outsideVerseCleanWitnessCount,
          wmsPrimaryId: m.wmsPrimaryId,
          before: { orig_word_position: m.fromPos, verified_locator: m.fromLocator },
          after: { orig_word_position: m.toPos, verified_locator: m.toLocator }
        });
      }

      const limit = lang === 'hebrew' ? 5 : (lang === 'greek' ? 4 : 3);
      const bookUsed = examplesByLang[lang].some(e => e.book === book);
      if (examplesByLang[lang].length < limit && (!bookUsed || lang === 'aramaic')) {
        examplesByLang[lang].push({
          vk, book, lang,
          arVerseText: rows.map(r => r.arWord).join(' '),
          sourceTokens: (tokens || []).map(t => `w${t.index}:${isGreek ? (t.surfaceClean || t.surface) : (t.text || t.surface)}`).join(' '),
          moves: res.moves.map(m => ({
            arPos: m.arPos, arWord: m.arWord, strongsId: m.strongsId,
            origSurface: m.origSurface, origMorph: m.origMorph,
            fromPos: m.fromPos, toPos: m.toPos, delta: m.delta, witnessCount: m.outsideVerseCleanWitnessCount
          }))
        });
      }
    }
  }

  fs.writeFileSync(DIFF_PATH, diffRecords.map(r => JSON.stringify(r)).join('\n') + (diffRecords.length ? '\n' : ''), 'utf8');
  const diffSha = sha256File(DIFF_PATH);

  const applyInfo = applySingletonMovesAtomically(OUT_DB, diffRecords, sqlitePath);
  const postProtectedFp = computeProtectedRegistryFingerprint(OUT_DB, protectedSet);
  const protectedCheck = verifyProtectedFingerprintsEqual(preProtectedFp, postProtectedFp);
  if (sha256File(BASE_DB) !== baseSha) throw new Error('BASE_DB_MUTATED!');

  const summary = {
    engine: 'Engine v1.23 — Independent Displaced Exact-Triple Singletons onto Free Target Positions',
    generatedAt: new Date().toISOString(),
    elapsedMs: Date.now() - t0,
    baseDb: 'scratch/v402_approved_backup.db',
    baseDbSha256: baseSha,
    isolatedOutDb: 'scratch/isolated_v1_23_singletons.db',
    isolatedOutDbSha256: sha256File(OUT_DB),
    frozenDiffPath: 'scripts/engine_v1_23_frozen_diff.jsonl',
    frozenDiffSha256: diffSha,
    applyInfo,
    protectedFingerprints: protectedCheck,
    stats,
    multilingualExamples: examplesByLang
  };
  fs.writeFileSync(SUMMARY_PATH, JSON.stringify(summary, null, 2), 'utf8');

  console.log('\n=== ENGINE v1.23 INDEPENDENT SINGLETONS SUMMARY ===');
  console.log(`Accepted        : ${stats.acceptedRows} rows across ${stats.acceptedVerses} verses`);
  console.log(`By language     : ${JSON.stringify(stats.byLang)}`);
  console.log(`By delta        : ${JSON.stringify(stats.acceptedByDelta)}`);
  console.log(`Rejected total  : ${stats.rejectedCandidatesTotal}`);
  console.log(`Deferred reasons: ${JSON.stringify(stats.deferredReasons)}`);
  console.log(`Frozen diff SHA : ${diffSha}`);
  console.log(`Protected FPs   : identical=${protectedCheck.identical} (${protectedCheck.wordMappingsSha256.slice(0, 12)}... / ${protectedCheck.wordMappingStrongsSha256.slice(0, 12)}...)`);
  console.log(`Elapsed         : ${summary.elapsedMs}ms`);
}

module.exports = {
  evaluateVerseIndependentSingletons,
  applySingletonMovesAtomically
};

if (require.main === module) {
  runIsolatedV123();
}
