'use strict';
// Configurações (tudo o que dá para mudar, agrupado) e a busca do painel. As duas usam a mesma lista:
// para uma função nova aparecer nos dois lugares, basta uma linha aqui.
// [título, explicação, destino, outras palavras que a pessoa pode digitar]
(function () {
  const $ = (s) => document.querySelector(s);
  const GRUPOS = [
    ['Site e clientes', [
      ['Horário, endereço e aviso no site', 'O que o cliente vê na consulta', '#site', 'abrir fechar funcionamento faixa mapa'],
      ['Dias fechados e feriados', 'O robô e o site avisam sozinhos', '#site/dias-fechados', 'feriado recesso natal carnaval fechado'],
      ['Botão de WhatsApp do site', 'Número e mensagem que já vem escrita', '#site', 'telefone contato numero'],
      ['Cotação de fretes', 'Sua margem, transporte e tabela da Azul', '#fretes', 'azul preco margem envio tarifa'],
      ['Cadastro de entregadores no site', 'Ligar ou pausar o “Trabalhe com a gente”', '#site', 'motoboy trabalhe vaga'],
      ['Quem usou o site', 'Pessoas, visitas e pesquisas por dia', '#acessos', 'estatistica visitas acessos']
    ]],
    ['WhatsApp da empresa', [
      ['Conectar, trocar ou desconectar um WhatsApp', 'Número do servidor e o da empresa', '#whatsapp', 'qr sair deslogar logar numero celular robo telefone chip'],
      ['Quem responde os clientes', 'Escolher o número de cada função', '#whatsapp/funcoes', 'atendimento robo resposta automatica'],
      ['Avisos das sacas', 'Mensagens nos grupos dos entregadores', '#sacas', 'grupo delivery mercado livre'],
      ['Resumo diário dos colaboradores', 'Horário e o que entra na mensagem', '#sacas', 'grupo equipe mensagem 8h']
    ]],
    ['Pessoas e celulares', [
      ['Criar ou apagar um login da equipe', 'Também desliga e troca a senha', '#acesso-equipe', 'usuario conta funcionario balcao excluir senha acesso'],
      ['Funcionários do ponto', 'Cadastrar, desativar e trocar o código de 4 números', '#ponto', 'escala horario codigo pin folga dani iago edson'],
      ['Celulares da agência', 'Aplicativos liberados, trava e recados', '#celulares', 'redmi xiaomi travar kiosk tablet aparelho'],
      ['Senha que destrava os celulares', 'A que você digita ao tocar 5 vezes na logo', '#celulares/senha-bloco', 'pin destravar celular'],
      ['Celular de um entregador', 'Criar o código ou tirar o acesso', '#monitoramento', 'aparelho gps rastreio motoboy codigo'],
      ['Aplicativos para instalar', 'Versão, link e QR de cada um', '#aplicativos', 'apk baixar ponto entregador rota'],
      ['Painel da equipe', 'Onde os funcionários entram', '/equipe/', 'funcionario balcao']
    ]],
    ['Senhas e segurança', [
      ['Trocar qualquer conta ou login', 'WhatsApp, Shopee, Mercado Livre, Correios, Instagram, Ponto e chaves', '#contas', 'entrar sair deslogar logout login conta usuario trocar mudar portal'],
      ['Trocar a minha senha', 'A do administrador deste painel', '#acesso-equipe/ms-form', 'senha admin administrador mudar'],
      ['Revisar todas as senhas', 'A lista de tudo que tem senha, uma por uma', '#senhas', 'checklist conta login acesso'],
      ['Sair de todos os aparelhos', 'Se perder um celular ou desconfiar de alguém', '#servidor/seguranca', 'deslogar sessao roubo perdi'],
      ['Guardar ou baixar uma cópia dos dados', 'Sai sozinha todo dia; aqui você faz na hora', '#servidor/seguranca', 'backup copia seguranca']
    ]],
    ['Meu servidor', [
      ['Achadinhos do Dia', 'Ligar, pausar, ritmo e lojas das ofertas', '#achadinhos', 'afiliado oferta grupo amazon shein aliexpress'],
      ['Lojas Shopee', 'Adicionar ou tirar loja e impulsionar anúncios', '#lojas', 'anuncio venda loja shopee'],
      ['Assistente por voz e Deck', 'A tela de teclas do S23', '/admin/assistente.html', 'voz falar teclas alexa'],
      ['Como está o servidor', 'Portais, bateria, serviços e botões para religar', '#servidor', 'bateria caiu parado reiniciar status'],
      ['Técnico: pedir uma mudança ou um conserto', 'A IA que mexe no sistema e publica com a sua senha', '#tecnico', 'ia inteligencia artificial claude gemini consertar atualizar modificar programar'],
      ['Fazer login na Shopee, Mercado Livre ou Correios', 'Abre o navegador do servidor', '#servidor/ver=shopee', 'portal login venceu spx places navegador'],
      ['Receber os avisos no iPhone', 'Assinar o canal de alertas', '#avisos', 'notificacao ntfy alerta'],
      ['Endereço do site (domínio)', 'Validade e volta ao endereço anterior', '#servidor/dominio', 'dominio registro.br vencimento link'],
      ['Extensão e leitura dos portais', 'Regras de leitura de cada empresa', '#configuracoes', 'integracao chave extensao importar'],
      ['Histórico de importações', 'As últimas 100 leituras', '#importacoes', 'importacao falhou'],
      ['Manual do dono', 'O que fazer em cada caso, sem o Claude', '#manual', 'ajuda como parou problema']
    ]],
    ['Links externos', [
      ['Consulta de pacotes', 'O site que os clientes usam', '/', 'site cliente'],
      ['Shopee SPX', 'Portal da agência', 'https://sp.spx.shopee.com.br', 'shopee portal'],
      ['Mercado Livre Places', 'Pacotes da unidade', 'https://places.mercadolivre.com.br/', 'places ml portal'],
      ['Correios Atende', 'Postagens da agência', 'https://correiosatende.correios.com.br/app/', 'correios sara portal'],
      ['Instagram da GoBox', '@goboxtobias', 'https://www.instagram.com/goboxtobias', 'rede social'],
      ['Registro.br', 'Renovar o goboxtobias.com.br', 'https://registro.br/painel/', 'dominio pagar'],
      ['Cloudflare', 'O caminho entre a internet e o S23', 'https://dash.cloudflare.com', 'dominio tunel']
    ]]
  ];
  const simples = (t) => String(t).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  function achar(q) {
    const palavras = simples(q).split(/\s+/).filter((p) => p.length > 1 && !['de', 'do', 'da', 'os', 'as', 'um', 'uma', 'no', 'na', 'em', 'para', 'quero', 'como'].includes(p));
    const todos = GRUPOS.flatMap(([, l]) => l); if (!palavras.length) return todos;
    // Primeiro quem tem a palavra no título; depois na explicação ou nos apelidos. Palavra maior casa pelo começo ("trocar" acha "troca").
    const nota = (i) => { const t = simples(i[0]); const r = simples(`${i[1]} ${i[3]}`); let n = 0; for (const p of palavras) { const raiz = p.length > 5 ? p.slice(0, -1) : p; if (t.includes(raiz)) n += 3; else if (r.includes(raiz)) n += 1; else return 0; } return n; };
    let l = todos.map((i) => [nota(i), i]).filter((x) => x[0]);
    if (!l.length) { const algum = (i) => { const x = simples(i.join(' ')); return palavras.filter((p) => x.includes(p.length > 5 ? p.slice(0, -1) : p)).length; }; l = todos.map((i) => [algum(i), i]).filter((x) => x[0]); }
    return l.sort((a, b) => b[0] - a[0]).map((x) => x[1]);
  }
  function linha([nome, texto, destino]) {
    const li = document.createElement('li'); const a = document.createElement('a'); a.href = destino;
    if (/^https:/.test(destino) || destino === '/' || destino === '/equipe/') { a.target = '_blank'; a.rel = 'noopener'; a.className = 'fora'; }
    const b = document.createElement('b'); b.textContent = nome; const s = document.createElement('small'); s.textContent = texto; const t = document.createElement('span'); t.append(b, s); a.append(t); li.append(a); return li;
  }
  const lista = (l) => { const u = document.createElement('ul'); u.className = 'cx-lista'; u.append(...l.map(linha)); return u; };
  const vazio = () => { const p = document.createElement('p'); p.className = 'cx-vazio'; p.textContent = 'Não achei. Tente outra palavra, como “senha”, “WhatsApp” ou “horário”.'; return p; };

  // ---------- Configurações ----------
  function desenhar() {
    const q = $('#aj-busca').value.trim(); const g = $('#aj-lista'); g.classList.toggle('achados', Boolean(q));
    if (q) { const l = achar(q); g.replaceChildren(l.length ? lista(l) : vazio()); return; }
    g.replaceChildren(...GRUPOS.map(([nome, l]) => { const s = document.createElement('section'); s.className = 'cx-grupo'; const h = document.createElement('h2'); h.textContent = nome; s.append(h, lista(l)); return s; }));
  }
  $('#aj-busca').addEventListener('input', desenhar);
  window.goboxAjustes = { abrir() { if (!$('#aj-lista').children.length) desenhar(); }, fechar() {} };

  // ---------- Busca (lupa, menu ou tecla "/") ----------
  const janela = $('#busca'); const campo = $('#busca-campo');
  const mostrar = () => { const l = campo.value.trim() ? achar(campo.value).slice(0, 12) : achar('').slice(0, 0); const c = $('#busca-lista'); c.replaceChildren(...l.map(linha)); if (campo.value.trim() && !l.length) c.append(Object.assign(document.createElement('li'), { className: 'cx-vazio', textContent: 'Não achei. Tente outra palavra.' })); };
  const abrir = () => { if (window.goboxFecharMenu) window.goboxFecharMenu(); campo.value = ''; mostrar(); if (!janela.open) janela.showModal(); campo.focus(); };
  for (const b of document.querySelectorAll('[data-buscar]')) b.addEventListener('click', abrir);
  campo.addEventListener('input', mostrar);
  campo.addEventListener('keydown', (e) => { if (e.key === 'Enter') { const a = $('#busca-lista a'); if (a) { e.preventDefault(); a.click(); } } });
  $('#busca-lista').addEventListener('click', (e) => { if (e.target.closest('a')) janela.close(); });
  $('#busca-fechar').addEventListener('click', () => janela.close());
  janela.addEventListener('click', (e) => { if (e.target === janela) janela.close(); });
  document.addEventListener('keydown', (e) => { if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) && !janela.open && !$('#tela-painel').hidden) { e.preventDefault(); abrir(); } });
}());
