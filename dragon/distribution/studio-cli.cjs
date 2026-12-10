// One JSON request on stdin. Secrets are never accepted in command-line arguments.
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { signPolicy, verifyPolicy } = require('./emergency.cjs');
const { DEFAULT_THEME, validateTheme } = require('./themes.cjs');
const { sha256, fingerprint, createResourcePack, createFeaturePack, signManifest, verifyManifest, fetchBounded, atomicJSON } = require('./releases.cjs');
function repository(raw) {
  if (typeof raw !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}\/[a-zA-Z0-9_.-]{1,100}$/.test(raw) || raw.endsWith('/..')) throw new Error('Dépôt attendu : propriétaire/nom.');
  return raw;
}
function trustFor(repo, publicKey, channel = 'stable', emergencyPublicKey) {
  repo = repository(repo);
  return { format: 1, channel, hostApi: 1, keys: { [fingerprint(publicKey)]: publicKey }, emergencyKeys: emergencyPublicKey ? { [fingerprint(emergencyPublicKey)]: emergencyPublicKey } : {}, feed: `https://github.com/${repo}/releases/latest/download/${channel}.json`, downloadOrigins: ['https://github.com', 'https://release-assets.githubusercontent.com', 'https://objects.githubusercontent.com'] };
}
async function publisherTrust(request, publicPem) {
  const emergencyPem = request.emergencyPublicKeyFile ? await fs.readFile(request.emergencyPublicKeyFile, 'utf8') : undefined;
  if (emergencyPem && fingerprint(emergencyPem) === fingerprint(publicPem)) throw new Error('La clé de rappel doit être distincte de la clé de publication.');
  return trustFor(request.repository, publicPem, 'stable', emergencyPem);
}
async function api(token, endpoint, { method = 'GET', body, upload = false } = {}) {
  if (typeof token !== 'string' || !token.trim()) throw new Error('Connectez le Studio à GitHub.');
  const url = new URL(endpoint, 'https://api.github.com');
  if (!['api.github.com', 'uploads.github.com'].includes(url.hostname) || url.protocol !== 'https:' || url.port || url.username || url.password) throw new Error('Destination GitHub invalide.');
  const response = await fetch(url, { method, redirect: 'error', signal: AbortSignal.timeout(120000), headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'Content-Type': upload ? 'application/octet-stream' : 'application/json' }, body: body === undefined ? undefined : upload ? body : JSON.stringify(body) });
  if (!response.ok) throw new Error(`GitHub a refusé l’opération (${response.status}). Vérifiez les droits du dépôt et l’absence d’une version identique.`);
  return response.status === 204 ? null : response.json();
}
async function signedIndex(target, request, privatePem, publicPem) {
  let targets = [];
  let previous;
  if (request.previousIndexFile) {
    const old = verifyManifest(JSON.parse(await fs.readFile(request.previousIndexFile, 'utf8')), await publisherTrust(request, publicPem), { enforceExpiry: false });
    previous = old;
    if (target.sequence <= old.sequence) throw new Error('Le numéro de publication doit dépasser celui du flux existant.');
    targets = (old.kind === 'index' ? old.targets : [old]).filter(t => t.kind !== target.kind);
  } else if (target.sequence !== 1) {
    throw new Error('Synchronisez le flux existant avant de préparer une publication ultérieure.');
  }
  targets.push(target);
  const index = { format: 1, product: target.product, platform: target.platform, kind: 'index', channel: target.channel, sequence: target.sequence, version: target.version, minAppVersion: '0.3.0', issuedAt: target.issuedAt, expiresAt: target.expiresAt, notes: target.notes, targets, pinnableVersions: request.pinnableVersions || previous?.pinnableVersions || [], ...(previous?.emergency ? { emergency: previous.emergency } : {}) };
  return signManifest(index, privatePem, request.passphrase);
}
async function execute(request) {
  switch (request.action) {
    case 'theme:default': return DEFAULT_THEME;
    case 'theme:validate': return validateTheme(request.theme);
    case 'key:create': {
      if (typeof request.passphrase !== 'string' || request.passphrase.length < 12) throw new Error('Phrase secrète : 12 caractères minimum.');
      const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
      const publicPem = publicKey.export({ type: 'spki', format: 'pem' });
      const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase: request.passphrase });
      await fs.mkdir(path.dirname(path.resolve(request.file)), { recursive: true });
      await fs.writeFile(request.file, privatePem, { flag: 'wx', mode: 0o600 });
      await fs.writeFile(`${request.file}.pub`, publicPem, { flag: 'wx' });
      return { fingerprint: fingerprint(publicPem), publicKey: publicPem, file: request.file };
    }
    case 'trust:export': {
      const key = await fs.readFile(request.publicKeyFile, 'utf8');
      const trust = await publisherTrust(request, key);
      await atomicJSON(request.file, trust); return trust;
    }
    case 'release:sync': {
      const key = await fs.readFile(request.publicKeyFile, 'utf8');
      const trust = await publisherTrust(request, key);
      const data = await fetchBounded(trust.feed, 65536, trust.downloadOrigins);
      const env = JSON.parse(data.toString('utf8'));
      const index = verifyManifest(env, trust, { enforceExpiry: false });
      await atomicJSON(request.file, env);
      return { sequence: index.sequence, version: index.version, file: request.file };
    }
    case 'release:prepare': {
      const repo = repository(request.repository);
      const functional = request.kind === 'features';
      const bytes = functional ? await createFeaturePack(request.source) : await createResourcePack(request.source);
      const assetName = functional ? 'features.dragonpack' : 'resources.dragonpack';
      const privatePem = await fs.readFile(request.keyFile, 'utf8');
      const publicPem = crypto.createPublicKey(crypto.createPrivateKey({ key: privatePem, passphrase: request.passphrase })).export({ type: 'spki', format: 'pem' });
      const tag = `v${request.version}-r${request.sequence}`;
      if (!/^v\d+\.\d+\.\d+-r[1-9]\d*$/.test(tag)) throw new Error('Version ou numéro de publication invalide.');
      const issued = new Date();
      const manifest = { format: 1, product: 'le-dragon-google-hub', platform: 'win32-x64', channel: 'stable', kind: functional ? 'features' : 'resources', ...(functional ? { hostApi: 1 } : {}), version: request.version, minAppVersion: request.minAppVersion || '0.3.0', sequence: request.sequence, issuedAt: issued.toISOString(), expiresAt: new Date(+issued + 30 * 86400000).toISOString(), notes: request.notes || '', package: { url: `https://github.com/${repo}/releases/download/${tag}/${assetName}`, size: bytes.length, sha256: sha256(bytes) } };
      const signed = await signedIndex(manifest, request, privatePem, publicPem);
      const trust = await publisherTrust(request, publicPem);
      verifyManifest(signed, trust);
      const out = path.join(path.resolve(request.output), tag);
      await fs.mkdir(out, { recursive: false }); // never silently overwrite a prepared release
      await fs.writeFile(path.join(out, assetName), bytes, { flag: 'wx' });
      await atomicJSON(path.join(out, 'stable.json'), signed);
      await atomicJSON(path.join(out, 'release.json'), { repository: repo, tag, version: manifest.version, sequence: manifest.sequence, keyId: signed.keyId });
      await atomicJSON(path.join(out, 'trust.public.json'), trust);
      return { directory: out, manifest, keyId: signed.keyId };
    }
    case 'application:prepare': {
      const repo = repository(request.repository);
      const file = path.resolve(request.packageFile);
      const stat = await fs.stat(file);
      if (!file.toLowerCase().endsWith('.zip') || stat.size < 4 || stat.size > 2 * 1024 ** 3) throw new Error('Paquet Windows ZIP invalide ou trop volumineux.');
      const bytes = await fs.readFile(file);
      if (!bytes.subarray(0, 4).equals(Buffer.from('504b0304', 'hex'))) throw new Error('Archive ZIP attendue.');
      const report = JSON.parse(await fs.readFile(request.reportFile, 'utf8'));
      const required = ['compile', 'distribution-inventory'];
      if (report.format !== 1 || report.product !== 'le-dragon-google-hub' || report.passed !== true || report.packageSha256 !== sha256(bytes) || report.packageBytes !== bytes.length || !required.every(id => report.checks?.some(c => c.id === id && c.passed === true))) throw new Error('Rapport de vérification absent, incomplet ou lié à un autre paquet.');
      const privatePem = await fs.readFile(request.keyFile, 'utf8');
      const publicPem = crypto.createPublicKey(crypto.createPrivateKey({ key: privatePem, passphrase: request.passphrase })).export({ type: 'spki', format: 'pem' });
      const tag = `v${request.version}-r${request.sequence}`;
      if (!/^v\d+\.\d+\.\d+-r[1-9]\d*$/.test(tag)) throw new Error('Version ou numéro de publication invalide.');
      const issued = new Date();
      const manifest = { format: 1, product: 'le-dragon-google-hub', platform: 'win32-x64', channel: 'stable', kind: 'application', version: request.version, minAppVersion: request.minAppVersion || '0.3.0', sequence: request.sequence, issuedAt: issued.toISOString(), expiresAt: new Date(+issued + 30 * 86400000).toISOString(), notes: request.notes || '', package: { url: `https://github.com/${repo}/releases/download/${tag}/application.zip`, size: bytes.length, sha256: sha256(bytes) } };
      const signed = await signedIndex(manifest, request, privatePem, publicPem);
      const trust = await publisherTrust(request, publicPem);
      verifyManifest(signed, trust);
      const out = path.join(path.resolve(request.output), tag);
      await fs.mkdir(out, { recursive: false });
      await fs.copyFile(file, path.join(out, 'application.zip'), require('node:fs').constants.COPYFILE_EXCL);
      await atomicJSON(path.join(out, 'stable.json'), signed);
      await atomicJSON(path.join(out, 'release.json'), { repository: repo, tag, version: manifest.version, sequence: manifest.sequence, keyId: signed.keyId });
      await atomicJSON(path.join(out, 'trust.public.json'), trust);
      // The public report omits local paths and build logs.
      await atomicJSON(path.join(out, 'verification.json'), { ...report, sourceDirectory: undefined });
      return { directory: out, manifest, keyId: signed.keyId };
    }
    case 'emergency:prepare': {
      const privatePem = await fs.readFile(request.keyFile, 'utf8');
      const publicPem = crypto.createPublicKey(crypto.createPrivateKey({ key: privatePem, passphrase: request.passphrase })).export({ type: 'spki', format: 'pem' });
      const trust = await publisherTrust(request, publicPem);
      const previous = verifyManifest(JSON.parse(await fs.readFile(request.previousIndexFile, 'utf8')), trust, { enforceExpiry: false });
      const fallback = verifyManifest(JSON.parse(await fs.readFile(request.fallbackIndexFile, 'utf8')), trust, { enforceExpiry: false });
      if (previous.kind !== 'index' || fallback.kind !== 'index' || request.sequence <= previous.sequence) throw new Error('Index de secours ou numéro de publication invalide.');
      const targets = fallback.targets;
      const issued = new Date(), expires = new Date(+issued + 30 * 86400000);
      const policy = { format: 1, product: 'le-dragon-google-hub', kind: 'emergency-recall', sequence: request.sequence, issuedAt: issued.toISOString(), expiresAt: expires.toISOString(), reason: request.reason, affected: { appVersions: request.affectedVersions || [], packageHashes: request.affectedHashes || [] }, fallback: Object.fromEntries(targets.map(t => [t.kind, t.package.sha256])) };
      if (!policy.affected.appVersions.length && !policy.affected.packageHashes.length) throw new Error('Indiquez au moins une version ou un paquet à rappeler.');
      if (targets.some(t => policy.affected.packageHashes.includes(t.package.sha256) || (t.kind === 'application' && policy.affected.appVersions.includes(t.version)))) throw new Error('Le secours choisi fait lui-même partie des versions rappelées.');
      const emergency = signPolicy(policy, await fs.readFile(request.emergencyKeyFile, 'utf8'), request.emergencyPassphrase);
      verifyPolicy(emergency, trust);
      const index = { ...previous, sequence: request.sequence, issuedAt: issued.toISOString(), expiresAt: expires.toISOString(), notes: request.reason, targets, emergency };
      const signed = signManifest(index, privatePem, request.passphrase);
      verifyManifest(signed, trust);
      const tag = `emergency-r${request.sequence}`;
      const out = path.join(path.resolve(request.output), tag);
      await fs.mkdir(out, { recursive: false });
      await atomicJSON(path.join(out, 'stable.json'), signed);
      await atomicJSON(path.join(out, 'release.json'), { repository: repository(request.repository), tag, version: index.version, sequence: index.sequence, kind: 'emergency', keyId: signed.keyId });
      await atomicJSON(path.join(out, 'trust.public.json'), trust);
      return { directory: out, manifest: index, keyId: signed.keyId };
    }
    case 'github:inspect': {
      const repo = repository(request.repository);
      const info = await api(request.token, `/repos/${repo}`);
      return { repository: info.full_name, private: info.private, permissions: info.permissions, url: info.html_url };
    }
    case 'github:draft': {
      const dir = path.resolve(request.directory);
      const release = JSON.parse(await fs.readFile(path.join(dir, 'release.json'), 'utf8'));
      const repo = repository(release.repository);
      const trust = JSON.parse(await fs.readFile(request.trustFile, 'utf8'));
      const envelope = JSON.parse(await fs.readFile(path.join(dir, 'stable.json'), 'utf8'));
      const index = verifyManifest(envelope, trust);
      if (release.kind === 'emergency') {
        if (!index.emergency || index.sequence !== release.sequence || !/^emergency-r[1-9]\d*$/.test(release.tag)) throw new Error('Release de rappel invalide.');
        const draft = await api(request.token, `/repos/${repo}/releases`, { method: 'POST', body: { tag_name: release.tag, name: `Le Dragon · rappel ${release.sequence}`, body: index.notes, draft: true, prerelease: false } });
        await api(request.token, `https://uploads.github.com/repos/${repo}/releases/${draft.id}/assets?name=stable.json`, { method: 'POST', body: Buffer.from(JSON.stringify(envelope)), upload: true });
        await atomicJSON(path.join(dir, 'github-draft.json'), { repository: repo, id: draft.id, tag: release.tag, kind: 'emergency', envelopeHash: sha256(Buffer.from(JSON.stringify(envelope))) });
        return { url: draft.html_url, id: draft.id, status: 'draft' };
      }
      const manifest = index.kind === 'index' ? index.targets.find(t => t.sequence === release.sequence) : index;
      if (!manifest) throw new Error('Publication absente de l’index.');
      const assetName = manifest.kind === 'resources' ? 'resources.dragonpack' : manifest.kind === 'features' ? 'features.dragonpack' : 'application.zip';
      const pack = await fs.readFile(path.join(dir, assetName));
      if (sha256(pack) !== manifest.package.sha256 || pack.length !== manifest.package.size || manifest.sequence !== release.sequence || manifest.version !== release.version || manifest.package.url !== `https://github.com/${repo}/releases/download/${release.tag}/${assetName}`) throw new Error('Publication locale altérée ou destinée à un autre dépôt.');
      const draft = await api(request.token, `/repos/${repo}/releases`, { method: 'POST', body: { tag_name: release.tag, name: `Le Dragon · ${release.version} · ${manifest.kind} ${release.sequence}`, body: manifest.notes, draft: true, prerelease: false } });
      // If upload fails, leave a visible draft for inspection, never publish a partial release.
      for (const [name, bytes] of [[assetName, pack], ['stable.json', Buffer.from(JSON.stringify(envelope))]]) {
        await api(request.token, `https://uploads.github.com/repos/${repo}/releases/${draft.id}/assets?name=${name}`, { method: 'POST', body: bytes, upload: true });
      }
      await atomicJSON(path.join(dir, 'github-draft.json'), { repository: repo, id: draft.id, tag: release.tag, envelopeHash: sha256(Buffer.from(JSON.stringify(envelope))) });
      return { url: draft.html_url, id: draft.id, status: 'draft' };
    }
    case 'github:publish': {
      const dir = path.resolve(request.directory);
      const draft = JSON.parse(await fs.readFile(path.join(dir, 'github-draft.json'), 'utf8'));
      const repo = repository(draft.repository);
      if (!Number.isSafeInteger(draft.id) || draft.id < 1) throw new Error('Brouillon invalide.');
      const envelopeBytes = await fs.readFile(path.join(dir, 'stable.json'));
      const env = JSON.parse(envelopeBytes);
      const trust = JSON.parse(await fs.readFile(request.trustFile, 'utf8'));
      const index = verifyManifest(env, trust);
      const manifest = draft.kind === 'emergency' ? index : index.kind === 'index' ? index.targets.find(t => t.sequence === index.sequence) : index;
      if (!manifest) throw new Error('Publication absente de l’index.');
      if (sha256(Buffer.from(JSON.stringify(env))) !== draft.envelopeHash) throw new Error('Le manifeste a changé depuis la création du brouillon.');
      const remote = await api(request.token, `/repos/${repo}/releases/${draft.id}`);
      if (draft.kind === 'emergency') {
        if (!manifest.emergency || !remote.draft || remote.tag_name !== draft.tag || !remote.assets?.some(a => a.name === 'stable.json' && a.state === 'uploaded')) throw new Error('Brouillon de rappel incomplet.');
        const result = await api(request.token, `/repos/${repo}/releases/${draft.id}`, { method: 'PATCH', body: { draft: false, make_latest: 'true' } });
        return { url: result.html_url, status: 'published' };
      }
      const assetName = manifest.kind === 'resources' ? 'resources.dragonpack' : manifest.kind === 'features' ? 'features.dragonpack' : 'application.zip';
      if (!remote.draft || remote.tag_name !== draft.tag || manifest.package.url !== `https://github.com/${repo}/releases/download/${draft.tag}/${assetName}`) throw new Error('Brouillon GitHub inattendu.');
      const required = [assetName, 'stable.json'];
      if (!required.every(name => remote.assets?.some(a => a.name === name && a.state === 'uploaded'))) throw new Error('Les fichiers du brouillon sont incomplets.');
      const result = await api(request.token, `/repos/${repo}/releases/${draft.id}`, { method: 'PATCH', body: { draft: false, make_latest: 'true' } });
      return { url: result.html_url, status: 'published' };
    }
    default: throw new Error('Opération inconnue.');
  }
}
if (require.main === module) {
  let data = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', chunk => { data += chunk; if (data.length > 256000) process.exit(1); });
  process.stdin.on('end', async () => {
    try { process.stdout.write(JSON.stringify({ ok: true, result: await execute(JSON.parse(data)) })); }
    catch (error) { process.stdout.write(JSON.stringify({ ok: false, error: error.message })); process.exitCode = 1; }
  });
}
module.exports = { execute, trustFor };
