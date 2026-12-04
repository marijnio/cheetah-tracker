import type { SecurityRecord, TradeRecord } from "./db/schema";
import { mapIbkrToYahooTicker } from "./ticker-mapper";

export type BrokerSource = "IBKR" | "DEGIRO";

export interface IbkrStatementMeta {
  broker?: BrokerSource;
  queryName: string;
  accountId: string;
  fromDate: string | null;
  toDate: string | null;
  whenGenerated: string | null;
}

export interface IbkrRawExecution {
  accountId: string;
  symbol: string;
  description: string;
  isin: string | null;
  conid: string | null;
  listingExchange: string;
  subCategory: string;
  currency: string;
  fxRateToBase: number;
  tradeDate: string; // YYYY-MM-DD
  dateTime: string; // sortable YYYYMMDD;HHMMSS or YYYY-MM-DD
  buySell: "BUY" | "SELL";
  openCloseIndicator: string;
  quantity: number; // positive magnitude
  tradePrice: number;
  tradeMoney: number; // positive magnitude
  ibCommission: number; // positive magnitude
  ibCommissionCurrency: string;
  taxes: number; // positive magnitude
  cost: number; // positive magnitude
  fifoPnlRealized: number;
  tradeID: string;
  ibOrderID: string;
  levelOfDetail: string;
  resolvedTicker: string;
}

export interface IbkrAggregatedOrder {
  orderKey: string;
  securityKey: string;
  ibkrSymbol: string;
  listingExchange: string;
  resolvedTicker: string;
  description: string;
  isin: string | null;
  conid: string | null;
  subCategory: string;
  currency: string;
  tradeDate: string; // YYYY-MM-DD
  sortKey: string;
  buySell: "BUY" | "SELL";
  shares: number;
  rawAvgPrice: number;
  netAvgPrice: number;
  totalCommission: number;
  commissionCurrency: string;
  fxRateToEur: number;
  costBasisTotal: number;
  fifoPnlRealized: number;
  orderIds: string[];
  fillCount: number;
}

export type IbkrCandidateKind =
  | "NEW_OPEN"
  | "CLOSED_ROUND_TRIP"
  | "CLOSE_EXISTING"
  | "TRIM_EXISTING"
  | "UNMATCHED_EXIT";

export interface IbkrMatchedOpenTradeSummary {
  id: number;
  ticker: string;
  startDate: string;
  shares: number;
  buyPrice: number;
  initialStopLoss: number;
  entryFxRateToEur: number;
}

export interface IbkrImportCandidate {
  broker?: BrokerSource;
  tickerNeedsReview?: boolean;
  candidateId: string;
  kind: IbkrCandidateKind;
  ibkrRef: string;
  orderIds: string[];
  fillCount: number;

  // Security info
  ibkrSymbol: string;
  listingExchange: string;
  resolvedTicker: string;
  description: string;
  isin: string | null;
  conid: string | null;
  subCategory: string;
  currency: string;
  existingSecurityId: number | null;
  existingSecurityTicker: string | null;
  existingGicsSector: string | null;

  // Trade fields
  startDate: string | null;
  endDate: string | null;
  shares: number;
  rawBuyPrice: number | null;
  netBuyPrice: number | null;
  rawSellPrice: number | null;
  netSellPrice: number | null;
  inferredBuyPrice: number | null;
  entryCommission: number;
  exitCommission: number;
  commissionCurrency: string;
  entryFxRateToEur: number;
  exitFxRateToEur: number;
  positionGroupKey: string | null;
  ibkrRealizedPnl: number | null;

  // Existing open trade match (for CLOSE_EXISTING / TRIM_EXISTING)
  matchedOpenTradeId: number | null;
  matchedOpenTradeSummary: IbkrMatchedOpenTradeSummary | null;

  // Duplicate detection
  duplicateStatus: "NONE" | "POSSIBLE" | "EXACT";
  duplicateTradeId: number | null;
  duplicateReason: string | null;
}

export interface IbkrParseSummary {
  totalTradeNodes: number;
  stkExecutions: number;
  ignoredCashRows: number;
  ignoredOtherAssetRows: number;
  ignoredSummaryRows: number;
  aggregatedOrderCount: number;
  candidateCounts: {
    total: number;
    newOpen: number;
    closedRoundTrip: number;
    closeExisting: number;
    trimExisting: number;
    unmatchedExit: number;
    exactDuplicates: number;
    possibleDuplicates: number;
  };
}

export interface ParsedIbkrXmlOutput {
  statement: IbkrStatementMeta;
  executions: IbkrRawExecution[];
  counts: {
    totalTradeNodes: number;
    stkExecutions: number;
    ignoredCashRows: number;
    ignoredOtherAssetRows: number;
    ignoredSummaryRows: number;
  };
}

const EPSILON = 1e-6;

function unescapeXml(value: string): string {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function parseAttributes(attrString: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  for (const match of attrString.matchAll(/([A-Za-z0-9_:-]+)\s*=\s*"([^"]*)"/g)) {
    attrs[match[1]] = unescapeXml(match[2]);
  }
  return attrs;
}

