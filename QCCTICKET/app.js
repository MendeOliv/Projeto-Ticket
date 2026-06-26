// =========================================================
// DATA STORE
// =========================================================
let currentUser = null;
const OPERATION_AREAS = ['Africell','BAI','ENSA','Multichoice','Q-EASY'];
let authToken = null;
let authExpiresAt = null;
let refreshTimer = null;
// API base — leave empty if serving frontend from the backend origin
// API base URL — ajuste se o backend estiver noutro host/porta
const API_BASE = ''; // Relativo ao servidor que serve o index.html

// local caches (populated from API)
let users = [];
let tickets = [];
let auditLog = [];
let KB = [];

const QUIZ = [
  {q:'Qual prioridade usar para sistema em baixo em produção?',opts:['Baixa','Média','Alta','Não sei'],correct:2},
  {q:'O que fazer ANTES de abrir um ticket?',opts:['Ligar à TI','Consultar a Base de Conhecimento','Esperar que resolva sozinho','Reinstalar Windows'],correct:1},
  {q:'Qual o SLA para tickets de prioridade Média?',opts:['4 horas','12 horas','24 horas','72 horas'],correct:2},
  {q:'Qual o formato correto de username para Operações?',opts:['nome.sobrenome','nome+nº funcionário','inicial+último nome','email completo'],correct:1},
  {q:'Quem pode criar contas no QCCTICKET?',opts:['Qualquer funcionário','Apenas a Direção','Apenas a equipa de TI','O próprio utilizador'],correct:2},
];

const TRAINING_MODULES = [
  {titulo:'Como abrir um ticket corretamente',duracao:'5 min',completado:true},
  {titulo:'Como descrever o seu problema',duracao:'3 min',completado:true},
  {titulo:'Quando usar prioridade Alta',duracao:'4 min',completado:false},
  {titulo:'Boas práticas de segurança digital',duracao:'8 min',completado:false},
  {titulo:'Como acompanhar o seu ticket',duracao:'3 min',completado:false},
];

let quizState = {idx:0,score:0,answered:false};
let idleTimer = null;
const IDLE_TIMEOUT_MS = 15 * 60 * 1000;

// =========================================================
// LOGIN
// =========================================================
function doLogin(){
  const u = document.getElementById('login-user').value.trim();
  const p = document.getElementById('login-pass').value.trim();
  if(!u || !p){ toast('Credenciais inválidas','error'); return; }
  setLoading(true, 'A autenticar...');
  // Call API login
  apiFetch('/api/login', { method: 'POST', body: JSON.stringify({ username: u, password: p }) })
    .then(res=>{
      authToken = res.token;
      authExpiresAt = res.expires_at || null;
      currentUser = res.user;
      scheduleSessionRefresh();
      document.getElementById('login-screen').style.display='none';
      document.getElementById('sidebar-name').textContent = currentUser.nome.split(' ')[0];
      document.getElementById('sidebar-role').textContent = currentUser.perfil;
      const initials = currentUser.nome.split(' ').map(x=>x[0]).slice(0,2).join('');
      document.getElementById('sidebar-avatar').textContent = initials;
      applyPermissions();
      resetIdleTimer();
      // Populate caches from API
      Promise.all([fetchTickets(), fetchKB(), fetchUsers(), fetchAudit()]).then(()=>{
        refreshAll();
        updateBadge();
        toast('Bem-vindo, '+currentUser.nome.split(' ')[0]+'!','success');
      }).catch(()=>{ refreshAll(); updateBadge(); toast('Bem-vindo, '+currentUser.nome.split(' ')[0]+'!','success'); })
        .finally(()=>setLoading(false));
    })
    .catch(err=>{ setLoading(false); toast('Credenciais inválidas: '+err.message,'error'); });
}

function isAdmin(){
  return currentUser && currentUser.perfil==='Admin';
}

function isDirector(){
  return currentUser && currentUser.perfil==='Diretor Geral';
}

function isResponsavel(){
  return currentUser && (currentUser.perfil==='Responsável' || currentUser.perfil==='ResponsÃ¡vel');
}

function isTech(){
  return currentUser && (currentUser.perfil==='Técnico' || currentUser.perfil==='TÃ©cnico');
}

function isSupportStaff(){
  return isAdmin() || isResponsavel() || isTech();
}

function isCliente(){
  return currentUser && currentUser.perfil==='Cliente';
}

function canManageTickets(){
  return isAdmin() || isResponsavel() || isTech();
}

function canCreateTickets(){
  return !!currentUser && !isDirector();
}

function canViewReports(){
  return isAdmin() || isDirector() || isResponsavel() || isTech();
}

function canViewUsers(){
  return isAdmin() || isDirector();
}

function canAccessSection(section){
  if(!currentUser) return section === 'dashboard';
  const rules = {
    dashboard: true,
    tickets: true,
    'novo-ticket': canCreateTickets(),
    relatorios: canViewReports(),
    utilizadores: canViewUsers(),
    ranking: canViewReports() || isTech(),
    auditoria: isAdmin(),
    'base-conhecimento': true,
    treinamento: !isCliente()
  };
  return !!rules[section];
}

function canAccessTicket(ticket){
  return !!ticket && getVisibleTickets([ticket]).length===1;
}

function getVisibleTickets(source=tickets){
  if(!currentUser) return source;
  if(isCliente()){
    return source.filter(t=>t.origem===currentUser.area);
  }
  if(isTech() || isResponsavel()){
    return source.filter(t=>t.areaTI===currentUser.area);
  }
  if(currentUser.perfil==='Utilizador'){
    return source.filter(t=>t.nome===currentUser.nome || (currentUser.email && t.email===currentUser.email));
  }
  return source;
}

function applyPermissions(){
  const navMap = {
    'nav-relatorios':'relatorios',
    'nav-users':'utilizadores',
    'nav-ranking':'ranking',
    'nav-audit':'auditoria',
    'nav-new-ticket':'novo-ticket'
  };
  Object.entries(navMap).forEach(([id,section])=>{
    const el=document.getElementById(id);
    if(el) el.style.display = canAccessSection(section)?'flex':'none';
  });
  const tiSection=document.getElementById('nav-ti-section');
  if(tiSection) tiSection.style.display = ['relatorios','utilizadores','ranking','auditoria'].some(canAccessSection)?'':'none';
  const training=document.getElementById('nav-training');
  if(training) training.style.display = isCliente()?'none':'flex';
  const newTicketBtn=document.getElementById('topbar-new-ticket');
  if(newTicketBtn) newTicketBtn.style.display = canAccessSection('novo-ticket')?'inline-flex':'none';
  const newUserBtn=document.getElementById('btn-new-user');
  if(newUserBtn) newUserBtn.style.display = isAdmin()?'inline-flex':'none';
  const kbAdd = document.getElementById('kb-add-btn');
  if(kbAdd) kbAdd.style.display = isSupportStaff()?'inline-flex':'none';
  const runTestsBtn = document.getElementById('run-tests-btn');
  if(runTestsBtn) runTestsBtn.style.display = isAdmin() ? 'inline-flex' : 'none';
  configureNewTicketForm();
}

function recoverPassword(){
  const username = document.getElementById('login-user').value.trim();
  if(!username){ toast('Informe o utilizador para recuperar a senha','error'); return; }
  apiFetch('/api/reset-request', { method:'POST', body: JSON.stringify({ username }) })
    .then(data=>{
      if(!data.reset_token){
        toast(data.message || 'Pedido de recuperação registado','success');
        return;
      }
      showModal(`
        <div class="modal-header"><div class="modal-title">Recuperação de senha</div><button class="modal-close" onclick="closeModal()">×</button></div>
        <div class="modal-body">
          <div style="font-size:13px;color:var(--text2);line-height:1.6;margin-bottom:12px">Token de recuperação gerado para teste. Em produção este token deve ser enviado por email.</div>
          <textarea readonly style="min-height:96px">${data.reset_token}</textarea>
        </div>
        <div class="modal-footer"><button class="btn" onclick="closeModal()">Fechar</button></div>
      `);
    })
    .catch(err=>toast('Erro ao recuperar senha: '+err.message,'error'));
}

