// Ponto GoBox — painel do administrador (computador).
import {
  configured, auth, db, onAuthStateChanged, signInWithEmailAndPassword, signInWithCustomToken, signOut, sendPasswordResetEmail, createLogin, uidDoLogin, apagarLogin,
  doc, collection, getDoc, getDocs, setDoc, updateDoc, deleteDoc, onSnapshot, query, where, writeBatch, batchDay, deleteField,
  $, esc, pad, dayKey, today, keyToDate, hm, dur, hmm, saldoTxt, fmtDay, longDate, DOWC, DOWL, MES,
  LABEL, SHORT, STATUS, DIAS_PADRAO, derive, isOpen, isStale, minHoje, empStatus, extrasDia, errMsg, toast, notConfigured,
  PADRAO_SEMANA, semanaDe, previsto, mesDe, horasTxt, setRodizio, turnoRodizio, TURNO, agora, agoraMs, sincronizarRelogio,
  setSemanaA, semanaAB, segundaDe, temTurnos, turnoTxt, minTurno, hmMin, minHm, horaCurta, avisosTurnos, pausaSemVolta, completarEsquecido, horaNoDia, diasComPonto
} from "./common.js?v=turnos4";

const root = $("#root");
const S = { me: null, emps: {}, cfg: {}, users: {}, tab: "agora", unsub: [], rep: { data: null, open: {}, seq: 0 }, escalas: {}, escSubs: {}, escMes: null };
/* Mantém a escala de um mês sincronizada (escala/AAAA-MM) */
function watchMes(mes) {
  if (S.escSubs[mes]) return;
  S.escSubs[mes] = onSnapshot(doc(db, "escala", mes), s => { S.escalas[mes] = s.exists() ? s.data() : {}; refresh(); }, () => {});
}
async function loadMeses(de, ate) {
  const meses = []; let d = keyToDate(de.slice(0, 7) + "-01");
  while (dayKey(d).slice(0, 7) <= ate.slice(0, 7)) { meses.push(dayKey(d).slice(0, 7)); d = new Date(d.getFullYear(), d.getMonth() + 1, 1); }
  await Promise.all(meses.filter(m => !(m in S.escalas)).map(async m => { const s = await getDoc(doc(db, "escala", m)); S.escalas[m] = s.exists() ? s.data() : {}; }));
}
const DIAS_SEMANA = [1, 2, 3, 4, 5, 6, 0];
function semanaTurnosTxt(sem) {
  const g = [];
  for (const i of DIAS_SEMANA) { const t = (sem || {})[i], x = t ? turnoTxt({ ini: t.i, fim: t.f }) : ""; const u = g[g.length - 1]; if (u && u.x === x) u.b = i; else g.push({ a: i, b: i, x }); }
  return g.filter(q => q.x).map(q => (q.a === q.b ? DOWC[q.a] : `${DOWC[q.a]}–${DOWC[q.b]}`) + " " + q.x).join(" · ") || "Sem dias de trabalho";
}
const totSemana = sem => Object.values(sem || {}).reduce((a, t) => a + minTurno(t), 0);
function semanaTxt(e) {
  const w = semanaDe(e), grupos = [];
  for (const i of DIAS_SEMANA) { const g = grupos[grupos.length - 1]; if (g && g.min === w[i]) g.fim = i; else grupos.push({ ini: i, fim: i, min: w[i] }); }
  return grupos.filter(g => g.min).map(g => (g.ini === g.fim ? DOWC[g.ini] : DOWC[g.ini] + "–" + DOWC[g.fim]) + " " + horasTxt(g.min)).join(" · ") || "Sem jornada";
}
const tol = () => Number.isFinite(S.cfg.tolerancia) ? S.cfg.tolerancia : 10;
const empsSorted = (all = false) => Object.values(S.emps).filter(e => all || e.ativo !== false).sort((a, b) => (a.nome || "").localeCompare(b.nome || "", "pt-BR"));
const empRef = fid => doc(db, "funcionarios", fid);

/* ================= LOGIN / PRIMEIRO ACESSO ================= */
if (!configured) notConfigured(root);
else onAuthStateChanged(auth, async user => {
  if (S.settingUp) return; // durante o primeiro acesso, quem decide é o formulário
  S.unsub.forEach(u => u()); S.unsub = [];
  Object.values(S.escSubs).forEach(u => u()); S.escSubs = {}; S.escalas = {};
  if (!user) {
    // Dentro do painel da GoBox: entra sozinho com o acesso guardado no servidor.
    if (await entrarAutomatico()) return;
    // Dentro do painel nunca pede login: mostra o aviso e tenta de novo.
    if (window.self !== window.top) return semConexao();
    return renderLogin();
  }
  let me = null;
  try { const u = await getDoc(doc(db, "usuarios", user.uid)); me = u.exists() ? u.data() : null; } catch {}
  if (!me || me.role !== "admin") {
    await signOut(auth);
    return renderLogin(me && me.role === "terminal" ? "Esse é o acesso do celular. No computador, entre com uma conta de administrador." : "Esta conta não tem acesso de administrador.");
  }
  S.me = { uid: user.uid, email: user.email, ...me };
  renderShell(); startData();
});

// Dentro do painel da GoBox: entra sozinho e fica conectado (o Firebase guarda a sessão
// neste navegador). Com a chave de serviço no servidor, a senha nunca chega ao navegador.
async function entrarAutomatico() {
  if (window.self === window.top) return false;
  try {
    const r = await fetch("/admin/api/ponto/acesso", { credentials: "same-origin", cache: "no-store" });
    if (!r.ok) return false;
    const d = await r.json();
    if (d.token) await signInWithCustomToken(auth, d.token);
    else if (d.email && d.senha) await signInWithEmailAndPassword(auth, d.email, d.senha);
    else return false;
    return true; // onAuthStateChanged segue daqui
  } catch { return false; }
}
function semConexao() {
  root.innerHTML = `<div class="login"><div class="k-card" style="text-align:center">
    <h2 style="margin:0">Conectando ao Controle de ponto…</h2>
    <p class="muted" style="margin:0">Não consegui conectar agora. Confira a internet; tento de novo sozinho em alguns segundos.</p>
    <button class="btn primary" id="ponto-tentar">Tentar agora</button></div></div>`;
  const tentar = async () => { clearTimeout(t); if (!(await entrarAutomatico())) t = setTimeout(tentar, 15000); };
  let t = setTimeout(tentar, 15000);
  root.querySelector("#ponto-tentar").addEventListener("click", tentar);
}

async function renderLogin(msg = "") {
  let precisaSetup = false;
  try { precisaSetup = !(await getDoc(doc(db, "config", "setup"))).exists(); } catch {}
  root.innerHTML = `<div class="login">
    <gobox-logo style="width:240px;margin:0 auto;display:block"></gobox-logo>
    <div class="k-card">
      <h2 class="k-title">${precisaSetup ? "Criar o administrador" : "Entrar no painel"}</h2>
      ${precisaSetup ? `<p class="muted" style="margin:0">Primeiro acesso. Esta será a conta principal de administrador da GoBox.</p>` : ""}
      <form id="lg" style="display:grid;gap:12px">
        ${precisaSetup ? `<label class="field">Seu nome<input id="lg-nome" required maxlength="60"></label>` : ""}
        <label class="field">E-mail<input id="lg-email" type="email" autocomplete="username" required></label>
        <label class="field">Senha${precisaSetup ? " (mínimo 6 caracteres)" : ""}<input id="lg-senha" type="password" autocomplete="${precisaSetup ? "new-password" : "current-password"}" required></label>
        <div class="form-err" role="alert">${esc(msg)}</div>
        <button class="btn primary" type="submit" style="min-height:48px">${precisaSetup ? "Criar e entrar" : "Entrar"}</button>
      </form>
      ${precisaSetup ? "" : `<button class="linkbtn" id="lg-reset">Esqueci a senha</button>`}
    </div></div>`;
  $("#lg").addEventListener("submit", async ev => {
    ev.preventDefault();
    const btn = $("#lg button[type=submit]"), err = $("#lg .form-err"); btn.disabled = true; err.textContent = "";
    const email = $("#lg-email").value.trim(), senha = $("#lg-senha").value;
    try {
      if (precisaSetup) {
        const nome = $("#lg-nome").value.trim();
        S.settingUp = true;
        const uid = await createLogin(email, senha);
        await signInWithEmailAndPassword(auth, email, senha);
        const b = writeBatch(db);
        b.set(doc(db, "config", "setup"), { admin: uid, criado: Date.now() });
        b.set(doc(db, "usuarios", uid), { role: "admin", email, nome, criado: Date.now() });
        await b.commit();
        location.reload();
      } else await signInWithEmailAndPassword(auth, email, senha);
    } catch (e) { S.settingUp = false; btn.disabled = false; err.textContent = errMsg(e); }
  });
  $("#lg-reset")?.addEventListener("click", async () => {
    const email = $("#lg-email").value.trim();
    if (!email) return $("#lg .form-err").textContent = "Digite seu e-mail acima e clique de novo em Esqueci a senha.";
    try { await sendPasswordResetEmail(auth, email); toast("Enviamos um link para criar uma nova senha no seu e-mail."); }
    catch (e) { $("#lg .form-err").textContent = errMsg(e); }
  });
}

