import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'package:crypto/crypto.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:http/http.dart' as http;
import 'package:path/path.dart' as p;
import 'package:path_provider/path_provider.dart';

class UpdateInfo {
  final String latestTag, releaseName, releaseNotes, downloadUrl, sha256;
  final int latestBuildNumber, sizeBytes;
  final bool hasUpdate;
  const UpdateInfo({
    required this.latestTag,
    required this.latestBuildNumber,
    required this.releaseName,
    required this.releaseNotes,
    required this.downloadUrl,
    required this.hasUpdate,
    required this.sha256,
    required this.sizeBytes,
  });
}

/// Direct APK updates only; Play builds disable this service AND its native API.
class UpdateService {
  UpdateService._();
  static final UpdateService instance = UpdateService._();
  @visibleForTesting
  UpdateService.forTesting({
    required http.Client Function() clientFactory,
    required Future<Directory> Function() temporaryDirectory,
    MethodChannel channel = const MethodChannel('arabic_bible_study/updates'),
  }) : _clientFactory = clientFactory,
       _temporaryDirectory = temporaryDirectory, _channel = channel;

  static const currentBuildNumber =
      int.fromEnvironment('APP_BUILD_NUMBER', defaultValue: 393);
  static const currentVersionName = 'v1.0.$currentBuildNumber';
  static const disableAutoUpdate =
      bool.fromEnvironment('DISABLE_AUTO_UPDATE', defaultValue: true);
  static const _repository = 'manalattia80-web/arabic-bible-study';
  static const _api =
      'https://api.github.com/repos/$_repository/releases?per_page=50';
  static const _headers = {
    'Accept': 'application/vnd.github+json',
    'User-Agent': 'ArabicBibleStudy-Updater',
  };
  static final _shaPattern = RegExp(r'^[0-9a-fA-F]{64}$');
  http.Client Function() _clientFactory = http.Client.new;
  Future<Directory> Function() _temporaryDirectory = getTemporaryDirectory;
  MethodChannel _channel = const MethodChannel('arabic_bible_study/updates');
  UpdateInfo? _selected;
  bool _busy = false;
  bool awaitingInstallPermission = false;
  bool lastCheckSucceeded = false;

  @visibleForTesting
  static bool isReleaseAssetUrl(String url, String tag) {
    final u = Uri.tryParse(url);
    return u != null && u.scheme == 'https' && u.host == 'github.com' &&
        u.userInfo.isEmpty && !u.hasPort && !u.hasQuery && !u.hasFragment &&
        u.pathSegments.length == 6 &&
        u.pathSegments.take(4).join('/') == '$_repository/releases/download' &&
        u.pathSegments[4] == tag && u.pathSegments[5].endsWith('.apk');
  }

  /// The highest stable published build, with a version-pinned, hashed APK.
  @visibleForTesting
  static UpdateInfo? selectRelease(dynamic payload, int installedBuild) {
    if (payload is! List) return null;
    UpdateInfo? newest;
    for (final row in payload) {
      if (row is! Map || row['draft'] != false || row['prerelease'] != false) continue;
      final tag = row['tag_name'];
      if (tag is! String) continue;
      final m = RegExp(r'^v1\.0\.(\d+)$').firstMatch(tag);
      final build = m == null ? null : int.tryParse(m.group(1)!);
      if (build == null || build <= installedBuild ||
          (newest != null && build <= newest.latestBuildNumber)) continue;
      final assets = row['assets'];
      if (assets is! List) continue;
      for (final asset in assets) {
        if (asset is! Map || asset['state'] != 'uploaded') continue;
        final name = asset['name'];
        if (name != 'arabic-bible-study-v$build.apk' &&
            name != 'arabic-bible-study-app.apk') continue;
        final url = asset['browser_download_url'];
        final digest = asset['digest'];
        final size = asset['size'];
        if (url is! String || !isReleaseAssetUrl(url, tag) ||
            digest is! String || !digest.startsWith('sha256:') ||
            !_shaPattern.hasMatch(digest.substring(7)) ||
            size is! int || size <= 0 || size > 1024 * 1024 * 1024) continue;
        newest = UpdateInfo(
          latestTag: tag, latestBuildNumber: build,
          releaseName: row['name'] is String ? row['name'] : 'تحديث جديد',
          releaseNotes: row['body'] is String ? row['body'] : '',
          downloadUrl: url, hasUpdate: true,
          sha256: digest.substring(7).toLowerCase(), sizeBytes: size,
        );
        break;
      }
    }
    return newest;
  }

