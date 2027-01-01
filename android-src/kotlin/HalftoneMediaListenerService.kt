package com.saurav.halftone

import android.app.Notification
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.MediaMetadata
import android.media.session.MediaController
import android.media.session.MediaSession
import android.media.session.MediaSessionManager
import android.media.session.PlaybackState
import android.net.Uri
import android.os.Build
import android.os.SystemClock
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import android.util.Log
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/**
 * System-wide Android media monitor equivalent to Windows SMTC (src/media.rs).
 * Tracks ANY playing app (Spotify, YouTube Music, Apple Music, JioSaavn, SoundCloud,
 * YouTube, VLC, Poweramp, Chrome, etc.) via BOTH MediaSessionManager and MediaStyle notifications.
 * Feeds BOTH the in-app Rust/WebView bridge AND the standalone HalftoneWidgetEngine so home-screen
 * lyrics update live even when the Halftone app is completely closed.
 */
class HalftoneMediaListenerService : NotificationListenerService() {

    private var sessionManager: MediaSessionManager? = null
    private var screenReceiverRegistered = false

    private val screenReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (intent?.action == Intent.ACTION_SCREEN_ON) {
                HalftoneWidgetEngine.onScreenWake(applicationContext)
            }
        }
    }

    private val sessionsListener =
        MediaSessionManager.OnActiveSessionsChangedListener { controllers ->
            attachBestController(applicationContext, controllers ?: emptyList())
        }

    override fun onListenerConnected() {
        super.onListenerConnected()
        instance = this
        savedContext = applicationContext
        registerScreenReceiver()
        startListening(applicationContext)
        HalftoneBridge.pushPermissionStatus()
    }

    override fun onListenerDisconnected() {
        super.onListenerDisconnected()
        unregisterScreenReceiver()
        stopListening()
        instance = null
        HalftoneBridge.pushPermissionStatus()
    }

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        val extras = sbn?.notification?.extras ?: return
        if (extras.containsKey(Notification.EXTRA_MEDIA_SESSION)) {
            refreshActiveSessions(applicationContext)
        }
    }

    override fun onNotificationRemoved(sbn: StatusBarNotification?) {
        val extras = sbn?.notification?.extras ?: return
        if (extras.containsKey(Notification.EXTRA_MEDIA_SESSION)) {
            refreshActiveSessions(applicationContext)
        }
    }

    override fun onDestroy() {
        unregisterScreenReceiver()
        stopListening()
        instance = null
        super.onDestroy()
    }

    private fun registerScreenReceiver() {
        if (screenReceiverRegistered) return
        try {
            val filter = IntentFilter(Intent.ACTION_SCREEN_ON)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                registerReceiver(screenReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
            } else {
                @Suppress("DEPRECATION")
                registerReceiver(screenReceiver, filter)
            }
            screenReceiverRegistered = true
        } catch (t: Throwable) {
            Log.w(TAG, "registerScreenReceiver failed: ${t.message}")
        }
    }

    private fun unregisterScreenReceiver() {
        if (!screenReceiverRegistered) return
        try {
            unregisterReceiver(screenReceiver)
        } catch (_: Throwable) {
        }
        screenReceiverRegistered = false
    }

    private fun startListening(ctx: Context) {
        try {
            val mgr = ctx.getSystemService(Context.MEDIA_SESSION_SERVICE) as? MediaSessionManager
                ?: return
            sessionManager = mgr
            val cn = ComponentName(ctx, HalftoneMediaListenerService::class.java)
            mgr.removeOnActiveSessionsChangedListener(sessionsListener)
            mgr.addOnActiveSessionsChangedListener(sessionsListener, cn)
            refreshActiveSessions(ctx)
        } catch (se: SecurityException) {
            Log.w(TAG, "Notification access not granted yet")
        } catch (t: Throwable) {
            Log.e(TAG, "startListening error", t)
        }
    }

    private fun stopListening() {
        try {
            sessionManager?.removeOnActiveSessionsChangedListener(sessionsListener)
        } catch (_: Throwable) {
        }
        detachCurrentController()
    }

    companion object {
        private const val TAG = "HalftoneMediaService"
        private val artExecutor = Executors.newSingleThreadExecutor()

        @Volatile
        private var instance: HalftoneMediaListenerService? = null

        @Volatile
        private var savedContext: Context? = null

        @Volatile
        private var currentController: MediaController? = null

        @Volatile
        private var lastArtKey: String = ""

        private val controllerCallback = object : MediaController.Callback() {
            override fun onMetadataChanged(metadata: MediaMetadata?) {
                val ctrl = currentController ?: return
                val ctx = savedContext ?: instance?.applicationContext ?: return
                emitControllerState(ctx, ctrl)
            }

            override fun onPlaybackStateChanged(state: PlaybackState?) {
                val ctrl = currentController ?: return
                val ctx = savedContext ?: instance?.applicationContext ?: return
                emitControllerState(ctx, ctrl)
            }

            override fun onSessionDestroyed() {
                val ctx = savedContext ?: instance?.applicationContext ?: return
                refreshActiveSessions(ctx)
            }
        }

        @Suppress("DEPRECATION")
        fun refreshActiveSessions(ctx: Context) {
            savedContext = ctx.applicationContext
            val collected = mutableListOf<MediaController>()

            try {
                val mgr =
                    ctx.getSystemService(Context.MEDIA_SESSION_SERVICE) as? MediaSessionManager
                if (mgr != null) {
                    val cn = ComponentName(ctx, HalftoneMediaListenerService::class.java)
                    collected.addAll(mgr.getActiveSessions(cn))
                }
            } catch (_: SecurityException) {
            } catch (t: Throwable) {
                Log.w(TAG, "getActiveSessions error: ${t.message}")
            }

            if (collected.isEmpty()) {
                try {
                    val sbns = instance?.activeNotifications ?: emptyArray()
                    for (sbn in sbns) {
                        val token = sbn.notification?.extras
                            ?.getParcelable<MediaSession.Token>(Notification.EXTRA_MEDIA_SESSION)
                        if (token != null) {
                            collected.add(MediaController(ctx, token))
                        }
                    }
                } catch (_: Throwable) {
                }
            }

            attachBestController(ctx, collected)
        }

        private fun detachCurrentController() {
            try {
                currentController?.unregisterCallback(controllerCallback)
            } catch (_: Throwable) {
            }
            currentController = null
        }

        private fun attachBestController(ctx: Context, controllers: List<MediaController>) {
            val filtered = controllers.filter { it.packageName != ctx.packageName }
            val chosen = filtered.firstOrNull { isPlaying(it.playbackState) && hasTrackMetadata(it.metadata) }
                ?: filtered.firstOrNull { isPlaying(it.playbackState) }
                ?: filtered.firstOrNull { hasTrackMetadata(it.metadata) }
                ?: filtered.firstOrNull()

            if (chosen == null) {
                if (currentController != null) {
                    detachCurrentController()
                    lastArtKey = ""
                    pushEmptyState(ctx)
                }
                return
            }

            if (currentController?.sessionToken != chosen.sessionToken) {
                detachCurrentController()
                currentController = chosen
                try {
                    chosen.registerCallback(controllerCallback)
                } catch (t: Throwable) {
                    Log.e(TAG, "Failed to register MediaController callback", t)
                }
            }
            emitControllerState(ctx, chosen)
        }

        private fun isPlaying(state: PlaybackState?): Boolean {
            return state?.state == PlaybackState.STATE_PLAYING ||
                state?.state == PlaybackState.STATE_BUFFERING
        }

        private fun hasTrackMetadata(meta: MediaMetadata?): Boolean {
            if (meta == null) return false
            val title = meta.getString(MediaMetadata.METADATA_KEY_TITLE)
                ?: meta.getString(MediaMetadata.METADATA_KEY_DISPLAY_TITLE)
            return !title.isNullOrBlank()
        }

        private fun resolveAppLabel(ctx: Context, pkg: String): String {
            return try {
                val pm = ctx.packageManager
                val info = pm.getApplicationInfo(pkg, 0)
                pm.getApplicationLabel(info).toString()
            } catch (_: Throwable) {
                pkg.substringAfterLast('.')
            }
        }

        private fun emitControllerState(ctx: Context, ctrl: MediaController) {
            val meta = ctrl.metadata
            val pb = ctrl.playbackState

            val appName = resolveAppLabel(ctx, ctrl.packageName)
            val title = meta?.getString(MediaMetadata.METADATA_KEY_TITLE)
                ?: meta?.getString(MediaMetadata.METADATA_KEY_DISPLAY_TITLE)
                ?: ""
            val artist = meta?.getString(MediaMetadata.METADATA_KEY_ARTIST)
                ?: meta?.getString(MediaMetadata.METADATA_KEY_ALBUM_ARTIST)
                ?: meta?.getString(MediaMetadata.METADATA_KEY_DISPLAY_SUBTITLE)
                ?: ""
            val album = meta?.getString(MediaMetadata.METADATA_KEY_ALBUM) ?: ""
            val durMs = meta?.getLong(MediaMetadata.METADATA_KEY_DURATION) ?: 0L

            val playing = pb?.state == PlaybackState.STATE_PLAYING
            val speed = if (pb != null && pb.playbackSpeed > 0f) pb.playbackSpeed else 1f
            var posMs = pb?.position ?: 0L
            if (playing && pb != null && pb.lastPositionUpdateTime > 0L) {
                val delta = SystemClock.elapsedRealtime() - pb.lastPositionUpdateTime
                posMs += (delta * speed).toLong()
            }
            posMs = if (durMs > 0L) posMs.coerceIn(0L, durMs) else posMs.coerceAtLeast(0L)

            val seekable = ((pb?.actions ?: 0L) and PlaybackState.ACTION_SEEK_TO) != 0L

            // 1. Always update home-screen native widgets (works even when Halftone app is closed!)
            HalftoneWidgetEngine.onMediaUpdate(
                ctx = ctx,
                newApp = appName,
                newTitle = title,
                newArtist = artist,
                newPlaying = playing,
                newPosSec = posMs / 1000.0,
                newDurSec = durMs / 1000.0,
                speed = speed
            )

            // 2. Forward to Rust/WebView when app is open
            if (HalftoneBridge.isNativeReady) {
                try {
                    HalftoneBridge.nativeOnMediaUpdate(
                        app = appName,
                        title = title,
                        artist = artist,
                        album = album,
                        playing = playing,
                        pos = posMs / 1000.0,
                        dur = durMs / 1000.0,
                        seekable = seekable,
                        shuffleState = -1,
                        repeatMode = ""
                    )
                } catch (t: Throwable) {
                    Log.e(TAG, "nativeOnMediaUpdate error", t)
                }
            }

            // 3. Cover art pipeline for both widget and in-app WebView
            val artKey = "${ctrl.packageName}|$title|$artist|$album"
            if (artKey == lastArtKey) return

            val bmp = meta?.getBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART)
                ?: meta?.getBitmap(MediaMetadata.METADATA_KEY_ART)
                ?: meta?.getBitmap(MediaMetadata.METADATA_KEY_DISPLAY_ICON)

            if (bmp != null) {
                lastArtKey = artKey
                HalftoneWidgetEngine.onCoverBitmap(ctx, artKey, bmp)
                if (HalftoneBridge.isNativeReady) {
                    val jpeg = compressCover(bmp)
                    try {
                        HalftoneBridge.nativeOnCoverUpdate(jpeg)
                    } catch (t: Throwable) {
                        Log.e(TAG, "nativeOnCoverUpdate error", t)
                    }
                }
                return
            }

            val artUri = meta?.getString(MediaMetadata.METADATA_KEY_ALBUM_ART_URI)
                ?: meta?.getString(MediaMetadata.METADATA_KEY_ART_URI)
                ?: meta?.getString(MediaMetadata.METADATA_KEY_DISPLAY_ICON_URI)

            if (!artUri.isNullOrBlank()) {
                lastArtKey = artKey
                val appCtx = ctx.applicationContext
                artExecutor.execute {
                    val loaded = loadBitmapFromUri(appCtx, artUri)
                    if (loaded != null && lastArtKey == artKey) {
                        HalftoneWidgetEngine.onCoverBitmap(appCtx, artKey, loaded)
                        if (HalftoneBridge.isNativeReady) {
                            val jpeg = compressCover(loaded)
                            try {
                                HalftoneBridge.nativeOnCoverUpdate(jpeg)
                            } catch (_: Throwable) {
                            }
                        }
                        loaded.recycle()
                    }
                }
            } else {
                lastArtKey = artKey
                HalftoneWidgetEngine.onCoverBitmap(ctx, artKey, null)
                if (HalftoneBridge.isNativeReady) {
                    try {
                        HalftoneBridge.nativeOnCoverUpdate(null)
                    } catch (_: Throwable) {
                    }
                }
            }
        }

        private fun loadBitmapFromUri(ctx: Context, uriStr: String): Bitmap? {
            return try {
                if (uriStr.startsWith("http://") || uriStr.startsWith("https://")) {
                    val conn = (URL(uriStr).openConnection() as HttpURLConnection).apply {
                        connectTimeout = 5000
                        readTimeout = 5000
                        instanceFollowRedirects = true
                    }
                    conn.inputStream.use { BitmapFactory.decodeStream(it) }
                } else {
                    ctx.contentResolver.openInputStream(Uri.parse(uriStr))?.use {
                        BitmapFactory.decodeStream(it)
                    }
                }
            } catch (t: Throwable) {
                Log.w(TAG, "Failed to load cover art URI ($uriStr): ${t.message}")
                null
            }
        }

        private fun compressCover(src: Bitmap): ByteArray {
            val maxDim = 512
            val w = src.width.coerceAtLeast(1)
            val h = src.height.coerceAtLeast(1)
            val scaled = if (w > maxDim || h > maxDim) {
                val scale = maxDim.toFloat() / maxOf(w, h).toFloat()
                Bitmap.createScaledBitmap(
                    src,
                    (w * scale).toInt().coerceAtLeast(1),
                    (h * scale).toInt().coerceAtLeast(1),
                    true
                )
            } else {
                src
            }
            val out = ByteArrayOutputStream()
            scaled.compress(Bitmap.CompressFormat.JPEG, 88, out)
            if (scaled !== src) {
                scaled.recycle()
            }
            return out.toByteArray()
        }

        private fun pushEmptyState(ctx: Context) {
            HalftoneWidgetEngine.onMediaUpdate(
                ctx = ctx,
                newApp = "",
                newTitle = "",
                newArtist = "",
                newPlaying = false,
                newPosSec = 0.0,
                newDurSec = 0.0,
                speed = 1.0f
            )
            HalftoneWidgetEngine.onCoverBitmap(ctx, "", null)

            if (!HalftoneBridge.isNativeReady) return
            try {
                HalftoneBridge.nativeOnMediaUpdate(
                    app = "",
                    title = "",
                    artist = "",
                    album = "",
                    playing = false,
                    pos = 0.0,
                    dur = 0.0,
                    seekable = false,
                    shuffleState = -1,
                    repeatMode = ""
                )
                HalftoneBridge.nativeOnCoverUpdate(null)
            } catch (_: Throwable) {
            }
        }

        fun dispatchControl(action: String, posSec: Double) {
            val ctrl = currentController ?: return
            val tc = ctrl.transportControls
            try {
                when (action) {
                    "play" -> tc.play()
                    "pause" -> tc.pause()
                    "toggle" -> {
                        if (isPlaying(ctrl.playbackState)) tc.pause() else tc.play()
                    }
                    "next" -> tc.skipToNext()
                    "prev", "previous" -> tc.skipToPrevious()
                    "seek" -> {
                        if (posSec >= 0.0) {
                            tc.seekTo((posSec * 1000.0).toLong())
                        }
                    }
                    else -> Log.d(TAG, "Unhandled transport control action: $action")
                }
            } catch (t: Throwable) {
                Log.e(TAG, "dispatchControl($action) failed", t)
            }
        }
    }
}
