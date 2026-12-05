import React, { useEffect, useState } from 'react';
import { get, post, put, del } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { PageHead, Modal, Field, Empty, Loading, Confirm, useToast, useForm, Tabs, StatCard, Search } from '../components/ui.jsx';
import { Icon } from '../components/icons.jsx';
import { HBars, LineArea, Donut } from '../components/charts.jsx';
import { rm, num, pct, fmtDate, badge, statusLabel, todayISO } from '../lib/format.jsx';
import { exportQuotationPDF } from '../lib/exports.js';

const COST_TYPES = ['labour', 'material', 'equipment', 'transport', 'subcontractor', 'other'];
const Q_STATUSES = ['draft', 'sent', 'approved', 'rejected'];

export default function Financials() {
  const [tab, setTab] = useState('summary');
  const [projects, setProjects] = useState([]);
  const [projectId, setProjectId] = useState('');
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    get('/projects').then((d) => {
      const active = d.projects.find((p) => p.status === 'in_progress') || d.projects[0];
      setProjects(d.projects);
      setProjectId(String(active?.id || ''));
    }).catch((e) => setError(e.message));
  }, []);

  const reload = () => setReloadKey((k) => k + 1);
  if (error) return <div className="card empty"><div className="t">Could not load</div><div className="d">{error}</div></div>;
  if (!projects.length && !error) return <Loading />;

  return (
    <>
      <PageHead title="Costs & Quotations" sub="Budget vs actual, payments, profitability and quotations (RM)" />
      <div className="row mb">
        <label className="small bold">Project</label>
        <select className="select" style={{ width: 320 }} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </div>
      <Tabs
        active={tab} onChange={setTab}
        tabs={[
          { id: 'summary', label: 'Summary', icon: 'dashboard' },
          { id: 'costs', label: 'Costs', icon: 'money' },
          { id: 'budgets', label: 'Budgets', icon: 'layers' },
          { id: 'payments', label: 'Payments', icon: 'refresh' },
          { id: 'quotes', label: 'Quotations', icon: 'doc' },
        ]}
      />
      {projectId && (
        <>
          {tab === 'summary' && <SummaryTab projectId={projectId} key={`s${reloadKey}`} />}
          {tab === 'costs' && <CostsTab projectId={projectId} onChanged={reload} key={`c${reloadKey}`} />}
          {tab === 'budgets' && <BudgetsTab projectId={projectId} key={`b${reloadKey}`} />}
          {tab === 'payments' && <PaymentsTab projectId={projectId} onChanged={reload} key={`p${reloadKey}`} />}
          {tab === 'quotes' && <QuotesTab projectId={projectId} projects={projects} onChanged={reload} key={`q${reloadKey}`} />}
        </>
      )}
    </>
  );
}

