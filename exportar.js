// exportar.js — monta a planilha no modelo do relatório de ISEO (usa ExcelJS).
import { diaOuData, variosMeses, tituloRelatorio, infoDia, MESES_TIT } from './logica.js';

const FINA = { style: 'thin', color: { argb: 'FF000000' } };
const BORDA = { top: FINA, left: FINA, bottom: FINA, right: FINA };
const CENTRO = { horizontal: 'center', vertical: 'middle' };

// feriados = mapa { 'AAAA-MM-DD': 'nome' } dos feriados ligados. Data azul = segunda a sexta; vermelha = sábado, domingo ou feriado.
const AZUL = 'FF0070C0', VERMELHO = 'FFFF0000';

// Texto do mês (ou meses) do relatório, como no modelo: "DEZEMBRO de 2026", "OUTUBRO e NOVEMBRO de 2026".
function textoMeses(res) {
  const datas = res.secoes.flatMap(sec => sec.linhas.map(l => l.data)).sort();
  const meses = [...new Set(datas.map(d => d.slice(0, 7)))];
  if (!meses.length) return { plural: false, texto: '', ultimo: '', ano: '' };
  const anos = [...new Set(meses.map(x => x.slice(0, 4)))];
  const nome = x => MESES_TIT[+x.slice(5, 7) - 1] + (anos.length > 1 ? ' de ' + x.slice(0, 4) : '');
  const nomes = meses.map(nome);
  const lista = nomes.length > 1 ? nomes.slice(0, -1).join(', ') + ' e ' + nomes[nomes.length - 1] : nomes[0];
  const ult = meses[meses.length - 1];
  return { plural: meses.length > 1, texto: lista + (anos.length === 1 ? ' de ' + anos[0] : ''), ultimo: MESES_TIT[+ult.slice(5, 7) - 1].toLowerCase(), ano: ult.slice(0, 4) };
}

// Dados fixos do cabeçalho e do rodapé (modelo da 1ª Cia/8º BPM).
export const MODELO = {
  governo: ['GOVERNO DO ESTADO DO ESPÍRITO SANTO', 'POLÍCIA MILITAR', 'OITAVO BATALHÃO', '“Policial Militar, herói protetor da sociedade”'],
  ciBase: 'CI/PMES/4º CPOR/8º BPM/1ª CIA/Nº',
  cidade: 'Colatina – ES',
  vocativo: 'Senhor Subcomandante,',
  assinatura: ['THALYSON ELEOTÉRIO TRESMANN – 1º TEN QOCPM', 'RG 25.862-1/NF 4304934 – COMANDANTE DA 1ª CIA/8º BPM'],
  destino: ['Ao Senhor,', 'Subcomandante e Chefe da Divisão Operacional do 8º Batalhão', 'Endereço: Rua Pedro Epichim, nº 68, Colatina Velha, Colatina/ES, CEP 29.700-023'],
};

