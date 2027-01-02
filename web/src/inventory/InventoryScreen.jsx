// Inventory Intelligence inside Karobar Khata: the module's page (public/inventory-intelligence) fed with this
// company's own data. A cloud company reads the cloud (inventory_intelligence_raw: every device, the same figures,
// the owner's tags and the vendors' ordering schedules); a company kept only on this computer (the PC app) reads its
// books. Either way the facts become the module's raw input (shared/inventory/raw.js) and its engine makes the report.
import { useCallback, useMemo, useRef, useState } from 'react';
import { useApp } from '../state/app.jsx';
import * as cloud from '../sync/cloud.js';
import InventoryIntelligence from './InventoryIntelligence.jsx';
import { compute } from '../../../shared/inventory/compute.js';
import { buildRaw, NO_VENDOR } from '../../../shared/inventory/raw.js';
import { booksFacts, saveBookSchedules } from './booksFacts.js';

/** the books' Tally purchase orders know real lead times and open orders; a cloud company's report takes them too
 *  (matched by vendor name and part no.) where the cloud has none */
function mergeBooks(facts, bf) {
  const vByName = new Map(bf.vendors.map((v) => [v.name.toLowerCase(), v]));
  for (const v of facts.vendors) if (!v.leads?.length) { const b = vByName.get(String(v.name).toLowerCase()); if (b?.leads?.length) v.leads = b.leads; }
  if (!facts.open_pos?.length && bf.open_pos.length) {
    const cloudBySku = new Map(facts.items.map((i) => [String(i.sku).toLowerCase(), i.id]));
    const bookSku = new Map(bf.items.map((i) => [i.id, String(i.sku).toLowerCase()]));
    facts.open_pos = bf.open_pos.map((p) => ({ ...p, item: cloudBySku.get(bookSku.get(p.item)) })).filter((p) => p.item);
  }
  return facts;
}

export default function InventoryScreen({ params = {} }) {
  const { book, meta, flush, showToast } = useApp();
  const cid = meta?.id && cloud.isCloudId(meta.id) ? meta.id : null;
  const [notes, setNotes] = useState(null);
  const [source, setSource] = useState(null);
  const [tags, setTags] = useState(false);
  const factsRef = useRef(null);

  const loadData = useCallback(async () => {
    let facts;
    let cloudErr = null;
    if (cid) {
      try {
        const { data, error } = await cloud.sb().rpc('inventory_intelligence_raw', { c: cid });
        if (error) throw new Error(error.message);
        facts = book ? mergeBooks(data, booksFacts(book, data.today)) : data;
        setSource('cloud');
      } catch (e) { cloudErr = e; }
      if (cloudErr && !book) throw cloudErr;
      if (cloudErr) showToast(`Cloud not reachable (${cloudErr.message}): showing this computer's books`, 'warn');
    }
    if (!facts) {
      facts = booksFacts(book);
      setSource('books');
    }
    factsRef.current = facts;
    const { raw, notes: n } = buildRaw(facts);
    setNotes(n);
    if (!raw.items.length) { showToast('No parts with stock, sales or orders yet: showing the sample data', 'warn'); return null; }
    return compute(raw);
  }, [cid, book, showToast]);

  const onScheduleChange = useCallback(async (s) => {
    const mine = Object.fromEntries(Object.entries(s || {}).filter(([k]) => k !== NO_VENDOR && (factsRef.current?.vendors || []).some((v) => String(v.id) === k)));
    try {
      if (cid) { const { error } = await cloud.sb().rpc('save_inventory_schedules', { c: cid, s: mine }); if (error) throw new Error(error.message); }
      else { saveBookSchedules(book, mine); flush?.(); }
    } catch (e) { showToast(`Ordering schedule not saved: ${e.message}`, 'bad'); }
  }, [cid, book, flush, showToast]);

  // the iframe keeps its place; the same screen opened again for another vendor or report moves it
  const view = params.view || 'master', vendor = params.vendor || undefined, filter = params.filter || undefined;
  const approx = notes && [
    notes.untagged ? `${notes.untagged} parts have no VED class yet (counted as E)` : '',
    notes.noVendor ? `${notes.noVendor} parts were never bought, so they sit under "No vendor yet"` : '',
    notes.defaultLead.length ? `${notes.defaultLead.length} vendor${notes.defaultLead.length === 1 ? ' has' : 's have'} no lead time yet (30 days used): ${notes.defaultLead.slice(0, 4).join(', ')}${notes.defaultLead.length > 4 ? '…' : ''}` : '',
    notes.openingLots ? `${notes.openingLots} parts still hold opening stock, aged from the books' first day` : '',
    notes.negative ? `${notes.negative} parts show less than zero stock in the books (taken as zero)` : '',
    notes.left.length ? `${notes.left.length} parts left out: no cost or no selling rate` : '',
  ].filter(Boolean);

  return <div className="screen" style={{ display: 'flex', flexDirection: 'column', minHeight: 'calc(100vh - 120px)' }}>
    <div className="screen-head"><h1>Inventory Intelligence</h1>
      <span className="muted small">{source === 'cloud' ? 'From the cloud: every device sees the same' : source === 'books' ? 'From the books on this computer' : ''}</span></div>
    {approx?.length ? <details className="notice" style={{ marginBottom: 8 }}>
      <summary>{approx.length} thing{approx.length === 1 ? '' : 's'} make the report approximate: {approx[0]}{approx.length > 1 ? '…' : ''}</summary>
      <ul style={{ margin: '6px 0 0 18px' }}>{approx.map((t) => <li key={t}>{t}</li>)}</ul>
      {notes.left.length ? <p className="muted small">Left out: {notes.left.slice(0, 12).map((x) => x.sku).join(', ')}{notes.left.length > 12 ? '…' : ''}</p> : null}
      {cid ? <button className="small" onClick={() => setTags(true)}>Tag parts and vendors…</button> : <p className="muted small">VED classes, order multiples and vendor lead times are kept in the cloud: open this company on the website to set them.</p>}
    </details> : null}
    {tags && cid ? <Tags cid={cid} facts={factsRef.current} onClose={() => setTags(false)} /> : null}
    <div style={{ flex: 1, minHeight: 0 }}>
      <InventoryIntelligence key={cid || 'books'} view={view} vendor={vendor} filter={filter} loadData={loadData} onScheduleChange={onScheduleChange} style={{ height: '100%', minHeight: 'calc(100vh - 180px)' }} />
    </div>
  </div>;
}

