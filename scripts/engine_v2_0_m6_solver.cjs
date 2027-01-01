/**
 * engine_v2_0_m6_solver.cjs
 *
 * Engine v2.0 — Milestone 6 (Canonical Strong's Variant Surface Recovery + Multi-Same-Morph
 * Exact-Surface/Non-Clean Disambiguation + Occupied-by-Clean Alt-Lex Recovery + NULL_MORPH Chain Unblock)
 *
 * Built on accredited v1.0.426+426 (`29ff2efd2d1310d9aebd2665cc7cad793eb2f023`,
 * DB SHA-256 `6ca9cbd1f80bb602313c0100ba94e05aa1db38acaf4ff82d407194f540782018`).
 * Strictly inside `scripts/` ONLY — NO edits to `mobile/**` or `.github/**`, NO APK build.
 *
 * Four Pairwise-Disjoint, 100% Standalone Tracks:
 *   - M6A_canonical_strongs_variant_and_chain:
 *       Recovers STRONGS_0_MATCHES_IN_SOURCE rows matching ONLY verified lexically identical
 *       Hebrew/Aramaic Strong's numbering variants (H3390<->H3389 Jerusalem, H3068<->H3069 YHWH,
 *       H136->H113 Adonai/Adon, H6235<->H6240 ten/-teen, H3190->H2895 do good, H2931->H2930 unclean)
 *       with exact consonant surface match inside LIS brackets, plus unblocks chains behind them.
 *   - M6B_exact_surface_and_nonclean_multi_disambig:
 *       Disambiguates EXACT_MORPH_MULTI_SAME_MORPH_IN_VERSE when either (a) excluding tokens
 *       already claimed by CLEAN rows leaves a unique non-clean match (in-bracket or content VSO
 *       dist<=3, crossed<=1), or (b) exact vocalized+cantillated OSHB surface uniquely identifies
 *       1 token inside [L, R], plus unblocks chains waiting behind them.
 *   - M6C_occupied_by_clean_alt_lex_in_bracket:
 *       For alerted rows whose exact-morph match is occupied by a CLEAN row (or contended),
 *       recovers a unique free/unclaimed in-bracket token with the SAME Strong's ID + same core POS
 *       (never touching any clean row, never altering grammar_notes).
 *   - M6D_null_morph_unique_and_chain_unblock:
 *       Unblocks NULL_MORPH_UNIQUE_LEX_IN_VERSE rows (and chains headed by them) when excluding
 *       clean-occupied tokens leaves a unique compatible token inside [L, R] passing all M2-M5
 *       NULL_MORPH guards (Vav parity, consonant overlap, no H4480 on compound, no bare particle on content).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const {
  OT_BOOK_MAP,
  TR_BOOK_OSIS_MAP,
  getBhsChapterVerse,
  isBiblicalAramaicVerse,
  stripHebrewDiacritics,
  verifyHebrewStrongsAgainstLemma,
  greekStrongsMatchesLemma,
  deriveCanonicalMorphFields,
  strongsHebrewMap,
  loadAllSources
} = require('./full_66_books_audit_helpers.cjs');
const { loadProtectedAdjudicatedVerses } = require('./protected_adjudicated_registry.cjs');
const { applyDiffFileToDb } = require('./engine_v2_0_m2_dp_solver.cjs');
const { computeLisAnchors } = require('./engine_v2_0_m3_solver.cjs');
const {
  isContentWordMorph,
  dropCrossings,
  pruneMovesToSafeFixedPoint
} = require('./engine_v2_0_m4_solver.cjs');
const { checkM5NonTrCompatibility } = require('./engine_v2_0_m5_solver.cjs');

const repoRoot = path.resolve(__dirname, '..');
const isWin = process.platform === 'win32';
const sqlitePath = isWin && fs.existsSync(path.join(repoRoot, 'sqlite_dist/sqlite3.exe'))
  ? path.join(repoRoot, 'sqlite_dist/sqlite3.exe')
  : 'sqlite3';
const sha256File = p => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

/**
 * Strictly verified lexically identical Strong's numbering variants (Hebrew/Aramaic/Qere).
 * NEVER includes distinct-meaning homographs like H413/H408, H428/H430, H2008/H2009, H1934/H1931!
 */
const CANONICAL_STRONGS_VARIANTS = new Map([
  ['H3390', new Set(['H3389'])], // יְרוּשָׁלַיִם (Aramaic # -> Hebrew #)
  ['H3389', new Set(['H3390'])],
  ['H3068', new Set(['H3069'])], // יְהוָה <-> יְהֹוִה (YHWH Elohim-pointed)
  ['H3069', new Set(['H3068'])],
  ['H136', new Set(['H113'])],   // אֲדֹנָי -> אָדוֹן (Adonai/Adon)
  ['H6235', new Set(['H6240'])], // עֶשֶׂר <-> עָשָׂר (ten/-teen)
  ['H6240', new Set(['H6235'])],
  ['H3190', new Set(['H2895'])], // יָטַב -> טוֹב (do good/well)
  ['H2931', new Set(['H2930'])]  // טָמֵא (unclean adj/verb)
]);

