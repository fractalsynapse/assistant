package net.fractalsynapse.assistant;

import android.content.Context;
import android.content.res.ColorStateList;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

final class ScreenStyle {
    final int ink;
    final int muted;
    final int canvas;
    final int primary;
    final int attention;
    private final Context context;
    private final Typeface body;
    private final Typeface emphasis;

    ScreenStyle(Context context) {
        this.context = context;
        ink = color(R.color.assistant_ink);
        muted = color(R.color.assistant_muted);
        canvas = color(R.color.assistant_canvas);
        primary = color(R.color.assistant_primary);
        attention = color(R.color.assistant_attention);
        body = context.getResources().getFont(R.font.instrument_sans);
        emphasis = Typeface.create(body, 600, false);
    }

    int taskTone(String status) {
        switch (status) {
            case "waiting": return attention;
            case "completed": return color(R.color.assistant_success);
            case "failed": return color(R.color.assistant_error);
            case "queued":
            case "running": return color(R.color.assistant_info);
            default: return muted;
        }
    }

    private int color(int id) { return context.getColor(id); }

    int dp(int size) { return Math.round(size * context.getResources().getDisplayMetrics().density); }

    LinearLayout column() {
        LinearLayout view = new LinearLayout(context);
        view.setOrientation(LinearLayout.VERTICAL);
        return view;
    }

    TextView text(String text, int size, int color, boolean bold) {
        TextView view = new TextView(context);
        view.setText(text);
        view.setTextSize(size);
        view.setTextColor(color);
        view.setTypeface(bold ? emphasis : body);
        view.setLineSpacing(dp(2), 1);
        return view;
    }

    TextView liveText(String text, int size, int color, boolean bold) {
        TextView view = text(text, size, color, bold);
        view.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        return view;
    }

    TextView heading(String title, int size) {
        TextView view = text(title, size, ink, true);
        view.setAccessibilityHeading(true);
        return view;
    }

    LinearLayout card() { return card(R.color.assistant_surface); }

    LinearLayout card(int backgroundColor) {
        LinearLayout view = column();
        view.setPadding(dp(16), dp(12), dp(16), dp(12));
        GradientDrawable background = new GradientDrawable();
        background.setColor(color(backgroundColor));
        background.setCornerRadius(dp(10));
        background.setStroke(dp(1), color(R.color.assistant_line));
        view.setBackground(background);
        return view;
    }

    LinearLayout header(Runnable close) {
        LinearLayout row = row();
        ImageView logo = new ImageView(context);
        logo.setImageResource(R.drawable.assistant_logo);
        logo.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        row.addView(logo, new LinearLayout.LayoutParams(dp(32), dp(32)));
        TextView title = heading("Assistant", 23);
        LinearLayout.LayoutParams width = new LinearLayout.LayoutParams(0, -2, 1);
        width.setMarginStart(dp(10));
        row.addView(title, width);
        if (close != null) row.addView(button("Done", close));
        return row;
    }

    LinearLayout row() {
        LinearLayout row = new LinearLayout(context);
        row.setGravity(Gravity.CENTER_VERTICAL);
        return row;
    }

    Button button(String title, Runnable action) { return button(title, action, false); }

    Button button(String title, Runnable action, boolean primary) {
        Button view = new Button(context);
        view.setAllCaps(false);
        view.setText(title);
        view.setTextColor(primary ? color(R.color.assistant_on_primary) : color(R.color.assistant_link));
        view.setBackgroundTintList(ColorStateList.valueOf(primary ? this.primary : color(R.color.assistant_selected)));
        view.setMinHeight(dp(48));
        view.setOnClickListener(ignored -> action.run());
        return view;
    }

    void add(LinearLayout column, View view, int topGap) {
        LinearLayout.LayoutParams fit = new LinearLayout.LayoutParams(-1, -2);
        fit.topMargin = dp(topGap);
        column.addView(view, fit);
    }
}
