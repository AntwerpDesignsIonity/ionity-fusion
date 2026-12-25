import { invoke } from "@tauri-apps/api/core";
import type {
  AediRunResult,
  AediState,
  AiHubView,
  AiSettingsInput,
  Bootstrap,
  CanvasOverview,
  ChatProject,
  ChatSession,
  ChatTask,
  CliResult,
  CloudBackup,
  CloudConfigInput,
  CloudStatus,
  CloudUploadResult,
  CliLoginView,
  CliProviderStatusView,
  AutoSetupResult,
  Dashboard,
  DbProfileInput,
  DbProfileView,
  DbTestResult,
  EnvScanResult,
  ExportResult,
  FilePreview,
  ImportMemoriesResult,
  MlFolderReport,
  MlInsights,
  SandboxInput,
  SandboxView,
  GeoInfo,
  ImportResult,
  IndexDoc,
  IndexReport,
  IntegrityReport,
  IonityFileView,
  IonityIndexStatus,
  LegalDocContent,
  LegalDocMeta,
  LocalFileView,
  McpInstance,
  McpTestResult,
  McpTemplate,
  MemoryInput,
  MemoryView,
  MlStatus,
  NoteView,
  PathGrant,
  PendingOpen,
  PreferencesInput,
  ProjectInput,
  ProviderConnectionInput,
  ProviderConnectionView,
  Relation,
  ScanResult,
  SearchHit,
  SendChatResult,
  Settings,
  SkillDetail,
  SkillRecord,
  SubAgent,
  SubAgentInput,
  TaskInput,
  TaskRunResult,
  TreeEntry,
  WorkspaceSummary,
  EngineInfo,
} from "./types";

async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(command, args);
  } catch (error) {
    if (typeof error === "string") throw new Error(error);
    if (error instanceof Error) throw error;
    throw new Error(String(error));
  }
}

