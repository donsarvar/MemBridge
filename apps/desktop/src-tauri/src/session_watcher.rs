use crate::mcp_server::{normalize_project_slug, now_iso8601_utc, open_db};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecoveryResultDto {
    pub recovered: bool,
    pub project_name: Option<String>,
    pub checkpoint_id: Option<i64>,
    pub source_agent: Option<String>,
    pub source_file: Option<String>,
    pub turns_detected: usize,
    pub summary: Option<String>,
    pub active_files: Vec<String>,
    pub message: String,
}

#[derive(Debug, Clone)]
pub(crate) struct ParsedSession {
    pub project_slug: String,
    pub source_agent: String,
    pub summary: String,
    pub decisions: Vec<String>,
    pub active_files: Vec<String>,
    pub next_steps: String,
    pub turns: usize,
}

#[derive(Debug, Clone)]
struct TrackedFile {
    len: u64,
    modified_secs: u64,
    last_captured_turns: usize,
}

fn file_mtime_secs(meta: &fs::Metadata) -> u64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn truncate_excerpt(text: &str, max_chars: usize) -> String {
    let compact: String = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if compact.chars().count() <= max_chars {
        return compact;
    }
    let clipped: String = compact.chars().take(max_chars.saturating_sub(1)).collect();
    format!("{clipped}…")
}

fn claude_desktop_logs_dir(home: &Path) -> PathBuf {
    #[cfg(target_os = "macos")]
    {
        return home
            .join("Library")
            .join("Application Support")
            .join("Claude");
    }
    #[cfg(target_os = "windows")]
    {
        let app_data = std::env::var("APPDATA")
            .map(PathBuf::from)
            .unwrap_or_else(|_| home.join("AppData").join("Roaming"));
        return app_data.join("Claude");
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let xdg = std::env::var("XDG_CONFIG_HOME")
            .map(PathBuf::from)
            .unwrap_or_else(|_| home.join(".config"));
        xdg.join("Claude")
    }
}

pub(crate) fn collect_session_files(home: &Path) -> Vec<(PathBuf, &'static str)> {
    let mut results = Vec::new();

    // 1. Claude Code sessions: ~/.claude/projects/**/*.jsonl
    let claude_projects = home.join(".claude").join("projects");
    walk_files(&claude_projects, 5, &["jsonl"], "claude-auto", &mut results);

    // 2. Codex CLI sessions: $CODEX_HOME/sessions/**/*.jsonl (or ~/.codex/sessions)
    let codex_home = std::env::var("CODEX_HOME")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| home.join(".codex"));
    let codex_sessions = codex_home.join("sessions");
    walk_files(&codex_sessions, 6, &["jsonl"], "codex-auto", &mut results);

    // 3. Claude Desktop logs / local JSONL if present
    let claude_desktop_dir = claude_desktop_logs_dir(home);
    let claude_desktop_logs = claude_desktop_dir.join("logs");
    walk_files(
        &claude_desktop_logs,
        3,
        &["jsonl", "log"],
        "claude-desktop-auto",
        &mut results,
    );

    results
}

fn walk_files(
    dir: &Path,
    depth_remaining: usize,
    extensions: &[&str],
    agent: &'static str,
    out: &mut Vec<(PathBuf, &'static str)>,
) {
    if depth_remaining == 0 || !dir.exists() {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        if meta.is_dir() {
            walk_files(&path, depth_remaining - 1, extensions, agent, out);
        } else if meta.is_file() && meta.len() > 0 && meta.len() <= 25 * 1024 * 1024 {
            if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
                if extensions.iter().any(|allowed| allowed.eq_ignore_ascii_case(ext)) {
                    out.push((path, agent));
                }
            }
        }
    }
}

fn extract_text_from_content(content: &Value) -> String {
    match content {
        Value::String(s) => s.clone(),
        Value::Array(items) => items
            .iter()
            .filter_map(|item| {
                let kind = item.get("type").and_then(|v| v.as_str()).unwrap_or("");
                if kind == "text" || kind == "input_text" || kind == "output_text" {
                    item.get("text").and_then(|v| v.as_str()).map(str::to_string)
                } else {
                    None
                }
            })
            .collect::<Vec<_>>()
            .join("\n"),
        _ => String::new(),
    }
}