function extractOshbCoreStrongs(lemma) {
  if (!lemma || lemma.includes('+')) return null;
  const segs = lemma.split('/');
  for (let i = segs.length - 1; i >= 0; i--) {
    const m = segs[i].match(/(\d+)/);
    if (m) return `H${m[1]}`;
  }
  return null;
}

function getCorePos(lang, morph) {
  if (!morph || !morph.trim()) return null;
  const m = morph.trim();
  if (lang === 'greek') return m.slice(0, 2);
  const parts = m.split('/').filter(seg => !/^S[a-z]/i.test(seg));
  if (parts.length === 0) return null;
  return parts[parts.length - 1].replace(/^[HA](?=[A-Z])/, '').slice(0, 1);
}

/**
 * Checks whether a Hebrew/Aramaic STRONGS_0_MATCHES row can be canonically recovered onto `tok`
 * via CANONICAL_STRONGS_VARIANTS + exact consonant surface match + full M5 compatibility check.
 */
function checkM6ACanonicalVariant(lang, row, tok, ctx) {
  if (lang === 'greek') return null;
  const allowedTargets = CANONICAL_STRONGS_VARIANTS.get(row.strongsId);
  if (!allowedTargets) return null;
  if (!tok.lemma || tok.lemma.includes('+')) return null;
  const tokStrongs = extractOshbCoreStrongs(tok.lemma);
  if (!tokStrongs || !allowedTargets.has(tokStrongs)) return null;
  const dbCons = stripHebrewDiacritics(row.origSurface || '');
  const tokCons = stripHebrewDiacritics(tok.text || tok.surface || '');
  if (!dbCons || !tokCons || dbCons !== tokCons) return null;
  // Verify full compatibility under the canonical target Strong's ID
  const virtualRow = { ...row, strongsId: tokStrongs };
  const err = checkM5NonTrCompatibility(lang, virtualRow, tok, ctx, false);
  if (err) return null;
  return tokStrongs;
}

function buildUpdatePayloadM6(lang, row, tok, track, bhsCh, bhsVs, overrideStrongsId = null) {
  const targetPos = tok.index;
  const isGreek = lang === 'greek';
  const finalStrongsId = overrideStrongsId || row.strongsId;
  const rawMorph = tok.morph;
  const derived = deriveCanonicalMorphFields(lang, rawMorph, false, {
    morphPos: isGreek ? null : row.morphPos,
    morphVoice: row.morphVoice,
    morphCase: row.morphCase
  });
  const newSurf = isGreek ? tok.surfaceClean : (tok.text || tok.surface);
  let newOrigWord = isGreek ? (tok.lemma || row.origWord) : row.origWord;
  if (!isGreek && finalStrongsId && strongsHebrewMap.has(finalStrongsId)) {
    const lex = strongsHebrewMap.get(finalStrongsId);
    if (!newOrigWord || overrideStrongsId || stripHebrewDiacritics(newOrigWord) !== stripHebrewDiacritics(lex)) {
      newOrigWord = lex;
    }
  }
  const newMorphSource = isGreek ? 'morphgnt_sblgnt' : 'oshb_wlc';
  const newVerifiedSource = isGreek ? 'morphgnt_sblgnt' : 'oshb_wlc';
  const newLocator = isGreek
    ? `SBLGNT:B${row.bookId}.C${row.chapter}.V${row.verse}.w${targetPos}`
    : `OSHB:B${row.bookId}.C${bhsCh}.V${bhsVs}.w${targetPos}`;
  const bkLabel = isGreek ? TR_BOOK_OSIS_MAP[row.bookId] : OT_BOOK_MAP[row.bookId];
  return {
    id: row.id,
    ref: `${bkLabel} ${row.chapter}:${row.verse} #${row.arPos}`,
    bookId: row.bookId, chapter: row.chapter, verse: row.verse, arPos: row.arPos,
    arWord: row.arWord, lang, strongsId: finalStrongsId, track,
    before: {
      strongs_id: row.strongsId,
      orig_word: row.origWord, orig_surface: row.origSurface, orig_word_lang: row.origWordLang,
      orig_word_position: row.origPos, orig_morphology: row.origMorph,
      morph_pos: row.morphPos || null, morph_stem: row.morphStem || null, morph_tense: row.morphTense || null,
      morph_voice: row.morphVoice || null, morph_mood: row.morphMood || null, morph_person: row.morphPerson || null,
      morph_number: row.morphNumber || null, morph_gender: row.morphGender || null, morph_case: row.morphCase || null,
      morph_source: row.morphSource, verified_source: row.verifiedSource, verified_locator: row.locator,
      grammar_notes: row.grammarNotes,
      wms: row.wms.map(w => ({ rowid: w.rowid, strongs_id: w.strongsId, orig_component: w.surface, orig_morphology: w.morph, morph_source: w.source, link_role: w.role, link_order: w.order, orig_word_position: w.pos }))
    },
    after: {
      strongs_id: finalStrongsId,
      orig_word: newOrigWord, orig_surface: newSurf, orig_word_lang: lang,
      orig_word_position: targetPos, orig_morphology: rawMorph,
      morph_pos: derived.morphPos || null,
      morph_stem: derived.morphStem || null,
      morph_tense: derived.morphTense || null,
      morph_voice: derived.morphVoice || null,
      morph_mood: derived.morphMood || null,
      morph_person: derived.morphPerson || null,
      morph_number: derived.morphNumber || null,
      morph_gender: derived.morphGender || null,
      morph_case: derived.morphCase || null,
      morph_source: newMorphSource, verified_source: newVerifiedSource, verified_locator: newLocator,
      grammar_notes: row.grammarNotes,
      wms: row.wms.map(w => ({ rowid: w.rowid, strongs_id: finalStrongsId, orig_component: newSurf, orig_morphology: rawMorph, morph_source: newMorphSource, link_role: 'primary', link_order: 1, orig_word_position: targetPos }))
    }
  };
}

