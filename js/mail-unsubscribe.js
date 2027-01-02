(() => {
  const token = window.erosynMailToken || location.hash.slice(1) || new URLSearchParams(location.search).get('t') || '';
  history.replaceState(null, '', location.pathname);
  const all = document.getElementById('all');
  const status = document.getElementById('status');
  const box = document.getElementById('topics');
  const who = document.getElementById('who');
  const fallback = 'Email erosynmusic@gmail.com and we will remove you.';

  if (!/^[a-f0-9]{64}$/.test(token)) {
    status.textContent = `Open the full link from one of the emails. ${fallback}`;
    return;
  }

  async function call(payload) {
    const response = await fetch('/api/mail-unsubscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ t: token, ...payload }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.ok) throw new Error(result.error || `Unsubscribe failed. ${fallback}`);
    return result;
  }

  function render(result) {
    box.textContent = '';
    if (result.email) who.textContent = `Mailing list email for ${result.email}. Stop one topic or all of it. Opening this page changes nothing.`;
    (result.topics || []).forEach((topic) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = `Stop ${(result.labels && result.labels[topic]) || topic}`;
      button.addEventListener('click', () => act(topic));
      box.appendChild(button);
    });
    if (result.status === 'unsubscribed' || !(result.topics || []).length) {
      all.disabled = true;
      all.textContent = 'Unsubscribed';
      status.textContent = 'You are unsubscribed from everything. You will not be added back unless you sign up again and confirm.';
    } else {
      all.disabled = false;
      status.textContent = `Still on: ${result.topics.map((topic) => (result.labels && result.labels[topic]) || topic).join(', ')}.`;
    }
  }

  async function act(topic) {
    all.disabled = true;
    box.querySelectorAll('button').forEach((button) => { button.disabled = true; });
    status.textContent = 'Updating…';
    try {
      render(await call({ action: 'unsubscribe', topic }));
    } catch (error) {
      status.textContent = error.message;
      all.disabled = false;
      box.querySelectorAll('button').forEach((button) => { button.disabled = false; });
    }
  }

  all.addEventListener('click', () => act('all'));
  call({ action: 'status' }).then(render).catch((error) => {
    status.textContent = error.message;
  });
})();
