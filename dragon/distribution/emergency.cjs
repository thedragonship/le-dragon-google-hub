const crypto = require('node:crypto');
const HASH = /^[a-f0-9]{64}$/;
const VERSION = /^\d{1,5}\.\d{1,5}\.\d{1,5}$/;
function validatePolicy(p, now = Date.now(), enforceExpiry = true) {
  if (!p || p.format !== 1 || p.product !== 'le-dragon-google-hub' || p.kind !== 'emergency-recall' || !Number.isSafeInteger(p.sequence) || p.sequence < 1 || typeof p.reason !== 'string' || !p.reason.trim() || p.reason.length > 2000) throw new Error('Ordre de rappel invalide.');
  const issued = Date.parse(p.issuedAt), expires = Date.parse(p.expiresAt);
  if (!Number.isFinite(issued) || !Number.isFinite(expires) || issued > now + 300000 || expires <= issued || expires - issued > 31 * 86400000 || (enforceExpiry && expires <= now)) throw new Error('Ordre de rappel expiré ou horodatage invalide.');
  if (!p.affected || !Array.isArray(p.affected.appVersions) || !Array.isArray(p.affected.packageHashes) || p.affected.appVersions.length > 100 || p.affected.packageHashes.length > 200 || p.affected.appVersions.some(v => typeof v !== 'string' || !VERSION.test(v)) || p.affected.packageHashes.some(v => typeof v !== 'string' || !HASH.test(v))) throw new Error('Versions rappelées invalides.');
  if (!p.fallback || !['application', 'resources', 'features'].every(k => p.fallback[k] === undefined || HASH.test(p.fallback[k]))) throw new Error('Paquets de secours invalides.');
  return p;
}
function signPolicy(policy, privatePem, passphrase) {
  validatePolicy(policy);
  if (typeof passphrase !== 'string' || passphrase.length < 12) throw new Error('Phrase secrète : 12 caractères minimum.');
  const key = crypto.createPrivateKey({ key: privatePem, passphrase });
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('Clé Ed25519 requise.');
  const keyId = crypto.createHash('sha256').update(crypto.createPublicKey(key).export({ type: 'spki', format: 'der' })).digest('hex');
  const payload = Buffer.from(JSON.stringify(policy));
  return { format: 1, keyId, payload: payload.toString('base64'), signature: crypto.sign(null, payload, key).toString('base64') };
}
function verifyPolicy(envelope, trust, options = {}) {
  if (envelope?.format !== 1 || !HASH.test(envelope.keyId) || typeof trust.emergencyKeys?.[envelope.keyId] !== 'string') throw new Error('Signataire de rappel non autorisé.');
  const key = crypto.createPublicKey(trust.emergencyKeys[envelope.keyId]);
  const keyId = crypto.createHash('sha256').update(key.export({ type: 'spki', format: 'der' })).digest('hex');
  if (key.asymmetricKeyType !== 'ed25519' || keyId !== envelope.keyId || typeof envelope.payload !== 'string' || envelope.payload.length > 64000 || typeof envelope.signature !== 'string') throw new Error('Signature de rappel invalide.');
  const bytes = Buffer.from(envelope.payload, 'base64');
  const signature = Buffer.from(envelope.signature, 'base64');
  if (signature.length !== 64 || !crypto.verify(null, bytes, key, signature)) throw new Error('Signature de rappel invalide.');
  return validatePolicy(JSON.parse(bytes.toString('utf8')), options.now, options.enforceExpiry);
}
module.exports = { validatePolicy, signPolicy, verifyPolicy };
