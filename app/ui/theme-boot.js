// Applies the saved theme before first paint (no dark/light flash) and keeps
// "system" in sync with Windows.
(() => {
  const mq = window.matchMedia('(prefers-color-scheme: light)');
  const resolve = mode => (mode === 'system' ? (mq.matches ? 'light' : 'dark') : ['light', 'dark', 'hacker'].includes(mode) ? mode : 'light');
  function apply(mode) {
    const effective = resolve(mode);
    document.documentElement.dataset.theme = effective;
    document.documentElement.dataset.themeMode = mode;
    localStorage.setItem('theme', mode);
    window.stack?.setTheme(mode, effective);
    document.dispatchEvent(new CustomEvent('themechange', { detail: { mode, effective } }));
  }
  window.applyTheme = apply;
  window.currentThemeMode = () => localStorage.getItem('theme') || 'light';
  document.documentElement.dataset.theme = resolve(window.currentThemeMode());
  mq.addEventListener('change', () => { if (window.currentThemeMode() === 'system') apply('system'); });
  window.addEventListener('DOMContentLoaded', () => apply(window.currentThemeMode()));
})();
