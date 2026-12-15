use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use std::fs;
use std::io::{self, BufRead, Write};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

pub(crate) const SCHEMA_SQL: &str = r#"
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS projects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  tech_stack TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS checkpoints (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL,
  source_agent TEXT NOT NULL,
  summary TEXT NOT NULL,
  decisions_json TEXT NOT NULL DEFAULT '[]',
  active_files_json TEXT NOT NULL DEFAULT '[]',
  next_steps TEXT NOT NULL DEFAULT '',
  is_auto_recovery INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_projects_name ON projects(name);
CREATE INDEX IF NOT EXISTS idx_projects_updated_at ON projects(updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_checkpoints_project_created
  ON checkpoints(project_id, created_at DESC, id DESC);
"#;

pub fn resolve_db_path() -> PathBuf {
    if let Ok(env_path) = std::env::var("MEMBRIDGE_DB_PATH") {
        let trimmed = env_path.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed);
        }
    }
    let home = dirs::home_dir().unwrap_or_else(|| PathBuf::from("."));
    let settings_path = home.join(".membridge").join("settings.json");
    if let Ok(raw) = fs::read_to_string(settings_path) {
        if let Ok(Value::Object(map)) = serde_json::from_str::<Value>(&raw) {
            if let Some(Value::String(db_path)) = map.get("dbPath") {
                let trimmed = db_path.trim();
                if !trimmed.is_empty() && !trimmed.starts_with('~') {
                    return PathBuf::from(trimmed);
                }
            }
        }
    }
    home.join(".membridge").join("memory.db")
}

pub(crate) fn ensure_schema(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(SCHEMA_SQL)
        .map_err(|e| format!("Failed to initialize schema: {e}"))?;

    let mut stmt = conn
        .prepare("PRAGMA table_info(checkpoints)")
        .map_err(|e| format!("Failed to inspect schema: {e}"))?;
    let cols: Vec<String> = stmt
        .query_map([], |row| row.get::<_, String>(1))
        .map_err(|e| format!("Failed to read table_info: {e}"))?
        .filter_map(Result::ok)
        .collect();

    if !cols.iter().any(|c| c == "is_auto_recovery") {
        conn.execute(
            "ALTER TABLE checkpoints ADD COLUMN is_auto_recovery INTEGER NOT NULL DEFAULT 0",
            [],
        )
        .map_err(|e| format!("Failed to migrate checkpoints table: {e}"))?;
    }
    Ok(())
}

pub(crate) fn open_db(db_path: &Path) -> Result<Connection, String> {
    if let Some(parent) = db_path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create database directory: {e}"))?;
    }
    let conn = Connection::open(db_path)
        .map_err(|e| format!("Failed to open SQLite database {}: {e}", db_path.display()))?;
    conn.busy_timeout(std::time::Duration::from_secs(5))
        .map_err(|e| format!("Failed to set busy_timeout: {e}"))?;
    ensure_schema(&conn)?;
    Ok(conn)
}

pub(crate) fn now_iso8601_utc() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    // Convert Unix timestamp (seconds) to RFC 3339 / ISO 8601 UTC string (YYYY-MM-DDTHH:MM:SS.000Z)
    let days = (secs / 86_400) as i64;
    let rem = secs % 86_400;
    let hour = rem / 3_600;
    let minute = (rem % 3_600) / 60;
    let second = rem % 60;

    // Howard Hinnant's civil-from-days algorithm
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = y + if m <= 2 { 1 } else { 0 };

    format!("{year:04}-{m:02}-{d:02}T{hour:02}:{minute:02}:{second:02}.000Z")
}

