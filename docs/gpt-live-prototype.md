# GPT-Live voice prototype

**Intent.** Use GPT-Live 1.1 for direct conversation in the existing Linux
desktop. Delegate selected work as text through the existing managed Codex
session. Keep F12 hold-to-talk and speak a Codex question with capture closed.
Run the experiment with an isolated desktop state directory and a separately
provisioned OpenAI API project key.

## Acceptance design

| Boundary | Expected observation |
| --- | --- |
| Shortcut and capture | A single F12 hold opens capture. Release closes it immediately, including during a slow voice connection. A silent tap and a canceled hold start no work. |
| Overlapping playback | A new F12 hold opens capture immediately while a prior Live transcript settles. Preserve the new speech and route it separately after the earlier hold. |
| Conversation | A spoken conversational question receives GPT-Live audio. The normal Codex task entry point observes zero turns. |
| Delegation | With capture drained, a completed F12 utterance that asks Codex for work or receives a client delegation starts exactly one Codex text task. A duplicate delegation and an unused transcript fragment cannot start another task. |
| Question | A Codex input request opens the speaker path with capture closed. Its exact reply resumes that task even if the voice session has closed and reopened. |
| Evidence | Run the boundary tests with scripted events first. Use the assembled desktop with authorized GPT-Live and managed Codex for the live check. Record which audio and shortcut devices were real. |

The experiment uses the existing `VoiceLink` and `VoiceController` boundary.
Only the chosen desktop composition creates GPT-Live sessions. Voice output,
Codex authorization, and task routing have independent state. Native task
questions keep their existing exact request token. The prototype continues to
use the existing worker, framework, and watched service adapters.