// opcoes = { ci: '204/2026' } — número da CI digitado na tela (vazio = "XXX/ano").
// Sem células mescladas: os títulos usam "centralizar na seleção" e o resumo das cotas tem fórmulas (editar RECEBIDA recalcula o saldo e o VRTE).
export async function gerarPlanilha(ExcelJS, res, filtro, cotasCalc, feriados = {}, opcoes = {}) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Escalas ISEO';
  const ws = wb.addWorksheet('Relatório ISEO');
  ws.columns = [{ width: 7 }, { width: 20 }, { width: 55 }, { width: 16 }, { width: 16 }, { width: 14 }]; // A ORD · B POSTO/GRAD. · C NOME · D RG · E NF · F DATA
  const multi = variosMeses(res);
  const M = textoMeses(res);
  const ARIAL = (o = {}) => ({ name: 'Arial', size: 10, ...o });
  const faixa = r => { for (let k = 1; k <= 6; k++) ws.getCell(r, k).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFBFBFBF' } }; ws.getRow(r).height = 15; };
  const texto = (r, v, o = {}) => { // linha de texto; "centro" = centralizada de A a F sem mesclar
    const c = ws.getCell(r, 1); c.value = v; c.font = ARIAL(o.font);
    if (o.centro) for (let k = 1; k <= 6; k++) ws.getCell(r, k).alignment = { horizontal: 'centerContinuous', vertical: 'middle' };
    else c.alignment = { horizontal: 'left', vertical: 'middle' };
    if (o.altura) ws.getRow(r).height = o.altura;
  };

  // ---- cabeçalho ----
  MODELO.governo.forEach((t, i) => texto(1 + i, t, { centro: true, font: { bold: true, size: i < 3 ? 12 : 11 }, altura: 21 }));
  try {
    const { BRASAO_PM, BRASAO_BPM } = await import('./brasoes.js');
    const i1 = wb.addImage({ base64: BRASAO_PM.b64, extension: 'png' }), i2 = wb.addImage({ base64: BRASAO_BPM.b64, extension: 'png' });
    ws.addImage(i1, { tl: { col: 0.25, row: 0.1 }, ext: { width: 80, height: 72 } });
    ws.addImage(i2, { tl: { col: 4.7, row: 0.1 }, ext: { width: 75, height: 70 } });
  } catch (e) { /* sem brasões: o cabeçalho segue só com o texto */ }
  const ano = M.ano || String(new Date().getFullYear());
  texto(6, `${MODELO.ciBase} ${String(opcoes.ci || '').trim() || 'XXX/' + ano}`);
  texto(7, `${MODELO.cidade}, XX de ${M.ultimo || 'XXXXX'} de ${ano}`);
  texto(9, MODELO.vocativo);
  texto(11, `Encaminho a Vossa Senhoria para análise e posterior deliberação, o relatório de escala ISEO referente ${M.plural ? 'aos meses' : 'ao mês'} de`, { altura: 16 });
  texto(12, `${M.texto || 'XXXXX'} na área da 1ª Cia/8º BPM, a saber:` + (filtro && filtro.modo === 'dias' && String(filtro.dias || '').trim() ? ` (dias: ${filtro.dias.trim()})` : ''), { altura: 16 });
  faixa(13);

  // ---- relação de nomes ----
  let r = 14;
  res.secoes.forEach((sec, n) => {
    if (n > 0) { faixa(r); r++; }
    for (let k = 1; k <= 6; k++) { const c = ws.getCell(r, k); c.border = BORDA; c.alignment = { horizontal: 'centerContinuous', vertical: 'middle' }; }
    const s = ws.getCell(r, 1); s.value = `ISEO - ${sec.horas} HORAS`; s.font = ARIAL({ bold: true, size: 11 });
    r++;
    ['ORD.', 'POSTO/GRAD.', 'NOME', 'RG', 'NF', 'DATA'].forEach((h, i) => { const c = ws.getCell(r, i + 1); c.value = h; c.font = ARIAL({ bold: true, size: 11 }); c.alignment = CENTRO; c.border = BORDA; });
    r++;
    for (const l of sec.linhas) {
      const vals = [l.ord, l.posto, l.nome, l.rg, l.nf && /^\d+$/.test(l.nf) ? Number(l.nf) : l.nf, diaOuData(l.data, multi)];
      vals.forEach((v, i) => {
        const c = ws.getCell(r, i + 1);
        c.value = i === 5 && !multi ? Number(v) : v; c.alignment = CENTRO; c.border = BORDA;
        c.font = i === 5
          ? { name: 'Calibri', size: 11, bold: true, color: { argb: infoDia(l.data, feriados).vermelha ? VERMELHO : AZUL } }
          : { name: 'Calibri', size: 11 };
      });
      r++;
    }
  });
  if (!res.secoes.length) { ws.getCell('A14').value = 'Nenhum militar encontrado para o filtro escolhido.'; r = 15; }

  // ---- rodapé: resumo das cotas (editável: mude RECEBIDA e o saldo/VRTE recalculam) ----
  r += 1;
  const inicioRodape = r;
  const usadas = cotasCalc ? cotasCalc.linhas : []; // todas as cotas do sistema, com os números do mês (iguais aos do quadro "3. Cotas de ISEO")
  if (usadas.length) {
    const cel = (rw, col, v, o = {}) => {
      const c = ws.getCell(rw, col); c.value = v; c.border = BORDA;
      c.alignment = { horizontal: col === 3 ? 'left' : 'center', vertical: 'middle', wrapText: true };
      c.font = ARIAL({ bold: o.negrito !== false, size: o.size || 11, color: o.cor ? { argb: o.cor } : undefined });
      if (o.fill) c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: o.fill } };
      if (o.fmt) c.numFmt = o.fmt;
      return c;
    };
    const CINZA = 'FFD9D9D9', VERM = 'FFFF0000';
    const mesTxt = cotasCalc.mes ? ` - ${MESES_TIT[+cotasCalc.mes.slice(5, 7) - 1]} DE ${cotasCalc.mes.slice(0, 4)}` : '';
    const altNome = c => Math.max(20, Math.ceil(String(c.nome).length / 48) * 15);
    const soma = fn => usadas.reduce((n, c) => n + fn(c), 0);
    // tabela 1 — quantidade de ISEO
    ws.getCell(r, 3).value = 'RESUMO DAS COTAS' + mesTxt; ws.getCell(r, 3).font = ARIAL({ bold: true, size: 11 }); r++;
    ['COTA', 'EXECUTADA', 'RECEBIDA', 'SALDO'].forEach((h, i) => cel(r, 3 + i, h, { fill: CINZA, size: 10 }));
    ws.getRow(r).height = 20; r++;
    const p1 = r;
    usadas.forEach(c => {
      cel(r, 3, c.nome, { size: 10 }); cel(r, 4, c.executada, { size: 12 }); cel(r, 5, c.recebida, { size: 12 });
      cel(r, 6, { formula: `E${r}-D${r}`, result: c.recebida - c.executada }, { size: 12, cor: c.recebida - c.executada < 0 ? VERM : undefined });
      ws.getRow(r).height = altNome(c); r++;
    });
    cel(r, 3, 'TOTAL', { fill: CINZA, size: 10 });
    cel(r, 4, { formula: `SUM(D${p1}:D${r - 1})`, result: soma(c => c.executada) }, { fill: CINZA, size: 12 });
    cel(r, 5, { formula: `SUM(E${p1}:E${r - 1})`, result: soma(c => c.recebida) }, { fill: CINZA, size: 12 });
    cel(r, 6, { formula: `E${r}-D${r}`, result: soma(c => c.recebida - c.executada) }, { fill: CINZA, size: 12 });
    ws.getRow(r).height = 20; r += 2;
    // tabela 2 — VRTE (recebido = RECEBIDA × valor da hora, quando a cota tem um só valor; senão, o valor fixo do sistema)
    ['COTA', 'VRTE RECEBIDO', 'VRTE EXECUTADO', 'SALDO DE VRTE'].forEach((h, i) => cel(r, 3 + i, h, { fill: CINZA, size: 10 }));
    ws.getRow(r).height = 30; r++;
    const p2 = r;
    usadas.forEach((c, i) => {
      const taxa = !c.temSub && c.baseTaxa > 0 && c.recebida * c.baseTaxa === c.vrte ? c.baseTaxa : 0;
      cel(r, 3, c.nome, { size: 10 });
      cel(r, 4, taxa ? { formula: `E${p1 + i}*${taxa}`, result: c.vrte } : c.vrte, { size: 11, fmt: '#,##0' });
      cel(r, 5, c.vrteExec, { size: 11, fmt: '#,##0' });
      cel(r, 6, { formula: `D${r}-E${r}`, result: c.vrte - c.vrteExec }, { size: 11, fmt: '#,##0', cor: c.vrte - c.vrteExec < 0 ? VERM : undefined });
      ws.getRow(r).height = altNome(c); r++;
    });
    cel(r, 3, 'TOTAL DE VRTE', { fill: CINZA, size: 10 });
    cel(r, 4, { formula: `SUM(D${p2}:D${r - 1})`, result: soma(c => c.vrte) }, { fill: CINZA, size: 11, fmt: '#,##0' });
    cel(r, 5, { formula: `SUM(E${p2}:E${r - 1})`, result: soma(c => c.vrteExec) }, { fill: CINZA, size: 11, fmt: '#,##0' });
    cel(r, 6, { formula: `D${r}-E${r}`, result: soma(c => c.vrte - c.vrteExec) }, { fill: CINZA, size: 11, fmt: '#,##0' });
    ws.getRow(r).height = 20; r += 1;
  }

  // ---- rodapé: assinatura e endereçamento ----
  r += 2;
  MODELO.assinatura.forEach(t => { texto(r, t, { centro: true, font: { size: 10 } }); r++; });
  r += 3;
  MODELO.destino.forEach(t => { texto(r, t, { font: { size: 10 } }); r++; });

  // o rodapé (resumo + assinatura + endereçamento) não pode ser cortado entre duas páginas: se não couber no que sobra da página, começa na próxima
  const fim = r - 1, alt = n => ws.getRow(n).height || 15, CAP = 880; // CAP ≈ altura útil de uma página A4 em pontos (com a escala de "caber na largura")
  let y = 0, paginaIni = 1, paginaDoRodape = null;
  for (let n = 1; n <= fim; n++) {
    if (y + alt(n) > CAP) { y = 0; if (n <= inicioRodape) paginaIni = n; }
    if (n === inicioRodape) paginaDoRodape = y;
    y += alt(n);
  }
  let quebra = false; { let y2 = paginaDoRodape; for (let n = inicioRodape; n <= fim; n++) { if (y2 + alt(n) > CAP) { quebra = true; break; } y2 += alt(n); } }
  if (quebra && inicioRodape > 1 && paginaDoRodape > 0) ws.getRow(inicioRodape - 1).addPageBreak();

  // impressão: A4 em pé, uma página de largura
  ws.pageSetup = { paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0, horizontalCentered: true, margins: { left: 0.5, right: 0.5, top: 0.5, bottom: 0.6, header: 0.3, footer: 0.3 }, printArea: `A1:F${r}` };

  if (cotasCalc && cotasCalc.linhas.length) {
    const wc = wb.addWorksheet('Cotas');
    const n = cotasCalc.linhas.length;
    const colTotal = 2 + n;
    wc.getColumn(1).width = 40;
    cotasCalc.linhas.forEach((_, i) => { wc.getColumn(2 + i).width = 18; });
    wc.getColumn(colTotal).width = 14;
    const estilo = (c, o = {}) => {
      c.border = BORDA; c.alignment = { ...CENTRO, wrapText: true };
      c.font = { name: 'Calibri', size: o.size || 11, bold: o.bold !== false, color: o.cor ? { argb: o.cor } : undefined };
      if (o.fill) c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: o.fill } };
    };
    if (cotasCalc.mes) { const m = wc.getCell(1, 1); m.value = `COTAS DE ${MESES_TIT[+cotasCalc.mes.slice(5, 7) - 1]} DE ${cotasCalc.mes.slice(0, 4)}`; estilo(m, { size: 11 }); }
    cotasCalc.linhas.forEach((c, i) => { const x = wc.getCell(1, 2 + i); x.value = c.nome; estilo(x, { size: 10 }); });
    const th = wc.getCell(1, colTotal); th.value = 'TOTAL'; estilo(th, { size: 10 });
    const T = cotasCalc.total;
    const linha = (rw, rotulo, fn, tot, extra) => {
      const a = wc.getCell(rw, 1); a.value = rotulo; estilo(a, { size: 12 });
      cotasCalc.linhas.forEach((c, i) => { const x = wc.getCell(rw, 2 + i); x.value = fn(c); estilo(x, extra ? extra(c) : { size: 12 }); });
      const t = wc.getCell(rw, colTotal); t.value = tot; estilo(t, extra ? extra({ saldo: 1, recebida: 0 }) : { size: 12 });
      wc.getRow(rw).height = 22;
    };
    const verm = () => ({ size: 12, cor: 'FFFF0000' });
    linha(2, 'QUANTIDADE DE ISEO EXECUTADA', c => c.executada, T.executada);
    linha(4, 'QUANTIDADE DE ISEO RECEBIDA', c => c.recebida, T.recebida);
    linha(6, 'SALDO DE ISEO', c => c.saldo, T.saldo, verm);
    linha(8, 'QUANTIDADE DE VRTE', c => c.vrte, T.vrte, c => ({ size: 11, fill: c.saldo === 0 && c.recebida > 0 ? 'FFA9D08E' : undefined }));
    linha(10, 'VRTE EXECUTADO', c => c.vrteExec, T.vrteExec);
    linha(12, 'SALDO DE VRTE', c => c.vrteSaldo, T.vrteSaldo, verm);
    linha(14, 'TOTAL DE VRTE RECEBIDO (recebida + acréscimos)', c => c.vrte, T.vrte);
    if (cotasCalc.linhas.some(c => c.subLinhas)) { // cotas subdivididas por carga horária
      linha(16, 'SALDO POR CARGA HORÁRIA (recebido - executado)', c => (c.subLinhas ? c.subLinhas.map(l => `${l.h} h: recebeu ${l.recebida} · usou ${l.executada} · saldo ${l.saldo}`).join('\n') : ''), '', () => ({ size: 10 }));
      wc.getRow(16).height = 52;
    }
  }
  return wb.xlsx.writeBuffer();
}

