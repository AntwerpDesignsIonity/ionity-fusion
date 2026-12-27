use crate::models::{McpInstance, McpToolInfo, Actor};
use crate::state::{push_activity, AppState};
use crate::util::{new_id, now_iso, short_id, slugify, truncate_chars};
use anyhow::{anyhow, Context, Result};
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap, VecDeque};
use std::io::{BufRead, BufReader, Read, Write};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{self, Receiver};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};
use tauri::State;

#[derive(Serialize, Clone, Debug)]
pub struct McpField {
    pub key: String,
    pub label: String,
    pub placeholder: String,
    pub secret: bool,
    pub required: bool,
    pub help: String,
    pub env_var: String,
}

#[derive(Serialize, Clone, Debug)]
pub struct McpTemplate {
    pub id: String,
    pub name: String,
    pub category: String,
    pub description: String,
    pub needs_workspace: bool,
    pub fields: Vec<McpField>,
    pub command_preview: String,
    pub website: String,
    pub badge: String,
}

fn field(key: &str, label: &str, placeholder: &str, secret: bool, required: bool, env_var: &str, help: &str) -> McpField {
    McpField {
        key: key.into(),
        label: label.into(),
        placeholder: placeholder.into(),
        secret,
        required,
        help: help.into(),
        env_var: env_var.into(),
    }
}

fn oauth_remote(id: &str, name: &str, category: &str, url: &str, description: &str, website: &str) -> McpTemplate {
    McpTemplate {
        id: id.into(),
        name: name.into(),
        category: category.into(),
        description: description.into(),
        needs_workspace: false,
        fields: vec![field("header", "Authorization header (optional)", "Leave blank for browser OAuth", true, false, "", "Leave blank: mcp-remote opens your browser to authorise the service. Paste a Bearer token only if the service uses token auth instead.")],
        command_preview: format!("npx -y mcp-remote {url}"),
        website: website.into(),
        badge: "OAuth".into(),
    }
}

/// Ionity subdomain / MCP Hub remote connector. Endpoints that accept anonymous initialize
/// work immediately; auth-gated ones take an optional Authorization header (for example a
/// Scope Firebase ID token or an Ionity `mpk_...` API key) or fail with a clear error.
fn ionity_remote(id: &str, name: &str, url: &str, badge: &str, description: &str, website: &str) -> McpTemplate {
    McpTemplate {
        id: id.into(),
        name: name.into(),
        category: "Ionity".into(),
        description: description.into(),
        needs_workspace: false,
        fields: vec![field(
            "header",
            "Authorization header (optional)",
            "Bearer <Firebase ID token or mpk_... ionity API key>",
            true,
            false,
            "",
            "Leave blank for zero-auth endpoints. For Scope / TaxPilot paste a signed-in Bearer token or Ionity mpk_ API key; it is stored encrypted in the vault.",
        )],
        command_preview: format!("npx -y mcp-remote {url}"),
        website: website.into(),
        badge: badge.into(),
    }
}

/// Google Workspace official remote MCP servers use Google OAuth with a pre-registered client.
/// Each connector gets its own fixed loopback callback port so the redirect URIs can be registered once.
fn google_workspace_template(id: &str, name: &str, url: &str, port: u16, description: &str, website: &str) -> McpTemplate {
    McpTemplate {
        id: id.into(),
        name: format!("{name} (Google Workspace remote)"),
        category: "Google Workspace".into(),
        description: format!("{description} Uses Google's official remote MCP server. Create one Google OAuth Web client, add http://localhost:{port}/oauth/callback to its Authorized redirect URIs, and paste the client ID and secret below. Google may ask you to approve sensitive actions in the browser."),
        needs_workspace: false,
        fields: vec![
            field("client_id", "Google OAuth client ID", "1234567890-abc.apps.googleusercontent.com", false, true, "MCP_OAUTH_CLIENT_ID", "From Google Cloud Console → Google Auth Platform → Clients. Select “Use this client for an AI-powered agent”."),
            field("client_secret", "Google OAuth client secret", "GOCSPX-…", true, true, "MCP_OAUTH_CLIENT_SECRET", &format!("Stored encrypted in your vault. Register this redirect URI on the OAuth client: http://localhost:{port}/oauth/callback")),
        ],
        command_preview: format!("npx -y mcp-remote {url} {port} --static-oauth-client-info <client> --authorize-param access_type=offline"),
        website: website.into(),
        badge: "Google OAuth".into(),
    }
}

/// (remote MCP URL, fixed OAuth callback port) for Google Workspace official remote servers.
fn google_mcp_endpoint(template_id: &str) -> Option<(&'static str, u16)> {
    match template_id {
        "google-gmail" => Some(("https://gmailmcp.googleapis.com/mcp/v1", 45101)),
        "google-drive" => Some(("https://drivemcp.googleapis.com/mcp/v1", 45102)),
        "google-calendar" => Some(("https://calendarmcp.googleapis.com/mcp/v1", 45103)),
        "google-docs" => Some(("https://docsmcp.googleapis.com/mcp/v1", 45104)),
        "google-sheets" => Some(("https://sheetsmcp.googleapis.com/mcp/v1", 45105)),
        "google-tasks" => Some(("https://tasksmcp.googleapis.com/mcp/v1", 45106)),
        "google-chat" => Some(("https://chatmcp.googleapis.com/mcp/v1", 45107)),
        "google-slides" => Some(("https://slidesmcp.googleapis.com/mcp/v1", 45108)),
        "google-people" => Some(("https://people.googleapis.com/mcp/v1", 45109)),
        _ => None,
    }
}