function formatIbkrDate(raw: string | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.trim();
  if (!cleaned) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(cleaned)) return cleaned;
  const datePart = cleaned.split(";")[0]?.trim() || cleaned;
  if (/^\d{8}$/.test(datePart)) {
    return `${datePart.slice(0, 4)}-${datePart.slice(4, 6)}-${datePart.slice(6, 8)}`;
  }
  return null;
}

function formatIbkrTimestamp(raw: string | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.trim();
  if (!cleaned) return null;
  const [d, t] = cleaned.split(";");
  const formattedDate = formatIbkrDate(d);
  if (!formattedDate) return cleaned;
  if (t && /^\d{6}$/.test(t.trim())) {
    const tt = t.trim();
    return `${formattedDate} ${tt.slice(0, 2)}:${tt.slice(2, 4)}:${tt.slice(4, 6)}`;
  }
  return formattedDate;
}

function toFiniteNumber(raw: string | undefined, fallback = 0): number {
  if (!raw) return fallback;
  const n = Number(raw.trim());
  return Number.isFinite(n) ? n : fallback;
}

function roundQty(val: number): number {
  return Number(val.toFixed(6));
}

function roundPrice(val: number): number {
  return Number(val.toFixed(6));
}

function getSecurityKey(exec: {
  conid: string | null;
  isin: string | null;
  resolvedTicker: string;
}): string {
  return exec.conid || exec.isin || exec.resolvedTicker;
}

function formatCurrencyValue(amount: number, ccy: string): string {
  const upper = ccy.toUpperCase();
  const sym =
    upper === "EUR"
      ? "€"
      : upper === "USD"
        ? "$"
        : upper === "GBP"
          ? "£"
          : upper === "CAD"
            ? "CA$"
            : `${upper} `;
  return `${sym}${amount.toFixed(2)}`;
}

/**
 * Produces a consistent note string recording IBKR commissions and import metadata.
 */
export function formatIbkrCommissionNote(
  entryComm: number,
  exitComm: number,
  commissionCurrency: string,
  includeCommissionsInPrice: boolean,
  broker: BrokerSource = "IBKR"
): string {
  const ccy = (commissionCurrency || "USD").toUpperCase();
  const parts: string[] = [];
  if (entryComm > 0.0001) {
    parts.push(`${formatCurrencyValue(entryComm, ccy)} entry`);
  }
  if (exitComm > 0.0001) {
    parts.push(`${formatCurrencyValue(exitComm, ccy)} exit`);
  }
  const label = broker === "DEGIRO" ? "DEGIRO Import" : "IBKR Import";
  const feeWord = broker === "DEGIRO" ? "Fees" : "Comm";
  if (parts.length === 0) {
    return label;
  }
  const suffix = includeCommissionsInPrice ? " (included in price)" : "";
  return `${label} • ${feeWord}: ${parts.join(", ")}${suffix}`;
}

/**
 * Parses an IBKR Activity Flex Query XML document and filters down to STK executions.
 */
