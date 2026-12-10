// Shared by all Hub windows/processes; the dashboard cannot reset these limits.
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
class RateGate {
  constructor(directory, { now = Date.now, minimumMs = 60000, maximumMs = 3600000, name = 'feed' } = {}) {
    if (!/^[a-z0-9-]{1,90}$/.test(name)) throw new Error('Invalid gate name.');
    this.directory = directory; this.now = now; this.minimumMs = minimumMs; this.maximumMs = maximumMs;
    this.state = path.join(directory, `${name}-network.json`); this.lock = path.join(directory, `${name}.lock`);
  }
  async begin() {
    await fs.mkdir(this.directory, { recursive: true });
    let file;
    try { file = await fs.open(this.lock, 'wx'); }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      let owner;
      try { owner = JSON.parse(await fs.readFile(this.lock, 'utf8')); } catch { throw new Error('Verrou de synchronisation invalide.'); }
      if (!Number.isSafeInteger(owner.pid) || owner.pid < 1) throw new Error('Verrou de synchronisation invalide.');
      try { process.kill(owner.pid, 0); throw new Error('Une synchronisation est déjà en cours.'); }
      catch (e) { if (e.code !== 'ESRCH') throw e; }
      await fs.unlink(this.lock);
      file = await fs.open(this.lock, 'wx');
    }
    const nonce = crypto.randomUUID();
    await file.writeFile(JSON.stringify({ pid: process.pid, nonce }));
    const unlock = async () => { await file.close(); const owner = JSON.parse(await fs.readFile(this.lock, 'utf8')); if (owner.nonce === nonce) await fs.unlink(this.lock); };
    try {
      let saved = { failures: 0, nextAllowedAt: 0 };
      try { saved = JSON.parse(await fs.readFile(this.state, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') throw e; }
      if (!Number.isSafeInteger(saved.failures) || saved.failures < 0 || !Number.isFinite(saved.nextAllowedAt)) throw new Error('État de synchronisation invalide.');
      if (this.now() < saved.nextAllowedAt) {
        const error = new Error('Patientez avant de relancer la vérification.');
        error.code = 'RATE_LIMIT'; error.retryAt = saved.nextAllowedAt; throw error;
      }
      const write = async value => {
        const temp = this.state + '.' + nonce + '.tmp';
        await fs.writeFile(temp, JSON.stringify(value), { flag: 'wx' }); await fs.rename(temp, this.state);
      };
      await write({ failures: saved.failures, nextAllowedAt: this.now() + this.minimumMs });
      let finished = false;
      return async success => {
        if (finished) return; finished = true;
        const failures = success ? 0 : Math.min(saved.failures + 1, 16);
        const delay = success ? this.minimumMs : Math.min(this.maximumMs, this.minimumMs * 2 ** Math.min(failures, 10));
        try { await write({ failures, lastAttemptAt: this.now(), nextAllowedAt: this.now() + delay }); }
        finally { await unlock(); }
      };
    } catch (error) { await unlock(); throw error; }
  }
}
module.exports = { RateGate };
