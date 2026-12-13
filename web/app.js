const $ = (s) => document.querySelector(s);

let me = JSON.parse(localStorage.getItem('swiftcourier_me') || 'null');
let view = 'home'; // home | shipments | book | track | profile | admin_manage | admin_reports | auth
let adminSubTab = 'branches'; // branches | agents | payments | customers
let selectedParcel = null;
let showSheetTimeline = true;

let cache = {
  custParcels: [],
  agentParcels: [],
  adminParcels: [],
  adminAgents: [],
  adminBranches: [],
  adminPayments: [],
  adminCustomers: []
};

const STEPS = ['BOOKED', 'PICKED_UP', 'IN_TRANSIT', 'ARRIVED_AT_HUB', 'OUT_FOR_DELIVERY', 'DELIVERED'];
const STEP_LABELS = ['Booked', 'Picked Up', 'Transit', 'At Hub', 'Out', 'Delivered'];
const NEXT = {
  BOOKED: ['PICKED_UP'],
  PICKED_UP: ['IN_TRANSIT'],
  IN_TRANSIT: ['ARRIVED_AT_HUB', 'RETURNED'],
  ARRIVED_AT_HUB: ['OUT_FOR_DELIVERY', 'IN_TRANSIT'],
  OUT_FOR_DELIVERY: ['DELIVERED', 'RETURNED']
};

const nm = (s) => (s || '').replace(/_/g, ' ');
const esc = (s) => String(s ?? '').replace(/[&<>'"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[c]));
const money = (n) => '৳' + Number(n || 0).toFixed(2);
const fmtShort = (d) => {
  if (!d) return '-';
  const dt = new Date(d);
  return Number.isNaN(dt.getTime()) ? esc(d) : dt.toLocaleDateString([], { day: '2-digit', month: 'short', year: 'numeric' });
};
const fmtFull = (d) => {
  if (!d) return '-';
  const dt = new Date(d);
  return Number.isNaN(dt.getTime()) ? esc(d) : dt.toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
};
const fd = (e) => Object.fromEntries(new FormData(e.target));

// ---------- Inline Illustrations (3D Kraft Box, Delivery Truck, Map SVG)
const TRUCK_SVG = `
<svg width="96" height="74" viewBox="0 0 96 74" fill="none" xmlns="http://www.w3.org/2000/svg">
  <ellipse cx="48" cy="67" rx="38" ry="5" fill="#17171A" fill-opacity="0.1"/>
  <rect x="44" y="14" width="24" height="22" rx="3" fill="#E3B178"/>
  <rect x="44" y="14" width="24" height="7" rx="2" fill="#EFC38E"/>
  <rect x="53" y="14" width="6" height="22" fill="#D29A5E" fill-opacity="0.65"/>
  <rect x="58" y="23" width="24" height="21" rx="3" fill="#D9A066"/>
  <rect x="58" y="23" width="24" height="6" rx="2" fill="#EAB880"/>
  <path d="M12 46C12 41 15 37 20 37H35L42 27H54V54H12V46Z" fill="#EF4444"/>
  <path d="M35 37H50V54H35V37Z" fill="#DC2626"/>
  <path d="M22 39L32 30H42V39H22Z" fill="#DCEAFE"/>
  <rect x="43" y="42" width="41" height="12" rx="3" fill="#27272A"/>
  <circle cx="27" cy="56" r="8" fill="#18181B"/>
  <circle cx="27" cy="56" r="3.5" fill="#D4D4D8"/>
  <circle cx="69" cy="56" r="8" fill="#18181B"/>
  <circle cx="69" cy="56" r="3.5" fill="#D4D4D8"/>
</svg>`;

const BOX_SVG = (w = 88, h = 88) => `
<svg width="${w}" height="${h}" viewBox="0 0 96 96" fill="none" xmlns="http://www.w3.org/2000/svg">
  <ellipse cx="48" cy="84" rx="30" ry="6" fill="#17171A" fill-opacity="0.14"/>
  <path d="M48 14L82 30V66L48 82L14 66V30L48 14Z" fill="#DDA76D"/>
  <path d="M48 14L82 30L48 46L14 30L48 14Z" fill="#F0C28C"/>
  <path d="M48 46L82 30V66L48 82V46Z" fill="#C98E55"/>
  <path d="M29 22L63 38L57 41L23 25L29 22Z" fill="#F7DCBA" fill-opacity="0.88"/>
  <path d="M57 41L63 38V51L57 54V41Z" fill="#E8BD8A"/>
  <rect x="22" y="47" width="16" height="13" rx="2" transform="skewY(25)" fill="#F8FAFC"/>
  <rect x="24" y="49" width="7" height="4" rx="1" transform="skewY(25)" fill="#38BDF8"/>
  <path d="M62 60H74M62 64H70" stroke="#78350F" stroke-opacity="0.4" stroke-width="2" stroke-linecap="round"/>
</svg>`;

const MINI_PKG_SVG = `
<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
  <path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/>
  <path d="m3.3 7 8.7 5 8.7-5"/>
  <path d="M12 22V12"/>
</svg>`;

function routeMapSvg(parcel) {
  const idx = parcel ? STEPS.indexOf(parcel.status) : 2;
  const pct = parcel
    ? (parcel.status === 'CANCELLED' || parcel.status === 'RETURNED' ? 0.35 : Math.max(0.08, (idx + 1) / STEPS.length))
    : 0.65;
  // Approximate marker point along route (start 90,190 -> mid 200,120 -> end 300,66)
  const px = Math.round(92 + (292 - 92) * pct);
  const py = Math.round(188 - (188 - 68) * pct - Math.sin(pct * Math.PI) * 14);
  return `
  <svg viewBox="0 0 400 255" width="100%" height="100%" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg">
    <rect width="400" height="255" fill="#F0F1F4"/>
    <g stroke="#FFFFFF" stroke-width="10" stroke-linecap="round">
      <path d="M-20 50 L420 95"/>
      <path d="M-20 135 L420 110"/>
      <path d="M-20 205 L420 175"/>
      <path d="M70 -10 L110 265"/>
      <path d="M195 -10 L175 265"/>
      <path d="M310 -10 L335 265"/>
    </g>
    <g stroke="#E5E7EB" stroke-width="2">
      <path d="M25 15 L370 40"/>
      <path d="M15 92 L385 148"/>
      <path d="M250 10 L240 245"/>
      <path d="M135 20 L150 245"/>
    </g>
    <rect x="115" y="68" width="52" height="38" rx="6" fill="#E6E8EE"/>
    <rect x="215" y="128" width="60" height="40" rx="6" fill="#E6E8EE"/>
    <rect x="295" y="45" width="54" height="36" rx="6" fill="#E6E8EE"/>
    <!-- Full planned route dashed -->
    <path d="M92 188 C125 188, 122 140, 175 140 C228 140, 224 72, 292 68" fill="none" stroke="#C9CBD3" stroke-width="4" stroke-dasharray="6 6" stroke-linecap="round"/>
    <!-- Active dark route -->
    <path d="M92 188 C125 188, 122 140, 175 140 C228 140, 224 72, 292 68" fill="none" stroke="#1F2024" stroke-width="4.5" stroke-linecap="round" stroke-dasharray="${Math.round(pct * 270)} 300"/>
    <!-- Origin black marker -->
    <circle cx="92" cy="188" r="14" fill="#18181B" stroke="#FFFFFF" stroke-width="3"/>
    <path d="M92 182 L97 192 L92 190 L87 192 Z" fill="#FFFFFF"/>
    <!-- Destination / current glowing coral pin -->
    <circle cx="${px}" cy="${py}" r="22" fill="#F45D22" fill-opacity="0.22"/>
    <circle cx="${px}" cy="${py}" r="12" fill="#F45D22" stroke="#FFFFFF" stroke-width="3"/>
    <circle cx="${px}" cy="${py}" r="4" fill="#FFFFFF"/>
  </svg>`;
}

// ---------- Helpers
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.style.display = 'block';
  clearTimeout(t.h);
  t.h = setTimeout(() => { t.style.display = 'none'; }, 3200);
}

function openModal(html, dark = false) {
  const card = $('#mbody');
  card.className = 'modal-card' + (dark ? ' dark-modal' : '');
  card.innerHTML = html;
  $('#modal').style.display = 'flex';
}

function closeModal() {
  $('#modal').style.display = 'none';
}

async function api(path, data) {
  const opts = { headers: me && me.token ? { Authorization: 'Bearer ' + me.token } : {} };
  if (data) {
    opts.method = 'POST';
    opts.body = new URLSearchParams(data);
  }
  const r = await fetch('/api' + path, opts);
  const j = await r.json();
  if (!r.ok) {
    if (r.status === 401 && me) {
      me = null;
      localStorage.removeItem('swiftcourier_me');
      view = 'home';
      render();
    }
    throw new Error(j.error || 'Request failed');
  }
  return j;
}

const run = async (fn) => {
  try {
    await fn();
  } catch (e) {
    toast(e.message || 'Something went wrong');
  }
};

function go(nextView) {
  view = nextView;
  render();
}

async function logout() {
  try {
    if (me && me.token) await fetch('/api/logout', { method: 'POST', headers: { Authorization: 'Bearer ' + me.token } });
  } catch (_) {}
  me = null;
  selectedParcel = null;
  localStorage.removeItem('swiftcourier_me');
  go('home');
}

// ---------- Topbar + Floating Dark Pill Dock
function topbarHtml() {
  const locTitle = me
    ? (me.role === 'CUSTOMER' ? (me.address || 'Dhaka, Bangladesh')
      : me.role === 'AGENT' ? (me.branchName || 'Assigned Branch')
      : 'Operations Center')
    : 'Nationwide Branch Network';
  const locSub = me ? (me.role === 'CUSTOMER' ? 'Delivery to' : me.role === 'AGENT' ? 'Home branch' : 'System HQ') : 'SwiftCourier';

  return `
  <header class="topbar">
    <div class="loc-pill" onclick="go('home')">
      <div class="loc-ico">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2"/><path d="M15 18H9"/>
          <path d="M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.624l-3.48-4.35A1 1 0 0 0 17.52 8H14"/>
          <circle cx="17" cy="18" r="2"/><circle cx="7" cy="18" r="2"/>
        </svg>
      </div>
      <div class="loc-meta">
        <small>${esc(locSub)}</small>
        <strong>${esc(locTitle)}</strong>
      </div>
    </div>

    <div class="top-right">
      ${me ? `
        <span class="role-chip">${esc(me.name)} · <span class="muted">${esc(me.role.toLowerCase())}</span></span>
        <button type="button" class="btn sm ghost" onclick="logout()">Logout</button>
      ` : `
        <button type="button" class="btn sm accent" onclick="go('auth')">Sign In / Register</button>
      `}
      <button type="button" class="circle-btn" onclick="openCalcModal()" title="Rate Calculator" aria-label="Rate Calculator">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <rect x="4" y="2" width="16" height="20" rx="2"/><line x1="8" y1="6" x2="16" y2="6"/>
          <line x1="8" y1="12" x2="8.01" y2="12"/><line x1="12" y1="12" x2="12.01" y2="12"/><line x1="16" y1="12" x2="16.01" y2="12"/>
          <line x1="8" y1="16" x2="8.01" y2="16"/><line x1="12" y1="16" x2="12.01" y2="16"/><line x1="16" y1="16" x2="16.01" y2="16"/>
        </svg>
      </button>
    </div>
  </header>`;
}

function renderDock() {
  const dock = $('#dock');
  const ico = {
    home: '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M12 3 3 10.2V21h6v-6h6v6h6V10.2L12 3Z"/></svg>',
    box: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/></svg>',
    track: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>',
    user: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="8" r="4"/><path d="M20 21a8 8 0 0 0-16 0"/></svg>',
    chart: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 3v18h18"/><path d="m19 9-5 5-4-4-3 3"/></svg>',
    plus: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M12 5v14M5 12h14"/></svg>'
  };

  let items;
  if (!me) {
    items = [
      { id: 'home', label: 'Home', icon: ico.home, fn: () => go('home') },
      { id: 'track', label: 'Tracking', icon: ico.track, fn: () => openTrackPrompt() },
      { plus: true, label: 'Ship', fn: () => go('auth') },
      { id: 'rates', label: 'Rates', icon: ico.box, fn: () => openCalcModal() },
      { id: 'auth', label: 'Profile', icon: ico.user, fn: () => go('auth') }
    ];
  } else if (me.role === 'CUSTOMER') {
    items = [
      { id: 'home', label: 'Home', icon: ico.home, fn: () => go('home') },
      { id: 'shipments', label: 'Shipment', icon: ico.box, fn: () => go('shipments') },
      { plus: true, label: 'Book', fn: () => go('book') },
      { id: 'track', label: 'Tracking', icon: ico.track, fn: () => go('track') },
      { id: 'profile', label: 'Profile', icon: ico.user, fn: () => go('profile') }
    ];
  } else if (me.role === 'AGENT') {
    items = [
      { id: 'home', label: 'Home', icon: ico.home, fn: () => go('home') },
      { id: 'shipments', label: 'Shipment', icon: ico.box, fn: () => go('shipments') },
      { plus: true, label: 'Track', fn: () => openTrackPrompt() },
      { id: 'track', label: 'Tracking', icon: ico.track, fn: () => go('track') },
      { id: 'profile', label: 'Profile', icon: ico.user, fn: () => go('profile') }
    ];
  } else {
    items = [
      { id: 'home', label: 'Home', icon: ico.home, fn: () => go('home') },
      { id: 'shipments', label: 'Parcels', icon: ico.box, fn: () => go('shipments') },
      { plus: true, label: 'Manage', fn: () => go('admin_manage') },
      { id: 'track', label: 'Tracking', icon: ico.track, fn: () => go('track') },
      { id: 'admin_reports', label: 'Reports', icon: ico.chart, fn: () => go('admin_reports') }
    ];
  }

  dock.innerHTML = '';
  items.forEach((it) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    if (it.plus) {
      btn.className = 'dock-plus';
      btn.title = it.label;
      btn.setAttribute('aria-label', it.label);
      btn.innerHTML = ico.plus;
    } else {
      btn.className = 'dock-item' + (view === it.id ? ' on' : '');
      btn.innerHTML = `${it.icon}<span>${esc(it.label)}</span>`;
    }
    btn.onclick = it.fn;
    dock.appendChild(btn);
  });
}

