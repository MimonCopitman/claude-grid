'use strict';
/*
 * Web Push for the hub: "a session needs you" on the iPad even when Claude Grid is closed.
 *
 * Plain Node crypto, no libraries:
 *  - VAPID (RFC 8292): the hub signs each push with its own key pair, made once and kept in
 *    ~/.claude-grid/push-vapid.json (mode 600).
 *  - Message encryption (RFC 8291, aes128gcm): every notification is end-to-end encrypted for
 *    the device; the push service (Apple, Google…) delivers it but cannot read it.
 * What is sent: only a session's name, machine and status line — never terminal text.
 * Where: only to the browsers' own push services (ALLOWED_HOSTS), never anywhere else.
 */
const crypto = require('crypto');
const https = require('https');

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const unb64u = (s) => Buffer.from(String(s || ''), 'base64url');
const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();

// The push services of Safari/iPadOS, Chrome, Firefox and Edge.
const ALLOWED_HOSTS = [/(^|\.)push\.apple\.com$/, /^fcm\.googleapis\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)notify\.windows\.com$/];
function allowedEndpoint(endpoint) {
  try {
    const u = new URL(endpoint);
    return u.protocol === 'https:' && ALLOWED_HOSTS.some((re) => re.test(u.hostname));
  } catch { return false; }
}

// ---------- VAPID key pair ----------
function makeVapid() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = publicKey.export({ format: 'jwk' });
  return {
    publicKey: b64u(Buffer.concat([Buffer.from([4]), unb64u(jwk.x), unb64u(jwk.y)])), // what browsers need
    privateKeyPem: privateKey.export({ format: 'pem', type: 'pkcs8' }),
  };
}

function vapidHeader(vapid, endpoint, subject) {
  const now = Math.floor(Date.now() / 1000);
  const head = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const body = b64u(JSON.stringify({ aud: new URL(endpoint).origin, exp: now + 12 * 3600, sub: subject }));
  const sig = crypto.sign('sha256', Buffer.from(`${head}.${body}`), { key: vapid.privateKeyPem, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${head}.${body}.${b64u(sig)}, k=${vapid.publicKey}`;
}

// ---------- RFC 8291 encryption (one record, aes128gcm) ----------
// `salt` and `asPrivate` are only passed by the self-test (RFC 8291 appendix A values).
function encrypt(payload, p256dh, authSecret, { salt = crypto.randomBytes(16), asPrivate = null } = {}) {
  const uaPublic = unb64u(p256dh);
  const auth = unb64u(authSecret);
  if (uaPublic.length !== 65 || auth.length !== 16) throw new Error('bad subscription keys');
  const ecdh = crypto.createECDH('prime256v1');
  if (asPrivate) ecdh.setPrivateKey(asPrivate); else ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const shared = ecdh.computeSecret(uaPublic);
  const prkKey = hmac(auth, shared);
  const ikm = hmac(prkKey, Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01', 'binary')).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01', 'binary')).subarray(0, 12);
  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([65]), asPublic, body]);
}

// ---------- sending ----------
function send(vapid, subject, sub, payload, { urgency = 'normal', topic = '' } = {}) {
  return new Promise((resolve) => {
    if (!allowedEndpoint(sub.endpoint)) return resolve({ status: 0, gone: true });
    let body;
    try { body = encrypt(JSON.stringify(payload), sub.keys.p256dh, sub.keys.auth); } catch { return resolve({ status: 0, gone: true }); }
    const headers = {
      Authorization: vapidHeader(vapid, sub.endpoint, subject),
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      'Content-Length': body.length,
      TTL: '3600',           // if the iPad is offline for over an hour, drop it (it's stale by then)
      Urgency: urgency,
    };
    if (topic) headers.Topic = topic; // a newer push for the same session replaces an undelivered older one
    const req = https.request(sub.endpoint, { method: 'POST', headers, timeout: 15000 }, (res) => {
      res.resume();
      // 404/410: the device turned notifications off or the subscription expired → forget it
      resolve({ status: res.statusCode, gone: res.statusCode === 404 || res.statusCode === 410 });
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve({ status: 0, gone: false }));
    req.end(body);
  });
}

module.exports = { makeVapid, encrypt, send, allowedEndpoint, vapidHeader, b64u, unb64u };
