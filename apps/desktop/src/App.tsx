import { useCallback, useEffect, useState } from "react";
import {
  FolderKanban,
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
  onWindowModeChanged,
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
  TabId,
} from "./types";

const DEFAULT_SETTINGS: AppSettings = {
  dbPath: "~/.membridge/memory.db",
  autoBackup: true,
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
    let unlisten: (() => void) | undefined;
    void onWindowModeChanged((isExpanded) => {
      setExpanded(isExpanded);
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      unlisten?.();
    };
  }, []);

  const handleToggleExpand = async () => {
    const next = !expanded;
    setExpanded(next);
    await setWindowMode(next);
    if (next && activeTab === "projects" && !selectedProject && projects.length > 0) {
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

  const handleSaveSettings = async (next: AppSettings) => {
    const saved = await saveAppSettings(next);
    setSettings(saved);
    const overview = await getDbOverview();
    setDbOverview(overview);
    const nextProjects = await listProjects();
    setProjects(nextProjects);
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
    <div className="flex h-screen flex-col bg-[#0e0f12] text-zinc-100">
      {/* Top Bar */}
      <header className="flex items-center justify-between border-b border-white/[0.08] bg-[#12141a] px-4 py-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg border border-emerald-500/30 bg-emerald-500/10">
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-sm font-semibold tracking-tight text-zinc-100">
                MemBridge
              </h1>
              {settings.licenseStatus === "pro" && (
                <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-emerald-300">
                  Pro
                </span>
              )}
            </div>
            <p className="text-[11px] text-zinc-400">
              {connectedCount} clients · {dbOverview.projectCount} projects
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void refreshAll()}
            className="rounded-lg border border-white/[0.08] bg-white/[0.03] p-1.5 text-zinc-400 transition hover:bg-white/[0.08] hover:text-zinc-200"
            title="Sync database & client statuses"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${loadingClients ? "animate-spin" : ""}`}
            />
          </button>

          <button
            type="button"
            onClick={() => void handleToggleExpand()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-white/[0.04] px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-white/[0.08]"
            title={
              expanded ? "Switch to compact tray popover" : "Expand to full dashboard"
            }
          >
            {expanded ? (
              <>
                <Minimize2 className="h-3.5 w-3.5" />
                <span>Compact</span>
              </>
            ) : (
              <>
                <Maximize2 className="h-3.5 w-3.5" />
                <span>Dashboard</span>
              </>
            )}
          </button>
        </div>
      </header>

      {/* Navigation Tabs */}
      <nav className="flex gap-1 border-b border-white/[0.08] bg-[#12141a] px-4 py-2">
        <button
          type="button"
          onClick={() => setActiveTab("clients")}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
            activeTab === "clients"
              ? "bg-white/[0.1] text-zinc-100"
              : "text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200"
          }`}
        >
          <Link2 className="h-3.5 w-3.5" />
          <span>Clients</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("projects")}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
            activeTab === "projects"
              ? "bg-white/[0.1] text-zinc-100"
              : "text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200"
          }`}
        >
          <FolderKanban className="h-3.5 w-3.5" />
          <span>Projects</span>
          <span className="rounded bg-white/[0.08] px-1.5 py-0.2 text-[10px] text-zinc-300">
            {projects.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("settings")}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
            activeTab === "settings"
              ? "bg-white/[0.1] text-zinc-100"
              : "text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200"
          }`}
        >
          <Settings className="h-3.5 w-3.5" />
          <span>Settings</span>
        </button>
      </nav>

      {/* Main Content */}
      <main className="min-h-0 flex-1 overflow-y-auto p-4">
        {!isTauriRuntime() && (
          <div className="mb-3 rounded-xl border border-amber-500/25 bg-amber-500/10 p-2.5 text-xs text-amber-200">
            Running in browser preview mode. Launch via{" "}
            <code className="font-mono">npm run desktop:dev</code> to connect to
            the Tauri native backend and SQLite database.
          </div>
        )}

        {activeTab === "clients" && (
          <ClientsHub
            clients={clients}
            loading={loadingClients}
            autoBackup={settings.autoBackup}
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
    </div>
  );
}

export default App;
