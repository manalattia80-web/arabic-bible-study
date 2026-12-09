/**
 * scripts/engine_v1_19_inventory_and_candidates.cjs
 *
 * Read-only Engine v1.19 Phase-1 diagnostic on approved v399 DB (scratch/v399_approved_backup.db):
 *   1. Updated full inventory of all 248,142 remaining alerts by language & structural cause.
 *   2. Exact per-row audit of the 19 v1.18.1-moved rows that passed lexical+sourceLocator but
 *      remained alerted on morphology or lemmaSurface.
 *   3. Re-evaluation of previously deferred v1.18.1 strict-pool verses under the enriched v399
 *      clean corpus (186,209 clean records) with the EXACT same v1.18.1 acceptance guards.
 *   4. Candidate counts for the next high-impact general batch (non-monotonic full-verse exact-triple
 *      bijection under the exact same v1.18.1 contextual + old-locator guards).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const {
  loadAllSources,
  OT_BOOK_MAP,
  TR_BOOK_OSIS_MAP,
  getBhsChapterVerse,
  isBiblicalAramaicVerse,
  verifyHebrewStrongsAgainstLemma,
  greekStrongsMatchesLemma,
  canonHebSurface,
  normGreekWord,
  findOshbCompoundSpanAt,
  deriveCanonicalMorphFields
} = require('./full_66_books_audit_helpers.cjs');
const {
  getSqlitePath,
  buildCleanCorpusWitnessIndex,
  checkFullContextualGuards
} = require('./engine_v1_11_atomic_closed_pair_swap.cjs');
const { loadProtectedAdjudicatedVerses } = require('./protected_adjudicated_registry.cjs');
const {
  evaluateVerseStrictMonotonicExactTriple,
  validateOldLocatorIdentity,
  getCleanWitnessCount,
  parseLocatorPositions
} = require('./engine_v1_18_strict_monotonic_exact_triple.cjs');

const ROOT = path.resolve(__dirname, '..');
const V399_DB = path.join(ROOT, 'scratch/v399_approved_backup.db');
const AUDITOR = path.join(ROOT, 'scripts/audit_full_66_books_readonly.cjs');
const STATUS_DUMP = path.join(ROOT, 'scratch/combined_v399_candidate_status.tsv');
const V18_DIFF = path.join(ROOT, 'scripts/engine_v1_18_frozen_diff.jsonl');
const REPORT_PATH = path.join(ROOT, 'scripts/engine_v1_19_inventory_and_candidates_report.json');
const sqlitePath = getSqlitePath(ROOT);

function sha256File(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

const v399Sha = sha256File(V399_DB);
if (v399Sha !== 'f6aa0fd63a24a48e7c15afa786f828cede98183274ba1488feb5a33221c0dbe5') {
  throw new Error(`v399 DB SHA mismatch: ${v399Sha}`);
}

if (!fs.existsSync(STATUS_DUMP)) {
  console.log('Running frozen 4-axis auditor on v399...');
  execFileSync(process.execPath, [AUDITOR, '--dump-status', STATUS_DUMP], {
    env: { ...process.env, AUDIT_DB_PATH: V399_DB },
    maxBuffer: 64 * 1024 * 1024
  });
}

const statusMap = new Map();
for (const l of fs.readFileSync(STATUS_DUMP, 'utf8').split('\n')) {
  if (!l.trim()) continue;
  const [id, , , overall, lex, surf, morph, loc] = l.split('\t');
  statusMap.set(id, {
    overall: overall === '1', lexical: lex === '1', lemmaSurface: surf === '1', morphology: morph === '1', sourceLocator: loc === '1'
  });
}

function queryToFile(sql, outPath) {
  const sf = outPath + '.sql';
  fs.writeFileSync(sf, `.mode list\n.separator "|"\n.output ${outPath.replace(/\\/g, '/')}\n${sql}\n.output stdout\n`, 'utf8');
  try {
    execFileSync(sqlitePath, [V399_DB], { input: `.read ${sf.replace(/\\/g, '/')}\n`, maxBuffer: 128 * 1024 * 1024 });
    return fs.readFileSync(outPath, 'utf8');
  } finally {
    try { fs.unlinkSync(sf); } catch (_) {}
    try { fs.unlinkSync(outPath); } catch (_) {}
  }
}

console.log('Loading OSHB/SBLGNT sources, protected registry, and v399 DB rows...');
const { oshbByBook, sblByBook } = loadAllSources();
const protectedSet = loadProtectedAdjudicatedVerses();

const wmsRaw = queryToFile(`
  SELECT rowid, mapping_id, COALESCE(strongs_id,''), COALESCE(link_role,''), COALESCE(orig_word_position,'')
  FROM word_mapping_strongs ORDER BY mapping_id, link_order;
`, path.join(ROOT, 'scratch/tmp_v19_wms.txt'));
const wmsByMapping = new Map();
for (const l of wmsRaw.split('\n')) {
  if (!l) continue;
  const [rid, mid, sid, role, opos] = l.split('|');
  if (!wmsByMapping.has(mid)) wmsByMapping.set(mid, []);
  wmsByMapping.get(mid).push({ id: rid, strongsId: sid || null, role: role || null, origPos: opos ? parseInt(opos, 10) : null });
}

const wmRaw = queryToFile(`
  SELECT vr.book_id, vr.chapter_num, vr.verse_num, wm.id, wm.ar_word_position, wm.ar_word,
         COALESCE(wm.strongs_id,''), COALESCE(wm.orig_word_position,''), COALESCE(wm.verified_locator,''),
         COALESCE(wm.orig_surface,''), COALESCE(wm.orig_morphology,''), COALESCE(wm.morph_pos,''),
         COALESCE(wm.morph_case,''), COALESCE(wm.morph_person,''), COALESCE(wm.morph_gender,''),
         COALESCE(wm.morph_number,''), COALESCE(wm.morph_source,''), COALESCE(wm.verified_source,''),
         COALESCE(wm.relation_type,''), COALESCE(wm.orig_word,'')
  FROM verses vr
  JOIN word_mappings wm ON wm.verse_id = vr.id
  ORDER BY vr.book_id, vr.chapter_num, vr.verse_num, wm.ar_word_position;
`, path.join(ROOT, 'scratch/tmp_v19_wm.txt'));

const allRows = [];
const versesMap = new Map();
const rowById = new Map();
for (const l of wmRaw.split('\n')) {
  if (!l) continue;
  const p = l.split('|');
  const b = parseInt(p[0], 10), ch = parseInt(p[1], 10), vs = parseInt(p[2], 10);
  const vk = `${b}:${ch}:${vs}`;
  const row = {
    book: b, ch, vs, vk,
    id: p[3], arPos: parseInt(p[4], 10), arWord: p[5],
    strongsId: p[6] || null, origPos: p[7] ? parseInt(p[7], 10) : null,
    locator: p[8] || null, origSurface: p[9] || null, origMorph: p[10] || null,
    morphPos: p[11] || null, morphCase: p[12] || null, morphPerson: p[13] || null,
    morphGender: p[14] || null, morphNumber: p[15] || null,
    morphSource: p[16] || null, verifiedSource: p[17] || null,
    relType: p[18] || null, origWord: p[19] || null,
    wms: wmsByMapping.get(p[3]) || [],
    st: statusMap.get(p[3])
  };
  allRows.push(row);
  rowById.set(row.id, row);
  if (!versesMap.has(vk)) versesMap.set(vk, { book: b, ch, vs, rows: [] });
  versesMap.get(vk).rows.push(row);
}

// --- PART 1: Updated Full 248,142 Inventory on v399 ---
const buckets = {
  G1_VERIFIED_LINK_MORPH_OR_SURFACE_ONLY: { hebrew: 0, aramaic: 0, greek: 0 },
  G2_LEXICAL_PASS_LOCATOR_FAIL: { hebrew: 0, aramaic: 0, greek: 0 },
  G3_DISPLACED_UNIQUE_FREE_TARGET: { hebrew: 0, aramaic: 0, greek: 0 },
  G4_DISPLACED_UNIQUE_OCCUPIED_BY_ALERTED: { hebrew: 0, aramaic: 0, greek: 0 },
  G5_DISPLACED_REPEATED_IN_SOURCE: { hebrew: 0, aramaic: 0, greek: 0 },
  G6_STRONGS_ABSENT_FROM_SOURCE_VERSE: { hebrew: 0, aramaic: 0, greek: 0 },
  G7_MISSING_STRONGS_NON_SYNTACTIC: { hebrew: 0, aramaic: 0, greek: 0 },
  G8_AR_SYNTACTIC_ALERTED: { hebrew: 0, aramaic: 0, greek: 0 },
  G9_PROTECTED_VERSES: { hebrew: 0, aramaic: 0, greek: 0 }
};
const g1Sub = { morphOnly: 0, surfOnly: 0, bothMorphAndSurf: 0, byLang: { hebrew: 0, aramaic: 0, greek: 0 } };
const g2Sub = { badOrMissingLocator: 0, duplicateCollision: 0, wmsSyncOnly: 0 };
let totalAlerted = 0;

for (const [vk, vObj] of versesMap.entries()) {
  const { book, ch, vs, rows } = vObj;
  const lang = book >= 40 ? 'greek' : (isBiblicalAramaicVerse(book, ch, vs) ? 'aramaic' : 'hebrew');
  const bk = book <= 39 ? OT_BOOK_MAP[book] : TR_BOOK_OSIS_MAP[book];
  const isProt = protectedSet.has(vk);

  let tokens = null;
  if (book <= 39) {
    const [bhsC, bhsV] = getBhsChapterVerse(book, ch, vs);
    tokens = oshbByBook[book] ? oshbByBook[book].get(`${bk}.${bhsC}.${bhsV}`) : null;
  } else {
    tokens = sblByBook[book] ? sblByBook[book].get(`${ch}:${vs}`) : null;
  }

  const occByPos = new Map();
  const arStrongsCnt = new Map();
  for (const r of rows) {
    const isSynt = r.morphPos === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'));
    if (!isSynt && r.origPos) {
      if (!occByPos.has(r.origPos)) occByPos.set(r.origPos, []);
      occByPos.get(r.origPos).push(r);
    }
    if (r.strongsId) arStrongsCnt.set(r.strongsId, (arStrongsCnt.get(r.strongsId) || 0) + 1);
  }

  for (const r of rows) {
    if (!r.st || r.st.overall) continue;
    totalAlerted++;
    if (isProt) { buckets.G9_PROTECTED_VERSES[lang]++; continue; }
    const isSynt = r.morphPos === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'));
    if (isSynt) { buckets.G8_AR_SYNTACTIC_ALERTED[lang]++; continue; }
    if (!r.strongsId) { buckets.G7_MISSING_STRONGS_NON_SYNTACTIC[lang]++; continue; }

    if (r.st.lexical && r.st.sourceLocator) {
      buckets.G1_VERIFIED_LINK_MORPH_OR_SURFACE_ONLY[lang]++;
      g1Sub.byLang[lang]++;
      if (!r.st.morphology && r.st.lemmaSurface) g1Sub.morphOnly++;
      else if (r.st.morphology && !r.st.lemmaSurface) g1Sub.surfOnly++;
      else g1Sub.bothMorphAndSurf++;
      continue;
    }
    if (r.st.lexical && !r.st.sourceLocator) {
      buckets.G2_LEXICAL_PASS_LOCATOR_FAIL[lang]++;
      if (!r.locator || !/^(OSHB|SBLGNT|TR):B\d+\.C\d+\.V\d+\.w\d+/.test(r.locator)) g2Sub.badOrMissingLocator++;
      else if ((occByPos.get(r.origPos) || []).length > 1) g2Sub.duplicateCollision++;
      else g2Sub.wmsSyncOnly++;
      continue;
    }
    if (!tokens || !tokens.length) { buckets.G6_STRONGS_ABSENT_FROM_SOURCE_VERSE[lang]++; continue; }
    const matchingToks = [];
    for (const t of tokens) {
      if (lang === 'greek') {
        if (t.lemma && greekStrongsMatchesLemma(r.strongsId, t.lemma)) matchingToks.push(t);
      } else {
        if (t.lemma && !findOshbCompoundSpanAt(tokens, t.index) && verifyHebrewStrongsAgainstLemma(r.strongsId, t.lemma, r.origMorph || t.morph)) matchingToks.push(t);
      }
    }
    if (matchingToks.length === 0) buckets.G6_STRONGS_ABSENT_FROM_SOURCE_VERSE[lang]++;
    else if (matchingToks.length === 1 && arStrongsCnt.get(r.strongsId) === 1) {
      const occ = occByPos.get(matchingToks[0].index) || [];
      if (occ.length === 0) buckets.G3_DISPLACED_UNIQUE_FREE_TARGET[lang]++;
      else buckets.G4_DISPLACED_UNIQUE_OCCUPIED_BY_ALERTED[lang]++;
    } else {
      buckets.G5_DISPLACED_REPEATED_IN_SOURCE[lang]++;
    }
  }
}

const bucketSummary = {};
for (const [k, v] of Object.entries(buckets)) {
  bucketSummary[k] = { total: v.hebrew + v.aramaic + v.greek, ...v };
}

// --- PART 2: Inspect the 19 v1.18.1-moved rows that remained alerted on v399 ---
const v18DiffRows = fs.readFileSync(V18_DIFF, 'utf8').trim().split('\n').map(JSON.parse);
const nineteenAnalysis = [];
for (const d of v18DiffRows) {
  const r = rowById.get(d.id);
  if (!r || !r.st || r.st.overall) continue;
  const lang = r.book >= 40 ? 'greek' : (isBiblicalAramaicVerse(r.book, r.ch, r.vs) ? 'aramaic' : 'hebrew');
  const bk = r.book <= 39 ? OT_BOOK_MAP[r.book] : TR_BOOK_OSIS_MAP[r.book];
  let tok = null;
  if (r.book <= 39) {
    const [bhsC, bhsV] = getBhsChapterVerse(r.book, r.ch, r.vs);
    const toks = oshbByBook[r.book]?.get(`${bk}.${bhsC}.${bhsV}`);
    tok = toks ? toks.find(t => t.index === r.origPos) : null;
  } else {
    const toks = sblByBook[r.book]?.get(`${r.ch}:${r.vs}`);
    tok = toks ? toks.find(t => t.index === r.origPos) : null;
  }
  const derived = tok ? deriveCanonicalMorphFields(lang, tok.morph, false, r) : null;
  nineteenAnalysis.push({
    ref: `${bk} ${r.ch}:${r.vs} #${r.arPos}`,
    vk: r.vk,
    id: r.id,
    lang,
    arWord: r.arWord,
    strongsId: r.strongsId,
    locator: r.locator,
    failingAxes: {
      lexical: r.st.lexical,
      lemmaSurface: r.st.lemmaSurface,
      morphology: r.st.morphology,
      sourceLocator: r.st.sourceLocator
    },
    current: {
      origWord: r.origWord,
      origSurface: r.origSurface,
      origMorph: r.origMorph,
      morphPos: r.morphPos,
      morphCase: r.morphCase,
      morphPerson: r.morphPerson,
      morphGender: r.morphGender,
      morphNumber: r.morphNumber
    },
    sourceToken: tok ? { surface: tok.text || tok.surfaceClean, lemma: tok.lemma, morph: tok.morph } : null,
    canonicalDerived: derived
  });
}

// --- PART 3: Re-evaluate v1.18.1 Strict Monotonic Pool under enriched v399 clean corpus (186,209) ---
console.log('Building enriched v399 clean-corpus witness index (186,209 clean records)...');
const v399WitnessIdx = buildCleanCorpusWitnessIndex(allRows, statusMap);

const reevalStrict = {
  strictPoolVerses: 0, strictPoolRows: 0,
  newlyAcceptedVerses: 0, newlyAcceptedRows: 0, byLang: { hebrew: 0, aramaic: 0, greek: 0 },
  newlyAcceptedSamples: [],
  stillDeferredByReasonVerses: {},
  stillDeferredByReasonRows: {}
};

for (const [vk, vObj] of versesMap.entries()) {
  const { book, ch, vs, rows } = vObj;
  const lang = book >= 40 ? 'greek' : (isBiblicalAramaicVerse(book, ch, vs) ? 'aramaic' : 'hebrew');
  const bk = book <= 39 ? OT_BOOK_MAP[book] : TR_BOOK_OSIS_MAP[book];
  let tokens = null, bhsCh = ch, bhsVs = vs;
  if (book <= 39) {
    [bhsCh, bhsVs] = getBhsChapterVerse(book, ch, vs);
    tokens = oshbByBook[book] ? oshbByBook[book].get(`${bk}.${bhsCh}.${bhsVs}`) : null;
  } else {
    tokens = sblByBook[book] ? sblByBook[book].get(`${ch}:${vs}`) : null;
  }

  const res = evaluateVerseStrictMonotonicExactTriple({
    book, ch, vs, bhsCh, bhsVs, lang, tokens, rows,
    isProtected: protectedSet.has(vk),
    witnessIdx: v399WitnessIdx
  });
  if (res.inStrictPool) {
    reevalStrict.strictPoolVerses++;
    reevalStrict.strictPoolRows += res.poolCount;
    if (res.accepted) {
      reevalStrict.newlyAcceptedVerses++;
      reevalStrict.newlyAcceptedRows += res.moves.length;
      reevalStrict.byLang[lang] += res.moves.length;
      if (reevalStrict.newlyAcceptedSamples.length < 15) {
        reevalStrict.newlyAcceptedSamples.push({
          ref: `${bk} ${ch}:${vs}`, vk, lang,
          moves: res.moves.map(m => `#${m.arPos} ${m.arWord} (${m.strongsId}, w${m.fromPos}->w${m.toPos}, witness=${m.cleanWitnessCount})`)
        });
      }
    } else {
      const rk = res.reason || 'UNKNOWN';
      reevalStrict.stillDeferredByReasonVerses[rk] = (reevalStrict.stillDeferredByReasonVerses[rk] || 0) + 1;
      reevalStrict.stillDeferredByReasonRows[rk] = (reevalStrict.stillDeferredByReasonRows[rk] || 0) + res.poolCount;
    }
  }
}

// --- PART 4: Also count Non-Monotonic Full-Verse Exact-Triple Bijection (with SAME v1.18.1 old-locator + contextual + witness guards!) ---
const AR_VALID_CONJ_RE = /^(?:[وف])?(?:و|ف|ثم|او|ام|بل|لكن|اما|ايضا|كي|لكي|لئلا|حتى|اذا|اذ|لو|لولا|كما|بينما|لما|انما|حيث|الا|(?:ل|ب)?ان(?:ي|ني|ك|كم|كن|كما|ه|ها|هم|هن|هما|نا)?|لكن(?:ي|ني|ك|كم|كن|كما|ه|ها|هم|هن|هما|نا)?)$/;
const { canonArabicWord } = require('./whole_verse_general_repair_engine.cjs');

const nonMonoPool = {
  candidateVerses: 0, candidateRows: 0,
  acceptedVerses: 0, acceptedRows: 0, byLang: { hebrew: 0, aramaic: 0, greek: 0 },
  deferredVerses: 0, deferredRows: 0,
  samples: { hebrew: [], greek: [] }
};

for (const [vk, vObj] of versesMap.entries()) {
  if (protectedSet.has(vk)) continue;
  const { book, ch, vs, rows } = vObj;
  const lang = book >= 40 ? 'greek' : (isBiblicalAramaicVerse(book, ch, vs) ? 'aramaic' : 'hebrew');
  const isGreek = lang === 'greek';
  const bk = book <= 39 ? OT_BOOK_MAP[book] : TR_BOOK_OSIS_MAP[book];
  let tokens = null, bhsCh = ch, bhsVs = vs;
  if (book <= 39) {
    [bhsCh, bhsVs] = getBhsChapterVerse(book, ch, vs);
    tokens = oshbByBook[book] ? oshbByBook[book].get(`${bk}.${bhsCh}.${bhsVs}`) : null;
  } else {
    tokens = sblByBook[book] ? sblByBook[book].get(`${ch}:${vs}`) : null;
  }
  if (!tokens || !tokens.length) continue;

  const nonSynt = rows.filter(r => !(r.morphPos === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'))));
  const cleanRows = nonSynt.filter(r => r.st && r.st.overall);
  const alertedRows = nonSynt.filter(r => r.st && !r.st.overall);
  if (!alertedRows.length) continue;

  const expectedMorphSource = isGreek ? 'morphgnt_sblgnt' : 'oshb_wlc';
  let okPre = true;
  for (const r of alertedRows) {
    if ((r.locator && r.locator.startsWith('TR:')) || r.morphSource === 'morphgnt_tr' || r.verifiedSource === 'morphgnt_tr') { okPre = false; break; }
    if ((r.morphSource && r.morphSource !== expectedMorphSource) || (r.verifiedSource && r.verifiedSource !== expectedMorphSource)) { okPre = false; break; }
    if (r.relType === 'compound_phrase') { okPre = false; break; }
    if (validateOldLocatorIdentity(r, { book, ch, vs, bhsCh, bhsVs, isGreek })) { okPre = false; break; }
    if (!r.wms || r.wms.length !== 1 || r.wms[0].role !== 'primary' || r.wms[0].strongsId !== r.strongsId) { okPre = false; break; }
    if (r.st.lexical || !r.strongsId || !r.origSurface || !r.origMorph) { okPre = false; break; }
  }
  if (!okPre) continue;

  const fixedOccupied = new Set();
  const cleanSpans = [];
  for (const r of cleanRows) {
    const posArr = parseLocatorPositions(r.locator, r.origPos, r.wms);
    for (const p of posArr) fixedOccupied.add(p);
    if (posArr.length) cleanSpans.push({ arPos: r.arPos, minPos: posArr[0], maxPos: posArr[posArr.length - 1] });
  }

  const normSurf = (s) => isGreek ? normGreekWord(s || '') : canonHebSurface(s || '');
  const moves = [];
  let allMatch = true;
  for (const r of alertedRows) {
    const ns = normSurf(r.origSurface);
    const matches = [];
    for (const t of tokens) {
      if (!isGreek && findOshbCompoundSpanAt(tokens, t.index)) continue;
      const lexOk = isGreek ? (t.lemma && greekStrongsMatchesLemma(r.strongsId, t.lemma)) : (t.lemma && verifyHebrewStrongsAgainstLemma(r.strongsId, t.lemma, r.origMorph));
      if (!lexOk) continue;
      const tSurf = isGreek ? normSurf(t.surfaceClean || t.surfaceNorm || t.surfacePunct || t.surface || '') : normSurf(t.text || t.surface || '');
      if (tSurf === ns && (t.morph || '') === r.origMorph) matches.push(t);
    }
    if (matches.length !== 1 || fixedOccupied.has(matches[0].index) || matches[0].index === r.origPos) { allMatch = false; break; }
    moves.push({ r, tok: matches[0], targetPos: matches[0].index });
  }
  if (!allMatch) continue;
  const tSet = new Set(moves.map(m => m.targetPos));
  if (tSet.size !== moves.length) continue;

  // Check if strictly monotonic (already covered by Part 3!) — we only want the NON-MONOTONIC residual here
  const comb = [...cleanSpans, ...moves.map(m => ({ arPos: m.r.arPos, minPos: m.targetPos, maxPos: m.targetPos }))].sort((a, b) => a.arPos - b.arPos);
  let isMono = true;
  for (let i = 1; i < comb.length; i++) if (comb[i].minPos <= comb[i - 1].maxPos) { isMono = false; break; }
  if (isMono) continue;

  nonMonoPool.candidateVerses++;
  nonMonoPool.candidateRows += moves.length;

  let allCtxOk = true;
  for (const m of moves) {
    const derived = deriveCanonicalMorphFields(lang, m.tok.morph, false, m.r);
    if (!derived || !derived.morphPos) { allCtxOk = false; break; }
    if (checkFullContextualGuards(m.r, m.tok, derived, isGreek, v399WitnessIdx)) { allCtxOk = false; break; }
    if (derived.morphPos === 'conjunction') {
      const arC = canonArabicWord(m.r.arWord);
      if (!arC || !AR_VALID_CONJ_RE.test(arC)) { allCtxOk = false; break; }
    }
    if (getCleanWitnessCount(v399WitnessIdx, m.r.arWord, m.r.strongsId) < 1) { allCtxOk = false; break; }
  }
  if (allCtxOk) {
    nonMonoPool.acceptedVerses++;
    nonMonoPool.acceptedRows += moves.length;
    nonMonoPool.byLang[lang] += moves.length;
    if (nonMonoPool.samples[lang] && nonMonoPool.samples[lang].length < 3) {
      nonMonoPool.samples[lang].push({
        ref: `${bk} ${ch}:${vs}`,
        moves: moves.slice(0, 4).map(m => `#${m.r.arPos} ${m.r.arWord} (${m.r.strongsId}, w${m.r.origPos}->w${m.targetPos})`)
      });
    }
  } else {
    nonMonoPool.deferredVerses++;
    nonMonoPool.deferredRows += moves.length;
  }
}

const report = {
  generatedAt: new Date().toISOString(),
  baseDb: `v399 (${v399Sha})`,
  totalAlerted,
  part1_updatedInventory248142: { g1Sub, g2Sub, buckets: bucketSummary },
  part2_nineteenResidualV18Rows: { count: nineteenAnalysis.length, rows: nineteenAnalysis },
  part3_reevalDeferredStrictMonotonicUnderV399: reevalStrict,
  part4_nonMonotonicFullVerseExactTripleCandidates: nonMonoPool
};

fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2) + '\n', 'utf8');
console.log('\n=== ENGINE v1.19 PHASE-1 INVENTORY & CANDIDATES SUMMARY ===');
console.log('Total Alerted on v399:', totalAlerted);
for (const [k, v] of Object.entries(bucketSummary)) {
  console.log(`  ${k}: ${v.total} (heb=${v.hebrew}, ara=${v.aramaic}, grk=${v.greek})`);
}
console.log('G1 sub:', JSON.stringify(g1Sub));
console.log('G2 sub:', JSON.stringify(g2Sub));
console.log('\nPart 2 (19 residual v1.18.1 rows):', nineteenAnalysis.length);
for (const x of nineteenAnalysis) {
  console.log(`  ${x.ref} ${x.arWord} (${x.strongsId}): surfOk=${x.failingAxes.lemmaSurface} morphOk=${x.failingAxes.morphology} | curMorph=${x.current.origMorph} pos=${x.current.morphPos} p=${x.current.morphPerson} g=${x.current.morphGender} n=${x.current.morphNumber} case=${x.current.morphCase} | curSurf=${x.current.origSurface} srcSurf=${x.sourceToken?.surface}`);
}
console.log('\nPart 3 (Re-eval deferred strict monotonic under enriched v399):', JSON.stringify(reevalStrict, null, 2));
console.log('\nPart 4 (Non-monotonic full-verse exact-triple under v1.18.1 guards):', JSON.stringify(nonMonoPool, null, 2));
