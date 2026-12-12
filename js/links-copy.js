(() => {
  const button = document.querySelector('#copy-booking');
  const status = document.querySelector('#copy-status');
  if (!button) return;
  const address = 'erosynmusic@gmail.com';
  let timer = 0;

  async function write() {
    try {
      await navigator.clipboard.writeText(address);
      return true;
    } catch { /* Fall through to the selection copy. */ }
    const field = document.createElement('textarea');
    field.value = address;
    field.setAttribute('readonly', '');
    field.style.position = 'fixed';
    field.style.opacity = '0';
    document.body.append(field);
    field.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    field.remove();
    return ok;
  }

  button.addEventListener('click', async () => {
    const ok = await write();
    window.clearTimeout(timer);
    if (!ok) {
      button.dataset.state = '';
      button.textContent = 'Copy';
      if (status) status.textContent = 'Could not copy. The address is on the booking button.';
      return;
    }
    button.dataset.state = 'copied';
    button.textContent = 'Copied';
    if (status) status.textContent = 'Copied erosynmusic@gmail.com';
    timer = window.setTimeout(() => {
      button.dataset.state = '';
      button.textContent = 'Copy';
      if (status) status.textContent = '';
    }, 1600);
  });
})();
