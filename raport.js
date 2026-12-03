/* ============================================================
   RAPORT.JS — Portal Raport Privat Caberawit (Wali Murid)

   Privacy & Security Design:
   - Strictly scoped to a single student via cryptographic URL token (?t=...)
   - Never downloads or exposes full student/raport/attendance collections
   - Reads ONLY Firebase path/doc `raport_shared/{token}` (RTDB / Firestore)
   - Legacy ?nama= and un-tokenized ?id= URLs are blocked at the Private Gate
   - Supports per-student multiple raports switcher (same student only)
   ============================================================ */

const firebaseConfig = {
    apiKey: "AIzaSyCThW7QOe5hJv_wBW2q9yB-RtzfS31f3CU",
    authDomain: "absensi-4d9c8.firebaseapp.com",
    databaseURL: "https://absensi-4d9c8-default-rtdb.firebaseio.com",
    projectId: "absensi-4d9c8",
    storageBucket: "absensi-4d9c8.firebasestorage.app",
    messagingSenderId: "818960168268",
    appId: "1:818960168268:web:5abe3ea57e1f407a604be9",
    measurementId: "G-F1WJ745NBR"
};

let parentDb = null;
let parentRtdb = null;

// Strictly scoped single-student state (never holds other students)
let currentActiveToken = '';
let currentRequestedRaportId = '';
let activePrivatePayload = null;
let activeStudentRaports = [];
let currentSelectedRaport = null;

// Active single-node Firebase listener cleanup
let activeRtdbRef = null;
let activeRtdbCallback = null;
let activeFirestoreUnsub = null;

try {
    if (typeof firebase !== 'undefined' && firebase.apps) {
        if (!firebase.apps.length) {
            firebase.initializeApp(firebaseConfig);
        }
        if (typeof firebase.database === 'function' && firebaseConfig.databaseURL) {
            parentRtdb = firebase.database();
        }
        if (typeof firebase.firestore === 'function') {
            parentDb = firebase.firestore();
        }
    }
} catch (e) {
    console.warn('Firebase init in raport.js:', e);
}

// Event: DOM Ready
document.addEventListener('DOMContentLoaded', () => {
    bootstrapPrivateRaportPortal();
});

// ------------------------------------------------------------
// 1. TOKEN PARSING & ACCESS BOOTSTRAP
// ------------------------------------------------------------

function validatePrivateToken(raw) {
    const cleaned = String(raw || '').trim();
    return /^[A-Za-z0-9_-]{12,64}$/.test(cleaned) ? cleaned : '';
}