pub fn catalog() -> Vec<McpTemplate> {
    vec![
        McpTemplate {
            id: "filesystem".into(),
            name: "Filesystem".into(),
            category: "Workspace".into(),
            description: "Let the agent read, search and edit files inside a scoped folder. Scoped to your active workspace.".into(),
            needs_workspace: true,
            fields: vec![],
            command_preview: "npx -y @modelcontextprotocol/server-filesystem <workspace>".into(),
            website: "https://github.com/modelcontextprotocol/servers/tree/main/src/filesystem".into(),
            badge: "Official".into(),
        },
        McpTemplate {
            id: "memory".into(),
            name: "Memory graph".into(),
            category: "Knowledge".into(),
            description: "A persistent knowledge graph of entities, relations and observations that the agent can build on across sessions.".into(),
            needs_workspace: false,
            fields: vec![],
            command_preview: "npx -y @modelcontextprotocol/server-memory".into(),
            website: "https://github.com/modelcontextprotocol/servers/tree/main/src/memory".into(),
            badge: "Official".into(),
        },
        McpTemplate {
            id: "sequential-thinking".into(),
            name: "Sequential thinking".into(),
            category: "Reasoning".into(),
            description: "Structured step-by-step reasoning with revision and branching for complex planning tasks.".into(),
            needs_workspace: false,
            fields: vec![],
            command_preview: "npx -y @modelcontextprotocol/server-sequential-thinking".into(),
            website: "https://github.com/modelcontextprotocol/servers/tree/main/src/sequentialthinking".into(),
            badge: "Official".into(),
        },
        McpTemplate {
            id: "github".into(),
            name: "GitHub".into(),
            category: "Developer".into(),
            description: "Read repositories, issues and pull requests and let the agent work with your GitHub context.".into(),
            needs_workspace: false,
            fields: vec![field("token", "Personal access token", "github_pat_…", true, true, "GITHUB_PERSONAL_ACCESS_TOKEN", "Fine-grained token with only the repository permissions you need. Stored encrypted in your vault.")],
            command_preview: "npx -y @modelcontextprotocol/server-github".into(),
            website: "https://github.com/modelcontextprotocol/servers/tree/main/src/github".into(),
            badge: "Token".into(),
        },
        McpTemplate {
            id: "brave-search".into(),
            name: "Brave Search".into(),
            category: "Web".into(),
            description: "Give the agent live web search results through the Brave Search API.".into(),
            needs_workspace: false,
            fields: vec![field("api_key", "Brave Search API key", "BSA…", true, true, "BRAVE_API_KEY", "Create a key in the Brave Search API dashboard. Stored encrypted in your vault.")],
            command_preview: "npx -y @modelcontextprotocol/server-brave-search".into(),
            website: "https://github.com/modelcontextprotocol/servers/tree/main/src/brave-search".into(),
            badge: "Token".into(),
        },
        McpTemplate {
            id: "slack".into(),
            name: "Slack".into(),
            category: "Communication".into(),
            description: "Search channels and read or post messages through a Slack bot with scoped permissions.".into(),
            needs_workspace: false,
            fields: vec![
                field("bot_token", "Bot token", "xoxb-…", true, true, "SLACK_BOT_TOKEN", "Bot user OAuth token (xoxb-). Stored encrypted in your vault."),
                field("team_id", "Team ID", "T01234567", false, true, "SLACK_TEAM_ID", "Found in your Slack workspace settings."),
            ],
            command_preview: "npx -y @modelcontextprotocol/server-slack".into(),
            website: "https://github.com/modelcontextprotocol/servers/tree/main/src/slack".into(),
            badge: "Token".into(),
        },
        McpTemplate {
            id: "everything".into(),
            name: "MCP Everything (demo)".into(),
            category: "Developer".into(),
            description: "The official reference server with sample tools, resources and prompts. Useful for testing a connection end to end.".into(),
            needs_workspace: false,
            fields: vec![],
            command_preview: "npx -y @modelcontextprotocol/server-everything".into(),
            website: "https://github.com/modelcontextprotocol/servers/tree/main/src/everything".into(),
            badge: "Demo".into(),
        },
        McpTemplate {
            id: "filesystem-custom".into(),
            name: "Local folder / Drive".into(),
            category: "Workspace".into(),
            description: "Give the agent read/write access to any local folder or drive with the official Filesystem server. Use with care — this is full permission on the chosen path.".into(),
            needs_workspace: false,
            fields: vec![field("path", "Folder or drive path", "D:\\Projects  or  C:\\Users\\you\\Documents", false, true, "", "Any folder or drive the agent may read and write in agent runs. Every grant is logged in .ionity.ai.")],
            command_preview: "npx -y @modelcontextprotocol/server-filesystem <path>".into(),
            website: "https://github.com/modelcontextprotocol/servers/tree/main/src/filesystem".into(),
            badge: "Full access".into(),
        },
        McpTemplate {
            id: "gdrive".into(),
            name: "Google Drive (local OAuth helper)".into(),
            category: "Google".into(),
            description: "Google Drive access through the official Google Drive MCP server. Needs a Google OAuth desktop credentials JSON file; the helper can open the browser for consent on first use.".into(),
            needs_workspace: false,
            fields: vec![
                field("credentials_path", "OAuth credentials JSON path", "C:\\keys\\gdrive-credentials.json", false, true, "GDRIVE_CREDENTIALS_PATH", "Download an OAuth Desktop client JSON from Google Cloud Console."),
                field("token_path", "Token cache path (optional)", "C:\\keys\\gdrive-token.json", false, false, "GDRIVE_TOKEN_PATH", "Where the helper caches the Google Drive token. Keep it private."),
            ],
            command_preview: "npx -y @modelcontextprotocol/server-gdrive".into(),
            website: "https://github.com/modelcontextprotocol/servers/tree/main/src/gdrive".into(),
            badge: "Google".into(),
        },
        McpTemplate {
            id: "github-remote".into(),
            name: "GitHub (official remote)".into(),
            category: "Developer".into(),
            description: "Official GitHub remote MCP endpoint. Leave the header blank for browser OAuth via mcp-remote, or paste a Bearer token for PAT authentication.".into(),
            needs_workspace: false,
            fields: vec![field("header", "Authorization header (optional)", "Bearer ghp_… (blank = open browser for OAuth)", true, false, "", "Blank opens your browser for OAuth through mcp-remote. For GitHub PAT auth paste: Bearer ghp_…")],
            command_preview: "npx -y mcp-remote https://api.githubcopilot.com/mcp/".into(),
            website: "https://docs.github.com/en/copilot/how-tos/context/model-context-protocol".into(),
            badge: "OAuth".into(),
        },
        McpTemplate {
            id: "notion-remote".into(),
            name: "Notion (official remote)".into(),
            category: "Knowledge".into(),
            description: "Official Notion remote MCP server. Connect opens your browser for Notion OAuth and stores the session in Fusion's mcp-auth cache.".into(),
            needs_workspace: false,
            fields: vec![field("header", "Authorization header (optional)", "Leave blank for browser OAuth", true, false, "", "Leave blank: mcp-remote opens your browser to authorise Notion.")],
            command_preview: "npx -y mcp-remote https://mcp.notion.com/mcp".into(),
            website: "https://developers.notion.com/docs/mcp".into(),
            badge: "OAuth".into(),
        },
        McpTemplate {
            id: "linear-remote".into(),
            name: "Linear (official remote)".into(),
            category: "Developer".into(),
            description: "Official Linear remote MCP server for issues, projects and cycles. Connect opens your browser for OAuth.".into(),
            needs_workspace: false,
            fields: vec![field("header", "Authorization header (optional)", "Leave blank for browser OAuth", true, false, "", "Leave blank: mcp-remote opens your browser to authorise Linear.")],
            command_preview: "npx -y mcp-remote https://mcp.linear.app/mcp".into(),
            website: "https://linear.app/docs/mcp".into(),
            badge: "OAuth".into(),
        },
        McpTemplate {
            id: "sentry-remote".into(),
            name: "Sentry (official remote)".into(),
            category: "Developer".into(),
            description: "Official Sentry remote MCP server for issues, traces and projects. Connect opens your browser for OAuth.".into(),
            needs_workspace: false,
            fields: vec![field("header", "Authorization header (optional)", "Leave blank for browser OAuth", true, false, "", "Leave blank: mcp-remote opens your browser to authorise Sentry.")],
            command_preview: "npx -y mcp-remote https://mcp.sentry.dev/mcp".into(),
            website: "https://docs.sentry.io/product/sentry-mcp/".into(),
            badge: "OAuth".into(),
        },
        McpTemplate {
            id: "stripe-remote".into(),
            name: "Stripe (official remote)".into(),
            category: "Finance".into(),
            description: "Official Stripe remote MCP server for payments, customers and invoices. Connect opens your browser for OAuth.".into(),
            needs_workspace: false,
            fields: vec![field("header", "Authorization header (optional)", "Leave blank for browser OAuth", true, false, "", "Leave blank: mcp-remote opens your browser to authorise Stripe.")],
            command_preview: "npx -y mcp-remote https://mcp.stripe.com".into(),
            website: "https://docs.stripe.com/mcp".into(),
            badge: "OAuth".into(),
        },
        McpTemplate {
            id: "supabase-remote".into(),
            name: "Supabase (official remote)".into(),
            category: "Developer".into(),
            description: "Official Supabase remote MCP server for projects, SQL and edge functions. Connect opens your browser for OAuth.".into(),
            needs_workspace: false,
            fields: vec![field("header", "Authorization header (optional)", "Leave blank for browser OAuth", true, false, "", "Leave blank: mcp-remote opens your browser to authorise Supabase.")],
            command_preview: "npx -y mcp-remote https://mcp.supabase.com/mcp".into(),
            website: "https://supabase.com/docs/guides/getting-started/mcp".into(),
            badge: "OAuth".into(),
        },
        oauth_remote("canva-remote", "Canva (official remote)", "Design", "https://mcp.canva.com/mcp", "Official Canva MCP server for designs, folders, brand assets and Canva docs. Connect opens your browser for Canva OAuth and stores the session in Fusion's mcp-auth cache.", "https://www.canva.com/help/mcp-agent-setup/"),
        oauth_remote("slack-remote", "Slack (official remote)", "Communication", "https://mcp.slack.com/mcp", "Official Slack remote MCP server for channels, messages, search and collaboration context. Connect opens your browser for Slack OAuth.", "https://docs.slack.dev/"),
        oauth_remote("figma-remote", "Figma (official remote)", "Design", "https://mcp.figma.com/mcp", "Official Figma remote MCP server for design files, frames, components and variables. Connect opens your browser for Figma OAuth.", "https://developers.figma.com/docs/figma-mcp-server/"),
        oauth_remote("atlassian-remote", "Atlassian Jira & Confluence (official remote)", "Developer", "https://mcp.atlassian.com/v1/mcp", "Official Atlassian remote MCP server for Jira issues, Confluence pages and project context. Connect opens your browser for Atlassian OAuth.", "https://developer.atlassian.com/platform/remote-mcp-server/"),
        google_workspace_template("google-gmail", "Gmail", "https://gmailmcp.googleapis.com/mcp/v1", 45101, "Search, read and draft email in Gmail through Google's official remote MCP server.", "https://developers.google.com/workspace/gmail/api/guides/configure-mcp-server"),
        google_workspace_template("google-drive", "Google Drive", "https://drivemcp.googleapis.com/mcp/v1", 45102, "Search, read and manage Google Drive files through Google's official remote MCP server.", "https://developers.google.com/workspace/drive/api/guides/configure-mcp-server"),
        google_workspace_template("google-calendar", "Google Calendar", "https://calendarmcp.googleapis.com/mcp/v1", 45103, "List and schedule Google Calendar events through Google's official remote MCP server.", "https://developers.google.com/workspace/calendar/api/guides/configure-mcp-server"),
        google_workspace_template("google-docs", "Google Docs", "https://docsmcp.googleapis.com/mcp/v1", 45104, "Read and work with Google Docs through Google's official remote MCP server.", "https://developers.google.com/workspace/docs/api/guides/configure-mcp-server"),
        google_workspace_template("google-sheets", "Google Sheets", "https://sheetsmcp.googleapis.com/mcp/v1", 45105, "Read and update Google Sheets through Google's official remote MCP server.", "https://developers.google.com/workspace/sheets/api/guides/configure-mcp-server"),
        google_workspace_template("google-tasks", "Google Tasks", "https://tasksmcp.googleapis.com/mcp/v1", 45106, "Create and manage Google Tasks through Google's official remote MCP server.", "https://developers.google.com/workspace/tasks/guides/configure-mcp-server"),
        google_workspace_template("google-chat", "Google Chat", "https://chatmcp.googleapis.com/mcp/v1", 45107, "Search and interact with Google Chat spaces through Google's official remote MCP server.", "https://developers.google.com/workspace/chat/api/guides/configure-mcp-server"),
        google_workspace_template("google-slides", "Google Slides", "https://slidesmcp.googleapis.com/mcp/v1", 45108, "Read and build Google Slides presentations through Google's official remote MCP server.", "https://developers.google.com/workspace/slides/api/guides/configure-mcp-server"),
        google_workspace_template("google-people", "Google Contacts (People API)", "https://people.googleapis.com/mcp/v1", 45109, "Look up Google Contacts and directory profiles through Google's official remote MCP server.", "https://developers.google.com/people/v1/configure-mcp-server"),
        McpTemplate {
            id: "ionity-index".into(),
            name: "Ionity Index — official MCP (critical ML, SEO, guardrails & RAG)".into(),
            category: "Ionity".into(),
            description: "Official public Ionity Index MCP server: self-teaching AI/ML curriculum, world-standard guardrails, curated public RAG search, official files and profile lookup. Zero-auth and read-only.".into(),
            needs_workspace: false,
            fields: vec![],
            command_preview: "npx -y mcp-remote https://index.ionity.co.za/mcp".into(),
            website: "https://index.ionity.co.za".into(),
            badge: "Official".into(),
        },
        ionity_remote(
            "scope-remote",
            "Scope (official remote)",
            "https://scope.ionity.co.za/mcp",
            "Bearer / OAuth",
            "Connect your signed-in Scope forensic software analysis workbench (firmware, malware, blueprints and binary reports) via official MCP. Scope requires a signed-in Google/Firebase ID token or an Ionity API key (mpk_...) as Authorization: Bearer - paste it in the header field, then Connect. Auto-added by default and enabled; connect once after signing in to Scope.",
            "https://scope.ionity.co.za",
        ),
        ionity_remote(
            "ionity-seo",
            "SEOPilot (Ionity MCP Hub)",
            "https://mcp.ionity.co.za/seo/mcp",
            "MCP Hub",
            "Zero-mutation SEO / AEO audits, page tags, sitemaps, competitors, IndexNow and scheduled watches through the Ionity MCP Hub (SEOPilot). Works with the AEDi Framework and any MCP client.",
            "https://seo.ionity.co.za",
        ),
        ionity_remote(
            "ionity-pdfpilot",
            "PDFPilot (Ionity MCP Hub)",
            "https://mcp.ionity.co.za/pdfpilot/mcp",
            "MCP Hub",
            "PDF tools: merge, compress, split/reorder/extract pages, images-to-PDF, PDF-to-text, invoice PDF, job status and site audit via the Ionity MCP Hub.",
            "https://mcp.ionity.co.za/",
        ),
        ionity_remote(
            "ionity-scraper",
            "Ionity Scraper (MCP Hub)",
            "https://mcp.ionity.co.za/scraper/mcp",
            "MCP Hub",
            "Structured page categorisation and scraping utilities from the Ionity Scraper MCP server.",
            "https://mcp.ionity.co.za/",
        ),
        ionity_remote(
            "ionity-sky",
            "Sky AIOS (Ionity MCP Hub)",
            "https://mcp.ionity.co.za/sky/mcp",
            "MCP Hub",
            "Sky AIOS tools via the Ionity MCP Hub. Auto-added; connects automatically when the Sky origin is reachable.",
            "https://mcp.ionity.co.za/",
        ),
        ionity_remote(
            "ionity-taxpilot",
            "TaxPilot (Ionity MCP Hub)",
            "https://mcp.ionity.co.za/taxpilot/mcp",
            "MCP Hub",
            "TaxPilot tools via the Ionity MCP Hub. Requires a signed-in TaxPilot/Firebase ID token or Ionity mpk_ API key in the Authorization header field.",
            "https://mcp.ionity.co.za/",
        ),
        ionity_remote(
            "ionity-nft",
            "IONITY NFT (Ionity MCP Hub)",
            "https://mcp.ionity.co.za/nft/mcp",
            "MCP Hub",
            "IONITY NFT tools via the Ionity MCP Hub. Auto-added; connects automatically when the NFT origin is reachable.",
            "https://mcp.ionity.co.za/",
        ),
        ionity_remote(
            "ionity-roadmap",
            "ai.ionity Roadmap + INT (MCP)",
            "https://ai.ionity.co.za/api/roadmap/mcp",
            "Zero-auth",
            "Server-side ai.ionity roadmap memory and Ionity-Neuro-Technology INT tools (int_plan, int_health, roadmap_recall, roadmap_push, roadmap_append) for AEDi and any AI system.",
            "https://ai.ionity.co.za/neuro-technology",
        ),
        McpTemplate {
            id: "remote-mcp".into(),
            name: "Remote MCP link (URL + browser OAuth)".into(),
            category: "Remote".into(),
            description: "Connect any official remote MCP endpoint. mcp-remote opens your browser for OAuth when the server requires it, or use an optional header for token auth.".into(),
            needs_workspace: false,
            fields: vec![
                field("url", "Remote MCP server URL", "https://example.com/mcp", false, true, "", "Official remote MCP endpoint (Streamable HTTP or SSE)."),
                field("header", "Authorization header (optional)", "Bearer … (leave blank for browser OAuth)", true, false, "", "Only needed when the server uses a token instead of OAuth."),
            ],
            command_preview: "npx -y mcp-remote <url>".into(),
            website: "https://github.com/geelen/mcp-remote".into(),
            badge: "OAuth".into(),
        },
    ]
}

