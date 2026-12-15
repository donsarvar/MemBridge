import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { MemBridgeDB } from "../db/database.js";
import {
  formatListProjectsMarkdown,
  formatLoadCheckpointMarkdown,
  formatProjectHistoryMarkdown,
  formatSaveCheckpointMarkdown,
} from "./formatters.js";

export const SERVER_INFO = {
  name: "membridge",
  version: "0.1.0",
} as const;

export function createMemBridgeMcpServer(db: MemBridgeDB): McpServer {
  const server = new McpServer(SERVER_INFO);

  server.registerTool(
    "save_checkpoint",
    {
      title: "Save Project Checkpoint",
      description:
        "Save or update the current project state, architectural decisions, active/modified file paths, and exact next steps so another AI assistant or session can resume immediately.",
      inputSchema: {
        project: z
          .string()
          .min(1)
          .describe("Project identifier or slug (e.g., 'membridge', 'acme-api')."),
        source_agent: z
          .string()
          .min(1)
          .describe(
            "Identifier of the AI agent saving the checkpoint (e.g., 'claude', 'codex', 'antigravity')."
          ),
        summary: z
          .string()
          .min(1)
          .describe(
            "Concise summary of current progress, what was completed, and current system state."
          ),
        decisions: z
          .array(z.string())
          .optional()
          .default([])
          .describe("Key architectural or implementation decisions made."),
        active_files: z
          .array(z.string())
          .optional()
          .default([])
          .describe("Paths of files currently relevant or recently modified."),
        next_steps: z
          .string()
          .min(1)
          .describe("Exact, actionable next steps for the resuming AI agent."),
        description: z
          .string()
          .optional()
          .describe("Optional short description of the project."),
        tech_stack: z
          .string()
          .optional()
          .describe("Optional summary of the project's tech stack."),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async (args) => {
      try {
        const result = db.saveCheckpoint({
          project: args.project,
          source_agent: args.source_agent,
          summary: args.summary,
          decisions: args.decisions,
          active_files: args.active_files,
          next_steps: args.next_steps,
          description: args.description,
          tech_stack: args.tech_stack,
        });

        return {
          content: [
            {
              type: "text",
              text: formatSaveCheckpointMarkdown(result),
            },
          ],
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          isError: true,
          content: [{ type: "text", text: `Failed to save checkpoint: ${message}` }],
        };
      }
    }
  );

  server.registerTool(
    "load_checkpoint",
    {
      title: "Load Project Checkpoint",
      description:
        "Retrieve the latest checkpoint (and optional prior checkpoint summaries) for a project in a clean, token-optimized Markdown handoff format.",
      inputSchema: {
        project: z
          .string()
          .min(1)
          .describe("Project identifier or slug to load."),
        history_limit: z
          .number()
          .int()
          .min(0)
          .max(20)
          .optional()
          .default(0)
          .describe(
            "Optional number of prior checkpoints to include as brief context (0-20)."
          ),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      try {
        const result = db.loadCheckpoint(args.project, args.history_limit);
        if (!result) {
          const projects = db.listProjects();
          const available =
            projects.length > 0
              ? ` Available projects: ${projects.map((p) => `\`${p.name}\``).join(", ")}.`
              : " No projects are tracked yet.";
          return {
            content: [
              {
                type: "text",
                text: `Project \`${args.project}\` was not found in MemBridge.${available}`,
              },
            ],
          };
        }

        return {
          content: [
            {
              type: "text",
              text: formatLoadCheckpointMarkdown(result),
            },
          ],
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          isError: true,
          content: [{ type: "text", text: `Failed to load checkpoint: ${message}` }],
        };
      }
    }
  );

  server.registerTool(
    "list_projects",
    {
      title: "List Tracked Projects",
      description:
        "List all tracked projects in MemBridge with their last active timestamp, checkpoint count, and last source agent.",
      inputSchema: {},
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async () => {
      try {
        const projects = db.listProjects();
        return {
          content: [
            {
              type: "text",
              text: formatListProjectsMarkdown(projects),
            },
          ],
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          isError: true,
          content: [{ type: "text", text: `Failed to list projects: ${message}` }],
        };
      }
    }
  );

  server.registerTool(
    "get_project_history",
    {
      title: "Get Project Checkpoint History",
      description:
        "Return chronological checkpoints for a project so you can trace architectural evolution and handoffs across agents.",
      inputSchema: {
        project: z
          .string()
          .min(1)
          .describe("Project identifier or slug."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(100)
          .optional()
          .default(50)
          .describe("Maximum number of checkpoints to return (1-100, default 50)."),
        offset: z
          .number()
          .int()
          .min(0)
          .optional()
          .default(0)
          .describe("Number of checkpoints to skip for pagination."),
        order: z
          .enum(["asc", "desc"])
          .optional()
          .default("asc")
          .describe("Sort order: 'asc' for chronological (default) or 'desc' for newest first."),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      try {
        const result = db.getProjectHistory(args.project, {
          limit: args.limit,
          offset: args.offset,
          order: args.order,
        });

        if (!result) {
          return {
            content: [
              {
                type: "text",
                text: `Project \`${args.project}\` was not found in MemBridge.`,
              },
            ],
          };
        }

        return {
          content: [
            {
              type: "text",
              text: formatProjectHistoryMarkdown(result),
            },
          ],
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          isError: true,
          content: [{ type: "text", text: `Failed to get project history: ${message}` }],
        };
      }
    }
  );

  return server;
}
