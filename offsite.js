// Off-site backup upload to any S3-compatible storage (AWS S3, Cloudflare R2, Backblaze B2, MinIO). Zero deps (SigV4).
// config.json: "offsite": { "endpoint": "https://<id>.r2.cloudflarestorage.com", "region": "auto", "bucket": "...", "accessKeyId": "...", "secretAccessKey": "...", "prefix": "vpsdash" }
'use strict';
const crypto = require('crypto');
const fs = require('fs');

const sha = (d) => crypto.createHash('sha256').update(d).digest('hex');
const hmac = (k, d) => crypto.createHmac('sha256', k).update(d).digest();
const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());

// Returns the headers for a signed request. `now` is injectable for testing.
function sign({ method, host, path, query = '', headers = {}, payloadHash, region, service = 's3', accessKeyId, secretAccessKey, now = new Date() }) {
  const amz = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const date = amz.slice(0, 8);
  const h = { host, 'x-amz-date': amz, ...(payloadHash ? { 'x-amz-content-sha256': payloadHash } : {}), ...headers };
  const names = Object.keys(h).map((k) => k.toLowerCase()).sort();
  const lower = Object.fromEntries(Object.entries(h).map(([k, v]) => [k.toLowerCase(), String(v).trim()]));
  const canonical = [method, path, query, names.map((n) => `${n}:${lower[n]}\n`).join(''), names.join(';'), payloadHash || sha('')].join('\n');
  const scope = `${date}/${region}/${service}/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', amz, scope, sha(canonical)].join('\n');
  const key = hmac(hmac(hmac(hmac('AWS4' + secretAccessKey, date), region), service), 'aws4_request');
  const signature = crypto.createHmac('sha256', key).update(toSign).digest('hex');
  return { headers: { ...lower, authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}` }, signature, canonical };
}

module.exports = function offsite(conf) {
  const cfg = () => conf.offsite || {};
  const enabled = () => { const c = cfg(); return !!(c.endpoint && c.bucket && c.accessKeyId && c.secretAccessKey); };
  const keyFor = (service, file) => [cfg().prefix || 'vpsdash', service, file].filter(Boolean).join('/');

  async function put(key, file) {
    const c = cfg(); const u = new URL(c.endpoint);
    const body = fs.readFileSync(file);
    if (body.length > 500 * 1024 * 1024) throw new Error('backup too large for single upload (500 MB)');
    const path = '/' + [c.bucket, ...key.split('/')].map(enc).join('/');
    const { headers } = sign({ method: 'PUT', host: u.host, path, payloadHash: sha(body), region: c.region || 'auto', accessKeyId: c.accessKeyId, secretAccessKey: c.secretAccessKey, headers: { 'content-length': body.length } });
    const r = await fetch(u.origin + path, { method: 'PUT', headers, body, signal: AbortSignal.timeout(10 * 60e3) });
    if (!r.ok) throw new Error(`upload failed: HTTP ${r.status} ${(await r.text()).replace(/<[^>]+>/g, ' ').trim().slice(0, 200)}`);
  }
  async function test() {
    const tmp = require('path').join(require('os').tmpdir(), 'vpsdash-offsite-test-' + process.pid);
    fs.writeFileSync(tmp, 'vpsdash offsite test ' + new Date().toISOString());
    try { await put(keyFor('_test', 'connection-test.txt'), tmp); return { ok: true }; }
    catch (e) { return { ok: false, error: e.message }; } finally { try { fs.unlinkSync(tmp); } catch {} }
  }
  return { enabled, put, test, keyFor, info: () => ({ enabled: enabled(), bucket: cfg().bucket || null, endpoint: cfg().endpoint ? new URL(cfg().endpoint).host : null, prefix: cfg().prefix || 'vpsdash' }) };
};
module.exports.sign = sign;
