export function EquityChart({ points }: { points: { ts: number; equity: number }[] }) {
  if (points.length < 2) {
    return <p className="note">The curve starts after the first marked hour or the first paper fill.</p>;
  }
  const width = 720;
  const height = 200;
  const pad = 12;
  const ys = points.map((point) => point.equity);
  let min = Math.min(...ys);
  let max = Math.max(...ys);
  if (max - min < Math.max(Math.abs(max) * 0.002, 1e-9)) {
    const mid = (max + min) / 2;
    const padY = Math.max(Math.abs(mid) * 0.004, 0.5);
    min = mid - padY;
    max = mid + padY;
  } else {
    const slack = (max - min) * 0.12;
    min -= slack;
    max += slack;
  }
  const span = max - min || 1;
  const coords = points.map((point, index) => {
    const x = pad + (index / (points.length - 1)) * (width - pad * 2);
    const y = height - pad - ((point.equity - min) / span) * (height - pad * 2);
    return [x, y] as const;
  });
  const line = coords.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const baselineY = height - pad - ((ys[0]! - min) / span) * (height - pad * 2);
  const last = ys[ys.length - 1] ?? 1;
  const down = last < ys[0]!;
  return (
    <svg className="chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Equity curve">
      <line x1={pad} x2={width - pad} y1={baselineY} y2={baselineY} stroke="#3a4032" strokeDasharray="4 4" />
      <polyline fill="none" stroke={down ? "#e07a5f" : "#d7e36a"} strokeWidth="2" points={line} />
    </svg>
  );
}