fn extract_files_from_tool_blocks(content: &Value, seen: &mut HashSet<String>, out: &mut Vec<String>) {
    let Some(items) = content.as_array() else {
        return;
    };
    for item in items {
        if item.get("type").and_then(|v| v.as_str()) == Some("tool_use") {
            if let Some(input) = item.get("input") {
                for key in ["file_path", "path", "target_file", "filename"] {
                    if let Some(fp) = input.get(key).and_then(|v| v.as_str()) {
                        let trimmed = fp.trim();
                        if !trimmed.is_empty() && seen.insert(trimmed.to_string()) {
                            out.push(trimmed.to_string());
                        }
                    }
                }
            }
        }
    }
}

fn extract_patch_files(text: &str, seen: &mut HashSet<String>, out: &mut Vec<String>) {
    for line in text.lines() {
        for prefix in ["*** Update File: ", "*** Add File: ", "*** Delete File: "] {
            if let Some(rest) = line.strip_prefix(prefix) {
                let trimmed = rest.trim();
                if !trimmed.is_empty() && seen.insert(trimmed.to_string()) {
                    out.push(trimmed.to_string());
                }
            }
        }
    }
}

fn project_slug_from_cwd(cwd: Option<&str>, fallback_path: &Path, agent: &str) -> String {
    if let Some(dir) = cwd {
        if let Some(base) = Path::new(dir).file_name().and_then(|n| n.to_str()) {
            if let Ok(slug) = normalize_project_slug(base) {
                return slug;
            }
        }
    }
    if agent == "claude-auto" {
        if let Some(parent_name) = fallback_path
            .parent()
            .and_then(|p| p.file_name())
            .and_then(|n| n.to_str())
        {
            let tail = parent_name.rsplit('-').next().unwrap_or(parent_name);
            if let Ok(slug) = normalize_project_slug(tail) {
                return slug;
            }
        }
    }
    match agent {
        "codex-auto" => "codex-recovered-session".to_string(),
        "claude-desktop-auto" => "claude-desktop-session".to_string(),
        _ => "claude-recovered-session".to_string(),
    }
}

