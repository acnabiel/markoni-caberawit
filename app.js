/* ============================================================
   APP.JS — AbsensiKu Dashboard Application
   
   Supports:
   - Firebase Realtime Database (RTDB) & Cloud Firestore
   - LocalStorage offline synchronization (100% resilient CRUD)
   - Real-time updates for Attendance (Absensi) & Employees (Karyawan)
   - Interactive ApexCharts with period filters
   - Filterable tables, CSV export, and demo generator
   ============================================================ */

// -----------------------------------------------
// 1. FIREBASE CONFIGURATION & INITIALIZATION
// -----------------------------------------------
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

let db = null;           // Cloud Firestore
let rtdb = null;         // Realtime Database
let activeEngine = null; // 'rtdb', 'firestore', or 'local'
let isFirebaseConnected = false;

try {
    if (typeof firebase !== 'undefined' && firebase.apps) {
        if (!firebase.apps.length) {
            firebase.initializeApp(firebaseConfig);
        }
        // Inisialisasi Realtime Database jika ada databaseURL
        if (typeof firebase.database === 'function' && firebaseConfig.databaseURL) {
            rtdb = firebase.database();
        }
        // Inisialisasi Cloud Firestore
        if (typeof firebase.firestore === 'function') {
            db = firebase.firestore();
        }
    }
} catch (e) {
    console.warn('Firebase init warning:', e);
}


// -----------------------------------------------
// 2. GLOBAL STATE
// -----------------------------------------------
let currentPage = 'dashboard';
let attendanceChart = null;
let userDetailChart = null;
let currentDetailCaberawitId = null;
let currentDetailTab = 'semua';
let currentDetailPencapaianCategory = 'semua';
let showAllDetailAttendance = false;
let allAbsensiData = [];
let allKaryawanData = [];
let displayLimit = 10;
let dashboardStatusFilter = 'semua';
let dashboardScope = 'today';

// State untuk checkbox & bulk delete
let selectedKaryawanIds = new Set();
let lastRenderedKaryawanList = [];
let selectedRekapIds = new Set();
let lastRenderedRekapList = [];
let currentBulkDeleteTarget = null; // 'karyawan' or 'rekap'

// State untuk Mode Absensi Terpadu ('manual' | 'qr' | 'face') & Scanner
let currentAbsensiMode = 'manual';
let availableCameras = [];
let html5QrScanner = null;
let isScannerRunning = false;
let qrSessionToken = 0;
let currentFacingMode = "environment"; // default kamera belakang pada mobile
let selectedCameraId = null;
let scanSoundEnabled = true;
let lastScannedText = null;
let lastScanTimestamp = 0;
const SCAN_COOLDOWN_MS = 2500;
let liveClockInterval = null;
let currentSelectedQRItem = null;

// State untuk Face ID (Pengenalan Wajah)
const FACE_API_MODEL_URL = 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api@1.7.15/model';
const FACE_API_MODEL_FALLBACK_URL = 'https://unpkg.com/@vladmandic/face-api@1.7.15/model';
const FACE_API_FALLBACK_SCRIPT = 'https://unpkg.com/@vladmandic/face-api@1.7.15/dist/face-api.js';
let faceModelsLoaded = false;
let faceModelsLoadingPromise = null;
let faceScriptLoadingPromise = null;
let faceStream = null;
let isFaceCameraRunning = false;
let isFaceInferenceBusy = false;
let faceInferenceErrorCount = 0;
let faceSessionToken = 0;
let absensiModeToken = 0;
let faceFacingMode = 'user'; // default kamera depan untuk Face ID
let currentFaceSubMode = 'scan'; // 'scan' | 'enroll'
let faceDetectTimer = null;
let faceMatcher = null;
let faceInputCanvas = null;
let faceCandidateStreaks = new Map();
let faceCooldownMap = new Map();
const FACE_COOLDOWN_MS = 5000;
const FACE_DUPLICATE_COOLDOWN_MS = 12000;
const FACE_MATCH_THRESHOLD = 0.48;

// State untuk Mode Input Nama Caberawit (Database vs Ketik Mandiri)
let currentAbsenInputMode = 'select'; // 'select' or 'manual'
let currentQuickAbsenMode = 'select';
let currentEditAbsenMode = 'select';

// Submission guards anti double-click / spam submit
let isSubmittingAbsensi = false;
let isSubmittingQuickAbsensi = false;
let isSubmittingJurnal = false;
let isSubmittingRaport = false;


// ----------------------------------------------------
// 2.5 LIVEWIRE REACTIVE ENGINE (No Full-Page Reload)
// ----------------------------------------------------
const LivewireEngine = {
    highlightedRowIds: new Set(),
    debounceTimers: {},

    // Indikator loading shimmer bar per tabel
    startLoading(componentName) {
        const bar = document.getElementById(`livewire-bar-${componentName}`);
        if (bar) bar.classList.add('active');
        const icon = document.getElementById(`livewire-icon-${componentName}`);
        if (icon) icon.classList.add('fa-spin');
    },

    stopLoading(componentName, delay = 350) {
        setTimeout(() => {
            const bar = document.getElementById(`livewire-bar-${componentName}`);
            if (bar) bar.classList.remove('active');
            const icon = document.getElementById(`livewire-icon-${componentName}`);
            if (icon) icon.classList.remove('fa-spin');
        }, delay);
    },

    // Flash highlight baris data baru / data yang baru diedit
    highlightRow(id, duration = 2800) {
        if (!id) return;
        const strId = String(id);
        this.highlightedRowIds.add(strId);

        // Langsung tambahkan class ke elemen yang sudah ter-render jika ada
        const nodes = document.querySelectorAll(`[data-livewire-id="${strId}"]`);
        nodes.forEach(el => el.classList.add('livewire-row-highlight'));

        setTimeout(() => {
            this.highlightedRowIds.delete(strId);
            const activeNodes = document.querySelectorAll(`[data-livewire-id="${strId}"]`);
            activeNodes.forEach(el => el.classList.remove('livewire-row-highlight'));
        }, duration);
    },

    isHighlighted(id) {
        if (!id) return false;
        return this.highlightedRowIds.has(String(id));
    },

    // Animasi baris keluar sebelum dihapus dari DOM
    async animateRowDelete(selectorOrElements) {
        try {
            const elements = typeof selectorOrElements === 'string'
                ? document.querySelectorAll(selectorOrElements)
                : (selectorOrElements instanceof NodeList || Array.isArray(selectorOrElements) ? selectorOrElements : [selectorOrElements]);

            if (!elements || elements.length === 0) return;
            elements.forEach(el => {
                if (el && el.classList) el.classList.add('livewire-row-delete');
            });
            await new Promise(resolve => setTimeout(resolve, 360));
        } catch (e) {
            console.warn('Livewire animateRowDelete error:', e);
        }
    },

    // Debounce reaktif untuk input pencarian (mirip wire:model.debounce)
    debounce(key, fn, delay = 220) {
        if (this.debounceTimers[key]) {
            clearTimeout(this.debounceTimers[key]);
        }
        this.debounceTimers[key] = setTimeout(() => {
            fn();
            delete this.debounceTimers[key];
        }, delay);
    },

    // Refresh tabel spesifik tanpa reload halaman
    refresh(componentName, highlightId = null, action = 'refresh') {
        this.startLoading(componentName);

        if (highlightId && (action === 'create' || action === 'update')) {
            this.highlightRow(highlightId);
        }

        try {
            switch (componentName) {
                case 'dashboard-absensi':
                    renderAttendanceTable();
                    updateStatCards();
                    updateChartData();
                    break;
                case 'absensi-preview':
                    renderInputAbsensiPreviewTable();
                    break;
                case 'rekap':
                    filterRekapData();
                    break;
                case 'karyawan':
                    renderKaryawanTable(allKaryawanData);
                    break;
                case 'jurnal':
                    renderJurnalData();
                    break;
                case 'raport':
                    renderRaportData();
                    break;
                default:
                    console.warn(`Unknown Livewire component: ${componentName}`);
            }
        } finally {
            this.stopLoading(componentName);
        }
    }
};

// Preview Absensi State & Functions
let currentAbsensiPreviewFilter = 'semua';

function setAbsensiPreviewFilter(status) {
    currentAbsensiPreviewFilter = status;
    const filterButtons = {
        'semua': 'btn-prev-filter-semua',
        'Hadir': 'btn-prev-filter-hadir',
        'Izin': 'btn-prev-filter-izin',
        'Sakit': 'btn-prev-filter-sakit',
        'Alpa': 'btn-prev-filter-alpa'
    };

    Object.entries(filterButtons).forEach(([key, btnId]) => {
        const btn = document.getElementById(btnId);
        if (!btn) return;
        if (key.toLowerCase() === status.toLowerCase()) {
            btn.className = 'prev-filter-btn px-2.5 py-1 rounded-lg bg-primary-600 text-white border border-primary-600';
        } else {
            btn.className = 'prev-filter-btn px-2.5 py-1 rounded-lg bg-surface-50 text-surface-600 hover:bg-surface-100 border border-surface-200';
        }
    });

    renderInputAbsensiPreviewTable();
}

function renderInputAbsensiPreviewTable() {
    const tbody = document.getElementById('absensi-preview-table-body');
    const cardList = document.getElementById('absensi-preview-card-list');
    const emptyState = document.getElementById('absensi-preview-empty');
    const countEl = document.getElementById('absensi-preview-count');
    if (!tbody) return;

    const today = formatDateISO(new Date());
    let list = allAbsensiData.filter(item => item.tanggal === today);

    if (currentAbsensiPreviewFilter && currentAbsensiPreviewFilter !== 'semua') {
        list = list.filter(item => (item.status || '').toLowerCase() === currentAbsensiPreviewFilter.toLowerCase());
    }

    const searchInput = document.getElementById('search-absensi-preview');
    const q = (searchInput?.value || '').toLowerCase().trim();
    if (q) {
        list = list.filter(item => (item.nama || '').toLowerCase().includes(q) || (item.keterangan || '').toLowerCase().includes(q));
    }

    if (countEl) countEl.textContent = list.length;

    if (list.length === 0) {
        tbody.innerHTML = '';
        if (cardList) cardList.innerHTML = '';
        if (emptyState) {
            emptyState.classList.remove('hidden');
            emptyState.classList.add('flex');
        }
        return;
    }

    if (emptyState) {
        emptyState.classList.add('hidden');
        emptyState.classList.remove('flex');
    }

    tbody.innerHTML = list.map((item, index) => {
        const isNew = LivewireEngine.isHighlighted(item.id);
        const highlightClass = isNew ? 'livewire-row-highlight' : '';
        return `
        <tr id="prev-row-${item.id}" data-livewire-id="${item.id}" class="hover:bg-surface-50/70 transition-colors ${highlightClass}">
            <td class="px-4 py-2.5 font-medium text-surface-400">${index + 1}</td>
            <td class="px-4 py-2.5 font-semibold text-surface-900">
                <div class="flex items-center gap-2">
                    <div class="w-6 h-6 rounded-full bg-primary-100 text-primary-700 font-bold text-[10px] flex items-center justify-center shrink-0">
                        ${getInitials(item.nama)}
                    </div>
                    <span class="truncate max-w-[130px]">${escapeHtml(item.nama)}</span>
                </div>
            </td>
            <td class="px-4 py-2.5 font-mono text-surface-600">${escapeHtml(item.jam || '-')}</td>
            <td class="px-4 py-2.5">
                <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold badge-${(item.status || '').toLowerCase()}">
                    ${getStatusIcon(item.status)} ${escapeHtml(item.status)}
                </span>
            </td>
            <td class="px-4 py-2.5 text-surface-500 truncate max-w-[120px]">${escapeHtml(item.keterangan || '-')}</td>
            <td class="px-4 py-2.5 text-center">
                <div class="flex items-center justify-center gap-1">
                    <button type="button" onclick="openEditModal('${item.id}')" class="p-1 rounded text-surface-400 hover:text-primary-600 hover:bg-primary-50 transition-colors" title="Edit Absensi">
                        <i class="fa-solid fa-pen-to-square text-[11px]"></i>
                    </button>
                    <button type="button" onclick="deleteAbsensi('${item.id}')" class="p-1 rounded text-surface-400 hover:text-rose-600 hover:bg-rose-50 transition-colors" title="Hapus Absensi">
                        <i class="fa-solid fa-trash-can text-[11px]"></i>
                    </button>
                </div>
            </td>
        </tr>
    `}).join('');

    if (cardList) {
        cardList.innerHTML = list.map(item => {
            const isNew = LivewireEngine.isHighlighted(item.id);
            const highlightClass = isNew ? 'livewire-row-highlight' : '';
            return `
            <div data-livewire-id="${item.id}" class="p-3 flex items-center justify-between gap-2 ${highlightClass}">
                <div class="min-w-0">
                    <p class="text-xs font-bold text-surface-900 truncate">${escapeHtml(item.nama)}</p>
                    <p class="text-[11px] text-surface-400 font-mono">${escapeHtml(item.jam || '-')}</p>
                </div>
                <div class="flex items-center gap-1.5 shrink-0">
                    <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold badge-${(item.status || '').toLowerCase()}">
                        ${getStatusIcon(item.status)} ${escapeHtml(item.status)}
                    </span>
                    <button type="button" onclick="openEditModal('${item.id}')" class="p-1 text-surface-400 hover:text-primary-600" title="Edit">
                        <i class="fa-solid fa-pen-to-square text-xs"></i>
                    </button>
                    <button type="button" onclick="deleteAbsensi('${item.id}')" class="p-1 text-surface-400 hover:text-rose-600" title="Hapus">
                        <i class="fa-solid fa-trash-can text-xs"></i>
                    </button>
                </div>
            </div>
        `}).join('');
    }
}


// -----------------------------------------------
// 3. INITIALIZATION — DOM READY
// -----------------------------------------------
document.addEventListener('DOMContentLoaded', () => {
    setCurrentDate();
    setDefaultFormDate();
    initChart();

    // Muat data lokal
    loadFromLocalStorage();

    // Bersihkan data demo yang tersisa
    cleanupLegacyDemoData(false);

    // Render Livewire Preview Table
    renderInputAbsensiPreviewTable();

    // Coba hubungkan ke Firebase (Realtime Database atau Firestore)
    connectToFirebase();

    // Setup listener reset form absensi
    const attForm = document.getElementById('attendance-form');
    if (attForm) {
        attForm.addEventListener('reset', () => {
            setTimeout(() => {
                resetAbsenFormCaberawit();
                setDefaultFormDate();
            }, 50);
        });
    }

    // Setup input file listener untuk unggah gambar QR fallback
    const qrFileInput = document.getElementById('qr-file-input');
    if (qrFileInput) {
        qrFileInput.addEventListener('change', handleQRImageUpload);
    }

    // Check status banner panduan selamat datang
    const welcomeBanner = document.getElementById('welcome-guide-banner');
    if (welcomeBanner && localStorage.getItem('tpq_guide_banner_dismissed') === 'true') {
        welcomeBanner.classList.add('hidden');
    }
});


// -----------------------------------------------
// 4. FIREBASE AUTO-DETECTION & CONNECTION
// -----------------------------------------------

async function connectToFirebase() {
    updateConnectionBadge('checking', 'Memeriksa Database...');

    // Prioritas 1: Firebase Realtime Database (sesuai URL database user)
    if (rtdb) {
        try {
            console.log('🔄 Mencoba koneksi ke Firebase Realtime Database...');
            const testRef = rtdb.ref('absensi');
            
            // Coba ambil 1 data dengan timeout
            const timeoutPromise = new Promise((_, reject) =>
                setTimeout(() => reject(new Error('timeout')), 4000)
            );
            const fetchPromise = testRef.limitToLast(1).once('value');

            await Promise.race([fetchPromise, timeoutPromise]);

            activeEngine = 'rtdb';
            isFirebaseConnected = true;
            console.log('✅ Terhubung ke Firebase Realtime Database!');
            updateConnectionBadge('connected', 'Firebase Realtime Online');
            updateModalDbInfo('Realtime Database Terhubung', 'Aplikasi berhasil tersambung ke <b>Firebase Realtime Database</b> (absensi-4d9c8). Data tersinkronisasi real-time.', 'emerald');
            
            setupRealtimeDbListeners();
            return;
        } catch (err) {
            console.warn('Realtime Database error:', err.message || err);
            if (err.message && (err.message.includes('Permission denied') || err.message.includes('permission_denied'))) {
                updateConnectionBadge('locked', 'Rules RTDB Terkunci');
                updateModalDbInfo('Aturan Realtime Database Terkunci', 'Firebase Realtime Database aktif, namun tab <b>Rules</b> masih menolak akses.<br><br><b>Perbaikan:</b> Masukkan aturan JSON berikut di tab Rules:<br><code>{\n  "rules": {\n    ".read": true,\n    ".write": true\n  }\n}</code>', 'amber');
                showToast('Rules Realtime Database masih terkunci. Mode lokal aktif.', 'info');
                ensureDataAvailable();
                return;
            }
        }
    }

    // Prioritas 2: Cloud Firestore
    if (db) {
        try {
            console.log('🔄 Mencoba koneksi ke Cloud Firestore...');
            const timeoutPromise = new Promise((_, reject) =>
                setTimeout(() => reject(new Error('timeout')), 4000)
            );
            const fetchPromise = db.collection('absensi').limit(1).get();

            await Promise.race([fetchPromise, timeoutPromise]);

            activeEngine = 'firestore';
            isFirebaseConnected = true;
            console.log('✅ Terhubung ke Cloud Firestore!');
            updateConnectionBadge('connected', 'Firestore Online');
            updateModalDbInfo('Cloud Firestore Terhubung', 'Aplikasi berhasil tersambung ke <b>Cloud Firestore</b>. Data tersinkronisasi real-time.', 'emerald');
            
            setupFirestoreListeners();
            return;
        } catch (err) {
            console.warn('Firestore error:', err.message || err);
        }
    }

    // Fallback: Mode Lokal
    activeEngine = 'local';
    isFirebaseConnected = false;
    updateConnectionBadge('offline', 'Mode Lokal (Penyimpanan Aman)');
    ensureDataAvailable();
}

function updateConnectionBadge(status, text) {
    const badge = document.getElementById('connection-status-badge');
    const dot = document.getElementById('connection-status-dot');
    const label = document.getElementById('connection-status-text');

    if (!badge || !dot || !label) return;

    label.textContent = text;
    badge.className = 'inline-flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold border transition-all shadow-sm active:scale-95 cursor-pointer';
    dot.className = 'w-2 h-2 rounded-full';

    if (status === 'connected') {
        badge.classList.add('bg-emerald-50', 'text-emerald-700', 'border-emerald-200/80', 'hover:bg-emerald-100');
        dot.classList.add('bg-emerald-500', 'animate-pulse');
    } else if (status === 'checking') {
        badge.classList.add('bg-blue-50', 'text-blue-700', 'border-blue-200/80', 'hover:bg-blue-100');
        dot.classList.add('bg-blue-500', 'animate-ping');
    } else if (status === 'locked') {
        badge.classList.add('bg-amber-50', 'text-amber-800', 'border-amber-300', 'hover:bg-amber-100');
        dot.classList.add('bg-amber-500');
    } else {
        badge.classList.add('bg-rose-50', 'text-rose-700', 'border-rose-200', 'hover:bg-rose-100');
        dot.classList.add('bg-rose-500');
    }
}

function updateModalDbInfo(title, desc, color) {
    const statusEl = document.getElementById('modal-db-status');
    const descEl = document.getElementById('modal-db-desc');
    if (statusEl) {
        statusEl.textContent = title;
        statusEl.className = `font-bold text-${color}-600`;
    }
    if (descEl) descEl.innerHTML = desc;
}

async function testFirebaseConnection() {
    showToast('Mengetes ulang koneksi database...', 'info');
    await connectToFirebase();
    if (isFirebaseConnected) {
        showToast('Koneksi berhasil terhubung!', 'success');
        closeModal('modal-connection-info');
    } else {
        showToast('Masih belum terhubung. Pastikan Rules sudah dipublish.', 'error');
    }
}


// -----------------------------------------------
// 5. GLOBAL DEDUPLICATION ENGINE (ANTI-DUPLIKAT)
// -----------------------------------------------

// 1. Deduplikasi Absensi: 1 murid hanya boleh memiliki 1 record absensi per tanggal
function deduplicateAbsensiList(rawList) {
    if (!rawList || !Array.isArray(rawList)) return { uniqueList: [], duplicateIds: [] };
    const seenMap = new Map();
    const duplicateIds = [];

    // Urutkan berdasarkan timestamp terbaru lebih dahulu
    const sorted = [...rawList].sort((a, b) => {
        const tA = Number(a.timestamp) || new Date(`${a.tanggal} ${a.jam || '00:00'}`).getTime() || 0;
        const tB = Number(b.timestamp) || new Date(`${b.tanggal} ${b.jam || '00:00'}`).getTime() || 0;
        return tB - tA;
    });

    sorted.forEach(item => {
        const cleanName = (item.nama || '').trim().toLowerCase();
        const cleanDate = (item.tanggal || '').trim();
        if (!cleanName || !cleanDate) return;

        const key = `${cleanName}_${cleanDate}`;
        if (!seenMap.has(key)) {
            seenMap.set(key, item);
        } else {
            if (item.id) duplicateIds.push(item.id);
        }
    });

    return { uniqueList: Array.from(seenMap.values()), duplicateIds };
}

// 2. Deduplikasi Caberawit: nama tidak boleh duplikat (case-insensitive)
function deduplicateKaryawanList(rawList) {
    if (!rawList || !Array.isArray(rawList)) return { uniqueList: [], duplicateIds: [] };
    const seenMap = new Map();
    const duplicateIds = [];

    rawList.forEach(item => {
        const cleanName = (item.nama || '').trim().toLowerCase();
        if (!cleanName) return;

        if (!seenMap.has(cleanName)) {
            seenMap.set(cleanName, item);
        } else {
            if (item.id) duplicateIds.push(item.id);
        }
    });

    const uniqueList = Array.from(seenMap.values());
    uniqueList.sort((a, b) => (a.nama || '').localeCompare(b.nama || ''));
    return { uniqueList, duplicateIds };
}

// 3. Deduplikasi Jurnal KBM: guru + tanggal + jam + kelas + mapel
function deduplicateJurnalList(rawList) {
    if (!rawList || !Array.isArray(rawList)) return { uniqueList: [], duplicateIds: [] };
    const seenMap = new Map();
    const duplicateIds = [];

    const sorted = [...rawList].sort((a, b) => (Number(b.timestamp) || 0) - (Number(a.timestamp) || 0));

    sorted.forEach(item => {
        const cleanGuru = (item.guru || '').trim().toLowerCase();
        const cleanDate = (item.tanggal || '').trim();
        const cleanJam = (item.jam || '').trim();
        const cleanKelas = (item.kelas || '').trim().toLowerCase();
        const cleanMapel = (item.mapel || '').trim().toLowerCase();
        if (!cleanGuru || !cleanDate) return;

        const key = `${cleanGuru}_${cleanDate}_${cleanJam}_${cleanKelas}_${cleanMapel}`;
        if (!seenMap.has(key)) {
            seenMap.set(key, item);
        } else {
            if (item.id) duplicateIds.push(item.id);
        }
    });

    return { uniqueList: Array.from(seenMap.values()), duplicateIds };
}

// 4. Deduplikasi Raport: nama + periode + mapel
function deduplicateRaportList(rawList) {
    if (!rawList || !Array.isArray(rawList)) return { uniqueList: [], duplicateIds: [] };
    const seenMap = new Map();
    const duplicateIds = [];

    const sorted = [...rawList].sort((a, b) => (Number(b.timestamp) || 0) - (Number(a.timestamp) || 0));

    sorted.forEach(item => {
        const cleanNama = (item.nama || '').trim().toLowerCase();
        const cleanPeriode = (item.periode || '').trim().toLowerCase();
        const cleanMapel = (item.mapel || '').trim().toLowerCase();
        if (!cleanNama) return;

        const key = `${cleanNama}_${cleanPeriode}_${cleanMapel}`;
        if (!seenMap.has(key)) {
            seenMap.set(key, item);
        } else {
            if (item.id) duplicateIds.push(item.id);
        }
    });

    return { uniqueList: Array.from(seenMap.values()), duplicateIds };
}


// -----------------------------------------------
// 6. REALTIME LISTENERS (RTDB & FIRESTORE)
// -----------------------------------------------

function setupRealtimeDbListeners() {
    if (!rtdb) return;

    // 1. Absensi listener dengan auto-deduplikasi
    rtdb.ref('absensi').on('value', (snapshot) => {
        const val = snapshot.val();
        if (val) {
            const rawList = Object.entries(val)
                .map(([id, item]) => ({ id, ...item }))
                .filter(item => !isDemoRecord(item));

            const { uniqueList, duplicateIds } = deduplicateAbsensiList(rawList);
            allAbsensiData = uniqueList;

            // Hapus otomatis sisa data duplikat di Firebase RTDB
            if (duplicateIds.length > 0 && rtdb) {
                duplicateIds.forEach(dupId => {
                    rtdb.ref(`absensi/${dupId}`).remove().catch(() => {});
                });
            }
        } else {
            allAbsensiData = [];
        }
        saveToLocalStorage();
        updateStatCards();
        renderAttendanceTable();
        renderInputAbsensiPreviewTable();
        updateChartData();
        renderRecentScansFeed();
        if (currentPage === 'rekap') filterRekapData();
        refreshCaberawitDetailIfOpen();
        if (typeof scheduleBulkPrivateRaportSnapshotsSync === 'function') scheduleBulkPrivateRaportSnapshotsSync();
    });

    // 2. Karyawan / Caberawit listener dengan auto-deduplikasi
    rtdb.ref('karyawan').on('value', (snapshot) => {
        const val = snapshot.val();
        if (val) {
            const rawList = Object.entries(val)
                .map(([id, item]) => ({ id, ...item }))
                .filter(item => !isDemoRecord(item));

            const { uniqueList, duplicateIds } = deduplicateKaryawanList(rawList);
            allKaryawanData = uniqueList;

            // Hapus otomatis sisa data duplikat di Firebase RTDB
            if (duplicateIds.length > 0 && rtdb) {
                duplicateIds.forEach(dupId => {
                    rtdb.ref(`karyawan/${dupId}`).remove().catch(() => {});
                });
            }
        } else {
            allKaryawanData = [];
        }
        saveKaryawanToLocalStorage();
        renderKaryawanTable(allKaryawanData);
        updateKaryawanDatalist();
        updateQuickQRCaberawitSelect();
        if (typeof populateRaportMuridSelect === 'function') populateRaportMuridSelect();
        if (typeof refreshFaceIDDataUI === 'function') refreshFaceIDDataUI();
        refreshCaberawitDetailIfOpen();
        if (typeof scheduleBulkPrivateRaportSnapshotsSync === 'function') scheduleBulkPrivateRaportSnapshotsSync();
    });
}

function setupFirestoreListeners() {
    if (!db) return;

    // 1. Absensi listener dengan auto-deduplikasi
    db.collection('absensi').onSnapshot((snapshot) => {
        if (!snapshot.empty) {
            const rawList = [];
            snapshot.forEach(doc => {
                const item = { id: doc.id, ...doc.data() };
                if (!isDemoRecord(item)) rawList.push(item);
            });

            const { uniqueList, duplicateIds } = deduplicateAbsensiList(rawList);
            allAbsensiData = uniqueList;

            if (duplicateIds.length > 0 && db) {
                duplicateIds.forEach(dupId => {
                    db.collection('absensi').doc(dupId).delete().catch(() => {});
                });
            }
        } else {
            allAbsensiData = [];
        }
        saveToLocalStorage();
        updateStatCards();
        renderAttendanceTable();
        renderInputAbsensiPreviewTable();
        updateChartData();
        renderRecentScansFeed();
        if (currentPage === 'rekap') filterRekapData();
        refreshCaberawitDetailIfOpen();
        if (typeof scheduleBulkPrivateRaportSnapshotsSync === 'function') scheduleBulkPrivateRaportSnapshotsSync();
    });

    // 2. Karyawan / Caberawit listener dengan auto-deduplikasi
    db.collection('karyawan').onSnapshot((snapshot) => {
        if (!snapshot.empty) {
            const rawList = [];
            snapshot.forEach(doc => {
                const item = { id: doc.id, ...doc.data() };
                if (!isDemoRecord(item)) rawList.push(item);
            });

            const { uniqueList, duplicateIds } = deduplicateKaryawanList(rawList);
            allKaryawanData = uniqueList;

            if (duplicateIds.length > 0 && db) {
                duplicateIds.forEach(dupId => {
                    db.collection('karyawan').doc(dupId).delete().catch(() => {});
                });
            }
        } else {
            allKaryawanData = [];
        }
        saveKaryawanToLocalStorage();
        renderKaryawanTable(allKaryawanData);
        updateKaryawanDatalist();
        updateQuickQRCaberawitSelect();
        if (typeof populateRaportMuridSelect === 'function') populateRaportMuridSelect();
        if (typeof refreshFaceIDDataUI === 'function') refreshFaceIDDataUI();
        refreshCaberawitDetailIfOpen();
        if (typeof scheduleBulkPrivateRaportSnapshotsSync === 'function') scheduleBulkPrivateRaportSnapshotsSync();
    });
}


// -----------------------------------------------
// 6. LOCAL STORAGE PERSISTENCE
// -----------------------------------------------

function saveToLocalStorage() {
    try {
        localStorage.setItem('absensiku_absensi', JSON.stringify(allAbsensiData));
    } catch (e) {}
}

function saveKaryawanToLocalStorage() {
    try {
        localStorage.setItem('absensiku_karyawan', JSON.stringify(allKaryawanData));
    } catch (e) {}
}

function loadFromLocalStorage() {
    try {
        const abs = localStorage.getItem('absensiku_absensi');
        const kar = localStorage.getItem('absensiku_karyawan');
        if (abs) {
            allAbsensiData = JSON.parse(abs).filter(item => !isDemoRecord(item));
        }
        if (kar) {
            const raw = JSON.parse(kar).filter(item => !isDemoRecord(item));
            const seen = new Set();
            allKaryawanData = [];
            raw.forEach(k => {
                const key = (k.nama || '').trim().toLowerCase();
                if (key && !seen.has(key)) {
                    seen.add(key);
                    allKaryawanData.push(k);
                }
            });
        }

        updateStatCards();
        renderAttendanceTable();
        renderInputAbsensiPreviewTable();
        updateChartData();
        renderKaryawanTable(allKaryawanData);
        updateKaryawanDatalist();
        updateQuickQRCaberawitSelect();
        renderRecentScansFeed();
        if (typeof populateRaportMuridSelect === 'function') populateRaportMuridSelect();
        if (typeof refreshFaceIDDataUI === 'function') refreshFaceIDDataUI();
    } catch (e) {}
}

function ensureDataAvailable() {
    cleanupLegacyDemoData(false);
    updateStatCards();
    renderAttendanceTable();
    renderInputAbsensiPreviewTable();
    updateChartData();
    renderKaryawanTable(allKaryawanData);
    updateKaryawanDatalist();
    updateQuickQRCaberawitSelect();
    renderRecentScansFeed();
    if (typeof populateRaportMuridSelect === 'function') populateRaportMuridSelect();
    if (typeof refreshFaceIDDataUI === 'function') refreshFaceIDDataUI();
}


// -----------------------------------------------
// 7. DATA CLEANUP & RESET (NO DEMO DATA)
// -----------------------------------------------

function isDemoRecord(item) {
    if (!item) return false;
    if (typeof item.id === 'string' && (item.id.startsWith('demo-') || item.id.includes('demo'))) return true;
    const dummyNames = [
        'Andi Pratama', 'Budi Santoso', 'Citra Dewi', 'Dian Permata', 'Eka Fitriani',
        'Fajar Nugroho', 'Gita Lestari', 'Hadi Kusuma', 'Indah Sari', 'Joko Widodo'
    ];
    if (item.nama && dummyNames.includes(item.nama.trim())) {
        if (typeof item.id === 'string' && item.id.startsWith('karyawan-')) return true;
    }
    return false;
}

async function cleanupLegacyDemoData(notify = false) {
    const demoAbsensi = allAbsensiData.filter(isDemoRecord);
    const demoKaryawan = allKaryawanData.filter(isDemoRecord);

    allAbsensiData = allAbsensiData.filter(item => !isDemoRecord(item));
    allKaryawanData = allKaryawanData.filter(item => !isDemoRecord(item));

    // Bersihkan juga duplikat peserta jika ada nama yang ganda
    const seenNames = new Set();
    const cleanKaryawan = [];
    const duplicateKaryawanToDelete = [];
    allKaryawanData.forEach(item => {
        const key = (item.nama || '').trim().toLowerCase();
        if (key && !seenNames.has(key)) {
            seenNames.add(key);
            cleanKaryawan.push(item);
        } else {
            duplicateKaryawanToDelete.push(item);
        }
    });
    allKaryawanData = cleanKaryawan;

    saveToLocalStorage();
    saveKaryawanToLocalStorage();
    localStorage.removeItem('absensiku_seeded');

    // Hapus juga sisa data demo & duplikat di Firebase jika terhubung
    if (isFirebaseConnected) {
        if (activeEngine === 'rtdb' && rtdb) {
            demoAbsensi.forEach(item => {
                rtdb.ref(`absensi/${item.id}`).remove().catch(() => {});
            });
            demoKaryawan.forEach(item => {
                rtdb.ref(`karyawan/${item.id}`).remove().catch(() => {});
            });
            duplicateKaryawanToDelete.forEach(item => {
                rtdb.ref(`karyawan/${item.id}`).remove().catch(() => {});
            });
        } else if (activeEngine === 'firestore' && db) {
            demoAbsensi.forEach(item => {
                db.collection('absensi').doc(item.id).delete().catch(() => {});
            });
            demoKaryawan.forEach(item => {
                db.collection('karyawan').doc(item.id).delete().catch(() => {});
            });
            duplicateKaryawanToDelete.forEach(item => {
                db.collection('karyawan').doc(item.id).delete().catch(() => {});
            });
        }
    }

    updateStatCards();
    renderAttendanceTable();
    updateChartData();
    renderKaryawanTable(allKaryawanData);
    updateKaryawanDatalist();
    updateQuickQRCaberawitSelect();
    renderRecentScansFeed();
    if (currentPage === 'rekap') filterRekapData();

    if (notify) {
        showToast('✅ Berhasil membersihkan seluruh data demo!', 'success');
    }
}

async function generateSampleData() {
    showToast('Fitur data demo telah dinonaktifkan sesuai konfigurasi.', 'info');
}

async function clearAllData() {
    if (!confirm('Apakah Anda yakin ingin MENGHAPUS SEMUA data absensi dan peserta caberawit?')) return;

    allAbsensiData = [];
    allKaryawanData = [];
    allRaportData = [];
    selectedKaryawanIds.clear();
    selectedRekapIds.clear();
    localStorage.removeItem('absensiku_absensi');
    localStorage.removeItem('absensiku_karyawan');
    localStorage.removeItem('absensiku_raport');
    localStorage.removeItem('absensiku_seeded');
    if (typeof clearAllLocalScopedRaportSnapshots === 'function') clearAllLocalScopedRaportSnapshots();

    if (isFirebaseConnected) {
        if (activeEngine === 'rtdb' && rtdb) {
            rtdb.ref('absensi').remove().catch(() => {});
            rtdb.ref('karyawan').remove().catch(() => {});
            rtdb.ref('raport').remove().catch(() => {});
            rtdb.ref('raport_shared').remove().catch(() => {});
        } else if (activeEngine === 'firestore' && db) {
            try {
                const absSnap = await db.collection('absensi').get();
                absSnap.forEach(d => d.ref.delete());
                const karSnap = await db.collection('karyawan').get();
                karSnap.forEach(d => d.ref.delete());
                const rapSnap = await db.collection('raport').get();
                rapSnap.forEach(d => d.ref.delete());
                const sharedSnap = await db.collection('raport_shared').get();
                sharedSnap.forEach(d => d.ref.delete());
            } catch (e) {}
        }
    }

    updateStatCards();
    renderAttendanceTable();
    updateChartData();
    renderKaryawanTable([]);
    updateKaryawanDatalist();
    updateQuickQRCaberawitSelect();
    renderRecentScansFeed();
    if (currentPage === 'rekap') filterRekapData();
    updateKaryawanBulkUI();
    updateRekapBulkUI();
    if (typeof renderRaportData === 'function') renderRaportData();

    showToast('Seluruh data berhasil dikosongkan.', 'info');
}


// -----------------------------------------------
// 8. STAT CARDS & COUNTERS
// -----------------------------------------------

function updateStatCards() {
    const today = formatDateISO(new Date());
    const todayData = allAbsensiData.filter(item => item.tanggal === today);

    animateCounter('stat-hadir', todayData.filter(i => i.status === 'Hadir').length);
    animateCounter('stat-izin', todayData.filter(i => i.status === 'Izin').length);
    animateCounter('stat-sakit', todayData.filter(i => i.status === 'Sakit').length);
    animateCounter('stat-alpa', todayData.filter(i => i.status === 'Alpa').length);
}

