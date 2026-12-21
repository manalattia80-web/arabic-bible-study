/**
 * scripts/engine_v1_28_consolidated_slices.cjs
 *
 * Engine v1.28 Consolidated 3-Slice High-Impact Alignment & Completion Engine
 * on Isolated Copy of Approved v407 DB (scratch/v407_promoted_backup.db — NEVER mutated!):
 *
 *   Slice 1 (slice1_closed_sets_and_blocks):
 *     Whole-verse collision-free shift blocks & closed sets (with 2-pass internal unlock):
 *       - 1A: Unique Exact / Consonantal-Morph-Lexical Content & Strictly-Monotonic Function Words
 *       - 1B: Unique-in-Verse Lexical Content Words (non-compound, non-prefix-only H4480,
 *             strictly monotonic with clean anchors, with full token surface/morph/derived sync)
 *       - 1C: Coupled Co-Moving Bracketed Repeated Members inside Multi-Row Closed Shift Blocks
 *             (setSize >= 2, where either the repeated word's target is vacated by a co-moving
 *             member OR its old slot is claimed by a co-moving member; strictly zero overlap with
 *             any anchor-inversion span!)
 *
 *   Slice 2 (slice2_bracketed_repeated):
 *     Strictly disjoint from Slice 1 (S1 ∩ S2 = ∅):
 *     Standalone repeated words (1-to-1 singletons + k-to-k equal-count monotonic repeated groups)
 *     bracketed by independent v407 clean anchors inside the same non-inverted clause onto free
 *     v407 targets not claimed by Slice 1.
 *
 *   Slice 3 (slice3_morph_surface_completion):
 *     Strictly disjoint from Slice 1 & Slice 2 (S3 ∩ (S1 ∪ S2) = ∅; position NEVER moves):
 *       - 3A (1101): Derived morph_* completion on contextually-verified links (excluding Sd & Greek proper_noun)
 *       - 3B (1011 & 1001): Vocalization/diacritic surface + canonical orig_word lemma (+ derived morph_*)
 *             completion where orig_morphology === tok.morph and consonants match 100%
 *       - 3C (1110): Canonical locator normalization (verified 5-field legacy Gen/Hos/Joel locators
 *             & documented OSHB BHS versification offsets) + primary WMS position sync where lex=1, surf=1, morph=1.
 *
 *   Union (1 + 2 + 3):
 *     Exact disjoint union (|Union| = |S1| + |S2| + |S3|) applied atomically to isolated_v1_28_union.db.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const {
  loadAllSources,
  OT_BOOK_MAP,
  OSHB_HEBREW_VERB_STEMS,
  OSHB_ARAMAIC_VERB_STEMS,
  OSHB_HEBREW_PASSIVE_STEMS,
  OSHB_ARAMAIC_PASSIVE_STEMS,
  getBhsChapterVerse,
  isBiblicalAramaicVerse,
  verifyHebrewStrongsAgainstLemma,
  greekStrongsMatchesLemma,
  canonHebSurface,
  stripHebrewDiacritics,
  normGreekWord,
  normGreekPolytonicFold,
  findOshbCompoundSpanAt,
  deriveCanonicalMorphFields,
  strongsHebrewMap,
  AUTHORIZED_HEBREW_LEMMA_VARIANTS
} = require('./full_66_books_audit_helpers.cjs');
const { validateCanonicalLocator } = require('./locator_validator_helper.cjs');
const { getSqlitePath } = require('./engine_v1_11_atomic_closed_pair_swap.cjs');
const {
  loadProtectedAdjudicatedVerses,
  computeProtectedRegistryFingerprint
} = require('./protected_adjudicated_registry.cjs');
const {
  validateOldLocatorIdentity,
  verifyProtectedFingerprintsEqual,
  parseLocatorPositions
} = require('./engine_v1_18_strict_monotonic_exact_triple.cjs');
const {
  buildOutsideVerseCleanWitnessIndex,
  checkV120ContextualGuards
} = require('./engine_v1_20_uniform_shift_blocks.cjs');
const { isContentWordMorph } = require('./engine_v1_27_high_impact_tracks.cjs');
const { canonArabicWord } = require('./whole_verse_general_repair_engine.cjs');

const ROOT = path.resolve(__dirname, '..');
const EXPECTED_V407_SHA = 'e325398afb4438eadfa01fa88c86a11f1bdf1c56bbd285a63e39dea457a31a29';

const MORPH_COLS = [
  'morph_pos', 'morph_stem', 'morph_tense', 'morph_voice', 'morph_mood',
  'morph_person', 'morph_number', 'morph_gender', 'morph_case'
];

const COPULA_IDS = new Set(['G1510', 'G1096', 'H1961', 'H1934']);
const AR_COPULA_VERB_RE = /^(?:[وفل])?(?:كان|كانت|كانوا|كانا|كانتا|كنت|كنتم|كنا|يكون|تكون|يكونوا|يكونون|اكون|نكون|صار|صارت|صاروا|صرت|يصير|تصير|ليس|ليست|ليسوا|لست|لستم|لسنا)$/;

const AR_STOP_STEMS = new Set([
  'من','في','عل','على','ال','الى','عن','مع','بين','عند','تحت','فوق','امام','وراء','حول','بعد','قبل','دون','نحو','مثل','ضد','اجل',
  'ان','ما','لا','لم','لن','لو','او','ام','بل','ثم','قد','هل','كم','كي','اذ','اذا','كل','بعض','غير','سوى','هذا','هذه','ذلك','تلك',
  'هو','هي','هم','هن','انت','انتم','انتن','انا','نحن','الذي','التي','الذين','كان','يكون','صار','ليس'
]);

function sha256File(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

function sqlVal(v) {
  if (v === null || v === undefined || v === '') return 'NULL';
  return `'${String(v).replace(/'/g, "''")}'`;
}

function sqlEq(col, v) {
  if (v === null || v === undefined || v === '') return `(${col} IS NULL OR ${col}='')`;
  return `${col}=${sqlVal(v)}`;
}

function normNull(v) {
  return (v === null || v === undefined || v === '') ? null : String(v);
}

function getRealOutsidePositions(r) {
  const isSynt = r.morphPos === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'));
  if (isSynt) {
    const s = new Set();
    for (const c of (r.wms || [])) {
      if (c.origPos && c.origPos > 0 && c.strongsId && /^[HG]\d+/.test(c.strongsId)) s.add(c.origPos);
    }
    return [...s].sort((a, b) => a - b);
  }
  return parseLocatorPositions(r.locator, r.origPos, r.wms);
}

function isCopulaOrAuxRow(r) {
  if (!r) return false;
  if (COPULA_IDS.has(r.strongsId)) return true;
  const arC = canonArabicWord(r.arWord || '');
  return Boolean(arC && AR_COPULA_VERB_RE.test(arC));
}

function isClauseBoundaryToken(isGreek, tok) {
  if (!tok || !tok.morph) return false;
  const m = tok.morph.trim();
  if (isGreek) {
    const tag = m.split(/\s+/)[0];
    return tag === 'C-' || tag === 'RR';
  }
  return /^(?:HC|AC|HTr|ATr)$/.test(m);
}

/**
 * Deterministic Arabic morphological stem variants (>= 3 letters, strictly content words only,
 * excluding all function/stopword stems).
 */
function contentMorphStems(rawArWord, isVerb) {
  const s0 = canonArabicWord(rawArWord);
  if (!s0 || s0.length < 3) return [];
  const out = new Set([s0]);

  for (const x of [...out]) {
    if (/^[وف]/.test(x) && x.length >= 4) out.add(x.slice(1));
  }
  for (const x of [...out]) {
    if (x.startsWith('لل') && x.length >= 5) {
      out.add('ال' + x.slice(2));
      out.add(x.slice(2));
    } else if (/^[بكل]ال/.test(x) && x.length >= 6) {
      out.add(x.slice(1));
      out.add(x.slice(3));
    } else if (x.startsWith('ال') && x.length >= 5) {
      out.add(x.slice(2));
    } else if (/^[بلك]/.test(x) && x.length >= 4 && !x.startsWith('ال')) {
      out.add(x.slice(1));
    }
  }
  const PRON_SFXS = ['كما','كم','كن','هما','هم','هن','نا','ها','ني','ه','ك','ي'];
  for (const x of [...out]) {
    if (x.startsWith('ال')) continue;
    for (const sfx of PRON_SFXS) {
      if (x.endsWith(sfx) && x.length - sfx.length >= 3) {
        const base = x.slice(0, -sfx.length);
        out.add(base);
        if (base.endsWith('ت') && base.length >= 3) {
          out.add(base.slice(0, -1) + 'ه');
          out.add(base.slice(0, -1));
        }
      }
    }
  }
  const INFL_SFXS = ['ون','ين','ان','ات','وا','تم','تن','تا','ت','ه','ا','ي'];
  for (const x of [...out]) {
    for (const sfx of INFL_SFXS) {
      if (x.endsWith(sfx) && x.length - sfx.length >= 3) {
        out.add(x.slice(0, -sfx.length));
      }
    }
  }
  if (isVerb) {
    for (const x of [...out]) {
      if (/^[يتنا]/.test(x) && x.length >= 4) out.add(x.slice(1));
      if (/^س[يتنا]/.test(x) && x.length >= 5) out.add(x.slice(2));
    }
  }
  return [...out].filter(st => st.length >= 3 && !AR_STOP_STEMS.has(st));
}

function buildContentStemWitnessIndex(rowsIter) {
  const stemPairCount = new Map();
  const stemPairVerseCount = new Map();
  for (const r of rowsIter) {
    if (!r.st || !r.st.overall || !r.strongsId) continue;
    const isV = r.morphPos === 'verb';
    const stems = contentMorphStems(r.arWord, isV);
    for (const v of stems) {
      const k = `${r.strongsId}|${v}`;
      stemPairCount.set(k, (stemPairCount.get(k) || 0) + 1);
      stemPairVerseCount.set(`${k}|${r.vk}`, (stemPairVerseCount.get(`${k}|${r.vk}`) || 0) + 1);
    }
  }
  return { stemPairCount, stemPairVerseCount };
}

/**
 * Exact mirror of audit_full_66_books_readonly.cjs's derived morphology + OT mandatory state check,
 * used as a strict pre-flight assertion so derived morph updates NEVER regress (`pa === 0`).
 */