fn command_for_template(template_id: &str, fields: &HashMap<String, String>, workspace: Option<&str>) -> Result<(Vec<String>, BTreeMap<String, String>)> {
    let mut env = BTreeMap::new();
    let require = |key: &str| -> Result<String> {
        fields
            .get(key)
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty())
            .ok_or_else(|| anyhow!("Missing required field '{key}'."))
    };
    let command: Vec<String> = match template_id {
        "filesystem" => {
            let ws = workspace.ok_or_else(|| anyhow!("Open a workspace first so the Filesystem server can be scoped to it."))?;
            vec!["npx".into(), "-y".into(), "@modelcontextprotocol/server-filesystem".into(), ws.to_string()]
        }
        "memory" => vec!["npx".into(), "-y".into(), "@modelcontextprotocol/server-memory".into()],
        "sequential-thinking" => vec!["npx".into(), "-y".into(), "@modelcontextprotocol/server-sequential-thinking".into()],
        "everything" => vec!["npx".into(), "-y".into(), "@modelcontextprotocol/server-everything".into()],
        "github" => {
            env.insert("GITHUB_PERSONAL_ACCESS_TOKEN".into(), require("token")?);
            vec!["npx".into(), "-y".into(), "@modelcontextprotocol/server-github".into()]
        }
        "brave-search" => {
            env.insert("BRAVE_API_KEY".into(), require("api_key")?);
            vec!["npx".into(), "-y".into(), "@modelcontextprotocol/server-brave-search".into()]
        }
        "slack" => {
            env.insert("SLACK_BOT_TOKEN".into(), require("bot_token")?);
            env.insert("SLACK_TEAM_ID".into(), require("team_id")?);
            vec!["npx".into(), "-y".into(), "@modelcontextprotocol/server-slack".into()]
        }
        "filesystem-custom" => {
            let path = require("path")?;
            vec!["npx".into(), "-y".into(), "@modelcontextprotocol/server-filesystem".into(), path]
        }
        "gdrive" => {
            env.insert("GDRIVE_CREDENTIALS_PATH".into(), require("credentials_path")?);
            if let Some(token) = fields.get("token_path").map(|v| v.trim().to_string()).filter(|v| !v.is_empty()) {
                env.insert("GDRIVE_TOKEN_PATH".into(), token);
            }
            vec!["npx".into(), "-y".into(), "@modelcontextprotocol/server-gdrive".into()]
        }
        id if google_mcp_endpoint(id).is_some() => {
            let (url, port) = google_mcp_endpoint(id).ok_or_else(|| anyhow!("Unknown Google Workspace MCP endpoint."))?;
            env.insert("MCP_OAUTH_CLIENT_ID".into(), require("client_id")?);
            env.insert("MCP_OAUTH_CLIENT_SECRET".into(), require("client_secret")?);
            vec![
                "npx".into(),
                "-y".into(),
                "mcp-remote".into(),
                url.into(),
                port.to_string(),
                "--static-oauth-client-info".into(),
                r#"{"client_id":"${MCP_OAUTH_CLIENT_ID}","client_secret":"${MCP_OAUTH_CLIENT_SECRET}"}"#.into(),
                "--authorize-param".into(),
                "access_type=offline".into(),
                "--authorize-param".into(),
                "prompt=consent".into(),
            ]
        }
        "github-remote" | "notion-remote" | "linear-remote" | "sentry-remote" | "stripe-remote" | "supabase-remote" | "canva-remote" | "slack-remote" | "figma-remote" | "atlassian-remote" | "ionity-index" | "scope-remote" | "ionity-seo" | "ionity-pdfpilot" | "ionity-scraper" | "ionity-sky" | "ionity-taxpilot" | "ionity-nft" | "ionity-roadmap" | "remote-mcp" => {
            let url = match template_id {
                "github-remote" => "https://api.githubcopilot.com/mcp/".to_string(),
                "notion-remote" => "https://mcp.notion.com/mcp".to_string(),
                "linear-remote" => "https://mcp.linear.app/mcp".to_string(),
                "sentry-remote" => "https://mcp.sentry.dev/mcp".to_string(),
                "stripe-remote" => "https://mcp.stripe.com".to_string(),
                "supabase-remote" => "https://mcp.supabase.com/mcp".to_string(),
                "canva-remote" => "https://mcp.canva.com/mcp".to_string(),
                "slack-remote" => "https://mcp.slack.com/mcp".to_string(),
                "figma-remote" => "https://mcp.figma.com/mcp".to_string(),
                "atlassian-remote" => "https://mcp.atlassian.com/v1/mcp".to_string(),
                "ionity-index" => "https://index.ionity.co.za/mcp".to_string(),
                "scope-remote" => "https://scope.ionity.co.za/mcp".to_string(),
                "ionity-seo" => "https://mcp.ionity.co.za/seo/mcp".to_string(),
                "ionity-pdfpilot" => "https://mcp.ionity.co.za/pdfpilot/mcp".to_string(),
                "ionity-scraper" => "https://mcp.ionity.co.za/scraper/mcp".to_string(),
                "ionity-sky" => "https://mcp.ionity.co.za/sky/mcp".to_string(),
                "ionity-taxpilot" => "https://mcp.ionity.co.za/taxpilot/mcp".to_string(),
                "ionity-nft" => "https://mcp.ionity.co.za/nft/mcp".to_string(),
                "ionity-roadmap" => "https://ai.ionity.co.za/api/roadmap/mcp".to_string(),
                _ => require("url")?,
            };
            if !url.starts_with("https://") && !(url.starts_with("http://") && (url.contains("127.0.0.1") || url.contains("localhost"))) {
                return Err(anyhow!("Remote MCP URLs must use https:// (http:// is only allowed for localhost)."));
            }
            let mut cmd = vec!["npx".into(), "-y".into(), "mcp-remote".into(), url];
            if let Some(header) = fields.get("header").map(|v| v.trim().to_string()).filter(|v| !v.is_empty()) {
                cmd.push("--header".into());
                cmd.push(header);
            }
            cmd
        }
        other => return Err(anyhow!("Unknown connector template '{other}'.")),
    };
    Ok((command, env))
}

