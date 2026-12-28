import { useEffect, useMemo, useState } from 'react'
import { useStore } from '@shared/store/store.jsx'
import { Btn, Badge } from './ui.jsx'
import { openInvoices, customerBalance, supplierBalance } from '@shared/store/calc.js'
import { bsLong, bsLongNe, neDigits } from '@shared/lib/bs.js'
import { todayISO, daysBetween } from '@shared/lib/format.js'

const money = n => 'Rs ' + Math.round(Math.abs(n)).toLocaleString('en-IN')
const moneyNe = n => 'रु ' + neDigits(Math.round(Math.abs(n)).toLocaleString('en-IN'))
const billName = d => d.opening != null ? 'Opening balance' : d.no
export const phoneOf = p => p.mobile || p.workPhone || p.billing?.phone || p.phone || ''

// a number WhatsApp can open: Nepal mobiles get 977, Indian vendors 91; a number with + is used as typed
export function waNumber(p) {
  const raw = String(phoneOf(p)).trim(); if (!raw) return ''
  const d = raw.replace(/\D/g, '')
  if (raw.startsWith('+')) return d
  if (d.startsWith('977') || (d.startsWith('91') && d.length === 12)) return d
  const foreign = p.type === 'S' && (p.country || 'India') !== 'Nepal'
  if (d.length === 10) return (foreign ? '91' : /^9[678]/.test(d) ? '977' : '91') + d
  return d
}

// what the message says: English or Nepali, reminder or balance confirmation
export function buildMessage(s, p, kind, lang) {
  const ne = lang === 'ne', co = s.company.name.replace(/\.$/, ''), date = ne ? bsLongNe(todayISO()) : bsLong(todayISO()), cust = p.type === 'C', M = ne ? moneyNe : money, D = ne ? bsLongNe : bsLong
  const bal = cust ? customerBalance(s, p.id) : supplierBalance(s, p.id)
  const open = cust ? openInvoices(s, p.id) : [], terms = p.terms || 45
  const over = open.filter(x => x.age > terms), oldest = open[0]
  if (kind === 'remind') {
    if (lang === 'ne') return [`नमस्ते ${p.name},`, `${co} बाट भुक्तानी सम्झना। मिति ${date} सम्म तपाईंको खातामा ${M(bal)} बाँकी छ${over.length ? `, जसमध्ये ${M(over.reduce((a, x) => a + x.open, 0))} ${neDigits(terms)} दिन नाघेको छ` : ''}।`,
      oldest ? `सबैभन्दा पुरानो बिल: ${oldest.d.opening != null ? 'सुरु बाँकी' : oldest.d.no} (${D(oldest.d.date)}) — ${M(oldest.open)} बाँकी।` : '', 'कृपया भुक्तानी मिलाइदिनुहोला। भुक्तानी भइसकेको भए विवरण पठाइदिनुहोला। धन्यवाद।'].filter(Boolean).join('\n')
    return [`Namaste ${p.name},`, `This is a payment reminder from ${co}. As of ${date}, your account shows ${M(bal)} outstanding${over.length ? `, of which ${M(over.reduce((a, x) => a + x.open, 0))} is past ${terms} days` : ''}.`,
      oldest ? `Oldest unpaid bill: ${billName(oldest.d)} of ${D(oldest.d.date)} — ${M(oldest.open)} due.` : '', 'Please arrange the payment. If you have already paid, kindly share the details. Thank you.'].filter(Boolean).join('\n')
  }
  // balance confirmation: customers owe us; we owe vendors (or hold an advance)
  const side = cust ? (bal >= 0 ? (lang === 'ne' ? 'हामीलाई तिर्नुपर्ने' : 'receivable by us') : (lang === 'ne' ? 'हामीले फिर्ता दिनुपर्ने' : 'payable by us'))
    : (bal >= 0 ? (lang === 'ne' ? 'हामीले तिर्नुपर्ने' : 'payable by us') : (lang === 'ne' ? 'अग्रिम भुक्तानी' : 'advance paid by us'))
  if (lang === 'ne') return [`नमस्ते ${p.name},`, `हाम्रो हिसाब अनुसार मिति ${date} सम्म ${co} र तपाईंबीचको बाँकी ${M(bal)} (${side}) छ।`, 'तपाईंको हिसाबसँग मिलेमा "ठीक छ" लेखेर जवाफ दिनुहोला। नमिलेमा तपाईंको हिसाब पठाइदिनुहोला। धन्यवाद।'].join('\n')
  return [`Namaste ${p.name},`, `As per our books, the balance between ${co} and you as of ${date} is ${M(bal)} (${side}).`, 'Please reply "Confirmed" if this matches your books, or send us your figure if it differs. Thank you.'].join('\n')
}

