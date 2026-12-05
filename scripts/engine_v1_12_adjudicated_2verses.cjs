/**
 * scripts/engine_v1_12_adjudicated_2verses.cjs
 *
 * Full philological verse-level adjudication for the 2 deferred verses from Engine v1.11.3:
 *   - Gen 49:27 (1:49:27): all 11 Arabic words verified against 9 OSHB WLC tokens (8 rows updated, 3 already clean).
 *   - Lev 9:6   (3:9:6):   all 12 Arabic words verified against 12 OSHB WLC tokens (5 rows updated, 7 already clean).
 *
 * Total: 23 Arabic records adjudicated (13 rows repaired, 10 already 4-axis clean) -> BOTH verses 100% 4-axis CLEAN.
 */
const { execFileSync } = require('child_process');
const { deriveCanonicalMorphFields } = require('./full_66_books_audit_helpers.cjs');
const { getSqlitePath } = require('./engine_v1_11_atomic_closed_pair_swap.cjs');

const sqlVal = v => (v === null || v === undefined) ? 'NULL' : `'${String(v).replace(/'/g, "''")}'`;

function withDerived(spec) {
  if (!spec.origMorph || spec.relationType === 'syntactic_ar' || (spec.strongsId && /^H900\d$/.test(spec.strongsId))) return spec;
  const d = deriveCanonicalMorphFields('hebrew', spec.origMorph, false, {});
  return {
    ...spec,
    morphPos: d.morphPos || spec.morphPos,
    morphStem: d.morphStem || null,
    morphTense: d.morphTense || null,
    morphVoice: d.morphVoice || null,
    morphMood: d.morphMood || null,
    morphPerson: d.morphPerson || spec.morphPerson || null,
    morphNumber: d.morphNumber || spec.morphNumber || null,
    morphGender: d.morphGender || spec.morphGender || null,
    morphCase: d.morphCase || null
  };
}

