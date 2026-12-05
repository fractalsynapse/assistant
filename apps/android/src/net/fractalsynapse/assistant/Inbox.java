package net.fractalsynapse.assistant;

import android.content.Intent;
import android.os.Bundle;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

final class Inbox {
    static final class Question {
        final String taskId;
        final String id;
        final long revision;
        final String text;

        Question(String taskId, String id, long revision, String text) {
            this.taskId = taskId;
            this.id = id;
            this.revision = revision;
            this.text = text;
        }

        String key() { return taskId + ":" + id + ":" + revision; }

        Intent put(Intent intent) {
            return intent.putExtra("taskId", taskId).putExtra("questionId", id).putExtra("revision", revision);
        }

        static Question from(Bundle extras) {
            if (extras == null) return null;
            String task = extras.getString("taskId");
            String question = extras.getString("questionId");
            long revision = extras.getLong("revision", -1);
            return task == null || question == null || revision < 0 ? null : new Question(task, question, revision, "");
        }
    }

    static final class Task {
        final String id;
        final String title;
        final String status;
        final String result;
        final long revision;
        final Question question;

        Task(JSONObject value, Set<String> assigned) throws JSONException {
            id = value.getString("id");
            title = value.getString("title");
            status = value.getString("status");
            result = value.optString("result", "");
            revision = value.getLong("revision");
            JSONObject pending = value.optJSONObject("question");
            question = pending == null || !assigned.contains(id) ? null :
                new Question(id, pending.getString("id"), revision, pending.getString("text"));
        }

        String noticeKey() { return id + ":" + revision; }
        boolean hasNotice() { return question != null || !result.isEmpty(); }
    }

    final List<Task> tasks = new ArrayList<>();
    final boolean voice;
    final boolean mobileVoice;
    private final JSONObject speechTargets;
    final long cursor;
    final String deviceId;

    Inbox(JSONObject value) throws JSONException {
        voice = value.getBoolean("voiceAvailable");
        mobileVoice = value.optBoolean("mobileVoice");
        speechTargets = value.optJSONObject("speechTargets");
        cursor = value.getLong("cursor");
        deviceId = value.getString("sessionId");
        Set<String> assigned = new HashSet<>();
        JSONArray ids = value.getJSONArray("assignedTaskIds");
        for (int index = 0; index < ids.length(); index++) assigned.add(ids.getString(index));
        JSONArray items = value.getJSONArray("tasks");
        for (int index = 0; index < items.length(); index++) tasks.add(new Task(items.getJSONObject(index), assigned));
    }

    boolean speaksHere(Task task) {
        return mobileVoice && speechTargets != null && deviceId.equals(speechTargets.optString(task.id));
    }

    Task task(String id) {
        for (Task task : tasks) if (task.id.equals(id)) return task;
        return null;
    }

    Question question(Question expected) {
        if (expected == null) return null;
        Task task = task(expected.taskId);
        return task != null && task.question != null && task.question.key().equals(expected.key()) ? task.question : null;
    }
}