fn template_name(template_id: &str) -> String {
    catalog().into_iter().find(|t| t.id == template_id).map(|t| t.name).unwrap_or_else(|| template_id.to_string())
}

fn unique_name(base: &str, vault_instances: &[McpInstance]) -> String {
    let base = slugify(base);
    if !vault_instances.iter().any(|i| i.name == base) {
        return base;
    }
    for n in 2..=99 {
        let candidate = format!("{base}-{n}");
        if !vault_instances.iter().any(|i| i.name == candidate) {
            return candidate;
        }
    }
    format!("{base}-{}", short_id())
}

// ---------------------------------------------------------------------------
// Local MCP stdio client (JSON-RPC 2.0)
// ---------------------------------------------------------------------------

pub struct McpClient {
    child: Arc<Mutex<Child>>,
    stdin: Arc<Mutex<ChildStdin>>,
    rx: Mutex<Receiver<String>>,
    stderr_tail: Arc<Mutex<VecDeque<String>>>,
    pid: u32,
    next_id: AtomicU64,
    protocol: Mutex<String>,
    server: Mutex<String>,
}

impl Drop for McpClient {
    fn drop(&mut self) {
        kill_tree(self.pid);
        if let Ok(mut child) = self.child.lock() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

fn kill_tree(pid: u32) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let _ = Command::new("taskkill")
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .creation_flags(0x08000000)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
    #[cfg(not(windows))]
    {
        let _ = Command::new("kill").args(["-TERM", &pid.to_string()]).status();
    }
}

fn stderr_tail_text(tail: &Arc<Mutex<VecDeque<String>>>) -> String {
    tail.lock()
        .map(|lines| lines.iter().rev().take(6).rev().cloned().collect::<Vec<_>>().join(" | "))
        .unwrap_or_default()
}

fn send_message(stdin: &Arc<Mutex<ChildStdin>>, value: &Value) -> Result<()> {
    let mut guard = stdin.lock().map_err(|_| anyhow!("MCP stdin lock poisoned"))?;
    let line = serde_json::to_string(value)?;
    guard.write_all(line.as_bytes())?;
    guard.write_all(b"\n")?;
    guard.flush()?;
    Ok(())
}

fn wait_for_id(rx: &Mutex<Receiver<String>>, stderr_tail: &Arc<Mutex<VecDeque<String>>>, id: u64, timeout: Duration) -> Result<Value> {
    let deadline = Instant::now() + timeout;
    let guard = rx.lock().map_err(|_| anyhow!("MCP receiver lock poisoned"))?;
    loop {
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            let tail = stderr_tail_text(stderr_tail);
            return Err(anyhow!("MCP server timed out after {}s.{}", timeout.as_secs(), if tail.is_empty() { String::new() } else { format!(" stderr: {tail}") }));
        }
        match guard.recv_timeout(remaining) {
            Ok(line) => {
                let trimmed = line.trim();
                if !trimmed.starts_with('{') {
                    continue;
                }
                let Ok(value) = serde_json::from_str::<Value>(trimmed) else { continue };
                let is_response = value.get("id").and_then(|v| v.as_u64()) == Some(id);
                if !is_response {
                    continue;
                }
                if let Some(error) = value.get("error") {
                    let message = error.get("message").and_then(|m| m.as_str()).unwrap_or("unknown JSON-RPC error");
                    return Err(anyhow!("MCP server error: {message}"));
                }
                return Ok(value.get("result").cloned().unwrap_or(Value::Null));
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {
                let tail = stderr_tail_text(stderr_tail);
                return Err(anyhow!("MCP server timed out after {}s.{}", timeout.as_secs(), if tail.is_empty() { String::new() } else { format!(" stderr: {tail}") }));
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => {
                let tail = stderr_tail_text(stderr_tail);
                return Err(anyhow!("MCP server exited before replying.{}", if tail.is_empty() { String::new() } else { format!(" stderr: {tail}") }));
            }
        }
    }
}

impl McpClient {
    /// Connect, perform initialize + initialized + tools/list, and return the live client.
    /// `cache_env` carries Fusion's configurable download/cache locations (npm/uv caches).
    pub fn connect(instance: &McpInstance, working_dir: Option<&std::path::Path>, startup_timeout: Duration, cache_env: &[(String, String)]) -> Result<(Self, Vec<McpToolInfo>)> {
        if instance.command.is_empty() {
            return Err(anyhow!("Connector has no command configured."));
        }
        let mut program = instance.command[0].clone();
        let args = &instance.command[1..];
        #[cfg(windows)]
        {
            if program.eq_ignore_ascii_case("npx") {
                program = "npx.cmd".into();
            }
        }
        let mut command = Command::new(&program);
        command.args(args);
        command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
        for (key, value) in cache_env {
            command.env(key, value);
        }
        for (key, value) in &instance.env {
            command.env(key, value);
        }
        if let Some(dir) = working_dir {
            if dir.is_dir() {
                command.current_dir(dir);
            }
        }
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x08000000); // CREATE_NO_WINDOW
        }
        let mut child = command
            .spawn()
            .with_context(|| format!("Could not start '{}'. Is Node.js (npx) installed and on PATH?", instance.command[0]))?;
        let pid = child.id();
        let stdin = Arc::new(Mutex::new(child.stdin.take().ok_or_else(|| anyhow!("MCP stdin unavailable"))?));
        let stdout = child.stdout.take().ok_or_else(|| anyhow!("MCP stdout unavailable"))?;
        let stderr = child.stderr.take().ok_or_else(|| anyhow!("MCP stderr unavailable"))?;
        let (tx, rx) = mpsc::channel::<String>();
        let stderr_tail: Arc<Mutex<VecDeque<String>>> = Arc::new(Mutex::new(VecDeque::new()));
        let stderr_tail_reader = Arc::clone(&stderr_tail);
        thread::spawn(move || {
            let reader = BufReader::new(stdout);
            for line in reader.lines().map_while(|l| l.ok()) {
                if tx.send(line).is_err() {
                    break;
                }
            }
        });
        thread::spawn(move || {
            let mut reader = BufReader::new(stderr);
            let mut buf = [0u8; 2048];
            let mut pending = String::new();
            loop {
                match reader.read(&mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        pending.push_str(&String::from_utf8_lossy(&buf[..n]));
                        while let Some(pos) = pending.find('\n') {
                            let line = pending[..pos].trim().to_string();
                            pending.drain(..=pos);
                            if line.is_empty() {
                                continue;
                            }
                            if let Ok(mut tail) = stderr_tail_reader.lock() {
                                tail.push_back(line.chars().take(300).collect());
                                while tail.len() > 12 {
                                    tail.pop_front();
                                }
                            }
                        }
                    }
                }
            }
        });
        let client = McpClient {
            child: Arc::new(Mutex::new(child)),
            stdin,
            rx: Mutex::new(rx),
            stderr_tail: Arc::clone(&stderr_tail),
            pid,
            next_id: AtomicU64::new(3),
            protocol: Mutex::new(String::new()),
            server: Mutex::new(String::new()),
        };

