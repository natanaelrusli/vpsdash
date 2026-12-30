// Passkeys (WebAuthn): sign in with a fingerprint, face or screen lock instead of the password, which keeps working.
// Only public keys are stored here. A passkey belongs to the host name it was made on, so each address needs its own.
'use strict';
const crypto = require('crypto');
const net = require('net');

const TTL = 5 * 60e3, MAX_PENDING = 5000, MAX_KEYS = 20;
const ALGS = [-7, -8, -257]; // ES256, Ed25519, RS256
const UP = 1, UV = 4, BACKED_UP = 16, ATTESTED = 64;
const sha256 = (b) => crypto.createHash('sha256').update(b).digest();
const b64 = (s) => Buffer.from(typeof s === 'string' ? s : '', 'base64url');

module.exports = function passkeys({ loadJson, saveJson, audit }) {
  const db = loadJson('passkeys.json', null) || { userId: crypto.randomBytes(16).toString('base64url'), keys: [] };
  const save = () => saveJson('passkeys.json', db);
  const pending = new Map(); // challenge -> { type, rpId, session, until }; each works once
  const fail = (status, error) => ({ status, body: { error } });
  const bad = (msg) => Object.assign(new Error(msg), { status: 400 });

  const hostOf = (req) => { try { return new URL('http://' + req.headers.host).hostname; } catch { return ''; } };
  const forHost = (rpId) => db.keys.filter((k) => k.rpId === rpId);

  function challenge(type, rpId, session = null) {
    const now = Date.now();
    for (const [c, p] of pending) if (p.until < now) pending.delete(c);
    while (pending.size >= MAX_PENDING) pending.delete(pending.keys().next().value);
    const c = crypto.randomBytes(32).toString('base64url');
    pending.set(c, { type, rpId, session, until: now + TTL });
    return c;
  }

  // The checks both ceremonies share: our own unused challenge, the right page, the right host, and a verified person.
  function check(b, type, session = null) {
    const clientData = b64(b.clientDataJSON), auth = b64(b.authenticatorData);
    let c; try { c = JSON.parse(clientData.toString('utf8')); } catch { throw bad('Malformed passkey response'); }
    const p = pending.get(c?.challenge); pending.delete(c?.challenge);
    if (!p || p.until < Date.now() || p.type !== type || p.session !== session) throw bad('This request expired. Try again.');
    let origin; try { origin = new URL(c.origin); } catch { throw bad('Bad origin'); }
    const secure = origin.protocol === 'https:' || (origin.protocol === 'http:' && origin.hostname === 'localhost');
    if (c.type !== `webauthn.${type}` || c.crossOrigin === true || !secure || origin.hostname !== p.rpId) throw bad('Bad origin');
    if (auth.length < 37 || !auth.subarray(0, 32).equals(sha256(p.rpId))) throw bad('Passkey is for another address');
    const flags = auth[32];
    if (!(flags & UP) || !(flags & UV)) throw bad('Your device did not confirm it was you');
    return { rpId: p.rpId, clientData, auth, flags, count: auth.readUInt32BE(33) };
  }

  const list = (req) => ({ host: hostOf(req), keys: db.keys.map(({ id, name, rpId, created, lastUsed, synced }) => ({ id, name, rpId, created, lastUsed, synced })) });
  const available = (req) => forHost(hostOf(req)).length > 0;

  // ----- adding one (signed in) -----
  function registerOptions(req, session) {
    const rpId = hostOf(req);
    if (!rpId || net.isIP(rpId.replace(/^\[|\]$/g, ''))) return fail(400, 'Passkeys need a domain name; open the dashboard at its HTTPS address');
    if (db.keys.length >= MAX_KEYS) return fail(400, `Up to ${MAX_KEYS} passkeys; remove one first`);
    return { status: 200, body: { challenge: challenge('create', rpId, session), rpId, userId: db.userId, algs: ALGS, exclude: forHost(rpId).map((k) => k.id) } };
  }
  function register(b, session, who) {
    try {
      const r = check(b, 'create', session);
      if (!(r.flags & ATTESTED) || r.auth.length < 55) throw bad('Malformed passkey response');
      const id = r.auth.subarray(55, 55 + r.auth.readUInt16BE(53)).toString('base64url');
      if (!id || id !== b.id) throw bad('Malformed passkey response');
      if (db.keys.some((k) => k.id === id)) return fail(409, 'This passkey is already added');
      const alg = ALGS.includes(b.alg) ? b.alg : null;
      let key; try { key = crypto.createPublicKey({ key: b64(b.publicKey), format: 'der', type: 'spki' }); } catch { throw bad('Unsupported passkey type'); }
      if (key.asymmetricKeyType !== { '-7': 'ec', '-8': 'ed25519', '-257': 'rsa' }[alg]) throw bad('Unsupported passkey type');
      const name = String(b.name || '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Passkey';
      db.keys.push({ id, name, rpId: r.rpId, alg, publicKey: key.export({ format: 'der', type: 'spki' }).toString('base64url'), count: r.count, synced: !!(r.flags & BACKED_UP), created: Date.now(), lastUsed: null });
      save(); audit(who, `passkey added "${name}" for ${r.rpId}`);
      return { status: 200, body: { ok: true } };
    } catch (e) { if (e.status) return fail(e.status, e.message); throw e; }
  }

  // ----- signing in (not signed in yet) -----
  // No list of passkeys is sent: the device finds its own, and strangers learn nothing.
  const loginOptions = (req) => ({ status: 200, body: { challenge: challenge('get', hostOf(req)), rpId: hostOf(req) } });
  /** Returns { status: 200, id } when the passkey is good; the caller opens the session. */
  function login(b, who) {
    try {
      const r = check(b, 'get');
      const k = db.keys.find((x) => x.id === b.id && x.rpId === r.rpId);
      if (!k) return fail(401, 'This passkey was removed from Kuro. Use your password, and delete the passkey from your device.');
      const key = crypto.createPublicKey({ key: b64(k.publicKey), format: 'der', type: 'spki' });
      const good = crypto.verify(k.alg === -8 ? null : 'sha256', Buffer.concat([r.auth, sha256(r.clientData)]), key, b64(b.signature));
      // a counter that does not move forward means the key was copied; synced passkeys always send 0
      if (!good || ((r.count || k.count) && r.count <= k.count)) { audit(who, `passkey login FAILED "${k.name}"`); return fail(401, 'Passkey was not accepted'); }
      k.count = r.count; k.lastUsed = Date.now(); k.synced = !!(r.flags & BACKED_UP); save();
      audit(who, `login ok (passkey "${k.name}")`);
      return { status: 200, id: k.id };
    } catch (e) { if (e.status) return fail(e.status, e.message); throw e; }
  }

  function remove(id, who) {
    const k = db.keys.find((x) => x.id === id); if (!k) return false;
    db.keys = db.keys.filter((x) => x !== k); save(); audit(who, `passkey removed "${k.name}"`); return true;
  }
  return { list, available, registerOptions, register, loginOptions, login, remove };
};
