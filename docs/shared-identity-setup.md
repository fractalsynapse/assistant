# Configure shared identity

Assistant uses one deployment-configured Keycloak account. The Assistant server, browsers and devices continue to use the same Assistant HTTPS origin. Keycloak must be reachable at its own stable HTTPS issuer from both the browsers and the Assistant server.

## Bring your own Keycloak realm

In the realm, create a confidential OpenID Connect client for Assistant. Enable **Standard flow** and **Client authentication**, select **S256** PKCE, and leave direct grants, implicit flow and service accounts disabled. Use the exact redirect URI `<ASSISTANT_ORIGIN>/v1/auth/callback`. Use an RS256-signed ID token. Get the owner's exact OIDC subject from the realm. A username or email cannot be substituted for it. [Keycloak client configuration](https://www.keycloak.org/docs/latest/server_admin/index.html#assembly-managing-clients_server_administration_guide)

Load `compose.server.identity.yaml` immediately after `compose.server.yaml`. Load `compose.server.voice.yaml` after the identity overlay when voice is enabled. Supply these settings through the operator's env file and secret mounts.

| Setting | Value |
| --- | --- |
| `ASSISTANT_OIDC_ISSUER` | Exact HTTPS issuer, including `/realms/<realm>` |
| `ASSISTANT_OIDC_CLIENT_ID` | Assistant client ID in that realm |
| `ASSISTANT_OIDC_OWNER_SUBJECT` | Exact verified subject for the one Assistant owner |
| `ASSISTANT_OIDC_CLIENT_SECRET` | Host path to a private file containing the client secret |
| `ASSISTANT_ORIGIN` | Stable Assistant public HTTPS origin |

Continue supplying the existing provider secret and TLS files. Keep the owner passcode file private if it is needed to restore a pre-cutover backup. The identity overlay mounts the Keycloak secret and omits the passcode secret. It requires Docker Compose 2.24.4 or later for `!override`. Trust any private CA explicitly on the server and participating devices. Production clients should use a trusted certificate. [Compose merge rules](https://docs.docker.com/reference/compose-file/merge/#replace-value)

### Cut over a running server

1. Verify the issuer, callback and owner subject in a separate Assistant database. Check that an additional realm user is denied.
2. Stop the Assistant server and make a private consistent backup of its data volume before enabling identity mode. Keep the same provider credential, TLS origin, connection data and voice configuration.
3. Start with the identity overlay. The first boot binds the database to this issuer and owner subject and invalidates the passcode device sessions. Existing tasks, settings, memory and provider registration are preserved.
4. In each browser, select **Sign in with Keycloak**. In the Android app, open **Connect to Assistant**. Tap **Copy** on the framed device code, then open the browser to check and approve it. Assistant finishes enrollment automatically. Return to the app to use the enrolled session.
5. On Ubuntu run the existing server voice entry point with `--origin`, `--session` pointing to a new private file, and `--pair`. The Ubuntu pairing dialog shows the code and approval link, with **Open approval page** and **Copy link** controls. The terminal also prints both values. Approve the device in the browser. Run the entry point again without `--pair` to use that device session. The Codex provider stays signed in separately.
6. Verify work and settings on both devices, then revoke a spare session from **Devices**. Use the backed-up volume if a rollback to passcode authentication is required. Plan an explicit data and ownership migration before changing issuer or owner on an already-bound installation.

## Run the local Keycloak test

The Keycloak service here is a disposable HTTPS test realm with generated credentials. The normal server composition uses the issuer configured by the operator and does not start Keycloak. Keycloak browser sessions have cookie names scoped to the Assistant origin, so a local test and the desktop dashboard can stay signed in on different ports. Enrolled Android and Ubuntu apps continue to use their device credentials.

```bash
fixture=$(node scripts/prepare-identity-test.mjs)
identity_compose=(docker compose --project-name assistant-identity-test --env-file "$fixture/compose.env"
  -f compose.server.yaml -f compose.server.identity.yaml -f compose.identity.test.yaml)
"${identity_compose[@]}" up -d keycloak-test
"${identity_compose[@]}" up -d --build assistant
NODE_EXTRA_CA_CERTS="$fixture/ca.crt" node scripts/verify-identity-browser.mjs "$fixture"
"${identity_compose[@]}" down --volumes
```

Wait until the Assistant health check reports healthy before invoking the browser test. This test needs Google Chrome or a compatible executable supplied as `ASSISTANT_TEST_CHROME`. It routes `assistant-keycloak.test` to the loopback publication in its isolated browser and verifies the two generated TLS public keys. Keep the generated fixture directory private and remove it when finished. It holds throwaway test credentials and private keys.
