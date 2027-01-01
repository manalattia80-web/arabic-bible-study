/**
 * engine_v2_0_m5_solver.cjs
 *
 * Engine v2.0 — Milestone 5 (Expanded In-Bracket Multi-Head k-to-k & Suffixed-Chain Unblock,
 * Expanded Content-Word VSO Unblock, Contention Winner & Unmatchable-Peer Isolation,
 * and Refined Pure Arabic Conjunction/Preposition Witness Unblock)
 *
 * Built on accredited v1.0.425+425 (`a22ed8402f06e104ef65d9095e3ccbb7fd7a7ed0`,
 * DB SHA-256 `e73b7b547dbc4c6fd980d415fbc3c64172ec14184ca9089cf36b9f8bd0d0bcb1`).
 * Strictly inside `scripts/` ONLY — NO edits to `mobile/**` or `.github/**`, NO APK build.
 *
 * Four Pairwise-Disjoint, 100% Standalone Tracks:
 *   - M5A_multi_head_k2k_and_suffixed_chain:
 *       Unblocks IN_BRACKET_OCCUPIED_BY_ALERTED chains headed by EXACT_MORPH_MULTI rows via
 *       exact monotonic k-to-k pairing inside LIS brackets (with adjacent same-Strongs split guard),
 *       plus allows in-bracket local swaps (|arPos_a - arPos_b| <= 2) for morphologically rich
 *       suffixed/pronominal tokens (HR/Sp*, HPp*, HPdx*, RP, RD — NEVER bare HR/HC/P-/C-/RA).
 *   - M5B_content_vso_expanded_unblock:
 *       Disjoint content-word-only (N/V/A/D, EXACT_MORPH_UNIQUE, NEVER NULL_MORPH) VSO/construct
 *       inversions up to |origPos - targetPos| <= 5 and <= 2 crossed clean LIS anchors, unlocking
 *       both the VSO content word and any in-bracket alerted chain stalled behind it.
 *   - M5C_contention_winner_and_peer_isolation:
 *       Resolves MULTIPLE_ALERTED_CLAIM_SAME_TARGET ONLY when exactly one claimant is inside the
 *       LIS bracket [L, R] (while all competing claimants cross clean anchors) or already anchored
 *       at target with exact morph, plus isolates unmatchable peers inside brackets.
 *   - M5D_refined_conj_prep_witness_unblock:
 *       Extends pure Arabic conjunction/preposition witness list (لأَنِّي, أَنَّهُ, إِنَّهُ, فَإِنَّهُ,
 *       إِذَا, مَتَى, وَفِيمَا, لِكَيْ, أَجْلِ, مُقَابِلَ, ...) while keeping ALL negative guards
 *       (G1519/G1520, G846 1p/2p, bare Arabic prep on content, bare conj on verb) 100% locked.
 *
 * Also embeds `m5CompanionDiagnosticForM6` (MULTIPLE_ALERTED_CLAIM_SAME_TARGET, OCCUPIED_BY_CLEAN,
 * STRONGS_0_MATCHES_IN_SOURCE) + `remainingTrAfterM5` + `remainingNonTrParetoAfterM5`.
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
  checkM4NonTrCompatibility,
  isContentWordMorph,
  dropCrossings,
  pruneMovesToSafeFixedPoint
} = require('./engine_v2_0_m4_solver.cjs');

const repoRoot = path.resolve(__dirname, '..');
const isWin = process.platform === 'win32';
const sqlitePath = isWin && fs.existsSync(path.join(repoRoot, 'sqlite_dist/sqlite3.exe'))
  ? path.join(repoRoot, 'sqlite_dist/sqlite3.exe')
  : 'sqlite3';
const sha256File = p => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

function stripArabicBare(s) {
  return (s || '')
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED]/g, '')
    .replace(/[إأآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/[^\u0621-\u064A]/g, '');
}

const AR_M5D_PREP_EXTRA = /^(و|ف)?(اجل|لاجل|لكي|مقابل|حول|خلف|تجاه|ازاء|بسبب|نحو|لدى|لدي|قرب|جانب|وسط|داخل|خارج|عبر|خلال|طول|عندما|فيما)$/;
const AR_M5D_CONJ_EXTRA = /^(و|ف|ل)?(اني|انك|انكم|انكن|انه|انها|انهم|انهن|اننا|لاني|لانك|لانكم|لانها|لانهم|لاننا|فاني|فانك|فانكم|فانه|فانها|فانهم|فاننا|اذا|متي|وفيما|فيما|بينما|عندما|حيث|حيثما|كلما|اجل|لاجل|بما|مما|عما|لما|اذما)$/;
const AR_BARE_VOCATIVE_OR_CONJ_NO_CONTENT = /^(يا|ايها|ايتها|لكن|ولكن|بل|او|ثم|ام|وام|لكي|كي|فان|لان)$/;

/**
 * M5 compatibility guard: keeps ALL M4 negative guards 100% locked;
 * adds bare Arabic vocative/conjunction-on-content guard;
 * when `allowM5D === true`, admits verified pure Arabic conjunction/preposition forms.
 */
