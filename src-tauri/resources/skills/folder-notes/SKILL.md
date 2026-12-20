---
name: folder-notes
description: Work with Ionity Fusion append-only .ionity.ai folder notes. Use when reading workspace context, logging work in a folder, or recalling what happened previously.
---

# Folder notes (.ionity.ai)

Every workspace folder that Ionity Fusion works in carries a `.ionity.ai` file. It is ordinary HTML that opens in any browser, and it is also machine-readable.

## What it contains

- A generated **Overview** section showing what is alive in this folder: the latest work, recent files, open threads and tags.
- An **append-only, hash-chained log** of every action: index scans, files added or changed, notes, chat requests, agent runs, memory saves, connector changes and imports.
- Embedded JSON state (`<script type="application/json" id="ionity-ai-state">`) with the same entries and the device/client/location metadata captured for each entry.

## Rules for the AI

1. **Never shrink, rewrite or delete existing `.ionity.ai` log entries.** History is evidence. Only append.
2. When you finish meaningful work in a folder, log one concise entry: what changed, which files, why, and what remains open.
3. Use the Fusion app's note viewer or Memory actions to append entries. If you edit a `.ionity.ai` file directly, add a new `<article class="entry">` and matching JSON entry with a correct `prev_hash`/`hash` chain, or leave the file untouched and ask the user to log it from Fusion.
4. Before starting work in an unfamiliar folder, read the root `.ionity.ai` Overview and the last 10 entries. Check subfolder `.ionity.ai` files when working inside a subfolder.
5. Do not copy secrets, API keys or full credentials into notes. Reference them by name only.

## Recall checklist

- What was last changed here and by whom (device, client)?
- Which files are "alive" (recently indexed or modified)?
- Which threads or follow-ups were left open?
- Which memories or skills are linked to this folder?