pub(crate) fn normalize_project_slug(name: &str) -> Result<String, String> {
    let mut slug = String::new();
    let mut prev_dash = true;
    for ch in name.trim().to_lowercase().chars() {
        if ch.is_ascii_alphanumeric() {
            slug.push(ch);
            prev_dash = false;
        } else if !prev_dash {
            slug.push('-');
            prev_dash = true;
        }
    }
    while slug.ends_with('-') {
        slug.pop();
    }
    if slug.is_empty() {
        return Err(format!(
            "Invalid project name \"{name}\": must contain at least one alphanumeric character."
        ));
    }
    Ok(slug)
}

fn normalize_agent_name(agent: &str) -> Result<String, String> {
    let trimmed = agent.trim().to_lowercase();
    if trimmed.is_empty() {
        return Err("source_agent must be a non-empty string.".to_string());
    }
    Ok(trimmed)
}

fn sanitize_string_array(val: Option<&Value>) -> Vec<String> {
    let Some(Value::Array(items)) = val else {
        return Vec::new();
    };
    let mut seen = std::collections::HashSet::new();
    let mut out = Vec::new();
    for item in items {
        let s = match item {
            Value::String(text) => text.trim().to_string(),
            other => other.to_string().trim().to_string(),
        };
        if !s.is_empty() && seen.insert(s.clone()) {
            out.push(s);
        }
    }
    out
}

fn parse_string_array(raw: &str) -> Vec<String> {
    serde_json::from_str::<Vec<String>>(raw).unwrap_or_default()
}

struct ProjectRow {
    id: i64,
    name: String,
    description: String,
    tech_stack: String,
}

struct CheckpointRow {
    id: i64,
    source_agent: String,
    summary: String,
    decisions: Vec<String>,
    active_files: Vec<String>,
    next_steps: String,
    created_at: String,
}

