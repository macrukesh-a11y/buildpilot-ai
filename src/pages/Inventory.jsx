import React, { useEffect, useState } from 'react';
import { get, post, put, del } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { PageHead, Modal, Field, Empty, Loading, Confirm, useToast, useForm, Tabs, StatCard, Search } from '../components/ui.jsx';
import { Icon } from '../components/icons.jsx';
import { rm, num, fmtDate, badge, statusLabel, todayISO } from '../lib/format.jsx';

const MOVE_TYPES = ['opening', 'receive', 'issue', 'adjust'];

export default function Inventory() {
  const { can } = useAuth();
  const [tab, setTab] = useState('materials');
  const [materials, setMaterials] = useState(null);
  const [error, setError] = useState('');

  const load = () => get('/inventory/materials').then((d) => setMaterials(d.materials)).catch((e) => setError(e.message));
  useEffect(load, []);

  if (error) return <div className="card empty"><div className="t">Could not load inventory</div><div className="d">{error}</div></div>;
  if (!materials) return <Loading />;

  const low = materials.filter((m) => m.low);

  return (
    <>
      <PageHead title="Materials & Inventory" sub="Stock balances, movements, suppliers and purchases (RM)" />
      <Tabs
        active={tab} onChange={setTab}
        tabs={[
          { id: 'materials', label: 'Materials', icon: 'box', count: materials.length },
          { id: 'stock', label: 'Stock movements', icon: 'refresh' },
          { id: 'suppliers', label: 'Suppliers', icon: 'folder' },
          { id: 'purchases', label: 'Purchases', icon: 'money' },
        ]}
      />
      {tab === 'materials' && <MaterialsTab materials={materials} low={low} onChanged={load} />}
      {tab === 'stock' && <StockTab materials={materials} onChanged={load} />}
      {tab === 'suppliers' && <SuppliersTab />}
      {tab === 'purchases' && <PurchasesTab materials={materials} onChanged={load} />}
    </>
  );
}