function parseTokenAndRaportFromUrl(searchStr = window.location.search, hashStr = window.location.hash) {
    const searchParams = new URLSearchParams(searchStr || '');
    const hashCleaned = (hashStr || '').replace(/^#/, '');
    const hashParams = hashCleaned.includes('=') ? new URLSearchParams(hashCleaned) : null;

    const rawToken = searchParams.get('t') || searchParams.get('token') || (hashParams ? (hashParams.get('t') || hashParams.get('token')) : '') || '';
    const rawRaportId = searchParams.get('r') || (hashParams ? hashParams.get('r') : '') || '';
    const hasLegacyQuery = Boolean(searchParams.get('id') || searchParams.get('nama'));

    return {
        token: validatePrivateToken(rawToken),
        rawTokenPresent: Boolean(rawToken),
        raportId: String(rawRaportId || '').trim(),
        hasLegacyQuery
    };
}

function parseManualInput(inputText) {
    const raw = String(inputText || '').trim();
    if (!raw) return { token: '', raportId: '' };

    // Handle full pasted URL from WhatsApp
    if (raw.includes('://') || raw.includes('?') || raw.includes('t=')) {
        try {
            const urlObj = raw.includes('://') ? new URL(raw) : new URL(raw, window.location.origin);
            const parsed = parseTokenAndRaportFromUrl(urlObj.search, urlObj.hash);
            if (parsed.token) {
                return { token: parsed.token, raportId: parsed.raportId };
            }
        } catch (e) {
            const match = raw.match(/[?&#](?:t|token)=([A-Za-z0-9_-]{12,64})/);
            if (match) return { token: match[1], raportId: '' };
        }
    }

    return { token: validatePrivateToken(raw), raportId: '' };
}

async function bootstrapPrivateRaportPortal() {
    const parsed = parseTokenAndRaportFromUrl();

    if (!parsed.token) {
        if (parsed.rawTokenPresent) {
            showPrivateGate('Format kode/tautan privat tidak valid. Periksa kembali tautan resmi yang dikirim oleh guru.');
        } else if (parsed.hasLegacyQuery) {
            showPrivateGate('Tautan raport lama (berbasis ID atau nama) telah dinonaktifkan untuk melindungi privasi santri. Silakan minta tautan raport privat terbaru kepada guru/ustadz.');
        } else {
            showPrivateGate('');
        }
        return;
    }

    await openPrivateRaportByToken(parsed.token, parsed.raportId, false);
}

async function handleManualTokenSubmit(event) {
    event.preventDefault();
    const input = document.getElementById('manual-access-token');
    const parsed = parseManualInput(input ? input.value : '');

    if (!parsed.token) {
        showPrivateGate('Kode akses atau tautan privat tidak dikenali. Pastikan Anda menyalin seluruh tautan dari guru.');
        showParentToast('Kode akses privat tidak valid.', 'info');
        return;
    }

    await openPrivateRaportByToken(parsed.token, parsed.raportId, true);
}

function returnToPrivateGate() {
    detachActiveListeners();
    currentActiveToken = '';
    currentRequestedRaportId = '';
    activePrivatePayload = null;
    activeStudentRaports = [];
    currentSelectedRaport = null;

    const input = document.getElementById('manual-access-token');
    if (input) input.value = '';

    try {
        window.history.replaceState({}, '', window.location.pathname);
    } catch (e) {}

    showPrivateGate('');
}

// ------------------------------------------------------------
// 2. SCOPED SINGLE-TOKEN FIREBASE & OFFLINE FETCHING
// ------------------------------------------------------------

function detachActiveListeners() {
    if (activeRtdbRef && activeRtdbCallback) {
        try { activeRtdbRef.off('value', activeRtdbCallback); } catch (e) {}
    }
    activeRtdbRef = null;
    activeRtdbCallback = null;

    if (typeof activeFirestoreUnsub === 'function') {
        try { activeFirestoreUnsub(); } catch (e) {}
    }
    activeFirestoreUnsub = null;
}

function withTimeout(promise, ms = 4500) {
    return Promise.race([
        promise,
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))
    ]);
}

function readLocalScopedSnapshot(token) {
    try {
        const raw = localStorage.getItem(`absensiku_raport_shared_${token}`);
        return raw ? JSON.parse(raw) : null;
    } catch (e) {
        return null;
    }
}

function writeLocalScopedSnapshot(token, payload) {
    try {
        localStorage.setItem(`absensiku_raport_shared_${token}`, JSON.stringify(payload));
    } catch (e) {}
}

async function openPrivateRaportByToken(token, raportId = '', updateBrowserUrl = true) {
    detachActiveListeners();
    currentActiveToken = token;
    currentRequestedRaportId = raportId;

    showLoadingState();

    // 1. Try Firebase Realtime Database for THIS single token path only
    if (parentRtdb) {
        try {
            const ref = parentRtdb.ref(`raport_shared/${token}`);
            const snap = await withTimeout(ref.once('value'), 4500);
            if (snap && snap.exists() && snap.val()) {
                const payload = snap.val();
                writeLocalScopedSnapshot(token, payload);
                applyPrivatePayload(payload, currentRequestedRaportId);
                if (updateBrowserUrl) syncUrlQuery(token, currentSelectedRaport?.id || raportId);

                // Subscribe live updates ONLY for this token
                activeRtdbRef = ref;
                activeRtdbCallback = (liveSnap) => {
                    const liveVal = liveSnap.val();
                    if (!liveVal) {
                        showPrivateGate('Tautan raport privat ini telah dinonaktifkan atau di-reset oleh guru.');
                        return;
                    }
                    writeLocalScopedSnapshot(token, liveVal);
                    applyPrivatePayload(liveVal, currentSelectedRaport?.id || currentRequestedRaportId);
                };
                ref.on('value', activeRtdbCallback);
                return;
            }
        } catch (e) {
            console.warn('Scoped RTDB lookup warning:', e.message || e);
        }
    }

    // 2. Try Cloud Firestore for THIS single token document only
    if (parentDb) {
        try {
            const docRef = parentDb.collection('raport_shared').doc(token);
            const docSnap = await withTimeout(docRef.get(), 4500);
            if (docSnap && docSnap.exists && docSnap.data()) {
                const payload = docSnap.data();
                writeLocalScopedSnapshot(token, payload);
                applyPrivatePayload(payload, currentRequestedRaportId);
                if (updateBrowserUrl) syncUrlQuery(token, currentSelectedRaport?.id || raportId);

                // Subscribe live updates ONLY for this document
                activeFirestoreUnsub = docRef.onSnapshot((liveDoc) => {
                    if (!liveDoc.exists || !liveDoc.data()) {
                        showPrivateGate('Tautan raport privat ini telah dinonaktifkan atau di-reset oleh guru.');
                        return;
                    }
                    const liveVal = liveDoc.data();
                    writeLocalScopedSnapshot(token, liveVal);
                    applyPrivatePayload(liveVal, currentSelectedRaport?.id || currentRequestedRaportId);
                });
                return;
            }
        } catch (e) {
            console.warn('Scoped Firestore lookup warning:', e.message || e);
        }
    }

    // 3. Offline fallback ONLY for this specific token cache (never scans all students)
    const cached = readLocalScopedSnapshot(token);
    if (cached && cached.student) {
        applyPrivatePayload(cached, currentRequestedRaportId);
        if (updateBrowserUrl) syncUrlQuery(token, currentSelectedRaport?.id || raportId);
        showParentToast('Menampilkan salinan raport tersimpan (mode offline).', 'info');
        return;
    }

    showPrivateGate('Tautan raport privat tidak ditemukan, kedaluwarsa, atau telah diperbarui oleh guru. Silakan minta tautan terbaru kepada guru/ustadz.');
}

function syncUrlQuery(token, raportId = '') {
    try {
        const params = new URLSearchParams();
        if (token) params.set('t', token);
        if (raportId) params.set('r', raportId);
        window.history.replaceState({}, '', `${window.location.pathname}?${params.toString()}`);
    } catch (e) {}
}

// ------------------------------------------------------------
// 3. PAYLOAD NORMALIZATION & PRIVATE RENDERING
// ------------------------------------------------------------

function normalizeRaportsCollection(rawRaports) {
    if (!rawRaports) return [];
    const list = Array.isArray(rawRaports)
        ? rawRaports
        : Object.entries(rawRaports).map(([id, item]) => ({ id, ...item }));

    return list
        .filter(Boolean)
        .sort((a, b) => (Number(b.timestamp) || 0) - (Number(a.timestamp) || 0));
}

function applyPrivatePayload(payload, preferredRaportId = '') {
    if (!payload || !payload.student) {
        showPrivateGate('Data raport untuk tautan ini tidak tersedia.');
        return;
    }

    activePrivatePayload = payload;
    const student = payload.student;
    const attendance = payload.attendance || { hadir: 0, izin: 0, sakit: 0, alpa: 0, persen: 100 };
    activeStudentRaports = normalizeRaportsCollection(payload.raports);

    updateAuthenticatedHero(student, activeStudentRaports);
    document.getElementById('btn-open-private-gate')?.classList.remove('hidden');

    if (activeStudentRaports.length === 0) {
        displayPendingStudent(student, attendance);
        return;
    }

    // Strictly restrict selection ONLY within this student's own raports
    let selected = preferredRaportId
        ? activeStudentRaports.find(r => r.id === preferredRaportId)
        : null;

    if (!selected) {
        selected = activeStudentRaports[0];
    }

    currentRequestedRaportId = selected.id;
    syncStudentRaportSwitcher(selected.id);
    displayRaport(selected, attendance, student);
}

function updateAuthenticatedHero(student, raports) {
    const nama = student.nama || 'Santri';
    const titleEl = document.getElementById('hero-title');
    const subtitleEl = document.getElementById('hero-subtitle');
    const switcherBar = document.getElementById('student-raport-bar');
    const switcherName = document.getElementById('switcher-student-name');
    const selectEl = document.getElementById('student-raport-select');
    const pillsEl = document.getElementById('student-raport-pills');

    if (titleEl) titleEl.textContent = `Raport Ananda ${nama}`;
    if (subtitleEl) {
        subtitleEl.textContent = `Tautan privat terverifikasi khusus untuk ananda ${nama}. Data santri lain tidak dapat diakses dari tautan ini.`;
    }
    if (switcherName) switcherName.textContent = nama;

    if (!switcherBar) return;

    if (!raports || raports.length <= 1) {
        switcherBar.classList.add('hidden');
        return;
    }

    switcherBar.classList.remove('hidden');

    if (selectEl) {
        selectEl.innerHTML = '';
        raports.forEach(item => {
            const opt = document.createElement('option');
            opt.value = item.id;
            opt.textContent = `${formatPeriodeDisplay(item.periode)} — ${item.mapel || 'Materi'} (${item.predikat || 'Baik'})`;
            selectEl.appendChild(opt);
        });
    }

    if (pillsEl) {
        pillsEl.innerHTML = '';
        raports.forEach(item => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.dataset.raportId = item.id;
            btn.className = 'student-raport-pill px-3 py-1 rounded-full text-xs font-semibold transition-all shrink-0 border active:scale-95';
            btn.textContent = `${formatPeriodeDisplay(item.periode)} • ${item.mapel || 'Evaluasi'}`;
            btn.onclick = () => selectOwnRaportById(item.id);
            pillsEl.appendChild(btn);
        });
    }
}

