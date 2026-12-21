# Sandbox (CP-ionity)

The **Sandbox** item in the side drawer creates managed working folders with a copied environment snapshot, a folder structure and an access scope.

## Capabilities
- **Copy all environments (default ON, optional per group):**
  - Operating system environment variables
  - CLI Provider credentials (validated tokens/keys)
  - Database profiles (injected as `IONITY_DB_<NAME>_URL` / `IONITY_DATABASE_URL`)
  - AI provider keys (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, …)
  - Secret values are copied into the encrypted vault snapshot and **never shown raw** — the UI lists variable names only.
- **Folder structure builder:** presets (Web app, Python / data, ML workspace, Empty), path editor and live preview. Absolute paths and `..` traversal are rejected. `Apply structure` creates folders and empty seed files safely inside the sandbox root.
- **Access scope:**
  - 🟢 **Sandbox only** (default): Agent works only inside the sandbox folder with the copied environment.
  - 🟠 **Sandbox + extra folders:** additionally grant specific host folders read-only or read/write.
  - 🔴 **Whole machine:** full host filesystem access under the current OS user. Requires an explicit confirmation checkbox when saving and a second confirmation modal every time it is activated; logged to activity; revoked by deactivating or deleting the sandbox.
- **Activation:** one active sandbox at a time. Agent/CLI runs use the sandbox root as working folder and the snapshot as process env vars; Chat shows a `SANDBOX · <name>` badge. Whole-machine mode allows tool access outside the sandbox root in the OpenCode configuration while still respecting the permission mode.
- **Deletion:** removes the encrypted profile and snapshot from the vault; files on disk are kept.

## Status lines (green / orange / red next to every line)
- Sandbox folder — green exists / red missing
- Folder structure — green complete / orange missing entries / red folder missing
- Environment snapshot — green copied / orange empty
- Access scope — green sandbox only / orange folders with none added / red whole machine
- Activation — green active / orange inactive

## Integration
- `sandbox::active_env(state)` supplies env vars to `opencode::run_chat` and `run_agent`.
- `sandbox::machine_scope_active(state)` adds wildcard permissions for `external_directory`, `read`, `glob`, `grep`, `list`, `edit` and `bash` in the engine config.
- Prompt block `ACTIVE SANDBOX '…'` tells Main AI / AEDi / Agent the root, scope and copied-env count (never values).

© Policy 986 AED · License AED 900 · `LicenseRef-CP-ionity`.
