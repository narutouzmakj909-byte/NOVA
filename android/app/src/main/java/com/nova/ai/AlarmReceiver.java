package com.nova.ai;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import androidx.core.content.ContextCompat;

public class AlarmReceiver extends BroadcastReceiver {
    public static final String ACTION_FIRE = "com.nova.ai.ALARM_FIRE";
    public static final String ACTION_STOP = "com.nova.ai.ALARM_STOP";
    public static final String ACTION_SNOOZE = "com.nova.ai.ALARM_SNOOZE";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        if (ACTION_STOP.equals(intent.getAction())) {
            context.stopService(new Intent(context, AlarmPlaybackService.class));
            return;
        }
        if (ACTION_SNOOZE.equals(intent.getAction())) {
            context.stopService(new Intent(context, AlarmPlaybackService.class));
            try {
                org.json.JSONObject snooze = new org.json.JSONObject();
                snooze.put("id", "snooze-" + System.currentTimeMillis());
                snooze.put("text", intent.getStringExtra("text") == null ? "NOVA reminder" : intent.getStringExtra("text"));
                snooze.put("at", System.currentTimeMillis() + 5 * 60 * 1000L);
                NovaAlarmScheduler.scheduleTransient(context, snooze);
            } catch (Exception ignored) {}
            return;
        }
        if (!ACTION_FIRE.equals(intent.getAction())) return;
        Intent service = new Intent(context, AlarmPlaybackService.class)
                .setAction(ACTION_FIRE)
                .putExtra("id", intent.getStringExtra("id"))
                .putExtra("text", intent.getStringExtra("text"));
        try {
            ContextCompat.startForegroundService(context, service);
        } catch (Exception e) {
            // The alarm notification may still be surfaced by Android's alarm UI.
        }
    }
}
