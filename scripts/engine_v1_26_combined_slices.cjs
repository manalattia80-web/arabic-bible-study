/**
 * scripts/engine_v1_26_combined_slices.cjs
 *
 * Engine v1.26 Comprehensive 3-Slice Isolated Trial on Approved v405 DB
 * (scratch/v405_approved_backup.db — SHA 11372736... — NEVER mutated!):
 *
 *   Slice 1 (Position Correction):
 *     - 1A: Monotonic free-target singletons (v1.23 + v1.24.1 + v1.25.2 guards)
 *     - 1B: Adjacent exact-triple local swaps (2-row atomic pairs)
 *     - 1C: Adjacent-1-clean-anchor local inversion singletons onto FREE target
 *     - 1D: Truly coupled multi-row atomic components (v1.22 re-evaluated on v405,
 *           strictly disjoint from 1A/1B/1C, with pre-guard competing-claims check
 *           and all v1.25.2 contextual guards)
 *   Slice 2 (Derived Morphology):
 *     - Unique-exact-triple derived morphology completion on verified links
 *       (lex=1, surf=1, loc=1, morph=0), including Aramaic determined-state `/Td`
 *       nouns/adjectives (e.g. ANcmsd/Td, AR/Ncmpd/Td) whose trailing `/Td` marks
 *       morph_case='determined', locking strongs_id/orig_word_position/verified_locator/
 *       orig_surface/orig_morphology, keeping Greek proper_noun on N- strictly separate.
 *   Slice 3 (Locator Normalization & Primary WMS Sync):
 *     - Verified-position rows (lex=1, surf=1, morph=1, loc=0) with single primary WMS,
 *       ZERO position collision across all verse rows/WMS, ZERO clean-anchor crossing,
 *       non-protected, non-syntactic, non-TR, non-compound, passing all v1.25.2
 *       contextual guards + frozen v405 outside-verse clean witness.
 *     - Normalizes verified_locator to canonical OSHB/SBLGNT versification and/or syncs
 *       primary word_mapping_strongs.orig_word_position inside ONE atomic transaction
 *       per row (`applyLocatorAndWmsSyncAtomically`, `.bail on` + `CHECK(ok=1)`).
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
  checkVerseCleanAnchorCrossing
} = require('./engine_v1_19_verified_link_morph_and_lemma.cjs');
const {
  buildOutsideVerseCleanWitnessIndex,
  checkV120ContextualGuards
} = require('./engine_v1_20_uniform_shift_blocks.cjs');
const {
  evaluateVerseCoupledAtomicComponents,
  applyCoupledMovesAtomically
} = require('./engine_v1_22_coupled_groups.cjs');
const {
  applySingletonMovesAtomically
} = require('./engine_v1_23_independent_singletons.cjs');
const {
  applyMorphAndLemmaUpdatesAtomically
} = require('./engine_v1_24_combined_slices.cjs');
const {
  evaluateVerseV125Positions,
  applyAdjacentSwapPairsAtomically
} = require('./engine_v1_25_combined_slices.cjs');

const ROOT = path.resolve(__dirname, '..');
const EXPECTED_V405_SHA = '11372736a245fc3288d795035d7f2c43fc7b946d54d55f2f71bf96f1f8e05fa6';

function sha256File(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

function sqlVal(v) {
  if (v === null || v === undefined) return 'NULL';
  return `'${String(v).replace(/'/g, "''")}'`;
}

function normNull(v) {
  return (v === null || v === undefined || v === '') ? null : String(v);
}

/**
 * Pure, testable evaluator for Aramaic `/Td` determined-state derived morphology
 * (e.g. ANcmsd/Td, AR/Ncmpd/Td, AC/Ncfsd/Td, AAafsd/Td) on verified links.
 */
function evaluateRowAramaicTdDerivedMorph({
  r, tok, tokens, lang, book, ch, vs, bhsCh, bhsVs, isProtected, isCompound, witnessIdx, verseCleanAnchors
}) {
  if (isProtected) return { accepted: false, reason: 'DEFERRED_PROTECTED_VERSE' };
  if (lang !== 'aramaic') return { accepted: false, reason: 'NOT_ARAMAIC' };
  if (isCompound || r.relType === 'compound_phrase') return { accepted: false, reason: 'DEFERRED_COMPOUND' };
  if (!r.strongsId || !r.origSurface || !r.origMorph || !tok) return { accepted: false, reason: 'DEFERRED_MISSING_FIELDS' };
  if ((r.locator && r.locator.startsWith('TR:')) || r.morphSource === 'morphgnt_tr' || r.verifiedSource === 'morphgnt_tr') {
    return { accepted: false, reason: 'DEFERRED_TR_EDITION' };
  }
  if ((r.morphSource && r.morphSource !== 'oshb_wlc') || (r.verifiedSource && r.verifiedSource !== 'oshb_wlc')) {
    return { accepted: false, reason: 'DEFERRED_WRONG_MORPH_SOURCE' };
  }
  if (validateOldLocatorIdentity(r, { book, ch, vs, bhsCh, bhsVs, isGreek: false })) {
    return { accepted: false, reason: 'DEFERRED_OLD_LOCATOR_IDENTITY' };
  }
  if (r.origMorph !== (tok.morph || '')) return { accepted: false, reason: 'DEFERRED_RAW_MORPH_MISMATCH' };
  if (!r.origMorph.endsWith('/Td')) return { accepted: false, reason: 'NOT_ARAMAIC_TD' };

  const segs = r.origMorph.split('/');
  // Find the N/A core segment immediately preceding /Td
  const coreSeg = segs[segs.length - 2] || '';
  const core = coreSeg.replace(/^A(?=[A-Z])/, '');
  if (!((core[0] === 'N' || core[0] === 'A') && core[1] !== 'p' && core.length >= 5 && core[4] === 'd')) {
    return { accepted: false, reason: 'DEFERRED_NON_DETERMINED_NA_TD' };
  }

  const gMap = { m: 'masculine', f: 'feminine', b: 'common', c: 'common' };
  const nMap = { s: 'singular', p: 'plural', d: 'dual' };
  const expGender = gMap[core[2]] || null;
  const expNumber = nMap[core[3]] || null;
  const expCase = 'determined';
  const expPos = core[0] === 'A' ? 'adjective' : 'noun';
  if (!expGender || !expNumber) return { accepted: false, reason: 'DEFERRED_UNKNOWN_GENDER_NUMBER' };

  // Check anchor crossing
  const anchorErr = checkVerseCleanAnchorCrossing(r, verseCleanAnchors);
  if (anchorErr) return { accepted: false, reason: anchorErr };

  // Check contextual guards + outside-verse clean witness
  const vk = `${book}:${ch}:${vs}`;
  const g = checkV120ContextualGuards(r, tok, lang, vk, witnessIdx);
  if (!g.ok) return { accepted: false, reason: g.reason };

  // Check exact triple uniqueness in verse
  const ns = canonHebSurface(r.origSurface);
  const tripleMatches = tokens.filter(t => {
    if (findOshbCompoundSpanAt(tokens, t.index)) return false;
    const lexOk = t.lemma && verifyHebrewStrongsAgainstLemma(r.strongsId, t.lemma, r.origMorph);
    return lexOk && canonHebSurface(t.text || t.surface || '') === ns && (t.morph || '') === r.origMorph;
  }).length;
  if (tripleMatches !== 1) return { accepted: false, reason: `DEFERRED_NON_UNIQUE_TRIPLE(${tripleMatches})` };

  const before = {
    morph_pos: normNull(r.morphPos),
    morph_stem: normNull(r.morphStem),
    morph_tense: normNull(r.morphTense),
    morph_voice: normNull(r.morphVoice),
    morph_mood: normNull(r.morphMood),
    morph_person: normNull(r.morphPerson),
    morph_number: normNull(r.morphNumber),
    morph_gender: normNull(r.morphGender),
    morph_case: normNull(r.morphCase)
  };
  const after = {
    morph_pos: before.morph_pos || expPos,
    morph_stem: before.morph_stem,
    morph_tense: before.morph_tense,
    morph_voice: before.morph_voice,
    morph_mood: before.morph_mood,
    morph_person: before.morph_person,
    morph_number: expNumber,
    morph_gender: expGender,
    morph_case: expCase
  };

  const changedFields = Object.keys(after).filter(k => before[k] !== after[k]);
  if (changedFields.length === 0) return { accepted: false, reason: 'ALREADY_MATCHES_DERIVED' };

  return { accepted: true, changedFields, before, after, witnessCount: g.witnessCount };
}