export function parseIbkrFlexXml(xmlText: string): ParsedIbkrXmlOutput {
  const trimmed = xmlText.trim();
  if (!trimmed) {
    throw new Error("The XML file is empty.");
  }

  if (/<CheetahPortfolio[\s>]/i.test(trimmed)) {
    throw new Error(
      "This is a Cheetah Tracker portfolio backup XML, not an IBKR Flex Query export. Use Settings → Import Portfolio (XML) to restore a backup."
    );
  }

  const flexQueryMatch = trimmed.match(/<FlexQueryResponse\b([^>]*)>/i);
  const flexStmtMatch = trimmed.match(/<FlexStatement\b([^>]*)>/i);

  if (!flexQueryMatch && !flexStmtMatch) {
    throw new Error(
      "Unrecognized XML format. Expected an IBKR Activity Flex Query XML (<FlexQueryResponse> / <FlexStatement>)."
    );
  }

  const queryAttrs = flexQueryMatch ? parseAttributes(flexQueryMatch[1]) : {};
  const stmtAttrs = flexStmtMatch ? parseAttributes(flexStmtMatch[1]) : {};

  const statement: IbkrStatementMeta = {
    broker: "IBKR",
    queryName: queryAttrs.queryName || "IBKR Flex Query",
    accountId: stmtAttrs.accountId || "",
    fromDate: formatIbkrDate(stmtAttrs.fromDate),
    toDate: formatIbkrDate(stmtAttrs.toDate),
    whenGenerated: formatIbkrTimestamp(stmtAttrs.whenGenerated),
  };

  let totalTradeNodes = 0;
  let ignoredCashRows = 0;
  let ignoredOtherAssetRows = 0;
  let ignoredSummaryRows = 0;

  const rawRows: IbkrRawExecution[] = [];

  for (const match of trimmed.matchAll(/<Trade\b([\s\S]*?)\/?>/g)) {
    totalTradeNodes++;
    const attrs = parseAttributes(match[1]);

    const levelOfDetail = (attrs.levelOfDetail || "").trim().toUpperCase();
    if (
      levelOfDetail &&
      levelOfDetail !== "EXECUTION" &&
      levelOfDetail !== "ORDER"
    ) {
      ignoredSummaryRows++;
      continue;
    }

    const assetCategory = (attrs.assetCategory || "").trim().toUpperCase();
    if (assetCategory === "CASH") {
      ignoredCashRows++;
      continue;
    }
    if (assetCategory !== "STK") {
      ignoredOtherAssetRows++;
      continue;
    }

    const signedQty = toFiniteNumber(attrs.quantity, 0);
    const tradePrice = toFiniteNumber(attrs.tradePrice, 0);
    if (Math.abs(signedQty) <= EPSILON || tradePrice <= 0) {
      ignoredSummaryRows++;
      continue;
    }

    const symbol = (attrs.symbol || "").trim();
    if (!symbol) {
      ignoredSummaryRows++;
      continue;
    }

    const rawBuySell = (attrs.buySell || "").trim().toUpperCase();
    const buySell: "BUY" | "SELL" =
      rawBuySell === "SELL" || signedQty < 0 ? "SELL" : "BUY";

    const listingExchange = (
      attrs.listingExchange ||
      attrs.exchange ||
      ""
    ).trim();
    const currency = (attrs.currency || "USD").trim().toUpperCase();
    const mapped = mapIbkrToYahooTicker(symbol, listingExchange, currency);

    const tradeDate =
      formatIbkrDate(attrs.tradeDate) ||
      formatIbkrDate(attrs.dateTime) ||
      formatIbkrDate(attrs.reportDate);
    if (!tradeDate) {
      ignoredSummaryRows++;
      continue;
    }

    const fxRaw = toFiniteNumber(attrs.fxRateToBase, 1);
    const fxRateToBase =
      currency === "EUR" ? 1.0 : fxRaw > 0 ? fxRaw : 1.0;

    const absQty = Math.abs(signedQty);
    const tradeMoneyAbs = Math.abs(
      toFiniteNumber(attrs.tradeMoney, absQty * tradePrice)
    );

    rawRows.push({
      accountId: attrs.accountId || statement.accountId,
      symbol,
      description: (attrs.description || "").trim() || mapped.yahooTicker,
      isin: (attrs.isin || attrs.securityID || "").trim() || null,
      conid: (attrs.conid || "").trim() || null,
      listingExchange,
      subCategory: (attrs.subCategory || "COMMON").trim().toUpperCase(),
      currency,
      fxRateToBase,
      tradeDate,
      dateTime: (attrs.dateTime || `${tradeDate.replace(/-/g, "")};000000`).trim(),
      buySell,
      openCloseIndicator: (attrs.openCloseIndicator || "").trim().toUpperCase(),
      quantity: absQty,
      tradePrice,
      tradeMoney: tradeMoneyAbs > 0 ? tradeMoneyAbs : absQty * tradePrice,
      ibCommission: Math.abs(toFiniteNumber(attrs.ibCommission, 0)),
      ibCommissionCurrency: (attrs.ibCommissionCurrency || currency)
        .trim()
        .toUpperCase(),
      taxes: Math.abs(toFiniteNumber(attrs.taxes, 0)),
      cost: Math.abs(toFiniteNumber(attrs.cost, 0)),
      fifoPnlRealized: toFiniteNumber(attrs.fifoPnlRealized, 0),
      tradeID: (attrs.tradeID || "").trim(),
      ibOrderID: (attrs.ibOrderID || "").trim(),
      levelOfDetail: levelOfDetail || "EXECUTION",
      resolvedTicker: (mapped.yahooTicker || mapped.rawTicker).toUpperCase(),
    });
  }

  // If both EXECUTION and ORDER rows exist for the same ibOrderID, keep EXECUTION rows only.
  const orderIdsWithExecutions = new Set<string>();
  for (const row of rawRows) {
    if (row.levelOfDetail === "EXECUTION" && row.ibOrderID) {
      orderIdsWithExecutions.add(row.ibOrderID);
    }
  }

  const executions = rawRows.filter((row) => {
    if (
      row.levelOfDetail === "ORDER" &&
      row.ibOrderID &&
      orderIdsWithExecutions.has(row.ibOrderID)
    ) {
      ignoredSummaryRows++;
      return false;
    }
    return true;
  });

  return {
    statement,
    executions,
    counts: {
      totalTradeNodes,
      stkExecutions: executions.length,
      ignoredCashRows,
      ignoredOtherAssetRows,
      ignoredSummaryRows,
    },
  };
}

/**
 * Stage 1: Aggregates partial fills by ibOrderID and merges consecutive same-day, same-side orders.
 */
