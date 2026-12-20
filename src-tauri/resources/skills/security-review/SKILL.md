---
name: security-review
description: Review code, configuration or architecture for security risk before shipping. Use when the user asks for a security review, threat model, or audit of a change.
---

# Security review

Work from the actual code and configuration in the workspace. Do not report hypothetical issues without pointing to the line or setting that creates the risk.

## Checklist

1. **Secrets** — hard-coded keys, tokens in logs or notes, secrets committed to git, `.env` files inside builds.
2. **Injection** — shell commands built from user input, SQL string concatenation, path traversal (`..`, absolute paths, symlinks), template or HTML injection.
3. **Auth and permissions** — missing checks on the server/backend, not just hidden UI; overly broad MCP/agent permissions; auto-approval of tools.
4. **Network** — plain HTTP for credentials, disabled TLS verification, permissive CORS, open bind addresses, unvalidated redirects.
5. **Crypto** — home-made crypto, reused nonces, weak password hashing, keys stored in plaintext or in the repo.
6. **Data protection** — personal or client data in prompts, notes or telemetry without consent; retention that outlives its purpose (POPIA/GDPR).
7. **Supply chain** — unpinned MCP packages or skills from untrusted sources, install scripts, postinstall hooks.
8. **Desktop surface** — unsafe HTML rendering, missing CSP, command execution from untrusted file content.

## Output format

Lead with a one-paragraph verdict. Then list findings ordered by severity (Critical / High / Medium / Low). Each finding: location, why it matters, a concrete fix. Finish with what you verified as already sound. If you changed code, log the work in the folder's `.ionity.ai` note.
