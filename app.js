const SUPABASE_URL = 'https://upfkaryypfqqieiucjwl.supabase.co';
const SUPABASE_KEY = 'sb_publishable_QyTvjZCq3p35dj388qontA_n4nKHKDc';
const BINANCE_LINK_DEFAULT = 'https://app.binance.com/uni-qr/request-to-pay?billOrderId=470861815276085248&billType=request_a_payment';
const BINANCE_PLANS = [1, 3, 6, 12];

const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
const $ = (id) => document.getElementById(id);

const fmtDate = (s) => s ? new Date(s).toLocaleString('es-BO', { dateStyle: 'medium', timeStyle: 'short' }) : '-';
const fmtShortDate = (s) => s ? new Date(s).toLocaleDateString('es-BO', { day: 'numeric', month: 'short', year: 'numeric' }) : '-';
const money = (amount, cur) => `${Number(amount || 0).toFixed(cur === 'USD' ? 2 : 0)} ${cur === 'USD' ? 'USD' : 'Bs'}`;
const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));

function daysRemaining(iso) {
  if (!iso) return null;
  const diff = new Date(iso).getTime() - Date.now();
  const days = Math.ceil(diff / 86400000);
  if (days > 3650) return 'De por vida';
  if (days > 1) return `${days} días restantes`;
  if (days === 1) return 'Vence mañana';
  if (days === 0) return 'Vence hoy';
  return `Venció hace ${Math.abs(days)} día(s)`;
}

function statusLabel(s) {
  return ({
    admin: 'Admin · Dueño',
    active: 'Activa',
    trialing: 'En prueba',
    blocked: 'Bloqueada',
    expired: 'Vencida',
    pending: 'Pendiente',
    provisional: 'Provisional',
    revisar: 'Revisar monto',
    approved: 'Aprobado',
    rejected: 'Rechazado',
    paid: 'Pagado',
    cancelled: 'Anulado',
  })[s] || s || '-';
}

function actionLabel(a) {
  return ({
    grant_access: 'Gracia administrativa',
    grant_lifetime: 'Acceso de por vida',
    approve_payment: 'Pago aprobado',
    reject_payment: 'Pago rechazado y cuenta bloqueada',
    block: 'Usuario bloqueado',
    unblock: 'Usuario desbloqueado',
    expire_now: 'Suscripción expirada manualmente',
    save_bank_settings: 'Claves bancarias actualizadas',
    create_coupon: 'Cupón promocional creado',
    clear_devices: 'Dispositivos del usuario limpiados',
    ban_device: 'Dispositivo baneado',
    unban_device: 'Dispositivo desbaneado',
    ban_artist: 'Artista baneado',
    unban_artist: 'Artista desbaneado',
  })[a] || a;
}

let currentUser = null;
let isAdmin = false;
let currentView = 'auth';
let cachedUsers = [];
let cachedPayments = [];
let cachedAudit = [];
let binancePlansCache = {};
let currentUsdPrice = 1;
let currentAppVersionCode = null;
const proofUrlCache = new Map();
let renderPaymentsSeq = 0;

function copyText(text, successMsg) {
  if (!text) return;
  const done = () => toast(successMsg || 'Copiado al portapapeles', 'ok');
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done));
  } else {
    fallbackCopy(text, done);
  }
}

function fallbackCopy(text, onDone) {
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    if (onDone) onDone();
  } catch (_) {
    toast('No se pudo copiar automáticamente', 'err');
  }
}

function toast(text, type = 'ok') {
  const stack = $('toastStack');
  if (!stack) return;
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = text;
  stack.appendChild(el);
  setTimeout(() => { el.style.opacity = '0'; setTimeout(() => el.remove(), 220); }, 3400);
}

function showMsg(id, text, type = '') {
  const el = $(id);
  if (!el) return;
  el.textContent = text;
  el.className = 'msg ' + type;
}

function setPill(text, kind = '') {
  const p = $('statusPill');
  if (!p) return;
  p.textContent = text;
  p.className = 'pill ' + kind;
}

function updateNavBadges(pendingCount, usersCount) {
  const b = $('navPendingBadge');
  const mb = $('mnavPendingBadge');
  const ub = $('navUsersCount');
  if (b) {
    b.textContent = pendingCount;
    b.classList.toggle('hidden', !pendingCount);
  }
  if (mb) {
    mb.textContent = pendingCount;
    mb.classList.toggle('hidden', !pendingCount);
  }
  if (ub && typeof usersCount === 'number') {
    ub.textContent = usersCount;
    ub.classList.remove('hidden');
  }
}

function updateTogetherBadge(activeCount) {
  const tb = $('navTogetherBadge');
  if (tb && typeof activeCount === 'number') {
    tb.textContent = activeCount;
    tb.classList.toggle('hidden', activeCount <= 0);
  }
}

function switchView(name) {
  currentView = name;
  ['auth', 'dashboard', 'users', 'admin', 'settings', 'audit', 'together'].forEach((v) => {
    const el = $('view-' + v);
    if (el) el.classList.toggle('hidden', v !== name);
  });
  document.querySelectorAll('.nav-btn, .mnav-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.view === name);
  });
  const titles = {
    auth: 'Acceso',
    dashboard: 'Panel general',
    users: 'Usuarios',
    admin: 'Pagos y comprobantes',
    settings: 'Configuración',
    audit: 'Registro de auditoría',
    together: 'Escuchar juntos',
  };
  $('pageTitle').textContent = titles[name] || 'Aether Wave';
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

async function openView(view) {
  if (!currentUser || !isAdmin) { switchView('auth'); return; }
  switchView(view);
  if (view === 'dashboard') await loadDashboard();
  if (view === 'users') await loadUsers();
  if (view === 'admin') await loadPayments();
  if (view === 'settings') await loadSettingsAndAnnouncements();
  if (view === 'audit') await loadAudit();
  if (view === 'together') await loadTogether();
}

document.querySelectorAll('.nav-btn, .mnav-btn').forEach((b) => {
  b.addEventListener('click', () => openView(b.dataset.view));
});

/* Modal & Lightbox helpers */
function openModal({ title, bodyHtml, buttons }) {
  $('modalTitle').textContent = title;
  $('modalBody').innerHTML = bodyHtml;
  const foot = $('modalFoot');
  foot.innerHTML = '';
  buttons.forEach((btn) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = btn.cls || 'secondary';
    b.textContent = btn.label;
    b.addEventListener('click', () => btn.onClick(closeModal));
    foot.appendChild(b);
  });
  $('modalBackdrop').classList.remove('hidden');
}
function closeModal() { $('modalBackdrop').classList.add('hidden'); }
$('modalCloseBtn')?.addEventListener('click', closeModal);
$('modalBackdrop')?.addEventListener('click', (e) => { if (e.target.id === 'modalBackdrop') closeModal(); });

function openLightbox(url, title = 'Comprobante de pago') {
  $('lightboxTitle').textContent = title;
  $('lightboxImg').src = url;
  $('lightboxOpenLink').href = url;
  $('lightbox').classList.remove('hidden');
}
function closeLightbox() { $('lightbox').classList.add('hidden'); $('lightboxImg').src = ''; }
$('lightboxCloseBtn')?.addEventListener('click', closeLightbox);
$('lightbox')?.addEventListener('click', (e) => { if (e.target.id === 'lightbox') closeLightbox(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeModal(); closeLightbox(); } });

/* Auth & Session */
async function refreshSession() {
  const { data } = await sb.auth.getSession();
  currentUser = data.session?.user || null;
  const authControls = ['logoutBtn', 'refreshAllBtn', 'mobileRefreshBtn', 'mobileLogoutBtn'];
  if (!currentUser) {
    isAdmin = false;
    $('sessionInfo').textContent = 'Sin sesión';
    authControls.forEach((id) => $(id)?.classList.add('hidden'));
    $('mobileNav')?.classList.add('hidden');
    setPill('Sin sesión');
    switchView('auth');
    return;
  }
  $('sessionInfo').textContent = currentUser.email;
  const { data: admin } = await sb.from('aw_admins').select('user_id').eq('user_id', currentUser.id).maybeSingle();
  isAdmin = !!admin;
  if (!isAdmin) {
    setPill('No eres admin', 'bad');
    showMsg('authMsg', 'Esta cuenta no tiene permisos de administrador.', 'err');
    await sb.auth.signOut();
    return;
  }
  authControls.forEach((id) => $(id)?.classList.remove('hidden'));
  $('mobileNav')?.classList.remove('hidden');
  setPill('Admin · Dueño', '');
  if (currentView === 'auth') {
    await openView('dashboard');
  }
}

$('loginForm')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  showMsg('authMsg', 'Verificando acceso...');
  const { error } = await sb.auth.signInWithPassword({
    email: $('authEmail').value.trim(),
    password: $('authPass').value,
  });
  if (error) return showMsg('authMsg', error.message, 'err');
  showMsg('authMsg', 'Bienvenido.', 'ok');
  await refreshSession();
});

