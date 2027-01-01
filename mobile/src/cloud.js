// Karobar cloud on the phone: the same Supabase project as the office website. A salesman signs in with the login the
// owner made for him (People on the website); everything he does — orders, check-ins, collections, expenses — goes
// straight to the cloud through the same code the website uses (web/src/sync/*.js, which import this file in place
// of the website's cloud.js; see metro.config.js).
import 'react-native-url-polyfill/auto'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { createClient } from '@supabase/supabase-js'

export const CLOUD_URL = 'https://ppzmnugsqxuruaihmyxk.supabase.co'
// the publishable key is meant to be in the app: row-level security decides what each person can see
export const CLOUD_KEY = 'sb_publishable_gX7uIic2IgbECETI9x8Xpg_jmREDzNn'

let client = null
export function sb() {
  if (!client) client = createClient(CLOUD_URL, CLOUD_KEY, { auth: { storage: AsyncStorage, persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'kk.auth' } })
  return client
}

export const isCloudId = (id) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(id || ''))
const friendly = (e) => {
  const m = e?.message || String(e)
  if (/Failed to fetch|NetworkError|Network request failed|network/i.test(m)) return 'No internet connection.'
  if (/Invalid login credentials/i.test(m)) return 'Wrong username or password.'
  return m
}
const must = ({ data, error }) => { if (error) throw new Error(friendly(error)); return data }

// staff logins made by the owner are usernames, kept as <username>@staff.easterngroupholdings.com (as on the website)
export const STAFF_DOMAIN = 'staff.easterngroupholdings.com'
export const loginEmail = (login) => { const l = String(login || '').trim().toLowerCase(); return l.includes('@') ? l : `${l}@${STAFF_DOMAIN}` }
export const loginName = (email) => String(email || '').replace(`@${STAFF_DOMAIN}`, '')
export async function session() { return (await sb().auth.getSession()).data.session }
export async function signIn(login, password) { return must(await sb().auth.signInWithPassword({ email: loginEmail(login), password })).session }
export async function signOut() { try { await sb().removeAllChannels() } catch { /* already gone */ } await sb().auth.signOut() }

/** the companies this login belongs to, with its role in each */
export async function myCompanies() {
  const uid = (await session())?.user?.id
  if (!uid) return []
  const rows = must(await sb().from('company_members').select('company_id, role, companies(name)').eq('user_id', uid))
  return rows.map((r) => ({ id: r.company_id, role: r.role, name: (Array.isArray(r.companies) ? r.companies[0] : r.companies)?.name || 'Company' }))
}
/** the salesman this login was linked to (People → Which salesman, on the website) */
export async function mySalesman(cid) {
  const uid = (await session())?.user?.id
  return must(await sb().from('salesmen').select('id, name').eq('company_id', cid).eq('user_id', uid).maybeSingle())
}
/** the business screens' shared data (customers, routes, salesmen…), read only on the phone */
export async function loadOg(cid) { return must(await sb().from('company_og').select('data').eq('company_id', cid).maybeSingle())?.data || null }

// what web/src/sync/*.js call; the phone has no voucher changes before posting, so a posting call is a plain call
export async function postRpc(fn, args) { return must(await sb().rpc(fn, args)) }
export function setVoucherEdits() {}
export function clearVoucherEdits() {}
