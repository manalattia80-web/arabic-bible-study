/**
 * scripts/inventory_engine_v1_22_v401.cjs
 *
 * READ-ONLY Inventory & Candidate Study for Engine v1.22 on Approved v401 DB
 * (scratch/v401_approved_backup.db — NEVER mutated!).
 *
 * Outputs:
 *   scripts/engine_v1_22_inventory_report.json
 *
 * Covers ALL 4 requested parts:
 *   1. Updated breakdown of all 242,255 alerted records on v401 by language & axis profile.
 *   2. Re-evaluation of deferred cases under existing rules (v1.20.1, v1.21, v1.19.2 Slice A/B)
 *      using v401's updated clean anchors and outside-verse clean witnesses.
 *   3. Study of Strictly Monotonic Closed Atomic Shift Groups (fixed-point maximal closed
 *      subset G per verse: exact-triple uniqueness, full reservation of all outside rows &
 *      real WMS components incl. AR_SYNTACTIC, strict full-verse monotonicity, all v1.21
 *      contextual guards, and outside-verse v401 clean witness), broken down into:
 *        - Multi-row closed atomic groups (|G| >= 2, incl. chain-unblocking moves)
 *        - Singleton monotonic displaced exact-triple moves (|G| == 1, free target)
 *      Plus 10 accepted examples and 10 rejected examples with full Arabic & source text.
 *   4. Complete inspection of the 7 rows modified in v1.21 (422 - 415 = 7) that remained
 *      alerted on v401, with exact morphological diagnosis and v1.19.2 Slice A eligibility.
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
const { loadProtectedAdjudicatedVerses } = require('./protected_adjudicated_registry.cjs');
const {
  validateOldLocatorIdentity,
  parseLocatorPositions
} = require('./engine_v1_18_strict_monotonic_exact_triple.cjs');
const {
  evaluateRowSliceAMorph,
  evaluateRowSliceBLemma,
  deriveStrictSliceAMorph
} = require('./engine_v1_19_verified_link_morph_and_lemma.cjs');
const {
  evaluateVerseUniformShiftBlocks,
  buildOutsideVerseCleanWitnessIndex,
  checkV120ContextualGuards
} = require('./engine_v1_20_uniform_shift_blocks.cjs');
const { evaluateVerseVariableShiftBlocks } = require('./engine_v1_21_variable_shift_blocks.cjs');

const ROOT = path.resolve(__dirname, '..');
const sqlitePath = getSqlitePath(ROOT);
const BASE_DB = path.join(ROOT, 'scratch/v401_approved_backup.db');
const V401_STATUS = path.join(ROOT, 'scratch/v1_21_case3_status.tsv');
const AUDITOR = path.join(ROOT, 'scripts/audit_full_66_books_readonly.cjs');
const V121_UNION_DIFF = path.join(ROOT, 'scripts/engine_v1_21_case3_union_frozen_diff.jsonl');
const OUT_JSON = path.join(ROOT, 'scripts/engine_v1_22_inventory_report.json');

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
 * Evaluate a verse for Strictly Monotonic Closed Atomic Shift Groups via fixed-point pruning.
 * Returns { group: Array, rejectedCandidates: Array }
 */