async function handleLogout() {
  await sb.auth.signOut();
  toast('Sesión cerrada', 'ok');
  await refreshSession();
}
$('logoutBtn')?.addEventListener('click', handleLogout);
$('mobileLogoutBtn')?.addEventListener('click', handleLogout);

async function refreshCurrentView() {
  toast('Actualizando datos...', 'ok');
  await openView(currentView === 'auth' ? 'dashboard' : currentView);
}
$('refreshAllBtn')?.addEventListener('click', refreshCurrentView);
$('mobileRefreshBtn')?.addEventListener('click', refreshCurrentView);

/* Dashboard */
async function loadDashboard() {
  if (!isAdmin) return;
  const { data, error } = await sb.rpc('aw_admin_dashboard');
  const g = $('dashGrid');
  if (!g) return;
  if (error) {
    g.innerHTML = `<div class="muted">Error: ${escapeHtml(error.message)}</div>`;
    return;
  }
  const needReview = (data.payments_provisional || 0) + (data.payments_review || 0);
  updateNavBadges(needReview, data.total_users || 0);

  const banner = $('dashAlertBanner');
  if (banner) {
    banner.classList.toggle('hidden', needReview === 0);
    if (needReview > 0) {
      $('dashAlertTitle').textContent = `Tienes ${needReview} pago(s) esperando revisión`;
      $('dashAlertSub').textContent = `${data.payments_provisional || 0} comprobante(s) Binance provisionales · ${data.payments_review || 0} pago(s) QR por revisar.`;
    }
  }

  const cards = [
    { label: 'Usuarios totales', val: data.total_users ?? 0, sub: `+${data.new_users_7d ?? 0} últimos 7 días`, cls: 'info' },
    { label: 'Suscripciones activas', val: data.active_subs ?? 0, sub: `${data.expiring_soon ?? 0} vencen en ≤ 3 días`, cls: 'accent' },
    { label: 'En prueba gratis', val: data.trialing ?? 0, sub: 'Periodo de prueba activo', cls: '' },
    { label: 'Cuentas bloqueadas', val: data.blocked ?? 0, sub: 'Por comprobante inválido o admin', cls: (data.blocked || 0) > 0 ? 'danger' : '' },
    { label: 'Por revisar', val: needReview, sub: `${data.payments_pending ?? 0} QR pendientes`, cls: needReview > 0 ? 'warn' : '' },
    { label: 'Pagos confirmados', val: data.payments_approved ?? 0, sub: `${data.payments_paid ?? 0} automáticos BO`, cls: 'accent' },
    { label: 'Ingresos Bolivia', val: `${Number(data.revenue_bob || 0).toFixed(0)} Bs`, sub: 'Confirmados', cls: 'accent' },
    { label: 'Ingresos Internacional', val: `${Number(data.revenue_usd || 0).toFixed(2)} USD`, sub: 'Binance aprobados', cls: 'info' },
  ];
  g.innerHTML = cards.map((c) => `
    <div class="stat ${c.cls}">
      <div class="stat-label">${c.label}</div>
      <div class="stat-value">${c.val}</div>
      <div class="stat-sub">${c.sub}</div>
    </div>`).join('');

  $('dashUpdated').textContent = 'Actualizado: ' + new Date().toLocaleTimeString('es-BO', { timeStyle: 'short' });

  // Country distribution
  const totalU = Math.max(1, Number(data.total_users || 0));
  const bo = Number(data.users_bo ?? data.total_users ?? 0);
  const intl = Number(data.users_int ?? 0);
  const boPct = Math.round((bo / totalU) * 100);
  const intPct = Math.round((intl / totalU) * 100);
  $('dashCountries').innerHTML = `
    <div class="bar-row">
      <div class="bar-head"><span>🇧🇴 Bolivia (QR automático)</span><b>${bo} (${boPct}%)</b></div>
      <div class="bar-track"><div class="bar-fill" style="width:${boPct}%"></div></div>
    </div>
    <div class="bar-row">
      <div class="bar-head"><span>🌎 Internacional (Binance)</span><b>${intl} (${intPct}%)</b></div>
      <div class="bar-track"><div class="bar-fill alt" style="width:${intPct}%"></div></div>
    </div>
    <div class="muted small" style="margin-top:6px">Anuncios activos en la app: <b>${data.active_announcements ?? 0}</b></div>`;

  // Health check + published app version + active together rooms
  try {
    const [{ data: h }, { data: verRow }, { data: rooms }] = await Promise.all([
      sb.rpc('aw_admin_health'),
      sb.from('aw_app_settings').select('value').eq('key', 'app_version').maybeSingle(),
      sb.rpc('aw_admin_together_rooms', { p_limit: 20 }),
    ]);
    const activeRooms = Array.isArray(rooms) ? rooms.filter((r) => r.is_active).length : 0;
    updateTogetherBadge(activeRooms);
    if (h) {
      const av = verRow?.value && typeof verRow.value === 'object' ? verRow.value : null;
      const verLabel = av?.name ? `App v${av.name}${av.code ? ` (code ${av.code})` : ''}` : 'Sin versión publicada';
      const chips = [
        { ok: !!(av?.name), label: verLabel },
        { ok: h.bank_configured, label: h.bank_configured ? `Banco BO OK (${h.bank_account_hint || 'listo'})` : 'Banco BO sin configurar' },
        { ok: h.prices_configured, label: h.prices_configured ? 'Precios configurados' : 'Precios faltantes' },
        { ok: (h.binance_plans_count || 0) >= 4, label: `Planes Binance: ${h.binance_plans_count ?? (h.binance_link_configured ? 1 : 0)}/4` },
        { ok: h.bank_qr_configured, label: h.bank_qr_configured ? 'QR respaldo cargado' : 'QR respaldo opcional' },
        { ok: true, label: `Salas activas: ${activeRooms}` },
        { ok: true, label: `Admins: ${h.admins ?? 1}` },
      ];
      $('dashHealth').innerHTML = chips.map((c) => `<span class="health-chip ${c.ok ? 'ok' : 'warn'}">${c.ok ? '●' : '▲'} ${escapeHtml(c.label)}</span>`).join('');
    }
  } catch (_) {}
}

/* Users */
async function loadUsers() {
  if (!isAdmin) return;
  const box = $('adminUsers');
  box.innerHTML = 'Cargando usuarios...';
  let res = await sb.rpc('aw_admin_users_v3');
  if (res.error) res = await sb.rpc('aw_admin_users_v2');
  if (res.error) res = await sb.rpc('aw_admin_users');
  if (res.error) {
    box.textContent = 'Error: ' + res.error.message;
    return;
  }
  cachedUsers = res.data || [];
  updateNavBadges(Number($('navPendingBadge')?.textContent || 0), cachedUsers.length);
  renderUsers();
}

