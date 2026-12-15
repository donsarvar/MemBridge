import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  MemBridgeDB,
  normalizeAgentName,
  normalizeProjectSlug,
} from "../src/db/database.js";

describe("MemBridgeDB", () => {
  let tmpDir: string;
  let dbPath: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "membridge-db-test-"));
    dbPath = path.join(tmpDir, "memory.db");
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("normalizes project slugs and agent names", () => {
    expect(normalizeProjectSlug("  MemBridge MVP! ")).toBe("membridge-mvp");
    expect(normalizeProjectSlug("acme_api__v2")).toBe("acme-api-v2");
    expect(normalizeAgentName("  Claude Code ")).toBe("claude code");
    expect(() => normalizeProjectSlug("   ---  ")).toThrow();
    expect(() => normalizeAgentName("   ")).toThrow();
  });

  it("creates projects, saves checkpoints, and preserves metadata updates", async () => {
    const db = await MemBridgeDB.open(dbPath);
    try {
      const first = db.saveCheckpoint({
        project: "MemBridge Core",
        source_agent: "claude",
        summary: "Scaffolded TypeScript project and SQLite schema.",
        decisions: ["Use sql.js for zero native deps", "Use stdio MCP transport"],
        active_files: ["src/db/database.ts", "src/db/schema.ts"],
        next_steps: "Implement MCP server tool handlers.",
        description: "Cross-AI persistent memory MCP server",
        tech_stack: "TypeScript, Node.js, sql.js",
      });

      expect(first.created_project).toBe(true);
      expect(first.project.name).toBe("membridge-core");
      expect(first.project.tech_stack).toBe("TypeScript, Node.js, sql.js");
      expect(first.checkpoint.id).toBe(1);
      expect(first.checkpoint.source_agent).toBe("claude");
      expect(first.checkpoint.decisions).toEqual([
        "Use sql.js for zero native deps",
        "Use stdio MCP transport",
      ]);

      const second = db.saveCheckpoint({
        project: "membridge-core",
        source_agent: "codex",
        summary: "Implemented MCP server tools and CLI connect.",
        decisions: ["Preserve .bak backups before injecting configs"],
        active_files: ["src/server/mcp.ts", "src/cli/injector.ts"],
        next_steps: "Write unit tests for all modules.",
      });

      expect(second.created_project).toBe(false);
      expect(second.project.description).toBe("Cross-AI persistent memory MCP server");
      expect(second.checkpoint.id).toBe(2);
      expect(second.checkpoint.source_agent).toBe("codex");

      const loaded = db.loadCheckpoint("membridge-core", 5);
      expect(loaded).not.toBeNull();
      expect(loaded?.total_checkpoints).toBe(2);
      expect(loaded?.latest?.id).toBe(2);
      expect(loaded?.history).toHaveLength(1);
      expect(loaded?.history[0].id).toBe(1);
    } finally {
      db.close();
    }
  });

  it("syncs checkpoints written by another process/instance from disk", async () => {
    const readerDb = await MemBridgeDB.open(dbPath);
    const writerDb = await MemBridgeDB.open(dbPath);

    try {
      expect(readerDb.listProjects()).toHaveLength(0);

      writerDb.saveCheckpoint({
        project: "sync-demo",
        source_agent: "antigravity",
        summary: "Initial handoff written by writer instance.",
        next_steps: "Verify reader instance reloads automatically.",
      });

      const projects = readerDb.listProjects();
      expect(projects).toHaveLength(1);
      expect(projects[0].name).toBe("sync-demo");
      expect(projects[0].last_source_agent).toBe("antigravity");

      const loaded = readerDb.loadCheckpoint("sync-demo");
      expect(loaded?.latest?.summary).toBe(
        "Initial handoff written by writer instance."
      );
    } finally {
      readerDb.close();
      writerDb.close();
    }
  });

  it("returns chronological and paginated project history", async () => {
    const db = await MemBridgeDB.open(dbPath);
    try {
      for (const agent of ["claude", "codex", "antigravity"]) {
        db.saveCheckpoint({
          project: "timeline-app",
          source_agent: agent,
          summary: `Step by ${agent}`,
          next_steps: `Next after ${agent}`,
        });
      }

      const asc = db.getProjectHistory("timeline-app");
      expect(asc?.total_checkpoints).toBe(3);
      expect(asc?.checkpoints.map((c) => c.source_agent)).toEqual([
        "claude",
        "codex",
        "antigravity",
      ]);

      const paged = db.getProjectHistory("timeline-app", {
        order: "desc",
        limit: 2,
        offset: 1,
      });
      expect(paged?.checkpoints.map((c) => c.source_agent)).toEqual([
        "codex",
        "claude",
      ]);
    } finally {
      db.close();
    }
  });

  it("persists is_auto_recovery and migrates legacy databases without the column", async () => {
    const initSqlJs = (await import("sql.js")).default;
    const SQL = await initSqlJs();
    const legacy = new SQL.Database();
    legacy.exec(`
      CREATE TABLE projects (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE,
        description TEXT NOT NULL DEFAULT '',
        tech_stack TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE checkpoints (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        project_id INTEGER NOT NULL,
        source_agent TEXT NOT NULL,
        summary TEXT NOT NULL,
        decisions_json TEXT NOT NULL DEFAULT '[]',
        active_files_json TEXT NOT NULL DEFAULT '[]',
        next_steps TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );
      INSERT INTO projects (name, created_at, updated_at) VALUES ('legacy-app', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
      INSERT INTO checkpoints (project_id, source_agent, summary, next_steps, created_at)
        VALUES (1, 'claude', 'Legacy manual checkpoint', 'Continue', '2026-01-01T00:00:00Z');
    `);
    fs.writeFileSync(dbPath, Buffer.from(legacy.export()));
    legacy.close();

    const db = await MemBridgeDB.open(dbPath);
    try {
      const legacyLoaded = db.loadCheckpoint("legacy-app");
      expect(legacyLoaded?.latest?.is_auto_recovery).toBe(false);

      const autoSaved = db.saveCheckpoint({
        project: "legacy-app",
        source_agent: "claude-auto",
        summary: "[Auto-Recovery] Captured before 5-hour limit.",
        next_steps: "Resume with another account.",
        is_auto_recovery: true,
      });
      expect(autoSaved.checkpoint.is_auto_recovery).toBe(true);

      const loaded = db.loadCheckpoint("legacy-app", 5);
      expect(loaded?.latest?.is_auto_recovery).toBe(true);
      expect(loaded?.history[0].is_auto_recovery).toBe(false);
    } finally {
      db.close();
    }
  });
});
