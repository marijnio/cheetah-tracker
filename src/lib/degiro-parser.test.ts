import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { getDegiroYahooSuffix } from "./ticker-mapper";
import {
  aggregateIbkrOrders,
  formatIbkrCommissionNote,
  reconcileIbkrCandidates,
  reconstructIbkrCandidates,
} from "./ibkr-parser";
import {
  parseDegiroDate,
  parseDegiroTransactionsCsv,
  parseEuropeanOrUsNumber,
} from "./degiro-parser";
import type { SecurityRecord, TradeRecord } from "./db/schema";

function makeSecurity(overrides: Partial<SecurityRecord>): SecurityRecord {
  const now = "2026-10-01T00:00:00.000Z";
  return {
    id: 1,
    ticker: "BRK-B",
    name: "Berkshire Hathaway",
    isin: "US0846707026",
    gicsSector: "Financials",
    currency: "USD",
    quoteProvider: "YAHOO",
    latestPrice: 500,
    previousClose: 498,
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
    ticker: "FLOW.AS",
    gicsSector: "Financials",
    startDate: "2025-04-01",
    endDate: null,
    shares: 200,
    buyPrice: 30,
    sellPrice: null,
    currency: "EUR",
    initialStopLoss: 27,
    stopMoved: false,
    trimmedAt2R: false,
    manualLatestPrice: null,
    entryFxRateToEur: 1.0,
    fxRateToEur: 1.0,
    positionGroupId: null,
    ibkrRef: null,
    notes: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe("getDegiroYahooSuffix & DEGIRO primitives", () => {
  it("maps DEGIRO reference exchanges to expected Yahoo suffixes", () => {
    assert.deepEqual(getDegiroYahooSuffix("EAM", "XAMS"), {
      suffix: ".AS",
      defaultCurrency: "EUR",
    });
    assert.deepEqual(getDegiroYahooSuffix("XET", "XETA"), {
      suffix: ".DE",
      defaultCurrency: "EUR",
    });
    assert.deepEqual(getDegiroYahooSuffix("NSY", "CDED"), {
      suffix: "",
      defaultCurrency: "USD",
    });
    assert.deepEqual(getDegiroYahooSuffix("NDQ", null), {
      suffix: "",
      defaultCurrency: "USD",
    });
    assert.deepEqual(getDegiroYahooSuffix("LSE", null), {
      suffix: ".L",
      defaultCurrency: "GBP",
    });
    assert.deepEqual(getDegiroYahooSuffix("EPA", null), {
      suffix: ".PA",
      defaultCurrency: "EUR",
    });
    assert.deepEqual(getDegiroYahooSuffix("STO", null), {
      suffix: ".ST",
      defaultCurrency: "SEK",
    });
  });

  it("parses European comma decimals, US dot decimals, and DD-MM-YYYY dates", () => {
    assert.equal(parseEuropeanOrUsNumber('"533,0300"'.replace(/"/g, "")), 533.03);
    assert.equal(parseEuropeanOrUsNumber("1.234,56"), 1234.56);
    assert.equal(parseEuropeanOrUsNumber("1,234.56"), 1234.56);
    assert.equal(parseEuropeanOrUsNumber("-5,86"), -5.86);
    assert.equal(parseEuropeanOrUsNumber("533.03"), 533.03);
    assert.equal(parseDegiroDate("28-04-2025"), "2025-04-28");
    assert.equal(parseDegiroDate("28/04/2025"), "2025-04-28");
  });
});

describe("parseDegiroTransactionsCsv", () => {
  it("parses inverted FX rates, partial fills by Order ID, EUR fees, and FIFO trims", () => {
    const csv = `\uFEFFDate,Time,Product,ISIN,Reference exchange,Venue,Quantity,Price,,Local value,,Value EUR,Exchange rate,AutoFX Fee,Transaction and/or third party fees EUR,Total EUR,Order ID
28-04-2025,17:27,ALPHA CORP,US0000000001,NSY,CDED,-5,"533,0300",USD,"2665,15",USD,"2342,59","1,1377","-5,86",,"2336,73",ord-sell-1
28-04-2025,17:27,ALPHA CORP,US0000000001,NSY,CDED,-1,"533,1000",USD,"533,10",USD,"468,58","1,1377","-1,17","-2,00","465,41",ord-sell-1
24-04-2025,17:26,ALPHA CORP,US0000000001,NSY,JNST,6,"529,7000",USD,"-3178,20",USD,"-2797,73","1,1360","-6,99","-2,00","-2806,72",ord-buy-1
28-04-2025,09:04,BETA ETN,DE0000000002,XET,XETA,-62,"44,5420",EUR,"2761,60",EUR,"2761,60","0,0000","0,00","-3,00","2758,60",ord-sell-b2
24-04-2025,17:25,BETA ETN,DE0000000002,XET,XETA,-63,"43,7620",EUR,"2757,01",EUR,"2757,01","0,0000","0,00","-3,00","2754,01",ord-sell-b1
23-04-2025,11:47,BETA ETN,DE0000000002,XET,XETA,125,"43,9500",EUR,"-5493,75",EUR,"-5493,75","0,0000","0,00","-3,00","-5496,75",ord-buy-b1
`;

    const parsed = parseDegiroTransactionsCsv(csv, {
      US0000000001: "ALPH",
      DE0000000002: "BETA.DE",
    });

    assert.equal(parsed.statement.broker, "DEGIRO");
    assert.equal(parsed.statement.fromDate, "2025-04-23");
    assert.equal(parsed.statement.toDate, "2025-04-28");
    assert.equal(parsed.executions.length, 6);

    const orders = aggregateIbkrOrders(parsed.executions);
    const candidates = reconstructIbkrCandidates(orders, "DEGIRO");
    assert.equal(candidates.length, 3);

    const alpha = candidates.find((c) => c.resolvedTicker === "ALPH")!;
    assert.equal(alpha.kind, "CLOSED_ROUND_TRIP");
    assert.equal(alpha.shares, 6);
    assert.equal(alpha.startDate, "2025-04-24");
    assert.equal(alpha.endDate, "2025-04-28");
    assert.equal(alpha.rawBuyPrice, 529.7);
    assert.ok(Math.abs((alpha.rawSellPrice ?? 0) - 533.041667) < 1e-4);
    assert.ok(Math.abs(alpha.entryFxRateToEur - 1 / 1.136) < 1e-5);
    assert.ok(Math.abs(alpha.exitFxRateToEur - 1 / 1.1377) < 1e-5);
    assert.equal(alpha.entryCommission, 8.99);
    assert.equal(alpha.exitCommission, 9.03);
    assert.equal(alpha.commissionCurrency, "EUR");
    assert.ok(alpha.netBuyPrice !== null && alpha.netBuyPrice > alpha.rawBuyPrice!);
    assert.ok(alpha.netSellPrice !== null && alpha.netSellPrice < alpha.rawSellPrice!);
    assert.equal(
      formatIbkrCommissionNote(
        alpha.entryCommission,
        alpha.exitCommission,
        alpha.commissionCurrency,
        false,
        "DEGIRO"
      ),
      "DEGIRO Import • Fees: €8.99 entry, €9.03 exit"
    );

    const betaSlices = candidates
      .filter((c) => c.resolvedTicker === "BETA.DE")
      .sort((a, b) => (a.endDate || "").localeCompare(b.endDate || ""));
    assert.equal(betaSlices.length, 2);
    assert.equal(betaSlices[0].shares, 63);
    assert.equal(betaSlices[1].shares, 62);
    assert.equal(betaSlices[0].entryFxRateToEur, 1.0);
    assert.ok(betaSlices[0].positionGroupKey);
    assert.equal(betaSlices[0].positionGroupKey, betaSlices[1].positionGroupKey);
    assert.ok(betaSlices[0].ibkrRef.startsWith("degiro:v1:"));
  });

  it("supports Dutch DEGIRO headers, existing open-trade matching, and exact duplicate detection", () => {
    const csv = `Datum,Tijd,Product,ISIN,Referentiebeurs,Handelsplaats,Aantal,Koers,,Lokale waarde,,Waarde EUR,Wisselkoers,AutoFX Kosten,Transactiekosten,Totaal EUR,Ordernummer
23-04-2025,09:00,FLOW TEST,BMG000000003,EAM,XAMS,-100,"29,7600",EUR,"2976,00",EUR,"2976,00","0,0000","0,00","-3,00","2973,00",ord-dutch-1
25-04-2025,10:00,FLOW TEST,BMG000000003,EAM,XAMS,-100,"30,5000",EUR,"3050,00",EUR,"3050,00","0,0000","0,00","-3,00","3047,00",ord-dutch-2
`;
    const parsed = parseDegiroTransactionsCsv(csv, { BMG000000003: "FLOW.AS" });
    const orders = aggregateIbkrOrders(parsed.executions);
    const raw = reconstructIbkrCandidates(orders, "DEGIRO");

    const openTrades: TradeRecord[] = [
      makeTrade({ id: 50, securityId: 5, ticker: "FLOW.AS", shares: 200 }),
    ];
    const secs: SecurityRecord[] = [
      makeSecurity({
        id: 5,
        ticker: "FLOW.AS",
        isin: "BMG000000003",
        currency: "EUR",
      }),
    ];

    const reconciled = reconcileIbkrCandidates(raw, openTrades, secs).sort(
      (a, b) => (a.endDate || "").localeCompare(b.endDate || "")
    );
    assert.equal(reconciled[0].kind, "TRIM_EXISTING");
    assert.equal(reconciled[0].matchedOpenTradeId, 50);
    assert.equal(reconciled[1].kind, "CLOSE_EXISTING");
    assert.equal(reconciled[1].matchedOpenTradeId, 50);

    const existingWithDup: TradeRecord[] = [
      ...openTrades,
      makeTrade({
        id: 51,
        securityId: 5,
        ticker: "FLOW.AS",
        endDate: "2025-04-23",
        shares: 100,
        sellPrice: 29.76,
        ibkrRef: reconciled[0].ibkrRef,
      }),
    ];
    const dupCheck = reconcileIbkrCandidates(raw, existingWithDup, secs);
    assert.equal(
      dupCheck.find((c) => c.endDate === "2025-04-23")?.duplicateStatus,
      "EXACT"
    );
  });
});