/**
 * Pure, testable evaluator for Engine v1.26 Slice 3 (Locator Normalization & Primary WMS Sync):
 *   - Only accepts rows where orig_word_position ALREADY matches the exact source token
 *     (strongs_id + normalized surface + exact orig_morphology), zero position collision across
 *     ALL verse rows/components, zero clean-anchor crossing, single primary WMS, non-protected,
 *     non-syntactic, non-TR, non-compound, passing all v1.25.2 contextual guards + witness.
 */
function evaluateRowV126LocatorAndWmsSync({
  r, tokens, rows, book, ch, vs, bhsCh, bhsVs, lang, isProtected, witnessIdx, verseCleanAnchors, posClaimers
}) {
  if (isProtected) return { accepted: false, reason: 'DEFERRED_PROTECTED_VERSE' };
  if (!tokens || tokens.length === 0) return { accepted: false, reason: 'DEFERRED_NO_SOURCE_TOKENS' };
  const isSynt = r.morphPos === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'));
  if (isSynt) return { accepted: false, reason: 'DEFERRED_AR_SYNTACTIC' };

  const isGreek = lang === 'greek';
  const expectedMorphSource = isGreek ? 'morphgnt_sblgnt' : 'oshb_wlc';
  if ((r.locator && r.locator.startsWith('TR:')) || r.morphSource === 'morphgnt_tr' || r.verifiedSource === 'morphgnt_tr') {
    return { accepted: false, reason: 'DEFERRED_TR_EDITION' };
  }
  if ((r.morphSource && r.morphSource !== expectedMorphSource) || (r.verifiedSource && r.verifiedSource !== expectedMorphSource)) {
    return { accepted: false, reason: `DEFERRED_WRONG_MORPH_SOURCE(${r.morphSource})` };
  }
  if (r.relType === 'compound_phrase') return { accepted: false, reason: 'DEFERRED_COMPOUND_PHRASE' };
  if (!r.origPos || r.origPos <= 0) return { accepted: false, reason: 'DEFERRED_MISSING_ORIG_POS' };

  const tok = tokens.byIndex ? tokens.byIndex.get(r.origPos) : tokens.find(t => t.index === r.origPos);
  if (!tok) return { accepted: false, reason: 'DEFERRED_ORIG_POS_OOB' };
  if (!isGreek && findOshbCompoundSpanAt(tokens, r.origPos)) return { accepted: false, reason: 'DEFERRED_OSHB_PLUS_COMPOUND' };

  // Strict single primary WMS requirement
  const wms = r.wms || [];
  if (wms.length !== 1 || wms[0].role !== 'primary' || wms[0].strongsId !== r.strongsId) {
    return { accepted: false, reason: 'DEFERRED_MULTI_OR_NONPRIMARY_WMS' };
  }
  const w0 = wms[0];
  if (!w0.order || isNaN(w0.order) || w0.morphSource !== expectedMorphSource) {
    return { accepted: false, reason: 'DEFERRED_WMS_INVALID_META' };
  }

  // Zero collision check at r.origPos across ALL rows and WMS in verse
  const claimers = posClaimers.get(r.origPos);
  if (claimers && [...claimers].some(id => id !== r.id)) {
    return { accepted: false, reason: 'DEFERRED_DUPLICATE_POSITION_COLLISION' };
  }

  // Verify exact source match at r.origPos (lexical + surface + morph)
  const normSurf = (s) => isGreek ? normGreekWord(s || '') : canonHebSurface(s || '');
  const lexOk = isGreek
    ? (tok.lemma && greekStrongsMatchesLemma(r.strongsId, tok.lemma))
    : (tok.lemma && verifyHebrewStrongsAgainstLemma(r.strongsId, tok.lemma, r.origMorph || tok.morph));
  if (!lexOk) return { accepted: false, reason: 'DEFERRED_LEXICAL_MISMATCH' };
  const tSurf = isGreek
    ? normSurf(tok.surfaceClean || tok.surfaceNorm || tok.surfacePunct || tok.surface || '')
    : normSurf(tok.text || tok.surface || '');
  const rawParts = isGreek ? [tSurf] : (tok.rawParts || [tok.text]).map(canonHebSurface);
  const dbS = normSurf(r.origSurface);
  if (!r.origSurface || (dbS !== tSurf && !rawParts.includes(dbS))) {
    return { accepted: false, reason: 'DEFERRED_SURFACE_MISMATCH' };
  }
  if (!r.origMorph || (tok.morph && r.origMorph !== tok.morph)) {
    return { accepted: false, reason: 'DEFERRED_MORPH_MISMATCH' };
  }

  // Strict old-locator identity lock (v1.26.1):
  // Allows ONLY documented BHS versification offset (ch, vs) -> (bhsCh, bhsVs) or already-canonical (bhsCh, bhsVs)
  // when WMS pos needs sync. Strictly rejects missing/malformed locator, wrong edition (e.g. SBLGNT on Hebrew),
  // wrong book (e.g. B99), wrong word position (wN != origPos), or unrelated (C, V) (e.g. C99.V99)!
  if (!r.locator || typeof r.locator !== 'string') {
    return { accepted: false, reason: 'DEFERRED_OLD_LOCATOR_MISSING' };
  }
  const oldLocMatch = r.locator.match(/^(OSHB|SBLGNT):B(\d+)\.C(\d+)\.V(\d+)\.w(\d+)$/);
  if (!oldLocMatch) {
    return { accepted: false, reason: `DEFERRED_OLD_LOCATOR_MALFORMED(${r.locator})` };
  }
  const expectedEdition = isGreek ? 'SBLGNT' : 'OSHB';
  const oldEd = oldLocMatch[1];
  const oldBook = parseInt(oldLocMatch[2], 10);
  const oldCh = parseInt(oldLocMatch[3], 10);
  const oldVs = parseInt(oldLocMatch[4], 10);
  const oldW = parseInt(oldLocMatch[5], 10);
  if (oldEd !== expectedEdition) {
    return { accepted: false, reason: `DEFERRED_OLD_LOCATOR_EDITION_MISMATCH(${oldEd}!=${expectedEdition})` };
  }
  if (oldBook !== book) {
    return { accepted: false, reason: `DEFERRED_OLD_LOCATOR_BOOK_MISMATCH(B${oldBook}!=B${book})` };
  }
  if (oldW !== r.origPos) {
    return { accepted: false, reason: `DEFERRED_OLD_LOCATOR_POS_MISMATCH(w${oldW}!=w${r.origPos})` };
  }
  const isDocBhsOffset = !isGreek && (oldCh === ch && oldVs === vs) && (ch !== bhsCh || vs !== bhsVs);
  const isCanonicalCv = (oldCh === bhsCh && oldVs === bhsVs);
  if (!isDocBhsOffset && !isCanonicalCv) {
    return { accepted: false, reason: `DEFERRED_OLD_LOCATOR_CV_MISMATCH(C${oldCh}.V${oldVs})` };
  }

  // Canonical locator check
  const canonicalLoc = isGreek
    ? `SBLGNT:B${book}.C${ch}.V${vs}.w${r.origPos}`
    : `OSHB:B${book}.C${bhsCh}.V${bhsVs}.w${r.origPos}`;
  const locNeedsFix = r.locator !== canonicalLoc;
  const wmsPosNeedsFix = w0.origPos !== r.origPos;
  if (!locNeedsFix && !wmsPosNeedsFix) {
    return { accepted: false, reason: 'ALREADY_CANONICAL' };
  }

  // Zero clean-anchor crossing
  for (const a of (verseCleanAnchors || [])) {
    if (a.id === r.id) continue;
    const aMin = a.minPos || a.origPos;
    const aMax = a.maxPos || a.origPos;
    if ((a.arPos < r.arPos && aMax >= r.origPos) || (a.arPos > r.arPos && aMin <= r.origPos)) {
      return { accepted: false, reason: 'DEFERRED_CROSSES_CLEAN_ANCHOR' };
    }
  }

  // Contextual guards + outside-verse clean witness
  const vk = `${book}:${ch}:${vs}`;
  const g = checkV120ContextualGuards(r, tok, lang, vk, witnessIdx);
  if (!g.ok) return { accepted: false, reason: g.reason };

  const fixType = (locNeedsFix && wmsPosNeedsFix)
    ? 'BOTH_LOC_AND_WMS_POS'
    : (locNeedsFix ? (r.locator ? 'LOCATOR_NORMALIZE' : 'LOCATOR_FILL_NULL') : 'WMS_PRIMARY_POS_SYNC');

  return {
    accepted: true,
    fixType,
    witnessCount: g.witnessCount,
    wmsPrimaryRowid: w0.id,
    locks: {
      strongs_id: r.strongsId,
      orig_word_position: r.origPos,
      orig_surface: r.origSurface,
      orig_morphology: r.origMorph
    },
    before: {
      verified_locator: r.locator || null,
      wms_orig_word_position: w0.origPos
    },
    after: {
      verified_locator: canonicalLoc,
      wms_orig_word_position: r.origPos
    }
  };
}

