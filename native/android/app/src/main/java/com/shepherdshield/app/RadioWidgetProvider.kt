package com.shepherdshield.app

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build
import android.widget.RemoteViews
import org.json.JSONObject

/**
 * The home-screen widget: current channel, live connection status, who else is
 * talking, and the talk button. State arrives from the web app (through the
 * JavascriptInterface in MainActivity) or from RadioTalkService while the app is
 * closed. The talk button opens WidgetTalkActivity, which measures the hold.
 */
class RadioWidgetProvider : AppWidgetProvider() {

    companion object {
        private const val PREFS = "shepherd_widget"

        /** Called by the web bridge and by RadioTalkService. */
        fun publishState(context: Context, json: String) {
            val parsed = runCatching { JSONObject(json) }.getOrNull() ?: return
            val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val wasLive = prefs.getBoolean("keepLive", false)
            val live = if (parsed.has("keepLive")) parsed.optBoolean("keepLive") else wasLive
            val token = parsed.optString("livekitToken", "").takeIf { it.isNotBlank() }
            val tokenChanged = token != null && token != prefs.getString("livekitToken", null)
            prefs.edit().apply {
                parsed.optString("channelName", "").takeIf { it.isNotBlank() }?.let { putString("channelName", it) }
                parsed.optString("channelId", "").takeIf { it.isNotBlank() }?.let { putString("channelId", it) }
                parsed.optString("status", "").takeIf { it.isNotBlank() }?.let { putString("status", it) }
                parsed.optString("talkers", "").let { putString("talkers", it) }
                parsed.optString("livekitUrl", "").takeIf { it.isNotBlank() }?.let { putString("livekitUrl", it) }
                token?.let { putString("livekitToken", it) }
                parsed.optString("room", "").takeIf { it.isNotBlank() }?.let { putString("room", it) }
                if (parsed.has("talking")) putBoolean("talking", parsed.optBoolean("talking"))
                if (parsed.has("keepLive")) putBoolean("keepLive", live)
                apply()
            }
            // Keep the radio connected while the app is hidden or closed.
            if (live && (live != wasLive || tokenChanged)) setLive(context, true)
            else if (!live && wasLive) setLive(context, false)
            render(context)
        }

        private fun setLive(context: Context, live: Boolean) {
            val intent = Intent(context, RadioTalkService::class.java)
                .setAction(if (live) RadioTalkService.ACTION_LIVE else RadioTalkService.ACTION_RELEASE)
            if (live && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent)
            } else {
                context.startService(intent)
            }
        }

        /** Pushes live status from the foreground service. */
        fun publishRuntimeState(context: Context, status: String, talkers: String, talking: Boolean) {
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().apply {
                putString("status", status)
                putString("talkers", talkers)
                putBoolean("talking", talking)
                apply()
            }
            render(context)
        }

        fun render(context: Context) {
            val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val channelName = prefs.getString("channelName", null) ?: "No channel"
            val channelId = prefs.getString("channelId", "") ?: ""
            val status = prefs.getString("status", "offline") ?: "offline"
            val talkers = prefs.getString("talkers", "") ?: ""
            val talking = prefs.getBoolean("talking", false)

            val manager = AppWidgetManager.getInstance(context)
            val ids = manager.getAppWidgetIds(ComponentName(context, RadioWidgetProvider::class.java))

            for (id in ids) {
                val views = RemoteViews(context.packageName, R.layout.widget_radio)
                views.setTextViewText(R.id.widget_channel, channelName)
                views.setTextViewText(
                    R.id.widget_status,
                    if (talking) "Transmitting…" else statusLabel(status)
                )
                views.setTextViewText(
                    R.id.widget_talkers,
                    if (talkers.isBlank()) "No one else talking" else "$talkers talking"
                )
                views.setTextViewText(R.id.widget_ptt, if (talking) "RELEASE" else "HOLD TO TALK")
                views.setOnClickPendingIntent(R.id.widget_ptt, talkIntent(context))
                views.setOnClickPendingIntent(R.id.widget_open, openIntent(context, channelId))
                manager.updateAppWidget(id, views)
            }
        }

        private fun statusLabel(status: String): String = when (status.lowercase()) {
            "online", "connected", "ready" -> "Connected"
            "connecting", "reconnecting" -> "Connecting…"
            "error", "failed" -> "Offline — tap to open"
            else -> "Offline"
        }

        private fun talkIntent(context: Context): PendingIntent {
            val intent = Intent(context, WidgetTalkActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_ANIMATION)
            return PendingIntent.getActivity(
                context,
                1,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
        }

        private fun openIntent(context: Context, channelId: String): PendingIntent {
            val route = if (channelId.isBlank()) "/Radio" else "/Radio?channel=$channelId"
            val intent = Intent(context, MainActivity::class.java)
                .putExtra("route", route)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            return PendingIntent.getActivity(
                context,
                2,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
        }
    }

    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
        render(context)
    }

    override fun onEnabled(context: Context) {
        render(context)
    }
}