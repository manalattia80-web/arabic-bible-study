/**
 * scripts/engine_v1_25_combined_slices.cjs
 *
 * Engine v1.25 High-Impact Comprehensive 3-Slice Isolated Trial on Approved v404 DB
 * (scratch/v404_approved_backup.db — SHA 7c5fdd06... — NEVER mutated!):
 *
 *   Slice 1 (Positions):
 *     - 1A: Monotonic free-target singletons (v1.23 + v1.24.1 pre-guard competing-claims & G5100/G5101)
 *     - 1B: Adjacent Exact-Triple Local Word-Order Swaps (|arPos2 - arPos1| == 1, target1 > target2,
 *           unique exact-triple for both, zero competing claims checked BEFORE guards, zero outside
 *           collision/crossing, applied atomically as a 2-row pair transaction!)
 *     - 1C: Adjacent-1-Clean-Anchor Local Inversion Singletons (unique exact-triple onto completely FREE
 *           target, zero competing claims checked BEFORE guards, crosses ONLY 1 neighbor which is
 *           clean AND immediately adjacent |o.arPos - r.arPos| == 1!)
 *   Slice 2 (Derived Morph):
 *     - Unique-exact-triple derived-morph completion on verified links (lex=1, surf=1, loc=1, morph=0)
 *       where exact (strongs + normalized surface + exact morph) triple is unique in source verse
 *       (unlocking distinct-form repeated-Strong's cases like אֵלַי vs אֵלָיו while STILL rejecting
 *       identical-form repetitions like Isa 48:11 #2!), keeping Greek proper_noun on N- strictly separate.
 *   Slice 3 (Canonical Lemma orig_word):
 *     - Exact-triple-locked canonical orig_word completion on verified links (lex=1, morph=1, loc=1, surf=0)
 *       where strongs_id, orig_word_position, verified_locator, orig_surface, wms.orig_component, and
 *       orig_morphology ALL already match a unique exact-triple source token in the verse (allowing
 *       canonical lemma fix even in local word-order inversions), with full G5100/G5101 & contextual guards.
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
  evaluateRowSliceAMorph,
  evaluateRowSliceBLemma
} = require('./engine_v1_19_verified_link_morph_and_lemma.cjs');
const {
  buildOutsideVerseCleanWitnessIndex,
  checkV120ContextualGuards
} = require('./engine_v1_20_uniform_shift_blocks.cjs');
const {
  evaluateVerseIndependentSingletons,
  applySingletonMovesAtomically
} = require('./engine_v1_23_independent_singletons.cjs');
const { applyMorphAndLemmaUpdatesAtomically } = require('./engine_v1_24_combined_slices.cjs');

const ROOT = path.resolve(__dirname, '..');
const EXPECTED_V404_SHA = '7c5fdd0653daeb9c66d0abf9993002a1ba1af1dea2335377ee6ad07888ed6b88';

function sha256File(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

function sqlVal(v) {
  if (v === null || v === undefined) return 'NULL';
  return `'${String(v).replace(/'/g, "''")}'`;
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
 * Pure, testable verse-level evaluator for Engine v1.25 Slice 1 (Positions):
 *   1A: Monotonic free-target singletons (v1.23 + v1.24.1)
 *   1B: Adjacent exact-triple local swaps (2-row atomic pairs)
 *   1C: Adjacent-1-clean-anchor local inversion singletons onto completely FREE target
 */