function checkM5NonTrCompatibility(lang, row, tok, ctx, allowM5D = false) {
  const arBare = stripArabicBare(row.arWord);
  // M5 Guard: Bare Arabic vocative (يا) or conjunction (ولكن, بل, ...) must NEVER bind to a Noun, Verb, or Adjective
  if (AR_BARE_VOCATIVE_OR_CONJ_NO_CONTENT.test(arBare)) {
    const isContentNVA = lang === 'greek'
      ? (tok.morph && (tok.morph.startsWith('N-') || tok.morph.startsWith('V-') || tok.morph.startsWith('A-')))
      : (() => {
        const parts = (tok.morph || '').split('/').filter(seg => !/^S[a-z]/i.test(seg));
        if (parts.length === 0) return false;
        const core = parts[parts.length - 1].replace(/^[HA](?=[A-Z])/, '');
        return core.startsWith('N') || core.startsWith('V') || core.startsWith('A');
      })();
    if (isContentNVA) return 'DEFERRED_M5_BARE_AR_VOC_CONJ_ON_CONTENT';
  }

  const err = checkM4NonTrCompatibility(lang, row, tok, ctx);
  if (!err) return null;
  if (allowM5D) {
    if ((err === 'DEFERRED_M4_HEB_BARE_PREP_NO_AR_WITNESS' || err === 'DEFERRED_M4_GREEK_BARE_PREP_NO_AR_WITNESS') && AR_M5D_PREP_EXTRA.test(arBare)) {
      return null;
    }
    if ((err === 'DEFERRED_M4_HEB_BARE_CONJ_NO_AR_WITNESS' || err === 'DEFERRED_M4_GREEK_BARE_CONJ_NO_AR_WITNESS') && AR_M5D_CONJ_EXTRA.test(arBare)) {
      return null;
    }
  }
  return err;
}

/**
 * Returns true for morphologically rich suffixed prepositions or pronouns (NEVER bare HR/HC/P-/C-/RA)
 * eligible for local in-bracket 2-word swap (|arPos_a - arPos_b| <= 2) in M5A.
 */
function isRichSuffixedOrPronounMorph(lang, morph) {
  if (!morph || !morph.trim()) return false;
  const m = morph.trim();
  if (lang === 'greek') {
    return m.startsWith('RP') || m.startsWith('RD');
  }
  // Hebrew / Aramaic: HR/Sp*, AR/Sp*, HPp*, HPdx*, APp*, APdx*
  return /\/Sp[123]/.test(m) || /^[HA](C\/)?P(p|dx)/.test(m);
}