function verifyAuditorDerivedMorphExact(lang, dbMorph, srcMorph, d) {
  const normPerson = p => ({ first: '1', second: '2', third: '3' }[p] || p || null);
  if (lang === 'greek') {
    const m = (srcMorph || '').trim();
    if (m.length < 11) return null;
    const tag = m.slice(3, 11);
    const posCode = m.slice(0, 2).trim();
    const [pCh, tCh, vCh, mCh, cCh, nCh, gCh] = tag.split('');
    const pMap = { '1':'1', '2':'2', '3':'3', '-':null };
    const tMap = { P:'present', I:'imperfect', F:'future', A:'aorist', X:'perfect', Y:'pluperfect', '-':null };
    const vMap = { A:'active', M:'middle', P:'passive', '-':null };
    const mMap = { I:'indicative', D:'imperative', S:'subjunctive', O:'optative', N:'infinitive', P:'participle', '-':null };
    const cMap = { N:'nominative', G:'genitive', D:'dative', A:'accusative', V:'vocative', '-':null };
    const nMap = { S:'singular', P:'plural', '-':null };
    const gMap = { M:'masculine', F:'feminine', N:'neuter', '-':null };
    const posMap = { 'V-':['verb'],'N-':['noun'],'A-':['adjective'],'C-':['conjunction'],'D-':['adverb'],'P-':['preposition'],'X-':['particle'],'I-':['interjection'],'RA':['article','pronoun'],'RD':['demonstrative','pronoun'],'RI':['interrogative_pronoun','pronoun'],'RP':['personal_pronoun','pronoun'],'RR':['relative_pronoun','pronoun'] };
    if (posMap[posCode] && !posMap[posCode].includes(d.morphPos)) return `pos '${d.morphPos}' vs '${posCode}'`;
    if (normPerson(d.morphPerson) !== pMap[pCh]) return `person '${d.morphPerson}' vs '${pMap[pCh]}'`;
    if ((d.morphTense || null) !== tMap[tCh]) return `tense '${d.morphTense}' vs '${tMap[tCh]}'`;
    if ((d.morphVoice || null) !== vMap[vCh]) return `voice '${d.morphVoice}' vs '${vMap[vCh]}'`;
    if ((d.morphMood || null) !== mMap[mCh]) return `mood '${d.morphMood}' vs '${mMap[mCh]}'`;
    if ((d.morphCase || null) !== cMap[cCh]) return `case '${d.morphCase}' vs '${cMap[cCh]}'`;
    if ((d.morphNumber || null) !== nMap[nCh]) return `number '${d.morphNumber}' vs '${nMap[nCh]}'`;
    if ((d.morphGender || null) !== gMap[gCh]) return `gender '${d.morphGender}' vs '${gMap[gCh]}'`;
    return null;
  }
  const tag = (dbMorph || srcMorph || '').trim();
  if (!tag) return 'empty morph';
  const segs = tag.split('/');
  const isAr = tag.startsWith('A') || lang === 'aramaic';
  const gMap = { m:'masculine', f:'feminine', b:'common', c:'common' };
  const nMap = { s:'singular', p:'plural', d:'dual' };
  const pMap = { '1':'1', '2':'2', '3':'3' };
  const sMap = { c:'construct', a:'absolute', d:'determined' };

  if (!/^(HR|AR|HC|AC|HT|AT|R|C)$/.test(tag)) {
    if (segs.length >= 2 && /^(HR|AR|R)$/.test(segs[segs.length - 2]) && /^Sp/.test(segs[segs.length - 1]) && (segs.length === 2 || /^(HC|AC|C)$/.test(segs[0]))) {
      const spTag = segs[segs.length - 1];
      const expPerson = pMap[spTag[2]] || null;
      const expGender = gMap[spTag[3]] || null;
      const expNumber = nMap[spTag[4]] || null;
      if (d.morphPos && d.morphPos !== 'preposition' && d.morphPos !== 'prep') return `pos '${d.morphPos}' vs preposition`;
      if (expPerson && normPerson(d.morphPerson) !== expPerson) return `person '${d.morphPerson}' vs '${expPerson}'`;
      if (expGender && (d.morphGender || null) !== expGender) return `gender '${d.morphGender}' vs '${expGender}'`;
      if (expNumber && (d.morphNumber || null) !== expNumber) return `number '${d.morphNumber}' vs '${expNumber}'`;
      return null;
    }
    const coreSeg = (segs.length >= 2 && /^Sp/.test(segs[segs.length - 1])) ? segs[segs.length - 2] : segs[segs.length - 1];
    const core = coreSeg.replace(/^[HA](?=[A-Z])/, '');
    if (core[0] === 'V') {
      if (d.morphPos !== 'verb') return `pos '${d.morphPos}' vs verb '${tag}'`;
      const stemMap = isAr ? OSHB_ARAMAIC_VERB_STEMS : OSHB_HEBREW_VERB_STEMS;
      if (stemMap[core[1]] && (d.morphStem || null) !== stemMap[core[1]]) return `stem '${d.morphStem}' vs '${stemMap[core[1]]}'`;
      const conj = core[2];
      const isPassive = ((isAr ? OSHB_ARAMAIC_PASSIVE_STEMS : OSHB_HEBREW_PASSIVE_STEMS).has(core[1]) || conj === 's');
      if (isPassive && (d.morphVoice || null) !== 'passive') return `voice '${d.morphVoice}' vs 'passive'`;
      if (!isPassive && d.morphVoice === 'passive') return `voice 'passive' unexpected on active stem '${tag}'`;
      const tenseMap = { p:'qatal', q:'weqatal', i:'yiqtol', w:'wayyiqtol', j:'yiqtol', h:'yiqtol' };
      if ((d.morphTense || null) !== (tenseMap[conj] || null)) return `tense '${d.morphTense}' vs '${tenseMap[conj] || null}'`;
      const moodMap = { p:'indicative', q:'indicative', i:'indicative', w:'indicative', v:'imperative', j:'jussive', h:'cohortative', r:'participle', s:'passive_participle', c:'infinitive_construct', a:'infinitive_absolute' };
      if (moodMap[conj] && (d.morphMood || null) !== moodMap[conj]) return `mood '${d.morphMood}' vs '${moodMap[conj]}'`;
      if ('pqiwjhv'.includes(conj)) {
        if (normPerson(d.morphPerson) !== (['1','2','3'].includes(core[3]) ? core[3] : null)) return `person '${d.morphPerson}' vs '${core[3]}'`;
        if ((d.morphGender || null) !== (gMap[core[4]] || null)) return `gender '${d.morphGender}' vs '${core[4]}'`;
        if ((d.morphNumber || null) !== (nMap[core[5]] || null)) return `number '${d.morphNumber}' vs '${core[5]}'`;
      } else if (conj === 'r' || conj === 's') {
        if ((d.morphGender || null) !== (gMap[core[3]] || null)) return `gender '${d.morphGender}' vs '${core[3]}'`;
        if ((d.morphNumber || null) !== (nMap[core[4]] || null)) return `number '${d.morphNumber}' vs '${core[4]}'`;
        const expState = sMap[core[5]] || null;
        if (expState && (d.morphCase || null) !== expState) return `case '${d.morphCase || ''}' vs '${expState}'`;
      }
    } else if ((core[0] === 'N' || core[0] === 'A') && core[1] !== 'p' && core !== 'Td') {
      if ((d.morphGender || null) !== (gMap[core[2]] || null)) return `gender '${d.morphGender}' vs '${core[2]}'`;
      if ((d.morphNumber || null) !== (nMap[core[3]] || null)) return `number '${d.morphNumber}' vs '${core[3]}'`;
      const expState = sMap[core[4]] || null;
      if (expState && (d.morphCase || null) !== expState) return `case '${d.morphCase || ''}' vs '${expState}'`;
    }
  }
  // Also enforce OT universal mandatory morph_case check (lines 899-907 of audit_full_66_books_readonly.cjs)
  let expState = null;
  for (const s of segs) {
    const core = s.replace(/^[HA](?=[A-Z])/, '');
    if (core[0] === 'V' && (core[2] === 'r' || core[2] === 's')) { expState = sMap[core[5]] || null; break; }
    if ((core[0] === 'N' || core[0] === 'A') && core[1] !== 'p' && core !== 'Td') { expState = sMap[core[4]] || null; break; }
  }
  if (expState && (d.morphCase || null) !== expState) return `mandatory_state '${d.morphCase || ''}' vs '${expState}'`;
  return null;
}

function deriveSafeAuditorMorph(lang, tokMorph, curRow) {
  const isGreek = lang === 'greek';
  if ((tokMorph && /(?:^|\/)Sd(?:$|\/)/.test(tokMorph)) || normNull(curRow.morphCase) === 'directional') {
    return null; // Never overwrite Directional He
  }
  if (isGreek && curRow.morphPos === 'proper_noun') {
    return null; // Keep Greek proper_noun untouched
  }
  const d = deriveCanonicalMorphFields(lang, tokMorph, false, curRow);
  if (!d || !d.morphPos) return null;
  if (isGreek && /^N-/.test(tokMorph || '')) {
    const gn = {
      morphPos: 'noun', morphStem: null, morphTense: null, morphVoice: null, morphMood: null, morphPerson: null,
      morphNumber: d.morphNumber || null, morphGender: d.morphGender || null, morphCase: d.morphCase || null
    };
    return verifyAuditorDerivedMorphExact(lang, tokMorph, tokMorph, gn) === null ? gn : null;
  }
  const cand = {
    morphPos: d.morphPos || null, morphStem: d.morphStem || null, morphTense: d.morphTense || null,
    morphVoice: d.morphVoice || null, morphMood: d.morphMood || null, morphPerson: d.morphPerson || null,
    morphNumber: d.morphNumber || null, morphGender: d.morphGender || null, morphCase: d.morphCase || null
  };
  return verifyAuditorDerivedMorphExact(lang, tokMorph, tokMorph, cand) === null ? cand : null;
}

function computeCanonicalOrigWord(r, tok, isGreek) {
  if (isGreek) {
    if (!r.origWord || !tok.lemma) return r.origWord;
    return tok.lemma.normalize('NFC');
  }
  if (!r.origWord || !r.strongsId || !r.strongsId.startsWith('H')) return r.origWord;
  if (['H9002','H9003','H9004','H9005','H9009'].includes(r.strongsId)) return r.origWord;
  const lex = (strongsHebrewMap.get(r.strongsId) || '').normalize('NFC').trim();
  if (!lex || /[\u0370-\u03FF\u1F00-\u1FFF\u0600-\u06FFa-zA-Z]/.test(lex)) return r.origWord;
  const wCons = stripHebrewDiacritics(r.origWord);
  const lCons = stripHebrewDiacritics(lex);
  const auth = AUTHORIZED_HEBREW_LEMMA_VARIANTS[r.strongsId];
  const isAuth = auth && (auth.includes(r.origWord) || auth.some(v => stripHebrewDiacritics(v) === wCons));
  const hasBadScript = /[\u0370-\u03FF\u1F00-\u1FFF\u0600-\u06FFa-zA-Z]/.test(r.origWord);
  if (!hasBadScript && (r.origWord === lex || wCons === lCons || isAuth)) return r.origWord;
  return lex;
}

function checkTokenMatchWithConsonantalSurface(r, tok, isGreek) {
  const lexOk = isGreek
    ? (tok.lemma && greekStrongsMatchesLemma(r.strongsId, tok.lemma))
    : (tok.lemma && verifyHebrewStrongsAgainstLemma(r.strongsId, tok.lemma, r.origMorph));
  if (!lexOk) return { exact: false, consMorph: false };
  if ((tok.morph || '') !== (r.origMorph || '')) return { exact: false, consMorph: false };
  if (!r.origSurface) return { exact: false, consMorph: false };
  if (isGreek) {
    const dbG = normGreekWord(r.origSurface);
    const exact = [tok.surfacePunct, tok.surfaceClean, tok.surfaceNorm].filter(Boolean).map(normGreekWord).includes(dbG);
    if (exact) return { exact: true, consMorph: true };
    const foldOk = normGreekPolytonicFold(r.origSurface) === normGreekPolytonicFold(tok.surfaceClean || tok.surface || '');
    return { exact: false, consMorph: Boolean(foldOk && normGreekPolytonicFold(r.origSurface).length > 0) };
  }
  const dbC = canonHebSurface(r.origSurface);
  const rawParts = tok.rawParts || [tok.text];
  const exact = dbC === canonHebSurface(tok.text) || rawParts.map(canonHebSurface).includes(dbC);
  if (exact) return { exact: true, consMorph: true };
  const c1 = stripHebrewDiacritics(r.origSurface);
  const c2 = stripHebrewDiacritics(tok.text || '');
  return { exact: false, consMorph: Boolean(c1 && c1 === c2) };
}

