import React, { useMemo, useState } from "react";
import {
  ArrowLeft,
  Check,
  Clock,
  Copy,
  FileCode2,
  FolderGit2,
  GitCommitHorizontal,
  Layers,
  Search,
  ShieldAlert,
} from "lucide-react";
import {
  formatCheckpointHandoffPrompt,
  formatRelativeTime,
  getAgentBadgeStyle,
} from "../lib/handoff";
import type { Checkpoint, ProjectSummary } from "../types";

interface ProjectsExplorerProps {
  projects: ProjectSummary[];
  selectedProject: ProjectSummary | null;
  checkpoints: Checkpoint[];
  loadingCheckpoints: boolean;
  expanded: boolean;
  onSelectProject: (project: ProjectSummary) => Promise<void>;
  onClearProject: () => void;
}

function CornerStarGlint() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 28 28"
      className="pointer-events-none absolute -right-2.5 -top-2.5 h-7 w-7 text-sky-100 drop-shadow-[0_0_8px_rgba(125,211,252,0.95)]"
      fill="currentColor"
    >
      <path d="M14 0 L16.2 11.8 L28 14 L16.2 16.2 L14 28 L11.8 16.2 L0 14 L11.8 11.8 Z" />
    </svg>
  );
}

export const ProjectsExplorer: React.FC<ProjectsExplorerProps> = ({
  projects,
  selectedProject,
  checkpoints,
  loadingCheckpoints,
  expanded,
  onSelectProject,
  onClearProject,
}) => {
  const [query, setQuery] = useState("");
  const [copiedId, setCopiedId] = useState<number | null>(null);

  const filteredProjects = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.techStack.toLowerCase().includes(q) ||
        (p.lastSourceAgent ?? "").toLowerCase().includes(q)
    );
  }, [projects, query]);

  const handleCopyHandoff = async (
    project: ProjectSummary,
    checkpoint: Checkpoint
  ) => {
    const prompt = formatCheckpointHandoffPrompt(project, checkpoint);
    try {
      await navigator.clipboard.writeText(prompt);
    } catch {
      const el = document.createElement("textarea");
      el.value = prompt;
      document.body.appendChild(el);
      el.select();
      document.execCommand("copy");
      document.body.removeChild(el);
    }
    setCopiedId(checkpoint.id);
    setTimeout(() => {
      setCopiedId((prev) => (prev === checkpoint.id ? null : prev));
    }, 2000);
  };

  if (projects.length === 0) {
    return (
      <div className="glass-card flex flex-col items-center justify-center rounded-2xl border-dashed px-6 py-12 text-center">
        <FolderGit2 className="h-8 w-8 text-sky-300/70" />
        <h3 className="mt-3 text-sm font-semibold text-[#F8FAFC]">
          No projects tracked yet
        </h3>
        <p className="mt-1 max-w-xs text-xs leading-relaxed text-[#8FA3BF]">
          Once Claude, Codex, or Antigravity saves a checkpoint—or the
          background watcher captures an active session—your handoffs will
          appear here automatically.
        </p>
      </div>
    );
  }

  const renderProjectList = () => (
    <div className="space-y-2.5">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#8FA3BF]" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Filter projects or agents..."
          className="glass-card w-full rounded-xl py-2 pl-8 pr-3 text-xs text-[#F8FAFC] placeholder:text-[#8FA3BF]/60 focus:border-sky-400/50 focus:outline-none"
        />
      </div>

      <div className="space-y-2">
        {filteredProjects.map((project, idx) => {
          const isSelected = selectedProject?.id === project.id;
          const isAutoAgent = (project.lastSourceAgent ?? "").endsWith("-auto");
          return (
            <button
              key={project.id}
              type="button"
              onClick={() => void onSelectProject(project)}
              className={`w-full rounded-2xl p-3.5 text-left transition ${
                isSelected || (idx === 0 && !selectedProject)
                  ? "glass-card-featured"
                  : "glass-card hover:border-sky-300/30"
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <span className="truncate font-mono text-xs font-semibold text-[#F8FAFC]">
                  {project.name}
                </span>
                <div className="flex shrink-0 items-center gap-1.5">
                  {isAutoAgent && (
                    <span className="rounded-full border border-sky-400/30 bg-sky-400/15 px-2 py-0.5 text-[10px] font-medium text-sky-200">
                      Auto-Recovered
                    </span>
                  )}
                  {project.lastSourceAgent && (
                    <span
                      className={`rounded-full border px-2 py-0.5 font-mono text-[10px] ${getAgentBadgeStyle(
                        project.lastSourceAgent
                      )}`}
                    >
                      {project.lastSourceAgent}
                    </span>
                  )}
                </div>
              </div>

              {project.techStack && (
                <p className="mt-1 truncate text-[11px] text-[#8FA3BF]">
                  {project.techStack}
                </p>
              )}

              <div className="mt-2.5 flex items-center justify-between text-[11px] text-[#8FA3BF]">
                <span className="inline-flex items-center gap-1">
                  <GitCommitHorizontal className="h-3 w-3 text-sky-300/80" />
                  {project.checkpointCount} checkpoint
                  {project.checkpointCount === 1 ? "" : "s"}
                </span>
                <span className="inline-flex items-center gap-1">
                  <Clock className="h-3 w-3" />
                  {formatRelativeTime(
                    project.lastCheckpointAt ?? project.updatedAt
                  )}
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );

  const renderCheckpointsDetail = (project: ProjectSummary) => (
    <div className="space-y-3">
      <div className="glass-card rounded-2xl p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            {!expanded && (
              <button
                type="button"
                onClick={onClearProject}
                className="mb-2 inline-flex items-center gap-1 text-xs font-medium text-sky-300 hover:text-sky-200"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                All projects
              </button>
            )}
            <h3 className="truncate font-mono text-sm font-semibold text-[#F8FAFC]">
              {project.name}
            </h3>
            {project.description && (
              <p className="mt-1 text-xs text-[#8FA3BF]">{project.description}</p>
            )}
            {project.techStack && (
              <div className="glass-pill mt-2 inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] text-sky-100">
                <Layers className="h-3 w-3 text-sky-300" />
                {project.techStack}
              </div>
            )}
          </div>
          <span className="glass-pill shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-medium text-sky-200">
            {checkpoints.length} saved
          </span>
        </div>
      </div>

      {loadingCheckpoints ? (
        <div className="glass-card rounded-2xl p-6 text-center text-xs text-[#8FA3BF]">
          Loading checkpoints...
        </div>
      ) : checkpoints.length === 0 ? (
        <div className="glass-card rounded-2xl p-6 text-center text-xs text-[#8FA3BF]">
          No checkpoints saved for this project yet.
        </div>
      ) : (
        <div className="space-y-3">
          {checkpoints.map((cp, index) => {
            const isCopied = copiedId === cp.id;
            const isFeatured = index === 0 || cp.isAutoRecovery;
            return (
              <article
                key={cp.id}
                className={`rounded-2xl p-4 ${
                  isFeatured ? "glass-card-featured" : "glass-card"
                }`}
              >
                {index === 0 && <CornerStarGlint />}

                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-sky-200/10 pb-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-semibold text-sky-100">
                      #{cp.id}
                    </span>
                    <span
                      className={`rounded-full border px-2 py-0.5 font-mono text-[11px] font-medium ${getAgentBadgeStyle(
                        cp.sourceAgent
                      )}`}
                    >
                      {cp.sourceAgent}
                    </span>
                    {cp.isAutoRecovery ? (
                      <span className="inline-flex items-center gap-1 rounded-full border border-sky-300/35 bg-sky-400/15 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-sky-100">
                        <ShieldAlert className="h-3 w-3 text-sky-300" />
                        Auto-Recovered
                      </span>
                    ) : index === 0 ? (
                      <span className="rounded-full border border-cyan-300/30 bg-cyan-400/15 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-cyan-200">
                        In progress · Latest
                      </span>
                    ) : null}
                  </div>

                  <div className="flex items-center gap-2">
                    <span
                      className="text-[11px] text-[#8FA3BF]"
                      title={cp.createdAt}
                    >
                      {formatRelativeTime(cp.createdAt)}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopyHandoff(project, cp)}
                      className="glass-pill inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-medium text-[#F8FAFC] transition hover:border-sky-300/45"
                    >
                      {isCopied ? (
                        <>
                          <Check className="h-3 w-3 text-sky-300" />
                          <span className="text-sky-200">Copied!</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3 text-sky-300" />
                          <span>Copy Handoff Prompt</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                <p className="mt-3 whitespace-pre-line text-xs leading-relaxed text-[#F8FAFC]/90">
                  {cp.summary}
                </p>

                {cp.decisions.length > 0 && (
                  <div className="mt-3">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[#8FA3BF]">
                      Decisions
                    </div>
                    <ul className="mt-1 space-y-1 text-xs text-slate-200">
                      {cp.decisions.map((decision, i) => (
                        <li key={i} className="flex items-start gap-2">
                          <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-sky-400 shadow-[0_0_6px_rgba(56,189,248,0.8)]" />
                          <span>{decision}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {cp.activeFiles.length > 0 && (
                  <div className="mt-3">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[#8FA3BF]">
                      Active Files
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {cp.activeFiles.map((file) => (
                        <span
                          key={file}
                          className="glass-pill inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-mono text-[11px] text-sky-100"
                        >
                          <FileCode2 className="h-3 w-3 text-sky-300" />
                          {file}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {cp.nextSteps && (
                  <div className="mt-3 rounded-xl border border-sky-300/15 bg-sky-950/35 p-3">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-sky-300">
                      Next Steps
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-[#F8FAFC]/90">
                      {cp.nextSteps}
                    </p>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );

  if (!expanded) {
    return selectedProject
      ? renderCheckpointsDetail(selectedProject)
      : renderProjectList();
  }

  return (
    <div className="grid grid-cols-12 gap-4">
      <div className="col-span-4">{renderProjectList()}</div>
      <div className="col-span-8">
        {selectedProject ? (
          renderCheckpointsDetail(selectedProject)
        ) : (
          <div className="glass-card flex h-64 items-center justify-center rounded-2xl border-dashed text-xs text-[#8FA3BF]">
            Select a project from the left to inspect checkpoints and copy
            handoff prompts.
          </div>
        )}
      </div>
    </div>
  );
};
