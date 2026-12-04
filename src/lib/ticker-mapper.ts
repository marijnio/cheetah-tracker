export type SupportedCurrency = "USD" | "EUR" | "CAD" | "SEK" | "DKK" | "GBP" | "CHF";

const GOOGLE_TO_YAHOO_PREFIX: Record<string, { suffix: string; defaultCurrency: SupportedCurrency; exchangeLabel: string }> = {
  AMS: { suffix: ".AS", defaultCurrency: "EUR", exchangeLabel: "Euronext Amsterdam" },
  EPA: { suffix: ".PA", defaultCurrency: "EUR", exchangeLabel: "Euronext Paris" },
  EBR: { suffix: ".BR", defaultCurrency: "EUR", exchangeLabel: "Euronext Brussels" },
  ETR: { suffix: ".DE", defaultCurrency: "EUR", exchangeLabel: "XETRA" },
  FRA: { suffix: ".F", defaultCurrency: "EUR", exchangeLabel: "Frankfurt" },
  BIT: { suffix: ".MI", defaultCurrency: "EUR", exchangeLabel: "Borsa Italiana" },
  BME: { suffix: ".MC", defaultCurrency: "EUR", exchangeLabel: "Madrid" },
  HEL: { suffix: ".HE", defaultCurrency: "EUR", exchangeLabel: "Nasdaq Helsinki" },
  TSE: { suffix: ".TO", defaultCurrency: "CAD", exchangeLabel: "Toronto (TSX)" },
  CVE: { suffix: ".V", defaultCurrency: "CAD", exchangeLabel: "TSX Venture" },
  STO: { suffix: ".ST", defaultCurrency: "SEK", exchangeLabel: "Nasdaq Stockholm" },
  CPH: { suffix: ".CO", defaultCurrency: "DKK", exchangeLabel: "Nasdaq Copenhagen" },
  LON: { suffix: ".L", defaultCurrency: "GBP", exchangeLabel: "London (LSE)" },
  NYSE: { suffix: "", defaultCurrency: "USD", exchangeLabel: "NYSE" },
  NASDAQ: { suffix: "", defaultCurrency: "USD", exchangeLabel: "NASDAQ" },
};

// Known European tickers that may appear without an exchange prefix in spreadsheets
const KNOWN_TICKER_OVERRIDES: Record<string, { yahooTicker: string; exchange: string }> = {
  VWS: { yahooTicker: "VWS.CO", exchange: "CPH" },
  NOVO: { yahooTicker: "NOVO-B.CO", exchange: "CPH" },
};

export interface ParsedTickerInfo {
  rawTicker: string;
  symbol: string;
  exchangePrefix: string | null;
  yahooTicker: string;
  inferredCurrency: SupportedCurrency;
}

/**
 * Converts a Google Finance ticker (e.g., 'AMS:ASML', 'TSE:CNQ', 'STO:INVE-B', 'VWS')
 * into a Yahoo Finance compatible symbol ('ASML.AS', 'CNQ.TO', 'INVE-B.ST', 'VWS.CO').
 */
export function mapToYahooTicker(rawInput: string, explicitCurrency?: string): ParsedTickerInfo {
  const cleaned = rawInput.trim().toUpperCase();

  if (cleaned.includes(":")) {
    const [prefix, symbol] = cleaned.split(":", 2);
    const mapping = GOOGLE_TO_YAHOO_PREFIX[prefix];
    if (mapping) {
      return {
        rawTicker: cleaned,
        symbol,
        exchangePrefix: prefix,
        yahooTicker: `${symbol}${mapping.suffix}`,
        inferredCurrency: (explicitCurrency?.toUpperCase() as SupportedCurrency) || mapping.defaultCurrency,
      };
    }
    return {
      rawTicker: cleaned,
      symbol,
      exchangePrefix: prefix,
      yahooTicker: symbol,
      inferredCurrency: (explicitCurrency?.toUpperCase() as SupportedCurrency) || "USD",
    };
  }

  // Handle known overrides (like VWS -> VWS.CO when DKK)
  if (KNOWN_TICKER_OVERRIDES[cleaned]) {
    const override = KNOWN_TICKER_OVERRIDES[cleaned];
    return {
      rawTicker: cleaned,
      symbol: cleaned,
      exchangePrefix: override.exchange,
      yahooTicker: override.yahooTicker,
      inferredCurrency: (explicitCurrency?.toUpperCase() as SupportedCurrency) || "DKK",
    };
  }

  // If currency is DKK and no suffix is present, default to Copenhagen (.CO)
  if (explicitCurrency?.toUpperCase() === "DKK" && !cleaned.includes(".")) {
    return {
      rawTicker: cleaned,
      symbol: cleaned,
      exchangePrefix: "CPH",
      yahooTicker: `${cleaned}.CO`,
      inferredCurrency: "DKK",
    };
  }

  // If currency is SEK and no suffix is present, default to Stockholm (.ST)
  if (explicitCurrency?.toUpperCase() === "SEK" && !cleaned.includes(".")) {
    return {
      rawTicker: cleaned,
      symbol: cleaned,
      exchangePrefix: "STO",
      yahooTicker: `${cleaned}.ST`,
      inferredCurrency: "SEK",
    };
  }

  return {
    rawTicker: cleaned,
    symbol: cleaned,
    exchangePrefix: null,
    yahooTicker: cleaned,
    inferredCurrency: (explicitCurrency?.toUpperCase() as SupportedCurrency) || "USD",
  };
}