// Engine v1.28.1: standalone Arabic coordinating / sequential conjunctions (e.g. "ثُمَّ" in
// "ثُمَّ بَعْدَ هذَا" = Μετὰ ταῦτα, Rev 18:1 #1) are Arabic connectives and can NEVER be the
// contextual counterpart of a bare source preposition (Greek `P-`, Hebrew/Aramaic `R` without a
// conjunction prefix). The preposition belongs to the Arabic preposition ("بَعْدَ" ← μετά).
const AR_STANDALONE_CONJUNCTIONS = new Set(['ثم', 'وثم', 'فثم', 'او', 'بل', 'لكن', 'ولكن', 'فلكن', 'لكنه', 'ولكنه', 'لكنهم', 'ولكنهم', 'لكني', 'ولكني', 'لكنكم', 'ولكنكم', 'لكننا', 'ولكننا']);
function isBareSourcePreposition(isGreek, morph) {
  const m = morph || '';
  if (isGreek) return /^P-/.test(m);
  return /^[HA]R(?:d)?(?:\/|$)/.test(m) && !/^[HA]C\//.test(m);
}
function checkArabicConjunctionOnPrepositionGuard(r, tok, isGreek) {
  const c = canonArabicWord(r.arWord || '');
  if (AR_STANDALONE_CONJUNCTIONS.has(c) && isBareSourcePreposition(isGreek, tok && tok.morph)) {
    return { ok: false, reason: 'DEFERRED_ARABIC_CONJUNCTION_ON_SOURCE_PREPOSITION' };
  }
  return { ok: true };
}

function checkContextualAndStemGuards(r, tok, lang, vk, witnessIdx, stemIdx, isContent) {
  const isGreek = lang === 'greek';
  const cg = checkArabicConjunctionOnPrepositionGuard(r, tok, isGreek);
  if (!cg.ok) return cg;
  if (!isGreek && /\/Sp\d/.test(tok.morph || '') && /^(?:[وفبكل]|لل)?ال/.test(canonArabicWord(r.arWord))) {
    return { ok: false, reason: 'DEFERRED_DEFINITE_ARABIC_ON_SUFFIXED_HEBREW_TOKEN' };
  }
  const virt = {
    ...r,
    origMorph: tok.morph,
    origSurface: isGreek ? (tok.surfaceClean || tok.surface) : (tok.text || tok.surface)
  };
  const g = checkV120ContextualGuards(virt, tok, lang, vk, witnessIdx);
  if (g.ok) return { ok: true, witnessCount: g.witnessCount, viaStem: null };
  if (isContent && stemIdx && g.reason === 'DEFERRED_ZERO_OUTSIDE_VERSE_CLEAN_WITNESS') {
    const isV = isGreek ? /^V-/.test(tok.morph || '') : /(?:^|\/)[HA]?V/.test(tok.morph || '');
    for (const st of contentMorphStems(r.arWord, isV)) {
      const k = `${r.strongsId}|${st}`;
      const outC = (stemIdx.stemPairCount.get(k) || 0) - (stemIdx.stemPairVerseCount.get(`${k}|${vk}`) || 0);
      if (outC >= 1) return { ok: true, witnessCount: outC, viaStem: st };
    }
  }
  return g;
}

/**
 * Build full before/after update payload for a moved (or completed) row at `tok`,
 * changing ONLY fields that actually differ and strictly preserving passing axes!
 */
function buildRowDiffRecord({ slice, subSlice, verseSetId, verseSetSize, r, tok, targetPos, targetLocator, lang, isGreek, witnessCount, viaStem, allowMorphRawUpdate }) {
  const before = {};
  const after = {};

  if (targetPos !== r.origPos) {
    before.orig_word_position = r.origPos;
    after.orig_word_position = targetPos;
  }
  if (targetLocator !== r.locator) {
    before.verified_locator = r.locator;
    after.verified_locator = targetLocator;
  }

  const wms0 = r.wms[0];
  if (wms0.origPos !== targetPos) {
    before.wms_orig_word_position = wms0.origPos;
    after.wms_orig_word_position = targetPos;
  }

  // Check surface & wms.orig_component
  const expSurf = (isGreek ? (tok.surfaceClean || tok.surface) : tok.text).normalize('NFC');
  const surfAlreadyOk = isGreek
    ? (r.origSurface && [tok.surfacePunct, tok.surfaceClean, tok.surfaceNorm].filter(Boolean).map(normGreekWord).includes(normGreekWord(r.origSurface)))
    : (r.origSurface && (canonHebSurface(r.origSurface) === canonHebSurface(tok.text) || (tok.rawParts || [tok.text]).map(canonHebSurface).includes(canonHebSurface(r.origSurface))));
  if (!surfAlreadyOk && normNull(r.origSurface) !== normNull(expSurf)) {
    before.orig_surface = r.origSurface;
    after.orig_surface = expSurf;
  }
  const wmsSurfOk = isGreek
    ? (wms0.origComponent && [tok.surfacePunct, tok.surfaceClean, tok.surfaceNorm].filter(Boolean).map(normGreekWord).includes(normGreekWord(wms0.origComponent)))
    : (wms0.origComponent && (canonHebSurface(wms0.origComponent) === canonHebSurface(tok.text) || (tok.rawParts || [tok.text]).map(canonHebSurface).includes(canonHebSurface(wms0.origComponent))));
  if (!wmsSurfOk && normNull(wms0.origComponent) !== normNull(expSurf)) {
    before.wms_orig_component = wms0.origComponent;
    after.wms_orig_component = expSurf;
  }

  // Check canonical orig_word
  const expOrigWord = computeCanonicalOrigWord(r, tok, isGreek);
  if (normNull(expOrigWord) !== normNull(r.origWord)) {
    before.orig_word = r.origWord;
    after.orig_word = expOrigWord;
  }

  // Check raw orig_morphology & wms.orig_morphology (only when allowMorphRawUpdate is true, e.g., 1B uniqLex)
  let effectiveRawMorph = r.origMorph;
  if (allowMorphRawUpdate && tok.morph && r.origMorph !== tok.morph) {
    // Re-verify lexical match with tok.morph!
    const lexStillOk = isGreek
      ? greekStrongsMatchesLemma(r.strongsId, tok.lemma)
      : verifyHebrewStrongsAgainstLemma(r.strongsId, tok.lemma, tok.morph);
    if (!lexStillOk) return null;
    before.orig_morphology = r.origMorph;
    after.orig_morphology = tok.morph;
    effectiveRawMorph = tok.morph;
  }
  if (allowMorphRawUpdate && tok.morph && wms0.origMorph !== tok.morph) {
    before.wms_orig_morphology = wms0.origMorph;
    after.wms_orig_morphology = tok.morph;
  }
  const expWmsSrc = isGreek ? 'morphgnt_sblgnt' : 'oshb_wlc';
  if (!wms0.morphSource || wms0.morphSource !== expWmsSrc) {
    before.wms_morph_source = wms0.morphSource;
    after.wms_morph_source = expWmsSrc;
  }

  // Check derived morph_* (only if currently failing auditor derived check!)
  const curD = {
    morphPos: r.morphPos, morphStem: r.morphStem, morphTense: r.morphTense,
    morphVoice: r.morphVoice, morphMood: r.morphMood, morphPerson: r.morphPerson,
    morphNumber: r.morphNumber, morphGender: r.morphGender, morphCase: r.morphCase
  };
  const curDErr = verifyAuditorDerivedMorphExact(lang, effectiveRawMorph, tok.morph, curD);
  if (curDErr !== null && effectiveRawMorph === tok.morph) {
    const newD = deriveSafeAuditorMorph(lang, tok.morph, r);
    if (newD) {
      const colMap = {
        morph_pos: ['morphPos', r.morphPos],
        morph_stem: ['morphStem', r.morphStem],
        morph_tense: ['morphTense', r.morphTense],
        morph_voice: ['morphVoice', r.morphVoice],
        morph_mood: ['morphMood', r.morphMood],
        morph_person: ['morphPerson', r.morphPerson],
        morph_number: ['morphNumber', r.morphNumber],
        morph_gender: ['morphGender', r.morphGender],
        morph_case: ['morphCase', r.morphCase]
      };
      for (const [col, [k, oldV]] of Object.entries(colMap)) {
        if (normNull(newD[k]) !== normNull(oldV)) {
          before[col] = normNull(oldV);
          after[col] = normNull(newD[k]);
        }
      }
    }
  }

  if (Object.keys(after).length === 0) return null;

  return {
    slice,
    subSlice,
    verseSetId: verseSetId || `${r.vk}#${slice}`,
    verseSetSize: verseSetSize || 1,
    vk: r.vk,
    book: r.book,
    chapter: r.ch,
    verse: r.vs,
    lang,
    id: r.id,
    arPos: r.arPos,
    arWord: r.arWord,
    strongsId: r.strongsId,
    wmsPrimaryId: wms0.id,
    witnessCount: witnessCount || 0,
    viaStem: viaStem || null,
    locks: {
      strongs_id: r.strongsId,
      orig_word_position: r.origPos,
      verified_locator: r.locator,
      orig_surface: r.origSurface,
      orig_morphology: r.origMorph,
      orig_word: r.origWord,
      wms_orig_word_position: wms0.origPos,
      wms_orig_component: wms0.origComponent,
      wms_orig_morphology: wms0.origMorph
    },
    before,
    after
  };
}

/**
 * Pure, testable verse evaluator for Slice 2:
 * Standalone Repeated Words Bracketed by Independent Clean Anchors inside the Same Non-Inverted Clause.
 */
