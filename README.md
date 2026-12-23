# GoBox

Site, painel e robôs da GoBox (Tobias Barreto/SE). Roda no celular S23, em https://goboxtobias.com.br.

## O que tem aqui

| Parte | Onde |
|---|---|
| Consulta pública, cotação de frete e cadastro de entregadores | `public/` |
| Painel do dono (`/admin/`), central do servidor e Deck | `public/admin/` |
| Painel dos funcionários (`/equipe/`) | `public/equipe/` |
| Link do entregador (`/rota/…`) e devolução (`/devolver/…`) | `public/rota-app/`, `public/equipe/devolucao.*` |
| Tela e APK do app GoBox Entregador | `public/app/` |
| Servidor | `src/` (começa em `src/server.js`; rotas em `src/app.js`) |
| Extensão que lê os portais no navegador do S23 | `extensao-edge/` |
| Robô do WhatsApp | `robo-whatsapp/` |
| Instalar, vigiar, copiar e restaurar o S23 | `scripts/` |

O código do app dos entregadores fica no repositório privado `gobox-consulta`, ramo `app-entregador`; o do GoBox Deck, no ramo `app-android`.

## Como os dados chegam

1. **Automático:** o navegador do S23 fica logado na Shopee SPX, no Mercado Livre (Places e Envios) e nos Correios. A extensão lê os pacotes a cada 3 minutos e envia ao site.
2. **À mão, se o S23 parar de ler:** painel › Início › *Importar relatório* (CSV ou XLSX), com prévia antes de confirmar.

Do comprador o site só guarda o código do pacote. O nome da loja que deixou o pacote fica guardado só para o relatório do painel (`src/clientes.js`).

## Publicar

Enviar para o ramo `consulta`. O S23 confere a cada 5 minutos (`~/atualizar.sh`), instala o que faltar e reinicia o que mudou.

```bash
npm ci
npm test
```

## Cuidados

- Senhas e chaves ficam só no `.env` do S23 (modelo em `.env.example`). Este repositório é público.
- O banco é `data/gobox.sqlite`: cópia diária em `data/copias/`, mais a cópia no Firebase (`src/persistencia.js`).
- Celular novo: `scripts/restaurar-s23.sh`. Passo a passo para o dono: `/admin/` › central › Manual.
- A consulta pública responde só pelo código exato, com limite por minuto.
- `exceljs` tem um alerta de segurança numa função que o sistema não usa (gerar ZIP).
