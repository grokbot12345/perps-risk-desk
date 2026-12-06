import { formatBase, formatUsd } from "./format";
import {
  bornLiquidated,
  distanceToLiquidation,
  fillPrice,
  fundingPayment,
  initialMargin,
  liquidationPrice,
  maxBaseForRisk,
  slippageBps,
} from "./risk";
import type { DeskMarket, Side } from "./types";

export interface RiskRules {
  /** Fraction of equity that one trade may post as margin plus open fee. */
  maxRiskPerTrade: number;
  /** Fraction of the UTC day's starting equity. Blocks new trades when loss reaches it. */
  dailyLossStop: number;
  /** Peak-to-trough fraction. Stays on until the trader resets it. */
  maxDrawdownHalt: number;
}

export const DEFAULT_RULES: RiskRules = {
  maxRiskPerTrade: 0.01,
  dailyLossStop: 0.03,
  maxDrawdownHalt: 0.1,
};

export interface PaperPosition {
  id: string;
  marketId: string;
  venueLabel: string;
  symbol: string;
  base: string;
  side: Side;
  baseSize: number;
  entryPrice: number;
  leverage: number;
  margin: number;
  openFee: number;
  maintenanceMarginRatio: number;
  takerFee: number;
  slippageFloorBps: number;
  slippageCapBps: number;
  liquidityUsd: number | null;
  fundingMode: DeskMarket["fundingMode"];
  hourlyLongPays: number | null;
  longBorrowHourly: number | null;
  shortBorrowHourly: number | null;
  openedAt: number;
  lastFundingAt: number;
  lastMark: number;
  fundingPaid: number;
}

export interface BlotterRow {
  id: string;
  ts: number;
  text: string;
  tone: "info" | "good" | "warn" | "bad";
}

export interface CurvePoint {
  ts: number;
  equity: number;
}

export interface PaperBook {
  version: 1;
  startingEquity: number;
  cash: number;
  rules: RiskRules;
  dayKey: string;
  dayStartEquity: number;
  peakEquity: number;
  drawdownHalt: boolean;
  positions: PaperPosition[];
  blotter: BlotterRow[];
  curve: CurvePoint[];
}

export interface OrderPreview {
  fillPrice: number;
  notional: number;
  openFee: number;
  margin: number;
  slippageBps: number;
  liquidationPrice: number | null;
  distance: number | null;
  fundingPerDay: number;
  riskFraction: number;
  maxBase: number;
  blocks: string[];
  warnings: string[];
}

export function utcDay(tsMs: number): string {
  return new Date(tsMs).toISOString().slice(0, 10);
}

export function freshBook(startingEquity = 10_000, now = Date.now()): PaperBook {
  const equity = startingEquity > 0 ? startingEquity : 10_000;
  return {
    version: 1,
    startingEquity: equity,
    cash: equity,
    rules: { ...DEFAULT_RULES },
    dayKey: utcDay(now),
    dayStartEquity: equity,
    peakEquity: equity,
    drawdownHalt: false,
    positions: [],
    blotter: [
      {
        id: "open-book",
        ts: now,
        text: `Paper book opened at $${equity.toLocaleString("en-US")}. No wallet. No orders.`,
        tone: "info",
      },
    ],
    curve: [{ ts: now, equity }],
  };
}

export function unrealizedPnl(position: PaperPosition, mark = position.lastMark): number {
  const sign = position.side === "long" ? 1 : -1;
  return sign * position.baseSize * (mark - position.entryPrice);
}

export function bookEquity(book: PaperBook): number {
  let equity = book.cash;
  for (const position of book.positions) {
    equity += position.margin + unrealizedPnl(position);
  }
  return equity;
}

export function bookDrawdown(book: PaperBook): number {
  const equity = bookEquity(book);
  if (!(book.peakEquity > 0)) return 0;
  return Math.max(0, (book.peakEquity - equity) / book.peakEquity);
}

export function dailyPnl(book: PaperBook): number {
  return bookEquity(book) - book.dayStartEquity;
}

export function dailyStopActive(book: PaperBook): boolean {
  const loss = -dailyPnl(book);
  return book.dayStartEquity > 0 && loss >= book.dayStartEquity * book.rules.dailyLossStop;
}

function note(book: PaperBook, ts: number, text: string, tone: BlotterRow["tone"]): PaperBook {
  return {
    ...book,
    blotter: [{ id: `${ts}-${book.blotter.length}-${text.slice(0, 12)}`, ts, text, tone }, ...book.blotter].slice(0, 80),
  };
}

function pushCurve(book: PaperBook, ts: number): PaperBook {
  const equity = bookEquity(book);
  const last = book.curve[book.curve.length - 1];
  if (last && ts - last.ts < 15_000 && Math.abs(last.equity - equity) < 0.005) return book;
  return { ...book, curve: [...book.curve, { ts, equity }].slice(-500) };
}