// Planilha "CONFERÊNCIA RELATÓRIO ISEO": uma aba por "operação + horas"; cada linha é uma equipe, com todos os
// militares na mesma célula (separados por " // "), data, horário, E-DOCS e OBS. Cabeçalho amarelo com filtro, como no modelo.
export async function gerarControle(ExcelJS, grupos) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Escalas ISEO';
  const usados = new Set();
  for (const g of grupos) {
    let nome = g.titulo.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31).trim() || 'ISEO', k = 2;
    while (usados.has(nome.toUpperCase())) nome = nome.slice(0, 28) + ' ' + k++;
    usados.add(nome.toUpperCase());
    const ws = wb.addWorksheet(nome);
    ws.columns = [{ width: 110 }, { width: 13 }, { width: 15 }, { width: 24 }, { width: 45 }];
    const cab = ws.getRow(3);
    ['', 'DATA', 'HORÁRIO', 'E-DOCS', 'OBS'].forEach((t, i) => {
      const c = cab.getCell(i + 1);
      c.value = i === 0 ? g.titulo : t;
      c.font = { name: 'Calibri', size: 12, bold: true };
      c.alignment = CENTRO; c.border = BORDA;
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFF00' } };
    });
    g.linhas.forEach((l, n) => {
      const row = ws.getRow(4 + n);
      const [a, m, d] = l.data.split('-').map(Number);
      const vals = [l.militares, new Date(Date.UTC(a, m - 1, d)), l.horario, l.edocsTexto, l.obs];
      vals.forEach((v, i) => {
        const c = row.getCell(i + 1);
        c.value = v;
        c.font = { name: 'Calibri', size: 10 };
        c.border = BORDA;
        c.alignment = i === 0 || i === 4 ? { vertical: 'middle', wrapText: true } : i === 3 ? { vertical: 'middle', horizontal: 'center', wrapText: true } : CENTRO;
        if (i === 1) c.numFmt = 'dd/mm/yyyy';
        // verde claro = enviado; amarelo = só algumas guarnições enviaram; vermelho claro = ainda não enviado
        c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: l.enviado ? 'FFC6EFCE' : l.feitas ? 'FFFFEB9C' : 'FFFFC7CE' } };
      });
      row.height = Math.max(15, Math.ceil(l.militares.length / 120) * 14);
    });
    ws.autoFilter = { from: { row: 3, column: 1 }, to: { row: 3, column: 5 } };
    ws.views = [{ state: 'frozen', ySplit: 3 }];
  }
  if (!grupos.length) wb.addWorksheet('CONFERÊNCIA');
  return wb.xlsx.writeBuffer();
}

