// Curated provider guidance, keyed by gateway platform id. Everything not listed
// here still appears under "All other providers" from the gateway's own list.
window.PROVIDER_GROUPS = [
  { id: 'best', title: 'Start here: biggest free tiers', note: 'Most free usage for the least effort.', items: [
    { p: 'google', detail: 'Strong Gemini Flash models; generous daily requests' },
    { p: 'groq', detail: 'Very fast; ~30 requests/min free' },
    { p: 'nvidia', detail: 'Big catalog of open models; ~40 requests/min' },
    { p: 'openrouter', detail: 'Many :free models; 50 requests/day (1,000/day after a one-time $10 top-up)' },
    { p: 'mistral', detail: 'Free tier on Mistral models; check that it is still offered' },
    { p: 'cerebras', detail: 'Very fast; free tier has changed recently, so check the terms' },
    { p: 'xkiro', detail: '500K tokens/day (1M with Telegram) on free models' },
    { p: 'cloudflare', detail: '10,000 neurons/day; key format is account_id:token' },
  ]},
  { id: 'more', title: 'More free tiers', note: 'Smaller, but they add up.', items: [
    { p: 'zhipu', detail: 'GLM flash models free' },
    { p: 'dreamprompting', detail: '500K tokens/day, 5,000 requests/day' },
    { p: 'cohere', detail: 'Trial key, ~1,000 calls/month, non-commercial' },
    { p: 'ollama', detail: 'Ollama Cloud: free cloud models' },
    { p: 'navy', detail: '150K tokens/day' },
    { p: 'anyapi', detail: '100K tokens/day' },
    { p: 'longcat', detail: 'Daily quota; email signup works outside China' },
    { p: 'llm7', detail: '100 requests/hour' },
    { p: 'requesty', detail: '200 requests/day' },
    { p: 'airforce', detail: '1,000 requests/day, 1/min' },
    { p: 'sealion', detail: '10 requests/min, Google sign-in' },
    { p: 'aion', detail: '20K tokens/day' },
    { p: 'powertokens', detail: 'Free GLM-4.7-flash' },
    { p: 'cheapllm', detail: 'Free DeepSeek flash' },
    { p: 'routeway', detail: 'Small daily allowance' },
    { p: 'orcarouter', detail: 'Free aliases' },
    { p: 'unorouter', detail: '1 request/min per model' },
    { p: 'agnes', detail: 'Promotional $0 models' },
    { p: 'huggingface', detail: 'Small monthly credit, which may have ended' },
  ]},
  { id: 'keyless', title: 'Already working: no key needed', note: 'Low limits; a safety net.', keyless: true, items: [
    { p: 'kilo', detail: '~200 requests/hour per IP' },
    { p: 'ovh', detail: '~2 requests/min per model' },
    { p: 'aihorde', detail: 'Volunteer queue, slow, no tools' },
  ]},
];
// Shown with a warning instead of an add form.
window.PROVIDER_SKIP = {
  volcengine: 'Needs Chinese real-name verification',
  modelscope: 'Needs a verified Alibaba Cloud China account',
  qianfan: 'Needs Chinese real-name verification',
  xfyun: 'Needs Chinese real-name verification',
  sail: 'Needs a payment method on file',
  nara: 'Needs Telegram verification',
  opencode: 'Free models only work inside the OpenCode app',
  reka: 'No free tier for new accounts',
  ainative: 'Paid plans only',
  sambanova: 'Free tier retired',
};
