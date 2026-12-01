#!/usr/bin/env node
// Gera os SVGs do README no padrão Globalpac (banner claro/escuro e botões).
// Sem dependências: só Node 18+. Uso:
//   node gerar-assets.mjs caminho/para/readme-assets.json
// O JSON fica versionado junto dos SVGs (assets/readme/readme-assets.json),
// então qualquer pessoa regenera tudo com um comando. Nada depende de host externo.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve, join } from "node:path";

const cfgPath = process.argv[2];
if (!cfgPath) {
  console.error("Uso: node gerar-assets.mjs readme-assets.json");
  process.exit(1);
}
const cfgDir = dirname(resolve(cfgPath));
const cfg = JSON.parse(readFileSync(cfgPath, "utf8"));
const out = resolve(cfgDir, cfg.saida ?? ".");
mkdirSync(out, { recursive: true });

const FONT = "-apple-system, 'Segoe UI', 'Helvetica Neue', Arial, sans-serif";
const esc = (s) =>
  String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// ---------- logo ----------
// Usa o SVG do projeto (sem o bloco <metadata>, que pode ser enorme). Sem logo: quadrado com a inicial.
function logoMarkup(x, y, size) {
  if (cfg.logo) {
    let svg = readFileSync(resolve(cfgDir, cfg.logo), "utf8");
    svg = svg.replace(/<metadata[\s\S]*?<\/metadata>/g, "").replace(/<\?xml[^>]*\?>/g, "");
    const vb = (svg.match(/viewBox="([^"]+)"/) ?? [, "0 0 512 512"])[1];
    const inner = svg.replace(/^[\s\S]*?<svg[^>]*>/, "").replace(/<\/svg>\s*$/, "");
    return `<svg x="${x}" y="${y}" width="${size}" height="${size}" viewBox="${vb}">${inner}</svg>`;
  }
  const letra = esc(cfg.nome.trim()[0].toUpperCase());
  return `<g><rect x="${x}" y="${y}" width="${size}" height="${size}" rx="${size * 0.25}" fill="#1f6feb"/>
<text x="${x + size / 2}" y="${y + size * 0.69}" font-family="${FONT}" font-size="${size * 0.55}" font-weight="800" fill="#fff" text-anchor="middle">${letra}</text></g>`;
}

// ---------- banner ----------
const TEMAS = {
  dark: {
    bg0: "#0b1220", bg1: "#16253f", borda: "#26364f", titulo: "#ffffff",
    pill: "#1f6feb", pillTexto: "#ffffff", brilho: "#3b82f6", brilhoOp: 0.28,
  },
  light: {
    bg0: "#f4f8ff", bg1: "#dfeaff", borda: "#c3d3f0", titulo: "#0b1b3a",
    pill: "#1f6feb", pillTexto: "#ffffff", brilho: "#60a5fa", brilhoOp: 0.35,
  },
};

function banner(tema) {
  const t = TEMAS[tema];
  const W = 1000, H = 240;
  const nome = cfg.nome;
  const tamTitulo = Math.min(76, Math.floor(690 / (nome.length * 0.58)));
  const versao = cfg.versao ? `v${String(cfg.versao).replace(/^v/, "")}` : null;
  const pillW = versao ? Math.round(versao.length * 20 + 52) : 0;
  const tituloY = versao ? 114 : 146; // linha de base do título
  const pillY = 134;
  const pill = versao
    ? `<rect x="236" y="${pillY}" width="${pillW}" height="56" rx="28" fill="${t.pill}"/>
<text x="${236 + pillW / 2}" y="${pillY + 39}" font-family="${FONT}" font-size="34" font-weight="700" fill="${t.pillTexto}" text-anchor="middle">${esc(versao)}</text>`
    : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(nome)}${versao ? " " + esc(versao) : ""}">
