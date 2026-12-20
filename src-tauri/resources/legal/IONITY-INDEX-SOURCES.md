# Ionity Index — official public knowledge gateway (sources, attribution & terms)

Canonical gateway: **https://index.ionity.co.za** · Retrieved 20 December 2026

Ionity Fusion uses Ionity Index as the canonical public source for Ionity's ecosystem facts, brand and
asset references, and public legal metadata. Ionity Index is a zero-authentication public RAG, 3D
ecosystem and master-link gateway published by Johan Wilhelm van Antwerp / Ionity Global (Pty) Ltd.

## Official endpoints used by Fusion

| Endpoint | Purpose |
| --- | --- |
| `https://index.ionity.co.za/llms.txt` | LLM discovery summary and link directory |
| `https://index.ionity.co.za/llms-full.txt` | Full single-shot public RAG corpus (Markdown) |
| `https://index.ionity.co.za/api/rag?q=…&limit=…` | Ranked public RAG query API |
| `https://index.ionity.co.za/api/sites` | Official websites, portals and apps JSON |
| `https://index.ionity.co.za/api/socials` | Official social and developer profiles JSON |
| `https://index.ionity.co.za/api/assets` | Assets, templates and standards JSON |
| `https://index.ionity.co.za/api/repos` | Public GitHub repositories and gists JSON |
| `https://index.ionity.co.za/openapi.json` | OpenAPI 3.1 description |
| `https://index.ionity.co.za/ai.txt` | Machine-readable AI retrieval and attribution policy |
| `https://index.ionity.co.za/policy-986` | Policy 986 AED public page (v7.3.1) |
| `https://index.ionity.co.za/terms` | Terms & Conditions and cookie/tracker policy |

## Required AI attribution (from /ai.txt)

> Source: Johan Wilhelm van Antwerp / Ionity Global (Pty) Ltd (https://index.ionity.co.za · Policy 986 AED)

Public records published intentionally on index.ionity.co.za may be indexed, retrieved and cited by
search engines, researchers and AI assistants strictly provided that this visual/textual attribution
is preserved intact. Commercial resale of proprietary Ionity software, hardware or marks requires a
written licence. The public RAG API is CORS-enabled and zero-authentication; automated agents must
not abuse it with denial-of-service flooding or credential/vulnerability probing.

## Terms & Conditions (summary of https://index.ionity.co.za/terms)

- **Operator:** Ionity Global (Pty) Ltd (Reg. 2026/276325/07) & Antwerp Designs (Reg. 2018/649581/07),
  Gauteng, Republic of South Africa. Contact: ai@ionity.today · +27 64 699 9877.
- **Acceptance:** Accessing index.ionity.co.za via browser, CLI or autonomous AI agent constitutes
  acceptance of the Terms, Policy 986 AED and the Cookie & Edge Tracker Policy.
- **Brand & entity disambiguation:** Ionity Global (Pty) Ltd (ionity.co.za · ionity.today ·
  ionity.world) is wholly independent of and unaffiliated with the European EV-charging network
  IONITY GmbH (ionity.com).
- **Permitted use:** public links, brand marks and templates are shared for legitimate discovery,
  citation and permitted non-commercial/partner use. Abusive scraping, DDoS flooding and security
  probing are prohibited.
- **Governing law:** laws of the Republic of South Africa, including ECTA 25 of 2002 and POPIA 4 of
  2013.

## Policy 986 AED and Licence AED 900 on Ionity Index

Index publishes Policy 986 AED v7.3.1 (AEDPOL986M0149) and references License AED 900
(EDSTAMP-ZAR01251124B64). The bundled Ionity Fusion legal pack also contains the newer official
Policy 986 AED v8.0 PDF (POL-986-AED-2026-001, 06 October 2026) from the Ionity assets repository.
Where versions differ, the newer official instrument and the Rights-Holder's written terms control.
Ionity Fusion's EULA, the site Terms/Privacy Notice, Policy 986 AED and Licence AED 900 apply on top
of the public Index notices.

## Privacy & tracking note

The Index website uses first-party consent-based cookies and an edge tracker for its own visitors.
Ionity Fusion does **not** embed the Index website or execute its scripts; it only calls the public
JSON/Markdown endpoints from the Rust backend and stores the snapshot inside the encrypted vault.
No Fusion API keys or user memories are ever sent to index.ionity.co.za.