function animateCounter(elementId, target) {
    const el = document.getElementById(elementId);
    if (!el) return;

    const duration = 600;
    const start = parseInt(el.textContent) || 0;
    const startTime = performance.now();

    function step(currentTime) {
        const elapsed = currentTime - startTime;
        const progress = Math.min(elapsed / duration, 1);
        const eased = 1 - Math.pow(1 - progress, 3);
        el.textContent = Math.round(start + (target - start) * eased);
        if (progress < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
}


// -----------------------------------------------
// 9. APEXCHARTS
// -----------------------------------------------

function initChart() {
    const chartEl = document.getElementById('attendance-chart');
    if (!chartEl) return;

    const options = {
        series: [
            { name: 'Hadir', data: [] },
            { name: 'Izin', data: [] },
            { name: 'Sakit', data: [] },
            { name: 'Alpa', data: [] }
        ],
        chart: {
            type: 'area',
            height: 320,
            fontFamily: 'Inter, system-ui, sans-serif',
            toolbar: { show: true, tools: { download: true, selection: false, zoom: false, zoomin: false, zoomout: false, pan: false, reset: false } },
            animations: { enabled: true, easing: 'easeinout', speed: 500 }
        },
        colors: ['#10b981', '#f59e0b', '#3b82f6', '#ef4444'],
        stroke: { curve: 'smooth', width: 2.5 },
        fill: { type: 'gradient', gradient: { shadeIntensity: 1, opacityFrom: 0.25, opacityTo: 0.05, stops: [0, 90, 100] } },
        dataLabels: { enabled: false },
        xaxis: {
            categories: [],
            labels: { style: { colors: '#64748b', fontSize: '11px', fontWeight: 500 } },
            axisBorder: { show: false },
            axisTicks: { show: false }
        },
        yaxis: {
            labels: {
                style: { colors: '#64748b', fontSize: '11px', fontWeight: 500 },
                formatter: (val) => Math.round(val)
            }
        },
        grid: { borderColor: '#f1f5f9', strokeDashArray: 4, xaxis: { lines: { show: false } }, yaxis: { lines: { show: true } } },
        legend: { position: 'top', horizontalAlign: 'right', fontSize: '12px', fontWeight: 600, labels: { colors: '#475569' }, markers: { radius: 4, width: 10, height: 10 } },
        tooltip: { shared: true, intersect: false, y: { formatter: (val) => `${val} orang` } }
    };

    attendanceChart = new ApexCharts(chartEl, options);
    attendanceChart.render();
}

function updateChart(filter) {
    if (!attendanceChart) return;
    if (!filter) filter = document.getElementById('chart-filter')?.value || 'mingguan';
    const chartData = calculateChartData(filter);

    attendanceChart.updateOptions({
        xaxis: { categories: chartData.labels },
        series: [
            { name: 'Hadir', data: chartData.hadir },
            { name: 'Izin', data: chartData.izin },
            { name: 'Sakit', data: chartData.sakit },
            { name: 'Alpa', data: chartData.alpa }
        ]
    });
}

function updateChartData() {
    const filter = document.getElementById('chart-filter')?.value || 'mingguan';
    updateChart(filter);
}

function calculateChartDataFromRecords(records, filter) {
    const result = { labels: [], hadir: [], izin: [], sakit: [], alpa: [] };
    const source = Array.isArray(records) ? records : [];
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    if (filter === 'harian') {
        for (let i = 6; i >= 0; i--) {
            const date = new Date(today);
            date.setDate(date.getDate() - i);
            const dateStr = formatDateISO(date);
            const dayData = source.filter(item => item.tanggal === dateStr);

            result.labels.push(formatDateShort(date));
            result.hadir.push(dayData.filter(d => d.status === 'Hadir').length);
            result.izin.push(dayData.filter(d => d.status === 'Izin').length);
            result.sakit.push(dayData.filter(d => d.status === 'Sakit').length);
            result.alpa.push(dayData.filter(d => d.status === 'Alpa').length);
        }
    } else if (filter === 'mingguan') {
        for (let w = 3; w >= 0; w--) {
            const weekEnd = new Date(today);
            weekEnd.setDate(weekEnd.getDate() - (w * 7));
            const weekStart = new Date(weekEnd);
            weekStart.setDate(weekStart.getDate() - 6);

            const startStr = formatDateISO(weekStart);
            const endStr = formatDateISO(weekEnd);

            const weekData = source.filter(item => item.tanggal >= startStr && item.tanggal <= endStr);

            result.labels.push(`${formatDateShort(weekStart)} - ${formatDateShort(weekEnd)}`);
            result.hadir.push(weekData.filter(d => d.status === 'Hadir').length);
            result.izin.push(weekData.filter(d => d.status === 'Izin').length);
            result.sakit.push(weekData.filter(d => d.status === 'Sakit').length);
            result.alpa.push(weekData.filter(d => d.status === 'Alpa').length);
        }
    } else if (filter === 'bulanan') {
        const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
        for (let m = 5; m >= 0; m--) {
            const monthDate = new Date(today.getFullYear(), today.getMonth() - m, 1);
            const y = monthDate.getFullYear();
            const mo = String(monthDate.getMonth() + 1).padStart(2, '0');
            const prefix = `${y}-${mo}`;

            const monthData = source.filter(item => item.tanggal && item.tanggal.startsWith(prefix));

            result.labels.push(`${monthNames[monthDate.getMonth()]} ${y}`);
            result.hadir.push(monthData.filter(d => d.status === 'Hadir').length);
            result.izin.push(monthData.filter(d => d.status === 'Izin').length);
            result.sakit.push(monthData.filter(d => d.status === 'Sakit').length);
            result.alpa.push(monthData.filter(d => d.status === 'Alpa').length);
        }
    }
    return result;
}

function calculateChartData(filter) {
    return calculateChartDataFromRecords(allAbsensiData, filter);
}


// -----------------------------------------------
// 10. ATTENDANCE TABLE — DASHBOARD
// -----------------------------------------------

function setDashboardStatusFilter(status) {
    dashboardStatusFilter = status;
    document.querySelectorAll('.dash-filter-btn').forEach(btn => {
        btn.className = 'dash-filter-btn px-2.5 py-1 rounded-lg bg-white text-surface-600 hover:bg-surface-100 border border-surface-200';
    });

    const activeBtn = document.getElementById(`btn-filter-${status.toLowerCase()}`);
    if (activeBtn) {
        activeBtn.className = 'dash-filter-btn px-2.5 py-1 rounded-lg bg-primary-600 text-white border border-primary-600';
    }
    renderAttendanceTable();
}

function setDashboardScope(scope) {
    dashboardScope = scope;
    const subTitle = document.getElementById('table-subtitle');
    if (subTitle) {
        subTitle.textContent = (scope === 'today') ? 'Data kehadiran yang tercatat hari ini' : 'Semua riwayat data kehadiran yang tercatat';
    }
    renderAttendanceTable();
}

function renderAttendanceTable() {
    const tbody = document.getElementById('attendance-table-body');
    const cardList = document.getElementById('attendance-card-list');
    const emptyState = document.getElementById('table-empty');
    const countEl = document.getElementById('table-count');
    if (!tbody) return;

    const today = formatDateISO(new Date());

    let filtered = dashboardScope === 'today'
        ? allAbsensiData.filter(item => item.tanggal === today)
        : [...allAbsensiData];

    if (dashboardStatusFilter !== 'semua') {
        filtered = filtered.filter(item => item.status === dashboardStatusFilter);
    }

    const searchVal = document.getElementById('search-table')?.value?.toLowerCase().trim() || '';
    if (searchVal) {
        filtered = filtered.filter(item => (item.nama || '').toLowerCase().includes(searchVal));
    }

    const displayData = filtered.slice(0, displayLimit);

    if (displayData.length === 0) {
        tbody.innerHTML = '';
        if (cardList) cardList.innerHTML = '';
        emptyState?.classList.remove('hidden');
        emptyState?.classList.add('flex');
        if (countEl) countEl.textContent = '0';
        return;
    }

    emptyState?.classList.add('hidden');
    emptyState?.classList.remove('flex');

    tbody.innerHTML = displayData.map((item, index) => {
        const isNew = LivewireEngine.isHighlighted(item.id);
        const highlightClass = isNew ? 'livewire-row-highlight' : '';
        return `
        <tr id="attendance-row-${item.id}" data-livewire-id="${item.id}" class="group hover:bg-surface-50 transition-colors ${highlightClass}">
            <td class="px-6 py-3.5 text-sm text-surface-400 font-medium">${index + 1}</td>
            <td class="px-6 py-3.5">
                <div class="flex items-center gap-3">
                    <div class="w-8 h-8 rounded-full bg-gradient-to-br from-primary-400 to-primary-600 flex items-center justify-center text-white text-xs font-bold shadow-sm">
                        ${getInitials(item.nama)}
                    </div>
                    <div>
                        <p class="text-sm font-semibold text-surface-800">${escapeHtml(item.nama)}</p>
                        ${item.keterangan ? `<p class="text-[11px] text-surface-400 truncate max-w-[160px]">${escapeHtml(item.keterangan)}</p>` : ''}
                    </div>
                </div>
            </td>
            <td class="px-6 py-3.5 text-sm text-surface-600">${formatDateDisplay(item.tanggal)}</td>
            <td class="px-6 py-3.5 text-sm text-surface-600 font-mono">${item.jam || '-'}</td>
            <td class="px-6 py-3.5">
                <span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold badge-${item.status.toLowerCase()}">
                    ${getStatusIcon(item.status)} ${item.status}
                </span>
            </td>
            <td class="px-6 py-3.5">
                <div class="flex items-center gap-1.5">
                    <button onclick="openEditModal('${item.id}')" class="p-1.5 rounded-lg hover:bg-primary-50 text-surface-400 hover:text-primary-600 transition-colors" title="Edit Absensi">
                        <i class="fa-solid fa-pen-to-square text-xs"></i>
                    </button>
                    <button onclick="deleteAbsensi('${item.id}')" class="p-1.5 rounded-lg hover:bg-rose-50 text-surface-400 hover:text-rose-600 transition-colors" title="Hapus Absensi">
                        <i class="fa-solid fa-trash-can text-xs"></i>
                    </button>
                </div>
            </td>
        </tr>
    `}).join('');

    if (cardList) {
        cardList.innerHTML = displayData.map(item => {
            const isNew = LivewireEngine.isHighlighted(item.id);
            const highlightClass = isNew ? 'livewire-row-highlight' : '';
            return `
            <div data-livewire-id="${item.id}" class="p-3.5 flex items-center justify-between gap-2.5 ${highlightClass}">
                <div class="flex items-center gap-2.5 min-w-0">
                    <div class="w-9 h-9 rounded-full bg-gradient-to-br from-primary-400 to-primary-600 flex items-center justify-center text-white text-xs font-bold shrink-0">
                        ${getInitials(item.nama)}
                    </div>
                    <div class="min-w-0">
                        <p class="text-sm font-semibold text-surface-900 truncate">${escapeHtml(item.nama)}</p>
                        <p class="text-[11px] text-surface-400">${formatDateDisplay(item.tanggal)} • <span class="font-mono">${escapeHtml(item.jam || '-')}</span></p>
                    </div>
                </div>
                <div class="flex items-center gap-1.5 shrink-0">
                    <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-bold badge-${item.status.toLowerCase()}">
                        ${getStatusIcon(item.status)} ${item.status}
                    </span>
                    <button onclick="openEditModal('${item.id}')" class="p-1.5 rounded-lg text-surface-400 hover:text-primary-600 hover:bg-primary-50" title="Edit">
                        <i class="fa-solid fa-pen-to-square text-xs"></i>
                    </button>
                    <button onclick="deleteAbsensi('${item.id}')" class="p-1.5 rounded-lg text-surface-400 hover:text-rose-600 hover:bg-rose-50" title="Hapus">
                        <i class="fa-solid fa-trash-can text-xs"></i>
                    </button>
                </div>
            </div>
        `}).join('');
    }

    if (countEl) countEl.textContent = filtered.length;
}

function loadMoreData() {
    displayLimit += 10;
    renderAttendanceTable();
}

function filterTable(query) {
    LivewireEngine.startLoading('dashboard-absensi');
    LivewireEngine.debounce('filter-dashboard', () => {
        renderAttendanceTable();
        LivewireEngine.stopLoading('dashboard-absensi');
    }, 200);
}


// -----------------------------------------------
// 11. REKAP DATA & CSV EXPORT
// -----------------------------------------------

function filterRekapData() {
    LivewireEngine.startLoading('rekap');
    const startDate = document.getElementById('filter-start')?.value;
    const endDate = document.getElementById('filter-end')?.value;

    let filtered = [...allAbsensiData];
    if (startDate) filtered = filtered.filter(item => item.tanggal >= startDate);
    if (endDate) filtered = filtered.filter(item => item.tanggal <= endDate);

    filtered.sort((a, b) => {
        const tA = Number(a.timestamp) || new Date(`${a.tanggal} ${a.jam || '00:00'}`).getTime() || 0;
        const tB = Number(b.timestamp) || new Date(`${b.tanggal} ${b.jam || '00:00'}`).getTime() || 0;
        return tB - tA;
    });

    renderRekapTable(filtered);
    LivewireEngine.stopLoading('rekap');
}

function renderRekapTable(data) {
    const tbody = document.getElementById('rekap-table-body');
    const cardList = document.getElementById('rekap-card-list');
    const emptyState = document.getElementById('rekap-empty');
    if (!tbody) return;

    lastRenderedRekapList = data || [];

    if (!data || data.length === 0) {
        tbody.innerHTML = '';
        if (cardList) cardList.innerHTML = '';
        emptyState?.classList.remove('hidden');
        emptyState?.classList.add('flex');
        updateRekapBulkUI();
        return;
    }

    emptyState?.classList.add('hidden');
    emptyState?.classList.remove('flex');

    tbody.innerHTML = data.map((item, index) => {
        const isSelected = selectedRekapIds.has(item.id);
        const isNew = LivewireEngine.isHighlighted(item.id);
        const highlightClass = isNew ? 'livewire-row-highlight' : '';
        return `
        <tr class="group hover:bg-surface-50 transition-colors ${isSelected ? 'row-selected' : ''} ${highlightClass}" id="rekap-row-${item.id}" data-livewire-id="${item.id}">
            <td class="w-12 px-4 py-3.5 text-center">
                <input type="checkbox" class="table-checkbox w-4 h-4 rounded text-primary-600 border-surface-300 focus:ring-primary-500 cursor-pointer"
                    data-id="${item.id}"
                    ${isSelected ? 'checked' : ''}
                    onchange="toggleRekapRow('${item.id}', this.checked)" />
            </td>
            <td class="px-6 py-3.5 text-sm text-surface-400 font-medium">${index + 1}</td>
            <td class="px-6 py-3.5">
                <div class="flex items-center gap-3">
                    <div class="w-8 h-8 rounded-full bg-gradient-to-br from-primary-400 to-primary-600 flex items-center justify-center text-white text-xs font-bold shadow-sm">
                        ${getInitials(item.nama)}
                    </div>
                    <span class="text-sm font-semibold text-surface-800">${escapeHtml(item.nama)}</span>
                </div>
            </td>
            <td class="px-6 py-3.5 text-sm text-surface-600">${formatDateDisplay(item.tanggal)}</td>
            <td class="px-6 py-3.5 text-sm text-surface-600 font-mono">${item.jam || '-'}</td>
            <td class="px-6 py-3.5">
                <span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold badge-${item.status.toLowerCase()}">
                    ${getStatusIcon(item.status)} ${item.status}
                </span>
            </td>
            <td class="px-6 py-3.5 text-sm text-surface-500 max-w-[200px] truncate">${escapeHtml(item.keterangan || '-')}</td>
            <td class="px-6 py-3.5">
                <div class="flex items-center gap-1.5">
                    <button onclick="openEditModal('${item.id}')" class="p-1.5 rounded-lg hover:bg-primary-50 text-surface-400 hover:text-primary-600 transition-colors" title="Edit">
                        <i class="fa-solid fa-pen-to-square text-xs"></i>
                    </button>
                    <button onclick="deleteAbsensi('${item.id}')" class="p-1.5 rounded-lg hover:bg-rose-50 text-surface-400 hover:text-rose-600 transition-colors" title="Hapus">
                        <i class="fa-solid fa-trash-can text-xs"></i>
                    </button>
                </div>
            </td>
        </tr>
    `}).join('');

    if (cardList) {
        cardList.innerHTML = data.map(item => {
            const isSelected = selectedRekapIds.has(item.id);
            const isNew = LivewireEngine.isHighlighted(item.id);
            const highlightClass = isNew ? 'livewire-row-highlight' : '';
            return `
            <div data-livewire-id="${item.id}" class="p-3.5 flex items-center justify-between gap-2.5 ${isSelected ? 'row-selected' : ''} ${highlightClass}">
                <div class="flex items-center gap-2.5 min-w-0">
                    <input type="checkbox" class="table-checkbox w-4 h-4 rounded text-primary-600 border-surface-300 shrink-0"
                        data-id="${item.id}" ${isSelected ? 'checked' : ''}
                        onchange="toggleRekapRow('${item.id}', this.checked)" />
                    <div class="min-w-0">
                        <p class="text-sm font-semibold text-surface-900 truncate">${escapeHtml(item.nama)}</p>
                        <p class="text-[11px] text-surface-400">${formatDateDisplay(item.tanggal)} • <span class="font-mono">${escapeHtml(item.jam || '-')}</span></p>
                    </div>
                </div>
                <div class="flex items-center gap-1.5 shrink-0">
                    <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-bold badge-${item.status.toLowerCase()}">
                        ${getStatusIcon(item.status)} ${item.status}
                    </span>
                    <button onclick="openEditModal('${item.id}')" class="p-1.5 rounded-lg text-surface-400 hover:text-primary-600" title="Edit">
                        <i class="fa-solid fa-pen-to-square text-xs"></i>
                    </button>
                    <button onclick="deleteAbsensi('${item.id}')" class="p-1.5 rounded-lg text-surface-400 hover:text-rose-600" title="Hapus">
                        <i class="fa-solid fa-trash-can text-xs"></i>
                    </button>
                </div>
            </div>
        `}).join('');
    }

    updateRekapBulkUI();
}

function toggleSelectAllRekap(master) {
    if (master.checked) {
        lastRenderedRekapList.forEach(r => selectedRekapIds.add(r.id));
    } else {
        lastRenderedRekapList.forEach(r => selectedRekapIds.delete(r.id));
    }
    renderRekapTable(lastRenderedRekapList);
}

function toggleRekapRow(id, isChecked) {
    if (isChecked) {
        selectedRekapIds.add(id);
    } else {
        selectedRekapIds.delete(id);
    }
    const row = document.getElementById(`rekap-row-${id}`);
    if (row) {
        if (isChecked) row.classList.add('row-selected');
        else row.classList.remove('row-selected');
    }
    updateRekapBulkUI();
}

function updateRekapBulkUI() {
    const master = document.getElementById('rekap-select-all');
    const visibleCount = lastRenderedRekapList.length;
    const selectedInVisible = lastRenderedRekapList.filter(r => selectedRekapIds.has(r.id)).length;
    const totalSelected = selectedRekapIds.size;

    if (master) {
        if (visibleCount > 0 && selectedInVisible === visibleCount) {
            master.checked = true;
            master.indeterminate = false;
        } else if (selectedInVisible > 0) {
            master.checked = false;
            master.indeterminate = true;
        } else {
            master.checked = false;
            master.indeterminate = false;
        }
    }

    const badge = document.getElementById('selected-rekap-badge');
    const bulkBar = document.getElementById('rekap-bulk-bar');
    const bulkBarCount = document.getElementById('rekap-bulk-bar-count');
    const deleteBtn = document.getElementById('btn-delete-selected-rekap');

    if (totalSelected > 0) {
        if (badge) badge.textContent = totalSelected;
        if (bulkBarCount) bulkBarCount.textContent = totalSelected;
        if (bulkBar) {
            bulkBar.classList.remove('hidden');
            bulkBar.classList.add('flex');
        }
        if (deleteBtn) {
            deleteBtn.classList.remove('hidden');
            deleteBtn.classList.add('inline-flex');
        }
    } else {
        if (bulkBar) {
            bulkBar.classList.add('hidden');
            bulkBar.classList.remove('flex');
        }
        if (deleteBtn) {
            deleteBtn.classList.add('hidden');
            deleteBtn.classList.remove('inline-flex');
        }
    }
}

function clearRekapSelection() {
    selectedRekapIds.clear();
    renderRekapTable(lastRenderedRekapList);
}

function confirmDeleteSelectedRekap() {
    const count = selectedRekapIds.size;
    if (count === 0) {
        showToast('Pilih setidaknya 1 data absensi terlebih dahulu', 'info');
        return;
    }

    currentBulkDeleteTarget = 'rekap';
    const titleEl = document.getElementById('bulk-modal-title');
    const msgEl = document.getElementById('bulk-modal-message');

    if (titleEl) titleEl.textContent = `Hapus ${count} Data Absensi?`;
    if (msgEl) {
        msgEl.innerHTML = `Apakah Anda yakin ingin menghapus <strong class="text-rose-600">${count} data absensi</strong> yang dipilih dari riwayat?<br><span class="text-[11px] text-surface-400 mt-2 block">Data yang dihapus akan disinkronkan secara permanen ke database.</span>`;
    }

    openModal('modal-confirm-bulk-delete');
}

async function executeDeleteSelectedRekap() {
    const count = selectedRekapIds.size;
    if (count === 0) return;

    const idsToDelete = Array.from(selectedRekapIds);
    const affectedNames = new Set(
        allAbsensiData.filter(d => selectedRekapIds.has(d.id) && d.nama).map(d => d.nama)
    );

    // Animasi Livewire baris keluar bersamaan
    await LivewireEngine.animateRowDelete(idsToDelete.map(id => `#rekap-row-${id}, #attendance-row-${id}, #prev-row-${id}`).join(', '));

    // Hapus dari Firebase jika terhubung
    if (isFirebaseConnected) {
        if (activeEngine === 'rtdb' && rtdb) {
            await Promise.all(idsToDelete.map(id => rtdb.ref(`absensi/${id}`).remove().catch(() => {})));
        } else if (activeEngine === 'firestore' && db) {
            await Promise.all(idsToDelete.map(id => db.collection('absensi').doc(id).delete().catch(() => {})));
        }
    }

    allAbsensiData = allAbsensiData.filter(d => !selectedRekapIds.has(d.id));
    selectedRekapIds.clear();
    saveToLocalStorage();
    affectedNames.forEach(n => {
        if (typeof syncPrivateRaportSnapshotIfTracked === 'function') syncPrivateRaportSnapshotIfTracked(n);
    });

    updateStatCards();
    renderAttendanceTable();
    renderInputAbsensiPreviewTable();
    updateChartData();
    filterRekapData();
    updateRekapBulkUI();

    closeModal('modal-confirm-bulk-delete');
    showToast(`Berhasil menghapus ${count} data absensi!`, 'success');
}


function exportCSV() {
    const startDate = document.getElementById('filter-start')?.value;
    const endDate = document.getElementById('filter-end')?.value;

    let data = [...allAbsensiData];
    if (startDate) data = data.filter(item => item.tanggal >= startDate);
    if (endDate) data = data.filter(item => item.tanggal <= endDate);

    if (data.length === 0) {
        showToast('Tidak ada data absensi untuk diekspor', 'error');
        return;
    }

    data.sort((a, b) => a.tanggal.localeCompare(b.tanggal));

    let csv = 'No,Nama Karyawan,Tanggal,Jam Masuk,Status,Keterangan\n';
    data.forEach((row, i) => {
        csv += `${i + 1},"${(row.nama || '').replace(/"/g, '""')}",${row.tanggal},${row.jam || ''},${row.status},"${(row.keterangan || '').replace(/"/g, '""')}"\n`;
    });

    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Rekap_Absensi_${formatDateISO(new Date())}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    showToast(`Berhasil mengekspor ${data.length} data absensi`, 'success');
}


// -----------------------------------------------
// 12. CRUD OPERATIONS — ABSENSI & CABERAWIT INPUT CONTROLLERS
// -----------------------------------------------

// Helper controller untuk Mode Input Nama Caberawit (Database vs Ketik Mandiri)
function setAbsenInputMode(mode) {
    currentAbsenInputMode = mode;
    const btnDb = document.getElementById('btn-mode-db');
    const btnManual = document.getElementById('btn-mode-manual');
    const wrapDb = document.getElementById('wrapper-db-caberawit');
    const wrapManual = document.getElementById('wrapper-manual-caberawit');
    const selectEl = document.getElementById('select-caberawit-absen');
    const manualInput = document.getElementById('input-nama-manual');
    const hiddenNama = document.getElementById('input-nama');

    if (mode === 'select') {
        if (btnDb) {
            btnDb.className = 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold transition-all duration-200 bg-white text-primary-700 shadow-sm';
        }
        if (btnManual) {
            btnManual.className = 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold transition-all duration-200 text-surface-500 hover:text-surface-800';
        }
        if (wrapDb) wrapDb.classList.remove('hidden');
        if (wrapManual) wrapManual.classList.add('hidden');
        if (hiddenNama && selectEl) {
            hiddenNama.value = (selectEl.value === '__manual__') ? '' : selectEl.value;
        }
    } else {
        if (btnDb) {
            btnDb.className = 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold transition-all duration-200 text-surface-500 hover:text-surface-800';
        }
        if (btnManual) {
            btnManual.className = 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold transition-all duration-200 bg-white text-primary-700 shadow-sm';
        }
        if (wrapDb) wrapDb.classList.add('hidden');
        if (wrapManual) wrapManual.classList.remove('hidden');
        if (hiddenNama && manualInput) {
            hiddenNama.value = manualInput.value.trim();
        }
        if (manualInput) {
            setTimeout(() => manualInput.focus(), 50);
        }
    }
}

function onSelectCaberawitChange(selectEl) {
    if (!selectEl) return;
    const val = selectEl.value;
    const hiddenNama = document.getElementById('input-nama');
    const infoCard = document.getElementById('caberawit-selected-info');
    const nameEl = document.getElementById('selected-info-name');
    const roleEl = document.getElementById('selected-info-role');
    const initialsEl = document.getElementById('selected-info-initials');

    if (val === '__manual__') {
        selectEl.value = '';
        if (hiddenNama) hiddenNama.value = '';
        if (infoCard) infoCard.classList.add('hidden');
        setAbsenInputMode('manual');
        return;
    }

    if (hiddenNama) hiddenNama.value = val;

    if (val) {
        const item = allKaryawanData.find(k => k.nama === val);
        if (infoCard) {
            infoCard.classList.remove('hidden');
            if (nameEl) nameEl.textContent = val;
            if (roleEl) roleEl.textContent = (item && item.jabatan) ? item.jabatan : 'Caberawit';
            if (initialsEl) initialsEl.textContent = val.charAt(0).toUpperCase();
        }
    } else {
        if (infoCard) infoCard.classList.add('hidden');
    }
}

function onManualInputNamaChange(val) {
    const hiddenNama = document.getElementById('input-nama');
    if (hiddenNama) hiddenNama.value = (val || '').trim();
}

function resetAbsenFormCaberawit() {
    const selectEl = document.getElementById('select-caberawit-absen');
    const manualInput = document.getElementById('input-nama-manual');
    const hiddenNama = document.getElementById('input-nama');
    const infoCard = document.getElementById('caberawit-selected-info');

    if (selectEl) selectEl.value = '';
    if (manualInput) manualInput.value = '';
    if (hiddenNama) hiddenNama.value = '';
    if (infoCard) infoCard.classList.add('hidden');

    if (allKaryawanData && allKaryawanData.length > 0) {
        setAbsenInputMode('select');
    } else {
        setAbsenInputMode('manual');
    }
}

// Controller Modal Quick Absensi
function setQuickAbsenInputMode(mode) {
    currentQuickAbsenMode = mode;
    const btnDb = document.getElementById('quick-btn-mode-db');
    const btnManual = document.getElementById('quick-btn-mode-manual');
    const wrapDb = document.getElementById('quick-wrapper-db');
    const wrapManual = document.getElementById('quick-wrapper-manual');
    const selectEl = document.getElementById('quick-select-caberawit');
    const manualInput = document.getElementById('quick-nama-manual');
    const hiddenNama = document.getElementById('quick-nama');

    if (mode === 'select') {
        if (btnDb) btnDb.className = 'px-2.5 py-1 rounded-md font-semibold bg-white text-primary-700 shadow-sm transition-all';
        if (btnManual) btnManual.className = 'px-2.5 py-1 rounded-md font-semibold text-surface-500 hover:text-surface-800 transition-all';
        if (wrapDb) wrapDb.classList.remove('hidden');
        if (wrapManual) wrapManual.classList.add('hidden');
        if (hiddenNama && selectEl) hiddenNama.value = (selectEl.value === '__manual__') ? '' : selectEl.value;
    } else {
        if (btnDb) btnDb.className = 'px-2.5 py-1 rounded-md font-semibold text-surface-500 hover:text-surface-800 transition-all';
        if (btnManual) btnManual.className = 'px-2.5 py-1 rounded-md font-semibold bg-white text-primary-700 shadow-sm transition-all';
        if (wrapDb) wrapDb.classList.add('hidden');
        if (wrapManual) wrapManual.classList.remove('hidden');
        if (hiddenNama && manualInput) hiddenNama.value = manualInput.value.trim();
        if (manualInput) setTimeout(() => manualInput.focus(), 50);
    }
}

function onQuickSelectCaberawitChange(selectEl) {
    if (!selectEl) return;
    const val = selectEl.value;
    const hiddenNama = document.getElementById('quick-nama');
    if (val === '__manual__') {
        selectEl.value = '';
        if (hiddenNama) hiddenNama.value = '';
        setQuickAbsenInputMode('manual');
        return;
    }
    if (hiddenNama) hiddenNama.value = val;
}

function onQuickManualInputNamaChange(val) {
    const hiddenNama = document.getElementById('quick-nama');
    if (hiddenNama) hiddenNama.value = (val || '').trim();
}

// Controller Modal Edit Absensi
function setEditAbsenInputMode(mode) {
    currentEditAbsenMode = mode;
    const btnDb = document.getElementById('edit-btn-mode-db');
    const btnManual = document.getElementById('edit-btn-mode-manual');
    const wrapDb = document.getElementById('edit-wrapper-db');
    const wrapManual = document.getElementById('edit-wrapper-manual');
    const selectEl = document.getElementById('edit-select-caberawit');
    const manualInput = document.getElementById('edit-nama-manual');
    const hiddenNama = document.getElementById('edit-nama');

    if (mode === 'select') {
        if (btnDb) btnDb.className = 'px-2.5 py-1 rounded-md font-semibold bg-white text-primary-700 shadow-sm transition-all';
        if (btnManual) btnManual.className = 'px-2.5 py-1 rounded-md font-semibold text-surface-500 hover:text-surface-800 transition-all';
        if (wrapDb) wrapDb.classList.remove('hidden');
        if (wrapManual) wrapManual.classList.add('hidden');
        if (hiddenNama && selectEl) hiddenNama.value = (selectEl.value === '__manual__') ? '' : selectEl.value;
    } else {
        if (btnDb) btnDb.className = 'px-2.5 py-1 rounded-md font-semibold text-surface-500 hover:text-surface-800 transition-all';
        if (btnManual) btnManual.className = 'px-2.5 py-1 rounded-md font-semibold bg-white text-primary-700 shadow-sm transition-all';
        if (wrapDb) wrapDb.classList.add('hidden');
        if (wrapManual) wrapManual.classList.remove('hidden');
        if (hiddenNama && manualInput) hiddenNama.value = manualInput.value.trim();
        if (manualInput) setTimeout(() => manualInput.focus(), 50);
    }
}

function onEditSelectCaberawitChange(selectEl) {
    if (!selectEl) return;
    const val = selectEl.value;
    const hiddenNama = document.getElementById('edit-nama');
    if (val === '__manual__') {
        selectEl.value = '';
        if (hiddenNama) hiddenNama.value = '';
        setEditAbsenInputMode('manual');
        return;
    }
    if (hiddenNama) hiddenNama.value = val;
}

function onEditManualInputNamaChange(val) {
    const hiddenNama = document.getElementById('edit-nama');
    if (hiddenNama) hiddenNama.value = (val || '').trim();
}

async function handleSubmitAbsensi(event) {
    event.preventDefault();

    let nama = document.getElementById('input-nama') ? document.getElementById('input-nama').value.trim() : '';
    // Jika input-nama belum terisi, coba ambil dari elemen yang sedang aktif
    if (!nama) {
        if (currentAbsenInputMode === 'select') {
            const selectEl = document.getElementById('select-caberawit-absen');
            if (selectEl && selectEl.value && selectEl.value !== '__manual__') {
                nama = selectEl.value.trim();
            }
        } else {
            const manualEl = document.getElementById('input-nama-manual');
            if (manualEl) nama = manualEl.value.trim();
        }
    }

    const tanggal = document.getElementById('input-tanggal').value;
    const jam = document.getElementById('input-jam').value;
    const status = document.getElementById('input-status').value;
    const keterangan = document.getElementById('input-keterangan')?.value.trim() || '';

    if (!nama || !tanggal || !jam || !status) {
        showToast('Mohon lengkapi field wajib!', 'error');
        return;
    }

    const submitBtn = document.getElementById('btn-submit');
    if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin text-xs"></i> Menyimpan...';
    }

    LivewireEngine.startLoading('absensi-preview');
    LivewireEngine.startLoading('dashboard-absensi');

    const newRecord = { nama, tanggal, jam, status, keterangan, timestamp: Date.now() };

    // Simpan ke cloud
    if (isFirebaseConnected) {
        if (activeEngine === 'rtdb' && rtdb) {
            try {
                const newRef = rtdb.ref('absensi').push();
                await newRef.set(newRecord);
                newRecord.id = newRef.key;
            } catch (e) { newRecord.id = 'local-' + Date.now(); }
        } else if (activeEngine === 'firestore' && db) {
            try {
                const docRef = await db.collection('absensi').add(newRecord);
                newRecord.id = docRef.id;
            } catch (e) { newRecord.id = 'local-' + Date.now(); }
        }
    } else {
        newRecord.id = 'local-' + Date.now();
    }

    allAbsensiData.unshift(newRecord);
    saveToLocalStorage();
    if (typeof syncPrivateRaportSnapshotIfTracked === 'function') syncPrivateRaportSnapshotIfTracked(nama);
    LivewireEngine.highlightRow(newRecord.id);
    updateStatCards();
    renderAttendanceTable();
    renderInputAbsensiPreviewTable();
    updateChartData();
    renderRecentScansFeed();
    refreshCaberawitDetailIfOpen();

    document.getElementById('attendance-form').reset();
    resetAbsenFormCaberawit();
    setDefaultFormDate();

    if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = '<i class="fa-solid fa-paper-plane text-xs"></i><span>Simpan Absensi</span>';
    }

    LivewireEngine.stopLoading('absensi-preview');
    LivewireEngine.stopLoading('dashboard-absensi');

    showToast(`✅ Absensi ${nama} (${status}) berhasil dicatat & data tabel diperbarui!`, 'success');
    // TIDAK memanggil navigateTo('dashboard') agar user tetap di halaman ini tanpa reload!
}

async function handleQuickSubmitAbsensi(event) {
    event.preventDefault();

    let nama = document.getElementById('quick-nama') ? document.getElementById('quick-nama').value.trim() : '';
    if (!nama) {
        if (currentQuickAbsenMode === 'select') {
            const qSelect = document.getElementById('quick-select-caberawit');
            if (qSelect && qSelect.value && qSelect.value !== '__manual__') nama = qSelect.value.trim();
        } else {
            const qManual = document.getElementById('quick-nama-manual');
            if (qManual) nama = qManual.value.trim();
        }
    }

    const tanggal = document.getElementById('quick-tanggal').value;
    const jam = document.getElementById('quick-jam').value;
    const status = document.getElementById('quick-status').value;
    const keterangan = document.getElementById('quick-keterangan')?.value.trim() || '';

    if (!nama || !tanggal || !jam || !status) {
        showToast('Mohon isi field wajib!', 'error');
        return;
    }

    LivewireEngine.startLoading('dashboard-absensi');
    LivewireEngine.startLoading('absensi-preview');

    const newRecord = { nama, tanggal, jam, status, keterangan, timestamp: Date.now() };

    if (isFirebaseConnected) {
        if (activeEngine === 'rtdb' && rtdb) {
            try {
                const newRef = rtdb.ref('absensi').push();
                await newRef.set(newRecord);
                newRecord.id = newRef.key;
            } catch (e) { newRecord.id = 'local-' + Date.now(); }
        } else if (activeEngine === 'firestore' && db) {
            try {
                const docRef = await db.collection('absensi').add(newRecord);
                newRecord.id = docRef.id;
            } catch (e) { newRecord.id = 'local-' + Date.now(); }
        }
    } else {
        newRecord.id = 'local-' + Date.now();
    }

    allAbsensiData.unshift(newRecord);
    saveToLocalStorage();
    if (typeof syncPrivateRaportSnapshotIfTracked === 'function') syncPrivateRaportSnapshotIfTracked(nama);

    LivewireEngine.highlightRow(newRecord.id);
    updateStatCards();
    renderAttendanceTable();
    renderInputAbsensiPreviewTable();
    updateChartData();
    renderRecentScansFeed();
    if (currentPage === 'rekap') filterRekapData();
    refreshCaberawitDetailIfOpen();

    LivewireEngine.stopLoading('dashboard-absensi');
    LivewireEngine.stopLoading('absensi-preview');

    closeModal('modal-quick-absensi');
    showToast(`Absensi cepat ${nama} berhasil disimpan!`, 'success');
}

function openQuickAddModal() {
    const today = new Date();
    const dateInput = document.getElementById('quick-tanggal');
    const timeInput = document.getElementById('quick-jam');
    const nameInput = document.getElementById('quick-nama');
    const qSelect = document.getElementById('quick-select-caberawit');
    const qManual = document.getElementById('quick-nama-manual');

    if (dateInput) dateInput.value = formatDateISO(today);
    if (timeInput) timeInput.value = `${String(today.getHours()).padStart(2, '0')}:${String(today.getMinutes()).padStart(2, '0')}`;
    if (nameInput) nameInput.value = '';
    if (qSelect) qSelect.value = '';
    if (qManual) qManual.value = '';

    if (allKaryawanData && allKaryawanData.length > 0) {
        setQuickAbsenInputMode('select');
    } else {
        setQuickAbsenInputMode('manual');
    }

    openModal('modal-quick-absensi');
}

function openEditModal(id) {
    const item = allAbsensiData.find(d => d.id === id);
    if (!item) return;

    document.getElementById('edit-id').value = id;
    document.getElementById('edit-nama').value = item.nama;
    document.getElementById('edit-tanggal').value = item.tanggal;
    document.getElementById('edit-jam').value = item.jam;
    document.getElementById('edit-status').value = item.status;
    const ketEl = document.getElementById('edit-keterangan');
    if (ketEl) ketEl.value = item.keterangan || '';

    const editSelect = document.getElementById('edit-select-caberawit');
    const editManual = document.getElementById('edit-nama-manual');
    const isFoundInDb = allKaryawanData.some(k => k.nama === item.nama);

    if (isFoundInDb && editSelect) {
        setEditAbsenInputMode('select');
        editSelect.value = item.nama;
    } else {
        setEditAbsenInputMode('manual');
        if (editManual) editManual.value = item.nama;
    }

    openModal('modal-edit');
}

async function handleUpdateAbsensi(event) {
    event.preventDefault();

    const id = document.getElementById('edit-id').value;
    let nama = document.getElementById('edit-nama') ? document.getElementById('edit-nama').value.trim() : '';
    if (!nama) {
        if (currentEditAbsenMode === 'select') {
            const eSelect = document.getElementById('edit-select-caberawit');
            if (eSelect && eSelect.value && eSelect.value !== '__manual__') nama = eSelect.value.trim();
        } else {
            const eManual = document.getElementById('edit-nama-manual');
            if (eManual) nama = eManual.value.trim();
        }
    }

    const updatedData = {
        nama: nama,
        tanggal: document.getElementById('edit-tanggal').value,
        jam: document.getElementById('edit-jam').value,
        status: document.getElementById('edit-status').value,
        keterangan: document.getElementById('edit-keterangan')?.value.trim() || '',
        timestamp: Date.now()
    };

    LivewireEngine.startLoading('dashboard-absensi');
    LivewireEngine.startLoading('absensi-preview');
    if (currentPage === 'rekap') LivewireEngine.startLoading('rekap');

    if (isFirebaseConnected) {
        if (activeEngine === 'rtdb' && rtdb) {
            rtdb.ref(`absensi/${id}`).update(updatedData).catch(() => {});
        } else if (activeEngine === 'firestore' && db) {
            db.collection('absensi').doc(id).update(updatedData).catch(() => {});
        }
    }

    const idx = allAbsensiData.findIndex(d => d.id === id);
    const prevNama = idx !== -1 ? allAbsensiData[idx].nama : '';
    if (idx !== -1) allAbsensiData[idx] = { ...allAbsensiData[idx], ...updatedData };
    saveToLocalStorage();
    if (typeof syncPrivateRaportSnapshotIfTracked === 'function') {
        if (prevNama && normalizeStudentNameKey(prevNama) !== normalizeStudentNameKey(nama)) {
            syncPrivateRaportSnapshotIfTracked(prevNama);
        }
        syncPrivateRaportSnapshotIfTracked(nama);
    }

    LivewireEngine.highlightRow(id);
    updateStatCards();
    renderAttendanceTable();
    renderInputAbsensiPreviewTable();
    updateChartData();
    renderRecentScansFeed();
    if (currentPage === 'rekap') filterRekapData();
    refreshCaberawitDetailIfOpen();

    LivewireEngine.stopLoading('dashboard-absensi');
    LivewireEngine.stopLoading('absensi-preview');
    if (currentPage === 'rekap') LivewireEngine.stopLoading('rekap');

    closeModal('modal-edit');
    showToast('Data absensi berhasil diperbarui!', 'success');
}