const ADJUDICATED_2VERSES_SPEC = [
  // ==================== Gen 49:27 (1:49:27) ====================
  // #1..#3 already 4-axis clean (H1144@w1, H2061@w2, H2963@w3)
  {
    vk: '1:49:27', book: 1, ch: 49, vs: 27, arPos: 4, arWord: 'فِي',
    strongsId: 'H9003', origWord: 'בְּ', origSurface: 'בַּ', origPos: 4,
    origMorph: 'HRd', morphPos: 'preposition',
    morphStem: null, morphTense: null, morphVoice: null, morphMood: null,
    morphPerson: null, morphNumber: null, morphGender: null, morphCase: null,
    verifiedLocator: 'OSHB:B1.C49.V27.w4', verifiedSource: 'oshb_wlc', morphSource: 'oshb_wlc',
    origWordLang: 'hebrew', relationType: 'compound_phrase', grammarNotes: 'حرف الجر العبري المتصل בַּـ في وحدة «فِي الصَّبَاحِ» المقابلة للفظة בַּבֹּקֶר (w4).',
    wms: [{ order: 1, role: 'primary', sid: 'H9003', comp: 'בַּ', pos: 4, morph: 'HRd', msrc: 'oshb_wlc' }]
  },
  {
    vk: '1:49:27', book: 1, ch: 49, vs: 27, arPos: 5, arWord: 'الصَّبَاحِ',
    strongsId: 'H1242', origWord: 'בֹּקֶר', origSurface: 'בַּבֹּ֖קֶר', origPos: 4,
    origMorph: 'HRd/Ncmsa', morphPos: 'noun',
    morphStem: null, morphTense: null, morphVoice: null, morphMood: null,
    morphPerson: null, morphNumber: 'singular', morphGender: 'masculine', morphCase: 'absolute',
    verifiedLocator: 'OSHB:B1.C49.V27.w4', verifiedSource: 'oshb_wlc', morphSource: 'oshb_wlc',
    origWordLang: 'hebrew', relationType: 'compound_phrase', grammarNotes: 'الاسم الرئيس בֹּקֶר في وحدة «فِي الصَّبَاحِ» المقابلة للفظة בַּבֹּקֶר (w4).',
    wms: [{ order: 1, role: 'primary', sid: 'H1242', comp: 'בַּבֹּ֖קֶר', pos: 4, morph: 'HRd/Ncmsa', msrc: 'oshb_wlc' }]
  },
  {
    vk: '1:49:27', book: 1, ch: 49, vs: 27, arPos: 6, arWord: 'يَأْكُلُ',
    strongsId: 'H398', origWord: 'אָכַל', origSurface: 'יֹ֣אכַל', origPos: 5,
    origMorph: 'HVqi3ms', morphPos: 'verb',
    morphStem: 'qal', morphTense: 'yiqtol', morphVoice: 'active', morphMood: 'indicative',
    morphPerson: '3', morphNumber: 'singular', morphGender: 'masculine', morphCase: null,
    verifiedLocator: 'OSHB:B1.C49.V27.w5', verifiedSource: 'oshb_wlc', morphSource: 'oshb_wlc',
    origWordLang: 'hebrew', relationType: 'direct', grammarNotes: null,
    wms: [{ order: 1, role: 'primary', sid: 'H398', comp: 'יֹ֣אכַל', pos: 5, morph: 'HVqi3ms', msrc: 'oshb_wlc' }]
  },
  {
    vk: '1:49:27', book: 1, ch: 49, vs: 27, arPos: 7, arWord: 'غَنِيمَةً',
    strongsId: 'H5706', origWord: 'עַד', origSurface: 'עַ֑ד', origPos: 6,
    origMorph: 'HNcmsa', morphPos: 'noun',
    morphStem: null, morphTense: null, morphVoice: null, morphMood: null,
    morphPerson: null, morphNumber: 'singular', morphGender: 'masculine', morphCase: 'absolute',
    verifiedLocator: 'OSHB:B1.C49.V27.w6', verifiedSource: 'oshb_wlc', morphSource: 'oshb_wlc',
    origWordLang: 'hebrew', relationType: 'direct', grammarNotes: null,
    wms: [{ order: 1, role: 'primary', sid: 'H5706', comp: 'עַ֑ד', pos: 6, morph: 'HNcmsa', msrc: 'oshb_wlc' }]
  },
  {
    vk: '1:49:27', book: 1, ch: 49, vs: 27, arPos: 8, arWord: 'وَعِنْدَ',
    strongsId: 'H9005', origWord: 'לְ', origSurface: 'לָ', origPos: 7,
    origMorph: 'Rd', morphPos: 'preposition',
    morphStem: null, morphTense: null, morphVoice: null, morphMood: null,
    morphPerson: null, morphNumber: null, morphGender: null, morphCase: null,
    verifiedLocator: 'OSHB:B1.C49.V27.w7', verifiedSource: 'oshb_wlc', morphSource: 'oshb_wlc',
    origWordLang: 'hebrew', relationType: 'compound_phrase', grammarNotes: 'سابقتا العطف والجر (וְלָـ) في وحدة «وَعِنْدَ الْمَسَاءِ» المقابلة للفظة וְלָעֶרֶב (w7).',
    wms: [
      { order: 1, role: 'primary', sid: 'H9005', comp: 'לָ', pos: 7, morph: 'Rd', msrc: 'oshb_wlc' },
      { order: 2, role: 'secondary', sid: 'H9002', comp: 'וְ', pos: 7, morph: 'HC', msrc: 'oshb_wlc' }
    ]
  },
  {
    vk: '1:49:27', book: 1, ch: 49, vs: 27, arPos: 9, arWord: 'الْمَسَاءِ',
    strongsId: 'H6153', origWord: 'עֶרֶב', origSurface: 'וְלָעֶ֖רֶב', origPos: 7,
    origMorph: 'HC/Rd/Ncmsa', morphPos: 'noun',
    morphStem: null, morphTense: null, morphVoice: null, morphMood: null,
    morphPerson: null, morphNumber: 'singular', morphGender: 'masculine', morphCase: 'absolute',
    verifiedLocator: 'OSHB:B1.C49.V27.w7', verifiedSource: 'oshb_wlc', morphSource: 'oshb_wlc',
    origWordLang: 'hebrew', relationType: 'compound_phrase', grammarNotes: 'الاسم الرئيس עֶרֶב في وحدة «وَعِنْدَ الْمَسَاءِ» المقابلة للفظة וְלָעֶרֶב (w7).',
    wms: [{ order: 1, role: 'primary', sid: 'H6153', comp: 'וְלָעֶ֖רֶב', pos: 7, morph: 'HC/Rd/Ncmsa', msrc: 'oshb_wlc' }]
  },
  {
    vk: '1:49:27', book: 1, ch: 49, vs: 27, arPos: 10, arWord: 'يُقَسِّمُ',
    strongsId: 'H2505', origWord: 'חָלַק', origSurface: 'יְחַלֵּ֥ק', origPos: 8,
    origMorph: 'HVpi3ms', morphPos: 'verb',
    morphStem: 'piel', morphTense: 'yiqtol', morphVoice: 'active', morphMood: 'indicative',
    morphPerson: '3', morphNumber: 'singular', morphGender: 'masculine', morphCase: null,
    verifiedLocator: 'OSHB:B1.C49.V27.w8', verifiedSource: 'oshb_wlc', morphSource: 'oshb_wlc',
    origWordLang: 'hebrew', relationType: 'direct', grammarNotes: null,
    wms: [{ order: 1, role: 'primary', sid: 'H2505', comp: 'יְחַלֵּ֥ק', pos: 8, morph: 'HVpi3ms', msrc: 'oshb_wlc' }]
  },
  {
    vk: '1:49:27', book: 1, ch: 49, vs: 27, arPos: 11, arWord: 'نَهْبًا',
    strongsId: 'H7998', origWord: 'שָׁלָל', origSurface: 'שָׁלָֽל', origPos: 9,
    origMorph: 'HNcmsa', morphPos: 'noun',
    morphStem: null, morphTense: null, morphVoice: null, morphMood: null,
    morphPerson: null, morphNumber: 'singular', morphGender: 'masculine', morphCase: 'absolute',
    verifiedLocator: 'OSHB:B1.C49.V27.w9', verifiedSource: 'oshb_wlc', morphSource: 'oshb_wlc',
    origWordLang: 'hebrew', relationType: 'direct', grammarNotes: null,
    wms: [{ order: 1, role: 'primary', sid: 'H7998', comp: 'שָׁלָֽל', pos: 9, morph: 'HNcmsa', msrc: 'oshb_wlc' }]
  },

  // ==================== Lev 9:6 (3:9:6) ====================
  // #2,#3,#7,#8,#9,#11,#12 already 4-axis clean
  {
    vk: '3:9:6', book: 3, ch: 9, vs: 6, arPos: 1, arWord: 'فَقَالَ',
    strongsId: 'H559', origWord: 'אָמַר', origSurface: 'וַיֹּ֣אמֶר', origPos: 1,
    origMorph: 'HC/Vqw3ms', morphPos: 'verb',
    morphStem: 'qal', morphTense: 'wayyiqtol', morphVoice: 'active', morphMood: 'indicative',
    morphPerson: '3', morphNumber: 'singular', morphGender: 'masculine', morphCase: null,
    verifiedLocator: 'OSHB:B3.C9.V6.w1', verifiedSource: 'oshb_wlc', morphSource: 'oshb_wlc',
    origWordLang: 'hebrew', relationType: 'lexical', grammarNotes: null,
    wms: [{ order: 1, role: 'primary', sid: 'H559', comp: 'וַיֹּ֣אמֶר', pos: 1, morph: 'HC/Vqw3ms', msrc: 'oshb_wlc' }]
  },
  {
    vk: '3:9:6', book: 3, ch: 9, vs: 6, arPos: 4, arWord: 'مَا',
    strongsId: 'H834', origWord: 'אֲשֶׁר', origSurface: 'אֲשֶׁר', origPos: 5,
    origMorph: 'HTr', morphPos: 'relative_pronoun',
    morphStem: null, morphTense: null, morphVoice: null, morphMood: null,
    morphPerson: null, morphNumber: null, morphGender: null, morphCase: null,
    verifiedLocator: 'OSHB:B3.C9.V6.w5', verifiedSource: 'oshb_wlc', morphSource: 'oshb_wlc',
    origWordLang: 'hebrew', relationType: 'lexical', grammarNotes: 'ترجمت عبارة הַדָּבָר אֲשֶׁר (الأمر الذي) بإيجاز في العربية إلى «مَا»، مع توثيق اللفظتين معًا.',
    wms: [
      { order: 1, role: 'primary', sid: 'H834', comp: 'אֲשֶׁר', pos: 5, morph: 'HTr', msrc: 'oshb_wlc' },
      { order: 2, role: 'secondary', sid: 'H1697', comp: 'הַדָּבָ֛ר', pos: 4, morph: 'HTd/Ncmsa', msrc: 'oshb_wlc' }
    ]
  },
  {
    vk: '3:9:6', book: 3, ch: 9, vs: 6, arPos: 5, arWord: 'أَمَرَ',
    strongsId: 'H6680', origWord: 'צָוָה', origSurface: 'צִוָּ֥ה', origPos: 6,
    origMorph: 'HVpp3ms', morphPos: 'verb',
    morphStem: 'piel', morphTense: 'perfect', morphVoice: 'active', morphMood: 'indicative',
    morphPerson: '3', morphNumber: 'singular', morphGender: 'masculine', morphCase: null,
    verifiedLocator: 'OSHB:B3.C9.V6.w6', verifiedSource: 'oshb_wlc', morphSource: 'oshb_wlc',
    origWordLang: 'hebrew', relationType: 'lexical', grammarNotes: null,
    wms: [{ order: 1, role: 'primary', sid: 'H6680', comp: 'צִוָּ֥ה', pos: 6, morph: 'HVpp3ms', msrc: 'oshb_wlc' }]
  },
  {
    vk: '3:9:6', book: 3, ch: 9, vs: 6, arPos: 6, arWord: 'بِهِ',
    strongsId: null, origWord: '', origSurface: null, origPos: 0,
    origMorph: null, morphPos: 'syntactic_ar',
    morphStem: null, morphTense: null, morphVoice: null, morphMood: null,
    morphPerson: null, morphNumber: null, morphGender: null, morphCase: null,
    verifiedLocator: 'AR_SYNTACTIC:B3.C9.V6.w6', verifiedSource: 'syntactic_ar', morphSource: null,
    origWordLang: 'hebrew', relationType: 'syntactic_ar', grammarNotes: 'عائد تركيبي عربي ملازم لتعدية الفعل «أَمَرَ بِـ» ولا تقابله لفظة عبرية مستقلة في النص الأصلي.',
    wms: []
  },
  {
    vk: '3:9:6', book: 3, ch: 9, vs: 6, arPos: 10, arWord: 'لَكُمْ',
    strongsId: 'H413', origWord: 'אֵל', origSurface: 'אֲלֵיכֶ֖ם', origPos: 10,
    origMorph: 'HR/Sp2mp', morphPos: 'preposition',
    morphStem: null, morphTense: null, morphVoice: null, morphMood: null,
    morphPerson: '2', morphNumber: 'plural', morphGender: 'masculine', morphCase: null,
    verifiedLocator: 'OSHB:B3.C9.V6.w10', verifiedSource: 'oshb_wlc', morphSource: 'oshb_wlc',
    origWordLang: 'hebrew', relationType: 'lexical', grammarNotes: null,
    wms: [{ order: 1, role: 'primary', sid: 'H413', comp: 'אֲלֵיכֶ֖ם', pos: 10, morph: 'HR/Sp2mp', msrc: 'oshb_wlc' }]
  }
];

