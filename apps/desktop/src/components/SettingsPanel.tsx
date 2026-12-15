import React, { useEffect, useState } from "react";
import {
  CheckCircle2,
  Database,
  KeyRound,
  Save,
  Shield,
  Sparkles,
} from "lucide-react";
import type { AppSettings, DbOverview } from "../types";

interface SettingsPanelProps {
  settings: AppSettings;
  dbOverview: DbOverview;
  onSaveSettings: (next: AppSettings) => Promise<void>;
  onActivateLicense: (key: string, email?: string) => Promise<void>;
  onDeactivateLicense: () => Promise<void>;
}

export const SettingsPanel: React.FC<SettingsPanelProps> = ({
  settings,
  dbOverview,
  onSaveSettings,
  onActivateLicense,
  onDeactivateLicense,
}) => {
  const [dbPath, setDbPath] = useState(settings.dbPath);
  const [autoBackup, setAutoBackup] = useState(settings.autoBackup);
  const [licenseKey, setLicenseKey] = useState(settings.licenseKey);
  const [licenseEmail, setLicenseEmail] = useState(settings.licenseEmail ?? "");
  const [saving, setSaving] = useState(false);
  const [activating, setActivating] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  useEffect(() => {
    setDbPath(settings.dbPath);
    setAutoBackup(settings.autoBackup);
    setLicenseKey(settings.licenseKey);
    setLicenseEmail(settings.licenseEmail ?? "");
  }, [settings]);

  const isPro = settings.licenseStatus === "pro";

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      await onSaveSettings({
        ...settings,
        dbPath: dbPath.trim() || settings.dbPath,
        autoBackup,
      });
      setFeedback({ type: "ok", text: "Settings saved to ~/.membridge/settings.json." });
    } catch (err) {
      setFeedback({
        type: "err",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSaving(false);
    }
  };

  const handleToggleBackup = async () => {
    const nextVal = !autoBackup;
    setAutoBackup(nextVal);
    setFeedback(null);
    try {
      await onSaveSettings({
        ...settings,
        dbPath: dbPath.trim() || settings.dbPath,
        autoBackup: nextVal,
      });
    } catch (err) {
      setFeedback({
        type: "err",
        text: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const handleLicenseSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setActivating(true);
    setFeedback(null);
    try {
      await onActivateLicense(licenseKey, licenseEmail);
      setFeedback({ type: "ok", text: "MemBridge Pro license activated." });
    } catch (err) {
      setFeedback({
        type: "err",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setActivating(false);
    }
  };

  const handleDeactivate = async () => {
    setActivating(true);
    setFeedback(null);
    try {
      await onDeactivateLicense();
      setFeedback({ type: "ok", text: "License deactivated." });
    } catch (err) {
      setFeedback({
        type: "err",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setActivating(false);
    }
  };

  return (
    <div className="space-y-4">
      {feedback && (
        <div
          className={`rounded-xl border p-3 text-xs ${
            feedback.type === "ok"
              ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-200"
              : "border-red-500/25 bg-red-500/10 text-red-200"
          }`}
        >
          {feedback.text}
        </div>
      )}

      <form
        onSubmit={(e) => void handleSave(e)}
        className="space-y-3.5 rounded-xl border border-white/[0.08] bg-[#14161b] p-4"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Database className="h-4 w-4 text-zinc-400" />
            <h3 className="text-sm font-semibold text-zinc-100">
              Storage & Safety
            </h3>
          </div>
          <span className="rounded border border-white/[0.08] bg-white/[0.03] px-2 py-0.5 text-[11px] text-zinc-400">
            {dbOverview.dbExists
              ? `${dbOverview.projectCount} projects · ${dbOverview.totalCheckpoints} checkpoints`
              : "DB initializes on first checkpoint"}
          </span>
        </div>

        <div>
          <label
            htmlFor="db-path-input"
            className="block text-xs font-medium text-zinc-300"
          >
            SQLite Database Path
          </label>
          <div className="mt-1.5 flex gap-2">
            <input
              id="db-path-input"
              type="text"
              value={dbPath}
              onChange={(e) => setDbPath(e.target.value)}
              className="min-w-0 flex-1 rounded-lg border border-white/[0.08] bg-[#0e0f12] px-3 py-1.5 font-mono text-xs text-zinc-100 focus:border-emerald-500/50 focus:outline-none"
            />
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-white/[0.05] px-3 py-1.5 text-xs font-medium text-zinc-100 transition hover:bg-white/[0.1] disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              Save
            </button>
          </div>
        </div>

        <div className="flex items-center justify-between border-t border-white/[0.06] pt-3">
          <div className="pr-3">
            <div className="flex items-center gap-1.5 text-xs font-medium text-zinc-200">
              <Shield className="h-3.5 w-3.5 text-emerald-400" />
              Auto-backup client configs (.bak)
            </div>
            <p className="mt-0.5 text-[11px] text-zinc-400">
              Always copy existing MCP config files to a{" "}
              <code className="font-mono text-zinc-300">.bak</code> file before
              writing changes.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={autoBackup}
            onClick={() => void handleToggleBackup()}
            className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition ${
              autoBackup ? "bg-emerald-500" : "bg-zinc-700"
            }`}
          >
            <span
              className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition ${
                autoBackup ? "translate-x-4.5" : "translate-x-1"
              }`}
            />
          </button>
        </div>
      </form>

      <form
        onSubmit={(e) => void handleLicenseSubmit(e)}
        className="space-y-3.5 rounded-xl border border-white/[0.08] bg-[#14161b] p-4"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-zinc-400" />
            <h3 className="text-sm font-semibold text-zinc-100">
              MemBridge Pro License
            </h3>
          </div>
          {isPro ? (
            <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-semibold text-emerald-300">
              <CheckCircle2 className="h-3 w-3" />
              Pro Active
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-md border border-white/[0.08] bg-white/[0.04] px-2 py-0.5 text-[11px] font-medium text-zinc-400">
              Free Edition
            </span>
          )}
        </div>

        <p className="text-xs leading-relaxed text-zinc-400">
          Activate a commercial license key (LemonSqueezy / Stripe ready) to
          unlock encrypted cloud sync, team shared workspaces, and automated
          handoff hooks.
        </p>

        <div className="space-y-2.5">
          <div>
            <label
              htmlFor="license-key-input"
              className="block text-xs font-medium text-zinc-300"
            >
              License Key
            </label>
            <input
              id="license-key-input"
              type="text"
              value={licenseKey}
              onChange={(e) => setLicenseKey(e.target.value)}
              placeholder="MEMB-XXXX-XXXX-XXXX"
              disabled={isPro}
              className="mt-1 w-full rounded-lg border border-white/[0.08] bg-[#0e0f12] px-3 py-1.5 font-mono text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-emerald-500/50 focus:outline-none disabled:opacity-60"
            />
          </div>

          <div>
            <label
              htmlFor="license-email-input"
              className="block text-xs font-medium text-zinc-300"
            >
              Billing Email (optional)
            </label>
            <input
              id="license-email-input"
              type="email"
              value={licenseEmail}
              onChange={(e) => setLicenseEmail(e.target.value)}
              placeholder="you@company.com"
              disabled={isPro}
              className="mt-1 w-full rounded-lg border border-white/[0.08] bg-[#0e0f12] px-3 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-emerald-500/50 focus:outline-none disabled:opacity-60"
            />
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 pt-1">
          {isPro ? (
            <button
              type="button"
              onClick={() => void handleDeactivate()}
              disabled={activating}
              className="rounded-lg border border-white/[0.08] bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-white/[0.08] disabled:opacity-50"
            >
              Deactivate Key
            </button>
          ) : (
            <button
              type="submit"
              disabled={activating || !licenseKey.trim()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400 disabled:opacity-50"
            >
              <Sparkles className="h-3.5 w-3.5" />
              {activating ? "Activating..." : "Activate License"}
            </button>
          )}
        </div>
      </form>
    </div>
  );
};
