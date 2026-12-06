// lib/providers/update_provider.dart
// ─────────────────────────────────────────────────────────────────────────────
// State management provider for in-app updates with real-time download progress.
// ─────────────────────────────────────────────────────────────────────────────

import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../core/services/update_service.dart';

class UpdateProvider extends ChangeNotifier {
  final UpdateService _service;
  static const String _autoDownloadKey = 'pref_auto_download_updates';

  UpdateInfo? _updateInfo;
  bool _isDismissed = false;
  bool _isChecking = false;
  bool _isDownloading = false;
  bool _isDownloaded = false;
  bool _autoDownload = true;
  double _downloadProgress = 0.0;
  String? _downloadError;
  late final Future<void> _preferencesReady;
  DateTime? _lastCheck;
  bool _disposed = false;

  UpdateProvider({UpdateService? service})
      : _service = service ?? UpdateService.instance {
    _preferencesReady = _loadPreferences();
  }

  UpdateInfo? get updateInfo => _isDismissed ? null : _updateInfo;
  bool get hasUpdate => (_updateInfo?.hasUpdate ?? false) && !_isDismissed;
  bool get isChecking => _isChecking;
  bool get isDownloading => _isDownloading;
  bool get isDownloaded => _isDownloaded;
  bool get autoDownload => _autoDownload;
  double get downloadProgress => _downloadProgress;
  String? get downloadError => _downloadError;

  Future<void> _loadPreferences() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      _autoDownload = prefs.getBool(_autoDownloadKey) ?? true;
      notifyListeners();
    } catch (_) {}
  }

  Future<void> setAutoDownload(bool enabled) async {
    _autoDownload = enabled;
    notifyListeners();
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setBool(_autoDownloadKey, enabled);
    } catch (_) {}
  }

  Future<void> checkForUpdates({
    void Function(String version)? onUpdateStarting,
    void Function()? onUpdateReady,
  }) async {
    if (UpdateService.disableAutoUpdate) {
      return;
    }
    await _preferencesReady;
    if (_disposed || _isChecking || _isDownloading) return;
    if (_isDownloaded && _service.awaitingInstallPermission) {
      await _service.resumePendingInstall();
      return;
    }
    if (_lastCheck != null &&
        DateTime.now().difference(_lastCheck!) < const Duration(minutes: 1)) return;
    _lastCheck = DateTime.now();
    _isChecking = true;
    notifyListeners();

    try {
      final found = await _service.checkForUpdate();
      if (_disposed) return;
      if ((found != null || _service.lastCheckSucceeded) &&
          found?.latestBuildNumber != _updateInfo?.latestBuildNumber) {
        _isDownloaded = false;
        _isDismissed = false;
      }
      if (found != null || _service.lastCheckSucceeded) _updateInfo = found;
    } catch (_) {}

    _isChecking = false;
    notifyListeners();

    // Automatically trigger background download if connected & update is available
    if ((_updateInfo?.hasUpdate ?? false) && _autoDownload &&
        !_isDownloading && !_isDownloaded &&
        await _service.canAutoDownload()) {
      if (onUpdateStarting != null && _updateInfo?.latestTag != null) {
        onUpdateStarting(_updateInfo!.latestTag);
      }
      final ok = await startDirectUpdate(installAfterDownload: false);
      if (ok && onUpdateReady != null) {
        onUpdateReady();
      }
    }
  }

  void dismissUpdate() {
    _isDismissed = true;
    notifyListeners();
  }

  Future<bool> startDirectUpdate({bool installAfterDownload = true}) async {
    if (UpdateService.disableAutoUpdate) return false;
    if (_disposed || _isDownloading || _updateInfo?.hasUpdate != true) return false;
    _isDownloading = true;
    _downloadProgress = 0.0;
    _downloadError = null;
    notifyListeners();

    final success = await _service.downloadAndInstallApk(
      url: _updateInfo?.downloadUrl,
      installAfterDownload: installAfterDownload,
      onProgress: (p) {
        _downloadProgress = p;
        notifyListeners();
      },
    );

    _isDownloading = false;
    if (success) {
      _isDownloaded = true;
    } else {
      _downloadError = 'تعذر تنزيل التحديث تلقائياً';
    }
    notifyListeners();
    return success;
  }

  Future<bool> installDownloadedApk() async {
    if (UpdateService.disableAutoUpdate) return false;
    final success = await _service.openDownloadedApk(_updateInfo?.downloadUrl);
    if (!success) {
      _downloadError = 'تعذر فتح شاشة التثبيت. يمكنك إعادة المحاولة دون حذف التطبيق.';
      notifyListeners();
    }
    return success;
  }

  Future<bool> startDownload() async {
    if (UpdateService.disableAutoUpdate) return false;
    return startDirectUpdate();
  }

  @override
  void notifyListeners() {
    if (!_disposed) super.notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    super.dispose();
  }
}