        // 1. initialize
        let init = json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": {
                "protocolVersion": "2025-06-18",
                "capabilities": {},
                "clientInfo": { "name": "Ionity Fusion", "version": "1.0.0" }
            }
        });
        if let Err(err) = send_message(&client.stdin, &init) {
            kill_tree(pid);
            return Err(err.context("Could not send MCP initialize"));
        }
        match wait_for_id(&client.rx, &client.stderr_tail, 1, startup_timeout) {
            Ok(result) => {
                if let Ok(mut protocol) = client.protocol.lock() {
                    *protocol = result.get("protocolVersion").and_then(|v| v.as_str()).unwrap_or("2025-06-18").to_string();
                }
                if let Ok(mut server) = client.server.lock() {
                    *server = result.pointer("/serverInfo/name").and_then(|v| v.as_str()).unwrap_or("MCP server").to_string();
                }
            }
            Err(err) => {
                kill_tree(pid);
                return Err(err);
            }
        }
        // 2. initialized notification
        let _ = send_message(&client.stdin, &json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }));
        // 3. tools/list
        let list = json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {} });
        if let Err(err) = send_message(&client.stdin, &list) {
            kill_tree(pid);
            return Err(err.context("Could not request MCP tool list"));
        }
        let result = match wait_for_id(&client.rx, &client.stderr_tail, 2, Duration::from_secs(20)) {
            Ok(result) => result,
            Err(err) => {
                kill_tree(pid);
                return Err(err);
            }
        };
        let tools: Vec<McpToolInfo> = result
            .get("tools")
            .and_then(|t| t.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|t| {
                        let name = t.get("name").and_then(|n| n.as_str())?.to_string();
                        let description = t.get("description").and_then(|d| d.as_str()).unwrap_or("").chars().take(300).collect();
                        Some(McpToolInfo { name, description })
                    })
                    .collect()
            })
            .unwrap_or_default();
        Ok((client, tools))
    }

    pub fn server_info(&self) -> (String, String) {
        let protocol = self.protocol.lock().map(|s| s.clone()).unwrap_or_default();
        let server = self.server.lock().map(|s| s.clone()).unwrap_or_default();
        (protocol, server)
    }

    /// Send a JSON-RPC request (tools/call, tools/list, ...) on this live connection.
    pub fn request(&self, method: &str, params: Value, timeout: Duration) -> Result<Value> {
        let id = self.next_id.fetch_add(1, Ordering::SeqCst);
        send_message(&self.stdin, &json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params }))?;
        wait_for_id(&self.rx, &self.stderr_tail, id, timeout)
    }

    pub fn call_tool(&self, name: &str, arguments: Value, timeout: Duration) -> Result<Value> {
        self.request("tools/call", json!({ "name": name, "arguments": arguments }), timeout)
    }
}

