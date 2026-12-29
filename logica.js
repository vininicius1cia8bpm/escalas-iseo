// logica.js — regras do programa (sem tela). Usado pelo app e testado em Node.

export const MESES_TIT = ['JANEIRO', 'FEVEREIRO', 'MARÇO', 'ABRIL', 'MAIO', 'JUNHO', 'JULHO', 'AGOSTO', 'SETEMBRO', 'OUTUBRO', 'NOVEMBRO', 'DEZEMBRO'];
const CONECTIVOS = new Set(['DE', 'DA', 'DO', 'DAS', 'DOS', 'E']);

// ---------- utilitários ----------
export function norm(s) {
  return String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
}
const pad = n => String(n).padStart(2, '0');
const iso = (a, m, d) => `${a}-${pad(m)}-${pad(d)}`;
function dataValida(a, m, d) {
  const dt = new Date(Date.UTC(a, m - 1, d));
  return dt.getUTCFullYear() === a && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}
export function fmtDataBR(isoStr) {
  if (!isoStr) return '';
  const [a, m, d] = isoStr.split('-');
  return `${d}/${m}/${a}`;
}
export function fmtRg(v) {
  const d = String(v ?? '').replace(/\D/g, '');
  if (d.length < 4) return String(v ?? '').trim();
  return d.slice(0, -1).replace(/\B(?=(\d{3})+(?!\d))/g, '.') + '-' + d.slice(-1);
}

// ---------- posto / graduação ----------
const POSTO_MAP = new Map(Object.entries({
  'CEL': 'CEL', 'CORONEL': 'CEL', 'TC': 'TC', 'TEN CEL': 'TC', 'TENENTE CORONEL': 'TC', 'MAJ': 'MAJ', 'MAJOR': 'MAJ',
  'CAP': 'CAP', 'CAPITAO': 'CAP', '1 TEN': '1 TEN', '1TEN': '1 TEN', '1 TENENTE': '1 TEN', '2 TEN': '2 TEN', '2TEN': '2 TEN',
  '2 TENENTE': '2 TEN', 'TEN': 'TEN', 'ASP': 'ASP', 'ASPIRANTE': 'ASP', 'ST': 'ST', 'SUBTEN': 'ST', 'SUB TEN': 'ST',
  'SUBTENENTE': 'ST', '1 SGT': '1 SGT', '1SGT': '1 SGT', '2 SGT': '2 SGT', '2SGT': '2 SGT', '3 SGT': '3 SGT', '3SGT': '3 SGT',
  'SGT': 'SGT', 'SARGENTO': 'SGT', 'CB': 'CB', 'CABO': 'CB', 'SD': 'SD', 'SOLDADO': 'SD',
}));
const POSTO_ORDEM = { CEL: 1, TC: 2, MAJ: 3, CAP: 4, '1 TEN': 5, '2 TEN': 6, TEN: 6, ASP: 7, ST: 8, '1 SGT': 9, '2 SGT': 10, SGT: 10, '3 SGT': 11, CB: 12, SD: 13 };

const ehQuadro = w => /^Q[OPC][A-Z]{1,5}(-[A-Z]{1,2})?$/i.test(w) || /^RR$/i.test(w); // QPMP-C, QOAPM... e "RR" (reserva remunerada)

export function fmtPosto(txt) {
  return String(txt ?? '').trim().toUpperCase().replace(/\s+/g, ' ').replace(/^(\d)\s*[ºO°]?\s*(SGT|TEN)\b/, '$1º $2');
}
export function pgDe(posto) {
  const w = String(posto ?? '').trim().split(/\s+/);
  return POSTO_MAP.get(norm((w[0] || '') + ' ' + (w[1] || ''))) || POSTO_MAP.get(norm(w[0] || '')) || null;
}

// ---------- datas e horas ----------
export function extrairDatas(texto, anoCtx, exigeAno = false) {
  const out = [];
  const re = /(^|[^\d])(\d{1,2})\s*[\/.\-]\s*(\d{1,2})(?:\s*[\/.\-]\s*(\d{4}|\d{2}))?(?!\d)/g;
  let m;
  while ((m = re.exec(String(texto ?? '')))) {
    const d = +m[2], mo = +m[3];
    if (exigeAno && !m[4]) continue;
    const a = m[4] ? (m[4].length === 2 ? 2000 + +m[4] : +m[4]) : anoCtx;
    if (a && mo >= 1 && mo <= 12 && d >= 1 && d <= 31 && dataValida(a, mo, d)) out.push(iso(a, mo, d));
  }
  return [...new Set(out)];
}

// horário no texto: aceita "18:00H ÀS 02:00H", "18H ÀS 02H", "18h30 às 02h30", "19:00 - 03:00", "17h à 01h"...
// (cada hora precisa de ":" ou "h", para não confundir com datas como 08-11-2026)
const T_HORA = '(\\d{1,2})(?:[:hH](\\d{2})?)(?:\\s*[hH](?![A-Za-z]))?';
const SEP_HORA = '\\s*(?:[aàá]s|[aàá]|ate|até|-|–|—)\\s*';
const reHoraG = () => new RegExp(T_HORA + SEP_HORA + T_HORA, 'gi');
const ehData = c => /\d{1,2}\s*[\/.-]\s*\d{1,2}\s*[\/.-]\s*\d{2,4}/.test(c);
export function detectarHoras(nome, linhas) {
  const ok = h => h === 6 || h === 8 || h === 12;
  // 1) pelo horário ("18:00H ÀS 02:00H" = 8 horas). Olha primeiro as linhas de cabeçalho com data; se não houver, as primeiras linhas.
  const durDe = cs => {
    const r = [];
    for (const c of cs) for (const x of c.join(' ').matchAll(reHoraG())) {
      if (+x[1] > 24 || +x[3] > 24) continue;
      const ini = +x[1] * 60 + +(x[2] || 0), fim = +x[3] * 60 + +(x[4] || 0);
      let mins = (fim - ini + 1440) % 1440; if (mins === 0) mins = 1440;
      const h = mins / 60, perto = [6, 8, 12].find(v => Math.abs(h - v) <= 0.5); // tolera 01:59 em vez de 02:00
      if (perto) r.push(perto);
    }
    return [...new Set(r)];
  };
  let du = durDe(linhas.filter(c => ehData(c.join(' ')) && !/IMPRESS|EMITID|GERAD/i.test(c.join(' '))));
  if (!du.length) du = durDe(linhas.slice(0, 80));
  if (du.length === 1 && ok(du[0])) return du[0];
  // 2) pelo texto ("8 horas", "12h")
  const re = /(?:^| )0?(6|8|12) ?(?:H|HS|HRS|HORAS?)(?= |$)/g;
  const fn = [...norm(nome).matchAll(re)].map(x => +x[1]);
  if (new Set(fn).size === 1) return fn[0];
  const tx = [...norm(linhas.slice(0, 40).map(c => c.join(' ')).join(' ')).matchAll(re)].map(x => +x[1]);
  const u = [...new Set(tx)];
  return u.length === 1 ? u[0] : null;
}

// A cota vem da linha "ISEO <OPERAÇÃO> - 8º BPM - COLATINA - 1ª CIA ..." (ex.: ISEO FORÇA E PRESENÇA - ...).
export function detectarOperacao(linhas) {
  const textos = linhas.slice(0, 80).map(c => c.join(' ').replace(/\s+/g, ' ').trim());
  for (const t of textos.slice(0, 25)) {
    let m = t.match(/^ISEO\s+(.+?)\s+-\s+\d+\s*[ºo°]?\s*BPM/i);
    if (!m) m = t.match(/^ISEO\s+([^\d].*?)(?:\s+-\s+|$)/i);
    if (m && m[1].trim()) return m[1].trim();
  }
  // plano A2: cabeçalho sem a palavra ISEO (ex.: "FORÇA E PRESENÇA - 8º BPM - COLATINA - 1ª CIA"), logo depois de "ESCALA ISEO nnnn"
  for (let i = 1; i < Math.min(textos.length, 25); i++) {
    if (!/^ESCALA\s+ISEO\s+\d+/i.test(textos[i - 1])) continue;
    const m = textos[i].match(/^(?!POL[IÍ]CIA|OITAVO|[0-9])(.{3,60}?)\s+-\s+\d+\s*[ºo°]?\s*BPM/i);
    if (m && m[1].trim()) return m[1].trim();
  }
  // plano B: nome da operação citado nas orientações
  for (const t of textos) {
    const m = t.match(/Nome da Opera[cç][aã]o\s*[“"'‘]([^”"'’]+)[”"'’]/i);
    if (m) return m[1].trim();
  }
  return '';
}
// operação de uma escala já salva: o que foi lido na escala; senão relê o texto guardado; senão pega do nome do arquivo
// (ex.: "ESCALA ISEO 22-11-2026 - FORÇA E PRESENÇA - 18H.pdf" -> FORÇA E PRESENÇA)
export function operacaoDaEscala(e) {
  if (String(e.operacao || '').trim()) return String(e.operacao).trim();
  const lida = e.texto ? detectarOperacao(textoParaLinhas(e.texto)) : '';
  if (lida) return lida;
  const m = String(e.nome || '').match(/\d{1,2}[-_.]\d{1,2}[-_.]\d{2,4}\s*[-–]\s*(.+?)(?:\s+[-–]\s+|\.\w{2,4}$)/);
  return m ? m[1].trim() : '';
}
// nome da cota criada automaticamente: só o nome da operação (ex.: FORÇA E PRESENÇA), valendo para qualquer carga horária
export const nomeCotaAuto = (operacao) => String(operacao).toUpperCase();

// ---------- leitura de PDF (itens do pdf.js -> linhas de células) ----------
export function itensPdfParaLinhas(items) {
  // marca d'água de assinatura digital: o CPF de quem assinou (123.456.789-00) é repetido pela página inteira e,
  // quando cai na altura de uma linha, gruda no nome/RG do militar e a linha deixa de ser lida. Fora da leitura.
  const it = items.filter(i => i.str && i.str.trim() !== '' && !/^\s*\d{3}\.\d{3}\.\d{3}-\d{2}\s*$/.test(i.str)).map(i => ({ s: i.str, x: i.transform[4], y: i.transform[5], w: i.width || 0 }));
  it.sort((a, b) => b.y - a.y || a.x - b.x);
  const rows = [];
  for (const i of it) {
    const r = rows[rows.length - 1];
    if (r && Math.abs(r.y - i.y) <= 3) r.items.push(i); else rows.push({ y: i.y, items: [i] });
  }
  return rows.map(r => {
    r.items.sort((a, b) => a.x - b.x);
    const cells = []; let cur = '', end = null;
    for (const i of r.items) {
      const gap = end === null ? 0 : i.x - end;
      if (end !== null && gap > 8) { cells.push(cur.trim()); cur = i.s; }
      else cur += (end !== null && gap > 1 && !cur.endsWith(' ') && !i.s.startsWith(' ') ? ' ' : '') + i.s;
      end = i.x + i.w;
    }
    cells.push(cur.trim());
    return cells.filter(c => c !== '');
  });
}
export const linhasParaTexto = linhas => linhas.map(c => c.join(' | ')).join('\n');
export const textoParaLinhas = t => String(t || '').split('\n').map(l => l.split(' | '));

// ---------- leitura da escala ----------
// célula que parece um RG: só números/pontos/hífen, com 5 a 8 dígitos (ex.: 208888 ou 20.888-8)
const rgLike = s => /^[\d.\-\s]+$/.test(String(s).trim()) && (() => { const n = String(s).replace(/\D/g, '').length; return n >= 5 && n <= 8; })();
const RG_RE = { test: s => rgLike(s) };