async function deleteAbsensi(id) {
    const item = allAbsensiData.find(d => d.id === id);
    const nama = item ? item.nama : 'data ini';

    if (!confirm(`Hapus absensi untuk "${nama}"?`)) return;

    // Animasi Livewire row delete sebelum elemen dihapus
    await LivewireEngine.animateRowDelete(`#attendance-row-${id}, #prev-row-${id}, #rekap-row-${id}`);

    if (isFirebaseConnected) {
        if (activeEngine === 'rtdb' && rtdb) {
            rtdb.ref(`absensi/${id}`).remove().catch(() => {});
        } else if (activeEngine === 'firestore' && db) {
            db.collection('absensi').doc(id).delete().catch(() => {});
        }
    }

    allAbsensiData = allAbsensiData.filter(d => d.id !== id);
    selectedRekapIds.delete(id);
    saveToLocalStorage();
    if (item && item.nama && typeof syncPrivateRaportSnapshotIfTracked === 'function') {
        syncPrivateRaportSnapshotIfTracked(item.nama);
    }

    updateStatCards();
    renderAttendanceTable();
    renderInputAbsensiPreviewTable();
    updateChartData();
    renderRecentScansFeed();
    if (currentPage === 'rekap') filterRekapData();
    updateRekapBulkUI();
    refreshCaberawitDetailIfOpen();

    showToast('Data absensi berhasil dihapus', 'success');
}


// -----------------------------------------------
// 13. CRUD OPERATIONS — DATA KARYAWAN
// -----------------------------------------------

function renderKaryawanTable(data) {
    const tbody = document.getElementById('karyawan-table-body');
    const cardList = document.getElementById('karyawan-card-list');
    const emptyState = document.getElementById('karyawan-empty');
    const countEl = document.getElementById('karyawan-count');

    if (!tbody) return;
    lastRenderedKaryawanList = data || [];
    if (countEl) countEl.textContent = data ? data.length : 0;

    if (!data || data.length === 0) {
        tbody.innerHTML = '';
        if (cardList) cardList.innerHTML = '';
        emptyState?.classList.remove('hidden');
        emptyState?.classList.add('flex');
        updateKaryawanBulkUI();
        return;
    }

    emptyState?.classList.add('hidden');
    emptyState?.classList.remove('flex');

    // Desktop Table: Ringkas & Clean (Nama, Kelompok/Kelas, Aksi; Detail lengkap di view detail)
    tbody.innerHTML = data.map((item, index) => {
        const isSelected = selectedKaryawanIds.has(item.id);
        const isNew = LivewireEngine.isHighlighted(item.id);
        const highlightClass = isNew ? 'livewire-row-highlight' : '';
        return `
        <tr class="group hover:bg-surface-50 transition-colors ${isSelected ? 'row-selected' : ''} ${highlightClass}" id="karyawan-row-${item.id}" data-livewire-id="${item.id}">
            <td class="w-12 px-4 py-3.5 text-center">
                <input type="checkbox" class="table-checkbox w-4 h-4 rounded text-primary-600 border-surface-300 focus:ring-primary-500 cursor-pointer"
                    data-id="${item.id}"
                    ${isSelected ? 'checked' : ''}
                    onchange="toggleKaryawanRow('${item.id}', this.checked)" />
            </td>
            <td class="px-5 py-3.5 text-sm text-surface-400 font-medium">${index + 1}</td>
            <td class="px-5 py-3.5">
                <button type="button" onclick="openCaberawitDetail('${item.id}')" class="flex items-center gap-3 text-left group/name">
                    <div class="w-8 h-8 rounded-full bg-gradient-to-br from-indigo-500 to-indigo-700 flex items-center justify-center text-white text-xs font-bold shadow-sm shrink-0">
                        ${getInitials(item.nama)}
                    </div>
                    <span class="text-sm font-semibold text-surface-800 group-hover/name:text-primary-600 transition-colors">${escapeHtml(item.nama)}</span>
                </button>
            </td>
            <td class="px-5 py-3.5">
                <span class="inline-flex items-center px-2.5 py-1 rounded-lg text-xs font-medium bg-surface-100 text-surface-700">
                    ${escapeHtml(item.jabatan || '-')}
                </span>
            </td>
            <td class="px-5 py-3.5">
                <div class="flex items-center justify-end gap-1.5">
                    <button onclick="openCaberawitDetail('${item.id}')" class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-primary-50 hover:bg-primary-100 text-primary-700 text-xs font-semibold transition-colors" title="Lihat Detail Lengkap">
                        <i class="fa-solid fa-eye text-[11px]"></i>
                        <span>Detail</span>
                    </button>
                    <button onclick="openCaberawitQRModal('${item.id}')" class="p-1.5 rounded-lg hover:bg-emerald-50 text-surface-400 hover:text-emerald-600 transition-colors" title="Lihat & Cetak QR Code">
                        <i class="fa-solid fa-qrcode text-xs"></i>
                    </button>
                    <button onclick="openEditKaryawanModal('${item.id}')" class="p-1.5 rounded-lg hover:bg-primary-50 text-surface-400 hover:text-primary-600 transition-colors" title="Edit Data">
                        <i class="fa-solid fa-pen-to-square text-xs"></i>
                    </button>
                    <button onclick="deleteKaryawan('${item.id}')" class="p-1.5 rounded-lg hover:bg-rose-50 text-surface-400 hover:text-rose-600 transition-colors" title="Hapus Data">
                        <i class="fa-solid fa-trash-can text-xs"></i>
                    </button>
                </div>
            </td>
        </tr>
    `}).join('');

    // Mobile Clean Compact Cards: Hanya Nama, Role/Kelas, dan tombol Detail (+ aksi ringkas)
    if (cardList) {
        cardList.innerHTML = data.map(item => {
            const isSelected = selectedKaryawanIds.has(item.id);
            const isNew = LivewireEngine.isHighlighted(item.id);
            const highlightClass = isNew ? 'livewire-row-highlight' : '';
            return `
            <div data-livewire-id="${item.id}" class="p-3.5 flex items-center justify-between gap-2.5 ${isSelected ? 'row-selected' : ''} ${highlightClass}">
                <div class="flex items-center gap-2.5 min-w-0 flex-1">
                    <input type="checkbox" class="table-checkbox w-4 h-4 rounded text-primary-600 border-surface-300 shrink-0"
                        data-id="${item.id}" ${isSelected ? 'checked' : ''}
                        onchange="toggleKaryawanRow('${item.id}', this.checked)" />
                    <button type="button" onclick="openCaberawitDetail('${item.id}')" class="flex items-center gap-2.5 min-w-0 flex-1 text-left">
                        <div class="w-9 h-9 rounded-full bg-gradient-to-br from-indigo-500 to-indigo-700 flex items-center justify-center text-white text-xs font-bold shrink-0">
                            ${getInitials(item.nama)}
                        </div>
                        <div class="min-w-0">
                            <p class="text-sm font-semibold text-surface-900 truncate">${escapeHtml(item.nama)}</p>
                            <p class="text-[11px] text-surface-400 truncate">${escapeHtml(item.jabatan || 'Caberawit')}</p>
                        </div>
                    </button>
                </div>
                <div class="flex items-center gap-1 shrink-0">
                    <button onclick="openCaberawitDetail('${item.id}')" class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-primary-50 text-primary-700 text-xs font-semibold active:scale-95 transition-all" title="Detail">
                        <i class="fa-solid fa-chevron-right text-[10px]"></i> Detail
                    </button>
                    <button onclick="openCaberawitQRModal('${item.id}')" class="p-1.5 rounded-lg text-surface-400 hover:text-emerald-600" title="QR Code">
                        <i class="fa-solid fa-qrcode text-xs"></i>
                    </button>
                </div>
            </div>
        `}).join('');
    }

    updateKaryawanBulkUI();
}

function toggleSelectAllKaryawan(master) {
    if (master.checked) {
        lastRenderedKaryawanList.forEach(k => selectedKaryawanIds.add(k.id));
    } else {
        lastRenderedKaryawanList.forEach(k => selectedKaryawanIds.delete(k.id));
    }
    renderKaryawanTable(lastRenderedKaryawanList);
}

function toggleKaryawanRow(id, isChecked) {
    if (isChecked) {
        selectedKaryawanIds.add(id);
    } else {
        selectedKaryawanIds.delete(id);
    }
    const row = document.getElementById(`karyawan-row-${id}`);
    if (row) {
        if (isChecked) row.classList.add('row-selected');
        else row.classList.remove('row-selected');
    }
    updateKaryawanBulkUI();
}

function updateKaryawanBulkUI() {
    const master = document.getElementById('karyawan-select-all');
    const visibleCount = lastRenderedKaryawanList.length;
    const selectedInVisible = lastRenderedKaryawanList.filter(k => selectedKaryawanIds.has(k.id)).length;
    const totalSelected = selectedKaryawanIds.size;

    if (master) {
        if (visibleCount > 0 && selectedInVisible === visibleCount) {
            master.checked = true;
            master.indeterminate = false;
        } else if (selectedInVisible > 0) {
            master.checked = false;
            master.indeterminate = true;
        } else {
            master.checked = false;
            master.indeterminate = false;
        }
    }

    const badge = document.getElementById('selected-karyawan-badge');
    const bulkBar = document.getElementById('karyawan-bulk-bar');
    const bulkBarCount = document.getElementById('bulk-bar-count');
    const deleteBtn = document.getElementById('btn-delete-selected-karyawan');

    if (totalSelected > 0) {
        if (badge) badge.textContent = totalSelected;
        if (bulkBarCount) bulkBarCount.textContent = totalSelected;
        if (bulkBar) {
            bulkBar.classList.remove('hidden');
            bulkBar.classList.add('flex');
        }
        if (deleteBtn) {
            deleteBtn.classList.remove('hidden');
            deleteBtn.classList.add('inline-flex');
        }
    } else {
        if (bulkBar) {
            bulkBar.classList.add('hidden');
            bulkBar.classList.remove('flex');
        }
        if (deleteBtn) {
            deleteBtn.classList.add('hidden');
            deleteBtn.classList.remove('inline-flex');
        }
    }
}

function clearKaryawanSelection() {
    selectedKaryawanIds.clear();
    renderKaryawanTable(lastRenderedKaryawanList);
}

function confirmDeleteSelectedKaryawan() {
    const count = selectedKaryawanIds.size;
    if (count === 0) {
        showToast('Pilih setidaknya 1 karyawan terlebih dahulu', 'info');
        return;
    }

    currentBulkDeleteTarget = 'karyawan';
    const titleEl = document.getElementById('bulk-modal-title');
    const msgEl = document.getElementById('bulk-modal-message');

    if (titleEl) titleEl.textContent = `Hapus ${count} Karyawan Terpilih?`;
    if (msgEl) {
        msgEl.innerHTML = `Apakah Anda yakin ingin menghapus <strong class="text-rose-600">${count} data karyawan</strong> yang dipilih dari sistem?<br><span class="text-[11px] text-surface-400 mt-2 block">Data yang dihapus akan disinkronkan secara permanen ke database.</span>`;
    }

    openModal('modal-confirm-bulk-delete');
}

async function executeDeleteSelectedKaryawan() {
    const count = selectedKaryawanIds.size;
    if (count === 0) return;

    const idsToDelete = Array.from(selectedKaryawanIds);
    const tokensToDelete = allKaryawanData
        .filter(k => selectedKaryawanIds.has(k.id) && k.raportToken)
        .map(k => k.raportToken);

    // Animasi Livewire baris keluar bersamaan
    await LivewireEngine.animateRowDelete(idsToDelete.map(id => `#karyawan-row-${id}`).join(', '));

    if (isFirebaseConnected) {
        if (activeEngine === 'rtdb' && rtdb) {
            await Promise.all(idsToDelete.map(id => rtdb.ref(`karyawan/${id}`).remove().catch(() => {})));
        } else if (activeEngine === 'firestore' && db) {
            await Promise.all(idsToDelete.map(id => db.collection('karyawan').doc(id).delete().catch(() => {})));
        }
    }

    allKaryawanData = allKaryawanData.filter(k => !selectedKaryawanIds.has(k.id));
    selectedKaryawanIds.clear();
    saveKaryawanToLocalStorage();
    tokensToDelete.forEach(tok => {
        if (typeof deletePrivateRaportSnapshotByToken === 'function') deletePrivateRaportSnapshotByToken(tok);
    });
    if (typeof populateRaportMuridSelect === 'function') populateRaportMuridSelect();
    renderKaryawanTable(allKaryawanData);
    updateKaryawanDatalist();
    updateKaryawanBulkUI();
    refreshFaceIDDataUI();

    closeModal('modal-confirm-bulk-delete');
    showToast(`Berhasil menghapus ${count} data karyawan!`, 'success');
}

async function executeCurrentBulkDelete() {
    if (currentBulkDeleteTarget === 'karyawan') {
        await executeDeleteSelectedKaryawan();
    } else if (currentBulkDeleteTarget === 'rekap') {
        await executeDeleteSelectedRekap();
    }
}


function filterKaryawanTable(query) {
    LivewireEngine.startLoading('karyawan');
    LivewireEngine.debounce('filter-karyawan', () => {
        const q = (query || '').toLowerCase().trim();
        if (!q) {
            renderKaryawanTable(allKaryawanData);
        } else {
            const filtered = allKaryawanData.filter(k =>
                (k.nama || '').toLowerCase().includes(q) ||
                (k.jabatan || '').toLowerCase().includes(q) ||
                (k.email || '').toLowerCase().includes(q) ||
                (k.telepon || '').toLowerCase().includes(q) ||
                (k.namaOrangTua || '').toLowerCase().includes(q)
            );
            renderKaryawanTable(filtered);
        }
        LivewireEngine.stopLoading('karyawan');
    }, 200);
}

function updateKaryawanDatalist() {
    // 1. Datalist untuk autocomplete input mandiri
    const datalist = document.getElementById('karyawan-datalist');
    if (datalist) {
        datalist.innerHTML = allKaryawanData.map(k => `<option value="${escapeHtml(k.nama)}">${escapeHtml(k.jabatan || '')}</option>`).join('');
    }

    // 2. Dropdown Select di Form Input Absensi Baru (Ambil langsung dari database Caberawit)
    const selectAbsen = document.getElementById('select-caberawit-absen');
    const badgeCount = document.getElementById('badge-db-caberawit-count');
    if (badgeCount) {
        badgeCount.textContent = `${allKaryawanData.length} Caberawit terdaftar di database`;
    }

    if (selectAbsen) {
        const currentVal = selectAbsen.value;
        if (allKaryawanData.length === 0) {
            selectAbsen.innerHTML = '<option value="">-- Belum ada data Caberawit di database --</option>';
            setAbsenInputMode('manual');
        } else {
            let optionsHtml = `<option value="">-- Pilih Nama Caberawit (${allKaryawanData.length} terdaftar) --</option>`;
            allKaryawanData.forEach(k => {
                const roleBadge = k.jabatan ? ` (${escapeHtml(k.jabatan)})` : '';
                optionsHtml += `<option value="${escapeHtml(k.nama)}">${escapeHtml(k.nama)}${roleBadge}</option>`;
            });
            optionsHtml += '<option value="__manual__">✏️ + Ketik Nama Mandiri Lainnya...</option>';
            selectAbsen.innerHTML = optionsHtml;

            if (currentVal && allKaryawanData.some(k => k.nama === currentVal)) {
                selectAbsen.value = currentVal;
            }
        }
    }

    // 3. Dropdown Select di Modal Quick Absensi
    const quickSelect = document.getElementById('quick-select-caberawit');
    if (quickSelect) {
        const qVal = quickSelect.value;
        if (allKaryawanData.length === 0) {
            quickSelect.innerHTML = '<option value="">-- Belum ada data Caberawit --</option>';
            setQuickAbsenInputMode('manual');
        } else {
            let qHtml = `<option value="">-- Pilih Nama Caberawit (${allKaryawanData.length} anak) --</option>`;
            allKaryawanData.forEach(k => {
                const roleBadge = k.jabatan ? ` (${escapeHtml(k.jabatan)})` : '';
                qHtml += `<option value="${escapeHtml(k.nama)}">${escapeHtml(k.nama)}${roleBadge}</option>`;
            });
            qHtml += '<option value="__manual__">✏️ + Ketik Nama Mandiri...</option>';
            quickSelect.innerHTML = qHtml;
            if (qVal && allKaryawanData.some(k => k.nama === qVal)) {
                quickSelect.value = qVal;
            }
        }
    }

    // 4. Dropdown Select di Modal Edit Absensi
    const editSelect = document.getElementById('edit-select-caberawit');
    if (editSelect) {
        const eVal = editSelect.value;
        let eHtml = `<option value="">-- Pilih Nama Caberawit dari Database --</option>`;
        allKaryawanData.forEach(k => {
            const roleBadge = k.jabatan ? ` (${escapeHtml(k.jabatan)})` : '';
            eHtml += `<option value="${escapeHtml(k.nama)}">${escapeHtml(k.nama)}${roleBadge}</option>`;
        });
        eHtml += '<option value="__manual__">✏️ + Ketik Nama Mandiri...</option>';
        editSelect.innerHTML = eHtml;
        if (eVal && allKaryawanData.some(k => k.nama === eVal)) {
            editSelect.value = eVal;
        }
    }
}

function showAddKaryawanModal() {
    document.getElementById('karyawan-form').reset();
    openModal('modal-karyawan');
}

let isSubmittingKaryawan = false;

async function handleSubmitKaryawan(event) {
    event.preventDefault();

    if (isSubmittingKaryawan) return;

    const nama = document.getElementById('karyawan-nama')?.value.trim() || '';
    const jabatan = document.getElementById('karyawan-jabatan')?.value.trim() || '';
    const jenisKelamin = document.getElementById('karyawan-gender')?.value || '';
    const tempatLahir = document.getElementById('karyawan-tempat-lahir')?.value.trim() || '';
    const tanggalLahir = document.getElementById('karyawan-tanggal-lahir')?.value || '';
    const namaOrangTua = document.getElementById('karyawan-orangtua')?.value.trim() || '';
    const telepon = document.getElementById('karyawan-telepon')?.value.trim() || '';
    const email = document.getElementById('karyawan-email')?.value.trim() || '';
    const alamat = document.getElementById('karyawan-alamat')?.value.trim() || '';
    const catatan = document.getElementById('karyawan-catatan')?.value.trim() || '';
    const submitBtn = document.querySelector('#karyawan-form button[type="submit"]');

    if (!nama || !jabatan) {
        showToast('Mohon lengkapi nama dan role Caberawit!', 'error');
        return;
    }

    // Cek apakah nama peserta sudah pernah ditambahkan untuk menghindari data duplikat
    const isDuplicate = allKaryawanData.some(k => (k.nama || '').trim().toLowerCase() === nama.toLowerCase());
    if (isDuplicate) {
        showToast(`⚠️ Peserta "${nama}" sudah terdaftar sebelumnya!`, 'warning');
        return;
    }

    isSubmittingKaryawan = true;
    if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin text-xs"></i> Menyimpan...';
    }

    const newKaryawan = {
        nama,
        jabatan,
        jenisKelamin,
        tempatLahir,
        tanggalLahir,
        namaOrangTua,
        telepon,
        email,
        alamat,
        catatan,
        pencapaian: createDefaultPencapaianList(),
        raportToken: generateRaportPrivacyToken(),
        createdAt: Date.now()
    };

    try {
        if (isFirebaseConnected) {
            if (activeEngine === 'rtdb' && rtdb) {
                const newRef = rtdb.ref('karyawan').push();
                newKaryawan.id = newRef.key;
                await newRef.set(newKaryawan);
            } else if (activeEngine === 'firestore' && db) {
                const docRef = await db.collection('karyawan').add(newKaryawan);
                newKaryawan.id = docRef.id;
            }
        } else {
            newKaryawan.id = 'caberawit-' + Date.now();
        }

        // Pastikan hanya masuk 1 kali ke state lokal
        if (!allKaryawanData.some(k => k.id === newKaryawan.id || (k.nama || '').trim().toLowerCase() === nama.toLowerCase())) {
            allKaryawanData.push(newKaryawan);
            allKaryawanData.sort((a, b) => (a.nama || '').localeCompare(b.nama || ''));
        }
        saveKaryawanToLocalStorage();
        if (typeof populateRaportMuridSelect === 'function') populateRaportMuridSelect();
        if (typeof syncPrivateRaportSnapshot === 'function') syncPrivateRaportSnapshot(nama, true);
        LivewireEngine.highlightRow(newKaryawan.id);
        renderKaryawanTable(allKaryawanData);
        updateKaryawanDatalist();
        updateQuickQRCaberawitSelect();
        refreshFaceIDDataUI();

        // Reset form & TUTUP MODAL
        document.getElementById('karyawan-form').reset();
        closeModal('modal-karyawan');
        showToast(`✅ Data Caberawit "${nama}" berhasil disimpan!`, 'success');
    } catch (err) {
        console.error('Error saat menyimpan Caberawit:', err);
        if (!newKaryawan.id) newKaryawan.id = 'caberawit-' + Date.now();
        if (!allKaryawanData.some(k => k.id === newKaryawan.id)) {
            allKaryawanData.push(newKaryawan);
        }
        saveKaryawanToLocalStorage();
        if (typeof populateRaportMuridSelect === 'function') populateRaportMuridSelect();
        if (typeof syncPrivateRaportSnapshot === 'function') syncPrivateRaportSnapshot(nama, true);
        LivewireEngine.highlightRow(newKaryawan.id);
        renderKaryawanTable(allKaryawanData);
        updateKaryawanDatalist();
        updateQuickQRCaberawitSelect();

        document.getElementById('karyawan-form').reset();
        closeModal('modal-karyawan');
        showToast(`Data "${nama}" disimpan (mode lokal).`, 'info');
    } finally {
        isSubmittingKaryawan = false;
        if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.innerHTML = '<i class="fa-solid fa-check text-xs"></i> Simpan Data Caberawit';
        }
    }
}

function openEditKaryawanModal(id) {
    const item = allKaryawanData.find(k => k.id === id);
    if (!item) return;

    document.getElementById('edit-karyawan-id').value = id;
    document.getElementById('edit-karyawan-nama').value = item.nama || '';
    document.getElementById('edit-karyawan-jabatan').value = item.jabatan || '';
    const setVal = (elId, val) => {
        const el = document.getElementById(elId);
        if (el) el.value = val || '';
    };
    setVal('edit-karyawan-gender', item.jenisKelamin);
    setVal('edit-karyawan-tempat-lahir', item.tempatLahir);
    setVal('edit-karyawan-tanggal-lahir', item.tanggalLahir);
    setVal('edit-karyawan-orangtua', item.namaOrangTua);
    setVal('edit-karyawan-telepon', item.telepon);
    setVal('edit-karyawan-email', item.email);
    setVal('edit-karyawan-alamat', item.alamat);
    setVal('edit-karyawan-catatan', item.catatan);

    openModal('modal-edit-karyawan');
}

async function handleUpdateKaryawan(event) {
    event.preventDefault();

    const id = document.getElementById('edit-karyawan-id').value;
    const updated = {
        nama: document.getElementById('edit-karyawan-nama').value.trim(),
        jabatan: document.getElementById('edit-karyawan-jabatan').value.trim(),
        jenisKelamin: document.getElementById('edit-karyawan-gender')?.value || '',
        tempatLahir: document.getElementById('edit-karyawan-tempat-lahir')?.value.trim() || '',
        tanggalLahir: document.getElementById('edit-karyawan-tanggal-lahir')?.value || '',
        namaOrangTua: document.getElementById('edit-karyawan-orangtua')?.value.trim() || '',
        telepon: document.getElementById('edit-karyawan-telepon')?.value.trim() || '',
        email: document.getElementById('edit-karyawan-email')?.value.trim() || '',
        alamat: document.getElementById('edit-karyawan-alamat')?.value.trim() || '',
        catatan: document.getElementById('edit-karyawan-catatan')?.value.trim() || ''
    };

    if (isFirebaseConnected) {
        if (activeEngine === 'rtdb' && rtdb) {
            rtdb.ref(`karyawan/${id}`).update(updated).catch(() => {});
        } else if (activeEngine === 'firestore' && db) {
            db.collection('karyawan').doc(id).update(updated).catch(() => {});
        }
    }

    const idx = allKaryawanData.findIndex(k => k.id === id);
    if (idx !== -1) allKaryawanData[idx] = { ...allKaryawanData[idx], ...updated };
    saveKaryawanToLocalStorage();
    if (typeof populateRaportMuridSelect === 'function') populateRaportMuridSelect();
    if (updated.nama && typeof syncPrivateRaportSnapshotIfTracked === 'function') {
        syncPrivateRaportSnapshotIfTracked(updated.nama);
    }
    LivewireEngine.highlightRow(id);
    renderKaryawanTable(allKaryawanData);
    updateKaryawanDatalist();
    refreshFaceIDDataUI();
    refreshCaberawitDetailIfOpen();

    closeModal('modal-edit-karyawan');
    showToast('Data caberawit berhasil diperbarui!', 'success');
}

async function deleteKaryawan(id) {
    const item = allKaryawanData.find(k => k.id === id);
    const nama = item ? item.nama : 'karyawan ini';

    if (!confirm(`Hapus karyawan "${nama}" dari sistem?`)) return;

    // Animasi Livewire row delete sebelum elemen dihapus
    await LivewireEngine.animateRowDelete('#karyawan-row-' + id);

    if (isFirebaseConnected) {
        if (activeEngine === 'rtdb' && rtdb) {
            rtdb.ref(`karyawan/${id}`).remove().catch(() => {});
        } else if (activeEngine === 'firestore' && db) {
            db.collection('karyawan').doc(id).delete().catch(() => {});
        }
    }

    allKaryawanData = allKaryawanData.filter(k => k.id !== id);
    selectedKaryawanIds.delete(id);
    saveKaryawanToLocalStorage();
    if (item && item.raportToken && typeof deletePrivateRaportSnapshotByToken === 'function') {
        deletePrivateRaportSnapshotByToken(item.raportToken);
    }
    if (typeof populateRaportMuridSelect === 'function') populateRaportMuridSelect();
    renderKaryawanTable(allKaryawanData);
    updateKaryawanDatalist();
    updateKaryawanBulkUI();
    refreshFaceIDDataUI();

    showToast(`Karyawan ${nama} berhasil dihapus`, 'success');
}


// -----------------------------------------------
// 14. NAVIGATION & MODALS
// -----------------------------------------------

function toggleSidebar() {
    const sidebar = document.getElementById('sidebar');
    const overlay = document.getElementById('sidebar-overlay');
    if (!sidebar) return;

    const isOpen = !sidebar.classList.contains('-translate-x-full');
    if (isOpen) {
        sidebar.classList.add('-translate-x-full');
        overlay?.classList.add('opacity-0', 'pointer-events-none');
        overlay?.classList.remove('opacity-100', 'pointer-events-auto');
        document.body.style.overflow = '';
    } else {
        sidebar.classList.remove('-translate-x-full');
        overlay?.classList.remove('opacity-0', 'pointer-events-none');
        overlay?.classList.add('opacity-100', 'pointer-events-auto');
        document.body.style.overflow = 'hidden';
    }
}

function navigateTo(page, subMode = null) {
    // Normalisasi alias halaman scan / face ke menu terpadu absensi
    if (page === 'scan') {
        page = 'absensi';
        subMode = subMode || 'qr';
    } else if (page === 'face') {
        page = 'absensi';
        subMode = subMode || 'face';
    }

    // Jika keluar dari halaman absensi, batalkan pending switch & matikan kamera QR & Face ID
    if (currentPage === 'absensi' && page !== 'absensi') {
        absensiModeToken++;
        stopQRScanner();
        stopFaceIDCamera();
    }

    currentPage = page;
    document.querySelectorAll('.page-section').forEach(s => s.classList.add('hidden'));

    const target = document.getElementById(`section-${page}`);
    if (target) {
        target.classList.remove('hidden');
        target.style.animation = 'none';
        target.offsetHeight;
        target.style.animation = '';
    }

    document.querySelectorAll('.nav-link').forEach(l => l.classList.remove('active'));
    const navKey = page === 'caberawit-detail' ? 'karyawan' : page;
    document.getElementById(`nav-${navKey}`)?.classList.add('active');

    const titles = {
        dashboard: { title: 'Dashboard', subtitle: 'Ringkasan data kehadiran hari ini' },
        absensi: { title: 'Absensi Caberawit', subtitle: 'Pilih mode absensi: Manual, Scan QR, atau Face ID' },
        rekap: { title: 'Rekap Data', subtitle: 'Filter dan kelola data absensi' },
        karyawan: { title: 'Data Caberawit', subtitle: 'Kelola data peserta caberawit terdaftar' },
        'caberawit-detail': { title: 'Detail Caberawit', subtitle: 'Biodata, kehadiran, raport & pencapaian individu' },
        jurnal: { title: 'Jurnal Guru & KBM', subtitle: 'Catatan kegiatan belajar mengajar harian' },
        raport: { title: 'Raport Caberawit', subtitle: 'Evaluasi kekurangan materi & perkembangan murid untuk orang tua' },
        pengaturan: { title: 'Pengaturan', subtitle: 'Konfigurasi sistem & database absensi' }
    };

    const info = titles[page] || titles.dashboard;
    document.getElementById('page-title').textContent = info.title;
    document.getElementById('page-subtitle').textContent = info.subtitle;

    if (page === 'absensi') {
        switchAbsensiMode(subMode || currentAbsensiMode || 'manual');
    } else if (page === 'rekap') {
        filterRekapData();
    } else if (page === 'karyawan') {
        renderKaryawanTable(allKaryawanData);
    } else if (page === 'caberawit-detail') {
        renderCurrentCaberawitDetail();
    } else if (page === 'jurnal') {
        renderJurnalData();
    } else if (page === 'raport') {
        renderRaportData();
        populateRaportMuridSelect();
    }

    const sidebar = document.getElementById('sidebar');
    if (window.innerWidth < 1024 && sidebar && !sidebar.classList.contains('-translate-x-full')) {
        toggleSidebar();
    }
}

async function switchAbsensiMode(mode) {
    const validModes = ['manual', 'qr', 'face'];
    if (!validModes.includes(mode)) mode = 'manual';

    const myToken = ++absensiModeToken;
    const prevMode = currentAbsensiMode;
    currentAbsensiMode = mode;

    // Update mode selector button styles & panel visibility immediately
    validModes.forEach(m => {
        const btn = document.getElementById(`absen-mode-btn-${m}`);
        const panel = document.getElementById(`absensi-panel-${m}`);
        if (btn) {
            if (m === mode) {
                btn.className = 'absen-mode-btn flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-2 px-3 sm:px-4 py-2 rounded-lg text-[11px] sm:text-xs font-bold transition-all bg-white text-primary-700 shadow-sm';
            } else {
                btn.className = 'absen-mode-btn flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-2 px-3 sm:px-4 py-2 rounded-lg text-[11px] sm:text-xs font-semibold transition-all text-surface-600 hover:text-surface-900';
            }
        }
        if (panel) {
            if (m === mode) panel.classList.remove('hidden');
            else panel.classList.add('hidden');
        }
    });

    // Pastikan kamera mode sebelumnya dilepas sepenuhnya sebelum membuka kamera baru (mencegah hardware lock di HP)
    if (prevMode === 'face' && mode !== 'face') {
        stopFaceIDCamera();
    }
    if (prevMode === 'qr' && mode !== 'qr') {
        await stopQRScanner();
    }

    if (myToken !== absensiModeToken || currentPage !== 'absensi') return;

    if (mode === 'manual') {
        renderInputAbsensiPreviewTable();
    } else if (mode === 'qr') {
        await initQRScannerPage();
    } else if (mode === 'face') {
        await initFaceIDMode();
    }
}

// Hentikan kamera Face ID secara aman saat tab browser disembunyikan/berpindah aplikasi
document.addEventListener('visibilitychange', () => {
    if (document.hidden && isFaceCameraRunning) {
        stopFaceIDCamera();
    }
});

function openModal(modalId) {
    const modal = document.getElementById(modalId);
    if (modal) {
        modal.classList.remove('hidden');
        modal.classList.add('modal-open');
        document.body.style.overflow = 'hidden';
    }
}

function closeModal(modalId) {
    const modal = document.getElementById(modalId);
    if (modal) {
        modal.classList.add('hidden');
        modal.classList.remove('modal-open');
        document.body.style.overflow = '';
    }
}

// -----------------------------------------------
// PANDUAN PENGGUNA (ONBOARDING GUIDE HELPER)
// -----------------------------------------------
function switchGuideTab(tabId) {
    const tabs = ['alur', 'menu', 'scan', 'faq'];
    tabs.forEach(tab => {
        const content = document.getElementById(`guide-tab-content-${tab}`);
        const btn = document.getElementById(`guide-tab-btn-${tab}`);
        if (!content || !btn) return;

        if (tab === tabId) {
            content.classList.remove('hidden');
            btn.className = 'guide-tab-btn px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 transition-all duration-200 bg-primary-600 text-white shadow-sm shadow-primary-500/25 shrink-0 active';
        } else {
            content.classList.add('hidden');
            btn.className = 'guide-tab-btn px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 transition-all duration-200 bg-surface-200/60 text-surface-600 hover:bg-surface-200 shrink-0';
        }
    });
}

function dismissWelcomeBanner() {
    const banner = document.getElementById('welcome-guide-banner');
    if (banner) {
        banner.style.transition = 'all 0.3s ease-out';
        banner.style.opacity = '0';
        banner.style.transform = 'translateY(-10px)';
        setTimeout(() => {
            banner.classList.add('hidden');
        }, 300);
    }
    localStorage.setItem('tpq_guide_banner_dismissed', 'true');
}

// -----------------------------------------------
// INTERACTIVE VIDEO TOUR ENGINE (LIVE WALKTHROUGH)
// -----------------------------------------------
let isTourRunning = false;
let currentTourStep = 0;
let isTourPlaying = true;
let tourSpeed = 1.0;
let tourStepElapsed = 0;
let tourInterval = null;
let currentTourTargetElem = null;

const TOUR_STEPS = [
    {
        page: 'dashboard',
        targetSelector: '#section-dashboard .stat-card',
        title: '📊 1. Statistik Kehadiran Real-Time',
        desc: 'Di sinilah rangkuman harian santri: Hadir, Izin, Sakit, atau Alpa. Angka ini bertambah otomatis setiap ada santri yang melakukan absensi.',
        duration: 6500,
        pointerText: '👇 Kartu Statistik Harian'
    },
    {
        page: 'dashboard',
        targetSelector: '#connection-status-badge',
        title: '⚡ 2. Status Cloud & Input Cepat',
        desc: 'Indikator ini memastikan data terhubung ke Firebase. Anda juga bisa mengklik tombol petir "Input Cepat" untuk mencatat kehadiran santri hanya dalam 3 detik!',
        duration: 6000,
        pointerText: '👇 Status & Aksi Cepat'
    },
    {
        page: 'dashboard',
        targetSelector: '#sidebar',
        title: '🧭 3. Bilah Navigasi Menu',
        desc: 'Bilah samping adalah pusat modul sistem: Scan QR, Data Caberawit, Rekap Absensi, Jurnal Guru, hingga Raport Santri dapat diakses dari sini kapan saja.',
        duration: 6000,
        mobileOpenSidebar: true,
        pointerText: '👉 Menu Navigasi'
    },
    {
        page: 'karyawan',
        targetSelector: '#section-karyawan .bg-white',
        title: '👥 4. Data Caberawit & Cetak Kartu QR',
        desc: 'Daftarkan nama santri, kelompok kelas, dan WhatsApp orang tua. Klik ikon QR di samping nama santri untuk mencetak atau mengunduh kartu identitas barcode santri!',
        duration: 7500,
        pointerText: '👇 Manajemen Santri'
    },
    {
        page: 'absensi',
        absensiMode: 'qr',
        targetSelector: '#absen-mode-btn-qr',
        title: '📷 5. Absensi Terpadu (Manual, Scan QR & Face ID)',
        desc: 'Semua mode absensi (Manual, Scan QR Barcode, dan Face ID Wajah) kini digabung dalam satu menu Absensi agar lebih rapi. Pilih mode sesuai kebutuhan!',
        duration: 7000,
        pointerText: '👇 Pilih Mode Absensi'
    },
    {
        page: 'rekap',
        targetSelector: '#section-rekap .bg-white',
        title: '📋 6. Rekapitulasi Data & Ekspor Excel',
        desc: 'Seluruh riwayat kehadiran tersimpan rapi. Anda bisa memfilter berdasarkan tanggal, mengubah data jika ada kekeliruan, atau mengekspor laporan ke file Excel (CSV).',
        duration: 6500,
        pointerText: '👇 Laporan & Ekspor'
    },
    {
        page: 'jurnal',
        targetSelector: '#section-jurnal .stat-card, #section-jurnal .bg-white',
        title: '📖 7. Jurnal Mengajar Guru & KBM Harian',
        desc: 'Setiap selesai KBM, ustadz/ustadzah dapat mencatat materi yang diajarkan (Tilawati/Iqro, Al-Qur\'an, Doa) beserta kendala belajar santri agar pembelajaran terpantau berkesinambungan.',
        duration: 7000,
        pointerText: '👇 Agenda Guru'
    },
    {
        page: 'raport',
        targetSelector: '#section-raport .stat-card, #section-raport .bg-white',
        title: '📜 8. Raport Evaluasi & Kirim WhatsApp',
        desc: 'Evaluasi kekurangan materi santri, unduh raport PDF resmi, atau langsung klik tombol WhatsApp untuk mengirimkan laporan capaian langsung ke nomor HP wali murid!',
        duration: 7500,
        pointerText: '👇 Evaluasi & Raport'
    },
    {
        page: 'dashboard',
        targetSelector: '#section-dashboard',
        title: '🎉 9. Selesai! Selamat Menggunakan Website',
        desc: 'Tur antarmuka telah selesai. Anda sekarang sudah memahami seluruh alur kerja sistem TPQ Al-Washiyyah. Putar kembali video tur ini kapan saja dari tombol "Tur Video"!',
        duration: 5000,
        pointerText: '⭐ Siap Digunakan!'
    }
];