function logout(reason='Sessão terminada'){
  if(currentUser) addAuditLog(currentUser.username,reason);
  currentUser = null;
  authToken = null;
  authExpiresAt = null;
  clearTimeout(refreshTimer);
  clearTimeout(idleTimer);
  closeModal();
  document.getElementById('login-screen').style.display='flex';
  document.getElementById('login-pass').value='';
  document.querySelectorAll('.section').forEach(s=>s.classList.remove('active'));
  document.getElementById('section-dashboard').classList.add('active');
  document.getElementById('topbar-title').textContent='Dashboard';
  toast(reason,'error');
}

function resetIdleTimer(){
  if(!currentUser) return;
  clearTimeout(idleTimer);
  idleTimer = setTimeout(()=>logout('Sessão encerrada por inatividade'), IDLE_TIMEOUT_MS);
}

function configureNewTicketForm(){
  const origem = document.getElementById('nt-origem');
  const areaTI = document.getElementById('nt-area-ti');
  const areaTIGroup = document.getElementById('nt-area-ti-group');
  const nome = document.getElementById('nt-nome');
  const email = document.getElementById('nt-email');
  const emailLabel = document.getElementById('nt-email-label');
  if(!origem || !areaTI || !emailLabel) return;

  if(isCliente()){
    origem.value = currentUser.area;
    origem.disabled = true;
    areaTI.value = 'Redes & Sistemas';
    areaTIGroup.style.display = 'none';
    if(nome) nome.value = currentUser.nome;
    if(email && !email.value) email.value = currentUser.email || '';
    emailLabel.classList.remove('required');
    email.placeholder = 'Opcional para Cliente';
  } else {
    origem.disabled = false;
    areaTIGroup.style.display = '';
    emailLabel.classList.add('required');
    if(email) email.placeholder = 'email@quality.co.ao';
  }
}

// =========================================================
// NAVIGATION
// =========================================================
function showSection(name, btn){
  if(!canAccessSection(name)){
    toast('Sem permissão para aceder a esta secção','error');
    return;
  }
  const section = document.getElementById('section-'+name);
  if(!section){
    toast('Secção indisponível nesta versão','error');
    return;
  }
  document.querySelectorAll('.section').forEach(s=>s.classList.remove('active'));
  section.classList.add('active');
  document.querySelectorAll('.nav-item').forEach(b=>b.classList.remove('active'));
  if(btn) btn.classList.add('active');
  document.getElementById('topbar-title').textContent = {
    dashboard:'Dashboard',tickets:'Tickets',
    'novo-ticket':'Novo Ticket','relatorios':'Relatórios',
    utilizadores:'Gestão de Utilizadores',ranking:'Top Técnicos',
    auditoria:'Auditoria','base-conhecimento':'Base de Conhecimento',
    treinamento:'Treinamento + Quiz'
  }[name]||name;
  // Render relevant section
  // Render relevant section
  if(name==='dashboard') { fetchTickets().then(renderDashboard).catch(()=>renderDashboard()); }
  if(name==='tickets') { fetchTickets().then(renderTicketsTable).catch(()=>renderTicketsTable()); }
  if(name==='novo-ticket') configureNewTicketForm();
  if(name==='relatorios') { Promise.all([fetchTickets(), fetchUsers()]).then(renderRelatorios).catch(()=>renderRelatorios()); }
  if(name==='utilizadores') { fetchUsers().then(renderUsers).catch(()=>renderUsers()); }
  if(name==='ranking') renderRanking('Todos','mensal-list'),renderRanking('Todos','trimestral-list');
  if(name==='auditoria') { fetchAudit().then(renderAudit).catch(()=>renderAudit()); }
  if(name==='base-conhecimento') { fetchKB().then(renderKB).catch(()=>renderKB()); }
  if(name==='treinamento') renderTraining();
}

// =========================================================
// API helpers / data sync
// =========================================================
function apiFetch(path, opts={}){
  const headers = (opts.headers||{});
  if(!headers['Content-Type'] && !(opts.body instanceof FormData)) headers['Content-Type']='application/json';
  if(authToken) headers['Authorization']='Bearer '+authToken;
  const final = Object.assign({}, opts, { headers });
  const url = (path.startsWith('http') || path.startsWith('https')) ? path : (API_BASE + path);
  return fetch(url, final).then(async r=>{
    const txt = await r.text();
    try{ var json = txt?JSON.parse(txt):null; }catch(e){ json = null; }
    if(!r.ok){
      const msg = json && json.error ? json.error : (r.statusText||'Erro na API');
      if(r.status===401 && path!=='/api/login'){
        logout('Sessão expirada. Entre novamente.');
      }
      throw new Error(msg);
    }
    return json;
  });
}

function scheduleSessionRefresh(){
  clearTimeout(refreshTimer);
  if(!authExpiresAt || !authToken) return;
  const expires = new Date(authExpiresAt).getTime();
  const delay = Math.max(30000, expires - Date.now() - (5 * 60 * 1000));
  refreshTimer = setTimeout(refreshSession, delay);
}

function refreshSession(){
  if(!authToken || !currentUser) return;
  apiFetch('/api/session/refresh', { method:'POST' })
    .then(res=>{
      authToken = res.token;
      authExpiresAt = res.expires_at || null;
      if(res.user) currentUser = res.user;
      scheduleSessionRefresh();
    })
    .catch(()=>logout('Sessão expirada. Entre novamente.'));
}

function fetchTickets(){
  // apply local filters via query params
  const status = (document.getElementById('filter-status')||{}).value||'';
  const area = (document.getElementById('filter-area')||{}).value||'';
  const prio = (document.getElementById('filter-prio')||{}).value||'';
  const q = new URLSearchParams();
  if(status) q.set('estado', status);
  if(area) q.set('area', area);
  if(prio) q.set('prioridade', prio);
  return apiFetch('/api/tickets?'+q.toString(), { method:'GET' })
    .then(data=>{ tickets = data || []; return tickets; })
    .catch(err=>{ console.warn('fetchTickets failed:', err); toast('Erro ao obter tickets (usar cache)','error'); return tickets; });
}

function fetchKB(){
  return apiFetch('/api/kb', { method: 'GET' })
    .then(data=>{ KB = data || []; return KB; })
    .catch(err=>{ console.warn('fetchKB failed', err); return KB; });
}

function fetchUsers(){
  if(!currentUser || !canViewUsers()) return Promise.resolve([]);
  return apiFetch('/api/users', { method:'GET' })
    .then(data=>{ users = data || []; return users; })
    .catch(err=>{ console.warn('fetchUsers failed', err); return users; });
}

function fetchAudit(){
  if(!currentUser) return Promise.resolve([]);
  if(currentUser.perfil!=='Admin') return Promise.resolve([]);
  return apiFetch('/api/audit', { method:'GET' })
    .then(data=>{ auditLog = data || []; return auditLog; })
    .catch(err=>{ console.warn('fetchAudit failed', err); return auditLog; });
}