// ---------- Orange Dotted Progress & Dark Location Tracking Sheet
function lightRouteTrackHtml(p) {
  const idx = STEPS.indexOf(p.status);
  const terminal = p.status === 'CANCELLED' || p.status === 'RETURNED';
  if (terminal) {
    return `<div style="margin:14px 0;padding:10px 12px;border-radius:14px;background:var(--bad-bg);color:var(--bad);font-size:.82rem;font-weight:700">Parcel ${esc(nm(p.status))}</div>`;
  }
  return `
  <div class="route-track">
    <div class="route-dots">
      ${STEPS.map((st, i) => {
        const done = i <= idx;
        const curr = i === idx;
        const dot = `<div class="rdot ${done ? 'done' : ''} ${curr ? 'current' : ''}" title="${esc(nm(st))}">${done ? '✓' : ''}</div>`;
        if (i === STEPS.length - 1) return dot;
        const tag = i === Math.min(idx, 3) ? `<span class="rline-tag">${esc(p.current)}</span>` : '';
        return `${dot}<div class="rline ${i < idx ? 'done' : ''}">${tag}</div>`;
      }).join('')}
    </div>
  </div>`;
}

function darkSheetHtml(p, isModal = false) {
  if (!p) {
    return `
    <div class="track-shell">
      <div class="map-stage">
        ${routeMapSvg(null)}
        <div class="map-header">
          <span class="map-title">Location Tracking</span>
          <span class="map-chip">Live Preview</span>
        </div>
      </div>
      <div class="dark-sheet">
        <div class="sheet-handle"></div>
        <div class="sheet-head">
          <div>
            <div class="sheet-label">Booking Id:</div>
            <div class="sheet-id">Enter Tracking ID</div>
          </div>
          <span class="dark-status-pill">Ready</span>
        </div>
        <p style="color:#9b9ca6;font-size:.86rem;margin:14px 0">Search any tracking ID or click a shipment card on the left to inspect its live route map, milestone stepper, cost breakdown, and scan timeline.</p>
        <div class="act">
          <input id="panelTrackInp" placeholder="e.g. TRK-20261213-0001" onkeydown="if(event.key==='Enter')inspectById(this.value.trim())" style="background:#242428;border-color:rgba(255,255,255,0.12);color:#fff">
          <button type="button" class="btn accent sm" onclick="inspectById($('#panelTrackInp').value.trim())">Track</button>
        </div>
      </div>
    </div>`;
  }

  const idx = STEPS.indexOf(p.status);
  const terminal = p.status === 'CANCELLED' || p.status === 'RETURNED';
  const agentName = p.agent || 'Pending Assignment';
  const initials = agentName.split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  const canReceipt = me && (me.role === 'ADMIN' || (me.role === 'CUSTOMER' && p.senderId === me.id)) && p.receipt;
  const agentCanUpdate = me && me.role === 'AGENT' && !p.restricted && p.agentId &&
    p.agentId.toLowerCase() === String(me.id).toLowerCase() && (NEXT[p.status] || []).length > 0;

  return `
  <div class="track-shell">
    <div class="map-stage">
      ${routeMapSvg(p)}
      <div class="map-header">
        ${isModal
          ? `<button type="button" class="map-title" style="border:0" onclick="closeModal()">← Back</button>`
          : `<span class="map-title">Location Tracking</span>`}
        <span class="map-chip">${esc(p.current)}</span>
      </div>
    </div>

    <div class="dark-sheet">
      <div class="sheet-handle"></div>
      <div class="sheet-head">
        <div>
          <div class="sheet-label">Booking Id:</div>
          <div class="sheet-id">${esc(p.id)}</div>
        </div>
        <span class="dark-status-pill ${esc(p.status)}">${esc(nm(p.status))}</span>
      </div>

      ${terminal ? `<div style="margin:12px 0;padding:8px 12px;border-radius:12px;background:rgba(248,113,113,0.15);color:#fca5a5;font-size:.8rem">Terminal state: ${esc(nm(p.status))}</div>` : `
      <div class="dark-dots">
        ${STEPS.map((st, i) => {
          const done = i <= idx;
          const curr = i === idx;
          const dot = `<div class="ddot ${done ? 'done' : ''} ${curr ? 'current' : ''}" title="${esc(nm(st))}">${done ? '✓' : ''}</div>`;
          return i === STEPS.length - 1 ? dot : `${dot}<div class="dline ${i < idx ? 'done' : ''}"></div>`;
        }).join('')}
      </div>`}

      <div class="sheet-grid-wrap">
        <div class="sheet-meta"><small>Created</small><strong>${fmtShort(p.created)}</strong></div>
        <div class="sheet-meta"><small>Service</small><strong>${esc(p.category)} · Zone ${p.zone}</strong></div>
        <div class="sheet-meta"><small>From</small><strong>${esc(p.origin)}</strong></div>
        <div class="sheet-meta"><small>To</small><strong>${esc(p.destination)}</strong></div>
        <div class="sheet-meta"><small>${p.restricted ? 'Current Branch' : 'Customer / Receiver'}</small><strong>${esc(p.restricted ? p.current : p.receiverName)}</strong></div>
        <div class="sheet-meta"><small>Order Cost</small><strong>${money(p.charge)}</strong></div>
        <div class="sheet-meta"><small>Payment</small><strong>${p.payMethod ? esc(nm(p.payMethod)) + ' (' + esc(p.payStatus) + ')' : 'Protected'}</strong></div>
        <div class="sheet-meta"><small>Weight</small><strong>${p.weight} Kg</strong></div>
        <div class="sheet-box-art">${BOX_SVG(78, 78)}</div>
      </div>

      <div class="courier-bar">
        <div class="courier-info">
          <div class="avatar">${esc(initials)}</div>
          <div style="min-width:0">
            <strong>${esc(agentName)}</strong>
            <small>${p.agent ? 'Assigned Courier' : 'Awaiting dispatch'}</small>
          </div>
        </div>
        <div class="courier-btns">
          ${canReceipt ? `<button type="button" class="btn sm dark-ghost" onclick="showReceipt('${esc(p.id)}')">Receipt</button>` : ''}
          <button type="button" class="circle-btn accent" style="width:36px;height:36px" title="Toggle Timeline" onclick="toggleSheetTimeline()">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M12 8v4l3 3"/><circle cx="12" cy="12" r="9"/></svg>
          </button>
        </div>
      </div>

      ${agentCanUpdate ? `
        <div style="margin-top:12px;padding-top:12px;border-top:1px solid var(--dark-bd)">
          <div style="font-size:.75rem;color:#9b9ca6;margin-bottom:6px">Update Status</div>
          <div class="act" style="margin-top:0">
            <input id="sheetComment" placeholder="Optional note" style="background:#242428;border-color:rgba(255,255,255,0.12);color:#fff;padding:8px 12px;border-radius:999px">
            ${NEXT[p.status].map((s) => `<button type="button" class="btn sm ${s === 'RETURNED' ? 'red' : 'accent'}" onclick="setAgentStatus('${esc(p.id)}','${s}', $('#sheetComment').value)">${esc(nm(s))}</button>`).join('')}
          </div>
        </div>` : ''}

      ${showSheetTimeline ? `
        <div class="sheet-timeline">
          <ul class="dark-tl">
            ${(p.history || []).slice().reverse().map((h) => `
              <li>
                <strong>${esc(nm(h.status))}</strong>${h.comment ? ' · ' + esc(h.comment) : ''}
                <small>${fmtFull(h.time)} · ${esc(h.branch)}</small>
              </li>`).join('')}
          </ul>
        </div>` : ''}
    </div>
  </div>`;
}