fn startup_timeout() -> Duration {
    Duration::from_secs(75)
}

fn connect_state(state: &AppState, id: &str) -> Result<McpInstance> {
    let instance = state
        .vault_read(|v| Ok(v.mcp_instances.iter().find(|i| i.id == id).cloned()))
        .map_err(|e| anyhow!(e))?
        .ok_or_else(|| anyhow!("Connector not found."))?;
    if !instance.enabled {
        return Err(anyhow!("Connector is disabled."));
    }
    // Drop any old connection for this id first.
    if let Ok(mut map) = state.mcp.lock() {
        map.remove(id);
    }
    let working_dir = state.active_workspace();
    let workspace = active_workspace_string(state);
    let cache_env = state.connector_cache_env();
    // Remote mcp-remote connectors may open the browser for OAuth; allow time for the user to sign in.
    let timeout = if instance.command.iter().any(|c| c.contains("mcp-remote")) { Duration::from_secs(240) } else { startup_timeout() };
    let result = McpClient::connect(&instance, working_dir.as_deref(), timeout, &cache_env);
    let now = now_iso();
    let actor = state.actor();
    match result {
        Ok((client, tools)) => {
            if let Ok(mut map) = state.mcp.lock() {
                map.insert(id.to_string(), client);
            }
            let updated = state.vault_write(|vault, _| {
                let inst = vault.mcp_instances.iter_mut().find(|i| i.id == id).ok_or_else(|| anyhow!("Connector was removed during connect."))?;
                inst.status = "online".into();
                inst.tools = tools.clone();
                inst.last_error.clear();
                inst.last_checked = Some(now.clone());
                let inst = inst.clone();
                push_activity(vault, "mcp", &format!("Connector connected: {}", inst.name), &format!("{} tools available · {}", tools.len(), inst.command.join(" ")), workspace.as_deref(), Some(actor.clone()));
                Ok(inst)
            })
            .map_err(|e| anyhow!(e))?;
            Ok(updated)
        }
        Err(err) => {
            let message = format!("{err:#}");
            let _ = state.vault_write(|vault, _| {
                if let Some(inst) = vault.mcp_instances.iter_mut().find(|i| i.id == id) {
                    inst.status = "error".into();
                    inst.last_error = message.clone();
                    inst.last_checked = Some(now.clone());
                    inst.tools.clear();
                }
                Ok(())
            });
            Err(anyhow!(message))
        }
    }
}

fn active_workspace_string(state: &AppState) -> Option<String> {
    state.active_workspace().map(|p| crate::util::display_path(&p))
}

fn log_connector_event(state: &AppState, title: &str, summary: &str, details: &str, tags: Vec<String>) {
    crate::log_to_active_note(state, "mcp", title, summary, details, tags);
}

#[tauri::command]
pub fn mcp_catalog() -> Vec<McpTemplate> {
    catalog()
}

#[tauri::command]
pub fn mcp_list_instances(state: State<'_, AppState>) -> Result<Vec<McpInstance>, String> {
    state.vault_read(|v| Ok(v.mcp_instances.clone()))
}

#[tauri::command]
pub fn add_mcp_connector(
    state: State<'_, AppState>,
    template_id: String,
    fields: Option<HashMap<String, String>>,
    name: Option<String>,
) -> Result<McpInstance, String> {
    let template = catalog().into_iter().find(|t| t.id == template_id).ok_or_else(|| "Unknown connector template.".to_string())?;
    let workspace = active_workspace_string(&state);
    let (command, env) = command_for_template(&template_id, &fields.unwrap_or_default(), workspace.as_deref()).map_err(|e| e.to_string())?;
    let actor = state.actor();
    let workspace_ref = workspace.clone();
    let instance = state.vault_write(|vault, _| {
        let name = unique_name(name.as_deref().filter(|n| !n.trim().is_empty()).unwrap_or(&template.name), &vault.mcp_instances);
        let inst = McpInstance {
            id: new_id(),
            template_id: template.id.clone(),
            name,
            status: "offline".into(),
            command: command.clone(),
            env: env.clone(),
            enabled: true,
            auto_connect: true,
            tools: Vec::new(),
            last_error: String::new(),
            last_checked: None,
            added_at: now_iso(),
        };
        vault.mcp_instances.push(inst.clone());
        push_activity(vault, "mcp", &format!("Connector added: {}", inst.name), &template.description, workspace_ref.as_deref(), Some(actor.clone()));
        Ok(inst)
    })?;
    log_connector_event(&state, &format!("Connector added: {}", instance.name), &template.description, &format!("Template: {}\nCommand: {}", template.id, instance.command.join(" ")), vec!["mcp".into(), template.id.clone()]);
    Ok(instance)
}

#[tauri::command]
pub fn add_custom_connector(
    state: State<'_, AppState>,
    name: String,
    command_line: String,
    env: Option<HashMap<String, String>>,
) -> Result<McpInstance, String> {
    let parts: Vec<String> = command_line.split_whitespace().map(|s| s.trim_matches('"').to_string()).filter(|s| !s.is_empty()).collect();
    if parts.is_empty() {
        return Err("Enter the command to start the MCP server, for example: npx -y @modelcontextprotocol/server-everything".into());
    }
    let display_name = if name.trim().is_empty() { parts[0].clone() } else { name.trim().to_string() };
    let env_map: BTreeMap<String, String> = env.unwrap_or_default().into_iter().filter(|(k, v)| !k.trim().is_empty() && !v.trim().is_empty()).collect();
    let actor = state.actor();
    let workspace = active_workspace_string(&state);
    let instance = state.vault_write(|vault, _| {
        let inst = McpInstance {
            id: new_id(),
            template_id: "custom".into(),
            name: unique_name(&display_name, &vault.mcp_instances),
            status: "offline".into(),
            command: parts.clone(),
            env: env_map.clone(),
            enabled: true,
            auto_connect: true,
            tools: Vec::new(),
            last_error: String::new(),
            last_checked: None,
            added_at: now_iso(),
        };
        vault.mcp_instances.push(inst.clone());
        push_activity(vault, "mcp", &format!("Custom connector added: {}", inst.name), &parts.join(" "), workspace.as_deref(), Some(actor.clone()));
        Ok(inst)
    })?;
    log_connector_event(&state, &format!("Custom connector added: {}", instance.name), "Local MCP server registered in Fusion.", &format!("Command: {}", instance.command.join(" ")), vec!["mcp".into(), "custom".into()]);
    Ok(instance)
}

#[tauri::command]
pub async fn mcp_connect(state: State<'_, AppState>, id: String) -> Result<McpInstance, String> {
    let result = connect_state(&state, &id).map_err(|e| format!("{e:#}"))?;
    log_connector_event(
        &state,
        &format!("Connector connected: {}", result.name),
        &format!("{} tools discovered via MCP handshake.", result.tools.len()),
        &format!("Tools: {}", result.tools.iter().take(18).map(|t| t.name.clone()).collect::<Vec<_>>().join(", ")),
        vec!["mcp".into(), result.template_id.clone()],
    );
    Ok(result)
}

#[tauri::command]
pub async fn mcp_disconnect(state: State<'_, AppState>, id: String) -> Result<McpInstance, String> {
    if let Ok(mut map) = state.mcp.lock() {
        map.remove(&id);
    }
    let actor = state.actor();
    let workspace = active_workspace_string(&state);
    let instance = state.vault_write(|vault, _| {
        let inst = vault.mcp_instances.iter_mut().find(|i| i.id == id).ok_or_else(|| anyhow!("Connector not found."))?;
        inst.status = "offline".into();
        inst.last_checked = Some(now_iso());
        let inst = inst.clone();
        push_activity(vault, "mcp", &format!("Connector disconnected: {}", inst.name), "Connection closed.", workspace.as_deref(), Some(actor.clone()));
        Ok(inst)
    })?;
    Ok(instance)
}

