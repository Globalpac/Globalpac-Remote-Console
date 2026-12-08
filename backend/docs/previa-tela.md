# Prévia da tela no app da TI (API do Console)

A TI vê, no app **Globalpac** (cliente completo), uma miniatura da tela de uma máquina com o **Globalpac Conecta** e a situação dela (em uso, ociosa, tela bloqueada ou ninguém logado), sem abrir conexão. O Console **não tem tela** para isso: ele só serve a API que o app usa. Refs [Globalpac-Remote#20](https://github.com/Globalpac/Globalpac-Remote/issues/20).

A tela e a captura estão no [Globalpac-Remote](https://github.com/Globalpac/Globalpac-Remote), em `docs/previa-tela.md`.

## Dois modos no app

| Modo | Como é | O que a auditoria grava |
|---|---|---|
| **Clique** (padrão) | Item **Prévia** no menu do cartão abre uma janela com a imagem e a situação | Cada pedido (`previa.pedir`) e cada visualização (`previa.ver`), com `modo: clique` |
| **Automático** | Miniatura no cartão de cada máquina da agenda, atualizada a cada 15 s, só dos cartões visíveis, até 12 por vez. Vem **desligada**; cada pessoa da TI liga a sua e o app guarda a escolha | Um evento ao ligar (`previa.auto.ligar`) e outro ao desligar (`previa.auto.desligar`), com quem fez e a contagem de capturas. **Nenhum evento por captura** |

## Regras

| Regra | Como o Console garante |
|---|---|
| Só o grupo da TI vê | Conta ativa, no grupo de usuários `TI` (nome em `PREVIA_GRUPO_TI`, opcional), com **2FA** e `devices.view` na máquina. Vale também para o admin. Conferido **a cada pedido**, inclusive em cada lote; quem não pode recebe 403 e a negação fica na auditoria. |
| A imagem não fica guardada | Pedido e imagem só na memória do processo. Pedido sem resposta some em 45 s; imagem pronta some em 15 s ou na primeira leitura, com o buffer zerado. Nada vai para banco, disco, log ou auditoria. Reiniciar o Console apaga tudo. |
| Tela bloqueada ou ninguém logado | O Conecta manda só a situação, sem imagem. |
| O `device_uuid` não vaza | O UUID do dispositivo identifica a máquina no heartbeat (que não tem login). Por isso `/api/ab/peers` só devolve `device_uuid` para quem passa na regra da TI (grupo + 2FA); para os outros o campo não existe. |
| Auditoria do automático nunca fica pela metade | Sem o evento de ligar não há sessão (503). Sessão que ninguém desligou (app fechado, rede caiu) é encerrada depois de 5 min sem pedidos e o `desligar` é gravado com `motivo: expirou`; ao encerrar o Console, as abertas viram `motivo: console_encerrou`. |

## API

| Rota | Quem | O que faz |
|---|---|---|
| `GET /api/remoto/previa/permissao` | logado | `{ permitido }`: o app usa para mostrar ou esconder a prévia |
| `POST /api/ab/peers` e `GET /api/ab/peers` | logado | Passaram a trazer `online` (heartbeat no último minuto) e, para a TI, `device_uuid` |
| `POST /api/remoto/previa/:uuid` | TI | **Modo clique.** Corpo opcional `{ modo: 'clique' }`. Abre o pedido (202, `{ pedido, modo }`) e audita `previa.pedir`. 10 por minuto |
| `GET /api/remoto/previa/pedido/:pedido` | quem pediu | `aguardando`, `expirada` ou `pronta` com `situacao`, `ocioso_s` e `imagem` (`data:image/jpeg;base64,...`). Entrega uma vez só e audita `previa.ver`. Pedido do automático dá 409 |
| `POST /api/remoto/previa/auto/ligar` | TI | **Modo automático.** Devolve `{ sessao, nova, intervalo_s: 15, max_cartoes: 12 }`. Ligar de novo com a sessão aberta devolve a mesma, sem evento novo. 10 por minuto |
| `POST /api/remoto/previa/auto/lote` | TI | `{ sessao, maquinas: [device_uuid, ...] }`, de 1 a 12. Devolve `{ pedidos: [{ maquina, pedido }], negadas, ocupadas }`. Um pedido aberto por máquina; 30 por minuto |
| `POST /api/remoto/previa/auto/resultados` | TI | `{ sessao, pedidos: [...] }`, até 12. Devolve `resultados` com `status` (`aguardando`, `pronta`, `expirada`, `invalida`), `situacao`, `ocioso_s`, `imagem`. Cada imagem sai uma vez só e entra na contagem. 240 por minuto |
| `POST /api/remoto/previa/auto/desligar` | dono da sessão | `{ sessao }`. Grava `previa.auto.desligar` com `capturas`, `com_imagem`, `lotes`, `duracao_s` e `motivo`. Repetir devolve `ja_encerrada` |
| `POST /api/remoto/previa/resposta` | Conecta (sem login) | `{ id, uuid, nonce, situacao, ocioso_s?, jpeg?, erro? }`. Só aceita o nonce de 32 bytes do pedido aberto daquela máquina. JPEG conferido e limitado a 60 KB |

O pedido chega à máquina pela **resposta do heartbeat** (`POST /api/heartbeat`), no campo `globalpac_preview: { nonce, largura: 320, qualidade: 50 }`, entregue uma vez. O RustDesk ignora campos que não conhece, então os outros clientes não mudam. Como o heartbeat roda a cada ~15 s, a imagem chega até ~15 s depois do pedido.

O parâmetro `modo` (`clique` ou `auto`) vai para a auditoria. `modo: auto` no pedido avulso só vale com uma sessão ligada; sem ela é 409. Se a TI clica em **Prévia** numa máquina que o automático já pediu, o pedido passa a ser do clique e a visualização é auditada.

### Limites de pedidos

Os limites são por IP (o `DeviceThrottlerGuard` usa o IP quando o corpo não tem `id`, `uuid` ou `deviceId`). Com a TI toda atrás do mesmo IP, eles se somam. Um app no automático gasta ~4 lotes e ~30 buscas por minuto, por isso `auto/lote` e `auto/resultados` têm limite próprio, maior que o do clique. O limite global de pedidos abertos é 200 (`PREVIA_MAX_PEDIDOS`).

## Servidor

Nada muda no nginx, nas portas nem no `hbbs`/`hbbr`: as rotas ficam em `/api/`, que o nginx já repassa. O Conecta manda a captura por HTTPS (`https://rustdesk.globalpac.com.br/api/remoto/previa/resposta`). O merge desta PR publica as imagens `latest` no GHCR pelo `images.yml`; atualizar a VPS é um passo à parte, com o ok do Vitor.

Variável nova (opcional): `PREVIA_GRUPO_TI`, nome do grupo de usuários que pode ver a prévia. Padrão `TI`.

## Testes

- `backend/src/modules/previa/*.spec.ts`: permissão por grupo, 2FA e escopo; auditoria de pedido, negação e entrega no clique; no automático, um evento ao ligar e outro ao desligar com a contagem, nenhum por captura, sessão de outra pessoa recusada, expiração auditada; nada gravado (a auditoria nunca recebe os bytes, a memória fica vazia depois da leitura e do TTL); heartbeat leva o pedido uma vez.
- `backend/src/modules/address-book/services/address-book-peer.service.spec.ts`: `online`, `device_uuid` só para a TI e a listagem sem a senha de conexão.

## Lab

```bash
cd backend && npm run build
PORT=3120 DATA_DIR=/tmp/lab-previa JWT_SECRET=... ADMIN_PASSWORD=... node dist/main.js migrate
PORT=3120 DATA_DIR=/tmp/lab-previa JWT_SECRET=... ADMIN_PASSWORD=... node dist/main.js
```

Simule a máquina com `POST /api/heartbeat` (`id`, `uuid`, `ver`, `modified_at`). Entre com uma conta do grupo TI com 2FA (`POST /api/login`, depois `type: tfa_code` com o `secret` da resposta), chame `auto/ligar`, `auto/lote`, mande o heartbeat de novo para pegar o `nonce`, responda em `/api/remoto/previa/resposta` e busque em `auto/resultados`.
