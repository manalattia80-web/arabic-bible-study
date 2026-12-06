/**
 * scripts/engine_v1_14_verified_unique_morph_engine.cjs
 *
 * Engine v1.14: Verified Unique-in-Verse Post-Link Surface & Morphology Completion Engine
 *
 * Single General Pattern (Hebrew, Aramaic, Greek):
 *   Completes & normalizes canonical orig_word, orig_surface, orig_morphology, derived morph
 *   fields, verified_locator/source, and primary word_mapping_strongs ONLY on alerted rows
 *   whose primary link (strongs_id @ orig_word_position) is ALREADY lexically & locationally
 *   verified, AND passes ALL 6 strict contextual & structural guards:
 *     1. Already lexically & locationally verified (lexical=1 & sourceLocator=1) on OSHB/SBLGNT,
 *        head-only Strong's match (no prefix-only b/l/k/m, no H900x, no H853, no syntactic_ar).
 *     2. Strict contextual uniqueness in verse:
 *        - Source token head Strong's occurs EXACTLY ONCE in the verse (srcOcc === 1)
 *        - Arabic row Strong's occurs EXACTLY ONCE in the verse (arOcc === 1)
 *        - For Greek: TR === SBLGNT === 1 parity (zero textual variant drift) and excludes bare
 *          Greek conjunctions/articles/prepositions.
 *     3. Strict clean-anchor monotonicity: prevClean.origPos < r.origPos < nextClean.origPos.
 *     4. Arabic contextual & semantic verification:
 *        - Passes full v1.10-v1.12.1 contextual guards (checkFullContextualGuards)
 *        - Clean-corpus semantic witness count >= 2 (non-ال-stripped)
 *        - Forbids Arabic prep+pronoun on bare preposition and narrative verbs on bare conjunction.
 *     5. Strict preservation of secondary components, protected 92 verses (real 64-hex SHA-256
 *        wordMappingsSha256 & wordMappingStrongsSha256), TR edition lock, grammar_notes, and
 *        special relation_types. NEVER deletes or modifies secondary word_mapping_strongs rows.
 *     6. Full post-link morphology derivation from OSHB/SBLGNT (preserving Sp suffix person/
 *        gender/number when present and setting exact aramaic/hebrew/greek orig_word_lang).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const {
  loadAllSources,
  isBiblicalAramaicVerse,
  OT_BOOK_MAP,
  TR_BOOK_OSIS_MAP,
  getBhsChapterVerse,
  greekStrongsMatchesLemma,
  deriveCanonicalMorphFields,
  strongsHebrewMap
} = require('./full_66_books_audit_helpers.cjs');
const {
  loadStrongsLexicon,
  canonArabicWord
} = require('./whole_verse_general_repair_engine.cjs');
const {
  oshbHeadMatchesStrongs,
  buildCleanCorpusWitnessIndex,
  checkFullContextualGuards,
  getSqlitePath
} = require('./engine_v1_11_atomic_closed_pair_swap.cjs');
const {
  loadProtectedAdjudicatedVerses,
  computeProtectedRegistryFingerprint
} = require('./protected_adjudicated_registry.cjs');

const ROOT = path.resolve(__dirname, '..');
const BASE_DB = path.join(ROOT, 'mobile/assets/bible_study.db');
const ISO_DB = path.join(ROOT, 'scratch/isolated_full_66books_engine_v1_14.db');
const DIFF_PATH = path.join(ROOT, 'scripts/engine_v1_14_frozen_diff.jsonl');
const SUMMARY_PATH = path.join(ROOT, 'scripts/engine_v1_14_isolated_summary.json');
const CANDIDATES_PATH = path.join(ROOT, 'scripts/engine_v1_14_candidate_inventory.json');

const sqlVal = v => (v === null || v === undefined || v === '') ? 'NULL' : `'${String(v).replace(/'/g, "''")}'`;

// Bare Greek function words excluded from V14 single-word normalization (require phrase-level handling)
const EXCLUDED_GREEK_FUNCTION_STRONGS = new Set([
  'G2532', 'G1161', 'G3588', 'G1722', 'G1519', 'G1537', 'G575', 'G4314',
  'G1223', 'G4012', 'G5228', 'G3326', 'G1909', 'G5259', 'G3844', 'G1437', 'G1487'
]);

function witnessArVariants(rawArWord) {
  const s = canonArabicWord(rawArWord);
  if (!s) return [];
  const out = new Set([s]);
  if (/^[وف]/.test(s) && s.length > 2) out.add(s.slice(1));
  for (const x of [...out]) {
    if (/^[بلك]/.test(x) && x.length > 3 && !x.startsWith('ال')) out.add(x.slice(1));
  }
  return [...out];
}

function getCleanWitnessCount(witnessIdx, arWord, strongsId) {
  if (!witnessIdx) return 99;
  let maxC = 0;
  for (const v of witnessArVariants(arWord)) {
    const c = witnessIdx.pairCount.get(`${strongsId}|${v}`) || 0;
    if (c > maxC) maxC = c;
  }
  return maxC;
}

function snapshotRow(r) {
  return {
    strongsId: r.strongsId || null,
    origPos: r.origPos,
    origWord: r.origWord || null,
    origSurface: r.origSurface || null,
    origMorph: r.origMorph || null,
    morphPos: r.morphPos || null,
    morphStem: r.morphStem || null,
    morphTense: r.morphTense || null,
    morphVoice: r.morphVoice || null,
    morphMood: r.morphMood || null,
    morphPerson: r.morphPerson || null,
    morphNumber: r.morphNumber || null,
    morphGender: r.morphGender || null,
    morphCase: r.morphCase || null,
    verifiedLocator: r.verifiedLocator || null,
    verifiedSource: r.verifiedSource || null,
    morphSource: r.morphSource || null,
    origWordLang: r.origWordLang || null,
    relationType: r.relationType || null,
    grammarNotes: r.grammarNotes || null
  };
}

function evaluateVerseV14(verseMeta, dbRows, sources, strongsLexicon, opts = {}) {
  const { book, ch, vs, lang, name } = verseMeta;
  const protectedVerseKeys = opts.protectedVerseKeys || new Set();
  const statusMap = opts.statusMap || null;
  const witnessIdx = opts.witnessIdx || null;
  const minCleanWitness = opts.minCleanWitness !== undefined ? opts.minCleanWitness : 2;
  const vk = `${book}:${ch}:${vs}`;
  const isGreek = lang === 'greek';

  const result = { vk, lang, name, accepted: [], deferred: [] };
  if (protectedVerseKeys.has(vk)) return result;

  let tokens = null, trTokens = null;
  let bhsCh = ch, bhsVs = vs;
  if (isGreek) {
    tokens = sources.sblByBook[book] ? sources.sblByBook[book].get(`${ch}:${vs}`) : null;
    const trOsis = TR_BOOK_OSIS_MAP[book];
    trTokens = (trOsis && sources.trByOsis) ? (sources.trByOsis.get(`${trOsis}:${ch}:${vs}`) || null) : null;
  } else {
    [bhsCh, bhsVs] = getBhsChapterVerse(book, ch, vs);
    tokens = sources.oshbByBook[book] ? sources.oshbByBook[book].get(`${OT_BOOK_MAP[book]}.${bhsCh}.${bhsVs}`) : null;
  }
  if (!tokens || tokens.length === 0) return result;

  const cleanAnchors = [];
  const strongsCnt = new Map();
  for (const r of dbRows) {
    if (r.strongsId) strongsCnt.set(r.strongsId, (strongsCnt.get(r.strongsId) || 0) + 1);
    const isClean = statusMap ? Boolean(statusMap.get(r.id)?.overall) : Boolean(r.verifiedSource && r.origPos && r.origMorph && r.strongsId);
    if (isClean && r.origPos && r.origPos >= 1 && r.origPos <= tokens.length) {
      cleanAnchors.push({ arPos: r.arPos, origPos: r.origPos, id: r.id });
    }
  }
  cleanAnchors.sort((a, b) => a.arPos - b.arPos);

  for (const r of dbRows) {
    const st = statusMap ? statusMap.get(r.id) : null;
    if (st && st.overall) continue; // Already 4-axis clean
    if (st && (!st.lexical || !st.sourceLocator)) continue; // Only verified-link alerted records

    if (!r.strongsId || !r.origPos || r.origPos < 1 || r.origPos > tokens.length) continue;
    if (r.relationType === 'syntactic_ar' || r.morphSource === 'syntactic_ar') continue;

    // Edition lock (TR never touched)
    if (r.verifiedSource === 'morphgnt_tr' || r.morphSource === 'morphgnt_tr' || String(r.verifiedLocator || '').startsWith('TR:')) {
      result.deferred.push({ vk, arPos: r.arPos, arWord: r.arWord, reason: 'DEFERRED_TR_EDITION_LOCKED' });
      continue;
    }
    if (r.grammarNotes && r.grammarNotes.trim().length > 0) {
      result.deferred.push({ vk, arPos: r.arPos, arWord: r.arWord, reason: 'DEFERRED_EXISTING_GRAMMAR_NOTE' });
      continue;
    }
    if (r.relationType && r.relationType !== 'direct') {
      result.deferred.push({ vk, arPos: r.arPos, arWord: r.arWord, reason: 'DEFERRED_SPECIAL_RELATION_TYPE' });
      continue;
    }
    if (r.primaryWmsCount > 1) {
      result.deferred.push({ vk, arPos: r.arPos, arWord: r.arWord, reason: 'DEFERRED_MULTI_PRIMARY_WMS' });
      continue;
    }

    const tok = tokens[r.origPos - 1];
    if (!tok) continue;

    // Guard 1: Head-only Strong's verification & function-word exclusion
    if (isGreek) {
      if (EXCLUDED_GREEK_FUNCTION_STRONGS.has(r.strongsId)) {
        result.deferred.push({ vk, arPos: r.arPos, arWord: r.arWord, reason: 'DEFERRED_EXCLUDED_GREEK_FUNCTION_WORD' });
        continue;
      }
      if (!greekStrongsMatchesLemma(r.strongsId, tok.lemma, strongsLexicon)) {
        result.deferred.push({ vk, arPos: r.arPos, arWord: r.arWord, reason: 'DEFERRED_LEXICAL_HEAD_MISMATCH' });
        continue;
      }
    } else {
      if (/^H900\d$/.test(r.strongsId) || r.strongsId === 'H853') {
        result.deferred.push({ vk, arPos: r.arPos, arWord: r.arWord, reason: 'DEFERRED_PREFIX_OR_MARKER_STRONGS' });
        continue;
      }
      // Engine v1.14.1: OSHB multi-token split compound guard (e.g., 1Chr 11:26 6214+/6214 عسائيل,
      // Josh 18:22 1008+/1008 بيت إيل). Defer any Strong's whose number carries '+' anywhere in the verse.
      const hNum = r.strongsId.replace(/^H/, '').replace(/[a-z]$/i, '');
      const splitPlusRe = new RegExp(`(?:^|/)${hNum}\\+`);
      if (String(tok.lemma || '').includes('+') || tokens.some(t => splitPlusRe.test(String(t.lemma || '')))) {
        result.deferred.push({ vk, arPos: r.arPos, arWord: r.arWord, reason: 'DEFERRED_OSHB_SPLIT_COMPOUND_NAME' });
        continue;
      }
      if (!oshbHeadMatchesStrongs(r.strongsId, tok.lemma)) {
        result.deferred.push({ vk, arPos: r.arPos, arWord: r.arWord, reason: 'DEFERRED_OSHB_NON_HEAD_MATCH' });
        continue;
      }
    }

    // Guard 2: Strict contextual uniqueness in verse (srcOcc === 1 && arOcc === 1, + TR parity for Greek)
    const arOcc = strongsCnt.get(r.strongsId) || 0;
    const srcOcc = isGreek
      ? tokens.filter(t => greekStrongsMatchesLemma(r.strongsId, t.lemma, strongsLexicon)).length
      : tokens.filter(t => oshbHeadMatchesStrongs(r.strongsId, t.lemma)).length;
    if (arOcc !== 1 || srcOcc !== 1) {
      result.deferred.push({ vk, arPos: r.arPos, arWord: r.arWord, reason: 'DEFERRED_REPEATED_IN_VERSE' });
      continue;
    }
    if (isGreek && trTokens && trTokens.length > 0) {
      const trOcc = trTokens.filter(t => t.strongsId && t.strongsId.toUpperCase() === r.strongsId).length;
      if (trOcc !== 1) {
        result.deferred.push({ vk, arPos: r.arPos, arWord: r.arWord, reason: 'DEFERRED_TR_SBLGNT_PARITY_MISMATCH' });
        continue;
      }
    }

    // Guard 3: Clean-anchor monotonicity
    const prevClean = [...cleanAnchors].reverse().find(a => a.arPos < r.arPos);
    const nextClean = cleanAnchors.find(a => a.arPos > r.arPos);
    if ((prevClean && prevClean.origPos >= r.origPos) || (nextClean && nextClean.origPos <= r.origPos)) {
      result.deferred.push({ vk, arPos: r.arPos, arWord: r.arWord, reason: 'DEFERRED_MONOTONICITY_CROSSING' });
      continue;
    }

    // Guard 4: Arabic contextual guards + clean-corpus semantic witness >= 2
    const targetMorph = tok.morph;
    const derived = deriveCanonicalMorphFields(lang, targetMorph);
    if (!derived || !derived.morphPos) {
      result.deferred.push({ vk, arPos: r.arPos, arWord: r.arWord, reason: 'DEFERRED_UNPARSEABLE_MORPH' });
      continue;
    }

    const guardErr = checkFullContextualGuards(r, tok, derived, isGreek, witnessIdx);
    if (guardErr) {
      result.deferred.push({ vk, arPos: r.arPos, arWord: r.arWord, reason: `DEFERRED_CONTEXTUAL_GUARD:${guardErr}` });
      continue;
    }

    const witnessCount = getCleanWitnessCount(witnessIdx, r.arWord, r.strongsId);
    if (witnessCount < minCleanWitness) {
      result.deferred.push({ vk, arPos: r.arPos, arWord: r.arWord, reason: 'DEFERRED_INSUFFICIENT_SEMANTIC_WITNESS' });
      continue;
    }

    // Guard 5: Build canonical post-link fields (preserving Sp suffix fields when needed)
    const targetLocator = isGreek
      ? `SBLGNT:B${book}.C${ch}.V${vs}.w${tok.index}`
      : `OSHB:B${book}.C${bhsCh}.V${bhsVs}.w${tok.index}`;
    const targetVerifiedSource = isGreek ? 'morphgnt_sblgnt' : 'oshb_wlc';
    const targetMorphSource = isGreek ? 'morphgnt_sblgnt' : 'oshb_wlc';
    const targetOrigSurface = isGreek ? tok.surfaceClean : tok.text;

    let targetOrigWord;
    if (isGreek) {
      targetOrigWord = tok.lemma;
    } else {
      const lexW = strongsHebrewMap.get(r.strongsId) || (strongsLexicon.get(r.strongsId)?.word) || r.origWord;
      targetOrigWord = lexW;
    }
    if (!targetOrigWord || !targetOrigSurface) {
      result.deferred.push({ vk, arPos: r.arPos, arWord: r.arWord, reason: 'DEFERRED_MISSING_CANONICAL_WORD_OR_SURFACE' });
      continue;
    }

    // For Hebrew/Aramaic tokens with Sp pronominal suffix, preserve existing person/gender/number if derived left them null
    const hasSpSuffix = !isGreek && /\/Sp\d/.test(targetMorph);
    const finalPerson = (hasSpSuffix && !derived.morphPerson && r.morphPerson) ? r.morphPerson : derived.morphPerson;
    const finalGender = (hasSpSuffix && !derived.morphGender && r.morphGender) ? r.morphGender : derived.morphGender;
    const finalNumber = (hasSpSuffix && !derived.morphNumber && r.morphNumber) ? r.morphNumber : derived.morphNumber;

    // Check if there is an actual change
    const after = {
      strongsId: r.strongsId,
      origPos: tok.index,
      origWord: targetOrigWord,
      origSurface: targetOrigSurface,
      origMorph: targetMorph,
      morphPos: derived.morphPos,
      morphStem: derived.morphStem || null,
      morphTense: derived.morphTense || null,
      morphVoice: derived.morphVoice || null,
      morphMood: derived.morphMood || null,
      morphPerson: finalPerson || null,
      morphNumber: finalNumber || null,
      morphGender: finalGender || null,
      morphCase: derived.morphCase || null,
      verifiedLocator: targetLocator,
      verifiedSource: targetVerifiedSource,
      morphSource: targetMorphSource,
      origWordLang: lang,
      relationType: r.relationType || null,
      grammarNotes: null
    };

    // Preserve ALL existing secondary WMS rows; update ONLY primary WMS row!
    const secondaryWms = (r.existingWms || []).filter(w => w.role !== 'primary');
    const primaryComp = {
      order: 1,
      role: 'primary',
      strongsId: r.strongsId,
      comp: targetOrigSurface,
      pos: tok.index,
      morph: targetMorph,
      morphSource: targetMorphSource
    };
    const wmsPlan = {
      primary: primaryComp,
      preservedSecondaryCount: secondaryWms.length
    };

    result.accepted.push({
      vk, lang, rule: 'V14-VERIFIED-UNIQUE-MORPH',
      id: r.id, arPos: r.arPos, arWord: r.arWord,
      cleanWitnessCount: witnessCount,
      before: snapshotRow(r),
      after,
      wmsPlan,
      sourceWitness: {
        edition: targetMorphSource,
        locator: targetLocator,
        tokenSurface: targetOrigSurface,
        tokenLemma: tok.lemma,
        tokenMorph: targetMorph
      }
    });
  }

  return result;
}

function buildRecordSql(rec) {
  const a = rec.after;
  const p = rec.wmsPlan.primary;
  const stmts = [];
  stmts.push(`UPDATE word_mappings SET
    orig_word = ${sqlVal(a.origWord)},
    orig_surface = ${sqlVal(a.origSurface)},
    orig_morphology = ${sqlVal(a.origMorph)},
    morph_pos = ${sqlVal(a.morphPos)},
    morph_stem = ${sqlVal(a.morphStem)},
    morph_tense = ${sqlVal(a.morphTense)},
    morph_voice = ${sqlVal(a.morphVoice)},
    morph_mood = ${sqlVal(a.morphMood)},
    morph_person = ${sqlVal(a.morphPerson)},
    morph_number = ${sqlVal(a.morphNumber)},
    morph_gender = ${sqlVal(a.morphGender)},
    morph_case = ${sqlVal(a.morphCase)},
    verified_locator = ${sqlVal(a.verifiedLocator)},
    verified_source = ${sqlVal(a.verifiedSource)},
    morph_source = ${sqlVal(a.morphSource)},
    orig_word_lang = ${sqlVal(a.origWordLang)}
    WHERE id = ${sqlVal(rec.id)};`);

  // Strictly preserve all secondary WMS rows — ONLY replace/upsert the primary row!
  stmts.push(`DELETE FROM word_mapping_strongs WHERE mapping_id = ${sqlVal(rec.id)} AND link_role = 'primary';`);
  stmts.push(`INSERT INTO word_mapping_strongs (mapping_id, strongs_id, link_order, link_role, orig_component, orig_word_position, orig_morphology, morph_source)
    VALUES (${sqlVal(rec.id)}, ${sqlVal(p.strongsId)}, 1, 'primary', ${sqlVal(p.comp)}, ${p.pos}, ${sqlVal(p.morph)}, ${sqlVal(p.morphSource)});`);

  return stmts.join('\n');
}

function loadAllVerseRows(dbPath) {
  const sqlite = getSqlitePath(ROOT);
  const tmpWms = path.join(ROOT, 'scratch/tmp_v114_wms.tsv');
  execFileSync(sqlite, [dbPath], {
    input: `.mode tabs\n.output ${tmpWms.replace(/\\/g, '/')}\nSELECT mapping_id, link_order, COALESCE(link_role,''), COALESCE(strongs_id,''), COALESCE(orig_component,''), COALESCE(orig_word_position,''), COALESCE(orig_morphology,''), COALESCE(morph_source,'') FROM word_mapping_strongs ORDER BY mapping_id, link_order;\n.output stdout\n`,
    encoding: 'utf8'
  });
  const wmsByMapping = new Map();
  for (const line of fs.readFileSync(tmpWms, 'utf8').replace(/\r/g, '').split('\n')) {
    if (!line) continue;
    const [mid, orderStr, role, sid, comp, posStr, morph, msrc] = line.split('\t');
    let arr = wmsByMapping.get(mid);
    if (!arr) { arr = []; wmsByMapping.set(mid, arr); }
    arr.push({ order: +orderStr, role, sid, comp: comp || null, pos: posStr ? +posStr : null, morph: morph || null, msrc: msrc || null });
  }
  try { fs.unlinkSync(tmpWms); } catch (_) {}

  const tmpWm = path.join(ROOT, 'scratch/tmp_v114_wm.tsv');
  execFileSync(sqlite, [dbPath], {
    input: `.mode tabs\n.output ${tmpWm.replace(/\\/g, '/')}\nSELECT vr.book_id, vr.chapter_num, vr.verse_num, wm.id, wm.ar_word_position, wm.ar_word, COALESCE(wm.strongs_id,''), COALESCE(wm.orig_word_position,''), COALESCE(wm.orig_word,''), COALESCE(wm.orig_surface,''), COALESCE(wm.orig_morphology,''), COALESCE(wm.morph_pos,''), COALESCE(wm.morph_stem,''), COALESCE(wm.morph_tense,''), COALESCE(wm.morph_voice,''), COALESCE(wm.morph_mood,''), COALESCE(wm.morph_person,''), COALESCE(wm.morph_number,''), COALESCE(wm.morph_gender,''), COALESCE(wm.morph_case,''), COALESCE(wm.verified_locator,''), COALESCE(wm.verified_source,''), COALESCE(wm.morph_source,''), COALESCE(wm.orig_word_lang,''), COALESCE(wm.relation_type,''), COALESCE(replace(replace(wm.grammar_notes, char(10), ' '), char(9), ' '),'') FROM word_mappings wm JOIN verses vr ON vr.id = wm.verse_id ORDER BY vr.book_id, vr.chapter_num, vr.verse_num, wm.ar_word_position;\n.output stdout\n`,
    encoding: 'utf8'
  });
  const byVerse = new Map();
  const allRows = [];
  for (const line of fs.readFileSync(tmpWm, 'utf8').replace(/\r/g, '').split('\n')) {
    if (!line) continue;
    const p = line.split('\t');
    const vk = `${p[0]}:${p[1]}:${p[2]}`;
    const wms = wmsByMapping.get(p[3]) || [];
    const row = {
      bookId: +p[0], chapterNum: +p[1], verseNum: +p[2],
      id: p[3], arPos: +p[4], arWord: p[5] || '', strongsId: p[6] || '',
      origPos: p[7] === '' ? null : +p[7],
      origWord: p[8] || '', origSurface: p[9] || '', origMorph: p[10] || '',
      morphPos: p[11] || '', morphStem: p[12] || '', morphTense: p[13] || '',
      morphVoice: p[14] || '', morphMood: p[15] || '', morphPerson: p[16] || '',
      morphNumber: p[17] || '', morphGender: p[18] || '', morphCase: p[19] || '',
      verifiedLocator: p[20] || '', verifiedSource: p[21] || '', morphSource: p[22] || '',
      origWordLang: p[23] || '', relationType: p[24] || '', grammarNotes: p[25] || '',
      existingWms: wms,
      primaryWmsCount: wms.filter(w => w.role === 'primary').length
    };
    allRows.push(row);
    if (!byVerse.has(vk)) byVerse.set(vk, []);
    byVerse.get(vk).push(row);
  }
  try { fs.unlinkSync(tmpWm); } catch (_) {}
  return { byVerse, allRows };
}

function runFullIsolated() {
  const baseSha = crypto.createHash('sha256').update(fs.readFileSync(BASE_DB)).digest('hex');
  console.log(`[Engine v1.14] Base v395 DB SHA-256: ${baseSha}`);
  const protectedVerses = loadProtectedAdjudicatedVerses();
  const protBefore = computeProtectedRegistryFingerprint(BASE_DB, protectedVerses);

  const statusTsv = path.join(ROOT, 'scratch/status_434351_v395_baseline.tsv');
  if (!fs.existsSync(statusTsv)) throw new Error('Missing scratch/status_434351_v395_baseline.tsv');
  const statusMap = new Map();
  for (const line of fs.readFileSync(statusTsv, 'utf8').trim().split(/\r?\n/)) {
    const f = line.split('\t');
    statusMap.set(f[0], { overall: f[3] === '1', lexical: f[4] === '1', lemmaSurface: f[5] === '1', morphology: f[6] === '1', sourceLocator: f[7] === '1' });
  }

  const sources = loadAllSources();
  const lexicon = loadStrongsLexicon(BASE_DB);
  const { byVerse, allRows } = loadAllVerseRows(BASE_DB);
  const witnessIdx = buildCleanCorpusWitnessIndex(allRows, statusMap);

  const acceptedAll = [];
  const deferralCounts = {};
  const byLang = { hebrew: 0, aramaic: 0, greek: 0 };
  const eligibleVerses = new Set();

  for (const [vk, rows] of byVerse.entries()) {
    const first = rows[0];
    const lang = first.bookId <= 39
      ? (isBiblicalAramaicVerse(first.bookId, first.chapterNum, first.verseNum) ? 'aramaic' : 'hebrew')
      : 'greek';
    const res = evaluateVerseV14(
      { book: first.bookId, ch: first.chapterNum, vs: first.verseNum, lang, name: vk },
      rows, sources, lexicon,
      { protectedVerseKeys: protectedVerses, statusMap, witnessIdx, minCleanWitness: 2 }
    );
    if (res.accepted.length > 0 || res.deferred.length > 0) eligibleVerses.add(vk);
    for (const d of res.deferred) {
      deferralCounts[d.reason] = (deferralCounts[d.reason] || 0) + 1;
    }
    for (const a of res.accepted) {
      acceptedAll.push(a);
      byLang[a.lang]++;
    }
  }

  fs.copyFileSync(BASE_DB, ISO_DB);
  const sqlParts = ['BEGIN TRANSACTION;'];
  const diffLines = [];
  for (const rec of acceptedAll) {
    sqlParts.push(buildRecordSql(rec));
    diffLines.push(JSON.stringify(rec));
  }
  sqlParts.push('COMMIT;');

  const sqlFile = path.join(ROOT, 'scratch/apply_engine_v1_14.sql');
  fs.writeFileSync(sqlFile, sqlParts.join('\n') + '\n', 'utf8');
  const sqlite = getSqlitePath(ROOT);
  execFileSync(sqlite, [ISO_DB, `.read ${sqlFile.replace(/\\/g, '/')}`], { encoding: 'utf8' });

  const diffContent = diffLines.join('\n') + '\n';
  fs.writeFileSync(DIFF_PATH, diffContent, 'utf8');
  const diffSha = crypto.createHash('sha256').update(diffContent).digest('hex');
  const isoSha = crypto.createHash('sha256').update(fs.readFileSync(ISO_DB)).digest('hex');
  const baseShaAfter = crypto.createHash('sha256').update(fs.readFileSync(BASE_DB)).digest('hex');
  const protAfter = computeProtectedRegistryFingerprint(ISO_DB, protectedVerses);

  const isHex64 = s => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s);
  const protectedIdentical =
    isHex64(protBefore.wordMappingsSha256) &&
    isHex64(protAfter.wordMappingsSha256) &&
    isHex64(protBefore.wordMappingStrongsSha256) &&
    isHex64(protAfter.wordMappingStrongsSha256) &&
    protBefore.protectedVerseCount === 92 &&
    protAfter.protectedVerseCount === 92 &&
    protBefore.protectedRowCount === 1477 &&
    protAfter.protectedRowCount === 1477 &&
    protBefore.wordMappingsSha256 === protAfter.wordMappingsSha256 &&
    protBefore.wordMappingStrongsSha256 === protAfter.wordMappingStrongsSha256;
  if (!protectedIdentical) {
    throw new Error('FATAL: Protected 92-verse registry fingerprint mismatch!');
  }

  const multiPrim = Number(execFileSync(sqlite, [ISO_DB, "SELECT COUNT(*) FROM (SELECT mapping_id FROM word_mapping_strongs WHERE link_role='primary' GROUP BY mapping_id HAVING COUNT(*) > 1);"], { encoding: 'utf8' }).trim());
  const secondaryPreservedCount = acceptedAll.reduce((s, r) => s + r.wmsPlan.preservedSecondaryCount, 0);

  const summary = {
    engineVersion: 'v1.14.1',
    pattern: 'V14-VERIFIED-UNIQUE-MORPH',
    baseDbSha256: baseSha,
    baseDbUntouched: baseSha === baseShaAfter,
    isolatedDbSha256: isoSha,
    diffLogPath: 'scripts/engine_v1_14_frozen_diff.jsonl',
    diffLogSha256: diffSha,
    totalEligibleVerses: eligibleVerses.size,
    totalModifiedRecords: acceptedAll.length,
    totalModifiedVerses: new Set(acceptedAll.map(a => a.vk)).size,
    byLanguage: byLang,
    preservedSecondaryWmsComponentsOnModifiedRows: secondaryPreservedCount,
    deferralReasons: deferralCounts,
    protectedRegistry92VersesIdentical: protectedIdentical,
    protectedRegistryWordMappingsSha256: protAfter.wordMappingsSha256,
    protectedRegistryWmsSha256: protAfter.wordMappingStrongsSha256,
    protectedRegistryRowCount: protAfter.protectedRowCount,
    multiPrimaryWmsCount: multiPrim
  };

  fs.writeFileSync(SUMMARY_PATH, JSON.stringify(summary, null, 2) + '\n', 'utf8');
  fs.writeFileSync(CANDIDATES_PATH, JSON.stringify({
    eligibleVerses: [...eligibleVerses].sort(),
    modifiedVerses: [...new Set(acceptedAll.map(a => a.vk))].sort(),
    deferralReasons: deferralCounts
  }, null, 2) + '\n', 'utf8');

  console.log(JSON.stringify(summary, null, 2));
}

if (require.main === module) {
  runFullIsolated();
}

module.exports = { evaluateVerseV14 };