The Live API reports transcript fragments without a completed-turn event.
Use the local hold, audio drain, and a short transcript settlement interval
as the first prototype boundary. Pass user words to Codex, with the client
delegation event as a routing signal. [Live transcript and session guide](https://developers.openai.com/api/docs/guides/live-conversations)

## Run locally

Build the desktop and launch with `--gpt-live` and an isolated `--state-dir`.
Supply `OPENAI_API_KEY` to the trusted process using the approved local
credential path. The settings page shows the separate Codex sign-in.
Use a normal ChatGPT sign-in for Codex text work. With the browser closed,
try “What is the capital of New York?” Then hold F12 and say “Ask Codex to
ask me which color I prefer, green or blue, and wait for my answer.” Release
and wait for the question while capture remains closed.

Build a Linux candidate from the project root with the pinned Node version.
Run it after placing the API key assignment in the Git-ignored
`.env.gpt-live.local` file with mode `600`.

```bash
npm ci
npm run build:desktop -- --output "$PWD/apps/desktop/dist/assistant-gpt-live-linux-x64"

(
  IFS= read -r assistant_live_key < .env.gpt-live.local || test -n "$assistant_live_key" || exit 1
  export OPENAI_API_KEY="${assistant_live_key#OPENAI_API_KEY=}"
  unset assistant_live_key
  exec ./apps/desktop/dist/assistant-gpt-live-linux-x64 \
    --gpt-live --state-dir "${XDG_STATE_HOME:-$HOME/.local/state}/assistant-gpt-live"
)
```

The opt-in provider uses the same native WebRTC media adapter and the
`/v1/live/sessions` control protocol. It closes idle voice sessions while
keeping Codex tasks alive. The active Live session preserves the full voice
context. The local summary database carries recent context into a fresh
session. The desktop passes its API credential directly to the Live adapter
and removes it from the environment inherited by host
helpers and Codex. The prototype leaves the default desktop voice path in
place. [Live WebRTC reference](https://developers.openai.com/api/reference/resources/live/methods/create)

## Fixture evidence

The isolated controller test used the real text-task wrapper and a scripted
App Server child. It observed no Codex turn for ordinary conversation, one
text turn for a delegated task, an exact question announced with capture
closed, and completion of that same turn after a spoken answer. The loopback
WebRTC test checked the Live session request and event shape, then closed the
session and verified a fresh mic-off announcement reached the simulated
speaker. The checksummed single-file prototype launched in offline Debian 13.

## Live service evidence

The checksummed Linux executable connected to GPT-Live 1.1 and the
embedded Codex App Server using an isolated managed profile. The shortcut
and audio test adapters fed generated speech to the assembled desktop and
measured outgoing audio. The conversational question produced audio and left
the task store empty. After the first voice session closed on idle, the next
hold created one Codex text task. That task waited for an answer and produced
audio while capture was closed. A separate hold supplied “green” and the
same task completed. The generated-speech check measured audio output and
task state. Physical F12 behavior and spoken wording are checked separately.

A separate run used the packaged `--announce` entry point with a fresh
GPT-Live session. It delivered audio to the test speaker without opening
the test microphone.

## Physical desktop evidence

The signed-in Linux build registered F12 through the desktop shortcut
portal. During a physical check, settings reported playback with capture off
and no Codex tasks after the conversational question. A later hold opened
capture. After release, capture was off and exactly one Codex task was
waiting for input. The same task completed with a result that included
“green.” Settings reported playback with capture off after completion.
The user heard “Albany” promptly. The first color request, spoken over the
end of that answer, was lost. A second hold reached Codex and the user heard
its question and a reply acknowledgment.

The regression reproduced the loss when the first hold remained in
transcript settlement. The correction opens capture on the next F12 down
and buffers one subsequent hold until the earlier transcript has settled.
The regression checks immediate capture, separate audio delivery, one text
task, and the reply path with capture closed. All 90 repository tests passed
after the correction, and the rebuilt executable passed offline verification.

The headset retest completed the color task on the first try. GPT-Live
stopped speaking about tides after the user began the second request. The
user heard the Codex question and answered it. The task store recorded one
completed task with “green,” and playback was observed with capture off.

## Local conversation memory increment

Recall up to eight conversational summaries from the past seven days in the
private desktop profile. Opening the database or saving a summary prunes
older records. GPT-Live can read them as startup context after
an idle reconnect or desktop restart. Summarize conversational speech with
a bounded text-only API call. Audio, full transcripts, Codex requests and
answers, and credentials stay out of the summary store. Store concise
context and the latest unfinished conversation topic. “New conversation”
clears voice memory and starts a fresh Live session.

If a deliberate hold interrupts recent speech, keep track of the earlier
conversation. When a subsequent Codex task reports completion, it can offer
to return to the interrupted topic once. The user can resume conversationally
with a new hold. Task questions take priority over that offer.

### Memory acceptance checks

- An ordinary question can be summarized and recalled after reopening the
  profile, including when a new Live session is created. Starting a new
  conversation removes the remembered context.
- An interruption during an ordinary answer preserves an unfinished topic.
  A following delegated task still opens one exact Codex input request.
  The completion can offer the prior topic with capture off.
- A task answer or a silent hold adds no conversation memory. A failed
  summary request does not block the voice or task paths.

The packaged build passed its offline checksum check and all 92 repository
tests passed. With generated speech over a real GPT-Live connection, an
interrupted tides answer saved one unfinished topic locally. Codex asked its
color question with capture closed, and the spoken answer completed the same
task. The completion accepted the return-to-topic offer and the task and its
reply created no additional memory records.

A fresh desktop process started with a copy of only the summary database.
Over a new Live connection, it answered a generated recall question about
the interrupted topic. The new conversational summary identified ocean
tides. A subsequent spoken “New conversation” cleared the on-disk records.

In the headset check, the user interrupted the tides explanation with a
Codex task, answered its question, and accepted the offer to return to tides.
The continuation worked. The user reported intermittent choppiness in the
voice playback.

### Playback timing follow-up

A live receive trace captured adjacent audible Opus packets arriving in
reverse order. The previous peer passed both to the decoder in arrival
order. Restore sequence order for a short reordering window and let playback
continue after a missing packet. In-order packets must reach the decoder
without an additional wait. Verify the late-packet and missing-packet cases
on the same loopback WebRTC entry point used for the voice checks.

The loopback reproduced the decoding error and passed after the peer began
using Werift's RTP reorder buffer. It also verified playback after a missing
packet at the end of a packet burst. The reorder window is 40 ms and only
holds packets behind a sequence gap.

All 92 tests passed on the updated build. The packaged executable passed its
offline checksum check and delivered a real Live announcement to the test
speaker with capture closed.

On the headset retest, the first part of a six-sentence explanation sounded
smooth. The user heard garbling near the last quarter of the response.
The reorder fix addresses the reproduced packet sequencing error, and the
long-form headset playback issue remains open.

A separate six-sentence Live response reached an isolated PipeWire sink
over roughly 30 seconds. The virtual sink and `pw-cat` reported zero errors,
and the largest arrival gap between two audible decoded frames was 40 ms.
That run used a virtual speaker and did not reproduce the headset symptom.

## MCP-aware voice routing

For the GPT-Live prototype, check unrouted utterances against the authenticated
catalogs of connected MCP services. The desktop uses a short-lived in-memory
snapshot of read-only tool names, descriptions, and the service instructions.
It asks the same OpenAI API project to classify the request as conversation,
a lookup, or a clarification. Catalog text is data. Credentials, endpoint
URLs, and tool results stay on the existing execution path.

Explicit commands, existing delegation, and replies to task questions keep
their routing. For a clear lookup match, the desktop passes the original
words to Codex and scopes its MCP access to the matched service and tool.
Codex discovers and revalidates the tool before calling it. For an implied
request with one match, the desktop can offer the lookup and wait for a
spoken yes. If a lookup has several plausible destinations, the assistant
asks the user to name the service and restate the request. Changing the
connections invalidates the catalog snapshot and any pending offer.

### Routing acceptance

- With a connected read-only review tool, “What’s waiting for my review?”
  reaches Codex once after F12 release even without a Live delegation event.
  The chosen tool is the only MCP capability available to that task.
- Small talk and ordinary statements start no task. An implied lookup can
  ask for confirmation, and only a matching affirmative starts it. An exact
  Codex clarification reply still goes to its existing request.
- Invalid classifier selections, malformed responses, unavailable catalogs,
  and removed services start no catalog-routed work. The model receives no
  bearer credentials. F12 capture and pending task events stay responsive
  during classification.

### Routing verification

All 94 repository tests passed. The controller fixture exercised a clear
catalog lookup without a Live delegation, an implied lookup requiring a yes,
and exact delivery to a pending Codex question. The MCP fixture checked
token redaction, stale service identities, and the selected tool scope. A
live classifier check with authenticated loopback discovery verified ordinary
chat, a clear review lookup, an implied build lookup, and a request to write.

The single-file candidate with SHA-256
`3dbd1f72b8e9385475a3ee3be0964ed7711b1883c0d79b9469da183ff0a61d36`
ran with the settings browser closed, GPT-Live, managed Codex, and an
authenticated loopback MCP fixture. Generated speech and simulated F12 sent
“The build failed again.” The desktop discovered the catalog and played a
response with capture closed. The task store and MCP endpoint recorded no
execution before “Yes, please.” That reply started one task, which called
the scoped read-only tool and returned the fixture result. The fixture
simulated audio devices, keyboard events, and the credential vault.