function syncStudentRaportSwitcher(selectedId) {
    const selectEl = document.getElementById('student-raport-select');
    if (selectEl && selectedId) {
        selectEl.value = selectedId;
    }

    document.querySelectorAll('.student-raport-pill').forEach(btn => {
        const isActive = btn.dataset.raportId === selectedId;
        btn.className = isActive
            ? 'student-raport-pill px-3 py-1 rounded-full text-xs font-bold transition-all shrink-0 border bg-violet-600 text-white border-violet-600 shadow-sm'
            : 'student-raport-pill px-3 py-1 rounded-full text-xs font-semibold transition-all shrink-0 border bg-surface-100 hover:bg-violet-100 text-surface-700 hover:text-violet-700 border-surface-200/60';
    });
}

function onStudentRaportSelectChange() {
    const selectEl = document.getElementById('student-raport-select');
    if (selectEl && selectEl.value) {
        selectOwnRaportById(selectEl.value);
    }
}

function selectOwnRaportById(raportId) {
    const target = activeStudentRaports.find(r => r.id === raportId);
    if (!target || !activePrivatePayload) return;

    currentRequestedRaportId = target.id;
    syncStudentRaportSwitcher(target.id);
    syncUrlQuery(currentActiveToken, target.id);
    displayRaport(target, activePrivatePayload.attendance, activePrivatePayload.student);
}