function renderUsers() {
  const box = $('adminUsers');
  if (!box) return;
  const q = ($('userSearch')?.value || '').trim().toLowerCase();
  const st = ($('userFilter')?.value || '').toLowerCase();
  const ct = ($('userCountryFilter')?.value || '').toUpperCase();

  const rows = cachedUsers.filter((u) => {
    const matchQ = !q || (u.email || '').toLowerCase().includes(q) || (u.full_name || '').toLowerCase().includes(q);
    const matchSt = !st || (u.status || 'expired').toLowerCase() === st;
    const uCountry = (u.country_code || 'BO').toUpperCase();
    const matchCt = !ct || (ct === 'BO' ? uCountry === 'BO' : uCountry !== 'BO');
    return matchQ && matchSt && matchCt;
  });

  if ($('usersSummary')) {
    $('usersSummary').textContent = `Mostrando ${rows.length} de ${cachedUsers.length} usuario(s)`;
  }

  const quick = $('usersQuickStats');
  if (quick) {
    const counts = { active: 0, trialing: 0, expired: 0, blocked: 0, admin: 0 };
    cachedUsers.forEach((u) => {
      const k = (u.status || 'expired').toLowerCase();
      if (counts[k] !== undefined) counts[k]++;
    });
    const chips = [
      { k: '', label: `Todos (${cachedUsers.length})` },
      { k: 'active', label: `Activos (${counts.active})` },
      { k: 'trialing', label: `En prueba (${counts.trialing})` },
      { k: 'expired', label: `Vencidos (${counts.expired})` },
      { k: 'blocked', label: `Bloqueados (${counts.blocked})` },
    ];
    quick.innerHTML = chips.map((c) =>
      `<button type="button" class="chip-btn${st === c.k ? ' active' : ''}" data-ufchip="${c.k}">${c.label}</button>`
    ).join('');
    quick.querySelectorAll('button[data-ufchip]').forEach((b) => {
      b.addEventListener('click', () => {
        if ($('userFilter')) $('userFilter').value = b.dataset.ufchip;
        renderUsers();
      });
    });
  }

  box.innerHTML = '';
  box.classList.remove('empty');
  if (!rows.length) {
    box.classList.add('empty');
    box.textContent = 'No se encontraron usuarios con esos filtros.';
    return;
  }

  rows.forEach((u) => {
    const el = document.createElement('div');
    el.className = 'item';
    const isOwner = u.status === 'admin';
    const rem = !isOwner && u.ends_at ? daysRemaining(u.ends_at) : null;
    el.innerHTML = `
      <div class="item-main">
        <div class="item-title">
          <b>${escapeHtml(u.full_name || u.email || 'Sin nombre')}</b>
          <span class="badge ${escapeHtml(u.status || 'expired')}">${escapeHtml(statusLabel(u.status || 'expired'))}</span>
          <span class="badge muted">${escapeHtml((u.country_code || 'BO').toUpperCase())}</span>
        </div>
        <div class="meta">
          ${escapeHtml(u.email || '-')}
          ${u.created_at ? ` · Registro: ${fmtShortDate(u.created_at)}` : ''}
          ${typeof u.payments_count === 'number' ? ` · Pagos: ${u.payments_count}` : ''}
          ${typeof u.devices_count === 'number' && !isOwner ? ` · 📱 ${u.devices_count} disp.` : ''}
        </div>
        <div class="meta">
          ${isOwner ? 'Acceso total permanente (sin cortes)' : `Vence: ${u.ends_at ? fmtDate(u.ends_at) : '-'}${rem ? ` (${rem})` : ''}`}
          ${u.source ? ` · Origen: ${escapeHtml(u.source)}` : ''}
          ${u.note ? ` · Nota: ${escapeHtml(u.note)}` : ''}
        </div>
      </div>
      ${isOwner ? '' : `
      <div class="admin-actions">
        <button data-uact="grant" data-uid="${u.user_id}" class="approve">Dar gracia</button>
        ${u.status === 'blocked'
          ? `<button data-uact="unblock" data-uid="${u.user_id}" class="approve">Desbloquear</button>`
          : `<button data-uact="block" data-uid="${u.user_id}" class="reject">Bloquear</button>`}
        ${u.status === 'active' || u.status === 'trialing'
          ? `<button data-uact="expire" data-uid="${u.user_id}">Expirar</button>`
          : ''}
        ${(u.devices_count || 0) > 0
          ? `<button data-uact="devices" data-uid="${u.user_id}">Equipos (${u.devices_count})</button>`
          : ''}
        ${u.email ? `<button data-uact="copyemail" data-uid="${u.user_id}" title="Copiar correo">📋</button>` : ''}
      </div>`}`;
    box.appendChild(el);
  });

  box.querySelectorAll('button[data-uact]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const uid = btn.dataset.uid;
      const act = btn.dataset.uact;
      const user = cachedUsers.find((x) => x.user_id === uid);
      if (!user) return;
      if (act === 'grant') openGrantModal(user);
      if (act === 'block') openBlockModal(user);
      if (act === 'unblock') runUserAccessAction(user.user_id, 'unblock', null, 'Usuario desbloqueado');
      if (act === 'expire') openExpireModal(user);
      if (act === 'devices') openUserDevicesModal(user);
      if (act === 'cleardev') clearUserDevices(user);
      if (act === 'copyemail') copyText(user.email, `Correo copiado: ${user.email}`);
    });
  });
}

function openBanDeviceModal(devId, deviceName) {
  openModal({
    title: `Banear equipo`,
    bodyHtml: `
      <p class="muted small">Equipo: <b>${escapeHtml(deviceName || 'Dispositivo')}</b><br>ID: <code>${escapeHtml(devId)}</code></p>
      <label>Motivo del baneo
        <input id="mBanDevReason" type="text" value="Dispositivo restringido por administración">
      </label>`,
    buttons: [
      { label: 'Cancelar', cls: 'ghost', onClick: (c) => c() },
      {
        label: 'Banear equipo',
        cls: 'danger',
        onClick: async (c) => {
          const reason = $('mBanDevReason')?.value.trim() || 'Dispositivo restringido por administración';
          const { error: err } = await sb.rpc('aw_admin_ban_device', { p_device_id: devId, p_reason: reason });
          c();
          if (err) return toast('Error: ' + err.message, 'err');
          toast('Dispositivo baneado correctamente', 'ok');
          await loadRestrictions();
          await loadUsers();
        },
      },
    ],
  });
}

async function openUserDevicesModal(user) {
  const { data, error } = await sb.rpc('aw_admin_user_devices', { p_user: user.user_id });
  if (error) return toast('Error al leer equipos: ' + error.message, 'err');
  const rows = Array.isArray(data) ? data : [];
  const listHtml = rows.length
    ? rows.map((d) => `
        <div class="item" style="margin-bottom:8px;align-items:center;justify-content:space-between;gap:8px">
          <div class="item-main">
            <strong>${escapeHtml(d.device_name || 'Dispositivo')}</strong>
            <div class="meta">ID: <code>${escapeHtml(String(d.device_id || '').slice(0, 18))}…</code> · Último uso: ${fmtDate(d.last_seen_at)}</div>
          </div>
          <div class="admin-actions">
            <button class="secondary small-btn" type="button" data-copydev="${escapeHtml(d.device_id || '')}">Copiar ID</button>
            <button class="danger small-btn" type="button" data-bandev="${escapeHtml(d.device_id || '')}" data-devname="${escapeHtml(d.device_name || 'Dispositivo')}">Banear</button>
          </div>
        </div>`).join('')
    : '<p class="muted">Sin equipos registrados.</p>';

  const buttons = [{ label: 'Cerrar', cls: 'ghost', onClick: (c) => c() }];
  if (rows.length) {
    buttons.push({
      label: 'Desconectar todos',
      cls: 'danger',
      onClick: async (c) => {
        c();
        await clearUserDevices(user);
      },
    });
  }

  openModal({
    title: `Equipos de ${user.full_name || user.email}`,
    bodyHtml: `<div>${listHtml}</div>`,
    buttons,
  });

  $('modalBody')?.querySelectorAll('button[data-copydev]').forEach((b) => {
    b.addEventListener('click', () => copyText(b.dataset.copydev, 'ID de dispositivo copiado'));
  });
  $('modalBody')?.querySelectorAll('button[data-bandev]').forEach((b) => {
    b.addEventListener('click', () => {
      const devId = b.dataset.bandev;
      if (!devId) return;
      openBanDeviceModal(devId, b.dataset.devname);
    });
  });
}

async function clearUserDevices(user) {
  const { error } = await sb.rpc('aw_admin_clear_user_devices', { p_user: user.user_id });
  if (error) return toast('Error: ' + error.message, 'err');
  toast(`Dispositivos limpiados para ${user.email}`, 'ok');
  await loadUsers();
}

function openGrantModal(user) {
  openModal({
    title: `Dar acceso a ${user.full_name || user.email}`,
    bodyHtml: `
      <p class="muted small">Correo: <b>${escapeHtml(user.email)}</b></p>
      <label>Duración
        <select id="mGrantMonths">
          <option value="1">1 mes de gracia</option>
          <option value="2">2 meses de gracia</option>
          <option value="3">3 meses de gracia</option>
          <option value="6">6 meses de gracia</option>
          <option value="12">12 meses de gracia</option>
          <option value="0">De por vida (Cortesía)</option>
        </select>
      </label>
      <label>Nota (opcional)
        <input id="mGrantNote" type="text" placeholder="Ej: Cortesía / soporte / promo">
      </label>`,
    buttons: [
      { label: 'Cancelar', cls: 'ghost', onClick: (close) => close() },
      {
        label: 'Activar acceso',
        cls: 'primary',
        onClick: async (close) => {
          const months = parseInt($('mGrantMonths').value, 10);
          const customNote = $('mGrantNote').value.trim();
          const note = customNote || (months === 0 ? 'Acceso de por vida (Cortesía)' : `Gracia administrativa: ${months} mes(es)`);
          const { error } = await sb.rpc('aw_admin_grant_access', { p_user: user.user_id, p_months: months, p_note: note });
          if (error) return toast('Error: ' + error.message, 'err');
          close();
          toast(months === 0 ? 'Acceso de por vida activado' : `+${months} mes(es) activados`, 'ok');
          await loadUsers();
          await loadDashboard();
        },
      },
    ],
  });
}

