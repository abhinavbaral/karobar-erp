// Staff logins, made by a company's owner: no email, no confirmation link.
//   { action: 'create',   company, login, password, role }  -> makes the login and adds it to the company
//   { action: 'password', company, user_id, password }      -> sets a new password for someone in the company
// A login without "@" is a username; it is stored as <username>@staff.easterngroupholdings.com (no mail is ever sent there).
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
    if (password.length < 8) return json({ error: 'Use at least 8 characters for the password.' }, 400);

    if (body.action === 'create') {
      const role = String(body.role ?? '');
      if (!ROLES.includes(role)) return json({ error: 'Choose a role.' }, 400);
      const login = String(body.login ?? '').trim().toLowerCase();
      if (!login.includes('@') && !/^[a-z0-9][a-z0-9._-]{2,31}$/.test(login)) {
        return json({ error: 'Username: 3 to 32 letters or numbers (dot, dash and underscore allowed), no spaces.' }, 400);
      }
      const email = login.includes('@') ? login : `${login}@${STAFF_DOMAIN}`;
      const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
      if (error) {
        const taken = /already|registered|exists/i.test(error.message);
        return json({ error: taken ? `The login “${login}” is already used. Pick another, or add that person with “already has a login”.` : error.message }, 400);
      }
      const { error: memErr } = await admin.from('company_members').insert({ company_id: company, user_id: data.user!.id, role });
      if (memErr) { await admin.auth.admin.deleteUser(data.user!.id); return json({ error: memErr.message }, 400); }
      return json({ ok: true, login, email });
    }

    if (body.action === 'password') {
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
    return json({ error: 'Unknown action.' }, 400);
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
