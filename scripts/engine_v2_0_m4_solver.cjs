/**
 * engine_v2_0_m4_solver.cjs
 *
 * Engine v2.0 — Milestone 4 (Partial-Bracket Monotonic Unique/Bracket-Unique Chains
 * + Local Content-Word VSO/Construct Unblock + TR Partial-Bracket Chain)
 *
 * Built on accredited v1.0.424+424 (`38c0f5f234f0eeab4faedb081a9583ea07dba661`,
 * DB SHA-256 `732339f2831fe9feeafda689e8d34541bd978b7fc3c4937e7f4673c02543f67c`).
 * Strictly inside `scripts/` ONLY — NO edits to `mobile/**` or `.github/**`, NO APK build.
 *
 * Four Pairwise-Disjoint, 100% Standalone Tracks:
 *   - M4A_in_bracket_verse_unique_chain:
 *       Partial-bracket strictly monotonic solver for verse-unique compatible alerted rows
 *       (EXACT_MORPH_UNIQUE + NULL_MORPH_UNIQUE) inside LIS brackets, ignoring unmatchable peers
 *       that poisoned M2/M3 full-bracket DP, with whole-verse atomic fixed-point occupancy pruning
 *       and strict bare-preposition contextual guard.
 *   - M4B_in_bracket_bracket_unique_chain:
 *       Disjoint coupled chains unlocked by bracket-unique exact-morph matches (lemma+morph occurs
 *       multiple times in verse, but uniquely inside its LIS bracket [L, R]), strictly monotonic,
 *       with atomic fixed-point occupancy pruning.
 *   - M4C_local_vso_content_word_unblock:
 *       Disjoint content-word-only (Noun/Verb/Adj/Adv; NEVER bare prep/conj/article/pronoun)
 *       exact-morph verse-unique local word-order inversions (VSO/construct, |origPos - targetPos| <= 3
 *       or local in-bracket swap) and the in-bracket chains they unblock, with atomic fixed-point pruning.
 *   - M4D_tr_partial_bracket_unique_chain:
 *       Partial-bracket unique-target Scrivener TR solver + atomic fixed-point chain unblock for
 *       remaining solvable TR rows (preserving 100% of grammar_notes, all M1 guards active).
 *
 * Also computes:
 *   - `exactMorphUnique117kDiagnosticOnV424`: complete breakdown of all 117,103
 *     EXACT_MORPH_UNIQUE_BLOCKED_BY_ORDER_OR_OCC rows on v424 by blocking reason & language.
 *   - `remainingTrAfterM4` and `remainingNonTrParetoAfterM4`.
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
  normGreekWord,
  normGreekPolytonicFold,
  verifyHebrewStrongsAgainstLemma,
  greekStrongsMatchesLemma,
  deriveCanonicalMorphFields,
  strongsHebrewMap,
  loadAllSources
} = require('./full_66_books_audit_helpers.cjs');
const { loadProtectedAdjudicatedVerses } = require('./protected_adjudicated_registry.cjs');
const {
  validateTrContextualGuards,
  deriveTrColumns,
  stripGreekTrailingPunct
} = require('./engine_v2_0_m1_tr_solver.cjs');
const {
  applyDiffFileToDb
} = require('./engine_v2_0_m2_dp_solver.cjs');
const {
  computeLisAnchors,
  checkTrDpCompatibility,
  checkM3NonTrCompatibility
} = require('./engine_v2_0_m3_solver.cjs');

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

const AR_BARE_PREP_WITNESS = /^(و|ف)?(الي|علي|في|من|عن|مع|عند|بين|تحت|فوق|امام|وراء|نحو|لدي|قبل|بعد|ضد|دون|بلا|حسب|لاجل|منذ|حتي|ل|ب|ك|اليهم|اليها|اليه|الينا|اليك|اليكم|عليهم|عليها|عليه|علينا|عليك|عليكم|فيهم|فيها|فيه|فينا|فيك|فيكم|منهم|منها|منه|منا|منك|منكم|عنهم|عنها|عنه|عنا|عنك|عنكم|معهم|معها|معه|معنا|معك|معكم|لهم|لها|له|لنا|لك|لكم|لي|بهم|بها|به|بنا|بك|بكم|بي)$/;

const AR_BARE_PREP_NO_CONTENT = /^(و|ف)?(في|من|الي|علي|عن|مع|عند|بين|له|لها|لهم|لهن|لي|لك|لكم|لنا|به|بها|بهم|بي|بك|بكم|بنا|فيه|فيها|فيهم|فينا|فيك|فيكم|منه|منها|منهم|منا|منك|منكم|عليه|عليها|عليهم|علينا|عليك|عليكم|اليه|اليها|اليهم|الينا|اليك|اليكم|عنه|عنها|عنهم|عنا|عنك|عنكم|معه|معها|معهم|معنا|معك|معكم)$/;

const AR_BARE_CONJ_WITNESS = /^(و|ف|ثم|لكن|ولكن|ولكنه|ولكنها|ولكنهم|اما|واما|بل|او|ايضا|حتي|ان|وان|فان|اذ|واذ|فاذ|لان|لانه|لانها|لانهم|لاننا|لانك|لانكم|فلما|ولما|وكذلك|مع|وانما|لكي|كي|قد|واذا|فاذا|لئلا|ولا|فلا|وإلا|والا|إلا|الا|كما|وكما|حين|وحين|إذ|وإذ|لو|ولو|إن|وإن|فإن|فانما|فاما|ولكنك|ولكنكم|ولكننا|بما|فبما|والي|والى|ومن|وفي|وعلي|وعلى|وهكذا|فهكذا|هكذا)$/;

const AR_1P2P_PREP_PRONOUN = /^(و|ف)?(اليك|اليكم|الينا|عليك|عليكم|علينا|لك|لكم|لنا|لي|فيك|فيكم|فينا|منك|منكم|منا|عنك|عنكم|عنا|معك|معكم|معنا|بك|بكم|بنا|بي)$/;

/**
 * Strict M4 compatibility guard (extends M3 with bare-prep, bare-conj,
 * bare-Arabic-prep-on-content, G846 1p/2p prep guard, and Greek G1519/G1520 breathing-homograph guards).
 */
