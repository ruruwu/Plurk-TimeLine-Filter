(() => {
  document.addEventListener('ptf-read-session-viewer', () => {
    const session = window.GLOBAL?.session_user;
    const ids = new Set([session?.uid, session?.id]
      .filter(value => typeof value === 'string' || Number.isSafeInteger(value))
      .map(String)
      .filter(id => /^[1-9]\d*$/.test(id)));
    if (ids.size === 1) {
      document.dispatchEvent(new CustomEvent('ptf-session-viewer', {
        detail: ids.values().next().value
      }));
    }
  });
  document.dispatchEvent(new Event('ptf-session-viewer-ready'));
})();
