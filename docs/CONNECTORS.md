# Ionity Fusion — Connectors & OAuth setup

Connectors live under **Connections → MCP Tools**. Every connector is stored encrypted in your vault,
enabled/connected independently, and attached to the OpenCode engine for AEDi and Agent runs. Press
**Test** on an online connector to run a real `initialize` → `tools/list` → read-only `tools/call`
handshake (where a safe probe exists) and inspect the protocol, latency and result.

## Catalog overview

| Connector | Template id | Transport / auth |
| --- | --- | --- |
| Filesystem (scoped to workspace) | `filesystem` | local stdio, no key |
| Memory graph | `memory` | local stdio, no key |
| Sequential thinking | `sequential-thinking` | local stdio, no key |
| GitHub (PAT server) | `github` | local stdio, token |
| Brave Search | `brave-search` | local stdio, API key |
| Slack (bot token server) | `slack` | local stdio, bot + team id |
| Local folder / Drive | `filesystem-custom` | local stdio, full permission on chosen path |
| Google Drive (local OAuth helper) | `gdrive` | local stdio, Google OAuth Desktop JSON + token path |
| **GitHub (official remote)** | `github-remote` | `mcp-remote` + OAuth/PAT header |
| **Canva (official remote)** | `canva-remote` | `https://mcp.canva.com/mcp` · OAuth via `mcp-remote` |
| **Notion (official remote)** | `notion-remote` | `https://mcp.notion.com/mcp` · OAuth |
| **Linear (official remote)** | `linear-remote` | `https://mcp.linear.app/mcp` · OAuth |
| **Sentry (official remote)** | `sentry-remote` | `https://mcp.sentry.dev/mcp` · OAuth |
| **Stripe (official remote)** | `stripe-remote` | `https://mcp.stripe.com` · OAuth |
| **Supabase (official remote)** | `supabase-remote` | `https://mcp.supabase.com/mcp` · OAuth |
| **Slack (official remote)** | `slack-remote` | `https://mcp.slack.com/mcp` · OAuth |
| **Figma (official remote)** | `figma-remote` | `https://mcp.figma.com/mcp` · OAuth |
| **Atlassian Jira & Confluence (official remote)** | `atlassian-remote` | `https://mcp.atlassian.com/v1/mcp` · OAuth |
| **Gmail (Google Workspace remote)** | `google-gmail` | `https://gmailmcp.googleapis.com/mcp/v1` · Google OAuth client (port 45101) |
| **Google Drive (Google Workspace remote)** | `google-drive` | `https://drivemcp.googleapis.com/mcp/v1` · port 45102 |
| **Google Calendar** | `google-calendar` | `https://calendarmcp.googleapis.com/mcp/v1` · port 45103 |
| **Google Docs** | `google-docs` | `https://docsmcp.googleapis.com/mcp/v1` · port 45104 |
| **Google Sheets** | `google-sheets` | `https://sheetsmcp.googleapis.com/mcp/v1` · port 45105 |
| **Google Tasks** | `google-tasks` | `https://tasksmcp.googleapis.com/mcp/v1` · port 45106 |
| **Google Chat** | `google-chat` | `https://chatmcp.googleapis.com/mcp/v1` · port 45107 |
| **Google Slides** | `google-slides` | `https://slidesmcp.googleapis.com/mcp/v1` · port 45108 |
| **Google Contacts (People API)** | `google-people` | `https://people.googleapis.com/mcp/v1` · port 45109 |
| Remote MCP link (custom URL + OAuth) | `remote-mcp` | any https/streamable endpoint · `mcp-remote` |

Remote connectors run through `npx -y mcp-remote <url>` with a 240 s startup timeout for browser
OAuth. Tokens and dynamic client registrations are cached in `<download folder>/mcp-auth`
(`MCP_REMOTE_CONFIG_DIR`), never in plain workspace files. Changing the download folder disconnects
connectors so stale sessions are not reused.

## OAuth connectors that use Dynamic Client Registration (DCR)