function evaluateVerseV125Positions({
  book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx
}) {
  const vk = `${book}:${ch}:${vs}`;
  if (isProtected) return { moves: [], pairs: [], rejected: [], verseReason: 'DEFERRED_PROTECTED_VERSE' };
  if (!tokens || tokens.length === 0) return { moves: [], pairs: [], rejected: [], verseReason: 'DEFERRED_NO_SOURCE_TOKENS' };

  const isGreek = lang === 'greek';
  const expectedEditionPrefix = isGreek ? 'SBLGNT:' : 'OSHB:';
  const expectedMorphSource = isGreek ? 'morphgnt_sblgnt' : 'oshb_wlc';
  const normSurf = (s) => isGreek ? normGreekWord(s || '') : canonHebSurface(s || '');
  const mkLoc = (pos) => isGreek ? `SBLGNT:B${book}.C${ch}.V${vs}.w${pos}` : `OSHB:B${book}.C${bhsCh}.V${bhsVs}.w${pos}`;

  const nonSynt = rows
    .filter(r => !(r.morphPos === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'))))
    .sort((a, b) => a.arPos - b.arPos);

  if (!nonSynt.some(r => r.st && !r.st.overall)) {
    return { moves: [], pairs: [], rejected: [], verseReason: 'ALREADY_CLEAN' };
  }

  const rowPosList = rows.map(r => {
    const posArr = getRealOutsidePositions(r);
    return {
      id: r.id, arPos: r.arPos, posArr,
      minPos: posArr.length ? posArr[0] : null,
      maxPos: posArr.length ? posArr[posArr.length - 1] : null,
      isClean: !!(r.st && r.st.overall)
    };
  });

  // Pass 0 (Pre-Guard Competing Claims): count ALL alerted non-syntactic rows claiming each unique exact-triple target
  const exactMatchByRowId = new Map();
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
    exactMatchByRowId.set(r.id, matches[0]);
    claimCountByTargetPos.set(matches[0].index, (claimCountByTargetPos.get(matches[0].index) || 0) + 1);
  }

  const usedRowIds = new Set();
  const usedTargetPositions = new Set();
  const moves = [];
  const pairs = [];
  const rejected = [];

  // 1A: Monotonic free-target singletons (v1.23 + v1.24.1)
  const r1A = evaluateVerseIndependentSingletons({ book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx });
  for (const m of r1A.moves) {
    usedRowIds.add(m.id);
    usedTargetPositions.add(m.toPos);
    moves.push({ ...m, subSlice: '1A_v123_monotonic_singleton' });
  }

  // 1B: Adjacent Exact-Triple Local Swaps (strictly disjoint from 1A, atomic 2-row pairs)
  for (let i = 0; i + 1 < nonSynt.length; i++) {
    const a = nonSynt[i], b = nonSynt[i + 1];
    if (b.arPos !== a.arPos + 1) continue; // strictly adjacent Arabic words
    if (usedRowIds.has(a.id) || usedRowIds.has(b.id)) continue;
    const ta = exactMatchByRowId.get(a.id), tb = exactMatchByRowId.get(b.id);
    if (!ta || !tb) continue;
    if ((claimCountByTargetPos.get(ta.index) || 0) > 1 || (claimCountByTargetPos.get(tb.index) || 0) > 1) {
      rejected.push({ arPos: a.arPos, reason: 'DEFERRED_COMPETING_ARABIC_CLAIMS_ON_SAME_TRIPLE' });
      continue;
    }
    if (ta.index <= tb.index) continue; // strict local inversion only
    if (ta.index === a.origPos || tb.index === b.origPos) continue; // both must actually move
    if (usedTargetPositions.has(ta.index) || usedTargetPositions.has(tb.index)) continue;
    // v1.25 Guard: Exclude Greek definite articles (RA / G3588) from non-monotonic adjacent swaps (e.g. Gal 1:23 #12/#13)
    if (isGreek && (/^RA\b/.test(ta.morph || '') || /^RA\b/.test(tb.morph || '') || a.strongsId === 'G3588' || b.strongsId === 'G3588')) {
      rejected.push({ arPos: a.arPos, reason: 'DEFERRED_GREEK_ARTICLE_IN_NON_MONOTONIC_SWAP' });
      continue;
    }
    // v1.25.1 / v1.25.2 Guard: Bare preposition (#a) cannot invert AFTER an adjacent noun/adj (#b) in 1B swap (e.g. Ezek 32:4 #2 عَلَى -> עַל after #3 الأَرْضِ -> בָאָרֶץ, and Greek P- -------- after N-/A-)
    const taPosTag = (ta.morph || '').trim().split(/\s+/)[0];
    const tbPosTag = (tb.morph || '').trim().split(/\s+/)[0];
    const aIsBarePrep = isGreek ? (taPosTag === 'P-') : /^(?:[HA]C\/)?[HA]R$/.test(ta.morph || '');
    const bIsNominal = isGreek ? (tbPosTag === 'N-' || tbPosTag === 'A-') : /(?:^|\/)[HA]?[NA]/.test(tb.morph || '');
    if (aIsBarePrep && bIsNominal) {
      rejected.push({ arPos: a.arPos, reason: 'DEFERRED_BARE_PREP_INVERTED_AFTER_NOUN_IN_SWAP' });
      continue;
    }
    // v1.26.1 Guard: Relative particle (HTr / H834 אֲשֶׁר / Greek RR) cannot invert AFTER an adjacent nominal in 1B swap
    // (e.g. Isa 11:10 #5 أَنَّ -> H834 אֲשֶׁר@w6 swapped after #6 أَصْلَ -> שֹׁרֶשׁ@w4 where אֲשֶׁר modifies the noun phrase!)
    const aIsRelativeParticle = isGreek ? (taPosTag === 'RR') : (/(?:^|\/)[HA]?Tr$/.test(ta.morph || '') || a.strongsId === 'H834');
    if (aIsRelativeParticle && bIsNominal) {
      rejected.push({ arPos: a.arPos, reason: 'DEFERRED_RELATIVE_PARTICLE_INVERTED_AFTER_NOMINAL_IN_SWAP' });
      continue;
    }

    // Must not collide with or cross ANY outside row in the verse
    const pairIds = new Set([a.id, b.id]);
    let bad = false;
    for (const o of rowPosList) {
      if (pairIds.has(o.id) || o.posArr.length === 0) continue;
      if (o.posArr.includes(ta.index) || o.posArr.includes(tb.index)) { bad = true; break; }
      const minT = tb.index, maxT = ta.index;
      if (o.arPos < a.arPos && o.maxPos >= minT) { bad = true; break; }
      if (o.arPos > b.arPos && o.minPos <= maxT) { bad = true; break; }
    }
    if (bad) {
      rejected.push({ arPos: a.arPos, reason: 'DEFERRED_PAIR_OUTSIDE_COLLISION_OR_CROSSING' });
      continue;
    }
    const ga = checkV120ContextualGuards(a, ta, lang, vk, witnessIdx);
    const gb = checkV120ContextualGuards(b, tb, lang, vk, witnessIdx);
    if (!ga.ok || !gb.ok) {
      rejected.push({ arPos: a.arPos, reason: !ga.ok ? ga.reason : gb.reason });
      continue;
    }

    usedRowIds.add(a.id);
    usedRowIds.add(b.id);
    usedTargetPositions.add(ta.index);
    usedTargetPositions.add(tb.index);
    const pairId = `${vk}#${a.arPos}-${b.arPos}`;
    const mkMove = (r, t, g) => ({
      subSlice: '1B_adjacent_exact_triple_swap',
      pairId,
      vk, lang, id: r.id, arPos: r.arPos, arWord: r.arWord,
      strongsId: r.strongsId, origSurface: r.origSurface, origMorph: r.origMorph,
      wmsPrimaryId: r.wms[0].id,
      fromPos: r.origPos, toPos: t.index, delta: t.index - r.origPos,
      fromLocator: r.locator, toLocator: mkLoc(t.index),
      witnessCount: g.witnessCount
    });
    const ma = mkMove(a, ta, ga);
    const mb = mkMove(b, tb, gb);
    pairs.push({ pairId, vk, lang, members: [ma, mb] });
    moves.push(ma, mb);
  }

  // 1C: Adjacent-1-Clean-Anchor Local Inversion Singletons onto completely FREE target
  //     (disjoint from 1A and 1B, crosses ONLY 1 neighbor which is clean AND strictly adjacent |o.arPos - r.arPos| == 1)
  const cand1C = [];
  for (const r of nonSynt) {
    if (usedRowIds.has(r.id)) continue;
    const targetTok = exactMatchByRowId.get(r.id);
    if (!targetTok) continue;
    const delta = targetTok.index - r.origPos;
    if (delta === 0) continue;
    if ((claimCountByTargetPos.get(targetTok.index) || 0) > 1) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_COMPETING_ARABIC_CLAIMS_ON_SAME_TRIPLE' });
      continue;
    }
    if (usedTargetPositions.has(targetTok.index)) continue;
    // v1.25 Guard: Exclude Greek definite articles (RA / G3588) from non-monotonic clean-anchor inversions (e.g. Eph 6:21 #11)
    if (isGreek && (/^RA\b/.test(targetTok.morph || '') || r.strongsId === 'G3588')) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_GREEK_ARTICLE_IN_NON_MONOTONIC_INVERSION' });
      continue;
    }

    let occupied = false;
    const crossed = [];
    for (const o of rowPosList) {
      if (o.id === r.id || o.posArr.length === 0) continue;
      if (o.posArr.includes(targetTok.index)) { occupied = true; break; }
      if ((o.arPos < r.arPos && o.maxPos >= targetTok.index) || (o.arPos > r.arPos && o.minPos <= targetTok.index)) {
        crossed.push(o);
      }
    }
    if (occupied) continue;
    if (crossed.length !== 1) continue;
    const cr = crossed[0];
    if (!cr.isClean || Math.abs(cr.arPos - r.arPos) !== 1) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_NON_ADJACENT_OR_UNCLEAN_CROSSING' });
      continue;
    }
    // v1.27.3 Guard: Extend v1.25.2/v1.26.1 1B inversion guards to 1C when r inverts AFTER an adjacent clean nominal (cr.arPos === r.arPos + 1, targetTok.index > cr.minPos)
    // (blocks Isa 11:10 #5 أَنَّ -> H834 אֲשֶׁר@w6 crossing clean #6 أَصْلَ@w4 after Track 1 fixes #6!)
    if (cr.arPos > r.arPos && targetTok.index > cr.minPos) {
      const crRow = rows.find(x => x.id === cr.id);
      const rPosTag = (targetTok.morph || '').trim().split(/\s+/)[0];
      const crMorph = crRow ? (crRow.origMorph || '') : '';
      const crPosTag = crMorph.trim().split(/\s+/)[0];
      const rIsBarePrep = isGreek ? (rPosTag === 'P-') : /^(?:[HA]C\/)?[HA]R$/.test(targetTok.morph || '');
      const rIsRelativeParticle = isGreek ? (rPosTag === 'RR') : (/(?:^|\/)[HA]?Tr$/.test(targetTok.morph || '') || r.strongsId === 'H834');
      const crIsNominal = isGreek ? (crPosTag === 'N-' || crPosTag === 'A-') : /(?:^|\/)[HA]?[NA]/.test(crMorph);
      if (rIsBarePrep && crIsNominal) {
        rejected.push({ arPos: r.arPos, reason: 'DEFERRED_BARE_PREP_INVERTED_AFTER_NOUN_IN_1C' });
        continue;
      }
      if (rIsRelativeParticle && crIsNominal) {
        rejected.push({ arPos: r.arPos, reason: 'DEFERRED_RELATIVE_PARTICLE_INVERTED_AFTER_NOMINAL_IN_1C' });
        continue;
      }
    }
    const g = checkV120ContextualGuards(r, targetTok, lang, vk, witnessIdx);
    if (!g.ok) {
      rejected.push({ arPos: r.arPos, reason: g.reason });
      continue;
    }
    cand1C.push({ r, targetTok, delta, witnessCount: g.witnessCount, crossedArPos: cr.arPos });
  }

  // Ensure no two 1C singletons in the same verse share a target or cross each other or cross a 1A/1B move
  const c1CTargetCounts = new Map();
  for (const c of cand1C) c1CTargetCounts.set(c.targetTok.index, (c1CTargetCounts.get(c.targetTok.index) || 0) + 1);
  for (const c of cand1C) {
    if (c1CTargetCounts.get(c.targetTok.index) > 1) continue;
    let conflict = false;
    for (const m of moves) {
      if (m.toPos === c.targetTok.index) { conflict = true; break; }
      if ((m.arPos < c.r.arPos && m.toPos >= c.targetTok.index) || (m.arPos > c.r.arPos && m.toPos <= c.targetTok.index)) {
        conflict = true; break;
      }
    }
    if (conflict) continue;
    usedRowIds.add(c.r.id);
    usedTargetPositions.add(c.targetTok.index);
    moves.push({
      subSlice: '1C_adjacent_clean_inversion_singleton',
      vk, lang, id: c.r.id, arPos: c.r.arPos, arWord: c.r.arWord,
      strongsId: c.r.strongsId, origSurface: c.r.origSurface, origMorph: c.r.origMorph,
      wmsPrimaryId: c.r.wms[0].id,
      fromPos: c.r.origPos, toPos: c.targetTok.index, delta: c.delta,
      fromLocator: c.r.locator, toLocator: mkLoc(c.targetTok.index),
      witnessCount: c.witnessCount, crossedCleanArPos: c.crossedArPos
    });
  }

  return { moves, pairs, rejected, verseReason: moves.length > 0 ? 'ACCEPTED' : 'NONE' };
}

