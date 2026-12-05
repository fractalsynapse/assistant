package net.fractalsynapse.assistant;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.widget.Toast;

public final class MainActivity extends Activity implements InboxScreen.Actions {
    static final String REQUEST_MIC = "request-microphone";
    private static final int MICROPHONE = 11;
    private static final int NOTIFICATIONS = 12;
    private InboxScreen screen;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        screen = new InboxScreen(this, this, false);
        setContentView(screen.view());
        open(getIntent());
    }

    @Override public void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        open(intent);
    }

    private void open(Intent intent) {
        String result = intent.getStringExtra("resultTaskId");
        if (result == null) screen.open(Inbox.Question.from(intent.getExtras()));
        else screen.openResult(result);
        if (intent.getBooleanExtra(REQUEST_MIC, false)) {
            intent.removeExtra(REQUEST_MIC);
            microphone();
        }
    }

    @Override protected void onResume() { super.onResume(); screen.resume(); }
    @Override protected void onPause() { screen.pause(); super.onPause(); }
    @Override protected void onDestroy() { screen.close(); super.onDestroy(); }

    @Override public void microphone() {
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, MICROPHONE);
        }
    }

    @Override public void androidSettings() {
        if (Build.VERSION.SDK_INT >= 33
                && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
                && !getPreferences(MODE_PRIVATE).getBoolean("notification-offered", false)) {
            getPreferences(MODE_PRIVATE).edit().putBoolean("notification-offered", true).apply();
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, NOTIFICATIONS);
        } else {
            defaultApps();
        }
    }

    private void defaultApps() {
        startActivity(new Intent(Settings.ACTION_MANAGE_DEFAULT_APPS_SETTINGS));
    }

    @Override public void onRequestPermissionsResult(int code, String[] names, int[] grants) {
        super.onRequestPermissionsResult(code, names, grants);
        if (code == NOTIFICATIONS) defaultApps();
        else screen.permissionsChanged();
    }

    @Override public void sharedSettings(String origin) {
        try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(origin))); }
        catch (ActivityNotFoundException error) { Toast.makeText(this, "A browser is needed for shared settings.", Toast.LENGTH_SHORT).show(); }
    }

    @Override public void closeSession() { finish(); }
}
