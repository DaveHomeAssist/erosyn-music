(() => {
  const params = new URLSearchParams(location.search);
  const taggedSource = params.get('utm_source');
  const rawSrc = params.get('src');
  // Sticker QR codes and other prints pass ?src=sticker. Keep it short and plain
  // so a crafted query cannot land in the analytics payload.
  const src = rawSrc && /^[a-z0-9-]{1,32}$/i.test(rawSrc) ? rawSrc.toLowerCase() : '';
  const fromInstagram = taggedSource === 'instagram' || /^https:\/\/([a-z0-9-]+\.)*instagram\.com\//i.test(document.referrer);
  document.addEventListener('click', (event) => {
    const link = event.target.closest('a[data-click]');
    if (!link || typeof window.va !== 'function') return;
    const data = { destination: link.dataset.click, source: fromInstagram ? 'instagram' : 'other' };
    if (src) data.src = src;
    window.va('event', { name: 'Artist link click', data });
  });
})();
