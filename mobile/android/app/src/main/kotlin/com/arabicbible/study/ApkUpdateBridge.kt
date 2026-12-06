package com.arabicbible.study

import android.content.Intent
import android.content.Context
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.net.ConnectivityManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import io.flutter.embedding.android.FlutterActivity
import io.flutter.plugin.common.BinaryMessenger
import io.flutter.plugin.common.MethodChannel
import java.io.File
import java.security.MessageDigest

/** A user-confirmed installer, enabled only in the separately built GitHub APK. */
class ApkUpdateBridge(private val activity: FlutterActivity, messenger: BinaryMessenger) {
    private val channel = MethodChannel(messenger, "arabic_bible_study/updates")
    private val pm get() = activity.packageManager
    private val approvedSigner = "ba860e2c9726b1fb3e5980aadee58143eaaf5eb566eef8908d0575c41c70e600"

    @Suppress("DEPRECATION")
    private val signatureFlags get() = PackageManager.GET_META_DATA or
        (if (Build.VERSION.SDK_INT >= 28)
            PackageManager.GET_SIGNING_CERTIFICATES else PackageManager.GET_SIGNATURES)

    @Suppress("DEPRECATION")
    private fun build(info: PackageInfo): Long = if (Build.VERSION.SDK_INT >= 28)
        info.longVersionCode else info.versionCode.toLong()

    @Suppress("DEPRECATION")
    private fun signers(info: PackageInfo): Set<String> {
        val signatures = if (Build.VERSION.SDK_INT >= 28)
            info.signingInfo?.apkContentsSigners else info.signatures
        return signatures.orEmpty().map { signature ->
            MessageDigest.getInstance("SHA-256").digest(signature.toByteArray())
                .joinToString("") { "%02x".format(it.toInt() and 255) }
        }.toSet()
    }

    @Suppress("DEPRECATION")
    private fun installed(): PackageInfo = pm.getPackageInfo(activity.packageName, signatureFlags)

    private fun enabled(): Boolean = BuildConfig.DIRECT_APK_UPDATES &&
        signers(installed()) == setOf(approvedSigner)

    private fun canInstall(): Boolean = Build.VERSION.SDK_INT < 26 || pm.canRequestPackageInstalls()

    private fun verifiedApk(path: String?, expectedBuild: Long?): File? {
        if (!enabled() || path == null || expectedBuild == null) return null
        val file = File(path).canonicalFile
        val allowed = File(activity.cacheDir, "updates").canonicalFile
        if (file.parentFile != allowed || !file.isFile || !file.name.startsWith("update-")) return null
        @Suppress("DEPRECATION")
        val candidate = pm.getPackageArchiveInfo(file.path, signatureFlags) ?: return null
        val current = installed()
        if (candidate.packageName != activity.packageName || build(candidate) != expectedBuild ||
            expectedBuild <= build(current) || signers(candidate) != setOf(approvedSigner) ||
            signers(candidate) != signers(current) ||
            candidate.applicationInfo?.metaData?.getBoolean("com.arabicbible.study.DIRECT_UPDATES") != true) return null
        return file
    }

    @Suppress("DEPRECATION")
    fun register() {
        channel.setMethodCallHandler { call, result ->
            try {
                when (call.method) {
                    "status" -> {
                        val network = activity.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
                        result.success(mapOf(
                            "enabled" to enabled(), "buildNumber" to build(installed()),
                            "canInstall" to canInstall(),
                            "unmetered" to (network != null && network.activeNetworkInfo?.isConnected == true &&
                                !network.isActiveNetworkMetered)
                        ))
                    }
                    "verifyApk" -> result.success(verifiedApk(
                        call.argument<String>("path"), call.argument<Number>("buildNumber")?.toLong()
                    ) != null)
                    "installApk" -> {
                        val file = verifiedApk(call.argument<String>("path"),
                            call.argument<Number>("buildNumber")?.toLong())
                        if (file == null) {
                            result.error("INVALID_UPDATE", "التحديث أو التوقيع غير صالح", null)
                        } else if (!canInstall()) {
                            activity.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                                Uri.parse("package:" + activity.packageName)))
                            result.success("permission_required")
                        } else {
                            val uri = FileProvider.getUriForFile(activity,
                                activity.packageName + ".updates", file)
                            activity.startActivity(Intent(Intent.ACTION_VIEW).apply {
                                setDataAndType(uri, "application/vnd.android.package-archive")
                                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                            })
                            result.success("installer_opened")
                        }
                    }
                    else -> result.notImplemented()
                }
            } catch (error: Exception) {
                result.error("UPDATE_UNAVAILABLE", error.javaClass.simpleName, null)
            }
        }
    }
}
