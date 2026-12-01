// Potential monthly free-token budget per provider, as if one free key were
// added for every provider. Uses the gateway's own budget parser and quota-pool
// logic so models sharing one allowance are counted once.
//   node --no-warnings budget.mjs <db> <gateway server/dist dir>
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const [dbPath, distDir] = process.argv.slice(2);
const imp = rel => import(pathToFileURL(path.join(distDir, rel)).href);
const { parseBudget } = await imp('lib/budget.js');
const { inferQuotaPoolKey } = await imp('services/provider-quota.js');

const db = new DatabaseSync(dbPath, { readOnly: true });
const rows = db.prepare('SELECT platform, model_id, monthly_token_budget b FROM models WHERE enabled = 1').all();

const pools = new Map();
for (const r of rows) {
  const v = parseBudget(r.b || '');
  const key = inferQuotaPoolKey(r.platform, r.model_id);
  const cur = pools.get(key) || { platform: r.platform, v: 0, label: '' };
  if (Number.isFinite(v) && v > cur.v) { cur.v = v; }
  if (!cur.label && r.b) cur.label = r.b;
  pools.set(key, cur);
}
const byPlatform = {};
for (const p of pools.values()) {
  const e = byPlatform[p.platform] || (byPlatform[p.platform] = { tokens: 0, pools: 0, label: '' });
  e.tokens += p.v; e.pools++;
  if (!e.label && p.label) e.label = p.label;
}
process.stdout.write(JSON.stringify({ byPlatform }));
