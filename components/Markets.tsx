"use client";

import { formatApr, formatBps, formatHourlyBps, formatPx, formatUsd } from "@/lib/format";
import type { DeskMarket, MarketsPayload } from "@/lib/types";

function fundingCell(market: DeskMarket) {
  if (market.fundingMode === "borrow") {
    return (
      <>
        <span className="pay">Long pays {formatApr(market.longBorrowHourly)}</span>
        <span className="sub">Short pays {formatApr(market.shortBorrowHourly)} · both pay the pool</span>
        <span className="sub">{formatHourlyBps(market.longBorrowHourly)} long</span>
      </>
    );
  }
  const rate = market.hourlyLongPays;
  const longsPay = (rate ?? 0) > 0;
  return (
    <>
      <span className={longsPay ? "pay" : "receive"}>
        {longsPay ? "Longs pay " : "Longs receive "}
        {formatApr(rate == null ? null : Math.abs(rate))}
      </span>
      <span className="sub">
        {formatHourlyBps(rate)} · 24h avg {formatApr(market.hourlyLongPays24h)}
      </span>
    </>
  );
}

export function Markets({
  payload,
  selectedId,
  onSelect,
}: {
  payload: MarketsPayload | null;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  if (!payload) return <p className="note">Loading public Solana perps data…</p>;
  return (
    <div>
      <p className="note tap-hint">Tap a market to size it on the Risk tab.</p>
      {payload.errors.length > 0 && (
        <div className="errors">
          {payload.errors.map((error) => (
            <div key={error}>{error}</div>
          ))}
        </div>
      )}
      <div className="market-cards">
        {payload.markets.map((market) => (
          <button
            key={market.id}
            type="button"
            className={`mcard${market.id === selectedId ? " selected" : ""}`}
            onClick={() => onSelect(market.id)}
          >
            <header>
              <strong>{market.symbol}</strong>
              <span className={`venue ${market.venue === "jupiter-perps" ? "jupiter" : "velocity"}`}>{market.venueLabel}</span>
              <span className="chev" aria-hidden="true">›</span>
            </header>
            <div className="mgrid">
              <div>
                <span>Mark</span>
                <b className="num">{formatPx(market.mark)}</b>
              </div>
              <div>
                <span>Basis</span>
                <b className="num">{formatBps(market.basisBps)}</b>
              </div>
              <div>
                <span>Funding</span>
                <b>{market.fundingMode === "borrow" ? `Long pays ${formatApr(market.longBorrowHourly)}` : `${(market.hourlyLongPays ?? 0) > 0 ? "Longs pay" : "Longs receive"} ${formatApr(market.hourlyLongPays == null ? null : Math.abs(market.hourlyLongPays))}`}</b>
              </div>
              <div>
                <span>24h volume</span>
                <b className="num">{formatUsd(market.volume24hUsd, 0)}</b>
              </div>
            </div>
          </button>
        ))}
      </div>
      <div className="table-scroll market-table">
        <table>
          <thead>
            <tr>
              <th>Venue</th>
              <th>Market</th>
              <th>Mark</th>
              <th>Reference</th>
              <th>Basis</th>
              <th>Funding</th>
              <th>Open interest</th>
              <th>24h volume</th>
              <th aria-hidden="true"></th>
            </tr>
          </thead>
          <tbody>
            {payload.markets.map((market) => (
              <tr
                key={market.id}
                data-testid="market-row"
                className={market.id === selectedId ? "selected" : undefined}
                onClick={() => onSelect(market.id)}
              >
                <td>
                  <span className={`venue ${market.venue === "jupiter-perps" ? "jupiter" : "velocity"}`}>
                    {market.venueLabel}
                  </span>
                </td>
                <td>
                  <strong>{market.symbol}</strong>
                  <span className="sub">max {market.maxLeverage}x on this desk</span>
                </td>
                <td className="num">{formatPx(market.mark)}</td>
                <td className="num">
                  {formatPx(market.referencePrice)}
                  <span className="sub">{market.referenceLabel}</span>
                </td>
                <td className="num">{formatBps(market.basisBps)}</td>
                <td>{fundingCell(market)}</td>
                <td className="num">
                  L {formatUsd(market.oiLongUsd)}
                  <span className="sub">S {formatUsd(market.oiShortUsd)}</span>
                </td>
                <td className="num">{formatUsd(market.volume24hUsd, 0)}</td>
                <td className="chev" aria-hidden="true">›</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <details>
        <summary>Where the numbers come from</summary>
        <p>
          Public reads only. Jupiter Perps borrow is not zero-sum funding: both sides pay the pool. Velocity, the Drift v2
          fork, publishes mark, oracle, and a signed funding rate. Drift&apos;s old host data.api.drift.trade does not resolve,
          and the original Drift program is paused, so it is not shown as a live book.
        </p>
        <p>
          This desk prices funding, basis, liquidation, and a holdout backtest, then refuses to call any of that an edge.
          No wallet. No orders. Not financial advice.
        </p>
        <p>
          Jupiter: <span className="mono">perps-api.jup.ag/v1/market-stats</span>, <span className="mono">pool-info</span>,{" "}
          <span className="mono">jlp-info</span>, and the spot reference from <span className="mono">lite-api.jup.ag/price/v3</span>.
          Velocity: <span className="mono">data.velocity.exchange/stats/markets</span>. Basis is mark minus reference, in
          basis points. A positive basis means the perp is rich to the reference. Jupiter basis uses Jupiter&apos;s spot price API, which can lag the perp, so it can swing by tens of basis points
          (about 70 bps has been seen).
        </p>
      </details>
    </div>
  );
}