function evaluateVerseV128Slice2BracketedRepeated({
  book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx, stemIdx, excludeRowIds, reservedTargetPositions
}) {
  const vk = `${book}:${ch}:${vs}`;
  if (isProtected) return { moves: [], rejected: [], reason: 'DEFERRED_PROTECTED_VERSE' };
  if (!tokens || !tokens.length) return { moves: [], rejected: [], reason: 'DEFERRED_NO_SOURCE_TOKENS' };
  if (!witnessIdx || !witnessIdx.pairCount) return { moves: [], rejected: [], reason: 'DEFERRED_MISSING_WITNESS_INDEX' };

  const isGreek = lang === 'greek';
  const expectedMorphSource = isGreek ? 'morphgnt_sblgnt' : 'oshb_wlc';
  const expectedEdPrefix = isGreek ? 'SBLGNT:' : 'OSHB:';
  const mkLoc = (pos) => isGreek ? `SBLGNT:B${book}.C${ch}.V${vs}.w${pos}` : `OSHB:B${book}.C${bhsCh}.V${bhsVs}.w${pos}`;

  const cleanAnchors = rows
    .filter(r => r.st && r.st.overall && !(r.morphPos === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'))) && r.origPos > 0)
    .map(r => {
      const ps = getRealOutsidePositions(r);
      return { id: r.id, arPos: r.arPos, minPos: ps[0] || r.origPos, maxPos: ps[ps.length - 1] || r.origPos };
    })
    .sort((a, b) => a.arPos - b.arPos);

  const invSpans = [];
  for (let i = 0; i < cleanAnchors.length; i++) {
    for (let j = i + 1; j < cleanAnchors.length; j++) {
      if (cleanAnchors[i].minPos > cleanAnchors[j].maxPos) {
        invSpans.push({ lo: cleanAnchors[j].minPos, hi: cleanAnchors[i].maxPos, arLo: cleanAnchors[i].arPos, arHi: cleanAnchors[j].arPos });
      }
    }
  }

  const allOccupied = new Set(reservedTargetPositions || []);
  for (const r of rows) for (const p of getRealOutsidePositions(r)) allOccupied.add(p);

  const rejected = [];
  const groups = new Map();

  for (const r of rows) {
    if (!r.st || r.st.overall) continue;
    if (excludeRowIds && excludeRowIds.has(r.id)) continue;
    if (r.morphPos === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'))) continue;
    if ((r.locator && r.locator.startsWith('TR:')) || r.morphSource === 'morphgnt_tr' || r.verifiedSource === 'morphgnt_tr') continue;
    if ((r.morphSource && r.morphSource !== expectedMorphSource) || (r.verifiedSource && r.verifiedSource !== expectedMorphSource)) continue;
    if (r.locator && !r.locator.startsWith(expectedEdPrefix) && /^(OSHB|SBLGNT|TR):/.test(r.locator)) continue;
    if (r.relType === 'compound_phrase') continue;
    const wms = r.wms || [];
    if (wms.length !== 1 || wms[0].role !== 'primary' || wms[0].strongsId !== r.strongsId) continue;
    if (validateOldLocatorIdentity(r, { book, ch, vs, bhsCh, bhsVs, isGreek })) continue;
    if (!r.strongsId || !r.origSurface || !r.origMorph) continue;
    if (isGreek && (/^RA\b/.test(r.origMorph || '') || r.strongsId === 'G3588')) continue;

    const matches = [];
    for (const t of tokens) {
      if (!isGreek && findOshbCompoundSpanAt(tokens, t.index)) continue;
      if (checkTokenMatchWithConsonantalSurface(r, t, isGreek).consMorph) matches.push(t);
    }
    if (matches.length < 2) continue;

    // Strict clause-order inversion guards (v1.27.2 + overlap span guard)
    let leftPos = 0, rightPos = Infinity, nearestLeft = null, nearestRight = null;
    for (const a of cleanAnchors) {
      if (a.arPos < r.arPos) { if (a.maxPos > leftPos) leftPos = a.maxPos; nearestLeft = a; }
      if (a.arPos > r.arPos) { if (a.minPos < rightPos) rightPos = a.minPos; if (!nearestRight) nearestRight = a; }
    }
    if (nearestLeft && nearestLeft.maxPos < leftPos && matches.some(m => invSpans.some(sp => sp.arHi < r.arPos && m.index >= sp.lo && m.index <= sp.hi))) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_BRACKET_LEFT_ANCHOR_INVERSION' });
      continue;
    }
    if (nearestRight && nearestRight.minPos > rightPos) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_BRACKET_RIGHT_ANCHOR_INVERSION' });
      continue;
    }
    if (matches.some(m => invSpans.some(sp => m.index >= sp.lo && m.index <= sp.hi)) || invSpans.some(sp => r.arPos > sp.arLo && r.arPos < sp.arHi)) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_BRACKET_IN_INVERSION_ZONE' });
      continue;
    }
    if (leftPos >= rightPos) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_INVERTED_OR_EMPTY_BRACKET' });
      continue;
    }

    const consKey = isGreek ? normGreekPolytonicFold(r.origSurface) : stripHebrewDiacritics(r.origSurface);
    const gk = `${leftPos}|${rightPos}|${r.strongsId}|${consKey}|${r.origMorph}`;
    if (!groups.has(gk)) groups.set(gk, { leftPos, rightPos, matches, rows: [] });
    groups.get(gk).rows.push(r);
  }

  const candMoves = [];
  for (const [gk, grp] of groups.entries()) {
    const inBr = grp.matches.filter(t => t.index > grp.leftPos && t.index < grp.rightPos);
    if (inBr.length !== grp.rows.length || inBr.length === 0) {
      for (const rw of grp.rows) rejected.push({ arPos: rw.arPos, reason: `DEFERRED_BRACKET_COUNT_MISMATCH(ar=${grp.rows.length},src=${inBr.length})` });
      continue;
    }
    // For k >= 2, require every target to be free (or vacated within the same k-group!) and all k members to move/align monotonically
    const grpOrigPos = new Set(grp.rows.map(x => x.origPos));
    let groupOk = true;
    const grpMembers = [];
    for (let k = 0; k < grp.rows.length; k++) {
      const rw = grp.rows[k], tk = inBr[k];
      if (tk.index !== rw.origPos && allOccupied.has(tk.index) && !(grp.rows.length >= 2 && grpOrigPos.has(tk.index))) {
        rejected.push({ arPos: rw.arPos, reason: 'DEFERRED_BRACKET_TARGET_OCCUPIED' });
        groupOk = false; break;
      }
      if (isCopulaOrAuxRow(rw)) {
        const lo = Math.min(rw.origPos || tk.index, tk.index), hi = Math.max(rw.origPos || tk.index, tk.index);
        if (tokens.some(t => t.index > lo && t.index < hi && isClauseBoundaryToken(isGreek, t))) {
          rejected.push({ arPos: rw.arPos, reason: 'DEFERRED_COPULA_CROSSES_CLAUSE_BOUNDARY' });
          groupOk = false; break;
        }
      }
      const isC = isContentWordMorph(isGreek, tk.morph);
      const g = checkContextualAndStemGuards(rw, tk, lang, vk, witnessIdx, stemIdx, isC);
      if (!g.ok) {
        rejected.push({ arPos: rw.arPos, reason: g.reason });
        groupOk = false; break;
      }
      grpMembers.push({ rw, tk, witnessCount: g.witnessCount, viaStem: g.viaStem, subSlice: grp.rows.length === 1 ? '2A_bracketed_1to1' : `2B_bracketed_${grp.rows.length}to${grp.rows.length}` });
    }
    if (!groupOk) continue;
    const moving = grpMembers.filter(m => m.tk.index !== m.rw.origPos);
    if (moving.length === 0) continue;
    // If k >= 2 and an internal slot was reused, ALL reused slots must actually move!
    const movedIds = new Set(moving.map(m => m.rw.id));
    const stillOccupiedByUnmovedMember = grpMembers.filter(m => !movedIds.has(m.rw.id)).map(m => m.rw.origPos);
    if (moving.some(m => stillOccupiedByUnmovedMember.includes(m.tk.index))) continue;
    for (const m of moving) candMoves.push({ ...m, groupKey: gk });
  }

  // Enforce zero target competition and zero internal crossing across all Slice 2 candidates in the verse
  const tCounts = new Map();
  for (const c of candMoves) tCounts.set(c.tk.index, (tCounts.get(c.tk.index) || 0) + 1);

  const surviving = candMoves.filter(c => {
    if (tCounts.get(c.tk.index) > 1) {
      rejected.push({ arPos: c.rw.arPos, reason: 'DEFERRED_SLICE2_COMPETING_TARGET' });
      return false;
    }
    for (const o of candMoves) {
      if (o.rw.id === c.rw.id) continue;
      if ((o.rw.arPos < c.rw.arPos && o.tk.index >= c.tk.index) || (o.rw.arPos > c.rw.arPos && o.tk.index <= c.tk.index)) {
        rejected.push({ arPos: c.rw.arPos, reason: 'DEFERRED_SLICE2_INTERNAL_CROSSING' });
        return false;
      }
    }
    return true;
  });

  // Group completeness check: if any member of a 2B reused-slot group got dropped, drop the whole group
  const survivingByGrp = new Map();
  for (const c of surviving) {
    if (!survivingByGrp.has(c.groupKey)) survivingByGrp.set(c.groupKey, []);
    survivingByGrp.get(c.groupKey).push(c);
  }
  const origNeedByGrp = new Map();
  for (const c of candMoves) origNeedByGrp.set(c.groupKey, (origNeedByGrp.get(c.groupKey) || 0) + 1);

  const finalCands = surviving.filter(c => (survivingByGrp.get(c.groupKey) || []).length === origNeedByGrp.get(c.groupKey));
  const moves = [];
  for (const c of finalCands) {
    const rec = buildRowDiffRecord({
      slice: 'slice2_bracketed_repeated',
      subSlice: c.subSlice,
      verseSetId: `${vk}#S2`,
      verseSetSize: finalCands.length,
      r: c.rw,
      tok: c.tk,
      targetPos: c.tk.index,
      targetLocator: mkLoc(c.tk.index),
      lang,
      isGreek,
      witnessCount: c.witnessCount,
      viaStem: c.viaStem,
      allowMorphRawUpdate: false
    });
    if (rec) moves.push(rec);
  }
  for (const m of moves) m.verseSetSize = moves.length;
  return { moves, rejected, reason: moves.length > 0 ? 'ACCEPTED' : 'NONE' };
}

/**
 * Pure, testable verse evaluator for Slice 1:
 * Whole-Verse Closed Sets & Shift Blocks (1A Unique Exact/ConsMorph + 1B Unique-in-Verse Lexical
 * Content + 1C Coupled Co-Moving Repeated Members inside Multi-Row Shift Blocks).
 */
