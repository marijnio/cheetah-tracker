import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mapIbkrToYahooTicker } from "./ticker-mapper";
import {
  aggregateIbkrOrders,
  buildIbkrSummary,
  parseIbkrFlexXml,
  reconcileIbkrCandidates,
  reconstructIbkrCandidates,
} from "./ibkr-parser";
import type { SecurityRecord, TradeRecord } from "./db/schema";

function makeSecurity(overrides: Partial<SecurityRecord>): SecurityRecord {
  const now = "2026-10-01T00:00:00.000Z";
  return {
    id: 1,
    ticker: "AAPL",
    name: "Apple Inc.",
    isin: null,
    gicsSector: "Information Technology",
    currency: "USD",
    quoteProvider: "YAHOO",
    latestPrice: 200,
    previousClose: 198,
    lastQuoteAt: now,
    quoteStatus: "OK",
    quoteError: null,
    tradingViewUrl: null,
    notes: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeTrade(overrides: Partial<TradeRecord>): TradeRecord {
  const now = "2026-10-01T00:00:00.000Z";
  return {
    id: 1,
    securityId: 1,
    ticker: "AAPL",
    gicsSector: "Information Technology",
    startDate: "2026-09-15",
    endDate: null,
    shares: 100,
    buyPrice: 100,
    sellPrice: null,
    currency: "USD",
    initialStopLoss: 92,
    stopMoved: false,
    trimmedAt2R: false,
    manualLatestPrice: null,
    entryFxRateToEur: 0.9,
    fxRateToEur: 0.9,
    positionGroupId: null,
    ibkrRef: null,
    notes: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe("mapIbkrToYahooTicker", () => {
  it("maps IBKR European, Canadian, and US exchanges to Yahoo tickers", () => {
    assert.equal(mapIbkrToYahooTicker("ASML", "AEB", "EUR").yahooTicker, "ASML.AS");
    assert.equal(mapIbkrToYahooTicker("XEON", "IBIS2", "EUR").yahooTicker, "XEON.DE");
    assert.equal(mapIbkrToYahooTicker("INVE B", "SFB", "SEK").yahooTicker, "INVE-B.ST");
    assert.equal(mapIbkrToYahooTicker("VWS", "CPH", "DKK").yahooTicker, "VWS.CO");
    assert.equal(mapIbkrToYahooTicker("IUES", "LSEETF", "GBP").yahooTicker, "IUES.L");
    assert.equal(mapIbkrToYahooTicker("CNQ", "TSE", "CAD").yahooTicker, "CNQ.TO");
    assert.equal(mapIbkrToYahooTicker("ASX", "NYSE", "USD").yahooTicker, "ASX");
    assert.equal(mapIbkrToYahooTicker("CHYM", "NASDAQ", "USD").yahooTicker, "CHYM");
    assert.equal(mapIbkrToYahooTicker("REPX", "AMEX", "USD").yahooTicker, "REPX");
  });
});

describe("parseIbkrFlexXml", () => {
  it("filters out CASH rows and summary rows, keeping STK executions", () => {
    const xml = `
      <FlexQueryResponse queryName="Sample Query" type="AF">
        <FlexStatements count="1">
          <FlexStatement accountId="U0000001" fromDate="20261001" toDate="20261203" whenGenerated="20261204;120000">
            <Trades>
              <Trade assetCategory="CASH" symbol="EUR.USD" currency="USD" fxRateToBase="0.9" tradeDate="20261002" dateTime="20261002;100000" quantity="1000" tradePrice="1.1" buySell="BUY" ibOrderID="9001" levelOfDetail="EXECUTION" />
              <Trade assetCategory="OPT" symbol="AAPL  261218C00200000" currency="USD" fxRateToBase="0.9" tradeDate="20261002" dateTime="20261002;100000" quantity="1" tradePrice="5.0" buySell="BUY" ibOrderID="9002" levelOfDetail="EXECUTION" />
              <Trade assetCategory="STK" symbol="ASML" description="ASML HOLDING NV" isin="NL0010273215" conid="117589399" listingExchange="AEB" currency="EUR" fxRateToBase="1" tradeDate="20261002" dateTime="20261002;105107" quantity="6" tradePrice="1651.2" ibCommission="-4.95" ibCommissionCurrency="EUR" buySell="BUY" ibOrderID="1001" levelOfDetail="EXECUTION" />
              <Trade assetCategory="STK" symbol="ASML" description="ASML HOLDING NV" isin="NL0010273215" conid="117589399" listingExchange="AEB" currency="EUR" fxRateToBase="1" tradeDate="20261002" dateTime="20261002;105107" quantity="6" tradePrice="1651.2" ibCommission="-4.95" ibCommissionCurrency="EUR" buySell="BUY" ibOrderID="1001" levelOfDetail="ORDER" />
              <Trade assetCategory="STK" symbol="ASML" currency="EUR" tradeDate="20261002" quantity="6" tradePrice="1651.2" buySell="BUY" levelOfDetail="SYMBOL_SUMMARY" />
            </Trades>
          </FlexStatement>
        </FlexStatements>
      </FlexQueryResponse>
    `;

    const parsed = parseIbkrFlexXml(xml);
    assert.equal(parsed.statement.accountId, "U0000001");
    assert.equal(parsed.statement.fromDate, "2026-10-01");
    assert.equal(parsed.statement.toDate, "2026-12-03");
    assert.equal(parsed.counts.totalTradeNodes, 5);
    assert.equal(parsed.counts.ignoredCashRows, 1);
    assert.equal(parsed.counts.ignoredOtherAssetRows, 1);
    assert.equal(parsed.counts.ignoredSummaryRows, 2); // SYMBOL_SUMMARY + duplicate ORDER row
    assert.equal(parsed.executions.length, 1);
    assert.equal(parsed.executions[0].resolvedTicker, "ASML.AS");
  });

  it("rejects Cheetah backup XML with a helpful error", () => {
    assert.throws(
      () => parseIbkrFlexXml(`<CheetahPortfolio version="1.0"></CheetahPortfolio>`),
      /Cheetah Tracker portfolio backup XML/
    );
  });
});

describe("aggregateIbkrOrders & reconstructIbkrCandidates", () => {
  it("aggregates partial fills and merges same-day same-side orders while keeping intraday round-trips", () => {
    const xml = `
      <FlexQueryResponse queryName="Agg Test" type="AF">
        <FlexStatements count="1">
          <FlexStatement accountId="U0000001" fromDate="20261001" toDate="20261203">
            <Trades>
              <!-- Two fills for same order -->
              <Trade assetCategory="STK" symbol="TEST" conid="111" isin="US0000000111" listingExchange="NASDAQ" currency="USD" fxRateToBase="0.9" tradeDate="20261002" dateTime="20261002;100000" quantity="40" tradePrice="10" ibCommission="-1.0" ibCommissionCurrency="USD" buySell="BUY" ibOrderID="O1" levelOfDetail="EXECUTION" />
              <Trade assetCategory="STK" symbol="TEST" conid="111" isin="US0000000111" listingExchange="NASDAQ" currency="USD" fxRateToBase="0.9" tradeDate="20261002" dateTime="20261002;100001" quantity="60" tradePrice="10.5" ibCommission="-1.5" ibCommissionCurrency="USD" buySell="BUY" ibOrderID="O1" levelOfDetail="EXECUTION" />
              <!-- Separate same-day buy order 20s later -->
              <Trade assetCategory="STK" symbol="TEST" conid="111" isin="US0000000111" listingExchange="NASDAQ" currency="USD" fxRateToBase="0.9" tradeDate="20261002" dateTime="20261002;100020" quantity="100" tradePrice="10.7" ibCommission="-2.5" ibCommissionCurrency="USD" buySell="BUY" ibOrderID="O2" levelOfDetail="EXECUTION" />
              <!-- Intraday sell later same day -->
              <Trade assetCategory="STK" symbol="TEST" conid="111" isin="US0000000111" listingExchange="NASDAQ" currency="USD" fxRateToBase="0.91" tradeDate="20261002" dateTime="20261002;150000" quantity="-200" tradePrice="12" ibCommission="-2.0" ibCommissionCurrency="USD" buySell="SELL" ibOrderID="O3" levelOfDetail="EXECUTION" />
            </Trades>
          </FlexStatement>
        </FlexStatements>
      </FlexQueryResponse>
    `;

    const parsed = parseIbkrFlexXml(xml);
    const orders = aggregateIbkrOrders(parsed.executions);
    assert.equal(orders.length, 2); // Merged BUY (200) + SELL (200)
    assert.equal(orders[0].shares, 200);
    // Weighted avg: (40*10 + 60*10.5 + 100*10.7) / 200 = (400+630+1070)/200 = 10.5
    assert.equal(orders[0].rawAvgPrice, 10.5);
    // Net avg: (2100 + 5.0) / 200 = 10.525
    assert.equal(orders[0].netAvgPrice, 10.525);

    const candidates = reconstructIbkrCandidates(orders);
    assert.equal(candidates.length, 1);
    assert.equal(candidates[0].kind, "CLOSED_ROUND_TRIP");
    assert.equal(candidates[0].shares, 200);
    assert.equal(candidates[0].rawBuyPrice, 10.5);
    assert.equal(candidates[0].rawSellPrice, 12);
    assert.equal(candidates[0].netSellPrice, 11.99);
    assert.equal(candidates[0].positionGroupKey, null);
  });

  it("reconstructs FIFO trim + scale-in + full close + re-open with shared positionGroupKey", () => {
    const xml = `
      <FlexQueryResponse queryName="Trim Lifecycle" type="AF">
        <FlexStatements count="1">
          <FlexStatement accountId="U0000001" fromDate="20261001" toDate="20261203">
            <Trades>
              <Trade assetCategory="STK" symbol="GCTX" conid="222" isin="KYG000000222" listingExchange="NASDAQ" currency="USD" fxRateToBase="0.89" tradeDate="20261009" dateTime="20261009;130000" quantity="200" tradePrice="56.90" ibCommission="-1.0" ibCommissionCurrency="USD" buySell="BUY" ibOrderID="B1" levelOfDetail="EXECUTION" />
              <Trade assetCategory="STK" symbol="GCTX" conid="222" isin="KYG000000222" listingExchange="NASDAQ" currency="USD" fxRateToBase="0.90" tradeDate="20261113" dateTime="20261113;120000" quantity="-100" tradePrice="66.32" ibCommission="-1.14" ibCommissionCurrency="USD" buySell="SELL" ibOrderID="S1" levelOfDetail="EXECUTION" />
              <Trade assetCategory="STK" symbol="GCTX" conid="222" isin="KYG000000222" listingExchange="NASDAQ" currency="USD" fxRateToBase="0.91" tradeDate="20261118" dateTime="20261118;150000" quantity="100" tradePrice="64.94" ibCommission="-1.0" ibCommissionCurrency="USD" buySell="BUY" ibOrderID="B2" levelOfDetail="EXECUTION" />
              <Trade assetCategory="STK" symbol="GCTX" conid="222" isin="KYG000000222" listingExchange="NASDAQ" currency="USD" fxRateToBase="0.91" tradeDate="20261119" dateTime="20261119;150000" quantity="-200" tradePrice="61.16" ibCommission="-1.25" ibCommissionCurrency="USD" buySell="SELL" ibOrderID="S2" levelOfDetail="EXECUTION" />
              <Trade assetCategory="STK" symbol="GCTX" conid="222" isin="KYG000000222" listingExchange="NASDAQ" currency="USD" fxRateToBase="0.92" tradeDate="20261130" dateTime="20261130;110000" quantity="220" tradePrice="67.54" ibCommission="-1.10" ibCommissionCurrency="USD" buySell="BUY" ibOrderID="B3" levelOfDetail="EXECUTION" />
            </Trades>
          </FlexStatement>
        </FlexStatements>
      </FlexQueryResponse>
    `;

    const parsed = parseIbkrFlexXml(xml);
    const orders = aggregateIbkrOrders(parsed.executions);
    const candidates = reconstructIbkrCandidates(orders);
    const summary = buildIbkrSummary(parsed, orders, candidates);

    assert.equal(summary.candidateCounts.newOpen, 1);
    assert.equal(summary.candidateCounts.closedRoundTrip, 3);

    const open = candidates.find((c) => c.kind === "NEW_OPEN")!;
    assert.equal(open.shares, 220);
    assert.equal(open.positionGroupKey, null);

    const closed = candidates
      .filter((c) => c.kind === "CLOSED_ROUND_TRIP")
      .sort((a, b) => (a.endDate || "").localeCompare(b.endDate || ""));

    assert.equal(closed[0].shares, 100);
    assert.equal(closed[0].rawBuyPrice, 56.9);
    assert.equal(closed[1].shares, 100);
    assert.equal(closed[1].rawBuyPrice, 56.9);
    assert.ok(closed[0].positionGroupKey);
    assert.equal(closed[0].positionGroupKey, closed[1].positionGroupKey);
    assert.equal(closed[2].shares, 100);
    assert.equal(closed[2].rawBuyPrice, 64.94);
    assert.equal(closed[2].positionGroupKey, null);
  });
});

describe("reconcileIbkrCandidates", () => {
  it("matches sequential exit-only sells against open trades (trim then close) and detects duplicates", () => {
    const xml = `
      <FlexQueryResponse queryName="Exit Match" type="AF">
        <FlexStatements count="1">
          <FlexStatement accountId="U0000001" fromDate="20261001" toDate="20261203">
            <Trades>
              <!-- Sequential exits against a 600-share open position -->
              <Trade assetCategory="STK" symbol="PBRX" conid="333" isin="US0000000333" listingExchange="NYSE" currency="USD" fxRateToBase="0.89" tradeDate="20261005" dateTime="20261005;150000" quantity="-300" tradePrice="24.20" cost="-6000" fifoPnlRealized="1260" ibCommission="-1.65" ibCommissionCurrency="USD" buySell="SELL" ibOrderID="S10" levelOfDetail="EXECUTION" />
              <Trade assetCategory="STK" symbol="PBRX" conid="333" isin="US0000000333" listingExchange="NYSE" currency="USD" fxRateToBase="0.89" tradeDate="20261015" dateTime="20261015;130000" quantity="-300" tradePrice="25.50" cost="-6000" fifoPnlRealized="1650" ibCommission="-1.66" ibCommissionCurrency="USD" buySell="SELL" ibOrderID="S11" levelOfDetail="EXECUTION" />
              <!-- Unmatched exit with no open trade in DB -->
              <Trade assetCategory="STK" symbol="ORPH" conid="444" isin="US0000000444" listingExchange="NYSE" currency="USD" fxRateToBase="0.90" tradeDate="20261014" dateTime="20261014;130000" quantity="-100" tradePrice="45.00" cost="-4000" fifoPnlRealized="500" ibCommission="-1.20" ibCommissionCurrency="USD" buySell="SELL" ibOrderID="S12" levelOfDetail="EXECUTION" />
              <!-- Open buy matching existing manual trade (possible duplicate) + exact ibkrRef duplicate -->
              <Trade assetCategory="STK" symbol="NVDA" conid="555" isin="US67066G1040" listingExchange="NASDAQ" currency="USD" fxRateToBase="0.91" tradeDate="2026-11-11" dateTime="20261111;140000" quantity="100" tradePrice="160.0" ibCommission="-1.0" ibCommissionCurrency="USD" buySell="BUY" ibOrderID="B99" levelOfDetail="EXECUTION" />
              <Trade assetCategory="STK" symbol="CRX" conid="666" isin="US0000000666" listingExchange="NASDAQ" currency="USD" fxRateToBase="0.92" tradeDate="20261130" dateTime="20261130;120000" quantity="50" tradePrice="120.0" ibCommission="-1.0" ibCommissionCurrency="USD" buySell="BUY" ibOrderID="B100" levelOfDetail="EXECUTION" />
            </Trades>
          </FlexStatement>
        </FlexStatements>
      </FlexQueryResponse>
    `;

    const securities: SecurityRecord[] = [
      makeSecurity({ id: 10, ticker: "PBRX", isin: "US0000000333" }),
      makeSecurity({ id: 11, ticker: "NVDA", isin: "US67066G1040" }),
      makeSecurity({ id: 12, ticker: "CRX", isin: "US0000000666" }),
    ];

    const trades: TradeRecord[] = [
      makeTrade({
        id: 21,
        securityId: 10,
        ticker: "PBRX",
        startDate: "2026-09-10",
        shares: 600,
        buyPrice: 20,
        initialStopLoss: 18.5,
      }),
      makeTrade({
        id: 22,
        securityId: 11,
        ticker: "NVDA",
        startDate: "2026-11-11",
        shares: 100,
        buyPrice: 160,
        initialStopLoss: 141.9,
      }),
      makeTrade({
        id: 23,
        securityId: 12,
        ticker: "CRX",
        startDate: "2026-11-30",
        shares: 50,
        buyPrice: 120,
        initialStopLoss: 110,
        ibkrRef: "ibkr:v1:666:B100#open0",
      }),
    ];

    const parsed = parseIbkrFlexXml(xml);
    const orders = aggregateIbkrOrders(parsed.executions);
    const rawCandidates = reconstructIbkrCandidates(orders);
    const reconciled = reconcileIbkrCandidates(rawCandidates, trades, securities);

    const pbrSells = reconciled
      .filter((c) => c.resolvedTicker === "PBRX")
      .sort((a, b) => (a.endDate || "").localeCompare(b.endDate || ""));
    assert.equal(pbrSells.length, 2);
    assert.equal(pbrSells[0].kind, "TRIM_EXISTING");
    assert.equal(pbrSells[0].matchedOpenTradeId, 21);
    assert.equal(pbrSells[1].kind, "CLOSE_EXISTING");
    assert.equal(pbrSells[1].matchedOpenTradeId, 21);

    const orphan = reconciled.find((c) => c.resolvedTicker === "ORPH")!;
    assert.equal(orphan.kind, "UNMATCHED_EXIT");
    assert.equal(orphan.inferredBuyPrice, 40);

    const nvda = reconciled.find((c) => c.resolvedTicker === "NVDA")!;
    assert.equal(nvda.duplicateStatus, "POSSIBLE");
    assert.equal(nvda.duplicateTradeId, 22);

    const crx = reconciled.find((c) => c.resolvedTicker === "CRX")!;
    assert.equal(crx.duplicateStatus, "EXACT");
    assert.equal(crx.duplicateTradeId, 23);
  });
});