/* ================= PAINEL ================= */
function renderShell() {
  root.innerHTML = `<main class="wrap">
  <header class="a-head">
    <div class="a-brandbox"><gobox-logo class="a-logo"></gobox-logo>
      <div class="lbl"><h1>Controle de ponto</h1><div class="sub" id="a-date"></div></div></div>
    <div class="right">
      <span class="a-clock" id="a-time">--:--</span>
      <button class="btn" data-act="cfg">Configurações</button>
      <button class="btn ghost" data-act="sair" title="${esc(S.me.email)}">Sair</button>
    </div>
  </header>
  <nav class="tabs" role="tablist">
    ${[["agora", "Agora"], ["relatorio", "Relatório"], ["escala", "Escala"], ["equipe", "Equipe"], ["acessos", "Acessos"]].map(([k, l]) => `<button role="tab" data-tab="${k}" aria-selected="${S.tab === k}">${l}</button>`).join("")}
  </nav>
  <section id="tab-agora">
    <div class="kpis" id="kpis"></div>
    <div class="cols">
      <div class="panel"><div class="panel-h"><h2>Equipe hoje</h2><span class="muted">Atualiza sozinho</span></div><div class="table-wrap" id="agora-table"></div></div>
      <div class="panel"><div class="panel-h"><h2>Registros de hoje</h2></div><ul class="feed" id="feed"></ul></div>
    </div>
  </section>
  <section id="tab-relatorio" hidden>
    <div class="toolbar rep-barra">
      <label class="field">De<input type="date" id="r-de"></label>
      <label class="field">Até<input type="date" id="r-ate"></label>
      <label class="field r-quem">Funcionário<select id="r-fid"><option value="todos">Todos</option></select></label>
      <button class="btn" data-act="r-mes">Este mês</button>
      <button class="btn" data-act="r-mesant">Mês passado</button>
      <span style="flex:1"></span>
      <button class="btn primary" data-act="r-csv">Baixar planilha (CSV)</button>
    </div>
    <div class="panel"><div class="table-wrap" id="rep-out"></div></div>
  </section>
  <section id="tab-escala" hidden>
    <div class="toolbar esc-barra">
      <button class="btn" data-act="esc-prev" aria-label="Mês anterior">‹</button>
      <h2 id="esc-mes" style="font-size:20px;min-width:170px;text-align:center;text-transform:capitalize"></h2>
      <button class="btn" data-act="esc-next" aria-label="Próximo mês">›</button>
      <span style="flex:1"></span>
      <button class="btn" data-act="rod-open">Rodízio de sábado</button>
      <button class="btn primary" data-act="sem-open">Escala da semana</button>
    </div>
    <div id="rod-box"></div>
    <div class="panel"><div class="table-wrap" id="esc-out"></div></div>
    <div class="esc-leg" style="margin:10px 2px 0"><span><b class="t-m">M</b>Manhã</span><span><b class="t-t">T</b>Tarde</span><span><i class="c-aj"></i>Ajustado</span><span><i class="c-fe"></i>Feriado</span><span><i class="c-fo"></i>Folga</span></div>
    <p class="muted" style="font-size:13px;margin:10px 2px 0">Clique num dia para mudar o horário, dar folga ou trocar com um colega. Clique no número do dia no topo para aplicar a todos (por exemplo, um feriado). Os dias sem ajuste seguem os horários de cada funcionário, em Equipe › Horários.</p>
  </section>
  <section id="tab-equipe" hidden>
    <div class="toolbar"><span class="muted" id="eq-count"></span><span style="flex:1"></span><button class="btn primary" data-act="emp-new">Adicionar funcionário</button></div>
    <div class="cards" id="eq-list"></div>
  </section>
  <section id="tab-acessos" hidden>
    <div class="apk"><img src="icon-192.png" alt="">
      <div class="txt"><b>App do celular (Android)</b><div class="muted">Baixe no celular da agência, instale e entre com um acesso do celular criado abaixo.</div></div>
      <a class="btn primary" href="https://geysson96-star.github.io/ponto-gobox/ponto-gobox.apk" target="_blank" rel="noopener">Baixar APK</a></div>
    <div class="toolbar"><span class="muted">Quem pode entrar no sistema</span><span style="flex:1"></span>
      <button class="btn" data-act="u-new" data-role="admin">Adicionar administrador</button>
      <button class="btn primary" data-act="u-new" data-role="terminal">Criar acesso do celular</button></div>
    <div class="panel"><div class="table-wrap" id="u-list"></div></div>
    <div class="howto">
      <h3>Como preparar o celular da agência</h3>
      <ol>
        <li>Clique em <b>Criar acesso do celular</b> e defina um e-mail e uma senha só para o celular.</li>
        <li>No celular, abra este painel no navegador, toque em <b>Baixar APK</b> e instale. O Android pode pedir para permitir a instalação desse arquivo.</li>
        <li>Abra o app <b>Ponto GoBox</b> e entre com o acesso do celular. Isso é feito uma vez só.</li>
        <li>Passe a cada funcionário o código dele (aba Equipe). Para desconectar o celular, segure o logo por 3 segundos.</li>
      </ol>
    </div>
  </section>
</main>`;
  ["r-de", "r-ate", "r-fid"].forEach(id => $("#" + id).addEventListener("change", loadRep));
  showTab(); tick();
}
function startData() {
  watchMes(mesDe(today()));
  S.unsub.push(onSnapshot(collection(db, "funcionarios"), snap => {
    const o = {}; snap.forEach(d => { o[d.id] = { id: d.id, ...d.data() }; }); S.emps = o; refresh();
  }, e => toast(errMsg(e), true)));
  S.unsub.push(onSnapshot(doc(db, "config", "geral"), s => { S.cfg = s.exists() ? s.data() : {}; setRodizio(S.cfg.rodizio); setSemanaA(S.cfg.semanaA); refresh(); }, () => {}));
  S.unsub.push(onSnapshot(collection(db, "usuarios"), snap => {
    const o = {}; snap.forEach(d => { o[d.id] = { id: d.id, ...d.data() }; }); S.users = o; if (S.tab === "acessos") renderAcessos();
  }, () => {}));
}
function showTab() {
  document.querySelectorAll(".tabs button").forEach(b => b.setAttribute("aria-selected", String(b.dataset.tab === S.tab)));
  ["agora", "relatorio", "escala", "equipe", "acessos"].forEach(t => $("#tab-" + t).hidden = S.tab !== t);
  refresh();
}
function refresh() {
  if (!$("#tab-agora")) return;
  if (S.tab === "agora") renderAgora();
  if (S.tab === "equipe") renderEquipe();
  if (S.tab === "acessos") renderAcessos();
  if (S.tab === "escala") renderEscala();
  if (S.tab === "relatorio") { fillRepSelect(); if (S.rep.data) renderRep(); }
}

function tick() {
  const d = agora();
  const at = $("#a-time"); if (at) at.textContent = pad(d.getHours()) + ":" + pad(d.getMinutes());
  const ad = $("#a-date"); if (ad) ad.textContent = longDate(d);
  document.querySelectorAll("[data-live]").forEach(el => { const e = S.emps[el.dataset.live]; if (e) el.textContent = dur(minHoje(e)); });
}
setInterval(tick, 1000);
sincronizarRelogio().then(tick); setInterval(sincronizarRelogio, 10 * 60000);
let lastDay = today();
setInterval(() => { if (today() !== lastDay) { lastDay = today(); refresh(); } else if (S.tab === "agora") renderAgora(); }, 30000);

/* No celular cada linha da tabela vira um cartão (style.css): o nome da coluna vai junto do valor. */
function cartoes(caixa) {
  if (!caixa) return;
  for (const tb of caixa.querySelectorAll("table")) {
    tb.classList.add("tc"); const nomes = [...(tb.tHead ? tb.tHead.rows[0].cells : [])].map(h => h.textContent.trim());
    for (const l of tb.tBodies[0] ? tb.tBodies[0].rows : []) { let i = 0; for (const c of l.cells) { if (c.colSpan === 1 && nomes[i]) c.dataset.t = nomes[i]; i += c.colSpan; } }
  }
}

/* ---------- Agora ---------- */
function renderAgora() {
  if (!$("#kpis")) return;
  const list = empsSorted(); const td = today();
  const c = { trabalhando: 0, pausa: 0, fora: 0 }; let total = 0, extra = 0;
  list.forEach(e => { c[empStatus(e)]++; const m = minHoje(e); total += m; if (e.dia === td) { const x = extrasDia(e, td, m, tol(), S.escalas); extra += x.ex50 + x.ex100; } });
  $("#kpis").innerHTML = `
    <div class="kpi k-work"><span class="l">Trabalhando</span><span class="v">${c.trabalhando}</span></div>
    <div class="kpi k-pause"><span class="l">Em pausa</span><span class="v">${c.pausa}</span></div>
    <div class="kpi"><span class="l">Fora</span><span class="v">${c.fora}</span></div>
    <div class="kpi"><span class="l">Horas hoje · extras</span><span class="v">${dur(total)}<small class="muted" style="font-size:.5em"> · ${dur(extra)}</small></span></div>`;
  $("#agora-table").innerHTML = !list.length
    ? `<div class="empty">Nenhum funcionário cadastrado. <button class="btn sm primary" data-act="emp-new">Adicionar o primeiro</button></div>`
    : `<table><thead><tr><th>Funcionário</th><th>Situação</th><th>Marcações de hoje</th><th class="r">Hoje</th><th class="r">Extra hoje</th><th class="hide-sm">Jornada</th></tr></thead><tbody>${list.map(e => {
      const st = empStatus(e), stale = isStale(e);
      const marcs = e.dia === td ? (e.hoje || []) : [];
      const pv = previsto(e, td, S.escalas), jm = pv.min, m = minHoje(e), pct = jm ? Math.min(100, m / jm * 100) : (m ? 100 : 0);
      const x = e.dia === td ? extrasDia(e, td, m, tol(), S.escalas) : null, ex = x ? x.ex50 + x.ex100 : 0;
      const pill = stale ? `<span class="pill alerta">Sem saída em ${fmtDay(e.dia)}</span>` : `<span class="pill ${st}">${STATUS[st]}${st !== "fora" && e.desde ? " · " + hm(e.desde) : ""}</span>`;
      return `<tr><td class="who"><div class="nm">${esc(e.nome)}</div><div class="cg">${esc(e.codigo || "")}${e.cargo ? " · " + esc(e.cargo) : ""}</div></td>
        <td>${pill}</td>
        <td>${marcs.length ? `<div class="chips">${marcs.map(y => `<span class="chip t-${y.t}">${SHORT[y.t]} <b>${hm(y.ts)}</b></span>`).join("")}</div>` : `<span class="muted">—</span>`}</td>
        <td class="r num" data-live="${esc(e.id)}">${dur(m)}</td>
        <td class="r num">${ex > 0 ? `<b class="neg">+${dur(ex)}</b> <span class="muted" style="font-size:12px">${x.ex100 ? "100%" : "50%"}</span>` : `<span class="muted">—</span>`}</td>
        <td class="hide-sm"><div class="bar ${m > jm ? "over" : ""}"><i style="width:${pct.toFixed(1)}%"></i></div><div class="muted num" style="font-size:12px;margin-top:3px">${pv.ini ? turnoTxt(pv) : jm ? "de " + dur(jm) : (pv.tipo === "feriado" ? "feriado" : "folga hoje")}</div></td></tr>`;
    }).join("")}</tbody></table>`;
  cartoes($("#agora-table"));
  const feed = [];
  list.forEach(e => { if (e.dia === td) (e.hoje || []).forEach(y => feed.push({ ...y, nome: e.nome })); });
  feed.sort((a, b) => b.ts - a.ts);
  $("#feed").innerHTML = feed.length ? feed.map(y => `<li><span class="t">${hm(y.ts)}</span><span><b>${esc(y.nome)}</b><br><span class="w">${LABEL[y.t]}</span></span></li>`).join("")
    : `<li class="empty" style="display:block">Ainda não há registros hoje.</li>`;
}

/* ---------- Equipe ---------- */
function diasTxt(d) { d = Array.isArray(d) ? d : DIAS_PADRAO; const k = [...d].sort().join(","); if (k === "1,2,3,4,5") return "seg a sex"; if (k === "1,2,3,4,5,6") return "seg a sáb"; return [...d].sort().map(i => DOWC[i].toLowerCase()).join(", "); }
function codigoLivre() { const usados = new Set(Object.values(S.emps).map(e => e.codigo)); for (let i = 0; i < 300; i++) { const c = String(1000 + Math.floor(Math.random() * 9000)); if (!usados.has(c)) return c; } return ""; }
function renderEquipe() {
  const all = empsSorted(true);
  $("#eq-count").textContent = `${all.filter(e => e.ativo !== false).length} ativos` + (all.some(e => e.ativo === false) ? ` · ${all.filter(e => e.ativo === false).length} desativados` : "");
  $("#eq-list").innerHTML = all.length ? all.map(e => `<div class="card ${e.ativo === false ? "off" : ""}">
      <div class="row"><h3>${esc(e.nome)}</h3>${e.ativo === false ? `<span class="tag ed">Desativado</span>` : `<span class="pill ${empStatus(e)}">${STATUS[empStatus(e)]}</span>`}</div>
      <div class="codebox"><span class="muted">Código</span> <b class="num">${esc(e.codigo || "—")}</b></div>
      <div class="muted">${esc(e.cargo || "Sem cargo")}</div>
      ${e.turnos && e.turnos.A ? `<div class="turnos-txt">${e.turnos.B ? "<b>Semana A</b> " : ""}${esc(semanaTurnosTxt(e.turnos.A))} <span class="muted">${horasTxt(totSemana(e.turnos.A))}</span>${e.turnos.B ? `<br><b>Semana B</b> ${esc(semanaTurnosTxt(e.turnos.B))} <span class="muted">${horasTxt(totSemana(e.turnos.B))}</span>` : ""}${e.turnos.desde > today() ? `<br><span class="tag ed">Começa em ${fmtDay(e.turnos.desde)}</span>` : ""}</div>` : `<div class="muted" style="font-size:13px">${esc(semanaTxt(e))}</div>`}
      <div class="row"><button class="btn sm primary" data-act="tur-open" data-fid="${esc(e.id)}">Horários</button><button class="btn sm" data-act="emp-edit" data-fid="${esc(e.id)}">Editar</button><button class="btn sm ghost" data-act="emp-hist" data-fid="${esc(e.id)}">Ver histórico</button><span style="flex:1"></span><button class="btn sm danger" data-act="emp-del" data-fid="${esc(e.id)}">Excluir</button></div>
    </div>`).join("")
    : `<div class="card"><h3>Comece pela equipe</h3><p class="muted" style="margin:0">Cadastre cada funcionário. Ele recebe um código de 4 números e usa esse código para bater o ponto no celular.</p><div><button class="btn primary" data-act="emp-new">Adicionar funcionário</button></div></div>`;
}