function startInteractiveTour() {
    isTourRunning = true;
    currentTourStep = 0;
    isTourPlaying = true;
    tourStepElapsed = 0;

    // Tutup modal jika sedang terbuka
    document.querySelectorAll('.modal-open').forEach(m => {
        closeModal(m.id);
    });

    const container = document.getElementById('tour-container');
    if (container) {
        container.classList.remove('hidden');
    }

    renderTourStep();
    startTourTimer();

    window.addEventListener('resize', handleTourReposition);
    window.addEventListener('scroll', handleTourReposition, { passive: true });
}

function stopInteractiveTour() {
    isTourRunning = false;
    clearInterval(tourInterval);
    tourInterval = null;

    const container = document.getElementById('tour-container');
    if (container) {
        container.classList.add('hidden');
    }

    const sidebar = document.getElementById('sidebar');
    if (window.innerWidth < 1024 && sidebar && !sidebar.classList.contains('-translate-x-full')) {
        toggleSidebar();
    }

    window.removeEventListener('resize', handleTourReposition);
    window.removeEventListener('scroll', handleTourReposition);

    showToast('Tur panduan selesai.', 'info');
}

function renderTourStep() {
    if (!isTourRunning) return;
    const step = TOUR_STEPS[currentTourStep];
    if (!step) return;

    // Pindah halaman jika diperlukan
    if (currentPage !== step.page) {
        navigateTo(step.page, step.absensiMode || null);
    } else if (step.page === 'absensi' && step.absensiMode && currentAbsensiMode !== step.absensiMode) {
        switchAbsensiMode(step.absensiMode);
    }

    // Tangani drawer sidebar pada smartphone
    const sidebar = document.getElementById('sidebar');
    if (window.innerWidth < 1024 && sidebar) {
        if (step.mobileOpenSidebar && sidebar.classList.contains('-translate-x-full')) {
            toggleSidebar();
        } else if (!step.mobileOpenSidebar && !sidebar.classList.contains('-translate-x-full')) {
            toggleSidebar();
        }
    }

    // Update teks panduan
    const titleEl = document.getElementById('tour-title');
    const descEl = document.getElementById('tour-desc');
    const badgeEl = document.getElementById('tour-step-badge');
    const pointerTextEl = document.querySelector('#tour-pointer-arrow span');
    const totalTimeEl = document.getElementById('tour-time-total');

    if (titleEl) titleEl.textContent = step.title;
    if (descEl) descEl.textContent = step.desc;
    if (badgeEl) badgeEl.textContent = `${currentTourStep + 1} / ${TOUR_STEPS.length}`;
    if (pointerTextEl && step.pointerText) pointerTextEl.textContent = step.pointerText;
    if (totalTimeEl) {
        const sec = Math.round(step.duration / 1000);
        totalTimeEl.textContent = `00:${sec < 10 ? '0' + sec : sec}`;
    }

    // Status tombol navigasi tur
    const prevBtn = document.getElementById('tour-btn-prev');
    const nextBtn = document.getElementById('tour-btn-next');
    if (prevBtn) prevBtn.disabled = (currentTourStep === 0);
    if (nextBtn) {
        nextBtn.innerHTML = currentTourStep === TOUR_STEPS.length - 1
            ? '<span>Selesai</span> <i class="fa-solid fa-check text-xs"></i>'
            : '<span>Berikutnya</span> <i class="fa-solid fa-forward-step text-xs"></i>';
    }

    // Posisikan spotlight dengan sedikit delay agar DOM telah dirender
    setTimeout(() => {
        let target = null;
        if (step.targetSelector) {
            target = document.querySelector(step.targetSelector);
        }
        currentTourTargetElem = target;

        if (target) {
            try {
                target.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' });
            } catch (e) {}
        }
        updateTourSpotlight(target);
    }, 180);

    tourStepElapsed = 0;
    updateTourProgressUI();
}

function updateTourSpotlight(targetElem) {
    const spotlight = document.getElementById('tour-spotlight');
    const dock = document.getElementById('tour-player-dock');
    if (!spotlight || !dock) return;

    if (!targetElem) {
        spotlight.style.width = '240px';
        spotlight.style.height = '140px';
        spotlight.style.top = '30%';
        spotlight.style.left = 'calc(50% - 120px)';
        dock.style.top = 'auto';
        dock.style.bottom = '24px';
        return;
    }

    const rect = targetElem.getBoundingClientRect();
    const pad = 10;
    const top = Math.max(6, rect.top - pad);
    const left = Math.max(6, rect.left - pad);
    const width = Math.min(window.innerWidth - left - 6, Math.max(120, rect.width + pad * 2));
    const height = Math.min(window.innerHeight - top - 6, Math.max(60, rect.height + pad * 2));

    spotlight.style.top = `${top}px`;
    spotlight.style.left = `${left}px`;
    spotlight.style.width = `${width}px`;
    spotlight.style.height = `${height}px`;

    // Pastikan dock kontroler tidak menutupi elemen yang disorot
    const viewportHeight = window.innerHeight;
    if (rect.bottom > viewportHeight - 240) {
        dock.style.bottom = 'auto';
        dock.style.top = '20px';
    } else {
        dock.style.top = 'auto';
        dock.style.bottom = '24px';
    }
}

function handleTourReposition() {
    if (!isTourRunning) return;
    updateTourSpotlight(currentTourTargetElem);
}

function startTourTimer() {
    clearInterval(tourInterval);
    tourInterval = setInterval(() => {
        if (!isTourRunning || !isTourPlaying) return;
        const step = TOUR_STEPS[currentTourStep];
        if (!step) return;

        tourStepElapsed += 80 * tourSpeed;
        updateTourProgressUI();

        if (tourStepElapsed >= step.duration) {
            if (currentTourStep < TOUR_STEPS.length - 1) {
                currentTourStep++;
                renderTourStep();
            } else {
                stopInteractiveTour();
            }
        }
    }, 80);
}

function updateTourProgressUI() {
    const step = TOUR_STEPS[currentTourStep];
    if (!step) return;

    const pct = Math.min(100, (tourStepElapsed / step.duration) * 100);
    const progressBar = document.getElementById('tour-progress-bar');
    if (progressBar) progressBar.style.width = `${pct}%`;

    const currentSec = Math.floor(tourStepElapsed / 1000);
    const timeCurrEl = document.getElementById('tour-time-current');
    if (timeCurrEl) timeCurrEl.textContent = `00:${currentSec < 10 ? '0' + currentSec : currentSec}`;
}

function toggleTourPlayPause() {
    isTourPlaying = !isTourPlaying;
    const icon = document.getElementById('tour-play-icon');
    const label = document.getElementById('tour-play-label');
    const statusEl = document.getElementById('tour-auto-status');

    if (isTourPlaying) {
        if (icon) icon.className = 'fa-solid fa-pause text-xs';
        if (label) label.textContent = 'Jeda';
        if (statusEl) statusEl.textContent = 'Auto-Play Berjalan';
    } else {
        if (icon) icon.className = 'fa-solid fa-play text-xs';
        if (label) label.textContent = 'Lanjut Putar';
        if (statusEl) statusEl.textContent = 'Dijeda (Manual)';
    }
}

function toggleTourSpeed() {
    if (tourSpeed === 1.0) tourSpeed = 1.5;
    else if (tourSpeed === 1.5) tourSpeed = 2.0;
    else tourSpeed = 1.0;

    const btn = document.getElementById('tour-speed-btn');
    if (btn) btn.textContent = `${tourSpeed.toFixed(1)}x Speed`;
    showToast(`Kecepatan tur diubah ke ${tourSpeed.toFixed(1)}x`, 'info');
}

function nextTourStep() {
    if (currentTourStep < TOUR_STEPS.length - 1) {
        currentTourStep++;
        renderTourStep();
    } else {
        stopInteractiveTour();
    }
}

function prevTourStep() {
    if (currentTourStep > 0) {
        currentTourStep--;
        renderTourStep();
    }
}

function showToast(message, type = 'info') {
    const container = document.getElementById('toast-container');
    if (!container) return;

    const icons = { success: 'fa-solid fa-check', error: 'fa-solid fa-xmark', info: 'fa-solid fa-circle-info' };
    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    toast.innerHTML = `
        <div class="toast-icon"><i class="${icons[type] || icons.info} text-sm"></i></div>
        <span class="flex-1">${escapeHtml(message)}</span>
        <button onclick="this.closest('.toast').classList.add('toast-exit'); setTimeout(() => this.closest('.toast')?.remove(), 300);" class="p-1 rounded hover:bg-surface-100 text-surface-400 transition-colors flex-shrink-0">
            <i class="fa-solid fa-xmark text-xs"></i>
        </button>
    `;
    container.appendChild(toast);
    setTimeout(() => {
        toast.classList.add('toast-exit');
        setTimeout(() => toast.remove(), 300);
    }, 4000);
}


// -----------------------------------------------
// 15. UTILITIES
// -----------------------------------------------

function setCurrentDate() {
    const el = document.getElementById('current-date');
    if (el) {
        const today = new Date();
        el.textContent = today.toLocaleDateString('id-ID', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
    }
}

function setDefaultFormDate() {
    const dateInput = document.getElementById('input-tanggal');
    const timeInput = document.getElementById('input-jam');
    const now = new Date();
    if (dateInput) dateInput.value = formatDateISO(now);
    if (timeInput) timeInput.value = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

function formatDateISO(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

function formatDateShort(date) {
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
    return `${date.getDate()} ${months[date.getMonth()]}`;
}

function formatDateDisplay(dateStr) {
    if (!dateStr) return '-';
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
    const parts = dateStr.split('-');
    if (parts.length !== 3) return dateStr;
    return `${parseInt(parts[2])} ${months[parseInt(parts[1]) - 1]} ${parts[0]}`;
}

function getInitials(name) {
    if (!name) return '?';
    const parts = name.trim().split(' ');
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return name.substring(0, 2).toUpperCase();
}

function getStatusIcon(status) {
    const icons = { 'Hadir': '✅', 'Izin': '📋', 'Sakit': '🏥', 'Alpa': '❌' };
    return icons[status] || '•';
}

function escapeHtml(text) {
    if (!text) return '';
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

function formatCurrentTime() {
    const now = new Date();
    return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}


// -----------------------------------------------
// 17. QR CODE SCANNER & ATTENDANCE SYSTEM (MOBILE & DESKTOP)
// -----------------------------------------------

async function initQRScannerPage() {
    const myToken = ++qrSessionToken;
    updateLiveClock();
    if (!liveClockInterval) {
        liveClockInterval = setInterval(updateLiveClock, 1000);
    }

    renderRecentScansFeed();
    updateQuickQRCaberawitSelect();

    // Deteksi daftar kamera yang tersedia di perangkat (Webcam Desktop / Kamera Mobile)
    try {
        if (typeof Html5Qrcode !== 'undefined') {
            const devices = await Html5Qrcode.getCameras();
            if (myToken !== qrSessionToken || currentPage !== 'absensi' || currentAbsensiMode !== 'qr') return;
            availableCameras = devices || [];
            const selectEl = document.getElementById('select-camera-device');
            if (selectEl) {
                selectEl.innerHTML = '';
                if (devices && devices.length > 0) {
                    devices.forEach((device, idx) => {
                        const opt = document.createElement('option');
                        opt.value = device.id;
                        opt.textContent = device.label || `Kamera ${idx + 1}`;
                        selectEl.appendChild(opt);
                    });
                    if (!selectedCameraId) {
                        selectedCameraId = devices[0].id;
                    }
                    selectEl.value = selectedCameraId;
                } else {
                    const opt = document.createElement('option');
                    opt.value = '';
                    opt.textContent = 'Kamera Default';
                    selectEl.appendChild(opt);
                }
            }
        }
    } catch (err) {
        console.warn('Deteksi kamera info:', err);
    }

    if (myToken !== qrSessionToken || currentPage !== 'absensi' || currentAbsensiMode !== 'qr') return;

    // Jalankan kamera scanner secara otomatis jika belum berjalan
    if (!isScannerRunning) {
        await startQRScanner(myToken);
    }
}

async function startQRScanner(existingToken = null) {
    if (typeof Html5Qrcode === 'undefined') {
        showToast('Library pemindai QR belum siap.', 'error');
        return;
    }

    const myToken = existingToken !== null ? existingToken : ++qrSessionToken;
    const placeholder = document.getElementById('scanner-placeholder');
    const overlay = document.getElementById('scanner-overlay');
    const statusBadge = document.getElementById('scanner-status-badge');
    const btnToggle = document.getElementById('btn-toggle-camera');

    try {
        if (!html5QrScanner) {
            html5QrScanner = new Html5Qrcode("qr-reader");
        }

        if (statusBadge) {
            statusBadge.textContent = 'Mengaktifkan kamera...';
            statusBadge.className = 'text-xs font-semibold text-blue-600 animate-pulse';
        }

        const qrConfig = {
            fps: 15,
            qrbox: function(viewfinderWidth, viewfinderHeight) {
                const minEdge = Math.min(viewfinderWidth, viewfinderHeight);
                const boxSize = Math.max(180, Math.floor(minEdge * 0.72));
                return { width: boxSize, height: boxSize };
            },
            aspectRatio: 1.0
        };

        const cameraConfig = selectedCameraId 
            ? selectedCameraId 
            : { facingMode: currentFacingMode };

        await html5QrScanner.start(
            cameraConfig,
            qrConfig,
            onQRScanSuccess,
            onQRScanError
        );

        // Jika mode sudah berpindah saat kamera masih dalam proses startup, segera hentikan kamera QR
        if (myToken !== qrSessionToken || currentPage !== 'absensi' || currentAbsensiMode !== 'qr') {
            try { await html5QrScanner.stop(); } catch (e) {}
            isScannerRunning = false;
            return;
        }

        isScannerRunning = true;
        if (placeholder) placeholder.classList.add('hidden');
        if (overlay) overlay.classList.remove('hidden');
        if (statusBadge) {
            statusBadge.textContent = 'Memindai...';
            statusBadge.className = 'text-xs font-semibold text-emerald-600 animate-pulse';
        }
        if (btnToggle) {
            btnToggle.innerHTML = '<i id="btn-toggle-camera-icon" class="fa-solid fa-stop text-xs"></i><span id="btn-toggle-camera-text">Hentikan Kamera</span>';
            btnToggle.className = 'flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-rose-600 hover:bg-rose-700 active:scale-[0.98] text-white text-xs sm:text-sm font-semibold rounded-xl shadow-lg shadow-rose-500/25 transition-all';
        }
    } catch (err) {
        if (myToken !== qrSessionToken) return;
        console.warn('Kamera scanner start warning:', err);
        isScannerRunning = false;
        if (placeholder) placeholder.classList.remove('hidden');
        if (overlay) overlay.classList.add('hidden');
        if (statusBadge) {
            statusBadge.textContent = 'Kamera Dimatikan / Butuh Izin';
            statusBadge.className = 'text-xs font-semibold text-surface-400';
        }
        if (btnToggle) {
            btnToggle.innerHTML = '<i id="btn-toggle-camera-icon" class="fa-solid fa-play text-xs"></i><span id="btn-toggle-camera-text">Nyalakan Kamera</span>';
            btnToggle.className = 'flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 active:scale-[0.98] text-white text-xs sm:text-sm font-semibold rounded-xl shadow-lg shadow-emerald-500/25 transition-all';
        }
    }
}

async function stopQRScanner() {
    qrSessionToken++;
    if (html5QrScanner && isScannerRunning) {
        try {
            await Promise.race([
                html5QrScanner.stop(),
                new Promise(resolve => setTimeout(resolve, 1500))
            ]);
        } catch (e) {
            console.warn('Stop QR scanner warning:', e);
        }
    }
    isScannerRunning = false;

    const placeholder = document.getElementById('scanner-placeholder');
    const overlay = document.getElementById('scanner-overlay');
    const statusBadge = document.getElementById('scanner-status-badge');
    const btnToggle = document.getElementById('btn-toggle-camera');

    if (placeholder) placeholder.classList.remove('hidden');
    if (overlay) overlay.classList.add('hidden');
    if (statusBadge) {
        statusBadge.textContent = 'Kamera Dimatikan';
        statusBadge.className = 'text-xs font-semibold text-surface-400';
    }
    if (btnToggle) {
        btnToggle.innerHTML = '<i id="btn-toggle-camera-icon" class="fa-solid fa-play text-xs"></i><span id="btn-toggle-camera-text">Nyalakan Kamera</span>';
        btnToggle.className = 'flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 active:scale-[0.98] text-white text-xs sm:text-sm font-semibold rounded-xl shadow-lg shadow-emerald-500/25 transition-all';
    }
}

async function toggleQRScanner() {
    if (isScannerRunning) {
        await stopQRScanner();
    } else {
        await startQRScanner();
    }
}

async function switchCameraFacing() {
    currentFacingMode = (currentFacingMode === 'environment') ? 'user' : 'environment';
    selectedCameraId = null;
    if (isScannerRunning) {
        await stopQRScanner();
        await startQRScanner();
    }
    showToast(`Mengalihkan lensa (${currentFacingMode === 'environment' ? 'Belakang' : 'Depan'})...`, 'info');
}

async function onCameraDeviceSelected(cameraId) {
    selectedCameraId = cameraId;
    if (isScannerRunning) {
        await stopQRScanner();
        await startQRScanner();
    }
}

function toggleScanSound() {
    scanSoundEnabled = !scanSoundEnabled;
    const icon = document.getElementById('sound-icon');
    const faceIcon = document.getElementById('face-sound-icon');
    const text = document.getElementById('sound-text');
    const cls = scanSoundEnabled ? 'fa-solid fa-volume-high text-xs text-emerald-600' : 'fa-solid fa-volume-xmark text-xs text-surface-400';
    if (icon) icon.className = cls;
    if (faceIcon) faceIcon.className = cls;
    if (text) text.textContent = scanSoundEnabled ? 'Suara Aktif' : 'Suara Hening';
    showToast(scanSoundEnabled ? 'Suara scanner diaktifkan' : 'Suara scanner dimatikan', 'info');
}

function playScanBeep(type = 'success') {
    if (!scanSoundEnabled) return;
    try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain);
        gain.connect(ctx.destination);

        if (type === 'success') {
            osc.type = 'sine';
            osc.frequency.setValueAtTime(880, ctx.currentTime);
            osc.frequency.exponentialRampToValueAtTime(1320, ctx.currentTime + 0.12);
            gain.gain.setValueAtTime(0.28, ctx.currentTime);
            gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.22);
            osc.start();
            osc.stop(ctx.currentTime + 0.22);
        } else {
            osc.type = 'triangle';
            osc.frequency.setValueAtTime(440, ctx.currentTime);
            gain.gain.setValueAtTime(0.25, ctx.currentTime);
            gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.28);
            osc.start();
            osc.stop(ctx.currentTime + 0.28);
        }
    } catch (e) {}
}

function updateFeedbackBanner(prefix, defaultIconClass, type, title, desc, badgeText) {
    const box = document.getElementById(`${prefix}-feedback-box`);
    const icon = document.getElementById(`${prefix}-feedback-icon`);
    const titleEl = document.getElementById(`${prefix}-feedback-title`);
    const descEl = document.getElementById(`${prefix}-feedback-desc`);
    const badgeEl = document.getElementById(`${prefix}-feedback-badge`);

    if (titleEl) titleEl.textContent = title;
    if (descEl) descEl.textContent = desc;

    if (badgeEl) {
        if (badgeText) {
            badgeEl.textContent = badgeText;
            badgeEl.classList.remove('hidden');
        } else {
            badgeEl.classList.add('hidden');
        }
    }

    if (box && icon && badgeEl) {
        if (type === 'success') {
            box.className = 'p-4 mx-4 sm:mx-6 mb-6 rounded-2xl bg-emerald-50/90 border border-emerald-200 transition-all duration-300 ring-2 ring-emerald-500/20';
            icon.className = 'w-10 h-10 rounded-xl bg-emerald-500 text-white flex items-center justify-center text-lg shrink-0 shadow-sm';
            icon.innerHTML = '<i class="fa-solid fa-check"></i>';
            badgeEl.className = 'px-2.5 py-1 rounded-lg text-xs font-bold bg-emerald-100 text-emerald-800 shrink-0';
        } else if (type === 'warning') {
            box.className = 'p-4 mx-4 sm:mx-6 mb-6 rounded-2xl bg-amber-50/90 border border-amber-200 transition-all duration-300 ring-2 ring-amber-500/20';
            icon.className = 'w-10 h-10 rounded-xl bg-amber-500 text-white flex items-center justify-center text-lg shrink-0 shadow-sm';
            icon.innerHTML = '<i class="fa-solid fa-triangle-exclamation"></i>';
            badgeEl.className = 'px-2.5 py-1 rounded-lg text-xs font-bold bg-amber-100 text-amber-800 shrink-0';
        } else {
            box.className = 'p-4 mx-4 sm:mx-6 mb-6 rounded-2xl bg-surface-50 border border-surface-200 transition-all duration-300';
            icon.className = 'w-10 h-10 rounded-xl bg-indigo-100 text-indigo-600 flex items-center justify-center text-lg shrink-0';
            icon.innerHTML = `<i class="${defaultIconClass}"></i>`;
            badgeEl.classList.add('hidden');
        }
    }
}

function updateScanFeedback(type, title, desc, badgeText) {
    updateFeedbackBanner('scan', 'fa-solid fa-qrcode', type, title, desc, badgeText);
}

function updateFaceFeedback(type, title, desc, badgeText) {
    updateFeedbackBanner('face', 'fa-solid fa-face-smile', type, title, desc, badgeText);
}

function onQRScanError(errorMessage) {
    // Normal frame scanner misses are handled quietly without clogging UI
}

function onQRScanSuccess(decodedText, decodedResult) {
    const now = Date.now();
    if (lastScannedText === decodedText && (now - lastScanTimestamp) < SCAN_COOLDOWN_MS) {
        return;
    }
    lastScannedText = decodedText;
    lastScanTimestamp = now;

    processAttendanceScan(decodedText);
}

function parseScannedQR(text) {
    if (!text || typeof text !== 'string') return null;
    const trimmed = text.trim();
    let nama = '';
    let role = '';
    let caberawitId = '';

    // Coba parsing JSON format aplikasi
    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
        try {
            const parsed = JSON.parse(trimmed);
            if (parsed.nama) nama = parsed.nama;
            if (parsed.role || parsed.jabatan) role = parsed.role || parsed.jabatan;
            if (parsed.id) caberawitId = parsed.id;
        } catch (e) {}
    }

    // Jika bukan JSON atau tidak ada nama, coba cocokan dengan ID atau Nama di allKaryawanData
    if (!nama) {
        const matchedById = allKaryawanData.find(k => k.id === trimmed);
        if (matchedById) {
            nama = matchedById.nama;
            role = matchedById.jabatan;
            caberawitId = matchedById.id;
        } else {
            const matchedByName = allKaryawanData.find(k => (k.nama || '').trim().toLowerCase() === trimmed.toLowerCase());
            if (matchedByName) {
                nama = matchedByName.nama;
                role = matchedByName.jabatan;
                caberawitId = matchedByName.id;
            } else {
                nama = trimmed;
            }
        }
    }

    return { nama, role, caberawitId };
}

/**
 * Mencatat absensi otomatis (dipakai bersama oleh Scan QR dan Face ID).
 * @returns {Promise<{ok: boolean, duplicate?: boolean, nowTime?: string, today?: string}>}
 */
