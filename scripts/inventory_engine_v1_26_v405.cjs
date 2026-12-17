/**
 * scripts/inventory_engine_v1_26_v405.cjs
 * Read-only inventory on approved v405 DB (scratch/v405_approved_backup.db)
 * diagnosing:
 *   1. Overall 4-axis alert breakdown across all 235,964 alerted rows by language.
 *   2. Slice 1 (Position Correction) re-evaluation on v405 using frozen v405 witness index.
 *   3. Slice 2 (Derived Morphology) re-evaluation on v405 using frozen v405 witness index.
 *   4. Slice 3 (Locator Normalization & Primary WMS Sync) full diagnosis of all
 *      lex=1, surf=1, morph=1, loc=0 rows (exact failure reasons, collision check,
 *      contextual guard check, witness check).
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
const { validateCanonicalLocator } = require('./locator_validator_helper.cjs');
const { getSqlitePath } = require('./engine_v1_11_atomic_closed_pair_swap.cjs');
const { loadProtectedAdjudicatedVerses } = require('./protected_adjudicated_registry.cjs');
const { parseLocatorPositions } = require('./engine_v1_18_strict_monotonic_exact_triple.cjs');
const {
  buildOutsideVerseCleanWitnessIndex,
  checkV120ContextualGuards
} = require('./engine_v1_20_uniform_shift_blocks.cjs');
const {
  evaluateRowSliceAMorph
} = require('./engine_v1_19_verified_link_morph_and_lemma.cjs');
const {
  evaluateVerseV125Positions
} = require('./engine_v1_25_combined_slices.cjs');

const ROOT = path.resolve(__dirname, '..');
const EXPECTED_V405_SHA = '11372736a245fc3288d795035d7f2c43fc7b946d54d55f2f71bf96f1f8e05fa6';
const dbPath = path.join(ROOT, 'scratch/v405_approved_backup.db');
const statusTsv = path.join(ROOT, 'scratch/v1_25_union_status.tsv');
const sqlitePath = getSqlitePath(ROOT);

function sha256File(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

const actualSha = sha256File(dbPath);
if (actualSha !== EXPECTED_V405_SHA) {
  throw new Error(`v405 DB SHA mismatch: got ${actualSha}, expected ${EXPECTED_V405_SHA}`);
}
console.log(`Verified v405 approved backup DB SHA-256: ${actualSha}`);

const { oshbByBook, sblByBook } = loadAllSources();
const protectedSet = loadProtectedAdjudicatedVerses();

// Load status map
const statusMap = new Map();
const patternCounts = {};
const byLang = { hebrew: { clean: 0, alerted: 0 }, aramaic: { clean: 0, alerted: 0 }, greek: { clean: 0, alerted: 0 } };
for (const line of fs.readFileSync(statusTsv, 'utf8').split('\n')) {
  if (!line.trim()) continue;
  const [id, ref, arWord, overall, lex, surf, morph, loc] = line.split('\t');
  const st = {
    overall: overall === '1',
    lex: lex === '1',
    surf: surf === '1',
    morph: morph === '1',
    loc: loc === '1'
  };
  statusMap.set(id, st);
  const [bStr, chStr, vsStr] = ref.split('#')[0].split(':');
  const b = parseInt(bStr, 10), ch = parseInt(chStr, 10), vs = parseInt(vsStr, 10);
  const lang = b >= 40 ? 'greek' : (isBiblicalAramaicVerse(b, ch, vs) ? 'aramaic' : 'hebrew');
  if (st.overall) byLang[lang].clean++;
  else {
    byLang[lang].alerted++;
    const pk = `lex=${lex},surf=${surf},morph=${morph},loc=${loc}`;
    patternCounts[pk] = (patternCounts[pk] || 0) + 1;
  }
}
console.log(`Loaded statusMap (${statusMap.size} rows).`);
console.log('By language:', JSON.stringify(byLang));
console.log('Top alert patterns:', Object.entries(patternCounts).sort((a, b) => b[1] - a[1]).slice(0, 10));

// Build frozen v405 witness index
const witnessIdx = buildOutsideVerseCleanWitnessIndex(dbPath, statusMap, sqlitePath, ROOT);

// Load all rows + WMS
const tmpWms = path.join(ROOT, 'scratch/tmp_v126_inv_wms.txt');
execFileSync(sqlitePath, [dbPath], {
  input: `.output ${tmpWms.replace(/\\/g, '/')}\nSELECT rowid, mapping_id, strongs_id, COALESCE(link_role,''), COALESCE(link_order,''), COALESCE(orig_word_position,''), COALESCE(orig_component,''), COALESCE(orig_morphology,''), COALESCE(morph_source,'') FROM word_mapping_strongs ORDER BY mapping_id, link_order ASC;\n.quit\n`,
  encoding: 'utf8'
});
const wmsByMapping = new Map();
for (const line of fs.readFileSync(tmpWms, 'utf8').replace(/\r/g, '').split('\n')) {
  if (!line) continue;
  const [id, mId, strongsId, role, orderStr, posStr, origComp, origMorph, morphSrc] = line.split('|');
  if (!wmsByMapping.has(mId)) wmsByMapping.set(mId, []);
  wmsByMapping.get(mId).push({
    id, strongsId, role,
    order: orderStr ? parseInt(orderStr, 10) : null,
    origPos: posStr ? parseInt(posStr, 10) : null,
    origComponent: origComp || '',
    origMorph: origMorph || '',
    morphSource: morphSrc || ''
  });
}
try { fs.unlinkSync(tmpWms); } catch (_) {}

const tmpWm = path.join(ROOT, 'scratch/tmp_v126_inv_wm.txt');
execFileSync(sqlitePath, [dbPath], {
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
    id: p[3], arPos: parseInt(p[4], 10), arWord: p[5], strongsId: p[6],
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

// Diagnose Slice 1, Slice 2, and Slice 3
const s1Stats = { total: 0, bySub: {}, byLang: { hebrew: 0, aramaic: 0, greek: 0 } };
const s2Stats = { total: 0, byLang: { hebrew: 0, aramaic: 0, greek: 0 } };
const s3Diag = {
  totalLocOnly: 0,
  byLang: { hebrew: 0, aramaic: 0, greek: 0 },
  reasons: {},
  eligible: 0,
  eligibleByLang: { hebrew: 0, aramaic: 0, greek: 0 },
  eligibleByFixType: {},
  eligibleSamples: [],
  rejectedSamples: {}
};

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

  // Slice 1 (Positions re-eval)
  const res1 = evaluateVerseV125Positions({ book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx });
  for (const m of res1.moves) {
    s1Stats.total++;
    s1Stats.bySub[m.subSlice] = (s1Stats.bySub[m.subSlice] || 0) + 1;
    s1Stats.byLang[lang]++;
  }

  // Verse clean anchors for Slice 2 and Slice 3
  const verseCleanAnchors = rows
    .filter(r => r.st && r.st.overall && !(r.morphPos === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'))) && r.origPos && r.origPos > 0)
    .map(r => ({ id: r.id, arPos: r.arPos, origPos: r.origPos }));

  // Build position claim map across ALL rows in verse (for Slice 3 collision check)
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

  const expectedMorphSource = isGreek ? 'morphgnt_sblgnt' : 'oshb_wlc';
  const normSurf = (s) => isGreek ? normGreekWord(s || '') : canonHebSurface(s || '');
  const mkLoc = (pos) => isGreek ? `SBLGNT:B${book}.C${ch}.V${vs}.w${pos}` : `OSHB:B${book}.C${bhsCh}.V${bhsVs}.w${pos}`;

  for (const r of rows) {
    if (!r.st || r.st.overall) continue;

    // Slice 2 (Derived Morph re-eval)
    if (r.st.lex && r.st.surf && r.st.loc && !r.st.morph && !isProtected) {
      const tok = (r.origPos && tokens.byIndex) ? tokens.byIndex.get(r.origPos) : null;
      if (tok && r.strongsId && r.origSurface && r.origMorph && !(isGreek && r.morphPos === 'proper_noun' && r.origMorph.startsWith('N-'))) {
        const isCompound = !isGreek && !!findOshbCompoundSpanAt(tokens, tok.index);
        const ns = normSurf(r.origSurface);
        const tripleMatches = tokens.filter(t => {
          if (!isGreek && findOshbCompoundSpanAt(tokens, t.index)) return false;
          const lexOk = isGreek ? (t.lemma && greekStrongsMatchesLemma(r.strongsId, t.lemma)) : (t.lemma && verifyHebrewStrongsAgainstLemma(r.strongsId, t.lemma, r.origMorph));
          const tS = isGreek ? normSurf(t.surfaceClean || t.surfaceNorm || t.surface || '') : normSurf(t.text || t.surface || '');
          return lexOk && tS === ns && (t.morph || '') === r.origMorph;
        }).length;
        if (tripleMatches === 1) {
          const r2 = evaluateRowSliceAMorph({ r, tok, tokens: [tok], lang, book, ch, vs, bhsCh, bhsVs, isProtected, isCompound, witnessIdx, verseCleanAnchors });
          if (r2.accepted) {
            s2Stats.total++;
            s2Stats.byLang[lang]++;
          }
        }
      }
    }

    // Slice 3 diagnosis: lex=1, surf=1, morph=1, loc=0
    if (r.st.lex && r.st.surf && r.st.morph && !r.st.loc) {
      s3Diag.totalLocOnly++;
      s3Diag.byLang[lang]++;

      const isSynt = r.morphPos === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'));
      const addReason = (reason) => {
        s3Diag.reasons[reason] = (s3Diag.reasons[reason] || 0) + 1;
        if (!s3Diag.rejectedSamples[reason]) s3Diag.rejectedSamples[reason] = [];
        if (s3Diag.rejectedSamples[reason].length < 3) {
          s3Diag.rejectedSamples[reason].push({ vk, arPos: r.arPos, arWord: r.arWord, origPos: r.origPos, locator: r.locator, wms: r.wms.map(c => `${c.role}:${c.strongsId}@${c.origPos}/${c.morphSource}`) });
        }
      };

      if (isProtected) { addReason('PROTECTED'); continue; }
      if (isSynt) { addReason('AR_SYNTACTIC'); continue; }
      if ((r.locator && r.locator.startsWith('TR:')) || r.morphSource === 'morphgnt_tr' || r.verifiedSource === 'morphgnt_tr') { addReason('TR_EDITION'); continue; }
      if (r.relType === 'compound_phrase') { addReason('COMPOUND_PHRASE'); continue; }
      if (!r.origPos || r.origPos <= 0) { addReason('MISSING_ORIG_POS'); continue; }
      const tok = tokens.byIndex ? tokens.byIndex.get(r.origPos) : null;
      if (!tok) { addReason('ORIG_POS_OOB'); continue; }
      if (!isGreek && findOshbCompoundSpanAt(tokens, r.origPos)) { addReason('OSHB_PLUS_COMPOUND'); continue; }

      // Check primary duplicate collision at r.origPos
      const claimers = posClaimers.get(r.origPos);
      if (claimers && [...claimers].some(id => id !== r.id)) {
        addReason('DUPLICATE_POSITION_COLLISION');
        continue;
      }

      // Check single primary WMS
      if (r.wms.length !== 1 || r.wms[0].role !== 'primary' || r.wms[0].strongsId !== r.strongsId) {
        addReason(`MULTI_OR_NONPRIMARY_WMS(len=${r.wms.length})`);
        continue;
      }

      // Check morph_source on wm and wms
      if ((r.morphSource && r.morphSource !== expectedMorphSource) || (r.verifiedSource && r.verifiedSource !== expectedMorphSource)) {
        addReason(`WRONG_WM_MORPH_SOURCE(${r.morphSource})`);
        continue;
      }
      const w0 = r.wms[0];
      if (!w0.order || isNaN(w0.order) || !w0.morphSource || w0.morphSource !== expectedMorphSource) {
        addReason(`WMS_MISSING_META(order=${w0.order},src=${w0.morphSource})`);
        continue;
      }

      // Check exact locator + wms pos issues
      const canonicalLoc = mkLoc(r.origPos);
      const locNeedsFix = r.locator !== canonicalLoc;
      const wmsPosNeedsFix = w0.origPos !== r.origPos;
      if (!locNeedsFix && !wmsPosNeedsFix) {
        const lr = validateCanonicalLocator({
          locator: r.locator, isSyntactic: false, lang, book, ch, vs, oshbOsis, arPos: r.arPos, origPos: r.origPos, morphSource: r.morphSource, tokenCount: tokens.length
        });
        addReason(`OTHER_LOC_FAIL(${lr.ok ? 'unknown' : lr.error})`);
        continue;
      }

      // Check clean anchor crossing
      let crossesClean = false;
      for (const a of verseCleanAnchors) {
        if (a.id === r.id) continue;
        if ((a.arPos < r.arPos && a.origPos >= r.origPos) || (a.arPos > r.arPos && a.origPos <= r.origPos)) {
          crossesClean = true; break;
        }
      }
      if (crossesClean) { addReason('CROSSES_CLEAN_ANCHOR'); continue; }

      // Check contextual guards + outside-verse clean witness
      const g = checkV120ContextualGuards(r, tok, lang, vk, witnessIdx);
      if (!g.ok) { addReason(`GUARD:${g.reason}`); continue; }

      // Eligible!
      s3Diag.eligible++;
      s3Diag.eligibleByLang[lang]++;
      const fixType = (locNeedsFix && wmsPosNeedsFix) ? 'BOTH_LOC_AND_WMS_POS'
        : (locNeedsFix ? (r.locator ? 'LOCATOR_NORMALIZE' : 'LOCATOR_FILL_NULL') : 'WMS_PRIMARY_POS_SYNC');
      s3Diag.eligibleByFixType[fixType] = (s3Diag.eligibleByFixType[fixType] || 0) + 1;
      if (s3Diag.eligibleSamples.length < 15) {
        s3Diag.eligibleSamples.push({
          vk, lang, arPos: r.arPos, arWord: r.arWord, strongsId: r.strongsId,
          origPos: r.origPos, fromLoc: r.locator, toLoc: canonicalLoc,
          fromWmsPos: w0.origPos, toWmsPos: r.origPos, fixType, witnessCount: g.witnessCount
        });
      }
    }
  }
}

console.log('\n=== SLICE 1 (POSITIONS RE-EVAL ON v405) ===');
console.log(JSON.stringify(s1Stats, null, 2));

console.log('\n=== SLICE 2 (DERIVED MORPH RE-EVAL ON v405) ===');
console.log(JSON.stringify(s2Stats, null, 2));

console.log('\n=== SLICE 3 (LOCATOR NORMALIZATION & PRIMARY WMS SYNC DIAGNOSIS) ===');
console.log('Total lex=1,surf=1,morph=1,loc=0:', s3Diag.totalLocOnly, 'byLang:', s3Diag.byLang);
console.log('Eligible:', s3Diag.eligible, 'byLang:', s3Diag.eligibleByLang, 'byFixType:', s3Diag.eligibleByFixType);
console.log('Rejection reasons:', Object.entries(s3Diag.reasons).sort((a, b) => b[1] - a[1]));
console.log('Eligible samples (first 10):', JSON.stringify(s3Diag.eligibleSamples.slice(0, 10), null, 2));
