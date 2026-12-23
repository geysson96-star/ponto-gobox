'use strict';
(function () {
  const qr = document.querySelector('#qr'); const msg = document.querySelector('#msg');
  async function ver() {
    try {
      const r = await fetch('/admin/api/whatsapp-qr', { credentials: 'same-origin', cache: 'no-store' });
      if (r.status === 401) { location.href = '/admin/servidor.html'; return; }
      const d = await r.json();
      if (d.conectado) { qr.replaceChildren(); msg.textContent = 'Conectado. O robô já está funcionando.'; return; }
      if (d.svg) { qr.replaceChildren(document.importNode(new DOMParser().parseFromString(d.svg, 'image/svg+xml').documentElement, true)); msg.textContent = 'Esperando a leitura…'; }
      else { qr.replaceChildren(); msg.textContent = 'O robô ainda não pediu o código. Se demorar mais de um minuto, volte e toque em Religar o robô.'; }
    } catch { msg.textContent = 'Sem resposta do servidor. Tentando de novo…'; }
    setTimeout(ver, 5000);
  }
  ver();
}());
