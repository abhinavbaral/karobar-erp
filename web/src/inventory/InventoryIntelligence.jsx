import { useEffect, useRef } from 'react';

/**
 * Inventory intelligence screen.
 * Shows the report page from /public/inventory-intelligence inside the app and feeds it live data.
 *
 * Props
 *   view      which report opens: 'master' | 'abc' | 'xyz' | 'fsn' | 'ved' | 'croston' | 'leadtime' | 'safety' |
 *             'rop' | 'eoq' | 'git' | 'ageing' | 'lifecycle' | 'turnover' | 'gmroi' | 'vendor-schedule'
 *   vendor    vendor id or exact vendor name: opens every report for that company only
 *   filter    decision-list filter on the master report: 'Act' | 'Pareto' | 'Today' | 'Expedite' | 'Order now' |
 *             'Order soon' | 'Reduce' | 'Liquidate' | 'Healthy' | 'All' | 'Stock' | 'Sell'
 *   loadData  async () => report JSON (GET /api/inventory-intelligence). Return null to show the built-in demo data.
 *   onScheduleChange  (schedules) => void, called when the user edits a vendor's ordering schedule in Settings
 *   basePath  where the static page is served from
 */
export default function InventoryIntelligence({
  view = 'master',
  vendor,
  filter,
  loadData,
  onScheduleChange,
  basePath = '/inventory-intelligence/index.html',
  style,
}) {
  const frame = useRef(null);
  const ready = useRef(false);
  const first = useRef({ view, vendor, filter }); // the iframe src is built once; later changes go by message

  useEffect(() => {
    const onMessage = async (e) => {
      if (e.origin !== window.location.origin || e.source !== frame.current?.contentWindow || !e.data) return;
      if (e.data.type === 'inv-ready') {
        let data = null;
        try {
          data = loadData ? await loadData() : null;
        } catch (err) {
          console.error('Inventory intelligence: could not load data, showing demo data', err);
        }
        frame.current?.contentWindow?.postMessage({ type: 'inv-data', data }, window.location.origin);
        ready.current = true;
      }
      if (e.data.type === 'inv-schedule') onScheduleChange?.(e.data.schedules);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [loadData, onScheduleChange]);

  // opening the screen again for another vendor or report moves the page without reloading it
  useEffect(() => {
    if (!ready.current) return;
    frame.current?.contentWindow?.postMessage(
      { type: 'inv-open', view, vendor: vendor ?? 'all', filter },
      window.location.origin,
    );
  }, [view, vendor, filter]);

  const f = first.current;
  const qs = new URLSearchParams({ source: 'parent' });
  if (f.vendor) qs.set('vendor', f.vendor);
  if (f.filter) qs.set('filter', f.filter);

  return (
    <iframe
      ref={frame}
      title="Inventory intelligence"
      src={`${basePath}?${qs.toString()}#${f.view}`}
      style={{ width: '100%', height: '100%', minHeight: '80vh', border: 0, display: 'block', ...style }}
    />
  );
}