pub(crate) fn parse_session_file(path: &Path, agent: &str) -> Option<ParsedSession> {
    let raw = fs::read_to_string(path).ok()?;
    let mut cwd: Option<String> = None;
    let mut user_messages: Vec<String> = Vec::new();
    let mut assistant_messages: Vec<String> = Vec::new();
    let mut seen_files: HashSet<String> = HashSet::new();
    let mut active_files: Vec<String> = Vec::new();
    let mut tool_decisions: Vec<String> = Vec::new();

    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Ok(val) = serde_json::from_str::<Value>(trimmed) else {
            // Plain text log fallback for Claude Desktop logs
            if agent == "claude-desktop-auto" && trimmed.len() > 20 {
                if trimmed.contains("error") || trimmed.contains("limit") || trimmed.contains("rate") {
                    tool_decisions.push(truncate_excerpt(trimmed, 140));
                }
            }
            continue;
        };

        if cwd.is_none() {
            if let Some(c) = val
                .get("cwd")
                .and_then(|v| v.as_str())
                .or_else(|| val.pointer("/payload/cwd").and_then(|v| v.as_str()))
            {
                if !c.trim().is_empty() {
                    cwd = Some(c.trim().to_string());
                }
            }
        }

        // Format A: Claude Code JSONL (type: "user" | "assistant", message: { role, content })
        let top_type = val.get("type").and_then(|v| v.as_str()).unwrap_or("");
        if top_type == "user" || top_type == "assistant" {
            let content = val
                .pointer("/message/content")
                .or_else(|| val.get("content"));
            if let Some(c) = content {
                extract_files_from_tool_blocks(c, &mut seen_files, &mut active_files);
                let text = extract_text_from_content(c);
                let clean = text.trim();
                if !clean.is_empty() {
                    if top_type == "user" {
                        user_messages.push(clean.to_string());
                    } else {
                        assistant_messages.push(clean.to_string());
                    }
                }
            }
            continue;
        }

        // Format B: Codex CLI JSONL (type: "response_item" | "event_msg")
        if top_type == "response_item" {
            let payload_type = val
                .pointer("/payload/type")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            if payload_type == "message" {
                let role = val
                    .pointer("/payload/role")
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                if let Some(c) = val.pointer("/payload/content") {
                    let text = extract_text_from_content(c);
                    let clean = text.trim();
                    if !clean.is_empty() {
                        if role == "user" {
                            user_messages.push(clean.to_string());
                        } else if role == "assistant" {
                            assistant_messages.push(clean.to_string());
                        }
                    }
                }
            } else if payload_type == "function_call" || payload_type == "custom_tool_call" {
                if let Some(args_str) = val
                    .pointer("/payload/arguments")
                    .and_then(|v| v.as_str())
                    .or_else(|| val.pointer("/payload/input").and_then(|v| v.as_str()))
                {
                    extract_patch_files(args_str, &mut seen_files, &mut active_files);
                    if let Ok(parsed_args) = serde_json::from_str::<Value>(args_str) {
                        for key in ["file_path", "path", "target_file"] {
                            if let Some(fp) = parsed_args.get(key).and_then(|v| v.as_str()) {
                                let t = fp.trim();
                                if !t.is_empty() && seen_files.insert(t.to_string()) {
                                    active_files.push(t.to_string());
                                }
                            }
                        }
                    }
                }
            }
            continue;
        }

        if top_type == "event_msg" {
            let ev_type = val
                .pointer("/payload/type")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            if ev_type == "user_message" {
                if let Some(msg) = val.pointer("/payload/message").and_then(|v| v.as_str()) {
                    if !msg.trim().is_empty() {
                        user_messages.push(msg.trim().to_string());
                    }
                }
            } else if ev_type == "agent_message" {
                if let Some(msg) = val.pointer("/payload/message").and_then(|v| v.as_str()) {
                    if !msg.trim().is_empty() {
                        assistant_messages.push(msg.trim().to_string());
                    }
                }
            }
        }
    }

    let turns = user_messages.len() + assistant_messages.len();
    if turns == 0 && active_files.is_empty() && tool_decisions.is_empty() {
        return None;
    }

    let latest_user = user_messages
        .last()
        .map(|s| truncate_excerpt(s, 280))
        .unwrap_or_else(|| "Active session captured before limit/disconnect.".to_string());
    let latest_assistant = assistant_messages
        .last()
        .map(|s| truncate_excerpt(s, 360))
        .unwrap_or_else(|| "No final assistant message flushed yet.".to_string());

    let summary = format!(
        "[Auto-Recovery] User intent: {latest_user}\nLatest progress: {latest_assistant}"
    );

    let mut decisions = Vec::new();
    if user_messages.len() > 1 {
        if let Some(prev) = user_messages.get(user_messages.len().saturating_sub(2)) {
            decisions.push(format!("Prior task context: {}", truncate_excerpt(prev, 180)));
        }
    }
    for d in tool_decisions.into_iter().take(4) {
        decisions.push(d);
    }
    if !active_files.is_empty() {
        decisions.push(format!(
            "Auto-captured {} modified/referenced file(s) from session log.",
            active_files.len()
        ));
    }

    active_files.truncate(12);

    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("session.jsonl");
    let next_steps = format!(
        "Resume immediately from auto-recovered session `{file_name}`: verify changes in active files and continue addressing: \"{latest_user}\""
    );

    let project_slug = project_slug_from_cwd(cwd.as_deref(), path, agent);

    Some(ParsedSession {
        project_slug,
        source_agent: agent.to_string(),
        summary,
        decisions,
        active_files,
        next_steps,
        turns,
    })
}

