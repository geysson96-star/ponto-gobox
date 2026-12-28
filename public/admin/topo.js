'use strict';
// Páginas do painel com endereço próprio (WhatsApp, Achadinhos, Lojas, Celulares, Servidor, Avisos, Manual…).
// - Aberta sozinha: vai para dentro do painel, na aba certa, com o menu à vista. "?sozinha=1" abre só ela.
// - Dentro do painel: os links para outras telas trocam a aba em vez de abrir um painel dentro do outro.
(function () {
  const ABAS = { '/admin/servidor.html': 'servidor', '/admin/contas.html': 'contas', '/admin/tecnico.html': 'tecnico', '/admin/whatsapp.html': 'whatsapp', '/admin/achadinhos.html': 'achadinhos', '/admin/lojas.html': 'lojas',
    '/admin/celulares.html': 'celulares', '/admin/avisos.html': 'avisos', '/admin/manual': 'manual', '/admin/ponto/': 'ponto', '/admin/contabilidade/': 'folha' };
  let pai = null; try { pai = window.top !== window.self && window.parent.goboxTrocarAba ? window.parent : null; } catch { /* outra origem */ }
  if (!pai) {
    const aba = ABAS[location.pathname]; const ancora = location.hash.slice(1);
    if (aba && window.top === window.self && !/[?&]sozinha=1/.test(location.search)) location.replace(`/admin/#${aba}${ancora ? `/${ancora}` : ''}`);
    return;
  }
  document.documentElement.classList.add('no-painel');
  const folha = document.createElement('link'); folha.rel = 'stylesheet'; folha.href = '/admin/no-painel.css?v=2'; document.head.append(folha);
  // "Tela cheia" para o que precisa de espaço (navegador do servidor ao vivo).
  window.goboxCheio = (sim) => { try { window.frameElement.classList.toggle('cheio', Boolean(sim)); pai.document.body.classList.toggle('quadro-cheio', Boolean(sim)); } catch { /* fora do painel */ } };
  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[href]'); if (!a || a.target === '_blank' || e.defaultPrevented) return;
    const u = new URL(a.href, location.href); if (u.origin !== location.origin) { a.target = '_blank'; a.rel = 'noopener'; return; }
    if (u.pathname === location.pathname && u.search === location.search) return; // âncora ou botão da própria página
    const aba = u.pathname === '/admin/' ? (u.hash.slice(1) || 'inicio') : ABAS[u.pathname] && ABAS[u.pathname] + (u.hash ? `/${u.hash.slice(1)}` : '');
    if (aba) { e.preventDefault(); pai.goboxTrocarAba(aba); } else if (!a.hasAttribute('download') && !u.pathname.startsWith('/admin/api/')) { e.preventDefault(); pai.location.href = u.href; }
  });
}());