<title>${esc(nome)}${versao ? " " + esc(versao) : ""}</title>
<defs>
<linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${t.bg0}"/><stop offset="1" stop-color="${t.bg1}"/></linearGradient>
<radialGradient id="glow" cx="0.88" cy="0.1" r="0.7"><stop offset="0" stop-color="${t.brilho}" stop-opacity="${t.brilhoOp}"/><stop offset="1" stop-color="${t.brilho}" stop-opacity="0"/></radialGradient>
</defs>
<rect x="1" y="1" width="${W - 2}" height="${H - 2}" rx="24" fill="url(#bg)" stroke="${t.borda}" stroke-width="2"/>
<rect x="1" y="1" width="${W - 2}" height="${H - 2}" rx="24" fill="url(#glow)"/>
${logoMarkup(60, 50, 140)}
<text x="234" y="${tituloY}" font-family="${FONT}" font-size="${tamTitulo}" font-weight="800" fill="${t.titulo}" letter-spacing="-1">${esc(nome)}</text>
${pill}
</svg>
`;
}

// ---------- botões ----------
const ICONES = {
  windows: `<path fill="#fff" d="M3 5.5 11 4.4v7H3zM12 4.3 21 3v8.4h-9zM3 12.6h8v7L3 18.5zM12 12.6h9V21l-9-1.3z"/>`,
  linux: `<rect x="2.5" y="4" width="19" height="16" rx="3" fill="none" stroke="#fff" stroke-width="2"/><path d="m7 9 4 3-4 3M13 16h4" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`,
  download: `<path d="M12 3v12m0 0-5-5m5 5 5-5M4 20h16" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>`,
  globe: `<circle cx="12" cy="12" r="9" fill="none" stroke="#fff" stroke-width="2"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18" fill="none" stroke="#fff" stroke-width="2"/>`,
  book: `<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2zM4 21V5M8 7h7" fill="none" stroke="#fff" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`,
  issue: `<circle cx="12" cy="12" r="9" fill="none" stroke="#fff" stroke-width="2"/><circle cx="12" cy="12" r="1.8" fill="#fff"/>`,
};

function botao(b) {
  const prim = !!b.primario;
  const H = prim ? 68 : 58;
  const fs = prim ? 22 : 18;
  const fsd = prim ? 15 : 13;
  const ic = prim ? 30 : 26;
  const padL = prim ? 24 : 18;
  const textoW = Math.max(b.rotulo.length * fs * 0.6, (b.detalhe ?? "").length * fsd * 0.56);
  // Largura fixa por tipo (principal 360, secundário 250), para os botões ficarem alinhados e do mesmo tamanho.
  const W = b.largura ?? (prim ? 360 : 260);
  if (padL + ic + 14 + textoW + padL > W) {
    console.warn(`aviso: o texto do botão "${b.id}" pode não caber em ${W}px. Encurte o rótulo/detalhe ou passe "largura".`);
  }
  const tx = padL + ic + 14;
  const icone = ICONES[b.icone ?? "download"] ?? ICONES.download;
  const fill = prim ? "url(#p)" : "#1c2535";
  const borda = prim ? "#0b4fc2" : "#3a4a68";
  const y1 = b.detalhe ? H / 2 - 3 : H / 2 + fs * 0.35;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(b.rotulo)}${b.detalhe ? " (" + esc(b.detalhe) + ")" : ""}">
<title>${esc(b.rotulo)}${b.detalhe ? " (" + esc(b.detalhe) + ")" : ""}</title>
<defs><linearGradient id="p" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2f81f7"/><stop offset="1" stop-color="#1558d6"/></linearGradient></defs>
<rect x="1" y="1" width="${W - 2}" height="${H - 2}" rx="${prim ? 14 : 12}" fill="${fill}" stroke="${borda}" stroke-width="2"/>
<g transform="translate(${padL} ${(H - ic) / 2}) scale(${ic / 24})">${icone}</g>
<text x="${tx}" y="${y1}" font-family="${FONT}" font-size="${fs}" font-weight="700" fill="#fff">${esc(b.rotulo)}</text>
${b.detalhe ? `<text x="${tx}" y="${H / 2 + fsd + 1}" font-family="${FONT}" font-size="${fsd}" fill="${prim ? "#dbe8ff" : "#9fb0cc"}">${esc(b.detalhe)}</text>` : ""}
</svg>
`;
}

const gravados = [];
for (const tema of ["dark", "light"]) {
  const f = join(out, `banner-${tema}.svg`);
  writeFileSync(f, banner(tema));
  gravados.push(f);
}
for (const b of cfg.botoes ?? []) {
  const f = join(out, `btn-${b.id}.svg`);
  writeFileSync(f, botao(b));
  gravados.push(f);
}
console.log(gravados.map((f) => "gerado " + f).join("\n"));
