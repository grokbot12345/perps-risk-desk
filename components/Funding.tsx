"use client";

import { useEffect, useState, type ReactElement } from "react";
import { formatPx, formatTime, formatUsd } from "@/lib/format";
import type { Flag } from "@/lib/funding";
import type { AssetSummary, FundingPayload, FundingRow } from "@/lib/fundingBuild";
import type { DeskMarket } from "@/lib/types";

const CG_LINK = "https://www.coingecko.com/en/api?utm_source=perps-risk-desk&utm_medium=referral";
const GT_LINK = "https://www.geckoterminal.com/solana/pools?utm_source=perps-risk-desk&utm_medium=referral";

function pct(value: number | null | undefined, digits = 3): string {
  if (value == null || !Number.isFinite(value)) return "—";
  return `${value > 0 ? "+" : ""}${value.toFixed(digits)}%`;
}

function pp(value: number | null | undefined, digits = 1): string {
  if (value == null || !Number.isFinite(value)) return "—";
  return `${value.toFixed(digits)} pp`;
}

function age(sec: number | null | undefined): string {
  if (sec == null || !Number.isFinite(sec)) return "—";
  if (sec < 90) return `${Math.round(sec)}s ago`;
  if (sec < 5400) return `${Math.round(sec / 60)} min ago`;
  return `${(sec / 3600).toFixed(1)} h ago`;
}

function gap(sec: number | null | undefined): string {
  if (sec == null || !Number.isFinite(sec)) return "";
  return sec < 90 ? `${Math.round(sec)}s apart` : `${Math.round(sec / 60)} min apart`;
}

function utc(sec: number | null | undefined): string {
  return sec == null ? "—" : formatTime(sec * 1000);
}

function FlagChips({ flags }: { flags: Flag[] }) {
  if (flags.length === 0) return <span className="sub">none</span>;
  return (
    <>
      {flags.map((flag) => (
        <span key={flag.code + flag.message} className={`flag ${flag.level}`} title={flag.message}>
          {flag.level === "alert" ? "ALERT" : "watch"} · {flag.code.replace("_", " ")}
        </span>
      ))}
    </>
  );
}

function SolanaTag({ tie }: { tie: FundingRow["solana"] }) {
  if (tie === "native") return <span className="soltag">Solana</span>;
  if (tie === "ecosystem") return <span className="soltag eco">Solana eco</span>;
  return null;
}

function fundingText(row: FundingRow): ReactElement {
  if (row.fundingRatePct == null) return <span className="sub">no rate</span>;
  const longsPay = row.fundingRatePct > 0;
  const zero = row.fundingRatePct === 0;
  return (
    <>
      <span className={zero ? undefined : longsPay ? "pay" : "receive"}>
        {zero ? "0" : pct(row.fundingRatePct, row.fundingPrecision === "full" ? 6 : 3)} / {row.intervalHours}h
      </span>
      <span className="sub">
        {zero ? "flat" : longsPay ? "longs pay shorts" : "shorts pay longs"} · {pct(row.fundingPctPer8h, 4)} per 8h
      </span>
      <span className="sub" title={row.intervalNote}>
        interval: {row.intervalBasis === "docs" ? "venue docs" : "venue default"}
        {row.fundingPrecision === "rounded" ? " · rounded" : " · unrounded"}
      </span>
    </>
  );
}

