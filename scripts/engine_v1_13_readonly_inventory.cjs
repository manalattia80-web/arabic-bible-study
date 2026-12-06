/**
 * scripts/engine_v1_13_readonly_inventory.cjs
 *
 * Read-only inventory on approved v393 DB (074cd32f...) focusing on:
 *   1. The ~23,901 missing / out-of-range source locators (exact breakdown by language, failure mode, relation_type).
 *   2. Exact candidate pools for Engine v1.13 general phrase-level & compound-unit patterns:
 *      - Pattern A: 2 Arabic words <-> 1 compound Hebrew token (e.g., «فِي الصَّبَاحِ» <-> בַּבֹּקֶר)
 *      - Pattern B: Conjunction + Arabic verb (e.g., «فَقَالَ» / «وَقَالَ» <-> καί+λέγει or HC/V...)
 *      - Pattern C: Arabic verb + attached pronoun suffix <-> verb+pronoun / V.../Sp...
 *      - Pattern D: Missing/out-of-range locator on single content words with unique free target in verse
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
  greekStrongsMatchesLemma
} = require('./full_66_books_audit_helpers.cjs');
const { loadStrongsLexicon, canonArabicWord } = require('./whole_verse_general_repair_engine.cjs');
const { oshbHeadMatchesStrongs, getSqlitePath } = require('./engine_v1_11_atomic_closed_pair_swap.cjs');
const { loadProtectedAdjudicatedVerses } = require('./protected_adjudicated_registry.cjs');

const DB_PATH = path.resolve(__dirname, '../mobile/assets/bible_study.db');
const OUT_PATH = path.resolve(__dirname, 'engine_v1_13_v393_inventory.json');

// Standalone Arabic prepositions that correspond to Hebrew inseparable prefixes (ב, ל, כ, מ)
const AR_PREP_TO_HEB_PREFIX = {
  'في': { prefCode: 'b', strongs: 'H9003', hebChar: 'ב' },
  'ب':  { prefCode: 'b', strongs: 'H9003', hebChar: 'ב' },
  'ل':  { prefCode: 'l', strongs: 'H9005', hebChar: 'ל' },
  'الى': { prefCode: 'l', strongs: 'H9005', hebChar: 'ל' },
  'ك':  { prefCode: 'k', strongs: 'H9004', hebChar: 'כ' },
  'مثل': { prefCode: 'k', strongs: 'H9004', hebChar: 'כ' },
  'من': { prefCode: 'm', strongs: 'H4480', hebChar: 'מ' }
};

function getVerseTokens(sources, bookId, chapterNum, verseNum) {
  const isOT = bookId <= 39;
  if (isOT) {
    const osis = OT_BOOK_MAP[bookId];
    const [bhsCh, bhsVs] = getBhsChapterVerse(bookId, chapterNum, verseNum);
    const key = `${osis}.${bhsCh}.${bhsVs}`;
    const toks = (sources.oshbByBook[bookId] && sources.oshbByBook[bookId].get(key)) || [];
    return {
      lang: isBiblicalAramaicVerse(bookId, chapterNum, verseNum) ? 'aramaic' : 'hebrew',
      edition: 'oshb_wlc',
      toks
    };
  }
  const sblToks = (sources.sblByBook[bookId] && sources.sblByBook[bookId].get(`${chapterNum}:${verseNum}`)) || [];
  const trOsis = TR_BOOK_OSIS_MAP[bookId];
  const trToks = (trOsis && sources.trByOsis) ? (sources.trByOsis.get(`${trOsis}:${chapterNum}:${verseNum}`) || []) : [];
  return { lang: 'greek', edition: 'morphgnt_sblgnt', toks: sblToks, trToks };
}

function main() {
  const dbSha = crypto.createHash('sha256').update(fs.readFileSync(DB_PATH)).digest('hex');
  console.log(`Inventorying v393 DB (read-only): ${dbSha}`);

  const sources = loadAllSources();
  const lexicon = loadStrongsLexicon(DB_PATH);
  const protectedVerses = loadProtectedAdjudicatedVerses();
  const sqlite = getSqlitePath(path.resolve(__dirname, '..'));

  const sql = `
    SELECT v.book_id, v.chapter_num, v.verse_num,
           wm.id, wm.ar_word_position, wm.ar_word, wm.strongs_id,
           wm.orig_word_position, wm.orig_word, wm.orig_surface, wm.orig_morphology,
           wm.morph_pos, wm.verified_locator, wm.verified_source, wm.morph_source,
           wm.relation_type, wm.grammar_notes
    FROM word_mappings wm
    JOIN verses v ON v.id = wm.verse_id
    ORDER BY v.book_id, v.chapter_num, v.verse_num, wm.ar_word_position;
  `;
  const raw = execFileSync(sqlite, ['-separator', '\t', DB_PATH, sql], { maxBuffer: 256 * 1024 * 1024, encoding: 'utf8' });
  const lines = raw.split(/\r?\n/).filter(Boolean);

  const verses = new Map();
  for (const line of lines) {
    const p = line.split('\t');
    const vk = `${p[0]}:${p[1]}:${p[2]}`;
    if (!verses.has(vk)) verses.set(vk, []);
    verses.get(vk).push({
      bookId: Number(p[0]),
      chapterNum: Number(p[1]),
      verseNum: Number(p[2]),
      id: p[3],
      arPos: Number(p[4]),
      arWord: p[5] || '',
      strongsId: p[6] || '',
      origPos: p[7] === '' ? null : Number(p[7]),
      origWord: p[8] || '',
      origSurface: p[9] || '',
      origMorph: p[10] || '',
      morphPos: p[11] || '',
      verifiedLocator: p[12] || '',
      verifiedSource: p[13] || '',
      morphSource: p[14] || '',
      relationType: p[15] || '',
      grammarNotes: p[16] || ''
    });
  }

  const stats = {
    dbSha256: dbSha,
    totalRecords: lines.length,
    totalVerses: verses.size,
    missingOrOutOfRange: {
      total: 0,
      byLang: { hebrew: 0, aramaic: 0, greek: 0 },
      bySubtype: {
        missing_pos_and_locator_non_syntactic: 0,
        missing_locator_with_valid_pos: 0,
        out_of_range_pos: 0,
        locator_pos_out_of_range: 0,
        missing_pos_null_strongs_non_syntactic: 0
      },
      byRelationType: {},
      protectedCount: 0
    },
    patterns: {
      patternA_twoArToOneHebCompound: {
        totalAdjacentPrepNounWithCompoundToken: 0,
        wherePrepMissingOrWrongLocator: 0,
        whereBothCleanAlready: 0,
        uniquePrefixAndUniqueHead: 0,
        samples: []
      },
      patternB_conjVerbCompound: {
        greekBareConjOnArabicVerb: 0,
        greekMissingLocatorOnConjVerb: 0,
        hebrewMissingLocatorOnConjVerb: 0,
        samples: []
      },
      patternC_missingLocatorSingleContentWord: {
        totalMissingOrOorWithStrongs: 0,
        uniqueFreeTargetInVerse: 0,
        byLang: { hebrew: 0, aramaic: 0, greek: 0 },
        samples: []
      }
    }
  };

  for (const [vk, rows] of verses.entries()) {
    const first = rows[0];
    const src = getVerseTokens(sources, first.bookId, first.chapterNum, first.verseNum);
    const maxW = src.toks.length;
    const isProt = protectedVerses.has(vk);

    const occupied = new Set();
    for (const r of rows) {
      if (r.origPos && r.origPos >= 1 && r.origPos <= maxW) occupied.add(r.origPos);
    }

    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const isSyntactic = r.relationType === 'syntactic_ar' || r.morphSource === 'syntactic_ar';

      // Check missing/out-of-range locator
      let isMissingOrOor = false;
      if (!isSyntactic) {
        const locM = r.verifiedLocator.match(/\.w(\d+)/);
        const locW = locM ? Number(locM[1]) : null;
        const posValid = r.origPos !== null && r.origPos >= 1 && r.origPos <= maxW;
        const locValid = locW !== null && locW >= 1 && locW <= maxW;

        if (!r.strongsId && !posValid && !locValid) {
          isMissingOrOor = true;
          stats.missingOrOutOfRange.bySubtype.missing_pos_null_strongs_non_syntactic++;
        } else if (r.origPos !== null && (r.origPos < 1 || r.origPos > maxW)) {
          isMissingOrOor = true;
          stats.missingOrOutOfRange.bySubtype.out_of_range_pos++;
        } else if (locW !== null && (locW < 1 || locW > maxW)) {
          isMissingOrOor = true;
          stats.missingOrOutOfRange.bySubtype.locator_pos_out_of_range++;
        } else if (!posValid && !locValid) {
          isMissingOrOor = true;
          stats.missingOrOutOfRange.bySubtype.missing_pos_and_locator_non_syntactic++;
        } else if (posValid && !locValid) {
          isMissingOrOor = true;
          stats.missingOrOutOfRange.bySubtype.missing_locator_with_valid_pos++;
        }
      }

      if (isMissingOrOor) {
        stats.missingOrOutOfRange.total++;
        stats.missingOrOutOfRange.byLang[src.lang]++;
        const rt = r.relationType || '(empty)';
        stats.missingOrOutOfRange.byRelationType[rt] = (stats.missingOrOutOfRange.byRelationType[rt] || 0) + 1;
        if (isProt) stats.missingOrOutOfRange.protectedCount++;

        // Pattern C: Missing/OOR single content word with Strong's matching a unique FREE token in verse
        if (!isProt && r.strongsId && !/^H900\d$/.test(r.strongsId) && r.strongsId !== 'H853') {
          stats.patterns.patternC_missingLocatorSingleContentWord.totalMissingOrOorWithStrongs++;
          const matches = [];
          for (let t = 0; t < src.toks.length; t++) {
            const tok = src.toks[t];
            const wPos = t + 1;
            if (occupied.has(wPos)) continue;
            if (src.lang === 'greek') {
              if (greekStrongsMatchesLemma(r.strongsId, tok.lemma, lexicon)) matches.push({ wPos, tok });
            } else {
              if (oshbHeadMatchesStrongs(r.strongsId, tok.lemma)) matches.push({ wPos, tok });
            }
          }
          if (matches.length === 1) {
            stats.patterns.patternC_missingLocatorSingleContentWord.uniqueFreeTargetInVerse++;
            stats.patterns.patternC_missingLocatorSingleContentWord.byLang[src.lang]++;
            if (stats.patterns.patternC_missingLocatorSingleContentWord.samples.length < 15) {
              stats.patterns.patternC_missingLocatorSingleContentWord.samples.push({
                vk, lang: src.lang, arPos: r.arPos, arWord: r.arWord, strongsId: r.strongsId,
                oldPos: r.origPos, oldLoc: r.verifiedLocator, targetW: matches[0].wPos,
                targetSurface: src.lang === 'greek' ? matches[0].tok.surfaceClean : matches[0].tok.text
              });
            }
          }
        }
      }

      // Pattern A: 2 Arabic words <-> 1 compound Hebrew token (e.g., «فِي الصَّبَاحِ» <-> בַּבֹּקֶר)
      if (src.lang === 'hebrew' && !isProt && i + 1 < rows.length) {
        const nextR = rows[i + 1];
        const prepCanon = canonArabicWord(r.arWord);
        const prepSpec = AR_PREP_TO_HEB_PREFIX[prepCanon];
        if (prepSpec && nextR.strongsId && /^H\d+/.test(nextR.strongsId) && !/^H900\d$/.test(nextR.strongsId)) {
          // Find OSHB tokens with prefix prepSpec.prefCode + head matching nextR.strongsId
          const matchingCompoundToks = [];
          for (let t = 0; t < src.toks.length; t++) {
            const tok = src.toks[t];
            const lemmaStr = String(tok.lemma || '');
            const hasPref = lemmaStr.startsWith(`${prepSpec.prefCode}/`) || lemmaStr.includes(`/${prepSpec.prefCode}/`);
            if (hasPref && oshbHeadMatchesStrongs(nextR.strongsId, lemmaStr)) {
              matchingCompoundToks.push({ wPos: t + 1, tok });
            }
          }
          if (matchingCompoundToks.length > 0) {
            stats.patterns.patternA_twoArToOneHebCompound.totalAdjacentPrepNounWithCompoundToken++;
            const targetW = matchingCompoundToks[0].wPos;
            const prepNeedsFix = (!r.verifiedLocator || r.origPos !== targetW || r.relationType !== 'compound_phrase');
            if (prepNeedsFix) {
              stats.patterns.patternA_twoArToOneHebCompound.wherePrepMissingOrWrongLocator++;
              if (matchingCompoundToks.length === 1 && nextR.origPos === targetW) {
                stats.patterns.patternA_twoArToOneHebCompound.uniquePrefixAndUniqueHead++;
                if (stats.patterns.patternA_twoArToOneHebCompound.samples.length < 15) {
                  stats.patterns.patternA_twoArToOneHebCompound.samples.push({
                    vk,
                    prepArPos: r.arPos, prepWord: r.arWord, prepStrongs: r.strongsId, prepOrigPos: r.origPos, prepLoc: r.verifiedLocator, prepRel: r.relationType,
                    nounArPos: nextR.arPos, nounWord: nextR.arWord, nounStrongs: nextR.strongsId, nounOrigPos: nextR.origPos,
                    targetW, tokSurface: matchingCompoundToks[0].tok.text, tokLemma: matchingCompoundToks[0].tok.lemma, tokMorph: matchingCompoundToks[0].tok.morph
                  });
                }
              }
            } else {
              stats.patterns.patternA_twoArToOneHebCompound.whereBothCleanAlready++;
            }
          }
        }
      }

      // Pattern B: Conjunction + Arabic verb (e.g., «فَقَالَ» / «وَقَالَ» mapped onto bare καί/δέ)
      if (!isProt && src.lang === 'greek') {
        const arC = canonArabicWord(r.arWord);
        if (/^[وف]/.test(arC) && arC.length >= 3) {
          if ((r.strongsId === 'G2532' || r.strongsId === 'G1161') && /^(قال|قالت|قالوا|يقول|اجاب|اجابوا|جاء|جاءوا|خرج|دخل|قام|ذهب|راى|سمع|اخذ|ارسل)/.test(arC.slice(1))) {
            stats.patterns.patternB_conjVerbCompound.greekBareConjOnArabicVerb++;
            if (stats.patterns.patternB_conjVerbCompound.samples.length < 15) {
              stats.patterns.patternB_conjVerbCompound.samples.push({
                vk, arPos: r.arPos, arWord: r.arWord, strongsId: r.strongsId, origPos: r.origPos, origSurface: r.origSurface, verifiedLocator: r.verifiedLocator
              });
            }
          }
          if (isMissingOrOor && r.strongsId && /^G\d+/.test(r.strongsId)) {
            stats.patterns.patternB_conjVerbCompound.greekMissingLocatorOnConjVerb++;
          }
        }
      } else if (!isProt && src.lang === 'hebrew' && isMissingOrOor) {
        const arC = canonArabicWord(r.arWord);
        if (/^[وف]/.test(arC) && arC.length >= 3 && r.strongsId && /^H\d+/.test(r.strongsId)) {
          stats.patterns.patternB_conjVerbCompound.hebrewMissingLocatorOnConjVerb++;
        }
      }
    }
  }

  fs.writeFileSync(OUT_PATH, JSON.stringify(stats, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify(stats, null, 2));
}

main();
