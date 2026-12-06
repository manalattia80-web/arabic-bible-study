// lib/features/navigation/screens/home_screen.dart
// ─────────────────────────────────────────────────────────────────────────────
// Landing screen: two large cards for Old and New Testament.
// Arabic title, gold gradient header, search FAB.
// ─────────────────────────────────────────────────────────────────────────────

import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:provider/provider.dart';
import '../../../core/constants/app_colors.dart';
import '../../../core/services/search_history_service.dart';
import '../../../core/theme/app_theme.dart';
import '../../../providers/navigation_provider.dart';
import '../../../providers/theme_provider.dart';
import '../../../providers/update_provider.dart';
import '../../../models/testament.dart';
import '../widgets/backup_restore_modal.dart';

class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key});

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> with WidgetsBindingObserver {
  Future<void> _logLoadedPreferences() async {
    try {
      final themeProvider = context.read<ThemeProvider>();
      await themeProvider.reloadFromPrefs();
      final queries = await SearchHistoryService.getRecentQueries();
      debugPrint(
        'APP_PREFS_LOADED: is_dark_mode=${themeProvider.isDark} | recent_search_queries=${jsonEncode(queries)}',
      );
    } catch (_) {}
  }

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      _logLoadedPreferences();
      context.read<NavigationProvider>().loadTestaments();
      context.read<UpdateProvider>().checkForUpdates(
        onUpdateStarting: (version) {
          if (mounted) {
            ScaffoldMessenger.of(context).showSnackBar(
              SnackBar(
                content: Directionality(
                  textDirection: TextDirection.rtl,
                  child: Row(
                    children: [
                      const Icon(Icons.cloud_download_rounded, color: Colors.white, size: 20),
                      const SizedBox(width: 10),
                      Expanded(
                        child: Text(
                          'يوجد تحديث جديد ($version)، جارٍ تنزيله في الخلفية...',
                          style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 13),
                        ),
                      ),
                    ],
                  ),
                ),
                duration: const Duration(seconds: 4),
                behavior: SnackBarBehavior.floating,
                backgroundColor: const Color(0xFF0284C7),
                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
              ),
            );
          }
        },
        onUpdateReady: () {
          if (mounted) {
            ScaffoldMessenger.of(context).showSnackBar(
              SnackBar(
                content: const Directionality(
                  textDirection: TextDirection.rtl,
                  child: Row(
                    children: [
                      Icon(Icons.check_circle_rounded, color: Colors.white, size: 20),
                      SizedBox(width: 10),
                      Expanded(
                        child: Text(
                          'تم تنزيل التحديث وهو جاهز للتثبيت.',
                          style: TextStyle(fontWeight: FontWeight.bold, fontSize: 13),
                        ),
                      ),
                    ],
                  ),
                ),
                action: SnackBarAction(
                  label: 'تثبيت الآن',
                  textColor: Colors.amberAccent,
                  onPressed: () {
                    context.read<UpdateProvider>().installDownloadedApk();
                  },
                ),
                duration: const Duration(seconds: 8),
                behavior: SnackBarBehavior.floating,
                backgroundColor: const Color(0xFF10B981),
                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
              ),
            );
          }
        },
      );
    });
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed && mounted) {
      context.read<UpdateProvider>().checkForUpdates();
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: CustomScrollView(
        slivers: [
          // ── Gradient App Bar ──────────────────────────────────
          SliverAppBar(
            expandedHeight: 220,
            pinned: true,
            backgroundColor: AppColors.bgSurface,
            actions: [
              Consumer<ThemeProvider>(
                builder: (ctx, theme, _) => IconButton(
                  key: const Key('home_theme_toggle_btn'),
                  onPressed: theme.toggleTheme,
                  icon: Icon(theme.isDark ? Icons.light_mode_rounded : Icons.dark_mode_rounded),
                  tooltip: theme.isDark ? 'الوضع النهاري' : 'الوضع الليلي',
                ),
              ),
              IconButton(
                key: const Key('home_backup_restore_btn'),
                onPressed: () => showBackupRestoreModal(context),
                icon: const Icon(Icons.settings_backup_restore_rounded),
                tooltip: 'النسخ الاحتياطي والاستعادة',
              ),
              IconButton(
                key: const Key('home_search_btn'),
                onPressed: () => context.pushNamed('search'),
                icon: const Icon(Icons.search_rounded),
                tooltip: 'البحث في الكتاب المقدس',
              ),
              const SizedBox(width: 8),
            ],
            flexibleSpace: FlexibleSpaceBar(
              collapseMode: CollapseMode.parallax,
              background: Container(
                decoration: BoxDecoration(
                  gradient: LinearGradient(
                    begin: Alignment.topLeft,
                    end:   Alignment.bottomRight,
                    colors: AppColors.isDark
                        ? const [Color(0xFF080E1A), Color(0xFF0F1724), Color(0xFF161E2E)]
                        : const [Color(0xFFF8FAFC), Color(0xFFE2E8F0), Color(0xFFCBD5E1)],
                  ),
                ),
                child: Stack(
                  children: [
                    // Subtle grid pattern
                    Positioned.fill(
                      child: CustomPaint(painter: _GridPainter()),
                    ),
                    // Glow
                    Center(
                      child: Container(
                        width: 300, height: 300,
                        decoration: BoxDecoration(
                          shape: BoxShape.circle,
                          gradient: RadialGradient(colors: [
                            AppColors.primary.withOpacity(0.08),
                            Colors.transparent,
                          ]),
                        ),
                      ),
                    ),
                    // Title in 3 centered lines
                    SafeArea(
                      child: Center(
                        child: Column(
                          mainAxisAlignment: MainAxisAlignment.center,
                          crossAxisAlignment: CrossAxisAlignment.center,
                          children: [
                            // السطر الأول: دليل الكتاب المقدس (بخط كبير)
                            Directionality(
                              textDirection: TextDirection.rtl,
                              child: Text(
                                'دليل الكتاب المقدس',
                                textAlign: TextAlign.center,
                                style: AppTheme.arabicLabel(size: 26).copyWith(
                                  color: AppColors.textPrimary,
                                  fontWeight: FontWeight.w900,
                                ),
                              ),
                            ),
                            const SizedBox(height: 6),
                            // السطر الثاني: عبري / عربي (بخط ذهبي أصغر)
                            Directionality(
                              textDirection: TextDirection.rtl,
                              child: Text(
                                'عبري / عربي',
                                textAlign: TextAlign.center,
                                style: AppTheme.arabicLabel(size: 16).copyWith(
                                  color: AppColors.primary,
                                  fontWeight: FontWeight.w700,
                                ),
                              ),
                            ),
                            const SizedBox(height: 4),
                            // السطر الثالث: يوناني / عربي (مثل السطر السابق)
                            Directionality(
                              textDirection: TextDirection.rtl,
                              child: Text(
                                'يوناني / عربي',
                                textAlign: TextAlign.center,
                                style: AppTheme.arabicLabel(size: 16).copyWith(
                                  color: AppColors.primary,
                                  fontWeight: FontWeight.w700,
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),

          // ── Update Notification Banner ────────────────────────
          SliverToBoxAdapter(
            child: Consumer<UpdateProvider>(
              builder: (ctx, update, _) {
                if (!update.hasUpdate) return const SizedBox.shrink();
                return _UpdateBanner(update: update);
              },
            ),
          ),

          // ── Testament Cards ───────────────────────────────────
          SliverPadding(
            padding: const EdgeInsets.all(20),
            sliver: Consumer<NavigationProvider>(
              builder: (ctx, nav, _) {
                if (nav.loading) {
                  return const SliverToBoxAdapter(child: _LoadingCenter());
                }
                if (nav.error.isNotEmpty) {
                  return SliverToBoxAdapter(child: _ErrorWidget(nav.error, onRetry: nav.loadTestaments));
                }
                if (nav.testaments.isEmpty) {
                  return const SliverToBoxAdapter(child: _LoadingCenter());
                }
                return SliverList(
                  delegate: SliverChildBuilderDelegate(
                    (ctx, i) => Padding(
                      padding: const EdgeInsets.only(bottom: 16),
                      child: _TestamentCard(testament: nav.testaments[i]),
                    ),
                    childCount: nav.testaments.length,
                  ),
                );
              },
            ),
          ),

          // ── Footer ────────────────────────────────────────────
          const SliverToBoxAdapter(
            child: Padding(
              padding: EdgeInsets.fromLTRB(20, 0, 20, 40),
              child: _InfoCard(),
            ),
          ),
        ],
      ),
    );
  }
}

// ── Testament Card ─────────────────────────────────────────────────────────
class _TestamentCard extends StatelessWidget {
  final Testament testament;
  const _TestamentCard({required this.testament});

  @override
  Widget build(BuildContext context) {
    final isOT = testament.isOldTestament;
    final accent = isOT ? AppColors.hebrewText : AppColors.greekText;
    final icon   = isOT ? '📜' : '✝';

    return GestureDetector(
      onTap: () => context.pushNamed('books', pathParameters: {'testamentId': '${testament.id}'}),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 200),
        decoration: BoxDecoration(
          color:        AppColors.bgCard,
          border:       Border.all(color: AppColors.border),
          borderRadius: BorderRadius.circular(16),
          boxShadow: [
            BoxShadow(
              color:      Colors.black.withOpacity(0.3),
              blurRadius: 12, offset: const Offset(0, 4),
            ),
          ],
        ),
        child: Material(
          color: Colors.transparent,
          child: InkWell(
            borderRadius: BorderRadius.circular(16),
            onTap: () => context.pushNamed('books', pathParameters: {'testamentId': '${testament.id}'}),
            splashColor: AppColors.primaryGlow,
            child: Padding(
              padding: const EdgeInsets.all(24),
              child: Directionality(
                textDirection: TextDirection.rtl,
                child: Row(
                  children: [
                    // Icon + accent bar
                    Container(
                      width: 56, height: 56,
                      decoration: BoxDecoration(
                        color:        accent.withOpacity(0.12),
                        border:       Border.all(color: accent.withOpacity(0.3)),
                        borderRadius: BorderRadius.circular(14),
                      ),
                      child: Center(child: Text(icon, style: const TextStyle(fontSize: 26))),
                    ),
                    const SizedBox(width: 20),

                    // Text
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            testament.nameAr,
                            style: AppTheme.arabicLabel(size: 20),
                          ),
                          const SizedBox(height: 4),
                          Directionality(
                            textDirection: TextDirection.ltr,
                            child: Text(
                              testament.nameEn,
                              style: TextStyle(
                                color:    AppColors.textSecondary,
                                fontSize: 14,
                                fontWeight: FontWeight.w500,
                              ),
                            ),
                          ),
                          const SizedBox(height: 6),
                          Row(
                            children: [
                              _pill(isOT ? 'عبري' : 'يوناني', accent),
                              const SizedBox(width: 8),
                              _pill(isOT ? '39 سفر' : '27 سفر', AppColors.textMuted),
                            ],
                          ),
                        ],
                      ),
                    ),

                    Icon(Icons.chevron_left_rounded, color: AppColors.textMuted),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _pill(String text, Color color) => Container(
    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
    decoration: BoxDecoration(
      color:        color.withOpacity(0.1),
      borderRadius: BorderRadius.circular(100),
      border:       Border.all(color: color.withOpacity(0.25)),
    ),
    child: Text(text, style: TextStyle(color: color, fontSize: 11, fontWeight: FontWeight.w600)),
  );
}

// ── Info Card ─────────────────────────────────────────────────────────────
class _InfoCard extends StatelessWidget {
  const _InfoCard();
  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: AppColors.primaryGlow,
        border: Border.all(color: AppColors.primary.withOpacity(0.3)),
        borderRadius: BorderRadius.circular(12),
      ),
      child: Directionality(
        textDirection: TextDirection.rtl,
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text('💡', style: TextStyle(fontSize: 20)),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    'إرشادات وتنبيهات هامة',
                    style: TextStyle(
                      color: AppColors.primaryText,
                      fontSize: 14,
                      fontWeight: FontWeight.bold,
                    ),
                  ),
                  const SizedBox(height: 8),
                  Text(
                    '• دراسة الكلمات والنص الأصلي: تعرض شاشة القراءة النص الكتابي الأصلي الكامل لكل آية (العبري المشكول للعهد القديم، واليوناني للعهد الجديد) بالتوازي مع ترجمة الفانديك. وعند الضغط على أي آية يُعرض تحليل دقيق يربط كل لفظة بجذرها المعجمي والشرح اللاهوتي في قاموس سترونج.\n\n'
                    '• النطق المكتوب والمسموع (تنويه لغوي): تعتمد الكتابة والنقحرة العربية في التطبيق وقاموس سترونج «النطق التوراتي السامي الأصيل»؛ حيث يُكتب حرف الحيت التوراتي (ח) بحرف «ح» الحلقي الفصيح (مثل: حَنُوخ، حَايِيم، حَسَد) تمييزاً له عن حرف الخاف (כ/ך - خ)، بينما يعكس الاستماع الصوتي عبر زر الصوت النطق العبري المعاصر المتاح آلياً.\n\n'
                    '• العمل بدون إنترنت (أوفلاين): يعمل التطبيق بكامل وظائفه لقراءة كافة الأسفار والآيات الـ 31,102 آية، والبحث الشامل، وتصفح قاموس سترونج بالكامل بدون الحاجة لأي اتصال بالإنترنت، بينما يتطلب الاستماع للنطق الصوتي للكلمات فقط وجود اتصال بالإنترنت.',
                    style: TextStyle(
                      color: AppColors.textSecondary,
                      fontSize: 12,
                      height: 1.6,
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

// ── Shared helpers ─────────────────────────────────────────────────────────
class _LoadingCenter extends StatelessWidget {
  const _LoadingCenter();
  @override
  Widget build(BuildContext context) => Center(
    child: Padding(
      padding: const EdgeInsets.all(48),
      child: CircularProgressIndicator(color: AppColors.primary, strokeWidth: 2),
    ),
  );
}

class _ErrorWidget extends StatelessWidget {
  final String message;
  final VoidCallback onRetry;
  const _ErrorWidget(this.message, {required this.onRetry});
  @override
  Widget build(BuildContext context) => Center(
    child: Padding(
      padding: const EdgeInsets.all(32),
      child: Column(
        children: [
          const Text('⚠', style: TextStyle(fontSize: 40)),
          const SizedBox(height: 12),
          Text(message, style: TextStyle(color: AppColors.textSecondary), textAlign: TextAlign.center),
          const SizedBox(height: 16),
          ElevatedButton(onPressed: onRetry, child: const Text('إعادة المحاولة')),
        ],
      ),
    ),
  );
}

// ── Grid Background Painter ────────────────────────────────────────────────
class _GridPainter extends CustomPainter {
  @override
  void paint(Canvas canvas, Size size) {
    final paint = Paint()
      ..color  = AppColors.primary.withOpacity(0.04)
      ..strokeWidth = 1;
    const step = 48.0;
    for (double x = 0; x < size.width; x += step) {
      canvas.drawLine(Offset(x, 0), Offset(x, size.height), paint);
    }
    for (double y = 0; y < size.height; y += step) {
      canvas.drawLine(Offset(0, y), Offset(size.width, y), paint);
    }
  }
  @override
  bool shouldRepaint(_) => false;
}

// ── In-App Update Banner ───────────────────────────────────────────────────
class _UpdateBanner extends StatelessWidget {
  final UpdateProvider update;
  const _UpdateBanner({required this.update});

  @override
  Widget build(BuildContext context) {
    final info = update.updateInfo;
    final tag = info?.latestTag ?? '';
    final isDownloading = update.isDownloading;
    final isDownloaded = update.isDownloaded;
    final progress = (update.downloadProgress * 100).toInt();

    return Padding(
      padding: const EdgeInsets.fromLTRB(20, 16, 20, 0),
      child: Container(
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(
          gradient: const LinearGradient(
            colors: [Color(0xFF0F2027), Color(0xFF203A43), Color(0xFF2C5364)],
            begin: Alignment.topLeft,
            end: Alignment.bottomRight,
          ),
          borderRadius: BorderRadius.circular(16),
          border: Border.all(color: const Color(0xFF38BDF8).withOpacity(0.4)),
          boxShadow: [
            BoxShadow(
              color: Colors.black.withOpacity(0.3),
              blurRadius: 10,
              offset: const Offset(0, 4),
            ),
          ],
        ),
        child: Directionality(
          textDirection: TextDirection.rtl,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  const Icon(Icons.system_update_rounded, color: Color(0xFF38BDF8), size: 24),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Text(
                      'تحديث جديد متاح ($tag)',
                      style: const TextStyle(
                        color: Colors.white,
                        fontWeight: FontWeight.bold,
                        fontSize: 15,
                      ),
                    ),
                  ),
                  IconButton(
                    icon: const Icon(Icons.close_rounded, color: Colors.white70, size: 20),
                    onPressed: update.dismissUpdate,
                    padding: EdgeInsets.zero,
                    constraints: const BoxConstraints(),
                  ),
                ],
              ),
              const SizedBox(height: 8),
              if (update.downloadError != null)
                Text(update.downloadError!,
                    style: const TextStyle(color: Colors.amberAccent, fontSize: 13)),
              if (isDownloading) ...[
                Text(
                  'جارٍ تنزيل التحديث في الخلفية ($progress%)...',
                  style: const TextStyle(color: Colors.white70, fontSize: 13),
                ),
                const SizedBox(height: 8),
                ClipRRect(
                  borderRadius: BorderRadius.circular(8),
                  child: LinearProgressIndicator(
                    value: update.downloadProgress > 0 ? update.downloadProgress : null,
                    backgroundColor: Colors.white12,
                    valueColor: const AlwaysStoppedAnimation<Color>(Color(0xFF38BDF8)),
                    minHeight: 6,
                  ),
                ),
              ] else if (isDownloaded) ...[
                const Text(
                  'تم التحقق من التحديث. اضغط تثبيت الآن ثم وافق على رسالة Android.',
                  style: TextStyle(color: Colors.white70, fontSize: 13),
                ),
                const SizedBox(height: 12),
                Row(
                  children: [
                    Expanded(
                      child: ElevatedButton.icon(
                        style: ElevatedButton.styleFrom(
                          backgroundColor: const Color(0xFF10B981),
                          foregroundColor: Colors.white,
                          padding: const EdgeInsets.symmetric(vertical: 10),
                          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                        ),
                        icon: const Icon(Icons.install_mobile_rounded, size: 18),
                        label: const Text('تثبيت الآن', style: TextStyle(fontWeight: FontWeight.bold)),
                        onPressed: () => update.installDownloadedApk(),
                      ),
                    ),
                    const SizedBox(width: 8),
                    ElevatedButton.icon(
                      style: ElevatedButton.styleFrom(
                        backgroundColor: const Color(0xFF0284C7),
                        foregroundColor: Colors.white,
                        padding: const EdgeInsets.symmetric(vertical: 10, horizontal: 12),
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                      ),
                      icon: const Icon(Icons.open_in_browser_rounded, size: 18),
                      label: const Text('إعادة المحاولة'),
                      onPressed: () => update.startDownload(),
                    ),
                  ],
                ),
              ] else ...[
                const Text(
                  'يتضمن هذا الإصدار أحدث التحسينات والتصحيحات اللغوية.',
                  style: TextStyle(color: Colors.white70, fontSize: 13),
                ),
                const SizedBox(height: 12),
                Row(
                  children: [
                    Expanded(
                      child: ElevatedButton.icon(
                        style: ElevatedButton.styleFrom(
                          backgroundColor: const Color(0xFF0284C7),
                          foregroundColor: Colors.white,
                          padding: const EdgeInsets.symmetric(vertical: 10),
                          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                        ),
                        icon: const Icon(Icons.download_rounded, size: 18),
                        label: const Text('تنزيل وتثبيت التحديث', style: TextStyle(fontWeight: FontWeight.bold)),
                        onPressed: () => update.startDirectUpdate(),
                      ),
                    ),
                    const SizedBox(width: 8),
                    ElevatedButton.icon(
                      style: ElevatedButton.styleFrom(
                        backgroundColor: Colors.white10,
                        foregroundColor: Colors.white,
                        padding: const EdgeInsets.symmetric(vertical: 10, horizontal: 12),
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                      ),
                      icon: const Icon(Icons.open_in_browser_rounded, size: 18),
                      label: const Text('إعادة المحاولة'),
                      onPressed: () => update.startDownload(),
                    ),
                  ],
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}
