import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type {
  AppSettings,
  Checkpoint,
  ClientStatus,
  ConnectOutcome,
  DbOverview,
  ProjectSummary,
} from "../types";

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export async function getAppSettings(): Promise<AppSettings> {
  if (!isTauriRuntime()) {
    return {
      dbPath: "~/.membridge/memory.db",
      autoBackup: true,
      licenseKey: "",
      licenseStatus: "free",
      licenseEmail: null,
    };
  }
  return invoke<AppSettings>("get_app_settings");
}

export async function saveAppSettings(
  settings: AppSettings
): Promise<AppSettings> {
  return invoke<AppSettings>("save_app_settings", { settings });
}

export async function activateLicense(
  licenseKey: string,
  email?: string
): Promise<AppSettings> {
  return invoke<AppSettings>("activate_license", {
    licenseKey,
    email: email || null,
  });
}

export async function deactivateLicense(): Promise<AppSettings> {
  return invoke<AppSettings>("deactivate_license");
}

export async function getClientStatuses(): Promise<ClientStatus[]> {
  if (!isTauriRuntime()) {
    return [];
  }
  return invoke<ClientStatus[]>("get_client_statuses");
}

export async function connectClients(
  clientIds: string[] | null,
  createAll: boolean
): Promise<ConnectOutcome[]> {
  return invoke<ConnectOutcome[]>("connect_clients", {
    clientIds,
    createAll,
  });
}

export async function getDbOverview(): Promise<DbOverview> {
  if (!isTauriRuntime()) {
    return {
      dbPath: "~/.membridge/memory.db",
      dbExists: false,
      projectCount: 0,
      totalCheckpoints: 0,
    };
  }
  return invoke<DbOverview>("get_db_overview");
}

export async function listProjects(): Promise<ProjectSummary[]> {
  if (!isTauriRuntime()) {
    return [];
  }
  return invoke<ProjectSummary[]>("list_projects");
}

export async function getProjectCheckpoints(
  projectName: string
): Promise<Checkpoint[]> {
  if (!isTauriRuntime()) {
    return [];
  }
  return invoke<Checkpoint[]>("get_project_checkpoints", { projectName });
}

export async function setWindowMode(expanded: boolean): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("set_window_mode", { expanded });
}

export async function onWindowModeChanged(
  handler: (expanded: boolean) => void
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return listen<boolean>("window-mode-changed", (event) => {
    handler(event.payload);
  });
}
