"use client";

import React, { useState, useEffect } from "react";
import { X, Sparkles, LineChart } from "lucide-react";
import type {
  SecurityRecord,
  NewSecurityInput,
  QuoteProviderType,
} from "@/lib/db/schema";
import {
  mapToYahooTicker,
  resolveTradingViewUrl,
  resolveYahooFinanceUrl,
} from "@/lib/ticker-mapper";
import { useBodyScrollLock } from "@/lib/use-body-scroll-lock";
import { YahooFinanceIcon } from "./icons";

const GICS_SECTORS = [
  "Information Technology",
  "Financials",
  "Energy",
  "Industrials",
  "Consumer Discretionary",
  "Communication Services",
  "Materials",
  "Health Care",
  "Consumer Staples",
  "Utilities",
  "Real Estate",
  "Uncategorized",
];

const CURRENCIES = ["USD", "EUR", "CAD", "SEK", "DKK", "GBP"];

export interface SecurityModalProps {
  isOpen: boolean;
  onClose: () => void;
  editingSecurity?: SecurityRecord | null;
  onCreateSecurity: (
    data: NewSecurityInput & { syncQuoteNow?: boolean }
  ) => Promise<SecurityRecord | void>;
  onUpdateSecurity?: (
    id: number,
    data: Partial<NewSecurityInput> & { syncQuote?: boolean }
  ) => Promise<SecurityRecord | void>;
  onSaved?: (security: SecurityRecord) => void;
  zIndexClass?: string;
}

