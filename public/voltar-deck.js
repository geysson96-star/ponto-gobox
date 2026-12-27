'use strict';
// Dentro do app GoBox (Android), toda tela ganha um botão fixo para voltar ao Deck.
(function () {
  if (window.top !== window.self || !/GoBoxApp/.test(navigator.userAgent) || /\/admin\/assistente\.html/.test(location.pathname)) return;
  const a = document.createElement('a');
  a.href = '/admin/assistente.html';
  a.setAttribute('aria-label', 'Voltar ao GoBox Deck');
  a.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg><span>Deck</span>';
  Object.assign(a.style, {
    position: 'fixed', right: '16px', bottom: '84px', zIndex: '9999', display: 'flex', alignItems: 'center', gap: '6px',
    height: '48px', padding: '0 16px', borderRadius: '999px', background: '#001866', color: '#fff',
    font: '600 14px Poppins, system-ui, sans-serif', textDecoration: 'none', boxShadow: '0 8px 22px rgba(0,24,102,.35)'
  });
  const pronto = () => document.body.append(a);
  if (document.body) pronto(); else document.addEventListener('DOMContentLoaded', pronto);
}());
