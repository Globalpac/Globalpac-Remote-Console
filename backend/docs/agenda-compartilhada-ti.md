# Agenda compartilhada da TI e 2FA obrigatório

Como deixar a TI conectar nas máquinas do funcionário **sem digitar a senha**, pela agenda (address book) compartilhada do Console. Refs [Globalpac-Remote#19](https://github.com/Globalpac/Globalpac-Remote/issues/19).

## Como funciona

1. Cada **Globalpac Conecta** (o Acesso instalado no PC do funcionário) gera uma senha de conexão aleatória e única. Ela não aparece na tela do PC.
2. O serviço do Conecta fala com o Console (`/api/heartbeat` e `/api/sysinfo`) **sem conta logada** e manda `preset-address-book-name`, `-alias` e `-password`. O Console coloca a máquina na agenda compartilhada com esse nome.
3. A TI entra no cliente completo **Globalpac** com usuário, senha e 2FA. O cliente puxa a agenda por `POST /api/ab/peers` e usa o campo `password` da máquina como senha compartilhada. Por isso a conexão sai sem digitar nada.
4. Quem não tem regra na agenda não a vê (lista vazia) e recebe `403` ao pedir as máquinas.

O nome da agenda que o Conecta envia é **`Globalpac Conecta`**. O Console compara sem diferenciar maiúsculas e minúsculas e sem espaços nas pontas, mas o resto do nome precisa ser igual.

## Pré-requisitos

- Console no ar atrás de **HTTPS**. O cliente grava `https://rustdesk.globalpac.com.br:21114`. A senha da máquina viaja no `sysinfo`, então nunca publique essa porta em `http` puro.
- O proxy precisa deixar passar `/api/heartbeat`, `/api/sysinfo`, `/api/login` e `/api/ab/*` para qualquer cliente. O heartbeat e o sysinfo não têm login (é como o RustDesk funciona).

## 1. Grupo da TI e usuários

Todas as rotas abaixo exigem um administrador. `$B` é a URL do Console com `/api` e `$T` é o token do administrador.

```bash
# grupo
curl -s -X POST "$B/user-groups" -H "Authorization: Bearer $T" -H 'Content-Type: application/json' \
  -d '{"name":"TI","note":"Equipe de TI"}'

# usuário já dentro do grupo (user_group_guid é o guid devolvido acima)
curl -s -X POST "$B/users" -H "Authorization: Bearer $T" -H 'Content-Type: application/json' \
  -d '{"name":"ti.exemplo","password":"<senha forte>","email":"ti.exemplo@example.test","user_group_guid":"<guid do grupo>"}'
```

Para mover quem já existe: `POST /api/user-groups/<guid>/users` com `{"user_guids":["..."]}`. Detalhes em [user-groups-api.md](user-groups-api.md).

## 2. Agenda compartilhada só para o grupo da TI

```bash
# cria a agenda (o dono é quem chama; use uma conta de administrador)
curl -s -X POST "$B/ab/shared/add" -H "Authorization: Bearer $T" -H 'Content-Type: application/json' \
  -d '{"name":"Globalpac Conecta","note":"Máquinas dos funcionários"}'

# libera para o grupo da TI. rule: 1 = leitura, 2 = leitura e escrita, 3 = controle total
curl -s -X POST "$B/ab/rule" -H "Authorization: Bearer $T" -H 'Content-Type: application/json' \
  -d '{"guid":"<guid da agenda>","group":"<guid do grupo TI>","rule":1}'
```

- Dê `rule: 1` ao grupo da TI. **Leitura já basta para conectar**: no laboratório, um usuário do grupo com `rule: 1` recebeu a senha no `POST /api/ab/peers` e foi recusado ao tentar apagar um aparelho ("Read-write permission required"). Reserve `2` ou `3` para poucos administradores.
- **Não crie regra `everyone`** nessa agenda. Confira com `GET /api/ab/rules?ab=<guid>&current=1&pageSize=100`: só deve existir a regra do grupo TI.
- Quem só está no grupo padrão não vê a agenda e recebe `403` nas máquinas. Mover alguém de grupo vale na hora, sem copiar regra.
- As máquinas entram sozinhas quando o Conecta envia o preset. A agenda e as tags precisam existir antes: o Console **não cria** agenda nem tag a partir do cliente.

## 3. 2FA obrigatório para a TI

O Console tem a opção por usuário `tfa_enforce`. Com ela ligada, o usuário não consegue desligar o 2FA, e o login do cliente passa a pedir o código (`tfa_check`).

**A ordem importa.** Se o usuário ainda não tiver o TOTP configurado quando a opção for ligada, o login devolve `{"type":"enforce_tfa"}` sem token. Nem o cliente RustDesk nem a interface web sabem tratar essa resposta, e sem token o usuário também não consegue configurar o 2FA. Faça assim:

1. O usuário entra uma vez (web ou cliente) e configura o 2FA: `POST /api/2fa/setup` e `POST /api/2fa/verify` com o código do app autenticador.
2. Só então o administrador liga a opção para o grupo todo:

```bash
curl -s -X PATCH "$B/users/batch/security" -H "Authorization: Bearer $T" -H 'Content-Type: application/json' \
  -d '{"user_guids":["<guid 1>","<guid 2>"],"tfa_enforce":true}'
```

Ligar a opção revoga as sessões abertas desses usuários; eles entram de novo com o código. Se alguém ficar preso em `enforce_tfa`, o administrador desliga a opção (`"tfa_enforce":false`) para ele, o usuário configura o 2FA e o administrador liga de novo.

Teste no laboratório (Console 1.10.0, `main` com a #6): o login sem 2FA devolveu `access_token`; depois do `verify` e do `tfa_enforce`, o login devolveu `tfa_check`, o segundo passo (`type: tfa_code`) devolveu `access_token`, e `DELETE /api/2fa` respondeu `400` ("The administrator requires 2FA to be enabled; it cannot be disabled").

## 4. Desligamento

`PATCH /api/users/batch/status` com `{"user_guids":["..."],"status":0}` corta o acesso na hora: o token em uso passa a dar `401` ("Token expired or revoked") e um novo login é recusado ("Account has been disabled"). Para tirar só o acesso à agenda, apague a regra do grupo ou mova o usuário para o grupo padrão.

## 5. Auditoria

Em **Auditoria > Console** (`GET /api/audits/console`) ficam o login (`auth.login`), cada leitura da agenda (`POST /api/ab/peers`, com quem e quando) e as mudanças de segurança. Quando o Conecta pede uma agenda ou uma tag que não existe, aparece `preset_address_book_missing` ou `preset_address_book_tag_missing`, com resultado negado e o motivo. A senha não entra no registro. A auditoria das conexões em si depende do servidor RustDesk (hbbs), não deste Console.

## Riscos conhecidos

- **Senha no banco.** A senha do preset fica em texto puro em `address_book_peers.password` (o cliente precisa desse valor para conectar). Proteja o banco e os backups como se fossem a senha de todas as máquinas. A listagem da tela (`GET /api/ab/peers`) e a auditoria não devolvem a senha; só o `POST /api/ab/peers` devolve, para quem tem regra na agenda.
- **Heartbeat e sysinfo sem login.** Qualquer cliente que alcance o Console pode se registrar como máquina. No laboratório, um segundo heartbeat com um ID numérico já existente e outro `uuid` criou um segundo registro com o mesmo ID. O sysinfo desse registro segue o mesmo caminho do preset da agenda (não testei esse passo). Reduza a exposição com firewall ou allowlist de origem no proxy, e confira a agenda de tempos em tempos.
- **Conta da TI vazada** dá acesso a todas as máquinas da agenda. Poucos administradores, 2FA obrigatório e desligamento rápido (item 4).

## Como validar (laboratório)

Suba o Console num `.env` local (nunca o da VPS) e confira, com `curl`, nesta ordem: login do cliente; heartbeat e `sysinfo` com o preset; o aparelho na agenda com o ID numérico do RustDesk (o banco guarda o `uuid` em `deviceId`); reenvio do `sysinfo` atualizando alias, nota e senha sem duplicar; agenda ou tag inexistente registrada na auditoria; usuário do grupo TI vendo a agenda e usuário de fora com lista vazia e `403`; `tfa_enforce` e desligamento como acima.
