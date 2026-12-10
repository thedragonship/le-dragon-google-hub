const { validateTheme } = require('./themes.cjs');
function text(value, max = 200) { return typeof value === 'string' && value.length > 0 && value.length <= max; }
function id(value) { return typeof value === 'string' && /^[a-z][a-z0-9-]{2,63}$/.test(value); }
function https(raw) { try { const u = new URL(raw); return u.protocol === 'https:' && !u.username && !u.password; } catch { return false; } }
function validateCatalog(value) {
  if (!value || value.format !== 1 || !id(value.id) || !Array.isArray(value.apps) || value.apps.length > 100) throw new Error('Catalogue invalide.');
  const ids = new Set();
  for (const app of value.apps) {
    if (!id(app.id) || ids.has(app.id) || !text(app.name, 80) || !text(app.description, 200) || !text(app.category, 40) || !https(app.url) || typeof app.requiresSignIn !== 'boolean' || !/^#[a-f0-9]{6}$/i.test(app.color)) throw new Error('Service de catalogue invalide.');
    if (Object.keys(app).some(k => !['id', 'name', 'description', 'category', 'url', 'requiresSignIn', 'color', 'native'].includes(k))) throw new Error('Le catalogue ne peut pas ajouter de code ni de commande.');
    // Installer/executable commands stay in the host allowlist, never in a remote catalog.
    if (app.native !== undefined && !['antigravity', 'geminiDesktop', 'googleDriveDesktop', 'chrome'].includes(app.native)) throw new Error('Application native non prise en charge par cet hôte.');
    ids.add(app.id);
  }
  return value;
}
function validateLayout(value) {
  if (!value || value.format !== 1 || !id(value.id) || !text(value.title, 100) || !Array.isArray(value.sections) || !value.sections.length || value.sections.length > 20 || Object.keys(value).some(k => !['format', 'id', 'title', 'sections'].includes(k))) throw new Error('Disposition invalide.');
  const ids = new Set();
  for (const section of value.sections) {
    if (!id(section.id) || ids.has(section.id) || !['prompt', 'apps', 'workspaces', 'text'].includes(section.type) || !text(section.title, 100) || Object.keys(section).some(k => !['id', 'type', 'title', 'text', 'appIds', 'columns'].includes(k))) throw new Error('Bloc de disposition invalide.');
    if (section.text !== undefined && !text(section.text, 1000)) throw new Error('Texte invalide.');
    if (section.appIds !== undefined && (!Array.isArray(section.appIds) || section.appIds.length > 100 || section.appIds.some(v => !id(v)))) throw new Error('Références de services invalides.');
    if (section.columns !== undefined && (!Number.isInteger(section.columns) || section.columns < 1 || section.columns > 6)) throw new Error('Nombre de colonnes invalide.');
    ids.add(section.id);
  }
  return value;
}
function validateContent(file, bytes) {
  const value = JSON.parse(bytes.toString('utf8'));
  const check = file.startsWith('themes/') ? validateTheme : file.startsWith('catalogs/') ? validateCatalog : validateLayout;
  check(value);
  const suffix = file.startsWith('themes/') ? 'theme' : file.startsWith('catalogs/') ? 'catalog' : 'layout';
  if (file !== `${file.split('/')[0]}/${value.id}.dragon-${suffix}.json`) throw new Error('Identifiant et nom du contenu différents.');
  return value;
}
module.exports = { validateCatalog, validateLayout, validateContent };
