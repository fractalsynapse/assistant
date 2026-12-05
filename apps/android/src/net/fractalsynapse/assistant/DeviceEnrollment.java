package net.fractalsynapse.assistant;

import android.content.ClipData;
import android.content.ClipDescription;
import android.content.ClipboardManager;
import android.content.Context;
import android.os.Build;
import android.os.Handler;
import android.os.PersistableBundle;
import android.os.SystemClock;
import android.text.InputType;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.function.Consumer;

final class DeviceEnrollment {
    private static final long CHECK_INTERVAL_MS = 2000;
    private static final long ENROLLMENT_WINDOW_MS = 5 * 60_000L;
    private static final String WAITING = "Approve this code in your browser. Assistant will connect automatically.";
    private final Context context;
    private final Deployment deployment;
    private final SessionStore store;
    private final ScreenStyle style;
    private final Handler main;
    private final ExecutorService network;
    private final Consumer<String> browser;
    private final Runnable paired;
    private String origin;
    private String status = "";
    private LinearLayout section;
    private TextView notice;
    private AssistantApi.Challenge challenge;
    private boolean legacy;
    private boolean busy;
    private volatile boolean closed;
    private long expires;
    private boolean checking;
    private boolean foreground;
    private final Runnable checkApproval = this::pollApproval;

    DeviceEnrollment(Context context, Deployment deployment, SessionStore store, ScreenStyle style, Handler main,
            ExecutorService network, Consumer<String> browser, Runnable paired) {
        this.context = context;
        this.deployment = deployment;
        this.store = store;
        this.style = style;
        this.main = main;
        this.network = network;
        this.browser = browser;
        this.paired = paired;
        origin = deployment.defaultOrigin;
    }

    void render(LinearLayout content) {
        section = style.column();
        style.add(content, section, 10);
        draw();
    }

    private void draw() {
        section.removeAllViews();
        notice = style.liveText(status, 15, style.muted, false);
        style.add(section, notice, 0);
        if (challenge != null) {
            codeCard();
            add("Confirm in browser", () -> browser.accept(origin + "/connect?device=" + challenge.id));
            add("Start over", () -> {
                if (checking) notice.setText("Checking approval. Try again in a moment.");
                else reset("");
            });
            return;
        }
        EditText address = field("Assistant HTTPS address", InputType.TYPE_TEXT_VARIATION_URI);
        address.setText(origin);
        EditText passcode = legacy ? field("Owner passcode", InputType.TYPE_TEXT_VARIATION_PASSWORD) : null;
        add(legacy ? "Sign in" : "Connect to Assistant", () -> {
            try { origin = Deployment.origin(address.getText().toString()); }
            catch (IllegalArgumentException error) { notice.setText(error.getMessage()); return; }
            if (passcode == null) begin();
            else {
                String secret = passcode.getText().toString();
                if (secret.isEmpty()) { notice.setText("Enter your owner passcode."); return; }
                run(() -> save(api().pair(name(), secret)), ignored -> connected());
            }
        });
        if (legacy) add("Change sign-in method", () -> { legacy = false; status = ""; draw(); });
    }

    private void codeCard() {
        LinearLayout card = style.card(R.color.assistant_subtle);
        style.add(card, style.text("Device code", 14, style.muted, true), 0);
        LinearLayout row = style.row();
        TextView code = style.text(challenge.code, 24, style.ink, true);
        code.setContentDescription("Device code " + challenge.code.replace("", " ").trim());
        code.setTypeface(context.getResources().getFont(R.font.ibm_plex_mono));
        row.addView(code, new LinearLayout.LayoutParams(0, -2, 1));
        row.addView(style.button("Copy", this::copyCode));
        style.add(card, row, 4);
        style.add(section, card, 8);
    }

    private void copyCode() {
        ClipData clip = ClipData.newPlainText("Assistant device code", challenge.code);
        if (Build.VERSION.SDK_INT >= 33) {
            PersistableBundle details = new PersistableBundle();
            details.putBoolean(ClipDescription.EXTRA_IS_SENSITIVE, true);
            clip.getDescription().setExtras(details);
        }
        context.getSystemService(ClipboardManager.class).setPrimaryClip(clip);
        notice.setText("Device code copied.");
    }