// =========================================================
// DASHBOARD
// =========================================================
function renderDashboard(){
  const visibleTickets = getVisibleTickets();
  const open = visibleTickets.filter(t=>t.estado==='Aberto').length;
  const progress = visibleTickets.filter(t=>t.estado==='Em Progresso').length;
  const resolved = visibleTickets.filter(t=>t.estado==='Resolvido'||t.estado==='Fechado').length;
  const slaRisk = visibleTickets.filter(t=>getSLAStatus(t)==='risk'||getSLAStatus(t)==='over').length;

  document.getElementById('stats-grid').innerHTML = `
    <div class="stat-card"><div class="stat-label">Tickets Abertos</div><div class="stat-value stat-blue">${open}</div><div class="stat-sub">aguardando atribuição</div></div>
    <div class="stat-card"><div class="stat-label">Em Progresso</div><div class="stat-value stat-amber">${progress}</div><div class="stat-sub">em resolução</div></div>
    <div class="stat-card"><div class="stat-label">Resolvidos (mês)</div><div class="stat-value stat-green">${resolved}</div><div class="stat-sub">concluídos</div></div>
    <div class="stat-card"><div class="stat-label">SLA em Risco</div><div class="stat-value stat-red">${slaRisk}</div><div class="stat-sub">requerem atenção</div></div>
  `;

  // Week chart
  const days=['Seg','Ter','Qua','Qui','Sex','Sáb','Dom'];
  const vals=[3,5,2,7,4,1,2];
  const max=Math.max(...vals);
  document.getElementById('week-chart').innerHTML = days.map((d,i)=>`
    <div class="chart-bar-col">
      <div style="font-size:10px;color:var(--text3);text-align:center">${vals[i]}</div>
      <div class="chart-bar" style="height:${Math.round(vals[i]/max*60)}px;background:${i===3?'var(--accent)':'rgba(61,111,255,0.4)'}"></div>
      <div class="chart-bar-label">${d}</div>
    </div>
  `).join('');

  // Priority bars
  const alta=visibleTickets.filter(t=>t.prioridade==='Alta').length;
  const media=visibleTickets.filter(t=>t.prioridade==='Média').length;
  const baixa=visibleTickets.filter(t=>t.prioridade==='Baixa').length;
  const total=visibleTickets.length||1;
  document.getElementById('priority-bars').innerHTML = `
    <div class="mini-bar-row"><div class="mini-bar-label">Alta</div><div class="mini-bar-track"><div class="mini-bar-fill" style="width:${Math.round(alta/total*100)}%;background:var(--red)"></div></div><div class="mini-bar-val">${alta}</div></div>
    <div class="mini-bar-row"><div class="mini-bar-label">Média</div><div class="mini-bar-track"><div class="mini-bar-fill" style="width:${Math.round(media/total*100)}%;background:var(--amber)"></div></div><div class="mini-bar-val">${media}</div></div>
    <div class="mini-bar-row"><div class="mini-bar-label">Baixa</div><div class="mini-bar-track"><div class="mini-bar-fill" style="width:${Math.round(baixa/total*100)}%;background:var(--green)"></div></div><div class="mini-bar-val">${baixa}</div></div>
  `;

  // Recent tickets (5)
  const recent = [...visibleTickets].sort((a,b)=>b.id.localeCompare(a.id)).slice(0,5);
  document.getElementById('dash-recent').innerHTML = `<table><thead><tr><th>ID</th><th>Título</th><th>Estado</th><th>Prioridade</th></tr></thead><tbody>
    ${recent.map(t=>`<tr onclick="openTicketDetail('${t.id}')" style="cursor:pointer">
      <td><span style="font-family:'DM Mono',monospace;font-size:11px;color:var(--accent)">${t.id}</span></td>
      <td style="max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${t.titulo}</td>
      <td>${badgeEstado(t.estado)}</td>
      <td>${badgePrio(t.prioridade)}</td>
    </tr>`).join('')}
  </tbody></table>`;

  // SLA risk
  const riskT = visibleTickets.filter(t=>getSLAStatus(t)!=='ok' && t.estado!=='Resolvido' && t.estado!=='Fechado');
  document.getElementById('sla-risk-list').innerHTML = riskT.length ? riskT.map(t=>`
    <div style="display:flex;align-items:center;gap:8px;padding:8px 0;border-bottom:1px solid var(--border);cursor:pointer" onclick="openTicketDetail('${t.id}')">
      <span style="font-family:'DM Mono',monospace;font-size:11px;color:var(--accent)">${t.id}</span>
      <span style="flex:1;font-size:12px">${t.titulo}</span>
      <span class="${getSLAStatus(t)==='over'?'sla-over':'sla-warn'}">${getSLAStatus(t)==='over'?'⚡ Expirado':'⚠ Em risco'}</span>
    </div>
  `).join('') : '<div style="font-size:13px;color:var(--text3);padding:12px 0">✅ Todos os SLAs dentro do prazo</div>';

  const hasSLARisk = riskT.length > 0;
  document.getElementById('sla-alert').style.display = hasSLARisk?'inline-flex':'none';
}

function getSLAStatus(t){
  const pct = t.horasDecorridas / t.slaHoras;
  if(pct >= 1) return 'over';
  if(pct >= 0.75) return 'risk';
  return 'ok';
}

function getSLALabel(t){
  const rem = Math.max(0, t.slaHoras - t.horasDecorridas);
  const s = getSLAStatus(t);
  if(t.estado==='Resolvido'||t.estado==='Fechado') return '<span class="sla-ok">✓ Cumprido</span>';
  if(s==='over') return '<span class="sla-over">⚡ Expirado</span>';
  if(s==='risk') return `<span class="sla-warn">⚠ ${rem.toFixed(0)}h restantes</span>`;
  return `<span class="sla-ok">${rem.toFixed(0)}h restantes</span>`;
}

// =========================================================
// TICKETS TABLE
// =========================================================
function renderTicketsTable(){
  const search = (document.getElementById('search-input')||{}).value||'';
  const status = (document.getElementById('filter-status')||{}).value||'';
  const area = (document.getElementById('filter-area')||{}).value||'';
  const prio = (document.getElementById('filter-prio')||{}).value||'';

  let filtered = getVisibleTickets().filter(t=>{
    if(status && t.estado!==status) return false;
    if(area && t.areaTI!==area) return false;
    if(prio && t.prioridade!==prio) return false;
    if(search && !t.titulo.toLowerCase().includes(search.toLowerCase()) && !t.id.includes(search)) return false;
    return true;
  });

  document.getElementById('tickets-body').innerHTML = filtered.map(t=>`
    <tr>
      <td><span style="font-family:'DM Mono',monospace;font-size:11px;color:var(--accent);cursor:pointer" onclick="openTicketDetail('${t.id}')">${t.id}</span></td>
      <td style="max-width:220px;cursor:pointer" onclick="openTicketDetail('${t.id}')"><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;display:block">${t.titulo}</span><span style="font-size:11px;color:var(--text3)">${t.nome}</span></td>
      <td>${badgeArea(t.areaTI)}</td>
      <td><span style="font-size:12px;color:var(--text2)">${t.origem}</span></td>
      <td>${badgePrio(t.prioridade)}</td>
      <td>${badgeEstado(t.estado)}</td>
      <td style="font-size:12px">${getSLALabel(t)}</td>
      <td style="font-size:12px;color:var(--text2)">${t.tecnico||'—'}</td>
      <td style="font-size:11px;color:var(--text3)">${t.data}</td>
      <td>
        <div style="display:flex;gap:4px">
          <button class="btn sm" onclick="openTicketDetail('${t.id}')">Ver</button>
          ${canManageTickets() ? `<button class="btn sm success" onclick="resolveTicket('${t.id}')">✓</button>` : ''}
        </div>
      </td>
    </tr>
  `).join('') || '<tr><td colspan="10" style="text-align:center;color:var(--text3);padding:24px">Nenhum ticket encontrado</td></tr>';
}

