"use client";

import { EquityChart } from "@/components/Chart";
import { formatBase, formatPctFromFraction, formatPx, formatTime, formatUsd } from "@/lib/format";
import {
  bookDrawdown,
  bookEquity,
  closePosition,
  dailyPnl,
  dailyStopActive,
  freshBook,
  resetDrawdownHalt,
  unrealizedPnl,
  type PaperBook as Book,
} from "@/lib/paper";
import type { DeskMarket } from "@/lib/types";

export function PaperBookView({
  book,
  setBook,
  markets,
}: {
  book: Book;
  setBook: (book: Book) => void;
  markets: DeskMarket[];
}) {
  const equity = bookEquity(book);
  const dd = bookDrawdown(book);
  const day = dailyPnl(book);
  const markFor = (marketId: string, fallback: number) => markets.find((market) => market.id === marketId)?.mark ?? fallback;

  return (
    <div>
      {book.drawdownHalt && (
        <div className="banner bad">
          <strong>Drawdown halt.</strong> New paper trades are blocked. Resetting the halt moves the peak to current equity. That is a choice to stop looking at the loss, and the blotter keeps the note.
          <div className="row-actions">
            <button className="btn warn" type="button" onClick={() => setBook(resetDrawdownHalt(book, Date.now()))}>
              Reset drawdown halt
            </button>
          </div>
        </div>
      )}
      {dailyStopActive(book) && (
        <div className="banner warn">
          <strong>Daily loss stop.</strong> Today&apos;s paper loss has hit {(book.rules.dailyLossStop * 100).toFixed(1)}% of the equity this UTC day started with. New trades wait until tomorrow.
        </div>
      )}
      <div className="stats">
        <div className="metric">
          <div className="k">Equity</div>
          <div className="v num" data-testid="equity">{formatUsd(equity)}</div>
          <div className="s">Started {formatUsd(book.startingEquity)}</div>
        </div>
        <div className="metric">
          <div className="k">Drawdown</div>
          <div className="v num">{(dd * 100).toFixed(2)}%</div>
          <div className="s">Peak {formatUsd(book.peakEquity)} · halt at {formatPctFromFraction(book.rules.maxDrawdownHalt)}</div>
        </div>
        <div className="metric">
          <div className="k">Today</div>
          <div className={`v num ${day >= 0 ? "receive" : "pay"}`}>{formatUsd(day)}</div>
          <div className="s">From {formatUsd(book.dayStartEquity)} at 00:00 UTC</div>
        </div>
        <div className="metric">
          <div className="k">Open positions</div>
          <div className="v num">{book.positions.length}</div>
          <div className="s">Cash {formatUsd(book.cash)}</div>
        </div>
      </div>
      <EquityChart points={book.curve.map((point) => ({ ts: point.ts, equity: point.equity }))} />
      <div className="split" style={{ marginTop: 16 }}>
        <div className="card">
          <h2>Positions</h2>
          {book.positions.length === 0 && <p className="note">No paper positions. Size one on the risk tab.</p>}
          {book.positions.map((position) => {
            const mark = markFor(position.marketId, position.lastMark);
            const pnl = unrealizedPnl(position, mark);
            return (
              <div key={position.id} style={{ padding: "10px 0", borderBottom: "1px solid var(--line)" }}>
                <strong>
                  {position.side} {formatBase(position.baseSize)} {position.base}
                </strong>
                <span className="sub">
                  {position.venueLabel} {position.symbol} · entry {formatPx(position.entryPrice)} · mark {formatPx(mark)} · {position.leverage}x
                </span>
                <div className={pnl >= 0 ? "receive" : "pay"}>
                  Price PnL {formatUsd(pnl)} · funding paid {formatUsd(position.fundingPaid)}
                </div>
                <button
                  className="btn ghost"
                  type="button"
                  style={{ marginTop: 8 }}
                  onClick={() => setBook(closePosition(book, position.id, mark, Date.now()))}
                >
                  Close at live mark
                </button>
              </div>
            );
          })}
        </div>
        <div className="card">
          <h2>Blotter</h2>
          <ul className="blotter">
            {book.blotter.map((row) => (
              <li key={row.id}>
                <time>{formatTime(row.ts)}</time>
                {row.text}
              </li>
            ))}
          </ul>
          <div className="row-actions">
            <button
              className="btn ghost"
              type="button"
              onClick={() => {
                localStorage.removeItem("perps-risk-desk-v1");
                setBook(freshBook());
              }}
            >
              Reset paper book
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
