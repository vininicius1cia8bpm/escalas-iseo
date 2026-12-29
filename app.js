// app.js — tela e armazenamento do programa de escalas de ISEO.
import * as CFG from './config.js';
const firebaseConfig = CFG.firebaseConfig;
const regiaoFuncoes = CFG.regiaoFuncoes || 'southamerica-east1';
import * as L from './logica.js';
import { gerarPlanilha, gerarControle, gerarMaisAntigos, gerarSaldoCotas, gerarComparaCotas, gerarProgramacaoSemanal, gerarAuditoria, METRICAS_COMP } from './exportar.js';
import { sincronizar } from './nuvem.js';

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const novoId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

const state = {
  escalas: [], antig: null, cotas: [], taxas: { ...L.TAXAS_PADRAO }, feriados: {}, prog: {}, progSemana: '', sel: new Set(), subAberto: new Set(),
  filtro: { modo: 'mes', mes: '', dias: '' }, ordem: 'antiguidade',
  ctl: { sit: '', de: '', ate: '', hoje: '' }, // filtros da conferência E-DOCS
  hor: [], horCarregado: false, // escalas ordinárias/diárias enviadas (conferência de horários)
};
let store = null;
let restaurarArquivoFn = async () => {};

function toast(msg, ms = 3500) {
  const t = $('#toast'); t.textContent = msg; t.style.display = 'block';
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.style.display = 'none'), ms);
}

// confirmação própria (o confirm() do navegador é bloqueado em alguns ambientes)
function confirmar(msg, sim = 'Sim') {
  return new Promise(resolve => {
    const dlg = $('#dlgConf');
    $('#confMsg').innerHTML = msg; $('#confSim').textContent = sim;
    const fim = r => { dlg.close(); resolve(r); };
    $('#confSim').onclick = () => fim(true);
    $('#confNao').onclick = () => fim(false);
    dlg.oncancel = e => { e.preventDefault(); fim(false); };
    dlg.showModal();
  });
}

// =====================================================================
// ARMAZENAMENTO
// =====================================================================
function criarLocal() {
  const ler = (k, padrao) => { try { return JSON.parse(localStorage.getItem(k)) ?? padrao; } catch { return padrao; } };
  const gravar = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { toast('Sem espaço para salvar neste navegador. Exclua escalas antigas ou use o Google.', 8000); } };
  return {
    nome: 'local',
    async listEscalas() { return Object.values(ler('iseo:escalas', {})); },
    async saveEscala(e) { const o = ler('iseo:escalas', {}); o[e.id] = e; gravar('iseo:escalas', o); },
    async deleteEscalas(ids) { const o = ler('iseo:escalas', {}); ids.forEach(i => delete o[i]); gravar('iseo:escalas', o); },
    async getAntig() { return ler('iseo:antig', null); },
    async saveAntig(a) { gravar('iseo:antig', a); },
    async getCotas() { return ler('iseo:cotas', []); },
    async saveCotas(c) { gravar('iseo:cotas', c); },
    async getTaxas() { return ler('iseo:taxas', null); },
    async saveTaxas(t) { gravar('iseo:taxas', t); },
    async getFeriados() { return ler('iseo:feriados', {}); },
    async saveFeriados(f) { gravar('iseo:feriados', f); },
    async getProg() { return ler('iseo:prog', {}); },
    async saveProg(p) { gravar('iseo:prog', p); },
    async listHor() { return Object.values(ler('iseo:hor', {})); },
    async saveHor(h) { const o = ler('iseo:hor', {}); o[h.id] = h; gravar('iseo:hor', o); },
    async deleteHor(id) { const o = ler('iseo:hor', {}); delete o[id]; gravar('iseo:hor', o); },
  };
}

async function criarNuvem(cfg) {
  const base = 'https://www.gstatic.com/firebasejs/10.14.1/';
  const [{ initializeApp }, A, F, FN] = await Promise.all([
    import(base + 'firebase-app.js'), import(base + 'firebase-auth.js'), import(base + 'firebase-firestore.js'), import(base + 'firebase-functions.js'),
  ]);
  const app = initializeApp(cfg);
  const fns = FN.getFunctions(app, regiaoFuncoes);
  const chamar = async (nome, dados) => (await FN.httpsCallable(fns, nome)(dados)).data;
  const auth = A.getAuth(app);
  const db = F.getFirestore(app);
  const limpo = x => JSON.parse(JSON.stringify(x ?? null)); // o Firestore não aceita "undefined"
  const cfgDoc = id => F.doc(db, 'config', id);
  const unsubs = [];
  return {
    nome: 'google', auth, A,
    async listEscalas() { const s = await F.getDocs(F.collection(db, 'escalas')); return s.docs.map(d => d.data()); },
    async saveEscala(e) { await F.setDoc(F.doc(db, 'escalas', e.id), limpo(e)); },
    async deleteEscalas(ids) { for (const i of ids) await F.deleteDoc(F.doc(db, 'escalas', i)); },
    async getAntig() { const s = await F.getDoc(cfgDoc('antiguidade')); return s.exists() ? s.data() : null; },
    async saveAntig(a) { if (a) await F.setDoc(cfgDoc('antiguidade'), limpo(a)); else await F.deleteDoc(cfgDoc('antiguidade')); },
    async getCotas() { const s = await F.getDoc(cfgDoc('cotas')); return s.exists() ? s.data().lista || [] : []; },
    async saveCotas(c) { await F.setDoc(cfgDoc('cotas'), { lista: limpo(c) }); },
    async getTaxas() { const s = await F.getDoc(cfgDoc('taxas')); return s.exists() ? s.data() : null; },
    async saveTaxas(t) { await F.setDoc(cfgDoc('taxas'), limpo(t)); },
    async getFeriados() { const s = await F.getDoc(cfgDoc('feriados')); return s.exists() ? s.data().ajustes || {} : {}; },
    async saveFeriados(f) { await F.setDoc(cfgDoc('feriados'), { ajustes: limpo(f) }); },
    async getProg() { const s = await F.getDoc(cfgDoc('prog')); return s.exists() ? s.data().v || {} : {}; },
    async saveProg(p) { await F.setDoc(cfgDoc('prog'), { v: limpo(p) }); },
    async getDec() { const s = await F.getDoc(cfgDoc('decendio')); return s.exists() ? s.data().lista || [] : null; },
    async saveDec(l) { await F.setDoc(cfgDoc('decendio'), { lista: limpo(l) }); },
    async listHor() { const s = await F.getDocs(F.query(F.collection(db, 'config'), F.where(F.documentId(), '>=', 'hor_'), F.where(F.documentId(), '<', 'hor`'))); return s.docs.map(d => d.data()); },
    async saveHor(h) { await F.setDoc(cfgDoc('hor_' + h.id), limpo(h)); },
    async deleteHor(id) { await F.deleteDoc(cfgDoc('hor_' + id)); },
    // ----- usuários, perfis e auditoria -----
    async meuPerfil(uid) { const s = await F.getDoc(F.doc(db, 'usuarios', uid)); return s.exists() ? s.data() : null; },
    async marcarSenhaTrocada(uid) { await F.updateDoc(F.doc(db, 'usuarios', uid), { trocarSenha: false }); },
    async listarUsuarios() { const s = await F.getDocs(F.collection(db, 'usuarios')); return s.docs.map(d => ({ uid: d.id, ...d.data() })); },
    criarUsuario: d => chamar('criarUsuario', d), redefinirSenha: d => chamar('redefinirSenha', d),
    definirAcesso: d => chamar('definirAcesso', d), excluirUsuario: d => chamar('excluirUsuario', d),
    async gravarAuditoria(lista, eu) {
      for (const x of lista) await F.addDoc(F.collection(db, 'auditoria'), { quando: F.serverTimestamp(), uid: eu.uid, email: eu.email || '', nome: eu.nome || '', acao: String(x.acao).slice(0, 120), detalhe: String(x.detalhe || '').slice(0, 900) });
    },
    async listarAuditoria(n = 1000) {
      const s = await F.getDocs(F.query(F.collection(db, 'auditoria'), F.orderBy('quando', 'desc'), F.limit(n)));
      return s.docs.map(d => { const x = d.data(); return { ...x, quando: x.quando && x.quando.toDate ? x.quando.toDate().toISOString() : '' }; });
    },
    // avisa quando OUTRA pessoa altera algo (as próprias gravações e a primeira leitura não contam)
    ouvir(cb) {
      const alvo = [F.collection(db, 'escalas'), cfgDoc('cotas'), cfgDoc('taxas'), cfgDoc('antiguidade'), cfgDoc('feriados'), cfgDoc('prog')];
      for (const a of alvo) {
        let primeira = true;
        unsubs.push(F.onSnapshot(a, snap => { if (primeira) { primeira = false; return; } if (snap.metadata.hasPendingWrites) return; cb(); }, () => { /* sem permissão: o login trata */ }));
      }
    },
    parar() { while (unsubs.length) { try { unsubs.pop()(); } catch (e) { /* ok */ } } },
  };
}

async function carregar() {
  aud.pausa = true;
  try { await carregarDados(); } finally { aud.pausa = false; }
}
async function carregarDados() {
  const [e, a, c, t, fe, pr] = await Promise.all([store.listEscalas(), store.getAntig(), store.getCotas(), store.getTaxas(), store.getFeriados(), store.getProg ? store.getProg() : {}]);
  state.escalas = e.sort((x, y) => (x.criadoEm || '').localeCompare(y.criadoEm || ''));
  state.antig = a; state.cotas = c;
  state.taxas = { ...L.TAXAS_PADRAO, ...(t || {}) };
  state.feriados = fe || {}; state.prog = pr || {};
  await decDaNuvem();
  if (L.migrarCotas(state.cotas, state.escalas, new Date().toISOString().slice(0, 7))) await store.saveCotas(state.cotas);
  for (const e of state.escalas) if (L.corrigirEscala(e) | L.completarEscala(e)) await store.saveEscala(e);
  await identificarCotas();
  state.sel = new Set([...state.sel].filter(id => state.escalas.some(x => x.id === id)));
  clearTimeout(hist.timer); hist.rajada = false; marcarBase();
}

// =====================================================================
// LEITURA DE ARQUIVOS
// =====================================================================
async function lerArquivo(file) {
  const ext = file.name.split('.').pop().toLowerCase();
  const buf = await file.arrayBuffer();
  if (ext === 'pdf') {
    pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js';
    const pdf = await pdfjsLib.getDocument({ data: buf }).promise;
    const linhas = [];
    for (let p = 1; p <= pdf.numPages; p++) {
      const tc = await (await pdf.getPage(p)).getTextContent();
      linhas.push(...L.itensPdfParaLinhas(tc.items));
    }
    if (!linhas.length) throw new Error('Este PDF não tem texto (parece ser imagem escaneada). Ainda não leio imagens.');
    return linhas;
  }
  if (['xlsx', 'xls', 'csv'].includes(ext)) {
    const wb = XLSX.read(buf, { type: 'array', cellDates: true });
    const linhas = [];
    for (const nome of wb.SheetNames) {
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[nome], { header: 1, raw: false, dateNF: 'dd/mm/yyyy', blankrows: false, defval: '' });
      rows.forEach(r => linhas.push(r.map(c => String(c).trim())));
    }
    return linhas;
  }
  if (ext === 'docx') {
    const { value } = await mammoth.convertToHtml({ arrayBuffer: buf });
    const doc = new DOMParser().parseFromString(value, 'text/html');
    const linhas = [];
    for (const el of doc.body.children) {
      if (el.tagName === 'TABLE') el.querySelectorAll('tr').forEach(tr => linhas.push([...tr.children].map(td => td.textContent.trim())));
      else if (el.textContent.trim()) linhas.push([el.textContent.trim()]);
    }
    return linhas;
  }
  throw new Error('Formato não suportado: use PDF, Word (.docx) ou Excel.');
}

// =====================================================================
// RENDERIZAÇÃO
// =====================================================================
// mês do relatório: começa no mês mais recente que tem escala; ao adicionar escala, vai para o mês dela
function ultimoMes(lista) {
  const datas = lista.flatMap(e => (e.entradas || []).map(x => x.data).filter(Boolean)).sort();
  return datas.length ? datas[datas.length - 1].slice(0, 7) : '';
}
function ajustarMes() {
  if (!state.filtro.mes && !state.mesLimpo) state.filtro.mes = ultimoMes(state.escalas);
  $('#fMes').value = state.filtro.mes;
}
// mês das cotas = mês do relatório (ou o mês mais recente com escala, ou o mês atual)
function mesCotas() { return state.filtro.mes || ultimoMes(state.escalas) || new Date().toISOString().slice(0, 7); }
function focarMes(novas) {
  const m = ultimoMes(novas);
  if (m) { state.filtro.mes = m; state.mesLimpo = false; }
}

// ----- CONFERÊNCIA RELATÓRIO ISEO (E-DOCS por equipe) -----
// minúsculas e sem acento, mantendo pontuação (para pesquisar datas como 20/11 e RG como 10.001-3)
const semAcento = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const hojeISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
function renderControle() {
  const mes = state.filtro.mes, c = state.ctl, hoje = c.hoje || hojeISO();
  const periodo = !!(c.de || c.ate);
  if (!$('#ctlHoje').value) $('#ctlHoje').value = hoje;
  // com período escolhido, a conferência olha todos os meses (o período manda); sem período, vale o mês do relatório
  const todos0 = L.montarControle(state.escalas, periodo ? '' : mes, periodo ? state.cotas : cotasMes(mes));
  const noPeriodo = l => !((c.de && l.data < c.de) || (c.ate && l.data > c.ate));
  const todos = todos0.map(g => ({ ...g, linhas: g.linhas.filter(noPeriodo) })).filter(g => g.linhas.length);
  // devendo = não enviado e a data da ISEO já passou; a vencer = não enviado e a ISEO é hoje ou ainda vai acontecer
  const devendo = l => !l.enviado && l.data < hoje;
  const passaSit = l => !c.sit || (c.sit === 'dev' ? devendo(l) : c.sit === 'venc' ? (!l.enviado && !devendo(l)) : c.sit === 'nao' ? !l.enviado : l.enviado);
  // pesquisa: todas as palavras digitadas precisam aparecer no nome/RG dos militares ou na data (sem acento, sem maiúscula)
  const busca = semAcento(state.buscaCtl).split(/\s+/).filter(Boolean);
  const bate = l => { const t = semAcento(`${l.militares} ${L.fmtDataBR(l.data)}`); return busca.every(w => t.includes(w)); };
  const filtrando = busca.length || c.sit;
  const grupos = filtrando ? todos.map(g => ({ ...g, linhas: g.linhas.filter(l => passaSit(l) && bate(l)) })).filter(g => g.linhas.length) : todos;
  const totalGeral = todos.reduce((n, g) => n + g.linhas.length, 0);
  $('#buscaCtlLimpar').style.display = busca.length ? '' : 'none';
  $('#ctlLimpar').style.display = (c.sit || c.de || c.ate || c.hoje) ? '' : 'none';
  $('#tituloMesCtl').textContent = '— ' + (periodo ? `período ${c.de ? L.fmtDataBR(c.de) : 'início'} a ${c.ate ? L.fmtDataBR(c.ate) : 'hoje em diante'}` : rotuloMes(mes));
  const total = grupos.reduce((n, g) => n + g.linhas.length, 0), ok = grupos.reduce((n, g) => n + g.linhas.filter(l => l.enviado).length, 0);
  const nDev = grupos.reduce((n, g) => n + g.linhas.filter(devendo).length, 0), nVenc = total - ok - nDev;
  $('#resumoCtl').innerHTML = (total ? `<b>${total}</b> equipe(s)${filtrando ? ` de ${totalGeral} (filtradas)` : ''} · <b class="ok">✔ ${ok} enviado(s)</b> · <b class="${total - ok ? 'erro' : 'ok'}">${total - ok} não enviado(s)</b>${total - ok ? ` (<b class="erro">⚠ ${nDev} devendo</b> — a ISEO já passou; ⏳ ${nVenc} a vencer — ainda não aconteceu, referência: hoje ${L.fmtDataBR(hoje)})` : ''}` : '');
  if (!total && filtrando) { $('#tabelaControle').innerHTML = '<div class="vazio">Nenhuma equipe encontrada com esses filtros.</div>'; return; }
  if (!total) { $('#tabelaControle').innerHTML = '<div class="vazio">Nenhuma equipe neste mês. Adicione as escalas acima.</div>'; return; }
  $('#tabelaControle').innerHTML = grupos.map(g => `<div class="rolagem" style="margin-bottom:12px"><table>
    <thead><tr><th colspan="8" style="background:#ffff00;color:#000;text-align:center">${esc(g.titulo)}
      <button class="mini" style="float:right" data-realocg="${g.escalaIds.join(',')}" title="Mudar todas as equipes desta operação para outra cota">⇄ Realocar cota (todas)</button></th></tr>
    <tr><th>Situação</th><th>Militares</th><th>Data</th><th>Horário</th><th>E-DOCS</th><th>OBS</th><th>Escala</th><th>Cota</th></tr></thead><tbody>` +
    g.linhas.map(l => { const k = `${l.escalaId}|${l.data}`; const parcial = !l.enviado && l.feitas > 0; return `<tr style="background:${l.enviado ? '#dff3df' : parcial ? '#fff3cd' : '#ffdcdc'}">
      <td style="white-space:nowrap;font-weight:700;color:${l.enviado ? '#1e7b34' : parcial ? '#8a6d00' : '#b3261e'}">${l.enviado ? '✔ Enviado' : parcial ? 'Parcial' : 'Não enviado'}${l.enviado ? '' : parcial ? `<div class="peq" style="font-weight:400">${l.feitas} de ${l.gus.length} guarnições</div>` : ''}${l.enviado ? '' : devendo(l) ? '<div class="peq erro" style="font-weight:700">⚠ devendo</div>' : `<div class="peq" style="color:#7a6a3a;font-weight:400">⏳ a vencer${l.data === hoje ? ' (hoje)' : ''}</div>`}</td>
      <td style="text-align:left;font-size:12px;min-width:340px">${l.gus.length ? l.gus.map(g => `<div class="gu-mil ${g.edocs || g.ok ? 'gu-ok' : ''}"><b>Gu ${g.n}</b> ${esc(g.completo)}</div>`).join('') : esc(l.militares)}</td>
      <td style="white-space:nowrap">${L.fmtDataBR(l.data)}</td>
      <td><input type="text" size="11" data-ctl="${k}" data-f="horario" value="${esc(l.horario)}"></td>
      <td class="ct-edocs">${l.gus.length ? '<div class="gu-main"><span title="Um só E-DOCS para todas as guarnições">Único</span>' : ''}<input type="text" size="18" class="entra" style="min-width:${l.gus.length ? 110 : 150}px" data-ctl="${k}" data-f="edocs" value="${esc(l.edocs)}" placeholder="${l.gus.length ? 'E-DOCS único' : '2026-XXXXXX'}">${l.gus.length ? '</div>' : ''}${l.gus.map(g => `
        <div class="gu-linha ${g.edocs || g.ok ? 'gu-ok' : ''}" title="${esc(g.militares)}"><b>Gu ${g.n}</b>
          <input type="text" size="12" data-ctl="${k}" data-gu="${g.k}" data-f="edocs" value="${esc(g.edocs)}" placeholder="E-DOCS Gu ${g.n}">
          <button class="mini ${g.ok ? 'prim' : ''}" data-guok="${k}|${g.k}" title="Marca esta guarnição como enviada (ex.: foi no E-DOCS único), sem digitar número">${g.ok ? '✔ OK' : 'OK'}</button></div>`).join('')}</td>
      <td><input type="text" size="26" data-ctl="${k}" data-f="obs" value="${esc(l.obs)}"></td>
      <td><button class="mini prim" data-abrir="${l.escalaId}|${l.data}" title="Ver os militares da escala e abrir o arquivo original">📄 Abrir escala</button></td>
      <td style="white-space:nowrap;font-size:12px">${nomeCota(l.cotaId) ? `<b>${esc(nomeCota(l.cotaId))}</b>` : '<span class="erro">sem cota</span>'}${l.operacao && L.norm(l.operacao) !== L.norm(nomeCota(l.cotaId)) ? `<br><span class="peq">operação: ${esc(l.operacao)}</span>` : ''}<br><button class="mini" data-realoc="${l.escalaId}" title="Mudar esta escala para outra cota">⇄ Realocar cota</button></td></tr>`; }).join('') + '</tbody></table></div>').join('');
}


// ----- Arquivo original guardado neste computador (IndexedDB) para o botão “Abrir escala” -----
const arquivosPend = new Map();
function abrirBanco() {
  return new Promise((ok, erro) => {
    try { const r = indexedDB.open('iseo-arquivos', 1); r.onupgradeneeded = () => r.result.createObjectStore('f'); r.onsuccess = () => ok(r.result); r.onerror = () => erro(r.error); }
    catch (e) { erro(e); }
  });
}
async function arqOp(modo, fn) {
  const db = await abrirBanco();
  return new Promise((ok, erro) => { const tx = db.transaction('f', modo); const req = fn(tx.objectStore('f')); tx.oncomplete = () => { db.close(); ok(req && req.result); }; tx.onerror = () => { db.close(); erro(tx.error); }; });
}
async function guardarArquivo(id) {
  const f = arquivosPend.get(id); if (!f) return;
  try { await arqOp('readwrite', st => st.put(f, id)); } catch (e) { /* sem espaço ou sem suporte: segue sem o arquivo */ }
  arquivosPend.delete(id);
}
const lerArquivoGuardado = async id => { try { return (await arqOp('readonly', st => st.get(id))) || null; } catch (e) { return null; } };
const apagarArquivosGuardados = async ids => { for (const i of ids) { try { await arqOp('readwrite', st => st.delete(i)); } catch (e) { /* ok */ } } };

// ----- ABRIR ESCALA (conferência): mostra os militares da escala e abre o arquivo original -----
async function abrirEscala(id, data) {
  const e = state.escalas.find(x => x.id === id); if (!e) return;
  const dlg = $('#dlgAbrir');
  $('#abrirTitulo').textContent = e.nome;
  const ds = [...new Set(e.entradas.map(x => x.data).filter(Boolean))].sort().map(L.fmtDataBR).join(', ');
  $('#abrirInfo').innerHTML = `Data(s): <b>${esc(ds)}</b> · <b>${e.horas} h</b> · Cota: <b>${esc(nomeCota(e.cotaId) || 'sem cota')}</b> · ${e.entradas.length} militar(es)`;
  const ord = [...e.entradas].sort((a, b) => (a.data || '').localeCompare(b.data || ''));
  $('#abrirMil').innerHTML = `<table><thead><tr><th>Data</th><th>Horário</th><th>Posto/Grad.</th><th>Nome</th><th>RG</th></tr></thead><tbody>` +
    ord.map(x => `<tr${data && x.data === data ? ' style="background:#fff7c2"' : ''}><td>${esc(L.fmtDataBR(x.data))}</td><td>${esc(x.horario || '')}</td><td>${esc(x.postoOrig || x.posto || '')}</td><td class="esq">${esc(x.nome)}${x.marcas ? ' ' + esc(x.marcas) : ''}</td><td>${esc(x.rg || '')}</td></tr>`).join('') + '</tbody></table>';
  $('#abrirTexto').textContent = (e.texto || '(texto não guardado)').slice(0, 20000);
  $('#abrirFechar').onclick = () => dlg.close();
  $('#abrirEditar').onclick = () => { dlg.close(); editarEscala(id); };
  $('#abrirPdf').onclick = async () => {
    const f = await lerArquivoGuardado(id);
    if (!f) { toast('O arquivo original não está guardado neste computador (só as escalas adicionadas depois desta atualização). Confira pela lista acima ou pelo texto lido.', 9000); return; }
    const url = URL.createObjectURL(f);
    if (!window.open(url, '_blank')) { const a = document.createElement('a'); a.href = url; a.download = e.nome; a.click(); }
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  };
  dlg.showModal();
}

// ----- UNIR COTAS -----
function abrirUnir() {
  const mes = mesCotas();
  const vrteMes = c => L.lotesDoMes(L.dadosCotaMes(c, mes)).reduce((n, l) => n + (+l.vrte || 0), 0);
  const nEsc = c => state.escalas.filter(e => e.cotaId === c.id).length;
  const dlg = $('#dlgUnir');
  $('#unirLista').innerHTML = cotasMes(mes).map(c => `<label style="display:block;padding:4px 6px"><input type="checkbox" class="unirChk" value="${esc(c.id)}"> <b>${esc(c.nome)}</b>${c.horas ? ` (${c.horas}h)` : ''} <span class="peq">· ${nEsc(c)} escala(s) · ${vrteMes(c)} VRTE em ${esc(rotuloMes(mes))}</span></label>`).join('') || '<div class="vazio">Nenhuma cota cadastrada.</div>';
  const marcadas = () => [...document.querySelectorAll('.unirChk:checked')].map(i => i.value);
  const destinoUnir = () => (document.querySelector('input[name=unirNome]:checked') || {}).value || '';
  const nomeFinal = () => destinoUnir() === '__outro__' ? String(($('#unirNomeNovo') || {}).value || '').trim().toUpperCase() : '';
  const destCota = cs => cs.find(c => c.id === destinoUnir()) || (destinoUnir() === '__outro__' ? cs[0] : cs[0]);
  const nomeResumo = cs => destinoUnir() === '__outro__' ? (nomeFinal() || '(digite o nome)') : destCota(cs).nome;
  const nomesInclui = cs => { const n = nomeResumo(cs); return [...new Set(cs.flatMap(c => [c.nome, ...(c.unidas || [])]))].filter(x => x && x.toUpperCase() !== String(n).toUpperCase()); };
  const atualizar = () => {
    const ids = marcadas(), cs = state.cotas.filter(c => ids.includes(c.id));
    const antes = destinoUnir();
    $('#unirEscolha').style.display = cs.length < 2 ? 'none' : 'block';
    $('#unirOpcoes').innerHTML = cs.map((c, i) => `<label style="display:block;padding:3px 6px"><input type="radio" name="unirNome" value="${esc(c.id)}" ${(cs.some(x => x.id === antes) ? c.id === antes : i === 0) ? 'checked' : ''}> <b>${esc(c.nome)}</b></label>`).join('')
      + `<label style="display:block;padding:3px 6px"><input type="radio" name="unirNome" value="__outro__" ${antes === '__outro__' ? 'checked' : ''}> Outro nome: <input type="text" id="unirNomeNovo" placeholder="digite o nome da cota unida" style="width:260px" value="${esc(($('#unirNomeNovo') || {}).value || '')}"></label>`;
    $('#unirSim').disabled = cs.length < 2;
    const r = $('#unirResumo');
    if (cs.length < 2) { r.style.display = 'none'; return; }
    const horasMistas = new Set(cs.map(c => c.horas || 0)).size > 1;
    r.style.display = 'block';
    r.innerHTML = `Ficam ${cs.reduce((n, c) => n + nEsc(c), 0)} escala(s) e <b>${cs.reduce((n, c) => n + vrteMes(c), 0)} VRTE</b> em ${esc(rotuloMes(mes))} (soma das cotas marcadas) na cota <b>${esc(nomeResumo(cs))}</b>, com a observação pequena “inclui: ${esc(nomesInclui(cs).join(', '))}”.` +
      (horasMistas ? '<br>As cotas têm carga horária diferente: a cota unida passa a aceitar qualquer carga (use a subdivisão do VRTE para separar 6 h, 8 h e 12 h).' : '') +
      '<br><b>Atenção:</b> as outras cotas marcadas deixam de existir (não dá para desfazer; para voltar, crie a cota de novo e use “⇄ Realocar cota”).';
  };
  $('#unirLista').onchange = atualizar; $('#unirOpcoes').onchange = atualizar;
  $('#unirOpcoes').oninput = e => { if (e.target.id === 'unirNomeNovo') { const r = document.querySelector('input[name=unirNome][value="__outro__"]'); if (r) r.checked = true; atualizar(); } };
  atualizar();
  $('#unirNao').onclick = () => dlg.close();
  $('#unirSim').onclick = async () => {
    const ids = marcadas(); if (ids.length < 2) return;
    let dest = destinoUnir(), nome = '';
    if (dest === '__outro__') { nome = nomeFinal(); if (!nome) { toast('Digite o nome da cota unida.'); return; } dest = ids[0]; }
    const cotas2 = JSON.parse(JSON.stringify(state.cotas)), escalas2 = JSON.parse(JSON.stringify(state.escalas));
    const r = L.unirCotas(cotas2, escalas2, dest, ids, nome);
    if (!r) return;
    try {
      for (const e of r.escalasMovidas) await store.saveEscala(e);
      await store.saveCotas(r.restantes);
    } catch (err) { console.error(err); toast('Não consegui salvar a união (nada foi alterado na tela): ' + (err.message || err), 9000); return; }
    state.cotas = r.restantes; state.escalas = escalas2;
    dlg.close(); renderTudo();
    toast(`Cotas unidas em ${r.destino}: ${r.unidas.join(', ')} → ${r.escalasMovidas.length} escala(s) passaram para ela.`, 8000);
  };
  dlg.showModal();
}

// ----- VERIFICAR REPETIDAS (escalas já salvas) -----
function verificarRepetidas() {
  const lista = escalasDoMes();
  const pares = L.paresSemelhantes(lista);
  const dlg = $('#dlgRepet');
  const dt = e => [...new Set((e.entradas || []).map(x => x.data).filter(Boolean))].sort().map(L.fmtDataBR).join(', ');
  const nome = { identica: 'REPETIDA', semelhante: 'muito parecida', parcial: 'militares em comum', mesmoHorario: 'mesma operação, data e horário', mesmoNome: 'mesmo nome, outra data' };
  $('#repetInfo').innerHTML = pares.length
    ? `Foram comparadas ${lista.length} escala(s) de ${esc(rotuloMes(state.filtro.mes))}. Encontrei <b>${pares.length}</b> par(es) repetido(s) (mesmos militares nas mesmas datas, ou mesma operação, data e horário). “Marcar” seleciona a escala na lista para você excluir (botão “Excluir selecionadas”).`
    : `Foram comparadas ${lista.length} escala(s) de ${esc(rotuloMes(state.filtro.mes))}: <b>nenhuma repetida</b>.`;
  $('#repetLista').innerHTML = pares.length ? `<table><thead><tr><th>Situação</th><th>Escala A</th><th>Escala B</th><th>Em comum</th></tr></thead><tbody>` + pares.map(p => {
    const cel = e => `<td class="esq">${esc(e.nome)}<div class="peq">${esc(dt(e))} · ${e.horas} h · ${(e.entradas || []).length} militar(es) · ${esc(nomeCota(e.cotaId) || 'sem cota')}</div><button class="mini" data-marcar="${e.id}">Marcar para excluir</button></td>`;
    return `<tr class="${p.tipo === 'identica' || p.tipo === 'semelhante' ? 'repet' : ''}"><td class="${p.tipo === 'identica' ? 'rep-id' : 'rep-sem'}">${nome[p.tipo]}</td>${cel(p.a)}${cel(p.b)}<td>${p.comuns ? `<b>${p.comuns}</b> de ${p.totalA} / ${p.totalB}` : 'militares diferentes'}</td></tr>`;
  }).join('') + '</tbody></table>' : '';
  $('#repetLista').onclick = e => { const id = e.target.dataset.marcar; if (id) { state.sel.add(id); e.target.textContent = '✓ marcada'; e.target.disabled = true; renderEscalas(); } };
  $('#repetFechar').onclick = () => dlg.close();
  dlg.showModal();
}