// =========================================================
// TICKET DETAIL MODAL
// =========================================================
function openTicketDetail(id){
  // fetch ticket details from API
  apiFetch('/api/tickets/'+id, { method: 'GET' })
    .then(data=>{
      const t = data.ticket;
      const hist = data.historico || [];
      if(!t) return toast('Ticket não encontrado','error');
      if(!canAccessTicket(t)) return toast('Sem permissão para visualizar este ticket','error');
      const canManageTicket = canManageTickets();
      showModal(`
        <div class="modal-header">
          <div>
            <span style="font-family:'DM Mono',monospace;font-size:12px;color:var(--accent)">${t.id}</span>
            <div class="modal-title">${t.titulo}</div>
          </div>
          <button class="modal-close" onclick="closeModal()">✕</button>
        </div>
        <div class="modal-body">
          <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:10px;margin-bottom:16px">
            <div><div style="font-size:11px;color:var(--text3)">Estado</div><div style="margin-top:4px">${badgeEstado(t.estado)}</div></div>
            <div><div style="font-size:11px;color:var(--text3)">Prioridade</div><div style="margin-top:4px">${badgePrio(t.prioridade)}</div></div>
            <div><div style="font-size:11px;color:var(--text3)">SLA</div><div style="margin-top:6px;font-size:12px">${getSLALabel(t)}</div></div>
            <div><div style="font-size:11px;color:var(--text3)">Área de TI</div><div style="margin-top:4px">${badgeArea(t.areaTI)}</div></div>
            <div><div style="font-size:11px;color:var(--text3)">Origem</div><div style="margin-top:6px;font-size:12px">${t.origem}</div></div>
            <div><div style="font-size:11px;color:var(--text3)">Técnico</div><div style="margin-top:6px;font-size:12px">${t.tecnico||'Não atribuído'}</div></div>
          </div>
          <div style="margin-bottom:16px">
            <div style="font-size:11px;color:var(--text3);margin-bottom:6px">Solicitante</div>
            <div style="font-size:13px">${t.nome} · ${t.email||''}</div>
          </div>
          <div style="margin-bottom:16px">
            <div style="font-size:11px;color:var(--text3);margin-bottom:6px">Descrição</div>
            <div style="font-size:13px;color:var(--text2);line-height:1.6;background:var(--bg3);padding:10px 14px;border-radius:var(--radius-sm)">${t.descricao}</div>
          </div>
          ${canManageTicket ? `
          <div style="margin-bottom:16px;display:flex;gap:8px;flex-wrap:wrap">
            <select id="det-estado" style="width:auto;padding:6px 10px;font-size:12px">
              ${['Aberto','Em Progresso','Aguardando Utilizador','Reencaminhado','Resolvido','Fechado'].map(e=>`<option${e===t.estado?' selected':''}>${e}</option>`).join('')}
            </select>
            <select id="det-tecnico" style="width:auto;padding:6px 10px;font-size:12px">
              ${users.filter(u=>u.perfil==='Técnico'||u.perfil==='Admin'||u.perfil==='Responsável').filter(u=>isAdmin() || u.area===t.areaTI).map(u=>`<option${u.nome===t.tecnico?' selected':''}>${u.nome}</option>`).join('')}
            </select>
            <select id="det-reencaminhar" style="width:auto;padding:6px 10px;font-size:12px">
              <option value="">Reencaminhar para...</option>
              <option>Redes & Sistemas</option><option>Desenvolvimento</option>
            </select>
            <button class="btn sm primary" onclick="updateTicket('${t.id}')">Guardar alterações</button>
          </div>
          <div style="margin-bottom:12px">
            <div style="font-size:11px;color:var(--text3);margin-bottom:6px">Adicionar nota</div>
            <div style="display:flex;gap:8px">
              <input type="text" id="det-nota" placeholder="Escreva uma nota..." style="flex:1">
              <button class="btn sm" onclick="addNota('${t.id}')">Adicionar</button>
            </div>
          </div>` : ''}
          <div>
            <div style="font-size:11px;color:var(--text3);margin-bottom:10px">Histórico</div>
            <ul class="timeline">
              ${hist.map(h=>`<li class="timeline-item"><div class="timeline-dot">📌</div><div class="timeline-content"><div class="time">${h.tempo}</div><div class="desc">${h.acao}</div></div></li>`).join('')}
            </ul>
          </div>
        </div>
      `);
    })
    .catch(err=>{ toast('Erro ao carregar ticket: '+err.message,'error'); });
}

function updateTicket(id){
  const novoEstado = document.getElementById('det-estado') ? document.getElementById('det-estado').value : null;
  const novoTecnico = document.getElementById('det-tecnico') ? document.getElementById('det-tecnico').value : null;
  const reenc = document.getElementById('det-reencaminhar') ? document.getElementById('det-reencaminhar').value : null;
  if(!canManageTickets()) return toast('Sem permissão para atualizar este ticket','error');

  const payload = {};
  if(reenc) payload.areaTI = reenc, payload.estado = 'Reencaminhado';
  if(novoEstado) payload.estado = novoEstado;
  if(novoTecnico) payload.tecnico = novoTecnico;

  apiFetch('/api/tickets/'+id, { method: 'PUT', body: JSON.stringify(payload) })
    .then(()=>{
      closeModal();
      toast('Ticket atualizado com sucesso','success');
      // refresh
      fetchTickets().then(()=>{ updateBadge(); });
    })
    .catch(err=>{ toast('Erro ao atualizar ticket: '+err.message,'error'); });
}

function addNota(id){
  const nota = document.getElementById('det-nota').value.trim();
  if(!nota) return;
  if(!canManageTickets()) return toast('Sem permissão para adicionar nota neste ticket','error');
  apiFetch('/api/tickets/'+id, { method: 'PUT', body: JSON.stringify({ nota }) })
    .then(()=>{
      document.getElementById('det-nota').value='';
      toast('Nota adicionada','success');
      // refresh modal content
      openTicketDetail(id);
    })
    .catch(err=> toast('Erro ao adicionar nota: '+err.message,'error'));
}

function resolveTicket(id){
  if(!canManageTickets()) return toast('Sem permissão para resolver este ticket','error');
  apiFetch('/api/tickets/'+id, { method: 'PUT', body: JSON.stringify({ estado: 'Resolvido' }) })
    .then(()=>{ fetchTickets().then(()=>{ renderTicketsTable(); updateBadge(); toast('Ticket marcado como resolvido','success'); }); })
    .catch(err=> toast('Erro ao resolver ticket: '+err.message,'error'));
}

// =========================================================
// CRIAR TICKET
// =========================================================
function criarTicket(){
  configureNewTicketForm();
  const nome = document.getElementById('nt-nome').value.trim();
  const email = document.getElementById('nt-email').value.trim();
  const descricao = document.getElementById('nt-descricao').value.trim();
  if(!nome||(!isCliente()&&!email)||!descricao){ toast('Preencha todos os campos obrigatórios','error'); return; }

  const prio = document.getElementById('nt-prioridade').value;
  const origem = isCliente() ? currentUser.area : document.getElementById('nt-origem').value;
  const areaTI = isCliente() ? 'Redes & Sistemas' : document.getElementById('nt-area-ti').value;
  const payload = { nome, email, descricao, prioridade: prio, origem, areaTI };

  apiFetch('/api/tickets', { method: 'POST', body: JSON.stringify(payload) })
    .then(res=>{
      document.getElementById('nt-nome').value='';
      document.getElementById('nt-email').value='';
      document.getElementById('nt-descricao').value='';
      document.getElementById('nt-anexo').value='';
      return fetchTickets().then(()=>{
        toast(`Ticket ${res.id} criado com sucesso!`,'success');
        updateBadge();
        showSection('tickets',null);
        configureNewTicketForm();
      });
    })
    .catch(err=>toast('Erro ao criar ticket: '+err.message,'error'));
}

// =========================================================
// RELATORIOS
// =========================================================
function parseTicketDate(value){
  const match = String(value).match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if(!match) return null;
  return new Date(Number(match[3]), Number(match[2])-1, Number(match[1]));
}

function getFilteredReportTickets(){
  const start = (document.getElementById('rel-date-start')||{}).value||'';
  const end = (document.getElementById('rel-date-end')||{}).value||'';
  const tecnico = (document.getElementById('rel-filter-tecnico')||{}).value||'';
  const prio = (document.getElementById('rel-filter-prio')||{}).value||'';
  const area = (document.getElementById('rel-filter-area')||{}).value||'';
  const startDate = start ? new Date(start+'T00:00:00') : null;
  const endDate = end ? new Date(end+'T23:59:59') : null;

  return getVisibleTickets().filter(t=>{
    const ticketDate = parseTicketDate(t.data);
    if(startDate && ticketDate && ticketDate < startDate) return false;
    if(endDate && ticketDate && ticketDate > endDate) return false;
    if(tecnico && t.tecnico!==tecnico) return false;
    if(prio && t.prioridade!==prio) return false;
    if(area && t.areaTI!==area) return false;
    return true;
  });
}

function populateReportFilters(){
  const tecnicoSelect = document.getElementById('rel-filter-tecnico');
  if(!tecnicoSelect) return;
  const selected = tecnicoSelect.value;
  const tecnicos = [...new Set(getVisibleTickets().map(t=>t.tecnico).filter(Boolean))].sort();
  tecnicoSelect.innerHTML = '<option value="">Todos os técnicos</option>' + tecnicos.map(t=>`<option${t===selected?' selected':''}>${t}</option>`).join('');
}

function clearReportFilters(){
  ['rel-date-start','rel-date-end','rel-filter-tecnico','rel-filter-prio','rel-filter-area'].forEach(id=>{
    const el=document.getElementById(id);
    if(el) el.value='';
  });
  renderRelatorios();
}

