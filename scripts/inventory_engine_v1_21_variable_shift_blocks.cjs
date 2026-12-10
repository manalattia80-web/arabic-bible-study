/**
 * scripts/inventory_engine_v1_21_variable_shift_blocks.cjs
 *
 * READ-ONLY Inventory & Candidate Study for Engine v1.21 on approved v400 DB
 * (scratch/v400_approved_backup.db — NEVER mutated!).
 *
 * Outputs:
 *   scripts/engine_v1_21_inventory_report.json
 *
 * 1. Full classification of all 242,670 alerted records on v400 by language & axis profile.
 * 2. Full candidate extraction for Monotonic Variable-Shift Exact-Triple Blocks:
 *      - Maximal contiguous alerted non-syntactic blocks (len >= 2) where EVERY row
 *        has a unique exact-triple match in source verse, Δ != 0, strictly increasing
 *        targetPos, and variable Δ (at least 2 distinct Δ values in the block).
 *      - Applies ALL mandatory v1.20.1 guards (exact-triple uniqueness, full outside-block
 *        reservation incl. alerted neighbors & real WMS on AR_SYNTACTIC, full-verse strict
 *        monotonicity, identity/edition lock, all contextual guards through v1.20.1,
 *        and independent outside-verse clean witness from v400's 191,681 clean rows).
 *      - Breakdowns by language, block length, Δ-sequence, same-sign vs mixed-sign,
 *        and exact deferral reasons.
 * 3. Extracts 10 diverse accepted candidate examples + 10 diverse rejected/deferred examples
 *    with full Arabic verse text, full source verse tokens, and proposed mappings.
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
  buildOutsideVerseCleanWitnessIndex,
  checkV120ContextualGuards
} = require('./engine_v1_20_uniform_shift_blocks.cjs');

const ROOT = path.resolve(__dirname, '..');
const sqlitePath = getSqlitePath(ROOT);
const BASE_DB = path.join(ROOT, 'scratch/v400_approved_backup.db');
const V400_STATUS = path.join(ROOT, 'scratch/v1_19_2_plus_v1_20_combined_status.tsv');
const AUDITOR = path.join(ROOT, 'scripts/audit_full_66_books_readonly.cjs');
const OUT_JSON = path.join(ROOT, 'scripts/engine_v1_21_inventory_report.json');

function sha256File(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

function evaluateVerseVariableShiftBlocks({
  book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx
}) {
  const vk = `${book}:${ch}:${vs}`;
  if (isProtected) return { acceptedBlocks: [], deferredBlocks: [], singletons: 0 };
  if (!tokens || tokens.length === 0) return { acceptedBlocks: [], deferredBlocks: [], singletons: 0 };

  const isGreek = lang === 'greek';
  const expectedEditionPrefix = isGreek ? 'SBLGNT:' : 'OSHB:';
  const expectedMorphSource = isGreek ? 'morphgnt_sblgnt' : 'oshb_wlc';
  const normSurf = (s) => isGreek ? normGreekWord(s || '') : canonHebSurface(s || '');

  const nonSynt = rows
    .filter(r => !(r.morphPos === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'))))
    .sort((a, b) => a.arPos - b.arPos);

  if (!nonSynt.some(r => r.st && !r.st.overall)) {
    return { acceptedBlocks: [], deferredBlocks: [], singletons: 0 };
  }

  // Step 1: Identify every alerted non-syntactic row with a unique exact-triple match & Δ != 0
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

  // Step 2: Partition into maximal contiguous eligible runs (len >= 2, Δ != 0)
  // NOTE: unlike v1.20, we do NOT break the run when Δ changes — we allow variable Δ!
  const rawBlocks = [];
  let cur = [];
  let singletons = 0;
  for (const item of rowAnalysis) {
    if (item.eligible) {
      cur.push(item);
    } else {
      if (cur.length >= 2) rawBlocks.push(cur);
      else if (cur.length === 1) singletons++;
      cur = [];
    }
  }
  if (cur.length >= 2) rawBlocks.push(cur);
  else if (cur.length === 1) singletons++;

  if (rawBlocks.length === 0) {
    return { acceptedBlocks: [], deferredBlocks: [], singletons };
  }

  const validatedBlocks = [];
  const deferredBlocks = [];

  for (let bi = 0; bi < rawBlocks.length; bi++) {
    const blk = rawBlocks[bi];
    const deltas = blk.map(x => x.delta);
    const distinctDeltas = new Set(deltas);
    const isVariableShift = distinctDeltas.size >= 2;
    const allPos = deltas.every(d => d > 0);
    const allNeg = deltas.every(d => d < 0);
    const signClass = allPos ? 'all_positive' : (allNeg ? 'all_negative' : 'mixed_sign');
    const deltaSeq = deltas.map(d => (d > 0 ? `+${d}` : String(d))).join(',');
    const blkIds = new Set(blk.map(x => x.row.id));

    const meta = {
      blockIndex: bi,
      length: blk.length,
      deltas,
      deltaSeq,
      isVariableShift,
      signClass,
      rowIds: [...blkIds],
      proposedMoves: blk.map(x => ({
        id: x.row.id,
        arPos: x.row.arPos,
        arWord: x.row.arWord,
        strongsId: x.row.strongsId,
        origSurface: x.row.origSurface,
        origMorph: x.row.origMorph,
        fromPos: x.row.origPos,
        toPos: x.targetPos,
        delta: x.delta,
        targetSourceSurface: isGreek
          ? (x.targetTok.surfaceClean || x.targetTok.surface)
          : (x.targetTok.text || x.targetTok.surface),
        targetSourceLemma: x.targetTok.lemma,
        targetSourceMorph: x.targetTok.morph
      }))
    };

    // 3a. Internal bijection & strict monotonicity inside the block
    const targetSet = new Set(blk.map(x => x.targetPos));
    if (targetSet.size !== blk.length) {
      deferredBlocks.push({ ...meta, reason: 'DEFERRED_BLOCK_INTERNAL_COLLISION' });
      continue;
    }
    let monoOk = true;
    for (let k = 1; k < blk.length; k++) {
      if (blk[k].targetPos <= blk[k - 1].targetPos) { monoOk = false; break; }
    }
    if (!monoOk) {
      deferredBlocks.push({ ...meta, reason: 'DEFERRED_BLOCK_INTERNAL_NON_MONOTONIC' });
      continue;
    }

    // 3b. Reserve ALL outside-block positions (incl. alerted neighbors & real WMS on AR_SYNTACTIC)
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
      deferredBlocks.push({ ...meta, reason: colRej });
      continue;
    }

    // 3c. Full-verse strict monotonicity against ALL outside rows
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
      deferredBlocks.push({ ...meta, reason: crossRej });
      continue;
    }

    // 3d. Contextual guards through v1.20.1 + outside-verse clean witness from v400
    let ctxRej = null;
    const witnessCounts = [];
    for (const x of blk) {
      const g = checkV120ContextualGuards(x.row, x.targetTok, lang, vk, witnessIdx);
      if (!g.ok) { ctxRej = g.reason; break; }
      witnessCounts.push(g.witnessCount);
    }
    if (ctxRej) {
      deferredBlocks.push({ ...meta, reason: ctxRej });
      continue;
    }

    meta.proposedMoves.forEach((m, idx) => { m.outsideVerseCleanWitnessCount = witnessCounts[idx]; });
    validatedBlocks.push({ ...meta, targetSet });
  }

  // Step 4: Inter-block competition check
  const rejectedIdx = new Set();
  for (let i = 0; i < validatedBlocks.length; i++) {
    for (let j = i + 1; j < validatedBlocks.length; j++) {
      const bi = validatedBlocks[i], bj = validatedBlocks[j];
      let conflict = false;
      for (const p of bi.targetSet) if (bj.targetSet.has(p)) { conflict = true; break; }
      if (!conflict) {
        const biMax = Math.max(...bi.proposedMoves.map(m => m.toPos));
        const bjMin = Math.min(...bj.proposedMoves.map(m => m.toPos));
        if (biMax >= bjMin) conflict = true;
      }
      if (conflict) { rejectedIdx.add(i); rejectedIdx.add(j); }
    }
  }

  const acceptedBlocks = [];
  for (let i = 0; i < validatedBlocks.length; i++) {
    const vb = validatedBlocks[i];
    if (rejectedIdx.has(i)) {
      deferredBlocks.push({ ...vb, targetSet: undefined, reason: 'DEFERRED_COMPETING_BLOCKS_IN_VERSE' });
    } else {
      acceptedBlocks.push({ ...vb, targetSet: undefined });
    }
  }
  return { acceptedBlocks, deferredBlocks, singletons };
}

function main() {
  const t0 = Date.now();
  const baseSha = sha256File(BASE_DB);
  if (!fs.existsSync(V400_STATUS)) {
    console.log('Generating v400 status dump...');
    execFileSync(process.execPath, [AUDITOR, '--dump-status', V400_STATUS], {
      env: { ...process.env, AUDIT_DB_PATH: BASE_DB },
      maxBuffer: 64 * 1024 * 1024
    });
  }

  const statusMap = new Map();
  let totalRecords = 0, cleanRecords = 0, alertedRecords = 0;
  for (const l of fs.readFileSync(V400_STATUS, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const [id, , , overall, lex, surf, morph, loc] = l.split('\t');
    const st = {
      overall: overall === '1',
      lexical: lex === '1',
      lemmaSurface: surf === '1',
      morphology: morph === '1',
      sourceLocator: loc === '1'
    };
    statusMap.set(id, st);
    totalRecords++;
    if (st.overall) cleanRecords++;
    else alertedRecords++;
  }

  console.log(`Loaded v400 status: total=${totalRecords}, clean=${cleanRecords}, alerted=${alertedRecords}`);
  const sources = loadAllSources();
  const protectedSet = loadProtectedAdjudicatedVerses();
  const witnessIdx = buildOutsideVerseCleanWitnessIndex(BASE_DB, statusMap, sqlitePath);
  console.log(`Indexed ${witnessIdx.cleanRowsIndexed} clean v400 rows for outside-verse witness lookup.`);

  const tmpSql = path.join(ROOT, 'scratch/_tmp_v121_inv_load.sql');
  const tmpWm = path.join(ROOT, 'scratch/_tmp_v121_inv_wm.tsv');
  const tmpWms = path.join(ROOT, 'scratch/_tmp_v121_inv_wms.tsv');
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
    wmsByWm.get(wmId).push({
      id: parseInt(rid, 10), strongsId: sid, origPos: pos ? parseInt(pos, 10) : null, role, linkOrder: parseInt(ord, 10)
    });
  }

  const verses = new Map();
  const alertedByLang = { hebrew: 0, aramaic: 0, greek: 0 };
  const alertedByProfile = {};
  const alertedByLangAndProfile = { hebrew: {}, aramaic: {}, greek: {} };

  for (const l of fs.readFileSync(tmpWm, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const [id, b, c, v, arPos, arWord, origPos, sid, origSurf, origMorph, morphPos, loc, morphSrc, verSrc, relType] = l.split('\t');
    const bk = +b, ch = +c, vs = +v;
    const vk = `${bk}:${ch}:${vs}`;
    const lang = bk >= 40 ? 'greek' : (isBiblicalAramaicVerse(bk, ch, vs) ? 'aramaic' : 'hebrew');
    const st = statusMap.get(id) || null;
    if (st && !st.overall) {
      alertedByLang[lang]++;
      const prof = `lex=${st.lexical ? 1 : 0},surf=${st.lemmaSurface ? 1 : 0},morph=${st.morphology ? 1 : 0},loc=${st.sourceLocator ? 1 : 0}`;
      alertedByProfile[prof] = (alertedByProfile[prof] || 0) + 1;
      alertedByLangAndProfile[lang][prof] = (alertedByLangAndProfile[lang][prof] || 0) + 1;
    }
    if (!verses.has(vk)) verses.set(vk, { book: bk, ch, vs, lang, rows: [] });
    verses.get(vk).rows.push({
      id, book: bk, ch, vs, arPos: +arPos, arWord,
      origPos: origPos ? +origPos : null, strongsId: sid || null,
      origSurface: origSurf || null, origMorph: origMorph || null,
      morphPos: morphPos || null, locator: loc || null,
      morphSource: morphSrc || null, verifiedSource: verSrc || null,
      relType: relType || null, wms: wmsByWm.get(id) || [], st
    });
  }
  try { fs.unlinkSync(tmpSql); fs.unlinkSync(tmpWm); fs.unlinkSync(tmpWms); } catch (_) {}

  const inv = {
    allEligibleBlocks: { candidateBlocks: 0, candidateRows: 0, acceptedBlocks: 0, acceptedRows: 0, acceptedVerses: 0, deferredBlocks: 0, deferredRows: 0 },
    variableShiftOnly: {
      candidateBlocks: 0, candidateRows: 0, acceptedBlocks: 0, acceptedRows: 0, acceptedVerses: 0, deferredBlocks: 0, deferredRows: 0,
      byLang: {
        hebrew: { candidateBlocks: 0, candidateRows: 0, acceptedBlocks: 0, acceptedRows: 0, acceptedVerses: 0, deferredBlocks: 0, deferredRows: 0 },
        aramaic: { candidateBlocks: 0, candidateRows: 0, acceptedBlocks: 0, acceptedRows: 0, acceptedVerses: 0, deferredBlocks: 0, deferredRows: 0 },
        greek: { candidateBlocks: 0, candidateRows: 0, acceptedBlocks: 0, acceptedRows: 0, acceptedVerses: 0, deferredBlocks: 0, deferredRows: 0 }
      },
      acceptedByLength: {},
      acceptedBySignClass: { all_positive: 0, all_negative: 0, mixed_sign: 0 },
      acceptedByDeltaSeq: {},
      deferredReasons: {}
    },
    uniformShiftResidual: { candidateBlocks: 0, candidateRows: 0, acceptedBlocks: 0, acceptedRows: 0, deferredBlocks: 0, deferredRows: 0 },
    displacedUniqueTripleSingletons: 0
  };

  const acceptedVarExamplesPool = [];
  const rejectedVarExamplesPool = [];

  for (const [vk, vdata] of verses.entries()) {
    const { book, ch, vs, lang, rows } = vdata;
    const isGreek = book >= 40;
    let tokens = null;
    let bhsCh = ch, bhsVs = vs;
    if (isGreek) {
      tokens = sources.sblByBook[book] ? sources.sblByBook[book].get(`${ch}:${vs}`) : null;
    } else {
      [bhsCh, bhsVs] = getBhsChapterVerse(book, ch, vs);
      tokens = sources.oshbByBook[book] ? sources.oshbByBook[book].get(`${OT_BOOK_MAP[book]}.${bhsCh}.${bhsVs}`) : null;
    }

    const res = evaluateVerseVariableShiftBlocks({
      book, ch, vs, bhsCh, bhsVs, lang, tokens, rows,
      isProtected: protectedSet.has(vk),
      witnessIdx
    });
    inv.displacedUniqueTripleSingletons += res.singletons;

    let verseHasAcceptedAny = false;
    let verseHasAcceptedVar = false;
    const verseTextAr = rows.map(r => r.arWord).join(' ');
    const srcTextSummary = (tokens || []).map(t => `w${t.index}:${isGreek ? (t.surfaceClean || t.surface) : (t.text || t.surface)}`).join(' ');

    for (const b of res.acceptedBlocks) {
      verseHasAcceptedAny = true;
      inv.allEligibleBlocks.candidateBlocks++;
      inv.allEligibleBlocks.candidateRows += b.length;
      inv.allEligibleBlocks.acceptedBlocks++;
      inv.allEligibleBlocks.acceptedRows += b.length;

      if (b.isVariableShift) {
        verseHasAcceptedVar = true;
        const vsObj = inv.variableShiftOnly;
        vsObj.candidateBlocks++;
        vsObj.candidateRows += b.length;
        vsObj.acceptedBlocks++;
        vsObj.acceptedRows += b.length;
        vsObj.byLang[lang].candidateBlocks++;
        vsObj.byLang[lang].candidateRows += b.length;
        vsObj.byLang[lang].acceptedBlocks++;
        vsObj.byLang[lang].acceptedRows += b.length;
        vsObj.acceptedByLength[String(b.length)] = (vsObj.acceptedByLength[String(b.length)] || 0) + 1;
        vsObj.acceptedBySignClass[b.signClass] = (vsObj.acceptedBySignClass[b.signClass] || 0) + 1;
        vsObj.acceptedByDeltaSeq[b.deltaSeq] = (vsObj.acceptedByDeltaSeq[b.deltaSeq] || 0) + 1;

        acceptedVarExamplesPool.push({
          vk, lang, length: b.length, deltaSeq: b.deltaSeq, signClass: b.signClass,
          arVerseText: verseTextAr,
          sourceTokens: srcTextSummary,
          proposedMoves: b.proposedMoves
        });
      } else {
        inv.uniformShiftResidual.candidateBlocks++;
        inv.uniformShiftResidual.candidateRows += b.length;
        inv.uniformShiftResidual.acceptedBlocks++;
        inv.uniformShiftResidual.acceptedRows += b.length;
      }
    }

    for (const d of res.deferredBlocks) {
      inv.allEligibleBlocks.candidateBlocks++;
      inv.allEligibleBlocks.candidateRows += d.length;
      inv.allEligibleBlocks.deferredBlocks++;
      inv.allEligibleBlocks.deferredRows += d.length;

      if (d.isVariableShift) {
        const vsObj = inv.variableShiftOnly;
        vsObj.candidateBlocks++;
        vsObj.candidateRows += d.length;
        vsObj.deferredBlocks++;
        vsObj.deferredRows += d.length;
        vsObj.byLang[lang].candidateBlocks++;
        vsObj.byLang[lang].candidateRows += d.length;
        vsObj.byLang[lang].deferredBlocks++;
        vsObj.byLang[lang].deferredRows += d.length;
        const bucket = d.reason.split('(')[0];
        vsObj.deferredReasons[bucket] = (vsObj.deferredReasons[bucket] || 0) + 1;

        rejectedVarExamplesPool.push({
          vk, lang, length: d.length, deltaSeq: d.deltaSeq, signClass: d.signClass,
          reason: d.reason, reasonBucket: bucket,
          arVerseText: verseTextAr,
          sourceTokens: srcTextSummary,
          proposedMoves: d.proposedMoves
        });
      } else {
        inv.uniformShiftResidual.candidateBlocks++;
        inv.uniformShiftResidual.candidateRows += d.length;
        inv.uniformShiftResidual.deferredBlocks++;
        inv.uniformShiftResidual.deferredRows += d.length;
      }
    }

    if (verseHasAcceptedAny) inv.allEligibleBlocks.acceptedVerses++;
    if (verseHasAcceptedVar) {
      inv.variableShiftOnly.acceptedVerses++;
      inv.variableShiftOnly.byLang[lang].acceptedVerses++;
    }
  }

  // Sort top delta sequences
  const topDeltaSeqs = Object.entries(inv.variableShiftOnly.acceptedByDeltaSeq)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 25);
  inv.variableShiftOnly.top25AcceptedDeltaSeqs = Object.fromEntries(topDeltaSeqs);
  delete inv.variableShiftOnly.acceptedByDeltaSeq;

  // Pick 10 diverse accepted variable-shift examples (covering Hebrew, Greek, Aramaic, all_negative, all_positive, mixed_sign, len 2..5+)
  const accepted10 = [];
  const usedAccVk = new Set();
  const pickAcc = (pred) => {
    const found = acceptedVarExamplesPool.find(x => !usedAccVk.has(x.vk) && pred(x));
    if (found) { accepted10.push(found); usedAccVk.add(found.vk); }
  };
  pickAcc(x => x.lang === 'hebrew' && x.signClass === 'all_negative' && x.length === 2);
  pickAcc(x => x.lang === 'hebrew' && x.signClass === 'all_negative' && x.length >= 4);
  pickAcc(x => x.lang === 'hebrew' && x.signClass === 'all_positive' && x.length >= 2);
  pickAcc(x => x.lang === 'hebrew' && x.signClass === 'all_positive' && x.length >= 3);
  pickAcc(x => x.lang === 'hebrew' && x.signClass === 'mixed_sign');
  pickAcc(x => x.lang === 'hebrew' && x.signClass === 'mixed_sign' && x.length >= 3);
  pickAcc(x => x.lang === 'greek' && x.signClass === 'all_positive');
  pickAcc(x => x.lang === 'greek' && x.signClass === 'all_negative');
  pickAcc(x => x.lang === 'greek' && x.signClass === 'mixed_sign');
  pickAcc(x => x.lang === 'aramaic');
  for (const x of acceptedVarExamplesPool) {
    if (accepted10.length >= 10) break;
    if (!usedAccVk.has(x.vk)) { accepted10.push(x); usedAccVk.add(x.vk); }
  }

  // Pick 10 diverse rejected variable-shift examples (covering distinct deferral reasons & languages)
  const rejected10 = [];
  const usedRejVk = new Set();
  const pickRej = (pred) => {
    const found = rejectedVarExamplesPool.find(x => !usedRejVk.has(x.vk) && pred(x));
    if (found) { rejected10.push(found); usedRejVk.add(found.vk); }
  };
  pickRej(x => x.reasonBucket === 'DEFERRED_TARGET_OCCUPIED_BY_OUTSIDE_ROW_OR_WMS' && x.lang === 'hebrew');
  pickRej(x => x.reasonBucket === 'DEFERRED_TARGET_OCCUPIED_BY_OUTSIDE_ROW_OR_WMS' && x.lang === 'greek');
  pickRej(x => x.reasonBucket === 'DEFERRED_BLOCK_INTERNAL_NON_MONOTONIC' && x.lang === 'hebrew');
  pickRej(x => x.reasonBucket === 'DEFERRED_BLOCK_INTERNAL_NON_MONOTONIC' && x.lang === 'greek');
  pickRej(x => x.reasonBucket === 'DEFERRED_CROSSES_OUTSIDE_NEIGHBOR');
  pickRej(x => x.reasonBucket === 'DEFERRED_ZERO_OUTSIDE_VERSE_CLEAN_WITNESS');
  pickRej(x => x.reasonBucket === 'DEFERRED_BLOCK_INTERNAL_COLLISION');
  pickRej(x => x.reasonBucket.startsWith('DEFERRED_CONTEXTUAL_GUARD'));
  pickRej(x => x.reasonBucket === 'DEFERRED_BARE_ARABIC_PREP_ON_SUFFIXED_SOURCE' || x.reasonBucket === 'DEFERRED_ARABIC_SOURCE_SUFFIX_CONFLICT');
  pickRej(x => x.reasonBucket === 'DEFERRED_PURE_CONJ_ON_CONTENT_WORD' || x.reasonBucket === 'DEFERRED_ARABIC_NOMINATIVE_PRON_ON_OBLIQUE_GREEK_RP');
  for (const x of rejectedVarExamplesPool) {
    if (rejected10.length >= 10) break;
    if (!usedRejVk.has(x.vk)) { rejected10.push(x); usedRejVk.add(x.vk); }
  }

  if (sha256File(BASE_DB) !== baseSha) throw new Error('BASE_DB_MUTATED!');

  const report = {
    generatedAt: new Date().toISOString(),
    elapsedMs: Date.now() - t0,
    baseDb: 'scratch/v400_approved_backup.db',
    baseDbSha256: baseSha,
    v400AlertedBreakdown: {
      totalRecords,
      cleanRecords,
      alertedRecords,
      alertedByLang,
      alertedByProfile: Object.fromEntries(Object.entries(alertedByProfile).sort((a, b) => b[1] - a[1])),
      alertedByLangAndProfile
    },
    v1_21_variableShiftInventory: inv,
    examples: {
      accepted10,
      rejected10
    }
  };
  fs.writeFileSync(OUT_JSON, JSON.stringify(report, null, 2), 'utf8');

  console.log('\n=== ENGINE v1.21 READ-ONLY INVENTORY ON v400 ===');
  console.log('Alerted by lang :', JSON.stringify(alertedByLang));
  console.log('Top alerted prof:', JSON.stringify(Object.entries(alertedByProfile).sort((a, b) => b[1] - a[1]).slice(0, 8)));
  console.log('\nVariable-Shift Blocks (len>=2, Δ!=0, >=2 distinct Δ):');
  console.log(`  Candidate: ${inv.variableShiftOnly.candidateBlocks} blocks (${inv.variableShiftOnly.candidateRows} rows)`);
  console.log(`  Accepted : ${inv.variableShiftOnly.acceptedBlocks} blocks (${inv.variableShiftOnly.acceptedRows} rows across ${inv.variableShiftOnly.acceptedVerses} verses)`);
  console.log(`  Deferred : ${inv.variableShiftOnly.deferredBlocks} blocks (${inv.variableShiftOnly.deferredRows} rows)`);
  console.log('  By lang  :', JSON.stringify(inv.variableShiftOnly.byLang));
  console.log('  By len   :', JSON.stringify(inv.variableShiftOnly.acceptedByLength));
  console.log('  By sign  :', JSON.stringify(inv.variableShiftOnly.acceptedBySignClass));
  console.log('  Top Δseq :', JSON.stringify(inv.variableShiftOnly.top25AcceptedDeltaSeqs));
  console.log('  Deferred :', JSON.stringify(inv.variableShiftOnly.deferredReasons));
  console.log('Uniform residual:', JSON.stringify(inv.uniformShiftResidual));
  console.log('Displaced singletons (len=1):', inv.displacedUniqueTripleSingletons);
  console.log(`Elapsed: ${report.elapsedMs}ms`);
}

main();