function openModal(html) {
  $("#modal-root").innerHTML = `<div class="overlay" data-act="modal-bg"><div class="dialog" role="dialog" aria-modal="true">${html}</div></div>`;
  const f = $("#modal-root .dialog input, #modal-root .dialog select"); f && f.focus();
}
const closeModal = () => { $("#modal-root").innerHTML = ""; };

function empForm(fid) {
  const e = fid ? S.emps[fid] : null;
  const semana = e ? semanaDe(e) : { ...PADRAO_SEMANA };
  openModal(`<h2>${e ? "Editar funcionário" : "Novo funcionário"}</h2>
    <label class="field">Nome<input id="f-nome" maxlength="60" value="${esc(e?.nome || "")}" autocomplete="off"></label>
    <label class="field">Cargo<input id="f-cargo" maxlength="40" value="${esc(e?.cargo || "")}" placeholder="Ex.: Conferente"></label>
    <label class="field">Código do funcionário (4 números, usado no celular)<input id="f-cod" class="num" inputmode="numeric" maxlength="4" autocomplete="off" value="${esc(e?.codigo || codigoLivre())}"></label>
    ${e && e.turnos && e.turnos.A ? `<p class="muted" style="margin:0">Os dias e horários ficam em <button type="button" class="linkbtn" data-act="tur-open" data-fid="${esc(e.id)}">Horários</button>.</p>` : ""}
    ${e ? "" : `<label class="field">Período<select id="f-periodo"><option value="integral">Integral (8 horas)</option><option value="meio">Meio período</option></select></label>
    <p class="muted" style="margin:0;font-size:13px">Depois de salvar, a tela de horários abre para você ajustar os dias, as entradas e as saídas.</p>`}
    <fieldset class="field" style="border:0;padding:0;margin:0" ${!e || (e.turnos && e.turnos.A) ? "hidden" : ""}><legend style="margin-bottom:6px">Jornada padrão (horas por dia; 0 = folga)</legend>
      <div class="weekgrid">${DIAS_SEMANA.map(i => `<label><span>${DOWC[i]}</span><input type="number" min="0" max="16" step="0.5" data-wd="${i}" value="${(semana[i] || 0) / 60}"></label>`).join("")}</div>
      <span class="muted" style="font-size:12.5px;font-weight:400;margin-top:4px">Sábados alternados e folgas específicas você ajusta na aba Escala.</span></fieldset>
    ${e ? `<label class="check"><input type="checkbox" id="f-ativo" ${e.ativo !== false ? "checked" : ""}> Ativo (consegue bater ponto)</label>` : ""}
    <div class="form-err" id="f-err" role="alert"></div>
    <div class="foot"><button class="btn" data-act="modal-close">Cancelar</button><button class="btn primary" data-act="emp-save" data-fid="${esc(fid || "")}">Salvar</button></div>`);
}
async function empSave(fid, btn) {
  const nome = $("#f-nome").value.trim(), cargo = $("#f-cargo").value.trim();
  const codigo = $("#f-cod").value.trim();
  const jornadaSemana = {}; let semErro = false;
  document.querySelectorAll(".weekgrid input").forEach(x => { const h = parseFloat(String(x.value || "0").replace(",", ".")); if (!(h >= 0 && h <= 16)) semErro = true; jornadaSemana[x.dataset.wd] = Math.round((h || 0) * 60); });
  const err = $("#f-err");
  if (!nome) return err.textContent = "Informe o nome.";
  if (semErro) return err.textContent = "As horas de cada dia devem ficar entre 0 e 16.";
  if (!/^\d{4}$/.test(codigo)) return err.textContent = "O código precisa ter exatamente 4 números.";
  const dono = Object.values(S.emps).find(x => x.codigo === codigo && x.id !== fid);
  if (dono) return err.textContent = `O código ${codigo} já é de ${dono.nome}. Escolha outro.`;
  if (!Object.values(jornadaSemana).some(Boolean)) return err.textContent = "Informe as horas de pelo menos um dia.";
  btn.disabled = true;
  try {
    if (fid) { const ativo = $("#f-ativo").checked, b = writeBatch(db); b.update(empRef(fid), { nome, cargo, jornadaSemana, codigo, ativo }); if (!ativo) tirarDoRodizio(b, fid); await b.commit(); }
    else {
      const meio = $("#f-periodo") && $("#f-periodo").value === "meio", novo = doc(collection(db, "funcionarios")), T = { ...(meio ? TUR_PRE.meio : TUR_PRE.fecha) };
      const A = {}; [1, 2, 3, 4, 5].forEach(d => { A[d] = { ...T }; });
      const js = {}; for (let i = 0; i < 7; i++) js[i] = minTurno(A[i]);
      await setDoc(novo, { nome, cargo, jornadaSemana: js, turnos: { desde: today(), A, B: null }, codigo, ativo: true, status: "fora", criado: Date.now(), inicio: today() });
      S.emps[novo.id] = S.emps[novo.id] || { id: novo.id, nome, cargo, codigo, jornadaSemana: js, turnos: { desde: today(), A, B: null }, ativo: true, status: "fora" };
      toast(`${nome} foi adicionado com o código ${codigo}`); turnosForm(novo.id); return;
    }
    closeModal(); toast(fid ? "Funcionário atualizado" : `${nome} foi adicionado com o código ${codigo}`);
  } catch (e) { btn.disabled = false; err.textContent = errMsg(e); }
}

/* ---------- Horários (turnos com entrada, saída e intervalo) ---------- */
const TUR_PRE = { abre: { i: "08:00", f: "17:00", pi: "12:00", p: 60 }, fecha: { i: "10:00", f: "19:00", pi: "14:00", p: 60 }, meio: { i: "13:00", f: "19:00", pi: "16:00", p: 15 } };
const proxSegunda = () => { const d = keyToDate(segundaDe(today())); return dayKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() + 7)); };
function turnosForm(fid) {
  const e = S.emps[fid]; if (!e) return;
  let A = e.turnos && e.turnos.A ? JSON.parse(JSON.stringify(e.turnos.A)) : null, B = e.turnos && e.turnos.B ? JSON.parse(JSON.stringify(e.turnos.B)) : null;
  if (!A) { A = {}; const w = semanaDe(e); for (const d of DIAS_SEMANA) if (w[d]) { const t = { ...(w[d] <= 360 ? TUR_PRE.meio : TUR_PRE.fecha) }; t.f = minHm(hmMin(t.i) + w[d] + t.p); A[d] = t; } }
  S.tur = { fid, sem: "A", A, B, desde: (e.turnos && e.turnos.desde) || proxSegunda(), ancora: S.cfg.semanaA || proxSegunda(), nova: !(e.turnos && e.turnos.A) };
  openModal(`<h2>Horários de ${esc(e.nome)}</h2>
    <div class="grid2">
      <label class="field">Vale a partir de<input type="date" id="tur-desde" value="${S.tur.desde}"></label>
      <label class="field">Repetição<select id="tur-rep"><option value="1">Toda semana igual</option><option value="2" ${B ? "selected" : ""}>Semanas A e B se alternam</option></select></label>
    </div>
    <div id="tur-ab"></div>
    <div id="tur-corpo"></div>
    <div class="form-err" id="tur-err" role="alert"></div>
    <div class="foot">${S.tur.nova ? "" : `<button class="btn ghost" data-act="tur-del" data-fid="${esc(fid)}">Tirar horários</button>`}<button class="btn" data-act="modal-close">Cancelar</button><button class="btn primary" data-act="tur-save">Salvar horários</button></div>`);
  $("#modal-root .dialog").classList.add("larga");
  $("#tur-rep").addEventListener("change", ev => { turLer(); if (ev.target.value === "2") S.tur.B = S.tur.B || JSON.parse(JSON.stringify(S.tur.A)); else { S.tur.B = null; S.tur.sem = "A"; } turDesenhar(); });
  $("#tur-corpo").addEventListener("input", () => { turLer(); turTotais(); });
  $("#tur-corpo").addEventListener("change", ev => { if (ev.target.dataset.tr === "on") { turLer(); turDesenhar(); } });
  turDesenhar();
}
function turDesenhar() {
  const T = S.tur, sem = T[T.sem];
  $("#tur-ab").innerHTML = T.B ? `<div class="tur-ab"><div class="seg" role="tablist">${["A", "B"].map(x => `<button type="button" role="tab" data-act="tur-sem" data-sem="${x}" aria-selected="${T.sem === x}">Semana ${x}</button>`).join("")}</div>
    <label class="field">A semana de<input type="date" id="tur-anc" value="${T.ancora}"></label><span class="muted">é uma semana A (vale para toda a equipe)</span></div>` : "";
  if (T.B) $("#tur-anc").addEventListener("change", ev => { if (ev.target.value) { T.ancora = segundaDe(ev.target.value); ev.target.value = T.ancora; } });
  $("#tur-corpo").innerHTML = `<div class="tur-pre"><span class="muted">Preencher os dias marcados:</span><button type="button" class="btn sm" data-act="tur-pre" data-p="abre">Abertura 8h–17h</button><button type="button" class="btn sm" data-act="tur-pre" data-p="fecha">Fechamento 10h–19h</button><button type="button" class="btn sm" data-act="tur-pre" data-p="meio">Meio período 13h–19h</button></div>
    <div class="tur-tab"><div class="tur-l tur-h"><span>Dia</span><span>Entrada</span><span>Saída</span><span>Intervalo às</span><span>Minutos</span><span class="r">Horas</span></div>
    ${DIAS_SEMANA.map(d => { const t = sem[d]; return `<div class="tur-l ${t ? "" : "folga"}" data-d="${d}"><label class="check"><input type="checkbox" data-tr="on" ${t ? "checked" : ""}> ${DOWC[d]}</label>${t ? `
      <input type="time" data-tr="i" value="${t.i}" aria-label="Entrada ${DOWL[d]}"><input type="time" data-tr="f" value="${t.f}" aria-label="Saída ${DOWL[d]}"><input type="time" data-tr="pi" value="${t.pi || ""}" aria-label="Início do intervalo ${DOWL[d]}"><input type="number" data-tr="p" min="0" max="240" step="5" value="${Number(t.p) || 0}" aria-label="Minutos de intervalo ${DOWL[d]}"><b class="r num" data-tr="h">${horasTxt(minTurno(t))}</b>` : `<span class="muted tur-f">Folga</span>`}</div>`; }).join("")}</div>
    <div id="tur-tot" class="tur-tot"></div>`;
  turTotais();
}
function turLer() {
  const T = S.tur, sem = {}, ant = T[T.sem];
  document.querySelectorAll("#tur-corpo .tur-l[data-d]").forEach(l => {
    const d = l.dataset.d; if (!$("[data-tr=on]", l).checked) return;
    const v = k => { const x = $(`[data-tr=${k}]`, l); return x ? x.value : null; };
    sem[d] = v("i") === null ? { ...(Object.values(ant)[0] || TUR_PRE.fecha) } : { i: v("i"), f: v("f"), pi: v("pi") || "", p: Math.max(0, Math.min(240, parseInt(v("p"), 10) || 0)) };
  });
  T[T.sem] = sem;
}
function turTotais() {
  const T = S.tur, sem = T[T.sem];
  document.querySelectorAll("#tur-corpo .tur-l[data-d]").forEach(l => { const h = $("[data-tr=h]", l); if (h) h.textContent = horasTxt(minTurno(sem[l.dataset.d])); });
  const av = avisosTurnos(sem);
  $("#tur-tot").innerHTML = `<b>${horasTxt(totSemana(sem))} na semana${T.B ? " " + T.sem : ""}</b>${av.length ? `<ul class="tur-av">${av.map(a => `<li>${esc(a)}</li>`).join("")}</ul>` : ""}`;
}
async function turSalvar(btn) {
  turLer(); const T = S.tur, err = $("#tur-err"); err.textContent = "";
  const desde = $("#tur-desde").value;
  if (!desde) return err.textContent = "Escolha a partir de quando vale.";
  for (const k of ["A", "B"]) {
    if (!T[k]) continue; const q = T.B ? ` (semana ${k})` : "";
    if (!Object.keys(T[k]).length) return err.textContent = `Marque pelo menos um dia de trabalho${q}.`;
    for (const [d, t] of Object.entries(T[k])) { if (!t.i || !t.f) return err.textContent = `Preencha a entrada e a saída de ${DOWL[d]}${q}.`; if (!minTurno(t)) return err.textContent = `O horário de ${DOWL[d]} não fecha${q}. Confira a entrada, a saída e o intervalo.`; if (t.pi && t.p && (hmMin(t.pi) < hmMin(t.i) && hmMin(t.f) > hmMin(t.i))) return err.textContent = `O intervalo de ${DOWL[d]} começa antes da entrada${q}.`; }
  }
  btn.disabled = true;
  try {
    const e = S.emps[T.fid], b = writeBatch(db);
    // jornadaSemana continua sendo o que valia antes da data de início (o histórico não muda).
    b.update(empRef(T.fid), { turnos: { desde, A: T.A, B: T.B || null } });
    if (T.B && T.ancora !== S.cfg.semanaA) b.set(doc(db, "config", "geral"), { semanaA: T.ancora }, { merge: true });
    await b.commit(); closeModal(); toast(`Horários de ${e.nome} salvos. Valem a partir de ${fmtDay(desde)}.`); if (S.rep.data) S.rep.data = null;
  } catch (x) { btn.disabled = false; err.textContent = errMsg(x); }
}