async function recordAutoAttendance(nama, role, sourceLabel, caberawitId = '') {
    const today = formatDateISO(new Date());
    const nowTime = formatCurrentTime();

    const alreadyAttended = allAbsensiData.some(item =>
        (item.nama || '').trim().toLowerCase() === nama.trim().toLowerCase() &&
        item.tanggal === today
    );

    if (alreadyAttended) {
        return { ok: false, duplicate: true, today };
    }

    const recordId = `abs_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const newRecord = {
        id: recordId,
        nama: nama,
        tanggal: today,
        jam: nowTime,
        status: 'Hadir',
        keterangan: sourceLabel,
        timestamp: Date.now()
    };

    try {
        if (isFirebaseConnected) {
            if (activeEngine === 'rtdb' && rtdb) {
                await rtdb.ref(`absensi/${recordId}`).set(newRecord);
            } else if (activeEngine === 'firestore' && db) {
                await db.collection('absensi').doc(recordId).set(newRecord);
            }
        }
    } catch (err) {
        console.warn('Firebase attendance sync warning:', err);
    }

    allAbsensiData.unshift(newRecord);
    saveToLocalStorage();

    // Jika peserta belum ada di daftar Caberawit, otomatis daftarkan ke master Caberawit
    const existsInRoster = allKaryawanData.some(k => (k.nama || '').trim().toLowerCase() === nama.trim().toLowerCase());
    if (!existsInRoster) {
        const newCaberawit = {
            id: caberawitId || `caberawit_${Date.now()}`,
            nama: nama,
            jabatan: role || 'Peserta Caberawit',
            email: '',
            telepon: '',
            raportToken: generateRaportPrivacyToken()
        };
        allKaryawanData.push(newCaberawit);
        saveKaryawanToLocalStorage();
        if (isFirebaseConnected) {
            if (activeEngine === 'rtdb' && rtdb) {
                rtdb.ref(`karyawan/${newCaberawit.id}`).set(newCaberawit).catch(() => {});
            } else if (activeEngine === 'firestore' && db) {
                db.collection('karyawan').doc(newCaberawit.id).set(newCaberawit).catch(() => {});
            }
        }
        renderKaryawanTable(allKaryawanData);
        updateKaryawanDatalist();
        updateQuickQRCaberawitSelect();
        refreshFaceIDDataUI();
        if (typeof populateRaportMuridSelect === 'function') populateRaportMuridSelect();
    }

    if (typeof syncPrivateRaportSnapshotIfTracked === 'function') {
        syncPrivateRaportSnapshotIfTracked(nama);
    }

    updateStatCards();
    renderAttendanceTable();
    renderInputAbsensiPreviewTable();
    updateChartData();
    renderRecentScansFeed();
    if (currentPage === 'rekap') filterRekapData();
    refreshCaberawitDetailIfOpen();

    return { ok: true, nowTime };
}

async function processAttendanceScan(rawText) {
    const parsed = parseScannedQR(rawText);
    if (!parsed || !parsed.nama) {
        playScanBeep('warning');
        updateScanFeedback('warning', 'Format QR Tidak Dikenal', 'QR Code tidak memuat identitas atau nama yang valid.', 'Gagal');
        return;
    }

    const { nama, role, caberawitId } = parsed;
    const res = await recordAutoAttendance(nama, role, 'Absensi via Barcode QR Scanner', caberawitId);

    if (res.duplicate) {
        playScanBeep('warning');
        updateScanFeedback('warning', `${nama} Sudah Hadir`, `Telah tercatat absensi hari ini pada tanggal ${res.today}.`, 'Duplikat');
        showToast(`⚠️ ${nama} sudah tercatat hadir hari ini!`, 'warning');
        return;
    }

    playScanBeep('success');
    updateScanFeedback('success', `${nama} — BERHASIL!`, `Status: Hadir • Waktu: ${res.nowTime} WIB`, 'Tersimpan ke Cloud');
    showToast(`✅ Absensi berhasil: ${nama} (${res.nowTime})`, 'success');
}

async function handleQRImageUpload(event) {
    const file = event.target.files && event.target.files[0];
    if (!file) return;

    if (typeof Html5Qrcode === 'undefined') {
        showToast('Library pemindai QR belum siap.', 'error');
        return;
    }

    try {
        showToast('Memproses berkas gambar QR Code...', 'info');
        const scanner = new Html5Qrcode("qr-reader");
        const decodedResult = await scanner.scanFile(file, true);
        await processAttendanceScan(decodedResult);
        event.target.value = '';
    } catch (err) {
        console.warn('QR File Scan Error:', err);
        playScanBeep('warning');
        updateScanFeedback('warning', 'Gagal Membaca QR', 'Gambar tidak memuat QR Code yang terbaca jelas.', 'Gagal');
        showToast('Tidak dapat membaca QR Code dari berkas yang dipilih. Pastikan gambar jelas.', 'warning');
        event.target.value = '';
    }
}

function updateLiveClock() {
    const clockEl = document.getElementById('scan-live-clock');
    const faceClockEl = document.getElementById('face-live-clock');
    const dateEl = document.getElementById('scan-live-date');
    if (!clockEl && !faceClockEl && !dateEl) return;

    const now = new Date();
    const hours = String(now.getHours()).padStart(2, '0');
    const minutes = String(now.getMinutes()).padStart(2, '0');
    const seconds = String(now.getSeconds()).padStart(2, '0');
    const timeText = `${hours}:${minutes}:${seconds} WIB`;

    if (clockEl) clockEl.textContent = timeText;
    if (faceClockEl) faceClockEl.textContent = timeText;
    if (dateEl) {
        const days = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
        const months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
        dateEl.textContent = `${days[now.getDay()]}, ${now.getDate()} ${months[now.getMonth()]} ${now.getFullYear()}`;
    }
}

function renderRecentScansFeed() {
    const today = formatDateISO(new Date());
    const todayList = allAbsensiData.filter(d => d.tanggal === today);

    const feedHtml = todayList.length === 0
        ? `
            <div class="text-center py-8 text-surface-400 text-xs">
                <i class="fa-solid fa-clipboard-user text-2xl mb-2 text-surface-300 block"></i>
                <p>Belum ada yang absen hari ini.</p>
            </div>
        `
        : todayList.slice(0, 15).map(item => `
            <div class="flex items-center justify-between p-3 rounded-xl bg-surface-50 border border-surface-100 hover:bg-emerald-50/40 transition-colors">
                <div class="flex items-center gap-3 min-w-0">
                    <div class="w-8 h-8 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center text-xs font-bold shrink-0">
                        ${getInitials(item.nama)}
                    </div>
                    <div class="min-w-0">
                        <p class="text-xs font-bold text-surface-800 truncate">${escapeHtml(item.nama)}</p>
                        <p class="text-[11px] text-surface-400 truncate">${escapeHtml(item.jam || '--:--')} WIB • ${escapeHtml(item.keterangan || item.status)}</p>
                    </div>
                </div>
                <span class="text-[10px] font-semibold px-2 py-0.5 rounded-md badge-${(item.status || 'hadir').toLowerCase()} shrink-0">
                    ${escapeHtml(item.status)}
                </span>
            </div>
        `).join('');

    const qrFeed = document.getElementById('today-scans-feed');
    const qrCount = document.getElementById('qr-scanned-count');
    if (qrCount) qrCount.textContent = todayList.length;
    if (qrFeed) qrFeed.innerHTML = feedHtml;

    const faceFeed = document.getElementById('face-recent-list');
    const faceCount = document.getElementById('face-scanned-count');
    if (faceCount) faceCount.textContent = todayList.length;
    if (faceFeed) faceFeed.innerHTML = feedHtml;
}

// -----------------------------------------------
// 17B. FACE ID ATTENDANCE SYSTEM (CLIENT-SIDE AI)
// -----------------------------------------------

/**
 * Menormalkan descriptor wajah dari Array atau Object (Firebase RTDB) menjadi Float32Array(128) yang valid.
 */
function normalizeFaceDescriptor(raw) {
    if (!raw) return null;
    let arr = null;
    if (Array.isArray(raw)) {
        arr = raw;
    } else if (typeof raw === 'object') {
        arr = Object.keys(raw)
            .sort((a, b) => Number(a) - Number(b))
            .map(k => raw[k]);
    }
    if (!arr || arr.length !== 128) return null;

    const out = new Float32Array(128);
    for (let i = 0; i < 128; i++) {
        const val = Number(arr[i]);
        if (!Number.isFinite(val)) return null;
        out[i] = val;
    }
    return out;
}

function hasValidFaceData(user) {
    return !!(user && normalizeFaceDescriptor(user.faceDescriptor));
}

/**
 * Memastikan canvas offscreen kecil tersedia agar inference AI ringan & bebas crash memori di HP.
 */
function getScaledVideoCanvas(video, maxDim = 320) {
    if (!video || !video.videoWidth || !video.videoHeight) return null;
    if (!faceInputCanvas) {
        faceInputCanvas = document.createElement('canvas');
    }
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    const scale = Math.min(1, maxDim / Math.max(vw, vh));
    const tw = Math.max(160, Math.round(vw * scale));
    const th = Math.max(120, Math.round(vh * scale));

    if (faceInputCanvas.width !== tw || faceInputCanvas.height !== th) {
        faceInputCanvas.width = tw;
        faceInputCanvas.height = th;
    }
    const ctx = faceInputCanvas.getContext('2d', { willReadFrequently: false });
    ctx.drawImage(video, 0, 0, tw, th);
    return { canvas: faceInputCanvas, scaleX: vw / tw, scaleY: vh / th };
}

/**
 * Memuat file gambar dari galeri/kamera HP dan mengecilkannya (max 640px) agar tidak menyebabkan crash WebGL/OOM.
 */
async function loadResizedImageCanvas(file, maxDim = 640) {
    const url = URL.createObjectURL(file);
    try {
        const img = await new Promise((resolve, reject) => {
            const el = new Image();
            const timer = setTimeout(() => reject(new Error('Waktu muat gambar habis')), 15000);
            el.onload = () => {
                clearTimeout(timer);
                resolve(el);
            };
            el.onerror = () => {
                clearTimeout(timer);
                reject(new Error('Gambar tidak valid atau rusak'));
            };
            el.src = url;
        });

        const iw = img.naturalWidth || img.width;
        const ih = img.naturalHeight || img.height;
        if (!iw || !ih) throw new Error('Dimensi gambar kosong');

        const scale = Math.min(1, maxDim / Math.max(iw, ih));
        const cw = Math.max(1, Math.round(iw * scale));
        const ch = Math.max(1, Math.round(ih * scale));

        const c = document.createElement('canvas');
        c.width = cw;
        c.height = ch;
        const ctx = c.getContext('2d');
        ctx.drawImage(img, 0, 0, cw, ch);
        return c;
    } finally {
        URL.revokeObjectURL(url);
    }
}

async function ensureFaceApiScriptLoaded() {
    if (typeof faceapi !== 'undefined') return true;
    if (faceScriptLoadingPromise) return faceScriptLoadingPromise;

    faceScriptLoadingPromise = new Promise((resolve) => {
        const existing = document.getElementById('face-api-script');
        let settled = false;
        const finish = (ok) => {
            if (settled) return;
            settled = true;
            if (!ok) faceScriptLoadingPromise = null;
            resolve(ok);
        };

        const injectFallback = () => {
            if (typeof faceapi !== 'undefined') {
                finish(true);
                return;
            }
            const fb = document.createElement('script');
            fb.src = FACE_API_FALLBACK_SCRIPT;
            fb.async = true;
            fb.onload = () => finish(typeof faceapi !== 'undefined');
            fb.onerror = () => finish(false);
            document.head.appendChild(fb);
        };

        const waitTimer = setTimeout(() => {
            if (typeof faceapi !== 'undefined') finish(true);
            else injectFallback();
        }, 7000);

        if (existing) {
            existing.addEventListener('load', () => {
                clearTimeout(waitTimer);
                finish(typeof faceapi !== 'undefined');
            }, { once: true });
            existing.addEventListener('error', () => {
                clearTimeout(waitTimer);
                injectFallback();
            }, { once: true });
        } else {
            clearTimeout(waitTimer);
            injectFallback();
        }
    });

    return faceScriptLoadingPromise;
}

async function initFaceIDMode() {
    updateLiveClock();
    if (!liveClockInterval) {
        liveClockInterval = setInterval(updateLiveClock, 1000);
    }
    refreshFaceIDDataUI();
    renderRecentScansFeed();
    setFaceSubMode(currentFaceSubMode);
    if (!isFaceCameraRunning) {
        await startFaceIDCamera();
    }
}

function refreshFaceIDDataUI() {
    rebuildFaceMatcher();
    updateFaceEnrollSelect();
    renderFaceRegisteredList();
}

function updateFaceEnrollSelect() {
    const select = document.getElementById('face-enroll-select');
    if (!select) return;
    const prev = select.value;
    select.innerHTML = '<option value="">-- Pilih Caberawit --</option>';
    allKaryawanData.forEach(item => {
        const hasFace = hasValidFaceData(item);
        const opt = document.createElement('option');
        opt.value = item.id;
        opt.textContent = `${item.nama} (${item.jabatan || 'Caberawit'})${hasFace ? ' ✓ Terdaftar' : ''}`;
        select.appendChild(opt);
    });
    if (prev && allKaryawanData.some(k => k.id === prev)) {
        select.value = prev;
    }
}

function renderFaceRegisteredList() {
    const listEl = document.getElementById('face-registered-list');
    const countEl = document.getElementById('face-registered-count');
    if (!listEl) return;

    const registeredUsers = allKaryawanData.filter(hasValidFaceData);
    if (countEl) countEl.textContent = `${registeredUsers.length} / ${allKaryawanData.length}`;

    const q = (document.getElementById('face-list-search')?.value || '').toLowerCase().trim();
    const filtered = q
        ? allKaryawanData.filter(k => (k.nama || '').toLowerCase().includes(q) || (k.jabatan || '').toLowerCase().includes(q))
        : allKaryawanData;

    if (filtered.length === 0) {
        listEl.innerHTML = '<p class="text-xs text-surface-400 text-center py-6">Tidak ada data caberawit.</p>';
        return;
    }

    listEl.innerHTML = filtered.map(k => {
        const hasFace = hasValidFaceData(k);
        const avatarHtml = k.faceThumb
            ? `<img src="${k.faceThumb}" alt="${escapeHtml(k.nama)}" class="w-8 h-8 rounded-full object-cover border border-indigo-200 shrink-0" />`
            : `<div class="w-8 h-8 rounded-full ${hasFace ? 'bg-indigo-100 text-indigo-700' : 'bg-surface-100 text-surface-500'} flex items-center justify-center text-xs font-bold shrink-0">${getInitials(k.nama)}</div>`;

        return `
        <div class="p-2.5 rounded-xl border ${hasFace ? 'bg-indigo-50/40 border-indigo-100' : 'bg-surface-50/50 border-surface-100'} flex items-center justify-between gap-2">
            <div class="flex items-center gap-2.5 min-w-0">
                ${avatarHtml}
                <div class="min-w-0">
                    <p class="text-xs font-bold text-surface-800 truncate">${escapeHtml(k.nama)}</p>
                    <p class="text-[10px] ${hasFace ? 'text-emerald-600 font-semibold' : 'text-surface-400'}">
                        ${hasFace ? '✓ Wajah Terdaftar' : 'Belum didaftarkan'}
                    </p>
                </div>
            </div>
            <div class="flex items-center gap-1 shrink-0">
                <button type="button" onclick="openFaceEnrollForUser('${k.id}')"
                    class="px-2 py-1 rounded-lg text-[10px] font-semibold ${hasFace ? 'bg-white text-indigo-700 border border-indigo-200 hover:bg-indigo-50' : 'bg-indigo-600 text-white hover:bg-indigo-700'} transition-colors">
                    ${hasFace ? 'Ubah' : 'Daftar'}
                </button>
                ${hasFace ? `
                <button type="button" onclick="deleteUserFaceData('${k.id}')"
                    class="p-1 rounded-lg text-surface-400 hover:text-rose-600 hover:bg-rose-50 transition-colors" title="Hapus Data Wajah">
                    <i class="fa-solid fa-trash-can text-[11px]"></i>
                </button>` : ''}
            </div>
        </div>
    `}).join('');
}

function openFaceEnrollForUser(id) {
    if (currentPage !== 'absensi') {
        navigateTo('absensi', 'face');
    } else if (currentAbsensiMode !== 'face') {
        switchAbsensiMode('face');
    }
    setFaceSubMode('enroll', true);
    const select = document.getElementById('face-enroll-select');
    if (select && id) select.value = id;
}

function setFaceSubMode(subMode, scrollToPanel = false) {
    currentFaceSubMode = subMode === 'enroll' ? 'enroll' : 'scan';
    const scanBtn = document.getElementById('face-submode-scan');
    const enrollBtn = document.getElementById('face-submode-enroll');
    const enrollBar = document.getElementById('face-enroll-bar');

    if (scanBtn && enrollBtn) {
        if (currentFaceSubMode === 'scan') {
            scanBtn.className = 'px-2.5 py-1.5 rounded-lg font-bold bg-white text-indigo-700 shadow-xs transition-all';
            enrollBtn.className = 'px-2.5 py-1.5 rounded-lg font-semibold text-surface-600 hover:text-surface-900 transition-all';
        } else {
            enrollBtn.className = 'px-2.5 py-1.5 rounded-lg font-bold bg-white text-indigo-700 shadow-xs transition-all';
            scanBtn.className = 'px-2.5 py-1.5 rounded-lg font-semibold text-surface-600 hover:text-surface-900 transition-all';
        }
    }

    if (enrollBar) {
        if (currentFaceSubMode === 'enroll') enrollBar.classList.remove('hidden');
        else enrollBar.classList.add('hidden');
    }

    faceCandidateStreaks.clear();

    const statusBadge = document.getElementById('face-status-badge');
    if (statusBadge && isFaceCameraRunning) {
        statusBadge.textContent = currentFaceSubMode === 'enroll' ? 'Siap Rekam Wajah' : 'Mendeteksi Wajah...';
    }

    if (currentFaceSubMode === 'enroll') {
        updateFaceFeedback('default', 'Mode Pendaftaran Wajah', 'Pilih nama caberawit di atas, arahkan wajah ke kamera, lalu klik "Rekam & Simpan Wajah".');
        if (scrollToPanel) {
            document.getElementById('absensi-panel-face')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
    } else {
        const regCount = allKaryawanData.filter(hasValidFaceData).length;
        if (regCount === 0) {
            updateFaceFeedback('warning', 'Belum Ada Wajah Terdaftar', 'Silakan buka tab "Daftar Wajah" terlebih dahulu untuk mendaftarkan wajah caberawit.', 'Perlu Daftar');
        } else {
            updateFaceFeedback('default', 'Siap Memindai Wajah', `${regCount} wajah caberawit siap dikenali secara otomatis.`);
        }
    }
}

async function loadFaceModelsFromBaseUrl(baseUrl) {
    await Promise.all([
        faceapi.nets.tinyFaceDetector.loadFromUri(baseUrl),
        faceapi.nets.faceLandmark68TinyNet.loadFromUri(baseUrl),
        faceapi.nets.faceRecognitionNet.loadFromUri(baseUrl)
    ]);
}

async function warmupFaceModels() {
    try {
        const warmCanvas = document.createElement('canvas');
        warmCanvas.width = 128;
        warmCanvas.height = 128;
        const wCtx = warmCanvas.getContext('2d');
        wCtx.fillStyle = '#000';
        wCtx.fillRect(0, 0, 128, 128);
        await faceapi.detectSingleFace(
            warmCanvas,
            new faceapi.TinyFaceDetectorOptions({ inputSize: 128, scoreThreshold: 0.9 })
        );
    } catch (e) {}
}

async function ensureFaceApiModels() {
    if (faceModelsLoaded) return true;
    if (faceModelsLoadingPromise) return faceModelsLoadingPromise;

    const loadingEl = document.getElementById('face-model-loading');
    const statusBadge = document.getElementById('face-status-badge');
    if (loadingEl) loadingEl.classList.remove('hidden');
    if (statusBadge) {
        statusBadge.textContent = 'Memuat model AI...';
        statusBadge.className = 'text-xs font-semibold text-indigo-600 animate-pulse';
    }

    faceModelsLoadingPromise = (async () => {
        try {
            const scriptReady = await ensureFaceApiScriptLoaded();
            if (!scriptReady || typeof faceapi === 'undefined') {
                showToast('Library AI Face ID gagal dimuat. Periksa koneksi internet Anda.', 'error');
                faceModelsLoadingPromise = null;
                return false;
            }

            // Konfigurasi TFJS agar WebGL lebih aman terhadap memory pressure dan float16 glitch di GPU mobile
            if (faceapi.tf) {
                try {
                    const env = typeof faceapi.tf.env === 'function' ? faceapi.tf.env() : null;
                    if (env && typeof env.set === 'function') {
                        env.set('WEBGL_DELETE_TEXTURE_THRESHOLD', 0);
                        env.set('WEBGL_FORCE_F16_TEXTURES', false);
                    }
                    if (typeof faceapi.tf.ready === 'function') {
                        await faceapi.tf.ready();
                    }
                } catch (e) {
                    if (typeof faceapi.tf.setBackend === 'function') {
                        await faceapi.tf.setBackend('cpu').catch(() => {});
                    }
                }
            }

            try {
                await loadFaceModelsFromBaseUrl(FACE_API_MODEL_URL);
            } catch (primaryErr) {
                console.warn('Primary model CDN gagal, mencoba mirror fallback...', primaryErr);
                await loadFaceModelsFromBaseUrl(FACE_API_MODEL_FALLBACK_URL);
            }

            await warmupFaceModels();
            faceModelsLoaded = true;
            faceInferenceErrorCount = 0;
            rebuildFaceMatcher();
            return true;
        } catch (err) {
            console.error('Gagal memuat model Face ID:', err);
            showToast('Gagal memuat model AI Face ID. Periksa koneksi internet Anda.', 'error');
            faceModelsLoadingPromise = null;
            return false;
        } finally {
            if (loadingEl) loadingEl.classList.add('hidden');
        }
    })();

    return faceModelsLoadingPromise;
}

function rebuildFaceMatcher() {
    if (typeof faceapi === 'undefined') {
        faceMatcher = null;
        return;
    }
    const labeled = [];
    allKaryawanData.forEach(k => {
        if (!k || !k.id) return;
        const desc = normalizeFaceDescriptor(k.faceDescriptor);
        if (desc) {
            try {
                labeled.push(new faceapi.LabeledFaceDescriptors(String(k.id), [desc]));
            } catch (e) {}
        }
    });
    faceMatcher = labeled.length > 0 ? new faceapi.FaceMatcher(labeled, FACE_MATCH_THRESHOLD) : null;
}

function updateFaceVideoMirrorClass() {
    const video = document.getElementById('face-video');
    if (!video) return;
    if (faceFacingMode === 'user') {
        video.classList.add('face-video-mirror');
    } else {
        video.classList.remove('face-video-mirror');
    }
}

/**
 * Mengambil kamera dengan constraint bertahap agar kompatibel di berbagai kamera HP Android & iPhone.
 */
async function acquireFaceCameraStream(facingMode) {
    const candidates = [
        { video: { facingMode: { ideal: facingMode }, width: { ideal: 640 }, height: { ideal: 480 } }, audio: false },
        { video: { facingMode }, audio: false },
        { video: true, audio: false }
    ];
    let lastError = null;
    for (const constraints of candidates) {
        try {
            return await navigator.mediaDevices.getUserMedia(constraints);
        } catch (err) {
            lastError = err;
            if (err && (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError')) {
                throw err;
            }
        }
    }
    throw lastError || new Error('Kamera tidak tersedia');
}

async function waitForVideoReady(video, timeoutMs = 3000) {
    if (video.readyState >= 2 && video.videoWidth > 0) return true;
    return new Promise((resolve) => {
        let done = false;
        const finish = (ok) => {
            if (done) return;
            done = true;
            video.removeEventListener('loadedmetadata', onMeta);
            video.removeEventListener('canplay', onMeta);
            clearTimeout(timer);
            resolve(ok);
        };
        const onMeta = () => {
            if (video.videoWidth > 0) finish(true);
        };
        const timer = setTimeout(() => finish(video.videoWidth > 0), timeoutMs);
        video.addEventListener('loadedmetadata', onMeta);
        video.addEventListener('canplay', onMeta);
    });
}

async function startFaceIDCamera() {
    const myToken = ++faceSessionToken;

    const placeholder = document.getElementById('face-placeholder');
    const statusBadge = document.getElementById('face-status-badge');
    const toggleBtn = document.getElementById('btn-toggle-face-camera');
    const video = document.getElementById('face-video');

    if (!video || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        showToast('Kamera tidak didukung di browser ini. Gunakan fitur Absen Foto.', 'warning');
        return;
    }

    stopFaceIDStreamOnly();

    // Mulai muat model AI & minta izin kamera secara paralel agar user gesture di mobile tetap valid
    const modelsPromise = ensureFaceApiModels();
    let acquiredStream = null;

    try {
        if (statusBadge) {
            statusBadge.textContent = 'Mengaktifkan kamera...';
            statusBadge.className = 'text-xs font-semibold text-blue-600 animate-pulse';
        }

        acquiredStream = await acquireFaceCameraStream(faceFacingMode);

        if (myToken !== faceSessionToken || currentPage !== 'absensi' || currentAbsensiMode !== 'face') {
            acquiredStream.getTracks().forEach(t => t.stop());
            return;
        }

        faceStream = acquiredStream;
        updateFaceVideoMirrorClass();
        video.srcObject = faceStream;

        try {
            await video.play();
        } catch (playErr) {
            console.warn('video.play() warning:', playErr);
        }

        await waitForVideoReady(video, 3000);

        if (myToken !== faceSessionToken || currentPage !== 'absensi' || currentAbsensiMode !== 'face') {
            stopFaceIDStreamOnly();
            return;
        }

        if (placeholder) placeholder.classList.add('hidden');
        if (toggleBtn) {
            toggleBtn.innerHTML = '<i class="fa-solid fa-stop text-xs"></i><span>Hentikan Kamera</span>';
            toggleBtn.className = 'flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-rose-600 hover:bg-rose-700 active:scale-[0.98] text-white text-xs sm:text-sm font-semibold rounded-xl shadow-lg shadow-rose-500/25 transition-all';
        }

        const modelsOk = await modelsPromise;
        if (myToken !== faceSessionToken || currentPage !== 'absensi' || currentAbsensiMode !== 'face') {
            stopFaceIDStreamOnly();
            return;
        }
        if (!modelsOk) {
            stopFaceIDCamera(true);
            if (statusBadge) {
                statusBadge.textContent = 'Model AI Gagal Dimuat';
                statusBadge.className = 'text-xs font-semibold text-rose-600';
            }
            return;
        }

        isFaceCameraRunning = true;
        faceCandidateStreaks.clear();
        if (statusBadge) {
            statusBadge.textContent = currentFaceSubMode === 'enroll' ? 'Siap Rekam Wajah' : 'Mendeteksi Wajah...';
            statusBadge.className = 'text-xs font-semibold text-emerald-600 animate-pulse';
        }

        scheduleFaceDetectionLoop(myToken);
    } catch (err) {
        if (acquiredStream) {
            try { acquiredStream.getTracks().forEach(t => t.stop()); } catch (e) {}
        }
        if (myToken !== faceSessionToken) return;
        console.warn('Kamera Face ID error:', err);
        isFaceCameraRunning = false;
        if (placeholder) placeholder.classList.remove('hidden');
        if (statusBadge) {
            statusBadge.textContent = 'Kamera Tidak Aktif / Butuh Izin';
            statusBadge.className = 'text-xs font-semibold text-surface-400';
        }
        showToast('Tidak dapat membuka kamera Face ID. Pastikan izin kamera diberikan.', 'warning');
    }
}

function stopFaceIDStreamOnly() {
    if (faceDetectTimer) {
        clearTimeout(faceDetectTimer);
        faceDetectTimer = null;
    }
    if (faceStream) {
        try {
            faceStream.getTracks().forEach(t => t.stop());
        } catch (e) {}
        faceStream = null;
    }
    const video = document.getElementById('face-video');
    if (video) {
        try { video.pause(); } catch (e) {}
        video.srcObject = null;
    }
    const canvas = document.getElementById('face-overlay-canvas');
    if (canvas) {
        const ctx = canvas.getContext('2d');
        if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    isFaceCameraRunning = false;
    faceCandidateStreaks.clear();
}

function stopFaceIDCamera(updateUi = true) {
    faceSessionToken++;
    stopFaceIDStreamOnly();

    if (updateUi) {
        const placeholder = document.getElementById('face-placeholder');
        const statusBadge = document.getElementById('face-status-badge');
        const toggleBtn = document.getElementById('btn-toggle-face-camera');
        if (placeholder) placeholder.classList.remove('hidden');
        if (statusBadge) {
            statusBadge.textContent = 'Kamera Dimatikan';
            statusBadge.className = 'text-xs font-semibold text-surface-400';
        }
        if (toggleBtn) {
            toggleBtn.innerHTML = '<i class="fa-solid fa-play text-xs"></i><span>Aktifkan Kamera</span>';
            toggleBtn.className = 'flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 active:scale-[0.98] text-white text-xs sm:text-sm font-semibold rounded-xl shadow-lg shadow-indigo-500/25 transition-all';
        }
    }
}

async function toggleFaceIDCamera() {
    if (isFaceCameraRunning) {
        stopFaceIDCamera();
    } else {
        await startFaceIDCamera();
    }
}

async function switchFaceCameraFacing() {
    faceFacingMode = faceFacingMode === 'user' ? 'environment' : 'user';
    updateFaceVideoMirrorClass();
    if (isFaceCameraRunning) {
        await startFaceIDCamera();
    }
    showToast(`Kamera Face ID beralih ke lensa ${faceFacingMode === 'user' ? 'Depan' : 'Belakang'}.`, 'info');
}

function scheduleFaceDetectionLoop(sessionToken) {
    if (!isFaceCameraRunning || sessionToken !== faceSessionToken) return;
    if (faceDetectTimer) clearTimeout(faceDetectTimer);
    const isMobileViewport = window.innerWidth < 768;
    const delay = currentFaceSubMode === 'enroll' ? (isMobileViewport ? 460 : 380) : (isMobileViewport ? 420 : 300);
    faceDetectTimer = setTimeout(async () => {
        if (!isFaceCameraRunning || sessionToken !== faceSessionToken) return;
        await runFaceDetectionFrame(sessionToken);
        if (isFaceCameraRunning && sessionToken === faceSessionToken) {
            scheduleFaceDetectionLoop(sessionToken);
        }
    }, delay);
}

/**
 * Memproyeksikan kotak deteksi dari koordinat canvas input ke koordinat container visual (kompensasi object-cover + mirror).
 */
function projectVideoBoxToStage(box, scaleX, scaleY, videoW, videoH, stageW, stageH) {
    const vx = box.x * scaleX;
    const vy = box.y * scaleY;
    const vw = box.width * scaleX;
    const vh = box.height * scaleY;

    const coverScale = Math.max(stageW / videoW, stageH / videoH);
    const offsetX = (stageW - videoW * coverScale) / 2;
    const offsetY = (stageH - videoH * coverScale) / 2;

    const projW = vw * coverScale;
    const projH = vh * coverScale;
    const rawX = vx * coverScale + offsetX;
    const projY = vy * coverScale + offsetY;
    const projX = (faceFacingMode === 'user') ? (stageW - rawX - projW) : rawX;

    return { x: projX, y: projY, width: projW, height: projH };
}

async function runFaceDetectionFrame(sessionToken) {
    if (!isFaceCameraRunning || sessionToken !== faceSessionToken || document.hidden) return;
    if (!faceModelsLoaded || typeof faceapi === 'undefined' || isFaceInferenceBusy) return;

    const video = document.getElementById('face-video');
    const canvas = document.getElementById('face-overlay-canvas');
    const stage = document.getElementById('face-camera-stage') || canvas?.parentElement;
    if (!video || !canvas || !stage || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return;

    const stageW = Math.max(1, stage.clientWidth);
    const stageH = Math.max(1, stage.clientHeight);
    if (canvas.width !== stageW || canvas.height !== stageH) {
        canvas.width = stageW;
        canvas.height = stageH;
    }

    const ctx = canvas.getContext('2d');
    const scaled = getScaledVideoCanvas(video, 320);
    if (!scaled) return;

    isFaceInferenceBusy = true;
    try {
        const detectorOptions = new faceapi.TinyFaceDetectorOptions({ inputSize: 224, scoreThreshold: 0.5 });

        if (currentFaceSubMode === 'enroll') {
            const det = await faceapi.detectSingleFace(scaled.canvas, detectorOptions);
            if (!isFaceCameraRunning || sessionToken !== faceSessionToken) return;
            ctx.clearRect(0, 0, stageW, stageH);
            if (det && Number.isFinite(det.box?.x)) {
                const box = projectVideoBoxToStage(det.box, scaled.scaleX, scaled.scaleY, video.videoWidth, video.videoHeight, stageW, stageH);
                drawFaceBox(ctx, box, 'Wajah Terdeteksi — Siap Rekam', '#6366f1');
            }
            faceInferenceErrorCount = 0;
            return;
        }

        // Tahap 1: Cek cepat apakah ada wajah dulu (hemat >85% CPU/GPU di HP saat kamera kosong)
        const quickDet = await faceapi.detectSingleFace(scaled.canvas, detectorOptions);
        if (!isFaceCameraRunning || sessionToken !== faceSessionToken) return;

        if (!quickDet || !Number.isFinite(quickDet.box?.x)) {
            ctx.clearRect(0, 0, stageW, stageH);
            faceCandidateStreaks.clear();
            faceInferenceErrorCount = 0;
            return;
        }

        if (!faceMatcher) {
            ctx.clearRect(0, 0, stageW, stageH);
            const box = projectVideoBoxToStage(quickDet.box, scaled.scaleX, scaled.scaleY, video.videoWidth, video.videoHeight, stageW, stageH);
            drawFaceBox(ctx, box, 'Belum Ada Data Wajah', '#f59e0b');
            faceInferenceErrorCount = 0;
            return;
        }

        // Tahap 2: Ekstrak landmark + descriptor 128-D hanya ketika wajah terdeteksi
        const res = await faceapi
            .detectSingleFace(scaled.canvas, detectorOptions)
            .withFaceLandmarks(true)
            .withFaceDescriptor();

        if (!isFaceCameraRunning || sessionToken !== faceSessionToken) return;
        ctx.clearRect(0, 0, stageW, stageH);

        if (!res || !Number.isFinite(res.detection?.box?.x)) {
            faceCandidateStreaks.clear();
            return;
        }

        const validDesc = normalizeFaceDescriptor(res.descriptor);
        if (!validDesc) {
            throw new Error('Descriptor wajah NaN dari GPU/WebGL');
        }

        faceInferenceErrorCount = 0;
        const box = projectVideoBoxToStage(res.detection.box, scaled.scaleX, scaled.scaleY, video.videoWidth, video.videoHeight, stageW, stageH);
        const bestMatch = faceMatcher.findBestMatch(validDesc);

        if (bestMatch && bestMatch.label !== 'unknown') {
            const user = allKaryawanData.find(k => String(k.id) === bestMatch.label);
            if (!user) return;

            const confidence = Math.max(0, Math.min(99, Math.round((1 - bestMatch.distance) * 100)));
            const today = formatDateISO(new Date());
            const alreadyToday = allAbsensiData.some(item =>
                (item.nama || '').trim().toLowerCase() === (user.nama || '').trim().toLowerCase() &&
                item.tanggal === today
            );

            if (alreadyToday) {
                drawFaceBox(ctx, box, `✓ ${user.nama} (Sudah Hadir)`, '#0d9488');
            } else {
                drawFaceBox(ctx, box, `${user.nama} (${confidence}%)`, '#10b981');
            }

            const prevStreak = faceCandidateStreaks.get(user.id) || 0;
            const nextStreak = prevStreak + 1;
            faceCandidateStreaks.clear();
            faceCandidateStreaks.set(user.id, nextStreak);

            if (nextStreak >= 2) {
                const lastTime = faceCooldownMap.get(user.id) || 0;
                const now = Date.now();
                const requiredCooldown = alreadyToday ? FACE_DUPLICATE_COOLDOWN_MS : FACE_COOLDOWN_MS;
                if ((now - lastTime) >= requiredCooldown) {
                    faceCooldownMap.set(user.id, now);
                    faceCandidateStreaks.set(user.id, 0);
                    await processFaceAttendance(user, confidence);
                }
            }
        } else {
            faceCandidateStreaks.clear();
            drawFaceBox(ctx, box, 'Wajah Tidak Dikenal', '#ef4444');
        }
    } catch (err) {
        faceInferenceErrorCount++;
        console.warn('Face detection frame warning:', err);
        if (faceInferenceErrorCount >= 3 && faceapi.tf && typeof faceapi.tf.setBackend === 'function') {
            try {
                const currentBackend = typeof faceapi.tf.getBackend === 'function' ? faceapi.tf.getBackend() : '';
                if (currentBackend !== 'cpu') {
                    await faceapi.tf.setBackend('cpu');
                    await faceapi.tf.ready();
                    faceInferenceErrorCount = 0;
                    showToast('Mengalihkan pemrosesan Face ID ke mode CPU agar lebih stabil di perangkat ini.', 'info');
                }
            } catch (backendErr) {}
        }
    } finally {
        isFaceInferenceBusy = false;
    }
}

function drawFaceBox(ctx, box, label, color) {
    if (!ctx || !box || !Number.isFinite(box.x) || !Number.isFinite(box.y)) return;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.strokeRect(box.x, box.y, box.width, box.height);

    ctx.font = 'bold 12px Inter, sans-serif';
    const textWidth = ctx.measureText(label).width;
    const pillW = textWidth + 14;
    const labelX = Math.max(4, Math.min(ctx.canvas.width - pillW - 4, box.x));
    const labelY = Math.max(24, box.y - 6);
    ctx.fillStyle = color;
    ctx.fillRect(labelX, labelY - 20, pillW, 22);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(label, labelX + 7, labelY - 5);
    ctx.restore();
}

async function processFaceAttendance(user, confidence) {
    const res = await recordAutoAttendance(user.nama, user.jabatan, `Absensi via Face ID (${confidence}%)`, user.id);
    if (res.duplicate) {
        updateFaceFeedback('warning', `${user.nama} Sudah Hadir`, `Wajah terverifikasi (${confidence}%), sudah tercatat hadir pada ${res.today}.`, 'Sudah Hadir');
        return;
    }

    playScanBeep('success');
    updateFaceFeedback('success', `${user.nama} — HADIR!`, `Terverifikasi via Face ID (${confidence}%) • Pukul ${res.nowTime} WIB`, 'Terverifikasi');
    showToast(`✅ Face ID Berhasil: ${user.nama} (${res.nowTime})`, 'success');
}

function createFaceThumbnailFromSource(sourceEl, box) {
    try {
        const srcW = sourceEl.videoWidth || sourceEl.width;
        const srcH = sourceEl.videoHeight || sourceEl.height;
        if (!srcW || !srcH || !box || box.width <= 0 || box.height <= 0) return '';

        const c = document.createElement('canvas');
        c.width = 96;
        c.height = 96;
        const ctx = c.getContext('2d');
        const pad = box.width * 0.2;
        const sx = Math.max(0, Math.floor(box.x - pad));
        const sy = Math.max(0, Math.floor(box.y - pad));
        const sw = Math.max(1, Math.min(srcW - sx, Math.round(box.width + pad * 2)));
        const sh = Math.max(1, Math.min(srcH - sy, Math.round(box.height + pad * 2)));
        ctx.drawImage(sourceEl, sx, sy, sw, sh, 0, 0, 96, 96);
        return c.toDataURL('image/jpeg', 0.72);
    } catch (e) {
        return '';
    }
}

async function saveFaceDescriptorForUser(userId, rawDescriptor, thumbDataUrl) {
    const idx = allKaryawanData.findIndex(k => k.id === userId);
    if (idx === -1) return false;

    const validFloat32 = normalizeFaceDescriptor(rawDescriptor);
    if (!validFloat32) return false;

    const compactArray = Array.from(validFloat32, v => Math.round(v * 1e6) / 1e6);
    const payload = {
        faceDescriptor: compactArray,
        faceThumb: thumbDataUrl || allKaryawanData[idx].faceThumb || '',
        faceUpdatedAt: Date.now()
    };

    allKaryawanData[idx] = { ...allKaryawanData[idx], ...payload };
    faceCooldownMap.delete(userId);
    saveKaryawanToLocalStorage();

    if (isFirebaseConnected) {
        if (activeEngine === 'rtdb' && rtdb) {
            await rtdb.ref(`karyawan/${userId}`).update(payload).catch(() => {});
        } else if (activeEngine === 'firestore' && db) {
            await db.collection('karyawan').doc(userId).update(payload).catch(() => {});
        }
    }

    refreshFaceIDDataUI();
    refreshCaberawitDetailIfOpen();
    return true;
}

async function waitForFaceInferenceIdle(maxWaitMs = 2000) {
    const start = Date.now();
    while (isFaceInferenceBusy && (Date.now() - start) < maxWaitMs) {
        await new Promise(r => setTimeout(r, 40));
    }
}

async function captureAndEnrollFace() {
    const userId = document.getElementById('face-enroll-select')?.value;
    if (!userId) {
        showToast('Pilih nama caberawit terlebih dahulu.', 'warning');
        return;
    }

    const modelsOk = await ensureFaceApiModels();
    if (!modelsOk) return;

    const video = document.getElementById('face-video');
    if (!isFaceCameraRunning || !video || video.readyState < 2 || !video.videoWidth) {
        showToast('Aktifkan kamera terlebih dahulu atau gunakan tombol "Dari Foto".', 'warning');
        return;
    }

    const btn = document.getElementById('btn-capture-enroll-face');
    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i><span>Memproses...</span>';
    }

    await waitForFaceInferenceIdle();
    isFaceInferenceBusy = true;

    try {
        const scaled = getScaledVideoCanvas(video, 480);
        if (!scaled) {
            showToast('Frame kamera belum siap. Coba lagi.', 'warning');
            return;
        }

        const det = await faceapi
            .detectSingleFace(scaled.canvas, new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.45 }))
            .withFaceLandmarks(true)
            .withFaceDescriptor();

        if (!det) {
            playScanBeep('warning');
            showToast('Wajah belum terbaca jelas. Posisikan wajah di tengah bingkai dengan cahaya cukup.', 'warning');
            return;
        }

        const user = allKaryawanData.find(k => k.id === userId);
        const thumb = createFaceThumbnailFromSource(scaled.canvas, det.detection.box);
        const saved = await saveFaceDescriptorForUser(userId, det.descriptor, thumb);
        if (!saved) {
            showToast('Gagal memvalidasi data wajah dari kamera. Silakan coba lagi.', 'error');
            return;
        }

        playScanBeep('success');
        updateFaceFeedback('success', `Wajah ${user ? user.nama : ''} Tersimpan!`, 'Data Face ID siap digunakan untuk absensi otomatis.', 'Terdaftar');
        showToast(`✅ Data wajah ${user ? user.nama : ''} berhasil disimpan!`, 'success');
        setFaceSubMode('scan');
    } catch (err) {
        console.error('Enroll face error:', err);
        showToast('Terjadi kesalahan saat merekam wajah.', 'error');
    } finally {
        isFaceInferenceBusy = false;
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = '<i class="fa-solid fa-camera"></i><span>Rekam & Simpan Wajah</span>';
        }
    }
}

async function handleFaceEnrollFromFile(event) {
    const file = event.target.files && event.target.files[0];
    if (!file) return;

    const userId = document.getElementById('face-enroll-select')?.value;
    if (!userId) {
        showToast('Pilih nama caberawit terlebih dahulu sebelum mengunggah foto.', 'warning');
        event.target.value = '';
        return;
    }

    const modelsOk = await ensureFaceApiModels();
    if (!modelsOk) {
        event.target.value = '';
        return;
    }

    await waitForFaceInferenceIdle();
    isFaceInferenceBusy = true;

    try {
        showToast('Menganalisis wajah dari foto...', 'info');
        const imgCanvas = await loadResizedImageCanvas(file, 640);
        const det = await faceapi
            .detectSingleFace(imgCanvas, new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.42 }))
            .withFaceLandmarks(true)
            .withFaceDescriptor();

        if (!det) {
            playScanBeep('warning');
            showToast('Wajah tidak ditemukan di foto tersebut. Gunakan foto close-up yang jelas.', 'warning');
            return;
        }

        const user = allKaryawanData.find(k => k.id === userId);
        const thumb = createFaceThumbnailFromSource(imgCanvas, det.detection.box);
        const saved = await saveFaceDescriptorForUser(userId, det.descriptor, thumb);
        if (!saved) {
            showToast('Data wajah pada foto tidak valid. Coba foto lain yang lebih jelas.', 'error');
            return;
        }

        playScanBeep('success');
        updateFaceFeedback('success', `Wajah ${user ? user.nama : ''} Tersimpan!`, 'Berhasil didaftarkan dari foto.', 'Terdaftar');
        showToast(`✅ Wajah ${user ? user.nama : ''} berhasil didaftarkan dari foto!`, 'success');
        setFaceSubMode('scan');
    } catch (err) {
        console.error('Enroll from file error:', err);
        showToast('Gagal memproses foto wajah.', 'error');
    } finally {
        isFaceInferenceBusy = false;
        event.target.value = '';
    }
}

async function handleFaceScanFromFile(event) {
    const file = event.target.files && event.target.files[0];
    if (!file) return;

    const modelsOk = await ensureFaceApiModels();
    if (!modelsOk) {
        event.target.value = '';
        return;
    }

    rebuildFaceMatcher();
    if (!faceMatcher) {
        showToast('Belum ada data wajah terdaftar. Daftarkan wajah caberawit terlebih dahulu.', 'warning');
        event.target.value = '';
        return;
    }

    await waitForFaceInferenceIdle();
    isFaceInferenceBusy = true;

    try {
        showToast('Mencocokkan wajah pada foto...', 'info');
        const imgCanvas = await loadResizedImageCanvas(file, 640);
        const det = await faceapi
            .detectSingleFace(imgCanvas, new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.42 }))
            .withFaceLandmarks(true)
            .withFaceDescriptor();

        if (!det) {
            playScanBeep('warning');
            updateFaceFeedback('warning', 'Wajah Tidak Terbaca', 'Foto tidak menampilkan wajah dengan jelas.', 'Gagal');
            return;
        }

        const validDesc = normalizeFaceDescriptor(det.descriptor);
        if (!validDesc) {
            showToast('Gagal membaca fitur wajah pada foto.', 'error');
            return;
        }

        const bestMatch = faceMatcher.findBestMatch(validDesc);
        if (bestMatch && bestMatch.label !== 'unknown') {
            const user = allKaryawanData.find(k => String(k.id) === bestMatch.label);
            if (user) {
                const confidence = Math.max(0, Math.min(99, Math.round((1 - bestMatch.distance) * 100)));
                await processFaceAttendance(user, confidence);
            }
        } else {
            playScanBeep('warning');
            updateFaceFeedback('warning', 'Wajah Tidak Dikenal', 'Wajah pada foto belum cocok dengan data caberawit yang terdaftar.', 'Tidak Cocok');
            showToast('Wajah pada foto belum dikenali.', 'warning');
        }
    } catch (err) {
        console.error('Scan from file error:', err);
        showToast('Gagal menganalisis foto wajah.', 'error');
    } finally {
        isFaceInferenceBusy = false;
        event.target.value = '';
    }
}

async function deleteUserFaceData(userId) {
    const user = allKaryawanData.find(k => k.id === userId);
    if (!user) return;
    if (!confirm(`Hapus data Face ID milik "${user.nama}"?`)) return;

    delete user.faceDescriptor;
    delete user.faceThumb;
    delete user.faceUpdatedAt;
    faceCooldownMap.delete(userId);
    saveKaryawanToLocalStorage();

    if (isFirebaseConnected) {
        if (activeEngine === 'rtdb' && rtdb) {
            rtdb.ref(`karyawan/${userId}/faceDescriptor`).remove().catch(() => {});
            rtdb.ref(`karyawan/${userId}/faceThumb`).remove().catch(() => {});
            rtdb.ref(`karyawan/${userId}/faceUpdatedAt`).remove().catch(() => {});
        } else if (activeEngine === 'firestore' && db && firebase?.firestore?.FieldValue) {
            db.collection('karyawan').doc(userId).update({
                faceDescriptor: firebase.firestore.FieldValue.delete(),
                faceThumb: firebase.firestore.FieldValue.delete(),
                faceUpdatedAt: firebase.firestore.FieldValue.delete()
            }).catch(() => {});
        }
    }

    refreshFaceIDDataUI();
    refreshCaberawitDetailIfOpen();
    showToast(`Data Face ID "${user.nama}" dihapus.`, 'info');
}

function updateQuickQRCaberawitSelect() {
    const select = document.getElementById('quick-qr-caberawit-select');
    if (!select) return;

    const previousVal = select.value;
    select.innerHTML = '<option value="">-- Pilih Peserta Caberawit --</option>';

    allKaryawanData.forEach(item => {
        const opt = document.createElement('option');
        opt.value = item.id;
        opt.textContent = `${item.nama} (${item.jabatan || 'Caberawit'})`;
        select.appendChild(opt);
    });

    if (allKaryawanData.length > 0) {
        if (previousVal && allKaryawanData.some(k => k.id === previousVal)) {
            select.value = previousVal;
            renderQuickBadgePreview(previousVal);
        } else {
            select.value = allKaryawanData[0].id;
            renderQuickBadgePreview(allKaryawanData[0].id);
        }
    } else {
        const previewEl = document.getElementById('quick-badge-preview');
        const nameEl = document.getElementById('quick-badge-nama');
        const roleEl = document.getElementById('quick-badge-role');
        const qrWrapper = document.getElementById('quick-badge-qr');
        if (nameEl) nameEl.textContent = 'Belum Ada Caberawit';
        if (roleEl) roleEl.textContent = 'Tambahkan di Data Caberawit';
        if (qrWrapper) qrWrapper.innerHTML = '<div class="text-xs text-surface-400 py-6">QR Code akan muncul di sini</div>';
    }
}

function onQuickQRCaberawitChange(id) {
    if (!id) return;
    renderQuickBadgePreview(id);
}

function generateQRCodeInto(container, item, size = 180) {
    if (!container || !item) return;
    container.innerHTML = '';

    const qrPayload = JSON.stringify({
        app: "absensiku",
        id: item.id,
        nama: item.nama,
        role: item.jabatan || 'Caberawit'
    });

    let rendered = false;

    // 1. Coba render menggunakan library QRCode (qrcodejs)
    if (typeof QRCode !== 'undefined') {
        try {
            new QRCode(container, {
                text: qrPayload,
                width: size,
                height: size,
                colorDark: "#0f172a",
                colorLight: "#ffffff",
                correctLevel: QRCode.CorrectLevel.M
            });
            rendered = true;
        } catch (err) {
            console.warn('QRCode render exception, using fallback:', err);
            container.innerHTML = '';
        }
    }

    // 2. Fallback otomatis: jika library tidak tersedia / error, gunakan QR image API
    if (!rendered) {
        const encoded = encodeURIComponent(qrPayload);
        const img = document.createElement('img');
        img.crossOrigin = 'anonymous';
        img.alt = `QR Code ${item.nama}`;
        img.className = 'w-[180px] h-[180px] object-contain rounded-lg mx-auto shadow-xs';
        img.src = `https://api.qrserver.com/v1/create-qr-code/?size=${size}x${size}&margin=10&data=${encoded}`;
        container.appendChild(img);
    }
}

function renderQuickBadgePreview(id) {
    const item = allKaryawanData.find(k => k.id === id);
    if (!item) return;

    currentSelectedQRItem = item;
    const nameEl = document.getElementById('quick-badge-nama');
    const roleEl = document.getElementById('quick-badge-role');
    const wrapper = document.getElementById('quick-badge-qr');

    if (nameEl) nameEl.textContent = item.nama;
    if (roleEl) roleEl.textContent = item.jabatan || 'Peserta Caberawit';

    if (wrapper) {
        generateQRCodeInto(wrapper, item, 140);
    }
}

function openCaberawitQRModal(id) {
    const item = allKaryawanData.find(k => k.id === id);
    if (!item) {
        showToast('Data peserta tidak ditemukan.', 'error');
        return;
    }

    currentSelectedQRItem = item;
    const nameEl = document.getElementById('modal-qr-nama');
    const roleEl = document.getElementById('modal-qr-role');
    const idEl = document.getElementById('modal-qr-id');
    const avatarEl = document.getElementById('modal-qr-avatar');
    const container = document.getElementById('modal-qr-code-container') || document.getElementById('modal-qr-canvas-wrapper');

    if (nameEl) nameEl.textContent = item.nama;
    if (roleEl) roleEl.textContent = item.jabatan || 'Peserta Caberawit';
    if (idEl) idEl.textContent = `ID: ${item.id}`;
    if (avatarEl) avatarEl.textContent = getInitials(item.nama);

    if (container) {
        generateQRCodeInto(container, item, 180);
    }

    openModal('modal-caberawit-qr');
}

