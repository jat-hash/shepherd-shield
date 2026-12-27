package com.shepherdshield.app

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.webkit.JavascriptInterface
import com.getcapacitor.BridgeActivity

/**
 * Capacitor shell for Shepherd Shield plus the two native hooks the home-screen
 * widget needs: a JS bridge the web app pushes radio state through, and a route
 * extra so tapping the widget opens the radio on the right channel.
 */
class MainActivity : BridgeActivity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // The web app calls window.ShepherdWidget.updateState(json) whenever the
        // channel, connection status or talkers change.
        bridge.webView.addJavascriptInterface(WidgetBridge(), "ShepherdWidget")

        // Keep the screen on while the app is open (the web wake lock is not
        // available inside an Android WebView).
        window.addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        requestRadioPermissions()
        openRequestedRoute(intent?.getStringExtra("route"))
    }

    override fun onNewIntent(intent: android.content.Intent?) {
        super.onNewIntent(intent)
        openRequestedRoute(intent?.getStringExtra("route"))
    }

    /** Navigates the web app to a route handed over by the widget. */
    private fun openRequestedRoute(route: String?) {
        if (route.isNullOrBlank()) return
        // The web app is loaded from the network, so give it a moment to boot
        // before steering it.
        bridge.webView.postDelayed({
            bridge.webView.evaluateJavascript(
                "window.location.replace('" + route.replace("'", "") + "')",
                null
            )
        }, 1200)
    }

    /** The widget's foreground service cannot record without these. */
    private fun requestRadioPermissions() {
        val needed = mutableListOf<String>()
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            needed += Manifest.permission.RECORD_AUDIO
        }
        if (Build.VERSION.SDK_INT >= 33 &&
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            needed += Manifest.permission.POST_NOTIFICATIONS
        }
        if (needed.isNotEmpty()) requestPermissions(needed.toTypedArray(), 1001)
    }

    inner class WidgetBridge {
        @JavascriptInterface
        fun updateState(json: String) {
            runOnUiThread { RadioWidgetProvider.publishState(this@MainActivity, json) }
        }
    }
}