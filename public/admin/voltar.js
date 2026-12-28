'use strict';
// Botão de voltar para páginas que abrem sozinhas (relatórios, assistente, aplicativos). Volta para onde a
// pessoa estava; se a página foi aberta direto por um link, vai para o endereço em data-voltar.
(function () {
  for (const b of document.querySelectorAll('[data-voltar]')) b.addEventListener('click', (e) => {
    let daqui = false; try { daqui = new URL(document.referrer).origin === location.origin && document.referrer !== location.href; } catch { /* aberta direto */ }
    if (daqui && history.length > 1) { e.preventDefault(); history.back(); }
  });
}());
