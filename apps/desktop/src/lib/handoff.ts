import type { Checkpoint, ProjectSummary } from "../types";

export function formatCheckpointHandoffPrompt(
  project: ProjectSummary,
  checkpoint: Checkpoint
): string {
  const recoveryTag = checkpoint.isAutoRecovery ? " [Auto-Recovered]" : "";
  const lines: string[] = [
    `# Context Handoff: ${project.name}${recoveryTag}`,
    `Resuming from **${checkpoint.sourceAgent}** (Checkpoint #${checkpoint.id}, saved ${checkpoint.createdAt}).`,
  ];

  if (project.techStack) {
    lines.push(`- **Tech Stack:** ${project.techStack}`);
  }
  if (project.description) {
    lines.push(`- **Project Description:** ${project.description}`);
  }

  lines.push("", "## Current State", checkpoint.summary);

  if (checkpoint.decisions.length > 0) {
    lines.push("", "## Architectural Decisions");
    for (const decision of checkpoint.decisions) {
      lines.push(`- ${decision}`);
    }
  }

  if (checkpoint.activeFiles.length > 0) {
    lines.push("", "## Active Files");
    for (const file of checkpoint.activeFiles) {
      lines.push(`- \`${file}\``);
    }
  }

  lines.push(
    "",
    "## Next Steps",
    checkpoint.nextSteps || "Review current state and continue implementation.",
    "",
    "Please acknowledge this context and proceed directly with the Next Steps."
  );

  return lines.join("\n");
}

export function formatRelativeTime(isoDate?: string | null): string {
  if (!isoDate) return "—";
  const parsed = Date.parse(isoDate);
  if (Number.isNaN(parsed)) return isoDate;

  const diffSec = Math.floor((Date.now() - parsed) / 1000);
  if (diffSec < 60) return "just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 30) return `${diffDays}d ago`;
  return new Date(parsed).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

export function getAgentBadgeStyle(agent?: string | null): string {
  const normalized = (agent ?? "").toLowerCase();
  if (normalized.includes("claude")) {
    return "bg-amber-400/10 text-amber-200 border-amber-300/25";
  }
  if (normalized.includes("codex") || normalized.includes("openai") || normalized.includes("gpt")) {
    return "bg-cyan-400/10 text-cyan-200 border-cyan-300/25";
  }
  if (normalized.includes("antigravity") || normalized.includes("gemini")) {
    return "bg-sky-400/15 text-sky-200 border-sky-300/30";
  }
  return "bg-slate-400/10 text-slate-200 border-slate-300/20";
}
