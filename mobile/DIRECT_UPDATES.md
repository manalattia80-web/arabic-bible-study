# GitHub APK updates

The phone-tested database remains v393. This change adds app updates only and
does not promote the isolated Engine v1.13.1 database.

On launch and on return to the app, the home screen checks published **stable**
GitHub releases. Only a newer v1.0.N release with an uploaded direct APK and a
GitHub SHA-256 digest is eligible. Drafts, prereleases, Actions artifacts, ZIPs,
missing digests, wrong repositories and older builds are not offered.

Automatic downloads respect the saved preference and require an unmetered
connection. Metered users can press the update button. The app checks the exact
byte count and SHA-256, and Android checks package identity, increasing version
code and both installed/candidate certificates against the existing private-key
pin. Network failure leaves Bible reading available. Partial downloads are
removed; a verified cached APK is reused on retry.

Installation always needs Android confirmation. On Android 8+, the user may
first need to allow installation from this app. Returning after refusing that
permission does not trap the user in a Settings loop.

## Build and acceptance

1. Run `Build GitHub APK with Verified Direct Updates` manually on this branch
   with a new build number (394 is the suggested first number). It requires the
   existing four PLAY_* secrets and never substitutes a temporary signing key.
2. Install that first APK manually **over v393**, preserving app data. Existing
   v393 packages have updates compiled out, so they cannot bootstrap themselves.
3. Verify reading offline, saved preferences, history, update banner, permission
   refusal/approval, interrupted-download retry and upgrade using the same key.
4. Only after phone acceptance, publish the **same tested APK** (no rebuilding)
   and its checksum in a stable GitHub Release named v1.0.N. The APK asset name
   must be `arabic-bible-study-vN.apk` (the older app.apk name is also accepted).
   Keep prior releases intact. Users then receive future releases in the app.

The build workflow intentionally uploads a private Actions artifact for testing;
it does not publish a release or silently deploy an untested update.

## Play channel

Continue using the Play preparation workflow with DISABLE_AUTO_UPDATE=true and
without ENABLE_DIRECT_APK_UPDATES. The main manifest retains the explicit
REQUEST_INSTALL_PACKAGES removal marker; the native bridge is disabled by
default. The opt-in APK build generates a separate manifest with the permission.
An opt-in direct-update AAB build is rejected by Gradle. Use Play's own update
mechanism if this app is distributed through Play later.

## Validation status

The source change includes parser, integrity, offline, cached-download, native
rejection, permission-resume and provider-preference tests. They must pass in
the new workflow in both Play-disabled and direct-APK modes before this is
considered a tested phone build. No new APK has been built or signed locally.