/* ---------- Excluir funcionário ---------- */
/* Tira alguém do rodízio de sábado (os demais continuam girando entre si) */
function tirarDoRodizio(b, fid) {
  const rod = S.cfg.rodizio;
  if (rod && Array.isArray(rod.ordem) && rod.ordem.includes(fid)) b.set(doc(db, "config", "geral"), { rodizio: { ...rod, ordem: rod.ordem.filter(f => f !== fid) } }, { merge: true });
}
function empDelForm(fid) {
  const e = S.emps[fid]; if (!e) return;
  openModal(`<h2>Excluir ${esc(e.nome)}</h2>
    <p style="margin:0">Escolha o que fazer com este funcionário:</p>
    <div class="del-opt">
      <b>Só desativar</b>
      <span class="muted">Some do celular, da escala e do rodízio, e o código para de funcionar. O histórico de ponto continua no Relatório. Dá para reativar depois em Editar.</span>
      ${e.ativo === false ? `<span class="muted"><i>Este funcionário já está desativado.</i></span>` : `<div><button class="btn" data-act="emp-off" data-fid="${esc(fid)}">Desativar</button></div>`}
    </div>
    <div class="del-opt danger">
      <b>Excluir de vez</b>
      <span class="muted">Apaga o perfil e <b>todo o histórico de ponto</b> deste funcionário. Não dá para desfazer. Se precisar guardar os registros, baixe a planilha no Relatório antes.</span>
      <label class="field">Para confirmar, digite o nome: <b>${esc(e.nome)}</b><input id="del-nome" autocomplete="off"></label>
      <div><button class="btn danger" data-act="emp-del-ok" data-fid="${esc(fid)}">Excluir de vez</button></div>
    </div>
    <div class="form-err" id="del-err" role="alert"></div>
    <div class="foot"><button class="btn" data-act="modal-close">Cancelar</button></div>`);
}
async function empDelete(fid, btn) {
  const e = S.emps[fid], err = $("#del-err");
  if (!e) return;
  if ($("#del-nome").value.trim().toLowerCase() !== String(e.nome || "").trim().toLowerCase()) return err.textContent = "O nome digitado não confere.";
  btn.disabled = true; err.textContent = "";
  try {
    const dias = await getDocs(collection(db, "funcionarios", fid, "dias"));
    const refs = dias.docs.map(d => d.ref);
    for (let i = 0; i < refs.length; i += 400) { const b = writeBatch(db); refs.slice(i, i + 400).forEach(r => b.delete(r)); await b.commit(); }
    const b = writeBatch(db);
    b.delete(empRef(fid));
    tirarDoRodizio(b, fid);
    await b.commit();
    delete S.rep.open[fid]; S.rep.data = null;
    closeModal(); toast(`${e.nome} foi excluído`);
  } catch (x) { btn.disabled = false; err.textContent = errMsg(x); }
}

/* ---------- Acessos (logins) ---------- */
function renderAcessos() {
  const list = Object.values(S.users).sort((a, b) => (a.role || "").localeCompare(b.role || "") || (a.email || "").localeCompare(b.email || ""));
  $("#u-list").innerHTML = `<table><thead><tr><th>Acesso</th><th>Tipo</th><th class="hide-sm">Criado em</th><th></th></tr></thead><tbody>${list.map(u => `<tr>
    <td class="who"><div class="nm">${esc(u.nome || u.email)}</div><div class="cg">${esc(u.email || "")}</div></td>
    <td><span class="role ${esc(u.role)}">${u.role === "admin" ? "Administrador" : "Celular"}</span></td>
    <td class="hide-sm muted num">${u.criado ? new Date(u.criado).toLocaleDateString("pt-BR") : "—"}</td>
    <td class="r">${u.id === S.me.uid ? `<span class="muted">Você</span>` : `<button class="btn sm danger" data-act="u-del" data-uid="${esc(u.id)}">Remover acesso</button>`}</td></tr>`).join("")}</tbody></table>`;
  cartoes($("#u-list"));
}
function userForm(role) {
  openModal(`<h2>${role === "admin" ? "Adicionar administrador" : "Criar acesso do celular"}</h2>
    <p class="muted" style="margin:0">${role === "admin" ? "Essa pessoa vai poder ver tudo, cadastrar funcionários e ajustar registros pelo computador." : "Use esse e-mail e senha uma vez para conectar o app no celular da agência. Pode ser um e-mail como ponto@gobox.com.br, não precisa existir caixa de entrada."}</p>
    <label class="field">Nome<input id="u-nome" maxlength="60" value="${role === "admin" ? "" : "Celular da agência"}"></label>
    <label class="field">E-mail<input id="u-email" type="email" autocomplete="off"></label>
    <label class="field">Senha (mínimo 6 caracteres)<input id="u-senha" type="text" autocomplete="new-password"></label>
    <div class="form-err" id="u-err" role="alert"></div>
    <div class="foot"><button class="btn" data-act="modal-close">Cancelar</button><button class="btn primary" data-act="u-save" data-role="${role}">Criar acesso</button></div>`);
}
async function userSave(role, btn) {
  const nome = $("#u-nome").value.trim(), email = $("#u-email").value.trim(), senha = $("#u-senha").value;
  const err = $("#u-err");
  if (!email) return err.textContent = "Informe o e-mail.";
  if (senha.length < 6) return err.textContent = "A senha precisa ter pelo menos 6 caracteres.";
  btn.disabled = true;
  try {
    let uid, reativado = false;
    try { uid = await createLogin(email, senha); }
    catch (e) {
      if (!String(e && e.code).includes("email-already-in-use")) throw e;
      // O e-mail já existe (por exemplo, um acesso removido antes). Com a mesma senha de antes, reaproveitamos esse login.
      try { uid = await uidDoLogin(email, senha); reativado = true; }
      catch { btn.disabled = false; err.innerHTML = `Este e-mail já foi usado num acesso anterior. Digite a <b>mesma senha</b> que ele tinha para reativá-lo, ou use outro e-mail.`; return; }
      if (S.users[uid]) { btn.disabled = false; err.textContent = "Este e-mail já tem um acesso ativo na lista."; return; }
    }
    await setDoc(doc(db, "usuarios", uid), { role, email, nome, criado: Date.now() });
    closeModal(); toast(reativado ? "Acesso reativado com o mesmo e-mail." : role === "admin" ? "Administrador criado" : "Acesso do celular criado. Use esse e-mail e senha no app.");
  } catch (e) { btn.disabled = false; err.textContent = errMsg(e); }
}
function userDelForm(uid) {
  const u = S.users[uid];
  openModal(`<h2>Remover acesso</h2><p style="margin:0">${esc(u.nome || u.email)} (${esc(u.email)}) não vai mais conseguir entrar${u.role === "terminal" ? ", e o celular conectado com esse acesso para de registrar ponto" : ""}.</p>
    <label class="field">Senha deste acesso<input id="ud-senha" type="text" autocomplete="off" placeholder="A senha usada para entrar com ${esc(u.email)}"></label>
    <p class="muted" style="margin:0;font-size:13px">Com a senha, o login é apagado de vez e o e-mail fica livre para criar um acesso novo. Sem a senha, o acesso é removido, mas para usar o mesmo e-mail de novo será preciso digitar a senha antiga.</p>
    <div class="form-err" id="ud-err" role="alert"></div>
    <div class="foot"><button class="btn" data-act="modal-close">Cancelar</button><button class="btn ghost" data-act="u-del-ok" data-uid="${esc(uid)}" data-modo="sem">Remover sem a senha</button><button class="btn primary" data-act="u-del-ok" data-uid="${esc(uid)}" data-modo="com">Remover e liberar e-mail</button></div>`);
}

async function userDelete(uid, comSenha, btn) {
  const u = S.users[uid], err = $("#ud-err"); if (!u) return;
  const senha = $("#ud-senha").value;
  if (comSenha && !senha) return err.textContent = "Digite a senha deste acesso, ou use Remover sem a senha.";
  btn.disabled = true; err.textContent = "";
  try {
    if (comSenha) {
      try { const got = await uidDoLogin(u.email, senha); if (got !== uid) throw new Error("outro"); }
      catch { btn.disabled = false; err.textContent = "Senha incorreta para este acesso."; return; }
    }
    await deleteDoc(doc(db, "usuarios", uid));
    if (comSenha) await apagarLogin(u.email, senha);
    closeModal(); toast(comSenha ? "Acesso apagado. O e-mail está livre para um acesso novo." : "Acesso removido");
  } catch (x) { btn.disabled = false; err.textContent = errMsg(x); }
}

/* ---------- Configurações ---------- */
function cfgForm() {
  openModal(`<h2>Configurações</h2>
    <label class="field">Nome que aparece no celular<input id="c-nome" maxlength="50" value="${esc(S.cfg.nome || "")}" placeholder="Ponto"></label>
    <label class="field">Tolerância diária para hora extra e atraso (minutos)<input id="c-tol" type="number" min="0" max="60" step="1" value="${tol()}"></label>
    <p class="muted" style="margin:0;font-size:13px">A CLT permite até 10 minutos por dia sem contar como extra ou atraso.</p>
    <fieldset class="cfg-bloco"><legend>Quando alguém esquece de bater a saída</legend>
      <label class="check"><input type="checkbox" id="c-sa" ${(S.cfg.saidaAuto || {}).ativo === false ? "" : "checked"}> Lançar sozinho a saída no horário normal da pessoa</label>
      <label class="field">Esperar quantos minutos depois do horário<input id="c-se" type="number" min="15" max="600" step="15" value="${Number((S.cfg.saidaAuto || {}).esperaMin) || 240}"></label>
      <p class="muted" style="margin:0;font-size:13px">O dia fica como “Ajustado” e você recebe um aviso. Se a pessoa ainda estiver trabalhando, ela bate a saída normalmente antes desse prazo.</p></fieldset>
    <fieldset class="cfg-bloco"><legend>Horário de pico da loja</legend>
      <div class="esc-hora"><label class="field">Das<input type="time" id="c-pi" value="${pico().ini}"></label><label class="field">Às<input type="time" id="c-pf" value="${pico().fim}"></label><label class="field">Mínimo de pessoas<input type="number" id="c-pm" min="0" max="20" value="${pico().min}"></label></div></fieldset>
    <div class="form-err" id="c-err" role="alert"></div>
    <div class="foot"><button class="btn" data-act="modal-close">Cancelar</button><button class="btn primary" data-act="cfg-save">Salvar</button></div>`);
}
async function cfgSave(btn) {
  const nome = $("#c-nome").value.trim(), t = parseInt($("#c-tol").value, 10);
  if (!(t >= 0 && t <= 60)) return $("#c-err").textContent = "A tolerância deve ficar entre 0 e 60 minutos.";
  btn.disabled = true;
  try { await setDoc(doc(db, "config", "geral"), { nome, tolerancia: t, saidaAuto: { ativo: $("#c-sa").checked, esperaMin: Math.max(15, Math.min(600, parseInt($("#c-se").value, 10) || 240)) }, picoIni: $("#c-pi").value || "18:00", picoFim: $("#c-pf").value || "19:00", picoMin: Math.max(0, parseInt($("#c-pm").value, 10) || 0) }, { merge: true }); closeModal(); toast("Configurações salvas"); }
  catch (e) { btn.disabled = false; $("#c-err").textContent = errMsg(e); }
}