function toggleSheetTimeline() {
  showSheetTimeline = !showSheetTimeline;
  refreshTrackingPanels();
}

function syncSelected(list, fallback) {
  if (selectedParcel) {
    const fresh = list.find((p) => p.id === selectedParcel.id);
    if (fresh) {
      selectedParcel = fresh;
      return;
    }
  }
  if (!selectedParcel && fallback) selectedParcel = fallback;
}

function refreshTrackingPanels() {
  const desktopPanel = $('#desktopTrackPanel');
  if (desktopPanel) desktopPanel.innerHTML = darkSheetHtml(selectedParcel, false);
  const standalone = $('#trkStandalone');
  if (standalone) standalone.innerHTML = darkSheetHtml(selectedParcel, false);
  if ($('#modal').style.display === 'flex' && $('#mbody .track-shell')) {
    openModal(darkSheetHtml(selectedParcel, true), true);
  }
}

function inspectById(id) {
  if (!id) {
    toast('Enter a tracking ID first.');
    return;
  }
  run(async () => {
    const p = await api('/track?id=' + encodeURIComponent(id));
    selectedParcel = p;
    if (view !== 'track' && window.innerWidth <= 960) {
      openModal(darkSheetHtml(p, true), true);
    } else {
      refreshTrackingPanels();
    }
  });
}

function selectParcel(p) {
  selectedParcel = p;
  if (window.innerWidth <= 960) {
    openModal(darkSheetHtml(p, true), true);
  } else {
    refreshTrackingPanels();
    document.querySelectorAll('.recent-item').forEach((el) => {
      el.classList.toggle('selected', el.dataset.id === p.id);
    });
  }
}

function openTrackPrompt() {
  openModal(`
    <h3 style="margin:0 0 8px">Track a Package</h3>
    <p class="muted" style="margin:0 0 14px;font-size:.88rem">Enter a parcel tracking ID to view its live route map and scan history.</p>
    <form onsubmit="event.preventDefault(); const v=$('#modalTid').value.trim(); closeModal(); inspectById(v);">
      <input id="modalTid" placeholder="e.g. TRK-20261213-0001" required>
      <div class="row" style="margin-top:14px;justify-content:flex-end">
        <button type="button" class="btn sm ghost" onclick="closeModal()">Cancel</button>
        <button class="btn sm accent">Track Now</button>
      </div>
    </form>`);
}

function openCalcModal() {
  openModal(`
    <h3 style="margin:0 0 12px">Shipping Rate Calculator</h3>
    <div class="grid-2">
      <div><label>Weight (kg)</label><input id="mcW" type="number" min="0.1" step="0.1" value="2.0" oninput="calcModalQuote()"></div>
      <div>
        <label>Zone (1–5)</label>
        <select id="mcZ" onchange="calcModalQuote()">
          <option value="1">Zone 1 (Local)</option>
          <option value="2" selected>Zone 2 (Metro)</option>
          <option value="3">Zone 3 (Regional)</option>
          <option value="4">Zone 4 (Inter-district)</option>
          <option value="5">Zone 5 (Remote)</option>
        </select>
      </div>
    </div>
    <div class="quote-grid">
      <div class="quote-box"><small class="muted">Standard</small><div class="quote-price" id="mcStd">৳170.00</div></div>
      <div class="quote-box hi"><small class="muted">Express</small><div class="quote-price" id="mcExp">৳280.00</div></div>
    </div>
    <div class="row" style="margin-top:16px;justify-content:flex-end">
      <button type="button" class="btn sm ghost" onclick="closeModal()">Close</button>
      ${me && me.role === 'CUSTOMER'
        ? `<button type="button" class="btn sm accent" onclick="closeModal();go('book')">Book Parcel</button>`
        : `<button type="button" class="btn sm accent" onclick="closeModal();go('auth')">Sign In to Book</button>`}
    </div>`);
  calcModalQuote();
}

function calcModalQuote() {
  const w = parseFloat($('#mcW')?.value || '0');
  const z = parseInt($('#mcZ')?.value || '1', 10);
  if (!(w > 0)) return;
  run(async () => {
    const q = await api('/quote?weight=' + encodeURIComponent(w) + '&zone=' + encodeURIComponent(z));
    if ($('#mcStd')) $('#mcStd').textContent = money(q.standardCharge);
    if ($('#mcExp')) $('#mcExp').textContent = money(q.expressCharge);
  });
}

