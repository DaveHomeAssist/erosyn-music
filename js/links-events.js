(() => {
  const taggedSource = new URLSearchParams(location.search).get('utm_source');
  const fromInstagram = taggedSource === 'instagram' || /^https:\/\/([a-z0-9-]+\.)*instagram\.com\//i.test(document.referrer);
  document.addEventListener('click', (event) => {
    const link = event.target.closest('a[data-click]');
    if (link) window.va?.('event', {
      name: 'Artist link click',
      data: { destination: link.dataset.click, source: fromInstagram ? 'instagram' : 'other' }
    });
  });
})();
