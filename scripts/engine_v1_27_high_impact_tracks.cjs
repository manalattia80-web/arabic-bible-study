/**
 * scripts/engine_v1_27_high_impact_tracks.cjs
 *
 * Engine v1.27 High-Impact 3-Track Isolated Trial on Approved v406 DB
 * (scratch/v406_approved_backup.db — SHA c25d9459... — NEVER mutated!):
 *
 *   Track 1 (`track1_content_closed_sets`):
 *     - Closed collision-free verse-level exact-triple sets for CONTENT WORDS ONLY
 *       (Greek N-/V-/A-/D-; Hebrew/Aramaic N/V/A/D core — ZERO function words, ZERO RA/HTo/preps/conj).
 *     - Unique exact-triple in source verse, pre-guard competing Arabic claims === 1,
 *       valid old-locator identity, single primary WMS, non-protected, non-TR, non-compound,
 *       passes ALL cumulative contextual guards + frozen v406 outside-verse clean witness.
 *     - Fixed-point collision-free pruning guarantees ZERO collision with any outside row/WMS.
 *     - Applied atomically per verse via `applyVerseClosedSetAtomically` (`.bail on` + `CHECK(ok=1)`
 *       pre-COMMIT verification on BOTH word_mappings and word_mapping_strongs for EVERY member!).
 *
 *   Track 2 (`track2_bracketed_repeated`):
 *     - Anchor-bracketed repeated exact-triple disambiguation (`matches.length >= 2` in verse,
 *       strictly ONE match between nearest left and right clean anchors `leftPos < tok.index < rightPos`),
 *       completely FREE target (zero collision), non-RA, non-HTo, passes ALL cumulative contextual guards
 *       + frozen v406 outside-verse clean witness.
 *
 *   Track 3 (`track3_unlocked_cascade`):
 *     - Post-(Track 1 + Track 2) unlocked cascade evaluated on the in-memory updated verse state
 *       using the FROZEN v406 outside-verse clean witness index (NEVER expanded from trial results!):
 *         - 3A: Newly unlocked Track 2 anchor-bracketed repeated exact-triples (using Track 1 anchors)
 *         - 3B: Newly unlocked v1.22 coupled components (1D) + v1.25.2/v1.26.1 positions (1A/1B/1C)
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
const { canonArabicWord } = require('./whole_verse_general_repair_engine.cjs');
const {
  evaluateVerseCoupledAtomicComponents,
  applyCoupledMovesAtomically
} = require('./engine_v1_22_coupled_groups.cjs');
const {
  applySingletonMovesAtomically
} = require('./engine_v1_23_independent_singletons.cjs');
const {
  evaluateVerseV125Positions,
  applyAdjacentSwapPairsAtomically
} = require('./engine_v1_25_combined_slices.cjs');

const ROOT = path.resolve(__dirname, '..');
const EXPECTED_V406_SHA = 'c25d9459bf4d725c5a1de427ba26709e5cb5acf04fcec1d0ccaf007bbec3087b';

function sha256File(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

function sqlVal(v) {
  if (v === null || v === undefined) return 'NULL';
  return `'${String(v).replace(/'/g, "''")}'`;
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

function isContentWordMorph(isGreek, morph) {
  const m = (morph || '').trim();
  if (!m) return false;
  if (isGreek) {
    const tag = m.split(/\s+/)[0];
    return tag === 'N-' || tag === 'V-' || tag === 'A-' || tag === 'D-';
  }
  const segs = m.split('/');
  for (const s of segs) {
    const core = s.replace(/^[HA](?=[A-Z])/, '');
    if (/^[NVAD]/.test(core)) return true;
  }
  return false;
}

const AR_COPULA_VERB_RE = /^(?:[وف])?(?:كان|كانت|كانا|كانوا|كنت|كنتم|كنا|يكون|تكون|اكون|نكون|يكونوا|يكن|تكن|صار|صارت|صاروا|يصير|تصير|ليس|ليست|ليسوا|لست|لستم|لسنا)$/;
const COPULA_STRONGS_IDS = new Set(['G1510', 'G1096', 'H1961', 'H1934']);

function isCopulaOrAuxRow(r) {
  if (COPULA_STRONGS_IDS.has(r.strongsId)) return true;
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
 * Pure, testable verse-level evaluator for Track 1:
 * Closed Collision-Free Content-Word Exact-Triple Verse Sets.
 */