function showReceipt(id) {
  run(async () => {
    const r = await api('/receipt?id=' + encodeURIComponent(id));
    openModal(`
      <div class="row">
        <div><h3 style="margin:0">Payment Receipt</h3><small class="muted">${esc(r.receiptNumber)}</small></div>
        <span class="pill ${esc(r.status)}">${esc(r.status)}</span>
      </div>
      <div class="receipt-box">
        <div class="receipt-row"><span class="muted">Payment ID</span><span>${esc(r.paymentId)}</span></div>
        <div class="receipt-row"><span class="muted">Tracking ID</span><strong>${esc(r.trackingId)}</strong></div>
        <div class="receipt-row"><span class="muted">Method</span><span>${esc(nm(r.method))}</span></div>
        <div class="receipt-row"><span class="muted">Amount</span><strong>${money(r.amount)}</strong></div>
        <div class="receipt-row"><span class="muted">Date</span><span>${fmtFull(r.paymentDate)}</span></div>
        <div class="receipt-row"><span class="muted">Sender</span><span>${esc(r.senderName)}</span></div>
        <div class="receipt-row"><span class="muted">Receiver</span><span>${esc(r.receiverName)} (${esc(r.receiverPhone)})</span></div>
        <div class="receipt-row"><span class="muted">Route</span><span>${esc(r.origin)} → ${esc(r.destination)}</span></div>
      </div>
      <div class="row no-print" style="justify-content:flex-end">
        <button type="button" class="btn sm ghost" onclick="window.print()">Print</button>
        <button type="button" class="btn sm" onclick="closeModal()">Close</button>
      </div>`);
  });
}

// ---------- Search + Action Tiles + Spotlight Helpers
function searchBarHtml(placeholder, inputId, onInputFn, onTrackFn) {
  return `
  <div class="search-row">
    <div class="search-pill">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>
      </svg>
      <input id="${inputId}" placeholder="${esc(placeholder)}" ${onInputFn ? `oninput="${onInputFn}()"` : ''}>
    </div>
    <button type="button" class="circle-btn dark" onclick="${onTrackFn}()" title="Track by ID" aria-label="Track by ID">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2"/>
        <path d="M7 12h10"/>
      </svg>
    </button>
  </div>`;
}

function spotlightCardHtml(p) {
  if (!p) {
    return `
    <div class="card spotlight">
      <div class="ship-head">
        <div class="ship-id-wrap">
          <div class="pkg-thumb">${MINI_PKG_SVG}</div>
          <div>
            <div class="ship-id">No active shipment yet</div>
            <div class="ship-sub">Book your first parcel or enter any tracking ID</div>
          </div>
        </div>
        <span class="pill">Ready</span>
      </div>
      <div style="margin-top:16px">
        <button type="button" class="btn sm accent" onclick="${me ? (me.role === 'CUSTOMER' ? "go('book')" : "go('shipments')") : "go('auth')"}">${me && me.role === 'CUSTOMER' ? 'Book a Parcel' : 'Sign In to Ship'}</button>
      </div>
    </div>`;
  }
  return `
  <div class="card spotlight" style="cursor:pointer" onclick='selectParcelById("${esc(p.id)}")'>
    <div class="ship-head">
      <div class="ship-id-wrap">
        <div class="pkg-thumb">${MINI_PKG_SVG}</div>
        <div>
          <div class="ship-id">ID: ${esc(p.id)}</div>
          <div class="ship-sub">${esc(p.category)} · ${p.weight} kg · ${esc(p.receiverName || p.destination)}</div>
        </div>
      </div>
      <span class="pill ${esc(p.status)}">${esc(nm(p.status))}</span>
    </div>
    ${lightRouteTrackHtml(p)}
    <div class="ship-cols">
      <div class="ship-col"><small>${fmtShort(p.created)}</small><strong>${esc(p.origin)}</strong></div>
      <div class="ship-col"><small>Charge ${money(p.charge)}</small><strong>${esc(p.destination)}</strong></div>
    </div>
    <div class="spotlight-box">${BOX_SVG(86, 86)}</div>
  </div>`;
}

function recentRowHtml(p) {
  const isSel = selectedParcel && selectedParcel.id === p.id;
  return `
  <div class="recent-item ${isSel ? 'selected' : ''}" data-id="${esc(p.id)}" onclick='selectParcelById("${esc(p.id)}")'>
    <div class="ship-id-wrap">
      <div class="pkg-thumb">${MINI_PKG_SVG}</div>
      <div>
        <div class="ship-id">ID: ${esc(p.id)}</div>
        <div class="ship-sub">${esc(p.origin)} → ${esc(p.destination)} · ${money(p.charge)}</div>
      </div>
    </div>
    <span class="pill ${esc(p.status)}">${esc(nm(p.status))}</span>
  </div>`;
}

function selectParcelById(id) {
  const all = [...cache.custParcels, ...cache.agentParcels, ...cache.adminParcels];
  const found = all.find((x) => x.id === id);
  if (found) selectParcel(found);
  else inspectById(id);
}

// ---------- Main Router
function render() {
  renderDock();
  if (view === 'auth') return renderAuth();
  if (view === 'track') return renderTrackView();
  if (!me) return renderPublicHome();
  if (me.role === 'CUSTOMER') {
    if (view === 'book') return renderCustomerBook();
    if (view === 'shipments') return renderCustomerShipments();
    if (view === 'profile') return renderCustomerProfile();
    return renderCustomerHome();
  }
  if (me.role === 'AGENT') {
    if (view === 'shipments') return renderAgentShipments();
    if (view === 'profile') return renderAgentProfile();
    return renderAgentHome();
  }
  if (view === 'shipments') return renderAdminParcels();
  if (view === 'admin_manage') return renderAdminManage();
  if (view === 'admin_reports') return renderAdminReports();
  return renderAdminHome();
}

// ---------- Public Home
function renderPublicHome() {
  $('#app').innerHTML = `
    ${topbarHtml()}
    <div class="workspace">
      <div>
        ${searchBarHtml('Track parcel by ID (e.g. TRK-...)', 'pubSearch', '', 'trackPubInp')}

        <div class="action-tiles">
          <button type="button" class="action-tile" onclick="go('auth')">
            <strong>New<br>Delivery</strong>
            <small>Sign in or register</small>
            <div class="tile-art">${TRUCK_SVG}</div>
          </button>
          <button type="button" class="action-tile" onclick="openTrackPrompt()">
            <strong>Track<br>Package</strong>
            <small>Live route &amp; timeline</small>
            <div class="tile-art">${BOX_SVG(84, 84)}</div>
          </button>
        </div>

        <div class="sec-head">
          <h3>Service Tiers &amp; Pricing</h3>
          <button type="button" class="sec-link" onclick="openCalcModal()">Calculator →</button>
        </div>
        <div class="grid-2">
          <div class="card">
            <span class="pill">STANDARD</span>
            <h4 style="margin:10px 0 4px">৳80 base + ৳25/kg + ৳20/zone</h4>
            <p class="muted" style="margin:0;font-size:.83rem">Reliable branch-to-branch parcel delivery with Prepaid &amp; COD support.</p>
          </div>
          <div class="card">
            <span class="pill IN_TRANSIT">EXPRESS</span>
            <h4 style="margin:10px 0 4px">৳150 base + ৳35/kg + ৳30/zone</h4>
            <p class="muted" style="margin:0;font-size:.83rem">Priority dispatch across active hubs with full scan transparency.</p>
          </div>
        </div>

        <div class="sec-head">
          <h3>Active Branch Network</h3>
          <button type="button" class="sec-link" onclick="go('auth')">Demo Logins →</button>
        </div>
        <div id="pubBranches" class="muted">Loading branches...</div>
      </div>

      <div id="desktopTrackPanel" class="track-panel-desktop">${darkSheetHtml(selectedParcel, false)}</div>
    </div>`;

  $('#pubSearch').onkeydown = (e) => e.key === 'Enter' && trackPubInp();
  run(async () => {
    const list = await api('/branches');
    const el = $('#pubBranches');
    if (!el) return;
    el.innerHTML = list.map((b) => `
      <div class="recent-item" style="cursor:default">
        <div class="ship-id-wrap">
          <div class="pkg-thumb">${MINI_PKG_SVG}</div>
          <div>
            <div class="ship-id">${esc(b.name)} · ${esc(b.city)}</div>
            <div class="ship-sub">${esc(b.address)} · ${esc(b.phone)}</div>
          </div>
        </div>
        <span class="pill ACTIVE">ACTIVE</span>
      </div>`).join('') || '<div class="card muted">No active branches.</div>';
  });
}

function trackPubInp() {
  inspectById($('#pubSearch')?.value.trim());
}