function MaterialsTab({ materials, low, onChanged }) {
  const { can } = useAuth();
  const toast = useToast();
  const [q, setQ] = useState('');
  const [modal, setModal] = useState(null);
  const [moveFor, setMoveFor] = useState(null);
  const [del, setDel] = useState(null);
  const [busy, setBusy] = useState(false);
  const [onlyLow, setOnlyLow] = useState(false);

  const rows = materials.filter((m) =>
    (!q || `${m.name} ${m.category}`.toLowerCase().includes(q.toLowerCase())) && (!onlyLow || m.low)
  );

  const doDelete = async () => {
    setBusy(true);
    try { await del(`/inventory/materials/${del.id}`); toast.success('Material deleted'); setDel(null); onChanged(); }
    catch (e) { toast.error(e.message); } finally { setBusy(false); }
  };

  return (
    <>
      {low.length > 0 && (
        <div className="card mb" style={{ borderLeft: '4px solid var(--yellow)', padding: '12px 16px' }}>
          <strong className="small">⚠ {low.length} material(s) below minimum: </strong>
          <span className="small">{low.map((m) => `${m.name} (${m.closing} ${m.unit} left)`).join(' · ')}</span>
        </div>
      )}
      <div className="grid c4 mb">
        <StatCard label="Materials tracked" value={materials.length} icon="box" tone="blue" />
        <StatCard label="Low stock" value={low.length} icon="alert" tone={low.length ? 'yellow' : 'green'} onClick={() => setOnlyLow(true)} />
        <StatCard label="Stock movements" value={materials.reduce((s, m) => s + (m.movements || 0), 0)} sub="recorded to date" icon="refresh" tone="purple" />
        <StatCard label="Categories" value={new Set(materials.map((m) => m.category).filter(Boolean)).size} icon="layers" tone="grey" />
      </div>
      <div className="card pad-0">
        <div className="row between" style={{ padding: 14 }}>
          <div className="row tight">
            <Search value={q} onChange={setQ} placeholder="Search materials…" />
            <label className="checkbox" style={{ marginLeft: 6 }}>
              <input type="checkbox" checked={onlyLow} onChange={(e) => setOnlyLow(e.target.checked)} />
              <span className="small">Low stock only</span>
            </label>
          </div>
          {can('inventory.manage') && (
            <div className="row tight">
              <button className="btn secondary" onClick={() => setMoveFor({ new: true })}><Icon name="refresh" size={14} /> Record movement</button>
              <button className="btn primary" onClick={() => setModal({ mode: 'create' })}><Icon name="plus" /> Add material</button>
            </div>
          )}
        </div>
        {rows.length === 0 ? <Empty icon="box" title="No materials match" /> : (
          <div className="table-wrap">
            <table className="data">
              <thead><tr><th>Material</th><th>Category</th><th>Unit</th><th className="num">Closing balance</th><th className="num">Minimum</th><th>Status</th><th></th></tr></thead>
              <tbody>
                {rows.map((m) => (
                  <tr key={m.id}>
                    <td className="title">{m.name}</td>
                    <td className="small">{m.category || '—'}</td>
                    <td>{m.unit}</td>
                    <td className={`num bold ${m.low ? 'red-t' : ''}`}>{num(m.closing)}</td>
                    <td className="num">{num(m.low_stock_threshold)}</td>
                    <td>{m.low ? <span className="badge red">Low stock</span> : <span className="badge green">OK</span>}</td>
                    <td>
                      {can('inventory.manage') && (
                        <div className="row tight" style={{ justifyContent: 'flex-end' }}>
                          <button className="btn xs secondary" onClick={() => setMoveFor(m)}>Movement</button>
                          <button className="btn xs ghost" onClick={() => setModal({ mode: 'edit', material: m })}><Icon name="edit" size={13} /></button>
                          <button className="btn xs ghost" style={{ color: 'var(--red)' }} onClick={() => setDel(m)}><Icon name="trash" size={13} /></button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {modal && <MaterialModal modal={modal} onClose={() => setModal(null)} onSaved={() => { setModal(null); onChanged(); }} />}
      {moveFor && <MovementModal material={moveFor} onClose={() => setMoveFor(null)} onSaved={() => { setMoveFor(null); onChanged(); }} />}
      <Confirm open={Boolean(del)} danger title="Delete material?" busy={busy}
        message={`Delete "${del?.name}"? Materials with stock movements cannot be deleted.`}
        confirmLabel="Delete" onClose={() => setDel(null)} onConfirm={doDelete} />
    </>
  );
}

function MaterialModal({ modal, onClose, onSaved }) {
  const toast = useToast();
  const isEdit = modal.mode === 'edit';
  const m = modal.material || {};
  const form = useForm({ name: m.name || '', unit: m.unit || '', category: m.category || '', low_stock_threshold: m.low_stock_threshold ?? 0 });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const submit = async () => {
    if (!form.validate({ name: { required: true, label: 'Name' }, unit: { required: true, label: 'Unit' }, low_stock_threshold: { number: true, min: 0, label: 'Threshold' } })) return;
    setBusy(true);
    try {
      const body = { ...form.values, low_stock_threshold: Number(form.values.low_stock_threshold) || 0 };
      if (isEdit) await put(`/inventory/materials/${m.id}`, body);
      else await post('/inventory/materials', body);
      toast.success(isEdit ? 'Material updated' : 'Material added'); onSaved();
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <Modal open title={isEdit ? `Edit — ${m.name}` : 'Add material'} onClose={onClose}
      footer={<><button className="btn secondary" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="btn primary" onClick={submit} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button></>}>
      {err && <div style={{ background: 'var(--red-soft)', color: 'var(--red)', padding: 9, borderRadius: 8, marginBottom: 12, fontSize: 13 }}>{err}</div>}
      <div className="form-grid">
        <Field label="Material name" required error={form.errors.name} full>
          <input className={`input ${form.errors.name ? 'invalid' : ''}`} value={form.values.name} onChange={(e) => form.set('name', e.target.value)} placeholder="e.g. Emulsion paint (white)" />
        </Field>
        <Field label="Unit of measure" required error={form.errors.unit} hint="L, kg, m², roll, drum…">
          <input className={`input ${form.errors.unit ? 'invalid' : ''}`} value={form.values.unit} onChange={(e) => form.set('unit', e.target.value)} />
        </Field>
        <Field label="Category"><input className="input" value={form.values.category} onChange={(e) => form.set('category', e.target.value)} placeholder="Paint, Sealant…" /></Field>
        <Field label="Low-stock threshold" error={form.errors.low_stock_threshold} hint="Alert when closing balance falls below this">
          <input className="input" type="number" min="0" step="0.01" value={form.values.low_stock_threshold} onChange={(e) => form.set('low_stock_threshold', e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}

function MovementModal({ material, onClose, onSaved }) {
  const toast = useToast();
  const isNew = material.new;
  const form = useForm({
    material_id: material.id || '', movement_type: 'receive', qty: '',
    movement_date: todayISO(), reference: '', notes: '', project_id: '',
  });
  const [materials, setMaterials] = useState([]);
  const [projects, setProjects] = useState([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  useEffect(() => {
    if (isNew) get('/inventory/materials').then((d) => setMaterials(d.materials)).catch(() => {});
    get('/projects').then((d) => setProjects(d.projects)).catch(() => {});
  }, []);
  const submit = async () => {
    setErr(null);
    if (!form.validate({ material_id: { required: true, label: 'Material' }, qty: { required: true, number: true, min: 0.01, label: 'Quantity' }, movement_date: { required: true, label: 'Date' } })) return;
    setBusy(true);
    try {
      await post('/inventory/stock', {
        material_id: Number(form.values.material_id),
        movement_type: form.values.movement_type,
        qty: Number(form.values.qty),
        movement_date: form.values.movement_date,
        reference: form.values.reference,
        notes: form.values.notes,
        project_id: form.values.project_id ? Number(form.values.project_id) : null,
      });
      toast.success('Stock movement recorded'); onSaved();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const selected = isNew ? materials.find((m) => String(m.id) === String(form.values.material_id)) : material;
  return (
    <Modal open title={`Record stock movement${isNew ? '' : ` — ${material.name}`}`} onClose={onClose}
      footer={<><button className="btn secondary" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="btn primary" onClick={submit} disabled={busy}>{busy ? 'Saving…' : 'Record'}</button></>}>
      {err && <div style={{ background: 'var(--red-soft)', border: '1px solid #f5b5b5', color: 'var(--red)', padding: '9px 12px', borderRadius: 8, marginBottom: 13, fontSize: 13 }}>
        <strong>{err.data?.code === 'INSUFFICIENT_STOCK' ? 'Blocked: ' : 'Error: '}</strong>{err.message}
      </div>}
      <div className="form-grid">
        {isNew && (
          <Field label="Material" required error={form.errors.material_id} full>
            <select className="select" value={form.values.material_id} onChange={(e) => form.set('material_id', e.target.value)}>
              <option value="">Select…</option>
              {materials.map((m) => <option key={m.id} value={m.id}>{m.name} — {m.closing} {m.unit} left</option>)}
            </select>
          </Field>
        )}
        <Field label="Movement type" required>
          <select className="select" value={form.values.movement_type} onChange={(e) => form.set('movement_type', e.target.value)}>
            {MOVE_TYPES.map((t) => <option key={t} value={t}>{statusLabel(t)}</option>)}
          </select>
        </Field>
        <Field label={`Quantity${selected ? ` (${selected.unit})` : ''}`} required error={form.errors.qty}
          hint={form.values.movement_type === 'issue' && selected ? `Available: ${num(selected.closing)} ${selected.unit}` : undefined}>
          <input className={`input ${form.errors.qty ? 'invalid' : ''}`} type="number" min="0.01" step="0.01" autoFocus
            value={form.values.qty} onChange={(e) => form.set('qty', e.target.value)} />
        </Field>
        <Field label="Date" required error={form.errors.movement_date}>
          <input className="input" type="date" max={todayISO()} value={form.values.movement_date} onChange={(e) => form.set('movement_date', e.target.value)} />
        </Field>
        <Field label="Project (optional)">
          <select className="select" value={form.values.project_id} onChange={(e) => form.set('project_id', e.target.value)}>
            <option value="">—</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </Field>
        <Field label="Reference"><input className="input" value={form.values.reference} onChange={(e) => form.set('reference', e.target.value)} placeholder="PO / REQ number" /></Field>
        <Field label="Notes"><input className="input" value={form.values.notes} onChange={(e) => form.set('notes', e.target.value)} /></Field>
      </div>
      {form.values.movement_type === 'adjust' && <div className="small muted mt">Adjustments may be negative (e.g. correction) or positive.</div>}
    </Modal>
  );
}

function StockTab({ materials, onChanged }) {
  const { can } = useAuth();
  const toast = useToast();
  const [all, setAll] = useState(null);
  const [matF, setMatF] = useState('');
  const [typeF, setTypeF] = useState('');
  const [del, setDel] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = () => get('/inventory/stock').then((d) => {
    // compute running balance per material in chronological order
    const sorted = [...d.movements].sort((a, b) => (a.movement_date + String(a.id).padStart(10, '0')).localeCompare(b.movement_date + String(b.id).padStart(10, '0')));
    const running = {};
    const withBal = sorted.map((m) => {
      const sign = m.movement_type === 'issue' ? -1 : 1;
      running[m.material_id] = Math.round(((running[m.material_id] || 0) + sign * m.qty) * 100) / 100;
      return { ...m, balance_after: running[m.material_id] };
    });
    setAll(withBal.reverse()); // newest first for display
  }).catch((e) => toast.error(e.message));
  useEffect(load, []);

  const rows = (all || []).filter((m) =>
    (!matF || String(m.material_id) === String(matF)) && (!typeF || m.movement_type === typeF)
  );

  const doDelete = async () => {
    setBusy(true);
    try { await del(`/inventory/stock/${del.id}`); toast.success('Movement deleted — balance recalculated'); setDel(null); load(); onChanged(); }
    catch (e) { toast.error(e.message); } finally { setBusy(false); }
  };

  if (!all) return <Loading />;
  return (
    <div className="card pad-0">
      <div className="row" style={{ padding: 14, gap: 10 }}>
        <strong style={{ flex: 1 }}>Movement history ({rows.length})</strong>
        <select className="select" style={{ width: 210 }} value={matF} onChange={(e) => setMatF(e.target.value)}>
          <option value="">All materials</option>
          {materials.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>
        <select className="select" style={{ width: 150 }} value={typeF} onChange={(e) => setTypeF(e.target.value)}>
          <option value="">All types</option>
          {MOVE_TYPES.map((t) => <option key={t} value={t}>{statusLabel(t)}</option>)}
        </select>
      </div>
      {rows.length === 0 ? <Empty icon="refresh" title="No movements match" /> : (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>Date</th><th>Material</th><th>Type</th><th className="num">Qty</th><th className="num">Balance after</th><th>Project</th><th>Reference</th><th>By</th><th></th></tr></thead>
            <tbody>
              {rows.map((m) => (
                <tr key={m.id}>
                  <td className="nowrap">{fmtDate(m.movement_date)}</td>
                  <td className="title">{m.material_name}<div className="sub">{m.unit}</div></td>
                  <td><span className={`badge ${m.movement_type === 'receive' || m.movement_type === 'opening' ? 'green' : m.movement_type === 'issue' ? 'yellow' : 'blue'}`}>{statusLabel(m.movement_type)}</span></td>
                  <td className={`num bold ${m.movement_type === 'issue' ? 'red-t' : 'green-t'}`}>{m.movement_type === 'issue' ? '-' : '+'}{num(m.qty)}</td>
                  <td className="num">{num(m.balance_after)}</td>
                  <td className="small">{m.project_name || '—'}</td>
                  <td className="small mono">{m.reference || '—'}</td>
                  <td className="small">{m.entered_by || '—'}</td>
                  <td>{can('inventory.manage') && <button className="btn xs ghost" style={{ color: 'var(--red)' }} onClick={() => setDel(m)}><Icon name="trash" size={12} /></button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Confirm open={Boolean(del)} danger title="Delete movement?" busy={busy}
        message="Deleting this movement will recalculate the material's closing balance. Continue?"
        confirmLabel="Delete" onClose={() => setDel(null)} onConfirm={doDelete} />
    </div>
  );
}

function SuppliersTab() {
  const { can } = useAuth();
  const toast = useToast();
  const [rows, setRows] = useState(null);
  const [modal, setModal] = useState(null);
  const [del, setDel] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = () => get('/inventory/suppliers').then((d) => setRows(d.suppliers)).catch((e) => toast.error(e.message));
  useEffect(load, []);

  const doDelete = async () => {
    setBusy(true);
    try { await del(`/inventory/suppliers/${del.id}`); toast.success('Supplier deleted'); setDel(null); load(); }
    catch (e) { toast.error(e.message); } finally { setBusy(false); }
  };
  if (!rows) return <Loading />;
  return (
    <div className="card pad-0">
      <div className="row between" style={{ padding: 14 }}>
        <strong>Suppliers ({rows.length})</strong>
        {can('inventory.manage') && <button className="btn primary sm" onClick={() => setModal({ mode: 'create' })}><Icon name="plus" size={13} /> Add supplier</button>}
      </div>
      {rows.length === 0 ? <Empty icon="folder" title="No suppliers yet" /> : (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>Supplier</th><th>Contact</th><th>Phone</th><th>Email</th><th>Address</th><th></th></tr></thead>
            <tbody>
              {rows.map((s) => (
                <tr key={s.id}>
                  <td className="title">{s.name}</td>
                  <td>{s.contact_person || '—'}</td>
                  <td className="small">{s.phone || '—'}</td>
                  <td className="small">{s.email || '—'}</td>
                  <td className="small muted">{s.address || '—'}</td>
                  <td>
                    {can('inventory.manage') && (
                      <div className="row tight" style={{ justifyContent: 'flex-end' }}>
                        <button className="btn xs ghost" onClick={() => setModal({ mode: 'edit', supplier: s })}><Icon name="edit" size={13} /></button>
                        <button className="btn xs ghost" style={{ color: 'var(--red)' }} onClick={() => setDel(s)}><Icon name="trash" size={13} /></button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {modal && <SupplierModal modal={modal} onClose={() => setModal(null)} onSaved={() => { setModal(null); load(); }} />}
      <Confirm open={Boolean(del)} danger title="Delete supplier?" busy={busy} message={`Delete "${del?.name}"?`}
        confirmLabel="Delete" onClose={() => setDel(null)} onConfirm={doDelete} />
    </div>
  );
}

function SupplierModal({ modal, onClose, onSaved }) {
  const toast = useToast();
  const isEdit = modal.mode === 'edit';
  const s = modal.supplier || {};
  const form = useForm({ name: s.name || '', contact_person: s.contact_person || '', phone: s.phone || '', email: s.email || '', address: s.address || '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const submit = async () => {
    if (!form.validate({ name: { required: true, label: 'Name' }, email: { match: /^[^\s@]*@?[^\s@]*$/, message: 'Invalid email.' } })) return;
    setBusy(true);
    try {
      if (isEdit) await put(`/inventory/suppliers/${s.id}`, form.values);
      else await post('/inventory/suppliers', form.values);
      toast.success(isEdit ? 'Supplier updated' : 'Supplier added'); onSaved();
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <Modal open title={isEdit ? `Edit — ${s.name}` : 'Add supplier'} onClose={onClose}
      footer={<><button className="btn secondary" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="btn primary" onClick={submit} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button></>}>
      {err && <div style={{ background: 'var(--red-soft)', color: 'var(--red)', padding: 9, borderRadius: 8, marginBottom: 12, fontSize: 13 }}>{err}</div>}
      <div className="form-grid">
        <Field label="Supplier name" required error={form.errors.name} full><input className={`input ${form.errors.name ? 'invalid' : ''}`} value={form.values.name} onChange={(e) => form.set('name', e.target.value)} /></Field>
        <Field label="Contact person"><input className="input" value={form.values.contact_person} onChange={(e) => form.set('contact_person', e.target.value)} /></Field>
        <Field label="Phone"><input className="input" value={form.values.phone} onChange={(e) => form.set('phone', e.target.value)} /></Field>
        <Field label="Email"><input className="input" value={form.values.email} onChange={(e) => form.set('email', e.target.value)} /></Field>
        <Field label="Address"><input className="input" value={form.values.address} onChange={(e) => form.set('address', e.target.value)} /></Field>
      </div>
    </Modal>
  );
}

function PurchasesTab({ materials, onChanged }) {
  const { can } = useAuth();
  const toast = useToast();
  const [rows, setRows] = useState(null);
  const [suppliers, setSuppliers] = useState([]);
  const [projects, setProjects] = useState([]);
  const [open, setOpen] = useState(false);
  const [del, setDel] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = () => get('/inventory/purchases').then((d) => setRows(d.purchases)).catch((e) => toast.error(e.message));
  useEffect(() => {
    load();
    get('/inventory/suppliers').then((d) => setSuppliers(d.suppliers)).catch(() => {});
    get('/projects').then((d) => setProjects(d.projects)).catch(() => {});
  }, []);

  const doDelete = async () => {
    setBusy(true);
    try { await del(`/inventory/purchases/${del.id}`); toast.success('Purchase deleted'); setDel(null); load(); onChanged(); }
    catch (e) { toast.error(e.message); } finally { setBusy(false); }
  };
  if (!rows) return <Loading />;
  const total = rows.reduce((s, p) => s + p.total, 0);
  return (
    <div className="card pad-0">
      <div className="row between" style={{ padding: 14 }}>
        <strong>Purchases ({rows.length}) · total {rm(total)}</strong>
        {can('inventory.manage') && <button className="btn primary sm" onClick={() => setOpen(true)}><Icon name="plus" size={13} /> Record purchase</button>}
      </div>
      {rows.length === 0 ? <Empty icon="money" title="No purchases recorded" /> : (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>Date</th><th>Supplier</th><th>Material</th><th className="num">Qty</th><th className="num">Unit price</th><th className="num">Total</th><th>Ref</th><th>Project</th><th></th></tr></thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.id}>
                  <td className="nowrap">{fmtDate(p.purchase_date)}</td>
                  <td>{p.supplier_name || '—'}</td>
                  <td className="title">{p.material_name}</td>
                  <td className="num">{num(p.qty)} {p.unit}</td>
                  <td className="num">{rm(p.unit_price, 2)}</td>
                  <td className="num bold">{rm(p.total)}</td>
                  <td className="small mono">{p.reference || '—'}</td>
                  <td className="small">{p.project_name || '—'}</td>
                  <td>{can('inventory.manage') && <button className="btn xs ghost" style={{ color: 'var(--red)' }} onClick={() => setDel(p)}><Icon name="trash" size={12} /></button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {open && <PurchaseModal materials={materials} suppliers={suppliers} projects={projects} onClose={() => setOpen(false)} onSaved={() => { setOpen(false); load(); onChanged(); }} />}
      <Confirm open={Boolean(del)} danger title="Delete purchase?" busy={busy} message="Delete this purchase record? Linked stock receipts are not removed automatically."
        confirmLabel="Delete" onClose={() => setDel(null)} onConfirm={doDelete} />
    </div>
  );
}

function PurchaseModal({ materials, suppliers, projects, onClose, onSaved }) {
  const toast = useToast();
  const form = useForm({ supplier_id: '', material_id: '', qty: '', unit_price: '', purchase_date: todayISO(), project_id: '', reference: '', also_receive: true });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const submit = async () => {
    if (!form.validate({ material_id: { required: true, label: 'Material' }, qty: { required: true, number: true, min: 0.01, label: 'Qty' }, unit_price: { required: true, number: true, min: 0, label: 'Price' }, purchase_date: { required: true, label: 'Date' } })) return;
    setBusy(true);
    try {
      await post('/inventory/purchases', {
        ...form.values,
        supplier_id: form.values.supplier_id ? Number(form.values.supplier_id) : null,
        material_id: Number(form.values.material_id),
        qty: Number(form.values.qty),
        unit_price: Number(form.values.unit_price),
        project_id: form.values.project_id ? Number(form.values.project_id) : null,
        also_receive: Boolean(form.values.also_receive),
      });
      toast.success('Purchase recorded'); onSaved();
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  const qty = Number(form.values.qty) || 0;
  const price = Number(form.values.unit_price) || 0;
  return (
    <Modal open title="Record purchase" onClose={onClose}
      footer={<><button className="btn secondary" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="btn primary" onClick={submit} disabled={busy}>{busy ? 'Saving…' : 'Record purchase'}</button></>}>
      {err && <div style={{ background: 'var(--red-soft)', color: 'var(--red)', padding: 9, borderRadius: 8, marginBottom: 12, fontSize: 13 }}>{err}</div>}
      <div className="form-grid">
        <Field label="Material" required error={form.errors.material_id} full>
          <select className="select" value={form.values.material_id} onChange={(e) => form.set('material_id', e.target.value)}>
            <option value="">Select…</option>
            {materials.map((m) => <option key={m.id} value={m.id}>{m.name} ({m.unit})</option>)}
          </select>
        </Field>
        <Field label="Supplier">
          <select className="select" value={form.values.supplier_id} onChange={(e) => form.set('supplier_id', e.target.value)}>
            <option value="">—</option>
            {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </Field>
        <Field label="Project">
          <select className="select" value={form.values.project_id} onChange={(e) => form.set('project_id', e.target.value)}>
            <option value="">—</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </Field>
        <Field label="Quantity" required error={form.errors.qty}><input className="input" type="number" min="0.01" step="0.01" value={form.values.qty} onChange={(e) => form.set('qty', e.target.value)} /></Field>
        <Field label="Unit price (RM)" required error={form.errors.unit_price}><input className="input" type="number" min="0" step="0.01" value={form.values.unit_price} onChange={(e) => form.set('unit_price', e.target.value)} /></Field>
        <Field label="Date" required error={form.errors.purchase_date}><input className="input" type="date" max={todayISO()} value={form.values.purchase_date} onChange={(e) => form.set('purchase_date', e.target.value)} /></Field>
        <Field label="Reference"><input className="input" value={form.values.reference} onChange={(e) => form.set('reference', e.target.value)} placeholder="PO number" /></Field>
        <div className="full right bold" style={{ fontSize: 15 }}>Total: {rm(qty * price, 2)}</div>
        <label className="checkbox full">
          <input type="checkbox" checked={form.values.also_receive} onChange={(e) => form.set('also_receive', e.target.checked)} />
          <span>Also record as stock received (creates a stock movement)</span>
        </label>
      </div>
    </Modal>
  );
}
