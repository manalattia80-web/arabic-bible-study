/**
 * scripts/inventory_engine_v1_24_v403.cjs
 *
 * STRICTLY READ-ONLY Inventory & Re-Evaluation for Engine v1.24 on Approved v403 DB
 * (scratch/v403_approved_backup.db — NEVER mutated!).
 *
 * Outputs:
 *   scripts/engine_v1_24_inventory_report.json
 *
 * Covers ALL 4 requested parts:
 *   1. Verify isolated v403 DB matches approved SHA-256 (cbf435d4...) and break down all
 *      237,265 alerted records on v403 by language & failing axis profile.
 *   2. Re-run Engine v1.23 evaluator (evaluateVerseIndependentSingletons) READ-ONLY on v403
 *      with identical guards, full reservation of word_mappings + word_mapping_strongs
 *      (incl. AR_SYNTACTIC real WMS), no crossing of outside neighbors, and witness index
 *      STRICTLY FROZEN on v403 (never using trial results as witnesses).
 *      (Also reports separate read-only counts for v1.22.1 coupled components & v1.20/v1.21.)
 *   3. Inspect the 109 rows modified in v1.23 that remained alerted on v403, by language,
 *      failing axis, alert cause, v1.19.2 Slice A/B eligibility, and Greek proper_noun count.
 *   4. Re-evaluate the previous 78 derived-morph candidates (from v1.22 inventory) AND scan
 *      all v403 alerted rows under v1.19.2 Slice A & B, deduplicating against the 109 rows,
 *      with alert reasons and source context for every candidate.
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
const { loadProtectedAdjudicatedVerses } = require('./protected_adjudicated_registry.cjs');
const { parseLocatorPositions } = require('./engine_v1_18_strict_monotonic_exact_triple.cjs');
const {
  evaluateRowSliceAMorph,
  evaluateRowSliceBLemma
} = require('./engine_v1_19_verified_link_morph_and_lemma.cjs');
const {
  evaluateVerseUniformShiftBlocks,
  buildOutsideVerseCleanWitnessIndex
} = require('./engine_v1_20_uniform_shift_blocks.cjs');
const { evaluateVerseVariableShiftBlocks } = require('./engine_v1_21_variable_shift_blocks.cjs');
const { evaluateVerseCoupledAtomicComponents } = require('./engine_v1_22_coupled_groups.cjs');
const { evaluateVerseIndependentSingletons } = require('./engine_v1_23_independent_singletons.cjs');

const ROOT = path.resolve(__dirname, '..');
const sqlitePath = getSqlitePath(ROOT);
const BASE_DB = path.join(ROOT, 'scratch/v403_approved_backup.db');
const EXPECTED_V403_SHA = 'cbf435d4167cbfeed0342c4e96dc3aefa5e8363084e6b4b1cef42ed9e0ad13ee';
const V403_STATUS = path.join(ROOT, 'scratch/v1_23_singletons_status.tsv');
const V123_DIFF = path.join(ROOT, 'scripts/engine_v1_23_frozen_diff.jsonl');
const V122_INV = path.join(ROOT, 'scripts/engine_v1_22_inventory_report.json');
const OUT_JSON = path.join(ROOT, 'scripts/engine_v1_24_inventory_report.json');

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

function loadStrongLexiconMap(dbPath) {
  const tmpSql = path.join(ROOT, 'scratch/_tmp_v124_lex.sql');
  const tmpOut = path.join(ROOT, 'scratch/_tmp_v124_lex.tsv');
  fs.writeFileSync(tmpSql, `.mode tabs\n.headers off\n.output ${tmpOut.replace(/\\/g, '/')}\nSELECT strongs_id, COALESCE(original_word,'') FROM strongs_entries;\n`, 'utf8');
  execFileSync(sqlitePath, [dbPath], { input: `.read ${tmpSql.replace(/\\/g, '/')}\n`, maxBuffer: 64 * 1024 * 1024 });
  const map = new Map();
  for (const l of fs.readFileSync(tmpOut, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const [id, ow] = l.split('\t');
    map.set(id, ow || '');
  }
  try { fs.unlinkSync(tmpSql); fs.unlinkSync(tmpOut); } catch (_) {}
  return map;
}

function main() {
  const t0 = Date.now();
  if (!fs.existsSync(BASE_DB)) throw new Error(`Missing approved v403 backup DB: ${BASE_DB}`);
  const dbSha = sha256File(BASE_DB);
  if (dbSha !== EXPECTED_V403_SHA) {
    throw new Error(`v403 DB SHA-256 mismatch: expected ${EXPECTED_V403_SHA}, got ${dbSha}`);
  }
  const dbBytes = fs.statSync(BASE_DB).size;
  if (!fs.existsSync(V403_STATUS)) throw new Error(`Missing v403 status TSV: ${V403_STATUS}`);

  // 1. Load frozen v403 4-axis status TSV
  const statusMap = new Map();
  let totalRows = 0, cleanRows = 0, alertedRows = 0;
  const alertedByLang = { hebrew: 0, aramaic: 0, greek: 0 };
  const alertedByAxisProfile = {};

  for (const l of fs.readFileSync(V403_STATUS, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const [id, ref, arWord, overall, lex, surf, morph, loc] = l.split('\t');
    const st = {
      overall: overall === '1',
      lexical: lex === '1',
      lemmaSurface: surf === '1',
      morphology: morph === '1',
      sourceLocator: loc === '1'
    };
    statusMap.set(id, st);
    totalRows++;
    if (st.overall) {
      cleanRows++;
    } else {
      alertedRows++;
      const [b, c, v] = ref.split('#')[0].split(':').map(Number);
      const lang = b >= 40 ? 'greek' : (isBiblicalAramaicVerse(b, c, v) ? 'aramaic' : 'hebrew');
      alertedByLang[lang]++;
      const failing = [];
      if (!st.lexical) failing.push('lex');
      if (!st.lemmaSurface) failing.push('surf');
      if (!st.morphology) failing.push('morph');
      if (!st.sourceLocator) failing.push('loc');
      const pk = failing.join('+');
      alertedByAxisProfile[pk] = (alertedByAxisProfile[pk] || 0) + 1;
    }
  }
  if (totalRows !== 434351 || cleanRows !== 197086) {
    throw new Error(`v403 status mismatch: total=${totalRows}, clean=${cleanRows}`);
  }

  // 2. Load frozen v403 outside-verse clean witness index (NEVER mutated!)
  const witnessIdx = buildOutsideVerseCleanWitnessIndex(BASE_DB, statusMap, sqlitePath, ROOT);
  const strongsLexicon = loadStrongLexiconMap(BASE_DB);
  const protectedSet = loadProtectedAdjudicatedVerses(ROOT);
  const sources = loadAllSources();

  // 3. Load all word_mappings and word_mapping_strongs from v403 DB (READ-ONLY)
  const tmpSql = path.join(ROOT, 'scratch/_tmp_v124_dump.sql');
  const tmpWm = path.join(ROOT, 'scratch/_tmp_v124_wm.tsv');
  const tmpWms = path.join(ROOT, 'scratch/_tmp_v124_wms.tsv');
  fs.writeFileSync(tmpSql,
    `.mode tabs\n.headers off\n.output ${tmpWm.replace(/\\/g, '/')}\n` +
    `SELECT wm.id, vr.book_id, vr.chapter_num, vr.verse_num, wm.ar_word_position, wm.ar_word, COALESCE(wm.orig_word_position,''), COALESCE(wm.strongs_id,''), COALESCE(wm.orig_word,''), COALESCE(wm.orig_surface,''), COALESCE(wm.orig_morphology,''), COALESCE(wm.morph_pos,''), COALESCE(wm.morph_stem,''), COALESCE(wm.morph_tense,''), COALESCE(wm.morph_voice,''), COALESCE(wm.morph_mood,''), COALESCE(wm.morph_person,''), COALESCE(wm.morph_number,''), COALESCE(wm.morph_gender,''), COALESCE(wm.morph_case,''), COALESCE(wm.verified_locator,''), COALESCE(wm.morph_source,''), COALESCE(wm.verified_source,''), COALESCE(wm.relation_type,'') FROM verses vr JOIN word_mappings wm ON wm.verse_id = vr.id ORDER BY vr.book_id, vr.chapter_num, vr.verse_num, wm.ar_word_position;\n` +
    `.output ${tmpWms.replace(/\\/g, '/')}\n` +
    `SELECT rowid, mapping_id, COALESCE(strongs_id,''), COALESCE(orig_word_position,''), COALESCE(link_role,''), COALESCE(link_order,1), COALESCE(orig_component,''), COALESCE(orig_morphology,'') FROM word_mapping_strongs ORDER BY mapping_id, link_order;\n`,
    'utf8'
  );
  execFileSync(sqlitePath, [BASE_DB], { input: `.read ${tmpSql.replace(/\\/g, '/')}\n`, maxBuffer: 64 * 1024 * 1024 });

  const wmsByMapping = new Map();
  for (const l of fs.readFileSync(tmpWms, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const [rid, mid, sid, opos, role, lord, comp, om] = l.split('\t');
    if (!wmsByMapping.has(mid)) wmsByMapping.set(mid, []);
    wmsByMapping.get(mid).push({
      id: parseInt(rid, 10),
      strongsId: sid,
      origPos: opos ? parseInt(opos, 10) : null,
      role,
      linkOrder: parseInt(lord, 10) || 1,
      origComponent: comp || null,
      origMorph: om || null
    });
  }

  const byVerse = new Map();
  const rowById = new Map();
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
      id, book, ch, vs, vk,
      arPos: parseInt(apS, 10), arWord,
      origPos: opS ? parseInt(opS, 10) : null,
      strongsId: sid || null, origWord: origWord || null, origSurface: origSurface || null, origMorph: origMorph || null,
      morphPos: morphPos || null, morphStem: morphStem || null, morphTense: morphTense || null,
      morphVoice: morphVoice || null, morphMood: morphMood || null, morphPerson: morphPerson || null,
      morphNumber: morphNumber || null, morphGender: morphGender || null, morphCase: morphCase || null,
      locator: locator || null, morphSource: morphSource || null, verifiedSource: verifiedSource || null, relType: relType || null,
      wms: wmsByMapping.get(id) || [],
      st: statusMap.get(id)
    };
    rowById.set(id, r);
    if (!byVerse.has(vk)) byVerse.set(vk, []);
    byVerse.get(vk).push(r);
  }
  try { fs.unlinkSync(tmpSql); fs.unlinkSync(tmpWm); fs.unlinkSync(tmpWms); } catch (_) {}

  // =========================================================================
  // TRACK 1: Re-run v1.23 evaluator READ-ONLY on v403 (plus diagnostic counts for v1.22.1 / v1.20 / v1.21)
  // =========================================================================
  const v123Reeval = {
    totalRows: 0,
    totalVerses: 0,
    byLang: {
      hebrew: { rows: 0, verses: 0 },
      aramaic: { rows: 0, verses: 0 },
      greek: { rows: 0, verses: 0 }
    },
    byDelta: {},
    rejectedTotal: 0,
    deferredReasons: {},
    acceptedExamples: { hebrew: [], greek: [], aramaic: [] },
    rejectedExamples: { hebrew: [], greek: [], aramaic: [] },
    allAcceptedIds: []
  };

  const otherRulesDiagnostic = {
    v122_1_coupled: { rows: 0, components: 0, verses: 0, byLang: { hebrew: 0, aramaic: 0, greek: 0 } },
    v120_1_uniform: { rows: 0, verses: 0 },
    v121_variable: { rows: 0, verses: 0 }
  };

  // Full v403 Slice A & B re-evaluation
  const sliceAAll = [];
  const sliceBAll = [];
  const sliceAByLang = { hebrew: 0, aramaic: 0, greek: 0 };
  const sliceBByLang = { hebrew: 0, aramaic: 0, greek: 0 };
  const sliceARejectReasons = {};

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
    const arText = rows.map(r => r.arWord).join(' ');
    const srcText = (tokens || []).map(t => `w${t.index}:${isGreek ? (t.surfaceClean || t.surface) : (t.text || t.surface)}`).join(' ');

    // Track 1: v1.23 independent singletons READ-ONLY
    const res23 = evaluateVerseIndependentSingletons({ book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx });
    for (const rej of res23.rejectedCandidates) {
      v123Reeval.rejectedTotal++;
      const bkt = rej.reason.split('(')[0];
      v123Reeval.deferredReasons[bkt] = (v123Reeval.deferredReasons[bkt] || 0) + 1;
      if (v123Reeval.rejectedExamples[lang].length < 4 && !v123Reeval.rejectedExamples[lang].some(e => e.reasonBucket === bkt)) {
        v123Reeval.rejectedExamples[lang].push({
          vk, lang, arPos: rej.row.arPos, arWord: rej.row.arWord,
          strongsId: rej.row.strongsId, origSurface: rej.row.origSurface, origMorph: rej.row.origMorph,
          fromPos: rej.row.origPos, toPos: rej.targetPos, delta: rej.delta,
          reasonBucket: bkt, reason: rej.reason, arVerseText: arText, sourceTokens: srcText
        });
      }
    }
    if (res23.moves.length > 0) {
      v123Reeval.totalVerses++;
      v123Reeval.totalRows += res23.moves.length;
      v123Reeval.byLang[lang].verses++;
      v123Reeval.byLang[lang].rows += res23.moves.length;
      for (const m of res23.moves) {
        v123Reeval.allAcceptedIds.push(m.id);
        const dk = m.delta > 0 ? `+${m.delta}` : `${m.delta}`;
        v123Reeval.byDelta[dk] = (v123Reeval.byDelta[dk] || 0) + 1;
      }
      if (v123Reeval.acceptedExamples[lang].length < 5) {
        v123Reeval.acceptedExamples[lang].push({
          vk, lang, arVerseText: arText, sourceTokens: srcText,
          moves: res23.moves.map(m => ({
            arPos: m.arPos, arWord: m.arWord, strongsId: m.strongsId,
            origSurface: m.origSurface, origMorph: m.origMorph,
            fromPos: m.fromPos, toPos: m.toPos, delta: m.delta, witnessCount: m.witnessCount
          }))
        });
      }
    }

    // Separate diagnostic: v1.22.1 coupled, v1.20.1 uniform, v1.21 variable
    const res22 = evaluateVerseCoupledAtomicComponents({ book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx });
    if (res22.coupledComponents.length > 0) {
      otherRulesDiagnostic.v122_1_coupled.verses++;
      otherRulesDiagnostic.v122_1_coupled.components += res22.coupledComponents.length;
      otherRulesDiagnostic.v122_1_coupled.rows += res22.moves.length;
      otherRulesDiagnostic.v122_1_coupled.byLang[lang] += res22.moves.length;
    }
    const res20 = evaluateVerseUniformShiftBlocks({ book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx });
    if (res20.moves.length > 0) {
      otherRulesDiagnostic.v120_1_uniform.verses++;
      otherRulesDiagnostic.v120_1_uniform.rows += res20.moves.length;
    }
    const res21 = evaluateVerseVariableShiftBlocks({ book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx });
    if (res21.moves.length > 0) {
      otherRulesDiagnostic.v121_variable.verses++;
      otherRulesDiagnostic.v121_variable.rows += res21.moves.length;
    }

    // Track 3: Full v403 Slice A & B scan (using v403 clean anchors & v403 witnessIdx)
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
      if (r.st.lexical && r.st.sourceLocator && r.st.lemmaSurface && !r.st.morphology) {
        const resA = evaluateRowSliceAMorph({ r, tok, tokens, lang, book, ch, vs, bhsCh, bhsVs, isProtected, isCompound, witnessIdx, verseCleanAnchors });
        if (resA.accepted) {
          sliceAByLang[lang]++;
          sliceAAll.push({
            id: r.id, vk, lang, arPos: r.arPos, arWord: r.arWord,
            strongsId: r.strongsId, origPos: r.origPos, origSurface: r.origSurface, origMorph: r.origMorph,
            sourceToken: tok ? (isGreek ? (tok.surfaceClean || tok.surface) : (tok.text || tok.surface)) : null,
            sourceMorph: tok ? tok.morph : null,
            changedFields: resA.changedFields, before: resA.before, after: resA.after,
            arVerseText: arText
          });
        } else {
          const rk = (resA.reason || 'UNKNOWN').split('(')[0];
          sliceARejectReasons[rk] = (sliceARejectReasons[rk] || 0) + 1;
        }
      } else if (r.st.lexical && r.st.sourceLocator && !r.st.lemmaSurface && r.st.morphology) {
        const resB = evaluateRowSliceBLemma({ r, tok, lang, book, ch, vs, bhsCh, bhsVs, isProtected, isCompound, witnessIdx, strongsLexicon, verseCleanAnchors });
        if (resB.accepted) {
          sliceBByLang[lang]++;
          sliceBAll.push({
            id: r.id, vk, lang, arPos: r.arPos, arWord: r.arWord,
            strongsId: r.strongsId, origPos: r.origPos, origSurface: r.origSurface, origMorph: r.origMorph,
            sourceToken: tok ? (isGreek ? (tok.surfaceClean || tok.surface) : (tok.text || tok.surface)) : null,
            before: resB.before, after: resB.after,
            arVerseText: arText
          });
        }
      }
    }
  }

  // =========================================================================
  // TRACK 2: Inspect the 109 rows modified in v1.23 that remained alerted on v403
  // =========================================================================
  const v123Diff = fs.readFileSync(V123_DIFF, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
  const sliceAMap = new Map(sliceAAll.map(x => [x.id, x]));
  const sliceBMap = new Map(sliceBAll.map(x => [x.id, x]));

  const remained109 = {
    total: 0,
    byLang: { hebrew: 0, aramaic: 0, greek: 0 },
    byFailingAxes: {},
    greekProperNounValidatorCount: 0,
    eligibleSliceACount: 0,
    eligibleSliceBCount: 0,
    sliceARejectionReasonsOn109: {},
    items: []
  };

  for (const d of v123Diff) {
    const r = rowById.get(d.id);
    if (!r || !r.st || r.st.overall) continue;
    remained109.total++;
    const isGreek = r.book >= 40;
    const lang = isGreek ? 'greek' : (isBiblicalAramaicVerse(r.book, r.ch, r.vs) ? 'aramaic' : 'hebrew');
    remained109.byLang[lang]++;
    const failing = [];
    if (!r.st.lexical) failing.push('lex');
    if (!r.st.lemmaSurface) failing.push('surf');
    if (!r.st.morphology) failing.push('morph');
    if (!r.st.sourceLocator) failing.push('loc');
    const fk = failing.join('+');
    remained109.byFailingAxes[fk] = (remained109.byFailingAxes[fk] || 0) + 1;

    const isGreekProperNounN = isGreek && r.morphPos === 'proper_noun' && r.origMorph && r.origMorph.startsWith('N-');
    if (isGreekProperNounN) remained109.greekProperNounValidatorCount++;

    const inSliceA = sliceAMap.has(r.id);
    const inSliceB = sliceBMap.has(r.id);
    if (inSliceA) remained109.eligibleSliceACount++;
    if (inSliceB) remained109.eligibleSliceBCount++;

    // Diagnose why non-eligible morph-only rows in 109 were rejected by Slice A
    let sliceADiagnosis = inSliceA ? 'ELIGIBLE_SLICE_A' : (inSliceB ? 'ELIGIBLE_SLICE_B' : 'OTHER_AXIS');
    if (!inSliceA && fk === 'morph') {
      if (isGreekProperNounN) {
        sliceADiagnosis = 'GREEK_PROPER_NOUN_ON_N_VALIDATOR_ISSUE';
      } else {
        const rows = byVerse.get(r.vk) || [];
        let bhsCh = r.ch, bhsVs = r.vs, tokens = null;
        if (isGreek) tokens = sources.sblByBook[r.book] ? sources.sblByBook[r.book].get(`${r.ch}:${r.vs}`) : null;
        else { [bhsCh, bhsVs] = getBhsChapterVerse(r.book, r.ch, r.vs); tokens = sources.oshbByBook[r.book] ? sources.oshbByBook[r.book].get(`${OT_BOOK_MAP[r.book]}.${bhsCh}.${bhsVs}`) : null; }
        const tok = (tokens || []).find(t => t.index === r.origPos) || null;
        const isCompound = !isGreek && tok && !!findOshbCompoundSpanAt(tokens, tok.index);
        const verseCleanAnchors = rows.filter(x => x.st && x.st.overall).map(x => {
          const p = getRealOutsidePositions(x);
          return p.length ? { id: x.id, arPos: x.arPos, minPos: p[0], maxPos: p[p.length - 1] } : null;
        }).filter(Boolean);
        const resA = evaluateRowSliceAMorph({ r, tok, tokens, lang, book: r.book, ch: r.ch, vs: r.vs, bhsCh, bhsVs, isProtected: protectedSet.has(r.vk), isCompound, witnessIdx, verseCleanAnchors });
        sliceADiagnosis = (resA.reason || 'UNKNOWN').split('(')[0];
      }
      remained109.sliceARejectionReasonsOn109[sliceADiagnosis] = (remained109.sliceARejectionReasonsOn109[sliceADiagnosis] || 0) + 1;
    }

    remained109.items.push({
      id: r.id, vk: r.vk, lang, arPos: r.arPos, arWord: r.arWord,
      strongsId: r.strongsId, origPos: r.origPos, origWord: r.origWord, origSurface: r.origSurface, origMorph: r.origMorph,
      morphPos: r.morphPos, failingAxes: fk, isGreekProperNounN, sliceADiagnosis,
      sliceAChangedFields: inSliceA ? sliceAMap.get(r.id).changedFields : null,
      sliceABefore: inSliceA ? sliceAMap.get(r.id).before : null,
      sliceAAfter: inSliceA ? sliceAMap.get(r.id).after : null
    });
  }

  // =========================================================================
  // TRACK 3: Re-evaluate the previous 78 derived-morph candidates from v1.22 on v403
  //          and deduplicate against the 109 rows!
  // =========================================================================
  const v122Inv = JSON.parse(fs.readFileSync(V122_INV, 'utf8'));
  const prev78Items = (v122Inv.part2_existingRulesReevalOnV401 && v122Inv.part2_existingRulesReevalOnV401.v119_sliceA_morph && v122Inv.part2_existingRulesReevalOnV401.v119_sliceA_morph.items) || [];
  const remained109Ids = new Set(remained109.items.map(x => x.id));

  const prev78Reeval = {
    previousCount: prev78Items.length,
    alreadyCleanOnV403: 0,
    stillEligibleSliceAOnV403: 0,
    deferredNowOnV403: 0,
    overlapWithRemained109: 0,
    byLangStillEligible: { hebrew: 0, aramaic: 0, greek: 0 },
    items: []
  };

  const prev78MatchedIds = new Set();
  for (const item of prev78Items) {
    const vRows = byVerse.get(item.vk) || [];
    const r = vRows.find(x => x.arPos === item.arPos && x.strongsId === item.strongsId);
    if (!r) continue;
    prev78MatchedIds.add(r.id);
    const isGreek = r.book >= 40;
    const lang = isGreek ? 'greek' : (isBiblicalAramaicVerse(r.book, r.ch, r.vs) ? 'aramaic' : 'hebrew');
    const in109 = remained109Ids.has(r.id);
    if (in109) prev78Reeval.overlapWithRemained109++;

    if (r.st && r.st.overall) {
      prev78Reeval.alreadyCleanOnV403++;
      prev78Reeval.items.push({ id: r.id, vk: r.vk, lang, arPos: r.arPos, arWord: r.arWord, statusOnV403: 'ALREADY_CLEAN', inRemained109: in109 });
    } else if (sliceAMap.has(r.id)) {
      prev78Reeval.stillEligibleSliceAOnV403++;
      prev78Reeval.byLangStillEligible[lang]++;
      const sa = sliceAMap.get(r.id);
      prev78Reeval.items.push({
        id: r.id, vk: r.vk, lang, arPos: r.arPos, arWord: r.arWord, strongsId: r.strongsId,
        origMorph: r.origMorph, statusOnV403: 'STILL_ELIGIBLE_SLICE_A', inRemained109: in109,
        changedFields: sa.changedFields, before: sa.before, after: sa.after
      });
    } else {
      prev78Reeval.deferredNowOnV403++;
      prev78Reeval.items.push({ id: r.id, vk: r.vk, lang, arPos: r.arPos, arWord: r.arWord, statusOnV403: 'DEFERRED_OR_AXIS_CHANGED', inRemained109: in109 });
    }
  }

  // Deduplicated union of eligible Slice A morph candidates across v403 (separating prev78 vs newly unlocked via 109 vs other newly unlocked)
  const sliceAFrom109 = sliceAAll.filter(x => remained109Ids.has(x.id));
  const sliceAFromPrev78Only = sliceAAll.filter(x => prev78MatchedIds.has(x.id) && !remained109Ids.has(x.id));
  const sliceANewOther = sliceAAll.filter(x => !prev78MatchedIds.has(x.id) && !remained109Ids.has(x.id));

  const report = {
    generatedAt: new Date().toISOString(),
    elapsedMs: Date.now() - t0,
    mode: 'READ_ONLY_INVENTORY_NO_DB_MUTATION',
    baselineV403: {
      dbPath: 'scratch/v403_approved_backup.db',
      dbSha256: dbSha,
      reassembledBytes: dbBytes,
      totalRecords: totalRows,
      cleanRecords: cleanRows,
      cleanPct: Number(((cleanRows / totalRows) * 100).toFixed(4)),
      alertedRecords: alertedRows,
      alertedByLang,
      alertedByAxisProfile,
      witnessIndexFrozenOnV403CleanRows: witnessIdx.cleanRowsIndexed
    },
    track1_v123ReevaluationOnV403: {
      totalRows: v123Reeval.totalRows,
      totalVerses: v123Reeval.totalVerses,
      byLang: v123Reeval.byLang,
      byDelta: v123Reeval.byDelta,
      rejectedTotal: v123Reeval.rejectedTotal,
      deferredReasons: v123Reeval.deferredReasons,
      acceptedExamples: v123Reeval.acceptedExamples,
      rejectedExamples: v123Reeval.rejectedExamples
    },
    otherExistingRulesDiagnosticOnV403: otherRulesDiagnostic,
    track2_remained109FromV123: {
      total: remained109.total,
      byLang: remained109.byLang,
      byFailingAxes: remained109.byFailingAxes,
      greekProperNounValidatorCount: remained109.greekProperNounValidatorCount,
      eligibleSliceACount: remained109.eligibleSliceACount,
      eligibleSliceBCount: remained109.eligibleSliceBCount,
      sliceARejectionReasonsOn109: remained109.sliceARejectionReasonsOn109,
      examplesEligibleSliceA: remained109.items.filter(x => x.sliceADiagnosis === 'ELIGIBLE_SLICE_A').slice(0, 10),
      examplesOtherRemained: remained109.items.filter(x => x.sliceADiagnosis !== 'ELIGIBLE_SLICE_A').slice(0, 10)
    },
    track3_derivedMorphReevaluationOnV403: {
      prev78Reevaluation: {
        previousCount: prev78Reeval.previousCount,
        alreadyCleanOnV403: prev78Reeval.alreadyCleanOnV403,
        stillEligibleSliceAOnV403: prev78Reeval.stillEligibleSliceAOnV403,
        deferredNowOnV403: prev78Reeval.deferredNowOnV403,
        overlapWithRemained109: prev78Reeval.overlapWithRemained109,
        byLangStillEligible: prev78Reeval.byLangStillEligible
      },
      deduplicatedV403SliceATotal: sliceAAll.length,
      deduplicatedV403SliceAByLang: sliceAByLang,
      breakdownOfV403SliceA: {
        fromPrev78Only: sliceAFromPrev78Only.length,
        fromRemained109: sliceAFrom109.length,
        newlyUnlockedOtherV403: sliceANewOther.length
      },
      deduplicatedV403SliceBTotal: sliceBAll.length,
      deduplicatedV403SliceBByLang: sliceBByLang,
      sliceARejectReasonsOnV403: sliceARejectReasons,
      sliceAExamples: {
        hebrew: sliceAAll.filter(x => x.lang === 'hebrew').slice(0, 5),
        greek: sliceAAll.filter(x => x.lang === 'greek').slice(0, 5),
        aramaic: sliceAAll.filter(x => x.lang === 'aramaic').slice(0, 5)
      },
      sliceBExamples: sliceBAll.slice(0, 5)
    }
  };

  fs.writeFileSync(OUT_JSON, JSON.stringify(report, null, 2), 'utf8');

  console.log('\n=== ENGINE v1.24 READ-ONLY INVENTORY ON v403 ===');
  console.log(`Baseline v403   : ${cleanRows}/${totalRows} (${report.baselineV403.cleanPct}%), alerted=${alertedRows}, SHA=${dbSha.slice(0, 12)}...`);
  console.log(`Track 1 (v1.23) : ${v123Reeval.totalRows} rows / ${v123Reeval.totalVerses} verses | byLang=${JSON.stringify(v123Reeval.byLang)}`);
  console.log(`Other rules diag: v1.22.1 coupled=${otherRulesDiagnostic.v122_1_coupled.rows} rows (${otherRulesDiagnostic.v122_1_coupled.components} comps), v1.20.1=${otherRulesDiagnostic.v120_1_uniform.rows}, v1.21=${otherRulesDiagnostic.v121_variable.rows}`);
  console.log(`Track 2 (109)   : total=${remained109.total}, byLang=${JSON.stringify(remained109.byLang)}, byAxes=${JSON.stringify(remained109.byFailingAxes)}, greekProperN=${remained109.greekProperNounValidatorCount}, sliceA=${remained109.eligibleSliceACount}, sliceB=${remained109.eligibleSliceBCount}`);
  console.log(`Track 3 (Morph) : prev78 -> stillEligible=${prev78Reeval.stillEligibleSliceAOnV403}, alreadyClean=${prev78Reeval.alreadyCleanOnV403}, deferred=${prev78Reeval.deferredNowOnV403}, overlap109=${prev78Reeval.overlapWithRemained109}`);
  console.log(`  Full v403 Slice A deduplicated: ${sliceAAll.length} (${JSON.stringify(sliceAByLang)}) [prev78Only=${sliceAFromPrev78Only.length}, from109=${sliceAFrom109.length}, otherNew=${sliceANewOther.length}]`);
  console.log(`  Full v403 Slice B deduplicated: ${sliceBAll.length} (${JSON.stringify(sliceBByLang)})`);
  console.log(`Elapsed         : ${report.elapsedMs}ms`);
}

main();
