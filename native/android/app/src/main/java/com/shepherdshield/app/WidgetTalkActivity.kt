package com.shepherdshield.app

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.view.MotionEvent
import android.view.View

/**
 * Invisible screen behind the widget's talk button. Android widgets cannot
 * report a press-and-hold, so the button opens this translucent activity, which
 * starts transmitting on touch down and stops on release.
 */
class WidgetTalkActivity : Activity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            // No microphone permission yet: send them to the app to grant it.
            startActivity(
                Intent(this, MainActivity::class.java)
                    .putExtra("route", "/Radio")
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            )
            finish()
            return
        }

        val catcher = View(this)
        setContentView(catcher)
        catcher.setOnTouchListener { _, event ->
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    send(RadioTalkService.ACTION_START)
                    true
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    send(RadioTalkService.ACTION_STOP)
                    finish()
                    true
                }
                else -> true
            }
        }
    }

    override fun onDestroy() {
        // Leaving without a release (e.g. the screen locks) must not hold the mic.
        send(RadioTalkService.ACTION_STOP)
        super.onDestroy()
    }

    private fun send(action: String) {
        val intent = Intent(this, RadioTalkService::class.java).setAction(action)
        if (action == RadioTalkService.ACTION_START) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                startForegroundService(intent)
            } else {
                startService(intent)
            }
        } else {
            startService(intent)
        }
    }
}