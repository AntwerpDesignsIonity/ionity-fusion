export type ViewId =
  | "home"
  | "workspace"
  | "chat"
  | "memory"
  | "connectors"
  | "skills"
  | "vault"
  | "legal"
  | "settings"
  | "aedi"
  | "browser"
  | "sandbox"
  | "scope"
  | "missions"
  | "report"
  | "index"
  | "dropzone";

export interface GeoInfo {
  status: string;
  city: string;
  region: string;
  country: string;
  country_code: string;
  latitude: number | null;
  longitude: number | null;
  timezone: string;
  source: string;
  updated_at: string;
  message: string;
}

export interface DeviceInfo {
  client_id: string;
  device_id: string;
  hostname: string;
  username: string;
  os: string;
  locale: string;
  timezone: string;
  first_seen: string;
  last_seen: string;
  geo: GeoInfo | null;
}

export interface ProviderSettings {
  style: "openai" | "ollama" | string;
  base_url: string;
  model: string;
}

export interface EmbeddingSettings {
  engine: "local" | "ollama" | string;
  ollama_url: string;
  ollama_model: string;
}

export interface RecentWorkspace {
  path: string;
  name: string;
  workspace_id: string;
  last_opened: string;
  files_indexed: number;
  chunks: number;
  last_indexed: string | null;
  note_path: string;
}

export interface Settings {
  initialized: boolean;
  require_passphrase: boolean;
  lock_screen_enabled: boolean;
  legal_version: string;
  legal_accepted_at: string | null;
  theme: "light" | "dark" | "system" | string;
  geo_consent: boolean;
  notes_per_folder: boolean;
  auto_index: boolean;
  auto_connect_mcp: boolean;
  auto_approve_agent: boolean;
  auto_delegate: boolean;
  autopilot: boolean;
  provider: ProviderSettings;
  embedding: EmbeddingSettings;
  agent_model: string;
  opencode_path: string | null;
  recent_workspaces: RecentWorkspace[];
  active_workspace: string | null;
  device: DeviceInfo;
  download_dir: string | null;
  aedi_auto_review: boolean;
  aedi_auto_enrich: boolean;
  aedi_runs_per_hour: number;
  agent_permission_mode: "strict" | "balanced" | "speedy" | string;
  agent_read_downloads: boolean;
  aedi_sight_enabled: boolean;
  nest_enabled?: boolean;
  nest_dir?: string | null;
  share_ml_telemetry?: boolean;
  no_network_mode?: boolean;
}

export interface Bootstrap {
  first_run: boolean;
  locked: boolean;
  app_version: string;
  legal_version: string;
  data_dir: string;
  vault_path: string;
  settings: Settings;
  has_api_key: boolean;
  skills_count: number;
  mcp_instances: number;
  memories: number;
  chunks: number;
}

export interface Actor {
  client_id: string;
  device_id: string;
  hostname: string;
  username: string;
  locale: string;
  timezone: string;
  geo: {
    city: string;
    region: string;
    country: string;
    country_code: string;
    latitude: number | null;
    longitude: number | null;
    source: string;
  } | null;
}

export interface NoteEntry {
  seq: number;
  timestamp: string;
  kind: string;
  title: string;
  summary: string;
  details: string;
  files: string[];
  tags: string[];
  actor: Actor | null;
  workspace: string;
  folder: string;
  prev_hash: string;
  hash: string;
}

export interface AliveSummary {
  headline: string;
  last_activity_at: string;
  last_activity_title: string;
  total_entries: number;
  recent_files: string[];
  recent_tags: string[];
  entry_counts: Record<string, number>;
}

export interface NoteView {
  path: string;
  folder_name: string;
  workspace: string;
  folder: string;
  created_at: string;
  updated_at: string;
  total_entries: number;
  entries: NoteEntry[];
  alive: AliveSummary;
  valid_chain: boolean;
  chain_error: string | null;
  html_size: number;
}

export interface IonityFileView {
  path: string;
  name: string;
  native: boolean;
  html: string;
  note: NoteView | null;
}

export interface WorkspaceSummary {
  path: string;
  name: string;
  workspace_id: string;
  note_path: string;
  files_indexed: number;
  files_total: number;
  chunks: number;
  last_indexed: string | null;
  note: NoteView | null;
}

