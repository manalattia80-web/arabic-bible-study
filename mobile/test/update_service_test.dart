import 'dart:convert';
import 'dart:io';
import 'package:crypto/crypto.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:arabic_bible_study/core/services/update_service.dart';

Map<String, dynamic> release(int build, {String? hash, int size = 4}) => {
  'tag_name': 'v1.0.$build', 'name': 'Update $build', 'body': '',
  'draft': false, 'prerelease': false,
  'assets': [{
    'name': 'arabic-bible-study-v$build.apk', 'state': 'uploaded',
    'browser_download_url': 'https://github.com/manalattia80-web/arabic-bible-study/releases/download/v1.0.$build/arabic-bible-study-v$build.apk',
    'digest': 'sha256:${hash ?? List.filled(64, 'a').join()}', 'size': size,
  }],
};

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  test('chooses the highest complete stable release, not API row order', () {
    final beta = release(999)..['prerelease'] = true;
    final draft = release(998)..['draft'] = true;
    expect(UpdateService.selectRelease([release(394), beta, release(396), draft,
      release(395)], 393)?.latestBuildNumber, 396);
  });
  test('equal and older builds never replace an installed build', () {
    expect(UpdateService.selectRelease([release(393), release(382)], 393), isNull);
  });
  test('rejects absent APKs, missing hashes and malformed digests', () {
    final missing = release(394)..['assets'] = [];
    final bad = release(395, hash: 'broken');
    final noDigest = release(396);
    (noDigest['assets'] as List).first.remove('digest');
    expect(UpdateService.selectRelease([missing, bad, noDigest], 393), isNull);
  });
  test('requires the exact HTTPS repository, release and APK filename', () {
    const good = 'https://github.com/manalattia80-web/arabic-bible-study/releases/download/v1.0.394/arabic-bible-study-v394.apk';
    expect(UpdateService.isReleaseAssetUrl(good, 'v1.0.394'), isTrue);
    for (final bad in [good.replaceFirst('https:', 'http:'),
      good.replaceFirst('github.com', 'github.com.evil.test'),
      good.replaceFirst('manalattia80-web', 'another-owner'), '$good?redirect=1']) {
      expect(UpdateService.isReleaseAssetUrl(bad, 'v1.0.394'), isFalse);
    }
    expect(UpdateService.isReleaseAssetUrl(good, 'v1.0.395'), isFalse);
  });

  group('verified APK channel', () {
    const channel = MethodChannel('arabic_bible_study/updates');
    late Directory temporary;
    late UpdateService service;
    late List<int> bytes;
    late Map<String, dynamic> candidate;
    var nativeValid = true;
    var installedBuild = 393;
    var downloads = 0;
    var installerCalls = 0;
    var canInstall = true;
    var offline = false;
    var nativeStatus = 'installer_opened';

    setUp(() async {
      temporary = await Directory.systemTemp.createTemp('verified-update-test-');
      bytes = [80, 75, 3, 4];
      candidate = release(394, hash: sha256.convert(bytes).toString());
      nativeValid = true; installedBuild = 393; downloads = 0;
      installerCalls = 0; canInstall = true; offline = false;
      nativeStatus = 'installer_opened';
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(channel, (call) async {
        if (call.method == 'status') return {
          'enabled': true, 'buildNumber': installedBuild,
          'unmetered': true, 'canInstall': canInstall,
        };
        if (call.method == 'verifyApk') return nativeValid;
        if (call.method == 'installApk') { installerCalls++; return nativeStatus; }
        throw MissingPluginException();
      });
      service = UpdateService.forTesting(
        clientFactory: () => MockClient((request) async {
          if (offline) throw const SocketException('offline');
          if (request.url.host == 'api.github.com') {
            return http.Response(jsonEncode([candidate]), 200);
          }
          downloads++;
          return http.Response.bytes(bytes, 200);
        }),
        temporaryDirectory: () async => temporary,
      );
    });
    tearDown(() async {
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(channel, null);
      await temporary.delete(recursive: true);
    });

    test('uses the actually installed version, not a compile-time fallback', () async {
      installedBuild = 394;
      expect(await service.checkForUpdate(), isNull);
    });
    test('offline check does not block or crash reading', () async {
      offline = true;
      expect(await service.checkForUpdate(), isNull);
      expect(downloads, 0);
    });
    test('background download verifies bytes without opening the installer', () async {
      expect(await service.checkForUpdate(), isNotNull);
      expect(await service.downloadAndInstallApk(onProgress: (_) {},
        installAfterDownload: false), isTrue);
      expect(installerCalls, 0);
      expect(await service.openDownloadedApk(), isTrue);
      expect(installerCalls, 1);
      expect(await service.downloadAndInstallApk(onProgress: (_) {},
        installAfterDownload: false), isTrue);
      expect(downloads, 1); // Reuses verified bytes, does not fetch 175 MB again.
    });
    test('checksum mismatch rejects installer and removes partial bytes', () async {
      await service.checkForUpdate();
      bytes = [0, 0, 0, 0];
      expect(await service.downloadAndInstallApk(onProgress: (_) {}), isFalse);
      expect(installerCalls, 0);
      expect(await Directory('${temporary.path}/updates').list().length, 0);
    });
    test('native rejection of signature or package prevents installation', () async {
      await service.checkForUpdate(); nativeValid = false;
      expect(await service.downloadAndInstallApk(onProgress: (_) {}), isFalse);
      expect(installerCalls, 0);
    });
    test('a truncated response is removed and can be retried', () async {
      await service.checkForUpdate(); bytes = [80, 75];
      expect(await service.downloadAndInstallApk(onProgress: (_) {}), isFalse);
      bytes = [80, 75, 3, 4];
      expect(await service.downloadAndInstallApk(onProgress: (_) {}), isTrue);
    });
    test('permission refusal does not reopen Settings in a resume loop', () async {
      await service.checkForUpdate(); nativeStatus = 'permission_required';
      await service.downloadAndInstallApk(onProgress: (_) {});
      canInstall = false;
      expect(service.awaitingInstallPermission, isTrue);
      expect(await service.resumePendingInstall(), isFalse);
      expect(service.awaitingInstallPermission, isFalse);
      expect(installerCalls, 1);
    });
  }, skip: UpdateService.disableAutoUpdate ? 'APK channel explicitly disabled' : false);
}
