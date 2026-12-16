/**
 * scripts/engine_v1_24_combined_slices.cjs
 *
 * Engine v1.24 Comprehensive Isolated Trial on Approved v403 DB
 * (scratch/v403_approved_backup.db — NEVER mutated!):
 *
 *   Slice 1 (Positions): Re-evaluation of Engine v1.23 independent singletons onto newly freed
 *                        targets on v403, with witness index strictly frozen on v403.
 *   Slice 2 (Derived Morph): Deduplicated v1.19.2 Slice A derived-morph completion on v403
 *                        (covering prior 78 + eligible subset of 109 + newly unlocked v403 rows).
 *   Slice 3 (Canonical Lemma): Deduplicated v1.19.2 Slice B canonical orig_word completion on v403
 *                        (with strongs_id, position, locator, surface, morph, and edition locked).
 *   Union (1 + 2 + 3):   Deduplicated combined batch applied atomically on isolated_v1_24_union.db.
 *
 * Greek proper_noun vs N- validator issue remains strictly untouched and separate.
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
  findOshbCompoundSpanAt
} = require('./full_66_books_audit_helpers.cjs');
const { getSqlitePath } = require('./engine_v1_11_atomic_closed_pair_swap.cjs');
const {
  loadProtectedAdjudicatedVerses,
  computeProtectedRegistryFingerprint
} = require('./protected_adjudicated_registry.cjs');
const {
  verifyProtectedFingerprintsEqual,
  parseLocatorPositions
} = require('./engine_v1_18_strict_monotonic_exact_triple.cjs');
const {
  evaluateRowSliceAMorph,
  evaluateRowSliceBLemma
} = require('./engine_v1_19_verified_link_morph_and_lemma.cjs');
const { buildOutsideVerseCleanWitnessIndex } = require('./engine_v1_20_uniform_shift_blocks.cjs');
const {
  evaluateVerseIndependentSingletons,
  applySingletonMovesAtomically
} = require('./engine_v1_23_independent_singletons.cjs');

const ROOT = path.resolve(__dirname, '..');
const EXPECTED_V403_SHA = 'cbf435d4167cbfeed0342c4e96dc3aefa5e8363084e6b4b1cef42ed9e0ad13ee';

function sha256File(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

function sqlVal(v) {
  if (v === null || v === undefined) return 'NULL';
  return `'${String(v).replace(/'/g, "''")}'`;
}

function sqlEq(col, v) {
  if (v === null || v === undefined) return `${col} IS NULL`;
  return `${col}=${sqlVal(v)}`;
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
 * Dedicated atomic applier for Slice 2 (derived morph) & Slice 3 (canonical orig_word).
 * One transaction per row with pre-update exact-match WHERE clause (locking strongs_id,
 * orig_word_position, verified_locator, orig_surface, orig_morphology) + `.bail on` +
 * pre-COMMIT `CHECK(ok = 1)` guard so any mismatch rolls back 100% atomically!
 */
