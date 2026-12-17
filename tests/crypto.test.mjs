import assert from 'node:assert/strict';
import * as C from '../crypto.js';

// Round trip
const data = { entries: [{ id: 'a', name: 'GitHub', password: 'p@ss ünïcode' }] };
const { blob } = await C.createVault('correct horse battery staple', data, 100000);
const un = await C.unlockVault('correct horse battery staple', blob);
assert.deepEqual(un.data, data);

// Wrong password
await assert.rejects(C.unlockVault('wrong', blob), /Wrong master password/);

// Tampered ciphertext
const t = structuredClone(blob); const ct = C.b64.from(t.ct); ct[5] ^= 1; t.ct = C.b64.to(ct);
await assert.rejects(C.unlockVault('correct horse battery staple', t));

// Tampered KDF params (bound as AAD) — same password, changed iteration count must fail
const k = structuredClone(blob); k.kdf.iterations = 100001;
await assert.rejects(C.unlockVault('correct horse battery staple', k));

// Downgrade attempt rejected
const d = structuredClone(blob); d.kdf.iterations = 1000;
await assert.rejects(C.unlockVault('x', d), /Unsafe/);

// Fresh IV each save
const k2 = await C.deriveKey('pw', C.newKdf(100000));
const kdf = C.newKdf(100000);
const key = await C.deriveKey('pw', kdf);
const b1 = await C.encryptVault(key, kdf, data), b2 = await C.encryptVault(key, kdf, data);
assert.notEqual(b1.iv, b2.iv); assert.notEqual(b1.ct, b2.ct);
void k2;

// Generator
for (let i = 0; i < 200; i++) {
  const p = C.generatePassword({ length: 16 });
  assert.equal(p.length, 16);
  assert.match(p, /[a-z]/); assert.match(p, /[A-Z]/); assert.match(p, /[0-9]/); assert.match(p, /[^a-zA-Z0-9]/);
}
assert.doesNotMatch(C.generatePassword({ length: 200, avoidAmbiguous: true }), /[Il1O0o]/);
assert.match(C.generatePassword({ length: 30, upper: false, digits: false, symbols: false }), /^[a-z]{30}$/);

// Strength
assert.equal(C.strength('password123').score, 0);
assert.ok(C.strength(C.generatePassword({ length: 20 })).score >= 4);

// TOTP RFC 6238 test vector (SHA1, 8 digits, T=59s)
const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
const r = await C.totp(`otpauth://totp/x?secret=${secret}&digits=8`, 59000);
assert.equal(r.code, '94287082');
assert.equal((await C.totp(`otpauth://totp/x?secret=${secret}&digits=8`, 1111111109000)).code, '07081804');
assert.equal((await C.totp(secret, 59000)).code, '287082');

// LastPass CSV import + export round trip
const lp = 'url,username,password,totp,extra,name,grouping,fav\r\n' +
  'https://github.com,me@x.de,"pa,ss""word",,"multi\nline",GitHub,Work\\Dev,1\r\n' +
  'http://sn,,,,secret note body,Wifi,,0\r\n';
const es = C.entriesFromCsv(lp);
assert.equal(es.length, 2);
assert.equal(es[0].password, 'pa,ss"word'); assert.equal(es[0].notes, 'multi\nline');
assert.equal(es[0].folder, 'Work/Dev'); assert.equal(es[0].favorite, true);
assert.equal(es[1].type, 'note');
const back = C.entriesFromCsv(C.entriesToCsv(es));
assert.equal(back[0].password, 'pa,ss"word'); assert.equal(back[1].type, 'note');

// Chrome CSV
const ch = C.entriesFromCsv('name,url,username,password,note\nx.com,https://x.com/,u,p,');
assert.equal(ch[0].username, 'u'); assert.equal(ch[0].url, 'https://x.com/');

// Merge incl. tombstones
const m = C.mergeEntries(
  [{ id: '1', updatedAt: 5 }, { id: '2', updatedAt: 5 }],
  [{ id: '1', updatedAt: 9, deleted: true }, { id: '2', updatedAt: 1 }, { id: '3', updatedAt: 1 }]
);
assert.equal(m.entries.find((e) => e.id === '1').deleted, true);
assert.equal(m.entries.find((e) => e.id === '2').updatedAt, 5);
assert.equal(m.added, 1); assert.equal(m.updated, 1);

// German Excel (semicolons) + owner column
const de = C.entriesFromCsv('\uFEFFurl;name;grouping;fav;owner;username;password\r\nhttps://a.de;A;Bank\\Roshni;0;Roshni;u;"p;w"\r\n');
assert.equal(de[0].password, 'p;w'); assert.equal(de[0].ownerName, 'Roshni'); assert.equal(de[0].folder, 'Bank/Roshni');
console.log('All crypto tests passed');
