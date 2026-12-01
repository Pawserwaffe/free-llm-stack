// Reads the gateway's model catalog straight from its SQLite file (read-only)
// and prints JSON. Run with the gateway's own Node: node --no-warnings models.mjs <db>
import { DatabaseSync } from 'node:sqlite';

const dbPath = process.argv[2];
const db = new DatabaseSync(dbPath, { readOnly: true });

const keyed = new Set(
  db.prepare("SELECT DISTINCT platform FROM api_keys WHERE enabled = 1").all().map(r => r.platform),
);

const rows = db.prepare(`
  SELECT platform, model_id, display_name, intelligence_rank, speed_rank, size_label,
         context_window, rpm_limit, rpd_limit, tpm_limit, tpd_limit, monthly_token_budget,
         supports_tools, supports_vision, enabled, paid_input_per_m, paid_output_per_m
    FROM models`).all();

const SPECIAL = /\b(ocr|guard|moderation|safety|embed|rerank|whisper|tts|speech)\b/i;
const UNRATED_LABELS = new Set(['Gateway', '—', '', 'Preview']);

const out = rows.map(r => {
  const special = SPECIAL.test(r.display_name) || SPECIAL.test(r.model_id) || ['Safety', 'Moderation'].includes(r.size_label);
  const unrated = !special && r.intelligence_rank === 50 && UNRATED_LABELS.has(r.size_label);
  const ir = r.intelligence_rank;
  const tier = special ? 'Special' : unrated ? 'Unrated'
    : ir <= 30 ? 'S' : ir <= 47 ? 'A' : ir <= 75 ? 'B' : ir <= 100 ? 'C' : 'D';
  return {
    platform: r.platform,
    id: r.model_id,
    name: r.display_name,
    family: r.display_name.replace(/\s*\([^)]*\)\s*$/, '').trim(),
    intel: ir,
    speed: r.speed_rank,
    size: r.size_label,
    ctx: r.context_window,
    rpm: r.rpm_limit, rpd: r.rpd_limit, tpm: r.tpm_limit, tpd: r.tpd_limit,
    budget: r.monthly_token_budget,
    tools: !!r.supports_tools,
    vision: !!r.supports_vision,
    enabled: !!r.enabled,
    available: !!r.enabled && keyed.has(r.platform),
    // List price this provider charges past the free tier (USD per 1M tokens), for transparency only.
    paidIn: r.paid_input_per_m || 0, paidOut: r.paid_output_per_m || 0,
    tier,
  };
});

process.stdout.write(JSON.stringify({ models: out, keyedPlatforms: [...keyed] }));
