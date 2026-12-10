const fs = require('node:fs/promises');
const { UpdateClient } = require('./releases.cjs');
let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', data => { input += data; if (input.length > 256000) process.exit(1); });
process.stdin.on('end', async () => {
  try {
    const request = JSON.parse(input);
    const trust = JSON.parse(await fs.readFile(request.trustFile, 'utf8'));
    const client = new UpdateClient({ directory: request.directory, trust, appVersion: request.appVersion });
    let result;
    if (request.action === 'active') result = (await client.activeResources()).map(f => ({ path: f.path, data: f.content.toString('base64') }));
    else if (request.action === 'pending') result = await client.pendingUpdates();
    else if (request.action === 'apply') {
      result = [];
      for (const update of await client.pendingUpdates()) result.push(await client.activatePrepared(update.kind));
    }
    else if (request.action === 'check') {
      result = await client.check();
      if (result.status === 'available') {
        const installed = [];
        for (const update of result.updates) {
          if (request.mode === 'automatic' || update.mandatory) installed.push(await client.installResources(result.envelope, update.kind));
          else if (request.mode !== 'manual') installed.push(await client.stageResources(result.envelope, update.kind));
        }
        if (installed.length) result = { status: installed.some(i => i.status === 'downloaded') ? 'downloaded' : 'installed', updates: installed, application: result.application };
      }
      delete result.envelope;
    } else throw new Error('Opération inconnue.');
    process.stdout.write(JSON.stringify({ ok: true, result }));
  } catch (error) { process.stdout.write(JSON.stringify({ ok: false, error: error.message })); process.exitCode = 1; }
});