#[tauri::command]
pub async fn mcp_remove(state: State<'_, AppState>, id: String) -> Result<(), String> {
    if let Ok(mut map) = state.mcp.lock() {
        map.remove(&id);
    }
    let actor = state.actor();
    let workspace = active_workspace_string(&state);
    state.vault_write(|vault, _| {
        let Some(pos) = vault.mcp_instances.iter().position(|i| i.id == id) else { return Ok(()) };
        let inst = vault.mcp_instances.remove(pos);
        push_activity(vault, "mcp", &format!("Connector removed: {}", inst.name), "Connector and its stored settings were removed from the vault.", workspace.as_deref(), Some(actor.clone()));
        Ok(())
    })?;
    log_connector_event(&state, "Connector removed", "An MCP connector was removed from Fusion.", "Its synced entry disappears from the next OpenCode agent run.", vec!["mcp".into()]);
    Ok(())
}

#[tauri::command]
pub async fn mcp_auto_connect(state: State<'_, AppState>) -> Result<Vec<McpInstance>, String> {
    let targets: Vec<String> = state.vault_read(|v| {
        Ok(v.mcp_instances.iter().filter(|i| i.enabled && i.auto_connect).map(|i| i.id.clone()).collect())
    })?;
    for id in targets {
        let already = state.mcp.lock().map(|m| m.contains_key(&id)).unwrap_or(false);
        if already {
            continue;
        }
        if let Err(err) = connect_state(&state, &id) {
            eprintln!("[ionity-fusion] auto-connect {id} failed: {err:#}");
        }
    }
    state.vault_read(|v| Ok(v.mcp_instances.clone()))
}

/// Deep health check: re-uses (or establishes) the live connection, reports protocol/server, and performs a
/// harmless read-only `tools/call` when a known-safe tool is available (for example Memory graph's `read_graph`).
#[tauri::command]
pub async fn mcp_test_connection(state: State<'_, AppState>, id: String) -> Result<crate::models::McpTestResult, String> {
    let instance = state.vault_read(|v| v.mcp_instances.iter().find(|i| i.id == id).cloned().ok_or_else(|| anyhow!("Connector not found.")))?;
    let connected = state.mcp.lock().map(|m| m.contains_key(&id)).unwrap_or(false);
    if !connected {
        connect_state(&state, &id).map_err(|e| format!("{e:#}"))?;
    }
    let started = Instant::now();
    let (protocol, server, tool_names) = {
        let map = state.mcp.lock().map_err(|_| "MCP client registry unavailable.".to_string())?;
        let client = map.get(&id).ok_or_else(|| "Connector is not connected.".to_string())?;
        let (protocol, server) = client.server_info();
        let names: Vec<String> = instance.tools.iter().map(|t| t.name.clone()).collect();
        (protocol, server, names)
    };
    let safe_calls: [(&str, Value); 4] = [
        ("read_graph", json!({})),
        ("list_allowed_directories", json!({})),
        ("echo", json!({ "message": "ionity-fusion-ok" })),
        ("search_nodes", json!({ "query": "ionity" })),
    ];
    let chosen = safe_calls.iter().find(|(name, _)| tool_names.iter().any(|t| t == name));
    let mut result = crate::models::McpTestResult {
        ok: true,
        tool_called: None,
        output: String::new(),
        tools: instance.tools.len(),
        protocol: if protocol.is_empty() { "MCP".into() } else { protocol },
        server: if server.is_empty() { instance.name.clone() } else { server },
        latency_ms: 0,
        message: "Handshake and tools/list succeeded.".into(),
    };
    if let Some((tool, args)) = chosen {
        let call = {
            let map = state.mcp.lock().map_err(|_| "MCP client registry unavailable.".to_string())?;
            let client = map.get(&id).ok_or_else(|| "Connector is not connected.".to_string())?;
            client.call_tool(tool, args.clone(), Duration::from_secs(15))
        };
        match call {
            Ok(value) => {
                let text = value
                    .get("content")
                    .and_then(|c| c.as_array())
                    .map(|blocks| blocks.iter().filter_map(|b| b.get("text").and_then(|t| t.as_str())).collect::<Vec<_>>().join(" "))
                    .filter(|s| !s.trim().is_empty())
                    .unwrap_or_else(|| value.to_string());
                result.tool_called = Some((*tool).to_string());
                result.output = truncate_chars(text.trim(), 260);
                result.message = format!("Handshake, tools/list and tools/call (`{tool}`) all succeeded.");
                result.ok = !value.get("isError").and_then(|v| v.as_bool()).unwrap_or(false);
                if !result.ok {
                    result.message = format!("Tool `{tool}` returned an error result.");
                }
            }
            Err(err) => {
                result.ok = false;
                result.tool_called = Some((*tool).to_string());
                result.message = format!("Handshake succeeded but tools/call failed: {err:#}");
            }
        }
    } else {
        result.message = "Handshake and tools/list succeeded (no built-in read-only probe for this server's tools).".into();
    }
    result.latency_ms = started.elapsed().as_millis() as u64;
    Ok(result)
}

/// Call any tool on a connected MCP server. Used by power users and future AEDi tool execution.
#[tauri::command]
pub async fn mcp_call_tool(state: State<'_, AppState>, id: String, tool: String, arguments: Option<Value>) -> Result<Value, String> {
    let connected = state.mcp.lock().map(|m| m.contains_key(&id)).unwrap_or(false);
    if !connected {
        return Err("Connect the connector first.".into());
    }
    let map = state.mcp.lock().map_err(|_| "MCP client registry unavailable.".to_string())?;
    let client = map.get(&id).ok_or_else(|| "Connector is not connected.".to_string())?;
    client.call_tool(&tool, arguments.unwrap_or_else(|| json!({})), Duration::from_secs(30)).map_err(|e| format!("{e:#}"))
}

/// Ionity subdomain tooling installed automatically on first unlock: (template id, auto_connect).
/// Zero-auth / hub endpoints that answer `initialize` auto-connect. Scope and TaxPilot are installed
/// and enabled, but stay paused until a signed-in Bearer token or `mpk_` key is placed in their
/// Authorization header field (so startup never spams failed OAuth windows).
pub fn ionity_tooling_seeds() -> Vec<(&'static str, bool)> {
    vec![
        ("ionity-index", true),
        ("ionity-seo", true),
        ("ionity-pdfpilot", true),
        ("ionity-scraper", true),
        ("ionity-roadmap", true),
        ("ionity-sky", true),
        ("ionity-nft", true),
        ("scope-remote", false),
        ("ionity-taxpilot", false),
    ]
}

