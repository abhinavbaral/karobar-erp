// Pick which of the company's bank accounts (ledgers) money went into / out of.
// No account yet, or not the right one: "+ New bank account…", Alt+C or the + button creates the ledger here and picks it.
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { useStore } from '@shared/store/store.jsx'
import { bankAccounts, bankLabel, defaultBank } from '@shared/store/calc.js'
import { Btn, Drawer, Field } from './ui.jsx'
import { portalRoot } from '../lib/portal.js'

const NEW = '__new_bank'
export const BANK_TYPES = ['Current', 'Saving', 'Overdraft', 'Margin', 'Loan']
const NEPAL_BANKS = ['Nabil Bank', 'NIC Asia Bank', 'Global IME Bank', 'Himalayan Bank', 'Nepal Investment Mega Bank', 'Standard Chartered Bank Nepal', 'Everest Bank', 'Kumari Bank', 'Laxmi Sunrise Bank', 'Prabhu Bank', 'Siddhartha Bank', 'Sanima Bank', 'Machhapuchchhre Bank', 'NMB Bank', 'Prime Commercial Bank', 'Citizens Bank International', 'Nepal Bank', 'Rastriya Banijya Bank', 'Agricultural Development Bank', 'Nepal SBI Bank']

export default function BankSelect({ value, onChange, label = 'Bank account', hint, disabled, suggestBank = '', invalid = false }) {
  const { state: s } = useStore()
  const [making, setMaking] = useState(false)
  const list = bankAccounts(s), v = value || defaultBank(s)?.id || ''
  const sel = <select value={v} disabled={disabled} aria-label={label} className={invalid ? 'need' : undefined} aria-invalid={invalid || undefined} title={!disabled ? 'Alt+C: create a bank account' : undefined}
    onChange={e => e.target.value === NEW ? setMaking(true) : onChange(e.target.value)}
    onKeyDown={e => { if (!disabled && e.altKey && (e.key === 'c' || e.key === 'C')) { e.preventDefault(); e.stopPropagation(); setMaking(true) } }}>
    {!list.length && <option value="">No bank account yet — create one</option>}
    {list.map(b => <option key={b.id} value={b.id}>{bankLabel(b)}{b.type !== 'Current' ? ' · ' + b.type : ''}</option>)}
    {!disabled && <option value={NEW}>+ New bank account…  (Alt+C)</option>}
  </select>
  return <Field label={label} hint={!list.length && !disabled ? 'Create the bank ledger first — the journal needs a real account' : hint}>
    {disabled ? sel : <div className="sel-add">{sel}<button type="button" className="btn add-btn" onClick={() => setMaking(true)} title="Create a bank account (Alt+C)" aria-label="Create a bank account">+</button></div>}
    {making && createPortal(<NewBankAccount suggestBank={suggestBank} onClose={() => setMaking(false)} onSaved={id => { setMaking(false); onChange(id) }} />, portalRoot())}
  </Field>
}

// creates the bank account and its ledger ("Bank — <name>")
export function NewBankAccount({ suggestBank = '', onClose, onSaved }) {
  const { state: s, actions } = useStore()
  const [f, setF] = useState({ name: '', bank: suggestBank, last4: '', type: 'Current', opening: '', isDefault: !bankAccounts(s).length })
  const set = (k, v) => setF(x => ({ ...x, [k]: v }))
  const save = () => { const id = 'ba' + Date.now().toString(36); if (actions.saveBankAccount({ ...f, newId: id })) onSaved(id) }
  return <Drawer title="Create bank account" sub={`Makes the ledger "Bank — ${f.name.trim() || 'name'}"`} onClose={onClose}
    foot={<><Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" onClick={save}>Create</Btn></>}>
    <div onKeyDown={e => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save() } }}>
      <div className="form2">
        <Field label="Account name" hint="Short name, e.g. Nabil OD, NIC Current"><input autoFocus value={f.name} onChange={e => set('name', e.target.value)} aria-label="New bank account name" /></Field>
        <Field label="Bank"><input list="np-banks" value={f.bank} onChange={e => set('bank', e.target.value)} aria-label="New bank account bank" /><datalist id="np-banks">{NEPAL_BANKS.map(b => <option key={b} value={b} />)}</datalist></Field>
        <Field label="Last digits of a/c no." hint="Only the last 3–6 — never the full number"><input value={f.last4} maxLength="6" inputMode="numeric" onChange={e => set('last4', e.target.value.replace(/\D/g, ''))} aria-label="New bank account last digits" /></Field>
        <Field label="Type"><select value={f.type} onChange={e => set('type', e.target.value)} aria-label="New bank account type">{BANK_TYPES.map(x => <option key={x}>{x}</option>)}</select></Field>
        <Field label="Opening balance (Rs)" hint="Negative for an overdraft in use"><input type="number" value={f.opening} onChange={e => set('opening', e.target.value)} aria-label="New bank account opening balance" /></Field>
      </div>
    </div>
  </Drawer>
}
