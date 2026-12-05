import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { get, put, upload, del } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { PageHead, Loading, Empty, useToast, StatCard, Field } from '../components/ui.jsx';
import { Icon } from '../components/icons.jsx';

export const STATUS_HEX = {
  completed: '#16A34A',
  in_progress: '#EAB308',
  not_started: '#DC2626',
  not_updated: '#94A3B8',
};
const STATUSES = ['completed', 'in_progress', 'not_started', 'not_updated'];
const STATUS_LABEL = { completed: 'Completed', in_progress: 'In progress', not_started: 'Not started', not_updated: 'Not updated' };

export default function BuildingView() {
  const { can } = useAuth();
  const toast = useToast();
  const [projects, setProjects] = useState([]);
  const [projectId, setProjectId] = useState('');
  const [tree, setTree] = useState(null);
  const [error, setError] = useState('');
  const [buildingId, setBuildingId] = useState(null);
  const [floorNo, setFloorNo] = useState(1);
  const [mode, setMode] = useState('2d');
  const [selected, setSelected] = useState(null); // {kind:'room'|'section', node, floor}
  const [busy, setBusy] = useState(false);
  const fileRef = useRef(null);

  useEffect(() => {
    get('/projects').then((d) => {
      const active = d.projects.find((p) => p.status === 'in_progress') || d.projects[0];
      setProjects(d.projects);
      setProjectId(String(active?.id || ''));
    }).catch((e) => setError(e.message));
  }, []);

  const load = useCallback(() => {
    if (!projectId) return;
    setTree(null);
    get(`/building/${projectId}`).then((d) => {
      setTree(d);
      setBuildingId((prev) => prev ?? d.buildings[0]?.id ?? null);
    }).catch((e) => { setError(e.message); setTree({ _err: e.message }); });
  }, [projectId]);
  useEffect(load, [load]);

  const building = tree?.buildings?.find((b) => b.id === buildingId) || tree?.buildings?.[0] || null;
  const floor = building?.floors?.find((f) => f.floor_no === floorNo) || building?.floors?.[0] || null;

  useEffect(() => { if (building && !building.floors.some((f) => f.floor_no === floorNo)) setFloorNo(building.floors[0]?.floor_no || 1); }, [building]);

  const setStatus = async (kind, status, ids) => {
    if (busy) return;
    setBusy(true);
    try {
      let path;
      if (kind === 'room') path = `/building/rooms/${ids.roomId}`;
      else if (kind === 'section') path = `/building/sections/${ids.sectionId}`;
      else if (kind === 'floor') path = `/building/floors/${ids.buildingId}/${ids.floorNo}`;
      else path = `/building/${ids.buildingId}/status`;
      await put(path, { status });
      toast.success(`${kind === 'room' ? 'Room' : kind === 'section' ? 'Section' : kind === 'floor' ? 'Floor' : 'Building'} → ${STATUS_LABEL[status]}`);
      load();
    } catch (e) { toast.error(e.message); } finally { setBusy(false); }
  };

  const uploadModel = async (file) => {
    if (!file || !building) return;
    if (!/\.(glb|gltf)$/i.test(file.name)) { toast.error('Only .glb or .gltf model files are accepted.'); return; }
    if (file.size > 60 * 1024 * 1024) { toast.error('Model file must be 60 MB or smaller.'); return; }
    const fd = new FormData();
    fd.append('model', file);
    setBusy(true);
    try {
      const r = await upload(`/buildings/${building.id}/model`, fd);
      toast.success(`Model uploaded: ${r.original_name}`);
      load();
    } catch (e) { toast.error(e.message); } finally { setBusy(false); if (fileRef.current) fileRef.current.value = ''; }
  };

  const removeModel = async () => {
    if (!building) return;
    setBusy(true);
    try { await del(`/buildings/${building.id}/model`); toast.success('Uploaded model removed'); load(); }
    catch (e) { toast.error(e.message); } finally { setBusy(false); }
  };

  if (error && !tree) return <div className="card empty"><div className="t">Could not load building view</div><div className="d">{error}</div></div>;
  if (!tree) return <Loading />;
  if (tree._err) return <div className="card empty"><div className="t">Could not load building view</div><div className="d">{tree._err}</div></div>;
  if (!tree.buildings.length) return (
    <>
      <PageHead title="Building View" sub="2D floor plans and interactive 3D visualisation" />
      <Empty icon="building" title="No buildings yet">
        Add buildings from Projects → Project detail → Buildings tab.
      </Empty>
    </>
  );

  const canManage = can('building.manage');
  const hasGlb = Boolean(building?.glb_path);

  return (
    <>
      <PageHead title="Building View" sub={`${tree.project.name} — 2D floor plans and interactive 3D visualisation`}
        actions={
          <div className="row tight">
            <button className={`btn ${mode === '2d' ? 'primary' : 'secondary'} sm`} onClick={() => setMode('2d')}><Icon name="grid" size={13} /> 2D Plan</button>
            <button className={`btn ${mode === '3d' ? 'primary' : 'secondary'} sm`} onClick={() => setMode('3d')}><Icon name="cube" size={13} /> 3D View</button>
          </div>
        } />

      <div className="row mb" style={{ flexWrap: 'wrap', gap: 10 }}>
        <select className="select" style={{ width: 260 }} value={projectId} onChange={(e) => { setProjectId(e.target.value); setBuildingId(null); setSelected(null); }}>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <select className="select" style={{ width: 200 }} value={building?.id ?? ''} onChange={(e) => { setBuildingId(Number(e.target.value)); setSelected(null); }}>
          {tree.buildings.map((b) => <option key={b.id} value={b.id}>{b.name} ({b.floors_count}F)</option>)}
        </select>
        <select className="select" style={{ width: 150 }} value={floor?.floor_no ?? 1} onChange={(e) => { setFloorNo(Number(e.target.value)); setSelected(null); }}>
          {(building?.floors || []).map((f) => <option key={f.floor_no} value={f.floor_no}>Level {f.floor_no}</option>)}
        </select>
        {canManage && (
          <div className="row tight" style={{ marginLeft: 'auto' }}>
            <input ref={fileRef} type="file" accept=".glb,.gltf" style={{ display: 'none' }}
              onChange={(e) => uploadModel(e.target.files?.[0])} />
            <button className="btn secondary sm" onClick={() => fileRef.current?.click()} disabled={busy}>
              <Icon name="upload" size={13} /> {hasGlb ? 'Replace model' : 'Upload GLB/GLTF'}
            </button>
            {hasGlb && <button className="btn ghost sm" style={{ color: 'var(--red)' }} onClick={removeModel} disabled={busy}><Icon name="trash" size={13} /> Remove</button>}
          </div>
        )}
      </div>

      <div className="row mb" style={{ gap: 8, flexWrap: 'wrap' }}>
        {tree.legend.map((l) => (
          <span key={l.status} className="row tight" style={{ fontSize: 12, gap: 6 }}>
            <i style={{ width: 12, height: 12, borderRadius: 3, background: l.color, display: 'inline-block' }} />
            {l.label}
          </span>
        ))}
        <span className="small muted" style={{ marginLeft: 'auto' }}>
          {hasGlb ? `Uploaded model: ${building.glb_original_name}` : 'Schematic view'}
        </span>
      </div>

      <div className="card mb" style={{ borderLeft: '4px solid var(--blue)', padding: '10px 14px', fontSize: 12.5, color: 'var(--text-2)' }}>
        <strong>{hasGlb ? 'Uploaded model file. ' : 'SCHEMATIC — NOT AN ACTUAL MODEL. '}</strong>
        {hasGlb
          ? `This is the file "${building.glb_original_name}" uploaded by your team — it reflects whatever was uploaded, not necessarily current site conditions.`
          : tree.disclaimer}
        {canManage && mode === '3d' && (
          <span> Status editing: click any room in the 3D view or use the 2D plan.</span>
        )}
      </div>

      {mode === '2d' ? (
        <div className="grid" style={{ gridTemplateColumns: 'minmax(0, 1fr) 320px', gap: 16, alignItems: 'start' }}>
          <div className="card">
            <div className="card-head">
              <div>
                <h3>{building.name} — Level {floor?.floor_no}</h3>
                <div className="small muted">
                  {floor ? `${floor.rooms.length} rooms · ${floor.counts.completed} completed, ${floor.counts.in_progress} in progress, ${floor.counts.not_started} not started, ${floor.counts.not_updated} not updated` : 'No rooms'}
                </div>
              </div>
              {canManage && floor && (
                <select className="select" style={{ width: 170 }} value="" disabled={busy}
                  onChange={(e) => { if (e.target.value) setStatus('floor', e.target.value, { buildingId: building.id, floorNo: floor.floor_no }); e.target.value = ''; }}>
                  <option value="">Set floor status…</option>
                  {STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
                </select>
              )}
            </div>

            {!floor || floor.rooms.length === 0 ? <Empty icon="building" title="No rooms on this floor" /> : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 10 }}>
                {floor.rooms.map((r) => (
                  <button key={r.id}
                    onClick={() => setSelected({ kind: 'room', node: r, floor })}
                    style={{
                      border: selected?.kind === 'room' && selected.node.id === r.id ? '2px solid var(--primary)' : '1px solid var(--border)',
                      background: `${STATUS_HEX[r.status]}1A`, borderRadius: 10, padding: '12px 10px', textAlign: 'left',
                      cursor: 'pointer', font: 'inherit',
                    }}>
                    <div className="row between" style={{ gap: 6 }}>
                      <strong style={{ fontSize: 13 }}>{r.name}</strong>
                      <i style={{ width: 10, height: 10, borderRadius: '50%', background: STATUS_HEX[r.status], flexShrink: 0 }} />
                    </div>
                    <div className="small muted" style={{ fontSize: 11.5, marginTop: 4 }}>
                      {STATUS_LABEL[r.status]} · {r.sections.length} sections
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="card" style={{ position: 'sticky', top: 12 }}>
            <div className="card-head"><h3>Details</h3></div>
            {!selected ? (
              <div className="small muted">Select a room to view and update its work sections (wall, balcony, facade…).</div>
            ) : selected.kind === 'room' ? (
              <>
                <div className="kv"><span className="k">Room</span><span className="v bold">{selected.node.name}</span></div>
                <div className="kv"><span className="k">Floor</span><span className="v">Level {selected.floor.floor_no}</span></div>
                <div className="kv"><span className="k">Status</span><span className="v">{STATUS_LABEL[selected.node.status]}</span></div>
                {canManage && (
                  <Field label="Set room status">
                    <select className="select" value={selected.node.status} disabled={busy}
                      onChange={(e) => setStatus('room', e.target.value, { roomId: selected.node.id })}>
                      {STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
                    </select>
                  </Field>
                )}
                <div className="small bold mt mb">Work sections ({selected.node.sections.length})</div>
                {selected.node.sections.length === 0 ? <div className="small muted">No sections recorded for this room.</div> : (
                  <div className="col" style={{ gap: 8 }}>
                    {selected.node.sections.map((s) => (
                      <div key={s.id} className="row between" style={{ gap: 8, border: '1px solid var(--border)', borderRadius: 8, padding: '8px 10px' }}>
                        <div>
                          <div className="small bold">{s.name}</div>
                          <div className="small muted" style={{ fontSize: 11.5, textTransform: 'capitalize' }}>{s.type}</div>
                        </div>
                        {canManage ? (
                          <select className="select" style={{ width: 130, padding: '4px 6px' }} value={s.status} disabled={busy}
                            onChange={(e) => setStatus('section', e.target.value, { sectionId: s.id })}>
                            {STATUSES.map((st) => <option key={st} value={st}>{STATUS_LABEL[st]}</option>)}
                          </select>
                        ) : (
                          <span className="small">{STATUS_LABEL[s.status]}</span>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </>
            ) : null}
          </div>
        </div>
      ) : (
        <Scene3D
          building={building}
          floorNo={floorNo}
          onSelectRoom={(room, fno) => {
            const f = building.floors.find((x) => x.floor_no === fno);
            if (f) setSelected({ kind: 'room', node: f.rooms.find((r) => r.id === room.id) || room, floor: f });
          }}
          hasGlb={hasGlb}
          glbUrl={hasGlb ? building.glb_path : null}
        />
      )}
    </>
  );
}

/* ============================ 3D SCENE ============================ */
function Scene3D({ building, floorNo, onSelectRoom, hasGlb, glbUrl }) {
  const toast = useToast();
  const mountRef = useRef(null);
  const [glbError, setGlbError] = useState('');
  const [webglOk, setWebglOk] = useState(true);
  const selectRef = useRef(onSelectRoom);
  selectRef.current = onSelectRoom;

  // Build procedural room list from the tree
  const roomData = useMemo(() => {
    const list = [];
    if (!building) return list;
    for (const f of building.floors) {
      for (const r of f.rooms) list.push({ ...r, floor_no: f.floor_no });
    }
    return list;
  }, [building]);

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount || !building) return undefined;
    let disposed = false;
    let renderer;
    let raf = 0;
    const cleanups = [];

    (async () => {
      const THREE = await import('three');
      if (disposed) return;

      // WebGL support check
      try {
        const testCanvas = document.createElement('canvas');
        const gl = testCanvas.getContext('webgl2') || testCanvas.getContext('webgl');
        if (!gl) { setWebglOk(false); return; }
      } catch { setWebglOk(false); return; }

      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0x0b1526);
      scene.fog = new THREE.Fog(0x0b1526, 90, 240);

      const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 1000);
      camera.position.set(38, 34, 48);

      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      mount.appendChild(renderer.domElement);

      const { OrbitControls } = await import('three/examples/jsm/controls/OrbitControls.js');
      if (disposed) { renderer.dispose(); return; }
      const controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = true;
      controls.maxPolarAngle = Math.PI / 2.05;
      controls.minDistance = 8;
      controls.maxDistance = 160;

      scene.add(new THREE.AmbientLight(0xffffff, 0.75));
      const sun = new THREE.DirectionalLight(0xffffff, 1.15);
      sun.position.set(40, 70, 30);
      scene.add(sun);
      const fill = new THREE.DirectionalLight(0x88aaff, 0.35);
      fill.position.set(-30, 20, -40);
      scene.add(fill);

      const ground = new THREE.Mesh(
        new THREE.PlaneGeometry(220, 220),
        new THREE.MeshStandardMaterial({ color: 0x101d33, roughness: 1 })
      );
      ground.rotation.x = -Math.PI / 2;
      ground.position.y = -0.02;
      scene.add(ground);
      const grid = new THREE.GridHelper(220, 44, 0x24405f, 0x18293f);
      scene.add(grid);

      const clickable = [];
      let content = null;

      if (hasGlb && glbUrl) {
        // Load the real uploaded model
        setGlbError('');
        try {
          const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
          if (disposed) return;
          const loader = new GLTFLoader();
          const gltf = await new Promise((resolve, reject) => loader.load(glbUrl, resolve, undefined, reject));
          if (disposed) return;
          content = gltf.scene;
          const box = new THREE.Box3().setFromObject(content);
          const size = box.getSize(new THREE.Vector3());
          const center = box.getCenter(new THREE.Vector3());
          const maxDim = Math.max(size.x, size.y, size.z) || 1;
          const scale = 40 / maxDim;
          content.scale.setScalar(scale);
          content.position.sub(center.multiplyScalar(scale));
          content.position.y -= (box.min.y * scale) - 0.01;
          scene.add(content);
        } catch (e) {
          if (!disposed) setGlbError(`Could not load uploaded model: ${e.message || e}`);
        }
      }

      if (!content) {
        // Procedural schematic
        content = new THREE.Group();
        const floors = building.floors;
        const floorH = 3.2;
        const perRow = Math.max(2, Math.ceil(Math.sqrt(Math.max(2, Math.max(...floors.map((f) => Math.max(1, f.rooms.length)))))));
        const roomW = 5.2;
        const roomD = 5.2;
        const gap = 0.55;

        floors.forEach((f, fi) => {
          const y = fi * floorH;
          const rows = Math.ceil(f.rooms.length / perRow);
          const slabW = perRow * (roomW + gap) + 2;
          const slabD = Math.max(1, rows) * (roomD + gap) + 2;
          const slab = new THREE.Mesh(
            new THREE.BoxGeometry(slabW, 0.35, slabD),
            new THREE.MeshStandardMaterial({ color: 0x243b55, roughness: 0.9 })
          );
          slab.position.set(0, y, 0);
          slab.userData = { kind: 'slab', floor_no: f.floor_no };
          content.add(slab);

          f.rooms.forEach((r, ri) => {
            const col = ri % perRow;
            const row = Math.floor(ri / perRow);
            const x = (col - (perRow - 1) / 2) * (roomW + gap);
            const z = (row - (Math.ceil(f.rooms.length / perRow) - 1) / 2) * (roomD + gap);
            const mesh = new THREE.Mesh(
              new THREE.BoxGeometry(roomW - 0.3, floorH - 0.7, roomD - 0.3),
              new THREE.MeshStandardMaterial({
                color: new THREE.Color(STATUS_HEX[r.status] || '#94A3B8'),
                roughness: 0.55, metalness: 0.08,
                transparent: true, opacity: 0.94,
              })
            );
            mesh.position.set(x, y + floorH / 2 + 0.1, z);
            mesh.userData = { kind: 'room', room: r, floor_no: f.floor_no, baseColor: STATUS_HEX[r.status] };
            content.add(mesh);
            clickable.push(mesh);
          });

          // floor label plate
          const plate = new THREE.Mesh(
            new THREE.BoxGeometry(slabW + 0.6, 0.12, 0.9),
            new THREE.MeshStandardMaterial({ color: fi === floors.length - 1 ? 0x334e68 : 0x1f334d })
          );
          plate.position.set(0, y + 0.28, slabD / 2 + 0.6);
          plate.userData = { kind: 'slab', floor_no: f.floor_no };
          content.add(plate);
        });
        scene.add(content);
      }

      // selection highlight
      let highlighted = null;
      const highlightMat = new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x0ea5e9, emissiveIntensity: 0.45, roughness: 0.4 });

      const raycaster = new THREE.Raycaster();
      const pointer = new THREE.Vector2();
      let downPos = null;

      const onPointerDown = (e) => { downPos = { x: e.clientX, y: e.clientY }; };
      const onPointerUp = (e) => {
        if (!downPos) return;
        const moved = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y);
        downPos = null;
        if (moved > 6) return; // was a drag, not a click
        const rect = renderer.domElement.getBoundingClientRect();
        pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointer, camera);
        const hits = raycaster.intersectObjects(clickable, false);
        if (hits.length) {
          const obj = hits[0].object;
          if (highlighted && highlighted !== obj) {
            highlighted.material = highlighted.userData.origMat;
          }
          if (!obj.userData.origMat) obj.userData.origMat = obj.material;
          obj.material = highlightMat;
          highlighted = obj;
          selectRef.current?.(obj.userData.room, obj.userData.floor_no);
        }
      };
      const onPointerMove = (e) => {
        const rect = renderer.domElement.getBoundingClientRect();
        pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointer, camera);
        const hits = raycaster.intersectObjects(clickable, false);
        renderer.domElement.style.cursor = hits.length ? 'pointer' : 'grab';
      };

      renderer.domElement.addEventListener('pointerdown', onPointerDown);
      renderer.domElement.addEventListener('pointerup', onPointerUp);
      renderer.domElement.addEventListener('pointermove', onPointerMove);
      renderer.domElement.style.cursor = 'grab';
      cleanups.push(() => {
        renderer.domElement.removeEventListener('pointerdown', onPointerDown);
        renderer.domElement.removeEventListener('pointerup', onPointerUp);
        renderer.domElement.removeEventListener('pointermove', onPointerMove);
      });

      const resize = () => {
        const w = mount.clientWidth;
        const h = mount.clientHeight;
        camera.aspect = w / Math.max(1, h);
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      };
      resize();
      const ro = new ResizeObserver(resize);
      ro.observe(mount);
      cleanups.push(() => ro.disconnect());

      const animate = () => {
        if (disposed) return;
        raf = requestAnimationFrame(animate);
        controls.update();
        renderer.render(scene, camera);
      };
      animate();

      cleanups.push(() => {
        cancelAnimationFrame(raf);
        controls.dispose();
        scene.traverse((o) => {
          if (o.geometry) o.geometry.dispose?.();
          if (o.material) {
            const mats = Array.isArray(o.material) ? o.material : [o.material];
            mats.forEach((m) => { m.map?.dispose?.(); m.dispose?.(); });
          }
        });
        renderer.dispose();
        if (renderer.domElement.parentNode === mount) mount.removeChild(renderer.domElement);
      });
    })();

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      cleanups.forEach((fn) => { try { fn(); } catch { /* ignore */ } });
    };
  }, [building, hasGlb, glbUrl]);

  return (
    <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
      <div className="row between" style={{ padding: '12px 14px', borderBottom: '1px solid var(--border)' }}>
        <div>
          <strong>{building.name}</strong>
          <span className="small muted"> — {hasGlb ? 'uploaded model file' : 'procedural schematic (not an actual model)'}</span>
        </div>
        <span className="small muted">drag to orbit · scroll to zoom · click a room to inspect</span>
      </div>
      {!webglOk ? (
        <div className="empty" style={{ minHeight: 320 }}>
          <Icon name="cube" size={40} />
          <div className="t">3D unavailable on this device</div>
          <div className="d">WebGL is not enabled in this browser. Use the 2D Plan tab instead.</div>
        </div>
      ) : (
        <div ref={mountRef} style={{ width: '100%', height: 'min(58vh, 560px)', minHeight: 340, position: 'relative' }}>
          {glbError && (
            <div style={{ position: 'absolute', top: 10, left: 10, right: 10, background: 'var(--red-soft)', color: 'var(--red)', padding: '8px 12px', borderRadius: 8, fontSize: 12.5, zIndex: 2 }}>
              {glbError} — showing the schematic instead.
            </div>
          )}
        </div>
      )}
      <div style={{ padding: '10px 14px', borderTop: '1px solid var(--border)' }} className="small muted">
        {hasGlb
          ? 'Loaded from the uploaded GLB/GLTF file — status colours do not apply to uploaded geometry.'
          : 'Room colours follow recorded status: green completed · yellow in progress · red not started · grey not updated. This schematic is generated from your records — it is not an architectural drawing or BIM model.'}
      </div>
    </div>
  );
}
