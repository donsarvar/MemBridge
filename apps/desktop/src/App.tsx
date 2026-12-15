import { useCallback, useEffect, useState } from "react";
import {
  FolderKanban,
  LifeBuoy,
  Link2,
  Maximize2,
  Minimize2,
  RefreshCw,
  Settings,
} from "lucide-react";
import { ClientsHub } from "./components/ClientsHub";
import { ProjectsExplorer } from "./components/ProjectsExplorer";
import { SettingsPanel } from "./components/SettingsPanel";
import {
  activateLicense,
  connectClients,
  deactivateLicense,
  getAppSettings,
  getClientStatuses,
  getDbOverview,
  getProjectCheckpoints,
  isTauriRuntime,
  listProjects,
  onAutoRecoveryUpdated,
  onWindowModeChanged,
  recoverLatestSession,
  saveAppSettings,
  setWindowMode,
} from "./lib/tauri";
import type {
  AppSettings,
  Checkpoint,
  ClientStatus,
  ConnectOutcome,
  DbOverview,
  ProjectSummary,
  RecoveryResult,
  TabId,
} from "./types";

const DEFAULT_SETTINGS: AppSettings = {
  dbPath: "~/.membridge/memory.db",
  autoBackup: true,
  autoRecoveryEnabled: true,
  licenseKey: "",
  licenseStatus: "free",
  licenseEmail: null,
};

