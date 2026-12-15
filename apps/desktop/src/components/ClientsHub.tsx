import React, { useState } from "react";
import {
  CheckCircle2,
  Link2,
  RefreshCw,
  ShieldCheck,
  Terminal,
  AlertCircle,
  Sparkles,
  Bot,
  Cpu,
} from "lucide-react";
import type { ClientStatus, ConnectOutcome } from "../types";

interface ClientsHubProps {
  clients: ClientStatus[];
  loading: boolean;
  autoBackup: boolean;
  expanded: boolean;
  onRefresh: () => Promise<void>;
  onConnect: (clientIds: string[] | null, createAll: boolean) => Promise<ConnectOutcome[]>;
}

function ClientIcon({ id }: { id: string }) {
  switch (id) {
    case "claude-desktop":
      return <Bot className="h-4 w-4 text-amber-300" />;
    case "claude-code":
      return <Terminal className="h-4 w-4 text-amber-300" />;
    case "codex-cli":
      return <Cpu className="h-4 w-4 text-emerald-300" />;
    case "antigravity":
      return <Sparkles className="h-4 w-4 text-sky-300" />;
    default:
      return <Link2 className="h-4 w-4 text-zinc-300" />;
  }
}

export const ClientsHub: React.FC<ClientsHubProps> = ({
  clients,
  loading,
  autoBackup,
  expanded,
  onRefresh,
  onConnect,
}) => {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [outcomes, setOutcomes] = useState<ConnectOutcome[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const connectedCount = clients.filter((c) => c.configured).length;

  const handleConnectAll = async () => {
    setBusyId("ALL");
    setErrorMsg(null);
    try {
      const res = await onConnect(null, true);
      setOutcomes(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleConnectOne = async (clientId: string) => {
    setBusyId(clientId);
    setErrorMsg(null);
    try {
      const res = await onConnect([clientId], false);
      setOutcomes(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#14161b] p-3.5">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold text-zinc-100">
              AI Client Connections
            </h2>
            <span className="rounded-md border border-white/[0.08] bg-white/[0.04] px-1.5 py-0.5 text-[11px] font-medium text-zinc-300">
              {connectedCount}/{clients.length} linked
            </span>
          </div>
          <p className="mt-0.5 flex items-center gap-1.5 text-xs text-zinc-400">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
            {autoBackup
              ? "Automatic .bak backup enabled before edits"
              : "Auto-backup disabled in Settings"}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void onRefresh()}
            disabled={loading || busyId !== null}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-white/[0.04] px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-white/[0.08] disabled:opacity-50"
            title="Re-scan AI client config paths"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            {expanded && <span>Refresh</span>}
          </button>

          <button
            type="button"
            onClick={() => void handleConnectAll()}
            disabled={busyId !== null}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400 disabled:opacity-50"
          >
            <Link2 className="h-3.5 w-3.5" />
            <span>{busyId === "ALL" ? "Connecting..." : "Connect All"}</span>
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="flex items-start gap-2 rounded-xl border border-red-500/25 bg-red-500/10 p-3 text-xs text-red-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
          <span>{errorMsg}</span>
        </div>
      )}

      {outcomes.length > 0 && (
        <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/[0.07] p-3">
          <div className="mb-1.5 flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-emerald-300">
              Latest Sync Result
            </span>
            <button
              type="button"
              onClick={() => setOutcomes([])}
              className="text-[11px] text-zinc-400 hover:text-zinc-200"
            >
              Dismiss
            </button>
          </div>
          <ul className="space-y-1 text-xs text-zinc-300">
            {outcomes.map((o) => (
              <li key={o.clientId} className="flex items-start gap-2">
                <span className="mt-0.5 font-mono text-[10px] uppercase text-emerald-300">
                  [{o.status}]
                </span>
                <span className="min-w-0 flex-1 break-all">
                  <strong className="text-zinc-100">{o.displayName}:</strong>{" "}
                  {o.message}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div
        className={
          expanded
            ? "grid grid-cols-1 gap-3 md:grid-cols-2"
            : "space-y-2.5"
        }
      >
        {clients.map((client) => {
          const isBusy = busyId === client.id || busyId === "ALL";
          const statusBadge = client.configured ? (
            <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
              <CheckCircle2 className="h-3 w-3" />
              Connected
            </span>
          ) : client.exists ? (
            <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/25 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-300">
              Not Linked
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-md border border-white/[0.08] bg-white/[0.04] px-2 py-0.5 text-[11px] font-medium text-zinc-400">
              {client.detectedReason}
            </span>
          );

          return (
            <div
              key={client.id}
              className="flex flex-col justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#14161b] p-3.5 transition hover:border-white/[0.14]"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-start gap-2.5">
                  <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.03]">
                    <ClientIcon id={client.id} />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-medium text-zinc-100">
                        {client.displayName}
                      </h3>
                      {statusBadge}
                    </div>
                    <p
                      className="mt-1 truncate font-mono text-[11px] text-zinc-400"
                      title={client.configPath}
                    >
                      {client.configPath}
                    </p>
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between border-t border-white/[0.06] pt-2.5">
                <span className="font-mono text-[11px] uppercase text-zinc-500">
                  {client.format} config
                </span>

                <button
                  type="button"
                  onClick={() => void handleConnectOne(client.id)}
                  disabled={isBusy}
                  className={
                    client.configured
                      ? "rounded-lg border border-white/[0.08] bg-white/[0.04] px-2.5 py-1 text-xs font-medium text-zinc-200 transition hover:bg-white/[0.08] disabled:opacity-50"
                      : "rounded-lg bg-zinc-100 px-2.5 py-1 text-xs font-semibold text-zinc-950 transition hover:bg-white disabled:opacity-50"
                  }
                >
                  {isBusy
                    ? "Working..."
                    : client.configured
                      ? "Re-sync"
                      : "Connect"}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