export function SecurityModal({
  isOpen,
  onClose,
  editingSecurity = null,
  onCreateSecurity,
  onUpdateSecurity,
  onSaved,
  zIndexClass = "z-50",
}: SecurityModalProps) {
  const [ticker, setTicker] = useState("");
  const [name, setName] = useState("");
  const [isin, setIsin] = useState("");
  const [gicsSector, setGicsSector] = useState("Information Technology");
  const [currency, setCurrency] = useState("USD");
  const [quoteProvider, setQuoteProvider] =
    useState<QuoteProviderType>("YAHOO");
  const [latestPrice, setLatestPrice] = useState("");
  const [tradingViewUrl, setTradingViewUrl] = useState("");
  const [notes, setNotes] = useState("");
  const [syncQuoteNow, setSyncQuoteNow] = useState(true);
  const [isLookingUp, setIsLookingUp] = useState(false);
  const [lookupMessage, setLookupMessage] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  useBodyScrollLock(isOpen);

  useEffect(() => {
    if (!isOpen) return;
    setSaveError(null);
    setLookupMessage(null);
    if (editingSecurity) {
      setTicker(editingSecurity.ticker);
      setName(editingSecurity.name);
      setIsin(editingSecurity.isin || "");
      setGicsSector(editingSecurity.gicsSector || "Uncategorized");
      setCurrency(editingSecurity.currency || "USD");
      setQuoteProvider(editingSecurity.quoteProvider || "YAHOO");
      setLatestPrice(
        editingSecurity.latestPrice !== null
          ? String(editingSecurity.latestPrice)
          : ""
      );
      setTradingViewUrl(editingSecurity.tradingViewUrl || "");
      setNotes(editingSecurity.notes || "");
      setSyncQuoteNow(false);
    } else {
      setTicker("");
      setName("");
      setIsin("");
      setGicsSector("Information Technology");
      setCurrency("USD");
      setQuoteProvider("YAHOO");
      setLatestPrice("");
      setTradingViewUrl("");
      setNotes("");
      setSyncQuoteNow(true);
    }
  }, [isOpen, editingSecurity]);

  if (!isOpen) return null;

  const handleTickerInputChange = (val: string) => {
    setTicker(val);
    const mapped = mapToYahooTicker(val, currency);
    if (mapped.inferredCurrency) {
      setCurrency(mapped.inferredCurrency);
    }
  };

  const handleLookupOnYahoo = async () => {
    const target = ticker.trim();
    if (!target) return;
    setIsLookingUp(true);
    setLookupMessage(null);
    try {
      const res = await fetch("/api/quotes/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lookupSymbol: target }),
      });
      const data = await res.json();
      if (res.ok && data.lookup) {
        const info = data.lookup;
        setTicker(info.ticker || info.symbol);
        if (info.name) setName(info.name);
        if (info.gicsSector && info.gicsSector !== "Uncategorized") {
          setGicsSector(info.gicsSector);
        }
        if (info.currency) setCurrency(info.currency);
        if (info.latestPrice) setLatestPrice(String(info.latestPrice));
        setLookupMessage(
          `Found ${info.name} (${info.ticker || info.symbol}) @ ${info.currency} ${info.latestPrice}`
        );
      } else {
        setLookupMessage(
          data.error || "Could not find symbol on Yahoo Finance"
        );
      }
    } catch {
      setLookupMessage("Network error while contacting Yahoo Finance");
    } finally {
      setIsLookingUp(false);
    }
  };

  const handleModalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    setSaveError(null);
    try {
      const mapped = mapToYahooTicker(ticker.trim(), currency);
      const unifiedTicker = (mapped.yahooTicker || mapped.rawTicker).toUpperCase();
      const payload: NewSecurityInput = {
        ticker: unifiedTicker,
        name: name.trim() || unifiedTicker,
        isin: isin.trim() || null,
        gicsSector,
        currency,
        quoteProvider,
        latestPrice: latestPrice.trim() !== "" ? Number(latestPrice) : null,
        tradingViewUrl: tradingViewUrl.trim() || null,
        notes: notes.trim() || null,
      };

      let saved: SecurityRecord | void;
      if (editingSecurity && onUpdateSecurity) {
        saved = await onUpdateSecurity(editingSecurity.id, {
          ...payload,
          syncQuote: syncQuoteNow,
        });
      } else {
        saved = await onCreateSecurity({
          ...payload,
          syncQuoteNow,
        });
      }
      if (saved) {
        onSaved?.(saved);
      }
      onClose();
    } catch (err) {
      setSaveError(
        err instanceof Error ? err.message : "Failed to save security"
      );
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className={`fixed inset-0 ${zIndexClass} flex justify-center bg-slate-900/40 backdrop-blur-xs p-2 sm:p-4 overflow-y-auto overscroll-contain`}
    >
      <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-xl shadow-2xl overflow-hidden flex flex-col max-h-[min(100%,calc(100dvh-1rem))] sm:max-h-[min(100%,90dvh)] my-auto">
        <div className="flex items-start justify-between gap-2 px-4 sm:px-6 py-3.5 sm:py-4 border-b border-slate-100 bg-slate-50/70 shrink-0">
          <div className="min-w-0">
            <h3 className="text-base font-bold text-slate-900">
              {editingSecurity
                ? `Edit Security: ${editingSecurity.ticker}`
                : "Add Security & Quote Feed"}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Configure security metadata and Yahoo Finance quote provider
              settings.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-700 p-1.5 rounded-lg hover:bg-slate-100 shrink-0 cursor-pointer"
            aria-label="Close modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form
          onSubmit={handleModalSubmit}
          className="flex flex-col flex-1 min-h-0"
        >
          <div className="p-4 sm:p-6 space-y-4 overflow-y-auto flex-1 min-h-0 overscroll-contain">
            {saveError && (
              <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                {saveError}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Portfolio Ticker *
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. NVDA, AMS:ASML, STO:INVE-B"
                  value={ticker}
                  onChange={(e) => handleTickerInputChange(e.target.value)}
                  className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-900 font-mono uppercase focus:outline-none focus:border-blue-600"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Company / Security Name
                </label>
                <input
                  type="text"
                  placeholder="e.g. ASML Holding N.V."
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-blue-600"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  GICS Sector
                </label>
                <select
                  value={gicsSector}
                  onChange={(e) => setGicsSector(e.target.value)}
                  className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-blue-600"
                >
                  {GICS_SECTORS.map((sec) => (
                    <option key={sec} value={sec}>
                      {sec}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Trading Currency
                </label>
                <select
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value)}
                  className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-blue-600"
                >
                  {CURRENCIES.map((ccy) => (
                    <option key={ccy} value={ccy}>
                      {ccy}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  ISIN (Optional)
                </label>
                <input
                  type="text"
                  placeholder="US67066G1040"
                  value={isin}
                  onChange={(e) => setIsin(e.target.value.toUpperCase())}
                  className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-900 font-mono uppercase focus:outline-none focus:border-blue-600"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-semibold text-slate-600">
                  TradingView Chart URL or Symbol (Optional)
                </label>
                {ticker.trim() && (
                  <a
                    href={resolveTradingViewUrl(ticker, tradingViewUrl)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 hover:text-blue-700"
                  >
                    <LineChart className="w-3 h-3" />
                    <span>Test Chart Link ↗</span>
                  </a>
                )}
              </div>
              <input
                type="text"
                placeholder="https://www.tradingview.com/chart/... or NASDAQ:NVDA (leave blank for auto)"
                value={tradingViewUrl}
                onChange={(e) => setTradingViewUrl(e.target.value)}
                className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs text-slate-900 focus:outline-none focus:border-blue-600"
              />
              <p className="text-[11px] text-slate-400 mt-1">
                Paste your custom TradingView chart layout URL or symbol (e.g.{" "}
                <code className="font-mono text-slate-600">EURONEXT:ASML</code>
                ). If left blank, a TradingView chart link is generated
                automatically from the ticker.
              </p>
            </div>

            {/* Quote Provider Settings Box */}
            <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Quote Feed Settings
                  </span>
                  {ticker.trim() && (
                    <a
                      href={resolveYahooFinanceUrl(ticker, currency)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-purple-600 hover:text-purple-700"
                      title="Open Yahoo Finance quote page"
                    >
                      <YahooFinanceIcon className="w-3 h-3" />
                      <span>Yahoo Finance ↗</span>
                    </a>
                  )}
                </div>
                <button
                  type="button"
                  disabled={isLookingUp || !ticker.trim()}
                  onClick={handleLookupOnYahoo}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-700 disabled:opacity-40 cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>
                    {isLookingUp
                      ? "Querying Yahoo..."
                      : "Auto-Fill from Yahoo Finance"}
                  </span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Quote Provider
                  </label>
                  <select
                    value={quoteProvider}
                    onChange={(e) =>
                      setQuoteProvider(e.target.value as QuoteProviderType)
                    }
                    className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs font-medium text-slate-900 focus:outline-none focus:border-blue-600"
                  >
                    <option value="YAHOO">Yahoo Finance (Free)</option>
                    <option value="MANUAL">Manual Quote Only</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Latest Price ({currency})
                  </label>
                  <input
                    type="number"
                    step="any"
                    placeholder="Auto-fetched"
                    value={latestPrice}
                    onChange={(e) => setLatestPrice(e.target.value)}
                    className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs tabular-nums text-slate-900 focus:outline-none focus:border-blue-600"
                  />
                </div>
              </div>

              {lookupMessage && (
                <div className="text-xs text-blue-700 bg-blue-50 border border-blue-200 rounded-lg px-3 py-1.5">
                  {lookupMessage}
                </div>
              )}

              {quoteProvider === "YAHOO" && (
                <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={syncQuoteNow}
                    onChange={(e) => setSyncQuoteNow(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600"
                  />
                  <span>Fetch live quote immediately upon saving</span>
                </label>
              )}
            </div>
          </div>

          <div className="flex items-center justify-end gap-3 px-4 sm:px-6 py-3 sm:py-4 border-t border-slate-100 bg-white shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg text-xs font-medium text-slate-600 hover:bg-slate-100 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="px-5 py-2 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white shadow-sm disabled:opacity-50 cursor-pointer"
            >
              {isSaving
                ? "Saving..."
                : editingSecurity
                  ? "Save Security"
                  : "Create Security"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
