'use strict';
// Tabelas do painel em tela estreita: cada linha vira um cartão (central.css). Aqui só copia o nome da coluna para junto do valor.
(function () {
  const raiz = document.querySelector('.principal'); if (!raiz) return;
  function rotular() {
    for (const t of raiz.querySelectorAll('.rolagem > table, .tabela-rolagem > table')) {
      const cab = t.tHead && t.tHead.rows[0]; t.classList.toggle('tabc', Boolean(cab)); if (!cab) continue; const nomes = [...cab.cells].map((c) => c.textContent.trim());
      for (const b of t.tBodies) for (const l of b.rows) { let i = 0; for (const c of l.cells) { const n = c.colSpan === 1 && i > 0 ? nomes[i] || '' : ''; if ((c.dataset.t || '') !== n) c.dataset.t = n; c.classList.toggle('vago', !c.textContent.trim() && !c.children.length); i += c.colSpan; } }
    }
  }
  let marcado = false; new MutationObserver(() => { if (marcado) return; marcado = true; requestAnimationFrame(() => { marcado = false; rotular(); }); }).observe(raiz, { childList: true, subtree: true });
  rotular();
}());
