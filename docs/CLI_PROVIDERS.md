# CLI Providers (CP-ionity)

Connections → **CLI Providers** connects major CLIs over HTTPS only.

## Providers
Google Cloud (`gcloud`), Microsoft Azure (`az`), Cloudflare (`wrangler`), GoDaddy (HTTPS API key/secret — no official interactive CLI), GitHub (`gh`), AWS (`aws`), GitLab (`glab`), DigitalOcean (`doctl`), Vercel (`vercel`), Netlify (`netlify`), Firebase (`firebase`), Supabase (`supabase`), Docker, npm.

## Status colours (next to every line)
- 🟢 **Green** — connected and verified: vendor CLI session active, or HTTPS token validated and saved encrypted in the vault.
- 🟠 **Orange** — action needed: CLI installed but not signed in, or a login process is currently running.
- 🔴 **Red** — CLI not installed and no token, or token-only provider not yet connected.

## Auth flows
- **CLI-managed HTTPS login:** `gh auth login --web`, `gcloud auth login --brief`, `az login --use-device-code`, `wrangler login`, `vercel login`, `netlify login`, `firebase login`, `npm login --auth-type=web`. Fusion starts the vendor CLI, shows the HTTPS URL / device code in the modal, polls the process and re-checks status when it finishes.
- **HTTPS token validation:** pasted credentials are validated against allowlisted HTTPS endpoints only (`api.github.com`, `api.cloudflare.com`, `api.godaddy.com`, `gitlab.com`, `api.digitalocean.com`, `api.vercel.com`, `api.netlify.com`, `api.supabase.com`, `registry.npmjs.org`). AWS access keys are validated through `aws sts get-caller-identity`.
- **HTTPS limits:** OAuth cannot complete headlessly — the user signs in through the browser/device code. GoDaddy has no official CLI OAuth flow, so it uses the HTTPS API key/secret form instead.

## Security
- Credentials are stored encrypted in the AES-256-GCM vault (`VaultData.cli_providers`).
- Views expose only masked hints and environment variable names, never values.
- Credentials are injected into Agent/CLI child processes only as environment variables (`GH_TOKEN`, `CLOUDFLARE_API_TOKEN`, `GODADDY_API_KEY`/`GODADDY_API_SECRET`, …) and never placed in prompts, logs or activity details.
- CLI output shown in the login modal is redacted for token-like strings.
- Locking the vault kills running login processes.

© Policy 986 AED · License AED 900 · `LicenseRef-CP-ionity`.
