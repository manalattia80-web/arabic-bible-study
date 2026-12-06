/**
 * scripts/engine_v1_14_readonly_inventory.cjs
 *
 * Read-only inventory on approved v395 DB (71daf815...):
 *   1. Breaks down all 7,646 verified-link alerted records (lexical=1 & sourceLocator=1)
 *      by language, failure mode, uniqueness in verse, and exact defect subclass.
 *   2. Identifies the highest-impact, highest-precision single general pattern for Engine v1.14.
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
  deriveCanonicalMorphFields,
  greekStrongsMatchesLemma
} = require('./full_66_books_audit_helpers.cjs');
const { loadStrongsLexicon } = require('./whole_verse_general_repair_engine.cjs');
const { getSqlitePath, oshbHeadMatchesStrongs } = require('./engine_v1_11_atomic_closed_pair_swap.cjs');
const { loadProtectedAdjudicatedVerses } = require('./protected_adjudicated_registry.cjs');

const ROOT = path.resolve(__dirname, '..');
const DB_PATH = path.join(ROOT, 'mobile/assets/bible_study.db');
const STATUS_TSV = path.join(ROOT, 'scratch/status_434351_v395_baseline.tsv');
const OUT_PATH = path.join(ROOT, 'scripts/engine_v1_14_v395_inventory.json');

function main() {
  const dbSha = crypto.createHash('sha256').update(fs.readFileSync(DB_PATH)).digest('hex');
  const status = new Map();
  const byLangSub = { hebrew: { morphOnly: 0, surfOnly: 0, both: 0 }, aramaic: { morphOnly: 0, surfOnly: 0, both: 0 }, greek: { morphOnly: 0, surfOnly: 0, both: 0 } };
  for (const l of fs.readFileSync(STATUS_TSV, 'utf8').trim().split(/\r?\n/)) {
    const f = l.split('\t');
    const b = Number(f[1].split(':')[0]);
    const lang = b >= 40 ? 'greek' : (b === 15 || b === 27 ? 'aramaic' : 'hebrew');
    const ov = f[3] === '1', lex = f[4] === '1', surf = f[5] === '1', morph = f[6] === '1', loc = f[7] === '1';
    status.set(f[0], { ov, lex, surf, morph, loc });
    if (!ov && lex && loc) {
      if (surf && !morph) byLangSub[lang].morphOnly++;
      else if (!surf && morph) byLangSub[lang].surfOnly++;
      else if (!surf && !morph) byLangSub[lang].both++;
    }
  }

  const sources = loadAllSources();
  const lexicon = loadStrongsLexicon(DB_PATH);
  const prot = loadProtectedAdjudicatedVerses();
  const sq = getSqlitePath(ROOT);

  const raw = execFileSync(sq, ['-separator', '\t', DB_PATH, `
    SELECT vr.book_id, vr.chapter_num, vr.verse_num, wm.id, wm.ar_word_position, wm.ar_word,
           COALESCE(wm.strongs_id,''), COALESCE(wm.orig_word_position,''), COALESCE(wm.orig_word,''),
           COALESCE(wm.orig_surface,''), COALESCE(wm.orig_morphology,''), COALESCE(wm.morph_pos,''),
           COALESCE(wm.morph_case,''), COALESCE(wm.verified_locator,''), COALESCE(wm.verified_source,''),
           COALESCE(wm.morph_source,''), COALESCE(wm.relation_type,''), COALESCE(wm.grammar_notes,''),
           (SELECT COUNT(*) FROM word_mapping_strongs wms WHERE wms.mapping_id = wm.id) AS wms_cnt,
           (SELECT COUNT(*) FROM word_mapping_strongs wms WHERE wms.mapping_id = wm.id AND wms.link_role = 'primary') AS prim_cnt
    FROM word_mappings wm
    JOIN verses vr ON vr.id = wm.verse_id
    ORDER BY vr.book_id, vr.chapter_num, vr.verse_num, wm.ar_word_position;
  `], { maxBuffer: 256 * 1024 * 1024, encoding: 'utf8' });

  const byV = new Map();
  for (const l of raw.trim().split(/\r?\n/)) {
    if (!l) continue;
    const p = l.split('\t');
    const vk = `${p[0]}:${p[1]}:${p[2]}`;
    if (!byV.has(vk)) byV.set(vk, []);
    byV.get(vk).push({
      b: +p[0], c: +p[1], v: +p[2], id: p[3], arPos: +p[4], arWord: p[5],
      sid: p[6], origPos: p[7] ? +p[7] : null, origWord: p[8], origSurface: p[9],
      origMorph: p[10], morphPos: p[11], morphCase: p[12], loc: p[13], vsrc: p[14],
      msrc: p[15], rel: p[16], notes: p[17], wmsCnt: +p[18], primCnt: +p[19]
    });
  }

  const subclasses = {
    totalVerifiedLinkAlerted: 0,
    nonProtectedNonTr: 0,
    uniqueInVerseNonRepeated: 0,
    hasPrimaryOnlyWms: 0,
    hasMultiWms: 0,
    hasNoWms: 0,
    byLangUniquePrimaryOnly: { hebrew: 0, aramaic: 0, greek: 0 },
    hebrewSamples: [],
    greekSamples: []
  };

  for (const [vk, rows] of byV.entries()) {
    const { b, c, v } = rows[0];
    const isGrk = b >= 40;
    const lang = isGrk ? 'greek' : (isBiblicalAramaicVerse(b, c, v) ? 'aramaic' : 'hebrew');
    let toks = null, trToks = null;
    if (isGrk) {
      toks = sources.sblByBook[b]?.get(`${c}:${v}`) || [];
      const osis = TR_BOOK_OSIS_MAP[b];
      trToks = osis ? (sources.trByOsis?.get(`${osis}:${c}:${v}`) || []) : [];
    } else {
      const [bc, bv] = getBhsChapterVerse(b, c, v);
      toks = sources.oshbByBook[b]?.get(`${OT_BOOK_MAP[b]}.${bc}.${bv}`) || [];
    }

    for (const r of rows) {
      const st = status.get(r.id);
      if (!st || st.ov || !st.lex || !st.loc) continue;
      subclasses.totalVerifiedLinkAlerted++;
      if (prot.has(vk)) continue;
      if (r.msrc === 'morphgnt_tr' || r.vsrc === 'morphgnt_tr' || r.loc.startsWith('TR:')) continue;
      if (!r.sid || !r.origPos || r.origPos < 1 || r.origPos > toks.length) continue;
      if (r.notes || (r.rel && r.rel !== 'direct')) continue;
      subclasses.nonProtectedNonTr++;

      // Uniqueness in verse (contextual repeated-occurrence guard!)
      const arCnt = rows.filter(x => x.sid === r.sid).length;
      let srcCnt = 0;
      if (isGrk) {
        srcCnt = toks.filter(t => greekStrongsMatchesLemma(r.sid, t.lemma, lexicon)).length;
        const trCnt = trToks ? trToks.filter(t => t.strongsId && t.strongsId.toUpperCase() === r.sid).length : srcCnt;
        if (trCnt !== srcCnt) continue;
      } else {
        if (/^H900\d$/.test(r.sid) || r.sid === 'H853') continue;
        srcCnt = toks.filter(t => oshbHeadMatchesStrongs(r.sid, t.lemma)).length;
      }
      if (arCnt !== 1 || srcCnt !== 1) continue;
      subclasses.uniqueInVerseNonRepeated++;

      if (r.wmsCnt === 0) subclasses.hasNoWms++;
      else if (r.wmsCnt === 1 && r.primCnt === 1) subclasses.hasPrimaryOnlyWms++;
      else subclasses.hasMultiWms++;

      if (r.wmsCnt <= 1 && r.primCnt <= 1) {
        subclasses.byLangUniquePrimaryOnly[lang]++;
        const tok = toks[r.origPos - 1];
        const sampleObj = {
          vk, arPos: r.arPos, arWord: r.arWord, sid: r.sid, w: r.origPos,
          dbSurf: r.origSurface, srcSurf: isGrk ? tok.surfaceClean : tok.text,
          dbMorph: r.origMorph, srcMorph: tok.morph,
          dbPos: r.morphPos, dbCase: r.morphCase,
          wmsCnt: r.wmsCnt, surfOk: st.surf, morphOk: st.morph
        };
        if (lang === 'hebrew' && subclasses.hebrewSamples.length < 10) subclasses.hebrewSamples.push(sampleObj);
        if (lang === 'greek' && subclasses.greekSamples.length < 10) subclasses.greekSamples.push(sampleObj);
      }
    }
  }

  const out = { dbSha256: dbSha, verifiedLinkBreakdown: byLangSub, subclasses };
  fs.writeFileSync(OUT_PATH, JSON.stringify(out, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify(out, null, 2));
}

main();