// Planilha "MAIS ANTIGO DE CADA ESCALA": aba 1 = uma linha por equipe (escala × data); aba 2 = os nomes, sem repetir, por antiguidade.
export async function gerarMaisAntigos(ExcelJS, linhas, titulo = '') {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Escalas ISEO';
  const cabec = (ws, tits, larg) => {
    ws.columns = larg.map(width => ({ width }));
    const r = ws.getRow(1);
    tits.forEach((t, i) => {
      const c = r.getCell(i + 1);
      c.value = t; c.font = { name: 'Calibri', size: 11, bold: true }; c.alignment = CENTRO; c.border = BORDA;
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFF00' } };
    });
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: tits.length } };
  };
  const estilo = (row, n, esq = []) => {
    for (let i = 1; i <= n; i++) {
      const c = row.getCell(i);
      c.font = c.font && c.font.bold ? c.font : { name: 'Calibri', size: 10 };
      c.border = BORDA;
      c.alignment = esq.includes(i) ? { vertical: 'middle', wrapText: true } : CENTRO;
    }
  };
  const diaSem = d => ['DOM', 'SEG', 'TER', 'QUA', 'QUI', 'SEX', 'SÁB'][new Date(Date.UTC(...d.split('-').map((x, i) => (i === 1 ? +x - 1 : +x)))).getUTCDay()];
  const ws = wb.addWorksheet('MAIS ANTIGOS');
  cabec(ws, ['DATA', 'DIA', 'HORÁRIO', 'ESCALA', 'OPERAÇÃO', 'POSTO/GRAD.', 'NOME (MAIS ANTIGO)', 'RG', 'NF', 'MILITARES', 'RELATÓRIO', 'MAIS ANTIGO POR GUARNIÇÃO', 'TODOS OS MILITARES', 'AVISO'],
    [12, 7, 14, 34, 28, 12, 34, 13, 11, 10, 18, 52, 80, 40]);
  linhas.forEach((l, n) => {
    const row = ws.getRow(2 + n);
    const [a, m, d] = l.data.split('-').map(Number);
    const aviso = [l.antigo.empate ? 'Empate de posto (sem tabela de antiguidade): ' + l.antigo.nomeEmpate : '', l.antigo.naTabela === false ? 'Não está na tabela de antiguidade' : ''].filter(Boolean).join(' · ');
    const gu = l.gus.map(g => `Gu ${g.n}: ${g.posto} ${g.nome}`).join('\n');
    [new Date(Date.UTC(a, m - 1, d)), diaSem(l.data), l.horario, l.nome, l.operacao, l.antigo.posto, l.antigo.nome, l.antigo.rg, l.antigo.nf, l.total, l.enviado ? 'Entregue' : l.devendo ? 'DEVENDO' : 'A vencer', gu, l.todos, aviso]
      .forEach((v, i) => { row.getCell(i + 1).value = v; });
    estilo(row, 14, [4, 5, 7, 12, 13, 14]);
    row.getCell(11).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: l.enviado ? 'FFC6EFCE' : l.devendo ? 'FFFFC7CE' : 'FFFFEB9C' } };
    row.getCell(1).numFmt = 'dd/mm/yyyy';
    if (aviso) row.getCell(14).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFEB9C' } };
    row.height = Math.max(16, l.gus.length * 14, Math.ceil(l.todos.length / 85) * 14);
  });
  // aba 2: nomes sem repetir, em ordem de antiguidade, contando só os relatórios que ainda faltam entregar
  const vistos = new Map();
  for (const l of linhas) {
    const k = l.antigo.rg || l.antigo.nome;
    const v = vistos.get(k) || { ...l.antigo, dev: [], venc: [] };
    if (!l.enviado) (l.devendo ? v.dev : v.venc).push(l.data);
    vistos.set(k, v);
  }
  const ws2 = wb.addWorksheet('FALTAM ENTREGAR');
  cabec(ws2, ['POSTO/GRAD.', 'NOME', 'RG', 'NF', 'QTD. DEVENDO (ISEO JÁ PASSOU)', 'QTD. A VENCER', 'DATAS DEVENDO', 'DATAS A VENCER'], [13, 36, 13, 11, 20, 14, 40, 40]);
  const fmtDs = a => [...new Set(a)].sort().map(x => x.split('-').reverse().slice(0, 2).join('/')).join(', ');
  [...vistos.values()].sort((x, y) => x.ordem - y.ordem || x.nome.localeCompare(y.nome)).forEach((v, n) => {
    const row = ws2.getRow(2 + n);
    [v.posto, v.nome, v.rg, v.nf, v.dev.length, v.venc.length, fmtDs(v.dev), fmtDs(v.venc)].forEach((x, i) => { row.getCell(i + 1).value = x; });
    estilo(row, 8, [2, 7, 8]);
    if (v.dev.length) row.getCell(5).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFC7CE' } };
    else if (!v.venc.length) row.getCell(5).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFC6EFCE' } };
  });
  if (titulo) wb.title = titulo;
  return wb.xlsx.writeBuffer();
}

