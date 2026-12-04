export type QuoteProviderType = "YAHOO" | "MANUAL";
export type FxProviderType = "YAHOO" | "FRANKFURTER" | "MANUAL";

export interface UserRecord {
  id: number;
  username: string;
  passwordHash: string;
  isAdmin: boolean;
  cashBalance: number;
  riskPercent: number;
  createdAt: string;
  updatedAt: string;
}

export interface PublicUser {
  id: number;
  username: string;
  isAdmin: boolean;
  cashBalance: number;
  riskPercent: number;
  createdAt: string;
  updatedAt: string;
  tradeCount?: number;
}

export interface SecurityRecord {
  id: number;
  userId?: number | null;
  ticker: string; // Unified ticker symbol used for both display and quote fetching, e.g., 'NVDA', 'ASML.AS', 'INVE-B.ST'
  name: string; // Company / Security name, e.g., 'NVIDIA Corporation'
  isin: string | null;
  gicsSector: string;
  currency: string; // 'USD', 'EUR', 'CAD', 'SEK', 'DKK', 'GBP'

  // Quote Provider Configuration
  quoteProvider: QuoteProviderType;
  latestPrice: number | null;
  previousClose: number | null;
  lastQuoteAt: string | null;
  quoteStatus: "OK" | "PENDING" | "ERROR" | "MANUAL";
  quoteError: string | null;

  tradingViewUrl: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;

  // Aggregated counts populated on read
  tradeCount?: number;
  openTradeCount?: number;
}

export interface NewSecurityInput {
  ticker: string;
  name?: string;
  isin?: string | null;
  gicsSector?: string;
  currency?: string;
  quoteProvider?: QuoteProviderType;
  latestPrice?: number | null;
  tradingViewUrl?: string | null;
  notes?: string | null;
}

export interface ForexPairRecord {
  id: number;
  userId?: number | null;
  fromCurrency: string; // e.g. 'USD', 'CAD', 'SEK', 'DKK', 'GBP'
  toCurrency: string; // 'EUR'
  pairLabel: string; // e.g. 'USD / EUR'

  // Quote Provider Configuration
  liveProvider: FxProviderType;
  yahooSymbol: string; // e.g. 'USDEUR=X', 'CADEUR=X', 'SEKEUR=X', 'DKKEUR=X'
  historicalProvider: FxProviderType; // 'FRANKFURTER' | 'YAHOO' | 'MANUAL'

  latestRate: number; // 1 unit of fromCurrency in EUR (e.g., 0.89338)
  previousClose: number | null;
  lastUpdated: string | null;
  syncStatus: "OK" | "PENDING" | "ERROR" | "MANUAL";
  syncError: string | null;

  createdAt: string;
  updatedAt: string;
}

export interface NewForexPairInput {
  fromCurrency: string;
  toCurrency?: string;
  liveProvider?: FxProviderType;
  yahooSymbol?: string;
  historicalProvider?: FxProviderType;
  latestRate: number;
}

export interface TradeRecord {
  id: number;
  userId?: number | null;
  securityId: number | null;
  ticker: string;
  securityName?: string;
  gicsSector: string;

  startDate: string; // YYYY-MM-DD
  endDate: string | null; // YYYY-MM-DD or null if Open

  shares: number;
  buyPrice: number;
  sellPrice: number | null; // null if Open
  currency: string;

  initialStopLoss: number;
  stopMoved: boolean;
  trimmedAt2R: boolean;

  manualLatestPrice: number | null;
  entryFxRateToEur: number; // Locked at Start Date
  fxRateToEur: number; // Locked at End Date for closed trades; live/cached for open trades
  positionGroupId?: string | null; // Links split/trimmed lots belonging to the same original position
  ibkrRef?: string | null; // Deterministic IBKR Flex Query fingerprint for duplicate detection

  notes: string | null;

  createdAt: string;
  updatedAt: string;

  // Attached Security Quote Info
  lastQuoteAt?: string | null;
  quoteStatus?: "OK" | "PENDING" | "ERROR" | "MANUAL";
  quoteProvider?: QuoteProviderType;
  quoteError?: string | null;
  previousClose?: number | null;
  tradingViewUrl?: string | null;
}