const IBKR_EXCHANGE_TO_YAHOO: Record<
  string,
  { suffix: string; defaultCurrency: SupportedCurrency; exchangePrefix: string }
> = {
  AEB: { suffix: ".AS", defaultCurrency: "EUR", exchangePrefix: "AMS" },
  IBIS: { suffix: ".DE", defaultCurrency: "EUR", exchangePrefix: "ETR" },
  IBIS2: { suffix: ".DE", defaultCurrency: "EUR", exchangePrefix: "ETR" },
  XETRA: { suffix: ".DE", defaultCurrency: "EUR", exchangePrefix: "ETR" },
  FWB: { suffix: ".F", defaultCurrency: "EUR", exchangePrefix: "FRA" },
  FWB2: { suffix: ".F", defaultCurrency: "EUR", exchangePrefix: "FRA" },
  SBF: { suffix: ".PA", defaultCurrency: "EUR", exchangePrefix: "EPA" },
  "ENEXT.BE": { suffix: ".BR", defaultCurrency: "EUR", exchangePrefix: "EBR" },
  BVME: { suffix: ".MI", defaultCurrency: "EUR", exchangePrefix: "BIT" },
  "BVME.ETF": { suffix: ".MI", defaultCurrency: "EUR", exchangePrefix: "BIT" },
  BM: { suffix: ".MC", defaultCurrency: "EUR", exchangePrefix: "BME" },
  HEX: { suffix: ".HE", defaultCurrency: "EUR", exchangePrefix: "HEL" },
  SFB: { suffix: ".ST", defaultCurrency: "SEK", exchangePrefix: "STO" },
  CPH: { suffix: ".CO", defaultCurrency: "DKK", exchangePrefix: "CPH" },
  LSE: { suffix: ".L", defaultCurrency: "GBP", exchangePrefix: "LON" },
  LSEETF: { suffix: ".L", defaultCurrency: "GBP", exchangePrefix: "LON" },
  TSE: { suffix: ".TO", defaultCurrency: "CAD", exchangePrefix: "TSE" },
  VENTURE: { suffix: ".V", defaultCurrency: "CAD", exchangePrefix: "CVE" },
  EBS: { suffix: ".SW", defaultCurrency: "CHF", exchangePrefix: "SWX" },
  SWX: { suffix: ".SW", defaultCurrency: "CHF", exchangePrefix: "SWX" },
  NYSE: { suffix: "", defaultCurrency: "USD", exchangePrefix: "NYSE" },
  NASDAQ: { suffix: "", defaultCurrency: "USD", exchangePrefix: "NASDAQ" },
  AMEX: { suffix: "", defaultCurrency: "USD", exchangePrefix: "NYSE" },
  ARCA: { suffix: "", defaultCurrency: "USD", exchangePrefix: "NYSE" },
  BATS: { suffix: "", defaultCurrency: "USD", exchangePrefix: "NASDAQ" },
  IEX: { suffix: "", defaultCurrency: "USD", exchangePrefix: "NASDAQ" },
  ISLAND: { suffix: "", defaultCurrency: "USD", exchangePrefix: "NASDAQ" },
  PINK: { suffix: "", defaultCurrency: "USD", exchangePrefix: "OTC" },
  OTCBB: { suffix: "", defaultCurrency: "USD", exchangePrefix: "OTC" },
};