function renderRelatorios(){
  populateReportFilters();
  const reportTickets = getFilteredReportTickets();
  const redes = reportTickets.filter(t=>t.areaTI==='Redes & Sistemas').length;
  const dev = reportTickets.filter(t=>t.areaTI==='Desenvolvimento').length;
  const total=reportTickets.length||1;
  document.getElementById('rel-area').innerHTML=`
    <div class="mini-bar-row"><div class="mini-bar-label">Redes & Sist.</div><div class="mini-bar-track"><div class="mini-bar-fill" style="width:${Math.round(redes/total*100)}%;background:var(--cyan)"></div></div><div class="mini-bar-val">${redes}</div></div>
    <div class="mini-bar-row"><div class="mini-bar-label">Desenvolvimento</div><div class="mini-bar-track"><div class="mini-bar-fill" style="width:${Math.round(dev/total*100)}%;background:var(--purple)"></div></div><div class="mini-bar-val">${dev}</div></div>
  `;

  const origens = {};
  reportTickets.forEach(t=>{ origens[t.origem]=(origens[t.origem]||0)+1; });
  const maxO=Math.max(...Object.values(origens),1);
  const colors=['var(--accent)','var(--green)','var(--amber)','var(--red)','var(--purple)','var(--cyan)'];
  document.getElementById('rel-origem').innerHTML = Object.entries(origens).map(([k,v],i)=>`
    <div class="mini-bar-row"><div class="mini-bar-label" style="font-size:11px">${k}</div><div class="mini-bar-track"><div class="mini-bar-fill" style="width:${Math.round(v/maxO*100)}%;background:${colors[i%colors.length]}"></div></div><div class="mini-bar-val">${v}</div></div>
  `).join('');

  const slaOk = reportTickets.filter(t=>getSLAStatus(t)==='ok').length;
  const slaPct = Math.round(slaOk/total*100);
  document.getElementById('rel-sla').innerHTML=`
    <div style="font-size:28px;font-weight:600;color:${slaPct>80?'var(--green)':slaPct>50?'var(--amber)':'var(--red)'}">${slaPct}%</div>
    <div style="font-size:12px;color:var(--text3);margin:4px 0 12px">SLA cumprido</div>
    <div class="progress-bar"><div class="progress-fill" style="width:${slaPct}%;background:${slaPct>80?'var(--green)':slaPct>50?'var(--amber)':'var(--red)'}"></div></div>
    <div style="font-size:11px;color:var(--text3);margin-top:8px">${slaOk} de ${total} tickets dentro do prazo</div>
  `;

  const tecnicos = users.filter(u=>u.perfil==='Técnico'||u.perfil==='Admin');
  document.getElementById('rel-tecnico-body').innerHTML = tecnicos.map(u=>{
    const meus = reportTickets.filter(t=>t.tecnico===u.nome);
    const res = meus.filter(t=>t.estado==='Resolvido'||t.estado==='Fechado').length;
    const slaOkT = meus.filter(t=>getSLAStatus(t)==='ok').length;
    const pct = meus.length?Math.round(slaOkT/meus.length*100):100;
    return `<tr>
      <td>${u.nome}</td>
      <td>${badgeArea(u.area)}</td>
      <td>${meus.filter(t=>t.estado==='Aberto'||t.estado==='Em Progresso').length}</td>
      <td>${res}</td>
      <td><span class="${pct>80?'sla-ok':pct>50?'sla-warn':'sla-over'}">${pct}%</span></td>
      <td style="font-size:12px;color:var(--text2)">${Math.floor(Math.random()*8+2)}h médias</td>
    </tr>`;
  }).join('');
}

// =========================================================
// UTILIZADORES
// =========================================================
function renderUsers(){
  document.getElementById('users-body').innerHTML = users.map(u=>`
    <tr>
      <td style="font-family:'DM Mono',monospace;font-size:12px">${u.username}</td>
      <td>${u.nome}</td>
      <td><span class="badge ${u.perfil==='Admin'?'high':u.perfil==='Técnico'?'progress':'open'}">${u.perfil}</span></td>
      <td>${u.area}</td>
      <td style="font-size:12px;color:var(--text3)">${u.ultimoAcesso}</td>
      <td><span class="badge ${u.ativo?'resolved':'closed'}">${u.ativo?'Ativo':'Inativo'}</span></td>
      <td>
        ${currentUser.perfil==='Admin'?`
        <button class="btn sm" onclick="toggleUser(${u.id})">${u.ativo?'Desativar':'Ativar'}</button>
        <button class="btn sm danger" onclick="deleteUser(${u.id})">Remover</button>
        `:'—'}
      </td>
    </tr>
  `).join('');
}

function openUserModal(){
  if(!isAdmin()){
    toast('Apenas Admin pode criar utilizadores','error');
    return;
  }
  showModal(`
    <div class="modal-header"><div class="modal-title">Novo utilizador</div><button class="modal-close" onclick="closeModal()">✕</button></div>
    <div class="modal-body">
      <div class="form-row">
        <div class="form-group"><label class="required">Nome completo</label><input type="text" id="nu-nome" placeholder="António Mafuta"></div>
        <div class="form-group"><label class="required">Email</label><input type="text" id="nu-email" placeholder="antonio@quality.co.ao"></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label class="required">Perfil</label>
          <select id="nu-perfil" onchange="gerarUsername()"><option>Utilizador</option><option>Cliente</option><option>Técnico</option><option>Responsável</option><option>Diretor Geral</option><option>Admin</option></select>
        </div>
        <div class="form-group"><label class="required">Área</label>
          <select id="nu-area" onchange="gerarUsername()">
            <optgroup label="Operações"><option>Africell</option><option>BAI</option><option>ENSA</option><option>Multichoice</option><option>Q-EASY</option></optgroup>
            <optgroup label="Administração"><option>Direção</option><option>RH</option><option>Finanças</option><option>Comercial</option><option>Auditoria</option><option>Redes & Sistemas</option><option>Desenvolvimento</option></optgroup>
          </select>
        </div>
      </div>
      <div class="form-row">
        <div class="form-group"><label>Nº funcionário (Operações)</label><input type="text" id="nu-num" placeholder="11392" oninput="gerarUsername()"></div>
        <div class="form-group"><label>Username gerado</label><input type="text" id="nu-username" placeholder="gerado automaticamente" readonly style="background:var(--bg4)"></div>
      </div>
      <div style="padding:10px 14px;background:rgba(61,111,255,0.08);border-radius:var(--radius-sm);font-size:12px;color:var(--text2)">
        ℹ️ Operações: <strong>nome+nº</strong> (ex: antonio11392) · Administrativo: <strong>inicial+último nome</strong> (ex: amafuta)
      </div>
    </div>
    <div class="modal-footer">
      <button class="btn" onclick="closeModal()">Cancelar</button>
      <button class="btn primary" onclick="criarUser()">Criar utilizador</button>
    </div>
  `);
}

function gerarUsername(){
  const nome = document.getElementById('nu-nome').value.trim();
  const perfil = document.getElementById('nu-perfil').value;
  const area = document.getElementById('nu-area').value;
  const num = document.getElementById('nu-num').value.trim();
  if(!nome) return;
  const partes = nome.toLowerCase().split(' ').filter(x=>x);
  const operacoes=OPERATION_AREAS;
  let u;
  if(operacoes.includes(area) && num){
    u = partes[0]+num;
  } else {
    u = (partes[0][0]||'')+(partes[partes.length-1]||'');
  }
  document.getElementById('nu-username').value = u;
}

function criarUser(){
  if(!isAdmin()){
    toast('Apenas Admin pode criar utilizadores','error');
    return;
  }
  const nome = document.getElementById('nu-nome').value.trim();
  const email = document.getElementById('nu-email').value.trim();
  const perfil = document.getElementById('nu-perfil').value;
  const area = document.getElementById('nu-area').value;
  const username = document.getElementById('nu-username').value.trim();
  if(!nome||!email||!username){ toast('Preencha todos os campos','error'); return; }
  if(perfil==='Cliente' && !OPERATION_AREAS.includes(area)){ toast('Cliente deve estar associado a uma operação','error'); return; }
  apiFetch('/api/users', {
    method:'POST',
    body: JSON.stringify({ username, nome, email, perfil, area, password:'temp1234', ativo:true })
  })
    .then(()=>fetchUsers())
    .then(()=>{
      closeModal();
      renderUsers();
      toast(`Utilizador ${username} criado. Senha temporária: temp1234`,'success');
    })
    .catch(err=>toast('Erro ao criar utilizador: '+err.message,'error'));
}