// ----- SEPARAR COTA (desfazer uma união) -----
function abrirSeparar(cotaId) {
  if (!state.cotas.length) { toast('Não há cotas para separar.'); return; }
  const dlg = $('#dlgSepara');
  const mes0 = mesCotas();
  $('#sepCota').innerHTML = state.cotas.filter(c => c.id === cotaId || L.cotaAtivaNoMes(c, mes0, state.escalas)).map(c => `<option value="${esc(c.id)}">${esc(c.nome)}${(c.unidas || []).length ? ' (unida)' : ''}</option>`).join('');
  if (cotaId) $('#sepCota').value = cotaId;
  $('#sepCotaBox').style.display = 'none';
  const c0 = state.cotas.find(c => c.id === $('#sepCota').value);
  $('#sepTitulo').textContent = `Reverter união — ${c0 ? c0.nome : ''}`;
  let marcados = new Set(), nomeMexido = false, ultimosNomes = '';
  const cota = () => state.cotas.find(c => c.id === $('#sepCota').value);
  const nomesSel = () => [...document.querySelectorAll('.sepChkNome:checked')].map(i => i.value);
  const casa = (op, n) => { const a = L.norm(op), b = L.norm(n); return a.length >= 3 && b.length >= 3 && (a === b || a.includes(b) || b.includes(a)); };
  const candidatos = c => {
    const ops = state.escalas.filter(e => e.cotaId === c.id).map(e => L.operacaoDaEscala(e)).filter(Boolean);
    const emGrupo = new Set(Object.values(c.grupos || {}).flat().map(L.norm));
    const todos = [...(c.unidas || []), ...String(c.palavras || '').split(/[;,]/).map(x => x.trim()), ...ops].filter(x => x && L.norm(x) !== L.norm(c.nome) && !emGrupo.has(L.norm(x)));
    const vistos = new Map(); todos.forEach(x => { const k = L.norm(x); if (!vistos.has(k)) vistos.set(k, x); });
    return [...vistos.values()].map(n => ({ nome: n, escalas: state.escalas.filter(e => e.cotaId === c.id && casa(L.operacaoDaEscala(e), n)).length }));
  };
  const lotesDe = c => Object.keys(c.meses || {}).sort().flatMap(mes => L.lotesDoMes(c.meses[mes]).map((l, i) => ({ mes, i, l, chave: mes + '|' + i }))).filter(x => (+x.l.vrte || 0) > 0 || Object.values(x.l.sub || {}).some(v => +v > 0));
  const trocouCota = () => {
    const c = cota(); if (!c) return;
    const cand = candidatos(c);
    const pre = new Set((c.unidas || []).map(L.norm)); if (cand.length === 1) pre.add(L.norm(cand[0].nome));
    const grupoDe = n => Object.entries(c.grupos || {}).filter(([k]) => L.norm(k) === L.norm(n)).flatMap(([, v]) => v);
    $('#sepNomes').innerHTML = cand.map(x => `<label style="display:block;padding:3px 6px"><input type="checkbox" class="sepChkNome" value="${esc(x.nome)}" ${pre.has(L.norm(x.nome)) ? 'checked' : ''}> <b>${esc(x.nome)}</b> ${grupoDe(x.nome).length ? `<span class="peq">(com ${esc(grupoDe(x.nome).join(', '))})</span>` : ''} <span class="peq">· ${x.escalas} escala(s) nesta cota</span></label>`).join('') || '<div class="vazio">Esta cota não tem outras operações para separar.</div>';
    marcados = new Set(); nomeMexido = false; ultimosNomes = '';
    mudouNomes(true);
  };
  const mudouNomes = (inicial) => {
    const c = cota(); if (!c) return;
    const ns = nomesSel();
    const chaveN = ns.map(L.norm).join('|');
    if (chaveN !== ultimosNomes) {
      // remessas que vieram dessas operações já ficam marcadas
      lotesDe(c).forEach(x => { const marc = x.l.de && ns.some(n => L.norm(n) === L.norm(x.l.de)); if (marc) marcados.add(x.chave); else if (x.l.de) marcados.delete(x.chave); });
      ultimosNomes = chaveN;
    }
    if (!nomeMexido) $('#sepNome').value = (ns[0] || '').toUpperCase();
    const ls = lotesDe(c);
    $('#sepLotes').innerHTML = ls.map(x => `<label style="display:block;padding:3px 6px"><input type="checkbox" class="sepChkLote" value="${esc(x.chave)}" ${marcados.has(x.chave) ? 'checked' : ''}> ${esc(rotuloMes(x.mes))} · remessa de <b>${x.l.vrte || '(só subdivisão)'}</b> VRTE ${x.l.de ? `<span class="peq">(veio de ${esc(x.l.de)})</span>` : ''}</label>`).join('') || '<div class="vazio">Esta cota não tem remessa de VRTE lançada.</div>';
    resumo();
  };
  const resumo = () => {
    const c = cota(), ns = nomesSel(), nome = $('#sepNome').value.trim();
    const r = $('#sepResumo'), btn = $('#sepSim');
    btn.disabled = !(c && ns.length && nome);
    if (!c || !ns.length) { r.style.display = 'none'; return; }
    const todosNomes = [...ns, ...ns.flatMap(n => Object.entries(c.grupos || {}).filter(([k]) => L.norm(k) === L.norm(n)).flatMap(([, v]) => v))];
    const esc2 = state.escalas.filter(e => e.cotaId === c.id && todosNomes.some(n => casa(L.operacaoDaEscala(e), n))).length;
    const lotes = [...document.querySelectorAll('.sepChkLote:checked')].length;
    const vrte = lotesDe(c).filter(x => marcados.has(x.chave)).reduce((t, x) => t + (+x.l.vrte || 0), 0);
    r.style.display = 'block';
    r.innerHTML = `Vão para a cota nova <b>${esc(nome || '(digite o nome)')}</b>: <b>${esc2}</b> escala(s) e <b>${lotes}</b> remessa(s) de VRTE (<b>${vrte} VRTE</b>). Ficam em <b>${esc(c.nome)}</b> o restante das escalas e do VRTE.`;
  };
  $('#sepCota').onchange = trocouCota;
  $('#sepNomes').onchange = () => mudouNomes(false);
  $('#sepNome').oninput = () => { nomeMexido = true; resumo(); };
  $('#sepLotes').onchange = e => { if (e.target.classList.contains('sepChkLote')) { e.target.checked ? marcados.add(e.target.value) : marcados.delete(e.target.value); resumo(); } };
  $('#sepNao').onclick = () => dlg.close();
  $('#sepSim').onclick = async () => {
    const c = cota(); if (!c) return;
    const lotes = [...marcados].map(k => { const [mes, i] = k.split('|'); return { mes, i: +i }; });
    const cotas2 = JSON.parse(JSON.stringify(state.cotas)), escalas2 = JSON.parse(JSON.stringify(state.escalas));
    const r = L.separarCota(cotas2, escalas2, c.id, { nomes: nomesSel(), novoNome: $('#sepNome').value, lotes });
    if (!r) return;
    if (r.erro) { toast(r.erro); return; }
    try {
      for (const e of r.escalasMovidas) await store.saveEscala(e);
      await store.saveCotas(cotas2);
    } catch (err) { console.error(err); toast('Não consegui salvar a separação (nada foi alterado na tela): ' + (err.message || err), 9000); return; }
    state.cotas = cotas2; state.escalas = escalas2;
    dlg.close(); renderTudo();
    toast(`Cota “${r.nova.nome}” criada: ${r.escalasMovidas.length} escala(s) e ${r.lotesMovidos} remessa(s) de VRTE separadas de ${c.nome}.`, 8000);
  };
  trocouCota();
  dlg.showModal();
}

// ----- REALOCAR COTA: muda a escala (ou todas de uma operação) para outra cota -----
function escolherCota(ids) {
  return new Promise(resolve => {
    const alvo = state.escalas.filter(e => ids.includes(e.id));
    const atuais = new Set(alvo.map(e => e.cotaId || ''));
    const atual = atuais.size === 1 ? [...atuais][0] : null;
    const op = L.operacaoDaEscala(alvo[0] || {});
    const dlg = $('#dlgRealoc');
    $('#realocMsg').innerHTML = alvo.length === 1
      ? `Escala <b>${esc(alvo[0].nome)}</b> (${alvo[0].horas} h) — hoje em: <b>${esc(nomeCota(alvo[0].cotaId) || 'sem cota')}</b>.<br>Para qual cota ela deve contar?`
      : `<b>${alvo.length}</b> escalas da operação <b>${esc(op)}</b>${alvo[0] ? ` (${alvo[0].horas} h)` : ''}. Para qual cota elas devem contar?`;
    const mesR = mesCotas(), opcoes = state.cotas.filter(c => c.id === atual || L.cotaAtivaNoMes(c, mesR, state.escalas)).map(c => ({ v: c.id, t: `${L.nomeCotaNoMes(c, mesR)}${c.horas ? ` (${c.horas}h)` : ''}` }))
      .concat([{ v: '', t: '(sem cota)' }, { v: '__nova__', t: '＋ Criar uma cota nova…' }]);
    $('#realocOpcoes').innerHTML = opcoes.map((o, i) => `<label style="display:block;padding:4px 6px"><input type="radio" name="realocCota" value="${esc(o.v)}" ${o.v === atual ? 'checked' : ''}> ${esc(o.t)}${o.v === atual ? ' <span class="peq">(atual)</span>' : ''}</label>`).join('');
    $('#realocNovaNome').value = ''; $('#realocNovaBox').style.display = 'none';
    $('#realocLembraTxt').textContent = `Lembrar: as próximas escalas da operação “${op}” vão direto para esta cota`;
    const ajustar = () => {
      const v = (document.querySelector('input[name=realocCota]:checked') || {}).value;
      $('#realocNovaBox').style.display = v === '__nova__' ? 'block' : 'none';
      $('#realocLembraBox').style.display = v && op ? 'block' : 'none';
      $('#realocSim').disabled = v === undefined;
    };
    $('#realocOpcoes').onchange = ajustar; ajustar();
    const fim = r => { dlg.close(); resolve(r); };
    $('#realocSim').onclick = () => {
      const v = (document.querySelector('input[name=realocCota]:checked') || {}).value;
      if (v === undefined) return;
      const nome = $('#realocNovaNome').value.trim();
      if (v === '__nova__' && !nome) { toast('Digite o nome da cota nova.'); return; }
      fim({ cotaId: v, nome, lembrar: $('#realocLembra').checked && !!v && !!op, op });
    };
    $('#realocNao').onclick = () => fim(null);
    dlg.oncancel = e => { e.preventDefault(); fim(null); };
    // Enter confirma (a não ser que o foco esteja em “Cancelar”); duplo clique numa opção também confirma
    dlg.onkeydown = e => { if (e.key === 'Enter' && document.activeElement !== $('#realocNao')) { e.preventDefault(); $('#realocSim').click(); } };
    $('#realocOpcoes').ondblclick = e => { if (e.target.closest('label')) $('#realocSim').click(); };
    dlg.showModal();
    const marcada = document.querySelector('input[name=realocCota]:checked') || document.querySelector('input[name=realocCota]'); if (marcada) marcada.focus();
  });
}
async function realocarCota(ids) {
  const alvo = state.escalas.filter(e => ids.includes(e.id));
  if (!alvo.length) return;
  const r = await escolherCota(ids); if (!r) return;
  let cota = state.cotas.find(c => c.id === r.cotaId);
  if (r.cotaId === '__nova__') {
    cota = { id: novoId(), nome: r.nome.toUpperCase(), palavras: '', horas: null, meses: {} };
    state.cotas.push(cota);
  }
  const antigas = new Set(alvo.map(e => e.cotaId).filter(Boolean));
  const mudaram = alvo.filter(e => (e.cotaId || '') !== (cota ? cota.id : '')).length;
  const trocaram = alvo.filter(e => (e.cotaId || '') !== (cota ? cota.id : ''));
  for (const e of alvo) { e.cotaId = cota ? cota.id : ''; await store.saveEscala(e); }
  await ativarCotasDe(trocaram);
  let mexeu = r.cotaId === '__nova__';
  if (r.lembrar && cota) {
    if (L.lembrarOperacao(cota, r.op)) mexeu = true;
    for (const id of antigas) { const o = state.cotas.find(c => c.id === id); if (o && o !== cota && L.esquecerOperacao(o, r.op)) mexeu = true; }
  }
  // cota que ficou sem escala e sem VRTE (ex.: “FINADOS” criada sozinha) some, para não sobrar coluna vazia
  const apagadas = [];
  for (const id of antigas) {
    const o = state.cotas.find(c => c.id === id);
    if (o && o !== cota && L.cotaVazia(o, state.escalas)) { state.cotas = state.cotas.filter(c => c !== o); apagadas.push(o.nome); mexeu = true; }
  }
  // sobra de realocação antiga: cota vazia com o mesmo nome da operação
  for (const o of [...state.cotas]) {
    if (o !== cota && r.op && L.norm(o.nome) === L.norm(r.op) && L.cotaVazia(o, state.escalas)) { state.cotas = state.cotas.filter(c => c !== o); apagadas.push(o.nome); mexeu = true; }
  }
  if (mexeu) await store.saveCotas(state.cotas);
  renderTudo();
  toast((mudaram ? `${mudaram} escala(s) realocada(s) para ${cota ? cota.nome : 'sem cota'}.` : `As escalas já estavam em ${cota ? cota.nome : 'sem cota'}; tudo foi recalculado e atualizado.`) + (apagadas.length ? ` A cota vazia “${apagadas.join('”, “')}” foi retirada.` : ''), 6000);
}

function renderTudo() { ajustarMes(); renderMes(); renderAntig(); renderEscalas(); renderTaxas(); renderCotas(); renderTabelas(); renderControle(); renderProg(); renderHorarios(); renderDecendio(); }

function renderAntig() {
  const a = state.antig;
  if (!a || !a.lista || !a.lista.length) {
    $('#antigStatus').innerHTML = 'Tabela de antiguidade: <b>não carregada</b>. Sem ela, o NF não é preenchido e a ordem é alfabética.';
    return;
  }
  const comRg = a.lista.filter(x => x.rg).length, comNf = a.lista.filter(x => x.nf).length;
  $('#antigStatus').innerHTML = `Tabela de antiguidade: <b>${a.lista.length} militares</b> (${esc(a.arquivo || '')}${a.editadaEm ? ', com ajustes feitos à mão' : ''}); com RG: ${comRg}; com NF: ${comNf}.` +
    (comRg < a.lista.length / 2 ? ' <span class="erro">Poucos RGs encontrados: confira se a tabela tem a coluna RG.</span>' : '');
}

// nomes que fazem parte da cota além do dela (cotas unidas e operações incluídas)
function incluiDe(c) {
  const emGrupo = new Set(Object.values(c.grupos || {}).flat().map(L.norm));
  const lista = [...(c.unidas || []), ...String(c.palavras || '').split(/[;,]/).map(x => x.trim())].filter(x => x && L.norm(x) !== L.norm(c.nome) && !emGrupo.has(L.norm(x)));
  const v = new Map(); lista.forEach(x => { if (!v.has(L.norm(x))) v.set(L.norm(x), x); });
  return [...v.values()];
}
// "Conferir soma": escala por escala, o que entrou na conta de uma cota no mês e o que pode explicar diferença
function abrirAuditoria(cotaId) {
  const mes = mesCotas();
  const r = L.auditarCota(state.escalas, state.cotas, state.taxas, cotaId, mes);
  if (!r) return;
  const h = n => (n ? n + ' h' : '<span class="erro">sem hora</span>');
  const ico = { erro: '❌', atencao: '⚠' };
  $('#audTitulo').textContent = `Conferir soma — ${r.cota} (${rotuloMes(mes)})`;
  const hrs = Object.entries(r.porHoras).sort((a, b) => a[0] - b[0]).map(([k, v]) => `${k === '0' ? 'sem hora' : k + ' h'}: ${v.n} × ${Number(state.taxas[k]) || 0} = <b>${v.vrte}</b>`).join(' · ');
  $('#audCorpo').innerHTML =
    `<div class="aviso" style="margin:0 0 8px"><b>Recebido:</b> ${r.recebido} VRTE ${r.lotes.length > 1 ? `(${r.lotes.map(l => l.total + (l.de ? ' de ' + esc(l.de) : '')).join(' + ')})` : ''} &nbsp;|&nbsp; <b>Executado:</b> ${r.executadaN} militar(es) = ${r.executadaVrte} VRTE &nbsp;|&nbsp; <b>Saldo:</b> <b style="color:${r.saldoVrte < 0 ? '#b00' : '#060'}">${r.saldoVrte} VRTE</b><br><span class="peq">${hrs || 'nenhum militar nesta cota no mês'}</span></div>` +
    (r.alertas.length ? `<div style="margin:0 0 8px"><b>O que pode explicar diferença:</b>${r.alertas.map(a => `<div class="peq" style="margin:2px 0">${ico[a.nivel]} ${esc(a.texto)}</div>`).join('')}</div>` : '<div class="peq ok" style="margin:0 0 8px">✓ Nenhuma inconsistência encontrada: a soma é exatamente a das escalas abaixo.</div>') +
    `<table><thead><tr><th>Escala</th><th>Data(s)</th><th>Horas</th><th>Militares</th><th>Valor de cada</th><th>VRTE</th></tr></thead><tbody>` +
    r.linhas.map(l => `<tr><td class="esq">${esc(l.nome)}</td><td>${esc(l.datas.map(L.fmtDataBR).join(', '))}</td><td>${h(l.horas)}</td><td>${l.noMes}${l.fora || l.semData ? ` <span class="erro">(de ${l.total} lidos)</span>` : ''}</td><td>${Number(state.taxas[l.horas]) || 0}</td><td><b>${l.vrte}</b></td></tr>`).join('') +
    `<tr><td class="esq"><b>TOTAL (${r.linhas.length} escalas)</b></td><td></td><td></td><td><b>${r.executadaN}</b></td><td></td><td><b>${r.executadaVrte}</b></td></tr></tbody></table>` +
    (r.lotes.length ? `<div class="peq" style="margin-top:8px"><b>Remessas de VRTE recebidas:</b> ${r.lotes.map(l => `${l.i}ª: ${l.total}${l.data ? ' em ' + esc(L.fmtDataBR(l.data)) : ' (sem data)'}${l.de ? ' (veio de ' + esc(l.de) + ')' : ''}`).join(' · ')}</div>` : '') +
    (r.subPorHora.length && r.lotes.some(l => l.subVrte) ? `<div class="peq" style="margin-top:4px"><b>Subdivisão por hora (recebido × executado):</b> ${r.subPorHora.map(x => `${x.h} h: ${x.recebida} × ${x.executada} (saldo ${x.recebida - x.executada})`).join(' · ')}</div>` : '');
  const dlg = $('#dlgAudit'); $('#audFechar').onclick = () => dlg.close(); dlg.showModal();
}
function nomeCota(id) {
  const c = state.cotas.find(x => x.id === id); if (!c) return '';
  if (state.filtro.mes && !L.cotaAtivaNoMes(c, state.filtro.mes, state.escalas)) return ''; // cota apagada deste mês
  return L.nomeCotaNoMes(c, state.filtro.mes);
}
// cotas que valem em um mês (as apagadas daquele mês não entram)
const cotasMes = mes => L.cotasDoMes(state.cotas, mes, state.escalas);
// escala ligada a uma cota que tinha sido apagada daquele mês: a cota volta ao mês (só quando a escala é nova ou mudou de cota)
async function ativarCotasDe(escs) {
  let m = false;
  for (const e of escs) {
    const c = state.cotas.find(x => x.id === e.cotaId); if (!c) continue;
    for (const mm of new Set((e.entradas || []).map(x => String(x.data || '').slice(0, 7)).filter(Boolean))) if (L.ativarCotaNoMes(c, mm)) m = true;
  }
  if (m) await store.saveCotas(state.cotas);
}

function escalasDoMes() {
  const m = state.filtro.mes;
  return m ? state.escalas.filter(e => (e.entradas || []).some(x => String(x.data || '').startsWith(m))) : state.escalas;
}
const rotuloMes = m => (m ? `${m.slice(5, 7)}/${m.slice(0, 4)}` : 'todos os meses');

function renderMes() {
  const meses = {};
  state.escalas.forEach(e => new Set((e.entradas || []).map(x => String(x.data || '').slice(0, 7)).filter(Boolean)).forEach(m => { meses[m] = (meses[m] || 0) + 1; }));
  const atual = state.filtro.mes;
  $('#chipsMes').innerHTML = Object.keys(meses).sort().map(m => `<button class="chip ${m === atual ? 'ativo' : ''}" data-mes="${m}">${rotuloMes(m)} <span style="opacity:.8">(${meses[m]} escala${meses[m] > 1 ? 's' : ''})</span></button>`).join('') +
    `<button class="chip ${!atual ? 'ativo' : ''}" data-mes="">Todos os meses</button>`;
  $('#tituloMesEsc').textContent = '— ' + rotuloMes(atual);
  $('#tituloMesCota').textContent = '— ' + rotuloMes(atual || mesCotas());
}

// ordem da lista de escalas (guardada neste computador)
const ORDENS_ESC = [
  ['carga_asc', 'Data de carregamento (mais antiga primeiro)'], ['carga_desc', 'Data de carregamento (mais recente primeiro)'],
  ['iseo_asc', 'Data da ISEO (mais antiga primeiro)'], ['iseo_desc', 'Data da ISEO (mais recente primeiro)'],
  ['cota', 'Tipo de cota (A→Z)'], ['horas', 'Carga horária (6 h, 8 h, 12 h)'], ['arquivo', 'Nome do arquivo (A→Z)'],
];
function juntarRep() { try { return localStorage.getItem('iseo:juntarRep') === '1'; } catch (e) { return false; } }
function ordemEsc() { try { const v = localStorage.getItem('iseo:ordemEsc'); if (ORDENS_ESC.some(o => o[0] === v)) return v; } catch (e) { /* sem armazenamento */ } return state.ordemEsc || 'carga_asc'; }
function ordenarEscalas(lista, ordem) {
  const dIseo = e => (e.entradas || []).map(x => x.data).filter(Boolean).sort()[0] || '9999';
  const porData = (a, b) => dIseo(a).localeCompare(dIseo(b)) || (a.nome || '').localeCompare(b.nome || '');
  const cmp = {
    carga_asc: (a, b) => (a.criadoEm || '').localeCompare(b.criadoEm || ''),
    carga_desc: (a, b) => (b.criadoEm || '').localeCompare(a.criadoEm || ''),
    iseo_asc: porData, iseo_desc: (a, b) => -porData(a, b),
    cota: (a, b) => (nomeCota(a.cotaId) || '~').localeCompare(nomeCota(b.cotaId) || '~') || porData(a, b),
    horas: (a, b) => (+a.horas || 0) - (+b.horas || 0) || porData(a, b),
    arquivo: (a, b) => (a.nome || '').localeCompare(b.nome || '', 'pt-BR', { numeric: true }),
  }[ordem] || (() => 0);
  return [...lista].sort(cmp);
}

// A lista de escalas abre sempre RECOLHIDA (para não ficar enorme); o botão mostra/oculta.
let listaEscAberta = false;
function ajustarListaEsc(n) {
  const box = $('#listaEscalas'), b = $('#btnLista'); if (!box || !b) return;
  if (n !== undefined) b.dataset.n = n;
  box.classList.toggle('oculta', !listaEscAberta);
  const q = b.dataset.n === undefined ? '' : ` (${b.dataset.n} neste mês)`;
  b.textContent = listaEscAberta ? `▲ Ocultar lista de escalas${q}` : `▼ Mostrar lista de escalas${q}`;
  b.setAttribute('aria-expanded', String(listaEscAberta));
}
function renderEscalas() {
  const box = $('#listaEscalas');
  const ordemAtual = ordemEsc();
  let lista = ordenarEscalas(escalasDoMes(), ordemAtual);
  ajustarListaEsc(lista.length);
  // cotas escolhidas em "Selecionar por cota" sobem para o topo, juntas (a última escolhida primeiro)
  const topo = (state.cotasTopo || []).filter(k => lista.some(e => (nomeCota(e.cotaId) ? e.cotaId : '') === k));
  state.cotasTopo = topo;
  if (topo.length) {
    const pos = e => { const i = topo.indexOf(nomeCota(e.cotaId) ? e.cotaId : ''); return i < 0 ? topo.length : i; };
    lista = lista.map((e, i) => [e, i]).sort((a, b) => pos(a[0]) - pos(b[0]) || a[1] - b[1]).map(x => x[0]);
  }
  // repetidas / parecidas entre as escalas salvas: destacadas e juntas (se a opção estiver ligada)
  const juntar = juntarRep();
  const simDe = new Map(), grupoDe = {}; let nGrupos = 0, nEmGrupo = 0, copias = [];
  if (lista.length > 1) {
    const pares = L.paresSemelhantes(lista);
    const pai = {}; const raiz = id => (pai[id] === undefined || pai[id] === id ? (pai[id] = id) : (pai[id] = raiz(pai[id])));
    for (const p of pares) {
      raiz(p.a.id); raiz(p.b.id); pai[raiz(p.a.id)] = raiz(p.b.id);
      for (const [x, y] of [[p.a, p.b], [p.b, p.a]]) simDe.set(x.id, [...(simDe.get(x.id) || []), { ...p, outra: y }]);
    }
    const membros = new Map(); lista.forEach(e => { if (simDe.has(e.id)) { const r = raiz(e.id); membros.set(r, [...(membros.get(r) || []), e]); } });
    const grupos = [...membros.values()];
    nGrupos = grupos.length; nEmGrupo = grupos.reduce((t, g) => t + g.length, 0);
    grupos.forEach((g, k) => g.forEach((e, pos) => {
      grupoDe[e.id] = { n: k + 1, pos: pos + 1, total: g.length, primeiro: pos === 0 };
      // cópia exata de uma que vem antes no mesmo grupo
      if (g.slice(0, pos).some(o => (simDe.get(e.id) || []).some(x => x.outra.id === o.id && x.tipo === 'identica'))) copias.push(e.id);
    }));
    if (juntar && grupos.length) { const emG = new Set(grupos.flat().map(e => e.id)); lista = [...grupos.flat(), ...lista.filter(e => !emG.has(e.id))]; }
  }
  state.sel = new Set([...state.sel].filter(id => lista.some(x => x.id === id)));
  $('#btnExcluir').disabled = state.sel.size === 0;
  if (!state.escalas.length) { box.innerHTML = '<div class="vazio">Nenhuma escala adicionada ainda. Clique em “＋ Adicionar escala”.<br><br><b>Usava o programa em outro computador?</b> Os dados ficam guardados no navegador de lá. Abra o programa lá, clique em “💾 Baixar cópia dos dados” e depois, aqui, use “Restaurar cópia”.</div>'; return; }
  if (!lista.length) { box.innerHTML = `<div class="vazio">Nenhuma escala em ${rotuloMes(state.filtro.mes)}. Adicione as escalas deste mês ou escolha outro mês acima.</div>`; return; }
  window.__copiasRep = copias;
  const todas = lista.every(e => state.sel.has(e.id));
  // seleção por cota: um clique marca todas as escalas daquela cota (de novo desmarca)
  const porCota = new Map();
  for (const e of lista) { const k = nomeCota(e.cotaId) ? e.cotaId : ''; porCota.set(k, [...(porCota.get(k) || []), e.id]); }
  const totMil = lista.reduce((n, e) => n + (e.entradas || []).length, 0);
  const opcCota = [...porCota.entries()].sort((x, y) => (nomeCota(x[0]) || '~').localeCompare(nomeCota(y[0]) || '~'))
    .map(([k, ids]) => { const nMil = lista.filter(e => ids.includes(e.id)).reduce((n, e) => n + (e.entradas || []).length, 0); return `<option value="${esc(k)}">${ids.every(i => state.sel.has(i)) ? '☑' : '☐'} ${esc(nomeCota(k) || 'Sem cota')}: ${ids.length} ${ids.length === 1 ? 'escala' : 'escalas'} / ${nMil} ${nMil === 1 ? 'militar' : 'militares'}</option>`; }).join('');
  const barraSel = `<div class="barra" style="margin:0 0 8px"><label>Organizar por: <select id="ordemEsc">${ORDENS_ESC.map(o => `<option value="${o[0]}" ${o[0] === ordemAtual ? 'selected' : ''}>${o[1]}</option>`).join('')}</select></label><label>Selecionar por cota: <select id="selPorCota"><option value="__">Escolha a cota…</option>${opcCota}<option value="__" disabled>──────────</option><option value="__" disabled>TOTAL: ${lista.length} ${lista.length === 1 ? 'escala' : 'escalas'} / ${totMil} ${totMil === 1 ? 'militar' : 'militares'}</option></select></label>` +
    `<label title="Põe as escalas com possível repetição juntas, no topo da lista"><input type="checkbox" id="juntarRep" ${juntar ? 'checked' : ''}> Juntar possíveis repetidas</label>` +
    `<span class="peq">${state.sel.size ? `<b>${state.sel.size}</b> escala(s) marcada(s)` : 'Nenhuma marcada'}</span>` +
    (state.sel.size ? ' <button class="mini" id="selLimpar">Desmarcar tudo</button> <button class="mini" id="selPdf" title="Um PDF só, com uma escala por página">📄 PDF das marcadas</button>' : '') + '</div>' +
    (nGrupos ? `<div class="peq nota-rep" style="margin:0 0 6px">ⓘ ${nEmGrupo} escala(s) com possível repetição ou semelhança (detalhe pequeno embaixo do nome). ${copias.length ? `<button class="mini" id="marcarCopias">☑ Marcar as ${copias.length} cópia(s) exata(s)</button>` : ''}</div>` : '');
  box.innerHTML = barraSel + `<table><thead><tr><th><input type="checkbox" id="selTodas" ${todas ? 'checked' : ''}></th><th>Arquivo</th><th>Data(s)</th><th>Horas</th><th>Cota</th><th>Militares</th><th></th></tr></thead><tbody>` +
    lista.map((e, idx) => {
      const ds = [...new Set((e.entradas || []).map(x => x.data).filter(Boolean))].sort().map(L.fmtDataBR).join(', ');
      const cota = nomeCota(e.cotaId);
      const gr = grupoDe[e.id], sims = simDe.get(e.id) || [];
      const cab = '';
      const tipoTxt = { identica: 'possível igualdade com', semelhante: 'possível semelhança com', parcial: 'possível semelhança (militares nas mesmas datas) com', mesmoHorario: 'possível repetição (mesma operação, data e horário) de', mesmoNome: 'mesmo nome (outra data) de' };
      const avisos = '';
      const avisos2 = sims.slice(0, 3).map(x => `<div class="nota-rep">ⓘ ${tipoTxt[x.tipo]} “${esc(x.outra.nome)}” — ${detalheMilitares(x)}</div>`).join('') + (sims.length ? `<button class="mini" data-compesc="${e.id}">⇄ Comparar</button>` : '');
      return cab + `<tr class="${state.sel.has(e.id) ? 'marcada' : ''}"><td><input type="checkbox" class="selEsc" data-id="${e.id}" ${state.sel.has(e.id) ? 'checked' : ''}></td>
        <td class="esq">${avisos}${esc(e.nome)}<div class="peq" style="font-size:10px;color:#889" title="Data e hora em que a escala foi adicionada ao programa">${e.criadoEm ? 'adicionada em ' + esc(dataHoraBR(e.criadoEm)) : ''}</div>${avisos2}</td><td>${esc(ds)}</td><td>${e.horas} h</td>
        <td>${cota ? esc(cota) : '<span class="peq">sem cota</span>'} <button class="mini" data-realoc="${e.id}" title="Mudar esta escala para outra cota">⇄ Realocar cota</button></td><td>${(e.entradas || []).length}</td>
        <td><button class="mini" data-editar="${e.id}">Editar</button> <button class="mini" data-pdf="${e.id}" title="Baixar esta escala em PDF">📄 PDF</button></td></tr>`;
    }).join('') + '</tbody></table>';
}

