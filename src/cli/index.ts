#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Command } from "commander";
import { MemBridgeDB, resolveDefaultDbPath } from "../db/database.js";
import {
  formatListProjectsMarkdown,
  formatLoadCheckpointMarkdown,
} from "../server/formatters.js";
import { startStdioServer } from "../server/index.js";
import type { ClientId, McpServerCommandSpec } from "../types/index.js";
import { connectTargets, isServerConfiguredInFile } from "./injector.js";
import { ALL_CLIENT_IDS, detectClientTargets } from "./targets.js";

export function resolveDefaultServerCommand(): McpServerCommandSpec {
  const currentFile = fileURLToPath(import.meta.url);
  const currentDir = path.dirname(currentFile);
  // When compiled, dist/cli/index.js -> dist/server/index.js
  const compiledServer = path.resolve(currentDir, "../server/index.js");
  if (fs.existsSync(compiledServer)) {
    return {
      command: process.execPath,
      args: [compiledServer],
    };
  }
  return {
    command: "npx",
    args: ["-y", "membridge", "serve"],
  };
}

export function buildCli(): Command {
  const program = new Command();

  program
    .name("membridge")
    .description(
      "Universal cross-AI persistent memory and context handoff MCP server & CLI"
    )
    .version("0.1.0");

  program
    .command("connect")
    .description(
      "Auto-detect and inject MemBridge MCP server config into Claude Desktop, Claude Code, Codex CLI, and Antigravity"
    )
    .option(
      "-c, --client <clients...>",
      `Target specific client(s): ${ALL_CLIENT_IDS.join(", ")}`
    )
    .option(
      "-a, --all",
      "Create/configure all supported client config files even if not yet detected",
      false
    )
    .option(
      "--npx",
      "Configure clients to launch MemBridge via `npx -y membridge serve` instead of the local Node entrypoint",
      false
    )
    .option("--command <cmd>", "Override the MCP server command executable")
    .option(
      "--args <args...>",
      "Override the MCP server command arguments (used with --command)"
    )
    .option(
      "--dry-run",
      "Preview changes without creating backups or writing config files",
      false
    )
    .action(
      (opts: {
        client?: string[];
        all?: boolean;
        npx?: boolean;
        command?: string;
        args?: string[];
        dryRun?: boolean;
      }) => {
        const allTargets = detectClientTargets();
        let selectedTargets = allTargets;
        let explicitClients = false;

        if (opts.client && opts.client.length > 0) {
          explicitClients = true;
          const requested = new Set(opts.client.map((c) => c.toLowerCase()));
          const invalid = [...requested].filter(
            (c) => !ALL_CLIENT_IDS.includes(c as ClientId)
          );
          if (invalid.length > 0) {
            console.error(
              `Unknown client(s): ${invalid.join(", ")}. Valid options: ${ALL_CLIENT_IDS.join(", ")}`
            );
            process.exitCode = 1;
            return;
          }
          selectedTargets = allTargets.filter((t) => requested.has(t.id));
        }

        const spec: McpServerCommandSpec = opts.command
          ? { command: opts.command, args: opts.args ?? [] }
          : opts.npx
            ? { command: "npx", args: ["-y", "membridge", "serve"] }
            : resolveDefaultServerCommand();

        console.log(
          `MemBridge Connect (${opts.dryRun ? "dry-run" : "applying"}):`
        );
        console.log(`Server command: ${spec.command} ${spec.args.join(" ")}\n`);

        const outcomes = connectTargets(selectedTargets, spec, {
          dryRun: opts.dryRun,
          forceAll: Boolean(opts.all),
          createIfMissing: Boolean(opts.all) || explicitClients,
        });

        let hasError = false;
        let touchedOrConfigured = 0;

        for (const outcome of outcomes) {
          const icon =
            outcome.status === "updated" || outcome.status === "created"
              ? "[OK]"
              : outcome.status === "unchanged"
                ? "[OK]"
                : outcome.status === "skipped"
                  ? "[--]"
                  : "[ERR]";

          if (outcome.status === "error") hasError = true;
          if (outcome.status !== "skipped" && outcome.status !== "error") {
            touchedOrConfigured++;
          }

          console.log(
            `${icon} ${outcome.target.displayName} (${outcome.target.id}): ${outcome.message}`
          );
        }

        if (touchedOrConfigured === 0 && !hasError) {
          console.log(
            "\nNo existing AI client configs were detected. Pass `--all` to create config files for all supported clients, or `--client <name>` for a specific client."
          );
        }

        if (hasError) {
          process.exitCode = 1;
        }
      }
    );

  program
    .command("serve")
    .description("Start the MemBridge MCP server over stdio transport")
    .option("--db <path>", "Custom path to SQLite database file")
    .action(async (opts: { db?: string }) => {
      await startStdioServer(opts.db ?? resolveDefaultDbPath());
    });

  program
    .command("status")
    .description(
      "Show MemBridge database stats and connected AI client configuration status"
    )
    .option("--db <path>", "Custom path to SQLite database file")
    .action(async (opts: { db?: string }) => {
      const dbPath = opts.db ?? resolveDefaultDbPath();
      const dbExists = fs.existsSync(dbPath);
      console.log(`Database: ${dbPath} (${dbExists ? "exists" : "not created yet"})`);

      if (dbExists) {
        const db = await MemBridgeDB.open(dbPath);
        try {
          const projects = db.listProjects();
          const totalCheckpoints = projects.reduce(
            (sum, p) => sum + p.checkpoint_count,
            0
          );
          console.log(
            `Tracked projects: ${projects.length} | Total checkpoints: ${totalCheckpoints}`
          );
        } finally {
          db.close();
        }
      }

      console.log("\nAI Client Configs:");
      const targets = detectClientTargets();
      for (const target of targets) {
        const configured = isServerConfiguredInFile(target);
        const state = configured
          ? "CONNECTED"
          : target.exists
            ? "NOT CONFIGURED"
            : target.detectedReason.toUpperCase();
        console.log(
          `- ${target.displayName} (${target.id}): ${state} -> ${target.configPath}`
        );
      }
    });

  program
    .command("projects")
    .description("List all projects stored in MemBridge")
    .option("--db <path>", "Custom path to SQLite database file")
    .action(async (opts: { db?: string }) => {
      const db = await MemBridgeDB.open(opts.db ?? resolveDefaultDbPath());
      try {
        const projects = db.listProjects();
        console.log(formatListProjectsMarkdown(projects));
      } finally {
        db.close();
      }
    });

  program
    .command("inspect <project>")
    .description("Print the latest handoff checkpoint for a project")
    .option("-n, --history <count>", "Number of prior checkpoints to show", "0")
    .option("--db <path>", "Custom path to SQLite database file")
    .action(async (project: string, opts: { history: string; db?: string }) => {
      const db = await MemBridgeDB.open(opts.db ?? resolveDefaultDbPath());
      try {
        const historyLimit = Number.parseInt(opts.history, 10) || 0;
        const result = db.loadCheckpoint(project, historyLimit);
        if (!result) {
          console.error(`Project "${project}" not found.`);
          process.exitCode = 1;
          return;
        }
        console.log(formatLoadCheckpointMarkdown(result));
      } finally {
        db.close();
      }
    });

  return program;
}

const isDirectExecution = (() => {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();

if (isDirectExecution) {
  const program = buildCli();
  program.parseAsync(process.argv).catch((err) => {
    console.error("[membridge] CLI error:", err);
    process.exit(1);
  });
}
