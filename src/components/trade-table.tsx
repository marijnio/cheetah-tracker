"use client";

import React, { useState, useMemo, useEffect } from "react";
import {
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  Search,
  CheckCircle2,
  Circle,
  Scissors,
  RefreshCw,
  AlertTriangle,
  AlertCircle,
  Clock,
  LineChart,
  MoreHorizontal,
  ExternalLink,
  Edit3,
  Upload,
} from "lucide-react";
import type { ComputedTrade } from "@/lib/trade-math";
import type { SecurityRecord, ForexPairRecord } from "@/lib/db/schema";
import { getQuoteAgeInfo } from "@/lib/quote-age";
import { resolveTradingViewUrl, resolveYahooFinanceUrl } from "@/lib/ticker-mapper";
import { YahooFinanceIcon } from "./icons";

interface TradeTableProps {
  trades: ComputedTrade[];
  securities?: SecurityRecord[];
  forexPairs?: ForexPairRecord[];
  onToggleField: (
    trade: ComputedTrade,
    field: "stopMoved" | "trimmedAt2R"
  ) => Promise<void>;
  onEditTrade: (trade: ComputedTrade, mode?: "edit" | "close" | "trim") => void;
  onDeleteTrade?: (trade: ComputedTrade) => Promise<void>;
  onSyncSecurityQuote?: (securityId: number) => Promise<void>;
  onSyncAllOpenQuotes?: () => Promise<void>;
  onOpenBulkFxSync?: () => void;
  onOpenIbkrImport?: () => void;
  isSyncingAll?: boolean;
  searchQuery: string;
  onSearchQueryChange: (next: string) => void;
}

type SortKey =
  | "ticker"
  | "startDate"
  | "endDate"
  | "shares"
  | "buyPrice"
  | "initialStopLoss"
  | "latestPrice"
  | "entryValueEur"
  | "latestValueEur"
  | "initialRiskPercent"
  | "tradingDaysHeld"
  | "gainLossPercent"
  | "gainLossEur"
  | "fxImpactEur"
  | "rMultiple"
  | "moveStopAt"
  | "percentLeftBeforeMove";

const CURRENCY_SYMBOLS: Record<string, string> = {
  USD: "$",
  EUR: "€",
  CAD: "CA$",
  SEK: "kr ",
  DKK: "kr ",
  GBP: "£",
};

