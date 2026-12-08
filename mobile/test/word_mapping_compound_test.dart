import 'package:flutter_test/flutter_test.dart';
import 'package:arabic_bible_study/models/word_mapping.dart';

void main() {
  group('WordMapping compound lexical badge deduplication & component preservation', () {
    test('Class 1 compound name sharing one Strongs ID shows 1 lexical badge while preserving both components and isCompound=true', () {
      final mapping = WordMapping.fromJson({
        'id': '9fb8fb0f-9e5e-4dd7-ba8a-4aba37dfa0f1',
        'verse_id': 'v-1chr-11-26',
        'ar_word_position': 4,
        'orig_word_position': 3,
        'ar_word': 'عَسَائِيلُ',
        'orig_word': 'עֲשָׂהאֵל',
        'orig_surface': 'עֲשָׂה אֵל֙',
        'orig_word_lang': 'hebrew',
        'orig_morphology': 'HNp',
        'morph_pos': 'proper_noun',
        'strongs_id': 'H6214',
        'all_strongs_ids': 'H6214,H6214',
        'is_verified': 1,
        'verified_source': 'oshb_wlc',
        'verified_locator': 'OSHB:B13.C11.V26.w3-w4',
        'components': [
          {
            'strongs_id': 'H6214',
            'link_order': 1,
            'link_role': 'primary',
            'orig_component': 'עֲשָׂה',
            'orig_word_position': 3,
            'orig_morphology': 'HNp',
            'morph_source': 'oshb_wlc',
          },
          {
            'strongs_id': 'H6214',
            'link_order': 2,
            'link_role': 'compound_part',
            'orig_component': 'אֵל֙',
            'orig_word_position': 4,
            'orig_morphology': 'HNp',
            'morph_source': 'oshb_wlc',
          },
        ],
      });

      // Only 1 deduplicated lexical badge rendered for H6214, while sequential strongsIds preserves both parts
      expect(mapping.uniqueStrongsIds, equals(['H6214']));
      expect(mapping.strongsIds, equals(['H6214', 'H6214']));
      // Still recognized as a multi-part compound
      expect(mapping.isCompound, isTrue);
      // Both component entries and their exact surface/position/morphology details are preserved
      expect(mapping.componentStrongsIds, equals(['H6214', 'H6214']));
      expect(mapping.components.length, equals(2));
      expect(mapping.components[0].linkRole, equals('primary'));
      expect(mapping.components[0].origComponent, equals('עֲשָׂה'));
      expect(mapping.components[0].origWordPosition, equals(3));
      expect(mapping.components[1].linkRole, equals('compound_part'));
      expect(mapping.components[1].origComponent, equals('אֵל֙'));
      expect(mapping.components[1].origWordPosition, equals(4));
    });

    test('Fallback using all_strongs_ids without components list still deduplicates badges while keeping isCompound=true', () {
      final mapping = WordMapping.fromJson({
        'id': 'a4211c67-ff7a-43d3-a6fa-5beec4aae91e',
        'verse_id': 'v-amos-1-4',
        'ar_word_position': 7,
        'orig_word_position': 7,
        'ar_word': 'بَنْهَدَدَ',
        'orig_word': 'בֶּן־הֲדַד',
        'orig_surface': 'בֶּן־הֲדָֽד',
        'orig_word_lang': 'hebrew',
        'strongs_id': 'H1130',
        'all_strongs_ids': 'H1130,H1130',
        'is_verified': 1,
        'verified_source': 'oshb_wlc',
      });

      expect(mapping.uniqueStrongsIds, equals(['H1130']));
      expect(mapping.strongsIds, equals(['H1130', 'H1130']));
      expect(mapping.componentStrongsIds, equals(['H1130', 'H1130']));
      expect(mapping.isCompound, isTrue);
    });

    test('Multi-Strongs compound preserves all unique lexical badges and isCompound=true', () {
      final mapping = WordMapping.fromJson({
        'id': 'multi-strongs-1',
        'verse_id': 'v-acts-4-18',
        'ar_word_position': 1,
        'orig_word_position': 1,
        'ar_word': 'فَدَعَوْهُمَا',
        'orig_word': 'καλέω',
        'orig_word_lang': 'greek',
        'strongs_id': 'G2564',
        'all_strongs_ids': 'G2532,G2564,G846',
        'is_verified': 1,
        'verified_source': 'sblgnt',
      });

      expect(mapping.strongsIds, equals(['G2532', 'G2564', 'G846']));
      expect(mapping.componentStrongsIds, equals(['G2532', 'G2564', 'G846']));
      expect(mapping.isCompound, isTrue);
    });

    test('Single non-compound mapping has isCompound=false', () {
      final mapping = WordMapping.fromJson({
        'id': 'single-1',
        'verse_id': 'v-gen-1-1',
        'ar_word_position': 1,
        'orig_word_position': 1,
        'ar_word': 'فِي',
        'orig_word': 'רֵאשִׁית',
        'orig_word_lang': 'hebrew',
        'strongs_id': 'H7225',
        'all_strongs_ids': 'H7225',
        'is_verified': 1,
        'verified_source': 'oshb_wlc',
      });

      expect(mapping.strongsIds, equals(['H7225']));
      expect(mapping.isCompound, isFalse);
    });
  });
}
