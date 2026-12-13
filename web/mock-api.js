/*
 * SwiftCourier – in-browser backend (for Vercel / any static host)
 *
 * The original backend (src/web/WebServer.java) is a long-running Java process.
 * Vercel only hosts static files + serverless functions, so that process can't run there
 * and every /api/* call would fail with 404.
 *
 * This file is a faithful JavaScript port of the Java service layer (ParcelService,
 * DeliveryService, PaymentService, ReportManager, ...) that answers the same /api/*
 * routes inside the browser. Data is stored in localStorage (per browser).
 *
 * It switches itself on only when no real backend answers /api/branches, so running
 * ./run-web.sh (Java) locally still uses the Java server.
 */
(function () {
  'use strict';

  const realFetch = window.fetch.bind(window);
  const DB_KEY = 'swiftcourier_db_v1';

  // ------------------------------------------------------------------ errors
  class HttpError extends Error {
    constructor(status, message) {
      super(message);
      this.status = status;
    }
  }
  const fail = (msg) => new HttpError(400, msg);          // RecordNotFound / Invalid* / IllegalArgument
  const unauthorized = (msg) => new HttpError(401, msg);  // SecurityException
  const badNumber = () => fail('Please enter valid numeric values.');

  // ------------------------------------------------------------------ constants / helpers
  const ADMIN = { id: 'ADMIN-001', name: 'System Administrator', username: 'admin', password: 'admin123' };
  const STATUSES = ['BOOKED', 'PICKED_UP', 'IN_TRANSIT', 'ARRIVED_AT_HUB', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED', 'RETURNED'];
  const TRANSITIONS = {
    BOOKED: ['PICKED_UP', 'CANCELLED'],
    PICKED_UP: ['IN_TRANSIT', 'CANCELLED'],
    IN_TRANSIT: ['ARRIVED_AT_HUB', 'RETURNED'],
    ARRIVED_AT_HUB: ['OUT_FOR_DELIVERY', 'IN_TRANSIT'],
    OUT_FOR_DELIVERY: ['DELIVERED', 'RETURNED']
  };

  const pad = (n, w) => String(n).padStart(w, '0');
  const ieq = (a, b) => String(a == null ? '' : a).toLowerCase() === String(b == null ? '' : b).toLowerCase();

  function nowIso() {
    const d = new Date();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1, 2) + '-' + pad(d.getDate(), 2) + 'T' +
      pad(d.getHours(), 2) + ':' + pad(d.getMinutes(), 2) + ':' + pad(d.getSeconds(), 2);
  }

  function parseDouble(s) {
    const t = String(s).trim();
    if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(t)) throw badNumber();
    return Number(t);
  }

  function parseIntStrict(s) {
    const t = String(s).trim();
    if (!/^[+-]?\d+$/.test(t)) throw badNumber();
    return Number(t);
  }

  function req(f, key) {
    const v = f[key];
    if (v == null || String(v).trim() === '') throw fail('Missing field: ' + key);
    return String(v).trim();
  }

  function validateStoredText(value, field) {
    if (value == null || String(value).trim() === '') throw fail(field + ' is required.');
    if (/[|\r\n]/.test(value)) throw fail(field + ' cannot contain | or line breaks.');
    return String(value).trim();
  }

  // ------------------------------------------------------------------ database
  let db = null;

  function persist() {
    try { localStorage.setItem(DB_KEY, JSON.stringify(db)); } catch (_) { /* private mode: stay in memory */ }
  }

  function loadDb() {
    if (db) return db;
    try {
      const raw = localStorage.getItem(DB_KEY);
      if (raw) db = JSON.parse(raw);
    } catch (_) { db = null; }
    if (!db || !Array.isArray(db.users) || !Array.isArray(db.branches) ||
        !Array.isArray(db.parcels) || !Array.isArray(db.payments) ||
        !db.sessions || typeof db.sessions !== 'object') {
      db = { counter: 1, users: [], branches: [], parcels: [], payments: [], sessions: {} };
      seed();
      persist();
    }
    return db;
  }

  function seed() {
    registerBranch('Main Office', 'Motijheel C/A', 'Dhaka', '01700000000');
    registerBranch('Port Hub', 'Agrabad C/A', 'Chattogram', '01800000000');
    registerBranch('North Hub', 'Zindabazar', 'Sylhet', '01600000000');
    registerAgent('Rahim Uddin', '01711000001', 'rahim@courier.test', 'agent', 'agent123', db.branches[0].id);
    registerCustomer('Demo Customer', '01911000001', 'demo@courier.test', 'demo', 'demo123', 'Dhanmondi, Dhaka');
  }

  // ------------------------------------------------------------------ id generation (single shared counter, like IDGenerator)
  const nextCounter = () => db.counter++;
  const newUserId = (role) => role.charAt(0).toUpperCase() + '-' + pad(nextCounter(), 4);
  const newBranchId = () => 'BR-' + pad(nextCounter(), 3);
  const newPaymentId = () => 'PAY-' + pad(nextCounter(), 5);
  const newTrackingId = () => {
    const d = new Date();
    return 'TRK-' + d.getFullYear() + pad(d.getMonth() + 1, 2) + pad(d.getDate(), 2) + '-' + pad(nextCounter(), 4);
  };

  // ------------------------------------------------------------------ finders (managers)
  const findUserById = (id) => db.users.find((u) => ieq(u.id, id)) || null;
  const findCustomerByUsername = (n) => db.users.find((u) => u.role === 'CUSTOMER' && u.username === n) || null;
  const findAgentById = (id) => db.users.find((u) => u.role === 'AGENT' && ieq(u.id, id)) || null;
  const findAgentByUsername = (n) => db.users.find((u) => u.role === 'AGENT' && ieq(u.username, n)) || null;
  const customers = () => db.users.filter((u) => u.role === 'CUSTOMER');
  const agents = () => db.users.filter((u) => u.role === 'AGENT');
  const findBranch = (id) => db.branches.find((b) => ieq(b.id, id)) || null;
  const findParcel = (id) => db.parcels.find((p) => ieq(p.trackingId, id)) || null;
  const customerParcels = (id) => db.parcels.filter((p) => p.senderId === id);
  const agentParcels = (id) => db.parcels.filter((p) => ieq(p.agentId, id));
  const countByStatus = (st) => db.parcels.filter((p) => p.status === st).length;
  const findPayment = (trackingId) => {
    const pay = db.payments.find((x) => ieq(x.trackingId, trackingId));
    if (!pay) throw fail('Payment not found.');
    return pay;
  };

  // ------------------------------------------------------------------ pricing (StandardParcel / ExpressParcel)
  function charge(category, weight, zone) {
    return category === 'EXPRESS'
      ? 150.0 + weight * 35.0 + zone * 30.0
      : 80.0 + weight * 25.0 + zone * 20.0;
  }
  const parcelCharge = (p) => charge(p.category, p.weight, p.zone);

  // ------------------------------------------------------------------ UserService
  function registerCustomer(name, phone, email, username, password, address) {
    name = validateStoredText(name, 'Name');
    phone = validateStoredText(phone, 'Phone');
    email = validateStoredText(email, 'Email');
    username = validateStoredText(username, 'Username');
    password = validateStoredText(password, 'Password');
    address = validateStoredText(address, 'Address');
    if (findCustomerByUsername(username)) throw fail('Username already exists.');
    const c = { id: newUserId('CUSTOMER'), role: 'CUSTOMER', name, phone, email, username, password, address, active: true };
    db.users.push(c);
    return c;
  }

  function registerAgent(name, phone, email, username, password, branchId) {
    name = validateStoredText(name, 'Name');
    phone = validateStoredText(phone, 'Phone');
    email = validateStoredText(email, 'Email');
    username = validateStoredText(username, 'Username');
    password = validateStoredText(password, 'Password');
    branchId = validateStoredText(branchId, 'Branch ID');
    if (findAgentByUsername(username)) throw fail('Agent username already exists.');
    const a = { id: newUserId('AGENT'), role: 'AGENT', name, phone, email, username, password, branchId, active: true };
    db.users.push(a);
    return a;
  }

  // ------------------------------------------------------------------ BranchService
  function registerBranch(name, address, city, phone) {
    name = validateStoredText(name, 'Branch name');
    address = validateStoredText(address, 'Branch address');
    city = validateStoredText(city, 'Branch city');
    phone = validateStoredText(phone, 'Branch phone');
    const id = newBranchId();
    if (db.branches.some((b) => ieq(b.name, name) && ieq(b.city, city))) {
      throw fail('A branch with this name and city already exists.');
    }
    const b = { id, name, address, city, phone, active: true };
    db.branches.push(b);
    return b;
  }

  function getBranchById(id) {
    const b = findBranch(id);
    if (!b) throw fail('Branch not found.');
    return b;
  }

  // ------------------------------------------------------------------ ParcelService
  function addTracking(p, oldStatus, newStatus, branchId, agentId, comment) {
    p.history.push({
      oldStatus: oldStatus,
      newStatus: newStatus,
      dateTime: nowIso(),
      branchId: branchId,
      agentId: agentId || '',
      comment: comment || ''
    });
  }

  function createParcel(senderId, receiverName, receiverPhone, receiverAddress, weight, zone, originId, destId, category) {
    senderId = validateStoredText(senderId, 'Sender ID');
    receiverName = validateStoredText(receiverName, 'Receiver name');
    receiverPhone = validateStoredText(receiverPhone, 'Receiver phone');
    receiverAddress = validateStoredText(receiverAddress, 'Receiver address');
    originId = validateStoredText(originId, 'Origin branch ID');
    destId = validateStoredText(destId, 'Destination branch ID');
    const sender = findUserById(senderId);
    if (!sender || sender.role !== 'CUSTOMER' || !sender.active) {
      throw fail('An active customer account is required to book a parcel.');
    }
    if (!Number.isFinite(weight) || weight <= 0) throw fail('Weight must be a finite number greater than zero.');
    if (zone < 1 || zone > 5) throw fail('Zone must be from 1 to 5.');
    const origin = findBranch(originId);
    const dest = findBranch(destId);
    if (!origin || !origin.active) throw fail('Active origin branch not found.');
    if (!dest || !dest.active) throw fail('Active destination branch not found.');
    if (!Number.isFinite(charge(category, weight, zone)) || charge(category, weight, zone) <= 0) {
      throw fail('Parcel charge is outside the supported range.');
    }
    const trackingId = newTrackingId();
    const p = {
      trackingId, category, senderId, receiverName, receiverPhone, receiverAddress,
      weight, zone,
      originBranchId: originId, destinationBranchId: destId, currentBranchId: originId,
      agentId: '', status: 'BOOKED', createdDate: nowIso(), history: []
    };
    addTracking(p, null, 'BOOKED', originId, '', 'Parcel booked');
    db.parcels.push(p);
    return p;
  }

  function getParcel(id) {
    const p = findParcel(id);
    if (!p) throw fail('Parcel not found.');
    return p;
  }

  function cancelParcel(id, customerId) {
    const p = getParcel(id);
    if (!customerId || p.senderId !== customerId) throw fail('Parcel not found for your account.');
    const old = p.status;
    if (old !== 'BOOKED' && old !== 'PICKED_UP') {
      throw fail('Parcel cannot be cancelled after it leaves the eligible stage.');
    }
    p.status = 'CANCELLED';
    addTracking(p, old, 'CANCELLED', p.currentBranchId, p.agentId, 'Parcel cancelled');
  }

  // ------------------------------------------------------------------ PaymentService
  function createPayment(trackingId, method) {
    const p = findParcel(trackingId);
    if (!p) throw fail('Parcel not found.');
    if (p.status !== 'BOOKED' || !(parcelCharge(p) > 0)) {
      throw fail('A valid payment can only be created for a newly booked parcel.');
    }
    if (db.payments.some((x) => ieq(x.trackingId, trackingId))) throw fail('A payment already exists for this parcel.');
    let methodName;
    const m = String(method || '').toUpperCase();
    if (m === 'PREPAID') methodName = 'PREPAID';
    else if (m === 'COD' || m === 'CASH_ON_DELIVERY') methodName = 'CASH_ON_DELIVERY';
    else throw fail('Method must be PREPAID or COD.');
    const paymentId = newPaymentId();
    const pay = {
      paymentId, trackingId, method: methodName, amount: parcelCharge(p),
      status: 'PENDING', paymentDate: nowIso(), receiptNumber: 'RCPT-' + paymentId
    };
    db.payments.push(pay);
    return pay;
  }

  function processPrepaid(trackingId) {
    const pay = findPayment(trackingId);
    if (pay.method !== 'PREPAID') throw fail('This is not a prepaid payment.');
    if (pay.status !== 'PENDING') throw fail('Prepaid payment is not pending.');
    pay.status = 'PAID';
    pay.paymentDate = nowIso();
  }

  function processCOD(trackingId) {
    const pay = findPayment(trackingId);
    const p = findParcel(trackingId);
    if (pay.method !== 'CASH_ON_DELIVERY' || pay.status !== 'PENDING' || !p || p.status !== 'DELIVERED') {
      throw fail('Cash on Delivery can only be collected for a delivered parcel.');
    }
    pay.status = 'PAID';
    pay.paymentDate = nowIso();
  }

  function validateForDelivery(trackingId) {
    const pay = findPayment(trackingId);
    if (pay.method === 'PREPAID' && pay.status === 'PAID') return;
    if (pay.method === 'CASH_ON_DELIVERY' && pay.status === 'PENDING') return;
    throw fail('Payment must be valid before the parcel can be delivered.');
  }

  function validateCanCancel(trackingId) {
    const pay = findPayment(trackingId);
    if (pay.status !== 'PENDING' && !(pay.status === 'PAID' && pay.method === 'PREPAID')) {
      throw fail('This payment cannot be cancelled.');
    }
  }

  function cancelPayment(trackingId) {
    validateCanCancel(trackingId);
    const pay = findPayment(trackingId);
    const p = findParcel(trackingId);
    if (!p || p.status !== 'CANCELLED') throw fail('The parcel must be cancelled before its payment is reversed.');
    if (pay.status === 'PENDING') pay.status = 'FAILED';
    else if (pay.status === 'PAID' && pay.method === 'PREPAID') pay.status = 'REFUNDED';
    else throw fail('This payment cannot be cancelled.');
    pay.paymentDate = nowIso();
  }

  // ------------------------------------------------------------------ TrackingService / DeliveryService
  const isValidTransition = (from, to) => (TRANSITIONS[from] || []).indexOf(to) >= 0;

  function trackingUpdateStatus(trackingId, newStatus, agentId, branchId, comment) {
    if (comment) comment = validateStoredText(comment, 'Tracking comment');
    const p = findParcel(trackingId);
    if (!p) throw fail('Parcel not found.');
    const old = p.status;
    if (!isValidTransition(old, newStatus)) throw fail('Invalid transition from ' + old + ' to ' + newStatus + '.');
    p.status = newStatus;
    p.agentId = agentId || '';
    if (branchId && String(branchId).trim()) p.currentBranchId = branchId;
    addTracking(p, old, newStatus, p.currentBranchId, agentId, comment);
  }

  function assignParcel(trackingId, agentId) {
    const p = findParcel(trackingId);
    if (!p) throw fail('Parcel not found.');
    const a = findAgentById(agentId);
    if (!a || !a.active) throw fail('Active delivery agent not found.');
    if (!a.branchId) throw fail('Agent is not assigned to a branch.');
    const b = findBranch(a.branchId);
    if (!b || !b.active) throw fail("Agent's branch is not active.");
    if (p.status === 'DELIVERED' || p.status === 'CANCELLED' || p.status === 'RETURNED') {
      throw fail('A completed parcel cannot be assigned.');
    }
    p.agentId = agentId;
  }

  function deliveryUpdateStatus(trackingId, newStatus, agentId, branchId, comment) {
    const p = findParcel(trackingId);
    if (!p) throw fail('Parcel not found.');
    const a = findAgentById(agentId);
    if (!a || !a.active || !ieq(p.agentId, agentId)) throw fail('This parcel is not assigned to an active agent.');
    if (!branchId || !a.branchId || !ieq(a.branchId, branchId)) {
      throw fail("Status updates must use the agent's assigned branch.");
    }
    const b = findBranch(a.branchId);
    if (!b || !b.active) throw fail("Agent's branch is not active.");
    if (newStatus === 'DELIVERED') {
      if (!isValidTransition(p.status, newStatus)) {
        throw fail('Invalid transition from ' + p.status + ' to ' + newStatus + '.');
      }
      validateForDelivery(trackingId);
    }
    trackingUpdateStatus(trackingId, newStatus, agentId, branchId, comment);
    if (newStatus === 'DELIVERED') {
      const pay = findPayment(trackingId);
      if (pay.method === 'CASH_ON_DELIVERY') processCOD(trackingId);
    }
  }

  // ------------------------------------------------------------------ reports (ReportManager)
  const totalRevenue = () => db.payments.filter((x) => x.status === 'PAID').reduce((s, x) => s + x.amount, 0);
  const revenueByMethod = (m) => db.payments.filter((x) => x.status === 'PAID' && ieq(x.method, m)).reduce((s, x) => s + x.amount, 0);

  // ------------------------------------------------------------------ mapping (model -> JSON)
  function branchName(id) {
    const b = id ? findBranch(id) : null;
    return b ? b.name + ' (' + b.city + ')' : '-';
  }

  function profileMap(s) {
    if (s.role === 'ADMIN') {
      return { role: 'ADMIN', id: ADMIN.id, name: ADMIN.name, username: ADMIN.username };
    }
    if (s.role === 'AGENT') {
      const a = findAgentById(s.userId);
      if (!a) throw fail('Agent not found.');
      return {
        role: 'AGENT', id: a.id, name: a.name, phone: a.phone, email: a.email, username: a.username,
        branchId: a.branchId, branchName: branchName(a.branchId), active: a.active
      };
    }
    const c = requireActiveCustomer(s.userId);
    return {
      role: 'CUSTOMER', id: c.id, name: c.name, phone: c.phone, email: c.email, username: c.username,
      address: c.address, active: c.active
    };
  }

  function requireActiveCustomer(userId) {
    const u = findUserById(userId);
    if (!u || u.role !== 'CUSTOMER' || !u.active) throw fail('Active customer account not found.');
    return u;
  }

  function parcelMap(p, includePrivate) {
    const agent = p.agentId ? findAgentById(p.agentId) : null;
    const m = {
      id: p.trackingId,
      category: p.category,
      status: p.status,
      weight: p.weight,
      zone: p.zone,
      charge: parcelCharge(p),
      origin: branchName(p.originBranchId),
      destination: branchName(p.destinationBranchId),
      current: branchName(p.currentBranchId),
      agent: agent ? agent.name : null,
      created: p.createdDate,
      history: p.history.map((r) => ({
        oldStatus: r.oldStatus,
        status: r.newStatus,
        time: r.dateTime,
        branch: branchName(r.branchId),
        comment: r.comment
      })),
      restricted: !includePrivate
    };
    if (includePrivate) {
      const sender = findUserById(p.senderId);
      const pay = db.payments.find((x) => ieq(x.trackingId, p.trackingId)) || null;
      m.senderId = p.senderId;
      m.senderName = sender ? sender.name : '-';
      m.receiverName = p.receiverName;
      m.receiverPhone = p.receiverPhone;
      m.receiverAddress = p.receiverAddress;
      m.agentId = p.agentId;
      m.payMethod = pay ? pay.method : null;
      m.payStatus = pay ? pay.status : null;
      m.receipt = pay ? pay.receiptNumber : null;
      m.paymentDate = pay ? pay.paymentDate : null;
    }
    return m;
  }

  const parcelMaps = (list, includePrivate) => list.slice().reverse().map((p) => parcelMap(p, includePrivate));

  function receiptMap(p, pay) {
    const sender = findUserById(p.senderId);
    return {
      receiptNumber: pay.receiptNumber,
      paymentId: pay.paymentId,
      trackingId: p.trackingId,
      method: pay.method,
      amount: pay.amount,
      status: pay.status,
      paymentDate: pay.paymentDate,
      parcelStatus: p.status,
      category: p.category,
      weight: p.weight,
      zone: p.zone,
      origin: branchName(p.originBranchId),
      destination: branchName(p.destinationBranchId),
      senderName: sender ? sender.name : '-',
      receiverName: p.receiverName,
      receiverPhone: p.receiverPhone,
      receiverAddress: p.receiverAddress
    };
  }

  function adminSummary() {
    const pending = db.parcels.filter((p) => p.status !== 'DELIVERED' && p.status !== 'CANCELLED' && p.status !== 'RETURNED').length;
    return {
      total: db.parcels.length,
      delivered: countByStatus('DELIVERED'),
      pending: pending,
      cancelled: countByStatus('CANCELLED'),
      returned: countByStatus('RETURNED'),
      revenue: totalRevenue(),
      prepaidRevenue: revenueByMethod('PREPAID'),
      codRevenue: revenueByMethod('CASH_ON_DELIVERY'),
      activeBranches: db.branches.filter((b) => b.active).length,
      totalBranches: db.branches.length,
      activeAgents: agents().filter((a) => a.active).length,
      totalAgents: agents().length,
      totalCustomers: customers().length
    };
  }

  function adminReports() {
    const byStatus = {};
    STATUSES.forEach((st) => { byStatus[st] = countByStatus(st); });
    const byZone = {};
    for (let z = 1; z <= 5; z++) byZone[String(z)] = db.parcels.filter((p) => p.zone === z).length;
    const perf = agents().map((a) => {
      let delivered = 0, cancelled = 0, returned = 0;
      db.parcels.forEach((p) => p.history.forEach((r) => {
        if (!ieq(a.id, r.agentId)) return;
        if (r.newStatus === 'DELIVERED') delivered++;
        else if (r.newStatus === 'CANCELLED') cancelled++;
        else if (r.newStatus === 'RETURNED') returned++;
      }));
      return {
        id: a.id, name: a.name, branch: branchName(a.branchId), active: a.active,
        assigned: agentParcels(a.id).length, delivered, cancelled, returned
      };
    });
    return {
      summary: adminSummary(),
      byCategory: {
        STANDARD: db.parcels.filter((p) => p.category === 'STANDARD').length,
        EXPRESS: db.parcels.filter((p) => p.category === 'EXPRESS').length
      },
      byZone, byStatus, agentPerformance: perf
    };
  }

  const branchList = (all) => db.branches.filter((b) => all || b.active).map((b) => ({
    id: b.id, name: b.name, city: b.city, address: b.address, phone: b.phone, active: b.active
  }));

  // ------------------------------------------------------------------ sessions
  function bearerToken(headers) {
    let h = null;
    if (headers) {
      if (typeof headers.get === 'function') h = headers.get('Authorization');
      else {
        for (const k in headers) if (k.toLowerCase() === 'authorization') h = headers[k];
      }
    }
    if (!h) return null;
    const t = String(h).replace('Bearer ', '').trim();
    return t || null;
  }

  function newToken() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
    return 't-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
  }

  function need(s, role) {
    if (!s || s.role !== role) throw unauthorized('Please log in as ' + role.toLowerCase() + '.');
  }

  function canViewDetails(s, p) {
    if (!s) return false;
    if (s.role === 'ADMIN') return true;
    if (s.role === 'CUSTOMER') return p.senderId === s.userId;
    if (s.role === 'AGENT') return ieq(p.agentId, s.userId);
    return false;
  }

  function login(f) {
    const role = req(f, 'role').toUpperCase();
    const u = req(f, 'username');
    const p = req(f, 'password');
    let session;
    if (role === 'ADMIN') {
      if (!(ADMIN.username === u && ADMIN.password === p)) throw unauthorized('Invalid administrator credentials.');
      session = { role: 'ADMIN', userId: ADMIN.id };
    } else if (role === 'AGENT') {
      const a = findAgentByUsername(u);
      if (!a || a.password !== p || !a.active) throw fail('Invalid agent username or password.');
      session = { role: 'AGENT', userId: a.id };
    } else if (role === 'CUSTOMER') {
      const c = findCustomerByUsername(u);
      if (!c || c.password !== p || !c.active) throw fail('Invalid customer username or password.');
      session = { role: 'CUSTOMER', userId: c.id };
    } else {
      throw fail('Invalid role.');
    }
    const token = newToken();
    db.sessions[token] = session;
    const res = profileMap(session);
    res.token = token;
    return res;
  }

  // ------------------------------------------------------------------ routing (same endpoints as WebServer.route)
  function route(path, f, headers) {
    const token = bearerToken(headers);
    const s = token ? db.sessions[token] || null : null;

    switch (path) {
      case '/login':
        return login(f);
      case '/logout':
        if (token) delete db.sessions[token];
        return { ok: true };
      case '/register': {
        const c = registerCustomer(req(f, 'name'), req(f, 'phone'), req(f, 'email'),
          req(f, 'username'), req(f, 'password'), req(f, 'address'));
        return { ok: true, id: c.id };
      }
      case '/branches':
        return branchList(false);
      case '/quote': {
        const weight = parseDouble(req(f, 'weight'));
        const zone = parseIntStrict(req(f, 'zone'));
        if (!Number.isFinite(weight) || weight <= 0) throw fail('Weight must be greater than zero.');
        if (zone < 1 || zone > 5) throw fail('Zone must be from 1 to 5.');
        const std = charge('STANDARD', weight, zone);
        const exp = charge('EXPRESS', weight, zone);
        const isExpress = String(f.category || 'STANDARD').toUpperCase() === 'EXPRESS';
        return { charge: isExpress ? exp : std, standardCharge: std, expressCharge: exp };
      }
      case '/track': {
        const p = getParcel(req(f, 'id'));
        return parcelMap(p, canViewDetails(s, p));
      }

      // ---- signed-in identity & profile
      case '/me':
        if (!s) throw unauthorized('Please log in first.');
        return profileMap(s);
      case '/profile': {
        need(s, 'CUSTOMER');
        const c = requireActiveCustomer(s.userId);
        const name = validateStoredText(req(f, 'name'), 'Name');
        const phone = validateStoredText(req(f, 'phone'), 'Phone');
        const email = validateStoredText(req(f, 'email'), 'Email');
        const address = validateStoredText(req(f, 'address'), 'Address');
        c.name = name; c.phone = phone; c.email = email; c.address = address;
        return profileMap(s);
      }

      // ---- customer
      case '/my/parcels':
        need(s, 'CUSTOMER');
        return parcelMaps(customerParcels(s.userId), true);
      case '/parcels': {
        need(s, 'CUSTOMER');
        const method = req(f, 'payment').toUpperCase();
        if (method !== 'PREPAID' && method !== 'COD') throw fail('Payment must be PREPAID or COD.');
        const category = req(f, 'category').toUpperCase();
        if (category !== 'STANDARD' && category !== 'EXPRESS') throw fail('Parcel category must be STANDARD or EXPRESS.');
        const receiverName = req(f, 'receiverName');
        const receiverPhone = req(f, 'receiverPhone');
        const receiverAddress = req(f, 'receiverAddress');
        const weight = parseDouble(req(f, 'weight'));
        const zone = parseIntStrict(req(f, 'zone'));
        const p = createParcel(s.userId, receiverName, receiverPhone, receiverAddress, weight, zone,
          req(f, 'origin'), req(f, 'destination'), category);
        createPayment(p.trackingId, method);
        if (method === 'PREPAID') processPrepaid(p.trackingId);
        return parcelMap(p, true);
      }
      case '/cancel': {
        need(s, 'CUSTOMER');
        const id = req(f, 'id');
        const p = getParcel(id);
        if (p.senderId !== s.userId) throw fail('Parcel not found for your account.');
        validateCanCancel(id);
        cancelParcel(id, s.userId);
        cancelPayment(id);
        return { ok: true };
      }
      case '/pay/prepaid': {
        need(s, 'CUSTOMER');
        const id = req(f, 'id');
        const p = getParcel(id);
        if (p.senderId !== s.userId) throw fail('Parcel not found for your account.');
        processPrepaid(id);
        return { ok: true };
      }
      case '/receipt': {
        if (!s) throw unauthorized('Please log in to view receipts.');
        const id = req(f, 'id');
        const p = getParcel(id);
        if (s.role !== 'ADMIN' && p.senderId !== s.userId) {
          throw unauthorized('You are not authorized to view this receipt.');
        }
        return receiptMap(p, findPayment(id));
      }

      // ---- agent
      case '/agent/parcels':
        need(s, 'AGENT');
        return parcelMaps(agentParcels(s.userId), true);
      case '/agent/status': {
        need(s, 'AGENT');
        const a = findAgentById(s.userId);
        if (!a || !a.active) throw unauthorized('Agent account is inactive.');
        const id = req(f, 'id');
        const next = req(f, 'status').toUpperCase();
        if (STATUSES.indexOf(next) < 0) throw fail('Invalid status: ' + next);
        deliveryUpdateStatus(id, next, a.id, a.branchId, f.comment || '');
        return { ok: true, parcel: parcelMap(getParcel(id), true) };
      }

      // ---- admin
      case '/admin/summary':
        need(s, 'ADMIN');
        return adminSummary();
      case '/admin/reports':
        need(s, 'ADMIN');
        return adminReports();
      case '/admin/parcels':
        need(s, 'ADMIN');
        return parcelMaps(db.parcels, true);
      case '/admin/payments': {
        need(s, 'ADMIN');
        return db.payments.slice().reverse().map((pay) => {
          const p = findParcel(pay.trackingId);
          const sender = p ? findUserById(p.senderId) : null;
          return {
            paymentId: pay.paymentId,
            trackingId: pay.trackingId,
            receiptNumber: pay.receiptNumber,
            method: pay.method,
            amount: pay.amount,
            status: pay.status,
            paymentDate: pay.paymentDate,
            parcelStatus: p ? p.status : null,
            customerName: sender ? sender.name : '-'
          };
        });
      }
      case '/admin/customers':
        need(s, 'ADMIN');
        return customers().map((c) => ({
          id: c.id, name: c.name, phone: c.phone, email: c.email, username: c.username,
          address: c.address, active: c.active, parcels: customerParcels(c.id).length
        }));
      case '/admin/agents':
        need(s, 'ADMIN');
        return agents().map((a) => ({
          id: a.id, name: a.name, phone: a.phone, email: a.email, username: a.username,
          branchId: a.branchId, branch: branchName(a.branchId), active: a.active,
          assigned: agentParcels(a.id).length
        }));
      case '/admin/branches':
        need(s, 'ADMIN');
        return branchList(true);
      case '/admin/assign':
        need(s, 'ADMIN');
        assignParcel(req(f, 'id'), req(f, 'agentId'));
        return { ok: true };
      case '/admin/branch': {
        need(s, 'ADMIN');
        const b = registerBranch(req(f, 'name'), req(f, 'address'), req(f, 'city'), req(f, 'phone'));
        return { ok: true, id: b.id };
      }
      case '/admin/branch/status': {
        need(s, 'ADMIN');
        const id = req(f, 'id');
        const activeStr = req(f, 'active').toLowerCase();
        if (activeStr !== 'true' && activeStr !== 'false') throw fail('Active flag must be true or false.');
        getBranchById(id).active = activeStr === 'true';
        return { ok: true };
      }
      case '/admin/agent': {
        need(s, 'ADMIN');
        const branchId = req(f, 'branchId');
        const branch = getBranchById(branchId);
        if (!branch.active) throw fail('Branch is inactive.');
        const a = registerAgent(req(f, 'name'), req(f, 'phone'), req(f, 'email'),
          req(f, 'username'), req(f, 'password'), branchId);
        return { ok: true, id: a.id };
      }
      case '/admin/agent/remove': {
        need(s, 'ADMIN');
        const a = findAgentById(req(f, 'id'));
        if (!a) throw fail('Delivery agent not found.');
        a.active = false;
        return { ok: true };
      }
      default:
        throw fail('Unknown endpoint: ' + path);
    }
  }

  // ------------------------------------------------------------------ fetch interception
  function formFrom(url, init) {
    const f = {};
    const q = url.indexOf('?');
    const sources = [];
    if (q >= 0) sources.push(new URLSearchParams(url.slice(q + 1)));
    const body = init && init.body;
    if (body instanceof URLSearchParams) sources.push(body);
    else if (typeof body === 'string' && body) sources.push(new URLSearchParams(body));
    sources.forEach((sp) => sp.forEach((v, k) => { f[k] = v; }));
    return f;
  }

  function respond(status, obj) {
    return new Response(JSON.stringify(obj), {
      status: status,
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
    });
  }

  function handle(url, init) {
    try {
      loadDb();
      const q = url.indexOf('?');
      const path = (q >= 0 ? url.slice(0, q) : url).slice(4); // strip "/api"
      const out = route(path, formFrom(url, init), init && init.headers);
      persist();
      return respond(200, out);
    } catch (e) {
      persist();
      if (e instanceof HttpError) return respond(e.status, { error: e.message });
      return respond(400, { error: (e && e.message) || 'Request failed' });
    }
  }

  // Use the real Java backend if one answers; otherwise fall back to the in-browser backend.
  let backendProbe = null;
  function isStaticHost() {
    if (window.location.protocol === 'file:') return true;
    const h = (window.location.hostname || '').toLowerCase();
    return /\.(pages\.dev|workers\.dev|vercel\.app|github\.io|netlify\.app)$/.test(h);
  }
  function useMock() {
    if (!backendProbe) {
      if (isStaticHost()) {
        backendProbe = Promise.resolve(true);
      } else {
        backendProbe = realFetch('/api/branches', { cache: 'no-store' })
          .then((r) => {
            const type = r.headers.get('content-type') || '';
            return !(r.ok && type.indexOf('json') >= 0);
          })
          .catch(() => true);
      }
    }
    return backendProbe;
  }

  window.fetch = function (input, init) {
    const raw = typeof input === 'string' ? input : (input && input.url) || '';
    let path = raw;
    try {
      if (/^https?:\/\//i.test(raw)) {
        const u = new URL(raw);
        if (u.origin !== window.location.origin) return realFetch(input, init);
        path = u.pathname + u.search;
      }
    } catch (_) {}
    if (path.indexOf('/api/') !== 0) return realFetch(input, init);
    return useMock().then((mock) => (mock ? handle(path, init || {}) : realFetch(input, init)));
  };
})();