function renderCotas() {
  const box = $('#tabelaCotas');
  const mes = mesCotas();
  if (!cotasMes(mes).length) { box.innerHTML = `<div class="vazio">Nenhuma cota em ${esc(rotuloMes(mes))}. Clique em “⚙ Gerenciar cotas” para criar ou trazer uma (ex.: RURAL, F. PRES. 08 HRS...).</div>`; return; }
  const c = L.calcularCotas(state.escalas, cotasMes(mes), state.taxas, mes);
  const T = c.total;
  const cel = (f) => c.linhas.map(f).join('');
  const classeSaldo = s => (s < 0 ? 'neg' : s === 0 ? 'zero' : '');
  // situação da cota: 'ok' quando o saldo bate (zerou), 'neg' quando estourou. O VRTE é o controle exato.
  const situ = x => {
    if (x.vrte > 0) return x.vrteSaldo < 0 || (x.subLinhas || []).some(l => l.saldo < 0) ? 'neg' : x.vrteSaldo === 0 ? 'ok' : '';
    if (x.recebida > 0) return x.saldo < 0 ? 'neg' : x.saldo === 0 ? 'ok' : '';
    return x.executada > 0 ? 'neg' : '';
  };
  const fundo = x => ({ ok: ' bg-ok', neg: ' bg-neg' }[situ(x)] || '');
  const fmtN = n => (Number.isInteger(n) ? String(n) : n.toFixed(1).replace('.', ','));
  const equiv = (rec, esc, h, taxa) => (rec ? `<br><span class="peq"${taxa ? ` title="calculado com ${h} h = ${taxa} VRTE por ISEO"` : ''}>(equivalente a ${fmtN(esc)} escalas com ${c.mePorEscala} MEs)</span>` : '');
  // subdivisão por carga horária de UMA remessa de VRTE (sempre disponível, em todas as remessas)
  const subForm = (x, l, i) => {
    const estado = l.dif > 0 ? `<span class="sub-st falta">faltam <b>${l.dif}</b></span>` : l.dif < 0 ? `<span class="sub-st passou">passou <b>${-l.dif}</b></span>` : (l.temSub ? '<span class="sub-st ok">✓ confere</span>' : '');
    const chaveSub = `${x.id}:${i}`;
    return `<div class="sub"><button class="acao sai sub-x" data-subclose="${chaveSub}" title="${l.temSub ? 'Remover a subdivisão deste VRTE' : 'Fechar sem subdividir'}">✕</button><div class="sub-t">ISEO recebidos por carga horária</div><div class="sub-grid">` +
      [6, 8, 12].map(h => `<div class="sub-c"><span class="sub-h">${h} h</span><input type="number" min="0" class="entra sub-in" data-cota="${x.id}" data-lote="${i}" data-sub="${h}" value="${l.subQ[h] || ''}"${!l.data && !(l.vrte > 0 || l.temSub) ? ' disabled title="Informe primeiro a data do recebimento"' : ''}><span class="sub-r">${l.subQ[h] * (Number(state.taxas[h]) || 0)} VRTE</span></div>`).join('') +
      `</div><div class="sub-soma">soma: <b>${l.subVrte} VRTE</b> ${estado}</div></div>`;
  };
  // células do VRTE recebido: uma caixa por remessa (a 1ª e os acréscimos); botões numa linha só
  const celVrte = x => {
    const lotes = x.lotes.length ? x.lotes : [{ vrte: 0, subQ: { 6: 0, 8: 0, 12: 0 }, temSub: false, subVrte: 0, total: 0, auto: false, dif: 0, data: '' }];
    return lotes.map((l, i) => {
      const chave = `${x.id}:${i}`, aberto = l.temSub || state.subAberto.has(chave), ultimo = i === lotes.length - 1;
      const botoes = (aberto ? '' : `<button class="acao" data-subtoggle="${chave}" title="Subdividir este VRTE por carga horária (6 h, 8 h e 12 h)"><span class="ic">🕒</span> Subdividir</button>`) +
        (ultimo ? `<button class="acao mais" data-loteadd="${x.id}" title="Acrescentar mais uma remessa de VRTE recebida neste mês"><span class="ic">＋</span> Acrescentar</button>` : '');
      const bloq = !l.data && !(l.vrte > 0 || l.temSub), falta = !l.data, tem = l.vrte > 0 || l.temSub;
      return `<div class="lote${falta ? ' falta' : ''}">` +
        `<div class="lote-top"><span class="lote-tag">${i ? `Acréscimo ${i}` : 'Recebida'}</span>` + (i ? `<button class="acao sai" data-lotedel="${x.id}:${i}" title="Excluir este acréscimo">✕</button>` : '') + '</div>' +
        `<div class="lote-campos">` +
        `<label class="lc"><span class="lc-r">📅 Recebido em *</span><input type="date" class="entra lc-data" data-cota="${x.id}" data-lote="${i}" data-campo="data" value="${esc(l.data || '')}" title="Data em que este VRTE foi recebido (obrigatória: a P3 usa para saber o que já tinha chegado em cada decêndio)"></label>` +
        `<label class="lc"><span class="lc-r">VRTE</span><input type="number" min="0" class="entra lc-vrte" data-cota="${x.id}" data-lote="${i}" data-campo="vrte" value="${l.auto ? '' : l.vrte || ''}" placeholder="${l.auto ? l.total : ''}"${bloq ? ' disabled title="Informe primeiro a data do recebimento"' : ''}></label>` +
        '</div>' +
        (falta ? `<div class="lote-aviso">${tem ? '⚠ Sem data: informe a data do recebimento' : '⬆ Informe a data para liberar o VRTE'}</div>` : '') +
        (aberto ? subForm(x, l, i) : '') + (botoes ? `<div class="acoes-linha">${botoes}</div>` : '') + '</div>';
    }).join('') + (x.temSub && x.semSubVrte ? `<div class="erro peq">${x.semSubVrte} VRTE ainda sem subdividir</div>` : '');
  };
  const inp = (x, campo, valor, ph = '') => `<td><input type="number" min="0" class="entra" style="width:90px;text-align:center" data-cota="${x.id}" data-campo="${campo}" value="${valor}" placeholder="${ph}"></td>`;
  box.innerHTML = `<table><thead><tr><th></th>${cel(x => `<th>${esc(x.nome)}${x.horas ? ` <span class="peq">(${x.horas}h)</span>` : ''}<div><button class="inclui-btn" data-audit="${esc(x.id)}" title="Mostra escala por escala o que entrou na soma desta cota">🔍 Conferir soma</button></div>${incluiDe(x).length ? `<div class="inclui">inclui: ${esc(incluiDe(x).join(', '))}</div><button class="inclui-btn" data-reverter="${esc(x.id)}" title="Tirar essas operações desta cota e voltar a ter cotas separadas">↶ Reverter união</button>` : ''}</th>`)}<th>TOTAL</th></tr></thead><tbody>
    <tr><th>QUANTIDADE DE ISEO EXECUTADA</th>${cel(x => `<td><b>${x.executada}</b>${x.mista ? `<br><span class="peq">${Object.keys(x.horasUsadas).sort((a, b) => a - b).map(h => `${h} h: ${x.horasUsadas[h]}`).join(' · ')}</span>` : ''}</td>`)}<td><b>${T.executada}</b></td></tr>
    <tr><th>QUANTIDADE DE ISEO RECEBIDA <span class="peq">(calculada pelo VRTE)</span></th>${cel(x => `<td><b>${x.recebida}</b>${equiv(x.recebida, x.equivEscalas, x.baseHoras, x.baseTaxa)}${x.mista && x.equivVrte ? `<br><span class="peq">o VRTE equivale a: ${Object.keys(x.equivVrte).map(h => `${h} h = ${x.equivVrte[h]}`).join(' · ')}</span>` : ''}</td>`)}<td><b>${T.recebida}</b>${equiv(T.recebida, T.recebida / c.mePorEscala)}</td></tr>
    <tr><th>SALDO DE ISEO</th>${cel(x => `<td class="${classeSaldo(x.saldo)}${fundo(x)}">${x.saldo}${x.saldo < 0 ? (() => { const a = L.avisoSaldoIseo(x, x.saldo, x.vrteSaldo); return a.nivel === 'estoura' ? '<br><span class="peq">estourou a cota</span>' : `<br><span class="peq" style="color:#a15c00">VRTE cabe (saldo ${x.vrteSaldo}); ${x.subFalta > 0 ? `falta subdividir ${x.subFalta} VRTE` : 'ISEO só de referência'}</span>`; })() : ''}${x.mista && x.vrte && !x.temSub ? `<br><span class="peq">pelo VRTE restante: ${x.saldoEmBase} de ${x.baseHoras} h</span>` : ''}</td>`)}<td class="${classeSaldo(T.saldo)}"><b>${T.saldo}</b></td></tr>
    <tr><th>QUANTIDADE DE VRTE RECEBIDA <span class="peq">(digite aqui; use “acrescentar” para novas remessas no mês)</span></th>${c.linhas.map(x => `<td class="cel-vrte${fundo(x)}">${celVrte(x)}</td>`).join('')}<td><b>${T.vrte}</b></td></tr>
    ${c.linhas.some(x => x.subLinhas) ? `<tr><th>SALDO POR CARGA HORÁRIA <span class="peq">(recebido − executado)</span></th>${cel(x => `<td style="text-align:left">${x.subLinhas ? x.subLinhas.map(l => `<div class="peq" style="white-space:nowrap"><b>${l.h} h:</b> recebeu ${l.recebida} · usou ${l.executada} · saldo <b class="${l.saldo < 0 ? 'neg' : ''}">${l.saldo}</b>${l.saldo < 0 ? ' ⚠' : ''}</div>`).join('') : '—'}</td>`)}<td></td></tr>` : ''}
    <tr><th>VRTE EXECUTADO</th>${cel(x => `<td><b>${x.vrteExec}</b></td>`)}<td><b>${T.vrteExec}</b></td></tr>
    <tr><th>SALDO DE VRTE</th>${cel(x => `<td class="${classeSaldo(x.vrteSaldo)}${fundo(x)}">${x.vrteSaldo}</td>`)}<td class="${classeSaldo(T.vrteSaldo)}"><b>${T.vrteSaldo}</b></td></tr>
    <tr class="tot-rec"><th>TOTAL DE VRTE RECEBIDO <span class="peq">(recebida + acréscimos)</span></th>${cel(x => `<td><b>${x.vrte}</b>${x.lotes.length > 1 ? `<br><span class="peq">${x.lotes.map(l => l.total).join(' + ')}</span>` : ''}</td>`)}<td><b>${T.vrte}</b></td></tr>
    </tbody></table><div class="peq" style="margin-top:6px">Digite só o VRTE recebido: o ISEO recebido é calculado sozinho (VRTE ÷ valor da hora; ex.: 9000 ÷ 100 = 90). Em cota sem hora fixa (usada em escalas de 6, 8 e 12 h), o ISEO é contado na referência de 8 h (ou da hora mais usada, se não houver escala de 8 h) e a linha “o VRTE equivale a” mostra quantos seriam de cada hora; o saldo de VRTE é o controle exato.</div>` +
    (c.semCota ? `<div class="aviso">${c.semCota} lançamento(s) (${c.semVrte} VRTE) deste mês estão em escalas sem cota e não debitam de nenhuma. Use “Editar” na escala para escolher a cota.</div>` : '');
}

function renderTaxas() { [6, 8, 12, 'Me'].forEach(h => { const i = $('#taxa' + h); if (document.activeElement !== i) i.value = h === 'Me' ? (state.taxas.me || 2) : state.taxas[h]; }); }

function filtroAtual() { return { ...state.filtro }; }
function resultado() { return L.montarTabelas(state.escalas, state.antig, filtroAtual(), state.ordem); }

// data e hora (do computador do usuário) de uma data ISO, ex.: 25/11/2026 11:06
function dataHoraBR(iso) {
  const d = new Date(iso); if (isNaN(d)) return '';
  const p = n => String(n).padStart(2, '0');
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function celulaData(data, multi, feriados) {
  const d = L.infoDia(data, feriados);
  return `<b class="${d.vermelha ? 'dverm' : 'dazul'}" title="${esc(d.motivo)}">${L.diaOuData(data, multi)}</b>`;
}
function mapaAtual(res) { return L.mapaFeriados(L.anosDoResultado(res), state.feriados); }

function renderTabelas() {
  const res = resultado();
  const multi = L.variosMeses(res);
  const feriados = mapaAtual(res);
  const fora = new Map();
  res.secoes.forEach(s => s.linhas.forEach(l => { if (l.naTabela === false) fora.set(l.rg + '|' + l.nome, `${l.nome} (RG ${l.rg || 'não lido'})`); }));
  $('#resumo').innerHTML = `${res.total} lançamento(s) no relatório.` +
    (!res.temTabela && res.total ? `<div class="aviso"><b>O NF está em branco porque a tabela de antiguidade não está carregada.</b> Escolha a planilha de efetivo (com NOME, RG e NF) para preencher o NF e ordenar por antiguidade. <button class="mini prim" id="btnAntig2">Carregar tabela de antiguidade</button><br><span class="peq">Dica: também dá para soltar a planilha de efetivo junto com as escalas.</span></div>` : '') +
    (res.temTabela && res.semTabela ? `<div class="aviso"><b>${res.semTabela} lançamento(s) sem NF:</b> o militar não foi encontrado na tabela de antiguidade (cruzamento pelo RG). Confira se a tabela está atualizada ou se o RG da escala está certo.<br><span class="peq">${[...fora.values()].slice(0, 15).map(esc).join('; ')}${fora.size > 15 ? `; e mais ${fora.size - 15}` : ''}</span></div>` : '');
  if (!res.secoes.length) { $('#tabelas').innerHTML = '<div class="vazio">Nenhum militar para o filtro escolhido.</div>'; $('#buscaRelInfo').textContent = ''; return; }
  // pesquisa (só na tela; a planilha baixada continua completa): todas as palavras precisam aparecer no posto, nome, RG, NF ou data
  const busca = semAcento(state.buscaRel).split(/\s+/).filter(Boolean);
  const bate = l => { const t = semAcento(`${l.posto} ${l.nome} ${l.rg || ''} ${l.nf || ''} ${L.fmtDataBR(l.data)}`); return busca.every(w => t.includes(w)); };
  const secoes = busca.length ? res.secoes.map(s => ({ ...s, linhas: s.linhas.filter(bate) })).filter(s => s.linhas.length) : res.secoes;
  const achados = secoes.reduce((n, s) => n + s.linhas.length, 0);
  $('#buscaRelLimpar').style.display = busca.length ? '' : 'none';
  $('#buscaRelInfo').textContent = busca.length ? `${achados} lançamento(s) encontrado(s) de ${res.total}` : '';
  if (busca.length && !secoes.length) { $('#tabelas').innerHTML = '<div class="vazio">Nenhum militar encontrado para essa pesquisa.</div>'; return; }
  $('#tabelas').innerHTML = `<div class="peq" style="margin-bottom:6px"><b>${esc(L.tituloRelatorio(res, state.filtro))}</b></div>` +
    secoes.map(s => `<div class="sec"><div class="sec-titulo"><span>ISEO - ${s.horas} HORAS</span><span>${s.linhas.length} lançamento(s)</span></div>
    <div class="rolagem"><table><thead><tr><th>ORD.</th><th>POSTO/GRAD.</th><th>NOME</th><th>RG</th><th>NF</th><th>DATA</th></tr></thead><tbody>` +
      s.linhas.map(l => `<tr class="${l.naTabela === false ? 'sem-nf' : ''}"><td>${l.ord}</td><td>${esc(l.posto)}</td><td>${esc(l.nome)}</td><td>${l.rg ? esc(l.rg) : '<span class="erro">não lido</span>'}</td><td>${esc(l.nf)}</td><td>${celulaData(l.data, multi, feriados)}</td></tr>`).join('') +
      '</tbody></table></div></div>').join('');
}

// =====================================================================
// CONFERÊNCIA / EDIÇÃO DE UMA ESCALA
// =====================================================================
let rev = null;

function renderRev() {
  const linhas = rev.entradas.map((e, i) => `<tr>
    <td><input type="text" data-i="${i}" data-k="posto" value="${esc(e.posto)}" size="14"></td>
    <td><input type="text" data-i="${i}" data-k="nome" value="${esc(e.nome)}"></td>
    <td><input type="text" data-i="${i}" data-k="rg" value="${esc(L.fmtRg(e.rg))}" size="10" ${String(e.rg || '').trim() ? '' : 'style="border-color:#c62828" placeholder="sem RG"'}></td>
    <td><input type="date" data-i="${i}" data-k="data" value="${esc(e.data || '')}"></td>
    <td><button class="mini perigo" data-del="${i}">✕</button></td></tr>`).join('');
  $('#revTabela').innerHTML = `<table><thead><tr><th>Posto/Grad.</th><th>Nome</th><th>RG</th><th>Data</th><th></th></tr></thead><tbody>${linhas || '<tr><td colspan="5" class="vazio">Nenhum militar. Use “＋ linha”.</td></tr>'}</tbody></table>`;
  $('#revAvisos').innerHTML = rev.avisos.map(a => `<div class="aviso">${esc(a)}</div>`).join('');
  atualizarSaldoRev();
}

function atualizarSaldoRev() {
  const sel = $('#revCota').value;
  const box = $('#revSaldo');
  if (!sel || sel === '__nova__') {
    box.textContent = sel === '__nova__'
      ? `Será criada a cota “${L.nomeCotaAuto(rev.operacao)}” com recebida = 0. Depois de salvar, informe a quantidade recebida no mês, na tabela de cotas.`
      : 'Sem cota: esta escala não debita de nenhuma cota.';
    return;
  }
  const outras = state.escalas.filter(e => e.id !== rev.id);
  const mes = L.mesDaEscala(rev) || mesCotas();
  const c = L.calcularCotas(outras, state.cotas, state.taxas, mes).linhas.find(x => x.id === sel);
  if (!c) { box.textContent = ''; return; }
  const usa = rev.entradas.length, saldo = c.saldo - usa;
  const vUsa = usa * (Number(state.taxas[+$('#revHoras').value]) || 0), vSaldo = c.vrteSaldo - vUsa;
  box.innerHTML = `Cota <b>${esc(c.nome)}</b> em ${mes.slice(5, 7)}/${mes.slice(0, 4)}: recebida ${c.recebida}, já usada ${c.executada}, esta escala usa ${usa} → saldo depois de salvar: <b class="${saldo < 0 ? 'neg' : ''}">${saldo}</b>${L.avisoSaldoIseo(c, saldo, vSaldo).texto}` +
    (vUsa ? `<br>VRTE: usa ${vUsa} → saldo depois de salvar: <b class="${vSaldo < 0 ? 'neg' : ''}">${vSaldo}</b>${vSaldo < 0 ? ' (estoura o VRTE!)' : ''}` : '');
}

function montarSelectCota(cotaId, operacao) {
  const opts = ['<option value="">(sem cota)</option>'];
  const mesS = (rev && L.mesDaEscala(rev)) || mesCotas();
  state.cotas.filter(c => c.id === cotaId || L.cotaAtivaNoMes(c, mesS, state.escalas)).forEach(c => opts.push(`<option value="${c.id}">${esc(L.nomeCotaNoMes(c, mesS))}${c.horas ? ` (${c.horas}h)` : ''}</option>`));
  if (operacao) opts.push(`<option value="__nova__">＋ Criar cota “${esc(operacao)}”</option>`);
  $('#revCota').innerHTML = opts.join('');
  $('#revCota').value = cotaId || '';
}

function revisar(dados) {
  return new Promise(resolve => {
    rev = dados;
    $('#revTitulo').textContent = dados.editando ? 'Editar escala' : 'Conferir escala lida';
    $('#revArquivo').textContent = 'Arquivo: ' + dados.nome;
    $('#revHoras').value = dados.horas || '';
    $('#revOper').textContent = dados.operacao ? 'Operação lida no arquivo: ' + dados.operacao : '';
    $('#revTexto').textContent = dados.texto || '';
    montarSelectCota(dados.cotaId, dados.operacao);
    renderRev();
    const dlg = $('#dlgRev');
    rev.fechar = (r) => { dlg.close(); resolve(r); };
    dlg.showModal();
  });
}

// usa a cota que já existe para essa operação + horas, ou cria uma nova (recebida = 0)
async function garantirCota(operacao, horas, nomeArquivo) {
  let c = L.acharCota(state.cotas, operacao, horas, nomeArquivo);
  if (!c) {
    c = { id: novoId(), nome: L.nomeCotaAuto(operacao), palavras: '', horas: null, meses: {} };
    state.cotas.push(c);
    await store.saveCotas(state.cotas);
  }
  return c;
}

// liga às cotas as escalas que estão "sem cota" (identifica pela operação da escala)
// =====================================================================
// DESFAZER / REFAZER (Ctrl+Z / Ctrl+Y) — vale para tudo o que é gravado: escalas, cotas, VRTE, E-DOCS, antiguidade, feriados
// =====================================================================
const hist = { desfazer: [], refazer: [], base: null, rajada: false, timer: null, aplicando: false, rotulo: '' };
const MAX_HIST = 25;
const instantaneo = () => JSON.stringify({ escalas: state.escalas, cotas: state.cotas, taxas: state.taxas, feriados: state.feriados, antig: state.antig, prog: state.prog });
function atualizarBotoesHist() { /* sem botões: só Ctrl+Z / Ctrl+Y */ }
function marcarBase() { hist.base = instantaneo(); }
// chamado em toda gravação: na primeira gravação de uma "rajada" guarda o estado anterior para poder voltar
function registrarGravacao(rotulo) {
  if (hist.aplicando || hist.base === null) return;
  if (!hist.rajada) {
    hist.rajada = true; hist.rotulo = rotulo;
    hist.desfazer.push({ dados: hist.base, rotulo });
    if (hist.desfazer.length > MAX_HIST) hist.desfazer.shift();
    hist.refazer = [];
    atualizarBotoesHist();
  }
  clearTimeout(hist.timer);
  hist.timer = setTimeout(() => { hist.rajada = false; marcarBase(); }, 700);
}
let atualizarMenu = () => {};
// ----- AUDITORIA: guarda (no Firebase) quem fez o quê. Só existe na versão com login. -----
const aud = { buf: [], timer: null, pausa: false, ultimo: {}, eu: null };
function auditar(acao, detalhe = '', opc = {}) {
  if (!store || !store.gravarAuditoria || !aud.eu || aud.pausa) return;
  if (opc.unica) { const t = Date.now(); if (aud.ultimo[acao] && t - aud.ultimo[acao] < 60000) return; aud.ultimo[acao] = t; }
  aud.buf.push({ acao, detalhe }); clearTimeout(aud.timer); aud.timer = setTimeout(descarregarAuditoria, 2500);
}
async function descarregarAuditoria() {
  clearTimeout(aud.timer);
  const itens = aud.buf.splice(0); if (!itens.length || !aud.eu) return;
  const grupos = new Map();
  for (const x of itens) { if (!grupos.has(x.acao)) grupos.set(x.acao, []); grupos.get(x.acao).push(x.detalhe); }
  const saida = [];
  for (const [acao, dets] of grupos) {
    if (dets.length <= 3) dets.forEach(d => saida.push({ acao, detalhe: d }));
    else saida.push({ acao: `${acao} (${dets.length} de uma vez)`, detalhe: dets.slice(0, 6).join(' | ') + ' …' });
  }
  try { await store.gravarAuditoria(saida, aud.eu); } catch (e) { /* a auditoria nunca trava o programa */ }
}
window.addEventListener('pagehide', () => { descarregarAuditoria(); });
const resumoEscala = e => `${e.nome || '(sem nome)'} · ${[...new Set((e.entradas || []).map(x => x.data).filter(Boolean))].sort().map(L.fmtDataBR).join(', ') || 'sem data'} · ${(e.entradas || []).length} militar(es) · ${nomeCota(e.cotaId) || 'sem cota'}`;
function auditarGravacao(m, args) {
  if (m === 'saveEscala') auditar('Salvou escala', resumoEscala(args[0] || {}));
  else if (m === 'deleteEscalas') auditar('Excluiu escala', (args[0] || []).map(id => { const e = state.escalas.find(x => x.id === id); return e ? resumoEscala(e) : id; }).join(' || '));
  else if (m === 'saveCotas') auditar('Alterou cotas / VRTE', '', { unica: true });
  else if (m === 'saveTaxas') auditar('Alterou valores do VRTE', '', { unica: true });
  else if (m === 'saveAntig') auditar('Alterou tabela de antiguidade', '', { unica: true });
  else if (m === 'saveFeriados') auditar('Alterou feriados', '', { unica: true });
  else if (m === 'saveProg') auditar('Alterou a programação semanal', '', { unica: true });
}
function envolverStore(st) {
  const rot = { saveEscala: 'escalas', deleteEscalas: 'exclusão de escalas', saveCotas: 'cotas / VRTE', saveTaxas: 'valores do VRTE', saveAntig: 'tabela de antiguidade', saveFeriados: 'feriados', saveProg: 'programação semanal' };
  Object.keys(rot).forEach(m => { const orig = st[m].bind(st); st[m] = async (...a) => { registrarGravacao(rot[m]); auditarGravacao(m, a); return orig(...a); }; });
  return st;
}
async function aplicarInstantaneo(json) {
  const alvo = JSON.parse(json);
  hist.aplicando = true;
  try {
    const atuais = new Map(state.escalas.map(e => [e.id, JSON.stringify(e)]));
    const alvoIds = new Set(alvo.escalas.map(e => e.id));
    const sobram = state.escalas.filter(e => !alvoIds.has(e.id)).map(e => e.id);
    if (sobram.length) await store.deleteEscalas(sobram);
    for (const e of alvo.escalas) if (atuais.get(e.id) !== JSON.stringify(e)) await store.saveEscala(e);
    await store.saveCotas(alvo.cotas);
    if (alvo.taxas) await store.saveTaxas(alvo.taxas);
    await store.saveFeriados(alvo.feriados || {});
    await store.saveProg(alvo.prog || {});
    if (alvo.antig) await store.saveAntig(alvo.antig);
    state.escalas = alvo.escalas; state.cotas = alvo.cotas; state.taxas = alvo.taxas || state.taxas; state.feriados = alvo.feriados || {}; state.prog = alvo.prog || {}; state.antig = alvo.antig || null;
    state.sel = new Set([...state.sel].filter(id => state.escalas.some(x => x.id === id)));
  } finally { hist.aplicando = false; }
  clearTimeout(hist.timer); hist.rajada = false; marcarBase();
  renderTudo();
}
async function desfazerAlteracao() {
  const item = hist.desfazer.pop();
  if (!item) { toast('Nada para desfazer.'); return; }
  hist.refazer.push({ dados: instantaneo(), rotulo: item.rotulo });
  try { await aplicarInstantaneo(item.dados); toast(`Desfeito: ${item.rotulo}. (Ctrl+Y para refazer)`); }
  catch (e) { toast('Não consegui desfazer: ' + e.message, 8000); }
  atualizarBotoesHist();
}
async function refazerAlteracao() {
  const item = hist.refazer.pop();
  if (!item) { toast('Nada para refazer.'); return; }
  hist.desfazer.push({ dados: instantaneo(), rotulo: item.rotulo });
  try { await aplicarInstantaneo(item.dados); toast(`Refeito: ${item.rotulo}.`); }
  catch (e) { toast('Não consegui refazer: ' + e.message, 8000); }
  atualizarBotoesHist();
}
function ligarDesfazer() {
  document.addEventListener('keydown', e => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const t = e.target, tag = t && t.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (t && t.isContentEditable)) return; // dentro de um campo, o Ctrl+Z normal do campo vale
    if (document.querySelector('dialog[open]')) return;
    const k = e.key.toLowerCase();
    if (k === 'z' && !e.shiftKey) { e.preventDefault(); desfazerAlteracao(); }
    else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); refazerAlteracao(); }
  });
  atualizarBotoesHist();
}

async function identificarCotas() {
  let n = 0;
  for (const e of state.escalas) {
    if (e.cotaId && state.cotas.some(c => c.id === e.cotaId)) continue;
    const op = L.operacaoDaEscala(e);
    if (!op) continue;
    const c = await garantirCota(op, e.horas, e.nome);
    e.cotaId = c.id; if (!e.operacao) e.operacao = op;
    await store.saveEscala(e); n++;
  }
  return n;
}

// limpa a linha de militar ao salvar, mantendo o posto original e o horário lidos da escala (usados na conferência do E-DOCS)
const limparEntrada = x => {
  const posto = (x.posto || '').toUpperCase();
  const orig = x.postoOrig && L.fmtPosto(x.postoOrig).toUpperCase() === posto ? x.postoOrig : ''; // posto corrigido à mão: descarta o original
  return { posto, postoOrig: orig, horario: x.horario || '', marcas: x.marcas || '', nome: String(x.nome).trim().toUpperCase(), rg: String(x.rg || '').replace(/\D/g, ''), data: x.data };
};

async function salvarRev() {
  const horas = +$('#revHoras').value;
  if (![6, 8, 12].includes(horas)) { toast('Escolha se a escala é de 6, 8 ou 12 horas.'); return; }
  const entradas = rev.entradas.filter(e => (e.nome || '').trim());
  if (entradas.some(e => !/^\d{4}-\d{2}-\d{2}$/.test(e.data || ''))) { toast('Há militar sem data. Preencha todas as datas.'); return; }
  let cotaId = $('#revCota').value;
  if (rev.emLote) { // na conferência geral só devolve as alterações; quem salva é o botão “Salvar todas”
    rev.fechar({ ...rev, horas, cotaId, entradas: entradas.map(limparEntrada) });
    return;
  }
  if (cotaId === '__nova__') cotaId = (await garantirCota(rev.operacao, horas, rev.nome)).id;
  const e = {
    id: rev.id, nome: rev.nome, horas, operacao: rev.operacao || '', cotaId: cotaId || '',
    entradas: entradas.map(limparEntrada), controle: rev.controle || {},
    leitura: L.VERSAO_LEITURA, texto: rev.texto || '', criadoEm: rev.criadoEm || new Date().toISOString(),
  };
  const antes = state.escalas.find(x => x.id === e.id);
  await store.saveEscala(e); await guardarArquivo(e.id);
  if (!antes || antes.cotaId !== e.cotaId) await ativarCotasDe([e]);
  rev.fechar(e);
}

// =====================================================================
// AÇÕES
// =====================================================================
async function adicionarEscalas(files) {
  const itens = [], falhas = [];
  for (const file of files) {
    let linhas;
    try { linhas = await lerArquivo(file); } catch (err) { falhas.push(`${file.name}: ${err.message}`); continue; }
    if (L.pareceAntiguidade(linhas)) { await aplicarAntiguidade(file.name, linhas); continue; } // soltou a tabela de efetivo junto
    const p = L.parseEscala({ nome: file.name, linhas });
    const cota = L.acharCota(state.cotas, p.operacao, p.horas, file.name);
    const idNovo = novoId(); arquivosPend.set(idNovo, file);
    itens.push({
      id: idNovo, nome: file.name, horas: p.horas, operacao: p.operacao,
      cotaId: cota ? cota.id : (p.operacao ? '__nova__' : ''), // operação nova: cria a cota sozinho
      leitura: L.VERSAO_LEITURA, entradas: p.entradas, avisos: p.avisos, naoLidos: p.naoLidos, repetidos: p.repetidos, texto: L.linhasParaTexto(linhas).slice(0, 150000),
      duplicada: state.escalas.some(e => e.nome === file.name),
    });
  }
  if (falhas.length) toast(falhas.join(' | '), 9000);
  if (!itens.length) return;
  // versão atualizada de uma escala já salva (mesmo nº de escala ou mesmo arquivo, militares diferentes): vai substituir a salva
  itens.forEach(it => { const v = L.acharVersaoAnterior(it, state.escalas); if (v) { it.atualiza = v; it.substituir = true; it.duplicada = false; if (v.ref.cotaId) it.cotaId = v.ref.cotaId; } });
  calcSimilares(itens);
  if (itens.length === 1) { // uma só: conferência detalhada direto
    const it = itens[0];
    if (it.atualiza) {
      const nm = l => l.map(x => esc(x.nome)).join(', ');
      if (!(await confirmar(`Esta escala <b>já está no programa</b>, mas com militares diferentes (versão atualizada).<br>${it.atualiza.sai.length ? `<br><b>Sai:</b> ${nm(it.atualiza.sai)}` : ''}${it.atualiza.entra.length ? `<br><b>Entra:</b> ${nm(it.atualiza.entra)}` : ''}<br><br>Substituir a escala salva pela nova? A conta das cotas é refeita sozinha.`, 'Substituir a escala salva'))) return;
      const ref = it.atualiza.ref;
      if (arquivosPend.has(it.id)) { arquivosPend.set(ref.id, arquivosPend.get(it.id)); arquivosPend.delete(it.id); }
      it.id = ref.id; it.controle = ref.controle || {}; it.criadoEm = ref.criadoEm;
    }
    if (it.duplicada && !(await confirmar(`A escala “${esc(it.nome)}” já foi adicionada. Adicionar de novo?`, 'Adicionar de novo'))) return;
    if (!it.duplicada && it.similares.length && !(await confirmar(`<b>Atenção:</b> esta escala tem lançamentos iguais aos de outra(s) já no programa:<br>${it.similares.slice(0, 4).map(x => '• ' + textoSimilar(x)).join('<br>')}<br><br>Pode estar repetida. Adicionar mesmo assim?`, 'Adicionar mesmo assim'))) return;
    const r = await revisar(it);
    if (r) { if (state.escalas.some(x => x.id === r.id)) { state.escalas = state.escalas.map(x => (x.id === r.id ? r : x)); toast('Escala substituída: as cotas foram recalculadas.'); } else { state.escalas.push(r); toast('Escala salva.'); } focarMes([r]); renderTudo(); }
    return;
  }
  const salvas = await revisarLote(itens); // várias: uma conferência geral
  if (salvas && salvas.length) { focarMes(salvas); renderTudo(); toast(`${salvas.length} escala(s) salva(s).`); }
}

// repetidas / semelhantes de cada escala solta agora: com o que já está no programa e entre as da própria remessa
// depois de tirar/excluir uma escala: as que estavam desmarcadas só por serem cópia dela voltam a ser marcadas
function religarSemelhantes(itens) {
  calcSimilares(itens);
  itens.forEach(it => { if (it.autoOff && !it.identicaAntes && !it.duplicada) { it.incluir = true; it.autoOff = false; } });
}
function calcSimilares(itens) {
  itens.forEach((it, i) => {
    it.similares = L.acharSemelhantes(it, state.escalas.filter(e => !(it.atualiza && it.substituir && e.id === it.atualiza.ref.id))).map(r => ({ ...r, onde: 'programa', nome: r.outra.nome, ref: r.outra }));
    itens.forEach((o, j) => { if (j === i) return; const r = L.repetidaEntre(it, o); if (r) it.similares.push({ ...r, onde: 'lote', nome: o.nome, ref: o, anterior: j < i }); });
    it.similares.sort((x, y) => L.ORDEM_SIMIL[x.tipo] - L.ORDEM_SIMIL[y.tipo] || y.comuns - x.comuns);
    it.identicaAntes = it.similares.some(x => x.tipo === 'identica' && (x.onde === 'programa' || x.anterior));
  });
}
// o que dizer sobre os militares de duas escalas repetidas
function detalheMilitares(x) {
  if (x.tipo === 'identica') return `os MESMOS militares (${x.comuns} lançamentos iguais)`;
  return x.comuns ? `${x.comuns} militar(es) iguais (escalas com ${x.totalA} e ${x.totalB})` : `militares DIFERENTES (escalas com ${x.totalA} e ${x.totalB})`;
}
// texto curto de uma repetição/semelhança
function textoSimilar(x) {
  const q = { identica: 'possível igualdade com', mesmoHorario: 'possível repetição (mesma operação, data e horário) de' }[x.tipo] || 'possível semelhança com';
  return `${q} “${esc(x.nome)}” (${x.onde === 'programa' ? 'já no programa' : 'nesta remessa'}) — ${detalheMilitares(x)}`;
}

// compara os militares de uma escala nova com as parecidas dela (lado a lado)
function compararDialogo(it) {
  const sims = it.similares || [];
  const alvo = (x) => (x.onde === 'lote' ? (lote.items.find(o => o.nome === x.nome) || x.ref) : x.ref);
  const dlg = $('#dlgComp');
  const chave = x => x.data + '|' + (String(x.rg || '').replace(/\D/g, '') || L.norm(x.nome));
  const titulos = { identica: 'REPETIDA', semelhante: 'Muito parecida', parcial: 'Militares nas mesmas datas', mesmoHorario: 'Mesma operação, data e horário', mesmoNome: 'Mesmo nome de escala (outra data)' };
  const quadro = (b, x) => {
    const A = new Map((it.entradas || []).filter(e => e.data).map(e => [chave(e), e])), B = new Map((b.entradas || []).filter(e => e.data).map(e => [chave(e), e]));
    const todas = [...new Set([...A.keys(), ...B.keys()])].sort((p, q) => p.localeCompare(q));
    const cel = (e, outro) => e ? `<td class="esq ${outro ? 'c-igual' : 'c-so'}">${esc(e.postoOrig || e.posto || '')} ${esc(e.nome)} <span class="peq">RG ${esc(e.rg || '—')}</span></td>` : '<td class="c-falta">—</td>';
    return `<h3 style="margin:14px 0 4px">${esc(titulos[x.tipo])}: ${x.comuns ? x.comuns + ' lançamento(s) iguais' : 'nenhum militar em comum'}</h3>
      <table><thead><tr><th>Data</th><th>Esta escala<div class="peq">${esc(it.nome)}</div></th><th>Comparada com<div class="peq">${esc(b.nome)} (${x.onde === 'programa' ? 'já no programa' : 'nesta remessa'})</div></th></tr></thead><tbody>` +
      todas.map(k => `<tr><td>${esc(L.fmtDataBR(k.split('|')[0]))}</td>${cel(A.get(k), B.has(k))}${cel(B.get(k), A.has(k))}</tr>`).join('') + '</tbody></table>';
  };
  $('#compCorpo').innerHTML = sims.slice(0, 3).map(x => { const b = alvo(x); return b ? quadro(b, x) : ''; }).join('') +
    '<div class="peq" style="margin-top:6px"><span class="c-igual" style="padding:1px 6px">verde</span> = militar nas duas escalas · <span class="c-so" style="padding:1px 6px">amarelo</span> = só numa delas</div>';
  $('#compFechar').onclick = () => dlg.close();
  dlg.showModal();
}

