# Ionity Fusion — Legal Pack Notes

Legal pack version **IF-LEGAL-2026.1**, compiled 20 December 2026. The operator and publisher is
**Ionity Global (Pty) Ltd**, Centurion, Gauteng, South Africa.

## What was added on top of www.ionity.co.za

The user asked for Policy 986 AED and Licence 900 (Licence AED 900) to be added "on top of" what is
published at www.ionity.co.za. The installed pack therefore contains:

1. **Ionity Fusion EULA & Terms** (`EULA.txt`, `IF-LEGAL-2026.1`) — the acceptance document shown
   in the installer licence page (with checkbox) and at first-run vault creation. It incorporates
   the documents below by reference and adds application-specific terms: licence scope, Policy 986
   AED + Licence AED 900, AI/BYOK and third-party services, local data and opt-in geolocation
   metadata, vault encryption and lost-passphrase risk, MCP/skills supply chain, warranty,
   liability, termination, South African governing law.
2. **www.ionity.co.za Terms of Use** (last updated 20 Sep 2026) — full text reproduced in
   `Terms-of-Use-ionity.co.za.md`, retrieved 20 December 2026 from
   <https://www.ionity.co.za/terms.html>.
3. **www.ionity.co.za Privacy Notice** (last updated 20 Sep 2026) — full text reproduced in
   `Privacy-Notice-ionity.co.za.md`, retrieved 20 December 2026 from
   <https://www.ionity.co.za/privacy.html>.
4. **Policy 986 AED v8.0** (POL-986-AED-2026-001, issued 06 October 2026, 28 pages) — the official
   PDF copied unmodified from the Ionity assets repository into
   `POL-986-AED-2026-001_Policy_986_AED_v8.0_OFFICIAL.pdf`, with a text extract
   `Policy-986-AED-v8.0-extract.txt` for search/reading. The prior v7.3.1 metadata pack is also
   included (`Policy-986-AED-v7.3.1-Metadata.txt`).
5. **Licence AED 900 instrument** — the "Ionity (Pty) Ltd – License AED License" PDF from
   `ionity-assets/assets/Lisences,Policy,EULA/` (`Licence-AED-900.pdf`) with text extract
   `Licence-AED-900-extract.txt`. **Note:** the source PDF is titled "Hardware, Software &
   Integration License – Version 1.13 – January 5th, 2025 – AED 990 – EDSTAMP-ZAR01251124B64".
   Policy 986 AED §6.2 refers to "Licence AED 900" as the standard hardware/software licence whose
   terms are issued separately. The source instrument is included unmodified for notice and is
   labelled as the AED licence instrument referenced by Policy 986 AED §6.2; it has not been edited
   or relabelled. Confirm the current licence wording and fee with the Rights-Holder.
6. **Ionity Hardware, Software and Services EULA** — the 12-page `EULA-Ionity.pdf` plus text extract.
7. **Ionity Global licence models** (`LICENSE-Ionity-Global.txt`) and the **Ionity assets MIT
   licence** (`LICENSE-Ionity-Assets.txt`) from the pulled asset repository.
8. **OpenCode MIT licence + third-party notices** from the pulled OpenCode repository
   (`OPENCODE-LICENSE.txt`, `THIRD_PARTY_NOTICES.md`).
9. **Ionity Fusion MIT licence** (`IONITY-FUSION-LICENSE.txt`) preserving upstream notices and
   clarifying that Ionity marks, artwork, icons, templates and documentation remain Ionity Protected
   Material under Policy 986 AED and Licence AED 900.
10. **`LEGAL-SOURCES.md`** — index table with sources, retrieval dates and how the pieces fit.

## Where acceptance happens

- **Installer:** Tauri `bundle.licenseFile` shows `EULA.txt` on the NSIS licence page, configured
  with a checkbox (`MUI_LICENSEPAGE_CHECKBOX`); the user cannot continue without accepting.
- **First run:** the onboarding screen requires ticking "I accept the Ionity Fusion EULA, which
  incorporates the www.ionity.co.za Terms of Use & Privacy Notice, Policy 986 AED v8.0 and Licence
  AED 900". Links open the in-app legal reader directly on the EULA, Policy 986 or Licence AED 900.
  Acceptance time and pack version are written to `settings.json` and shown under Settings → Data,
  legal & about.
- **In-app reader:** available before unlock (from the lock screen), on the onboarding screen and
  from the sidebar under **Legal & licences**; includes PDF originals (open in the system viewer)
  and searchable text.

## Licensing model (summary)

- **Code:** MIT for Ionity Fusion modules and upstream OpenCode; MIT for the Ionity assets
  repository as stated in its `LICENSE`.
- **Ionity Protected Material:** Ionity name, wordmark, AEDi artwork, icons, templates, application
  design and documentation are governed by Policy 986 AED and Licence AED 900 where indicated.
  Commercial use for gain requires a valid written licence rooted in the Rights-Holder.
- **Third-party components:** their own licences (see `THIRD_PARTY_NOTICES.md` for the bundled
  OpenCode engine; npm MCP packages and user-imported skills follow their own terms).

## Caveats

- This pack is a faithful compilation for product acceptance and notice, not legal advice.
- The live pages at ionity.co.za and the official instruments control if anything in the compiled
  documents differs.
- The source asset repository's `License-Ionity Global.txt` contains the Hardlocked licence
  (AED 990 EDSTAMP-ZAR01251124B64, Version 1.13, 5 Jan 2025) and notes that Policy 986 AED overrules
  that document in intent. It is preserved as-is.
- Contact for licences, clarifications or takedown: **ai@ionity.today** · +27 646 999 877 ·
  Ionity Global (Pty) Ltd, Centurion, South Africa.