/**
 * Extended diff applier that also updates `word_mappings.strongs_id` and `word_mapping_strongs.strongs_id`
 * when `after.strongs_id` differs from `before.strongs_id` (Track M6A canonical variant remaps).
 */
function applyDiffFileToDbM6(dbPath, diffJsonlPath) {
  const lines = fs.readFileSync(diffJsonlPath, 'utf8').split(/\r?\n/).filter(Boolean);
  if (lines.length === 0) return;
  const esc = v => (v === null || v === undefined || v === '') ? 'NULL' : `'${String(v).replace(/'/g, "''")}'`;
  const sqlParts = ['PRAGMA foreign_keys=OFF;', 'BEGIN IMMEDIATE;'];
  for (const line of lines) {
    const d = JSON.parse(line);
    const a = d.after;
    sqlParts.push(
      `UPDATE word_mappings SET ` +
      `strongs_id=${esc(a.strongs_id || d.strongsId)}, ` +
      `orig_word=${esc(a.orig_word)}, orig_surface=${esc(a.orig_surface)}, orig_word_lang=${esc(a.orig_word_lang)}, ` +
      `orig_word_position=${a.orig_word_position}, orig_morphology=${esc(a.orig_morphology)}, ` +
      `morph_pos=${esc(a.morph_pos)}, morph_stem=${esc(a.morph_stem)}, morph_tense=${esc(a.morph_tense)}, ` +
      `morph_voice=${esc(a.morph_voice)}, morph_mood=${esc(a.morph_mood)}, morph_person=${esc(a.morph_person)}, ` +
      `morph_number=${esc(a.morph_number)}, morph_gender=${esc(a.morph_gender)}, morph_case=${esc(a.morph_case)}, ` +
      `morph_source=${esc(a.morph_source)}, verified_source=${esc(a.verified_source)}, verified_locator=${esc(a.verified_locator)} ` +
      `WHERE id=${esc(d.id)};`
    );
    for (const w of a.wms) {
      sqlParts.push(
        `UPDATE word_mapping_strongs SET ` +
        `strongs_id=${esc(w.strongs_id)}, orig_component=${esc(w.orig_component)}, orig_morphology=${esc(w.orig_morphology)}, ` +
        `morph_source=${esc(w.morph_source)}, link_role=${esc(w.link_role)}, link_order=${w.link_order}, orig_word_position=${w.orig_word_position} ` +
        `WHERE rowid=${w.rowid};`
      );
    }
  }
  sqlParts.push('COMMIT;');
  const tmpSql = path.join(repoRoot, `scratch/_tmp_apply_m6_${process.pid}_${Date.now()}.sql`);
  fs.writeFileSync(tmpSql, sqlParts.join('\n') + '\n', 'utf8');
  try {
    execFileSync(sqlitePath, [dbPath, `.read ${tmpSql.replace(/\\/g, '/')}`], { stdio: 'pipe' });
  } finally {
    try { fs.unlinkSync(tmpSql); } catch (_) {}
  }
}

function collectMoveSlots(m, slotSet) {
  slotSet.add(m.tok.index);
  if (m.row.origPos) slotSet.add(m.row.origPos);
  const locM = m.row.locator && m.row.locator.match(/\.w(\d+)$/);
  if (locM) slotSet.add(Number(locM[1]));
  for (const w of m.row.wms) if (w.pos) slotSet.add(w.pos);
}