    private EditText field(String hint, int variation) {
        EditText field = new EditText(context);
        field.setSingleLine(true);
        field.setEnabled(!busy);
        field.setInputType(InputType.TYPE_CLASS_TEXT | variation);
        field.setHint(hint);
        style.add(section, field, 8);
        return field;
    }

    private void add(String label, Runnable action) {
        android.widget.Button button = style.button(label, action);
        button.setEnabled(!busy);
        style.add(section, button, 8);
    }

    private AssistantApi api() throws Exception { return new AssistantApi(deployment, origin, null); }

    private static String name() {
        String value = "Android · " + Build.MODEL;
        return value.substring(0, Math.min(value.length(), 80));
    }

    private void begin() {
        run(() -> {
            AssistantApi api = api();
            String mode;
            try { mode = api.authMode(); }
            catch (AssistantApi.Failure error) {
                if (error.status != 404) throw error;
                mode = "passcode";
            }
            return mode.equals("keycloak") ? api.beginEnrollment(name()) : null;
        }, value -> {
            challenge = value;
            legacy = value == null;
            status = legacy ? "Enter the owner passcode for this server." : WAITING;
            draw();
            if (value != null) {
                expires = SystemClock.elapsedRealtime() + ENROLLMENT_WINDOW_MS;
                scheduleApprovalCheck();
            }
        });
    }

    private void scheduleApprovalCheck() {
        if (foreground) main.postDelayed(checkApproval, CHECK_INTERVAL_MS);
    }

    private void pollApproval() {
        if (closed || !foreground || challenge == null || checking) return;
        if (SystemClock.elapsedRealtime() >= expires) {
            reset("The device code expired. Connect again for a new code.");
            return;
        }
        AssistantApi.Challenge pending = challenge;
        checking = true;
        network.execute(() -> {
            try {
                SessionStore.Session approved = api().finishEnrollment(pending);
                if (approved != null && !closed) save(approved);
                main.post(() -> approvalResult(approved));
            } catch (Exception error) {
                main.post(() -> approvalFailed(error));
            }
        });
    }

    private void approvalResult(SessionStore.Session approved) {
        checking = false;
        if (closed) return;
        if (approved == null) scheduleApprovalCheck();
        else connected();
    }

    private void approvalFailed(Exception error) {
        checking = false;
        if (closed) return;
        if (error instanceof AssistantApi.Failure && ((AssistantApi.Failure) error).status == 403) {
            reset("The device code expired. Connect again for a new code.");
            return;
        }
        notice.setText("Waiting to check approval. Reconnecting to Assistant…");
        scheduleApprovalCheck();
    }

    private void reset(String message) {
        main.removeCallbacks(checkApproval);
        challenge = null;
        status = message;
        draw();
    }

    private SessionStore.Session save(SessionStore.Session session) throws Exception {
        store.write(session);
        return session;
    }

    private void connected() {
        challenge = null;
        legacy = false;
        status = "";
        paired.run();
    }

    private <T> void run(Callable<T> request, Consumer<T> complete) {
        if (busy || closed) return;
        busy = true;
        status = "Connecting…";
        draw();
        network.execute(() -> {
            try {
                T value = request.call();
                main.post(() -> { if (!closed) { busy = false; complete.accept(value); } });
            } catch (Exception error) {
                main.post(() -> {
                    if (closed) return;
                    busy = false;
                    status = error instanceof AssistantApi.Failure ? error.getMessage() : "Check the HTTPS address and your connection.";
                    draw();
                });
            }
        });
    }

    void resume() {
        foreground = true;
        main.removeCallbacks(checkApproval);
        pollApproval();
    }

    void pause() {
        foreground = false;
        main.removeCallbacks(checkApproval);
    }

    void close() {
        closed = true;
        pause();
    }
}