/* ---------- Relatório ---------- */
function monthRange(off) {
  const n = new Date(); const a = new Date(n.getFullYear(), n.getMonth() + off, 1);
  const b = off === 0 ? n : new Date(n.getFullYear(), n.getMonth() + off + 1, 0);
  return [dayKey(a), dayKey(b)];
}
function fillRepSelect() {
  const sel = $("#r-fid"); const cur = sel.value || "todos";
  sel.innerHTML = `<option value="todos">Todos</option>` + empsSorted(true).map(e => `<option value="${esc(e.id)}">${esc(e.nome)}${e.ativo === false ? " (desativado)" : ""}</option>`).join("");
  sel.value = (S.emps[cur] || cur === "todos") ? cur : "todos";
  if (!$("#r-de").value) { const [a, b] = monthRange(0); $("#r-de").value = a; $("#r-ate").value = b; }
  if (!S.rep.data && !S.rep.loading) loadRep();
}
async function loadRep() {
  const de = $("#r-de").value, ate = $("#r-ate").value, f = $("#r-fid").value || "todos";
  if (!de || !ate || de > ate) { $("#rep-out").innerHTML = `<div class="empty">Escolha um período válido.</div>`; return; }
  const fids = f === "todos" ? empsSorted(true).map(e => e.id) : [f];
  const seq = ++S.rep.seq; S.rep.loading = true;
  $("#rep-out").innerHTML = `<div class="empty">Carregando…</div>`;
  try {
    // Lê a equipe toda, mesmo com um só no filtro: é assim que se sabe se o dia foi de folga geral.
    const todos = [...new Set([...fids, ...Object.keys(S.emps)])];
    const [snaps] = await Promise.all([
      Promise.all(todos.map(fid => getDocs(query(collection(db, "funcionarios", fid, "dias"), where("data", ">=", de), where("data", "<=", ate))))),
      loadMeses(de, ate)
    ]);
    if (seq !== S.rep.seq) return;
    const data = {};
    todos.forEach((fid, i) => { data[fid] = snaps[i].docs.map(d => d.data()).sort((a, b) => a.data.localeCompare(b.data)); });
    S.rep.data = { de, ate, fids, data, comPonto: diasComPonto(Object.values(data)) };
  } catch (e) { if (seq === S.rep.seq) $("#rep-out").innerHTML = `<div class="empty">${esc(errMsg(e))}</div>`; S.rep.loading = false; return; }
  S.rep.loading = false; renderRep();
}
function summarize(fid) {
  const e = S.emps[fid] || {}, R = S.rep.data, td = today();
  const porDia = {}; (R.data[fid] || []).forEach(d => { if ((d.marcacoes || []).length) porDia[d.data] = d; });
  const inicio = e.inicio || (e.criado ? dayKey(new Date(e.criado)) : R.de);
  let tot = 0, inc = 0, ex50 = 0, ex100 = 0, deb = 0, prevTot = 0, faltas = 0, diasTrab = 0;
  const rows = [];
  for (let d = keyToDate(R.de); dayKey(d) <= R.ate && dayKey(d) <= td; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) {
    const dia = dayKey(d), reg = porDia[dia];
    if (reg) {
      const current = e.dia === dia && isOpen(e);
      const min = derive(reg.marcacoes, { now: current ? agoraMs() : null, incompleto: reg.incompleto }).liveMin;
      const x = extrasDia(e, dia, min, tol(), S.escalas);
      tot += min; ex50 += x.ex50; ex100 += x.ex100; if (!current) deb += x.deb; prevTot += x.prev.min; diasTrab++;
      if (reg.incompleto) inc++;
      rows.push({ dia, d: reg, min, current, ...x });
    } else {
      const p = previsto(e, dia, S.escalas);
      if (p.min && dia < td && dia >= inicio && !R.comPonto.has(dia)) rows.push({ dia, d: null, min: 0, geral: true, prev: p, ex50: 0, ex100: 0, deb: 0 });
      else if (p.min && dia < td && dia >= inicio) { faltas++; deb += p.min; prevTot += p.min; rows.push({ dia, d: null, min: 0, falta: true, prev: p, ex50: 0, ex100: 0, deb: p.min }); }
    }
  }
  return { rows, tot, inc, dias: diasTrab, faltas, prevTot, ex50, ex100, deb, saldo: ex50 + ex100 - deb };
}
function renderRep() {
  const R = S.rep.data, out = $("#rep-out"); if (!R || !out) return;
  const sums = R.fids.filter(f => S.emps[f]).map(f => ({ f, ...summarize(f) }));
  if (!sums.length) { out.innerHTML = `<div class="empty">Nenhum funcionário neste filtro.</div>`; return; }
  const T = sums.reduce((a, x) => ({ ex50: a.ex50 + x.ex50, ex100: a.ex100 + x.ex100, deb: a.deb + x.deb, tot: a.tot + x.tot }), { ex50: 0, ex100: 0, deb: 0, tot: 0 });
  const exCell = v => v > 0 ? `<b class="neg">${dur(v)}</b>` : `<span class="muted">—</span>`;
  out.innerHTML = `<div class="kpis" style="padding:14px 14px 0;margin:0">
      <div class="kpi"><span class="l">Horas no período</span><span class="v">${dur(T.tot)}</span></div>
      <div class="kpi k-pause"><span class="l">Extras 50%</span><span class="v">${dur(T.ex50)}</span></div>
      <div class="kpi k-pause"><span class="l">Extras 100% (folgas)</span><span class="v">${dur(T.ex100)}</span></div>
      <div class="kpi k-work"><span class="l">Horas devidas</span><span class="v">${dur(T.deb)}</span></div></div>
  <table style="margin-top:14px"><thead><tr><th>Funcionário</th><th class="r">Dias</th><th class="r">Previstas</th><th class="r">Horas</th><th class="r">Extras 50%</th><th class="r">Extras 100%</th><th class="r">Devidas</th><th class="r">Banco</th><th>Pendências</th></tr></thead><tbody>${sums.map(s => {
    const e = S.emps[s.f], open = !!S.rep.open[s.f];
    const det = !open ? "" : `<tr class="detail"><td colspan="9"><div class="detail-in"><div class="table-wrap"><table><thead><tr><th>Data</th><th>Marcações</th><th class="r">Previsto</th><th class="r">Horas</th><th class="r">Extra</th><th class="r">Devida</th><th></th></tr></thead><tbody>${
      s.rows.length ? s.rows.map(r => r.geral ? `<tr><td class="num" style="white-space:nowrap">${fmtDay(r.dia)}</td>
        <td colspan="5"><span class="tag ed">Folga geral</span> <span class="muted" style="font-size:12.5px">ninguém bateu ponto; não desconta</span></td>
        <td class="r" style="white-space:nowrap"><button class="btn sm" data-act="day-new" data-fid="${esc(s.f)}" data-dia="${esc(r.dia)}">Lançar</button></td></tr>` : r.falta ? `<tr><td class="num" style="white-space:nowrap">${fmtDay(r.dia)}</td>
        <td><span class="tag inc">Falta</span> <span class="muted" style="font-size:12.5px">sem registro de ponto</span></td>
        <td class="r num">${horasTxt(r.prev.min)}</td><td class="r num">0h00</td><td class="r num"><span class="muted">—</span></td>
        <td class="r num"><span class="pos">−${dur(r.deb)}</span></td>
        <td class="r" style="white-space:nowrap"><button class="btn sm" data-act="esc-folga" data-fid="${esc(s.f)}" data-dia="${esc(r.dia)}">Abonar</button> <button class="btn sm" data-act="day-new" data-fid="${esc(s.f)}" data-dia="${esc(r.dia)}">Lançar</button></td></tr>`
      : `<tr><td class="num" style="white-space:nowrap">${fmtDay(r.d.data)}${r.prev.min ? "" : ` <span class="tag ed">${r.prev.tipo === "feriado" ? "feriado" : "folga"}</span>`}</td>
        <td><div class="chips">${(r.d.marcacoes || []).map(y => `<span class="chip t-${y.t}">${SHORT[y.t]} <b>${hm(y.ts)}</b></span>`).join("")}
          ${r.d.incompleto ? `<span class="tag inc">Sem saída</span>` : ""}${r.current ? `<span class="tag live">Em andamento</span>` : ""}${r.d.editado ? `<span class="tag ed">Ajustado</span>` : ""}${faltouPausa(r) ? `<span class="tag inc">${pausaSemVolta(r.d.marcacoes) ? "Sem volta da pausa" : "Sem pausa marcada"}</span>` : ""}</div></td>
        <td class="r num" style="white-space:nowrap">${r.prev.ini ? `${turnoTxt(r.prev)}<div class="muted" style="font-size:12px">${horasTxt(r.prev.min)}</div>` : r.prev.min ? horasTxt(r.prev.min) : "—"}</td>
        <td class="r num">${dur(r.min)}</td>
        <td class="r num">${r.ex50 + r.ex100 > 0 ? `<b class="neg">+${dur(r.ex50 + r.ex100)}</b> <span class="muted" style="font-size:12px">${r.ex100 ? "100%" : "50%"}</span>` : `<span class="muted">—</span>`}</td>
        <td class="r num">${r.deb > 0 ? `<span class="pos">−${dur(r.deb)}</span>` : `<span class="muted">—</span>`}</td>
        <td class="r" style="white-space:nowrap">${faltouPausa(r) ? `<button class="btn sm primary" data-act="fix-pausa" data-fid="${esc(s.f)}" data-dia="${esc(r.d.data)}">Corrigir pausa</button> ` : ""}${r.d.incompleto && r.prev.fim ? `<button class="btn sm primary" data-act="fix-saida" data-fid="${esc(s.f)}" data-dia="${esc(r.d.data)}">Saída às ${horaCurta(r.prev.fim)}</button> ` : ""}<button class="btn sm" data-act="day-edit" data-fid="${esc(s.f)}" data-dia="${esc(r.d.data)}">Ajustar</button></td></tr>`).join("")
      : `<tr><td colspan="7" class="muted">Sem registros no período.</td></tr>`}</tbody></table></div>
      <div style="margin-top:8px"><button class="btn sm" data-act="day-new" data-fid="${esc(s.f)}">Lançar dia manualmente</button></div></div></td></tr>`;
    return `<tr class="sum ${open ? "open" : ""}" data-act="rep-toggle" data-fid="${esc(s.f)}" tabindex="0">
      <td class="who"><span class="caret">▸</span><span class="nm">${esc(e.nome)}</span> <span class="cg">${esc(e.codigo || "")}</span></td>
      <td class="r num">${s.dias}${s.faltas ? ` <span class="tag inc">${s.faltas} falta${s.faltas > 1 ? "s" : ""}</span>` : ""}</td><td class="r num">${dur(s.prevTot)}</td><td class="r num">${dur(s.tot)}</td>
      <td class="r num">${exCell(s.ex50)}</td><td class="r num">${exCell(s.ex100)}</td>
      <td class="r num">${s.deb > 0 ? `<span class="pos">${dur(s.deb)}</span>` : `<span class="muted">—</span>`}</td>
      <td class="r num ${s.saldo >= 0 ? "neg" : "pos"}">${s.dias ? saldoTxt(s.saldo) : "—"}</td>
      <td>${s.inc ? `<span class="tag inc">${s.inc} dia${s.inc > 1 ? "s" : ""} sem saída</span>` : `<span class="muted">—</span>`}</td></tr>${det}`;
  }).join("")}</tbody></table>
  <p class="muted" style="margin:0;padding:10px 14px;font-size:13px;border-top:1px solid var(--line)">Previstas: horas da escala no período. Extras 50%: o que passa do previsto, e horas trabalhadas em sábados ou dias de folga. Extras 100%: domingos e feriados. Devidas: horas que faltaram, incluindo faltas (use Abonar para atestados e folgas combinadas). Diferenças de até ${tol()} minutos por dia não contam. Banco = extras − devidas. Clique numa linha para ver os dias.</p>`;
  cartoes(out);
}
async function exportCsv() {
  if (!S.rep.data) await loadRep();
  const R = S.rep.data; if (!R) return;
  const q = v => { v = String(v ?? ""); return /[;"\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };
  const lines = [["Código", "Funcionário", "Cargo", "Data", "Dia da semana", "Entrada", "Saída", "Marcações", "Previsto", "Horas trabalhadas", "Extras 50%", "Extras 100%", "Horas devidas", "Situação"].join(";")];
  R.fids.filter(f => S.emps[f]).forEach(f => {
    const e = S.emps[f], s = summarize(f);
    s.rows.forEach(r => {
      const m = r.d ? (r.d.marcacoes || []) : [];
      const ent = m.find(x => x.t === "entrada"), sai = [...m].reverse().find(x => x.t === "saida");
      const sit = r.geral ? "Folga geral" : r.falta ? "Falta" : [r.d.incompleto ? "Sem saída" : "", r.current ? "Em andamento" : "", r.d.editado ? "Ajustado" : "", r.prev.min ? "" : (r.prev.tipo === "feriado" ? "Feriado" : "Folga")].filter(Boolean).join(", ");
      const dt = keyToDate(r.dia);
      lines.push([e.codigo || "", e.nome, e.cargo || "", `${pad(dt.getDate())}/${pad(dt.getMonth() + 1)}/${dt.getFullYear()}`, DOWL[dt.getDay()],
        ent ? hm(ent.ts) : "", sai ? hm(sai.ts) : "", m.map(x => `${SHORT[x.t]} ${hm(x.ts)}`).join(" | "),
        hmm(r.prev.min), hmm(r.min), hmm(r.ex50), hmm(r.ex100), hmm(r.deb), sit].map(q).join(";"));
    });
    if (s.rows.length) lines.push([e.codigo || "", e.nome, e.cargo || "", "TOTAL", `${s.dias} dias, ${s.faltas} faltas`, "", "", "", hmm(s.prevTot), hmm(s.tot), hmm(s.ex50), hmm(s.ex100), hmm(s.deb), `Banco ${hmm(s.saldo)}` + (s.inc ? ` · ${s.inc} sem saída` : "")].map(q).join(";"));
  });
  const blob = new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `ponto_gobox_${R.de}_a_${R.ate}.csv`;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

/* ---------- Escala ---------- */
function renderEscala() {
  if (!S.escMes) S.escMes = mesDe(today());
  const mes = S.escMes; watchMes(mes);
  const [y, m] = mes.split("-").map(Number);
  $("#esc-mes").textContent = `${MES[m - 1]} ${y}`;
  const out = $("#esc-out"), list = empsSorted();
  if (!list.length) { out.innerHTML = `<div class="empty">Cadastre funcionários na aba Equipe para montar a escala.</div>`; return; }
  const nDias = new Date(y, m, 0).getDate(), td = today();
  const dias = Array.from({ length: nDias }, (_, i) => `${mes}-${pad(i + 1)}`);
  renderRodBox(mes);
  out.innerHTML = `<table class="esc"><thead><tr><th class="esc-nome">Funcionário</th>${dias.map(d => { const w = keyToDate(d).getDay(); return `<th class="esc-d ${w === 0 || w === 6 ? "fds" : ""} ${d === td ? "hoje" : ""}"><button data-act="esc-col" data-dia="${d}" title="Aplicar a todos em ${fmtDay(d)}">${DOWC[w][0]}<b>${Number(d.slice(8))}</b></button></th>`; }).join("")}<th class="r">Total</th></tr></thead><tbody>${list.map(e => {
    let tot = 0;
    const cells = dias.map(d => {
      const p = previsto(e, d, S.escalas); tot += p.min;
      const w = keyToDate(d).getDay();
      const cls = [p.turno ? "tu-" + p.turno : "", p.ajustado ? "aj" : "", p.tipo === "feriado" ? "fe" : (!p.min ? "fo" : ""), w === 0 || w === 6 ? "fds" : "", d === td ? "hoje" : ""].join(" ");
      const txt = p.ini ? `<span class="esc-h">${horaCurta(p.ini).replace("h", p.ini.endsWith("00") ? "" : "h")}<br>${horaCurta(p.fim).replace("h", p.fim.endsWith("00") ? "" : "h")}</span>` : p.tipo === "feriado" ? "F" : p.turno === "manha" ? "M" : p.turno === "tarde" ? "T" : (p.min ? horasTxt(p.min).replace(/h$/, "") : "–");
      return `<td class="esc-c ${cls}"><button data-act="esc-cell" data-fid="${esc(e.id)}" data-dia="${d}" title="${esc(e.nome)} · ${fmtDay(d)}: ${p.tipo === "feriado" ? "feriado" : p.ini ? turnoTxt(p) + ", " + horasTxt(p.min) : p.min ? horasTxt(p.min) + (p.turno ? " (" + TURNO[p.turno].toLowerCase() + ")" : "") : "folga"}${p.ajustado ? " (ajustado)" : ""}">${txt}</button></td>`;
    }).join("");
    return `<tr><td class="esc-nome"><div class="nm">${esc(e.nome)}</div><div class="cg">${esc(e.codigo || "")}</div></td>${cells}<td class="r num"><b>${dur(tot)}</b></td></tr>`;
  }).join("")}${picoLinha(list, dias)}</tbody></table>`;
  // Tela estreita: abre já no dia de hoje, em vez de no dia 1º.
  if (S.escRol !== mes && out.clientWidth) { S.escRol = mes; const h = out.querySelector(".esc-d.hoje"); out.scrollLeft = h ? Math.max(0, h.offsetLeft - out.querySelector(".esc-nome").offsetWidth - 40) : 0; }
}
/* Quantas pessoas estão na loja no horário de pico, dia a dia (só conta quem tem horário cadastrado) */
const pico = () => ({ ini: S.cfg.picoIni || "18:00", fim: S.cfg.picoFim || "19:00", min: Number.isFinite(S.cfg.picoMin) ? S.cfg.picoMin : 2 });
function picoLinha(list, dias) {
  if (!list.some(e => e.turnos && e.turnos.A)) return "";
  const P = pico(), a = hmMin(P.ini), z = hmMin(P.fim);
  return `<tr class="pico"><td class="esc-nome"><div class="nm">No pico</div><div class="cg">${horaCurta(P.ini)}–${horaCurta(P.fim)}</div></td>${dias.map(d => {
    const ps = list.map(e => previsto(e, d, S.escalas)); const alguem = ps.some(p => p.ini); if (!alguem) return `<td class="esc-c"></td>`;
    const aberta = ps.some(p => p.ini && hmMin(p.fim) > a); const n = ps.filter(p => p.ini && hmMin(p.ini) <= a && hmMin(p.fim) >= z).length;
    return `<td class="esc-c ${aberta && n < P.min ? "falta" : ""}" title="${fmtDay(d)}: ${aberta ? `${n} pessoa(s) no pico` : "loja fecha antes do pico"}"><b>${aberta ? n : "–"}</b></td>`; }).join("")}<td></td></tr>`;
}
const semAB = dia => empsSorted().some(e => e.turnos && e.turnos.B && temTurnos(e, dia)) ? semanaAB(dia) : "";
/* Escala da semana em texto (WhatsApp) e para imprimir */
function semanaDias(ref) { const d = keyToDate(segundaDe(ref)); return Array.from({ length: 7 }, (_, i) => dayKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() + i))); }
const prevCurto = p => p.ini ? turnoTxt(p) : p.tipo === "feriado" ? "Feriado" : p.min ? horasTxt(p.min) : "Folga";
async function semanaForm(ref) {
  const ds = semanaDias(ref); await loadMeses(ds[0], ds[6]); S.semRef = ds[0]; const ab = semAB(ds[0]), list = empsSorted();
  openModal(`<h2>Escala da semana${ab ? " " + ab : ""}</h2>
    <div class="toolbar" style="margin:0"><button class="btn sm" data-act="sem-nav" data-n="-7" aria-label="Semana anterior">‹</button><b>${fmtDay(ds[0])} a ${fmtDay(ds[6])}</b><button class="btn sm" data-act="sem-nav" data-n="7" aria-label="Próxima semana">›</button></div>
    <div class="table-wrap" id="sem-tab"><table class="sem"><thead><tr><th>Funcionário</th>${ds.map(d => `<th>${DOWC[keyToDate(d).getDay()]} ${Number(d.slice(8))}</th>`).join("")}<th class="r">Horas</th></tr></thead><tbody>${list.map(e => { let t = 0; return `<tr><td><b>${esc(e.nome)}</b></td>${ds.map(d => { const p = previsto(e, d, S.escalas); t += p.min; return `<td class="${p.min ? "" : "muted"}">${prevCurto(p)}</td>`; }).join("")}<td class="r num">${horasTxt(t)}</td></tr>`; }).join("")}</tbody></table></div>
    <div class="foot"><button class="btn" data-act="modal-close">Fechar</button><button class="btn" data-act="sem-print">Imprimir</button><button class="btn primary" data-act="sem-copy">Copiar para o WhatsApp</button></div>`);
  $("#modal-root .dialog").classList.add("larga"); cartoes($("#sem-tab"));
}
async function semanaCopiar() {
  const ds = semanaDias(S.semRef), ab = semAB(ds[0]);
  const t = [`*Escala da semana${ab ? " " + ab : ""}* (${ds[0].slice(8)}/${ds[0].slice(5, 7)} a ${ds[6].slice(8)}/${ds[6].slice(5, 7)})`];
  for (const e of empsSorted()) { t.push("", `*${e.nome}*`); for (const d of ds) { const p = previsto(e, d, S.escalas); t.push(`${DOWC[keyToDate(d).getDay()]} ${d.slice(8)}: ${prevCurto(p)}${p.pausaIni && p.pausaMin ? ` (intervalo ${horaCurta(p.pausaIni)}, ${p.pausaMin} min)` : ""}`); } }
  try { await navigator.clipboard.writeText(t.join("\n")); toast("Copiado. É só colar no WhatsApp."); } catch { toast("Não consegui copiar neste navegador.", true); }
}
/* Troca o dia de duas pessoas */
async function escTrocar(fid, dia, outro, el) {
  const val = p => p.tipo === "feriado" ? { tipo: "feriado", min: 0 } : p.min ? { tipo: "trabalho", min: p.min, ...(p.ini ? { i: p.ini, f: p.fim, p: p.pausaMin, pi: p.pausaIni || "" } : {}) } : { tipo: "folga", min: 0 };
  const a = previsto(S.emps[fid], dia, S.escalas), b = previsto(S.emps[outro], dia, S.escalas);
  el.disabled = true;
  try { await escSalvar([fid], dia, val(b)); await escSalvar([outro], dia, val(a)); closeModal(); toast(`${S.emps[fid].nome} e ${S.emps[outro].nome} trocaram em ${fmtDay(dia)}`); if (S.rep.data) renderRep(); }
  catch (x) { el.disabled = false; $("#esc-err").textContent = errMsg(x); }
}
function escForm(fid, dia) {
  const e = fid ? S.emps[fid] : null;
  const p = e ? previsto(e, dia, S.escalas) : null;
  const padrao = e ? semanaDe(e)[keyToDate(dia).getDay()] : null;
  const opt = (label, tipo, min, extra = "") => `<button class="btn esc-opt" data-act="esc-set" data-tipo="${tipo}" data-min="${min}" data-fid="${esc(fid || "")}" data-dia="${dia}">${label}${extra}</button>`;
  openModal(`<h2>${e ? esc(e.nome) : "Todos os funcionários"}</h2>
    <div class="muted" style="text-transform:capitalize">${DOWL[keyToDate(dia).getDay()]}, ${Number(dia.slice(8))} de ${MES[Number(dia.slice(5, 7)) - 1]}${p ? ` · na escala: ${prevCurto(p).toLowerCase()}${p.semana ? `, semana ${p.semana}` : ""}` : ""}</div>
    <div class="esc-hora"><label class="field">Entrada<input type="time" id="esc-i" value="${p && p.ini || "10:00"}"></label><label class="field">Saída<input type="time" id="esc-f" value="${p && p.fim || "19:00"}"></label><label class="field">Intervalo às<input type="time" id="esc-pi" value="${p && p.pausaIni || "14:00"}"></label><label class="field">Minutos<input type="number" id="esc-p" min="0" max="240" step="5" value="${p && p.ini ? p.pausaMin : 60}"></label>
      <button class="btn primary" data-act="esc-set" data-tipo="horario" data-fid="${esc(fid || "")}" data-dia="${dia}">Usar este horário</button></div>
    ${e && empsSorted().length > 1 ? `<div class="grid2" style="align-items:end"><label class="field">Trocar este dia com<select id="esc-com">${empsSorted().filter(x => x.id !== fid).map(x => `<option value="${esc(x.id)}">${esc(x.nome)} (${prevCurto(previsto(x, dia, S.escalas)).toLowerCase()})</option>`).join("")}</select></label><button class="btn" data-act="esc-troca" data-fid="${esc(fid)}" data-dia="${dia}">Trocar</button></div>` : ""}
    <div class="esc-opts">
      ${opt("Folga", "folga", 0)}
      ${opt("Feriado", "feriado", 0, ` <span class="muted" style="font-size:12px">extra 100%</span>`)}
    </div>
    <div class="form-err" id="esc-err" role="alert"></div>
    <div class="foot">
      <button class="btn ghost" data-act="esc-set" data-tipo="padrao" data-fid="${esc(fid || "")}" data-dia="${dia}">Voltar ao padrão</button>
      <button class="btn" data-act="modal-close">Fechar</button>
    </div>`);
}
async function escSalvar(fids, dia, val) {
  const mes = mesDe(dia), dd = dia.slice(8), ref = doc(db, "escala", mes);
  if (val === null) {
    const atual = S.escalas[mes] || {};
    const patch = {}; fids.forEach(f => { if (atual[f] && atual[f][dd]) patch[`${f}.${dd}`] = deleteField(); });
    if (Object.keys(patch).length) await updateDoc(ref, patch);
  } else {
    const data = {}; fids.forEach(f => { data[f] = { [dd]: { i: deleteField(), f: deleteField(), p: deleteField(), pi: deleteField(), ...val } }; });
    await setDoc(ref, data, { merge: true });
  }
  if (!S.escSubs[mes]) { const s = await getDoc(ref); S.escalas[mes] = s.exists() ? s.data() : {}; }
}
async function escSet(el) {
  const fid = el.dataset.fid, dia = el.dataset.dia, tipo = el.dataset.tipo;
  let val;
  if (tipo === "padrao") val = null;
  else if (tipo === "horario") {
    val = { tipo: "trabalho", i: $("#esc-i").value, f: $("#esc-f").value, pi: $("#esc-pi").value || "", p: Math.max(0, parseInt($("#esc-p").value, 10) || 0) };
    val.min = minTurno(val); if (!val.i || !val.f || !val.min) return $("#esc-err").textContent = "Confira a entrada, a saída e o intervalo.";
  }
  else if (tipo === "outro") {
    const h = parseFloat(String($("#esc-h").value).replace(",", "."));
    if (!(h > 0 && h <= 16)) return $("#esc-err").textContent = "Informe entre 0,5 e 16 horas.";
    val = { tipo: "trabalho", min: Math.round(h * 60) };
  } else val = { tipo, min: Number(el.dataset.min) || 0 };
  const fids = fid ? [fid] : empsSorted().map(e => e.id);
  el.disabled = true;
  try { await escSalvar(fids, dia, val); closeModal(); toast(fid ? "Escala atualizada" : "Escala atualizada para todos"); if (S.rep.data) renderRep(); }
  catch (x) { el.disabled = false; $("#esc-err").textContent = errMsg(x); }
}

/* ---------- Rodízio de sábado ---------- */
const sabados = (de, n) => { const out = []; let d = keyToDate(de); while (d.getDay() !== 6) d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1); for (let i = 0; i < n; i++) out.push(dayKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() + 7 * i))); return out; };
function sabadosDoMes(mes) { const [y, m] = mes.split("-").map(Number); return sabados(`${mes}-01`, 6).filter(d => Number(d.slice(5, 7)) === m); }
function renderRodBox(mes) {
  const box = $("#rod-box"); if (!box) return;
  const r = S.cfg.rodizio;
  if (!r || !r.ativo) { box.innerHTML = ""; return; }
  if (r.ordem.filter(f => S.emps[f] && S.emps[f].ativo !== false).every(f => temTurnos(S.emps[f], `${mes}-01`))) { box.innerHTML = ""; return; } // todos já têm horário próprio, inclusive no sábado
  const sabs = sabadosDoMes(mes), nomes = r.ordem.map(f => S.emps[f]).filter(Boolean);
  const horas = {}; nomes.forEach(e => horas[e.id] = 0);
  box.innerHTML = `<div class="rod-box"><div class="rod-h"><b>Rodízio de sábado ativo</b><span class="muted">manhã ${horasTxt(r.manhaMin)} · tarde ${horasTxt(r.tardeMin)} · desde ${fmtDay(r.inicio)}</span></div>
    <div class="table-wrap"><table><thead><tr><th>Sábado</th><th>Manhã</th><th>Tarde</th><th>Folga</th></tr></thead><tbody>${sabs.map(d => {
      const t = { manha: [], tarde: [], folga: [] };
      nomes.forEach(e => { const p = previsto(e, d, S.escalas); const k = p.turno || (p.min ? "manha" : "folga"); (t[k] || t.folga).push(e.nome + (p.ajustado ? " *" : "")); horas[e.id] += p.min; });
      return `<tr><td class="num">${fmtDay(d)}</td><td>${esc(t.manha.join(", ") || "—")}</td><td>${esc(t.tarde.join(", ") || "—")}</td><td class="muted">${esc(t.folga.join(", ") || "—")}</td></tr>`;
    }).join("")}</tbody></table></div>
    <div class="rod-tot">Sábados no mês: ${nomes.map(e => `<span class="chip">${esc(e.nome)} <b>${dur(horas[e.id])}</b></span>`).join(" ")}</div></div>`;
}
function rodForm() {
  const r = S.cfg.rodizio || {};
  const ativos = empsSorted().map(e => e.id);
  const ordem = (r.ordem || []).filter(f => S.emps[f]);
  ativos.forEach(f => { if (!ordem.includes(f) && !(r.ordem || []).length) ordem.push(f); });
  S.rodDraft = { ordem, fora: ativos.filter(f => !ordem.includes(f)) };
  const prox = sabados(today(), 1)[0];
  openModal(`<h2>Rodízio de sábado</h2>
    <p class="muted" style="margin:0">Todo sábado, o primeiro da vez trabalha de manhã, o segundo à tarde e os outros folgam. A cada semana a ordem gira, então todos trabalham as mesmas horas ao longo do rodízio.</p>
    <div class="field">Ordem do primeiro sábado<div id="rod-list" class="rod-list"></div></div>
    <div class="grid2">
      <label class="field">Primeiro sábado do rodízio<input type="date" id="rod-ini" value="${esc(r.inicio || prox)}"></label>
      <div class="grid2" style="gap:8px">
        <label class="field">Horas manhã<input type="number" id="rod-m" min="0.5" max="12" step="0.5" value="${(r.manhaMin || 240) / 60}"></label>
        <label class="field">Horas tarde<input type="number" id="rod-t" min="0.5" max="12" step="0.5" value="${(r.tardeMin || 240) / 60}"></label>
      </div>
    </div>
    <div class="field">Próximos sábados<div id="rod-prev" class="table-wrap"></div></div>
    <p class="muted" style="margin:0;font-size:12.5px">Os ajustes que você fizer num dia específico da escala (troca, folga, feriado) continuam valendo por cima do rodízio.</p>
    <div class="form-err" id="rod-err" role="alert"></div>
    <div class="foot">${r.ativo ? `<button class="btn ghost" data-act="rod-off">Desligar rodízio</button>` : ""}<button class="btn" data-act="modal-close">Cancelar</button><button class="btn primary" data-act="rod-save">Salvar rodízio</button></div>`);
  ["rod-ini", "rod-m", "rod-t"].forEach(id => $("#" + id).addEventListener("input", rodRender));
  rodRender();
}
function rodDraftCfg() {
  const ini = $("#rod-ini").value, m = parseFloat(String($("#rod-m").value).replace(",", ".")), t = parseFloat(String($("#rod-t").value).replace(",", "."));
  return { ativo: true, ordem: S.rodDraft.ordem, inicio: ini, manhaMin: Math.round((m || 0) * 60), tardeMin: Math.round((t || 0) * 60) };
}
function rodRender() {
  const d = S.rodDraft;
  $("#rod-list").innerHTML = d.ordem.map((f, i) => `<div class="rod-item"><span class="rod-n">${i + 1}º</span><b>${esc(S.emps[f]?.nome || "")}</b>
      <span class="muted" style="font-size:12.5px">${i === 0 ? "manhã no 1º sábado" : i === 1 ? "tarde no 1º sábado" : "folga no 1º sábado"}</span><span style="flex:1"></span>
      <button class="btn sm ghost" data-act="rod-up" data-fid="${esc(f)}" ${i ? "" : "disabled"} aria-label="Subir">↑</button>
      <button class="btn sm ghost" data-act="rod-down" data-fid="${esc(f)}" ${i < d.ordem.length - 1 ? "" : "disabled"} aria-label="Descer">↓</button>
      <button class="btn sm ghost" data-act="rod-toggle" data-fid="${esc(f)}">Tirar</button></div>`).join("")
    + d.fora.map(f => `<div class="rod-item off"><b>${esc(S.emps[f]?.nome || "")}</b><span class="muted" style="font-size:12.5px">fora do rodízio</span><span style="flex:1"></span><button class="btn sm" data-act="rod-toggle" data-fid="${esc(f)}">Incluir</button></div>`).join("");
  const cfg = rodDraftCfg();
  if (!cfg.inicio || cfg.ordem.length < 2) { $("#rod-prev").innerHTML = `<div class="muted" style="padding:8px 0">Escolha a data e pelo menos 2 pessoas.</div>`; return; }
  const sabs = sabados(cfg.inicio, 6);
  $("#rod-prev").innerHTML = `<table><thead><tr><th>Sábado</th><th>Manhã</th><th>Tarde</th><th>Folga</th></tr></thead><tbody>${sabs.map(dia => {
    const t = { manha: [], tarde: [], folga: [] };
    cfg.ordem.forEach(f => { const r = turnoRodizio(f, dia, cfg); t[r.turno].push(S.emps[f]?.nome || ""); });
    return `<tr><td class="num">${fmtDay(dia)}</td><td>${esc(t.manha.join(", "))}</td><td>${esc(t.tarde.join(", "))}</td><td class="muted">${esc(t.folga.join(", ") || "—")}</td></tr>`;
  }).join("")}</tbody></table>`;
}
function rodMove(fid, dir) { const o = S.rodDraft.ordem, i = o.indexOf(fid), j = i + dir; if (i < 0 || j < 0 || j >= o.length) return; [o[i], o[j]] = [o[j], o[i]]; rodRender(); }
function rodToggle(fid) { const d = S.rodDraft; if (d.ordem.includes(fid)) { d.ordem = d.ordem.filter(f => f !== fid); d.fora.push(fid); } else { d.fora = d.fora.filter(f => f !== fid); d.ordem.push(fid); } rodRender(); }
async function rodSave(btn, ativo) {
  const err = $("#rod-err");
  let rod;
  if (ativo) {
    rod = rodDraftCfg();
    if (!rod.inicio) return err.textContent = "Escolha o primeiro sábado.";
    if (keyToDate(rod.inicio).getDay() !== 6) return err.textContent = "A data inicial precisa ser um sábado.";
    if (rod.ordem.length < 2) return err.textContent = "Coloque pelo menos 2 pessoas no rodízio.";
    if (!(rod.manhaMin > 0 && rod.tardeMin > 0)) return err.textContent = "Informe as horas da manhã e da tarde.";
  } else rod = { ...(S.cfg.rodizio || {}), ativo: false };
  btn.disabled = true;
  try { await setDoc(doc(db, "config", "geral"), { rodizio: rod }, { merge: true }); closeModal(); toast(ativo ? "Rodízio de sábado salvo" : "Rodízio desligado"); }
  catch (x) { btn.disabled = false; err.textContent = errMsg(x); }
}

