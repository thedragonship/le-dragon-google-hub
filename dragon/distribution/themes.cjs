const HEX = /^#[0-9a-f]{6}$/i;
const COLORS = ['background', 'surface', 'raised', 'text', 'muted', 'border', 'accent', 'success', 'warning', 'danger'];
const METRICS = { fontSize: [16, 24], controlHeight: [44, 64], tabHeight: [48, 72], siteIconSize: [28, 48], radius: [4, 24] };
const DEFAULT_THEME = {
  format: 1, id: 'dragon-dark', name: 'Dragon · Nuit',
  colors: { background: '#101318', surface: '#191e27', raised: '#252d3a', text: '#f2f4fa', muted: '#a5b0c4', border: '#384253', accent: '#ee5269', success: '#8acaae', warning: '#edc479', danger: '#ff7f91' },
  metrics: { fontSize: 18, controlHeight: 48, tabHeight: 54, siteIconSize: 36, radius: 14 },
};
function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === keys.length && keys.every(k => Object.hasOwn(value, k));
}
function validateTheme(theme) {
  if (!exactKeys(theme, ['format', 'id', 'name', 'colors', 'metrics']) || theme.format !== 1 || !/^[a-z][a-z0-9-]{2,63}$/.test(theme.id) || typeof theme.name !== 'string' || !theme.name.trim() || theme.name.length > 80) throw new Error('Format de thème invalide.');
  if (!exactKeys(theme.colors, COLORS) || COLORS.some(k => typeof theme.colors[k] !== 'string' || !HEX.test(theme.colors[k]))) throw new Error('Les couleurs doivent être des valeurs hexadécimales.');
  if (!exactKeys(theme.metrics, Object.keys(METRICS)) || Object.entries(METRICS).some(([k, [min, max]]) => !Number.isInteger(theme.metrics[k]) || theme.metrics[k] < min || theme.metrics[k] > max)) throw new Error('Dimensions de thème hors limites de lisibilité.');
  const luminance = hex => {
    const rgb = hex.slice(1).match(/../g).map(v => parseInt(v, 16) / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
    return rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722;
  };
  const contrast = (a, b) => { const x = luminance(a), y = luminance(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
  for (const bg of ['background', 'surface', 'raised']) {
    if (contrast(theme.colors.text, theme.colors[bg]) < 4.5 || contrast(theme.colors.muted, theme.colors[bg]) < 3) throw new Error('Contraste insuffisant pour une lecture confortable.');
  }
  return JSON.parse(JSON.stringify(theme));
}
module.exports = { DEFAULT_THEME, validateTheme };
