import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { get } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { StatCard, PageHead, Loading, Empty, Bar } from '../components/ui.jsx';
import { LineArea, Donut, PctRows } from '../components/charts.jsx';
import { Icon } from '../components/icons.jsx';
import { rm, num, pct, fmtDate, timeAgo, todayISO, CATEGORY_LABELS } from '../lib/format.jsx';

export default function Dashboard() {
  const { user, can } = useAuth();
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  const load = () => {
    get('/dashboard').then(setData).catch((e) => setError(e.message));
  };
  useEffect(load, []);

  if (error) return <div className="card empty"><div className="t">Could not load dashboard</div><div className="d">{error}</div></div>;
  if (!data) return <Loading label="Loading dashboard…" />;

  if (data.role === 'worker') return <WorkerDashboard data={data} navigate={navigate} />;

  const m = data.metrics;
  return (
    <>
      <PageHead
        title={`Good ${new Date().getHours() < 12 ? 'morning' : new Date().getHours() < 18 ? 'afternoon' : 'evening'}, ${user.name.split(' ')[0]}`}
        sub={`${fmtDate(todayISO())} · live site overview`}
        actions={
          <button className="btn secondary" onClick={load}><Icon name="refresh" size={14} /> Refresh</button>
        }
      />

      {data.alerts.length > 0 && (
        <div className="card mb" style={{ borderLeft: '4px solid var(--red)', padding: '13px 16px' }}>
          <div className="row" style={{ gap: 16, alignItems: 'flex-start' }}>
            <Icon name="alert" size={18} style={{ color: 'var(--red)', marginTop: 2, flex: 'none' }} />
            <div style={{ flex: 1 }}>
              <strong style={{ fontSize: 13.5 }}>{data.alerts.length} management alert{data.alerts.length > 1 ? 's' : ''}</strong>
              <div className="small" style={{ color: 'var(--text-2)', marginTop: 3 }}>
                {data.alerts.map((a) => a.title).join(' · ')}
              </div>
            </div>
            <button className="btn sm secondary" onClick={() => navigate(data.alerts[0].link)}>Review</button>
          </div>
        </div>
      )}

      <div className="grid c4">
        <StatCard label="Active projects" value={m.active_projects} sub={`${m.completed_projects} completed · ${m.delayed_projects} behind schedule`} icon="folder" tone="blue" onClick={() => navigate('/projects')} />
        <StatCard label="Overall completion" value={pct(m.overall_completion)} sub="Σ completed ÷ Σ planned quantity" icon="trend" tone="green" />
        <StatCard label="Work completed today" value={`${num(m.work_completed_today)} m²`} sub={`${data.entries_today.length} progress entr${data.entries_today.length === 1 ? 'y' : 'ies'} recorded`} icon="calendar" tone="purple" onClick={() => navigate('/progress')} />
        <StatCard label="Workers present" value={`${m.workers_present_today}/${m.workforce_total}`} sub="on site today" icon="users" tone="green" onClick={() => navigate('/workforce')} />
        <StatCard label="Pending tasks" value={m.pending_tasks} sub={`${m.overdue_tasks} overdue`} icon="check" tone={m.overdue_tasks ? 'red' : 'blue'} onClick={() => navigate('/tasks')} />
        <StatCard label="Projects behind" value={m.delayed_projects} sub="past planned dates with work remaining" icon="alert" tone={m.delayed_projects ? 'red' : 'green'} />
        <StatCard label="Material stock alerts" value={m.material_alerts} sub="below minimum level" icon="box" tone={m.material_alerts ? 'yellow' : 'green'} onClick={() => navigate('/inventory')} />
        <StatCard label="Upcoming deadlines" value={m.upcoming_deadlines} sub="in the next 14 days" icon="clock" tone="yellow" />
      </div>

      <div className="grid c3 mt">
        <div className="card" style={{ gridColumn: 'span 2' }}>
          <div className="card-head">
            <h3>Daily progress trend (14 days)</h3>
            <span className="badge blue plain">m² recorded</span>
          </div>
          <LineArea data={data.trend.map((t) => ({ label: t.date, value: t.qty }))} format={(v) => `${num(v, 0)} m²`} />
        </div>
        <div className="card center">
          <div className="card-head"><h3>Overall completion</h3></div>
          <div style={{ display: 'grid', placeItems: 'center' }}>
            <Donut value={m.overall_completion} label="Complete" />
          </div>
          <div className="small muted mt">{m.active_projects} active project(s) · quantity-weighted</div>
        </div>
      </div>

      <div className="grid c2 mt">
        <div className="card">
          <div className="card-head"><h3>Completion by work category</h3></div>
          {data.categories.length === 0 ? <Empty title="No activities yet" /> : (
            <PctRows rows={data.categories.map((c) => ({
              label: CATEGORY_LABELS[c.category] || c.category,
              pct: c.pct,
              right: `${num(c.completed, 0)} / ${num(c.planned, 0)} m² · ${pct(c.pct)}`,
            }))} />
          )}
        </div>
        <div className="card">
          <div className="card-head">
            <h3>Upcoming deadlines</h3>
            <button className="btn xs ghost" onClick={() => navigate('/tasks')}>View all</button>
          </div>
          {data.upcoming.length === 0 ? <Empty icon="clock" title="Nothing due in the next 14 days" /> : (
            <div className="col" style={{ gap: 8 }}>
              {data.upcoming.slice(0, 7).map((u, i) => (
                <div key={i} className="row between" style={{ borderBottom: '1px dashed var(--border)', paddingBottom: 7 }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 600, fontSize: 13, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{u.title}</div>
                    <div className="small muted">{u.project}</div>
                  </div>
                  <div className="right nowrap">
                    <div className="small bold" style={{ color: u.date < todayISO() ? 'var(--red)' : 'var(--text)' }}>{fmtDate(u.date)}</div>
                    <span className={`badge ${u.severity === 'high' ? 'red' : 'yellow'} plain`} style={{ fontSize: 10.5 }}>{u.kind}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="grid c2 mt">
        {data.finance && (
          <div className="card">
            <div className="card-head">
              <h3>Budget vs actual</h3>
              {can('costs.view') && <button className="btn xs ghost" onClick={() => navigate('/financials')}>Open</button>}
            </div>
            <div className="row" style={{ gap: 26 }}>
              <div>
                <div className="small muted bold">BUDGET</div>
                <div style={{ fontSize: 21, fontWeight: 800 }}>{rm(data.finance.budget)}</div>
              </div>
              <div>
                <div className="small muted bold">ACTUAL</div>
                <div style={{ fontSize: 21, fontWeight: 800, color: data.finance.pct_used > 100 ? 'var(--red)' : 'var(--text)' }}>{rm(data.finance.actual)}</div>
              </div>
              <div>
                <div className="small muted bold">USED</div>
                <div style={{ fontSize: 21, fontWeight: 800, color: data.finance.pct_used > 90 ? 'var(--yellow)' : 'var(--green)' }}>{pct(data.finance.pct_used)}</div>
              </div>
            </div>
            <div className="mt"><Bar value={data.finance.pct_used} tone={data.finance.pct_used > 100 ? 'red' : ''} /></div>
            <div className="small muted mt">Contract value: {rm(data.finance.contract_value)}</div>
          </div>
        )}
        <div className="card">
          <div className="card-head">
            <h3>Recent site activity</h3>
            {can('audit.view') && <button className="btn xs ghost" onClick={() => navigate('/settings')}>Audit log</button>}
          </div>
          {data.recent_activity.length === 0 ? <Empty title="No activity yet" /> : (
            <div className="col" style={{ gap: 9 }}>
              {data.recent_activity.slice(0, 8).map((a) => (
                <div key={a.id} className="row" style={{ gap: 10, alignItems: 'flex-start' }}>
                  <span className="avatar sm" style={{ background: 'var(--grey-soft)', color: 'var(--text-2)', fontSize: 10 }}>{(a.user_name || '?')[0]}</span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 13 }}>{a.summary || a.action}</div>
                    <div className="small muted">{a.user_name} · {timeAgo(a.created_at)}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {data.material_alert_items.length > 0 && (
        <div className="card mt">
          <div className="card-head"><h3>⚠ Stock alerts</h3></div>
          <div className="table-wrap">
            <table className="data">
              <thead><tr><th>Material</th><th className="num">Closing balance</th><th className="num">Minimum</th><th>Status</th></tr></thead>
              <tbody>
                {data.material_alert_items.map((m2) => (
                  <tr key={m2.id}>
                    <td className="title">{m2.name}</td>
                    <td className="num">{m2.closing} {m2.unit}</td>
                    <td className="num">{m2.threshold} {m2.unit}</td>
                    <td><span className="badge yellow">Below minimum</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}

function WorkerDashboard({ data, navigate }) {
  const w = data.worker;
  const att = w.attendance_today;
  return (
    <>
      <PageHead title="My site dashboard" sub={`${fmtDate(todayISO())} · your assignments and tasks`} />
      <div className="grid c4">
        <StatCard label="My open tasks" value={w.my_open_tasks} sub={`${w.my_overdue} overdue`} icon="check" tone={w.my_overdue ? 'red' : 'blue'} onClick={() => navigate('/tasks')} />
        <StatCard label="Attendance today" value={att === 'present' ? 'Present' : att === 'half_day' ? 'Half day' : att === 'not_marked' ? 'Not marked' : att[0].toUpperCase() + att.slice(1)}
          sub={w.hours_today != null ? `${w.hours_today} h${w.overtime_today ? ` + ${w.overtime_today} h OT` : ''}` : 'ask your supervisor to mark you in'}
          icon="user" tone={att === 'present' || att === 'half_day' ? 'green' : att === 'not_marked' ? 'grey' : 'red'} />
        <StatCard label="Team on site" value={w.team_present_today} sub="workers present today" icon="users" tone="blue" />
        <StatCard label="My assigned works" value={w.my_activities.length} sub="active activities" icon="wrench" tone="purple" />
      </div>

      <div className="grid c2 mt">
        <div className="card">
          <div className="card-head"><h3>My tasks</h3></div>
          {w.my_tasks.length === 0 ? <Empty icon="check" title="No open tasks assigned" /> : (
            <div className="col" style={{ gap: 9 }}>
              {w.my_tasks.map((t) => (
                <div key={t.id} className="row between" style={{ borderBottom: '1px dashed var(--border)', paddingBottom: 8 }}>
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 13.5 }}>{t.title}</div>
                    <div className="small muted">{t.project_name}</div>
                  </div>
                  <div className="right">
                    <span className={`badge ${t.due_date < todayISO() ? 'red' : 'blue'} plain`}>{t.due_date ? fmtDate(t.due_date) : 'no date'}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="card">
          <div className="card-head"><h3>My assigned activities</h3></div>
          {w.my_activities.length === 0 ? <Empty icon="wrench" title="No active assignments" /> : (
            <div className="col" style={{ gap: 13 }}>
              {w.my_activities.map((a) => (
                <div key={a.id}>
                  <div className="row between" style={{ fontSize: 13, marginBottom: 4 }}>
                    <span style={{ fontWeight: 600 }}>{a.title}</span>
                    <span className="muted small">{pct(a.pct)} · {a.remaining} {a.unit} left</span>
                  </div>
                  <Bar value={a.pct} />
                  <div className="small muted" style={{ marginTop: 3 }}>{a.project_name}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </>
  );
}