fn handle_save_checkpoint(conn: &mut Connection, args: &Value) -> Result<String, String> {
    let project_raw = args
        .get("project")
        .and_then(|v| v.as_str())
        .ok_or("Missing required string parameter: project")?;
    let slug = normalize_project_slug(project_raw)?;

    let agent_raw = args
        .get("source_agent")
        .and_then(|v| v.as_str())
        .ok_or("Missing required string parameter: source_agent")?;
    let source_agent = normalize_agent_name(agent_raw)?;

    let summary = args
        .get("summary")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or("summary must be a non-empty string.")?
        .to_string();

    let next_steps = args
        .get("next_steps")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("")
        .to_string();

    let decisions = sanitize_string_array(args.get("decisions"));
    let active_files = sanitize_string_array(args.get("active_files"));
    let description = args
        .get("description")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .map(str::to_string);
    let tech_stack = args
        .get("tech_stack")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .map(str::to_string);

    let now = now_iso8601_utc();
    let tx = conn
        .transaction()
        .map_err(|e| format!("Failed to start transaction: {e}"))?;

    let existing: Option<(i64, String, String)> = tx
        .query_row(
            "SELECT id, description, tech_stack FROM projects WHERE name = ?1",
            params![slug],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .optional()
        .map_err(|e| format!("Database query error: {e}"))?;

    let (project_id, created_project) = match existing {
        None => {
            let desc = description.unwrap_or_default();
            let stack = tech_stack.unwrap_or_default();
            tx.execute(
                "INSERT INTO projects (name, description, tech_stack, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                params![slug, desc, stack, now, now],
            )
            .map_err(|e| format!("Failed to insert project: {e}"))?;
            (tx.last_insert_rowid(), true)
        }
        Some((id, cur_desc, cur_stack)) => {
            let next_desc = match description {
                Some(ref d) if !d.is_empty() => d.clone(),
                _ => cur_desc,
            };
            let next_stack = match tech_stack {
                Some(ref t) if !t.is_empty() => t.clone(),
                _ => cur_stack,
            };
            tx.execute(
                "UPDATE projects SET description = ?1, tech_stack = ?2, updated_at = ?3 WHERE id = ?4",
                params![next_desc, next_stack, now, id],
            )
            .map_err(|e| format!("Failed to update project: {e}"))?;
            (id, false)
        }
    };

    let decisions_json = serde_json::to_string(&decisions).unwrap_or_else(|_| "[]".into());
    let active_files_json = serde_json::to_string(&active_files).unwrap_or_else(|_| "[]".into());

    tx.execute(
        "INSERT INTO checkpoints (
           project_id, source_agent, summary, decisions_json, active_files_json, next_steps, created_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![
            project_id,
            source_agent,
            summary,
            decisions_json,
            active_files_json,
            next_steps,
            now
        ],
    )
    .map_err(|e| format!("Failed to insert checkpoint: {e}"))?;

    let checkpoint_id = tx.last_insert_rowid();
    tx.commit()
        .map_err(|e| format!("Failed to commit transaction: {e}"))?;

    let mut lines = vec![
        format!(
            "Checkpoint #{checkpoint_id} saved for project `{slug}`{}.",
            if created_project {
                " (new project created)"
            } else {
                ""
            }
        ),
        format!("- **Agent:** `{source_agent}` | **Saved:** `{now}`"),
    ];
    if !decisions.is_empty() {
        lines.push(format!("- **Decisions recorded:** {}", decisions.len()));
    }
    if !active_files.is_empty() {
        lines.push(format!("- **Active files:** {}", active_files.len()));
    }
    lines.push(format!(
        "- **Next steps:** {}",
        if next_steps.is_empty() {
            "(none)"
        } else {
            &next_steps
        }
    ));

    Ok(lines.join("\n"))
}

fn find_project(conn: &Connection, slug: &str) -> Result<Option<ProjectRow>, String> {
    conn.query_row(
        "SELECT id, name, description, tech_stack FROM projects WHERE name = ?1",
        params![slug],
        |row| {
            Ok(ProjectRow {
                id: row.get(0)?,
                name: row.get(1)?,
                description: row.get(2)?,
                tech_stack: row.get(3)?,
            })
        },
    )
    .optional()
    .map_err(|e| format!("Database error: {e}"))
}

fn handle_load_checkpoint(conn: &Connection, args: &Value) -> Result<String, String> {
    let project_raw = args
        .get("project")
        .and_then(|v| v.as_str())
        .ok_or("Missing required string parameter: project")?;
    let slug = normalize_project_slug(project_raw)?;
    let history_limit = args
        .get("history_limit")
        .and_then(|v| v.as_i64())
        .unwrap_or(0)
        .clamp(0, 20);

    let Some(project) = find_project(conn, &slug)? else {
        let mut stmt = conn
            .prepare("SELECT name FROM projects ORDER BY updated_at DESC, id DESC")
            .map_err(|e| format!("Database error: {e}"))?;
        let names: Vec<String> = stmt
            .query_map([], |row| row.get(0))
            .map_err(|e| format!("Database error: {e}"))?
            .filter_map(Result::ok)
            .collect();
        let avail = if names.is_empty() {
            " No projects are tracked yet.".to_string()
        } else {
            let formatted = names
                .into_iter()
                .map(|n| format!("`{n}`"))
                .collect::<Vec<_>>()
                .join(", ");
            format!(" Available projects: {formatted}.")
        };
        return Ok(format!(
            "Project `{project_raw}` was not found in MemBridge.{avail}"
        ));
    };

    let total: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM checkpoints WHERE project_id = ?1",
            params![project.id],
            |row| row.get(0),
        )
        .map_err(|e| format!("Database error: {e}"))?;

    let mut stmt = conn
        .prepare(
            "SELECT id, source_agent, summary, decisions_json, active_files_json, next_steps, created_at
             FROM checkpoints
             WHERE project_id = ?1
             ORDER BY created_at DESC, id DESC
             LIMIT ?2",
        )
        .map_err(|e| format!("Database error: {e}"))?;

    let rows: Vec<CheckpointRow> = stmt
        .query_map(params![project.id, 1 + history_limit], |row| {
            let d_raw: String = row.get(3)?;
            let f_raw: String = row.get(4)?;
            Ok(CheckpointRow {
                id: row.get(0)?,
                source_agent: row.get(1)?,
                summary: row.get(2)?,
                decisions: parse_string_array(&d_raw),
                active_files: parse_string_array(&f_raw),
                next_steps: row.get(5)?,
                created_at: row.get(6)?,
            })
        })
        .map_err(|e| format!("Database error: {e}"))?
        .filter_map(Result::ok)
        .collect();

    let mut lines = vec![format!("# MemBridge Handoff: `{}`", project.name)];

    let Some(latest) = rows.first() else {
        lines.push("- **Status:** Project exists, no checkpoints saved yet.".to_string());
        if !project.tech_stack.is_empty() {
            lines.push(format!("- **Tech Stack:** {}", project.tech_stack));
        }
        if !project.description.is_empty() {
            lines.push(format!("- **Description:** {}", project.description));
        }
        return Ok(lines.join("\n"));
    };

    lines.push(format!(
        "- **Last Agent:** `{}` | **Checkpoint:** #{} ({total} total) | **Saved:** `{}`",
        latest.source_agent, latest.id, latest.created_at
    ));
    if !project.tech_stack.is_empty() {
        lines.push(format!("- **Tech Stack:** {}", project.tech_stack));
    }
    if !project.description.is_empty() {
        lines.push(format!("- **Description:** {}", project.description));
    }

    lines.push(String::new());
    lines.push("## Current State".to_string());
    lines.push(latest.summary.clone());

    if !latest.decisions.is_empty() {
        lines.push(String::new());
        lines.push("## Architectural Decisions".to_string());
        for d in &latest.decisions {
            lines.push(format!("- {d}"));
        }
    }

    if !latest.active_files.is_empty() {
        lines.push(String::new());
        lines.push("## Active Files".to_string());
        for f in &latest.active_files {
            lines.push(format!("- `{f}`"));
        }
    }

    lines.push(String::new());
    lines.push("## Next Steps".to_string());
    lines.push(if latest.next_steps.is_empty() {
        "_No next steps specified._".to_string()
    } else {
        latest.next_steps.clone()
    });

    if rows.len() > 1 {
        let prior = &rows[1..];
        lines.push(String::new());
        lines.push(format!("## Prior Checkpoints ({})", prior.len()));
        for item in prior {
            let compact = item.summary.split_whitespace().collect::<Vec<_>>().join(" ");
            lines.push(format!(
                "- **#{}** `{}` (`{}`): {}",
                item.id, item.created_at, item.source_agent, compact
            ));
        }
    }

    Ok(lines.join("\n"))
}

