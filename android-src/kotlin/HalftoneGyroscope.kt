package com.saurav.halftone

import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.util.Log
import kotlin.math.abs
import kotlin.math.exp

/**
 * Posture-independent native Android gyroscope tracker for 3D lyric & cover parallax.
 * Uses TYPE_GYROSCOPE angular velocity with spring-return centering so it works whether
 * you are sitting, standing, or lying in bed (falls back to TYPE_GRAVITY if no gyro exists).
 * Requires zero runtime permissions and pauses automatically when the app leaves foreground.
 */
object HalftoneGyroscope : SensorEventListener {
    private const val TAG = "HalftoneGyro"

    private var sensorManager: SensorManager? = null
    private var activeSensor: Sensor? = null
    private var usingGravityFallback = false

    @Volatile
    private var enabledPref: Boolean = true

    @Volatile
    private var running: Boolean = false

    private var lastNs: Long = 0L
    private var gx: Float = 0f // horizontal tilt / yaw parallax (-1..1)
    private var gy: Float = 0f // vertical tilt / pitch parallax (-1..1)
    private var gz: Float = 0f // roll twist (-1..1)

    // Gravity fallback baseline (slowly tracks resting posture)
    private var baseX: Float = 0f
    private var baseY: Float = 0f
    private var hasBase: Boolean = false

    fun setEnabled(ctx: Context?, enabled: Boolean) {
        enabledPref = enabled
        if (!enabled) {
            stop()
            gx = 0f
            gy = 0f
            gz = 0f
            pushToRust(0f, 0f, 0f)
        } else if (ctx != null) {
            start(ctx)
        }
    }

    @Synchronized
    fun start(ctx: Context) {
        if (!enabledPref || running) return
        val sm = ctx.getSystemService(Context.SENSOR_SERVICE) as? SensorManager ?: return
        sensorManager = sm

        val gyro = sm.getDefaultSensor(Sensor.TYPE_GYROSCOPE)
        val sensor = if (gyro != null) {
            usingGravityFallback = false
            gyro
        } else {
            usingGravityFallback = true
            sm.getDefaultSensor(Sensor.TYPE_GRAVITY)
                ?: sm.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)
        }

        if (sensor == null) {
            Log.w(TAG, "No gyroscope or motion sensor available on this device")
            return
        }

        activeSensor = sensor
        lastNs = 0L
        hasBase = false
        val ok = sm.registerListener(this, sensor, SensorManager.SENSOR_DELAY_GAME)
        running = ok
        Log.i(TAG, "Started motion sensor=${sensor.name} (gravityFallback=$usingGravityFallback)")
    }

    @Synchronized
    fun stop() {
        if (!running) return
        running = false
        try {
            sensorManager?.unregisterListener(this)
        } catch (_: Throwable) {
        }
        lastNs = 0L
        hasBase = false
    }

    override fun onSensorChanged(event: SensorEvent?) {
        if (event == null || !enabledPref || !HalftoneBridge.isNativeReady) return

        val nowNs = event.timestamp
        val dt = if (lastNs == 0L) {
            0.016f
        } else {
            ((nowNs - lastNs) / 1_000_000_000.0).toFloat().coerceIn(0.001f, 0.08f)
        }
        lastNs = nowNs

        if (!usingGravityFallback) {
            // Android portrait axes:
            // values[0] = pitch rate (tilt top/bottom), values[1] = yaw rate (turn left/right), values[2] = roll rate
            val rx = event.values[0]
            val ry = event.values[1]
            val rz = event.values[2]

            // Integrate angular velocity + smooth spring decay back toward neutral center
            val decay = exp(-dt * 1.45f)
            gx = (gx * decay + ry * dt * 1.15f).coerceIn(-1f, 1f)
            gy = (gy * decay + rx * dt * 1.15f).coerceIn(-1f, 1f)
            gz = (gz * decay + rz * dt * 0.85f).coerceIn(-1f, 1f)
        } else {
            // Gravity / accelerometer delta-from-posture fallback
            val ax = event.values[0]
            val ay = event.values[1]
            if (!hasBase) {
                baseX = ax
                baseY = ay
                hasBase = true
            }
            val adapt = 1f - exp(-dt * 0.7f)
            baseX += (ax - baseX) * adapt
            baseY += (ay - baseY) * adapt

            val targetX = ((ax - baseX) / 4.2f).coerceIn(-1f, 1f)
            val targetY = ((ay - baseY) / 4.2f).coerceIn(-1f, 1f)
            val smooth = 1f - exp(-dt * 8f)
            gx += (targetX - gx) * smooth
            gy += (targetY - gy) * smooth
            gz *= exp(-dt * 3f)
        }

        // Snap tiny noise to exact zero so Rust stops emitting when phone rests on a table
        val outX = if (abs(gx) < 0.002f) 0f else gx
        val outY = if (abs(gy) < 0.002f) 0f else gy
        val outZ = if (abs(gz) < 0.002f) 0f else gz
        pushToRust(outX, outY, outZ)
    }

    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}

    private fun pushToRust(x: Float, y: Float, z: Float) {
        try {
            HalftoneBridge.nativeOnGyroUpdate(x, y, z)
        } catch (_: Throwable) {
        }
    }
}