function evaluateVerseV128Slice1ClosedSets({
  book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx, stemIdx
}) {
  const vk = `${book}:${ch}:${vs}`;
  if (isProtected) return { moves: [], rejected: [], reason: 'DEFERRED_PROTECTED_VERSE' };
  if (!tokens || !tokens.length) return { moves: [], rejected: [], reason: 'DEFERRED_NO_SOURCE_TOKENS' };
  if (!witnessIdx || !witnessIdx.pairCount) return { moves: [], rejected: [], reason: 'DEFERRED_MISSING_WITNESS_INDEX' };

  const isGreek = lang === 'greek';
  const expectedMorphSource = isGreek ? 'morphgnt_sblgnt' : 'oshb_wlc';
  const expectedEdPrefix = isGreek ? 'SBLGNT:' : 'OSHB:';
  const mkLoc = (pos) => isGreek ? `SBLGNT:B${book}.C${ch}.V${vs}.w${pos}` : `OSHB:B${book}.C${bhsCh}.V${bhsVs}.w${pos}`;

  const cleanAnchors = rows
    .filter(r => r.st && r.st.overall && !(r.morphPos === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'))) && r.origPos > 0)
    .map(r => {
      const ps = getRealOutsidePositions(r);
      return { id: r.id, arPos: r.arPos, minPos: ps[0] || r.origPos, maxPos: ps[ps.length - 1] || r.origPos };
    })
    .sort((a, b) => a.arPos - b.arPos);

  const rejected = [];
  const uniqueClaimCount = new Map();
  const rowMatches = new Map();

  for (const r of rows) {
    if (!r.st || r.st.overall) continue;
    if (r.morphPos === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'))) continue;
    if ((r.locator && r.locator.startsWith('TR:')) || r.morphSource === 'morphgnt_tr' || r.verifiedSource === 'morphgnt_tr') continue;
    if ((r.morphSource && r.morphSource !== expectedMorphSource) || (r.verifiedSource && r.verifiedSource !== expectedMorphSource)) continue;
    if (r.locator && !r.locator.startsWith(expectedEdPrefix) && /^(OSHB|SBLGNT|TR):/.test(r.locator)) continue;
    if (r.relType === 'compound_phrase') continue;
    const wms = r.wms || [];
    if (wms.length !== 1 || wms[0].role !== 'primary' || wms[0].strongsId !== r.strongsId) continue;
    if (validateOldLocatorIdentity(r, { book, ch, vs, bhsCh, bhsVs, isGreek })) continue;
    if (!r.strongsId) continue;
    if (isGreek && (/^RA\b/.test(r.origMorph || '') || r.strongsId === 'G3588')) continue;

    const consMs = [];
    const lexMs = [];
    for (const t of tokens) {
      if (!isGreek && findOshbCompoundSpanAt(tokens, t.index)) continue;
      const lexOk = isGreek
        ? (t.lemma && greekStrongsMatchesLemma(r.strongsId, t.lemma))
        : (t.lemma && verifyHebrewStrongsAgainstLemma(r.strongsId, t.lemma, r.origMorph || t.morph));
      if (!lexOk) continue;
      lexMs.push(t);
      if (r.origSurface && r.origMorph && checkTokenMatchWithConsonantalSurface(r, t, isGreek).consMorph) {
        consMs.push(t);
      }
    }

    if (consMs.length === 1) {
      rowMatches.set(r.id, { kind: '1A_unique_triple_or_consmorph', matches: consMs });
      uniqueClaimCount.set(consMs[0].index, (uniqueClaimCount.get(consMs[0].index) || 0) + 1);
    } else if (consMs.length >= 2) {
      rowMatches.set(r.id, { kind: '1C_coupled_bracketed_repeated', matches: consMs });
    } else if (lexMs.length === 1 && isContentWordMorph(isGreek, lexMs[0].morph)) {
      if (!isGreek && r.strongsId === 'H4480' && !/^(?:HC\/)?HR(?:\/Sp\d[a-z]{2})?$/.test(lexMs[0].morph || '')) continue;
      const lexWithTokMorphOk = isGreek
        ? greekStrongsMatchesLemma(r.strongsId, lexMs[0].lemma)
        : verifyHebrewStrongsAgainstLemma(r.strongsId, lexMs[0].lemma, lexMs[0].morph);
      if (!lexWithTokMorphOk) continue;
      rowMatches.set(r.id, { kind: '1B_unique_in_verse_lexical_content', matches: lexMs });
      uniqueClaimCount.set(lexMs[0].index, (uniqueClaimCount.get(lexMs[0].index) || 0) + 1);
    }
  }

  let active = [];
  const inplaceUniqueAnchors = [];

  for (const r of rows) {
    const info = rowMatches.get(r.id);
    if (!info || info.kind === '1C_coupled_bracketed_repeated') continue;
    const tok = info.matches[0];
    if ((uniqueClaimCount.get(tok.index) || 0) > 1) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_COMPETING_ARABIC_CLAIMS' });
      continue;
    }
    if (isGreek && (/^RA\b/.test(tok.morph || '') || r.strongsId === 'G3588')) continue;

    const isContent = isContentWordMorph(isGreek, tok.morph);
    const isCopula = isCopulaOrAuxRow(r);

    // Function words, copulas, AND 1B unique-lex items MUST NOT cross any clean anchor!
    if (!isContent || isCopula || info.kind === '1B_unique_in_verse_lexical_content') {
      let crossesClean = false;
      for (const a of cleanAnchors) {
        if (a.id === r.id) continue;
        if ((a.arPos < r.arPos && a.maxPos >= tok.index) || (a.arPos > r.arPos && a.minPos <= tok.index)) {
          crossesClean = true; break;
        }
      }
      if (crossesClean) {
        rejected.push({ arPos: r.arPos, reason: isCopula ? 'DEFERRED_COPULA_CROSSES_CLEAN_ANCHOR' : 'DEFERRED_CROSSES_CLEAN_ANCHOR' });
        continue;
      }
      if (isCopula && tok.index !== r.origPos) {
        const lo = Math.min(r.origPos || tok.index, tok.index);
        const hi = Math.max(r.origPos || tok.index, tok.index);
        if (tokens.some(t => t.index > lo && t.index < hi && isClauseBoundaryToken(isGreek, t))) {
          rejected.push({ arPos: r.arPos, reason: 'DEFERRED_COPULA_CROSSES_CLAUSE_BOUNDARY' });
          continue;
        }
      }
    }

    if ((tok.morph && /(?:^|\/)Sd(?:$|\/)/.test(tok.morph)) || normNull(r.morphCase) === 'directional') {
      if (info.kind === '1B_unique_in_verse_lexical_content') continue;
    }

    const g = checkContextualAndStemGuards(r, tok, lang, vk, witnessIdx, stemIdx, isContent);
    if (!g.ok) {
      rejected.push({ arPos: r.arPos, reason: g.reason });
      continue;
    }

    if (tok.index === r.origPos) {
      inplaceUniqueAnchors.push({ id: r.id, arPos: r.arPos, minPos: tok.index, maxPos: tok.index });
    } else {
      active.push({ row: r, tok, targetPos: tok.index, kind: info.kind, isContent, witnessCount: g.witnessCount, viaStem: g.viaStem });
    }
  }

  function resolveCoupledRepeated(curActive) {
    const uniqueActive = curActive.filter(x => x.kind !== '1C_coupled_bracketed_repeated');
    if (uniqueActive.length === 0) return []; // Standalone repeated words belong exclusively to Slice 2!

    const anchors = [
      ...cleanAnchors,
      ...inplaceUniqueAnchors,
      ...uniqueActive.map(x => ({ id: x.row.id, arPos: x.row.arPos, minPos: x.targetPos, maxPos: x.targetPos }))
    ].sort((a, b) => a.arPos - b.arPos);

    const invSpans = [];
    for (let i = 0; i < anchors.length; i++) {
      for (let j = i + 1; j < anchors.length; j++) {
        if (anchors[i].minPos > anchors[j].maxPos) {
          invSpans.push({ lo: anchors[j].minPos, hi: anchors[i].maxPos, arLo: anchors[i].arPos, arHi: anchors[j].arPos });
        }
      }
    }

    const groups = new Map();
    for (const r of rows) {
      const info = rowMatches.get(r.id);
      if (!info || info.kind !== '1C_coupled_bracketed_repeated') continue;
      if (info.matches.some(m => invSpans.some(sp => m.index >= sp.lo && m.index <= sp.hi))) continue;
      if (invSpans.some(sp => r.arPos > sp.arLo && r.arPos < sp.arHi)) continue;

      let leftPos = 0, rightPos = Infinity, nearR = null;
      for (const a of anchors) {
        if (a.arPos < r.arPos && a.maxPos > leftPos) leftPos = a.maxPos;
        if (a.arPos > r.arPos) { if (a.minPos < rightPos) rightPos = a.minPos; if (!nearR) nearR = a; }
      }
      if (nearR && nearR.minPos > rightPos) continue;
      if (leftPos >= rightPos) continue;
      const consKey = isGreek ? normGreekPolytonicFold(r.origSurface) : stripHebrewDiacritics(r.origSurface);
      const gk = `${leftPos}|${rightPos}|${r.strongsId}|${consKey}|${r.origMorph}`;
      if (!groups.has(gk)) groups.set(gk, { leftPos, rightPos, matches: info.matches, rows: [] });
      groups.get(gk).rows.push(r);
    }

    const repOut = [];
    for (const [, grp] of groups.entries()) {
      const inBr = grp.matches.filter(t => t.index > grp.leftPos && t.index < grp.rightPos);
      if (inBr.length !== grp.rows.length || inBr.length === 0) continue;
      let allOk = true;
      const members = [];
      for (let k = 0; k < grp.rows.length; k++) {
        const rw = grp.rows[k], tk = inBr[k];
        if (isCopulaOrAuxRow(rw)) {
          const lo = Math.min(rw.origPos || tk.index, tk.index), hi = Math.max(rw.origPos || tk.index, tk.index);
          if (tokens.some(t => t.index > lo && t.index < hi && isClauseBoundaryToken(isGreek, t))) { allOk = false; break; }
        }
        const isC = isContentWordMorph(isGreek, tk.morph);
        const g = checkContextualAndStemGuards(rw, tk, lang, vk, witnessIdx, stemIdx, isC);
        if (!g.ok) { allOk = false; break; }
        members.push({ row: rw, tok: tk, targetPos: tk.index, kind: '1C_coupled_bracketed_repeated', isContent: isC, witnessCount: g.witnessCount, viaStem: g.viaStem });
      }
      if (!allOk) continue;
      for (const m of members) if (m.targetPos !== m.row.origPos) repOut.push(m);
    }
    return repOut;
  }

  active = [...active, ...resolveCoupledRepeated(active)];

  // Joint Fixed-Point Pruning
  const initialOccupiedOnV407 = new Set();
  for (const r of rows) for (const p of getRealOutsidePositions(r)) initialOccupiedOnV407.add(p);

  let changed = true;
  while (changed && active.length > 0) {
    changed = false;
    const validReps = resolveCoupledRepeated(active);
    const validRepMap = new Map(validReps.map(m => [m.row.id, m.targetPos]));

    const tCounts = new Map();
    for (const x of active) tCounts.set(x.targetPos, (tCounts.get(x.targetPos) || 0) + 1);

    const activeIds = new Set(active.map(x => x.row.id));
    // Engine v1.28.2: include ALL non-active rows (including AR_SYNTACTIC rows that carry real
    // word_mapping_strongs claims, e.g. Luke 23:43 #3 يَسُوعُ: G2424@w3) because
    // getRealOutsidePositions() returns [] for pure syntactic rows and [c.origPos] for real WMS!
    const outsideRows = rows.filter(r => !activeIds.has(r.id));
    const outsideOcc = new Set();
    for (const o of outsideRows) for (const p of getRealOutsidePositions(o)) outsideOcc.add(p);

    // Track which targets are claimed by OTHER active members (to know if a 1C repeated member is genuinely coupled!)
    const otherActiveTargets = new Map();
    for (const x of active) otherActiveTargets.set(x.targetPos, x.row.id);

    const next = [];
    for (const x of active) {
      if (x.kind === '1C_coupled_bracketed_repeated') {
        if (validRepMap.get(x.row.id) !== x.targetPos) { changed = true; continue; }
        // Keep 1C in Slice 1 ONLY if it is genuinely coupled with the closed set:
        // (a) its target was occupied on v407 (vacated by another active member), OR
        // (b) its old slot is claimed by another active member, OR
        // (c) its bracket required an active unique member (wouldn't be uniquely bracketed by cleanAnchors alone)!
        const targetWasOccupied = initialOccupiedOnV407.has(x.targetPos);
        const oldSlotClaimed = x.row.origPos && otherActiveTargets.has(x.row.origPos) && otherActiveTargets.get(x.row.origPos) !== x.row.id;
        let cleanLeft = 0, cleanRight = Infinity;
        for (const a of cleanAnchors) {
          if (a.arPos < x.row.arPos && a.maxPos > cleanLeft) cleanLeft = a.maxPos;
          if (a.arPos > x.row.arPos && a.minPos < cleanRight) cleanRight = a.minPos;
        }
        const repInfo = rowMatches.get(x.row.id);
        const cleanBracketCount = (cleanLeft < cleanRight && repInfo)
          ? repInfo.matches.filter(t => t.index > cleanLeft && t.index < cleanRight).length
          : 99;
        const neededActiveAnchor = cleanBracketCount !== 1;
        if (!targetWasOccupied && !oldSlotClaimed && !neededActiveAnchor) {
          // Purely standalone repeated move -> leave cleanly for Slice 2!
          changed = true;
          continue;
        }
      }
      if ((tCounts.get(x.targetPos) || 0) > 1) { changed = true; continue; }
      if (outsideOcc.has(x.targetPos)) { changed = true; continue; }

      // Function words & 1C repeated members MUST be strictly monotonic with ALL outside rows & ALL active rows!
      if (!x.isContent || x.kind === '1C_coupled_bracketed_repeated') {
        let crosses = false;
        for (const o of outsideRows) {
          const ps = getRealOutsidePositions(o);
          if (!ps.length) continue;
          if ((o.arPos < x.row.arPos && ps[ps.length - 1] >= x.targetPos) || (o.arPos > x.row.arPos && ps[0] <= x.targetPos)) {
            crosses = true; break;
          }
        }
        if (!crosses) {
          for (const y of active) {
            if (y.row.id === x.row.id) continue;
            if ((y.row.arPos < x.row.arPos && y.targetPos >= x.targetPos) || (y.row.arPos > x.row.arPos && y.targetPos <= x.targetPos)) {
              crosses = true; break;
            }
          }
        }
        if (crosses) { changed = true; continue; }
      }
      next.push(x);
    }
    active = next;
  }

  const moves = [];
  for (const x of active) {
    const rec = buildRowDiffRecord({
      slice: 'slice1_closed_sets_and_blocks',
      subSlice: x.kind,
      verseSetId: `${vk}#S1`,
      verseSetSize: active.length,
      r: x.row,
      tok: x.tok,
      targetPos: x.targetPos,
      targetLocator: mkLoc(x.targetPos),
      lang,
      isGreek,
      witnessCount: x.witnessCount,
      viaStem: x.viaStem,
      allowMorphRawUpdate: x.kind === '1B_unique_in_verse_lexical_content'
    });
    if (!rec) return { moves: [], rejected, reason: 'DEFERRED_RECORD_BUILD_ABORT' };
    moves.push(rec);
  }
  for (const m of moves) m.verseSetSize = moves.length;
  return { moves, rejected, reason: moves.length > 0 ? 'ACCEPTED' : 'NONE' };
}

/**
 * Pure, testable verse evaluator for Slice 3:
 * Verified-Link Morphology, Surface/Lemma, & Canonical Locator Completion (0 position moves,
 * strictly disjoint from Slice 1 & Slice 2!).
 */
function evaluateVerseV128Slice3Completion({
  book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx, stemIdx, excludeRowIds, reservedTargetPositions
}) {
  const vk = `${book}:${ch}:${vs}`;
  if (isProtected || !tokens || !tokens.length || !witnessIdx) return { records: [], rejected: [] };

  const isGreek = lang === 'greek';
  const expectedMorphSource = isGreek ? 'morphgnt_sblgnt' : 'oshb_wlc';
  const oshbOsis = isGreek ? null : `${OT_BOOK_MAP[book]}.${bhsCh}.${bhsVs}`;
  const mkLoc = (pos) => isGreek ? `SBLGNT:B${book}.C${ch}.V${vs}.w${pos}` : `OSHB:B${book}.C${bhsCh}.V${bhsVs}.w${pos}`;

  const cleanAnchors = rows
    .filter(r => r.st && r.st.overall && !(r.morphPos === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'))) && r.origPos > 0)
    .map(r => {
      const ps = getRealOutsidePositions(r);
      return { id: r.id, arPos: r.arPos, minPos: ps[0] || r.origPos, maxPos: ps[ps.length - 1] || r.origPos };
    });

  const posClaimers = new Map();
  for (const r of rows) {
    for (const p of getRealOutsidePositions(r)) posClaimers.set(p, (posClaimers.get(p) || 0) + 1);
  }
  const reserved = new Set(reservedTargetPositions || []);

  const records = [];
  const rejected = [];

  for (const r of rows) {
    if (!r.st || r.st.overall) continue;
    if (excludeRowIds && excludeRowIds.has(r.id)) continue;
    if (r.morphPos === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'))) continue;
    if ((r.locator && r.locator.startsWith('TR:')) || r.morphSource === 'morphgnt_tr' || r.verifiedSource === 'morphgnt_tr') continue;
    if ((r.morphSource && r.morphSource !== expectedMorphSource) || (r.verifiedSource && r.verifiedSource !== expectedMorphSource)) continue;
    if (r.relType === 'compound_phrase') continue;
    const wms = r.wms || [];
    if (wms.length !== 1 || wms[0].role !== 'primary' || wms[0].strongsId !== r.strongsId) continue;
    if (!r.origPos || r.origPos <= 0 || r.origPos > tokens.length) continue;
    if ((posClaimers.get(r.origPos) || 0) !== 1 || reserved.has(r.origPos)) continue;

    const tok = tokens.find(t => t.index === r.origPos);
    if (!tok) continue;
    if (!isGreek && findOshbCompoundSpanAt(tokens, tok.index)) continue;

    // Must NOT cross any clean anchor in the verse (blocks Mark 2:21 #7!)
    let crossesClean = false;
    for (const a of cleanAnchors) {
      if (a.id === r.id) continue;
      if ((a.arPos < r.arPos && a.maxPos >= r.origPos) || (a.arPos > r.arPos && a.minPos <= r.origPos)) {
        crossesClean = true; break;
      }
    }
    if (crossesClean) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_CROSSES_CLEAN_ANCHOR' });
      continue;
    }

    // Must NOT have another unverified occurrence of the same Strong's ID in the verse (blocks Isa 48:11 #2!)
    const sameStrongs = tokens.filter(t =>
      isGreek ? (t.lemma && greekStrongsMatchesLemma(r.strongsId, t.lemma)) : (t.lemma && verifyHebrewStrongsAgainstLemma(r.strongsId, t.lemma, r.origMorph || t.morph))
    );
    if (sameStrongs.length > 1) {
      const cleanPosSet = new Set();
      for (const a of cleanAnchors) for (let p = a.minPos; p <= a.maxPos; p++) cleanPosSet.add(p);
      if (sameStrongs.some(t => t.index !== r.origPos && !cleanPosSet.has(t.index))) {
        rejected.push({ arPos: r.arPos, reason: 'DEFERRED_REPEATED_STRONGS_IN_VERSE' });
        continue;
      }
    }

    const mask = `${r.st.lexical ? 1 : 0}${r.st.lemmaSurface ? 1 : 0}${r.st.morphology ? 1 : 0}${r.st.sourceLocator ? 1 : 0}`;

    if (mask === '1101' || mask === '1011' || mask === '1001') {
      if (validateOldLocatorIdentity(r, { book, ch, vs, bhsCh, bhsVs, isGreek })) continue;
      const tm = checkTokenMatchWithConsonantalSurface(r, tok, isGreek);
      if (!tm.consMorph) continue; // Requires orig_morphology === tok.morph AND identical consonants!
      if ((tok.morph && /(?:^|\/)Sd(?:$|\/)/.test(tok.morph)) || normNull(r.morphCase) === 'directional') {
        if (!r.st.morphology) { rejected.push({ arPos: r.arPos, reason: 'DEFERRED_DIRECTIONAL_HE' }); continue; }
      }
      if (isGreek && r.morphPos === 'proper_noun' && !r.st.morphology) continue;

      const isC = isContentWordMorph(isGreek, tok.morph);
      const g = checkContextualAndStemGuards(r, tok, lang, vk, witnessIdx, stemIdx, isC);
      if (!g.ok) { rejected.push({ arPos: r.arPos, reason: g.reason }); continue; }

      const subSlice = mask === '1101'
        ? '3A_derived_morph'
        : (mask === '1011' ? '3B_surface_and_lemma' : '3C_combined_surface_and_morph');
      const rec = buildRowDiffRecord({
        slice: 'slice3_morph_surface_completion',
        subSlice,
        verseSetId: `${r.id}#S3`,
        verseSetSize: 1,
        r,
        tok,
        targetPos: r.origPos,
        targetLocator: r.locator,
        lang,
        isGreek,
        witnessCount: g.witnessCount,
        viaStem: g.viaStem,
        allowMorphRawUpdate: false
      });
      if (rec) records.push(rec);
    } else if (mask === '1110') {
      // 3D: lex=1, surf=1, morph=1, only sourceLocator=0!
      // Accept ONLY:
      //   (1) Documented OSHB BHS versification / wms[0].origPos sync passing validateOldLocatorIdentity, OR
      //   (2) Legacy 5-field verified locator `OsisBook.C.V#arA->orig#W (Strongs, Morph)` where ALL 5 fields match!
      let validLocId = false;
      const stdLocErr = validateOldLocatorIdentity(r, { book, ch, vs, bhsCh, bhsVs, isGreek });
      if (!stdLocErr) {
        validLocId = true;
      } else if (!isGreek && r.locator) {
        const mLeg = r.locator.match(/^([A-Za-z0-9]+)\.(\d+)\.(\d+)#ar(\d+)->orig#(\d+)\s+\((H\d+),\s*([^)]+)\)$/);
        if (mLeg) {
          const [, legBk, legC, legV, legAr, legOrig, legSid, legMorph] = mLeg;
          if (
            legBk === OT_BOOK_MAP[book] &&
            ((+legC === ch && +legV === vs) || (+legC === bhsCh && +legV === bhsVs)) &&
            +legAr === r.arPos &&
            +legOrig === r.origPos &&
            legSid === r.strongsId &&
            legMorph.trim() === r.origMorph
          ) {
            validLocId = true;
          }
        }
      }
      if (!validLocId) continue;

      const isC = isContentWordMorph(isGreek, tok.morph);
      const g = checkContextualAndStemGuards(r, tok, lang, vk, witnessIdx, stemIdx, isC);
      if (!g.ok) continue;

      const newLoc = mkLoc(r.origPos);
      const lrCheck = validateCanonicalLocator({
        locator: newLoc, isSyntactic: false, lang, book, ch, vs, oshbOsis, arPos: r.arPos, origPos: r.origPos, morphSource: r.morphSource, tokenCount: tokens.length
      });
      if (!lrCheck.ok) continue;

      const rec = buildRowDiffRecord({
        slice: 'slice3_morph_surface_completion',
        subSlice: '3D_canonical_locator_and_wms_sync',
        verseSetId: `${r.id}#S3`,
        verseSetSize: 1,
        r,
        tok,
        targetPos: r.origPos,
        targetLocator: newLoc,
        lang,
        isGreek,
        witnessCount: g.witnessCount,
        viaStem: g.viaStem,
        allowMorphRawUpdate: false
      });
      if (rec) records.push(rec);
    }
  }

  return { records, rejected };
}

/**
 * Dedicated Atomic SQLite Applier for Engine v1.28 (works for Slice 1, Slice 2, Slice 3, and Union!).
 * - Groups records by `verseSetId` and validates `recs.length === verseSetSize` (rejects incomplete sets!).
 * - Inside ONE `BEGIN IMMEDIATE ... COMMIT` transaction per `verseSetId`, locks ALL pre-update
 *   columns in `word_mappings` AND `word_mapping_strongs`, verifies BOTH tables before COMMIT via
 *   `.bail on` + `CHECK (ok = 1)`, and rolls back 100% atomically on any mismatch!
 */
function applyV128DiffRecordsAtomically(dbPath, diffRecords, sqlitePath) {
  if (!diffRecords || diffRecords.length === 0) return { setsApplied: 0, rowsApplied: 0, sqlStatements: 0 };

  const bySet = new Map();
  for (const r of diffRecords) {
    if (!r.id || !r.verseSetId || !r.verseSetSize || !r.locks || !r.before || !r.after || !r.wmsPrimaryId) {
      throw new Error(`INVALID_V128_DIFF_RECORD: ${JSON.stringify(r)}`);
    }
    if (!bySet.has(r.verseSetId)) bySet.set(r.verseSetId, []);
    bySet.get(r.verseSetId).push(r);
  }

  for (const [setId, recs] of bySet.entries()) {
    const expected = recs[0].verseSetSize;
    if (recs.length !== expected) {
      throw new Error(`INCOMPLETE_V128_SET(${setId}): expected ${expected} members, got ${recs.length}`);
    }
  }

  const WM_UPDATABLE = [
    'orig_word_position', 'verified_locator', 'orig_surface', 'orig_word', 'orig_morphology',
    ...MORPH_COLS
  ];

  const stmts = [
    '.bail on',
    'CREATE TEMP TABLE IF NOT EXISTS _v128_tx_guard (ok INTEGER CHECK (ok = 1));'
  ];
  let sqlStatements = 0;

  for (const [, recs] of bySet.entries()) {
    stmts.push('BEGIN IMMEDIATE;');
    for (const m of recs) {
      const wmSets = [];
      const wmWhere = [
        `id=${sqlVal(m.id)}`,
        sqlEq('strongs_id', m.locks.strongs_id),
        `orig_word_position=${m.locks.orig_word_position}`,
        sqlEq('verified_locator', m.locks.verified_locator),
        sqlEq('orig_surface', m.locks.orig_surface),
        sqlEq('orig_morphology', m.locks.orig_morphology),
        sqlEq('orig_word', m.locks.orig_word)
      ];

      for (const col of WM_UPDATABLE) {
        if (Object.prototype.hasOwnProperty.call(m.after, col)) {
          wmSets.push(`${col}=${sqlVal(m.after[col])}`);
          if (MORPH_COLS.includes(col)) wmWhere.push(sqlEq(col, m.before[col]));
        }
      }

      if (wmSets.length > 0) {
        stmts.push(`UPDATE word_mappings SET ${wmSets.join(', ')} WHERE ${wmWhere.join(' AND ')};`);
        stmts.push('INSERT INTO _v128_tx_guard VALUES (CASE WHEN changes() = 1 THEN 1 ELSE 0 END);');
        sqlStatements++;
      } else {
        // Still verify word_mappings lock row exists untouched before COMMIT!
        stmts.push(`INSERT INTO _v128_tx_guard VALUES (CASE WHEN (SELECT COUNT(*) FROM word_mappings WHERE ${wmWhere.join(' AND ')}) = 1 THEN 1 ELSE 0 END);`);
      }

      const wmsSets = [];
      const wmsWhere = [
        `rowid=${m.wmsPrimaryId}`,
        `mapping_id=${sqlVal(m.id)}`,
        `link_role='primary'`,
        sqlEq('strongs_id', m.locks.strongs_id),
        `orig_word_position=${m.locks.wms_orig_word_position}`,
        sqlEq('orig_component', m.locks.wms_orig_component),
        sqlEq('orig_morphology', m.locks.wms_orig_morphology)
      ];
      if (Object.prototype.hasOwnProperty.call(m.after, 'wms_orig_word_position')) {
        wmsSets.push(`orig_word_position=${m.after.wms_orig_word_position}`);
      }
      if (Object.prototype.hasOwnProperty.call(m.after, 'wms_orig_component')) {
        wmsSets.push(`orig_component=${sqlVal(m.after.wms_orig_component)}`);
      }
      if (Object.prototype.hasOwnProperty.call(m.after, 'wms_orig_morphology')) {
        wmsSets.push(`orig_morphology=${sqlVal(m.after.wms_orig_morphology)}`);
      }
      if (Object.prototype.hasOwnProperty.call(m.after, 'wms_morph_source')) {
        wmsSets.push(`morph_source=${sqlVal(m.after.wms_morph_source)}`);
      }

      if (wmsSets.length > 0) {
        stmts.push(`UPDATE word_mapping_strongs SET ${wmsSets.join(', ')} WHERE ${wmsWhere.join(' AND ')};`);
        stmts.push('INSERT INTO _v128_tx_guard VALUES (CASE WHEN changes() = 1 THEN 1 ELSE 0 END);');
        sqlStatements++;
      } else {
        // Still verify word_mapping_strongs lock row exists untouched before COMMIT!
        stmts.push(`INSERT INTO _v128_tx_guard VALUES (CASE WHEN (SELECT COUNT(*) FROM word_mapping_strongs WHERE ${wmsWhere.join(' AND ')}) = 1 THEN 1 ELSE 0 END);`);
      }
    }
    stmts.push('COMMIT;');
  }

  const tmpSql = path.join(path.dirname(dbPath), `_tmp_v128_apply_${process.pid}_${Date.now()}.sql`);
  fs.writeFileSync(tmpSql, stmts.join('\n') + '\n', 'utf8');
  try {
    execFileSync(sqlitePath, [dbPath], {
      input: `.read ${tmpSql.replace(/\\/g, '/')}\n`,
      maxBuffer: 64 * 1024 * 1024
    });
  } catch (err) {
    throw new Error(`ATOMIC_V128_TRANSACTION_ROLLED_BACK: ${err.message}`);
  } finally {
    try { fs.unlinkSync(tmpSql); } catch (_) {}
  }

  return { setsApplied: bySet.size, rowsApplied: diffRecords.length, sqlStatements };
}

function runIsolatedV128() {
  const t0 = Date.now();
  const sqlitePath = getSqlitePath(ROOT);
  const BASE_DB = path.join(ROOT, 'scratch/v407_promoted_backup.db');
  const V407_STATUS = path.join(ROOT, 'scratch/v1_27_union_status.tsv');

  if (!fs.existsSync(BASE_DB)) throw new Error(`Missing approved v407 DB: ${BASE_DB}`);
  const baseSha = sha256File(BASE_DB);
  if (baseSha !== EXPECTED_V407_SHA) throw new Error(`v407 DB SHA mismatch: ${baseSha}`);
  console.log(`Verified untouched v407 backup DB SHA-256: ${baseSha}`);

  const protectedSet = loadProtectedAdjudicatedVerses(ROOT);
  const baseProtectedFp = computeProtectedRegistryFingerprint(BASE_DB, protectedSet);

  const statusMap = new Map();
  let totalRows = 0, cleanRows = 0, alertedRows = 0;
  const inventoryByLang = {
    hebrew: { total: 0, clean: 0, alerted: 0, bitmasks: {} },
    aramaic: { total: 0, clean: 0, alerted: 0, bitmasks: {} },
    greek: { total: 0, clean: 0, alerted: 0, bitmasks: {} }
  };

  for (const l of fs.readFileSync(V407_STATUS, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const [id, ref, , ov, lex, surf, morph, loc] = l.split('\t');
    const [bS, cS, vS] = ref.split('#')[0].split(':');
    const b = +bS, c = +cS, v = +vS;
    const lang = b >= 40 ? 'greek' : (isBiblicalAramaicVerse(b, c, v) ? 'aramaic' : 'hebrew');
    const mask = `${lex}${surf}${morph}${loc}`;
    const st = { overall: ov === '1', lexical: lex === '1', lemmaSurface: surf === '1', morphology: morph === '1', sourceLocator: loc === '1', mask };
    statusMap.set(id, st);
    totalRows++;
    inventoryByLang[lang].total++;
    if (st.overall) {
      cleanRows++;
      inventoryByLang[lang].clean++;
    } else {
      alertedRows++;
      inventoryByLang[lang].alerted++;
      inventoryByLang[lang].bitmasks[mask] = (inventoryByLang[lang].bitmasks[mask] || 0) + 1;
    }
  }
  if (totalRows !== 434351 || cleanRows !== 207835) {
    throw new Error(`v407 status mismatch: total=${totalRows}, clean=${cleanRows}`);
  }

  const witnessIdx = buildOutsideVerseCleanWitnessIndex(BASE_DB, statusMap, sqlitePath, ROOT);
  const { oshbByBook, sblByBook } = loadAllSources();

  const tmpSql = path.join(ROOT, 'scratch/_tmp_v128_dump.sql');
  const tmpWm = path.join(ROOT, 'scratch/_tmp_v128_wm.tsv');
  const tmpWms = path.join(ROOT, 'scratch/_tmp_v128_wms.tsv');
  fs.writeFileSync(tmpSql,
    `.mode tabs\n.headers off\n` +
    `.output ${tmpWm.replace(/\\/g, '/')}\n` +
    `SELECT wm.id, vr.book_id, vr.chapter_num, vr.verse_num, wm.ar_word_position, wm.ar_word, COALESCE(wm.orig_word_position,''), COALESCE(wm.strongs_id,''), COALESCE(wm.orig_word,''), COALESCE(wm.orig_surface,''), COALESCE(wm.orig_morphology,''), COALESCE(wm.morph_pos,''), COALESCE(wm.morph_stem,''), COALESCE(wm.morph_tense,''), COALESCE(wm.morph_voice,''), COALESCE(wm.morph_mood,''), COALESCE(wm.morph_person,''), COALESCE(wm.morph_number,''), COALESCE(wm.morph_gender,''), COALESCE(wm.morph_case,''), COALESCE(wm.verified_locator,''), COALESCE(wm.morph_source,''), COALESCE(wm.verified_source,''), COALESCE(wm.relation_type,'') FROM verses vr JOIN word_mappings wm ON wm.verse_id = vr.id ORDER BY vr.book_id, vr.chapter_num, vr.verse_num, wm.ar_word_position;\n` +
    `.output ${tmpWms.replace(/\\/g, '/')}\n` +
    `SELECT rowid, mapping_id, COALESCE(strongs_id,''), COALESCE(orig_word_position,''), COALESCE(link_role,''), COALESCE(link_order,1), COALESCE(orig_component,''), COALESCE(orig_morphology,''), COALESCE(morph_source,'') FROM word_mapping_strongs ORDER BY mapping_id, link_order;\n`,
    'utf8'
  );
  execFileSync(sqlitePath, [BASE_DB], { input: `.read ${tmpSql.replace(/\\/g, '/')}\n`, maxBuffer: 64 * 1024 * 1024 });

  const wmsByMid = new Map();
  for (const l of fs.readFileSync(tmpWms, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const [rid, mid, sid, opos, role, lord, comp, om, msrc] = l.split('\t');
    if (!wmsByMid.has(mid)) wmsByMid.set(mid, []);
    wmsByMid.get(mid).push({
      id: +rid, strongsId: sid || null, origPos: opos ? +opos : null,
      role: role || null, linkOrder: +lord || 1, origComponent: comp || null, origMorph: om || null, morphSource: msrc || null
    });
  }

  const byVerse = new Map();
  const allRowsList = [];
  for (const l of fs.readFileSync(tmpWm, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const [
      id, bS, cS, vS, apS, arWord, opS, sid, origWord, origSurface, origMorph,
      morphPos, morphStem, morphTense, morphVoice, morphMood, morphPerson, morphNumber, morphGender, morphCase,
      locator, morphSource, verifiedSource, relType
    ] = l.split('\t');
    const book = +bS, ch = +cS, vs = +vS;
    const vk = `${book}:${ch}:${vs}`;
    const r = {
      id, book, ch, vs, vk, arPos: +apS, arWord, origPos: opS ? +opS : null,
      strongsId: sid || null, origWord: origWord || null, origSurface: origSurface || null, origMorph: origMorph || null,
      morphPos: morphPos || null, morphStem: morphStem || null, morphTense: morphTense || null,
      morphVoice: morphVoice || null, morphMood: morphMood || null, morphPerson: morphPerson || null,
      morphNumber: morphNumber || null, morphGender: morphGender || null, morphCase: morphCase || null,
      locator: locator || null, morphSource: morphSource || null, verifiedSource: verifiedSource || null, relType: relType || null,
      wms: wmsByMid.get(id) || [], st: statusMap.get(id)
    };
    allRowsList.push(r);
    if (!byVerse.has(vk)) byVerse.set(vk, []);
    byVerse.get(vk).push(r);
  }
  try { fs.unlinkSync(tmpSql); fs.unlinkSync(tmpWm); fs.unlinkSync(tmpWms); } catch (_) {}

  // Freeze stem witness index strictly on v407 clean rows!
  const stemIdx = buildContentStemWitnessIndex(allRowsList);

  const slice1Diffs = [];
  const slice2Diffs = [];
  const slice3Diffs = [];

  for (const [vk, rows] of byVerse.entries()) {
    const isProt = protectedSet.has(vk);
    if (isProt) continue;
    const [book, ch, vs] = vk.split(':').map(Number);
    const isGreek = book >= 40;
    const lang = isGreek ? 'greek' : (isBiblicalAramaicVerse(book, ch, vs) ? 'aramaic' : 'hebrew');
    let bhsCh = ch, bhsVs = vs, tokens = null;
    if (isGreek) tokens = sblByBook[book] ? sblByBook[book].get(`${ch}:${vs}`) : null;
    else {
      [bhsCh, bhsVs] = getBhsChapterVerse(book, ch, vs);
      tokens = oshbByBook[book] ? oshbByBook[book].get(`${OT_BOOK_MAP[book]}.${bhsCh}.${bhsVs}`) : null;
    }
    if (!tokens || !tokens.length) continue;

    // 1) Evaluate Slice 1 (Closed Sets & Shift Blocks) on v407
    const res1 = evaluateVerseV128Slice1ClosedSets({
      book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx
    });
    for (const m of res1.moves) slice1Diffs.push(m);

    const s1RowIds = new Set(res1.moves.map(m => m.id));
    const s1Targets = new Set(res1.moves.map(m => Object.prototype.hasOwnProperty.call(m.after, 'orig_word_position') ? m.after.orig_word_position : m.locks.orig_word_position));

    // 2) Evaluate Slice 2 (Standalone Bracketed Repeated, strictly disjoint from Slice 1 & reserving Slice 1 targets!)
    const res2 = evaluateVerseV128Slice2BracketedRepeated({
      book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx,
      excludeRowIds: s1RowIds, reservedTargetPositions: s1Targets
    });
    for (const m of res2.moves) slice2Diffs.push(m);

    const s12RowIds = new Set([...s1RowIds, ...res2.moves.map(m => m.id)]);
    const s12Targets = new Set([
      ...s1Targets,
      ...res2.moves.map(m => Object.prototype.hasOwnProperty.call(m.after, 'orig_word_position') ? m.after.orig_word_position : m.locks.orig_word_position)
    ]);

    // 3) Evaluate Slice 3 (Verified-Link Morph, Surface, Lemma & Canonical Locator Completion, strictly disjoint from S1 & S2!)
    const res3 = evaluateVerseV128Slice3Completion({
      book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected: false, witnessIdx, stemIdx,
      excludeRowIds: s12RowIds, reservedTargetPositions: s12Targets
    });
    for (const rec of res3.records) slice3Diffs.push(rec);
  }

  // Assert strict pairwise disjointness (0 overlap!)
  const set1 = new Set(slice1Diffs.map(x => x.id));
  const set2 = new Set(slice2Diffs.map(x => x.id));
  const set3 = new Set(slice3Diffs.map(x => x.id));
  const ov12 = [...set1].filter(id => set2.has(id)).length;
  const ov13 = [...set1].filter(id => set3.has(id)).length;
  const ov23 = [...set2].filter(id => set3.has(id)).length;
  if (ov12 > 0 || ov13 > 0 || ov23 > 0) {
    throw new Error(`SLICE_OVERLAP_DETECTED: ov12=${ov12}, ov13=${ov13}, ov23=${ov23}`);
  }

  const unionDiffs = [...slice1Diffs, ...slice2Diffs, ...slice3Diffs];

  const P_S1 = path.join(ROOT, 'scripts/engine_v1_28_slice1_closed_sets_diff.jsonl');
  const P_S2 = path.join(ROOT, 'scripts/engine_v1_28_slice2_bracketed_repeated_diff.jsonl');
  const P_S3 = path.join(ROOT, 'scripts/engine_v1_28_slice3_morph_surface_diff.jsonl');
  const P_UN = path.join(ROOT, 'scripts/engine_v1_28_union_frozen_diff.jsonl');

  fs.writeFileSync(P_S1, slice1Diffs.map(r => JSON.stringify(r)).join('\n') + (slice1Diffs.length ? '\n' : ''), 'utf8');
  fs.writeFileSync(P_S2, slice2Diffs.map(r => JSON.stringify(r)).join('\n') + (slice2Diffs.length ? '\n' : ''), 'utf8');
  fs.writeFileSync(P_S3, slice3Diffs.map(r => JSON.stringify(r)).join('\n') + (slice3Diffs.length ? '\n' : ''), 'utf8');
  fs.writeFileSync(P_UN, unionDiffs.map(r => JSON.stringify(r)).join('\n') + (unionDiffs.length ? '\n' : ''), 'utf8');

  // Apply each slice INDIVIDUALLY to its own isolated copy of v407, AND apply Union to isolated_v1_28_union.db!
  const DB_S1 = path.join(ROOT, 'scratch/isolated_v1_28_slice1.db');
  const DB_S2 = path.join(ROOT, 'scratch/isolated_v1_28_slice2.db');
  const DB_S3 = path.join(ROOT, 'scratch/isolated_v1_28_slice3.db');
  const DB_UN = path.join(ROOT, 'scratch/isolated_v1_28_union.db');

  const applied = {};
  for (const [label, dbOut, recs] of [
    ['slice1', DB_S1, slice1Diffs],
    ['slice2', DB_S2, slice2Diffs],
    ['slice3', DB_S3, slice3Diffs],
    ['union', DB_UN, unionDiffs]
  ]) {
    fs.copyFileSync(BASE_DB, dbOut);
    const res = applyV128DiffRecordsAtomically(dbOut, recs, sqlitePath);
    const fp = computeProtectedRegistryFingerprint(dbOut, protectedSet);
    const protOk = verifyProtectedFingerprintsEqual(baseProtectedFp, fp);
    if (!protOk) throw new Error(`PROTECTED_FINGERPRINT_DRIFT on ${label}!`);
    applied[label] = { ...res, dbSha256: sha256File(dbOut), protectedIdentical: protOk };
  }

  // Re-verify base v407 DB untouched
  if (sha256File(BASE_DB) !== EXPECTED_V407_SHA) throw new Error('v407 BASE_DB mutated!');

  const countBy = (arr, fn) => {
    const m = {};
    for (const x of arr) { const k = fn(x); m[k] = (m[k] || 0) + 1; }
    return m;
  };

  const summary = {
    engine: 'Engine v1.28.2',
    baselineVersion: 'v1.0.407+407',
    baselineDbSha256: baseSha,
    baselineStats: { totalRows, cleanRows, alertedRows, completeVerses: 2654, inventoryByLang },
    elapsedMs: Date.now() - t0,
    slices: {
      slice1_closed_sets_and_blocks: {
        rows: slice1Diffs.length,
        verses: new Set(slice1Diffs.map(x => x.vk)).size,
        subSlices: countBy(slice1Diffs, x => x.subSlice),
        byLang: countBy(slice1Diffs, x => x.lang),
        viaStemWitnessCount: slice1Diffs.filter(x => x.viaStem).length,
        diffPath: 'scripts/engine_v1_28_slice1_closed_sets_diff.jsonl',
        diffSha256: sha256File(P_S1),
        isolatedDbSha256: applied.slice1.dbSha256,
        protectedIdentical: applied.slice1.protectedIdentical
      },
      slice2_bracketed_repeated: {
        rows: slice2Diffs.length,
        verses: new Set(slice2Diffs.map(x => x.vk)).size,
        subSlices: countBy(slice2Diffs, x => x.subSlice),
        byLang: countBy(slice2Diffs, x => x.lang),
        viaStemWitnessCount: slice2Diffs.filter(x => x.viaStem).length,
        diffPath: 'scripts/engine_v1_28_slice2_bracketed_repeated_diff.jsonl',
        diffSha256: sha256File(P_S2),
        isolatedDbSha256: applied.slice2.dbSha256,
        protectedIdentical: applied.slice2.protectedIdentical
      },
      slice3_morph_surface_completion: {
        rows: slice3Diffs.length,
        verses: new Set(slice3Diffs.map(x => x.vk)).size,
        subSlices: countBy(slice3Diffs, x => x.subSlice),
        byLang: countBy(slice3Diffs, x => x.lang),
        viaStemWitnessCount: slice3Diffs.filter(x => x.viaStem).length,
        diffPath: 'scripts/engine_v1_28_slice3_morph_surface_diff.jsonl',
        diffSha256: sha256File(P_S3),
        isolatedDbSha256: applied.slice3.dbSha256,
        protectedIdentical: applied.slice3.protectedIdentical
      },
      union_all_three: {
        rows: unionDiffs.length,
        verses: new Set(unionDiffs.map(x => x.vk)).size,
        byLang: countBy(unionDiffs, x => x.lang),
        overlapBetweenSlices: { s1_s2: ov12, s1_s3: ov13, s2_s3: ov23 },
        diffPath: 'scripts/engine_v1_28_union_frozen_diff.jsonl',
        diffSha256: sha256File(P_UN),
        isolatedDbSha256: applied.union.dbSha256,
        protectedIdentical: applied.union.protectedIdentical,
        protectedWordMappingsSha256: baseProtectedFp.wordMappingsSha256,
        protectedWordMappingStrongsSha256: baseProtectedFp.wordMappingStrongsSha256
      }
    }
  };

  const P_SUM = path.join(ROOT, 'scripts/engine_v1_28_inventory_and_summary.json');
  fs.writeFileSync(P_SUM, JSON.stringify(summary, null, 2) + '\n', 'utf8');

  console.log('\n=== ENGINE v1.28 CONSOLIDATED 3-SLICE FROZEN DIFFS & ISOLATED DBs ===');
  console.log(`Slice 1 (Closed Sets)    : ${slice1Diffs.length} rows / ${summary.slices.slice1_closed_sets_and_blocks.verses} verses | sub=${JSON.stringify(summary.slices.slice1_closed_sets_and_blocks.subSlices)}`);
  console.log(`Slice 2 (Bracketed Rep)  : ${slice2Diffs.length} rows / ${summary.slices.slice2_bracketed_repeated.verses} verses | sub=${JSON.stringify(summary.slices.slice2_bracketed_repeated.subSlices)}`);
  console.log(`Slice 3 (Morph/Surf/Loc) : ${slice3Diffs.length} rows / ${summary.slices.slice3_morph_surface_completion.verses} verses | sub=${JSON.stringify(summary.slices.slice3_morph_surface_completion.subSlices)}`);
  console.log(`Union (1+2+3, 0 overlap) : ${unionDiffs.length} rows / ${summary.slices.union_all_three.verses} verses | SHA=${summary.slices.union_all_three.diffSha256.slice(0, 12)}...`);
  console.log(`Protected FPs            : identical=true (${baseProtectedFp.wordMappingsSha256.slice(0, 12)}... / ${baseProtectedFp.wordMappingStrongsSha256.slice(0, 12)}...)`);
  console.log(`Elapsed                  : ${summary.elapsedMs}ms`);
}

if (require.main === module) {
  runIsolatedV128();
}

module.exports = {
  contentMorphStems,
  buildContentStemWitnessIndex,
  verifyAuditorDerivedMorphExact,
  deriveSafeAuditorMorph,
  checkTokenMatchWithConsonantalSurface,
  checkArabicConjunctionOnPrepositionGuard,
  evaluateVerseV128Slice1ClosedSets,
  evaluateVerseV128Slice2BracketedRepeated,
  evaluateVerseV128Slice3Completion,
  applyV128DiffRecordsAtomically
};