function openBlockModal(user) {
  openModal({
    title: `Bloquear a ${user.full_name || user.email}`,
    bodyHtml: `
      <p class="muted small">El usuario verá este mensaje y quedará sin acceso premium hasta desbloquearlo.</p>
      <div class="preset-chips">
        <button type="button" class="chip-btn" data-preset="Comprobante no válido. Paga para activar tu suscripción.">Comprobante no válido</button>
        <button type="button" class="chip-btn" data-preset="Cuenta suspendida por incumplimiento. Contacta a soporte.">Incumplimiento</button>
        <button type="button" class="chip-btn" data-preset="Pago revertido o duplicado. Contacta a soporte.">Pago duplicado</button>
      </div>
      <label>Motivo del bloqueo
        <textarea id="mBlockNote" rows="3">Comprobante no válido. Paga para activar tu suscripción.</textarea>
      </label>`,
    buttons: [
      { label: 'Cancelar', cls: 'ghost', onClick: (close) => close() },
      {
        label: 'Confirmar bloqueo',
        cls: 'danger',
        onClick: async (close) => {
          const note = $('mBlockNote').value.trim() || 'Bloqueado por administración';
          close();
          await runUserAccessAction(user.user_id, 'block', note, 'Usuario bloqueado');
        },
      },
    ],
  });
  document.querySelectorAll('.chip-btn[data-preset]').forEach((c) => {
    c.addEventListener('click', () => { $('mBlockNote').value = c.dataset.preset; });
  });
}

function openExpireModal(user) {
  openModal({
    title: `Expirar suscripción`,
    bodyHtml: `<p class="muted">¿Quieres vencer ahora mismo el plan activo/prueba de <b>${escapeHtml(user.email)}</b>? Pasará a modo limitado.</p>`,
    buttons: [
      { label: 'Cancelar', cls: 'ghost', onClick: (close) => close() },
      {
        label: 'Expirar ahora',
        cls: 'danger',
        onClick: async (close) => {
          close();
          await runUserAccessAction(user.user_id, 'expire_now', 'Expirado por admin', 'Suscripción expirada');
        },
      },
    ],
  });
}

async function runUserAccessAction(uid, action, note, okText) {
  const { error } = await sb.rpc('aw_admin_set_access', { p_user: uid, p_action: action, p_note: note });
  if (error) return toast('Error: ' + error.message, 'err');
  toast(okText, 'ok');
  await loadUsers();
  await loadDashboard();
}

/* Payments */
async function loadPayments() {
  if (!isAdmin) return;
  const box = $('adminPayments');
  box.innerHTML = 'Cargando pagos...';
  let res = await sb.rpc('aw_admin_payments', { p_limit: 120 });
  if (res.error) {
    res = await sb.from('aw_payments').select('*').order('created_at', { ascending: false }).limit(80);
  }
  if (res.error) {
    box.textContent = 'Error: ' + res.error.message;
    return;
  }
  cachedPayments = res.data || [];
  const needReview = cachedPayments.filter((p) => p.status === 'provisional' || p.status === 'revisar').length;
  updateNavBadges(needReview);
  await renderPayments();
}

async function getSignedProofUrl(path) {
  if (!path) return '';
  const cached = proofUrlCache.get(path);
  if (cached && cached.exp > Date.now()) return cached.url;
  const signed = await sb.storage.from('aw-proofs').createSignedUrl(path, 3600);
  const url = signed.data?.signedUrl || '';
  if (url) proofUrlCache.set(path, { url, exp: Date.now() + 50 * 60 * 1000 });
  return url;
}

async function renderPayments() {
  const box = $('adminPayments');
  if (!box) return;
  const seq = ++renderPaymentsSeq;
  const q = ($('paySearch')?.value || '').trim().toLowerCase();
  const f = $('payFilter')?.value || '';

  const rows = cachedPayments.filter((p) => {
    const matchQ = !q ||
      (p.user_email || '').toLowerCase().includes(q) ||
      (p.user_name || '').toLowerCase().includes(q) ||
      (p.user_id || '').toLowerCase().includes(q) ||
      (p.binance_order_id || '').toLowerCase().includes(q) ||
      (p.baneco_qr_id || '').toLowerCase().includes(q);
    let matchF = true;
    if (f === 'review') matchF = p.status === 'provisional' || p.status === 'revisar';
    else if (f === 'confirmed') matchF = p.status === 'approved' || p.status === 'paid';
    else if (f) matchF = p.status === f;
    return matchQ && matchF;
  });

  if ($('paymentsSummary')) {
    $('paymentsSummary').textContent = `${rows.length} de ${cachedPayments.length} pago(s)`;
  }

  if (!rows.length) {
    box.innerHTML = '';
    box.classList.add('empty');
    box.textContent = 'No hay pagos para mostrar.';
    return;
  }

  const urls = await Promise.all(rows.map((p) => getSignedProofUrl(p.proof_path)));
  if (seq !== renderPaymentsSeq) return;

  box.innerHTML = '';
  box.classList.remove('empty');

  rows.forEach((p, idx) => {
    const signedUrl = urls[idx] || '';
    const needsAction = p.status === 'provisional' || p.status === 'revisar';
    const canRejectApproved = p.method === 'binance_qr' && p.status === 'approved';
    const userLabel = p.user_name ? `${p.user_name} (${p.user_email || p.user_id})` : (p.user_email || p.user_id);
    const methodLabel = p.method === 'baneco_qr' ? 'QR Bolivia (automático)' : 'Binance (comprobante)';

    const el = document.createElement('div');
    el.className = 'item' + (needsAction ? ' highlight' : '');
    el.innerHTML = `
      ${signedUrl ? `<img class="proof-thumb" src="${escapeHtml(signedUrl)}" alt="Comprobante" data-proof="${escapeHtml(signedUrl)}" data-title="Comprobante · ${escapeHtml(userLabel)}">` : ''}
      <div class="item-main">
        <div class="item-title">
          <b>${money(p.amount, p.currency)}</b>
          <span class="badge ${escapeHtml(p.status)}">${escapeHtml(statusLabel(p.status))}</span>
          <span class="badge muted">${p.period_months} mes(es)</span>
        </div>
        <div class="meta"><b>${escapeHtml(userLabel)}</b> · ${escapeHtml(methodLabel)} · País: ${escapeHtml(p.country_code || '-')}</div>
        <div class="meta">
          ${fmtDate(p.created_at)}
          ${p.binance_order_id ? ` · Orden: ${escapeHtml(p.binance_order_id)}` : ''}
          ${p.baneco_transaction_id ? ` · Tx Banco: ${escapeHtml(p.baneco_transaction_id)}` : ''}
          ${p.review_note ? ` · Nota: ${escapeHtml(p.review_note)}` : ''}
        </div>
      </div>
      <div class="admin-actions">
        ${signedUrl ? `<button type="button" data-viewproof="${escapeHtml(signedUrl)}" data-title="Comprobante · ${escapeHtml(userLabel)}">Ver captura</button>` : ''}
        ${needsAction ? `<button type="button" data-act="approve" data-id="${p.id}" class="approve">Aprobar</button>` : ''}
        ${needsAction || canRejectApproved ? `<button type="button" data-act="reject" data-id="${p.id}" class="reject">Rechazar / bloquear</button>` : ''}
      </div>`;
    box.appendChild(el);
  });

  box.querySelectorAll('[data-proof],[data-viewproof]').forEach((el) => {
    el.addEventListener('click', () => openLightbox(el.dataset.proof || el.dataset.viewproof, el.dataset.title));
  });
  box.querySelectorAll('button[data-act]').forEach((btn) => {
    btn.addEventListener('click', () => openReviewModal(btn.dataset.id, btn.dataset.act === 'approve'));
  });
}

function openReviewModal(paymentId, approve) {
  openModal({
    title: approve ? 'Aprobar comprobante' : 'Rechazar comprobante y bloquear cuenta',
    bodyHtml: approve
      ? `<p class="muted small">El usuario mantendrá su suscripción activa y el pago pasará a aprobado.</p>
         <label>Nota (opcional)<input id="mRevNote" type="text" value="Aprobado"></label>`
      : `<p class="muted small">Se anulará el acceso provisional y se bloqueará la cuenta con este mensaje:</p>
         <div class="preset-chips">
           <button type="button" class="chip-btn" data-preset="Comprobante no válido. Paga para activar tu suscripción.">Comprobante falso/inválido</button>
           <button type="button" class="chip-btn" data-preset="El monto enviado no coincide con los meses elegidos.">Monto incorrecto</button>
           <button type="button" class="chip-btn" data-preset="Captura borrosa o incompleta. Envía un comprobante claro.">Captura ilegible</button>
         </div>
         <label>Motivo del rechazo<textarea id="mRevNote" rows="3">Comprobante no válido. Paga para activar tu suscripción.</textarea></label>`,
    buttons: [
      { label: 'Cancelar', cls: 'ghost', onClick: (close) => close() },
      {
        label: approve ? 'Confirmar aprobación' : 'Rechazar y bloquear',
        cls: approve ? 'primary' : 'danger',
        onClick: async (close) => {
          const note = $('mRevNote').value.trim();
          const { error } = await sb.rpc('aw_admin_review_payment', { p_payment_id: paymentId, p_approve: approve, p_note: note });
          if (error) return toast('Error: ' + error.message, 'err');
          close();
          toast(approve ? 'Pago aprobado' : 'Pago rechazado y cuenta bloqueada', 'ok');
          await loadPayments();
          await loadDashboard();
        },
      },
    ],
  });
  document.querySelectorAll('.chip-btn[data-preset]').forEach((c) => {
    c.addEventListener('click', () => { $('mRevNote').value = c.dataset.preset; });
  });
}