function evaluateVerseTrack1ContentClosedSets({
  book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx
}) {
  const vk = `${book}:${ch}:${vs}`;
  if (isProtected) return { moves: [], rejected: [], reason: 'DEFERRED_PROTECTED_VERSE' };
  if (!tokens || tokens.length === 0) return { moves: [], rejected: [], reason: 'DEFERRED_NO_SOURCE_TOKENS' };
  if (!witnessIdx || !witnessIdx.pairCount) return { moves: [], rejected: [], reason: 'DEFERRED_MISSING_WITNESS_INDEX' };

  const isGreek = lang === 'greek';
  const expectedMorphSource = isGreek ? 'morphgnt_sblgnt' : 'oshb_wlc';
  const expectedEdPrefix = isGreek ? 'SBLGNT:' : 'OSHB:';
  const normSurf = (s) => isGreek ? normGreekWord(s || '') : canonHebSurface(s || '');
  const mkLoc = (pos) => isGreek ? `SBLGNT:B${book}.C${ch}.V${vs}.w${pos}` : `OSHB:B${book}.C${bhsCh}.V${bhsVs}.w${pos}`;

  const cleanAnchors = rows
    .filter(r => r.st && r.st.overall && !(r.morphPos === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'))) && r.origPos > 0)
    .map(r => {
      const ps = getRealOutsidePositions(r);
      return { id: r.id, arPos: r.arPos, minPos: ps[0] || r.origPos, maxPos: ps[ps.length - 1] || r.origPos };
    });

  const rejected = [];

  // Pass 0 (Pre-Guard Competing Claims): count ALL alerted non-syntactic rows claiming each unique exact-triple target
  const claimCountByTarget = new Map();
  const uniqueMatchByRowId = new Map();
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
    if (!r.strongsId || !r.origSurface || !r.origMorph) continue;

    const ns = normSurf(r.origSurface);
    const matches = [];
    for (const t of tokens) {
      if (!isGreek && findOshbCompoundSpanAt(tokens, t.index)) continue;
      const lexOk = isGreek
        ? (t.lemma && greekStrongsMatchesLemma(r.strongsId, t.lemma))
        : (t.lemma && verifyHebrewStrongsAgainstLemma(r.strongsId, t.lemma, r.origMorph));
      if (!lexOk) continue;
      const tS = isGreek
        ? normSurf(t.surfaceClean || t.surfaceNorm || t.surfacePunct || t.surface || '')
        : normSurf(t.text || t.surface || '');
      if (tS === ns && (t.morph || '') === r.origMorph) matches.push(t);
    }
    if (matches.length === 1) {
      uniqueMatchByRowId.set(r.id, matches[0]);
      claimCountByTarget.set(matches[0].index, (claimCountByTarget.get(matches[0].index) || 0) + 1);
    }
  }

  let active = [];
  for (const r of rows) {
    const tok = uniqueMatchByRowId.get(r.id);
    if (!tok) continue;
    if (tok.index === r.origPos) continue;
    if ((claimCountByTarget.get(tok.index) || 0) > 1) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_COMPETING_ARABIC_CLAIMS_ON_SAME_TRIPLE' });
      continue;
    }
    // STRICTLY CONTENT WORDS ONLY (zero function words!)
    if (!isContentWordMorph(isGreek, tok.morph)) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_NON_CONTENT_WORD_IN_TRACK1' });
      continue;
    }
    // v1.27.1 Guard: Copula / auxiliary verbs (G1510, G1096, H1961, H1934, كَانَ/يَكُونُ/صَارَ/لَيْسَ)
    // MUST NOT cross any clean anchor OR any clause-boundary conjunction/relative token (C-/RR/HC/HTr)
    // (blocks cross-clause jumps like 1 Cor 3:17 #2, Rom 8:9 #17, and Acts 20:16 #18!)
    if (isCopulaOrAuxRow(r)) {
      let crossesClean = false;
      for (const a of cleanAnchors) {
        if (a.id === r.id) continue;
        if ((a.arPos < r.arPos && a.maxPos >= tok.index) || (a.arPos > r.arPos && a.minPos <= tok.index)) {
          crossesClean = true; break;
        }
      }
      if (crossesClean) {
        rejected.push({ arPos: r.arPos, reason: 'DEFERRED_COPULA_CROSSES_CLEAN_ANCHOR' });
        continue;
      }
      const lo = Math.min(r.origPos, tok.index);
      const hi = Math.max(r.origPos, tok.index);
      const crossesClause = tokens.some(t => t.index > lo && t.index < hi && isClauseBoundaryToken(isGreek, t));
      if (crossesClause) {
        rejected.push({ arPos: r.arPos, reason: 'DEFERRED_COPULA_CROSSES_CLAUSE_BOUNDARY' });
        continue;
      }
    }
    const g = checkV120ContextualGuards(r, tok, lang, vk, witnessIdx);
    if (!g.ok) {
      rejected.push({ arPos: r.arPos, reason: g.reason });
      continue;
    }
    active.push({ row: r, tok, targetPos: tok.index, delta: tok.index - r.origPos, witnessCount: g.witnessCount });
  }

  // Fixed-point collision-free pruning: every targetPos must be FREE or VACATED by another active member
  let changed = true;
  while (changed && active.length > 0) {
    changed = false;
    const activeIds = new Set(active.map(x => x.row.id));
    const outsideOcc = new Set();
    for (const r of rows) {
      if (activeIds.has(r.id)) continue;
      for (const p of getRealOutsidePositions(r)) outsideOcc.add(p);
    }
    const next = [];
    for (const x of active) {
      if (outsideOcc.has(x.targetPos)) {
        rejected.push({ arPos: x.row.arPos, reason: 'DEFERRED_TARGET_OCCUPIED_OUTSIDE_CLOSED_SET' });
        changed = true;
        continue;
      }
      next.push(x);
    }
    active = next;
  }

  const moves = active.map(x => ({
    track: 'track1_content_closed_sets',
    verseSetId: `${vk}#T1`,
    verseSetSize: active.length,
    vk, lang, id: x.row.id, arPos: x.row.arPos, arWord: x.row.arWord,
    strongsId: x.row.strongsId, origSurface: x.row.origSurface, origMorph: x.row.origMorph,
    wmsPrimaryId: x.row.wms[0].id,
    fromPos: x.row.origPos, toPos: x.targetPos, delta: x.delta,
    fromLocator: x.row.locator, toLocator: mkLoc(x.targetPos),
    witnessCount: x.witnessCount,
    locks: {
      strongs_id: x.row.strongsId,
      orig_surface: x.row.origSurface,
      orig_morphology: x.row.origMorph
    },
    before: { orig_word_position: x.row.origPos, verified_locator: x.row.locator },
    after: { orig_word_position: x.targetPos, verified_locator: mkLoc(x.targetPos) }
  }));

  return { moves, rejected, reason: moves.length > 0 ? 'ACCEPTED' : 'NONE' };
}

/**
 * Pure, testable verse-level evaluator for Track 2:
 * Anchor-Bracketed Repeated Exact-Triple Alignment onto completely FREE target.
 */