export function aggregateIbkrOrders(
  executions: IbkrRawExecution[]
): IbkrAggregatedOrder[] {
  const orderBuckets = new Map<string, IbkrRawExecution[]>();

  for (let i = 0; i < executions.length; i++) {
    const exec = executions[i];
    const secKey = getSecurityKey(exec);
    const orderToken = exec.ibOrderID || exec.tradeID || `row-${i}`;
    const key = `${secKey}|${orderToken}|${exec.buySell}`;
    const bucket = orderBuckets.get(key);
    if (bucket) {
      bucket.push(exec);
    } else {
      orderBuckets.set(key, [exec]);
    }
  }

  const aggregated: IbkrAggregatedOrder[] = [];

  for (const [orderKey, fills] of orderBuckets.entries()) {
    const first = fills[0];
    const secKey = getSecurityKey(first);
    let shares = 0;
    let tradeValue = 0;
    let totalCommission = 0;
    let totalTaxes = 0;
    let costBasisTotal = 0;
    let fifoPnlRealized = 0;
    let earliestSortKey = first.dateTime;

    const orderIdsSet = new Set<string>();

    for (const fill of fills) {
      shares += fill.quantity;
      tradeValue += fill.quantity * fill.tradePrice;
      totalCommission += fill.ibCommission;
      totalTaxes += fill.taxes;
      costBasisTotal += fill.cost;
      fifoPnlRealized += fill.fifoPnlRealized;
      if (fill.dateTime < earliestSortKey) {
        earliestSortKey = fill.dateTime;
      }
      const oid = fill.ibOrderID || fill.tradeID;
      if (oid) orderIdsSet.add(oid);
    }

    if (shares <= EPSILON) continue;

    const rawAvgPrice = tradeValue / shares;
    const fxRateToEur = first.currency === "EUR" ? 1.0 : first.fxRateToBase;
    let localCurrencyComm = 0;
    if (first.ibCommissionCurrency === first.currency) {
      localCurrencyComm = totalCommission;
    } else if (
      first.ibCommissionCurrency === "EUR" &&
      first.currency !== "EUR" &&
      fxRateToEur > 0
    ) {
      localCurrencyComm = totalCommission / fxRateToEur;
    }
    const feeAdjust = localCurrencyComm + totalTaxes;
    const netAvgPrice =
      first.buySell === "BUY"
        ? (tradeValue + feeAdjust) / shares
        : Math.max(0, (tradeValue - feeAdjust) / shares);

    aggregated.push({
      orderKey,
      securityKey: secKey,
      ibkrSymbol: first.symbol,
      listingExchange: first.listingExchange,
      resolvedTicker: first.resolvedTicker,
      description: first.description,
      isin: first.isin,
      conid: first.conid,
      subCategory: first.subCategory,
      currency: first.currency,
      tradeDate: first.tradeDate,
      sortKey: earliestSortKey,
      buySell: first.buySell,
      shares: roundQty(shares),
      rawAvgPrice: roundPrice(rawAvgPrice),
      netAvgPrice: roundPrice(netAvgPrice),
      totalCommission: Number(totalCommission.toFixed(6)),
      commissionCurrency: first.ibCommissionCurrency,
      fxRateToEur: first.currency === "EUR" ? 1.0 : first.fxRateToBase,
      costBasisTotal: Number(costBasisTotal.toFixed(6)),
      fifoPnlRealized: Number(fifoPnlRealized.toFixed(6)),
      orderIds: Array.from(orderIdsSet),
      fillCount: fills.length,
    });
  }

  // Sort chronologically per security
  aggregated.sort((a, b) => {
    const secCmp = a.securityKey.localeCompare(b.securityKey);
    if (secCmp !== 0) return secCmp;
    const dtCmp = a.sortKey.localeCompare(b.sortKey);
    if (dtCmp !== 0) return dtCmp;
    if (a.buySell !== b.buySell) return a.buySell === "BUY" ? -1 : 1;
    return (a.orderIds[0] || "").localeCompare(b.orderIds[0] || "");
  });

  // Merge consecutive same-day, same-side orders on the same security
  const merged: IbkrAggregatedOrder[] = [];
  for (const order of aggregated) {
    const prev = merged[merged.length - 1];
    if (
      prev &&
      prev.securityKey === order.securityKey &&
      prev.tradeDate === order.tradeDate &&
      prev.buySell === order.buySell
    ) {
      const totalShares = prev.shares + order.shares;
      const rawTotal =
        prev.rawAvgPrice * prev.shares + order.rawAvgPrice * order.shares;
      const netTotal =
        prev.netAvgPrice * prev.shares + order.netAvgPrice * order.shares;

      prev.shares = roundQty(totalShares);
      prev.rawAvgPrice = roundPrice(rawTotal / totalShares);
      prev.netAvgPrice = roundPrice(netTotal / totalShares);
      if (prev.commissionCurrency === order.commissionCurrency) {
        prev.totalCommission = Number(
          (prev.totalCommission + order.totalCommission).toFixed(6)
        );
      }
      prev.costBasisTotal = Number(
        (prev.costBasisTotal + order.costBasisTotal).toFixed(6)
      );
      prev.fifoPnlRealized = Number(
        (prev.fifoPnlRealized + order.fifoPnlRealized).toFixed(6)
      );
      prev.fillCount += order.fillCount;
      for (const oid of order.orderIds) {
        if (!prev.orderIds.includes(oid)) {
          prev.orderIds.push(oid);
        }
      }
      prev.orderKey = `${prev.securityKey}|${prev.orderIds.join("+")}|${prev.buySell}`;
    } else {
      merged.push({ ...order, orderIds: [...order.orderIds] });
    }
  }

  return merged;
}

interface OpenBuyLot {
  securityKey: string;
  ibkrSymbol: string;
  listingExchange: string;
  resolvedTicker: string;
  description: string;
  isin: string | null;
  conid: string | null;
  subCategory: string;
  currency: string;
  startDate: string;
  origShares: number;
  remainingShares: number;
  rawBuyPrice: number;
  netBuyPrice: number;
  commission: number;
  commissionCurrency: string;
  fxRateToEur: number;
  orderIds: string[];
  fillCount: number;
  groupKey: string | null;
}