/**
 * Maps an IBKR Flex Query symbol and listingExchange into a Yahoo Finance compatible ticker.
 * Normalizes share-class spaces (e.g. "INVE B" -> "INVE-B.ST" on SFB, "ASML" + "AEB" -> "ASML.AS").
 */
export function mapIbkrToYahooTicker(
  rawSymbol: string,
  listingExchange?: string | null,
  explicitCurrency?: string | null
): ParsedTickerInfo {
  const normalizedSymbol = rawSymbol.trim().toUpperCase().replace(/\s+/g, "-");
  const exch = listingExchange?.trim().toUpperCase() || "";
  const ccy = explicitCurrency?.trim().toUpperCase() || undefined;

  const mapping = exch ? IBKR_EXCHANGE_TO_YAHOO[exch] : undefined;
  if (mapping) {
    const yahooTicker =
      mapping.suffix && !normalizedSymbol.endsWith(mapping.suffix)
        ? `${normalizedSymbol}${mapping.suffix}`
        : normalizedSymbol;
    return {
      rawTicker: normalizedSymbol,
      symbol: normalizedSymbol,
      exchangePrefix: mapping.exchangePrefix,
      yahooTicker,
      inferredCurrency: (ccy as SupportedCurrency) || mapping.defaultCurrency,
    };
  }

  return mapToYahooTicker(normalizedSymbol, ccy);
}

const YAHOO_SUFFIX_TO_TV_EXCHANGE: Record<string, string> = {
  ".AS": "EURONEXT",
  ".PA": "EURONEXT",
  ".BR": "EURONEXT",
  ".DE": "XETR",
  ".F": "FWB",
  ".MI": "MIL",
  ".MC": "BME",
  ".HE": "OMXHEX",
  ".TO": "TSX",
  ".V": "TSXV",
  ".ST": "OMXSTO",
  ".CO": "OMXCOP",
  ".L": "LSE",
  ".XC": "LSE",
};

const PREFIX_TO_TV_EXCHANGE: Record<string, string> = {
  AMS: "EURONEXT",
  EPA: "EURONEXT",
  EBR: "EURONEXT",
  ETR: "XETR",
  FRA: "FWB",
  BIT: "MIL",
  BME: "BME",
  HEL: "OMXHEX",
  TSE: "TSX",
  CVE: "TSXV",
  STO: "OMXSTO",
  CPH: "OMXCOP",
  LON: "LSE",
  NYSE: "NYSE",
  NASDAQ: "NASDAQ",
};

/**
 * Resolves a TradingView chart URL for a security.
 * If an explicit `tradingViewUrl` is provided, uses that (or converts a `EXCHANGE:SYMBOL` shorthand to a full URL).
 * Otherwise, constructs a default TradingView chart URL from the ticker symbol.
 */
export function resolveTradingViewUrl(
  ticker: string,
  customTradingViewUrl?: string | null
): string {
  const trimmedCustom = customTradingViewUrl?.trim();
  if (trimmedCustom) {
    if (
      trimmedCustom.startsWith("http://") ||
      trimmedCustom.startsWith("https://")
    ) {
      return trimmedCustom;
    }
    return `https://www.tradingview.com/chart/?symbol=${encodeURIComponent(
      trimmedCustom.toUpperCase()
    )}`;
  }

  const cleaned = ticker.trim().toUpperCase();
  if (!cleaned) return "https://www.tradingview.com/chart/";

  if (cleaned.includes(":")) {
    const [prefix, sym] = cleaned.split(":", 2);
    const tvEx = PREFIX_TO_TV_EXCHANGE[prefix] || prefix;
    const tvSym = sym.replace(/-/g, "_");
    return `https://www.tradingview.com/chart/?symbol=${encodeURIComponent(
      `${tvEx}:${tvSym}`
    )}`;
  }

  for (const [suffix, tvEx] of Object.entries(YAHOO_SUFFIX_TO_TV_EXCHANGE)) {
    if (cleaned.endsWith(suffix)) {
      const baseSym = cleaned.slice(0, -suffix.length).replace(/-/g, "_");
      return `https://www.tradingview.com/chart/?symbol=${encodeURIComponent(
        `${tvEx}:${baseSym}`
      )}`;
    }
  }

  return `https://www.tradingview.com/chart/?symbol=${encodeURIComponent(
    cleaned
  )}`;
}

/**
 * Resolves a Yahoo Finance quote page URL for a ticker or security.
 * Uses `mapToYahooTicker` to resolve exchange suffixes (e.g. AMS:ASML -> ASML.AS, VWS with DKK -> VWS.CO).
 */