// ------------------------------------------------------------
// 4. VIEW STATES (LOADING / RAPORT / PENDING / PRIVATE GATE)
// ------------------------------------------------------------

function setPortalViewState(stateName) {
    document.getElementById('raport-loading-state')?.classList.toggle('hidden', stateName !== 'loading');
    document.getElementById('raport-display-card')?.classList.toggle('hidden', stateName !== 'display');
    document.getElementById('raport-pending-card')?.classList.toggle('hidden', stateName !== 'pending');
    document.getElementById('raport-private-gate')?.classList.toggle('hidden', stateName !== 'gate');
}

function showLoadingState() {
    document.getElementById('student-raport-bar')?.classList.add('hidden');
    setPortalViewState('loading');
}

function showPrivateGate(alertMessage = '') {
    const titleEl = document.getElementById('hero-title');
    const subtitleEl = document.getElementById('hero-subtitle');
    if (titleEl) titleEl.textContent = 'Pantau Perkembangan & Evaluasi Ananda';
    if (subtitleEl) {
        subtitleEl.textContent = 'Tautan ini bersifat pribadi. Setiap wali murid hanya dapat melihat laporan evaluasi belajar dan kehadiran putra/putrinya sendiri.';
    }

    document.getElementById('student-raport-bar')?.classList.add('hidden');
    document.getElementById('btn-open-private-gate')?.classList.add('hidden');

    const alertBox = document.getElementById('gate-alert');
    const alertText = document.getElementById('gate-alert-text');
    if (alertBox && alertText) {
        if (alertMessage) {
            alertText.textContent = alertMessage;
            alertBox.classList.remove('hidden');
        } else {
            alertBox.classList.add('hidden');
        }
    }

    setPortalViewState('gate');
}