function analisarMilitar(cells) {
  const c = cells.map(x => String(x ?? '').trim());
  let i = 0;
  while (i < c.length && (c[i] === '' || /^\d{1,4}[.)º°]?$/.test(c[i]))) i++;
  if (i >= c.length) return null;
  const p = c[i].split(/\s+/);
  let k, pg;
  const dois = p[1] !== undefined ? POSTO_MAP.get(norm(p[0] + ' ' + p[1])) : null;
  if (dois) { pg = dois; k = 2; }
  else if (POSTO_MAP.has(norm(p[0]))) { pg = POSTO_MAP.get(norm(p[0])); k = 1; }
  else return null;
  while (k < p.length && ehQuadro(p[k])) k++;
  const posto = fmtPosto(p.slice(0, k).join(' '));
  let nomeTxt = p.slice(k).join(' ');
  let rg = '';
  const colado = s => s.match(/^(.*[A-Za-zÀ-ÿ])\s+([\d.\-]{5,12})$/); // "NOME 235818" na mesma célula
  const dig = s => s.replace(/\D/g, '');
  if (nomeTxt) { const m = colado(nomeTxt); if (m && rgLike(m[2])) { nomeTxt = m[1]; rg = dig(m[2]); } }
  // procura o RG (célula numérica) e o nome nas células seguintes, mesmo com colunas no meio.
  // Se houver mais de uma célula de texto antes do RG (ex.: uma coluna "função"), o nome é a que tem mais palavras.
  const resto = c.slice(i + 1).filter(x => x !== '').slice(0, 6);
  const candidatos = [];
  for (const cel of resto) {
    if (rgLike(cel)) { if (!rg) { rg = dig(cel); } if (nomeTxt || candidatos.length) break; continue; }
    const m = colado(cel);
    if (m && rgLike(m[2])) { candidatos.push(m[1]); if (!rg) rg = dig(m[2]); break; }
    if (!/\d/.test(cel)) candidatos.push(cel);
    if (rg && candidatos.length) break;
  }
  if (!nomeTxt && candidatos.length) {
    const palavras = s => s.trim().split(/\s+/).length;
    nomeTxt = rg ? candidatos.reduce((melhor, s) => (palavras(s) > palavras(melhor) ? s : melhor)) : candidatos[0];
  }
  // marcas entre parênteses depois do nome, como (M) e (TR): saem do nome e ficam guardadas à parte
  const marcas = [...nomeTxt.matchAll(/\(\s*([A-ZÇ]{1,3})\s*\)/gi)].map(m => `(${m[1].toUpperCase()})`).join(' ');
  nomeTxt = nomeTxt.replace(/\(\s*[A-ZÇ]{1,3}\s*\)/gi, ' ').replace(/\s+/g, ' ').trim();
  if (!nomeTxt || /\d/.test(nomeTxt)) return null;
  if (!rg && norm(nomeTxt).split(' ').length < 2) return null;
  return { pg, posto, postoOrig: p.slice(0, k).join(' ').toUpperCase(), nome: nomeTxt.toUpperCase(), marcas, rg };
}

// linha que começa com posto/graduação e tem um nome, mas que analisarMilitar não aceitou (possível militar não lido)
function pareceMilitar(cells) {
  const c = cells.map(x => String(x ?? '').trim());
  let i = 0;
  while (i < c.length && (c[i] === '' || /^\d{1,4}[.)º°]?$/.test(c[i]))) i++;
  if (i >= c.length) return false;
  const p = c[i].split(/\s+/);
  const posto = (p[1] !== undefined && POSTO_MAP.has(norm(p[0] + ' ' + p[1]))) || POSTO_MAP.has(norm(p[0]));
  if (!posto) return false;
  // o que vem depois do posto (e do quadro, ex.: QPMP-C) deve ter pelo menos duas palavras de nome
  const resto = [p.slice(1).join(' '), ...c.slice(i + 1)].join(' ').replace(/\bQ[A-Z]{1,4}(-[A-Z])?\b/g, ' ').replace(/\bPM\b/g, ' ');
  return (resto.match(/\p{L}{3,}/gu) || []).length >= 2;
}
const IGNORAR_DATA = /IMPRESS|EMITID|GERAD/;
const RE_HORARIO = new RegExp(T_HORA + SEP_HORA + T_HORA, 'i');
const fmtHora = (h, m) => String(+h).padStart(2, '0') + 'h' + (m && m !== '00' ? m : '');
// "18:00H ÀS 02:00H" -> "18h às 02h"
export function horarioDoTexto(txt) {
  const m = String(txt).match(RE_HORARIO);
  return m && +m[1] < 24 && +m[3] < 24 ? `${fmtHora(m[1], m[2])} às ${fmtHora(m[3], m[4])}` : '';
}

// Alguns PDFs trazem, depois da escala de ISEO, a "ESCALA DE SERVIÇO DIA ..." da companhia anexada (outro documento,
// com outros militares e outras datas). Só a escala de ISEO vale: corta a leitura onde o anexo começa.
export function cortarAnexos(linhas) {
  const txt = c => c.join(' ').replace(/\s+/g, ' ').trim();
  let i0 = -1;
  for (let i = 0; i < linhas.length; i++) {
    if (i > 5 && /^ESCALA DE SERVI[ÇC]O DIA\b/i.test(txt(linhas[i])) && linhas.slice(0, i).some(c => /ESCALA ISEO\s*\d/i.test(txt(c)))) { i0 = i; break; }
  }
  if (i0 < 0) return linhas;
  let corte = i0;
  for (let j = i0 - 1; j >= Math.max(0, i0 - 6); j--) if (/^(ESTADO DO ESP|IMPRESSO EM)/i.test(txt(linhas[j]))) corte = j; // cabeçalho do anexo
  return linhas.slice(0, corte);
}

export function parseEscala({ nome, linhas }) {
  const totalLinhas = linhas.length;
  linhas = cortarAnexos(linhas);
  const avisos = [];
  if (linhas.length < totalLinhas) avisos.push(`Ignorei o anexo “Escala de serviço” que vem no fim do PDF (${totalLinhas - linhas.length} linhas): só vale a escala de ISEO.`);
  const horas = detectarHoras(nome, linhas);
  const operacao = detectarOperacao(linhas);
  const dNome = extrairDatas(nome, null);
  const anoCtx = (dNome[0] || '').slice(0, 4) * 1 || (() => {
    for (const c of linhas.slice(0, 40)) { const d = extrairDatas(c.join(' '), null); if (d.length) return +d[0].slice(0, 4); }
    return new Date().getFullYear();
  })();
  let dataAtual = dNome.length === 1 ? dNome[0] : null;
  let horarioAtual = '';
  // Só vale como data da escala: a do cabeçalho (linha com dia da semana, horário ou "DATA") e as de dentro da linha do militar
  // quando trazem o ano. Datas soltas no texto (portarias, planos, "01/02/2026"...) e datas muito distantes do nome do arquivo são ignoradas.
  const ignoradas = new Set();
  const dist = (a, b) => Math.abs((Date.parse(a) - Date.parse(b)) / 864e5);
  const plausivel = d => !dNome.length || dNome.some(n => dist(n, d) <= 31);
  const CABECALHO = /\b(SEGUNDA|TERCA|QUARTA|QUINTA|SEXTA|SABADO|DOMINGO|FEIRA|DATA)\b/;
  // datas que podem ser de militar: as do nome do arquivo e as dos cabeçalhos de data (rodapés, assinaturas e carimbos ficam de fora)
  const datasValidas = new Set(dNome);
  for (const cells of linhas) {
    const l = cells.join(' | ');
    if (analisarMilitar(cells) || IGNORAR_DATA.test(norm(l)) || !(CABECALHO.test(norm(l)) || horarioDoTexto(l))) continue;
    for (const d of extrairDatas(l, anoCtx)) if (plausivel(d)) datasValidas.add(d);
  }
  const entradas = [], vistos = new Set(), repetidos = [], naoLidos = [];
  for (const cells of linhas) {
    const linha = cells.join(' | ');
    if (!linha.trim()) continue;
    const mil = analisarMilitar(cells);
    if (mil) {
      const sem = cells.filter(x => !RG_RE.test(String(x).trim())).join(' | ');
      const semCarimbo = sem.replace(/\d{1,2}\s*[\/.-]\s*\d{1,2}\s*[\/.-]\s*\d{2,4}\s+\d{1,2}:\d{2}(?::\d{2})?/g, ' '); // "05/11/2026 15:09" = carimbo, não é data de escala
      const dl = extrairDatas(semCarimbo, anoCtx, true).filter(d => { const ok = datasValidas.size ? datasValidas.has(d) : plausivel(d); if (!ok && !plausivel(d)) ignoradas.add(d); return ok; });
      const data = dl.length === 1 ? dl[0] : dataAtual;
      const chave = (mil.rg || norm(mil.nome)) + '|' + data;
      if (vistos.has(chave)) { repetidos.push(`${mil.nome}${data ? ' (' + fmtDataBR(data) + ')' : ''}`); continue; }
      vistos.add(chave);
      entradas.push({ posto: mil.posto, postoOrig: mil.postoOrig, nome: mil.nome, marcas: mil.marcas, rg: mil.rg, data, horario: horarioAtual });
    } else if (!IGNORAR_DATA.test(norm(linha))) {
      if (pareceMilitar(cells)) naoLidos.push(linha.replace(/\s+/g, ' ').slice(0, 90));
      const cab = CABECALHO.test(norm(linha)) || !!horarioDoTexto(linha);
      const d = cab ? extrairDatas(linha, anoCtx) : [];
      if (d.length === 1 && !plausivel(d[0])) { ignoradas.add(d[0]); }
      else if (d.length === 1) { dataAtual = d[0]; const h = horarioDoTexto(linha); if (h) horarioAtual = h; }
      else if (!horarioAtual) horarioAtual = horarioDoTexto(linha);
    }
  }
  // sem horário no texto: usa a hora inicial do nome do arquivo (ex.: "... - 18H.pdf") + a duração da escala
  const fn = norm(nome).match(/(?:^| )(\d{1,2}) ?H(?:S|RS)?(?= |$|\.)/);
  if (horas && fn && +fn[1] < 24) { const fim = (+fn[1] + horas) % 24; for (const e of entradas) if (!e.horario) e.horario = `${fmtHora(fn[1])} às ${fmtHora(fim)}`; }
  if (naoLidos.length) avisos.push(`ATENÇÃO: ${naoLidos.length} linha(s) com cara de militar NÃO foi/foram lida(s) e não entra(m) na contagem: ${naoLidos.slice(0, 4).map(x => '“' + x + '”').join('; ')}${naoLidos.length > 4 ? '…' : ''}. Confira o PDF e acrescente à mão em “Ver/editar”.`);
  if (repetidos.length) avisos.push(`ATENÇÃO: ${repetidos.length} militar(es) aparece(m) mais de uma vez na mesma data e foi/foram contado(s) uma vez só: ${repetidos.slice(0, 4).join('; ')}. Se ele cumpriu dois serviços, acrescente à mão.`);
  if (ignoradas.size) avisos.push(`Ignorei a(s) data(s) ${[...ignoradas].map(fmtDataBR).join(', ')}: não combinam com a data do nome do arquivo.`);
  if (!entradas.length) avisos.push('Não encontrei militares nesta escala. Confira o texto lido ou adicione as linhas à mão.');
  const semRg = entradas.filter(e => !e.rg).length;
  if (semRg) avisos.push(`${semRg} militar(es) sem RG lido na escala. Sem o RG, o programa tenta achar o militar pelo nome na tabela de antiguidade.`);
  if (entradas.some(e => !e.data)) avisos.push('Algumas linhas ficaram sem data. Preencha a data antes de salvar.');
  if (!horas) avisos.push('Não consegui descobrir se a escala é de 6, 8 ou 12 horas. Escolha abaixo.');
  return { horas, operacao, entradas, avisos, naoLidos, repetidos };
}

