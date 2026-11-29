package com.shepherdshield.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import io.livekit.android.LiveKit
import io.livekit.android.room.Room
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * Keeps the radio alive while the app is closed: joins the same LiveKit room the
 * web app uses, publishes the microphone while the widget button is held, and
 * keeps the widget's status and talker list current.
 *
 * The room URL and a scoped token are handed over by the web app (they come from
 * the livekitToken function, which also enforces check-in and channel access),
 * so this service never holds the LiveKit secret.
 */
class RadioTalkService : Service() {

    companion object {
        const val ACTION_START = "com.shepherdshield.app.action.TALK_START"
        const val ACTION_STOP = "com.shepherdshield.app.action.TALK_STOP"
        private const val CHANNEL_ID = "shepherd_radio_talk"
        private const val NOTIFICATION_ID = 4401
        private const val PREFS = "shepherd_widget"
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private var room: Room? = null
    private var pollJob: Job? = null
    private var connected = false
    private var transmitting = false

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_START -> startTalk()
            ACTION_STOP -> stopTalk()
        }
        return START_NOT_STICKY
    }

    private fun startTalk() {
        startInForeground()

        val prefs = getSharedPreferences(PREFS, MODE_PRIVATE)
        val url = prefs.getString("livekitUrl", null)
        val token = prefs.getString("livekitToken", null)
        if (url.isNullOrBlank() || token.isNullOrBlank()) {
            fail("Open Shepherd Shield to sign in to the radio")
            return
        }

        transmitting = true

        scope.launch {
            try {
                val activeRoom = room ?: LiveKit.create(applicationContext).also { room = it }
                if (!connected) {
                    activeRoom.connect(url, token)
                    connected = true
                }
                activeRoom.localParticipant.setMicrophoneEnabled(true)
                updateWidget("Connected", talking = true)
                watchTalkers(activeRoom)
            } catch (error: Exception) {
                connected = false
                fail("Radio unavailable — tap to open")
            }
        }
    }

    private fun stopTalk() {
        transmitting = false
        scope.launch {
            runCatching { room?.localParticipant?.setMicrophoneEnabled(false) }
            updateWidget(if (connected) "Connected" else "Offline", talking = false)
            // The web app republishes status the moment it is back in front, so
            // the service steps aside to save battery between transmissions.
            stopSelf()
        }
    }

    /** Publishes who else is speaking, so the widget shows live activity. */
    private fun watchTalkers(activeRoom: Room) {
        pollJob?.cancel()
        pollJob = scope.launch {
            while (true) {
                val talkers = activeRoom.remoteParticipants.values
                    .filter { it.isSpeaking }
                    .mapNotNull { it.name ?: it.identity.value }
                updateWidget(
                    if (connected) "Connected" else "Offline",
                    talking = transmitting,
                    talkers = talkers.take(2).joinToString(", ")
                )
                delay(1500)
            }
        }
    }

    private fun updateWidget(status: String, talking: Boolean, talkers: String = "") {
        RadioWidgetProvider.publishRuntimeState(this, status, talkers, talking)
        if (transmitting) {
            notificationManager()?.notify(NOTIFICATION_ID, buildNotification("Transmitting on the team radio"))
        }
    }

    private fun fail(reason: String) {
        transmitting = false
        connected = false
        RadioWidgetProvider.publishRuntimeState(this, "Offline", "", false)
        notificationManager()?.notify(NOTIFICATION_ID, buildNotification(reason))
        stopSelf()
    }

    private fun startInForeground() {
        val notification = buildNotification("Radio ready")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    private fun buildNotification(text: String): Notification {
        val manager = notificationManager()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
            manager?.getNotificationChannel(CHANNEL_ID) == null
        ) {
            manager?.createNotificationChannel(
                NotificationChannel(
                    CHANNEL_ID,
                    "Team radio",
                    NotificationManager.IMPORTANCE_LOW
                ).apply { description = "Keeps the walkie-talkie running on the widget" }
            )
        }

        val openRadio = PendingIntent.getActivity(
            this,
            3,
            Intent(this, MainActivity::class.java)
                .putExtra("route", "/Radio")
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("Shepherd Shield radio")
            .setContentText(text)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setOngoing(true)
            .setSilent(true)
            .setContentIntent(openRadio)
            .build()
    }

    private fun notificationManager(): NotificationManager? =
        getSystemService(NotificationManager::class.java)

    override fun onDestroy() {
        pollJob?.cancel()
        scope.launch { runCatching { room?.disconnect() } }
        super.onDestroy()
    }
}