function evaluateVerseTrack2BracketedRepeated({
  book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx, excludeRowIds
}) {
  const vk = `${book}:${ch}:${vs}`;
  if (isProtected) return { moves: [], rejected: [], reason: 'DEFERRED_PROTECTED_VERSE' };
  if (!tokens || tokens.length === 0) return { moves: [], rejected: [], reason: 'DEFERRED_NO_SOURCE_TOKENS' };
  if (!witnessIdx || !witnessIdx.pairCount) return { moves: [], rejected: [], reason: 'DEFERRED_MISSING_WITNESS_INDEX' };

  const isGreek = lang === 'greek';
  const expectedMorphSource = isGreek ? 'morphgnt_sblgnt' : 'oshb_wlc';
  const expectedEdPrefix = isGreek ? 'SBLGNT:' : 'OSHB:';
  const normSurf = (s) => isGreek ? normGreekWord(s || '') : canonHebSurface(s || '');
  const mkLoc = (pos) => isGreek ? `SBLGNT:B${book}.C${ch}.V${vs}.w${pos}` : `OSHB:B${book}.C${bhsCh}.V${bhsVs}.w${pos}`;

  const cleanAnchors = rows
    .filter(r => r.st && r.st.overall && !(r.morphPos === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'))) && r.origPos > 0)
    .map(r => {
      const ps = getRealOutsidePositions(r);
      return { id: r.id, arPos: r.arPos, minPos: ps[0] || r.origPos, maxPos: ps[ps.length - 1] || r.origPos };
    })
    .sort((a, b) => a.arPos - b.arPos);

  const allOccupied = new Set();
  for (const r of rows) {
    for (const p of getRealOutsidePositions(r)) allOccupied.add(p);
  }

  const rejected = [];
  const rawCands = [];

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

    // Exclude Greek RA (G3588) from repeated-token bracketing
    if (isGreek && (/^RA\b/.test(r.origMorph || '') || r.strongsId === 'G3588')) continue;

    const ns = normSurf(r.origSurface);
    const matches = [];
    for (const t of tokens) {
      if (!isGreek && findOshbCompoundSpanAt(tokens, t.index)) continue;
      const lexOk = isGreek
        ? (t.lemma && greekStrongsMatchesLemma(r.strongsId, t.lemma))
        : (t.lemma && verifyHebrewStrongsAgainstLemma(r.strongsId, t.lemma, r.origMorph));
      if (!lexOk) continue;
      const tS = isGreek
        ? normSurf(t.surfaceClean || t.surfaceNorm || t.surfacePunct || t.surface || '')
        : normSurf(t.text || t.surface || '');
      if (tS === ns && (t.morph || '') === r.origMorph) matches.push(t);
    }
    if (matches.length < 2) continue;

    // Strict clean-anchor bracketing + v1.27.2 clause-order inversion guard:
    // 1) Compute BOTH global monotonic bounds (leftPos/rightPos) AND immediate nearest clean anchors.
    // 2) Reject if nearestLeft is inverted with an earlier clean anchor (nearestLeft.maxPos < leftPos)
    //    OR nearestRight is inverted with a later clean anchor (nearestRight.minPos > rightPos — e.g.
    //    John 19:10 #10 "سُلْطَانًا" where #12 أَصْلِبَكَ@w19 is followed by #15 أُطْلِقَكَ@w14 in SBLGNT vs TR).
    // 3) Reject if the chosen occurrence lies inside ANY clean-anchor inversion zone [b.minPos, a.maxPos]
    //    (where a.arPos < b.arPos and a.minPos > b.maxPos) in the verse.
    let leftPos = 0, rightPos = Infinity;
    let nearestLeft = null, nearestRight = null;
    for (const a of cleanAnchors) {
      if (a.arPos < r.arPos) {
        if (a.maxPos > leftPos) leftPos = a.maxPos;
        nearestLeft = a;
      }
      if (a.arPos > r.arPos) {
        if (a.minPos < rightPos) rightPos = a.minPos;
        if (!nearestRight) nearestRight = a;
      }
    }
    if (nearestLeft && nearestLeft.maxPos < leftPos) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_BRACKET_LEFT_ANCHOR_INVERSION' });
      continue;
    }
    if (nearestRight && nearestRight.minPos > rightPos) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_BRACKET_RIGHT_ANCHOR_INVERSION' });
      continue;
    }
    if (leftPos >= rightPos) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_INVERTED_OR_EMPTY_BRACKET' });
      continue;
    }
    const inBracket = matches.filter(t => t.index > leftPos && t.index < rightPos);
    if (inBracket.length !== 1) {
      rejected.push({ arPos: r.arPos, reason: `DEFERRED_BRACKET_AMBIGUOUS(${inBracket.length})` });
      continue;
    }
    const tok = inBracket[0];
    let inInversionZone = false;
    for (let i = 0; i < cleanAnchors.length && !inInversionZone; i++) {
      for (let j = i + 1; j < cleanAnchors.length; j++) {
        const a = cleanAnchors[i], b = cleanAnchors[j];
        if (a.minPos > b.maxPos && tok.index >= b.minPos && tok.index <= a.maxPos) {
          inInversionZone = true;
          break;
        }
      }
    }
    if (inInversionZone) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_BRACKET_IN_INVERSION_ZONE' });
      continue;
    }
    if (tok.index === r.origPos) continue;
    if (allOccupied.has(tok.index)) {
      rejected.push({ arPos: r.arPos, reason: 'DEFERRED_BRACKET_TARGET_OCCUPIED' });
      continue;
    }
    const g = checkV120ContextualGuards(r, tok, lang, vk, witnessIdx);
    if (!g.ok) {
      rejected.push({ arPos: r.arPos, reason: g.reason });
      continue;
    }
    rawCands.push({ row: r, tok, targetPos: tok.index, delta: tok.index - r.origPos, witnessCount: g.witnessCount, leftPos, rightPos });
  }

  // Reject any competing target claims or internal crossings among Track 2 candidates in same verse
  const targetCounts = new Map();
  for (const c of rawCands) targetCounts.set(c.targetPos, (targetCounts.get(c.targetPos) || 0) + 1);
  const moves = [];
  for (const c of rawCands) {
    if (targetCounts.get(c.targetPos) > 1) {
      rejected.push({ arPos: c.row.arPos, reason: 'DEFERRED_TRACK2_COMPETING_TARGET' });
      continue;
    }
    let crosses = false;
    for (const o of rawCands) {
      if (o.row.id === c.row.id) continue;
      if ((o.row.arPos < c.row.arPos && o.targetPos >= c.targetPos) || (o.row.arPos > c.row.arPos && o.targetPos <= c.targetPos)) {
        crosses = true; break;
      }
    }
    if (crosses) {
      rejected.push({ arPos: c.row.arPos, reason: 'DEFERRED_TRACK2_INTERNAL_CROSSING' });
      continue;
    }
    moves.push({
      track: 'track2_bracketed_repeated',
      vk, lang, id: c.row.id, arPos: c.row.arPos, arWord: c.row.arWord,
      strongsId: c.row.strongsId, origSurface: c.row.origSurface, origMorph: c.row.origMorph,
      wmsPrimaryId: c.row.wms[0].id,
      fromPos: c.row.origPos, toPos: c.targetPos, delta: c.delta,
      fromLocator: c.row.locator, toLocator: mkLoc(c.targetPos),
      witnessCount: c.witnessCount,
      bracket: { leftPos: c.leftPos, rightPos: c.rightPos === Infinity ? null : c.rightPos },
      before: { orig_word_position: c.row.origPos, verified_locator: c.row.locator },
      after: { orig_word_position: c.targetPos, verified_locator: mkLoc(c.targetPos) }
    });
  }

  return { moves, rejected, reason: moves.length > 0 ? 'ACCEPTED' : 'NONE' };
}

