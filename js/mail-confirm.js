(() => {
  const token = window.erosynMailToken || location.hash.slice(1) || new URLSearchParams(location.search).get('t') || '';
  history.replaceState(null, '', location.pathname);
  const button = document.getElementById('confirm');
  const status = document.getElementById('status');
  const manage = document.getElementById('manage');
  const manageLink = document.getElementById('manage-link');

  if (!/^[a-f0-9]{64}$/.test(token)) {
    status.textContent = 'Open the full link from the confirmation email. Nothing is subscribed by opening this page.';
    return;
  }

  button.disabled = false;
  status.textContent = 'Press Confirm to join. Opening this page does not subscribe you.';

  button.addEventListener('click', async () => {
    button.disabled = true;
    status.textContent = 'Confirming…';
    try {
      const response = await fetch('/api/mail-confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.confirmed) {
        throw new Error(payload.error || 'Confirmation failed. Try again shortly.');
      }
      status.textContent = 'You are confirmed. Every email has an unsubscribe link.';
      button.textContent = 'Signup confirmed';
      const hash = typeof payload.unsubscribeUrl === 'string'
        ? (payload.unsubscribeUrl.match(/\/mail\/unsubscribe\.html(#[a-f0-9]{64})$/) || [])[1]
        : '';
      if (hash) {
        manageLink.href = `/mail/unsubscribe.html${hash}`;
        manage.hidden = false;
      }
    } catch (error) {
      status.textContent = error.message;
      button.disabled = false;
    }
  });
})();