/* ---------- Ajuste de dia ---------- */
const rowHtml = r => `<div class="mrow"><select data-role="t">${Object.keys(LABEL).map(k => `<option value="${k}" ${k === r.t ? "selected" : ""}>${LABEL[k]}</option>`).join("")}</select>
  <input type="time" data-role="time" value="${r.time}" data-off="${r.off}"><button class="btn sm ghost" data-act="mrow-rm" aria-label="Remover">✕</button></div>`;
function dayForm(fid, dia, novaData) {
  const e = S.emps[fid];
  const d = dia ? (S.rep.data?.data[fid] || []).find(x => x.data === dia) : null;
  const base = dia ? keyToDate(dia).getTime() : null;
  const rows = (d?.marcacoes || []).map(x => ({ t: x.t, time: hm(x.ts), off: base ? Math.floor((x.ts - base) / 864e5) : 0 }));
  if (!rows.length) rows.push({ t: "entrada", time: "08:00", off: 0 }, { t: "saida", time: "17:00", off: 0 });
  openModal(`<h2>${dia ? "Ajustar " + fmtDay(dia) : "Lançar dia"}</h2>
    <div class="muted">${esc(e.nome)} · código ${esc(e.codigo || "")}</div>
    ${dia ? "" : `<label class="field">Data<input type="date" id="d-dia" value="${novaData || today()}" max="${today()}"></label>`}
    <div id="mrows" style="display:grid;gap:8px">${rows.map(rowHtml).join("")}</div>
    <div><button class="btn sm" data-act="mrow-add">Adicionar marcação</button></div>
    <p class="muted" style="margin:0;font-size:13px">O dia fica marcado como ajustado no relatório. Remova todas as marcações para apagar o dia.</p>
    <div class="form-err" id="d-err" role="alert"></div>
    <div class="foot"><button class="btn" data-act="modal-close">Cancelar</button><button class="btn primary" data-act="day-save" data-fid="${esc(fid)}" data-dia="${esc(dia || "")}">Salvar dia</button></div>`);
}
async function daySave(fid, diaArg, btn) {
  const dia = diaArg || $("#d-dia")?.value, err = $("#d-err");
  if (!dia) return err.textContent = "Escolha a data.";
  const base = keyToDate(dia).getTime(), marc = [];
  for (const row of document.querySelectorAll("#mrows .mrow")) {
    const t = $("[data-role=t]", row).value, inp = $("[data-role=time]", row), v = inp.value;
    if (!v) return err.textContent = "Preencha todos os horários.";
    const [h, mi] = v.split(":").map(Number);
    const d = new Date(base); d.setDate(d.getDate() + Number(inp.dataset.off || 0)); d.setHours(h, mi, 0, 0);
    marc.push({ t, ts: d.getTime() });
  }
  marc.sort((a, b) => a.ts - b.ts);
  if (marc.length && marc[0].t !== "entrada") return err.textContent = "A primeira marcação do dia precisa ser uma entrada.";
  const e = S.emps[fid], last = marc[marc.length - 1];
  const incompleto = !!last && last.t !== "saida" && dia < today();
  btn.disabled = true;
  try {
    const b = writeBatch(db);
    if (!marc.length) {
      b.delete(doc(db, "funcionarios", fid, "dias", dia));
      if (e.dia === dia) b.update(empRef(fid), { hoje: [], status: "fora", desde: null, incompleto: false });
    } else batchDay(b, e, dia, marc, { incompleto, editado: true });
    await b.commit();
    closeModal(); toast("Dia salvo"); await loadRep();
  } catch (x) { btn.disabled = false; err.textContent = errMsg(x); }
}