function applyHaltFlags(book: PaperBook, now: number): PaperBook {
  let next = book;
  const equity = bookEquity(next);
  if (equity > next.peakEquity) next = { ...next, peakEquity: equity };
  const dd = bookDrawdown(next);
  if (!next.drawdownHalt && dd >= next.rules.maxDrawdownHalt - 1e-12) {
    next = note(
      { ...next, drawdownHalt: true },
      now,
      `Drawdown halt. Equity is ${(dd * 100).toFixed(1)}% under the peak, past the ${(next.rules.maxDrawdownHalt * 100).toFixed(0)}% rule. New trades stay off until you reset it.`,
      "bad",
    );
  }
  if (dailyStopActive(next)) {
    const already = next.blotter.some((row) => row.text.startsWith("Daily loss stop") && utcDay(row.ts) === utcDay(now));
    if (!already) {
      next = note(
        next,
        now,
        `Daily loss stop. Down ${Math.abs(dailyPnl(next)).toFixed(2)} against today's start. New trades stay off until the next UTC day.`,
        "warn",
      );
    }
  }
  return next;
}

export interface Quote {
  marketId: string;
  mark: number;
  hourlyLongPays: number | null;
  longBorrowHourly: number | null;
  shortBorrowHourly: number | null;
}

export function markToMarket(book: PaperBook, quotes: Quote[], now: number): PaperBook {
  let next: PaperBook = { ...book, positions: book.positions.map((position) => ({ ...position })) };
  const quoteById = new Map(quotes.map((quote) => [quote.marketId, quote]));
  const survivors: PaperPosition[] = [];

  for (const position of next.positions) {
    const quote = quoteById.get(position.marketId);
    if (!quote || !(quote.mark > 0)) {
      survivors.push(position);
      continue;
    }
    const last = position.lastFundingAt > 0 && position.lastFundingAt <= now ? position.lastFundingAt : now;
    const hours = Math.min(24 * 7, Math.max(0, (now - last) / 3_600_000));
    if (hours >= 6) {
      next = note(
        next,
        now,
        `Accrued ${hours.toFixed(1)}h of funding on ${position.symbol} at the current rate. The desk was closed, so this is not the path of rates in between.`,
        "warn",
      );
    }
    const payment = fundingPayment({
      side: position.side,
      baseSize: position.baseSize,
      markPrice: quote.mark,
      hours,
      mode: position.fundingMode,
      hourlyLongPays: quote.hourlyLongPays,
      longBorrowHourly: quote.longBorrowHourly,
      shortBorrowHourly: quote.shortBorrowHourly,
    });
    next.cash -= payment;
    position.fundingPaid += payment;
    position.lastFundingAt = now;
    position.lastMark = quote.mark;
    position.hourlyLongPays = quote.hourlyLongPays;
    position.longBorrowHourly = quote.longBorrowHourly;
    position.shortBorrowHourly = quote.shortBorrowHourly;

    const liq = liquidationPrice({
      side: position.side,
      entryPrice: position.entryPrice,
      baseSize: position.baseSize,
      margin: Math.max(0, position.margin - position.openFee),
      maintenanceMarginRatio: position.maintenanceMarginRatio,
    });
    const through =
      liq != null && (position.side === "long" ? quote.mark <= liq : quote.mark >= liq);
    if (through && liq != null) {
      const sign = position.side === "long" ? 1 : -1;
      const pnl = sign * position.baseSize * (liq - position.entryPrice);
      const closeFee = position.baseSize * liq * position.takerFee;
      const returned = position.margin + pnl - closeFee;
      next.cash += Math.max(0, returned);
      next = note(
        next,
        now,
        `Liquidated ${position.side} ${position.baseSize} ${position.base} at ${liq.toFixed(4)}. Posted margin does not come back past maintenance. Paper only.`,
        "bad",
      );
      continue;
    }
    survivors.push(position);
  }

  next = { ...next, positions: survivors };
  if (next.dayKey !== utcDay(now)) {
    next = applyHaltFlags(next, now);
    const equity = bookEquity(next);
    next = {
      ...next,
      dayKey: utcDay(now),
      dayStartEquity: equity,
    };
  }
  next = applyHaltFlags(next, now);
  return pushCurve(next, now);
}

