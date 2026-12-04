"use client";

import React, { useState } from "react";
import {
  X,
  Info,
  Copy,
  Check,
  ShieldCheck,
  Tag,
  ExternalLink,
} from "lucide-react";
import {
  APP_VERSION,
  GIT_COMMIT,
  BUILD_TIME,
  APP_BUILD_LABEL,
  GITHUB_REPO_URL,
} from "@/lib/version";
import { useBodyScrollLock } from "@/lib/use-body-scroll-lock";

interface AboutModalProps {
  isOpen: boolean;
  onClose: () => void;
  version?: string;
}

function formatBuildTime(isoString: string | null): string {
  if (!isoString) return "Local development build";
  try {
    const date = new Date(isoString);
    if (Number.isNaN(date.getTime())) return isoString;
    return date.toLocaleString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      timeZoneName: "short",
    });
  } catch {
    return isoString;
  }
}

export function AboutModal({ isOpen, onClose, version }: AboutModalProps) {
  const [copied, setCopied] = useState(false);

  useBodyScrollLock(isOpen);

  if (!isOpen) return null;

  const displayVersion = version || APP_VERSION;
  const fullBuildString =
    GIT_COMMIT !== "dev"
      ? `v${displayVersion} (${GIT_COMMIT})`
      : APP_BUILD_LABEL;

  const handleCopy = () => {
    navigator.clipboard.writeText(fullBuildString);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex justify-center p-2 sm:p-4 bg-slate-900/40 backdrop-blur-xs animate-in fade-in duration-150 overflow-y-auto overscroll-contain"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-2xl shadow-2xl border border-slate-200/80 w-full max-w-md overflow-hidden animate-in zoom-in-95 duration-150 flex flex-col max-h-[min(100%,calc(100dvh-1rem))] sm:max-h-[min(100%,90dvh)] my-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="flex items-start justify-between gap-2 px-4 sm:px-6 py-3.5 sm:py-4.5 border-b border-slate-100 bg-slate-50/50 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 bg-blue-50 text-blue-600 rounded-xl border border-blue-100 shrink-0">
              <Info className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-slate-900">
                About Trade Tracker
              </h2>
              <p className="text-xs text-slate-500">
                Application details and running version
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer shrink-0"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Modal Content */}
        <div className="p-4 sm:p-6 space-y-4 overflow-y-auto flex-1 min-h-0 overscroll-contain">
          <div className="flex items-center gap-3.5 p-3.5 bg-slate-50 rounded-xl border border-slate-100">
            <div className="w-12 h-12 rounded-xl overflow-hidden shrink-0 shadow-xs flex items-center justify-center bg-white border border-slate-200/60">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/logo.svg"
                alt="Trade Tracker Logo"
                className="w-10 h-10 object-contain rounded-lg"
              />
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-bold text-sm text-slate-900">
                  Cheetah Trade Tracker
                </span>
                <span className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200/60">
                  <Tag className="w-2.5 h-2.5" />
                  {fullBuildString}
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Trading Performance &amp; Risk Management
              </p>
            </div>
          </div>

          <div className="space-y-2 text-xs">
            <div className="flex items-center justify-between py-2 border-b border-slate-100">
              <span className="text-slate-500 font-medium">Running Version</span>
              <div className="flex items-center gap-1.5">
                <span className="font-mono font-semibold text-slate-800">
                  v{displayVersion}
                </span>
                <button
                  type="button"
                  onClick={handleCopy}
                  className="p-1 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded transition-colors cursor-pointer"
                  title="Copy build info"
                >
                  {copied ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between py-2 border-b border-slate-100">
              <span className="text-slate-500 font-medium">Build Commit</span>
              {GIT_COMMIT !== "dev" ? (
                <a
                  href={`${GITHUB_REPO_URL}/commit/${GIT_COMMIT}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-mono font-semibold text-blue-600 hover:text-blue-700 hover:underline"
                >
                  {GIT_COMMIT}
                  <ExternalLink className="w-3 h-3" />
                </a>
              ) : (
                <span className="font-mono text-slate-600">dev</span>
              )}
            </div>

            <div className="flex items-center justify-between py-2 border-b border-slate-100">
              <span className="text-slate-500 font-medium">Built On</span>
              <span className="font-mono text-slate-800">
                {formatBuildTime(BUILD_TIME)}
              </span>
            </div>

            <div className="flex items-center justify-between py-2 border-b border-slate-100">
              <span className="text-slate-500 font-medium">Environment</span>
              <span className="font-mono text-slate-800">
                {process.env.NODE_ENV || "production"}
              </span>
            </div>

            <div className="flex items-center justify-between py-2 border-b border-slate-100">
              <span className="text-slate-500 font-medium">Architecture</span>
              <span className="text-slate-800">Next.js 15 App Router</span>
            </div>

            <div className="flex items-center justify-between py-2">
              <span className="text-slate-500 font-medium">Database</span>
              <span className="text-slate-800">SQLite (Local &amp; Persistent)</span>
            </div>
          </div>

          <div className="p-3 bg-blue-50/50 rounded-xl border border-blue-100 text-[11px] text-blue-700 flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-blue-600" />
            <span>
              Disciplined trade performance tracking with live market quotes, risk-first position sizing, and European currency conversions.
            </span>
          </div>
        </div>

        {/* Modal Footer */}
        <div className="px-4 sm:px-6 py-3.5 bg-slate-50/70 border-t border-slate-100 flex items-center justify-between shrink-0">
          <span className="text-[11px] text-slate-400 font-mono">
            /api/version
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 shadow-2xs transition-colors cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

