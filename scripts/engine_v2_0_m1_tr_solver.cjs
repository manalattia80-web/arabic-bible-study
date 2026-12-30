/**
 * engine_v2_0_m1_tr_solver.cjs
 *
 * Engine v2.0 — Milestone 1 (Scrivener TR Deterministic Completion & Relocation)
 *
 * Strict Rules & Invariants:
 *  1. Operates ONLY on TR-locked Greek alerted rows (isTr && !clean):
 *       - NEVER touches any clean row (overall === 1)
 *       - NEVER touches any SBLGNT row (verified_locator LIKE 'SBLGNT:%' or morph_source = 'morphgnt_sblgnt')
 *       - NEVER touches any AR_SYNTACTIC row
 *       - NEVER touches any of the 92 protected verses
 *  2. Strictly preserves grammar_notes (including TR vs SBLGNT edition comparison notes).
 *  3. Strict anti-SBLGNT-mixing: refuses any row with morph_source === 'morphgnt_sblgnt' or locator starting with 'SBLGNT:'.
 *  4. Cross-edition semantic collision guard: refuses any TR target whose Strong's ID is shared by another row
 *     in the verse, OR whose Greek lemma/unique normalized surface is already claimed by a clean SBLGNT row.
 *  5. Contextual Arabic-to-Greek guards:
 *       - Bare Arabic particles (قد، في، من، على، إلى، أن، إن، بل، ثم، لا، ما، لم، لن...) cannot bind to Greek verbs.
 *       - ἰδού (G3708/G2400) only binds to Arabic إذا/هوذا/ها/انظر forms.
 *       - M1-C (lemma-in-surface) blocks Greek articles/particles/prepositions/conjunctions on non-function Arabic words
 *         and never overwrites non-empty orig_morphology.
 *       - Clean TR anchor monotonicity guard (never crosses a clean TR anchor).
 *  6. Four deterministic, disjoint tracks:
 *       - M1A_tr_in_place_completion: already at exact TR position with matching Strong's, no TR collision.
 *       - M1B_tr_unique_exact_surface_relocation: unique Strong's in TR + exact normalized Greek surface + free TR slot.
 *       - M1C_tr_unique_lemma_surface_relocation: unique Strong's in TR + lemma-in-surface + free TR slot + extra guards.
 *       - M1D_tr_atomic_chain_unblock: atomic chains/cycles of M1B/M1C candidates whose targets are vacated by chain peers.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { parseRobinsonGrammar, verifyTrDerivedMorphology } = require('./robinson_tr_helper.cjs');
const {
  TR_BOOK_OSIS_MAP,
  normGreekWord,
  normGreekPolytonicFold,
  greekStrongsMatchesLemma,
  loadAllSources
} = require('./full_66_books_audit_helpers.cjs');
const {
  loadProtectedAdjudicatedVerses,
  computeProtectedRegistryFingerprint
} = require('./protected_adjudicated_registry.cjs');

const repoRoot = path.resolve(__dirname, '..');
const isWin = process.platform === 'win32';
const sqlitePath = isWin && fs.existsSync(path.join(repoRoot, 'sqlite_dist/sqlite3.exe'))
  ? path.join(repoRoot, 'sqlite_dist/sqlite3.exe')
  : 'sqlite3';

const sha256File = p => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

function stripArabicDiacritics(s) {
  return (s || '')
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED]/g, '')
    .replace(/[إأآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/[^\u0621-\u064A]/g, '')
    .trim();
}

function stripGreekTrailingPunct(s) {
  return (s || '').replace(/[,.;··!?:»«"'()\[\]—–-]+$/g, '').replace(/^["'«(\[]+/g, '').trim();
}

const BARE_AR_PARTICLES_NO_VERB = new Set([
  'قد', 'فقد', 'وقد', 'لقد', 'ولقد',
  'في', 'وفي', 'ففي', 'من', 'ومن', 'فمن', 'علي', 'وعلي', 'فعلي',
  'الي', 'والي', 'فالي', 'عن', 'وعن', 'مع', 'ومع', 'عند', 'وعند',
  'ان', 'فان', 'وان', 'لان', 'بل', 'وبل', 'ثم', 'وثم', 'او', 'ام',
  'يا', 'ايها', 'لا', 'ولا', 'فلا', 'ما', 'وما', 'فما', 'لم', 'ولم', 'فلم',
  'لن', 'ولن', 'فلن', 'حتي', 'وحتي', 'اذ', 'واذ', 'فاذ', 'اذا', 'واذا', 'فاذا',
  'لكن', 'ولكن', 'اما', 'واما', 'كي', 'لكي', 'ولكي', 'ايضا', 'وايضا'
]);

const IDOU_ALLOWED_AR = new Set([
  'اذا', 'واذا', 'فاذا', 'هوذا', 'وهوذا', 'فهوذا', 'ها', 'وها', 'فها',
  'انظر', 'وانظر', 'فانظر', 'انظروا', 'وانظروا', 'فانظروا'
]);

const AR_FUNCTION_WORDS = new Set([
  ...BARE_AR_PARTICLES_NO_VERB,
  'هذا', 'هذه', 'هؤلاء', 'ذلك', 'تلك', 'اولئك',
  'الذي', 'التي', 'الذين', 'اللواتي', 'اللاتي', 'اللذان', 'اللتان',
  'هو', 'هي', 'هم', 'هن', 'هما', 'انا', 'نحن', 'انت', 'انتم', 'انتن', 'انتما',
  'كل', 'وكل', 'فكل', 'بكل', 'لكل', 'جميع', 'وجميع', 'فجميع',
  'ليس', 'وليس', 'فليس', 'ليست', 'ولست', 'لست', 'لسنا', 'لستم', 'ليسوا',
  'كان', 'وكان', 'فكان', 'كانت', 'وكانت', 'كانوا', 'وكانوا', 'يكون', 'ويكون',
  'بين', 'وبين', 'فوق', 'تحت', 'امام', 'وراء', 'خلف', 'حول', 'ضد', 'نحو', 'بلا', 'بدون',
  'لانه', 'لانهم', 'لانها', 'لانك', 'لانكم', 'لاننا', 'لاني',
  'فيه', 'فيها', 'فيهم', 'فيك', 'فيكم', 'فينا', 'فيي',
  'منه', 'منها', 'منهم', 'منك', 'منكم', 'منا', 'مني',
  'عليه', 'عليها', 'عليهم', 'عليك', 'عليكم', 'علينا', 'علي',
  'اليه', 'اليها', 'اليهم', 'اليك', 'اليكم', 'الينا', 'الي',
  'عنه', 'عنها', 'عنهم', 'عنك', 'عنكم', 'عنا', 'عني',
  'معه', 'معها', 'معهم', 'معك', 'معكم', 'معنا', 'معي',
  'له', 'لها', 'لهم', 'لك', 'لكم', 'لنا', 'لي', 'به', 'بها', 'بهم', 'بك', 'بكم', 'بنا', 'بي',
  'انه', 'انها', 'انهم', 'انك', 'انكم', 'اننا', 'اني',
  'اذن', 'فاذن', 'واذن', 'لذلك', 'ولذلك', 'فلذلك', 'هكذا', 'وهكذا', 'فهكذا',
  'حينئذ', 'وحينئذ', 'فحينئذ', 'اي', 'فقط', 'انما', 'وانما', 'فانما', 'لئلا', 'ولئلا',
  'متي', 'ومتي', 'فمتي', 'اين', 'واين', 'كيف', 'وكيف', 'لماذا', 'ولماذا', 'كم', 'وكم', 'هل', 'وهل'
]);

const protectedRaw = loadProtectedAdjudicatedVerses();
const PROTECTED_SET = protectedRaw instanceof Set
  ? protectedRaw
  : new Set(Array.from(protectedRaw).map(v => typeof v === 'string' ? v : `${v.bookId}:${v.chapter}:${v.verse}`));

function deriveTrColumns(trGrammar, existingMorphPos, existingMorphVoice) {
  const spec = parseRobinsonGrammar(trGrammar);
  if (!spec) return null;
  const raw = (trGrammar || '').trim().toUpperCase();
  let morphPos = spec.allowedPos[0];
  if (raw === 'N-PRI' && spec.allowedPos.includes('proper_noun')) {
    morphPos = 'proper_noun';
  } else if (existingMorphPos && spec.allowedPos.includes(existingMorphPos)) {
    morphPos = existingMorphPos;
  }
  let morphVoice = null;
  if (spec.allowedVoice) {
    morphVoice = (existingMorphVoice && spec.allowedVoice.includes(existingMorphVoice))
      ? existingMorphVoice
      : spec.allowedVoice[0];
  }
  return {
    morph_pos: morphPos,
    morph_stem: null,
    morph_tense: spec.tense,
    morph_voice: morphVoice,
    morph_mood: spec.mood,
    morph_person: spec.person,
    morph_number: spec.number,
    morph_gender: spec.gender,
    morph_case: spec.case
  };
}

function validateTrContextualGuards(row, trTok, mode) {
  // 1. Strict anti-SBLGNT-mixing guard
  if (row.morphSource === 'morphgnt_sblgnt' || (row.locator && row.locator.startsWith('SBLGNT:'))) {
    return 'DEFERRED_TR_SBLGNT_MIXING_FORBIDDEN';
  }
  // 2. Must have a parseable Robinson grammar tag
  const spec = parseRobinsonGrammar(trTok.grammar);
  if (!spec) return 'DEFERRED_TR_UNPARSED_ROBINSON';

  const arBare = stripArabicDiacritics(row.arWord);
  const grNorm = normGreekWord(trTok.surface);
  const rawG = (trTok.grammar || '').trim().toUpperCase();
  const head = rawG.split('-')[0];

  // 3. Guard A: Block G3588 (Greek definite article) on Arabic prepositions/content words (e.g. 1Pet 2:5 #15 عِنْدَ -> τῷ)
  //    and block G1510 (εἰμί copula) relocations (e.g. 1Cor 14:35 #3 كُنَّ -> w14, Rev 5:5 #2 لِي -> w15)
  if (row.strongsId === 'G3588' || head === 'T') {
    return 'DEFERRED_TR_ARTICLE_G3588_UNSAFE';
  }
  if (mode !== 'M1A' && row.strongsId === 'G1510') {
    return 'DEFERRED_TR_COPULA_G1510_RELOC_UNSAFE';
  }

  // 4. Guard B: Block long-distance relocations of short Greek function words (PREP/CONJ/COND/PRT)
  //    (e.g. Matt 27:35 #6 عَلَيْهَا G1909 ἐπὶ jumping w6 -> w23 across clauses)
  if (mode !== 'M1A' && (head === 'PREP' || head === 'CONJ' || head === 'COND' || head === 'PRT')) {
    const distOld = row.origPos ? Math.abs(trTok.index - row.origPos) : 99;
    const distAr = Math.abs(trTok.index - row.arPos);
    if (distOld > 5 || distAr > 6) {
      return 'DEFERRED_TR_FUNCTION_WORD_LONG_JUMP';
    }
  }

  // 5. Special guard for ἰδού (G3708/G2400) — must match إذا/هوذا/ها/انظر
  if (grNorm === 'ιδου') {
    if (!IDOU_ALLOWED_AR.has(arBare)) {
      return 'DEFERRED_TR_IDOU_ARABIC_MISMATCH';
    }
  } else if (head === 'V') {
    // 6. Bare Arabic particles/prepositions cannot bind to Greek verbs
    if (BARE_AR_PARTICLES_NO_VERB.has(arBare)) {
      return 'DEFERRED_TR_ARABIC_PARTICLE_ON_VERB';
    }
  }

  // 7. Extra strict guards for M1C (lemma-in-surface relocation)
  if (mode === 'M1C') {
    if (row.origMorph && row.origMorph.trim() !== '' && row.origMorph.trim() !== trTok.grammar.trim()) {
      return 'DEFERRED_TR_M1C_NON_EMPTY_ORIG_MORPH';
    }
    if (head === 'T' || head === 'PRT' || head === 'CONJ' || head === 'COND' || head === 'PREP') {
      if (!AR_FUNCTION_WORDS.has(arBare)) {
        return 'DEFERRED_TR_M1C_FUNCTION_TAG_ON_CONTENT_ARABIC';
      }
    }
  }

  // 8. Verify derived columns pass verifyTrDerivedMorphology with 0 error
  const derived = deriveTrColumns(trTok.grammar, row.morphPos, row.morphVoice);
  const err = verifyTrDerivedMorphology(trTok.grammar, trTok.grammar, {
    morphPos: derived.morph_pos,
    morphStem: derived.morph_stem,
    morphTense: derived.morph_tense,
    morphVoice: derived.morph_voice,
    morphMood: derived.morph_mood,
    morphPerson: derived.morph_person,
    morphNumber: derived.morph_number,
    morphGender: derived.morph_gender,
    morphCase: derived.morph_case
  });
  if (err) return `DEFERRED_TR_DERIVED_VERIFY_FAIL:${err}`;

  return null;
}

function crossesCleanTrAnchor(row, targetTrPos, cleanTrAnchors) {
  for (const a of cleanTrAnchors) {
    if (a.arPos < row.arPos && targetTrPos < a.origPos) return true;
    if (a.arPos > row.arPos && targetTrPos > a.origPos) return true;
  }
  return false;
}

function buildUpdatePayload(row, trTok, track) {
  const trPos = trTok.index;
  const stripped = stripGreekTrailingPunct(trTok.surface);
  const cleanSurf = (stripped && normGreekWord(stripped) === normGreekWord(trTok.surface))
    ? stripped
    : trTok.surface;
  const derived = deriveTrColumns(trTok.grammar, row.morphPos, row.morphVoice);
  const newOrigWord = (row.origWord && trTok.lemma && normGreekPolytonicFold(row.origWord) === normGreekPolytonicFold(trTok.lemma))
    ? row.origWord
    : (trTok.lemma || row.origWord);
  const newLocator = `TR:B${row.bookId}.C${row.chapter}.V${row.verse}.w${trPos}`;
  const newVerifiedSource = (row.verifiedSource && row.verifiedSource.trim() && row.verifiedSource !== 'morphgnt_sblgnt')
    ? row.verifiedSource
    : 'scrivener_tr';

  return {
    id: row.id,
    ref: `${TR_BOOK_OSIS_MAP[row.bookId]} ${row.chapter}:${row.verse} #${row.arPos}`,
    bookId: row.bookId,
    chapter: row.chapter,
    verse: row.verse,
    arPos: row.arPos,
    arWord: row.arWord,
    strongsId: row.strongsId,
    track,
    before: {
      orig_word: row.origWord,
      orig_surface: row.origSurface,
      orig_word_position: row.origPos,
      orig_morphology: row.origMorph,
      morph_pos: row.morphPos || null,
      morph_stem: row.morphStem || null,
      morph_tense: row.morphTense || null,
      morph_voice: row.morphVoice || null,
      morph_mood: row.morphMood || null,
      morph_person: row.morphPerson || null,
      morph_number: row.morphNumber || null,
      morph_gender: row.morphGender || null,
      morph_case: row.morphCase || null,
      morph_source: row.morphSource,
      verified_source: row.verifiedSource,
      verified_locator: row.locator,
      grammar_notes: row.grammarNotes,
      wms: row.wms.map(w => ({
        rowid: w.rowid,
        strongs_id: w.strongsId,
        orig_component: w.surface,
        orig_morphology: w.morph,
        morph_source: w.source,
        link_role: w.role,
        link_order: w.order,
        orig_word_position: w.pos
      }))
    },
    after: {
      orig_word: newOrigWord,
      orig_surface: cleanSurf,
      orig_word_position: trPos,
      orig_morphology: trTok.grammar,
      ...derived,
      morph_source: 'morphgnt_tr',
      verified_source: newVerifiedSource,
      verified_locator: newLocator,
      grammar_notes: row.grammarNotes, // STRICTLY PRESERVED
      wms: row.wms.map(w => ({
        rowid: w.rowid,
        strongs_id: w.strongsId,
        orig_component: cleanSurf,
        orig_morphology: trTok.grammar,
        morph_source: 'morphgnt_tr',
        link_role: 'primary',
        link_order: 1,
        orig_word_position: trPos
      }))
    }
  };
}

function sqlEsc(val) {
  if (val === null || val === undefined) return 'NULL';
  return `'${String(val).replace(/'/g, "''")}'`;
}

function applyDiffFileToDb(dbFilePath, diffPath) {
  const lines = fs.readFileSync(diffPath, 'utf8').split(/\r?\n/).filter(Boolean);
  const stmts = ['BEGIN IMMEDIATE;'];
  for (const line of lines) {
    const d = JSON.parse(line);
    const a = d.after;
    stmts.push(
      `UPDATE word_mappings SET ` +
      `orig_word=${sqlEsc(a.orig_word)}, ` +
      `orig_surface=${sqlEsc(a.orig_surface)}, ` +
      `orig_word_position=${a.orig_word_position}, ` +
      `orig_morphology=${sqlEsc(a.orig_morphology)}, ` +
      `morph_pos=${sqlEsc(a.morph_pos)}, ` +
      `morph_stem=${sqlEsc(a.morph_stem)}, ` +
      `morph_tense=${sqlEsc(a.morph_tense)}, ` +
      `morph_voice=${sqlEsc(a.morph_voice)}, ` +
      `morph_mood=${sqlEsc(a.morph_mood)}, ` +
      `morph_person=${sqlEsc(a.morph_person)}, ` +
      `morph_number=${sqlEsc(a.morph_number)}, ` +
      `morph_gender=${sqlEsc(a.morph_gender)}, ` +
      `morph_case=${sqlEsc(a.morph_case)}, ` +
      `morph_source=${sqlEsc(a.morph_source)}, ` +
      `verified_source=${sqlEsc(a.verified_source)}, ` +
      `verified_locator=${sqlEsc(a.verified_locator)} ` +
      `WHERE id=${sqlEsc(d.id)};`
    );
    for (const w of a.wms) {
      stmts.push(
        `UPDATE word_mapping_strongs SET ` +
        `orig_component=${sqlEsc(w.orig_component)}, ` +
        `orig_morphology=${sqlEsc(w.orig_morphology)}, ` +
        `morph_source=${sqlEsc(w.morph_source)}, ` +
        `link_role=${sqlEsc(w.link_role)}, ` +
        `link_order=${w.link_order}, ` +
        `orig_word_position=${w.orig_word_position} ` +
        `WHERE rowid=${w.rowid} AND mapping_id=${sqlEsc(d.id)};`
      );
    }
  }
  stmts.push('COMMIT;');
  const tmpSql = path.join(repoRoot, `scratch/_tmp_apply_v20_m1_${process.pid}_${Date.now()}.sql`);
  fs.mkdirSync(path.dirname(tmpSql), { recursive: true });
  fs.writeFileSync(tmpSql, stmts.join('\n') + '\n', 'utf8');
  try {
    execFileSync(sqlitePath, [dbFilePath], { input: `.read ${tmpSql.replace(/\\/g, '/')}\n.quit\n`, encoding: 'utf8' });
  } finally {
    try { fs.unlinkSync(tmpSql); } catch (_) {}
  }
  return lines.length;
}

function generateEngineV20M1Diffs({ dbPath, baseStatusPath, outDir }) {
  const statusMap = new Map();
  for (const line of fs.readFileSync(baseStatusPath, 'utf8').split(/\r?\n/)) {
    if (!line) continue;
    const p = line.split('\t');
    statusMap.set(p[0], { overall: p[3] === '1', lex: p[4] === '1', ls: p[5] === '1', morph: p[6] === '1', loc: p[7] === '1' });
  }

  const { sblByBook, trByOsis } = loadAllSources();

  const wmOut = path.join(repoRoot, `scratch/_tmp_v20_m1_gen_wm_${process.pid}.tsv`);
  const wmsOut = path.join(repoRoot, `scratch/_tmp_v20_m1_gen_wms_${process.pid}.tsv`);
  fs.mkdirSync(path.dirname(wmOut), { recursive: true });
  const sql = `
.mode tabs
.output ${wmOut.replace(/\\/g, '/')}
SELECT wm.id, v.book_id, v.chapter_num, v.verse_num, wm.ar_word_position, wm.ar_word,
       COALESCE(wm.strongs_id,''), COALESCE(wm.orig_word,''), COALESCE(wm.orig_surface,''),
       COALESCE(wm.orig_word_position,''), COALESCE(wm.orig_morphology,''),
       COALESCE(wm.morph_pos,''), COALESCE(wm.morph_stem,''), COALESCE(wm.morph_tense,''),
       COALESCE(wm.morph_voice,''), COALESCE(wm.morph_mood,''), COALESCE(wm.morph_person,''),
       COALESCE(wm.morph_number,''), COALESCE(wm.morph_gender,''), COALESCE(wm.morph_case,''),
       COALESCE(wm.morph_source,''), COALESCE(wm.verified_source,''), COALESCE(wm.verified_locator,''),
       COALESCE(wm.relation_type,''), REPLACE(REPLACE(COALESCE(wm.grammar_notes,''), char(10), ' '), char(9), ' ')
FROM word_mappings wm
JOIN verses v ON v.id = wm.verse_id
WHERE v.book_id >= 40
ORDER BY v.book_id, v.chapter_num, v.verse_num, wm.ar_word_position;
.output ${wmsOut.replace(/\\/g, '/')}
SELECT wms.rowid, wms.mapping_id, COALESCE(wms.strongs_id,''), COALESCE(wms.orig_component,''),
       COALESCE(wms.orig_morphology,''), COALESCE(wms.morph_source,''), COALESCE(wms.link_role,''),
       COALESCE(wms.link_order,''), COALESCE(wms.orig_word_position,'')
FROM word_mapping_strongs wms
JOIN word_mappings wm ON wm.id = wms.mapping_id
JOIN verses v ON v.id = wm.verse_id
WHERE v.book_id >= 40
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
      rowid: Number(p[0]),
      strongsId: p[2],
      surface: p[3],
      morph: p[4],
      source: p[5],
      role: p[6],
      order: p[7] ? Number(p[7]) : null,
      pos: p[8] ? Number(p[8]) : null
    });
  }

  const byVerse = new Map();
  for (const line of fs.readFileSync(wmOut, 'utf8').split(/\r?\n/)) {
    if (!line) continue;
    const p = line.split('\t');
    const r = {
      id: p[0], bookId: Number(p[1]), chapter: Number(p[2]), verse: Number(p[3]),
      arPos: Number(p[4]), arWord: p[5], strongsId: p[6], origWord: p[7], origSurface: p[8],
      origPos: p[9] ? Number(p[9]) : null, origMorph: p[10],
      morphPos: p[11], morphStem: p[12], morphTense: p[13], morphVoice: p[14],
      morphMood: p[15], morphPerson: p[16], morphNumber: p[17], morphGender: p[18], morphCase: p[19],
      morphSource: p[20], verifiedSource: p[21], locator: p[22], relationType: p[23], grammarNotes: p[24] || ''
    };
    r.wms = wmsByWm.get(r.id) || [];
    r.st = statusMap.get(r.id);
    const vk = `${r.bookId}:${r.chapter}:${r.verse}`;
    if (!byVerse.has(vk)) byVerse.set(vk, []);
    byVerse.get(vk).push(r);
  }
  try { fs.unlinkSync(wmOut); fs.unlinkSync(wmsOut); } catch (_) {}

  const trackDiffs = {
    M1A_tr_in_place_completion: [],
    M1B_tr_unique_exact_surface_relocation: [],
    M1C_tr_unique_lemma_surface_relocation: [],
    M1D_tr_atomic_chain_unblock: []
  };
  const deferCounts = {};
  const incDef = k => { deferCounts[k] = (deferCounts[k] || 0) + 1; };

  let totalTrAlertedScanned = 0;

  for (const [vk, rows] of byVerse.entries()) {
    const [b, ch, vs] = vk.split(':').map(Number);
    const sblBook = sblByBook instanceof Map ? sblByBook.get(b) : sblByBook[b];
    const sblTokens = sblBook ? (sblBook instanceof Map ? (sblBook.get(`${ch}:${vs}`) || null) : (sblBook[`${ch}:${vs}`] || null)) : null;
    const trTokens = trByOsis.get(`${TR_BOOK_OSIS_MAP[b]}:${ch}:${vs}`) || null;

    const isProtectedVerse = PROTECTED_SET.has(vk);

    const strongsCountInVerse = new Map();
    const cleanSblLemmas = new Set();
    const cleanSblNormSurfaces = new Set();
    const cleanTrAnchors = [];
    const trClaimedByPos = new Map();

    for (const r of rows) {
      if (r.strongsId) strongsCountInVerse.set(r.strongsId, (strongsCountInVerse.get(r.strongsId) || 0) + 1);
      const isTr = (r.locator && r.locator.startsWith('TR:')) || r.morphSource === 'morphgnt_tr' || !sblTokens;
      if (!isTr && r.st && r.st.overall && sblTokens && r.origPos) {
        const st = sblTokens.byIndex ? sblTokens.byIndex.get(r.origPos) : null;
        if (st && st.lemma) cleanSblLemmas.add(st.lemma);
        if (st && st.surfaceClean) cleanSblNormSurfaces.add(normGreekWord(st.surfaceClean));
        if (r.origSurface) cleanSblNormSurfaces.add(normGreekWord(r.origSurface));
      }
      if (isTr && r.st && r.st.overall && r.origPos) {
        cleanTrAnchors.push({ arPos: r.arPos, origPos: r.origPos });
      }
      if (isTr && r.origPos && r.relationType !== 'syntactic_ar' && !(r.locator && r.locator.startsWith('AR_SYNTACTIC'))) {
        if (!trClaimedByPos.has(r.origPos)) trClaimedByPos.set(r.origPos, []);
        trClaimedByPos.get(r.origPos).push(r);
      }
    }

    const trSurfaceCount = new Map();
    if (trTokens) {
      for (const t of trTokens) {
        const ns = normGreekWord(t.surface);
        trSurfaceCount.set(ns, (trSurfaceCount.get(ns) || 0) + 1);
      }
    }

    // Collect verse-level candidates first so we can verify target uniqueness and atomic chains
    const pendingReloc = []; // { row, trTok, mode: 'M1B'|'M1C' }
    const claimedTargetsThisVerse = new Set();

    for (const r of rows) {
      const isTr = (r.locator && r.locator.startsWith('TR:')) || r.morphSource === 'morphgnt_tr' || !sblTokens;
      if (!isTr || (r.st && r.st.overall)) continue;
      totalTrAlertedScanned++;

      if (isProtectedVerse) { incDef('DEFERRED_PROTECTED_92_VERSE'); continue; }
      if (r.relationType === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'))) {
        incDef('DEFERRED_AR_SYNTACTIC'); continue;
      }
      if (r.morphSource === 'morphgnt_sblgnt' || (r.locator && r.locator.startsWith('SBLGNT:'))) {
        incDef('DEFERRED_TR_SBLGNT_MIXING_FORBIDDEN'); continue;
      }
      if (!trTokens) { incDef('DEFERRED_NO_TR_TOKENS'); continue; }
      if (r.wms.length !== 1 || r.wms[0].strongsId !== r.strongsId) {
        incDef('DEFERRED_NON_SINGLE_OR_MISMATCHED_WMS'); continue;
      }

      const otherSameStrongs = (strongsCountInVerse.get(r.strongsId) || 0) > 1;
      const cleanSblClaimsSameLemma = [...cleanSblLemmas].some(lem => greekStrongsMatchesLemma(r.strongsId, lem));

      const tokAtPos = (r.origPos && trTokens.byIndex) ? trTokens.byIndex.get(r.origPos) : null;
      const exactMatches = trTokens.filter(t => t.strongsId === r.strongsId);

      // Track M1-A: In-place exact Strong's match with no TR collision
      if (tokAtPos && tokAtPos.strongsId === r.strongsId) {
        if ((trClaimedByPos.get(r.origPos) || []).length > 1) {
          incDef('DEFERRED_M1A_TR_POSITION_COLLISION'); continue;
        }
        const trSurfNorm = normGreekWord(tokAtPos.surface);
        const sblOwnsUniqueSurf = (trSurfaceCount.get(trSurfNorm) === 1) && cleanSblNormSurfaces.has(trSurfNorm);
        if (otherSameStrongs || cleanSblClaimsSameLemma || sblOwnsUniqueSurf) {
          incDef('DEFERRED_M1A_CONTESTED_IN_VERSE'); continue;
        }
        const gErr = validateTrContextualGuards(r, tokAtPos, 'M1A');
        if (gErr) { incDef(gErr); continue; }
        trackDiffs.M1A_tr_in_place_completion.push(buildUpdatePayload(r, tokAtPos, 'M1A_tr_in_place_completion'));
        claimedTargetsThisVerse.add(tokAtPos.index);
        continue;
      }

      // Track M1-B / M1-C / M1-D: Unique Strong's in TR
      if (exactMatches.length === 0) { incDef('DEFERRED_STRONGS_0_MATCHES_IN_TR'); continue; }
      if (exactMatches.length > 1) { incDef('DEFERRED_STRONGS_MULTI_MATCHES_IN_TR'); continue; }

      const trTok = exactMatches[0];
      const trSurfNorm = normGreekWord(trTok.surface);
      const sblOwnsUniqueSurf = (trSurfaceCount.get(trSurfNorm) === 1) && cleanSblNormSurfaces.has(trSurfNorm);
      if (otherSameStrongs || cleanSblClaimsSameLemma || sblOwnsUniqueSurf) {
        incDef('DEFERRED_CONTESTED_STRONGS_OR_SBL_SURFACE'); continue;
      }

      const surfExact = Boolean(r.origSurface && normGreekWord(r.origSurface) === trSurfNorm);
      const isLemmaInSurf = Boolean(
        r.origSurface && (
          (r.origWord && normGreekPolytonicFold(r.origSurface) === normGreekPolytonicFold(r.origWord)) ||
          (trTok.lemma && normGreekPolytonicFold(r.origSurface) === normGreekPolytonicFold(trTok.lemma))
        )
      );
      if (!surfExact && !isLemmaInSurf) {
        incDef('DEFERRED_DIFF_SURFACE_NOT_LEMMA'); continue;
      }
      const mode = surfExact ? 'M1B' : 'M1C';
      const gErr = validateTrContextualGuards(r, trTok, mode);
      if (gErr) { incDef(gErr); continue; }

      if (crossesCleanTrAnchor(r, trTok.index, cleanTrAnchors)) {
        incDef('DEFERRED_CROSSES_CLEAN_TR_ANCHOR'); continue;
      }

      pendingReloc.push({ row: r, trTok, mode });
    }

    // Resolve pendingReloc: check unique target among pendingReloc, separate FREE (M1B/M1C) vs OCC (M1D atomic chain)
    const targetCountInPending = new Map();
    for (const p of pendingReloc) {
      targetCountInPending.set(p.trTok.index, (targetCountInPending.get(p.trTok.index) || 0) + 1);
    }

    const validPending = [];
    for (const p of pendingReloc) {
      if (targetCountInPending.get(p.trTok.index) > 1 || claimedTargetsThisVerse.has(p.trTok.index)) {
        incDef('DEFERRED_MULTIPLE_CANDIDATES_SAME_TR_TARGET');
        continue;
      }
      // Do not vacate a TR position currently shared with an unmodified TR neighbor (preserves unmodifiedNeighborsChanged = 0)
      if (p.row.origPos && (trClaimedByPos.get(p.row.origPos) || []).length > 1) {
        incDef('DEFERRED_VACATING_SHARED_TR_SLOT');
        continue;
      }
      validPending.push(p);
    }

    // Separate directly FREE targets vs OCCUPIED targets, then bundle any open chains
    // (head mover + all chain followers) into M1D so EVERY track is 100% standalone (pa=0, unmodChg=0)!
    const freeMovers = [];
    const occupiedPending = [];
    const freeByOldPos = new Map();
    for (const p of validPending) {
      const occ = trClaimedByPos.get(p.trTok.index) || [];
      if (occ.length === 0) {
        freeMovers.push(p);
        if (p.row.origPos && (trClaimedByPos.get(p.row.origPos) || []).length === 1) {
          freeByOldPos.set(p.row.origPos, p);
        }
      } else {
        occupiedPending.push(p);
      }
    }

    // Trace open chains from occupiedPending back into freeMovers (or earlier chain steps)
    const chainPromotedFreeHeads = new Set();
    const vacatedPos = new Set();
    const vacatedByHead = new Map();
    for (const p of freeMovers) {
      if (p.row.origPos && (trClaimedByPos.get(p.row.origPos) || []).length === 1) {
        vacatedPos.add(p.row.origPos);
        vacatedByHead.set(p.row.origPos, p);
      }
    }

    const remaining = new Set(occupiedPending);
    const openChainFollowers = [];
    if (occupiedPending.length > 0) {
      let progress = true;
      while (progress) {
        progress = false;
        for (const p of [...remaining]) {
          if (vacatedPos.has(p.trTok.index)) {
            const head = vacatedByHead.get(p.trTok.index);
            if (head) chainPromotedFreeHeads.add(head);
            openChainFollowers.push(p);
            if (p.row.origPos && (trClaimedByPos.get(p.row.origPos) || []).length === 1) {
              vacatedPos.add(p.row.origPos);
              vacatedByHead.set(p.row.origPos, head || null);
            }
            remaining.delete(p);
            progress = true;
          }
        }
      }
    }

    // Emit standalone Track 2 / Track 3 movers (not needed as head of an M1D open chain)
    for (const p of freeMovers) {
      if (chainPromotedFreeHeads.has(p)) {
        trackDiffs.M1D_tr_atomic_chain_unblock.push(buildUpdatePayload(p.row, p.trTok, 'M1D_tr_atomic_chain_unblock'));
      } else {
        const trackName = p.mode === 'M1B'
          ? 'M1B_tr_unique_exact_surface_relocation'
          : 'M1C_tr_unique_lemma_surface_relocation';
        trackDiffs[trackName].push(buildUpdatePayload(p.row, p.trTok, trackName));
      }
      claimedTargetsThisVerse.add(p.trTok.index);
    }

    // Emit open chain followers into M1D
    for (const p of openChainFollowers) {
      trackDiffs.M1D_tr_atomic_chain_unblock.push(buildUpdatePayload(p.row, p.trTok, 'M1D_tr_atomic_chain_unblock'));
      claimedTargetsThisVerse.add(p.trTok.index);
    }

    // Closed cycle resolution among remaining occupiedPending
    if (remaining.size >= 2) {
      const byCurrentPos = new Map();
      for (const p of remaining) {
        if (p.row.origPos && (trClaimedByPos.get(p.row.origPos) || []).length === 1) {
          byCurrentPos.set(p.row.origPos, p);
        }
      }
      const visited = new Set();
      for (const start of remaining) {
        if (visited.has(start) || !start.row.origPos) continue;
        const pathList = [];
        const pathIdx = new Map();
        let curr = start;
        while (curr && !visited.has(curr)) {
          if (pathIdx.has(curr)) {
            const cycle = pathList.slice(pathIdx.get(curr));
            for (const c of cycle) {
              trackDiffs.M1D_tr_atomic_chain_unblock.push(buildUpdatePayload(c.row, c.trTok, 'M1D_tr_atomic_chain_unblock'));
              claimedTargetsThisVerse.add(c.trTok.index);
              remaining.delete(c);
              visited.add(c);
            }
            break;
          }
          pathIdx.set(curr, pathList.length);
          pathList.push(curr);
          curr = byCurrentPos.get(curr.trTok.index) || null;
        }
        for (const node of pathList) visited.add(node);
      }
    }

    for (const p of remaining) {
      incDef('DEFERRED_TR_TARGET_OCCUPIED_OUTSIDE');
    }
  }

  // Write frozen JSONL files per track + union
  const files = {};
  const unionRows = [];
  const seenIds = new Set();
  const trackOrder = [
    ['M1A_tr_in_place_completion', 'engine_v2_0_m1_track1_in_place_frozen_diff.jsonl'],
    ['M1B_tr_unique_exact_surface_relocation', 'engine_v2_0_m1_track2_exact_surf_frozen_diff.jsonl'],
    ['M1C_tr_unique_lemma_surface_relocation', 'engine_v2_0_m1_track3_lemma_surf_frozen_diff.jsonl'],
    ['M1D_tr_atomic_chain_unblock', 'engine_v2_0_m1_track4_atomic_chain_frozen_diff.jsonl']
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
  const unionPath = path.join(outDir, 'engine_v2_0_m1_union_frozen_diff.jsonl');
  fs.writeFileSync(unionPath, unionRows.map(x => JSON.stringify(x)).join('\n') + (unionRows.length ? '\n' : ''), 'utf8');
  files.union = { path: unionPath, fileName: 'engine_v2_0_m1_union_frozen_diff.jsonl', count: unionRows.length, sha256: sha256File(unionPath) };

  return {
    totalTrAlertedScanned,
    counts: {
      M1A_tr_in_place_completion: trackDiffs.M1A_tr_in_place_completion.length,
      M1B_tr_unique_exact_surface_relocation: trackDiffs.M1B_tr_unique_exact_surface_relocation.length,
      M1C_tr_unique_lemma_surface_relocation: trackDiffs.M1C_tr_unique_lemma_surface_relocation.length,
      M1D_tr_atomic_chain_unblock: trackDiffs.M1D_tr_atomic_chain_unblock.length,
      union: unionRows.length
    },
    deferCounts,
    files
  };
}

if (require.main === module) {
  const dbPath = process.env.BASE_DB_PATH || path.join(repoRoot, 'mobile/assets/bible_study.db');
  const baseStatusPath = process.env.BASE_STATUS_PATH || path.join(repoRoot, 'scratch/v421_base_status.tsv');
  const outDir = process.env.OUT_DIR || path.join(repoRoot, 'scripts');
  const res = generateEngineV20M1Diffs({ dbPath, baseStatusPath, outDir });
  console.log(JSON.stringify(res, null, 2));
}

module.exports = {
  generateEngineV20M1Diffs,
  applyDiffFileToDb,
  validateTrContextualGuards,
  deriveTrColumns,
  stripArabicDiacritics,
  stripGreekTrailingPunct
};