// ---------- Auth View
function renderAuth() {
  $('#app').innerHTML = `
    ${topbarHtml()}
    <div style="max-width:480px;margin:18px auto">
      <div class="card">
        <div class="tabs">
          <button type="button" id="t1" class="on" onclick="authTab(1)">Sign In</button>
          <button type="button" id="t2" onclick="authTab(2)">Create Account</button>
        </div>
        <form id="lf" onsubmit="return doLogin(event)">
          <label>Role</label>
          <select id="loginRole" name="role">
            <option value="CUSTOMER">Customer</option>
            <option value="AGENT">Delivery Agent</option>
            <option value="ADMIN">Administrator</option>
          </select>
          <label style="margin-top:12px">Username</label>
          <input id="loginUser" name="username" required>
          <label style="margin-top:12px">Password</label>
          <input id="loginPass" name="password" type="password" required>
          <button class="btn accent" style="width:100%;margin-top:16px">Sign In</button>
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:12px">
            <button type="button" class="btn sm ghost" onclick="fillDemo('CUSTOMER','demo','demo123')">Demo Customer</button>
            <button type="button" class="btn sm ghost" onclick="fillDemo('AGENT','agent','agent123')">Demo Agent</button>
            <button type="button" class="btn sm ghost" onclick="fillDemo('ADMIN','admin','admin123')">Demo Admin</button>
          </div>
        </form>
        <form id="rf" class="hide" onsubmit="return doReg(event)">
          <div class="grid-2">
            <div><label>Full Name</label><input name="name" required></div>
            <div><label>Phone</label><input name="phone" required></div>
            <div><label>Email</label><input name="email" type="email" required></div>
            <div><label>Username</label><input name="username" required></div>
            <div style="grid-column:1/-1"><label>Address</label><input name="address" required></div>
            <div style="grid-column:1/-1"><label>Password</label><input name="password" type="password" required></div>
          </div>
          <button class="btn accent" style="width:100%;margin-top:16px">Create Customer Account</button>
        </form>
      </div>
    </div>`;
}

function authTab(n) {
  $('#t1').classList.toggle('on', n === 1);
  $('#t2').classList.toggle('on', n === 2);
  $('#lf').classList.toggle('hide', n !== 1);
  $('#rf').classList.toggle('hide', n !== 2);
}

function fillDemo(r, u, p) {
  $('#loginRole').value = r;
  $('#loginUser').value = u;
  $('#loginPass').value = p;
}

function doLogin(e) {
  e.preventDefault();
  run(async () => {
    me = await api('/login', fd(e));
    localStorage.setItem('swiftcourier_me', JSON.stringify(me));
    selectedParcel = null;
    go('home');
  });
  return false;
}

function doReg(e) {
  e.preventDefault();
  run(async () => {
    const r = await api('/register', fd(e));
    toast('Account created (' + r.id + ') – please sign in');
    authTab(1);
  });
  return false;
}

// ---------- Dedicated Full Tracking View (for Track dock tab)
function renderTrackView() {
  $('#app').innerHTML = `
    ${topbarHtml()}
    ${searchBarHtml('Enter any Tracking ID to track live...', 'trkPageInp', '', 'runTrackPage')}
    <div style="max-width:520px;margin:0 auto" id="trkStandalone">${darkSheetHtml(selectedParcel, false)}</div>`;
  $('#trkPageInp').onkeydown = (e) => e.key === 'Enter' && runTrackPage();
}

function runTrackPage() {
  const id = $('#trkPageInp')?.value.trim();
  if (!id) return toast('Enter a tracking ID');
  run(async () => {
    selectedParcel = await api('/track?id=' + encodeURIComponent(id));
    $('#trkStandalone').innerHTML = darkSheetHtml(selectedParcel, false);
  });
}

// ---------- Customer Views
function renderCustomerHome() {
  $('#app').innerHTML = `
    ${topbarHtml()}
    <div class="workspace">
      <div>
        ${searchBarHtml('Search your parcels or track ID...', 'custHomeSearch', 'filterCustHome', 'trackFromCustHome')}
        <div class="action-tiles">
          <button type="button" class="action-tile" onclick="go('book')">
            <strong>New<br>Delivery</strong>
            <small>Book Standard / Express</small>
            <div class="tile-art">${TRUCK_SVG}</div>
          </button>
          <button type="button" class="action-tile" onclick="openTrackPrompt()">
            <strong>Track<br>Package</strong>
            <small>Live route &amp; timeline</small>
            <div class="tile-art">${BOX_SVG(84, 84)}</div>
          </button>
        </div>

        <div class="sec-head">
          <h3>Current Shipment</h3>
          <button type="button" class="sec-link" onclick="go('shipments')">See All</button>
        </div>
        <div id="custSpot"><div class="card muted">Loading shipments...</div></div>

        <div class="sec-head">
          <h3>Recent Shipment</h3>
          <button type="button" class="sec-link" onclick="go('shipments')">See All</button>
        </div>
        <div id="custRecent"></div>
      </div>

      <div id="desktopTrackPanel" class="track-panel-desktop">${darkSheetHtml(selectedParcel, false)}</div>
    </div>`;

  $('#custHomeSearch').onkeydown = (e) => e.key === 'Enter' && trackFromCustHome();
  run(async () => {
    const list = await api('/my/parcels');
    cache.custParcels = list;
    const current = list.find((p) => !['DELIVERED', 'CANCELLED', 'RETURNED'].includes(p.status)) || list[0] || null;
    syncSelected(list, current);
    $('#custSpot').innerHTML = spotlightCardHtml(current);
    filterCustHome();
    refreshTrackingPanels();
  });
}

function filterCustHome() {
  const q = ($('#custHomeSearch')?.value || '').trim().toLowerCase();
  const list = cache.custParcels.filter((p) => !q || [p.id, p.receiverName, p.origin, p.destination].some((v) => String(v || '').toLowerCase().includes(q)));
  $('#custRecent').innerHTML = list.slice(0, 6).map(recentRowHtml).join('') || '<div class="card muted">No matching shipments.</div>';
}

function trackFromCustHome() {
  const v = $('#custHomeSearch')?.value.trim();
  if (v) inspectById(v);
  else openTrackPrompt();
}

function renderCustomerShipments() {
  $('#app').innerHTML = `
    ${topbarHtml()}
    <div class="workspace">
      <div>
        <div class="sec-head" style="margin-top:0">
          <h3>All My Shipments</h3>
          <button type="button" class="btn sm accent" onclick="go('book')">+ New Parcel</button>
        </div>
        <div class="toolbar">
          <input id="csSearch" class="inp" placeholder="Search ID, receiver, branch..." oninput="paintCustShipments()">
          <select id="csStatus" class="inp" onchange="paintCustShipments()">
            <option value="">All Statuses</option>
            ${['BOOKED', 'PICKED_UP', 'IN_TRANSIT', 'ARRIVED_AT_HUB', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED', 'RETURNED'].map((s) => `<option value="${s}">${nm(s)}</option>`).join('')}
          </select>
        </div>
        <div id="csList"><div class="card muted">Loading...</div></div>
      </div>
      <div id="desktopTrackPanel" class="track-panel-desktop">${darkSheetHtml(selectedParcel, false)}</div>
    </div>`;

  run(async () => {
    const list = await api('/my/parcels');
    cache.custParcels = list;
    syncSelected(list, list[0]);
    paintCustShipments();
    refreshTrackingPanels();
  });
}

function paintCustShipments() {
  const q = ($('#csSearch')?.value || '').trim().toLowerCase();
  const st = $('#csStatus')?.value || '';
  const filtered = cache.custParcels.filter((p) => (!st || p.status === st) && (!q || [p.id, p.receiverName, p.origin, p.destination].some((v) => String(v || '').toLowerCase().includes(q))));
  $('#csList').innerHTML = filtered.map((p) => {
    const canCancel = ['BOOKED', 'PICKED_UP'].includes(p.status);
    const canPay = p.payMethod === 'PREPAID' && p.payStatus === 'PENDING' && !['CANCELLED', 'RETURNED'].includes(p.status);
    return `
    <div class="card" style="padding:16px;margin-bottom:12px">
      <div class="row">
        <button type="button" class="link-id" onclick='selectParcelById("${esc(p.id)}")'>ID: ${esc(p.id)}</button>
        <span class="pill ${esc(p.status)}">${esc(nm(p.status))}</span>
      </div>
      <div class="muted" style="font-size:.83rem;margin-top:6px">
        <strong>${esc(p.origin)} → ${esc(p.destination)}</strong> · To ${esc(p.receiverName)} · ${p.weight} kg · <strong>${money(p.charge)}</strong>
        ${p.payMethod ? ` · ${esc(nm(p.payMethod))} <span class="pill ${esc(p.payStatus)}">${esc(p.payStatus)}</span>` : ''}
      </div>
      <div class="act">
        <button type="button" class="btn sm ghost" onclick='selectParcelById("${esc(p.id)}")'>Track</button>
        ${p.receipt ? `<button type="button" class="btn sm ghost" onclick="showReceipt('${esc(p.id)}')">Receipt</button>` : ''}
        ${canPay ? `<button type="button" class="btn sm green" onclick="payPrepaid('${esc(p.id)}')">Pay Now</button>` : ''}
        ${canCancel ? `<button type="button" class="btn sm red" onclick="cancelParcel('${esc(p.id)}')">Cancel</button>` : ''}
      </div>
    </div>`;
  }).join('') || '<div class="card muted">No matching parcels.</div>';
}

