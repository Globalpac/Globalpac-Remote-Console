<!-- Padrão de README Globalpac (variante b). Guia: https://github.com/Globalpac/GLOBALPAC-DEVELOPMENT/tree/main/docs/padroes/readme -->
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/readme/banner-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="assets/readme/banner-light.svg">
    <img src="assets/readme/banner-light.svg" alt="Globalpac Console" width="900">
  </picture>
</p>

<p align="center">
  <b>Console web de administração do acesso remoto da Globalpac.</b><br>
  Lista de máquinas, downloads e PWA, com a marca Globalpac. Fork AGPL-3.0.
</p>

<p align="center">
  <img alt="NestJS" src="https://img.shields.io/badge/NestJS-24292f?style=flat-square&logo=nestjs&logoColor=white">
  <img alt="Docker" src="https://img.shields.io/badge/Docker-24292f?style=flat-square&logo=docker&logoColor=white">
  <img alt="Licença AGPL-3.0" src="https://img.shields.io/badge/licen%C3%A7a-AGPL--3.0-24292f?style=flat-square">
  <img alt="Idioma pt-BR" src="https://img.shields.io/badge/idioma-pt--BR-24292f?style=flat-square">
</p>

<p align="center">
  <a href="#como-rodar"><img src="assets/readme/btn-subir.svg" alt="Ir para as instruções de como subir com Docker" width="360"></a>
</p>

<p align="center">
  <a href="https://github.com/Globalpac/Globalpac-Remote"><img src="assets/readme/btn-remote.svg" alt="Abrir o repositório Globalpac-Remote (clientes)" width="260"></a>
  <a href="https://github.com/Globalpac/Globalpac-Remote-Console/issues/new/choose"><img src="assets/readme/btn-issue.svg" alt="Relatar um problema (abrir uma issue)" width="260"></a>
</p>

## ✨ Novidades recentes

Este sistema não publica versões numeradas. Os cards resumem as últimas PRs mergeadas, e o histórico completo está em [Pull requests](https://github.com/Globalpac/Globalpac-Remote-Console/pulls?q=is%3Apr+is%3Amerged).

<table>
  <tr>
    <td width="50%" valign="top"><b>🖥️ Lista de máquinas e downloads</b><br>O console lista as máquinas e oferece os downloads, como PWA (#2).</td>
    <td width="50%" valign="top"><b>🏷️ Marca Globalpac</b><br>Sem a marca d'água e sem os textos de outro fornecedor (#3).</td>
  </tr>
  <tr>
    <td width="50%" valign="top"><b>🧭 Menu mais limpo</b><br>Itens do menu lateral ocultos (#4).</td>
    <td width="50%" valign="top"><b>📜 AGPL-3.0</b><br>LICENSE adicionada e README sem credenciais padrão (#1).</td>
  </tr>
</table>

## O que é

Console web de administração do acesso remoto da Globalpac. É um fork AGPL-3.0 de [databk/rustdesk-console](https://github.com/databk/rustdesk-console) e [databk/rustdesk-console-web](https://github.com/databk/rustdesk-console-web). Veja [NOTICE.md](NOTICE.md).

- `backend/` — API NestJS
- `web/` — interface

Num banco vazio é criada uma conta de administrador. Defina a senha em `ADMIN_PASSWORD` antes do primeiro arranque e troque-a no primeiro acesso.

O idioma padrão é português (`pt-BR`). A marca d'água da tela é o nome do usuário logado.

Agenda compartilhada da TI, 2FA obrigatório e desligamento de quem sai: [backend/docs/agenda-compartilhada-ti.md](backend/docs/agenda-compartilhada-ti.md).

**Prévia da tela no app da TI (POC, em teste):** o app Globalpac da TI mostra a situação e uma miniatura da tela de uma máquina com o Globalpac Conecta, sem abrir conexão: no item **Prévia** do cartão (a cada clique, auditado) ou em miniatura automática no cartão (desligada por padrão; a auditoria grava só o ligar e o desligar, com a contagem). O Console só serve a API; não há tela web. Só o grupo `TI` com 2FA vê, a imagem fica só na memória por segundos. Detalhes em [backend/docs/previa-tela.md](backend/docs/previa-tela.md) ([Globalpac-Remote#20](https://github.com/Globalpac/Globalpac-Remote/issues/20)).

## Como rodar

### Subir

```bash
cp .env.example .env
# JWT_SECRET e ADMIN_PASSWORD
docker compose up -d --build
```

A interface fica na porta 21114. Este compose não sobe `hbbs` nem `hbbr`.

## Estrutura

```text
.
├── .github/workflows/  # CI e deploy
├── assets/readme/      # banner e botões deste README (SVG) e o gerador deles
├── backend/            # API NestJS
├── web/                # interface web
├── .env.example        # nomes das variáveis (sem valores)
├── docker-compose.yml  # serviços Docker Compose
├── LICENSE             # licença
└── NOTICE.md           # origem do código e licença
```

O console é um fork AGPL-3.0 de [databk/rustdesk-console](https://github.com/databk/rustdesk-console) e [databk/rustdesk-console-web](https://github.com/databk/rustdesk-console-web). Origem e licença no [NOTICE.md](NOTICE.md).

## Contribuir

- **Issues:** descreva o problema ou a proposta, o sistema afetado e como reproduzir. Nunca cole senhas, tokens ou valores de `.env`.
- **Branch:** `feature/nome-curto`, `fix/nome-curto` ou `docs/nome-curto`, em minúsculas e sem acentos. Não faça push direto na branch principal.
- **Commits:** [Conventional Commits](https://www.conventionalcommits.org/) (`feat(escopo): ...`, `fix(escopo): ...`, `docs(escopo): ...`).
- **Pull request:** resumo, como testar, migrations e variáveis novas, e checklist. Referencie a issue com `Refs #N`. Use `Closes #N` só quando o merge entrega tudo o que a issue pede.
- **Revisão:** pelo menos uma pessoa revisa antes do merge.
- **README:** siga o [padrão de README da Globalpac](https://github.com/Globalpac/GLOBALPAC-DEVELOPMENT/tree/main/docs/padroes/readme) e regenere os assets quando mudar a versão ou os botões.

---

<p align="center"><sub>© 2026 Globalpac</sub></p>
