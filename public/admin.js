// Asks the browser for a passkey on the pages that need one. The server makes the request and checks the answer.
addEventListener('DOMContentLoaded', () => {
  const form = document.getElementById('passkey-form');
  const button = form.querySelector('button');
  const error = document.getElementById('form-error');
  const path = form.getAttribute('action');
  const registering = path === '/admin/register';

  const toBytes = (text) => new TextEncoder().encode(text);
  const toText = (buffer) =>
    btoa(String.fromCharCode(...new Uint8Array(buffer)))
      .replaceAll('+', '-')
      .replaceAll('/', '_')
      .replace(/=+$/, '');

  const send = async (address, fields) => {
    const response = await fetch(address, { method: 'POST', body: new URLSearchParams(fields) });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error ?? 'The server did not answer. Try again.');
    return body;
  };
  const ask = async (options) => {
    const publicKey = { ...options, challenge: toBytes(options.challenge) };
    try {
      if (!registering) return await navigator.credentials.get({ publicKey });
      publicKey.user = { ...options.user, id: toBytes(options.user.id) };
      return await navigator.credentials.create({ publicKey });
    } catch {
      // The browser gives the same reason for a cancelled request and for having no passkey here.
      throw new Error('No passkey was used.');
    }
  };

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (button.getAttribute('aria-busy') === 'true') return;
    button.setAttribute('aria-busy', 'true');
    error.hidden = true;
    try {
      const fields = Object.fromEntries(new FormData(form));
      const { id, response } = await ask(await send(`${path}/options`, fields));
      const { next } = await send(path, {
        ...fields,
        id,
        clientData: toText(response.clientDataJSON),
        authenticatorData: toText(registering ? response.getAuthenticatorData() : response.authenticatorData),
        ...(!registering && { signature: toText(response.signature) }),
      });
      const resume = document.getElementById('resume-form');
      if (resume) resume.submit();
      else if (next) location.assign(next);
      else location.reload();
    } catch (failure) {
      error.textContent = failure.message;
      error.hidden = false;
      button.removeAttribute('aria-busy');
    }
  });
});
