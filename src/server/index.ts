#!/usr/bin/env node
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { MemBridgeDB, resolveDefaultDbPath } from "../db/database.js";
import { createMemBridgeMcpServer } from "./mcp.js";

export async function startStdioServer(
  dbPath: string = resolveDefaultDbPath()
): Promise<void> {
  const db = await MemBridgeDB.open(dbPath);
  const server = createMemBridgeMcpServer(db);
  const transport = new StdioServerTransport();

  const shutdown = async () => {
    try {
      await server.close();
    } catch {
      // ignore close error
    }
    try {
      db.close();
    } catch {
      // ignore close error
    }
    process.exit(0);
  };

  process.once("SIGINT", () => {
    void shutdown();
  });
  process.once("SIGTERM", () => {
    void shutdown();
  });

  await server.connect(transport);
  console.error(`[membridge] MCP server running on stdio (db: ${db.getDbPath()})`);
}

// Run when invoked directly as the server executable (including via npm bin symlinks)
const isDirectExecution = (() => {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();

if (isDirectExecution) {
  startStdioServer().catch((err) => {
    console.error("[membridge] Fatal server error:", err);
    process.exit(1);
  });
}
