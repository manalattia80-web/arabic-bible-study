/**
 * scripts/engine_v1_18_remaining_248984_inventory.cjs
 *
 * Read-only high-resolution inventory of ALL remaining alerted records on v398
 * (scratch/v398_approved_backup.db) to identify and rank the largest, safest
 * general recurring patterns across Hebrew, Aramaic, and Greek.
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const {
  loadAllSources,
  OT_BOOK_MAP,
  TR_BOOK_OSIS_MAP,
  getBhsChapterVerse,
  isBiblicalAramaicVerse,
  verifyHebrewStrongsAgainstLemma,
  greekStrongsMatchesLemma,
  findOshbCompoundSpanAt
} = require('./full_66_books_audit_helpers.cjs');
const { getSqlitePath } = require('./engine_v1_11_atomic_closed_pair_swap.cjs');
const { loadProtectedAdjudicatedVerses } = require('./protected_adjudicated_registry.cjs');

const ROOT = path.resolve(__dirname, '..');
const V398_DB = path.join(ROOT, 'scratch/v398_approved_backup.db');
const AUDITOR = path.join(ROOT, 'scripts/audit_full_66_books_readonly.cjs');
const STATUS_DUMP = path.join(ROOT, 'scratch/v398_status_for_v18_inv.tsv');
const REPORT_PATH = path.join(ROOT, 'scripts/engine_v1_18_remaining_248984_inventory_report.json');
const sqlitePath = getSqlitePath(ROOT);

function queryToFile(sql, outPath) {
  const sf = outPath + '.sql';
  fs.writeFileSync(sf, `.mode list\n.separator "|"\n.output ${outPath.replace(/\\/g, '/')}\n${sql}\n.output stdout\n`, 'utf8');
  try {
    execFileSync(sqlitePath, [V398_DB], { input: `.read ${sf.replace(/\\/g, '/')}\n`, maxBuffer: 64 * 1024 * 1024 });
    return fs.readFileSync(outPath, 'utf8');
  } finally {
    try { fs.unlinkSync(sf); } catch (_) {}
    try { fs.unlinkSync(outPath); } catch (_) {}
  }
}

console.log('Running frozen 4-axis auditor on v398 to obtain exact baseline & defect taxonomy...');
const auditOut = execFileSync(process.execPath, [AUDITOR, '--dump-status', STATUS_DUMP], {
  env: { ...process.env, AUDIT_DB_PATH: V398_DB },
  maxBuffer: 64 * 1024 * 1024
}).toString('utf8');

const statusMap = new Map();
for (const l of fs.readFileSync(STATUS_DUMP, 'utf8').split('\n')) {
  if (!l.trim()) continue;
  const [id, , , overall, lex, surf, morph, loc] = l.split('\t');
  statusMap.set(id, {
    overall: overall === '1', lexical: lex === '1', lemmaSurface: surf === '1', morphology: morph === '1', sourceLocator: loc === '1'
  });
}
try { fs.unlinkSync(STATUS_DUMP); } catch (_) {}

const { oshbByBook, sblByBook, trByOsis } = loadAllSources();
const protectedSet = loadProtectedAdjudicatedVerses();

const wmRaw = queryToFile(`
  SELECT vr.book_id, vr.chapter_num, vr.verse_num, wm.id, wm.ar_word_position, wm.ar_word,
         COALESCE(wm.strongs_id,''), COALESCE(wm.orig_word_position,''), COALESCE(wm.verified_locator,''),
         COALESCE(wm.orig_surface,''), COALESCE(wm.orig_morphology,''), COALESCE(wm.morph_pos,''),
         COALESCE(wm.morph_case,''), COALESCE(wm.morph_source,''), COALESCE(wm.relation_type,''),
         COALESCE(wm.orig_word_lang,'')
  FROM verses vr
  JOIN word_mappings wm ON wm.verse_id = vr.id
  ORDER BY vr.book_id, vr.chapter_num, vr.verse_num, wm.ar_word_position;
`, path.join(ROOT, 'scratch/tmp_v18_inv_wm.txt'));

const versesMap = new Map();
for (const l of wmRaw.split('\n')) {
  if (!l) continue;
  const p = l.split('|');
  const b = parseInt(p[0], 10), ch = parseInt(p[1], 10), vs = parseInt(p[2], 10);
  const vk = `${b}:${ch}:${vs}`;
  if (!versesMap.has(vk)) versesMap.set(vk, { book: b, ch, vs, rows: [] });
  versesMap.get(vk).rows.push({
    id: p[3], arPos: parseInt(p[4], 10), arWord: p[5],
    strongsId: p[6] || null, origPos: p[7] ? parseInt(p[7], 10) : null,
    locator: p[8] || null, origSurface: p[9] || null, origMorph: p[10] || null,
    morphPos: p[11] || null, morphCase: p[12] || null, morphSource: p[13] || null,
    relType: p[14] || null, origLang: p[15] || null,
    st: statusMap.get(p[3])
  });
}

// High-resolution bucket counters
const buckets = {
  // Group 1: Already lexically & locationally verified (lexical=1 && sourceLocator=1)
  G1_VERIFIED_LINK_MORPH_OR_SURFACE_ONLY: { hebrew: 0, aramaic: 0, greek: 0, samples: [] },
  // Group 2: Lexically verified (lexical=1) but sourceLocator=0 (format/versification/missing locator or duplicate collision)
  G2_LEXICAL_PASS_LOCATOR_FAIL: { hebrew: 0, aramaic: 0, greek: 0, samples: [] },
  // Group 3: Displaced unique-in-verse Strong's (lexical=0, strongs occurs ONCE in source & ONCE in verse, target wTarget is FREE!)
  G3_DISPLACED_UNIQUE_FREE_TARGET: { hebrew: 0, aramaic: 0, greek: 0, samples: [] },
  // Group 4: Displaced unique-in-verse Strong's, target wTarget is OCCUPIED by another alerted row (shift/swap candidate)
  G4_DISPLACED_UNIQUE_OCCUPIED_BY_ALERTED: { hebrew: 0, aramaic: 0, greek: 0, samples: [] },
  // Group 5: Displaced Strong's occurs >= 2 times in source (needs disambiguation/bracketing)
  G5_DISPLACED_REPEATED_IN_SOURCE: { hebrew: 0, aramaic: 0, greek: 0, samples: [] },
  // Group 6: Strong's ID NOT present in verse's source tokens at all (wrong Strong's / translation / prefix mismatch)
  G6_STRONGS_ABSENT_FROM_SOURCE_VERSE: { hebrew: 0, aramaic: 0, greek: 0, samples: [] },
  // Group 7: Missing strongs_id (non-syntactic)
  G7_MISSING_STRONGS_NON_SYNTACTIC: { hebrew: 0, aramaic: 0, greek: 0, samples: [] },
  // Group 8: AR_SYNTACTIC alerted rows
  G8_AR_SYNTACTIC_ALERTED: { hebrew: 0, aramaic: 0, greek: 0, samples: [] },
  // Group 9: Protected 92 verses alerted
  G9_PROTECTED_VERSES: { hebrew: 0, aramaic: 0, greek: 0, samples: [] }
};

const addB = (key, lang, sampleObj) => {
  buckets[key][lang]++;
  if (buckets[key].samples.length < 8) buckets[key].samples.push(sampleObj);
};

// Sub-breakdown of G1 (lexical=1 && sourceLocator=1) by failing axes
const g1Sub = { morphOnly: 0, surfOnly: 0, bothMorphAndSurf: 0, byLang: { hebrew: 0, aramaic: 0, greek: 0 } };
// Sub-breakdown of G2 (lexical=1 && sourceLocator=0)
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

  // Track occupied source positions and Arabic strongs counts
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
    if (isProt) { addB('G9_PROTECTED_VERSES', lang, { ref: `${bk} ${ch}:${vs} #${r.arPos}`, arWord: r.arWord }); continue; }

    const isSynt = r.morphPos === 'syntactic_ar' || (r.locator && r.locator.startsWith('AR_SYNTACTIC'));
    if (isSynt) {
      addB('G8_AR_SYNTACTIC_ALERTED', lang, { ref: `${bk} ${ch}:${vs} #${r.arPos}`, arWord: r.arWord, loc: r.locator });
      continue;
    }
    if (!r.strongsId) {
      addB('G7_MISSING_STRONGS_NON_SYNTACTIC', lang, { ref: `${bk} ${ch}:${vs} #${r.arPos}`, arWord: r.arWord, origPos: r.origPos });
      continue;
    }

    if (r.st.lexical && r.st.sourceLocator) {
      g1Sub.byLang[lang]++;
      if (!r.st.morphology && r.st.lemmaSurface) g1Sub.morphOnly++;
      else if (r.st.morphology && !r.st.lemmaSurface) g1Sub.surfOnly++;
      else g1Sub.bothMorphAndSurf++;
      addB('G1_VERIFIED_LINK_MORPH_OR_SURFACE_ONLY', lang, {
        ref: `${bk} ${ch}:${vs} #${r.arPos}`, arWord: r.arWord, strongsId: r.strongsId, origPos: r.origPos,
        origMorph: r.origMorph, morphCase: r.morphCase, surfOk: r.st.lemmaSurface, morphOk: r.st.morphology
      });
      continue;
    }

    if (r.st.lexical && !r.st.sourceLocator) {
      if (!r.locator || !/^(OSHB|SBLGNT|TR):B\d+\.C\d+\.V\d+\.w\d+/.test(r.locator)) g2Sub.badOrMissingLocator++;
      else if ((occByPos.get(r.origPos) || []).length > 1) g2Sub.duplicateCollision++;
      else g2Sub.wmsSyncOnly++;
      addB('G2_LEXICAL_PASS_LOCATOR_FAIL', lang, {
        ref: `${bk} ${ch}:${vs} #${r.arPos}`, arWord: r.arWord, strongsId: r.strongsId, origPos: r.origPos, loc: r.locator
      });
      continue;
    }

    // lexical = 0: check where strongsId matches in source tokens
    if (!tokens || tokens.length === 0) {
      addB('G6_STRONGS_ABSENT_FROM_SOURCE_VERSE', lang, { ref: `${bk} ${ch}:${vs} #${r.arPos}`, arWord: r.arWord, strongsId: r.strongsId });
      continue;
    }

    const matchingToks = [];
    for (const t of tokens) {
      if (lang === 'greek') {
        if (t.lemma && greekStrongsMatchesLemma(r.strongsId, t.lemma)) matchingToks.push(t);
      } else {
        if (t.lemma && !findOshbCompoundSpanAt(tokens, t.index) && verifyHebrewStrongsAgainstLemma(r.strongsId, t.lemma, r.origMorph || t.morph)) {
          matchingToks.push(t);
        }
      }
    }

    if (matchingToks.length === 0) {
      addB('G6_STRONGS_ABSENT_FROM_SOURCE_VERSE', lang, { ref: `${bk} ${ch}:${vs} #${r.arPos}`, arWord: r.arWord, strongsId: r.strongsId, origPos: r.origPos });
    } else if (matchingToks.length === 1 && arStrongsCnt.get(r.strongsId) === 1) {
      const targetIdx = matchingToks[0].index;
      const occupants = occByPos.get(targetIdx) || [];
      if (occupants.length === 0) {
        addB('G3_DISPLACED_UNIQUE_FREE_TARGET', lang, {
          ref: `${bk} ${ch}:${vs} #${r.arPos}`, arWord: r.arWord, strongsId: r.strongsId, fromPos: r.origPos, toPos: targetIdx
        });
      } else {
        addB('G4_DISPLACED_UNIQUE_OCCUPIED_BY_ALERTED', lang, {
          ref: `${bk} ${ch}:${vs} #${r.arPos}`, arWord: r.arWord, strongsId: r.strongsId, fromPos: r.origPos, toPos: targetIdx,
          occ: occupants.map(o => `#${o.arPos}:${o.arWord}(clean=${o.st?.overall})`)
        });
      }
    } else {
      addB('G5_DISPLACED_REPEATED_IN_SOURCE', lang, {
        ref: `${bk} ${ch}:${vs} #${r.arPos}`, arWord: r.arWord, strongsId: r.strongsId, srcOcc: matchingToks.length, arOcc: arStrongsCnt.get(r.strongsId)
      });
    }
  }
}

const summary = {};
for (const [k, v] of Object.entries(buckets)) {
  summary[k] = {
    total: v.hebrew + v.aramaic + v.greek,
    hebrew: v.hebrew, aramaic: v.aramaic, greek: v.greek,
    samples: v.samples.slice(0, 4)
  };
}

fs.writeFileSync(REPORT_PATH, JSON.stringify({
  generatedAt: new Date().toISOString(),
  baseDb: 'v398 (4a37350711847037bd576f5114f8c3d586862adf7ca7c2a29f24c5bbdda756cf)',
  totalAlerted,
  g1Sub,
  g2Sub,
  buckets: summary
}, null, 2), 'utf8');

console.log('\n=== v398 REMAINING 248,984 ALERTS BREAKDOWN ===');
console.log(`Total Alerted: ${totalAlerted}`);
for (const [k, v] of Object.entries(summary)) {
  console.log(`  ${k}: ${v.total} (heb=${v.hebrew}, ara=${v.aramaic}, grk=${v.greek})`);
}
console.log('G1 sub:', JSON.stringify(g1Sub));
console.log('G2 sub:', JSON.stringify(g2Sub));
