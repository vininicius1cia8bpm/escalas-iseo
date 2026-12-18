// Sincronização dos dados com a conta do Claude (capacidade "db", pasta privada de cada pessoa).
// O navegador continua guardando tudo (rápido e funciona sem internet); a nuvem é uma cópia que
// acompanha a pessoa em qualquer computador. Se a nuvem não estiver disponível, o programa
// funciona como antes (só neste computador).

const LS_EM = 'iseo:syncEm';      // momento da última sincronização feita por este computador
const LS_SUJO = 'iseo:syncSujo';  // '1' = existem mudanças deste computador ainda não enviadas
const lsGet = k => { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } };
const lsSet = (k, v) => { try { if (v === '' || v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { /* sem armazenamento */ } };
const espera = ms => new Promise(r => setTimeout(r, ms));
const limpo = o => JSON.parse(JSON.stringify(o === undefined ? null : o));
const chaveEsc = id => 'e_' + String(id).replace(/[^A-Za-z0-9_\-.~:@+]/g, '_');
const FIXAS = ['cotas', 'taxas', 'antig', 'feriados', 'prog'];

async function tentar(fn, vezes = 4) {
  let ult;
  for (let i = 0; i < vezes; i++) {
    try { return await fn(); } catch (e) {
      ult = e; const c = e && e.code;
      if (c === 'invalid_argument' || c === 'quota_exceeded' || c === 'revoked' || c === 'not_granted' || c === 'capability_disabled') throw e;
      await espera(500 * (i + 1) + Math.random() * 300);
    }
  }
  throw ult;
}

// ui = { status(estado, quando), toast(msg, ms), confirmar(html, rotuloSim) }
export async function sincronizar(local, ui) {
  let db = null, uid = null;
  try {
    if (!window.claude || !window.claude.use) throw new Error('sem runtime');
    const comTempo = (p, ms) => Promise.race([p, espera(ms).then(() => null)]);
    const user = await comTempo(window.claude.use('user'), 6000);
    uid = user ? await user.id() : null;
    db = uid ? await comTempo(window.claude.use('db'), 6000) : null;
  } catch (e) { db = null; }
  if (!db || !uid) { ui.status('off'); return local; }
  const col = db.collection('data/users/' + uid);

  const contar = async () => ({ nEscalas: (await local.listEscalas()).length, nCotas: ((await local.getCotas()) || []).length });

  // ---------- nuvem -> este computador ----------
  async function puxar(snap) {
    const docs = new Map(snap.docs.map(d => [d.id, d.data()]));
    const escs = [...docs.entries()].filter(([id]) => id.startsWith('e_')).map(([, v]) => v && v.d).filter(Boolean);
    const atuais = (await local.listEscalas()).map(e => e.id);
    if (atuais.length) await local.deleteEscalas(atuais);
    for (const e of escs) await local.saveEscala(e);
    if (docs.has('cotas')) await local.saveCotas(docs.get('cotas').lista || []);
    if (docs.has('taxas') && docs.get('taxas').v) await local.saveTaxas(docs.get('taxas').v);
    if (docs.has('antig')) await local.saveAntig(docs.get('antig').v || null);
    if (docs.has('feriados')) await local.saveFeriados(docs.get('feriados').v || {});
    if (docs.has('prog')) await local.saveProg(docs.get('prog').v || {});
    const meta = docs.get('meta') || {};
    lsSet(LS_EM, meta.atualizadoEm || new Date().toISOString()); lsSet(LS_SUJO, '');
    return escs.length;
  }

  // ---------- este computador -> nuvem ----------
  async function corpo(id) { // conteúdo atual (local) de um documento da nuvem; null = não existe mais
    if (id === 'cotas') return { lista: limpo((await local.getCotas()) || []) };
    if (id === 'taxas') return { v: limpo((await local.getTaxas()) || {}) };
    if (id === 'antig') { const a = await local.getAntig(); return { v: a ? limpo(a) : null }; }
    if (id === 'feriados') return { v: limpo((await local.getFeriados()) || {}) };
    if (id === 'prog') return { v: limpo((await local.getProg()) || {}) };
    const e = (await local.listEscalas()).find(x => chaveEsc(x.id) === id);
    if (!e) return null;
    let d = limpo(e);
    if (JSON.stringify(d).length > 200000) d = { ...d, texto: '' }; // limite de tamanho de um documento
    return { d };
  }
  async function enviar(id) {
    const c = await corpo(id);
    if (c === null) await tentar(() => col.doc(id).delete()); else await tentar(() => col.doc(id).set(c));
  }
  async function gravarMeta() {
    const em = new Date().toISOString();
    const n = await contar();
    await tentar(() => col.doc('meta').set({ atualizadoEm: em, ...n }));
    lsSet(LS_EM, em); lsSet(LS_SUJO, '');
    return em;
  }
  async function empurrarTudo(snap) {
    ui.status('enviando');
    const escs = await local.listEscalas(), ids = new Set(escs.map(e => chaveEsc(e.id)));
    for (const f of FIXAS) await enviar(f);
    for (const id of ids) { await enviar(id); await espera(30); }
    if (snap) for (const d of snap.docs) if (d.id.startsWith('e_') && !ids.has(d.id)) await tentar(() => col.doc(d.id).delete());
    ui.status('ok', await gravarMeta());
  }

  // ---------- fila de mudanças ----------
  const sujas = new Set();
  let timer = null, rodando = false;
  function marcar(id) {
    sujas.add(id); lsSet(LS_SUJO, '1'); ui.status('pendente');
    clearTimeout(timer); timer = setTimeout(descarregar, 900);
  }
  async function descarregar() {
    if (rodando) { clearTimeout(timer); timer = setTimeout(descarregar, 900); return; }
    if (!sujas.size) return;
    rodando = true; ui.status('enviando');
    try {
      while (sujas.size) {
        const id = sujas.values().next().value; sujas.delete(id);
        try { await enviar(id); } catch (e) { sujas.add(id); throw e; }
        await espera(30);
      }
      ui.status('ok', await gravarMeta());
    } catch (e) {
      ui.status('erro'); clearTimeout(timer); timer = setTimeout(descarregar, 20000);
    } finally { rodando = false; }
  }
  window.addEventListener('pagehide', () => { if (sujas.size) descarregar(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && sujas.size) descarregar(); });

  // ---------- conferência na abertura ----------
  try {
    ui.status('enviando');
    const snap = await Promise.race([tentar(() => col.get()), espera(20000).then(() => { throw new Error('tempo esgotado'); })]);
    const meta = snap.docs.find(d => d.id === 'meta');
    const m = meta ? meta.data() : null;
    const aqui = await contar(), temAqui = aqui.nEscalas > 0 || aqui.nCotas > 0;
    const emLocal = lsGet(LS_EM), sujo = lsGet(LS_SUJO) === '1';
    const rot = d => (d ? new Date(d).toLocaleString('pt-BR') : 'data desconhecida');
    if (!m) {
      if (temAqui) { await empurrarTudo(snap); ui.toast(`Seus dados foram copiados para a nuvem (${aqui.nEscalas} escalas e ${aqui.nCotas} cotas). Agora eles acompanham você em qualquer computador.`, 8000); }
      else ui.status('ok', '');
    } else if (!temAqui) {
      const n = await puxar(snap); ui.status('ok', m.atualizadoEm);
      ui.toast(`Dados trazidos da nuvem: ${n} escalas e ${(m.nCotas ?? '?')} cotas (de ${rot(m.atualizadoEm)}).`, 9000);
    } else if (emLocal && emLocal === m.atualizadoEm) {
      if (sujo) await empurrarTudo(snap); else ui.status('ok', m.atualizadoEm);
    } else if (emLocal && m.atualizadoEm > emLocal && !sujo) {
      const n = await puxar(snap); ui.status('ok', m.atualizadoEm);
      ui.toast(`Dados atualizados com o que foi salvo em outro computador (${rot(m.atualizadoEm)}): ${n} escalas.`, 9000);
    } else if (emLocal && m.atualizadoEm < emLocal) {
      await empurrarTudo(snap);
    } else {
      // os dois lados têm dados e não dá para saber qual vale: quem decide é a pessoa
      const usar = await ui.confirmar(`A <b>nuvem</b> já tem dados salvos em <b>${rot(m.atualizadoEm)}</b> (${m.nEscalas ?? '?'} escalas e ${m.nCotas ?? '?'} cotas), e <b>este computador</b> também tem dados (${aqui.nEscalas} escalas e ${aqui.nCotas} cotas).<br><br><b>“Usar a nuvem”</b> troca os dados deste computador pelos da nuvem.<br><b>“Cancelar”</b> mantém este computador como está e <u>não sincroniza nesta visita</u> (nada é apagado; é só recarregar a página para escolher de novo).`, 'Usar a nuvem');
      if (usar) { const n = await puxar(snap); ui.status('ok', m.atualizadoEm); ui.toast(`Dados trazidos da nuvem: ${n} escalas.`, 7000); }
      else { ui.status('pausada'); return local; }
    }
  } catch (e) {
    ui.status('erro');
    ui.toast('Não consegui falar com a nuvem agora. Os dados continuam salvos neste computador, mas nesta visita eles não serão enviados. Quando a conexão voltar, recarregue a página (F5).', 10000);
    return local;
  }

  // ---------- armazenamento usado pelo programa: grava aqui e manda para a nuvem ----------
  const st = { ...local, nome: 'local+nuvem' };
  st.saveEscala = async e => { await local.saveEscala(e); marcar(chaveEsc(e.id)); };
  st.deleteEscalas = async ids => { await local.deleteEscalas(ids); ids.forEach(i => marcar(chaveEsc(i))); };
  st.saveCotas = async c => { await local.saveCotas(c); marcar('cotas'); };
  st.saveTaxas = async t => { await local.saveTaxas(t); marcar('taxas'); };
  st.saveAntig = async a => { await local.saveAntig(a); marcar('antig'); };
  st.saveFeriados = async f => { await local.saveFeriados(f); marcar('feriados'); };
  st.saveProg = async p => { await local.saveProg(p); marcar('prog'); };
  st.enviarAgora = async () => { if (sujas.size) { clearTimeout(timer); await descarregar(); } };
  return st;
}