export interface Activity {
  id: string;
  timestamp: string;
  kind: string;
  title: string;
  detail: string;
  workspace_path: string | null;
  actor: Actor | null;
}

export interface EngineInfo {
  available: boolean;
  path: string;
  version: string;
  source: string;
  bundled_path: string;
  synced_config_path: string;
  note: string;
}

export interface Dashboard {
  workspace: WorkspaceSummary | null;
  recent_workspaces: RecentWorkspace[];
  activity: Activity[];
  memories: number;
  chunks: number;
  chats: number;
  mcp_online: number;
  mcp_total: number;
  skills_enabled: number;
  skills_total: number;
  engine: EngineInfo;
  active_sandbox_name?: string | null;
}

export interface IndexReport {
  workspace_path: string;
  engine_requested: string;
  engine_used: string;
  files_scanned: number;
  files_indexed: number;
  files_updated: number;
  files_unchanged: number;
  files_removed: number;
  files_skipped: number;
  chunks: number;
  folders_noted: number;
  duration_ms: number;
  indexed_at: string;
  warnings: string[];
}

export interface TreeEntry {
  relative_path: string;
  name: string;
  is_dir: boolean;
  depth: number;
  size: number;
  indexed: boolean;
  is_ionity_note: boolean;
  is_skill: boolean;
}

export interface FilePreview {
  relative_path: string;
  name: string;
  content: string;
  truncated: boolean;
  size: number;
  lines: number;
}

export interface SearchHit {
  id: string;
  kind: "doc" | "memory" | string;
  title: string;
  location: string;
  workspace_path: string | null;
  snippet: string;
  score: number;
  tags: string[];
  created_at: string;
}

export interface MemoryView {
  id: string;
  title: string;
  content: string;
  tags: string[];
  links: string[];
  related_paths: string[];
  workspace_path: string | null;
  source: string;
  created_at: string;
  updated_at: string;
  embed_engine: string;
  linked_titles: string[];
}

export interface Relation {
  from: string;
  to: string;
  kind: string;
  label: string;
}

export interface Citation {
  label: string;
  title: string;
  path: string | null;
  kind: string;
  score: number;
  memory_id: string | null;
}

export interface ToolActivity {
  id: string;
  tool: string;
  status: string;
  title: string;
  summary: string;
  path: string | null;
  abs_path: string | null;
  requested_path: string | null;
  command: string | null;
  output_preview: string;
  kind: "read" | "edit" | "command" | "search" | "web" | "mcp" | "other" | string;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant" | string;
  content: string;
  created_at: string;
  citations: Citation[];
  mode: string;
  tools: ToolActivity[];
  attachments: string[];
}

export interface ChatSession {
  id: string;
  title: string;
  project_id: string | null;
  created_at: string;
  updated_at: string;
  messages: ChatMessage[];
}

export interface ChatProject {
  id: string;
  name: string;
  description: string;
  instructions: string;
  created_at: string;
  updated_at: string;
}

export interface ProjectInput {
  id?: string | null;
  name: string;
  description?: string | null;
  instructions?: string | null;
}