fn handle_list_projects(conn: &Connection) -> Result<String, String> {
    let mut stmt = conn
        .prepare(
            "SELECT
               p.name,
               p.tech_stack,
               p.updated_at,
               (SELECT COUNT(*) FROM checkpoints c WHERE c.project_id = p.id) AS checkpoint_count,
               (SELECT c.source_agent FROM checkpoints c WHERE c.project_id = p.id ORDER BY c.created_at DESC, c.id DESC LIMIT 1) AS last_source_agent,
               (SELECT c.created_at FROM checkpoints c WHERE c.project_id = p.id ORDER BY c.created_at DESC, c.id DESC LIMIT 1) AS last_checkpoint_at
             FROM projects p
             ORDER BY p.updated_at DESC, p.id DESC",
        )
        .map_err(|e| format!("Database error: {e}"))?;

    struct Row {
        name: String,
        tech_stack: String,
        updated_at: String,
        checkpoint_count: i64,
        last_source_agent: Option<String>,
        last_checkpoint_at: Option<String>,
    }

    let projects: Vec<Row> = stmt
        .query_map([], |row| {
            Ok(Row {
                name: row.get(0)?,
                tech_stack: row.get(1)?,
                updated_at: row.get(2)?,
                checkpoint_count: row.get(3)?,
                last_source_agent: row.get(4)?,
                last_checkpoint_at: row.get(5)?,
            })
        })
        .map_err(|e| format!("Database error: {e}"))?
        .filter_map(Result::ok)
        .collect();

    if projects.is_empty() {
        return Ok("No tracked projects found in MemBridge yet. Call `save_checkpoint` to create the first project checkpoint.".to_string());
    }

    let mut lines = vec![
        format!("# Tracked MemBridge Projects ({})", projects.len()),
        String::new(),
        "| Project | Last Agent | Checkpoints | Last Active | Tech Stack |".to_string(),
        "| --- | --- | ---: | --- | --- |".to_string(),
    ];

    for p in projects {
        let agent = p
            .last_source_agent
            .map(|a| format!("`{a}`"))
            .unwrap_or_else(|| "-".to_string());
        let last_active = p.last_checkpoint_at.unwrap_or(p.updated_at);
        let stack = if p.tech_stack.is_empty() {
            "-".to_string()
        } else {
            p.tech_stack.replace('|', "\\|")
        };
        lines.push(format!(
            "| `{}` | {} | {} | `{}` | {} |",
            p.name, agent, p.checkpoint_count, last_active, stack
        ));
    }

    Ok(lines.join("\n"))
}