/**
 * Dedicated atomic applier for Slice 3 (Locator Normalization & Primary WMS Sync):
 * Executes word_mappings.verified_locator update AND (when needed) word_mapping_strongs.orig_word_position
 * sync inside ONE `BEGIN IMMEDIATE ... COMMIT` transaction per row, with `.bail on` + `CHECK(ok = 1)`
 * pre-COMMIT rollback and exact pre-value locks on strongs_id, orig_word_position, orig_surface, orig_morphology.
 */
function applyLocatorAndWmsSyncAtomically(dbPath, records, sqlitePath) {
  if (!records || records.length === 0) return { rowsApplied: 0, sqlChanges: 0 };

  for (const rec of records) {
    if (!rec.id || !rec.locks || !rec.before || !rec.after) {
      throw new Error(`INVALID_LOCATOR_SYNC_RECORD(${rec && rec.id})`);
    }
    if (!rec.locks.strongs_id || !rec.locks.orig_word_position || !rec.locks.orig_surface || !rec.locks.orig_morphology) {
      throw new Error(`MISSING_LOCKS(${rec.id})`);
    }
    const locChanges = rec.before.verified_locator !== rec.after.verified_locator;
    const wmsChanges = rec.before.wms_orig_word_position !== rec.after.wms_orig_word_position;
    if (!locChanges && !wmsChanges) {
      throw new Error(`NO_OP_LOCATOR_SYNC_RECORD(${rec.id})`);
    }
    if (!rec.wmsPrimaryRowid) {
      throw new Error(`MISSING_WMS_ROWID(${rec.id})`);
    }
  }

  const stmts = [
    '.bail on',
    'CREATE TEMP TABLE IF NOT EXISTS _v126_loc_guard (ok INTEGER CHECK (ok = 1));'
  ];

  let expectedChanges = 0;
  for (const rec of records) {
    const locChanges = rec.before.verified_locator !== rec.after.verified_locator;
    const wmsChanges = rec.before.wms_orig_word_position !== rec.after.wms_orig_word_position;
    const oldLocCond = rec.before.verified_locator === null
      ? '(verified_locator IS NULL OR verified_locator = \'\')'
      : `verified_locator = ${sqlVal(rec.before.verified_locator)}`;
    const oldWmsCond = rec.before.wms_orig_word_position === null
      ? 'orig_word_position IS NULL'
      : `orig_word_position = ${rec.before.wms_orig_word_position}`;

    stmts.push('BEGIN IMMEDIATE;');
    // v1.26.1: ALWAYS verify BOTH word_mappings (all frozen locks + pre-locator) AND word_mapping_strongs
    // inside the transaction BEFORE COMMIT, even when only one of the two tables is being updated!
    if (locChanges) {
      stmts.push(
        `UPDATE word_mappings SET verified_locator = ${sqlVal(rec.after.verified_locator)} ` +
        `WHERE id = ${sqlVal(rec.id)} ` +
        `AND strongs_id = ${sqlVal(rec.locks.strongs_id)} ` +
        `AND orig_word_position = ${rec.locks.orig_word_position} ` +
        `AND orig_surface = ${sqlVal(rec.locks.orig_surface)} ` +
        `AND orig_morphology = ${sqlVal(rec.locks.orig_morphology)} ` +
        `AND ${oldLocCond};`
      );
      stmts.push(`INSERT INTO _v126_loc_guard(ok) SELECT CASE WHEN changes() = 1 THEN 1 ELSE 0 END;`);
      expectedChanges++;
    } else {
      stmts.push(
        `INSERT INTO _v126_loc_guard(ok) SELECT CASE WHEN EXISTS (` +
        `SELECT 1 FROM word_mappings WHERE id = ${sqlVal(rec.id)} ` +
        `AND strongs_id = ${sqlVal(rec.locks.strongs_id)} ` +
        `AND orig_word_position = ${rec.locks.orig_word_position} ` +
        `AND orig_surface = ${sqlVal(rec.locks.orig_surface)} ` +
        `AND orig_morphology = ${sqlVal(rec.locks.orig_morphology)} ` +
        `AND ${oldLocCond}) THEN 1 ELSE 0 END;`
      );
    }
    if (wmsChanges) {
      stmts.push(
        `UPDATE word_mapping_strongs SET orig_word_position = ${rec.after.wms_orig_word_position} ` +
        `WHERE rowid = ${rec.wmsPrimaryRowid} ` +
        `AND mapping_id = ${sqlVal(rec.id)} ` +
        `AND strongs_id = ${sqlVal(rec.locks.strongs_id)} ` +
        `AND link_role = 'primary' ` +
        `AND ${oldWmsCond};`
      );
      stmts.push(`INSERT INTO _v126_loc_guard(ok) SELECT CASE WHEN changes() = 1 THEN 1 ELSE 0 END;`);
      expectedChanges++;
    } else {
      stmts.push(
        `INSERT INTO _v126_loc_guard(ok) SELECT CASE WHEN EXISTS (` +
        `SELECT 1 FROM word_mapping_strongs WHERE rowid = ${rec.wmsPrimaryRowid} ` +
        `AND mapping_id = ${sqlVal(rec.id)} ` +
        `AND strongs_id = ${sqlVal(rec.locks.strongs_id)} ` +
        `AND link_role = 'primary' ` +
        `AND ${oldWmsCond}) THEN 1 ELSE 0 END;`
      );
    }
    stmts.push('COMMIT;');
  }

  execFileSync(sqlitePath, [dbPath], {
    input: stmts.join('\n') + '\n',
    encoding: 'utf8',
    maxBuffer: 100 * 1024 * 1024
  });

  return { rowsApplied: records.length, sqlChanges: expectedChanges };
}