  Future<UpdateInfo?> checkForUpdate() async {
    if (disableAutoUpdate) return null;
    lastCheckSucceeded = false;
    final client = _clientFactory();
    try {
      final state = await _channel.invokeMapMethod<String, dynamic>('status');
      final installed = state?['buildNumber'];
      if (state?['enabled'] != true || installed is! int) return null;
      final res = await client.get(Uri.parse(_api), headers: _headers)
          .timeout(const Duration(seconds: 8));
      if (res.statusCode != 200) return null;
      final payload = jsonDecode(res.body);
      if (payload is! List) return null;
      lastCheckSucceeded = true;
      _selected = selectRelease(payload, installed);
      return _selected;
    } catch (e) {
      debugPrint('Update check unavailable: $e');
      return null; // Bible reading remains available offline.
    } finally { client.close(); }
  }

  Future<bool> canAutoDownload() async {
    if (disableAutoUpdate) return false;
    try {
      final state = await _channel.invokeMapMethod<String, dynamic>('status');
      return state?['enabled'] == true && state?['unmetered'] == true;
    } catch (_) { return false; }
  }

  Future<File> _apkFile(UpdateInfo info) async {
    final dir = Directory(p.join((await _temporaryDirectory()).path, 'updates'));
    await dir.create(recursive: true);
    return File(p.join(dir.path,
        'update-${info.latestBuildNumber}-${info.sha256.substring(0, 16)}.apk'));
  }

  Future<bool> _verify(File file, UpdateInfo info) async {
    if (!await file.exists() || await file.length() != info.sizeBytes) return false;
    if ((await sha256.bind(file.openRead()).first).toString() != info.sha256) return false;
    return await _channel.invokeMethod<bool>('verifyApk', {
      'path': file.path, 'buildNumber': info.latestBuildNumber,
    }) == true;
  }

  Future<bool> downloadAndInstallApk({
    String? url, required void Function(double progress) onProgress,
    bool installAfterDownload = true,
  }) async {
    if (disableAutoUpdate || _busy) return false;
    final info = _selected;
    if (info == null || (url != null && url != info.downloadUrl)) return false;
    _busy = true;
    http.Client? client;
    IOSink? sink;
    File? partial;
    try {
      final file = await _apkFile(info);
      if (!await _verify(file, info)) {
        if (await file.exists()) await file.delete();
        partial = File('${file.path}.part');
        if (await partial.exists()) await partial.delete();
        client = _clientFactory();
        final res = await client.send(http.Request('GET', Uri.parse(info.downloadUrl))
          ..headers.addAll(_headers)).timeout(const Duration(seconds: 15));
        if (res.statusCode != 200 ||
            (res.contentLength != null && res.contentLength != info.sizeBytes)) {
          throw const FormatException('حجم حزمة التحديث غير مطابق');
        }
        var received = 0;
        sink = partial.openWrite();
        await for (final chunk in res.stream.timeout(const Duration(seconds: 30))) {
          received += chunk.length;
          if (received > info.sizeBytes) throw const FormatException('حجم التحديث غير مطابق');
          sink.add(chunk);
          onProgress(received / info.sizeBytes);
        }
        await sink.flush();
        await sink.close();
        sink = null;
        if (!await _verify(partial, info)) {
          throw const FormatException('تعذر التحقق من سلامة التحديث أو توقيعه');
        }
        await partial.rename(file.path);
        partial = null;
      }
      onProgress(1);
      if (installAfterDownload) await openDownloadedApk(info.downloadUrl);
      return true; // Verified download, not a claim that Android installed it.
    } catch (e) {
      debugPrint('Verified update download failed: $e');
      return false;
    } finally {
      if (sink != null) { try { await sink.close(); } catch (_) {} }
      if (partial != null) {
        try { if (await partial.exists()) await partial.delete(); } catch (_) {}
      }
      client?.close();
      _busy = false;
    }
  }

  Future<bool> openDownloadedApk([String? url]) async {
    if (disableAutoUpdate) return false;
    final info = _selected;
    if (info == null || (url != null && url != info.downloadUrl)) return false;
    try {
      final file = await _apkFile(info);
      if (!await _verify(file, info)) return false;
      final result = await _channel.invokeMethod<String>('installApk', {
        'path': file.path, 'buildNumber': info.latestBuildNumber,
      });
      awaitingInstallPermission = result == 'permission_required';
      return result == 'installer_opened' || awaitingInstallPermission;
    } catch (_) { return false; }
  }

  Future<bool> resumePendingInstall() async {
    if (disableAutoUpdate || !awaitingInstallPermission) return false;
    awaitingInstallPermission = false;
    try {
      final status = await _channel.invokeMapMethod<String, dynamic>('status');
      if (status?['canInstall'] != true) return false;
      return openDownloadedApk();
    } catch (_) { return false; }
  }

  // Old UI callers use the same verified path, never a browser bypass.
  Future<bool> launchDownloadUrl([String? url]) =>
      downloadAndInstallApk(url: url, onProgress: (_) {});
}
