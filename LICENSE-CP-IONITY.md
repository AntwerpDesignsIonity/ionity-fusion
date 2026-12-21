# CP-ionity License

**SPDX-License-Identifier:** `LicenseRef-CP-ionity`
**Module:** CP-ionity — CLI Providers & Sandbox connector layer for Ionity Fusion
**Copyright:** © 2018–2026 Antwerp Designs | Ionity (Pty) Ltd | Ionity Global (Pty) Ltd — All Rights Reserved
**Author / Rights-Holder:** Johan Wilhelm van Antwerp (ORCID 0009-0005-7181-0347)
**Governance:** Policy 986 AED (v7.3.1 · AEDPOL986M0149) · License AED 900

## Scope
This licence applies to the CP-ionity connector layer and its dedicated files, including:
- `src-tauri/src/cliproviders.rs`
- `src-tauri/src/sandbox.rs`
- `src/components/CliProviders.tsx`
- `src/components/SandboxPage.tsx`
- `docs/CLI_PROVIDERS.md`, `docs/SANDBOX.md`
- `CP-IONITY.meta.json`

The rest of Ionity Fusion remains under the MIT licence in `LICENSE`; the upstream OpenCode engine remains under its own MIT licence. Where this notice conflicts with MIT for the files listed above, this notice controls.

## Grant
Subject to Policy 986 AED and License AED 900, Ionity Global (Pty) Ltd grants the user a personal, non-exclusive, non-transferable right to use the CP-ionity module as part of an authorised Ionity Fusion build. Commercial redistribution, sublicensing, resale or republication of the CP-ionity module outside Ionity Fusion requires written clearance under License AED 900.

## Provenance
The accompanying `CP-IONITY.meta.json` records SHA-256 digests of the covered files, the author ORCID and the policy/licence identifiers. The private repository `AntwerpDesignsIonity/ionity-fusion-private` carries the META stamp tag `cp-ionity-v1`.

## No warranty
Provided "as is", without warranty of any kind. Credential handling is designed to keep secrets encrypted at rest and injected only as environment variables; the user remains responsible for the accounts, CLIs and providers they connect.