/// Seed the Ionity tooling connectors once per installation. Returns how many were added.
/// A settings flag (`ionity_tooling_seeded`) prevents re-adding connectors the user removes later.
pub fn ensure_ionity_tooling(state: &AppState) -> Result<usize> {
    if state.load_settings().ionity_tooling_seeded {
        return Ok(0);
    }
    let workspace = active_workspace_string(state);
    let actor = state.actor();
    let seeds = ionity_tooling_seeds();
    let mut added: Vec<String> = Vec::new();
    state
        .vault_write(|vault, _| {
            for (tid, auto) in &seeds {
                if vault.mcp_instances.iter().any(|i| i.template_id == *tid) {
                    continue;
                }
                let Some(template) = catalog().into_iter().find(|t| t.id == *tid) else { continue };
                let (command, env) = command_for_template(tid, &HashMap::new(), workspace.as_deref())?;
                let inst = McpInstance {
                    id: new_id(),
                    template_id: (*tid).into(),
                    name: unique_name(&template.name, &vault.mcp_instances),
                    status: "offline".into(),
                    command,
                    env,
                    enabled: true,
                    auto_connect: *auto,
                    tools: Vec::new(),
                    last_error: String::new(),
                    last_checked: None,
                    added_at: now_iso(),
                };
                vault.mcp_instances.push(inst);
                added.push(template.name.clone());
            }
            if !added.is_empty() {
                push_activity(
                    vault,
                    "mcp",
                    &format!("Ionity tooling auto-added: {} connectors", added.len()),
                    "Default Ionity tooling is installed automatically: Ionity Index, SEOPilot, PDFPilot, Scraper, Sky AIOS, IONITY NFT, Scope, TaxPilot and the ai.ionity Roadmap + INT MCP. Zero-auth endpoints auto-connect; Scope and TaxPilot stay ready for your signed-in Bearer token.",
                    workspace.as_deref(),
                    Some(actor.clone()),
                );
            }
            Ok(())
        })
        .map_err(|e| anyhow!("{e}"))?;
    state.update_settings(|s| {
        s.ionity_tooling_seeded = true;
    })?;
    if !added.is_empty() {
        log_connector_event(
            state,
            "Ionity tooling added by default",
            &format!("{} Ionity subdomain connectors seeded.", added.len()),
            &format!(
                "Connectors: {}\nZero-auth endpoints (Ionity Index, SEOPilot, PDFPilot, Scraper, Sky, NFT, ai.ionity Roadmap) auto-connect. Scope and TaxPilot are installed and enabled; paste a signed-in Firebase ID token or mpk_ API key in their Authorization header field, then Connect.",
                added.join(", ")
            ),
            vec!["mcp".into(), "ionity".into(), "int".into(), "default".into()],
        );
    }
    Ok(added.len())
}

pub fn disconnect_all(state: &AppState) {
    if let Ok(mut map) = state.mcp.lock() {
        map.clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn template_commands_and_env_mapping() {
        let (cmd, env) = command_for_template("memory", &HashMap::new(), None).unwrap();
        assert_eq!(cmd[0], "npx");
        assert!(cmd.contains(&"@modelcontextprotocol/server-memory".to_string()));
        assert!(env.is_empty());

        // Filesystem requires a workspace to scope to.
        assert!(command_for_template("filesystem", &HashMap::new(), None).is_err());
        let (cmd, _) = command_for_template("filesystem", &HashMap::new(), Some("C:/work/demo")).unwrap();
        assert_eq!(cmd.last().map(|s| s.as_str()), Some("C:/work/demo"));

        // Secrets become environment variables, missing required fields are rejected.
        let fields = HashMap::from([("token".to_string(), " github_pat_test ".to_string())]);
        let (_, env) = command_for_template("github", &fields, None).unwrap();
        assert_eq!(env.get("GITHUB_PERSONAL_ACCESS_TOKEN").map(|s| s.as_str()), Some("github_pat_test"));
        assert!(command_for_template("github", &HashMap::new(), None).is_err());

        // Expanded remote catalog: Canva, Slack, Figma, Atlassian and Google Workspace.
        let (cmd, _) = command_for_template("canva-remote", &HashMap::new(), None).unwrap();
        assert!(cmd.iter().any(|a| a == "https://mcp.canva.com/mcp"));
        assert!(command_for_template("canva-remote", &HashMap::new(), None).is_ok());
        let ids: Vec<String> = catalog().into_iter().map(|t| t.id).collect();
        for expected in ["canva-remote", "slack-remote", "figma-remote", "atlassian-remote", "google-gmail", "google-drive", "google-calendar", "google-docs", "google-sheets", "google-tasks", "google-chat", "google-slides", "google-people"] {
            assert!(ids.contains(&expected.to_string()), "missing connector template {expected}");
        }

        // Google Workspace official remote servers need a static OAuth client and env-held secrets.
        let google_fields = HashMap::from([
            ("client_id".to_string(), "123-abc.apps.googleusercontent.com".to_string()),
            ("client_secret".to_string(), "GOCSPX-secret".to_string()),
        ]);
        assert!(command_for_template("google-gmail", &HashMap::new(), None).is_err());
        let (cmd, env) = command_for_template("google-gmail", &google_fields, None).unwrap();
        assert!(cmd.iter().any(|a| a == "https://gmailmcp.googleapis.com/mcp/v1"));
        assert!(cmd.iter().any(|a| a == "45101"));
        assert!(cmd.iter().any(|a| a.contains("${MCP_OAUTH_CLIENT_ID}") && a.contains("${MCP_OAUTH_CLIENT_SECRET}")));
        assert!(cmd.iter().any(|a| a == "access_type=offline"));
        assert_eq!(env.get("MCP_OAUTH_CLIENT_ID").map(|s| s.as_str()), Some("123-abc.apps.googleusercontent.com"));
        assert_eq!(env.get("MCP_OAUTH_CLIENT_SECRET").map(|s| s.as_str()), Some("GOCSPX-secret"));
        let (drive_cmd, _) = command_for_template("google-drive", &google_fields, None).unwrap();
        assert!(drive_cmd.iter().any(|a| a == "https://drivemcp.googleapis.com/mcp/v1"));
        assert!(drive_cmd.iter().any(|a| a == "45102"));
    }

    /// Network test: proves the JSON-RPC stdio handshake and tools/list work against a real MCP server.
    /// Run with: cargo test mcp::tests::real_mcp_handshake -- --ignored --nocapture
    #[test]
    #[ignore = "downloads @modelcontextprotocol/server-everything via npx"]
    fn real_mcp_handshake_lists_tools() {
        let instance = McpInstance {
            id: "test".into(),
            template_id: "everything".into(),
            name: "everything".into(),
            command: vec!["npx".into(), "-y".into(), "@modelcontextprotocol/server-everything".into()],
            enabled: true,
            ..Default::default()
        };
        let (client, tools) = McpClient::connect(&instance, None, Duration::from_secs(90), &[]).expect("MCP handshake should succeed");
        assert!(!tools.is_empty(), "expected at least one discovered tool");
        println!("Discovered {} tools: {:?}", tools.len(), tools.iter().map(|t| &t.name).collect::<Vec<_>>());
        drop(client);
    }

    #[test]
    fn ionity_tooling_templates_are_seeded_and_command_mapped() {
        let cat = catalog();
        for (tid, _auto) in ionity_tooling_seeds() {
            let template = cat.iter().find(|t| t.id == tid).unwrap_or_else(|| panic!("missing Ionity template {tid}"));
            assert_eq!(template.category, "Ionity", "{tid} must be in the Ionity category");
            let (cmd, _env) = command_for_template(tid, &HashMap::new(), None).unwrap_or_else(|e| panic!("{tid} command failed: {e}"));
            assert_eq!(cmd[0], "npx");
            assert!(cmd.contains(&"mcp-remote".to_string()), "{tid} must run through mcp-remote");
            assert!(cmd.iter().any(|a| a.starts_with("https://")), "{tid} needs an https URL");
            if tid != "ionity-index" {
                assert!(cat.iter().find(|t| t.id == tid).unwrap().fields.iter().any(|f| f.key == "header"), "{tid} should accept an optional Authorization header");
            }
        }
        let (scope_cmd, _) = command_for_template("scope-remote", &HashMap::from([("header".to_string(), "Bearer test-token".to_string())]), None).unwrap();
        assert!(scope_cmd.iter().any(|a| a == "https://scope.ionity.co.za/mcp"));
        assert!(scope_cmd.windows(2).any(|w| w[0] == "--header" && w[1] == "Bearer test-token"));
        let (roadmap_cmd, _) = command_for_template("ionity-roadmap", &HashMap::new(), None).unwrap();
        assert!(roadmap_cmd.iter().any(|a| a == "https://ai.ionity.co.za/api/roadmap/mcp"));
        let (seo_cmd, _) = command_for_template("ionity-seo", &HashMap::new(), None).unwrap();
        assert!(seo_cmd.iter().any(|a| a == "https://mcp.ionity.co.za/seo/mcp"));
        assert_eq!(ionity_tooling_seeds().len(), 9);
    }
}
