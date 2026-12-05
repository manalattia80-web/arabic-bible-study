/**
 * scripts/engine_v1_12_atomic_shift_chain_engine.cjs
 *
 * Engine v1.12: Monotonic Atomic Shift-Chain & Bracketed Free-Target Relocation Engine
 *               (+ Full Adjudicated Repair of Gen 49:27 & Lev 9:6).
 *
 * STRICT 4-WAY INDEPENDENT PROOF (ALL REQUIRED FOR EVERY MOVED RECORD):
 *   1. Verified Source Token:
 *      - OSHB head-only Strong's match (forbids prefix-only b/l/k/m/c/d, '+' split, H900x, H853).
 *      - SBLGNT exact match with strict TR === SBLGNT === 1 occurrence parity (zero variant drift)
 *        and Greek preposition/article exclusion.
 *      - Edition 100% locked (TR never touched).
 *      - Zero rival claimants in verse (strongsCount === 1 across the entire verse!).
 *   2. Exact Stored Inflected Surface Witness:
 *      - Row MUST already store an inflected orig_surface matching the target token's exact surface
 *        (consonant-normalized for Hebrew/Aramaic, accent-normalized for Greek).
 *   3. Semantic, Contextual & Diacritized-POS Proof:
 *      - Passes ALL v1.10–v1.11.3 contextual & morphological guards (checkFullContextualGuards).
 *      - Clean-corpus semantic witness >= 2 (non-ال-stripped) + diacritized POS consistency.
 *   4. Clause & Neighbor Monotonicity Proof:
 *      - Strict clean-anchor non-crossing: whenever a 4-axis CLEAN neighbor exists before or after
 *        the record in Arabic order, targetW MUST satisfy prevClean.origPos < targetW < nextClean.origPos.
 *      - For k >= 2 chains: strictly monotonic in BOTH Arabic order and Source order, head target is
 *        UNOCCUPIED (FREE), every internal link is exclusively occupied by the next chain member,
 *        and the ENTIRE chain is applied atomically (if ANY member fails, the ENTIRE chain is deferred).
 *      - For k = 1 free-target relocations: target is FREE and strictly bracketed on BOTH sides by
 *        4-axis CLEAN neighbor anchors (prevClean.origPos < targetW < nextClean.origPos).
 *      - Protected 92 adjudicated verses, grammar_notes, special relations, range locators,
 *        multi-primary WMS, and already-clean rows are NEVER touched.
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
  deriveCanonicalMorphFields
} = require('./full_66_books_audit_helpers.cjs');
const {
  loadStrongsLexicon,
  buildAtomicWmsSql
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
const { buildAdjudicated2VersesSql } = require('./engine_v1_12_adjudicated_2verses.cjs');

const canonHeb = s => String(s || '').replace(/[\u0591-\u05C7\u05BE\u05C0\u05C3\u05C6\/\-]/g, '').trim();
const canonGrk = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[.,;·⸂⸃\[\]()—\-:'"«»’᾽]/g, '').toLowerCase().replace(/ς/g, 'σ').trim();
const sqlVal = v => (v === null || v === undefined || v === '') ? 'NULL' : `'${String(v).replace(/'/g, "''")}'`;

// Engine v1.12.1: Arabic content/narrative verbs (never map to a bare conjunction like καί)
const AR_NARRATIVE_VERBS_NO_CONJ = new Set([
  'قال', 'فقال', 'وقال', 'قالت', 'فقالت', 'وقالت', 'قالوا', 'فقالوا', 'وقالوا',
  'يقول', 'فيقول', 'ويقول', 'اجاب', 'فاجاب', 'واجاب', 'اجابوا', 'فاجابوا',
  'ذهب', 'فذهب', 'وذهب', 'خرج', 'فخرج', 'وخرج', 'جاء', 'فجاء', 'وجاء',
  'راى', 'فراى', 'وراى', 'سمع', 'فسمع', 'وسمع', 'اخذ', 'فاخذ', 'واخذ',
  'دخل', 'فدخل', 'ودخل', 'قام', 'فقام', 'وقام', 'ارسل', 'فارسل', 'وارسل'
]);
const AR_AFFIRMATIVE_COPULAS = new Set([
  'كان', 'فكان', 'وكان', 'كانت', 'فكانت', 'وكانت', 'كنت', 'فكنت', 'وكنت',
  'كنتم', 'فكنتم', 'وكنتم', 'كنا', 'فكنا', 'وكنا', 'كانوا', 'فكانوا', 'وكانوا',
  'يكون', 'فيكون', 'ويكون', 'تكون', 'فتكون', 'وتكون', 'اكون', 'فاكون', 'واكون'
]);
const AR_NEGATED_APODOSIS = new Set([
  'ليس', 'فليس', 'وليس', 'ليست', 'فليست', 'وليست', 'لست', 'فلست', 'ولست',
  'لستم', 'فلستم', 'ولستم', 'لسنا', 'فلسنا', 'ولسنا', 'لا', 'فلا', 'ولا', 'لم', 'فلم', 'ولم', 'لن', 'فلن', 'ولن'
]);
const GRK_NEGATIONS = new Set(['ου', 'ουκ', 'ουχ', 'μη']);

function extractTrGender(trMorph) {
  const m = String(trMorph || '').match(/-(?:[123]?(?:[NGDAV])([SP])([MFN])|([NGDAV])([SP])([MFN]))/);
  if (!m) return null;
  const g = m[2] || m[5];
  return g === 'M' ? 'masculine' : g === 'F' ? 'feminine' : g === 'N' ? 'neuter' : null;
}

function buildTrVariantNoteIfNeeded(isGreek, trTok, sblTok, derived) {
  if (!isGreek || !trTok || !sblTok) return null;
  if (canonGrk(trTok.surface) === canonGrk(sblTok.surfaceClean)) return null;
  const trG = extractTrGender(trTok.grammar);
  const sblG = derived && derived.morphGender;
  if (trG && sblG && trG !== sblG) {
    const arG = g => g === 'masculine' ? 'مذكر' : g === 'feminine' ? 'مؤنث' : 'محايد';
    return `تنبيه اختلاف نصي بين الطبعتين: قراءة SBLGNT المعتمدة «${sblTok.surfaceClean}» (${arG(sblG)}) مقابل قراءة Textus Receptus «${trTok.surface}» (${arG(trG)}).`;
  }
  return null;
}

// Helper matching witnessArVariants from v1.11 (strip ONLY leading و/ف and optional ب/ل/ك, NEVER ال)
const { canonArabicWord } = require('./whole_verse_general_repair_engine.cjs');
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

function buildProposedRow(r, srcTok, derived, lang, isGreek, book, ch, vs, bhsCh, bhsVs, strongsLexicon, trVariantNote = null) {
  const targetVerifiedSource = isGreek ? 'morphgnt_sblgnt' : 'oshb_wlc';
  const targetMorphSource = isGreek ? 'morphgnt_sblgnt' : 'oshb_wlc';
  const targetOrigSurface = isGreek ? (srcTok.surfaceClean || srcTok.surface || '') : (srcTok.text || srcTok.surface || '');
  const lexLemma = !isGreek && strongsLexicon ? strongsLexicon.get(r.strongsId) : null;
  const targetOrigWord = isGreek ? String(srcTok.lemma || targetOrigSurface).normalize('NFC') : (lexLemma || targetOrigSurface);
  const targetOrigMorph = srcTok.morph;
  const targetLocator = isGreek
    ? `SBLGNT:B${book}.C${ch}.V${vs}.w${srcTok.index}`
    : `OSHB:B${book}.C${bhsCh}.V${bhsVs}.w${srcTok.index}`;

  const hasSpSuffix = !isGreek && /\/Sp\d/.test(targetOrigMorph);
  const finalPerson = (hasSpSuffix && !derived.morphPerson && r.morphPerson) ? r.morphPerson : derived.morphPerson;
  const finalGender = (hasSpSuffix && !derived.morphGender && r.morphGender) ? r.morphGender : derived.morphGender;
  const finalNumber = (hasSpSuffix && !derived.morphNumber && r.morphNumber) ? r.morphNumber : derived.morphNumber;

  return {
    strongsId: r.strongsId,
    origPos: srcTok.index,
    origWord: targetOrigWord,
    origSurface: targetOrigSurface,
    origMorph: targetOrigMorph,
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
    grammarNotes: trVariantNote || null
  };
}

function snapshotRow(r) {
  return {
    strongsId: r.strongsId, origPos: r.origPos, origWord: r.origWord, origSurface: r.origSurface,
    origMorph: r.origMorph, morphPos: r.morphPos, morphStem: r.morphStem, morphTense: r.morphTense,
    morphVoice: r.morphVoice, morphMood: r.morphMood, morphPerson: r.morphPerson,
    morphNumber: r.morphNumber, morphGender: r.morphGender, morphCase: r.morphCase,
    verifiedLocator: r.verifiedLocator, verifiedSource: r.verifiedSource,
    morphSource: r.morphSource, origWordLang: r.origWordLang
  };
}

function evaluateVerseShiftChainsAndFreeTargets(verseMeta, dbRows, sources, strongsLexicon, opts = {}) {
  const { book, ch, vs, lang, name } = verseMeta;
  const protectedVerseKeys = opts.protectedVerseKeys || new Set();
  const statusMap = opts.statusMap || null;
  const witnessIdx = opts.witnessIdx || null;
  const minCleanWitness = opts.minCleanWitness !== undefined ? opts.minCleanWitness : 2;
  const vk = `${book}:${ch}:${vs}`;
  const isGreek = lang === 'greek';

  const decisions = [];
  if (protectedVerseKeys.has(vk)) {
    return { verse: name, book, ch, vs, lang, decisions: [{ vk, decision: 'DEFERRED_PROTECTED_VERSE' }] };
  }
  // Skip the 2 explicitly adjudicated verses (handled by engine_v1_12_adjudicated_2verses.cjs)
  if (vk === '1:49:27' || vk === '3:9:6') {
    return { verse: name, book, ch, vs, lang, decisions: [{ vk, decision: 'HANDLED_BY_ADJUDICATED_2VERSES' }] };
  }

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
  if (!tokens) return { verse: name, book, ch, vs, lang, decisions };

  const byOrigPos = new Map();
  const strongsCnt = new Map();
  const splitPrefixTokens = new Set();
  const cleanAnchors = [];
  for (const r of dbRows) {
    if (r.origPos !== null && r.origPos !== undefined) {
      if (!byOrigPos.has(r.origPos)) byOrigPos.set(r.origPos, []);
      byOrigPos.get(r.origPos).push(r);
      if (!isGreek && r.strongsId && /^H900\d$/.test(r.strongsId)) splitPrefixTokens.add(r.origPos);
    }
    if (r.strongsId) strongsCnt.set(r.strongsId, (strongsCnt.get(r.strongsId) || 0) + 1);
    const isClean = statusMap ? Boolean(statusMap.get(r.id)?.overall) : Boolean(r.verifiedSource && r.origPos && r.origMorph && r.strongsId);
    if (isClean && r.origPos) cleanAnchors.push(r);
  }
  cleanAnchors.sort((a, b) => a.arPos - b.arPos);

  // Evaluate each alerted row for 4-way verified target candidate
  const candById = new Map();
  const deferredRows = [];

  for (const r of dbRows) {
    const isClean = statusMap ? Boolean(statusMap.get(r.id)?.overall) : false;
    if (isClean || !r.strongsId || r.origPos === null || r.origPos === undefined) continue;

    // Find raw unique head-only target first
    const matches = [];
    for (const t of tokens) {
      const ok = isGreek
        ? greekStrongsMatchesLemma(r.strongsId, t.lemma, strongsLexicon)
        : oshbHeadMatchesStrongs(r.strongsId, t.lemma);
      if (ok) matches.push(t);
    }
    if (matches.length !== 1 || matches[0].index === r.origPos) continue;
    const tok = matches[0];

    const deferRow = (reason) => { deferredRows.push({ vk, id: r.id, arPos: r.arPos, arWord: r.arWord, reason }); };

    // Structural guards
    if (r.grammarNotes) { deferRow('DEFERRED_EXPLICIT_GRAMMAR_NOTES'); continue; }
    if (r.relationType === 'compound_phrase' || r.relationType === 'syntactic_ar' || r.verifiedSource === 'syntactic_ar' || r.morphPos === 'syntactic_ar') {
      deferRow('DEFERRED_SPECIAL_RELATION'); continue;
    }
    if (r.verifiedLocator && r.verifiedLocator.includes('-')) { deferRow('DEFERRED_RANGE_LOCATOR'); continue; }
    if ((r.verifiedLocator && r.verifiedLocator.startsWith('TR:')) || r.morphSource === 'TR' || r.verifiedSource === 'TR') {
      deferRow('DEFERRED_TR_EDITION_LOCKED'); continue;
    }
    if (!isGreek && (/^H900\d$/.test(r.strongsId) || r.strongsId === 'H853' || splitPrefixTokens.has(r.origPos) || splitPrefixTokens.has(tok.index))) {
      deferRow('DEFERRED_SPLIT_PREFIX_OR_ET'); continue;
    }
    if ((r.existingWms || []).filter(w => w.role === 'primary').length > 1) {
      deferRow('DEFERRED_MULTI_PRIMARY_WMS'); continue;
    }
    if ((strongsCnt.get(r.strongsId) || 0) !== 1) {
      deferRow('DEFERRED_DUPLICATE_STRONGS_IN_VERSE'); continue;
    }

    const d = deriveCanonicalMorphFields(lang, tok.morph, false, isGreek ? {} : { morphPos: r.morphPos });
    if (!d || !d.morphPos) { deferRow('DEFERRED_UNPARSEABLE_MORPH'); continue; }

    // Greek TR===SBLGNT===1 parity & prep/article exclusion
    let matchedTrTok = null;
    if (isGreek) {
      if (!trTokens) { deferRow('DEFERRED_NO_TR_WITNESS'); continue; }
      const trMatches = trTokens.filter(t => t.strongsId === r.strongsId);
      if (trMatches.length !== 1) {
        deferRow('DEFERRED_TR_SBLGNT_VARIANT_MISMATCH'); continue;
      }
      matchedTrTok = trMatches[0];
      if (d.morphPos === 'preposition' || d.morphPos === 'article') {
        deferRow('DEFERRED_GREEK_PREP_OR_ARTICLE'); continue;
      }
    }

    // Proof #2: Exact stored inflected surface witness!
    const surfMatch = isGreek
      ? (r.origSurface && canonGrk(r.origSurface) === canonGrk(tok.surfaceClean))
      : (r.origSurface && canonHeb(r.origSurface) === canonHeb(tok.text));
    if (!surfMatch) { deferRow('DEFERRED_NO_STORED_INFLECTED_SURFACE_WITNESS'); continue; }

    // Proof #3: Contextual + diacritized POS + semantic clean witness >= 2
    const arClean = canonArabicWord(r.arWord);
    // Engine v1.12.1 Guard A: Arabic narrative/content verb MUST NEVER map to a bare conjunction (e.g. John 1:41 #6 'فَقَالَ' -> καί)
    if (d.morphPos === 'conjunction' && AR_NARRATIVE_VERBS_NO_CONJ.has(arClean)) {
      deferRow('DEFERRED_ARABIC_VERB_ON_BARE_CONJUNCTION'); continue;
    }
    const ctxRej = checkFullContextualGuards(r, tok, d, isGreek, witnessIdx);
    if (ctxRej) { deferRow(ctxRej); continue; }
    const wCnt = getCleanWitnessCount(witnessIdx, r.arWord, r.strongsId);
    if (wCnt < minCleanWitness) { deferRow(`DEFERRED_INSUFFICIENT_CLEAN_WITNESS(${wCnt})`); continue; }

    // Proof #4: Clean-anchor non-crossing!
    const prevClean = cleanAnchors.filter(a => a.arPos < r.arPos).pop() || null;
    const nextClean = cleanAnchors.find(a => a.arPos > r.arPos) || null;
    if (prevClean && tok.index <= prevClean.origPos) { deferRow('DEFERRED_CROSSES_PREV_CLEAN_ANCHOR'); continue; }
    if (nextClean && tok.index >= nextClean.origPos) { deferRow('DEFERRED_CROSSES_NEXT_CLEAN_ANCHOR'); continue; }

    // Engine v1.12.1 Guard B: Affirmative Arabic copula (e.g. Jas 4:11 #17 'كُنْتَ') MUST NEVER jump across
    // a clause boundary onto a negated Greek G1510 target (e.g. οὐκ εἶ @ w22-w23 belonging to #20 'فَلَسْتَ').
    if (isGreek && r.strongsId === 'G1510' && AR_AFFIRMATIVE_COPULAS.has(arClean)) {
      const prevSrcTok = tokens.find(t => t.index === tok.index - 1);
      if (prevSrcTok && GRK_NEGATIONS.has(canonGrk(prevSrcTok.surfaceClean))) {
        deferRow('DEFERRED_AFFIRMATIVE_COPULA_ON_NEGATED_GREEK_TARGET'); continue;
      }
      if (nextClean) {
        const hasNegBetween = dbRows.some(x => x.arPos > r.arPos && x.arPos < nextClean.arPos && AR_NEGATED_APODOSIS.has(canonArabicWord(x.arWord)));
        if (hasNegBetween) {
          deferRow('DEFERRED_AFFIRMATIVE_COPULA_CROSSES_NEGATED_CLAUSE'); continue;
        }
      }
    }

    const trVariantNote = buildTrVariantNoteIfNeeded(isGreek, matchedTrTok, tok, d);
    candById.set(r.id, { r, tok, d, wCnt, prevClean, nextClean, trVariantNote });
  }

  // Unique target claim check across ALL candidates
  const targetClaims = new Map();
  for (const c of candById.values()) {
    targetClaims.set(c.tok.index, (targetClaims.get(c.tok.index) || 0) + 1);
  }
  const candByTarget = new Map();
  for (const c of candById.values()) {
    if (targetClaims.get(c.tok.index) === 1) candByTarget.set(c.tok.index, c);
  }

  // 1) Monotonic Atomic Open Shift Chains (k >= 2) ending at an UNOCCUPIED (FREE) token
  const usedIds = new Set();
  for (const c of candById.values()) {
    if (targetClaims.get(c.tok.index) !== 1) continue;
    if ((byOrigPos.get(c.tok.index) || []).length !== 0) continue; // head target MUST be FREE!

    const chain = [c];
    let cur = c;
    const vis = new Set([c.r.id]);
    while (true) {
      const occCur = byOrigPos.get(cur.r.origPos) || [];
      if (occCur.length !== 1) break;
      const prev = candByTarget.get(cur.r.origPos);
      if (!prev || vis.has(prev.r.id)) break;
      chain.push(prev);
      vis.add(prev.r.id);
      cur = prev;
    }

    if (chain.length >= 2) {
      const byAr = [...chain].sort((a, b) => a.r.arPos - b.r.arPos);
      let mono = true;
      for (let i = 1; i < byAr.length; i++) {
        if (byAr[i].tok.index <= byAr[i - 1].tok.index) { mono = false; break; }
      }
      if (!mono) {
        decisions.push({ vk, lang, kind: 'SHIFT_CHAIN', decision: 'DEFERRED_NON_MONOTONIC_CHAIN', size: chain.length });
        continue;
      }
      const members = byAr.map(m => {
        const after = buildProposedRow(m.r, m.tok, m.d, lang, isGreek, book, ch, vs, bhsCh, bhsVs, strongsLexicon, m.trVariantNote);
        return {
          id: m.r.id, arPos: m.r.arPos, arWord: m.r.arWord, cleanWitnessCount: m.wCnt,
          before: snapshotRow(m.r), after, existingWms: m.r.existingWms || [],
          sourceWitness: { edition: after.verifiedSource, locator: after.verifiedLocator, tokenSurface: after.origSurface, tokenMorph: after.origMorph }
        };
      });
      for (const m of byAr) usedIds.add(m.r.id);
      decisions.push({ vk, lang, kind: 'SHIFT_CHAIN', decision: 'ACCEPTED_V1_12_ATOMIC_SHIFT_CHAIN', size: members.length, members });
    }
  }

  // 2) Single-Record Free-Target Relocations (k = 1) strictly bracketed on BOTH sides by 4-axis CLEAN anchors
  for (const c of candById.values()) {
    if (usedIds.has(c.r.id)) continue;
    if (targetClaims.get(c.tok.index) !== 1) continue;
    if ((byOrigPos.get(c.tok.index) || []).length !== 0) continue;
    if (!c.prevClean || !c.nextClean) continue; // MUST be bracketed on BOTH sides by CLEAN anchors!

    const after = buildProposedRow(c.r, c.tok, c.d, lang, isGreek, book, ch, vs, bhsCh, bhsVs, strongsLexicon, c.trVariantNote);
    usedIds.add(c.r.id);
    decisions.push({
      vk, lang, kind: 'BRACKETED_FREE_TARGET',
      decision: 'ACCEPTED_V1_12_BRACKETED_FREE_TARGET',
      size: 1,
      brackets: { prevCleanArPos: c.prevClean.arPos, prevCleanOrigPos: c.prevClean.origPos, nextCleanArPos: c.nextClean.arPos, nextCleanOrigPos: c.nextClean.origPos },
      members: [{
        id: c.r.id, arPos: c.r.arPos, arWord: c.r.arWord, cleanWitnessCount: c.wCnt,
        before: snapshotRow(c.r), after, existingWms: c.r.existingWms || [],
        sourceWitness: { edition: after.verifiedSource, locator: after.verifiedLocator, tokenSurface: after.origSurface, tokenMorph: after.origMorph }
      }]
    });
  }

  for (const dr of deferredRows) {
    decisions.push({ vk, lang, kind: 'ROW_DEFERRED', decision: dr.reason, arPos: dr.arPos, arWord: dr.arWord });
  }
  return { verse: name, book, ch, vs, lang, decisions };
}

function buildUpdateSqlForMember(rec) {
  const a = rec.after;
  const stmts = [];
  stmts.push(
    `UPDATE word_mappings SET ` +
    `orig_word = ${sqlVal(a.origWord)}, ` +
    `orig_surface = ${sqlVal(a.origSurface)}, ` +
    `orig_word_position = ${a.origPos}, ` +
    `orig_morphology = ${sqlVal(a.origMorph)}, ` +
    `morph_pos = ${sqlVal(a.morphPos)}, ` +
    `morph_stem = ${sqlVal(a.morphStem)}, ` +
    `morph_tense = ${sqlVal(a.morphTense)}, ` +
    `morph_voice = ${sqlVal(a.morphVoice)}, ` +
    `morph_mood = ${sqlVal(a.morphMood)}, ` +
    `morph_person = ${sqlVal(a.morphPerson)}, ` +
    `morph_number = ${sqlVal(a.morphNumber)}, ` +
    `morph_gender = ${sqlVal(a.morphGender)}, ` +
    `morph_case = ${sqlVal(a.morphCase)}, ` +
    `verified_locator = ${sqlVal(a.verifiedLocator)}, ` +
    `verified_source = ${sqlVal(a.verifiedSource)}, ` +
    `morph_source = ${sqlVal(a.morphSource)}, ` +
    `orig_word_lang = ${sqlVal(a.origWordLang)}` +
    (a.grammarNotes ? `, grammar_notes = ${sqlVal(a.grammarNotes)}` : '') +
    ` WHERE id = ${sqlVal(rec.id)};`
  );
  for (const s of buildAtomicWmsSql(rec.id, a, rec.existingWms || [])) stmts.push(s);
  return stmts;
}

function applyV112ToIsolatedDb(sourceDb, targetDb, acceptedDecisions, repoRoot, includeAdjudicated2Verses = false) {
  const sqlitePath = getSqlitePath(repoRoot);
  fs.copyFileSync(sourceDb, targetDb);
  const tmpSqlPath = `${targetDb}.tmp_v1_12.sql`;
  const sqlLines = ['BEGIN TRANSACTION;'];
  for (const d of acceptedDecisions) {
    for (const m of d.members) {
      for (const s of buildUpdateSqlForMember(m)) sqlLines.push(s);
    }
  }
  if (includeAdjudicated2Verses) {
    const { stmts } = buildAdjudicated2VersesSql(targetDb, repoRoot);
    for (const s of stmts) sqlLines.push(s);
  }
  sqlLines.push('COMMIT;');
  fs.writeFileSync(tmpSqlPath, sqlLines.join('\n') + '\n', 'utf8');
  try {
    execFileSync(sqlitePath, [targetDb], { input: `.read ${tmpSqlPath.replace(/\\/g, '/')}\n`, encoding: 'utf8' });
  } finally {
    try { fs.unlinkSync(tmpSqlPath); } catch (_) {}
  }
}

if (require.main === module) {
  const repoRoot = path.resolve(__dirname, '..');
  const sqlitePath = getSqlitePath(repoRoot);
  const prodDb = path.join(repoRoot, 'mobile/assets/bible_study.db');
  const outDb = path.join(repoRoot, 'scratch/isolated_full_66books_engine_v1_12.db');
  const frozenCandPath = path.join(repoRoot, 'scratch/engine_v1_12_candidate_manifest_frozen.jsonl');
  const diffPath = path.join(repoRoot, 'scratch/full_66books_engine_v1_12_diff.jsonl');
  const summaryPath = path.join(repoRoot, 'scripts/engine_v1_12_isolated_summary.json');

  const sha256File = p => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
  const t0 = Date.now();
  const baseSha = sha256File(prodDb);
  const protectedVerseKeys = loadProtectedAdjudicatedVerses();
  const preProtFp = computeProtectedRegistryFingerprint(prodDb, protectedVerseKeys);

  console.log(`=== ENGINE v1.12.1 ATOMIC SHIFT-CHAIN + FREE-TARGET + 2 ADJUDICATED VERSES (ISOLATED ON v392) ===`);
  console.log(`Base DB (UNTOUCHED): ${baseSha}`);

  const sources = loadAllSources();
  const strongsLexicon = loadStrongsLexicon(prodDb);

  const statusMap = new Map();
  for (const line of fs.readFileSync(path.join(repoRoot, 'scratch/status_434351_v392_baseline.tsv'), 'utf8').trim().split(/\r?\n/)) {
    const f = line.split('\t');
    statusMap.set(f[0], { overall: f[3] === '1', lexical: f[4] === '1' });
  }

  // Bulk load word_mapping_strongs
  const tmpWms = path.join(repoRoot, 'scratch/tmp_v112_wms.tsv');
  execFileSync(sqlitePath, [prodDb], {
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

  // Bulk load all 434,351 word_mappings
  const tmpWm = path.join(repoRoot, 'scratch/tmp_v112_wm.tsv');
  execFileSync(sqlitePath, [prodDb], {
    input: `.mode tabs\n.output ${tmpWm.replace(/\\/g, '/')}\nSELECT vr.book_id, vr.chapter_num, vr.verse_num, wm.id, wm.ar_word_position, wm.ar_word, COALESCE(wm.strongs_id,''), COALESCE(wm.orig_word,''), COALESCE(wm.orig_surface,''), COALESCE(wm.orig_word_position,''), COALESCE(wm.orig_morphology,''), COALESCE(wm.morph_pos,''), COALESCE(wm.morph_stem,''), COALESCE(wm.morph_tense,''), COALESCE(wm.morph_voice,''), COALESCE(wm.morph_mood,''), COALESCE(wm.morph_person,''), COALESCE(wm.morph_number,''), COALESCE(wm.morph_gender,''), COALESCE(wm.morph_case,''), COALESCE(wm.verified_locator,''), COALESCE(wm.verified_source,''), COALESCE(wm.morph_source,''), COALESCE(wm.orig_word_lang,''), COALESCE(wm.relation_type,''), COALESCE(replace(replace(wm.grammar_notes, char(10), ' '), char(9), ' '),'') FROM word_mappings wm JOIN verses vr ON wm.verse_id = vr.id ORDER BY vr.book_id ASC, vr.chapter_num ASC, vr.verse_num ASC, wm.ar_word_position ASC;\n.output stdout\n`,
    encoding: 'utf8'
  });
  const versesMap = new Map();
  const allRows = [];
  for (const line of fs.readFileSync(tmpWm, 'utf8').replace(/\r/g, '').split('\n')) {
    if (!line) continue;
    const f = line.split('\t');
    const book = +f[0], ch = +f[1], vs = +f[2];
    const vk = `${book}:${ch}:${vs}`;
    const row = {
      id: f[3], arPos: +f[4], arWord: f[5],
      strongsId: f[6] || null, origWord: f[7] || null, origSurface: f[8] || null,
      origPos: f[9] ? +f[9] : null, origMorph: f[10] || null,
      morphPos: f[11] || null, morphStem: f[12] || null, morphTense: f[13] || null,
      morphVoice: f[14] || null, morphMood: f[15] || null, morphPerson: f[16] || null,
      morphNumber: f[17] || null, morphGender: f[18] || null, morphCase: f[19] || null,
      verifiedLocator: f[20] || null, verifiedSource: f[21] || null, morphSource: f[22] || null,
      origWordLang: f[23] || null, relationType: f[24] || null, grammarNotes: f[25] || null,
      existingWms: wmsByMapping.get(f[3]) || []
    };
    allRows.push(row);
    if (!versesMap.has(vk)) versesMap.set(vk, { book, ch, vs, rows: [] });
    versesMap.get(vk).rows.push(row);
  }
  try { fs.unlinkSync(tmpWm); } catch (_) {}

  const witnessIdx = buildCleanCorpusWitnessIndex(allRows, statusMap);

  const acceptedDecisions = [];
  const statsByKind = { SHIFT_CHAIN: { groups: 0, records: 0 }, BRACKETED_FREE_TARGET: { groups: 0, records: 0 } };
  const acceptedRecordsByLang = { hebrew: 0, aramaic: 0, greek: 0 };
  const touchedVerses = new Set(['1:49:27', '3:9:6']);

  for (const [vk, v] of versesMap.entries()) {
    const lang = v.book >= 40 ? 'greek' : (isBiblicalAramaicVerse(v.book, v.ch, v.vs) ? 'aramaic' : 'hebrew');
    const res = evaluateVerseShiftChainsAndFreeTargets(
      { book: v.book, ch: v.ch, vs: v.vs, lang, name: vk },
      v.rows, sources, strongsLexicon,
      { protectedVerseKeys, statusMap, witnessIdx, minCleanWitness: 2 }
    );
    for (const d of res.decisions) {
      if (d.decision === 'ACCEPTED_V1_12_ATOMIC_SHIFT_CHAIN' || d.decision === 'ACCEPTED_V1_12_BRACKETED_FREE_TARGET') {
        acceptedDecisions.push(d);
        statsByKind[d.kind].groups++;
        statsByKind[d.kind].records += d.members.length;
        acceptedRecordsByLang[lang] += d.members.length;
        touchedVerses.add(vk);
      }
    }
  }

  // Freeze candidate manifest BEFORE applying to isolated DB
  const candLines = acceptedDecisions.map(d => JSON.stringify({
    vk: d.vk, lang: d.lang, kind: d.kind, decision: d.decision, size: d.size,
    members: d.members.map(m => ({
      id: m.id, arPos: m.arPos, arWord: m.arWord, strongsId: m.before.strongsId,
      wFrom: m.before.origPos, wTo: m.after.origPos, cleanWitnessCount: m.cleanWitnessCount,
      sourceWitness: m.sourceWitness
    }))
  }));
  fs.writeFileSync(frozenCandPath, candLines.join('\n') + (candLines.length ? '\n' : ''), 'utf8');
  const frozenCandSha = sha256File(frozenCandPath);

  // Apply engine decisions + 2 adjudicated verses to isolated DB
  applyV112ToIsolatedDb(prodDb, outDb, acceptedDecisions, repoRoot, true);

  // Write unified diff log (general engine records + 13 adjudicated rows in Gen 49:27 & Lev 9:6)
  const diffLines = [];
  for (const d of acceptedDecisions) {
    for (const m of d.members) {
      diffLines.push(JSON.stringify({
        vk: d.vk, lang: d.lang, kind: d.kind, decision: d.decision,
        id: m.id, arPos: m.arPos, arWord: m.arWord, cleanWitnessCount: m.cleanWitnessCount,
        before: m.before, after: m.after, sourceWitness: m.sourceWitness
      }));
    }
  }
  const { applied: adj2 } = buildAdjudicated2VersesSql(prodDb, repoRoot);
  for (const r of adj2) {
    diffLines.push(JSON.stringify({
      vk: r.vk, lang: 'hebrew', kind: 'ADJUDICATED_2VERSES', decision: 'ACCEPTED_V1_12_ADJUDICATED_VERSE_REPAIR',
      id: r.id, arPos: r.arPos, arWord: r.arWord, after: r
    }));
  }
  fs.writeFileSync(diffPath, diffLines.join('\n') + (diffLines.length ? '\n' : ''), 'utf8');
  const diffSha = sha256File(diffPath);

  const postProtFp = computeProtectedRegistryFingerprint(outDb, protectedVerseKeys);
  if (sha256File(prodDb) !== baseSha) throw new Error('FATAL: Production DB v392 was mutated!');
  if (postProtFp.wordMappingsSha256 !== preProtFp.wordMappingsSha256 ||
      postProtFp.wordMappingStrongsSha256 !== preProtFp.wordMappingStrongsSha256) {
    throw new Error('FATAL: Protected 92 adjudicated verses mutated!');
  }

  const multiPrimCnt = parseInt(execFileSync(sqlitePath, [
    outDb,
    `SELECT COUNT(*) FROM (SELECT mapping_id FROM word_mapping_strongs WHERE link_role='primary' GROUP BY mapping_id HAVING COUNT(*) > 1);`
  ], { encoding: 'utf8' }).trim(), 10);

  const generalRecs = statsByKind.SHIFT_CHAIN.records + statsByKind.BRACKETED_FREE_TARGET.records;
  const summary = {
    engine: 'Engine v1.12.1 (Atomic Shift-Chain + Bracketed Free-Target + Gen 49:27 & Lev 9:6 Adjudication)',
    baseDbVersion: 'v392',
    baseDbSha256: baseSha,
    isolatedDbPath: 'scratch/isolated_full_66books_engine_v1_12.db',
    isolatedDbSha256: sha256File(outDb),
    frozenCandidateManifestSha256: frozenCandSha,
    diffLogSha256: diffSha,
    generalEngineRecords: generalRecs,
    adjudicated2VersesRepairedRecords: adj2.length,
    totalModifiedRecords: generalRecs + adj2.length,
    touchedVerses: touchedVerses.size,
    generalByKind: statsByKind,
    generalRecordsByLang: acceptedRecordsByLang,
    protectedRegistry92VersesIdentical: true,
    multiPrimaryWmsCount: multiPrimCnt,
    elapsedMs: Date.now() - t0
  };
  fs.writeFileSync(summaryPath, JSON.stringify(summary, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify(summary, null, 2));
}

module.exports = {
  evaluateVerseShiftChainsAndFreeTargets,
  applyV112ToIsolatedDb
};
