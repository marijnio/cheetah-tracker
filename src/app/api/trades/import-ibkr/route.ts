import { NextResponse } from "next/server";
import {
  applyIbkrImportTransaction,
  getAllForexPairs,
  getAllSecurities,
  getAllTrades,
  getLiveFxMap,
  getLiveQuoteMap,
  getSecurityById,
  getUserById,
  toPublicUser,
  updateSecurityById,
  type IbkrApprovedImportItem,
} from "@/lib/db";
import { requireUser } from "@/lib/auth";
import {
  aggregateIbkrOrders,
  buildIbkrSummary,
  parseIbkrFlexXml,
  reconcileIbkrCandidates,
  reconstructIbkrCandidates,
  type BrokerSource,
} from "@/lib/ibkr-parser";
import { parseDegiroTransactionsCsv } from "@/lib/degiro-parser";
import { fetchYahooQuote, resolveYahooTickerByIsin } from "@/lib/quote-provider";
import { computePortfolioKPIs, computeTradesWithMetrics } from "@/lib/trade-math";

export const dynamic = "force-dynamic";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_XML_BYTES = 15 * 1024 * 1024;

function buildFullPayload(userId: number) {
  const rawTrades = getAllTrades(userId);
  const quoteMap = getLiveQuoteMap(userId);
  const fxMap = getLiveFxMap(userId);
  const trades = computeTradesWithMetrics(rawTrades, quoteMap, fxMap);
  const kpis = computePortfolioKPIs(trades);
  const securities = getAllSecurities(userId);
  const forexPairs = getAllForexPairs(userId);
  return { trades, kpis, securities, forexPairs };
}