$('grantBtn')?.addEventListener('click', async () => {
  const email = $('grantEmail').value.trim();
  const months = parseInt($('grantMonths').value, 10);
  const customNote = $('grantNote')?.value.trim() || '';
  if (!email) return showMsg('grantMsg', 'Escribe el correo del usuario.', 'err');
  showMsg('grantMsg', 'Buscando usuario...');
  const { data: prof, error: e1 } = await sb.from('aw_profiles').select('id,email').ilike('email', email).maybeSingle();
  if (e1) return showMsg('grantMsg', 'Error: ' + e1.message, 'err');
  if (!prof) return showMsg('grantMsg', 'No existe ese usuario. Debe registrarse primero en la app.', 'err');
  const note = customNote || (months === 0 ? 'Acceso de por vida (Cortesía)' : `Gracia administrativa: ${months} mes(es)`);
  const { error } = await sb.rpc('aw_admin_grant_access', { p_user: prof.id, p_months: months, p_note: note });
  if (error) return showMsg('grantMsg', 'Error: ' + error.message, 'err');
  const okTxt = months === 0 ? `Acceso de por vida activado para ${prof.email}.` : `Acceso activado por ${months} mes(es) para ${prof.email}.`;
  showMsg('grantMsg', okTxt, 'ok');
  toast(okTxt, 'ok');
  $('grantEmail').value = '';
  if ($('grantNote')) $('grantNote').value = '';
  await loadDashboard();
});

/* Settings & Announcements */
async function loadRestrictions() {
  if (!isAdmin) return;
  const [{ data: artists }, { data: devices }] = await Promise.all([
    sb.rpc('aw_admin_list_banned_artists'),
    sb.rpc('aw_admin_list_banned_devices'),
  ]);

  const aBox = $('bannedArtistsList');
  if (aBox) {
    const rows = Array.isArray(artists) ? artists : [];
    if (!rows.length) {
      aBox.className = 'list empty';
      aBox.textContent = 'Sin artistas baneados.';
    } else {
      aBox.className = 'list';
      aBox.innerHTML = rows.map((r) => `
        <div class="item">
          <div>
            <strong>${escapeHtml(r.artist_name || r.artist_id)}</strong>
            <span class="badge ${r.scope === 'global' ? 'bad' : 'warn'}">${r.scope === 'global' ? 'Global' : escapeHtml(r.scope_email || 'Usuario')}</span>
            <div class="meta">${r.artist_id ? 'ID: ' + escapeHtml(r.artist_id) + ' · ' : ''}${escapeHtml(r.reason || 'Sin motivo')} · ${fmtDate(r.created_at)}</div>
          </div>
          <div class="actions">
            <button class="secondary small-btn" type="button" data-unban-artist="${escapeHtml(r.id)}">Quitar</button>
          </div>
        </div>`).join('');
      aBox.querySelectorAll('button[data-unban-artist]').forEach((b) => {
        b.addEventListener('click', async () => {
          const { error } = await sb.rpc('aw_admin_remove_banned_artist', { p_id: b.dataset.unbanArtist });
          if (error) return toast('Error: ' + error.message, 'err');
          toast('Artista desbaneado', 'ok');
          await loadRestrictions();
        });
      });
    }
  }

  const dBox = $('bannedDevicesList');
  if (dBox) {
    const rows = Array.isArray(devices) ? devices : [];
    if (!rows.length) {
      dBox.className = 'list empty';
      dBox.textContent = 'Sin dispositivos baneados.';
    } else {
      dBox.className = 'list';
      dBox.innerHTML = rows.map((r) => `
        <div class="item">
          <div>
            <strong>${escapeHtml(r.device_id)}</strong>
            <div class="meta">${escapeHtml(r.reason || '')} · ${fmtDate(r.created_at)}</div>
          </div>
          <div class="actions">
            <button class="secondary small-btn" type="button" data-unban-dev="${escapeHtml(r.device_id)}">Desbanear</button>
          </div>
        </div>`).join('');
      dBox.querySelectorAll('button[data-unban-dev]').forEach((b) => {
        b.addEventListener('click', async () => {
          const { error } = await sb.rpc('aw_admin_unban_device', { p_device_id: b.dataset.unbanDev });
          if (error) return toast('Error: ' + error.message, 'err');
          toast('Dispositivo desbaneado', 'ok');
          await loadRestrictions();
        });
      });
    }
  }
}

async function loadSettingsAndAnnouncements() {
  if (!isAdmin) return;
  loadRestrictions();
  const { data: settings } = await sb.from('aw_app_settings').select('*');
  let plansLoaded = false;
  if (settings) {
    settings.forEach((r) => {
      if (r.key === 'prices') {
        $('cfgBob').value = r.value?.bob_month ?? 12;
        $('cfgUsd').value = r.value?.usd_month ?? 1;
        currentUsdPrice = Number(r.value?.usd_month ?? 1) || 1;
      }
      if (r.key === 'features') {
        $('cfgTrialDays').value = r.value?.trial_days ?? 7;
        if ($('cfgMaxDevices')) $('cfgMaxDevices').value = r.value?.max_devices ?? 2;
        $('cfgLimitMinutes').value = r.value?.limit_minutes_day ?? 60;
        $('cfgLimitSkips').value = r.value?.limit_skips_day ?? 10;
      }
      if (r.key === 'whatsapp_support') {
        $('cfgWhatsApp').value = typeof r.value === 'string' ? r.value : (r.value?.number || '59162227733');
      }
      if (r.key === 'app_version' && r.value && typeof r.value === 'object') {
        $('cfgVerName').value = r.value.name || '';
        currentAppVersionCode = Number(r.value.code) || null;
        if ($('cfgVerCode')) $('cfgVerCode').value = currentAppVersionCode ?? '';
        $('cfgVerUrl').value = r.value.url || '';
        if ($('cfgVerTvUrl')) $('cfgVerTvUrl').value = r.value.tv_url || '';
        $('cfgVerNotes').value = r.value.notes || '';
        $('cfgVerReq').checked = !!r.value.required;
        const vb = $('appVerBadge');
        if (vb) {
          vb.textContent = r.value.name
            ? `Anunciando ${r.value.name}${r.value.code ? ` (code ${r.value.code})` : ''}${r.value.required ? ' · obligatoria' : ''}`
            : 'Sin anunciar';
          vb.className = 'badge ' + (r.value.name ? (r.value.required ? 'pending' : 'ok') : 'muted');
        }
      }
      if (r.key === 'binance_link' && typeof r.value === 'string') $('cfgBinance').value = r.value;
      if (r.key === 'bank_qr_url') renderBankQrPreview(typeof r.value === 'string' ? r.value : (r.value?.url || ''));
      if (r.key === 'binance_plans') {
        plansLoaded = true;
        renderBinancePlans(typeof r.value === 'string' ? JSON.parse(r.value) : (r.value || {}));
      }
    });
  }
  if (!plansLoaded) renderBinancePlans({});
  if (!$('cfgBinance').value) $('cfgBinance').value = BINANCE_LINK_DEFAULT;

  // Bank status from health RPC
  try {
    const { data: h } = await sb.rpc('aw_admin_health');
    const b = $('bankStatusBadge');
    if (b && h) {
      b.textContent = h.bank_configured ? `✅ Configurado (${h.bank_account_hint || 'activo'})` : '⚠️ Sin configurar';
      b.className = 'badge ' + (h.bank_configured ? '' : 'pending');
    }
  } catch (_) {}

  await loadCoupons();
  await loadAnnouncements();
}

