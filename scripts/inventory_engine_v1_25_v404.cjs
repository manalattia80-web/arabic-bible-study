/**
 * scripts/inventory_engine_v1_25_v404.cjs
 *
 * Strictly READ-ONLY Deep High-Impact Pattern Inventory on v404
 * (scratch/v404_approved_backup.db — SHA 7c5fdd06... — NEVER mutated!).
 *
 * Measures candidate counts & contextual samples across ALL THREE tracks:
 *   Track 1 (Positions):
 *     - P1: Newly unlocked coupled atomic components (v1.22.1) & singletons (v1.23+v1.24.1)
 *     - P2: Adjacent local order inversions (|arPos2 - arPos1| == 1, exact-triple unique, no outside crossing)
 *     - P3: Unique (strongs_id + exact normalized orig_surface) onto free monotonic target (when orig_morphology drifted/empty)
 *     - P4: Non-monotonic exact-triple singletons onto completely FREE target (crossing 1 vs >1 neighbor)
 *     - P5: Unique (strongs_id + exact orig_morphology) onto free monotonic target (when orig_surface drifted)
 *     - P6: General non-monotonic closed exact-triple swaps/chains of size 2..4 (no outside occupancy, pre-guard competing claims)
 *   Track 2 (Derived Morph — all lex=1,surf=1,loc=1,morph=0 rows on v404):
 *     - Exact rejection breakdown + M1 (r.origMorph===tok.morph, wms.orig_morphology empty/drifted)
 *   Track 3 (Canonical Lemma — all lex=1,morph=1,loc=1,surf=0 rows on v404):
 *     - Exact rejection breakdown + L1 (r.origSurface===tok.surface, wms.orig_component empty/drifted)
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
const { validateOldLocatorIdentity, parseLocatorPositions } = require('./engine_v1_18_strict_monotonic_exact_triple.cjs');
const { evaluateRowSliceAMorph, evaluateRowSliceBLemma } = require('./engine_v1_19_verified_link_morph_and_lemma.cjs');
const { buildOutsideVerseCleanWitnessIndex, checkV120ContextualGuards } = require('./engine_v1_20_uniform_shift_blocks.cjs');
const { evaluateVerseCoupledAtomicComponents } = require('./engine_v1_22_coupled_groups.cjs');
const { evaluateVerseIndependentSingletons } = require('./engine_v1_23_independent_singletons.cjs');

const ROOT = path.resolve(__dirname, '..');
const sqlitePath = getSqlitePath(ROOT);
const BASE_DB = path.join(ROOT, 'scratch/v404_approved_backup.db');
const EXPECTED_V404_SHA = '7c5fdd0653daeb9c66d0abf9993002a1ba1af1dea2335377ee6ad07888ed6b88';
const V404_STATUS = path.join(ROOT, 'scratch/v1_24_union_status.tsv');
const OUT_JSON = path.join(ROOT, 'scripts/engine_v1_25_inventory_report.json');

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

function main() {
  const t0 = Date.now();
  const dbSha = sha256File(BASE_DB);
  if (dbSha !== EXPECTED_V404_SHA) throw new Error(`v404 DB SHA mismatch: ${dbSha}`);

  const statusMap = new Map();
  let totalRows = 0, cleanRows = 0, alertedRows = 0;
  const alertedByLang = { hebrew: 0, aramaic: 0, greek: 0 };
  const alertedByAxes = {};
  for (const l of fs.readFileSync(V404_STATUS, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const [id, ref, arWord, overall, lex, surf, morph, loc] = l.split('\t');
    const st = { overall: overall === '1', lexical: lex === '1', lemmaSurface: surf === '1', morphology: morph === '1', sourceLocator: loc === '1' };
    statusMap.set(id, st);
    totalRows++;
    if (st.overall) cleanRows++;
    else {
      alertedRows++;
      const [b, c, v] = ref.split('#')[0].split(':').map(Number);
      const lang = b >= 40 ? 'greek' : (isBiblicalAramaicVerse(b, c, v) ? 'aramaic' : 'hebrew');
      alertedByLang[lang]++;
      const ax = `${st.lexical?1:0}${st.lemmaSurface?1:0}${st.morphology?1:0}${st.sourceLocator?1:0}`;
      alertedByAxes[ax] = (alertedByAxes[ax] || 0) + 1;
    }
  }
  if (totalRows !== 434351 || cleanRows !== 197355) throw new Error(`v404 status mismatch: ${cleanRows}/${totalRows}`);

  const witnessIdx = buildOutsideVerseCleanWitnessIndex(BASE_DB, statusMap, sqlitePath, ROOT);
  const protectedSet = loadProtectedAdjudicatedVerses(ROOT);
  const sources = loadAllSources();

  const tmpSql = path.join(ROOT, 'scratch/_tmp_v125_inv.sql');
  const tmpWm = path.join(ROOT, 'scratch/_tmp_v125_wm.tsv');
  const tmpWms = path.join(ROOT, 'scratch/_tmp_v125_wms.tsv');
  const tmpStr = path.join(ROOT, 'scratch/_tmp_v125_str.tsv');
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

  const posPatterns = {
    P1_v123_singletons: { rows: 0, verses: 0 },
    P1b_v122_coupled: { rows: 0, comps: 0, verses: 0 },
    P2_adjacent_exact_triple_swap: { pairs: 0, rows: 0, byLang: { hebrew: 0, aramaic: 0, greek: 0 }, samples: [] },
    P3_unique_strongs_surface_free_mono: { rows: 0, byLang: { hebrew: 0, aramaic: 0, greek: 0 }, samples: [] },
    P4_non_mono_exact_triple_free_target: {
      total: 0, cross1: 0, cross2Plus: 0, cross1AlertedOnly: 0, cross1Clean: 0,
      byLang: { hebrew: 0, aramaic: 0, greek: 0 }, samplesCross1: []
    },
    P5_unique_strongs_morph_free_mono: { rows: 0, byLang: { hebrew: 0, aramaic: 0, greek: 0 }, samples: [] }
  };

  const morphDiag = {
    totalMorphOnly: 0,
    byLang: { hebrew: 0, aramaic: 0, greek: 0 },
    rejectReasons: {},
    wmsMorphEmptyOrMismatchWithExactOrigMorph: { total: 0, byLang: { hebrew: 0, aramaic: 0, greek: 0 }, samples: [] },
    greekProperNounOnN: 0,
    origMorphEmptyWithExactSurface: 0
  };

  const lemmaDiag = {
    totalSurfOnly: 0,
    byLang: { hebrew: 0, aramaic: 0, greek: 0 },
    rejectReasons: {},
    wmsSurfEmptyOrMismatchWithExactOrigSurf: { total: 0, byLang: { hebrew: 0, aramaic: 0, greek: 0 }, samples: [] }
  };

  for (const [vk, rows] of byVerse.entries()) {
    const [book, ch, vs] = vk.split(':').map(Number);
    const isGreek = book >= 40;
    const lang = isGreek ? 'greek' : (isBiblicalAramaicVerse(book, ch, vs) ? 'aramaic' : 'hebrew');
    let bhsCh = ch, bhsVs = vs, tokens = null;
    if (isGreek) tokens = sources.sblByBook[book] ? sources.sblByBook[book].get(`${ch}:${vs}`) : null;
    else { [bhsCh, bhsVs] = getBhsChapterVerse(book, ch, vs); tokens = sources.oshbByBook[book] ? sources.oshbByBook[book].get(`${OT_BOOK_MAP[book]}.${bhsCh}.${bhsVs}`) : null; }
    const isProtected = protectedSet.has(vk);
    if (isProtected || !tokens || tokens.length === 0) continue;

    // P1
    const r23 = evaluateVerseIndependentSingletons({ book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx });
    if (r23.moves.length > 0) { posPatterns.P1_v123_singletons.rows += r23.moves.length; posPatterns.P1_v123_singletons.verses++; }
    const r22 = evaluateVerseCoupledAtomicComponents({ book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx });
    if (r22.coupledComponents.length > 0) {
      posPatterns.P1b_v122_coupled.rows += r22.moves.length;
      posPatterns.P1b_v122_coupled.comps += r22.coupledComponents.length;
      posPatterns.P1b_v122_coupled.verses++;
    }

    const expectedEditionPrefix = isGreek ? 'SBLGNT:' : 'OSHB:';
    const expectedMorphSource = isGreek ? 'morphgnt_sblgnt' : 'oshb_wlc';
    const normSurf = (s) => isGreek ? normGreekWord(s || '') : canonHebSurface(s || '');

    const rowPosList = rows.map(r => {
      const posArr = getRealOutsidePositions(r);
      return { id: r.id, arPos: r.arPos, posArr, minPos: posArr.length ? posArr[0] : null, maxPos: posArr.length ? posArr[posArr.length - 1] : null, isClean: !!(r.st && r.st.overall) };
    });

    const nonSynt = rows.filter(r => !(r.morphPos === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC')))).sort((a, b) => a.arPos - b.arPos);

    // Pre-collect exact-triple matches & competing claims
    const exactMatchByRowId = new Map();
    const exactClaimCount = new Map();
    const ssClaimCount = new Map();
    const smClaimCount = new Map();
    const ssMatchByRowId = new Map();
    const smMatchByRowId = new Map();

    for (const r of nonSynt) {
      if (r.st && r.st.overall) continue;
      if ((r.locator && r.locator.startsWith('TR:')) || r.morphSource === 'morphgnt_tr' || r.verifiedSource === 'morphgnt_tr') continue;
      if ((r.morphSource && r.morphSource !== expectedMorphSource) || (r.verifiedSource && r.verifiedSource !== expectedMorphSource)) continue;
      if (r.locator && !r.locator.startsWith(expectedEditionPrefix) && /^(OSHB|SBLGNT|TR):/.test(r.locator)) continue;
      if (r.relType === 'compound_phrase') continue;
      const wms = r.wms || [];
      if (wms.length !== 1 || wms[0].role !== 'primary' || wms[0].strongsId !== r.strongsId) continue;
      if (validateOldLocatorIdentity(r, { book, ch, vs, bhsCh, bhsVs, isGreek })) continue;
      if (!r.strongsId) continue;

      const ns = r.origSurface ? normSurf(r.origSurface) : null;
      const mExact = [], mSS = [], mSM = [];
      for (const t of tokens) {
        if (!isGreek && findOshbCompoundSpanAt(tokens, t.index)) continue;
        const lexOk = isGreek ? (t.lemma && greekStrongsMatchesLemma(r.strongsId, t.lemma)) : (t.lemma && verifyHebrewStrongsAgainstLemma(r.strongsId, t.lemma, r.origMorph || t.morph));
        if (!lexOk) continue;
        const tSurf = isGreek ? normSurf(t.surfaceClean || t.surfaceNorm || t.surfacePunct || t.surface || '') : normSurf(t.text || t.surface || '');
        const surfOk = ns && tSurf === ns;
        const morphOk = r.origMorph && (t.morph || '') === r.origMorph;
        if (surfOk && morphOk) mExact.push(t);
        if (surfOk) mSS.push(t);
        if (morphOk) mSM.push(t);
      }
      if (mExact.length === 1) {
        exactMatchByRowId.set(r.id, mExact[0]);
        exactClaimCount.set(mExact[0].index, (exactClaimCount.get(mExact[0].index) || 0) + 1);
      }
      if (mExact.length === 0 && mSS.length === 1) {
        ssMatchByRowId.set(r.id, mSS[0]);
        ssClaimCount.set(mSS[0].index, (ssClaimCount.get(mSS[0].index) || 0) + 1);
      }
      if (mExact.length === 0 && mSM.length === 1) {
        smMatchByRowId.set(r.id, mSM[0]);
        smClaimCount.set(mSM[0].index, (smClaimCount.get(mSM[0].index) || 0) + 1);
      }
    }

    // P4: Non-monotonic exact-triple singletons onto FREE target
    for (const [rid, targetTok] of exactMatchByRowId.entries()) {
      if (exactClaimCount.get(targetTok.index) > 1) continue;
      const r = nonSynt.find(x => x.id === rid);
      if (targetTok.index === r.origPos) continue;
      let occ = false, crossClean = 0, crossAlerted = 0;
      for (const o of rowPosList) {
        if (o.id === r.id || o.posArr.length === 0) continue;
        if (o.posArr.includes(targetTok.index)) { occ = true; break; }
        if ((o.arPos < r.arPos && o.maxPos >= targetTok.index) || (o.arPos > r.arPos && o.minPos <= targetTok.index)) {
          if (o.isClean) crossClean++; else crossAlerted++;
        }
      }
      if (occ || (crossClean + crossAlerted === 0)) continue;
      const g = checkV120ContextualGuards(r, targetTok, lang, vk, witnessIdx);
      if (!g.ok) continue;
      posPatterns.P4_non_mono_exact_triple_free_target.total++;
      posPatterns.P4_non_mono_exact_triple_free_target.byLang[lang]++;
      if (crossClean + crossAlerted === 1) {
        posPatterns.P4_non_mono_exact_triple_free_target.cross1++;
        if (crossClean === 0) posPatterns.P4_non_mono_exact_triple_free_target.cross1AlertedOnly++;
        else posPatterns.P4_non_mono_exact_triple_free_target.cross1Clean++;
        if (posPatterns.P4_non_mono_exact_triple_free_target.samplesCross1.length < 8) {
          posPatterns.P4_non_mono_exact_triple_free_target.samplesCross1.push({
            vk, lang, arPos: r.arPos, arWord: r.arWord, strongsId: r.strongsId,
            fromPos: r.origPos, toPos: targetTok.index, crossClean, crossAlerted,
            arVerseText: rows.map(x => x.arWord).join(' ')
          });
        }
      } else {
        posPatterns.P4_non_mono_exact_triple_free_target.cross2Plus++;
      }
    }

    // P2: Adjacent exact-triple local swap (#i, #i+1 in nonSynt where target(i) > target(i+1), no outside collision/crossing)
    for (let i = 0; i + 1 < nonSynt.length; i++) {
      const a = nonSynt[i], b = nonSynt[i + 1];
      const ta = exactMatchByRowId.get(a.id), tb = exactMatchByRowId.get(b.id);
      if (!ta || !tb) continue;
      if (exactClaimCount.get(ta.index) > 1 || exactClaimCount.get(tb.index) > 1) continue;
      if (ta.index <= tb.index) continue; // only strict inversions
      if (ta.index === a.origPos && tb.index === b.origPos) continue;
      const pairIds = new Set([a.id, b.id]);
      let bad = false;
      for (const o of rowPosList) {
        if (pairIds.has(o.id) || o.posArr.length === 0) continue;
        if (o.posArr.includes(ta.index) || o.posArr.includes(tb.index)) { bad = true; break; }
        const minT = tb.index, maxT = ta.index;
        if (o.arPos < a.arPos && o.maxPos >= minT) { bad = true; break; }
        if (o.arPos > b.arPos && o.minPos <= maxT) { bad = true; break; }
      }
      if (bad) continue;
      const ga = checkV120ContextualGuards(a, ta, lang, vk, witnessIdx);
      const gb = checkV120ContextualGuards(b, tb, lang, vk, witnessIdx);
      if (!ga.ok || !gb.ok) continue;
      posPatterns.P2_adjacent_exact_triple_swap.pairs++;
      posPatterns.P2_adjacent_exact_triple_swap.rows += 2;
      posPatterns.P2_adjacent_exact_triple_swap.byLang[lang] += 2;
      if (posPatterns.P2_adjacent_exact_triple_swap.samples.length < 8) {
        posPatterns.P2_adjacent_exact_triple_swap.samples.push({
          vk, lang,
          a: { arPos: a.arPos, arWord: a.arWord, strongsId: a.strongsId, from: a.origPos, to: ta.index },
          b: { arPos: b.arPos, arWord: b.arWord, strongsId: b.strongsId, from: b.origPos, to: tb.index },
          arVerseText: rows.map(x => x.arWord).join(' ')
        });
      }
    }

    // P3: Unique (strongs + surface) onto free monotonic target
    for (const [rid, targetTok] of ssMatchByRowId.entries()) {
      if (ssClaimCount.get(targetTok.index) > 1) continue;
      const r = nonSynt.find(x => x.id === rid);
      if (targetTok.index === r.origPos) continue;
      let bad = false;
      for (const o of rowPosList) {
        if (o.id === r.id || o.posArr.length === 0) continue;
        if (o.posArr.includes(targetTok.index)) { bad = true; break; }
        if ((o.arPos < r.arPos && o.maxPos >= targetTok.index) || (o.arPos > r.arPos && o.minPos <= targetTok.index)) { bad = true; break; }
      }
      if (bad) continue;
      const g = checkV120ContextualGuards(r, targetTok, lang, vk, witnessIdx);
      if (!g.ok) continue;
      posPatterns.P3_unique_strongs_surface_free_mono.rows++;
      posPatterns.P3_unique_strongs_surface_free_mono.byLang[lang]++;
      if (posPatterns.P3_unique_strongs_surface_free_mono.samples.length < 8) {
        posPatterns.P3_unique_strongs_surface_free_mono.samples.push({
          vk, lang, arPos: r.arPos, arWord: r.arWord, strongsId: r.strongsId,
          origMorph: r.origMorph, tokMorph: targetTok.morph, from: r.origPos, to: targetTok.index
        });
      }
    }

    // P5: Unique (strongs + morph) onto free monotonic target
    for (const [rid, targetTok] of smMatchByRowId.entries()) {
      if (smClaimCount.get(targetTok.index) > 1) continue;
      const r = nonSynt.find(x => x.id === rid);
      if (targetTok.index === r.origPos) continue;
      let bad = false;
      for (const o of rowPosList) {
        if (o.id === r.id || o.posArr.length === 0) continue;
        if (o.posArr.includes(targetTok.index)) { bad = true; break; }
        if ((o.arPos < r.arPos && o.maxPos >= targetTok.index) || (o.arPos > r.arPos && o.minPos <= targetTok.index)) { bad = true; break; }
      }
      if (bad) continue;
      const g = checkV120ContextualGuards(r, targetTok, lang, vk, witnessIdx);
      if (!g.ok) continue;
      posPatterns.P5_unique_strongs_morph_free_mono.rows++;
      posPatterns.P5_unique_strongs_morph_free_mono.byLang[lang]++;
      if (posPatterns.P5_unique_strongs_morph_free_mono.samples.length < 8) {
        posPatterns.P5_unique_strongs_morph_free_mono.samples.push({
          vk, lang, arPos: r.arPos, arWord: r.arWord, strongsId: r.strongsId,
          origSurf: r.origSurface, tokSurf: isGreek ? targetTok.surfaceClean : targetTok.text, from: r.origPos, to: targetTok.index
        });
      }
    }

    // Track 2 & Track 3 diagnostics
    const verseCleanAnchors = rows.filter(x => x.st && x.st.overall).map(x => {
      const p = getRealOutsidePositions(x);
      return p.length ? { id: x.id, arPos: x.arPos, minPos: p[0], maxPos: p[p.length - 1] } : null;
    }).filter(Boolean);
    const tokByIdx = new Map(tokens.map(t => [t.index, t]));

    for (const r of rows) {
      if (!r.st || r.st.overall) continue;
      const tok = r.origPos ? tokByIdx.get(r.origPos) : null;
      const isCompound = !isGreek && tok && !!findOshbCompoundSpanAt(tokens, tok.index);
      if (r.st.lexical && r.st.lemmaSurface && r.st.sourceLocator && !r.st.morphology) {
        morphDiag.totalMorphOnly++;
        morphDiag.byLang[lang]++;
        if (isGreek && r.morphPos === 'proper_noun' && r.origMorph && r.origMorph.startsWith('N-')) morphDiag.greekProperNounOnN++;
        if (!r.origMorph) morphDiag.origMorphEmptyWithExactSurface++;
        const resA = evaluateRowSliceAMorph({ r, tok, tokens, lang, book, ch, vs, bhsCh, bhsVs, isProtected, isCompound, witnessIdx, verseCleanAnchors });
        const rk = resA.accepted ? 'ACCEPTED' : (resA.reason || 'UNKNOWN').split('(')[0];
        morphDiag.rejectReasons[rk] = (morphDiag.rejectReasons[rk] || 0) + 1;
        if (rk === 'DEFERRED_WMS_MORPH_LOCKED_MISMATCH' && tok && r.origMorph === tok.morph) {
          morphDiag.wmsMorphEmptyOrMismatchWithExactOrigMorph.total++;
          morphDiag.wmsMorphEmptyOrMismatchWithExactOrigMorph.byLang[lang]++;
          if (morphDiag.wmsMorphEmptyOrMismatchWithExactOrigMorph.samples.length < 5) {
            morphDiag.wmsMorphEmptyOrMismatchWithExactOrigMorph.samples.push({
              vk, lang, arPos: r.arPos, arWord: r.arWord, strongsId: r.strongsId,
              origMorph: r.origMorph, wmsMorph: r.wms[0] ? r.wms[0].origMorph : null
            });
          }
        }
      } else if (r.st.lexical && r.st.morphology && r.st.sourceLocator && !r.st.lemmaSurface) {
        lemmaDiag.totalSurfOnly++;
        lemmaDiag.byLang[lang]++;
        const resB = evaluateRowSliceBLemma({ r, tok, lang, book, ch, vs, bhsCh, bhsVs, isProtected, isCompound, witnessIdx, strongsLexicon, verseCleanAnchors });
        const rk = resB.accepted ? 'ACCEPTED' : (resB.reason || 'UNKNOWN').split('(')[0];
        lemmaDiag.rejectReasons[rk] = (lemmaDiag.rejectReasons[rk] || 0) + 1;
        if (rk === 'DEFERRED_WMS_SURFACE_LOCKED_MISMATCH') {
          lemmaDiag.wmsSurfEmptyOrMismatchWithExactOrigSurf.total++;
          lemmaDiag.wmsSurfEmptyOrMismatchWithExactOrigSurf.byLang[lang]++;
          if (lemmaDiag.wmsSurfEmptyOrMismatchWithExactOrigSurf.samples.length < 5) {
            lemmaDiag.wmsSurfEmptyOrMismatchWithExactOrigSurf.samples.push({
              vk, lang, arPos: r.arPos, arWord: r.arWord, strongsId: r.strongsId,
              origSurface: r.origSurface, wmsComp: r.wms[0] ? r.wms[0].origComponent : null
            });
          }
        }
      }
    }
  }

  const report = {
    generatedAt: new Date().toISOString(),
    elapsedMs: Date.now() - t0,
    baselineV404: { dbSha256: dbSha, totalRows, cleanRows, alertedRows, alertedByLang, alertedByAxes },
    posPatterns,
    morphDiag,
    lemmaDiag
  };
  fs.writeFileSync(OUT_JSON, JSON.stringify(report, null, 2), 'utf8');

  console.log('\n=== ENGINE v1.25 DEEP HIGH-IMPACT INVENTORY ON v404 ===');
  console.log(`Baseline v404 : ${cleanRows}/${totalRows} (${(cleanRows/totalRows*100).toFixed(4)}%), alerted=${alertedRows}`);
  console.log('--- TRACK 1: POSITION PATTERNS ---');
  console.log(`  P1  v1.23 singletons re-eval        : ${posPatterns.P1_v123_singletons.rows} rows / ${posPatterns.P1_v123_singletons.verses} verses`);
  console.log(`  P1b v1.22.1 coupled re-eval         : ${posPatterns.P1b_v122_coupled.rows} rows (${posPatterns.P1b_v122_coupled.comps} comps)`);
  console.log(`  P2  Adjacent exact-triple swap      : ${posPatterns.P2_adjacent_exact_triple_swap.rows} rows (${posPatterns.P2_adjacent_exact_triple_swap.pairs} pairs) | ${JSON.stringify(posPatterns.P2_adjacent_exact_triple_swap.byLang)}`);
  console.log(`  P3  Unique (Strongs+Surf) free mono : ${posPatterns.P3_unique_strongs_surface_free_mono.rows} rows | ${JSON.stringify(posPatterns.P3_unique_strongs_surface_free_mono.byLang)}`);
  console.log(`  P4  Non-mono exact-triple free targ : total=${posPatterns.P4_non_mono_exact_triple_free_target.total} (cross1=${posPatterns.P4_non_mono_exact_triple_free_target.cross1} [alertedOnly=${posPatterns.P4_non_mono_exact_triple_free_target.cross1AlertedOnly}, clean=${posPatterns.P4_non_mono_exact_triple_free_target.cross1Clean}], cross2+=${posPatterns.P4_non_mono_exact_triple_free_target.cross2Plus}) | ${JSON.stringify(posPatterns.P4_non_mono_exact_triple_free_target.byLang)}`);
  console.log(`  P5  Unique (Strongs+Morph) free mono: ${posPatterns.P5_unique_strongs_morph_free_mono.rows} rows | ${JSON.stringify(posPatterns.P5_unique_strongs_morph_free_mono.byLang)}`);
  console.log('--- TRACK 2: DERIVED MORPH (morph-only) ---');
  console.log(`  Total morph-only=${morphDiag.totalMorphOnly} (${JSON.stringify(morphDiag.byLang)}), greekProperN=${morphDiag.greekProperNounOnN}`);
  console.log(`  Reasons=${JSON.stringify(morphDiag.rejectReasons)}`);
  console.log(`  M1 (wmsMorph mismatch while origMorph==tok): ${morphDiag.wmsMorphEmptyOrMismatchWithExactOrigMorph.total}`);
  console.log('--- TRACK 3: CANONICAL LEMMA (surf-only) ---');
  console.log(`  Total surf-only=${lemmaDiag.totalSurfOnly} (${JSON.stringify(lemmaDiag.byLang)})`);
  console.log(`  Reasons=${JSON.stringify(lemmaDiag.rejectReasons)}`);
  console.log(`  L1 (wmsSurf mismatch while origSurf==tok): ${lemmaDiag.wmsSurfEmptyOrMismatchWithExactOrigSurf.total}`);
  console.log(`Elapsed: ${report.elapsedMs}ms`);
}

main();
