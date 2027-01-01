package com.saurav.halftone

import android.Manifest
import android.app.Activity
import android.content.ComponentName
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioManager
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.provider.Settings
import android.service.notification.NotificationListenerService
import android.util.Log
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import java.io.File
import java.io.FileOutputStream
import java.lang.ref.WeakReference

object HalftoneBridge {
    private const val TAG = "HalftoneBridge"
    const val REQ_RECORD_AUDIO = 4109

    private var activityRef: WeakReference<Activity>? = null
    private var appContext: Context? = null
    private var lastSavedUri: Uri? = null

    @Volatile
    var isNativeReady: Boolean = false
        private set

    private val mainHandler = Handler(Looper.getMainLooper())
    private var pollingActive = false

    private val mediaPoller = object : Runnable {
        override fun run() {
            if (!pollingActive) return
            val ctx = appContext
            if (ctx != null) {
                HalftoneMediaListenerService.refreshActiveSessions(ctx)
            }
            mainHandler.postDelayed(this, 1000L)
        }
    }

    @JvmStatic
    external fun nativeRegisterBridge(bridge: HalftoneBridge)

    @JvmStatic
    external fun nativeOnMediaUpdate(
        app: String,
        title: String,
        artist: String,
        album: String,
        playing: Boolean,
        pos: Double,
        dur: Double,
        seekable: Boolean,
        shuffleState: Int,
        repeatMode: String
    )

    @JvmStatic
    external fun nativeOnCoverUpdate(bytes: ByteArray?)

    @JvmStatic
    external fun nativeOnFftUpdate(bands: FloatArray)

    @JvmStatic
    external fun nativeOnGyroUpdate(gx: Float, gy: Float, gz: Float)

    @JvmStatic
    external fun nativeOnPermissionUpdate(
        notifEnabled: Boolean,
        audioGranted: Boolean,
        visActive: Boolean
    )

    @JvmStatic
    external fun nativeOnInsetsUpdate(
        topDp: Int,
        bottomDp: Int,
        leftDp: Int,
        rightDp: Int
    )

    @JvmStatic
    external fun nativeOnDeepLink(query: String)

    @JvmStatic
    external fun nativeOnUpdateProgress(percent: Int, message: String)

    fun attach(activity: Activity) {
        activityRef = WeakReference(activity)
        appContext = activity.applicationContext
        try {
            nativeRegisterBridge(this)
            isNativeReady = true
        } catch (t: Throwable) {
            Log.e(TAG, "Failed to register JNI bridge", t)
        }
        onResume(activity)
    }

    fun onResume(activity: Activity) {
        activityRef = WeakReference(activity)
        appContext = activity.applicationContext
        val ctx = activity.applicationContext

        if (isNotificationAccessEnabled(ctx) && Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            try {
                NotificationListenerService.requestRebind(
                    ComponentName(ctx, HalftoneMediaListenerService::class.java)
                )
            } catch (t: Throwable) {
                Log.w(TAG, "requestRebind skipped", t)
            }
        }

        HalftoneMediaListenerService.refreshActiveSessions(ctx)
        if (hasAudioPermission(activity)) {
            HalftoneAudioVisualizer.start()
        }
        HalftoneGyroscope.start(ctx)
        HalftoneWidgetEngine.onWidgetsChanged(ctx)
        pushPermissionStatus()
        startPolling()
    }

    fun onPause() {
        stopPolling()
        HalftoneAudioVisualizer.stop()
        HalftoneGyroscope.stop()
    }

    private fun startPolling() {
        if (pollingActive) return
        pollingActive = true
        mainHandler.removeCallbacks(mediaPoller)
        mainHandler.postDelayed(mediaPoller, 600L)
    }

    private fun stopPolling() {
        pollingActive = false
        mainHandler.removeCallbacks(mediaPoller)
    }

    fun updateInsets(topDp: Int, bottomDp: Int, leftDp: Int, rightDp: Int) {
        if (!isNativeReady) return
        try {
            nativeOnInsetsUpdate(topDp, bottomDp, leftDp, rightDp)
        } catch (t: Throwable) {
            Log.e(TAG, "nativeOnInsetsUpdate failed", t)
        }
    }

    fun emitUpdateProgress(percent: Int, message: String) {
        if (!isNativeReady) return
        try {
            nativeOnUpdateProgress(percent, message)
        } catch (t: Throwable) {
            Log.e(TAG, "nativeOnUpdateProgress failed", t)
        }
    }