function evaluateVerseClosedAtomicShiftGroup({
  book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx
}) {
  const vk = `${book}:${ch}:${vs}`;
  if (isProtected || !tokens || tokens.length === 0) return { group: [], rejectedCandidates: [] };

  const isGreek = lang === 'greek';
  const expectedEditionPrefix = isGreek ? 'SBLGNT:' : 'OSHB:';
  const expectedMorphSource = isGreek ? 'morphgnt_sblgnt' : 'oshb_wlc';
  const normSurf = (s) => isGreek ? normGreekWord(s || '') : canonHebSurface(s || '');

  const nonSynt = rows
    .filter(r => !(r.morphPos === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'))))
    .sort((a, b) => a.arPos - b.arPos);

  if (!nonSynt.some(r => r.st && !r.st.overall)) return { group: [], rejectedCandidates: [] };

  // Step 1: Collect all individually eligible displaced unique exact-triple candidates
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

  if (active.length === 0) return { group: [], rejectedCandidates: rejected };

  // Step 2: Fixed-point pruning until active forms a 100% closed, collision-free, strictly monotonic atomic group
  let changed = true;
  while (changed && active.length > 0) {
    changed = false;
    const activeIds = new Set(active.map(x => x.row.id));

    // Build outsideOccupied & outsideSpans from ALL rows NOT in active (incl. alerted stationary & AR_SYNTACTIC real WMS)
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

    // Count targetPos frequencies within active
    const targetCounts = new Map();
    for (const x of active) targetCounts.set(x.targetPos, (targetCounts.get(x.targetPos) || 0) + 1);

    const dropIds = new Map(); // id -> reason
    for (const x of active) {
      if (targetCounts.get(x.targetPos) > 1) {
        dropIds.set(x.row.id, 'DEFERRED_TARGET_COLLISION_IN_GROUP');
        continue;
      }
      if (outsideOccupied.has(x.targetPos)) {
        dropIds.set(x.row.id, `DEFERRED_TARGET_OCCUPIED_BY_OUTSIDE_ROW_OR_WMS(row=#${x.row.arPos}->w${x.targetPos})`);
        continue;
      }
      // Crossing any outside row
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

    // Crossing between two active members -> drop BOTH (never arbitrarily pick one!)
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
        if (dropIds.has(x.row.id)) {
          rejected.push({ ...x, reason: dropIds.get(x.row.id) });
        } else {
          nextActive.push(x);
        }
      }
      active = nextActive;
    }
  }

  return { group: active, rejectedCandidates: rejected };
}

function main() {
  const t0 = Date.now();
  const baseSha = sha256File(BASE_DB);
  if (!fs.existsSync(V401_STATUS)) {
    execFileSync(process.execPath, [AUDITOR, '--dump-status', V401_STATUS], {
      env: { ...process.env, AUDIT_DB_PATH: BASE_DB }, maxBuffer: 64 * 1024 * 1024
    });
  }

  const statusMap = new Map();
  let totalRecords = 0, cleanRecords = 0, alertedRecords = 0;
  for (const l of fs.readFileSync(V401_STATUS, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const [id, , , overall, lex, surf, morph, loc] = l.split('\t');
    const st = {
      overall: overall === '1', lexical: lex === '1', lemmaSurface: surf === '1', morphology: morph === '1', sourceLocator: loc === '1'
    };
    statusMap.set(id, st);
    totalRecords++;
    if (st.overall) cleanRecords++;
    else alertedRecords++;
  }
  console.log(`Loaded v401 status: total=${totalRecords}, clean=${cleanRecords}, alerted=${alertedRecords}`);

  const sources = loadAllSources();
  const protectedSet = loadProtectedAdjudicatedVerses();
  const witnessIdx = buildOutsideVerseCleanWitnessIndex(BASE_DB, statusMap, sqlitePath);
  console.log(`Indexed ${witnessIdx.cleanRowsIndexed} clean v401 rows for outside-verse witness lookup.`);

  // Load full word_mappings + word_mapping_strongs + strongs_entries original_word
  const tmpSql = path.join(ROOT, 'scratch/_tmp_v122_inv.sql');
  const tmpWm = path.join(ROOT, 'scratch/_tmp_v122_wm.tsv');
  const tmpWms = path.join(ROOT, 'scratch/_tmp_v122_wms.tsv');
  const tmpStrongs = path.join(ROOT, 'scratch/_tmp_v122_str.tsv');
  fs.writeFileSync(tmpSql,
    `.mode tabs\n.headers off\n` +
    `.output ${tmpWm.replace(/\\/g, '/')}\n` +
    `SELECT wm.id, vr.book_id, vr.chapter_num, vr.verse_num, wm.ar_word_position, wm.ar_word, COALESCE(wm.orig_word_position,''), COALESCE(wm.strongs_id,''), COALESCE(wm.orig_word,''), COALESCE(wm.orig_surface,''), COALESCE(wm.orig_morphology,''), COALESCE(wm.morph_pos,''), COALESCE(wm.morph_stem,''), COALESCE(wm.morph_tense,''), COALESCE(wm.morph_voice,''), COALESCE(wm.morph_mood,''), COALESCE(wm.morph_person,''), COALESCE(wm.morph_number,''), COALESCE(wm.morph_gender,''), COALESCE(wm.morph_case,''), COALESCE(wm.verified_locator,''), COALESCE(wm.morph_source,''), COALESCE(wm.verified_source,''), COALESCE(wm.relation_type,'') FROM verses vr JOIN word_mappings wm ON wm.verse_id = vr.id ORDER BY vr.book_id, vr.chapter_num, vr.verse_num, wm.ar_word_position;\n` +
    `.output ${tmpWms.replace(/\\/g, '/')}\n` +
    `SELECT rowid, mapping_id, COALESCE(strongs_id,''), COALESCE(orig_word_position,''), COALESCE(link_role,''), COALESCE(link_order,''), COALESCE(orig_component,''), COALESCE(orig_morphology,'') FROM word_mapping_strongs ORDER BY mapping_id, link_order;\n` +
    `.output ${tmpStrongs.replace(/\\/g, '/')}\n` +
    `SELECT strongs_id, COALESCE(original_word,'') FROM strongs_entries;\n`,
    'utf8'
  );
  execFileSync(sqlitePath, [BASE_DB], { input: `.read ${tmpSql.replace(/\\/g, '/')}\n`, maxBuffer: 64 * 1024 * 1024 });

  const strongsLexicon = new Map();
  for (const l of fs.readFileSync(tmpStrongs, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const [sid, ow] = l.split('\t');
    strongsLexicon.set(sid, ow);
  }
  const wmsByWm = new Map();
  for (const l of fs.readFileSync(tmpWms, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const [rid, wmId, sid, pos, role, ord, comp, om] = l.split('\t');
    if (!wmsByWm.has(wmId)) wmsByWm.set(wmId, []);
    wmsByWm.get(wmId).push({
      id: parseInt(rid, 10), strongsId: sid, origPos: pos ? parseInt(pos, 10) : null,
      role, linkOrder: parseInt(ord, 10), origComponent: comp || null, origMorph: om || null
    });
  }

  const verses = new Map();
  const rowById = new Map();
  const alertedByLang = { hebrew: 0, aramaic: 0, greek: 0 };
  const alertedByProfile = {};

  for (const l of fs.readFileSync(tmpWm, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const p = l.split('\t');
    const [id, b, c, v, arPos, arWord, origPos, sid, origWord, origSurf, origMorph, morphPos, morphStem, morphTense, morphVoice, morphMood, morphPerson, morphNumber, morphGender, morphCase, loc, morphSrc, verSrc, relType] = p;
    const bk = +b, ch = +c, vs = +v;
    const vk = `${bk}:${ch}:${vs}`;
    const lang = bk >= 40 ? 'greek' : (isBiblicalAramaicVerse(bk, ch, vs) ? 'aramaic' : 'hebrew');
    const st = statusMap.get(id) || null;
    if (st && !st.overall) {
      alertedByLang[lang]++;
      const prof = `lex=${st.lexical ? 1 : 0},surf=${st.lemmaSurface ? 1 : 0},morph=${st.morphology ? 1 : 0},loc=${st.sourceLocator ? 1 : 0}`;
      alertedByProfile[prof] = (alertedByProfile[prof] || 0) + 1;
    }
    const row = {
      id, book: bk, ch, vs, vk, lang, arPos: +arPos, arWord,
      origPos: origPos ? +origPos : null, strongsId: sid || null, origWord: origWord || null,
      origSurface: origSurf || null, origMorph: origMorph || null,
      morphPos: morphPos || null, morphStem: morphStem || null, morphTense: morphTense || null,
      morphVoice: morphVoice || null, morphMood: morphMood || null, morphPerson: morphPerson || null,
      morphNumber: morphNumber || null, morphGender: morphGender || null, morphCase: morphCase || null,
      locator: loc || null, morphSource: morphSrc || null, verifiedSource: verSrc || null,
      relType: relType || null, wms: wmsByWm.get(id) || [], st
    };
    rowById.set(id, row);
    if (!verses.has(vk)) verses.set(vk, { book: bk, ch, vs, lang, rows: [] });
    verses.get(vk).rows.push(row);
  }
  try { fs.unlinkSync(tmpSql); fs.unlinkSync(tmpWm); fs.unlinkSync(tmpWms); fs.unlinkSync(tmpStrongs); } catch (_) {}

  // Part 2: Re-evaluate existing rules on v401
  const existingReeval = {
    v120_uniform: { rows: 0, verses: 0 },
    v121_variable: { rows: 0, verses: 0 },
    v119_sliceA_morph: { rows: 0, verses: 0, items: [] },
    v119_sliceB_lemma: { rows: 0, verses: 0, items: [] }
  };

  // Part 3: Closed Atomic Shift Groups
  const closedGroups = {
    totalVersesWithAcceptedGroup: 0,
    totalAcceptedRows: 0,
    byLang: { hebrew: { verses: 0, rows: 0, multiRowVerses: 0, multiRowRows: 0, singletons: 0 }, aramaic: { verses: 0, rows: 0, multiRowVerses: 0, multiRowRows: 0, singletons: 0 }, greek: { verses: 0, rows: 0, multiRowVerses: 0, multiRowRows: 0, singletons: 0 } },
    multiRowClosedGroups: { verses: 0, rows: 0, withInternalUnblocking: 0, contiguousOnly: 0, nonContiguous: 0 },
    singletonMonotonicMoves: { verses: 0, rows: 0 },
    acceptedByGroupSize: {},
    rejectedCandidateReasons: {}
  };

  const acceptedExamplesPool = [];
  const rejectedExamplesPool = [];

  for (const [vk, vdata] of verses.entries()) {
    const { book, ch, vs, lang, rows } = vdata;
    const isGreek = book >= 40;
    let tokens = null;
    let bhsCh = ch, bhsVs = vs;
    if (isGreek) tokens = sources.sblByBook[book] ? sources.sblByBook[book].get(`${ch}:${vs}`) : null;
    else {
      [bhsCh, bhsVs] = getBhsChapterVerse(book, ch, vs);
      tokens = sources.oshbByBook[book] ? sources.oshbByBook[book].get(`${OT_BOOK_MAP[book]}.${bhsCh}.${bhsVs}`) : null;
    }
    const isProtected = protectedSet.has(vk);

    // 2a. Existing v1.20.1 & v1.21
    const r120 = evaluateVerseUniformShiftBlocks({ book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx });
    if (r120.moves.length > 0) { existingReeval.v120_uniform.rows += r120.moves.length; existingReeval.v120_uniform.verses++; }

    const r121 = evaluateVerseVariableShiftBlocks({ book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx });
    if (r121.moves.length > 0) { existingReeval.v121_variable.rows += r121.moves.length; existingReeval.v121_variable.verses++; }

    // 2b. Existing v1.19.2 Slice A & B
    const verseCleanAnchors = [];
    for (const r of rows) {
      if (r.st && r.st.overall) {
        const posArr = getRealOutsidePositions(r);
        if (posArr.length > 0) verseCleanAnchors.push({ id: r.id, arPos: r.arPos, minPos: posArr[0], maxPos: posArr[posArr.length - 1] });
      }
    }
    const tokByIdx = new Map((tokens || []).map(t => [t.index, t]));
    let vHasA = false, vHasB = false;
    for (const r of rows) {
      if (!r.st || r.st.overall) continue;
      const tok = r.origPos ? tokByIdx.get(r.origPos) : null;
      const isCompound = !isGreek && tok && !!findOshbCompoundSpanAt(tokens, tok.index);
      if (r.st.lexical && r.st.sourceLocator && r.st.lemmaSurface && !r.st.morphology) {
        const resA = evaluateRowSliceAMorph({ r, tok, tokens, lang, book, ch, vs, bhsCh, bhsVs, isProtected, isCompound, witnessIdx, verseCleanAnchors });
        if (resA.accepted) {
          vHasA = true;
          existingReeval.v119_sliceA_morph.rows++;
          existingReeval.v119_sliceA_morph.items.push({ vk, arPos: r.arPos, arWord: r.arWord, strongsId: r.strongsId, origMorph: r.origMorph, changedFields: resA.changedFields, before: resA.before, after: resA.after });
        }
      } else if (r.st.lexical && r.st.sourceLocator && !r.st.lemmaSurface && r.st.morphology) {
        const resB = evaluateRowSliceBLemma({ r, tok, lang, book, ch, vs, bhsCh, bhsVs, isProtected, isCompound, witnessIdx, strongsLexicon, verseCleanAnchors });
        if (resB.accepted) {
          vHasB = true;
          existingReeval.v119_sliceB_lemma.rows++;
          existingReeval.v119_sliceB_lemma.items.push({ vk, arPos: r.arPos, arWord: r.arWord, strongsId: r.strongsId, before: resB.before, after: resB.after });
        }
      }
    }
    if (vHasA) existingReeval.v119_sliceA_morph.verses++;
    if (vHasB) existingReeval.v119_sliceB_lemma.verses++;

    // 3. Closed Atomic Shift Groups
    const cg = evaluateVerseClosedAtomicShiftGroup({ book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx });
    for (const rej of cg.rejectedCandidates) {
      const bkt = rej.reason.split('(')[0];
      closedGroups.rejectedCandidateReasons[bkt] = (closedGroups.rejectedCandidateReasons[bkt] || 0) + 1;
    }

    const arText = rows.map(r => r.arWord).join(' ');
    const srcText = (tokens || []).map(t => `w${t.index}:${isGreek ? (t.surfaceClean || t.surface) : (t.text || t.surface)}`).join(' ');

    if (cg.group.length > 0) {
      const g = cg.group;
      closedGroups.totalVersesWithAcceptedGroup++;
      closedGroups.totalAcceptedRows += g.length;
      closedGroups.byLang[lang].verses++;
      closedGroups.byLang[lang].rows += g.length;
      closedGroups.acceptedByGroupSize[String(g.length)] = (closedGroups.acceptedByGroupSize[String(g.length)] || 0) + 1;

      const oldPosSet = new Set(g.map(x => x.row.origPos));
      const hasUnblocking = g.some(x => oldPosSet.has(x.targetPos));
      const nonSyntIdx = new Map();
      let ni = 0;
      for (const r of rows) {
        if (!(r.morphPos === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC')))) nonSyntIdx.set(r.id, ni++);
      }
      let isContiguous = true;
      for (let k = 1; k < g.length; k++) {
        if (nonSyntIdx.get(g[k].row.id) !== nonSyntIdx.get(g[k - 1].row.id) + 1) { isContiguous = false; break; }
      }

      if (g.length === 1) {
        closedGroups.singletonMonotonicMoves.verses++;
        closedGroups.singletonMonotonicMoves.rows++;
        closedGroups.byLang[lang].singletons++;
      } else {
        closedGroups.multiRowClosedGroups.verses++;
        closedGroups.multiRowClosedGroups.rows += g.length;
        closedGroups.byLang[lang].multiRowVerses++;
        closedGroups.byLang[lang].multiRowRows += g.length;
        if (hasUnblocking) closedGroups.multiRowClosedGroups.withInternalUnblocking++;
        if (isContiguous) closedGroups.multiRowClosedGroups.contiguousOnly++;
        else closedGroups.multiRowClosedGroups.nonContiguous++;
      }

      if (acceptedExamplesPool.length < 300) {
        acceptedExamplesPool.push({
          vk, lang, groupSize: g.length, isContiguous, hasInternalUnblocking: hasUnblocking,
          arVerseText: arText, sourceTokens: srcText,
          moves: g.map(x => ({
            arPos: x.row.arPos, arWord: x.row.arWord, strongsId: x.row.strongsId,
            origSurface: x.row.origSurface, origMorph: x.row.origMorph,
            fromPos: x.row.origPos, toPos: x.targetPos, delta: x.delta, witnessCount: x.witnessCount
          }))
        });
      }
    } else if (cg.rejectedCandidates.length >= 2 && rejectedExamplesPool.length < 300) {
      rejectedExamplesPool.push({
        vk, lang, rejectedCount: cg.rejectedCandidates.length,
        primaryReason: cg.rejectedCandidates[0].reason,
        primaryBucket: cg.rejectedCandidates[0].reason.split('(')[0],
        arVerseText: arText, sourceTokens: srcText,
        candidates: cg.rejectedCandidates.slice(0, 4).map(x => ({
          arPos: x.row.arPos, arWord: x.row.arWord, strongsId: x.row.strongsId,
          origSurface: x.row.origSurface, origMorph: x.row.origMorph,
          fromPos: x.row.origPos, toPos: x.targetPos, delta: x.delta, reason: x.reason
        }))
      });
    }
  }

  // Part 4: Inspect the 7 rows modified in v1.21 (422 - 415 = 7) that remained alerted on v401
  const v121Diff = fs.readFileSync(V121_UNION_DIFF, 'utf8').trim().split('\n').map(l => JSON.parse(l));
  const v121RemainedAlerted = [];
  for (const d of v121Diff) {
    const r = rowById.get(d.id);
    if (!r || (r.st && r.st.overall)) continue;
    const isGreek = r.book >= 40;
    let tokens = null;
    let bhsCh = r.ch, bhsVs = r.vs;
    if (isGreek) tokens = sources.sblByBook[r.book] ? sources.sblByBook[r.book].get(`${r.ch}:${r.vs}`) : [];
    else {
      [bhsCh, bhsVs] = getBhsChapterVerse(r.book, r.ch, r.vs);
      tokens = sources.oshbByBook[r.book] ? sources.oshbByBook[r.book].get(`${OT_BOOK_MAP[r.book]}.${bhsCh}.${bhsVs}`) : [];
    }
    const tok = (tokens || []).find(t => t.index === r.origPos) || null;
    const vRows = verses.get(r.vk).rows;
    const verseCleanAnchors = vRows.filter(x => x.st && x.st.overall).map(x => {
      const pa = getRealOutsidePositions(x);
      return pa.length ? { id: x.id, arPos: x.arPos, minPos: pa[0], maxPos: pa[pa.length - 1] } : null;
    }).filter(Boolean);
    const isCompound = !isGreek && tok && !!findOshbCompoundSpanAt(tokens, tok.index);
    const resA = evaluateRowSliceAMorph({ r, tok, tokens, lang: r.lang, book: r.book, ch: r.ch, vs: r.vs, bhsCh, bhsVs, isProtected: protectedSet.has(r.vk), isCompound, witnessIdx, verseCleanAnchors });
    const resB = evaluateRowSliceBLemma({ r, tok, lang: r.lang, book: r.book, ch: r.ch, vs: r.vs, bhsCh, bhsVs, isProtected: protectedSet.has(r.vk), isCompound, witnessIdx, strongsLexicon, verseCleanAnchors });
    v121RemainedAlerted.push({
      vk: r.vk, lang: r.lang, id: r.id, arPos: r.arPos, arWord: r.arWord,
      strongsId: r.strongsId, origPos: r.origPos, origWord: r.origWord,
      origSurface: r.origSurface, origMorph: r.origMorph,
      axes: r.st,
      currentMorph: { pos: r.morphPos, stem: r.morphStem, tense: r.morphTense, voice: r.morphVoice, mood: r.morphMood, person: r.morphPerson, number: r.morphNumber, gender: r.morphGender, case: r.morphCase },
      sliceAEligible: resA.accepted, sliceAReason: resA.reason, sliceAChangedFields: resA.changedFields || [], sliceAAfter: resA.after || null,
      sliceBEligible: resB.accepted, sliceBReason: resB.reason, sliceBAfter: resB.after || null
    });
  }

  // Pick 10 diverse accepted closed-group examples & 10 diverse rejected examples
  const acc10 = [];
  const usedA = new Set();
  const pickA = (pred) => {
    const f = acceptedExamplesPool.find(x => !usedA.has(x.vk) && pred(x));
    if (f) { acc10.push(f); usedA.add(f.vk); }
  };
  pickA(x => x.lang === 'hebrew' && x.groupSize >= 2 && !x.isContiguous && x.hasInternalUnblocking);
  pickA(x => x.lang === 'hebrew' && x.groupSize >= 3 && !x.isContiguous);
  pickA(x => x.lang === 'hebrew' && x.groupSize >= 2 && !x.isContiguous);
  pickA(x => x.lang === 'greek' && x.groupSize >= 2 && !x.isContiguous && x.hasInternalUnblocking);
  pickA(x => x.lang === 'greek' && x.groupSize >= 2 && !x.isContiguous);
  pickA(x => x.lang === 'aramaic' && x.groupSize >= 2);
  pickA(x => x.lang === 'aramaic' && x.groupSize === 1);
  pickA(x => x.lang === 'hebrew' && x.groupSize === 1);
  pickA(x => x.lang === 'greek' && x.groupSize === 1);
  pickA(x => x.lang === 'hebrew' && x.groupSize >= 4);
  for (const x of acceptedExamplesPool) { if (acc10.length >= 10) break; if (!usedA.has(x.vk)) { acc10.push(x); usedA.add(x.vk); } }

  const rej10 = [];
  const usedR = new Set();
  const pickR = (pred) => {
    const f = rejectedExamplesPool.find(x => !usedR.has(x.vk) && pred(x));
    if (f) { rej10.push(f); usedR.add(f.vk); }
  };
  pickR(x => x.primaryBucket === 'DEFERRED_TARGET_OCCUPIED_BY_OUTSIDE_ROW_OR_WMS' && x.lang === 'hebrew');
  pickR(x => x.primaryBucket === 'DEFERRED_TARGET_OCCUPIED_BY_OUTSIDE_ROW_OR_WMS' && x.lang === 'greek');
  pickR(x => x.primaryBucket === 'DEFERRED_INTERNAL_CROSSING_IN_GROUP' && x.lang === 'hebrew');
  pickR(x => x.primaryBucket === 'DEFERRED_INTERNAL_CROSSING_IN_GROUP' && x.lang === 'greek');
  pickR(x => x.primaryBucket === 'DEFERRED_CROSSES_OUTSIDE_NEIGHBOR');
  pickR(x => x.primaryBucket === 'DEFERRED_ZERO_OUTSIDE_VERSE_CLEAN_WITNESS');
  pickR(x => x.primaryBucket === 'DEFERRED_TARGET_COLLISION_IN_GROUP');
  pickR(x => x.primaryBucket.startsWith('DEFERRED_CONTEXTUAL_GUARD'));
  pickR(x => x.primaryBucket === 'DEFERRED_BARE_ARABIC_PREP_ON_SUFFIXED_SOURCE' || x.primaryBucket === 'DEFERRED_ARABIC_SOURCE_SUFFIX_CONFLICT');
  pickR(x => x.primaryBucket === 'DEFERRED_PURE_CONJ_ON_CONTENT_WORD' || x.primaryBucket === 'DEFERRED_ARABIC_NOMINATIVE_PRON_ON_OBLIQUE_GREEK_RP');
  for (const x of rejectedExamplesPool) { if (rej10.length >= 10) break; if (!usedR.has(x.vk)) { rej10.push(x); usedR.add(x.vk); } }

  if (sha256File(BASE_DB) !== baseSha) throw new Error('BASE_DB_MUTATED!');

  const report = {
    generatedAt: new Date().toISOString(),
    elapsedMs: Date.now() - t0,
    baseDb: 'scratch/v401_approved_backup.db',
    baseDbSha256: baseSha,
    part1_v401AlertedInventory: {
      totalRecords, cleanRecords, alertedRecords, alertedByLang,
      alertedByProfile: Object.fromEntries(Object.entries(alertedByProfile).sort((a, b) => b[1] - a[1]))
    },
    part2_existingRulesReevalOnV401: existingReeval,
    part3_closedAtomicShiftGroups: closedGroups,
    part4_v121SevenRemainedAlertedRows: v121RemainedAlerted,
    examples: { accepted10: acc10, rejected10: rej10 }
  };
  fs.writeFileSync(OUT_JSON, JSON.stringify(report, null, 2), 'utf8');

  console.log('\n=== ENGINE v1.22 READ-ONLY INVENTORY ON v401 ===');
  console.log('Part 1 Alerted by lang:', JSON.stringify(alertedByLang));
  console.log('Part 2 Existing rules re-eval on v401:', JSON.stringify({
    v120_uniform: existingReeval.v120_uniform,
    v121_variable: existingReeval.v121_variable,
    v119_sliceA_morph: { rows: existingReeval.v119_sliceA_morph.rows, verses: existingReeval.v119_sliceA_morph.verses },
    v119_sliceB_lemma: { rows: existingReeval.v119_sliceB_lemma.rows, verses: existingReeval.v119_sliceB_lemma.verses }
  }));
  console.log('Part 3 Closed Atomic Shift Groups:');
  console.log(`  TOTAL accepted  : ${closedGroups.totalAcceptedRows} rows across ${closedGroups.totalVersesWithAcceptedGroup} verses`);
  console.log(`  Multi-row (>=2) : ${closedGroups.multiRowClosedGroups.rows} rows across ${closedGroups.multiRowClosedGroups.verses} verses (nonContiguous=${closedGroups.multiRowClosedGroups.nonContiguous}, withUnblocking=${closedGroups.multiRowClosedGroups.withInternalUnblocking})`);
  console.log(`  Singletons (==1): ${closedGroups.singletonMonotonicMoves.rows} rows across ${closedGroups.singletonMonotonicMoves.verses} verses`);
  console.log('  By lang         :', JSON.stringify(closedGroups.byLang));
  console.log('  Rejected reasons:', JSON.stringify(closedGroups.rejectedCandidateReasons));
  console.log(`Part 4 v1.21 remained-alerted rows (${v121RemainedAlerted.length}):`);
  for (const x of v121RemainedAlerted) {
    console.log(`  - ${x.vk} #${x.arPos} "${x.arWord}" (${x.strongsId} ${x.origMorph}) | axes=${JSON.stringify(x.axes)} | sliceA=${x.sliceAEligible} (${x.sliceAReason || x.sliceAChangedFields.join(',')}) | sliceB=${x.sliceBEligible} (${x.sliceBReason || 'ok'})`);
  }
  console.log(`Elapsed: ${report.elapsedMs}ms`);
}

main();
