/**
 * scripts/audit_v146_remaining_pareto.cjs
 *
 * Read-Only Full Pareto Analyzer for ALL 211,066 remaining alerted rows on
 * frozen Engine v1.45 (`10803a476351ea1d1c07973b7e8512ce76b991090f157290d4adfae7b3da19b1`).
 *
 * Outputs `scripts/engine_v1_46_pareto_report.json` with:
 *   1. Exact 4-axis failure bitmask distribution (single-axis vs multi-axis, by language).
 *   2. Mutually exclusive, collectively exhaustive root-cause partition (Top 20+ reasons summing to 211,066)
 *      with exact count, % of 211,066, language breakdown, fixability class, and 3 verse samples each.
 *   3. Grand Gap resolution (~165k+ beyond D1-D5 / Van Dyck / TR-SBLGNT).
 *   4. Quick Wins (>= 1,000 rows addressable by a single general deterministic rule with pa = 0).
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
  stripHebrewDiacritics,
  verifyHebrewStrongsAgainstLemma,
  greekStrongsMatchesLemma
} = require('./full_66_books_audit_helpers.cjs');
const { parseLocatorPositions } = require('./engine_v1_18_strict_monotonic_exact_triple.cjs');
const { VERIFIED_D4_GRK_V140 } = require('./engine_v1_40_consolidated_slices.cjs');
require('./ensure_scrivener_tr.cjs');

const ROOT = path.resolve(__dirname, '..');
const BASE_V145_DB = path.join(ROOT, 'scratch/isolated_v1_45_union.db');
const BASE_V145_STATUS = path.join(ROOT, 'scratch/v1_45_union_status.tsv');
const EXPECTED_V145_SHA = '10803a476351ea1d1c07973b7e8512ce76b991090f157290d4adfae7b3da19b1';
const OUT_JSON = path.join(ROOT, 'scripts/engine_v1_46_pareto_report.json');

function resolveSqliteBin() {
  const winLocal = path.join(ROOT, 'sqlite_dist/sqlite3.exe');
  if (fs.existsSync(winLocal)) return winLocal;
  return 'sqlite3';
}
function sha256File(p) { return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'); }
function normStrongs(s) {
  if (!s) return null;
  const m = String(s).trim().toUpperCase().match(/^([HG])0*(\d+)$/);
  return m ? `${m[1]}${parseInt(m[2], 10)}` : String(s).trim().toUpperCase();
}
function stripMatres(s) { return stripHebrewDiacritics(s || '').replace(/[וי]/g, ''); }
function foldGreekBase(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^α-ω]/g, '').replace(/ς/g, 'σ');
}
function tokStrongsMatch(tok, sNorm, isGreek) {
  if (isGreek) return greekStrongsMatchesLemma(sNorm, tok.lemma || '');
  return verifyHebrewStrongsAgainstLemma(sNorm, tok.lemma || tok.strongs || '');
}
function getRowClaimedPositions(r) {
  const s = new Set();
  if (r.origPos > 0) s.add(r.origPos);
  for (const w of (r.wms || [])) if (w.origPos > 0) s.add(w.origPos);
  if (r.locator) for (const p of parseLocatorPositions(r.locator)) if (p > 0) s.add(p);
  return [...s];
}

const CATEGORY_META = {
  SINGLE_AXIS_LOCATOR_ONLY: {
    fixability: 'FIXABLE_GENERAL_RULE',
    description: 'Row already passes lexical, lemmaSurface, and morphology, failing ONLY sourceLocator (e.g. non-canonical format, BHS versification offset, or missing locator).'
  },
  SINGLE_AXIS_MORPHOLOGY_ONLY_NULL: {
    fixability: 'FIXABLE_GENERAL_RULE',
    description: 'Row passes lexical, lemmaSurface, and sourceLocator, failing ONLY morphology because orig_morphology IS NULL.'
  },
  SINGLE_AXIS_MORPHOLOGY_ONLY_NONNULL: {
    fixability: 'STANDARD_STRICTNESS_OR_MULTI_MAPPING',
    description: 'Row passes lexical, lemmaSurface, and sourceLocator, failing ONLY morphology with a non-NULL orig_morphology (parser/tag mismatch or multi-morpheme strictness).'
  },
  SINGLE_AXIS_SURFACE_ONLY: {
    fixability: 'FIXABLE_GENERAL_RULE',
    description: 'Row passes lexical, morphology, and sourceLocator, failing ONLY lemmaSurface (cantillation/diacritic/bare-lemma vs inflected surface difference).'
  },
  SINGLE_AXIS_LEXICAL_ONLY: {
    fixability: 'STANDARD_STRICTNESS_OR_MULTI_MAPPING',
    description: 'Row passes lemmaSurface, morphology, and sourceLocator, failing ONLY lexical (Strong-to-lemma mapping strictness).'
  },
  VAN_DYCK_ADDITION_OR_AR_SYNTACTIC_ALERT: {
    fixability: 'TRANSLATION_OR_EDITION_DIVERGENCE',
    description: 'Arabic word has no Strongs ID (Van Dyck grammatical addition) or alerted ar_syntactic link.'
  },
  TR_VS_SBLGNT_EDITION_DIFF: {
    fixability: 'TRANSLATION_OR_EDITION_DIVERGENCE',
    description: 'Greek row anchored to Textus Receptus (TR: / morphgnt_tr) differing from SBLGNT.'
  },
  MULTI_STRONGS_COMPOUND_ROW: {
    fixability: 'STANDARD_STRICTNESS_OR_MULTI_MAPPING',
    description: 'Compound Arabic word with >= 2 word_mapping_strongs components (requires multi-component atomic alignment).'
  },
  EXACT_TRIPLE_SHIFTED_OCCUPIED_BY_ALERTED: {
    fixability: 'FIXABLE_GENERAL_RULE',
    description: 'Unique exact-triple match in verse at another position, blocked by an alerted occupant (resolvable by general chain/cycle/block solver).'
  },
  EXACT_TRIPLE_SHIFTED_OCCUPIED_BY_CLEAN: {
    fixability: 'STANDARD_STRICTNESS_OR_MULTI_MAPPING',
    description: 'Unique exact-triple match at a position already claimed by a clean row (shared source token / 2-to-1 Arabic split).'
  },
  EXACT_TRIPLE_SHIFTED_FREE_GUARDED: {
    fixability: 'FIXABLE_GENERAL_RULE',
    description: 'Unique exact-triple match at a free position, deferred by anchor-crossing, Vav-parity, or witness guard.'
  },
  EXACT_TRIPLE_REPEATED_IN_VERSE: {
    fixability: 'FIXABLE_GENERAL_RULE',
    description: 'Exact-triple matches >= 2 tokens in the verse (requires bipartite/monotonic multi-occurrence disambiguation).'
  },
  IN_PLACE_STRONGS_MATCH_NULL_MORPH: {
    fixability: 'FIXABLE_GENERAL_RULE',
    description: 'Row is already at the correct source position with matching Strongs, failing multi-axis because orig_morphology IS NULL and/or surface/locator differs.'
  },
  IN_PLACE_STRONGS_MATCH_NONNULL_MISMATCH: {
    fixability: 'FIXABLE_GENERAL_RULE',
    description: 'Row is already at the correct source position with matching Strongs and non-NULL morph, failing on surface+morph or surface+locator.'
  },
  SHIFTED_STRONGS_UNIQUE_H4480_OR_PREFIX_SURFACE: {
    fixability: 'FIXABLE_GENERAL_RULE',
    description: 'Unique Strongs match in verse where orig_surface is a bare lemma/prefix (e.g. H4480 מִן or uninflected lemma) vs prefixed/inflected OSHB/SBLGNT token.'
  },
  SHIFTED_STRONGS_UNIQUE_DIFF_SURFACE_OCCUPIED: {
    fixability: 'FIXABLE_GENERAL_RULE',
    description: 'Unique Strongs match in verse at an occupied position with bare/different orig_surface.'
  },
  SHIFTED_STRONGS_REPEATED_DIFF_SURFACE: {
    fixability: 'FIXABLE_GENERAL_RULE',
    description: 'Strongs matches >= 2 tokens in the verse with bare/different orig_surface (repeated lemma + surface normalization needed).'
  },
  LEMMA_ZERO_MATCH_D1_EXACT_SURFACE: {
    fixability: 'FIXABLE_GENERAL_RULE',
    description: 'Strongs absent from verse, but exact consonant surface matches an OSHB token (D1 Strongs-pair mismatch).'
  },
  LEMMA_ZERO_MATCH_D2_MATRES: {
    fixability: 'FIXABLE_GENERAL_RULE',
    description: 'Strongs absent from verse, but plene/defective matres-stripped surface matches an OSHB token (D2).'
  },
  LEMMA_ZERO_MATCH_D3_PREFIX_OR_D4_GREEK: {
    fixability: 'FIXABLE_GENERAL_RULE',
    description: 'Strongs absent from verse, matching via Hebrew prefix-stripped surface (D3) or verified Greek lemma variant (D4).'
  },
  LEMMA_ZERO_MATCH_D5_PARAPHRASE_OR_UNALIGNED: {
    fixability: 'TRANSLATION_OR_EDITION_DIVERGENCE',
    description: 'Strongs absent from verse with no exact, matres, or prefix surface match (translation paraphrase, Ketiv/Qere, or unaligned word).'
  },
  OTHER_MULTI_AXIS: {
    fixability: 'STANDARD_STRICTNESS_OR_MULTI_MAPPING',
    description: 'Remaining multi-axis alerted rows (e.g., manual_review, strongs_lexicon, missing source verse, or edge cases).'
  }
};

function main() {
  const t0 = Date.now();
  const sqlitePath = resolveSqliteBin();
  if (!fs.existsSync(BASE_V145_DB)) throw new Error(`Missing v1.45 base DB: ${BASE_V145_DB}`);
  const actualSha = sha256File(BASE_V145_DB);
  if (actualSha !== EXPECTED_V145_SHA) throw new Error(`SHA mismatch: expected ${EXPECTED_V145_SHA}, got ${actualSha}`);

  const { oshbByBook, sblByBook } = loadAllSources();

  const statusMap = new Map();
  let totalRows = 0, cleanRows = 0, alertedRows = 0;
  for (const l of fs.readFileSync(BASE_V145_STATUS, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const [id, , , ov, lex, surf, morph, loc] = l.split('\t');
    const st = { overall: ov === '1', lexical: lex === '1', lemmaSurface: surf === '1', morphology: morph === '1', sourceLocator: loc === '1' };
    statusMap.set(id, st);
    totalRows++;
    if (st.overall) cleanRows++; else alertedRows++;
  }

  const tmpSql = path.join(ROOT, 'scratch/_tmp_v146_pareto_dump.sql');
  const tmpWm = path.join(ROOT, 'scratch/_tmp_v146_pareto_wm.tsv');
  const tmpWms = path.join(ROOT, 'scratch/_tmp_v146_pareto_wms.tsv');
  fs.writeFileSync(tmpSql,
    `.mode tabs\n.headers off\n` +
    `.output ${tmpWm.replace(/\\/g, '/')}\n` +
    `SELECT wm.id, vr.book_id, vr.chapter_num, vr.verse_num, wm.ar_word_position, wm.ar_word, COALESCE(wm.orig_word_position,''), COALESCE(wm.strongs_id,''), COALESCE(wm.orig_word,''), COALESCE(wm.orig_surface,''), COALESCE(wm.orig_morphology,''), COALESCE(wm.verified_locator,''), COALESCE(wm.morph_source,''), COALESCE(wm.relation_type,'') FROM verses vr JOIN word_mappings wm ON wm.verse_id = vr.id ORDER BY vr.book_id, vr.chapter_num, vr.verse_num, wm.ar_word_position;\n` +
    `.output ${tmpWms.replace(/\\/g, '/')}\n` +
    `SELECT mapping_id, COALESCE(orig_word_position,''), COALESCE(link_role,'') FROM word_mapping_strongs ORDER BY mapping_id, link_order;\n`,
    'utf8'
  );
  execFileSync(sqlitePath, [BASE_V145_DB], { input: `.read ${tmpSql.replace(/\\/g, '/')}\n`, maxBuffer: 64 * 1024 * 1024 });

  const wmsByMap = new Map();
  for (const l of fs.readFileSync(tmpWms, 'utf8').replace(/\r/g, '').split('\n')) {
    if (!l.trim()) continue;
    const [mid, opos, role] = l.split('\t');
    if (!wmsByMap.has(mid)) wmsByMap.set(mid, []);
    wmsByMap.get(mid).push({ origPos: opos ? +opos : null, role: role || null });
  }
  const byVerse = new Map();
  for (const l of fs.readFileSync(tmpWm, 'utf8').replace(/\r/g, '').split('\n')) {
    if (!l.trim()) continue;
    const p = l.split('\t');
    const id = p[0], book = +p[1], ch = +p[2], vs = +p[3], vk = `${book}:${ch}:${vs}`;
    const r = {
      id, book, ch, vs, vk, arPos: +p[4], arWord: p[5], origPos: p[6] ? +p[6] : 0,
      strongsId: p[7] || null, origWord: p[8] || null, origSurface: p[9] || null, origMorph: p[10] || null,
      locator: p[11] || null, morphSource: p[12] || null, relType: p[13] || null,
      wms: wmsByMap.get(id) || [], st: statusMap.get(id) || { overall: false, lexical: false, lemmaSurface: false, morphology: false, sourceLocator: false }
    };
    if (!byVerse.has(vk)) byVerse.set(vk, []);
    byVerse.get(vk).push(r);
  }

  // 1. Axis bitmask distribution
  const bitmaskCounts = {};
  const singleAxisSummary = { total: 0, byLang: { hebrew: 0, aramaic: 0, greek: 0 }, byAxis: { lexical: 0, lemmaSurface: 0, morphology: 0, sourceLocator: 0 } };
  const multiAxisSummary = { total: 0, byLang: { hebrew: 0, aramaic: 0, greek: 0 }, byFailCount: { 2: 0, 3: 0, 4: 0 } };
  const alertedByLang = { hebrew: 0, aramaic: 0, greek: 0 };

  // 2. Structural partition buckets
  const catStats = {};
  const addCat = (cat, lang, sample) => {
    if (!catStats[cat]) {
      catStats[cat] = {
        category: cat,
        count: 0,
        byLang: { hebrew: 0, aramaic: 0, greek: 0 },
        fixability: (CATEGORY_META[cat] && CATEGORY_META[cat].fixability) || 'STANDARD_STRICTNESS_OR_MULTI_MAPPING',
        description: (CATEGORY_META[cat] && CATEGORY_META[cat].description) || cat,
        samples: []
      };
    }
    catStats[cat].count++;
    catStats[cat].byLang[lang]++;
    if (catStats[cat].samples.length < 3) catStats[cat].samples.push(sample);
  };

  for (const [vk, rows] of byVerse.entries()) {
    const { book, ch, vs } = rows[0];
    const isGreek = book >= 40;
    const lang = isGreek ? 'greek' : (isBiblicalAramaicVerse(book, ch, vs) ? 'aramaic' : 'hebrew');
    let tokens = null;
    if (isGreek) tokens = sblByBook[book] ? sblByBook[book].get(`${ch}:${vs}`) : null;
    else {
      const [bCh, bVs] = getBhsChapterVerse(book, ch, vs);
      tokens = oshbByBook[book] ? oshbByBook[book].get(`${OT_BOOK_MAP[book]}.${bCh}.${bVs}`) : null;
    }
    const tokList = (tokens || []).map((t, i) => ({ ...t, pos: t.pos || (i + 1) }));
    const claimantsByPos = new Map();
    for (const r of rows) {
      for (const p of getRowClaimedPositions(r)) {
        if (!claimantsByPos.has(p)) claimantsByPos.set(p, []);
        claimantsByPos.get(p).push(r);
      }
    }

    for (const r of rows) {
      if (r.st.overall) continue;
      alertedByLang[lang]++;

      const fails = [];
      if (!r.st.lexical) fails.push('L');
      if (!r.st.lemmaSurface) fails.push('S');
      if (!r.st.morphology) fails.push('M');
      if (!r.st.sourceLocator) fails.push('O');
      const mask = fails.length ? fails.join('+') : 'NONE';
      if (!bitmaskCounts[mask]) bitmaskCounts[mask] = { count: 0, byLang: { hebrew: 0, aramaic: 0, greek: 0 } };
      bitmaskCounts[mask].count++;
      bitmaskCounts[mask].byLang[lang]++;

      if (fails.length === 1) {
        singleAxisSummary.total++;
        singleAxisSummary.byLang[lang]++;
        if (mask === 'L') singleAxisSummary.byAxis.lexical++;
        else if (mask === 'S') singleAxisSummary.byAxis.lemmaSurface++;
        else if (mask === 'M') singleAxisSummary.byAxis.morphology++;
        else if (mask === 'O') singleAxisSummary.byAxis.sourceLocator++;
      } else {
        multiAxisSummary.total++;
        multiAxisSummary.byLang[lang]++;
        multiAxisSummary.byFailCount[fails.length] = (multiAxisSummary.byFailCount[fails.length] || 0) + 1;
      }

      const sample = {
        vk, arPos: r.arPos, arWord: r.arWord, strongsId: r.strongsId,
        origPos: r.origPos, origMorph: r.origMorph, locator: r.locator, failedAxes: mask
      };

      // Mutually exclusive, collectively exhaustive classification
      if (fails.length === 1) {
        if (mask === 'O') { addCat('SINGLE_AXIS_LOCATOR_ONLY', lang, sample); continue; }
        if (mask === 'M') { addCat(r.origMorph ? 'SINGLE_AXIS_MORPHOLOGY_ONLY_NONNULL' : 'SINGLE_AXIS_MORPHOLOGY_ONLY_NULL', lang, sample); continue; }
        if (mask === 'S') { addCat('SINGLE_AXIS_SURFACE_ONLY', lang, sample); continue; }
        if (mask === 'L') { addCat('SINGLE_AXIS_LEXICAL_ONLY', lang, sample); continue; }
      }

      if (!r.strongsId || r.relType === 'ar_syntactic') {
        addCat('VAN_DYCK_ADDITION_OR_AR_SYNTACTIC_ALERT', lang, sample);
        continue;
      }
      if (isGreek && (String(r.locator || '').startsWith('TR:') || r.morphSource === 'morphgnt_tr' || r.morphSource === 'scrivener_tr')) {
        addCat('TR_VS_SBLGNT_EDITION_DIFF', lang, sample);
        continue;
      }
      if (r.wms.length >= 2) {
        addCat('MULTI_STRONGS_COMPOUND_ROW', lang, sample);
        continue;
      }

      const sNorm = normStrongs(r.strongsId);
      const strHits = tokList.filter(t => tokStrongsMatch(t, sNorm, isGreek));

      if (strHits.length === 0) {
        if (!isGreek && r.origSurface) {
          const cons = stripHebrewDiacritics(r.origSurface);
          if (cons && tokList.some(t => stripHebrewDiacritics(t.text || t.surface || '') === cons)) {
            addCat('LEMMA_ZERO_MATCH_D1_EXACT_SURFACE', lang, sample); continue;
          }
          const mat = stripMatres(r.origSurface);
          if (mat.length >= 2 && tokList.some(t => stripMatres(t.text || t.surface || '') === mat)) {
            addCat('LEMMA_ZERO_MATCH_D2_MATRES', lang, sample); continue;
          }
          if (cons.length >= 3 && tokList.some(t => { const tc = stripHebrewDiacritics(t.text || t.surface || ''); return tc.length >= 3 && (tc.endsWith(cons) || cons.endsWith(tc)); })) {
            addCat('LEMMA_ZERO_MATCH_D3_PREFIX_OR_D4_GREEK', lang, sample); continue;
          }
        } else if (isGreek && r.origSurface && VERIFIED_D4_GRK_V140.has(sNorm)) {
          const vGrk = VERIFIED_D4_GRK_V140.get(sNorm);
          const gf = foldGreekBase(r.origSurface);
          if (gf && tokList.some(t => { const tf = foldGreekBase(t.surfaceClean || t.surface || t.text || ''); return tf && (tf === gf || tf + 'σ' === gf || gf + 'σ' === tf || tf + 'ν' === gf || gf + 'ν' === tf) && foldGreekBase(t.lemma || '') === vGrk.lemmaBase; })) {
            addCat('LEMMA_ZERO_MATCH_D3_PREFIX_OR_D4_GREEK', lang, sample); continue;
          }
        }
        addCat('LEMMA_ZERO_MATCH_D5_PARAPHRASE_OR_UNALIGNED', lang, sample);
        continue;
      }

      // Strongs matches at least 1 token in the verse!
      // Check if already in-place at a matching Strongs token
      const inPlaceTok = tokList.find(t => t.pos === r.origPos && tokStrongsMatch(t, sNorm, isGreek));
      if (inPlaceTok) {
        addCat(r.origMorph ? 'IN_PLACE_STRONGS_MATCH_NONNULL_MISMATCH' : 'IN_PLACE_STRONGS_MATCH_NULL_MORPH', lang, sample);
        continue;
      }

      // Check exact-triple match (Strongs + consonant/folded surface + compatible morph)
      const exactTripleHits = r.origSurface ? strHits.filter(t => {
        const surfMatch = isGreek
          ? foldGreekBase(t.surfaceClean || t.surface || t.text || '') === foldGreekBase(r.origSurface)
          : stripHebrewDiacritics(t.text || t.surface || '') === stripHebrewDiacritics(r.origSurface);
        return surfMatch && (!r.origMorph || t.morph === r.origMorph);
      }) : [];

      if (exactTripleHits.length === 1) {
        const tgt = exactTripleHits[0].pos;
        const occs = (claimantsByPos.get(tgt) || []).filter(o => o.id !== r.id);
        if (occs.length === 0) addCat('EXACT_TRIPLE_SHIFTED_FREE_GUARDED', lang, sample);
        else if (occs.some(o => o.st.overall)) addCat('EXACT_TRIPLE_SHIFTED_OCCUPIED_BY_CLEAN', lang, sample);
        else addCat('EXACT_TRIPLE_SHIFTED_OCCUPIED_BY_ALERTED', lang, sample);
        continue;
      }
      if (exactTripleHits.length > 1) {
        addCat('EXACT_TRIPLE_REPEATED_IN_VERSE', lang, sample);
        continue;
      }

      // Strongs matches elsewhere with different surface (e.g. bare lemma vs inflected/prefixed)
      if (strHits.length === 1) {
        const tgt = strHits[0].pos;
        const occs = (claimantsByPos.get(tgt) || []).filter(o => o.id !== r.id);
        if (occs.length === 0) addCat('SHIFTED_STRONGS_UNIQUE_H4480_OR_PREFIX_SURFACE', lang, sample);
        else addCat('SHIFTED_STRONGS_UNIQUE_DIFF_SURFACE_OCCUPIED', lang, sample);
        continue;
      }
      if (strHits.length > 1) {
        addCat('SHIFTED_STRONGS_REPEATED_DIFF_SURFACE', lang, sample);
        continue;
      }

      addCat('OTHER_MULTI_AXIS', lang, sample);
    }
  }

  const sortedCats = Object.values(catStats).sort((a, b) => b.count - a.count).map(c => ({
    ...c,
    pctOfAlerted: Number(((c.count / alertedRows) * 100).toFixed(4))
  }));
  const sumCats = sortedCats.reduce((s, c) => s + c.count, 0);
  if (sumCats !== alertedRows) throw new Error(`Partition sum mismatch: ${sumCats} != ${alertedRows}`);

  const fixabilityTotals = { FIXABLE_GENERAL_RULE: 0, STANDARD_STRICTNESS_OR_MULTI_MAPPING: 0, TRANSLATION_OR_EDITION_DIVERGENCE: 0 };
  for (const c of sortedCats) fixabilityTotals[c.fixability] = (fixabilityTotals[c.fixability] || 0) + c.count;

  const quickWinsForV147 = sortedCats
    .filter(c => c.fixability === 'FIXABLE_GENERAL_RULE' && c.count >= 1000)
    .map(c => ({
      category: c.category,
      count: c.count,
      pctOfAlerted: c.pctOfAlerted,
      byLang: c.byLang,
      description: c.description
    }));

  const sortedMasks = Object.fromEntries(
    Object.entries(bitmaskCounts).sort((a, b) => b[1].count - a[1].count).map(([k, v]) => [k, { ...v, pctOfAlerted: Number(((v.count / alertedRows) * 100).toFixed(4)) }])
  );

  const report = {
    engine: 'Engine v1.46 (Read-Only Pareto Analysis)',
    baseV145Commit: '73541485b89af4d4acb64774c095ea78b780ab16',
    baseV145DbSha256: actualSha,
    elapsedMs: Date.now() - t0,
    totals: {
      totalRows,
      cleanRows,
      alertedRows,
      cleanPct: Number(((cleanRows / totalRows) * 100).toFixed(4)),
      alertedByLang,
      partitionCheckSum: sumCats
    },
    axisBitmaskDistribution: {
      singleAxisSummary,
      multiAxisSummary,
      byBitmask: sortedMasks
    },
    top20Reasons: sortedCats.slice(0, 20),
    fullStructuralPartition: sortedCats,
    grandGapResolution: {
      totalAlerted: alertedRows,
      fixabilityTotals,
      fixabilityPctOfAlerted: {
        FIXABLE_GENERAL_RULE: Number(((fixabilityTotals.FIXABLE_GENERAL_RULE / alertedRows) * 100).toFixed(2)),
        STANDARD_STRICTNESS_OR_MULTI_MAPPING: Number(((fixabilityTotals.STANDARD_STRICTNESS_OR_MULTI_MAPPING / alertedRows) * 100).toFixed(2)),
        TRANSLATION_OR_EDITION_DIVERGENCE: Number(((fixabilityTotals.TRANSLATION_OR_EDITION_DIVERGENCE / alertedRows) * 100).toFixed(2))
      }
    },
    quickWinsForV147
  };

  fs.writeFileSync(OUT_JSON, JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.log(`\n=== ENGINE v1.46 FULL 211,066 PARETO REPORT COMPLETE (${report.elapsedMs}ms) ===`);
  console.log(`Total alerted: ${alertedRows} (checkSum=${sumCats}) | Single-axis: ${singleAxisSummary.total} | Multi-axis: ${multiAxisSummary.total}`);
  console.log(`Single-axis breakdown:`, JSON.stringify(singleAxisSummary.byAxis));
  console.log(`Fixability totals:`, JSON.stringify(fixabilityTotals));
  console.log('\nTop 15 Root-Cause Categories:');
  for (const c of sortedCats.slice(0, 15)) {
    console.log(`  ${String(c.count).padStart(7)} (${String(c.pctOfAlerted).padStart(6)}%) [${c.fixability.slice(0,7)}] ${c.category} | H:${c.byLang.hebrew} A:${c.byLang.aramaic} G:${c.byLang.greek}`);
  }
}

main();
