const STATE = {
  view: 'kiosk',
  token: sessionStorage.getItem('sipandai_token') || '',
  anggota: [],
  logHariIni: [],
  reportRows: [],
  inflight: {}
};

function navigateTo(view) {
  STATE.view = view;
  document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + view));
  document.querySelectorAll('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset.view === view));
  if (view === 'laporan' && STATE.token) loadReport();
}

function setFeedback(msg, ok = true) {
  const el = document.getElementById('formFeedback');
  el.textContent = msg;
  el.className = 'feedback ' + (ok ? 'ok' : 'err');
}

function renderKPIs() {
  document.getElementById('kpiToday').textContent = STATE.logHariIni.length;
  document.getElementById('kpiMaster').textContent = STATE.anggota.length;
}

function renderLogs() {
  const tbody = document.getElementById('logTableBody');
  tbody.innerHTML = STATE.logHariIni.map(r =>
    `<tr><td>${esc_(r.Jam)}</td><td>${esc_(r.Nomor_Anggota)}</td><td>${esc_(r.Nama_Siswa)}</td><td>${esc_(r.Kelas)}</td><td>${esc_(r.Keperluan)}</td></tr>`
  ).join('') || '<tr><td colspan="5" class="muted">Belum ada kunjungan hari ini.</td></tr>';
}

function esc_(v) {
  return String(v || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function previewAnggota() {
  const q = document.getElementById('nomorAnggota').value.trim();
  const prev = document.getElementById('anggotaPreview');
  if (!q) { prev.textContent = 'Menunggu input nomor anggota...'; return; }
  const found = STATE.anggota.find(a => a.Nomor_Anggota === q);
  prev.textContent = found ? `${found.Nama_Siswa} — Kelas ${found.Kelas} (${found.Status})` : 'Nomor belum terdaftar di cache lokal (akan dicek ke server).';
}

async function refreshBootstrap(force = false) {
  const cacheKey = 'sipandai_boot_v1';
  if (!force) {
    const raw = localStorage.getItem(cacheKey);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Date.now() - parsed.ts < window.SIPANDAI_CONFIG.CACHE_TTL_MS) {
        applyBootstrap_(parsed.data);
      }
    }
  }
  const url = `${window.SIPANDAI_CONFIG.GAS_URL}?action=bootstrap`;
  const res = await fetch(url);
  const json = await res.json();
  if (json.success && json.data) {
    localStorage.setItem(cacheKey, JSON.stringify({ ts: Date.now(), data: json.data }));
    applyBootstrap_(json.data);
    document.getElementById('kpiSync').textContent = 'Terhubung';
  }
}

function applyBootstrap_(data) {
  STATE.anggota = data.anggota || [];
  STATE.logHariIni = data.logTerbaru || [];
  renderKPIs();
  renderLogs();
}

async function submitCheckin(e) {
  e.preventDefault();
  const nomor = document.getElementById('nomorAnggota').value.trim();
  const keperluan = document.getElementById('keperluan').value;
  const siswa = STATE.anggota.find(a => a.Nomor_Anggota === nomor);
  const today = new Date().toISOString().slice(0, 10);

  if (STATE.logHariIni.some(r => r.Nomor_Anggota === nomor && r.Tanggal === today)) {
    setFeedback('Anggota ini sudah check-in hari ini.', false);
    return;
  }

  // Optimistic UI
  const optimisticRow = {
    Tanggal: today,
    Jam: new Date().toTimeString().slice(0, 8),
    Nomor_Anggota: nomor,
    Nama_Siswa: siswa ? siswa.Nama_Siswa : 'Memverifikasi...',
    Kelas: siswa ? siswa.Kelas : '-',
    Keperluan: keperluan
  };
  STATE.logHariIni.unshift(optimisticRow);
  renderKPIs();
  renderLogs();
  setFeedback('Menyimpan check-in...', true);

  const res = await fetch(window.SIPANDAI_CONFIG.GAS_URL, {
    method: 'POST',
    body: JSON.stringify({ action: 'checkin', data: { Nomor_Anggota: nomor, Keperluan: keperluan } })
  });
  const json = await res.json();
  if (!json.success) {
    STATE.logHariIni.shift();
    renderKPIs();
    renderLogs();
    setFeedback(json.message || 'Check-in gagal', false);
    return;
  }
  document.getElementById('checkinForm').reset();
  previewAnggota();
  setFeedback(`Check-in ${json.data.Nama_Siswa} berhasil dicatat.`, true);
  refreshBootstrap(true);
}

async function submitLogin(e) {
  e.preventDefault();
  const username = document.getElementById('loginUser').value.trim();
  const password = document.getElementById('loginPass').value;
  const res = await fetch(window.SIPANDAI_CONFIG.GAS_URL, {
    method: 'POST',
    body: JSON.stringify({ action: 'login', data: { username, password } })
  });
  const json = await res.json();
  if (!json.success) return alert(json.message || 'Login gagal');
  STATE.token = json.data.token;
  sessionStorage.setItem('sipandai_token', STATE.token);
  document.getElementById('loginCard').classList.add('hidden');
  document.getElementById('reportPanel').classList.remove('hidden');
  loadReport();
}

async function loadReport() {
  if (!STATE.token) return;
  const bulan = document.getElementById('filterBulan').value;
  const res = await fetch(window.SIPANDAI_CONFIG.GAS_URL, {
    method: 'POST',
    body: JSON.stringify({ action: 'report', token: STATE.token, data: { bulan } })
  });
  const json = await res.json();
  if (!json.success) return;
  STATE.reportRows = json.data.rows || [];
  const chips = Object.entries(json.data.byClass || {}).map(([k, v]) => `<span class="chip">${esc_(k)}: ${v}</span>`).join('');
  document.getElementById('classSummary').innerHTML = `<span class="chip">Total: ${json.data.total}</span>` + chips;
}

function exportCsv() {
  const headers = ['Tanggal', 'Jam', 'Nomor_Anggota', 'Nama_Siswa', 'Kelas', 'Keperluan'];
  const lines = [headers.join(',')].concat(
    STATE.reportRows.map(r => headers.map(h => `"${String(r[h] || '').replace(/"/g, '""')}"`).join(','))
  );
  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'laporan-kunjungan-sipandai.csv';
  a.click();
}

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
refreshBootstrap(false);
