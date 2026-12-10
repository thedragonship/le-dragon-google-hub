const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { DEFAULT_THEME, validateTheme } = require('../distribution/themes.cjs');
const { sha256, fingerprint, signManifest, verifyManifest, validateResourcePack, createResourcePack, validateFeaturePack, fetchBounded, UpdateClient } = require('../distribution/releases.cjs');
const { signPolicy, verifyPolicy } = require('../distribution/emergency.cjs');
const { RateGate } = require('../distribution/network-policy.cjs');
const { execute } = require('../distribution/studio-cli.cjs');
const passphrase = 'only disposable test keys here';
const gateFactory = () => ({ begin: async () => async () => {} });
function fixture() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  const pem = publicKey.export({ type: 'spki', format: 'pem' });
  const key = privateKey.export({ type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase });
  const trust = { format: 1, channel: 'stable', keys: { [fingerprint(pem)]: pem }, feed: 'https://updates.example/stable.json', downloadOrigins: ['https://updates.example'] };
  const pack = Buffer.from(JSON.stringify({ format: 1, kind: 'dragon-resources', files: [{ path: `themes/${DEFAULT_THEME.id}.dragon-theme.json`, data: Buffer.from(JSON.stringify(DEFAULT_THEME)).toString('base64') }] }));
  const manifest = { format: 1, product: 'le-dragon-google-hub', platform: 'win32-x64', channel: 'stable', kind: 'resources', version: '0.3.1', minAppVersion: '0.3.0', sequence: 1, issuedAt: new Date(Date.now() - 1000).toISOString(), expiresAt: new Date(Date.now() + 86400000).toISOString(), notes: 'Test', package: { url: 'https://updates.example/resources.dragonpack', size: pack.length, sha256: sha256(pack) } };
  return { key, trust, pack, manifest, signed: signManifest(manifest, key, passphrase) };
}
async function temp(t) { const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dragon-update-test-')); t.after(() => fs.rm(dir, { recursive: true, force: true })); return dir; }
test('accepts a signed resource pack and rejects changed bytes and unknown keys', () => {
  const f = fixture(); assert.equal(verifyManifest(f.signed, f.trust).version, '0.3.1');
  assert.throws(() => verifyManifest({ ...f.signed, payload: Buffer.from(JSON.stringify({ ...f.manifest, notes: 'tampered' })).toString('base64') }, f.trust), /Signature/);
  assert.throws(() => verifyManifest(fixture().signed, f.trust), /autorisé/);
});
test('rejects expired, future, wrong-channel and unapproved-server metadata', () => {
  const f = fixture();
  assert.throws(() => verifyManifest(f.signed, f.trust, { now: Date.now() + 2 * 86400000 }), /expirée/);
  assert.throws(() => verifyManifest(f.signed, f.trust, { now: Date.now() - 86400000 }), /horodatage/);
  assert.throws(() => verifyManifest(f.signed, { ...f.trust, channel: 'preview' }), /Canal/);
  assert.throws(() => verifyManifest(f.signed, { ...f.trust, downloadOrigins: [] }), /Serveur/);
});
test('resource packages cannot deliver code, traversal, duplicate files or unreadable themes', () => {
  const f = fixture(); const pack = JSON.parse(f.pack);
  for (const name of ['../settings.json', 'themes/a.js', 'assets/evil.svg', 'runtime/node.exe', 'themes/CON.dragon-theme.json']) {
    assert.throws(() => validateResourcePack(Buffer.from(JSON.stringify({ ...pack, files: [{ ...pack.files[0], path: name }] }))));
  }
  assert.throws(() => validateResourcePack(Buffer.from(JSON.stringify({ ...pack, files: [...pack.files, ...pack.files] }))), /dupliqué/);
  assert.throws(() => validateTheme({ ...DEFAULT_THEME, css: 'body{}' }), /Format/);
  assert.throws(() => validateTheme({ ...DEFAULT_THEME, colors: { ...DEFAULT_THEME.colors, text: DEFAULT_THEME.colors.background } }), /Contraste/);
});
test('atomic activation preserves profile, refuses rollback/equivocation and detects disk corruption', async t => {
  const dir = await temp(t), f = fixture();
  let signed = f.signed, pack = f.pack;
  const fetcher = async url => new Response(url.endsWith('.json') ? JSON.stringify(signed) : pack);
  const client = new UpdateClient({ directory: path.join(dir, 'updates'), trust: f.trust, appVersion: '0.3.0', fetcher, gateFactory });
  await fs.writeFile(path.join(dir, 'profile-marker'), 'keep session');
  assert.equal((await client.check()).status, 'available');
  await client.installResources(signed);
  assert.equal((await client.activeResources()).length, 1);
  assert.equal((await client.check()).status, 'current');
  const current = await fs.readFile(path.join(dir, 'updates/current.json'), 'utf8');
  signed = signManifest({ ...f.manifest, sequence: 2 }, f.key, passphrase); pack = Buffer.from('corrupt');
  await client.check(); await assert.rejects(client.installResources(signed), /Intégrité|volumineux/);
  assert.equal(await fs.readFile(path.join(dir, 'updates/current.json'), 'utf8'), current);
  assert.equal((await client.activeResources()).length, 1);
  signed = f.signed; await assert.rejects(client.check(), /Ancienne/);
  signed = signManifest({ ...f.manifest, sequence: 2, notes: 'another payload' }, f.key, passphrase);
  await assert.rejects(client.check(), /réutilisation/);
  assert.equal(await fs.readFile(path.join(dir, 'profile-marker'), 'utf8'), 'keep session');
  const pointer = JSON.parse(current);
  await fs.writeFile(path.join(dir, 'updates', pointer.directory, 'package.dragonpack'), 'corrupt');
  await assert.rejects(client.activeResources(), /altérées/);
});
test('application or minimum-engine updates are never interpreted as resource files', async t => {
  const f = fixture(); const signed = signManifest({ ...f.manifest, minAppVersion: '0.4.0' }, f.key, passphrase);
  const client = new UpdateClient({ directory: await temp(t), trust: f.trust, appVersion: '0.3.0', fetcher: async () => new Response(JSON.stringify(signed)), gateFactory });
  assert.equal((await client.check()).status, 'application-required');
  await assert.rejects(client.installResources(signed), /mise à niveau/);
});
test('rejects redirects outside pinned origins and streaming responses above the cap', async () => {
  await assert.rejects(fetchBounded('https://updates.example/a', 10, ['https://updates.example'], async () => new Response(null, { status: 302, headers: { location: 'https://evil.example/a' } })), /non autorisé/);
  await assert.rejects(fetchBounded('https://updates.example/a', 10, ['https://updates.example'], async () => new Response('a'.repeat(11))), /volumineux/);
});
test('Studio prepares a signed versioned release without overwriting or bundling the signing key', async t => {
  const dir = await temp(t), source = path.join(dir, 'source'), output = path.join(dir, 'out');
  await fs.mkdir(path.join(source, 'themes'), { recursive: true }); await fs.mkdir(output);
  await fs.writeFile(path.join(source, 'themes', `${DEFAULT_THEME.id}.dragon-theme.json`), JSON.stringify(DEFAULT_THEME));
  const keyFile = path.join(dir, 'private.pem'); await execute({ action: 'key:create', file: keyFile, passphrase });
  const req = { action: 'release:prepare', repository: 'owner/dragon', source, output, keyFile, passphrase, version: '0.3.1', sequence: 1 };
  const result = await execute(req);
  const names = await fs.readdir(result.directory);
  assert.deepEqual(names.sort(), ['release.json', 'resources.dragonpack', 'stable.json', 'trust.public.json']);
  assert.equal(validateResourcePack(await createResourcePack(source)).length, 1);
  await assert.rejects(execute(req), /exist/i);
});
test('downloaded updates wait for installation and apply without another network request', async t => {
  const f = fixture(); let calls = 0;
  const client = new UpdateClient({ directory: await temp(t), trust: f.trust, appVersion: '0.3.0', gateFactory, fetcher: async () => { calls++; return new Response(f.pack); } });
  await client.stageResources(f.signed);
  assert.equal((await client.activeResources()).length, 0);
  assert.deepEqual(await client.pendingUpdates(), [{ kind: 'resources', version: '0.3.1', status: 'downloaded' }]);
  await client.stageResources(f.signed); assert.equal(calls, 1);
  await client.activatePrepared('resources'); assert.equal(calls, 1);
  assert.equal((await client.activeResources()).length, 1);
});
test('a cumulative index supplies missed content and UI releases independently', async t => {
  const f = fixture(); f.trust.hostApi = 1;
  const features = Buffer.from(JSON.stringify({ format: 1, kind: 'dragon-features', files: [{ path: 'ui/index.html', data: Buffer.from('<h1>Dragon</h1>').toString('base64') }] }));
  const target = { ...f.manifest, kind: 'features', hostApi: 1, sequence: 2, package: { url: 'https://updates.example/features.dragonpack', size: features.length, sha256: sha256(features) } };
  const index = { ...f.manifest, kind: 'index', sequence: 2, pinnableVersions: ['0.3.0'], targets: [f.manifest, target] }; delete index.package;
  const env = signManifest(index, f.key, passphrase);
  const client = new UpdateClient({ directory: await temp(t), trust: f.trust, appVersion: '0.3.0', gateFactory, fetcher: async url => new Response(url.endsWith('.json') ? JSON.stringify(env) : url.includes('features') ? features : f.pack) });
  assert.equal((await client.check()).updates.length, 2);
  await client.installResources(env, 'resources'); await client.installResources(env, 'features');
  assert.deepEqual((await client.activeResources()).map(f => f.path).sort(), [`themes/${DEFAULT_THEME.id}.dragon-theme.json`, 'ui/index.html']);
  assert.throws(() => validateFeaturePack(Buffer.from(JSON.stringify({ format: 1, kind: 'dragon-features', files: [{ path: 'ui/../../native/evil.js', data: 'YQ==' }] }))), /interdit/);
});
test('separate signed recalls survive offline use, force a safe data rollback and block recalled app versions', async t => {
  const f = fixture(), emergency = fixture();
  f.trust.emergencyKeys = emergency.trust.keys;
  let pack = f.pack;
  const client = new UpdateClient({ directory: await temp(t), trust: f.trust, appVersion: '0.3.0', gateFactory, fetcher: async () => new Response(pack) });
  await client.installResources(f.signed);
  const value = JSON.parse(f.pack); const theme = { ...DEFAULT_THEME, name: 'Next theme' };
  value.files[0].data = Buffer.from(JSON.stringify(theme)).toString('base64'); pack = Buffer.from(JSON.stringify(value));
  const next = signManifest({ ...f.manifest, sequence: 2, package: { ...f.manifest.package, size: pack.length, sha256: sha256(pack) } }, f.key, passphrase);
  await client.installResources(next);
  const policy = { format: 1, product: 'le-dragon-google-hub', kind: 'emergency-recall', sequence: 3, issuedAt: f.manifest.issuedAt, expiresAt: f.manifest.expiresAt, reason: 'Defective theme', affected: { appVersions: [], packageHashes: [sha256(pack)] }, fallback: { resources: sha256(f.pack) } };
  const recall = signPolicy(policy, emergency.key, passphrase);
  assert.throws(() => verifyPolicy(signPolicy(policy, f.key, passphrase), f.trust), /autorisé/);
  await client.rememberEmergency(recall);
  assert.equal(JSON.parse((await client.activeResources())[0].content).name, DEFAULT_THEME.name);
  await assert.rejects(client.installResources(next), /rappel/);
  const block = signPolicy({ ...policy, sequence: 4, affected: { appVersions: ['0.3.0'], packageHashes: [] } }, emergency.key, passphrase);
  await client.rememberEmergency(block);
  await assert.rejects(client.activeResources(), /Lancement bloqué/);
  await assert.rejects(client.rememberEmergency(recall), /Ancien ordre/);
});
test('sync throttling persists across instances and backs off after errors', async t => {
  const directory = await temp(t); let now = 100000;
  const gate = new RateGate(directory, { now: () => now, minimumMs: 1000, maximumMs: 8000 });
  const finish = await gate.begin();
  await assert.rejects(new RateGate(directory).begin(), /déjà en cours/);
  await finish(false);
  await assert.rejects(new RateGate(directory, { now: () => now }).begin(), e => e.code === 'RATE_LIMIT' && e.retryAt === 102000);
  now = 102001;
  const done = await gate.begin(); await done(true);
  await assert.rejects(gate.begin(), e => e.code === 'RATE_LIMIT');
});
