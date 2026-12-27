use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

pub const APP_VERSION: &str = "1.0.0";
pub const LEGAL_VERSION: &str = "IF-LEGAL-2026.1";
pub const NOTE_SCHEMA: &str = "ionity.ai/1.0";
pub const VAULT_VERSION: u32 = 1;

// ---------------------------------------------------------------------------
// Device, client and geolocation metadata
// ---------------------------------------------------------------------------

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct GeoInfo {
    /// not_requested | ok | error | disabled
    pub status: String,
    pub city: String,
    pub region: String,
    pub country: String,
    pub country_code: String,
    pub latitude: Option<f64>,
    pub longitude: Option<f64>,
    pub timezone: String,
    pub source: String,
    pub updated_at: String,
    pub message: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct DeviceInfo {
    pub client_id: String,
    pub device_id: String,
    pub hostname: String,
    pub username: String,
    pub os: String,
    pub locale: String,
    pub timezone: String,
    pub first_seen: String,
    pub last_seen: String,
    pub geo: Option<GeoInfo>,
}

/// Actor snapshot stored with each log entry and activity record.
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct Actor {
    pub client_id: String,
    pub device_id: String,
    pub hostname: String,
    pub username: String,
    pub locale: String,
    pub timezone: String,
    pub geo: Option<GeoActor>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct GeoActor {
    pub city: String,
    pub region: String,
    pub country: String,
    pub country_code: String,
    pub latitude: Option<f64>,
    pub longitude: Option<f64>,
    pub source: String,
}

// ---------------------------------------------------------------------------
// Settings (plaintext, non-secret preferences)
// ---------------------------------------------------------------------------

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(default)]
pub struct ProviderSettings {
    /// "openai" (OpenAI-compatible chat/completions) or "ollama" (/api/chat)
    pub style: String,
    pub base_url: String,
    pub model: String,
}

impl Default for ProviderSettings {
    fn default() -> Self {
        Self {
            style: "openai".into(),
            base_url: "https://api.openai.com/v1".into(),
            model: "gpt-4o-mini".into(),
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(default)]
pub struct EmbeddingSettings {
    /// "local" (offline concept-hash vectors) or "ollama" (real embedding model)
    pub engine: String,
    pub ollama_url: String,
    pub ollama_model: String,
}

impl Default for EmbeddingSettings {
    fn default() -> Self {
        Self {
            engine: "local".into(),
            ollama_url: "http://127.0.0.1:11434".into(),
            ollama_model: "nomic-embed-text".into(),
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct RecentWorkspace {
    pub path: String,
    pub name: String,
    pub workspace_id: String,
    pub last_opened: String,
    pub files_indexed: usize,
    pub chunks: usize,
    pub last_indexed: Option<String>,
    pub note_path: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(default)]
pub struct Settings {
    pub initialized: bool,
    /// When true a vault passphrase is required on every launch. Default false = OS device-key
    /// encryption with automatic unlock on this trusted PC.
    pub require_passphrase: bool,
    /// Optional lock screen on launch. Default false: Fusion lands directly inside the app on this
    /// trusted PC using the OS device key. Enable it in Settings → Vault & privacy.
    pub lock_screen_enabled: bool,
    pub legal_version: String,
    pub legal_accepted_at: Option<String>,
    pub theme: String,
    pub geo_consent: bool,
    pub notes_per_folder: bool,
    pub auto_index: bool,
    pub auto_connect_mcp: bool,
    pub auto_approve_agent: bool,
    /// Let Main AI hand hands-on workloads to the Agent (secondary AI / AEDi role model) automatically.
    pub auto_delegate: bool,
    /// Autopilot: automatically set up Main AI and import environment API keys on unlock.
    pub autopilot: bool,
    pub provider: ProviderSettings,
    pub embedding: EmbeddingSettings,
    pub agent_model: String,
    pub opencode_path: Option<String>,
    pub recent_workspaces: Vec<RecentWorkspace>,
    pub active_workspace: Option<String>,
    pub device: DeviceInfo,
    /// Folder for Fusion-managed downloads, connector package caches, exports and run artifacts.
    pub download_dir: Option<String>,
    /// AEDi automation (opt-in): review changed files after indexing and/or enrich folder notes.
    pub aedi_auto_review: bool,
    pub aedi_auto_enrich: bool,
    pub aedi_runs_per_hour: u32,
    /// strict (never auto-approve tools) | balanced (ask before tool-using agent runs) | speedy (auto-approve all)
    pub agent_permission_mode: String,
    /// Allow agent runs read-only visibility of the download/cache folder (logged for safety).
    pub agent_read_downloads: bool,
    /// AEDi Sight: optional lightweight on-device OCR (Tesseract, ~17 MB, English) that reads
    /// attached/pasted images locally and guides Main AI. Off by default; nothing leaves this PC.
    pub aedi_sight_enabled: bool,
    /// NEST: keep AI/RAG/ML files in a nested `.Ionity Fusion/AEDi/<device>/<workspace>/...` tree
    /// (default ON). When OFF, AI files stay in the local app-data `AEDi/` folder.
    pub nest_enabled: bool,
    /// Optional custom NEST base folder. None = default next to the workspace/install.
    pub nest_dir: Option<String>,
    /// Opt-in (default OFF): share de-identified, stripped ML training data via the Firebase-style ML
    /// dataset outbox to train and deepen the system's relations.
    pub share_ml_telemetry: bool,
    /// One-time migration flag: Ionity subdomain tooling connectors (Index, SEOPilot, PDFPilot,
    /// Scraper, Sky, NFT, Scope, TaxPilot, ai.ionity Roadmap) are seeded on first unlock. Set true
    /// after seeding so user-removed connectors are not re-added.
    pub ionity_tooling_seeded: bool,
    /// Strict local-only mode (default OFF). When ON, Fusion blocks non-local model routes for chat,
    /// agent runs and background missions, disables ML sharing, auto-connect MCP, geolocation and
    /// autopilot, and refuses conflicting preference changes. Local runtimes (Ollama, LM Studio,
    /// llama.cpp, vLLM, Jan) keep working. Documented on /trust.
    pub no_network_mode: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            initialized: false,
            require_passphrase: false,
            lock_screen_enabled: false,
            legal_version: LEGAL_VERSION.into(),
            legal_accepted_at: None,
            theme: "light".into(),
            geo_consent: false,
            notes_per_folder: true,
            auto_index: true,
            auto_connect_mcp: true,
            auto_approve_agent: false,
            auto_delegate: true,
            autopilot: true,
            provider: ProviderSettings::default(),
            embedding: EmbeddingSettings::default(),
            agent_model: String::new(),
            opencode_path: None,
            recent_workspaces: Vec::new(),
            active_workspace: None,
            device: DeviceInfo::default(),
            download_dir: None,
            aedi_auto_review: false,
            aedi_auto_enrich: false,
            aedi_runs_per_hour: 6,
            agent_permission_mode: "balanced".into(),
            agent_read_downloads: true,
            aedi_sight_enabled: false,
            nest_enabled: true,
            nest_dir: None,
            share_ml_telemetry: false,
            no_network_mode: false,
            ionity_tooling_seeded: false,
        }
    }
}

impl Settings {
    /// True when the user has opted into strict local-only operation.
    pub fn network_blocked(&self) -> bool {
        self.no_network_mode
    }
}

// ---------------------------------------------------------------------------
// Encrypted vault contents
// ---------------------------------------------------------------------------

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct Secrets {
    pub llm_api_key: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct Memory {
    pub id: String,
    pub title: String,
    pub content: String,
    pub tags: Vec<String>,
    pub links: Vec<String>,
    pub related_paths: Vec<String>,
    pub workspace_path: Option<String>,
    pub source: String,
    pub created_at: String,
    pub updated_at: String,
    pub embedding: Vec<f32>,
    pub local_embedding: Vec<f32>,
    pub embed_engine: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct ChunkDoc {
    pub id: String,
    pub workspace_id: String,
    pub workspace_path: String,
    pub rel_path: String,
    pub folder: String,
    pub title: String,
    pub content: String,
    pub start_line: usize,
    pub end_line: usize,
    pub file_hash: String,
    pub updated_at: String,
    pub embedding: Vec<f32>,
    pub local_embedding: Vec<f32>,
    pub embed_engine: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct IndexedFile {
    pub workspace_id: String,
    pub workspace_path: String,
    pub rel_path: String,
    pub file_hash: String,
    pub mtime: i64,
    pub size: u64,
    pub chunk_count: usize,
    pub indexed_at: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct Activity {
    pub id: String,
    pub timestamp: String,
    pub kind: String,
    pub title: String,
    pub detail: String,
    pub workspace_path: Option<String>,
    pub actor: Option<Actor>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct Citation {
    pub label: String,
    pub title: String,
    pub path: Option<String>,
    pub kind: String,
    pub score: f32,
    pub memory_id: Option<String>,
}

/// One tool invocation performed by the OpenCode engine during a chat turn.
/// Used for the tool activity strip in Chat and the Canvas (files, images, relations, CLI).
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct ToolActivity {
    pub id: String,
    /// Underlying tool name from OpenCode, e.g. read, edit, write, bash, glob, grep, webfetch.
    pub tool: String,
    /// completed | error | running
    pub status: String,
    pub title: String,
    /// Short human description of the input (path, command, pattern or URL).
    pub summary: String,
    /// Workspace-relative path when the tool touched a workspace file.
    pub path: Option<String>,
    /// Absolute local path (only populated for paths inside the workspace, a grant or downloads).
    pub abs_path: Option<String>,
    /// Raw path requested by the tool (used to offer a permission prompt when access was denied).
    pub requested_path: Option<String>,
    pub command: Option<String>,
    pub output_preview: String,
    /// read | edit | command | search | web | mcp | other
    pub kind: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct ChatMessage {
    pub id: String,
    pub role: String,
    pub content: String,
    pub created_at: String,
    pub citations: Vec<Citation>,
    pub mode: String,
    pub tools: Vec<ToolActivity>,
    /// Local files attached to a user message (absolute display paths, validated against allowed roots).
    pub attachments: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct ChatSession {
    pub id: String,
    pub title: String,
    /// Optional Project this conversation belongs to.
    pub project_id: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    pub messages: Vec<ChatMessage>,
}

/// A Gemini-Projects-style workspace inside Chat: a name, description and custom instructions
/// that are injected into every conversation and scheduled task that belongs to the project.
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct ChatProject {
    pub id: String,
    pub name: String,
    pub description: String,
    pub instructions: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct ProjectInput {
    pub id: Option<String>,
    pub name: String,
    pub description: Option<String>,
    pub instructions: Option<String>,
}

/// A task / reminder in Chat. When `due_at` is set, Fusion's scheduler runs it while the app is
/// unlocked: tasks with a `prompt` execute on the OpenCode engine and save the result as a new
/// conversation; reminder-only tasks simply notify and complete (or roll forward if recurring).
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct ChatTask {
    pub id: String,
    pub title: String,
    pub detail: String,
    pub project_id: Option<String>,
    /// ISO-8601 UTC timestamp for the next run.
    pub due_at: Option<String>,
    /// once | daily | weekly | none
    pub recurrence: String,
    pub prompt: String,
    /// open | done
    pub status: String,
    pub last_run_at: Option<String>,
    pub last_result: String,
    pub last_chat_id: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct TaskInput {
    pub id: Option<String>,
    pub title: String,
    pub detail: Option<String>,
    pub project_id: Option<String>,
    pub due_at: Option<String>,
    pub recurrence: Option<String>,
    pub prompt: Option<String>,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct TaskRunResult {
    pub task: ChatTask,
    pub chat_id: Option<String>,
    pub ok: bool,
    pub message: String,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct ImportMemoriesResult {
    pub imported: usize,
    pub files: usize,
    pub skipped: usize,
    pub errors: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct DbProfile {
    pub id: String,
    pub name: String,
    /// postgres | supabase | mysql | sqlite | mongodb | redis | mssql | other
    pub kind: String,
    /// Connection string / DSN. Stored only inside the encrypted vault; never returned to the UI raw.
    pub dsn: String,
    pub read_only: bool,
    pub enabled: bool,
    pub created_at: String,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct DbProfileView {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub dsn_hint: String,
    pub read_only: bool,
    pub enabled: bool,
    pub created_at: String,
}

#[derive(Deserialize)]
pub struct DbProfileInput {
    pub id: Option<String>,
    pub name: String,
    pub kind: String,
    pub dsn: Option<String>,
    pub read_only: Option<bool>,
    pub enabled: Option<bool>,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct EnvCliInfo {
    pub name: String,
    pub label: String,
    pub found: bool,
    pub path: String,
    pub authenticated: bool,
    pub detail: String,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct EnvVarInfo {
    pub name: String,
    pub masked: String,
    pub source: String,
    pub kind: String,
    pub provider_id: Option<String>,
    pub base_url: Option<String>,
    pub source_ref: Option<String>,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct LocalAiInfo {
    pub id: String,
    pub name: String,
    pub base_url: String,
    pub provider_id: String,
    pub online: bool,
    pub models: Vec<String>,
    pub detail: String,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct EnvScanResult {
    pub scanned_at: String,
    pub cli: Vec<EnvCliInfo>,
    pub env_keys: Vec<EnvVarInfo>,
    pub databases: Vec<EnvVarInfo>,
    pub env_files: Vec<String>,
    pub db_profiles: Vec<DbProfileView>,
    pub local_ai: Vec<LocalAiInfo>,
    pub notes: Vec<String>,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct DbTestResult {
    pub ok: bool,
    pub message: String,
    pub latency_ms: u64,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct McpToolInfo {
    pub name: String,
    pub description: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct McpInstance {
    pub id: String,
    pub template_id: String,
    pub name: String,
    /// offline | connecting | online | error | disabled
    pub status: String,
    pub command: Vec<String>,
    pub env: BTreeMap<String, String>,
    pub enabled: bool,
    pub auto_connect: bool,
    pub tools: Vec<McpToolInfo>,
    pub last_error: String,
    pub last_checked: Option<String>,
    pub added_at: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct SkillRecord {
    pub id: String,
    pub name: String,
    pub description: String,
    pub enabled: bool,
    pub builtin: bool,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct SkillFile {
    pub path: String,
    pub content: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct SkillExport {
    pub record: SkillRecord,
    pub files: Vec<SkillFile>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct ModelInfo {
    pub id: String,
    pub label: String,
}

/// A configured AI provider credential: API key, OpenCode connected account, or local runtime.
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct ProviderConnection {
    pub id: String,
    /// anthropic | google | openai | openrouter | deepseek | groq | mistral | xai | together | opencode | ollama | lmstudio | custom
    pub provider_id: String,
    pub label: String,
    /// api_key | opencode_account | local
    pub auth_kind: String,
    pub base_url: String,
    /// Secret API key; stored only inside the encrypted vault and never returned to the UI.
    pub api_key: String,
    /// For OpenCode connected accounts: the OpenCode provider id (deepseek, google-ai-plan, ...).
    pub opencode_provider: String,
    pub models: Vec<ModelInfo>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub struct RoleTarget {
    pub connection_id: String,
    pub model: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct RoleAssignments {
    /// Main chat model / orchestrator.
    pub orchestrator: Option<RoleTarget>,
    /// AEDi agent runtime model.
    pub aedi: Option<RoleTarget>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct SubAgent {
    pub id: String,
    pub name: String,
    pub description: String,
    pub system_prompt: String,
    /// review | debug | qa | security | enrich
    pub trigger: String,
    pub enabled: bool,
    /// When true, use the AEDi role model; otherwise the connection/model override below.
    pub inherit_model: bool,
    pub connection_id: String,
    pub model: String,
    pub builtin: bool,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct AediRun {
    pub id: String,
    pub kind: String,
    pub title: String,
    /// done | error
    pub status: String,
    pub summary: String,
    pub details: String,
    pub agents_used: Vec<String>,
    pub model_used: String,
    pub workspace_path: Option<String>,
    pub created_at: String,
    pub duration_ms: u64,
    pub error: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct IndexDoc {
    pub id: String,
    pub title: String,
    pub content: String,
    pub url: String,
    pub category: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct IonityIndexCache {
    pub synced_at: String,
    pub docs: Vec<IndexDoc>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct CloudAccount {
    pub uid: String,
    pub email: String,
    pub name: String,
    pub picture: String,
    /// Firebase refresh token (stored only inside the encrypted vault).
    pub firebase_refresh_token: String,
    pub firebase_id_token: String,
    pub signed_in_at: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct CloudState {
    pub client_id: String,
    pub client_secret: String,
    pub firebase_api_key: String,
    pub project_id: String,
    pub account: Option<CloudAccount>,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct CloudStatus {
    pub configured: bool,
    pub signed_in: bool,
    pub email: String,
    pub name: String,
    pub picture: String,
    pub uid: String,
    pub project_id: String,
    pub client_id: String,
    pub has_client_secret: bool,
    pub has_firebase_api_key: bool,
}

#[derive(Deserialize)]
pub struct CloudConfigInput {
    pub client_id: String,
    pub client_secret: Option<String>,
    pub firebase_api_key: Option<String>,
    pub project_id: String,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct CloudBackup {
    pub id: String,
    pub label: String,
    pub created_at: String,
    pub bytes: u64,
    pub app_version: String,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct CloudUploadResult {
    pub id: String,
    pub created_at: String,
    pub bytes: u64,
    pub label: String,
}

/// Explicit permission grant for a drive or folder outside the active workspace.
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct PathGrant {
    pub path: String,
    /// "read" | "write"
    pub mode: String,
    pub added_at: String,
}

/// One stripped, secret-free learning example created from user feedback on an assistant reply.
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct MlExample {
    pub id: String,
    pub timestamp: String,
    pub rating: String,
    pub prompt: String,
    pub answer: String,
    pub note: String,
    pub model: String,
    pub workspace_path: String,
    pub cited_paths: Vec<String>,
    pub cited_tags: Vec<String>,
    pub mode: String,
}

/// On-device online learning state: updated in real time from feedback and exported to the local AEDi/ folder.
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct MlState {
    pub version: u32,
    pub updated_at: String,
    pub last_trained_at: String,
    pub feedback_up: u32,
    pub feedback_down: u32,
    pub examples: Vec<MlExample>,
    pub vector_weight: f32,
    pub keyword_weight: f32,
    pub memory_boost: f32,
    pub path_weights: BTreeMap<String, f32>,
    pub tag_weights: BTreeMap<String, f32>,
    pub folder_weights: BTreeMap<String, f32>,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct MlInsights {
    pub profile: serde_json::Value,
    pub engagement: serde_json::Value,
    pub ways: serde_json::Value,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct MlFolderReport {
    pub folder: String,
    pub workspace: String,
    pub vectors: usize,
    pub memories: usize,
    pub chunks: usize,
    pub frames: usize,
    pub indexed: bool,
    pub skipped: bool,
    pub files: Vec<String>,
    pub message: String,
    pub generated_at: String,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct MlStatus {
    pub version: u32,
    pub updated_at: String,
    pub last_trained_at: String,
    pub feedback_up: u32,
    pub feedback_down: u32,
    pub examples: usize,
    pub vector_weight: f32,
    pub keyword_weight: f32,
    pub memory_boost: f32,
    pub top_paths: Vec<PathWeight>,
    pub top_tags: Vec<PathWeight>,
    pub recent_examples: Vec<MlExample>,
    pub ml_dir: String,
    pub dataset_path: String,
    pub model_path: String,
    pub preferences_path: String,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct PathWeight {
    pub key: String,
    pub weight: f32,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct VaultData {
    pub version: u32,
    pub memories: Vec<Memory>,
    pub chunks: Vec<ChunkDoc>,
    pub files: Vec<IndexedFile>,
    pub activity: Vec<Activity>,
    pub chats: Vec<ChatSession>,
    pub active_chat: Option<String>,
    pub secrets: Secrets,
    pub mcp_instances: Vec<McpInstance>,
    pub skills: Vec<SkillRecord>,
    /// Chat projects (instructions + conversation grouping) and scheduled tasks.
    pub projects: Vec<ChatProject>,
    pub tasks: Vec<ChatTask>,
    /// Database connection profiles available to agent runs (DSNs stored encrypted in the vault).
    pub db_profiles: Vec<DbProfile>,
    pub providers: Vec<ProviderConnection>,
    pub roles: RoleAssignments,
    pub subagents: Vec<SubAgent>,
    pub aedi_runs: Vec<AediRun>,
    pub ionity_index: IonityIndexCache,
    /// Optional Google Sign-In + Firebase free-tier encrypted cloud backup settings and session.
    pub cloud: CloudState,
    /// Extra drive/folder permissions granted to the agent.
    pub path_grants: Vec<PathGrant>,
    /// Online learning pipeline state (also materialised into <app data>/AEDi/).
    pub ml: MlState,
    /// CP-ionity CLI Provider connections (tokens/keys stored encrypted in the vault).
    pub cli_providers: Vec<CliProviderConnection>,
    /// Isolated sandbox profiles (encrypted env snapshots + folder structure + scope).
    pub sandboxes: Vec<SandboxProfile>,
    /// Active sandbox id used for Agent/CLI runs, or None for the normal workspace flow.
    pub active_sandbox: Option<String>,
}

// ---------------------------------------------------------------------------
// CP-ionity CLI Providers + Sandbox models
// ---------------------------------------------------------------------------

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct CliProviderConnection {
    pub id: String,
    pub provider_id: String,
    /// token | cli
    pub auth_kind: String,
    pub account: String,
    pub token_hint: String,
    /// Environment variables injected into Agent runs (values encrypted inside the vault).
    pub env: BTreeMap<String, String>,
    pub validated: bool,
    pub created_at: String,
    pub updated_at: String,
    pub last_checked: Option<String>,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct CliProviderConnectionView {
    pub id: String,
    pub provider_id: String,
    pub auth_kind: String,
    pub account: String,
    pub token_hint: String,
    pub env_names: Vec<String>,
    pub validated: bool,
    pub updated_at: String,
    pub last_checked: Option<String>,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct CliProviderStatusView {
    pub id: String,
    pub name: String,
    pub category: String,
    pub logo: String,
    pub cli_names: Vec<String>,
    pub cli_installed: bool,
    pub cli_path: String,
    pub cli_authenticated: bool,
    pub account: String,
    pub token_configured: bool,
    pub token_hint: String,
    pub env_names: Vec<String>,
    /// green | orange | red
    pub state: String,
    pub status_label: String,
    pub message: String,
    pub https_only: bool,
    pub can_cli: bool,
    pub can_login: bool,
    pub can_token: bool,
    pub token_label: String,
    pub token_placeholder: String,
    pub token_help: String,
    pub token_env_names: Vec<String>,
    pub docs_url: String,
    pub notes: String,
    pub login_running: bool,
    pub last_checked: Option<String>,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct CliLoginView {
    pub provider_id: String,
    pub running: bool,
    pub url: Option<String>,
    pub code: Option<String>,
    pub output_tail: String,
    pub message: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct SandboxFolderGrant {
    pub path: String,
    /// read | write
    pub mode: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct SandboxProfile {
    pub id: String,
    pub name: String,
    pub root_path: String,
    /// Folder paths end with "/", files are plain relative paths.
    pub structure: Vec<String>,
    /// Encrypted-at-rest snapshot of environment variables copied into the sandbox.
    pub env_snapshot: BTreeMap<String, String>,
    /// Which groups were copied: os_env, cli_providers, databases, ai_providers.
    pub copy_groups: Vec<String>,
    /// sandbox | folders | machine
    pub scope: String,
    pub extra_folders: Vec<SandboxFolderGrant>,
    pub created_at: String,
    pub updated_at: String,
    pub last_used_at: Option<String>,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct SandboxStatusLine {
    pub label: String,
    /// green | orange | red
    pub state: String,
    pub detail: String,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct SandboxView {
    pub id: String,
    pub name: String,
    pub root_path: String,
    pub structure: Vec<String>,
    pub scope: String,
    pub extra_folders: Vec<SandboxFolderGrant>,
    pub copy_groups: Vec<String>,
    pub env_count: usize,
    pub env_names: Vec<String>,
    pub group_counts: BTreeMap<String, usize>,
    pub active: bool,
    pub root_exists: bool,
    pub missing_structure: usize,
    pub status_lines: Vec<SandboxStatusLine>,
    pub created_at: String,
    pub updated_at: String,
    pub last_used_at: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct SandboxInput {
    pub id: Option<String>,
    pub name: String,
    pub root_path: Option<String>,
    pub structure: Vec<String>,
    pub scope: Option<String>,
    pub extra_folders: Vec<SandboxFolderGrant>,
    pub copy_groups: Vec<String>,
    pub recapture_env: Option<bool>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct ExportBundle {
    pub format: String,
    pub app_version: String,
    pub exported_at: String,
    pub vault: VaultData,
    pub skills: Vec<SkillExport>,
}

// ---------------------------------------------------------------------------
// API view models
// ---------------------------------------------------------------------------

#[derive(Serialize, Clone, Debug, Default)]
pub struct Bootstrap {
    pub first_run: bool,
    pub locked: bool,
    pub app_version: String,
    pub legal_version: String,
    pub data_dir: String,
    pub vault_path: String,
    pub settings: Settings,
    pub has_api_key: bool,
    pub skills_count: usize,
    pub mcp_instances: usize,
    pub memories: usize,
    pub chunks: usize,
}

/// A folder or `.ionity.ai` / HTML `.ai` file passed to the app by Explorer ("Open with", folder verb).
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct PendingOpen {
    /// "workspace" or "file"
    pub kind: String,
    pub path: String,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct GeoSnapshot {
    pub status: String,
    pub city: String,
    pub region: String,
    pub country: String,
    pub country_code: String,
    pub latitude: Option<f64>,
    pub longitude: Option<f64>,
    pub timezone: String,
    pub source: String,
    pub updated_at: String,
}

impl From<&GeoInfo> for GeoSnapshot {
    fn from(g: &GeoInfo) -> Self {
        Self {
            status: g.status.clone(),
            city: g.city.clone(),
            region: g.region.clone(),
            country: g.country.clone(),
            country_code: g.country_code.clone(),
            latitude: g.latitude,
            longitude: g.longitude,
            timezone: g.timezone.clone(),
            source: g.source.clone(),
            updated_at: g.updated_at.clone(),
        }
    }
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct AliveSummary {
    pub headline: String,
    pub last_activity_at: String,
    pub last_activity_title: String,
    pub total_entries: usize,
    pub recent_files: Vec<String>,
    pub recent_tags: Vec<String>,
    pub entry_counts: BTreeMap<String, usize>,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct NoteView {
    pub path: String,
    pub folder_name: String,
    pub workspace: String,
    pub folder: String,
    pub created_at: String,
    pub updated_at: String,
    pub total_entries: usize,
    pub entries: Vec<crate::notes::NoteEntry>,
    pub alive: AliveSummary,
    pub valid_chain: bool,
    pub chain_error: Option<String>,
    pub html_size: usize,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct IonityFileView {
    pub path: String,
    pub name: String,
    pub native: bool,
    pub html: String,
    pub note: Option<NoteView>,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct WorkspaceSummary {
    pub path: String,
    pub name: String,
    pub workspace_id: String,
    pub note_path: String,
    pub files_indexed: usize,
    pub files_total: usize,
    pub chunks: usize,
    pub last_indexed: Option<String>,
    pub note: Option<NoteView>,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct IndexReport {
    pub workspace_path: String,
    pub engine_requested: String,
    pub engine_used: String,
    pub files_scanned: usize,
    pub files_indexed: usize,
    pub files_updated: usize,
    pub files_unchanged: usize,
    pub files_removed: usize,
    pub files_skipped: usize,
    pub chunks: usize,
    pub folders_noted: usize,
    pub duration_ms: u128,
    pub indexed_at: String,
    pub warnings: Vec<String>,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct Dashboard {
    pub workspace: Option<WorkspaceSummary>,
    pub recent_workspaces: Vec<RecentWorkspace>,
    pub activity: Vec<Activity>,
    pub memories: usize,
    pub chunks: usize,
    pub chats: usize,
    pub mcp_online: usize,
    pub mcp_total: usize,
    pub skills_enabled: usize,
    pub skills_total: usize,
    pub engine: crate::opencode::EngineInfo,
    pub active_sandbox_name: Option<String>,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct TreeEntry {
    pub relative_path: String,
    pub name: String,
    pub is_dir: bool,
    pub depth: usize,
    pub size: u64,
    pub indexed: bool,
    pub is_ionity_note: bool,
    pub is_skill: bool,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct FilePreview {
    pub relative_path: String,
    pub name: String,
    pub content: String,
    pub truncated: bool,
    pub size: u64,
    pub lines: usize,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct SearchHit {
    pub id: String,
    pub kind: String,
    pub title: String,
    pub location: String,
    pub workspace_path: Option<String>,
    pub snippet: String,
    pub score: f32,
    pub tags: Vec<String>,
    pub created_at: String,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct MemoryView {
    pub id: String,
    pub title: String,
    pub content: String,
    pub tags: Vec<String>,
    pub links: Vec<String>,
    pub related_paths: Vec<String>,
    pub workspace_path: Option<String>,
    pub source: String,
    pub created_at: String,
    pub updated_at: String,
    pub embed_engine: String,
    pub linked_titles: Vec<String>,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct Relation {
    pub from: String,
    pub to: String,
    pub kind: String,
    pub label: String,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct SendChatResult {
    pub session: ChatSession,
    pub citations: Vec<Citation>,
    pub engine: String,
    pub tools: Vec<ToolActivity>,
    /// True when Main AI handed this turn to the Agent (secondary AI).
    pub delegated: bool,
}

/// File or folder entry shown in the Chat Canvas.
#[derive(Serialize, Clone, Debug, Default)]
pub struct CanvasFileEntry {
    pub relative_path: String,
    pub abs_path: String,
    pub name: String,
    /// image | pdf | note | text | markdown | code | binary
    pub kind: String,
    pub size: u64,
    pub modified_at: String,
    pub is_note: bool,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct CanvasNode {
    pub id: String,
    pub label: String,
    /// workspace | folder | file | note | memory | index | download
    pub kind: String,
    pub path: Option<String>,
    pub detail: String,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct CanvasEdge {
    pub from: String,
    pub to: String,
    pub label: String,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct CanvasLink {
    pub label: String,
    pub path: String,
    pub kind: String,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct CanvasOverview {
    pub workspace_path: String,
    pub workspace_name: String,
    pub files: Vec<CanvasFileEntry>,
    pub images: Vec<CanvasFileEntry>,
    pub links: Vec<CanvasLink>,
    pub nodes: Vec<CanvasNode>,
    pub edges: Vec<CanvasEdge>,
    pub downloads_dir: String,
    pub cli_hint: String,
}

/// A local file preview for the Chat Canvas. Paths are validated against the active workspace,
/// explicit path grants and Fusion's downloads folder.
#[derive(Serialize, Clone, Debug, Default)]
pub struct LocalFileView {
    pub abs_path: String,
    pub relative_path: String,
    pub workspace_path: String,
    pub name: String,
    /// image | pdf | note | markdown | text | code | binary
    pub kind: String,
    pub mime: String,
    pub size: u64,
    pub lines: usize,
    pub truncated: bool,
    pub content: String,
    pub data_url: Option<String>,
    pub html: Option<String>,
    pub note_path: Option<String>,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct CliResult {
    pub command: String,
    pub cwd: String,
    pub exit_code: i32,
    pub stdout: String,
    pub stderr: String,
    pub duration_ms: u64,
    pub timed_out: bool,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct McpTestResult {
    pub ok: bool,
    pub tool_called: Option<String>,
    pub output: String,
    pub tools: usize,
    pub protocol: String,
    pub server: String,
    pub latency_ms: u64,
    pub message: String,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct LegalDocMeta {
    pub id: String,
    pub title: String,
    pub kind: String,
    pub file: String,
    pub description: String,
    pub bytes: u64,
    pub abs_path: String,
    pub optional: bool,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct LegalDocContent {
    pub meta: LegalDocMeta,
    pub content: String,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct ProviderConnectionView {
    pub id: String,
    pub provider_id: String,
    pub label: String,
    pub auth_kind: String,
    pub base_url: String,
    pub opencode_provider: String,
    pub models: Vec<ModelInfo>,
    pub has_key: bool,
    pub key_hint: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct DiscoveredSource {
    pub id: String,
    pub kind: String,
    pub provider_id: String,
    pub label: String,
    pub detail: String,
    pub base_url: String,
    pub masked_secret: String,
    pub source_ref: String,
    pub models: Vec<ModelInfo>,
    pub recommended_role: String,
    pub connected: bool,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct ScanResult {
    pub sources: Vec<DiscoveredSource>,
    pub scanned_at: String,
    pub opencode_available: bool,
    pub notes: Vec<String>,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct AiHubView {
    pub connections: Vec<ProviderConnectionView>,
    pub roles: RoleAssignments,
    pub has_legacy_key: bool,
    pub legacy_provider: ProviderSettings,
    pub subagents: Vec<SubAgent>,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct AediRunResult {
    pub run: AediRun,
    pub note_appended: bool,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct AediState {
    pub subagents: Vec<SubAgent>,
    pub runs: Vec<AediRun>,
    pub orchestrator_model: String,
    pub aedi_model: String,
    pub aedi_configured: bool,
    pub auto_review: bool,
    pub auto_enrich: bool,
    pub runs_per_hour: u32,
    pub runs_last_hour: usize,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct NoteIntegrity {
    pub path: String,
    pub folder: String,
    pub entries: usize,
    pub valid_chain: bool,
    pub head_hash: String,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct IntegrityReport {
    pub generated_at: String,
    pub vault_sha256: String,
    pub vault_bytes: u64,
    pub vector_engine: String,
    pub vector_dim: usize,
    pub chunk_vectors: usize,
    pub memory_vectors: usize,
    pub vector_index_sha256: String,
    pub notes: Vec<NoteIntegrity>,
    pub notes_valid: usize,
    pub index_snapshot_docs: usize,
    pub index_snapshot_sha256: String,
    pub export_format: String,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct IonityIndexStatus {
    pub synced_at: Option<String>,
    pub docs: usize,
    pub chunks: usize,
    pub source: String,
    /// Curated knowledge categories in the current snapshot (ml, seo, mcp, security, legal, scope...).
    pub categories: Vec<String>,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct ImportResult {
    pub memories_added: usize,
    pub memories_updated: usize,
    pub chunks_loaded: usize,
    pub chats_added: usize,
    pub skills_loaded: usize,
    pub connectors_added: usize,
    pub imported_at: String,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct ExportResult {
    pub path: String,
    pub bytes: usize,
    pub memories: usize,
    pub chunks: usize,
    pub skills: usize,
    pub exported_at: String,
}


#[derive(Serialize, Clone, Debug, Default)]
pub struct AutoSetupResult {
    pub enabled: bool,
    pub newly_configured: bool,
    pub imported_keys: usize,
    pub label: String,
    pub model: String,
    pub message: String,
}
