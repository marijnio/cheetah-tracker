import type {
  IbkrRawExecution,
  IbkrStatementMeta,
  ParsedIbkrXmlOutput,
} from "./ibkr-parser";

/**
 * Minimal RFC-4180 CSV parser supporting UTF-8 BOM, CRLF/LF, quoted commas, and "" escapes.
 */
export function parseCsvRows(text: string): string[][] {
  const cleaned = text.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (inQuotes) {
      if (ch === '"') {
        if (cleaned[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\r") {
      if (cleaned[i + 1] === "\n") i++;
      row.push(field);
      if (row.some((c) => c.trim() !== "")) {
        rows.push(row);
      }
      row = [];
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      if (row.some((c) => c.trim() !== "")) {
        rows.push(row);
      }
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some((c) => c.trim() !== "")) {
      rows.push(row);
    }
  }

  return rows;
}

/**
 * Parses both European comma-decimal ("533,0300", "1.234,56") and US dot-decimal numbers.
 */
export function parseEuropeanOrUsNumber(raw: string | undefined): number {
  if (!raw) return 0;
  const cleaned = raw.trim().replace(/\s+/g, "");
  if (!cleaned) return 0;

  const lastComma = cleaned.lastIndexOf(",");
  const lastDot = cleaned.lastIndexOf(".");

  let normalized = cleaned;
  if (lastComma !== -1 && lastDot !== -1) {
    // Whichever appears last is the decimal separator
    if (lastComma > lastDot) {
      normalized = cleaned.replace(/\./g, "").replace(",", ".");
    } else {
      normalized = cleaned.replace(/,/g, "");
    }
  } else if (lastComma !== -1) {
    normalized = cleaned.replace(",", ".");
  }

  const num = Number(normalized);
  return Number.isFinite(num) ? num : 0;
}

/**
 * Parses DEGIRO dates (DD-MM-YYYY, DD/MM/YYYY, YYYY-MM-DD) into YYYY-MM-DD.
 */
export function parseDegiroDate(raw: string | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(cleaned)) return cleaned;
  const m = cleaned.match(/^(\d{2})[-/](\d{2})[-/](\d{4})$/);
  if (!m) return null;
  return `${m[3]}-${m[2]}-${m[1]}`;
}

function findHeaderIndex(headers: string[], candidates: string[]): number {
  for (const name of candidates) {
    const idx = headers.indexOf(name);
    if (idx !== -1) return idx;
  }
  return -1;
}

function buildFallbackSymbolFromProduct(product: string, isin: string | null): string {
  if (isin) return isin;
  const short = product
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "")
    .slice(0, 8);
  return short || "UNKNOWN";
}

/**
 * Parses a DEGIRO Transactions CSV export into normalized executions compatible with
 * aggregateIbkrOrders / reconstructIbkrCandidates("DEGIRO") / reconcileIbkrCandidates.
 */
