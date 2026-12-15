export interface ProjectRecord {
  id: number;
  name: string;
  description: string;
  tech_stack: string;
  created_at: string;
  updated_at: string;
}

export interface ProjectSummary extends ProjectRecord {
  checkpoint_count: number;
  last_source_agent: string | null;
  last_checkpoint_at: string | null;
}

export interface CheckpointRow {
  id: number;
  project_id: number;
  source_agent: string;
  summary: string;
  decisions_json: string;
  active_files_json: string;
  next_steps: string;
  is_auto_recovery: number;
  created_at: string;
}

export interface CheckpointRecord {
  id: number;
  project_id: number;
  source_agent: string;
  summary: string;
  decisions: string[];
  active_files: string[];
  next_steps: string;
  is_auto_recovery: boolean;
  created_at: string;
}

export interface SaveCheckpointInput {
  project: string;
  source_agent: string;
  summary: string;
  decisions?: string[];
  active_files?: string[];
  next_steps: string;
  description?: string;
  tech_stack?: string;
  is_auto_recovery?: boolean;
}

export interface SaveCheckpointResult {
  project: ProjectRecord;
  checkpoint: CheckpointRecord;
  created_project: boolean;
}

export interface LoadCheckpointResult {
  project: ProjectRecord;
  latest: CheckpointRecord | null;
  history: CheckpointRecord[];
  total_checkpoints: number;
}

export interface ProjectHistoryResult {
  project: ProjectRecord;
  checkpoints: CheckpointRecord[];
  total_checkpoints: number;
}

export type ClientId =
  | "claude-desktop"
  | "claude-code"
  | "codex-cli"
  | "antigravity";

export type ConfigFormat = "json" | "toml";

export interface McpServerCommandSpec {
  command: string;
  args: string[];
  env?: Record<string, string>;
}

export interface ClientTarget {
  id: ClientId;
  displayName: string;
  format: ConfigFormat;
  configPath: string;
  exists: boolean;
  detectedReason: string;
}

export interface ConnectOutcome {
  target: ClientTarget;
  status: "updated" | "unchanged" | "created" | "skipped" | "error";
  backupPath?: string;
  message: string;
}
