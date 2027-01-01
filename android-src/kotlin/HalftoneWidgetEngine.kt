package com.saurav.halftone

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.PorterDuff
import android.graphics.PorterDuffXfermode
import android.graphics.Rect
import android.graphics.RectF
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
import java.util.concurrent.Executors
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt

/**
 * Standalone native Android background lyrics + rendering engine for Halftone home-screen widgets.
 * Runs directly off HalftoneMediaListenerService so live synced lyrics, dot-matrix cover art,
 * accent colors, and transport controls work on the home screen WITHOUT opening the app.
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
        val state: String, // "ready" | "none" | "instrumental" | "offline"
        val synced: Boolean,
        val lines: List<LyricLine>
    )

    private val mainHandler = Handler(Looper.getMainLooper())
    private val lyricsExecutor = Executors.newSingleThreadExecutor()
    private val lyricsCache = object : LinkedHashMap<String, CachedLyrics>(32, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, CachedLyrics>?): Boolean =
            size > 32
    }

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

    @Volatile private var accentColor: Int = Color.rgb(240, 173, 107) // Halftone warm amber
    @Volatile private var dottedCoverBitmap: Bitmap? = null
    @Volatile private var kineticBackdropBitmap: Bitmap? = null
    @Volatile private var lastBackdropAccent: Int = 0
    @Volatile private var coverArtKey: String = ""

    @Volatile private var tickerActive: Boolean = false
    @Volatile private var lastRenderedLineIdx: Int = -999
    @Volatile private var lastProgressRenderMs: Long = 0L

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

            if (idx != lastRenderedLineIdx || (nowMs - lastProgressRenderMs) >= 1400L) {
                lastRenderedLineIdx = idx
                lastProgressRenderMs = nowMs
                pushUpdateToAllWidgets(ctx)
            }

            // Dynamically wake right when the next lyric line hits (or max every 900ms for smooth progress)
            val delayMs = computeNextDelayMs(pos, idx)
            mainHandler.postDelayed(this, delayMs)
        }
    }

    // =========================================================================
    // Config & Widget Inventory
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
        pushUpdateToAllWidgets(ctx.applicationContext)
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
    // Media & Cover Ingestion (called directly from HalftoneMediaListenerService)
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
                coverArtKey = ""
                accentColor = Color.rgb(240, 173, 107)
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

        if (trackChanged || playChanged || abs(activeLineIndex(currentPosSec()) - lastRenderedLineIdx) > 0) {
            lastRenderedLineIdx = activeLineIndex(currentPosSec())
            lastProgressRenderMs = SystemClock.elapsedRealtime()
            pushUpdateToAllWidgets(appCtx)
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
        } else {
            accentColor = extractAccentColor(bitmap)
            dottedCoverBitmap = renderHalftoneCover(bitmap, 168)
        }

        if (hasAnyWidgets(appCtx)) {
            pushUpdateToAllWidgets(appCtx)
        }
    }

    fun onScreenWake(ctx: Context) {
        val appCtx = ctx.applicationContext
        appContext = appCtx
        if (!hasAnyWidgets(appCtx)) return
        HalftoneMediaListenerService.refreshActiveSessions(appCtx)
        pushUpdateToAllWidgets(appCtx)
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
        if (title.isNotBlank() && lyricsState == "loading" || (title.isNotBlank() && lyricsLines.isEmpty() && lyricsState == "idle")) {
            val cached = synchronized(lyricsCache) { lyricsCache[trackKey] }
            if (cached != null) {
                lyricsState = cached.state
                lyricsSynced = cached.synced
                lyricsLines = cached.lines
            } else {
                fetchLyricsAsync(appCtx, trackKey, title, artist, durSec)
            }
        }
        pushUpdateToAllWidgets(appCtx)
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
            if (lines[mid].t <= posSec + 0.05) {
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
                if (deltaMs in 80L..1200L) return deltaMs
            }
        }
        return 750L
    }

    // =========================================================================
    // Pure Kotlin LRCLIB Synced Lyrics Fetcher & Parser (matches ui/core.js)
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
                // Brief settle so quick song skips don't spam LRCLIB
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
                        pushUpdateToAllWidgets(ctx)
                        if (playing) startTicker()
                    }
                }
            } catch (t: Throwable) {
                Log.w(TAG, "Background widget lyrics fetch failed: ${t.message}")
                if (key == trackKey) {
                    lyricsState = "offline"
                    mainHandler.post {
                        if (hasAnyWidgets(ctx)) pushUpdateToAllWidgets(ctx)
                    }
                }
            }
        }
    }

    // =========================================================================
    // Halftone Visual Bitmaps (Dot-Matrix Cover, Dot Progress Bar, Starfield)
    // =========================================================================

    private fun extractAccentColor(src: Bitmap): Int {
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
        if (top <= 0.05) return Color.rgb(220, 220, 212)

        fun lift(c: Double): Int {
            val v = (Math.pow(c / top, 1.5) * 0.74 + 0.24).coerceIn(0.0, 1.0)
            return (v * 255.0).toInt()
        }
        return Color.rgb(lift(ar), lift(ag), lift(ab))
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

        // Clip rounded square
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
                dg.drawCircle(
                    (x + 0.5f) * cell,
                    (y + 0.5f) * cell,
                    radius,
                    dotPaint
                )
            }
        }

        // Mask dotLayer into rounded rect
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

    private fun renderDotProgressBar(fraction: Float, accent: Int): Bitmap {
        val w = 420
        val h = 14
        val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        val g = Canvas(bmp)
        val p = Paint(Paint.ANTI_ALIAS_FLAG)
        val clamped = fraction.coerceIn(0f, 1f)
        val cols = 52
        val step = (w - 16f) / (cols - 1).toFloat()
        val cy = h / 2f
        val headX = 8f + clamped * (w - 16f)

        for (i in 0 until cols) {
            val x = 8f + i * step
            val past = x <= headX + 1f
            p.color = if (past) accent else Color.argb(95, 130, 140, 138)
            g.drawCircle(x, cy, if (past) 2.5f else 1.7f, p)
        }
        if (durSec > 0.0) {
            p.color = Color.argb(110, Color.red(accent), Color.green(accent), Color.blue(accent))
            g.drawCircle(headX, cy, 5.8f, p)
            p.color = Color.rgb(255, 250, 242)
            g.drawCircle(headX, cy, 3.2f, p)
        }
        return bmp
    }

    private fun getKineticBackdrop(accent: Int): Bitmap {
        val existing = kineticBackdropBitmap
        if (existing != null && lastBackdropAccent == accent) return existing
        val w = 360
        val h = 240
        val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        val g = Canvas(bmp)
        val p = Paint(Paint.ANTI_ALIAS_FLAG)

        // Subtle deterministic 4-point sparkles & glowing motes in pure void (no boxy background)
        val r = Color.red(accent)
        val gr = Color.green(accent)
        val b = Color.blue(accent)

        for (i in 0 until 44) {
            val h1 = fract(sin(i * 127.1 + 31.7) * 43758.5453)
            val h2 = fract(sin(i * 269.5 + 18.3) * 24634.6345)
            val h3 = fract(sin(i * 419.2 + 71.1) * 19531.3211)
            val px = (h1 * w).toFloat()
            val py = (h2 * h).toFloat()
            val isStar = h3 > 0.78
            val alpha = (if (isStar) 150 else 85) + (h3 * 60).toInt()
            p.color = if (h1 > 0.55) {
                Color.argb(alpha.coerceAtMost(210), 245, 242, 236)
            } else {
                Color.argb(alpha.coerceAtMost(210), r, gr, b)
            }
            if (isStar) {
                val len = 4.5f + (h3 * 5f).toFloat()
                p.strokeWidth = 1.4f
                g.drawLine(px - len, py, px + len, py, p)
                g.drawLine(px, py - len, px, py + len, p)
                g.drawCircle(px, py, 1.8f, p)
            } else {
                g.drawCircle(px, py, 1.1f + (h3 * 1.4f).toFloat(), p)
            }
        }
        lastBackdropAccent = accent
        kineticBackdropBitmap = bmp
        return bmp
    }

    private fun fract(v: Double): Double = v - kotlin.math.floor(v)

    private fun formatTime(sec: Double): String {
        val total = sec.toInt().coerceAtLeast(0)
        return "${total / 60}:${String.format("%02d", total % 60)}"
    }

    // =========================================================================
    // RemoteViews Rendering (Responsive across all sizes & 4 Settings layouts)
    // =========================================================================

    fun pushUpdateToAllWidgets(ctx: Context) {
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
                updateSingleWidget(ctx, mgr, id, tier, mgr.getAppWidgetOptions(id))
            }
        }
    }

    fun updateSingleWidget(
        ctx: Context,
        mgr: AppWidgetManager,
        widgetId: Int,
        defaultTier: SizeTier,
        options: Bundle?
    ) {
        try {
            val rv = buildRemoteViews(ctx, widgetId, defaultTier, options)
            mgr.updateAppWidget(widgetId, rv)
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
                minH < 196 -> SizeTier.MEDIUM
                else -> SizeTier.LARGE
            }
        } else {
            defaultTier
        }
        return tier to minW
    }

    private fun bgDrawableFor(cfg: WidgetConfig): Int {
        // Kinetic layout favors pure AMOLED black unless user explicitly picks Clear/Transparent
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

    private fun buildRemoteViews(
        ctx: Context,
        widgetId: Int,
        defaultTier: SizeTier,
        options: Bundle?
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

        // Background style & tap-to-open-app
        rv.setInt(R.id.widget_root, "setBackgroundResource", bgDrawableFor(cfg))
        rv.setOnClickPendingIntent(R.id.widget_root, openAppIntent(ctx))

        // Subtle starfield backdrop ONLY in Kinetic mode
        if (cfg.layout == "kinetic" && title.isNotBlank()) {
            rv.setViewVisibility(R.id.widget_bg_fx, View.VISIBLE)
            rv.setImageViewBitmap(R.id.widget_bg_fx, getKineticBackdrop(accentColor))
        } else {
            rv.setViewVisibility(R.id.widget_bg_fx, View.GONE)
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
        val ivory = Color.rgb(236, 233, 226)
        val dimText = Color.rgb(138, 146, 144)
        val faintText = Color.argb(125, 175, 182, 180)
        val progressFrac = if (durSec > 0.0) (pos / durSec).toFloat().coerceIn(0f, 1f) else 0f

        val showCover = (cfg.layout == "both" || cfg.layout == "cover") && !narrow && hasTrack
        val playIcon = if (playing) R.drawable.ic_widget_pause else R.drawable.ic_widget_play

        // Always render dot-matrix progress bar
        rv.setImageViewBitmap(R.id.widget_progress, renderDotProgressBar(progressFrac, accent))

        when (tier) {
            SizeTier.COMPACT -> {
                if (showCover && dottedCoverBitmap != null) {
                    rv.setViewVisibility(R.id.widget_cover, View.VISIBLE)
                    rv.setImageViewBitmap(R.id.widget_cover, dottedCoverBitmap)
                } else {
                    rv.setViewVisibility(R.id.widget_cover, View.GONE)
                }

                val activeSp = when {
                    cfg.layout == "kinetic" -> if (narrow) 14f else 16.5f
                    cfg.layout == "lyrics" -> if (narrow) 13.5f else 15.5f
                    else -> if (narrow) 13f else 14.5f
                }
                rv.setTextViewText(R.id.widget_line_active, activeText)
                rv.setTextViewTextSize(R.id.widget_line_active, TypedValue.COMPLEX_UNIT_SP, activeSp)
                rv.setTextColor(R.id.widget_line_active, if (hasTrack) ivory else dimText)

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
                rv.setOnClickPendingIntent(
                    R.id.widget_btn_toggle,
                    controlIntent(ctx, HalftoneWidgetProviderBase.ACTION_TOGGLE, 2002)
                )
            }

            SizeTier.MEDIUM -> {
                val showHeader = cfg.layout != "kinetic" || !hasTrack
                rv.setViewVisibility(R.id.widget_header, if (showHeader) View.VISIBLE else View.GONE)

                if (showCover && dottedCoverBitmap != null) {
                    rv.setViewVisibility(R.id.widget_cover, View.VISIBLE)
                    rv.setImageViewBitmap(R.id.widget_cover, dottedCoverBitmap)
                } else {
                    rv.setViewVisibility(R.id.widget_cover, View.GONE)
                }

                rv.setTextViewText(R.id.widget_title, if (hasTrack) title else "Halftone")
                rv.setTextViewText(R.id.widget_artist, if (hasTrack) artist else "Waiting for music")
                rv.setTextColor(R.id.widget_artist, if (hasTrack) accent else dimText)
                rv.setTextViewText(R.id.widget_badge, if (hasTrack && appName.isNotBlank()) appName else "")
                rv.setTextColor(R.id.widget_badge, dimText)
                rv.setViewVisibility(
                    R.id.widget_badge,
                    if (hasTrack && !narrow && cfg.layout != "cover") View.VISIBLE else View.GONE
                )

                val activeSp = when (cfg.layout) {
                    "kinetic" -> if (narrow) 18f else 22f
                    "lyrics" -> if (narrow) 16f else 19f
                    "cover" -> if (narrow) 13f else 14.5f
                    else -> if (narrow) 15f else 17.5f
                }
                rv.setTextViewText(R.id.widget_line_active, activeText)
                rv.setTextViewTextSize(R.id.widget_line_active, TypedValue.COMPLEX_UNIT_SP, activeSp)
                rv.setTextColor(R.id.widget_line_active, if (hasTrack) ivory else dimText)

                val showNext = nextText.isNotBlank() && cfg.layout != "cover"
                rv.setViewVisibility(R.id.widget_line_next, if (showNext) View.VISIBLE else View.GONE)
                rv.setTextViewText(R.id.widget_line_next, nextText)
                rv.setTextViewTextSize(
                    R.id.widget_line_next,
                    TypedValue.COMPLEX_UNIT_SP,
                    if (cfg.layout == "kinetic") 13.5f else 12.5f
                )
                rv.setTextColor(R.id.widget_line_next, faintText)

                rv.setViewVisibility(
                    R.id.widget_controls,
                    if (cfg.showControls && hasTrack) View.VISIBLE else View.GONE
                )
                rv.setImageViewResource(R.id.widget_btn_toggle, playIcon)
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

            SizeTier.LARGE -> {
                val showHeader = cfg.layout != "kinetic" || !hasTrack
                rv.setViewVisibility(R.id.widget_header, if (showHeader) View.VISIBLE else View.GONE)

                if (showCover && dottedCoverBitmap != null) {
                    rv.setViewVisibility(R.id.widget_cover, View.VISIBLE)
                    rv.setImageViewBitmap(R.id.widget_cover, dottedCoverBitmap)
                } else {
                    rv.setViewVisibility(R.id.widget_cover, View.GONE)
                }

                rv.setTextViewText(R.id.widget_title, if (hasTrack) title else "Halftone")
                rv.setTextViewText(R.id.widget_artist, if (hasTrack) artist else "Start a song in any player")
                rv.setTextColor(R.id.widget_artist, if (hasTrack) accent else dimText)
                rv.setTextViewText(R.id.widget_badge, if (hasTrack && appName.isNotBlank()) appName else "")
                rv.setTextColor(R.id.widget_badge, dimText)
                rv.setViewVisibility(R.id.widget_badge, if (hasTrack && !narrow) View.VISIBLE else View.GONE)

                // Previous line (faded out for depth; hidden in Kinetic to keep focus purely on hero + next)
                val showPrev = prevText.isNotBlank() && cfg.layout != "kinetic" && cfg.layout != "cover"
                rv.setViewVisibility(R.id.widget_line_prev, if (showPrev) View.VISIBLE else View.GONE)
                rv.setTextViewText(R.id.widget_line_prev, prevText)
                rv.setTextColor(R.id.widget_line_prev, Color.argb(90, 165, 172, 170))

                // Active hero lyric line
                val activeSp = when (cfg.layout) {
                    "kinetic" -> if (narrow) 22f else 27f
                    "lyrics" -> if (narrow) 19f else 23f
                    "cover" -> if (narrow) 16f else 18f
                    else -> if (narrow) 18f else 21f
                }
                rv.setTextViewText(R.id.widget_line_active, activeText)
                rv.setTextViewTextSize(R.id.widget_line_active, TypedValue.COMPLEX_UNIT_SP, activeSp)
                rv.setTextColor(R.id.widget_line_active, if (hasTrack) ivory else dimText)

                // Upcoming line 1
                rv.setViewVisibility(R.id.widget_line_next, if (nextText.isNotBlank()) View.VISIBLE else View.GONE)
                rv.setTextViewText(R.id.widget_line_next, nextText)
                rv.setTextViewTextSize(
                    R.id.widget_line_next,
                    TypedValue.COMPLEX_UNIT_SP,
                    if (cfg.layout == "kinetic") 15.5f else 14.5f
                )
                rv.setTextColor(R.id.widget_line_next, faintText)

                // Upcoming line 2
                val showNext2 = next2Text.isNotBlank() && cfg.layout != "kinetic"
                rv.setViewVisibility(R.id.widget_line_next2, if (showNext2) View.VISIBLE else View.GONE)
                rv.setTextViewText(R.id.widget_line_next2, next2Text)
                rv.setTextColor(R.id.widget_line_next2, Color.argb(75, 160, 168, 166))

                // Timestamps
                rv.setTextViewText(R.id.widget_time_elapsed, if (hasTrack) formatTime(pos) else "0:00")
                rv.setTextViewText(R.id.widget_time_total, if (hasTrack && durSec > 0.0) formatTime(durSec) else "0:00")
                rv.setTextColor(R.id.widget_time_elapsed, dimText)
                rv.setTextColor(R.id.widget_time_total, dimText)

                // Transport controls
                rv.setViewVisibility(
                    R.id.widget_controls,
                    if (cfg.showControls && hasTrack) View.VISIBLE else View.GONE
                )
                rv.setImageViewResource(R.id.widget_btn_toggle, playIcon)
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

        return rv
    }
}