/**
 * Stage 2: Reconstructs chronological FIFO round-trips, partial trims, open positions, and exit-only sells.
 */
export function reconstructIbkrCandidates(
  orders: IbkrAggregatedOrder[],
  broker: BrokerSource = "IBKR"
): IbkrImportCandidate[] {
  const refPrefix = broker === "DEGIRO" ? "degiro:v1" : "ibkr:v1";
  const grpPrefix = broker === "DEGIRO" ? "degiro-grp" : "ibkr-grp";
  const bySecurity = new Map<string, IbkrAggregatedOrder[]>();
  for (const order of orders) {
    const list = bySecurity.get(order.securityKey);
    if (list) {
      list.push(order);
    } else {
      bySecurity.set(order.securityKey, [order]);
    }
  }

  const candidates: IbkrImportCandidate[] = [];

  for (const [securityKey, secOrders] of bySecurity.entries()) {
    const fifoLots: OpenBuyLot[] = [];
    let closedSliceCounter = 0;

    for (const order of secOrders) {
      if (order.buySell === "BUY") {
        fifoLots.push({
          securityKey,
          ibkrSymbol: order.ibkrSymbol,
          listingExchange: order.listingExchange,
          resolvedTicker: order.resolvedTicker,
          description: order.description,
          isin: order.isin,
          conid: order.conid,
          subCategory: order.subCategory,
          currency: order.currency,
          startDate: order.tradeDate,
          origShares: order.shares,
          remainingShares: order.shares,
          rawBuyPrice: order.rawAvgPrice,
          netBuyPrice: order.netAvgPrice,
          commission: order.totalCommission,
          commissionCurrency: order.commissionCurrency,
          fxRateToEur: order.fxRateToEur,
          orderIds: [...order.orderIds],
          fillCount: order.fillCount,
          groupKey: null,
        });
        continue;
      }

      // SELL: match against FIFO open buy lots
      let sellRemaining = order.shares;

      while (sellRemaining > EPSILON && fifoLots.length > 0) {
        const lot = fifoLots[0];
        const matchedQty = roundQty(Math.min(lot.remainingShares, sellRemaining));

        // If this sell only partially consumes the original buy lot (or the lot was already split),
        // assign a shared positionGroupKey so trimmed slices stay linked.
        if (matchedQty < lot.origShares - EPSILON || lot.groupKey !== null) {
          if (!lot.groupKey) {
            lot.groupKey = `${grpPrefix}-${securityKey}-${lot.orderIds[0] || "lot"}`;
          }
        }

        const entryComm = Number(
          ((lot.commission * matchedQty) / lot.origShares).toFixed(4)
        );
        const exitComm = Number(
          ((order.totalCommission * matchedQty) / order.shares).toFixed(4)
        );
        const combinedOrderIds = Array.from(
          new Set([...lot.orderIds, ...order.orderIds])
        );
        const sliceIdx = closedSliceCounter++;
        const ibkrRef = `${refPrefix}:${securityKey}:${lot.orderIds.join("+")}->${order.orderIds.join("+")}#${sliceIdx}`;

        const rawProfitLocal =
          (order.rawAvgPrice - lot.rawBuyPrice) * matchedQty;

        candidates.push({
          broker,
          candidateId: ibkrRef,
          kind: "CLOSED_ROUND_TRIP",
          ibkrRef,
          orderIds: combinedOrderIds,
          fillCount: lot.fillCount + order.fillCount,
          ibkrSymbol: order.ibkrSymbol,
          listingExchange: order.listingExchange,
          resolvedTicker: order.resolvedTicker,
          description: order.description,
          isin: order.isin,
          conid: order.conid,
          subCategory: order.subCategory,
          currency: order.currency,
          existingSecurityId: null,
          existingSecurityTicker: null,
          existingGicsSector: null,
          startDate: lot.startDate,
          endDate: order.tradeDate,
          shares: matchedQty,
          rawBuyPrice: lot.rawBuyPrice,
          netBuyPrice: lot.netBuyPrice,
          rawSellPrice: order.rawAvgPrice,
          netSellPrice: order.netAvgPrice,
          inferredBuyPrice: null,
          entryCommission: entryComm,
          exitCommission: exitComm,
          commissionCurrency: order.commissionCurrency || lot.commissionCurrency,
          entryFxRateToEur: lot.fxRateToEur,
          exitFxRateToEur: order.fxRateToEur,
          positionGroupKey: lot.groupKey,
          ibkrRealizedPnl: Number(rawProfitLocal.toFixed(2)),
          matchedOpenTradeId: null,
          matchedOpenTradeSummary: null,
          duplicateStatus: "NONE",
          duplicateTradeId: null,
          duplicateReason: null,
        });

        lot.remainingShares = roundQty(lot.remainingShares - matchedQty);
        sellRemaining = roundQty(sellRemaining - matchedQty);

        if (lot.remainingShares <= EPSILON) {
          fifoLots.shift();
        }
      }

      // Any remaining sell shares were opened before the XML window
      if (sellRemaining > EPSILON) {
        const ratio = sellRemaining / order.shares;
        const proratedCost = order.costBasisTotal * ratio;
        const proratedExitComm = Number(
          (order.totalCommission * ratio).toFixed(4)
        );
        const proratedRealized = Number(
          (order.fifoPnlRealized * ratio).toFixed(2)
        );
        const inferredBuyPrice =
          proratedCost > 0 ? roundPrice(proratedCost / sellRemaining) : null;
        const sliceIdx = closedSliceCounter++;
        const ibkrRef = `${refPrefix}:${securityKey}:exit->${order.orderIds.join("+")}#${sliceIdx}`;

        candidates.push({
          broker,
          candidateId: ibkrRef,
          kind: "UNMATCHED_EXIT",
          ibkrRef,
          orderIds: [...order.orderIds],
          fillCount: order.fillCount,
          ibkrSymbol: order.ibkrSymbol,
          listingExchange: order.listingExchange,
          resolvedTicker: order.resolvedTicker,
          description: order.description,
          isin: order.isin,
          conid: order.conid,
          subCategory: order.subCategory,
          currency: order.currency,
          existingSecurityId: null,
          existingSecurityTicker: null,
          existingGicsSector: null,
          startDate: null,
          endDate: order.tradeDate,
          shares: sellRemaining,
          rawBuyPrice: inferredBuyPrice,
          netBuyPrice: inferredBuyPrice,
          rawSellPrice: order.rawAvgPrice,
          netSellPrice: order.netAvgPrice,
          inferredBuyPrice,
          entryCommission: 0,
          exitCommission: proratedExitComm,
          commissionCurrency: order.commissionCurrency,
          entryFxRateToEur: order.fxRateToEur,
          exitFxRateToEur: order.fxRateToEur,
          positionGroupKey: null,
          ibkrRealizedPnl:
            order.fifoPnlRealized !== 0 ? proratedRealized : null,
          matchedOpenTradeId: null,
          matchedOpenTradeSummary: null,
          duplicateStatus: "NONE",
          duplicateTradeId: null,
          duplicateReason: null,
        });
      }
    }

    // Remaining open lots become NEW_OPEN candidates
    fifoLots.forEach((lot, idx) => {
      if (lot.remainingShares <= EPSILON) return;
      const entryComm = Number(
        ((lot.commission * lot.remainingShares) / lot.origShares).toFixed(4)
      );
      const ibkrRef = `${refPrefix}:${securityKey}:${lot.orderIds.join("+")}#open${idx}`;
      candidates.push({
        broker,
        candidateId: ibkrRef,
        kind: "NEW_OPEN",
        ibkrRef,
        orderIds: [...lot.orderIds],
        fillCount: lot.fillCount,
        ibkrSymbol: lot.ibkrSymbol,
        listingExchange: lot.listingExchange,
        resolvedTicker: lot.resolvedTicker,
        description: lot.description,
        isin: lot.isin,
        conid: lot.conid,
        subCategory: lot.subCategory,
        currency: lot.currency,
        existingSecurityId: null,
        existingSecurityTicker: null,
        existingGicsSector: null,
        startDate: lot.startDate,
        endDate: null,
        shares: lot.remainingShares,
        rawBuyPrice: lot.rawBuyPrice,
        netBuyPrice: lot.netBuyPrice,
        rawSellPrice: null,
        netSellPrice: null,
        inferredBuyPrice: null,
        entryCommission: entryComm,
        exitCommission: 0,
        commissionCurrency: lot.commissionCurrency,
        entryFxRateToEur: lot.fxRateToEur,
        exitFxRateToEur: lot.fxRateToEur,
        positionGroupKey: lot.groupKey,
        ibkrRealizedPnl: null,
        matchedOpenTradeId: null,
        matchedOpenTradeSummary: null,
        duplicateStatus: "NONE",
        duplicateTradeId: null,
        duplicateReason: null,
      });
    });
  }

  // Sort: NEW_OPEN first, then CLOSE/TRIM/UNMATCHED_EXIT, then CLOSED_ROUND_TRIP, newest date first
  const kindOrder: Record<IbkrCandidateKind, number> = {
    NEW_OPEN: 0,
    CLOSE_EXISTING: 1,
    TRIM_EXISTING: 2,
    UNMATCHED_EXIT: 3,
    CLOSED_ROUND_TRIP: 4,
  };
  candidates.sort((a, b) => {
    const kCmp = kindOrder[a.kind] - kindOrder[b.kind];
    if (kCmp !== 0) return kCmp;
    const aDate = a.endDate || a.startDate || "";
    const bDate = b.endDate || b.startDate || "";
    if (aDate !== bDate) return bDate.localeCompare(aDate);
    return a.resolvedTicker.localeCompare(b.resolvedTicker);
  });

  return candidates;
}