fn handle_get_project_history(conn: &Connection, args: &Value) -> Result<String, String> {
    let project_raw = args
        .get("project")
        .and_then(|v| v.as_str())
        .ok_or("Missing required string parameter: project")?;
    let slug = normalize_project_slug(project_raw)?;
    let limit = args
        .get("limit")
        .and_then(|v| v.as_i64())
        .unwrap_or(50)
        .clamp(1, 100);
    let offset = args
        .get("offset")
        .and_then(|v| v.as_i64())
        .unwrap_or(0)
        .max(0);
    let order = match args.get("order").and_then(|v| v.as_str()) {
        Some("desc") => "DESC",
        _ => "ASC",
    };

    let Some(project) = find_project(conn, &slug)? else {
        return Ok(format!("Project `{project_raw}` was not found in MemBridge."));
    };

    let total: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM checkpoints WHERE project_id = ?1",
            params![project.id],
            |row| row.get(0),
        )
        .map_err(|e| format!("Database error: {e}"))?;

    let sql = format!(
        "SELECT id, source_agent, summary, decisions_json, active_files_json, next_steps, created_at
         FROM checkpoints
         WHERE project_id = ?1
         ORDER BY created_at {order}, id {order}
         LIMIT ?2 OFFSET ?3"
    );

    let mut stmt = conn
        .prepare(&sql)
        .map_err(|e| format!("Database error: {e}"))?;

    let checkpoints: Vec<CheckpointRow> = stmt
        .query_map(params![project.id, limit, offset], |row| {
            let d_raw: String = row.get(3)?;
            let f_raw: String = row.get(4)?;
            Ok(CheckpointRow {
                id: row.get(0)?,
                source_agent: row.get(1)?,
                summary: row.get(2)?,
                decisions: parse_string_array(&d_raw),
                active_files: parse_string_array(&f_raw),
                next_steps: row.get(5)?,
                created_at: row.get(6)?,
            })
        })
        .map_err(|e| format!("Database error: {e}"))?
        .filter_map(Result::ok)
        .collect();

    let mut lines = vec![format!(
        "# Project History: `{}` ({}/{} checkpoints)",
        project.name,
        checkpoints.len(),
        total
    )];

    if !project.tech_stack.is_empty() {
        lines.push(format!("- **Tech Stack:** {}", project.tech_stack));
    }
    if !project.description.is_empty() {
        lines.push(format!("- **Description:** {}", project.description));
    }

    if checkpoints.is_empty() {
        lines.push(String::new());
        lines.push("_No checkpoints recorded for this project yet._".to_string());
        return Ok(lines.join("\n"));
    }

    for cp in checkpoints {
        lines.push(String::new());
        lines.push(format!(
            "## #{} — `{}` (`{}`)",
            cp.id, cp.source_agent, cp.created_at
        ));
        lines.push(cp.summary);
        if !cp.decisions.is_empty() {
            lines.push("**Decisions:**".to_string());
            for d in cp.decisions {
                lines.push(format!("- {d}"));
            }
        }
        if !cp.active_files.is_empty() {
            let files = cp
                .active_files
                .into_iter()
                .map(|f| format!("`{f}`"))
                .collect::<Vec<_>>()
                .join(", ");
            lines.push(format!("**Active Files:** {files}"));
        }
        if !cp.next_steps.is_empty() {
            lines.push(format!("**Next Steps:** {}", cp.next_steps));
        }
    }

    Ok(lines.join("\n"))
}