function renderAttendanceStats(prefix, attendance) {
    const hadir = Number(attendance?.hadir) || 0;
    const izin = Number(attendance?.izin) || 0;
    const sakit = Number(attendance?.sakit) || 0;
    const alpa = Number(attendance?.alpa) || 0;
    const total = hadir + izin + sakit + alpa;
    const persen = typeof attendance?.persen === 'number'
        ? attendance.persen
        : (total > 0 ? Math.round((hadir / total) * 100) : 100);

    const setEl = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.textContent = val;
    };

    setEl(`${prefix}-hadir-count`, hadir);
    setEl(`${prefix}-izin-count`, izin);
    setEl(`${prefix}-sakit-count`, sakit);
    setEl(`${prefix}-alpa-count`, alpa);
    setEl(`${prefix}-persen-hadir`, `${persen}%`);
}

function displayRaport(raport, attendance, studentFallback = {}) {
    currentSelectedRaport = raport;
    const studentName = raport.nama || studentFallback.nama || 'Santri';
    const studentClass = raport.kelas || studentFallback.kelas || 'Caberawit';

    document.getElementById('display-nama').textContent = studentName;
    document.getElementById('display-kelas').textContent = studentClass;
    document.getElementById('display-periode').textContent = `Periode: ${formatPeriodeDisplay(raport.periode)}`;
    document.getElementById('display-predikat').textContent = raport.predikat || 'Baik';
    document.getElementById('display-mapel').textContent = raport.mapel || "Al-Qur'an";
    document.getElementById('display-kekurangan').textContent = raport.kekurangan || 'Alhamdulillah, tidak ada kekurangan materi yang mencolok.';
    document.getElementById('display-saran').textContent = raport.saran || 'Mohon didampingi mengulang dan melancarkan hafalan di rumah secara berkala.';
    document.getElementById('display-catatan').textContent = `"${raport.catatan || 'Terus istiqomah dan semangat dalam belajar serta mengaji.'}"`;
    document.getElementById('display-avatar').textContent = getInitials(studentName);

    const predikatEl = document.getElementById('display-predikat');
    if (raport.predikat === 'Sangat Baik') predikatEl.className = 'text-sm sm:text-lg font-extrabold text-emerald-600 mt-0.5';
    else if (raport.predikat === 'Baik') predikatEl.className = 'text-sm sm:text-lg font-extrabold text-teal-600 mt-0.5';
    else if (raport.predikat === 'Cukup') predikatEl.className = 'text-sm sm:text-lg font-extrabold text-amber-600 mt-0.5';
    else predikatEl.className = 'text-sm sm:text-lg font-extrabold text-rose-600 mt-0.5';

    renderAttendanceStats('display', attendance);
    setPortalViewState('display');

    if (window.innerWidth < 768) {
        document.getElementById('raport-display-card')?.scrollIntoView({ behavior: 'smooth' });
    }
}

function displayPendingStudent(student, attendance) {
    currentSelectedRaport = null;
    const nama = student.nama || 'Santri';
    const kelas = student.kelas || 'Peserta Caberawit';

    document.getElementById('pending-nama').textContent = nama;
    document.getElementById('pending-kelas').textContent = kelas;
    document.getElementById('pending-avatar').textContent = getInitials(nama);

    renderAttendanceStats('pending', attendance);
    setPortalViewState('pending');

    if (window.innerWidth < 768) {
        document.getElementById('raport-pending-card')?.scrollIntoView({ behavior: 'smooth' });
    }
}

// ------------------------------------------------------------
// 5. PRINT & PDF DOWNLOAD (SAFE HTML GENERATION)
// ------------------------------------------------------------

