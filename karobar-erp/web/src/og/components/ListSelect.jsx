// A dropdown of remembered values with creation, for fields that repeat (delivery place, other terms, bank names):
// pick one, or "+ New…" / Alt+C / the + button to add a value, which is kept for next time.
// multi: several values, shown as chips, stored joined by "; ".
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { useStore } from '@shared/store/store.jsx'
import { Btn, Drawer, Field } from './ui.jsx'
import { portalRoot } from '../lib/portal.js'

const NEW = '__new_value'
// starting choices; anything the user adds is kept in state.lists
export const LIST_DEFAULTS = {
  deliveryPlace: ['Kolkata port', 'Visakhapatnam port', 'Raxaul / Birgunj ICP', 'Jogbani / Biratnagar', 'Panitanki / Kakarbhitta', 'Sonauli / Bhairahawa'],
  otherTerms: ['Partial shipment not allowed', 'Partial shipment allowed', 'Transhipment not allowed', 'Packing in export-worthy cartons', 'Pre-shipment inspection by buyer', 'Insurance by buyer', 'All bank charges outside Nepal on beneficiary'],
  bankName: ['State Bank of India', 'HDFC Bank', 'ICICI Bank', 'Axis Bank', 'Kotak Mahindra Bank', 'Punjab National Bank', 'Bank of Baroda', 'Canara Bank'],
  beneficiary: [],
}
const NOUN = { deliveryPlace: 'delivery place', otherTerms: 'term', bankName: 'bank', beneficiary: 'beneficiary' }
export const listValues = (s, key, extra = []) => [...new Set([...(LIST_DEFAULTS[key] || []), ...(s.lists?.[key] || []), ...extra].map(v => String(v || '').trim()).filter(Boolean))]
  .sort((a, b) => a.localeCompare(b))
const split = v => String(v || '').split(/\s*;\s*/).map(x => x.trim()).filter(Boolean)

export default function ListSelect({ listKey, value, onChange, disabled, multi = false, extra = [], placeholder = '—', ...rest }) {
  const { state: s } = useStore()
  const [making, setMaking] = useState(false)
  const noun = NOUN[listKey] || 'value'
  const chosen = multi ? split(value) : []
  const opts = listValues(s, listKey, [...extra, ...(multi ? chosen : [value])])
  const pick = v => multi ? onChange([...chosen.filter(x => x !== v), v].join('; ')) : onChange(v)
  const sel = <select value={multi ? '' : value || ''} disabled={disabled} aria-label={rest['aria-label'] || noun} title={!disabled ? `Alt+C: add a ${noun}` : undefined}
    onChange={e => e.target.value === NEW ? setMaking(true) : e.target.value && pick(e.target.value)}
    onKeyDown={e => { if (!disabled && e.altKey && (e.key === 'c' || e.key === 'C')) { e.preventDefault(); e.stopPropagation(); setMaking(true) } }}>
    <option value="">{multi ? (chosen.length ? `Add another ${noun}…` : `Choose ${noun}s…`) : placeholder}</option>
    {opts.filter(o => !multi || !chosen.includes(o)).map(o => <option key={o} value={o}>{o}</option>)}
    {!disabled && <option value={NEW}>+ New {noun}…  (Alt+C)</option>}
  </select>
  return <>
    {disabled ? sel : <div className="sel-add">{sel}<button type="button" className="btn add-btn" onClick={() => setMaking(true)} title={`Add a ${noun} (Alt+C)`} aria-label={`Add a ${noun}`}>+</button></div>}
    {multi && chosen.length > 0 && <div className="chips-list">{chosen.map(c => <span key={c} className="chip-x">{c}{!disabled && <button type="button" aria-label={'Remove ' + c} onClick={() => onChange(chosen.filter(x => x !== c).join('; '))}>×</button>}</span>)}</div>}
    {making && createPortal(<NewValue listKey={listKey} noun={noun} onClose={() => setMaking(false)} onSaved={v => { setMaking(false); pick(v) }} />, portalRoot())}
  </>
}

function NewValue({ listKey, noun, onClose, onSaved }) {
  const { actions } = useStore()
  const [v, setV] = useState('')
  const save = () => { if (actions.addListValue(listKey, v)) onSaved(v.trim()) }
  return <Drawer title={`New ${noun}`} sub="Kept in the list for next time" onClose={onClose}
    foot={<><Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" onClick={save}>Add</Btn></>}>
    <Field label={noun[0].toUpperCase() + noun.slice(1)}><input autoFocus value={v} onChange={e => setV(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') save() }} aria-label={`New ${noun}`} /></Field>
  </Drawer>
}

// beneficiaries already in the vendor masters; picking one fills the empty bank fields from that vendor
export const beneficiaries = s => s.partners.map(p => p.bank?.beneficiary).filter(Boolean)
export function fillBank(s, beneficiary, bank) {
  const src = s.partners.find(p => p.bank?.beneficiary && p.bank.beneficiary.toLowerCase() === String(beneficiary || '').toLowerCase())?.bank
  if (!src) return bank
  return Object.fromEntries([...new Set([...Object.keys(src), ...Object.keys(bank)])].map(k => [k, bank[k] || src[k] || '']))
}
