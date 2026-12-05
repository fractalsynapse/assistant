# Native Android Assistant

The Android app connects to the existing Assistant HTTPS origin. It pairs as
its own revocable device, displays the shared task inbox, and opens the shared
settings page in the phone's browser. Android's default assistant invocation
opens a native session with conversation and pending questions. The session opens with the
microphone off and only records an explicitly chosen question or voice action.

## Acceptance contract

- Use the server's configured sign-in mode. Keycloak enrollment confirms a
  device in the system browser. A legacy server accepts its owner passcode.
  Retain the device session across launches and scope it and any pinned test
  certificate to the configured HTTPS origin.
- Register a protected Android voice interaction service and session. Verify
  selection in Android settings, invoke it over another app, and close it.
  A cancelled or hidden session discards audio and releases the microphone.
- Route a native spoken answer through the existing voice reply contract. Bind
  it to the selected task ID, question ID and revision before recording. Reuse
  the provider's existing reply preconditions and operation ID. Clear local
  recording files after release or cancellation.
- While Android has selected Assistant, observe pending questions and show a
  native notification. Its action identifies the exact question. Verify that
  a changed question requires fresh selection. Stop the notification watch when
  Android removes the role or the server revokes the device.
- Check the transport against a running test gateway, then repeat on the owner's
  phone against a real Codex turn. Keep emulator, fixture and physical evidence
  separate. Record the installable APK digest and test signing identity.

