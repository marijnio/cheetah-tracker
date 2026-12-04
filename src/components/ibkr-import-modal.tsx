"use client";

import React, { useState, useMemo, useRef, useEffect } from "react";
import {
  X,
  Upload,
  FileCode2,
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Search,
  ChevronDown,
  ChevronRight,
  RefreshCw,
  ShieldAlert,
  Link2,
} from "lucide-react";
import type { ComputedTrade, PortfolioKPIs } from "@/lib/trade-math";
import type {
  SecurityRecord,
  ForexPairRecord,
  PublicUser,
} from "@/lib/db/schema";
import type {
  BrokerSource,
  IbkrImportCandidate,
  IbkrParseSummary,
  IbkrStatementMeta,
} from "@/lib/ibkr-parser";
import type {
  IbkrApprovedAction,
  IbkrApprovedImportItem,
} from "@/lib/db";
import { useBodyScrollLock } from "@/lib/use-body-scroll-lock";

interface OpenTradeOption {
  id: number;
  ticker: string;
  securityName: string;
  startDate: string;
  shares: number;
  buyPrice: number;
  initialStopLoss: number;
  currency: string;
  entryFxRateToEur: number;
}

interface PreviewResponse {
  mode: "preview";
  broker?: BrokerSource;
  statement: IbkrStatementMeta;
  summary: IbkrParseSummary;
  candidates: IbkrImportCandidate[];
  openTrades: OpenTradeOption[];
  error?: string;
}

export interface IbkrApplyResponse {
  mode: "apply";
  importedCount: number;
  closedCount: number;
  trimmedCount: number;
  createdSecuritiesCount: number;
  syncedSecuritiesCount: number;
  quoteSyncWarnings?: Array<{ ticker: string; error: string }>;
  cashDeltaEur: number;
  user: PublicUser;
  trades: ComputedTrade[];
  kpis: PortfolioKPIs;
  securities: SecurityRecord[];
  forexPairs: ForexPairRecord[];
  error?: string;
}

interface RowDraft {
  selected: boolean;
  tickerOverride: string;
  stopLossInput: string;
  startDateInput: string;
  buyPriceInput: string;
  matchMode: "MATCH_OPEN" | "STANDALONE";
  matchedOpenTradeId: number | null;
  quoteProvider: "YAHOO" | "MANUAL";
}

type FilterTab =
  | "ALL"
  | "OPEN"
  | "CLOSED"
  | "MATCH_EXISTING"
  | "UNMATCHED"
  | "DUPLICATES";

interface IbkrImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onApplied: (payload: IbkrApplyResponse) => void;
}

const CURRENCY_SYMBOLS: Record<string, string> = {
  USD: "$",
  EUR: "€",
  CAD: "CA$",
  SEK: "kr ",
  DKK: "kr ",
  GBP: "£",
  CHF: "CHF ",
};

function fmtPrice(val: number | null | undefined, ccy: string): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  const sym = CURRENCY_SYMBOLS[ccy.toUpperCase()] ?? `${ccy} `;
  return `${sym}${val.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  })}`;
}