pub(crate) fn upsert_auto_recovery_checkpoint(
    conn: &mut Connection,
    parsed: &ParsedSession,
) -> Result<(String, i64), String> {
    let now = now_iso8601_utc();
    let tx = conn
        .transaction()
        .map_err(|e| format!("Failed to start recovery transaction: {e}"))?;

    let existing_project: Option<i64> = tx
        .query_row(
            "SELECT id FROM projects WHERE name = ?1",
            params![parsed.project_slug],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| format!("DB query error: {e}"))?;

    let project_id = match existing_project {
        Some(id) => {
            tx.execute(
                "UPDATE projects SET updated_at = ?1 WHERE id = ?2",
                params![now, id],
            )
            .map_err(|e| format!("Failed to update project timestamp: {e}"))?;
            id
        }
        None => {
            tx.execute(
                "INSERT INTO projects (name, description, tech_stack, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                params![
                    parsed.project_slug,
                    "Auto-recovered local AI session",
                    "",
                    now,
                    now
                ],
            )
            .map_err(|e| format!("Failed to insert project: {e}"))?;
            tx.last_insert_rowid()
        }
    };

    let latest_cp: Option<(i64, String, i64)> = tx
        .query_row(
            "SELECT id, source_agent, is_auto_recovery
             FROM checkpoints
             WHERE project_id = ?1
             ORDER BY created_at DESC, id DESC
             LIMIT 1",
            params![project_id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .optional()
        .map_err(|e| format!("DB query error: {e}"))?;

    let decisions_json =
        serde_json::to_string(&parsed.decisions).unwrap_or_else(|_| "[]".to_string());
    let active_files_json =
        serde_json::to_string(&parsed.active_files).unwrap_or_else(|_| "[]".to_string());

    let checkpoint_id = match latest_cp {
        Some((cp_id, cp_agent, is_auto))
            if is_auto == 1 && cp_agent == parsed.source_agent =>
        {
            tx.execute(
                "UPDATE checkpoints
                 SET summary = ?1, decisions_json = ?2, active_files_json = ?3, next_steps = ?4, created_at = ?5
                 WHERE id = ?6",
                params![
                    parsed.summary,
                    decisions_json,
                    active_files_json,
                    parsed.next_steps,
                    now,
                    cp_id
                ],
            )
            .map_err(|e| format!("Failed to update auto-recovery checkpoint: {e}"))?;
            cp_id
        }
        _ => {
            tx.execute(
                "INSERT INTO checkpoints (
                   project_id, source_agent, summary, decisions_json, active_files_json, next_steps, is_auto_recovery, created_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1, ?7)",
                params![
                    project_id,
                    parsed.source_agent,
                    parsed.summary,
                    decisions_json,
                    active_files_json,
                    parsed.next_steps,
                    now
                ],
            )
            .map_err(|e| format!("Failed to insert auto-recovery checkpoint: {e}"))?;
            tx.last_insert_rowid()
        }
    };

    tx.commit()
        .map_err(|e| format!("Failed to commit auto-recovery transaction: {e}"))?;

    Ok((parsed.project_slug.clone(), checkpoint_id))
}

