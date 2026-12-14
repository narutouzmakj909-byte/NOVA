package com.nova.ai;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

import org.json.JSONArray;
import org.json.JSONObject;

public final class NovaAlarmScheduler {
    private static final String PREFS = "nova_offline_alarms";
    private static final String KEY = "items";

    private NovaAlarmScheduler() {}

    public static synchronized void saveAndSchedule(Context context, JSONObject alarm) throws Exception {
        JSONArray all = readAll(context);
        String id = alarm.getString("id");
        JSONArray next = new JSONArray();
        for (int i = 0; i < all.length(); i++) {
            JSONObject old = all.optJSONObject(i);
            if (old != null && !id.equals(old.optString("id"))) next.put(old);
        }
        next.put(alarm);
        schedule(context, alarm);
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY, next.toString()).apply();
    }

    public static synchronized void cancel(Context context, String id) {
        AlarmManager manager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        Intent intent = new Intent(context, AlarmReceiver.class).setAction(AlarmReceiver.ACTION_FIRE).putExtra("id", id);
        PendingIntent pending = PendingIntent.getBroadcast(context, requestCode(id), intent,
                PendingIntent.FLAG_NO_CREATE | immutableFlag());
        if (manager != null && pending != null) manager.cancel(pending);
        if (pending != null) pending.cancel();

        JSONArray all = readAll(context);
        JSONArray next = new JSONArray();
        for (int i = 0; i < all.length(); i++) {
            JSONObject item = all.optJSONObject(i);
            if (item != null && !id.equals(item.optString("id"))) next.put(item);
        }
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY, next.toString()).apply();
    }

    public static synchronized void rescheduleAll(Context context) {
        JSONArray all = readAll(context);
        for (int i = 0; i < all.length(); i++) {
            JSONObject item = all.optJSONObject(i);
            if (item != null && item.optLong("at", 0L) > System.currentTimeMillis()) {
                try { schedule(context, item); } catch (Exception ignored) {}
            }
        }
    }

    public static void scheduleTransient(Context context, JSONObject alarm) throws Exception {
        schedule(context, alarm);
    }

    private static void schedule(Context context, JSONObject alarm) throws Exception {
        long at = alarm.getLong("at");
        if (at <= System.currentTimeMillis()) throw new IllegalArgumentException("Alarm time must be in the future.");
        AlarmManager manager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (manager == null) throw new IllegalStateException("AlarmManager is unavailable.");
        String id = alarm.getString("id");
        Intent fire = new Intent(context, AlarmReceiver.class)
                .setAction(AlarmReceiver.ACTION_FIRE)
                .putExtra("id", id)
                .putExtra("text", alarm.getString("text"));
        PendingIntent operation = PendingIntent.getBroadcast(context, requestCode(id), fire,
                PendingIntent.FLAG_UPDATE_CURRENT | immutableFlag());
        Intent show = context.getPackageManager().getLaunchIntentForPackage(context.getPackageName());
        PendingIntent showIntent = PendingIntent.getActivity(context, 7001, show,
                PendingIntent.FLAG_UPDATE_CURRENT | immutableFlag());
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            manager.setAlarmClock(new AlarmManager.AlarmClockInfo(at, showIntent), operation);
        } else {
            manager.setExact(AlarmManager.RTC_WAKEUP, at, operation);
        }
    }

    private static JSONArray readAll(Context context) {
        String raw = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, "[]");
        try { return new JSONArray(raw); } catch (Exception ignored) { return new JSONArray(); }
    }

    private static int requestCode(String id) { return id.hashCode() & 0x7fffffff; }
    private static int immutableFlag() { return Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0; }
}
