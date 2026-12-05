import React, { useState, useRef, useEffect, useId } from 'react';

function useWidth() {
  const ref = useRef(null);
  const [w, setW] = useState(600);
  useEffect(() => {
    if (!ref.current) return undefined;
    const el = ref.current;
    const ro = new ResizeObserver(([e]) => setW(Math.max(240, e.contentRect.width)));
    ro.observe(el);
    setW(Math.max(240, el.clientWidth));
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

/* Area/line trend chart: data = [{label, value}] */
export function LineArea({ data, height = 190, color = '#2563eb', format = (v) => v }) {
  const [ref, w] = useWidth();
  const [hover, setHover] = useState(null);
  const uid = useId().replace(/:/g, '');
  const pad = { l: 34, r: 12, t: 14, b: 26 };
  const iw = w - pad.l - pad.r;
  const ih = height - pad.t - pad.b;
  const max = Math.max(1, ...data.map((d) => d.value));
  const n = Math.max(1, data.length - 1);
  const x = (i) => pad.l + (iw * i) / n;
  const y = (v) => pad.t + ih - (ih * v) / max;
  const pts = data.map((d, i) => [x(i), y(d.value)]);
  const line = pts.map(([px, py], i) => `${i ? 'L' : 'M'}${px.toFixed(1)},${py.toFixed(1)}`).join(' ');
  const area = `${line} L${x(data.length - 1)},${pad.t + ih} L${pad.l},${pad.t + ih} Z`;
  const step = Math.ceil(data.length / 7);
  return (
    <div ref={ref} style={{ position: 'relative', width: '100%' }}>
      <svg width={w} height={height} onMouseLeave={() => setHover(null)}>
        <defs>
          <linearGradient id={`g${uid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.28" />
            <stop offset="100%" stopColor={color} stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {[0, 0.25, 0.5, 0.75, 1].map((f) => (
          <g key={f}>
            <line x1={pad.l} x2={w - pad.r} y1={pad.t + ih * f} y2={pad.t + ih * f} stroke="#e3e8f0" strokeDasharray="3 4" />
            <text x={pad.l - 6} y={pad.t + ih * f + 4} fontSize="10" fill="#94a3b8" textAnchor="end">
              {format(Math.round(max * (1 - f)))}
            </text>
          </g>
        ))}
        <path d={area} fill={`url(#g${uid})`} />
        <path d={line} fill="none" stroke={color} strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round" />
        {data.map((d, i) => (
          <g key={i}>
            {i % step === 0 && (
              <text x={x(i)} y={height - 8} fontSize="10" fill="#94a3b8" textAnchor="middle">
                {String(d.label).slice(5)}
              </text>
            )}
            <circle
              cx={x(i)} cy={y(d.value)} r={hover === i ? 5 : 3} fill="#fff" stroke={color} strokeWidth="2"
              onMouseEnter={() => setHover(i)} style={{ cursor: 'pointer' }}
            />
            {hover === i && (
              <g>
                <rect x={Math.min(Math.max(x(i) - 52, 4), w - 110)} y={y(d.value) - 36} width="106" height="26" rx="6" fill="#0a1628" />
                <text x={Math.min(Math.max(x(i) - 52, 4), w - 110) + 53} y={y(d.value) - 19} fontSize="11.5" fill="#fff" textAnchor="middle" fontWeight="600">
                  {d.label}: {format(d.value)}
                </text>
              </g>
            )}
          </g>
        ))}
      </svg>
    </div>
  );
}

/* Vertical bar chart: data = [{label, value}] */
export function Bars({ data, height = 190, color = '#2563eb', format = (v) => v }) {
  const [ref, w] = useWidth();
  const [hover, setHover] = useState(null);
  const pad = { l: 34, r: 10, t: 14, b: 26 };
  const iw = w - pad.l - pad.r;
  const ih = height - pad.t - pad.b;
  const max = Math.max(1, ...data.map((d) => d.value));
  const bw = Math.min(46, (iw / Math.max(1, data.length)) * 0.62);
  return (
    <div ref={ref} style={{ position: 'relative', width: '100%' }}>
      <svg width={w} height={height} onMouseLeave={() => setHover(null)}>
        {[0, 0.5, 1].map((f) => (
          <g key={f}>
            <line x1={pad.l} x2={w - pad.r} y1={pad.t + ih * f} y2={pad.t + ih * f} stroke="#e3e8f0" strokeDasharray="3 4" />
            <text x={pad.l - 6} y={pad.t + ih * f + 4} fontSize="10" fill="#94a3b8" textAnchor="end">{format(Math.round(max * (1 - f)))}</text>
          </g>
        ))}
        {data.map((d, i) => {
          const cx = pad.l + (iw / Math.max(1, data.length)) * (i + 0.5);
          const bh = (ih * d.value) / max;
          return (
            <g key={i} onMouseEnter={() => setHover(i)} style={{ cursor: 'pointer' }}>
              <rect x={cx - bw / 2} y={pad.t + ih - bh} width={bw} height={Math.max(bh, d.value > 0 ? 2 : 0)} rx="5"
                fill={hover === i ? color : `${color}dd`} />
              <text x={cx} y={height - 8} fontSize="10" fill="#94a3b8" textAnchor="middle">{d.label}</text>
              {hover === i && (
                <g>
                  <rect x={Math.min(Math.max(cx - 50, 4), w - 106)} y={pad.t + ih - bh - 32} width="102" height="24" rx="6" fill="#0a1628" />
                  <text x={Math.min(Math.max(cx - 50, 4), w - 106) + 51} y={pad.t + ih - bh - 16} fontSize="11.5" fill="#fff" textAnchor="middle" fontWeight="600">
                    {format(d.value)}
                  </text>
                </g>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/* Donut completion ring */
export function Donut({ value = 0, size = 132, label = 'Complete', sub, color }) {
  const v = Math.max(0, Math.min(100, Number(value) || 0));
  const stroke = color || (v >= 100 ? '#16a34a' : v >= 40 ? '#2563eb' : '#eab308');
  const r = size / 2 - 12;
  const c = 2 * Math.PI * r;
  const gid = `d${Math.round(size)}${Math.round(v)}${stroke.replace('#', '')}`;
  return (
    <div style={{ position: 'relative', width: size, height: size }}>
      <svg width={size} height={size}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#eef2f7" strokeWidth="11" />
        <circle
          cx={size / 2} cy={size / 2} r={r} fill="none" stroke={stroke} strokeWidth="11" strokeLinecap="round"
          strokeDasharray={`${(c * v) / 100} ${c}`} transform={`rotate(-90 ${size / 2} ${size / 2})`}
          style={{ transition: 'stroke-dasharray .6s ease' }}
        />
        <text x="50%" y="47%" textAnchor="middle" fontSize={size / 5} fontWeight="800" fill="#16233a">{Math.round(v)}%</text>
        <text x="50%" y="63%" textAnchor="middle" fontSize="10.5" fill="#77869d" fontWeight="600">{label}</text>
      </svg>
      {sub && <div className="center small muted" style={{ marginTop: -4 }}>{sub}</div>}
      <span style={{ display: 'none' }}>{gid}</span>
    </div>
  );
}

/* Horizontal grouped bars for budget vs actual: rows = [{label, a, b}] */
export function HBars({ rows, format = (v) => v, legendA = 'Budget', legendB = 'Actual' }) {
  const max = Math.max(1, ...rows.flatMap((r) => [r.a, r.b]));
  return (
    <div className="col" style={{ gap: 13 }}>
      <div className="legend-inline">
        <span><i style={{ background: '#c7d2fe' }} />{legendA}</span>
        <span><i style={{ background: '#2563eb' }} />{legendB}</span>
      </div>
      {rows.map((r) => (
        <div key={r.label}>
          <div className="row between" style={{ fontSize: 12.5, marginBottom: 4 }}>
            <span style={{ fontWeight: 600, textTransform: 'capitalize' }}>{r.label}</span>
            <span className="muted">{format(r.b)} / {format(r.a)}</span>
          </div>
          <div style={{ background: '#eef2f7', borderRadius: 5, height: 9, overflow: 'hidden', position: 'relative' }}>
            <div style={{ position: 'absolute', inset: 0, width: `${(100 * r.a) / max}%`, background: '#c7d2fe' }} />
            <div style={{ position: 'absolute', inset: 0, width: `${(100 * r.b) / max}%`, background: r.b > r.a ? '#dc2626' : '#2563eb', height: '55%', top: '22.5%' }} />
          </div>
        </div>
      ))}
    </div>
  );
}

/* simple horizontal progress list: rows = [{label, pct, right}] */
export function PctRows({ rows }) {
  return (
    <div className="col" style={{ gap: 11 }}>
      {rows.map((r) => (
        <div key={r.label}>
          <div className="row between" style={{ fontSize: 12.5, marginBottom: 4 }}>
            <span style={{ fontWeight: 600 }}>{r.label}</span>
            <span className="muted">{r.right ?? `${Math.round(r.pct)}%`}</span>
          </div>
          <div className="bar">
            <i className={r.pct >= 100 ? 'green' : r.pct >= 40 ? '' : 'yellow'} style={{ width: `${Math.min(100, r.pct)}%` }} />
          </div>
        </div>
      ))}
    </div>
  );
}
