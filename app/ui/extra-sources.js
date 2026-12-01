// Free sources the gateway engine doesn't ship with. Each is added as a custom
// OpenAI-compatible endpoint: paste the key, the app discovers the models and
// registers the free ones. Base URLs were checked to respond (Dec 2026).
// `free` picks which discovered models to register:
//   'suffix'  only ids ending in :free (provider also sells paid models)
//   'all'     every chat model (the free allowance covers all of them; requests
//             simply fail once it's used up)
window.EXTRA_SOURCES = [
  { id: 'github', name: 'GitHub Models', base: 'https://models.github.ai/inference', signup: 'https://github.com/settings/personal-access-tokens', free: 'all',
    detail: 'Free with any GitHub account; ~50–150 requests/day per model. Use a personal access token with "Models" read access.' },
  { id: 'crowllm', name: 'CrowLLM', base: 'https://crowllm.com/v1', signup: 'https://crowllm.com/sign-up', free: 'suffix',
    detail: '40+ :free models; limits not published' },
  { id: 'axforge', name: 'AxForge', base: 'https://api.axforge.ai/v1', signup: 'https://console.axforge.ai/', free: 'all',
    detail: '3M tokens every 30 days; card check, never charged' },
  { id: 'munito', name: 'Munito AI', base: 'https://api.munito.ai/inference/v1', signup: 'https://docs.munito.ai/pricing', free: 'all',
    detail: '2–4M tokens/day per model; phone verification' },
  { id: 'gonka', name: 'Gonka Broker', base: 'https://proxy.gonkabroker.com/v1', signup: 'https://app.gonkabroker.com/signup', free: 'all',
    detail: '~1M tokens/month; SMS verification' },
  { id: 'runcrate', name: 'Runcrate', base: 'https://api.runcrate.ai/v1', signup: 'https://www.runcrate.ai/inference/free', free: 'all',
    detail: 'Weekly free allowance, resets Mondays; sign in with GitHub for no card' },
  { id: 'synap', name: 'Synap', base: 'https://synap402.com/v1', signup: 'https://synap402.com/login', free: 'all',
    detail: '50K tokens and 10 requests/day' },
  { id: 'merkium', name: 'Merkium', base: 'https://chat.merkium.nl/api/v1', signup: 'https://www.merkium.nl', free: 'all',
    detail: '30 requests/min per key; daily quota not published' },
];