function SummaryTab({ projectId }) {
  const toast = useToast();
  const [s, setS] = useState(null);
  useEffect(() => { get(`/financial/summary?project_id=${projectId}`).then(setS).catch((e) => toast.error(e.message)); }, [projectId]);
  if (!s) return <Loading />;

  const over = s.by_type.filter((t) => t.overBudget);
  return (
    <>
      <div className="grid c4 mb">
        <div className="stat center">
          <Donut value={s.totals.pct_used} label="Budget used" size={118} color={s.totals.over_budget ? '#dc2626' : '#2563eb'} />
          <div className="small muted mt">{rm(s.totals.actual)} of {rm(s.totals.budget)}</div>
        </div>
        <StatCard label="Contract value" value={rm(s.project.contract_value)} sub={s.project.name} icon="money" tone="purple" />
        <StatCard label="Payments received" value={rm(s.payments.received)} sub={`Outstanding ${rm(s.payments.outstanding)}`} icon="download" tone="green" />
        <StatCard label="Recorded profitability" value={rm(s.profitability.value)}
          sub={`${pct(s.profitability.margin_pct)} margin · ${s.profitability.note.split('(')[1]?.replace(')', '') || 'not a forecast'}`}
          icon="trend" tone={s.profitability.value >= 0 ? 'green' : 'red'} />
      </div>

      {over.length > 0 && (
        <div className="card mb" style={{ borderLeft: '4px solid var(--red)', padding: '12px 16px' }}>
          <strong className="small">⚠ Over budget: </strong>
          <span className="small">{over.map((t) => `${t.cost_type} (${rm(t.actual)} of ${rm(t.budget)})`).join(' · ')}</span>
        </div>
      )}

      <div className="grid c2">
        <div className="card">
          <div className="card-head"><h3>Budget vs actual by type</h3></div>
          <HBars rows={s.by_type.filter((t) => t.budget > 0 || t.actual > 0).map((t) => ({ label: t.cost_type, a: t.budget, b: t.actual }))} />
        </div>
        <div className="card">
          <div className="card-head"><h3>Monthly cost trend</h3></div>
          {s.trend.length === 0 ? <Empty icon="trend" title="No costs recorded yet" /> : (
            <LineArea data={s.trend.map((t) => ({ label: t.month, value: t.amount }))} format={(v) => rm(v)} color="#7c3aed" />
          )}
          <div className="small muted mt">Average monthly spend: {rm(s.avg_monthly_spend)}</div>
        </div>
      </div>

      <div className="card mt pad-0">
        <div style={{ padding: '14px 14px 0' }}><strong>Detail by cost type</strong></div>
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>Type</th><th className="num">Budget</th><th className="num">Actual</th><th className="num">Variance</th><th className="num">Used</th><th>Status</th></tr></thead>
            <tbody>
              {s.by_type.map((t) => (
                <tr key={t.cost_type}>
                  <td className="title" style={{ textTransform: 'capitalize' }}>{t.cost_type}</td>
                  <td className="num">{rm(t.budget)}</td>
                  <td className="num">{rm(t.actual)}</td>
                  <td className={`num ${t.variance < 0 ? 'red-t' : 'green-t'}`}>{rm(t.variance)}</td>
                  <td className="num">{pct(t.pctUsed)}</td>
                  <td>{t.overBudget ? <span className="badge red">Over budget</span> : t.pctUsed > 85 ? <span className="badge yellow">Watch</span> : <span className="badge green">On track</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

function CostsTab({ projectId, onChanged }) {
  const { can } = useAuth();
  const toast = useToast();
  const [rows, setRows] = useState(null);
  const [open, setOpen] = useState(false);
  const [del, setDel] = useState(null);
  const [busy, setBusy] = useState(false);
  const [typeF, setTypeF] = useState('');

  const load = () => {
    const qs = new URLSearchParams({ project_id: projectId });
    if (typeF) qs.set('cost_type', typeF);
    get(`/financial/costs?${qs}`).then((d) => setRows(d.costs)).catch((e) => toast.error(e.message));
  };
  useEffect(load, [projectId, typeF]);

  const doDelete = async () => {
    setBusy(true);
    try { await del(`/financial/costs/${del.id}`); toast.success('Cost deleted'); setDel(null); load(); onChanged(); }
    catch (e) { toast.error(e.message); } finally { setBusy(false); }
  };
  if (!rows) return <Loading />;
  const total = rows.reduce((s, c) => s + c.amount, 0);
  return (
    <div className="card pad-0">
      <div className="row between" style={{ padding: 14 }}>
        <div className="row tight">
          <strong>Costs ({rows.length}) · {rm(total)}</strong>
          <select className="select" style={{ width: 160 }} value={typeF} onChange={(e) => setTypeF(e.target.value)}>
            <option value="">All types</option>
            {COST_TYPES.map((t) => <option key={t} value={t}>{statusLabel(t)}</option>)}
          </select>
        </div>
        {can('costs.manage') && <button className="btn primary sm" onClick={() => setOpen(true)}><Icon name="plus" size={13} /> Record cost</button>}
      </div>
      {rows.length === 0 ? <Empty icon="money" title="No costs recorded" /> : (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>Date</th><th>Type</th><th>Description</th><th className="num">Amount</th><th>Recorded by</th><th></th></tr></thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.id}>
                  <td className="nowrap">{fmtDate(c.cost_date)}</td>
                  <td><span className="badge blue plain" style={{ textTransform: 'capitalize' }}>{c.cost_type}</span></td>
                  <td>{c.description}</td>
                  <td className="num bold">{rm(c.amount)}</td>
                  <td className="small">{c.recorded_by_name || '—'}</td>
                  <td>
                    {can('costs.manage') && (
                      <div className="row tight" style={{ justifyContent: 'flex-end' }}>
                        <button className="btn xs ghost" style={{ color: 'var(--red)' }} onClick={() => setDel(c)}><Icon name="trash" size={12} /></button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {open && <CostModal projectId={projectId} onClose={() => setOpen(false)} onSaved={() => { setOpen(false); load(); onChanged(); }} />}
      <Confirm open={Boolean(del)} danger title="Delete cost?" busy={busy} message={`Delete ${rm(del?.amount)} (${del?.description})?`}
        confirmLabel="Delete" onClose={() => setDel(null)} onConfirm={doDelete} />
    </div>
  );
}

function CostModal({ projectId, onClose, onSaved }) {
  const toast = useToast();
  const form = useForm({ cost_type: 'labour', amount: '', cost_date: todayISO(), description: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const submit = async () => {
    if (!form.validate({ amount: { required: true, number: true, min: 0.01, label: 'Amount' }, cost_date: { required: true, label: 'Date' }, description: { required: true, label: 'Description' } })) return;
    setBusy(true);
    try {
      await post('/financial/costs', { ...form.values, project_id: Number(projectId), amount: Number(form.values.amount) });
      toast.success('Cost recorded'); onSaved();
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <Modal open title="Record cost" onClose={onClose}
      footer={<><button className="btn secondary" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="btn primary" onClick={submit} disabled={busy}>{busy ? 'Saving…' : 'Record'}</button></>}>
      {err && <div style={{ background: 'var(--red-soft)', color: 'var(--red)', padding: 9, borderRadius: 8, marginBottom: 12, fontSize: 13 }}>{err}</div>}
      <div className="form-grid">
        <Field label="Cost type" required>
          <select className="select" value={form.values.cost_type} onChange={(e) => form.set('cost_type', e.target.value)}>
            {COST_TYPES.map((t) => <option key={t} value={t}>{statusLabel(t)}</option>)}
          </select>
        </Field>
        <Field label="Amount (RM)" required error={form.errors.amount}>
          <input className={`input ${form.errors.amount ? 'invalid' : ''}`} type="number" min="0.01" step="0.01" value={form.values.amount} onChange={(e) => form.set('amount', e.target.value)} />
        </Field>
        <Field label="Date" required error={form.errors.cost_date}>
          <input className="input" type="date" max={todayISO()} value={form.values.cost_date} onChange={(e) => form.set('cost_date', e.target.value)} />
        </Field>
        <Field label="Description" required error={form.errors.description} full>
          <input className={`input ${form.errors.description ? 'invalid' : ''}`} value={form.values.description} onChange={(e) => form.set('description', e.target.value)} placeholder="e.g. Weekly wages — painting crew W49" />
        </Field>
      </div>
    </Modal>
  );
}

function BudgetsTab({ projectId }) {
  const { can } = useAuth();
  const toast = useToast();
  const [budgets, setBudgets] = useState(null);
  const [summary, setSummary] = useState(null);
  const [draft, setDraft] = useState({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const load = () => {
    get(`/financial/budgets?project_id=${projectId}`).then((d) => {
      const map = {};
      for (const b of d.budgets) map[b.cost_type] = b.amount;
      setBudgets(map);
      setDraft(map);
    }).catch((e) => toast.error(e.message));
    get(`/financial/summary?project_id=${projectId}`).then(setSummary).catch(() => {});
  };
  useEffect(load, [projectId]);

  const save = async () => {
    setBusy(true); setErr('');
    try {
      const entries = COST_TYPES.map((t) => ({ cost_type: t, amount: Number(draft[t]) || 0 }));
      await put('/financial/budgets', { project_id: Number(projectId), entries });
      toast.success('Budgets saved'); load();
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };

  if (!budgets) return <Loading />;
  const totalDraft = COST_TYPES.reduce((s, t) => s + (Number(draft[t]) || 0), 0);
  return (
    <div className="card">
      <div className="card-head">
        <h3>Budget lines</h3>
        {can('budgets.manage') ? (
          <button className="btn primary" onClick={save} disabled={busy}><Icon name="save" size={14} /> {busy ? 'Saving…' : 'Save budgets'}</button>
        ) : <span className="badge grey plain">read-only</span>}
      </div>
      {err && <div style={{ background: 'var(--red-soft)', color: 'var(--red)', padding: 9, borderRadius: 8, marginBottom: 12, fontSize: 13 }}>{err}</div>}
      <div className="table-wrap">
        <table className="data">
          <thead><tr><th>Type</th><th className="num">Budget (RM)</th><th className="num">Actual to date</th><th className="num">Used %</th></tr></thead>
          <tbody>
            {COST_TYPES.map((t) => {
              const actual = summary?.by_type.find((x) => x.cost_type === t)?.actual || 0;
              const b = Number(draft[t]) || 0;
              const used = b > 0 ? (actual / b) * 100 : 0;
              return (
                <tr key={t}>
                  <td className="title" style={{ textTransform: 'capitalize' }}>{t}</td>
                  <td className="num">
                    <input className="input" style={{ width: 150, textAlign: 'right' }} type="number" min="0" step="100"
                      value={draft[t] ?? ''} disabled={!can('budgets.manage')}
                      onChange={(e) => setDraft((d) => ({ ...d, [t]: e.target.value }))} />
                  </td>
                  <td className="num">{rm(actual)}</td>
                  <td className={`num ${used > 100 ? 'red-t bold' : ''}`}>{b > 0 ? pct(used) : '—'}</td>
                </tr>
              );
            })}
            <tr style={{ background: 'var(--card-2)' }}>
              <td className="bold">Total</td>
              <td className="num bold">{rm(totalDraft)}</td>
              <td className="num bold">{rm(summary?.totals.actual || 0)}</td>
              <td className="num bold">{summary && summary.totals.budget > 0 ? pct((summary.totals.actual / summary.totals.budget) * 100) : '—'}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div className="small muted mt">Budget changes are recorded in the audit history. Actuals are live sums of cost records.</div>
    </div>
  );
}

function PaymentsTab({ projectId, onChanged }) {
  const { can } = useAuth();
  const toast = useToast();
  const [rows, setRows] = useState(null);
  const [open, setOpen] = useState(false);
  const [del, setDel] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = () => get(`/financial/payments?project_id=${projectId}`).then((d) => setRows(d.payments)).catch((e) => toast.error(e.message));
  useEffect(load, [projectId]);

  const doDelete = async () => {
    setBusy(true);
    try { await del(`/financial/payments/${del.id}`); toast.success('Payment deleted'); setDel(null); load(); onChanged(); }
    catch (e) { toast.error(e.message); } finally { setBusy(false); }
  };
  if (!rows) return <Loading />;
  const inn = rows.filter((r) => r.direction === 'in').reduce((s, r) => s + r.amount, 0);
  const out = rows.filter((r) => r.direction === 'out').reduce((s, r) => s + r.amount, 0);
  return (
    <div className="card pad-0">
      <div className="row between" style={{ padding: 14 }}>
        <div className="row" style={{ gap: 18 }}>
          <strong>Payments ({rows.length})</strong>
          <span className="badge green">In: {rm(inn)}</span>
          <span className="badge red">Out: {rm(out)}</span>
        </div>
        {can('payments.manage') && <button className="btn primary sm" onClick={() => setOpen(true)}><Icon name="plus" size={13} /> Record payment</button>}
      </div>
      {rows.length === 0 ? <Empty icon="money" title="No payments recorded" /> : (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>Date</th><th>Direction</th><th>Description</th><th>Reference</th><th className="num">Amount</th><th></th></tr></thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.id}>
                  <td className="nowrap">{fmtDate(p.pay_date)}</td>
                  <td>{p.direction === 'in' ? <span className="badge green">Received</span> : <span className="badge red">Paid out</span>}</td>
                  <td>{p.description}</td>
                  <td className="small mono">{p.reference || '—'}</td>
                  <td className="num bold">{rm(p.amount)}</td>
                  <td>{can('payments.manage') && <button className="btn xs ghost" style={{ color: 'var(--red)' }} onClick={() => setDel(p)}><Icon name="trash" size={12} /></button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {open && <PaymentModal projectId={projectId} onClose={() => setOpen(false)} onSaved={() => { setOpen(false); load(); onChanged(); }} />}
      <Confirm open={Boolean(del)} danger title="Delete payment?" busy={busy} message={`Delete ${rm(del?.amount)} payment record?`}
        confirmLabel="Delete" onClose={() => setDel(null)} onConfirm={doDelete} />
    </div>
  );
}

function PaymentModal({ projectId, onClose, onSaved }) {
  const toast = useToast();
  const form = useForm({ direction: 'in', amount: '', pay_date: todayISO(), description: '', reference: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const submit = async () => {
    if (!form.validate({ amount: { required: true, number: true, min: 0.01, label: 'Amount' }, pay_date: { required: true, label: 'Date' }, description: { required: true, label: 'Description' } })) return;
    setBusy(true);
    try {
      await post('/financial/payments', { ...form.values, project_id: Number(projectId), amount: Number(form.values.amount) });
      toast.success('Payment recorded'); onSaved();
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <Modal open title="Record payment" onClose={onClose}
      footer={<><button className="btn secondary" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="btn primary" onClick={submit} disabled={busy}>{busy ? 'Saving…' : 'Record'}</button></>}>
      {err && <div style={{ background: 'var(--red-soft)', color: 'var(--red)', padding: 9, borderRadius: 8, marginBottom: 12, fontSize: 13 }}>{err}</div>}
      <div className="form-grid">
        <Field label="Direction" required>
          <select className="select" value={form.values.direction} onChange={(e) => form.set('direction', e.target.value)}>
            <option value="in">Money in (client payment)</option>
            <option value="out">Money out (supplier/subcontractor)</option>
          </select>
        </Field>
        <Field label="Amount (RM)" required error={form.errors.amount}>
          <input className={`input ${form.errors.amount ? 'invalid' : ''}`} type="number" min="0.01" step="0.01" value={form.values.amount} onChange={(e) => form.set('amount', e.target.value)} />
        </Field>
        <Field label="Date" required error={form.errors.pay_date}><input className="input" type="date" max={todayISO()} value={form.values.pay_date} onChange={(e) => form.set('pay_date', e.target.value)} /></Field>
        <Field label="Reference"><input className="input" value={form.values.reference} onChange={(e) => form.set('reference', e.target.value)} placeholder="INV / PYMT number" /></Field>
        <Field label="Description" required error={form.errors.description} full><input className={`input ${form.errors.description ? 'invalid' : ''}`} value={form.values.description} onChange={(e) => form.set('description', e.target.value)} /></Field>
      </div>
    </Modal>
  );
}

function QuotesTab({ projectId, projects, onChanged }) {
  const { can } = useAuth();
  const toast = useToast();
  const [rows, setRows] = useState(null);
  const [modal, setModal] = useState(null);
  const [view, setView] = useState(null);
  const [del, setDel] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = () => get('/financial/quotations').then((d) => setRows(d.quotations)).catch((e) => toast.error(e.message));
  useEffect(load, []);

  const setStatus = async (q, status) => {
    try { await put(`/financial/quotations/${q.id}`, { status }); toast.success(`${q.quote_number} → ${statusLabel(status)}`); load(); onChanged(); }
    catch (e) { toast.error(e.message); }
  };
  const doDelete = async () => {
    setBusy(true);
    try { await del(`/financial/quotations/${del.id}`); toast.success('Quotation deleted'); setDel(null); load(); onChanged(); }
    catch (e) { toast.error(e.message); } finally { setBusy(false); }
  };
  const doPdf = async (q) => {
    try {
      const proj = projects.find((p) => p.id === q.project_id);
      await exportQuotationPDF(q, proj?.name || '');
      toast.success('Quotation PDF downloaded');
    } catch (e) { toast.error(`PDF export failed: ${e.message}`); }
  };

  if (!rows) return <Loading />;
  return (
    <div className="card pad-0">
      <div className="row between" style={{ padding: 14 }}>
        <strong>Quotations ({rows.length})</strong>
        {can('quotations.manage') && <button className="btn primary sm" onClick={() => setModal({ mode: 'create' })}><Icon name="plus" size={13} /> New quotation</button>}
      </div>
      {rows.length === 0 ? <Empty icon="doc" title="No quotations yet" /> : (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>Number</th><th>Title</th><th>Client</th><th>Status</th><th className="num">Total</th><th>Valid until</th><th></th></tr></thead>
            <tbody>
              {rows.map((q) => (
                <tr key={q.id}>
                  <td className="mono bold" style={{ cursor: 'pointer', color: 'var(--primary)' }} onClick={() => setView(q)}>{q.quote_number}</td>
                  <td className="title">{q.title}<div className="sub">{q.items.length} items · created by {q.created_by_name}</div></td>
                  <td className="small">{q.client || '—'}</td>
                  <td>{badge(q.status)}</td>
                  <td className="num bold">{rm(q.total)}</td>
                  <td className="small nowrap">{fmtDate(q.valid_until)}</td>
                  <td>
                    <div className="row tight" style={{ justifyContent: 'flex-end', flexWrap: 'nowrap' }}>
                      <button className="btn xs ghost" onClick={() => setView(q)}><Icon name="eye" size={13} /></button>
                      <button className="btn xs secondary" onClick={() => doPdf(q)}><Icon name="download" size={12} /> PDF</button>
                      {q.status === 'draft' && can('quotations.manage') && <button className="btn xs primary" onClick={() => setStatus(q, 'sent')}>Send</button>}
                      {q.status === 'sent' && can('quotations.approve') && (
                        <>
                          <button className="btn xs success" onClick={() => setStatus(q, 'approved')}>Approve</button>
                          <button className="btn xs ghost" style={{ color: 'var(--red)' }} onClick={() => setStatus(q, 'rejected')}>Reject</button>
                        </>
                      )}
                      {can('quotations.manage') && <button className="btn xs ghost" style={{ color: 'var(--red)' }} onClick={() => setDel(q)}><Icon name="trash" size={12} /></button>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {modal && <QuoteModal modal={modal} projectId={projectId} projects={projects} onClose={() => setModal(null)} onSaved={() => { setModal(null); load(); onChanged(); }} />}
      {view && <QuoteView q={view} projects={projects} onClose={() => setView(null)} onPdf={() => doPdf(view)} />}
      <Confirm open={Boolean(del)} danger title="Delete quotation?" busy={busy} message={`Delete ${del?.quote_number} — ${del?.title}?`}
        confirmLabel="Delete" onClose={() => setDel(null)} onConfirm={doDelete} />
    </div>
  );
}

function QuoteView({ q, projects, onClose, onPdf }) {
  const proj = projects.find((p) => p.id === q.project_id);
  return (
    <Modal open wide title={`${q.quote_number} — ${q.title}`} onClose={onClose}
      footer={<>
        <button className="btn secondary" onClick={onClose}>Close</button>
        <button className="btn primary" onClick={onPdf}><Icon name="download" size={14} /> Export PDF</button>
      </>}>
      <div className="row between mb">
        <div>
          <div className="small muted">Client</div><div className="bold">{q.client || '—'}</div>
        </div>
        <div className="right">
          <div className="small muted">Status</div>{badge(q.status)}
        </div>
      </div>
      <div className="kv"><span className="k">Project</span><span className="v">{proj?.name || '—'}</span></div>
      <div className="kv"><span className="k">Created</span><span className="v">{fmtDate(q.created_at)}</span></div>
      <div className="kv"><span className="k">Valid until</span><span className="v">{fmtDate(q.valid_until)}</span></div>
      <div className="table-wrap mt">
        <table className="data">
          <thead><tr><th>#</th><th>Description</th><th className="num">Qty</th><th>Unit</th><th className="num">Rate</th><th className="num">Amount</th></tr></thead>
          <tbody>
            {q.items.map((it, i) => (
              <tr key={i}>
                <td>{i + 1}</td><td>{it.desc}</td><td className="num">{it.qty}</td><td>{it.unit}</td>
                <td className="num">{rm(it.price, 2)}</td><td className="num bold">{rm(it.qty * it.price, 2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="right mt" style={{ maxWidth: 300, marginLeft: 'auto' }}>
        <div className="kv"><span className="k">Subtotal</span><span className="v">{rm(q.subtotal)}</span></div>
        <div className="kv"><span className="k">SST {q.tax_rate}%</span><span className="v">{rm(q.tax_amount)}</span></div>
        {Number(q.discount) > 0 && <div className="kv"><span className="k">Discount</span><span className="v">-{rm(q.discount)}</span></div>}
        <div className="kv" style={{ fontSize: 17 }}><span className="k bold">TOTAL</span><span className="v">{rm(q.total)}</span></div>
      </div>
      {q.notes && <div className="small muted mt">Notes: {q.notes}</div>}
    </Modal>
  );
}

function QuoteModal({ modal, projectId, projects, onClose, onSaved }) {
  const toast = useToast();
  const isEdit = modal.mode === 'edit';
  const q = modal.quote || {};
  const form = useForm({
    title: q.title || '', client: q.client || '', project_id: q.project_id || projectId,
    tax_rate: q.tax_rate ?? 8, discount: q.discount ?? 0, valid_until: q.valid_until || '', notes: q.notes || '',
  });
  const [items, setItems] = useState(q.items?.length ? q.items.map((it) => ({ ...it })) : [{ desc: '', qty: 1, unit: 'm²', price: '' }]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const setItem = (i, k, v) => setItems((arr) => arr.map((it, idx) => (idx === i ? { ...it, [k]: v } : it)));
  const subtotal = items.reduce((s, it) => s + (Number(it.qty) || 0) * (Number(it.price) || 0), 0);
  const tax = subtotal * ((Number(form.values.tax_rate) || 0) / 100);
  const total = subtotal + tax - (Number(form.values.discount) || 0);

  const submit = async () => {
    setErr('');
    const ok = form.validate({
      title: { required: true, label: 'Title' },
      valid_until: { required: true, label: 'Valid until' },
      tax_rate: { number: true, min: 0, max: 30, label: 'Tax rate' },
      discount: { number: true, min: 0, label: 'Discount' },
    });
    if (!ok) return;
    for (const [i, it] of items.entries()) {
      if (!it.desc.trim()) { setErr(`Line ${i + 1}: description is required.`); return; }
      if (!(Number(it.qty) > 0)) { setErr(`Line ${i + 1}: quantity must be greater than zero.`); return; }
      if (!(Number(it.price) >= 0) || it.price === '') { setErr(`Line ${i + 1}: price is required.`); return; }
    }
    setBusy(true);
    try {
      await post('/financial/quotations', {
        ...form.values,
        project_id: form.values.project_id ? Number(form.values.project_id) : null,
        tax_rate: Number(form.values.tax_rate) || 0,
        discount: Number(form.values.discount) || 0,
        items: items.map((it) => ({ ...it, qty: Number(it.qty), price: Number(it.price) })),
      });
      toast.success('Quotation created as draft'); onSaved();
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };

  return (
    <Modal open wide title="New quotation" onClose={onClose}
      footer={<>
        <div className="right" style={{ flex: 1, marginRight: 12, alignSelf: 'center' }}>
          <span className="small muted">TOTAL </span><strong style={{ fontSize: 16 }}>{rm(total, 2)}</strong>
        </div>
        <button className="btn secondary" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="btn primary" onClick={submit} disabled={busy}>{busy ? 'Saving…' : 'Create draft'}</button>
      </>}>
      {err && <div style={{ background: 'var(--red-soft)', color: 'var(--red)', padding: 9, borderRadius: 8, marginBottom: 12, fontSize: 13 }}>{err}</div>}
      <div className="form-grid">
        <Field label="Title" required error={form.errors.title} full><input className={`input ${form.errors.title ? 'invalid' : ''}`} value={form.values.title} onChange={(e) => form.set('title', e.target.value)} placeholder="e.g. Additional ACP canopy reseal" /></Field>
        <Field label="Client"><input className="input" value={form.values.client} onChange={(e) => form.set('client', e.target.value)} /></Field>
        <Field label="Linked project">
          <select className="select" value={form.values.project_id} onChange={(e) => form.set('project_id', e.target.value)}>
            <option value="">—</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </Field>
        <Field label="SST rate (%)" error={form.errors.tax_rate}><input className="input" type="number" min="0" max="30" value={form.values.tax_rate} onChange={(e) => form.set('tax_rate', e.target.value)} /></Field>
        <Field label="Discount (RM)" error={form.errors.discount}><input className="input" type="number" min="0" step="0.01" value={form.values.discount} onChange={(e) => form.set('discount', e.target.value)} /></Field>
        <Field label="Valid until" required error={form.errors.valid_until}><input className="input" type="date" value={form.values.valid_until} onChange={(e) => form.set('valid_until', e.target.value)} /></Field>
        <Field label="Notes"><input className="input" value={form.values.notes} onChange={(e) => form.set('notes', e.target.value)} /></Field>
      </div>

      <div className="row between mt" style={{ marginBottom: 8 }}>
        <strong className="small">Line items</strong>
        <button className="btn xs secondary" onClick={() => setItems((a) => [...a, { desc: '', qty: 1, unit: 'm²', price: '' }])}><Icon name="plus" size={12} /> Add line</button>
      </div>
      <div className="col" style={{ gap: 9 }}>
        {items.map((it, i) => (
          <div key={i} className="row" style={{ gap: 8, alignItems: 'flex-start' }}>
            <input className="input" style={{ flex: 3 }} placeholder="Description" value={it.desc} onChange={(e) => setItem(i, 'desc', e.target.value)} />
            <input className="input" style={{ width: 80 }} type="number" min="0.01" step="0.01" placeholder="Qty" value={it.qty} onChange={(e) => setItem(i, 'qty', e.target.value)} />
            <input className="input" style={{ width: 70 }} placeholder="Unit" value={it.unit} onChange={(e) => setItem(i, 'unit', e.target.value)} />
            <input className="input" style={{ width: 110 }} type="number" min="0" step="0.01" placeholder="Rate" value={it.price} onChange={(e) => setItem(i, 'price', e.target.value)} />
            <div className="small bold nowrap" style={{ width: 100, textAlign: 'right', paddingTop: 9 }}>{rm((Number(it.qty) || 0) * (Number(it.price) || 0), 2)}</div>
            <button className="btn xs ghost" style={{ color: 'var(--red)', marginTop: 5 }} disabled={items.length === 1}
              onClick={() => setItems((a) => a.filter((_, idx) => idx !== i))}>×</button>
          </div>
        ))}
      </div>
      <div className="right mt">
        <div className="kv"><span className="k">Subtotal</span><span className="v">{rm(subtotal, 2)}</span></div>
        <div className="kv"><span className="k">SST</span><span className="v">{rm(tax, 2)}</span></div>
        <div className="kv"><span className="k">Total</span><span className="v">{rm(total, 2)}</span></div>
      </div>
    </Modal>
  );
}
