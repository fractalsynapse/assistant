package net.fractalsynapse.assistant;

import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.provider.Settings;
import android.service.voice.VoiceInteractionSession;
import android.service.voice.VoiceInteractionSessionService;
import android.view.Gravity;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;

import static android.view.ViewGroup.LayoutParams.MATCH_PARENT;
import static android.view.ViewGroup.LayoutParams.WRAP_CONTENT;

public final class AssistantSessionService extends VoiceInteractionSessionService {
    @Override public VoiceInteractionSession onNewSession(Bundle arguments) {
        return new Session(this);
    }

    private static final class Session extends VoiceInteractionSession implements InboxScreen.Actions {
        private final Context owner;
        private InboxScreen screen;

        Session(Context context) { super(context); owner = context; }

        @Override public void onCreate() {
            super.onCreate();
            setDisabledShowContext(SHOW_WITH_ASSIST | SHOW_WITH_SCREENSHOT);
        }

        @Override public View onCreateContentView() {
            Window window = getWindow().getWindow();
            window.setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
            window.setGravity(Gravity.BOTTOM);
            window.setLayout(MATCH_PARENT, WRAP_CONTENT);
            window.addFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND);
            window.setDimAmount(0.24f);
            return screen().view();
        }

        @Override public void onShow(Bundle arguments, int flags) {
            super.onShow(arguments, flags);
            screen().open(Inbox.Question.from(arguments));
            screen().resume();
        }

        @Override public void onHide() {
            if (screen != null) screen.pause();
            super.onHide();
        }

        @Override public void onDestroy() {
            if (screen != null) screen.close();
            super.onDestroy();
        }

        private InboxScreen screen() {
            if (screen == null) screen = new InboxScreen(getContext(), this, true);
            return screen;
        }

        @Override public void microphone() {
            startAssistantActivity(new Intent(owner, MainActivity.class).putExtra(MainActivity.REQUEST_MIC, true));
            hide();
        }

        @Override public void androidSettings() {
            startAssistantActivity(new Intent(Settings.ACTION_MANAGE_DEFAULT_APPS_SETTINGS));
        }

        @Override public void sharedSettings(String origin) {
            startAssistantActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(origin)));
            hide();
        }

        @Override public void closeSession() { hide(); }
    }
}
