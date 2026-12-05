import React, { useEffect, useState } from 'react';
import { get, download } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { PageHead, Empty, Loading, useToast, StatCard, Tabs, Confirm } from '../components/ui.jsx';
import { Icon } from '../components/icons.jsx';
import { HBars, LineArea } from '../components/charts.jsx';
import { rm, num, pct, fmtDate, badge, todayISO, dateNDaysAgo } from '../lib/format.jsx';
import { exportReportPDF, exportExcel } from '../lib/exports.js';

export default function Reports() {
  const { can } = useAuth();
  const [tab, setTab] = useState('daily');
  const [projects, setProjects] = useState([]);
  const [projectId, setProjectId] = useState('');
  const [dates, setDates] = useState({ end: todayISO() });
  const [month, setMonth] = useState(todayISO().slice(0, 7));
  const [error, setError] = useState('');

  useEffect(() => {
    get('/projects').then((d) => {
      const active = d.projects.find((p) => p.status === 'in_progress') || d.projects[0];
      setProjects(d.projects);
      setProjectId(String(active?.id || ''));
    }).catch((e) => setError(e.message));
  }, []);

  if (error) return <div className="card empty"><div className="t">Could not load projects</div><div className="d">{error}</div></div>;

  return (
    <>
      <PageHead title="Reports" sub="Daily, weekly, monthly and project-status reports — PDF, Excel, CSV and print" />
      <Tabs
        active={tab} onChange={setTab}
        tabs={[
          { id: 'daily', label: 'Daily report', icon: 'doc' },
          { id: 'weekly', label: 'Weekly report', icon: 'calendar' },
          { id: 'monthly', label: 'Monthly report', icon: 'dashboard' },
          { id: 'status', label: 'Project status', icon: 'layers' },
        ]}
      />
      <div className="row mb" style={{ flexWrap: 'wrap', gap: 10 }}>
        {tab === 'daily' && (
          <input className="input" type="date" max={todayISO()} value={dates.end}
            onChange={(e) => setDates({ end: e.target.value })} />
        )}
        {tab === 'weekly' && (
          <>
            <label className="small bold" style={{ alignSelf: 'center' }}>Week ending</label>
            <input className="input" type="date" max={todayISO()} value={dates.end}
              onChange={(e) => setDates({ end: e.target.value })} />
            <span className="small muted" style={{ alignSelf: 'center' }}>
              {fmtDate(dateNDaysAgoFromEnd(dates.end, 6))} → {fmtDate(dates.end)}
            </span>
          </>
        )}
        {tab === 'monthly' && (
          <input className="input" type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
        )}
        <select className="select" style={{ width: 300 }} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        {can('exports.generate') && tab !== 'status' && <CsvExport tab={tab} projectId={projectId} />}
      </div>
      {tab === 'daily' && <DailyReport projectId={projectId} date={dates.end} />}
      {tab === 'weekly' && <WeeklyReport projectId={projectId} end={dates.end} />}
      {tab === 'monthly' && <MonthlyReport projectId={projectId} month={month} />}
      {tab === 'status' && <StatusReport projectId={projectId} />}
    </>
  );
}

function dateNDaysAgoFromEnd(end, n) {
  const d = new Date(`${end}T00:00:00`);
  d.setDate(d.getDate() - n);
  return d.toISOString().slice(0, 10);
}