function approxEqual(a: number, b: number, relTolerance: number): boolean {
  if (a === b) return true;
  const denom = Math.max(Math.abs(a), Math.abs(b), 1e-9);
  return Math.abs(a - b) / denom <= relTolerance;
}

function extractRefSellToken(ibkrRef: string | null | undefined): string | null {
  if (!ibkrRef) return null;
  const arrowIdx = ibkrRef.indexOf("->");
  if (arrowIdx === -1) return null;
  const afterArrow = ibkrRef.slice(arrowIdx + 2);
  return afterArrow.split("#")[0] || null;
}

/**
 * Reconciles IBKR candidates against existing Cheetah Tracker securities, open trades, and duplicates.
 */
export function reconcileIbkrCandidates(
  candidates: IbkrImportCandidate[],
  existingTrades: TradeRecord[],
  existingSecurities: SecurityRecord[]
): IbkrImportCandidate[] {
  const secByIsin = new Map<string, SecurityRecord>();
  const secByTicker = new Map<string, SecurityRecord>();

  for (const sec of existingSecurities) {
    if (sec.isin) {
      secByIsin.set(sec.isin.trim().toUpperCase(), sec);
    }
    secByTicker.set(sec.ticker.trim().toUpperCase(), sec);
  }

  // Open trades sorted FIFO (oldest first) for matching exit-only sells
  const openTradesFifo = existingTrades
    .filter((t) => !t.endDate)
    .slice()
    .sort((a, b) => {
      const d = (a.startDate || "").localeCompare(b.startDate || "");
      return d !== 0 ? d : a.id - b.id;
    });

  const simulatedRemaining = new Map<number, number>();
  for (const t of openTradesFifo) {
    simulatedRemaining.set(t.id, t.shares);
  }

  // Index existing ibkrRefs for exact duplicate checks
  const exactRefToTrade = new Map<string, TradeRecord>();
  const sellTokenToTrade = new Map<string, TradeRecord>();
  for (const t of existingTrades) {
    if (t.ibkrRef) {
      exactRefToTrade.set(t.ibkrRef, t);
      const sellTok = extractRefSellToken(t.ibkrRef);
      if (sellTok) {
        sellTokenToTrade.set(`${t.ticker.toUpperCase()}|${sellTok}`, t);
      }
    }
  }

  // First pass: link securities
  const withSecurities = candidates.map((cand) => {
    const matchedSec =
      (cand.isin ? secByIsin.get(cand.isin.trim().toUpperCase()) : undefined) ||
      secByTicker.get(cand.resolvedTicker.trim().toUpperCase()) ||
      null;

    return {
      ...cand,
      resolvedTicker: matchedSec ? matchedSec.ticker : cand.resolvedTicker,
      existingSecurityId: matchedSec ? matchedSec.id : null,
      existingSecurityTicker: matchedSec ? matchedSec.ticker : null,
      existingGicsSector: matchedSec ? matchedSec.gicsSector : null,
    };
  });

  // Match UNMATCHED_EXITs chronologically (oldest exit first) against simulated open trade shares
  const exitIndicesChronological = withSecurities
    .map((c, idx) => ({ c, idx }))
    .filter(({ c }) => c.kind === "UNMATCHED_EXIT")
    .sort((a, b) =>
      (a.c.endDate || "").localeCompare(b.c.endDate || "")
    );

  for (const { c, idx } of exitIndicesChronological) {
    // Skip matching if this exit is already an EXACT duplicate in DB
    const sellToken = extractRefSellToken(c.ibkrRef);
    const alreadyExact =
      exactRefToTrade.has(c.ibkrRef) ||
      (sellToken !== null &&
        sellTokenToTrade.has(`${c.resolvedTicker.toUpperCase()}|${sellToken}`));
    if (alreadyExact) continue;

    const matchTrade = openTradesFifo.find((t) => {
      const rem = simulatedRemaining.get(t.id) ?? 0;
      if (rem <= EPSILON) return false;
      if (c.existingSecurityId && t.securityId === c.existingSecurityId) {
        return true;
      }
      return t.ticker.trim().toUpperCase() === c.resolvedTicker.trim().toUpperCase();
    });

    if (!matchTrade) continue;
    const rem = simulatedRemaining.get(matchTrade.id) ?? 0;

    if (Math.abs(c.shares - rem) <= EPSILON) {
      withSecurities[idx] = {
        ...c,
        kind: "CLOSE_EXISTING",
        matchedOpenTradeId: matchTrade.id,
        matchedOpenTradeSummary: {
          id: matchTrade.id,
          ticker: matchTrade.ticker,
          startDate: matchTrade.startDate,
          shares: rem,
          buyPrice: matchTrade.buyPrice,
          initialStopLoss: matchTrade.initialStopLoss,
          entryFxRateToEur: matchTrade.entryFxRateToEur,
        },
      };
      simulatedRemaining.set(matchTrade.id, 0);
    } else if (c.shares < rem) {
      withSecurities[idx] = {
        ...c,
        kind: "TRIM_EXISTING",
        matchedOpenTradeId: matchTrade.id,
        matchedOpenTradeSummary: {
          id: matchTrade.id,
          ticker: matchTrade.ticker,
          startDate: matchTrade.startDate,
          shares: rem,
          buyPrice: matchTrade.buyPrice,
          initialStopLoss: matchTrade.initialStopLoss,
          entryFxRateToEur: matchTrade.entryFxRateToEur,
        },
      };
      simulatedRemaining.set(matchTrade.id, roundQty(rem - c.shares));
    }
  }

  // Final pass: duplicate detection across all candidates
  const reconciled = withSecurities.map((cand) => {
    const exactTrade = exactRefToTrade.get(cand.ibkrRef);
    if (exactTrade) {
      return {
        ...cand,
        duplicateStatus: "EXACT" as const,
        duplicateTradeId: exactTrade.id,
        duplicateReason: `Already imported as trade #${exactTrade.id}`,
      };
    }

    const sellToken = extractRefSellToken(cand.ibkrRef);
    if (sellToken) {
      const tokMatch = sellTokenToTrade.get(
        `${cand.resolvedTicker.toUpperCase()}|${sellToken}`
      );
      if (tokMatch) {
        return {
          ...cand,
          duplicateStatus: "EXACT" as const,
          duplicateTradeId: tokMatch.id,
          duplicateReason: `Order already imported on trade #${tokMatch.id}`,
        };
      }
    }

    // Heuristic match for manually entered trades
    const candTicker = cand.resolvedTicker.trim().toUpperCase();
    for (const t of existingTrades) {
      if (t.ticker.trim().toUpperCase() !== candTicker) continue;

      if (cand.kind === "NEW_OPEN" || cand.kind === "CLOSED_ROUND_TRIP") {
        if (t.startDate !== cand.startDate) continue;
        if (!approxEqual(t.shares, cand.shares, 0.0001)) continue;
        const matchesRaw =
          cand.rawBuyPrice !== null && approxEqual(t.buyPrice, cand.rawBuyPrice, 0.01);
        const matchesNet =
          cand.netBuyPrice !== null && approxEqual(t.buyPrice, cand.netBuyPrice, 0.01);
        if (!matchesRaw && !matchesNet) continue;

        if (cand.kind === "CLOSED_ROUND_TRIP" && t.endDate && t.endDate !== cand.endDate) {
          continue;
        }
        return {
          ...cand,
          duplicateStatus: "POSSIBLE" as const,
          duplicateTradeId: t.id,
          duplicateReason: `Matches existing #${t.id} (${t.startDate}, ${t.shares} sh @ ${t.buyPrice})`,
        };
      } else {
        // Exit candidate vs closed existing trade
        if (!t.endDate || t.endDate !== cand.endDate) continue;
        if (!approxEqual(t.shares, cand.shares, 0.0001)) continue;
        if (t.sellPrice === null) continue;
        const matchesRaw =
          cand.rawSellPrice !== null && approxEqual(t.sellPrice, cand.rawSellPrice, 0.01);
        const matchesNet =
          cand.netSellPrice !== null && approxEqual(t.sellPrice, cand.netSellPrice, 0.01);
        if (!matchesRaw && !matchesNet) continue;

        return {
          ...cand,
          duplicateStatus: "POSSIBLE" as const,
          duplicateTradeId: t.id,
          duplicateReason: `Matches closed trade #${t.id} (sold ${t.endDate}, ${t.shares} sh @ ${t.sellPrice})`,
        };
      }
    }

    return cand;
  });

  // Sort again so CLOSE_EXISTING / TRIM_EXISTING precede UNMATCHED_EXIT
  const kindOrder: Record<IbkrCandidateKind, number> = {
    NEW_OPEN: 0,
    CLOSE_EXISTING: 1,
    TRIM_EXISTING: 2,
    UNMATCHED_EXIT: 3,
    CLOSED_ROUND_TRIP: 4,
  };
  reconciled.sort((a, b) => {
    const kCmp = kindOrder[a.kind] - kindOrder[b.kind];
    if (kCmp !== 0) return kCmp;
    const aDate = a.endDate || a.startDate || "";
    const bDate = b.endDate || b.startDate || "";
    if (aDate !== bDate) return bDate.localeCompare(aDate);
    return a.resolvedTicker.localeCompare(b.resolvedTicker);
  });

  return reconciled;
}