function buildAdjudicated2VersesSql(dbPath, repoRoot) {
  const sqlitePath = getSqlitePath(repoRoot);
  const idMap = new Map();
  const raw = execFileSync(sqlitePath, [
    '-separator', '\t', dbPath,
    `SELECT vr.book_id||':'||vr.chapter_num||':'||vr.verse_num||':'||wm.ar_word_position, wm.id FROM word_mappings wm JOIN verses vr ON wm.verse_id=vr.id WHERE (vr.book_id=1 AND vr.chapter_num=49 AND vr.verse_num=27) OR (vr.book_id=3 AND vr.chapter_num=9 AND vr.verse_num=6);`
  ], { encoding: 'utf8' });
  for (const line of raw.replace(/\r/g, '').split('\n')) {
    if (!line) continue;
    const [k, id] = line.split('\t');
    idMap.set(k, id);
  }

  const stmts = [];
  const applied = [];
  for (const rawSpec of ADJUDICATED_2VERSES_SPEC) {
    const r = withDerived(rawSpec);
    const id = idMap.get(`${r.vk}:${r.arPos}`);
    if (!id) throw new Error(`Missing word_mappings row for ${r.vk}#${r.arPos}`);
    stmts.push(
      `UPDATE word_mappings SET ` +
      `strongs_id = ${sqlVal(r.strongsId)}, ` +
      `orig_word = ${sqlVal(r.origWord)}, ` +
      `orig_surface = ${sqlVal(r.origSurface)}, ` +
      `orig_word_position = ${r.origPos}, ` +
      `orig_morphology = ${sqlVal(r.origMorph)}, ` +
      `morph_pos = ${sqlVal(r.morphPos)}, ` +
      `morph_stem = ${sqlVal(r.morphStem)}, ` +
      `morph_tense = ${sqlVal(r.morphTense)}, ` +
      `morph_voice = ${sqlVal(r.morphVoice)}, ` +
      `morph_mood = ${sqlVal(r.morphMood)}, ` +
      `morph_person = ${sqlVal(r.morphPerson)}, ` +
      `morph_number = ${sqlVal(r.morphNumber)}, ` +
      `morph_gender = ${sqlVal(r.morphGender)}, ` +
      `morph_case = ${sqlVal(r.morphCase)}, ` +
      `verified_locator = ${sqlVal(r.verifiedLocator)}, ` +
      `verified_source = ${sqlVal(r.verifiedSource)}, ` +
      `morph_source = ${sqlVal(r.morphSource)}, ` +
      `orig_word_lang = ${sqlVal(r.origWordLang)}, ` +
      `relation_type = ${sqlVal(r.relationType)}, ` +
      `grammar_notes = ${sqlVal(r.grammarNotes)} ` +
      `WHERE id = ${sqlVal(id)};`
    );
    stmts.push(`DELETE FROM word_mapping_strongs WHERE mapping_id = ${sqlVal(id)};`);
    for (const w of r.wms) {
      stmts.push(
        `INSERT INTO word_mapping_strongs (mapping_id, strongs_id, link_order, link_role, orig_component, orig_word_position, orig_morphology, morph_source) VALUES (` +
        `${sqlVal(id)}, ${sqlVal(w.sid)}, ${w.order}, ${sqlVal(w.role)}, ${sqlVal(w.comp)}, ${w.pos}, ${sqlVal(w.morph)}, ${sqlVal(w.msrc)});`
      );
    }
    applied.push({ id, ...r });
  }
  return { stmts, applied };
}

module.exports = { ADJUDICATED_2VERSES_SPEC, buildAdjudicated2VersesSql };
