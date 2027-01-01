package com.saurav.halftone

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.res.ColorStateList
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.PorterDuff
import android.graphics.PorterDuffXfermode
import android.graphics.RadialGradient
import android.graphics.RectF
import android.graphics.Shader
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.util.Log
import android.util.TypedValue
import android.view.View
import android.widget.RemoteViews
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import kotlin.math.abs
import kotlin.math.exp
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * Standalone native Android background lyrics + 60 FPS RenderThread motion-graphics engine
 * for Halftone home-screen widgets.
 *
 * Layered 60 FPS architecture (zero Binder IPC spam, works when main app is closed):
 *  - Layer 1: Dynamic per-song dual-tone album-art RadialGradient ambient aura (smoothly feathered to #000000).
 *  - Layer 2: GPU-accelerated AnimatedVectorDrawable on launcher RenderThread — soft radial-gradient bokeh orbs,
 *             multi-depth parallax starlight motes, and counter-phased twinkling 4-point sparkles (never flat-tinted).
 *  - Layer 3: Live 60 FPS 5-bar equalizer + staggered 2-slot ViewFlipper zoom/glide lyric transitions
 *             with cinema text glow and reactive wave dot-matrix progress bar.
 */
object HalftoneWidgetEngine {
    private const val TAG = "HalftoneWidgetEngine"
    private const val PREFS = "halftone_widget_prefs"
    private const val KEY_LAYOUT = "layout"           // "both" | "lyrics" | "kinetic" | "cover"
    private const val KEY_BG = "bg_style"             // "amoled" | "glass" | "clear"
    private const val KEY_CONTROLS = "show_controls"  // Boolean

    enum class SizeTier { COMPACT, MEDIUM, LARGE }

    data class WidgetConfig(
        val layout: String = "both",
        val bgStyle: String = "amoled",
        val showControls: Boolean = true
    )

    data class LyricLine(val t: Double, val end: Double, val text: String)

    data class CachedLyrics(
        val state: String,
        val synced: Boolean,
        val lines: List<LyricLine>
    )

    private val mainHandler = Handler(Looper.getMainLooper())
    private val lyricsExecutor = Executors.newSingleThreadExecutor()
    private val lyricsCache = object : LinkedHashMap<String, CachedLyrics>(32, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, CachedLyrics>?): Boolean =
            size > 32
    }

    private val initializedWidgets = ConcurrentHashMap.newKeySet<Int>()
    private val widgetSlotMap = ConcurrentHashMap<Int, Int>()
    private val widgetLastLineMap = ConcurrentHashMap<Int, String>()

    @Volatile private var appContext: Context? = null
    @Volatile private var trackKey: String = ""
    @Volatile private var appName: String = ""
    @Volatile private var title: String = ""
    @Volatile private var artist: String = ""
    @Volatile private var playing: Boolean = false
    @Volatile private var basePosSec: Double = 0.0
    @Volatile private var durSec: Double = 0.0
    @Volatile private var baseElapsedMs: Long = 0L
    @Volatile private var playbackSpeed: Float = 1.0f

    @Volatile private var lyricsState: String = "idle"
    @Volatile private var lyricsSynced: Boolean = false
    @Volatile private var lyricsLines: List<LyricLine> = emptyList()

    @Volatile private var accentColor: Int = Color.rgb(240, 173, 107)
    @Volatile private var secondaryAccentColor: Int = Color.rgb(122, 162, 214)
    @Volatile private var dottedCoverBitmap: Bitmap? = null
    @Volatile private var ambientAuraBitmap: Bitmap? = null
    @Volatile private var lastAuraKey: String = ""
    @Volatile private var coverArtKey: String = ""

    @Volatile private var tickerActive: Boolean = false
    @Volatile private var lastRenderedLineIdx: Int = -999
    @Volatile private var lastProgressRenderMs: Long = 0L
    @Volatile private var progressWaveTick: Int = 0

    private val tickRunnable = object : Runnable {
        override fun run() {
            if (!tickerActive) return
            val ctx = appContext ?: return
            if (!playing || !hasAnyWidgets(ctx) || !isScreenInteractive(ctx)) {
                tickerActive = false
                return
            }

            val nowMs = SystemClock.elapsedRealtime()
            val pos = currentPosSec()
            val idx = activeLineIndex(pos)

            if (idx != lastRenderedLineIdx || (nowMs - lastProgressRenderMs) >= 900L) {
                lastRenderedLineIdx = idx
                lastProgressRenderMs = nowMs
                progressWaveTick++
                pushUpdateToAllWidgets(ctx, forceFull = false)
            }

            val delayMs = computeNextDelayMs(pos, idx)
            mainHandler.postDelayed(this, delayMs)
        }
    }

    // =========================================================================
    // Config & Widget Lifecycle
    // =========================================================================

    fun getConfig(ctx: Context): WidgetConfig {
        val sp = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val layout = sp.getString(KEY_LAYOUT, "both") ?: "both"
        val bg = sp.getString(KEY_BG, "amoled") ?: "amoled"
        val controls = sp.getBoolean(KEY_CONTROLS, true)
        return WidgetConfig(
            layout = if (layout in listOf("both", "lyrics", "kinetic", "cover")) layout else "both",
            bgStyle = if (bg in listOf("amoled", "glass", "clear")) bg else "amoled",
            showControls = controls
        )
    }

    fun getConfigJson(ctx: Context): String {
        val cfg = getConfig(ctx)
        val count = totalWidgetCount(ctx)
        return JSONObject().apply {
            put("layout", cfg.layout)
            put("bgStyle", cfg.bgStyle)
            put("showControls", cfg.showControls)
            put("widgetCount", count)
        }.toString()
    }

    fun setConfig(ctx: Context, layout: String, bgStyle: String, showControls: Boolean) {
        appContext = ctx.applicationContext
        val cleanLayout = if (layout in listOf("both", "lyrics", "kinetic", "cover")) layout else "both"
        val cleanBg = if (bgStyle in listOf("amoled", "glass", "clear")) bgStyle else "amoled"
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_LAYOUT, cleanLayout)
            .putString(KEY_BG, cleanBg)
            .putBoolean(KEY_CONTROLS, showControls)
            .apply()
        initializedWidgets.clear()
        widgetLastLineMap.clear()
        pushUpdateToAllWidgets(ctx.applicationContext, forceFull = true)
    }

    fun invalidateWidget(widgetId: Int) {
        initializedWidgets.remove(widgetId)
        widgetSlotMap.remove(widgetId)
        widgetLastLineMap.remove(widgetId)
    }

    fun totalWidgetCount(ctx: Context): Int {
        val mgr = AppWidgetManager.getInstance(ctx) ?: return 0
        return listOf(
            HalftoneWidgetCompactProvider::class.java,
            HalftoneWidgetMediumProvider::class.java,
            HalftoneWidgetLargeProvider::class.java
        ).sumOf { cls ->
            try {
                mgr.getAppWidgetIds(ComponentName(ctx, cls)).size
            } catch (_: Throwable) {
                0
            }
        }
    }

    fun hasAnyWidgets(ctx: Context): Boolean = totalWidgetCount(ctx) > 0

    fun requestPinWidget(ctx: Context, size: String): String {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return "Long-press your home screen -> Widgets -> Halftone to add the widget."
        }
        val mgr = AppWidgetManager.getInstance(ctx)
            ?: return "Widget manager unavailable on this device."
        if (!mgr.isRequestPinAppWidgetSupported) {
            return "Your launcher does not support one-tap pinning. Long-press your home screen -> Widgets -> Halftone."
        }
        val cls = when (size.lowercase()) {
            "compact", "4x1" -> HalftoneWidgetCompactProvider::class.java
            "large", "4x4" -> HalftoneWidgetLargeProvider::class.java
            else -> HalftoneWidgetMediumProvider::class.java
        }
        val ok = mgr.requestPinAppWidget(ComponentName(ctx, cls), null, null)
        return if (ok) "" else "Long-press your home screen -> Widgets -> Halftone to add the widget."
    }

    // =========================================================================
    // Media & Cover Ingestion
    // =========================================================================

    fun onMediaUpdate(
        ctx: Context,
        newApp: String,
        newTitle: String,
        newArtist: String,
        newPlaying: Boolean,
        newPosSec: Double,
        newDurSec: Double,
        speed: Float = 1.0f
    ) {
        val appCtx = ctx.applicationContext
        appContext = appCtx

        val newKey = "$newTitle\n$newArtist"
        val trackChanged = newKey != trackKey
        val playChanged = newPlaying != playing

        appName = newApp
        title = newTitle
        artist = newArtist
        playing = newPlaying
        basePosSec = newPosSec.coerceAtLeast(0.0)
        durSec = newDurSec.coerceAtLeast(0.0)
        baseElapsedMs = SystemClock.elapsedRealtime()
        playbackSpeed = if (speed > 0f) speed else 1.0f

        if (trackChanged) {
            trackKey = newKey
            lastRenderedLineIdx = -999
            if (newTitle.isBlank()) {
                lyricsState = "idle"
                lyricsSynced = false
                lyricsLines = emptyList()
                dottedCoverBitmap = null
                ambientAuraBitmap = null
                lastAuraKey = ""
                coverArtKey = ""
                accentColor = Color.rgb(240, 173, 107)
                secondaryAccentColor = Color.rgb(122, 162, 214)
            } else {
                val cached = synchronized(lyricsCache) { lyricsCache[newKey] }
                if (cached != null) {
                    lyricsState = cached.state
                    lyricsSynced = cached.synced
                    lyricsLines = cached.lines
                } else {
                    lyricsState = "loading"
                    lyricsSynced = false
                    lyricsLines = emptyList()
                    if (hasAnyWidgets(appCtx)) {
                        fetchLyricsAsync(appCtx, newKey, newTitle, newArtist, newDurSec)
                    }
                }
            }
        }

        if (!hasAnyWidgets(appCtx)) {
            stopTicker()
            return
        }

        val currentIdx = activeLineIndex(currentPosSec())
        if (trackChanged || playChanged || currentIdx != lastRenderedLineIdx) {
            lastRenderedLineIdx = currentIdx
            lastProgressRenderMs = SystemClock.elapsedRealtime()
            pushUpdateToAllWidgets(appCtx, forceFull = false)
        }

        if (playing && title.isNotBlank()) {
            startTicker()
        } else {
            stopTicker()
        }
    }

    fun onCoverBitmap(ctx: Context, artKey: String, bitmap: Bitmap?) {
        val appCtx = ctx.applicationContext
        appContext = appCtx
        if (artKey == coverArtKey && (bitmap != null) == (dottedCoverBitmap != null)) return
        coverArtKey = artKey

        if (bitmap == null) {
            dottedCoverBitmap = null
            accentColor = Color.rgb(240, 173, 107)
            secondaryAccentColor = Color.rgb(122, 162, 214)
        } else {
            val (primary, secondary) = extractAccentPair(bitmap)
            accentColor = primary
            secondaryAccentColor = secondary
            dottedCoverBitmap = renderHalftoneCover(bitmap, 168)
        }
        lastAuraKey = ""

        if (hasAnyWidgets(appCtx)) {
            pushUpdateToAllWidgets(appCtx, forceFull = false)
        }
    }

    fun onScreenWake(ctx: Context) {
        val appCtx = ctx.applicationContext
        appContext = appCtx
        if (!hasAnyWidgets(appCtx)) return
        HalftoneMediaListenerService.refreshActiveSessions(appCtx)
        pushUpdateToAllWidgets(appCtx, forceFull = false)
        if (playing && title.isNotBlank()) {
            startTicker()
        }
    }

    fun onWidgetsChanged(ctx: Context) {
        val appCtx = ctx.applicationContext
        appContext = appCtx
        if (!hasAnyWidgets(appCtx)) {
            stopTicker()
            return
        }
        HalftoneMediaListenerService.refreshActiveSessions(appCtx)
        if (title.isNotBlank() && (lyricsState == "loading" || (lyricsLines.isEmpty() && lyricsState == "idle"))) {
            val cached = synchronized(lyricsCache) { lyricsCache[trackKey] }
            if (cached != null) {
                lyricsState = cached.state
                lyricsSynced = cached.synced
                lyricsLines = cached.lines
            } else {
                fetchLyricsAsync(appCtx, trackKey, title, artist, durSec)
            }
        }
        pushUpdateToAllWidgets(appCtx, forceFull = false)
        if (playing && title.isNotBlank()) {
            startTicker()
        }
    }

    // =========================================================================
    // Ticker & Playback Clock
    // =========================================================================

    private fun startTicker() {
        if (tickerActive) return
        tickerActive = true
        mainHandler.removeCallbacks(tickRunnable)
        mainHandler.postDelayed(tickRunnable, 200L)
    }

    private fun stopTicker() {
        tickerActive = false
        mainHandler.removeCallbacks(tickRunnable)
    }

    private fun isScreenInteractive(ctx: Context): Boolean {
        return try {
            val pm = ctx.getSystemService(Context.POWER_SERVICE) as? PowerManager
            pm?.isInteractive ?: true
        } catch (_: Throwable) {
            true
        }
    }

    private fun currentPosSec(): Double {
        if (!playing) return basePosSec
        val elapsed = (SystemClock.elapsedRealtime() - baseElapsedMs) / 1000.0
        val p = basePosSec + elapsed * playbackSpeed
        return if (durSec > 0.0) p.coerceIn(0.0, durSec) else p.coerceAtLeast(0.0)
    }

    private fun activeLineIndex(posSec: Double): Int {
        val lines = lyricsLines
        if (lines.isEmpty()) return -1
        if (!lyricsSynced) {
            if (durSec <= 0.0) return 0
            val frac = (posSec / durSec).coerceIn(0.0, 0.999)
            return (frac * lines.size).toInt().coerceIn(0, lines.lastIndex)
        }
        var lo = 0
        var hi = lines.lastIndex
        var ans = -1
        while (lo <= hi) {
            val mid = (lo + hi) ushr 1
            if (lines[mid].t <= posSec + 0.06) {
                ans = mid
                lo = mid + 1
            } else {
                hi = mid - 1
            }
        }
        return ans
    }

    private fun computeNextDelayMs(posSec: Double, idx: Int): Long {
        if (lyricsSynced && lyricsLines.isNotEmpty()) {
            val nextIdx = idx + 1
            if (nextIdx in lyricsLines.indices) {
                val deltaMs = ((lyricsLines[nextIdx].t - posSec) * 1000.0).toLong()
                if (deltaMs in 60L..900L) return deltaMs
            }
        }
        return 650L
    }

    // =========================================================================
    // Pure Kotlin LRCLIB Synced Lyrics Fetcher & Parser
    // =========================================================================

    private val noiseRegex = Regex(
        """\s*[(\[][^)\]]*\b(official|video|audio|lyrics?|visuali[sz]er|remaster(ed)?|hd|4k|mv|m/v|explicit|feat|ft)\b[^)\]]*[)\]]""",
        RegexOption.IGNORE_CASE
    )
    private val remasterTailRegex = Regex("""\s+-\s+(\d{4}\s+)?remaster(ed)?.*$""", RegexOption.IGNORE_CASE)
    private val featTailRegex = Regex("""\s+(feat|ft)\.?\s+.*$""", RegexOption.IGNORE_CASE)
    private val dashSplitRegex = Regex("""^(.+?)\s+[-–—]\s+(.+)$""")
    private val tagTimeRegex = Regex("""\[(\d+):(\d+(?:[.:]\d+)?)]""")
    private val offsetRegex = Regex("""\[offset:\s*([+-]?\d+)]""", RegexOption.IGNORE_CASE)

    private fun cleanTrack(rawTitle: String, rawArtist: String): Pair<String, String> {
        val t = rawTitle
            .replace(noiseRegex, "")
            .replace(remasterTailRegex, "")
            .replace(featTailRegex, "")
            .trim()
        val a = rawArtist
            .replace(Regex("""\s+-\s+Topic$""", RegexOption.IGNORE_CASE), "")
            .replace(Regex("""VEVO$""", RegexOption.IGNORE_CASE), "")
            .trim()
        val m = dashSplitRegex.find(t)
        return if (m != null) {
            m.groupValues[2].trim() to m.groupValues[1].trim()
        } else {
            t to a
        }
    }

    private fun norm(s: String): String = s.lowercase().replace(Regex("""[^\p{L}\p{M}\p{N}]"""), "")

    private fun parseLrc(src: String): List<LyricLine> {
        val shiftSec = (offsetRegex.find(src)?.groupValues?.get(1)?.toDoubleOrNull() ?: 0.0) / 1000.0
        val raw = mutableListOf<Pair<Double, String>>()
        for (row in src.split(Regex("""\r?\n"""))) {
            val text = row
                .replace(Regex("""\[[^\]]*]"""), "")
                .replace(Regex("""<\d+:[\d.]+>"""), "")
                .trim()
            for (m in tagTimeRegex.findAll(row)) {
                val mins = m.groupValues[1].toDoubleOrNull() ?: 0.0
                val secs = m.groupValues[2].replace(':', '.').toDoubleOrNull() ?: 0.0
                val ts = max(0.0, mins * 60.0 + secs - shiftSec)
                raw.add(ts to text)
            }
        }
        raw.sortBy { it.first }
        val out = mutableListOf<LyricLine>()
        for (i in raw.indices) {
            val (t, txt) = raw[i]
            if (txt.isEmpty()) continue
            val end = if (i + 1 < raw.size) raw[i + 1].first else t + 6.0
            out.add(LyricLine(t, end, txt))
        }
        return out
    }

    private fun queryLrclib(params: Map<String, String>): List<JSONObject> {
        val qs = params.entries.joinToString("&") { (k, v) ->
            "${URLEncoder.encode(k, "UTF-8")}=${URLEncoder.encode(v, "UTF-8")}"
        }
        val conn = (URL("https://lrclib.net/api/search?$qs").openConnection() as HttpURLConnection).apply {
            connectTimeout = 6000
            readTimeout = 6000
            setRequestProperty("User-Agent", "Halftone-Android-Widget/0.5")
        }
        try {
            if (conn.responseCode !in 200..299) return emptyList()
            val body = conn.inputStream.bufferedReader().use { it.readText() }
            val arr = JSONArray(body)
            return List(arr.length()) { i -> arr.getJSONObject(i) }
        } finally {
            conn.disconnect()
        }
    }

    private fun bestMatch(hits: List<JSONObject>, cleanTitle: String, dur: Double): JSONObject? {
        val want = norm(cleanTitle)
        if (want.isEmpty()) return null
        return hits
            .filter { h ->
                val synced = h.optString("syncedLyrics", "")
                val plain = h.optString("plainLyrics", "")
                val tn = norm(h.optString("trackName", ""))
                (synced.isNotBlank() || plain.isNotBlank()) &&
                    tn.isNotEmpty() &&
                    (tn.contains(want) || want.contains(tn))
            }
            .minByOrNull { h ->
                val off = if (dur > 0.0) abs(h.optDouble("duration", dur) - dur) else 0.0
                val hasSynced = h.optString("syncedLyrics", "").isNotBlank()
                off + if (hasSynced && off < 20.0) 0.0 else 1000.0
            }
    }

    private fun fetchLyricsAsync(
        ctx: Context,
        key: String,
        rawTitle: String,
        rawArtist: String,
        dur: Double
    ) {
        lyricsExecutor.execute {
            try {
                Thread.sleep(450L)
                if (key != trackKey) return@execute

                val (cleanTitle, cleanArtist) = cleanTrack(rawTitle, rawArtist)
                val hits = mutableListOf<JSONObject>()
                if (cleanArtist.isNotBlank()) {
                    hits.addAll(queryLrclib(mapOf("track_name" to cleanTitle, "artist_name" to cleanArtist)))
                }
                var hit = bestMatch(hits, cleanTitle, dur)
                if (hit == null || hit.optString("syncedLyrics", "").isBlank()) {
                    val q = "$cleanArtist $cleanTitle".trim()
                    if (q.isNotBlank()) {
                        hits.addAll(queryLrclib(mapOf("q" to q)))
                        hit = bestMatch(hits, cleanTitle, dur)
                    }
                }
                if (key != trackKey) return@execute

                val result = if (hit == null) {
                    val inst = hits.any {
                        it.optBoolean("instrumental", false) &&
                            norm(it.optString("trackName", "")).contains(norm(cleanTitle))
                    }
                    CachedLyrics(if (inst) "instrumental" else "none", false, emptyList())
                } else {
                    val syncedStr = hit.optString("syncedLyrics", "")
                    val hitDur = hit.optDouble("duration", 0.0)
                    val timedOk = syncedStr.isNotBlank() && (dur <= 0.0 || abs(hitDur - dur) < 20.0)
                    if (timedOk) {
                        val parsed = parseLrc(syncedStr)
                        if (parsed.isNotEmpty()) CachedLyrics("ready", true, parsed)
                        else CachedLyrics("none", false, emptyList())
                    } else {
                        val plainStr = hit.optString("plainLyrics", "")
                            .ifBlank { syncedStr.replace(Regex("""\[[^\]]*]"""), "") }
                        val plainLines = plainStr.lines()
                            .map { it.trim() }
                            .filter { it.isNotEmpty() }
                            .map { LyricLine(0.0, 0.0, it) }
                        if (plainLines.isNotEmpty()) CachedLyrics("ready", false, plainLines)
                        else CachedLyrics("none", false, emptyList())
                    }
                }

                synchronized(lyricsCache) { lyricsCache[key] = result }
                if (key != trackKey) return@execute

                lyricsState = result.state
                lyricsSynced = result.synced
                lyricsLines = result.lines
                lastRenderedLineIdx = -999

                mainHandler.post {
                    if (key == trackKey && hasAnyWidgets(ctx)) {
                        pushUpdateToAllWidgets(ctx, forceFull = false)
                        if (playing) startTicker()
                    }
                }
            } catch (t: Throwable) {
                Log.w(TAG, "Background widget lyrics fetch failed: ${t.message}")
                if (key == trackKey) {
                    lyricsState = "offline"
                    mainHandler.post {
                        if (hasAnyWidgets(ctx)) pushUpdateToAllWidgets(ctx, forceFull = false)
                    }
                }
            }
        }
    }

    // =========================================================================
    // Album Color Extraction, Ambient Radial Aura, Dot Cover & Wave Progress Bar
    // =========================================================================

    private fun extractAccentPair(src: Bitmap): Pair<Int, Int> {
        val scaled = Bitmap.createScaledBitmap(src, 24, 24, true)
        var sumR = 0.0
        var sumG = 0.0
        var sumB = 0.0
        var totalW = 0.001
        val pixels = IntArray(24 * 24)
        scaled.getPixels(pixels, 0, 24, 0, 0, 24, 24)
        if (scaled !== src) scaled.recycle()

        for (px in pixels) {
            val r = Color.red(px)
            val g = Color.green(px)
            val b = Color.blue(px)
            val mx = max(r, max(g, b))
            val mn = min(r, min(g, b))
            val w = ((mx - mn) * mx).toDouble()
            sumR += r * w
            sumG += g * w
            sumB += b * w
            totalW += w
        }

        val ar = (sumR / totalW) / 255.0
        val ag = (sumG / totalW) / 255.0
        val ab = (sumB / totalW) / 255.0
        val top = max(ar, max(ag, ab))
        val primary = if (top <= 0.05) {
            Color.rgb(240, 173, 107)
        } else {
            val r = ((Math.pow(ar / top, 1.45) * 0.72 + 0.26).coerceIn(0.0, 1.0) * 255.0).toInt()
            val g = ((Math.pow(ag / top, 1.45) * 0.72 + 0.26).coerceIn(0.0, 1.0) * 255.0).toInt()
            val b = ((Math.pow(ab / top, 1.45) * 0.72 + 0.26).coerceIn(0.0, 1.0) * 255.0).toInt()
            // Keep desaturated/monochrome covers from looking flat muddy grey by gently warming
            val hsv = FloatArray(3)
            Color.RGBToHSV(r, g, b, hsv)
            if (hsv[1] < 0.22f) {
                hsv[0] = 32f
                hsv[1] = 0.42f
                hsv[2] = max(hsv[2], 0.88f)
                Color.HSVToColor(hsv)
            } else {
                Color.rgb(r, g, b)
            }
        }

        // Complementary shifted secondary hue for lush multi-tone ambient cinema glow
        val hsv2 = FloatArray(3)
        Color.colorToHSV(primary, hsv2)
        hsv2[0] = (hsv2[0] + 42f) % 360f
        hsv2[1] = (hsv2[1] * 0.85f).coerceIn(0.25f, 0.85f)
        hsv2[2] = (hsv2[2] * 0.82f).coerceIn(0.55f, 0.90f)
        val secondary = Color.HSVToColor(hsv2)

        return primary to secondary
    }

    /**
     * Renders a velvety, zero-hard-edge multi-radial glow bitmap tuned to the current song's
     * accent palette, clipped cleanly to the widget's 22dp-style corners.
     */
    private fun getAmbientAura(primary: Int, secondary: Int, bgStyle: String): Bitmap {
        val key = "$primary|$secondary|$bgStyle"
        val cached = ambientAuraBitmap
        if (cached != null && lastAuraKey == key) return cached

        val w = 240
        val h = 240
        val raw = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        val g = Canvas(raw)
        val p = Paint(Paint.ANTI_ALIAS_FLAG)

        val alphaScale = if (bgStyle == "clear") 0.55f else 1.0f

        // Soft primary glow behind center-left lyrics
        val c1 = Color.argb((42 * alphaScale).toInt(), Color.red(primary), Color.green(primary), Color.blue(primary))
        val c1Mid = Color.argb((14 * alphaScale).toInt(), Color.red(primary), Color.green(primary), Color.blue(primary))
        val c1End = Color.argb(0, Color.red(primary), Color.green(primary), Color.blue(primary))
        p.shader = RadialGradient(
            w * 0.42f, h * 0.46f, w * 0.56f,
            intArrayOf(c1, c1Mid, c1End),
            floatArrayOf(0f, 0.48f, 1f),
            Shader.TileMode.CLAMP
        )
        g.drawRect(0f, 0f, w.toFloat(), h.toFloat(), p)

        // Secondary complementary depth bloom lower-right
        val c2 = Color.argb((30 * alphaScale).toInt(), Color.red(secondary), Color.green(secondary), Color.blue(secondary))
        val c2End = Color.argb(0, Color.red(secondary), Color.green(secondary), Color.blue(secondary))
        p.shader = RadialGradient(
            w * 0.72f, h * 0.64f, w * 0.48f,
            intArrayOf(c2, c2End),
            floatArrayOf(0f, 1f),
            Shader.TileMode.CLAMP
        )
        g.drawRect(0f, 0f, w.toFloat(), h.toFloat(), p)

        // Clip smoothly to rounded corners so the aura never bleeds outside the rounded card
        val out = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        val og = Canvas(out)
        val maskPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.WHITE }
        val rect = RectF(0f, 0f, w.toFloat(), h.toFloat())
        og.drawRoundRect(rect, 26f, 26f, maskPaint)
        maskPaint.xfermode = PorterDuffXfermode(PorterDuff.Mode.SRC_IN)
        og.drawBitmap(raw, 0f, 0f, maskPaint)
        raw.recycle()

        ambientAuraBitmap = out
        lastAuraKey = key
        return out
    }

    private fun renderHalftoneCover(src: Bitmap, outSize: Int): Bitmap {
        val n = 22
        val minDim = min(src.width, src.height).coerceAtLeast(1)
        val cx = (src.width - minDim) / 2
        val cy = (src.height - minDim) / 2
        val cropped = Bitmap.createBitmap(src, cx, cy, minDim, minDim)
        val sampled = Bitmap.createScaledBitmap(cropped, n, n, true)
        if (cropped !== src) cropped.recycle()

        val pixels = IntArray(n * n)
        sampled.getPixels(pixels, 0, n, 0, 0, n, n)
        sampled.recycle()

        val out = Bitmap.createBitmap(outSize, outSize, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(out)
        val corner = outSize * 0.16f

        val bgPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.rgb(8, 10, 12) }
        val rect = RectF(0f, 0f, outSize.toFloat(), outSize.toFloat())
        canvas.drawRoundRect(rect, corner, corner, bgPaint)

        val dotLayer = Bitmap.createBitmap(outSize, outSize, Bitmap.Config.ARGB_8888)
        val dg = Canvas(dotLayer)
        val dotPaint = Paint(Paint.ANTI_ALIAS_FLAG)
        val cell = outSize.toFloat() / n.toFloat()

        for (y in 0 until n) {
            for (x in 0 until n) {
                val px = pixels[y * n + x]
                val r = min(255, (Color.red(px) * 1.18f + 10f).toInt())
                val g = min(255, (Color.green(px) * 1.18f + 10f).toInt())
                val b = min(255, (Color.blue(px) * 1.18f + 10f).toInt())
                val lum = (r * 0.30f + g * 0.59f + b * 0.11f) / 255f
                if (lum < 0.05f) continue
                val radius = cell * (0.16f + 0.36f * sqrt(lum))
                dotPaint.color = Color.rgb(r, g, b)
                dg.drawCircle((x + 0.5f) * cell, (y + 0.5f) * cell, radius, dotPaint)
            }
        }

        val mask = Bitmap.createBitmap(outSize, outSize, Bitmap.Config.ARGB_8888)
        val mg = Canvas(mask)
        val mp = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.WHITE }
        mg.drawRoundRect(rect, corner, corner, mp)
        mp.xfermode = PorterDuffXfermode(PorterDuff.Mode.SRC_IN)
        mg.drawBitmap(dotLayer, 0f, 0f, mp)
        dotLayer.recycle()

        canvas.drawBitmap(mask, 0f, 0f, null)
        mask.recycle()
        return out
    }

    /**
     * Halftone signature dot-matrix wave seek bar: dots ripple subtly near the glowing playhead while playing.
     */
    private fun renderDotProgressBar(fraction: Float, accent: Int, isPlaying: Boolean, tick: Int): Bitmap {
        val w = 440
        val h = 22
        val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        val g = Canvas(bmp)
        val p = Paint(Paint.ANTI_ALIAS_FLAG)
        val clamped = fraction.coerceIn(0f, 1f)
        val cols = 54
        val step = (w - 20f) / (cols - 1).toFloat()
        val cy = h / 2f
        val headX = 10f + clamped * (w - 20f)
        val rA = Color.red(accent)
        val gA = Color.green(accent)
        val bA = Color.blue(accent)

        for (i in 0 until cols) {
            val x = 10f + i * step
            val past = x <= headX + 1f
            p.color = if (past) accent else Color.argb(72, 140, 148, 146)
            g.drawCircle(x, cy, if (past) 2.4f else 1.55f, p)

            if (isPlaying && past) {
                val dist = abs(x - headX)
                val near = exp(-(dist * dist) / (36f * 36f)).toFloat()
                val ripple = (0.5f + 0.5f * sin(i * 0.75 + tick * 0.9).toFloat())
                val lift = (near * 0.95f + ripple * 0.35f) * if (dist < 110f) 1f else 0.45f
                if (lift > 0.38f) {
                    val alpha = ((lift - 0.32f) * 230f).toInt().coerceIn(24, 175)
                    p.color = Color.argb(alpha, rA, gA, bA)
                    g.drawCircle(x, cy - 5.2f, 1.55f, p)
                    g.drawCircle(x, cy + 5.2f, 1.55f, p)
                }
            }
        }
        if (durSec > 0.0) {
            p.color = Color.argb(95, rA, gA, bA)
            g.drawCircle(headX, cy, 7.2f, p)
            p.color = Color.rgb(255, 250, 242)
            g.drawCircle(headX, cy, 3.3f, p)
        }
        return bmp
    }

    private fun formatTime(sec: Double): String {
        val total = sec.toInt().coerceAtLeast(0)
        return "${total / 60}:${String.format("%02d", total % 60)}"
    }

    // =========================================================================
    // RemoteViews Rendering (60 FPS RenderThread AVDs + Staggered ViewFlipper)
    // =========================================================================

    fun pushUpdateToAllWidgets(ctx: Context, forceFull: Boolean = false) {
        val mgr = AppWidgetManager.getInstance(ctx) ?: return
        val providers = listOf(
            HalftoneWidgetCompactProvider::class.java to SizeTier.COMPACT,
            HalftoneWidgetMediumProvider::class.java to SizeTier.MEDIUM,
            HalftoneWidgetLargeProvider::class.java to SizeTier.LARGE
        )
        for ((cls, tier) in providers) {
            val ids = try {
                mgr.getAppWidgetIds(ComponentName(ctx, cls))
            } catch (_: Throwable) {
                IntArray(0)
            }
            for (id in ids) {
                updateSingleWidget(ctx, mgr, id, tier, mgr.getAppWidgetOptions(id), forceFull)
            }
        }
    }

    fun updateSingleWidget(
        ctx: Context,
        mgr: AppWidgetManager,
        widgetId: Int,
        defaultTier: SizeTier,
        options: Bundle?,
        forceFull: Boolean = true
    ) {
        try {
            val doFull = forceFull || !initializedWidgets.contains(widgetId)
            val rv = buildRemoteViews(ctx, widgetId, defaultTier, options, doFull)
            if (doFull) {
                mgr.updateAppWidget(widgetId, rv)
                initializedWidgets.add(widgetId)
            } else {
                mgr.partiallyUpdateAppWidget(widgetId, rv)
            }
        } catch (t: Throwable) {
            Log.e(TAG, "Failed updating widget $widgetId", t)
        }
    }

    private fun resolveTier(defaultTier: SizeTier, options: Bundle?): Pair<SizeTier, Int> {
        val minH = options?.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 0) ?: 0
        val minW = options?.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 0) ?: 0
        val tier = if (minH > 0) {
            when {
                minH < 96 -> SizeTier.COMPACT
                minH < 210 -> SizeTier.MEDIUM
                else -> SizeTier.LARGE
            }
        } else {
            defaultTier
        }
        return tier to minW
    }

    private fun bgDrawableFor(cfg: WidgetConfig): Int {
        if (cfg.layout == "kinetic" && cfg.bgStyle != "clear") {
            return R.drawable.widget_bg_amoled
        }
        return when (cfg.bgStyle) {
            "glass" -> R.drawable.widget_bg_glass
            "clear" -> R.drawable.widget_bg_clear
            else -> R.drawable.widget_bg_amoled
        }
    }

    private fun openAppIntent(ctx: Context): PendingIntent {
        val intent = Intent(ctx, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
        }
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0
        return PendingIntent.getActivity(ctx, 1001, intent, flags)
    }

    private fun controlIntent(ctx: Context, action: String, reqCode: Int): PendingIntent {
        val intent = Intent(ctx, HalftoneWidgetMediumProvider::class.java).apply {
            this.action = action
        }
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0
        return PendingIntent.getBroadcast(ctx, reqCode, intent, flags)
    }

    private fun tintEqualizer(rv: RemoteViews, viewId: Int, color: Int) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            try {
                rv.setColorStateList(viewId, "setIndeterminateTintList", ColorStateList.valueOf(color))
            } catch (_: Throwable) {
            }
        }
    }

    private fun dynamicFontSp(text: String, tier: SizeTier, layout: String, narrow: Boolean): Float {
        val len = text.length
        return when (tier) {
            SizeTier.COMPACT -> when {
                len > 42 -> if (narrow) 12.5f else 13.5f
                len > 26 -> if (narrow) 13.5f else 15f
                else -> if (layout == "kinetic") 17f else 15.5f
            }
            SizeTier.MEDIUM -> {
                val base = when (layout) {
                    "kinetic" -> when {
                        len <= 18 -> 26f
                        len <= 34 -> 22.5f
                        len <= 52 -> 19.5f
                        else -> 17f
                    }
                    "lyrics" -> when {
                        len <= 20 -> 23f
                        len <= 38 -> 20f
                        len <= 54 -> 18f
                        else -> 16f
                    }
                    "cover" -> 15.5f
                    else -> when {
                        len <= 22 -> 21f
                        len <= 42 -> 18.5f
                        else -> 16.5f
                    }
                }
                if (narrow) (base - 2.5f).coerceAtLeast(13.5f) else base
            }
            SizeTier.LARGE -> {
                val base = when (layout) {
                    "kinetic" -> when {
                        len <= 18 -> 32f
                        len <= 34 -> 28f
                        len <= 54 -> 24f
                        else -> 20.5f
                    }
                    "lyrics" -> when {
                        len <= 20 -> 27f
                        len <= 38 -> 23.5f
                        else -> 20f
                    }
                    "cover" -> 19f
                    else -> when {
                        len <= 22 -> 25f
                        len <= 44 -> 21.5f
                        else -> 18.5f
                    }
                }
                if (narrow) (base - 3.5f).coerceAtLeast(16f) else base
            }
        }
    }

    private fun buildRemoteViews(
        ctx: Context,
        widgetId: Int,
        defaultTier: SizeTier,
        options: Bundle?,
        isFullUpdate: Boolean
    ): RemoteViews {
        val cfg = getConfig(ctx)
        val (tier, minW) = resolveTier(defaultTier, options)
        val narrow = minW in 1..220

        val layoutRes = when (tier) {
            SizeTier.COMPACT -> R.layout.widget_halftone_compact
            SizeTier.MEDIUM -> R.layout.widget_halftone_medium
            SizeTier.LARGE -> R.layout.widget_halftone_large
        }
        val rv = RemoteViews(ctx.packageName, layoutRes)

        if (isFullUpdate) {
            rv.setInt(R.id.widget_root, "setBackgroundResource", bgDrawableFor(cfg))
            rv.setOnClickPendingIntent(R.id.widget_root, openAppIntent(ctx))
        }

        val hasTrack = title.isNotBlank()
        val notifOk = HalftoneBridge.isNotificationAccessEnabled(ctx)
        val pos = currentPosSec()
        val idx = activeLineIndex(pos)

        val prevText = if (idx > 0 && idx - 1 in lyricsLines.indices) lyricsLines[idx - 1].text else ""
        val activeText = when {
            !notifOk -> "Open Halftone to allow Music Access"
            !hasTrack -> "Play any song to sync live lyrics"
            idx in lyricsLines.indices -> lyricsLines[idx].text
            lyricsState == "loading" -> "Finding lyrics…"
            lyricsState == "instrumental" -> "♪  Instrumental"
            lyricsState == "none" -> title
            lyricsState == "offline" -> title
            lyricsLines.isNotEmpty() -> lyricsLines[0].text
            else -> title
        }
        val nextText = if (idx + 1 in lyricsLines.indices) lyricsLines[idx + 1].text else ""
        val next2Text = if (idx + 2 in lyricsLines.indices) lyricsLines[idx + 2].text else ""

        val accent = accentColor
        val ivory = Color.rgb(242, 239, 233)
        val dimText = Color.rgb(142, 150, 148)
        val faintText = Color.argb(148, 186, 192, 190)
        val progressFrac = if (durSec > 0.0) (pos / durSec).toFloat().coerceIn(0f, 1f) else 0f

        val showCover = (cfg.layout == "both" || cfg.layout == "cover") && !narrow && hasTrack
        val playIcon = if (playing) R.drawable.ic_widget_pause else R.drawable.ic_widget_play

        // Layer 1: Dynamic song-colored velvety radial aura (never flat monochrome!)
        if (hasTrack) {
            rv.setViewVisibility(R.id.widget_aura_bg, View.VISIBLE)
            rv.setImageViewBitmap(
                R.id.widget_aura_bg,
                getAmbientAura(accentColor, secondaryAccentColor, cfg.bgStyle)
            )
        } else {
            rv.setViewVisibility(R.id.widget_aura_bg, View.GONE)
        }

        // Layer 2: 60 FPS GPU-accelerated radial bokeh + multi-layer parallax sparkles (NO flat tint!)
        val showParticles = hasTrack && playing && (cfg.layout == "kinetic" || cfg.layout == "lyrics" || cfg.layout == "both")
        rv.setViewVisibility(R.id.widget_anim_bg, if (showParticles) View.VISIBLE else View.GONE)

        // Layer 3: 60 FPS live 5-bar equalizer (shown in ALL layouts including Kinetic so top bar stays alive!)
        if (tier != SizeTier.COMPACT) {
            val showEq = hasTrack && playing
            rv.setViewVisibility(R.id.widget_anim_eq, if (showEq) View.VISIBLE else View.GONE)
            if (showEq) {
                tintEqualizer(rv, R.id.widget_anim_eq, accent)
            }
        }

        // Only flip ViewFlipper when the visible text actually changes (prevents redundant blank dips on identical repeated lines)
        val lineSig = "$trackKey|$activeText|$nextText"
        val prevSig = widgetLastLineMap[widgetId]
        val curSlot = widgetSlotMap[widgetId] ?: 0
        val lineChanged = prevSig != null && prevSig != lineSig
        val targetSlot = if (isFullUpdate) {
            0
        } else if (lineChanged) {
            1 - curSlot
        } else {
            curSlot
        }
        widgetSlotMap[widgetId] = targetSlot
        widgetLastLineMap[widgetId] = lineSig

        // Reactive dot-matrix progress bar
        rv.setImageViewBitmap(
            R.id.widget_progress,
            renderDotProgressBar(progressFrac, accent, playing, progressWaveTick)
        )

        val activeSp = dynamicFontSp(activeText, tier, cfg.layout, narrow)

        when (tier) {
            SizeTier.COMPACT -> {
                if (showCover && dottedCoverBitmap != null) {
                    rv.setViewVisibility(R.id.widget_cover, View.VISIBLE)
                    rv.setImageViewBitmap(R.id.widget_cover, dottedCoverBitmap)
                } else {
                    rv.setViewVisibility(R.id.widget_cover, View.GONE)
                }

                val activeId = if (targetSlot == 0) R.id.widget_line_active_0 else R.id.widget_line_active_1
                rv.setTextViewText(activeId, activeText)
                rv.setTextViewTextSize(activeId, TypedValue.COMPLEX_UNIT_SP, activeSp)
                rv.setTextColor(activeId, if (hasTrack) ivory else dimText)
                if (isFullUpdate || lineChanged) {
                    rv.setInt(R.id.widget_lyric_flipper, "setDisplayedChild", targetSlot)
                }

                val metaStr = if (hasTrack) {
                    listOf(title, artist).filter { it.isNotBlank() }.joinToString(" · ")
                } else {
                    "Halftone"
                }
                rv.setTextViewText(R.id.widget_meta, metaStr)
                rv.setTextColor(R.id.widget_meta, if (hasTrack) accent else dimText)
                rv.setViewVisibility(
                    R.id.widget_meta,
                    if (cfg.layout == "kinetic" && hasTrack && idx in lyricsLines.indices) View.GONE else View.VISIBLE
                )

                rv.setViewVisibility(
                    R.id.widget_btn_toggle,
                    if (cfg.showControls && hasTrack) View.VISIBLE else View.GONE
                )
                rv.setImageViewResource(R.id.widget_btn_toggle, playIcon)
                if (isFullUpdate) {
                    rv.setOnClickPendingIntent(
                        R.id.widget_btn_toggle,
                        controlIntent(ctx, HalftoneWidgetProviderBase.ACTION_TOGGLE, 2002)
                    )
                }
            }

            SizeTier.MEDIUM -> {
                // Keep a sleek top bar visible in ALL layouts (in Kinetic it shows minimal song title + live 60 FPS equalizer)
                rv.setViewVisibility(R.id.widget_header, View.VISIBLE)

                if (showCover && dottedCoverBitmap != null) {
                    rv.setViewVisibility(R.id.widget_cover, View.VISIBLE)
                    rv.setImageViewBitmap(R.id.widget_cover, dottedCoverBitmap)
                } else {
                    rv.setViewVisibility(R.id.widget_cover, View.GONE)
                }

                if (cfg.layout == "kinetic" && hasTrack) {
                    rv.setTextViewText(R.id.widget_title, listOf(title, artist).filter { it.isNotBlank() }.joinToString(" · "))
                    rv.setTextColor(R.id.widget_title, Color.argb(175, 224, 221, 214))
                    rv.setTextViewTextSize(R.id.widget_title, TypedValue.COMPLEX_UNIT_SP, 11.5f)
                    rv.setViewVisibility(R.id.widget_artist, View.GONE)
                } else {
                    rv.setTextViewText(R.id.widget_title, if (hasTrack) title else "Halftone")
                    rv.setTextColor(R.id.widget_title, ivory)
                    rv.setTextViewTextSize(R.id.widget_title, TypedValue.COMPLEX_UNIT_SP, 13.5f)
                    rv.setViewVisibility(R.id.widget_artist, View.VISIBLE)
                    rv.setTextViewText(R.id.widget_artist, if (hasTrack) artist else "Waiting for music")
                    rv.setTextColor(R.id.widget_artist, if (hasTrack) accent else dimText)
                }

                val activeId = if (targetSlot == 0) R.id.widget_line_active_0 else R.id.widget_line_active_1
                val nextId = if (targetSlot == 0) R.id.widget_line_next_0 else R.id.widget_line_next_1

                rv.setTextViewText(activeId, activeText)
                rv.setTextViewTextSize(activeId, TypedValue.COMPLEX_UNIT_SP, activeSp)
                rv.setTextColor(activeId, if (hasTrack) ivory else dimText)

                val showNext = nextText.isNotBlank() && cfg.layout != "cover"
                rv.setViewVisibility(nextId, if (showNext) View.VISIBLE else View.GONE)
                rv.setTextViewText(nextId, nextText)
                rv.setTextViewTextSize(
                    nextId,
                    TypedValue.COMPLEX_UNIT_SP,
                    if (cfg.layout == "kinetic") 14f else 13f
                )
                rv.setTextColor(nextId, faintText)

                if (isFullUpdate || lineChanged) {
                    rv.setInt(R.id.widget_lyric_flipper, "setDisplayedChild", targetSlot)
                }

                rv.setViewVisibility(
                    R.id.widget_controls,
                    if (cfg.showControls && hasTrack) View.VISIBLE else View.GONE
                )
                rv.setImageViewResource(R.id.widget_btn_toggle, playIcon)
                if (isFullUpdate) {
                    rv.setOnClickPendingIntent(
                        R.id.widget_btn_prev,
                        controlIntent(ctx, HalftoneWidgetProviderBase.ACTION_PREV, 2001)
                    )
                    rv.setOnClickPendingIntent(
                        R.id.widget_btn_toggle,
                        controlIntent(ctx, HalftoneWidgetProviderBase.ACTION_TOGGLE, 2002)
                    )
                    rv.setOnClickPendingIntent(
                        R.id.widget_btn_next,
                        controlIntent(ctx, HalftoneWidgetProviderBase.ACTION_NEXT, 2003)
                    )
                }
            }

            SizeTier.LARGE -> {
                rv.setViewVisibility(R.id.widget_header, View.VISIBLE)

                if (showCover && dottedCoverBitmap != null) {
                    rv.setViewVisibility(R.id.widget_cover, View.VISIBLE)
                    rv.setImageViewBitmap(R.id.widget_cover, dottedCoverBitmap)
                } else {
                    rv.setViewVisibility(R.id.widget_cover, View.GONE)
                }

                if (cfg.layout == "kinetic" && hasTrack) {
                    rv.setTextViewText(R.id.widget_title, listOf(title, artist).filter { it.isNotBlank() }.joinToString(" · "))
                    rv.setTextColor(R.id.widget_title, Color.argb(175, 224, 221, 214))
                    rv.setTextViewTextSize(R.id.widget_title, TypedValue.COMPLEX_UNIT_SP, 12.5f)
                    rv.setViewVisibility(R.id.widget_artist, View.GONE)
                } else {
                    rv.setTextViewText(R.id.widget_title, if (hasTrack) title else "Halftone")
                    rv.setTextColor(R.id.widget_title, ivory)
                    rv.setTextViewTextSize(R.id.widget_title, TypedValue.COMPLEX_UNIT_SP, 15f)
                    rv.setViewVisibility(R.id.widget_artist, View.VISIBLE)
                    rv.setTextViewText(R.id.widget_artist, if (hasTrack) artist else "Start a song in any player")
                    rv.setTextColor(R.id.widget_artist, if (hasTrack) accent else dimText)
                }

                val prevId = if (targetSlot == 0) R.id.widget_line_prev_0 else R.id.widget_line_prev_1
                val activeId = if (targetSlot == 0) R.id.widget_line_active_0 else R.id.widget_line_active_1
                val nextId = if (targetSlot == 0) R.id.widget_line_next_0 else R.id.widget_line_next_1
                val next2Id = if (targetSlot == 0) R.id.widget_line_next2_0 else R.id.widget_line_next2_1

                val showPrev = prevText.isNotBlank() && cfg.layout != "kinetic" && cfg.layout != "cover"
                rv.setViewVisibility(prevId, if (showPrev) View.VISIBLE else View.GONE)
                rv.setTextViewText(prevId, prevText)
                rv.setTextColor(prevId, Color.argb(95, 165, 172, 170))

                rv.setTextViewText(activeId, activeText)
                rv.setTextViewTextSize(activeId, TypedValue.COMPLEX_UNIT_SP, activeSp)
                rv.setTextColor(activeId, if (hasTrack) ivory else dimText)

                rv.setViewVisibility(nextId, if (nextText.isNotBlank()) View.VISIBLE else View.GONE)
                rv.setTextViewText(nextId, nextText)
                rv.setTextViewTextSize(
                    nextId,
                    TypedValue.COMPLEX_UNIT_SP,
                    if (cfg.layout == "kinetic") 16f else 15f
                )
                rv.setTextColor(nextId, faintText)

                val showNext2 = next2Text.isNotBlank() && cfg.layout != "kinetic"
                rv.setViewVisibility(next2Id, if (showNext2) View.VISIBLE else View.GONE)
                rv.setTextViewText(next2Id, next2Text)
                rv.setTextColor(next2Id, Color.argb(80, 160, 168, 166))

                if (isFullUpdate || lineChanged) {
                    rv.setInt(R.id.widget_lyric_flipper, "setDisplayedChild", targetSlot)
                }

                rv.setTextViewText(R.id.widget_time_elapsed, if (hasTrack) formatTime(pos) else "0:00")
                rv.setTextViewText(R.id.widget_time_total, if (hasTrack && durSec > 0.0) formatTime(durSec) else "0:00")
                rv.setTextColor(R.id.widget_time_elapsed, dimText)
                rv.setTextColor(R.id.widget_time_total, dimText)

                rv.setViewVisibility(
                    R.id.widget_controls,
                    if (cfg.showControls && hasTrack) View.VISIBLE else View.GONE
                )
                rv.setImageViewResource(R.id.widget_btn_toggle, playIcon)
                if (isFullUpdate) {
                    rv.setOnClickPendingIntent(
                        R.id.widget_btn_prev,
                        controlIntent(ctx, HalftoneWidgetProviderBase.ACTION_PREV, 2001)
                    )
                    rv.setOnClickPendingIntent(
                        R.id.widget_btn_toggle,
                        controlIntent(ctx, HalftoneWidgetProviderBase.ACTION_TOGGLE, 2002)
                    )
                    rv.setOnClickPendingIntent(
                        R.id.widget_btn_next,
                        controlIntent(ctx, HalftoneWidgetProviderBase.ACTION_NEXT, 2003)
                    )
                }
            }
        }

        return rv
    }
}