function fmtSignedEur(val: number): string {
  const sign = val > 0 ? "+" : val < 0 ? "-" : "";
  return `${sign}€${Math.abs(val).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function computeMinus6PercentStop(buyPrice: number): string {
  if (!Number.isFinite(buyPrice) || buyPrice <= 0) return "";
  const raw = buyPrice * 0.94;
  const formatted =
    buyPrice >= 10 ? raw.toFixed(2) : Number(raw.toFixed(4)).toString();
  const num = Number(formatted);
  if (Number.isFinite(num) && num > 0 && num < buyPrice) {
    return formatted;
  }
  return Number(raw.toFixed(6)).toString();
}

function buildCommissionNote(
  entryComm: number,
  exitComm: number,
  commissionCurrency: string,
  includeInPrice: boolean,
  broker: BrokerSource = "IBKR"
): string {
  const ccy = (commissionCurrency || "USD").toUpperCase();
  const sym = CURRENCY_SYMBOLS[ccy] ?? `${ccy} `;
  const parts: string[] = [];
  if (entryComm > 0.0001) parts.push(`${sym}${entryComm.toFixed(2)} entry`);
  if (exitComm > 0.0001) parts.push(`${sym}${exitComm.toFixed(2)} exit`);
  const label = broker === "DEGIRO" ? "DEGIRO Import" : "IBKR Import";
  const feeWord = broker === "DEGIRO" ? "Fees" : "Comm";
  if (parts.length === 0) return label;
  return `${label} • ${feeWord}: ${parts.join(", ")}${
    includeInPrice ? " (included in price)" : ""
  }`;
}

export function IbkrImportModal({
  isOpen,
  onClose,
  onApplied,
}: IbkrImportModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [step, setStep] = useState<"UPLOAD" | "REVIEW">("UPLOAD");
  const [isDragging, setIsDragging] = useState(false);
  const [isParsing, setIsParsing] = useState(false);
  const [isApplying, setIsApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string>("");
  const [showGuide, setShowGuide] = useState(false);

  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [drafts, setDrafts] = useState<Record<string, RowDraft>>({});
  const [editingTickerId, setEditingTickerId] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<FilterTab>("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const [includeCommissionsInPrice, setIncludeCommissionsInPrice] =
    useState(false);
  const [adjustCashBalance, setAdjustCashBalance] = useState(false);
  const [syncNewSecurityQuotes, setSyncNewSecurityQuotes] = useState(true);

  useBodyScrollLock(isOpen);

  useEffect(() => {
    if (!isOpen) {
      setStep("UPLOAD");
      setPreview(null);
      setDrafts({});
      setError(null);
      setFileName("");
      setActiveTab("ALL");
      setSearchQuery("");
      setEditingTickerId(null);
      setIsDragging(false);
      setIsParsing(false);
      setIsApplying(false);
    }
  }, [isOpen]);

  const initDraftsFromPreview = (data: PreviewResponse) => {
    const initial: Record<string, RowDraft> = {};
    for (const c of data.candidates) {
      const hasMatch =
        (c.kind === "CLOSE_EXISTING" || c.kind === "TRIM_EXISTING") &&
        c.matchedOpenTradeId !== null;
      initial[c.candidateId] = {
        selected: false, // Always unchecked by default
        tickerOverride: c.resolvedTicker,
        stopLossInput: "",
        startDateInput: c.startDate || "",
        buyPriceInput:
          c.kind === "UNMATCHED_EXIT" && c.inferredBuyPrice !== null
            ? String(c.inferredBuyPrice)
            : "",
        matchMode: hasMatch ? "MATCH_OPEN" : "STANDALONE",
        matchedOpenTradeId: c.matchedOpenTradeId,
        quoteProvider: "YAHOO",
      };
    }
    setDrafts(initial);
  };

  const processFile = async (file: File) => {
    setError(null);
    setFileName(file.name);
    setIsParsing(true);
    try {
      const fileContent = await file.text();
      const res = await fetch("/api/trades/import-ibkr", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "preview", fileContent, fileName: file.name }),
      });
      const data = (await res.json()) as PreviewResponse;
      if (!res.ok) {
        throw new Error(data.error || "Failed to parse broker export file.");
      }
      setPreview(data);
      initDraftsFromPreview(data);
      setActiveTab("ALL");
      setStep("REVIEW");
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to read broker export file."
      );
    } finally {
      setIsParsing(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const openTradesMap = useMemo(() => {
    const m = new Map<number, OpenTradeOption>();
    for (const ot of preview?.openTrades ?? []) {
      m.set(ot.id, ot);
    }
    return m;
  }, [preview]);

  const positionGroupSharesCount = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of preview?.candidates ?? []) {
      if (c.positionGroupKey) {
        counts.set(c.positionGroupKey, (counts.get(c.positionGroupKey) ?? 0) + 1);
      }
    }
    return counts;
  }, [preview]);

  const getEffectiveAction = (
    c: IbkrImportCandidate,
    draft: RowDraft | undefined
  ): IbkrApprovedAction => {
    if (c.kind === "NEW_OPEN") return "NEW_OPEN";
    if (c.kind === "CLOSED_ROUND_TRIP") return "CLOSED_ROUND_TRIP";
    if (draft?.matchMode === "MATCH_OPEN" && draft.matchedOpenTradeId !== null) {
      const ot = openTradesMap.get(draft.matchedOpenTradeId);
      if (ot && Math.abs(c.shares - ot.shares) <= 1e-6) {
        return "CLOSE_EXISTING";
      }
      return "TRIM_EXISTING";
    }
    return "STANDALONE_EXIT";
  };

  const getEffectiveBuyPrice = (
    c: IbkrImportCandidate,
    draft: RowDraft | undefined,
    action: IbkrApprovedAction
  ): number | null => {
    if (action === "CLOSE_EXISTING" || action === "TRIM_EXISTING") {
      const ot = draft?.matchedOpenTradeId
        ? openTradesMap.get(draft.matchedOpenTradeId)
        : undefined;
      return ot ? ot.buyPrice : null;
    }
    if (action === "STANDALONE_EXIT") {
      const parsed = Number(draft?.buyPriceInput);
      return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
    }
    return includeCommissionsInPrice ? c.netBuyPrice : c.rawBuyPrice;
  };

  const getEffectiveSellPrice = (
    c: IbkrImportCandidate,
    action: IbkrApprovedAction
  ): number | null => {
    if (action === "NEW_OPEN") return null;
    return includeCommissionsInPrice ? c.netSellPrice : c.rawSellPrice;
  };

  // Validate cumulative shares sold per matchedOpenTradeId across all checked items
  const matchedSharesSumByOpenId = useMemo(() => {
    const sums = new Map<number, number>();
    for (const c of preview?.candidates ?? []) {
      const d = drafts[c.candidateId];
      if (!d?.selected) continue;
      const action = getEffectiveAction(c, d);
      if (
        (action === "CLOSE_EXISTING" || action === "TRIM_EXISTING") &&
        d.matchedOpenTradeId !== null
      ) {
        sums.set(
          d.matchedOpenTradeId,
          (sums.get(d.matchedOpenTradeId) ?? 0) + c.shares
        );
      }
    }
    return sums;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preview, drafts, openTradesMap]);

  const validateRow = (
    c: IbkrImportCandidate,
    draft: RowDraft | undefined
  ): string | null => {
    if (!draft?.selected) return null;
    const action = getEffectiveAction(c, draft);

    if (action === "CLOSE_EXISTING" || action === "TRIM_EXISTING") {
      if (!draft.matchedOpenTradeId) return "Select an open trade";
      const ot = openTradesMap.get(draft.matchedOpenTradeId);
      if (!ot) return "Linked open trade not found";
      const totalMatched = matchedSharesSumByOpenId.get(ot.id) ?? 0;
      if (totalMatched > ot.shares + 1e-6) {
        return `Selected sells (${totalMatched}) exceed open shares (${ot.shares})`;
      }
      return null;
    }

    if (!draft.tickerOverride.trim()) return "Ticker required";
    const startDate =
      action === "STANDALONE_EXIT" ? draft.startDateInput.trim() : c.startDate;
    if (!startDate || !/^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
      return "Start Date required";
    }
    const buyPrice = getEffectiveBuyPrice(c, draft, action);
    if (buyPrice === null || buyPrice <= 0) {
      return "Buy Price required";
    }
    const sl = Number(draft.stopLossInput);
    if (!draft.stopLossInput.trim() || !Number.isFinite(sl) || sl <= 0) {
      return "Stop loss required";
    }
    if (sl >= buyPrice) {
      return "Stop loss must be below Buy Price";
    }
    return null;
  };

  const tabCounts = useMemo(() => {
    const list = preview?.candidates ?? [];
    return {
      ALL: list.length,
      OPEN: list.filter((c) => c.kind === "NEW_OPEN").length,
      CLOSED: list.filter((c) => c.kind === "CLOSED_ROUND_TRIP").length,
      MATCH_EXISTING: list.filter(
        (c) => c.kind === "CLOSE_EXISTING" || c.kind === "TRIM_EXISTING"
      ).length,
      UNMATCHED: list.filter((c) => c.kind === "UNMATCHED_EXIT").length,
      DUPLICATES: list.filter((c) => c.duplicateStatus !== "NONE").length,
    };
  }, [preview]);

  const filteredCandidates = useMemo(() => {
    const list = preview?.candidates ?? [];
    const q = searchQuery.trim().toLowerCase();
    return list.filter((c) => {
      if (activeTab === "OPEN" && c.kind !== "NEW_OPEN") return false;
      if (activeTab === "CLOSED" && c.kind !== "CLOSED_ROUND_TRIP") return false;
      if (
        activeTab === "MATCH_EXISTING" &&
        c.kind !== "CLOSE_EXISTING" &&
        c.kind !== "TRIM_EXISTING"
      ) {
        return false;
      }
      if (activeTab === "UNMATCHED" && c.kind !== "UNMATCHED_EXIT") return false;
      if (activeTab === "DUPLICATES" && c.duplicateStatus === "NONE") {
        return false;
      }
      if (q) {
        const draftTicker = drafts[c.candidateId]?.tickerOverride || c.resolvedTicker;
        const match =
          draftTicker.toLowerCase().includes(q) ||
          c.ibkrSymbol.toLowerCase().includes(q) ||
          c.description.toLowerCase().includes(q) ||
          (c.isin && c.isin.toLowerCase().includes(q));
        if (!match) return false;
      }
      return true;
    });
  }, [preview, activeTab, searchQuery, drafts]);

  const selectionSummary = useMemo(() => {
    let total = 0;
    let openCount = 0;
    let closedCount = 0;
    let matchCount = 0;
    let standaloneCount = 0;
    let invalidCount = 0;
    let missingStopLossCount = 0;
    let estimatedCashDelta = 0;

    for (const c of preview?.candidates ?? []) {
      const d = drafts[c.candidateId];
      if (!d?.selected) continue;
      total++;
      const action = getEffectiveAction(c, d);
      if (action === "NEW_OPEN") openCount++;
      else if (action === "CLOSED_ROUND_TRIP") closedCount++;
      else if (action === "CLOSE_EXISTING" || action === "TRIM_EXISTING")
        matchCount++;
      else standaloneCount++;

      if (validateRow(c, d) !== null) invalidCount++;

      const buyP = getEffectiveBuyPrice(c, d, action);
      if (
        action !== "CLOSE_EXISTING" &&
        action !== "TRIM_EXISTING" &&
        buyP !== null &&
        buyP > 0
      ) {
        const slNum = Number(d.stopLossInput);
        if (
          !d.stopLossInput.trim() ||
          !Number.isFinite(slNum) ||
          slNum <= 0 ||
          slNum >= buyP
        ) {
          missingStopLossCount++;
        }
      }
      const sellP = getEffectiveSellPrice(c, action);
      if (action === "NEW_OPEN" && buyP) {
        estimatedCashDelta -= c.shares * buyP * c.entryFxRateToEur;
      } else if (
        (action === "CLOSED_ROUND_TRIP" || action === "STANDALONE_EXIT") &&
        buyP &&
        sellP
      ) {
        estimatedCashDelta +=
          c.shares * sellP * c.exitFxRateToEur -
          c.shares * buyP * c.entryFxRateToEur;
      } else if (
        (action === "CLOSE_EXISTING" || action === "TRIM_EXISTING") &&
        sellP
      ) {
        estimatedCashDelta += c.shares * sellP * c.exitFxRateToEur;
      }
    }

    return {
      total,
      openCount,
      closedCount,
      matchCount,
      standaloneCount,
      invalidCount,
      missingStopLossCount,
      estimatedCashDelta,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preview, drafts, includeCommissionsInPrice, openTradesMap, matchedSharesSumByOpenId]);

  const updateDraft = (candidateId: string, patch: Partial<RowDraft>) => {
    setDrafts((prev) => {
      const curr = prev[candidateId];
      if (!curr) return prev;
      return {
        ...prev,
        [candidateId]: { ...curr, ...patch },
      };
    });
  };

  const toggleQuoteProviderForCandidate = (c: IbkrImportCandidate) => {
    if (!preview) return;
    setDrafts((prev) => {
      const curr = prev[c.candidateId];
      if (!curr) return prev;
      const nextProvider: "YAHOO" | "MANUAL" =
        curr.quoteProvider === "YAHOO" ? "MANUAL" : "YAHOO";
      const next = { ...prev };
      const targetIsin = c.isin?.trim().toUpperCase() || null;
      const targetTicker = curr.tickerOverride.trim().toUpperCase();

      for (const sibling of preview.candidates) {
        if (sibling.existingSecurityId !== null) continue;
        const sibDraft = next[sibling.candidateId];
        if (!sibDraft) continue;
        const sibIsin = sibling.isin?.trim().toUpperCase() || null;
        const sibTicker = sibDraft.tickerOverride.trim().toUpperCase();
        const sameSecurity =
          (targetIsin && sibIsin && targetIsin === sibIsin) ||
          sibTicker === targetTicker;
        if (sameSecurity) {
          next[sibling.candidateId] = {
            ...sibDraft,
            quoteProvider: nextProvider,
          };
        }
      }
      return next;
    });
  };

  const handleSelectVisibleNew = () => {
    setDrafts((prev) => {
      const next = { ...prev };
      for (const c of filteredCandidates) {
        const d = next[c.candidateId];
        if (!d) continue;
        const action = getEffectiveAction(c, d);
        if (c.duplicateStatus === "NONE" && action !== "STANDALONE_EXIT") {
          next[c.candidateId] = { ...d, selected: true };
        }
      }
      return next;
    });
  };

  const handleClearSelection = () => {
    setDrafts((prev) => {
      const next: Record<string, RowDraft> = {};
      for (const [id, d] of Object.entries(prev)) {
        next[id] = { ...d, selected: false };
      }
      return next;
    });
  };

  const handleFillMinus6PercentOnSelected = () => {
    if (!preview) return;
    setDrafts((prev) => {
      const next = { ...prev };
      for (const c of preview.candidates) {
        const d = next[c.candidateId];
        if (!d?.selected) continue;
        const action = getEffectiveAction(c, d);
        if (action === "CLOSE_EXISTING" || action === "TRIM_EXISTING") continue;
        const buyPrice = getEffectiveBuyPrice(c, d, action);
        if (buyPrice === null || buyPrice <= 0) continue;
        const slNum = Number(d.stopLossInput);
        const alreadyValid =
          d.stopLossInput.trim() !== "" &&
          Number.isFinite(slNum) &&
          slNum > 0 &&
          slNum < buyPrice;
        if (!alreadyValid) {
          next[c.candidateId] = {
            ...d,
            stopLossInput: computeMinus6PercentStop(buyPrice),
          };
        }
      }
      return next;
    });
  };

  const handleApply = async () => {
    if (!preview || selectionSummary.total === 0 || selectionSummary.invalidCount > 0) {
      return;
    }

    setIsApplying(true);
    setError(null);
    try {
      const items: IbkrApprovedImportItem[] = [];

      for (const c of preview.candidates) {
        const d = drafts[c.candidateId];
        if (!d?.selected) continue;

        const action = getEffectiveAction(c, d);
        const buyPrice = getEffectiveBuyPrice(c, d, action);
        const sellPrice = getEffectiveSellPrice(c, action);
        const startDate =
          action === "STANDALONE_EXIT"
            ? d.startDateInput.trim()
            : action === "CLOSE_EXISTING" || action === "TRIM_EXISTING"
              ? openTradesMap.get(d.matchedOpenTradeId!)?.startDate ?? null
              : c.startDate;

        const includeComm =
          action !== "STANDALONE_EXIT" &&
          action !== "CLOSE_EXISTING" &&
          action !== "TRIM_EXISTING"
            ? includeCommissionsInPrice
            : action === "CLOSE_EXISTING" || action === "TRIM_EXISTING"
              ? includeCommissionsInPrice
              : false;

        items.push({
          action,
          ibkrRef: c.ibkrRef,
          ticker: d.tickerOverride.trim().toUpperCase(),
          description: c.description,
          isin: c.isin,
          gicsSector: c.existingGicsSector || "Uncategorized",
          quoteProvider:
            c.existingSecurityId === null ? d.quoteProvider : undefined,
          currency: c.currency,
          existingSecurityId: c.existingSecurityId,
          startDate,
          endDate: action === "NEW_OPEN" ? null : c.endDate,
          shares: c.shares,
          buyPrice,
          sellPrice,
          initialStopLoss:
            action === "CLOSE_EXISTING" || action === "TRIM_EXISTING"
              ? openTradesMap.get(d.matchedOpenTradeId!)?.initialStopLoss ?? null
              : Number(d.stopLossInput),
          entryFxRateToEur: c.entryFxRateToEur,
          exitFxRateToEur: c.exitFxRateToEur,
          positionGroupKey: c.positionGroupKey,
          matchedOpenTradeId:
            action === "CLOSE_EXISTING" || action === "TRIM_EXISTING"
              ? d.matchedOpenTradeId
              : null,
          notes: buildCommissionNote(
            c.entryCommission,
            c.exitCommission,
            c.commissionCurrency,
            includeComm,
            c.broker || preview.broker || preview.statement.broker || "IBKR"
          ),
        });
      }

      const res = await fetch("/api/trades/import-ibkr", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "apply",
          adjustCashBalance,
          syncNewSecurityQuotes,
          items,
        }),
      });
      const data = (await res.json()) as IbkrApplyResponse;
      if (!res.ok) {
        throw new Error(data.error || "Failed to import selected IBKR trades.");
      }

      onApplied(data);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to apply IBKR import."
      );
    } finally {
      setIsApplying(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex justify-center bg-slate-900/45 backdrop-blur-xs p-2 sm:p-4 overflow-y-auto overscroll-contain"
    >
      <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-6xl shadow-2xl overflow-hidden flex flex-col max-h-[min(100%,calc(100dvh-1rem))] sm:max-h-[min(100%,92dvh)] my-auto">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-4 sm:px-6 py-4 border-b border-slate-100 bg-slate-50/70 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-blue-600 text-white flex items-center justify-center shadow-xs shrink-0">
              <FileCode2 className="w-4.5 h-4.5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-bold text-slate-900 truncate">
                Import Trades (IBKR XML / DEGIRO CSV)
              </h2>
              <p className="text-xs text-slate-500 truncate">
                {step === "UPLOAD"
                  ? "Upload an IBKR Flex Query XML or DEGIRO Transactions CSV to preview and select trades"
                  : `${fileName} • Select the exact trades you want to import`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {step === "REVIEW" && (
              <button
                type="button"
                onClick={() => {
                  setStep("UPLOAD");
                  setPreview(null);
                  setError(null);
                }}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
              >
                Change File
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close modal"
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Hidden File Input */}
        <input
          ref={fileInputRef}
          type="file"
          accept=".xml,.csv,text/xml,application/xml,text/csv"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) processFile(file);
          }}
          className="hidden"
        />

        {/* Error Banner */}
        {error && (
          <div className="mx-4 sm:mx-6 mt-3 px-3.5 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-start gap-2 shrink-0">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span className="flex-1">{error}</span>
          </div>
        )}

        {/* Step 1: Upload */}
        {step === "UPLOAD" && (
          <div className="p-5 sm:p-8 space-y-5 overflow-y-auto flex-1 min-h-0 overscroll-contain">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                const file = e.dataTransfer.files?.[0];
                if (file) processFile(file);
              }}
              onClick={() => !isParsing && fileInputRef.current?.click()}
              className={`border-2 border-dashed rounded-2xl p-8 sm:p-12 text-center transition-all cursor-pointer ${
                isDragging
                  ? "border-blue-500 bg-blue-50/70"
                  : "border-slate-300 hover:border-blue-400 hover:bg-slate-50/60"
              }`}
            >
              <div className="w-12 h-12 rounded-2xl bg-blue-50 text-blue-600 flex items-center justify-center mx-auto mb-3">
                {isParsing ? (
                  <RefreshCw className="w-6 h-6 animate-spin" />
                ) : (
                  <Upload className="w-6 h-6" />
                )}
              </div>
              <p className="text-sm font-bold text-slate-900">
                {isParsing
                  ? `Parsing ${fileName}...`
                  : "Drop your IBKR XML or DEGIRO CSV here"}
              </p>
              <p className="text-xs text-slate-500 mt-1">
                or{" "}
                <span className="text-blue-600 font-semibold underline">
                  browse from your computer
                </span>
              </p>
              <div className="flex items-center justify-center gap-2 mt-3">
                <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[11px] font-medium">
                  IBKR Flex Query .xml
                </span>
                <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[11px] font-medium">
                  DEGIRO Transactions .csv
                </span>
              </div>
              <p className="text-[11px] text-slate-400 mt-3">
                Nothing is imported automatically — you will review and check
                individual trades on the next screen.
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50/70 overflow-hidden">
              <button
                type="button"
                onClick={() => setShowGuide((v) => !v)}
                className="w-full px-4 py-3 flex items-center justify-between text-xs font-semibold text-slate-700 hover:bg-slate-100/70 transition-colors cursor-pointer"
              >
                <span>How to export trades from IBKR or DEGIRO</span>
                {showGuide ? (
                  <ChevronDown className="w-4 h-4 text-slate-400" />
                ) : (
                  <ChevronRight className="w-4 h-4 text-slate-400" />
                )}
              </button>
              {showGuide && (
                <div className="px-4 pb-4 pt-2 text-xs text-slate-600 space-y-2.5 border-t border-slate-200/70">
                  <div>
                    <p className="font-bold text-slate-800">IBKR (Activity Flex Query XML)</p>
                    <p>
                      Go to <strong>Performance &amp; Reports → Flex Queries</strong>, enable{" "}
                      <strong>Trades → Executions</strong> (with Symbol, ISIN, Listing Exchange, Currency, FX Rate to Base, Quantity, Trade Price, IB Commission, Order ID, Cost, Realized P&amp;L), set Format to <strong>XML</strong>, and export.
                    </p>
                  </div>
                  <div>
                    <p className="font-bold text-slate-800">DEGIRO (Transactions CSV)</p>
                    <p>
                      Go to <strong>Activity → Transactions</strong>, choose your date range, and click <strong>Export → CSV</strong>. Tickers are resolved automatically via ISIN and Yahoo Finance.
                    </p>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Step 2: Review & Select */}
        {step === "REVIEW" && preview && (
          <>
            {/* Statement Info & Controls */}
            <div className="px-4 sm:px-6 py-3 border-b border-slate-200 bg-white space-y-3 shrink-0">
              {/* Summary Strip */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-2 text-slate-600">
                  <span className="px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 font-bold text-[10px] uppercase tracking-wide">
                    {preview.broker || preview.statement.broker || "IBKR"}
                  </span>
                  <span className="font-bold text-slate-900">
                    {preview.statement.queryName}
                  </span>
                  {preview.statement.accountId && (
                    <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-mono text-[11px]">
                      {preview.statement.accountId}
                    </span>
                  )}
                  {(preview.statement.fromDate || preview.statement.toDate) && (
                    <span className="text-slate-500 tabular-nums">
                      {preview.statement.fromDate || "?"} →{" "}
                      {preview.statement.toDate || "?"}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 tabular-nums">
                  <span>
                    <strong className="text-slate-800">
                      {preview.summary.stkExecutions}
                    </strong>{" "}
                    STK fills →{" "}
                    <strong className="text-slate-800">
                      {preview.summary.candidateCounts.total}
                    </strong>{" "}
                    trade candidates
                  </span>
                  {preview.summary.ignoredCashRows > 0 && (
                    <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">
                      {preview.summary.ignoredCashRows} FX/Cash rows ignored
                    </span>
                  )}
                </div>
              </div>

              {/* Filter Tabs + Search + Quick Select */}
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                  {(
                    [
                      { id: "ALL", label: "All", count: tabCounts.ALL },
                      { id: "OPEN", label: "Open", count: tabCounts.OPEN },
                      { id: "CLOSED", label: "Closed", count: tabCounts.CLOSED },
                      {
                        id: "MATCH_EXISTING",
                        label: "Close / Trim Existing",
                        count: tabCounts.MATCH_EXISTING,
                      },
                      {
                        id: "UNMATCHED",
                        label: "Unmatched Exits",
                        count: tabCounts.UNMATCHED,
                      },
                      {
                        id: "DUPLICATES",
                        label: "Duplicates",
                        count: tabCounts.DUPLICATES,
                      },
                    ] as const
                  ).map((tab) => {
                    const active = activeTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setActiveTab(tab.id)}
                        className={`px-2.5 py-1 rounded-lg text-xs font-medium whitespace-nowrap flex items-center gap-1.5 transition-colors cursor-pointer ${
                          active
                            ? "bg-blue-50 text-blue-700 font-semibold border border-blue-200"
                            : "bg-slate-50 text-slate-600 border border-slate-200/70 hover:bg-slate-100"
                        }`}
                      >
                        <span>{tab.label}</span>
                        <span
                          className={`text-[10px] px-1.5 rounded-full tabular-nums ${
                            active
                              ? "bg-blue-600 text-white"
                              : "bg-slate-200/80 text-slate-600"
                          }`}
                        >
                          {tab.count}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative flex-1 sm:w-48 sm:flex-none">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="search"
                      placeholder="Filter ticker or name..."
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 focus:bg-white"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleSelectVisibleNew}
                    className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    Select Visible New
                  </button>
                  <button
                    type="button"
                    onClick={handleFillMinus6PercentOnSelected}
                    disabled={selectionSummary.missingStopLossCount === 0}
                    title="Fill -6% Initial Stop Loss on selected trades that do not yet have a valid stop loss"
                    className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-blue-50 border border-blue-200 text-blue-700 hover:bg-blue-100 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap"
                  >
                    {selectionSummary.missingStopLossCount > 0
                      ? `Fill -6% SL (${selectionSummary.missingStopLossCount})`
                      : "Fill -6% SL"}
                  </button>
                  <button
                    type="button"
                    onClick={handleClearSelection}
                    disabled={selectionSummary.total === 0}
                    className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-white border border-slate-200 text-slate-500 hover:text-slate-800 hover:bg-slate-50 disabled:opacity-40 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    Clear Selection
                  </button>
                </div>
              </div>

              {/* Options Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-xs text-slate-600">
                <div className="flex flex-wrap items-center gap-4">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={includeCommissionsInPrice}
                      onChange={(e) =>
                        setIncludeCommissionsInPrice(e.target.checked)
                      }
                      className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                    />
                    <span>
                      Include broker fees/commissions in Buy/Sell prices{" "}
                      <span className="text-slate-400">
                        (otherwise saved in notes)
                      </span>
                    </span>
                  </label>

                  <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={adjustCashBalance}
                      onChange={(e) => setAdjustCashBalance(e.target.checked)}
                      className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                    />
                    <span>Adjust Cash Balance</span>
                    {adjustCashBalance && selectionSummary.total > 0 && (
                      <span
                        className={`font-semibold tabular-nums ${
                          selectionSummary.estimatedCashDelta >= 0
                            ? "text-emerald-600"
                            : "text-rose-600"
                        }`}
                      >
                        ({fmtSignedEur(selectionSummary.estimatedCashDelta)})
                      </span>
                    )}
                  </label>

                  <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={syncNewSecurityQuotes}
                      onChange={(e) =>
                        setSyncNewSecurityQuotes(e.target.checked)
                      }
                      className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                    />
                    <span>Sync Yahoo quotes &amp; sectors for new tickers</span>
                  </label>
                </div>
              </div>
            </div>

            {/* Candidate Table / Cards */}
            <div className="overflow-y-auto flex-1 min-h-0 overscroll-contain bg-slate-50/40">
              {filteredCandidates.length === 0 ? (
                <div className="py-16 text-center text-xs text-slate-400">
                  No IBKR trade candidates match the current filter.
                </div>
              ) : (
                <>
                  {/* Desktop Table */}
                  <div className="hidden lg:block">
                    <table className="w-full text-left border-collapse">
                      <thead className="sticky top-0 z-10 bg-slate-100/95 backdrop-blur-xs border-b border-slate-200 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                        <tr>
                          <th className="py-2.5 pl-4 pr-2 w-10">Pick</th>
                          <th className="py-2.5 px-2">Type</th>
                          <th className="py-2.5 px-2">Security / Ticker</th>
                          <th className="py-2.5 px-2">Dates &amp; Qty</th>
                          <th className="py-2.5 px-2 text-right">
                            Entry / Exit
                          </th>
                          <th className="py-2.5 px-2 text-right">Est. P&amp;L</th>
                          <th className="py-2.5 px-4 w-64">
                            Initial Stop Loss *
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200/70 bg-white text-xs">
                        {filteredCandidates.map((c) => {
                          const draft = drafts[c.candidateId];
                          if (!draft) return null;
                          const action = getEffectiveAction(c, draft);
                          const buyPrice = getEffectiveBuyPrice(c, draft, action);
                          const sellPrice = getEffectiveSellPrice(c, action);
                          const rowError = validateRow(c, draft);
                          const isExactDup = c.duplicateStatus === "EXACT";
                          const isPossibleDup = c.duplicateStatus === "POSSIBLE";
                          const isGrouped =
                            c.positionGroupKey !== null &&
                            (positionGroupSharesCount.get(c.positionGroupKey) ??
                              0) >= 2;
                          const isMatchedExisting =
                            action === "CLOSE_EXISTING" ||
                            action === "TRIM_EXISTING";
                          const matchedOpen =
                            draft.matchedOpenTradeId !== null
                              ? openTradesMap.get(draft.matchedOpenTradeId)
                              : undefined;

                          const slNum = Number(draft.stopLossInput);
                          const hasValidSl =
                            buyPrice !== null &&
                            Number.isFinite(slNum) &&
                            slNum > 0 &&
                            slNum < buyPrice;
                          const riskPct =
                            hasValidSl && buyPrice
                              ? ((buyPrice - slNum) / buyPrice) * 100
                              : null;
                          const rMult =
                            hasValidSl &&
                            buyPrice &&
                            sellPrice !== null &&
                            riskPct &&
                            riskPct > 0
                              ? ((sellPrice - buyPrice) / buyPrice) * 100 / riskPct
                              : null;

                          const estPnlEur =
                            buyPrice !== null && sellPrice !== null
                              ? c.shares * sellPrice * c.exitFxRateToEur -
                                c.shares * buyPrice * c.entryFxRateToEur
                              : null;

                          const isExitKind =
                            c.kind === "CLOSE_EXISTING" ||
                            c.kind === "TRIM_EXISTING" ||
                            c.kind === "UNMATCHED_EXIT";

                          return (
                            <tr
                              key={c.candidateId}
                              className={`align-top transition-colors ${
                                draft.selected
                                  ? "bg-blue-50/40"
                                  : isExactDup
                                    ? "bg-slate-50/70 opacity-65"
                                    : "hover:bg-slate-50/70"
                              }`}
                            >
                              {/* Checkbox */}
                              <td className="py-3 pl-4 pr-2">
                                <input
                                  type="checkbox"
                                  checked={draft.selected}
                                  onChange={(e) =>
                                    updateDraft(c.candidateId, {
                                      selected: e.target.checked,
                                    })
                                  }
                                  aria-label={`Select ${draft.tickerOverride}`}
                                  className="mt-0.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                                />
                              </td>

                              {/* Type & Duplicate Badges */}
                              <td className="py-3 px-2 space-y-1">
                                <div className="flex flex-wrap items-center gap-1">
                                  {action === "NEW_OPEN" && (
                                    <span className="px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 font-bold text-[10px] uppercase">
                                      New Open
                                    </span>
                                  )}
                                  {action === "CLOSED_ROUND_TRIP" && (
                                    <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-bold text-[10px] uppercase">
                                      Closed
                                    </span>
                                  )}
                                  {action === "CLOSE_EXISTING" && (
                                    <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 font-bold text-[10px] uppercase">
                                      Close #{draft.matchedOpenTradeId}
                                    </span>
                                  )}
                                  {action === "TRIM_EXISTING" && (
                                    <span className="px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 font-bold text-[10px] uppercase">
                                      Trim #{draft.matchedOpenTradeId}
                                    </span>
                                  )}
                                  {action === "STANDALONE_EXIT" && (
                                    <span className="px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200 font-bold text-[10px] uppercase">
                                      Unmatched Exit
                                    </span>
                                  )}
                                  {isGrouped && (
                                    <span
                                      title="Shares a positionGroupId with paired trim lot(s)"
                                      className="px-1.5 py-0.5 rounded bg-purple-50 text-purple-700 text-[10px] font-semibold"
                                    >
                                      Trim Lot
                                    </span>
                                  )}
                                </div>

                                {isExactDup && (
                                  <div
                                    title={c.duplicateReason || undefined}
                                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-200/80 text-slate-700 text-[10px] font-semibold"
                                  >
                                    <CheckCircle2 className="w-3 h-3 text-slate-600" />
                                    <span>Already Imported</span>
                                  </div>
                                )}
                                {isPossibleDup && (
                                  <div
                                    title={c.duplicateReason || undefined}
                                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-semibold"
                                  >
                                    <AlertTriangle className="w-3 h-3" />
                                    <span>Possible Dup</span>
                                  </div>
                                )}

                                {isExitKind && (
                                  <div className="pt-0.5">
                                    <select
                                      value={
                                        draft.matchMode === "MATCH_OPEN" &&
                                        draft.matchedOpenTradeId !== null
                                          ? String(draft.matchedOpenTradeId)
                                          : "STANDALONE"
                                      }
                                      onChange={(e) => {
                                        const v = e.target.value;
                                        if (v === "STANDALONE") {
                                          updateDraft(c.candidateId, {
                                            matchMode: "STANDALONE",
                                            matchedOpenTradeId: null,
                                          });
                                        } else {
                                          updateDraft(c.candidateId, {
                                            matchMode: "MATCH_OPEN",
                                            matchedOpenTradeId: Number(v),
                                          });
                                        }
                                      }}
                                      className="max-w-[175px] px-1.5 py-1 text-[11px] bg-slate-50 border border-slate-200 rounded-md text-slate-700 focus:outline-none focus:border-blue-500"
                                    >
                                      <option value="STANDALONE">
                                        Standalone Closed Trade
                                      </option>
                                      {preview.openTrades.map((ot) => (
                                        <option key={ot.id} value={String(ot.id)}>
                                          Match #{ot.id} {ot.ticker} ({ot.shares} sh)
                                        </option>
                                      ))}
                                    </select>
                                  </div>
                                )}
                              </td>

                              {/* Security & Editable Ticker */}
                              <td className="py-3 px-2">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  {editingTickerId === c.candidateId ? (
                                    <input
                                      type="text"
                                      value={draft.tickerOverride}
                                      autoFocus
                                      onBlur={() => setEditingTickerId(null)}
                                      onKeyDown={(e) => {
                                        if (e.key === "Enter")
                                          setEditingTickerId(null);
                                      }}
                                      onChange={(e) =>
                                        updateDraft(c.candidateId, {
                                          tickerOverride:
                                            e.target.value.toUpperCase(),
                                        })
                                      }
                                      className="w-24 px-1.5 py-0.5 text-xs font-bold border border-blue-400 rounded bg-white focus:outline-none"
                                    />
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setEditingTickerId(c.candidateId)
                                      }
                                      title="Click to override Yahoo Finance ticker"
                                      className="font-bold text-blue-600 hover:underline cursor-pointer"
                                    >
                                      {draft.tickerOverride}
                                    </button>
                                  )}
                                  <span className="px-1.5 py-0.2 rounded bg-slate-100 text-slate-600 text-[10px] font-medium">
                                    {c.currency}
                                  </span>
                                  {c.existingSecurityId === null && (
                                    <>
                                      <span className="px-1.5 py-0.2 rounded bg-sky-50 text-sky-700 text-[10px] font-semibold">
                                        New
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          toggleQuoteProviderForCandidate(c)
                                        }
                                        title={
                                          draft.quoteProvider === "MANUAL"
                                            ? "Manual pricing enabled — click to switch back to Yahoo Finance"
                                            : "Click to switch to Manual pricing (skip Yahoo Finance sync)"
                                        }
                                        className={`px-1.5 py-0.2 rounded text-[10px] font-semibold border transition-colors cursor-pointer ${
                                          draft.quoteProvider === "MANUAL"
                                            ? "bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100"
                                            : "bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100"
                                        }`}
                                      >
                                        {draft.quoteProvider === "MANUAL"
                                          ? "Manual"
                                          : "Yahoo"}
                                      </button>
                                    </>
                                  )}
                                  {c.tickerNeedsReview &&
                                    draft.tickerOverride === c.resolvedTicker && (
                                      <span
                                        title="ISIN could not be auto-resolved — click the ticker to enter the Yahoo Finance symbol"
                                        className="px-1.5 py-0.2 rounded bg-amber-100 text-amber-800 text-[10px] font-semibold"
                                      >
                                        Verify ticker
                                      </span>
                                    )}
                                </div>
                                <div
                                  className="text-[11px] text-slate-500 truncate max-w-[200px] mt-0.5"
                                  title={c.description}
                                >
                                  {c.description}
                                </div>
                                <div className="text-[10px] text-slate-400 font-mono mt-0.5">
                                  {c.ibkrSymbol}
                                  {c.listingExchange
                                    ? ` (${c.listingExchange})`
                                    : ""}
                                  {c.isin ? ` • ${c.isin}` : ""}
                                </div>
                              </td>

                              {/* Dates & Shares */}
                              <td className="py-3 px-2 tabular-nums">
                                <div className="font-semibold text-slate-800">
                                  {c.shares.toLocaleString("en-US")} sh
                                  <span className="text-[10px] font-normal text-slate-400 ml-1">
                                    ({c.fillCount} fill{c.fillCount === 1 ? "" : "s"})
                                  </span>
                                </div>
                                <div className="text-[11px] text-slate-500 mt-0.5">
                                  {action === "STANDALONE_EXIT" ? (
                                    <div className="flex items-center gap-1">
                                      <input
                                        type="date"
                                        value={draft.startDateInput}
                                        onChange={(e) =>
                                          updateDraft(c.candidateId, {
                                            startDateInput: e.target.value,
                                          })
                                        }
                                        className="px-1.5 py-0.5 text-[11px] border border-slate-200 rounded bg-white"
                                      />
                                      <span>→ {c.endDate}</span>
                                    </div>
                                  ) : (
                                    <span>
                                      {isMatchedExisting && matchedOpen
                                        ? matchedOpen.startDate
                                        : c.startDate || "?"}
                                      {c.endDate ? ` → ${c.endDate}` : " → Open"}
                                    </span>
                                  )}
                                </div>
                              </td>

                              {/* Entry / Exit Prices */}
                              <td className="py-3 px-2 text-right tabular-nums">
                                <div className="text-slate-800 font-medium">
                                  {action === "STANDALONE_EXIT" ? (
                                    <input
                                      type="number"
                                      step="any"
                                      placeholder="Buy price"
                                      value={draft.buyPriceInput}
                                      onChange={(e) =>
                                        updateDraft(c.candidateId, {
                                          buyPriceInput: e.target.value,
                                        })
                                      }
                                      className="w-20 px-1.5 py-0.5 text-right text-xs border border-slate-200 rounded bg-white"
                                    />
                                  ) : (
                                    <span>
                                      Buy {fmtPrice(buyPrice, c.currency)}
                                    </span>
                                  )}
                                </div>
                                {sellPrice !== null && (
                                  <div className="text-[11px] text-slate-500 mt-0.5">
                                    Sell {fmtPrice(sellPrice, c.currency)}
                                  </div>
                                )}
                                {(c.entryCommission > 0 ||
                                  c.exitCommission > 0) && (
                                  <div className="text-[10px] text-slate-400 mt-0.5">
                                    Comm:{" "}
                                    {fmtPrice(
                                      c.entryCommission + c.exitCommission,
                                      c.commissionCurrency
                                    )}
                                  </div>
                                )}
                              </td>

                              {/* Est. P&L */}
                              <td className="py-3 px-2 text-right tabular-nums">
                                {estPnlEur !== null ? (
                                  <>
                                    <div
                                      className={`font-bold ${
                                        estPnlEur >= 0
                                          ? "text-emerald-600"
                                          : "text-rose-600"
                                      }`}
                                    >
                                      {fmtSignedEur(estPnlEur)}
                                    </div>
                                    {buyPrice && sellPrice && (
                                      <div className="text-[10px] text-slate-400">
                                        {sellPrice >= buyPrice ? "+" : ""}
                                        {(
                                          ((sellPrice - buyPrice) / buyPrice) *
                                          100
                                        ).toFixed(1)}
                                        %
                                      </div>
                                    )}
                                  </>
                                ) : (
                                  <span className="text-slate-400 text-[11px]">
                                    Open
                                  </span>
                                )}
                              </td>

                              {/* Initial Stop Loss */}
                              <td className="py-3 px-4">
                                {isMatchedExisting && matchedOpen ? (
                                  <div className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-slate-100 text-slate-700 text-[11px] font-medium tabular-nums">
                                    <Link2 className="w-3 h-3 text-slate-500" />
                                    <span>
                                      Locked SL{" "}
                                      {fmtPrice(
                                        matchedOpen.initialStopLoss,
                                        c.currency
                                      )}
                                    </span>
                                  </div>
                                ) : (
                                  <div className="space-y-1">
                                    <div className="flex items-center gap-1.5">
                                      <input
                                        type="number"
                                        step="any"
                                        min="0"
                                        placeholder={
                                          draft.selected
                                            ? "Stop loss *"
                                            : "Initial stop loss"
                                        }
                                        value={draft.stopLossInput}
                                        onChange={(e) =>
                                          updateDraft(c.candidateId, {
                                            stopLossInput: e.target.value,
                                          })
                                        }
                                        className={`w-28 px-2 py-1 text-xs rounded-lg border tabular-nums focus:outline-none focus:ring-2 ${
                                          draft.selected && rowError
                                            ? "border-rose-400 bg-rose-50/50 focus:ring-rose-500/20"
                                            : "border-slate-200 bg-white focus:border-blue-500 focus:ring-blue-500/20"
                                        }`}
                                      />
                                      <button
                                        type="button"
                                        disabled={buyPrice === null || buyPrice <= 0}
                                        onClick={() => {
                                          if (buyPrice !== null && buyPrice > 0) {
                                            updateDraft(c.candidateId, {
                                              stopLossInput:
                                                computeMinus6PercentStop(buyPrice),
                                            });
                                          }
                                        }}
                                        title="Set Initial Stop Loss to -6% below Buy Price"
                                        className="px-1.5 py-1 text-[11px] font-semibold rounded-md bg-slate-100 hover:bg-blue-50 hover:text-blue-700 text-slate-600 border border-slate-200 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer shrink-0"
                                      >
                                        -6%
                                      </button>
                                      {riskPct !== null && (
                                        <span className="text-[11px] font-semibold text-slate-600 tabular-nums">
                                          -{riskPct.toFixed(1)}%
                                        </span>
                                      )}
                                      {rMult !== null && (
                                        <span
                                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold tabular-nums ${
                                            rMult >= 0
                                              ? "bg-emerald-50 text-emerald-700"
                                              : "bg-rose-50 text-rose-700"
                                          }`}
                                        >
                                          {rMult >= 0 ? "+" : ""}
                                          {rMult.toFixed(2)}R
                                        </span>
                                      )}
                                    </div>
                                    {draft.selected && rowError && (
                                      <div className="text-[10px] text-rose-600 font-medium flex items-center gap-1">
                                        <ShieldAlert className="w-3 h-3 shrink-0" />
                                        <span>{rowError}</span>
                                      </div>
                                    )}
                                  </div>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Mobile / Tablet Cards */}
                  <div className="lg:hidden divide-y divide-slate-200 bg-white">
                    {filteredCandidates.map((c) => {
                      const draft = drafts[c.candidateId];
                      if (!draft) return null;
                      const action = getEffectiveAction(c, draft);
                      const buyPrice = getEffectiveBuyPrice(c, draft, action);
                      const sellPrice = getEffectiveSellPrice(c, action);
                      const rowError = validateRow(c, draft);
                      const isMatchedExisting =
                        action === "CLOSE_EXISTING" ||
                        action === "TRIM_EXISTING";
                      const matchedOpen =
                        draft.matchedOpenTradeId !== null
                          ? openTradesMap.get(draft.matchedOpenTradeId)
                          : undefined;

                      return (
                        <div
                          key={c.candidateId}
                          className={`p-3.5 space-y-2.5 ${
                            draft.selected ? "bg-blue-50/40" : ""
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <label className="flex items-start gap-2.5 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={draft.selected}
                                onChange={(e) =>
                                  updateDraft(c.candidateId, {
                                    selected: e.target.checked,
                                  })
                                }
                                className="mt-1 rounded border-slate-300 text-blue-600"
                              />
                              <div>
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="font-bold text-sm text-blue-600">
                                    {draft.tickerOverride}
                                  </span>
                                  <span className="text-[10px] px-1.5 py-0.2 rounded bg-slate-100 text-slate-600">
                                    {c.currency}
                                  </span>
                                  <span className="text-[10px] font-bold uppercase px-1.5 py-0.2 rounded bg-slate-100 text-slate-700">
                                    {action.replace("_", " ")}
                                  </span>
                                  {c.duplicateStatus !== "NONE" && (
                                    <span className="text-[10px] font-semibold px-1.5 py-0.2 rounded bg-amber-100 text-amber-800">
                                      {c.duplicateStatus === "EXACT"
                                        ? "Already Imported"
                                        : "Possible Dup"}
                                    </span>
                                  )}
                                  {c.existingSecurityId === null && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.preventDefault();
                                        toggleQuoteProviderForCandidate(c);
                                      }}
                                      title={
                                        draft.quoteProvider === "MANUAL"
                                          ? "Manual pricing enabled — click to switch back to Yahoo Finance"
                                          : "Click to switch to Manual pricing (skip Yahoo Finance sync)"
                                      }
                                      className={`text-[10px] font-semibold px-1.5 py-0.2 rounded border transition-colors cursor-pointer ${
                                        draft.quoteProvider === "MANUAL"
                                          ? "bg-amber-50 text-amber-800 border-amber-200"
                                          : "bg-slate-50 text-slate-600 border-slate-200"
                                      }`}
                                    >
                                      {draft.quoteProvider === "MANUAL"
                                        ? "Manual"
                                        : "Yahoo"}
                                    </button>
                                  )}
                                </div>
                                <div className="text-[11px] text-slate-500">
                                  {c.description} • {c.shares} sh
                                </div>
                                <div className="text-[11px] text-slate-500 tabular-nums">
                                  Buy {fmtPrice(buyPrice, c.currency)}
                                  {sellPrice !== null
                                    ? ` → Sell ${fmtPrice(sellPrice, c.currency)}`
                                    : ""}
                                </div>
                              </div>
                            </label>
                          </div>

                          {!isMatchedExisting ? (
                            <div className="pl-6 flex flex-wrap items-center gap-2">
                              {action === "STANDALONE_EXIT" && (
                                <>
                                  <input
                                    type="date"
                                    value={draft.startDateInput}
                                    onChange={(e) =>
                                      updateDraft(c.candidateId, {
                                        startDateInput: e.target.value,
                                      })
                                    }
                                    className="px-2 py-1 text-xs border border-slate-200 rounded-lg"
                                  />
                                  <input
                                    type="number"
                                    step="any"
                                    placeholder="Buy price"
                                    value={draft.buyPriceInput}
                                    onChange={(e) =>
                                      updateDraft(c.candidateId, {
                                        buyPriceInput: e.target.value,
                                      })
                                    }
                                    className="w-24 px-2 py-1 text-xs border border-slate-200 rounded-lg"
                                  />
                                </>
                              )}
                              <input
                                type="number"
                                step="any"
                                placeholder="Initial stop loss *"
                                value={draft.stopLossInput}
                                onChange={(e) =>
                                  updateDraft(c.candidateId, {
                                    stopLossInput: e.target.value,
                                  })
                                }
                                className={`w-36 px-2.5 py-1 text-xs rounded-lg border ${
                                  draft.selected && rowError
                                    ? "border-rose-400 bg-rose-50/50"
                                    : "border-slate-200"
                                }`}
                              />
                              <button
                                type="button"
                                disabled={buyPrice === null || buyPrice <= 0}
                                onClick={() => {
                                  if (buyPrice !== null && buyPrice > 0) {
                                    updateDraft(c.candidateId, {
                                      stopLossInput:
                                        computeMinus6PercentStop(buyPrice),
                                    });
                                  }
                                }}
                                title="Set Initial Stop Loss to -6% below Buy Price"
                                className="px-2 py-1 text-[11px] font-semibold rounded-md bg-slate-100 hover:bg-blue-50 hover:text-blue-700 text-slate-600 border border-slate-200 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                              >
                                -6%
                              </button>
                              {draft.selected && rowError && (
                                <span className="text-[11px] text-rose-600 font-medium">
                                  {rowError}
                                </span>
                              )}
                            </div>
                          ) : (
                            matchedOpen && (
                              <div className="pl-6 text-[11px] text-slate-600">
                                Matched to #{matchedOpen.id} (Locked SL{" "}
                                {fmtPrice(matchedOpen.initialStopLoss, c.currency)})
                              </div>
                            )
                          )}
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </div>

            {/* Sticky Footer */}
            <div className="px-4 sm:px-6 py-3.5 border-t border-slate-200 bg-slate-50/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
              <div className="text-xs text-slate-600 space-y-0.5">
                <div>
                  <strong className="text-slate-900">
                    {selectionSummary.total}
                  </strong>{" "}
                  selected
                  {selectionSummary.total > 0 && (
                    <span className="text-slate-500">
                      {" "}
                      ({selectionSummary.openCount} Open,{" "}
                      {selectionSummary.closedCount} Closed,{" "}
                      {selectionSummary.matchCount} Close/Trim
                      {selectionSummary.standaloneCount > 0
                        ? `, ${selectionSummary.standaloneCount} Standalone Exit`
                        : ""}
                      )
                    </span>
                  )}
                </div>
                {selectionSummary.invalidCount > 0 && (
                  <div className="text-rose-600 font-medium flex flex-wrap items-center gap-1.5">
                    <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {selectionSummary.invalidCount} selected trade
                      {selectionSummary.invalidCount === 1 ? "" : "s"} require a
                      valid Initial Stop Loss or required field
                    </span>
                    {selectionSummary.missingStopLossCount > 0 && (
                      <button
                        type="button"
                        onClick={handleFillMinus6PercentOnSelected}
                        className="px-2 py-0.5 rounded-md bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 font-semibold text-[11px] transition-colors cursor-pointer"
                      >
                        Set {selectionSummary.missingStopLossCount} missing to -6%
                      </button>
                    )}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 rounded-xl text-xs font-semibold bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={
                    isApplying ||
                    selectionSummary.total === 0 ||
                    selectionSummary.invalidCount > 0
                  }
                  onClick={handleApply}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed text-white shadow-sm transition-colors cursor-pointer"
                >
                  {isApplying && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                  <span>
                    {isApplying
                      ? "Importing..."
                      : `Import ${selectionSummary.total} Selected Trade${
                          selectionSummary.total === 1 ? "" : "s"
                        }`}
                  </span>
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