function printCurrentRaport() {
    if (!currentSelectedRaport) return;
    const item = currentSelectedRaport;
    const studentName = item.nama || activePrivatePayload?.student?.nama || 'Santri';
    const dateFormatted = new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });

    const printWin = window.open('', '_blank');
    if (!printWin) {
        alert('Popup diblokir oleh browser. Izinkan popup untuk mengunduh raport.');
        return;
    }

    const htmlContent = [
        '<!DOCTYPE html>',
        '<html lang="id">',
        '<head>',
        '<meta charset="UTF-8">',
        '<title>Raport Caberawit - ' + escapeHtml(studentName) + '</title>',
        '<style>',
        '@page { size: A4 portrait; margin: 15mm; }',
        '* { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }',
        'body { font-family: "Segoe UI", Tahoma, Geneva, Verdana, sans-serif; color: #1e293b; background: #fff; margin: 0; padding: 20px; line-height: 1.5; }',
        '.kop { text-align: center; border-bottom: 3px double #0f172a; padding-bottom: 12px; margin-bottom: 20px; }',
        '.kop h2 { margin: 0; font-size: 18px; color: #1e1b4b; text-transform: uppercase; letter-spacing: 0.5px; }',
        '.kop h1 { margin: 4px 0; font-size: 21px; color: #4338ca; }',
        '.kop p { margin: 0; font-size: 11px; color: #64748b; }',
        '.badge-title { display: inline-block; background: #ede9fe; color: #5b21b6; padding: 5px 14px; border-radius: 999px; font-size: 12px; font-weight: bold; margin-bottom: 15px; border: 1px solid #ddd6fe; }',
        '.identity-table { width: 100%; border-collapse: collapse; margin-bottom: 18px; font-size: 12px; }',
        '.identity-table td { padding: 6px 10px; border-bottom: 1px solid #f1f5f9; }',
        '.identity-table td.label { width: 28%; font-weight: bold; color: #475569; background: #f8fafc; }',
        '.box { border-radius: 10px; padding: 14px 16px; margin-bottom: 14px; page-break-inside: avoid; }',
        '.box-warning { background: #fff1f2; border: 1.5px solid #fecdd3; }',
        '.box-warning h3 { margin: 0 0 6px 0; font-size: 13px; color: #9f1239; }',
        '.box-warning p { margin: 0; font-size: 12px; color: #334155; }',
        '.box-success { background: #f0fdf4; border: 1.5px solid #bbf7d0; }',
        '.box-success h3 { margin: 0 0 6px 0; font-size: 13px; color: #166534; }',
        '.box-success p { margin: 0; font-size: 12px; color: #334155; }',
        '.box-note { background: #f8fafc; border: 1px solid #e2e8f0; font-size: 11px; color: #64748b; }',
        '.signatures { margin-top: 35px; width: 100%; display: table; font-size: 12px; }',
        '.sig-col { display: table-cell; width: 50%; text-align: center; }',
        '.sig-space { height: 60px; }',
        '.footer { margin-top: 30px; text-align: center; font-size: 10px; color: #94a3b8; border-top: 1px solid #e2e8f0; padding-top: 10px; }',
        '@media print { body { padding: 0; } }',
        '</style>',
        '</head>',
        '<body>',
        '<div class="kop">',
        '<h2>Lembaga Pembinaan Caberawit & Generasi Penerus</h2>',
        '<h1>LEMBAR RAPORT & EVALUASI BELAJAR</h1>',
        '<p>Sistem Informasi Perkembangan Pembelajaran Caberawit Terintegrasi</p>',
        '</div>',
        '<div style="text-align: center;">',
        '<span class="badge-title">RAPORT PERIODE: ' + escapeHtml(formatPeriodeDisplay(item.periode).toUpperCase()) + '</span>',
        '</div>',
        '<table class="identity-table">',
        '<tr><td class="label">Nama Lengkap Murid</td><td><b>' + escapeHtml(studentName) + '</b></td><td class="label">Kelas / Kelompok</td><td>' + escapeHtml(item.kelas || '-') + '</td></tr>',
        '<tr><td class="label">Mata Pelajaran</td><td><b>' + escapeHtml(item.mapel || '-') + '</b></td><td class="label">Predikat Capaian</td><td><b>' + escapeHtml(item.predikat || '-') + '</b></td></tr>',
        '<tr><td class="label">Status Evaluasi</td><td>Resmi Terbit (Privat)</td><td class="label">Tanggal Cetak</td><td>' + dateFormatted + '</td></tr>',
        '</table>',
        '<div class="box box-warning">',
        '<h3>⚠️ KEKURANGAN MATERI (HAL YANG PERLU DITINGKATKAN):</h3>',
        '<p>' + escapeHtml(item.kekurangan).replace(/\n/g, '<br>') + '</p>',
        '</div>',
        '<div class="box box-success">',
        '<h3>💡 SARAN PEMBINAAN & PENDAMPINGAN ORANG TUA DI RUMAH:</h3>',
        '<p>' + escapeHtml(item.saran || 'Mohon kerja sama orang tua untuk mendampingi putra/putrinya mengulang materi di rumah.').replace(/\n/g, '<br>') + '</p>',
        '</div>',
        item.catatan ? ('<div class="box box-note"><b>Catatan Guru Pengajar:</b><br>' + escapeHtml(item.catatan).replace(/\n/g, '<br>') + '</div>') : '',
        '<table class="signatures">',
        '<tr>',
        '<td class="sig-col">Mengetahui,<br><b>Orang Tua / Wali Murid</b><div class="sig-space"></div>( ............................................ )</td>',
        '<td class="sig-col">Ditetapkan pada: ' + dateFormatted + '<br><b>Guru Pengajar / Wali Kelas</b><div class="sig-space"></div>( <b>Ustadz / Ustadzah</b> )</td>',
        '</tr>',
        '</table>',
        '<div class="footer">Dokumen resmi dicetak melalui Portal Raport Privat Caberawit.</div>',
        '</body>',
        '</html>'
    ].join('\n');

    printWin.document.open();
    printWin.document.write(htmlContent);
    printWin.document.close();
    setTimeout(() => printWin.print(), 500);
}