async function downloadModalBadgePNG() {
    if (!currentSelectedQRItem) {
        showToast('Pilih data peserta terlebih dahulu.', 'warning');
        return;
    }

    const item = currentSelectedQRItem;
    const container = document.getElementById('modal-qr-code-container') || document.getElementById('modal-qr-canvas-wrapper');
    if (!container) {
        showToast('Elemen QR Code tidak ditemukan.', 'error');
        return;
    }

    showToast('Menyiapkan berkas kartu QR...', 'info');

    try {
        const qrCanvas = container.querySelector('canvas');
        const qrImg = container.querySelector('img');

        let qrSource = null;
        if (qrCanvas) {
            qrSource = qrCanvas;
        } else if (qrImg && qrImg.src) {
            qrSource = await new Promise((resolve, reject) => {
                const img = new Image();
                img.crossOrigin = 'anonymous';
                img.onload = () => resolve(img);
                img.onerror = () => reject(new Error('Gagal memuat gambar QR'));
                img.src = qrImg.src;
            });
        }

        if (!qrSource) {
            showToast('QR Code belum siap untuk diunduh.', 'error');
            return;
        }

        // Render Kartu Tanda Pengenal (ID Badge) resolusi tinggi 500x680 px
        const cardCanvas = document.createElement('canvas');
        const ctx = cardCanvas.getContext('2d');
        const width = 500;
        const height = 680;
        cardCanvas.width = width;
        cardCanvas.height = height;

        // Background putih bersih
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);

        // Header Indigo
        const grad = ctx.createLinearGradient(0, 0, width, 0);
        grad.addColorStop(0, '#4338ca');
        grad.addColorStop(1, '#6366f1');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, width, 130);

        // Header Title
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 22px Arial, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('KARTU ABSENSI CABERAWIT', width / 2, 52);

        ctx.font = '13px Arial, sans-serif';
        ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
        ctx.fillText('Absensi Digital Real-time • AbsensiKu', width / 2, 78);

        // Avatar Bulat
        ctx.beginPath();
        ctx.arc(width / 2, 130, 40, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        ctx.lineWidth = 4;
        ctx.strokeStyle = '#e0e7ff';
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(width / 2, 130, 36, 0, Math.PI * 2);
        ctx.fillStyle = '#4f46e5';
        ctx.fill();

        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 24px Arial, sans-serif';
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'center';
        ctx.fillText(getInitials(item.nama), width / 2, 130);

        // Nama Lengkap Peserta
        ctx.textBaseline = 'alphabetic';
        ctx.fillStyle = '#0f172a';
        ctx.font = 'bold 22px Arial, sans-serif';
        let namaDisplay = item.nama;
        if (namaDisplay.length > 26) {
            namaDisplay = namaDisplay.substring(0, 24) + '...';
        }
        ctx.fillText(namaDisplay, width / 2, 210);

        // Role / Kelompok
        ctx.fillStyle = '#4f46e5';
        ctx.font = 'bold 15px Arial, sans-serif';
        ctx.fillText(item.jabatan || 'Peserta Caberawit', width / 2, 238);

        // ID Unik
        ctx.fillStyle = '#64748b';
        ctx.font = '13px monospace';
        ctx.fillText(`ID: ${item.id}`, width / 2, 262);

        // Box QR Code di tengah
        const boxSize = 270;
        const boxX = (width - boxSize) / 2;
        const boxY = 285;

        ctx.fillStyle = '#f8fafc';
        ctx.strokeStyle = '#e2e8f0';
        ctx.lineWidth = 2;
        if (ctx.roundRect) {
            ctx.beginPath();
            ctx.roundRect(boxX, boxY, boxSize, boxSize, 18);
            ctx.fill();
            ctx.stroke();
        } else {
            ctx.fillRect(boxX, boxY, boxSize, boxSize);
            ctx.strokeRect(boxX, boxY, boxSize, boxSize);
        }

        // Gambar QR Code di tengah box
        const pad = 18;
        ctx.drawImage(qrSource, boxX + pad, boxY + pad, boxSize - (pad * 2), boxSize - (pad * 2));

        // Teks instruksi di bawah
        ctx.fillStyle = '#64748b';
        ctx.font = '13px Arial, sans-serif';
        ctx.fillText('Pindai barcode ini ke kamera scanner untuk absensi', width / 2, 595);

        // Border luar kartu
        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 2;
        ctx.strokeRect(1, 1, width - 2, height - 2);

        // Trigger Download
        const cleanName = (item.nama || 'Caberawit').replace(/[^a-zA-Z0-9_-]/g, '_');
        const link = document.createElement('a');
        link.download = `QR-Badge-${cleanName}.png`;
        link.href = cardCanvas.toDataURL('image/png');
        link.click();

        showToast(`✅ Kartu QR "${item.nama}" berhasil diunduh!`, 'success');
    } catch (err) {
        console.error('Download QR Error:', err);
        const rawCanvas = container.querySelector('canvas');
        if (rawCanvas) {
            const cleanName = (item.nama || 'Caberawit').replace(/[^a-zA-Z0-9_-]/g, '_');
            const link = document.createElement('a');
            link.download = `QR-${cleanName}.png`;
            link.href = rawCanvas.toDataURL('image/png');
            link.click();
            showToast('QR Code berhasil diunduh!', 'success');
        } else {
            showToast('Gagal memproses unduhan kartu QR.', 'error');
        }
    }
}

function printModalBadge() {
    window.print();
}

// Aliases for compatibility
const downloadQRCodePNG = downloadModalBadgePNG;
const printCaberawitQR = printModalBadge;
const downloadQuickBadgePNG = downloadModalBadgePNG;
const printQuickBadge = printModalBadge;


// -----------------------------------------------
// 20. JURNAL GURU & KBM — Full CRUD Module
// -----------------------------------------------

let allJurnalData = [];
let filteredJurnalData = [];
let pendingDeleteJurnalId = null;

// --- INITIALIZATION & DATA LOADING ---

function initJurnalModule() {
    loadJurnalFromLocalStorage();
    if (activeEngine === 'rtdb' && rtdb) {
        setupJurnalRtdbListener();
    } else if (activeEngine === 'firestore' && db) {
        setupJurnalFirestoreListener();
    }
    renderJurnalData();
}

function setupJurnalRtdbListener() {
    if (!rtdb) return;
    rtdb.ref('jurnal').on('value', (snapshot) => {
        const val = snapshot.val();
        if (val) {
            allJurnalData = Object.entries(val)
                .map(([id, item]) => ({ id, ...item }))
                .sort((a, b) => {
                    const tA = Number(a.timestamp) || new Date(`${a.tanggal} ${a.jam || '00:00'}`).getTime() || 0;
                    const tB = Number(b.timestamp) || new Date(`${b.tanggal} ${b.jam || '00:00'}`).getTime() || 0;
                    return tB - tA;
                });
        } else {
            allJurnalData = [];
        }
        saveJurnalToLocalStorage();
        renderJurnalData();
    });
}

function setupJurnalFirestoreListener() {
    if (!db) return;
    db.collection('jurnal').onSnapshot((snapshot) => {
        if (!snapshot.empty) {
            allJurnalData = [];
            snapshot.forEach(doc => {
                allJurnalData.push({ id: doc.id, ...doc.data() });
            });
            allJurnalData.sort((a, b) => (Number(b.timestamp) || 0) - (Number(a.timestamp) || 0));
        } else {
            allJurnalData = [];
        }
        saveJurnalToLocalStorage();
        renderJurnalData();
    });
}

function saveJurnalToLocalStorage() {
    try {
        localStorage.setItem('absensiku_jurnal', JSON.stringify(allJurnalData));
    } catch (e) {}
}

function loadJurnalFromLocalStorage() {
    try {
        const data = localStorage.getItem('absensiku_jurnal');
        if (data) {
            allJurnalData = JSON.parse(data);
        }
    } catch (e) {}
}

// --- MODAL HANDLERS ---

function openAddJurnalModal() {
    document.getElementById('jurnal-edit-id').value = '';
    document.getElementById('jurnal-form').reset();
    document.getElementById('jurnal-modal-title').textContent = 'Catat Jurnal KBM';
    document.getElementById('jurnal-submit-text').textContent = 'Simpan Jurnal KBM';

    // Set default date and time
    const now = new Date();
    document.getElementById('jurnal-tanggal').value = formatDateISO(now);
    document.getElementById('jurnal-jam').value = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

    openModal('modal-jurnal');
}

function openEditJurnalModal(id) {
    const item = allJurnalData.find(j => j.id === id);
    if (!item) return;

    document.getElementById('jurnal-edit-id').value = id;
    document.getElementById('jurnal-modal-title').textContent = 'Edit Jurnal KBM';
    document.getElementById('jurnal-submit-text').textContent = 'Perbarui Jurnal';

    document.getElementById('jurnal-guru').value = item.guru || '';
    document.getElementById('jurnal-tanggal').value = item.tanggal || '';
    document.getElementById('jurnal-jam').value = item.jam || '';
    document.getElementById('jurnal-kelas').value = item.kelas || '';
    document.getElementById('jurnal-mapel').value = item.mapel || '';
    document.getElementById('jurnal-materi').value = item.materi || '';
    document.getElementById('jurnal-kegiatan').value = item.kegiatan || '';
    document.getElementById('jurnal-hadir').value = item.hadir || '';
    document.getElementById('jurnal-tidak-hadir').value = item.tidakHadir || '';
    document.getElementById('jurnal-catatan').value = item.catatan || '';

    openModal('modal-jurnal');
}

function showJurnalDetail(id) {
    const item = allJurnalData.find(j => j.id === id);
    if (!item) return;

    const tanggalFormatted = item.tanggal ? new Date(item.tanggal + 'T00:00:00').toLocaleDateString('id-ID', {
        weekday: 'long', year: 'numeric', month: 'long', day: 'numeric'
    }) : '-';

    const totalSantri = (parseInt(item.hadir) || 0) + (parseInt(item.tidakHadir) || 0);
    const pctHadir = totalSantri > 0 ? Math.round(((parseInt(item.hadir) || 0) / totalSantri) * 100) : 0;

    const container = document.getElementById('jurnal-detail-content');
    container.innerHTML = `
        <div class="bg-gradient-to-br from-primary-50 to-indigo-50 rounded-2xl p-4 border border-primary-100">
            <div class="flex items-center gap-3 mb-3">
                <div class="w-10 h-10 rounded-xl bg-gradient-to-br from-primary-500 to-primary-700 flex items-center justify-center text-white shadow-md">
                    <i class="fa-solid fa-chalkboard-user text-sm"></i>
                </div>
                <div>
                    <p class="text-sm font-bold text-surface-900">${escapeHtml(item.guru || '-')}</p>
                    <p class="text-[11px] text-surface-500">${tanggalFormatted} • ${escapeHtml(item.jam || '-')} WIB</p>
                </div>
            </div>
        </div>

        <div class="grid grid-cols-2 gap-3">
            <div class="bg-surface-50 rounded-xl p-3 border border-surface-100">
                <p class="text-[10px] text-surface-400 font-semibold uppercase mb-0.5">Kelas</p>
                <p class="text-xs font-bold text-surface-800">${escapeHtml(item.kelas || '-')}</p>
            </div>
            <div class="bg-surface-50 rounded-xl p-3 border border-surface-100">
                <p class="text-[10px] text-surface-400 font-semibold uppercase mb-0.5">Mata Pelajaran</p>
                <p class="text-xs font-bold text-surface-800">${escapeHtml(item.mapel || '-')}</p>
            </div>
        </div>

        <div class="bg-surface-50 rounded-xl p-3 border border-surface-100">
            <p class="text-[10px] text-surface-400 font-semibold uppercase mb-1">
                <i class="fa-solid fa-file-lines text-primary-400 mr-0.5"></i> Materi Pokok
            </p>
            <p class="text-xs text-surface-800 leading-relaxed">${escapeHtml(item.materi || '-')}</p>
        </div>

        ${item.kegiatan ? `
        <div class="bg-surface-50 rounded-xl p-3 border border-surface-100">
            <p class="text-[10px] text-surface-400 font-semibold uppercase mb-1">
                <i class="fa-solid fa-pen-clip text-primary-400 mr-0.5"></i> Kegiatan
            </p>
            <p class="text-xs text-surface-800 leading-relaxed">${escapeHtml(item.kegiatan)}</p>
        </div>` : ''}

        <div class="grid grid-cols-3 gap-2">
            <div class="bg-emerald-50 rounded-xl p-3 text-center border border-emerald-100">
                <p class="text-lg font-extrabold text-emerald-600">${item.hadir || 0}</p>
                <p class="text-[10px] font-semibold text-emerald-600/70">Hadir</p>
            </div>
            <div class="bg-rose-50 rounded-xl p-3 text-center border border-rose-100">
                <p class="text-lg font-extrabold text-rose-600">${item.tidakHadir || 0}</p>
                <p class="text-[10px] font-semibold text-rose-600/70">Absen</p>
            </div>
            <div class="bg-primary-50 rounded-xl p-3 text-center border border-primary-100">
                <p class="text-lg font-extrabold text-primary-600">${pctHadir}%</p>
                <p class="text-[10px] font-semibold text-primary-600/70">% Hadir</p>
            </div>
        </div>

        ${item.catatan ? `
        <div class="bg-amber-50 rounded-xl p-3 border border-amber-100">
            <p class="text-[10px] text-amber-700 font-semibold uppercase mb-1">
                <i class="fa-solid fa-clipboard-check text-amber-500 mr-0.5"></i> Catatan Evaluasi
            </p>
            <p class="text-xs text-amber-900 leading-relaxed">${escapeHtml(item.catatan)}</p>
        </div>` : ''}

        <div class="flex items-center gap-2 pt-2">
            <button onclick="closeModal('modal-jurnal-detail'); openEditJurnalModal('${item.id}')"
                class="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2.5 bg-primary-50 hover:bg-primary-100 text-primary-700 text-xs font-semibold rounded-xl border border-primary-200 transition-all">
                <i class="fa-solid fa-pen-to-square text-[10px]"></i> Edit
            </button>
            <button onclick="closeModal('modal-jurnal-detail'); confirmDeleteJurnal('${item.id}')"
                class="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2.5 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold rounded-xl border border-rose-200 transition-all">
                <i class="fa-solid fa-trash-can text-[10px]"></i> Hapus
            </button>
        </div>
    `;

    openModal('modal-jurnal-detail');
}

// --- CRUD OPERATIONS ---

async function handleSubmitJurnal(event) {
    event.preventDefault();

    LivewireEngine.startLoading('jurnal');
    const editId = document.getElementById('jurnal-edit-id').value;
    const data = {
        guru: document.getElementById('jurnal-guru').value.trim(),
        tanggal: document.getElementById('jurnal-tanggal').value,
        jam: document.getElementById('jurnal-jam').value,
        kelas: document.getElementById('jurnal-kelas').value,
        mapel: document.getElementById('jurnal-mapel').value,
        materi: document.getElementById('jurnal-materi').value.trim(),
        kegiatan: document.getElementById('jurnal-kegiatan').value.trim(),
        hadir: parseInt(document.getElementById('jurnal-hadir').value) || 0,
        tidakHadir: parseInt(document.getElementById('jurnal-tidak-hadir').value) || 0,
        catatan: document.getElementById('jurnal-catatan').value.trim(),
        timestamp: Date.now()
    };

    try {
        if (editId) {
            // UPDATE
            if (activeEngine === 'rtdb' && rtdb) {
                await rtdb.ref(`jurnal/${editId}`).update(data);
            } else if (activeEngine === 'firestore' && db) {
                await db.collection('jurnal').doc(editId).update(data);
            } else {
                const idx = allJurnalData.findIndex(j => j.id === editId);
                if (idx !== -1) allJurnalData[idx] = { ...allJurnalData[idx], ...data };
                saveJurnalToLocalStorage();
            }
            LivewireEngine.highlightRow(editId);
            renderJurnalData();
            showToast('Jurnal KBM berhasil diperbarui!', 'success');
        } else {
            // CREATE
            let newId = null;
            if (activeEngine === 'rtdb' && rtdb) {
                const pushRef = await rtdb.ref('jurnal').push(data);
                newId = pushRef.key;
            } else if (activeEngine === 'firestore' && db) {
                const docRef = await db.collection('jurnal').add(data);
                newId = docRef.id;
            } else {
                data.id = 'jurnal-' + Date.now() + '-' + Math.random().toString(36).substr(2, 5);
                newId = data.id;
                allJurnalData.unshift(data);
                saveJurnalToLocalStorage();
            }
            if (newId) LivewireEngine.highlightRow(newId);
            renderJurnalData();
            showToast('Jurnal KBM baru berhasil disimpan!', 'success');
        }
    } catch (err) {
        console.error('Jurnal save error:', err);
        showToast('Gagal menyimpan jurnal. Coba lagi.', 'error');
    } finally {
        LivewireEngine.stopLoading('jurnal');
    }

    closeModal('modal-jurnal');
}

function confirmDeleteJurnal(id) {
    pendingDeleteJurnalId = id;
    openModal('modal-delete-jurnal');
}

async function executeDeleteJurnal() {
    if (!pendingDeleteJurnalId) return;
    const deleteId = pendingDeleteJurnalId;

    try {
        await LivewireEngine.animateRowDelete('#jurnal-row-' + deleteId);

        if (activeEngine === 'rtdb' && rtdb) {
            await rtdb.ref(`jurnal/${deleteId}`).remove();
        } else if (activeEngine === 'firestore' && db) {
            await db.collection('jurnal').doc(deleteId).delete();
        } else {
            allJurnalData = allJurnalData.filter(j => j.id !== deleteId);
            saveJurnalToLocalStorage();
        }
        renderJurnalData();
        showToast('Jurnal berhasil dihapus.', 'success');
    } catch (err) {
        console.error('Delete jurnal error:', err);
        showToast('Gagal menghapus jurnal.', 'error');
    }

    pendingDeleteJurnalId = null;
    closeModal('modal-delete-jurnal');
}

// --- RENDERING ---

function renderJurnalData() {
    filterJurnalTable();
}

function filterJurnalTable() {
    LivewireEngine.startLoading('jurnal');
    LivewireEngine.debounce('filter-jurnal', () => {
        const searchEl = document.getElementById('search-jurnal');
        const periodeEl = document.getElementById('filter-jurnal-periode');
        const tanggalEl = document.getElementById('filter-jurnal-tanggal');
        const kelasEl = document.getElementById('filter-jurnal-kelas');
        const mapelEl = document.getElementById('filter-jurnal-mapel');

        const searchTerm = (searchEl?.value || '').toLowerCase().trim();
        const periode = periodeEl?.value || 'semua';
        const tanggalFilter = tanggalEl?.value || '';
        const kelasFilter = kelasEl?.value || 'semua';
        const mapelFilter = mapelEl?.value || 'semua';

        const todayStr = formatDateISO(new Date());
        const now = new Date();
        const weekStart = new Date(now);
        weekStart.setDate(now.getDate() - now.getDay());
        const weekStartStr = formatDateISO(weekStart);
        const monthStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;

        filteredJurnalData = allJurnalData.filter(item => {
            // Search filter
            if (searchTerm) {
                const searchable = `${item.guru || ''} ${item.materi || ''} ${item.kelas || ''} ${item.mapel || ''} ${item.kegiatan || ''} ${item.catatan || ''}`.toLowerCase();
                if (!searchable.includes(searchTerm)) return false;
            }

            // Specific date filter
            if (tanggalFilter && item.tanggal !== tanggalFilter) return false;

            // Periode filter
            if (periode === 'hari-ini' && item.tanggal !== todayStr) return false;
            if (periode === 'minggu-ini' && item.tanggal < weekStartStr) return false;
            if (periode === 'bulan-ini' && item.tanggal < monthStart) return false;

            // Kelas filter
            if (kelasFilter !== 'semua' && item.kelas !== kelasFilter) return false;

            // Mapel filter
            if (mapelFilter !== 'semua' && item.mapel !== mapelFilter) return false;

            return true;
        });

        renderJurnalTable(filteredJurnalData);
        renderJurnalCardList(filteredJurnalData);
        updateJurnalStats();
        LivewireEngine.stopLoading('jurnal');
    }, 180);
}

function renderJurnalTable(data) {
    const tbody = document.getElementById('jurnal-table-body');
    const emptyEl = document.getElementById('jurnal-empty');
    const countEl = document.getElementById('jurnal-count');

    if (!tbody) return;

    if (countEl) countEl.textContent = data.length;

    if (data.length === 0) {
        tbody.innerHTML = '';
        if (emptyEl) emptyEl.classList.remove('hidden'), emptyEl.classList.add('flex');
        return;
    }

    if (emptyEl) emptyEl.classList.add('hidden'), emptyEl.classList.remove('flex');

    tbody.innerHTML = data.map(item => {
        const isNew = LivewireEngine.isHighlighted(item.id);
        const highlightClass = isNew ? 'livewire-row-highlight' : '';
        const tanggalFormatted = item.tanggal ? new Date(item.tanggal + 'T00:00:00').toLocaleDateString('id-ID', {
            day: 'numeric', month: 'short', year: 'numeric'
        }) : '-';
        const totalSantri = (parseInt(item.hadir) || 0) + (parseInt(item.tidakHadir) || 0);
        const pctHadir = totalSantri > 0 ? Math.round(((parseInt(item.hadir) || 0) / totalSantri) * 100) : 0;
        const pctColor = pctHadir >= 80 ? 'emerald' : pctHadir >= 50 ? 'amber' : 'rose';

        return `
        <tr id="jurnal-row-${item.id}" data-livewire-id="${item.id}" class="hover:bg-surface-50/50 transition-colors ${highlightClass}">
            <td class="px-5 py-3.5">
                <p class="text-sm font-semibold text-surface-800">${tanggalFormatted}</p>
                <p class="text-[11px] text-surface-400">${escapeHtml(item.jam || '-')} WIB</p>
            </td>
            <td class="px-5 py-3.5">
                <div class="flex items-center gap-2.5">
                    <div class="w-8 h-8 rounded-lg bg-gradient-to-br from-primary-400 to-primary-600 flex items-center justify-center text-white text-xs font-bold shadow-sm">
                        ${(item.guru || '?').charAt(0).toUpperCase()}
                    </div>
                    <span class="text-sm font-semibold text-surface-800">${escapeHtml(item.guru || '-')}</span>
                </div>
            </td>
            <td class="px-5 py-3.5">
                <p class="text-xs font-semibold text-surface-800">${escapeHtml(item.kelas || '-')}</p>
                <p class="text-[11px] text-primary-600 font-medium">${escapeHtml(item.mapel || '-')}</p>
            </td>
            <td class="px-5 py-3.5 max-w-[240px]">
                <p class="text-xs text-surface-800 truncate font-medium">${escapeHtml(item.materi || '-')}</p>
                ${item.kegiatan ? `<p class="text-[11px] text-surface-400 truncate mt-0.5">${escapeHtml(item.kegiatan)}</p>` : ''}
            </td>
            <td class="px-5 py-3.5 text-center">
                <div class="inline-flex flex-col items-center gap-0.5">
                    <span class="text-sm font-bold text-${pctColor}-600">${item.hadir || 0}/${totalSantri}</span>
                    <div class="w-16 h-1.5 bg-surface-100 rounded-full overflow-hidden">
                        <div class="h-full bg-${pctColor}-500 rounded-full transition-all" style="width: ${pctHadir}%"></div>
                    </div>
                </div>
            </td>
            <td class="px-5 py-3.5 text-center">
                <div class="inline-flex items-center gap-1">
                    <button onclick="showJurnalDetail('${item.id}')"
                        class="p-2 rounded-lg hover:bg-primary-50 text-surface-400 hover:text-primary-600 transition-colors" title="Lihat Detail">
                        <i class="fa-solid fa-eye text-xs"></i>
                    </button>
                    <button onclick="openEditJurnalModal('${item.id}')"
                        class="p-2 rounded-lg hover:bg-amber-50 text-surface-400 hover:text-amber-600 transition-colors" title="Edit">
                        <i class="fa-solid fa-pen-to-square text-xs"></i>
                    </button>
                    <button onclick="confirmDeleteJurnal('${item.id}')"
                        class="p-2 rounded-lg hover:bg-rose-50 text-surface-400 hover:text-rose-600 transition-colors" title="Hapus">
                        <i class="fa-solid fa-trash-can text-xs"></i>
                    </button>
                </div>
            </td>
        </tr>`;
    }).join('');
}

function renderJurnalCardList(data) {
    const container = document.getElementById('jurnal-card-list');
    if (!container) return;

    if (data.length === 0) {
        container.innerHTML = '';
        return;
    }

    container.innerHTML = data.map(item => {
        const tanggalFormatted = item.tanggal ? new Date(item.tanggal + 'T00:00:00').toLocaleDateString('id-ID', {
            weekday: 'short', day: 'numeric', month: 'short', year: 'numeric'
        }) : '-';
        const totalSantri = (parseInt(item.hadir) || 0) + (parseInt(item.tidakHadir) || 0);
        const pctHadir = totalSantri > 0 ? Math.round(((parseInt(item.hadir) || 0) / totalSantri) * 100) : 0;
        const pctColor = pctHadir >= 80 ? 'emerald' : pctHadir >= 50 ? 'amber' : 'rose';

        return `
        <div class="p-4 hover:bg-surface-50/50 transition-colors cursor-pointer active:bg-surface-100" onclick="showJurnalDetail('${item.id}')">
            <!-- Header: Guru + Time -->
            <div class="flex items-start justify-between mb-2.5">
                <div class="flex items-center gap-2.5 min-w-0 flex-1">
                    <div class="w-9 h-9 rounded-xl bg-gradient-to-br from-primary-400 to-primary-600 flex items-center justify-center text-white text-xs font-bold shadow-sm shrink-0">
                        ${(item.guru || '?').charAt(0).toUpperCase()}
                    </div>
                    <div class="min-w-0">
                        <p class="text-sm font-bold text-surface-900 truncate">${escapeHtml(item.guru || '-')}</p>
                        <p class="text-[10px] text-surface-400">${tanggalFormatted} • ${escapeHtml(item.jam || '-')} WIB</p>
                    </div>
                </div>
                <div class="flex items-center gap-1 shrink-0 ml-2">
                    <button onclick="event.stopPropagation(); openEditJurnalModal('${item.id}')"
                        class="p-1.5 rounded-lg hover:bg-amber-50 text-surface-400 hover:text-amber-600 transition-colors">
                        <i class="fa-solid fa-pen-to-square text-[11px]"></i>
                    </button>
                    <button onclick="event.stopPropagation(); confirmDeleteJurnal('${item.id}')"
                        class="p-1.5 rounded-lg hover:bg-rose-50 text-surface-400 hover:text-rose-600 transition-colors">
                        <i class="fa-solid fa-trash-can text-[11px]"></i>
                    </button>
                </div>
            </div>

            <!-- Tags: Kelas + Mapel -->
            <div class="flex flex-wrap items-center gap-1.5 mb-2">
                <span class="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-primary-50 text-primary-700 border border-primary-100">
                    <i class="fa-solid fa-users text-[8px]"></i> ${escapeHtml(item.kelas || '-')}
                </span>
                <span class="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-100">
                    <i class="fa-solid fa-book text-[8px]"></i> ${escapeHtml(item.mapel || '-')}
                </span>
            </div>

            <!-- Materi -->
            <p class="text-xs text-surface-700 leading-relaxed mb-2 line-clamp-2">
                <i class="fa-solid fa-file-lines text-surface-300 mr-1 text-[10px]"></i>
                ${escapeHtml(item.materi || '-')}
            </p>

            <!-- Kehadiran Bar -->
            <div class="flex items-center justify-between bg-surface-50 rounded-xl px-3 py-2 border border-surface-100">
                <div class="flex items-center gap-3">
                    <div class="flex items-center gap-1">
                        <i class="fa-solid fa-user-check text-[10px] text-emerald-500"></i>
                        <span class="text-xs font-bold text-emerald-600">${item.hadir || 0}</span>
                    </div>
                    <div class="flex items-center gap-1">
                        <i class="fa-solid fa-user-xmark text-[10px] text-rose-400"></i>
                        <span class="text-xs font-bold text-rose-500">${item.tidakHadir || 0}</span>
                    </div>
                </div>
                <div class="flex items-center gap-2">
                    <div class="w-20 h-1.5 bg-surface-200 rounded-full overflow-hidden">
                        <div class="h-full bg-${pctColor}-500 rounded-full transition-all" style="width: ${pctHadir}%"></div>
                    </div>
                    <span class="text-[11px] font-bold text-${pctColor}-600">${pctHadir}%</span>
                </div>
            </div>
        </div>`;
    }).join('');
}

function updateJurnalStats() {
    const todayStr = formatDateISO(new Date());

    // Total jurnal
    const totalEl = document.getElementById('stat-total-jurnal');
    if (totalEl) totalEl.textContent = allJurnalData.length;

    // KBM hari ini
    const hariIniCount = allJurnalData.filter(j => j.tanggal === todayStr).length;
    const hariIniEl = document.getElementById('stat-jurnal-hari-ini');
    if (hariIniEl) hariIniEl.textContent = hariIniCount;

    // Guru aktif (unique guru names)
    const uniqueGuru = new Set(allJurnalData.map(j => (j.guru || '').trim().toLowerCase()).filter(Boolean));
    const guruEl = document.getElementById('stat-guru-aktif');
    if (guruEl) guruEl.textContent = uniqueGuru.size;

    // Total santri mengikuti KBM (sum of all hadir)
    const totalSantriHadir = allJurnalData.reduce((sum, j) => sum + (parseInt(j.hadir) || 0), 0);
    const santriEl = document.getElementById('stat-santri-kbm');
    if (santriEl) santriEl.textContent = totalSantriHadir;

    // Badge hari ini di nav
    const badgeEl = document.getElementById('badge-jurnal-today');
    if (badgeEl) {
        if (hariIniCount > 0) {
            badgeEl.textContent = hariIniCount;
            badgeEl.classList.remove('hidden');
        } else {
            badgeEl.classList.add('hidden');
        }
    }

    // Jurnal count in toolbar
    const countEl = document.getElementById('jurnal-count');
    if (countEl) countEl.textContent = filteredJurnalData.length;
}

function resetJurnalFilters() {
    const searchEl = document.getElementById('search-jurnal');
    const periodeEl = document.getElementById('filter-jurnal-periode');
    const tanggalEl = document.getElementById('filter-jurnal-tanggal');
    const kelasEl = document.getElementById('filter-jurnal-kelas');
    const mapelEl = document.getElementById('filter-jurnal-mapel');

    if (searchEl) searchEl.value = '';
    if (periodeEl) periodeEl.value = 'semua';
    if (tanggalEl) tanggalEl.value = '';
    if (kelasEl) kelasEl.value = 'semua';
    if (mapelEl) mapelEl.value = 'semua';

    filterJurnalTable();
    showToast('Filter jurnal direset.', 'info');
}

// --- EXPORT & PRINT ---