function toggleUser(id){
  if(!isAdmin()){
    toast('Apenas Admin pode alterar utilizadores','error');
    return;
  }
  const u=users.find(x=>x.id===id);
  if(!u) return;
  const ativo = !u.ativo;
  apiFetch('/api/users/'+id, { method:'PUT', body: JSON.stringify({ ativo }) })
    .then(()=>fetchUsers())
    .then(()=>{ renderUsers(); toast(`Utilizador ${ativo?'ativado':'desativado'}`,'success'); })
    .catch(err=>toast('Erro ao alterar utilizador: '+err.message,'error'));
}

function deleteUser(id){
  if(!isAdmin()){
    toast('Apenas Admin pode remover utilizadores','error');
    return;
  }
  if(!confirm('Remover este utilizador?')) return;
  const u=users.find(x=>x.id===id);
  apiFetch('/api/users/'+id, { method:'DELETE' })
    .then(()=>fetchUsers())
    .then(()=>{ renderUsers(); toast(`Utilizador ${u ? u.username : ''} removido`,'success'); })
    .catch(err=>toast('Erro ao remover utilizador: '+err.message,'error'));
}

// =========================================================
// RANKING
// =========================================================
function renderRanking(filter,listId){
  const visibleTickets = getVisibleTickets();
  const tecnicos = users.filter(u=>(u.perfil==='Técnico'||u.perfil==='Admin'||u.perfil==='Responsável')&&(filter==='Todos'||u.area===filter)&&(isAdmin()||isDirector()||u.area===currentUser.area));
  const ranked = tecnicos.map(u=>{
    const meus = visibleTickets.filter(t=>t.tecnico===u.nome&&(t.estado==='Resolvido'||t.estado==='Fechado'));
    return {...u,resolvidos:meus.length,score:meus.length*10+Math.floor(Math.random()*20)};
  }).sort((a,b)=>b.score-a.score).slice(0,3);

  const medals=['gold','silver','bronze'];
  const emojis=['🥇','🥈','🥉'];
  document.getElementById(listId).innerHTML = ranked.map((u,i)=>`
    <div class="rank-item">
      <div class="rank-num ${medals[i]}">${emojis[i]}</div>
      <div class="avatar ${i===0?'blue':i===1?'purple':'green'}">${u.nome.split(' ').map(x=>x[0]).slice(0,2).join('')}</div>
      <div style="flex:1">
        <div style="font-size:13px;font-weight:500">${u.nome}</div>
        <div style="font-size:11px;color:var(--text3)">${u.area}</div>
      </div>
      <div style="text-align:right">
        <div style="font-size:14px;font-weight:600;color:${i===0?'var(--amber)':'var(--text)'}">${u.resolvidos}</div>
        <div style="font-size:10px;color:var(--text3)">resolvidos</div>
      </div>
    </div>
  `).join('') || '<div style="font-size:13px;color:var(--text3)">Sem dados</div>';
}

// =========================================================
// AUDITORIA
// =========================================================
function renderAudit(){
  document.getElementById('audit-log').innerHTML = auditLog.map(l=>`
    <div class="log-entry">
      <span class="log-time">${l.tempo}</span>
      <span class="log-user">${l.utilizador}</span>
      <span class="log-action">${l.acao}</span>
    </div>
  `).join('');
}

