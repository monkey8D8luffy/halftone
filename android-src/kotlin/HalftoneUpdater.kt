package com.saurav.halftone

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.util.Log
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL

/**
 * Connects Halftone's in-app Update button directly to GitHub Releases on
 * monkey8D8luffy/halftone, downloads the signed APK with live progress,
 * and launches Android's native Package Installer.
 */
object HalftoneUpdater {
    private const val TAG = "HalftoneUpdater"
    private const val RELEASES_API =
        "https://api.github.com/repos/monkey8D8luffy/halftone/releases/latest"
    private const val USER_AGENT = "Halftone-Android-Updater"

    private val mainHandler = Handler(Looper.getMainLooper())

    @Volatile
    private var pendingApkUrl: String? = null

    @Volatile
    private var pendingVersion: String? = null

    private fun openWithRedirects(startUrl: String, acceptHeader: String): HttpURLConnection {
        var current = startUrl
        for (hop in 0 until 6) {
            val conn = (URL(current).openConnection() as HttpURLConnection).apply {
                connectTimeout = 15000
                readTimeout = 30000
                instanceFollowRedirects = false
                setRequestProperty("User-Agent", USER_AGENT)
                setRequestProperty("Accept", acceptHeader)
            }
            val code = conn.responseCode
            if (code in listOf(301, 302, 303, 307, 308)) {
                val loc = conn.getHeaderField("Location")
                conn.disconnect()
                if (loc.isNullOrBlank()) throw IllegalStateException("Redirect without Location header")
                current = URL(URL(current), loc).toString()
                continue
            }
            return conn
        }
        throw IllegalStateException("Too many redirects while contacting GitHub")
    }

    private fun parseSemver(raw: String): List<Int> {
        val cleaned = raw.trim().removePrefix("v").removePrefix("V")
        return cleaned.split(".").map { seg ->
            val digits = seg.takeWhile { it.isDigit() }
            digits.toIntOrNull() ?: 0
        }
    }

    fun isRemoteNewer(remote: String, current: String): Boolean {
        val r = parseSemver(remote)
        val c = parseSemver(current)
        val maxLen = maxOf(r.size, c.size)
        for (i in 0 until maxLen) {
            val rv = r.getOrElse(i) { 0 }
            val cv = c.getOrElse(i) { 0 }
            if (rv != cv) return rv > cv
        }
        return false
    }

    fun checkLatestRelease(ctx: Context, fallbackVersion: String): String {
        val installedVersion = try {
            ctx.packageManager.getPackageInfo(ctx.packageName, 0).versionName
                ?.takeIf { it.isNotBlank() }
                ?: fallbackVersion
        } catch (_: Throwable) {
            fallbackVersion
        }

        return try {
            val conn = openWithRedirects(RELEASES_API, "application/vnd.github+json")
            val code = conn.responseCode
            if (code == 404) {
                conn.disconnect()
                return JSONObject().apply {
                    put("ok", false)
                    put("error", "No GitHub releases published yet on monkey8D8luffy/halftone.")
                }.toString()
            }
            if (code !in 200..299) {
                conn.disconnect()
                return JSONObject().apply {
                    put("ok", false)
                    put("error", "GitHub returned HTTP $code while checking updates.")
                }.toString()
            }

            val body = conn.inputStream.bufferedReader().use { it.readText() }
            conn.disconnect()

            val json = JSONObject(body)
            val tag = json.optString("tag_name", "").trim()
            val remoteVersion = tag.removePrefix("v").removePrefix("V")
            val assets = json.optJSONArray("assets")

            var apkUrl = ""
            if (assets != null) {
                for (i in 0 until assets.length()) {
                    val a = assets.optJSONObject(i) ?: continue
                    val name = a.optString("name", "")
                    val url = a.optString("browser_download_url", "")
                    if (name.endsWith(".apk", ignoreCase = true) && url.isNotBlank()) {
                        apkUrl = url
                        if (name.contains("arm64", ignoreCase = true)) break
                    }
                }
            }

            if (remoteVersion.isBlank() || apkUrl.isBlank()) {
                return JSONObject().apply {
                    put("ok", false)
                    put("error", "Latest GitHub release has no Android APK attached yet.")
                }.toString()
            }

            if (isRemoteNewer(remoteVersion, installedVersion)) {
                pendingVersion = remoteVersion
                pendingApkUrl = apkUrl
                JSONObject().apply {
                    put("ok", true)
                    put("updateVersion", remoteVersion)
                    put("apkUrl", apkUrl)
                }.toString()
            } else {
                pendingVersion = null
                pendingApkUrl = null
                JSONObject().apply {
                    put("ok", true)
                    put("updateVersion", "")
                    put("apkUrl", "")
                }.toString()
            }
        } catch (t: Throwable) {
            Log.e(TAG, "checkLatestRelease failed", t)
            JSONObject().apply {
                put("ok", false)
                put("error", t.message ?: "Failed to check GitHub for updates.")
            }.toString()
        }
    }