function generateEngineV20M6Diffs({ dbPath, baseStatusPath, outDir }) {
  const protectedSet = loadProtectedAdjudicatedVerses();
  const statusMap = new Map();
  for (const line of fs.readFileSync(baseStatusPath, 'utf8').split(/\r?\n/)) {
    if (!line) continue;
    const p = line.split('\t');
    statusMap.set(p[0], { overall: p[3] === '1', lex: p[4] === '1', ls: p[5] === '1', morph: p[6] === '1', loc: p[7] === '1' });
  }

  const { oshbByBook, sblByBook, trByOsis } = loadAllSources();

  const wmOut = path.join(repoRoot, `scratch/_tmp_v20_m6_gen_wm_${process.pid}.tsv`);
  const wmsOut = path.join(repoRoot, `scratch/_tmp_v20_m6_gen_wms_${process.pid}.tsv`);
  fs.mkdirSync(path.dirname(wmOut), { recursive: true });
  const sql = `
.mode tabs
.output ${wmOut.replace(/\\/g, '/')}
SELECT wm.id, v.book_id, v.chapter_num, v.verse_num, wm.ar_word_position, wm.ar_word,
       COALESCE(wm.strongs_id,''), COALESCE(wm.orig_word,''), COALESCE(wm.orig_surface,''),
       COALESCE(wm.orig_word_lang,''), COALESCE(wm.orig_word_position,''), COALESCE(wm.orig_morphology,''),
       COALESCE(wm.morph_pos,''), COALESCE(wm.morph_stem,''), COALESCE(wm.morph_tense,''),
       COALESCE(wm.morph_voice,''), COALESCE(wm.morph_mood,''), COALESCE(wm.morph_person,''),
       COALESCE(wm.morph_number,''), COALESCE(wm.morph_gender,''), COALESCE(wm.morph_case,''),
       COALESCE(wm.morph_source,''), COALESCE(wm.verified_source,''), COALESCE(wm.verified_locator,''),
       COALESCE(wm.relation_type,''), REPLACE(REPLACE(COALESCE(wm.grammar_notes,''), char(10), ' '), char(9), ' ')
FROM word_mappings wm
JOIN verses v ON v.id = wm.verse_id
ORDER BY v.book_id, v.chapter_num, v.verse_num, wm.ar_word_position;
.output ${wmsOut.replace(/\\/g, '/')}
SELECT wms.rowid, wms.mapping_id, COALESCE(wms.strongs_id,''), COALESCE(wms.orig_component,''),
       COALESCE(wms.orig_morphology,''), COALESCE(wms.morph_source,''), COALESCE(wms.link_role,''),
       COALESCE(wms.link_order,''), COALESCE(wms.orig_word_position,'')
FROM word_mapping_strongs wms
ORDER BY wms.mapping_id, wms.link_order, wms.rowid;
.quit
`;
  execFileSync(sqlitePath, [dbPath], { input: sql, encoding: 'utf8' });

  const wmsByWm = new Map();
  for (const line of fs.readFileSync(wmsOut, 'utf8').split(/\r?\n/)) {
    if (!line) continue;
    const p = line.split('\t');
    if (!wmsByWm.has(p[1])) wmsByWm.set(p[1], []);
    wmsByWm.get(p[1]).push({
      rowid: Number(p[0]), strongsId: p[2], surface: p[3], morph: p[4],
      source: p[5], role: p[6], order: p[7] ? Number(p[7]) : null, pos: p[8] ? Number(p[8]) : null
    });
  }

  const byVerse = new Map();
  for (const line of fs.readFileSync(wmOut, 'utf8').split(/\r?\n/)) {
    if (!line) continue;
    const p = line.split('\t');
    const r = {
      id: p[0], bookId: Number(p[1]), chapter: Number(p[2]), verse: Number(p[3]),
      arPos: Number(p[4]), arWord: p[5], strongsId: p[6], origWord: p[7], origSurface: p[8],
      origWordLang: p[9], origPos: p[10] ? Number(p[10]) : null, origMorph: p[11],
      morphPos: p[12], morphStem: p[13], morphTense: p[14], morphVoice: p[15],
      morphMood: p[16], morphPerson: p[17], morphNumber: p[18], morphGender: p[19], morphCase: p[20],
      morphSource: p[21], verifiedSource: p[22], locator: p[23], relationType: p[24], grammarNotes: p[25] || ''
    };
    r.wms = wmsByWm.get(r.id) || [];
    r.st = statusMap.get(r.id);
    const vk = `${r.bookId}:${r.chapter}:${r.verse}`;
    if (!byVerse.has(vk)) byVerse.set(vk, []);
    byVerse.get(vk).push(r);
  }
  try { fs.unlinkSync(wmOut); fs.unlinkSync(wmsOut); } catch (_) {}

  const trackDiffs = {
    M6A_canonical_strongs_variant_and_chain: [],
    M6B_exact_surface_and_nonclean_multi_disambig: [],
    M6C_occupied_by_clean_alt_lex_in_bracket: [],
    M6D_null_morph_unique_and_chain_unblock: []
  };
  const globalModifiedIds = new Set();
  const incObj = (o, k) => { o[k] = (o[k] || 0) + 1; };

  const remainingTrAfterM6 = { totalRemainingTrAlerted: 0, byCategory: {} };
  const remainingNonTrParetoAfterM6 = {
    totalRemainingNonTrAlerted: 0,
    byLanguage: { hebrew: 0, aramaic: 0, greek: 0 },
    byCategory: {}
  };

  for (const [vk, rows] of byVerse.entries()) {
    const [b, ch, vs] = vk.split(':').map(Number);
    const lang = b >= 40 ? 'greek' : (isBiblicalAramaicVerse(b, ch, vs) ? 'aramaic' : 'hebrew');
    let tokens = null, sblTokens = null, trTokens = null;
    let bhsCh = ch, bhsVs = vs;

    if (lang === 'greek') {
      const sblBook = sblByBook instanceof Map ? sblByBook.get(b) : sblByBook[b];
      sblTokens = sblBook ? (sblBook instanceof Map ? (sblBook.get(`${ch}:${vs}`) || null) : (sblBook[`${ch}:${vs}`] || null)) : null;
      trTokens = trByOsis.get(`${TR_BOOK_OSIS_MAP[b]}:${ch}:${vs}`) || null;
      tokens = sblTokens;
    } else {
      [bhsCh, bhsVs] = getBhsChapterVerse(b, ch, vs);
      const oshbBook = oshbByBook[b];
      tokens = oshbBook ? (oshbBook.get(`${OT_BOOK_MAP[b]}.${bhsCh}.${bhsVs}`) || null) : null;
    }

    const isProtected = protectedSet.has(vk);

    if (!isProtected && tokens && tokens.length > 0) {
      const oshbSplitSecondHalf = new Set();
      if (lang !== 'greek') {
        for (let i = 1; i < tokens.length; i++) {
          if (tokens[i - 1].lemma && tokens[i - 1].lemma.includes('+')) oshbSplitSecondHalf.add(tokens[i].index);
        }
      }
      const sblLemmaCount = new Map();
      const trStrongsCount = new Map();
      if (lang === 'greek') {
        for (const t of tokens) if (t.lemma) sblLemmaCount.set(t.lemma, (sblLemmaCount.get(t.lemma) || 0) + 1);
        if (trTokens) for (const t of trTokens) if (t.strongsId) trStrongsCount.set(t.strongsId, (trStrongsCount.get(t.strongsId) || 0) + 1);
      }
      const ctx = { oshbSplitSecondHalf, trTokens, sblLemmaCount, trStrongsCount };

      const allClaimedByPos = new Map();
      const claimedByClean = new Set();
      const cleanByPos = new Map();
      const addClaim = (p, id) => {
        if (!p) return;
        if (!allClaimedByPos.has(p)) allClaimedByPos.set(p, new Set());
        allClaimedByPos.get(p).add(id);
      };
      const rawAnchors = [];
      for (const r of rows) {
        const isSyn = r.relationType === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'));
        if (isSyn) continue;
        const isTr = lang === 'greek' && ((r.locator && r.locator.startsWith('TR:')) || r.morphSource === 'morphgnt_tr');
        if (isTr) continue;
        const locM = r.locator && r.locator.match(/\.w(\d+)$/);
        const locW = locM ? Number(locM[1]) : null;
        if (r.origPos) addClaim(r.origPos, r.id);
        if (locW) addClaim(locW, r.id);
        for (const w of r.wms) if (w.pos) addClaim(w.pos, r.id);
        if (r.st && r.st.overall) {
          const pSet = new Set();
          if (r.origPos) pSet.add(r.origPos);
          if (locW) pSet.add(locW);
          for (const w of r.wms) if (w.pos) pSet.add(w.pos);
          for (const p of pSet) {
            claimedByClean.add(p);
            if (!cleanByPos.has(p)) cleanByPos.set(p, []);
            cleanByPos.get(p).push(r);
          }
          if (r.origPos) rawAnchors.push({ arPos: r.arPos, srcPos: r.origPos });
        }
      }
      rawAnchors.sort((a, b) => a.arPos - b.arPos);
      const lisAnchors = computeLisAnchors(rawAnchors);
      const boundaries = [{ arPos: 0, srcPos: 0 }, ...lisAnchors, { arPos: Infinity, srcPos: tokens.length + 1 }];

      const alerted = rows.filter(r => {
        if (r.st && r.st.overall) return false;
        const isSyn = r.relationType === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'));
        if (isSyn) return false;
        const isTr = lang === 'greek' && ((r.locator && r.locator.startsWith('TR:')) || r.morphSource === 'morphgnt_tr');
        return !isTr && r.wms.length === 1 && r.wms[0].strongsId === r.strongsId;
      });

      const usedIds = new Set();
      const usedSlots = new Set();

      // Helper: baseline in-bracket unique exact-morph candidates (for unblocking chains behind M6A/M6B/M6D heads)
      const baseUniqueInB = [];
      for (const r of alerted) {
        let bi = 0;
        while (bi < boundaries.length - 1 && !(r.arPos > boundaries[bi].arPos && r.arPos < boundaries[bi + 1].arPos)) bi++;
        const L = boundaries[bi], R = boundaries[bi + 1];
        const isNullMorph = !r.origMorph || r.origMorph.trim() === '';
        if (isNullMorph) continue;
        const compatInB = tokens.filter(t => t.index > L.srcPos && t.index < R.srcPos && !claimedByClean.has(t.index) && checkM5NonTrCompatibility(lang, r, t, ctx, true) === null);
        if (compatInB.length === 1) {
          baseUniqueInB.push({ row: r, tok: compatInB[0], overrideStrongsId: null });
        }
      }

      // =========================================================================
      // TRACK M6A: Canonical Strong's Variant Surface Recovery + Chain Unblock
      // =========================================================================
      if (lang !== 'greek') {
        const candA = [...baseUniqueInB];
        let hasVariantCand = false;
        for (const r of alerted) {
          if (!CANONICAL_STRONGS_VARIANTS.has(r.strongsId)) continue;
          let bi = 0;
          while (bi < boundaries.length - 1 && !(r.arPos > boundaries[bi].arPos && r.arPos < boundaries[bi + 1].arPos)) bi++;
          const L = boundaries[bi], R = boundaries[bi + 1];
          const matches = [];
          for (const t of tokens) {
            if (t.index <= L.srcPos || t.index >= R.srcPos || claimedByClean.has(t.index)) continue;
            const newS = checkM6ACanonicalVariant(lang, r, t, ctx);
            if (newS) matches.push({ tok: t, newS });
          }
          if (matches.length === 1) {
            candA.push({ row: r, tok: matches[0].tok, overrideStrongsId: matches[0].newS });
            hasVariantCand = true;
          }
        }
        if (hasVariantCand) {
          const safeA = pruneMovesToSafeFixedPoint(dropCrossings(candA), allClaimedByPos);
          for (const m of safeA) {
            trackDiffs.M6A_canonical_strongs_variant_and_chain.push(
              buildUpdatePayloadM6(lang, m.row, m.tok, 'M6A_canonical_strongs_variant_and_chain', bhsCh, bhsVs, m.overrideStrongsId)
            );
            globalModifiedIds.add(m.row.id);
            usedIds.add(m.row.id);
            collectMoveSlots(m, usedSlots);
          }
        }
      }

      // =========================================================================
      // TRACK M6B: Multi-Same-Morph Disambiguation (Exact Surface + Non-Clean Unique) + Chain Unblock
      // =========================================================================
      const candB = [];
      for (const m of baseUniqueInB) candB.push({ ...m, isContent: isContentWordMorph(lang, m.tok.morph) });
      for (const r of alerted) {
        const isNullMorph = !r.origMorph || r.origMorph.trim() === '';
        if (isNullMorph) continue;
        let bi = 0;
        while (bi < boundaries.length - 1 && !(r.arPos > boundaries[bi].arPos && r.arPos < boundaries[bi + 1].arPos)) bi++;
        const L = boundaries[bi], R = boundaries[bi + 1];
        const compatAll = tokens.filter(t => checkM5NonTrCompatibility(lang, r, t, ctx, true) === null);
        if (compatAll.length < 2) continue;

        const nonCleanAll = compatAll.filter(t => !claimedByClean.has(t.index));
        const nonCleanInB = nonCleanAll.filter(t => t.index > L.srcPos && t.index < R.srcPos);

        if (nonCleanInB.length === 1) {
          // Unique non-clean match inside bracket
          candB.push({ row: r, tok: nonCleanInB[0], overrideStrongsId: null, isContent: isContentWordMorph(lang, nonCleanInB[0].morph) });
        } else if (nonCleanInB.length >= 2 && lang !== 'greek' && r.origSurface) {
          // Disambiguate by EXACT vocalized+cantillated OSHB surface match inside [L, R]!
          const exactSurf = nonCleanInB.filter(t => (t.text || t.surface) === r.origSurface);
          if (exactSurf.length === 1) {
            candB.push({ row: r, tok: exactSurf[0], overrideStrongsId: null, isContent: isContentWordMorph(lang, exactSurf[0].morph) });
          }
        } else if (nonCleanAll.length === 1 && isContentWordMorph(lang, nonCleanAll[0].morph)) {
          // Single non-clean content-word token in verse (local VSO: dist <= 3, crossed <= 1)
          const tok = nonCleanAll[0];
          const dist = r.origPos ? Math.abs(r.origPos - tok.index) : 99;
          const crossed = lisAnchors.filter(a => (r.arPos < a.arPos && tok.index > a.srcPos) || (r.arPos > a.arPos && tok.index < a.srcPos)).length;
          if (dist <= 3 && crossed <= 1) {
            candB.push({ row: r, tok, overrideStrongsId: null, isContent: true });
          }
        }
      }
      const safeB = pruneMovesToSafeFixedPoint(dropCrossings(candB), allClaimedByPos, usedIds, usedSlots);
      for (const m of safeB) {
        trackDiffs.M6B_exact_surface_and_nonclean_multi_disambig.push(
          buildUpdatePayloadM6(lang, m.row, m.tok, 'M6B_exact_surface_and_nonclean_multi_disambig', bhsCh, bhsVs, null)
        );
        globalModifiedIds.add(m.row.id);
        usedIds.add(m.row.id);
        collectMoveSlots(m, usedSlots);
      }

      // =========================================================================
      // TRACK M6C: Occupied-by-Clean Alt-Lex Recovery in Bracket (Same Strong's + Same Core POS)
      // =========================================================================
      const candC = [];
      for (const r of alerted) {
        const isNullMorph = !r.origMorph || r.origMorph.trim() === '';
        if (isNullMorph) continue;
        let bi = 0;
        while (bi < boundaries.length - 1 && !(r.arPos > boundaries[bi].arPos && r.arPos < boundaries[bi + 1].arPos)) bi++;
        const L = boundaries[bi], R = boundaries[bi + 1];

        // Check if row's exact-morph target is occupied by a CLEAN row with the same Strong's
        const exactToks = tokens.filter(t => checkM5NonTrCompatibility(lang, r, t, ctx, false) === null);
        if (exactToks.length !== 1 || !claimedByClean.has(exactToks[0].index)) continue;

        const rowCorePos = getCorePos(lang, r.origMorph);
        if (!rowCorePos || !['N', 'V', 'A', 'N-', 'V-', 'A-'].includes(rowCorePos)) continue;

        // Look for a UNIQUE non-clean token inside [L, R] with the SAME Strong's ID and SAME core POS
        const altToks = tokens.filter(t => {
          if (t.index <= L.srcPos || t.index >= R.srcPos || claimedByClean.has(t.index)) return false;
          if (getCorePos(lang, t.morph) !== rowCorePos) return false;
          // Test compatibility as if morph were cleared (strict lexical + M5 guards!)
          const virtualRow = { ...r, origMorph: '' };
          return checkM5NonTrCompatibility(lang, virtualRow, t, ctx, false) === null;
        });
        if (altToks.length === 1) {
          candC.push({ row: r, tok: altToks[0], overrideStrongsId: null });
        }
      }
      const safeC = pruneMovesToSafeFixedPoint(dropCrossings(candC), allClaimedByPos, usedIds, usedSlots);
      for (const m of safeC) {
        trackDiffs.M6C_occupied_by_clean_alt_lex_in_bracket.push(
          buildUpdatePayloadM6(lang, m.row, m.tok, 'M6C_occupied_by_clean_alt_lex_in_bracket', bhsCh, bhsVs, null)
        );
        globalModifiedIds.add(m.row.id);
        usedIds.add(m.row.id);
        collectMoveSlots(m, usedSlots);
      }

      // =========================================================================
      // TRACK M6D: NULL_MORPH Unique (Post-Clean Exclusion) + Chain Unblock
      // =========================================================================
      const candD = [...baseUniqueInB];
      let hasNullCand = false;
      for (const r of alerted) {
        const isNullMorph = !r.origMorph || r.origMorph.trim() === '';
        if (!isNullMorph) continue;
        let bi = 0;
        while (bi < boundaries.length - 1 && !(r.arPos > boundaries[bi].arPos && r.arPos < boundaries[bi + 1].arPos)) bi++;
        const L = boundaries[bi], R = boundaries[bi + 1];
        const compatInB = tokens.filter(t =>
          t.index > L.srcPos && t.index < R.srcPos &&
          !claimedByClean.has(t.index) &&
          checkM5NonTrCompatibility(lang, r, t, ctx, false) === null
        );
        if (compatInB.length === 1) {
          candD.push({ row: r, tok: compatInB[0], overrideStrongsId: null });
          hasNullCand = true;
        }
      }
      if (hasNullCand) {
        const safeD = pruneMovesToSafeFixedPoint(dropCrossings(candD), allClaimedByPos, usedIds, usedSlots);
        for (const m of safeD) {
          trackDiffs.M6D_null_morph_unique_and_chain_unblock.push(
            buildUpdatePayloadM6(lang, m.row, m.tok, 'M6D_null_morph_unique_and_chain_unblock', bhsCh, bhsVs, null)
          );
          globalModifiedIds.add(m.row.id);
          usedIds.add(m.row.id);
          collectMoveSlots(m, usedSlots);
        }
      }
    }

    // =========================================================================
    // REMAINING PARETO AFTER M6
    // =========================================================================
    for (const r of rows) {
      if ((r.st && r.st.overall) || globalModifiedIds.has(r.id)) continue;
      const isTr = lang === 'greek' && ((r.locator && r.locator.startsWith('TR:')) || r.morphSource === 'morphgnt_tr' || !sblTokens);
      const isSyn = r.relationType === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'));

      if (isTr) {
        remainingTrAfterM6.totalRemainingTrAlerted++;
        if (isSyn) { incObj(remainingTrAfterM6.byCategory, 'AR_SYNTACTIC'); continue; }
        if (!trTokens) { incObj(remainingTrAfterM6.byCategory, 'NO_TR_TOKENS'); continue; }
        const matches = trTokens.filter(t => t.strongsId === r.strongsId);
        if (matches.length === 0) incObj(remainingTrAfterM6.byCategory, 'STRONGS_0_MATCHES_IN_TR');
        else if (matches.length > 1) incObj(remainingTrAfterM6.byCategory, 'STRONGS_MULTI_MATCHES_IN_TR');
        else incObj(remainingTrAfterM6.byCategory, 'UNIQUE_STRONGS_DEFERRED_BY_GUARDS_OR_OCC');
        continue;
      }

      remainingNonTrParetoAfterM6.totalRemainingNonTrAlerted++;
      remainingNonTrParetoAfterM6.byLanguage[lang]++;
      if (isProtected) { incObj(remainingNonTrParetoAfterM6.byCategory, 'PROTECTED_92_VERSE'); continue; }
      if (isSyn) { incObj(remainingNonTrParetoAfterM6.byCategory, 'AR_SYNTACTIC_ALERTED'); continue; }
      if (!tokens) { incObj(remainingNonTrParetoAfterM6.byCategory, 'NO_SOURCE_TOKENS'); continue; }
      if (r.wms.length !== 1) { incObj(remainingNonTrParetoAfterM6.byCategory, r.wms.length === 0 ? 'EMPTY_WMS' : 'MULTI_WMS_COMPOUND'); continue; }

      const isNullMorph = !r.origMorph || r.origMorph.trim() === '';
      let lexMatches = 0, exactMorphMatches = 0;
      for (const t of tokens) {
        const lexOk = lang === 'greek'
          ? (t.lemma && greekStrongsMatchesLemma(r.strongsId, t.lemma))
          : (t.lemma && !t.lemma.includes('+') && verifyHebrewStrongsAgainstLemma(r.strongsId, t.lemma, isNullMorph ? t.morph : r.origMorph));
        if (lexOk) {
          lexMatches++;
          if (!isNullMorph && t.morph && r.origMorph.trim() === t.morph.trim()) exactMorphMatches++;
        }
      }
      if (lexMatches === 0) incObj(remainingNonTrParetoAfterM6.byCategory, 'STRONGS_0_MATCHES_IN_SOURCE');
      else if (isNullMorph) incObj(remainingNonTrParetoAfterM6.byCategory, lexMatches === 1 ? 'NULL_MORPH_UNIQUE_LEX_IN_VERSE' : 'NULL_MORPH_MULTI_LEX_IN_VERSE');
      else if (exactMorphMatches === 0) incObj(remainingNonTrParetoAfterM6.byCategory, 'EXACT_MORPH_0_MATCHES_MORPH_DIFF');
      else if (exactMorphMatches === 1) incObj(remainingNonTrParetoAfterM6.byCategory, 'EXACT_MORPH_UNIQUE_BLOCKED_BY_ORDER_OR_OCC');
      else incObj(remainingNonTrParetoAfterM6.byCategory, 'EXACT_MORPH_MULTI_SAME_MORPH_IN_VERSE');
    }
  }

  const files = {};
  const unionRows = [];
  const seenIds = new Set();
  const trackOrder = [
    ['M6A_canonical_strongs_variant_and_chain', 'engine_v2_0_m6_track1_canonical_strongs_variant_frozen_diff.jsonl'],
    ['M6B_exact_surface_and_nonclean_multi_disambig', 'engine_v2_0_m6_track2_multi_surface_disambig_frozen_diff.jsonl'],
    ['M6C_occupied_by_clean_alt_lex_in_bracket', 'engine_v2_0_m6_track3_occ_clean_alt_lex_frozen_diff.jsonl'],
    ['M6D_null_morph_unique_and_chain_unblock', 'engine_v2_0_m6_track4_null_morph_chain_frozen_diff.jsonl']
  ];
  for (const [trackName, fileName] of trackOrder) {
    const arr = trackDiffs[trackName].sort((a, b) => a.bookId - b.bookId || a.chapter - b.chapter || a.verse - b.verse || a.arPos - b.arPos);
    const fullPath = path.join(outDir, fileName);
    fs.writeFileSync(fullPath, arr.map(x => JSON.stringify(x)).join('\n') + (arr.length ? '\n' : ''), 'utf8');
    files[trackName] = { path: fullPath, fileName, count: arr.length, sha256: sha256File(fullPath) };
    for (const item of arr) {
      if (seenIds.has(item.id)) throw new Error(`Overlap detected on id ${item.id}`);
      seenIds.add(item.id);
      unionRows.push(item);
    }
  }
  unionRows.sort((a, b) => a.bookId - b.bookId || a.chapter - b.chapter || a.verse - b.verse || a.arPos - b.arPos);
  const unionPath = path.join(outDir, 'engine_v2_0_m6_union_frozen_diff.jsonl');
  fs.writeFileSync(unionPath, unionRows.map(x => JSON.stringify(x)).join('\n') + (unionRows.length ? '\n' : ''), 'utf8');
  files.union = { path: unionPath, fileName: 'engine_v2_0_m6_union_frozen_diff.jsonl', count: unionRows.length, sha256: sha256File(unionPath) };

  const byLang = { hebrew: 0, aramaic: 0, greek: 0 };
  const byTrackAndLang = {};
  for (const [tName] of trackOrder) byTrackAndLang[tName] = { hebrew: 0, aramaic: 0, greek: 0, total: 0 };
  for (const r of unionRows) {
    byLang[r.lang]++;
    byTrackAndLang[r.track][r.lang]++;
    byTrackAndLang[r.track].total++;
  }

  fs.writeFileSync(path.join(repoRoot, 'scratch/v2_0_m6_pareto_sidecar.json'), JSON.stringify({
    remainingTrAfterM6,
    remainingNonTrParetoAfterM6,
    byTrackAndLang
  }, null, 2) + '\n', 'utf8');

  return {
    counts: {
      M6A_canonical_strongs_variant_and_chain: trackDiffs.M6A_canonical_strongs_variant_and_chain.length,
      M6B_exact_surface_and_nonclean_multi_disambig: trackDiffs.M6B_exact_surface_and_nonclean_multi_disambig.length,
      M6C_occupied_by_clean_alt_lex_in_bracket: trackDiffs.M6C_occupied_by_clean_alt_lex_in_bracket.length,
      M6D_null_morph_unique_and_chain_unblock: trackDiffs.M6D_null_morph_unique_and_chain_unblock.length,
      union: unionRows.length,
      byLanguage: byLang,
      byTrackAndLang
    },
    remainingTrAfterM6,
    remainingNonTrParetoAfterM6,
    files
  };
}

if (require.main === module) {
  const dbPath = process.env.BASE_DB_PATH || path.join(repoRoot, 'scratch/v426_isolated_m6.db');
  const baseStatusPath = process.env.BASE_STATUS_PATH || path.join(repoRoot, 'scratch/v2_0_m5_union_all_four_status.tsv');
  const outDir = process.env.OUT_DIR || path.join(repoRoot, 'scripts');
  const res = generateEngineV20M6Diffs({ dbPath, baseStatusPath, outDir });
  console.log(JSON.stringify(res, null, 2));
}

module.exports = {
  generateEngineV20M6Diffs,
  applyDiffFileToDbM6,
  checkM6ACanonicalVariant,
  CANONICAL_STRONGS_VARIANTS
};