export function buildIbkrSummary(
  parsed: ParsedIbkrXmlOutput,
  orders: IbkrAggregatedOrder[],
  candidates: IbkrImportCandidate[]
): IbkrParseSummary {
  return {
    totalTradeNodes: parsed.counts.totalTradeNodes,
    stkExecutions: parsed.counts.stkExecutions,
    ignoredCashRows: parsed.counts.ignoredCashRows,
    ignoredOtherAssetRows: parsed.counts.ignoredOtherAssetRows,
    ignoredSummaryRows: parsed.counts.ignoredSummaryRows,
    aggregatedOrderCount: orders.length,
    candidateCounts: {
      total: candidates.length,
      newOpen: candidates.filter((c) => c.kind === "NEW_OPEN").length,
      closedRoundTrip: candidates.filter((c) => c.kind === "CLOSED_ROUND_TRIP").length,
      closeExisting: candidates.filter((c) => c.kind === "CLOSE_EXISTING").length,
      trimExisting: candidates.filter((c) => c.kind === "TRIM_EXISTING").length,
      unmatchedExit: candidates.filter((c) => c.kind === "UNMATCHED_EXIT").length,
      exactDuplicates: candidates.filter((c) => c.duplicateStatus === "EXACT").length,
      possibleDuplicates: candidates.filter((c) => c.duplicateStatus === "POSSIBLE").length,
    },
  };
}