function formatLocalPrice(val: number | null | undefined, ccy: string): string {
  if (val === null || val === undefined) return "—";
  const sym = CURRENCY_SYMBOLS[ccy] ?? "";
  return `${sym}${val.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatSignedLocalPrice(val: number, ccy: string): string {
  const sign = val < 0 ? "-" : val > 0 ? "+" : "";
  return `${sign}${formatLocalPrice(Math.abs(val), ccy)}`;
}

function getTradeFxStatus(
  trade: ComputedTrade,
  forexPairMap: Map<string, ForexPairRecord>
) {
  const ccy = (trade.currency || "USD").toUpperCase();
  const fxPair = ccy !== "EUR" ? forexPairMap.get(ccy) : undefined;
  const fxAge = getQuoteAgeInfo(fxPair?.lastUpdated);
  const isFxManual = fxPair?.liveProvider === "MANUAL" || fxPair?.syncStatus === "MANUAL";
  const isFxError = trade.isOpen && Boolean(fxPair && fxPair.syncStatus === "ERROR");
  const isFxPending =
    trade.isOpen &&
    !isFxManual &&
    Boolean(fxPair && (fxPair.syncStatus === "PENDING" || !fxPair.lastUpdated));
  const isFxStale =
    trade.isOpen &&
    !isFxManual &&
    !isFxPending &&
    !isFxError &&
    Boolean(fxPair && fxAge.isDaysOld);
  const needsFxSync = isFxPending || isFxStale || isFxError;
  return { fxPair, fxAge, isFxError, isFxPending, isFxStale, needsFxSync };
}

function formatEurValue(val: number, showPlus = false): string {
  const sign = val < 0 ? "-" : showPlus && val > 0 ? "+" : "";
  const abs = Math.abs(val);
  return `${sign}€${abs.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function getRMultiplePillStyle(r: number): string {
  if (r >= 2.0) {
    return "bg-emerald-100 text-emerald-700 font-bold";
  }
  if (r > 0) {
    return "bg-emerald-50 text-emerald-600 font-semibold";
  }
  if (r === 0) {
    return "bg-slate-100 text-slate-600 font-medium";
  }
  if (r > -1.0) {
    return "bg-amber-50 text-amber-700 font-semibold";
  }
  return "bg-rose-50 text-rose-600 font-bold";
}

export function TradeTable({
  trades,
  securities,
  forexPairs,
  onToggleField,
  onEditTrade,
  onSyncSecurityQuote,
  onSyncAllOpenQuotes,
  onOpenBulkFxSync,
  onOpenIbkrImport,
  isSyncingAll,
  searchQuery,
  onSearchQueryChange,
}: TradeTableProps) {
  const [sortKey, setSortKey] = useState<SortKey | null>(null);
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");

  const forexPairMap = useMemo(() => {
    const map = new Map<string, ForexPairRecord>();
    for (const pair of forexPairs ?? []) {
      map.set(pair.fromCurrency.toUpperCase(), pair);
    }
    return map;
  }, [forexPairs]);

  const [syncingSecurityId, setSyncingSecurityId] = useState<number | null>(
    null
  );
  const [menuTrade, setMenuTrade] = useState<ComputedTrade | null>(null);
  const [menuPos, setMenuPos] = useState<{
    top: number;
    right: number;
    showAbove: boolean;
  } | null>(null);

  useEffect(() => {
    if (!menuTrade) return;
    const close = () => {
      setMenuTrade(null);
      setMenuPos(null);
    };
    window.addEventListener("click", close);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [menuTrade]);

  const handleOpenMenu = (
    trade: ComputedTrade,
    e: React.MouseEvent<HTMLButtonElement>
  ) => {
    e.stopPropagation();
    if (menuTrade?.id === trade.id) {
      setMenuTrade(null);
      setMenuPos(null);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const showAbove = rect.bottom + 250 > window.innerHeight;
    setMenuPos({
      top: showAbove ? rect.top - 6 : rect.bottom + 6,
      right: Math.max(12, window.innerWidth - rect.right),
      showAbove,
    });
    setMenuTrade(trade);
  };

  const staleOpenCount = useMemo(() => {
    return trades.filter((t) => {
      if (!t.isOpen) return false;
      const sec = securities?.find(
        (s) => s.id === t.securityId || s.ticker === t.ticker
      );
      const timestamp = sec?.lastQuoteAt ?? t.lastQuoteAt;
      return getQuoteAgeInfo(timestamp).isDaysOld;
    }).length;
  }, [trades, securities]);

  const handleSingleSyncQuote = async (secId: number) => {
    if (!onSyncSecurityQuote) return;
    setSyncingSecurityId(secId);
    try {
      await onSyncSecurityQuote(secId);
    } finally {
      setSyncingSecurityId(null);
    }
  };

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      if (sortDir === "desc") {
        setSortDir("asc");
      } else {
        setSortKey(null);
      }
    } else {
      setSortKey(key);
      setSortDir("desc");
    }
  };

  const sortedTrades = useMemo(() => {
    if (!sortKey) return trades;
    return [...trades].sort((a, b) => {
      const valA = a[sortKey];
      const valB = b[sortKey];

      if (valA === null || valA === undefined) return 1;
      if (valB === null || valB === undefined) return -1;

      if (typeof valA === "string" && typeof valB === "string") {
        return sortDir === "asc"
          ? valA.localeCompare(valB)
          : valB.localeCompare(valA);
      }

      const numA = Number(valA);
      const numB = Number(valB);
      return sortDir === "asc" ? numA - numB : numB - numA;
    });
  }, [trades, sortKey, sortDir]);

  const renderSortIcon = (key: SortKey) => {
    if (sortKey !== key) {
      return <ArrowUpDown className="w-3 h-3 text-slate-300 inline ml-1" />;
    }
    return sortDir === "asc" ? (
      <ArrowUp className="w-3 h-3 text-blue-600 inline ml-1" />
    ) : (
      <ArrowDown className="w-3 h-3 text-blue-600 inline ml-1" />
    );
  };

  return (
    <div className="bg-white border border-slate-200/80 rounded-xl overflow-hidden shadow-[0_1px_3px_rgba(15,23,42,0.03)]">
      {/* Top Toolbar (Portfolio Dividend Tracker Style) */}
      <div className="px-3.5 sm:px-5 py-3 sm:py-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5 sm:gap-3 bg-white">
        {/* Left: Minimal Underline Search Input */}
        <div
          data-protonpass-ignore="true"
          className="relative w-full sm:w-80 border-b border-slate-200 focus-within:border-blue-600 transition-colors pb-1"
        >
          <Search className="w-4 h-4 text-slate-400 absolute left-0 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            autoComplete="off"
            data-protonpass-ignore="true"
            data-1p-ignore="true"
            placeholder="Search holdings or sector..."
            value={searchQuery}
            onChange={(e) => onSearchQueryChange(e.target.value)}
            className="w-full bg-transparent pl-6 pr-3 py-1 text-sm text-slate-800 placeholder-slate-400 focus:outline-none"
          />
        </div>

        {/* Right: Outlined Action Buttons */}
        <div className="flex flex-wrap items-center gap-2">
          {onOpenIbkrImport && (
            <button
              type="button"
              onClick={onOpenIbkrImport}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 hover:border-slate-300 transition-colors cursor-pointer shadow-2xs"
              title="Preview and selectively import trades from an IBKR Flex Query XML export"
            >
              <Upload className="w-3.5 h-3.5 text-blue-600 shrink-0" />
              <span>Import IBKR</span>
            </button>
          )}
          {staleOpenCount > 0 && onSyncAllOpenQuotes && (
            <button
              type="button"
              disabled={isSyncingAll}
              onClick={onSyncAllOpenQuotes}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-50 border border-amber-200 text-amber-800 hover:bg-amber-100 transition-colors disabled:opacity-50 cursor-pointer shadow-2xs"
              title={`${staleOpenCount} open position quotes are days old. Click to refresh all open quotes.`}
            >
              <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
              <span>
                {staleOpenCount} Stale Quote{staleOpenCount > 1 ? "s" : ""}
              </span>
              <RefreshCw
                className={`w-3 h-3 text-amber-700 ml-0.5 ${isSyncingAll ? "animate-spin" : ""
                  }`}
              />
            </button>
          )}

          <div className="md:hidden flex items-center gap-1.5">
            <select
              aria-label="Sort trades"
              value={sortKey ?? ""}
              onChange={(e) => {
                const val = e.target.value as SortKey | "";
                if (!val) {
                  setSortKey(null);
                } else {
                  if (!sortKey) {
                    setSortDir("desc");
                  }
                  setSortKey(val);
                }
              }}
              className="bg-white border border-slate-200 hover:border-slate-300 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:outline-none focus:border-blue-600 cursor-pointer"
            >
              <option value="">Sort: Default</option>
              <option value="startDate">Entry Date</option>
              <option value="gainLossEur">P&amp;L (€)</option>
              <option value="fxImpactEur">FX Impact (€)</option>
              <option value="gainLossPercent">Return (%)</option>
              <option value="rMultiple">R-Multiple</option>
              <option value="latestValueEur">Value (€)</option>
              <option value="ticker">Ticker</option>
            </select>

            {sortKey && (
              <button
                type="button"
                onClick={() =>
                  setSortDir((prev) => (prev === "asc" ? "desc" : "asc"))
                }
                aria-label={`Sort direction: ${sortDir === "asc" ? "Ascending" : "Descending"}. Click to toggle.`}
                title={
                  sortDir === "asc"
                    ? "Sorted ascending (click for descending)"
                    : "Sorted descending (click for ascending)"
                }
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-white border border-slate-200 hover:border-slate-300 hover:bg-slate-50 text-slate-700 transition-colors cursor-pointer"
              >
                {sortDir === "asc" ? (
                  <>
                    <ArrowUp className="w-3.5 h-3.5 text-blue-600" />
                    <span>Asc</span>
                  </>
                ) : (
                  <>
                    <ArrowDown className="w-3.5 h-3.5 text-blue-600" />
                    <span>Desc</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Mobile Trade Cards (< md) */}
      <div className="md:hidden divide-y divide-slate-100 border-t border-slate-200/80">
        {sortedTrades.length === 0 ? (
          <div className="py-12 px-4 text-center text-slate-400 text-sm">
            No trades match your current filter. Click{" "}
            <strong className="text-slate-700">+ Add Trade</strong> to record
            a new position.
          </div>
        ) : (
          sortedTrades.map((trade) => {
            const isOpen = trade.isOpen;
            const isGain = trade.gainLossEur >= 0;
            const linkedSecurity =
              securities?.find(
                (s) => s.id === trade.securityId || s.ticker === trade.ticker
              ) || null;
            const quoteTimestamp =
              linkedSecurity?.lastQuoteAt ?? trade.lastQuoteAt;
            const ageInfo = getQuoteAgeInfo(quoteTimestamp);
            const isYahoo =
              (linkedSecurity?.quoteProvider ??
                trade.quoteProvider ??
                "YAHOO") === "YAHOO";
            const previousClose =
              linkedSecurity?.previousClose ?? trade.previousClose ?? null;
            const dayDiff =
              previousClose && previousClose > 0
                ? trade.latestPrice - previousClose
                : null;
            const dayChangePct =
              dayDiff !== null && previousClose && previousClose > 0
                ? (dayDiff / previousClose) * 100
                : null;
            const hasReached2R = trade.latestPrice >= trade.moveStopAt;
            const needsStopAction =
              isOpen && !trade.stopMoved && hasReached2R;
            const fxStatus = getTradeFxStatus(trade, forexPairMap);

            return (
              <div
                key={trade.id}
                onClick={() => onEditTrade(trade, "edit")}
                className={`p-3.5 space-y-2.5 transition-colors cursor-pointer active:bg-slate-100/70 ${isOpen ? "bg-blue-50/15" : "bg-white"
                  }`}
              >
                {/* Row 1: Ticker + Badges | P&L + R-Multiple + Actions */}
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-bold text-sm text-blue-600">
                        {trade.ticker}
                      </span>
                      {trade.currency !== "USD" && (
                        <span className="text-[10px] font-medium px-1.5 py-0.2 rounded bg-slate-100 text-slate-600">
                          {trade.currency}
                        </span>
                      )}
                      <span
                        className={`text-[9px] font-bold px-1.5 py-0.2 rounded uppercase tracking-wide ${isOpen
                          ? "bg-blue-50 text-blue-700"
                          : "bg-slate-100 text-slate-500"
                          }`}
                      >
                        {isOpen ? "Open" : "Closed"}
                      </span>
                      {trade.positionGroupId && (
                        <span
                          className={`text-[9px] font-semibold px-1.5 py-0.2 rounded uppercase tracking-wide ${isOpen
                            ? "bg-indigo-50 text-indigo-600 border border-indigo-200/70"
                            : "bg-emerald-50 text-emerald-700 border border-emerald-200/70"
                            }`}
                        >
                          {isOpen ? "Runner" : "Trim"}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500 truncate mt-0.5">
                      {trade.securityName &&
                        trade.securityName !== trade.ticker
                        ? `${trade.securityName} • ${trade.gicsSector}`
                        : trade.gicsSector}
                    </div>
                  </div>

                  <div className="flex items-start gap-1.5 shrink-0">
                    <div className="text-right tabular-nums">
                      <div
                        className={`text-sm font-bold leading-tight ${isGain ? "text-emerald-600" : "text-rose-600"
                          }`}
                      >
                        {formatEurValue(trade.gainLossEur, true)}
                      </div>
                      <div className="flex items-center justify-end gap-1.5 mt-0.5">
                        <span
                          className={`text-[11px] font-semibold ${isGain ? "text-emerald-600" : "text-rose-500"
                            }`}
                        >
                          {trade.gainLossPercent >= 0 ? "+" : ""}
                          {(trade.gainLossPercent * 100).toFixed(1)}%
                        </span>
                        <span
                          className={`inline-block px-1.5 py-0.2 rounded text-[10px] ${getRMultiplePillStyle(
                            trade.rMultiple
                          )}`}
                        >
                          {trade.rMultiple >= 0 ? "+" : ""}
                          {trade.rMultiple.toFixed(2)}R
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={(e) => handleOpenMenu(trade, e)}
                      aria-label={`Actions for ${trade.ticker}`}
                      className={`p-1.5 -mr-1 rounded-lg transition-all cursor-pointer relative ${menuTrade?.id === trade.id
                        ? "bg-blue-100 text-blue-700"
                        : needsStopAction
                          ? "text-amber-600 bg-amber-50 ring-1 ring-amber-300"
                          : "text-slate-400 hover:text-slate-700 hover:bg-slate-100"
                        }`}
                    >
                      <MoreHorizontal className="w-4 h-4" />
                      {needsStopAction && (
                        <span className="absolute top-0.5 right-0.5 w-1.5 h-1.5 rounded-full bg-amber-500 animate-ping" />
                      )}
                    </button>
                  </div>
                </div>

                {/* Row 2: Compact Price & Position Metrics */}
                <div className="grid grid-cols-3 gap-2 rounded-lg bg-slate-50/90 border border-slate-100 px-2.5 py-2 text-[11px] tabular-nums">
                  <div className="min-w-0">
                    <div className="text-[9px] font-semibold uppercase tracking-wider text-slate-400">
                      Entry
                    </div>
                    <div className="font-semibold text-slate-800 truncate">
                      {formatLocalPrice(trade.buyPrice, trade.currency)}
                    </div>
                    <div className="text-[10px] text-slate-400">
                      {trade.shares.toLocaleString("en-US")} sh
                    </div>
                  </div>

                  <div className="min-w-0">
                    <div className="text-[9px] font-semibold uppercase tracking-wider text-slate-400">
                      Stop / Risk
                    </div>
                    <div className="font-semibold text-slate-700 truncate">
                      {formatLocalPrice(trade.initialStopLoss, trade.currency)}
                    </div>
                    <div className="text-[10px] text-slate-400">
                      {(trade.initialRiskPercent * 100).toFixed(1)}%
                      {trade.stopMoved && (
                        <span className="ml-1 text-blue-600 font-semibold">
                          • BE
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="min-w-0 text-right">
                    <div className="text-[9px] font-semibold uppercase tracking-wider text-slate-400">
                      {isOpen ? "Latest" : "Exit"}
                    </div>
                    <div className="font-semibold text-slate-900 truncate">
                      {formatLocalPrice(trade.latestPrice, trade.currency)}
                    </div>
                    <div className="text-[10px]">
                      {isOpen && dayChangePct !== null ? (
                        <span
                          className={`font-medium ${dayChangePct >= 0
                            ? "text-emerald-600"
                            : "text-rose-500"
                            }`}
                        >
                          1D {dayChangePct >= 0 ? "+" : ""}
                          {dayChangePct.toFixed(1)}%
                        </span>
                      ) : (
                        <span className="text-slate-400">
                          {formatEurValue(trade.latestValueEur)}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Row 3: Timeline, Value & 2R Alert */}
                <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 tabular-nums">
                  <div className="flex items-center gap-1.5 min-w-0 truncate">
                    <Clock className="w-3 h-3 text-slate-400 shrink-0" />
                    <span className="truncate">
                      {trade.startDate}
                      {trade.endDate ? ` → ${trade.endDate}` : ""}
                    </span>
                    <span className="text-slate-300">•</span>
                    <span className="shrink-0">{trade.tradingDaysHeld}d</span>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 flex-wrap justify-end">
                    {trade.currency !== "EUR" && (
                      <span
                        className={`text-[10px] font-medium ${
                          trade.fxImpactEur > 0.005
                            ? "text-emerald-600"
                            : trade.fxImpactEur < -0.005
                              ? "text-rose-500"
                              : "text-slate-400"
                        }`}
                        title={`FX impact (${trade.entryRateToEur.toFixed(4)} → ${trade.rateToEur.toFixed(4)})`}
                      >
                        FX {formatEurValue(trade.fxImpactEur, true)}
                        {Math.abs(trade.fxImpactPercent) >= 0.0005 &&
                          ` (${trade.fxImpactPercent >= 0 ? "+" : ""}${(
                            trade.fxImpactPercent * 100
                          ).toFixed(1)}%)`}
                      </span>
                    )}
                    {isOpen && (
                      <span className="text-slate-600 font-medium">
                        {formatEurValue(trade.latestValueEur)}
                      </span>
                    )}
                    {fxStatus.needsFxSync && onOpenBulkFxSync && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenBulkFxSync();
                        }}
                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-semibold cursor-pointer ${
                          fxStatus.isFxError
                            ? "bg-rose-50 text-rose-700 border-rose-200"
                            : "bg-amber-50 text-amber-800 border-amber-200"
                        }`}
                        title={
                          fxStatus.isFxError
                            ? fxStatus.fxPair?.syncError ||
                              "FX sync error — tap to update FX rates"
                            : fxStatus.isFxPending
                              ? "Pending FX sync — tap to update all FX rates"
                              : `FX updated ${fxStatus.fxAge.label} — tap to update all FX rates`
                        }
                      >
                        {fxStatus.isFxError ? (
                          <AlertCircle className="w-2.5 h-2.5 text-rose-600" />
                        ) : (
                          <AlertTriangle className="w-2.5 h-2.5 text-amber-600" />
                        )}
                        <span>
                          {fxStatus.isFxError
                            ? "FX Error"
                            : fxStatus.isFxPending
                              ? "Pending FX"
                              : "Stale FX"}
                        </span>
                      </button>
                    )}
                    {isOpen && isYahoo && ageInfo.isDaysOld && linkedSecurity && onSyncSecurityQuote && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleSingleSyncQuote(linkedSecurity.id);
                        }}
                        disabled={syncingSecurityId === linkedSecurity.id}
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200 text-[10px] font-semibold"
                        title="Quote is stale — tap to refresh"
                      >
                        <RefreshCw
                          className={`w-2.5 h-2.5 ${syncingSecurityId === linkedSecurity.id ? "animate-spin" : ""
                            }`}
                        />
                        <span>Stale</span>
                      </button>
                    )}
                    {needsStopAction && (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-semibold">
                        <AlertTriangle className="w-2.5 h-2.5 text-amber-600" />
                        <span>2R Hit</span>
                      </span>
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* High-Density Data Table (Desktop / Tablet >= md) */}
      <div className="hidden md:block overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs tabular-nums">
          <thead>
            <tr className="border-y border-slate-200/80 bg-[#f8fafc] text-[11px] font-semibold uppercase tracking-wider text-slate-500 select-none">
              {/* 1. Ticker */}
              <th
                onClick={() => handleSort("ticker")}
                className="py-3.5 pl-4 pr-3 cursor-pointer hover:text-slate-900 whitespace-nowrap sticky left-0 bg-[#f8fafc] z-20 shadow-[1px_0_0_0_#e2e8f0] w-px"
              >
                Ticker {renderSortIcon("ticker")}
              </th>

              {/* 2. Latest Price / 1D Change (Exit price for closed trades) */}
              <th
                onClick={() => handleSort("latestPrice")}
                className="py-3.5 px-3 text-right cursor-pointer hover:text-slate-900 whitespace-nowrap"
                title="Latest market price & 1D change for open trades, exit price for closed trades"
              >
                Latest Price{" "}
                <span className="text-slate-300 font-normal">/</span>{" "}
                <span className="text-slate-400 font-normal">1D</span>{" "}
                {renderSortIcon("latestPrice")}
              </th>

              {/* 3. Timeline / Days Held */}
              <th className="py-3.5 px-3 whitespace-nowrap border-l border-slate-200/60">
                <span
                  onClick={() => handleSort("startDate")}
                  className="cursor-pointer hover:text-slate-900"
                  title="Sort by Entry Date"
                >
                  Timeline {renderSortIcon("startDate")}
                </span>
                <span className="text-slate-300 mx-1">/</span>
                <span
                  onClick={() => handleSort("tradingDaysHeld")}
                  className="cursor-pointer hover:text-slate-900"
                  title="Sort by Trading Days Held"
                >
                  Days {renderSortIcon("tradingDaysHeld")}
                </span>
              </th>

              {/* 2b. Shares Held */}
              <th
                onClick={() => handleSort("shares")}
                className="py-3.5 px-3 text-right cursor-pointer hover:text-slate-900 whitespace-nowrap border-l border-slate-200/60"
                title="Number of shares held for this trade"
              >
                Shares {renderSortIcon("shares")}
              </th>

              {/* 3. Buy Price */}
              <th
                onClick={() => handleSort("buyPrice")}
                className="py-3.5 px-3 text-right cursor-pointer hover:text-slate-900 whitespace-nowrap border-l border-slate-200/60"
                title="Purchase price per share"
              >
                Buy Price {renderSortIcon("buyPrice")}
              </th>

              {/* 4. Initial Stop Loss & Risk % */}
              <th className="py-3.5 px-3 text-right whitespace-nowrap">
                <div className="flex items-center justify-end gap-1.5">
                  <span
                    onClick={() => handleSort("initialStopLoss")}
                    className="cursor-pointer hover:text-slate-900"
                    title="Sort by Initial Stop Loss Price"
                  >
                    Stop {renderSortIcon("initialStopLoss")}
                  </span>
                  <span className="text-slate-300">/</span>
                  <span
                    onClick={() => handleSort("initialRiskPercent")}
                    className="cursor-pointer hover:text-slate-900 text-slate-400 font-normal hover:text-slate-700"
                    title="Sort by Initial Stop Risk %"
                  >
                    Risk {renderSortIcon("initialRiskPercent")}
                  </span>
                </div>
              </th>

              {/* 4a. Market Value / Total Sell Value (€) */}
              <th
                onClick={() => handleSort("latestValueEur")}
                className="py-3.5 px-3 text-right whitespace-nowrap cursor-pointer hover:text-slate-900"
                title="Sort by Current Market Value / Total Sell Value (€)"
              >
                Value € {renderSortIcon("latestValueEur")}
              </th>

              {/* 5. R-Multiple */}
              <th
                onClick={() => handleSort("rMultiple")}
                className="py-3.5 px-3 text-center cursor-pointer hover:text-slate-900 whitespace-nowrap border-l border-slate-200/60"
                title="Reward-to-Risk Multiple: Trade Return % / Initial Risk %"
              >
                R-Multiple {renderSortIcon("rMultiple")}
              </th>

              {/* 6. Trade Return % */}
              <th
                onClick={() => handleSort("gainLossPercent")}
                className="py-3.5 px-2.5 text-right cursor-pointer hover:text-slate-900 whitespace-nowrap"
                title="Total trade return percentage since entry: (Sell or Latest Price - Buy Price) / Buy Price"
              >
                Return % {renderSortIcon("gainLossPercent")}
              </th>

              {/* 7. Profit / Loss € */}
              <th
                onClick={() => handleSort("gainLossEur")}
                className="py-3.5 px-3 text-right cursor-pointer hover:text-slate-900 whitespace-nowrap"
              >
                P&amp;L € {renderSortIcon("gainLossEur")}
              </th>

              {/* 7b. FX Impact */}
              <th
                onClick={() => handleSort("fxImpactEur")}
                className="py-3.5 px-3 text-right cursor-pointer hover:text-slate-900 whitespace-nowrap"
                title="Currency impact on EUR return: Latest Value × (Current/Exit FX − Entry FX)"
              >
                FX Impact {renderSortIcon("fxImpactEur")}
              </th>

              {/* 8. 2R Target (sorted by % left) */}
              <th
                onClick={() => handleSort("percentLeftBeforeMove")}
                className="py-3.5 px-3 text-right cursor-pointer hover:text-slate-900 whitespace-nowrap border-l border-slate-200/60"
                title="2R Target Price & distance. Click to sort by % distance left to 2R"
              >
                2R Target {renderSortIcon("percentLeftBeforeMove")}
              </th>

              {/* 11. Actions */}
              <th className="py-3.5 px-3 text-center whitespace-nowrap border-l border-slate-200/60 w-12">
                <span className="sr-only">Actions</span>
                <MoreHorizontal className="w-4 h-4 mx-auto text-slate-400" />
              </th>
            </tr>
          </thead>

          <tbody className="divide-y divide-slate-100">
            {sortedTrades.length === 0 ? (
              <tr>
                <td
                  colSpan={13}
                  className="py-12 text-center text-slate-400 text-sm"
                >
                  No trades match the current filters.
                </td>
              </tr>
            ) : (
              sortedTrades.map((trade) => {
                const isWinner = trade.gainLossPercent > 0;
                const isOpen = trade.isOpen;
                const perShareDiff = trade.latestPrice - trade.buyPrice;

                const linkedSecurity =
                  securities?.find(
                    (s) =>
                      s.id === trade.securityId || s.ticker === trade.ticker
                  ) || null;
                const quoteTimestamp =
                  linkedSecurity?.lastQuoteAt ?? trade.lastQuoteAt;
                const ageInfo = getQuoteAgeInfo(quoteTimestamp);
                const isYahoo =
                  (linkedSecurity?.quoteProvider ??
                    trade.quoteProvider ??
                    "YAHOO") === "YAHOO";
                const customTvUrl =
                  linkedSecurity?.tradingViewUrl ??
                  trade.tradingViewUrl ??
                  null;
                const tvChartUrl = resolveTradingViewUrl(
                  trade.ticker,
                  customTvUrl
                );
                const yahooFinanceUrl = resolveYahooFinanceUrl(
                  linkedSecurity?.ticker ?? trade.ticker,
                  linkedSecurity?.currency ?? trade.currency
                );

                const previousClose =
                  linkedSecurity?.previousClose ?? trade.previousClose ?? null;
                const dayDiff =
                  previousClose && previousClose > 0
                    ? trade.latestPrice - previousClose
                    : null;
                const dayChangePct =
                  dayDiff !== null && previousClose && previousClose > 0
                    ? (dayDiff / previousClose) * 100
                    : null;

                const hasReached2R = trade.latestPrice >= trade.moveStopAt;
                const isNear2R =
                  trade.percentLeftBeforeMove !== null &&
                  trade.percentLeftBeforeMove <= 0.03;
                const needsStopAction =
                  isOpen && !trade.stopMoved && hasReached2R;
                const fxStatus = getTradeFxStatus(trade, forexPairMap);

                return (
                  <tr
                    key={trade.id}
                    className={`group transition-colors ${isOpen
                      ? "bg-blue-50/20 hover:bg-blue-50/55"
                      : "bg-white hover:bg-slate-50/90"
                      }`}
                  >
                    {/* 1. Sticky Two-Line Ticker + GICS Sector */}
                    <td
                      onClick={() => onEditTrade(trade, "edit")}
                      title="Click to edit trade"
                      className={`py-3 pl-4 pr-3 whitespace-nowrap sticky left-0 z-10 shadow-[1px_0_0_0_#e2e8f0] cursor-pointer group/ticker ${isOpen
                        ? "bg-[#f5f9ff] group-hover:bg-[#ebf3fe]"
                        : "bg-white group-hover:bg-slate-50"
                        }`}
                    >
                      <div className="flex flex-col">
                        <div className="flex items-center gap-1.5 whitespace-nowrap">
                          <span className="font-semibold text-blue-600 group-hover/ticker:text-blue-700 group-hover/ticker:underline decoration-blue-300 text-xs">
                            {trade.ticker}
                          </span>
                          {trade.currency !== "USD" && (
                            <span className="text-[10px] font-medium px-1.5 py-0.2 rounded bg-slate-100 text-slate-600">
                              {trade.currency}
                            </span>
                          )}
                          {trade.positionGroupId && (
                            <span
                              className={`text-[9px] font-semibold px-1.5 py-0.2 rounded uppercase tracking-wide ${isOpen
                                ? "bg-indigo-50 text-indigo-600 border border-indigo-200/70"
                                : "bg-emerald-50 text-emerald-700 border border-emerald-200/70"
                                }`}
                              title={
                                isOpen
                                  ? "Open runner lot from a trimmed position (grouped in KPIs)"
                                  : "Closed trim lot from a split position (grouped in KPIs)"
                              }
                            >
                              {isOpen ? "Runner" : "Trim"}
                            </span>
                          )}
                        </div>
                        <div
                          className="text-[11px] text-slate-500 mt-0.5 truncate w-0 min-w-full"
                          title={
                            trade.securityName &&
                              trade.securityName !== trade.ticker
                              ? `${trade.securityName} • ${trade.gicsSector}`
                              : trade.gicsSector
                          }
                        >
                          {trade.securityName &&
                            trade.securityName !== trade.ticker
                            ? `${trade.securityName} • ${trade.gicsSector}`
                            : trade.gicsSector}
                        </div>
                      </div>
                    </td>

                    {/* 2. Latest Price / 1D Change (Exit price for closed trades) */}
                    <td className="py-3 px-3 text-right whitespace-nowrap">
                      {(() => {
                        const canSync =
                          isOpen &&
                          isYahoo &&
                          !!onSyncSecurityQuote &&
                          !!linkedSecurity;
                        const isSyncingRow =
                          !!linkedSecurity &&
                          syncingSecurityId === linkedSecurity.id;
                        const isError =
                          isOpen && trade.quoteStatus === "ERROR";
                        const isStale = isOpen && !isError && ageInfo.isDaysOld;

                        const dotClass = !isOpen
                          ? "bg-slate-300"
                          : isError
                            ? "bg-rose-500"
                            : isStale
                              ? "bg-amber-500"
                              : "bg-emerald-500";

                        const statusLabel = !isOpen
                          ? "Exit"
                          : isSyncingRow
                            ? "Syncing…"
                            : isError
                              ? "Quote error"
                              : ageInfo.label;

                        const statusTitle = !isOpen
                          ? `Exit price on ${trade.endDate ?? "close"}`
                          : isError
                            ? `${trade.quoteError || "Error fetching quote"}${canSync ? " — click to retry" : ""}`
                            : `${ageInfo.tooltip}${canSync ? " — click to refresh" : ""}`;

                        const statusContent = (
                          <>
                            {isSyncingRow ? (
                              <RefreshCw className="w-2.5 h-2.5 animate-spin text-blue-500" />
                            ) : (
                              <span
                                className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotClass}`}
                              />
                            )}
                            <span>{statusLabel}</span>
                            {canSync && !isSyncingRow && (
                              <RefreshCw className="w-2.5 h-2.5 opacity-0 group-hover:opacity-100 transition-opacity" />
                            )}
                          </>
                        );

                        const statusClass = `inline-flex items-center gap-1 ${isError
                          ? "text-rose-500"
                          : isStale
                            ? "text-amber-600"
                            : "text-slate-400"
                          }`;

                        return (
                          <div className="flex flex-col items-end">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              <span
                                className={`font-semibold tabular-nums ${isOpen ? "text-slate-900" : "text-slate-700"
                                  }`}
                              >
                                {formatLocalPrice(
                                  trade.latestPrice,
                                  trade.currency
                                )}
                              </span>
                              {isOpen && dayChangePct !== null && (
                                <span
                                  className={`px-1.5 py-0.2 rounded text-[10px] font-semibold tabular-nums ${dayChangePct >= 0
                                    ? "bg-emerald-50 text-emerald-600"
                                    : "bg-rose-50 text-rose-500"
                                    }`}
                                  title={`1D change vs previous close (${formatLocalPrice(
                                    previousClose,
                                    trade.currency
                                  )})`}
                                >
                                  {dayChangePct >= 0 ? "+" : ""}
                                  {dayChangePct.toFixed(2)}%
                                </span>
                              )}
                            </div>
                            <div className="flex items-center justify-end text-[10px] mt-0.5">
                              {canSync ? (
                                <button
                                  type="button"
                                  disabled={isSyncingRow}
                                  onClick={() =>
                                    handleSingleSyncQuote(linkedSecurity!.id)
                                  }
                                  className={`${statusClass} cursor-pointer hover:text-blue-600 disabled:cursor-wait`}
                                  title={statusTitle}
                                >
                                  {statusContent}
                                </button>
                              ) : (
                                <span
                                  className={`${statusClass} cursor-help`}
                                  title={statusTitle}
                                >
                                  {statusContent}
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })()}
                    </td>

                    {/* 3. Timeline (Dates + Trading Days Held) */}
                    <td className="py-3 px-3 whitespace-nowrap border-l border-slate-100">
                      <div className="flex items-center gap-1.5 text-slate-700 font-medium">
                        <span>{trade.startDate}</span>
                        {isOpen ? (
                          <span className="text-slate-400 font-normal text-[11px] inline-flex items-center gap-1">
                            →
                            <span className="px-1.5 py-0.2 rounded bg-blue-100 text-blue-700 font-semibold text-[10px]">
                              OPEN
                            </span>
                          </span>
                        ) : trade.endDate ? (
                          <span className="text-slate-400 font-normal text-[11px]">
                            → {trade.endDate}
                          </span>
                        ) : null}
                      </div>
                      <div className="flex items-center text-[11px] mt-0.5">
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded bg-slate-100 text-slate-600 font-medium text-[10px]">
                          <Clock className="w-2.5 h-2.5 text-slate-400" />
                          {trade.tradingDaysHeld}d
                        </span>
                      </div>
                    </td>

                    {/* 2b. Shares Held */}
                    <td className="py-3 px-3 text-right whitespace-nowrap border-l border-slate-100">
                      <span className="font-medium text-slate-700 tabular-nums">
                        {trade.shares.toLocaleString("en-US")}
                      </span>
                    </td>

                    {/* 3. Buy Price */}
                    <td className="py-3 px-3 text-right whitespace-nowrap border-l border-slate-100">
                      <div className="font-semibold text-slate-900 tabular-nums">
                        {formatLocalPrice(trade.buyPrice, trade.currency)}
                      </div>
                      <div className="text-[10px] text-slate-400 mt-0.5">
                        Entry
                      </div>
                    </td>

                    {/* 4. Initial Stop Loss & Risk % */}
                    <td className="py-3 px-3 text-right whitespace-nowrap">
                      <div
                        className="font-medium text-slate-700 tabular-nums"
                        title={`Initial Stop Loss Price: ${formatLocalPrice(
                          trade.initialStopLoss,
                          trade.currency
                        )}`}
                      >
                        {formatLocalPrice(
                          trade.initialStopLoss,
                          trade.currency
                        )}
                      </div>
                      <div className="text-[10px] mt-0.5">
                        <span
                          className={
                            trade.initialRiskPercent > 0.075
                              ? "text-amber-600 font-semibold"
                              : "text-slate-500 font-medium tabular-nums"
                          }
                          title={
                            trade.initialRiskPercent > 0.075
                              ? "Exceeds Minervini's 7.5%–8.0% maximum initial stop rule"
                              : "Initial risk % from buy price to stop loss"
                          }
                        >
                          -{(trade.initialRiskPercent * 100).toFixed(1)}%
                        </span>
                      </div>
                    </td>

                    {/* 4a. Market Value / Total Sell Value (€) */}
                    <td className="py-3 px-3 text-right whitespace-nowrap">
                      <span
                        className="text-slate-800 font-medium tabular-nums"
                        title={`${isOpen ? "Market Value" : "Total Sell Value"} (${trade.shares.toLocaleString("en-US")} shs)`}
                      >
                        {formatEurValue(trade.latestValueEur)}
                      </span>
                    </td>

                    {/* 5. R-Multiple Pill (Primary Minervini Performance Metric) */}
                    < td className="py-3 px-3 text-center whitespace-nowrap border-l border-slate-100" >
                      <div className="flex flex-col items-center gap-0.5">
                        <span
                          className={`inline-block min-w-[54px] px-2 py-0.5 rounded-md text-[11px] ${getRMultiplePillStyle(
                            trade.rMultiple
                          )}`}
                        >
                          {trade.rMultiple > 0 ? "+" : ""}
                          {trade.rMultiple.toFixed(2)}R
                        </span>
                        {isOpen && trade.stopMoved && (
                          <span
                            className="text-[9px] font-semibold uppercase tracking-wide text-blue-600/80"
                            title="Stop moved to breakeven — initial capital risk removed"
                          >
                            Free Roll
                          </span>
                        )}
                      </div>
                    </td>

                    {/* 6. Trade Return % (+ Per-Share Delta) */}
                    <td className="py-3 px-2.5 text-right whitespace-nowrap">
                      <div
                        className="flex flex-col items-end"
                        title={`Total trade return since entry at ${formatLocalPrice(
                          trade.buyPrice,
                          trade.currency
                        )}: ${trade.gainLossPercent > 0 ? "+" : ""}${(
                          trade.gainLossPercent * 100
                        ).toFixed(2)}% (${perShareDiff > 0 ? "+" : ""
                          }${formatLocalPrice(perShareDiff, trade.currency)}/share)`}
                      >
                        <span
                          className={`px-2 py-0.5 rounded text-[11px] font-semibold tabular-nums ${isWinner
                            ? "bg-emerald-50 text-emerald-600"
                            : trade.gainLossPercent < 0
                              ? "bg-rose-50 text-rose-500"
                              : "bg-slate-100 text-slate-600"
                            }`}
                        >
                          {trade.gainLossPercent > 0 ? "+" : ""}
                          {(trade.gainLossPercent * 100).toFixed(2)}%
                        </span>
                        <span className="text-[10px] text-slate-400 mt-0.5">
                          {perShareDiff > 0 ? "+" : ""}
                          {formatLocalPrice(perShareDiff, trade.currency)}/sh
                        </span>
                      </div>
                    </td>

                    {/* 7. Profit / Loss € */}
                    <td
                      className="py-3 px-3 text-right whitespace-nowrap"
                      title={
                        trade.currency === "EUR"
                          ? "EUR Base Currency (FX = 1.0000)"
                          : `Local P&L: ${formatSignedLocalPrice(
                            trade.gainLossLocal,
                            trade.currency
                          )}\nEUR P&L: ${formatEurValue(trade.gainLossEur, true)}`
                      }
                    >
                      <div
                        className={`font-semibold ${trade.gainLossEur > 0
                          ? "text-emerald-600"
                          : trade.gainLossEur < 0
                            ? "text-rose-500"
                            : "text-slate-500"
                          }`}
                      >
                        {formatEurValue(trade.gainLossEur, true)}
                      </div>
                      <div className="text-[10px] text-slate-400 mt-0.5 tabular-nums">
                        {trade.currency === "EUR"
                          ? "EUR"
                          : formatSignedLocalPrice(trade.gainLossLocal, trade.currency)}
                      </div>
                    </td>

                    {/* 7b. FX Impact */}
                    <td
                      className="py-3 px-3 text-right whitespace-nowrap"
                      title={
                        trade.currency === "EUR"
                          ? "EUR Base Currency (No FX exposure)"
                          : `Entry (${trade.startDate}): ${formatEurValue(
                            trade.entryValueEur
                          )} @ ${trade.entryRateToEur.toFixed(4)}\n${isOpen ? "Latest (Live)" : `Exit (${trade.endDate})`
                          }: ${formatEurValue(
                            trade.latestValueEur
                          )} @ ${trade.rateToEur.toFixed(4)}\nFX Impact: ${formatEurValue(
                            trade.fxImpactEur,
                            true
                          )} (${trade.fxImpactPercent >= 0 ? "+" : ""}${(
                            trade.fxImpactPercent * 100
                          ).toFixed(2)}%)${
                            isOpen && fxStatus.fxPair?.lastUpdated
                              ? `\nFX updated: ${fxStatus.fxAge.fullDate}`
                              : isOpen && fxStatus.isFxPending
                                ? "\nFX rate is default/pending sync"
                                : ""
                          }`
                      }
                    >
                      {trade.currency === "EUR" ? (
                        <div className="flex flex-col items-end">
                          <span className="text-slate-400 font-medium">—</span>
                          <span className="text-[10px] text-slate-400 mt-0.5">
                            Base EUR
                          </span>
                        </div>
                      ) : (
                        <div className="flex flex-col items-end">
                          <div className="inline-flex items-center justify-end gap-1">
                            <span
                              className={`font-semibold tabular-nums ${
                                trade.fxImpactEur > 0.005
                                  ? "text-emerald-600"
                                  : trade.fxImpactEur < -0.005
                                    ? "text-rose-500"
                                    : "text-slate-500"
                              }`}
                            >
                              {formatEurValue(trade.fxImpactEur, true)}
                            </span>
                            {Math.abs(trade.fxImpactPercent) >= 0.0005 && (
                              <span
                                className={`px-1 py-0.2 rounded text-[10px] font-semibold tabular-nums ${
                                  trade.fxImpactPercent > 0
                                    ? "bg-emerald-50 text-emerald-600"
                                    : "bg-rose-50 text-rose-500"
                                }`}
                              >
                                {trade.fxImpactPercent >= 0 ? "+" : ""}
                                {(trade.fxImpactPercent * 100).toFixed(1)}%
                              </span>
                            )}
                          </div>

                          <div className="flex items-center justify-end text-[10px] mt-0.5">
                            {fxStatus.needsFxSync && onOpenBulkFxSync ? (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onOpenBulkFxSync();
                                }}
                                className={`inline-flex items-center gap-1 px-1.5 py-0.2 rounded border font-semibold cursor-pointer transition-colors ${
                                  fxStatus.isFxError
                                    ? "bg-rose-50 text-rose-600 border-rose-200 hover:bg-rose-100"
                                    : "bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100"
                                }`}
                                title={
                                  fxStatus.isFxError
                                    ? `${fxStatus.fxPair?.syncError || "FX sync error"} — click to update all FX rates`
                                    : fxStatus.isFxPending
                                      ? "Default FX rate pending sync — click to update all FX rates"
                                      : `FX updated ${fxStatus.fxAge.label} — click to update all FX rates`
                                }
                              >
                                {fxStatus.isFxError ? (
                                  <AlertCircle className="w-2.5 h-2.5 text-rose-600 shrink-0" />
                                ) : (
                                  <AlertTriangle className="w-2.5 h-2.5 text-amber-600 shrink-0" />
                                )}
                                <span suppressHydrationWarning>
                                  {fxStatus.isFxError
                                    ? "FX Error"
                                    : fxStatus.isFxPending
                                      ? "Pending FX"
                                      : "Stale FX"}
                                </span>
                                <RefreshCw className="w-2.5 h-2.5 opacity-80 shrink-0" />
                              </button>
                            ) : (
                              <span className="text-slate-400 tabular-nums">
                                {Math.abs(trade.entryRateToEur - trade.rateToEur) >=
                                0.00005
                                  ? `${trade.entryRateToEur.toFixed(4)} → ${trade.rateToEur.toFixed(4)}`
                                  : trade.rateToEur.toFixed(4)}
                              </span>
                            )}
                          </div>
                        </div>
                      )}
                    </td>

                    {/* 8. 2R Target */}
                    <td className="py-3 px-3 text-right whitespace-nowrap border-l border-slate-100">
                      <div
                        className="font-medium text-slate-700 tabular-nums"
                        title="2R Target Price: Buy Price × (1 + 2 × Initial Risk %)"
                      >
                        {formatLocalPrice(trade.moveStopAt, trade.currency)}
                      </div>
                      <div className="text-[10px] mt-0.5">
                        {trade.percentLeftBeforeMove !== null && isOpen ? (
                          <span
                            className={`tabular-nums font-medium ${isNear2R
                              ? "text-amber-600 font-semibold"
                              : "text-slate-400"
                              }`}
                            title="Percentage gain needed from current price to reach 2R"
                          >
                            {(trade.percentLeftBeforeMove * 100).toFixed(1)}% left
                          </span>
                        ) : hasReached2R ? (
                          <span className="text-[10px] font-semibold text-emerald-600 bg-emerald-50 px-1.5 py-0.2 rounded border border-emerald-200/60">
                            ✓ 2R Hit
                          </span>
                        ) : !isOpen ? (
                          <span className="text-slate-400">Exit &lt; 2R</span>
                        ) : (
                          <span className="text-slate-300">—</span>
                        )}
                      </div>
                    </td>

                    {/* 11. Actions Menu */}
                    <td className="py-3 px-3 text-center whitespace-nowrap border-l border-slate-100 w-12">
                      <button
                        type="button"
                        onClick={(e) => handleOpenMenu(trade, e)}
                        className={`p-1.5 rounded-lg transition-all cursor-pointer relative ${menuTrade?.id === trade.id
                          ? "bg-blue-100 text-blue-700 shadow-xs"
                          : needsStopAction
                            ? "text-amber-600 hover:bg-amber-50 ring-1 ring-amber-300"
                            : "text-slate-400 hover:text-slate-700 hover:bg-slate-100"
                          }`}
                        title={
                          needsStopAction
                            ? "2R Reached! Open menu to move stop to breakeven"
                            : "Open trade actions menu"
                        }
                      >
                        <MoreHorizontal className="w-4 h-4" />
                        {needsStopAction && (
                          <span className="absolute top-0.5 right-0.5 w-1.5 h-1.5 rounded-full bg-amber-500 animate-ping" />
                        )}
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Floating Action Menu Popover */}
      {menuTrade && menuPos && (() => {
        const menuSecurity =
          securities?.find(
            (s) =>
              s.id === menuTrade.securityId || s.ticker === menuTrade.ticker
          ) || null;
        const menuTvUrl = resolveTradingViewUrl(
          menuTrade.ticker,
          menuSecurity?.tradingViewUrl ?? menuTrade.tradingViewUrl ?? null
        );
        const menuYahooUrl = resolveYahooFinanceUrl(
          menuSecurity?.ticker ?? menuTrade.ticker,
          menuSecurity?.currency ?? menuTrade.currency
        );
        const menuHasReached2R = menuTrade.latestPrice >= menuTrade.moveStopAt;
        const menuNeedsStopAction =
          menuTrade.isOpen && !menuTrade.stopMoved && menuHasReached2R;

        return (
          <div
            className="fixed z-50 bg-white border border-slate-200/90 rounded-xl shadow-xl py-1.5 w-56 text-xs animate-in fade-in zoom-in-95 duration-100 select-none divide-y divide-slate-100"
            style={{
              top: menuPos.showAbove ? undefined : `${menuPos.top}px`,
              bottom: menuPos.showAbove
                ? `${window.innerHeight - menuPos.top}px`
                : undefined,
              right: `${menuPos.right}px`,
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="px-3 py-1.5 flex items-center justify-between">
              <div className="flex items-center gap-1.5 font-semibold text-slate-800">
                <span>{menuTrade.ticker}</span>
                {menuTrade.currency !== "USD" && (
                  <span className="text-[10px] font-medium px-1 py-0.2 rounded bg-slate-100 text-slate-600">
                    {menuTrade.currency}
                  </span>
                )}
              </div>
              <span
                className={`text-[10px] font-semibold px-1.5 py-0.2 rounded ${menuTrade.isOpen
                  ? "bg-blue-100 text-blue-700"
                  : "bg-slate-100 text-slate-600"
                  }`}
              >
                {menuTrade.isOpen ? "OPEN" : "CLOSED"}
              </span>
            </div>

            {/* External Links */}
            <div className="py-1">
              <a
                href={menuTvUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => {
                  setMenuTrade(null);
                  setMenuPos(null);
                }}
                className="w-full flex items-center justify-between px-3 py-1.5 text-slate-700 hover:bg-blue-50/80 hover:text-blue-700 transition-colors"
              >
                <div className="flex items-center gap-2">
                  <LineChart className="w-3.5 h-3.5 text-blue-600" />
                  <span>Open in TradingView</span>
                </div>
                <ExternalLink className="w-3 h-3 text-slate-400" />
              </a>

              <a
                href={menuYahooUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => {
                  setMenuTrade(null);
                  setMenuPos(null);
                }}
                className="w-full flex items-center justify-between px-3 py-1.5 text-slate-700 hover:bg-purple-50/80 hover:text-purple-700 transition-colors"
              >
                <div className="flex items-center gap-2">
                  <YahooFinanceIcon className="w-3.5 h-3.5 text-purple-600" />
                  <span>Open in Yahoo Finance</span>
                </div>
                <ExternalLink className="w-3 h-3 text-slate-400" />
              </a>
            </div>

            {/* 2R Discipline Rules */}
            <div className="py-1">
              <button
                type="button"
                onClick={async () => {
                  const t = menuTrade;
                  setMenuTrade(null);
                  setMenuPos(null);
                  await onToggleField(t, "stopMoved");
                }}
                className={`w-full flex items-center justify-between px-3 py-1.5 transition-colors cursor-pointer text-left ${menuTrade.stopMoved
                  ? "bg-blue-50/60 text-blue-700 hover:bg-blue-100/70"
                  : menuNeedsStopAction
                    ? "bg-amber-50 text-amber-900 hover:bg-amber-100 font-medium"
                    : "text-slate-700 hover:bg-slate-50"
                  }`}
              >
                <div className="flex items-center gap-2">
                  {menuTrade.stopMoved ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-blue-600" />
                  ) : menuNeedsStopAction ? (
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-600 animate-pulse" />
                  ) : (
                    <Circle className="w-3.5 h-3.5 text-slate-400" />
                  )}
                  <span>Stop to Breakeven</span>
                </div>
                {menuTrade.stopMoved && (
                  <span className="text-[10px] font-semibold text-blue-600">
                    Active
                  </span>
                )}
                {!menuTrade.stopMoved && menuNeedsStopAction && (
                  <span className="text-[10px] font-semibold text-amber-600">
                    2R Hit!
                  </span>
                )}
              </button>
            </div>

            {/* Trade Management */}
            <div className="py-1">
              <button
                type="button"
                onClick={() => {
                  const t = menuTrade;
                  setMenuTrade(null);
                  setMenuPos(null);
                  onEditTrade(t, "edit");
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 text-slate-700 hover:bg-slate-50 hover:text-slate-900 transition-colors cursor-pointer text-left"
              >
                <Edit3 className="w-3.5 h-3.5 text-slate-500" />
                <span>Edit Trade Details</span>
              </button>

              {menuTrade.isOpen && menuTrade.shares > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    const t = menuTrade;
                    setMenuTrade(null);
                    setMenuPos(null);
                    onEditTrade(t, "trim");
                  }}
                  className="w-full flex items-center gap-2 px-3 py-1.5 text-emerald-700 hover:bg-emerald-50 transition-colors cursor-pointer text-left font-medium"
                >
                  <Scissors className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Trim Position (Split)</span>
                </button>
              )}

              {menuTrade.isOpen && (
                <button
                  type="button"
                  onClick={() => {
                    const t = menuTrade;
                    setMenuTrade(null);
                    setMenuPos(null);
                    onEditTrade(t, "close");
                  }}
                  className="w-full flex items-center gap-2 px-3 py-1.5 text-blue-600 hover:bg-blue-50 transition-colors cursor-pointer text-left font-medium"
                >
                  <span className="w-3.5 h-3.5 flex items-center justify-center font-bold text-xs">
                    →
                  </span>
                  <span>Close Position</span>
                </button>
              )}
            </div>
          </div>
        );
      })()}
    </div >
  );
}
