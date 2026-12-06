import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:arabic_bible_study/core/services/update_service.dart';
import 'package:arabic_bible_study/providers/update_provider.dart';

class FakeUpdates extends UpdateService {
  FakeUpdates() : super.forTesting(
    clientFactory: () => MockClient((_) => throw StateError('Unexpected HTTP')),
    temporaryDirectory: () async => Directory.systemTemp,
  );
  var downloads = 0;
  var unmetered = true;
  bool? installedImmediately;
  @override
  Future<UpdateInfo?> checkForUpdate() async => UpdateInfo(
    latestTag: 'v1.0.394', latestBuildNumber: 394, releaseName: 'Update',
    releaseNotes: '', downloadUrl: 'https://example.test/update.apk',
    hasUpdate: true, sha256: List.filled(64, 'a').join(), sizeBytes: 4,
  );
  @override
  Future<bool> canAutoDownload() async => unmetered;
  @override
  Future<bool> downloadAndInstallApk({String? url,
    required void Function(double progress) onProgress,
    bool installAfterDownload = true}) async {
    downloads++; installedImmediately = installAfterDownload;
    onProgress(1); return true;
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  test('waits for saved auto-download preference before downloading', () async {
    SharedPreferences.setMockInitialValues({'pref_auto_download_updates': false});
    final service = FakeUpdates();
    final provider = UpdateProvider(service: service);
    await provider.checkForUpdates();
    expect(provider.hasUpdate, isTrue);
    expect(service.downloads, 0);
    provider.dispose();
  }, skip: UpdateService.disableAutoUpdate);

  test('automatic download is limited to unmetered connections', () async {
    SharedPreferences.setMockInitialValues({});
    final service = FakeUpdates()..unmetered = false;
    final provider = UpdateProvider(service: service);
    await provider.checkForUpdates();
    expect(provider.hasUpdate, isTrue);
    expect(service.downloads, 0);
    provider.dispose();
  }, skip: UpdateService.disableAutoUpdate);

  test('automatic download does not open installer or download twice', () async {
    SharedPreferences.setMockInitialValues({});
    final service = FakeUpdates();
    final provider = UpdateProvider(service: service);
    await provider.checkForUpdates();
    await provider.checkForUpdates();
    expect(service.downloads, 1);
    expect(service.installedImmediately, isFalse);
    expect(provider.isDownloaded, isTrue);
    provider.dispose();
  }, skip: UpdateService.disableAutoUpdate);
}
