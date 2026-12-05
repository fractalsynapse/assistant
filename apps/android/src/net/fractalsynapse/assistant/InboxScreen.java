package net.fractalsynapse.assistant;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import java.util.HashSet;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

final class InboxScreen implements AutoCloseable, SnapshotWatch.Observer {
    private static InboxScreen voiceSurface;
    interface Actions {
        void microphone();
        void androidSettings();
        void sharedSettings(String origin);
        void closeSession();
    }

    private final Context context;
    private final Actions actions;
    private final boolean overlay;
    private final Deployment deployment;
    private final SessionStore store;
    private final ScreenStyle style;
    private final PhonePlayback playback;
    private final SharedPreferences spoken;
    private final Set<String> attemptedNotices = new HashSet<>();
    private final ScrollView view;
    private final LinearLayout content;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService network = Executors.newSingleThreadExecutor();
    private final ExecutorService noticeNetwork = Executors.newSingleThreadExecutor();
    private final Runnable timeout = () -> cancelRecording("Recording stopped after 15 seconds.");
    private SnapshotWatch watch;
    private SessionStore.Session session;
    private Inbox inbox;
    private enum Page { HOME, TASKS, SETTINGS }
    private Page page = Page.HOME;
    private String message = "";
    private Inbox.Question selected;
    private String selectedResult;
    private String lastUtterance = "";
    private String lastReply = "";
    private byte[] replyAudio = new byte[0];
    private boolean loadingNotice;
    private long soundGeneration;
    private Inbox.Question recordingFor;
    private String answered;
    private boolean sending;
    private boolean closed;
    private Recording recording;
    private final DeviceEnrollment enrollment;
    private TextView notice;
    private String renderedDevice;
    private long renderedCursor = -1;