fn tool_definitions() -> Value {
    json!([
        {
            "name": "save_checkpoint",
            "title": "Save Project Checkpoint",
            "description": "Save or update the current project state, architectural decisions, active/modified file paths, and exact next steps so another AI assistant or session can resume immediately.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "project": { "type": "string", "minLength": 1, "description": "Project identifier or slug (e.g., 'membridge', 'acme-api')." },
                    "source_agent": { "type": "string", "minLength": 1, "description": "Identifier of the AI agent saving the checkpoint (e.g., 'claude', 'codex', 'antigravity')." },
                    "summary": { "type": "string", "minLength": 1, "description": "Concise summary of current progress, what was completed, and current system state." },
                    "decisions": { "type": "array", "items": { "type": "string" }, "default": [], "description": "Key architectural or implementation decisions made." },
                    "active_files": { "type": "array", "items": { "type": "string" }, "default": [], "description": "Paths of files currently relevant or recently modified." },
                    "next_steps": { "type": "string", "minLength": 1, "description": "Exact, actionable next steps for the resuming AI agent." },
                    "description": { "type": "string", "description": "Optional short description of the project." },
                    "tech_stack": { "type": "string", "description": "Optional summary of the project's tech stack." }
                },
                "required": ["project", "source_agent", "summary", "next_steps"]
            },
            "annotations": {
                "readOnlyHint": false,
                "destructiveHint": false,
                "idempotentHint": false,
                "openWorldHint": false
            }
        },
        {
            "name": "load_checkpoint",
            "title": "Load Project Checkpoint",
            "description": "Retrieve the latest checkpoint (and optional prior checkpoint summaries) for a project in a clean, token-optimized Markdown handoff format.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "project": { "type": "string", "minLength": 1, "description": "Project identifier or slug to load." },
                    "history_limit": { "type": "integer", "minimum": 0, "maximum": 20, "default": 0, "description": "Optional number of prior checkpoints to include as brief context (0-20)." }
                },
                "required": ["project"]
            },
            "annotations": {
                "readOnlyHint": true,
                "destructiveHint": false,
                "idempotentHint": true,
                "openWorldHint": false
            }
        },
        {
            "name": "list_projects",
            "title": "List Tracked Projects",
            "description": "List all tracked projects in MemBridge with their last active timestamp, checkpoint count, and last source agent.",
            "inputSchema": {
                "type": "object",
                "properties": {}
            },
            "annotations": {
                "readOnlyHint": true,
                "destructiveHint": false,
                "idempotentHint": true,
                "openWorldHint": false
            }
        },
        {
            "name": "get_project_history",
            "title": "Get Project Checkpoint History",
            "description": "Return chronological checkpoints for a project so you can trace architectural evolution and handoffs across agents.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "project": { "type": "string", "minLength": 1, "description": "Project identifier or slug." },
                    "limit": { "type": "integer", "minimum": 1, "maximum": 100, "default": 50, "description": "Maximum number of checkpoints to return (1-100, default 50)." },
                    "offset": { "type": "integer", "minimum": 0, "default": 0, "description": "Number of checkpoints to skip for pagination." },
                    "order": { "type": "string", "enum": ["asc", "desc"], "default": "asc", "description": "Sort order: 'asc' for chronological (default) or 'desc' for newest first." }
                },
                "required": ["project"]
            },
            "annotations": {
                "readOnlyHint": true,
                "destructiveHint": false,
                "idempotentHint": true,
                "openWorldHint": false
            }
        }
    ])
}