function applyMorphAndLemmaUpdatesAtomically(dbPath, records, sqlitePath) {
  if (!records || records.length === 0) return { rowsApplied: 0, sqlChanges: 0 };

  const MORPH_COLS = [
    'morph_pos', 'morph_stem', 'morph_tense', 'morph_voice', 'morph_mood',
    'morph_person', 'morph_number', 'morph_gender', 'morph_case'
  ];

  // Pre-flight structural validation
  for (const rec of records) {
    if (!rec.id || !rec.slice || !rec.before || !rec.after || !rec.locks) {
      throw new Error(`INVALID_UPDATE_RECORD: ${JSON.stringify(rec)}`);
    }
    if (rec.slice !== 'slice2_derived_morph' && rec.slice !== 'slice3_canonical_lemma') {
      throw new Error(`UNKNOWN_SLICE: ${rec.slice}`);
    }
  }

  const stmts = [
    '.bail on',
    'CREATE TEMP TABLE IF NOT EXISTS _v124_tx_guard (ok INTEGER CHECK (ok = 1));'
  ];

  for (const rec of records) {
    const lockWhere = [
      `id=${sqlVal(rec.id)}`,
      sqlEq('strongs_id', rec.locks.strongs_id),
      `orig_word_position=${rec.locks.orig_word_position}`,
      sqlEq('verified_locator', rec.locks.verified_locator),
      sqlEq('orig_surface', rec.locks.orig_surface),
      sqlEq('orig_morphology', rec.locks.orig_morphology)
    ];

    let setClauses = [];
    if (rec.slice === 'slice2_derived_morph') {
      for (const col of MORPH_COLS) {
        setClauses.push(`${col}=${sqlVal(rec.after[col])}`);
        lockWhere.push(sqlEq(col, rec.before[col]));
      }
    } else {
      setClauses.push(`orig_word=${sqlVal(rec.after.orig_word)}`);
      lockWhere.push(sqlEq('orig_word', rec.before.orig_word));
    }

    stmts.push('BEGIN IMMEDIATE;');
    stmts.push(`UPDATE word_mappings SET ${setClauses.join(', ')} WHERE ${lockWhere.join(' AND ')};`);
    stmts.push('INSERT INTO _v124_tx_guard VALUES (CASE WHEN changes() = 1 THEN 1 ELSE 0 END);');
    stmts.push('COMMIT;');
  }

  const tmpSql = path.join(path.dirname(dbPath), `_tmp_v124_apply_${process.pid}_${Date.now()}.sql`);
  fs.writeFileSync(tmpSql, stmts.join('\n') + '\n', 'utf8');
  try {
    execFileSync(sqlitePath, [dbPath], {
      input: `.read ${tmpSql.replace(/\\/g, '/')}\n`,
      maxBuffer: 64 * 1024 * 1024
    });
  } catch (err) {
    throw new Error(`ATOMIC_TRANSACTION_ROLLED_BACK: ${err.message}`);
  } finally {
    try { fs.unlinkSync(tmpSql); } catch (_) {}
  }
  return { rowsApplied: records.length, sqlChanges: records.length };
}