function checkM4NonTrCompatibility(lang, row, tok, ctx) {
  const err = checkM3NonTrCompatibility(lang, row, tok, ctx);
  if (err) return err;

  const arBare = stripArabicBare(row.arWord);

  // Guard B: Greek G1519 (εἰς, prep P-) vs G1520 (εἷς, numeral/adj A-) polytonic-fold homograph disambiguator
  if (lang === 'greek') {
    if (row.strongsId === 'G1519' && (!tok.morph || !tok.morph.startsWith('P-'))) {
      return 'DEFERRED_M4_G1519_NOT_PREP';
    }
    if (row.strongsId === 'G1520' && (!tok.morph || !tok.morph.startsWith('A-'))) {
      return 'DEFERRED_M4_G1520_NOT_ADJ';
    }
    // Guard E: 3rd-person pronoun G846 (αὐτός) must NEVER bind to a 1st/2nd-person Arabic prep+pronoun (e.g. Phil 2:28 #2 إِلَيْكُمْ)
    if (row.strongsId === 'G846' && AR_1P2P_PREP_PRONOUN.test(arBare)) {
      return 'DEFERRED_M4_G846_ON_1P2P_AR_PREP';
    }
  }

  // Guard A: Bare Arabic preposition / prep+pronoun must NEVER bind to a Noun, Verb, or Adjective
  if (AR_BARE_PREP_NO_CONTENT.test(arBare)) {
    const isContentNVA = lang === 'greek'
      ? (tok.morph && (tok.morph.startsWith('N-') || tok.morph.startsWith('V-') || tok.morph.startsWith('A-')))
      : (() => {
        const parts = (tok.morph || '').split('/').filter(seg => !/^S[a-z]/i.test(seg));
        if (parts.length === 0) return false;
        const core = parts[parts.length - 1].replace(/^[HA](?=[A-Z])/, '');
        return core.startsWith('N') || core.startsWith('V') || core.startsWith('A');
      })();
    if (isContentNVA) {
      return 'DEFERRED_M4_BARE_AR_PREP_ON_CONTENT';
    }
  }

  const isRelocating = row.origPos !== tok.index;
  if (isRelocating) {
    if (lang !== 'greek') {
      // Bare Hebrew/Aramaic preposition (HR or AR without suffix) must have an Arabic preposition witness when relocating
      if (tok.morph === 'HR' || tok.morph === 'AR') {
        if (!AR_BARE_PREP_WITNESS.test(arBare)) {
          return 'DEFERRED_M4_HEB_BARE_PREP_NO_AR_WITNESS';
        }
      }
      // Guard C (Hebrew/Aramaic): Bare conjunction (HC / AC) must have an Arabic conjunction witness when relocating
      if (tok.morph === 'HC' || tok.morph === 'AC') {
        if (!AR_BARE_CONJ_WITNESS.test(arBare)) {
          return 'DEFERRED_M4_HEB_BARE_CONJ_NO_AR_WITNESS';
        }
      }
    } else {
      // Bare Greek preposition (P-) must have an Arabic preposition witness when relocating
      if (tok.morph && tok.morph.startsWith('P-')) {
        if (!AR_BARE_PREP_WITNESS.test(arBare)) {
          return 'DEFERRED_M4_GREEK_BARE_PREP_NO_AR_WITNESS';
        }
      }
      // Guard C (Greek): Bare conjunction (C-, especially G2532 καὶ / G1161 δέ) must have an Arabic conjunction witness when relocating
      if (tok.morph && tok.morph.startsWith('C-')) {
        if (!AR_BARE_CONJ_WITNESS.test(arBare)) {
          return 'DEFERRED_M4_GREEK_BARE_CONJ_NO_AR_WITNESS';
        }
      }
    }
  }
  return null;
}