function AssetBlock({ summary, dex }: { summary: AssetSummary; dex: FundingPayload["dex"] }) {
  const isSol = summary.asset === "SOL";
  const solShare =
    summary.totalOiUsd && summary.solanaVenueOiUsd != null ? (summary.solanaVenueOiUsd / summary.totalOiUsd) * 100 : null;
  return (
    <section className="fasset" data-testid={`funding-${summary.asset}`}>
      <header className="fasset-head">
        <h2>{summary.asset} perps</h2>
        <span className="sub">
          CoinGecko spot {formatPx(summary.spot?.usd)} USD · updated {utc(summary.spot?.updatedAt)}
        </span>
      </header>
      <div className="stats fstats">
        <div className="metric">
          <div className="k">OI-weighted funding</div>
          <div className="v num">{pct(summary.oiWeightedAprPct, 2)}</div>
          <div className="s">per year, simple, fresh venues only</div>
        </div>
        <div className="metric">
          <div className="k">Cross-venue spread</div>
          <div className="v num">{pp(summary.fundingSpreadPp)}</div>
          <div className="s">
            {summary.spreadHigh ? `${summary.spreadHigh} high, ${summary.spreadLow} low (annualized)` : "needs two venues"}
          </div>
        </div>
        <div className="metric">
          <div className="k">Open interest shown</div>
          <div className="v num">{formatUsd(summary.totalOiUsd)}</div>
          <div className="s">
            Solana-linked venues {formatUsd(summary.solanaVenueOiUsd)}
            {solShare != null ? ` (${solShare.toFixed(2)}%)` : ""}
          </div>
        </div>
        {isSol ? (
          <div className="metric">
            <div className="k">Solana DEX SOL/USDC</div>
            <div className="v num">{formatPx(dex?.priceUsd)}</div>
            <div className="s">
              {dex ? `${pct(summary.dexVsSpotPct)} vs CoinGecko spot · candle ${utc(dex.asOf)}` : "unavailable"}
            </div>
          </div>
        ) : (
          <div className="metric">
            <div className="k">Venues with a perp</div>
            <div className="v num">{summary.rows.length}</div>
            <div className="s">{summary.rows.filter((r) => r.stale).length} stale</div>
          </div>
        )}
      </div>
      {summary.flags.length > 0 && (
        <div className="callout warn">
          {summary.flags.map((flag) => (
            <div key={flag.message}>
              <strong>{flag.level === "alert" ? "Alert" : "Watch"}:</strong> {flag.message}
            </div>
          ))}
        </div>
      )}
      <div className="table-scroll">
        <table className="ftable">
          <thead>
            <tr>
              <th>Venue</th>
              <th>Contract</th>
              <th>Last / index</th>
              <th>Premium vs index</th>
              <th>vs venue median</th>
              <th>vs CoinGecko spot</th>
              {isSol && <th>vs Solana DEX</th>}
              <th>Funding (as reported)</th>
              <th>Annualized</th>
              <th>Open interest</th>
              <th>Last trade</th>
              <th>Flags</th>
            </tr>
          </thead>
          <tbody>
            {summary.rows.map((row) => (
              <tr key={row.venueId} className={row.stale ? "stale" : undefined} data-testid="funding-row">
                <td>
                  <strong>{row.venueLabel}</strong> <SolanaTag tie={row.solana} />
                  <span className="sub">{row.venueKind}</span>
                </td>
                <td className="mono">
                  {row.symbol}
                  <span className="sub">quoted in {row.quote}</span>
                </td>
                <td className="num">
                  {formatPx(row.last)}
                  <span className="sub">index {formatPx(row.index)}</span>
                </td>
                <td className="num">
                  {pct(row.premiumPct)}
                  <span className="sub">CoinGecko field {pct(row.cgPremiumPct)}</span>
                </td>
                <td className="num">
                  {pct(row.venueGapPct)}
                  <span className="sub">USD, same snapshot</span>
                </td>
                <td className="num">
                  {pct(row.spotBasisPct)}
                  <span className="sub">{gap(row.spotGapSec)}</span>
                </td>
                {isSol && (
                  <td className="num">
                    {pct(row.dexBasisPct)}
                    <span className="sub">{gap(row.dexGapSec)}</span>
                  </td>
                )}
                <td>{fundingText(row)}</td>
                <td className="num">
                  {pct(row.fundingAprPct, 2)}
                  <span className="sub">
                    {row.fundingPrecision === "full" ? "from the unrounded rate" : `±${row.aprStepPct?.toFixed(2) ?? "—"}%/yr per 0.001% step`}
                  </span>
                </td>
                <td className="num">{formatUsd(row.openInterestUsd)}</td>
                <td className="num">
                  {age(row.ageSec)}
                  <span className="sub">{utc(row.lastTraded)}</span>
                </td>
                <td className="flags">
                  <FlagChips flags={row.flags} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function DirectSolanaReads({ markets }: { markets: DeskMarket[] }) {
  const sol = markets.filter((m) => m.base === "SOL");
  if (sol.length === 0) return null;
  return (
    <section className="fasset">
      <header className="fasset-head">
        <h2>Cross-check: direct Solana venue reads</h2>
        <span className="sub">From the Markets tab (venue APIs, not CoinGecko). Jupiter Perps charges borrow to both sides, so it is not zero-sum funding.</span>
      </header>
      <div className="table-scroll">
        <table className="ftable">
          <thead>
            <tr>
              <th>Venue</th>
              <th>Mark</th>
              <th>Reference</th>
              <th>Premium</th>
              <th>Funding / borrow (annualized)</th>
            </tr>
          </thead>
          <tbody>
            {sol.map((m) => (
              <tr key={m.id}>
                <td>
                  <strong>{m.venueLabel}</strong> <span className="soltag">Solana</span>
                  <span className="sub mono">{m.symbol}</span>
                </td>
                <td className="num">{formatPx(m.mark)}</td>
                <td className="num">
                  {formatPx(m.referencePrice)}
                  <span className="sub">{m.referenceLabel}</span>
                </td>
                <td className="num">{m.basisBps == null ? "—" : pct(m.basisBps / 100)}</td>
                <td className="num">
                  {m.fundingMode === "signed"
                    ? `${pct(m.hourlyLongPays == null ? null : m.hourlyLongPays * 24 * 365 * 100, 2)} (longs pay if +)`
                    : `long borrow ${pct(m.longBorrowHourly == null ? null : m.longBorrowHourly * 24 * 365 * 100, 2)}, short ${pct(m.shortBorrowHourly == null ? null : m.shortBorrowHourly * 24 * 365 * 100, 2)}`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function Funding({ markets }: { markets: DeskMarket[] }) {
  const [payload, setPayload] = useState<FundingPayload | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let stop = false;
    async function pull() {
      try {
        const response = await fetch("/api/funding");
        const body = (await response.json()) as FundingPayload & { error?: string };
        if (!response.ok) throw new Error(body.error ?? "Funding request failed");
        if (!stop) {
          setPayload(body);
          setError(null);
        }
      } catch (err) {
        if (!stop) setError(err instanceof Error ? err.message : "Funding request failed");
      }
    }
    void pull();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void pull();
    }, 60_000);
    return () => {
      stop = true;
      window.clearInterval(timer);
    };
  }, []);

  const allFlags = payload?.assets.flatMap((a) => [
    ...a.flags.map((f) => ({ ...f, where: a.asset })),
    ...a.rows.flatMap((r) => r.flags.filter((f) => f.code !== "stale").map((f) => ({ ...f, where: `${r.asset} · ${r.venueLabel}` }))),
  ]);
  const t = payload?.thresholds;

  return (
    <div>
      <p className="note">
        <strong>New:</strong> funding, open interest, and basis for SOL, BTC, and ETH perps across Solana-native venues and the
        large exchanges, against CoinGecko spot and a Solana onchain SOL/USDC reference. It is a monitor, not a signal. A
        divergence is not a free trade: fees, slippage, borrow, venue risk, and funding that resets every hour usually eat it.
      </p>
      <p className="attribution" data-testid="cg-attribution">
        Data provided by{" "}
        <a href={CG_LINK} target="_blank" rel="noreferrer">
          CoinGecko
        </a>
        . On-chain data provided by{" "}
        <a href={GT_LINK} target="_blank" rel="noreferrer">
          GeckoTerminal
        </a>{" "}
        via the CoinGecko API.
        {payload ? ` Fetched ${formatTime(Date.parse(payload.fetchedAt))}${payload.stale ? " (delayed)" : ""}.` : ""}
      </p>
      {error && <div className="errors">{error}</div>}
      {!payload && !error && <p className="note">Loading CoinGecko derivatives data…</p>}
      {payload && payload.errors.length > 0 && (
        <div className="errors">
          {payload.errors.map((e) => (
            <div key={e}>{e}</div>
          ))}
        </div>
      )}
      {payload && (
        <>
          <div className={`banner ${allFlags && allFlags.some((f) => f.level === "alert") ? "bad" : "warn"}`} data-testid="divergences">
            <strong>Divergences right now: {allFlags?.length ?? 0}</strong>
            {allFlags && allFlags.length > 0 ? (
              <ul className="plain-list">
                {allFlags.slice(0, 8).map((f) => (
                  <li key={f.where + f.message}>
                    <span className={`flag ${f.level}`}>{f.level}</span> {f.where}: {f.message}
                  </li>
                ))}
                {allFlags.length > 8 && <li>…and {allFlags.length - 8} more in the tables below.</li>}
              </ul>
            ) : (
              <p className="sub">Nothing crosses the thresholds below.</p>
            )}
          </div>
          {payload.assets.map((summary) => (
            <AssetBlock key={summary.asset} summary={summary} dex={payload.dex} />
          ))}
          <DirectSolanaReads markets={markets} />
          <section className="fasset">
            <header className="fasset-head">
              <h2>Venues</h2>
            </header>
            <ul className="venue-list">
              {payload.venues.map((v) => (
                <li key={v.id}>
                  <strong>{v.label}</strong> <SolanaTag tie={v.solana} />{" "}
                  <span className={v.status === "ok" ? "receive" : "pay"}>{v.status}</span>
                  <span className="sub">
                    {v.detail}
                    {v.openInterestBtc != null ? ` · venue OI ${v.openInterestBtc.toLocaleString("en-US")} BTC` : ""}
                  </span>
                </li>
              ))}
            </ul>
          </section>
          {payload.dex && (
            <section className="fasset">
              <header className="fasset-head">
                <h2>Solana onchain SOL/USDC reference</h2>
                <span className="sub">
                  Deepest SOL/USDC pools on Solana, matched by mint address, reserve over $1M. Price is the median of each pool&apos;s
                  own latest 1-minute close in USDC per SOL ({formatPx(payload.dex.priceUsdc)} USDC), converted at CoinGecko USDC/USD{" "}
                  {payload.dex.usdcUsd != null ? payload.dex.usdcUsd.toFixed(5) : "1.00 (assumed)"} = {formatPx(payload.dex.priceUsd)} USD.
                </span>
              </header>
              <ul className="venue-list">
                {payload.dex.pools.map((p) => (
                  <li key={p.address}>
                    <strong>{p.dex}</strong> <span className="mono">{p.address.slice(0, 4)}…{p.address.slice(-4)}</span>{" "}
                    <span className="num">{formatPx(p.closeUsdc)} USDC</span>
                    <span className="sub">
                      reserve {formatUsd(p.reserveUsd)} · candle {utc(p.candleTs)}
                      {p.usedInMedian ? "" : " · left out (more than 2% from median)"}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <details open>
            <summary>How to read this</summary>
            <ul>
              <li>
                <strong>Funding</strong> is shown as CoinGecko reports it: percent per funding interval. Annualized = rate ×
                (24 ÷ interval hours) × 365, simple, no compounding. Positive means longs pay shorts. It is a snapshot of one
                interval, not a yield: it changes every interval and often flips sign.
              </li>
              <li>
                <strong>Rounding.</strong> CoinGecko&apos;s per-exchange endpoint prints funding to 0.001%. On an hourly venue one
                step is 8.76%/yr, so small hourly rates are coarse. Where the same ticker appears in the top 100 of{" "}
                <span className="mono">/derivatives</span> at the same trade time, the unrounded rate is used and marked.
              </li>
              <li>
                <strong>Premium vs index</strong> = (last − index) ÷ index. CoinGecko&apos;s own
                <span className="mono"> index_basis_percentage</span> uses the opposite sign; it is shown flipped for comparison.
              </li>
              <li>
                <strong>vs venue median</strong> compares each venue&apos;s USD last price with the median across the venues shown,
                all from the same CoinGecko derivatives snapshot. It is flagged only when that venue&apos;s last trade is within{" "}
                {t?.venueGapMaxSkewSec ?? 120}s of the median trade time (watch ≥ {t?.venueGapWatchPct}% / alert ≥ {t?.venueGapAlertPct}%).
              </li>
              <li>
                <strong>vs spot</strong> compares CoinGecko&apos;s USD conversion of the perp&apos;s last trade with CoinGecko
                aggregated spot or the Solana DEX reference. Prints more than {Math.round((t?.maxCompareGapSec ?? 300) / 60)} minutes
                apart are shown but never flagged, because price moves in between would look like basis. CoinGecko&apos;s derivatives
                tickers usually lag its spot price by several minutes, so this column is often informational only.
              </li>
              <li>
                <strong>Thresholds:</strong> premium watch ≥ {t?.premiumWatchPct}% / alert ≥ {t?.premiumAlertPct}%; vs spot watch ≥{" "}
                {t?.spotBasisWatchPct}% / alert ≥ {t?.spotBasisAlertPct}%; funding watch ≥ {t?.fundingAprWatchPct}%/yr / alert ≥{" "}
                {t?.fundingAprAlertPct}%/yr; cross-venue spread watch ≥ {t?.fundingSpreadWatchPp} pp / alert ≥{" "}
                {t?.fundingSpreadAlertPp} pp; Solana DEX vs spot watch ≥ {t?.dexVsSpotWatchPct}% / alert ≥ {t?.dexVsSpotAlertPct}%.
                Tickers with no trade for {Math.round((t?.staleTickerSec ?? 7200) / 3600)} h are left out of the summary stats.
              </li>
              <li>
                <strong>Risk notes.</strong> A funding spread between two venues needs two accounts, two margin pools, and two
                liquidation prices. Fees on four fills usually exceed a few hours of funding. Custodial venues can freeze
                withdrawals; onchain venues carry contract and oracle risk. Nothing here has been backtested as a strategy, and no
                profit is implied.
              </li>
            </ul>
          </details>
        </>
      )}
    </div>
  );
}