export const lastReminder = (s, pid, kind) => [...(s.reminders || [])].reverse().find(r => r.partnerId === pid && (!kind || r.kind === kind))
export const ago = at => { const n = daysBetween(at.slice(0, 10), todayISO()); return n <= 0 ? 'today' : n === 1 ? 'yesterday' : n + ' days ago' }

// panel: pick reminder / confirmation and language, edit, then open WhatsApp or copy
export function WhatsAppPanel({ partner: p, kinds = ['remind', 'confirm'], onSent }) {
  const { state: s, actions } = useStore()
  const [kind, setKind] = useState(kinds[0]), [lang, setLang] = useState('en'), [note, setNote] = useState('')
  const auto = useMemo(() => buildMessage(s, p, kind, lang), [s, p, kind, lang])
  const [text, setText] = useState(auto)
  useEffect(() => { setText(auto); setNote('') }, [auto])
  const num = waNumber(p), bal = p.type === 'C' ? customerBalance(s, p.id) : supplierBalance(s, p.id)
  const last = lastReminder(s, p.id, kind), log = (s.reminders || []).filter(r => r.partnerId === p.id).slice(-4).reverse()
  const href = `https://wa.me/${num}?text=${encodeURIComponent(text)}`
  const sent = () => { if (actions.logReminder(p.id, kind, bal, lang)) onSent?.() }
  const copy = async () => { try { await navigator.clipboard.writeText(text); setNote('Message copied — paste it in WhatsApp.') } catch { setNote('Copy is blocked here — select the text and copy it.') } }
  return <div className="wa">
    <div className="row">
      {kinds.length > 1 && <div className="seg" role="group" aria-label="Message type">{kinds.map(k => <button key={k} type="button" className={kind === k ? 'on' : ''} onClick={() => setKind(k)}>{k === 'remind' ? 'Payment reminder' : 'Balance confirmation'}</button>)}</div>}
      <div className="seg" role="group" aria-label="Language">{[['en', 'English'], ['ne', 'नेपाली']].map(([k, l]) => <button key={k} type="button" className={lang === k ? 'on' : ''} onClick={() => setLang(k)}>{l}</button>)}</div>
    </div>
    {last && <p className="muted small">{kind === 'remind' ? 'Reminded' : 'Confirmation sent'} {ago(last.at)} by {last.by} · balance then {money(last.amount)}</p>}
    <textarea className="wa-text" rows={7} value={text} onChange={e => setText(e.target.value)} aria-label="WhatsApp message" />
    <div className="row">
      {num ? <a className="btn primary wa-go" href={href} target="_blank" rel="noreferrer" onClick={() => setNote('After sending in WhatsApp, press "Mark as sent".')}>Open WhatsApp · +{num}</a>
        : <span className="warn small">No phone number on this {p.type === 'C' ? 'customer' : 'vendor'} — add one to send on WhatsApp.</span>}
      <Btn onClick={copy}>Copy message</Btn>
      <Btn onClick={sent}>Mark as sent</Btn>
      {text !== auto && <Btn className="sm" onClick={() => setText(auto)}>Reset text</Btn>}
    </div>
    {note && <p className="muted small">{note}</p>}
    {log.length > 0 && <ul className="wa-log">{log.map(r => <li key={r.id}><Badge tone={r.kind === 'confirm' ? 'info' : 'warn'}>{r.kind === 'confirm' ? 'Confirmation' : 'Reminder'}</Badge> {r.at} · {r.by} · {money(r.amount)}{r.lang === 'ne' ? ' · नेपाली' : ''}</li>)}</ul>}
  </div>
}
