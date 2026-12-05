package net.fractalsynapse.assistant;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import java.util.HashSet;
import java.util.Set;

final class Notifications {
    private static final String CHANNEL = "codex-questions";
    private final Context context;
    private final NotificationManager manager;
    private final SharedPreferences seen;
    private final Set<String> visible = new HashSet<>();

    Notifications(Context context) {
        this.context = context;
        manager = context.getSystemService(NotificationManager.class);
        seen = context.getSharedPreferences("question-notices", Context.MODE_PRIVATE);
        manager.createNotificationChannel(new NotificationChannel(CHANNEL, "Codex questions", NotificationManager.IMPORTANCE_DEFAULT));
    }

    void update(Inbox inbox) {
        if (!manager.areNotificationsEnabled()) return;
        Set<String> open = new HashSet<>();
        Set<String> sent = new HashSet<>(seen.getStringSet("shown", new HashSet<>()));
        for (Inbox.Task task : inbox.tasks) {
            Inbox.Question question = task.question;
            boolean completion = question == null && inbox.speaksHere(task) && !task.result.isEmpty();
            if (question == null && !completion) continue;
            String key = inbox.deviceId + ":" + (completion ? task.noticeKey() : question.key());
            open.add(key);
            if (!sent.add(key)) continue;
            Intent intent = new Intent(context, MainActivity.class)
                    .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP)
                    .setData(Uri.parse("assistant://codex/" + Uri.encode(key)));
            if (completion) intent.putExtra("resultTaskId", task.id);
            else question.put(intent);
            PendingIntent target = PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_IMMUTABLE);
            manager.notify(key, 1, new Notification.Builder(context, CHANNEL)
                    .setSmallIcon(R.drawable.ic_assistant)
                    .setContentTitle(completion ? "Codex replied" : "Codex needs your answer")
                    .setContentText(task.title)
                    .setContentIntent(target)
                    .setAutoCancel(true)
                    .setVisibility(Notification.VISIBILITY_PRIVATE)
                    .build());
        }
        for (String key : visible) if (!open.contains(key)) manager.cancel(key, 1);
        visible.clear();
        visible.addAll(open);
        sent.retainAll(open);
        seen.edit().putStringSet("shown", sent).apply();
    }

    void clear() {
        manager.cancelAll();
        visible.clear();
        seen.edit().remove("shown").apply();
    }
}
