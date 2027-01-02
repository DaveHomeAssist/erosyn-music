(() => {
  const hash = location.hash.slice(1);
  let query = '';
  try { query = new URLSearchParams(location.search).get('t') || ''; } catch { /* Keep going with the hash token. */ }
  window.erosynMailToken = hash || query;
  if (location.hash || location.search) history.replaceState(null, '', location.pathname);

  function redact(value) {
    try {
      const url = new URL(String(value || ''), location.origin);
      url.searchParams.delete('t');
      if (/^[a-f0-9]{64}$/.test(url.hash.replace(/^#/, ''))) url.hash = '';
      return url.toString();
    } catch {
      return String(value || '').replace(/([?&])t=[^&#]*/g, '').replace(/#[a-f0-9]{64}/g, '');
    }
  }

  window.va = window.va || function () { (window.vaq = window.vaq || []).push(arguments); };
  window.si = window.si || function () { (window.siq = window.siq || []).push(arguments); };
  window.va('beforeSend', (event) => {
    if (!event || typeof event !== 'object') return event;
    return Object.assign({}, event, { url: redact(event.url) });
  });
  window.si('beforeSend', (data) => {
    if (!data || typeof data !== 'object') return data;
    return Object.assign({}, data, { url: redact(data.url) });
  });
  window.speedInsightsBeforeSend = (data) => {
    if (!data || typeof data !== 'object') return data;
    return Object.assign({}, data, { url: redact(data.url) });
  };
})();