/**
 * Dedicated atomic applier for 1B adjacent swap pairs:
 * Updates BOTH rows (word_mappings + primary word_mapping_strongs = 4 UPDATEs) inside ONE
 * `BEGIN IMMEDIATE ... COMMIT` transaction per pair, with `.bail on` + `CHECK(ok = 1)` after
 * EVERY UPDATE so any pre-value or WMS mismatch rolls back ALL 4 updates atomically!
 */
function applyAdjacentSwapPairsAtomically(dbPath, pairRecordsByPairId, sqlitePath) {
  const entries = Array.from(pairRecordsByPairId.entries());
  if (entries.length === 0) return { pairsApplied: 0, rowsApplied: 0, sqlChanges: 0 };

  for (const [pairId, members] of entries) {
    if (!Array.isArray(members) || members.length !== 2) {
      throw new Error(`INCOMPLETE_SWAP_PAIR(${pairId}): expected 2 members, got ${members ? members.length : 0}`);
    }
    for (const m of members) {
      if (!m.id || !m.wmsPrimaryId || !m.before || !m.after) {
        throw new Error(`INVALID_PAIR_MEMBER(${pairId})`);
      }
      if (m.before.orig_word_position === m.after.orig_word_position) {
        throw new Error(`ZERO_SHIFT_PAIR_MEMBER(${pairId}:${m.id})`);
      }
    }
  }

  const stmts = [
    '.bail on',
    'CREATE TEMP TABLE IF NOT EXISTS _v125_pair_guard (ok INTEGER CHECK (ok = 1));'
  ];

  for (const [, members] of entries) {
    stmts.push('BEGIN IMMEDIATE;');
    for (const m of members) {
      stmts.push(
        `UPDATE word_mappings SET orig_word_position=${m.after.orig_word_position}, verified_locator=${sqlVal(m.after.verified_locator)} ` +
        `WHERE id=${sqlVal(m.id)} AND orig_word_position=${m.before.orig_word_position} AND verified_locator=${sqlVal(m.before.verified_locator)};`
      );
      stmts.push('INSERT INTO _v125_pair_guard VALUES (CASE WHEN changes() = 1 THEN 1 ELSE 0 END);');
      stmts.push(
        `UPDATE word_mapping_strongs SET orig_word_position=${m.after.orig_word_position} ` +
        `WHERE rowid=${m.wmsPrimaryId} AND mapping_id=${sqlVal(m.id)} AND link_role='primary' AND orig_word_position=${m.before.orig_word_position};`
      );
      stmts.push('INSERT INTO _v125_pair_guard VALUES (CASE WHEN changes() = 1 THEN 1 ELSE 0 END);');
    }
    stmts.push('COMMIT;');
  }

  const tmpSql = path.join(path.dirname(dbPath), `_tmp_v125_pairs_${process.pid}_${Date.now()}.sql`);
  fs.writeFileSync(tmpSql, stmts.join('\n') + '\n', 'utf8');
  try {
    execFileSync(sqlitePath, [dbPath], {
      input: `.read ${tmpSql.replace(/\\/g, '/')}\n`,
      maxBuffer: 64 * 1024 * 1024
    });
  } catch (err) {
    throw new Error(`ATOMIC_PAIR_TRANSACTION_ROLLED_BACK: ${err.message}`);
  } finally {
    try { fs.unlinkSync(tmpSql); } catch (_) {}
  }
  return { pairsApplied: entries.length, rowsApplied: entries.length * 2, sqlChanges: entries.length * 4 };
}

