// The signature trust anchor is shipped with the application, never downloaded from the feed.
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { validateTheme } = require('./themes.cjs');
const { validateContent } = require('./content.cjs');
const { verifyPolicy } = require('./emergency.cjs');
const { RateGate } = require('./network-policy.cjs');
const MAX_PACK = 64 * 1024 * 1024;
const MAX_MANIFEST = 64 * 1024;
const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const fingerprint = key => sha256(crypto.createPublicKey(key).export({ type: 'spki', format: 'der' }));
function decode64(raw, max) {
  if (typeof raw !== 'string' || raw.length > Math.ceil(max / 3) * 4 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(raw)) throw new Error('Encodage invalide.');
  const data = Buffer.from(raw, 'base64');
  if (data.length > max) throw new Error('Données trop volumineuses.');
  return data;
}
function version(raw) {
  if (typeof raw !== 'string' || !/^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(raw)) throw new Error('Version attendue : majeur.mineur.correctif.');
  return raw.split('.').map(Number);
}
function compareVersions(a, b) {
  const av = version(a), bv = version(b);
  for (let i = 0; i < 3; i++) if (av[i] !== bv[i]) return av[i] > bv[i] ? 1 : -1;
  return 0;
}
function httpsURL(raw) {
  const url = new URL(raw);
  if (url.protocol !== 'https:' || url.username || url.password || url.hash) throw new Error('Adresse HTTPS publique sans identifiants requise.');
  return url;
}
function checkManifest(m, now = Date.now(), enforceExpiry = true) {
  if (!m || m.format !== 1 || m.product !== 'le-dragon-google-hub' || m.platform !== 'win32-x64' || !['stable', 'preview'].includes(m.channel) || !['resources', 'features', 'application', 'index'].includes(m.kind)) throw new Error('Cette publication ne correspond pas à ce produit.');
  if (m.kind === 'features' && (!Number.isSafeInteger(m.hostApi) || m.hostApi < 1)) throw new Error('Version de l’API hôte requise pour une interface fonctionnelle.');
  version(m.version); version(m.minAppVersion);
  if (!Number.isSafeInteger(m.sequence) || m.sequence < 1) throw new Error('Numéro de publication invalide.');
  const issued = Date.parse(m.issuedAt), expires = Date.parse(m.expiresAt);
  if (!Number.isFinite(issued) || !Number.isFinite(expires) || issued > now + 300000 || expires <= issued || expires - issued > 31 * 86400000 || (enforceExpiry && expires <= now)) throw new Error('Publication expirée ou horodatage invalide.');
  if (m.kind === 'index') {
    if (!Array.isArray(m.pinnableVersions || []) || (m.pinnableVersions || []).length > 100) throw new Error('Liste de versions stables invalide.');
    for (const value of m.pinnableVersions || []) version(value);
    if (!Array.isArray(m.targets) || !m.targets.length || m.targets.length > 3) throw new Error('Index de distribution invalide.');
    const kinds = new Set();
    for (const target of m.targets) {
      if (!['resources', 'features', 'application'].includes(target.kind) || kinds.has(target.kind) || target.channel !== m.channel || target.sequence > m.sequence) throw new Error('Cible de distribution invalide.');
      checkManifest(target, now, false); kinds.add(target.kind);
    }
    return m;
  }
  if (!m.package || !Number.isSafeInteger(m.package.size) || m.package.size < 1 || m.package.size > (m.kind === 'application' ? 2 * 1024 ** 3 : MAX_PACK) || !/^[a-f0-9]{64}$/.test(m.package.sha256)) throw new Error('Description de paquet invalide.');
  httpsURL(m.package.url);
  if (typeof m.notes !== 'string' || m.notes.length > 4000) throw new Error('Notes de version invalides.');
  return m;
}
function signManifest(manifest, encryptedPrivateKey, passphrase) {
  checkManifest(manifest);
  if (typeof passphrase !== 'string' || passphrase.length < 12) throw new Error('Phrase secrète : 12 caractères minimum.');
  const key = crypto.createPrivateKey({ key: encryptedPrivateKey, passphrase });
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('Clé Ed25519 requise.');
  const payload = Buffer.from(JSON.stringify(manifest));
  return { format: 1, keyId: fingerprint(key), payload: payload.toString('base64'), signature: crypto.sign(null, payload, key).toString('base64') };
}
function verifyManifest(envelope, trust, { now = Date.now(), enforceExpiry = true } = {}) {
  if (!trust || trust.format !== 1 || !trust.keys || envelope?.format !== 1 || !/^[a-f0-9]{64}$/.test(envelope.keyId)) throw new Error('Racine de confiance ou signature absente.');
  const pem = trust.keys[envelope.keyId];
  if (typeof pem !== 'string') throw new Error('Signataire non autorisé.');
  const key = crypto.createPublicKey(pem);
  if (key.asymmetricKeyType !== 'ed25519' || sha256(key.export({ type: 'spki', format: 'der' })) !== envelope.keyId) throw new Error('Clé publique invalide.');
  const bytes = decode64(envelope.payload, MAX_MANIFEST), sig = decode64(envelope.signature, 64);
  if (sig.length !== 64 || !crypto.verify(null, bytes, key, sig)) throw new Error('Signature de mise à jour invalide.');
  const manifest = checkManifest(JSON.parse(bytes.toString('utf8')), now, enforceExpiry);
  if (manifest.channel !== trust.channel) throw new Error('Canal de distribution incorrect.');
  for (const target of manifest.kind === 'index' ? manifest.targets : [manifest]) {
    const origin = httpsURL(target.package.url).origin;
    if (!Array.isArray(trust.downloadOrigins) || !trust.downloadOrigins.includes(origin)) throw new Error('Serveur de paquet non autorisé.');
  }
  // A fresh signed index can reaffirm an older recall; the recall itself remains sticky.
  if (manifest.emergency) verifyPolicy(manifest.emergency, trust, { now, enforceExpiry: false });
  return manifest;
}
function validateResourcePack(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length > MAX_PACK) throw new Error('Paquet trop volumineux.');
  const pack = JSON.parse(bytes.toString('utf8'));
  if (pack.format !== 1 || pack.kind !== 'dragon-resources' || !Array.isArray(pack.files) || !pack.files.length || pack.files.length > 200) throw new Error('Paquet de ressources invalide.');
  const names = new Set(); let size = 0;
  const files = pack.files.map(file => {
    if (typeof file.path !== 'string' || !/^(themes\/[a-z][a-z0-9-]{2,63}\.dragon-theme\.json|catalogs\/[a-z][a-z0-9-]{2,63}\.dragon-catalog\.json|layouts\/[a-z][a-z0-9-]{2,63}\.dragon-layout\.json|assets\/[a-z][a-z0-9-]{2,63}\.(png|webp))$/.test(file.path) || names.has(file.path.toLowerCase())) throw new Error('Chemin de ressource interdit ou dupliqué.');
    names.add(file.path.toLowerCase());
    const content = decode64(file.data, 2 * 1024 * 1024);
    size += content.length;
    if (size > 32 * 1024 * 1024) throw new Error('Taille totale de ressources dépassée.');
    if (file.path.endsWith('.json')) {
      validateContent(file.path, content);
    } else if (file.path.endsWith('.png')) {
      if (!content.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) throw new Error('Image PNG invalide.');
    } else if (content.toString('ascii', 0, 4) !== 'RIFF' || content.toString('ascii', 8, 12) !== 'WEBP') throw new Error('Image WebP invalide.');
    return { path: file.path, content };
  });
  return files;
}
async function createResourcePack(directory) {
  const files = [];
  for (const section of ['themes', 'catalogs', 'layouts', 'assets']) {
    let entries;
    try { entries = await fs.readdir(path.join(directory, section), { withFileTypes: true }); } catch (e) { if (e.code === 'ENOENT') continue; throw e; }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isFile() || entry.isSymbolicLink()) throw new Error('Seuls des fichiers de ressources directs sont acceptés.');
      const stat = await fs.stat(path.join(directory, section, entry.name));
      if (stat.size > 2 * 1024 * 1024) throw new Error('Ressource trop volumineuse.');
      files.push({ path: `${section}/${entry.name}`, data: (await fs.readFile(path.join(directory, section, entry.name))).toString('base64') });
    }
  }
  const bytes = Buffer.from(JSON.stringify({ format: 1, kind: 'dragon-resources', files }));
  validateResourcePack(bytes); return bytes;
}
function validateFeaturePack(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length > MAX_PACK) throw new Error('Paquet fonctionnel trop volumineux.');
  const pack = JSON.parse(bytes.toString('utf8'));
  if (pack.format !== 1 || pack.kind !== 'dragon-features' || !Array.isArray(pack.files) || !pack.files.length || pack.files.length > 500) throw new Error('Paquet fonctionnel invalide.');
  const names = new Set(); let total = 0;
  const files = pack.files.map(file => {
    if (typeof file.path !== 'string' || !/^ui\/[a-zA-Z0-9_./-]+\.(html|css|js|json|png|webp|svg|woff2)$/.test(file.path) || file.path.split('/').some(p => p.startsWith('.') || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p)) || names.has(file.path.toLowerCase())) throw new Error('Chemin de module interdit ou dupliqué.');
    names.add(file.path.toLowerCase());
    const content = decode64(file.data, 4 * 1024 * 1024); total += content.length;
    if (total > 32 * 1024 * 1024) throw new Error('Modules trop volumineux.');
    return { path: file.path, content };
  });
  if (!names.has('ui/index.html')) throw new Error('Point d’entrée ui/index.html absent.');
  return files;
}
async function createFeaturePack(directory) {
  const files = [];
  async function walk(relative) {
    for (const entry of await fs.readdir(path.join(directory, relative), { withFileTypes: true })) {
      if (entry.isSymbolicLink()) throw new Error('Lien interdit dans les modules.');
      const file = `${relative}/${entry.name}`;
      if (entry.isDirectory()) await walk(file);
      else if (entry.isFile()) {
        if ((await fs.stat(path.join(directory, file))).size > 4 * 1024 * 1024) throw new Error('Module trop volumineux.');
        files.push({ path: file, data: (await fs.readFile(path.join(directory, file))).toString('base64') });
      } else throw new Error('Fichier de module invalide.');
    }
  }
  await walk('ui');
  const bytes = Buffer.from(JSON.stringify({ format: 1, kind: 'dragon-features', files }));
  validateFeaturePack(bytes); return bytes;
}
async function atomicJSON(file, data) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${crypto.randomUUID()}.tmp`;
  try { await fs.writeFile(temp, JSON.stringify(data, null, 2), { flag: 'wx' }); await fs.rename(temp, file); }
  finally { await fs.rm(temp, { force: true }); }
}
async function readJSON(file, fallback) {
  try { return JSON.parse(await fs.readFile(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return fallback; throw e; }
}
async function fetchBounded(url, limit, allowedOrigins, fetcher = fetch) {
  let target = httpsURL(url);
  const timer = AbortSignal.timeout(120000);
  for (let redirects = 0; redirects <= 4; redirects++) {
    if (!allowedOrigins.includes(target.origin)) throw new Error('Redirection vers un serveur non autorisé.');
    const response = await fetcher(target.href, { redirect: 'manual', signal: timer });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      await response.body?.cancel();
      target = httpsURL(new URL(response.headers.get('location'), target).href); continue;
    }
    if (!response.ok || !response.body) throw new Error(`Téléchargement indisponible (${response.status}).`);
    if (Number(response.headers.get('content-length')) > limit) { await response.body.cancel(); throw new Error('Téléchargement trop volumineux.'); }
    const reader = response.body.getReader(); const chunks = []; let size = 0;
    try {
      while (true) { const { done, value } = await reader.read(); if (done) break; size += value.length; if (size > limit) throw new Error('Téléchargement trop volumineux.'); chunks.push(Buffer.from(value)); }
    } finally { await reader.cancel().catch(() => {}); }
    return Buffer.concat(chunks);
  }
  throw new Error('Trop de redirections.');
}
class UpdateClient {
  constructor({ directory, trust, appVersion, fetcher = fetch, gate, gateFactory = (dir, options) => new RateGate(dir, options) }) {
    this.directory = path.resolve(directory); this.trust = trust; this.appVersion = appVersion; this.fetcher = fetcher;
    this.busy = false;
    this.gateFactory = gateFactory;
    this.gate = gate || gateFactory(this.directory);
  }
  async check() {
    if (this.busy) throw new Error('Vérification déjà en cours.');
    this.busy = true;
    let finish; let success = false;
    try {
      finish = await this.gate.begin();
      const feed = httpsURL(this.trust.feed);
      const bytes = await fetchBounded(feed.href, MAX_MANIFEST, [feed.origin, ...this.trust.downloadOrigins], this.fetcher);
      const envelope = JSON.parse(bytes.toString('utf8'));
      const m = verifyManifest(envelope, this.trust);
      const digest = sha256(Buffer.from(envelope.payload, 'base64'));
      const stateFile = path.join(this.directory, 'seen.json');
      const seen = await readJSON(stateFile, { sequence: 0, digest: '' });
      if (m.sequence < seen.sequence || (m.sequence === seen.sequence && seen.digest !== digest)) throw new Error('Ancienne publication ou réutilisation du numéro de version refusée.');
      await atomicJSON(stateFile, { sequence: m.sequence, digest });
      if (m.emergency) await this.rememberEmergency(m.emergency);
      const emergency = await this.emergencyPolicy();
      const updates = []; let application = null;
      for (const target of m.kind === 'index' ? m.targets : [m]) {
        const forced = target.kind === 'application' ? emergency?.affected.appVersions.includes(this.appVersion) : emergency?.affected.packageHashes.includes(await this.installedHash(target.kind));
        if (target.kind === 'application') {
          if (forced && emergency.fallback.application !== target.package.sha256) throw new Error('Version complète de secours non autorisée par l’ordre de rappel.');
          if (compareVersions(this.appVersion, target.version) < 0 || forced) application = { ...target, mandatory: Boolean(forced) };
          continue;
        }
        if (compareVersions(this.appVersion, target.minAppVersion) < 0 || (target.kind === 'features' && target.hostApi !== this.trust.hostApi)) { application ||= target; continue; }
        const current = await readJSON(path.join(this.directory, target.kind === 'features' ? 'features.json' : 'current.json'), null);
        const targetDigest = sha256(Buffer.from(JSON.stringify(target)));
        if (current?.targetDigest !== targetDigest) {
          if (emergency?.affected.packageHashes.includes(target.package.sha256)) continue;
          if (forced && emergency.fallback[target.kind] !== target.package.sha256) throw new Error('Le paquet de secours doit être explicitement autorisé par l’ordre de rappel.');
          updates.push({ kind: target.kind, version: target.version, mandatory: Boolean(forced) });
        }
      }
      success = true;
      if (updates.length) return { status: 'available', updates, manifest: m, envelope, application };
      if (application) return { status: 'application-required', manifest: application, envelope };
      return { status: 'current', manifest: m };
    } finally { this.busy = false; if (finish) await finish(success); }
  }
  async installResources(envelope, targetKind) {
    const prepared = await this.stageResources(envelope, targetKind);
    return this.activatePrepared(prepared.kind);
  }
  async stageResources(envelope, targetKind) {
    if (this.busy) throw new Error('Installation déjà en cours.');
    this.busy = true;
    let stage; let finish; let success = false;
    try {
      const index = verifyManifest(envelope, this.trust);
      const m = index.kind === 'index' ? index.targets.find(t => t.kind === targetKind) : index;
      if (!m) throw new Error('Cible de mise à jour absente de l’index signé.');
      if (!['resources', 'features'].includes(m.kind) || compareVersions(this.appVersion, m.minAppVersion) < 0 || (m.kind === 'features' && m.hostApi !== this.trust.hostApi)) throw new Error('Une mise à niveau du programme est requise.');
      const digest = sha256(Buffer.from(envelope.payload, 'base64'));
      const seen = await readJSON(path.join(this.directory, 'seen.json'), { sequence: 0, digest: '' });
      if (index.sequence < seen.sequence || (index.sequence === seen.sequence && seen.digest !== digest)) throw new Error('Retour à une ancienne publication refusé.');
      // Persist the high-water mark even when the caller bypasses check().
      await atomicJSON(path.join(this.directory, 'seen.json'), { sequence: index.sequence, digest });
      const pending = await readJSON(path.join(this.directory, 'pending.json'), {});
      if (pending[m.kind]?.digest === digest) {
        await this.verifyInstalled(pending[m.kind], m.kind);
        return { status: 'downloaded', kind: m.kind, version: m.version };
      }
      if (pending[m.kind]?.packageHash === m.package.sha256) {
        const receipt = pending[m.kind];
        await this.verifyInstalled(receipt, m.kind);
        await atomicJSON(path.join(this.directory, receipt.directory, 'manifest.json'), envelope);
        pending[m.kind] = { ...receipt, sequence: m.sequence, indexSequence: index.sequence, version: m.version, digest, targetDigest: sha256(Buffer.from(JSON.stringify(m))) };
        await atomicJSON(path.join(this.directory, 'pending.json'), pending);
        return { status: 'downloaded', kind: m.kind, version: m.version };
      }
      finish = await this.gateFactory(this.directory, { name: 'pack-' + m.package.sha256 }).begin();
      const bytes = await fetchBounded(m.package.url, m.package.size, this.trust.downloadOrigins, this.fetcher);
      if (bytes.length !== m.package.size || sha256(bytes) !== m.package.sha256) throw new Error('Intégrité du paquet invalide.');
      const files = m.kind === 'features' ? validateFeaturePack(bytes) : validateResourcePack(bytes);
      stage = path.join(this.directory, `staging-${crypto.randomUUID()}`);
      await fs.mkdir(stage, { recursive: true });
      for (const file of files) {
        const target = path.join(stage, file.path);
        await fs.mkdir(path.dirname(target), { recursive: true });
        await fs.writeFile(target, file.content, { flag: 'wx' });
      }
      await fs.writeFile(path.join(stage, 'package.dragonpack'), bytes, { flag: 'wx' });
      await fs.writeFile(path.join(stage, 'manifest.json'), JSON.stringify(envelope), { flag: 'wx' });
      const destination = path.join(this.directory, `resources-${m.sequence}-${crypto.randomUUID()}`);
      await fs.rename(stage, destination); stage = null;
      const policy = await this.emergencyPolicy();
      if (policy?.affected.packageHashes.includes(m.package.sha256)) throw new Error('Ce paquet fait l’objet d’un rappel de sécurité.');
      pending[m.kind] = { sequence: m.sequence, indexSequence: index.sequence, kind: m.kind, version: m.version, digest, targetDigest: sha256(Buffer.from(JSON.stringify(m))), packageHash: m.package.sha256, directory: path.basename(destination) };
      await atomicJSON(path.join(this.directory, 'pending.json'), pending);
      success = true;
      return { status: 'downloaded', kind: m.kind, version: m.version };
    } finally { this.busy = false; if (stage) await fs.rm(stage, { recursive: true, force: true }); if (finish) await finish(success); }
  }
  async pendingUpdates() {
    const pending = await readJSON(path.join(this.directory, 'pending.json'), {});
    return Object.entries(pending).map(([kind, receipt]) => ({ kind, version: receipt.version, status: 'downloaded' }));
  }
  async activatePrepared(kind) {
    if (!['resources', 'features'].includes(kind)) throw new Error('Type de mise à jour invalide.');
    const pendingFile = path.join(this.directory, 'pending.json');
    const pending = await readJSON(pendingFile, {}), receipt = pending[kind];
    if (!receipt) throw new Error('Aucune mise à jour téléchargée pour ce type.');
    const { m } = await this.verifyInstalled(receipt, kind);
    const seen = await readJSON(path.join(this.directory, 'seen.json'), { sequence: 0 });
    if (receipt.indexSequence < seen.sequence) throw new Error('Un index plus récent a été reçu. Vérifiez les mises à jour avant d’installer ce paquet.');
    const currentFile = path.join(this.directory, kind === 'features' ? 'features.json' : 'current.json');
    const previous = await readJSON(currentFile, null);
    await atomicJSON(currentFile, { ...receipt, previous: previous ? { ...previous, previous: null } : null });
    delete pending[kind]; await atomicJSON(pendingFile, pending);
    return { status: 'installed', kind, version: m.version, restartRequired: kind === 'features' };
  }
  async activeResources() {
    const emergency = await this.emergencyPolicy();
    if (emergency?.affected.appVersions.includes(this.appVersion)) throw new Error('Version de l’application rappelée. Lancement bloqué : ' + emergency.reason);
    const resources = await this.activeBundle('current.json', 'resources');
    const features = await this.activeBundle('features.json', 'features');
    return [...resources, ...features];
  }
  async activeBundle(pointer, kind) {
    let current = await readJSON(path.join(this.directory, pointer), null);
    if (!current) return [];
    const policy = await this.emergencyPolicy();
    let recovered = false;
    if (policy?.affected.packageHashes.includes(current.packageHash)) {
      if (!current.previous || policy.affected.packageHashes.includes(current.previous.packageHash) || (policy.fallback[kind] && policy.fallback[kind] !== current.previous.packageHash)) throw new Error('Paquet rappelé ; aucune version de secours autorisée n’est disponible. ' + policy.reason);
      current = current.previous; recovered = true;
    }
    const { files } = await this.verifyInstalled(current, kind);
    if (recovered) await atomicJSON(path.join(this.directory, pointer), current);
    return files;
  }
  async verifyInstalled(current, kind) {
    if (!/^resources-\d+-[a-f0-9-]{36}$/.test(current.directory)) throw new Error('Répertoire de ressources invalide.');
    const dir = path.join(this.directory, current.directory);
    const env = await readJSON(path.join(dir, 'manifest.json'));
    const index = verifyManifest(env, this.trust, { enforceExpiry: false });
    const m = index.kind === 'index' ? index.targets.find(t => t.kind === kind) : index;
    if (!m) throw new Error('Cible installée absente de l’index.');
    if (m.kind !== kind || compareVersions(this.appVersion, m.minAppVersion) < 0) throw new Error('Type ou compatibilité de paquet installé invalide.');
    const bytes = await fs.readFile(path.join(dir, 'package.dragonpack'));
    if (bytes.length !== m.package.size || sha256(bytes) !== m.package.sha256 || sha256(Buffer.from(env.payload, 'base64')) !== current.digest) throw new Error('Ressources installées altérées.');
    const policy = await this.emergencyPolicy();
    if (policy?.affected.packageHashes.includes(m.package.sha256)) throw new Error('Paquet installé rappelé.');
    // Consume the verified in-memory pack, not the extracted files, which could have changed.
      if (m.kind === 'features' && m.hostApi !== this.trust.hostApi) throw new Error('Modules incompatibles avec cet hôte.');
    const files = m.kind === 'features' ? validateFeaturePack(bytes) : validateResourcePack(bytes);
    return { files, m };
  }
  async installedHash(kind) {
    if (kind === 'application') return null;
    return (await readJSON(path.join(this.directory, kind === 'features' ? 'features.json' : 'current.json'), null))?.packageHash || null;
  }
  async emergencyPolicy() {
    const saved = await readJSON(path.join(this.directory, 'emergency.json'), null);
    // A received recall never disappears merely because its download metadata has expired.
    return saved ? verifyPolicy(saved, this.trust, { enforceExpiry: false }) : null;
  }
  async rememberEmergency(envelope) {
    const policy = verifyPolicy(envelope, this.trust, { enforceExpiry: false });
    const saved = await readJSON(path.join(this.directory, 'emergency.json'), null);
    if (saved) {
      const old = verifyPolicy(saved, this.trust, { enforceExpiry: false });
      if (policy.sequence < old.sequence || (policy.sequence === old.sequence && envelope.payload !== saved.payload)) throw new Error('Ancien ordre de rappel ou réutilisation de son numéro refusé.');
    }
    await atomicJSON(path.join(this.directory, 'emergency.json'), envelope);
  }
}
module.exports = { MAX_PACK, sha256, fingerprint, compareVersions, checkManifest, signManifest, verifyManifest, validateResourcePack, createResourcePack, validateFeaturePack, createFeaturePack, atomicJSON, fetchBounded, UpdateClient };