export interface NewTradeInput {
  securityId?: number | null;
  ticker: string;
  gicsSector?: string;
  startDate: string;
  endDate?: string | null;
  shares: number;
  buyPrice: number;
  sellPrice?: number | null;
  currency?: string;
  initialStopLoss: number;
  stopMoved?: boolean;
  trimmedAt2R?: boolean;
  manualLatestPrice?: number | null;
  entryFxRateToEur?: number;
  fxRateToEur?: number;
  positionGroupId?: string | null;
  ibkrRef?: string | null;
  notes?: string | null;
  deductFromCash?: boolean;
  addToCash?: boolean;
}

export const SCHEMA_DDL = `
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    is_admin INTEGER NOT NULL DEFAULT 0,
    cash_balance REAL NOT NULL DEFAULT 25000,
    risk_percent REAL NOT NULL DEFAULT 1.0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS securities (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    ticker TEXT NOT NULL,
    name TEXT NOT NULL DEFAULT '',
    isin TEXT,
    gics_sector TEXT NOT NULL DEFAULT 'Uncategorized',
    currency TEXT NOT NULL DEFAULT 'USD',
    quote_provider TEXT NOT NULL DEFAULT 'YAHOO',
    latest_price REAL,
    previous_close REAL,
    last_quote_at TEXT,
    quote_status TEXT NOT NULL DEFAULT 'PENDING',
    quote_error TEXT,
    tradingview_url TEXT,
    notes TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(user_id, ticker)
  );

  CREATE INDEX IF NOT EXISTS idx_securities_ticker ON securities(ticker);

  CREATE TABLE IF NOT EXISTS forex_pairs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    from_currency TEXT NOT NULL,
    to_currency TEXT NOT NULL DEFAULT 'EUR',
    pair_label TEXT NOT NULL,
    live_provider TEXT NOT NULL DEFAULT 'YAHOO',
    yahoo_symbol TEXT NOT NULL,
    historical_provider TEXT NOT NULL DEFAULT 'FRANKFURTER',
    latest_rate REAL NOT NULL DEFAULT 1.0,
    previous_close REAL,
    last_updated TEXT,
    sync_status TEXT NOT NULL DEFAULT 'PENDING',
    sync_error TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(user_id, from_currency)
  );

  CREATE TABLE IF NOT EXISTS trades (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    security_id INTEGER REFERENCES securities(id) ON DELETE SET NULL,
    ticker TEXT NOT NULL,
    gics_sector TEXT NOT NULL DEFAULT 'Uncategorized',
    start_date TEXT NOT NULL,
    end_date TEXT,
    shares REAL NOT NULL,
    buy_price REAL NOT NULL,
    sell_price REAL,
    currency TEXT NOT NULL DEFAULT 'USD',
    initial_stop_loss REAL NOT NULL,
    stop_moved INTEGER NOT NULL DEFAULT 0,
    trimmed_at_2r INTEGER NOT NULL DEFAULT 0,
    manual_latest_price REAL,
    entry_fx_rate_to_eur REAL NOT NULL DEFAULT 1.0,
    fx_rate_to_eur REAL NOT NULL DEFAULT 1.0,
    position_group_id TEXT,
    ibkr_ref TEXT,
    notes TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_trades_start_date ON trades(start_date);
  CREATE INDEX IF NOT EXISTS idx_trades_end_date ON trades(end_date);
  CREATE INDEX IF NOT EXISTS idx_trades_ticker ON trades(ticker);
  CREATE INDEX IF NOT EXISTS idx_trades_ibkr_ref ON trades(ibkr_ref);

  CREATE TABLE IF NOT EXISTS quote_cache (
    ticker TEXT PRIMARY KEY,
    latest_price REAL NOT NULL,
    currency TEXT,
    gics_sector TEXT,
    last_updated TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS fx_cache (
    cache_key TEXT PRIMARY KEY,
    from_currency TEXT NOT NULL,
    rate_to_eur REAL NOT NULL,
    rate_date TEXT NOT NULL,
    last_updated TEXT NOT NULL
  );
`;