async function loadCoupons() {
  const box = $('couponList');
  if (!box) return;
  const { data, error } = await sb.rpc('aw_admin_coupons');
  if (error) { box.textContent = 'Activa la migración v3 para gestionar cupones.'; return; }
  box.innerHTML = '';
  box.classList.remove('empty');
  if (!data?.length) {
    box.classList.add('empty');
    box.textContent = 'Sin cupones creados.';
    return;
  }
  data.forEach((c) => {
    const el = document.createElement('div');
    el.className = 'item';
    el.innerHTML = `
      <div class="item-main">
        <div class="item-title">
          <code>${escapeHtml(c.code)}</code>
          <span class="badge ${c.active ? '' : 'muted'}">${c.active ? 'Activo' : 'Pausado'}</span>
          <span class="badge muted">+${c.days} días</span>
          <span class="badge muted">${c.uses_count}/${c.max_uses} usos</span>
        </div>
        <div class="meta">${c.note ? escapeHtml(c.note) + ' · ' : ''}Creado: ${fmtShortDate(c.created_at)}</div>
      </div>
      <div class="admin-actions">
        <button type="button" data-cpcopy="${escapeHtml(c.code)}">Copiar</button>
        <button type="button" data-cptoggle="${escapeHtml(c.code)}" data-active="${c.active ? '1' : '0'}">${c.active ? 'Pausar' : 'Activar'}</button>
        <button type="button" data-cpdel="${escapeHtml(c.code)}" class="reject">Eliminar</button>
      </div>`;
    box.appendChild(el);
  });
  box.querySelectorAll('button[data-cpcopy]').forEach((b) => {
    b.addEventListener('click', () => {
      copyText(b.dataset.cpcopy, `Código ${b.dataset.cpcopy} copiado`);
    });
  });
  box.querySelectorAll('button[data-cptoggle]').forEach((b) => {
    b.addEventListener('click', async () => {
      const next = b.dataset.active !== '1';
      const { error } = await sb.from('aw_coupons').update({ active: next }).eq('code', b.dataset.cptoggle);
      if (error) return toast('Error: ' + error.message, 'err');
      toast(next ? 'Cupón activado' : 'Cupón pausado', 'ok');
      await loadCoupons();
    });
  });
  box.querySelectorAll('button[data-cpdel]').forEach((b) => {
    b.addEventListener('click', async () => {
      const { error } = await sb.from('aw_coupons').delete().eq('code', b.dataset.cpdel);
      if (error) return toast('Error: ' + error.message, 'err');
      toast('Cupón eliminado', 'ok');
      await loadCoupons();
    });
  });
}

async function loadAnnouncements() {
  const { data: anns, error } = await sb.from('aw_announcements').select('*').order('created_at', { ascending: false }).limit(30);
  const box = $('annList');
  if (!box) return;
  if (error) { box.textContent = 'Error: ' + error.message; return; }
  box.innerHTML = '';
  box.classList.remove('empty');
  if (!anns?.length) {
    box.classList.add('empty');
    box.textContent = 'No hay anuncios publicados.';
    return;
  }
  anns.forEach((a) => {
    const kindIcon = a.kind === 'promo' ? '🎉 Promo' : (a.kind === 'warn' ? '⚠️ Aviso' : '📢 Info');
    const el = document.createElement('div');
    el.className = 'item';
    el.innerHTML = `
      <div class="item-main">
        <div class="item-title">
          <b>${escapeHtml(a.title)}</b>
          <span class="badge ${a.active ? '' : 'muted'}">${a.active ? 'Activo' : 'Pausado'}</span>
          <span class="badge muted">${kindIcon}</span>
        </div>
        <div class="meta">${escapeHtml(a.body)}</div>
        <div class="meta">${fmtDate(a.created_at)}</div>
      </div>
      <div class="admin-actions">
        <button type="button" data-anntoggle="${a.id}" data-active="${a.active ? '1' : '0'}">${a.active ? 'Pausar' : 'Activar'}</button>
        <button type="button" data-anndel="${a.id}" class="reject">Eliminar</button>
      </div>`;
    box.appendChild(el);
  });

  box.querySelectorAll('button[data-anntoggle]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const nextActive = btn.dataset.active !== '1';
      const { error } = await sb.from('aw_announcements').update({ active: nextActive }).eq('id', btn.dataset.anntoggle);
      if (error) return toast('Error: ' + error.message, 'err');
      toast(nextActive ? 'Anuncio activado' : 'Anuncio pausado', 'ok');
      await loadAnnouncements();
    });
  });

  box.querySelectorAll('button[data-anndel]').forEach((btn) => {
    btn.addEventListener('click', () => {
      openModal({
        title: 'Eliminar anuncio',
        bodyHtml: '<p class="muted">¿Seguro que quieres eliminar este anuncio permanentemente?</p>',
        buttons: [
          { label: 'Cancelar', cls: 'ghost', onClick: (c) => c() },
          {
            label: 'Eliminar',
            cls: 'danger',
            onClick: async (c) => {
              const { error } = await sb.from('aw_announcements').delete().eq('id', btn.dataset.anndel);
              c();
              if (error) return toast('Error: ' + error.message, 'err');
              toast('Anuncio eliminado', 'ok');
              await loadAnnouncements();
            },
          },
        ],
      });
    });
  });
}

function renderBinancePlans(values) {
  binancePlansCache = values || {};
  const box = $('binancePlans');
  if (!box) return;
  const usd = Number($('cfgUsd')?.value || currentUsdPrice || 1) || 1;
  box.innerHTML = BINANCE_PLANS.map((m) => {
    const p = binancePlansCache[String(m)] || {};
    return `
      <div class="plan-card">
        <div class="item-title"><b>${m} mes${m > 1 ? 'es' : ''}</b><span class="badge">${m * usd} USD</span></div>
        <label>Enlace del cobro
          <input id="bpLink_${m}" type="text" placeholder="https://app.binance.com/uni-qr/..." value="${escapeHtml(p.link || '')}">
        </label>
        <label>Imagen del QR
          <input id="bpFile_${m}" type="file" accept="image/*">
        </label>
        <div id="bpPreview_${m}">${p.qr ? `<img src="${escapeHtml(p.qr)}" alt="QR ${m}">` : '<span class="muted small">Sin imagen subida</span>'}</div>
      </div>`;
  }).join('');
}

async function saveBinancePlans() {
  const out = {};
  showMsg('cfgMsg', 'Guardando planes de Binance...');
  for (const m of BINANCE_PLANS) {
    const link = ($(`bpLink_${m}`)?.value || '').trim();
    let qr = binancePlansCache[String(m)]?.qr || '';
    const f = $(`bpFile_${m}`)?.files?.[0];
    if (f) {
      const ext = (f.name.split('.').pop() || 'png').toLowerCase();
      const path = `binance/qr-${m}m.${ext}`;
      const { error } = await sb.storage.from('aw-public').upload(path, f, { upsert: true, contentType: f.type || 'image/png' });
      if (error) return toast('Error subiendo QR: ' + error.message, 'err');
      const { data } = sb.storage.from('aw-public').getPublicUrl(path);
      qr = data.publicUrl + '?v=' + Date.now();
    }
    out[String(m)] = { link, qr };
  }
  const { error } = await sb.rpc('aw_set_setting', { p_key: 'binance_plans', p_value: out });
  if (error) return toast('Error: ' + error.message, 'err');
  renderBinancePlans(out);
  toast('Planes de Binance guardados. La app ya los usa.', 'ok');
  showMsg('cfgMsg', 'Planes de Binance guardados.', 'ok');
}

function renderBankQrPreview(url) {
  const box = $('bankQrPreview');
  if (!box) return;
  box.innerHTML = url
    ? `<img src="${escapeHtml(url)}" alt="QR fijo banco">`
    : '<span class="muted small">No hay QR fijo cargado.</span>';
}

$('saveCfgBtn')?.addEventListener('click', async () => {
  const bob = Number($('cfgBob').value || 12);
  const usd = Number($('cfgUsd').value || 1);
  const trialDays = Math.max(0, Math.min(90, parseInt($('cfgTrialDays').value || '7', 10)));
  const maxDevices = Math.max(1, Math.min(20, parseInt($('cfgMaxDevices')?.value || '2', 10)));
  const limitMin = Math.max(5, Math.min(1440, parseInt($('cfgLimitMinutes').value || '60', 10)));
  const limitSkips = Math.max(1, Math.min(500, parseInt($('cfgLimitSkips').value || '10', 10)));
  const waNum = ($('cfgWhatsApp').value || '').replace(/\D+/g, '');
  const binanceLink = ($('cfgBinance').value || '').trim() || BINANCE_LINK_DEFAULT;

  showMsg('cfgMsg', 'Guardando en Supabase...');
  const items = [
    ['prices', { bob_month: bob, usd_month: usd }],
    ['binance_link', binanceLink],
    ['features', {
      trial_days: trialDays,
      max_devices: maxDevices,
      limited_mode: true,
      downloads_require_subscription: true,
      limit_minutes_day: limitMin,
      limit_skips_day: limitSkips,
    }],
  ];
  if (waNum) items.push(['whatsapp_support', waNum]);
  for (const [k, v] of items) {
    const { error } = await sb.rpc('aw_set_setting', { p_key: k, p_value: v });
    if (error) return showMsg('cfgMsg', 'Error: ' + error.message, 'err');
  }
  currentUsdPrice = usd;
  renderBinancePlans(binancePlansCache);
  showMsg('cfgMsg', 'Precios y límites guardados. La app ya los usa.', 'ok');
  toast('Ajustes guardados en vivo', 'ok');
});