function runIsolatedV125() {
  const t0 = Date.now();
  const sqlitePath = getSqlitePath(ROOT);
  const BASE_DB = path.join(ROOT, 'scratch/v404_approved_backup.db');
  const V404_STATUS = path.join(ROOT, 'scratch/v1_24_union_status.tsv');

  if (!fs.existsSync(BASE_DB)) throw new Error(`Missing approved v404 DB: ${BASE_DB}`);
  const baseSha = sha256File(BASE_DB);
  if (baseSha !== EXPECTED_V404_SHA) throw new Error(`Base DB SHA mismatch: ${baseSha}`);
  const protectedSet = loadProtectedAdjudicatedVerses(ROOT);
  const baseProtectedFp = computeProtectedRegistryFingerprint(BASE_DB, protectedSet);

  const statusMap = new Map();
  let totalRows = 0, cleanRows = 0;
  for (const l of fs.readFileSync(V404_STATUS, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const [id, , , ov, lex, surf, morph, loc] = l.split('\t');
    const st = { overall: ov === '1', lexical: lex === '1', lemmaSurface: surf === '1', morphology: morph === '1', sourceLocator: loc === '1' };
    statusMap.set(id, st);
    totalRows++;
    if (st.overall) cleanRows++;
  }
  if (totalRows !== 434351 || cleanRows !== 197355) throw new Error(`v404 status mismatch: ${cleanRows}/${totalRows}`);

  const witnessIdx = buildOutsideVerseCleanWitnessIndex(BASE_DB, statusMap, sqlitePath, ROOT);
  const sources = loadAllSources();

  const tmpSql = path.join(ROOT, 'scratch/_tmp_v125_gen.sql');
  const tmpWm = path.join(ROOT, 'scratch/_tmp_v125_gen_wm.tsv');
  const tmpWms = path.join(ROOT, 'scratch/_tmp_v125_gen_wms.tsv');
  const tmpStr = path.join(ROOT, 'scratch/_tmp_v125_gen_str.tsv');
  fs.writeFileSync(tmpSql,
    `.mode tabs\n.headers off\n` +
    `.output ${tmpWm.replace(/\\/g, '/')}\n` +
    `SELECT wm.id, vr.book_id, vr.chapter_num, vr.verse_num, wm.ar_word_position, wm.ar_word, COALESCE(wm.orig_word_position,''), COALESCE(wm.strongs_id,''), COALESCE(wm.orig_word,''), COALESCE(wm.orig_surface,''), COALESCE(wm.orig_morphology,''), COALESCE(wm.morph_pos,''), COALESCE(wm.morph_stem,''), COALESCE(wm.morph_tense,''), COALESCE(wm.morph_voice,''), COALESCE(wm.morph_mood,''), COALESCE(wm.morph_person,''), COALESCE(wm.morph_number,''), COALESCE(wm.morph_gender,''), COALESCE(wm.morph_case,''), COALESCE(wm.verified_locator,''), COALESCE(wm.morph_source,''), COALESCE(wm.verified_source,''), COALESCE(wm.relation_type,'') FROM verses vr JOIN word_mappings wm ON wm.verse_id = vr.id ORDER BY vr.book_id, vr.chapter_num, vr.verse_num, wm.ar_word_position;\n` +
    `.output ${tmpWms.replace(/\\/g, '/')}\n` +
    `SELECT rowid, mapping_id, COALESCE(strongs_id,''), COALESCE(orig_word_position,''), COALESCE(link_role,''), COALESCE(link_order,1), COALESCE(orig_component,''), COALESCE(orig_morphology,'') FROM word_mapping_strongs ORDER BY mapping_id, link_order;\n` +
    `.output ${tmpStr.replace(/\\/g, '/')}\n` +
    `SELECT strongs_id, COALESCE(original_word,'') FROM strongs_entries;\n`,
    'utf8'
  );
  execFileSync(sqlitePath, [BASE_DB], { input: `.read ${tmpSql.replace(/\\/g, '/')}\n`, maxBuffer: 64 * 1024 * 1024 });

  const strongsLexicon = new Map();
  for (const l of fs.readFileSync(tmpStr, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const [sid, ow] = l.split('\t');
    strongsLexicon.set(sid, ow || '');
  }
  const wmsByMapping = new Map();
  for (const l of fs.readFileSync(tmpWms, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const [rid, mid, sid, opos, role, lord, comp, om] = l.split('\t');
    if (!wmsByMapping.has(mid)) wmsByMapping.set(mid, []);
    wmsByMapping.get(mid).push({
      id: parseInt(rid, 10), strongsId: sid, origPos: opos ? parseInt(opos, 10) : null,
      role, linkOrder: parseInt(lord, 10) || 1, origComponent: comp || null, origMorph: om || null
    });
  }
  const byVerse = new Map();
  for (const l of fs.readFileSync(tmpWm, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const p = l.split('\t');
    const [
      id, bS, cS, vS, apS, arWord, opS, sid, origWord, origSurface, origMorph,
      morphPos, morphStem, morphTense, morphVoice, morphMood, morphPerson, morphNumber, morphGender, morphCase,
      locator, morphSource, verifiedSource, relType
    ] = p;
    const book = parseInt(bS, 10), ch = parseInt(cS, 10), vs = parseInt(vS, 10);
    const vk = `${book}:${ch}:${vs}`;
    const r = {
      id, book, ch, vs, vk, arPos: parseInt(apS, 10), arWord,
      origPos: opS ? parseInt(opS, 10) : null,
      strongsId: sid || null, origWord: origWord || null, origSurface: origSurface || null, origMorph: origMorph || null,
      morphPos: morphPos || null, morphStem: morphStem || null, morphTense: morphTense || null,
      morphVoice: morphVoice || null, morphMood: morphMood || null, morphPerson: morphPerson || null,
      morphNumber: morphNumber || null, morphGender: morphGender || null, morphCase: morphCase || null,
      locator: locator || null, morphSource: morphSource || null, verifiedSource: verifiedSource || null, relType: relType || null,
      wms: wmsByMapping.get(id) || [],
      st: statusMap.get(id)
    };
    if (!byVerse.has(vk)) byVerse.set(vk, []);
    byVerse.get(vk).push(r);
  }
  try { fs.unlinkSync(tmpSql); fs.unlinkSync(tmpWm); fs.unlinkSync(tmpWms); fs.unlinkSync(tmpStr); } catch (_) {}

  const slice1Recs = [];
  const slice2Recs = [];
  const slice3Recs = [];

  for (const [vk, rows] of byVerse.entries()) {
    const [book, ch, vs] = vk.split(':').map(Number);
    const isGreek = book >= 40;
    const lang = isGreek ? 'greek' : (isBiblicalAramaicVerse(book, ch, vs) ? 'aramaic' : 'hebrew');
    let bhsCh = ch, bhsVs = vs, tokens = null;
    if (isGreek) tokens = sources.sblByBook[book] ? sources.sblByBook[book].get(`${ch}:${vs}`) : null;
    else { [bhsCh, bhsVs] = getBhsChapterVerse(book, ch, vs); tokens = sources.oshbByBook[book] ? sources.oshbByBook[book].get(`${OT_BOOK_MAP[book]}.${bhsCh}.${bhsVs}`) : null; }
    const isProtected = protectedSet.has(vk);
    if (isProtected || !tokens || tokens.length === 0) continue;

    // Slice 1 (1A + 1B + 1C)
    const r1 = evaluateVerseV125Positions({ book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx });
    for (const m of r1.moves) {
      slice1Recs.push({
        slice: 'slice1_positions',
        subSlice: m.subSlice,
        pairId: m.pairId || null,
        vk, lang, id: m.id, arPos: m.arPos, arWord: m.arWord,
        strongsId: m.strongsId, origSurface: m.origSurface, origMorph: m.origMorph,
        wmsPrimaryId: m.wmsPrimaryId, delta: m.delta, witnessCount: m.witnessCount,
        reason: m.subSlice.toUpperCase(),
        before: { orig_word_position: m.fromPos, verified_locator: m.fromLocator },
        after: { orig_word_position: m.toPos, verified_locator: m.toLocator }
      });
    }

    // Slice 2 & Slice 3 (unique exact-triple verified links on v404)
    const verseCleanAnchors = rows.filter(x => x.st && x.st.overall).map(x => {
      const p = getRealOutsidePositions(x);
      return p.length ? { id: x.id, arPos: x.arPos, minPos: p[0], maxPos: p[p.length - 1] } : null;
    }).filter(Boolean);
    const tokByIdx = new Map(tokens.map(t => [t.index, t]));
    const normSurf = (s) => isGreek ? normGreekWord(s || '') : canonHebSurface(s || '');

    for (const r of rows) {
      if (!r.st || r.st.overall) continue;
      const tok = r.origPos ? tokByIdx.get(r.origPos) : null;
      if (!tok || !r.strongsId || !r.origSurface || !r.origMorph) continue;
      const isCompound = !isGreek && !!findOshbCompoundSpanAt(tokens, tok.index);
      const ns = normSurf(r.origSurface);
      const tripleMatches = tokens.filter(t => {
        if (!isGreek && findOshbCompoundSpanAt(tokens, t.index)) return false;
        const lexOk = isGreek ? (t.lemma && greekStrongsMatchesLemma(r.strongsId, t.lemma)) : (t.lemma && verifyHebrewStrongsAgainstLemma(r.strongsId, t.lemma, r.origMorph));
        const tS = isGreek ? normSurf(t.surfaceClean || t.surfaceNorm || t.surface || '') : normSurf(t.text || t.surface || '');
        return lexOk && tS === ns && (t.morph || '') === r.origMorph;
      }).length;
      if (tripleMatches !== 1) continue;

      const locks = {
        strongs_id: r.strongsId,
        orig_word_position: r.origPos,
        verified_locator: r.locator,
        orig_surface: r.origSurface,
        orig_morphology: r.origMorph
      };

      if (r.st.lexical && r.st.sourceLocator && r.st.lemmaSurface && !r.st.morphology) {
        // Keep Greek proper_noun on N- strictly separate!
        if (isGreek && r.morphPos === 'proper_noun' && r.origMorph.startsWith('N-')) continue;
        // Since exact triple is unique in source verse (tripleMatches === 1), pass [tok] so distinct-form repeated Strong's
        // (e.g. אֵלַי vs אֵלָיו) are accepted while identical-form repetitions (like Isa 48:11 #2) were already blocked above!
        const resA = evaluateRowSliceAMorph({ r, tok, tokens: [tok], lang, book, ch, vs, bhsCh, bhsVs, isProtected, isCompound, witnessIdx, verseCleanAnchors });
        if (resA.accepted) {
          slice2Recs.push({
            slice: 'slice2_derived_morph',
            vk, lang, id: r.id, arPos: r.arPos, arWord: r.arWord,
            strongsId: r.strongsId, origPos: r.origPos, origSurface: r.origSurface, origMorph: r.origMorph,
            changedFields: resA.changedFields,
            reason: `UNIQUE_TRIPLE_DERIVED_MORPH(${resA.changedFields.join(',')})`,
            locks, before: resA.before, after: resA.after
          });
        }
      } else if (r.st.lexical && r.st.sourceLocator && r.st.morphology && !r.st.lemmaSurface) {
        // v1.25.1: ALWAYS enforce verseCleanAnchors in Slice 3 so anchor-crossing links (e.g. Mark 2:21 #7, Matt 3:4 #11, Luke 8:29 #10) are strictly rejected!
        const resB = evaluateRowSliceBLemma({ r, tok, lang, book, ch, vs, bhsCh, bhsVs, isProtected, isCompound, witnessIdx, hebLexMap: strongsLexicon, verseCleanAnchors });
        if (resB.accepted) {
          slice3Recs.push({
            slice: 'slice3_canonical_lemma',
            vk, lang, id: r.id, arPos: r.arPos, arWord: r.arWord,
            strongsId: r.strongsId, origPos: r.origPos, origSurface: r.origSurface, origMorph: r.origMorph,
            reason: 'UNIQUE_TRIPLE_LOCKED_CANONICAL_ORIG_WORD',
            locks, before: resB.before, after: resB.after
          });
        }
      }
    }
  }

  // Verify strict disjointness across all 3 slices
  const s1Ids = new Set(slice1Recs.map(x => x.id));
  const s2Ids = new Set(slice2Recs.map(x => x.id));
  const s3Ids = new Set(slice3Recs.map(x => x.id));
  const ov12 = slice2Recs.filter(x => s1Ids.has(x.id)).length;
  const ov13 = slice3Recs.filter(x => s1Ids.has(x.id)).length;
  const ov23 = slice3Recs.filter(x => s2Ids.has(x.id)).length;
  if (ov12 || ov13 || ov23) throw new Error(`SLICE_ID_OVERLAP: ${ov12},${ov13},${ov23}`);

  const unionRecs = [...slice1Recs, ...slice2Recs, ...slice3Recs];

  const pS1 = path.join(ROOT, 'scripts/engine_v1_25_slice1_positions_diff.jsonl');
  const pS2 = path.join(ROOT, 'scripts/engine_v1_25_slice2_morph_diff.jsonl');
  const pS3 = path.join(ROOT, 'scripts/engine_v1_25_slice3_lemma_diff.jsonl');
  const pUn = path.join(ROOT, 'scripts/engine_v1_25_union_frozen_diff.jsonl');
  fs.writeFileSync(pS1, slice1Recs.map(x => JSON.stringify(x)).join('\n') + '\n', 'utf8');
  fs.writeFileSync(pS2, slice2Recs.map(x => JSON.stringify(x)).join('\n') + '\n', 'utf8');
  fs.writeFileSync(pS3, slice3Recs.map(x => JSON.stringify(x)).join('\n') + '\n', 'utf8');
  fs.writeFileSync(pUn, unionRecs.map(x => JSON.stringify(x)).join('\n') + '\n', 'utf8');

  // Split Slice 1 into singletons (1A + 1C) vs atomic swap pairs (1B)
  const s1Singletons = slice1Recs.filter(x => !x.pairId);
  const s1PairsMap = new Map();
  for (const x of slice1Recs.filter(r => !!r.pairId)) {
    if (!s1PairsMap.has(x.pairId)) s1PairsMap.set(x.pairId, []);
    s1PairsMap.get(x.pairId).push(x);
  }

  const dbS1 = path.join(ROOT, 'scratch/isolated_v1_25_slice1.db');
  const dbS2 = path.join(ROOT, 'scratch/isolated_v1_25_slice2.db');
  const dbS3 = path.join(ROOT, 'scratch/isolated_v1_25_slice3.db');
  const dbUn = path.join(ROOT, 'scratch/isolated_v1_25_union.db');

  fs.copyFileSync(BASE_DB, dbS1);
  applySingletonMovesAtomically(dbS1, s1Singletons, sqlitePath);
  applyAdjacentSwapPairsAtomically(dbS1, s1PairsMap, sqlitePath);
  const fpS1 = verifyProtectedFingerprintsEqual(baseProtectedFp, computeProtectedRegistryFingerprint(dbS1, protectedSet), 'v1.25_slice1');

  fs.copyFileSync(BASE_DB, dbS2);
  applyMorphAndLemmaUpdatesAtomically(dbS2, slice2Recs, sqlitePath);
  const fpS2 = verifyProtectedFingerprintsEqual(baseProtectedFp, computeProtectedRegistryFingerprint(dbS2, protectedSet), 'v1.25_slice2');

  fs.copyFileSync(BASE_DB, dbS3);
  applyMorphAndLemmaUpdatesAtomically(dbS3, slice3Recs, sqlitePath);
  const fpS3 = verifyProtectedFingerprintsEqual(baseProtectedFp, computeProtectedRegistryFingerprint(dbS3, protectedSet), 'v1.25_slice3');

  fs.copyFileSync(BASE_DB, dbUn);
  applySingletonMovesAtomically(dbUn, s1Singletons, sqlitePath);
  applyAdjacentSwapPairsAtomically(dbUn, s1PairsMap, sqlitePath);
  applyMorphAndLemmaUpdatesAtomically(dbUn, [...slice2Recs, ...slice3Recs], sqlitePath);
  const fpUn = verifyProtectedFingerprintsEqual(baseProtectedFp, computeProtectedRegistryFingerprint(dbUn, protectedSet), 'v1.25_union');

  const countByLang = (arr) => ({
    hebrew: arr.filter(x => x.lang === 'hebrew').length,
    aramaic: arr.filter(x => x.lang === 'aramaic').length,
    greek: arr.filter(x => x.lang === 'greek').length
  });
  const countSub = (sub) => slice1Recs.filter(x => x.subSlice === sub).length;

  const summary = {
    generatedAt: new Date().toISOString(),
    elapsedMs: Date.now() - t0,
    baseDb: 'scratch/v404_approved_backup.db',
    baseDbSha256: baseSha,
    witnessIndexFrozenOnV404CleanRows: witnessIdx.cleanRowsIndexed,
    slices: {
      slice1_positions: {
        rows: slice1Recs.length,
        verses: new Set(slice1Recs.map(x => x.vk)).size,
        subSlices: {
          '1A_v123_monotonic_singleton': countSub('1A_v123_monotonic_singleton'),
          '1B_adjacent_exact_triple_swap': countSub('1B_adjacent_exact_triple_swap'),
          '1B_pairCount': s1PairsMap.size,
          '1C_adjacent_clean_inversion_singleton': countSub('1C_adjacent_clean_inversion_singleton')
        },
        byLang: countByLang(slice1Recs),
        diffPath: 'scripts/engine_v1_25_slice1_positions_diff.jsonl',
        diffSha256: sha256File(pS1),
        isolatedDbSha256: sha256File(dbS1),
        protectedIdentical: fpS1.identical
      },
      slice2_derived_morph: {
        rows: slice2Recs.length,
        verses: new Set(slice2Recs.map(x => x.vk)).size,
        byLang: countByLang(slice2Recs),
        diffPath: 'scripts/engine_v1_25_slice2_morph_diff.jsonl',
        diffSha256: sha256File(pS2),
        isolatedDbSha256: sha256File(dbS2),
        protectedIdentical: fpS2.identical
      },
      slice3_canonical_lemma: {
        rows: slice3Recs.length,
        verses: new Set(slice3Recs.map(x => x.vk)).size,
        byLang: countByLang(slice3Recs),
        diffPath: 'scripts/engine_v1_25_slice3_lemma_diff.jsonl',
        diffSha256: sha256File(pS3),
        isolatedDbSha256: sha256File(dbS3),
        protectedIdentical: fpS3.identical
      },
      union_all_three: {
        rows: unionRecs.length,
        verses: new Set(unionRecs.map(x => x.vk)).size,
        byLang: countByLang(unionRecs),
        overlapBetweenSlices: { s1_s2: ov12, s1_s3: ov13, s2_s3: ov23 },
        diffPath: 'scripts/engine_v1_25_union_frozen_diff.jsonl',
        diffSha256: sha256File(pUn),
        isolatedDbSha256: sha256File(dbUn),
        protectedIdentical: fpUn.identical,
        protectedWordMappingsSha256: fpUn.wordMappingsSha256,
        protectedWordMappingStrongsSha256: fpUn.wordMappingStrongsSha256
      }
    }
  };

  fs.writeFileSync(path.join(ROOT, 'scripts/engine_v1_25_summary.json'), JSON.stringify(summary, null, 2), 'utf8');

  console.log('\n=== ENGINE v1.25 FROZEN DIFFS & ISOLATED DBs ===');
  console.log(`Slice 1 (Pos)   : ${slice1Recs.length} rows / ${summary.slices.slice1_positions.verses} verses | sub=${JSON.stringify(summary.slices.slice1_positions.subSlices)} | lang=${JSON.stringify(summary.slices.slice1_positions.byLang)}`);
  console.log(`Slice 2 (Morph) : ${slice2Recs.length} rows / ${summary.slices.slice2_derived_morph.verses} verses | lang=${JSON.stringify(summary.slices.slice2_derived_morph.byLang)}`);
  console.log(`Slice 3 (Lemma) : ${slice3Recs.length} rows / ${summary.slices.slice3_canonical_lemma.verses} verses | lang=${JSON.stringify(summary.slices.slice3_canonical_lemma.byLang)}`);
  console.log(`Union (1+2+3)   : ${unionRecs.length} rows / ${summary.slices.union_all_three.verses} verses | SHA=${summary.slices.union_all_three.diffSha256.slice(0, 12)}...`);
  console.log(`Protected FPs   : identical=${fpUn.identical} (${fpUn.wordMappingsSha256.slice(0, 12)}... / ${fpUn.wordMappingStrongsSha256.slice(0, 12)}...)`);
  console.log(`Elapsed         : ${summary.elapsedMs}ms`);
}

module.exports = {
  evaluateVerseV125Positions,
  applyAdjacentSwapPairsAtomically
};

if (require.main === module) {
  runIsolatedV125();
}