GitHub, Canva, Notion, Linear, Sentry, Stripe, Supabase, Slack, Figma and Atlassian are added with a
blank header. Press **Connect**; `mcp-remote` discovers the authorization server, opens your browser
for consent, and returns through a local loopback callback. If a service requires a token instead,
paste it into the optional **Authorization header** field (for example `Bearer ghp_…` for GitHub).

> Remote OAuth flows depend on each provider's current OAuth/DCR policy and a browser on the same
> machine. Local stdio installs, handshake and `tools/call` are verified; interactive third-party
> OAuth sessions should be completed once with your own accounts.

## Google Workspace official remote connectors (static OAuth client)

Google Workspace remote MCP servers do **not** support Dynamic Client Registration; they need a
pre-registered Google OAuth client with the **Use this client for an AI-powered agent** setting.

1. Open Google Cloud Console → **Google Auth Platform → Clients → Create client** and choose
   **Web application** (or use **Personal mode onboarding** in the console, which pre-selects the
   AI-agent setting).
2. Select **Use this client for an AI-powered agent**.
3. Under **Authorized redirect URIs**, add the callback URI for every Google connector you plan to
   use:

   | Connector | Redirect URI |
   | --- | --- |
   | Gmail | `http://localhost:45101/oauth/callback` |
   | Google Drive | `http://localhost:45102/oauth/callback` |
   | Google Calendar | `http://localhost:45103/oauth/callback` |
   | Google Docs | `http://localhost:45104/oauth/callback` |
   | Google Sheets | `http://localhost:45105/oauth/callback` |
   | Google Tasks | `http://localhost:45106/oauth/callback` |
   | Google Chat | `http://localhost:45107/oauth/callback` |
   | Google Slides | `http://localhost:45108/oauth/callback` |
   | Google People | `http://localhost:45109/oauth/callback` |

   Each connector uses its own fixed port so multiple Google connectors can stay signed in at once.
4. In the Google Cloud project, enable the MCP service and product API for each connector you need,
   for example:
   `gmailmcp.googleapis.com` + `gmail.googleapis.com`, `drivemcp.googleapis.com` + `drive.googleapis.com`,
   `calendarmcp.googleapis.com` + `calendar-json.googleapis.com`, and similarly `docsmcp`,
   `sheetsmcp`, `slidesmcp`, `tasksmcp`, `chatmcp` with their product APIs. `people.googleapis.com`
   serves Contacts/People directly.
5. Add the OAuth scopes you want on the consent screen (read-only scopes are a good start; add write
   scopes only when you want the agent to draft/modify data).
6. In Fusion → **Connections → MCP Tools**, install the Google connector, paste the **Client ID** and
   **Client secret**, and press **Connect**. `mcp-remote` opens Google consent (`access_type=offline`,
   `prompt=consent`) and caches the refresh token in `<download folder>/mcp-auth`.

Notes:

- Google Workspace remote servers may return `tools/list` before sign-in; Fusion's **Test** performs
  a real `tools/call`, so use it to confirm OAuth is actually complete.
- Google servers use form elicitation for sensitive actions on `/mcp/v1`. If your host cannot answer
  elicitation prompts, use the corresponding `/mcp/v1self` URL through the generic Remote MCP link.
- Google's documentation: <https://developers.google.com/workspace/guides/configure-mcp-servers>.

## Security notes

- Connector env vars (client secrets, tokens) are AES-256-GCM encrypted in the vault and never
  exported. Google secrets are passed to `mcp-remote` as `${MCP_OAUTH_CLIENT_*} ` environment
  placeholders rather than appearing inside CLI arguments.
- Use read-only scopes and least-privilege tokens. Use **Strict** or **Balanced** permission mode in
  AEDi → Automation when connecting write-capable services such as Gmail, Drive or GitHub.
- Remove a connector with the trash button; this stops its process and removes its encrypted config.
  To revoke OAuth at the provider, also remove the app from the provider's account security page.