$('saveBankBtn')?.addEventListener('click', async () => {
  const payload = {
    usuario: $('bankUser').value.trim(),
    password: $('bankPass').value,
    llave: $('bankKey').value.trim(),
    cuenta: $('bankAccount').value.trim(),
    url: 'https://apimkt.baneco.com.bo/apiGateway/',
    saved_from: 'panel_admin',
  };
  if (!payload.usuario || !payload.password || !payload.llave || !payload.cuenta) {
    return showMsg('bankMsg', 'Completa los 4 datos del banco.', 'err');
  }
  if (payload.llave.length !== 32) {
    return showMsg('bankMsg', `La llave AES debe tener 32 caracteres (tiene ${payload.llave.length}).`, 'err');
  }
  showMsg('bankMsg', 'Enviando cifrado por HTTPS a Supabase...');
  const { error } = await sb.rpc('aw_save_bank_settings', { p: payload });
  if (error) return showMsg('bankMsg', 'Error: ' + error.message, 'err');
  $('bankPass').value = '';
  $('bankKey').value = '';
  showMsg('bankMsg', 'Claves guardadas en Supabase (servidor). No quedan en el navegador.', 'ok');
  toast('Claves bancarias guardadas en Supabase', 'ok');
  await loadSettingsAndAnnouncements();
});

$('testBankBtn')?.addEventListener('click', async () => {
  showMsg('bankMsg', 'Probando cifrado y login con Banco Económico...');
  try {
    const { data: sesData } = await sb.auth.getSession();
    const token = sesData?.session?.access_token;
    if (!token) return showMsg('bankMsg', 'Inicia sesión de administrador primero.', 'err');
    const res = await fetch(`${SUPABASE_URL}/functions/v1/baneco-qr`, {
      method: 'POST',
      headers: {
        apikey: SUPABASE_KEY,
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ action: 'probar' }),
    });
    const j = await res.json().catch(() => ({}));
    if (res.ok && j.ok) {
      showMsg('bankMsg', `✅ ${j.message || 'Conexión con Banco Económico exitosa.'}`, 'ok');
      toast('Banco Económico respondió OK', 'ok');
    } else {
      showMsg('bankMsg', `❌ ${j.error || 'Error HTTP ' + res.status}`, 'err');
      toast('Fallo en conexión con el banco', 'err');
    }
  } catch (e) {
    showMsg('bankMsg', '❌ Error de red: ' + e.message, 'err');
  }
});

$('saveBinancePlansBtn')?.addEventListener('click', saveBinancePlans);

$('uploadBankQrBtn')?.addEventListener('click', async () => {
  const f = $('bankQrFile')?.files?.[0];
  if (!f) return toast('Elige una imagen del QR primero.', 'err');
  const ext = (f.name.split('.').pop() || 'png').toLowerCase();
  const path = `bank/banco-economico.${ext}`;
  const { error } = await sb.storage.from('aw-public').upload(path, f, { upsert: true, contentType: f.type || 'image/png' });
  if (error) return toast('Error: ' + error.message, 'err');
  const { data } = sb.storage.from('aw-public').getPublicUrl(path);
  const url = data.publicUrl + '?v=' + Date.now();
  const { error: e2 } = await sb.rpc('aw_set_setting', { p_key: 'bank_qr_url', p_value: url });
  if (e2) return toast('Error: ' + e2.message, 'err');
  renderBankQrPreview(url);
  toast('QR fijo publicado en la app', 'ok');
});

$('clearBankQrBtn')?.addEventListener('click', async () => {
  const { error } = await sb.rpc('aw_set_setting', { p_key: 'bank_qr_url', p_value: '' });
  if (error) return toast('Error: ' + error.message, 'err');
  renderBankQrPreview('');
  toast('QR fijo quitado', 'ok');
});

$('saveVerBtn')?.addEventListener('click', async () => {
  const name = ($('cfgVerName')?.value || '').trim();
  const codeRaw = ($('cfgVerCode')?.value || '').trim();
  const code = codeRaw ? parseInt(codeRaw, 10) : currentAppVersionCode;
  const url = ($('cfgVerUrl')?.value || '').trim();
  const tv_url = ($('cfgVerTvUrl')?.value || '').trim();
  const notes = ($('cfgVerNotes')?.value || '').trim();
  const required = !!$('cfgVerReq')?.checked;
  if (!/^\d+\.\d+\.\d+$/.test(name)) return toast('Usa formato X.Y.Z (ej. 2.3.3).', 'err');
  if (!code || !Number.isInteger(code) || code < 1) return toast('Indica un código interno (versionCode) válido.', 'err');
  if (!url.startsWith('https://')) return toast('El enlace del APK debe empezar con https://', 'err');
  if (tv_url && !tv_url.startsWith('https://')) return toast('El enlace del APK de TV debe empezar con https://', 'err');
  const payload = tv_url ? { code, name, url, tv_url, notes, required } : { code, name, url, notes, required };
  const { error } = await sb.rpc('aw_set_setting', { p_key: 'app_version', p_value: payload });
  if (error) return toast('Error: ' + error.message, 'err');
  currentAppVersionCode = code;
  toast(`Versión ${name} (code ${code}) anunciada en la app`, 'ok');
  await loadSettingsAndAnnouncements();
});

$('clearVerBtn')?.addEventListener('click', async () => {
  const { error } = await sb.rpc('aw_set_setting', { p_key: 'app_version', p_value: {} });
  if (error) return toast('Error: ' + error.message, 'err');
  $('cfgVerName').value = '';
  if ($('cfgVerCode')) $('cfgVerCode').value = '';
  currentAppVersionCode = null;
  $('cfgVerUrl').value = '';
  if ($('cfgVerTvUrl')) $('cfgVerTvUrl').value = '';
  $('cfgVerNotes').value = '';
  $('cfgVerReq').checked = false;
  toast('Aviso de versión desactivado', 'ok');
  await loadSettingsAndAnnouncements();
});

