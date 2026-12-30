package io.github.kamuzalabs.odebil.app;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.service.notification.StatusBarNotification;
import android.util.Log;
import androidx.core.app.NotificationCompat;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZonedDateTime;
import java.time.temporal.ChronoUnit;
import java.util.HashSet;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Günlük hatırlatma. Web arayüzü ödemelerin özetini bırakır; her gün bildirim saatinde tek bir alarm çalar,
 * o gün hatırlatılması gerekenler burada hesaplanır. Uygulama kapalıyken ve internetsizken de çalışır.
 * Kural js/reminders-core.js ile aynıdır: ödeme için günde bir bildirim, ödenene kadar.
 */
final class Reminders {

    private static final String CHANNEL = "reminders";
    private static final String TAG_PREFIX = "rem:";
    private static final int NOTIF_ID = 1;

    private Reminders() {}

    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences("reminders", Context.MODE_PRIVATE);
    }

    static void save(Context c, String items, String hour) {
        prefs(c).edit().putString("items", items).putString("hour", hour).apply();
    }

    /** Zamanı gelen bildirimleri gösterir, ödenenlerinkini kaldırır ve sıradaki alarmı kurar. */
    static synchronized void refresh(Context c) {
        try {
            JSONArray items = new JSONArray(prefs(c).getString("items", "[]"));
            LocalTime hour = LocalTime.parse(prefs(c).getString("hour", "09:00"));
            showDue(c, items, hour);
            schedule(c, items.length() > 0, hour);
        } catch (JSONException | RuntimeException e) {
            Log.e("OdeBil", "Hatırlatmalar kurulamadı", e);
        }
    }

    private static void showDue(Context c, JSONArray items, LocalTime hour) throws JSONException {
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        LocalDate today = LocalDate.now();
        boolean timeCame = !LocalTime.now().isBefore(hour);
        JSONObject notified = new JSONObject(prefs(c).getString("notified", "{}"));
        JSONObject next = new JSONObject();
        Set<String> dueTags = new HashSet<>();

        for (int i = 0; i < items.length(); i++) {
            JSONObject p = items.getJSONObject(i);
            long days = ChronoUnit.DAYS.between(today, LocalDate.parse(p.getString("dueDate")));
            if (days > p.getInt("remindDays")) continue;
            String key = p.getString("id") + ":" + p.getString("dueDate");
            dueTags.add(TAG_PREFIX + key);
            String last = notified.optString(key);
            if (timeCame && !last.equals(today.toString()) && nm.areNotificationsEnabled()) {
                show(c, TAG_PREFIX + key, p.getString("name") + ": " + when(days), p.getString("body"), p.getString("id"));
                last = today.toString();
            }
            if (!last.isEmpty()) next.put(key, last);
        }
        prefs(c).edit().putString("notified", next.toString()).apply();

        for (StatusBarNotification n : nm.getActiveNotifications()) {
            String tag = n.getTag();
            if (tag != null && tag.startsWith(TAG_PREFIX) && !dueTags.contains(tag)) nm.cancel(tag, n.getId());
        }
    }

    static String when(long days) {
        if (days < 0) return -days + " gün gecikti";
        if (days == 0) return "bugün son gün";
        return days == 1 ? "yarın son gün" : days + " gün kaldı";
    }

    private static void schedule(Context c, boolean any, LocalTime hour) {
        AlarmManager am = c.getSystemService(AlarmManager.class);
        PendingIntent alarm = PendingIntent.getBroadcast(
            c, 0, new Intent(c, ReminderReceiver.class), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        if (!any) {
            am.cancel(alarm);
            return;
        }
        ZonedDateTime now = ZonedDateTime.now();
        ZonedDateTime at = now.with(hour);
        if (!at.isAfter(now)) at = now.plusDays(1).with(hour);
        long ms = at.toInstant().toEpochMilli();
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || am.canScheduleExactAlarms()) {
            am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, ms, alarm);
        } else {
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, ms, alarm);
        }
    }

    /** payId verilirse bildirime, uygulamada ödeme ekranını açan "Ödedim" düğmesi eklenir. */
    static void show(Context c, String tag, String title, String body, String payId) {
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        NotificationChannel channel = new NotificationChannel(CHANNEL, "Ödeme hatırlatmaları", NotificationManager.IMPORTANCE_HIGH);
        channel.setDescription("Son günü yaklaşan ve geciken ödemeler");
        channel.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE); // kilit ekranında tutar görünmesin
        nm.createNotificationChannel(channel);

        NotificationCompat.Builder b = new NotificationCompat.Builder(c, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_odebil)
            .setColor(c.getColor(R.color.red))
            .setContentTitle(title)
            .setContentText(body)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setAutoCancel(true)
            .setContentIntent(open(c, tag, null));
        if (payId != null) b.addAction(0, "Ödedim", open(c, tag, payId));
        nm.notify(tag, NOTIF_ID, b.build());
    }

    private static PendingIntent open(Context c, String tag, String payId) {
        Intent i = new Intent(c, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        if (payId != null) i.putExtra(OdebilPlugin.EXTRA_PAY_ID, payId);
        int code = (tag + (payId == null ? "" : ":pay")).hashCode();
        return PendingIntent.getActivity(c, code, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
}