function runIsolatedV124() {
  const t0 = Date.now();
  const sqlitePath = getSqlitePath(ROOT);
  const BASE_DB = path.join(ROOT, 'scratch/v403_approved_backup.db');
  const V403_STATUS = path.join(ROOT, 'scratch/v1_23_singletons_status.tsv');

  if (!fs.existsSync(BASE_DB)) throw new Error(`Missing approved v403 DB: ${BASE_DB}`);
  const baseSha = sha256File(BASE_DB);
  if (baseSha !== EXPECTED_V403_SHA) throw new Error(`Base DB SHA mismatch: ${baseSha}`);
  const protectedSet = loadProtectedAdjudicatedVerses(ROOT);
  const baseProtectedFp = computeProtectedRegistryFingerprint(BASE_DB, protectedSet);

  // Load frozen v403 status
  const statusMap = new Map();
  let totalRows = 0, cleanRows = 0;
  for (const l of fs.readFileSync(V403_STATUS, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const [id, ref, arWord, overall, lex, surf, morph, loc] = l.split('\t');
    const st = { overall: overall === '1', lexical: lex === '1', lemmaSurface: surf === '1', morphology: morph === '1', sourceLocator: loc === '1' };
    statusMap.set(id, st);
    totalRows++;
    if (st.overall) cleanRows++;
  }
  if (totalRows !== 434351 || cleanRows !== 197086) {
    throw new Error(`v403 status mismatch: total=${totalRows}, clean=${cleanRows}`);
  }

  // Strictly freeze witness index on v403
  const witnessIdx = buildOutsideVerseCleanWitnessIndex(BASE_DB, statusMap, sqlitePath, ROOT);
  const sources = loadAllSources();

  // Dump word_mappings, word_mapping_strongs, and strongs_entries (READ-ONLY)
  const tmpSql = path.join(ROOT, 'scratch/_tmp_v124_gen.sql');
  const tmpWm = path.join(ROOT, 'scratch/_tmp_v124_gen_wm.tsv');
  const tmpWms = path.join(ROOT, 'scratch/_tmp_v124_gen_wms.tsv');
  const tmpStr = path.join(ROOT, 'scratch/_tmp_v124_gen_str.tsv');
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
    if (isGreek) {
      tokens = sources.sblByBook[book] ? sources.sblByBook[book].get(`${ch}:${vs}`) : null;
    } else {
      [bhsCh, bhsVs] = getBhsChapterVerse(book, ch, vs);
      tokens = sources.oshbByBook[book] ? sources.oshbByBook[book].get(`${OT_BOOK_MAP[book]}.${bhsCh}.${bhsVs}`) : null;
    }
    const isProtected = protectedSet.has(vk);

    // Slice 1: Re-evaluation of v1.23 independent singletons
    const res1 = evaluateVerseIndependentSingletons({ book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx });
    for (const m of res1.moves) {
      slice1Recs.push({
        slice: 'slice1_v123_positions',
        vk, lang, id: m.id, arPos: m.arPos, arWord: m.arWord,
        strongsId: m.strongsId, origSurface: m.origSurface, origMorph: m.origMorph,
        wmsPrimaryId: m.wmsPrimaryId, delta: m.delta, witnessCount: m.witnessCount,
        reason: 'RE_EVAL_V123_FREE_TARGET_EXACT_TRIPLE_SINGLETON',
        before: { orig_word_position: m.fromPos, verified_locator: m.fromLocator },
        after: { orig_word_position: m.toPos, verified_locator: m.toLocator }
      });
    }

    // Slice 2 & Slice 3: v1.19.2 derived morph & canonical lemma
    const verseCleanAnchors = [];
    for (const r of rows) {
      if (r.st && r.st.overall) {
        const posArr = getRealOutsidePositions(r);
        if (posArr.length > 0) verseCleanAnchors.push({ id: r.id, arPos: r.arPos, minPos: posArr[0], maxPos: posArr[posArr.length - 1] });
      }
    }
    const tokByIdx = new Map((tokens || []).map(t => [t.index, t]));
    for (const r of rows) {
      if (!r.st || r.st.overall) continue;
      const tok = r.origPos ? tokByIdx.get(r.origPos) : null;
      const isCompound = !isGreek && tok && !!findOshbCompoundSpanAt(tokens, tok.index);
      const locks = {
        strongs_id: r.strongsId,
        orig_word_position: r.origPos,
        verified_locator: r.locator,
        orig_surface: r.origSurface,
        orig_morphology: r.origMorph
      };
      if (r.st.lexical && r.st.sourceLocator && r.st.lemmaSurface && !r.st.morphology) {
        const resA = evaluateRowSliceAMorph({ r, tok, tokens, lang, book, ch, vs, bhsCh, bhsVs, isProtected, isCompound, witnessIdx, verseCleanAnchors });
        if (resA.accepted) {
          slice2Recs.push({
            slice: 'slice2_derived_morph',
            vk, lang, id: r.id, arPos: r.arPos, arWord: r.arWord,
            strongsId: r.strongsId, origPos: r.origPos, origSurface: r.origSurface, origMorph: r.origMorph,
            changedFields: resA.changedFields,
            reason: `DERIVED_MORPH_COMPLETION(${resA.changedFields.join(',')})`,
            locks, before: resA.before, after: resA.after
          });
        }
      } else if (r.st.lexical && r.st.sourceLocator && !r.st.lemmaSurface && r.st.morphology) {
        const resB = evaluateRowSliceBLemma({ r, tok, lang, book, ch, vs, bhsCh, bhsVs, isProtected, isCompound, witnessIdx, strongsLexicon, verseCleanAnchors });
        if (resB.accepted) {
          slice3Recs.push({
            slice: 'slice3_canonical_lemma',
            vk, lang, id: r.id, arPos: r.arPos, arWord: r.arWord,
            strongsId: r.strongsId, origPos: r.origPos, origSurface: r.origSurface, origMorph: r.origMorph,
            reason: 'CANONICAL_LEXICON_ORIG_WORD_COMPLETION',
            locks, before: resB.before, after: resB.after
          });
        }
      }
    }
  }

  // Verify strict disjointness across the 3 slices
  const s1Ids = new Set(slice1Recs.map(x => x.id));
  const s2Ids = new Set(slice2Recs.map(x => x.id));
  const s3Ids = new Set(slice3Recs.map(x => x.id));
  const overlap12 = slice2Recs.filter(x => s1Ids.has(x.id)).length;
  const overlap13 = slice3Recs.filter(x => s1Ids.has(x.id)).length;
  const overlap23 = slice3Recs.filter(x => s2Ids.has(x.id)).length;
  if (overlap12 || overlap13 || overlap23) {
    throw new Error(`SLICE_ID_OVERLAP: 1-2=${overlap12}, 1-3=${overlap13}, 2-3=${overlap23}`);
  }
  const unionRecs = [...slice1Recs, ...slice2Recs, ...slice3Recs];

  // Write frozen diff JSONLs
  const pS1 = path.join(ROOT, 'scripts/engine_v1_24_slice1_positions_diff.jsonl');
  const pS2 = path.join(ROOT, 'scripts/engine_v1_24_slice2_morph_diff.jsonl');
  const pS3 = path.join(ROOT, 'scripts/engine_v1_24_slice3_lemma_diff.jsonl');
  const pUn = path.join(ROOT, 'scripts/engine_v1_24_union_frozen_diff.jsonl');
  fs.writeFileSync(pS1, slice1Recs.map(x => JSON.stringify(x)).join('\n') + '\n', 'utf8');
  fs.writeFileSync(pS2, slice2Recs.map(x => JSON.stringify(x)).join('\n') + '\n', 'utf8');
  fs.writeFileSync(pS3, slice3Recs.map(x => JSON.stringify(x)).join('\n') + '\n', 'utf8');
  fs.writeFileSync(pUn, unionRecs.map(x => JSON.stringify(x)).join('\n') + '\n', 'utf8');

  // Apply to 4 isolated DBs and verify protected fingerprints on every one
  const dbS1 = path.join(ROOT, 'scratch/isolated_v1_24_slice1.db');
  const dbS2 = path.join(ROOT, 'scratch/isolated_v1_24_slice2.db');
  const dbS3 = path.join(ROOT, 'scratch/isolated_v1_24_slice3.db');
  const dbUn = path.join(ROOT, 'scratch/isolated_v1_24_union.db');

  fs.copyFileSync(BASE_DB, dbS1);
  applySingletonMovesAtomically(dbS1, slice1Recs, sqlitePath);
  const fpS1 = verifyProtectedFingerprintsEqual(baseProtectedFp, computeProtectedRegistryFingerprint(dbS1, protectedSet), 'v1.24_slice1');

  fs.copyFileSync(BASE_DB, dbS2);
  applyMorphAndLemmaUpdatesAtomically(dbS2, slice2Recs, sqlitePath);
  const fpS2 = verifyProtectedFingerprintsEqual(baseProtectedFp, computeProtectedRegistryFingerprint(dbS2, protectedSet), 'v1.24_slice2');

  fs.copyFileSync(BASE_DB, dbS3);
  applyMorphAndLemmaUpdatesAtomically(dbS3, slice3Recs, sqlitePath);
  const fpS3 = verifyProtectedFingerprintsEqual(baseProtectedFp, computeProtectedRegistryFingerprint(dbS3, protectedSet), 'v1.24_slice3');

  fs.copyFileSync(BASE_DB, dbUn);
  applySingletonMovesAtomically(dbUn, slice1Recs, sqlitePath);
  applyMorphAndLemmaUpdatesAtomically(dbUn, [...slice2Recs, ...slice3Recs], sqlitePath);
  const fpUn = verifyProtectedFingerprintsEqual(baseProtectedFp, computeProtectedRegistryFingerprint(dbUn, protectedSet), 'v1.24_union');

  const countByLang = (arr) => ({
    hebrew: arr.filter(x => x.lang === 'hebrew').length,
    aramaic: arr.filter(x => x.lang === 'aramaic').length,
    greek: arr.filter(x => x.lang === 'greek').length
  });

  const summary = {
    generatedAt: new Date().toISOString(),
    elapsedMs: Date.now() - t0,
    baseDb: 'scratch/v403_approved_backup.db',
    baseDbSha256: baseSha,
    witnessIndexFrozenOnV403CleanRows: witnessIdx.cleanRowsIndexed,
    slices: {
      slice1_positions: {
        rows: slice1Recs.length,
        verses: new Set(slice1Recs.map(x => x.vk)).size,
        byLang: countByLang(slice1Recs),
        diffPath: 'scripts/engine_v1_24_slice1_positions_diff.jsonl',
        diffSha256: sha256File(pS1),
        isolatedDbSha256: sha256File(dbS1),
        protectedIdentical: fpS1.identical
      },
      slice2_derived_morph: {
        rows: slice2Recs.length,
        verses: new Set(slice2Recs.map(x => x.vk)).size,
        byLang: countByLang(slice2Recs),
        diffPath: 'scripts/engine_v1_24_slice2_morph_diff.jsonl',
        diffSha256: sha256File(pS2),
        isolatedDbSha256: sha256File(dbS2),
        protectedIdentical: fpS2.identical
      },
      slice3_canonical_lemma: {
        rows: slice3Recs.length,
        verses: new Set(slice3Recs.map(x => x.vk)).size,
        byLang: countByLang(slice3Recs),
        diffPath: 'scripts/engine_v1_24_slice3_lemma_diff.jsonl',
        diffSha256: sha256File(pS3),
        isolatedDbSha256: sha256File(dbS3),
        protectedIdentical: fpS3.identical
      },
      union_all_three: {
        rows: unionRecs.length,
        verses: new Set(unionRecs.map(x => x.vk)).size,
        byLang: countByLang(unionRecs),
        overlapBetweenSlices: { s1_s2: overlap12, s1_s3: overlap13, s2_s3: overlap23 },
        diffPath: 'scripts/engine_v1_24_union_frozen_diff.jsonl',
        diffSha256: sha256File(pUn),
        isolatedDbSha256: sha256File(dbUn),
        protectedIdentical: fpUn.identical,
        protectedWordMappingsSha256: fpUn.wordMappingsSha256,
        protectedWordMappingStrongsSha256: fpUn.wordMappingStrongsSha256
      }
    }
  };

  fs.writeFileSync(path.join(ROOT, 'scripts/engine_v1_24_summary.json'), JSON.stringify(summary, null, 2), 'utf8');

  console.log('\n=== ENGINE v1.24 FROZEN DIFFS & ISOLATED DBs ===');
  console.log(`Slice 1 (Pos)   : ${slice1Recs.length} rows / ${summary.slices.slice1_positions.verses} verses | SHA=${summary.slices.slice1_positions.diffSha256.slice(0, 12)}...`);
  console.log(`Slice 2 (Morph) : ${slice2Recs.length} rows / ${summary.slices.slice2_derived_morph.verses} verses | SHA=${summary.slices.slice2_derived_morph.diffSha256.slice(0, 12)}...`);
  console.log(`Slice 3 (Lemma) : ${slice3Recs.length} rows / ${summary.slices.slice3_canonical_lemma.verses} verses | SHA=${summary.slices.slice3_canonical_lemma.diffSha256.slice(0, 12)}...`);
  console.log(`Union (1+2+3)   : ${unionRecs.length} rows / ${summary.slices.union_all_three.verses} verses | SHA=${summary.slices.union_all_three.diffSha256.slice(0, 12)}...`);
  console.log(`Protected FPs   : identical=${fpUn.identical} (${fpUn.wordMappingsSha256.slice(0, 12)}... / ${fpUn.wordMappingStrongsSha256.slice(0, 12)}...)`);
  console.log(`Elapsed         : ${summary.elapsedMs}ms`);
}

module.exports = {
  applyMorphAndLemmaUpdatesAtomically
};

if (require.main === module) {
  runIsolatedV124();
}
