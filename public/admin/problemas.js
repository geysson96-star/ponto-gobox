'use strict';
// O que precisa de atenção no servidor: a mesma lista no Início do painel e na tela Servidor.
(function () {
  const NOMES = { 'gobox-site': 'Site da GoBox', 'servidor-site': 'SERVIDOR_GEYSSON', ngrok: 'Link da internet', dominio: 'Domínio próprio', tunel: 'Túnel antigo', navegador: 'Navegador dos portais', tela: 'Tela do navegador', monitor: 'Avisos', robo: 'Robô do WhatsApp',
    controle: 'Canal de manutenção', jellyfin: 'Filmes e músicas', instagram: 'Instagram', 'vigia-van': 'Aviso de van na porta' };
  const SIT = { atualizado: ['ok', 'Em dia'], desatualizado: ['alerta', 'Atrasado'], falhou: ['erro', 'Falhou'], sem_dados: ['alerta', 'Sem dados'] };
  const MOT = { login: 'Pede login', sem_internet: 'Sem internet no S23', sem_resposta: 'A aba travou', fechada: 'A aba fechou' };
  // Cada item: nome e o botão que resolve. ver = abre o portal no navegador do servidor; acao = botão pronto; link = outra tela.
  function problemas(d) {
    const l = [];
    if (d.siteFora) l.push({ nome: 'O site da GoBox não está respondendo', acao: 'religar-site', botao: 'Religar o site' });
    for (const f of d.fontes || []) {
      const m = (d.motivos || {})[f.id]; const s = SIT[f.situacao] || ['alerta', String(f.situacao)];
      if (m === 'login' || s[0] !== 'ok') l.push({ nome: `${f.nome}: ${(MOT[m] || s[1]).toLowerCase()}`, ver: f.id, botao: m === 'login' ? 'Fazer login' : 'Ver a aba' });
    }
    if ((d.motivos || {}).sacas === 'login') l.push({ nome: 'Sacas do Mercado Livre: pede login', ver: 'sacas', botao: 'Fazer login' });
    const b = d.bateria; if (b && b.nivel < 25 && !b.carregando) l.push({ nome: `Bateria do S23 em ${b.nivel}%: ligue o carregador` });
    const w = d.whatsapp; if (w && !w.conectado) {
      const falta = w.falta || [];
      l.push(w.precisaQr ? { nome: falta.includes('servidor') ? 'WhatsApp do servidor: falta ler o QR' : falta.includes('empresa') ? 'WhatsApp da empresa: falta ler o QR' : 'WhatsApp desconectado: falta ler o QR', link: '/admin/whatsapp.html', botao: 'Conectar' }
        : { nome: 'WhatsApp desconectado', acao: 'religar-robo', botao: 'Religar o robô' });
    }
    for (const s of d.servicos || []) if (!s.online) l.push({ nome: `Parado: ${NOMES[s.nome] || s.nome}`, acao: 'religar-tudo', botao: 'Religar tudo' });
    const m = d.dominio || {}; const pagar = 'https://registro.br/painel/';
    if (m.dominio && m.voltou) l.push({ nome: `${m.dominio} ${m.voltou === 'vencido' ? 'venceu' : 'parou de abrir'}: o site está no endereço anterior`, link: pagar, botao: 'Abrir o Registro.br' });
    else if (m.dominio && m.dias != null && m.dias <= 30) l.push({ nome: m.dias < 0 ? `Domínio vencido desde ${m.vence}` : m.dias === 0 ? 'O domínio vence hoje' : `O domínio vence em ${m.dias} ${m.dias === 1 ? 'dia' : 'dias'} (${m.vence})`, link: pagar, botao: 'Renovar' });
    return l;
  }
  window.goboxServidor = { NOMES, SIT, MOT, problemas };
}());