const cancelParcel = (id) => confirm('Cancel parcel ' + id + '?') && run(async () => {
  await api('/cancel', { id });
  toast('Parcel cancelled');
  selectedParcel = null;
  render();
});

const payPrepaid = (id) => run(async () => {
  await api('/pay/prepaid', { id });
  toast('Prepaid payment completed');
  render();
});

function renderCustomerBook() {
  $('#app').innerHTML = `
    ${topbarHtml()}
    <div class="workspace">
      <div class="card">
        <h3 style="margin:0 0 14px">New Delivery Booking</h3>
        <div id="bookFormWrap" class="muted">Loading branches...</div>
      </div>
      <div id="desktopTrackPanel" class="track-panel-desktop">${darkSheetHtml(selectedParcel, false)}</div>
    </div>`;

  run(async () => {
    const br = await api('/branches');
    if (!br.length) {
      $('#bookFormWrap').innerHTML = '<p class="muted">No active branches available right now.</p>';
      return;
    }
    const opts = br.map((b) => `<option value="${esc(b.id)}">${esc(b.name)} (${esc(b.city)})</option>`).join('');
    $('#bookFormWrap').innerHTML = `
      <form id="bookForm" onsubmit="return submitBook(event)">
        <div class="grid-2">
          <div><label>Receiver Name</label><input name="receiverName" required></div>
          <div><label>Receiver Phone</label><input name="receiverPhone" required></div>
          <div style="grid-column:1/-1"><label>Delivery Address</label><input name="receiverAddress" required></div>
          <div><label>Origin Branch</label><select name="origin">${opts}</select></div>
          <div><label>Destination Branch</label><select name="destination">${opts}</select></div>
          <div><label>Service Category</label><select name="category" onchange="updateBookQuote()"><option value="STANDARD">Standard</option><option value="EXPRESS">Express</option></select></div>
          <div><label>Weight (kg)</label><input name="weight" type="number" step="0.1" min="0.1" value="1.5" oninput="updateBookQuote()" required></div>
          <div><label>Zone (1–5)</label><select name="zone" onchange="updateBookQuote()">${[1, 2, 3, 4, 5].map((z) => `<option value="${z}">Zone ${z}</option>`).join('')}</select></div>
          <div><label>Payment</label><select name="payment"><option value="PREPAID">Prepaid (Instant Demo)</option><option value="COD">Cash on Delivery</option></select></div>
        </div>
        <div class="row" style="margin-top:18px;padding-top:14px;border-top:1px solid var(--bd)">
          <div><span class="muted">Total Cost:</span> <strong id="bookQuote" style="font-size:1.35rem;color:var(--accent)">৳0.00</strong></div>
          <button class="btn accent">Confirm Booking</button>
        </div>
      </form>`;
    if (br.length > 1) $('#bookForm select[name="destination"]').selectedIndex = 1;
    updateBookQuote();
  });
}

function updateBookQuote() {
  const f = $('#bookForm');
  if (!f) return;
  const d = Object.fromEntries(new FormData(f));
  if (!(parseFloat(d.weight) > 0)) return;
  run(async () => {
    const q = await api('/quote?category=' + encodeURIComponent(d.category) + '&weight=' + encodeURIComponent(d.weight) + '&zone=' + encodeURIComponent(d.zone));
    if ($('#bookQuote')) $('#bookQuote').textContent = money(q.charge);
  });
}

function submitBook(e) {
  e.preventDefault();
  run(async () => {
    const p = await api('/parcels', fd(e));
    selectedParcel = p;
    toast('Booked! ID: ' + p.id);
    go('home');
  });
  return false;
}

function renderCustomerProfile() {
  $('#app').innerHTML = `
    ${topbarHtml()}
    <div style="max-width:600px;margin:0 auto">
      <div class="card">
        <h3 style="margin:0 0 14px">My Profile</h3>
        <div id="profWrap" class="muted">Loading profile...</div>
      </div>
    </div>`;
  run(async () => {
    const u = await api('/me');
    $('#profWrap').innerHTML = `
      <form onsubmit="return saveProfile(event)">
        <div class="grid-2">
          <div><label>Full Name</label><input name="name" value="${esc(u.name)}" required></div>
          <div><label>Phone</label><input name="phone" value="${esc(u.phone)}" required></div>
          <div style="grid-column:1/-1"><label>Email</label><input name="email" type="email" value="${esc(u.email)}" required></div>
          <div style="grid-column:1/-1"><label>Default Delivery Address</label><input name="address" value="${esc(u.address)}" required></div>
        </div>
        <button class="btn accent" style="margin-top:16px">Save Profile</button>
      </form>`;
  });
}

function saveProfile(e) {
  e.preventDefault();
  run(async () => {
    const u = await api('/profile', fd(e));
    me = { ...me, ...u };
    localStorage.setItem('swiftcourier_me', JSON.stringify(me));
    toast('Profile updated');
    render();
  });
  return false;
}

// ---------- Delivery Agent Views
function renderAgentHome() {
  $('#app').innerHTML = `
    ${topbarHtml()}
    <div class="workspace">
      <div>
        ${searchBarHtml('Search assigned parcels...', 'agSearch', 'paintAgentHome', 'trackFromAg')}
        <div id="agStats" class="stats"></div>
        <div class="sec-head">
          <h3>Active Assignment Spotlight</h3>
          <button type="button" class="sec-link" onclick="go('shipments')">All Assigned</button>
        </div>
        <div id="agSpot"></div>
        <div class="sec-head"><h3>Assigned Parcels</h3></div>
        <div id="agList"></div>
      </div>
      <div id="desktopTrackPanel" class="track-panel-desktop">${darkSheetHtml(selectedParcel, false)}</div>
    </div>`;
  $('#agSearch').onkeydown = (e) => e.key === 'Enter' && trackFromAg();
  run(async () => {
    const list = await api('/agent/parcels');
    cache.agentParcels = list;
    const active = list.filter((p) => !['DELIVERED', 'CANCELLED', 'RETURNED'].includes(p.status));
    syncSelected(list, active[0] || list[0]);
    $('#agStats').innerHTML = [
      ['Assigned', list.length],
      ['Active', active.length],
      ['Delivered', list.filter((p) => p.status === 'DELIVERED').length],
      ['Returned', list.filter((p) => p.status === 'RETURNED').length]
    ].map(([k, v]) => `<div class="stat"><b>${v}</b><small>${k}</small></div>`).join('');
    $('#agSpot').innerHTML = spotlightCardHtml(active[0] || list[0] || null);
    paintAgentHome();
    refreshTrackingPanels();
  });
}

function trackFromAg() {
  const v = $('#agSearch')?.value.trim();
  if (v) inspectById(v);
  else openTrackPrompt();
}

function paintAgentHome() {
  const q = ($('#agSearch')?.value || '').trim().toLowerCase();
  const list = cache.agentParcels.filter((p) => !q || [p.id, p.receiverName, p.destination].some((v) => String(v || '').toLowerCase().includes(q)));
  $('#agList').innerHTML = list.map((p) => `
    <div class="card" style="padding:15px;margin-bottom:10px">
      <div class="row">
        <button type="button" class="link-id" onclick='selectParcelById("${esc(p.id)}")'>ID: ${esc(p.id)}</button>
        <span class="pill ${esc(p.status)}">${esc(nm(p.status))}</span>
      </div>
      <div class="muted" style="font-size:.82rem;margin-top:5px">${esc(p.origin)} → ${esc(p.destination)} · To ${esc(p.receiverName)} · ${money(p.charge)}</div>
      ${(NEXT[p.status] || []).length ? `
        <div class="act">
          <input id="c-${esc(p.id)}" placeholder="Scan note (optional)">
          ${NEXT[p.status].map((s) => `<button type="button" class="btn sm ${s === 'RETURNED' ? 'red' : 'accent'}" onclick="setAgentStatus('${esc(p.id)}','${s}')">→ ${esc(nm(s))}</button>`).join('')}
        </div>` : ''}
    </div>`).join('') || '<div class="card muted">No assigned parcels yet.</div>';
}

function renderAgentShipments() {
  renderAgentHome();
}

