// Pick which of the company's bank accounts money went into / out of
import { useStore } from '../store/store.jsx'
import { bankAccounts, bankLabel, defaultBank } from '../store/calc.js'
import { Field } from './ui.jsx'

export default function BankSelect({ value, onChange, label = 'Bank account', hint, disabled }) {
  const { state: s } = useStore()
  const list = bankAccounts(s), v = value || defaultBank(s)?.id || ''
  return <Field label={label} hint={hint}><select value={v} disabled={disabled} onChange={e => onChange(e.target.value)} aria-label={label}>
    {list.map(b => <option key={b.id} value={b.id}>{bankLabel(b)}{b.type !== 'Current' ? ' · ' + b.type : ''}</option>)}
  </select></Field>
}