export function App() {
  const [activeTab, setActiveTab] = useState<TabId>("clients");
  const [expanded, setExpanded] = useState(false);

  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [dbOverview, setDbOverview] = useState<DbOverview>({
    dbPath: "~/.membridge/memory.db",
    dbExists: false,
    projectCount: 0,
    totalCheckpoints: 0,
  });
  const [clients, setClients] = useState<ClientStatus[]>([]);
  const [loadingClients, setLoadingClients] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const [recoveryNotice, setRecoveryNotice] = useState<RecoveryResult | null>(
    null
  );

  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [selectedProject, setSelectedProject] = useState<ProjectSummary | null>(
    null
  );
  const [checkpoints, setCheckpoints] = useState<Checkpoint[]>([]);
  const [loadingCheckpoints, setLoadingCheckpoints] = useState(false);

  const refreshAll = useCallback(async () => {
    setLoadingClients(true);
    try {
      const [nextSettings, nextOverview, nextClients, nextProjects] =
        await Promise.all([
          getAppSettings(),
          getDbOverview(),
          getClientStatuses(),
          listProjects(),
        ]);

      setSettings(nextSettings);
      setDbOverview(nextOverview);
      setClients(nextClients);
      setProjects(nextProjects);

      if (selectedProject) {
        const updated = nextProjects.find((p) => p.id === selectedProject.id);
        if (updated) {
          setSelectedProject(updated);
          const cps = await getProjectCheckpoints(updated.name);
          setCheckpoints(cps);
        }
      }
    } finally {
      setLoadingClients(false);
    }
  }, [selectedProject]);

  useEffect(() => {
    void refreshAll();
    let unlistenMode: (() => void) | undefined;
    let unlistenRecovery: (() => void) | undefined;

    void onWindowModeChanged((isExpanded) => {
      setExpanded(isExpanded);
    }).then((fn) => {
      unlistenMode = fn;
    });

    void onAutoRecoveryUpdated(() => {
      void refreshAll();
    }).then((fn) => {
      unlistenRecovery = fn;
    });

    return () => {
      unlistenMode?.();
      unlistenRecovery?.();
    };
  }, []);

  const handleToggleExpand = async () => {
    const next = !expanded;
    setExpanded(next);
    await setWindowMode(next);
    if (
      next &&
      activeTab === "projects" &&
      !selectedProject &&
      projects.length > 0
    ) {
      await handleSelectProject(projects[0]);
    }
  };

  const handleConnect = async (
    clientIds: string[] | null,
    createAll: boolean
  ): Promise<ConnectOutcome[]> => {
    const outcomes = await connectClients(clientIds, createAll);
    const updatedClients = await getClientStatuses();
    setClients(updatedClients);
    return outcomes;
  };

  const handleSelectProject = async (project: ProjectSummary) => {
    setSelectedProject(project);
    setLoadingCheckpoints(true);
    try {
      const cps = await getProjectCheckpoints(project.name);
      setCheckpoints(cps);
    } finally {
      setLoadingCheckpoints(false);
    }
  };

  const handleRecoverLatest = async () => {
    setRecovering(true);
    setRecoveryNotice(null);
    try {
      const res = await recoverLatestSession();
      setRecoveryNotice(res);
      if (res.recovered && res.projectName) {
        const [nextOverview, nextProjects] = await Promise.all([
          getDbOverview(),
          listProjects(),
        ]);
        setDbOverview(nextOverview);
        setProjects(nextProjects);
        const match = nextProjects.find((p) => p.name === res.projectName);
        if (match) {
          setActiveTab("projects");
          await handleSelectProject(match);
        }
      }
    } finally {
      setRecovering(false);
    }
  };

  const handleSaveSettings = async (next: AppSettings) => {
    const saved = await saveAppSettings(next);
    setSettings(saved);
    const [overview, nextProjects] = await Promise.all([
      getDbOverview(),
      listProjects(),
    ]);
    setDbOverview(overview);
    setProjects(nextProjects);
  };

  const handleToggleFooterWatcher = async () => {
    await handleSaveSettings({
      ...settings,
      autoRecoveryEnabled: !settings.autoRecoveryEnabled,
    });
  };

  const handleActivateLicense = async (key: string, email?: string) => {
    const updated = await activateLicense(key, email);
    setSettings(updated);
  };

  const handleDeactivateLicense = async () => {
    const updated = await deactivateLicense();
    setSettings(updated);
  };

  const connectedCount = clients.filter((c) => c.configured).length;

  return (
    <div className="membridge-atmosphere relative flex h-screen flex-col overflow-hidden text-[#F8FAFC]">
      <div className="membridge-noise absolute inset-0 z-0" />

      {/* Luminous Azure Glass Header Banner */}
      <header className="glass-header relative z-10 px-4 py-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="glass-pill flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border-sky-300/35">
              <span
                className={`h-2.5 w-2.5 rounded-full ${
                  settings.autoRecoveryEnabled
                    ? "animate-pulse bg-sky-300 shadow-[0_0_10px_rgba(125,211,252,0.95)]"
                    : "bg-slate-400"
                }`}
              />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-sm font-semibold tracking-tight text-[#F8FAFC]">
                  MemBridge
                </h1>
                {settings.licenseStatus === "pro" && (
                  <span className="rounded-full border border-sky-300/40 bg-sky-400/20 px-2 py-0.2 text-[10px] font-semibold uppercase tracking-wide text-sky-100">
                    Pro
                  </span>
                )}
              </div>
              <p className="truncate text-[11px] text-sky-100/75">
                {settings.autoRecoveryEnabled
                  ? "Watcher active · Zero-loss guard"
                  : "Watcher paused"}{" "}
                · {connectedCount}/4 linked
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => void handleRecoverLatest()}
              disabled={recovering}
              className="glass-pill inline-flex items-center gap-1.5 rounded-full border-sky-300/35 bg-sky-400/15 px-2.5 py-1.5 text-[11px] font-semibold text-sky-100 transition hover:bg-sky-400/25 disabled:opacity-50"
              title="Recover context from latest Claude/Codex local session log"
            >
              <LifeBuoy
                className={`h-3.5 w-3.5 text-sky-300 ${
                  recovering ? "animate-spin" : ""
                }`}
              />
              <span>
                {recovering
                  ? "Recovering..."
                  : expanded
                    ? "Recover Last Session"
                    : "Recover"}
              </span>
            </button>

            <button
              type="button"
              onClick={() => void refreshAll()}
              className="glass-pill rounded-full p-1.5 text-sky-100/80 transition hover:text-white"
              title="Sync database & client statuses"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loadingClients ? "animate-spin" : ""}`}
              />
            </button>

            <button
              type="button"
              onClick={() => void handleToggleExpand()}
              className="glass-pill inline-flex items-center gap-1 rounded-full px-2.5 py-1.5 text-[11px] font-medium text-[#F8FAFC] transition hover:border-sky-300/40"
              title={
                expanded
                  ? "Switch to compact tray popover"
                  : "Expand to full dashboard"
              }
            >
              {expanded ? (
                <>
                  <Minimize2 className="h-3.5 w-3.5 text-sky-300" />
                  <span>Compact</span>
                </>
              ) : (
                <>
                  <Maximize2 className="h-3.5 w-3.5 text-sky-300" />
                  <span>Dashboard</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Pill Navigation Tabs */}
        <nav className="mt-3 flex gap-1.5">
          <button
            type="button"
            onClick={() => setActiveTab("clients")}
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition ${
              activeTab === "clients"
                ? "azure-cta text-slate-950 font-semibold"
                : "glass-pill text-[#8FA3BF] hover:text-[#F8FAFC]"
            }`}
          >
            <Link2 className="h-3.5 w-3.5" />
            <span>Clients</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("projects")}
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition ${
              activeTab === "projects"
                ? "azure-cta text-slate-950 font-semibold"
                : "glass-pill text-[#8FA3BF] hover:text-[#F8FAFC]"
            }`}
          >
            <FolderKanban className="h-3.5 w-3.5" />
            <span>Projects</span>
            <span
              className={`rounded-full px-1.5 py-0.2 text-[10px] ${
                activeTab === "projects"
                  ? "bg-slate-950/20 text-slate-950"
                  : "bg-sky-400/15 text-sky-200"
              }`}
            >
              {projects.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("settings")}
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition ${
              activeTab === "settings"
                ? "azure-cta text-slate-950 font-semibold"
                : "glass-pill text-[#8FA3BF] hover:text-[#F8FAFC]"
            }`}
          >
            <Settings className="h-3.5 w-3.5" />
            <span>Settings</span>
          </button>
        </nav>
      </header>

      {/* Main Scrollable Content */}
      <main className="relative z-10 min-h-0 flex-1 overflow-y-auto p-4">
        {!isTauriRuntime() && (
          <div className="glass-card mb-3 rounded-2xl border-amber-300/25 p-3 text-xs text-amber-200">
            Running in browser preview mode. Launch via{" "}
            <code className="font-mono">npm run desktop:dev</code> to connect to
            the Tauri native backend, background watcher, and SQLite database.
          </div>
        )}

        {recoveryNotice && (
          <div
            className={`glass-card mb-3 flex items-start justify-between gap-2 rounded-2xl p-3 text-xs ${
              recoveryNotice.recovered
                ? "border-sky-300/35 text-sky-100"
                : "border-amber-300/30 text-amber-100"
            }`}
          >
            <div className="min-w-0">
              <div className="font-semibold text-[#F8FAFC]">
                {recoveryNotice.recovered
                  ? "Session Context Recovered"
                  : "No New Session Found"}
              </div>
              <p className="mt-0.5 text-[11px] text-[#8FA3BF]">
                {recoveryNotice.message}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setRecoveryNotice(null)}
              className="shrink-0 text-[11px] text-[#8FA3BF] hover:text-white"
            >
              Dismiss
            </button>
          </div>
        )}

        {activeTab === "clients" && (
          <ClientsHub
            clients={clients}
            loading={loadingClients}
            autoBackup={settings.autoBackup}
            autoRecoveryEnabled={settings.autoRecoveryEnabled}
            expanded={expanded}
            onRefresh={refreshAll}
            onConnect={handleConnect}
          />
        )}

        {activeTab === "projects" && (
          <ProjectsExplorer
            projects={projects}
            selectedProject={selectedProject}
            checkpoints={checkpoints}
            loadingCheckpoints={loadingCheckpoints}
            expanded={expanded}
            onSelectProject={handleSelectProject}
            onClearProject={() => {
              setSelectedProject(null);
              setCheckpoints([]);
            }}
          />
        )}

        {activeTab === "settings" && (
          <SettingsPanel
            settings={settings}
            dbOverview={dbOverview}
            onSaveSettings={handleSaveSettings}
            onActivateLicense={handleActivateLicense}
            onDeactivateLicense={handleDeactivateLicense}
          />
        )}
      </main>

      {/* Luminous Glass Footer Bar */}
      <footer className="relative z-10 flex items-center justify-between border-t border-sky-200/12 bg-[#070B14]/80 px-4 py-2.5 backdrop-blur-xl">
        <div className="text-[11px] text-[#8FA3BF]">
          <span className="font-medium text-[#F8FAFC]">
            {dbOverview.totalCheckpoints}
          </span>{" "}
          checkpoints ·{" "}
          <span className="font-medium text-[#F8FAFC]">
            {projects.length}
          </span>{" "}
          projects
        </div>

        <div className="flex items-center gap-2">
          <span className="text-[11px] font-medium text-[#8FA3BF]">
            Auto-Recovery
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={settings.autoRecoveryEnabled}
            aria-label="Toggle Auto-Recovery Watcher"
            onClick={() => void handleToggleFooterWatcher()}
            className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-all duration-200 ${
              settings.autoRecoveryEnabled
                ? "border-sky-300/50 bg-gradient-to-r from-sky-400 to-blue-500 shadow-[0_0_10px_rgba(56,189,248,0.45)]"
                : "border-white/15 bg-slate-800/80"
            }`}
          >
            <span
              className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform duration-200 ${
                settings.autoRecoveryEnabled ? "translate-x-4.5" : "translate-x-0.5"
              }`}
            />
          </button>
        </div>
      </footer>
    </div>
  );
}

export default App;
