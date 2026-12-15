import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import initSqlJs, { type Database, type SqlJsStatic, type SqlValue } from "sql.js";
import { SCHEMA_SQL } from "./schema.js";
import type {
  CheckpointRecord,
  LoadCheckpointResult,
  ProjectHistoryResult,
  ProjectRecord,
  ProjectSummary,
  SaveCheckpointInput,
  SaveCheckpointResult,
} from "../types/index.js";

let sqlJsPromise: Promise<SqlJsStatic> | null = null;

function getSqlJs(): Promise<SqlJsStatic> {
  if (!sqlJsPromise) {
    sqlJsPromise = initSqlJs();
  }
  return sqlJsPromise;
}

export function resolveDefaultDbPath(): string {
  const override = process.env.MEMBRIDGE_DB_PATH?.trim();
  if (override) {
    return path.resolve(override);
  }
  return path.join(os.homedir(), ".membridge", "memory.db");
}

export function normalizeProjectSlug(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  if (!slug) {
    throw new Error(
      `Invalid project name "${name}": must contain at least one alphanumeric character.`
    );
  }
  return slug;
}

export function normalizeAgentName(agent: string): string {
  const normalized = agent.trim().toLowerCase();
  if (!normalized) {
    throw new Error("source_agent must be a non-empty string.");
  }
  return normalized;
}

function parseJsonStringArray(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.map((item) => String(item));
    }
    return [];
  } catch {
    return [];
  }
}

function sanitizeStringArray(values?: string[]): string[] {
  if (!values) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const val of values) {
    const trimmed = val.trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      result.push(trimmed);
    }
  }
  return result;
}

function rowToObject<T>(columns: string[], row: SqlValue[]): T {
  const obj: Record<string, unknown> = {};
  for (let i = 0; i < columns.length; i++) {
    obj[columns[i]] = row[i];
  }
  return obj as T;
}

function queryAll<T>(
  db: Database,
  sql: string,
  params: SqlValue[] = []
): T[] {
  const stmt = db.prepare(sql);
  try {
    stmt.bind(params);
    const columns = stmt.getColumnNames();
    const results: T[] = [];
    while (stmt.step()) {
      results.push(rowToObject<T>(columns, stmt.get()));
    }
    return results;
  } finally {
    stmt.free();
  }
}

function queryOne<T>(
  db: Database,
  sql: string,
  params: SqlValue[] = []
): T | null {
  const rows = queryAll<T>(db, sql, params);
  return rows.length > 0 ? rows[0] : null;
}

function sleepSync(ms: number): void {
  const shared = new SharedArrayBuffer(4);
  const view = new Int32Array(shared);
  Atomics.wait(view, 0, 0, ms);
}

export class MemBridgeDB {
  private readonly SQL: SqlJsStatic;
  private readonly dbPath: string;
  private db: Database;
  private lastMtimeMs: number = -1;
  private lastSize: number = -1;

  private constructor(SQL: SqlJsStatic, dbPath: string, db: Database) {
    this.SQL = SQL;
    this.dbPath = dbPath;
    this.db = db;
  }

  static async open(dbPath: string = resolveDefaultDbPath()): Promise<MemBridgeDB> {
    const resolvedPath = path.resolve(dbPath);
    const dir = path.dirname(resolvedPath);
    fs.mkdirSync(dir, { recursive: true });

    const SQL = await getSqlJs();
    let db: Database;
    let existed = false;

    if (fs.existsSync(resolvedPath)) {
      const fileBuffer = fs.readFileSync(resolvedPath);
      db = new SQL.Database(fileBuffer);
      existed = true;
    } else {
      db = new SQL.Database();
    }

    const instance = new MemBridgeDB(SQL, resolvedPath, db);
    instance.ensureSchema();

    if (!existed) {
      instance.persistToDisk();
    } else {
      instance.recordDiskStat();
    }

    return instance;
  }

  getDbPath(): string {
    return this.dbPath;
  }

  close(): void {
    this.db.close();
  }