// ---------- conferência geral (várias escalas) ----------
let lote = null;
function problemasLote(it) {
  const p = [];
  if (![6, 8, 12].includes(+it.horas)) p.push('escolha as horas');
  if (!it.entradas.length) p.push('nenhum militar lido');
  else if (it.entradas.some(x => !x.data)) p.push('falta data');
  if ((it.naoLidos || []).length) p.push(`${it.naoLidos.length} linha(s) de militar não lida(s) — veja em Ver/editar`);
  if ((it.repetidos || []).length) p.push(`${it.repetidos.length} militar(es) repetido(s) na mesma data — veja em Ver/editar`);
  return p;
}
function revisarLote(itens) {
  return new Promise(resolve => {
    lote = { items: itens.map(it => ({ ...it, incluir: !it.duplicada && !it.identicaAntes, autoOff: !!it.identicaAntes })), fechar: r => { $('#dlgLote').close(); resolve(r); } };
    $('#loteTitulo').textContent = `Conferir ${itens.length} escalas`;
    renderLote();
    $('#dlgLote').showModal();
  });
}
// nome sugerido para uma cota nova: a operação lida na escala ou, sem ela, o nome do arquivo sem data/hora
function nomeSugeridoCota(it) {
  if (it.operacao) return L.nomeCotaAuto(it.operacao);
  return String(it.nome || '').replace(/\.[a-z0-9]{2,4}$/i, '').replace(/\([^)]*\)/g, ' ').replace(/\b\d{1,2}[-\/.]\d{1,2}[-\/.]\d{2,4}\b/g, ' ')
    .replace(/\b(escala|iseo|de|do|da)\b/gi, ' ').replace(/\b\d{1,2}\s*h(rs?)?\b/gi, ' ').replace(/\b[v]\b/gi, ' ').replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase();
}
// botão “＋ Criar cota” numa escala sem cota (conferência): pergunta o nome, cria a cota e já coloca a escala nela
function criarCotaDaEscala(it) {
  return new Promise(resolve => {
    const dlg = $('#dlgNovaCota');
    const outras = lote.items.filter(x => x !== it && x.incluir && !x.cotaId);
    $('#ncNome').value = nomeSugeridoCota(it);
    $('#ncOutrasBox').style.display = outras.length ? 'block' : 'none';
    $('#ncOutras').checked = false;
    $('#ncOutrasTxt').textContent = `Colocar também as outras ${outras.length} escala(s) que estão sem cota nesta remessa`;
    const fim = r => { dlg.close(); resolve(r); };
    $('#ncNao').onclick = () => fim(false);
    dlg.oncancel = ev => { ev.preventDefault(); fim(false); };
    dlg.onkeydown = ev => { if (ev.key === 'Enter' && document.activeElement !== $('#ncNao')) { ev.preventDefault(); $('#ncSim').click(); } };
    $('#ncSim').onclick = async () => {
      const nome = $('#ncNome').value.trim().toUpperCase();
      if (!nome) { toast('Digite o nome da cota.'); return; }
      let cota = state.cotas.find(c => L.norm(c.nome) === L.norm(nome));
      const jaExistia = !!cota;
      if (!cota) { cota = { id: novoId(), nome, palavras: '', horas: null, meses: {} }; state.cotas.push(cota); }
      const alvo = [it].concat($('#ncOutras').checked ? outras : []);
      alvo.forEach(x => { x.cotaId = cota.id; if (x.operacao) L.lembrarOperacao(cota, x.operacao); });
      try { await store.saveCotas(state.cotas); } catch (er) { toast('Não consegui salvar a cota: ' + (er.message || er)); return; }
      fim(true); renderLote(); renderCotas();
      toast(jaExistia ? `Já existia a cota “${nome}”: ${alvo.length} escala(s) colocada(s) nela.` : `Cota “${nome}” criada. ${alvo.length} escala(s) colocada(s) nela.`);
    };
    dlg.showModal(); $('#ncNome').focus(); $('#ncNome').select();
  });
}
function renderLote() {
  const cotasOpts = (it) => ['<option value="">(sem cota)</option>']
    .concat(state.cotas.map(c => `<option value="${c.id}" ${it.cotaId === c.id ? 'selected' : ''}>${esc(c.nome)}${c.horas ? ` (${c.horas}h)` : ''}</option>`))
    .concat(it.operacao ? [`<option value="__nova__" ${it.cotaId === '__nova__' ? 'selected' : ''}>＋ Criar cota “${esc(it.operacao)}”</option>`] : []).join('');
  // destaque: cota diferente das demais (só entre as escalas marcadas para salvar)
  const nomeCotaIt = it => !it.cotaId ? '(sem cota)' : it.cotaId === '__nova__' ? `nova: ${L.nomeCotaAuto(it.operacao)}` : ((state.cotas.find(c => c.id === it.cotaId) || {}).nome || '?');
  const chaveCota = it => it.cotaId === '__nova__' ? 'nova:' + L.nomeCotaAuto(it.operacao) : (it.cotaId || '');
  const grupos = new Map();
  lote.items.filter(i => i.incluir).forEach(it => { const k = chaveCota(it); grupos.set(k, (grupos.get(k) || { n: 0, nome: nomeCotaIt(it) })); grupos.get(k).n++; });
  const ordemG = [...grupos.entries()].sort((a, b) => b[1].n - a[1].n);
  const variasCotas = ordemG.length > 1;
  const dominante = variasCotas && ordemG[0][1].n > ordemG[1][1].n ? ordemG[0][0] : null; // empate: ninguém é "a maioria"
  const difCota = it => variasCotas && it.incluir && chaveCota(it) !== dominante;
  const avisoCotas = variasCotas
    ? `<div class="aviso-cotas">⚠ As escalas estão em <b>${ordemG.length} cotas diferentes</b>: ${ordemG.map(([, g]) => `<b>${esc(g.nome)}</b> (${g.n})`).join(' · ')}. ${dominante ? 'As que fogem da maioria estão destacadas — troque a cota na própria linha se precisar.' : 'Não há uma cota majoritária; confira cada linha e troque a cota se precisar.'}</div>` : '';
  const nRep = lote.items.filter(i => (i.similares || []).length).length;
  const avisoRep = nRep ? `<div class="peq nota-rep" style="margin:0 0 6px">ⓘ ${nRep} escala(s) com possível repetição ou semelhança — veja o detalhe pequeno na coluna “Situação”. As cópias exatas já vêm desmarcadas.</div>` : '';
  // escalas parecidas ficam juntas, uma embaixo da outra, cada grupo com uma cor
  const idxNome = new Map(lote.items.map((x, k) => [x.nome, k]));
  const pai = lote.items.map((_, k) => k), raiz = k => (pai[k] === k ? k : (pai[k] = raiz(pai[k])));
  lote.items.forEach((x, k) => (x.similares || []).forEach(y => { if (y.onde === 'lote' && idxNome.has(y.nome)) pai[raiz(k)] = raiz(idxNome.get(y.nome)); }));
  const membros = new Map(); lote.items.forEach((_, k) => { const r = raiz(k); membros.set(r, [...(membros.get(r) || []), k]); });
  // unidades de exibição: cada grupo de parecidas (ou escala solta). Em 3 blocos: cota suspeita, repetidas/parecidas, demais
  const unidades = [], vistos = new Set();
  lote.items.forEach((_, k) => {
    if (vistos.has(k)) return;
    const g = membros.get(raiz(k)); g.forEach(m => vistos.add(m));
    unidades.push({ itens: g, grupo: g.length > 1, suspeita: g.some(m => difCota(lote.items[m])) });
  });
  const nomeCotaDe = u => nomeCotaIt(lote.items[u.itens[0]]);
  const bloco = u => (u.suspeita ? 0 : 2);
  unidades.forEach((u, n) => { u.n = n; });
  unidades.sort((a, b) => bloco(a) - bloco(b) || (bloco(a) === 0 ? nomeCotaDe(a).localeCompare(nomeCotaDe(b), 'pt-BR') : 0) || a.n - b.n);
  const nBlocos = new Set(unidades.map(bloco)).size;
  const titBloco = { 0: '⚠ Cota diferente das demais — confira / edite a cota aqui', 1: '🔗 Repetidas — compare e decida', 2: 'Demais escalas' };
  const ordem = [], grupoNum = {}; let ng = 0, blocoAtual = -1;
  unidades.forEach(u => {
    if (nBlocos > 1 && bloco(u) !== blocoAtual) { blocoAtual = bloco(u); ordem.push({ cab: titBloco[blocoAtual], n: unidades.filter(x => bloco(x) === blocoAtual).reduce((t, x) => t + x.itens.length, 0) }); }
    if (u.grupo) { ng++; u.itens.forEach((m, pos) => { ordem.push(m); grupoNum[m] = { n: ng, primeiro: pos === 0, total: u.itens.length, pos: pos + 1 }; }); }
    else u.itens.forEach(m => ordem.push(m));
  });
  $('#loteTabela').innerHTML = avisoRep + avisoCotas + `<table><thead><tr><th></th><th>Arquivo</th><th>Data(s)</th><th>Horas</th><th>Cota</th><th>Militares</th><th>Situação</th><th></th></tr></thead><tbody>` +
    ordem.map(i => {
      if (typeof i === 'object') return `<tr class="cab-sec"><td colspan="8">${i.cab} <span class="peq">(${i.n})</span></td></tr>`;
      const it = lote.items[i], gr = grupoNum[i];
      const ds = [...new Set(it.entradas.map(x => x.data).filter(Boolean))].sort().map(L.fmtDataBR).join(', ');
      const pr = problemasLote(it);
      const sims = it.similares || [];
      const nmL = l => l.map(x => esc(x.nome)).join(', ');
      const sit = (it.duplicada ? '<span class="erro">já adicionada antes</span>' : '') +
        (it.atualiza ? `<div class="nota-rep">⟳ <b>versão atualizada</b> de “${esc(it.atualiza.ref.nome)}” (já salva)${it.atualiza.sai.length ? ` — sai: ${nmL(it.atualiza.sai)}` : ''}${it.atualiza.entra.length ? ` — entra: ${nmL(it.atualiza.entra)}` : ''}<br><label><input type="checkbox" data-i="${i}" data-a="substituir" ${it.substituir ? 'checked' : ''}> substituir a escala salva (as cotas são recalculadas)</label></div>` : '') +
        (() => { // as da própria remessa vão resumidas por tipo (estão juntas, no grupo); as do programa, detalhadas
          const rot = { identica: ['possível igualdade com', 'nota-rep'], semelhante: ['possível semelhança com', 'nota-rep'], parcial: ['possível semelhança (militares nas mesmas datas) com', 'nota-rep'], mesmoHorario: ['possível repetição (mesma operação, data e horário) de', 'nota-rep'], mesmoNome: ['mesmo nome (outra data) de', 'nota-rep'] };
          const doLote = ['identica', 'semelhante', 'parcial', 'mesmoHorario', 'mesmoNome'].map(t => { const l = sims.filter(x => x.onde === 'lote' && x.tipo === t); return l.length ? `<div class="${rot[t][1]}">ⓘ ${rot[t][0]} ${l.map(x => `“${esc(x.nome)}” — ${detalheMilitares(x)}`).join('; ')} <span style="font-weight:400">— nesta remessa</span></div>` : ''; }).join('');
          const doProg = sims.filter(x => x.onde === 'programa');
          return doLote + doProg.slice(0, 3).map(x => `<div class="nota-rep">ⓘ ${textoSimilar(x)}</div>`).join('') + (doProg.length > 3 ? `<div class="nota-rep">… e mais ${doProg.length - 3} parecida(s) já no programa</div>` : '');
        })();
      const repet = sims.some(x => x.tipo === 'identica' || x.tipo === 'semelhante');
      const dc = difCota(it);
      return `<tr class="${dc ? 'cota-dif' : it.incluir && pr.length ? 'sem-nf' : ''}">
        <td><input type="checkbox" data-i="${i}" data-a="incluir" ${it.incluir ? 'checked' : ''}></td>
        <td class="esq">${esc(it.nome)}${it.operacao ? `<div class="peq">${esc(it.operacao)}</div>` : ''}</td>
        <td>${esc(ds)}</td>
        <td><select data-i="${i}" data-a="horas"><option value="">—</option>${[6, 8, 12].map(h => `<option value="${h}" ${+it.horas === h ? 'selected' : ''}>${h} h</option>`).join('')}</select></td>
        <td><select data-i="${i}" data-a="cota">${cotasOpts(it)}</select>${!it.cotaId ? `<div><button class="mini" data-i="${i}" data-a="criarcota" title="Cria uma cota nova e já coloca esta escala nela">＋ Criar cota</button></div>` : ''}${dc ? '<div class="peq cota-dif-tag">⚠ cota diferente das demais</div>' : ''}</td>
        <td><b>${it.entradas.length}</b></td>
        <td class="esq">${pr.length ? `<span class="erro">⚠ ${esc(pr.join(', '))}</span>` : '<span class="ok">✓ ok</span>'} ${sit}${sims.length ? `<div class="acoes-sim"><button class="mini" data-i="${i}" data-a="comparar">⇄ Comparar militares</button> <button class="mini perigo-mini" data-i="${i}" data-a="tirar" title="Tira esta escala da remessa (não será adicionada)">🗑 Tirar da remessa</button>${sims.filter(x => x.onde === 'programa').slice(0, 3).map((x, k) => `<br><button class="mini perigo-mini" data-i="${i}" data-k="${k}" data-a="excprog" title="Exclui do programa a escala já salva “${esc(x.nome)}”">🗑 Excluir do programa: ${esc(x.nome.length > 34 ? x.nome.slice(0, 32) + '…' : x.nome)}</button>`).join('')}</div>` : ''}${(() => { const n = it.entradas.filter(x => !String(x.rg || '').trim()).length; return n ? `<div class="peq erro">⚠ ${n} militar(es) sem RG lido</div>` : ''; })()}</td>
        <td><button class="mini" data-i="${i}" data-a="ver">Ver/editar</button></td></tr>`;
    }).join('') + '</tbody></table>';
  // efeito nas cotas
  const inc = lote.items.filter(i => i.incluir);
  const add = {}, addV = {}, novas = {}; let sem = 0;
  const refsSubst = new Set(inc.filter(it => it.substituir && it.atualiza).map(it => it.atualiza.ref.id));
  const mesDe = it => L.mesDaEscala(it) || mesCotas();
  inc.forEach(it => {
    const n = it.entradas.length, v = n * (Number(state.taxas[it.horas]) || 0), m = mesDe(it);
    if (!it.cotaId) sem += n;
    else if (it.cotaId === '__nova__') { const k = L.nomeCotaAuto(it.operacao); novas[k] = (novas[k] || 0) + n; }
    else { const k = m + '|' + it.cotaId; add[k] = (add[k] || 0) + n; addV[k] = (addV[k] || 0) + v; }
  });
  const partes = [];
  [...new Set(Object.keys(add).map(k => k.split('|')[0]))].sort().forEach(m => {
    L.calcularCotas(state.escalas.filter(e => !refsSubst.has(e.id)), state.cotas, state.taxas, m).linhas.filter(c => add[m + '|' + c.id]).forEach(c => {
      const a = add[m + '|' + c.id], av = addV[m + '|' + c.id], s = c.saldo - a, sv = c.vrteSaldo - av;
      partes.push(`<b>${esc(c.nome)}</b> (${m.slice(5, 7)}/${m.slice(0, 4)}): ISEO recebido ${c.recebida}, já usado ${c.executada}, estas escalas usam ${a} → saldo de ISEO <b class="${s < 0 ? 'neg' : ''}">${s}</b>${L.avisoSaldoIseo(c, s, sv).texto}; VRTE recebido ${c.vrte}, já usado ${c.vrteExec}, estas escalas usam ${av} → saldo <b class="${sv < 0 ? 'neg' : ''}">${sv}</b>`);
    });
  });
  Object.entries(novas).forEach(([op, n]) => partes.push(`Nova cota <b>${esc(op)}</b>: usa ${n} (informe a quantidade recebida depois)`));
  if (sem) partes.push(`${sem} lançamento(s) sem cota (não debitam de nenhuma)`);
  const box = $('#loteResumo'); box.style.display = partes.length ? '' : 'none'; box.innerHTML = partes.join('<br>');
  $('#loteSalvar').textContent = `Salvar ${inc.length} escala(s)`;
  $('#loteSalvar').disabled = inc.length === 0;
}
async function salvarLote() {
  const inc = lote.items.filter(i => i.incluir);
  for (const it of inc) {
    const p = problemasLote(it);
    if (p.length) { toast(`${it.nome}: ${p.join(', ')}. Corrija ou desmarque a escala.`, 7000); return; }
  }
  const salvas = []; let nSubst = 0;
  for (const it of inc) {
    const ant = it.substituir && it.atualiza ? state.escalas.find(x => x.id === it.atualiza.ref.id) : null;
    if (ant && arquivosPend.has(it.id)) { arquivosPend.set(ant.id, arquivosPend.get(it.id)); arquivosPend.delete(it.id); }
    const e = {
      id: ant ? ant.id : it.id, nome: it.nome, horas: +it.horas, operacao: it.operacao || '',
      cotaId: it.cotaId === '__nova__' ? (await garantirCota(it.operacao, it.horas, it.nome)).id : it.cotaId || '',
      entradas: it.entradas.map(limparEntrada),
      leitura: L.VERSAO_LEITURA, texto: it.texto || '', criadoEm: ant ? ant.criadoEm : new Date().toISOString(), ...(ant ? { controle: ant.controle || {} } : {}),
    };
    await store.saveEscala(e); await guardarArquivo(e.id);
    if (!ant || ant.cotaId !== e.cotaId) await ativarCotasDe([e]);
    if (ant) { state.escalas = state.escalas.map(x => (x.id === ant.id ? e : x)); nSubst++; } else state.escalas.push(e);
    salvas.push(e);
  }
  renderTudo();
  if (nSubst) toast(`${nSubst} escala(s) substituída(s) por versão atualizada: as cotas foram recalculadas.`, 6000);
  lote.fechar(salvas);
}

async function editarEscala(id) {
  const e = state.escalas.find(x => x.id === id);
  const r = await revisar({ ...e, entradas: e.entradas.map(x => ({ ...x })), avisos: [], editando: true });
  if (r) { state.escalas = state.escalas.map(x => (x.id === id ? r : x)); renderTudo(); toast('Escala atualizada.'); }
}

async function excluirSelecionadas() {
  const ids = [...state.sel];
  if (!ids.length) return;
  if (!(await confirmar(`Excluir ${ids.length} escala(s) selecionada(s)? Isso também devolve os ISEO e o VRTE às cotas.`, 'Excluir'))) return;
  await store.deleteEscalas(ids); apagarArquivosGuardados(ids);
  state.escalas = state.escalas.filter(e => !ids.includes(e.id));
  state.sel.clear(); renderTudo(); toast('Escala(s) excluída(s).');
}

async function atualizar() {
  try { await carregar(); renderTudo(); toast('Dados atualizados.'); } catch (e) { toast('Erro ao atualizar: ' + e.message, 8000); }
}

async function aplicarAntiguidade(nomeArquivo, linhas) {
  const lista = L.lerAntiguidade(linhas);
  if (!lista.length) { toast('Não consegui ler nomes nessa tabela. Confira se há uma coluna NOME.', 8000); return; }
  const troca = !!(state.antig && state.antig.lista && state.antig.lista.length);
  if (troca && state.antig.editadaEm && !(await confirmar('A tabela atual tem militares <b>adicionados ou corrigidos à mão</b>. Subir esta planilha <b>troca a tabela inteira</b> e essas mudanças se perdem (Ctrl+Z desfaz). Continuar?', 'Trocar a tabela'))) return;
  state.antig = { lista, arquivo: nomeArquivo, atualizadoEm: new Date().toISOString() };
  renderTudo(); // o relatório é refeito na hora: nomes, NF e ordem seguem a tabela nova
  const r = resultado();
  toast(`Tabela de antiguidade ${troca ? 'trocada' : 'carregada'}: ${lista.length} militares.` +
    (r.total ? ` Relatório reorganizado${r.semTabela ? `; ${r.semTabela} lançamento(s) fora da tabela ficaram no final` : ''}.` : ''), 7000);
  await store.saveAntig(state.antig);
}
async function carregarAntiguidade(file) {
  try { await aplicarAntiguidade(file.name, await lerArquivo(file)); } catch (e) { toast('Erro: ' + e.message, 8000); }
}

