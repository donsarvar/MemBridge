export type TabId = "clients" | "projects" | "settings";

export interface AppSettings {
  dbPath: string;
  autoBackup: boolean;
  autoRecoveryEnabled: boolean;
  licenseKey: string;
  licenseStatus: "free" | "pro" | string;
  licenseEmail?: string | null;
}

export interface ClientStatus {
  id: string;
  displayName: string;
  format: "json" | "toml" | string;
  configPath: string;
  exists: boolean;
  detectedReason: string;
  configured: boolean;
  state: string;
}

export interface ConnectOutcome {
  clientId: string;
  displayName: string;
  status: "updated" | "unchanged" | "created" | "skipped" | "error" | string;
  backupPath?: string | null;
  message: string;
  configured: boolean;
}

export interface ProjectSummary {
  id: number;
  name: string;
  description: string;
  techStack: string;
  createdAt: string;
  updatedAt: string;
  checkpointCount: number;
  lastSourceAgent?: string | null;
  lastCheckpointAt?: string | null;
}

export interface Checkpoint {
  id: number;
  projectId: number;
  sourceAgent: string;
  summary: string;
  decisions: string[];
  activeFiles: string[];
  nextSteps: string;
  isAutoRecovery: boolean;
  createdAt: string;
}

export interface DbOverview {
  dbPath: string;
  dbExists: boolean;
  projectCount: number;
  totalCheckpoints: number;
}

export interface RecoveryResult {
  recovered: boolean;
  projectName?: string | null;
  checkpointId?: number | null;
  sourceAgent?: string | null;
  sourceFile?: string | null;
  turnsDetected: number;
  summary?: string | null;
  activeFiles: string[];
  message: string;
}