The first physical acceptance uses explicit push-to-talk from the selected
question. Android system invocation, lock-screen access and wake words are
distinct platform capabilities. Conversation and task creation from a general
voice session are tracked alongside physical Android and tablet acceptance in
the [multi-device checklist](multi-device-checklist.md#phase-3-native-android-assistant).

## Build and install the local candidate

Use JDK 21 or later and the Android 35 platform and build tools. Run
`apps/android/build.sh` with a private signing keystore containing the
`assistant` alias. Supply the keystore path and password through
`ASSISTANT_ANDROID_KEYSTORE` and `ASSISTANT_ANDROID_KEYSTORE_PASSWORD`.
The build verifies the APK signature and prints its SHA-256. Keep the same
keystore for updates to the test installation.

For a private Wi-Fi candidate, set `ASSISTANT_ANDROID_ORIGIN` to the server's
existing HTTPS origin. If it uses a private certificate, pass its public
certificate through `ASSISTANT_ANDROID_TEST_CERT`. Android applies this trust
only to that origin and still checks its hostname. The owner passcode and
device credentials stay out of the APK. A normal trusted HTTPS deployment can
leave the certificate setting unset.

Install the signed APK with Android's package installer or use
`adb install -r /path/to/assistant.apk` on the authorized device. Open
**Fractal Synapse Assistant** and follow the sign-in flow shown for the server.
See [Keycloak device enrollment](shared-identity-setup.md#cut-over-a-running-server)
when shared identity is configured. Allow the microphone from Settings or when prompted. Use **Set as default assistant** to open Android's
default app settings, select **Digital assistant app**, and choose
**Fractal Synapse Assistant**. Allow notifications if you want waiting
questions to appear while the app is closed.

With another app in front, use the phone's assistant gesture or button. Open
the intended question, tap **Record answer**, speak, then tap
**Send voice answer**. The microphone closes before uploading. The shared inbox
shows the result after Codex completes that task. A notification opens its
exact question directly.

[Android command-line tools](https://developer.android.com/tools) ·
[Android voice interaction service](https://developer.android.com/reference/android/service/voice/VoiceInteractionService)

## December 5, 2026 candidate evidence

- Package `net.fractalsynapse.assistant`, version `0.1.0`, built against
  Android 35 and signed with the local test key. The Wi-Fi APK SHA-256 is
  `9386efb4d78dd044c76d1d60e88c680d962540a531857d3c185686d20ab359a8`.
  The signing certificate SHA-256 is
  `dd411b8c0f9d558fe8a75a0c284ff3c029e7dccaecd5534261de98997997b195`.
- An Android 15 x86-64 emulator installed the signed candidate, accepted
  its assistant role, and opened its native session over Android Settings.
  A separately paired fixture build received the inactive-app notification,
  opened the exact question, and completed it with an MP4 microphone request.
  The emulator displayed server revocation, released audio, and removed its
  assistant component when the role was cleared.
- `npm run check` passed, including the Java source line limits. All 103
  workspace tests passed.
- A physical Samsung Galaxy S21 Ultra paired with the shared server as
  `SM-G998U1`. Native task receipt `840b69f0` recorded one “Maroon.”
  reply against question revision 2. The workstation Codex process completed
  the same task at revision 4 with “You chose maroon.” The owner confirmed
  Android accepted the app as the default assistant. They completed that reply
  from the app launcher. They also confirmed that holding the Galaxy Side
  button opened the **Assistant voice** system panel.
- A subsequent physical test produced a native notification on the S21 Ultra.
  The owner opened the system panel with the Side button, selected the pending
  question and recorded “Neptune.” Receipt `739a0ff6` accepted one answer at
  question revision 2. The original workstation turn completed at revision 4
  with “You chose Neptune.” The desktop spoke the result. The phone inbox
  displays the task state, and phone-side spoken completion is outstanding.
- The owner identified a Samsung Galaxy Tab S7+ as the tablet target for the
  completed Android app. Tablet installation and physical testing remain pending.

## Phone conversation and playback acceptance

The native **Talk to Assistant** control starts a short microphone turn from
the launcher or system assistant panel. Sending a turn releases the microphone.
The phone plays the response through Android media output and shows the
transcript. Follow-up turns use the shared persona and recall. Explicit
“Ask Codex to…” commands use the existing workstation assignment path.

A Codex task started by that control routes its spoken questions and results to
the phone. An accepted native answer moves the remaining spoken updates for
that exact task to the answering phone. The route and accepted operation are
stored together. Phones speak updates while their Assistant screen is visible.
While it is closed, Android can show a private Codex update notification.
Opening it brings the user to the matching task. Closing the screen, cancelling,
or starting a new recording stops playback.

Acceptance covers one ordinary turn and a contextual follow-up, one phone-started
Codex task, one exact native reply to work started on the workstation, and
phone playback without a duplicate desktop announcement. Verify stale and
foreign notice requests, concurrent replies, cancellation and device revocation.
Unrouted tasks still use existing desktop announcements. Perform the finished
phone check before installing on the Galaxy Tab S7+.

### Candidate `0.2.0` on December 5, 2026

- Signed Wi-Fi APK SHA-256
  `25a0f150509611b64814b5c839194fdee1a13e7de98867ae8322e4a0695813eb`.
  It uses the original Android test signing key.
- Android 15 emulator evidence covers initiating a conversation from the
  system assistant, a contextual spoken follow-up, proposing a Codex task,
  hearing a routed question, and playing the result after a recorded reply.
  The fixture supplied transcripts and Codex results. Real Realtime audio
  was rendered and the Android playback monitor recorded assistant audio
  starting and releasing its player.
- The gateway tests verify that phone speech ownership transfers only on
  an accepted answer, a stale revision cannot play, and a second device
  cannot request the routed update. A separate upstream smoke check rendered
  the exact question and completion text and returned valid WAV audio.
- Android uses recorded turns for speech input. The server transcribes with
  `gpt-transcribe` and renders phone audio with `gpt-realtime-2.1-mini`.
  A task quote gets checked against the speech transcript before playback.
  The phone uses the shared profile voice setting, with Marin for the default.
  [File transcription](https://developers.openai.com/api/docs/guides/speech-to-text) ·
  [Realtime audio output](https://developers.openai.com/api/docs/guides/realtime-conversations)

### Samsung playback adjustment in `0.2.1`

The S21 Ultra received conversation text in `0.2.0`, but no speech was
audible through either Android entry point. The phone now plays the returned
audio through Android's media stream while its assistant surface is open.
**Replay reply** plays the same response again. New recording, hiding the
surface, and loss of audio focus stop playback. An Android 15 emulator
observed both automatic playback and replay start in the media stream.

The updated signed APK SHA-256 is
`38b76818baaee90e93e9dcdfb3939d6d7cdd3f0762d18135e251b9a387c6a89a`.
All 106 workspace tests passed.

## Side-button panel acceptance

The system-assistant entry opens a bottom sheet over the foreground app.
The launcher still opens the conversation home. Reproduce with Android
Settings or another app visible, invoke the system assistant, and inspect
the session bounds. The sheet has **Done**, keeps **Talk** and any pending
question reachable, and leaves the foreground app visible above it. Long
replies scroll inside the sheet. Closing during recording releases the mic.

The S21 Ultra's first Keycloak pilot confirmed sign-in reuse, **Albany**
playback and replay. It also exposed a full-height voice session. Check the
window bounds on the emulator and retest the Side button on the S21 Ultra
before closing this acceptance item.

The isolated S21 pilot installed the side-by-side `net.fractalsynapse.assistant.keycloaktest` app,
opened shared settings through the existing Keycloak browser session, and played and replayed
the conversational answer through the phone. The owner also answered a scripted provider question
by voice and confirmed the phone's reply. The server recorded one answer and task completion.
The updated session resized to a bottom sheet on the Android 15 emulator. Physical verification
of the updated sheet is tracked separately from the voice handoff.

### Android pairing interaction

The enrollment screen shows a six-digit code in a framed row with **Copy**.
The browser still requires the code and explicit approval. On approval, the
native app exchanges its private proof automatically and stores the device
credential. If the browser covers Assistant, the check runs as soon as you return.
The conversation home opens without a manual finish step. A cancelled or expired enrollment can start over.

Exercise this with a fresh test installation. Copy the code, paste it into
the browser form, and approve the device. Return to the app without tapping
a connect action and check that its native session opens the shared inbox.
