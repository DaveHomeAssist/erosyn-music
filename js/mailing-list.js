(() => {
  const CONSENT_VERSION = 'erosyn-ml-2027-01-02';
  const EMAIL_RE = /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/;
  const MAILTO = 'erosynmusic@gmail.com';

  function qp(name) {
    try {
      return new URLSearchParams(location.search).get(name) || '';
    } catch {
      return '';
    }
  }

  function mailtoHref(email, labels) {
    const body = `Please add ${email} to the Erosyn mailing list for: ${labels.join(', ')}.`;
    return `mailto:${MAILTO}?subject=${encodeURIComponent('Erosyn mailing list')}&body=${encodeURIComponent(body)}`;
  }

  function bind(form) {
    const email = form.querySelector('[name="email"]');
    const emailError = form.querySelector('[data-mail-email-error]');
    const topicError = form.querySelector('[data-mail-topic-error]');
    const status = form.querySelector('[data-mail-status]');
    const fallback = form.querySelector('[data-mail-fallback]');
    const submit = form.querySelector('[type="submit"]');
    const success = form.parentElement.querySelector('[data-mail-success]');

    function selected() {
      return [...form.querySelectorAll('input[name="topic"]:checked')];
    }

    function setStatus(text, state) {
      if (!status) return;
      status.textContent = text;
      if (state) status.dataset.state = state;
      else delete status.dataset.state;
    }

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const boxes = selected();
      const labels = boxes.map((box) => box.parentElement.textContent.trim());
      const address = (email.value || '').trim().toLowerCase();

      if (!boxes.length) {
        topicError.textContent = 'Pick at least one topic.';
        form.querySelector('input[name="topic"]').focus();
        return;
      }
      topicError.textContent = '';

      if (!EMAIL_RE.test(address)) {
        emailError.textContent = 'Enter a valid email address.';
        email.setAttribute('aria-invalid', 'true');
        email.focus();
        return;
      }
      emailError.textContent = '';
      email.removeAttribute('aria-invalid');

      submit.disabled = true;
      const previous = submit.textContent;
      submit.textContent = 'Joining…';
      setStatus('', '');
      if (fallback) fallback.hidden = true;

      try {
        const response = await fetch('/api/mail-signup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: address,
            topics: boxes.map((box) => box.value),
            consentVersion: form.getAttribute('data-consent') || CONSENT_VERSION,
            page: location.pathname,
            formId: form.id,
            utm: { source: qp('utm_source'), medium: qp('utm_medium'), campaign: qp('utm_campaign') },
            website: (form.querySelector('[name="website"]') || {}).value || '',
          }),
        });
        const payload = await response.json().catch(() => ({}));
        if (response.ok && payload.pending) {
          form.hidden = true;
          if (success) {
            success.hidden = false;
            success.focus();
          }
          return;
        }
        const unconfigured = response.status === 503 && payload.code !== 'mail_failed';
        const message = payload.code === 'mail_failed'
          ? 'The confirmation email could not be sent. Nothing was stored. Try again, or email erosynmusic@gmail.com.'
          : unconfigured
            ? 'The mailing list is not taking signups yet. Nothing was stored. Email erosynmusic@gmail.com if you want Connor to add you by hand.'
            : (payload.error || 'Signup did not go through. Try again, or email erosynmusic@gmail.com.');
        setStatus(message, 'error');
        if (fallback) {
          fallback.hidden = false;
          fallback.href = mailtoHref(address, labels);
        }
      } catch {
        setStatus('Signup did not finish. If a confirmation email arrived, use that link. Otherwise try again, or email erosynmusic@gmail.com.', 'error');
        if (fallback) {
          fallback.hidden = false;
          fallback.href = mailtoHref(address, labels);
        }
      } finally {
        submit.disabled = false;
        submit.textContent = previous;
      }
    });
  }

  document.querySelectorAll('form[data-mail-form]').forEach(bind);
})();