    fun downloadAndInstall(ctx: Context): String {
        val url = pendingApkUrl
            ?: return "No update ready. Tap Check for updates first."

        // Android 8+ requires explicit permission for this app to launch the APK installer
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !ctx.packageManager.canRequestPackageInstalls()) {
            mainHandler.post {
                try {
                    val intent = Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:${ctx.packageName}")
                    ).apply {
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                    ctx.startActivity(intent)
                } catch (t: Throwable) {
                    Log.e(TAG, "Could not open unknown app sources settings", t)
                }
            }
            return "Enable 'Allow from this source' for Halftone, then tap Update again."
        }

        return try {
            val ver = pendingVersion ?: "latest"
            HalftoneBridge.emitUpdateProgress(2, "Downloading Halftone $ver…")

            val conn = openWithRedirects(url, "application/octet-stream")
            val code = conn.responseCode
            if (code !in 200..299) {
                conn.disconnect()
                return "APK download failed (HTTP $code)."
            }

            val total = conn.contentLengthLong
            val updatesDir = File(ctx.cacheDir, "updates").apply { mkdirs() }
            val apkFile = File(updatesDir, "Halftone-update.apk")
            if (apkFile.exists()) apkFile.delete()

            var downloaded = 0L
            var lastPct = -1

            conn.inputStream.use { input ->
                FileOutputStream(apkFile).use { output ->
                    val buf = ByteArray(16 * 1024)
                    while (true) {
                        val read = input.read(buf)
                        if (read == -1) break
                        output.write(buf, 0, read)
                        downloaded += read
                        if (total > 0L) {
                            val pct = ((downloaded * 100L) / total).toInt().coerceIn(1, 99)
                            if (pct != lastPct && pct % 4 == 0) {
                                lastPct = pct
                                HalftoneBridge.emitUpdateProgress(pct, "Downloading Halftone $ver ($pct%)…")
                            }
                        }
                    }
                    output.flush()
                }
            }
            conn.disconnect()

            if (apkFile.length() < 100_000L) {
                apkFile.delete()
                return "Downloaded APK is invalid or incomplete."
            }

            HalftoneBridge.emitUpdateProgress(100, "Opening Android installer…")

            val authority = "${ctx.packageName}.halftone.fileprovider"
            val contentUri = FileProvider.getUriForFile(ctx, authority, apkFile)

            mainHandler.post {
                try {
                    val installIntent = Intent(Intent.ACTION_VIEW).apply {
                        setDataAndType(contentUri, "application/vnd.android.package-archive")
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    }
                    ctx.startActivity(installIntent)
                } catch (t: Throwable) {
                    Log.e(TAG, "Failed to start APK installer intent", t)
                }
            }
            ""
        } catch (t: Throwable) {
            Log.e(TAG, "downloadAndInstall failed", t)
            t.message ?: "Failed to download update APK."
        }
    }
}