function renderAgentProfile() {
  $('#app').innerHTML = `
    ${topbarHtml()}
    <div style="max-width:520px;margin:0 auto">
      <div class="card">
        <h3 style="margin:0 0 12px">Agent Profile</h3>
        <div class="receipt-box">
          <div class="receipt-row"><span class="muted">Agent ID</span><strong>${esc(me.id)}</strong></div>
          <div class="receipt-row"><span class="muted">Name</span><strong>${esc(me.name)}</strong></div>
          <div class="receipt-row"><span class="muted">Username</span><span>@${esc(me.username)}</span></div>
          <div class="receipt-row"><span class="muted">Branch</span><strong>${esc(me.branchName || '-')}</strong></div>
          <div class="receipt-row"><span class="muted">Phone</span><span>${esc(me.phone || '-')}</span></div>
          <div class="receipt-row"><span class="muted">Email</span><span>${esc(me.email || '-')}</span></div>
        </div>
      </div>
    </div>`;
}

function setAgentStatus(id, status, customComment) {
  run(async () => {
    const inp = document.getElementById('c-' + id);
    const comment = (customComment !== undefined ? customComment : (inp ? inp.value : '')).trim();
    const res = await api('/agent/status', { id, status, comment });
    if (res.parcel) selectedParcel = res.parcel;
    toast('Updated to ' + nm(status));
    render();
  });
}

// ---------- Administrator Views
function renderAdminHome() {
  $('#app').innerHTML = `
    ${topbarHtml()}
    <div class="workspace">
      <div>
        ${searchBarHtml('Search parcel ID or receiver...', 'admHomeSearch', 'paintAdmRecent', 'trackFromAdmHome')}
        <div id="admHomeStats" class="stats"></div>

        <div class="action-tiles">
          <button type="button" class="action-tile" onclick="go('shipments')">
            <strong>Assign<br>Parcels</strong>
            <small>Dispatch active agents</small>
            <div class="tile-art">${TRUCK_SVG}</div>
          </button>
          <button type="button" class="action-tile" onclick="go('admin_reports')">
            <strong>View<br>Reports</strong>
            <small>Revenue &amp; analytics</small>
            <div class="tile-art">${BOX_SVG(84, 84)}</div>
          </button>
        </div>

        <div class="sec-head">
          <h3>Latest Shipments</h3>
          <button type="button" class="sec-link" onclick="go('shipments')">Manage All</button>
        </div>
        <div id="admHomeList"></div>
      </div>
      <div id="desktopTrackPanel" class="track-panel-desktop">${darkSheetHtml(selectedParcel, false)}</div>
    </div>`;

  $('#admHomeSearch').onkeydown = (e) => e.key === 'Enter' && trackFromAdmHome();
  run(async () => {
    const [sum, parcels] = await Promise.all([api('/admin/summary'), api('/admin/parcels')]);
    cache.adminParcels = parcels;
    syncSelected(parcels, parcels[0]);
    $('#admHomeStats').innerHTML = [
      ['Total Parcels', sum.total],
      ['Pending', sum.pending],
      ['Delivered', sum.delivered],
      ['Revenue', money(sum.revenue)]
    ].map(([k, v]) => `<div class="stat"><b>${v}</b><small>${k}</small></div>`).join('');
    paintAdmRecent();
    refreshTrackingPanels();
  });
}

function trackFromAdmHome() {
  const v = $('#admHomeSearch')?.value.trim();
  if (v) inspectById(v);
  else openTrackPrompt();
}

function paintAdmRecent() {
  const q = ($('#admHomeSearch')?.value || '').trim().toLowerCase();
  const list = cache.adminParcels.filter((p) => !q || [p.id, p.receiverName, p.senderName, p.origin, p.destination].some((v) => String(v || '').toLowerCase().includes(q)));
  $('#admHomeList').innerHTML = list.slice(0, 8).map(recentRowHtml).join('') || '<div class="card muted">No parcels yet.</div>';
}

function renderAdminParcels() {
  $('#app').innerHTML = `
    ${topbarHtml()}
    <div class="workspace">
      <div class="card">
        <div class="row" style="margin-bottom:12px">
          <h3 style="margin:0">All Parcels &amp; Agent Assignment</h3>
          <button type="button" class="btn sm ghost" onclick="go('admin_manage')">Manage Branches / Agents</button>
        </div>
        <div class="toolbar">
          <input id="apSearch" placeholder="Search ID, sender, receiver..." oninput="paintAdminParcelTable()">
          <select id="apStatus" onchange="paintAdminParcelTable()">
            <option value="">All Statuses</option>
            ${['BOOKED', 'PICKED_UP', 'IN_TRANSIT', 'ARRIVED_AT_HUB', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED', 'RETURNED'].map((s) => `<option value="${s}">${nm(s)}</option>`).join('')}
          </select>
        </div>
        <div class="ov">
          <table>
            <thead><tr><th>ID</th><th>Route</th><th>Charge</th><th>Status</th><th>Agent</th><th>Receipt</th></tr></thead>
            <tbody id="apBody"></tbody>
          </table>
        </div>
      </div>
      <div id="desktopTrackPanel" class="track-panel-desktop">${darkSheetHtml(selectedParcel, false)}</div>
    </div>`;

  run(async () => {
    const [parcels, agents] = await Promise.all([api('/admin/parcels'), api('/admin/agents')]);
    cache.adminParcels = parcels;
    cache.adminAgents = agents.filter((a) => a.active);
    syncSelected(parcels, parcels[0]);
    paintAdminParcelTable();
    refreshTrackingPanels();
  });
}

