/**
 * Express route for the inventory intelligence report.
 *   GET /api/inventory-intelligence  -> report JSON for the page
 *
 * compute.js is finished and tested. What is left is loadRawInput(): reading Karobar Khata's own tables
 * and returning the shape described in docs/DATA_CONTRACT.md ("Raw input"). Until that is written the
 * route serves the example input, so the screen works end to end from day one.
 *
 * Mount it behind the existing auth middleware, for owner and supervisor roles only:
 *   app.use('/api/inventory-intelligence', requireAuth, requireRole('owner', 'supervisor'), require('./inventory-intelligence/route'));
 */
'use strict';
const express = require('express');
const { compute } = require('./compute');

const router = express.Router();
let cache = { at: 0, companyId: null, report: null };
const CACHE_MS = 15 * 60 * 1000; // the report is heavy; recompute at most every 15 minutes per company

/** TODO (see PROMPT.md): replace with real queries against the Karobar Khata database. */
async function loadRawInput(/* req */) {
  return require('./rawInput.example.json');
}

router.get('/', async (req, res) => {
  try {
    const companyId = req.user?.companyId ?? 'default';
    const fresh = cache.report && cache.companyId === companyId && Date.now() - cache.at < CACHE_MS && !req.query.refresh;
    if (!fresh) {
      const raw = await loadRawInput(req);
      cache = { at: Date.now(), companyId, report: compute(raw) };
    }
    res.json(cache.report);
  } catch (err) {
    console.error('inventory-intelligence failed', err);
    res.status(500).json({ error: 'Could not build the inventory intelligence report' });
  }
});

module.exports = router;