fn dispatch_request(conn: &mut Connection, req: &Value) -> Option<Value> {
    let id = req.get("id").cloned();
    let method = req.get("method").and_then(|v| v.as_str()).unwrap_or("");
    let params = req.get("params").cloned().unwrap_or_else(|| json!({}));

    // Notifications (no id) must not receive a JSON-RPC response
    let id = id?;

    let result: Result<Value, (i64, String)> = match method {
        "initialize" => {
            let protocol_version = params
                .get("protocolVersion")
                .and_then(|v| v.as_str())
                .unwrap_or("2024-11-05");
            Ok(json!({
                "protocolVersion": protocol_version,
                "capabilities": {
                    "tools": {
                        "listChanged": false
                    }
                },
                "serverInfo": {
                    "name": "membridge",
                    "version": "0.1.0"
                }
            }))
        }
        "ping" | "shutdown" => Ok(json!({})),
        "tools/list" => Ok(json!({
            "tools": tool_definitions()
        })),
        "tools/call" => {
            let tool_name = params.get("name").and_then(|v| v.as_str()).unwrap_or("");
            let args = params.get("arguments").cloned().unwrap_or_else(|| json!({}));

            let tool_res = match tool_name {
                "save_checkpoint" => handle_save_checkpoint(conn, &args),
                "load_checkpoint" => handle_load_checkpoint(conn, &args),
                "list_projects" => handle_list_projects(conn),
                "get_project_history" => handle_get_project_history(conn, &args),
                other => Err(format!("Unknown tool: {other}")),
            };

            match tool_res {
                Ok(text) => Ok(json!({
                    "content": [{ "type": "text", "text": text }]
                })),
                Err(err_msg) => Ok(json!({
                    "isError": true,
                    "content": [{ "type": "text", "text": err_msg }]
                })),
            }
        }
        other => Err((-32601, format!("Method not found: {other}"))),
    };

    Some(match result {
        Ok(res) => json!({
            "jsonrpc": "2.0",
            "id": id,
            "result": res
        }),
        Err((code, message)) => json!({
            "jsonrpc": "2.0",
            "id": id,
            "error": {
                "code": code,
                "message": message
            }
        }),
    })
}

pub fn run_stdio_mcp_server() -> Result<(), String> {
    let db_path = resolve_db_path();
    let mut conn = open_db(&db_path)?;
    eprintln!(
        "[membridge] Native MCP server running on stdio (db: {})",
        db_path.display()
    );

    let stdin = io::stdin();
    let stdout = io::stdout();
    let mut out = io::BufWriter::new(stdout.lock());

    for line_res in stdin.lock().lines() {
        let line = match line_res {
            Ok(l) => l,
            Err(e) => return Err(format!("Failed reading stdin: {e}")),
        };
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }

        let response = match serde_json::from_str::<Value>(trimmed) {
            Ok(req) => dispatch_request(&mut conn, &req),
            Err(e) => Some(json!({
                "jsonrpc": "2.0",
                "id": null,
                "error": {
                    "code": -32700,
                    "message": format!("Parse error: {e}")
                }
            })),
        };

        if let Some(resp) = response {
            let serialized =
                serde_json::to_string(&resp).map_err(|e| format!("JSON encode error: {e}"))?;
            writeln!(out, "{serialized}").map_err(|e| format!("Failed writing stdout: {e}"))?;
            out.flush().map_err(|e| format!("Failed flushing stdout: {e}"))?;
        }
    }

    Ok(())
}