export function previewOrder(input: {
  book: PaperBook;
  market: DeskMarket;
  side: Side;
  baseSize: number;
  leverage: number;
  entryPrice: number;
  markPrice: number;
}): OrderPreview {
  const { book, market, side, baseSize, leverage, entryPrice, markPrice } = input;
  const blocks: string[] = [];
  const warnings: string[] = [];
  const equity = bookEquity(book);
  const slip = slippageBps({
    notionalUsd: Math.max(0, baseSize) * (entryPrice > 0 ? entryPrice : 0),
    liquidityUsd: side === "long" ? market.longLiquidityUsd : market.shortLiquidityUsd,
    floorBps: market.slippageFloorBps,
    capBps: market.slippageCapBps,
  });
  const fill = entryPrice > 0 ? fillPrice({ side, mark: entryPrice, slippageBps: slip }) : NaN;
  const notional = baseSize > 0 && fill > 0 ? baseSize * fill : 0;
  const openFee = notional * Math.max(0, market.takerFee);
  const margin = initialMargin(notional, leverage) ?? 0;
  const marginAfterFee = Math.max(0, margin - openFee);
  const liq = liquidationPrice({
    side,
    entryPrice: fill,
    baseSize,
    margin: marginAfterFee,
    maintenanceMarginRatio: market.maintenanceMarginRatio,
  });
  const distance = distanceToLiquidation(side, fill, liq);
  const perDay = fundingPayment({
    side,
    baseSize: baseSize > 0 ? baseSize : 0,
    markPrice: fill > 0 ? fill : 0,
    hours: 24,
    mode: market.fundingMode,
    hourlyLongPays: market.hourlyLongPays,
    longBorrowHourly: market.longBorrowHourly,
    shortBorrowHourly: market.shortBorrowHourly,
  });
  const riskFraction = equity > 0 ? (margin + openFee) / equity : Infinity;
  const maxBase = maxBaseForRisk({
    equity,
    riskFraction: book.rules.maxRiskPerTrade,
    price: markPrice > 0 ? markPrice : entryPrice,
    leverage,
    takerFee: market.takerFee,
  });

  if (!(baseSize > 0)) blocks.push("Size has to be greater than zero.");
  if (!(leverage >= 1) || leverage > market.maxLeverage + 1e-9) {
    blocks.push(`Leverage has to sit between 1x and ${market.maxLeverage}x on this market.`);
  }
  if (!(entryPrice > 0) || !(markPrice > 0)) blocks.push("Need a live mark and an entry price.");
  if (markPrice > 0 && entryPrice > 0 && Math.abs(entryPrice - markPrice) / markPrice > 0.005) {
    blocks.push("Entry is more than 50 bps from the live mark. Reset it to paper a fill. The calculator will not invent a better price.");
  }
  if (notional > 0 && bornLiquidated({
    notional,
    margin,
    openFee,
    maintenanceMarginRatio: market.maintenanceMarginRatio,
  })) {
    blocks.push("This leverage is born liquidated under the desk maintenance assumption. Lower it.");
  }
  if (equity <= 0) blocks.push("Paper equity is exhausted.");
  if (margin + openFee > equity + 1e-8) blocks.push("Margin plus the open fee is larger than paper equity.");
  if (Number.isFinite(riskFraction) && riskFraction > book.rules.maxRiskPerTrade + 1e-12) {
    blocks.push(
      `Risk is ${(riskFraction * 100).toFixed(2)}% of equity. The rule is ${(book.rules.maxRiskPerTrade * 100).toFixed(2)}%.`,
    );
  }
  if (book.drawdownHalt) blocks.push("Drawdown halt is on. Reset it on the paper book before adding risk.");
  if (dailyStopActive(book)) blocks.push("Daily loss stop is on. New paper trades wait for the next UTC day.");

  if ((market.volume24hUsd ?? Infinity) < 100_000) {
    warnings.push("24h volume on this market is under $100k. The slippage cap is there because the book is thin.");
  }
  if (leverage >= 10) warnings.push("10x and above leaves a short path to liquidation. The distance figure is the one to read.");
  if (margin > 0 && perDay > 0 && perDay > 0.01 * margin) {
    warnings.push("Funding costs more than 1% of posted margin per day at the current rate.");
  }
  if (distance != null && distance < 0.03) warnings.push("Liquidation is under 3% away from the fill.");
  if (perDay < 0) warnings.push("You would receive funding at the current print. That rate changes every hour.");

  return {
    fillPrice: fill,
    notional,
    openFee,
    margin,
    slippageBps: slip,
    liquidationPrice: liq,
    distance,
    fundingPerDay: perDay,
    riskFraction,
    maxBase,
    blocks,
    warnings,
  };
}