function addAuditLog(user,acao){
  const agora = new Date().toLocaleString('pt-AO',{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'}).replace(',','');
  auditLog.unshift({tempo:agora,utilizador:user,acao});
}

// =========================================================
// BASE DE CONHECIMENTO
// =========================================================
function renderKB(){
  const search = (document.getElementById('kb-search')||{}).value||'';
  const cat = (document.getElementById('kb-cat')||{}).value||'';
  const type = (document.getElementById('kb-type')||{}).value||'';
  const filtered = KB.filter(a=>{
    if(isCliente() && !a.publicoCliente) return false;
    if(cat && a.categoria!==cat) return false;
    if(type && a.tipo!==type) return false;
    if(search && !a.titulo.toLowerCase().includes(search.toLowerCase())) return false;
    return true;
  });
  document.getElementById('kb-grid').innerHTML = filtered.map(a=>`
    <div class="kb-card" onclick="openKBArticle(${a.id})">
      <div class="kb-icon">${a.icone}</div>
      <div class="kb-title">${a.titulo}</div>
      <div class="kb-cat">${a.categoria} · ${labelKBType(a.tipo)} · Atualizado ${a.atualizado}</div>
    </div>
  `).join('') || '<div style="font-size:13px;color:var(--text3)">Nenhum artigo encontrado</div>';
}

function labelKBType(type){
  return {operacional:'Operacional',tecnico:'Técnico',basico:'Básico'}[type] || 'Geral';
}

function openKBArticle(id){
  const a=KB.find(x=>x.id===id);
  if(!a || (isCliente() && !a.publicoCliente)){
    toast('Artigo indisponível para Cliente','error');
    return;
  }
  document.getElementById('kb-grid').parentElement.querySelector('.kb-grid').style.display='none';
  document.getElementById('kb-article-view').style.display='block';
  document.getElementById('kb-art-title').textContent=a.titulo;
  document.getElementById('kb-art-cat').textContent=`${a.categoria} · ${labelKBType(a.tipo)}`;
  document.getElementById('kb-art-content').textContent=a.conteudo;
  document.getElementById('kb-art-updated').innerHTML='Última atualização: '+a.atualizado + (isSupportStaff()?`<div style="margin-top:12px;display:flex;gap:8px"><button class="btn sm" onclick="editKBArticle(${a.id})">Editar</button><button class="btn sm danger" onclick="deleteKBArticle(${a.id})">Remover</button></div>`:'');
}

function closeKBArticle(){
  document.getElementById('kb-grid').style.display='grid';
  document.getElementById('kb-article-view').style.display='none';
}

function openKBModal(){
  if(!isSupportStaff()) return toast('Sem permissão para criar artigos','error');
  showModal(`
    <div class="modal-header"><div class="modal-title">Novo artigo</div><button class="modal-close" onclick="closeModal()">×</button></div>
    <div class="modal-body">
      <div class="form-row">
        <div class="form-group"><label class="required">Título</label><input type="text" id="kb-new-title"></div>
        <div class="form-group"><label class="required">Categoria</label><input type="text" id="kb-new-cat" placeholder="Rede, Acesso, Hardware"></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label>Ícone</label><input type="text" id="kb-new-icon" value="📘"></div>
        <div class="form-group"><label>Tipo</label><select id="kb-new-type"><option value="basico">Básico</option><option value="tecnico">Técnico</option><option value="operacional">Operacional</option></select></div>
      </div>
      <div class="form-group"><label class="required">Conteúdo</label><textarea id="kb-new-content" rows="7"></textarea></div>
      <label style="display:flex;align-items:center;gap:8px"><input type="checkbox" id="kb-new-public" checked style="width:auto"> Visível para Cliente</label>
    </div>
    <div class="modal-footer"><button class="btn" onclick="closeModal()">Cancelar</button><button class="btn primary" onclick="createKBArticle()">Guardar</button></div>
  `);
}

function createKBArticle(){
  const payload = {
    titulo: document.getElementById('kb-new-title').value.trim(),
    categoria: document.getElementById('kb-new-cat').value.trim(),
    icone: document.getElementById('kb-new-icon').value.trim() || '📘',
    tipo: document.getElementById('kb-new-type').value,
    conteudo: document.getElementById('kb-new-content').value.trim(),
    publicoCliente: document.getElementById('kb-new-public').checked
  };
  if(!payload.titulo || !payload.categoria || !payload.conteudo) return toast('Preencha os campos obrigatórios','error');
  apiFetch('/api/kb', { method:'POST', body: JSON.stringify(payload) })
    .then(()=>fetchKB())
    .then(()=>{ closeModal(); renderKB(); toast('Artigo criado','success'); })
    .catch(err=>toast('Erro ao criar artigo: '+err.message,'error'));
}

function editKBArticle(id){
  const a=KB.find(x=>x.id===id);
  if(!a || !isSupportStaff()) return;
  showModal(`
    <div class="modal-header"><div class="modal-title">Editar artigo</div><button class="modal-close" onclick="closeModal()">×</button></div>
    <div class="modal-body">
      <div class="form-row">
        <div class="form-group"><label class="required">Título</label><input type="text" id="kb-edit-title" value="${a.titulo}"></div>
        <div class="form-group"><label class="required">Categoria</label><input type="text" id="kb-edit-cat" value="${a.categoria}"></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label>Ícone</label><input type="text" id="kb-edit-icon" value="${a.icone || '📘'}"></div>
        <div class="form-group"><label>Tipo</label><select id="kb-edit-type"><option value="basico"${a.tipo==='basico'?' selected':''}>Básico</option><option value="tecnico"${a.tipo==='tecnico'?' selected':''}>Técnico</option><option value="operacional"${a.tipo==='operacional'?' selected':''}>Operacional</option></select></div>
      </div>
      <div class="form-group"><label class="required">Conteúdo</label><textarea id="kb-edit-content" rows="7">${a.conteudo}</textarea></div>
      <label style="display:flex;align-items:center;gap:8px"><input type="checkbox" id="kb-edit-public" ${a.publicoCliente?'checked':''} style="width:auto"> Visível para Cliente</label>
    </div>
    <div class="modal-footer"><button class="btn" onclick="closeModal()">Cancelar</button><button class="btn primary" onclick="updateKBArticle(${id})">Guardar</button></div>
  `);
}

function updateKBArticle(id){
  const payload = {
    titulo: document.getElementById('kb-edit-title').value.trim(),
    categoria: document.getElementById('kb-edit-cat').value.trim(),
    icone: document.getElementById('kb-edit-icon').value.trim() || '📘',
    tipo: document.getElementById('kb-edit-type').value,
    conteudo: document.getElementById('kb-edit-content').value.trim(),
    publicoCliente: document.getElementById('kb-edit-public').checked
  };
  if(!payload.titulo || !payload.categoria || !payload.conteudo) return toast('Preencha os campos obrigatórios','error');
  apiFetch('/api/kb/'+id, { method:'PUT', body: JSON.stringify(payload) })
    .then(()=>fetchKB())
    .then(()=>{ closeModal(); closeKBArticle(); renderKB(); toast('Artigo atualizado','success'); })
    .catch(err=>toast('Erro ao atualizar artigo: '+err.message,'error'));
}

function deleteKBArticle(id){
  if(!isSupportStaff() || !confirm('Remover este artigo?')) return;
  apiFetch('/api/kb/'+id, { method:'DELETE' })
    .then(()=>fetchKB())
    .then(()=>{ closeKBArticle(); renderKB(); toast('Artigo removido','success'); })
    .catch(err=>toast('Erro ao remover artigo: '+err.message,'error'));
}

// =========================================================
// TREINAMENTO
// =========================================================
function renderTraining(){
  document.getElementById('training-list').innerHTML = TRAINING_MODULES.map((m,i)=>`
    <div style="display:flex;align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid var(--border);cursor:pointer" onclick="startModule(${i})">
      <span style="font-size:16px">${m.completado?'✅':'⭕'}</span>
      <div style="flex:1">
        <div style="font-size:13px;font-weight:500">${m.titulo}</div>
        <div style="font-size:11px;color:var(--text3)">${m.duracao}</div>
      </div>
      <button class="btn sm">${m.completado?'Rever':'Iniciar'}</button>
    </div>
  `).join('');

  renderQuiz();

  // Maturity bars
  const areas=[{n:'Africell',p:78},{n:'BAI',p:65},{n:'Finanças',p:90},{n:'RH',p:55},{n:'ENSA',p:42}];
  const mx=Math.max(...areas.map(a=>a.p));
  document.getElementById('maturity-bars').innerHTML = areas.map(a=>`
    <div class="mini-bar-row">
      <div class="mini-bar-label">${a.n}</div>
      <div class="mini-bar-track"><div class="mini-bar-fill" style="width:${Math.round(a.p/mx*100)}%;background:${a.p>75?'var(--green)':a.p>50?'var(--amber)':'var(--red)'}"></div></div>
      <div class="mini-bar-val">${a.p}%</div>
    </div>
  `).join('');
}

function startModule(i){
  TRAINING_MODULES[i].completado=true;
  renderTraining();
  toast('Módulo concluído!','success');
}

function renderQuiz(){
  if(quizState.idx>=QUIZ.length){
    document.getElementById('quiz-area').innerHTML=`
      <div style="text-align:center;padding:20px">
        <div style="font-size:32px;margin-bottom:8px">🎉</div>
        <div style="font-size:18px;font-weight:600;margin-bottom:4px">${quizState.score}/${QUIZ.length} corretas</div>
        <div style="font-size:13px;color:var(--text2);margin-bottom:16px">Pontuação: ${Math.round(quizState.score/QUIZ.length*100)}%</div>
        <button class="btn primary" onclick="quizState={idx:0,score:0,answered:false};renderQuiz()">Repetir quiz</button>
      </div>
    `;
    return;
  }
  const q=QUIZ[quizState.idx];
  document.getElementById('quiz-area').innerHTML=`
    <div style="font-size:11px;color:var(--text3);margin-bottom:8px">Pergunta ${quizState.idx+1} de ${QUIZ.length}</div>
    <div style="font-size:14px;font-weight:500;margin-bottom:16px;line-height:1.5">${q.q}</div>
    ${q.opts.map((o,i)=>`<div class="quiz-opt" id="qopt${i}" onclick="answerQuiz(${i})">${o}</div>`).join('')}
  `;
}

function answerQuiz(chosen){
  if(quizState.answered) return;
  quizState.answered=true;
  const q=QUIZ[quizState.idx];
  if(chosen===q.correct) quizState.score++;
  document.querySelectorAll('[id^=qopt]').forEach((el,i)=>{
    if(i===q.correct) el.classList.add('correct');
    else if(i===chosen && chosen!==q.correct) el.classList.add('wrong');
    el.style.cursor='default';
  });
  setTimeout(()=>{ quizState.idx++; quizState.answered=false; renderQuiz(); }, 1200);
}

// =========================================================
// HELPERS
// =========================================================
function badgeEstado(e){
  const map={
    'Aberto':'open','Em Progresso':'progress','Aguardando Utilizador':'waiting',
    'Reencaminhado':'forwarded','Resolvido':'resolved','Fechado':'closed'
  };
  return `<span class="badge ${map[e]||'open'}">${e}</span>`;
}
function badgePrio(p){
  return `<span class="badge ${p==='Alta'?'high':p==='Média'?'medium':'low'}">${p}</span>`;
}
function badgeArea(a){
  return `<span class="badge ${a==='Redes & Sistemas'?'redes':'dev'}">${a}</span>`;
}
function addHist(t,msg){
  const agora=new Date().toLocaleString('pt-AO',{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'}).replace(',','');
  t.historico.push({tempo:agora,acao:msg});
}
function updateBadge(){
  const open=getVisibleTickets().filter(t=>t.estado==='Aberto').length;
  document.getElementById('badge-open').textContent=open;
}
function refreshAll(){
  renderDashboard();
  updateBadge();
}
function showModal(html){
  document.getElementById('modal-container').innerHTML=`<div class="modal-overlay" onclick="closeModalOutside(event)"><div class="modal">${html}</div></div>`;
}
function closeModal(){ document.getElementById('modal-container').innerHTML=''; }
function closeModalOutside(e){ if(e.target.classList.contains('modal-overlay')) closeModal(); }
function toast(msg,type='success'){
  const t=document.createElement('div');
  t.className=`toast ${type}`;
  t.innerHTML=`<span>${type==='success'?'✓':'⚠'}</span>${msg}`;
  document.getElementById('toast-container').appendChild(t);
  setTimeout(()=>t.remove(),3500);
}
function setLoading(active, message='A carregar...'){
  const overlay=document.getElementById('loading-overlay');
  const text=document.getElementById('loading-text');
  if(text) text.textContent=message;
  if(overlay) overlay.style.display=active?'flex':'none';
}
function downloadBlob(filename, content, type){
  const blob = new Blob([content], {type});
  const a=document.createElement('a');
  a.href=URL.createObjectURL(blob);
  a.download=filename;
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href), 1000);
}
function escapeCSV(value){
  return `"${String(value ?? '').replace(/"/g,'""')}"`;
}
function normalizePdfText(value){
  return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^\x20-\x7E]/g,'-');
}
function escapePdfText(value){
  return normalizePdfText(value).replace(/[\\()]/g,'\\$&');
}
function buildSimplePDF(title, lines){
  const contentLines = [
    `BT /F1 16 Tf 40 800 Td (${escapePdfText(title)}) Tj ET`,
    ...lines.slice(0,45).map((line,i)=>`BT /F1 9 Tf 40 ${775-(i*16)} Td (${escapePdfText(line).slice(0,110)}) Tj ET`)
  ];
  const stream = contentLines.join('\n');
  const objects = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >> endobj',
    `4 0 obj << /Length ${stream.length} >> stream\n${stream}\nendstream endobj`,
    '5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj'
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach(obj=>{ offsets.push(pdf.length); pdf += obj + '\n'; });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length+1}\n0000000000 65535 f \n`;
  offsets.slice(1).forEach(offset=>{ pdf += String(offset).padStart(10,'0') + ' 00000 n \n'; });
  pdf += `trailer << /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return pdf;
}
function getReportRows(){
  return getFilteredReportTickets().map(t=>({
    ID:t.id,
    Titulo:t.titulo,
    Origem:t.origem,
    AreaTI:t.areaTI,
    Prioridade:t.prioridade,
    Estado:t.estado,
    Tecnico:t.tecnico || 'Não atribuído',
    Data:t.data,
    SLA:getSLAStatus(t)==='ok'?'OK':getSLAStatus(t)==='risk'?'Em risco':'Expirado'
  }));
}
function exportTickets(){
  const visibleTickets = getVisibleTickets();
  const csvContent = 'ID,Título,Estado,Prioridade,Área TI,Técnico,Data\n'
    + visibleTickets.map(t=>[t.id,t.titulo,t.estado,t.prioridade,t.areaTI,t.tecnico,t.data].map(escapeCSV).join(',')).join('\n');
  downloadBlob('tickets_qcc.csv', '\ufeff'+csvContent, 'text/csv;charset=utf-8');
  toast('Exportação concluída','success');
}
function exportRelatorio(type){
  if(!canViewReports()){
    toast('Sem permissão para exportar relatórios','error');
    return;
  }
  const rows = getReportRows();
  const generated = new Date().toLocaleString('pt-AO');
  if(type==='excel'){
    const headers = Object.keys(rows[0] || {ID:'',Titulo:'',Origem:'',AreaTI:'',Prioridade:'',Estado:'',Tecnico:'',Data:'',SLA:''});
    const body = rows.map(row=>`<tr>${headers.map(h=>`<td>${row[h] ?? ''}</td>`).join('')}</tr>`).join('');
    const html = `<html><head><meta charset="utf-8"></head><body><table border="1"><caption>Relatório QCCTICKET - ${generated}</caption><thead><tr>${headers.map(h=>`<th>${h}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table></body></html>`;
    downloadBlob('relatorio_qcc.xls', html, 'application/vnd.ms-excel;charset=utf-8');
    toast('Relatório Excel exportado','success');
    return;
  }
  const lines = [
    `Gerado em: ${generated}`,
    `Utilizador: ${currentUser.nome} (${currentUser.perfil})`,
    `Total filtrado: ${rows.length}`,
    '',
    ...rows.map(r=>`${r.ID} | ${r.Estado} | ${r.Prioridade} | ${r.AreaTI} | ${r.Origem} | ${r.Tecnico} | ${r.Data}`)
  ];
  downloadBlob('relatorio_qcc.pdf', buildSimplePDF('Relatorio QCCTICKET', lines), 'application/pdf');
  toast('Relatório PDF exportado','success');
}
function exportAudit(){
  if(!canAccessSection('auditoria')){
    toast('Sem permissão para exportar auditoria','error');
    return;
  }
  const csv = 'Tempo,Utilizador,Ação\n' + auditLog.map(l=>[l.tempo,l.utilizador,l.acao].map(escapeCSV).join(',')).join('\n');
  downloadBlob('auditoria_qcc.csv', '\ufeff'+csv, 'text/csv;charset=utf-8');
  toast('Auditoria exportada','success');
}

// =========================================================
// SELF TESTS (Fase 5) - Runner embutido
// =========================================================
function runSelfTests(){
  const results = [];
  const ok = (name)=>results.push({name,ok:true});
  const fail = (name,msg)=>results.push({name,ok:false,msg});
  const prevUser = currentUser;
  if(!currentUser) currentUser = users.find(u=>u.perfil==='Admin') || users[0] || null;
  try{
    if(Array.isArray(users) && users.length>0) ok('Demo users loaded'); else fail('Demo users loaded','Nenhum utilizador demo encontrado');
    if(Array.isArray(tickets) && tickets.length>0) ok('Tickets loaded'); else fail('Tickets loaded','Nenhum ticket encontrado');
    const sample = tickets[0];
    if(sample){
      const required=['id','titulo','estado','prioridade','slaHoras'];
      const missing = required.filter(k=>!(k in sample));
      if(missing.length===0) ok('Campos obrigatórios do ticket'); else fail('Campos obrigatórios do ticket','Faltando: '+missing.join(','));
      const s = getSLAStatus(sample);
      if(['ok','risk','over'].includes(s)) ok('Cálculo SLA'); else fail('Cálculo SLA','Retornado: '+s);
    }
    try{ renderTicketsTable(); renderDashboard(); renderKB(); ok('Renderização das secções'); }catch(e){ fail('Renderização das secções', e.message); }
    // Teste de criação de ticket temporário
    try{
      const before = tickets.length;
      const tmpName = 'AutoTest User';
      const tmpEmail = 'autotest@example.com';
      const ntNome = document.getElementById('nt-nome'); if(ntNome) ntNome.value = tmpName;
      const ntEmail = document.getElementById('nt-email'); if(ntEmail) ntEmail.value = tmpEmail;
      const ntDesc = document.getElementById('nt-descricao'); if(ntDesc) ntDesc.value = 'Ticket criado por teste automático';
      const ntPrio = document.getElementById('nt-prioridade'); if(ntPrio) ntPrio.value = 'Baixa';
      const ntOrig = document.getElementById('nt-origem'); if(ntOrig && ntOrig.options && ntOrig.options.length) ntOrig.value = ntOrig.options[0].value;
      const ntArea = document.getElementById('nt-area-ti'); if(ntArea && ntArea.options && ntArea.options.length) ntArea.value = ntArea.options[0].value;
      criarTicket();
      const after = tickets.length;
      if(after===before+1) ok('Criar ticket (temporário)'); else fail('Criar ticket (temporário)','Ticket não adicionado');
      const idx = tickets.findIndex(t=>t.nome===tmpName && t.email===tmpEmail && t.descricao && t.descricao.includes('teste')); if(idx>=0){ tickets.splice(idx,1); updateBadge(); }
    }catch(e){ fail('Criar ticket (temporário)', e.message); }
  }catch(e){ results.push({name:'Erro geral',ok:false,msg:e.message}); }
  finally{ currentUser = prevUser; }

  const html = results.map(r=>`<div style="padding:6px 0"><strong>${r.ok?'✅':'❌'} ${r.name}</strong>${r.msg?'<div style="color:var(--text3)">'+r.msg+'</div>':''}</div>`).join('');
  showModal(`
    <div class="modal-header"><div class="modal-title">Resultados dos Testes</div><button class="modal-close" onclick="closeModal()">✕</button></div>
    <div class="modal-body">${html}</div>
    <div class="modal-footer"><button class="btn" onclick="closeModal()">Fechar</button></div>
  `);
}

// SLA auto-check
setInterval(()=>{
  const risk=getVisibleTickets().filter(t=>getSLAStatus(t)!=='ok'&&t.estado!=='Resolvido'&&t.estado!=='Fechado');
  document.getElementById('sla-alert').style.display=risk.length?'inline-flex':'none';
},60000);

['click','keydown','mousemove','scroll','touchstart'].forEach(eventName=>{
  document.addEventListener(eventName, resetIdleTimer, {passive:true});
});
