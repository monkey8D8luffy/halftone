package com.saurav.halftone

import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.view.WindowManager
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import kotlin.math.ceil

class MainActivity : TauriActivity() {
    @Volatile
    private var immersiveEnabled: Boolean = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // Full edge-to-edge AMOLED presentation + keep screen awake while displaying live lyrics
        WindowCompat.setDecorFitsSystemWindows(window, false)
        window.statusBarColor = Color.TRANSPARENT
        window.navigationBarColor = Color.TRANSPARENT
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            window.attributes.layoutInDisplayCutoutMode =
                WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
        }

        applySystemBars(false)

        HalftoneBridge.attach(this)
        HalftoneBridge.handleIntent(intent)

        // Forward real system bar + punch-hole cutout insets (in dp) to WebView CSS variables
        ViewCompat.setOnApplyWindowInsetsListener(window.decorView) { view, insets ->
            val bars = insets.getInsetsIgnoringVisibility(
                WindowInsetsCompat.Type.statusBars()
                    or WindowInsetsCompat.Type.navigationBars()
                    or WindowInsetsCompat.Type.displayCutout()
            )
            val density = resources.displayMetrics.density.coerceAtLeast(1f)
            HalftoneBridge.updateInsets(
                topDp = ceil(bars.top / density).toInt(),
                bottomDp = ceil(bars.bottom / density).toInt(),
                leftDp = ceil(bars.left / density).toInt(),
                rightDp = ceil(bars.right / density).toInt()
            )
            ViewCompat.onApplyWindowInsets(view, insets)
        }
        ViewCompat.requestApplyInsets(window.decorView)
    }

    fun applySystemBars(immersive: Boolean) {
        immersiveEnabled = immersive
        runOnUiThread {
            val controller = WindowInsetsControllerCompat(window, window.decorView)
            controller.isAppearanceLightStatusBars = false
            controller.isAppearanceLightNavigationBars = false
            controller.systemBarsBehavior =
                WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            if (immersive) {
                controller.hide(WindowInsetsCompat.Type.systemBars())
            } else {
                controller.show(WindowInsetsCompat.Type.systemBars())
            }
        }
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus && immersiveEnabled) {
            applySystemBars(true)
        }
    }

    override fun onResume() {
        super.onResume()
        HalftoneBridge.onResume(this)
        applySystemBars(immersiveEnabled)
        ViewCompat.requestApplyInsets(window.decorView)
    }

    override fun onPause() {
        HalftoneBridge.onPause()
        super.onPause()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        HalftoneBridge.handleIntent(intent)
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == HalftoneBridge.REQ_RECORD_AUDIO) {
            if (grantResults.isNotEmpty() && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
                HalftoneAudioVisualizer.start()
            }
            HalftoneBridge.pushPermissionStatus()
        }
    }
}
