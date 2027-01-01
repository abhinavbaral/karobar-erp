// Which cards the owner's home shows: his choice, kept on this phone.
import { useEffect, useState } from 'react'
import AsyncStorage from '@react-native-async-storage/async-storage'

export const TILES = [
  ['field', 'Today in the Field'], ['cashflow', 'Cash Flow'], ['cashbank', 'Cash & Bank Balance'], ['outstanding', 'Outstandings'],
  ['turnover', 'Turnover (Sales & Purchase Accounts)'], ['stock', 'Stock Value'], ['pl', 'Profit & Loss'],
  ['top_customers', 'Top 5 Customers'], ['top_suppliers', 'Top 5 Suppliers'], ['sold_qty', 'Top 5 Parts (Sold · Quantity)'], ['sold_value', 'Top 5 Parts (Sold · Value)'],
  ['bought_qty', 'Top 5 Parts (Bought · Quantity)'], ['bought_value', 'Top 5 Parts (Bought · Value)'], ['orders', 'Open Orders'],
  ['os_customers', 'Top 5 Receivable'], ['os_suppliers', 'Top 5 Payable'], ['overdue_customers', 'Overdue · Customers'], ['overdue_suppliers', 'Overdue · Suppliers'],
  ['non_moving', 'Non-Moving Parts'], ['slow_moving', 'Slow-Moving Parts'], ['cc_expense', 'Cost Centres (Expenses)'], ['cc_income', 'Cost Centres (Income)'],
]
const KEY = 'kk.ownerTiles'
let hidden = null // Set of keys turned off
const subs = new Set()
const tell = () => subs.forEach((f) => f(new Set(hidden)))
async function load() {
  if (hidden) return
  hidden = new Set()
  try { const raw = await AsyncStorage.getItem(KEY); if (raw) hidden = new Set(JSON.parse(raw)) } catch { /* none kept yet */ }
  tell()
}
const save = () => { AsyncStorage.setItem(KEY, JSON.stringify([...hidden])).catch(() => {}); tell() }
export function setTile(k, on) { if (!hidden) hidden = new Set(); if (on) hidden.delete(k); else hidden.add(k); save() }
export function resetTiles() { hidden = new Set(); save() }
/** { on(key), hidden } — re-renders when the owner changes a tile */
export function useTiles() {
  const [h, setH] = useState(() => new Set(hidden || []))
  useEffect(() => { subs.add(setH); load(); return () => { subs.delete(setH) } }, [])
  return { on: (k) => !h.has(k), hidden: h }
}
