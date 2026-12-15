import fs from "node:fs";
import path from "node:path";
import type {
  ClientTarget,
  ConnectOutcome,
  McpServerCommandSpec,
} from "../types/index.js";
import { isTargetDetected } from "./targets.js";

export interface InjectOptions {
  dryRun?: boolean;
  createIfMissing?: boolean;
  serverName?: string;
  backup?: boolean;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function deepEqualJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function createBackup(filePath: string): string {
  const backupPath = `${filePath}.bak`;
  fs.copyFileSync(filePath, backupPath);
  return backupPath;
}

function writeFileAtomic(filePath: string, content: string): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmpPath, content, "utf8");
  fs.renameSync(tmpPath, filePath);
}

function escapeTomlString(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\n/g, "\\n")
    .replace(/\r/g, "\\r")
    .replace(/\t/g, "\\t");
}

function renderTomlMcpSection(
  serverName: string,
  spec: McpServerCommandSpec
): string {
  const lines: string[] = [
    `[mcp_servers.${serverName}]`,
    `command = "${escapeTomlString(spec.command)}"`,
    `args = [${spec.args.map((a) => `"${escapeTomlString(a)}"`).join(", ")}]`,
  ];

  if (spec.env && Object.keys(spec.env).length > 0) {
    lines.push("", `[mcp_servers.${serverName}.env]`);
    for (const [k, v] of Object.entries(spec.env)) {
      lines.push(`${k} = "${escapeTomlString(v)}"`);
    }
  }

  return lines.join("\n");
}

function isTomlHeaderLine(trimmed: string): boolean {
  return /^\[[^\]]+\]$/.test(trimmed);
}

function matchesMcpServerHeader(trimmed: string, serverName: string): boolean {
  const escaped = serverName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(
    `^\\[mcp_servers\\.(?:${escaped}|"${escaped}")(\\.env)?\\]$`
  );
  return pattern.test(trimmed);
}

export function upsertTomlMcpSection(
  existingContent: string,
  serverName: string,
  spec: McpServerCommandSpec
): { nextContent: string; changed: boolean } {
  const targetSection = renderTomlMcpSection(serverName, spec);
  const normalizedExisting = existingContent.replace(/\r\n/g, "\n");
  const lines = normalizedExisting.split("\n");

  const keptLines: string[] = [];
  let inTargetSection = false;
  let foundExistingSection = false;
  let existingBlockLines: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (isTomlHeaderLine(trimmed)) {
      if (matchesMcpServerHeader(trimmed, serverName)) {
        inTargetSection = true;
        foundExistingSection = true;
        existingBlockLines.push(line);
        continue;
      } else {
        inTargetSection = false;
      }
    }

    if (inTargetSection) {
      existingBlockLines.push(line);
    } else {
      keptLines.push(line);
    }
  }

  if (foundExistingSection) {
    const existingNormalized = existingBlockLines.join("\n").trim();
    if (existingNormalized === targetSection.trim()) {
      return { nextContent: existingContent, changed: false };
    }
  }

  const baseBody = keptLines.join("\n").trimEnd();
  const nextContent = baseBody
    ? `${baseBody}\n\n${targetSection}\n`
    : `${targetSection}\n`;

  return { nextContent, changed: true };
}

export function injectJsonConfig(
  target: ClientTarget,
  spec: McpServerCommandSpec,
  options: InjectOptions = {}
): ConnectOutcome {
  const serverName = options.serverName ?? "membridge";
  const exists = fs.existsSync(target.configPath);

  if (!exists && !options.createIfMissing) {
    return {
      target,
      status: "skipped",
      message: `Config not found at ${target.configPath} (use --all or --client ${target.id} to create it).`,
    };
  }

  let parsed: Record<string, unknown> = {};
  if (exists) {
    const raw = fs.readFileSync(target.configPath, "utf8").trim();
    if (raw.length > 0) {
      try {
        const json: unknown = JSON.parse(raw);
        if (!isPlainObject(json)) {
          return {
            target,
            status: "error",
            message: `Expected JSON object at root of ${target.configPath}.`,
          };
        }
        parsed = json;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return {
          target,
          status: "error",
          message: `Invalid JSON in ${target.configPath}: ${msg}`,
        };
      }
    }
  }

  const existingServers = parsed.mcpServers;
  if (existingServers !== undefined && !isPlainObject(existingServers)) {
    return {
      target,
      status: "error",
      message: `Expected "mcpServers" to be an object in ${target.configPath}.`,
    };
  }

  const mcpServers: Record<string, unknown> = existingServers
    ? { ...existingServers }
    : {};

  const entry: McpServerCommandSpec = {
    command: spec.command,
    args: [...spec.args],
    ...(spec.env && Object.keys(spec.env).length > 0 ? { env: spec.env } : {}),
  };

  if (deepEqualJson(mcpServers[serverName], entry)) {
    return {
      target,
      status: "unchanged",
      message: `Already configured in ${target.configPath}.`,
    };
  }

  mcpServers[serverName] = entry;
  const nextRoot = {
    ...parsed,
    mcpServers,
  };
  const serialized = `${JSON.stringify(nextRoot, null, 2)}\n`;

  if (options.dryRun) {
    return {
      target,
      status: exists ? "updated" : "created",
      message: `[dry-run] Would ${exists ? "update" : "create"} ${target.configPath}`,
    };
  }

  const shouldBackup = exists && options.backup !== false;
  let backupPath: string | undefined;
  if (shouldBackup) {
    backupPath = createBackup(target.configPath);
  }

  writeFileAtomic(target.configPath, serialized);

  return {
    target,
    status: exists ? "updated" : "created",
    backupPath,
    message: exists
      ? backupPath
        ? `Updated ${target.configPath} (backup: ${backupPath})`
        : `Updated ${target.configPath}`
      : `Created ${target.configPath}`,
  };
}