  private ensureSchema(): void {
    this.db.exec(SCHEMA_SQL);
    const cols = queryAll<{ name: string }>(
      this.db,
      `PRAGMA table_info(checkpoints)`
    );
    const hasAutoRecovery = cols.some((c) => c.name === "is_auto_recovery");
    if (!hasAutoRecovery) {
      this.db.run(
        `ALTER TABLE checkpoints ADD COLUMN is_auto_recovery INTEGER NOT NULL DEFAULT 0`
      );
    }
  }

  private recordDiskStat(): void {
    if (fs.existsSync(this.dbPath)) {
      const stat = fs.statSync(this.dbPath);
      this.lastMtimeMs = stat.mtimeMs;
      this.lastSize = stat.size;
    }
  }

  private syncFromDiskIfChanged(): void {
    if (!fs.existsSync(this.dbPath)) {
      return;
    }
    const stat = fs.statSync(this.dbPath);
    if (stat.mtimeMs !== this.lastMtimeMs || stat.size !== this.lastSize) {
      const fileBuffer = fs.readFileSync(this.dbPath);
      const nextDb = new this.SQL.Database(fileBuffer);
      this.db.close();
      this.db = nextDb;
      this.ensureSchema();
      this.lastMtimeMs = stat.mtimeMs;
      this.lastSize = stat.size;
    }
  }