// Saldo das cotas do mês: uma linha por cota (recebido, executado e saldo em ISEO e em VRTE), com total.
export async function gerarSaldoCotas(ExcelJS, calc, rotuloMes = '') {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('SALDO DAS COTAS', { views: [{ state: 'frozen', ySplit: 3 }], pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  const cab = ['COTA', 'HORAS', 'ISEO RECEBIDA', 'ISEO EXECUTADA', 'SALDO DE ISEO', 'VRTE RECEBIDO', 'VRTE EXECUTADO', 'SALDO DE VRTE', 'SITUAÇÃO'];
  ws.columns = [{ width: 34 }, { width: 9 }, { width: 14 }, { width: 15 }, { width: 14 }, { width: 15 }, { width: 16 }, { width: 15 }, { width: 22 }];
  ws.getCell('A1').value = `SALDO DAS COTAS DE ISEO — ${rotuloMes}`; ws.getCell('A1').font = { bold: true, size: 14 };
  ws.getCell('A2').value = `Gerado em ${new Date().toLocaleDateString('pt-BR')} às ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`; ws.getCell('A2').font = { italic: true, size: 9, color: { argb: 'FF555555' } };
  const h = ws.getRow(3); cab.forEach((t, i) => { const c = h.getCell(i + 1); c.value = t; c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F4E79' } }; c.alignment = { ...CENTRO, wrapText: true }; c.border = BORDA; });
  h.height = 30;
  let r = 4; const ini = r;
  for (const x of calc.linhas) {
    const situ = (x.saldo < 0 || x.vrteSaldo < 0) ? 'ESTOUROU A COTA' : (!x.vrte && !x.recebida) ? 'SEM COTA LANÇADA' : (x.saldo === 0 && x.vrteSaldo === 0) ? 'ZERADA' : 'COM SALDO';
    const row = ws.getRow(r);
    row.getCell(1).value = x.nome; row.getCell(2).value = x.horas ? `${x.horas}h` : 'qualquer';
    row.getCell(3).value = x.recebida; row.getCell(4).value = x.executada;
    row.getCell(5).value = { formula: `C${r}-D${r}`, result: x.recebida - x.executada };
    row.getCell(6).value = x.vrte; row.getCell(7).value = x.vrteExec;
    row.getCell(8).value = { formula: `F${r}-G${r}`, result: x.vrte - x.vrteExec };
    row.getCell(9).value = situ;
    for (let c = 1; c <= 9; c++) { const cell = row.getCell(c); cell.border = BORDA; cell.alignment = c === 1 ? { vertical: 'middle' } : CENTRO; }
    const cor = situ === 'ESTOUROU A COTA' ? 'FFC00000' : situ === 'ZERADA' ? 'FF7F6000' : null;
    if (cor) for (const c of [5, 8, 9]) row.getCell(c).font = { bold: true, color: { argb: cor } };
    r++;
  }
  const fim = r - 1, t = ws.getRow(r);
  t.getCell(1).value = 'TOTAL'; t.getCell(2).value = '';
  const T = calc.total, soma = (col, v) => ({ formula: fim >= ini ? `SUM(${col}${ini}:${col}${fim})` : '0', result: v });
  t.getCell(3).value = soma('C', T.recebida); t.getCell(4).value = soma('D', T.executada); t.getCell(5).value = soma('E', T.saldo);
  t.getCell(6).value = soma('F', T.vrte); t.getCell(7).value = soma('G', T.vrteExec); t.getCell(8).value = soma('H', T.vrteSaldo);
  for (let c = 1; c <= 9; c++) { const cell = t.getCell(c); cell.font = { bold: true }; cell.border = BORDA; cell.alignment = c === 1 ? { vertical: 'middle' } : CENTRO; cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDDEBF7' } }; }
  if (calc.semCota) { ws.getCell(`A${r + 2}`).value = `Atenção: ${calc.semCota} militar(es) escalado(s) neste mês estão em escalas sem cota (não debitam de nenhuma).`; ws.getCell(`A${r + 2}`).font = { italic: true, color: { argb: 'FFC00000' } }; }
  // detalhe por carga horária (cotas com VRTE subdividido em 6 h / 8 h / 12 h)
  const comSub = calc.linhas.filter(x => x.subLinhas && x.subLinhas.length);
  if (comSub.length) {
    const w2 = wb.addWorksheet('POR CARGA HORÁRIA', { pageSetup: { paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
    w2.columns = [{ width: 34 }, { width: 12 }, { width: 14 }, { width: 15 }, { width: 14 }, { width: 15 }];
    w2.getCell('A1').value = `SALDO POR CARGA HORÁRIA — ${rotuloMes}`; w2.getCell('A1').font = { bold: true, size: 14 };
    const h2 = w2.getRow(3); ['COTA', 'CARGA HORÁRIA', 'ISEO RECEBIDA', 'ISEO EXECUTADA', 'SALDO', 'VRTE'].forEach((tt, i) => { const c = h2.getCell(i + 1); c.value = tt; c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F4E79' } }; c.alignment = { ...CENTRO, wrapText: true }; c.border = BORDA; });
    let q = 4;
    for (const x of comSub) for (const l of x.subLinhas) {
      const row = w2.getRow(q++);
      row.getCell(1).value = x.nome; row.getCell(2).value = `${l.h}h`; row.getCell(3).value = l.recebida; row.getCell(4).value = l.executada;
      row.getCell(5).value = { formula: `C${q - 1}-D${q - 1}`, result: l.recebida - l.executada }; row.getCell(6).value = l.vrte;
      for (let c = 1; c <= 6; c++) { const cell = row.getCell(c); cell.border = BORDA; cell.alignment = c === 1 ? { vertical: 'middle' } : CENTRO; }
      if (l.saldo < 0) row.getCell(5).font = { bold: true, color: { argb: 'FFC00000' } };
    }
  }
  return wb.xlsx.writeBuffer();
}

// Comparação de cotas entre dois meses. linhas: [{ nome, horas, a: linhaCalculada|null, b: linhaCalculada|null }]
export const METRICAS_COMP = [['recebida', 'ISEO RECEBIDA'], ['executada', 'ISEO EXECUTADA'], ['saldo', 'SALDO DE ISEO'], ['vrte', 'VRTE RECEBIDO'], ['vrteExec', 'VRTE EXECUTADO'], ['vrteSaldo', 'SALDO DE VRTE']];
export async function gerarComparaCotas(ExcelJS, linhas, totA, totB, rotA, rotB) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('COMPARAR COTAS', { views: [{ state: 'frozen', xSplit: 1, ySplit: 4 }], pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  ws.getColumn(1).width = 30;
  for (let c = 2; c <= 1 + METRICAS_COMP.length * 3; c++) ws.getColumn(c).width = 10.5;
  ws.getCell('A1').value = `COMPARAÇÃO DE COTAS DE ISEO — ${rotA} x ${rotB}`; ws.getCell('A1').font = { bold: true, size: 14 };
  ws.getCell('A2').value = `Diferença = ${rotA} menos ${rotB}. Gerado em ${new Date().toLocaleDateString('pt-BR')}.`; ws.getCell('A2').font = { italic: true, size: 9, color: { argb: 'FF555555' } };
  const azul = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F4E79' } }, cinza = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2E75B6' } };
  const h3 = ws.getRow(3), h4 = ws.getRow(4);
  const estilo = (c, fill) => { c.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 9 }; c.fill = fill; c.alignment = { ...CENTRO, wrapText: true }; c.border = BORDA; };
  h3.getCell(1).value = 'COTA'; estilo(h3.getCell(1), azul); estilo(h4.getCell(1), azul);
  METRICAS_COMP.forEach(([, rot], i) => {
    const c0 = 2 + i * 3;
    ws.mergeCells(3, c0, 3, c0 + 2); h3.getCell(c0).value = rot;
    const fA = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2E75B6' } }, fB = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFC55A11' } }, fD = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF7F7F7F' } };
    for (let k = 0; k < 3; k++) { estilo(h3.getCell(c0 + k), azul); estilo(h4.getCell(c0 + k), k === 0 ? fA : k === 1 ? fB : fD); const gb = { style: 'medium', color: { argb: 'FFFFFFFF' } }; if (k === 0) { h3.getCell(c0).border = { ...BORDA, left: gb }; h4.getCell(c0).border = { ...BORDA, left: gb }; } }
    h4.getCell(c0).value = rotA; h4.getCell(c0 + 1).value = rotB; h4.getCell(c0 + 2).value = 'DIF.';
  });
  h3.height = 26; h4.height = 18;
  const colL = n => { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
  let r = 5;
  const escreve = (nome, a, b, total) => {
    const row = ws.getRow(r);
    row.getCell(1).value = nome; row.getCell(1).border = BORDA; row.getCell(1).alignment = { vertical: 'middle' };
    METRICAS_COMP.forEach(([k], i) => {
      const c0 = 2 + i * 3, va = a ? a[k] : null, vb = b ? b[k] : null;
      row.getCell(c0).value = va; row.getCell(c0 + 1).value = vb;
      const A = colL(c0) + r, B = colL(c0 + 1) + r;
      row.getCell(c0 + 2).value = va == null || vb == null ? null : { formula: `${A}-${B}`, result: va - vb };
      const GROSSA = { style: 'medium', color: { argb: 'FF1F4E79' } };
      for (let q = 0; q < 3; q++) {
        const cell = row.getCell(c0 + q); cell.border = { ...BORDA, ...(q === 0 ? { left: GROSSA } : {}), ...(i === METRICAS_COMP.length - 1 && q === 2 ? { right: GROSSA } : {}) }; cell.alignment = CENTRO;
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: q === 0 ? 'FFE6F0FB' : q === 1 ? 'FFFDEEDB' : 'FFEEEEEE' } };
      }
      if (va != null && vb != null && va - vb !== 0) row.getCell(c0 + 2).font = { bold: true, color: { argb: va - vb < 0 ? 'FFC00000' : 'FF1E7B34' } };
    });
    if (total) for (let c = 1; c <= 1 + METRICAS_COMP.length * 3; c++) { const cell = row.getCell(c); cell.font = { ...(cell.font || {}), bold: true }; const ci = c === 1 ? -1 : (c - 2) % 3; cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: ci === 0 ? 'FFB9D4F0' : ci === 1 ? 'FFF7CFA0' : ci === 2 ? 'FFD0D0D0' : 'FFDDEBF7' } }; }
    r++;
  };
  for (const l of linhas) escreve(l.nome + (l.horas ? ` (${l.horas}h)` : ''), l.a, l.b, false);
  escreve('TOTAL', totA, totB, true);
  ws.getCell(`A${r + 1}`).value = 'Células em branco: a cota não existe naquele mês.'; ws.getCell(`A${r + 1}`).font = { italic: true, size: 9 };
  return wb.xlsx.writeBuffer();
}

// Programação semanal de ISEO no modelo da folha de planejamento (um bloco por ESCALA, uma coluna por dia).
// dados = { seg, dias[7], nLinhas, celula(dia, i) -> {h, me, eq, cotaNome, horas, obs, vrte, militares} | null,
//           vermelho(dia)->bool, nomeDia(dia), totalDia(dia)->{mil,vrte}, resumo (de resumirProgramacao), nota }
export async function gerarProgramacaoSemanal(ExcelJS, dados) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('PROGRAMAÇÃO SEMANAL', { views: [{ state: 'frozen', ySplit: 4 }], pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.3, right: 0.3, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 } } });
  for (let c = 1; c <= 8; c++) ws.getColumn(c).width = 25;
  const br = iso => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
  const d0 = dados.dias[0], d6 = dados.dias[6];
  const mesesTxt = [...new Set(dados.dias.map(d => +d.slice(5, 7) - 1))].map(m => MESES_TIT[m].toLowerCase()).join(' e ');
  ws.getCell('A1').value = 'PLANEJAMENTO DE ESCALAS - ISEO | 1ª CIA/8º BPM'; ws.getCell('A1').font = { bold: true, size: 14, color: { argb: 'FF1F3A5F' } };
  ws.getCell('A2').value = `${br(d0)} a ${br(d6)} | ${mesesTxt} de ${d6.slice(0, 4)}`; ws.getCell('A2').font = { size: 11 };
  const fillSolido = argb => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
  const FINA2 = { style: 'thin', color: { argb: 'FF7F7F7F' } }, B = { top: FINA2, left: FINA2, bottom: FINA2, right: FINA2 };
  // cabeçalho dos dias
  const h = ws.getRow(4); h.height = 32;
  dados.dias.forEach((d, i) => {
    const c = h.getCell(i + 1); c.value = `${d.slice(8, 10)}/${d.slice(5, 7)}\n${dados.nomeDia(d)}`;
    c.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 12 }; c.fill = fillSolido(dados.vermelho(d) ? 'FFC00000' : 'FF1F4E79'); c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }; c.border = B;
  });
  let r = 5;
  const rotulos = ['Horário', 'Qtd MEs', 'Tipo Cota', 'QTD de equipes/VTR', 'Local / obs.', ...(dados.temMil ? ['Militares'] : [])];
  for (let i = 0; i < dados.nLinhas; i++) {
    const tit = ws.getRow(r); tit.getCell(1).value = null;
    dados.dias.forEach((d, k) => {
      const c = tit.getCell(k + 1); c.value = `ESCALA ${String(i + 1).padStart(2, '0')}`; c.font = { bold: true }; c.fill = fillSolido('FFE7ECF3'); c.alignment = { horizontal: 'center', vertical: 'middle' };
      c.border = { top: FINA2, left: FINA2, right: FINA2 };
    });
    r++;
    for (let j = 0; j < rotulos.length; j++) {
      const row = ws.getRow(r);
      dados.dias.forEach((d, k) => {
        const cel = dados.celula(d, i), c = row.getCell(k + 1);
        const v = cel ? [cel.h, cel.me, cel.cotaNome, cel.eq, cel.obs, cel.milTxt][j] : '';
        c.value = `${rotulos[j]}: ${v === '' || v == null ? '' : (j === 5 ? '\n' : '') + v}`;
        c.alignment = { vertical: 'middle', wrapText: true }; c.font = { size: 10, bold: j === 2 && !!(cel && cel.cotaNome) };
        c.border = { left: FINA2, right: FINA2, ...(j === rotulos.length - 1 ? { bottom: FINA2 } : {}) };
      });
      if (j === 5) { const mx = Math.max(1, ...dados.dias.map(d => { const cc = dados.celula(d, i); return cc && cc.milTxt ? cc.milTxt.split('\n').length : 0; })); row.height = 14 * (mx + 1); }
      r++;
    }
  }
  // total do dia
  const t = ws.getRow(r);
  dados.dias.forEach((d, k) => {
    const x = dados.totalDia(d), c = t.getCell(k + 1);
    c.value = `TOTAL: ${x.mil} militares\n${x.vrte.toLocaleString('pt-BR')} VRTE`; c.font = { bold: true }; c.fill = fillSolido('FFD9E1F2'); c.alignment = { ...CENTRO, wrapText: true }; c.border = B;
  });
  t.height = 32; r += 2;
  // conferência com as cotas
  for (const m of dados.resumo.meses) {
    ws.getCell(`A${r}`).value = `COTAS DA PROGRAMAÇÃO — ${MESES_TIT[+m.mes.slice(5, 7) - 1]}/${m.mes.slice(0, 4)}`; ws.getCell(`A${r}`).font = { bold: true, size: 12 }; r++;
    if (!m.linhas.length) continue;
    const cab = ['COTA', 'VRTE RECEBIDO NO MÊS', 'SALDO HOJE (ESCALAS JÁ LANÇADAS)', 'PROGRAMADO NA SEMANA (militares)', 'PROGRAMADO NA SEMANA (VRTE)', 'SERÁ DEBITADO (PROGRAMAÇÃO DO MÊS)', 'SALDO DEPOIS DA PROGRAMAÇÃO'];
    const hh = ws.getRow(r); hh.height = 62;
    cab.forEach((tt, i) => { const c = hh.getCell(i + 1); c.value = tt; c.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 }; c.fill = fillSolido('FF1F4E79'); c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }; c.border = B; }); 
    r++;
    const linha = (x, nome, total) => {
      const row = ws.getRow(r++);
      const vals = [nome, x.recebido, x.saldoHoje, x.progMil, x.progVrte, x.faltaMes, x.saldoDepois];
      vals.forEach((v, i) => { const c = row.getCell(i + 1); c.value = v; c.border = B; c.alignment = i === 0 ? { vertical: 'middle' } : CENTRO; if (i > 0) c.numFmt = '#,##0'; if (total) { c.font = { bold: true }; c.fill = fillSolido('FFD9E1F2'); } });
      if (x.saldoDepois < 0) row.getCell(7).font = { bold: true, color: { argb: 'FFC00000' } };
    };
    for (const x of m.linhas) linha(x, x.nome + (x.horas ? ` (${x.horas}h)` : ''), false);
    linha(m.total, 'TOTAL', true);
    r++;
  }
  if (dados.resumo.avisos.length) {
    ws.getCell(`A${r}`).value = 'AVISOS'; ws.getCell(`A${r}`).font = { bold: true, color: { argb: 'FFC00000' } }; r++;
    for (const a of dados.resumo.avisos) { ws.getCell(`A${r}`).value = '• ' + a; ws.getCell(`A${r}`).font = { color: { argb: 'FFC00000' }, size: 10 }; r++; }
    r++;
  }
  if (dados.nota) { ws.getCell(`A${r}`).value = 'OBSERVAÇÕES DA SEMANA'; ws.getCell(`A${r}`).font = { bold: true }; r++; ws.getCell(`A${r}`).value = dados.nota; ws.getCell(`A${r}`).alignment = { wrapText: true, vertical: 'top' }; ws.mergeCells(`A${r}:H${r}`); ws.getRow(r).height = Math.max(30, 15 * Math.ceil(dados.nota.length / 140)); r++; }
  ws.getCell(`A${r + 1}`).value = `Gerado em ${new Date().toLocaleDateString('pt-BR')} às ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`; ws.getCell(`A${r + 1}`).font = { italic: true, size: 9, color: { argb: 'FF555555' } };
  return wb.xlsx.writeBuffer();
}