export function injectTomlConfig(
  target: ClientTarget,
  spec: McpServerCommandSpec,
  options: InjectOptions = {}
): ConnectOutcome {
  const serverName = options.serverName ?? "membridge";
  const exists = fs.existsSync(target.configPath);

  if (!exists && !options.createIfMissing) {
    return {
      target,
      status: "skipped",
      message: `Config not found at ${target.configPath} (use --all or --client ${target.id} to create it).`,
    };
  }

  const existingContent = exists
    ? fs.readFileSync(target.configPath, "utf8")
    : "";
  const { nextContent, changed } = upsertTomlMcpSection(
    existingContent,
    serverName,
    spec
  );

  if (!changed) {
    return {
      target,
      status: "unchanged",
      message: `Already configured in ${target.configPath}.`,
    };
  }

  if (options.dryRun) {
    return {
      target,
      status: exists ? "updated" : "created",
      message: `[dry-run] Would ${exists ? "update" : "create"} ${target.configPath}`,
    };
  }

  const shouldBackup = exists && options.backup !== false;
  let backupPath: string | undefined;
  if (shouldBackup) {
    backupPath = createBackup(target.configPath);
  }

  writeFileAtomic(target.configPath, nextContent);

  return {
    target,
    status: exists ? "updated" : "created",
    backupPath,
    message: exists
      ? backupPath
        ? `Updated ${target.configPath} (backup: ${backupPath})`
        : `Updated ${target.configPath}`
      : `Created ${target.configPath}`,
  };
}

export function connectTargets(
  targets: ClientTarget[],
  spec: McpServerCommandSpec,
  options: InjectOptions & { forceAll?: boolean } = {}
): ConnectOutcome[] {
  return targets.map((target) => {
    const shouldCreate =
      Boolean(options.createIfMissing) ||
      Boolean(options.forceAll) ||
      isTargetDetected(target);

    if (!shouldCreate && !target.exists) {
      return {
        target,
        status: "skipped",
        message: `${target.displayName} not detected at ${target.configPath}.`,
      };
    }

    if (target.format === "toml") {
      return injectTomlConfig(target, spec, {
        ...options,
        createIfMissing: shouldCreate,
      });
    }

    return injectJsonConfig(target, spec, {
      ...options,
      createIfMissing: shouldCreate,
    });
  });
}

export function isServerConfiguredInFile(
  target: ClientTarget,
  serverName = "membridge"
): boolean {
  if (!fs.existsSync(target.configPath)) {
    return false;
  }
  try {
    const content = fs.readFileSync(target.configPath, "utf8");
    if (target.format === "toml") {
      return content
        .split(/\r?\n/)
        .some((line) => matchesMcpServerHeader(line.trim(), serverName));
    }
    const parsed: unknown = JSON.parse(content);
    if (!isPlainObject(parsed)) return false;
    if (!isPlainObject(parsed.mcpServers)) return false;
    return serverName in parsed.mcpServers;
  } catch {
    return false;
  }
}

export const AUTO_SAVE_RULE_START = "<!-- MEMBRIDGE_AUTO_SAVE_START -->";
export const AUTO_SAVE_RULE_END = "<!-- MEMBRIDGE_AUTO_SAVE_END -->";

export const AUTO_SAVE_RULE_BLOCK = `${AUTO_SAVE_RULE_START}
## MemBridge Auto-Checkpoint Rule
Automatically call \`membridge:save_checkpoint\` silently after completing significant code changes, architectural decisions, or every ~4-5 turns so work can be resumed seamlessly if session limits are reached.
${AUTO_SAVE_RULE_END}`;