export const api = {
  getBootstrap: () => call<Bootstrap>("get_bootstrap"),
  takePendingOpen: () => call<PendingOpen | null>("take_pending_open"),
  initializeVault: (password: string, acceptLegal: boolean, geoConsent: boolean, requirePassphrase?: boolean) =>
    call<Bootstrap>("initialize_vault", { password, acceptLegal, geoConsent, requirePassphrase: requirePassphrase ?? false }),
  configureVaultLock: (requirePassphrase: boolean, password?: string | null) =>
    call<Bootstrap>("configure_vault_lock", { requirePassphrase, password: password ?? null }),
  unlockVault: (password: string) => call<Bootstrap>("unlock_vault", { password }),
  unlockWithDeviceKey: () => call<Bootstrap>("unlock_with_device_key"),
  lockVault: () => call<void>("lock_vault"),
  refreshGeolocation: () => call<GeoInfo>("refresh_geolocation"),
  updatePreferences: (prefs: PreferencesInput) => call<Bootstrap>("update_preferences", { prefs }),
  setDownloadDir: (path: string | null) => call<Bootstrap>("set_download_dir", { path }),

  // AI provider hub
  getAiHub: () => call<AiHubView>("get_ai_hub"),
  scanAiSources: () => call<ScanResult>("scan_ai_sources"),
  autoSetupAi: () => call<AutoSetupResult>("auto_setup_ai"),
  connectAiSource: (sourceRef: string) => call<ProviderConnectionView>("connect_ai_source", { sourceRef }),
  saveProviderConnection: (input: ProviderConnectionInput) => call<ProviderConnectionView>("save_provider_connection", { input }),
  refreshProviderModels: (id: string) => call<ProviderConnectionView>("refresh_provider_models", { id }),
  deleteProviderConnection: (id: string) => call<AiHubView>("delete_provider_connection", { id }),
  setRole: (role: "orchestrator" | "aedi", connectionId: string | null, model: string | null) =>
    call<AiHubView>("set_role", { role, connectionId, model }),
  testProviderConnection: (connectionId: string, model?: string | null) =>
    call<string>("test_provider_connection", { connectionId, model: model ?? null }),
  testRole: (role: "orchestrator" | "aedi") => call<string>("test_role", { role }),

  // AEDi agent layer & Ionity Index
  getAediState: () => call<AediState>("get_aedi_state"),
  runAedi: (kind: string, workspacePath?: string | null, files?: string[] | null) =>
    call<AediRunResult>("run_aedi", { kind, workspacePath: workspacePath ?? null, files: files ?? null }),
  saveSubagent: (input: SubAgentInput) => call<SubAgent>("save_subagent", { input }),
  toggleSubagent: (id: string, enabled: boolean) => call<SubAgent>("toggle_subagent", { id, enabled }),
  deleteSubagent: (id: string) => call<void>("delete_subagent", { id }),
  syncIonityIndex: () => call<IonityIndexStatus>("sync_ionity_index"),
  getIonityIndexStatus: () => call<IonityIndexStatus>("ionity_index_status"),
  queryIonityIndex: (query: string) => call<IndexDoc[]>("query_ionity_index", { query }),
  getIntegrityReport: () => call<IntegrityReport>("get_integrity_report"),

  // Google Sign-In + Firebase free-tier encrypted cloud backup
  getCloudStatus: () => call<CloudStatus>("get_cloud_status"),
  saveCloudConfig: (input: CloudConfigInput) => call<CloudStatus>("save_cloud_config", { input }),
  googleSignIn: () => call<CloudStatus>("google_sign_in"),
  cloudSignOut: () => call<CloudStatus>("cloud_sign_out"),
  cloudBackup: (passphrase: string, label?: string | null) => call<CloudUploadResult>("cloud_backup", { passphrase, label: label ?? null }),
  cloudListBackups: () => call<CloudBackup[]>("cloud_list_backups"),
  cloudDownloadBackup: (id: string, savePath?: string | null) => call<string>("cloud_download_backup", { id, savePath: savePath ?? null }),
  saveAiSettings: (input: AiSettingsInput) => call<Bootstrap>("save_ai_settings", { input }),
  testProvider: () => call<string>("test_provider"),
  setOpencodePath: (path: string | null) => call<EngineInfo>("set_opencode_path", { path }),
  getEngineInfo: () => call<EngineInfo>("get_engine_info"),
  syncOpencodeConfig: () => call<string>("sync_opencode_config"),
  openExternal: (url: string) => call<void>("open_external_url", { url }),

  getLegalDocuments: () => call<LegalDocMeta[]>("get_legal_documents"),
  readLegalDocument: (id: string) => call<LegalDocContent>("read_legal_document", { id }),

  getDashboard: () => call<Dashboard>("get_dashboard"),
  openWorkspace: (path: string) => call<WorkspaceSummary>("open_workspace", { path }),
  indexWorkspace: (path?: string | null) => call<IndexReport>("index_workspace", { path: path ?? null }),
  getWorkspace: (path?: string | null) => call<WorkspaceSummary>("get_workspace", { path: path ?? null }),
  workspaceTree: (path?: string | null) => call<TreeEntry[]>("workspace_tree", { path: path ?? null }),
  workspaceCreateFolder: (relativePath: string) => call<string>("workspace_create_folder", { relativePath }),
  workspaceCreateFile: (relativePath: string, content: string) => call<string>("workspace_create_file", { relativePath, content }),
  workspaceImportFiles: (paths: string[], targetDir?: string | null) => call<string[]>("workspace_import_files", { paths, targetDir: targetDir ?? null }),
  workspaceRenameEntry: (relativePath: string, newRelativePath: string) => call<string>("workspace_rename_entry", { relativePath, newRelativePath }),
  workspaceDeleteEntry: (relativePath: string) => call<void>("workspace_delete_entry", { relativePath }),
  downloadFileTo: (sourcePath: string, destPath: string) => call<string>("download_file_to", { sourcePath, destPath }),
  scopeAnalyzeFile: (path: string) => call<import("./types").ScopeAnalysis>("scope_analyze_file", { path }),
  scopeHexSlice: (path: string, offset: number, length?: number) => call<import("./types").ScopeHexLine[]>("scope_hex_slice", { path, offset, length: length ?? 2048 }),
  scopeDiffFiles: (pathA: string, pathB: string) => call<import("./types").ScopeDiff>("scope_diff_files", { pathA, pathB }),
  ptySpawn: (cols?: number, rows?: number, cwd?: string | null, title?: string | null) => call<import("./types").PtyInfo>("pty_spawn", { cols: cols ?? 96, rows: rows ?? 24, cwd: cwd ?? null, title: title ?? null }),
  ptyWrite: (id: string, data: string) => call<void>("pty_write", { id, data }),
  ptyResize: (id: string, cols: number, rows: number) => call<void>("pty_resize", { id, cols, rows }),
  ptyKill: (id: string) => call<void>("pty_kill", { id }),
  ptyList: () => call<import("./types").PtyInfo[]>("pty_list"),
  ptyRecentOutput: (id?: string | null, maxChars?: number) => call<string>("pty_recent_output", { id: id ?? null, maxChars: maxChars ?? 4000 }),
  gitStatusSummary: () => call<import("./types").GitStatusSummary>("git_status_summary"),
  gitFileDiff: (relativePath: string) => call<import("./types").GitFileDiff>("git_file_diff", { relativePath }),
  gitRevertFile: (relativePath: string) => call<string>("git_revert_file", { relativePath }),
  checkpointCreate: (label?: string | null) => call<import("./types").CheckpointRecord>("checkpoint_create", { label: label ?? null }),
  checkpointList: () => call<import("./types").CheckpointRecord[]>("checkpoint_list"),
  checkpointRestore: (id: string) => call<string>("checkpoint_restore", { id }),
  missionList: () => call<import("./types").MissionRecord[]>("mission_list"),
  missionSpawn: (title: string, prompt: string, mode?: string, useWorktree?: boolean) => call<import("./types").MissionRecord>("mission_spawn", { title, prompt, mode: mode ?? "agent", useWorktree: useWorktree ?? false }),
  missionCancel: (id: string) => call<void>("mission_cancel", { id }),
  missionDelete: (id: string) => call<import("./types").MissionRecord[]>("mission_delete", { id }),
  browserAgentRun: (url: string, actions?: import("./types").BrowserAction[]) => call<import("./types").BrowserAgentResult>("browser_agent_run", { url, actions: actions ?? [] }),
  workspaceSymbols: (query: string, limit?: number) => call<import("./types").WorkspaceSymbol[]>("workspace_symbols", { query, limit: limit ?? 28 }),
  cancelChatTurn: (sessionId: string) => call<boolean>("cancel_chat_turn", { sessionId }),
  inlineAiAssist: (filePath: string, selection: string, prefix: string, suffix: string, instruction: string) => call<string>("inline_ai_assist", { filePath, selection, prefix, suffix, instruction }),
  workspaceDecodeFile: (relativePath: string) => call<{ kind: string; output: string; saved_path?: string | null }>("workspace_decode_file", { relativePath }),
  workspaceArchiveCreate: (relativePath: string, format?: string) => call<{ path: string; format: string; bytes: number }>("workspace_archive_create", { relativePath, format: format ?? "zip" }),
  workspaceLinkInfo: (relativePath: string) => call<{ relative_path: string; absolute_path: string; file_url: string; exists: boolean }>("workspace_link_info", { relativePath }),
  screenNavigate: (x: number, y: number, click?: boolean) => call<string>("screen_navigate", { x, y, click: click ?? false }),
  screen_screenshot: () => call<{ path: string; width: number; height: number }>("screen_screenshot"),
  screen_ocr_current: () => call<string>("screen_ocr_current"),
  chatReportGet: (sessionId: string) => call<import("./types").ChatReport>("chat_report_get", { sessionId }),
  chatReportSaveFile: (sessionId: string) => call<string>("chat_report_save_file", { sessionId }),
  indexFoldersList: () => call<import("./types").IndexFolderNode[]>("index_folders_list"),
  indexEnsureFolderNote: (relativePath: string, label?: string) => call<string>("index_ensure_folder_note", { relativePath, label: label ?? null }),
  previewStart: (relativePath?: string | null) => call<import("./types").PreviewInfo>("preview_start", { relativePath: relativePath ?? null }),
  previewStop: () => call<boolean>("preview_stop"),
  previewHtmlInline: (html: string, title?: string | null) => call<import("./types").PreviewInfo>("preview_html_inline", { html, title: title ?? null }),
  previewWslStart: (relativePath?: string | null) => call<import("./types").PreviewInfo>("preview_wsl_start", { relativePath: relativePath ?? null }),
  previewWslStop: () => call<number>("preview_wsl_stop"),
  wslStatus: () => call<import("./types").WslStatus>("wsl_status"),
  dropzoneInspect: (path: string) => call<import("./types").DropzoneReport>("dropzone_inspect", { path }),
  dropzoneTestScript: (path: string, timeoutSecs?: number, runId?: string) => call<import("./types").DropzoneTestResult>("dropzone_test_script", { path, timeoutSecs: timeoutSecs ?? 8, runId: runId ?? null }),
  dropzoneStopTest: (id: string) => call<boolean>("dropzone_stop_test", { id }),
  readWorkspaceFile: (relPath: string, path?: string | null) =>
    call<FilePreview>("read_workspace_file", { relPath, path: path ?? null }),
  readIonityFile: (path: string) => call<IonityFileView>("read_ionity_file", { path }),
  readFolderNote: (folder: string) => call<NoteView>("read_folder_note", { folder }),
  appendFolderNote: (folder: string, title: string, details: string, tags?: string[], files?: string[]) =>
    call<NoteView>("append_folder_note", { folder, title, details, tags: tags ?? null, files: files ?? null }),

  ragSearch: (query: string, limit?: number, workspaceOnly?: boolean) =>
    call<SearchHit[]>("rag_search", { query, limit: limit ?? 12, workspaceOnly: workspaceOnly ?? false }),
  listMemories: () => call<MemoryView[]>("list_memories"),
  saveMemory: (input: MemoryInput) => call<MemoryView>("save_memory", { input }),
  deleteMemory: (id: string) => call<void>("delete_memory", { id }),
  getMemoryRelations: () => call<Relation[]>("get_memory_relations"),
  exportVault: (path: string, passphrase: string) => call<ExportResult>("export_vault", { path, passphrase }),
  importVault: (path: string, passphrase: string, merge: boolean) =>
    call<ImportResult>("import_vault", { path, passphrase, merge }),

  listChats: () => call<ChatSession[]>("list_chats"),
  newChat: (projectId?: string | null) => call<ChatSession>("new_chat", { projectId: projectId ?? null }),
  selectChat: (sessionId: string) => call<ChatSession>("select_chat", { sessionId }),
  deleteChat: (sessionId: string) => call<ChatSession[]>("delete_chat", { sessionId }),
  sendChat: (
    sessionId: string,
    message: string,
    mode: "answer" | "plan" | "prep" | "work" | "aedi" | "agent",
    useRag: boolean,
    approved?: boolean,
    attachments?: string[],
    sightText?: string | null,
    effort?: "auto" | "low" | "medium" | "high" | "max",
    horseMode?: boolean,
  ) =>
    call<SendChatResult>("send_chat", {
      sessionId,
      message,
      mode,
      useRag,
      approved: approved ?? false,
      attachments: attachments ?? [],
      sightText: sightText ?? null,
      effort: effort ?? "auto",
      horseMode: horseMode ?? false,
    }),

  // Chat projects and scheduled tasks
  listProjects: () => call<ChatProject[]>("list_projects"),
  saveProject: (input: ProjectInput) => call<ChatProject>("save_project", { input }),
  deleteProject: (id: string) => call<ChatProject[]>("delete_project", { id }),
  setChatProject: (sessionId: string, projectId: string | null) =>
    call<ChatSession>("set_chat_project", { sessionId, projectId }),
  listTasks: () => call<ChatTask[]>("list_tasks"),
  saveTask: (input: TaskInput) => call<ChatTask>("save_task", { input }),
  toggleTask: (id: string, done: boolean) => call<ChatTask>("toggle_task", { id, done }),
  deleteTask: (id: string) => call<ChatTask[]>("delete_task", { id }),
  runTaskNow: (id: string) => call<TaskRunResult>("run_task_now", { id }),
  runDueTasks: () => call<TaskRunResult[]>("run_due_tasks"),

  // Chat Canvas: local files, images, relations and CLI access
  getCanvasOverview: (workspacePath?: string | null) =>
    call<CanvasOverview>("get_canvas_overview", { workspacePath: workspacePath ?? null }),
  readLocalFile: (path: string) => call<LocalFileView>("read_local_file", { path }),
  runLocalCli: (command: string, cwd?: string | null) =>
    call<CliResult>("run_local_cli", { command, cwd: cwd ?? null }),
  openTerminal: (cwd?: string | null) => call<void>("open_terminal", { cwd: cwd ?? null }),

  // In-app browser window with persistent Fusion cookies/sessions
  openAppBrowser: (url: string, title?: string | null) => call<string>("open_app_browser", { url, title: title ?? null }),
  savePastedImage: (dataUrl: string) => call<string>("save_pasted_image", { dataUrl }),
  importMemories: (paths: string[]) => call<ImportMemoriesResult>("import_memories", { paths }),
  publishMlFolder: () => call<MlFolderReport>("publish_ml_folder"),
  getMlInsights: () => call<MlInsights>("get_ml_insights"),

  // Environment, CLI, local AI & database discovery
  envScan: () => call<EnvScanResult>("env_scan"),
  listDbProfiles: () => call<DbProfileView[]>("list_db_profiles"),
  saveDbProfile: (input: DbProfileInput) => call<DbProfileView>("save_db_profile", { input }),
  deleteDbProfile: (id: string) => call<DbProfileView[]>("delete_db_profile", { id }),
  toggleDbProfile: (id: string, enabled: boolean) => call<DbProfileView>("toggle_db_profile", { id, enabled }),
  importEnvDb: (envVar: string, name: string, kind: string) => call<DbProfileView>("import_env_db", { envVar, name, kind }),
  testDbProfile: (id: string) => call<DbTestResult>("test_db_profile", { id }),
  pullOllamaModel: (model: string) => call<string>("pull_ollama_model", { model }),

  // CP-ionity CLI Providers
  cliProvidersList: () => call<CliProviderStatusView[]>("cli_providers_list"),
  cliProviderSaveToken: (providerId: string, token: string) => call<CliProviderStatusView>("cli_provider_save_token", { providerId, token }),
  cliProviderDisconnect: (providerId: string) => call<CliProviderStatusView[]>("cli_provider_disconnect", { providerId }),
  cliProviderLoginStart: (providerId: string) => call<CliLoginView>("cli_provider_login_start", { providerId }),
  cliProviderLoginPoll: (providerId: string) => call<CliLoginView>("cli_provider_login_poll", { providerId }),
  cliProviderLoginCancel: (providerId: string) => call<CliLoginView>("cli_provider_login_cancel", { providerId }),

  // SANDBOX
  sandboxList: () => call<SandboxView[]>("sandbox_list"),
  sandboxSave: (input: SandboxInput) => call<SandboxView>("sandbox_save", { input }),
  sandboxCaptureEnv: (id: string, groups: string[]) => call<SandboxView>("sandbox_capture_env", { id, groups }),
  sandboxApplyStructure: (id: string) => call<SandboxView>("sandbox_apply_structure", { id }),
  sandboxActivate: (id: string, confirmMachine?: boolean) => call<SandboxView[]>("sandbox_activate", { id, confirmMachine: confirmMachine ?? false }),
  sandboxDeactivate: () => call<SandboxView[]>("sandbox_deactivate"),
  sandboxDelete: (id: string) => call<SandboxView[]>("sandbox_delete", { id }),

  // ML feedback & agent path permissions
  recordFeedback: (messageId: string, rating: "up" | "down", note?: string | null) =>
    call<MlStatus>("record_feedback", { messageId, rating, note: note ?? null }),
  getMlStatus: () => call<MlStatus>("get_ml_status"),
  rebuildMlArtifacts: () => call<MlStatus>("rebuild_ml_artifacts"),
  listPathGrants: () => call<PathGrant[]>("list_path_grants"),
  addPathGrant: (path: string, mode: "read" | "write") => call<PathGrant[]>("add_path_grant", { path, mode }),
  removePathGrant: (path: string) => call<PathGrant[]>("remove_path_grant", { path }),

  listSkills: () => call<SkillRecord[]>("list_skills"),
  readSkill: (id: string) => call<SkillDetail>("read_skill", { id }),
  createSkill: (name: string, description: string, instructions: string) =>
    call<SkillRecord>("create_skill", { name, description, instructions }),
  importSkill: (folder: string) => call<SkillRecord>("import_skill", { folder }),
  toggleSkill: (id: string, enabled: boolean) => call<SkillRecord>("toggle_skill", { id, enabled }),
  deleteSkill: (id: string) => call<void>("delete_skill", { id }),

  mcpCatalog: () => call<McpTemplate[]>("mcp_catalog"),
  mcpList: () => call<McpInstance[]>("mcp_list_instances"),
  addMcpConnector: (templateId: string, fields: Record<string, string>, name?: string | null) =>
    call<McpInstance>("add_mcp_connector", { templateId, fields, name: name ?? null }),
  addCustomConnector: (name: string, commandLine: string, env: Record<string, string>) =>
    call<McpInstance>("add_custom_connector", { name, commandLine, env }),
  mcpConnect: (id: string) => call<McpInstance>("mcp_connect", { id }),
  mcpDisconnect: (id: string) => call<McpInstance>("mcp_disconnect", { id }),
  mcpRemove: (id: string) => call<void>("mcp_remove", { id }),
  mcpAutoConnect: () => call<McpInstance[]>("mcp_auto_connect"),
  mcpTestConnection: (id: string) => call<McpTestResult>("mcp_test_connection", { id }),
  mcpCallTool: (id: string, tool: string, args?: Record<string, unknown>) =>
    call<unknown>("mcp_call_tool", { id, tool, arguments: args ?? {} }),
};

export type { Settings };
