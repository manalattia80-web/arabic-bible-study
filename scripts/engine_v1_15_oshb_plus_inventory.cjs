/**
 * scripts/engine_v1_15_oshb_plus_inventory.cjs
 *
 * Read-only comprehensive inventory of ALL OSHB '+' split-compound tokens across the 39 OT books
 * against the isolated v396 database (scratch/isolated_full_66books_engine_v1_15.db).
 *
 * Outputs:
 *   - scripts/engine_v1_15_oshb_plus_inventory_report.json
 *   - Concise summary to stdout
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const {
  loadAllSources,
  OT_BOOK_MAP,
  getBhsChapterVerse,
  isBiblicalAramaicVerse,
  strongsHebrewMap,
  canonHebSurface,
  stripHebrewDiacritics
} = require('./full_66_books_audit_helpers.cjs');
const { loadProtectedAdjudicatedVerses } = require('./protected_adjudicated_registry.cjs');
const { getSqlitePath } = require('./engine_v1_11_atomic_closed_pair_swap.cjs');

const ROOT = path.resolve(__dirname, '..');
const ISO_DB = path.join(ROOT, 'scratch/v396_approved_backup.db');
const REPORT_PATH = path.join(ROOT, 'scripts/engine_v1_15_oshb_plus_inventory_report.json');
const STATUS_DUMP = path.join(ROOT, 'scratch/v396_audit_status_v15_inv.tsv');
const EXCL_V13_PATH = path.join(ROOT, 'scripts/engine_v1_13_holdout_exclusion_list.json');
const EXCL_V15_PATH = path.join(ROOT, 'scripts/engine_v1_15_holdout_exclusion_list.json');

const sqlitePath = getSqlitePath(ROOT);
const nodePath = process.execPath;

function queryToFile(sql, outPath) {
  const sqlFile = outPath + '.sql';
  fs.writeFileSync(sqlFile, `.mode list\n.separator "|"\n.output ${outPath.replace(/\\/g, '/')}\n${sql}\n.output stdout\n`, 'utf8');
  try {
    execFileSync(sqlitePath, [ISO_DB], { input: `.read ${sqlFile.replace(/\\/g, '/')}\n`, maxBuffer: 64 * 1024 * 1024 });
    return fs.readFileSync(outPath, 'utf8');
  } finally {
    try { fs.unlinkSync(sqlFile); } catch (_) {}
    try { fs.unlinkSync(outPath); } catch (_) {}
  }
}

// 1. Run 4-axis readonly audit on ISO_DB to get exact per-row status
console.log('Running 4-axis readonly audit on isolated v396 DB to obtain exact per-row status...');
execFileSync(nodePath, [
  path.join(ROOT, 'scripts/audit_full_66_books_readonly.cjs'),
  '--dump-status', STATUS_DUMP
], {
  env: { ...process.env, AUDIT_DB_PATH: ISO_DB },
  stdio: 'pipe',
  maxBuffer: 64 * 1024 * 1024
});

const statusMap = new Map();
for (const line of fs.readFileSync(STATUS_DUMP, 'utf8').split('\n')) {
  if (!line.trim()) continue;
  const [id, ref, arWord, overall, lex, surf, morph, loc] = line.split('\t');
  statusMap.set(id, {
    overall: overall === '1',
    lexical: lex === '1',
    lemmaSurface: surf === '1',
    morphology: morph === '1',
    sourceLocator: loc === '1'
  });
}
try { fs.unlinkSync(STATUS_DUMP); } catch (_) {}
console.log(`Loaded 4-axis status for ${statusMap.size} rows.`);

// 2. Load sources, data-modification protection registry (92 verses), and sampling exclusion registries (fail-fast)
const { oshbByBook } = loadAllSources();
const protectedSet = loadProtectedAdjudicatedVerses();
if (!fs.existsSync(EXCL_V13_PATH)) throw new Error(`Missing required exclusion registry: ${EXCL_V13_PATH}`);
if (!fs.existsSync(EXCL_V15_PATH)) throw new Error(`Missing required exclusion registry: ${EXCL_V15_PATH}`);
const exclV13Set = new Set(JSON.parse(fs.readFileSync(EXCL_V13_PATH, 'utf8')).excludedKeys || []);
const exclV15Set = new Set(JSON.parse(fs.readFileSync(EXCL_V15_PATH, 'utf8')).excludedKeys || []);
if (exclV13Set.size === 0 || exclV15Set.size === 0) throw new Error('Loaded empty sampling exclusion registry');

// Helper: extract numeric head Strong's and '+' flag from OSHB lemma
function parseOshbPlus(lemma) {
  if (!lemma) return { hasPlus: false, headNum: null, strongsId: null };
  const parts = lemma.split('/').map(s => s.trim()).filter(Boolean);
  let hasPlus = false;
  let headNum = null;
  for (let i = parts.length - 1; i >= 0; i--) {
    const m = parts[i].match(/^(\d+)[a-z]?(\+)?$/);
    if (m) {
      headNum = m[1];
      if (m[2] === '+') hasPlus = true;
      break;
    }
  }
  return {
    hasPlus,
    headNum,
    strongsId: headNum ? `H${headNum}` : null
  };
}

// 3. Scan all 39 OT books in OSHB for '+' compound spans
const compoundsByVerse = new Map(); // "b:bhsCh:bhsVs" -> [compoundUnit, ...]
const allCompounds = [];
let totalPlusTokens = 0;
let nonAdjacentPlusTokens = 0;

for (let b = 1; b <= 39; b++) {
  const bk = OT_BOOK_MAP[b];
  const vMap = oshbByBook[b];
  for (const [osis, tokens] of vMap.entries()) {
    const om = osis.match(/\.(\d+)\.(\d+)$/);
    if (!om) continue;
    const bhsCh = parseInt(om[1], 10);
    const bhsVs = parseInt(om[2], 10);

    let i = 0;
    while (i < tokens.length) {
      const p = parseOshbPlus(tokens[i].lemma);
      if (!p.hasPlus) { i++; continue; }

      totalPlusTokens++;
      const spanTokens = [tokens[i]];
      const targetNum = p.headNum;
      let j = i + 1;
      let closedCleanly = false;
      while (j < tokens.length) {
        const pj = parseOshbPlus(tokens[j].lemma);
        if (pj.headNum === targetNum) {
          spanTokens.push(tokens[j]);
          if (pj.hasPlus) {
            totalPlusTokens++;
            j++;
            continue;
          } else {
            closedCleanly = true;
            j++;
            break;
          }
        } else {
          break;
        }
      }
      if (!closedCleanly) nonAdjacentPlusTokens++;

      const unit = {
        book: b,
        bookName: bk,
        bhsCh,
        bhsVs,
        osis,
        strongsId: p.strongsId,
        lexiconWord: strongsHebrewMap.get(p.strongsId) || null,
        startIdx: spanTokens[0].index,
        endIdx: spanTokens[spanTokens.length - 1].index,
        partCount: spanTokens.length,
        closedCleanly,
        parts: spanTokens.map(t => ({
          index: t.index,
          text: t.text,
          lemma: t.lemma,
          morph: t.morph
        })),
        joinedSurfaceSpace: spanTokens.map(t => t.text).join(' '),
        joinedSurfaceMaqqef: spanTokens.map(t => t.text).join('־')
      };
      const key = `${b}:${bhsCh}:${bhsVs}`;
      if (!compoundsByVerse.has(key)) compoundsByVerse.set(key, []);
      compoundsByVerse.get(key).push(unit);
      allCompounds.push(unit);
      i = j;
    }
  }
}

console.log(`OSHB scan complete: ${allCompounds.length} compound units (${totalPlusTokens} '+'-marked tokens, ${nonAdjacentPlusTokens} non-adjacent/unclosed) across ${compoundsByVerse.size} BHS verses.`);

// 4. Load all OT word_mappings and word_mapping_strongs for verses that contain '+' compounds
const tmpWm = path.join(ROOT, 'scratch/tmp_v15_wm.txt');
const wmRaw = queryToFile(`
  SELECT vr.book_id, vr.chapter_num, vr.verse_num, wm.id, wm.ar_word_position, wm.ar_word,
         COALESCE(wm.strongs_id,''), COALESCE(wm.orig_word_position,''), COALESCE(wm.orig_word,''),
         COALESCE(wm.orig_surface,''), COALESCE(wm.orig_morphology,''), COALESCE(wm.verified_locator,''),
         COALESCE(wm.relation_type,''), COALESCE(wm.morph_pos,''), COALESCE(wm.orig_word_lang,'')
  FROM verses vr
  JOIN word_mappings wm ON wm.verse_id = vr.id
  WHERE vr.book_id <= 39
  ORDER BY vr.book_id, vr.chapter_num, vr.verse_num, wm.ar_word_position;
`, tmpWm);

const dbVersesByBhsKey = new Map();
const verseIdsOfInterest = new Set();
for (const line of wmRaw.split('\n')) {
  if (!line) continue;
  const [bStr, chStr, vsStr, id, arPosStr, arWord, strongsId, origPosStr, origWord, origSurface, origMorph, locator, relType, morphPos, origLang] = line.split('|');
  const b = parseInt(bStr, 10), ch = parseInt(chStr, 10), vs = parseInt(vsStr, 10);
  const [bhsCh, bhsVs] = getBhsChapterVerse(b, ch, vs);
  const bhsKey = `${b}:${bhsCh}:${bhsVs}`;
  if (!compoundsByVerse.has(bhsKey)) continue;
  if (!dbVersesByBhsKey.has(bhsKey)) dbVersesByBhsKey.set(bhsKey, { book: b, ch, vs, bhsCh, bhsVs, rows: [] });
  const rowObj = {
    id,
    arPos: parseInt(arPosStr, 10),
    arWord,
    strongsId: strongsId || null,
    origPos: origPosStr ? parseInt(origPosStr, 10) : null,
    origWord: origWord || null,
    origSurface: origSurface || null,
    origMorph: origMorph || null,
    locator: locator || null,
    relType: relType || null,
    morphPos: morphPos || null,
    origLang: origLang || null,
    status: statusMap.get(id) || null
  };
  dbVersesByBhsKey.get(bhsKey).rows.push(rowObj);
  verseIdsOfInterest.add(id);
}

// Load wms for rows in verses of interest
const tmpWms = path.join(ROOT, 'scratch/tmp_v15_wms.txt');
const wmsRaw = queryToFile(`
  SELECT wms.mapping_id, wms.strongs_id, COALESCE(wms.link_role,''), COALESCE(wms.link_order,''),
         COALESCE(wms.orig_word_position,''), COALESCE(wms.orig_component,''), COALESCE(wms.orig_morphology,'')
  FROM word_mapping_strongs wms
  JOIN word_mappings wm ON wm.id = wms.mapping_id
  JOIN verses vr ON vr.id = wm.verse_id
  WHERE vr.book_id <= 39
  ORDER BY wms.mapping_id, wms.link_order;
`, tmpWms);

const wmsByMapping = new Map();
for (const line of wmsRaw.split('\n')) {
  if (!line) continue;
  const [mId, sId, role, ord, pos, comp, morph] = line.split('|');
  if (!verseIdsOfInterest.has(mId)) continue;
  if (!wmsByMapping.has(mId)) wmsByMapping.set(mId, []);
  wmsByMapping.get(mId).push({
    strongsId: sId, role, order: ord ? parseInt(ord, 10) : null,
    pos: pos ? parseInt(pos, 10) : null, comp, morph
  });
}

// 5. Classify every compound unit and measure neighbor impact
const stats = {
  totalCompoundsInOshb: allCompounds.length,
  totalPlusTokensInOshb: totalPlusTokens,
  distinctStrongsIds: new Set(allCompounds.map(c => c.strongsId)).size,
  distinctVerses: compoundsByVerse.size,
  byLanguage: { hebrew: 0, aramaic: 0 },
  byPartCount: {},
  closedCleanly: 0,
  unclosedOrNonAdjacent: 0,
  repeatedSameStrongsInVerse: 0,
  dataModificationProtection: {
    protectedVersesRegistryCount: protectedSet.size,
    compoundsInProtectedVerses: 0,
    protectedCompoundRefs: []
  },
  samplingExclusionOverlap: {
    v13RegistryCount: exclV13Set.size,
    v13Compounds: 0,
    v13DistinctVerses: 0,
    v15RegistryCount: exclV15Set.size,
    v15Compounds: 0,
    v15DistinctVerses: 0
  },
  morphPatternDistribution: {},
  psalmSuperscriptions: [],
  mappingPatterns: {
    A_SINGLE_AR_RANGE_LOCATOR: 0,
    B_SINGLE_AR_FIRST_PART: 0,
    C_SINGLE_AR_LAST_PART: 0,
    D_TWO_OR_MORE_AR_SPLIT: 0,
    E_DISPLACED_SAME_STRONGS: 0,
    F_UNMAPPED_OR_WRONG_STRONGS: 0,
    G_OSHB_PSALM_SUPERSCRIPTION: 0
  },
  auditStatusOfCompoundRows: {
    allClean: 0,
    allCleanButPartialSurface: 0,
    alerted: 0,
    mixedOrNone: 0
  },
  alertedByFailureAxis: { lexical: 0, lemmaSurface: 0, morphology: 0, sourceLocator: 0 },
  neighborImpact: {
    versesWithAlertedNeighbors: 0,
    totalAlertedNeighborRows: 0,
    alertedNeighborsTouchingSpanPositions: 0,
    alertedNeighborsSyntacticBlockedByUnconsumedHalf: 0,
    alertedNeighborsDuplicateCollisionOnSpan: 0
  }
};

const byStrongsSummary = new Map();
const detailedUnits = [];
const exclV13VersesHit = new Set();
const exclV15VersesHit = new Set();

for (const [bhsKey, units] of compoundsByVerse.entries()) {
  const dbV = dbVersesByBhsKey.get(bhsKey);
  const strongsCountInVerse = new Map();
  for (const u of units) strongsCountInVerse.set(u.strongsId, (strongsCountInVerse.get(u.strongsId) || 0) + 1);

  for (const u of units) {
    const lang = dbV ? (isBiblicalAramaicVerse(dbV.book, dbV.ch, dbV.vs) ? 'aramaic' : 'hebrew') : 'hebrew';
    stats.byLanguage[lang]++;
    stats.byPartCount[u.partCount] = (stats.byPartCount[u.partCount] || 0) + 1;
    if (u.closedCleanly) stats.closedCleanly++; else stats.unclosedOrNonAdjacent++;
    const isRepeated = strongsCountInVerse.get(u.strongsId) > 1;
    if (isRepeated) stats.repeatedSameStrongsInVerse++;

    if (!byStrongsSummary.has(u.strongsId)) {
      byStrongsSummary.set(u.strongsId, {
        strongsId: u.strongsId,
        lexiconWord: u.lexiconWord,
        lang,
        totalOccurrences: 0,
        patterns: {},
        sampleArabic: new Set(),
        sampleRefs: []
      });
    }
    const ss = byStrongsSummary.get(u.strongsId);
    ss.totalOccurrences++;

    const morphSig = u.parts.map(p => p.morph || '?').join(' + ');
    stats.morphPatternDistribution[morphSig] = (stats.morphPatternDistribution[morphSig] || 0) + 1;

    if (!dbV) {
      stats.mappingPatterns.G_OSHB_PSALM_SUPERSCRIPTION++;
      stats.psalmSuperscriptions.push({
        osis: u.osis,
        strongsId: u.strongsId,
        lexiconWord: u.lexiconWord,
        span: `w${u.startIdx}-w${u.endIdx}`,
        surface: u.joinedSurfaceSpace,
        isPsalmBook: u.book === 19
      });
      continue;
    }

    const vk = `${dbV.book}:${dbV.ch}:${dbV.vs}`;
    const isProtected = protectedSet.has(vk);
    if (isProtected) {
      stats.dataModificationProtection.compoundsInProtectedVerses++;
      stats.dataModificationProtection.protectedCompoundRefs.push(`${u.bookName} ${dbV.ch}:${dbV.vs} (${u.strongsId} w${u.startIdx}-w${u.endIdx})`);
    }
    const inSamplingV13 = exclV13Set.has(vk);
    const inSamplingV15 = exclV15Set.has(vk);
    if (inSamplingV13) {
      stats.samplingExclusionOverlap.v13Compounds++;
      exclV13VersesHit.add(vk);
    }
    if (inSamplingV15) {
      stats.samplingExclusionOverlap.v15Compounds++;
      exclV15VersesHit.add(vk);
    }

    const spanPosSet = new Set();
    for (let p = u.startIdx; p <= u.endIdx; p++) spanPosSet.add(p);

    // Find DB rows matching this compound's Strong's or pointing into spanPosSet
    const rowsWithSameStrongs = dbV.rows.filter(r => r.strongsId === u.strongsId);
    const rowsInSpan = dbV.rows.filter(r => r.origPos && spanPosSet.has(r.origPos));
    const rowsInSpanSameStrongs = rowsInSpan.filter(r => r.strongsId === u.strongsId);

    const anyExcluded = inSamplingV15;

    let pattern = 'F_UNMAPPED_OR_WRONG_STRONGS';
    const rangeRegex = new RegExp(`\\.w${u.startIdx}-w${u.endIdx}$`);
    if (rowsInSpanSameStrongs.length === 1 && rowsInSpanSameStrongs[0].locator && rangeRegex.test(rowsInSpanSameStrongs[0].locator)) {
      pattern = 'A_SINGLE_AR_RANGE_LOCATOR';
    } else if (rowsInSpanSameStrongs.length >= 2) {
      pattern = 'D_TWO_OR_MORE_AR_SPLIT';
    } else if (rowsInSpanSameStrongs.length === 1) {
      const r0 = rowsInSpanSameStrongs[0];
      if (r0.origPos === u.startIdx) pattern = 'B_SINGLE_AR_FIRST_PART';
      else if (r0.origPos === u.endIdx) pattern = 'C_SINGLE_AR_LAST_PART';
      else pattern = 'B_SINGLE_AR_FIRST_PART';
    } else if (rowsWithSameStrongs.length > 0) {
      pattern = 'E_DISPLACED_SAME_STRONGS';
    }

    stats.mappingPatterns[pattern]++;
    ss.patterns[pattern] = (ss.patterns[pattern] || 0) + 1;

    const targetRows = rowsInSpanSameStrongs.length > 0 ? rowsInSpanSameStrongs : rowsWithSameStrongs;
    for (const r of targetRows) {
      if (ss.sampleArabic.size < 6) ss.sampleArabic.add(r.arWord);
    }
    if (ss.sampleRefs.length < 4) {
      ss.sampleRefs.push(`${u.bookName} ${dbV.ch}:${dbV.vs} (w${u.startIdx}-w${u.endIdx}) [${pattern}]`);
    }

    // Check 4-axis audit status of targetRows
    if (targetRows.length > 0 && targetRows.every(r => r.status && r.status.overall)) {
      stats.auditStatusOfCompoundRows.allClean++;
      // Check if it's single-row clean but only showing partial surface (one part of the compound)
      if (targetRows.length === 1 && pattern !== 'A_SINGLE_AR_RANGE_LOCATOR') {
        const surf = canonHebSurface(targetRows[0].origSurface || '');
        const partSurfs = u.parts.map(p => canonHebSurface(p.text));
        if (partSurfs.includes(surf)) {
          stats.auditStatusOfCompoundRows.allCleanButPartialSurface++;
        }
      }
    } else if (targetRows.length > 0 && targetRows.some(r => r.status && !r.status.overall)) {
      stats.auditStatusOfCompoundRows.alerted++;
      for (const r of targetRows) {
        if (r.status && !r.status.overall) {
          if (!r.status.lexical) stats.alertedByFailureAxis.lexical++;
          if (!r.status.lemmaSurface) stats.alertedByFailureAxis.lemmaSurface++;
          if (!r.status.morphology) stats.alertedByFailureAxis.morphology++;
          if (!r.status.sourceLocator) stats.alertedByFailureAxis.sourceLocator++;
        }
      }
    } else {
      stats.auditStatusOfCompoundRows.mixedOrNone++;
    }

    // Analyze neighbor rows in the same verse
    const targetIdSet = new Set(targetRows.map(r => r.id));
    const alertedNeighbors = dbV.rows.filter(r => !targetIdSet.has(r.id) && r.status && !r.status.overall);
    const touchingSpanNeighbors = alertedNeighbors.filter(r => r.origPos && spanPosSet.has(r.origPos));
    const syntacticNeighbors = alertedNeighbors.filter(r => r.morphPos === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC')));

    // Check which span positions are NOT consumed by any row's origPos or wms
    const consumedPos = new Set();
    for (const r of dbV.rows) {
      if (r.origPos) consumedPos.add(r.origPos);
      for (const w of (wmsByMapping.get(r.id) || [])) {
        if (w.pos) consumedPos.add(w.pos);
      }
    }
    const unconsumedSpanParts = u.parts.filter(p => !consumedPos.has(p.index)).map(p => p.index);

    if (alertedNeighbors.length > 0) {
      stats.neighborImpact.versesWithAlertedNeighbors++;
      stats.neighborImpact.totalAlertedNeighborRows += alertedNeighbors.length;
    }
    stats.neighborImpact.alertedNeighborsTouchingSpanPositions += touchingSpanNeighbors.length;
    if (unconsumedSpanParts.length > 0 && syntacticNeighbors.length > 0) {
      stats.neighborImpact.alertedNeighborsSyntacticBlockedByUnconsumedHalf += syntacticNeighbors.length;
    }

    detailedUnits.push({
      ref: `${u.bookName} ${dbV.ch}:${dbV.vs}`,
      vk,
      osis: u.osis,
      lang,
      strongsId: u.strongsId,
      lexiconWord: u.lexiconWord,
      span: `w${u.startIdx}-w${u.endIdx}`,
      partCount: u.partCount,
      closedCleanly: u.closedCleanly,
      isRepeatedInVerse: isRepeated,
      isProtected,
      anyExcluded,
      pattern,
      oshbParts: u.parts,
      joinedSurfaceSpace: u.joinedSurfaceSpace,
      unconsumedSpanParts,
      targetRows: targetRows.map(r => ({
        id: r.id,
        arPos: r.arPos,
        arWord: r.arWord,
        strongsId: r.strongsId,
        origPos: r.origPos,
        origWord: r.origWord,
        origSurface: r.origSurface,
        origMorph: r.origMorph,
        locator: r.locator,
        relType: r.relType,
        clean: r.status ? r.status.overall : null,
        axes: r.status || null,
        wms: wmsByMapping.get(r.id) || []
      })),
      touchingSpanNeighbors: touchingSpanNeighbors.map(r => ({
        arPos: r.arPos, arWord: r.arWord, strongsId: r.strongsId, origPos: r.origPos, locator: r.locator
      })),
      syntacticBlockedCount: unconsumedSpanParts.length > 0 ? syntacticNeighbors.length : 0
    });
  }
}

stats.samplingExclusionOverlap.v13DistinctVerses = exclV13VersesHit.size;
stats.samplingExclusionOverlap.v15DistinctVerses = exclV15VersesHit.size;

const topStrongs = [...byStrongsSummary.values()]
  .map(s => ({ ...s, sampleArabic: [...s.sampleArabic] }))
  .sort((a, b) => b.totalOccurrences - a.totalOccurrences);

const report = {
  generatedAt: new Date().toISOString(),
  sourceDb: 'scratch/isolated_full_66books_engine_v1_15.db (v396)',
  stats,
  topStrongs: topStrongs.slice(0, 40),
  totalDistinctStrongs: topStrongs.length,
  sampleByPattern: {
    A_SINGLE_AR_RANGE_LOCATOR: detailedUnits.filter(u => u.pattern === 'A_SINGLE_AR_RANGE_LOCATOR').slice(0, 10),
    B_SINGLE_AR_FIRST_PART: detailedUnits.filter(u => u.pattern === 'B_SINGLE_AR_FIRST_PART').slice(0, 10),
    C_SINGLE_AR_LAST_PART: detailedUnits.filter(u => u.pattern === 'C_SINGLE_AR_LAST_PART').slice(0, 10),
    D_TWO_OR_MORE_AR_SPLIT: detailedUnits.filter(u => u.pattern === 'D_TWO_OR_MORE_AR_SPLIT').slice(0, 10),
    E_DISPLACED_SAME_STRONGS: detailedUnits.filter(u => u.pattern === 'E_DISPLACED_SAME_STRONGS').slice(0, 10),
    F_UNMAPPED_OR_WRONG_STRONGS: detailedUnits.filter(u => u.pattern === 'F_UNMAPPED_OR_WRONG_STRONGS').slice(0, 10)
  },
  keyExamples: {
    asahel_1Chr_11_26: detailedUnits.find(u => u.vk === '13:11:26' && u.strongsId === 'H6214') || null,
    bethel_Josh_18_22: detailedUnits.find(u => u.vk === '6:18:22' && u.strongsId === 'H1008') || null
  },
  allEligibleBCDVerses: [...new Set(
    detailedUnits
      .filter(u => ['B_SINGLE_AR_FIRST_PART', 'C_SINGLE_AR_LAST_PART', 'D_TWO_OR_MORE_AR_SPLIT'].includes(u.pattern))
      .map(u => u.vk)
  )].sort((a, b) => {
    const pa = a.split(':').map(Number), pb = b.split(':').map(Number);
    return (pa[0] - pb[0]) || (pa[1] - pb[1]) || (pa[2] - pb[2]);
  }),
  allUnitsCount: detailedUnits.length
};

fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2), 'utf8');
console.log('\n=== OSHB "+" COMPOUND INVENTORY SUMMARY (v396) ===');
console.log(JSON.stringify(stats, null, 2));
console.log('\nTop 20 OSHB "+" Compound Strong\'s IDs:');
for (const s of topStrongs.slice(0, 20)) {
  console.log(`  ${s.strongsId} (${s.lexiconWord || '?'}) [${s.lang}]: ${s.totalOccurrences} occ | patterns=${JSON.stringify(s.patterns)} | ar=${s.sampleArabic.slice(0,3).join(', ')}`);
}
console.log(`\nFull report saved to: ${REPORT_PATH}`);
