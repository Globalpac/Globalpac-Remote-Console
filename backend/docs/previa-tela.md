# Prévia da tela antes de conectar (POC da Globalpac-Remote #20)

A TI vê, na lista de **Dispositivos**, uma miniatura da tela de uma máquina com o **Globalpac Conecta** e a situação dela (em uso, ociosa, tela bloqueada ou ninguém logado), sem abrir conexão. Decisão do Vitor: *"Prévia, sem clausula nova e a situação tbm"*. Refs [Globalpac-Remote#20](https://github.com/Globalpac/Globalpac-Remote/issues/20).

A parte do cliente (captura no Conecta) está no [Globalpac-Remote](https://github.com/Globalpac/Globalpac-Remote), em `docs/previa-tela.md`.

## Regras

| Regra | Como o Console garante |
|---|---|
| Só o grupo da TI vê | Conta ativa, no grupo de usuários `TI` (nome em `PREVIA_GRUPO_TI`, opcional), com **2FA** e `devices.view` no dispositivo. Vale também para o admin. Quem não pode não vê o botão; a API devolve 403 e grava `denied` na auditoria. |
| A imagem não fica guardada | Pedido e imagem só na memória do processo (`PreviaStoreService`). Pedido sem resposta some em 45 s; imagem pronta some em 15 s ou na primeira leitura, com o buffer zerado. Nada vai para banco, disco, log ou auditoria. Reiniciar o Console apaga tudo. |
| Cada prévia registrada | `previa.pedir` (quem, quando, máquina) antes de avisar a máquina; se a auditoria falhar, o pedido é desfeito (503). `previa.ver` quando a imagem é entregue, com a situação e se tinha imagem, sem os bytes. |

## API

| Rota | Quem | O que faz |
|---|---|---|
| `GET /api/remoto/previa/permissao` | logado | `{ permitido }`: a tela usa para mostrar ou esconder o botão |
| `POST /api/remoto/previa/:uuid` | TI | Abre o pedido (202, `{ pedido }`). Um por máquina por vez; 10 por minuto |
| `GET /api/remoto/previa/pedido/:pedido` | quem pediu | `aguardando`, `expirada` ou `pronta` com `situacao`, `ocioso_s` e `imagem` (`data:image/jpeg;base64,...`). Entrega uma vez só |
| `POST /api/remoto/previa/resposta` | Conecta (sem login) | `{ id, uuid, nonce, situacao, ocioso_s?, jpeg?, erro? }`. Só aceita o nonce de 32 bytes do pedido aberto daquela máquina. JPEG conferido (início e fim) e limitado a 60 KB |

O pedido chega à máquina pela **resposta do heartbeat** (`POST /api/heartbeat`), no campo `globalpac_preview: { nonce, largura: 320, qualidade: 50 }`, entregue uma vez. O RustDesk ignora campos que não conhece, então os outros clientes não mudam.

## Tela

- `web/src/pages/devices/columns.tsx`: botão **Prévia** (só para quem pode; desligado com a máquina offline).
- `web/src/pages/devices/components/PreviaModal.tsx`: pede, espera (consulta a cada 1,5 s, até 45 s), mostra a imagem e a situação. Fechar a janela descarta a imagem.
- `web/src/services/rustdesk-console/previa.ts`: chamadas da API.

## Servidor

Nada muda no nginx, nas portas nem no `hbbs`/`hbbr`: as rotas ficam em `/api/`, que o nginx já repassa. O Conecta manda a captura por HTTPS (`https://rustdesk.globalpac.com.br/api/remoto/previa/resposta`). O merge desta PR publica as imagens `latest` no GHCR pelo `images.yml`; atualizar a VPS é um passo à parte, com o ok do Vitor.

Variável nova (opcional): `PREVIA_GRUPO_TI`, nome do grupo de usuários que pode ver a prévia. Padrão `TI`.

## Dependência da #19

A [#19](https://github.com/Globalpac/Globalpac-Remote/issues/19) traz o login da TI com 2FA e o grupo da TI. Esta PR usa o mesmo grupo e o mesmo 2FA, mas não depende do merge da #19: o grupo `TI` e o 2FA já existem no Console. As duas PRs saem da `main` e não mexem nos mesmos arquivos.

## Testes

- `backend/src/modules/previa/*.spec.ts`: permissão por grupo, 2FA e escopo; auditoria de pedido, negação e entrega; nada gravado (a auditoria nunca recebe os bytes, a memória fica vazia depois da leitura e do TTL); heartbeat leva o pedido uma vez.
- `web/src/services/rustdesk-console/previa.test.ts` e `web/src/pages/devices/components/PreviaModal.test.tsx`.

## Lab

```bash
cd backend && npm run build
PORT=3120 DATA_DIR=/tmp/lab-previa JWT_SECRET=... ADMIN_PASSWORD=... node dist/main.js migrate
PORT=3120 DATA_DIR=/tmp/lab-previa JWT_SECRET=... ADMIN_PASSWORD=... node dist/main.js
```

Simule a máquina com `POST /api/heartbeat` (`id`, `uuid`, `ver`, `modified_at`), peça a prévia com uma conta do grupo TI com 2FA, mande o heartbeat de novo para pegar o `nonce` e responda em `/api/remoto/previa/resposta`.