// Auditoria: uma linha por ação registrada (quem, quando, o quê).
export async function gerarAuditoria(ExcelJS, linhas, titulo) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('AUDITORIA', { views: [{ state: 'frozen', ySplit: 3 }], pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  ws.columns = [{ width: 20 }, { width: 28 }, { width: 34 }, { width: 30 }, { width: 80 }];
  ws.getCell('A1').value = 'AUDITORIA DO PROGRAMA DE ESCALAS DE ISEO'; ws.getCell('A1').font = { bold: true, size: 14, color: { argb: 'FF1F3A5F' } };
  ws.getCell('A2').value = titulo || ''; ws.getCell('A2').font = { size: 10, color: { argb: 'FF555555' } };
  const cab = ws.getRow(3);
  ['DATA / HORA', 'PESSOA', 'E-MAIL', 'AÇÃO', 'DETALHE'].forEach((t, i) => {
    const c = cab.getCell(i + 1); c.value = t; c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F4E79' } }; c.alignment = { vertical: 'middle' };
  });
  const FINA = { style: 'thin', color: { argb: 'FFBFBFBF' } };
  linhas.forEach((x, k) => {
    const r = ws.getRow(4 + k);
    const d = x.quando ? new Date(x.quando) : null;
    [d ? d.toLocaleString('pt-BR') : '', x.nome || '', x.email || '', x.acao || '', x.detalhe || ''].forEach((v, i) => {
      const c = r.getCell(i + 1); c.value = v; c.alignment = { vertical: 'top', wrapText: true }; c.border = { bottom: FINA };
    });
  });
  ws.autoFilter = { from: { row: 3, column: 1 }, to: { row: 3, column: 5 } };
  return wb.xlsx.writeBuffer();
}