function exportJurnalToCSV() {
    if (filteredJurnalData.length === 0) {
        showToast('Tidak ada data jurnal untuk diexport.', 'info');
        return;
    }

    const headers = ['Tanggal', 'Jam', 'Guru Pengajar', 'Kelas', 'Mata Pelajaran', 'Materi Pokok', 'Kegiatan', 'Hadir', 'Tidak Hadir', 'Catatan'];
    const rows = filteredJurnalData.map(j => [
        j.tanggal || '',
        j.jam || '',
        j.guru || '',
        j.kelas || '',
        j.mapel || '',
        (j.materi || '').replace(/"/g, '""'),
        (j.kegiatan || '').replace(/"/g, '""'),
        j.hadir || 0,
        j.tidakHadir || 0,
        (j.catatan || '').replace(/"/g, '""')
    ]);

    const csvContent = [headers, ...rows].map(r => r.map(c => `"${c}"`).join(',')).join('\n');
    const BOM = '\uFEFF';
    const blob = new Blob([BOM + csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Jurnal_KBM_${formatDateISO(new Date())}.csv`;
    link.click();
    URL.revokeObjectURL(url);
    showToast('Data jurnal berhasil diexport ke CSV!', 'success');
}

function printJurnalReport() {
    if (filteredJurnalData.length === 0) {
        showToast('Tidak ada data jurnal untuk dicetak.', 'info');
        return;
    }

    const printRows = filteredJurnalData.map((j, i) => `
        <tr>
            <td style="padding:6px 8px;border:1px solid #ddd;font-size:11px;text-align:center">${i + 1}</td>
            <td style="padding:6px 8px;border:1px solid #ddd;font-size:11px">${j.tanggal || '-'}<br><small>${j.jam || ''} WIB</small></td>
            <td style="padding:6px 8px;border:1px solid #ddd;font-size:11px;font-weight:600">${escapeHtml(j.guru || '-')}</td>
            <td style="padding:6px 8px;border:1px solid #ddd;font-size:11px">${escapeHtml(j.kelas || '-')}</td>
            <td style="padding:6px 8px;border:1px solid #ddd;font-size:11px">${escapeHtml(j.mapel || '-')}</td>
            <td style="padding:6px 8px;border:1px solid #ddd;font-size:11px">${escapeHtml(j.materi || '-')}</td>
            <td style="padding:6px 8px;border:1px solid #ddd;font-size:11px;text-align:center">${j.hadir || 0}</td>
            <td style="padding:6px 8px;border:1px solid #ddd;font-size:11px;text-align:center">${j.tidakHadir || 0}</td>
        </tr>
    `).join('');

    const printWindow = window.open('', '_blank');
    printWindow.document.write(`
        <html>
        <head>
            <title>Rekap Jurnal KBM</title>
            <style>
                body { font-family: 'Segoe UI', sans-serif; padding: 20px; color: #333; }
                h2 { text-align: center; margin-bottom: 4px; }
                p.sub { text-align: center; color: #666; font-size: 12px; margin-bottom: 20px; }
                table { width: 100%; border-collapse: collapse; }
                th { background: #4f46e5; color: #fff; padding: 8px; font-size: 11px; text-align: left; border: 1px solid #4338ca; }
                @media print { body { padding: 0; } }
            </style>
        </head>
        <body>
            <h2>Rekap Jurnal Kegiatan Belajar Mengajar (KBM)</h2>
            <p class="sub">Dicetak pada: ${new Date().toLocaleDateString('id-ID', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })} — Total: ${filteredJurnalData.length} data</p>
            <table>
                <thead>
                    <tr>
                        <th>No</th><th>Tanggal</th><th>Guru</th><th>Kelas</th><th>Mapel</th><th>Materi</th><th>Hadir</th><th>Absen</th>
                    </tr>
                </thead>
                <tbody>${printRows}</tbody>
            </table>
        </body>
        </html>
    `);
    printWindow.document.close();
    setTimeout(() => printWindow.print(), 500);
    showToast('Halaman cetak rekap jurnal dibuka!', 'info');
}

// -----------------------------------------------
// 21. RAPORT CABERAWIT — EVALUASI KEKURANGAN MATERI
// -----------------------------------------------

let allRaportData = [];
let filteredRaportData = [];
let pendingDeleteRaportId = null;

// --- PRIVATE RAPORT TOKEN & SCOPED SNAPSHOT SYNC ---
const RAPORT_TOKEN_CHARSET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
const RAPORT_LOCAL_SHARE_PREFIX = 'absensiku_raport_shared_';
const lastSyncedPrivateRaportHash = new Map();
let bulkPrivateRaportSyncTimer = null;

function isValidPrivateRaportToken(raw) {
    return /^[A-Za-z0-9_-]{12,64}$/.test(String(raw || '').trim());
}

function generateRaportPrivacyToken(length = 20) {
    const chars = RAPORT_TOKEN_CHARSET;
    const result = [];
    if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
        const bytes = new Uint8Array(length);
        window.crypto.getRandomValues(bytes);
        for (let i = 0; i < length; i++) {
            result.push(chars[bytes[i] % chars.length]);
        }
    } else {
        for (let i = 0; i < length; i++) {
            result.push(chars[Math.floor(Math.random() * chars.length)]);
        }
    }
    return result.join('');
}

function normalizeStudentNameKey(nama) {
    return String(nama || '').trim().toLowerCase();
}

function getRaportPortalBaseUrl() {
    const cleanPath = window.location.pathname.endsWith('/')
        ? window.location.pathname
        : window.location.pathname.replace(/[^/]*$/, '');
    return `${window.location.origin}${cleanPath}raport.html`;
}

function ensureStudentRaportToken(nama, persistToCloud = true) {
    const key = normalizeStudentNameKey(nama);
    if (!key) return '';

    const student = allKaryawanData.find(k => normalizeStudentNameKey(k.nama) === key);
    if (student) {
        if (isValidPrivateRaportToken(student.raportToken)) {
            return student.raportToken;
        }
        // Check if an existing raport already assigned a token for this name
        const existingFromRaport = allRaportData.find(r =>
            normalizeStudentNameKey(r.nama) === key && isValidPrivateRaportToken(r.studentToken)
        );
        const token = existingFromRaport ? existingFromRaport.studentToken : generateRaportPrivacyToken();
        student.raportToken = token;
        saveKaryawanToLocalStorage();

        if (persistToCloud && isFirebaseConnected && student.id) {
            if (activeEngine === 'rtdb' && rtdb) {
                rtdb.ref(`karyawan/${student.id}/raportToken`).set(token).catch(() => {});
            } else if (activeEngine === 'firestore' && db) {
                db.collection('karyawan').doc(student.id).update({ raportToken: token }).catch(() => {});
            }
        }
        return token;
    }

    // Fallback: student exists only in raport records (not in karyawan master list)
    const matchingRaports = allRaportData.filter(r => normalizeStudentNameKey(r.nama) === key);
    const existingRaportToken = matchingRaports.find(r => isValidPrivateRaportToken(r.studentToken))?.studentToken;
    if (existingRaportToken) return existingRaportToken;

    const newToken = generateRaportPrivacyToken();
    let changed = false;
    matchingRaports.forEach(r => {
        r.studentToken = newToken;
        changed = true;
        if (persistToCloud && isFirebaseConnected && r.id) {
            if (activeEngine === 'rtdb' && rtdb) {
                rtdb.ref(`raport/${r.id}/studentToken`).set(newToken).catch(() => {});
            } else if (activeEngine === 'firestore' && db) {
                db.collection('raport').doc(r.id).update({ studentToken: newToken }).catch(() => {});
            }
        }
    });
    if (changed) saveRaportToLocalStorage();
    return newToken;
}

function buildPrivateRaportPayload(nama, token) {
    const key = normalizeStudentNameKey(nama);
    const student = allKaryawanData.find(k => normalizeStudentNameKey(k.nama) === key);
    const studentRaports = allRaportData
        .filter(r => normalizeStudentNameKey(r.nama) === key)
        .sort((a, b) => (Number(b.timestamp) || 0) - (Number(a.timestamp) || 0));

    const studentAbsensi = allAbsensiData.filter(a => normalizeStudentNameKey(a.nama) === key);
    const hadir = studentAbsensi.filter(a => a.status === 'Hadir').length;
    const izin = studentAbsensi.filter(a => a.status === 'Izin').length;
    const sakit = studentAbsensi.filter(a => a.status === 'Sakit').length;
    const alpa = studentAbsensi.filter(a => a.status === 'Alpa').length;
    const total = hadir + izin + sakit + alpa;
    const persen = total > 0 ? Math.round((hadir / total) * 100) : 100;

    const sanitizedRaports = {};
    studentRaports.forEach(r => {
        if (!r || !r.id) return;
        sanitizedRaports[r.id] = {
            id: r.id,
            nama: r.nama || '',
            kelas: r.kelas || (student ? student.jabatan : '') || 'Caberawit',
            periode: r.periode || '',
            mapel: r.mapel || '',
            kekurangan: r.kekurangan || '',
            saran: r.saran || '',
            predikat: r.predikat || 'Baik',
            status: r.status || 'Draft',
            catatan: r.catatan || '',
            timestamp: Number(r.timestamp) || Date.now()
        };
    });

    const displayName = student ? student.nama : (studentRaports[0]?.nama || nama);
    const displayClass = (student && student.jabatan) ? student.jabatan : (studentRaports[0]?.kelas || 'Peserta Caberawit');

    return {
        token,
        student: {
            nama: displayName,
            kelas: displayClass
        },
        attendance: { hadir, izin, sakit, alpa, total, persen },
        raports: sanitizedRaports,
        updatedAt: Date.now()
    };
}

function writeLocalScopedRaportSnapshot(token, payload) {
    try {
        localStorage.setItem(`${RAPORT_LOCAL_SHARE_PREFIX}${token}`, JSON.stringify(payload));
    } catch (e) {}
}

function syncPrivateRaportSnapshot(nama, force = false) {
    const key = normalizeStudentNameKey(nama);
    if (!key) return '';

    const token = ensureStudentRaportToken(nama, true);
    if (!isValidPrivateRaportToken(token)) return '';

    const payload = buildPrivateRaportPayload(nama, token);
    const fingerprint = JSON.stringify({
        student: payload.student,
        attendance: payload.attendance,
        raports: payload.raports
    });

    writeLocalScopedRaportSnapshot(token, payload);

    if (!force && lastSyncedPrivateRaportHash.get(token) === fingerprint) {
        return token;
    }

    lastSyncedPrivateRaportHash.set(token, fingerprint);

    if (isFirebaseConnected) {
        if (activeEngine === 'rtdb' && rtdb) {
            rtdb.ref(`raport_shared/${token}`).set(payload).catch(e => console.warn('Sync raport_shared RTDB:', e));
        } else if (activeEngine === 'firestore' && db) {
            db.collection('raport_shared').doc(token).set(payload).catch(e => console.warn('Sync raport_shared Firestore:', e));
        }
    }

    return token;
}

function syncPrivateRaportSnapshotIfTracked(nama) {
    const key = normalizeStudentNameKey(nama);
    if (!key) return;
    const student = allKaryawanData.find(k => normalizeStudentNameKey(k.nama) === key);
    const hasToken = Boolean(student && isValidPrivateRaportToken(student.raportToken));
    const hasRaport = allRaportData.some(r => normalizeStudentNameKey(r.nama) === key);
    if (hasToken || hasRaport) {
        syncPrivateRaportSnapshot(nama, false);
    }
}

function deletePrivateRaportSnapshotByToken(token) {
    if (!isValidPrivateRaportToken(token)) return;
    lastSyncedPrivateRaportHash.delete(token);
    try {
        localStorage.removeItem(`${RAPORT_LOCAL_SHARE_PREFIX}${token}`);
    } catch (e) {}

    if (isFirebaseConnected) {
        if (activeEngine === 'rtdb' && rtdb) {
            rtdb.ref(`raport_shared/${token}`).remove().catch(() => {});
        } else if (activeEngine === 'firestore' && db) {
            db.collection('raport_shared').doc(token).delete().catch(() => {});
        }
    }
}

function clearAllLocalScopedRaportSnapshots() {
    lastSyncedPrivateRaportHash.clear();
    try {
        const keysToRemove = [];
        for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            if (k && k.startsWith(RAPORT_LOCAL_SHARE_PREFIX)) {
                keysToRemove.push(k);
            }
        }
        keysToRemove.forEach(k => localStorage.removeItem(k));
    } catch (e) {}
}

function syncAllPrivateRaportSnapshots(force = false) {
    const nameMap = new Map();
    allKaryawanData.forEach(k => {
        const key = normalizeStudentNameKey(k.nama);
        if (key) nameMap.set(key, k.nama);
    });
    allRaportData.forEach(r => {
        const key = normalizeStudentNameKey(r.nama);
        if (key && !nameMap.has(key)) nameMap.set(key, r.nama);
    });

    nameMap.forEach((displayName) => {
        syncPrivateRaportSnapshot(displayName, force);
    });
}

function scheduleBulkPrivateRaportSnapshotsSync() {
    if (bulkPrivateRaportSyncTimer) clearTimeout(bulkPrivateRaportSyncTimer);
    bulkPrivateRaportSyncTimer = setTimeout(() => {
        bulkPrivateRaportSyncTimer = null;
        syncAllPrivateRaportSnapshots(false);
    }, 900);
}

function getPrivateRaportUrlForStudent(nama, raportId = '') {
    const token = syncPrivateRaportSnapshot(nama, false);
    if (!token) return '';
    const params = new URLSearchParams();
    params.set('t', token);
    if (raportId) params.set('r', raportId);
    return `${getRaportPortalBaseUrl()}?${params.toString()}`;
}

function resetStudentRaportToken(nama) {
    const key = normalizeStudentNameKey(nama);
    if (!key) return '';

    const student = allKaryawanData.find(k => normalizeStudentNameKey(k.nama) === key);
    const matchingRaports = allRaportData.filter(r => normalizeStudentNameKey(r.nama) === key);
    const oldToken = (student && isValidPrivateRaportToken(student.raportToken))
        ? student.raportToken
        : (matchingRaports.find(r => isValidPrivateRaportToken(r.studentToken))?.studentToken || '');

    if (oldToken) {
        deletePrivateRaportSnapshotByToken(oldToken);
    }

    const newToken = generateRaportPrivacyToken();

    if (student) {
        student.raportToken = newToken;
        saveKaryawanToLocalStorage();
        if (isFirebaseConnected && student.id) {
            if (activeEngine === 'rtdb' && rtdb) {
                rtdb.ref(`karyawan/${student.id}/raportToken`).set(newToken).catch(() => {});
            } else if (activeEngine === 'firestore' && db) {
                db.collection('karyawan').doc(student.id).update({ raportToken: newToken }).catch(() => {});
            }
        }
    }

    if (matchingRaports.length > 0) {
        matchingRaports.forEach(r => {
            r.studentToken = newToken;
            if (isFirebaseConnected && r.id) {
                if (activeEngine === 'rtdb' && rtdb) {
                    rtdb.ref(`raport/${r.id}/studentToken`).set(newToken).catch(() => {});
                } else if (activeEngine === 'firestore' && db) {
                    db.collection('raport').doc(r.id).update({ studentToken: newToken }).catch(() => {});
                }
            }
        });
        saveRaportToLocalStorage();
    }

    syncPrivateRaportSnapshot(nama, true);
    return newToken;
}

function confirmResetStudentRaportLink(raportId = '', studentId = '') {
    let targetName = '';
    if (raportId) {
        const item = allRaportData.find(r => r.id === raportId);
        targetName = item ? item.nama : '';
    } else if (studentId) {
        const student = allKaryawanData.find(k => k.id === studentId);
        targetName = student ? student.nama : '';
    }
    if (!targetName) return;

    if (!confirm(`Reset tautan privat untuk ananda "${targetName}"?\n\nTautan lama yang pernah dikirim tidak akan bisa dibuka lagi.`)) {
        return;
    }

    resetStudentRaportToken(targetName);
    if (raportId) viewRaportDetail(raportId);
    showToast(`Link privat "${targetName}" diperbarui! Link lama telah dinonaktifkan.`, 'success');
}

// --- INITIALIZATION & DATA PERSISTENCE ---

function initRaportModule() {
    loadRaportFromLocalStorage();
    if (activeEngine === 'rtdb' && rtdb) {
        setupRaportRtdbListener();
    } else if (activeEngine === 'firestore' && db) {
        setupRaportFirestoreListener();
    }
    populateRaportMuridSelect();
    renderRaportData();
    scheduleBulkPrivateRaportSnapshotsSync();
}

function loadRaportFromLocalStorage() {
    try {
        const stored = localStorage.getItem('absensiku_raport');
        if (stored) {
            allRaportData = JSON.parse(stored);
        } else {
            // Data awal contoh jika belum ada
            allRaportData = [
                {
                    id: 'raport-demo-1',
                    nama: 'Ahmad Faiz',
                    kelas: 'Caberawit Ula (SD 1-3)',
                    periode: '2026-10',
                    mapel: "Al-Qur'an & Tilawati",
                    kekurangan: "Makharijul huruf sin (س) dan syin (ش) masih sering tertukar. Panjang mad thabi'i pada akhir ayat masih kurang konsisten.",
                    saran: "Mohon didampingi mengulang Tilawati jilid 2 halaman 15-20 sebanyak 10 menit setiap ba'da Maghrib.",
                    predikat: 'Baik',
                    status: 'Dikirim',
                    catatan: 'Anak sangat antusias dan rajin masuk kelas.',
                    timestamp: Date.now() - 86400000 * 2
                },
                {
                    id: 'raport-demo-2',
                    nama: 'Fathimah Azzahra',
                    kelas: 'Caberawit PAUD/TK',
                    periode: '2026-10',
                    mapel: 'Hafalan Doa & Asmaul Husna',
                    kekurangan: 'Doa sebelum tidur lancar, namun doa bangun tidur dan doa masuk kamar mandi masih perlu pengulangan lafadz.',
                    saran: 'Mohon dibiasakan membaca doa sehari-hari bersama orang tua sebelum dan sesudah beraktivitas.',
                    predikat: 'Perlu Bimbingan',
                    status: 'Dikirim',
                    catatan: 'Daya ingat bagus, butuh dibiasakan dalam rutinitas harian di rumah.',
                    timestamp: Date.now() - 86400000 * 4
                }
            ];
            saveRaportToLocalStorage();
        }
        filteredRaportData = [...allRaportData];
        renderRaportData();
    } catch (e) {
        console.warn('Error loading raport from localStorage:', e);
    }
}

function saveRaportToLocalStorage() {
    try {
        localStorage.setItem('absensiku_raport', JSON.stringify(allRaportData));
    } catch (e) {}
}

function setupRaportRtdbListener() {
    if (!rtdb) return;
    rtdb.ref('raport').on('value', (snapshot) => {
        const val = snapshot.val();
        if (val) {
            allRaportData = Object.entries(val).map(([id, item]) => ({ id, ...item }));
            allRaportData.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
        } else {
            allRaportData = [];
        }
        saveRaportToLocalStorage();
        populateRaportMuridSelect();
        renderRaportData();
        refreshCaberawitDetailIfOpen();
        scheduleBulkPrivateRaportSnapshotsSync();
    });
}

function setupRaportFirestoreListener() {
    if (!db) return;
    db.collection('raport').onSnapshot((snapshot) => {
        if (!snapshot.empty) {
            allRaportData = [];
            snapshot.forEach(doc => {
                allRaportData.push({ id: doc.id, ...doc.data() });
            });
            allRaportData.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
        } else {
            allRaportData = [];
        }
        saveRaportToLocalStorage();
        populateRaportMuridSelect();
        renderRaportData();
        refreshCaberawitDetailIfOpen();
        scheduleBulkPrivateRaportSnapshotsSync();
    });
}

// --- POPULATE DROPDOWNS & AUTO FILL ---

function populateRaportMuridSelect() {
    const select = document.getElementById('raport-nama');
    if (select) {
        const currentVal = select.value;
        select.innerHTML = '<option value="">— Pilih Caberawit —</option>';

        if (allKaryawanData && allKaryawanData.length > 0) {
            allKaryawanData.forEach(item => {
                const opt = document.createElement('option');
                opt.value = item.nama;
                opt.textContent = `${item.nama} (${item.jabatan || 'Caberawit'})`;
                opt.dataset.kelas = item.jabatan || '';
                opt.dataset.telepon = item.telepon || '';
                select.appendChild(opt);
            });
        }

        if (currentVal) select.value = currentVal;

        // Listener auto-select kelas saat nama murid dipilih
        select.onchange = function() {
            const selectedOpt = select.options[select.selectedIndex];
            if (selectedOpt && selectedOpt.dataset.kelas) {
                const kelasInput = document.getElementById('raport-kelas');
                if (kelasInput) {
                    const kVal = selectedOpt.dataset.kelas;
                    for (let i = 0; i < kelasInput.options.length; i++) {
                        if (kelasInput.options[i].value.toLowerCase().includes(kVal.toLowerCase()) ||
                            kVal.toLowerCase().includes(kelasInput.options[i].value.toLowerCase())) {
                            kelasInput.selectedIndex = i;
                            break;
                        }
                    }
                }
            }
        };
    }

    // Populate private link banner selector (all registered + raport students)
    const shareSelect = document.getElementById('raport-share-student-select');
    if (shareSelect) {
        const curShareVal = shareSelect.value;
        const nameMap = new Map();
        (allKaryawanData || []).forEach(k => {
            const clean = (k.nama || '').trim();
            if (clean) nameMap.set(clean.toLowerCase(), clean);
        });
        (allRaportData || []).forEach(r => {
            const clean = (r.nama || '').trim();
            if (clean && !nameMap.has(clean.toLowerCase())) nameMap.set(clean.toLowerCase(), clean);
        });

        const sortedNames = Array.from(nameMap.values()).sort((a, b) => a.localeCompare(b));
        shareSelect.innerHTML = '<option value="">— Pilih Murid —</option>';
        sortedNames.forEach(nama => {
            const opt = document.createElement('option');
            opt.value = nama;
            opt.textContent = nama;
            shareSelect.appendChild(opt);
        });
        if (curShareVal && sortedNames.includes(curShareVal)) {
            shareSelect.value = curShareVal;
        }
    }
}

// --- MODAL & FORM OPERATIONS ---

function openAddRaportModal() {
    const form = document.getElementById('raport-form');
    if (form) form.reset();

    document.getElementById('raport-edit-id').value = '';
    document.getElementById('raport-modal-title').textContent = 'Tambah Raport Caberawit';
    document.getElementById('raport-submit-text').textContent = 'Simpan Raport';

    // Set default periode ke bulan sekarang YYYY-MM
    const now = new Date();
    const curMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const periodeEl = document.getElementById('raport-periode');
    if (periodeEl) periodeEl.value = curMonth;

    populateRaportMuridSelect();
    openModal('modal-raport');
}

function openEditRaportModal(id) {
    const item = allRaportData.find(r => r.id === id);
    if (!item) {
        showToast('Data raport tidak ditemukan.', 'error');
        return;
    }

    populateRaportMuridSelect();

    document.getElementById('raport-edit-id').value = item.id;
    document.getElementById('raport-nama').value = item.nama || '';
    document.getElementById('raport-kelas').value = item.kelas || '';
    document.getElementById('raport-periode').value = item.periode || '';
    document.getElementById('raport-mapel').value = item.mapel || '';
    document.getElementById('raport-kekurangan').value = item.kekurangan || '';
    document.getElementById('raport-saran').value = item.saran || '';
    document.getElementById('raport-predikat').value = item.predikat || 'Baik';
    document.getElementById('raport-status').value = item.status || 'Draft';
    document.getElementById('raport-catatan').value = item.catatan || '';

    document.getElementById('raport-modal-title').textContent = 'Edit Raport Caberawit';
    document.getElementById('raport-submit-text').textContent = 'Perbarui Raport';

    openModal('modal-raport');
}

async function handleSubmitRaport(event) {
    event.preventDefault();

    const editId = document.getElementById('raport-edit-id').value.trim();
    const nama = document.getElementById('raport-nama').value.trim();
    const kelas = document.getElementById('raport-kelas').value.trim();
    const periode = document.getElementById('raport-periode').value.trim();
    const mapel = document.getElementById('raport-mapel').value.trim();
    const kekurangan = document.getElementById('raport-kekurangan').value.trim();
    const saran = document.getElementById('raport-saran').value.trim();
    const predikat = document.getElementById('raport-predikat').value;
    const status = document.getElementById('raport-status').value;
    const catatan = document.getElementById('raport-catatan').value.trim();

    if (!nama || !kelas || !periode || !mapel || !kekurangan) {
        showToast('Mohon lengkapi semua kolom bertanda bintang (*).', 'error');
        return;
    }

    // Cari telepon wali murid jika ada & pastikan token privasi santri tersedia
    const studentInfo = allKaryawanData.find(k => k.nama.toLowerCase() === nama.toLowerCase());
    const teleponWali = studentInfo ? (studentInfo.telepon || '') : '';
    const studentToken = ensureStudentRaportToken(nama, true);
    const prevItem = editId ? allRaportData.find(r => r.id === editId) : null;

    const id = editId || `raport-${Date.now()}`;
    const raportItem = {
        id,
        nama,
        kelas,
        periode,
        mapel,
        kekurangan,
        saran,
        predikat,
        status,
        catatan,
        teleponWali,
        studentToken,
        updatedAt: new Date().toISOString(),
        timestamp: prevItem ? (prevItem.timestamp || Date.now()) : Date.now()
    };

    // Simpan ke Firebase jika online
    if (isFirebaseConnected) {
        if (activeEngine === 'rtdb' && rtdb) {
            await rtdb.ref(`raport/${id}`).set(raportItem).catch(e => console.warn(e));
        } else if (activeEngine === 'firestore' && db) {
            await db.collection('raport').doc(id).set(raportItem).catch(e => console.warn(e));
        }
    }

    // Simpan ke State & LocalStorage
    const existingIdx = allRaportData.findIndex(r => r.id === id);
    if (existingIdx >= 0) {
        allRaportData[existingIdx] = raportItem;
    } else {
        allRaportData.unshift(raportItem);
    }

    saveRaportToLocalStorage();
    syncPrivateRaportSnapshot(nama, true);
    if (prevItem && normalizeStudentNameKey(prevItem.nama) !== normalizeStudentNameKey(nama)) {
        syncPrivateRaportSnapshot(prevItem.nama, true);
    }
    populateRaportMuridSelect();
    LivewireEngine.highlightRow(id);
    closeModal('modal-raport');
    renderRaportData();
    refreshCaberawitDetailIfOpen();
    showToast(editId ? 'Data raport berhasil diperbarui!' : 'Raport baru berhasil dicatat & disimpan!', 'success');
}

function confirmDeleteRaport(id) {
    pendingDeleteRaportId = id;
    openModal('modal-delete-raport');
}

async function executeDeleteRaport() {
    if (!pendingDeleteRaportId) return;
    const id = pendingDeleteRaportId;
    const targetItem = allRaportData.find(r => r.id === id);

    await LivewireEngine.animateRowDelete('#raport-row-' + id);

    if (isFirebaseConnected) {
        if (activeEngine === 'rtdb' && rtdb) {
            await rtdb.ref(`raport/${id}`).remove().catch(e => console.warn(e));
        } else if (activeEngine === 'firestore' && db) {
            await db.collection('raport').doc(id).delete().catch(e => console.warn(e));
        }
    }

    allRaportData = allRaportData.filter(r => r.id !== id);
    saveRaportToLocalStorage();
    if (targetItem && targetItem.nama) {
        syncPrivateRaportSnapshot(targetItem.nama, true);
    }
    populateRaportMuridSelect();
    pendingDeleteRaportId = null;
    closeModal('modal-delete-raport');
    renderRaportData();
    refreshCaberawitDetailIfOpen();
    showToast('Raport berhasil dihapus.', 'info');
}

// --- FILTERING & RENDERING ---

function filterRaportTable() {
    LivewireEngine.startLoading('raport');
    LivewireEngine.debounce('filter-raport', () => {
        const searchVal = document.getElementById('search-raport')?.value?.toLowerCase().trim() || '';
        const periodeVal = document.getElementById('filter-raport-periode')?.value || 'semua';
        const kelasVal = document.getElementById('filter-raport-kelas')?.value || 'semua';

        const now = new Date();
        const curYear = now.getFullYear();
        const curMonth = now.getMonth();

        filteredRaportData = allRaportData.filter(item => {
            if (searchVal && !((item.nama || '').toLowerCase().includes(searchVal) || (item.mapel || '').toLowerCase().includes(searchVal) || (item.kekurangan || '').toLowerCase().includes(searchVal))) {
                return false;
            }

            if (kelasVal !== 'semua' && item.kelas !== kelasVal) {
                return false;
            }

            if (periodeVal !== 'semua' && item.periode) {
                const [pY, pM] = item.periode.split('-').map(Number);
                const diffMonths = (curYear - pY) * 12 + (curMonth - (pM - 1));

                if (periodeVal === 'bulan-ini' && diffMonths !== 0) return false;
                if (periodeVal === '3-bulan' && (diffMonths < 0 || diffMonths > 2)) return false;
                if (periodeVal === '6-bulan' && (diffMonths < 0 || diffMonths > 5)) return false;
            }

            return true;
        });

        renderRaportTableBody();
        updateRaportStats();
        LivewireEngine.stopLoading('raport');
    }, 180);
}

function updateRaportStats() {
    const totalEl = document.getElementById('stat-total-raport');
    const muridEl = document.getElementById('stat-murid-dinilai');
    const perluEl = document.getElementById('stat-perlu-perbaikan');
    const kirimEl = document.getElementById('stat-sudah-dikirim');
    const countEl = document.getElementById('raport-count');

    const total = allRaportData.length;
    const uniqueMurid = new Set(allRaportData.map(r => r.nama.trim().toLowerCase())).size;
    const perluBimbingan = allRaportData.filter(r => r.predikat === 'Perlu Bimbingan' || r.predikat === 'Cukup').length;
    const terkirim = allRaportData.filter(r => r.status === 'Dikirim').length;

    if (totalEl) totalEl.textContent = total;
    if (muridEl) muridEl.textContent = uniqueMurid;
    if (perluEl) perluEl.textContent = perluBimbingan;
    if (kirimEl) kirimEl.textContent = terkirim;
    if (countEl) countEl.textContent = filteredRaportData.length;
}

function renderRaportData() {
    filterRaportTable();
}

function renderRaportTableBody() {
    const tbody = document.getElementById('raport-table-body');
    const cardList = document.getElementById('raport-card-list');
    const emptyState = document.getElementById('raport-empty');

    if (!tbody) return;

    if (filteredRaportData.length === 0) {
        tbody.innerHTML = '';
        if (cardList) cardList.innerHTML = '';
        if (emptyState) {
            emptyState.classList.remove('hidden');
            emptyState.classList.add('flex');
        }
        return;
    }

    if (emptyState) {
        emptyState.classList.add('hidden');
        emptyState.classList.remove('flex');
    }

    // Predikat badge styling
    const predikatBadge = (pred) => {
        if (pred === 'Sangat Baik') return '<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-700"><i class="fa-solid fa-star text-[9px]"></i> Sangat Baik</span>';
        if (pred === 'Baik') return '<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-teal-100 text-teal-700"><i class="fa-solid fa-check text-[9px]"></i> Baik</span>';
        if (pred === 'Cukup') return '<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-700"><i class="fa-solid fa-circle-exclamation text-[9px]"></i> Cukup</span>';
        return '<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-700"><i class="fa-solid fa-triangle-exclamation text-[9px]"></i> Perlu Bimbingan</span>';
    };

    // Status badge styling
    const statusBadge = (st) => {
        if (st === 'Dikirim') return '<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200"><i class="fa-solid fa-paper-plane text-[8px]"></i> Dikirim</span>';
        return '<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold bg-surface-100 text-surface-600 border border-surface-200"><i class="fa-solid fa-pen text-[8px]"></i> Draft</span>';
    };

    // 1. Desktop Table
    tbody.innerHTML = filteredRaportData.map((item, idx) => {
        const isNew = LivewireEngine.isHighlighted(item.id);
        const highlightClass = isNew ? 'livewire-row-highlight' : '';
        return `
        <tr id="raport-row-${item.id}" data-livewire-id="${item.id}" class="hover:bg-surface-50/70 transition-colors group ${highlightClass}">
            <td class="px-5 py-3.5 text-xs text-surface-400 font-mono">${idx + 1}</td>
            <td class="px-5 py-3.5">
                <div class="flex items-center gap-2.5">
                    <div class="w-8 h-8 rounded-full bg-violet-100 text-violet-700 flex items-center justify-center text-xs font-bold shrink-0">
                        ${getInitials(item.nama)}
                    </div>
                    <div>
                        <p class="font-bold text-surface-900 text-sm">${escapeHtml(item.nama)}</p>
                        <p class="text-[11px] text-surface-400"><i class="fa-solid fa-book-open text-violet-500 mr-1 text-[9px]"></i>${escapeHtml(item.mapel || '-')}</p>
                    </div>
                </div>
            </td>
            <td class="px-5 py-3.5">
                <span class="inline-block px-2.5 py-1 rounded-lg text-xs font-medium bg-surface-100 text-surface-700">${escapeHtml(item.kelas)}</span>
            </td>
            <td class="px-5 py-3.5 text-xs font-mono text-surface-600">
                ${formatPeriode(item.periode)}
            </td>
            <td class="px-5 py-3.5 max-w-xs">
                <div class="text-xs text-surface-700 line-clamp-2 leading-relaxed" title="${escapeHtml(item.kekurangan)}">
                    <span class="text-rose-600 font-semibold"><i class="fa-solid fa-circle-exclamation text-[10px] mr-1"></i></span>
                    ${escapeHtml(item.kekurangan)}
                </div>
                <div class="mt-1">${predikatBadge(item.predikat)}</div>
            </td>
            <td class="px-5 py-3.5 text-center">
                ${statusBadge(item.status)}
            </td>
            <td class="px-5 py-3.5 text-center">
                <div class="flex items-center justify-center gap-1">
                    <button onclick="viewRaportDetail('${item.id}')"
                        class="p-1.5 rounded-lg hover:bg-violet-50 text-surface-400 hover:text-violet-600 transition-colors" title="Lihat & Bagikan Raport">
                        <i class="fa-solid fa-eye text-xs"></i>
                    </button>
                    <button onclick="copyRaportLink('${item.id}')"
                        class="p-1.5 rounded-lg hover:bg-violet-50 text-surface-400 hover:text-violet-700 transition-colors" title="Salin Link Privat (Khusus Murid Ini)">
                        <i class="fa-solid fa-link text-xs"></i>
                    </button>
                    <button onclick="downloadSingleRaport('${item.id}')"
                        class="p-1.5 rounded-lg hover:bg-emerald-50 text-surface-400 hover:text-emerald-600 transition-colors" title="Download / Cetak PDF">
                        <i class="fa-solid fa-download text-xs"></i>
                    </button>
                    <button onclick="sendRaportToWhatsApp('${item.id}')"
                        class="p-1.5 rounded-lg hover:bg-emerald-50 text-surface-400 hover:text-emerald-600 transition-colors" title="Kirim Link Privat ke WhatsApp Wali">
                        <i class="fa-brands fa-whatsapp text-xs"></i>
                    </button>
                    <button onclick="openEditRaportModal('${item.id}')"
                        class="p-1.5 rounded-lg hover:bg-blue-50 text-surface-400 hover:text-blue-600 transition-colors" title="Edit Data">
                        <i class="fa-solid fa-pen text-xs"></i>
                    </button>
                    <button onclick="confirmDeleteRaport('${item.id}')"
                        class="p-1.5 rounded-lg hover:bg-rose-50 text-surface-400 hover:text-rose-600 transition-colors" title="Hapus Raport">
                        <i class="fa-solid fa-trash-can text-xs"></i>
                    </button>
                </div>
            </td>
        </tr>
    `}).join('');

    // 2. Mobile Cards
    if (cardList) {
        cardList.innerHTML = filteredRaportData.map(item => `
            <div class="p-4 space-y-3">
                <div class="flex items-start justify-between gap-2">
                    <div class="flex items-center gap-2.5">
                        <div class="w-9 h-9 rounded-full bg-violet-100 text-violet-700 flex items-center justify-center text-xs font-bold shrink-0">
                            ${getInitials(item.nama)}
                        </div>
                        <div>
                            <p class="font-bold text-surface-900 text-sm">${escapeHtml(item.nama)}</p>
                            <p class="text-[11px] text-surface-400">${escapeHtml(item.kelas)} • ${formatPeriode(item.periode)}</p>
                        </div>
                    </div>
                    <div>${statusBadge(item.status)}</div>
                </div>

                <div class="bg-surface-50 p-3 rounded-xl border border-surface-100 text-xs space-y-1.5">
                    <div class="flex items-center justify-between">
                        <span class="font-semibold text-surface-700"><i class="fa-solid fa-book-open text-violet-500 mr-1"></i>${escapeHtml(item.mapel)}</span>
                        ${predikatBadge(item.predikat)}
                    </div>
                    <div class="text-surface-600 text-[11px] pt-1 border-t border-surface-200/60 leading-relaxed">
                        <b class="text-rose-600">Kekurangan:</b> ${escapeHtml(item.kekurangan)}
                    </div>
                </div>

                <div class="flex flex-wrap items-center justify-end gap-1.5 pt-1">
                    <button onclick="viewRaportDetail('${item.id}')" class="px-2.5 py-1.5 bg-violet-50 hover:bg-violet-100 text-violet-700 text-xs font-semibold rounded-lg transition-all">
                        <i class="fa-solid fa-eye mr-1"></i> Detail
                    </button>
                    <button onclick="copyRaportLink('${item.id}')" class="px-2.5 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-semibold rounded-lg transition-all" title="Salin Link Privat">
                        <i class="fa-solid fa-link mr-1"></i> Link
                    </button>
                    <button onclick="downloadSingleRaport('${item.id}')" class="px-2.5 py-1.5 bg-surface-100 hover:bg-surface-200 text-surface-700 text-xs font-semibold rounded-lg transition-all">
                        <i class="fa-solid fa-download mr-1"></i> PDF
                    </button>
                    <button onclick="sendRaportToWhatsApp('${item.id}')" class="px-2.5 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-xs font-semibold rounded-lg transition-all">
                        <i class="fa-brands fa-whatsapp mr-1"></i> WA
                    </button>
                    <button onclick="openEditRaportModal('${item.id}')" class="p-1.5 rounded-lg hover:bg-blue-50 text-surface-400 hover:text-blue-600">
                        <i class="fa-solid fa-pen text-xs"></i>
                    </button>
                    <button onclick="confirmDeleteRaport('${item.id}')" class="p-1.5 rounded-lg hover:bg-rose-50 text-surface-400 hover:text-rose-600">
                        <i class="fa-solid fa-trash-can text-xs"></i>
                    </button>
                </div>
            </div>
        `).join('');
    }
}

function formatPeriode(periodeStr) {
    if (!periodeStr) return '-';
    const parts = periodeStr.split('-');
    if (parts.length !== 2) return periodeStr;
    const months = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
    const mIdx = parseInt(parts[1]) - 1;
    return `${months[mIdx] || parts[1]} ${parts[0]}`;
}

// --- DETAIL MODAL, PRINT, & WHATSAPP EXPORT ---

function viewRaportDetail(id) {
    const item = allRaportData.find(r => r.id === id);
    if (!item) return;

    const content = document.getElementById('raport-detail-content');
    if (!content) return;

    const studentToken = syncPrivateRaportSnapshot(item.nama, false);
    const portalUrl = getPrivateRaportUrlForStudent(item.nama, item.id);

    content.innerHTML = `
        <!-- Header Siswa -->
        <div class="flex items-center gap-3.5 p-4 rounded-2xl bg-gradient-to-r from-violet-50 to-indigo-50 border border-violet-100">
            <div class="w-12 h-12 rounded-2xl bg-gradient-to-br from-violet-600 to-indigo-700 text-white font-extrabold text-base flex items-center justify-center shadow-md shadow-violet-500/20 shrink-0">
                ${getInitials(item.nama)}
            </div>
            <div class="min-w-0 flex-1">
                <div class="flex items-center justify-between gap-2">
                    <h4 class="text-base font-bold text-surface-900 truncate">${escapeHtml(item.nama)}</h4>
                    <span class="text-[10px] font-bold px-2 py-0.5 rounded-full ${item.status === 'Dikirim' ? 'bg-emerald-100 text-emerald-700' : 'bg-surface-200 text-surface-700'}">${escapeHtml(item.status)}</span>
                </div>
                <p class="text-xs text-surface-500 mt-0.5">${escapeHtml(item.kelas)} • Periode ${formatPeriode(item.periode)}</p>
            </div>
        </div>

        <!-- Info Mapel & Predikat -->
        <div class="grid grid-cols-2 gap-3">
            <div class="p-3 rounded-xl bg-surface-50 border border-surface-100">
                <p class="text-[10px] uppercase font-bold text-surface-400">Mata Pelajaran</p>
                <p class="text-xs sm:text-sm font-bold text-surface-800 mt-0.5">${escapeHtml(item.mapel)}</p>
            </div>
            <div class="p-3 rounded-xl bg-surface-50 border border-surface-100">
                <p class="text-[10px] uppercase font-bold text-surface-400">Predikat / Nilai</p>
                <p class="text-xs sm:text-sm font-bold text-violet-700 mt-0.5">${escapeHtml(item.predikat)}</p>
            </div>
        </div>

        <!-- KEKURANGAN MATERI (Highlight Utama) -->
        <div class="p-4 rounded-2xl bg-rose-50/70 border border-rose-200">
            <div class="flex items-center gap-2 mb-2">
                <div class="w-6 h-6 rounded-lg bg-rose-100 text-rose-600 flex items-center justify-center text-xs">
                    <i class="fa-solid fa-triangle-exclamation"></i>
                </div>
                <h5 class="text-xs font-bold text-rose-900 uppercase tracking-wide">Kekurangan Materi yang Perlu Ditingkatkan</h5>
            </div>
            <p class="text-xs sm:text-sm text-surface-800 leading-relaxed font-medium pl-8">${escapeHtml(item.kekurangan)}</p>
        </div>

        <!-- SARAN PEMBINAAN DI RUMAH -->
        <div class="p-4 rounded-2xl bg-emerald-50/70 border border-emerald-200">
            <div class="flex items-center gap-2 mb-2">
                <div class="w-6 h-6 rounded-lg bg-emerald-100 text-emerald-600 flex items-center justify-center text-xs">
                    <i class="fa-solid fa-lightbulb"></i>
                </div>
                <h5 class="text-xs font-bold text-emerald-900 uppercase tracking-wide">Saran Pendampingan Orang Tua di Rumah</h5>
            </div>
            <p class="text-xs sm:text-sm text-surface-800 leading-relaxed pl-8">${escapeHtml(item.saran || 'Mohon dibantu mengulang dan membiasakan materi di rumah.')}</p>
        </div>

        ${item.catatan ? `
        <div class="p-3.5 rounded-xl bg-surface-50 border border-surface-100 text-xs">
            <p class="text-[10px] uppercase font-bold text-surface-400 mb-1"><i class="fa-solid fa-comment-dots mr-1"></i>Catatan Tambahan Guru:</p>
            <p class="text-surface-700">${escapeHtml(item.catatan)}</p>
        </div>
        ` : ''}

        <!-- Link Portal Privat Orang Tua -->
        <div class="p-3.5 rounded-xl bg-violet-50/70 border border-violet-200/80 space-y-2.5">
            <div class="flex items-start justify-between gap-2">
                <div class="min-w-0">
                    <div class="flex items-center gap-1.5">
                        <i class="fa-solid fa-shield-halved text-emerald-600 text-xs"></i>
                        <p class="text-[11px] font-bold text-violet-900">Tautan Privat (Hanya Ananda ${escapeHtml(item.nama)}):</p>
                    </div>
                    <p class="text-[10px] text-violet-700/80 truncate font-mono mt-0.5">${escapeHtml(portalUrl)}</p>
                    <p class="text-[10px] text-surface-500 mt-0.5">Kode Akses: <span class="font-mono font-semibold text-surface-700">${escapeHtml(studentToken)}</span></p>
                </div>
            </div>
            <div class="flex flex-wrap items-center gap-1.5">
                <button type="button" onclick="copyRaportLink('${item.id}')" class="px-2.5 py-1.5 bg-white hover:bg-violet-100 text-violet-700 text-[11px] font-semibold rounded-lg border border-violet-200 shrink-0 transition-all">
                    <i class="fa-solid fa-copy mr-1"></i> Salin Link Privat
                </button>
                <a href="${escapeHtml(portalUrl)}" target="_blank" class="px-2.5 py-1.5 bg-violet-600 hover:bg-violet-700 text-white text-[11px] font-semibold rounded-lg shrink-0 transition-all">
                    <i class="fa-solid fa-arrow-up-right-from-square mr-1"></i> Pratinjau
                </a>
                <button type="button" onclick="confirmResetStudentRaportLink('${item.id}')" class="px-2.5 py-1.5 bg-white hover:bg-rose-50 text-rose-600 text-[11px] font-semibold rounded-lg border border-rose-200 shrink-0 transition-all" title="Nonaktifkan link lama dan buat token privasi baru">
                    <i class="fa-solid fa-rotate mr-1"></i> Reset Link
                </button>
            </div>
        </div>
    `;

    // Hook buttons
    const btnWa = document.getElementById('btn-detail-wa');
    const btnDl = document.getElementById('btn-detail-download');
    if (btnWa) btnWa.onclick = () => sendRaportToWhatsApp(item.id);
    if (btnDl) btnDl.onclick = () => downloadSingleRaport(item.id);

    openModal('modal-raport-detail');
}

function sendRaportToWhatsApp(id) {
    const item = allRaportData.find(r => r.id === id);
    if (!item) return;

    // Cari telepon wali
    let phone = (item.teleponWali || '').replace(/[^0-9]/g, '');
    if (phone.startsWith('0')) {
        phone = '62' + phone.substring(1);
    }

    const portalUrl = getPrivateRaportUrlForStudent(item.nama, item.id);

    const text = `Assalamu'alaikum Warahmatullahi Wabarakatuh.
Yth. Bapak/Ibu Wali dari Ananda *${item.nama}*,

Berikut kami sampaikan lembar Evaluasi & Raport Perkembangan Caberawit:
👤 *Nama Santri:* ${item.nama}
🏫 *Kelas:* ${item.kelas}
📅 *Periode:* ${formatPeriode(item.periode)}
📖 *Mata Pelajaran:* ${item.mapel}
⭐ *Predikat Hasil Belajar:* ${item.predikat}

⚠️ *Kekurangan Materi yang Perlu Ditingkatkan:*
_${item.kekurangan}_

💡 *Saran Pendampingan di Rumah:*
_${item.saran || 'Mohon dibantu latihan rutin di rumah.'}_
${item.catatan ? `\n📝 *Catatan Guru:* ${item.catatan}` : ''}

Bapak/Ibu dapat melihat lembar raport digital resmi & mengunduh PDF melalui tautan privat berikut:
🔗 ${portalUrl}
🔒 _Tautan ini bersifat pribadi khusus untuk Ananda ${item.nama} dan tidak menampilkan data santri lainnya._

Alhamdulillah Jazakumullahu Khoiro atas kerja sama dan perhatiannya.
Wassalamu'alaikum Warahmatullahi Wabarakatuh.`;

    const encoded = encodeURIComponent(text);
    const waUrl = phone ? `https://wa.me/${phone}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
    window.open(waUrl, '_blank');
}

function downloadSingleRaport(id) {
    const item = allRaportData.find(r => r.id === id);
    if (!item) return;

    const portalUrl = getPrivateRaportUrlForStudent(item.nama, item.id);
    const dateFormatted = new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });

    const printWin = window.open('', '_blank');
    printWin.document.write(`
        <!DOCTYPE html>
        <html lang="id">
        <head>
            <meta charset="UTF-8">
            <title>Raport Caberawit - ${escapeHtml(item.nama)}</title>
            <style>
                @page { size: A4 portrait; margin: 15mm; }
                * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
                body { font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; color: #1e293b; background: #fff; margin: 0; padding: 20px; line-height: 1.5; }
                .kop { text-align: center; border-bottom: 3px double #0f172a; padding-bottom: 12px; margin-bottom: 20px; }
                .kop h2 { margin: 0; font-size: 18px; color: #1e1b4b; text-transform: uppercase; letter-spacing: 0.5px; }
                .kop h1 { margin: 4px 0; font-size: 21px; color: #4338ca; }
                .kop p { margin: 0; font-size: 11px; color: #64748b; }
                .badge-title { display: inline-block; background: #ede9fe; color: #5b21b6; padding: 5px 14px; border-radius: 999px; font-size: 12px; font-weight: bold; margin-bottom: 15px; border: 1px solid #ddd6fe; }
                .identity-table { width: 100%; border-collapse: collapse; margin-bottom: 18px; font-size: 12px; }
                .identity-table td { padding: 6px 10px; border-bottom: 1px solid #f1f5f9; }
                .identity-table td.label { width: 28%; font-weight: bold; color: #475569; background: #f8fafc; }
                .box { border-radius: 10px; padding: 14px 16px; margin-bottom: 14px; page-break-inside: avoid; }
                .box-warning { background: #fff1f2; border: 1.5px solid #fecdd3; }
                .box-warning h3 { margin: 0 0 6px 0; font-size: 13px; color: #9f1239; }
                .box-warning p { margin: 0; font-size: 12px; color: #334155; }
                .box-success { background: #f0fdf4; border: 1.5px solid #bbf7d0; }
                .box-success h3 { margin: 0 0 6px 0; font-size: 13px; color: #166534; }
                .box-success p { margin: 0; font-size: 12px; color: #334155; }
                .box-note { background: #f8fafc; border: 1px solid #e2e8f0; font-size: 11px; color: #64748b; }
                .signatures { margin-top: 35px; width: 100%; display: table; font-size: 12px; }
                .sig-col { display: table-cell; width: 50%; text-align: center; }
                .sig-space { height: 60px; }
                .footer { margin-top: 30px; text-align: center; font-size: 10px; color: #94a3b8; border-top: 1px solid #e2e8f0; padding-top: 10px; }
                @media print { body { padding: 0; } }
            </style>
        </head>
        <body>
            <div class="kop">
                <h2>Lembaga Pembinaan Caberawit & Generasi Penerus</h2>
                <h1>LEMBAR RAPORT & EVALUASI BELAJAR</h1>
                <p>Sistem Informasi Perkembangan Pembelajaran Caberawit Terintegrasi</p>
            </div>

            <div style="text-align: center;">
                <span class="badge-title">RAPORT PERIODE: ${formatPeriode(item.periode).toUpperCase()}</span>
            </div>

            <table class="identity-table">
                <tr>
                    <td class="label">Nama Lengkap Murid</td>
                    <td><b>${escapeHtml(item.nama)}</b></td>
                    <td class="label">Kelas / Kelompok</td>
                    <td>${escapeHtml(item.kelas)}</td>
                </tr>
                <tr>
                    <td class="label">Mata Pelajaran</td>
                    <td><b>${escapeHtml(item.mapel)}</b></td>
                    <td class="label">Predikat Capaian</td>
                    <td><b>${escapeHtml(item.predikat)}</b></td>
                </tr>
                <tr>
                    <td class="label">Status Evaluasi</td>
                    <td>${escapeHtml(item.status)}</td>
                    <td class="label">Tanggal Cetak</td>
                    <td>${dateFormatted}</td>
                </tr>
            </table>

            <div class="box box-warning">
                <h3>⚠️ KEKURANGAN MATERI (HAL YANG PERLU DITINGKATKAN):</h3>
                <p>${escapeHtml(item.kekurangan).replace(/\n/g, '<br>')}</p>
            </div>

            <div class="box box-success">
                <h3>💡 SARAN PEMBINAAN & PENDAMPINGAN ORANG TUA DI RUMAH:</h3>
                <p>${escapeHtml(item.saran || 'Mohon kerja sama orang tua untuk mendampingi putra/putrinya mengulang materi di rumah.').replace(/\n/g, '<br>')}</p>
            </div>

            ${item.catatan ? `
            <div class="box box-note">
                <b>Catatan Guru Pengajar:</b><br>
                ${escapeHtml(item.catatan).replace(/\n/g, '<br>')}
            </div>
            ` : ''}

            <table class="signatures">
                <tr>
                    <td class="sig-col">
                        Mengetahui,<br>
                        <b>Orang Tua / Wali Murid</b>
                        <div class="sig-space"></div>
                        ( ............................................ )
                    </td>
                    <td class="sig-col">
                        Ditetapkan pada: ${dateFormatted}<br>
                        <b>Guru Pengajar / Wali Kelas</b>
                        <div class="sig-space"></div>
                        ( <b>Ustadz / Ustadzah</b> )
                    </td>
                </tr>
            </table>

            <div class="footer">
                Dokumen raport resmi dicetak melalui Sistem AbsensiKu. Verifikasi raport online: ${portalUrl}
            </div>
        </body>
        </html>
    `);
    printWin.document.close();
    setTimeout(() => printWin.print(), 500);
}

function downloadAllRaportPDF() {
    if (filteredRaportData.length === 0) {
        showToast('Tidak ada data raport untuk diunduh.', 'warning');
        return;
    }

    const rows = filteredRaportData.map((item, idx) => `
        <tr>
            <td style="padding:6px;border:1px solid #cbd5e1;text-align:center;font-size:11px;">${idx + 1}</td>
            <td style="padding:6px;border:1px solid #cbd5e1;font-weight:bold;font-size:11px;">${escapeHtml(item.nama)}</td>
            <td style="padding:6px;border:1px solid #cbd5e1;font-size:11px;">${escapeHtml(item.kelas)}</td>
            <td style="padding:6px;border:1px solid #cbd5e1;font-size:11px;">${formatPeriode(item.periode)}</td>
            <td style="padding:6px;border:1px solid #cbd5e1;font-size:11px;">${escapeHtml(item.mapel)}</td>
            <td style="padding:6px;border:1px solid #cbd5e1;font-size:10px;color:#991b1b;">${escapeHtml(item.kekurangan)}</td>
            <td style="padding:6px;border:1px solid #cbd5e1;font-size:10px;color:#166534;">${escapeHtml(item.saran || '-')}</td>
            <td style="padding:6px;border:1px solid #cbd5e1;text-align:center;font-size:11px;font-weight:bold;">${escapeHtml(item.predikat)}</td>
        </tr>
    `).join('');

    const printWin = window.open('', '_blank');
    printWin.document.write(`
        <html>
        <head>
            <title>Rekap Raport Caberawit</title>
            <style>
                body { font-family: 'Segoe UI', sans-serif; padding: 20px; color: #1e293b; }
                h2 { text-align: center; margin-bottom: 4px; color: #4338ca; }
                p.sub { text-align: center; color: #64748b; font-size: 12px; margin-bottom: 20px; }
                table { width: 100%; border-collapse: collapse; }
                th { background: #4f46e5; color: #fff; padding: 8px 6px; font-size: 11px; text-align: left; border: 1px solid #4338ca; }
                @media print { body { padding: 0; } }
            </style>
        </head>
        <body>
            <h2>REKAP EVALUASI & KEKURANGAN MATERI CABERAWIT</h2>
            <p class="sub">Dicetak pada: ${new Date().toLocaleDateString('id-ID', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })} • Total: ${filteredRaportData.length} data</p>
            <table>
                <thead>
                    <tr>
                        <th style="width:30px;text-align:center;">No</th>
                        <th>Nama Murid</th>
                        <th>Kelas</th>
                        <th>Periode</th>
                        <th>Mata Pelajaran</th>
                        <th>Kekurangan Materi</th>
                        <th>Saran Bimbingan</th>
                        <th>Predikat</th>
                    </tr>
                </thead>
                <tbody>${rows}</tbody>
            </table>
        </body>
        </html>
    `);
    printWin.document.close();
    setTimeout(() => printWin.print(), 500);
}

function copyTextWithFallback(url, successMsg) {
    navigator.clipboard.writeText(url).then(() => {
        showToast(successMsg, 'success');
    }).catch(() => {
        prompt('Salin tautan privat ini:', url);
    });
}

function copyRaportLink(id) {
    if (id) {
        const item = allRaportData.find(r => r.id === id);
        if (!item) {
            showToast('Data raport tidak ditemukan.', 'error');
            return;
        }
        const url = getPrivateRaportUrlForStudent(item.nama, item.id);
        copyTextWithFallback(url, `Link privat raport ananda ${item.nama} berhasil disalin!`);
        return;
    }

    copySelectedStudentRaportLink();
}

function copyRaportLinkForStudentName(nama, raportId = '') {
    const cleanName = String(nama || '').trim();
    if (!cleanName) {
        showToast('Pilih nama murid terlebih dahulu untuk menyalin link privat.', 'warning');
        return;
    }
    const url = getPrivateRaportUrlForStudent(cleanName, raportId);
    copyTextWithFallback(url, `Link privat ananda ${cleanName} berhasil disalin! Penerima hanya dapat melihat raportnya sendiri.`);
}

function copySelectedStudentRaportLink() {
    const selectEl = document.getElementById('raport-share-student-select');
    const selectedName = selectEl ? selectEl.value.trim() : '';
    if (!selectedName) {
        showToast('Pilih nama murid di daftar terlebih dahulu agar link bersifat privat.', 'warning');
        if (selectEl) selectEl.focus();
        return;
    }
    copyRaportLinkForStudentName(selectedName);
}

function openSelectedStudentRaportPreview() {
    const selectEl = document.getElementById('raport-share-student-select');
    const selectedName = selectEl ? selectEl.value.trim() : '';
    if (!selectedName) {
        showToast('Pilih nama murid terlebih dahulu untuk membuka pratinjau link privat.', 'warning');
        if (selectEl) selectEl.focus();
        return;
    }
    const url = getPrivateRaportUrlForStudent(selectedName);
    if (url) window.open(url, '_blank');
}


// -----------------------------------------------
// 22. DETAIL CABERAWIT (BIODATA, GRAFIK, RAPORT, PENCAPAIAN GURU)
// -----------------------------------------------

const DEFAULT_PENCAPAIAN_TEMPLATE = [
    { id: 'ach-baca-1', title: 'Bacaan Iqro / Tilawati Jilid 1 - 2', category: 'Bacaan', checked: false, checkedAt: '', isCustom: false },
    { id: 'ach-baca-2', title: 'Bacaan Iqro / Tilawati Jilid 3 - 4', category: 'Bacaan', checked: false, checkedAt: '', isCustom: false },
    { id: 'ach-baca-3', title: 'Bacaan Iqro / Tilawati Jilid 5 - 6', category: 'Bacaan', checked: false, checkedAt: '', isCustom: false },
    { id: 'ach-baca-4', title: 'Kelancaran Membaca Al-Qur\'an & Tajwid Dasar', category: 'Bacaan', checked: false, checkedAt: '', isCustom: false },
    { id: 'ach-hafal-1', title: 'Hafalan Surat Al-Fatihah & Surat Pendek (An-Nas s/d Al-Asr)', category: 'Hafalan', checked: false, checkedAt: '', isCustom: false },
    { id: 'ach-hafal-2', title: 'Hafalan Doa Sehari-hari (Tidur, Makan, Masuk/Keluar Masjid)', category: 'Hafalan', checked: false, checkedAt: '', isCustom: false },
    { id: 'ach-hafal-3', title: 'Hafalan Asmaul Husna', category: 'Hafalan', checked: false, checkedAt: '', isCustom: false },
    { id: 'ach-ibadah-1', title: 'Praktik & Bacaan Wudhu dengan Tertib', category: 'Praktik Ibadah', checked: false, checkedAt: '', isCustom: false },
    { id: 'ach-ibadah-2', title: 'Gerakan & Bacaan Sholat Fardhu', category: 'Praktik Ibadah', checked: false, checkedAt: '', isCustom: false },
    { id: 'ach-ibadah-3', title: 'Lafadz Adzan, Iqomah & Doa Setelah Sholat', category: 'Praktik Ibadah', checked: false, checkedAt: '', isCustom: false },
    { id: 'ach-akhlak-1', title: 'Adab & Tata Krama kepada Orang Tua dan Guru', category: 'Akhlak & Lainnya', checked: false, checkedAt: '', isCustom: false },
    { id: 'ach-akhlak-2', title: 'Kedisiplinan Hadir & Kebersihan Diri', category: 'Akhlak & Lainnya', checked: false, checkedAt: '', isCustom: false }
];

function createDefaultPencapaianList() {
    return DEFAULT_PENCAPAIAN_TEMPLATE.map(item => ({ ...item }));
}

function getUserPencapaianList(user) {
    if (user && Array.isArray(user.pencapaian) && user.pencapaian.length > 0) {
        return user.pencapaian;
    }
    return createDefaultPencapaianList();
}

function openCaberawitDetail(id) {
    const user = allKaryawanData.find(k => k.id === id);
    if (!user) {
        showToast('Data caberawit tidak ditemukan.', 'error');
        return;
    }
    currentDetailCaberawitId = id;
    currentDetailTab = 'semua';
    currentDetailPencapaianCategory = 'semua';
    showAllDetailAttendance = false;
    navigateTo('caberawit-detail');
    window.scrollTo({ top: 0, behavior: 'smooth' });
}

function closeCaberawitDetail() {
    currentDetailCaberawitId = null;
    navigateTo('karyawan');
}

function refreshCaberawitDetailIfOpen() {
    if (currentPage === 'caberawit-detail' && currentDetailCaberawitId) {
        renderCurrentCaberawitDetail();
    }
}

function setDetailTab(tab) {
    currentDetailTab = tab;
    document.querySelectorAll('.detail-tab-btn').forEach(btn => {
        btn.className = 'detail-tab-btn px-3 py-1.5 rounded-xl text-xs font-semibold bg-surface-100 text-surface-600 hover:bg-surface-200 shrink-0 transition-all';
    });
    const activeBtn = document.getElementById(`detail-tab-${tab}`);
    if (activeBtn) {
        activeBtn.className = 'detail-tab-btn px-3 py-1.5 rounded-xl text-xs font-semibold bg-primary-600 text-white shrink-0 transition-all';
    }

    const panels = ['biodata', 'kehadiran', 'raport', 'pencapaian'];
    panels.forEach(p => {
        const el = document.getElementById(`detail-panel-${p}`);
        if (!el) return;
        if (tab === 'semua' || tab === p) {
            el.classList.remove('hidden');
        } else {
            el.classList.add('hidden');
        }
    });

    // Pastikan ApexCharts merender ulang lebarnya saat panel kehadiran dibuka
    if (tab === 'semua' || tab === 'kehadiran') {
        const user = allKaryawanData.find(k => k.id === currentDetailCaberawitId);
        if (user) {
            setTimeout(() => updateUserDetailChart(document.getElementById('detail-chart-filter')?.value || 'mingguan', user), 60);
        }
    }
}

function renderCurrentCaberawitDetail() {
    const user = allKaryawanData.find(k => k.id === currentDetailCaberawitId);
    if (!user) {
        closeCaberawitDetail();
        return;
    }

    // Header & Hero
    const avatarEl = document.getElementById('detail-avatar');
    const namaEl = document.getElementById('detail-nama');
    const roleEl = document.getElementById('detail-role');
    const idEl = document.getElementById('detail-id');
    const genderBadgeEl = document.getElementById('detail-gender-badge');
    const subtitleEl = document.getElementById('page-subtitle');

    if (avatarEl) avatarEl.textContent = getInitials(user.nama);
    if (namaEl) namaEl.textContent = user.nama || '-';
    if (roleEl) roleEl.textContent = user.jabatan || 'Peserta Caberawit';
    if (idEl) idEl.textContent = `ID: ${user.id}`;
    if (subtitleEl) subtitleEl.textContent = `${user.nama} • ${user.jabatan || 'Caberawit'}`;

    if (genderBadgeEl) {
        if (user.jenisKelamin) {
            genderBadgeEl.textContent = user.jenisKelamin;
            genderBadgeEl.classList.remove('hidden');
        } else {
            genderBadgeEl.classList.add('hidden');
        }
    }

    // Action buttons
    const btnFace = document.getElementById('detail-btn-face');
    const btnFaceLabel = document.getElementById('detail-btn-face-label');
    const btnQr = document.getElementById('detail-btn-qr');
    const btnEdit = document.getElementById('detail-btn-edit');
    const btnEditBio = document.getElementById('detail-btn-edit-bio');
    const btnAddRaport = document.getElementById('detail-btn-add-raport');
    const btnShareRaport = document.getElementById('detail-btn-share-raport');
    const hasFace = hasValidFaceData(user);
    if (btnFace) {
        btnFace.onclick = () => openFaceEnrollForUser(user.id);
        btnFace.className = hasFace
            ? 'inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-indigo-100 hover:bg-indigo-200 text-indigo-800 border border-indigo-200 text-xs font-semibold transition-all active:scale-95'
            : 'inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200/80 text-xs font-semibold transition-all active:scale-95';
    }
    if (btnFaceLabel) btnFaceLabel.textContent = hasFace ? 'Face ID ✓' : 'Daftar Face ID';
    if (btnQr) btnQr.onclick = () => openCaberawitQRModal(user.id);
    if (btnEdit) btnEdit.onclick = () => openEditKaryawanModal(user.id);
    if (btnEditBio) btnEditBio.onclick = () => openEditKaryawanModal(user.id);
    if (btnAddRaport) btnAddRaport.onclick = () => openAddRaportForUser(user.nama);
    if (btnShareRaport) btnShareRaport.onclick = () => copyRaportLinkForStudentName(user.nama);

    renderDetailBiodata(user);
    renderDetailAttendance(user);
    renderDetailRaport(user);
    renderDetailPencapaian(user);
    setDetailTab(currentDetailTab);
}

function calculateAgeText(dateStr) {
    if (!dateStr) return '';
    const birth = new Date(dateStr);
    if (isNaN(birth.getTime())) return '';
    const today = new Date();
    let age = today.getFullYear() - birth.getFullYear();
    const m = today.getMonth() - birth.getMonth();
    if (m < 0 || (m === 0 && today.getDate() < birth.getDate())) {
        age--;
    }
    return age >= 0 ? `(${age} tahun)` : '';
}

function formatWaNumber(phone) {
    if (!phone) return '';
    let digits = phone.replace(/[^0-9]/g, '');
    if (digits.startsWith('0')) digits = '62' + digits.substring(1);
    return digits;
}

function renderDetailBiodata(user) {
    const grid = document.getElementById('detail-biodata-grid');
    if (!grid) return;

    const ttlParts = [];
    if (user.tempatLahir) ttlParts.push(user.tempatLahir);
    if (user.tanggalLahir) ttlParts.push(formatDateDisplay(user.tanggalLahir));
    const ageText = calculateAgeText(user.tanggalLahir);
    const ttlDisplay = ttlParts.length > 0 ? `${ttlParts.join(', ')} ${ageText}`.trim() : '';

    const waDigits = formatWaNumber(user.telepon);
    const phoneActions = user.telepon ? `
        <div class="flex items-center gap-2 mt-1.5">
            <a href="https://wa.me/${waDigits}" target="_blank" class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-[10px] font-semibold border border-emerald-200 transition-colors">
                <i class="fa-brands fa-whatsapp"></i> Chat WA
            </a>
            <a href="tel:${escapeHtml(user.telepon)}" class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-50 hover:bg-blue-100 text-blue-700 text-[10px] font-semibold border border-blue-200 transition-colors">
                <i class="fa-solid fa-phone text-[9px]"></i> Telepon
            </a>
        </div>
    ` : '';

    const bioItems = [
        { icon: 'fa-user', label: 'Nama Lengkap', value: user.nama, color: 'text-primary-600 bg-primary-50' },
        { icon: 'fa-cake-candles', label: 'Tempat, Tanggal Lahir', value: ttlDisplay, color: 'text-rose-600 bg-rose-50' },
        { icon: 'fa-venus-mars', label: 'Jenis Kelamin', value: user.jenisKelamin, color: 'text-indigo-600 bg-indigo-50' },
        { icon: 'fa-people-roof', label: 'Nama Orang Tua / Wali', value: user.namaOrangTua, color: 'text-amber-600 bg-amber-50' },
        { icon: 'fa-mobile-screen', label: 'No. HP / WhatsApp', value: user.telepon, extraHtml: phoneActions, color: 'text-emerald-600 bg-emerald-50' },
        { icon: 'fa-envelope', label: 'Email', value: user.email, color: 'text-sky-600 bg-sky-50' },
        { icon: 'fa-location-dot', label: 'Alamat Lengkap', value: user.alamat, color: 'text-violet-600 bg-violet-50', spanFull: true },
        { icon: 'fa-note-sticky', label: 'Catatan Tambahan', value: user.catatan, color: 'text-surface-600 bg-surface-100', spanFull: !!user.catatan }
    ];

    grid.innerHTML = bioItems.filter(item => item.label !== 'Catatan Tambahan' || item.value).map(item => `
        <div class="p-3.5 rounded-xl bg-surface-50/70 border border-surface-100 flex items-start gap-3 ${item.spanFull ? 'sm:col-span-2 lg:col-span-3' : ''}">
            <div class="w-8 h-8 rounded-lg ${item.color} flex items-center justify-center text-xs shrink-0 mt-0.5">
                <i class="fa-solid ${item.icon}"></i>
            </div>
            <div class="min-w-0 flex-1">
                <p class="text-[10px] font-bold uppercase tracking-wider text-surface-400">${item.label}</p>
                <p class="text-xs sm:text-sm font-semibold ${item.value ? 'text-surface-800' : 'text-surface-400 italic font-normal'} mt-0.5 break-words">
                    ${item.value ? escapeHtml(item.value) : 'Belum diisi'}
                </p>
                ${item.extraHtml || ''}
            </div>
        </div>
    `).join('');
}

function getUserAttendanceRecords(user) {
    if (!user) return [];
    const targetName = (user.nama || '').trim().toLowerCase();
    return allAbsensiData
        .filter(a => (a.nama || '').trim().toLowerCase() === targetName || (a.karyawanId && a.karyawanId === user.id))
        .sort((a, b) => {
            const tA = Number(a.timestamp) || new Date(`${a.tanggal} ${a.jam || '00:00'}`).getTime() || 0;
            const tB = Number(b.timestamp) || new Date(`${b.tanggal} ${b.jam || '00:00'}`).getTime() || 0;
            return tB - tA;
        });
}

function renderDetailAttendance(user) {
    const records = getUserAttendanceRecords(user);
    const hadir = records.filter(r => r.status === 'Hadir').length;
    const izin = records.filter(r => r.status === 'Izin').length;
    const sakit = records.filter(r => r.status === 'Sakit').length;
    const alpa = records.filter(r => r.status === 'Alpa').length;
    const total = records.length;
    const persen = total > 0 ? Math.round((hadir / total) * 100) : 0;

    const setTxt = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
    setTxt('detail-stat-hadir', hadir);
    setTxt('detail-stat-izin', izin);
    setTxt('detail-stat-sakit', sakit);
    setTxt('detail-stat-alpa', alpa);
    setTxt('detail-hero-persen', `${persen}%`);

    const filter = document.getElementById('detail-chart-filter')?.value || 'mingguan';
    updateUserDetailChart(filter, user);

    // Render compact list
    const listEl = document.getElementById('detail-attendance-list');
    const toggleBtn = document.getElementById('detail-toggle-absensi-btn');
    if (!listEl) return;

    if (records.length === 0) {
        if (toggleBtn) toggleBtn.classList.add('hidden');
        listEl.innerHTML = `
            <div class="p-6 text-center text-xs text-surface-400">
                <i class="fa-regular fa-calendar-xmark text-xl text-surface-300 mb-1.5 block"></i>
                Belum ada riwayat absensi untuk caberawit ini.
            </div>
        `;
        return;
    }

    if (toggleBtn) {
        if (records.length > 5) {
            toggleBtn.classList.remove('hidden');
            toggleBtn.textContent = showAllDetailAttendance ? 'Tampilkan Ringkas' : `Lihat Semua (${records.length})`;
        } else {
            toggleBtn.classList.add('hidden');
        }
    }

    const visibleRecords = showAllDetailAttendance ? records : records.slice(0, 5);
    listEl.innerHTML = visibleRecords.map(item => `
        <div class="px-3.5 py-2.5 flex items-center justify-between gap-2 bg-white hover:bg-surface-50 transition-colors">
            <div class="min-w-0">
                <p class="text-xs sm:text-sm font-semibold text-surface-800">${formatDateDisplay(item.tanggal)}</p>
                <p class="text-[11px] text-surface-400 truncate">
                    <span class="font-mono">${escapeHtml(item.jam || '-')}</span>${item.keterangan ? ` • ${escapeHtml(item.keterangan)}` : ''}
                </p>
            </div>
            <span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold badge-${(item.status || '').toLowerCase()} shrink-0">
                ${getStatusIcon(item.status)} ${escapeHtml(item.status)}
            </span>
        </div>
    `).join('');
}

function toggleDetailAttendanceAll() {
    showAllDetailAttendance = !showAllDetailAttendance;
    const user = allKaryawanData.find(k => k.id === currentDetailCaberawitId);
    if (user) renderDetailAttendance(user);
}

function initUserDetailChart() {
    const chartEl = document.getElementById('user-attendance-chart');
    if (!chartEl || typeof ApexCharts === 'undefined') return null;

    const options = {
        series: [
            { name: 'Hadir', data: [] },
            { name: 'Izin', data: [] },
            { name: 'Sakit', data: [] },
            { name: 'Alpa', data: [] }
        ],
        chart: {
            type: 'area',
            height: 280,
            fontFamily: 'Inter, system-ui, sans-serif',
            toolbar: { show: true, tools: { download: true, selection: false, zoom: false, zoomin: false, zoomout: false, pan: false, reset: false } },
            animations: { enabled: true, easing: 'easeinout', speed: 450 }
        },
        colors: ['#10b981', '#f59e0b', '#3b82f6', '#ef4444'],
        stroke: { curve: 'smooth', width: 2.5 },
        fill: { type: 'gradient', gradient: { shadeIntensity: 1, opacityFrom: 0.25, opacityTo: 0.05, stops: [0, 90, 100] } },
        dataLabels: { enabled: false },
        xaxis: {
            categories: [],
            labels: { style: { colors: '#64748b', fontSize: '11px', fontWeight: 500 } },
            axisBorder: { show: false },
            axisTicks: { show: false }
        },
        yaxis: {
            min: 0,
            forceNiceScale: true,
            labels: {
                style: { colors: '#64748b', fontSize: '11px', fontWeight: 500 },
                formatter: (val) => Math.round(val)
            }
        },
        grid: { borderColor: '#f1f5f9', strokeDashArray: 4, xaxis: { lines: { show: false } }, yaxis: { lines: { show: true } } },
        legend: { position: 'top', horizontalAlign: 'right', fontSize: '12px', fontWeight: 600, labels: { colors: '#475569' }, markers: { radius: 4, width: 10, height: 10 } },
        tooltip: { shared: true, intersect: false, y: { formatter: (val) => `${val} kali` } }
    };

    if (userDetailChart) {
        try { userDetailChart.destroy(); } catch (e) {}
    }
    userDetailChart = new ApexCharts(chartEl, options);
    userDetailChart.render();
    return userDetailChart;
}

function updateUserDetailChart(filter, userOverride = null) {
    const user = userOverride || allKaryawanData.find(k => k.id === currentDetailCaberawitId);
    if (!user) return;
    if (!filter) filter = document.getElementById('detail-chart-filter')?.value || 'mingguan';

    const chartEl = document.getElementById('user-attendance-chart');
    if (!chartEl) return;

    if (!userDetailChart || !chartEl.querySelector('.apexcharts-canvas')) {
        initUserDetailChart();
    }
    if (!userDetailChart) return;

    const userRecords = getUserAttendanceRecords(user);
    const chartData = calculateChartDataFromRecords(userRecords, filter);

    userDetailChart.updateOptions({
        xaxis: { categories: chartData.labels },
        series: [
            { name: 'Hadir', data: chartData.hadir },
            { name: 'Izin', data: chartData.izin },
            { name: 'Sakit', data: chartData.sakit },
            { name: 'Alpa', data: chartData.alpa }
        ]
    });
}

function renderDetailRaport(user) {
    const listEl = document.getElementById('detail-raport-list');
    const badgeEl = document.getElementById('detail-raport-status-badge');
    const heroEl = document.getElementById('detail-hero-raport');
    if (!listEl) return;

    const targetName = (user.nama || '').trim().toLowerCase();
    const userRaports = allRaportData.filter(r => (r.nama || '').trim().toLowerCase() === targetName);

    if (heroEl) heroEl.textContent = userRaports.length;

    if (userRaports.length === 0) {
        if (badgeEl) {
            badgeEl.textContent = 'Belum Memiliki Raport';
            badgeEl.className = 'px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-700';
        }
        listEl.innerHTML = `
            <div class="p-5 rounded-xl bg-amber-50/70 border border-amber-200/80 text-center space-y-2">
                <div class="w-11 h-11 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center mx-auto text-lg">
                    <i class="fa-solid fa-file-circle-question"></i>
                </div>
                <p class="text-xs sm:text-sm font-bold text-amber-950">Belum Ada Data Raport</p>
                <p class="text-xs text-amber-800/80 max-w-md mx-auto">
                    ${escapeHtml(user.nama)} belum memiliki raport atau catatan kekurangan materi untuk bahan evaluasi.
                </p>
            </div>
        `;
        return;
    }

    if (badgeEl) {
        badgeEl.textContent = `Memiliki ${userRaports.length} Raport`;
        badgeEl.className = 'px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-700';
    }

    listEl.innerHTML = userRaports.map(r => `
        <div class="p-4 rounded-xl border border-surface-200/80 bg-surface-50/40 space-y-3">
            <div class="flex flex-wrap items-center justify-between gap-2">
                <div>
                    <div class="flex flex-wrap items-center gap-2">
                        <span class="text-xs sm:text-sm font-bold text-surface-900">${escapeHtml(r.mapel || 'Materi Umum')}</span>
                        <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-violet-100 text-violet-700">${escapeHtml(r.predikat || 'Baik')}</span>
                        <span class="px-2 py-0.5 rounded-md text-[10px] font-semibold ${r.status === 'Dikirim' ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-surface-100 text-surface-600 border border-surface-200'}">${escapeHtml(r.status || 'Draft')}</span>
                    </div>
                    <p class="text-[11px] text-surface-400 mt-0.5">Periode: ${formatPeriode(r.periode)} • ${escapeHtml(r.kelas || user.jabatan || '-')}</p>
                </div>
                <div class="flex items-center gap-1">
                    <button type="button" onclick="viewRaportDetail('${r.id}')" class="p-1.5 rounded-lg hover:bg-violet-100 text-surface-500 hover:text-violet-700 transition-colors" title="Lihat & Bagikan Raport">
                        <i class="fa-solid fa-eye text-xs"></i>
                    </button>
                    <button type="button" onclick="copyRaportLink('${r.id}')" class="p-1.5 rounded-lg hover:bg-indigo-100 text-surface-500 hover:text-indigo-700 transition-colors" title="Salin Link Privat">
                        <i class="fa-solid fa-link text-xs"></i>
                    </button>
                    <button type="button" onclick="downloadSingleRaport('${r.id}')" class="p-1.5 rounded-lg hover:bg-emerald-100 text-surface-500 hover:text-emerald-700 transition-colors" title="Cetak PDF">
                        <i class="fa-solid fa-download text-xs"></i>
                    </button>
                    <button type="button" onclick="sendRaportToWhatsApp('${r.id}')" class="p-1.5 rounded-lg hover:bg-emerald-100 text-surface-500 hover:text-emerald-700 transition-colors" title="Kirim Link Privat ke WA">
                        <i class="fa-brands fa-whatsapp text-xs"></i>
                    </button>
                    <button type="button" onclick="openEditRaportModal('${r.id}')" class="p-1.5 rounded-lg hover:bg-blue-100 text-surface-500 hover:text-blue-700 transition-colors" title="Edit Raport">
                        <i class="fa-solid fa-pen text-xs"></i>
                    </button>
                </div>
            </div>

            <div class="p-3 rounded-xl bg-rose-50/80 border border-rose-200/80">
                <p class="text-[10px] font-bold uppercase text-rose-700 mb-1">
                    <i class="fa-solid fa-triangle-exclamation mr-1"></i> Pesan Kekurangan / Bahan Evaluasi:
                </p>
                <p class="text-xs text-surface-800 leading-relaxed whitespace-pre-line">${escapeHtml(r.kekurangan || '-')}</p>
            </div>

            ${r.saran ? `
            <div class="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200/70">
                <p class="text-[10px] font-bold uppercase text-emerald-700 mb-1">
                    <i class="fa-solid fa-lightbulb mr-1"></i> Saran Pendampingan:
                </p>
                <p class="text-xs text-surface-700 leading-relaxed whitespace-pre-line">${escapeHtml(r.saran)}</p>
            </div>
            ` : ''}
        </div>
    `).join('');
}

function openAddRaportForUser(nama) {
    openAddRaportModal();
    const select = document.getElementById('raport-nama');
    if (select && nama) {
        select.value = nama;
        if (typeof select.onchange === 'function') select.onchange();
    }
}

function renderDetailPencapaian(user) {
    const listEl = document.getElementById('detail-pencapaian-list');
    const catsEl = document.getElementById('detail-pencapaian-categories');
    const summaryEl = document.getElementById('detail-pencapaian-summary');
    const barEl = document.getElementById('detail-pencapaian-progress-bar');
    const heroEl = document.getElementById('detail-hero-pencapaian');
    if (!listEl) return;

    const items = getUserPencapaianList(user);
    const total = items.length;
    const done = items.filter(i => i.checked).length;
    const pct = total > 0 ? Math.round((done / total) * 100) : 0;

    if (summaryEl) summaryEl.textContent = `${done} / ${total} Tercapai (${pct}%)`;
    if (barEl) barEl.style.width = `${pct}%`;
    if (heroEl) heroEl.textContent = `${pct}%`;

    const categories = ['semua', ...Array.from(new Set(items.map(i => i.category || 'Lainnya')))];
    if (catsEl) {
        catsEl.innerHTML = categories.map(cat => {
            const active = currentDetailPencapaianCategory === cat;
            const label = cat === 'semua' ? 'Semua' : cat;
            return `
                <button type="button" onclick="setDetailPencapaianCategory('${escapeHtml(cat)}')"
                    class="px-2.5 py-1 rounded-lg text-[11px] font-semibold shrink-0 transition-all ${active ? 'bg-indigo-600 text-white' : 'bg-surface-100 text-surface-600 hover:bg-surface-200'}">
                    ${escapeHtml(label)}
                </button>
            `;
        }).join('');
    }

    const visibleItems = currentDetailPencapaianCategory === 'semua'
        ? items
        : items.filter(i => (i.category || 'Lainnya') === currentDetailPencapaianCategory);

    if (visibleItems.length === 0) {
        listEl.innerHTML = `<p class="text-xs text-surface-400 text-center py-6">Belum ada item pencapaian pada kategori ini.</p>`;
        return;
    }

    listEl.innerHTML = visibleItems.map(item => `
        <div class="p-3 rounded-xl border transition-all flex items-center justify-between gap-3 ${item.checked ? 'bg-emerald-50/60 border-emerald-200' : 'bg-white border-surface-200/80 hover:border-indigo-200'}">
            <button type="button" onclick="togglePencapaianItem('${escapeHtml(item.id)}')" class="flex items-center gap-3 min-w-0 flex-1 text-left">
                <span class="w-5 h-5 rounded-md flex items-center justify-center shrink-0 border transition-all ${item.checked ? 'bg-emerald-600 border-emerald-600 text-white' : 'bg-surface-50 border-surface-300 text-transparent hover:border-indigo-500'}">
                    <i class="fa-solid fa-check text-[10px]"></i>
                </span>
                <div class="min-w-0 flex-1">
                    <p class="text-xs sm:text-sm font-semibold ${item.checked ? 'text-emerald-950' : 'text-surface-800'} break-words">${escapeHtml(item.title)}</p>
                    <div class="flex flex-wrap items-center gap-1.5 mt-0.5">
                        <span class="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-surface-100 text-surface-600">${escapeHtml(item.category || 'Materi')}</span>
                        ${item.checked && item.checkedAt ? `<span class="text-[10px] text-emerald-700 font-medium"><i class="fa-solid fa-check-double mr-0.5"></i>Dicek ${formatDateDisplay(item.checkedAt)}</span>` : ''}
                    </div>
                </div>
            </button>
            <button type="button" onclick="deletePencapaianItem('${escapeHtml(item.id)}')"
                class="p-1.5 rounded-lg text-surface-300 hover:text-rose-600 hover:bg-rose-50 transition-colors shrink-0" title="Hapus target">
                <i class="fa-solid fa-trash-can text-xs"></i>
            </button>
        </div>
    `).join('');
}

function setDetailPencapaianCategory(cat) {
    currentDetailPencapaianCategory = cat;
    const user = allKaryawanData.find(k => k.id === currentDetailCaberawitId);
    if (user) renderDetailPencapaian(user);
}

async function persistUserPencapaian(user, updatedList) {
    user.pencapaian = updatedList;
    saveKaryawanToLocalStorage();
    if (isFirebaseConnected) {
        if (activeEngine === 'rtdb' && rtdb) {
            rtdb.ref(`karyawan/${user.id}/pencapaian`).set(updatedList).catch(() => {});
        } else if (activeEngine === 'firestore' && db) {
            db.collection('karyawan').doc(user.id).update({ pencapaian: updatedList }).catch(() => {});
        }
    }
    renderDetailPencapaian(user);
}

async function togglePencapaianItem(itemId) {
    const user = allKaryawanData.find(k => k.id === currentDetailCaberawitId);
    if (!user) return;

    const list = getUserPencapaianList(user).map(item => ({ ...item }));
    const target = list.find(i => i.id === itemId);
    if (!target) return;

    target.checked = !target.checked;
    target.checkedAt = target.checked ? formatDateISO(new Date()) : '';

    await persistUserPencapaian(user, list);
    showToast(target.checked ? `✅ "${target.title}" ditandai tercapai!` : `Checklist "${target.title}" dibatalkan.`, target.checked ? 'success' : 'info');
}

async function handleAddPencapaianItem(event) {
    event.preventDefault();
    const user = allKaryawanData.find(k => k.id === currentDetailCaberawitId);
    if (!user) return;

    const titleInput = document.getElementById('pencapaian-new-title');
    const catInput = document.getElementById('pencapaian-new-category');
    const title = titleInput ? titleInput.value.trim() : '';
    const category = catInput ? catInput.value : 'Bacaan';

    if (!title) return;

    const list = getUserPencapaianList(user).map(item => ({ ...item }));
    list.push({
        id: `ach-custom-${Date.now()}`,
        title,
        category,
        checked: false,
        checkedAt: '',
        isCustom: true
    });

    if (titleInput) titleInput.value = '';
    await persistUserPencapaian(user, list);
    showToast(`Target "${title}" ditambahkan!`, 'success');
}

async function deletePencapaianItem(itemId) {
    const user = allKaryawanData.find(k => k.id === currentDetailCaberawitId);
    if (!user) return;

    const list = getUserPencapaianList(user).filter(i => i.id !== itemId);
    await persistUserPencapaian(user, list);
    showToast('Item pencapaian dihapus.', 'info');
}


// --- HOOK INIT ON DOMContentLoaded & FIREBASE CONNECT ---
const _originalConnectToFirebase = connectToFirebase;
connectToFirebase = async function() {
    await _originalConnectToFirebase();
    initJurnalModule();
    initRaportModule();
};

// Muat data lokal seketika
loadJurnalFromLocalStorage();
loadRaportFromLocalStorage();

