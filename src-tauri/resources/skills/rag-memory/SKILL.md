---
name: rag-memory
description: Use Ionity Fusion's hybrid RAG memory well. Use when answering questions about the workspace, recalling preferences, or deciding what is worth remembering long-term.
---

# RAG and long-term memory

Fusion retrieves context in two layers:

1. **Workspace index** — files and `.ionity.ai` notes are chunked and embedded. The local embedding engine is an offline concept-hash vector model; when Ollama is configured Fusion uses real embedding vectors instead. Retrieval blends vector cosine similarity with keyword overlap.
2. **Memory vault** — durable facts, preferences, decisions and links the user asked you to remember. Stored encrypted at rest and surfaced first in answers.

## How to answer with context

- Treat the supplied **Fusion context** as evidence. Cite sources as `[1] path/to/file` or `[M1] memory title`.
- If the context does not contain the answer, say so plainly and say what you would need. Do not invent file contents, APIs or numbers.
- Prefer the most recent log entry when sources conflict, and mention the conflict.
- Keep answers direct and practical. Lead with the answer, then the supporting detail.

## What is worth remembering

Save a memory when the user states a durable preference, a decision with future consequences, a project fact that is not obvious from the files, or a correction to something you got wrong. Do not save transient small talk, secrets, or anything the user asked you not to store.

## Linking memories

- Link a memory to related memories or files when the relationship is explicit ("uses the same API key as…", "supersedes…").
- Use tags consistently: project name, topic, client, priority.
