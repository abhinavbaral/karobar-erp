// Staff logins, made by a company's owner: no email, no confirmation link.
//   { action: 'create',   company, login, password, role }  -> makes the login and adds it to the company
//   { action: 'password', company, user_id, password }      -> sets a new password for someone in the company
//   { action: 'code',     company, code }                   -> sets the company's code and renames its staff logins with it
// A login without "@" is a username. It carries the company's code, shiva.ead, so two companies can both have a
// "shiva"; it is stored as <username>.<code>@staff.easterngroupholdings.com (no mail is ever sent there).
// The service key stays here on the server; the app only calls this function with the owner's own session.
import { createClient } from 'npm:@supabase/supabase-js@2';

const STAFF_DOMAIN = 'staff.easterngroupholdings.com';
const ROLES = ['owner', 'supervisor', 'accountant', 'billing', 'store', 'salesman'];
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const url = Deno.env.get('SUPABASE_URL')!;
    const caller = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } });
    const { data: { user } } = await caller.auth.getUser();
    if (!user) return json({ error: 'Sign in first.' }, 401);

    const body = await req.json();
    const company = String(body.company ?? '');
    const { data: isOwner, error: ownErr } = await caller.rpc('is_owner', { c: company });
    if (ownErr || !isOwner) return json({ error: 'Only the company’s owner can do this.' }, 403);
    const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
    const password = String(body.password ?? '');
    const short = () => json({ error: 'Use at least 8 characters for the password.' }, 400);
    const { data: co } = await admin.from('companies').select('code').eq('id', company).maybeSingle();
    const code = String(co?.code ?? '');

    if (body.action === 'create') {
      if (password.length < 8) return short();
      const role = String(body.role ?? '');
      if (!ROLES.includes(role)) return json({ error: 'Choose a role.' }, 400);
      const login = String(body.login ?? '').trim().toLowerCase();
      if (!login.includes('@') && !/^[a-z0-9][a-z0-9._-]{2,31}$/.test(login)) {
        return json({ error: 'Username: 3 to 32 letters or numbers (dot, dash and underscore allowed), no spaces.' }, 400);
      }
      // the company's code goes on the end, unless it is typed already (shiva -> shiva.ead)
      const name = login.includes('@') || !code || login.endsWith('.' + code) ? login : `${login}.${code}`;
      const email = name.includes('@') ? name : `${name}@${STAFF_DOMAIN}`;
      const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
      if (error) {
        const taken = /already|registered|exists/i.test(error.message);
        return json({ error: taken ? `The login “${name}” is already used. Pick another, or add that person with “already has a login”.` : error.message }, 400);
      }
      const { error: memErr } = await admin.from('company_members').insert({ company_id: company, user_id: data.user!.id, role });
      if (memErr) { await admin.auth.admin.deleteUser(data.user!.id); return json({ error: memErr.message }, 400); }
      return json({ ok: true, login: name, email });
    }

    if (body.action === 'password') {
      if (password.length < 8) return short();
      const target = String(body.user_id ?? '');
      const { data: mem } = await admin.from('company_members').select('role').eq('company_id', company).eq('user_id', target).maybeSingle();
      if (!mem) return json({ error: 'That person isn’t in this company.' }, 404);
      // an owner's password is theirs alone (they may own other companies too)
      const { count } = await admin.from('company_members').select('user_id', { count: 'exact', head: true }).eq('user_id', target).eq('role', 'owner');
      if (target !== user.id && (count ?? 0) > 0) return json({ error: 'An owner changes their own password.' }, 403);
      const { error } = await admin.auth.admin.updateUserById(target, { password });
      if (error) return json({ error: error.message }, 400);
      return json({ ok: true });
    }
    if (body.action === 'code') {
      const { data: next, error: cErr } = await caller.rpc('company_code_free', { c: company, new_code: String(body.code ?? '') });
      if (cErr) return json({ error: cErr.message }, 400);
      const { error: uErr } = await admin.from('companies').update({ code: next }).eq('id', company);
      if (uErr) return json({ error: uErr.message }, 400);
      // every staff username of this company gets the new code; a login that is in other companies too keeps its
      // name (it isn't this company's alone), and so do owners' own emails
      const { data: mem } = await admin.from('company_members').select('user_id, role').eq('company_id', company);
      const renamed: string[] = [], kept: string[] = [];
      for (const m of mem ?? []) {
        if (m.role === 'owner') continue;
        const { data: u } = await admin.auth.admin.getUserById(m.user_id);
        const email = u?.user?.email ?? '';
        if (!email.endsWith('@' + STAFF_DOMAIN)) continue;
        const local = email.slice(0, -(STAFF_DOMAIN.length + 1));
        if (local.endsWith('.' + next)) continue;
        const { count } = await admin.from('company_members').select('user_id', { count: 'exact', head: true }).eq('user_id', m.user_id);
        if ((count ?? 0) > 1) { kept.push(local); continue; }
        const base = code && local.endsWith('.' + code) ? local.slice(0, -(code.length + 1)) : local;
        const { error: rErr } = await admin.auth.admin.updateUserById(m.user_id, { email: `${base}.${next}@${STAFF_DOMAIN}`, email_confirm: true });
        if (rErr) kept.push(local); else renamed.push(`${local} → ${base}.${next}`);
      }
      return json({ ok: true, code: next, renamed, kept });
    }
    return json({ error: 'Unknown action.' }, 400);
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