export interface ChatTask {
  id: string;
  title: string;
  detail: string;
  project_id: string | null;
  due_at: string | null;
  recurrence: "once" | "daily" | "weekly" | "none" | string;
  prompt: string;
  status: "open" | "done" | string;
  last_run_at: string | null;
  last_result: string;
  last_chat_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface TaskInput {
  id?: string | null;
  title: string;
  detail?: string | null;
  project_id?: string | null;
  due_at?: string | null;
  recurrence?: string | null;
  prompt?: string | null;
}

export interface TaskRunResult {
  task: ChatTask;
  chat_id: string | null;
  ok: boolean;
  message: string;
}

export interface SendChatResult {
  session: ChatSession;
  citations: Citation[];
  engine: string;
  tools: ToolActivity[];
  delegated: boolean;
}

export interface MlInsights {
  profile: {
    format?: string;
    updated_at?: string;
    identity?: { display_name?: string; role?: string; os?: string; locale?: string; timezone?: string };
    communication?: { tone?: string; language?: string; languages?: string[]; format?: string; currency?: string | null };
    focus_areas?: string[];
    preferred_sources?: string[];
    projects?: string[];
    recent_workspaces?: string[];
    rules?: { do?: string[]; dont?: string[] };
    working_preferences?: Record<string, unknown>;
    sources?: Record<string, number>;
  };
  engagement: {
    format?: string;
    updated_at?: string;
    score?: number;
    level?: string;
    active_days_7d?: number;
    active_days_30d?: number;
    streak_days?: number;
    chats?: number;
    projects?: number;
    user_turns?: number;
    assistant_turns?: number;
    tool_calls?: number;
    modes?: Record<string, number>;
    feedback?: { helpful?: number; not_helpful?: number; examples?: number };
    memories?: number;
    indexed_chunks?: number;
    aedi_runs?: { total?: number; completed?: number };
    automation?: { total?: number; open?: number; done?: number; scheduled?: number };
    top_topics?: string[];
    activity_by_kind?: Record<string, number>;
    next_best_actions?: string[];
    recent_activity?: { kind?: string; title?: string; at?: string; workspace?: string | null }[];
  };
  ways: {
    format?: string;
    updated_at?: string;
    summary?: string;
    communication?: { tone?: string; language?: string; format?: string; currency?: string | null };
    working_style?: Record<string, unknown>;
    playbook?: string[];
    agent_directives?: string[];
    do_rules?: string[];
    dont_rules?: string[];
    focus_areas?: string[];
  };
}

export interface MlFolderReport {
  folder: string;
  workspace: string;
  vectors: number;
  memories: number;
  chunks: number;
  frames: number;
  indexed: boolean;
  skipped: boolean;
  files: string[];
  message: string;
  generated_at: string;
}

export interface ImportMemoriesResult {
  imported: number;
  files: number;
  skipped: number;
  errors: string[];
}

export interface DbProfileView {
  id: string;
  name: string;
  kind: string;
  dsn_hint: string;
  read_only: boolean;
  enabled: boolean;
  created_at: string;
}

export interface DbProfileInput {
  id?: string | null;
  name: string;
  kind: string;
  dsn?: string | null;
  read_only?: boolean | null;
  enabled?: boolean | null;
}

export interface DbTestResult {
  ok: boolean;
  message: string;
  latency_ms: number;
}

export interface EnvCliInfo {
  name: string;
  label: string;
  found: boolean;
  path: string;
  authenticated: boolean;
  detail: string;
}

export interface EnvVarInfo {
  name: string;
  masked: string;
  source: string;
  kind: string;
  provider_id: string | null;
  base_url: string | null;
  source_ref: string | null;
}

export interface LocalAiInfo {
  id: string;
  name: string;
  base_url: string;
  provider_id: string;
  online: boolean;
  models: string[];
  detail: string;
}

export interface EnvScanResult {
  scanned_at: string;
  cli: EnvCliInfo[];
  env_keys: EnvVarInfo[];
  databases: EnvVarInfo[];
  env_files: string[];
  db_profiles: DbProfileView[];
  local_ai: LocalAiInfo[];
  notes: string[];
}

export interface CanvasFileEntry {
  relative_path: string;
  abs_path: string;
  name: string;
  kind: "image" | "pdf" | "note" | "markdown" | "text" | "code" | "binary" | string;
  size: number;
  modified_at: string;
  is_note: boolean;
}

export interface CanvasNode {
  id: string;
  label: string;
  kind: "workspace" | "folder" | "file" | "note" | "memory" | "index" | "download" | string;
  path: string | null;
  detail: string;
}

export interface CanvasEdge {
  from: string;
  to: string;
  label: string;
}

export interface CanvasLink {
  label: string;
  path: string;
  kind: string;
}

export interface CanvasOverview {
  workspace_path: string;
  workspace_name: string;
  files: CanvasFileEntry[];
  images: CanvasFileEntry[];
  links: CanvasLink[];
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  downloads_dir: string;
  cli_hint: string;
}

export interface LocalFileView {
  abs_path: string;
  relative_path: string;
  workspace_path: string;
  name: string;
  kind: "image" | "pdf" | "note" | "markdown" | "text" | "code" | "binary" | string;
  mime: string;
  size: number;
  lines: number;
  truncated: boolean;
  content: string;
  data_url: string | null;
  html: string | null;
  note_path: string | null;
}

export interface CliResult {
  command: string;
  cwd: string;
  exit_code: number;
  stdout: string;
  stderr: string;
  duration_ms: number;
  timed_out: boolean;
}

export interface McpField {
  key: string;
  label: string;
  placeholder: string;
  secret: boolean;
  required: boolean;
  help: string;
  env_var: string;
}

export interface McpTemplate {
  id: string;
  name: string;
  category: string;
  description: string;
  needs_workspace: boolean;
  fields: McpField[];
  command_preview: string;
  website: string;
  badge: string;
}

export interface McpToolInfo {
  name: string;
  description: string;
}

export interface McpInstance {
  id: string;
  template_id: string;
  name: string;
  status: "offline" | "connecting" | "online" | "error" | "disabled" | string;
  command: string[];
  env: Record<string, string>;
  enabled: boolean;
  auto_connect: boolean;
  tools: McpToolInfo[];
  last_error: string;
  last_checked: string | null;
  added_at: string;
}

export interface SkillRecord {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  builtin: boolean;
  created_at: string;
  updated_at: string;
}

export interface SkillDetail {
  record: SkillRecord;
  instructions: string;
}

export interface UpdateInfo {
  current_version: string;
  latest_version: string;
  update_available: boolean;
  repo: string;
  source: "private" | "public" | string;
  release_url: string;
  notes: string;
  published_at: string;
  asset_name: string | null;
  asset_url: string | null;
  asset_size: number | null;
  token_configured: boolean;
}

export interface LegalDocMeta {
  id: string;
  title: string;
  kind: string;
  file: string;
  description: string;
  bytes: number;
  abs_path: string;
  optional: boolean;
}

export interface LegalDocContent {
  meta: LegalDocMeta;
  content: string;
}

export interface ExportResult {
  path: string;
  bytes: number;
  memories: number;
  chunks: number;
  skills: number;
  exported_at: string;
}

export interface ImportResult {
  memories_added: number;
  memories_updated: number;
  chunks_loaded: number;
  chats_added: number;
  skills_loaded: number;
  connectors_added: number;
  imported_at: string;
}

export interface MemoryInput {
  id?: string | null;
  title: string;
  content: string;
  tags?: string[];
  links?: string[];
  related_paths?: string[];
  workspace_path?: string | null;
}

export interface PreferencesInput {
  theme?: string;
  notes_per_folder?: boolean;
  auto_index?: boolean;
  auto_connect_mcp?: boolean;
  auto_approve_agent?: boolean;
  geo_consent?: boolean;
  aedi_auto_review?: boolean;
  aedi_auto_enrich?: boolean;
  aedi_runs_per_hour?: number;
  agent_permission_mode?: string;
  agent_read_downloads?: boolean;
  auto_delegate?: boolean;
  autopilot?: boolean;
  lock_screen_enabled?: boolean;
  aedi_sight_enabled?: boolean;
  nest_enabled?: boolean;
  share_ml_telemetry?: boolean;
  no_network_mode?: boolean;
}

export interface NestStatus {
  enabled: boolean;
  configured: string | null;
  base_dir: string;
  root_dir: string;
  human_root: string;
  ai_root: string;
  machine_tag: string;
  workspace_tag: string;
  subfolders: string[];
  share_ml_telemetry: boolean;
  telemetry_lines: number;
  telemetry_deep_files: number;
  note: string;
}

export interface NestDataItem {
  kind: string;
  name: string;
  path: string;
  size: number;
  updated_at: string;
}

export interface AutoSetupResult {
  enabled: boolean;
  newly_configured: boolean;
  imported_keys: number;
  label: string;
  model: string;
  message: string;
}

export interface PathGrant {
  path: string;
  mode: "read" | "write" | string;
  added_at: string;
}

export interface ScopeSection {
  name: string;
  virtual_address: string;
  virtual_size: number;
  raw_offset: string;
  raw_size: number;
  entropy: number;
  flags: string;
  rwx: boolean;
}

export interface ScopeMitigation {
  name: string;
  enabled: boolean;
  detail: string;
}

export interface ScopeFinding {
  category: string;
  severity: "high" | "medium" | "low" | "info" | string;
  title: string;
  detail: string;
  matches: string[];
}

export interface ScopeIoc {
  kind: string;
  value: string;
}

export interface ScopeHexLine {
  offset: string;
  hex: string;
  ascii: string;
}

export interface ScopeAnalysis {
  path: string;
  name: string;
  size: number;
  scanned_bytes: number;
  sha256: string;
  format: string;
  arch: string | null;
  subsystem: string | null;
  entropy: number;
  entropy_profile: number[];
  risk_score: number;
  risk_level: string;
  sections: ScopeSection[];
  mitigations: ScopeMitigation[];
  crypto_constants: string[];
  findings: ScopeFinding[];
  iocs: ScopeIoc[];
  strings_total: number;
  strings_sample: string[];
  imports: string[];
  hex_preview: ScopeHexLine[];
  report_markdown: string;
  analyzed_at: string;
}

export interface ScopeDiff {
  path_a: string;
  path_b: string;
  name_a: string;
  name_b: string;
  identical: boolean;
  size_a: number;
  size_b: number;
  size_delta: number;
  sha256_a: string;
  sha256_b: string;
  format_a: string;
  format_b: string;
  entropy_a: number;
  entropy_b: number;
  entropy_delta: number;
  first_diff_offset: number | null;
  changed_percent: number;
  added_iocs: string[];
  removed_iocs: string[];
  added_strings: string[];
  removed_strings: string[];
}

export interface PtyInfo {
  id: string;
  title: string;
  cwd: string;
  created_at: string;
}

export interface GitChangedFile {
  path: string;
  status: string;
  staged: boolean;
  additions: number;
  deletions: number;
}

export interface GitStatusSummary {
  is_repo: boolean;
  branch: string;
  clean: boolean;
  files: GitChangedFile[];
  raw_summary: string;
}

export interface DiffLine {
  kind: "hunk" | "add" | "del" | "ctx" | "meta" | string;
  old_line: number | null;
  new_line: number | null;
  text: string;
}

export interface GitFileDiff {
  path: string;
  raw: string;
  lines: DiffLine[];
  additions: number;
  deletions: number;
}

export interface CheckpointRecord {
  id: string;
  label: string;
  created_at: string;
  workspace_path: string;
  file_count: number;
  kind: string;
}

export interface MissionRecord {
  id: string;
  title: string;
  prompt: string;
  mode: string;
  status: "running" | "completed" | "failed" | "cancelled" | string;
  workspace_path: string;
  worktree_path: string | null;
  branch: string | null;
  created_at: string;
  finished_at: string | null;
  output: string;
  error: string | null;
  tools: ToolActivity[];
}

export interface BrowserAction {
  kind: "click" | "fill" | "press" | "wait" | "eval";
  selector?: string;
  value?: string;
}

export interface BrowserAgentResult {
  id: string;
  url: string;
  final_url: string;
  title: string;
  text_preview: string;
  console_errors: string[];
  network_errors: string[];
  steps_log: string[];
  screenshot_path: string | null;
  screenshot_data_url: string | null;
  ok: boolean;
  ran_at: string;
}

export interface WorkspaceSymbol {
  name: string;
  kind: string;
  path: string;
  line: number;
}

export interface ChatStreamEvent {
  session_id: string;
  kind: "status" | "text" | "tool" | "done" | "cancelled" | "error" | string;
  text: string | null;
  tool: ToolActivity | null;
}

export interface ChatReport {
  session_id: string;
  title: string;
  created_at: string;
  message_count: number;
  user_messages: number;
  assistant_messages: number;
  file_links: string[];
  web_urls: string[];
  shared_items: string[];
  stripped_for_ml: string[];
  enhanced_items: string[];
  index_notes_count: number;
  aed_cost: number;
  events: Array<{ timestamp: string; kind: string; detail: string }>;
}

export interface IndexFolderNode {
  path: string;
  name: string;
  file_count: number;
  chunk_count: number;
  has_ionity_ai: boolean;
  has_aedi_folder: boolean;
  last_updated: string | null;
  indexed_files: number;
}

export interface PreviewInfo {
  id: string;
  url: string;
  port: number;
  root: string;
  entry: string;
  wsl: boolean;
  note: string;
}

export interface WslStatus {
  available: boolean;
  distros: string[];
}

export interface DropzoneFinding {
  severity: "critical" | "high" | "medium" | "low" | string;
  category: string;
  title: string;
  detail: string;
  evidence: string[];
}

export interface DropzoneReport {
  id: string;
  name: string;
  path: string;
  sha256: string;
  size: number;
  kind: string;
  verdict: "Malicious" | "Suspicious" | "Clean" | string;
  risk_score: number;
  findings: DropzoneFinding[];
  quarantined_path: string;
  firebase_path: string;
  firebase_mirror_path: string;
  scope_format: string | null;
  scope_risk: string | null;
  inspected_at: string;
}

export interface DropzoneTestResult {
  id: string;
  interpreter: string;
  exit_code: number | null;
  timed_out: boolean;
  stopped: boolean;
  duration_ms: number;
  stdout: string;
  stderr: string;
  isolated_dir: string;
  executed_at: string;
}

export interface PathWeight {
  key: string;
  weight: number;
}

export interface MlExample {
  id: string;
  timestamp: string;
  rating: string;
  prompt: string;
  answer: string;
  note: string;
  model: string;
  workspace_path: string;
  cited_paths: string[];
  cited_tags: string[];
  mode: string;
}

export interface MlStatus {
  version: number;
  updated_at: string;
  last_trained_at: string;
  feedback_up: number;
  feedback_down: number;
  examples: number;
  vector_weight: number;
  keyword_weight: number;
  memory_boost: number;
  top_paths: PathWeight[];
  top_tags: PathWeight[];
  recent_examples: MlExample[];
  ml_dir: string;
  dataset_path: string;
  model_path: string;
  preferences_path: string;
}

export interface ModelInfo {
  id: string;
  label: string;
}

export interface ProviderConnectionView {
  id: string;
  provider_id: string;
  label: string;
  auth_kind: "api_key" | "opencode_account" | "local" | string;
  base_url: string;
  opencode_provider: string;
  models: ModelInfo[];
  has_key: boolean;
  key_hint: string;
  created_at: string;
  updated_at: string;
}

export interface RoleTarget {
  connection_id: string;
  model: string;
}

export interface RoleAssignments {
  orchestrator: RoleTarget | null;
  aedi: RoleTarget | null;
}

export interface DiscoveredSource {
  id: string;
  kind: "opencode_account" | "env_key" | "local_runtime" | string;
  provider_id: string;
  label: string;
  detail: string;
  base_url: string;
  masked_secret: string;
  source_ref: string;
  models: ModelInfo[];
  recommended_role: string;
  connected: boolean;
}

export interface ScanResult {
  sources: DiscoveredSource[];
  scanned_at: string;
  opencode_available: boolean;
  notes: string[];
}

export interface SubAgent {
  id: string;
  name: string;
  description: string;
  system_prompt: string;
  trigger: "review" | "debug" | "qa" | "security" | "enrich" | string;
  enabled: boolean;
  inherit_model: boolean;
  connection_id: string;
  model: string;
  builtin: boolean;
  created_at: string;
  updated_at: string;
}

export interface AediRun {
  id: string;
  kind: string;
  title: string;
  status: string;
  summary: string;
  details: string;
  agents_used: string[];
  model_used: string;
  workspace_path: string | null;
  created_at: string;
  duration_ms: number;
  error: string | null;
}

export interface AediState {
  subagents: SubAgent[];
  runs: AediRun[];
  orchestrator_model: string;
  aedi_model: string;
  aedi_configured: boolean;
  auto_review: boolean;
  auto_enrich: boolean;
  runs_per_hour: number;
  runs_last_hour: number;
}

export interface AediRunResult {
  run: AediRun;
  note_appended: boolean;
}

export interface AiHubView {
  connections: ProviderConnectionView[];
  roles: RoleAssignments;
  has_legacy_key: boolean;
  legacy_provider: ProviderSettings;
  subagents: SubAgent[];
}

export interface ProviderConnectionInput {
  id?: string | null;
  provider_id: string;
  label?: string | null;
  auth_kind?: string | null;
  base_url?: string | null;
  api_key?: string | null;
  models?: ModelInfo[] | null;
  opencode_provider?: string | null;
}

export interface SubAgentInput {
  id?: string | null;
  name: string;
  description?: string | null;
  system_prompt: string;
  trigger?: string | null;
  enabled?: boolean | null;
  inherit_model?: boolean | null;
  connection_id?: string | null;
  model?: string | null;
}

export interface IonityIndexStatus {
  synced_at: string | null;
  docs: number;
  chunks: number;
  source: string;
  categories: string[];
}

export interface IndexDoc {
  id: string;
  title: string;
  content: string;
  url: string;
  category: string;
}

export interface NoteIntegrity {
  path: string;
  folder: string;
  entries: number;
  valid_chain: boolean;
  head_hash: string;
}

export interface IntegrityReport {
  generated_at: string;
  vault_sha256: string;
  vault_bytes: number;
  vector_engine: string;
  vector_dim: number;
  chunk_vectors: number;
  memory_vectors: number;
  vector_index_sha256: string;
  notes: NoteIntegrity[];
  notes_valid: number;
  index_snapshot_docs: number;
  index_snapshot_sha256: string;
  export_format: string;
}

export interface CloudStatus {
  configured: boolean;
  signed_in: boolean;
  email: string;
  name: string;
  picture: string;
  uid: string;
  project_id: string;
  client_id: string;
  has_client_secret: boolean;
  has_firebase_api_key: boolean;
}

export interface CloudBackup {
  id: string;
  label: string;
  created_at: string;
  bytes: number;
  app_version: string;
}

export interface CloudUploadResult {
  id: string;
  created_at: string;
  bytes: number;
  label: string;
}

export interface CloudConfigInput {
  client_id: string;
  client_secret?: string | null;
  firebase_api_key?: string | null;
  project_id: string;
}

export interface McpTestResult {
  ok: boolean;
  tool_called: string | null;
  output: string;
  tools: number;
  protocol: string;
  server: string;
  latency_ms: number;
  message: string;
}

export interface PendingOpen {
  kind: "workspace" | "file" | string;
  path: string;
}

export interface AiSettingsInput {
  provider_style: string;
  base_url: string;
  model: string;
  api_key?: string | null;
  clear_api_key?: boolean;
  embedding_engine: string;
  ollama_url: string;
  ollama_model: string;
  agent_model?: string | null;
}


// ---------------------------------------------------------------------------
// CP-ionity CLI Providers
// ---------------------------------------------------------------------------
export interface CliProviderStatusView {
  id: string;
  name: string;
  category: string;
  logo: string;
  cli_names: string[];
  cli_installed: boolean;
  cli_path: string;
  cli_authenticated: boolean;
  account: string;
  token_configured: boolean;
  token_hint: string;
  env_names: string[];
  state: "green" | "orange" | "red" | string;
  status_label: string;
  message: string;
  https_only: boolean;
  can_cli: boolean;
  can_login: boolean;
  can_token: boolean;
  token_label: string;
  token_placeholder: string;
  token_help: string;
  token_env_names: string[];
  docs_url: string;
  notes: string;
  login_running: boolean;
  last_checked: string | null;
}

export interface CliLoginView {
  provider_id: string;
  running: boolean;
  url: string | null;
  code: string | null;
  output_tail: string;
  message: string;
}

// ---------------------------------------------------------------------------
// SANDBOX
// ---------------------------------------------------------------------------
export interface SandboxFolderGrant {
  path: string;
  mode: "read" | "write" | string;
}

export interface SandboxStatusLine {
  label: string;
  state: "green" | "orange" | "red" | string;
  detail: string;
}

export interface SandboxView {
  id: string;
  name: string;
  root_path: string;
  structure: string[];
  scope: "sandbox" | "folders" | "machine" | string;
  extra_folders: SandboxFolderGrant[];
  copy_groups: string[];
  env_count: number;
  env_names: string[];
  group_counts: Record<string, number>;
  active: boolean;
  root_exists: boolean;
  missing_structure: number;
  status_lines: SandboxStatusLine[];
  created_at: string;
  updated_at: string;
  last_used_at: string | null;
}

export interface SandboxInput {
  id?: string | null;
  name: string;
  root_path?: string | null;
  structure: string[];
  scope?: string | null;
  extra_folders: SandboxFolderGrant[];
  copy_groups: string[];
  recapture_env?: boolean | null;
}
