package com.saurav.halftone

import android.content.ComponentName
import android.content.Context
import android.graphics.Bitmap
import android.media.MediaMetadata
import android.media.session.MediaController
import android.media.session.MediaSessionManager
import android.media.session.PlaybackState
import android.os.SystemClock
import android.service.notification.NotificationListenerService
import android.util.Log
import java.io.ByteArrayOutputStream

/**
 * System-wide Android media monitor equivalent to Windows SMTC (src/media.rs).
 * Tracks ANY playing app on the phone (Spotify, YouTube Music, Apple Music,
 * YouTube, SoundCloud, VLC, Poweramp, browsers, etc.) via MediaSessionManager.
 */
class HalftoneMediaListenerService : NotificationListenerService() {

    private var sessionManager: MediaSessionManager? = null

    private val sessionsListener =
        MediaSessionManager.OnActiveSessionsChangedListener { controllers ->
            attachBestController(applicationContext, controllers ?: emptyList())
        }

    override fun onListenerConnected() {
        super.onListenerConnected()
        instance = this
        startListening(applicationContext)
        HalftoneBridge.pushPermissionStatus()
    }

    override fun onListenerDisconnected() {
        super.onListenerDisconnected()
        stopListening()
        instance = null
        HalftoneBridge.pushPermissionStatus()
    }

    override fun onDestroy() {
        stopListening()
        instance = null
        super.onDestroy()
    }

    private fun startListening(ctx: Context) {
        try {
            val mgr = ctx.getSystemService(Context.MEDIA_SESSION_SERVICE) as? MediaSessionManager
                ?: return
            sessionManager = mgr
            val cn = ComponentName(ctx, HalftoneMediaListenerService::class.java)
            mgr.removeOnActiveSessionsChangedListener(sessionsListener)
            mgr.addOnActiveSessionsChangedListener(sessionsListener, cn)
            val active = mgr.getActiveSessions(cn)
            attachBestController(ctx, active)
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

        @Volatile
        private var instance: HalftoneMediaListenerService? = null

        @Volatile
        private var currentController: MediaController? = null

        @Volatile
        private var lastArtKey: String = ""

        private val controllerCallback = object : MediaController.Callback() {
            override fun onMetadataChanged(metadata: MediaMetadata?) {
                val ctrl = currentController ?: return
                val ctx = instance?.applicationContext ?: return
                emitControllerState(ctx, ctrl)
            }

            override fun onPlaybackStateChanged(state: PlaybackState?) {
                val ctrl = currentController ?: return
                val ctx = instance?.applicationContext ?: return
                emitControllerState(ctx, ctrl)
            }

            override fun onSessionDestroyed() {
                val ctx = instance?.applicationContext ?: return
                refreshActiveSessions(ctx)
            }
        }

        fun refreshActiveSessions(ctx: Context) {
            try {
                val mgr =
                    ctx.getSystemService(Context.MEDIA_SESSION_SERVICE) as? MediaSessionManager
                        ?: return
                val cn = ComponentName(ctx, HalftoneMediaListenerService::class.java)
                val active = mgr.getActiveSessions(cn)
                attachBestController(ctx, active)
            } catch (_: SecurityException) {
                // Permission not granted yet
            } catch (t: Throwable) {
                Log.e(TAG, "refreshActiveSessions failed", t)
            }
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
            val chosen = filtered.firstOrNull { isPlaying(it.playbackState) }
                ?: filtered.firstOrNull { hasTrackMetadata(it.metadata) }
                ?: filtered.firstOrNull()

            if (chosen == null) {
                detachCurrentController()
                lastArtKey = ""
                pushEmptyState()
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
            var posMs = pb?.position ?: 0L
            if (playing && pb != null && pb.lastPositionUpdateTime > 0L) {
                val delta = SystemClock.elapsedRealtime() - pb.lastPositionUpdateTime
                val speed = if (pb.playbackSpeed > 0f) pb.playbackSpeed else 1f
                posMs += (delta * speed).toLong()
            }
            if (durMs > 0L) {
                posMs = posMs.coerceIn(0L, durMs)
            } else {
                posMs = posMs.coerceAtLeast(0L)
            }

            val seekable = ((pb?.actions ?: 0L) and PlaybackState.ACTION_SEEK_TO) != 0L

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

            val artKey = "${ctrl.packageName}|$title|$artist|$album"
            val bmp = meta?.getBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART)
                ?: meta?.getBitmap(MediaMetadata.METADATA_KEY_ART)
                ?: meta?.getBitmap(MediaMetadata.METADATA_KEY_DISPLAY_ICON)

            if (bmp != null) {
                if (artKey != lastArtKey) {
                    lastArtKey = artKey
                    val jpeg = compressCover(bmp)
                    try {
                        HalftoneBridge.nativeOnCoverUpdate(jpeg)
                    } catch (t: Throwable) {
                        Log.e(TAG, "nativeOnCoverUpdate error", t)
                    }
                }
            } else if (artKey != lastArtKey) {
                lastArtKey = artKey
                try {
                    HalftoneBridge.nativeOnCoverUpdate(null)
                } catch (_: Throwable) {
                }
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

        private fun pushEmptyState() {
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
