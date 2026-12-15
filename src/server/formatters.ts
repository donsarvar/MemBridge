import type {
  LoadCheckpointResult,
  ProjectHistoryResult,
  ProjectSummary,
  SaveCheckpointResult,
} from "../types/index.js";

export function formatSaveCheckpointMarkdown(result: SaveCheckpointResult): string {
  const { project, checkpoint, created_project } = result;
  const lines: string[] = [
    `Checkpoint #${checkpoint.id} saved for project \`${project.name}\`${created_project ? " (new project created)" : ""}.`,
    `- **Agent:** \`${checkpoint.source_agent}\` | **Saved:** \`${checkpoint.created_at}\``,
  ];

  if (checkpoint.decisions.length > 0) {
    lines.push(`- **Decisions recorded:** ${checkpoint.decisions.length}`);
  }
  if (checkpoint.active_files.length > 0) {
    lines.push(`- **Active files:** ${checkpoint.active_files.length}`);
  }
  lines.push(`- **Next steps:** ${checkpoint.next_steps || "(none)"}`);

  return lines.join("\n");
}

export function formatLoadCheckpointMarkdown(result: LoadCheckpointResult): string {
  const { project, latest, history, total_checkpoints } = result;
  const lines: string[] = [`# MemBridge Handoff: \`${project.name}\``];

  if (!latest) {
    lines.push(`- **Status:** Project exists, no checkpoints saved yet.`);
    if (project.tech_stack) lines.push(`- **Tech Stack:** ${project.tech_stack}`);
    if (project.description) lines.push(`- **Description:** ${project.description}`);
    return lines.join("\n");
  }

  lines.push(
    `- **Last Agent:** \`${latest.source_agent}\` | **Checkpoint:** #${latest.id} (${total_checkpoints} total) | **Saved:** \`${latest.created_at}\``
  );
  if (project.tech_stack) {
    lines.push(`- **Tech Stack:** ${project.tech_stack}`);
  }
  if (project.description) {
    lines.push(`- **Description:** ${project.description}`);
  }

  lines.push("", "## Current State", latest.summary);

  if (latest.decisions.length > 0) {
    lines.push("", "## Architectural Decisions");
    for (const decision of latest.decisions) {
      lines.push(`- ${decision}`);
    }
  }

  if (latest.active_files.length > 0) {
    lines.push("", "## Active Files");
    for (const filePath of latest.active_files) {
      lines.push(`- \`${filePath}\``);
    }
  }

  lines.push("", "## Next Steps", latest.next_steps || "_No next steps specified._");

  if (history.length > 0) {
    lines.push("", `## Prior Checkpoints (${history.length})`);
    for (const item of history) {
      const compactSummary = item.summary.replace(/\s+/g, " ").trim();
      lines.push(
        `- **#${item.id}** \`${item.created_at}\` (\`${item.source_agent}\`): ${compactSummary}`
      );
    }
  }

  return lines.join("\n");
}

export function formatListProjectsMarkdown(projects: ProjectSummary[]): string {
  if (projects.length === 0) {
    return "No tracked projects found in MemBridge yet. Call `save_checkpoint` to create the first project checkpoint.";
  }

  const lines: string[] = [
    `# Tracked MemBridge Projects (${projects.length})`,
    "",
    "| Project | Last Agent | Checkpoints | Last Active | Tech Stack |",
    "| --- | --- | ---: | --- | --- |",
  ];

  for (const p of projects) {
    const agent = p.last_source_agent ? `\`${p.last_source_agent}\`` : "-";
    const lastActive = p.last_checkpoint_at ?? p.updated_at;
    const stack = p.tech_stack ? p.tech_stack.replace(/\|/g, "\\|") : "-";
    lines.push(
      `| \`${p.name}\` | ${agent} | ${p.checkpoint_count} | \`${lastActive}\` | ${stack} |`
    );
  }

  return lines.join("\n");
}

export function formatProjectHistoryMarkdown(result: ProjectHistoryResult): string {
  const { project, checkpoints, total_checkpoints } = result;
  const lines: string[] = [
    `# Project History: \`${project.name}\` (${checkpoints.length}/${total_checkpoints} checkpoints)`,
  ];

  if (project.tech_stack) {
    lines.push(`- **Tech Stack:** ${project.tech_stack}`);
  }
  if (project.description) {
    lines.push(`- **Description:** ${project.description}`);
  }

  if (checkpoints.length === 0) {
    lines.push("", "_No checkpoints recorded for this project yet._");
    return lines.join("\n");
  }

  for (const cp of checkpoints) {
    lines.push(
      "",
      `## #${cp.id} — \`${cp.source_agent}\` (\`${cp.created_at}\`)`,
      cp.summary
    );
    if (cp.decisions.length > 0) {
      lines.push("**Decisions:**");
      for (const d of cp.decisions) {
        lines.push(`- ${d}`);
      }
    }
    if (cp.active_files.length > 0) {
      lines.push(
        `**Active Files:** ${cp.active_files.map((f) => `\`${f}\``).join(", ")}`
      );
    }
    if (cp.next_steps) {
      lines.push(`**Next Steps:** ${cp.next_steps}`);
    }
  }

  return lines.join("\n");
}