function paintAdminParcelTable() {
  const q = ($('#apSearch')?.value || '').trim().toLowerCase();
  const st = $('#apStatus')?.value || '';
  const list = cache.adminParcels.filter((p) => (!st || p.status === st) && (!q || [p.id, p.senderName, p.receiverName, p.origin, p.destination].some((v) => String(v || '').toLowerCase().includes(q))));
  $('#apBody').innerHTML = list.map((p) => {
    const term = ['DELIVERED', 'CANCELLED', 'RETURNED'].includes(p.status);
    return `
    <tr>
      <td><button type="button" class="link-id" onclick='selectParcelById("${esc(p.id)}")'>${esc(p.id)}</button><div class="muted" style="font-size:.74rem">${esc(p.receiverName)}</div></td>
      <td>${esc(p.origin)} → ${esc(p.destination)}</td>
      <td><strong>${money(p.charge)}</strong><div class="muted" style="font-size:.73rem">${p.payMethod ? esc(nm(p.payMethod)) + ' · ' + esc(p.payStatus) : ''}</div></td>
      <td><span class="pill ${esc(p.status)}">${esc(nm(p.status))}</span></td>
      <td>${term ? esc(p.agent || '-') : `<select onchange="assignParcel('${esc(p.id)}', this.value)"><option value="">${esc(p.agent || 'Assign…')}</option>${cache.adminAgents.map((a) => `<option value="${esc(a.id)}" ${p.agentId === a.id ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select>`}</td>
      <td>${p.receipt ? `<button type="button" class="btn sm ghost" onclick="showReceipt('${esc(p.id)}')">View</button>` : '-'}</td>
    </tr>`;
  }).join('') || '<tr><td colspan="6" class="muted">No matching parcels.</td></tr>';
}

const assignParcel = (id, agentId) => agentId && run(async () => {
  await api('/admin/assign', { id, agentId });
  toast('Agent assigned');
  renderAdminParcels();
});

function renderAdminManage() {
  $('#app').innerHTML = `
    ${topbarHtml()}
    <div class="tabs">
      <button type="button" class="${adminSubTab === 'branches' ? 'on' : ''}" onclick="adminSubTab='branches';renderAdminManage()">Branches</button>
      <button type="button" class="${adminSubTab === 'agents' ? 'on' : ''}" onclick="adminSubTab='agents';renderAdminManage()">Delivery Agents</button>
      <button type="button" class="${adminSubTab === 'payments' ? 'on' : ''}" onclick="adminSubTab='payments';renderAdminManage()">Payments &amp; Receipts</button>
      <button type="button" class="${adminSubTab === 'customers' ? 'on' : ''}" onclick="adminSubTab='customers';renderAdminManage()">Customers</button>
    </div>
    <div id="admManagePane"><div class="card muted">Loading...</div></div>`;

  if (adminSubTab === 'branches') loadManageBranches();
  else if (adminSubTab === 'agents') loadManageAgents();
  else if (adminSubTab === 'payments') loadManagePayments();
  else loadManageCustomers();
}

function loadManageBranches() {
  run(async () => {
    const br = await api('/admin/branches');
    $('#admManagePane').innerHTML = `
      <div class="grid-2">
        <div class="card ov">
          <h3 style="margin:0 0 12px">Branches (${br.length})</h3>
          <table>
            <thead><tr><th>ID</th><th>Name</th><th>City</th><th>Status</th><th>Action</th></tr></thead>
            <tbody>
              ${br.map((b) => `<tr><td><strong>${esc(b.id)}</strong></td><td>${esc(b.name)}</td><td>${esc(b.city)}</td><td><span class="pill ${b.active ? 'ACTIVE' : 'INACTIVE'}">${b.active ? 'ACTIVE' : 'INACTIVE'}</span></td><td><button type="button" class="btn sm ${b.active ? 'red' : 'green'}" onclick="toggleBranch('${esc(b.id)}',${!b.active})">${b.active ? 'Deactivate' : 'Activate'}</button></td></tr>`).join('')}
            </tbody>
          </table>
        </div>
        <div class="card">
          <h3 style="margin:0 0 12px">Add Branch</h3>
          <form onsubmit="return admCreate(event, '/admin/branch')">
            <div class="grid-2">
              <div><label>Name</label><input name="name" required></div>
              <div><label>City</label><input name="city" required></div>
              <div><label>Address</label><input name="address" required></div>
              <div><label>Phone</label><input name="phone" required></div>
            </div>
            <button class="btn accent" style="margin-top:14px">Register Branch</button>
          </form>
        </div>
      </div>`;
  });
}

const toggleBranch = (id, active) => run(async () => {
  await api('/admin/branch/status', { id, active: String(active) });
  toast('Branch updated');
  loadManageBranches();
});

function loadManageAgents() {
  run(async () => {
    const [ag, br] = await Promise.all([api('/admin/agents'), api('/admin/branches')]);
    const actBr = br.filter((b) => b.active);
    $('#admManagePane').innerHTML = `
      <div class="grid-2">
        <div class="card ov">
          <h3 style="margin:0 0 12px">Delivery Agents (${ag.length})</h3>
          <table>
            <thead><tr><th>Name</th><th>Branch</th><th>Assigned</th><th>Status</th><th></th></tr></thead>
            <tbody>
              ${ag.map((a) => `<tr><td><strong>${esc(a.name)}</strong><div class="muted" style="font-size:.75rem">@${esc(a.username)}</div></td><td>${esc(a.branch)}</td><td>${a.assigned}</td><td><span class="pill ${a.active ? 'ACTIVE' : 'INACTIVE'}">${a.active ? 'ACTIVE' : 'INACTIVE'}</span></td><td>${a.active ? `<button type="button" class="btn sm red" onclick="rmAgent('${esc(a.id)}')">Deactivate</button>` : '-'}</td></tr>`).join('')}
            </tbody>
          </table>
        </div>
        <div class="card">
          <h3 style="margin:0 0 12px">Register Agent</h3>
          ${actBr.length ? `
          <form onsubmit="return admCreate(event, '/admin/agent')">
            <div class="grid-2">
              <div><label>Name</label><input name="name" required></div>
              <div><label>Phone</label><input name="phone" required></div>
              <div><label>Email</label><input name="email" type="email" required></div>
              <div><label>Branch</label><select name="branchId">${actBr.map((b) => `<option value="${esc(b.id)}">${esc(b.name)}</option>`).join('')}</select></div>
              <div><label>Username</label><input name="username" required></div>
              <div><label>Password</label><input name="password" type="password" required></div>
            </div>
            <button class="btn accent" style="margin-top:14px">Add Agent</button>
          </form>` : '<p class="muted">Activate a branch first.</p>'}
        </div>
      </div>`;
  });
}

const rmAgent = (id) => confirm('Deactivate this agent?') && run(async () => {
  await api('/admin/agent/remove', { id });
  toast('Agent deactivated');
  loadManageAgents();
});

function loadManagePayments() {
  run(async () => {
    const list = await api('/admin/payments');
    $('#admManagePane').innerHTML = `
      <div class="card ov">
        <h3 style="margin:0 0 12px">Payments &amp; Receipts (${list.length})</h3>
        <table>
          <thead><tr><th>Receipt #</th><th>Tracking ID</th><th>Customer</th><th>Method</th><th>Amount</th><th>Status</th><th></th></tr></thead>
          <tbody>
            ${list.map((p) => `<tr><td><strong>${esc(p.receiptNumber)}</strong></td><td><button type="button" class="link-id" onclick="inspectById('${esc(p.trackingId)}')">${esc(p.trackingId)}</button></td><td>${esc(p.customerName)}</td><td>${esc(nm(p.method))}</td><td><strong>${money(p.amount)}</strong></td><td><span class="pill ${esc(p.status)}">${esc(p.status)}</span></td><td><button type="button" class="btn sm ghost" onclick="showReceipt('${esc(p.trackingId)}')">Receipt</button></td></tr>`).join('') || '<tr><td colspan="7" class="muted">No payments yet.</td></tr>'}
          </tbody>
        </table>
      </div>`;
  });
}

function loadManageCustomers() {
  run(async () => {
    const list = await api('/admin/customers');
    $('#admManagePane').innerHTML = `
      <div class="card ov">
        <h3 style="margin:0 0 12px">Registered Customers (${list.length})</h3>
        <table>
          <thead><tr><th>ID</th><th>Name</th><th>Username</th><th>Phone</th><th>Address</th><th>Parcels</th></tr></thead>
          <tbody>
            ${list.map((c) => `<tr><td><strong>${esc(c.id)}</strong></td><td>${esc(c.name)}</td><td>@${esc(c.username)}</td><td>${esc(c.phone)}</td><td>${esc(c.address)}</td><td><strong>${c.parcels}</strong></td></tr>`).join('')}
          </tbody>
        </table>
      </div>`;
  });
}

function admCreate(e, path) {
  e.preventDefault();
  run(async () => {
    await api(path, fd(e));
    toast('Saved');
    renderAdminManage();
  });
  return false;
}

function renderAdminReports() {
  $('#app').innerHTML = `
    ${topbarHtml()}
    <div id="repPane"><div class="card muted">Loading analytics...</div></div>`;
  run(async () => {
    const r = await api('/admin/reports');
    const sum = r.summary;
    const total = Math.max(1, sum.total || 0);
    const bar = (label, count, max) => `
      <div class="bar-row">
        <div class="bar-head"><span>${esc(label)}</span><strong>${count}</strong></div>
        <div class="bar-track"><div class="bar-fill" style="width:${Math.min(100, Math.round((count / Math.max(1, max)) * 100))}%"></div></div>
      </div>`;

    $('#repPane').innerHTML = `
      <div class="stats">
        <div class="stat"><b>${sum.total}</b><small>Total Parcels</small></div>
        <div class="stat"><b>${sum.pending}</b><small>Active</small></div>
        <div class="stat"><b>${sum.delivered}</b><small>Delivered</small></div>
        <div class="stat"><b>${sum.cancelled}</b><small>Cancelled</small></div>
        <div class="stat"><b>${money(sum.revenue)}</b><small>Total Revenue</small></div>
      </div>
      <div class="grid-3">
        <div class="card">
          <h3 style="margin:0 0 12px">Revenue Split</h3>
          <div class="receipt-box" style="margin:0">
            <div class="receipt-row"><span class="muted">Prepaid</span><strong>${money(sum.prepaidRevenue)}</strong></div>
            <div class="receipt-row"><span class="muted">COD</span><strong>${money(sum.codRevenue)}</strong></div>
            <div class="receipt-row"><span class="muted">Total</span><strong style="color:var(--accent)">${money(sum.revenue)}</strong></div>
          </div>
        </div>
        <div class="card">
          <h3 style="margin:0 0 12px">Category &amp; Zones</h3>
          ${bar('Standard', r.byCategory.STANDARD || 0, total)}
          ${bar('Express', r.byCategory.EXPRESS || 0, total)}
          <div style="margin-top:12px">
            ${[1, 2, 3, 4, 5].map((z) => bar('Zone ' + z, r.byZone[String(z)] || 0, total)).join('')}
          </div>
        </div>
        <div class="card">
          <h3 style="margin:0 0 12px">Status Breakdown</h3>
          ${Object.entries(r.byStatus || {}).map(([st, cnt]) => bar(nm(st), cnt, total)).join('')}
        </div>
      </div>
      <div class="card ov">
        <h3 style="margin:0 0 12px">Agent Performance</h3>
        <table>
          <thead><tr><th>ID</th><th>Name</th><th>Branch</th><th>Assigned</th><th>Delivered</th><th>Cancelled</th><th>Returned</th></tr></thead>
          <tbody>
            ${(r.agentPerformance || []).map((a) => `<tr><td><strong>${esc(a.id)}</strong></td><td>${esc(a.name)}</td><td>${esc(a.branch)}</td><td>${a.assigned}</td><td><strong style="color:var(--ok)">${a.delivered}</strong></td><td>${a.cancelled}</td><td>${a.returned}</td></tr>`).join('')}
          </tbody>
        </table>
      </div>`;
  });
}

// ---------- Boot
(async function boot() {
  if (me && me.token) {
    try {
      const fresh = await api('/me');
      me = { ...fresh, token: me.token };
      localStorage.setItem('swiftcourier_me', JSON.stringify(me));
    } catch (_) {
      me = null;
      localStorage.removeItem('swiftcourier_me');
    }
  }
  render();
})();
