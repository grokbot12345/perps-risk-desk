"use client";

import { useEffect, useRef, useState } from "react";
import { EquityChart } from "@/components/Chart";
import { describeParams, runBacktest } from "@/lib/backtest";
import { formatNumber, formatPctFromFraction, formatTime } from "@/lib/format";
import { hoursToEarnRoundTrip } from "@/lib/risk";
import type { HistoryPayload } from "@/lib/types";

const SYMBOLS = ["SOL-PERP", "BTC-PERP", "ETH-PERP", "HYPE-PERP", "ZEC-PERP"];

export function Backtest() {
  const [symbol, setSymbol] = useState("SOL-PERP");
  const [feeBps, setFeeBps] = useState(2);
  const [slipBps, setSlipBps] = useState(8);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<HistoryPayload | null>(null);

  // Run the default backtest once when the tab opens, so the verdict shows without a click.
  const autoRan = useRef(false);
  useEffect(() => {
    if (autoRan.current) return;
    autoRan.current = true;
    void run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function run() {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(`/api/history?symbol=${symbol}`);
      const body = (await response.json()) as HistoryPayload & { error?: string };
      if (!response.ok || !body.bars) {
        setError(body.error ?? "History request failed");
        setHistory(null);
        return;
      }
      setHistory(body);
      setFeeBps((current) => (current === 2 && body.takerFee ? Math.round(body.takerFee * 10_000) : current));
    } catch (err) {
      setError(err instanceof Error ? err.message : "History request failed");
    } finally {
      setLoading(false);
    }
  }

  const result = history
    ? runBacktest({
        bars: history.bars,
        feeRate: feeBps / 10_000,
        slippageRate: slipBps / 10_000,
      })
    : null;
  const last = history?.bars[history.bars.length - 1];
  const hours = last ? hoursToEarnRoundTrip(Math.abs(last.fundingLongPays), feeBps / 10_000, slipBps / 10_000) : null;

  return (
    <div>
      <p className="note">
        A funding-and-trend rule on Velocity&apos;s public hourly archive. Parameters are chosen on everything except the
        last 14 days. The verdict uses only that holdout, after fees and slippage, at 1x notional. It says &quot;not proven&quot;
        unless every gate passes. Passing still is not a reason to trade it. Jupiter does not publish a matching history on
        the endpoints this desk verified, so it is not backtested here.
      </p>
      <div className="card">
        <div className="split">
          <label>
            Market
            <select value={symbol} onChange={(event) => setSymbol(event.target.value)} data-testid="backtest-symbol">
              {SYMBOLS.map((item) => (
                <option key={item}>{item}</option>
              ))}
            </select>
          </label>
          <div>
            <label>
              Taker fee (bps per side)
              <input type="number" min={0} step={0.5} value={feeBps} onChange={(event) => setFeeBps(Number(event.target.value))} />
            </label>
            <label>
              Slippage (bps per side)
              <input type="number" min={0} step={1} value={slipBps} onChange={(event) => setSlipBps(Number(event.target.value))} />
            </label>
          </div>
        </div>
        <div className="row-actions">
          <button className="btn" type="button" data-testid="run-backtest" onClick={() => void run()} disabled={loading}>
            {loading ? "Loading public history…" : "Run honest backtest"}
          </button>
        </div>
        {hours != null && (
          <p className="note">
            At these costs a round trip is {((feeBps + slipBps) * 2).toFixed(1)} bps. The latest hourly funding print is{" "}
            {(Math.abs(last!.fundingLongPays) * 10_000).toFixed(3)} bps, so one round trip takes about {hours.toFixed(0)} hours
            of unchanged funding to earn back. That is before the price moves.
          </p>
        )}
      </div>
      {error && <div className="errors">{error}</div>}
      {history && result && (
        <div style={{ marginTop: 14 }}>
          <div className={`verdict ${result.verdict}`} data-testid="verdict">
            <div className="k" style={{ letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--faint)", fontSize: 12 }}>
              Verdict
            </div>
            <h2>{result.headline}</h2>
            <p>{result.explanation}</p>
            <p className="note">
              {history.note} Sample {result.hoursInSample} hours
              {result.fromTs ? ` from ${formatTime(result.fromTs * 1000)}` : ""}
              {result.toTs ? ` to ${formatTime(result.toTs * 1000)}` : ""}.
              {history.fromFallback ? " This run used the committed snapshot because the live archive did not answer." : ""}
              {result.params ? ` Train picked ${describeParams(result.params)}.` : ""}
            </p>
          </div>
          <div className="stats">
            <Stat label="Test return" value={formatPctFromFraction(result.test?.netReturn ?? null)} />
            <Stat label="Test Sharpe" value={formatNumber(result.test?.sharpe ?? null)} />
            <Stat label="Test t-stat" value={formatNumber(result.test?.tStat ?? null)} />
            <Stat label="Test max DD" value={formatPctFromFraction(result.test?.maxDrawdown ?? null)} />
            <Stat label="Test trades" value={String(result.test?.trades ?? "—")} />
            <Stat label="Train return" value={formatPctFromFraction(result.train?.netReturn ?? null)} />
            <Stat label="Train Sharpe" value={formatNumber(result.train?.sharpe ?? null)} />
            <Stat label="Round trip" value={`${result.roundTripBps.toFixed(1)} bps`} />
          </div>
          <h3>Holdout equity, started at 1</h3>
          <EquityChart points={result.testCurve} />
          <ul className="gates">
            {result.gates.map((gate) => (
              <li key={gate.id}>
                <span className={`tag ${gate.pass ? "pass" : "fail"}`}>{gate.pass ? "PASS" : "FAIL"}</span>
                <span>
                  {gate.label}
                  <span className="sub">{gate.detail}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="metric">
      <div className="k">{label}</div>
      <div className="v num">{value}</div>
    </div>
  );
}
