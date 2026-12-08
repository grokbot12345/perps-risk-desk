"use client";

import { useEffect, useState } from "react";
import { floorToStep, formatApr, formatBps, formatPctFromFraction, formatPx, formatUsd, roundPrice } from "@/lib/format";
import { previewOrder, updateRules, type PaperBook } from "@/lib/paper";
import type { DeskMarket, Side } from "@/lib/types";

/**
 * Size that fits the book's per-trade risk rule at the live mark. This is the
 * same calculation the "Size to the risk rule" button always used: previewOrder's
 * maxBase, 2% of headroom, floored to the market's size step.
 */
function sizeToRiskRule(book: PaperBook, market: DeskMarket, side: Side, leverage: number): number {
  const entryPrice = roundPrice(market.mark);
  const { maxBase } = previewOrder({
    book,
    market,
    side,
    baseSize: 1,
    leverage,
    entryPrice,
    markPrice: market.mark,
  });
  const step = market.base === "BTC" ? 0.0001 : market.base === "ETH" ? 0.001 : 0.01;
  return floorToStep(maxBase * 0.98, step);
}

export function Risk({
  market,
  book,
  setBook,
  onPaper,
}: {
  market: DeskMarket | null;
  book: PaperBook;
  setBook: (book: PaperBook) => void;
  onPaper: (order: { side: Side; baseSize: number; leverage: number; entryPrice: number }) => void;
}) {
  const [side, setSide] = useState<Side>("long");
  const [size, setSize] = useState(1);
  const [leverage, setLeverage] = useState(3);
  const [entry, setEntry] = useState<number | null>(null);
  const [entryDirty, setEntryDirty] = useState(false);

  useEffect(() => {
    if (!market) return;
    setEntryDirty(false);
    setEntry(roundPrice(market.mark));
    const nextLeverage = Math.min(leverage, market.maxLeverage);
    setLeverage(nextLeverage);
    setSize(sizeToRiskRule(book, market, side, nextLeverage));
  }, [market?.id]);

  useEffect(() => {
    if (!market || entryDirty) return;
    setEntry(roundPrice(market.mark));
  }, [market?.mark, entryDirty, market]);

  if (!market || entry == null) {
    return <p className="note">Pick a market from the live panel.</p>;
  }

  const order = { side, baseSize: size, leverage, entryPrice: entry };
  const preview = previewOrder({
    book,
    market,
    side,
    baseSize: size,
    leverage,
    entryPrice: entry,
    markPrice: market.mark,
  });
  const riskPct = Number.isFinite(preview.riskFraction) ? preview.riskFraction : 0;
  const meterClass = riskPct > book.rules.maxRiskPerTrade ? "bad" : riskPct > book.rules.maxRiskPerTrade * 0.7 ? "warn" : "";
  const fundingClass = preview.fundingPerDay > 0 ? "pay" : "receive";

  return (
    <div className="split">
      <form
        className="card"
        onSubmit={(event) => {
          event.preventDefault();
          if (preview.blocks.length === 0) onPaper(order);
        }}
      >
        <h2>
          {market.venueLabel} {market.symbol}
        </h2>
        <p className="note">Paper equity is the book, marked on the last public print. This form cannot send an order.</p>
        <label>
          Side
          <select value={side} onChange={(event) => setSide(event.target.value as Side)} data-testid="side">
            <option value="long">Long</option>
            <option value="short">Short</option>
          </select>
        </label>
        <label>
          Size ({market.base})
          <input
            data-testid="size"
            type="number"
            min={0}
            step="any"
            value={Number.isFinite(size) ? size : 0}
            onChange={(event) => setSize(Number(event.target.value))}
          />
        </label>
        <label>
          Leverage {leverage.toFixed(1)}x
          <input
            data-testid="leverage"
            type="range"
            min={1}
            max={market.maxLeverage}
            step={0.5}
            value={leverage}
            onChange={(event) => setLeverage(Number(event.target.value))}
          />
        </label>
        <label>
          Entry for the calculator
          <input
            data-testid="entry"
            type="number"
            min={0}
            step="any"
            value={entry}
            onChange={(event) => {
              setEntryDirty(true);
              setEntry(Number(event.target.value));
            }}
          />
        </label>
        <div className="row-actions">
          <button
            type="button"
            className="btn ghost"
            onClick={() => {
              setEntryDirty(false);
              setEntry(roundPrice(market.mark));
            }}
          >
            Reset entry to live mark
          </button>
          <button
            type="button"
            className="btn ghost"
            onClick={() => setSize(sizeToRiskRule(book, market, side, leverage))}
          >
            Size to the risk rule
          </button>
        </div>
        <h3 style={{ marginTop: 18 }}>Rules</h3>
        <label>
          Max risk per trade ({(book.rules.maxRiskPerTrade * 100).toFixed(1)}% of equity)
          <input
            type="range"
            min={0.1}
            max={5}
            step={0.1}
            value={book.rules.maxRiskPerTrade * 100}
            onChange={(event) =>
              setBook(updateRules(book, { ...book.rules, maxRiskPerTrade: Number(event.target.value) / 100 }))
            }
          />
        </label>
        <label>
          Daily loss stop ({(book.rules.dailyLossStop * 100).toFixed(1)}%)
          <input
            type="range"
            min={0.5}
            max={20}
            step={0.5}
            value={book.rules.dailyLossStop * 100}
            onChange={(event) =>
              setBook(updateRules(book, { ...book.rules, dailyLossStop: Number(event.target.value) / 100 }))
            }
          />
        </label>
        <label>
          Max drawdown halt ({(book.rules.maxDrawdownHalt * 100).toFixed(0)}%)
          <input
            type="range"
            min={1}
            max={40}
            step={1}
            value={book.rules.maxDrawdownHalt * 100}
            onChange={(event) =>
              setBook(updateRules(book, { ...book.rules, maxDrawdownHalt: Number(event.target.value) / 100 }))
            }
          />
        </label>
      </form>

      <div className="card">
        <div className="metrics">
          <div className="metric">
            <div className="k">Liquidation</div>
            <div className="v num" data-testid="liq-price">
              {formatPx(preview.liquidationPrice)}
            </div>
            <div className="s">
              {preview.distance == null ? "—" : `${(preview.distance * 100).toFixed(2)}% from the slipped fill`}
            </div>
          </div>
          <div className="metric">
            <div className="k">Funding per day</div>
            <div className={`v num ${fundingClass}`} data-testid="funding-day">
              {preview.fundingPerDay > 0 ? "Pay " : preview.fundingPerDay < 0 ? "Receive " : ""}
              {formatUsd(Math.abs(preview.fundingPerDay))}
            </div>
            <div className="s">
              {market.fundingMode === "borrow"
                ? `Borrow ${formatApr(side === "long" ? market.longBorrowHourly : market.shortBorrowHourly)} APR`
                : `Signed funding ${formatApr(market.hourlyLongPays)} longs pay`}
            </div>
          </div>
          <div className="metric">
            <div className="k">Risk this trade</div>
            <div className="v num">{formatPctFromFraction(Number.isFinite(preview.riskFraction) ? preview.riskFraction : null)}</div>
            <div className={`meter ${meterClass}`}>
              <span style={{ width: `${Math.min(100, riskPct * 100 * 4)}%` }} />
            </div>
            <div className="s">Margin {formatUsd(preview.margin)} + fee {formatUsd(preview.openFee)}</div>
          </div>
          <div className="metric">
            <div className="k">Fill used</div>
            <div className="v num">{formatPx(preview.fillPrice)}</div>
            <div className="s">
              Live mark {formatPx(market.mark)} · slip {formatBps(preview.slippageBps, 1)} · fee {(market.takerFee * 100).toFixed(3)}%
            </div>
          </div>
        </div>

        {preview.blocks.length > 0 && (
          <div className="callout block" data-testid="blocks">
            <strong>Blocked by your risk rule.</strong>
            <ul>
              {preview.blocks.map((block) => (
                <li key={block}>{block}</li>
              ))}
            </ul>
          </div>
        )}
        {preview.warnings.length > 0 && (
          <div className="callout warn">
            <ul>
              {preview.warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          </div>
        )}
        <div className="row-actions">
          <button
            className="btn"
            type="button"
            data-testid="paper-button"
            disabled={preview.blocks.length > 0}
            onClick={() => onPaper(order)}
          >
            Paper this {side}
          </button>
        </div>
        <details>
          <summary>Assumptions behind the liquidation price</summary>
          <p>{market.assumption}</p>
          <p>
            Long liquidation = (entry × size − margin after fee) / (size × (1 − maintenance)). Short liquidation = (entry ×
            size + margin after fee) / (size × (1 + maintenance)). Risk is margin plus the open fee, divided by paper equity.
            It is the cash you can lose if the position is liquidated, not a stop-loss you did not set.
          </p>
        </details>
      </div>
    </div>
  );
}
