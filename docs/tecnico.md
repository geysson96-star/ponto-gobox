COMO O SISTEMA FUNCIONA
- O site é um app Node (Express) em src/app.js, iniciado por src/server.js. O banco é SQLite (src/db.js). Telas do dono em public/admin, da equipe em public/equipe, do cliente em public.
- O painel é public/admin/index.html + admin.js (abas, menu, histórico) + painel.js (dados). Telas como Servidor, WhatsApp e Achadinhos são páginas próprias que abrem dentro do painel (lista QUADROS em admin.js e ABAS em topo.js).
- Menu novo: item em index.html com data-aba, o mesmo nome em ABAS_MENU (src/site.js), e a busca em central.js. test/central.test.js confere se tudo combina.
- O robô do WhatsApp é robo-whatsapp/robo.mjs, um programa separado que conversa com o site por 127.0.0.1. O atendimento aos clientes fica em src/atendimento.js; as mensagens das sacas, em src/sacas.js.
- Os portais (Shopee, Mercado Livre, Correios) são lidos por um navegador aberto no S23, com a extensão da pasta extensao-edge.
- O S23 busca a versão nova no GitHub a cada 5 minutos e reinicia só o que mudou.

ESTILO DO CÓDIGO
- Textos, nomes e comentários em português. Comentário curto só para dizer o porquê.
- Páginas sem estilo embutido (style="…") nem script embutido: a proteção do site bloqueia. Use arquivos .css e .js.
- Cores: azul #001866, vermelho #FF1F06. Fonte Poppins. Botões com pelo menos 44 px de altura. Tudo tem que caber num celular de 390 px.
- Rotas do painel usam requireAdmin e respondem { erro: "frase simples" } quando algo falha.
- Horário da Bahia: UTC-3, sem horário de verão.

QUANDO ALGO PARA
- Site fora do ar: veja "situacao" e o registro de gobox-site; ação religar-site.
- WhatsApp calado: registro de robo; ação religar-robo. Se pedir para ler o código de novo, isso é em Robôs › WhatsApp, com o celular na mão.
- Portais sem leitura: ação recuperar-portais e, se não bastar, religar-navegador. Login vencido só o dono resolve, em Contas conectadas.
- Parou logo depois de uma atualização: veja ultimas_mudancas antes de procurar em outro lugar.
