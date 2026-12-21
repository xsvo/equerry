/*
 * OneDrive for the phone version: Microsoft sign-in (authorisation code with
 * PKCE, as a single-page app, no secret) and the few Microsoft Graph calls
 * sync needs: list, read and write the files in "Equerry sync" at the top of
 * OneDrive, the same folder the PC and laptop fill through the OneDrive app.
 *
 * The Client ID comes from an app registration in Microsoft Entra with the
 * "Single-page application" redirect URI set to this page's address.
 * Tokens stay in this browser (localStorage), never in backups or sync files.
 */
(function () {
  'use strict';
  const AUTH = 'https://login.microsoftonline.com/consumers/oauth2/v2.0/';
  const GRAPH = 'https://graph.microsoft.com/v1.0/me/drive/';
  const SCOPE = 'Files.ReadWrite offline_access';
  const DIR = 'Equerry sync';
  const K_TOK = 'equerry-onedrive-token';
  const K_CID = 'equerry-onedrive-client';
  const K_FLOW = 'equerry-onedrive-flow';
  // The app registration's Client ID; Settings can override it.
  const DEFAULT_CLIENT = '';

  const listeners = new Set();
  let refreshing = null;
  let lastErr = '';

  const redirectUri = () => location.origin + location.pathname;
  const clientId = () => localStorage.getItem(K_CID) || DEFAULT_CLIENT;
  function setClientId(id) {
    id = String(id || '').trim();
    if (id) localStorage.setItem(K_CID, id);
    else localStorage.removeItem(K_CID);
  }
  const tok = () => {
    try {
      return JSON.parse(localStorage.getItem(K_TOK) || 'null');
    } catch (e) {
      return null;
    }
  };
  const setTok = (t) => (t ? localStorage.setItem(K_TOK, JSON.stringify(t)) : localStorage.removeItem(K_TOK));
  const emit = () => listeners.forEach((f) => f());

  function status() {
    if (!clientId()) return 'no-client';
    const t = tok();
    if (t && t.refresh) return 'signed-in';
    return 'signed-out';
  }

  // ---------- PKCE ----------
  const b64url = (buf) => btoa(String.fromCharCode.apply(null, new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const rand = (n) => b64url(crypto.getRandomValues(new Uint8Array(n)));
  async function challenge(v) {
    return b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(v)));
  }

  /** Go to Microsoft's sign-in page; it comes back to this page with a code. */
  async function signIn(silent) {
    if (!clientId()) throw new Error('No Client ID');
    const verifier = rand(48);
    const state = rand(16);
    sessionStorage.setItem(K_FLOW, JSON.stringify({ verifier, state, silent: !!silent, back: location.hash || '' }));
    const q = new URLSearchParams({
      client_id: clientId(),
      response_type: 'code',
      redirect_uri: redirectUri(),
      response_mode: 'query',
      scope: SCOPE,
      state,
      code_challenge: await challenge(verifier),
      code_challenge_method: 'S256',
    });
    if (silent) q.set('prompt', 'none');
    const hint = (tok() || {}).user;
    if (hint) q.set('login_hint', hint);
    location.assign(AUTH + 'authorize?' + q);
  }

  async function tokenCall(params) {
    const r = await fetch(AUTH + 'token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(Object.assign({ client_id: clientId(), scope: SCOPE }, params)),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error_description ? j.error_description.split('\r\n')[0] : 'Sign-in failed (' + r.status + ')'), { code: j.error });
    return j;
  }
  function keep(j, old) {
    const t = { access: j.access_token, exp: Date.now() + (j.expires_in - 120) * 1000, refresh: j.refresh_token || (old && old.refresh), user: (old && old.user) || '' };
    setTok(t);
    return t;
  }

  /** Back from Microsoft: swap the code for tokens and tidy the address bar. */
  async function finishSignIn() {
    const q = new URLSearchParams(location.search);
    if (!q.has('state') || !(q.has('code') || q.has('error'))) return false;
    let flow = null;
    try {
      flow = JSON.parse(sessionStorage.getItem(K_FLOW) || 'null');
    } catch (e) {
      /* ignore */
    }
    sessionStorage.removeItem(K_FLOW);
    history.replaceState(null, '', redirectUri() + ((flow && flow.back) || ''));
    if (!flow || flow.state !== q.get('state')) return false;
    if (q.has('error')) {
      // A silent try that needs a click is not an error worth showing.
      lastErr = flow.silent ? '' : q.get('error_description') || q.get('error');
      emit();
      return false;
    }
    try {
      const t = keep(await tokenCall({ grant_type: 'authorization_code', code: q.get('code'), redirect_uri: redirectUri(), code_verifier: flow.verifier }), null);
      lastErr = '';
      try {
        const me = await (await fetch('https://graph.microsoft.com/v1.0/me/drive?$select=owner', { headers: { Authorization: 'Bearer ' + t.access } })).json();
        const o = (me.owner && me.owner.user) || {};
        t.user = o.email || o.displayName || '';
        setTok(t);
      } catch (e) {
        /* the name is only for the status line */
      }
    } catch (e) {
      lastErr = e.message;
    }
    emit();
    return true;
  }

  /** A current access token, refreshing it when needed; null when signed out. */
  async function token() {
    const t = tok();
    if (!t || !t.refresh) return null;
    if (t.access && t.exp > Date.now()) return t.access;
    if (!refreshing)
      refreshing = tokenCall({ grant_type: 'refresh_token', refresh_token: t.refresh })
        .then((j) => keep(j, t).access)
        .catch((e) => {
          // Microsoft gives a page like this one a day per sign-in, then a new sign-in is needed.
          if (e.code === 'invalid_grant' || e.code === 'interaction_required') {
            setTok(Object.assign({}, t, { access: '', refresh: '' }));
            emit();
            return null;
          }
          throw e;
        })
        .finally(() => (refreshing = null));
    return refreshing;
  }
  function signOut() {
    const t = tok();
    setTok(t && t.user ? { user: t.user } : null);
    emit();
  }

  // ---------- Graph ----------
  async function graph(path, opt) {
    const at = await token();
    if (!at) throw Object.assign(new Error('Signed out'), { signedOut: true });
    opt = opt || {};
    const r = await fetch(path.startsWith('https:') ? path : GRAPH + path, Object.assign({}, opt, { headers: Object.assign({ Authorization: 'Bearer ' + at }, opt.headers || {}) }));
    if (r.status === 401) {
      const t = tok();
      if (t) setTok(Object.assign({}, t, { access: '', exp: 0 }));
    }
    return r;
  }
  const enc = (name) => encodeURIComponent(name).replace(/%2F/g, '/');

  /** The files in OneDrive/Equerry sync: [{name, size, modified, etag, url}]. */
  async function list() {
    const out = [];
    let next = 'root:/' + enc(DIR) + ':/children?$top=200';
    while (next) {
      const r = await graph(next);
      if (r.status === 404) return out;
      if (!r.ok) throw new Error('OneDrive list failed (' + r.status + ')');
      const j = await r.json();
      (j.value || []).forEach((f) => {
        if (f.file) out.push({ name: f.name, size: f.size, modified: Date.parse(f.lastModifiedDateTime) || 0, etag: f.cTag || f.eTag || '', url: f['@microsoft.graph.downloadUrl'] || '', id: f.id });
      });
      next = j['@odata.nextLink'] || '';
    }
    return out;
  }
  async function read(f) {
    // The ready-made download address needs no token and allows the browser to read it.
    let r = f.url ? await fetch(f.url, { cache: 'no-store' }).catch(() => null) : null;
    if (!r || !r.ok) {
      const meta = await graph('items/' + f.id);
      if (!meta.ok) throw new Error('OneDrive read failed (' + meta.status + ')');
      const u = (await meta.json())['@microsoft.graph.downloadUrl'];
      r = await fetch(u, { cache: 'no-store' });
    }
    if (!r.ok) throw new Error('OneDrive read failed (' + r.status + ')');
    return r.text();
  }
  /** Write <name> in Equerry sync (made if missing). Big files go in pieces. */
  async function write(name, text) {
    const body = new TextEncoder().encode(text);
    const path = 'root:/' + enc(DIR + '/' + name) + ':/';
    if (body.length < 3.5 * 1024 * 1024) {
      const r = await graph(path + 'content', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body });
      if (r.ok) return;
      if (r.status !== 413) throw new Error('OneDrive save failed (' + r.status + ')');
    }
    const s = await graph(path + 'createUploadSession', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ item: { '@microsoft.graph.conflictBehavior': 'replace' } }) });
    if (!s.ok) throw new Error('OneDrive save failed (' + s.status + ')');
    const url = (await s.json()).uploadUrl;
    const CH = 320 * 1024 * 12;
    for (let i = 0; i < body.length; i += CH) {
      const part = body.slice(i, i + CH);
      const r = await fetch(url, { method: 'PUT', headers: { 'Content-Range': `bytes ${i}-${i + part.length - 1}/${body.length}` }, body: part });
      if (!r.ok) throw new Error('OneDrive save failed (' + r.status + ')');
    }
  }

  window.OneDrive = {
    status,
    error: () => lastErr,
    user: () => (tok() || {}).user || '',
    clientId,
    setClientId,
    redirectUri,
    signIn,
    signOut,
    finishSignIn,
    token,
    list,
    read,
    write,
    DIR,
    onChange: (f) => listeners.add(f),
  };
})();