export function parseDegiroTransactionsCsv(
  csvText: string,
  isinTickerMap: Record<string, string> = {}
): ParsedIbkrXmlOutput {
  const rows = parseCsvRows(csvText);
  if (rows.length < 2) {
    throw new Error("The DEGIRO CSV file is empty or contains no transaction rows.");
  }

  const headers = rows[0].map((h) => h.trim().toLowerCase());

  const dateIdx = findHeaderIndex(headers, ["date", "datum"]);
  const timeIdx = findHeaderIndex(headers, ["time", "tijd"]);
  const productIdx = findHeaderIndex(headers, ["product"]);
  const isinIdx = findHeaderIndex(headers, ["isin"]);
  const refExchIdx = findHeaderIndex(headers, [
    "reference exchange",
    "referentiebeurs",
  ]);
  const venueIdx = findHeaderIndex(headers, ["venue", "handelsplaats"]);
  const qtyIdx = findHeaderIndex(headers, ["quantity", "aantal"]);
  const priceIdx = findHeaderIndex(headers, ["price", "koers"]);
  const localValIdx = findHeaderIndex(headers, [
    "local value",
    "lokale waarde",
  ]);
  const valEurIdx = findHeaderIndex(headers, ["value eur", "waarde eur", "value"]);
  const fxRateIdx = findHeaderIndex(headers, ["exchange rate", "wisselkoers"]);
  const autoFxIdx = findHeaderIndex(headers, [
    "autofx fee",
    "autofx kosten",
  ]);
  const txFeeIdx = findHeaderIndex(headers, [
    "transaction and/or third party fees eur",
    "transactiekosten en/of kosten van derden eur",
    "transactiekosten",
  ]);
  const orderIdIdx = findHeaderIndex(headers, ["order id", "ordernummer"]);

  if (dateIdx === -1 || qtyIdx === -1 || priceIdx === -1 || (productIdx === -1 && isinIdx === -1)) {
    throw new Error(
      "Unrecognized DEGIRO CSV format. Expected DEGIRO Transactions export columns (Date, Product, ISIN, Quantity, Price, Order ID)."
    );
  }

  // DEGIRO puts the currency code in the unnamed column right after Price and Local value
  const priceCcyIdx =
    priceIdx + 1 < headers.length && headers[priceIdx + 1] === ""
      ? priceIdx + 1
      : -1;
  const localValCcyIdx =
    localValIdx !== -1 &&
    localValIdx + 1 < headers.length &&
    headers[localValIdx + 1] === ""
      ? localValIdx + 1
      : -1;

  const executions: IbkrRawExecution[] = [];
  let ignoredSummaryRows = 0;
  let minDate: string | null = null;
  let maxDate: string | null = null;

  for (let r = 1; r < rows.length; r++) {
    const cols = rows[r];
    const tradeDate = parseDegiroDate(cols[dateIdx]);
    const signedQty = parseEuropeanOrUsNumber(cols[qtyIdx]);
    const tradePrice = parseEuropeanOrUsNumber(cols[priceIdx]);

    if (!tradeDate || Math.abs(signedQty) <= 1e-6 || tradePrice <= 0) {
      ignoredSummaryRows++;
      continue;
    }

    if (!minDate || tradeDate < minDate) minDate = tradeDate;
    if (!maxDate || tradeDate > maxDate) maxDate = tradeDate;

    const timeRaw = timeIdx !== -1 ? (cols[timeIdx] || "").trim() : "";
    const timeDigits = timeRaw.replace(/[^0-9]/g, "").padEnd(6, "0").slice(0, 6);
    const dateTime = `${tradeDate.replace(/-/g, "")};${timeDigits}`;

    const product =
      productIdx !== -1 ? (cols[productIdx] || "").trim() : "";
    const isin =
      isinIdx !== -1 ? (cols[isinIdx] || "").trim().toUpperCase() || null : null;
    const referenceExchange =
      refExchIdx !== -1 ? (cols[refExchIdx] || "").trim().toUpperCase() : "";
    const venue =
      venueIdx !== -1 ? (cols[venueIdx] || "").trim().toUpperCase() : "";

    const rawCcy =
      (priceCcyIdx !== -1 ? cols[priceCcyIdx] : "") ||
      (localValCcyIdx !== -1 ? cols[localValCcyIdx] : "") ||
      "EUR";
    const currency = rawCcy.trim().toUpperCase() || "EUR";

    const localValue =
      localValIdx !== -1 ? Math.abs(parseEuropeanOrUsNumber(cols[localValIdx])) : 0;
    const valueEur =
      valEurIdx !== -1 ? Math.abs(parseEuropeanOrUsNumber(cols[valEurIdx])) : 0;
    const rawExchangeRate =
      fxRateIdx !== -1 ? parseEuropeanOrUsNumber(cols[fxRateIdx]) : 0;

    // DEGIRO Exchange rate is EUR -> Foreign (e.g. 1.1377 for USD), and 0.0000 for EUR trades
    let fxRateToBase = 1.0;
    if (currency !== "EUR") {
      if (rawExchangeRate > 0) {
        fxRateToBase = Number((1 / rawExchangeRate).toFixed(6));
      } else if (localValue > 0 && valueEur > 0) {
        fxRateToBase = Number((valueEur / localValue).toFixed(6));
      }
    }

    const autoFxFee =
      autoFxIdx !== -1 ? Math.abs(parseEuropeanOrUsNumber(cols[autoFxIdx])) : 0;
    const txFeeEur =
      txFeeIdx !== -1 ? Math.abs(parseEuropeanOrUsNumber(cols[txFeeIdx])) : 0;
    const totalFeesEur = Number((autoFxFee + txFeeEur).toFixed(4));

    const orderIdRaw =
      orderIdIdx !== -1 ? (cols[orderIdIdx] || "").trim() : "";
    const orderId =
      orderIdRaw ||
      `degiro-${tradeDate}-${timeDigits}-${isin || "noisin"}-${signedQty}-${tradePrice}`;

    const resolvedTicker =
      (isin && isinTickerMap[isin]) ||
      buildFallbackSymbolFromProduct(product, isin);

    executions.push({
      accountId: "",
      symbol: product || resolvedTicker,
      description: product || resolvedTicker,
      isin,
      conid: null,
      listingExchange: referenceExchange || venue,
      subCategory: "COMMON",
      currency,
      fxRateToBase,
      tradeDate,
      dateTime,
      buySell: signedQty < 0 ? "SELL" : "BUY",
      openCloseIndicator: "",
      quantity: Math.abs(signedQty),
      tradePrice,
      tradeMoney: localValue > 0 ? localValue : Math.abs(signedQty) * tradePrice,
      ibCommission: totalFeesEur,
      ibCommissionCurrency: "EUR",
      taxes: 0,
      cost: 0,
      fifoPnlRealized: 0,
      tradeID: `${orderId}-r${r}`,
      ibOrderID: orderId,
      levelOfDetail: "EXECUTION",
      resolvedTicker: resolvedTicker.toUpperCase(),
    });
  }

  const statement: IbkrStatementMeta = {
    broker: "DEGIRO",
    queryName: "DEGIRO Transactions",
    accountId: "",
    fromDate: minDate,
    toDate: maxDate,
    whenGenerated: null,
  };

  return {
    statement,
    executions,
    counts: {
      totalTradeNodes: rows.length - 1,
      stkExecutions: executions.length,
      ignoredCashRows: 0,
      ignoredOtherAssetRows: 0,
      ignoredSummaryRows,
    },
  };
}