/**
 * Dedicated atomic applier for Track 1 Closed Verse Sets:
 * Updates ALL members of a verse closed set (word_mappings + primary word_mapping_strongs)
 * inside ONE `BEGIN IMMEDIATE ... COMMIT` transaction per verse, with `.bail on` + `CHECK(ok = 1)`
 * pre-COMMIT verification of ALL locks (`strongs_id`, `orig_surface`, `orig_morphology`, old pos & locator)
 * and `word_mapping_strongs` primary row. Also validates set completeness (`recs.length === verseSetSize`).
 */
function applyVerseClosedSetAtomically(dbPath, diffRecords, sqlitePath) {
  if (!diffRecords || diffRecords.length === 0) return { setsApplied: 0, rowsApplied: 0, sqlChanges: 0 };

  const bySet = new Map();
  for (const r of diffRecords) {
    if (!r.verseSetId || !r.id || !r.wmsPrimaryId || !r.locks || !r.before || !r.after) {
      throw new Error(`INVALID_CLOSED_SET_RECORD(${r && r.id})`);
    }
    if (!r.locks.strongs_id || !r.locks.orig_surface || !r.locks.orig_morphology) {
      throw new Error(`MISSING_CLOSED_SET_LOCKS(${r.id})`);
    }
    if (r.before.orig_word_position === r.after.orig_word_position) {
      throw new Error(`ZERO_SHIFT_CLOSED_SET_RECORD(${r.id})`);
    }
    if (!bySet.has(r.verseSetId)) bySet.set(r.verseSetId, []);
    bySet.get(r.verseSetId).push(r);
  }

  for (const [setId, members] of bySet.entries()) {
    const expSize = members[0].verseSetSize;
    if (!expSize || members.length !== expSize || members.some(m => m.verseSetSize !== expSize)) {
      throw new Error(`INCOMPLETE_CLOSED_SET(${setId}): expected ${expSize}, got ${members.length}`);
    }
    const ids = new Set(members.map(m => m.id));
    const targets = new Set(members.map(m => m.after.orig_word_position));
    if (ids.size !== members.length || targets.size !== members.length) {
      throw new Error(`NON_BIJECTIVE_CLOSED_SET(${setId})`);
    }
  }

  const stmts = [
    '.bail on',
    'CREATE TEMP TABLE IF NOT EXISTS _v127_set_guard (ok INTEGER CHECK (ok = 1));'
  ];

  let totalChanges = 0;
  for (const [, members] of bySet.entries()) {
    stmts.push('BEGIN IMMEDIATE;');
    for (const m of members) {
      stmts.push(
        `UPDATE word_mappings SET orig_word_position=${m.after.orig_word_position}, verified_locator=${sqlVal(m.after.verified_locator)} ` +
        `WHERE id=${sqlVal(m.id)} AND strongs_id=${sqlVal(m.locks.strongs_id)} ` +
        `AND orig_surface=${sqlVal(m.locks.orig_surface)} AND orig_morphology=${sqlVal(m.locks.orig_morphology)} ` +
        `AND orig_word_position=${m.before.orig_word_position} AND verified_locator=${sqlVal(m.before.verified_locator)};`
      );
      stmts.push(`INSERT INTO _v127_set_guard(ok) SELECT CASE WHEN changes() = 1 THEN 1 ELSE 0 END;`);
      stmts.push(
        `UPDATE word_mapping_strongs SET orig_word_position=${m.after.orig_word_position} ` +
        `WHERE rowid=${m.wmsPrimaryId} AND mapping_id=${sqlVal(m.id)} ` +
        `AND strongs_id=${sqlVal(m.locks.strongs_id)} AND link_role='primary' ` +
        `AND orig_word_position=${m.before.orig_word_position};`
      );
      stmts.push(`INSERT INTO _v127_set_guard(ok) SELECT CASE WHEN changes() = 1 THEN 1 ELSE 0 END;`);
      totalChanges += 2;
    }
    stmts.push('COMMIT;');
  }

  execFileSync(sqlitePath, [dbPath], {
    input: stmts.join('\n') + '\n',
    encoding: 'utf8',
    maxBuffer: 200 * 1024 * 1024
  });

  return { setsApplied: bySet.size, rowsApplied: diffRecords.length, sqlChanges: totalChanges };
}