/* Correções de um toque: volta da pausa esquecida e saída no horário normal */
/* Dia fechado em que a pausa, ou a volta dela, ficou sem marcar */
const faltouPausa = r => !r.d.incompleto && !r.current && !!completarEsquecido(r.d.marcacoes, r.prev, horaNoDia(r.d.data));
async function corrigirDia(fid, dia, tipo, btn) {
  const e = S.emps[fid], d = (S.rep.data?.data[fid] || []).find(x => x.data === dia); if (!d) return;
  const p = previsto(e, dia, S.escalas), marc = [...d.marcacoes];
  if (tipo === "pausa") {
    const c = completarEsquecido(marc, p, horaNoDia(dia)); if (!c) { toast("Não há o que completar neste dia. Use Ajustar.", true); return; }
    if (!confirm(`${e.nome}, ${fmtDay(dia)}: ${c.motivo}.\n\n${c.pausa ? `Pausa das ${hm(c.pausa)} às ${hm(c.volta)}` : `Volta da pausa às ${hm(c.volta)}`}. O dia fecha em ${dur(derive([...marc, ...c.add]).closedMin)}, sem hora extra.\n\nConfirmar?`)) return;
    marc.push(...c.add);
  } else {
    const c = completarEsquecido(marc, p, horaNoDia(dia)); if (!c || !c.saida) { toast("Este dia já tem saída. Use Ajustar.", true); return; }
    marc.push(...c.add);
  }
  btn.disabled = true;
  try { const b = writeBatch(db); batchDay(b, e, dia, marc, { incompleto: false, editado: true }); await b.commit(); toast("Dia corrigido"); await loadRep(); } catch (x) { btn.disabled = false; toast(errMsg(x), true); }
}

