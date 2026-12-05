package net.fractalsynapse.assistant;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

final class SnapshotWatch implements AutoCloseable {
    interface Observer {
        void updated(SessionStore.Session session, Inbox inbox);
        void failed(SessionStore.Session session, Exception error);
    }

    private final Deployment deployment;
    private final SessionStore store;
    private final Observer observer;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final ScheduledExecutorService worker = Executors.newSingleThreadScheduledExecutor();
    private volatile boolean closed;
    private String origin;
    private String token;
    private AssistantApi api;

    SnapshotWatch(Context context, long periodSeconds, Observer observer) {
        deployment = new Deployment(context);
        store = new SessionStore(context);
        this.observer = observer;
        worker.scheduleWithFixedDelay(this::read, 0, periodSeconds, TimeUnit.SECONDS);
    }

    private void read() {
        SessionStore.Session session = store.read();
        if (session == null) {
            ui.post(() -> { if (!closed) observer.updated(null, null); });
            return;
        }
        try {
            if (api == null || !session.token.equals(token) || !session.origin.equals(origin)) {
                api = new AssistantApi(deployment, session.origin, session.token);
                origin = session.origin;
                token = session.token;
            }
            Inbox inbox = api.snapshot();
            ui.post(() -> { if (!closed) observer.updated(session, inbox); });
        } catch (Exception error) {
            ui.post(() -> { if (!closed) observer.failed(session, error); });
        }
    }

    @Override public void close() {
        closed = true;
        worker.shutdownNow();
    }
}
