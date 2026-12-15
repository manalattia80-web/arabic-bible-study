/**
 * scripts/engine_v1_22_coupled_groups.cjs
 *
 * Engine v1.22: Truly Coupled Multi-Row Atomic Shift Components (|C| >= 2)
 * (Isolated trial on approved v401 DB: scratch/v401_approved_backup.db — NEVER mutated!)
 *
 * STRUCTURAL DEPENDENCY DECOMPOSITION:
 *   Within a verse's maximal closed monotonic shift set G (fixed-point pruned under all
 *   v1.21 guards, outside-row & AR_SYNTACTIC real-WMS reservation, full-verse strict
 *   monotonicity, and outside-verse v401 clean witness), two moves a, b in G share a
 *   dependency edge iff:
 *     (1) Position-unblocking: a.targetPos === b.row.origPos OR b.targetPos === a.row.origPos
 *     (2) Order-preservation:  moving a alone while b stays at b.row.origPos would cross b
 *                              OR moving b alone while a stays at a.row.origPos would cross a
 *   Connected components of size |C| >= 2 are TRULY COUPLED ATOMIC COMPONENTS (cannot be
 *   applied partially without collision or crossing). Components of size |C| === 1 are
 *   independent singletons and are excluded from this slice!
 *
 * Outputs (preserving scripts/engine_v1_22_inventory_report.json untouched):
 *   - scripts/engine_v1_22_frozen_diff.jsonl
 *   - scripts/engine_v1_22_summary.json (with Hebrew, Greek, & Aramaic examples + full classification)
 *   - scratch/isolated_v1_22_coupled_groups.db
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
 * Partition a closed monotonic move set G into connected components based on
 * true position-unblocking and order-preservation dependencies.
 */
function decomposeIntoCoupledComponents(group) {
  const n = group.length;
  if (n === 0) return { coupledComponents: [], independentSingletons: [] };
  const adj = Array.from({ length: n }, () => []);

  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const a = group[i], b = group[j];
      const posDep = (a.targetPos === b.row.origPos) || (b.targetPos === a.row.origPos);
      const aCrossesB = (a.row.arPos < b.row.arPos && a.targetPos >= b.row.origPos) ||
                        (a.row.arPos > b.row.arPos && a.targetPos <= b.row.origPos);
      const bCrossesA = (b.row.arPos < a.row.arPos && b.targetPos >= a.row.origPos) ||
                        (b.row.arPos > a.row.arPos && b.targetPos <= a.row.origPos);
      if (posDep || aCrossesB || bCrossesA) {
        adj[i].push(j);
        adj[j].push(i);
      }
    }
  }

  const visited = new Array(n).fill(false);
  const coupledComponents = [];
  const independentSingletons = [];

  for (let i = 0; i < n; i++) {
    if (visited[i]) continue;
    const comp = [];
    const stack = [i];
    visited[i] = true;
    while (stack.length) {
      const u = stack.pop();
      comp.push(group[u]);
      for (const v of adj[u]) {
        if (!visited[v]) { visited[v] = true; stack.push(v); }
      }
    }
    comp.sort((a, b) => a.row.arPos - b.row.arPos);
    if (comp.length >= 2) coupledComponents.push(comp);
    else independentSingletons.push(comp[0]);
  }
  return { coupledComponents, independentSingletons };
}

/**
 * Pure, testable verse-level evaluator for Engine v1.22 Truly Coupled Multi-Row Atomic Components.
 */