function runIsolatedV127() {
  const t0 = Date.now();
  const sqlitePath = getSqlitePath(ROOT);
  const srcDb = path.join(ROOT, 'scratch/v406_approved_backup.db');
  const statusTsv = path.join(ROOT, 'scratch/v1_26_union_status.tsv');

  const srcSha = sha256File(srcDb);
  if (srcSha !== EXPECTED_V406_SHA) {
    throw new Error(`APPROVED_V406_SHA_MISMATCH: got ${srcSha}, expected ${EXPECTED_V406_SHA}`);
  }
  console.log(`Verified untouched v406 backup DB SHA-256: ${srcSha}`);

  const { oshbByBook, sblByBook } = loadAllSources();
  const protectedSet = loadProtectedAdjudicatedVerses();
  const baselineProtFp = computeProtectedRegistryFingerprint(srcDb, protectedSet);

  const statusMap = new Map();
  for (const line of fs.readFileSync(statusTsv, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    const [id, , , overall, lex, surf, morph, loc] = line.split('\t');
    statusMap.set(id, {
      overall: overall === '1',
      lexical: lex === '1', lemmaSurface: surf === '1', morphology: morph === '1', sourceLocator: loc === '1',
      lex: lex === '1', surf: surf === '1', morph: morph === '1', loc: loc === '1'
    });
  }

  // Build FROZEN v406 outside-verse clean witness index (never expanded from trial results!)
  const witnessIdx = buildOutsideVerseCleanWitnessIndex(srcDb, statusMap, sqlitePath, ROOT);

  const tmpWms = path.join(ROOT, 'scratch/tmp_v127_wms.txt');
  execFileSync(sqlitePath, [srcDb], {
    input: `.output ${tmpWms.replace(/\\/g, '/')}\nSELECT rowid, mapping_id, strongs_id, COALESCE(link_role,''), COALESCE(link_order,''), COALESCE(orig_word_position,''), COALESCE(orig_component,''), COALESCE(orig_morphology,''), COALESCE(morph_source,'') FROM word_mapping_strongs ORDER BY mapping_id, link_order ASC;\n.quit\n`,
    encoding: 'utf8'
  });
  const wmsByMapping = new Map();
  for (const line of fs.readFileSync(tmpWms, 'utf8').replace(/\r/g, '').split('\n')) {
    if (!line) continue;
    const [id, mId, strongsId, role, orderStr, posStr, origComp, origMorph, morphSrc] = line.split('|');
    if (!wmsByMapping.has(mId)) wmsByMapping.set(mId, []);
    wmsByMapping.get(mId).push({
      id: parseInt(id, 10), strongsId, role,
      order: orderStr ? parseInt(orderStr, 10) : null,
      origPos: posStr ? parseInt(posStr, 10) : null,
      origComponent: origComp || '', origMorph: origMorph || '', morphSource: morphSrc || ''
    });
  }
  try { fs.unlinkSync(tmpWms); } catch (_) {}

  const tmpWm = path.join(ROOT, 'scratch/tmp_v127_wm.txt');
  execFileSync(sqlitePath, [srcDb], {
    input: `.output ${tmpWm.replace(/\\/g, '/')}\nSELECT vr.book_id, vr.chapter_num, vr.verse_num, wm.id, wm.ar_word_position, wm.ar_word, COALESCE(wm.strongs_id,''), COALESCE(wm.orig_word,''), COALESCE(wm.orig_surface,''), COALESCE(wm.orig_word_lang,''), COALESCE(wm.morph_pos,''), COALESCE(wm.orig_morphology,''), COALESCE(wm.orig_word_position,''), COALESCE(wm.verified_locator,''), COALESCE(wm.morph_source,''), COALESCE(wm.relation_type,''), COALESCE(wm.verified_source,'') FROM verses vr JOIN word_mappings wm ON wm.verse_id = vr.id ORDER BY vr.book_id, vr.chapter_num, vr.verse_num, wm.ar_word_position;\n.quit\n`,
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
      id: p[3], book, ch, vs, arPos: parseInt(p[4], 10), arWord: p[5], strongsId: p[6],
      origWord: p[7], origSurface: p[8], origWordLang: p[9], morphPos: p[10], origMorph: p[11],
      origPos: p[12] ? parseInt(p[12], 10) : null, locator: p[13], morphSource: p[14],
      relType: p[15], verifiedSource: p[16],
      wms: wmsByMapping.get(p[3]) || [],
      st: statusMap.get(p[3])
    });
  }
  try { fs.unlinkSync(tmpWm); } catch (_) {}

  const track1Recs = [];
  const track2Recs = [];
  const track3Recs = [];
  const track3SubCounts = {};

  // Pass 1: Track 1 (Content Closed Sets) & Track 2 (Bracketed Repeated) on untouched v406
  const t1t2UsedRowIds = new Set();
  for (const [vk, vObj] of rowsByVerse.entries()) {
    const { book, ch, vs, rows } = vObj;
    const lang = book >= 40 ? 'greek' : (isBiblicalAramaicVerse(book, ch, vs) ? 'aramaic' : 'hebrew');
    const isGreek = lang === 'greek';
    const [bhsCh, bhsVs] = isGreek ? [ch, vs] : getBhsChapterVerse(book, ch, vs);
    const tokens = isGreek
      ? (sblByBook[book].get(`${ch}:${vs}`) || [])
      : (oshbByBook[book].get(`${OT_BOOK_MAP[book]}.${bhsCh}.${bhsVs}`) || []);
    const isProtected = protectedSet.has(vk);
    if (isProtected || !tokens.length) continue;

    const res1 = evaluateVerseTrack1ContentClosedSets({ book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx });
    const t1Ids = new Set(res1.moves.map(m => m.id));
    const t1Targets = new Set(res1.moves.map(m => m.toPos));
    for (const m of res1.moves) { track1Recs.push(m); t1t2UsedRowIds.add(m.id); }

    const res2 = evaluateVerseTrack2BracketedRepeated({ book, ch, vs, bhsCh, bhsVs, lang, tokens, rows, isProtected, witnessIdx, excludeRowIds: t1Ids });
    const t2Moves = res2.moves.filter(m => !t1Targets.has(m.toPos));
    for (const m of t2Moves) { track2Recs.push(m); t1t2UsedRowIds.add(m.id); }
  }

  // Apply Track 1 alone, Track 2 alone, AND Track 1+2 combined to isolated DBs
  const dbT1 = path.join(ROOT, 'scratch/isolated_v1_27_track1.db');
  const dbT2 = path.join(ROOT, 'scratch/isolated_v1_27_track2.db');
  const dbT12 = path.join(ROOT, 'scratch/isolated_v1_27_t1_t2.db');
  const dbUn = path.join(ROOT, 'scratch/isolated_v1_27_union.db');
  for (const d of [dbT1, dbT2, dbT12]) fs.copyFileSync(srcDb, d);

  applyVerseClosedSetAtomically(dbT1, track1Recs, sqlitePath);
  applySingletonMovesAtomically(dbT2, track2Recs, sqlitePath);

  applyVerseClosedSetAtomically(dbT12, track1Recs, sqlitePath);
  applySingletonMovesAtomically(dbT12, track2Recs, sqlitePath);

  // v1.27.1 Fix 2: Run the ACTUAL frozen 4-axis auditor on isolated_v1_27_t1_t2.db so Track 3
  // uses ONLY REAL audited clean anchors (ZERO optimistic overall=true assumptions!).
  const t12StatusTsv = path.join(ROOT, 'scratch/v1_27_t1_t2_status.tsv');
  console.log('Running real frozen 4-axis auditor on isolated_v1_27_t1_t2.db for Track 3 real anchor status...');
  execFileSync(process.execPath, [path.join(ROOT, 'scripts/audit_full_66_books_readonly.cjs'), '--dump-status', t12StatusTsv], {
    cwd: ROOT,
    env: { ...process.env, AUDIT_DB_PATH: dbT12 },
    maxBuffer: 64 * 1024 * 1024
  });
  const t12StatusMap = new Map();
  for (const line of fs.readFileSync(t12StatusTsv, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    const [id, , , overall, lex, surf, morph, loc] = line.split('\t');
    t12StatusMap.set(id, {
      overall: overall === '1',
      lexical: lex === '1', lemmaSurface: surf === '1', morphology: morph === '1', sourceLocator: loc === '1',
      lex: lex === '1', surf: surf === '1', morph: morph === '1', loc: loc === '1'
    });
  }

  // Build post-(Track 1 + Track 2) verse state with REAL audited status from t12StatusMap
  const movedT12ById = new Map();
  const movedT12Verses = new Set();
  for (const m of [...track1Recs, ...track2Recs]) {
    movedT12ById.set(m.id, m);
    movedT12Verses.add(m.vk);
  }

  // Pass 2: Track 3 evaluated strictly on REAL audited post-(Track 1 + Track 2) status
  // (using FROZEN v406 witnessIdx, and ZERO optimistic status promotion between 3A and 3B!)
  for (const vk of movedT12Verses) {
    const vObj = rowsByVerse.get(vk);
    if (!vObj) continue;
    const { book, ch, vs, rows } = vObj;
    const lang = book >= 40 ? 'greek' : (isBiblicalAramaicVerse(book, ch, vs) ? 'aramaic' : 'hebrew');
    const isGreek = lang === 'greek';
    const [bhsCh, bhsVs] = isGreek ? [ch, vs] : getBhsChapterVerse(book, ch, vs);
    const tokens = isGreek
      ? (sblByBook[book].get(`${ch}:${vs}`) || [])
      : (oshbByBook[book].get(`${OT_BOOK_MAP[book]}.${bhsCh}.${bhsVs}`) || []);
    const isProtected = protectedSet.has(vk);
    if (isProtected || !tokens.length) continue;

    const realUpdatedRows = rows.map(r => {
      const m = movedT12ById.get(r.id);
      const realSt = t12StatusMap.get(r.id);
      if (!m) return { ...r, st: realSt };
      return {
        ...r,
        origPos: m.toPos,
        locator: m.toLocator,
        wms: r.wms.map(w => w.role === 'primary' ? { ...w, origPos: m.toPos } : w),
        st: realSt
      };
    });

    const usedIn3 = new Set(t1t2UsedRowIds);
    const targetsIn3 = new Set();

    // 3A: Newly unlocked Track 2 bracketed repeated exact-triples (strictly real audited anchors)
    const res3A = evaluateVerseTrack2BracketedRepeated({ book, ch, vs, bhsCh, bhsVs, lang, tokens, rows: realUpdatedRows, isProtected, witnessIdx, excludeRowIds: usedIn3 });
    for (const m of res3A.moves) {
      usedIn3.add(m.id);
      targetsIn3.add(m.toPos);
      track3SubCounts['3A_unlocked_bracketed_repeated'] = (track3SubCounts['3A_unlocked_bracketed_repeated'] || 0) + 1;
      track3Recs.push({ ...m, track: 'track3_unlocked_cascade', subTrack: '3A_unlocked_bracketed_repeated' });
    }

    // 3B: Newly unlocked v1.22 coupled components (1D) + v1.25.2/v1.26.1 positions (1A/1B/1C)
    //     evaluated strictly on realUpdatedRows (NO optimistic promotion of 3A rows!)
    const cg = evaluateVerseCoupledAtomicComponents({ book, ch, vs, bhsCh, bhsVs, lang, tokens, rows: realUpdatedRows, isProtected, witnessIdx });
    const t3DMoves = [];
    if (cg.moves && cg.moves.length > 0) {
      const byComp = new Map();
      for (const m of cg.moves) {
        if (!byComp.has(m.componentIndex)) byComp.set(m.componentIndex, []);
        byComp.get(m.componentIndex).push(m);
      }
      for (const [compIdx, members] of byComp.entries()) {
        if (members.length < 2) continue;
        if (members.some(m => usedIn3.has(m.id) || targetsIn3.has(m.toPos))) continue;
        for (const m of members) {
          usedIn3.add(m.id);
          targetsIn3.add(m.toPos);
          t3DMoves.push({ arPos: m.arPos, toPos: m.toPos });
          track3SubCounts['3B_unlocked_coupled_1D'] = (track3SubCounts['3B_unlocked_coupled_1D'] || 0) + 1;
          track3Recs.push({
            track: 'track3_unlocked_cascade',
            subTrack: '3B_unlocked_coupled_1D',
            componentId: `${vk}#3C${compIdx}`,
            componentIndex: compIdx,
            componentSize: members.length,
            vk, lang, id: m.id, arPos: m.arPos, arWord: m.arWord,
            strongsId: m.strongsId, origSurface: m.origSurface, origMorph: m.origMorph,
            wmsPrimaryId: m.wmsPrimaryId, delta: m.delta,
            witnessCount: m.outsideVerseCleanWitnessCount,
            before: { orig_word_position: m.fromPos, verified_locator: m.fromLocator },
            after: { orig_word_position: m.toPos, verified_locator: m.toLocator }
          });
        }
      }
    }

    const r125 = evaluateVerseV125Positions({ book, ch, vs, bhsCh, bhsVs, lang, tokens, rows: realUpdatedRows, isProtected, witnessIdx });
    const skipPairs = new Set();
    for (const m of r125.moves) {
      if (!m.pairId) continue;
      let bad = usedIn3.has(m.id) || targetsIn3.has(m.toPos);
      if (!bad) {
        for (const pm of t3DMoves) {
          if ((pm.arPos < m.arPos && pm.toPos >= m.toPos) || (pm.arPos > m.arPos && pm.toPos <= m.toPos)) { bad = true; break; }
        }
      }
      if (bad) skipPairs.add(m.pairId);
    }
    for (const m of r125.moves) {
      if (m.pairId && skipPairs.has(m.pairId)) continue;
      if (usedIn3.has(m.id) || targetsIn3.has(m.toPos)) continue;
      let bad = false;
      for (const pm of t3DMoves) {
        if ((pm.arPos < m.arPos && pm.toPos >= m.toPos) || (pm.arPos > m.arPos && pm.toPos <= m.toPos)) { bad = true; break; }
      }
      if (bad) continue;
      usedIn3.add(m.id);
      targetsIn3.add(m.toPos);
      const sub = `3B_unlocked_${m.subSlice}`;
      track3SubCounts[sub] = (track3SubCounts[sub] || 0) + 1;
      track3Recs.push({
        track: 'track3_unlocked_cascade',
        subTrack: sub,
        pairId: m.pairId || null,
        vk, lang, id: m.id, arPos: m.arPos, arWord: m.arWord,
        strongsId: m.strongsId, origSurface: m.origSurface, origMorph: m.origMorph,
        wmsPrimaryId: m.wmsPrimaryId, delta: m.delta, witnessCount: m.witnessCount,
        before: { orig_word_position: m.fromPos, verified_locator: m.fromLocator },
        after: { orig_word_position: m.toPos, verified_locator: m.toLocator }
      });
    }
  }

  // Assert strict 0 overlap across all 3 tracks
  const id1 = new Set(track1Recs.map(x => x.id));
  const id2 = new Set(track2Recs.map(x => x.id));
  const ov12 = track2Recs.filter(x => id1.has(x.id)).length;
  const ov13 = track3Recs.filter(x => id1.has(x.id)).length;
  const ov23 = track3Recs.filter(x => id2.has(x.id)).length;
  if (ov12 || ov13 || ov23) throw new Error(`TRACK_ID_OVERLAP: ${ov12},${ov13},${ov23}`);

  const unionRecs = [...track1Recs, ...track2Recs, ...track3Recs];

  const pT1 = path.join(ROOT, 'scripts/engine_v1_27_track1_content_closed_diff.jsonl');
  const pT2 = path.join(ROOT, 'scripts/engine_v1_27_track2_bracketed_repeated_diff.jsonl');
  const pT3 = path.join(ROOT, 'scripts/engine_v1_27_track3_unlocked_cascade_diff.jsonl');
  const pUn = path.join(ROOT, 'scripts/engine_v1_27_union_frozen_diff.jsonl');
  const writeJsonl = (p, arr) => fs.writeFileSync(p, arr.length ? arr.map(x => JSON.stringify(x)).join('\n') + '\n' : '', 'utf8');
  writeJsonl(pT1, track1Recs);
  writeJsonl(pT2, track2Recs);
  writeJsonl(pT3, track3Recs);
  writeJsonl(pUn, unionRecs);

  const applyTrack3To = (targetDb) => {
    const t3Sing = track3Recs.filter(x => !x.pairId && !x.componentId);
    const t3Pairs = new Map();
    for (const x of track3Recs.filter(x => x.pairId)) {
      if (!t3Pairs.has(x.pairId)) t3Pairs.set(x.pairId, []);
      t3Pairs.get(x.pairId).push(x);
    }
    const t3Comps = track3Recs.filter(x => x.componentId).map(m => ({
      vk: m.vk, componentIndex: m.componentIndex, componentSize: m.componentSize,
      id: m.id, wmsPrimaryId: m.wmsPrimaryId, before: m.before, after: m.after
    }));
    if (t3Sing.length) applySingletonMovesAtomically(targetDb, t3Sing, sqlitePath);
    if (t3Pairs.size) applyAdjacentSwapPairsAtomically(targetDb, t3Pairs, sqlitePath);
    if (t3Comps.length) applyCoupledMovesAtomically(targetDb, t3Comps, sqlitePath);
  };

  // Copy isolated_v1_27_t1_t2.db -> isolated_v1_27_union.db and apply Track 3
  fs.copyFileSync(dbT12, dbUn);
  applyTrack3To(dbUn);

  const fpT1 = verifyProtectedFingerprintsEqual(baselineProtFp, computeProtectedRegistryFingerprint(dbT1, protectedSet), 'v1.27_track1');
  const fpT2 = verifyProtectedFingerprintsEqual(baselineProtFp, computeProtectedRegistryFingerprint(dbT2, protectedSet), 'v1.27_track2');
  const fpUn = verifyProtectedFingerprintsEqual(baselineProtFp, computeProtectedRegistryFingerprint(dbUn, protectedSet), 'v1.27_union');
  if (sha256File(srcDb) !== EXPECTED_V406_SHA) throw new Error('v406 backup mutated!');

  const countByLang = (arr) => {
    const out = { hebrew: 0, aramaic: 0, greek: 0 };
    for (const x of arr) out[x.lang] = (out[x.lang] || 0) + 1;
    return out;
  };

  const summary = {
    engine: 'Engine v1.27.3',
    baselineDbSha256: srcSha,
    elapsedMs: Date.now() - t0,
    tracks: {
      track1_content_closed_sets: {
        rows: track1Recs.length,
        verses: new Set(track1Recs.map(x => x.vk)).size,
        byLang: countByLang(track1Recs),
        diffPath: 'scripts/engine_v1_27_track1_content_closed_diff.jsonl',
        diffSha256: sha256File(pT1),
        isolatedDbSha256: sha256File(dbT1),
        protectedIdentical: fpT1.identical
      },
      track2_bracketed_repeated: {
        rows: track2Recs.length,
        verses: new Set(track2Recs.map(x => x.vk)).size,
        byLang: countByLang(track2Recs),
        diffPath: 'scripts/engine_v1_27_track2_bracketed_repeated_diff.jsonl',
        diffSha256: sha256File(pT2),
        isolatedDbSha256: sha256File(dbT2),
        protectedIdentical: fpT2.identical
      },
      track3_unlocked_cascade: {
        rows: track3Recs.length,
        verses: new Set(track3Recs.map(x => x.vk)).size,
        subTracks: track3SubCounts,
        byLang: countByLang(track3Recs),
        diffPath: 'scripts/engine_v1_27_track3_unlocked_cascade_diff.jsonl',
        diffSha256: sha256File(pT3)
      },
      union_all_three: {
        rows: unionRecs.length,
        verses: new Set(unionRecs.map(x => x.vk)).size,
        byLang: countByLang(unionRecs),
        overlapBetweenTracks: { t1_t2: ov12, t1_t3: ov13, t2_t3: ov23 },
        diffPath: 'scripts/engine_v1_27_union_frozen_diff.jsonl',
        diffSha256: sha256File(pUn),
        isolatedDbSha256: sha256File(dbUn),
        protectedIdentical: fpUn.identical,
        protectedWordMappingsSha256: fpUn.wordMappingsSha256,
        protectedWordMappingStrongsSha256: fpUn.wordMappingStrongsSha256
      }
    }
  };

  fs.writeFileSync(path.join(ROOT, 'scripts/engine_v1_27_summary.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8');

  console.log('\n=== ENGINE v1.27 HIGH-IMPACT 3-TRACK FROZEN DIFFS & ISOLATED DBs ===');
  console.log(`Track 1 (Content Closed) : ${track1Recs.length} rows / ${summary.tracks.track1_content_closed_sets.verses} verses | lang=${JSON.stringify(summary.tracks.track1_content_closed_sets.byLang)}`);
  console.log(`Track 2 (Bracketed Rep)  : ${track2Recs.length} rows / ${summary.tracks.track2_bracketed_repeated.verses} verses | lang=${JSON.stringify(summary.tracks.track2_bracketed_repeated.byLang)}`);
  console.log(`Track 3 (Unlocked Casc)  : ${track3Recs.length} rows / ${summary.tracks.track3_unlocked_cascade.verses} verses | sub=${JSON.stringify(track3SubCounts)} | lang=${JSON.stringify(summary.tracks.track3_unlocked_cascade.byLang)}`);
  console.log(`Union (1+2+3)            : ${unionRecs.length} rows / ${summary.tracks.union_all_three.verses} verses | SHA=${summary.tracks.union_all_three.diffSha256.slice(0, 12)}...`);
  console.log(`Protected FPs            : identical=${fpUn.identical} (${fpUn.wordMappingsSha256.slice(0, 12)}... / ${fpUn.wordMappingStrongsSha256.slice(0, 12)}...)`);
  console.log(`Elapsed                  : ${summary.elapsedMs}ms`);
}

module.exports = {
  isContentWordMorph,
  evaluateVerseTrack1ContentClosedSets,
  evaluateVerseTrack2BracketedRepeated,
  applyVerseClosedSetAtomically
};

if (require.main === module) {
  runIsolatedV127();
}
