"use client";

import { useEffect, useState } from "react";
import { Backtest } from "@/components/Backtest";
import { Markets } from "@/components/Markets";
import { PaperBookView } from "@/components/PaperBook";
import { Risk } from "@/components/Risk";
import { useBook } from "@/components/useBook";
import { formatTime } from "@/lib/format";
import { markToMarket, openPosition, quotesFromMarkets } from "@/lib/paper";
import type { MarketsPayload, Side } from "@/lib/types";

type Tab = "markets" | "risk" | "paper" | "backtest";

export function Desk() {
  const { book, setBook, ready } = useBook();
  const [tab, setTab] = useState<Tab>("markets");
  const [payload, setPayload] = useState<MarketsPayload | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let stop = false;
    async function pull() {
      try {
        const response = await fetch("/api/markets");
        const body = (await response.json()) as MarketsPayload & { error?: string };
        if (!response.ok) throw new Error(body.error ?? "Market request failed");
        if (stop) return;
        setPayload(body);
        setLoadError(null);
        setSelectedId((current) => current ?? body.markets[0]?.id ?? null);
      } catch (error) {
        if (!stop) setLoadError(error instanceof Error ? error.message : "Market request failed");
      }
    }
    void pull();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void pull();
    }, 20_000);
    return () => {
      stop = true;
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (!payload || !ready) return;
    setBook((current) => (current ? markToMarket(current, quotesFromMarkets(payload.markets), Date.now()) : current));
  }, [payload, ready, setBook]);

  const selected = payload?.markets.find((market) => market.id === selectedId) ?? null;
  const status = !payload ? "loading" : payload.fromFallback ? "snapshot" : payload.stale ? "delayed" : "live";

  function paper(order: { side: Side; baseSize: number; leverage: number; entryPrice: number }) {
    if (!book || !selected) return;
    const result = openPosition(book, {
      market: selected,
      side: order.side,
      baseSize: order.baseSize,
      leverage: order.leverage,
      entryPrice: order.entryPrice,
      markPrice: selected.mark,
      now: Date.now(),
      id: `pos-${Date.now()}`,
    });
    setBook(result.book);
    if (result.ok) setTab("paper");
  }

  return (
    <>
      <div className="wrap">
        <header className="top">
          <div className="brand">
            <h1 className="word">
              Perps <span>Risk Desk</span>
            </h1>
            <p className="lede">Check how risky a Solana perp trade is before you make it — paper money only.</p>
            <p className="steps">1. Pick a market → 2. Check liquidation and risk → 3. Paper it.</p>
          </div>
          <div className="pills">
            <span className="pill">
              <strong>Paper only</strong>
            </span>
            <span className="pill">
              <strong>No wallet</strong>
            </span>
            <span className={`pill ${status === "live" ? "live" : "bad"}`}>
              <strong>{status}</strong>
              {payload ? ` · ${formatTime(Date.parse(payload.fetchedAt))}` : ""}
            </span>
          </div>
        </header>
        <nav className="tabs" role="tablist" aria-label="Desk sections">
          {(
            [
              ["markets", "Markets"],
              ["risk", "Risk"],
              ["paper", "Paper book"],
              ["backtest", "Backtest"],
            ] as const
          ).map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} data-testid={`tab-${id}`} onClick={() => setTab(id)}>
              {label}
            </button>
          ))}
        </nav>
        <main className="panel">
          {loadError && <div className="errors">{loadError}</div>}
          {tab === "markets" && (
            <Markets
              payload={payload}
              selectedId={selectedId}
              onSelect={(id) => {
                setSelectedId(id);
                setTab("risk");
              }}
            />
          )}
          {tab === "risk" && ready && book && <Risk market={selected} book={book} setBook={setBook} onPaper={paper} />}
          {tab === "risk" && !ready && <p className="note">Opening the local paper book…</p>}
          {tab === "paper" && ready && book && <PaperBookView book={book} setBook={setBook} markets={payload?.markets ?? []} />}
          {tab === "paper" && !ready && <p className="note">Opening the local paper book…</p>}
          {tab === "backtest" && <Backtest />}
        </main>
      </div>
      <footer className="wrap footer">
        Perps Risk Desk is a hackathon demo. It does not custody funds, sign transactions, or submit orders. Liquidation
        prices use a published formula and labeled maintenance assumptions, not a byte-for-byte copy of each program. Nothing
        here is financial advice.{" "}
        <a href="https://github.com/grokbot12345/perps-risk-desk" target="_blank" rel="noopener noreferrer">
          Source on GitHub
        </a>
      </footer>
    </>
  );
}