$('addCouponBtn')?.addEventListener('click', async () => {
  const code = ($('cpCode')?.value || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  const days = parseInt($('cpDays')?.value || '15', 10);
  const maxUses = parseInt($('cpMaxUses')?.value || '50', 10);
  const note = ($('cpNote')?.value || '').trim();
  if (code.length < 3) return toast('El código debe tener al menos 3 letras o números.', 'err');
  const { error } = await sb.rpc('aw_admin_create_coupon', {
    p_code: code,
    p_days: days,
    p_max_uses: maxUses,
    p_note: note || null,
  });
  if (error) return toast('Error: ' + error.message, 'err');
  $('cpCode').value = '';
  $('cpNote').value = '';
  toast(`Cupón ${code} (+${days} días) creado`, 'ok');
  await loadCoupons();
});

$('addAnnBtn')?.addEventListener('click', async () => {
  const title = $('annTitle').value.trim();
  const body = $('annBody').value.trim();
  if (!title || !body) return toast('Completa título y mensaje del anuncio.', 'err');
  const { error } = await sb.from('aw_announcements').insert({
    title,
    body,
    kind: $('annKind').value,
    active: $('annActive').checked,
    created_by: currentUser?.id || null,
  });
  if (error) return toast('Error: ' + error.message, 'err');
  $('annTitle').value = '';
  $('annBody').value = '';
  toast('Anuncio publicado', 'ok');
  await loadAnnouncements();
});

/* Escuchar juntos (salas reportadas por la app) */
let cachedTogether = [];

async function loadTogether() {
  if (!isAdmin) return;
  const box = $('togetherList');
  if (box) box.innerHTML = 'Cargando salas...';
  const { data, error } = await sb.rpc('aw_admin_together_rooms', { p_limit: 80 });
  if (error) {
    if (box) { box.classList.add('empty'); box.textContent = 'Error: ' + error.message; }
    return;
  }
  cachedTogether = data || [];
  renderTogether();
}

function renderTogether() {
  const box = $('togetherList');
  if (!box) return;
  const q = ($('togetherSearch')?.value || '').trim().toLowerCase();
  const f = $('togetherFilter')?.value || '';
  const activeTotal = cachedTogether.filter((r) => r.is_active).length;
  updateTogetherBadge(activeTotal);
  const badge = $('togetherActiveCount');
  if (badge) {
    badge.textContent = `${activeTotal} activa${activeTotal === 1 ? '' : 's'}`;
    badge.className = `pill ${activeTotal ? 'ok' : 'muted'}`;
  }
  const rows = cachedTogether.filter((r) => {
    const matchF = !f || (f === 'active' ? !!r.is_active : !r.is_active);
    const matchQ = !q ||
      (r.host_name || '').toLowerCase().includes(q) ||
      (r.host_email || '').toLowerCase().includes(q) ||
      (r.code || '').toLowerCase().includes(q);
    return matchF && matchQ;
  });
  box.innerHTML = '';
  box.classList.remove('empty');
  if (!rows.length) {
    box.classList.add('empty');
    box.textContent = cachedTogether.length ? 'No hay salas que coincidan con ese filtro.' : 'No hay salas registradas todavía.';
    return;
  }
  rows.forEach((r) => {
    const el = document.createElement('div');
    el.className = 'item' + (r.is_active ? ' highlight' : '');
    const activeLabel = r.is_active ? '<span class="badge ok">Activa</span>' : '<span class="badge muted">Expirada</span>';
    const host = escapeHtml(r.host_name || '(sin nombre)');
    const email = escapeHtml(r.host_email || r.host_user_id || '-');
    const code = escapeHtml(r.code || '-');
    const rem = r.is_active && r.expires_at ? Math.max(0, Math.ceil((new Date(r.expires_at).getTime() - Date.now()) / 60000)) : 0;
    el.innerHTML = `
      <div class="item-main">
        <div class="item-title">
          <b>${host}</b>
          ${activeLabel}
          <code>${code}</code>
          ${r.is_active ? `<span class="badge warn">~${rem} min restantes</span>` : ''}
        </div>
        <div class="meta">
          Anfitrión: ${email}
          · Creada: ${fmtDate(r.created_at)}
          · Expira: ${fmtDate(r.expires_at)}
        </div>
      </div>
      <div class="admin-actions">
        ${r.code ? `<button type="button" data-copycode="${code}">Copiar código</button>` : ''}
      </div>`;
    box.appendChild(el);
  });
  box.querySelectorAll('button[data-copycode]').forEach((b) => {
    b.addEventListener('click', () => copyText(b.dataset.copycode, `Código ${b.dataset.copycode} copiado`));
  });
}

$('refreshTogetherBtn')?.addEventListener('click', loadTogether);
$('togetherSearch')?.addEventListener('input', renderTogether);
$('togetherFilter')?.addEventListener('change', renderTogether);

/* Audit Log */
async function loadAudit() {
  if (!isAdmin) return;
  const box = $('auditList');
  box.innerHTML = 'Cargando registro...';
  let res = await sb.rpc('aw_admin_audit_log_v2', { p_limit: 120 });
  if (res.error) res = await sb.rpc('aw_admin_audit_log', { p_limit: 80 });
  if (res.error) {
    box.textContent = 'Error: ' + res.error.message;
    return;
  }
  cachedAudit = res.data || [];
  renderAudit();
}

function renderAudit() {
  const box = $('auditList');
  if (!box) return;
  const f = $('auditFilter')?.value || '';
  const rows = cachedAudit.filter((a) => {
    if (!f) return true;
    const act = (a.action || '').toLowerCase();
    if (f === 'grant') return act.includes('grant');
    if (f === 'payment') return act.includes('payment');
    if (f === 'block') return act.includes('block') || act.includes('expire');
    if (f === 'bank') return act.includes('bank');
    return true;
  });

  box.innerHTML = '';
  box.classList.remove('empty');
  if (!rows.length) {
    box.classList.add('empty');
    box.textContent = 'Sin registros para este filtro.';
    return;
  }
  rows.forEach((a) => {
    const el = document.createElement('div');
    el.className = 'item';
    const d = a.details || {};
    const detailsText = [
      d.note ? `Nota: ${d.note}` : '',
      d.months !== undefined ? (d.months === 0 ? 'De por vida' : `${d.months} mes(es)`) : '',
      d.amount ? `${d.amount} ${d.currency || ''}` : '',
      d.account_hint ? `Cuenta: ${d.account_hint}` : '',
    ].filter(Boolean).join(' · ');
    el.innerHTML = `
      <div class="item-main">
        <div class="item-title">
          <b>${escapeHtml(actionLabel(a.action))}</b>
          <span class="badge muted">${escapeHtml(a.action)}</span>
        </div>
        <div class="meta">
          ${fmtDate(a.created_at)}
          · Admin: ${escapeHtml(a.admin_email || a.admin_id || '-')}
          ${a.target_email || a.target_user ? ` · Usuario: <b>${escapeHtml(a.target_email || a.target_user)}</b>` : ''}
        </div>
        ${detailsText ? `<div class="meta">${escapeHtml(detailsText)}</div>` : ''}
      </div>`;
    box.appendChild(el);
  });
}

function exportUsersCsv() {
  const rows = [['nombre', 'correo', 'pais', 'estado', 'vence', 'origen', 'registro', 'nota']];
  (cachedUsers || []).forEach((u) => {
    rows.push([
      u.full_name || '',
      u.email || '',
      u.country_code || '',
      u.status || '',
      u.ends_at || '',
      u.source || '',
      u.created_at || '',
      u.note || '',
    ]);
  });
  const csv = rows.map((r) => r.map((x) => '"' + String(x).replace(/"/g, '""') + '"').join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `aetherwave-usuarios-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
  toast('CSV exportado', 'ok');
}

function exportAuditCsv() {
  const rows = [['fecha', 'accion', 'admin', 'usuario', 'detalles']];
  (cachedAudit || []).forEach((a) => {
    rows.push([
      a.created_at || '',
      a.action || '',
      a.admin_email || a.admin_id || '',
      a.target_email || a.target_user || '',
      a.details ? JSON.stringify(a.details) : '',
    ]);
  });
  const csv = rows.map((r) => r.map((x) => '"' + String(x).replace(/"/g, '""') + '"').join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `aetherwave-auditoria-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
  toast('Registro CSV exportado', 'ok');
}

/* Wire up listeners & init */
$('togglePassBtn')?.addEventListener('click', () => {
  const inp = $('authPass');
  if (!inp) return;
  const isPwd = inp.type === 'password';
  inp.type = isPwd ? 'text' : 'password';
  $('togglePassBtn').textContent = isPwd ? '🙈' : '👁';
});
$('userSearch')?.addEventListener('input', renderUsers);
$('userFilter')?.addEventListener('change', renderUsers);
$('userCountryFilter')?.addEventListener('change', renderUsers);
$('paySearch')?.addEventListener('input', renderPayments);
$('payFilter')?.addEventListener('change', renderPayments);
$('auditFilter')?.addEventListener('change', renderAudit);

$('refreshAuditBtn')?.addEventListener('click', loadAudit);
$('exportAuditCsvBtn')?.addEventListener('click', exportAuditCsv);

$('exportCsvBtn')?.addEventListener('click', exportUsersCsv);
$('dashUsersBtn')?.addEventListener('click', () => openView('users'));
$('dashPaymentsBtn')?.addEventListener('click', () => openView('admin'));
$('dashSettingsBtn')?.addEventListener('click', () => openView('settings'));
const CLIENT_LANDING_URL = 'https://falejandro153.github.io/aetherwave-app/';
$('copyLandingBtn')?.addEventListener('click', () => {
  copyText(CLIENT_LANDING_URL, 'Enlace público copiado: ' + CLIENT_LANDING_URL);
});
$('dashAlertBtn')?.addEventListener('click', () => {
  if ($('payFilter')) $('payFilter').value = 'review';
  openView('admin');
});

$('addBanArtistBtn')?.addEventListener('click', async () => {
  const artistName = $('banArtistName')?.value.trim() || '';
  const artistId = $('banArtistId')?.value.trim() || '';
  const scopeEmail = $('banArtistEmail')?.value.trim() || '';
  const reason = $('banArtistReason')?.value.trim() || '';
  if (!artistName && !artistId) return showMsg('banArtistMsg', 'Escribe el nombre o ID del artista.', 'err');
  showMsg('banArtistMsg', 'Guardando restricción...');
  const { error } = await sb.rpc('aw_admin_add_banned_artist', {
    p_artist_name: artistName,
    p_artist_id: artistId,
    p_scope_email: scopeEmail,
    p_reason: reason,
  });
  if (error) return showMsg('banArtistMsg', 'Error: ' + error.message, 'err');
  $('banArtistName').value = '';
  $('banArtistId').value = '';
  $('banArtistEmail').value = '';
  $('banArtistReason').value = '';
  showMsg('banArtistMsg', 'Artista baneado correctamente.', 'ok');
  toast('Artista baneado', 'ok');
  await loadRestrictions();
});

$('addBanDeviceBtn')?.addEventListener('click', async () => {
  const devId = $('banDeviceId')?.value.trim() || '';
  const reason = $('banDeviceReason')?.value.trim() || 'Dispositivo restringido por administración';
  if (!devId) return showMsg('banDeviceMsg', 'Escribe el ID del dispositivo.', 'err');
  showMsg('banDeviceMsg', 'Baneando dispositivo...');
  const { error } = await sb.rpc('aw_admin_ban_device', { p_device_id: devId, p_reason: reason });
  if (error) return showMsg('banDeviceMsg', 'Error: ' + error.message, 'err');
  $('banDeviceId').value = '';
  $('banDeviceReason').value = '';
  showMsg('banDeviceMsg', 'Dispositivo baneado.', 'ok');
  toast('Dispositivo baneado', 'ok');
  await loadRestrictions();
});

(async function init() {
  await refreshSession();
  sb.auth.onAuthStateChange((_event, _session) => {
    refreshSession();
  });
})();
