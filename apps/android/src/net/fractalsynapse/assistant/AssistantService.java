package net.fractalsynapse.assistant;

import android.content.ComponentName;
import android.service.voice.VoiceInteractionService;
import android.service.voice.VoiceInteractionSession;

public final class AssistantService extends VoiceInteractionService {
    private SnapshotWatch watch;
    private Notifications notifications;

    @Override public void onReady() {
        super.onReady();
        setDisabledShowContext(VoiceInteractionSession.SHOW_WITH_ASSIST | VoiceInteractionSession.SHOW_WITH_SCREENSHOT);
        if (watch != null) return;
        notifications = new Notifications(this);
        watch = new SnapshotWatch(this, 6, new SnapshotWatch.Observer() {
            @Override public void updated(SessionStore.Session session, Inbox inbox) {
                if (!isActiveService(AssistantService.this, new ComponentName(AssistantService.this, AssistantService.class)) || inbox == null) {
                    notifications.clear();
                } else {
                    notifications.update(inbox);
                }
            }

            @Override public void failed(SessionStore.Session session, Exception error) {
                if (error instanceof AssistantApi.Failure && ((AssistantApi.Failure) error).status == 401) notifications.clear();
            }
        });
    }

    private void stopWatch() {
        if (watch != null) {
            watch.close();
            watch = null;
        }
        if (notifications != null) notifications.clear();
    }

    @Override public void onShutdown() {
        stopWatch();
        super.onShutdown();
    }

    @Override public void onDestroy() {
        stopWatch();
        super.onDestroy();
    }
}