export interface RuleInjectionOutcome {
  filePath: string;
  clientId: "claude-code" | "codex-cli";
  status: "created" | "updated" | "unchanged" | "skipped" | "error";
  backupPath?: string;
  message: string;
}

export function upsertAutoCheckpointRuleBlock(existingContent: string): {
  nextContent: string;
  changed: boolean;
} {
  const normalized = existingContent.replace(/\r\n/g, "\n");
  const startIdx = normalized.indexOf(AUTO_SAVE_RULE_START);
  const endIdx = normalized.indexOf(AUTO_SAVE_RULE_END);

  if (startIdx !== -1 && endIdx !== -1 && endIdx >= startIdx) {
    const afterEnd = endIdx + AUTO_SAVE_RULE_END.length;
    const currentBlock = normalized.slice(startIdx, afterEnd);
    if (currentBlock === AUTO_SAVE_RULE_BLOCK) {
      return { nextContent: existingContent, changed: false };
    }
    const prefix = normalized.slice(0, startIdx).trimEnd();
    const suffix = normalized.slice(afterEnd).trimStart();
    const parts = [prefix, AUTO_SAVE_RULE_BLOCK, suffix].filter(
      (part) => part.length > 0
    );
    return { nextContent: `${parts.join("\n\n")}\n`, changed: true };
  }

  const trimmed = normalized.trimEnd();
  const nextContent = trimmed
    ? `${trimmed}\n\n${AUTO_SAVE_RULE_BLOCK}\n`
    : `${AUTO_SAVE_RULE_BLOCK}\n`;
  return { nextContent, changed: true };
}

export function injectGlobalAutoCheckpointRules(options: {
  homeDir?: string;
  env?: NodeJS.ProcessEnv;
  backup?: boolean;
  dryRun?: boolean;
  clientIds?: string[];
  createIfMissing?: boolean;
} = {}): RuleInjectionOutcome[] {
  const homeDir = options.homeDir ?? process.env.HOME ?? process.env.USERPROFILE ?? ".";
  const env = options.env ?? process.env;
  const codexHome = env.CODEX_HOME?.trim() || path.join(homeDir, ".codex");

  const ruleTargets: Array<{
    clientId: "claude-code" | "codex-cli";
    filePath: string;
    dirExists: boolean;
  }> = [
    {
      clientId: "claude-code",
      filePath: path.join(homeDir, ".claude", "CLAUDE.md"),
      dirExists:
        fs.existsSync(path.join(homeDir, ".claude")) ||
        fs.existsSync(path.join(homeDir, ".claude.json")),
    },
    {
      clientId: "codex-cli",
      filePath: path.join(codexHome, "AGENTS.md"),
      dirExists: fs.existsSync(codexHome),
    },
  ];

  const filterSet =
    options.clientIds && options.clientIds.length > 0
      ? new Set(options.clientIds)
      : null;

  return ruleTargets
    .filter((t) => !filterSet || filterSet.has(t.clientId))
    .map((target) => {
      const exists = fs.existsSync(target.filePath);
      const shouldWrite =
        exists || Boolean(options.createIfMissing) || target.dirExists;

      if (!shouldWrite) {
        return {
          filePath: target.filePath,
          clientId: target.clientId,
          status: "skipped",
          message: `Skipped ${target.filePath} (client not detected).`,
        };
      }

      const existingContent = exists
        ? fs.readFileSync(target.filePath, "utf8")
        : "";
      const { nextContent, changed } =
        upsertAutoCheckpointRuleBlock(existingContent);

      if (!changed) {
        return {
          filePath: target.filePath,
          clientId: target.clientId,
          status: "unchanged",
          message: `Auto-checkpoint rule already up to date in ${target.filePath}.`,
        };
      }

      if (options.dryRun) {
        return {
          filePath: target.filePath,
          clientId: target.clientId,
          status: exists ? "updated" : "created",
          message: `[dry-run] Would ${exists ? "update" : "create"} ${target.filePath}`,
        };
      }

      let backupPath: string | undefined;
      if (exists && options.backup !== false) {
        backupPath = createBackup(target.filePath);
      }

      writeFileAtomic(target.filePath, nextContent);
      return {
        filePath: target.filePath,
        clientId: target.clientId,
        status: exists ? "updated" : "created",
        backupPath,
        message: exists
          ? backupPath
            ? `Injected auto-checkpoint rule into ${target.filePath} (backup: ${backupPath})`
            : `Injected auto-checkpoint rule into ${target.filePath}`
          : `Created ${target.filePath} with auto-checkpoint rule`,
      };
    });
}