/**
 * Returns true ONLY for content-word POS (Noun, Proper Noun, Verb, Adjective, Adverb).
 * Used strictly by Track M4C (local VSO/construct inversions).
 */
function isContentWordMorph(lang, morph) {
  if (!morph || !morph.trim()) return false;
  const m = morph.trim();
  if (lang === 'greek') {
    return m.startsWith('N-') || m.startsWith('V-') || m.startsWith('A-') || m.startsWith('D-');
  }
  // Hebrew / Aramaic OSHB: inspect core segment (last non-suffix segment)
  const parts = m.split('/').filter(seg => !/^S[a-z]/i.test(seg));
  if (parts.length === 0) return false;
  const core = parts[parts.length - 1].replace(/^[HA](?=[A-Z])/, '');
  return core.startsWith('N') || core.startsWith('V') || core.startsWith('A') || core.startsWith('D');
}

function buildTrUpdatePayloadM4(row, trTok, track) {
  const trPos = trTok.index;
  const stripped = stripGreekTrailingPunct(trTok.surface);
  const cleanSurf = (stripped && normGreekWord(stripped) === normGreekWord(trTok.surface)) ? stripped : trTok.surface;
  const derived = deriveTrColumns(trTok.grammar, row.morphPos, row.morphVoice);
  const newOrigWord = (row.origWord && trTok.lemma && normGreekPolytonicFold(row.origWord) === normGreekPolytonicFold(trTok.lemma))
    ? row.origWord : (trTok.lemma || row.origWord);
  const newLocator = `TR:B${row.bookId}.C${row.chapter}.V${row.verse}.w${trPos}`;
  const newVerifiedSource = (row.verifiedSource && row.verifiedSource.trim() && row.verifiedSource !== 'morphgnt_sblgnt')
    ? row.verifiedSource : 'scrivener_tr';
  return {
    id: row.id,
    ref: `${TR_BOOK_OSIS_MAP[row.bookId]} ${row.chapter}:${row.verse} #${row.arPos}`,
    bookId: row.bookId, chapter: row.chapter, verse: row.verse, arPos: row.arPos,
    arWord: row.arWord, lang: 'greek', strongsId: row.strongsId, track,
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
      orig_word: newOrigWord, orig_surface: cleanSurf, orig_word_lang: 'greek',
      orig_word_position: trPos, orig_morphology: trTok.grammar,
      ...derived,
      morph_source: 'morphgnt_tr', verified_source: newVerifiedSource, verified_locator: newLocator,
      grammar_notes: row.grammarNotes,
      wms: row.wms.map(w => ({ rowid: w.rowid, strongs_id: w.strongsId, orig_component: cleanSurf, orig_morphology: trTok.grammar, morph_source: 'morphgnt_tr', link_role: 'primary', link_order: 1, orig_word_position: trPos }))
    }
  };
}