// ------------------------------------------------------------
// 6. ACTIONS: WHATSAPP CONSULTATION & PRIVATE LINK SHARING
// ------------------------------------------------------------

function contactTeacherWhatsApp(customNama = '') {
    const studentName = customNama || currentSelectedRaport?.nama || activePrivatePayload?.student?.nama || '';
    const mapel = currentSelectedRaport ? currentSelectedRaport.mapel : 'Pembelajaran Caberawit';
    const periode = currentSelectedRaport ? formatPeriodeDisplay(currentSelectedRaport.periode) : 'Bulan ini';

    const text = [
        "Assalamu'alaikum Warahmatullahi Wabarakatuh Ustadz/Ustadzah.",
        `Saya wali murid dari ananda *${studentName}*.`,
        `Saya ingin berkonsultasi mengenai perkembangan materi pembelajaran ananda (${mapel} - ${periode}).`,
        "Alhamdulillah Jazakumullahu Khoiro atas bimbingan dan perhatiannya."
    ].join('\n\n');

    const url = `https://wa.me/?text=${encodeURIComponent(text)}`;
    window.open(url, '_blank');
}

function shareRaportLink() {
    if (!currentActiveToken) {
        showParentToast('Tautan privat belum aktif.', 'info');
        return;
    }

    const baseUrl = `${window.location.origin}${window.location.pathname}`;
    const params = new URLSearchParams();
    params.set('t', currentActiveToken);
    if (currentSelectedRaport?.id) {
        params.set('r', currentSelectedRaport.id);
    }
    const url = `${baseUrl}?${params.toString()}`;
    const studentName = currentSelectedRaport?.nama || activePrivatePayload?.student?.nama || 'Santri';

    if (navigator.share) {
        navigator.share({
            title: `Raport Privat - ${studentName}`,
            text: `Tautan raport privat ananda ${studentName}`,
            url: url
        }).catch(() => {});
    } else {
        navigator.clipboard.writeText(url).then(() => {
            showParentToast('Tautan raport privat berhasil disalin!', 'success');
        }).catch(() => {
            prompt('Salin tautan privat ini:', url);
        });
    }
}

// ------------------------------------------------------------
// 7. UTILITIES
// ------------------------------------------------------------

function formatPeriodeDisplay(periodeStr) {
    if (!periodeStr) return '-';
    const parts = periodeStr.split('-');
    if (parts.length !== 2) return periodeStr;
    const months = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
    const mIdx = parseInt(parts[1], 10) - 1;
    return `${months[mIdx] || parts[1]} ${parts[0]}`;
}

function getInitials(name) {
    if (!name) return '?';
    const parts = name.trim().split(/\s+/);
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return name.substring(0, 2).toUpperCase();
}

function escapeHtml(text) {
    if (!text) return '';
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

function showParentToast(msg, type = 'info') {
    const container = document.getElementById('parent-toast-container');
    if (!container) return;
    const icon = type === 'success'
        ? '<i class="fa-solid fa-circle-check text-emerald-400"></i>'
        : '<i class="fa-solid fa-circle-info text-primary-400"></i>';
    const t = document.createElement('div');
    t.className = 'px-4 py-3 bg-surface-900 text-white text-xs font-semibold rounded-xl shadow-xl flex items-center gap-2 pointer-events-auto animate-slide-up';
    t.innerHTML = `${icon} <span>${escapeHtml(msg)}</span>`;
    container.appendChild(t);
    setTimeout(() => t.remove(), 3500);
}