function runIsolatedV126() {
  const t0 = Date.now();
  const sqlitePath = getSqlitePath(ROOT);
  const srcDb = path.join(ROOT, 'scratch/v405_approved_backup.db');
  const statusTsv = path.join(ROOT, 'scratch/v1_25_union_status.tsv');

  const srcSha = sha256File(srcDb);
  if (srcSha !== EXPECTED_V405_SHA) {
    throw new Error(`APPROVED_V405_SHA_MISMATCH: got ${srcSha}, expected ${EXPECTED_V405_SHA}`);
  }
  console.log(`Verified untouched v405 backup DB SHA-256: ${srcSha}`);

  const { oshbByBook, sblByBook } = loadAllSources();
  const protectedSet = loadProtectedAdjudicatedVerses();
  const baselineProtFp = computeProtectedRegistryFingerprint(srcDb, protectedSet);

  // Load v405 status map
  const statusMap = new Map();
  for (const line of fs.readFileSync(statusTsv, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    const [id, , , overall, lex, surf, morph, loc] = line.split('\t');
    statusMap.set(id, {
      overall: overall === '1',
      lexical: lex === '1',
      lemmaSurface: surf === '1',
      morphology: morph === '1',
      sourceLocator: loc === '1',
      lex: lex === '1',
      surf: surf === '1',
      morph: morph === '1',
      loc: loc === '1'
    });
  }

  // Build frozen v405 outside-verse clean witness index
  const witnessIdx = buildOutsideVerseCleanWitnessIndex(srcDb, statusMap, sqlitePath, ROOT);

  // Load WMS and WM from v405
  const tmpWms = path.join(ROOT, 'scratch/tmp_v126_wms.txt');
  execFileSync(sqlitePath, [srcDb], {
    input: `.output ${tmpWms.replace(/\\/g, '/')}\nSELECT rowid, mapping_id, strongs_id, COALESCE(link_role,''), COALESCE(link_order,''), COALESCE(orig_word_position,''), COALESCE(orig_component,''), COALESCE(orig_morphology,''), COALESCE(morph_source,'') FROM word_mapping_strongs ORDER BY mapping_id, link_order ASC;\n.quit\n`,
    encoding: 'utf8'
  });
  const wmsByMapping = new Map();
  for (const line of fs.readFileSync(tmpWms, 'utf8').replace(/\r/g, '').split('\n')) {
    if (!line) continue;
    const [id, mId, strongsId, role, orderStr, posStr, origComp, origMorph, morphSrc] = line.split('|');
    if (!wmsByMapping.has(mId)) wmsByMapping.set(mId, []);
    wmsByMapping.get(mId).push({
      id: parseInt(id, 10),
      strongsId,
      role,
      order: orderStr ? parseInt(orderStr, 10) : null,
      origPos: posStr ? parseInt(posStr, 10) : null,
      origComponent: origComp || '',
      origMorph: origMorph || '',
      morphSource: morphSrc || ''
    });
  }
  try { fs.unlinkSync(tmpWms); } catch (_) {}

  const tmpWm = path.join(ROOT, 'scratch/tmp_v126_wm.txt');
  execFileSync(sqlitePath, [srcDb], {
    input: `.output ${tmpWm.replace(/\\/g, '/')}\nSELECT vr.book_id, vr.chapter_num, vr.verse_num, wm.id, wm.ar_word_position, wm.ar_word, COALESCE(wm.strongs_id,''), COALESCE(wm.orig_word,''), COALESCE(wm.orig_surface,''), COALESCE(wm.orig_word_lang,''), COALESCE(wm.morph_pos,''), COALESCE(wm.orig_morphology,''), COALESCE(wm.morph_gender,''), COALESCE(wm.morph_number,''), COALESCE(wm.morph_person,''), COALESCE(wm.morph_stem,''), COALESCE(wm.morph_mood,''), COALESCE(wm.orig_word_position,''), COALESCE(wm.verified_locator,''), COALESCE(wm.morph_tense,''), COALESCE(wm.morph_voice,''), COALESCE(wm.morph_case,''), COALESCE(wm.morph_source,''), COALESCE(wm.relation_type,''), COALESCE(wm.verified_source,'') FROM verses vr JOIN word_mappings wm ON wm.verse_id = vr.id ORDER BY vr.book_id, vr.chapter_num, vr.verse_num, wm.ar_word_position;\n.quit\n`,
    encoding: 'utf8'
  });
  const rowsByVerse = new Map();
  for (const line of fs.readFileSync(tmpWm, 'utf8').replace(/\r/g, '').split('\n')) {
    if (!line) continue;
    const p = line.split('|');
    const book = parseInt(p[0], 10), ch = parseInt(p[1], 10), vs = parseInt(p[2], 10);
    const vk = `${book}:${ch}:${vs}`;
    if (!rowsByVerse.has(vk)) rowsByVerse.set(vk, { book, ch, vs, rows: [] });
    rowsByVerse.get(vk).rows.push({
      id: p[3], book, ch, vs, arPos: parseInt(p[4], 10), arWord: p[5], strongsId: p[6],
      origWord: p[7], origSurface: p[8], origWordLang: p[9], morphPos: p[10], origMorph: p[11],
      morphGender: p[12], morphNumber: p[13], morphPerson: p[14], morphStem: p[15], morphMood: p[16],
      origPos: p[17] ? parseInt(p[17], 10) : null, locator: p[18],
      morphTense: p[19], morphVoice: p[20], morphCase: p[21], morphSource: p[22],
      relType: p[23], verifiedSource: p[24],
      wms: wmsByMapping.get(p[3]) || [],
      st: statusMap.get(p[3])
    });
  }
  try { fs.unlinkSync(tmpWm); } catch (_) {}

  const slice1Recs = [];
  const slice2Recs = [];
  const slice3Recs = [];
  const subSliceCounts = {};

  for (const [vk, vObj] of rowsByVerse.entries()) {
    const { book, ch, vs, rows } = vObj;
    const lang = book >= 40 ? 'greek' : (isBiblicalAramaicVerse(book, ch, vs) ? 'aramaic' : 'hebrew');
    const isGreek = lang === 'greek';
    const [bhsCh, bhsVs] = isGreek ? [ch, vs] : getBhsChapterVerse(book, ch, vs);
    const oshbOsis = isGreek ? null : `${OT_BOOK_MAP[book]}.${bhsCh}.${bhsVs}`;
    const tokens = isGreek
      ? (sblByBook[book].get(`${ch}:${vs}`) || [])
      : (oshbByBook[book].get(oshbOsis) || []);
    const isProtected = protectedSet.has(vk);
    if (isProtected || !tokens.length) continue;

    // -------------------------------------------------------------------------
    // SLICE 1: Position Correction (1D coupled components FIRST, then 1A+1B+1C
    //          strictly disjoint so 1A singletons do not greedily block chains!)
    // -------------------------------------------------------------------------
    const s1RowIdsInVerse = new Set();
    const s1TargetsInVerse = new Set();
    const s1DMovesInVerse = [];

    // 1D: Coupled multi-row atomic components (v1.22), with pre-guard competing-claims check
    const cg = evaluateVerseCoupledAtomicComponents({ book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx });
    if (cg.moves && cg.moves.length > 0) {
      const normSurf = (s) => isGreek ? normGreekWord(s || '') : canonHebSurface(s || '');
      const claimCountByTarget = new Map();
      for (const r of rows) {
        if (!r.st || r.st.overall) continue;
        if (r.morphPos === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'))) continue;
        if (!r.strongsId || !r.origSurface || !r.origMorph) continue;
        const ns = normSurf(r.origSurface);
        const matches = tokens.filter(t => {
          if (!isGreek && findOshbCompoundSpanAt(tokens, t.index)) return false;
          const lexOk = isGreek ? (t.lemma && greekStrongsMatchesLemma(r.strongsId, t.lemma)) : (t.lemma && verifyHebrewStrongsAgainstLemma(r.strongsId, t.lemma, r.origMorph));
          const tS = isGreek ? normSurf(t.surfaceClean || t.surfaceNorm || t.surfacePunct || t.surface || '') : normSurf(t.text || t.surface || '');
          return lexOk && tS === ns && (t.morph || '') === r.origMorph;
        });
        if (matches.length === 1) {
          claimCountByTarget.set(matches[0].index, (claimCountByTarget.get(matches[0].index) || 0) + 1);
        }
      }

      const byCompIdx = new Map();
      for (const m of cg.moves) {
        if (!byCompIdx.has(m.componentIndex)) byCompIdx.set(m.componentIndex, []);
        byCompIdx.get(m.componentIndex).push(m);
      }

      for (const [compIdx, members] of byCompIdx.entries()) {
        if (members.length < 2) continue;
        let conflict = false;
        for (const m of members) {
          if ((claimCountByTarget.get(m.toPos) || 0) > 1) { conflict = true; break; }
        }
        if (conflict) continue;

        const componentId = `${vk}#C${compIdx}`;
        for (const m of members) {
          s1RowIdsInVerse.add(m.id);
          s1TargetsInVerse.add(m.toPos);
          s1DMovesInVerse.push({ arPos: m.arPos, toPos: m.toPos });
          subSliceCounts['1D_v122_coupled_component'] = (subSliceCounts['1D_v122_coupled_component'] || 0) + 1;
          slice1Recs.push({
            slice: 'slice1_positions',
            subSlice: '1D_v122_coupled_component',
            pairId: null,
            componentId,
            componentIndex: compIdx,
            componentSize: members.length,
            vk, lang, id: m.id, arPos: m.arPos, arWord: m.arWord,
            strongsId: m.strongsId, origSurface: m.origSurface, origMorph: m.origMorph,
            wmsPrimaryId: m.wmsPrimaryId,
            delta: m.delta,
            witnessCount: m.outsideVerseCleanWitnessCount,
            before: { orig_word_position: m.fromPos, verified_locator: m.fromLocator },
            after: { orig_word_position: m.toPos, verified_locator: m.toLocator }
          });
        }
      }
    }

    // 1A + 1B + 1C (strictly disjoint from any accepted 1D coupled component in this verse)
    const r125 = evaluateVerseV125Positions({ book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx });
    // Filter 1B pairs atomically (if either member conflicts with 1D, skip BOTH members of the pair!)
    const skipPairIds = new Set();
    for (const m of r125.moves) {
      if (!m.pairId) continue;
      let bad = s1RowIdsInVerse.has(m.id) || s1TargetsInVerse.has(m.toPos);
      if (!bad) {
        for (const prevM of s1DMovesInVerse) {
          if ((prevM.arPos < m.arPos && prevM.toPos >= m.toPos) || (prevM.arPos > m.arPos && prevM.toPos <= m.toPos)) {
            bad = true; break;
          }
        }
      }
      if (bad) skipPairIds.add(m.pairId);
    }
    for (const m of r125.moves) {
      if (m.pairId && skipPairIds.has(m.pairId)) continue;
      if (s1RowIdsInVerse.has(m.id) || s1TargetsInVerse.has(m.toPos)) continue;
      let crosses1D = false;
      for (const prevM of s1DMovesInVerse) {
        if ((prevM.arPos < m.arPos && prevM.toPos >= m.toPos) || (prevM.arPos > m.arPos && prevM.toPos <= m.toPos)) {
          crosses1D = true; break;
        }
      }
      if (crosses1D) continue;
      s1RowIdsInVerse.add(m.id);
      s1TargetsInVerse.add(m.toPos);
      subSliceCounts[m.subSlice] = (subSliceCounts[m.subSlice] || 0) + 1;
      slice1Recs.push({
        slice: 'slice1_positions',
        subSlice: m.subSlice,
        pairId: m.pairId || null,
        componentId: null,
        vk, lang, id: m.id, arPos: m.arPos, arWord: m.arWord,
        strongsId: m.strongsId, origSurface: m.origSurface, origMorph: m.origMorph,
        wmsPrimaryId: m.wmsPrimaryId,
        delta: m.delta,
        witnessCount: m.witnessCount,
        before: { orig_word_position: m.fromPos, verified_locator: m.fromLocator },
        after: { orig_word_position: m.toPos, verified_locator: m.toLocator }
      });
    }

    // Build verse clean anchors & posClaimers for Slice 2 and Slice 3
    const verseCleanAnchors = rows
      .filter(r => r.st && r.st.overall && !(r.morphPos === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'))) && r.origPos && r.origPos > 0)
      .map(r => {
        const ps = parseLocatorPositions(r.locator, r.origPos, r.wms);
        return { id: r.id, arPos: r.arPos, origPos: r.origPos, minPos: ps[0] || r.origPos, maxPos: ps[ps.length - 1] || r.origPos };
      });

    const posClaimers = new Map();
    for (const r of rows) {
      const isSynt = r.morphPos === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'));
      if (isSynt) {
        for (const c of r.wms) {
          if (c.origPos && c.origPos > 0 && c.strongsId && /^[HG]\d+/.test(c.strongsId)) {
            if (!posClaimers.has(c.origPos)) posClaimers.set(c.origPos, new Set());
            posClaimers.get(c.origPos).add(r.id);
          }
        }
      } else {
        for (const p of parseLocatorPositions(r.locator, r.origPos, r.wms)) {
          if (!posClaimers.has(p)) posClaimers.set(p, new Set());
          posClaimers.get(p).add(r.id);
        }
      }
    }

    const normSurf = (s) => isGreek ? normGreekWord(s || '') : canonHebSurface(s || '');

    for (const r of rows) {
      if (!r.st || r.st.overall) continue;
      if (s1RowIdsInVerse.has(r.id)) continue; // strict disjointness from Slice 1

      const tok = (r.origPos && tokens.byIndex) ? tokens.byIndex.get(r.origPos) : null;

      // -----------------------------------------------------------------------
      // SLICE 2: Derived Morphology (v1.25.2 unique-triple + Aramaic /Td state)
      // -----------------------------------------------------------------------
      if (r.st.lex && r.st.surf && r.st.loc && !r.st.morph && tok && r.strongsId && r.origSurface && r.origMorph) {
        if (!(isGreek && r.morphPos === 'proper_noun' && r.origMorph.startsWith('N-'))) {
          const isCompound = !isGreek && !!findOshbCompoundSpanAt(tokens, tok.index);
          const ns = normSurf(r.origSurface);
          const tripleMatches = tokens.filter(t => {
            if (!isGreek && findOshbCompoundSpanAt(tokens, t.index)) return false;
            const lexOk = isGreek ? (t.lemma && greekStrongsMatchesLemma(r.strongsId, t.lemma)) : (t.lemma && verifyHebrewStrongsAgainstLemma(r.strongsId, t.lemma, r.origMorph));
            const tS = isGreek ? normSurf(t.surfaceClean || t.surfaceNorm || t.surfacePunct || t.surface || '') : normSurf(t.text || t.surface || '');
            return lexOk && tS === ns && (t.morph || '') === r.origMorph;
          }).length;
          if (tripleMatches === 1) {
            const locks = {
              strongs_id: r.strongsId,
              orig_word_position: r.origPos,
              verified_locator: r.locator,
              orig_surface: r.origSurface,
              orig_morphology: r.origMorph
            };
            const resA = evaluateRowSliceAMorph({ r, tok, tokens: [tok], lang, book, ch, vs, bhsCh, bhsVs, isProtected, isCompound, witnessIdx, verseCleanAnchors });
            if (resA.accepted) {
              slice2Recs.push({
                slice: 'slice2_derived_morph',
                subSlice: '2A_unique_triple_derived_morph',
                vk, lang, id: r.id, arPos: r.arPos, arWord: r.arWord,
                strongsId: r.strongsId, origPos: r.origPos, origSurface: r.origSurface, origMorph: r.origMorph,
                changedFields: resA.changedFields,
                reason: `UNIQUE_TRIPLE_DERIVED_MORPH(${resA.changedFields.join(',')})`,
                locks, before: resA.before, after: resA.after
              });
              continue;
            }
            const resTd = evaluateRowAramaicTdDerivedMorph({ r, tok, tokens, lang, book, ch, vs, bhsCh, bhsVs, isProtected, isCompound, witnessIdx, verseCleanAnchors });
            if (resTd.accepted) {
              slice2Recs.push({
                slice: 'slice2_derived_morph',
                subSlice: '2B_aramaic_td_determined_morph',
                vk, lang, id: r.id, arPos: r.arPos, arWord: r.arWord,
                strongsId: r.strongsId, origPos: r.origPos, origSurface: r.origSurface, origMorph: r.origMorph,
                changedFields: resTd.changedFields,
                witnessCount: resTd.witnessCount,
                reason: `ARAMAIC_TD_DETERMINED_MORPH(${resTd.changedFields.join(',')})`,
                locks, before: resTd.before, after: resTd.after
              });
              continue;
            }
          }
        }
      }

      // -----------------------------------------------------------------------
      // SLICE 3: Locator Normalization & Primary WMS Sync
      // -----------------------------------------------------------------------
      if (r.st.lex && r.st.surf && r.st.morph && !r.st.loc) {
        const res3 = evaluateRowV126LocatorAndWmsSync({
          r, tokens, rows, book, ch, vs, bhsCh, bhsVs, lang, isProtected, witnessIdx, verseCleanAnchors, posClaimers
        });
        if (res3.accepted) {
          slice3Recs.push({
            slice: 'slice3_locator_sync',
            subSlice: res3.fixType,
            vk, lang, id: r.id, arPos: r.arPos, arWord: r.arWord,
            strongsId: r.strongsId, origPos: r.origPos, origSurface: r.origSurface, origMorph: r.origMorph,
            wmsPrimaryRowid: res3.wmsPrimaryRowid,
            witnessCount: res3.witnessCount,
            reason: res3.fixType,
            locks: res3.locks,
            before: res3.before,
            after: res3.after
          });
        }
      }
    }
  }

  // Assert strict 0 overlap across all 3 slices
  const s1Ids = new Set(slice1Recs.map(x => x.id));
  const s2Ids = new Set(slice2Recs.map(x => x.id));
  const s3Ids = new Set(slice3Recs.map(x => x.id));
  const ov12 = slice2Recs.filter(x => s1Ids.has(x.id)).length;
  const ov13 = slice3Recs.filter(x => s1Ids.has(x.id)).length;
  const ov23 = slice3Recs.filter(x => s2Ids.has(x.id)).length;
  if (ov12 || ov13 || ov23) throw new Error(`SLICE_ID_OVERLAP: ${ov12},${ov13},${ov23}`);

  const unionRecs = [...slice1Recs, ...slice2Recs, ...slice3Recs];

  const pS1 = path.join(ROOT, 'scripts/engine_v1_26_slice1_positions_diff.jsonl');
  const pS2 = path.join(ROOT, 'scripts/engine_v1_26_slice2_morph_diff.jsonl');
  const pS3 = path.join(ROOT, 'scripts/engine_v1_26_slice3_locator_sync_diff.jsonl');
  const pUn = path.join(ROOT, 'scripts/engine_v1_26_union_frozen_diff.jsonl');
  const writeJsonl = (p, arr) => fs.writeFileSync(p, arr.length ? arr.map(x => JSON.stringify(x)).join('\n') + '\n' : '', 'utf8');
  writeJsonl(pS1, slice1Recs);
  writeJsonl(pS2, slice2Recs);
  writeJsonl(pS3, slice3Recs);
  writeJsonl(pUn, unionRecs);

  // Split Slice 1 into singletons (1A+1C), swap pairs (1B), and coupled components (1D)
  const s1Singletons = slice1Recs.filter(x => !x.pairId && !x.componentId);
  const s1PairsById = new Map();
  for (const x of slice1Recs.filter(x => x.pairId)) {
    if (!s1PairsById.has(x.pairId)) s1PairsById.set(x.pairId, []);
    s1PairsById.get(x.pairId).push(x);
  }
  const s1CompsById = new Map();
  for (const x of slice1Recs.filter(x => x.componentId)) {
    if (!s1CompsById.has(x.componentId)) s1CompsById.set(x.componentId, []);
    s1CompsById.get(x.componentId).push(x);
  }

  const applySlice1To = (targetDb) => {
    if (s1Singletons.length) applySingletonMovesAtomically(targetDb, s1Singletons, sqlitePath);
    if (s1PairsById.size) applyAdjacentSwapPairsAtomically(targetDb, s1PairsById, sqlitePath);
    if (s1CompsById.size) {
      const compDiffs = [];
      for (const [, members] of s1CompsById.entries()) {
        for (const m of members) {
          compDiffs.push({
            vk: m.vk,
            componentIndex: m.componentIndex,
            componentSize: members.length,
            id: m.id,
            wmsPrimaryId: m.wmsPrimaryId,
            before: m.before,
            after: m.after
          });
        }
      }
      applyCoupledMovesAtomically(targetDb, compDiffs, sqlitePath);
    }
  };

  // Apply to 4 isolated DBs (leaving v405 backup 100% untouched!)
  const dbS1 = path.join(ROOT, 'scratch/isolated_v1_26_slice1.db');
  const dbS2 = path.join(ROOT, 'scratch/isolated_v1_26_slice2.db');
  const dbS3 = path.join(ROOT, 'scratch/isolated_v1_26_slice3.db');
  const dbUn = path.join(ROOT, 'scratch/isolated_v1_26_union.db');
  for (const d of [dbS1, dbS2, dbS3, dbUn]) fs.copyFileSync(srcDb, d);

  applySlice1To(dbS1);
  applyMorphAndLemmaUpdatesAtomically(dbS2, slice2Recs, sqlitePath);
  applyLocatorAndWmsSyncAtomically(dbS3, slice3Recs, sqlitePath);

  applySlice1To(dbUn);
  applyMorphAndLemmaUpdatesAtomically(dbUn, slice2Recs, sqlitePath);
  applyLocatorAndWmsSyncAtomically(dbUn, slice3Recs, sqlitePath);

  // Verify protected fingerprints on all 4 isolated DBs + untouched v405 backup
  const fpS1 = verifyProtectedFingerprintsEqual(baselineProtFp, computeProtectedRegistryFingerprint(dbS1, protectedSet), 'v1.26_slice1');
  const fpS2 = verifyProtectedFingerprintsEqual(baselineProtFp, computeProtectedRegistryFingerprint(dbS2, protectedSet), 'v1.26_slice2');
  const fpS3 = verifyProtectedFingerprintsEqual(baselineProtFp, computeProtectedRegistryFingerprint(dbS3, protectedSet), 'v1.26_slice3');
  const fpUn = verifyProtectedFingerprintsEqual(baselineProtFp, computeProtectedRegistryFingerprint(dbUn, protectedSet), 'v1.26_union');
  if (sha256File(srcDb) !== EXPECTED_V405_SHA) throw new Error('v405 backup mutated!');

  const countByLang = (arr) => {
    const out = { hebrew: 0, aramaic: 0, greek: 0 };
    for (const x of arr) out[x.lang] = (out[x.lang] || 0) + 1;
    return out;
  };
  const countBySub = (arr) => {
    const out = {};
    for (const x of arr) out[x.subSlice] = (out[x.subSlice] || 0) + 1;
    return out;
  };

  const summary = {
    engine: 'Engine v1.26.1',
    baselineDbSha256: srcSha,
    elapsedMs: Date.now() - t0,
    slices: {
      slice1_positions: {
        rows: slice1Recs.length,
        verses: new Set(slice1Recs.map(x => x.vk)).size,
        subSlices: subSliceCounts,
        swapPairs: s1PairsById.size,
        coupledComponents: s1CompsById.size,
        byLang: countByLang(slice1Recs),
        diffPath: 'scripts/engine_v1_26_slice1_positions_diff.jsonl',
        diffSha256: sha256File(pS1),
        isolatedDbSha256: sha256File(dbS1),
        protectedIdentical: fpS1.identical
      },
      slice2_derived_morph: {
        rows: slice2Recs.length,
        verses: new Set(slice2Recs.map(x => x.vk)).size,
        subSlices: countBySub(slice2Recs),
        byLang: countByLang(slice2Recs),
        diffPath: 'scripts/engine_v1_26_slice2_morph_diff.jsonl',
        diffSha256: sha256File(pS2),
        isolatedDbSha256: sha256File(dbS2),
        protectedIdentical: fpS2.identical
      },
      slice3_locator_sync: {
        rows: slice3Recs.length,
        verses: new Set(slice3Recs.map(x => x.vk)).size,
        subSlices: countBySub(slice3Recs),
        byLang: countByLang(slice3Recs),
        diffPath: 'scripts/engine_v1_26_slice3_locator_sync_diff.jsonl',
        diffSha256: sha256File(pS3),
        isolatedDbSha256: sha256File(dbS3),
        protectedIdentical: fpS3.identical
      },
      union_all_three: {
        rows: unionRecs.length,
        verses: new Set(unionRecs.map(x => x.vk)).size,
        byLang: countByLang(unionRecs),
        overlapBetweenSlices: { s1_s2: ov12, s1_s3: ov13, s2_s3: ov23 },
        diffPath: 'scripts/engine_v1_26_union_frozen_diff.jsonl',
        diffSha256: sha256File(pUn),
        isolatedDbSha256: sha256File(dbUn),
        protectedIdentical: fpUn.identical,
        protectedWordMappingsSha256: fpUn.wordMappingsSha256,
        protectedWordMappingStrongsSha256: fpUn.wordMappingStrongsSha256
      }
    }
  };

  fs.writeFileSync(path.join(ROOT, 'scripts/engine_v1_26_summary.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8');

  console.log('\n=== ENGINE v1.26 FROZEN DIFFS & ISOLATED DBs ===');
  console.log(`Slice 1 (Pos)   : ${slice1Recs.length} rows / ${summary.slices.slice1_positions.verses} verses | sub=${JSON.stringify(subSliceCounts)} | lang=${JSON.stringify(summary.slices.slice1_positions.byLang)}`);
  console.log(`Slice 2 (Morph) : ${slice2Recs.length} rows / ${summary.slices.slice2_derived_morph.verses} verses | sub=${JSON.stringify(summary.slices.slice2_derived_morph.subSlices)} | lang=${JSON.stringify(summary.slices.slice2_derived_morph.byLang)}`);
  console.log(`Slice 3 (Loc)   : ${slice3Recs.length} rows / ${summary.slices.slice3_locator_sync.verses} verses | sub=${JSON.stringify(summary.slices.slice3_locator_sync.subSlices)} | lang=${JSON.stringify(summary.slices.slice3_locator_sync.byLang)}`);
  console.log(`Union (1+2+3)   : ${unionRecs.length} rows / ${summary.slices.union_all_three.verses} verses | SHA=${summary.slices.union_all_three.diffSha256.slice(0, 12)}...`);
  console.log(`Protected FPs   : identical=${fpUn.identical} (${fpUn.wordMappingsSha256.slice(0, 12)}... / ${fpUn.wordMappingStrongsSha256.slice(0, 12)}...)`);
  console.log(`Elapsed         : ${summary.elapsedMs}ms`);
}

module.exports = {
  evaluateRowAramaicTdDerivedMorph,
  evaluateRowV126LocatorAndWmsSync,
  applyLocatorAndWmsSyncAtomically
};

if (require.main === module) {
  runIsolatedV126();
}