/* ---------- eventos ---------- */
document.addEventListener("click", async ev => {
  const el = ev.target.closest("[data-act],[data-tab]"); if (!el) return;
  if (el.dataset.tab) { S.tab = el.dataset.tab; showTab(); return; }
  const a = el.dataset.act, fid = el.dataset.fid;
  switch (a) {
    case "modal-bg": if (ev.target === el) closeModal(); break;
    case "modal-close": closeModal(); break;
    case "sair": await signOut(auth); location.reload(); break;
    case "cfg": cfgForm(); break;
    case "cfg-save": cfgSave(el); break;
    case "tur-open": turnosForm(fid); break;
    case "tur-sem": turLer(); S.tur.sem = el.dataset.sem; turDesenhar(); break;
    case "tur-pre": turLer(); for (const d of Object.keys(S.tur[S.tur.sem])) S.tur[S.tur.sem][d] = { ...TUR_PRE[el.dataset.p] }; turDesenhar(); break;
    case "tur-save": turSalvar(el); break;
    case "tur-del": if (confirm("Tirar os horários e voltar para a jornada antiga, só em quantidade de horas?")) { try { await updateDoc(empRef(fid), { turnos: deleteField() }); closeModal(); toast("Horários retirados"); } catch (x) { toast(errMsg(x), true); } } break;
    case "sem-open": semanaForm(S.escMes === mesDe(today()) || !S.escMes ? today() : `${S.escMes}-01`); break;
    case "sem-nav": { const d = keyToDate(S.semRef); semanaForm(dayKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() + Number(el.dataset.n)))); break; }
    case "sem-copy": semanaCopiar(); break;
    case "sem-print": { const w = document.createElement("div"); w.id = "print-area"; w.innerHTML = `<h1>${$("#modal-root h2").textContent}</h1><p>${$("#modal-root .toolbar b").textContent}</p>${$("#sem-tab").innerHTML}`; document.body.append(w); document.body.classList.add("imprimindo"); window.print(); document.body.classList.remove("imprimindo"); w.remove(); break; }
    case "esc-troca": escTrocar(fid, el.dataset.dia, $("#esc-com").value, el); break;
    case "fix-pausa": corrigirDia(fid, el.dataset.dia, "pausa", el); break;
    case "fix-saida": corrigirDia(fid, el.dataset.dia, "saida", el); break;
    case "emp-new": empForm(null); break;
    case "emp-edit": empForm(fid); break;
    case "emp-save": empSave(fid || null, el); break;
    case "emp-del": empDelForm(fid); break;
    case "emp-off": el.disabled = true; try { const b = writeBatch(db); b.update(empRef(fid), { ativo: false }); tirarDoRodizio(b, fid); await b.commit(); closeModal(); toast("Funcionário desativado. O histórico continua guardado."); } catch (x) { el.disabled = false; toast(errMsg(x), true); } break;
    case "emp-del-ok": empDelete(fid, el); break;
    case "emp-hist": S.tab = "relatorio"; showTab(); $("#r-fid").value = fid; S.rep.open[fid] = true; loadRep(); break;
    case "u-new": userForm(el.dataset.role); break;
    case "u-save": userSave(el.dataset.role, el); break;
    case "u-del": userDelForm(el.dataset.uid); break;
    case "u-del-ok": userDelete(el.dataset.uid, el.dataset.modo === "com", el); break;
    case "rep-toggle": S.rep.open[fid] = !S.rep.open[fid]; renderRep(); break;
    case "r-mes": case "r-mesant": { const [x, y] = monthRange(a === "r-mes" ? 0 : -1); $("#r-de").value = x; $("#r-ate").value = y; loadRep(); break; }
    case "r-csv": exportCsv(); break;
    case "day-edit": dayForm(fid, el.dataset.dia); break;
    case "day-new": dayForm(fid, null, el.dataset.dia); break;
    case "esc-prev": case "esc-next": { const [y, m] = S.escMes.split("-").map(Number); S.escMes = dayKey(new Date(y, m - 1 + (a === "esc-next" ? 1 : -1), 1)).slice(0, 7); renderEscala(); break; }
    case "esc-cell": escForm(el.dataset.fid, el.dataset.dia); break;
    case "esc-col": escForm(null, el.dataset.dia); break;
    case "esc-set": escSet(el); break;
    case "rod-open": rodForm(); break;
    case "rod-up": case "rod-down": rodMove(el.dataset.fid, a === "rod-up" ? -1 : 1); break;
    case "rod-toggle": rodToggle(el.dataset.fid); break;
    case "rod-save": rodSave(el, true); break;
    case "rod-off": rodSave(el, false); break;
    case "esc-folga": escSalvar([fid], el.dataset.dia, { tipo: "folga", min: 0 }).then(() => { toast("Dia abonado como folga"); loadRep(); }); break;
    case "day-save": daySave(fid, el.dataset.dia, el); break;
    case "mrow-rm": el.closest(".mrow").remove(); break;
    case "mrow-add": { const t = document.createElement("div"); t.innerHTML = rowHtml({ t: "saida", time: "", off: 0 }); $("#mrows").appendChild(t.firstElementChild); break; }
  }
});
document.addEventListener("keydown", ev => {
  if (ev.key === "Escape" && $("#modal-root").innerHTML) closeModal();
  if ((ev.key === "Enter" || ev.key === " ") && ev.target.matches("tr.sum")) { ev.preventDefault(); ev.target.click(); }
});