export function openPosition(
  book: PaperBook,
  input: {
    market: DeskMarket;
    side: Side;
    baseSize: number;
    leverage: number;
    entryPrice: number;
    markPrice: number;
    now: number;
    id?: string;
  },
): { ok: true; book: PaperBook } | { ok: false; reason: string; book: PaperBook } {
  const preview = previewOrder({ book, ...input });
  if (preview.blocks.length > 0) {
    return { ok: false, reason: preview.blocks[0]!, book };
  }
  const position: PaperPosition = {
    id: input.id ?? `pos-${input.now}`,
    marketId: input.market.id,
    venueLabel: input.market.venueLabel,
    symbol: input.market.symbol,
    base: input.market.base,
    side: input.side,
    baseSize: input.baseSize,
    entryPrice: preview.fillPrice,
    leverage: input.leverage,
    margin: preview.margin,
    openFee: preview.openFee,
    maintenanceMarginRatio: input.market.maintenanceMarginRatio,
    takerFee: input.market.takerFee,
    slippageFloorBps: input.market.slippageFloorBps,
    slippageCapBps: input.market.slippageCapBps,
    liquidityUsd: input.side === "long" ? input.market.longLiquidityUsd : input.market.shortLiquidityUsd,
    fundingMode: input.market.fundingMode,
    hourlyLongPays: input.market.hourlyLongPays,
    longBorrowHourly: input.market.longBorrowHourly,
    shortBorrowHourly: input.market.shortBorrowHourly,
    openedAt: input.now,
    lastFundingAt: input.now,
    lastMark: preview.fillPrice,
    fundingPaid: 0,
  };
  let next: PaperBook = {
    ...book,
    cash: book.cash - preview.margin - preview.openFee,
    positions: [...book.positions, position],
  };
  const payWord = preview.fundingPerDay > 0 ? "pay" : "receive";
  next = note(
    next,
    input.now,
    `Paper ${input.side} ${formatBase(input.baseSize)} ${input.market.base} on ${input.market.venueLabel} @ ${preview.fillPrice.toFixed(4)}. Fee ${formatUsd(preview.openFee)}. Margin ${formatUsd(preview.margin)}. Funding about ${formatUsd(Math.abs(preview.fundingPerDay))}/day you ${payWord}.`,
    "good",
  );
  next = applyHaltFlags(next, input.now);
  return { ok: true, book: pushCurve(next, input.now) };
}

export function closePosition(book: PaperBook, positionId: string, mark: number, now: number): PaperBook {
  const position = book.positions.find((item) => item.id === positionId);
  if (!position || !(mark > 0)) return book;
  const slip = slippageBps({
    notionalUsd: position.baseSize * mark,
    liquidityUsd: position.liquidityUsd,
    floorBps: position.slippageFloorBps,
    capBps: position.slippageCapBps,
  });
  const exit = fillPrice({ side: position.side, mark, slippageBps: slip, closing: true });
  const sign = position.side === "long" ? 1 : -1;
  const pnl = sign * position.baseSize * (exit - position.entryPrice);
  const closeFee = position.baseSize * exit * position.takerFee;
  let next: PaperBook = {
    ...book,
    cash: book.cash + position.margin + pnl - closeFee,
    positions: book.positions.filter((item) => item.id !== positionId),
  };
  const net = pnl - closeFee - position.openFee - position.fundingPaid;
  next = note(
    next,
    now,
    `Closed ${position.side} ${position.symbol} @ ${exit.toFixed(4)}. Price PnL $${pnl.toFixed(2)}, close fee $${closeFee.toFixed(2)}, funding paid $${position.fundingPaid.toFixed(2)}. Net $${net.toFixed(2)}.`,
    net >= 0 ? "good" : "warn",
  );
  next = applyHaltFlags(next, now);
  return pushCurve(next, now);
}

export function resetDrawdownHalt(book: PaperBook, now: number): PaperBook {
  const equity = bookEquity(book);
  const next = note(
    { ...book, drawdownHalt: false, peakEquity: equity },
    now,
    "Drawdown halt reset. The peak is now current equity. Resetting a halt is how a desk hides a loss from itself.",
    "warn",
  );
  return pushCurve(next, now);
}

export function updateRules(book: PaperBook, rules: RiskRules): PaperBook {
  return {
    ...book,
    rules: {
      maxRiskPerTrade: clampRule(rules.maxRiskPerTrade, 0.001, 0.2),
      dailyLossStop: clampRule(rules.dailyLossStop, 0.005, 0.5),
      maxDrawdownHalt: clampRule(rules.maxDrawdownHalt, 0.01, 0.8),
    },
  };
}

function clampRule(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function quotesFromMarkets(markets: DeskMarket[]): Quote[] {
  return markets.map((market) => ({
    marketId: market.id,
    mark: market.mark,
    hourlyLongPays: market.hourlyLongPays,
    longBorrowHourly: market.longBorrowHourly,
    shortBorrowHourly: market.shortBorrowHourly,
  }));
}