export function resolveYahooFinanceUrl(
  ticker: string,
  explicitCurrency?: string
): string {
  const trimmed = ticker?.trim();
  if (!trimmed) {
    return "https://finance.yahoo.com";
  }

  const mapped = mapToYahooTicker(trimmed, explicitCurrency);
  const symbol = mapped.yahooTicker || trimmed;
  const safeSymbol = encodeURIComponent(symbol)
    .replace(/%3D/gi, "=")
    .replace(/%5E/gi, "^");

  return `https://finance.yahoo.com/quote/${safeSymbol}/`;
}

const DEGIRO_EXCHANGE_TO_YAHOO: Record<
  string,
  { suffix: string; defaultCurrency: SupportedCurrency }
> = {
  EAM: { suffix: ".AS", defaultCurrency: "EUR" },
  XAMS: { suffix: ".AS", defaultCurrency: "EUR" },
  XET: { suffix: ".DE", defaultCurrency: "EUR" },
  XETA: { suffix: ".DE", defaultCurrency: "EUR" },
  TDG: { suffix: ".DE", defaultCurrency: "EUR" },
  FRA: { suffix: ".F", defaultCurrency: "EUR" },
  XFRA: { suffix: ".F", defaultCurrency: "EUR" },
  EPA: { suffix: ".PA", defaultCurrency: "EUR" },
  XPAR: { suffix: ".PA", defaultCurrency: "EUR" },
  EBR: { suffix: ".BR", defaultCurrency: "EUR" },
  XBRU: { suffix: ".BR", defaultCurrency: "EUR" },
  MIL: { suffix: ".MI", defaultCurrency: "EUR" },
  XMIL: { suffix: ".MI", defaultCurrency: "EUR" },
  MAD: { suffix: ".MC", defaultCurrency: "EUR" },
  XMAD: { suffix: ".MC", defaultCurrency: "EUR" },
  HEL: { suffix: ".HE", defaultCurrency: "EUR" },
  XHEL: { suffix: ".HE", defaultCurrency: "EUR" },
  STO: { suffix: ".ST", defaultCurrency: "SEK" },
  OMX: { suffix: ".ST", defaultCurrency: "SEK" },
  XSTO: { suffix: ".ST", defaultCurrency: "SEK" },
  CPH: { suffix: ".CO", defaultCurrency: "DKK" },
  XCSE: { suffix: ".CO", defaultCurrency: "DKK" },
  LSE: { suffix: ".L", defaultCurrency: "GBP" },
  XLON: { suffix: ".L", defaultCurrency: "GBP" },
  TSE: { suffix: ".TO", defaultCurrency: "CAD" },
  TOR: { suffix: ".TO", defaultCurrency: "CAD" },
  XTSE: { suffix: ".TO", defaultCurrency: "CAD" },
  SWX: { suffix: ".SW", defaultCurrency: "CHF" },
  SIX: { suffix: ".SW", defaultCurrency: "CHF" },
  XSWX: { suffix: ".SW", defaultCurrency: "CHF" },
  NSY: { suffix: "", defaultCurrency: "USD" },
  NDQ: { suffix: "", defaultCurrency: "USD" },
  NYSE: { suffix: "", defaultCurrency: "USD" },
  NASDAQ: { suffix: "", defaultCurrency: "USD" },
  AMEX: { suffix: "", defaultCurrency: "USD" },
  ARCA: { suffix: "", defaultCurrency: "USD" },
  BATS: { suffix: "", defaultCurrency: "USD" },
  XNYS: { suffix: "", defaultCurrency: "USD" },
  XNAS: { suffix: "", defaultCurrency: "USD" },
};

/**
 * Resolves the expected Yahoo Finance suffix and default currency from a DEGIRO Reference exchange / Venue code.
 */
export function getDegiroYahooSuffix(
  referenceExchange?: string | null,
  venue?: string | null
): { suffix: string; defaultCurrency: SupportedCurrency } | null {
  const ref = referenceExchange?.trim().toUpperCase();
  if (ref && DEGIRO_EXCHANGE_TO_YAHOO[ref]) {
    return DEGIRO_EXCHANGE_TO_YAHOO[ref];
  }
  const ven = venue?.trim().toUpperCase();
  if (ven && DEGIRO_EXCHANGE_TO_YAHOO[ven]) {
    return DEGIRO_EXCHANGE_TO_YAHOO[ven];
  }
  return null;
}