    InboxScreen(Context context, Actions actions, boolean overlay) {
        this.context = context;
        this.actions = actions;
        this.overlay = overlay;
        deployment = new Deployment(context);
        store = new SessionStore(context);
        style = new ScreenStyle(context);
        playback = new PhonePlayback(context);
        enrollment = new DeviceEnrollment(context, deployment, store, style, main, network,
                actions::sharedSettings, this::paired);
        spoken = context.getSharedPreferences("spoken-codex-updates", Context.MODE_PRIVATE);
        content = style.column();
        view = overlay ? new VoicePanel(context, style) : new ScrollView(context);
        if (!overlay) view.setBackgroundColor(style.canvas);
        view.setFillViewport(!overlay);
        view.addView(content, new ScrollView.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        content.setPadding(style.dp(20), style.dp(16), style.dp(20), style.dp(16));
        view.setOnApplyWindowInsetsListener((root, insets) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                content.setPadding(style.dp(20) + bars.left, style.dp(16) + bars.top,
                        style.dp(20) + bars.right, style.dp(16) + bars.bottom);
            }
            return insets;
        });
    }

    View view() { return view; }

    void open(Inbox.Question target) {
        cancelRecording("");
        selected = target;
        selectedResult = null;
        render();
    }

    void openResult(String taskId) {
        cancelRecording("");
        selected = null;
        selectedResult = taskId;
        render();
    }

    void resume() {
        if (closed) return;
        if (voiceSurface != null && voiceSurface != this) voiceSurface.silence();
        voiceSurface = this;
        if (watch != null) return;
        SessionStore.Session restored = store.read();
        if (restored == null || session == null || !restored.token.equals(session.token)) inbox = null;
        session = restored;
        if (session != null) watch = new SnapshotWatch(context, 2, this);
        render();
        if (session == null && !overlay) enrollment.resume();
    }

    void pause() { pause(false); }
    private void pause(boolean keepSurface) {
        if (!keepSurface && voiceSurface == this) voiceSurface = null;
        if (!keepSurface) enrollment.pause();
        if (watch != null) watch.close();
        watch = null;
        silence();
        cancelRecording("");
    }

    void permissionsChanged() { render(); }

    @Override public void updated(SessionStore.Session live, Inbox changed) {
        if (live == null || changed == null || session == null || !session.token.equals(live.token)) return;
        inbox = changed;
        if (recording != null && recordingFor != null && inbox.question(recordingFor) == null) {
            cancelRecording("This question changed. Select it again.");
        }
        if (recording == null && !sending && (!changed.deviceId.equals(renderedDevice) || changed.cursor != renderedCursor)) render();
        maybeSpeak();
    }

    @Override public void failed(SessionStore.Session current, Exception error) {
        if (session == null || !session.token.equals(current.token)) return;
        if (error instanceof AssistantApi.Failure && ((AssistantApi.Failure) error).status == 401) {
            store.clear();
            session = null;
            inbox = null;
            pause(true);
            message = "This device is signed out. Sign in again.";
            render();
        } else if (notice != null && message.isEmpty()) {
            notice.setVisibility(View.VISIBLE);
            notice.setText("Reconnecting to Assistant…");
        }
    }

    private void render() {
        if (closed) return;
        content.removeAllViews();
        style.add(content, style.header(overlay ? actions::closeSession : null), 0);
        if (session != null) {
            String state = recording != null ? "Listening" : sending ? "Mic off · Sending" :
                    playback.active() ? "Mic off · Speaking" : "Mic off";
            style.add(content, style.liveText(state, 13, style.primary, true), 12);
        }
        String status = message.isEmpty() && session != null && inbox == null ? "Loading shared tasks…" : message;
        notice = style.liveText(status, 15, style.muted, false);
        notice.setVisibility(status.isEmpty() ? View.GONE : View.VISIBLE);
        style.add(content, notice, 5);
        if (session == null) {
            if (overlay) style.add(content, style.button("Open Assistant to sign in", actions::microphone), 14);
            else enrollment.render(content);
            return;
        }
        if (!overlay && selected == null && selectedResult == null) navigation();
        if (inbox == null) return;
        renderedDevice = inbox.deviceId;
        renderedCursor = inbox.cursor;
        if (selected != null) detail();
        else if (selectedResult != null) result();
        else if (!overlay && page == Page.SETTINGS) settings();
        else if (!overlay && page == Page.TASKS) tasks();
        else home();
    }

    private void home() {
        if (inbox.mobileVoice) talkControls();
        else style.add(content, style.text("Voice is unavailable on this server.", 15, style.muted, false), 12);
        Inbox.Task next = inbox.tasks.stream().filter(task -> task.question != null).findFirst().orElse(null);
        if (next != null) taskCard(next);
    }

    private void navigation() {
        LinearLayout nav = style.row();
        tab(nav, "Home", Page.HOME);
        tab(nav, "Tasks", Page.TASKS);
        tab(nav, "Settings", Page.SETTINGS);
        style.add(content, nav, 10);
    }

    private void tab(LinearLayout nav, String label, Page target) {
        android.widget.Button button = style.button(label, () -> {
            if (sending) return;
            cancelRecording("");
            page = target;
            render();
        }, page == target);
        button.setSelected(page == target);
        nav.addView(button, new LinearLayout.LayoutParams(0, -2, 1));
    }

    private void settings() {
        style.add(content, style.heading("Settings", 23), 16);
        style.add(content, style.button("Open shared settings", () -> actions.sharedSettings(session.origin + "/#settings")), 12);
        style.add(content, style.button("Set as default assistant", actions::androidSettings), 4);
        if (!microphoneAllowed()) style.add(content, style.button("Allow microphone", actions::microphone), 4);
        style.add(content, style.button("Sign out this device", this::signOut), 4);
    }

    private void paired() {
        if (closed) return;
        message = "";
        if (voiceSurface == this) resume();
    }

    private void talkControls() {
        LinearLayout card = style.card(R.color.assistant_subtle);
        if (lastUtterance.isEmpty() && lastReply.isEmpty()) {
            style.add(card, style.heading("Talk to Assistant", 23), 0);
        }
        if (!lastUtterance.isEmpty()) style.add(card, style.text("You · " + lastUtterance, 15, style.muted, false), 0);
        if (!lastReply.isEmpty()) style.add(card, style.text(lastReply, 17, style.ink, false), 6);
        if (!sending) {
            boolean held = recording != null;
            style.add(card, style.button(held ? "Send message" : "Talk", held ? this::send : () -> record(null), true), 8);
            if (held) style.add(card, style.button("Cancel recording", () -> cancelRecording("Recording cancelled.")), 4);
        }
        if (playback.active()) style.add(card, style.button("Stop playback", () -> { silence(); render(); }), 4);
        else if (replyAudio.length > 0 && recording == null && !sending) {
            style.add(card, style.button("Replay reply", () -> { silence(); play(replyAudio, () -> {}); render(); }), 4);
        }
        style.add(content, card, 12);
    }

    private void result() {
        Inbox.Task task = inbox.task(selectedResult);
        if (task == null) style.add(content, style.text("Task unavailable", 17, style.muted, false), 12);
        else taskCard(task);
        style.add(content, style.button(overlay ? "Back to Assistant" : "Back", () -> open(null)), 12);
    }

    private void tasks() {
        style.add(content, style.heading("Tasks", 23), 16);
        if (inbox.tasks.isEmpty()) style.add(content, style.text("No Codex tasks yet", 17, style.muted, false), 20);
        for (Inbox.Task task : inbox.tasks) if (task.question != null) taskCard(task);
        for (Inbox.Task task : inbox.tasks) if (task.question == null) taskCard(task);
    }

    private void taskCard(Inbox.Task task) {
        LinearLayout card = task.question == null ? style.card() : style.card(R.color.assistant_attention_tint);
        String state = task.question != null ? "Needs you" : task.status.replace('_', ' ');
        style.add(card, style.text(state, 13, style.taskTone(task.status), true), 0);
        style.add(card, style.text(task.title, 17, style.ink, true), 5);
        if (task.question != null) style.add(card, style.text(task.question.text, 15, style.muted, false), 4);
        if (task.question != null) {
            style.add(card, style.button("Open question", () -> {
                if (!sending) open(task.question);
            }), 8);
        } else if (!task.result.isEmpty()) {
            style.add(card, style.text(task.result, 16, style.ink, false), 5);
            replyButton(card, task);
        }
        style.add(content, card, 12);
    }

    private void detail() {
        Inbox.Task task = inbox.task(selected.taskId);
        Inbox.Question current = inbox.question(selected);
        LinearLayout card = style.card();
        style.add(card, style.text(current == null ? "Task update" : "Needs you", 13, style.primary, true), 0);
        style.add(card, style.text(task == null ? "Task unavailable" : task.title, 19, style.ink, true), 5);
        if (current == null) {
            String result = task == null ? "" : task.result;
            style.add(card, style.text(result.isEmpty() ? "This question changed or already has an answer." : result,
                    17, style.ink, false), 8);
            if (task != null) replyButton(card, task);
        } else {
            style.add(card, style.text(current.text, 18, style.ink, false), 8);
            if (inbox.voice && !sending && !current.key().equals(answered)) {
                boolean held = recording != null;
                style.add(card, style.button(held ? "Send voice answer" : "Record answer", held ? this::send : () -> record(current)), 12);
                if (recording != null) style.add(card, style.button("Cancel recording", () -> cancelRecording("Recording cancelled.")), 4);
            } else if (sending || current.key().equals(answered)) {
                style.add(card, style.text(sending ? "Sending…" : "Answer sent to Codex", 15, style.muted, false), 10);
            }
        }
        style.add(content, card, 14);
        style.add(content, style.button(overlay ? "Back to Assistant" : "Back", () -> open(null)), 12);
    }

    private boolean microphoneAllowed() {
        return context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
    }

    private void record(Inbox.Question ref) {
        if (recording != null || sending) return;
        if (!microphoneAllowed()) { actions.microphone(); return; }
        silence();
        try {
            recording = new Recording(context);
            recordingFor = ref;
            message = "Recording. Speak now.";
            main.postDelayed(timeout, 15000);
        } catch (Exception error) {
            message = "Could not open the microphone.";
        }
        render();
    }

    private void cancelRecording(String status) {
        main.removeCallbacks(timeout);
        if (recording == null) return;
        recording.close();
        recording = null;
        recordingFor = null;
        message = status;
        render();
    }

    private void send() {
        if (recording == null || sending) return;
        main.removeCallbacks(timeout);
        Recording held = recording;
        Inbox.Question ref = recordingFor;
        recording = null;
        recordingFor = null;
        final byte[] audio;
        try { audio = held.finish(); }
        catch (Exception error) { message = "No audio was recorded. Try again."; render(); return; }
        SessionStore.Session current = session;
        String operation = UUID.randomUUID().toString();
        final boolean playHere = inbox.mobileVoice;
        sending = true;
        message = ref == null ? "Waiting for Assistant…" : "Sending answer to Codex…";
        render();
        network.execute(() -> {
            try {
                AssistantApi api = new AssistantApi(deployment, current.origin, current.token);
                if (ref == null) {
                    AssistantApi.Turn turn = api.talk(operation, audio);
                    main.post(() -> showTurn(current, turn));
                } else {
                    String outcome = api.answer(ref, operation, audio, playHere);
                    main.post(() -> showAnswer(current, ref, outcome));
                }
            } catch (Exception error) {
                main.post(() -> {
                    sending = false;
                    if (!latest(current)) return;
                    message = error instanceof AssistantApi.Failure ? error.getMessage() : "Could not send the recording. Try again.";
                    render();
                });
            }
        });
    }

    private void showTurn(SessionStore.Session current, AssistantApi.Turn turn) {
        sending = false;
        if (!latest(current)) return;
        lastUtterance = turn.heard;
        lastReply = turn.text;
        message = "empty".equals(turn.outcome) ? "No speech was detected. Try again." : "";
        replyAudio = turn.audio;
        if (canPlay() && replyAudio.length > 0) play(replyAudio, () -> {});
        render();
        maybeSpeak();
    }

    private void showAnswer(SessionStore.Session current, Inbox.Question ref, String outcome) {
        sending = false;
        if (!latest(current)) return;
        if ("answered".equals(outcome)) {
            answered = ref.key();
            markSpoken(speechKey(ref.taskId), ref.revision);
            message = "Answer sent to Codex.";
        } else message = "No speech was detected. Try again.";
        render();
        maybeSpeak();
    }

    private boolean latest(SessionStore.Session current) {
        return !closed && session != null && session.token.equals(current.token);
    }

    private void replyButton(LinearLayout card, Inbox.Task task) {
        if (!inbox.speaksHere(task) || task.result.isEmpty()) return;
        style.add(card, style.button("Play Codex reply", () -> {
            if (recording == null && !sending) {
                silence();
                fetchNotice(task);
            }
        }), 8);
    }

    private String speechKey(String taskId) { return inbox.deviceId + ":" + taskId; }

    private boolean canPlay() { return watch != null && (voiceSurface == this || voiceSurface == null); }

    private void markSpoken(String key, long revision) {
        if (spoken.getLong(key, -1) < revision) spoken.edit().putLong(key, revision).apply();
    }

    private void maybeSpeak() {
        if (!canPlay() || inbox == null || !inbox.mobileVoice || recording != null || sending
                || loadingNotice || playback.active()) return;
        for (Inbox.Task task : inbox.tasks) {
            if (inbox.speaksHere(task) && task.hasNotice() && !attemptedNotices.contains(task.noticeKey())
                    && spoken.getLong(speechKey(task.id), -1) < task.revision) {
                fetchNotice(task);
                return;
            }
        }
    }

    private void fetchNotice(Inbox.Task task) {
        attemptedNotices.add(task.noticeKey());
        SessionStore.Session current = session;
        long generation = ++soundGeneration;
        loadingNotice = true;
        noticeNetwork.execute(() -> {
            try {
                AssistantApi.Turn speech = new AssistantApi(deployment, current.origin, current.token).notice(task);
                main.post(() -> {
                    if (generation != soundGeneration) return;
                    loadingNotice = false;
                    Inbox.Task latestTask = inbox == null ? null : inbox.task(task.id);
                    if (!latest(current) || !canPlay() || latestTask == null || latestTask.revision != task.revision
                            || !inbox.speaksHere(latestTask)) return;
                    String key = speechKey(task.id);
                    play(speech.audio, () -> markSpoken(key, task.revision));
                    render();
                });
            } catch (Exception error) {
                main.post(() -> {
                    if (generation != soundGeneration) return;
                    loadingNotice = false;
                    if (!(error instanceof AssistantApi.Failure) || ((AssistantApi.Failure) error).status != 409) {
                        message = "Could not play the Codex update.";
                        render();
                    }
                });
            }
        });
    }

    private void play(byte[] audio, Runnable started) {
        playback.play(audio, started, () -> { render(); maybeSpeak(); }, () -> {
            message = "Phone playback is unavailable.";
            render();
        });
    }

    private void silence() {
        ++soundGeneration;
        loadingNotice = false;
        playback.stop();
    }

    private void signOut() {
        if (sending || inbox == null || session == null) return;
        SessionStore.Session current = session;
        String id = inbox.deviceId;
        cancelRecording("");
        silence();
        sending = true;
        network.execute(() -> {
            try {
                new AssistantApi(deployment, current.origin, current.token).revoke(id);
                store.clear();
                main.post(() -> { sending = false; pause(); resume(); });
            } catch (Exception error) {
                main.post(() -> { sending = false; message = "Could not sign out. Check your connection."; render(); });
            }
        });
    }

    @Override public void close() {
        closed = true;
        pause();
        network.shutdown();
        enrollment.close();
        noticeNetwork.shutdownNow();
    }
}