function evaluateVerseCoupledAtomicComponents({
  book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx
}) {
  const vk = `${book}:${ch}:${vs}`;
  if (isProtected) return { coupledComponents: [], independentSingletons: [], moves: [], rejectedCandidates: [], verseReason: 'DEFERRED_PROTECTED_VERSE' };
  if (!tokens || tokens.length === 0) return { coupledComponents: [], independentSingletons: [], moves: [], rejectedCandidates: [], verseReason: 'DEFERRED_NO_SOURCE_TOKENS' };

  const isGreek = lang === 'greek';
  const expectedEditionPrefix = isGreek ? 'SBLGNT:' : 'OSHB:';
  const expectedMorphSource = isGreek ? 'morphgnt_sblgnt' : 'oshb_wlc';
  const normSurf = (s) => isGreek ? normGreekWord(s || '') : canonHebSurface(s || '');

  const nonSynt = rows
    .filter(r => !(r.morphPos === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'))))
    .sort((a, b) => a.arPos - b.arPos);

  if (!nonSynt.some(r => r.st && !r.st.overall)) {
    return { coupledComponents: [], independentSingletons: [], moves: [], rejectedCandidates: [], verseReason: 'ALREADY_CLEAN' };
  }

  let active = [];
  const rejected = [];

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
    const delta = targetTok.index - r.origPos;
    if (delta === 0) continue;

    const g = checkV120ContextualGuards(r, targetTok, lang, vk, witnessIdx);
    if (!g.ok) {
      rejected.push({ row: r, targetTok, targetPos: targetTok.index, delta, reason: g.reason });
      continue;
    }
    active.push({ row: r, targetTok, targetPos: targetTok.index, delta, witnessCount: g.witnessCount });
  }

  if (active.length === 0) {
    return { coupledComponents: [], independentSingletons: [], moves: [], rejectedCandidates: rejected, verseReason: 'NO_ELIGIBLE_CANDIDATES' };
  }

  // Fixed-point pruning until active forms a 100% closed, collision-free, strictly monotonic set
  let changed = true;
  while (changed && active.length > 0) {
    changed = false;
    const activeIds = new Set(active.map(x => x.row.id));

    const outsideOccupied = new Set();
    const outsideSpans = [];
    for (const r of rows) {
      if (activeIds.has(r.id)) continue;
      const posArr = getRealOutsidePositions(r);
      for (const p of posArr) outsideOccupied.add(p);
      if (posArr.length > 0) {
        outsideSpans.push({ id: r.id, arPos: r.arPos, minPos: posArr[0], maxPos: posArr[posArr.length - 1], isClean: !!(r.st && r.st.overall) });
      }
    }

    const targetCounts = new Map();
    for (const x of active) targetCounts.set(x.targetPos, (targetCounts.get(x.targetPos) || 0) + 1);

    const dropIds = new Map();
    for (const x of active) {
      if (targetCounts.get(x.targetPos) > 1) {
        dropIds.set(x.row.id, 'DEFERRED_TARGET_COLLISION_IN_GROUP');
        continue;
      }
      if (outsideOccupied.has(x.targetPos)) {
        dropIds.set(x.row.id, `DEFERRED_TARGET_OCCUPIED_BY_OUTSIDE_ROW_OR_WMS(row=#${x.row.arPos}->w${x.targetPos})`);
        continue;
      }
      let crossReason = null;
      for (const o of outsideSpans) {
        if (o.arPos < x.row.arPos && o.maxPos >= x.targetPos) {
          crossReason = `DEFERRED_CROSSES_OUTSIDE_NEIGHBOR(moved=#${x.row.arPos}->w${x.targetPos},outside=#${o.arPos}@w${o.maxPos},clean=${o.isClean})`;
          break;
        }
        if (o.arPos > x.row.arPos && o.minPos <= x.targetPos) {
          crossReason = `DEFERRED_CROSSES_OUTSIDE_NEIGHBOR(moved=#${x.row.arPos}->w${x.targetPos},outside=#${o.arPos}@w${o.minPos},clean=${o.isClean})`;
          break;
        }
      }
      if (crossReason) {
        dropIds.set(x.row.id, crossReason);
        continue;
      }
    }

    for (let i = 0; i < active.length; i++) {
      for (let j = i + 1; j < active.length; j++) {
        const a = active[i], b = active[j];
        if ((a.row.arPos < b.row.arPos && a.targetPos >= b.targetPos) || (a.row.arPos > b.row.arPos && a.targetPos <= b.targetPos)) {
          if (!dropIds.has(a.row.id)) dropIds.set(a.row.id, 'DEFERRED_INTERNAL_CROSSING_IN_GROUP');
          if (!dropIds.has(b.row.id)) dropIds.set(b.row.id, 'DEFERRED_INTERNAL_CROSSING_IN_GROUP');
        }
      }
    }

    if (dropIds.size > 0) {
      changed = true;
      const nextActive = [];
      for (const x of active) {
        if (dropIds.has(x.row.id)) rejected.push({ ...x, reason: dropIds.get(x.row.id) });
        else nextActive.push(x);
      }
      active = nextActive;
    }
  }

  // Decompose maximal closed set G into truly coupled components (|C| >= 2) vs independent singletons (|C| === 1)
  const { coupledComponents, independentSingletons } = decomposeIntoCoupledComponents(active);

  const moves = [];
  coupledComponents.forEach((comp, ci) => {
    const oldSet = new Set(comp.map(x => x.row.origPos));
    const hasUnblocking = comp.some(x => oldSet.has(x.targetPos));
    const deltas = comp.map(x => x.delta);
    const deltaSeq = deltas.map(d => (d > 0 ? `+${d}` : String(d))).join(',');
    for (const x of comp) {
      const r = x.row;
      const newLocator = isGreek
        ? `SBLGNT:B${book}.C${ch}.V${vs}.w${x.targetPos}`
        : `OSHB:B${book}.C${bhsCh}.V${bhsVs}.w${x.targetPos}`;
      moves.push({
        id: r.id,
        componentIndex: ci,
        componentSize: comp.length,
        hasPositionUnblocking: hasUnblocking,
        deltaSeq,
        arPos: r.arPos,
        arWord: r.arWord,
        strongsId: r.strongsId,
        origSurface: r.origSurface,
        origMorph: r.origMorph,
        fromPos: r.origPos,
        toPos: x.targetPos,
        delta: x.delta,
        fromLocator: r.locator,
        toLocator: newLocator,
        wmsPrimaryId: r.wms[0].id,
        outsideVerseCleanWitnessCount: x.witnessCount
      });
    }
  });

  return {
    coupledComponents,
    independentSingletons,
    moves,
    rejectedCandidates: rejected,
    verseReason: coupledComponents.length > 0 ? 'ACCEPTED_COUPLED_COMPONENT' : (independentSingletons.length > 0 ? 'ONLY_INDEPENDENT_SINGLETONS' : 'ALL_DEFERRED')
  };
}

/**
 * Atomically apply a list of coupled component moves to a SQLite DB (1 transaction per component).
 * STRICT ATOMICITY GUARANTEES (Engine v1.22.1):
 *   1. Pre-flight component completeness check: every component must have >= 2 rows,
 *      exact recs.length === r.componentSize for every member, unique row IDs, and
 *      unique target positions (internal bijection). Rejects partial components BEFORE
 *      opening any SQLite transaction!
 *   2. Inside-transaction pre-COMMIT guard: uses `.bail on` + TEMP TABLE _v122_guard(ok CHECK(ok=1))
 *      and verifies `changes() = 1` IMMEDIATELY after EVERY word_mappings UPDATE and EVERY
 *      word_mapping_strongs UPDATE BEFORE `COMMIT;`. Any pre-update mismatch yields `changes() = 0`,
 *      triggers a CHECK constraint abort BEFORE `COMMIT;`, and SQLite rolls back the entire
 *      transaction with ZERO partial changes persisted!
 */
function applyCoupledMovesAtomically(dbPath, diffRecords, sqlitePath) {
  if (!Array.isArray(diffRecords)) {
    throw new Error('INVALID_DIFF_RECORDS: expected array');
  }
  const byComp = new Map();
  for (const r of diffRecords) {
    const k = `${r.vk}#c${r.componentIndex}`;
    if (!byComp.has(k)) byComp.set(k, []);
    byComp.get(k).push(r);
  }

  // 1. Pre-flight completeness & integrity check per component
  for (const [compKey, recs] of byComp.entries()) {
    if (recs.length < 2) {
      throw new Error(`INCOMPLETE_COUPLED_COMPONENT(${compKey}): coupled component requires >= 2 rows, got ${recs.length}`);
    }
    const idSet = new Set();
    const targetSet = new Set();
    for (const r of recs) {
      if (typeof r.componentSize !== 'number' || r.componentSize !== recs.length) {
        throw new Error(`INCOMPLETE_COUPLED_COMPONENT(${compKey}): declared componentSize=${r.componentSize} !== provided rows=${recs.length}`);
      }
      if (idSet.has(r.id)) {
        throw new Error(`DUPLICATE_ROW_IN_COMPONENT(${compKey}): duplicate id ${r.id}`);
      }
      idSet.add(r.id);
      if (targetSet.has(r.after.orig_word_position)) {
        throw new Error(`DUPLICATE_TARGET_IN_COMPONENT(${compKey}): target pos ${r.after.orig_word_position}`);
      }
      targetSet.add(r.after.orig_word_position);
    }
  }

  if (diffRecords.length === 0) {
    return { componentsApplied: 0, sqlChanges: 0 };
  }

  // 2. Inside-transaction pre-COMMIT guard with .bail on -> automatic ROLLBACK on any 0-row UPDATE
  const stmts = [
    '.bail on',
    'PRAGMA foreign_keys = ON;',
    'CREATE TEMP TABLE _v122_guard (ok INTEGER NOT NULL CHECK(ok = 1));'
  ];
  for (const [, recs] of byComp.entries()) {
    stmts.push('BEGIN IMMEDIATE TRANSACTION;');
    for (const r of recs) {
      const idEsc = r.id.replace(/'/g, "''");
      const toLocEsc = r.after.verified_locator.replace(/'/g, "''");
      const fromLocEsc = r.before.verified_locator.replace(/'/g, "''");
      stmts.push(
        `UPDATE word_mappings SET orig_word_position = ${r.after.orig_word_position}, verified_locator = '${toLocEsc}' ` +
        `WHERE id = '${idEsc}' AND orig_word_position = ${r.before.orig_word_position} AND verified_locator = '${fromLocEsc}';`
      );
      stmts.push(`INSERT INTO _v122_guard(ok) VALUES (CASE WHEN changes() = 1 THEN 1 ELSE 0 END);`);
      stmts.push(
        `UPDATE word_mapping_strongs SET orig_word_position = ${r.after.orig_word_position} ` +
        `WHERE rowid = ${r.wmsPrimaryId} AND mapping_id = '${idEsc}' AND link_role = 'primary' AND orig_word_position = ${r.before.orig_word_position};`
      );
      stmts.push(`INSERT INTO _v122_guard(ok) VALUES (CASE WHEN changes() = 1 THEN 1 ELSE 0 END);`);
    }
    stmts.push('COMMIT;');
  }
  stmts.push('SELECT COUNT(*) FROM _v122_guard;');

  const tmpSql = dbPath + '.v122_apply.sql';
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
  return { componentsApplied: byComp.size, sqlChanges: guardRows };
}

function runIsolatedV122() {
  const t0 = Date.now();
  const ROOT = path.resolve(__dirname, '..');
  const sqlitePath = getSqlitePath(ROOT);
  const BASE_DB = path.join(ROOT, 'scratch/v401_approved_backup.db');
  const OUT_DB = path.join(ROOT, 'scratch/isolated_v1_22_coupled_groups.db');
  const V401_STATUS = path.join(ROOT, 'scratch/v1_21_case3_status.tsv');
  const AUDITOR = path.join(ROOT, 'scripts/audit_full_66_books_readonly.cjs');
  const DIFF_PATH = path.join(ROOT, 'scripts/engine_v1_22_frozen_diff.jsonl');
  const SUMMARY_PATH = path.join(ROOT, 'scripts/engine_v1_22_summary.json');

  const baseSha = sha256File(BASE_DB);
  fs.copyFileSync(BASE_DB, OUT_DB);

  if (!fs.existsSync(V401_STATUS)) {
    execFileSync(process.execPath, [AUDITOR, '--dump-status', V401_STATUS], {
      env: { ...process.env, AUDIT_DB_PATH: BASE_DB }, maxBuffer: 64 * 1024 * 1024
    });
  }

  const statusMap = new Map();
  for (const l of fs.readFileSync(V401_STATUS, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const [id, , , overall, lex, surf, morph, loc] = l.split('\t');
    statusMap.set(id, { overall: overall === '1', lexical: lex === '1', lemmaSurface: surf === '1', morphology: morph === '1', sourceLocator: loc === '1' });
  }

  const sources = loadAllSources();
  const protectedSet = loadProtectedAdjudicatedVerses();
  const preProtectedFp = computeProtectedRegistryFingerprint(BASE_DB, protectedSet);
  const witnessIdx = buildOutsideVerseCleanWitnessIndex(BASE_DB, statusMap, sqlitePath);

  const tmpSql = path.join(ROOT, 'scratch/_tmp_v122_run.sql');
  const tmpWm = path.join(ROOT, 'scratch/_tmp_v122_run_wm.tsv');
  const tmpWms = path.join(ROOT, 'scratch/_tmp_v122_run_wms.tsv');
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
    trulyCoupledComponents: 0,
    trulyCoupledRows: 0,
    trulyCoupledVerses: 0,
    independentSingletonsTotal: 0,
    independentSingletonsInMultiMoveVerses: 0,
    independentSingletonsInSingleMoveVerses: 0,
    byLang: {
      hebrew: { components: 0, rows: 0, verses: 0, independentSingletons: 0 },
      aramaic: { components: 0, rows: 0, verses: 0, independentSingletons: 0 },
      greek: { components: 0, rows: 0, verses: 0, independentSingletons: 0 }
    },
    byComponentSize: {},
    dependencyType: { positionUnblocking: 0, orderOnlyNoPosUnblocking: 0 }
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

    const res = evaluateVerseCoupledAtomicComponents({
      book, ch, vs, bhsCh, bhsVs, lang, tokens, rows,
      isProtected: protectedSet.has(vk), witnessIdx
    });

    const totalActiveInVerse = res.moves.length + res.independentSingletons.length;
    if (res.independentSingletons.length > 0) {
      stats.independentSingletonsTotal += res.independentSingletons.length;
      stats.byLang[lang].independentSingletons += res.independentSingletons.length;
      if (totalActiveInVerse >= 2) stats.independentSingletonsInMultiMoveVerses += res.independentSingletons.length;
      else stats.independentSingletonsInSingleMoveVerses += res.independentSingletons.length;
    }

    if (res.coupledComponents.length > 0) {
      stats.trulyCoupledVerses++;
      stats.byLang[lang].verses++;
      for (const comp of res.coupledComponents) {
        stats.trulyCoupledComponents++;
        stats.trulyCoupledRows += comp.length;
        stats.byLang[lang].components++;
        stats.byLang[lang].rows += comp.length;
        stats.byComponentSize[String(comp.length)] = (stats.byComponentSize[String(comp.length)] || 0) + 1;
        const oldSet = new Set(comp.map(x => x.row.origPos));
        if (comp.some(x => oldSet.has(x.targetPos))) stats.dependencyType.positionUnblocking++;
        else stats.dependencyType.orderOnlyNoPosUnblocking++;
      }

      for (const m of res.moves) {
        diffRecords.push({
          vk, book, ch, vs, lang,
          componentIndex: m.componentIndex,
          componentSize: m.componentSize,
          hasPositionUnblocking: m.hasPositionUnblocking,
          deltaSeq: m.deltaSeq,
          id: m.id, arPos: m.arPos, arWord: m.arWord, strongsId: m.strongsId,
          origSurface: m.origSurface, origMorph: m.origMorph, delta: m.delta,
          outsideVerseCleanWitnessCount: m.outsideVerseCleanWitnessCount,
          wmsPrimaryId: m.wmsPrimaryId,
          before: { orig_word_position: m.fromPos, verified_locator: m.fromLocator },
          after: { orig_word_position: m.toPos, verified_locator: m.toLocator }
        });
      }

      // Collect diverse multilingual examples (spread across books, not just Genesis!)
      const limit = lang === 'hebrew' ? 5 : (lang === 'greek' ? 4 : 3);
      const bookAlreadyUsed = examplesByLang[lang].some(e => e.book === book);
      if (examplesByLang[lang].length < limit && (!bookAlreadyUsed || lang === 'aramaic')) {
        examplesByLang[lang].push({
          vk, book, lang,
          arVerseText: rows.map(r => r.arWord).join(' '),
          sourceTokens: (tokens || []).map(t => `w${t.index}:${isGreek ? (t.surfaceClean || t.surface) : (t.text || t.surface)}`).join(' '),
          moves: res.moves.map(m => ({
            arPos: m.arPos, arWord: m.arWord, strongsId: m.strongsId,
            origSurface: m.origSurface, origMorph: m.origMorph,
            fromPos: m.fromPos, toPos: m.toPos, delta: m.delta, deltaSeq: m.deltaSeq,
            witnessCount: m.outsideVerseCleanWitnessCount
          }))
        });
      }
    }
  }

  fs.writeFileSync(DIFF_PATH, diffRecords.map(r => JSON.stringify(r)).join('\n') + (diffRecords.length ? '\n' : ''), 'utf8');
  const diffSha = sha256File(DIFF_PATH);

  const applyInfo = applyCoupledMovesAtomically(OUT_DB, diffRecords, sqlitePath);
  const postProtectedFp = computeProtectedRegistryFingerprint(OUT_DB, protectedSet);
  const protectedCheck = verifyProtectedFingerprintsEqual(preProtectedFp, postProtectedFp);
  if (sha256File(BASE_DB) !== baseSha) throw new Error('BASE_DB_MUTATED!');

  const summary = {
    engine: 'Engine v1.22.1 — Truly Coupled Multi-Row Atomic Shift Components (|C| >= 2, Hardened In-Tx Rollback)',
    generatedAt: new Date().toISOString(),
    elapsedMs: Date.now() - t0,
    baseDb: 'scratch/v401_approved_backup.db',
    baseDbSha256: baseSha,
    isolatedOutDb: 'scratch/isolated_v1_22_coupled_groups.db',
    isolatedOutDbSha256: sha256File(OUT_DB),
    frozenDiffPath: 'scripts/engine_v1_22_frozen_diff.jsonl',
    frozenDiffSha256: diffSha,
    applyInfo,
    protectedFingerprints: protectedCheck,
    stats,
    multilingualExamples: examplesByLang
  };
  fs.writeFileSync(SUMMARY_PATH, JSON.stringify(summary, null, 2), 'utf8');

  console.log('\n=== ENGINE v1.22 TRULY COUPLED ATOMIC COMPONENTS SUMMARY ===');
  console.log(`Truly coupled   : ${stats.trulyCoupledRows} rows / ${stats.trulyCoupledComponents} components / ${stats.trulyCoupledVerses} verses`);
  console.log(`Indep singletons: ${stats.independentSingletonsTotal} rows (${stats.independentSingletonsInMultiMoveVerses} from multi-move verses + ${stats.independentSingletonsInSingleMoveVerses} from single-move verses)`);
  console.log(`By language     : ${JSON.stringify(stats.byLang)}`);
  console.log(`By size         : ${JSON.stringify(stats.byComponentSize)}`);
  console.log(`Dependency type : ${JSON.stringify(stats.dependencyType)}`);
  console.log(`Frozen diff SHA : ${diffSha}`);
  console.log(`Protected FPs   : identical=${protectedCheck.identical} (${protectedCheck.wordMappingsSha256.slice(0, 12)}... / ${protectedCheck.wordMappingStrongsSha256.slice(0, 12)}...)`);
  console.log(`Elapsed         : ${summary.elapsedMs}ms`);
}

module.exports = {
  evaluateVerseCoupledAtomicComponents,
  decomposeIntoCoupledComponents,
  applyCoupledMovesAtomically
};

if (require.main === module) {
  runIsolatedV122();
}
