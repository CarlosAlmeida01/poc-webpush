# POC Web Push

Esta POC demonstra o fluxo de notificacoes Web Push e SSE em ambiente local, usando Angular no frontend e Node.js com Express no backend.

O objetivo e validar:

- permissao de notificacao no navegador
- registro do service worker
- inscricao e remocao de inscritos
- envio de notificacoes Web Push
- envio de mensagens em tempo real via SSE
- acompanhamento de notificacoes recebidas pela interface

## Estrutura

- `client/`: aplicacao Angular responsavel pela interface da POC
- `server/`: API Express que gerencia inscritos, chaves VAPID, Web Push e SSE
- `server/data/`: arquivos locais usados para persistencia simples da POC

## Telas da POC

- `Cliente`: solicita permissao, registra o service worker e faz a inscricao do navegador
- `Server`: lista inscritos e envia push para todos ou apenas para endpoints selecionados
- `Server SSE`: envia mensagens em tempo real usando Server-Sent Events

## Como executar

```bash
npm install
npm run dev
```

Aplicacao web: `http://localhost:4200`  
API backend: `http://localhost:3001`

## Observacoes

- O arquivo `server/data/vapid.json` e gerado automaticamente na primeira execucao, se nao existir.
- O arquivo `server/data/subscriptions.json` guarda os inscritos da POC.
- Este projeto e uma prova de conceito, com persistencia local simples e foco em testes.