pub fn recover_latest_session_now(db_path: &Path) -> Result<RecoveryResultDto, String> {
    let home = dirs::home_dir().unwrap_or_else(|| PathBuf::from("."));
    let mut candidates = collect_session_files(&home);
    if candidates.is_empty() {
        return Ok(RecoveryResultDto {
            recovered: false,
            project_name: None,
            checkpoint_id: None,
            source_agent: None,
            source_file: None,
            turns_detected: 0,
            summary: None,
            active_files: Vec::new(),
            message: "No local Claude Code, Claude Desktop, or Codex CLI session logs were found yet.".to_string(),
        });
    }

    candidates.sort_by(|a, b| {
        let ma = fs::metadata(&a.0).map(|m| file_mtime_secs(&m)).unwrap_or(0);
        let mb = fs::metadata(&b.0).map(|m| file_mtime_secs(&m)).unwrap_or(0);
        mb.cmp(&ma)
    });

    for (path, agent) in candidates {
        if let Some(parsed) = parse_session_file(&path, agent) {
            let mut conn = open_db(db_path)?;
            let (project_name, checkpoint_id) =
                upsert_auto_recovery_checkpoint(&mut conn, &parsed)?;
            return Ok(RecoveryResultDto {
                recovered: true,
                project_name: Some(project_name.clone()),
                checkpoint_id: Some(checkpoint_id),
                source_agent: Some(parsed.source_agent.clone()),
                source_file: Some(path.to_string_lossy().to_string()),
                turns_detected: parsed.turns,
                summary: Some(parsed.summary.clone()),
                active_files: parsed.active_files.clone(),
                message: format!(
                    "Recovered {} turns from {} into `{project_name}` (Checkpoint #{checkpoint_id}).",
                    parsed.turns, parsed.source_agent
                ),
            });
        }
    }

    Ok(RecoveryResultDto {
        recovered: false,
        project_name: None,
        checkpoint_id: None,
        source_agent: None,
        source_file: None,
        turns_detected: 0,
        summary: None,
        active_files: Vec::new(),
        message: "Found session log files, but none contained recoverable conversation turns yet.".to_string(),
    })
}

