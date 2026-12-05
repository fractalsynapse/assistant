package net.fractalsynapse.assistant;

import android.content.Context;
import android.graphics.drawable.GradientDrawable;
import android.widget.ScrollView;

/** Keeps the system voice surface compact while preserving scroll for long replies. */
final class VoicePanel extends ScrollView {
    VoicePanel(Context context, ScreenStyle style) {
        super(context);
        float top = style.dp(20);
        GradientDrawable background = new GradientDrawable();
        background.setColor(style.canvas);
        background.setCornerRadii(new float[]{top, top, top, top, 0, 0, 0, 0});
        setBackground(background);
        setClipToOutline(true);
    }

    @Override protected void onMeasure(int widthSpec, int heightSpec) {
        int available = getResources().getConfiguration().screenHeightDp;
        float density = getResources().getDisplayMetrics().density;
        int maximum = Math.round(available * density * 0.7f);
        int size = MeasureSpec.getMode(heightSpec) == MeasureSpec.UNSPECIFIED ? maximum :
                Math.min(maximum, MeasureSpec.getSize(heightSpec));
        super.onMeasure(widthSpec, MeasureSpec.makeMeasureSpec(size, MeasureSpec.AT_MOST));
    }
}