/** VED class and order multiple for each part, and each vendor's promised lead time (kept in the cloud) */
function Tags({ cid, facts, onClose }) {
  const { showToast } = useApp();
  const [q, setQ] = useState('');
  const [items, setItems] = useState({}), [vendors, setVendors] = useState({});
  const [busy, setBusy] = useState(false);
  const list = useMemo(() => (facts?.items || []).filter((i) => !q || `${i.sku} ${i.name}`.toLowerCase().includes(q.toLowerCase())).slice(0, 80), [facts, q]);
  const save = async () => {
    setBusy(true);
    const { error } = await cloud.sb().rpc('save_inventory_tags', { c: cid, p: {
      items: Object.entries(items).map(([id, x]) => ({ id, ...x })),
      vendors: Object.entries(vendors).filter(([, d]) => +d > 0).map(([id, days]) => ({ id, days: +days })) } });
    setBusy(false);
    if (error) return showToast(error.message, 'bad');
    showToast('Saved. Open the report again to see it with the new tags.');
    onClose();
  };
  return <div className="card" style={{ marginBottom: 8, padding: 12, maxHeight: 420, overflow: 'auto' }}>
    <div className="toolbar"><strong>Tag parts and vendors</strong><span className="grow" /><button className="ghost small" onClick={onClose}>Close</button><button className="small" disabled={busy} onClick={save}>Save</button></div>
    <p className="muted small">V: vital (the business stops without it), E: essential, D: desirable. Order multiple: the pack a vendor sells in.</p>
    <input placeholder="Search part no. or name" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 280 }} aria-label="Search parts" />
    <table className="grid"><thead><tr><th>Part</th><th>VED</th><th className="num">Order multiple</th></tr></thead><tbody>
      {list.map((i) => { const x = items[i.id] || {}; const ved = x.ved ?? i.ved ?? '', pack = x.pack ?? i.pack ?? 1;
        return <tr key={i.id}><td className="ellipsis"><strong>{i.sku}</strong> {i.name}</td>
          <td>{['V', 'E', 'D'].map((k) => <label key={k} style={{ marginRight: 8 }}><input type="radio" name={'ved' + i.id} checked={ved === k} onChange={() => setItems((m) => ({ ...m, [i.id]: { ...m[i.id], ved: k } }))} /> {k}</label>)}</td>
          <td className="num"><input type="number" min={1} value={pack} onChange={(e) => setItems((m) => ({ ...m, [i.id]: { ...m[i.id], pack: Math.max(1, +e.target.value || 1) } }))} style={{ width: 70 }} aria-label={'Order multiple of ' + i.sku} /></td></tr>; })}
    </tbody></table>
    <h3 style={{ marginTop: 12 }}>Vendors: promised lead time (order to goods in the godown)</h3>
    <table className="grid"><tbody>{(facts?.vendors || []).map((v) => <tr key={v.id}><td>{v.name}</td>
      <td className="num"><input type="number" min={1} max={365} placeholder={v.promised || 30} value={vendors[v.id] ?? ''} onChange={(e) => setVendors((m) => ({ ...m, [v.id]: e.target.value }))} style={{ width: 80 }} aria-label={'Lead days for ' + v.name} /> days</td></tr>)}</tbody></table>
  </div>;
}
