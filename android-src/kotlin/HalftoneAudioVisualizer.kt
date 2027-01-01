package com.saurav.halftone

import android.media.audiofx.Visualizer
import android.util.Log
import kotlin.math.hypot
import kotlin.math.ln
import kotlin.math.pow

/**
 * Captures global Android output mix (session 0) FFT via android.media.audiofx.Visualizer
 * and reduces it into 48 log-spaced frequency bands matching Halftone's Windows WASAPI spectrum.
 */
object HalftoneAudioVisualizer {
    private const val TAG = "HalftoneVisualizer"
    private const val BANDS = 48

    @Volatile
    private var visualizer: Visualizer? = null

    @Volatile
    private var active: Boolean = false

    fun isRunning(): Boolean = active

    @Synchronized
    fun start() {
        if (visualizer != null) return
        try {
            val vis = Visualizer(0)
            val range = Visualizer.getCaptureSizeRange()
            val size = range[1].coerceAtMost(1024)
            vis.captureSize = size
            val rate = (Visualizer.getMaxCaptureRate() / 2).coerceAtLeast(10000)
            val bands = FloatArray(BANDS)

            vis.setDataCaptureListener(
                object : Visualizer.OnDataCaptureListener {
                    override fun onWaveFormDataCapture(
                        v: Visualizer?,
                        waveform: ByteArray?,
                        samplingRate: Int
                    ) {
                        // Unused: FFT listener drives the spectrum
                    }

                    override fun onFftDataCapture(
                        v: Visualizer?,
                        fft: ByteArray?,
                        samplingRate: Int
                    ) {
                        if (fft == null || fft.size < 4) return
                        val bins = fft.size / 2
                        for (b in 0 until BANDS) {
                            val t0 = b.toFloat() / BANDS.toFloat()
                            val t1 = (b + 1).toFloat() / BANDS.toFloat()
                            val lo = (bins.toDouble().pow(t0.toDouble())).toInt().coerceIn(1, bins - 1)
                            val hi = (bins.toDouble().pow(t1.toDouble())).toInt().coerceIn(lo + 1, bins)

                            var sum = 0f
                            for (k in lo until hi) {
                                val re = fft[2 * k].toFloat()
                                val im = fft[2 * k + 1].toFloat()
                                sum += hypot(re, im)
                            }
                            val avg = sum / (hi - lo).coerceAtLeast(1)
                            // Log compress into smooth 0.0..1.0 range
                            bands[b] = (ln(1f + avg * 0.12f) / 3.2f).coerceIn(0f, 1f)
                        }
                        try {
                            HalftoneBridge.nativeOnFftUpdate(bands)
                        } catch (_: Throwable) {
                        }
                    }
                },
                rate,
                false,
                true
            )
            vis.enabled = true
            visualizer = vis
            active = true
            Log.i(TAG, "Android Visualizer started (captureSize=$size)")
        } catch (t: Throwable) {
            Log.w(TAG, "Visualizer unavailable on this device/session, falling back to Rust groove", t)
            stop()
        }
    }

    @Synchronized
    fun stop() {
        active = false
        try {
            visualizer?.enabled = false
            visualizer?.release()
        } catch (_: Throwable) {
        }
        visualizer = null
    }
}
