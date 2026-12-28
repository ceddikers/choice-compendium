// The GitHub repo behind the "Edit notes" links. On <owner>.github.io/<repo>/ it is worked out from the
// address, so a fork points at itself without changing anything here.
window.CHOICE_CONFIG = (() => {
  const fallback = { owner: 'ceddikers', repo: 'choice-compendium', branch: 'main' };
  const host = location.hostname.match(/^([^.]+)\.github\.io$/);
  if (!host) return fallback;
  return { owner: host[1], repo: location.pathname.split('/')[1] || `${host[1]}.github.io`, branch: 'main' };
})();
