// Entry point: restores saved data (if a Supabase backup is configured) before the server starts,
// and pushes the last changes on shutdown.
const fs = require('fs');
const path = require('path');
try {
  for (const line of fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
} catch {}

const remote = require('./lib/remote');
const { DB_FILE } = require('./lib/store');

remote
  .restore(DB_FILE)
  .catch((e) => {
    // Starting with an empty database would overwrite the backup, so refuse instead.
    console.error('Could not restore data from Supabase:', e.message);
    process.exit(1);
  })
  .then(() => require('./server'));

for (const sig of ['SIGTERM', 'SIGINT'])
  process.on(sig, () => {
    remote.flush().finally(() => process.exit(0));
    setTimeout(() => process.exit(0), 8000).unref();
  });