function CsvExport({ tab, projectId }) {
  const toast = useToast();
  const [type, setType] = useState('progress');
  const [confirm, setConfirm] = useState(false);
  const types = [
    { id: 'progress', label: 'Progress entries' },
    { id: 'activities', label: 'Work activities' },
    { id: 'tasks', label: 'Tasks' },
    { id: 'attendance', label: 'Attendance (30 days)' },
    { id: 'costs', label: 'Costs' },
    { id: 'stock', label: 'Stock movements' },
  ];
  const go = async () => {
    try {
      await download(`/reports/export?type=${type}&project_id=${projectId}`, `${type}-export.csv`);
      toast.success('CSV downloaded');
    } catch (e) { toast.error(e.message); }
    setConfirm(false);
  };
  return (
    <>
      <select className="select" style={{ width: 190 }} value={type} onChange={(e) => setType(e.target.value)}>
        {types.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
      </select>
      <button className="btn secondary sm" onClick={() => setConfirm(true)}><Icon name="download" size={13} /> Export CSV</button>
      <Confirm open={confirm} title="Download CSV export?" message={`Export ${types.find((t) => t.id === type)?.label} for the selected project as a CSV file.`}
        confirmLabel="Download" onClose={() => setConfirm(false)} onConfirm={go} />
    </>
  );
}

function ReportActions({ onPdf, onExcel, onPrint, busy }) {
  return (
    <div className="row tight">
      <button className="btn primary sm" onClick={onPdf} disabled={busy}><Icon name="download" size={13} /> PDF</button>
      <button className="btn success sm" onClick={onExcel} disabled={busy}><Icon name="download" size={13} /> Excel</button>
      <button className="btn secondary sm" onClick={onPrint} disabled={busy}><Icon name="print" size={13} /> Print</button>
    </div>
  );
}

/* ----------------------------- DAILY ----------------------------- */
function DailyReport({ projectId, date }) {
  const toast = useToast();
  const { can } = useAuth();
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = () => {
    setData(null);
    const qs = new URLSearchParams({ date, project_id: projectId });
    get(`/reports/daily?${qs}`).then(setData).catch((e) => { toast.error(e.message); setData({ _err: e.message }); });
  };
  useEffect(load, [projectId, date]);

  if (!data) return <Loading />;
  if (data._err) return <div className="card empty"><div className="t">Report unavailable</div><div className="d">{data._err}</div></div>;

  const a = data.attendance || {};
  const t = data.totals || {};
  const proj = data.projects?.[0];

  const doPdf = async () => {
    setBusy(true);
    try {
      const sections = [
        { heading: 'Summary', lines: [
          `Projects in scope: ${data.projects.length}`,
          `Quantity entered today: ${num(t.qty)} units · ${t.entries} progress entries`,
          `Workforce: present ${a.present ?? 0}, absent ${a.absent ?? 0}, leave ${a.leave ?? 0}, half-day ${a.half_day ?? 0}`,
          `Labour hours: ${a.hours ?? 0} h · overtime: ${a.overtime ?? 0} h`,
          `Tasks completed today: ${t.tasks_done ?? 0}`,
        ] },
      ];
      for (const p of data.projects) {
        sections.push({
          heading: `${p.name} — ${pct(p.completion)} complete`,
          lines: [
            `Status: ${p.status} · quantity entered today: ${num(p.qty_today)}`,
            ...(p.behind?.length ? p.behind.map((b) => `Behind schedule: ${b.title} (planned end ${b.planned_end})`) : ['Behind schedule: none']),
            ...(p.tasks_due?.length ? p.tasks_due.map((x) => `Task due: ${x.title}${x.due_date ? ` (${x.due_date})` : ''}`) : ['Tasks due today: none']),
            ...(p.stock_movements?.length ? p.stock_movements.map((m) => `Stock: ${m.movement_type} ${m.qty} ${m.unit} ${m.material_name}`) : ['Stock movements: none']),
            ...(p.safety_today?.length ? p.safety_today.map((s) => `Safety: ${s.title} (${s.risk_level})`) : []),
            ...(p.incidents_today?.length ? p.incidents_today.map((s) => `Incident: ${s.title} (${s.severity})`) : []),
          ],
        });
        if (p.progress_today?.length) {
          sections.push({
            heading: `Progress entries — ${p.name}`,
            table: { head: ['Activity', 'Category', 'Qty', 'Unit', 'Workers', 'Hours'], body: p.progress_today.map((e) => [e.activity, e.category || '', e.qty, e.unit || '', e.workers ?? '—', e.hours ?? '—']) },
          });
        }
      }
      await exportReportPDF(`Daily-report-${date}.pdf`, 'DAILY SITE REPORT', `${data.projects.map((p) => p.name).join(', ') || 'No projects'} · ${date}`, sections);
      toast.success('PDF downloaded');
    } catch (e) { toast.error(`PDF failed: ${e.message}`); } finally { setBusy(false); }
  };

  const doExcel = async () => {
    setBusy(true);
    try {
      const sheets = [
        { name: 'Summary', rows: [['Field', 'Value'], ['Date', date], ['Quantity entered', t.qty ?? 0], ['Progress entries', t.entries ?? 0], ['Present', a.present ?? 0], ['Absent', a.absent ?? 0], ['Labour hours', a.hours ?? 0], ['Tasks done', t.tasks_done ?? 0]] },
      ];
      for (const p of data.projects) {
        sheets.push({ name: p.name.slice(0, 25), rows: [['Activity', 'Category', 'Qty', 'Unit', 'Workers', 'Hours'], ...(p.progress_today || []).map((e) => [e.activity, e.category || '', e.qty, e.unit || '', e.workers ?? '', e.hours ?? ''])] });
      }
      await exportExcel(`Daily-report-${date}.xlsx`, sheets);
      toast.success('Excel workbook downloaded');
    } catch (e) { toast.error(`Excel failed: ${e.message}`); } finally { setBusy(false); }
  };

  return (
    <>
      <div className="card">
        <div className="card-head">
          <div>
            <h3>Daily report — {fmtDate(date)}</h3>
            <div className="small muted">{data.projects.map((p) => p.name).join(' · ') || 'No projects in scope'}</div>
          </div>
          <ReportActions onPdf={doPdf} onExcel={doExcel} onPrint={() => window.print()} busy={busy} />
        </div>
        <div className="grid c4">
          <StatCard label="Quantity entered" value={num(t.qty)} sub={`${t.entries} entries`} icon="check" tone="blue" />
          <StatCard label="Present today" value={a.present ?? 0} sub={`absent ${a.absent ?? 0} · leave ${a.leave ?? 0}`} icon="users" tone="green" />
          <StatCard label="Labour hours" value={`${a.hours ?? 0} h`} sub={`OT ${a.overtime ?? 0} h`} icon="clock" tone="purple" />
          <StatCard label="Tasks completed" value={t.tasks_done ?? 0} icon="report" tone="grey" />
        </div>
        <div className="small muted mt">{data.note}</div>
      </div>

      {data.projects.map((p) => (
        <div className="card mt" key={p.id}>
          <div className="card-head">
            <div>
              <h3>{p.name}</h3>
              <div className="small muted">Status: {p.status}</div>
            </div>
            <div className="right">
              <div className="small muted">Completion</div>
              <strong style={{ fontSize: 20 }}>{pct(p.completion)}</strong>
            </div>
          </div>

          <div className="grid c2">
            <div>
              <strong className="small">Progress today ({p.progress_today?.length || 0})</strong>
              {p.progress_today?.length ? (
                <div className="table-wrap mt">
                  <table className="data">
                    <thead><tr><th>Activity</th><th className="num">Qty</th><th className="num">Workers</th><th className="num">Hours</th></tr></thead>
                    <tbody>
                      {p.progress_today.map((e, i) => (
                        <tr key={i}>
                          <td>{e.activity}<div className="sub">by {e.entered_by || '—'}{e.notes ? ` · ${e.notes}` : ''}</div></td>
                          <td className="num bold">{num(e.qty)} {e.unit}</td>
                          <td className="num">{e.workers ?? '—'}</td>
                          <td className="num">{e.hours ?? '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : <div className="small muted mt">No progress entries today.</div>}

              <strong className="small" style={{ display: 'block', marginTop: 14 }}>Tasks due today ({p.tasks_due?.length || 0})</strong>
              {p.tasks_due?.length ? (
                <ul className="list mt">
                  {p.tasks_due.map((x) => <li key={x.id} className="small">• {x.title} {x.due_date ? `— due ${x.due_date}` : ''} {x.assignee ? `· ${x.assignee}` : ''}</li>)}
                </ul>
              ) : <div className="small muted mt">None.</div>}
            </div>

            <div>
              <strong className="small">Behind schedule ({p.behind?.length || 0})</strong>
              {p.behind?.length ? (
                <ul className="list mt">
                  {p.behind.map((b) => <li key={b.id} className="small red-t">• {b.title} — planned end {b.planned_end}</li>)}
                </ul>
              ) : <div className="small muted mt">None — all activities on track.</div>}

              <strong className="small" style={{ display: 'block', marginTop: 14 }}>Stock movements ({p.stock_movements?.length || 0})</strong>
              {p.stock_movements?.length ? (
                <ul className="list mt">
                  {p.stock_movements.map((m) => <li key={m.id} className="small">• {m.movement_type}: {num(m.qty)} {m.unit} {m.material_name}</li>)}
                </ul>
              ) : <div className="small muted mt">None.</div>}

              <strong className="small" style={{ display: 'block', marginTop: 14 }}>Safety & incidents</strong>
              {(p.safety_today?.length || p.incidents_today?.length) ? (
                <ul className="list mt">
                  {(p.safety_today || []).map((s) => <li key={`s${s.id}`} className="small">• Safety: {s.title} ({s.risk_level})</li>)}
                  {(p.incidents_today || []).map((s) => <li key={`i${s.id}`} className="small red-t">• Incident: {s.title} ({s.severity})</li>)}
                </ul>
              ) : <div className="small muted mt">None today.</div>}
            </div>
          </div>
        </div>
      ))}
      {!data.projects.length && <div className="card mt"><Empty icon="doc" title="No projects in scope" /></div>}
    </>
  );
}

/* ----------------------------- WEEKLY ----------------------------- */
function WeeklyReport({ projectId, end }) {
  const toast = useToast();
  const { can } = useAuth();
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const from = dateNDaysAgoFromEnd(end, 6);

  const load = () => {
    setData(null);
    const qs = new URLSearchParams({ end, project_id: projectId });
    get(`/reports/weekly?${qs}`).then(setData).catch((e) => { toast.error(e.message); setData({ _err: e.message }); });
  };
  useEffect(load, [projectId, end]);

  if (!data) return <Loading />;
  if (data._err) return <div className="card empty"><div className="t">Report unavailable</div><div className="d">{data._err}</div></div>;
  const t = data.totals || {};
  const a = data.attendance || {};

  const doPdf = async () => {
    setBusy(true);
    try {
      await exportReportPDF(`Weekly-report-${from}-to-${end}.pdf`, 'WEEKLY SITE REPORT',
        `${data.projects.map((p) => p.name).join(', ') || 'No projects'} · ${from} to ${end}`, [
        { heading: 'Summary', lines: [
          `Quantity entered: ${num(t.qty)} · worker-days: ${num(t.worker_days)}`,
          `Labour hours: ${a.hours ?? 0} h · overtime: ${a.overtime ?? 0} h`,
          `Attendance: present ${a.present ?? 0}, absent ${a.absent ?? 0}, leave ${a.leave ?? 0}, half-day ${a.half_day ?? 0}`,
          `Tasks completed: ${t.tasks_completed ?? 0}`,
          ...(can('costs.view') ? [`Costs recorded this week: ${rm(t.costs)}`] : []),
        ] },
        { heading: 'By project', table: { head: ['Project', 'Completion', 'Qty this week', 'Entries'], body: data.projects.map((p) => [p.name, pct(p.completion), num(p.qty_week), p.entries_week]) } },
        { heading: 'Daily quantity series', table: { head: ['Date', 'Qty'], body: (data.daily_series || []).map((d) => [d.date, d.qty]) } },
        ...(can('costs.view') && data.costs_by_type?.length ? [{ heading: 'Costs by type', table: { head: ['Type', 'Amount'], body: data.costs_by_type.map((c) => [c.cost_type, rm(c.amount)]) } }] : []),
        ...(data.tasks_completed_list?.length ? [{ heading: 'Tasks completed', table: { head: ['Task', 'Project'], body: data.tasks_completed_list.map((x) => [x.title, x.project_name]) } }] : []),
      ]);
      toast.success('PDF downloaded');
    } catch (e) { toast.error(`PDF failed: ${e.message}`); } finally { setBusy(false); }
  };

  const doExcel = async () => {
    setBusy(true);
    try {
      await exportExcel(`Weekly-report-${from}-to-${end}.xlsx`, [
        { name: 'Summary', rows: [['Field', 'Value'], ['Period', `${from} to ${end}`], ['Qty', t.qty ?? 0], ['Worker-days', t.worker_days ?? 0], ['Labour hours', a.hours ?? 0], ['Tasks completed', t.tasks_completed ?? 0], ['Costs', t.costs ?? 0]] },
        { name: 'Daily', rows: [['Date', 'Qty'], ...(data.daily_series || []).map((d) => [d.date, d.qty])] },
        { name: 'Projects', rows: [['Project', 'Completion %', 'Qty', 'Entries'], ...data.projects.map((p) => [p.name, p.completion, p.qty_week, p.entries_week])] },
        ...(can('costs.view') ? [{ name: 'Costs', rows: [['Type', 'Amount'], ...(data.costs_by_type || []).map((c) => [c.cost_type, c.amount])] }] : []),
      ]);
      toast.success('Excel workbook downloaded');
    } catch (e) { toast.error(`Excel failed: ${e.message}`); } finally { setBusy(false); }
  };

  return (
    <>
      <div className="card">
        <div className="card-head">
          <div>
            <h3>Weekly report</h3>
            <div className="small muted">{fmtDate(from)} → {fmtDate(end)} · {data.projects.map((p) => p.name).join(', ') || 'No projects'}</div>
          </div>
          <ReportActions onPdf={doPdf} onExcel={doExcel} onPrint={() => window.print()} busy={busy} />
        </div>
        <div className="grid c4">
          <StatCard label="Quantity entered" value={num(t.qty)} icon="check" tone="blue" />
          <StatCard label="Worker-days" value={num(t.worker_days)} icon="users" tone="green" />
          <StatCard label="Labour hours" value={`${a.hours ?? 0} h`} sub={`OT ${a.overtime ?? 0} h`} icon="clock" tone="purple" />
          <StatCard label="Tasks completed" value={t.tasks_completed ?? 0} icon="report" tone={can('costs.view') ? 'grey' : 'grey'} />
        </div>
        <div className="small muted mt">{data.note}</div>
      </div>

      <div className="grid c2 mt">
        <div className="card">
          <div className="card-head"><h3>Daily quantity trend</h3></div>
          {(data.daily_series || []).length === 0 ? <Empty icon="trend" title="No entries this week" /> : (
            <LineArea data={data.daily_series.map((d) => ({ label: d.date, value: d.qty }))} format={(v) => num(v)} color="#2563eb" />
          )}
        </div>
        <div className="card">
          <div className="card-head"><h3>Attendance</h3></div>
          <div className="kv"><span className="k">Present</span><span className="v">{a.present ?? 0}</span></div>
          <div className="kv"><span className="k">Absent</span><span className="v">{a.absent ?? 0}</span></div>
          <div className="kv"><span className="k">Leave</span><span className="v">{a.leave ?? 0}</span></div>
          <div className="kv"><span className="k">Half day</span><span className="v">{a.half_day ?? 0}</span></div>
          <div className="kv"><span className="k">Labour hours</span><span className="v">{a.hours ?? 0} h</span></div>
          <div className="kv"><span className="k">Overtime</span><span className="v">{a.overtime ?? 0} h</span></div>
          {can('costs.view') && <div className="kv"><span className="k">Costs this week</span><span className="v">{rm(t.costs)}</span></div>}
        </div>
      </div>

      <div className="card mt pad-0">
        <div style={{ padding: '14px 14px 0' }}><strong>By project</strong></div>
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>Project</th><th className="num">Completion</th><th className="num">Qty this week</th><th className="num">Entries</th><th>By category</th><th>Behind</th></tr></thead>
            <tbody>
              {data.projects.length === 0 ? <tr><td colSpan={6} className="muted small">No projects.</td></tr> :
                data.projects.map((p) => (
                  <tr key={p.id}>
                    <td className="title">{p.name}</td>
                    <td className="num bold">{pct(p.completion)}</td>
                    <td className="num">{num(p.qty_week)}</td>
                    <td className="num">{p.entries_week}</td>
                    <td className="small">{(p.by_category || []).map((c) => `${c.category}: ${num(c.qty)}`).join(' · ') || '—'}</td>
                    <td className="small">{p.behind?.length ? <span className="badge red">{p.behind.length} late</span> : <span className="badge green">on track</span>}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </div>

      {data.tasks_completed_list?.length > 0 && (
        <div className="card mt">
          <div className="card-head"><h3>Tasks completed this week</h3></div>
          <ul className="list">
            {data.tasks_completed_list.map((x, i) => <li key={i} className="small">• {x.title} <span className="muted">({x.project_name})</span></li>)}
          </ul>
        </div>
      )}
    </>
  );
}

/* ----------------------------- MONTHLY ----------------------------- */
function MonthlyReport({ projectId, month }) {
  const toast = useToast();
  const { can } = useAuth();
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = () => {
    setData(null);
    const qs = new URLSearchParams({ month, project_id: projectId });
    get(`/reports/monthly?${qs}`).then(setData).catch((e) => { toast.error(e.message); setData({ _err: e.message }); });
  };
  useEffect(load, [projectId, month]);

  if (!data) return <Loading />;
  if (data._err) return <div className="card empty"><div className="t">Report unavailable</div><div className="d">{data._err}</div></div>;
  const t = data.totals || {};

  const doPdf = async () => {
    setBusy(true);
    try {
      await exportReportPDF(`Monthly-report-${month}.pdf`, 'MONTHLY SITE REPORT',
        `${data.projects.map((p) => p.name).join(', ') || 'No projects'} · ${month}`, [
        { heading: 'Summary', lines: [
          `Quantity entered: ${num(t.qty)}`,
          `Present-days: ${num(t.present_days)} · labour hours: ${t.hours ?? 0} h · overtime: ${t.overtime ?? 0} h`,
          ...(can('costs.view') ? [`Costs recorded: ${rm(t.costs)}`] : []),
        ] },
        { heading: 'By project', table: { head: ['Project', 'Completion', 'Qty this month', 'Costs this month'], body: data.projects.map((p) => [p.name, pct(p.completion), num(p.qty_month), can('costs.view') ? rm(p.costs_month) : '—']) } },
        ...(can('costs.view') && data.costs_by_type?.length ? [{ heading: 'Costs by type', table: { head: ['Type', 'Amount'], body: data.costs_by_type.map((c) => [c.cost_type, rm(c.amount)]) } }] : []),
      ]);
      toast.success('PDF downloaded');
    } catch (e) { toast.error(`PDF failed: ${e.message}`); } finally { setBusy(false); }
  };

  const doExcel = async () => {
    setBusy(true);
    try {
      await exportExcel(`Monthly-report-${month}.xlsx`, [
        { name: 'Summary', rows: [['Field', 'Value'], ['Month', month], ['Qty', t.qty ?? 0], ['Present-days', t.present_days ?? 0], ['Hours', t.hours ?? 0], ['Overtime', t.overtime ?? 0], ['Costs', t.costs ?? 0]] },
        { name: 'Projects', rows: [['Project', 'Completion %', 'Qty', 'Costs'], ...data.projects.map((p) => [p.name, p.completion, p.qty_month, p.costs_month])] },
        ...(can('costs.view') ? [{ name: 'Costs', rows: [['Type', 'Amount'], ...(data.costs_by_type || []).map((c) => [c.cost_type, c.amount])] }] : []),
      ]);
      toast.success('Excel workbook downloaded');
    } catch (e) { toast.error(`Excel failed: ${e.message}`); } finally { setBusy(false); }
  };

  return (
    <>
      <div className="card">
        <div className="card-head">
          <div>
            <h3>Monthly report — {month}</h3>
            <div className="small muted">{data.projects.map((p) => p.name).join(', ') || 'No projects'}</div>
          </div>
          <ReportActions onPdf={doPdf} onExcel={doExcel} onPrint={() => window.print()} busy={busy} />
        </div>
        <div className="grid c4">
          <StatCard label="Quantity entered" value={num(t.qty)} icon="check" tone="blue" />
          <StatCard label="Present-days" value={num(t.present_days)} icon="users" tone="green" />
          <StatCard label="Labour hours" value={`${t.hours ?? 0} h`} sub={`OT ${t.overtime ?? 0} h`} icon="clock" tone="purple" />
          {can('costs.view') && <StatCard label="Costs recorded" value={rm(t.costs)} icon="money" tone="yellow" />}
        </div>
        <div className="small muted mt">{data.note}</div>
      </div>

      <div className="card mt pad-0">
        <div style={{ padding: '14px 14px 0' }}><strong>By project</strong></div>
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>Project</th><th className="num">Completion</th><th className="num">Qty this month</th>{can('costs.view') && <th className="num">Costs this month</th>}<th>Behind schedule</th></tr></thead>
            <tbody>
              {data.projects.length === 0 ? <tr><td colSpan={5} className="muted small">No projects.</td></tr> :
                data.projects.map((p) => (
                  <tr key={p.id}>
                    <td className="title">{p.name}</td>
                    <td className="num bold">{pct(p.completion)}</td>
                    <td className="num">{num(p.qty_month)}</td>
                    {can('costs.view') && <td className="num">{rm(p.costs_month)}</td>}
                    <td className="small">{p.behind?.length ? <span className="badge red">{p.behind.length} late</span> : <span className="badge green">on track</span>}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </div>

      {can('costs.view') && data.costs_by_type?.length > 0 && (
        <div className="card mt">
          <div className="card-head"><h3>Costs by type</h3></div>
          <HBars rows={data.costs_by_type.map((c) => ({ label: c.cost_type, a: c.amount, b: 0 }))} legendA="Amount" legendB="" />
        </div>
      )}
    </>
  );
}

/* ----------------------------- STATUS ----------------------------- */
function StatusReport({ projectId }) {
  const toast = useToast();
  const { can } = useAuth();
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = () => {
    setData(null);
    get(`/reports/project/${projectId}`).then(setData).catch((e) => { toast.error(e.message); setData({ _err: e.message }); });
  };
  useEffect(load, [projectId]);

  if (!data) return <Loading />;
  if (data._err) return <div className="card empty"><div className="t">Report unavailable</div><div className="d">{data._err}</div></div>;

  const p = data.project;
  const f = data.financial;
  const completion = data.completion;

  const doPdf = async () => {
    setBusy(true);
    try {
      await exportReportPDF(`project-status-${p.name.replace(/[^\w]+/g, '-')}.pdf`, 'PROJECT STATUS REPORT',
        `${p.name} · ${fmtDate(todayISO())}`, [
        { heading: 'Project', lines: [
          `Status: ${p.status}`, `Start: ${p.start_date || '—'} · Expected end: ${p.expected_end_date || '—'}`,
          `Client: ${p.client || '—'}`, `Project manager: ${p.project_manager || 'Unassigned'}`,
          `Location: ${p.location || '—'}`, `Contract value: ${rm(p.contract_value)}`,
          `Overall completion: ${pct(completion)}`,
        ] },
        { heading: 'Completion by category', table: { head: ['Category', 'Activities', 'Planned', 'Completed', 'Pct', 'Remaining'], body: data.categories.map((c) => [c.category, c.activities, c.planned, c.completed, pct(c.pct), c.remaining]) } },
        { heading: 'Activities', table: { head: ['Activity', 'Category', 'Planned', 'Completed', '%', 'Status'], body: data.activities.map((a) => [a.title, a.category || '', a.planned_qty, a.completed_qty, pct(a.pct), a.status]) } },
        ...(f ? [{ heading: 'Financial', lines: [
          `Contract: ${rm(f.contract_value)} · received: ${rm(f.payments.received)} · outstanding: ${rm(f.payments.outstanding)}`,
          `Recorded costs: ${rm(f.payments.recorded_costs)} · recorded profitability: ${rm(f.payments.profitability)}`,
        ] }] : []),
        { heading: 'Tasks & defects', lines: [
          `Tasks: ${data.tasks_by_status.map((x) => `${x.status} ${x.c}`).join(', ') || 'none'}`,
          `Defects: ${data.defects.map((x) => `${x.severity}/${x.status} ${x.c}`).join(', ') || 'none'}`,
          `Activities behind schedule: ${data.behind.length}`,
        ] },
      ]);
      toast.success('PDF downloaded');
    } catch (e) { toast.error(`PDF failed: ${e.message}`); } finally { setBusy(false); }
  };

  const doExcel = async () => {
    setBusy(true);
    try {
      const sheets = [
        { name: 'Project', rows: [['Field', 'Value'], ['Name', p.name], ['Status', p.status], ['Start', p.start_date], ['Expected end', p.expected_end_date], ['Client', p.client], ['PM', p.project_manager], ['Contract value', p.contract_value], ['Completion %', completion]] },
        { name: 'Categories', rows: [['Category', 'Activities', 'Planned', 'Completed', 'Pct', 'Remaining'], ...data.categories.map((c) => [c.category, c.activities, c.planned, c.completed, c.pct, c.remaining])] },
        { name: 'Activities', rows: [['Activity', 'Category', 'Planned', 'Completed', 'Pct', 'Status', 'Planned end'], ...data.activities.map((a) => [a.title, a.category || '', a.planned_qty, a.completed_qty, a.pct, a.status, a.planned_end])] },
        { name: 'Recent progress', rows: [['Date', 'Activity', 'Qty', 'Workers'], ...data.recent_progress.map((r) => [r.entry_date, r.title, r.qty, r.worker_count])] },
      ];
      if (f) sheets.push({ name: 'Finance', rows: [['Type', 'Budget', 'Actual', 'Variance', 'Pct used'], ...f.by_type.map((b) => [b.cost_type, b.budget, b.actual, b.variance, b.pctUsed])] });
      await exportExcel(`project-status-${p.name.replace(/[^\w]+/g, '-')}.xlsx`, sheets);
      toast.success('Excel workbook downloaded');
    } catch (e) { toast.error(`Excel failed: ${e.message}`); } finally { setBusy(false); }
  };

  return (
    <div className="card">
      <div className="card-head">
        <div>
          <h3>Project status — {p.name}</h3>
          <div className="small muted">Generated {fmtDate(data.generated_at)} · {p.location || ''}</div>
        </div>
        <ReportActions onPdf={doPdf} onExcel={doExcel} onPrint={() => window.print()} busy={busy} />
      </div>
      <div className="grid c4">
        <StatCard label="Completion" value={pct(completion)} sub={`${data.activities.length} activities`} icon="trend" tone="blue" />
        <StatCard label="Behind schedule" value={data.behind.length} tone={data.behind.length ? 'red' : 'green'} />
        <StatCard label="Contract value" value={rm(p.contract_value)} icon="money" tone="purple" />
        <StatCard label="Open defects" value={data.defects.filter((d) => d.status !== 'closed').reduce((s, d) => s + d.c, 0)} icon="alert" tone="yellow" />
      </div>

      <div className="grid c2 mt">
        <div className="card">
          <div className="card-head"><h3>Completion by category</h3></div>
          {data.categories.length === 0 ? <Empty icon="layers" title="No activities yet" /> : (
            <HBars rows={data.categories.map((c) => ({ label: c.category, a: c.planned, b: c.completed }))} />
          )}
        </div>
        <div className="card">
          <div className="card-head"><h3>Key dates & people</h3></div>
          <div className="kv"><span className="k">Status</span><span className="v">{badge(p.status)}</span></div>
          <div className="kv"><span className="k">Start</span><span className="v">{p.start_date || '—'}</span></div>
          <div className="kv"><span className="k">Expected end</span><span className="v">{p.expected_end_date || '—'}</span></div>
          <div className="kv"><span className="k">Client</span><span className="v">{p.client || '—'}</span></div>
          <div className="kv"><span className="k">Project manager</span><span className="v">{p.project_manager || 'Unassigned'}</span></div>
          <div className="kv"><span className="k">Supervisor</span><span className="v">{p.supervisor_name || '—'}</span></div>
          {f && (
            <>
              <div className="kv"><span className="k">Payments received</span><span className="v">{rm(f.payments.received)}</span></div>
              <div className="kv"><span className="k">Outstanding</span><span className="v">{rm(f.payments.outstanding)}</span></div>
              <div className="kv"><span className="k">Recorded costs</span><span className="v">{rm(f.payments.recorded_costs)}</span></div>
              <div className="kv"><span className="k">Recorded profitability</span><span className="v">{rm(f.payments.profitability)}</span></div>
            </>
          )}
        </div>
      </div>

      <div className="card mt pad-0">
        <div style={{ padding: '14px 14px 0' }}><strong>Activities ({data.activities.length})</strong></div>
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>Activity</th><th>Category</th><th className="num">Planned</th><th className="num">Completed</th><th className="num">%</th><th>Status</th></tr></thead>
            <tbody>
              {data.activities.map((a) => (
                <tr key={a.id}>
                  <td className="title">{a.title}{a.behind && <span className="badge red" style={{ marginLeft: 6 }}>Late</span>}</td>
                  <td className="small">{a.category || '—'}</td>
                  <td className="num">{a.planned_qty}</td>
                  <td className="num">{a.completed_qty}</td>
                  <td className={`num bold ${a.pct < 40 ? 'red-t' : ''}`}>{pct(a.pct)}</td>
                  <td>{badge(a.status)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="grid c2 mt">
        <div className="card">
          <div className="card-head"><h3>Recent progress entries</h3></div>
          {data.recent_progress.length === 0 ? <Empty icon="check" title="No entries yet" /> : (
            <ul className="list">
              {data.recent_progress.map((r, i) => (
                <li key={i} className="small">• {fmtDate(r.entry_date)} — {r.title}: {num(r.qty)} ({r.worker_count} workers)</li>
              ))}
            </ul>
          )}
        </div>
        <div className="card">
          <div className="card-head"><h3>Tasks & defects</h3></div>
          <div className="small bold mb">Tasks by status</div>
          {data.tasks_by_status.length === 0 ? <div className="small muted">No tasks.</div> : (
            <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
              {data.tasks_by_status.map((t) => <span key={t.status} className="badge blue plain">{t.status}: {t.c}</span>)}
            </div>
          )}
          <div className="small bold mt mb">Defects</div>
          {data.defects.length === 0 ? <div className="small muted">No defects.</div> : (
            <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
              {data.defects.map((d, i) => <span key={i} className="badge plain" style={{ background: 'var(--grey-soft)' }}>{d.severity}/{d.status}: {d.c}</span>)}
            </div>
          )}
          {data.behind.length > 0 && (
            <>
              <div className="small bold mt mb">Behind schedule</div>
              <ul className="list">{data.behind.map((b) => <li key={b.id} className="small red-t">• {b.title} — planned end {b.planned_end}</li>)}</ul>
            </>
          )}
        </div>
      </div>
      <div className="small muted mt">{data.note}</div>
    </div>
  );
}