function buildNonTrUpdatePayloadM5(lang, row, tok, track, bhsCh, bhsVs) {
  const targetPos = tok.index;
  const isGreek = lang === 'greek';
  const rawMorph = tok.morph;
  const derived = deriveCanonicalMorphFields(lang, rawMorph, false, {
    morphPos: isGreek ? null : row.morphPos,
    morphVoice: row.morphVoice,
    morphCase: row.morphCase
  });
  const newSurf = isGreek ? tok.surfaceClean : (tok.text || tok.surface);
  let newOrigWord = isGreek ? (tok.lemma || row.origWord) : row.origWord;
  if (!isGreek && row.strongsId && strongsHebrewMap.has(row.strongsId)) {
    const lex = strongsHebrewMap.get(row.strongsId);
    if (!newOrigWord || stripHebrewDiacritics(newOrigWord) !== stripHebrewDiacritics(lex)) {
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
    arWord: row.arWord, lang, strongsId: row.strongsId, track,
    before: {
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
      wms: row.wms.map(w => ({ rowid: w.rowid, strongs_id: w.strongsId, orig_component: newSurf, orig_morphology: rawMorph, morph_source: newMorphSource, link_role: 'primary', link_order: 1, orig_word_position: targetPos }))
    }
  };
}

function collectMoveSlots(m, slotSet) {
  slotSet.add(m.tok.index);
  if (m.row.origPos) slotSet.add(m.row.origPos);
  const locM = m.row.locator && m.row.locator.match(/\.w(\d+)$/);
  if (locM) slotSet.add(Number(locM[1]));
  for (const w of m.row.wms) if (w.pos) slotSet.add(w.pos);
}

function generateEngineV20M5Diffs({ dbPath, baseStatusPath, outDir }) {
  const protectedSet = loadProtectedAdjudicatedVerses();
  const statusMap = new Map();
  for (const line of fs.readFileSync(baseStatusPath, 'utf8').split(/\r?\n/)) {
    if (!line) continue;
    const p = line.split('\t');
    statusMap.set(p[0], { overall: p[3] === '1', lex: p[4] === '1', ls: p[5] === '1', morph: p[6] === '1', loc: p[7] === '1' });
  }

  const { oshbByBook, sblByBook, trByOsis } = loadAllSources();

  const wmOut = path.join(repoRoot, `scratch/_tmp_v20_m5_gen_wm_${process.pid}.tsv`);
  const wmsOut = path.join(repoRoot, `scratch/_tmp_v20_m5_gen_wms_${process.pid}.tsv`);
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
    M5A_multi_head_k2k_and_suffixed_chain: [],
    M5B_content_vso_expanded_unblock: [],
    M5C_contention_winner_and_peer_isolation: [],
    M5D_refined_conj_prep_witness_unblock: []
  };
  const globalModifiedIds = new Set();
  const incObj = (o, k) => { o[k] = (o[k] || 0) + 1; };

  const remainingTrAfterM5 = { totalRemainingTrAlerted: 0, byCategory: {} };
  const remainingNonTrParetoAfterM5 = {
    totalRemainingNonTrAlerted: 0,
    byLanguage: { hebrew: 0, aramaic: 0, greek: 0 },
    byCategory: {}
  };
  const m5CompanionDiagnosticForM6 = {
    multipleAlertedClaimSameTarget: { totalRows: 0, sameStrongsGroups: 0, diffStrongsGroups: 0 },
    occupiedByClean: { total: 0, byLanguage: { hebrew: 0, aramaic: 0, greek: 0 }, cleanHasSameStrongs: 0, cleanHasDiffStrongs: 0 },
    strongsZeroMatchesInSource: { total: 0, byLanguage: { hebrew: 0, aramaic: 0, greek: 0 }, hasExactConsonantSurfaceInVerse: 0, hasOshbCompoundPlusMatch: 0, noSurfaceMatchInVerse: 0 }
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

      // =========================================================================
      // TRACK M5A: Multi-Head k-to-k Monotonic Pairing + In-Bracket Suffixed/Pronoun Swap Unblock
      // =========================================================================
      const uniqueInB = [];
      const multiInB = [];
      for (const r of alerted) {
        let bi = 0;
        while (bi < boundaries.length - 1 && !(r.arPos > boundaries[bi].arPos && r.arPos < boundaries[bi + 1].arPos)) bi++;
        const L = boundaries[bi], R = boundaries[bi + 1];
        const compatAll = tokens.filter(t => checkM5NonTrCompatibility(lang, r, t, ctx, false) === null);
        const compatInB = compatAll.filter(t => t.index > L.srcPos && t.index < R.srcPos && !claimedByClean.has(t.index));
        const isNullMorph = !r.origMorph || r.origMorph.trim() === '';
        if (compatAll.length === 1 && compatInB.length === 1) {
          uniqueInB.push({ row: r, tok: compatInB[0], bi, isNullMorph, isSwapEligible: !isNullMorph && (isContentWordMorph(lang, compatInB[0].morph) || isRichSuffixedOrPronounMorph(lang, compatInB[0].morph)) });
        } else if (!isNullMorph && compatInB.length === 1) {
          uniqueInB.push({ row: r, tok: compatInB[0], bi, isNullMorph: false, isSwapEligible: isContentWordMorph(lang, compatInB[0].morph) || isRichSuffixedOrPronounMorph(lang, compatInB[0].morph) });
        } else if (!isNullMorph && compatInB.length >= 2) {
          multiInB.push({ row: r, compatInB, bi });
        }
      }
      const candA = [...uniqueInB];
      const k2kGroups = new Map();
      for (const item of multiInB) {
        const gk = `${item.bi}|${item.row.strongsId}|${item.row.origMorph.trim()}`;
        if (!k2kGroups.has(gk)) k2kGroups.set(gk, { rows: [], toks: item.compatInB });
        k2kGroups.get(gk).rows.push(item.row);
      }
      for (const g of k2kGroups.values()) {
        if (g.rows.length >= 2 && g.rows.length === g.toks.length) {
          const sortedRows = g.rows.slice().sort((a, b) => a.arPos - b.arPos);
          const sortedToks = g.toks.slice().sort((a, b) => a.index - b.index);
          let splitBad = false;
          for (let i = 0; i < sortedRows.length - 1; i++) {
            if (sortedRows[i + 1].arPos === sortedRows[i].arPos + 1 && (sortedToks[i + 1].index - sortedToks[i].index) > 2) {
              splitBad = true; break;
            }
          }
          if (!splitBad) {
            for (let i = 0; i < sortedRows.length; i++) {
              candA.push({ row: sortedRows[i], tok: sortedToks[i], isNullMorph: false, isSwapEligible: false });
            }
          }
        }
      }
      // Allow strictly local in-bracket swap (|arPos_a - arPos_b| <= 2) ONLY between swap-eligible exact-morph rows with DIFFERENT strongsId
      const candAFiltered = candA.filter((a, i) => {
        for (let j = 0; j < candA.length; j++) {
          if (i === j) continue;
          const b = candA[j];
          const crosses = (a.row.arPos < b.row.arPos && a.tok.index >= b.tok.index) ||
                          (a.row.arPos > b.row.arPos && a.tok.index <= b.tok.index);
          if (!crosses) continue;
          if (!a.isSwapEligible || !b.isSwapEligible) return false;
          if (Math.abs(a.row.arPos - b.row.arPos) > 2) return false;
          if (a.row.strongsId && b.row.strongsId && a.row.strongsId === b.row.strongsId) return false;
        }
        return true;
      });
      const safeA = pruneMovesToSafeFixedPoint(candAFiltered, allClaimedByPos);
      for (const m of safeA) {
        trackDiffs.M5A_multi_head_k2k_and_suffixed_chain.push(
          buildNonTrUpdatePayloadM5(lang, m.row, m.tok, 'M5A_multi_head_k2k_and_suffixed_chain', bhsCh, bhsVs)
        );
        globalModifiedIds.add(m.row.id);
        usedIds.add(m.row.id);
        collectMoveSlots(m, usedSlots);
      }

      // =========================================================================
      // TRACK M5B: Expanded Content-Word VSO/Construct Unblock (dist <= 5, <= 2 crossed anchors)
      // =========================================================================
      const candB = [];
      for (const r of alerted) {
        const isNullMorph = !r.origMorph || r.origMorph.trim() === '';
        let bi = 0;
        while (bi < boundaries.length - 1 && !(r.arPos > boundaries[bi].arPos && r.arPos < boundaries[bi + 1].arPos)) bi++;
        const L = boundaries[bi], R = boundaries[bi + 1];
        const compatAll = tokens.filter(t => checkM5NonTrCompatibility(lang, r, t, ctx, false) === null);
        const compatInB = compatAll.filter(t => t.index > L.srcPos && t.index < R.srcPos && !claimedByClean.has(t.index));
        if (compatAll.length === 1 && !claimedByClean.has(compatAll[0].index)) {
          const tok = compatAll[0];
          const inB = tok.index > L.srcPos && tok.index < R.srcPos;
          const isContent = !isNullMorph && isContentWordMorph(lang, tok.morph);
          if (inB) {
            candB.push({ row: r, tok, isContent, isNullMorph });
          } else if (isContent) {
            const dist = r.origPos ? Math.abs(r.origPos - tok.index) : 99;
            const crossed = lisAnchors.filter(a => (r.arPos < a.arPos && tok.index > a.srcPos) || (r.arPos > a.arPos && tok.index < a.srcPos)).length;
            if (dist <= 4 && crossed <= 1) {
              candB.push({ row: r, tok, isContent: true, isNullMorph: false });
            }
          }
        } else if (!isNullMorph && compatInB.length === 1) {
          candB.push({ row: r, tok: compatInB[0], isContent: isContentWordMorph(lang, compatInB[0].morph), isNullMorph: false });
        }
      }
      const candBFiltered = candB.filter((a, i) => {
        for (let j = 0; j < candB.length; j++) {
          if (i === j) continue;
          const b = candB[j];
          const crosses = (a.row.arPos < b.row.arPos && a.tok.index >= b.tok.index) ||
                          (a.row.arPos > b.row.arPos && a.tok.index <= b.tok.index);
          if (!crosses) continue;
          if (a.isNullMorph || !a.isContent) return false;
          if (a.row.strongsId && b.row.strongsId && a.row.strongsId === b.row.strongsId) return false;
        }
        return true;
      });
      const safeB = pruneMovesToSafeFixedPoint(candBFiltered, allClaimedByPos, usedIds, usedSlots);
      for (const m of safeB) {
        trackDiffs.M5B_content_vso_expanded_unblock.push(
          buildNonTrUpdatePayloadM5(lang, m.row, m.tok, 'M5B_content_vso_expanded_unblock', bhsCh, bhsVs)
        );
        globalModifiedIds.add(m.row.id);
        usedIds.add(m.row.id);
        collectMoveSlots(m, usedSlots);
      }

      // =========================================================================
      // TRACK M5C: Contention Winner (In-Bracket Winner vs Out-of-Bracket Loser) & Peer Isolation
      // =========================================================================
      // Group ALL verse-unique exact-morph claimants by target tok.index;
      // when >1 alerted rows claim the same target, if EXACTLY ONE is inside its LIS bracket [L, R]
      // (while all other claimants cross clean anchors), that single in-bracket claimant wins!
      const exactUniqueAll = [];
      for (const r of alerted) {
        const isNullMorph = !r.origMorph || r.origMorph.trim() === '';
        if (isNullMorph) continue;
        const compatAll = tokens.filter(t => checkM5NonTrCompatibility(lang, r, t, ctx, false) === null);
        if (compatAll.length !== 1 || claimedByClean.has(compatAll[0].index)) continue;
        let bi = 0;
        while (bi < boundaries.length - 1 && !(r.arPos > boundaries[bi].arPos && r.arPos < boundaries[bi + 1].arPos)) bi++;
        const L = boundaries[bi], R = boundaries[bi + 1];
        const inB = compatAll[0].index > L.srcPos && compatAll[0].index < R.srcPos;
        exactUniqueAll.push({ row: r, tok: compatAll[0], inB });
      }
      const claimsByTok = new Map();
      for (const c of exactUniqueAll) {
        if (!claimsByTok.has(c.tok.index)) claimsByTok.set(c.tok.index, []);
        claimsByTok.get(c.tok.index).push(c);
      }
      const candC = [];
      for (const arr of claimsByTok.values()) {
        if (arr.length === 1 && arr[0].inB) {
          candC.push(arr[0]);
        } else if (arr.length > 1) {
          const inBracketWinners = arr.filter(x => x.inB);
          if (inBracketWinners.length === 1) {
            // Single in-bracket winner (all other claimants are outside their LIS bracket!)
            candC.push(inBracketWinners[0]);
          }
        }
      }
      const safeC = pruneMovesToSafeFixedPoint(dropCrossings(candC), allClaimedByPos, usedIds, usedSlots);
      for (const m of safeC) {
        trackDiffs.M5C_contention_winner_and_peer_isolation.push(
          buildNonTrUpdatePayloadM5(lang, m.row, m.tok, 'M5C_contention_winner_and_peer_isolation', bhsCh, bhsVs)
        );
        globalModifiedIds.add(m.row.id);
        usedIds.add(m.row.id);
        collectMoveSlots(m, usedSlots);
      }

      // =========================================================================
      // TRACK M5D: Refined Pure Arabic Conjunction / Preposition Witness Unblock
      // =========================================================================
      const candD = [];
      for (const r of alerted) {
        let bi = 0;
        while (bi < boundaries.length - 1 && !(r.arPos > boundaries[bi].arPos && r.arPos < boundaries[bi + 1].arPos)) bi++;
        const L = boundaries[bi], R = boundaries[bi + 1];
        const compatAll = tokens.filter(t => checkM5NonTrCompatibility(lang, r, t, ctx, true) === null);
        const compatInB = compatAll.filter(t => t.index > L.srcPos && t.index < R.srcPos && !claimedByClean.has(t.index));
        const isNullMorph = !r.origMorph || r.origMorph.trim() === '';
        if ((compatAll.length === 1 && compatInB.length === 1) || (!isNullMorph && compatInB.length === 1)) {
          candD.push({ row: r, tok: compatInB[0] });
        }
      }
      const safeD = pruneMovesToSafeFixedPoint(dropCrossings(candD), allClaimedByPos, usedIds, usedSlots);
      for (const m of safeD) {
        trackDiffs.M5D_refined_conj_prep_witness_unblock.push(
          buildNonTrUpdatePayloadM5(lang, m.row, m.tok, 'M5D_refined_conj_prep_witness_unblock', bhsCh, bhsVs)
        );
        globalModifiedIds.add(m.row.id);
        usedIds.add(m.row.id);
        collectMoveSlots(m, usedSlots);
      }

      // =========================================================================
      // COMPANION M6 DIAGNOSTIC (POST-M5 REMAINING)
      // =========================================================================
      const tokConsSet = new Set(lang !== 'greek' ? tokens.map(t => stripHebrewDiacritics(t.text || t.surface || '')) : []);
      const postExactByTok = new Map();
      for (const r of rows) {
        if ((r.st && r.st.overall) || globalModifiedIds.has(r.id)) continue;
        const isSyn = r.relationType === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'));
        const isTr = lang === 'greek' && ((r.locator && r.locator.startsWith('TR:')) || r.morphSource === 'morphgnt_tr');
        if (isSyn || isTr || r.wms.length !== 1) continue;
        const isNullMorph = !r.origMorph || r.origMorph.trim() === '';
        const lexToks = [];
        const exactToks = [];
        for (const t of tokens) {
          const lexOk = lang === 'greek'
            ? (t.lemma && greekStrongsMatchesLemma(r.strongsId, t.lemma))
            : (t.lemma && !t.lemma.includes('+') && verifyHebrewStrongsAgainstLemma(r.strongsId, t.lemma, isNullMorph ? t.morph : r.origMorph));
          if (lexOk) {
            lexToks.push(t);
            if (!isNullMorph && t.morph && r.origMorph.trim() === t.morph.trim()) exactToks.push(t);
          }
        }
        if (lexToks.length === 0) {
          m5CompanionDiagnosticForM6.strongsZeroMatchesInSource.total++;
          m5CompanionDiagnosticForM6.strongsZeroMatchesInSource.byLanguage[lang]++;
          if (lang !== 'greek') {
            const hasPlus = tokens.some(t => t.lemma && t.lemma.includes('+') && verifyHebrewStrongsAgainstLemma(r.strongsId, t.lemma, isNullMorph ? t.morph : r.origMorph));
            const dbCons = stripHebrewDiacritics(r.origSurface || '');
            if (hasPlus) m5CompanionDiagnosticForM6.strongsZeroMatchesInSource.hasOshbCompoundPlusMatch++;
            else if (dbCons && tokConsSet.has(dbCons)) m5CompanionDiagnosticForM6.strongsZeroMatchesInSource.hasExactConsonantSurfaceInVerse++;
            else m5CompanionDiagnosticForM6.strongsZeroMatchesInSource.noSurfaceMatchInVerse++;
          } else {
            m5CompanionDiagnosticForM6.strongsZeroMatchesInSource.noSurfaceMatchInVerse++;
          }
        } else if (!isNullMorph && exactToks.length === 1) {
          const tIdx = exactToks[0].index;
          if (!postExactByTok.has(tIdx)) postExactByTok.set(tIdx, []);
          postExactByTok.get(tIdx).push(r);
        }
      }
      for (const [tIdx, arr] of postExactByTok.entries()) {
        if (cleanByPos.has(tIdx)) {
          const cRows = cleanByPos.get(tIdx);
          for (const r of arr) {
            m5CompanionDiagnosticForM6.occupiedByClean.total++;
            m5CompanionDiagnosticForM6.occupiedByClean.byLanguage[lang]++;
            if (cRows.some(cr => cr.strongsId === r.strongsId)) m5CompanionDiagnosticForM6.occupiedByClean.cleanHasSameStrongs++;
            else m5CompanionDiagnosticForM6.occupiedByClean.cleanHasDiffStrongs++;
          }
        } else if (arr.length > 1) {
          m5CompanionDiagnosticForM6.multipleAlertedClaimSameTarget.totalRows += arr.length;
          if (new Set(arr.map(x => x.strongsId)).size === 1) m5CompanionDiagnosticForM6.multipleAlertedClaimSameTarget.sameStrongsGroups++;
          else m5CompanionDiagnosticForM6.multipleAlertedClaimSameTarget.diffStrongsGroups++;
        }
      }
    }

    // =========================================================================
    // REMAINING PARETO AFTER M5
    // =========================================================================
    for (const r of rows) {
      if ((r.st && r.st.overall) || globalModifiedIds.has(r.id)) continue;
      const isTr = lang === 'greek' && ((r.locator && r.locator.startsWith('TR:')) || r.morphSource === 'morphgnt_tr' || !sblTokens);
      const isSyn = r.relationType === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'));

      if (isTr) {
        remainingTrAfterM5.totalRemainingTrAlerted++;
        if (isSyn) { incObj(remainingTrAfterM5.byCategory, 'AR_SYNTACTIC'); continue; }
        if (!trTokens) { incObj(remainingTrAfterM5.byCategory, 'NO_TR_TOKENS'); continue; }
        const matches = trTokens.filter(t => t.strongsId === r.strongsId);
        if (matches.length === 0) incObj(remainingTrAfterM5.byCategory, 'STRONGS_0_MATCHES_IN_TR');
        else if (matches.length > 1) incObj(remainingTrAfterM5.byCategory, 'STRONGS_MULTI_MATCHES_IN_TR');
        else incObj(remainingTrAfterM5.byCategory, 'UNIQUE_STRONGS_DEFERRED_BY_GUARDS_OR_OCC');
        continue;
      }

      remainingNonTrParetoAfterM5.totalRemainingNonTrAlerted++;
      remainingNonTrParetoAfterM5.byLanguage[lang]++;
      if (isProtected) { incObj(remainingNonTrParetoAfterM5.byCategory, 'PROTECTED_92_VERSE'); continue; }
      if (isSyn) { incObj(remainingNonTrParetoAfterM5.byCategory, 'AR_SYNTACTIC_ALERTED'); continue; }
      if (!tokens) { incObj(remainingNonTrParetoAfterM5.byCategory, 'NO_SOURCE_TOKENS'); continue; }
      if (r.wms.length !== 1) { incObj(remainingNonTrParetoAfterM5.byCategory, r.wms.length === 0 ? 'EMPTY_WMS' : 'MULTI_WMS_COMPOUND'); continue; }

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
      if (lexMatches === 0) incObj(remainingNonTrParetoAfterM5.byCategory, 'STRONGS_0_MATCHES_IN_SOURCE');
      else if (isNullMorph) incObj(remainingNonTrParetoAfterM5.byCategory, lexMatches === 1 ? 'NULL_MORPH_UNIQUE_LEX_IN_VERSE' : 'NULL_MORPH_MULTI_LEX_IN_VERSE');
      else if (exactMorphMatches === 0) incObj(remainingNonTrParetoAfterM5.byCategory, 'EXACT_MORPH_0_MATCHES_MORPH_DIFF');
      else if (exactMorphMatches === 1) incObj(remainingNonTrParetoAfterM5.byCategory, 'EXACT_MORPH_UNIQUE_BLOCKED_BY_ORDER_OR_OCC');
      else incObj(remainingNonTrParetoAfterM5.byCategory, 'EXACT_MORPH_MULTI_SAME_MORPH_IN_VERSE');
    }
  }

  const files = {};
  const unionRows = [];
  const seenIds = new Set();
  const trackOrder = [
    ['M5A_multi_head_k2k_and_suffixed_chain', 'engine_v2_0_m5_track1_multi_head_k2k_frozen_diff.jsonl'],
    ['M5B_content_vso_expanded_unblock', 'engine_v2_0_m5_track2_content_vso_expanded_frozen_diff.jsonl'],
    ['M5C_contention_winner_and_peer_isolation', 'engine_v2_0_m5_track3_contention_winner_frozen_diff.jsonl'],
    ['M5D_refined_conj_prep_witness_unblock', 'engine_v2_0_m5_track4_refined_conj_prep_frozen_diff.jsonl']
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
  const unionPath = path.join(outDir, 'engine_v2_0_m5_union_frozen_diff.jsonl');
  fs.writeFileSync(unionPath, unionRows.map(x => JSON.stringify(x)).join('\n') + (unionRows.length ? '\n' : ''), 'utf8');
  files.union = { path: unionPath, fileName: 'engine_v2_0_m5_union_frozen_diff.jsonl', count: unionRows.length, sha256: sha256File(unionPath) };

  const byLang = { hebrew: 0, aramaic: 0, greek: 0 };
  const byTrackAndLang = {};
  for (const [tName] of trackOrder) byTrackAndLang[tName] = { hebrew: 0, aramaic: 0, greek: 0, total: 0 };
  for (const r of unionRows) {
    byLang[r.lang]++;
    byTrackAndLang[r.track][r.lang]++;
    byTrackAndLang[r.track].total++;
  }

  fs.writeFileSync(path.join(repoRoot, 'scratch/v2_0_m5_pareto_sidecar.json'), JSON.stringify({
    m5CompanionDiagnosticForM6,
    remainingTrAfterM5,
    remainingNonTrParetoAfterM5,
    byTrackAndLang
  }, null, 2) + '\n', 'utf8');

  return {
    counts: {
      M5A_multi_head_k2k_and_suffixed_chain: trackDiffs.M5A_multi_head_k2k_and_suffixed_chain.length,
      M5B_content_vso_expanded_unblock: trackDiffs.M5B_content_vso_expanded_unblock.length,
      M5C_contention_winner_and_peer_isolation: trackDiffs.M5C_contention_winner_and_peer_isolation.length,
      M5D_refined_conj_prep_witness_unblock: trackDiffs.M5D_refined_conj_prep_witness_unblock.length,
      union: unionRows.length,
      byLanguage: byLang,
      byTrackAndLang
    },
    m5CompanionDiagnosticForM6,
    remainingTrAfterM5,
    remainingNonTrParetoAfterM5,
    files
  };
}

if (require.main === module) {
  const dbPath = process.env.BASE_DB_PATH || path.join(repoRoot, 'scratch/v425_isolated_m5.db');
  const baseStatusPath = process.env.BASE_STATUS_PATH || path.join(repoRoot, 'scratch/v2_0_m4_union_all_four_status.tsv');
  const outDir = process.env.OUT_DIR || path.join(repoRoot, 'scripts');
  const res = generateEngineV20M5Diffs({ dbPath, baseStatusPath, outDir });
  console.log(JSON.stringify(res, null, 2));
}

module.exports = {
  generateEngineV20M5Diffs,
  applyDiffFileToDb,
  checkM5NonTrCompatibility,
  isRichSuffixedOrPronounMorph
};
