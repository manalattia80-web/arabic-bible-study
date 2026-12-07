import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';
import 'package:arabic_bible_study/models/strongs_entry.dart';
import 'package:arabic_bible_study/models/word_mapping.dart';
import 'package:arabic_bible_study/providers/word_study_provider.dart';
import 'package:arabic_bible_study/providers/theme_provider.dart';
import 'package:arabic_bible_study/features/word_study/widgets/strongs_modal.dart';

void main() {
  testWidgets(
    'StrongsModal renders 1 deduplicated lexical badge (H6214) while displaying both compound parts and their details',
    (WidgetTester tester) async {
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

      final entry = StrongsEntry(
        strongsId: 'H6214',
        language: 'hebrew',
        originalWord: 'עֲשָׂהאֵל',
        transliteration: 'Asahel',
        definitionEn: 'Asahel ("God has made")',
        definitionAr: 'عسائيل (الله صنع)',
        arIsVerified: true,
      );

      final provider = WordStudyProvider();
      provider.setTestStrongsEntry(entry);
      final themeProvider = ThemeProvider();

      await tester.pumpWidget(
        MultiProvider(
          providers: [
            ChangeNotifierProvider<WordStudyProvider>.value(value: provider),
            ChangeNotifierProvider<ThemeProvider>.value(value: themeProvider),
          ],
          child: MaterialApp(
            home: Scaffold(
              body: SizedBox(
                height: 800,
                width: 420,
                child: StrongsModal(
                  strongsId: 'H6214',
                  mapping: mapping,
                ),
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      // Exactly 1 lexical Strong's chip rendered (deduplicated H6214)
      expect(find.byKey(const Key('strongs_comp_chip_0')), findsOneWidget);
      expect(find.byKey(const Key('strongs_comp_chip_1')), findsNothing);
      expect(find.byType(FilterChip), findsOneWidget);

      // Both compound component detail rows and their exact Hebrew/position/morphology/role details are visible
      expect(find.byKey(const Key('strongs_component_detail_1')), findsOneWidget);
      expect(find.byKey(const Key('strongs_component_detail_2')), findsOneWidget);
      expect(find.text('الجزء 1'), findsOneWidget);
      expect(find.text('الجزء 2'), findsOneWidget);
      expect(find.text('עֲשָׂה'), findsOneWidget);
      expect(find.text('אֵל֙'), findsOneWidget);
      expect(find.text('w3'), findsOneWidget);
      expect(find.text('w4'), findsOneWidget);
      expect(find.text('أساسي'), findsOneWidget);
      expect(find.text('جزء مركّب'), findsOneWidget);
    },
  );
}
