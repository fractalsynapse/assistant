# Shared identity and Assistant experience

The pilot serves one owner across the web, S21 Ultra, Ubuntu and later the Galaxy Tab S7+. Your devices see the same inbox, settings and connections. Each device has its own revocable session. Keep the current phone and server available while verifying the migration on isolated data.

## Identity and enrollment

Treat OIDC as a declared deployment dependency. Use the chosen Keycloak realm's HTTPS issuer, a confidential Assistant client, and the owner's exact subject. The Compose server can use a local Keycloak or an independently hosted realm. The server owns the client secret and OIDC exchange. See [identity setup](shared-identity-setup.md) for external issuers, the disposable local test and cutover. The account identifier is the issuer and subject together. A similar username, email or realm name grants no access. [Keycloak client settings](https://www.keycloak.org/docs/latest/server_admin/index.html#assembly-managing-clients_server_administration_guide)

| Surface | First use | Return visits |
| --- | --- | --- |
| Web and shared settings | Choose **Sign in with Keycloak** in the system browser. The server exchanges the code with PKCE and verifies state, nonce, issuer, audience and the owner subject. | Reuse the Assistant browser session. If it expires, the realm can sign the browser in again while its Keycloak session is still valid. |
| Android and Ubuntu | Start pairing, then confirm the device and matching code in the system browser. The originating app exchanges its private proof for a device session. | Use the saved device session until expiry or revocation. Opening shared settings uses the browser's own session. |
| Workstation Codex provider | Register the provider with its existing deployment credential and sign it in to Codex. | Work and pending questions remain assigned through the provider's existing connection. |

Pairing applies browser-based native sign-in guidance. The confirmation codes are for comparing against the originating device, and the app sends an independent proof to redeem the enrollment. The browser never handles the app's reusable session credential. [Native OAuth guidance](https://www.rfc-editor.org/rfc/rfc8252.html) · [Cross-device flow security](https://www.rfc-editor.org/rfc/rfc10027.html)

Assistant sessions last 30 days from issuance in Keycloak mode. **Sign out** revokes the current Assistant session and **Revoke** removes another device. Keycloak logout affects the realm's browser session. Use Assistant's device list to revoke an already-issued Assistant session immediately. The pilot has no backchannel logout. Do not reuse a bound single-owner database for a different issuer or subject. At first cutover retire passcode sessions while preserving work and configuration. Make an offline backup first.

## Redesign for review

Open the [interactive concept](mockups/assistant-experience.html) and switch between the phone, Side button, shared web interface and Ubuntu menu. The concept uses sample tasks and does not connect to services.

| Direction | Works well when | Tradeoff |
| --- | --- | --- |
| Conversation first | The primary action is asking a question or starting new work. | A pending task needs a prominent shortcut to keep it visible. |
| Inbox first | The primary action is returning to multiple jobs or reviewing approvals. | Starting a conversation competes with task navigation. |

Use a conversation-first phone home with a prominent **Needs you** card. Use an inbox-first web view with a separate settings area. Let Android's Side-button panel do one thing quickly. It opens with **Mic off**, offers **Talk** or the pending question, and shows **Listening**, **Sending** and **Speaking** as those actions happen. **Done** dismisses the panel and cancels local capture or playback. The signed-in device stays enrolled. A notification identifies the specific task and opens its question. After an answer, the corresponding reply plays on the device that submitted it. Pending answer, approval, completed and offline states should each describe what the user can do next.

Keep the Ubuntu indicator in the signed-in graphical session with one voice process. Start at graphical login, show **Ready · Mic off**, and keep the tray active with the settings browser closed. Use **Pause voice**, **Mute spoken updates**, **Open inbox** and **Settings**. Provider connectivity appears separately so a paused microphone does not look like a disconnected Codex workstation. Preserve F12 hold-to-talk and keep capture off at startup, while paused and after release.

## Acceptance before tablet rollout

1. Start an isolated Compose server using an HTTPS Keycloak issuer. Authenticate the designated owner in the system browser and verify a second realm user cannot access the inbox. Exercise nonce, callback replay, proof mismatch, enrollment replay and passcode rejection.
2. Reopen shared settings and pair Android and Ubuntu. Confirm the same settings, tasks and registered devices appear. Revoke one device while another stays connected and verify that the revoked device is denied on its next request. Restart the server and verify the owner binding and enrolled sessions survive.
3. Review the concept before implementing the production redesign. On the S21 Ultra, verify the launcher and Side-button entry, recording status, voice replies, question notification and settings sign-in. On Ubuntu, restart the graphical session, verify one indicator appears, then try F12, audio mute and browser reopening.
4. After both gates pass, install the signed build on the Galaxy Tab S7+, select it as the default assistant, and verify that a task started on Ubuntu can be answered and heard on the tablet.

## Approved presentation

Conversation first is the phone and Side-button default. The launcher offers **Home**, **Tasks** and **Settings**. Home keeps one pending question within reach and Tasks lists all work. The Side-button panel exposes Talk, a pending question and **Done**. Settings contains account actions and opens the same shared settings page as the Ubuntu tray. The product uses the supplied Fractal Synapse logo on the launcher, app header, web interface and status applet.

At acceptance, start with an idle native home and verify **Mic off**, then record and send a conversation and check the listening, sending and speaking indicators. Trigger the Side-button panel over another app and dismiss it while recording. Validate the waiting task card, full task list, account settings, and direct web routes on narrow and wide layouts. Quit and restart only the test applet and check its login-service wiring before a physical graphical-login test.

Use Platfolio's cool slate surfaces and blue action family in light and dark,
with Instrument Sans for interface text and IBM Plex Mono for technical values
such as pairing codes. Use amber for pending input, green for completed work,
and visible blue focus marks. The [Assistant theme](../assets/assistant-theme.css)
feeds the web, Android resources and [interactive mockups](mockups/assistant-experience.html).
The mockups offer System, Light and Dark previews. The native Ubuntu menu follows
the host appearance and uses the shared Fractal Synapse logo.