// ---------- tabela de antiguidade / cadastro ----------
export function lerAntiguidade(rows) {
  rows = rows.map(r => r.map(c => String(c ?? '').trim()));
  let hdr = -1; const col = {};
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const ns = rows[i].map(norm);
    if (ns.some(c => c.includes('NOME'))) {
      hdr = i;
      ns.forEach((c, j) => {
        if (c.includes('GUERRA')) col.guerra ??= j;
        else if (c.includes('NOME')) col.nome ??= j;
        else if (c.includes('POSTO') || c.includes('GRAD')) col.posto ??= j;
        else if (c === 'RG' || c.startsWith('RG ')) col.rg ??= j;
        else if (c === 'NF' || c.includes('FUNCIONAL') || c.includes('MATRIC')) col.nf ??= j;
        else if (c === 'ANT' || c.startsWith('ANTIG')) col.ant ??= j;
      });
      break;
    }
  }
  const ini = hdr + 1;
  if (col.nome === undefined) {
    const cont = {};
    rows.slice(ini).forEach(r => r.forEach((c, j) => { if (/^[A-Za-zÀ-ÿ'.\- ]{5,}$/.test(c) && c.split(' ').length >= 2) cont[j] = (cont[j] || 0) + 1; }));
    const best = Object.entries(cont).sort((a, b) => b[1] - a[1])[0];
    if (!best) return [];
    col.nome = +best[0];
  }
  const lista = [];
  for (const r of rows.slice(ini)) {
    let nome = r[col.nome] || '';
    if (!nome || norm(nome) === 'NOME') continue;
    let posto = col.posto !== undefined ? r[col.posto] : '';
    if (!posto) { // posto escrito junto do nome
      const w = nome.split(/\s+/);
      const k = (w[1] !== undefined && POSTO_MAP.has(norm(w[0] + ' ' + w[1]))) ? 2 : (POSTO_MAP.has(norm(w[0])) ? 1 : 0);
      if (k && w.length > k) { posto = fmtPosto(w.slice(0, k).join(' ')); nome = w.slice(k).join(' '); }
    }
    lista.push({
      posto: posto ? fmtPosto(posto) : '', nome: nome.toUpperCase(),
      guerra: col.guerra !== undefined ? r[col.guerra] : '',
      rg: col.rg !== undefined ? r[col.rg].replace(/\D/g, '') : '',
      nf: col.nf !== undefined ? r[col.nf].replace(/\D/g, '') || r[col.nf] : '',
      ant: col.ant !== undefined ? parseInt(r[col.ant], 10) : NaN,
    });
  }
  // se a tabela tem a coluna de antiguidade (Ant) preenchida em todas as linhas, ela manda na ordem
  if (lista.length && lista.every(x => Number.isFinite(x.ant))) lista.sort((a, b) => a.ant - b.ant);
  return lista;
}

// a planilha parece uma tabela de antiguidade/efetivo (e não uma escala)? precisa de NOME e de NF ou Ant nos títulos
export function pareceAntiguidade(linhas) {
  for (const r of linhas.slice(0, 15)) {
    const ns = r.map(norm);
    if (ns.some(c => c.includes('NOME')) && ns.some(c => c === 'NF' || c === 'ANT' || c.startsWith('ANTIG') || c.includes('FUNCIONAL'))) return true;
  }
  return false;
}

export function criarIndice(lista) {
  const itens = lista.map((e, i) => ({
    ...e, ordem: Number.isFinite(e.ant) ? e.ant : i + 1, rgD: String(e.rg || '').replace(/\D/g, ''), nomeNorm: norm(e.nome),
    tokens: new Set(norm(e.nome).split(' ').filter(w => w && !CONECTIVOS.has(w))),
  }));
  const porRg = new Map();
  for (const it of itens) if (it.rgD) { if (!porRg.has(it.rgD)) porRg.set(it.rgD, []); porRg.get(it.rgD).push(it); }
  return { itens, porRg };
}
export function resolver(idx, en) {
  if (!idx) return null;
  const rgD = String(en.rg || '').replace(/\D/g, '');
  if (rgD && idx.porRg.has(rgD) && idx.porRg.get(rgD).length === 1) return idx.porRg.get(rgD)[0];
  const n = norm(en.nome); if (!n) return null;
  let c = idx.itens.filter(x => x.nomeNorm === n);
  if (c.length === 1) return c[0];
  if (c.length === 0) {
    const tk = n.split(' ').filter(w => !CONECTIVOS.has(w));
    if (tk.length >= 2) { c = idx.itens.filter(x => tk.every(w => x.tokens.has(w))); if (c.length === 1) return c[0]; }
  }
  return null;
}

// ---------- filtros ----------
export function parseDiasTexto(t) {
  const s = new Set();
  for (const p of String(t || '').split(/[,;\s]+/).filter(Boolean)) {
    const m = p.match(/^(\d{1,2})-(\d{1,2})$/);
    if (m) { for (let d = +m[1]; d <= +m[2]; d++) s.add(d); }
    else if (/^\d{1,2}$/.test(p)) s.add(+p);
  }
  return s;
}
export function passaFiltro(isoData, f) {
  if (f.mes && !isoData.startsWith(f.mes)) return false;
  if (f.modo === 'dias') { const set = parseDiasTexto(f.dias); if (set.size && !set.has(+isoData.slice(8, 10))) return false; }
  return true;
}

// ---------- tabelas por horas ----------
export function montarTabelas(escalas, antig, filtro, ordenar = 'antiguidade') {
  const idx = antig && antig.lista && antig.lista.length ? criarIndice(antig.lista) : null;
  const por = { 6: [], 8: [], 12: [] };
  const vistos = new Set();
  let semTabela = 0;
  for (const esc of escalas) {
    if (!por[esc.horas]) continue;
    for (const en of esc.entradas || []) {
      if (!en.data || !passaFiltro(en.data, filtro)) continue;
      const it = resolver(idx, en);
      const chave = [esc.id, it ? 'T' + it.ordem : en.rg || norm(en.nome), en.data].join('|');
      if (vistos.has(chave)) continue;
      vistos.add(chave);
      if (idx && !it) semTabela++;
      const pg = pgDe(en.posto);
      por[esc.horas].push({
        ordem: it ? it.ordem : 1e6 + (POSTO_ORDEM[pg] || 99) * 1000,
        posto: it && it.posto ? it.posto : en.posto || '',
        nome: (it ? it.nome : en.nome || '').toUpperCase(),
        // RG: o da escala; só se a escala não trouxer, usa o da tabela. NF: sempre da tabela, quando achar o militar.
        rg: fmtRg(en.rg || (it && it.rgD) || ''),
        nf: it ? it.nf || '' : '',
        data: en.data, escala: esc.nome, naTabela: it ? true : (idx ? false : null),
      });
    }
  }
  const cmpNome = (a, b) => a.nome.localeCompare(b.nome, 'pt-BR', { sensitivity: 'base' });
  const secoes = [];
  let ord = 0;
  for (const h of [6, 8, 12]) {
    const l = por[h];
    if (!l.length) continue;
    // quem não está na tabela de antiguidade fica sempre no final (nas duas ordenações)
    const fim = x => (idx && x.naTabela === false ? 1 : 0);
    l.sort((a, b) => (fim(a) - fim(b)) || (ordenar === 'antiguidade' ? (a.ordem - b.ordem || cmpNome(a, b)) : cmpNome(a, b)) || a.data.localeCompare(b.data));
    l.forEach(x => { x.ord = ++ord; });
    secoes.push({ horas: h, linhas: l });
  }
  return { secoes, total: ord, semTabela, temTabela: !!idx };
}

export function tituloRelatorio(res, filtro) {
  const datas = res.secoes.flatMap(s => s.linhas.map(l => l.data)).sort();
  const meses = [...new Set(datas.map(d => d.slice(0, 7)))];
  let t = 'RELATÓRIO DE ISEO';
  if (meses.length === 1) { const [a, m] = meses[0].split('-'); t += ` DO MÊS DE ${MESES_TIT[+m - 1]} DE ${a}`; }
  else if (meses.length > 1) {
    const anos = new Set(meses.map(x => x.slice(0, 4)));
    const nomes = meses.map(x => MESES_TIT[+x.slice(5, 7) - 1] + (anos.size > 1 ? ' DE ' + x.slice(0, 4) : ''));
    t += ` DOS MESES DE ${nomes.length > 2 ? nomes.slice(0, -1).join(', ') : nomes[0]} E ${nomes[nomes.length - 1]}` + (anos.size === 1 ? ` DE ${[...anos][0]}` : '');
  }
  if (filtro && filtro.modo === 'dias' && String(filtro.dias || '').trim()) t += ` (DIAS: ${filtro.dias.trim()})`;
  return t;
}
export function diaOuData(isoData, multiMes) {
  return multiMes ? isoData.slice(8, 10) + '/' + isoData.slice(5, 7) : String(+isoData.slice(8, 10));
}
export function variosMeses(res) {
  return new Set(res.secoes.flatMap(s => s.linhas.map(l => l.data.slice(0, 7)))).size > 1;
}

// ---------- CONFERÊNCIA RELATÓRIO ISEO (controle do E-DOCS, uma linha por equipe) ----------
// escalas antigas, salvas antes de existir horário e posto original: relê o texto guardado
export function completarEscala(e) {
  if (!e.texto || !(e.entradas || []).some(x => !('horario' in x) || !x.postoOrig)) return false;
  const novo = parseEscala({ nome: e.nome, linhas: textoParaLinhas(e.texto) });
  const chave = x => (x.rg || norm(x.nome)) + '|' + x.data;
  const mapa = new Map(novo.entradas.map(x => [chave(x), x]));
  let mudou = false;
  for (const x of e.entradas) {
    const n = mapa.get(chave(x));
    if (n && (!x.postoOrig || !('horario' in x))) { x.postoOrig = x.postoOrig || n.postoOrig; x.horario = x.horario || n.horario || ''; mudou = true; }
  }
  return mudou;
}
// escalas salvas com a leitura antiga: se alguma data está muito longe da data do nome do arquivo (ex.: 01/02/2026 numa
// escala de 08-11-2026) ou faltam as horas, relê o texto guardado e refaz os militares (o E-DOCS e a OBS são mantidos)
export const VERSAO_LEITURA = 3;
const tiraMarcas = nome => String(nome || '').replace(/\(\s*[A-ZÇ]{1,3}\s*\)/gi, ' ').replace(/\s+/g, ' ').trim();
export function corrigirEscala(e) {
  let mudou = false;
  if (e.leitura !== VERSAO_LEITURA) {
    const chave = x => x.rg || norm(tiraMarcas(x.nome));
    if (e.texto) {
      const novo = parseEscala({ nome: e.nome, linhas: textoParaLinhas(e.texto) });
      const a = [...new Set((e.entradas || []).map(chave))].sort().join(','), b = [...new Set(novo.entradas.map(chave))].sort().join(',');
      // mesmos militares: troca pela leitura nova (datas certas, sem "(M) (TR)" no nome). Se você mexeu nos militares à mão, só limpa os nomes.
      const velhas = new Set((e.entradas || []).map(chave)), todasNovasJa = novo.entradas.every(x => velhas.has(chave(x)));
      // (também quando a leitura antiga trouxe militares a mais, vindos de uma escala de serviço anexada ao PDF)
      if (novo.entradas.length && (a === b || (e.leitura < 3 || !e.leitura) && todasNovasJa)) { e.entradas = novo.entradas; mudou = true; }
      if (!e.horas && novo.horas) { e.horas = novo.horas; mudou = true; }
    }
    for (const x of e.entradas || []) if (/\(\s*[A-ZÇ]{1,3}\s*\)/i.test(x.nome)) {
      x.marcas = (x.nome.match(/\(\s*[A-ZÇ]{1,3}\s*\)/gi) || []).map(m => m.replace(/\s/g, '').toUpperCase()).join(' ');
      x.nome = tiraMarcas(x.nome); mudou = true;
    }
    e.leitura = VERSAO_LEITURA; mudou = true;
  }
  return mudou;
}
export const postoControle = x => x.postoOrig || String(x.posto || '').replace(/º\s*/, '');
// título da tabela de conferência: a COTA da escala (assim, uma operação realocada vai para junto da cota nova);
// sem cota, vale a operação lida na escala
export const tituloControle = (e, cotas = []) => {
  const c = (cotas || []).find(x => x.id === e.cotaId);
  return `${((c && c.nome) || operacaoDaEscala(e) || 'SEM OPERAÇÃO').toUpperCase()} ${String(e.horas || 0).padStart(2, '0')}H`;
};

// grupos = uma tabela por "operação + horas"; cada linha = uma equipe (escala + data), com todos os militares juntos
export function montarControle(escalas, mes = '', cotas = []) {
  const grupos = new Map();
  for (const e of escalas) {
    const porData = new Map();
    for (const x of e.entradas || []) {
      if (!x.data || (mes && !x.data.startsWith(mes))) continue;
      if (!porData.has(x.data)) porData.set(x.data, []);
      porData.get(x.data).push(x);
    }
    for (const [data, lista] of porData) {
      const ctl = (e.controle && e.controle[data]) || {};
      const titulo = tituloControle(e, cotas);
      // mais de 2 militares = mais de uma guarnição (de 2 em 2, na ordem da escala): E-DOCS pode ser único (principal) ou um por guarnição
      const gus = [];
      if (lista.length > 2) for (let i = 0; i < lista.length; i += 2) {
        const k = 'g' + (i / 2 + 1), g = (ctl.gu && ctl.gu[k]) || {};
        gus.push({ k, n: i / 2 + 1, militares: lista.slice(i, i + 2).map(x => x.nome).join(" // "), completo: lista.slice(i, i + 2).map(x => `${postoControle(x)} ${x.nome}${x.marcas ? ' ' + x.marcas : ''}${x.rg ? ' ' + x.rg : ''}`).join(' // '), edocs: g.edocs || '', ok: !!g.ok });
      }
      const principal = ctl.edocs || '', feitas = gus.filter(g => g.edocs || g.ok).length;
      const enviado = !!principal || (gus.length > 0 && feitas === gus.length);
      const edocsTexto = principal || (feitas ? gus.map(g => `Gu ${g.n}: ${g.edocs || (g.ok ? 'OK' : 'falta')}`).join(' | ') : '');
      if (!grupos.has(titulo)) grupos.set(titulo, []);
      grupos.get(titulo).push({
        escalaId: e.id, data, nome: e.nome, cotaId: e.cotaId || '', operacao: operacaoDaEscala(e),
        horario: ctl.horario != null && ctl.horario !== '' ? ctl.horario : (lista.find(x => x.horario) || {}).horario || '',
        militares: lista.map(x => `${postoControle(x)} ${x.nome}${x.marcas ? ' ' + x.marcas : ''}${x.rg ? ' ' + x.rg : ''}`).join(' // '),
        edocs: principal, obs: ctl.obs || '', gus, feitas, enviado, edocsTexto,
      });
    }
  }
  return [...grupos.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([titulo, linhas]) => ({
    titulo, escalaIds: [...new Set(linhas.map(l => l.escalaId))], operacao: linhas[0].operacao, linhas: linhas.sort((a, b) => a.data.localeCompare(b.data) || a.horario.localeCompare(b.horario) || a.nome.localeCompare(b.nome)),
  }));
}

// ---------- militar mais antigo de cada escala ----------
// Uma linha por equipe (escala × data). Antiguidade: tabela carregada (menor número = mais antigo); militar que não está na
// tabela vem depois dos que estão e, entre eles, vale o posto/graduação. Empate (mesmo posto, sem tabela) = "empate": true.
export function maisAntigosPorEscala(escalas, antig, { de = '', ate = '', datas = [], hoje = '' } = {}, cotas = []) {
  const idx = antig && antig.lista && antig.lista.length ? criarIndice(antig.lista) : null;
  const conj = new Set(datas || []);
  const ordemDe = (en, pos) => {
    const it = resolver(idx, en);
    return { it, ordem: it ? it.ordem : 1e6 + (POSTO_ORDEM[pgDe(en.posto)] || 99) * 1000, pos };
  };
  const ficha = (en, r) => ({
    posto: (r.it && r.it.posto) || postoControle(en), nome: String(r.it ? r.it.nome : en.nome || '').toUpperCase(),
    rg: fmtRg(en.rg || (r.it && r.it.rgD) || ''), nf: r.it ? r.it.nf || '' : '', naTabela: r.it ? true : (idx ? false : null),
  });
  const escolher = lista => {
    const rs = lista.map((en, i) => ({ en, r: ordemDe(en, i) }));
    const melhor = Math.min(...rs.map(x => x.r.ordem));
    const topo = rs.filter(x => x.r.ordem === melhor);
    const m = topo[0];
    return { ...ficha(m.en, m.r), empate: topo.length > 1 && !m.r.it, ordem: m.r.ordem, nomeEmpate: topo.length > 1 && !m.r.it ? topo.map(x => x.en.nome).join(' / ') : '' };
  };
  const out = [];
  for (const e of escalas) {
    const porData = new Map();
    for (const x of e.entradas || []) {
      if (!x.data) continue;
      if (conj.size ? !conj.has(x.data) : ((de && x.data < de) || (ate && x.data > ate))) continue;
      if (!porData.has(x.data)) porData.set(x.data, []);
      porData.get(x.data).push(x);
    }
    for (const [data, lista] of porData) {
      const ctl = (e.controle && e.controle[data]) || {};
      const antigo = escolher(lista);
      const gus = [];
      if (lista.length > 2) for (let i = 0; i < lista.length; i += 2) {
        const k = 'g' + (i / 2 + 1), g0 = (ctl.gu && ctl.gu[k]) || {};
        gus.push({ n: i / 2 + 1, ...escolher(lista.slice(i, i + 2)), feita: !!(g0.edocs || g0.ok) });
      }
      const enviado = !!ctl.edocs || (gus.length > 0 && gus.every(g => g.feita));
      const edocsTexto = ctl.edocs || (gus.some(g => g.feita) ? gus.map(g => `Gu ${g.n}: ${g.feita ? 'ok' : 'falta'}`).join(' | ') : '');
      out.push({
        escalaId: e.id, data, nome: e.nome, operacao: operacaoDaEscala(e), cota: tituloControle(e, cotas), horas: e.horas,
        horario: ctl.horario != null && ctl.horario !== '' ? ctl.horario : (lista.find(x => x.horario) || {}).horario || '',
        total: lista.length, antigo, gus,
        // relatório entregue = E-DOCS principal preenchido, ou todas as guarnições com E-DOCS/OK (mesma regra da conferência)
        enviado, devendo: !enviado && !!hoje && data < hoje, edocsTexto,
        todos: lista.map(x => `${postoControle(x)} ${x.nome}`).join(' // '),
      });
    }
  }
  return out.sort((a, b) => a.data.localeCompare(b.data) || a.horario.localeCompare(b.horario) || a.nome.localeCompare(b.nome));
}

// ---------- feriados e "escala vermelha" ----------
const DIAS_SEMANA = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
export function diaSemana(isoData) {
  const [a, m, d] = String(isoData).split('-').map(Number);
  return new Date(Date.UTC(a, m - 1, d)).getUTCDay(); // 0 = domingo ... 6 = sábado
}
export const nomeDiaSemana = isoData => DIAS_SEMANA[diaSemana(isoData)];

export function pascoa(ano) { // algoritmo de Meeus/Jones/Butcher
  const a = ano % 19, b = Math.floor(ano / 100), c = ano % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31), dia = ((h + l - 7 * m + 114) % 31) + 1;
  return { a: ano, m: mes, d: dia };
}
function somaDias(ano, mes, dia, n) {
  const dt = new Date(Date.UTC(ano, mes - 1, dia + n));
  return iso(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

// Feriados padrão (Espírito Santo / Colatina). "on" = conta como dia vermelho por padrão.
// Pontos facultativos (Carnaval, Corpus Christi, 23/05, 28/10) vêm DESLIGADOS, mas podem ser ligados na tela.
export function feriadosPadrao(ano) {
  const P = pascoa(ano), lista = [];
  const add = (data, nome, tipo, on) => lista.push({ iso: data, nome, tipo, on });
  add(iso(ano, 1, 1), 'Confraternização Universal', 'Nacional', true);
  add(somaDias(P.a, P.m, P.d, -48), 'Segunda-feira de Carnaval', 'Facultativo', false);
  add(somaDias(P.a, P.m, P.d, -47), 'Terça-feira de Carnaval', 'Facultativo', false);
  add(somaDias(P.a, P.m, P.d, -46), 'Quarta-feira de Cinzas', 'Facultativo', false);
  add(somaDias(P.a, P.m, P.d, -2), 'Sexta-feira Santa', 'Nacional', true);
  add(iso(ano, 4, 21), 'Tiradentes', 'Nacional', true);
  if (ano >= 2019) add(somaDias(P.a, P.m, P.d, 8), 'Nossa Senhora da Penha', 'Estadual', true);
  add(iso(ano, 5, 1), 'Dia do Trabalho', 'Nacional', true);
  add(iso(ano, 5, 23), 'Colonização do Solo Espírito-santense', 'Facultativo', false);
  add(somaDias(P.a, P.m, P.d, 60), 'Corpus Christi', 'Facultativo', false);
  add(iso(ano, 8, 22), 'Aniversário de Colatina', 'Municipal', true);
  add(iso(ano, 9, 7), 'Independência do Brasil', 'Nacional', true);
  add(iso(ano, 10, 12), 'Nossa Senhora Aparecida', 'Nacional', true);
  add(iso(ano, 10, 28), 'Dia do Servidor Público', 'Facultativo', false);
  add(iso(ano, 11, 2), 'Finados', 'Nacional', true);
  add(iso(ano, 11, 15), 'Proclamação da República', 'Nacional', true);
  if (ano >= 2024) add(iso(ano, 11, 20), 'Consciência Negra', 'Nacional', true);
  add(iso(ano, 12, 25), 'Natal', 'Nacional', true);
  return lista.sort((x, y) => x.iso.localeCompare(y.iso));
}

// ajustes = { 'AAAA-MM-DD': { on: true/false, nome?: 'texto' } } — o que o usuário mudou ou acrescentou.
export function feriadosDoAno(ano, ajustes = {}) {
  const lista = feriadosPadrao(ano).map(f => {
    const aj = ajustes[f.iso];
    return aj && typeof aj.on === 'boolean' ? { ...f, on: aj.on } : f;
  });
  const usados = new Set(lista.map(f => f.iso));
  for (const [data, aj] of Object.entries(ajustes || {})) {
    if (data.startsWith(ano + '-') && !usados.has(data) && aj && aj.nome) lista.push({ iso: data, nome: aj.nome, tipo: 'Cadastrado', on: aj.on !== false, extra: true });
  }
  return lista.sort((x, y) => x.iso.localeCompare(y.iso));
}

// Mapa data -> feriado ligado (para os anos informados).
export function mapaFeriados(anos, ajustes = {}) {
  const mapa = {};
  for (const ano of anos) for (const f of feriadosDoAno(ano, ajustes)) if (f.on) mapa[f.iso] = f.nome;
  return mapa;
}

// Dia vermelho = sábado, domingo ou feriado. Segunda a sexta (sem feriado) = azul.
export function infoDia(isoData, mapa = {}) {
  const dow = diaSemana(isoData), nome = nomeDiaSemana(isoData);
  const fim = dow === 0 || dow === 6, fer = mapa[isoData] || '';
  const motivo = fer ? `Feriado: ${fer} (${nome})` : nome[0].toUpperCase() + nome.slice(1);
  return { vermelha: !!(fim || fer), motivo };
}
export function anosDoResultado(res) {
  return [...new Set(res.secoes.flatMap(s => s.linhas.map(l => +l.data.slice(0, 4))))];
}

// ---------- cotas ----------
export function acharCota(cotas, operacao, horas, nomeArquivo) {
  const alvo = norm(operacao + ' ' + (nomeArquivo || ''));
  let melhor = null, pont = 0;
  for (const c of cotas || []) {
    if (c.horas && horas && +c.horas !== +horas) continue;
    const chaves = [c.nome, ...Object.values(c.nomes || {}), ...String(c.palavras || '').split(/[;,]/)].map(norm).filter(k => k.length >= 3);
    if (!chaves.some(k => alvo.includes(k))) continue;
    const p = 1 + (c.horas ? 1 : 0);
    if (p > pont) { melhor = c; pont = p; }
  }
  return melhor;
}
// "Unir cotas": junta várias cotas numa só. O VRTE de cada mês (todas as remessas, com a subdivisão) é somado,
// as escalas passam para a cota que fica e os nomes/palavras-chave das outras viram palavras-chave dela
// (as próximas escalas delas já entram na cota unida). Muda as cotas/escalas recebidas e devolve o resumo.
export function unirCotas(cotas, escalas, destinoId, origemIds, novoNome = '') {
  const dest = (cotas || []).find(c => c.id === destinoId);
  const orig = (cotas || []).filter(c => c.id !== destinoId && (origemIds || []).includes(c.id));
  if (!dest || !orig.length) return null;
  dest.meses = dest.meses || {};
  const resumo = { destino: dest.nome, unidas: orig.map(o => o.nome), escalasMovidas: [], horasMistas: false };
  // nomes absorvidos (aparecem pequenos embaixo da cota: "inclui ...")
  const incluidas = [...(dest.unidas || [])];
  const nome2 = String(novoNome || '').trim().toUpperCase();
  if (nome2 && norm(nome2) !== norm(dest.nome)) { const velho = dest.nome; incluidas.push(velho); dest.nome = nome2; lembrarOperacao(dest, velho); resumo.destino = nome2; }
  for (const o of orig) incluidas.push(o.nome, ...(o.unidas || []));
  // grupos: cada cota unida guarda as suas operações (palavras-chave), para voltarem juntas ao reverter
  dest.grupos = { ...(dest.grupos || {}) };
  for (const o of orig) {
    const pal = String(o.palavras || '').split(/[;,]/).map(x => x.trim()).filter(Boolean);
    dest.grupos[o.nome] = [...new Set([...pal, ...Object.values(o.grupos || {}).flat()])];
    for (const [k, v] of Object.entries(o.grupos || {})) dest.grupos[k] = v;
  }
  dest.unidas = [...new Set(incluidas.map(x => String(x).trim()).filter(x => x && norm(x) !== norm(dest.nome)))];
  for (const o of orig) {
    for (const [mes, m] of Object.entries(o.meses || {})) {
      const lotes = lotesDoMes(m).filter(l => (+l.vrte || 0) > 0 || Object.values(l.sub || {}).some(v => +v > 0));
      if (!lotes.length) continue;
      const d = dest.meses[mes] = dest.meses[mes] || { lotes: [] };
      d.lotes = [...lotesDoMes(d), ...lotes.map(l => ({ ...JSON.parse(JSON.stringify(l)), de: o.nome }))];
      delete d.vrte; delete d.sub; delete d.recebida;
    }
    for (const p of [o.nome, ...String(o.palavras || '').split(/[;,]/)]) lembrarOperacao(dest, p.trim());
    if ((o.horas || null) !== (dest.horas || null)) { dest.horas = null; resumo.horasMistas = true; }
  }
  for (const e of escalas || []) if (orig.some(o => o.id === e.cotaId)) { e.cotaId = dest.id; resumo.escalasMovidas.push(e); }
  resumo.restantes = cotas.filter(c => !orig.includes(c));
  return resumo;
}
// "Realocar cota": a operação passa a valer para a cota escolhida (ex.: FINADOS -> FORÇA E PRESENÇA).
// Acrescenta a operação às palavras da cota, para as próximas escalas dela irem direto para essa cota.
export function lembrarOperacao(cota, operacao) {
  const op = String(operacao || '').trim();
  if (!cota || op.length < 3) return false;
  const chaves = [cota.nome, ...String(cota.palavras || '').split(/[;,]/)].map(norm);
  if (chaves.includes(norm(op))) return false;
  cota.palavras = [String(cota.palavras || '').trim(), op.toUpperCase()].filter(Boolean).join(', ');
  return true;
}
// tira a operação das palavras de uma cota (quando a escala sai dela)
export function esquecerOperacao(cota, operacao) {
  if (!cota || !cota.palavras) return false;
  const lista = String(cota.palavras).split(/[;,]/).map(x => x.trim()).filter(Boolean);
  const nova = lista.filter(x => norm(x) !== norm(operacao));
  if (nova.length === lista.length) return false;
  cota.palavras = nova.join(', '); return true;
}
// cota sem nenhuma escala e sem nenhum VRTE lançado em qualquer mês (pode ser apagada sem perder nada)
export function cotaVazia(cota, escalas) {
  if ((escalas || []).some(e => e.cotaId === cota.id)) return false;
  const tem = m => +m.vrte > 0 || +m.recebida > 0 || (m.lotes || []).some(l => +l.vrte > 0 || Object.values(l.sub || {}).some(v => +v > 0));
  return !Object.values(cota.meses || {}).some(tem) && !(+cota.vrte > 0 || +cota.recebida > 0);
}
// Cota por mês: a cota é uma só (nome, palavras, horas), mas pode estar "apagada" de um mês (c.ocultaEm = ['AAAA-MM'])
// ou ter sido criada só para certos meses (c.apenasEm = ['AAAA-MM']). Os outros meses não são afetados.
export function cotaAtivaNoMes(c, mes, escalas) {
  if (!mes) return true;
  if ((c.ocultaEm || []).includes(mes)) return false;
  if (Array.isArray(c.apenasEm) && !c.apenasEm.includes(mes)) {
    return (escalas || []).some(e => e.cotaId === c.id && (e.entradas || []).some(x => String(x.data || '').startsWith(mes)));
  }
  return true;
}
// Nome da cota em um mês: a mesma cota pode ter nomes diferentes em meses diferentes (c.nomes = { 'AAAA-MM': 'NOME' }).
export const nomeCotaNoMes = (c, mes) => (mes && c.nomes && c.nomes[mes]) || c.nome;
export const cotasDoMes = (cotas, mes, escalas) => (cotas || []).filter(c => cotaAtivaNoMes(c, mes, escalas)).map(c => (mes && c.nomes && c.nomes[mes] ? { ...c, nome: c.nomes[mes] } : c));
// põe a cota de volta no mês (tira de "apagadas" e, se ela era só de certos meses, inclui o mês). Devolve true se mudou algo.
export function ativarCotaNoMes(c, mes) {
  if (!c || !mes) return false;
  let mudou = false;
  if ((c.ocultaEm || []).includes(mes)) { c.ocultaEm = c.ocultaEm.filter(m => m !== mes); if (!c.ocultaEm.length) delete c.ocultaEm; mudou = true; }
  if (Array.isArray(c.apenasEm) && !c.apenasEm.includes(mes)) { c.apenasEm = [...c.apenasEm, mes].sort(); mudou = true; }
  return mudou;
}
// apaga a cota só deste mês: some o VRTE lançado neste mês e a cota deixa de aparecer nele (os outros meses ficam como estão)
export function apagarCotaDoMes(c, mes) {
  if (!c || !mes) return;
  if (c.meses) delete c.meses[mes];
  if (Array.isArray(c.apenasEm)) c.apenasEm = c.apenasEm.filter(m => m !== mes);
  c.ocultaEm = [...new Set([...(c.ocultaEm || []), mes])].sort();
}
// valor em VRTE de cada lançamento (militar escalado) conforme as horas da escala
export const TAXAS_PADRAO = { 6: 80, 8: 100, 12: 120 };

// Cotas são MENSAIS: cada cota guarda, por mês, o que foi recebido: c.meses = { 'AAAA-MM': { recebida, vrte } }.
export function dadosCotaMes(c, mes) {
  if (!mes) return { recebida: c.recebida, vrte: c.vrte };
  return (c.meses && c.meses[mes]) || {};
}
// O VRTE recebido no mês pode vir em várias remessas ("lotes"): meses[mes].lotes = [{ vrte, sub:{6,8,12} }, ...].
// Formato antigo ({ vrte, sub } direto no mês) vira um lote só.
export function lotesDoMes(d) {
  if (Array.isArray(d.lotes)) return d.lotes;
  return d.vrte || d.sub ? [{ vrte: d.vrte, sub: d.sub }] : [];
}
export function mesDaEscala(e) { // mês das datas da escala (a mais recente), ou ''
  const d = (e.entradas || []).map(x => x.data).filter(Boolean).sort();
  return d.length ? d[d.length - 1].slice(0, 7) : '';
}
// Cotas antigas (um valor só) passam para o mês da última escala ligada a elas (ou mesPadrao).
export function migrarCotas(cotas, escalas, mesPadrao) {
  let mudou = false;
  for (const c of cotas || []) {
    if (c.meses) continue;
    c.meses = {}; mudou = true;
    const rec = Number(c.recebida) || 0, vr = Number(c.vrte) || 0;
    if (rec || vr) {
      const ms = escalas.filter(e => e.cotaId === c.id).map(mesDaEscala).filter(Boolean).sort();
      c.meses[ms.length ? ms[ms.length - 1] : mesPadrao] = { recebida: rec, vrte: vr };
    }
    delete c.recebida; delete c.vrte;
  }
  return mudou;
}

export function calcularCotas(escalas, cotas, taxas = TAXAS_PADRAO, mes = '') {
  const exec = {}, vex = {}, porHoras = {}; let semCota = 0, semVrte = 0;
  for (const c of cotas || []) { exec[c.id] = 0; vex[c.id] = 0; porHoras[c.id] = {}; }
  for (const e of escalas) {
    const n = (e.entradas || []).filter(x => !mes || String(x.data || '').startsWith(mes)).length;
    if (!n) continue;
    const v = n * (Number(taxas[e.horas]) || 0);
    if (e.cotaId && e.cotaId in exec) { exec[e.cotaId] += n; vex[e.cotaId] += v; porHoras[e.cotaId][e.horas] = (porHoras[e.cotaId][e.horas] || 0) + n; } else { semCota += n; semVrte += v; }
  }
  const mePorEscala = Number(taxas.me) > 0 ? Number(taxas.me) : 2;
  const linhas = (cotas || []).map(c => {
    const d = dadosCotaMes(c, mes);
    // valor de 1 ISEO em VRTE: o da hora da cota. Cota "qualquer hora": referência de 8 h; se ela só tem escalas de
    // outras horas (ex.: 6 h e 12 h), usa a hora com mais militares escalados.
    const usadas = Object.entries(porHoras[c.id]).sort((x, y) => y[1] - x[1]);
    const baseHoras = +c.horas || (!usadas.length || porHoras[c.id][8] ? 8 : +usadas[0][0]);
    const baseTaxa = Number(taxas[baseHoras]) || 0;
    // cada remessa de VRTE pode ser subdividida por carga horária (ex.: 20 ISEO de 6 h + 12 de 12 h = 3040 VRTE)
    const lotes = lotesDoMes(d).map(l => {
      const q = {}; for (const h of [6, 8, 12]) q[h] = Math.max(0, Number((l.sub || {})[h]) || 0);
      const temSubL = [6, 8, 12].some(h => q[h] > 0), inf = Number(l.vrte) || 0;
      const sv = [6, 8, 12].reduce((t, h) => t + q[h] * (Number(taxas[h]) || 0), 0);
      return { vrte: inf, subQ: q, temSub: temSubL, subVrte: sv, total: inf || sv, auto: !inf && sv > 0, dif: temSubL && inf ? inf - sv : 0, data: String(l.data || '') };
    });
    const subQ = {}; for (const h of [6, 8, 12]) subQ[h] = lotes.reduce((t, l) => t + l.subQ[h], 0);
    const temSub = lotes.some(l => l.temSub);
    const subVrte = lotes.reduce((t, l) => t + (l.temSub ? l.subVrte : 0), 0);
    const semSubVrte = lotes.reduce((t, l) => t + (l.temSub ? 0 : l.total), 0);
    const vrteLotes = lotes.reduce((t, l) => t + l.total, 0);
    // o ISEO recebido sai do VRTE (ex.: 9000 ÷ 100 = 90); na remessa subdividida, é a soma das quantidades digitadas
    let recebida = lotes.length ? lotes.reduce((t, l) => t + (l.temSub ? [6, 8, 12].reduce((u, h) => u + l.subQ[h], 0) : baseTaxa ? Math.floor(l.total / baseTaxa) : 0), 0) : (Number(d.recebida) || 0);
    // sem VRTE digitado e com ISEO antigo guardado: calcula o VRTE (recebida x valor da hora)
    const auto = !vrteLotes && c.horas ? recebida * baseTaxa : 0;
    const vrte = vrteLotes || auto;
    const subLinhas = temSub ? [6, 8, 12].filter(h => subQ[h] > 0 || porHoras[c.id][h]).map(h => ({
      h, recebida: subQ[h], executada: porHoras[c.id][h] || 0, saldo: subQ[h] - (porHoras[c.id][h] || 0), vrte: subQ[h] * (Number(taxas[h]) || 0),
    })) : null;
    return {
      ...c, recebida, vrte, vrteAuto: !vrteLotes && auto > 0, lotes, temSub, subQ, subLinhas, subVrte, semSubVrte, executada: exec[c.id], saldo: recebida - exec[c.id],
      subFalta: lotes.reduce((t, l) => t + (l.dif > 0 ? l.dif : 0), 0), subPassou: lotes.reduce((t, l) => t + (l.dif < 0 ? -l.dif : 0), 0),
      vrteExec: vex[c.id], vrteSaldo: vrte - vex[c.id], baseHoras, baseTaxa, equivEscalas: recebida / mePorEscala,
      horasUsadas: porHoras[c.id],
      // cota sem hora fixa usada em escalas de horas diferentes: mostra o detalhe por hora e o saldo em ISEO da hora-base
      mista: !c.horas && Object.keys(porHoras[c.id]).length > 1,
      equivVrte: vrte && !temSub ? Object.fromEntries((usadas.length ? usadas.map(u => +u[0]).sort((a, b) => a - b) : [6, 8, 12]).map(h => [h, Number(taxas[h]) ? Math.floor(vrte / Number(taxas[h])) : 0])) : null,
      saldoEmBase: baseTaxa ? Math.trunc((vrte - vex[c.id]) / baseTaxa) : 0,
    };
  });
  const soma = k => linhas.reduce((s, c) => s + c[k], 0);
  return {
    mes, mePorEscala, linhas, semCota, semVrte, totalVrte: soma('vrte'),
    total: { executada: soma('executada'), recebida: soma('recebida'), saldo: soma('saldo'), vrte: soma('vrte'), vrteExec: soma('vrteExec'), vrteSaldo: soma('vrteSaldo') },
  };
}

// ===== Decêndio (P3) =====
// Para cada data de corte (dia 10, dia 20, último dia do mês) calcula, ACUMULADO desde o dia 1:
//  previsto  = VRTE das remessas recebidas até a data (remessa sem data conta desde o início e vira aviso)
//  executada = VRTE dos militares escalados (data da escala) até a data
//  efetivo   = militares diferentes que tiraram ISEO até a data (o programa sugere; quem usa pode corrigir)
export function datasDecendio(mes) {
  const [y, m] = String(mes).split('-').map(Number);
  const ult = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return [10, 20, ult].map(d => `${mes}-${String(d).padStart(2, '0')}`);
}
export function decendio(escalas, cotasDoMes, taxas, mes, ate) {
  const T = h => Number(taxas[h]) || 0;
  const calc = calcularCotas(escalas, cotasDoMes, taxas, mes);
  let previsto = 0, previstoMes = 0, aReceber = 0, semDataN = 0, semDataVrte = 0;
  const remessas = [];
  for (const c of calc.linhas) {
    const lotes = c.lotes.length ? c.lotes : (c.vrte ? [{ total: c.vrte, data: '' }] : []);
    lotes.forEach((l, i) => {
      const v = Number(l.total) || 0; if (!v) return;
      const data = l.data || '';
      previstoMes += v;
      const dentro = !data || data <= ate;
      if (dentro) previsto += v; else aReceber += v;
      if (!data) { semDataN++; semDataVrte += v; }
      remessas.push({ cotaId: c.id, cota: c.nome, i, data, vrte: v });
    });
  }
  const mil = new Map(), exCota = {};
  let n = 0, vrte = 0, semHorasN = 0, semDataEscN = 0;
  const porHoras = {};
  for (const e of escalas || []) {
    const doMes = mesDaEscala(e) === mes;
    for (const x of e.entradas || []) {
      const d = String(x.data || '');
      if (!d) { if (doMes) semDataEscN++; continue; }
      if (!d.startsWith(mes) || d > ate) continue;
      const v = T(e.horas);
      n++; vrte += v; if (!v) semHorasN++;
      const h = +e.horas || 0; porHoras[h] = (porHoras[h] || 0) + 1;
      const k = e.cotaId || '_sem';
      const o = exCota[k] || (exCota[k] = { n: 0, vrte: 0 }); o.n++; o.vrte += v;
      mil.set(String(x.rg || '').replace(/\D/g, '') || norm(x.nome), 1);
    }
  }
  return { mes, ate, previsto, previstoMes, aReceber, semDataN, semDataVrte, remessas, exCota, executada: { n, vrte, porHoras }, efetivo: mil.size, milChaves: [...mil.keys()], semHorasN, semDataEscN };
}

// "Conferir soma" de uma cota: mostra escala por escala o que entrou na conta do mês e aponta o que pode explicar
// diferença com o controle manual (escala sem carga horária, militar sem data/fora do mês, repetido, operação parecida em outra cota…)
export function auditarCota(escalas, cotas, taxas = TAXAS_PADRAO, cotaId, mes = '') {
  const c = (cotas || []).find(x => x.id === cotaId); if (!c) return null;
  const T = h => Number(taxas[h]) || 0;
  const linhas = [], alertas = [], porH = {};
  let n = 0, vrte = 0, foraN = 0, semDataN = 0;
  const vistos = new Map();
  for (const e of (escalas || []).filter(x => x.cotaId === c.id)) {
    const ent = e.entradas || [];
    const no = ent.filter(x => !mes || String(x.data || '').startsWith(mes));
    const sem = ent.filter(x => !String(x.data || '').trim()).length;
    const fora = ent.length - no.length - sem;
    const v = no.length * T(e.horas);
    const datas = [...new Set(ent.map(x => x.data).filter(Boolean))].sort();
    linhas.push({ id: e.id, nome: e.nome, horas: e.horas || null, datas, total: ent.length, noMes: no.length, fora, semData: sem, vrte: v });
    n += no.length; vrte += v; foraN += fora; semDataN += sem;
    if (no.length) { porH[e.horas || 0] = porH[e.horas || 0] || { n: 0, vrte: 0 }; porH[e.horas || 0].n += no.length; porH[e.horas || 0].vrte += v; }
    if (![6, 8, 12].includes(+e.horas) && no.length) alertas.push({ nivel: 'erro', texto: `“${e.nome}” está sem carga horária (6/8/12 h): conta ${no.length} militar(es) mas 0 VRTE. Abra a escala e escolha a hora.` });
    if (c.horas && +e.horas && +e.horas !== +c.horas && no.length) alertas.push({ nivel: 'atencao', texto: `“${e.nome}” é de ${e.horas} h, mas a cota é de ${c.horas} h: o VRTE dela foi calculado com ${e.horas} h (${T(e.horas)} cada).` });
    if (fora > 0) alertas.push({ nivel: 'atencao', texto: `“${e.nome}”: ${fora} militar(es) com data fora de ${mes || 'este mês'} (não entram na soma deste mês).` });
    if (sem > 0) alertas.push({ nivel: 'erro', texto: `“${e.nome}”: ${sem} militar(es) SEM DATA — não entram na soma do mês. Abra a escala e preencha a data.` });
    if (!ent.length) alertas.push({ nivel: 'atencao', texto: `“${e.nome}” está sem nenhum militar lido.` });
    for (const x of no) { const k = (String(x.rg || '').replace(/\D/g, '') || norm(x.nome)) + '|' + x.data; vistos.set(k, [...(vistos.get(k) || []), { nome: x.nome, data: x.data, esc: e.nome, horas: e.horas }]); }
  }
  const repetidos = [...vistos.values()].filter(l => l.length > 1);
  if (repetidos.length) alertas.push({ nivel: 'atencao', texto: `${repetidos.length} militar(es) aparecem 2 vezes ou mais no mesmo dia nesta cota (cada aparição consome um ISEO): ${repetidos.slice(0, 5).map(l => `${l[0].nome} em ${fmtDataBR(l[0].data)} (${l.map(m => m.horas + ' h').join(' + ')})`).join('; ')}${repetidos.length > 5 ? '…' : ''}.` });
  // escalas de OUTRA cota (ou sem cota) cuja operação lembra o nome/palavras desta cota
  const chaves = [c.nome, ...String(c.palavras || '').split(/[;,]/)].map(norm).filter(k => k.length >= 3);
  const candidatas = (escalas || []).filter(e => e.cotaId !== c.id && (!mes || (e.entradas || []).some(x => String(x.data || '').startsWith(mes))))
    .filter(e => { const a = norm(operacaoDaEscala(e) + ' ' + (e.nome || '')); return chaves.some(k => a.includes(k)); })
    .map(e => ({ id: e.id, nome: e.nome, horas: e.horas, cota: ((cotas || []).find(x => x.id === e.cotaId) || {}).nome || '(sem cota)', n: (e.entradas || []).filter(x => !mes || String(x.data || '').startsWith(mes)).length }));
  if (candidatas.length) alertas.push({ nivel: 'atencao', texto: `${candidatas.length} escala(s) com nome parecido com esta cota estão em OUTRA cota ou sem cota: ${candidatas.slice(0, 4).map(x => `“${x.nome}” (${x.cota}, ${x.n} mil.)`).join('; ')}${candidatas.length > 4 ? '…' : ''}.` });
  const d = dadosCotaMes(c, mes);
  const lotes = lotesDoMes(d).map((l, i) => {
    const q = {}; for (const h of [6, 8, 12]) q[h] = Math.max(0, Number((l.sub || {})[h]) || 0);
    const sv = [6, 8, 12].reduce((t, h) => t + q[h] * T(h), 0), inf = Number(l.vrte) || 0;
    return { i: i + 1, vrte: inf, sub: q, subVrte: sv, total: inf || sv, de: l.de || '', data: String(l.data || ''), dif: sv && inf ? inf - sv : 0 };
  });
  const recebido = lotes.reduce((t, l) => t + l.total, 0);
  lotes.forEach(l => { if (l.dif > 0) alertas.push({ nivel: 'atencao', texto: `Remessa ${l.i}: VRTE ${l.vrte}, mas a subdivisão por carga horária soma só ${l.subVrte} (faltam ${l.dif} VRTE a subdividir).` }); else if (l.dif < 0) alertas.push({ nivel: 'atencao', texto: `Remessa ${l.i}: a subdivisão soma ${l.subVrte}, ${-l.dif} a mais que o VRTE ${l.vrte}.` }); });
  if (!lotes.length) alertas.push({ nivel: 'atencao', texto: `Nenhum VRTE recebido digitado para ${mes || 'este mês'} nesta cota.` });
  // subdivisão por hora x executado por hora
  const subPorHora = [6, 8, 12].map(h => ({ h, recebida: lotes.reduce((t, l) => t + l.sub[h], 0), executada: (porH[h] || { n: 0 }).n })).filter(x => x.recebida || x.executada);
  return { cota: c.nome, mes, linhas, executadaN: n, executadaVrte: vrte, porHoras: porH, recebido, lotes, saldoVrte: recebido - vrte, subPorHora, alertas, candidatas, foraN, semDataN };
}

// ---------- escala ATUALIZADA: o mesmo PDF (mesmo nº de escala ou mesmo nome de arquivo) que já está salvo, mas com militares diferentes ----------
export const numeroEscala = (texto) => { const m = String(texto || '').match(/ESCALA\s+ISEO\s+(\d{8,14})/i); return m ? m[1] : ''; };
export function acharVersaoAnterior(it, salvas) {
  const num = numeroEscala(it.texto);
  const chave = x => `${x.data || ''}|${String(x.rg || '').replace(/\D/g, '') || norm(x.nome)}`;
  const mapa = l => new Map((l || []).map(x => [chave(x), x]));
  const novas = mapa(it.entradas);
  let melhor = null;
  for (const o of salvas || []) {
    if (o.id === it.id) continue;
    const nOld = numeroEscala(o.texto);
    const mesma = num && nOld ? num === nOld : o.nome === it.nome;
    if (!mesma) continue;
    const velhas = mapa(o.entradas);
    const sai = [...velhas].filter(([k]) => !novas.has(k)).map(([, x]) => x);
    const entra = [...novas].filter(([k]) => !velhas.has(k)).map(([, x]) => x);
    if (!sai.length && !entra.length) continue; // igual: é só cópia, tratada como repetida
    if (!melhor || (num && nOld === num)) melhor = { ref: o, sai, entra };
  }
  return melhor;
}

// Texto do aviso quando o saldo de ISEO fica negativo. O VRTE é o controle exato: se o VRTE ainda cabe, não é estouro de cota.
export function avisoSaldoIseo(c, saldoIseo, saldoVrte) {
  if (saldoIseo >= 0) return { nivel: 'ok', texto: '' };
  if (c.vrte > 0 && saldoVrte >= 0) {
    const motivo = c.subFalta > 0
      ? `a subdivisão por carga horária está incompleta (faltam ${c.subFalta} VRTE a subdividir na cota)`
      : c.subPassou > 0 ? `a subdivisão por carga horária passa do VRTE em ${c.subPassou}` : 'o ISEO é só uma referência';
    return { nivel: 'atencao', texto: ` (⚠ não estoura: o VRTE cabe, saldo ${saldoVrte}; ${motivo})` };
  }
  return { nivel: 'estoura', texto: ' (estoura a cota!)' };
}

// "Separar cota" (desfazer uma união): tira de uma cota alguns nomes/operações e cria uma cota nova com eles.
// opts = { nomes: [operações que saem], novoNome, lotes: [{ mes, i }] remessas de VRTE que vão junto }.
// As escalas da cota cuja operação casa com um dos nomes passam para a cota nova; os nomes saem das palavras-chave
// e do "inclui" da cota de origem, e a cota nova passa a reconhecer esses nomes nas próximas escalas.
export function separarCota(cotas, escalas, origemId, opts, novoId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6)) {
  const org = (cotas || []).find(c => c.id === origemId);
  let nomes = [...new Set((opts.nomes || []).map(x => String(x).trim()).filter(Boolean))];
  // separar uma cota unida leva junto as operações que ela tinha
  for (const n of [...nomes]) for (const [k, v] of Object.entries(org.grupos || {})) if (norm(k) === norm(n)) nomes.push(...v);
  nomes = [...new Set(nomes)];
  const novoNome = String(opts.novoNome || '').trim().toUpperCase();
  if (!org || !novoNome) return null;
  if ((cotas || []).some(c => c.id !== org.id && norm(c.nome) === norm(novoNome))) return { erro: 'Já existe uma cota com esse nome.' };
  const casa = (op) => { const a = norm(op); return a.length >= 3 && nomes.some(n => { const b = norm(n); return b.length >= 3 && (a === b || a.includes(b) || b.includes(a)); }); };
  const movidas = (escalas || []).filter(e => e.cotaId === org.id && casa(operacaoDaEscala(e)));
  const nova = { id: opts.id || novoId(), nome: novoNome, palavras: '', horas: null, meses: {} };
  const hs = new Set(movidas.map(e => +e.horas || 0)); if (hs.size === 1 && [...hs][0]) nova.horas = [...hs][0];
  for (const n of nomes) if (norm(n) !== norm(novoNome)) lembrarOperacao(nova, n);
  // remessas de VRTE
  const porMes = {};
  for (const { mes, i } of opts.lotes || []) (porMes[mes] = porMes[mes] || new Set()).add(i);
  let nLotes = 0;
  for (const [mes, idx] of Object.entries(porMes)) {
    const d = org.meses && org.meses[mes]; if (!d) continue;
    const lista = lotesDoMes(d), fica = [], vai = [];
    lista.forEach((l, i) => (idx.has(i) ? vai : fica).push(l));
    if (!vai.length) continue;
    d.lotes = fica; delete d.vrte; delete d.sub; delete d.recebida;
    nova.meses[mes] = { lotes: vai.map(l => { const { de, ...resto } = l; return resto; }) };
    nLotes += vai.length;
  }
  for (const e of movidas) e.cotaId = nova.id;
  for (const n of nomes) esquecerOperacao(org, n);
  // palavras que casam com os nomes separados (ex.: "OPERAÇÃO BLACK FRIDAY") também saem
  org.palavras = String(org.palavras || '').split(/[;,]/).map(x => x.trim()).filter(x => x && !casa(x)).join(', ');
  org.unidas = (org.unidas || []).filter(x => !casa(x) && norm(x) !== norm(novoNome));
  if (!org.unidas.length) delete org.unidas;
  if (org.grupos) { for (const k of Object.keys(org.grupos)) if (casa(k)) delete org.grupos[k]; if (!Object.keys(org.grupos).length) delete org.grupos; }
  cotas.push(nova);
  return { nova, escalasMovidas: movidas, lotesMovidos: nLotes };
}

// ---------- escalas repetidas ou semelhantes ----------
// Cada lançamento (militar + data) vira uma chave; duas escalas com chaves em comum têm militares escalados nas mesmas datas.
export function chavesEscala(e) {
  const k = new Set();
  for (const x of e.entradas || []) {
    const id = String(x.rg || '').replace(/\D/g, '') || norm(x.nome);
    if (id && x.data) k.add(x.data + '|' + id);
  }
  return k;
}
// Compara duas escalas. tipo: 'identica' (praticamente os mesmos lançamentos), 'semelhante' (metade ou mais em comum)
// ou 'parcial' (alguns militares escalados nas mesmas datas nas duas). null se não há nada em comum.
export function compararEscalas(a, b) {
  const ka = chavesEscala(a), kb = chavesEscala(b);
  if (!ka.size || !kb.size) return null;
  let comuns = 0; for (const k of ka) if (kb.has(k)) comuns++;
  if (!comuns) return null;
  const maior = Math.max(ka.size, kb.size), menor = Math.min(ka.size, kb.size);
  const tipo = comuns / maior >= 0.9 ? 'identica' : comuns / menor >= 0.5 ? 'semelhante' : 'parcial';
  return { comuns, tipo, totalA: ka.size, totalB: kb.size, mesmaHora: (+a.horas || 0) === (+b.horas || 0) };
}
export const ORDEM_SIMIL = { identica: 0, semelhante: 1, parcial: 2, mesmoHorario: 3, mesmoNome: 4 };
// Sem militares em comum, mas com cara de ser a mesma escala: mesma operação + mesma data + mesmo horário
// ('mesmoHorario') ou o mesmo nome de arquivo, só mudando a data ('mesmoNome').
const assinaturaNome = n => norm(String(n || '').replace(/\.[a-z0-9]{2,4}$/i, '').replace(/\d{1,2}[-_.\/]\d{1,2}[-_.\/]\d{2,4}/g, ' ').replace(/\(\d+\)|c[oó]pia|escala\s*iseo/gi, ' ')).replace(/\s+/g, '');
export function compararMeta(a, b) {
  const datas = e => [...new Set((e.entradas || []).map(x => x.data).filter(Boolean))].sort().join(',');
  const hor = e => [...new Set((e.entradas || []).map(x => String(x.horario || '').replace(/\s+/g, '').toUpperCase()).filter(Boolean))].sort().join(',');
  const op = e => norm(operacaoDaEscala(e));
  const base = { comuns: 0, totalA: (a.entradas || []).length, totalB: (b.entradas || []).length, mesmaHora: (+a.horas || 0) === (+b.horas || 0) };
  if (op(a) && op(a) === op(b) && datas(a) && datas(a) === datas(b) && hor(a) && hor(a) === hor(b)) return { ...base, tipo: 'mesmoHorario' };
  const na = assinaturaNome(a.nome);
  if (na.length >= 8 && na === assinaturaNome(b.nome)) return { ...base, tipo: 'mesmoNome' };
  return null;
}
// Só contam como REPETIDAS: os mesmos militares nas mesmas datas ('identica') ou mesma operação + data + horário COM militares em comum ('mesmoHorario').
// As apenas "parecidas" (parte dos militares em comum, mesmo nome em outra data) são muitas e não são avisadas.
export const TIPOS_REPETIDA = ['identica', 'mesmoHorario'];
const comparar = (a, b) => {
  const r = compararEscalas(a, b);
  if (r && r.tipo === 'identica') return r;
  const m = compararMeta(a, b); // mesma operação+data+horário: informa também quantos militares são os mesmos
  // mesmo horário só é repetição se também houver militares em comum; horário igual com militares totalmente diferentes são partes distintas da escala
  return m && TIPOS_REPETIDA.includes(m.tipo) && r && r.comuns > 0 ? { ...m, comuns: r.comuns } : null;
};
export const repetidaEntre = comparar;
// Procura, entre as outras escalas, as repetidas/semelhantes de uma escala (mais parecidas primeiro).
export function acharSemelhantes(escala, outras) {
  return (outras || []).filter(o => o !== escala && o.id !== escala.id).map(o => ({ outra: o, ...(comparar(escala, o) || {}) }))
    .filter(r => r.tipo).sort((x, y) => ORDEM_SIMIL[x.tipo] - ORDEM_SIMIL[y.tipo] || y.comuns - x.comuns);
}
// Todas as repetições/semelhanças entre as escalas já salvas (cada par uma vez).
export function paresSemelhantes(escalas) {
  const out = [];
  for (let i = 0; i < escalas.length; i++) for (let j = i + 1; j < escalas.length; j++) {
    const r = comparar(escalas[i], escalas[j]); if (r) out.push({ a: escalas[i], b: escalas[j], ...r });
  }
  return out.sort((x, y) => ORDEM_SIMIL[x.tipo] - ORDEM_SIMIL[y.tipo] || y.comuns - x.comuns);
}

// =====================================================================
// PROGRAMAÇÃO SEMANAL DE ISEO (planejamento: quem vai escalar em cada dia, antes de as escalas chegarem)
// prog = { dias: { 'AAAA-MM-DD': [ { h:'18h às 02h', me:2, eq:1, cota:'<id>', horas:8, obs:'' }, ... ] },
//          linhas: { '<segunda>': n }, notas: { '<segunda>': 'texto' } }
// =====================================================================
export function somarDias(iso, n) { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
export function segundaDaSemana(iso) { const dow = new Date(iso + 'T12:00:00Z').getUTCDay(); return somarDias(iso, -((dow + 6) % 7)); }
export function diasDaSemana(seg) { return Array.from({ length: 7 }, (_, i) => somarDias(seg, i)); }
export function celulaProgVazia(c) {
  return !c || (!String(c.h || '').trim() && !c.cota && !String(c.obs || '').trim() && (c.me === '' || c.me == null) && (c.eq === '' || c.eq == null) && !(c.mil && c.mil.length));
}
const numOu = (v, padrao) => (v === '' || v == null || !isFinite(Number(v))) ? padrao : Math.max(0, Number(v));
// militares e VRTE de uma célula da programação (sem cota escolhida não conta)
export function celulaProgCalc(c, cotaObj, taxas = TAXAS_PADRAO) {
  const horas = Number(c.horas) || Number(cotaObj && cotaObj.horas) || 8;
  const eq = numOu(c.eq, 1), nomes = (c.mil && c.mil.length) || 0;
  // com militares adicionados pelo nome, a quantidade passa a ser a deles (conta sozinha)
  const me = nomes ? (eq > 1 ? Math.ceil(nomes / eq) : nomes) : numOu(c.me, Number(taxas.me) || 2);
  const militares = nomes || me * eq;
  return { horas, me, eq, militares, porNome: !!nomes, vrte: militares * (Number(taxas[horas]) || 0), conta: !!c.cota };
}
export function linhasDaSemana(prog, seg, minimo = 4) {
  const dias = diasDaSemana(seg);
  let n = Math.max(minimo, Number(((prog || {}).linhas || {})[seg]) || 0);
  for (const d of dias) { const a = ((prog || {}).dias || {})[d] || []; for (let i = a.length - 1; i >= 0; i--) if (!celulaProgVazia(a[i])) { n = Math.max(n, i + 1); break; } }
  return n;
}

// Resumo da semana: total por dia e, por cota, programado x já lançado x saldo.
// cotasDoMes(mes) -> cotas válidas naquele mês (com o nome do mês); calc(mes) -> resultado de calcularCotas daquele mês
export function resumirProgramacao({ prog, seg, escalas, cotasDoMes, calc, taxas }) {
  const dias = diasDaSemana(seg), P = (prog && prog.dias) || {};
  const idCotaMes = {}; // mes -> Map(id -> cota)
  const cm = mes => idCotaMes[mes] || (idCotaMes[mes] = new Map((cotasDoMes(mes) || []).map(c => [c.id, c])));
  // lançado: dia|cota -> { mil, vrte }
  const lanc = new Map();
  for (const e of escalas || []) {
    if (!e.cotaId) continue;
    for (const x of e.entradas || []) {
      const k = x.data + '|' + e.cotaId, o = lanc.get(k) || { mil: 0, vrte: 0 };
      o.mil += 1; o.vrte += Number(taxas[e.horas]) || 0; lanc.set(k, o);
    }
  }
  // programado: dia|cota -> { mil, vrte } (todas as semanas, para o saldo do mês)
  const prg = new Map(), avisos = [], porDia = {};
  for (const [dia, cels] of Object.entries(P)) {
    (cels || []).forEach((c, i) => {
      if (celulaProgVazia(c)) return;
      const co = c.cota ? cm(dia.slice(0, 7)).get(c.cota) : null, r = celulaProgCalc(c, co, taxas);
      const naSemana = dias.includes(dia), rot = `${dia.slice(8, 10)}/${dia.slice(5, 7)} ESCALA ${String(i + 1).padStart(2, '0')}`;
      if (!c.cota) { if (naSemana) avisos.push(`${rot}: escolha a cota (sem cota ela não entra na soma).`); return; }
      if (!co) { if (naSemana) avisos.push(`${rot}: a cota escolhida não existe neste mês (escolha outra).`); return; }
      const k = dia + '|' + c.cota, o = prg.get(k) || { mil: 0, vrte: 0 }; o.mil += r.militares; o.vrte += r.vrte; prg.set(k, o);
      if (naSemana) { const d = porDia[dia] || (porDia[dia] = { mil: 0, vrte: 0 }); d.mil += r.militares; d.vrte += r.vrte; }
    });
  }
  const meses = [...new Set(dias.map(d => d.slice(0, 7)))].map(mes => {
    const res = calc(mes), porId = new Map((res.linhas || []).map(l => [l.id, l]));
    const diasMes = dias.filter(d => d.startsWith(mes));
    const usadas = new Set(); for (const k of prg.keys()) if (k.startsWith(mes)) usadas.add(k.slice(11)); // só as cotas que aparecem na programação
    const linhas = [...cm(mes).values()].filter(c => usadas.has(c.id)).map(c => {
      const l = porId.get(c.id) || {};
      let pMil = 0, pV = 0, lMil = 0, lV = 0, fV = 0, fM = 0;
      for (const d of diasMes) { const p = prg.get(d + '|' + c.id), q = lanc.get(d + '|' + c.id); pMil += p ? p.mil : 0; pV += p ? p.vrte : 0; lMil += q ? q.mil : 0; lV += q ? q.vrte : 0; fV += Math.max(0, (p ? p.vrte : 0) - (q ? q.vrte : 0)); fM += Math.max(0, (p ? p.mil : 0) - (q ? q.mil : 0)); }
      let faltaMes = 0; // tudo o que está programado no mês (todas as semanas) e ainda não foi lançado
      for (const [k, p] of prg) if (k.startsWith(mes) && k.endsWith('|' + c.id)) { const q = lanc.get(k); faltaMes += Math.max(0, p.vrte - (q ? q.vrte : 0)); }
      const saldoHoje = Number(l.vrteSaldo) || 0;
      return { id: c.id, nome: c.nome, horas: c.horas || null, progMil: pMil, progVrte: pV, lancMil: lMil, lancVrte: lV, faltaMil: fM, faltaVrte: fV,
        recebido: Number(l.vrte) || 0, saldoHoje, faltaMes, saldoDepois: saldoHoje - faltaMes };
    });
    const soma = k => linhas.reduce((s, x) => s + x[k], 0);
    return { mes, linhas, total: { progMil: soma('progMil'), progVrte: soma('progVrte'), lancMil: soma('lancMil'), lancVrte: soma('lancVrte'), faltaMil: soma('faltaMil'), faltaVrte: soma('faltaVrte'), recebido: soma('recebido'), saldoHoje: soma('saldoHoje'), faltaMes: soma('faltaMes'), saldoDepois: soma('saldoDepois') } };
  });
  return { dias, porDia, meses, avisos, totalSemana: dias.reduce((s, d) => ({ mil: s.mil + ((porDia[d] || {}).mil || 0), vrte: s.vrte + ((porDia[d] || {}).vrte || 0) }), { mil: 0, vrte: 0 }) };
}

// =====================================================================
// CONFERÊNCIA DE HORÁRIOS — concomitância da escala ordinária/diária (com GSE e dispensas) com as escalas de ISEO
// Lê o texto do arquivo (linhas de células), acha os militares que têm ISEO (pelo RG ou pelo nome completo),
// descobre em que parte do documento cada um está (ordinária, GSE, dispensa) e compara datas e horários.
// =====================================================================
const dMais = (isoStr, n) => { const d = new Date(isoStr + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const diaNum = isoStr => Math.floor(Date.parse(isoStr + 'T00:00:00Z') / 86400000);
const RE_DISP = /\b(DISPENS\w*|AFASTAD\w*|FERIAS|LICENCA\w*|ATESTAD\w*|LTS|LUTO|NUPCIAS|DISPENSA MEDICA|RESTRICAO|BAIXAD\w*)\b/;
const RE_DISP_TIT = /^\W*(DISPENS\w*|AFASTAD\w*|LICENCA\w*|FERIAS|ATESTAD\w*|BAIXAD\w*|RESTRICAO)\b/;
const RE_GSE = /\bGSE\b|\bESCALA EXTRA\b|\bSERVICO EXTRA\w*\b|\bEXTRA\b/;
const RE_ORD = /\b(ORDINARI\w*|EXPEDIENTE|PLANTAO|SERVICO|ESCALA DE SERVICO|GUARDA|PATRULHAMENTO|FORCA E PRESENCA)\b/;
// "18h às 02h" / "18h30 às 02h30" -> [início, fim] em minutos (fim passa de 1440 se vira a meia-noite)
export function intervaloHorario(h) {
  const m = String(h || '').match(/(\d{1,2})h(\d{2})?\s*(?:às|as|-)\s*(\d{1,2})h(\d{2})?/i);
  if (!m) return null;
  const ini = +m[1] * 60 + (+m[2] || 0); let fim = +m[3] * 60 + (+m[4] || 0);
  if (fim <= ini) fim += 1440;
  return [ini, fim];
}
export function analisarConcomitancia(arquivos, escalas) {
  // 1) índice dos militares que têm ISEO
  const entradasIseo = [];
  for (const e of escalas || []) for (const x of e.entradas || []) {
    if (!x.data) continue;
    const rgD = String(x.rg || '').replace(/\D/g, ''), nomeN = norm(x.nome || '');
    const it = { x, e, rgD, nomeN, chave: rgD || nomeN };
    entradasIseo.push(it);
  }
  const iseoPor = new Map(); // chave do militar -> entradas de ISEO
  for (const it of entradasIseo) { if (!iseoPor.has(it.chave)) iseoPor.set(it.chave, []); iseoPor.get(it.chave).push(it); }
  const militares = new Map(); // chave -> {rgD, nomeN, nome, posto}
  for (const it of entradasIseo) if (!militares.has(it.chave)) militares.set(it.chave, { chave: it.chave, rgD: it.rgD, nomeN: it.nomeN, nome: it.x.nome, posto: it.x.posto || it.x.postoOrig || '', rg: it.x.rg || '' });
  const rgsConhecidos = new Map(), nomesConhecidos = [];
  for (const m of militares.values()) { if (m.rgD.length >= 4) rgsConhecidos.set(m.rgD, m); if (m.nomeN.split(' ').length >= 2) nomesConhecidos.push(m); }

  const conflitos = [], resumos = [];
  const vistos = new Set();
  for (const arq of arquivos || []) {
    const linhas = typeof arq.texto === 'string' ? textoParaLinhas(arq.texto) : (arq.linhas || []);
    const txt = c => c.join(' ').replace(/\s+/g, ' ').trim();
    const todas = linhas.map(txt);
    let anoRef = 0;
    for (const t of todas) { const d = extrairDatas(t, 0, true); if (d.length) { anoRef = +d[0].slice(0, 4); break; } }
    if (!anoRef) anoRef = new Date().getFullYear();
    let dataAtual = '', horAtual = '', secao = 'ordinaria', iData = -1, iSecao = -1, iHor = -1; // posição das linhas de cabeçalho
    const achados = new Set(), datasArq = new Set();
    todas.forEach((t, i) => {
      if (!t) return;
      const limpo = t.replace(/(\d)\.(?=\d)/g, '$1').replace(/(\d)-(?=\d\b)/g, '$1');
      const N = ' ' + norm(t) + ' ';
      // quem aparece nesta linha?
      const noLinha = new Map();
      for (const d of limpo.match(/\d{4,9}/g) || []) { const m = rgsConhecidos.get(d); if (m) noLinha.set(m.chave, m); }
      for (const m of nomesConhecidos) if (!noLinha.has(m.chave) && N.includes(' ' + m.nomeN + ' ')) noLinha.set(m.chave, m);
      const datas = IGNORAR_DATA.test(norm(t)) ? [] : extrairDatas(t, anoRef);
      const hor = horarioDoTexto(t.replace(/\b24(?=\s*(?:h|:00)\b)/gi, '00')); // "12h às 24h" = até meia-noite
      if (!noLinha.size) { // linha de título / seção
        const n = norm(t);
        const ehObs = /\bOBS\b/.test(n); // "Obs: Férias até..." é observação de outro militar, não é cabeçalho
        if (ehObs) return;
        if (datas.length === 1) { dataAtual = datas[0]; datasArq.add(dataAtual); iData = i; }
        // dispensa só vira "seção" quando a palavra abre a linha (ex.: "DISPENSADOS", "FÉRIAS / LICENÇAS")
        if (RE_DISP_TIT.test(n)) { secao = 'dispensa'; iSecao = i; } else if (RE_GSE.test(n)) { secao = 'gse'; iSecao = i; } else if (RE_ORD.test(n)) { secao = 'ordinaria'; iSecao = i; }
        if (hor) { horAtual = hor; iHor = i; }
        return;
      }
      // linha com militar(es) que têm ISEO
      const n = norm(t);
      let tipo = secao;
      if (RE_DISP.test(n)) tipo = 'dispensa'; else if (RE_GSE.test(n)) tipo = 'gse';
      const dLinha = datas.length ? datas : (dataAtual ? [dataAtual] : []);
      if (datas.length === 1 && !dataAtual) { dataAtual = datas[0]; }
      const h = hor || horAtual;
      for (const m of noLinha.values()) {
        achados.add(m.chave);
        for (const it of iseoPor.get(m.chave) || []) {
          const dI = it.x.data;
          let achou = null;
          if (tipo === 'dispensa') {
            const ini = dLinha[0], fim = dLinha[dLinha.length - 1];
            if (ini && dI >= ini && dI <= fim) achou = { tipo: 'dispensa', dataArq: ini === fim ? ini : `${ini} a ${fim}`, horarioArq: '' };
          } else {
            const dd = dLinha[0];
            if (!dd || Math.abs(diaNum(dI) - diaNum(dd)) > 1) continue;
            const ivA = intervaloHorario(h), ivI = intervaloHorario(it.x.horario);
            if (ivA && ivI) {
              const a0 = diaNum(dd) * 1440 + ivA[0], a1 = diaNum(dd) * 1440 + ivA[1];
              const i0 = diaNum(dI) * 1440 + ivI[0], i1 = diaNum(dI) * 1440 + ivI[1];
              if (a0 < i1 && i0 < a1) achou = { tipo, dataArq: dd, horarioArq: h };
            } else if (dI === dd) achou = { tipo: 'verificar', dataArq: dd, horarioArq: h || '(horário não lido)', de: tipo };
          }
          if (!achou) continue;
          const k = [arq.id || arq.nome, m.chave, it.e.id, dI, it.x.horario, achou.tipo, achou.dataArq, i].join('|');
          if (vistos.has(k)) continue; vistos.add(k);
          conflitos.push({ ...achou, arquivo: arq.nome, arquivoId: arq.id || '', militar: m.nome, posto: m.posto, rg: m.rg, dataIseo: dI, horarioIseo: it.x.horario || '', escalaIseo: it.e.nome, escalaId: it.e.id, cotaId: it.e.cotaId || '', trecho: t.slice(0, 170), linha: i, lData: iData, lSecao: iSecao, lHor: iHor });
        }
      }
    });
    resumos.push({ id: arq.id || '', nome: arq.nome, linhas: todas.filter(Boolean).length, datas: [...datasArq].filter(Boolean).sort(), militares: achados.size });
  }
  conflitos.sort((a, b) => a.dataIseo.localeCompare(b.dataIseo) || a.militar.localeCompare(b.militar));
  return { conflitos, resumos, militaresIseo: militares.size };
}