  private withFileLock<T>(fn: () => T): T {
    const lockPath = `${this.dbPath}.lock`;
    const maxAttempts = 50;
    const staleLockAgeMs = 10_000;
    let lockFd: number | null = null;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        lockFd = fs.openSync(lockPath, "wx");
        fs.writeFileSync(lockFd, `${process.pid}:${Date.now()}`);
        break;
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code !== "EEXIST") {
          throw err;
        }
        try {
          const stat = fs.statSync(lockPath);
          if (Date.now() - stat.mtimeMs > staleLockAgeMs) {
            fs.unlinkSync(lockPath);
            continue;
          }
        } catch {
          // Lock disappeared between checks; retry immediately.
          continue;
        }
        sleepSync(20);
      }
    }

    if (lockFd === null) {
      throw new Error(`Timed out waiting for MemBridge database lock at ${lockPath}`);
    }

    try {
      return fn();
    } finally {
      try {
        fs.closeSync(lockFd);
      } catch {
        // ignore close errors
      }
      try {
        fs.unlinkSync(lockPath);
      } catch {
        // ignore unlink errors
      }
    }
  }

  private persistToDisk(): void {
    const dir = path.dirname(this.dbPath);
    fs.mkdirSync(dir, { recursive: true });
    const data = this.db.export();
    const tmpPath = `${this.dbPath}.tmp.${process.pid}.${Date.now()}`;
    fs.writeFileSync(tmpPath, Buffer.from(data));
    fs.renameSync(tmpPath, this.dbPath);
    this.recordDiskStat();
  }

  private mapCheckpointRow(row: {
    id: number;
    project_id: number;
    source_agent: string;
    summary: string;
    decisions_json: string;
    active_files_json: string;
    next_steps: string;
    is_auto_recovery?: number;
    created_at: string;
  }): CheckpointRecord {
    return {
      id: Number(row.id),
      project_id: Number(row.project_id),
      source_agent: row.source_agent,
      summary: row.summary,
      decisions: parseJsonStringArray(row.decisions_json),
      active_files: parseJsonStringArray(row.active_files_json),
      next_steps: row.next_steps,
      is_auto_recovery: Number(row.is_auto_recovery ?? 0) === 1,
      created_at: row.created_at,
    };
  }

  saveCheckpoint(input: SaveCheckpointInput): SaveCheckpointResult {
    const slug = normalizeProjectSlug(input.project);
    const sourceAgent = normalizeAgentName(input.source_agent);
    const summary = input.summary.trim();
    if (!summary) {
      throw new Error("summary must be a non-empty string.");
    }
    const nextSteps = input.next_steps.trim();
    const decisions = sanitizeStringArray(input.decisions);
    const activeFiles = sanitizeStringArray(input.active_files);
    const description = input.description?.trim();
    const techStack = input.tech_stack?.trim();
    const isAutoRecovery = input.is_auto_recovery ? 1 : 0;

    return this.withFileLock(() => {
      this.syncFromDiskIfChanged();
      const now = new Date().toISOString();

      this.db.run("BEGIN TRANSACTION");
      try {
        let project = queryOne<ProjectRecord>(
          this.db,
          `SELECT id, name, description, tech_stack, created_at, updated_at
           FROM projects WHERE name = ?`,
          [slug]
        );

        let createdProject = false;
        if (!project) {
          this.db.run(
            `INSERT INTO projects (name, description, tech_stack, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?)`,
            [slug, description ?? "", techStack ?? "", now, now]
          );
          project = queryOne<ProjectRecord>(
            this.db,
            `SELECT id, name, description, tech_stack, created_at, updated_at
             FROM projects WHERE name = ?`,
            [slug]
          );
          createdProject = true;
        } else {
          const updatedDescription =
            description !== undefined && description !== ""
              ? description
              : project.description;
          const updatedTechStack =
            techStack !== undefined && techStack !== ""
              ? techStack
              : project.tech_stack;

          this.db.run(
            `UPDATE projects
             SET description = ?, tech_stack = ?, updated_at = ?
             WHERE id = ?`,
            [updatedDescription, updatedTechStack, now, project.id]
          );
          project = {
            ...project,
            description: updatedDescription,
            tech_stack: updatedTechStack,
            updated_at: now,
          };
        }

        if (!project) {
          throw new Error(`Failed to resolve project "${slug}" after upsert.`);
        }

        this.db.run(
          `INSERT INTO checkpoints (
             project_id, source_agent, summary, decisions_json, active_files_json, next_steps, is_auto_recovery, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            project.id,
            sourceAgent,
            summary,
            JSON.stringify(decisions),
            JSON.stringify(activeFiles),
            nextSteps,
            isAutoRecovery,
            now,
          ]
        );

        const lastIdRow = queryOne<{ id: number }>(
          this.db,
          `SELECT last_insert_rowid() AS id`
        );
        const checkpointId = Number(lastIdRow?.id ?? 0);

        const checkpointRow = queryOne<{
          id: number;
          project_id: number;
          source_agent: string;
          summary: string;
          decisions_json: string;
          active_files_json: string;
          next_steps: string;
          is_auto_recovery: number;
          created_at: string;
        }>(
          this.db,
          `SELECT id, project_id, source_agent, summary, decisions_json, active_files_json, next_steps, is_auto_recovery, created_at
           FROM checkpoints WHERE id = ?`,
          [checkpointId]
        );

        if (!checkpointRow) {
          throw new Error("Failed to read inserted checkpoint.");
        }

        this.db.run("COMMIT");
        this.persistToDisk();

        return {
          project: {
            ...project,
            id: Number(project.id),
          },
          checkpoint: this.mapCheckpointRow(checkpointRow),
          created_project: createdProject,
        };
      } catch (err) {
        try {
          this.db.run("ROLLBACK");
        } catch {
          // ignore rollback error
        }
        throw err;
      }
    });
  }

  loadCheckpoint(
    projectName: string,
    historyLimit: number = 0
  ): LoadCheckpointResult | null {
    const slug = normalizeProjectSlug(projectName);
    this.syncFromDiskIfChanged();

    const project = queryOne<ProjectRecord>(
      this.db,
      `SELECT id, name, description, tech_stack, created_at, updated_at
       FROM projects WHERE name = ?`,
      [slug]
    );

    if (!project) {
      return null;
    }

    const countRow = queryOne<{ total: number }>(
      this.db,
      `SELECT COUNT(*) AS total FROM checkpoints WHERE project_id = ?`,
      [project.id]
    );
    const totalCheckpoints = Number(countRow?.total ?? 0);

    const safeHistoryLimit = Math.max(0, Math.min(20, Math.floor(historyLimit)));
    const rows = queryAll<{
      id: number;
      project_id: number;
      source_agent: string;
      summary: string;
      decisions_json: string;
      active_files_json: string;
      next_steps: string;
      is_auto_recovery: number;
      created_at: string;
    }>(
      this.db,
      `SELECT id, project_id, source_agent, summary, decisions_json, active_files_json, next_steps, is_auto_recovery, created_at
       FROM checkpoints
       WHERE project_id = ?
       ORDER BY created_at DESC, id DESC
       LIMIT ?`,
      [project.id, 1 + safeHistoryLimit]
    );

    const mapped = rows.map((row) => this.mapCheckpointRow(row));
    return {
      project: { ...project, id: Number(project.id) },
      latest: mapped[0] ?? null,
      history: mapped.slice(1),
      total_checkpoints: totalCheckpoints,
    };
  }

  listProjects(): ProjectSummary[] {
    this.syncFromDiskIfChanged();

    const rows = queryAll<{
      id: number;
      name: string;
      description: string;
      tech_stack: string;
      created_at: string;
      updated_at: string;
      checkpoint_count: number;
      last_source_agent: string | null;
      last_checkpoint_at: string | null;
    }>(
      this.db,
      `SELECT
         p.id,
         p.name,
         p.description,
         p.tech_stack,
         p.created_at,
         p.updated_at,
         (SELECT COUNT(*) FROM checkpoints c WHERE c.project_id = p.id) AS checkpoint_count,
         (SELECT c.source_agent FROM checkpoints c WHERE c.project_id = p.id ORDER BY c.created_at DESC, c.id DESC LIMIT 1) AS last_source_agent,
         (SELECT c.created_at FROM checkpoints c WHERE c.project_id = p.id ORDER BY c.created_at DESC, c.id DESC LIMIT 1) AS last_checkpoint_at
       FROM projects p
       ORDER BY p.updated_at DESC, p.id DESC`
    );

    return rows.map((row) => ({
      id: Number(row.id),
      name: row.name,
      description: row.description,
      tech_stack: row.tech_stack,
      created_at: row.created_at,
      updated_at: row.updated_at,
      checkpoint_count: Number(row.checkpoint_count),
      last_source_agent: row.last_source_agent ?? null,
      last_checkpoint_at: row.last_checkpoint_at ?? null,
    }));
  }

  getProjectHistory(
    projectName: string,
    options: { limit?: number; offset?: number; order?: "asc" | "desc" } = {}
  ): ProjectHistoryResult | null {
    const slug = normalizeProjectSlug(projectName);
    this.syncFromDiskIfChanged();

    const project = queryOne<ProjectRecord>(
      this.db,
      `SELECT id, name, description, tech_stack, created_at, updated_at
       FROM projects WHERE name = ?`,
      [slug]
    );

    if (!project) {
      return null;
    }

    const countRow = queryOne<{ total: number }>(
      this.db,
      `SELECT COUNT(*) AS total FROM checkpoints WHERE project_id = ?`,
      [project.id]
    );
    const totalCheckpoints = Number(countRow?.total ?? 0);

    const limit = Math.max(1, Math.min(100, Math.floor(options.limit ?? 50)));
    const offset = Math.max(0, Math.floor(options.offset ?? 0));
    const direction = options.order === "desc" ? "DESC" : "ASC";

    const rows = queryAll<{
      id: number;
      project_id: number;
      source_agent: string;
      summary: string;
      decisions_json: string;
      active_files_json: string;
      next_steps: string;
      is_auto_recovery: number;
      created_at: string;
    }>(
      this.db,
      `SELECT id, project_id, source_agent, summary, decisions_json, active_files_json, next_steps, is_auto_recovery, created_at
       FROM checkpoints
       WHERE project_id = ?
       ORDER BY created_at ${direction}, id ${direction}
       LIMIT ? OFFSET ?`,
      [project.id, limit, offset]
    );

    return {
      project: { ...project, id: Number(project.id) },
      checkpoints: rows.map((row) => this.mapCheckpointRow(row)),
      total_checkpoints: totalCheckpoints,
    };
  }
}