pub fn spawn_session_watcher<F>(app: AppHandle, get_config: Arc<F>)
where
    F: Fn() -> (bool, PathBuf) + Send + Sync + 'static,
{
    thread::spawn(move || {
        let mut tracked: HashMap<PathBuf, TrackedFile> = HashMap::new();
        let home = dirs::home_dir().unwrap_or_else(|| PathBuf::from("."));

        // Seed initial file sizes without rewriting historical logs on startup
        for (path, agent) in collect_session_files(&home) {
            if let Ok(meta) = fs::metadata(&path) {
                let turns = parse_session_file(&path, agent).map(|p| p.turns).unwrap_or(0);
                tracked.insert(
                    path,
                    TrackedFile {
                        len: meta.len(),
                        modified_secs: file_mtime_secs(&meta),
                        last_captured_turns: turns,
                    },
                );
            }
        }

        loop {
            thread::sleep(Duration::from_secs(10));
            let (enabled, db_path) = get_config();
            if !enabled {
                continue;
            }

            let files = collect_session_files(&home);
            for (path, agent) in files {
                let Ok(meta) = fs::metadata(&path) else {
                    continue;
                };
                let len = meta.len();
                let mtime = file_mtime_secs(&meta);

                let prev = tracked.get(&path).cloned();
                let changed = match &prev {
                    None => true,
                    Some(p) => p.len != len || p.modified_secs != mtime,
                };
                if !changed {
                    continue;
                }

                let Some(parsed) = parse_session_file(&path, agent) else {
                    tracked.insert(
                        path,
                        TrackedFile {
                            len,
                            modified_secs: mtime,
                            last_captured_turns: prev.map(|p| p.last_captured_turns).unwrap_or(0),
                        },
                    );
                    continue;
                };

                let prev_turns = prev.map(|p| p.last_captured_turns).unwrap_or(0);
                let new_turns = parsed.turns.saturating_sub(prev_turns);

                // Trigger auto-recovery capture when >3 new turns have occurred since last capture
                if new_turns > 3 {
                    if let Ok(mut conn) = open_db(&db_path) {
                        if let Ok((project_name, checkpoint_id)) =
                            upsert_auto_recovery_checkpoint(&mut conn, &parsed)
                        {
                            let _ = app.emit(
                                "auto-recovery-updated",
                                serde_json::json!({
                                    "projectName": project_name,
                                    "checkpointId": checkpoint_id,
                                    "sourceAgent": parsed.source_agent,
                                    "turns": parsed.turns,
                                }),
                            );
                        }
                    }
                    tracked.insert(
                        path,
                        TrackedFile {
                            len,
                            modified_secs: mtime,
                            last_captured_turns: parsed.turns,
                        },
                    );
                } else {
                    tracked.insert(
                        path,
                        TrackedFile {
                            len,
                            modified_secs: mtime,
                            last_captured_turns: prev_turns,
                        },
                    );
                }
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mcp_server::open_db;
    use std::time::SystemTime;

    fn make_temp_dir(prefix: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("{prefix}-{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn parses_claude_code_jsonl_session() {
        let dir = make_temp_dir("membridge-claude-parse");
        let log_path = dir.join("session-123.jsonl");
        let content = concat!(
            r#"{"type":"user","cwd":"/Users/alice/MemBridge","message":{"role":"user","content":"Add auto recovery watcher"}}"#, "\n",
            r#"{"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"Creating session_watcher.rs"},{"type":"tool_use","name":"Write","input":{"file_path":"apps/desktop/src-tauri/src/session_watcher.rs"}}]}}"#, "\n",
            r#"{"type":"user","message":{"role":"user","content":"Now wire recover_latest_session command"}}"#, "\n",
            r#"{"type":"assistant","message":{"role":"assistant","content":"Wired Tauri command and UI button."}}"#, "\n"
        );
        fs::write(&log_path, content).unwrap();

        let parsed = parse_session_file(&log_path, "claude-auto").expect("should parse");
        assert_eq!(parsed.project_slug, "membridge");
        assert_eq!(parsed.source_agent, "claude-auto");
        assert_eq!(parsed.turns, 4);
        assert!(parsed.summary.contains("[Auto-Recovery]"));
        assert!(parsed.summary.contains("recover_latest_session"));
        assert_eq!(
            parsed.active_files,
            vec!["apps/desktop/src-tauri/src/session_watcher.rs".to_string()]
        );

        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn parses_codex_jsonl_session() {
        let dir = make_temp_dir("membridge-codex-parse");
        let log_path = dir.join("rollout-01.jsonl");
        let content = concat!(
            r#"{"type":"session_meta","payload":{"cwd":"/workspace/acme-api"}}"#, "\n",
            r#"{"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"Fix auth refresh token bug"}]}}"#, "\n",
            r#"{"type":"response_item","payload":{"type":"custom_tool_call","input":"*** Update File: src/auth/refresh.ts\n"}}"#, "\n",
            r#"{"type":"response_item","payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"Updated token rotation logic."}]}}"#, "\n"
        );
        fs::write(&log_path, content).unwrap();

        let parsed = parse_session_file(&log_path, "codex-auto").expect("should parse");
        assert_eq!(parsed.project_slug, "acme-api");
        assert_eq!(parsed.source_agent, "codex-auto");
        assert_eq!(parsed.turns, 2);
        assert_eq!(parsed.active_files, vec!["src/auth/refresh.ts".to_string()]);

        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn upserts_auto_recovery_checkpoint_without_spamming() {
        let dir = make_temp_dir("membridge-upsert");
        let db_path = dir.join("memory.db");
        let mut conn = open_db(&db_path).unwrap();

        let parsed1 = ParsedSession {
            project_slug: "demo-app".into(),
            source_agent: "claude-auto".into(),
            summary: "[Auto-Recovery] First capture".into(),
            decisions: vec!["D1".into()],
            active_files: vec!["src/a.ts".into()],
            next_steps: "Step 1".into(),
            turns: 4,
        };
        let (_, cp1) = upsert_auto_recovery_checkpoint(&mut conn, &parsed1).unwrap();

        let parsed2 = ParsedSession {
            project_slug: "demo-app".into(),
            source_agent: "claude-auto".into(),
            summary: "[Auto-Recovery] Updated capture".into(),
            decisions: vec!["D2".into()],
            active_files: vec!["src/b.ts".into()],
            next_steps: "Step 2".into(),
            turns: 8,
        };
        let (_, cp2) = upsert_auto_recovery_checkpoint(&mut conn, &parsed2).unwrap();

        assert_eq!(cp1, cp2);
        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM checkpoints", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count, 1);

        let is_auto: i64 = conn
            .query_row(
                "SELECT is_auto_recovery FROM checkpoints WHERE id = ?1",
                params![cp1],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(is_auto, 1);

        let _ = fs::remove_dir_all(dir);
    }
}