export async function POST(request: Request) {
  const auth = await requireUser();
  if (auth.error) return auth.error;

  try {
    const body = (await request.json()) as {
      mode?: "preview" | "apply";
      fileContent?: string;
      xmlContent?: string;
      fileName?: string;
      brokerHint?: "IBKR" | "DEGIRO" | "AUTO";
      adjustCashBalance?: boolean;
      syncNewSecurityQuotes?: boolean;
      items?: IbkrApprovedImportItem[];
    };

    if (body.mode === "preview") {
      const rawContent =
        typeof body.fileContent === "string"
          ? body.fileContent
          : typeof body.xmlContent === "string"
            ? body.xmlContent
            : "";

      if (!rawContent.trim()) {
        return NextResponse.json(
          { error: "Please provide an IBKR XML or DEGIRO CSV export file." },
          { status: 400 }
        );
      }
      if (rawContent.length > MAX_XML_BYTES) {
        return NextResponse.json(
          { error: "Import file exceeds the 15 MB limit." },
          { status: 400 }
        );
      }

      const fileNameLower = (body.fileName || "").trim().toLowerCase();
      const trimmedStart = rawContent.replace(/^\uFEFF/, "").trimStart();
      const broker: BrokerSource =
        body.brokerHint === "DEGIRO"
          ? "DEGIRO"
          : body.brokerHint === "IBKR"
            ? "IBKR"
            : fileNameLower.endsWith(".csv") || !trimmedStart.startsWith("<")
              ? "DEGIRO"
              : "IBKR";

      const existingTrades = getAllTrades(auth.user.id);
      const existingSecurities = getAllSecurities(auth.user.id);

      let parsed;
      const unresolvedIsins = new Set<string>();

      if (broker === "DEGIRO") {
        parsed = parseDegiroTransactionsCsv(rawContent);
        if (parsed.counts.stkExecutions === 0) {
          return NextResponse.json(
            {
              error:
                "No valid trade rows were found in this DEGIRO CSV export.",
            },
            { status: 400 }
          );
        }

        // Resolve ISIN -> Yahoo ticker (existing securities first, then Yahoo search)
        const secByIsin = new Map<string, string>();
        for (const sec of existingSecurities) {
          if (sec.isin) {
            secByIsin.set(sec.isin.trim().toUpperCase(), sec.ticker);
          }
        }

        const isinLookupTargets = new Map<
          string,
          {
            referenceExchange: string;
            currency: string;
            productName: string;
          }
        >();

        for (const exec of parsed.executions) {
          const isinKey = exec.isin?.trim().toUpperCase();
          if (!isinKey) continue;
          if (secByIsin.has(isinKey)) {
            exec.resolvedTicker = secByIsin.get(isinKey)!;
          } else if (!isinLookupTargets.has(isinKey)) {
            isinLookupTargets.set(isinKey, {
              referenceExchange: exec.listingExchange,
              currency: exec.currency,
              productName: exec.description,
            });
          }
        }

        if (isinLookupTargets.size > 0) {
          const resolvedEntries = await Promise.all(
            Array.from(isinLookupTargets.entries()).map(
              async ([isinKey, meta]) => {
                const hit = await resolveYahooTickerByIsin(isinKey, {
                  referenceExchange: meta.referenceExchange,
                  currency: meta.currency,
                  productName: meta.productName,
                });
                return [isinKey, hit?.ticker ?? null] as const;
              }
            )
          );

          const yahooMap = new Map<string, string>();
          for (const [isinKey, ticker] of resolvedEntries) {
            if (ticker) {
              yahooMap.set(isinKey, ticker);
            } else {
              unresolvedIsins.add(isinKey);
            }
          }

          for (const exec of parsed.executions) {
            const isinKey = exec.isin?.trim().toUpperCase();
            if (isinKey && yahooMap.has(isinKey)) {
              exec.resolvedTicker = yahooMap.get(isinKey)!;
            }
          }
        }
      } else {
        parsed = parseIbkrFlexXml(rawContent);
        if (parsed.counts.stkExecutions === 0) {
          return NextResponse.json(
            {
              error: `No stock or ETF executions were found in this IBKR Flex Query (${parsed.counts.ignoredCashRows} FX/Cash rows and ${parsed.counts.ignoredOtherAssetRows} other asset rows ignored).`,
            },
            { status: 400 }
          );
        }
      }

      const orders = aggregateIbkrOrders(parsed.executions);
      const rawCandidates = reconstructIbkrCandidates(orders, broker);
      const candidates = reconcileIbkrCandidates(
        rawCandidates,
        existingTrades,
        existingSecurities
      ).map((cand) => ({
        ...cand,
        tickerNeedsReview:
          broker === "DEGIRO" &&
          cand.existingSecurityId === null &&
          (!cand.isin || unresolvedIsins.has(cand.isin.trim().toUpperCase())),
      }));
      const summary = buildIbkrSummary(parsed, orders, candidates);

      const openTrades = existingTrades
        .filter((t) => !t.endDate)
        .map((t) => ({
          id: t.id,
          ticker: t.ticker,
          securityName: t.securityName || t.ticker,
          startDate: t.startDate,
          shares: t.shares,
          buyPrice: t.buyPrice,
          initialStopLoss: t.initialStopLoss,
          currency: t.currency,
          entryFxRateToEur: t.entryFxRateToEur,
        }));

      return NextResponse.json({
        mode: "preview",
        broker,
        statement: parsed.statement,
        summary,
        candidates,
        openTrades,
      });
    }

    if (body.mode === "apply") {
      const items = body.items;
      if (!Array.isArray(items) || items.length === 0) {
        return NextResponse.json(
          { error: "Select at least one trade to import." },
          { status: 400 }
        );
      }

      for (const item of items) {
        const tickerLabel = item.ticker || "Unknown";
        if (!item.ticker || !item.ticker.trim()) {
          return NextResponse.json(
            { error: "Every selected trade must have a valid ticker symbol." },
            { status: 400 }
          );
        }
        if (!Number.isFinite(item.shares) || item.shares <= 0) {
          return NextResponse.json(
            { error: `Invalid share quantity for ${tickerLabel}.` },
            { status: 400 }
          );
        }

        if (
          item.action === "NEW_OPEN" ||
          item.action === "CLOSED_ROUND_TRIP" ||
          item.action === "STANDALONE_EXIT"
        ) {
          if (!item.startDate || !DATE_RE.test(item.startDate)) {
            return NextResponse.json(
              {
                error: `${tickerLabel} requires a valid Start Date (YYYY-MM-DD).`,
              },
              { status: 400 }
            );
          }
          if (item.buyPrice === null || !Number.isFinite(item.buyPrice) || item.buyPrice <= 0) {
            return NextResponse.json(
              { error: `${tickerLabel} requires a positive Buy Price.` },
              { status: 400 }
            );
          }
          if (
            item.initialStopLoss === null ||
            !Number.isFinite(item.initialStopLoss) ||
            item.initialStopLoss <= 0 ||
            item.initialStopLoss >= item.buyPrice
          ) {
            return NextResponse.json(
              {
                error: `${tickerLabel} requires an Initial Stop Loss above 0 and below its Buy Price (${item.buyPrice}).`,
              },
              { status: 400 }
            );
          }
          if (item.action !== "NEW_OPEN") {
            if (!item.endDate || !DATE_RE.test(item.endDate)) {
              return NextResponse.json(
                { error: `${tickerLabel} requires a valid End Date.` },
                { status: 400 }
              );
            }
            if (
              item.sellPrice === null ||
              !Number.isFinite(item.sellPrice) ||
              item.sellPrice <= 0
            ) {
              return NextResponse.json(
                { error: `${tickerLabel} requires a positive Sell Price.` },
                { status: 400 }
              );
            }
          }
        } else if (
          item.action === "CLOSE_EXISTING" ||
          item.action === "TRIM_EXISTING"
        ) {
          if (!item.matchedOpenTradeId) {
            return NextResponse.json(
              {
                error: `${tickerLabel} must be linked to an existing open trade.`,
              },
              { status: 400 }
            );
          }
          if (!item.endDate || !DATE_RE.test(item.endDate)) {
            return NextResponse.json(
              { error: `${tickerLabel} requires a valid Exit Date.` },
              { status: 400 }
            );
          }
          if (
            item.sellPrice === null ||
            !Number.isFinite(item.sellPrice) ||
            item.sellPrice <= 0
          ) {
            return NextResponse.json(
              { error: `${tickerLabel} requires a positive Sell Price.` },
              { status: 400 }
            );
          }
        } else {
          return NextResponse.json(
            { error: `Unsupported import action for ${tickerLabel}.` },
            { status: 400 }
          );
        }
      }

      const txResult = applyIbkrImportTransaction(auth.user.id, {
        adjustCashBalance: Boolean(body.adjustCashBalance),
        items,
      });

      let syncedSecuritiesCount = 0;
      const quoteSyncWarnings: Array<{ ticker: string; error: string }> = [];
      if (
        body.syncNewSecurityQuotes !== false &&
        txResult.newlyCreatedSecurityIds.length > 0
      ) {
        for (const secId of txResult.newlyCreatedSecurityIds) {
          const sec = getSecurityById(secId, auth.user.id);
          if (!sec || sec.quoteProvider !== "YAHOO") continue;
          try {
            const quote = await fetchYahooQuote(sec.ticker, true);
            updateSecurityById(
              sec.id,
              {
                latestPrice: quote.regularMarketPrice,
                previousClose: quote.previousClose,
                name:
                  !sec.name || sec.name === sec.ticker
                    ? quote.longName || quote.shortName || sec.name
                    : sec.name,
                gicsSector:
                  (!sec.gicsSector || sec.gicsSector === "Uncategorized") &&
                  quote.sector
                    ? quote.sector
                    : sec.gicsSector,
                lastQuoteAt: new Date().toISOString(),
                quoteStatus: "OK",
                quoteError: null,
              },
              auth.user.id
            );
            syncedSecuritiesCount++;
          } catch (err) {
            const msg =
              err instanceof Error
                ? err.message
                : "Yahoo Finance quote lookup failed";
            updateSecurityById(
              sec.id,
              {
                quoteStatus: "ERROR",
                quoteError: msg,
              },
              auth.user.id
            );
            quoteSyncWarnings.push({ ticker: sec.ticker, error: msg });
          }
        }
      }

      const updatedUser = toPublicUser(getUserById(auth.user.id)!);

      return NextResponse.json({
        mode: "apply",
        importedCount: txResult.importedCount,
        closedCount: txResult.closedCount,
        trimmedCount: txResult.trimmedCount,
        createdSecuritiesCount: txResult.newlyCreatedSecurityIds.length,
        syncedSecuritiesCount,
        quoteSyncWarnings,
        cashDeltaEur: txResult.cashDeltaEur,
        user: updatedUser,
        ...buildFullPayload(auth.user.id),
      });
    }

    return NextResponse.json(
      { error: "Invalid mode. Expected 'preview' or 'apply'." },
      { status: 400 }
    );
  } catch (err) {
    console.error("POST /api/trades/import-ibkr error:", err);
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to process IBKR import",
      },
      { status: 400 }
    );
  }
}