function buildNonTrUpdatePayloadM4(lang, row, tok, track, bhsCh, bhsVs) {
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

/**
 * Drop any pair of moves that cross each other in arPos vs tok.index (strictly monotonic filter).
 */
function dropCrossings(moves) {
  return moves.filter((a, i) => {
    for (let j = 0; j < moves.length; j++) {
      if (i === j) continue;
      const b = moves[j];
      if ((a.row.arPos < b.row.arPos && a.tok.index >= b.tok.index) ||
          (a.row.arPos > b.row.arPos && a.tok.index <= b.tok.index)) return false;
    }
    return true;
  });
}

/**
 * Fixed-point atomic occupancy pruning on single-row moves against `allClaimedByPos`.
 * Optionally excludes any move touching `forbiddenIds` or `forbiddenSlots` so tracks remain
 * 100% pairwise disjoint AND 100% standalone on the base DB!
 */
function pruneMovesToSafeFixedPoint(moves, allClaimedByPos, forbiddenIds = null, forbiddenSlots = null) {
  // Remove any two moves targeting the exact same tok.index (contention -> defer both)
  const byTarget = new Map();
  for (const m of moves) {
    if (forbiddenIds && forbiddenIds.has(m.row.id)) continue;
    if (forbiddenSlots) {
      if (forbiddenSlots.has(m.tok.index)) continue;
      if (m.row.origPos && forbiddenSlots.has(m.row.origPos)) continue;
      const locM = m.row.locator && m.row.locator.match(/\.w(\d+)$/);
      if (locM && forbiddenSlots.has(Number(locM[1]))) continue;
      if (m.row.wms.some(w => w.pos && forbiddenSlots.has(w.pos))) continue;
    }
    if (!byTarget.has(m.tok.index)) byTarget.set(m.tok.index, []);
    byTarget.get(m.tok.index).push(m);
  }
  let active = [];
  for (const arr of byTarget.values()) {
    if (arr.length === 1) active.push(arr[0]);
  }

  let changed = true;
  while (changed) {
    changed = false;
    const movingIds = new Set(active.map(m => m.row.id));
    const next = [];
    for (const m of active) {
      const occupants = allClaimedByPos.get(m.tok.index);
      let ok = true;
      if (occupants) {
        for (const occId of occupants) {
          if (occId !== m.row.id && !movingIds.has(occId)) {
            ok = false;
            break;
          }
        }
      }
      // Also prevent vacating a currently-colliding old slot occupied by an unmodified neighbor
      // (which would change that unmodified neighbor's sourceLocator axis -> unmodifiedNeighborsChanged > 0)
      if (ok && m.row.origPos && m.row.origPos !== m.tok.index) {
        const oldOcc = allClaimedByPos.get(m.row.origPos);
        if (oldOcc) {
          for (const occId of oldOcc) {
            if (occId !== m.row.id && !movingIds.has(occId)) {
              ok = false;
              break;
            }
          }
        }
      }
      if (ok) next.push(m);
      else changed = true;
    }
    active = next;
  }
  return active;
}

function collectMoveSlots(m, slotSet) {
  slotSet.add(m.tok.index);
  if (m.row.origPos) slotSet.add(m.row.origPos);
  const locM = m.row.locator && m.row.locator.match(/\.w(\d+)$/);
  if (locM) slotSet.add(Number(locM[1]));
  for (const w of m.row.wms) if (w.pos) slotSet.add(w.pos);
}

function generateEngineV20M4Diffs({ dbPath, baseStatusPath, outDir }) {
  const protectedSet = loadProtectedAdjudicatedVerses();
  const statusMap = new Map();
  for (const line of fs.readFileSync(baseStatusPath, 'utf8').split(/\r?\n/)) {
    if (!line) continue;
    const p = line.split('\t');
    statusMap.set(p[0], { overall: p[3] === '1', lex: p[4] === '1', ls: p[5] === '1', morph: p[6] === '1', loc: p[7] === '1' });
  }

  const { oshbByBook, sblByBook, trByOsis } = loadAllSources();

  const wmOut = path.join(repoRoot, `scratch/_tmp_v20_m4_gen_wm_${process.pid}.tsv`);
  const wmsOut = path.join(repoRoot, `scratch/_tmp_v20_m4_gen_wms_${process.pid}.tsv`);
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
    M4A_in_bracket_verse_unique_chain: [],
    M4B_in_bracket_bracket_unique_chain: [],
    M4C_local_vso_content_word_unblock: [],
    M4D_tr_partial_bracket_unique_chain: []
  };
  const globalModifiedIds = new Set();
  const incObj = (o, k) => { o[k] = (o[k] || 0) + 1; };

  // Diagnostic of the 117,103 EXACT_MORPH_UNIQUE block on v424 (before M4)
  const exactMorphUnique117kDiagnosticOnV424 = {
    total: 0,
    byLanguage: { hebrew: 0, aramaic: 0, greek: 0 },
    byBlockingReason: {},
    byBlockingReasonAndLanguage: { hebrew: {}, aramaic: {}, greek: {} }
  };

  // Remaining Pareto AFTER M4
  const remainingTrAfterM4 = { totalRemainingTrAlerted: 0, byCategory: {} };
  const remainingNonTrParetoAfterM4 = {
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

    // =========================================================================
    // TRACK M4D: Partial-Bracket Unique-Target TR Chain Unblock
    // =========================================================================
    if (!isProtected && lang === 'greek' && trTokens && trTokens.length > 0) {
      const trClaimedByPos = new Map();
      const addTrClaim = (pos, id) => {
        if (!pos) return;
        if (!trClaimedByPos.has(pos)) trClaimedByPos.set(pos, new Set());
        trClaimedByPos.get(pos).add(id);
      };
      const cleanSblClaimsSameLemmaSet = new Set();
      const cleanSblNormSurfaces = new Set();
      const trSurfaceCount = new Map();
      for (const t of trTokens) {
        const n = normGreekWord(t.surface);
        trSurfaceCount.set(n, (trSurfaceCount.get(n) || 0) + 1);
      }
      for (const r of rows) {
        const isSyn = r.relationType === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'));
        if (isSyn) continue;
        const isTr = (r.locator && r.locator.startsWith('TR:')) || r.morphSource === 'morphgnt_tr';
        if (isTr) {
          const locM = r.locator && r.locator.match(/\.w(\d+)$/);
          if (r.origPos) addTrClaim(r.origPos, r.id);
          if (locM) addTrClaim(Number(locM[1]), r.id);
          for (const w of r.wms) if (w.pos) addTrClaim(w.pos, r.id);
        } else if (r.st && r.st.overall) {
          if (r.strongsId) cleanSblClaimsSameLemmaSet.add(r.strongsId);
          if (r.origSurface) cleanSblNormSurfaces.add(normGreekWord(r.origSurface));
        }
      }
      const trCtx = { cleanSblClaimsSameLemmaSet, cleanSblNormSurfaces, trSurfaceCount };
      const trMoves = [];
      for (const r of rows) {
        if (r.st && r.st.overall) continue;
        const isTr = (r.locator && r.locator.startsWith('TR:')) || r.morphSource === 'morphgnt_tr';
        if (!isTr || r.wms.length !== 1 || r.wms[0].strongsId !== r.strongsId) continue;
        const compatToks = trTokens.filter(t => checkTrDpCompatibility(r, t, trCtx) === null);
        if (compatToks.length === 1) {
          const tok = compatToks[0];
          // Guard F (TR): Forbid long-range jumps (>5) for pronouns/particles/conjunctions/prepositions in M4D (e.g. Acts 7:20 #2 ذلِكَ -> αὐτοῦ 2->20)
          const isTrFunc = /^(P-|CONJ|PREP|T-|PRT|D-|C-)/.test(tok.grammar || '') || r.strongsId === 'G846';
          const jumpDist = r.origPos ? Math.abs(r.origPos - tok.index) : Math.abs(r.arPos - tok.index);
          if (isTrFunc && jumpDist > 5) continue;
          trMoves.push({ row: r, tok });
        }
      }
      const safeTr = pruneMovesToSafeFixedPoint(dropCrossings(trMoves), trClaimedByPos);
      for (const m of safeTr) {
        trackDiffs.M4D_tr_partial_bracket_unique_chain.push(
          buildTrUpdatePayloadM4(m.row, m.tok, 'M4D_tr_partial_bracket_unique_chain')
        );
        globalModifiedIds.add(m.row.id);
      }
    }

    // =========================================================================
    // NON-TR TRACKS (M4A, M4B, M4C) + 117k DIAGNOSTIC ON v424
    // =========================================================================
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
      const alertedByPos = new Map();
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
          if (r.origPos) claimedByClean.add(r.origPos);
          if (locW) claimedByClean.add(locW);
          for (const w of r.wms) if (w.pos) claimedByClean.add(w.pos);
          if (r.origPos) rawAnchors.push({ arPos: r.arPos, srcPos: r.origPos });
        } else {
          const pSet = new Set();
          if (r.origPos) pSet.add(r.origPos);
          if (locW) pSet.add(locW);
          for (const w of r.wms) if (w.pos) pSet.add(w.pos);
          for (const p of pSet) {
            if (!alertedByPos.has(p)) alertedByPos.set(p, []);
            alertedByPos.get(p).push(r);
          }
        }
      }
      rawAnchors.sort((a, b) => a.arPos - b.arPos);
      const lisAnchors = computeLisAnchors(rawAnchors);
      const boundaries = [{ arPos: 0, srcPos: 0 }, ...lisAnchors, { arPos: Infinity, srcPos: tokens.length + 1 }];

      // --- 117k diagnostic on v424 ---
      const exactUniqueRows = [];
      for (const r of rows) {
        if (r.st && r.st.overall) continue;
        const isSyn = r.relationType === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'));
        if (isSyn) continue;
        const isTr = lang === 'greek' && ((r.locator && r.locator.startsWith('TR:')) || r.morphSource === 'morphgnt_tr');
        if (isTr || r.wms.length !== 1) continue;
        const isNullMorph = !r.origMorph || r.origMorph.trim() === '';
        if (isNullMorph) continue;
        const exactToks = [];
        for (const t of tokens) {
          const lexOk = lang === 'greek'
            ? (t.lemma && greekStrongsMatchesLemma(r.strongsId, t.lemma))
            : (t.lemma && !t.lemma.includes('+') && verifyHebrewStrongsAgainstLemma(r.strongsId, t.lemma, r.origMorph));
          if (lexOk && t.morph && r.origMorph.trim() === t.morph.trim()) exactToks.push(t);
        }
        if (exactToks.length === 1) exactUniqueRows.push({ row: r, tok: exactToks[0] });
      }
      const diagClaimCnt = new Map();
      for (const c of exactUniqueRows) diagClaimCnt.set(c.tok.index, (diagClaimCnt.get(c.tok.index) || 0) + 1);
      for (const { row: r, tok: targetTok } of exactUniqueRows) {
        exactMorphUnique117kDiagnosticOnV424.total++;
        exactMorphUnique117kDiagnosticOnV424.byLanguage[lang]++;
        const occClean = claimedByClean.has(targetTok.index);
        const occAlerted = (alertedByPos.get(targetTok.index) || []).filter(x => x.id !== r.id);
        let bi = 0;
        while (bi < boundaries.length - 1 && !(r.arPos > boundaries[bi].arPos && r.arPos < boundaries[bi + 1].arPos)) bi++;
        const L = boundaries[bi], R = boundaries[bi + 1];
        const inB = targetTok.index > L.srcPos && targetTok.index < R.srcPos;
        const compatErr = checkM4NonTrCompatibility(lang, r, targetTok, ctx);
        let reason = '';
        if (compatErr) reason = 'COMPAT_GUARD_REJECTED';
        else if (occClean) reason = 'OCCUPIED_BY_CLEAN';
        else if ((diagClaimCnt.get(targetTok.index) || 1) > 1) reason = 'MULTIPLE_ALERTED_CLAIM_SAME_TARGET';
        else if (r.origPos === targetTok.index) reason = occAlerted.length > 0 ? 'AT_TARGET_BUT_ALERTED_COLLISION' : 'AT_TARGET_FIELDS_ONLY';
        else if (inB) reason = occAlerted.length > 0 ? 'IN_BRACKET_OCCUPIED_BY_ALERTED' : 'IN_BRACKET_TARGET_FREE_BLOCKED_BY_UNMATCHABLE_PEER';
        else reason = occAlerted.length > 0 ? 'CROSSES_LIS_ANCHOR_VSO_AND_OCCUPIED_BY_ALERTED' : 'CROSSES_LIS_ANCHOR_VSO_TARGET_FREE';
        incObj(exactMorphUnique117kDiagnosticOnV424.byBlockingReason, reason);
        incObj(exactMorphUnique117kDiagnosticOnV424.byBlockingReasonAndLanguage[lang], reason);
      }

      // --- Build candidate pools for M4A, M4B, M4C ---
      const candA = [];
      const candB = [];
      const candC = [];

      for (const r of rows) {
        if (r.st && r.st.overall) continue;
        const isSyn = r.relationType === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'));
        if (isSyn) continue;
        const isTr = lang === 'greek' && ((r.locator && r.locator.startsWith('TR:')) || r.morphSource === 'morphgnt_tr');
        if (isTr || r.wms.length !== 1 || r.wms[0].strongsId !== r.strongsId) continue;

        const isNullMorph = !r.origMorph || r.origMorph.trim() === '';
        let bi = 0;
        while (bi < boundaries.length - 1 && !(r.arPos > boundaries[bi].arPos && r.arPos < boundaries[bi + 1].arPos)) bi++;
        const L = boundaries[bi], R = boundaries[bi + 1];

        const compatAll = tokens.filter(t => checkM4NonTrCompatibility(lang, r, t, ctx) === null);
        const compatInB = compatAll.filter(t => t.index > L.srcPos && t.index < R.srcPos && !claimedByClean.has(t.index));

        if (compatAll.length === 1 && !claimedByClean.has(compatAll[0].index)) {
          const tok = compatAll[0];
          const inB = tok.index > L.srcPos && tok.index < R.srcPos;
          if (inB) {
            candA.push({ row: r, tok });
            candB.push({ row: r, tok });
            candC.push({ row: r, tok, isContent: isContentWordMorph(lang, tok.morph), inB: true, isNullMorph });
          } else if (!isNullMorph && isContentWordMorph(lang, tok.morph)) {
            const dist = r.origPos ? Math.abs(r.origPos - tok.index) : 99;
            // Guard D: Cross-anchor local VSO/construct move must have |origPos - targetPos| <= 2
            // AND cross AT MOST 1 clean LIS anchor!
            const crossedAnchors = lisAnchors.filter(a =>
              (r.arPos < a.arPos && tok.index > a.srcPos) ||
              (r.arPos > a.arPos && tok.index < a.srcPos)
            ).length;
            if (dist <= 2 && crossedAnchors <= 1) {
              candC.push({ row: r, tok, isContent: true, inB: false, isNullMorph: false });
            }
          }
        } else if (!isNullMorph && compatInB.length === 1) {
          candB.push({ row: r, tok: compatInB[0] });
          candC.push({ row: r, tok: compatInB[0], isContent: isContentWordMorph(lang, compatInB[0].morph), inB: true, isNullMorph: false });
        }
      }

      const usedIds = new Set();
      const usedSlots = new Set();

      // Track M4A: strictly monotonic verse-unique inside LIS brackets
      const safeA = pruneMovesToSafeFixedPoint(dropCrossings(candA), allClaimedByPos);
      for (const m of safeA) {
        trackDiffs.M4A_in_bracket_verse_unique_chain.push(
          buildNonTrUpdatePayloadM4(lang, m.row, m.tok, 'M4A_in_bracket_verse_unique_chain', bhsCh, bhsVs)
        );
        globalModifiedIds.add(m.row.id);
        usedIds.add(m.row.id);
        collectMoveSlots(m, usedSlots);
      }

      // Track M4B: disjoint chains unlocked by bracket-unique exact-morph matches (strictly monotonic)
      const safeB = pruneMovesToSafeFixedPoint(dropCrossings(candB), allClaimedByPos, usedIds, usedSlots);
      for (const m of safeB) {
        trackDiffs.M4B_in_bracket_bracket_unique_chain.push(
          buildNonTrUpdatePayloadM4(lang, m.row, m.tok, 'M4B_in_bracket_bracket_unique_chain', bhsCh, bhsVs)
        );
        globalModifiedIds.add(m.row.id);
        usedIds.add(m.row.id);
        collectMoveSlots(m, usedSlots);
      }

      // Track M4C: disjoint content-word local VSO/construct inversions (cross-anchor dist<=2 & <=1 anchor OR local in-bracket swap)
      // Enforce: (1) NO non-content-word or NULL_MORPH row participates in any crossing;
      // (2) NO two rows sharing the same strongsId may cross each other (prevents case-swap inversion like 1Cor 2:13 #16-#17).
      const candCFiltered = candC.filter((a, i) => {
        for (let j = 0; j < candC.length; j++) {
          if (i === j) continue;
          const b = candC[j];
          const crosses = (a.row.arPos < b.row.arPos && a.tok.index >= b.tok.index) ||
                          (a.row.arPos > b.row.arPos && a.tok.index <= b.tok.index);
          if (!crosses) continue;
          if (a.isNullMorph || !a.isContent) return false;
          if (a.row.strongsId && b.row.strongsId && a.row.strongsId === b.row.strongsId) return false;
        }
        return true;
      });
      const safeC = pruneMovesToSafeFixedPoint(candCFiltered, allClaimedByPos, usedIds, usedSlots);
      for (const m of safeC) {
        trackDiffs.M4C_local_vso_content_word_unblock.push(
          buildNonTrUpdatePayloadM4(lang, m.row, m.tok, 'M4C_local_vso_content_word_unblock', bhsCh, bhsVs)
        );
        globalModifiedIds.add(m.row.id);
        usedIds.add(m.row.id);
        collectMoveSlots(m, usedSlots);
      }
    }

    // =========================================================================
    // REMAINING PARETO AFTER M4
    // =========================================================================
    for (const r of rows) {
      if ((r.st && r.st.overall) || globalModifiedIds.has(r.id)) continue;
      const isTr = lang === 'greek' && ((r.locator && r.locator.startsWith('TR:')) || r.morphSource === 'morphgnt_tr' || !sblTokens);
      const isSyn = r.relationType === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'));

      if (isTr) {
        remainingTrAfterM4.totalRemainingTrAlerted++;
        if (isSyn) { incObj(remainingTrAfterM4.byCategory, 'AR_SYNTACTIC'); continue; }
        if (!trTokens) { incObj(remainingTrAfterM4.byCategory, 'NO_TR_TOKENS'); continue; }
        const matches = trTokens.filter(t => t.strongsId === r.strongsId);
        if (matches.length === 0) incObj(remainingTrAfterM4.byCategory, 'STRONGS_0_MATCHES_IN_TR');
        else if (matches.length > 1) incObj(remainingTrAfterM4.byCategory, 'STRONGS_MULTI_MATCHES_IN_TR');
        else incObj(remainingTrAfterM4.byCategory, 'UNIQUE_STRONGS_DEFERRED_BY_GUARDS_OR_OCC');
        continue;
      }

      remainingNonTrParetoAfterM4.totalRemainingNonTrAlerted++;
      remainingNonTrParetoAfterM4.byLanguage[lang]++;
      if (isProtected) { incObj(remainingNonTrParetoAfterM4.byCategory, 'PROTECTED_92_VERSE'); continue; }
      if (isSyn) { incObj(remainingNonTrParetoAfterM4.byCategory, 'AR_SYNTACTIC_ALERTED'); continue; }
      if (!tokens) { incObj(remainingNonTrParetoAfterM4.byCategory, 'NO_SOURCE_TOKENS'); continue; }
      if (r.wms.length !== 1) { incObj(remainingNonTrParetoAfterM4.byCategory, r.wms.length === 0 ? 'EMPTY_WMS' : 'MULTI_WMS_COMPOUND'); continue; }

      const isNullMorph = !r.origMorph || r.origMorph.trim() === '';
      let lexMatches = 0;
      let exactMorphMatches = 0;
      for (const t of tokens) {
        const lexOk = lang === 'greek'
          ? (t.lemma && greekStrongsMatchesLemma(r.strongsId, t.lemma))
          : (t.lemma && !t.lemma.includes('+') && verifyHebrewStrongsAgainstLemma(r.strongsId, t.lemma, isNullMorph ? t.morph : r.origMorph));
        if (lexOk) {
          lexMatches++;
          if (!isNullMorph && t.morph && r.origMorph.trim() === t.morph.trim()) exactMorphMatches++;
        }
      }
      if (lexMatches === 0) incObj(remainingNonTrParetoAfterM4.byCategory, 'STRONGS_0_MATCHES_IN_SOURCE');
      else if (isNullMorph) incObj(remainingNonTrParetoAfterM4.byCategory, lexMatches === 1 ? 'NULL_MORPH_UNIQUE_LEX_IN_VERSE' : 'NULL_MORPH_MULTI_LEX_IN_VERSE');
      else if (exactMorphMatches === 0) incObj(remainingNonTrParetoAfterM4.byCategory, 'EXACT_MORPH_0_MATCHES_MORPH_DIFF');
      else if (exactMorphMatches === 1) incObj(remainingNonTrParetoAfterM4.byCategory, 'EXACT_MORPH_UNIQUE_BLOCKED_BY_ORDER_OR_OCC');
      else incObj(remainingNonTrParetoAfterM4.byCategory, 'EXACT_MORPH_MULTI_SAME_MORPH_IN_VERSE');
    }
  }

  const files = {};
  const unionRows = [];
  const seenIds = new Set();
  const trackOrder = [
    ['M4A_in_bracket_verse_unique_chain', 'engine_v2_0_m4_track1_verse_unique_chain_frozen_diff.jsonl'],
    ['M4B_in_bracket_bracket_unique_chain', 'engine_v2_0_m4_track2_bracket_unique_chain_frozen_diff.jsonl'],
    ['M4C_local_vso_content_word_unblock', 'engine_v2_0_m4_track3_local_vso_content_frozen_diff.jsonl'],
    ['M4D_tr_partial_bracket_unique_chain', 'engine_v2_0_m4_track4_tr_partial_chain_frozen_diff.jsonl']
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
  const unionPath = path.join(outDir, 'engine_v2_0_m4_union_frozen_diff.jsonl');
  fs.writeFileSync(unionPath, unionRows.map(x => JSON.stringify(x)).join('\n') + (unionRows.length ? '\n' : ''), 'utf8');
  files.union = { path: unionPath, fileName: 'engine_v2_0_m4_union_frozen_diff.jsonl', count: unionRows.length, sha256: sha256File(unionPath) };

  const byLang = { hebrew: 0, aramaic: 0, greek: 0 };
  const byTrackAndLang = {};
  for (const [tName] of trackOrder) byTrackAndLang[tName] = { hebrew: 0, aramaic: 0, greek: 0, total: 0 };
  for (const r of unionRows) {
    byLang[r.lang]++;
    byTrackAndLang[r.track][r.lang]++;
    byTrackAndLang[r.track].total++;
  }

  fs.writeFileSync(path.join(repoRoot, 'scratch/v2_0_m4_pareto_sidecar.json'), JSON.stringify({
    exactMorphUnique117kDiagnosticOnV424,
    remainingTrAfterM4,
    remainingNonTrParetoAfterM4,
    byTrackAndLang
  }, null, 2) + '\n', 'utf8');

  return {
    counts: {
      M4A_in_bracket_verse_unique_chain: trackDiffs.M4A_in_bracket_verse_unique_chain.length,
      M4B_in_bracket_bracket_unique_chain: trackDiffs.M4B_in_bracket_bracket_unique_chain.length,
      M4C_local_vso_content_word_unblock: trackDiffs.M4C_local_vso_content_word_unblock.length,
      M4D_tr_partial_bracket_unique_chain: trackDiffs.M4D_tr_partial_bracket_unique_chain.length,
      union: unionRows.length,
      byLanguage: byLang,
      byTrackAndLang
    },
    exactMorphUnique117kDiagnosticOnV424,
    remainingTrAfterM4,
    remainingNonTrParetoAfterM4,
    files
  };
}

if (require.main === module) {
  const dbPath = process.env.BASE_DB_PATH || path.join(repoRoot, 'scratch/v424_isolated_m4.db');
  const baseStatusPath = process.env.BASE_STATUS_PATH || path.join(repoRoot, 'scratch/v2_0_m3_union_all_four_status.tsv');
  const outDir = process.env.OUT_DIR || path.join(repoRoot, 'scripts');
  const res = generateEngineV20M4Diffs({ dbPath, baseStatusPath, outDir });
  console.log(JSON.stringify(res, null, 2));
}

module.exports = {
  generateEngineV20M4Diffs,
  applyDiffFileToDb,
  checkM4NonTrCompatibility,
  isContentWordMorph,
  dropCrossings,
  pruneMovesToSafeFixedPoint
};
