package io.github.kamuzalabs.odebil.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Günlük alarm. Yeniden başlatma, uygulama güncellemesi ve saat değişikliğinde alarmı yeniden kurar. */
public class ReminderReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        Reminders.refresh(context);
    }
}