    fun handleIntent(intent: Intent?) {
        val data = intent?.data ?: return
        if (data.scheme == "halftone") {
            val query = data.encodedQuery ?: return
            if (!isNativeReady) return
            try {
                nativeOnDeepLink(query)
            } catch (t: Throwable) {
                Log.e(TAG, "Failed to forward OAuth deep link", t)
            }
        }
    }

    fun isNotificationAccessEnabled(context: Context): Boolean {
        val flat = Settings.Secure.getString(
            context.contentResolver,
            "enabled_notification_listeners"
        ) ?: return false
        val pkg = context.packageName
        return flat.split(":").any { entry ->
            val cn = ComponentName.unflattenFromString(entry)
            cn != null && cn.packageName == pkg
        }
    }

    fun hasAudioPermission(context: Context): Boolean {
        return ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.RECORD_AUDIO
        ) == PackageManager.PERMISSION_GRANTED
    }

    // Called from Rust via JNI: toggles true edge-to-edge immersive fullscreen
    fun setImmersive(enabled: Boolean) {
        val activity = activityRef?.get() as? MainActivity ?: return
        activity.applySystemBars(enabled)
    }

    // Called from Rust via JNI: starts or stops native gyroscope sensor
    fun setGyroEnabled(enabled: Boolean) {
        HalftoneGyroscope.setEnabled(appContext, enabled)
    }

    // Called from Rust via JNI: home-screen widget configuration
    fun getWidgetConfig(): String {
        val ctx = appContext ?: return """{"layout":"both","bgStyle":"amoled","showControls":true,"widgetCount":0}"""
        return HalftoneWidgetEngine.getConfigJson(ctx)
    }

    // Called from Rust via JNI: updates widget layout/theme/controls & redraws all placed widgets
    fun setWidgetConfig(layout: String, bgStyle: String, showControls: Boolean) {
        val ctx = appContext ?: return
        HalftoneWidgetEngine.setConfig(ctx, layout, bgStyle, showControls)
    }

    // Called from Rust via JNI: asks the Android launcher to pin a widget directly from Settings
    fun pinWidget(size: String): String {
        val ctx = activityRef?.get() ?: appContext ?: return "Android context unavailable"
        return HalftoneWidgetEngine.requestPinWidget(ctx, size)
    }

    // Called from Rust via JNI
    fun checkForUpdate(currentVersion: String): String {
        val ctx = appContext ?: return """{"ok":false,"error":"Android context unavailable"}"""
        return HalftoneUpdater.checkLatestRelease(ctx, currentVersion)
    }

    // Called from Rust via JNI
    fun installPendingUpdate(): String {
        val ctx = activityRef?.get() ?: appContext ?: return "Android context unavailable"
        return HalftoneUpdater.downloadAndInstall(ctx)
    }

    // Called from Rust via JNI
    fun forceRefreshMedia() {
        val ctx = appContext ?: return
        HalftoneMediaListenerService.refreshActiveSessions(ctx)
        HalftoneWidgetEngine.pushUpdateToAllWidgets(ctx)
    }

    // Called from Rust via JNI
    fun pushPermissionStatus() {
        val ctx = appContext ?: return
        if (!isNativeReady) return
        val notif = isNotificationAccessEnabled(ctx)
        val audio = hasAudioPermission(ctx)
        val vis = HalftoneAudioVisualizer.isRunning()
        try {
            nativeOnPermissionUpdate(notif, audio, vis)
        } catch (t: Throwable) {
            Log.e(TAG, "nativeOnPermissionUpdate failed", t)
        }
    }

    // Called from Rust via JNI
    fun dispatchControl(action: String, posSec: Double) {
        HalftoneMediaListenerService.dispatchControl(action, posSec)
    }

    // Called from Rust via JNI: setVal < 0 means read-only
    fun mediaVolume(setVal: Float): Float {
        val ctx = appContext ?: return -1f
        val am = ctx.getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return -1f
        val max = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC).coerceAtLeast(1)
        if (setVal >= 0f) {
            val target = (setVal.coerceIn(0f, 1f) * max).toInt().coerceIn(0, max)
            am.setStreamVolume(AudioManager.STREAM_MUSIC, target, 0)
        }
        val current = am.getStreamVolume(AudioManager.STREAM_MUSIC)
        return current.toFloat() / max.toFloat()
    }

    // Called from Rust via JNI
    fun openExternalUrl(url: String) {
        val ctx = activityRef?.get() ?: appContext ?: return
        mainHandler.post {
            try {
                val uri = Uri.parse(url)
                val intent = Intent(Intent.ACTION_VIEW, uri).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                ctx.startActivity(intent)
            } catch (t: Throwable) {
                if (url.startsWith("spotify:")) {
                    try {
                        val q = url.removePrefix("spotify:search:")
                        val web = Uri.parse("https://open.spotify.com/search/$q")
                        val fallback = Intent(Intent.ACTION_VIEW, web).apply {
                            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                        }
                        ctx.startActivity(fallback)
                        return@post
                    } catch (_: Throwable) {
                    }
                }
                Log.e(TAG, "Failed to open URL: $url", t)
            }
        }
    }

    // Called from Rust via JNI
    fun openNotificationSettings() {
        val ctx = activityRef?.get() ?: appContext ?: return
        mainHandler.post {
            try {
                val intent = Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                ctx.startActivity(intent)
            } catch (t: Throwable) {
                Log.e(TAG, "Failed to open Notification Listener settings", t)
                try {
                    val fallback = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                        data = Uri.fromParts("package", ctx.packageName, null)
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                    ctx.startActivity(fallback)
                } catch (_: Throwable) {
                }
            }
        }
    }

    // Called from Rust via JNI
    fun requestAudioPermission() {
        val activity = activityRef?.get() ?: return
        activity.runOnUiThread {
            if (hasAudioPermission(activity)) {
                HalftoneAudioVisualizer.start()
                pushPermissionStatus()
            } else {
                ActivityCompat.requestPermissions(
                    activity,
                    arrayOf(Manifest.permission.RECORD_AUDIO),
                    REQ_RECORD_AUDIO
                )
            }
        }
    }

    // Called from Rust via JNI; returns empty string on success or error message on failure
    fun saveMediaCard(name: String, bytes: ByteArray): String {
        val ctx = appContext ?: return "Android context unavailable"
        val isVideo = name.lowercase().endsWith(".mp4")
        val mime = if (isVideo) "video/mp4" else "image/png"

        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val collection = if (isVideo) {
                    MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
                } else {
                    MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
                }
                val relPath = if (isVideo) {
                    "${Environment.DIRECTORY_MOVIES}/Halftone"
                } else {
                    "${Environment.DIRECTORY_PICTURES}/Halftone"
                }
                val values = ContentValues().apply {
                    put(MediaStore.MediaColumns.DISPLAY_NAME, name)
                    put(MediaStore.MediaColumns.MIME_TYPE, mime)
                    put(MediaStore.MediaColumns.RELATIVE_PATH, relPath)
                    put(MediaStore.MediaColumns.IS_PENDING, 1)
                }
                val resolver = ctx.contentResolver
                val uri = resolver.insert(collection, values)
                    ?: return "Failed to create MediaStore entry"
                resolver.openOutputStream(uri)?.use { out ->
                    out.write(bytes)
                } ?: return "Failed to open MediaStore output stream"

                values.clear()
                values.put(MediaStore.MediaColumns.IS_PENDING, 0)
                resolver.update(uri, values, null, null)
                lastSavedUri = uri
                ""
            } else {
                val dir = File(
                    Environment.getExternalStoragePublicDirectory(
                        if (isVideo) Environment.DIRECTORY_MOVIES else Environment.DIRECTORY_PICTURES
                    ),
                    "Halftone"
                )
                dir.mkdirs()
                val outFile = File(dir, name)
                FileOutputStream(outFile).use { it.write(bytes) }
                lastSavedUri = Uri.fromFile(outFile)
                ""
            }
        } catch (t: Throwable) {
            Log.e(TAG, "saveMediaCard failed", t)
            t.message ?: "Failed to save media card"
        }
    }

    // Called from Rust via JNI
    fun openSavedCards() {
        val ctx = activityRef?.get() ?: appContext ?: return
        mainHandler.post {
            try {
                val uri = lastSavedUri
                val intent = if (uri != null) {
                    Intent(Intent.ACTION_VIEW).apply {
                        setDataAndType(uri, "*/*")
                        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                } else {
                    Intent(Intent.ACTION_VIEW, MediaStore.Images.Media.EXTERNAL_CONTENT_URI).apply {
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                }
                ctx.startActivity(intent)
            } catch (t: Throwable) {
                Log.e(TAG, "openSavedCards failed", t)
            }
        }
    }
}
