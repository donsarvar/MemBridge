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
      setCopiedId(checkpoint.id);
      setTimeout(() => {
        setCopiedId((prev) => (prev === checkpoint.id ? null : prev));
      }, 2000);
    } catch {
      // Fallback textarea copy if clipboard API is restricted
      const el = document.createElement("textarea");
      el.value = prompt;
      document.body.appendChild(el);
      el.select();
      document.execCommand("copy");
      document.body.removeChild(el);
      setCopiedId(checkpoint.id);
      setTimeout(() => {
        setCopiedId((prev) => (prev === checkpoint.id ? null : prev));
      }, 2000);
    }
  };

  if (projects.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-white/[0.1] bg-[#14161b] px-6 py-12 text-center">
        <FolderGit2 className="h-8 w-8 text-zinc-500" />
        <h3 className="mt-3 text-sm font-semibold text-zinc-200">
          No projects tracked yet
        </h3>
        <p className="mt-1 max-w-xs text-xs leading-relaxed text-zinc-400">
          Once Claude, Codex, or Antigravity calls{" "}
          <code className="rounded bg-white/[0.06] px-1 py-0.5 font-mono text-zinc-200">
            save_checkpoint
          </code>
          , your project handoffs and decisions will appear here automatically.
        </p>
      </div>
    );
  }

  const renderProjectList = () => (
    <div className="space-y-2.5">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Filter projects or agents..."
          className="w-full rounded-lg border border-white/[0.08] bg-[#14161b] py-1.5 pl-8 pr-3 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-emerald-500/50 focus:outline-none"
        />
      </div>

      <div className="space-y-2">
        {filteredProjects.map((project) => {
          const isSelected = selectedProject?.id === project.id;
          return (
            <button
              key={project.id}
              type="button"
              onClick={() => void onSelectProject(project)}
              className={`w-full rounded-xl border p-3 text-left transition ${
                isSelected
                  ? "border-emerald-500/40 bg-emerald-500/[0.06]"
                  : "border-white/[0.08] bg-[#14161b] hover:border-white/[0.16]"
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <span className="truncate font-mono text-xs font-semibold text-zinc-100">
                  {project.name}
                </span>
                {project.lastSourceAgent && (
                  <span
                    className={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] ${getAgentBadgeStyle(
                      project.lastSourceAgent
                    )}`}
                  >
                    {project.lastSourceAgent}
                  </span>
                )}
              </div>

              {project.techStack && (
                <p className="mt-1 truncate text-[11px] text-zinc-400">
                  {project.techStack}
                </p>
              )}

              <div className="mt-2 flex items-center justify-between text-[11px] text-zinc-500">
                <span className="inline-flex items-center gap-1">
                  <GitCommitHorizontal className="h-3 w-3" />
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
      <div className="rounded-xl border border-white/[0.08] bg-[#14161b] p-3.5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            {!expanded && (
              <button
                type="button"
                onClick={onClearProject}
                className="mb-2 inline-flex items-center gap-1 text-xs font-medium text-zinc-400 hover:text-zinc-200"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                All projects
              </button>
            )}
            <h3 className="truncate font-mono text-sm font-semibold text-zinc-100">
              {project.name}
            </h3>
            {project.description && (
              <p className="mt-1 text-xs text-zinc-400">{project.description}</p>
            )}
            {project.techStack && (
              <div className="mt-2 inline-flex items-center gap-1.5 rounded-md border border-white/[0.08] bg-white/[0.03] px-2 py-0.5 text-[11px] text-zinc-300">
                <Layers className="h-3 w-3 text-zinc-400" />
                {project.techStack}
              </div>
            )}
          </div>
          <span className="shrink-0 rounded-md border border-white/[0.08] bg-white/[0.04] px-2 py-0.5 text-[11px] text-zinc-300">
            {checkpoints.length} saved
          </span>
        </div>
      </div>

      {loadingCheckpoints ? (
        <div className="rounded-xl border border-white/[0.08] bg-[#14161b] p-6 text-center text-xs text-zinc-400">
          Loading checkpoints...
        </div>
      ) : checkpoints.length === 0 ? (
        <div className="rounded-xl border border-white/[0.08] bg-[#14161b] p-6 text-center text-xs text-zinc-400">
          No checkpoints saved for this project yet.
        </div>
      ) : (
        <div className="space-y-3">
          {checkpoints.map((cp, index) => {
            const isCopied = copiedId === cp.id;
            return (
              <article
                key={cp.id}
                className="rounded-xl border border-white/[0.08] bg-[#14161b] p-3.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] pb-2.5">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-semibold text-zinc-300">
                      #{cp.id}
                    </span>
                    <span
                      className={`rounded border px-1.5 py-0.5 font-mono text-[11px] font-medium ${getAgentBadgeStyle(
                        cp.sourceAgent
                      )}`}
                    >
                      {cp.sourceAgent}
                    </span>
                    {index === 0 && (
                      <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-300">
                        Latest
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <span
                      className="text-[11px] text-zinc-500"
                      title={cp.createdAt}
                    >
                      {formatRelativeTime(cp.createdAt)}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopyHandoff(project, cp)}
                      className="inline-flex items-center gap-1 rounded-lg border border-white/[0.1] bg-white/[0.05] px-2.5 py-1 text-[11px] font-medium text-zinc-100 transition hover:bg-white/[0.1]"
                    >
                      {isCopied ? (
                        <>
                          <Check className="h-3 w-3 text-emerald-400" />
                          <span className="text-emerald-300">Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3 text-zinc-400" />
                          <span>Copy Handoff Prompt</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                <p className="mt-2.5 text-xs leading-relaxed text-zinc-200">
                  {cp.summary}
                </p>

                {cp.decisions.length > 0 && (
                  <div className="mt-3">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                      Decisions
                    </div>
                    <ul className="mt-1 space-y-1 text-xs text-zinc-300">
                      {cp.decisions.map((decision, i) => (
                        <li key={i} className="flex items-start gap-1.5">
                          <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-emerald-400" />
                          <span>{decision}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {cp.activeFiles.length > 0 && (
                  <div className="mt-3">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                      Active Files
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {cp.activeFiles.map((file) => (
                        <span
                          key={file}
                          className="inline-flex items-center gap-1 rounded-md border border-white/[0.08] bg-white/[0.03] px-2 py-0.5 font-mono text-[11px] text-zinc-300"
                        >
                          <FileCode2 className="h-3 w-3 text-zinc-500" />
                          {file}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {cp.nextSteps && (
                  <div className="mt-3 rounded-lg border border-white/[0.06] bg-white/[0.02] p-2.5">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                      Next Steps
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-zinc-200">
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
          <div className="flex h-64 items-center justify-center rounded-xl border border-dashed border-white/[0.08] bg-[#14161b] text-xs text-zinc-500">
            Select a project from the left to inspect checkpoints and copy handoff prompts.
          </div>
        )}
      </div>
    </div>
  );
};