async function salvarArquivo(buf, nome, tipo = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') {
  auditar('Baixou arquivo', nome);
  const blob = new Blob([buf], { type: tipo });
  // Dentro da visualização do Claude o download direto é bloqueado; lá usa-se a função própria de salvar.
  try {
    const dl = window.claude && await window.claude.use('downloads');
    if (dl) { await dl.save({ filename: nome, data: blob }); return; }
  } catch (e) { if (e && e.code === 'declined') return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = nome;
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// ===== PDF da escala (gerado pelo programa, a partir dos dados salvos) =====
function carregarScript(url) {
  return new Promise((ok, erro) => {
    const el = document.createElement('script');
    el.src = url; el.onload = ok; el.onerror = () => erro(new Error('não foi possível carregar a biblioteca de PDF (internet?)'));
    document.head.appendChild(el);
  });
}
async function garantirJsPdf() {
  if (!(window.jspdf && window.jspdf.jsPDF)) await carregarScript('https://cdn.jsdelivr.net/npm/jspdf@2.5.1/dist/jspdf.umd.min.js');
  const J = window.jspdf.jsPDF;
  if (!J.API.autoTable) await carregarScript('https://cdn.jsdelivr.net/npm/jspdf-autotable@3.8.2/dist/jspdf.plugin.autotable.min.js');
  return J;
}
const txtPdf = v => String(v == null ? '' : v).replace(/[—–]/g, '-').replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[^\x20-\x7E\u00A0-\u00FF]/g, '');
function desenharEscalaPdf(doc, e, brasao) {
  const L_ = 14, larg = doc.internal.pageSize.getWidth();
  try { doc.addImage('data:image/png;base64,' + brasao.b64, 'PNG', L_, 10, 22, 22 * brasao.h / brasao.w); } catch (err) { /* sem brasão */ }
  doc.setTextColor(18, 32, 59);
  doc.setFont('helvetica', 'bold'); doc.setFontSize(11.5); doc.text(txtPdf('POLÍCIA MILITAR DO ESPÍRITO SANTO'), 40, 16);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); doc.text(txtPdf('8º Batalhão - 1ª Companhia'), 40, 21.5);
  doc.setFont('helvetica', 'bold'); doc.setFontSize(15); doc.text('ESCALA DE ISEO', 40, 29.5);
  doc.setDrawColor(190, 200, 215); doc.setLineWidth(0.4); doc.line(L_, 35, larg - L_, 35);
  const datas = [...new Set((e.entradas || []).map(x => x.data).filter(Boolean))].sort().map(L.fmtDataBR).join(', ');
  const cota = nomeCota(e.cotaId) || e.operacao || '';
  const linhas = [
    ['Arquivo:', e.nome], ['Operação / cota:', cota || '(sem cota)'], ['Carga horária:', e.horas ? e.horas + ' h' : ''],
    ['Data(s):', datas], ['Militares:', String((e.entradas || []).length)], ['Adicionada em:', e.criadoEm ? dataHoraBR(e.criadoEm) : ''],
  ].filter(l => l[1]);
  let y = 42;
  doc.setFontSize(9.5);
  for (const [rot, val] of linhas) {
    doc.setFont('helvetica', 'bold'); doc.setTextColor(81, 98, 127); doc.text(txtPdf(rot), L_, y);
    doc.setFont('helvetica', 'normal'); doc.setTextColor(18, 32, 59);
    const partes = doc.splitTextToSize(txtPdf(val), larg - L_ * 2 - 36);
    doc.text(partes, L_ + 36, y); y += 5.2 * partes.length + 0.6;
  }
  const ent = (e.entradas || []).map((x, i) => ({ x, i })).sort((a, b) => String(a.x.data || '').localeCompare(String(b.x.data || '')) || String(a.x.horario || '').localeCompare(String(b.x.horario || '')) || a.i - b.i).map(o => o.x);
  const corpo = ent.length ? ent.map((x, i) => [String(i + 1), txtPdf(x.posto || x.postoOrig || ''), txtPdf(x.nome || ''), txtPdf(x.rg || ''), x.data ? L.fmtDataBR(x.data) : '', txtPdf(x.horario || '')]) : [[{ content: 'Nenhum militar nesta escala.', colSpan: 6, styles: { halign: 'center', textColor: [120, 130, 150] } }]];
  doc.autoTable({
    startY: y + 3, head: [['Nº', 'Posto/Grad.', 'Nome', 'RG', 'Data', 'Horário']], body: corpo,
    margin: { left: L_, right: L_, bottom: 18 }, theme: 'grid',
    styles: { font: 'helvetica', fontSize: 9, cellPadding: 1.8, lineColor: [215, 222, 233], lineWidth: 0.2, textColor: [30, 40, 60] },
    headStyles: { fillColor: [31, 56, 100], textColor: 255, fontStyle: 'bold', halign: 'center' },
    alternateRowStyles: { fillColor: [246, 249, 253] },
    columnStyles: { 0: { halign: 'center', cellWidth: 11 }, 1: { cellWidth: 24 }, 3: { halign: 'center', cellWidth: 24 }, 4: { halign: 'center', cellWidth: 24 }, 5: { halign: 'center', cellWidth: 26 } },
  });
}
const lista_ids_marcadas = () => ordenarEscalas(escalasDoMes(), ordemEsc()).filter(e => state.sel.has(e.id)).map(e => e.id);
async function baixarPdfEscalas(ids) {
  const lista = ids.map(id => state.escalas.find(x => x.id === id)).filter(Boolean);
  if (!lista.length) return;
  try {
    toast('Gerando o PDF…', 2500);
    const J = await garantirJsPdf();
    const { BRASAO_PM } = await import('./brasoes.js');
    const doc = new J({ unit: 'mm', format: 'a4' });
    lista.forEach((e, i) => { if (i) doc.addPage(); desenharEscalaPdf(doc, e, BRASAO_PM); });
    const n = doc.getNumberOfPages(), larg = doc.internal.pageSize.getWidth(), alt = doc.internal.pageSize.getHeight();
    const agora = new Date().toLocaleString('pt-BR');
    for (let p = 1; p <= n; p++) {
      doc.setPage(p); doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(140, 150, 168);
      doc.setDrawColor(215, 222, 233); doc.setLineWidth(0.3); doc.line(14, alt - 13, larg - 14, alt - 13);
      doc.text(txtPdf('GESTÃO ISEO · gerado em ' + agora), 14, alt - 8.5);
      doc.text(`Página ${p} de ${n}`, larg - 14, alt - 8.5, { align: 'right' });
    }
    const base = lista.length === 1 ? String(lista[0].nome || 'escala').replace(/\.[A-Za-z0-9]{2,5}$/, '') : `Escalas de ISEO (${lista.length})`;
    await salvarArquivo(doc.output('arraybuffer'), (lista.length === 1 ? 'Escala - ' : '') + base.replace(/[\\/:*?"<>|]+/g, ' ').trim() + '.pdf', 'application/pdf');
  } catch (err) { toast('Não consegui gerar o PDF: ' + err.message, 9000); }
}

// ===== Conferência de horários (campo 06 — só administrador por enquanto) =====
let hrResultado = { conflitos: [], resumos: [], militaresIseo: 0 };
const ROT_CONF = { ordinaria: 'Escala ordinária', gse: 'GSE (extra)', dispensa: 'Dispensa', verificar: 'Verificar' };
const dataIsoBR = v => String(v || '').replace(/\d{4}-\d{2}-\d{2}/g, x => L.fmtDataBR(x));
async function carregarHorarios() {
  if (!state.admin || state.horCarregado || !store || !store.listHor) return;
  state.horCarregado = true;
  try { state.hor = (await store.listHor()).sort((a, b) => String(b.enviadoEm || '').localeCompare(String(a.enviadoEm || ''))); }
  catch (e) { state.horCarregado = false; toast('Não consegui ler as escalas enviadas para a conferência de horários.', 6000); }
  renderHorarios();
}
function renderHorarios() {
  if (!$('#cardHorarios')) return;
  hrResultado = L.analisarConcomitancia(state.hor, state.escalas);
  const { conflitos, resumos } = hrResultado, n = conflitos.length;
  const link = document.querySelector('#menu a[data-sec="cardHorarios"]');
  if (link) { let b = link.querySelector('.bdg'); if (n && !b) { b = document.createElement('span'); b.className = 'bdg'; link.appendChild(b); } if (b) { if (n) b.textContent = n; else b.remove(); } }
  $('#hrTit').textContent = state.hor.length ? `— ${n} conflito(s)` : '';
  $('#hrPdf').disabled = !n;
  { const bl = $('#hrLimpar'); if (bl) bl.disabled = !state.hor.length; }
  const semAchar = resumos.filter(r => !r.militares);
  $('#hrResumo').innerHTML = !state.hor.length
    ? '<div class="vazio">Nenhuma escala ordinária ou diária enviada ainda. Clique em “＋ Adicionar escala ordinária / diária”.</div>'
    : (n ? `<div class="aviso" style="margin:0"><b>${n} conflito(s)</b> entre as escalas enviadas e as escalas de ISEO salvas (${hrResultado.militaresIseo} militares com ISEO foram procurados).</div>`
         : `<div class="peq" style="padding:8px 10px;background:#e6f6ea;border:1px solid #a9d9b6;border-radius:8px;color:#14532d">✔ Nenhum conflito encontrado nas ${state.hor.length} escala(s) enviada(s).</div>`)
      + (semAchar.length ? `<div class="aviso" style="margin:8px 0 0"><b>Atenção:</b> nenhum militar das escalas de ISEO foi encontrado em ${semAchar.map(r => '“' + esc(r.nome) + '”').join(', ')}. Pode ser que ninguém dessa escala tenha ISEO, ou que o programa ainda não reconheça o formato do arquivo.</div>` : '');
  $('#hrConf').innerHTML = n ? `<table class="hor"><thead><tr><th>Tipo</th><th>Militar</th><th>ISEO</th><th>Escala do dia</th><th>Trecho lido no arquivo</th></tr></thead><tbody>` + conflitos.map((c, i) => `<tr>
    <td><span class="tipo-c ${c.tipo}">${ROT_CONF[c.tipo]}</span>${c.de ? `<div class="peq">(${c.de === 'gse' ? 'GSE' : c.de === 'dispensa' ? 'dispensa' : 'ordinária'}, sem horário lido)</div>` : ''}</td>
    <td><b>${esc(c.posto)} ${esc(c.militar)}</b><div class="peq">RG ${esc(c.rg || '—')}</div></td>
    <td><b>${L.fmtDataBR(c.dataIseo)}</b> · ${esc(c.horarioIseo || 'sem horário')}<div class="peq">${esc(c.escalaIseo)}</div></td>
    <td>${esc(dataIsoBR(c.dataArq))}${c.horarioArq ? ' · ' + esc(c.horarioArq) : ''}<div class="peq">${esc(c.arquivo)}</div></td>
    <td class="trecho">${esc(c.trecho)}<div style="margin-top:6px"><button class="mini" data-hrver="${i}">🔍 Ver na escala</button></div></td></tr>`).join('') + '</tbody></table>' : '';
  $('#hrArqTit').textContent = `Arquivos enviados (${state.hor.length})`;
  $('#hrArquivos').innerHTML = state.hor.length ? `<table class="hor"><thead><tr><th>Arquivo</th><th>Enviado</th><th>Lido</th><th></th></tr></thead><tbody>` + state.hor.map(h => {
    const r = resumos.find(x => x.id === h.id) || {};
    return `<tr><td>${esc(h.nome)}</td><td>${h.enviadoEm ? esc(dataHoraBR(h.enviadoEm)) : ''}<div class="peq">${esc(h.enviadoPor || '')}</div></td>
      <td class="peq">${r.linhas || 0} linhas · ${(r.datas || []).length ? 'dia(s) ' + (r.datas || []).map(x => L.fmtDataBR(x)).join(', ') : 'data não lida'} · ${r.militares || 0} militar(es) com ISEO encontrado(s)</td>
      <td><button class="mini perigo" data-hrdel="${esc(h.id)}">🗑 Excluir</button></td></tr>`;
  }).join('') + '</tbody></table>' : '<div class="peq">Nenhum arquivo ainda.</div>';
}
async function enviarHorarios(files) {
  if (!state.admin || !files.length) return;
  const ok = [], falhas = [];
  for (const f of files) {
    try {
      const linhas = await lerArquivo(f);
      const texto = L.linhasParaTexto(linhas).slice(0, 150000);
      const antigo = state.hor.find(x => x.nome === f.name);
      if (antigo) { await store.deleteHor(antigo.id); state.hor = state.hor.filter(x => x.id !== antigo.id); }
      const h = { id: novoId(), nome: f.name, enviadoEm: new Date().toISOString(), enviadoPor: (aud.eu && (aud.eu.nome || aud.eu.email)) || '', texto };
      await store.saveHor(h); state.hor.unshift(h); ok.push(f.name);
    } catch (err) { falhas.push(`${f.name}: ${err.message}`); }
  }
  if (ok.length) auditar('Subiu escala para conferência de horários', ok.join(', '));
  renderHorarios();
  if (falhas.length) toast(falhas.join(' | '), 9000);
  else toast(hrResultado.conflitos.length ? `Lida. ${hrResultado.conflitos.length} conflito(s) no total — veja a tabela.` : 'Lida. Nenhum conflito encontrado.', 6000);
}
// Janela que mostra a escala enviada, com a linha do conflito em destaque.
function verNaEscala(c) {
  const arq = state.hor.find(h => h.id === c.arquivoId) || state.hor.find(h => h.nome === c.arquivo);
  const dlg = $('#dlgHrVer'); if (!dlg) return;
  const nomeTipo = { ordinaria: 'Escala ordinária', gse: 'GSE (extra)', dispensa: 'Dispensa', verificar: 'Verificar' }[c.tipo] || c.tipo;
  const dI = L.fmtDataBR(c.dataIseo), hI = c.horarioIseo || 'sem horário';
  const dA = dataIsoBR(c.dataArq);
  const porque = c.tipo === 'dispensa' ? `Ele aparece como <b>dispensado</b> (${esc(dA)}) e tem ISEO em <b>${dI}</b>, das <b>${esc(hI)}</b>.`
    : c.tipo === 'verificar' ? `Ele está na escala do dia <b>${esc(dA)}</b>, mas o programa <b>não conseguiu ler o horário</b>. Confira na linha amarela abaixo.`
    : `Na <b>${nomeTipo.toLowerCase()}</b> ele está <b>${esc(dA)}</b>${c.horarioArq ? ', das <b>' + esc(c.horarioArq) + '</b>' : ''}, e o ISEO é em <b>${dI}</b>, das <b>${esc(hI)}</b>. Os horários se sobrepõem.`;
  $('#hrvTit').textContent = `${c.posto} ${c.militar}`;
  $('#hrvSub').innerHTML = `<span class="tipo-c ${c.tipo}">${nomeTipo}</span> &nbsp;Arquivo: ${esc(c.arquivo)}`;
  $('#hrvInfo').innerHTML = `<div class="hrv-porque">${porque}</div>
    <div><b>ISEO</b><br>${dI} · ${esc(hI)}<br><span class="peq">${esc(c.escalaIseo)}</span></div>
    <div><b>${nomeTipo}</b><br>${esc(dA)}${c.horarioArq ? ' · ' + esc(c.horarioArq) : ''}<br><span class="peq">RG ${esc(c.rg || '—')}</span></div>`;
  const box = $('#hrvLinhas'), btn = $('#hrvTudo');
  if (!arq || !arq.texto) { box.innerHTML = '<div class="vazio" style="padding:12px">O texto deste arquivo não está mais guardado.</div>'; btn.style.display = 'none'; dlg.showModal(); return; }
  btn.style.display = '';
  const semAc = x => String(x).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  const rgD = String(c.rg || '').replace(/\D/g, ''), nomeN = semAc(c.militar);
  const ehDele = cel => {
    const dig = String(cel).replace(/(\d)[.\-](?=\d)/g, '$1').match(/\d{4,9}/g) || [];
    if (rgD.length >= 4 && dig.includes(rgD)) return true;
    const n = semAc(cel);
    return n.length >= 4 && /[A-Z]/.test(n) && (' ' + nomeN + ' ').includes(' ' + n + ' ');
  };
  const linhas = L.textoParaLinhas(arq.texto).map(cel => cel.map(x => String(x).trim()).filter(Boolean));
  const ctx = new Set([c.lData, c.lSecao, c.lHor].filter(i => i >= 0 && i !== c.linha));
  const L1 = i => {
    const cels = linhas[i] || [], hit = i === c.linha;
    const h = cels.map(x => `<span class="c${hit && ehDele(x) ? ' ele' : ''}">${esc(x)}</span>`).join('');
    return `<div class="l${hit ? ' hit' : ctx.has(i) ? ' ctx' : ''}" data-i="${i}"><span class="n">${i + 1}</span><span class="t">${h || '&nbsp;'}</span></div>`;
  };
  let inteiro = false;
  const desenhar = () => {
    let h = '';
    if (inteiro) { for (let i = 0; i < Math.min(linhas.length, 4000); i++) h += L1(i); }
    else {
      const mostrar = new Set([...ctx]);
      for (let i = Math.max(0, c.linha - 3); i <= Math.min(linhas.length - 1, c.linha + 3); i++) mostrar.add(i);
      let ant = -2;
      for (const i of [...mostrar].sort((a, b) => a - b)) { if (ant >= 0 && i > ant + 1) h += `<div class="gap">⋯ ${i - ant - 1} linha(s) omitida(s) ⋯</div>`; h += L1(i); ant = i; }
    }
    box.innerHTML = h; btn.textContent = inteiro ? 'Mostrar só o trecho' : 'Mostrar o arquivo inteiro';
    const alvo = box.querySelector('.hit'); if (alvo && inteiro) alvo.scrollIntoView({ block: 'center' });
  };
  btn.onclick = () => { inteiro = !inteiro; desenhar(); };
  $('#hrvFechar').onclick = () => dlg.close();
  desenhar(); dlg.showModal();
}
function ligarHorarios() {
  if (!$('#cardHorarios')) return;
  $('#hrConf').addEventListener('click', ev => { const b = ev.target.closest('[data-hrver]'); if (b) { const c = hrResultado.conflitos[+b.dataset.hrver]; if (c) verNaEscala(c); } });
  $('#hrAdd').onclick = () => $('#hrArq').click();
  $('#hrArq').onchange = async ev => { const fs = [...ev.target.files]; ev.target.value = ''; await enviarHorarios(fs); };
  $('#hrRefazer').onclick = () => { renderHorarios(); toast('Conferido de novo com as escalas de ISEO salvas.'); };
  $('#hrPdf').onclick = baixarPdfConflitos;
  $('#hrLimpar').onclick = async () => {
    if (!state.hor.length) { toast('Não há escalas enviadas para limpar.'); return; }
    if (!(await confirmar(`Apagar <b>todas as ${state.hor.length} escala(s)</b> enviadas na conferência de horários?<br><span class="peq">As escalas de ISEO não são mexidas. Os conflitos somem junto.</span>`, 'Limpar tudo'))) return;
    const nomes = state.hor.map(h => h.nome);
    for (const h of [...state.hor]) { try { await store.deleteHor(h.id); } catch (e) { toast('Não consegui apagar “' + h.nome + '”: ' + e.message, 7000); return; } }
    state.hor = []; auditar('Limpou as escalas da conferência de horários', nomes.join(', ')); renderHorarios(); toast('Escalas enviadas apagadas.');
  };
  $('#hrArquivos').addEventListener('click', async ev => {
    const id = ev.target.dataset.hrdel; if (!id) return;
    const h = state.hor.find(x => x.id === id); if (!h) return;
    if (!(await confirmar(`Excluir o arquivo “${esc(h.nome)}” da conferência de horários?`, 'Excluir'))) return;
    await store.deleteHor(id); state.hor = state.hor.filter(x => x.id !== id);
    auditar('Excluiu escala da conferência de horários', h.nome); renderHorarios();
  });
}
async function baixarPdfConflitos() {
  const { conflitos } = hrResultado;
  if (!conflitos.length) { toast('Não há conflitos para baixar.'); return; }
  try {
    toast('Gerando o PDF…', 2500);
    const J = await garantirJsPdf();
    const { BRASAO_PM } = await import('./brasoes.js');
    const doc = new J({ unit: 'mm', format: 'a4', orientation: 'landscape' });
    const larg = doc.internal.pageSize.getWidth(), alt = doc.internal.pageSize.getHeight();
    try { doc.addImage('data:image/png;base64,' + BRASAO_PM.b64, 'PNG', 14, 9, 18, 18 * BRASAO_PM.h / BRASAO_PM.w); } catch (e) { /* sem brasão */ }
    doc.setTextColor(18, 32, 59);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(11.5); doc.text(txtPdf('POLÍCIA MILITAR DO ESPÍRITO SANTO'), 36, 14);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); doc.text(txtPdf('8º Batalhão - 1ª Companhia'), 36, 19.5);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(14); doc.text(txtPdf('CONFERÊNCIA DE HORÁRIOS - CONCOMITÂNCIA COM ISEO'), 36, 27);
    doc.setDrawColor(190, 200, 215); doc.setLineWidth(0.4); doc.line(14, 31, larg - 14, 31);
    doc.autoTable({
      startY: 35, margin: { left: 14, right: 14, bottom: 16 }, theme: 'grid',
      head: [['Tipo', 'Militar', 'RG', 'ISEO (data e horário)', 'Escala de ISEO', 'Escala do dia (arquivo)', 'Data / horário na escala']],
      body: conflitos.map(c => [ROT_CONF[c.tipo] + (c.de ? ' (' + (c.de === 'gse' ? 'GSE' : c.de === 'dispensa' ? 'dispensa' : 'ordinária') + ')' : ''), txtPdf(`${c.posto} ${c.militar}`), txtPdf(c.rg || ''), `${L.fmtDataBR(c.dataIseo)}  ${txtPdf(c.horarioIseo || 'sem horário')}`, txtPdf(c.escalaIseo), txtPdf(c.arquivo), txtPdf(dataIsoBR(c.dataArq) + (c.horarioArq ? '  ' + c.horarioArq : ''))]),
      styles: { font: 'helvetica', fontSize: 8.5, cellPadding: 1.6, lineColor: [215, 222, 233], lineWidth: 0.2, textColor: [30, 40, 60] },
      headStyles: { fillColor: [31, 56, 100], textColor: 255, fontStyle: 'bold' }, alternateRowStyles: { fillColor: [246, 249, 253] },
    });
    const n = doc.getNumberOfPages(), agora = new Date().toLocaleString('pt-BR');
    for (let p = 1; p <= n; p++) {
      doc.setPage(p); doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(140, 150, 168);
      doc.setDrawColor(215, 222, 233); doc.setLineWidth(0.3); doc.line(14, alt - 12, larg - 14, alt - 12);
      doc.text(txtPdf('GESTÃO ISEO · gerado em ' + agora + ` · ${conflitos.length} conflito(s)`), 14, alt - 7.5);
      doc.text(`Página ${p} de ${n}`, larg - 14, alt - 7.5, { align: 'right' });
    }
    const d = new Date(), pd = x => String(x).padStart(2, '0');
    await salvarArquivo(doc.output('arraybuffer'), `Conferência de horários - ${pd(d.getDate())}-${pd(d.getMonth() + 1)}-${d.getFullYear()}.pdf`, 'application/pdf');
  } catch (err) { toast('Não consegui gerar o PDF: ' + err.message, 9000); }
}

async function baixarPlanilha() {
  const res = resultado();
  if (!res.secoes.length) { toast('Não há militares para baixar com esse filtro.'); return; }
  if (!res.temTabela && !(await confirmar('A <b>tabela de antiguidade</b> não está carregada, então as colunas <b>NF</b> (e a ordem por antiguidade) ficarão em branco na planilha.<br><br>Baixar mesmo assim?', 'Baixar assim mesmo'))) return;
  // as cotas têm de ser do MESMO mês dos nomes: um mês só no relatório → cotas desse mês; vários meses → cotas do mês escolhido na tela
  const meses = [...new Set(res.secoes.flatMap(sec => sec.linhas.map(l => l.data.slice(0, 7))))].sort();
  const mesRel = meses.length === 1 ? meses[0] : mesCotas();
  if (meses.length > 1) toast(`O relatório tem nomes de ${meses.length} meses; o resumo das cotas é de ${rotuloMes(mesRel)}.`);
  const buf = await gerarPlanilha(ExcelJS, res, state.filtro, cotasMes(mesRel).length ? L.calcularCotas(state.escalas, cotasMes(mesRel), state.taxas, mesRel) : null, mapaAtual(res), { ci: $('#fCi').value });
  const nome = `relatorio_iseo_${meses.length === 1 ? meses[0] : 'varios_meses'}.xlsx`;
  await salvarArquivo(buf, nome);
}

// ---------- gerenciar cotas ----------
let cotasEdit = [], cotasMesEdit = '';
const cotaVisivel = c => (c._ativa && !c._rem) || c._trazer || c._novo;
function renderCotasForm() {
  const vis = cotasEdit.map((c, i) => ({ c, i })).filter(x => cotaVisivel(x.c));
  const fora = cotasEdit.map((c, i) => ({ c, i })).filter(x => !cotaVisivel(x.c));
  $('#cotasForm').innerHTML = `<div class="aviso" style="margin:0 0 8px">Você está mexendo nas cotas de <b>${esc(rotuloMes(cotasMesEdit))}</b>. Apagar ou criar cota aqui vale <b>só para este mês</b>; os outros meses não mudam. (O <b>nome</b> também vale só para este mês: dá para a mesma cota ter nomes diferentes em meses diferentes. Palavras-chave e horas valem para todos os meses.) <b>✂ Separar</b> tira este mês da cota e cria uma cota nova só dele, levando as escalas e o VRTE deste mês (o nome que estiver escrito vira o da cota nova).</div>` +
    `<table><thead><tr><th>Nome da cota</th><th>Palavras-chave</th><th>Horas</th><th></th></tr></thead><tbody>` +
    vis.map(({ c, i }) => `<tr><td><input type="text" data-i="${i}" data-k="nome" value="${esc(c.nome)}"></td>
    <td><input type="text" data-i="${i}" data-k="palavras" value="${esc(c.palavras || '')}" placeholder="ex.: FORÇA E PRESENÇA"></td>
    <td><select data-i="${i}" data-k="horas"><option value="">qualquer</option>${[6, 8, 12].map(h => `<option value="${h}" ${+c.horas === h ? 'selected' : ''}>${h}h</option>`).join('')}</select></td>
    <td style="white-space:nowrap">${c._novo ? '' : `<button class="mini${c._sep ? ' prim' : ''}" data-sepcota="${i}" title="Tira ${esc(rotuloMes(cotasMesEdit))} desta cota e cria uma cota própria só deste mês, com as escalas e o VRTE dele">${c._sep ? '✔ vai separar' : '✂ Separar'}</button> `}<button class="mini perigo" data-delcota="${i}" title="Apagar esta cota só em ${esc(rotuloMes(cotasMesEdit))}">✕</button></td></tr>`).join('') +
    (vis.length ? '' : `<tr><td colspan="4" class="vazio">Nenhuma cota neste mês. Clique em “＋ Nova cota”${fora.length ? ' ou traga uma que já existe' : ''}.</td></tr>`) + '</tbody></table>' +
    (fora.length ? `<div class="barra" style="margin-top:8px"><span class="peq">Cotas que não estão neste mês:</span> <select id="cotaTrazerSel">${fora.map(({ c, i }) => `<option value="${i}">${esc(c.nome)}${c.horas ? ` (${c.horas}h)` : ''}</option>`).join('')}</select> <button class="mini" id="cotaTrazer">Trazer para ${esc(rotuloMes(cotasMesEdit))}</button></div>` : '');
}

// =====================================================================
// EVENTOS
// =====================================================================
function ligarEventos() {
  $('#btnAdd').onclick = () => $('#fileEscala').click();

  // arrastar e soltar escalas (na área do cartão 1 ou sobre o botão)
  const card = $('#cardEscalas');
  let dentro = 0;
  const temArquivo = e => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
  card.addEventListener('dragenter', e => { if (temArquivo(e)) { e.preventDefault(); dentro++; card.classList.add('arrastando'); } });
  card.addEventListener('dragover', e => { if (temArquivo(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
  card.addEventListener('dragleave', e => { if (temArquivo(e) && --dentro <= 0) { dentro = 0; card.classList.remove('arrastando'); } });
  card.addEventListener('drop', async e => {
    if (!temArquivo(e)) return;
    e.preventDefault(); dentro = 0; card.classList.remove('arrastando');
    const copia = [...e.dataTransfer.files].find(f => /\.json$/i.test(f.name));
    if (copia) { await restaurarArquivoFn(copia); return; }
    const ok = [...e.dataTransfer.files].filter(f => /\.(pdf|docx|xlsx|xls|csv)$/i.test(f.name));
    const ignorados = e.dataTransfer.files.length - ok.length;
    if (ignorados) toast(`${ignorados} arquivo(s) ignorado(s): use PDF, Word ou Excel.`, 6000);
    if (ok.length) await adicionarEscalas(ok);
  });
  // soltar fora da área não deve abrir o arquivo no navegador
  window.addEventListener('dragover', e => { if (temArquivo(e)) e.preventDefault(); });
  window.addEventListener('drop', e => { if (temArquivo(e)) e.preventDefault(); });
  $('#fileEscala').onchange = async e => { const f = [...e.target.files]; e.target.value = ''; if (f.length) await adicionarEscalas(f); };
  // ---- editar a tabela de antiguidade à mão (adicionar / corrigir / mover / tirar militares) ----
  let antEdit = [];
  const antLinhas = () => {
    const q = L.norm($('#antEdBusca').value || ''), qd = ($('#antEdBusca').value || '').replace(/\D/g, '');
    const vis = antEdit.map((m, i) => ({ m, i })).filter(({ m }) => !q || L.norm(`${m.posto} ${m.nome}`).includes(q) || (qd && (String(m.rg || '').includes(qd) || String(m.nf || '').includes(qd))));
    $('#antEdCont').textContent = `${vis.length} de ${antEdit.length} militares`;
    $('#antEdLista').innerHTML = `<table><thead><tr><th>Ant.</th><th>Posto/grad.</th><th>Nome</th><th>RG</th><th>NF</th><th></th></tr></thead><tbody>` +
      vis.map(({ m, i }) => `<tr${m._novo ? ' style="background:#fff8d6"' : ''}><td>${i + 1}</td>
        <td><input type="text" size="12" data-ai="${i}" data-ak="posto" value="${esc(m.posto || '')}"></td>
        <td><input type="text" size="34" data-ai="${i}" data-ak="nome" value="${esc(m.nome || '')}"></td>
        <td><input type="text" size="9" data-ai="${i}" data-ak="rg" value="${esc(m.rg || '')}"></td>
        <td><input type="text" size="9" data-ai="${i}" data-ak="nf" value="${esc(m.nf || '')}"></td>
        <td style="white-space:nowrap"><button class="mini" data-amv="${i}:-1" title="Subir (mais antigo)">↑</button> <button class="mini" data-amv="${i}:1" title="Descer">↓</button> <button class="mini perigo" data-adel="${i}" title="Tirar da tabela">✕</button></td></tr>`).join('') +
      (vis.length ? '' : '<tr><td colspan="6" class="vazio">Nenhum militar encontrado.</td></tr>') + '</tbody></table>';
  };
  const antListas = () => {
    $('#antPostos').innerHTML = [...new Set(antEdit.map(m => m.posto).filter(Boolean))].map(x => `<option value="${esc(x)}">`).join('');
    $('#antNomes').innerHTML = antEdit.map(m => `<option value="${esc(m.nome)}">`).join('');
  };
  const abrirAntigEd = () => {
    antEdit = JSON.parse(JSON.stringify((state.antig && state.antig.lista) || []));
    $('#antEdInfo').textContent = antEdit.length ? `Tabela atual: ${antEdit.length} militares${state.antig.arquivo ? ' (' + state.antig.arquivo + ')' : ''}. As mudanças só valem depois de “Salvar tabela”.` : 'Nenhuma tabela carregada: você pode montar uma à mão adicionando os militares (ou usar “📋 Tabela de antiguidade” para subir a planilha).';
    ['Posto', 'Nome', 'Rg', 'Nf', 'Apos'].forEach(k => { $('#antAdd' + k).value = ''; });
    $('#antEdBusca').value = ''; antListas(); antLinhas(); $('#dlgAntigEd').showModal();
  };
  $('#btnAntigEd').onclick = abrirAntigEd;
  $('#btnAntigBaixar').onclick = async () => {
    const lista = (state.antig && state.antig.lista) || [];
    if (!lista.length) { toast('Ainda não há tabela de antiguidade para baixar. Carregue a planilha ou use “Editar efetivo”.', 6000); return; }
    try {
      const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet('Antiguidade');
      ws.columns = [{ header: 'ANT', key: 'ant', width: 7 }, { header: 'POSTO/GRAD.', key: 'posto', width: 16 }, { header: 'NOME', key: 'nome', width: 46 }, { header: 'RG', key: 'rg', width: 12 }, { header: 'NF', key: 'nf', width: 12 }];
      lista.forEach((m, i) => ws.addRow({ ant: i + 1, posto: m.posto || '', nome: m.nome || '', rg: m.rg || '', nf: m.nf || '' }));
      const cab = ws.getRow(1); cab.font = { bold: true, color: { argb: 'FFFFFFFF' } }; cab.alignment = { horizontal: 'center' };
      cab.eachCell(c => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F3864' } }; });
      ws.views = [{ state: 'frozen', ySplit: 1 }];
      ws.eachRow(r => r.eachCell(c => { c.border = { top: { style: 'thin', color: { argb: 'FFD7DEE9' } }, bottom: { style: 'thin', color: { argb: 'FFD7DEE9' } }, left: { style: 'thin', color: { argb: 'FFD7DEE9' } }, right: { style: 'thin', color: { argb: 'FFD7DEE9' } } }; }));
      ['ant', 'rg', 'nf'].forEach(k => { ws.getColumn(k).alignment = { horizontal: 'center' }; });
      const d = new Date(), pad = n => String(n).padStart(2, '0');
      await salvarArquivo(await wb.xlsx.writeBuffer(), `Tabela de antiguidade - ${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()}.xlsx`);
    } catch (err) { toast('Não consegui gerar a planilha: ' + err.message, 8000); }
  };
  $('#antEdBusca').addEventListener('input', antLinhas);
  $('#antEdCancelar').onclick = () => $('#dlgAntigEd').close();
  $('#antEdLista').addEventListener('change', e => {
    const i = e.target.dataset.ai; if (i === undefined) return;
    const k = e.target.dataset.ak; let v = e.target.value.trim();
    if (k === 'nome') v = v.toUpperCase(); else if (k === 'rg' || k === 'nf') v = v.replace(/\D/g, ''); else if (k === 'posto') v = L.fmtPosto(v) || v;
    antEdit[i][k] = v; e.target.value = v;
  });
  $('#antEdLista').addEventListener('click', e => {
    const t = e.target.closest('button'); if (!t) return;
    if (t.dataset.adel !== undefined) {
      const i = +t.dataset.adel; // só vale depois de “Salvar tabela” (dá para cancelar)
      antEdit.splice(i, 1); antListas(); antLinhas();
    } else if (t.dataset.amv) {
      const [i, d] = t.dataset.amv.split(':').map(Number), j = i + d;
      if (j < 0 || j >= antEdit.length) return;
      [antEdit[i], antEdit[j]] = [antEdit[j], antEdit[i]]; antLinhas();
    }
  });
  $('#antAddBtn').onclick = () => {
    const nome = $('#antAddNome').value.trim().toUpperCase(), rg = $('#antAddRg').value.replace(/\D/g, ''), nf = $('#antAddNf').value.replace(/\D/g, '');
    let posto = $('#antAddPosto').value.trim(); posto = posto ? (L.fmtPosto(posto) || posto) : '';
    if (!nome) { toast('Digite o nome do militar.'); return; }
    const dup = antEdit.find(m => (rg && String(m.rg || '') === rg) || (nf && String(m.nf || '') === nf) || L.norm(m.nome) === L.norm(nome));
    if (dup) { toast(`Esse militar já está na tabela (${dup.posto} ${dup.nome}). Pesquise o nome na lista para corrigir.`, 7000); $('#antEdBusca').value = dup.nome; antLinhas(); return; }
    const apos = $('#antAddApos').value.trim();
    let pos = antEdit.length;
    if (apos) {
      const k = antEdit.findIndex(m => L.norm(m.nome) === L.norm(apos));
      if (k < 0) { toast('Não achei esse militar em “logo depois de”. Escolha um nome da lista que aparece ao digitar.', 7000); return; }
      pos = k + 1;
    }
    antEdit.splice(pos, 0, { posto, nome, guerra: '', rg, nf, ant: NaN, _novo: true });
    ['Posto', 'Nome', 'Rg', 'Nf', 'Apos'].forEach(k => { $('#antAdd' + k).value = ''; });
    antListas(); $('#antEdBusca').value = nome; antLinhas(); toast(`${nome} adicionado na posição ${pos + 1}. Clique em “Salvar tabela” para valer.`, 5000);
    $('#antAddNome').focus();
  };
  $('#antEdSalvar').onclick = async () => {
    const lista = antEdit.filter(m => String(m.nome || '').trim()).map((m, i) => { const { _novo, ...r } = m; return { ...r, ant: i + 1 }; });
    const antes = (state.antig && state.antig.lista) || [];
    const mudou = JSON.stringify(antes.map(m => [m.posto, m.nome, m.rg, m.nf])) !== JSON.stringify(lista.map(m => [m.posto, m.nome, m.rg, m.nf]));
    if (!mudou) { $('#dlgAntigEd').close(); toast('Nenhuma mudança na tabela.'); return; }
    state.antig = { ...(state.antig || {}), lista, arquivo: (state.antig && state.antig.arquivo) || 'tabela feita à mão', editadaEm: new Date().toISOString() };
    await store.saveAntig(state.antig);
    $('#dlgAntigEd').close(); renderTudo();
    toast(`Tabela salva: ${lista.length} militares. O relatório já foi refeito com ela.`, 6000);
  };
  $('#btnAntig').onclick = () => $('#fileAntig').click();
  $('#resumo').addEventListener('click', e => { if (e.target.id === 'btnAntig2') $('#fileAntig').click(); });
  $('#fileAntig').onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (f) await carregarAntiguidade(f); };
  $('#btnExcluir').onclick = excluirSelecionadas;
  $('#btnIdCotas').onclick = async () => { const n = await identificarCotas(); renderTudo(); toast(n ? `${n} escala(s) ligada(s) à cota.` : 'Todas as escalas que têm operação identificada já estão com cota.'); };
  $('#btnAtualizar').onclick = atualizar;
  $('#btnRepet').onclick = verificarRepetidas;
  // ---- restaurar uma cópia baixada (substitui tudo o que está salvo) ----
  async function restaurarArquivo(f) {
    toast('Lendo a cópia…', 2500);
    let d;
    try { d = JSON.parse(await f.text()); } catch (e) { toast('Esse arquivo não é uma cópia válida do programa.', 7000); return; }
    if (!d || !Array.isArray(d.cotas) || !Array.isArray(d.escalas)) { toast('Esse arquivo não parece uma cópia dos dados do programa.', 7000); return; }
    if (!d.escalas.length && !d.cotas.length) { await confirmar('Essa cópia está <b>vazia</b> (0 escalas e 0 cotas), então não há nada para restaurar.<br><br>Ela provavelmente foi baixada no computador novo, que ainda estava sem dados. A cópia certa precisa ser baixada <b>no computador onde você lançou as escalas</b> (botão “💾 Baixar cópia dos dados”).', 'Entendi'); return; }
    const quando = d.geradoEm ? new Date(d.geradoEm).toLocaleString('pt-BR') : 'data desconhecida';
    const ok = await confirmar(`Restaurar a cópia de <b>${esc(quando)}</b>?<br>Ela tem <b>${d.escalas.length} escalas</b> e <b>${d.cotas.length} cotas</b>.<br><br><b>Tudo o que está salvo agora (${state.escalas.length} escalas e ${state.cotas.length} cotas) será substituído.</b> Antes disso, baixe uma cópia dos dados atuais se quiser guardá-los.`, 'Restaurar');
    if (!ok) return;
    try {
      registrarGravacao('restauração de cópia');
      auditar('Restaurou cópia dos dados', `${d.escalas.length} escalas e ${d.cotas.length} cotas (arquivo ${f.name})`);
      await store.deleteEscalas(state.escalas.map(e => e.id));
      for (const e of d.escalas) await store.saveEscala(e);
      await store.saveCotas(d.cotas);
      if (d.taxas) await store.saveTaxas(d.taxas);
      if (d.antig && d.antig.lista) await store.saveAntig(d.antig);
      if (d.feriados) await store.saveFeriados(d.feriados);
      if (d.prog) await store.saveProg(d.prog);
      await carregar(); renderTudo();
      toast(`Cópia restaurada: ${state.escalas.length} escalas e ${state.cotas.length} cotas.`, 6000);
    } catch (e) { toast('Não consegui restaurar: ' + e.message, 9000); }
  }
  restaurarArquivoFn = restaurarArquivo;
  $('#arqRestaurar').onchange = async ev => { const f = ev.target.files && ev.target.files[0]; ev.target.value = ''; if (f) await restaurarArquivo(f); };
  $('#btnCopia').onclick = async () => {
    if (!state.escalas.length && !state.cotas.length) { toast('Este computador/navegador está sem dados (0 escalas, 0 cotas). A cópia sairia vazia: baixe a cópia no computador onde você lançou as escalas.', 9000); return; }
    const dados = { versao: 2, geradoEm: new Date().toISOString(), taxas: state.taxas, cotas: state.cotas, escalas: state.escalas.map(e => ({ ...e, texto: undefined })), antig: state.antig || null, feriados: state.feriados || {}, prog: state.prog || {} };
    await salvarArquivo(JSON.stringify(dados), `copia_dados_iseo_${new Date().toISOString().slice(0, 10)}.json`, 'application/json');
    toast(`Cópia gerada: ${state.escalas.length} escalas, ${state.cotas.length} cotas${state.antig && state.antig.lista ? ` e a tabela de antiguidade (${state.antig.lista.length} militares)` : ''}.`, 6000);
  };

  $('#tabelaControle').addEventListener('change', async e => {
    const k = e.target.dataset.ctl; if (!k) return;
    const [id, data] = k.split('|'), esc1 = state.escalas.find(x => x.id === id), f = e.target.dataset.f, gk = e.target.dataset.gu;
    esc1.controle = esc1.controle || {};
    const val = f === 'edocs' ? e.target.value.trim().toUpperCase() : e.target.value.trim();
    if (gk) { const at = esc1.controle[data] || {}; esc1.controle[data] = { ...at, gu: { ...(at.gu || {}), [gk]: { ...((at.gu || {})[gk] || {}), edocs: val } } }; }
    else esc1.controle[data] = { ...(esc1.controle[data] || {}), [f]: val };
    await store.saveEscala(esc1); renderControle();
  });
  // ---- militar mais antigo de cada escala, por data ----
  let antigosAtual = [];
  const abrirAntigos = () => {
    const de = $('#antDe').value, ate = $('#antAte').value || de;
    if (!de) { toast('Escolha a data (ou o período) das escalas.'); return; }
    antigosAtual = L.maisAntigosPorEscala(state.escalas, state.antig, { de, ate: ate < de ? de : ate, hoje: state.ctl.hoje || hojeISO() }, state.cotas);
    const soDev = $('#antSoDev').checked;
    if (soDev) antigosAtual = antigosAtual.filter(l => l.devendo);
    const periodo = de === ate || !ate ? L.fmtDataBR(de) : `${L.fmtDataBR(de)} a ${L.fmtDataBR(ate)}`;
    $('#antTitulo').textContent = `Militar mais antigo de cada escala${$('#antSoDev').checked ? ' (devendo E-DOCS)' : ''} — ${periodo}`;
    const temTab = !!(state.antig && state.antig.lista && state.antig.lista.length);
    const emp = antigosAtual.filter(l => l.antigo.empate).length, fora = antigosAtual.filter(l => l.antigo.naTabela === false).length;
    $('#antCorpo').innerHTML = !antigosAtual.length ? `<div class="aviso">${soDev ? 'Ninguém está devendo E-DOCS nesta data (ou não há escala nela). Desmarque "só quem está devendo" para ver todas.' : 'Nenhuma escala com militares nesta data.'}</div>` :
      (!temTab ? '<div class="aviso" style="margin:0 0 8px"><b>A tabela de antiguidade não está carregada.</b> A escolha usa só o posto/graduação; em caso de mesmo posto aparece o aviso de empate. Carregue a tabela (botão "📋 Tabela de antiguidade") para ficar exato.</div>' : '') +
      (emp ? `<div class="peq" style="margin:0 0 6px">🟡 ${emp} equipe(s) com empate de posto — confira o nome.</div>` : '') +
      (fora ? `<div class="peq" style="margin:0 0 6px">🟡 ${fora} equipe(s) com militar que não está na tabela de antiguidade.</div>` : '') +
      `<table><thead><tr><th>Data</th><th>Horário</th><th>Escala</th><th>Posto</th><th>Mais antigo</th><th>RG</th><th>NF</th><th>Mil.</th><th>Relatório</th></tr></thead><tbody>` +
      antigosAtual.map(l => `<tr><td>${esc(L.fmtDataBR(l.data))}</td><td>${esc(l.horario)}</td><td class="esq">${esc(l.nome)}</td><td>${esc(l.antigo.posto)}</td><td class="esq"><b>${esc(l.antigo.nome)}</b>${l.antigo.empate ? ' <span class="peq" title="' + esc(l.antigo.nomeEmpate) + '">🟡 empate</span>' : ''}${l.gus.length ? '<div class="peq">' + l.gus.map(g => `Gu ${g.n}: ${esc(g.posto)} ${esc(g.nome)}`).join(' · ') + '</div>' : ''}</td><td>${esc(l.antigo.rg)}</td><td>${esc(l.antigo.nf)}</td><td>${l.total}</td><td>${l.enviado ? '✔ entregue' : l.devendo ? '<b class="erro">⚠ devendo</b>' : '⏳ a vencer'}</td></tr>`).join('') + '</tbody></table>';
    $('#antBaixar').disabled = !antigosAtual.length;
    $('#dlgAntigos').showModal();
  };
  $('#btnAntigos').onclick = abrirAntigos;
  $('#antFechar').onclick = () => $('#dlgAntigos').close();
  $('#antBaixar').onclick = async () => {
    if (!antigosAtual.length) return;
    const de = $('#antDe').value, ate = $('#antAte').value || de;
    const buf = await gerarMaisAntigos(ExcelJS, antigosAtual);
    await salvarArquivo(buf, `MAIS_ANTIGOS${$('#antSoDev').checked ? '_DEVENDO' : ''}_${de}${ate && ate !== de ? '_a_' + ate : ''}.xlsx`);
  };
  $('#btnBaixarCtl').onclick = async () => {
    const grupos = L.montarControle(state.escalas, state.filtro.mes, state.filtro.mes ? cotasMes(state.filtro.mes) : state.cotas);
    if (!grupos.length) { toast('Não há equipes neste mês.'); return; }
    const buf = await gerarControle(ExcelJS, grupos);
    await salvarArquivo(buf, `CONFERENCIA_RELATORIO_ISEO_${state.filtro.mes || 'todos_os_meses'}.xlsx`);
  };
  try { $('#fCi').value = localStorage.getItem('iseo:ci') || ''; } catch (e) { /* ok */ }
  $('#fCi').addEventListener('input', e => { try { localStorage.setItem('iseo:ci', e.target.value); } catch (er) { /* ok */ } });
  $('#btnBaixar').onclick = baixarPlanilha;

  $('#btnLista').addEventListener('click', () => { listaEscAberta = !listaEscAberta; ajustarListaEsc(); });
  $('#listaEscalas').addEventListener('change', e => {
    if (e.target.id === 'juntarRep') { try { localStorage.setItem('iseo:juntarRep', e.target.checked ? '1' : '0'); } catch (er) { /* ok */ } renderEscalas(); return; }
    if (e.target.id === 'ordemEsc') { state.ordemEsc = e.target.value; try { localStorage.setItem('iseo:ordemEsc', e.target.value); } catch (er) { /* ok */ } renderEscalas(); return; }
    if (e.target.id === 'selPorCota') {
      const v = e.target.value; if (v === '__') return;
      const ids = escalasDoMes().filter(x => (nomeCota(x.cotaId) ? x.cotaId : '') === v).map(x => x.id);
      state.cotasTopo = (state.cotasTopo || []).filter(k => k !== v);
      if (ids.every(i => state.sel.has(i))) ids.forEach(i => state.sel.delete(i));
      else { ids.forEach(i => state.sel.add(i)); state.cotasTopo.unshift(v); }
      renderEscalas(); return;
    }
    if (e.target.id === 'selTodas') { state.sel = e.target.checked ? new Set(escalasDoMes().map(x => x.id)) : new Set(); if (!e.target.checked) state.cotasTopo = []; renderEscalas(); }
    else if (e.target.classList.contains('selEsc')) { e.target.checked ? state.sel.add(e.target.dataset.id) : state.sel.delete(e.target.dataset.id); renderEscalas(); }
  });
  $('#listaEscalas').addEventListener('click', e => {
    if (e.target.id === 'marcarCopias') { (window.__copiasRep || []).forEach(id => state.sel.add(id)); renderEscalas(); toast(`${(window.__copiasRep || []).length} cópia(s) marcada(s). Confira e use “Excluir selecionadas” (a 1ª de cada grupo fica).`, 7000); return; }
    if (e.target.dataset.compesc) {
      const esc1 = state.escalas.find(x => x.id === e.target.dataset.compesc); if (!esc1) return;
      const lista = escalasDoMes();
      compararDialogo({ ...esc1, similares: L.acharSemelhantes(esc1, lista).map(r => ({ ...r, onde: 'programa', nome: r.outra.nome, ref: r.outra })) }); return;
    }
  });
  $('#listaEscalas').addEventListener('click', e => { if (e.target.id === 'selLimpar') { state.sel.clear(); state.cotasTopo = []; renderEscalas(); } else if (e.target.dataset.editar) editarEscala(e.target.dataset.editar); else if (e.target.dataset.pdf) baixarPdfEscalas([e.target.dataset.pdf]); else if (e.target.id === 'selPdf') baixarPdfEscalas(lista_ids_marcadas()); else if (e.target.dataset.realoc) realocarCota([e.target.dataset.realoc]); });
  $('#buscaRel').addEventListener('input', e => { state.buscaRel = e.target.value; renderTabelas(); });
  $('#buscaRel').addEventListener('keydown', e => { if (e.key === 'Escape') { e.target.value = ''; state.buscaRel = ''; renderTabelas(); } });
  $('#buscaRelLimpar').addEventListener('click', () => { $('#buscaRel').value = ''; state.buscaRel = ''; renderTabelas(); $('#buscaRel').focus(); });
  $('#buscaCtl').addEventListener('input', e => { state.buscaCtl = e.target.value; renderControle(); });
  $('#buscaCtl').addEventListener('keydown', e => { if (e.key === 'Escape') { e.target.value = ''; state.buscaCtl = ''; renderControle(); } });
  $('#ctlSit').addEventListener('change', e => { state.ctl.sit = e.target.value; renderControle(); });
  $('#ctlDe').addEventListener('change', e => { state.ctl.de = e.target.value; renderControle(); });
  $('#ctlAte').addEventListener('change', e => { state.ctl.ate = e.target.value; renderControle(); });
  $('#ctlHoje').addEventListener('change', e => { state.ctl.hoje = e.target.value; renderControle(); });
  $('#ctlLimpar').addEventListener('click', () => { state.ctl = { sit: '', de: '', ate: '', hoje: '' }; $('#ctlSit').value = ''; $('#ctlDe').value = ''; $('#ctlAte').value = ''; $('#ctlHoje').value = hojeISO(); renderControle(); });
  $('#buscaCtlLimpar').addEventListener('click', () => { $('#buscaCtl').value = ''; state.buscaCtl = ''; renderControle(); $('#buscaCtl').focus(); });
  $('#tabelaControle').addEventListener('click', async e => {
    const bo = e.target.closest('[data-guok]');
    if (bo) {
      const [id, data, gk] = bo.dataset.guok.split(/[|]/), esc1 = state.escalas.find(x => x.id === id); if (!esc1) return;
      esc1.controle = esc1.controle || {}; const at = esc1.controle[data] || {}, g = (at.gu || {})[gk] || {};
      esc1.controle[data] = { ...at, gu: { ...(at.gu || {}), [gk]: { ...g, ok: !g.ok } } };
      await store.saveEscala(esc1); renderControle(); return;
    }
    if (e.target.dataset.abrir) { const [i, d] = e.target.dataset.abrir.split('|'); abrirEscala(i, d); }
    else if (e.target.dataset.realoc) realocarCota([e.target.dataset.realoc]);
    else if (e.target.dataset.realocg) realocarCota(e.target.dataset.realocg.split(','));
  });

  document.querySelectorAll('input[name=modo]').forEach(r => r.onchange = () => {
    state.filtro.modo = r.value; $('#lblDias').style.display = r.value === 'dias' ? '' : 'none'; renderTabelas();
  });
  const irMes = m => { state.filtro.mes = m; state.mesLimpo = !m; renderTudo(); };
  $('#fMes').onchange = e => irMes(e.target.value);
  const passo = n => { const m = state.filtro.mes || mesCotas(); const d = new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7) - 1 + n, 1)); irMes(d.toISOString().slice(0, 7)); };
  $('#mesAnt').onclick = () => passo(-1);
  $('#mesProx').onclick = () => passo(1);
  $('#chipsMes').addEventListener('click', e => { const b = e.target.closest('[data-mes]'); if (b) irMes(b.dataset.mes); });
  $('#fDias').oninput = e => { state.filtro.dias = e.target.value; renderTabelas(); };
  $('#fOrdem').onchange = e => { state.ordem = e.target.value; renderTabelas(); };

  // cotas na tela
  // devolve o mês da cota com a lista de remessas ("lotes") pronta para editar (converte o formato antigo)
  const mesEditavel = c => {
    const mes = mesCotas(); c.meses = c.meses || {};
    const m = c.meses[mes] = { ...(c.meses[mes] || {}) };
    if (!Array.isArray(m.lotes)) { m.lotes = L.lotesDoMes(m).map(l => ({ ...l })); delete m.vrte; delete m.sub; }
    return m;
  };
  $('#tabelaCotas').addEventListener('change', async e => {
    const id = e.target.dataset.cota; if (!id) return;
    const c = state.cotas.find(x => x.id === id), m = mesEditavel(c), i = Number(e.target.dataset.lote) || 0;
    while (m.lotes.length <= i) m.lotes.push({});
    if (e.target.dataset.campo === 'data') { // data do recebimento: obrigatória em toda remessa
      const dt = String(e.target.value || '');
      if (!/^20\d\d-\d\d-\d\d$/.test(dt)) { toast(m.lotes[i].vrte > 0 || m.lotes[i].sub ? 'A data do recebimento é obrigatória: não dá para apagar.' : 'Informe uma data válida.'); renderCotas(); return; }
      m.lotes[i].data = dt; await store.saveCotas(state.cotas); renderCotas(); return;
    }
    const val = Math.max(0, Number(e.target.value) || 0);
    if (val > 0 && !m.lotes[i].data) { toast('Informe primeiro a data do recebimento desta remessa.', 5000); renderCotas(); return; }
    if (e.target.dataset.sub) m.lotes[i].sub = { ...(m.lotes[i].sub || {}), [e.target.dataset.sub]: val };
    else m.lotes[i].vrte = val;
    await store.saveCotas(state.cotas); renderCotas();
  });
  $('#tabelaCotas').addEventListener('click', async e => {
    const d = e.target.dataset;
    if (d.reverter) abrirSeparar(d.reverter);
    else if (d.audit) abrirAuditoria(d.audit);
    else if (d.subtoggle) { state.subAberto.add(d.subtoggle); renderCotas(); }
    else if (d.subclose) {
      const [id, i] = d.subclose.split(':'), c = state.cotas.find(x => x.id === id), m = mesEditavel(c), lote = m.lotes[+i];
      const tem = lote && lote.sub && Object.values(lote.sub).some(v => +v > 0);
      const ok = tem
        ? await confirmar('Tem certeza que deseja excluir a subdivisão por carga horária deste VRTE? As quantidades digitadas (6 h, 8 h, 12 h) serão apagadas. O VRTE recebido continua.', 'Sim, excluir')
        : await confirmar('Tem certeza que deseja fechar a subdivisão por carga horária? Nenhuma quantidade foi digitada nela.', 'Sim, fechar');
      if (!ok) return;
      if (lote && lote.sub) { delete lote.sub; await store.saveCotas(state.cotas); }
      state.subAberto.delete(d.subclose); renderCotas();
    }
    else if (d.loteadd) {
      const c = state.cotas.find(x => x.id === d.loteadd), m = mesEditavel(c);
      if (!m.lotes.length) m.lotes.push({});
      m.lotes.push({}); await store.saveCotas(state.cotas); renderCotas();
    } else if (d.lotedel) {
      const [id, i] = d.lotedel.split(':'), c = state.cotas.find(x => x.id === id), m = mesEditavel(c);
      if (!(await confirmar(`Excluir o acréscimo ${i} de VRTE recebida desta cota?`, 'Excluir'))) return;
      m.lotes.splice(+i, 1); state.subAberto.clear(); await store.saveCotas(state.cotas); renderCotas();
    }
  });
  [6, 8, 12].forEach(h => { $('#taxa' + h).onchange = async e => { state.taxas[h] = Math.max(0, Number(e.target.value) || 0); await store.saveTaxas(state.taxas); renderTudo(); }; });
  $('#taxaMe').onchange = async e => { state.taxas.me = Math.max(1, Math.round(Number(e.target.value)) || 2); await store.saveTaxas(state.taxas); renderTudo(); };
  $('#revHoras').onchange = atualizarSaldoRev;
  $('#btnUnir').onclick = abrirUnir;
  // ---- comparar as cotas de dois meses ----
  let compAtual = null;
  const mesesComDados = () => {
    const ms = new Set([mesCotas()]);
    state.escalas.forEach(e => (e.entradas || []).forEach(x => { if (x.data) ms.add(String(x.data).slice(0, 7)); }));
    state.cotas.forEach(c => Object.keys(c.meses || {}).forEach(m => ms.add(m)));
    return [...ms].filter(m => /^\d{4}-\d{2}$/.test(m)).sort().reverse();
  };
  const montarComparacao = () => {
    const mA = $('#compA').value, mB = $('#compB').value;
    const cA = L.calcularCotas(state.escalas, cotasMes(mA), state.taxas, mA), cB = L.calcularCotas(state.escalas, cotasMes(mB), state.taxas, mB);
    // junta pelo NOME que a cota tem em cada mês: cota com nome diferente (ou que só existe em um dos meses) fica em linha separada
    const chave = x => L.norm(x.nome) + '|' + (x.horas || '');
    const mapa = new Map();
    cA.linhas.forEach(x => mapa.set(chave(x), { nome: x.nome, horas: x.horas, a: x, b: null }));
    cB.linhas.forEach(x => { const k = chave(x); if (mapa.has(k)) mapa.get(k).b = x; else mapa.set(k, { nome: x.nome, horas: x.horas, a: null, b: x }); });
    const linhas = [...mapa.values()];
    compAtual = { linhas, totA: cA.total, totB: cB.total, rotA: rotuloMes(mA), rotB: rotuloMes(mB), mA, mB };
    const n = v => (v == null ? '<span class="peq">—</span>' : v);
    const dif = (a, b) => { if (a == null || b == null) return '<span class="peq">—</span>'; const d = a - b; return d === 0 ? '<span class="peq">0</span>' : `<b style="color:${d < 0 ? '#c00000' : '#1e7b34'}">${d > 0 ? '+' : ''}${d}</b>`; };
    const linhaHtml = (nome, a, b, tot) => `<tr${tot ? ' style="background:#ddebf7;font-weight:700"' : ''}><td class="esq">${esc(nome)}</td>` +
      METRICAS_COMP.map(([k]) => { const bl = `border-left:3px solid #1f4e79;`; return `<td style="${bl}background:${tot ? '#b9d4f0' : '#e6f0fb'}">${n(a ? a[k] : null)}</td><td style="background:${tot ? '#f7cfa0' : '#fdeedb'}">${n(b ? b[k] : null)}</td><td style="background:${tot ? '#d0d0d0' : '#eeeeee'};border-right:1px solid #8a8a8a">${dif(a ? a[k] : null, b ? b[k] : null)}</td>`; }).join('') + '</tr>';
    $('#compCorpo').innerHTML = !linhas.length ? '<div class="aviso">Não há cotas nesses dois meses.</div>' :
      `<table style="font-size:12px;border-collapse:collapse"><thead><tr><th rowspan="2" style="background:#1f4e79;color:#fff">Cota</th>${METRICAS_COMP.map(([, r]) => `<th colspan="3" style="background:#1f4e79;color:#fff;border-left:3px solid #1f4e79">${r}</th>`).join('')}</tr>` +
      `<tr>${METRICAS_COMP.map(() => `<th style="background:#2e75b6;color:#fff;border-left:3px solid #1f4e79">${esc(compAtual.rotA)}</th><th style="background:#c55a11;color:#fff">${esc(compAtual.rotB)}</th><th style="background:#7f7f7f;color:#fff">dif.</th>`).join('')}</tr></thead><tbody>` +
      linhas.map(l => linhaHtml(l.nome + (l.horas ? ` (${l.horas}h)` : ''), l.a, l.b, false)).join('') + linhaHtml('TOTAL', cA.total, cB.total, true) + '</tbody></table>' +
      `<div class="peq" style="margin-top:6px">Diferença = ${esc(compAtual.rotA)} menos ${esc(compAtual.rotB)}. “—” = a cota não existe naquele mês.</div>`;
    $('#compBaixar').disabled = !linhas.length;
  };
  $('#btnComparar').onclick = () => {
    const ms = mesesComDados(), a = mesCotas(), i = ms.indexOf(a), b = ms[i + 1] || ms[i - 1] || a;
    const opts = sel => ms.map(m => `<option value="${m}" ${m === sel ? 'selected' : ''}>${esc(rotuloMes(m))}</option>`).join('');
    $('#compA').innerHTML = opts(a); $('#compB').innerHTML = opts(b);
    montarComparacao(); $('#dlgComp').showModal();
  };
  $('#compA').onchange = montarComparacao; $('#compB').onchange = montarComparacao;
  $('#compFechar').onclick = () => $('#dlgComp').close();
  $('#compBaixar').onclick = async () => {
    if (!compAtual || !compAtual.linhas.length) return;
    const buf = await gerarComparaCotas(ExcelJS, compAtual.linhas, compAtual.totA, compAtual.totB, compAtual.rotA, compAtual.rotB);
    await salvarArquivo(buf, `comparar_cotas_${compAtual.mA}_x_${compAtual.mB}.xlsx`);
  };
  $('#btnSaldoCotas').onclick = async () => {
    const mes = mesCotas(), cs = cotasMes(mes);
    if (!cs.length) { toast(`Não há cotas em ${rotuloMes(mes)}.`); return; }
    const buf = await gerarSaldoCotas(ExcelJS, L.calcularCotas(state.escalas, cs, state.taxas, mes), rotuloMes(mes));
    await salvarArquivo(buf, `saldo_cotas_${mes}.xlsx`);
  };
  $('#btnCotas').onclick = () => {
    cotasMesEdit = mesCotas();
    cotasEdit = JSON.parse(JSON.stringify(state.cotas)).map(c => ({ ...c, _ativa: L.cotaAtivaNoMes(c, cotasMesEdit, state.escalas), _base: c.nome, nome: L.nomeCotaNoMes(c, cotasMesEdit), _orig: L.nomeCotaNoMes(c, cotasMesEdit) }));
    renderCotasForm(); $('#dlgCotas').showModal();
  };
  $('#cotaNova').onclick = () => { cotasEdit.push({ id: novoId(), nome: '', palavras: '', horas: null, meses: {}, _novo: true }); renderCotasForm(); };
  $('#cotasForm').addEventListener('input', e => { const i = e.target.dataset.i; if (i !== undefined) cotasEdit[i][e.target.dataset.k] = e.target.dataset.k === 'horas' ? (e.target.value ? +e.target.value : null) : e.target.value; });
  $('#cotasForm').addEventListener('click', e => {
    if (e.target.dataset.delcota !== undefined) {
      const i = +e.target.dataset.delcota, c = cotasEdit[i];
      if (c._novo) cotasEdit.splice(i, 1); else { c._rem = true; c._trazer = false; c._sep = false; }
      renderCotasForm();
    } else if (e.target.dataset.sepcota !== undefined) {
      const c = cotasEdit[+e.target.dataset.sepcota]; c._sep = !c._sep; renderCotasForm();
    } else if (e.target.id === 'cotaTrazer') {
      const sel = $('#cotaTrazerSel'); if (!sel) return;
      const c = cotasEdit[+sel.value]; c._trazer = true; c._rem = false; renderCotasForm();
    }
  });
  $('#cotasCancelar').onclick = () => $('#dlgCotas').close();
  const doMes = (e, mes) => (e.entradas || []).some(x => String(x.data || '').startsWith(mes));
  $('#cotasSalvar').onclick = async () => {
    const mes = cotasMesEdit;
    // cota nova com o nome de uma que já existe: usa a que existe (só traz para este mês) em vez de duplicar
    const norm = x => L.norm(String(x || ''));
    const dups = [];
    cotasEdit.filter(c => c._novo && c.nome.trim()).forEach(n => {
      const ex = cotasEdit.find(c => !c._novo && norm(c.nome) === norm(n.nome));
      if (ex) { dups.push(ex.nome); if (!cotaVisivel(ex)) { ex._trazer = true; ex._rem = false; } n._descartar = true; }
    });
    // aviso antes de apagar cota que tem dados NESTE mês
    const remov = cotasEdit.filter(c => c._rem && c._ativa);
    const comDados = remov.map(c => {
      const d = (c.meses || {})[mes];
      const vrte = d ? L.lotesDoMes(d).reduce((n, l) => n + (+l.vrte || 0), 0) : 0;
      const esc1 = state.escalas.filter(e => e.cotaId === c.id && doMes(e, mes)).length;
      return { c, vrte, esc1 };
    }).filter(x => x.vrte || x.esc1);
    if (comDados.length) {
      const lista = comDados.map(x => `<li><b>${esc(x.c.nome)}</b>${x.vrte ? ` — ${x.vrte} VRTE lançado neste mês` : ''}${x.esc1 ? ` — ${x.esc1} escala(s) deste mês ficam sem cota` : ''}</li>`).join('');
      const ok = await confirmar(`<b>Apagar só em ${esc(rotuloMes(mes))}:</b><ul style="text-align:left">${lista}</ul>O VRTE lançado nesta cota <b>neste mês</b> some. Os <b>outros meses não mudam</b>. Dá para desfazer com Ctrl+Z.`, 'Apagar neste mês');
      if (!ok) return;
    }
    const seps = cotasEdit.filter(c => c._sep && c._ativa && !c._rem && !c._novo);
    if (seps.length) {
      const li = seps.map(c => { const d = (c.meses || {})[mes], v = d ? L.lotesDoMes(d).reduce((n, l) => n + (+l.vrte || 0), 0) : 0, n = state.escalas.filter(e => e.cotaId === c.id && (e.entradas || []).length && e.entradas.every(x => String(x.data || '').startsWith(mes))).length; return `<li><b>${esc(String(c.nome).trim().toUpperCase())}</b> — ${n} escala(s) e ${v} VRTE de ${esc(rotuloMes(mes))} vão para a cota nova; <b>${esc(c._base)}</b> deixa de existir neste mês</li>`; }).join('');
      if (!(await confirmar(`<b>Separar em ${esc(rotuloMes(mes))}:</b><ul style="text-align:left">${li}</ul>Os outros meses não mudam. Dá para desfazer com Ctrl+Z.`, 'Separar'))) return;
    }
    const sai = [], escMover = [];
    const todasNoMes = e => (e.entradas || []).length && e.entradas.every(x => String(x.data || '').startsWith(mes));
    for (const c0 of cotasEdit) {
      if (c0._descartar) continue;
      const c = { ...c0 }; ['_ativa', '_rem', '_trazer', '_novo', '_orig', '_descartar', '_base', '_sep'].forEach(k => delete c[k]);
      const nomeNovo = String(c0.nome || '').trim().toUpperCase() || String(c0._orig || '').toUpperCase();
      if (!nomeNovo) continue;
      if (c0._novo) c.nome = nomeNovo;
      else {
        c.nome = String(c0._base || '').toUpperCase() || nomeNovo; // nome de base (dos outros meses) não muda
        if (nomeNovo !== String(c0._orig || '').toUpperCase()) { // renomeou: vale só para este mês
          const nomes = { ...(c.nomes || {}) };
          if (L.norm(nomeNovo) === L.norm(c.nome)) delete nomes[mes]; else nomes[mes] = nomeNovo;
          if (Object.keys(nomes).length) c.nomes = nomes; else delete c.nomes;
        }
      }
      if (c0._novo) c.apenasEm = [mes];
      if (c0._sep && c0._ativa && !c0._rem && !c0._novo) { // separar: o mês vai para uma cota nova, só dele
        const nova = { id: novoId(), nome: nomeNovo, palavras: c0.palavras || '', horas: c0.horas || null, meses: c0.meses && c0.meses[mes] ? { [mes]: JSON.parse(JSON.stringify(c0.meses[mes])) } : {}, apenasEm: [mes] };
        state.escalas.filter(e => e.cotaId === c0.id && todasNoMes(e)).forEach(e => escMover.push([e, nova.id]));
        if (c.nomes) { c.nomes = { ...c.nomes }; delete c.nomes[mes]; if (!Object.keys(c.nomes).length) delete c.nomes; }
        L.apagarCotaDoMes(c, mes);
        sai.push(nova);
      }
      if (c0._rem && c0._ativa) L.apagarCotaDoMes(c, mes);
      if (c0._trazer) L.ativarCotaNoMes(c, mes);
      if (Array.isArray(c.apenasEm) && !c.apenasEm.length && L.cotaVazia(c, state.escalas)) continue; // criada só para este mês e apagada: some de vez
      sai.push(c);
    }
    state.cotas = sai;
    for (const [e, id] of escMover) { e.cotaId = id; await store.saveEscala(e); }
    await store.saveCotas(state.cotas); $('#dlgCotas').close(); renderTudo();
    toast(dups.length ? `Cotas salvas em ${rotuloMes(mes)}. A cota “${dups[0]}” já existia: foi usada, sem duplicar.` : `Cotas de ${rotuloMes(mes)} salvas.`);
  };

  // feriados (dia vermelho)
  let ferEdit = {};
  const ferAnos = () => { const a = new Set([new Date().getFullYear(), ...state.escalas.flatMap(e => (e.entradas || []).map(x => +String(x.data).slice(0, 4)).filter(Boolean))]); return [...a].sort(); };
  function renderFeriados() {
    const ano = +$('#fer_ano').value;
    $('#fer_lista').innerHTML = '<table><thead><tr><th>Vermelho?</th><th>Data</th><th>Dia</th><th>Feriado</th><th>Tipo</th><th></th></tr></thead><tbody>' +
      L.feriadosDoAno(ano, ferEdit).map(f => `<tr><td style="text-align:center"><input type="checkbox" data-fer="${f.iso}" ${f.on ? 'checked' : ''}></td><td>${L.fmtDataBR(f.iso).slice(0, 5)}</td><td>${L.nomeDiaSemana(f.iso).slice(0, 3)}</td><td>${esc(f.nome)}</td><td>${f.tipo}</td><td>${f.extra ? `<button class="mini perigo" data-ferdel="${f.iso}">Excluir</button>` : ''}</td></tr>`).join('') + '</tbody></table>';
  }
  $('#btnFeriados').onclick = () => {
    ferEdit = JSON.parse(JSON.stringify(state.feriados || {}));
    const anos = ferAnos(), atual = state.filtro.mes ? +state.filtro.mes.slice(0, 4) : anos[anos.length - 1];
    $('#fer_ano').innerHTML = anos.map(a => `<option ${a === atual ? 'selected' : ''}>${a}</option>`).join('');
    renderFeriados(); $('#dlgFeriados').showModal();
  };
  $('#fer_ano').onchange = renderFeriados;
  $('#fer_lista').addEventListener('change', e => { const d = e.target.dataset.fer; if (d) { ferEdit[d] = { ...(ferEdit[d] || {}), on: e.target.checked }; } });
  $('#fer_lista').addEventListener('click', e => { const d = e.target.dataset.ferdel; if (d) { delete ferEdit[d]; renderFeriados(); } });
  $('#fer_add').onclick = () => {
    const d = $('#fer_data').value, n = $('#fer_nome').value.trim();
    if (!d || !n) { toast('Informe a data e o nome do feriado.'); return; }
    ferEdit[d] = { nome: n, on: true };
    if (!$('#fer_ano').querySelector(`option[value="${d.slice(0, 4)}"]`)) $('#fer_ano').insertAdjacentHTML('beforeend', `<option>${d.slice(0, 4)}</option>`);
    $('#fer_ano').value = d.slice(0, 4); $('#fer_data').value = ''; $('#fer_nome').value = ''; renderFeriados();
  };
  $('#fer_cancelar').onclick = () => $('#dlgFeriados').close();
  $('#fer_salvar').onclick = async () => {
    state.feriados = ferEdit; await store.saveFeriados(state.feriados);
    $('#dlgFeriados').close(); renderTudo(); toast('Feriados salvos.');
  };

  // conferência geral (várias escalas)
  $('#loteTabela').addEventListener('change', e => {
    const i = e.target.dataset.i; if (i === undefined) return;
    const it = lote.items[i], a = e.target.dataset.a;
    if (a === 'incluir') it.incluir = e.target.checked;
    else if (a === 'horas') it.horas = e.target.value ? +e.target.value : null;
    else if (a === 'cota') it.cotaId = e.target.value;
    else if (a === 'substituir') { it.substituir = e.target.checked; religarSemelhantes(lote.items); }
    renderLote();
  });
  $('#loteTabela').addEventListener('click', async e => {
    if (e.target.dataset.a === 'comparar') { compararDialogo(lote.items[+e.target.dataset.i]); return; }
    if (e.target.dataset.a === 'criarcota') { await criarCotaDaEscala(lote.items[+e.target.dataset.i]); return; }
    if (e.target.dataset.a === 'tirar') {
      const it = lote.items[+e.target.dataset.i];
      if (!(await confirmar(`Tirar “${esc(it.nome)}” desta remessa? Ela <b>não</b> será adicionada ao programa.`, 'Tirar da remessa'))) return;
      lote.items = lote.items.filter(x => x !== it); religarSemelhantes(lote.items);
      $('#loteTitulo').textContent = `Conferir ${lote.items.length} escalas`;
      if (!lote.items.length) { lote.fechar(null); return; }
      renderLote(); toast('Escala tirada da remessa.'); return;
    }
    if (e.target.dataset.a === 'excprog') {
      const it = lote.items[+e.target.dataset.i], x = (it.similares || []).filter(y => y.onde === 'programa')[+e.target.dataset.k];
      if (!x || !x.ref) return;
      if (!(await confirmar(`Excluir do programa a escala já salva <b>${esc(x.nome)}</b>? Isso também devolve os ISEO e o VRTE dela à cota.`, 'Excluir do programa'))) return;
      await store.deleteEscalas([x.ref.id]); apagarArquivosGuardados([x.ref.id]);
      state.escalas = state.escalas.filter(y => y.id !== x.ref.id); state.sel.delete(x.ref.id);
      religarSemelhantes(lote.items); renderLote(); renderTudo(); toast('Escala excluída do programa.'); return;
    }
    if (e.target.dataset.a !== 'ver') return;
    const it = lote.items[+e.target.dataset.i];
    const r = await revisar({ ...it, entradas: it.entradas.map(x => ({ ...x })), emLote: true });
    if (r) { it.horas = r.horas; it.cotaId = r.cotaId; it.entradas = r.entradas; renderLote(); }
  });
  $('#loteCancelar').onclick = () => lote.fechar(null);
  $('#dlgLote').addEventListener('cancel', e => { e.preventDefault(); lote.fechar(null); });
  $('#loteSalvar').onclick = salvarLote;

  // conferência
  $('#revTabela').addEventListener('input', e => { const i = e.target.dataset.i; if (i !== undefined) rev.entradas[i][e.target.dataset.k] = e.target.value; });
  $('#revTabela').addEventListener('click', e => { if (e.target.dataset.del !== undefined) { rev.entradas.splice(+e.target.dataset.del, 1); renderRev(); } });
  $('#revAddLinha').onclick = () => { const ult = rev.entradas[rev.entradas.length - 1]; rev.entradas.push({ posto: '', nome: '', rg: '', data: ult ? ult.data : '' }); renderRev(); };
  $('#revCota').onchange = atualizarSaldoRev;
  $('#revCancelar').onclick = () => rev.fechar(null);
  $('#dlgRev').addEventListener('cancel', e => { e.preventDefault(); rev.fechar(null); });
  $('#revSalvar').onclick = salvarRev;
}

// =====================================================================
// PROGRAMAÇÃO SEMANAL DE ISEO
// =====================================================================
const fmtProg = n => Number(n || 0).toLocaleString('pt-BR');
const semanaProg = () => state.progSemana || (state.progSemana = L.segundaDaSemana(hojeISO()));
const DATAS_ESPECIAIS = { '12-24': '🎄 Véspera de Natal', '12-25': '🎁 Natal', '12-31': '🎆 Véspera de Ano Novo', '01-01': '🎆 Ano Novo' };
const rotuloEspecial = iso => DATAS_ESPECIAIS[iso.slice(5, 10)] || '';
const nomeDiaProg = iso => { const n = L.infoDia(iso, {}).motivo; return n[0].toUpperCase() + n.slice(1); };
function mapaFeriadosSemana() { return L.mapaFeriados([...new Set(L.diasDaSemana(semanaProg()).map(d => +d.slice(0, 4)))], state.feriados); }
function celulaProg(dia, i, criar) {
  state.prog = state.prog || {}; state.prog.dias = state.prog.dias || {};
  let a = state.prog.dias[dia];
  if (!a) { if (!criar) return {}; a = state.prog.dias[dia] = []; }
  while (criar && a.length <= i) a.push({});
  return a[i] || {};
}
function enxugarProg() { // tira células vazias do fim e dias vazios, para não guardar lixo
  const P = (state.prog && state.prog.dias) || {};
  for (const d of Object.keys(P)) { const a = P[d]; while (a.length && L.celulaProgVazia(a[a.length - 1])) a.pop(); if (!a.length) delete P[d]; }
}
async function salvarProg() { enxugarProg(); await store.saveProg(state.prog); }
function resumoProg() {
  return L.resumirProgramacao({ prog: state.prog, seg: semanaProg(), escalas: state.escalas, taxas: state.taxas, cotasDoMes: cotasMes,
    calc: mes => L.calcularCotas(state.escalas, cotasMes(mes), state.taxas, mes) });
}
function celulaProgHtml(dia, i) {
  const c = celulaProg(dia, i, false), cotas = cotasMes(dia.slice(0, 7)), co = c.cota ? cotas.find(x => x.id === c.cota) : null;
  const r = L.celulaProgCalc(c, co, state.taxas);
  const ops = ['<option value="">Cota…</option>', ...cotas.map(x => `<option value="${esc(x.id)}"${x.id === c.cota ? ' selected' : ''}>${esc(x.nome)}</option>`)];
  if (c.cota && !co) ops.push(`<option value="${esc(c.cota)}" selected>⚠ cota que não existe neste mês</option>`);
  const hs = [6, 8, 12].map(h => `<option value="${h}"${r.horas === h ? ' selected' : ''}>${h} h</option>`).join('');
  return `<div class="pc${L.celulaProgVazia(c) ? '' : ' cheia'}" data-d="${dia}" data-i="${i}">
    <div class="pc-t">ESCALA ${String(i + 1).padStart(2, '0')}</div>
    <label class="pr"><span>Horário:</span><input class="pc-h" list="progHorarios" placeholder="18h às 02h" value="${esc(c.h || '')}"></label>
    <label class="pr"><span>MEs:</span><input type="number" min="0" class="pc-me" placeholder="${state.taxas.me || 2}" value="${r.porNome ? r.me : (c.me ?? '')}"${r.porNome ? ' readonly title="Conta sozinho pelos militares adicionados abaixo"' : ''}></label>
    <label class="pr"><span>Qtd Equipes/VTR:</span><input type="number" min="0" class="pc-eq" placeholder="1" value="${c.eq ?? ''}"></label>
    <label class="pr"><span class="pc-cwrap"><span class="pc-cshow${c.cota ? ' ok' : ''}">${esc(c.cota ? (co ? co.nome : '⚠ cota que não existe neste mês') : 'Cota…')}</span><select class="pc-c${c.cota ? ' ok' : ''}" title="Clique para escolher a cota">${ops.join('')}</select></span></label>
    <label class="pr"><span>Observação:</span><input class="pc-o" value="${esc(c.obs || '')}"></label>
    <label class="pr pr-hr"><span>Carga horária:</span><select class="pc-hr" title="Carga horária: define o valor do VRTE">${hs}</select></label>
    <button type="button" class="pc-mil" title="Adicionar os militares desta escala">👥 Militares${(c.mil || []).length ? ' (' + c.mil.length + ')' : ''}</button>
    <div class="pc-lm">${milChipsHtml(dia, i, c)}</div>
    <button type="button" class="pc-apagar" title="Apaga só esta escala (Ctrl+Z desfaz)"${L.celulaProgVazia(c) ? ' disabled' : ''}>🗑 Apagar escala</button>
    <div class="pc-v">${c.cota && r.militares ? `${r.militares} militar${r.militares > 1 ? 'es' : ''}` : ''}</div>
  </div>`;
}
function renderProgResumo() {
  const seg = semanaProg(), res = resumoProg();
  for (const d of res.dias) { const el = document.querySelector(`[data-tot="${d}"]`); if (el) { const t = res.porDia[d] || { mil: 0, vrte: 0 }; el.innerHTML = `${t.mil} militares<br>${fmtProg(t.vrte)} VRTE`; } }
  $('#progAvisos').innerHTML = res.avisos.map(a => `<div class="progAviso">⚠ ${esc(a)}</div>`).join('');
  const nome = m => `${L.MESES_TIT[+m.slice(5, 7) - 1]}/${m.slice(0, 4)}`;
  const algum = res.meses.some(m => m.linhas.length);
  $('#progResumo').innerHTML = !algum ? '<div class="vazio">Escolha a cota em cada escala acima: o saldo de cada cota aparece aqui e vai sendo debitado conforme você preenche a programação.</div>' : res.meses.filter(m => m.linhas.length).map(m => {
    const lin = (x, nm, tot) => `<tr${tot ? ' class="tot"' : ''}><td>${esc(nm)}</td><td>${fmtProg(x.recebido)}</td><td>${fmtProg(x.saldoHoje)}</td><td>${x.progMil}</td><td>${fmtProg(x.progVrte)}</td><td>${fmtProg(x.faltaMes)}</td><td class="${x.saldoDepois < 0 ? 'neg' : ''}">${fmtProg(x.saldoDepois)}</td></tr>`;
    return `<div class="peq" style="margin:6px 0 2px"><b>COTAS DA PROGRAMAÇÃO — ${nome(m.mes)}</b></div>
      <table class="progRes"><thead><tr><th>Cota</th><th>VRTE recebido<br>no mês</th><th title="Saldo da cota considerando só as escalas já lançadas no programa">Saldo hoje<br>(escalas já lançadas)</th><th>Programado<br>nesta semana<br>(militares)</th><th>Programado<br>nesta semana<br>(VRTE)</th><th title="Tudo o que está programado neste mês e ainda não foi lançado como escala">Será debitado<br>(programação do mês)</th><th title="Saldo de hoje menos o que será debitado">SALDO DEPOIS<br>da programação</th></tr></thead>
      <tbody>${m.linhas.map(x => lin(x, x.nome + (x.horas ? ` (${x.horas}h)` : ''), false)).join('')}${lin(m.total, 'TOTAL', true)}</tbody></table>`;
  }).join('') + '<div class="peq" style="margin-top:4px">Só entram aqui as cotas que você escolheu na programação. Escalas que você já lançou no programa não são descontadas duas vezes.</div>';
  const dias = res.dias; $('#tituloProg').textContent = `— semana de ${dias[0].slice(8, 10)}/${dias[0].slice(5, 7)} a ${dias[6].slice(8, 10)}/${dias[6].slice(5, 7)}/${dias[6].slice(0, 4)}  ·  total da semana: ${res.totalSemana.mil} militares, ${fmtProg(res.totalSemana.vrte)} VRTE`;
  const nota = (state.prog.notas || {})[seg] || ''; if (document.activeElement !== $('#progNota')) $('#progNota').value = nota;
}
function renderProg() {
  if (!$('#progGrade')) return;
  const seg = semanaProg(), dias = L.diasDaSemana(seg), n = L.linhasDaSemana(state.prog, seg), mapa = mapaFeriadosSemana(), hoje = hojeISO();
  $('#progData').value = dias.includes($('#progData').value) ? $('#progData').value : seg;
  // horários já usados (sugestões)
  const hs = new Set(); for (const a of Object.values((state.prog && state.prog.dias) || {})) for (const c of a) if (c && c.h) hs.add(c.h);
  for (const e of state.escalas) for (const x of e.entradas || []) if (x.horario) hs.add(x.horario);
  $('#progHorarios').innerHTML = [...hs].slice(0, 40).map(h => `<option value="${esc(h)}">`).join('');
  let h = '<table class="prog"><thead><tr>';
  for (const d of dias) { const inf = L.infoDia(d, mapa); h += `<th class="${inf.vermelha ? 'verm' : ''}${d === hoje ? ' hoje' : ''}" title="${esc(inf.motivo)}">${d.slice(8, 10)}/${d.slice(5, 7)}<small>${esc(nomeDiaProg(d))}</small>${rotuloEspecial(d) ? `<small class="esp">${esc(rotuloEspecial(d))}</small>` : ''}</th>`; }
  h += '</tr></thead><tbody>';
  for (let i = 0; i < n; i++) { h += '<tr>'; for (const d of dias) h += `<td>${celulaProgHtml(d, i)}</td>`; h += '</tr>'; }
  h += '<tr>' + dias.map(d => `<td class="progTot" data-tot="${d}"></td>`).join('') + '</tr></tbody></table>';
  $('#progGrade').innerHTML = h;
  renderProgResumo();
}
// ---- militares dentro de cada escala da programação semanal ----
const semAcMil = x => String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const chaveMil = m => String(m.rg || '').replace(/\D/g, '') || semAcMil(m.nome);
const rotMil = m => `${m.posto ? m.posto + ' ' : ''}${m.nome}`.trim();
function efetivoProg() { return ((state.antig && state.antig.lista) || []).map((m, i) => ({ ...m, k: chaveMil(m), ordem: i })); }
function ordenarMilProg(mil) { // na ordem da tabela de antiguidade; quem não está nela vai para o fim
  const pos = new Map(efetivoProg().map(m => [m.k, m.ordem]));
  return [...mil].sort((a, b) => (pos.has(chaveMil(a)) ? pos.get(chaveMil(a)) : 1e9) - (pos.has(chaveMil(b)) ? pos.get(chaveMil(b)) : 1e9));
}
function milDoDia(dia, exceto) { // chave do militar -> números das outras escalas do mesmo dia em que ele já está
  const o = new Map(), a = ((state.prog && state.prog.dias) || {})[dia] || [];
  a.forEach((c, j) => { if (j === exceto) return; for (const m of (c && c.mil) || []) { const k = chaveMil(m); if (!o.has(k)) o.set(k, []); o.get(k).push(String(j + 1).padStart(2, '0')); } });
  return o;
}
function milChipsHtml(dia, i, c) {
  const mil = c.mil || []; if (!mil.length) return '';
  const outros = milDoDia(dia, i);
  return mil.map(m => { const k = chaveMil(m), rep = outros.get(k);
    return `<div class="m${rep ? ' rep' : ''}" title="${esc(rotMil(m))}${m.rg ? ' · RG ' + esc(m.rg) : ''}${rep ? ' — ⚠ também na ESCALA ' + rep.join(', ') + ' deste dia' : ''}"><span>${rep ? '⚠ ' : ''}${esc(rotMil(m))}</span><button type="button" class="pc-x" data-k="${esc(k)}" title="Tirar desta escala">×</button></div>`; }).join('');
}
async function salvarMilProg(dia, i, lista) {
  const c = celulaProg(dia, i, true);
  if (lista.length) c.mil = ordenarMilProg(lista).map(m => ({ posto: m.posto || '', nome: m.nome, rg: m.rg || '' })); else delete c.mil;
  await salvarProg(); renderProg();
}
function abrirMilProg(dia, i) {
  const dlg = $('#dlgProgMil'); if (!dlg) return;
  const ef = efetivoProg(), c0 = celulaProg(dia, i, false);
  let sel = ((c0.mil) || []).map(m => ({ ...m }));
  const outros = milDoDia(dia, i);
  $('#pmTit').textContent = `ESCALA ${String(i + 1).padStart(2, '0')} · ${dia.slice(8, 10)}/${dia.slice(5, 7)} (${nomeDiaProg(dia)})${c0.h ? ' · ' + c0.h : ''}`;
  $('#pmSub').textContent = ef.length ? `Escolha na tabela de antiguidade (${ef.length} militares). Os marcados contam como militares desta escala.` : 'A tabela de antiguidade não está carregada: digite o nome e use “Adicionar”.';
  const tem = k => sel.some(m => chaveMil(m) === k);
  const alterna = m => { const k = chaveMil(m); if (tem(k)) sel = sel.filter(x => chaveMil(x) !== k); else sel.push({ posto: m.posto || '', nome: m.nome, rg: m.rg || '' }); desenhar(); };
  const busca = $('#pmBusca');
  const desenhar = () => {
    $('#pmSel').innerHTML = sel.length ? ordenarMilProg(sel).map(m => `<span class="ch">${esc(rotMil(m))}<button type="button" data-rm="${esc(chaveMil(m))}" title="Tirar">×</button></span>`).join('') : '<span class="peq">Nenhum militar adicionado ainda.</span>';
    const q = semAcMil(busca.value), qd = busca.value.replace(/\D/g, '');
    const ach = ef.filter(m => !q || semAcMil(m.nome).includes(q) || semAcMil(m.guerra).includes(q) || semAcMil(m.posto).includes(q) || (qd.length >= 2 && String(m.rg).includes(qd)));
    const mostra = ach.slice(0, 80);
    let h = mostra.map(m => { const rep = outros.get(m.k);
      return `<div class="pm-row${tem(m.k) ? ' on' : ''}" data-k="${esc(m.k)}"><input type="checkbox" ${tem(m.k) ? 'checked' : ''} tabindex="-1"><span>${esc(rotMil(m))}</span>${rep ? `<span class="av">já na ESCALA ${rep.join(', ')}</span>` : ''}<span class="rg">${m.rg ? 'RG ' + esc(m.rg) : ''}</span></div>`; }).join('');
    if (ach.length > mostra.length) h += `<div class="peq" style="padding:6px 10px">… mais ${ach.length - mostra.length}. Digite mais letras para filtrar.</div>`;
    const txt = busca.value.trim();
    if (txt && !ach.some(m => semAcMil(m.nome) === q)) h += `<div class="pm-row" data-livre="1"><span>➕ Adicionar “${esc(txt.toUpperCase())}” <span class="peq">(não está na tabela)</span></span></div>`;
    if (!h) h = '<div class="vazio" style="padding:12px">Nenhum militar encontrado.</div>';
    $('#pmLista').innerHTML = h;
    pmPorK = new Map(mostra.map(m => [m.k, m]));
  };
  let pmPorK = new Map();
  busca.value = ''; busca.oninput = desenhar;
  busca.onkeydown = ev => { if (ev.key === 'Enter') { ev.preventDefault(); const l = $('#pmLista').querySelector('.pm-row'); if (l) l.click(); } };
  $('#pmLista').onclick = ev => {
    const r = ev.target.closest('.pm-row'); if (!r) return;
    if (r.dataset.livre) { const nome = busca.value.trim().toUpperCase(); if (nome && !tem(semAcMil(nome))) sel.push({ posto: '', nome, rg: '' }); busca.value = ''; desenhar(); busca.focus(); return; }
    const m = pmPorK.get(r.dataset.k); if (m) alterna(m);
  };
  $('#pmSel').onclick = ev => { const b = ev.target.closest('[data-rm]'); if (!b) return; sel = sel.filter(m => chaveMil(m) !== b.dataset.rm); desenhar(); };
  $('#pmLimpar').onclick = () => { sel = []; desenhar(); };
  $('#pmOk').onclick = async () => { dlg.close(); await salvarMilProg(dia, i, sel); };
  desenhar(); dlg.showModal(); busca.focus();
}
function ligarProg() {
  if (!$('#cardProg')) return;
  $('#progGrade').addEventListener('click', async ev => {
    const pc = ev.target.closest && ev.target.closest('.pc'); if (!pc) return;
    const dia = pc.dataset.d, i = +pc.dataset.i;
    if (ev.target.closest('.pc-mil')) { abrirMilProg(dia, i); return; }
    const x = ev.target.closest('.pc-x'); if (x) { const c = celulaProg(dia, i, false); await salvarMilProg(dia, i, (c.mil || []).filter(m => chaveMil(m) !== x.dataset.k)); }
  });
  const irPara = seg => { state.progSemana = seg; renderProg(); };
  $('#progAnt').onclick = () => irPara(L.somarDias(semanaProg(), -7));
  $('#progProx').onclick = () => irPara(L.somarDias(semanaProg(), 7));
  $('#progHoje').onclick = () => irPara(L.segundaDaSemana(hojeISO()));
  $('#progData').onchange = ev => { if (/^\d{4}-\d{2}-\d{2}$/.test(ev.target.value)) irPara(L.segundaDaSemana(ev.target.value)); };
  const maisUmaEscala = async () => { const seg = semanaProg(); state.prog.linhas = state.prog.linhas || {}; state.prog.linhas[seg] = L.linhasDaSemana(state.prog, seg) + 1; await salvarProg(); renderProg(); };
  $('#progMais').onclick = maisUmaEscala;
  { const bb = $('#progMaisBaixo'); if (bb) bb.onclick = maisUmaEscala; }
  $('#progMenos').onclick = async () => {
    const seg = semanaProg(), n = L.linhasDaSemana(state.prog, seg);
    if (n <= 4) { toast('A folha tem no mínimo 4 escalas por dia.'); return; }
    if (L.diasDaSemana(seg).some(d => !L.celulaProgVazia(celulaProg(d, n - 1, false)))) { toast(`A ESCALA ${String(n).padStart(2, '0')} tem dados. Esvazie primeiro.`); return; }
    state.prog.linhas = state.prog.linhas || {}; state.prog.linhas[seg] = n - 1; await salvarProg(); renderProg();
  };
  $('#progCopiar').onclick = async () => {
    const seg = semanaProg(), ant = L.somarDias(seg, -7), dias = L.diasDaSemana(seg);
    const origem = L.diasDaSemana(ant).map(d => (state.prog.dias || {})[d] || []);
    if (!origem.some(a => a.some(c => !L.celulaProgVazia(c)))) { toast('A semana anterior está vazia: não há o que copiar.'); return; }
    if (dias.some(d => ((state.prog.dias || {})[d] || []).some(c => !L.celulaProgVazia(c))) && !(await confirmar('Esta semana já tem dados.<br><b>Substituir tudo pelo que está na semana anterior?</b>', 'Substituir'))) return;
    state.prog.dias = state.prog.dias || {};
    dias.forEach((d, k) => { const c = JSON.parse(JSON.stringify(origem[k])); if (c.length) state.prog.dias[d] = c; else delete state.prog.dias[d]; });
    const nAnt = (state.prog.linhas || {})[ant]; if (nAnt) { state.prog.linhas = state.prog.linhas || {}; state.prog.linhas[seg] = nAnt; }
    await salvarProg(); renderProg(); toast('Semana anterior copiada. Confira as datas, os horários e as cotas.');
  };
  $('#progLimpar').onclick = async () => {
    const seg = semanaProg(), dias = L.diasDaSemana(seg);
    if (!dias.some(d => ((state.prog.dias || {})[d] || []).some(c => !L.celulaProgVazia(c)))) { toast('Esta semana já está vazia.'); return; }
    if (!(await confirmar('Apagar <b>toda a programação desta semana</b>? (Ctrl+Z desfaz.)', 'Apagar'))) return;
    for (const d of dias) delete (state.prog.dias || {})[d];
    await salvarProg(); renderProg();
  };
  // digitou ou escolheu algo numa célula: guarda e atualiza só os totais (sem redesenhar, para não perder o foco)
  $('#progGrade').addEventListener('click', async ev => {
    const b = ev.target.closest && ev.target.closest('.pc-apagar'); if (!b || b.disabled) return;
    const pc = b.closest('.pc'), dia = pc.dataset.d, i = +pc.dataset.i;
    const a = state.prog && state.prog.dias && state.prog.dias[dia]; if (!a || !a[i]) return;
    a[i] = {}; await salvarProg(); renderProg(); toast(`Escala ${String(i + 1).padStart(2, '0')} de ${dia.slice(8, 10)}/${dia.slice(5, 7)} apagada. (Ctrl+Z desfaz)`);
  });
  $('#progGrade').addEventListener('change', async ev => {
    const pc = ev.target.closest && ev.target.closest('.pc'); if (!pc) return;
    const dia = pc.dataset.d, i = +pc.dataset.i, c = celulaProg(dia, i, true), t = ev.target;
    if (t.classList.contains('pc-h')) c.h = t.value.trim();
    else if (t.classList.contains('pc-me')) c.me = t.value === '' ? '' : Math.max(0, Number(t.value));
    else if (t.classList.contains('pc-eq')) c.eq = t.value === '' ? '' : Math.max(0, Number(t.value));
    else if (t.classList.contains('pc-o')) c.obs = t.value.trim();
    else if (t.classList.contains('pc-hr')) c.horas = Number(t.value);
    else if (t.classList.contains('pc-c')) {
      c.cota = t.value; const co = cotasMes(dia.slice(0, 7)).find(x => x.id === t.value);
      if (co && Number(co.horas)) { c.horas = Number(co.horas); pc.querySelector('.pc-hr').value = String(c.horas); }
    } else return;
    const co = c.cota ? cotasMes(dia.slice(0, 7)).find(x => x.id === c.cota) : null, r = L.celulaProgCalc(c, co, state.taxas);
    pc.querySelector('.pc-v').textContent = c.cota && r.militares ? `${r.militares} militar${r.militares > 1 ? 'es' : ''}` : '';
    pc.querySelector('.pc-c').classList.toggle('ok', !!c.cota);
    { const sh = pc.querySelector('.pc-cshow'); if (sh) { sh.classList.toggle('ok', !!c.cota); sh.textContent = c.cota ? (co ? co.nome : '⚠ cota que não existe neste mês') : 'Cota…'; } }
    pc.classList.toggle('cheia', !L.celulaProgVazia(c)); pc.querySelector('.pc-apagar').disabled = L.celulaProgVazia(c);
    await salvarProg(); renderProgResumo();
  });
  $('#progNota').onchange = async ev => {
    const seg = semanaProg(); state.prog.notas = state.prog.notas || {};
    if (ev.target.value.trim()) state.prog.notas[seg] = ev.target.value; else delete state.prog.notas[seg];
    await salvarProg();
  };
  $('#progBaixar').onclick = async () => {
    const seg = semanaProg(), dias = L.diasDaSemana(seg), res = resumoProg(), mapa = mapaFeriadosSemana();
    const nomeCotaDe = (dia, id) => { const c = cotasMes(dia.slice(0, 7)).find(x => x.id === id); return c ? c.nome : ''; };
    const dados = {
      seg, dias, nLinhas: L.linhasDaSemana(state.prog, seg), resumo: res, nota: ((state.prog.notas || {})[seg] || '').trim(),
      vermelho: d => L.infoDia(d, mapa).vermelha, nomeDia: nomeDiaProg, totalDia: d => res.porDia[d] || { mil: 0, vrte: 0 },
      celula: (dia, i) => {
        const c = celulaProg(dia, i, false); if (L.celulaProgVazia(c)) return null;
        const co = c.cota ? cotasMes(dia.slice(0, 7)).find(x => x.id === c.cota) : null, r = L.celulaProgCalc(c, co, state.taxas);
        return { h: c.h || '', me: c.me === '' || c.me == null ? r.me : c.me, eq: c.eq === '' || c.eq == null ? r.eq : c.eq, cotaNome: nomeCotaDe(dia, c.cota), obs: c.obs || '', vrte: r.vrte, milTxt: (c.mil || []).map(m => rotMil(m)).join('\n') };
      },
      temMil: dias.some(d => ((state.prog.dias || {})[d] || []).some(c => c && c.mil && c.mil.length)),
    };
    const buf = await gerarProgramacaoSemanal(ExcelJS, dados);
    await salvarArquivo(buf, `programacao_iseo_${seg}.xlsx`);
  };
}

// =====================================================================
// USUÁRIOS E AUDITORIA (só o administrador, só na versão com login)
// =====================================================================
const dataHora = iso => { if (!iso) return ''; const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'medium' }); };
let usuarios = [];
async function carregarUsuarios() {
  if (!state.admin || !store.listarUsuarios) return;
  try { usuarios = (await store.listarUsuarios()).sort((x, y) => (x.nome || x.email || '').localeCompare(y.nome || y.email || '', 'pt-BR')); renderUsuarios(); }
  catch (e) { $('#usuLista').innerHTML = `<div class="vazio">Não consegui carregar os usuários (${esc((e && (e.code || e.message)) || e)}).</div>`; }
}
function renderUsuarios() {
  const eu = aud.eu && aud.eu.uid;
  $('#tituloUsu').textContent = `— ${usuarios.length} acesso(s)`;
  const sit = u => u.ativo === false ? '<span class="sit bloq">Bloqueado</span>' : u.trocarSenha === true ? '<span class="sit troca">Aguardando 1º acesso / troca de senha</span>' : '<span class="sit ativo">Ativo</span>';
  $('#usuLista').innerHTML = usuarios.length ? `<table class="usu"><thead><tr><th>Nome</th><th>E-mail</th><th>Perfil</th><th>Situação</th><th>Ações</th></tr></thead><tbody>${usuarios.map(u => `<tr data-uid="${esc(u.uid)}">
    <td>${esc(u.nome || '—')}${u.uid === eu ? ' <span class="peq">(você)</span>' : ''}</td><td>${esc(u.email || '')}</td><td>${u.perfil === 'admin' ? 'Administrador' : 'Usuário'}</td><td>${sit(u)}</td>
    <td>${u.uid === eu ? '<span class="peq">—</span>' : `<button data-acao="senha" title="Volta a senha para a senha padrão digitada acima; no próximo acesso a pessoa cria outra">🔑 Voltar senha ao padrão</button>
      <button data-acao="bloq">${u.ativo === false ? '✔ Liberar' : '⛔ Bloquear'}</button>
      <button data-acao="perfil">${u.perfil === 'admin' ? '↓ Tornar usuário' : '↑ Tornar administrador'}</button>
      <button data-acao="excluir" class="perigo">🗑 Excluir</button>`}</td></tr>`).join('')}</tbody></table>` : '<div class="vazio">Nenhum acesso ainda.</div>';
}
function ligarUsuarios() {
  if (!$('#cardUsuarios')) return;
  const senhaPadrao = () => ($('#usuSenhaPadrao').value || '').trim();
  const erroFn = e => (e && e.message ? String(e.message).replace(/^.*?:\s*/, '') : String(e));
  const exigeSenha = () => { if (senhaPadrao().length < 8) { toast('Digite a senha padrão (mínimo 8 caracteres) no campo “Senha padrão”.', 6000); $('#usuSenhaPadrao').focus(); return false; } return true; };
  $('#usuCriar').onclick = async () => {
    const nome = $('#usuNome').value.trim(), email = $('#usuEmail').value.trim();
    if (!nome || !email) { toast('Preencha o nome e o e-mail.', 5000); return; }
    if (!exigeSenha()) return;
    $('#usuCriar').disabled = true;
    try {
      await store.criarUsuario({ nome, email, perfil: $('#usuPerfil').value, senha: senhaPadrao() });
      $('#usuNome').value = ''; $('#usuEmail').value = '';
      toast(`Acesso criado para ${nome}. Passe a ele o e-mail e a senha padrão: no primeiro acesso ele cria a senha dele.`, 9000);
      await carregarUsuarios();
    } catch (e) { toast('Não consegui criar o acesso: ' + erroFn(e), 9000); }
    finally { $('#usuCriar').disabled = false; }
  };
  $('#usuLista').onclick = async ev => {
    const b = ev.target.closest('button[data-acao]'); if (!b) return;
    const uid = b.closest('tr').dataset.uid, u = usuarios.find(x => x.uid === uid); if (!u) return;
    const nome = u.nome || u.email;
    try {
      if (b.dataset.acao === 'senha') {
        if (!exigeSenha()) return;
        if (!await confirmar(`Voltar a senha de <b>${esc(nome)}</b> para a <b>senha padrão</b>?<br>No próximo acesso ele será obrigado a criar uma senha nova.`, 'Voltar ao padrão')) return;
        await store.redefinirSenha({ uid, senha: senhaPadrao() }); toast(`Senha de ${nome} voltou ao padrão.`, 6000);
      } else if (b.dataset.acao === 'bloq') {
        const bloquear = u.ativo !== false;
        if (bloquear && !await confirmar(`Bloquear o acesso de <b>${esc(nome)}</b>? Ele não consegue mais entrar até você liberar.`, 'Bloquear')) return;
        await store.definirAcesso({ uid, ativo: !bloquear }); toast(bloquear ? `${nome} bloqueado.` : `${nome} liberado.`);
      } else if (b.dataset.acao === 'perfil') {
        const novo = u.perfil === 'admin' ? 'usuario' : 'admin';
        if (!await confirmar(`Tornar <b>${esc(nome)}</b> ${novo === 'admin' ? '<b>administrador</b> (vê Usuários e Auditoria)' : '<b>usuário comum</b>'}?`, 'Confirmar')) return;
        await store.definirAcesso({ uid, perfil: novo }); toast('Perfil alterado.');
      } else if (b.dataset.acao === 'excluir') {
        if (!await confirmar(`<b>Excluir</b> o acesso de <b>${esc(nome)}</b>? Isso não dá para desfazer (o histórico da auditoria continua).`, 'Excluir')) return;
        await store.excluirUsuario({ uid }); toast(`Acesso de ${nome} excluído.`);
      }
      await carregarUsuarios();
    } catch (e) { toast('Não consegui: ' + erroFn(e), 9000); }
  };
}

let audDados = [], audFiltrados = [];
async function carregarAuditoria() {
  if (!state.admin || !store.listarAuditoria) return;
  $('#audResumo').textContent = 'Carregando…';
  try { audDados = await store.listarAuditoria(1000); } catch (e) { $('#audResumo').textContent = ''; $('#audLista').innerHTML = `<div class="vazio">Não consegui carregar a auditoria (${esc((e && (e.code || e.message)) || e)}).</div>`; return; }
  const pessoas = [...new Map(audDados.map(x => [x.uid, x.nome || x.email || x.uid])).entries()].sort((p, q) => p[1].localeCompare(q[1], 'pt-BR'));
  const acoes = [...new Set(audDados.map(x => x.acao.replace(/ \(\d+ de uma vez\)$/, '')))].sort((p, q) => p.localeCompare(q, 'pt-BR'));
  const mantem = (sel, v) => { sel.value = v; if (sel.value !== v) sel.value = ''; };
  const p0 = $('#audPessoa').value, a0 = $('#audAcao').value;
  $('#audPessoa').innerHTML = '<option value="">Todas</option>' + pessoas.map(([id, n]) => `<option value="${esc(id)}">${esc(n)}</option>`).join('');
  $('#audAcao').innerHTML = '<option value="">Todas</option>' + acoes.map(x => `<option value="${esc(x)}">${esc(x)}</option>`).join('');
  mantem($('#audPessoa'), p0); mantem($('#audAcao'), a0);
  renderAuditoria();
}
function renderAuditoria() {
  const de = $('#audDe').value, ate = $('#audAte').value, pe = $('#audPessoa').value, ac = $('#audAcao').value, q = semAcento($('#audBusca').value.trim());
  const dia = x => { const d = new Date(x.quando); return isNaN(d) ? '' : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  audFiltrados = audDados.filter(x => (!de || dia(x) >= de) && (!ate || dia(x) <= ate) && (!pe || x.uid === pe) && (!ac || x.acao.startsWith(ac)) && (!q || semAcento(`${x.nome} ${x.email} ${x.acao} ${x.detalhe}`).includes(q)));
  $('#tituloAud').textContent = `— ${audFiltrados.length} registro(s)`;
  $('#audResumo').textContent = `Mostrando ${audFiltrados.length} de ${audDados.length} registros (os 1000 mais recentes). Os registros não podem ser editados nem apagados pelo programa.`;
  $('#audLista').innerHTML = audFiltrados.length ? `<table class="aud"><thead><tr><th>Data / hora</th><th>Pessoa</th><th>Ação</th><th>Detalhe</th></tr></thead><tbody>${audFiltrados.slice(0, 500).map(x => `<tr><td class="q">${esc(dataHora(x.quando))}</td><td>${esc(x.nome || x.email || x.uid)}<div class="peq">${esc(x.email || '')}</div></td><td>${esc(x.acao)}</td><td>${esc(x.detalhe || '')}</td></tr>`).join('')}</tbody></table>${audFiltrados.length > 500 ? '<div class="peq" style="margin-top:6px">Mostrando os 500 primeiros; use os filtros ou baixe o Excel para ver todos.</div>' : ''}` : '<div class="vazio">Nenhum registro com esses filtros.</div>';
}
function ligarAuditoria() {
  if (!$('#cardAuditoria')) return;
  for (const id of ['#audDe', '#audAte', '#audPessoa', '#audAcao']) $(id).onchange = renderAuditoria;
  $('#audBusca').oninput = renderAuditoria;
  $('#audAtualizar').onclick = carregarAuditoria;
  $('#audBaixar').onclick = async () => {
    if (!audFiltrados.length) { toast('Não há registros para baixar com esses filtros.'); return; }
    const filtros = [$('#audDe').value && 'de ' + $('#audDe').value, $('#audAte').value && 'até ' + $('#audAte').value, $('#audPessoa').value && 'pessoa: ' + $('#audPessoa').selectedOptions[0].textContent, $('#audAcao').value && 'ação: ' + $('#audAcao').value, $('#audBusca').value && 'busca: ' + $('#audBusca').value].filter(Boolean);
    const buf = await gerarAuditoria(ExcelJS, audFiltrados, `${audFiltrados.length} registro(s)${filtros.length ? ' · ' + filtros.join(' · ') : ''} · gerado em ${new Date().toLocaleString('pt-BR')}`);
    await salvarArquivo(buf, `auditoria_iseo_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };
}

// =====================================================================
// INÍCIO
// =====================================================================
// ===== Decêndio (P3): previsto, executada, efetivo e média até o dia 10, 20 e fim do mês =====
const fmtVirg = (n, d = 1) => (Number.isFinite(n) ? n.toFixed(d).replace('.', ',') : '—');
const decChave = (mes, k) => `iseo:dec:${mes}:${k}`;
function decEfetivoSalvo(mes, k) { try { const v = localStorage.getItem(decChave(mes, k)); return v ? Number(v) : 0; } catch (e) { return 0; } }
// Efetivo voluntário: digitado à mão (nem todos da tabela tiram ISEO). Cada número digitado vale daquele período em diante
// (meses seguintes inclusive) até você digitar outro. Meses anteriores ao lançamento não mudam.
const DEC_EF_RE = /^iseo:dec:(\d{4}-\d{2}):(\d\d)$/;
function decEfetivoSerie(mes, k) {
  const alvo = `${mes}-${k}`; let melhor = null;
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const ch = localStorage.key(i), m = ch && DEC_EF_RE.exec(ch); if (!m) continue;
      const pos = `${m[1]}-${m[2]}`, v = Number(localStorage.getItem(ch)) || 0;
      if (v && pos <= alvo && (!melhor || pos > melhor.pos)) melhor = { pos, mes: m[1], k: m[2], v };
    }
  } catch (e) {}
  return melhor;
}
const efetivoDec = (mes, p) => { const s = decEfetivoSerie(mes, p.ate.slice(8)); return s ? s.v : 0; };
// Guarda também na nuvem (documento config/decendio), para não se perder ao trocar de navegador/computador.
const decChavesLocais = () => { const r = []; try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith('iseo:dec:') && k !== 'iseo:dec:ultimo') r.push(k); } } catch (e) {} return r; };
let decAvisouNuvem = false;
async function decParaNuvem() {
  if (!store.saveDec) return;
  try { await store.saveDec(decChavesLocais().map(k => ({ k, v: localStorage.getItem(k) }))); }
  catch (e) { if (!decAvisouNuvem) { decAvisouNuvem = true; toast('Não consegui guardar o efetivo e o formulário na nuvem; ficaram só neste navegador.', 8000); } }
}
async function decDaNuvem() {
  if (!store.getDec) return;
  try {
    const l = await store.getDec();
    if (l === null) { await decParaNuvem(); return; }   // primeira vez: sobe o que já existe neste navegador
    decChavesLocais().forEach(k => localStorage.removeItem(k));
    l.forEach(x => { if (x && x.k && String(x.k).startsWith('iseo:dec:')) localStorage.setItem(x.k, String(x.v)); });
  } catch (e) {}
}
function dadosDecendio() {
  const mes = ($('#dcMes') && $('#dcMes').value) || mesCotas();
  const cs = cotasMes(mes);
  return { mes, cs, per: L.datasDecendio(mes).map(ate => ({ ate, r: L.decendio(state.escalas, cs, state.taxas, mes, ate) })) };
}
function textoDecendio(mes, p) {
  const dia = L.fmtDataBR(p.ate);
  const ef = efetivoDec(mes, p);
  return `P3 — DECÊNDIO (acumulado de 01/${mes.slice(5, 7)}/${mes.slice(0, 4)} até ${dia})\n` +
    `ISEO PREVISTA: ${p.r.previstoMes} VRTE\n` +
    `ISEO EXECUTADA: ${p.r.executada.vrte} VRTE\n` +
    `EFETIVO VOLUNTÁRIO PARA ISEO: ${ef || '(não informado)'}\n` +
    `MÉDIA DE ISEO/ME: ${ef ? `${fmtVirg(p.r.executada.vrte / ef)} VRTE por militar (${fmtVirg(p.r.executada.n / ef)} escalas por militar)` : '(informe o efetivo)'}`;
}
// ----- formulário da P3 (Google Forms "DECÊNDIO ISEO"): abre já preenchido; quem envia é o usuário -----
const DC_FORM = 'https://docs.google.com/forms/d/e/1FAIpQLSf2-rAqF0TYMkWNSLQnfmj8apOUDLW3taNSKaGtdJ2f3Rox3g/viewform';
const DC_CAMPOS = { resp: '696117486', ano: '2039376402', mes: '1650234088', dec: '1195566079', sub: '834283749', previsto: '1072060820', executada: '1027962053', efetivo: '577510120', media: '276340319' };
const MESES_FORM = ['JANEIRO', 'FEVEREIRO', 'MARÇO', 'ABRIL', 'MAIO', 'JUNHO', 'JULHO', 'AGOSTO', 'SETEMBRO', 'OUTUBRO', 'NOVEMBRO', 'DEZEMBRO'];
const DEC_FORM = ['1º DECÊNDIO (1 a 10)', '2º DECÊNDIO (1 a 20)', '3º DECÊNDIO (1 a 31)'];
const dcCfg = () => { let c = {}; try { c = JSON.parse(localStorage.getItem('iseo:dec:form') || '{}') || {}; } catch (e) {} return { email: c.email || '', resp: c.resp || '', sub: c.sub || '1ª CIA', media: c.media || 'escalas' }; };
// valores que vão no formulário da P3 (usados no link preenchido e no envio direto)
function valoresFormDecendio(mes, p, i) {
  const c = dcCfg(), ef = efetivoDec(mes, p);
  return {
    email: c.email, resp: c.resp, ano: mes.slice(0, 4), mes: MESES_FORM[+mes.slice(5, 7) - 1], dec: DEC_FORM[i], sub: c.sub,
    previsto: p.r.previstoMes, executada: p.r.executada.vrte, efetivo: ef || '',
    media: ef ? fmtVirg(c.media === 'vrte' ? p.r.executada.vrte / ef : p.r.executada.n / ef, 2) : '',
  };
}
function urlFormDecendio(mes, p, i) {
  const v = valoresFormDecendio(mes, p, i), q = new URLSearchParams({ usp: 'pp_url' });
  if (v.email) q.set('emailAddress', v.email);
  for (const k of Object.keys(DC_CAMPOS)) if (v[k] !== '' && v[k] != null) q.set('entry.' + DC_CAMPOS[k], String(v[k]));
  return DC_FORM + '?' + q.toString();
}
const decEnvChave = (mes, i) => `iseo:dec:env:${mes}:${i}`;
const decEnviadoEm = (mes, i) => { try { return localStorage.getItem(decEnvChave(mes, i)) || ''; } catch (e) { return ''; } };
// Marca de "já enviei" (o programa não sabe se você enviou no Google; é você quem marca)
function decMarcarEnviado(mes, i, marcar) {
  try { if (marcar) localStorage.setItem(decEnvChave(mes, i), new Date().toISOString()); else localStorage.removeItem(decEnvChave(mes, i)); } catch (er) {}
  decParaNuvem();
  auditar(marcar ? 'Marcou o decêndio como enviado à P3' : 'Desmarcou o envio do decêndio à P3', `${mes} · ${DEC_FORM[i]}`);
}
// lembrete: começa no dia 11 (1º decêndio), 21 (2º) e 1º (3º, do mês anterior). Se esse dia cair em sábado, domingo ou feriado,
// o aviso começa no próximo dia útil. Dura 5 dias a partir do início.
function lembreteDecendio() {
  const h = new Date(), pad = n => String(n).padStart(2, '0');
  const iso = dt => `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
  const hoje = iso(h), y = h.getFullYear(), m = h.getMonth() + 1;
  const mapa = L.mapaFeriados([y - 1, y, y + 1], state.feriados || {});
  const util = dt => !L.infoDia(iso(dt), mapa).vermelha;
  const cands = [
    { base: new Date(y, m - 1, 11), mes: `${y}-${pad(m)}`, i: 0 },
    { base: new Date(y, m - 1, 21), mes: `${y}-${pad(m)}`, i: 1 },
    { base: new Date(y, m - 1, 1), mes: m === 1 ? `${y - 1}-12` : `${y}-${pad(m - 1)}`, i: 2 },
  ];
  for (const c of cands) {
    let ini = new Date(c.base); while (!util(ini)) ini.setDate(ini.getDate() + 1);
    const fim = new Date(ini); fim.setDate(fim.getDate() + 4);
    if (hoje >= iso(ini) && hoje <= iso(fim) && !decEnviadoEm(c.mes, c.i)) return { mes: c.mes, i: c.i };
  }
  return null;
}
function pintarLembreteDecendio() {
  const box = $('#dcLembrete'), l = lembreteDecendio();
  const link = document.querySelector('#menu a[data-sec="cardDecendio"]');
  if (link) { let b = link.querySelector('.bdg'); if (l && !b) { b = document.createElement('span'); b.className = 'bdg pisca'; b.textContent = '!'; link.appendChild(b); } else if (!l && b) b.remove(); link.classList.toggle('pisca-item', !!l); }
  const topo = $('#dcAlertaTopo');
  if (topo) {
    if (l && state.admin) { topo.style.display = 'block'; topo.innerHTML = `<b>ENVIAR O ${DEC_FORM[l.i]} DE ${MESES_FORM[+l.mes.slice(5, 7) - 1]}/${l.mes.slice(0, 4)} À P3</b><span>Clique para abrir o formulário já preenchido.</span>`; topo.dataset.dcir = l.mes; }
    else { topo.style.display = 'none'; topo.innerHTML = ''; }
  }
  if (!box) return;
  if (!l) { box.innerHTML = ''; return; }
  box.innerHTML = `<div class="dc-lemb pisca-faixa">📨 <span><b>Falta enviar o ${DEC_FORM[l.i]}</b> de <b>${MESES_FORM[+l.mes.slice(5, 7) - 1]}/${l.mes.slice(0, 4)}</b> à P3.</span>${$('#dcMes').value === l.mes ? '' : `<button class="mini" data-dcir="${l.mes}">Ir para esse mês</button>`}</div>`;
}

function renderDecendio() {
  const box = $('#dcConteudo'); if (!box) return;
  if (!$('#dcMes').value) $('#dcMes').value = mesCotas();
  const { mes, per } = dadosDecendio();
  const cab = per.map((p, i) => `<th>Até ${L.fmtDataBR(p.ate).slice(0, 5)}${i < 2 ? '' : ' <span class="peq">(fim do mês)</span>'}</th>`).join('');
  const linha = (rot, f, dica = '') => `<tr><th title="${esc(dica)}">${rot}</th>${per.map(p => `<td>${f(p)}</td>`).join('')}</tr>`;
  const efOf = p => efetivoDec(mes, p);
  const tab = `<table class="dec"><thead><tr><th></th>${cab}</tr></thead><tbody>` +
    linha('ISEO PREVISTA <span class="peq">(VRTE do mês)</span>', p => `<b>${p.r.previstoMes}</b>${p.r.aReceber ? `<div class="peq">já recebido até a data: ${p.r.previsto}<br>chega depois: ${p.r.aReceber}</div>` : ''}`, 'Total de VRTE da cota no mês. Embaixo: quanto já tinha chegado até a data e quanto chega depois.') +
    linha('ISEO EXECUTADA <span class="peq">(VRTE)</span>', p => `<b>${p.r.executada.vrte}</b><div class="peq">${p.r.executada.n} escalas${Object.keys(p.r.executada.porHoras).length ? ' · ' + Object.keys(p.r.executada.porHoras).sort((x, y) => x - y).map(h => (+h ? h + ' h' : 'sem hora') + ': ' + p.r.executada.porHoras[h]).join(' · ') : ''}</div>`, 'Soma do VRTE dos militares escalados do dia 1 até a data.') +
    linha('EFETIVO VOLUNTÁRIO PARA ISEO', p => { const k = p.ate.slice(8), proprio = decEfetivoSalvo(mes, k), s = decEfetivoSerie(mes, k), ant = s && !proprio ? s : null; return `<input type="number" min="0" class="entra dc-ef" style="width:80px;text-align:center" data-k="${k}" value="${proprio || ''}" placeholder="${ant ? ant.v : 'digite'}"><div class="peq">${proprio ? 'digitado por você (vale daqui para frente)' : ant ? `mantido do último lançamento (${ant.v})` : '<span class="erro">digite o efetivo</span>'}</div>`; }, 'Digite quantos militares estão autorizados a tirar ISEO. O número fica salvo e se repete nos períodos e meses seguintes, até você digitar outro.') +
    linha('MÉDIA DE ISEO/ME', p => { const ef = efOf(p); return ef ? `<b>${fmtVirg(p.r.executada.vrte / ef)}</b> <span class="peq">VRTE por militar</span><div class="peq">${fmtVirg(p.r.executada.n / ef)} escalas por militar</div>` : '<span class="peq">informe o efetivo</span>'; }, 'Executada ÷ efetivo. Mostro o resultado em VRTE (fórmula da P3) e em quantidade de escalas.') +
    `<tr class="dc-cp"><th></th>${per.map((p, i) => { const env = decEnviadoEm(mes, i); return `<td><button class="mini prim dc-btn-main" data-dcform="${i}" title="Abre o formulário da P3 já preenchido. Nada é enviado sozinho: você confere e clica em Enviar.">📨 Abrir formulário preenchido</button><div style="margin-top:5px">${env ? `<div class="peq" style="color:#2e7d32">✓ marcado como enviado em ${esc(new Date(env).toLocaleString('pt-BR'))}</div><button class="mini" data-dcdesm="${i}">desfazer</button>` : `<button class="mini" data-dcjaenv="${i}" title="Use depois de enviar o formulário no Google. Faz o aviso piscante parar.">✓ Já enviei</button>`}</div></td>`; }).join('')}</tr></tbody></table>`;
  // remessas de VRTE: o que já tinha chegado em cada data
  const rem = per[0].r.remessas;
  const tabRem = rem.length ? `<table class="dec"><thead><tr><th>Remessa de VRTE</th><th>Recebida em</th><th>VRTE</th>${per.map(p => `<th>Até ${L.fmtDataBR(p.ate).slice(0, 5)}</th>`).join('')}</tr></thead><tbody>` +
    [...rem].sort((x, y) => (x.data || '0').localeCompare(y.data || '0')).map(x => `<tr><td class="esq">${esc(x.cota)}${x.i ? ` <span class="peq">(acrésc. ${x.i})</span>` : ''}</td><td>${x.data ? esc(L.fmtDataBR(x.data)) : '<span class="erro">⚠ sem data</span>'}</td><td>${x.vrte}</td>${per.map(p => `<td>${!x.data ? '<span class="peq">conta (sem data)</span>' : x.data <= p.ate ? '<span class="ok">✓ já recebida</span>' : '<span class="peq">ainda não</span>'}</td>`).join('')}</tr>`).join('') + '</tbody></table>' : '<div class="vazio">Nenhum VRTE recebido lançado neste mês nas cotas.</div>';
  // avisos
  const r0 = per[2].r, av = [];
  if (r0.semDataN) av.push(`${r0.semDataN} remessa(s) de VRTE (${r0.semDataVrte} VRTE) estão <b>sem data de recebimento</b>: contam como recebidas desde o início do mês. Abra “Cotas de ISEO” e informe a data.`);
  if (r0.semHorasN) av.push(`${r0.semHorasN} lançamento(s) estão em escala <b>sem carga horária</b> (6/8/12 h) e valem 0 VRTE.`);
  if (r0.semDataEscN) av.push(`${r0.semDataEscN} militar(es) escalados <b>sem data</b> não entram em nenhum período.`);
  const semCota = r0.exCota._sem; if (semCota) av.push(`${semCota.n} lançamento(s) estão em escalas <b>sem cota</b> (${semCota.vrte} VRTE): entram na executada, mas não debitam de nenhuma cota.`);
  pintarLembreteDecendio();
  box.innerHTML = tab + (av.length ? `<div class="aviso" style="margin-top:10px">${av.map(t => '⚠ ' + t).join('<br>')}</div>` : '<div class="peq" style="margin-top:8px">✓ Sem pendências nos dados deste mês.</div>') +
    `<h3 style="margin:16px 0 6px;font-size:14px">Remessas de VRTE e o que já tinha chegado em cada data</h3>` + tabRem +
    `<div class="peq" style="margin-top:8px">Os valores são <b>acumulados desde o dia 1</b>. “Previsto” é o total do mês (como a P3 pede); o quadro abaixo mostra o que já tinha chegado em cada data. Executada = VRTE dos militares escalados (data da escala) até o dia. O efetivo voluntário é o número que você digita: ele fica salvo e se repete nos períodos e meses seguintes até você digitar outro.</div>`;
}
function ligarDecendio() {
  const mes = $('#dcMes'); if (!mes) return;
  mes.addEventListener('change', renderDecendio);
  $('#dcConteudo').addEventListener('change', e => {
    if (!e.target.classList.contains('dc-ef')) return;
    const m = $('#dcMes').value, v = Math.max(0, Math.round(Number(e.target.value)) || 0);
    try { if (v) localStorage.setItem(decChave(m, e.target.dataset.k), String(v)); else localStorage.removeItem(decChave(m, e.target.dataset.k)); } catch (er) {}
    decParaNuvem();
    renderDecendio();
  });
  // dados do formulário da P3
  const c0 = dcCfg(); $('#dcEmail').value = c0.email; $('#dcResp').value = c0.resp; $('#dcSub').value = c0.sub; $('#dcMedia').value = c0.media;
  const salvarCfg = () => { try { localStorage.setItem('iseo:dec:form', JSON.stringify({ email: $('#dcEmail').value.trim(), resp: $('#dcResp').value.trim(), sub: $('#dcSub').value, media: $('#dcMedia').value })); } catch (er) {} decParaNuvem(); };
  ['#dcEmail', '#dcResp', '#dcSub', '#dcMedia'].forEach(s => $(s).addEventListener('change', salvarCfg));
  $('#dcAlertaTopo').addEventListener('click', () => { const m = $('#dcAlertaTopo').dataset.dcir; if (m) $('#dcMes').value = m; const l = document.querySelector('#menu a[data-sec="cardDecendio"]'); if (l) l.click(); renderDecendio(); });
  $('#dcLembrete').addEventListener('click', e => { const b = e.target.closest('[data-dcir]'); if (b) { $('#dcMes').value = b.dataset.dcir; renderDecendio(); } });
  $('#dcConteudo').addEventListener('click', async e => {
    const je = e.target.closest('[data-dcjaenv]'), ds = e.target.closest('[data-dcdesm]');
    if (je || ds) { decMarcarEnviado($('#dcMes').value, +(je || ds).dataset[je ? 'dcjaenv' : 'dcdesm'], !!je); renderDecendio(); return; }
    const f = e.target.closest('[data-dcform]');
    if (f) {
      const d = dadosDecendio(), i = +f.dataset.dcform, p = d.per[i], c = dcCfg();
      if (!c.email || !c.resp) { $('#dcFormCfg').open = true; toast('Preencha primeiro o seu e-mail e o responsável (em “Dados do formulário da P3”).', 6000); $('#dcEmail').focus(); return; }
      if (!efetivoDec(d.mes, p) && !(await confirmar('O <b>efetivo voluntário</b> ainda não foi digitado. Abrir o formulário mesmo assim, com efetivo e média em branco?', 'Abrir assim mesmo'))) return;
      window.open(urlFormDecendio(d.mes, p, i), '_blank', 'noopener');
      auditar('Abriu o formulário da P3 (decêndio)', `${d.mes} · ${DEC_FORM[i]}`);
      return;
    }
    const b = e.target.closest('[data-dccopiar]'); if (!b) return;
    const d = dadosDecendio(), p = d.per[+b.dataset.dccopiar], t = textoDecendio(d.mes, p);
    try { await navigator.clipboard.writeText(t); toast('Texto copiado.'); } catch (er) { window.prompt('Copie o texto (Ctrl+C):', t); }
    auditar('Copiou texto do decêndio (P3)', `${d.mes} até ${L.fmtDataBR(p.ate)}`);
  });
}

// Minimizar quadros (1 a 4): fica só o título; lembra a escolha neste navegador
function ligarMinimizar() {
  const ids = ['cardEscalas', 'cardCotas', 'cardProg', 'cardRelatorio', 'cardDecendio', 'cardControle', 'cardHorarios', 'cardUsuarios', 'cardAuditoria', 'cardDispensas'];
  let min = {};
  try { min = JSON.parse(localStorage.getItem('iseo:min') || '{}') || {}; } catch (e) {}
  const salvar = () => { try { localStorage.setItem('iseo:min', JSON.stringify(min)); } catch (e) {} };
  const aplicar = (card, b) => {
    const m = !!min[card.id] && document.body.classList.contains('todos');
    card.classList.toggle('min', m);
    b.textContent = m ? '＋ Expandir' : '— Minimizar';
    b.setAttribute('aria-expanded', String(!m));
  };
  const botoes = [];
  for (const id of ids) {
    const card = document.getElementById(id); if (!card) continue;
    const h2 = card.querySelector('h2'); if (!h2) continue;
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'mini btn-min';
    h2.appendChild(b); botoes.push([card, b]);
    const alternar = () => { if (!document.body.classList.contains('todos')) return; min[id] = !min[id]; salvar(); aplicar(card, b); };
    b.addEventListener('click', e => { e.stopPropagation(); alternar(); });
    h2.addEventListener('dblclick', alternar);
    aplicar(card, b);
  }
  // ===== menu lateral: uma seção por vez, ou "Expandir todos" =====
  const SECS = [['cardProg', 'Programação semanal', 0, '📅', '#3b82f6'], ['cardEscalas', 'Escalas adicionadas', 0, '📋', '#8b5cf6'], ['cardCotas', 'Cotas de ISEO', 0, '📊', '#10b981'], ['cardRelatorio', 'Relatório (CI P4)', 0, '📄', '#f59e0b'], ['cardDecendio', 'Decêndio (P3)', 1, '🗓️', '#0ea5e9'], ['cardControle', 'Conferência (E-DOCS)', 0, '✅', '#14b8a6'], ['cardHorarios', 'Conferência de horários', 1, '⏱️', '#ef6c4a'], ['cardUsuarios', 'Usuários e acessos', 1, '👥', '#6366f1'], ['cardAuditoria', 'Auditoria', 1, '🔍', '#64748b'], ['cardDispensas', 'Controle de Dispensas', 2, '🔒', '#cbd5e1']];
  let secao = 'cardProg';
  try { secao = localStorage.getItem('iseo:secao') || 'cardProg'; } catch (e) {}
  if (secao !== 'todos' && !SECS.some(s => s[0] === secao)) secao = 'cardProg';
  const menu = document.getElementById('menu'), btnTodos = document.getElementById('btnTodos');
  const salvarSecao = () => { try { localStorage.setItem('iseo:secao', secao); } catch (e) {} };
  const mostrar = () => {
    const todos = secao === 'todos';
    const efetiva = (!state.admin && SECS.some(s => s[0] === secao && s[2])) ? 'cardProg' : secao; // quem não é administrador nunca cai numa seção de administrador
    document.body.classList.toggle('todos', todos);
    for (const [id] of SECS) { const c = document.getElementById(id); if (c) { c.dataset.nav = '1'; c.classList.toggle('ativa', todos || id === efetiva); } }
    menu.querySelectorAll('a').forEach(x => x.classList.toggle('ativo', !todos && x.dataset.sec === efetiva));
    for (const [card, b] of botoes) aplicar(card, b);
    menu.querySelectorAll('a[data-soon]').forEach(x => { x.setAttribute('aria-disabled', state.admin ? 'false' : 'true'); x.title = state.admin ? '' : 'Em breve — disponível só para o administrador por enquanto'; }); // cinza e sem função para quem não é administrador
    if (btnTodos) btnTodos.textContent = todos ? '▣ Uma seção por vez' : '⤢ Expandir todos';
    if (state.admin) {
      carregarHorarios();
      if (todos || efetiva === 'cardUsuarios') carregarUsuarios();
      if (todos || efetiva === 'cardAuditoria') carregarAuditoria();
    }
  };
  atualizarMenu = () => mostrar();
  if (menu) {
    menu.innerHTML = SECS.map((s, i) => `<a data-sec="${s[0]}"${s[2] === 1 ? ' data-admin="1"' : ''}${s[2] === 2 ? ' data-soon="1"' : ''} role="button" tabindex="0"><span class="ic" style="background:${s[4]}">${s[3]}</span><span class="rot">${s[1]}${s[2] === 2 ? '<small class="dev">(em desenvolvimento)</small>' : ''}</span></a>`).join('');
    const ir = a => {
      if (a.dataset.soon && !state.admin) return; // botão cinza: "em breve"
      const id = a.dataset.sec;
      if (secao === 'todos') { const c = document.getElementById(id); if (c) { min[id] = false; salvar(); mostrar(); c.scrollIntoView({ behavior: 'smooth', block: 'start' }); } return; }
      secao = id; salvarSecao(); mostrar(); window.scrollTo({ top: 0 });
    };
    menu.addEventListener('click', e => { const a = e.target.closest('a[data-sec]'); if (a) ir(a); });
    menu.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.dataset.sec) { e.preventDefault(); ir(e.target); } });
  }
  if (btnTodos) btnTodos.addEventListener('click', () => {
    if (secao === 'todos') { secao = 'cardProg'; }
    else { secao = 'todos'; for (const [c] of botoes) min[c.id] = false; salvar(); }
    salvarSecao(); mostrar(); window.scrollTo({ top: 0 });
  });
  mostrar();
}

// Cartão da pessoa logada, no rodapé do menu: letra inicial, nome e perfil.
function pintarUsuario(nome, perfilTxt, email) {
  const card = $('#usrCard'); if (!card) return;
  if (!nome) { card.style.display = 'none'; return; }
  const ini = (String(nome).trim().match(/[A-Za-zÀ-ÿ0-9]/) || ['?'])[0];
  $('#avatar').textContent = ini;
  $('#usuario').textContent = nome; $('#usuario').title = email || '';
  $('#usrPerfil').textContent = perfilTxt; $('#usrPerfil').style.display = perfilTxt ? '' : 'none';
  card.style.display = 'flex';
}

async function iniciar() {
  ligarEventos(); ligarProg(); ligarHorarios(); ligarDecendio(); ligarUsuarios(); ligarAuditoria();
  ligarDesfazer();
  ligarMinimizar();
  if (!firebaseConfig) {
    $('#modo').textContent = 'Dados salvos neste navegador'; { const sb = $('#statusBox'); if (sb) sb.classList.add('local'); }
    const status = (est, quando) => {
      const el = $('#nuvem'); if (!el) return;
      const hora = quando ? new Date(quando).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '';
      const t = { off: ['💾 só neste computador', 'A sincronização com a nuvem não está disponível nesta visita. Faça cópias com “💾 Baixar cópia dos dados”.'],
        ok: ['☁ salvo na nuvem' + (hora ? ' às ' + hora : ''), 'Seus dados estão guardados na sua conta do Claude e aparecem em qualquer computador.'],
        pendente: ['☁ enviando…', 'Salvando na nuvem.'], enviando: ['☁ enviando…', 'Salvando na nuvem.'],
        erro: ['⚠ nuvem sem conexão', 'Os dados estão salvos neste computador, mas a nuvem não respondeu. Recarregue a página (F5) quando a internet voltar.'],
        pausada: ['⏸ nuvem pausada', 'Você escolheu manter este computador; nada está sendo enviado nesta visita. Recarregue a página para escolher de novo.'] }[est];
      el.textContent = t[0]; el.title = t[1]; el.style.display = '';
    };
    store = envolverStore(await sincronizar(criarLocal(), { status, toast, confirmar }));
    await carregar(); renderTudo();
    return;
  }
  $('#modo').textContent = 'Dados compartilhados na nuvem'; { const sb = $('#statusBox'); if (sb) sb.title = 'Os dados ficam no Firebase: o que uma pessoa altera aparece para todas.'; }
  $('#principal').querySelectorAll('section').forEach(s => (s.style.display = 'none'));
  $('#bloqueio').style.display = '';
  try {
    store = envolverStore(await criarNuvem(firebaseConfig));
  } catch (e) { toast('Não consegui conectar ao Firebase: ' + e.message, 10000); return; }
  const { auth, A } = store;
  const traduz = c => ({
    'auth/invalid-credential': 'E-mail ou senha incorretos.', 'auth/wrong-password': 'E-mail ou senha incorretos.', 'auth/user-not-found': 'E-mail ou senha incorretos.',
    'auth/invalid-email': 'Esse e-mail não parece certo. Confira e tente de novo.', 'auth/too-many-requests': 'Muitas tentativas. Espere alguns minutos e tente de novo.',
    'auth/network-request-failed': 'Sem conexão com a internet. Confira e tente de novo.', 'auth/user-disabled': 'Este acesso foi desativado pelo administrador.',
    'auth/missing-password': 'Digite a senha.',
  }[c] || 'Não foi possível entrar (' + c + ').');
  const erroLogin = (t, ok) => { const el = $('#loginErro'); el.textContent = t; el.className = ok ? 'ok' : 'erro'; };
  $('#loginEsqueci').onclick = async ev => {
    ev.preventDefault(); const em = $('#loginEmail').value.trim();
    if (!em) { erroLogin('Digite o seu e-mail acima e clique de novo em “Esqueci minha senha”.'); return; }
    try { await A.sendPasswordResetEmail(auth, em); erroLogin('Enviei um e-mail para ' + em + ' com o link para criar uma senha nova. Veja também a caixa de spam.', true); }
    catch (e) { erroLogin(traduz(e.code || '')); }
  };
  $('#copiarUid').onclick = async () => { try { await navigator.clipboard.writeText($('#meuUid').textContent); toast('Código copiado.'); } catch (e) { toast('Selecione o código e copie com Ctrl+C.'); } };
  // alteração feita por outra pessoa: recarrega e redesenha (espera um instante e não mexe enquanto há uma janela aberta)
  let tRemoto = null;
  const aoMudarRemoto = () => {
    clearTimeout(tRemoto);
    tRemoto = setTimeout(async () => {
      if (document.querySelector('dialog[open]') || hist.aplicando) { aoMudarRemoto(); return; }
      try { await carregar(); renderTudo(); toast('Dados atualizados: outra pessoa fez uma alteração.', 4000); } catch (e) { /* tenta na próxima */ }
    }, 1500);
  };
  // qual das telas do quadro de acesso aparece: 'login' | 'troca' | 'semAcesso' | 'bloqueado' | '' (nenhuma = programa liberado)
  const tela = q => {
    $('#bloqueio').style.display = q ? '' : 'none';
    for (const [k, id] of [['login', 'loginBox'], ['troca', 'trocaSenha'], ['semAcesso', 'semAcesso'], ['bloqueado', 'acessoBloqueado']]) $('#' + id).style.display = k === q ? '' : 'none';
    $('#principal').querySelectorAll('section').forEach(s => (s.style.display = q ? 'none' : ''));
  };
  let senhaDigitada = '';
  $('#formLogin').onsubmit = async ev => {
    ev.preventDefault(); erroLogin(''); $('#btnLogin').disabled = true; senhaDigitada = $('#loginSenha').value;
    try { await A.signInWithEmailAndPassword(auth, $('#loginEmail').value.trim(), senhaDigitada); }
    catch (e) { erroLogin(traduz(e.code || '')); senhaDigitada = ''; }
    finally { $('#btnLogin').disabled = false; }
  };
  const sair = async () => { try { auditar('Saiu do sistema'); await descarregarAuditoria(); } catch (e) { /* ok */ } aud.eu = null; await A.signOut(auth); };
  $('#btnSair').onclick = sair; $('#semAcessoSair').onclick = sair; $('#trocaSair').onclick = sair; $('#bloqSair').onclick = sair;
  $('#formTroca').onsubmit = async ev => {
    ev.preventDefault();
    const erro = t => { $('#trocaErro').textContent = t; };
    const n1 = $('#novaSenha').value, n2 = $('#novaSenha2').value, user = auth.currentUser;
    if (n1.length < 8) { erro('A senha precisa ter pelo menos 8 caracteres.'); return; }
    if (n1 !== n2) { erro('As duas senhas não são iguais. Digite de novo.'); return; }
    if (senhaDigitada && n1 === senhaDigitada) { erro('A senha nova precisa ser diferente da senha padrão.'); return; }
    erro(''); $('#btnTroca').disabled = true;
    try {
      await A.updatePassword(user, n1);
      await store.marcarSenhaTrocada(user.uid);
      senhaDigitada = ''; $('#novaSenha').value = ''; $('#novaSenha2').value = '';
      await entrarNoPrograma(user, await store.meuPerfil(user.uid), 'Trocou a senha no primeiro acesso');
    } catch (e) {
      erro(e && e.code === 'auth/requires-recent-login' ? 'Por segurança, saia e entre de novo com a senha padrão para trocar a senha.' : e && e.code === 'auth/weak-password' ? 'Senha fraca demais. Use pelo menos 8 caracteres, com letras e números.' : 'Não consegui trocar a senha (' + ((e && (e.code || e.message)) || e) + ').');
    } finally { $('#btnTroca').disabled = false; }
  };
  const entrarNoPrograma = async (user, perfil, motivo) => {
    const admin = !!perfil && perfil.perfil === 'admin';
    state.admin = admin; document.body.classList.toggle('admin', admin);
    aud.eu = { uid: user.uid, email: user.email || '', nome: (perfil && perfil.nome) || '' };
    pintarUsuario(aud.eu.nome || user.email, admin ? 'Administrador' : 'Usuário', user.email);
    tela('');
    await carregar(); renderTudo();
    store.ouvir(aoMudarRemoto);
    auditar(motivo || 'Entrou no sistema'); atualizarMenu();
  };
  A.onAuthStateChanged(auth, async user => {
    store.parar(); clearTimeout(tRemoto);
    $('#btnSair').style.display = user ? '' : 'none';
    if (user) pintarUsuario(user.email, '', user.email); else pintarUsuario('', '', '');
    $('#loginSenha').value = '';
    if (!user) { aud.eu = null; state.admin = false; document.body.classList.remove('admin'); tela('login'); return; }
    try {
      const perfil = await store.meuPerfil(user.uid);
      if (!perfil) { tela('semAcesso'); $('#semAcessoEmail').textContent = user.email || ''; $('#meuUid').textContent = user.uid; return; }
      if (perfil.ativo === false) { tela('bloqueado'); return; }
      if (perfil.trocarSenha === true) { tela('troca'); $('#trocaErro').textContent = ''; return; }
      await entrarNoPrograma(user, perfil);
    } catch (e) {
      if (!e || e.code !== 'permission-denied') { toast('Não consegui carregar os dados: ' + ((e && e.message) || e) + ' — confira a internet e aperte F5.', 10000); return; }
      tela('semAcesso'); $('#semAcessoEmail').textContent = user.email || ''; $('#meuUid').textContent = user.uid;
    }
  });
}
iniciar();

/* ===== Clima de Natal (temporário) =====
   Liga sozinho em dezembro e DESLIGA SOZINHO depois do dia 25/12/2026 (do dia 26 em diante entra o clima de Ano Novo).
   Para apagar de vez: basta apagar este bloco (ou mudar NATAL_FIM). */
(function climaDeNatal() {
  const NATAL_INICIO = new Date(2026, 11, 1, 0, 0, 0);
  const NATAL_FIM = new Date(2026, 11, 25, 23, 59, 59);
  const agora = new Date();
  if (agora < NATAL_INICIO || agora > NATAL_FIM) return;

  const st = document.createElement('style');
  st.textContent = `
    body.natal header#lateral .marca { padding-top: 28px; }
    #lateral h1.natal-h1 { display: flex; align-items: center; gap: 8px; }
    .natal-br { position: relative; flex: none; display: inline-block; width: 50px; height: 45px; }
    .natal-br img { display: block; width: 50px; height: 45px; }
    .natal-hat { position: absolute; left: 5px; top: -15px; width: 26px; height: 17px; background: #e86a6a; border-radius: 18px 18px 3px 3px; border-bottom: 4px solid #fff; box-shadow: 0 0 0 1px #e1e6ee; transform: rotate(-12deg); transform-origin: bottom left; }
    .natal-hat::after { content: ''; position: absolute; left: -7px; top: -4px; width: 10px; height: 10px; border-radius: 50%; background: #fff; box-shadow: 0 0 0 1px #d9dfe9; }
    #natalMsg { display: inline-block; align-self: flex-start; margin: 10px 20px; padding: 3px 10px; background: #fdf1f1; border: 1px dashed #e3a9a9; border-radius: 20px; color: #b05656; font-size: 10px; font-weight: 600; line-height: 1.35; }
    @media print { #natalMsg { display: none !important; } }
  `;
  document.head.appendChild(st);
  document.body.classList.add('natal');

  const h1 = document.querySelector('header#lateral h1');
  if (h1 && /^GESTÃO ISEO$/.test(h1.textContent.trim())) {
    h1.textContent = '🎄 GESTÃO ISEO';
    import('./brasoes.js').then(m => {   // brasão da PMES com gorrinho (se falhar, fica a árvore)
      if (!m.BRASAO_PM || !m.BRASAO_PM.b64) return;
      h1.textContent = '';
      h1.classList.add('natal-h1');
      const br = document.createElement('span');
      br.className = 'natal-br';
      br.innerHTML = `<img alt="" src="data:image/png;base64,${m.BRASAO_PM.b64}"><i class="natal-hat"></i>`;
      const nome = document.createElement('span');
      nome.textContent = 'GESTÃO ISEO';
      h1.append(br, nome);
    }).catch(() => {});
  }

  const marca = document.querySelector('header#lateral .marca');
  const msg = document.createElement('div');
  msg.id = 'natalMsg';
  msg.textContent = '🎁 Feliz Natal e boas festas!';
  const pai = marca ? marca.parentNode : document.querySelector('header#lateral');
  if (pai) pai.insertBefore(msg, marca ? marca.nextSibling : null);
})();

/* =====================================================================
   CLIMA DE ANO NOVO — TEMPORÁRIO (26/12/2026 a 03/01/2027)
   Brasão da PMES com um selo dourado "2027" + frase "Feliz Ano Novo!". Cores claras, sem animação.
   Liga sozinho no dia 26/12/2026 e DESLIGA SOZINHO depois do dia 03/01/2027.
   Para apagar de vez: basta apagar este bloco (ou mudar ANO_NOVO_FIM). */
(function climaDeAnoNovo() {
  const ANO_NOVO_INICIO = new Date(2026, 11, 26, 0, 0, 0);
  const ANO_NOVO_FIM = new Date(2027, 0, 3, 23, 59, 59);
  const agora = new Date();
  if (agora < ANO_NOVO_INICIO || agora > ANO_NOVO_FIM) return;

  const st = document.createElement('style');
  st.textContent = `
    body.anonovo header#lateral .marca { padding-top: 28px; }
    #lateral h1.an-h1 { display: flex; align-items: center; gap: 8px; }
    .an-br { position: relative; flex: none; display: inline-block; width: 50px; height: 45px; }
    .an-br img { display: block; width: 50px; height: 45px; }
    .an-selo { position: absolute; left: -12px; bottom: 3px; width: 25px; height: 25px; border-radius: 50%; background: radial-gradient(circle at 35% 30%, #fff4c2, #f0c24b 70%); border: 1.5px solid #d4a017; color: #6b4e00; font: 700 7px/25px Arial, sans-serif; text-align: center; box-shadow: 0 1px 3px rgba(0,0,0,.25); }
    #anMsg { display: inline-block; align-self: flex-start; margin: 10px 20px; padding: 3px 10px; background: #fff8e3; border: 1px dashed #e6c878; border-radius: 20px; color: #9a7416; font-size: 10px; font-weight: 600; line-height: 1.35; }
    @media print { #anMsg { display: none !important; } }
  `;
  document.head.appendChild(st);
  document.body.classList.add('anonovo');

  const h1 = document.querySelector('header#lateral h1');
  if (h1 && /^GESTÃO ISEO$/.test(h1.textContent.trim())) {
    h1.textContent = '🎆 GESTÃO ISEO';
    import('./brasoes.js').then(m => {   // brasão da PMES com o selo 2027 (se falhar, fica o título com o foguete)
      if (!m.BRASAO_PM || !m.BRASAO_PM.b64) return;
      h1.textContent = '';
      h1.classList.add('an-h1');
      const br = document.createElement('span');
      br.className = 'an-br';
      br.innerHTML = `<img alt="" src="data:image/png;base64,${m.BRASAO_PM.b64}"><span class="an-selo">2027</span>`;
      const nome = document.createElement('span');
      nome.textContent = 'GESTÃO ISEO';
      h1.append(br, nome);
    }).catch(() => {});
  }

  const marca = document.querySelector('header#lateral .marca');
  const msg = document.createElement('div');
  msg.id = 'anMsg';
  msg.textContent = 'Feliz Ano Novo!';
  const pai = marca ? marca.parentNode : document.querySelector('header#lateral');
  if (pai) pai.insertBefore(msg, marca ? marca.nextSibling : null);
})();
