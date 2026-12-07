// 合力發電池 LINE LIFF 進銷存系統 - 主程式
import { DEFAULT_CONFIG } from './config.js';
import {
  fetchStoreConfigOnly,
  checkAuthWithBackend,
  fetchAllData,
  setApiMockContext,
  maskTaiwanPhone,
  executeSaleTx,
  submitBlindCountTx,
  submitPurchaseTx,
  completeRechargeTx,
  submitB2bDeliveryTx,
  upsertBattery,
  archiveBattery,
  upsertSupplier,
  archiveSupplier,
  insertRecycleSettlement,
  saveSetting,
  upsertStaff,
  submitAccessRequest,
  reviewStaffRequest,
  deactivateStaff,
  testLineNotification,
} from './supabaseClient.js';
import {
  liffState,
  isMockModeEnabled,
  initLiff,
  triggerLineLogin,
  logoutLine,
  closeLiffWindow,
  scanBarcodeWithLiff,
  shareWarrantyCard,
  shareDeliveryReceiptCard,
} from './liffService.js';
import {
  exportInventoryCsv,
  exportSalesProfitCsv,
  exportWarrantiesCsv,
  exportDeliveryReceiptsCsv,
} from './exportService.js';
import { SignaturePad, compressImageFile } from './signaturePad.js';

// ==================== 狀態管理 ====================
const state = {
  loading: true,
  syncing: false,
  currentTab: 'dashboard',
  salesMode: 'retail', // 'retail' | 'b2b_delivery'
  logsSubTab: 'logs', // 'logs' | 'deliveries' | 'warranties' | 'recycle_reports'
  settingsSubTab: 'role', // 'role' | 'suppliers' | 'integrations'
  searchQuery: '',
  warrantySearch: '',
  deliverySearch: '',
  deliveryPaymentFilter: '全部',
  categoryFilter: '全部',
  logFilter: '全部',
  // 當前登入者
  currentUser: {
    lineUserId: 'MOCK_CEO_001',
    displayName: '合力發執行長',
    role: 'ceo', // 'ceo' | 'manager' | 'technician' | 'partner'
    title: '執行長 (CEO)',
    partnerCompanyName: '',
    pictureUrl: '',
  },
  authGate: {
    locked: true,
    view: 'loading', // 'loading' | 'login' | 'not_configured' | 'apply' | 'pending' | 'rejected'
    profile: null,
    staffRecord: null,
    errorText: '',
  },
  // 資料庫內容
  batteries: [],
  suppliers: [],
  logs: [],
  warranties: [],
  settlements: [],
  staff: [],
  deliveryReceipts: [],
  recyclePending: { car_std: 0, car_lg: 0, moto: 0, total: 0 },
  storeConfig: {
    storeName: DEFAULT_CONFIG.storeName,
    liffId: DEFAULT_CONFIG.defaultLiffId,
    lineNotifyTargetId: '',
  },
  // 銷貨表單
  salesForm: {
    batteryId: '',
    qty: 1,
    customer: '',
    phone: '',
    warrantyMonths: 12,
    hasRecycle: true,
    recycleType: 'car_std',
    recycleQty: 1,
    customDiscount: '',
    oldBatterySerial: '',
    privacyAck: false,
  },
  // 進貨表單
  purchaseForm: {
    supplierId: '',
    batteryId: '',
    qty: 10,
    unitCost: 0,
    batch: getCurrentWeekBatch(),
    reason: '',
  },
  // 清運結算表單
  settlementForm: {
    vendorName: '永盛環保資源回收',
    qtyCarStd: 0,
    qtyCarLg: 0,
    qtyMoto: 0,
    revenueAmount: 0,
    note: '',
  },
  // B2B 送貨電子簽收單表單
  deliveryForm: {
    customerName: '',
    contactName: '',
    phone: '',
    address: '',
    taxId: '',
    paymentMethod: '月結掛帳',
    signedBy: '',
    note: '',
    items: [], // [{ batteryId, qty, unitPrice }]
    checklist: {
      noDamage: true,
      noLeak: true,
      batchChecked: true,
      voltageOk: true,
    },
    photoData: '',
    signatureData: '',
  },
  // 目前開啟中的保固卡 / 簽收單
  activeWarranty: null,
  activeDeliveryReceipt: null,
  activeStocktakeId: null,
};

let inlineSignPad = null;
let fullscreenSignPad = null;

// ==================== 工具函式 ====================
function isCeo() {
  return state.currentUser.role === 'ceo';
}

function isManager() {
  return state.currentUser.role === 'ceo' || state.currentUser.role === 'manager';
}

function isPartner() {
  return state.currentUser.role === 'partner';
}

function formatWarrantyPhone(phone) {
  if (!phone) return '';
  return isManager() ? phone : maskTaiwanPhone(phone);
}

function getRoleMeta(role) {
  if (role === 'ceo') return { label: '執行長', badge: 'bg-purple-100 text-purple-800', headerColor: 'text-purple-300', title: '執行長 (CEO)' };
  if (role === 'manager') return { label: '店長', badge: 'bg-amber-100 text-amber-800', headerColor: 'text-amber-300', title: '門市店長 (MANAGER)' };
  if (role === 'partner') return { label: '合作廠商', badge: 'bg-blue-100 text-blue-800', headerColor: 'text-blue-300', title: '合作廠商 (PARTNER)' };
  return { label: '門市人員', badge: 'bg-emerald-100 text-emerald-700', headerColor: 'text-line', title: '門市人員 (STAFF)' };
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatCurrency(num) {
  return '$' + Number(num || 0).toLocaleString('zh-TW');
}

function getCurrentWeekBatch() {
  const now = new Date();
  const yy = String(now.getFullYear()).slice(-2);
  const start = new Date(now.getFullYear(), 0, 1);
  const week = Math.ceil(((now - start) / 86400000 + start.getDay() + 1) / 7);
  return `${yy}W${String(week).padStart(2, '0')}`;
}

function formatRelativeTime(isoStr) {
  if (!isoStr) return '';
  const d = new Date(isoStr);
  const now = new Date();
  const isToday =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday =
    d.getFullYear() === yesterday.getFullYear() &&
    d.getMonth() === yesterday.getMonth() &&
    d.getDate() === yesterday.getDate();

  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  if (isToday) return `今天 ${hh}:${mm}`;
  if (isYesterday) return `昨天 ${hh}:${mm}`;
  return `${d.getMonth() + 1}/${d.getDate()} ${hh}:${mm}`;
}

function formatDateYMD(date) {
  const d = new Date(date);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function getTodayStats() {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  const day = now.getDate();
  let salesAmount = 0;
  let salesProfit = 0;
  let salesCount = 0;

  state.logs.forEach((l) => {
    if (l.log_type !== 'sales') return;
    const d = new Date(l.created_at);
    if (d.getFullYear() === y && d.getMonth() === m && d.getDate() === day) {
      salesAmount += Number(l.amount || 0);
      salesProfit += Number(l.profit || 0);
      salesCount += Math.abs(Number(l.qty_change || 0));
    }
  });
  return { salesAmount, salesProfit, salesCount };
}

function showToast(message, type = 'success') {
  const container = document.getElementById('toast-container');
  if (!container) return;
  const toast = document.createElement('div');
  const styles = {
    success: 'bg-slateDark text-white border-l-4 border-line',
    warning: 'bg-slateDark text-white border-l-4 border-amber-500',
    error: 'bg-red-600 text-white border-l-4 border-red-900',
    info: 'bg-slate-700 text-white border-l-4 border-sky-400',
  };
  const icons = {
    success: 'check-circle-2',
    warning: 'alert-triangle',
    error: 'x-circle',
    info: 'info',
  };
  toast.className = `${styles[type] || styles.info} px-3.5 py-2.5 rounded-xl shadow-xl flex items-center gap-2.5 text-xs font-medium animate-fade-in pointer-events-auto`;
  toast.innerHTML = `<i data-lucide="${icons[type] || 'info'}" class="w-4 h-4 shrink-0"></i><span>${escapeHtml(message)}</span>`;
  container.appendChild(toast);
  window.lucide?.createIcons();

  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transition = 'opacity 0.3s ease';
    setTimeout(() => toast.remove(), 300);
  }, 2800);
}

// ==================== 資料載入與初始化 ====================
async function loadData(silent = false) {
  if (!silent) {
    state.loading = true;
    renderCurrentTab();
  } else {
    state.syncing = true;
    updateHeaderUI();
  }

  try {
    const data = await fetchAllData();
    state.batteries = data.batteries;
    state.suppliers = data.suppliers;
    state.logs = data.logs;
    state.warranties = data.warranties;
    state.settlements = data.settlements;
    state.staff = data.staff;
    state.deliveryReceipts = data.deliveryReceipts || [];
    state.recyclePending = data.recyclePending;
    state.storeConfig = data.storeConfig;

    // 預設表單選中項目
    if (!state.salesForm.batteryId && state.batteries.length > 0) {
      state.salesForm.batteryId = state.batteries[0].id;
    }
    if (state.deliveryForm.items.length === 0 && state.batteries.length > 0) {
      const firstBat = state.batteries[0];
      state.deliveryForm.items = [{ batteryId: firstBat.id, qty: 1, unitPrice: firstBat.price }];
    }
    if (!state.purchaseForm.supplierId && state.suppliers.length > 0) {
      state.purchaseForm.supplierId = state.suppliers[0].id;
    }
    if (!state.purchaseForm.batteryId && state.batteries.length > 0) {
      const firstLow = state.batteries.find((b) => b.stock <= b.safety_stock) || state.batteries[0];
      state.purchaseForm.batteryId = firstLow.id;
      state.purchaseForm.unitCost = firstLow.cost;
    }

    // 預設清運表單數量同步
    state.settlementForm.qtyCarStd = state.recyclePending.car_std || 0;
    state.settlementForm.qtyCarLg = state.recyclePending.car_lg || 0;
    state.settlementForm.qtyMoto = state.recyclePending.moto || 0;

    state.loading = false;
    state.syncing = false;
    updateHeaderUI();
    renderCurrentTab();
  } catch (err) {
    console.error('[Supabase] loadData error:', err);
    state.loading = false;
    state.syncing = false;
    showToast(`資料庫連線失敗：${err.message}`, 'error');
    renderCurrentTab();
  }
}

// ==================== LINE 身分驗證鎖屏 (Auth Gate) ====================
function showAuthGate(view, extra = {}) {
  state.authGate = {
    locked: true,
    view,
    profile: extra.profile || state.authGate.profile,
    staffRecord: extra.staffRecord || null,
    errorText: extra.errorText || '',
  };
  const gate = document.getElementById('auth-gate');
  if (gate) gate.classList.remove('hidden');
  renderAuthGate();
}

function hideAuthGate() {
  state.authGate.locked = false;
  const gate = document.getElementById('auth-gate');
  if (gate) gate.classList.add('hidden');
}

function renderAuthGate() {
  const body = document.getElementById('auth-gate-body');
  if (!body) return;

  const { view, profile, staffRecord, errorText } = state.authGate;
  const isMock = isMockModeEnabled();

  const brandHeader = `
    <div class="text-center mb-6">
      <div class="w-14 h-14 rounded-2xl bg-line text-white flex items-center justify-center mx-auto shadow-lg shadow-line/30 mb-3">
        <i data-lucide="battery-charging" class="w-8 h-8"></i>
      </div>
      <h2 class="text-lg font-bold tracking-wide">合力發電池 進銷存系統</h2>
      <p class="text-xs text-slate-400 mt-1">門市內部專用 · 需通過 LINE 身分驗證</p>
    </div>
  `;

  if (view === 'loading') {
    body.innerHTML = `
      ${brandHeader}
      <div class="bg-slate-800/80 border border-slate-700 rounded-2xl p-6 text-center space-y-2">
        <i data-lucide="shield-check" class="w-7 h-7 text-line mx-auto animate-pulse"></i>
        <p class="text-sm font-bold">正在驗證 LINE 身分與白名單權限...</p>
      </div>
    `;
  } else if (view === 'login') {
    body.innerHTML = `
      ${brandHeader}
      <div class="bg-slate-800/90 border border-slate-700 rounded-2xl p-5 space-y-4 text-center">
        <div class="w-10 h-10 rounded-xl bg-line/15 text-line flex items-center justify-center mx-auto">
          <i data-lucide="lock" class="w-5 h-5"></i>
        </div>
        <div>
          <h3 class="text-sm font-bold text-white">請先登入 LINE 帳號</h3>
          <p class="text-xs text-slate-400 mt-1 leading-relaxed">為保護門市庫存、客戶保固與進貨資料，必須登入 LINE 並通過執行長白名單審核才能進入。</p>
        </div>
        <button onclick="handleAuthLoginClick()" class="w-full py-3.5 bg-line hover:bg-lineDark text-white font-bold rounded-xl shadow-lg shadow-line/25 active:scale-[0.98] transition flex items-center justify-center gap-2 text-sm">
          <i data-lucide="message-circle" class="w-4 h-4"></i>
          使用 LINE 帳號登入
        </button>
        ${
          isMock
            ? `<button onclick="exitLockScreenDemo()" class="w-full py-2.5 bg-slate-700 hover:bg-slate-600 text-slate-200 font-bold rounded-xl text-xs">返回模擬預覽模式 (?mock=1)</button>`
            : ''
        }
      </div>
    `;
  } else if (view === 'not_configured') {
    body.innerHTML = `
      ${brandHeader}
      <div class="bg-slate-800/90 border border-amber-500/40 rounded-2xl p-5 space-y-3 text-left">
        <div class="flex items-center gap-2 text-amber-400 font-bold text-sm">
          <i data-lucide="alert-triangle" class="w-5 h-5 shrink-0"></i>
          <span>尚未完成 LINE LIFF ID 設定</span>
        </div>
        <p class="text-xs text-slate-300 leading-relaxed">
          ${escapeHtml(errorText || '系統已開啟嚴格 LINE 身分驗證鎖屏，但尚未填入 LINE Developers 的 LIFF ID（格式為 200xxxxxxx-xxxxxxxx）。')}
        </p>
        <p class="text-[11px] text-slate-400 leading-relaxed">
          請由執行長於本機設定頁或 Supabase 的 <code class="text-line">store_config.liffId</code> 填入正確的 LIFF ID 後重新整理即可啟用登入。
        </p>
        <button onclick="window.location.reload()" class="w-full py-2.5 bg-slate-700 hover:bg-slate-600 text-white font-bold rounded-xl text-xs">重新整理檢查</button>
      </div>
    `;
  } else if (view === 'apply') {
    const p = profile || { userId: '', displayName: '', pictureUrl: '' };
    body.innerHTML = `
      ${brandHeader}
      <div class="bg-slate-800/90 border border-slate-700 rounded-2xl p-5 space-y-3.5">
        <div class="flex items-center gap-3 pb-3 border-b border-slate-700">
          ${
            p.pictureUrl
              ? `<img src="${escapeHtml(p.pictureUrl)}" alt="LINE 頭像" class="w-11 h-11 rounded-full border-2 border-line object-cover">`
              : `<div class="w-11 h-11 rounded-full bg-slate-700 flex items-center justify-center text-line font-bold">${escapeHtml((p.displayName || 'L').slice(0, 1))}</div>`
          }
          <div class="min-w-0">
            <div class="text-sm font-bold text-white truncate">${escapeHtml(p.displayName || 'LINE 使用者')}</div>
            <div class="text-[10px] font-mono text-slate-400 truncate">ID: ${escapeHtml(p.userId)}</div>
          </div>
        </div>

        <div class="bg-amber-500/10 border border-amber-500/30 rounded-xl p-3 text-[11px] text-amber-200 leading-relaxed">
          您的 LINE 帳號尚未在合力發員工白名單中。請填寫真實姓名送出申請，執行長審核通過後即可進入系統。
        </div>

        <div>
          <label class="block text-xs font-bold text-slate-300 mb-1">您的真實姓名 *</label>
          <input id="apply-name" type="text" value="${escapeHtml(p.displayName || '')}" placeholder="例如：林小強" class="w-full bg-slate-900 border border-slate-600 rounded-xl px-3 py-2.5 text-sm text-white focus:outline-none focus:border-line">
        </div>

        <div>
          <label class="block text-xs font-bold text-slate-300 mb-1">門市 / 職稱備註 (選填)</label>
          <input id="apply-note" type="text" placeholder="例如：台北總店技師、新報到人員" class="w-full bg-slate-900 border border-slate-600 rounded-xl px-3 py-2.5 text-sm text-white focus:outline-none focus:border-line">
        </div>

        <button onclick="handleSubmitAccessRequest()" class="w-full py-3 bg-line hover:bg-lineDark text-white font-bold rounded-xl shadow-lg text-sm flex items-center justify-center gap-1.5">
          <i data-lucide="send" class="w-4 h-4"></i> 送出開通申請給執行長
        </button>

        <div class="flex gap-2">
          ${
            !isMock
              ? `<button onclick="logoutLine()" class="flex-1 py-2 bg-slate-700 text-slate-300 font-bold rounded-xl text-xs">登出切換帳號</button>`
              : `<button onclick="exitLockScreenDemo()" class="flex-1 py-2 bg-slate-700 text-slate-300 font-bold rounded-xl text-xs">返回執行長預覽</button>`
          }
        </div>
      </div>
    `;
  } else if (view === 'pending') {
    const rec = staffRecord || {};
    body.innerHTML = `
      ${brandHeader}
      <div class="bg-slate-800/90 border border-amber-500/40 rounded-2xl p-5 text-center space-y-3.5">
        <div class="w-12 h-12 rounded-2xl bg-amber-500/15 text-amber-400 flex items-center justify-center mx-auto">
          <i data-lucide="clock" class="w-6 h-6"></i>
        </div>
        <div>
          <h3 class="text-base font-bold text-white">開通申請審核中</h3>
          <p class="text-xs text-slate-300 mt-1.5 leading-relaxed">
            已通知執行長審核您的 LINE 帳號，核准後您會收到 LINE 通知，屆時點下方按鈕重新整理即可進入系統。
          </p>
        </div>
        <div class="bg-slate-900/80 rounded-xl p-3 text-left text-[11px] space-y-1">
          <div class="flex justify-between"><span class="text-slate-400">申請姓名</span><span class="font-bold text-white">${escapeHtml(rec.display_name || '-')}</span></div>
          <div class="flex justify-between gap-2"><span class="text-slate-400 shrink-0">LINE ID</span><span class="font-mono text-slate-300 truncate">${escapeHtml(rec.line_user_id || '-')}</span></div>
        </div>
        <button onclick="recheckAuthStatus()" class="w-full py-3 bg-line hover:bg-lineDark text-white font-bold rounded-xl text-xs">重新檢查審核狀態</button>
        ${
          isMock
            ? `<button onclick="exitLockScreenDemo()" class="w-full py-2.5 bg-slate-700 text-slate-200 font-bold rounded-xl text-xs">返回執行長畫面立即審核 (模擬測試)</button>`
            : `<button onclick="logoutLine()" class="w-full py-2.5 bg-slate-700 text-slate-300 font-bold rounded-xl text-xs">登出切換帳號</button>`
        }
      </div>
    `;
  } else if (view === 'rejected') {
    const rec = staffRecord || {};
    body.innerHTML = `
      ${brandHeader}
      <div class="bg-slate-800/90 border border-red-500/40 rounded-2xl p-5 text-center space-y-3.5">
        <div class="w-12 h-12 rounded-2xl bg-red-500/15 text-red-400 flex items-center justify-center mx-auto">
          <i data-lucide="shield-x" class="w-6 h-6"></i>
        </div>
        <div>
          <h3 class="text-base font-bold text-white">開通申請未通過</h3>
          <p class="text-xs text-slate-300 mt-1.5 leading-relaxed">
            您的 LINE 帳號（${escapeHtml(rec.display_name || '')}）尚未獲得授權進入合力發進銷存系統，如有疑問請直接聯繫執行長。
          </p>
        </div>
        <button onclick="showAuthGate('apply', { profile: state.authGate.profile })" class="w-full py-3 bg-slate-700 hover:bg-slate-600 text-white font-bold rounded-xl text-xs">重新填寫開通申請</button>
      </div>
    `;
  }

  window.lucide?.createIcons();
}

function handleAuthLoginClick() {
  if (!triggerLineLogin()) {
    showToast('尚未設定 LINE LIFF ID，請先完成設定', 'warning');
  }
}

async function handleSubmitAccessRequest() {
  const p = state.authGate.profile;
  const displayName = document.getElementById('apply-name')?.value.trim();
  const appliedNote = document.getElementById('apply-note')?.value.trim() || '';
  if (!displayName) {
    showToast('請輸入您的真實姓名', 'error');
    return;
  }
  if (!p?.userId) {
    showToast('無法取得 LINE User ID，請重新登入', 'error');
    return;
  }

  try {
    const rec = await submitAccessRequest({
      displayName,
      appliedNote,
    });

    showToast('已送出開通申請並透過 LINE 互動卡片通知執行長一鍵審核！', 'success');
    showAuthGate('pending', { profile: p, staffRecord: rec });
  } catch (err) {
    showToast(`送出申請失敗：${err.message}`, 'error');
  }
}

async function recheckAuthStatus() {
  try {
    const authRes = await checkAuthWithBackend();
    if (authRes?.authorized && authRes.user) {
      state.currentUser = authRes.user;
      if (isPartner()) state.currentTab = 'logs';
      hideAuthGate();
      await loadData(false);
      showToast(`審核已通過！歡迎進入系統，${state.currentUser.displayName}`, 'success');
    } else {
      showToast('目前仍在等待執行長審核中', 'info');
    }
  } catch (err) {
    if (err?.data?.status === 'rejected') {
      showAuthGate('rejected', { profile: state.authGate.profile, staffRecord: err?.data?.staffRecord });
    } else {
      showToast('目前仍在等待執行長審核中', 'info');
    }
  }
}

function previewLockScreenDemo(viewType) {
  closeBottomSheet();
  if (viewType === 'apply') {
    const mockId = 'U_DEMO_NEW_' + String(Date.now()).slice(-5);
    showAuthGate('apply', {
      profile: {
        userId: mockId,
        displayName: '測試新技師',
        pictureUrl: '',
      },
    });
  } else {
    showAuthGate('login');
  }
}

async function exitLockScreenDemo() {
  hideAuthGate();
  await loadData(true);
}

async function bootstrap() {
  updateNavUI();
  showAuthGate('loading');

  const urlParams = new URLSearchParams(window.location.search);
  const mockRoleParam = (urlParams.get('role') || '').toLowerCase();

  // 1. 僅限網址明確帶入 ?mock=1 才進入純本機模擬測試模式（零真實資料庫或後端請求）
  if (isMockModeEnabled()) {
    await initLiff(DEFAULT_CONFIG.defaultLiffId);
    if (mockRoleParam === 'unauth') {
      showAuthGate('login');
      return;
    }
    if (['ceo', 'manager', 'technician', 'partner'].includes(mockRoleParam)) {
      applyDemoRoleState(mockRoleParam);
    } else {
      setApiMockContext(state.currentUser);
    }
    hideAuthGate();
    await loadData(false);
    return;
  }

  try {
    // 2. 正式環境：驗證前只讀取公開 store_config（不預載任何庫存或銷貨資料）
    state.storeConfig = await fetchStoreConfigOnly();
  } catch (err) {
    console.warn('[Auth] fetchStoreConfigOnly failed:', err);
  }

  // 3. 初始化 LINE LIFF
  const liffId = state.storeConfig.liffId || DEFAULT_CONFIG.defaultLiffId;
  await initLiff(liffId);

  // 4. 嚴格身分閘門判斷
  if (liffState.mode === 'liff_live' && liffState.profile) {
    try {
      const authRes = await checkAuthWithBackend();
      if (authRes?.authorized && authRes.user) {
        state.currentUser = authRes.user;
        if (isPartner()) state.currentTab = 'logs';
        hideAuthGate();
        await loadData(false);
        showToast(`歡迎回來，${state.currentUser.displayName}`, 'info');
        return;
      }
    } catch (err) {
      const st = err?.data?.status;
      if (st === 'pending') {
        showAuthGate('pending', { profile: liffState.profile, staffRecord: err?.data?.staffRecord });
        return;
      }
      if (st === 'rejected') {
        showAuthGate('rejected', { profile: liffState.profile, staffRecord: err?.data?.staffRecord });
        return;
      }
      showAuthGate('apply', { profile: liffState.profile });
      return;
    }
  }

  if (liffState.mode === 'not_configured' || liffState.mode === 'init_error') {
    showAuthGate('not_configured', { errorText: liffState.errorMessage });
    return;
  }

  showAuthGate('login');
}

// ==================== 頂部列與導覽列 ====================
function updateHeaderUI() {
  const userEl = document.getElementById('header-user-info');
  const modeBadge = document.getElementById('header-mode-badge');
  const syncDot = document.getElementById('header-sync-dot');

  if (userEl) {
    const meta = getRoleMeta(state.currentUser.role);
    userEl.innerHTML = `
      <span class="w-1.5 h-1.5 rounded-full ${state.syncing ? 'bg-amber-400 animate-pulse' : 'bg-line'} inline-block"></span>
      <span>${escapeHtml(state.currentUser.displayName)}</span>
      <span class="text-slate-500">·</span>
      <span class="${meta.headerColor} font-semibold">${meta.label}權限</span>
    `;
  }

  const pendingBadge = document.getElementById('pending-badge');
  if (pendingBadge) {
    const pendingCount = state.staff.filter((s) => s.status === 'pending').length;
    if (isCeo() && pendingCount > 0) {
      pendingBadge.textContent = String(pendingCount);
      pendingBadge.classList.remove('hidden');
    } else {
      pendingBadge.classList.add('hidden');
    }
  }

  if (modeBadge) {
    modeBadge.textContent = liffState.mode === 'liff_live' ? 'LIFF LIVE' : 'LIFF DEMO';
    modeBadge.className =
      liffState.mode === 'liff_live'
        ? 'text-[10px] font-bold bg-line/20 text-line px-1.5 py-0.5 rounded'
        : 'text-[10px] font-bold bg-sky-500/20 text-sky-300 px-1.5 py-0.5 rounded';
  }

  if (syncDot) {
    syncDot.setAttribute(
      'class',
      state.syncing ? 'w-3.5 h-3.5 animate-spin text-line' : 'w-3.5 h-3.5 text-slate-300'
    );
  }
}

function switchTab(tabName) {
  if (isPartner() && tabName !== 'logs') {
    showToast('⛔ 合作廠商權限僅可檢視專屬送貨簽收單，無法存取門市進銷存', 'error');
    state.currentTab = 'logs';
    updateNavUI();
    renderCurrentTab();
    return;
  }
  state.currentTab = tabName;
  updateNavUI();
  renderCurrentTab();
  const main = document.getElementById('main-content');
  if (main) main.scrollTop = 0;
}

function updateNavUI() {
  const tabs = ['dashboard', 'inventory', 'sales', 'purchase', 'logs'];
  const partnerMode = isPartner();
  tabs.forEach((t) => {
    const btn = document.getElementById(`nav-${t}`);
    if (!btn) return;
    if (partnerMode && t !== 'logs') {
      btn.classList.add('hidden');
      return;
    }
    btn.classList.remove('hidden');
    if (t === 'sales') {
      btn.className = `nav-btn flex flex-col items-center justify-center w-16 py-1.5 rounded-xl transition relative ${
        state.currentTab === 'sales' ? 'text-line' : 'text-slate-500'
      }`;
    } else {
      btn.className = `nav-btn flex flex-col items-center justify-center w-16 py-1.5 rounded-xl transition ${
        state.currentTab === t ? 'text-line bg-line/10 font-bold' : 'text-slate-400 hover:text-slate-600'
      }`;
    }
  });
}

function renderPartnerPortal() {
  const ownList = state.deliveryReceipts || [];
  return `
    <div class="bg-blue-50 border border-blue-200 rounded-2xl p-4 mb-4">
      <div class="flex items-center gap-2 text-blue-900 font-bold text-sm">
        <i data-lucide="handshake" class="w-4 h-4 text-blue-600"></i>
        合作廠商專屬入口（${escapeHtml(state.currentUser.partnerCompanyName || state.currentUser.displayName)}）
      </div>
      <p class="text-[11px] text-blue-700 mt-1">
        為確保資料安全，合作廠商僅可檢視與貴司相關之 B2B 送貨簽收單；門市庫存、進貨成本、毛利及其他客戶保固皆已全面隔離隱藏。
      </p>
    </div>

    <div class="space-y-2.5">
      ${
        ownList.length === 0
          ? `<div class="bg-white rounded-2xl p-8 text-center text-xs text-slate-400 border border-slate-200">目前尚無專屬送貨簽收紀錄</div>`
          : ownList
              .map(
                (r) => `
              <div onclick="openDeliveryReceiptById('${r.id}')" class="bg-white p-3.5 rounded-2xl border border-slate-200/80 shadow-sm cursor-pointer active:scale-[0.99] transition">
                <div class="flex items-center justify-between mb-1">
                  <span class="text-[11px] font-mono font-bold text-slate-400">${escapeHtml(r.receipt_no)}</span>
                  <span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-100 text-blue-800">${escapeHtml(r.payment_method)}</span>
                </div>
                <div class="flex items-center justify-between">
                  <div>
                    <div class="text-sm font-bold text-slateDark">${escapeHtml(r.customer_name)}</div>
                    <div class="text-xs text-slate-500 mt-0.5">共 ${r.total_qty} 顆 · 簽收人 ${escapeHtml(r.signed_by || '-')}</div>
                  </div>
                  <div class="text-right">
                    <div class="text-sm font-bold text-line">${formatCurrency(r.total_amount)}</div>
                    <div class="text-[10px] text-slate-400">${formatRelativeTime(r.signed_at || r.created_at)}</div>
                  </div>
                </div>
              </div>`
              )
              .join('')
      }
    </div>
  `;
}

function renderCurrentTab() {
  const main = document.getElementById('main-content');
  if (!main) return;

  if (state.loading) {
    main.innerHTML = `
      <div class="flex flex-col items-center justify-center py-20 text-slate-400 gap-3">
        <div class="w-10 h-10 rounded-2xl bg-line/10 text-line flex items-center justify-center animate-pulse">
          <i data-lucide="battery-charging" class="w-6 h-6"></i>
        </div>
        <p class="text-xs font-medium">正在同步合力發系統資料...</p>
      </div>
    `;
    window.lucide?.createIcons();
    return;
  }

  if (isPartner()) {
    state.currentTab = 'logs';
    updateNavUI();
    main.innerHTML = renderPartnerPortal();
    window.lucide?.createIcons();
    return;
  }

  switch (state.currentTab) {
    case 'dashboard':
      main.innerHTML = renderDashboard();
      break;
    case 'inventory':
      main.innerHTML = renderInventory();
      break;
    case 'sales':
      main.innerHTML = renderSalesHub();
      if (state.salesMode === 'b2b_delivery') {
        requestAnimationFrame(() => mountInlineSignaturePad());
      }
      break;
    case 'purchase':
      main.innerHTML = renderPurchase();
      break;
    case 'logs':
      main.innerHTML = renderLogsHub();
      break;
  }
  window.lucide?.createIcons();
}

// ==================== 1. 總覽 (Dashboard) ====================
function renderDashboard() {
  const lowStockItems = state.batteries.filter((b) => b.stock <= b.safety_stock);
  const ageAlertItems = state.batteries.filter((b) => b.age_days > 90 && b.needs_charge);
  const today = getTodayStats();
  const totalStockUnits = state.batteries.reduce((sum, b) => sum + Number(b.stock || 0), 0);

  return `
    <!-- 雲端同步與權限狀態提示條 -->
    <div class="flex items-center justify-between bg-white px-3.5 py-2.5 rounded-2xl border border-slate-200/80 shadow-xs mb-4 text-[11px]">
      <div class="flex items-center gap-2 text-slate-600">
        <span class="inline-flex items-center gap-1 text-line font-bold">
          <i data-lucide="cloud-check" class="w-3.5 h-3.5"></i> Supabase 即時同步
        </span>
        <span class="text-slate-300">|</span>
        <span>在架總計 <strong class="text-slateDark">${totalStockUnits}</strong> 顆</span>
      </div>
      <button onclick="openSettingsSheet('role')" class="text-slate-500 hover:text-slateDark font-semibold flex items-center gap-1">
        <i data-lucide="shield-check" class="w-3.5 h-3.5 ${isCeo() ? 'text-purple-600' : isManager() ? 'text-amber-500' : 'text-line'}"></i>
        ${getRoleMeta(state.currentUser.role).label}
      </button>
    </div>

    <!-- KPI 戰情卡片 (2x2) -->
    <div class="grid grid-cols-2 gap-3 mb-5">
      <div class="bg-white p-3.5 rounded-2xl border border-slate-200/80 shadow-sm">
        <div class="flex items-center justify-between mb-1.5">
          <span class="text-[11px] font-medium text-slate-500">今日銷貨金額</span>
          <div class="w-7 h-7 rounded-lg bg-line/10 text-line flex items-center justify-center">
            <i data-lucide="dollar-sign" class="w-4 h-4"></i>
          </div>
        </div>
        <div class="text-xl font-bold text-slateDark tracking-tight">${formatCurrency(today.salesAmount)}</div>
        <div class="text-[10px] text-line font-medium mt-1 flex items-center gap-1">
          <i data-lucide="trending-up" class="w-3 h-3"></i>
          ${isManager() ? `今日毛利 ${formatCurrency(today.salesProfit)}` : `今日已出貨 ${today.salesCount} 顆`}
        </div>
      </div>

      <div onclick="filterLowStockAndGo()" class="bg-white p-3.5 rounded-2xl border ${lowStockItems.length > 0 ? 'border-red-200 bg-red-50/30' : 'border-slate-200/80'} shadow-sm cursor-pointer active:scale-[0.98] transition">
        <div class="flex items-center justify-between mb-1.5">
          <span class="text-[11px] font-medium text-slate-500">低於安全水位</span>
          <div class="w-7 h-7 rounded-lg bg-red-100 text-red-600 flex items-center justify-center">
            <i data-lucide="alert-octagon" class="w-4 h-4"></i>
          </div>
        </div>
        <div class="text-xl font-bold ${lowStockItems.length > 0 ? 'text-red-600' : 'text-slateDark'}">${lowStockItems.length} <span class="text-xs font-normal text-slate-500">項</span></div>
        <div class="text-[10px] text-red-500 font-medium mt-1">點擊查看低庫存清單 →</div>
      </div>

      <div onclick="scrollToRecharge()" class="bg-white p-3.5 rounded-2xl border ${ageAlertItems.length > 0 ? 'border-amber-200 bg-amber-50/30' : 'border-slate-200/80'} shadow-sm cursor-pointer active:scale-[0.98] transition">
        <div class="flex items-center justify-between mb-1.5">
          <span class="text-[11px] font-medium text-slate-500">庫齡預警 (&gt;90天)</span>
          <div class="w-7 h-7 rounded-lg bg-amber-100 text-amber-600 flex items-center justify-center">
            <i data-lucide="zap" class="w-4 h-4"></i>
          </div>
        </div>
        <div class="text-xl font-bold ${ageAlertItems.length > 0 ? 'text-amber-600' : 'text-slateDark'}">${ageAlertItems.length} <span class="text-xs font-normal text-slate-500">批需補電</span></div>
        <div class="text-[10px] text-amber-600 font-medium mt-1">防止鉛酸電池硫化</div>
      </div>

      <div onclick="goToRecycleSettlement()" class="bg-white p-3.5 rounded-2xl border border-slate-200/80 shadow-sm cursor-pointer active:scale-[0.98] transition">
        <div class="flex items-center justify-between mb-1.5">
          <span class="text-[11px] font-medium text-slate-500">舊電池回收暫存</span>
          <div class="w-7 h-7 rounded-lg bg-slate-100 text-slate-700 flex items-center justify-center">
            <i data-lucide="recycle" class="w-4 h-4"></i>
          </div>
        </div>
        <div class="text-xl font-bold text-slateDark">${state.recyclePending.total || 0} <span class="text-xs font-normal text-slate-500">顆</span></div>
        <div class="text-[10px] text-slate-500 font-medium mt-1">點擊前往環保清運結算 →</div>
      </div>
    </div>

    <!-- 常用快捷作業 -->
    <div class="mb-6">
      <h2 class="text-xs font-bold text-slate-500 uppercase tracking-wider mb-2.5 px-0.5">常用快捷作業</h2>
      <div class="grid grid-cols-4 gap-2">
        <button onclick="quickScanSales()" class="bg-line hover:bg-lineDark text-white p-2.5 rounded-2xl shadow-md shadow-line/20 flex flex-col items-center justify-center gap-1 active:scale-95 transition">
          <i data-lucide="scan-barcode" class="w-4 h-4"></i>
          <span class="text-[11px] font-bold">掃碼銷貨</span>
        </button>
        <button onclick="goToB2bDelivery()" class="bg-indigo-600 hover:bg-indigo-700 text-white p-2.5 rounded-2xl shadow-md flex flex-col items-center justify-center gap-1 active:scale-95 transition">
          <i data-lucide="pen-tool" class="w-4 h-4"></i>
          <span class="text-[11px] font-bold">B2B 簽收</span>
        </button>
        <button onclick="switchTab('purchase')" class="bg-slateDark hover:bg-slate-800 text-white p-2.5 rounded-2xl shadow-md flex flex-col items-center justify-center gap-1 active:scale-95 transition">
          <i data-lucide="truck" class="w-4 h-4"></i>
          <span class="text-[11px] font-bold">進貨入庫</span>
        </button>
        <button onclick="goToWarrantyLookup()" class="bg-white hover:bg-slate-50 text-slateDark border border-slate-200 p-2.5 rounded-2xl shadow-sm flex flex-col items-center justify-center gap-1 active:scale-95 transition">
          <i data-lucide="shield-check" class="w-4 h-4 text-line"></i>
          <span class="text-[11px] font-bold">保固查詢</span>
        </button>
      </div>
    </div>

    <!-- 低庫存叫貨警示 -->
    <div class="mb-6">
      <div class="flex items-center justify-between mb-2.5 px-0.5">
        <h2 class="text-xs font-bold text-slate-700 flex items-center gap-1.5">
          <span class="w-2 h-2 rounded-full bg-red-500"></span>
          低於安全水位預警 (${lowStockItems.length})
        </h2>
        <span class="text-[11px] text-slate-400">建議立即補貨</span>
      </div>
      ${
        lowStockItems.length === 0
          ? `<div class="bg-white rounded-2xl p-4 border border-slate-200 text-center text-xs text-slate-400">
              <i data-lucide="check-circle" class="w-5 h-5 text-line mx-auto mb-1"></i>
              目前所有品項庫存皆高於安全水位
            </div>`
          : `<div class="space-y-2.5">
              ${lowStockItems
                .map(
                  (item) => `
                <div class="bg-white p-3.5 rounded-2xl border border-red-100 shadow-sm flex items-center justify-between gap-3">
                  <div>
                    <div class="flex items-center gap-1.5">
                      <span class="font-bold text-sm text-slateDark">${escapeHtml(item.model)}</span>
                      <span class="text-[10px] px-1.5 py-0.5 bg-slate-100 text-slate-600 rounded font-medium">${escapeHtml(item.brand)}</span>
                    </div>
                    <div class="text-xs text-red-600 font-semibold mt-1">
                      現有 ${item.stock} 顆 <span class="text-slate-400 font-normal">/ 安全水位 ${item.safety_stock} 顆</span>
                    </div>
                  </div>
                  <button onclick="quickRestock('${item.id}')" class="shrink-0 bg-red-50 hover:bg-red-100 text-red-600 border border-red-200 px-3 py-1.5 rounded-xl text-xs font-bold active:scale-95 transition flex items-center gap-1">
                    <i data-lucide="plus-circle" class="w-3.5 h-3.5"></i> 一鍵叫貨
                  </button>
                </div>`
                )
                .join('')}
            </div>`
      }
    </div>

    <!-- 庫齡超過 90 天補電清單 -->
    <div id="recharge-section" class="mb-4">
      <div class="flex items-center justify-between mb-2.5 px-0.5">
        <h2 class="text-xs font-bold text-slate-700 flex items-center gap-1.5">
          <span class="w-2 h-2 rounded-full bg-amber-500"></span>
          庫齡 &gt;90 天需檢測電壓 / 補電 (${ageAlertItems.length})
        </h2>
      </div>
      ${
        ageAlertItems.length === 0
          ? `<div class="bg-white rounded-2xl p-4 border border-slate-200 text-center text-xs text-slate-400">
              <i data-lucide="battery-full" class="w-5 h-5 text-line mx-auto mb-1"></i>
              太棒了！目前無待補電的長庫齡電池
            </div>`
          : `<div class="space-y-2.5">
              ${ageAlertItems
                .map(
                  (item) => `
                <div class="bg-white p-3.5 rounded-2xl border border-amber-200/80 shadow-sm flex items-center justify-between gap-3">
                  <div>
                    <div class="flex items-center gap-1.5">
                      <span class="font-bold text-sm text-slateDark">${escapeHtml(item.model)}</span>
                      <span class="text-[10px] px-1.5 py-0.5 bg-amber-100 text-amber-800 rounded font-semibold">庫齡 ${item.age_days} 天</span>
                    </div>
                    <div class="text-[11px] text-slate-500 mt-1">
                      ${escapeHtml(item.brand)} · 批號 <span class="font-mono font-semibold text-slate-700">${escapeHtml(item.batch)}</span> (庫存 ${item.stock})
                    </div>
                  </div>
                  <button onclick="completeRecharge('${item.id}')" class="shrink-0 bg-amber-500 hover:bg-amber-600 text-white px-3 py-1.5 rounded-xl text-xs font-bold shadow-sm active:scale-95 transition flex items-center gap-1">
                    <i data-lucide="zap" class="w-3.5 h-3.5"></i> 完成補電
                  </button>
                </div>`
                )
                .join('')}
            </div>`
      }
    </div>
  `;
}

// ==================== 2. 庫存 (Inventory + CRUD + 盤點) ====================
function renderInventory() {
  const categories = ['全部', ...DEFAULT_CONFIG.categories, '低庫存警示'];
  const q = state.searchQuery.trim().toLowerCase();
  const filtered = state.batteries.filter((b) => {
    const matchSearch =
      !q ||
      b.model.toLowerCase().includes(q) ||
      b.brand.toLowerCase().includes(q) ||
      (b.sku_code || '').toLowerCase().includes(q) ||
      (b.barcode || '').toLowerCase().includes(q);
    if (!matchSearch) return false;
    if (state.categoryFilter === '全部') return true;
    if (state.categoryFilter === '低庫存警示') return b.stock <= b.safety_stock;
    return b.category === state.categoryFilter;
  });

  return `
    <!-- 搜尋列 + 新增按鈕 -->
    <div class="flex gap-2 mb-3">
      <div class="relative flex-1">
        <i data-lucide="search" class="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2"></i>
        <input id="inventory-search-input" type="text"
          value="${escapeHtml(state.searchQuery)}"
          oninput="handleSearch(this.value)"
          placeholder="搜尋型號、品牌或條碼..."
          class="w-full bg-white pl-10 pr-3 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:border-line focus:ring-2 focus:ring-line/20 transition">
      </div>
      <button onclick="openBatteryFormSheet(null)" class="shrink-0 bg-slateDark hover:bg-slate-800 text-white px-3.5 py-2.5 rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-sm active:scale-95 transition">
        <i data-lucide="plus" class="w-4 h-4 text-line"></i> 新增品項
      </button>
    </div>

    <!-- 分類篩選標籤 -->
    <div class="flex gap-2 overflow-x-auto no-scrollbar pb-3 mb-2">
      ${categories
        .map(
          (cat) => `
        <button onclick="setCategoryFilter('${escapeHtml(cat)}')"
          class="shrink-0 px-3 py-1.5 rounded-full text-xs font-semibold transition ${
            state.categoryFilter === cat
              ? 'bg-slateDark text-white shadow-sm'
              : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
          }">
          ${cat === '低庫存警示' ? '⚠️ ' + cat : escapeHtml(cat)}
        </button>`
        )
        .join('')}
    </div>

    <!-- 電池品項列表 -->
    <div class="space-y-3">
      ${
        filtered.length === 0
          ? `<div class="bg-white rounded-2xl p-8 text-center text-slate-400 text-sm border border-slate-200">
              找不到符合條件的電池品項
            </div>`
          : filtered
              .map((b) => {
                const isLow = b.stock <= b.safety_stock;
                const pct = Math.min(100, Math.round((b.stock / Math.max(1, b.safety_stock * 2)) * 100));
                const margin = b.price > 0 ? Math.round(((b.price - b.cost) / b.price) * 100) : 0;
                return `
                  <div class="bg-white p-4 rounded-2xl border ${isLow ? 'border-red-200' : 'border-slate-200/80'} shadow-sm">
                    <div class="flex items-start justify-between gap-2 mb-2">
                      <div onclick="openStocktakeSheet('${b.id}')" class="cursor-pointer flex-1">
                        <div class="flex items-center gap-2 flex-wrap">
                          <span class="text-base font-bold text-slateDark">${escapeHtml(b.model)}</span>
                          <span class="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-slate-100 text-slate-600">${escapeHtml(b.brand)}</span>
                        </div>
                        <div class="flex items-center gap-1.5 flex-wrap mt-1 text-[11px] text-slate-400">
                          <span>${escapeHtml(b.category)}</span>
                          <span>·</span>
                          <span>批號 ${escapeHtml(b.batch || '-')}</span>
                          ${
                            b.age_days > 90 && b.needs_charge
                              ? `<span class="text-amber-600 font-bold bg-amber-50 px-1.5 py-0.5 rounded">庫齡 ${b.age_days}天 需補電</span>`
                              : `<span>庫齡 ${b.age_days}天</span>`
                          }
                        </div>
                      </div>
                      <div class="text-right shrink-0 flex flex-col items-end">
                        <div class="text-sm font-bold text-line">${formatCurrency(b.price)}</div>
                        ${
                          isManager()
                            ? `<div class="text-[10px] text-slate-400">成本 ${formatCurrency(b.cost)} · 毛利 ${margin}%</div>`
                            : `<div class="text-[10px] text-slate-400">建議售價</div>`
                        }
                      </div>
                    </div>

                    <!-- 庫存進度條 & 操作 -->
                    <div class="mt-3 pt-2.5 border-t border-slate-100">
                      <div class="flex items-center justify-between text-xs mb-1.5">
                        <span onclick="openStocktakeSheet('${b.id}')" class="cursor-pointer font-medium ${isLow ? 'text-red-600' : 'text-slate-600'}">
                          現有庫存：<strong class="text-sm">${b.stock}</strong> 顆
                          ${isLow ? '<span class="ml-1 text-[10px] bg-red-100 text-red-600 px-1.5 py-0.5 rounded font-bold">低水位</span>' : ''}
                        </span>
                        <div class="flex items-center gap-2">
                          <button onclick="openStocktakeSheet('${b.id}')" class="text-[11px] text-lineDark font-bold hover:underline">快速盤點</button>
                          <span class="text-slate-200">|</span>
                          <button onclick="openBatteryFormSheet('${b.id}')" class="text-[11px] text-slate-500 hover:text-slateDark font-semibold">編輯</button>
                        </div>
                      </div>
                      <div onclick="openStocktakeSheet('${b.id}')" class="cursor-pointer w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                        <div class="h-full rounded-full transition-all duration-300 ${isLow ? 'bg-red-500' : 'bg-line'}" style="width: ${pct}%"></div>
                      </div>
                      <div class="flex justify-between text-[10px] text-slate-400 mt-1">
                        <span>SKU: ${escapeHtml(b.sku_code)}${b.barcode ? ' · 條碼 ' + escapeHtml(b.barcode) : ''}</span>
                        <span>安全水位 ${b.safety_stock} 顆</span>
                      </div>
                    </div>
                  </div>
                `;
              })
              .join('')
      }
    </div>
  `;
}

// ==================== 3. 銷貨中心 (零售掃碼銷貨 / B2B 送貨電子簽收單) ====================
function renderSalesHub() {
  return `
    <div class="grid grid-cols-2 gap-1.5 bg-slate-200/70 p-1 rounded-2xl mb-4">
      <button onclick="setSalesMode('retail')" class="py-2 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition ${
        state.salesMode === 'retail' ? 'bg-white text-slateDark shadow-sm' : 'text-slate-500 hover:text-slateDark'
      }">
        <i data-lucide="scan-barcode" class="w-3.5 h-3.5 ${state.salesMode === 'retail' ? 'text-line' : ''}"></i>
        <span>零售掃碼銷貨</span>
      </button>
      <button onclick="setSalesMode('b2b_delivery')" class="py-2 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition ${
        state.salesMode === 'b2b_delivery' ? 'bg-white text-slateDark shadow-sm' : 'text-slate-500 hover:text-slateDark'
      }">
        <i data-lucide="pen-tool" class="w-3.5 h-3.5 ${state.salesMode === 'b2b_delivery' ? 'text-indigo-600' : ''}"></i>
        <span>B2B 送貨簽收單</span>
      </button>
    </div>
    ${state.salesMode === 'b2b_delivery' ? renderB2bDeliveryForm() : renderSales()}
  `;
}

function renderB2bDeliveryForm() {
  const df = state.deliveryForm;
  const paymentMethods = ['月結掛帳', '貨到收現', '匯款轉帳', '支票'];
  const checklistDefs = [
    { key: 'noDamage', label: '外觀無破損變形' },
    { key: 'noLeak', label: '無漏液 / 端子完整' },
    { key: 'batchChecked', label: '製造批號與保固確認' },
    { key: 'voltageOk', label: '交貨電壓檢測正常' },
  ];

  let totalQty = 0;
  let totalAmount = 0;
  let totalCost = 0;
  df.items.forEach((row) => {
    const bat = state.batteries.find((b) => b.id === row.batteryId);
    const q = Math.max(1, Number(row.qty || 1));
    const p = Math.max(0, Number(row.unitPrice || 0));
    totalQty += q;
    totalAmount += q * p;
    totalCost += q * Number(bat?.cost || 0);
  });
  const estProfit = totalAmount - totalCost;

  return `
    <div class="space-y-4">
      <!-- 1. 收貨廠商與付款資訊 -->
      <div class="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm space-y-3">
        <div class="flex items-center justify-between">
          <h3 class="text-xs font-bold text-slateDark flex items-center gap-1.5">
            <i data-lucide="building-2" class="w-4 h-4 text-indigo-600"></i> 收貨廠商資訊 (B2B)
          </h3>
          <span class="text-[10px] font-semibold text-slate-400">送貨員：${escapeHtml(state.currentUser.displayName)}</span>
        </div>

        <div>
          <label class="block text-[11px] font-bold text-slate-600 mb-1">收貨廠商 / 保修廠名稱 *</label>
          <input type="text" value="${escapeHtml(df.customerName)}" oninput="state.deliveryForm.customerName = this.value" placeholder="例：順達汽車保修廠、冠宇電池行" class="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-sm font-semibold focus:outline-none focus:border-line">
        </div>

        <div class="grid grid-cols-2 gap-2.5">
          <div>
            <label class="block text-[11px] font-bold text-slate-600 mb-1">聯絡人 / 簽收人</label>
            <input type="text" value="${escapeHtml(df.contactName)}" oninput="state.deliveryForm.contactName = this.value" placeholder="例：張師傅" class="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs focus:outline-none focus:border-line">
          </div>
          <div>
            <label class="block text-[11px] font-bold text-slate-600 mb-1">聯絡電話</label>
            <input type="tel" value="${escapeHtml(df.phone)}" oninput="state.deliveryForm.phone = this.value" placeholder="02-xxxx-xxxx" class="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs focus:outline-none focus:border-line">
          </div>
        </div>

        <div class="grid grid-cols-3 gap-2.5">
          <div class="col-span-2">
            <label class="block text-[11px] font-bold text-slate-600 mb-1">送貨地址</label>
            <input type="text" value="${escapeHtml(df.address)}" oninput="state.deliveryForm.address = this.value" placeholder="新北市三重區..." class="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs focus:outline-none focus:border-line">
          </div>
          <div>
            <label class="block text-[11px] font-bold text-slate-600 mb-1">統一編號</label>
            <input type="text" maxlength="8" value="${escapeHtml(df.taxId)}" oninput="state.deliveryForm.taxId = this.value" placeholder="8碼統編" class="w-full bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-2 text-xs font-mono focus:outline-none focus:border-line">
          </div>
        </div>

        <div>
          <label class="block text-[11px] font-bold text-slate-600 mb-1.5">B2B 付款與帳款方式</label>
          <div class="grid grid-cols-4 gap-1.5">
            ${paymentMethods
              .map(
                (pm) => `
              <button type="button" onclick="setDeliveryPayment('${pm}')" class="py-2 px-1 rounded-xl border text-[11px] font-bold transition ${
                  df.paymentMethod === pm
                    ? 'bg-slateDark text-white border-slateDark shadow-sm'
                    : 'bg-slate-50 text-slate-600 border-slate-200'
                }">${pm}</button>`
              )
              .join('')}
          </div>
        </div>
      </div>

      <!-- 2. 多品項電池送貨明細 -->
      <div class="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm space-y-3">
        <div class="flex items-center justify-between">
          <h3 class="text-xs font-bold text-slateDark flex items-center gap-1.5">
            <i data-lucide="boxes" class="w-4 h-4 text-line"></i> 電池送貨明細 (${df.items.length} 項)
          </h3>
          <button type="button" onclick="addDeliveryItemRow()" class="text-[11px] font-bold text-lineDark bg-line/10 hover:bg-line/20 px-2.5 py-1 rounded-lg flex items-center gap-1">
            <i data-lucide="plus" class="w-3.5 h-3.5"></i> 新增品項
          </button>
        </div>

        <div class="space-y-2.5">
          ${df.items
            .map((row, idx) => {
              const bat = state.batteries.find((b) => b.id === row.batteryId) || state.batteries[0];
              const sub = Number(row.qty || 1) * Number(row.unitPrice || 0);
              return `
                <div class="p-3 rounded-xl bg-slate-50 border border-slate-200/80 space-y-2">
                  <div class="flex items-center gap-2">
                    <select onchange="updateDeliveryItem(${idx}, 'batteryId', this.value)" class="flex-1 bg-white border border-slate-200 rounded-lg px-2.5 py-2 text-xs font-bold text-slateDark">
                      ${state.batteries
                        .map(
                          (b) =>
                            `<option value="${b.id}" ${b.id === row.batteryId ? 'selected' : ''}>${escapeHtml(b.model)} (${escapeHtml(b.brand)}) · 庫存:${b.stock}</option>`
                        )
                        .join('')}
                    </select>
                    ${
                      df.items.length > 1
                        ? `<button type="button" onclick="removeDeliveryItemRow(${idx})" class="p-1.5 text-red-500 hover:bg-red-50 rounded-lg" aria-label="移除品項"><i data-lucide="trash-2" class="w-4 h-4"></i></button>`
                        : ''
                    }
                  </div>
                  <div class="grid grid-cols-3 gap-2 items-center text-xs">
                    <div>
                      <span class="block text-[10px] text-slate-400 mb-0.5">數量 (顆)</span>
                      <input type="number" min="1" max="${Math.max(1, bat?.stock || 99)}" value="${row.qty}" onchange="updateDeliveryItem(${idx}, 'qty', this.value)" class="w-full bg-white border border-slate-200 rounded-lg px-2 py-1.5 font-bold text-center">
                    </div>
                    <div>
                      <span class="block text-[10px] text-slate-400 mb-0.5">批發單價 ($)</span>
                      <input type="number" min="0" value="${row.unitPrice}" onchange="updateDeliveryItem(${idx}, 'unitPrice', this.value)" class="w-full bg-white border border-slate-200 rounded-lg px-2 py-1.5 font-bold text-center">
                    </div>
                    <div class="text-right">
                      <span class="block text-[10px] text-slate-400 mb-0.5">批號 ${escapeHtml(bat?.batch || '-')}</span>
                      <span class="font-bold text-line">${formatCurrency(sub)}</span>
                    </div>
                  </div>
                </div>
              `;
            })
            .join('')}
        </div>

        <div class="bg-slate-900 text-white p-3 rounded-xl flex items-center justify-between text-xs">
          <div>
            <span class="text-slate-400">送貨總計：</span>
            <strong class="text-sm">${totalQty} 顆</strong>
            ${isManager() ? `<span class="text-[10px] text-amber-300 ml-2">(預估毛利 ${formatCurrency(estProfit)})</span>` : ''}
          </div>
          <div class="text-base font-bold text-line">${formatCurrency(totalAmount)}</div>
        </div>
      </div>

      <!-- 3. 電池點交檢查勾選 -->
      <div class="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm space-y-2.5">
        <h3 class="text-xs font-bold text-slateDark flex items-center gap-1.5">
          <i data-lucide="clipboard-check" class="w-4 h-4 text-line"></i> 電池交貨點收檢查
        </h3>
        <div class="grid grid-cols-2 gap-2">
          ${checklistDefs
            .map(
              (c) => `
            <label class="flex items-center gap-2 p-2.5 rounded-xl border text-xs cursor-pointer transition ${
                df.checklist[c.key] ? 'bg-line/5 border-line/40 text-slateDark font-bold' : 'bg-slate-50 border-slate-200 text-slate-500'
              }">
              <input type="checkbox" ${df.checklist[c.key] ? 'checked' : ''} onchange="toggleDeliveryChecklist('${c.key}', this.checked)" class="accent-[#06C755] w-4 h-4 rounded">
              <span>${c.label}</span>
            </label>`
            )
            .join('')}
        </div>
      </div>

      <!-- 4. 送貨現場拍照存證 -->
      <div class="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm space-y-2.5">
        <div class="flex items-center justify-between">
          <h3 class="text-xs font-bold text-slateDark flex items-center gap-1.5">
            <i data-lucide="camera" class="w-4 h-4 text-sky-600"></i> 送貨現場拍照存證 (選填)
          </h3>
          ${
            df.photoData
              ? `<button type="button" onclick="clearDeliveryPhoto()" class="text-[11px] text-red-500 font-bold">移除重拍</button>`
              : ''
          }
        </div>
        ${
          df.photoData
            ? `<img src="${df.photoData}" alt="交貨現場照片" class="w-full max-h-48 object-cover rounded-xl border border-slate-200">`
            : `<label class="flex flex-col items-center justify-center gap-1.5 py-4 px-3 rounded-xl border-2 border-dashed border-slate-200 bg-slate-50 hover:bg-slate-100 cursor-pointer text-slate-500 transition">
                <i data-lucide="camera" class="w-6 h-6 text-slate-400"></i>
                <span class="text-xs font-bold text-slateDark">點擊開啟相機拍照 / 選擇相片</span>
                <span class="text-[10px] text-slate-400">系統將自動壓縮為輕量圖檔隨簽收單存檔</span>
                <input type="file" accept="image/*" capture="environment" onchange="handleDeliveryPhotoChange(this)" class="hidden">
              </label>`
        }
      </div>

      <!-- 5. 客戶空白手寫簽名板 (必填確認收貨) -->
      <div class="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm space-y-2.5">
        <div class="flex items-center justify-between">
          <h3 class="text-xs font-bold text-slateDark flex items-center gap-1.5">
            <i data-lucide="pen-tool" class="w-4 h-4 text-indigo-600"></i> 客戶空白手寫簽名確認 *
          </h3>
          <div class="flex items-center gap-2">
            <button type="button" onclick="clearInlineSignature()" class="text-[11px] text-slate-500 hover:text-red-500 font-bold">清除</button>
            <button type="button" onclick="openFullscreenSignModal()" class="text-[11px] text-indigo-600 bg-indigo-50 px-2 py-1 rounded-lg font-bold flex items-center gap-1">
              <i data-lucide="maximize-2" class="w-3 h-3"></i> 放大簽名
            </button>
          </div>
        </div>

        <p class="text-[11px] text-slate-500 bg-slate-50 px-3 py-2 rounded-lg">
          本人確認上述電池品項、數量、製造批號與點交狀態無誤，簽名即代表完成收貨確認。
        </p>

        <div class="relative w-full h-44 bg-white rounded-xl border-2 border-dashed ${
          df.signatureData ? 'border-line' : 'border-slate-300'
        } overflow-hidden">
          <canvas id="inline-signature-canvas" class="signature-canvas w-full h-full block"></canvas>
          <div id="inline-sign-placeholder" class="${
            df.signatureData ? 'hidden' : ''
          } pointer-events-none absolute inset-0 flex items-center justify-center text-slate-300 text-sm font-bold tracking-widest">
            請收貨人在此空白處手寫簽名
          </div>
        </div>

        <input type="text" value="${escapeHtml(df.note)}" oninput="state.deliveryForm.note = this.value" placeholder="交貨備註 (選填，例如：放於維修區右側、月底請款)" class="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs focus:outline-none focus:border-line">

        <button type="button" onclick="submitB2bDelivery()" class="w-full py-3.5 bg-line hover:bg-lineDark text-white font-bold rounded-xl shadow-lg shadow-line/25 active:scale-[0.98] transition flex items-center justify-center gap-2 text-sm">
          <i data-lucide="file-check-2" class="w-4 h-4"></i>
          確認收貨簽收並自動扣庫存
        </button>
      </div>
    </div>
  `;
}

// ==================== 3B. 零售掃碼銷貨 (Sales + Recycle + E-Warranty) ====================
function renderSales() {
  const selectedBat = state.batteries.find((b) => b.id === state.salesForm.batteryId) || state.batteries[0];
  if (!selectedBat) {
    return `<div class="bg-white p-6 rounded-2xl text-center text-sm text-slate-400">尚無電池品項，請先至庫存頁新增。</div>`;
  }

  const subtotal = selectedBat.price * state.salesForm.qty;
  const recycleQty = state.salesForm.hasRecycle
    ? Math.min(state.salesForm.qty, Math.max(0, Number(state.salesForm.recycleQty ?? state.salesForm.qty)))
    : 0;
  const stdUnitDiscount = DEFAULT_CONFIG.recycleOptions[state.salesForm.recycleType].discount;
  const discount = state.salesForm.hasRecycle
    ? (state.salesForm.customDiscount !== '' && state.salesForm.customDiscount !== null
        ? Math.max(0, Number(state.salesForm.customDiscount))
        : stdUnitDiscount * recycleQty)
    : 0;
  const finalTotal = Math.max(0, subtotal - discount);
  const estProfit = isManager() ? finalTotal - Number(selectedBat.cost || 0) * state.salesForm.qty : 0;

  return `
    <!-- LINE 條碼掃描按鈕 -->
    <button onclick="triggerBarcodeScan()" class="w-full mb-4 bg-slateDark hover:bg-slate-800 text-white p-4 rounded-2xl shadow-md flex items-center justify-between active:scale-[0.98] transition">
      <div class="flex items-center gap-3">
        <div class="w-10 h-10 rounded-xl bg-line/20 text-line flex items-center justify-center">
          <i data-lucide="scan-line" class="w-6 h-6"></i>
        </div>
        <div class="text-left">
          <div class="text-sm font-bold flex items-center gap-1.5">
            開啟 LINE 相機掃描電池條碼
            <span class="text-[10px] font-medium px-1.5 py-0.5 rounded bg-white/10 text-line">${liffState.isInClient ? '實機 scanCodeV2' : '模擬掃碼'}</span>
          </div>
          <div class="text-[11px] text-slate-300">自動比對條碼 / SKU 並帶入型號與建議售價</div>
        </div>
      </div>
      <i data-lucide="chevron-right" class="w-5 h-5 text-slate-400"></i>
    </button>

    <!-- 銷貨表單卡片 -->
    <div class="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm space-y-4">
      <div>
        <label class="block text-xs font-bold text-slate-600 mb-1.5">選擇出貨電池型號</label>
        <select onchange="updateSalesField('batteryId', this.value)" class="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-sm font-semibold text-slateDark focus:outline-none focus:border-line">
          ${state.batteries
            .map(
              (b) => `
            <option value="${b.id}" ${b.id === selectedBat.id ? 'selected' : ''}>
              ${escapeHtml(b.model)} (${escapeHtml(b.brand)}) - 庫存:${b.stock} · ${formatCurrency(b.price)}
            </option>`
            )
            .join('')}
        </select>
      </div>

      <div class="grid grid-cols-2 gap-3">
        <div>
          <label class="block text-xs font-bold text-slate-600 mb-1.5">出貨數量</label>
          <div class="flex items-center border border-slate-200 rounded-xl bg-slate-50 overflow-hidden">
            <button onclick="updateSalesField('qty', Math.max(1, state.salesForm.qty - 1))" class="px-3.5 py-2.5 text-slate-600 hover:bg-slate-200 font-bold">-</button>
            <input type="number" readonly value="${state.salesForm.qty}" class="w-full text-center bg-transparent text-sm font-bold text-slateDark focus:outline-none">
            <button onclick="updateSalesField('qty', Math.min(${Math.max(1, selectedBat.stock)}, state.salesForm.qty + 1))" class="px-3.5 py-2.5 text-slate-600 hover:bg-slate-200 font-bold">+</button>
          </div>
        </div>
        <div>
          <label class="block text-xs font-bold text-slate-600 mb-1.5">電子保固期限</label>
          <select onchange="updateSalesField('warrantyMonths', Number(this.value))" class="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-sm font-semibold text-slateDark focus:outline-none focus:border-line">
            <option value="12" ${state.salesForm.warrantyMonths === 12 ? 'selected' : ''}>12 個月 (標準)</option>
            <option value="18" ${state.salesForm.warrantyMonths === 18 ? 'selected' : ''}>18 個月 (高階)</option>
            <option value="24" ${state.salesForm.warrantyMonths === 24 ? 'selected' : ''}>24 個月 (AGM/旗艦)</option>
          </select>
        </div>
      </div>

      <div class="grid grid-cols-2 gap-3">
        <div>
          <label class="block text-xs font-bold text-slate-600 mb-1.5">車牌 / 客戶名稱</label>
          <input type="text" value="${escapeHtml(state.salesForm.customer)}" oninput="state.salesForm.customer = this.value" placeholder="如：ABC-1234" class="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:border-line">
        </div>
        <div>
          <label class="block text-xs font-bold text-slate-600 mb-1.5">聯絡電話 (選填)</label>
          <input type="tel" value="${escapeHtml(state.salesForm.phone)}" oninput="state.salesForm.phone = this.value" placeholder="09xx-xxx-xxx" class="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:border-line">
        </div>
      </div>

      <!-- 舊電池回收折抵開關 -->
      <div class="p-3.5 rounded-xl border ${state.salesForm.hasRecycle ? 'bg-line/5 border-line/40' : 'bg-slate-50 border-slate-200'} transition">
        <div class="flex items-center justify-between">
          <div class="flex items-center gap-2">
            <i data-lucide="recycle" class="w-4 h-4 ${state.salesForm.hasRecycle ? 'text-line' : 'text-slate-400'}"></i>
            <span class="text-xs font-bold text-slateDark">舊電池回收折抵 (暫存自動 +${recycleQty})</span>
          </div>
          <button type="button" onclick="updateSalesField('hasRecycle', !state.salesForm.hasRecycle)" class="w-11 h-6 rounded-full transition-colors p-0.5 ${state.salesForm.hasRecycle ? 'bg-line' : 'bg-slate-300'}" aria-label="切換舊電池回收">
            <div class="w-5 h-5 rounded-full bg-white shadow transform transition-transform ${state.salesForm.hasRecycle ? 'translate-x-5' : 'translate-x-0'}"></div>
          </button>
        </div>

        ${
          state.salesForm.hasRecycle
            ? `<div class="mt-3 pt-3 border-t border-line/20 space-y-2.5">
                <div>
                  <label class="block text-[11px] font-medium text-slate-600 mb-1.5">回收舊品規格與單顆折抵</label>
                  <div class="grid grid-cols-3 gap-1.5">
                    ${Object.entries(DEFAULT_CONFIG.recycleOptions)
                      .map(
                        ([key, opt]) => `
                      <button type="button" onclick="updateSalesField('recycleType', '${key}')" class="p-2 rounded-lg text-center border text-[11px] transition ${
                          state.salesForm.recycleType === key
                            ? 'bg-line text-white border-line font-bold'
                            : 'bg-white text-slate-600 border-slate-200'
                        }">
                        <div class="truncate">${escapeHtml(opt.shortLabel)}</div>
                        <div class="font-bold">-${formatCurrency(opt.discount)}</div>
                      </button>`
                      )
                      .join('')}
                  </div>
                </div>
                <div class="grid grid-cols-2 gap-2">
                  <div>
                    <label class="block text-[11px] font-bold text-slate-600 mb-1">實際回收舊電池顆數 (上限 ${state.salesForm.qty})</label>
                    <div class="flex items-center border border-slate-200 rounded-lg bg-white overflow-hidden">
                      <button type="button" onclick="updateSalesField('recycleQty', Math.max(0, ${recycleQty} - 1))" class="px-2.5 py-1.5 text-slate-600 font-bold">-</button>
                      <input id="sales-recycle-qty" type="number" readonly value="${recycleQty}" class="w-full text-center text-xs font-bold text-slateDark bg-transparent">
                      <button type="button" onclick="updateSalesField('recycleQty', Math.min(${state.salesForm.qty}, ${recycleQty} + 1))" class="px-2.5 py-1.5 text-slate-600 font-bold">+</button>
                    </div>
                  </div>
                  <div>
                    <label class="block text-[11px] font-bold text-slate-600 mb-1">折抵金額 ($)</label>
                    <input id="sales-custom-discount" type="number" min="0" value="${state.salesForm.customDiscount !== '' ? state.salesForm.customDiscount : stdUnitDiscount * recycleQty}" oninput="state.salesForm.customDiscount = this.value" class="w-full bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs font-bold text-slateDark">
                  </div>
                </div>
                <div>
                  <label class="block text-[11px] font-bold text-slate-600 mb-1">舊電池防偽識別碼／外殼條碼 (選填，防重複折抵)</label>
                  <input id="sales-old-battery-serial" type="text" value="${escapeHtml(state.salesForm.oldBatterySerial || '')}" oninput="state.salesForm.oldBatterySerial = this.value" placeholder="例：OLD-BAT-2026-001（重複綁定將自動熔斷）" class="w-full bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs font-mono text-slateDark">
                </div>
              </div>`
            : ''
        }
      </div>

      <!-- 台灣《個資法》告知聲明 -->
      <label class="flex items-start gap-2.5 p-3 rounded-xl bg-amber-50/70 border border-amber-200 cursor-pointer">
        <input id="sales-privacy-ack" type="checkbox" ${state.salesForm.privacyAck ? 'checked' : ''} onchange="state.salesForm.privacyAck = this.checked" class="mt-0.5 w-4 h-4 accent-line rounded shrink-0">
        <span class="text-[11px] text-amber-900 leading-relaxed">
          <strong>台灣《個資法》告知聲明（必勾選）</strong>：已向車主說明本筆車牌／姓名／電話僅供合力發電池「電子保固憑證查詢與售後健檢服務」使用，未經同意絕不提供第三方。
        </span>
      </label>

      <!-- 結帳金額明細 -->
      <div class="bg-slate-50 p-3.5 rounded-xl space-y-1.5 text-xs">
        <div class="flex justify-between text-slate-500">
          <span>電池小計 (${escapeHtml(selectedBat.model)} × ${state.salesForm.qty})</span>
          <span>${formatCurrency(subtotal)}</span>
        </div>
        ${
          state.salesForm.hasRecycle
            ? `<div class="flex justify-between text-line font-medium">
                <span>舊電池回收折抵</span>
                <span>-${formatCurrency(discount)}</span>
              </div>`
            : ''
        }
        <div class="flex justify-between items-center pt-2 border-t border-slate-200 text-sm font-bold text-slateDark">
          <span>應收總金額</span>
          <span class="text-lg text-line">${formatCurrency(finalTotal)}</span>
        </div>
        ${
          isManager()
            ? `<div class="flex justify-between text-[11px] text-amber-700 pt-1">
                <span>店長預估本筆毛利</span>
                <span class="font-bold">${formatCurrency(estProfit)}</span>
              </div>`
            : ''
        }
      </div>

      <button onclick="submitSale()" class="w-full py-3.5 bg-line hover:bg-lineDark text-white font-bold rounded-xl shadow-lg shadow-line/25 active:scale-[0.98] transition flex items-center justify-center gap-2 text-sm">
        <i data-lucide="send" class="w-4 h-4"></i>
        確認出貨並開立 LINE 電子保固卡
      </button>
    </div>
  `;
}

// ==================== 4. 進貨 (Purchase) ====================
function renderPurchase() {
  const totalCost = state.purchaseForm.qty * state.purchaseForm.unitCost;

  return `
    <div class="flex items-center justify-between mb-3 px-0.5">
      <div>
        <h2 class="text-base font-bold text-slateDark">採購入庫作業</h2>
        <p class="text-xs text-slate-500">入庫後即時同步 Supabase 庫存與製造批號</p>
      </div>
      <button onclick="openSettingsSheet('suppliers')" class="text-xs font-bold text-slate-600 bg-white border border-slate-200 px-3 py-1.5 rounded-xl hover:bg-slate-50 flex items-center gap-1">
        <i data-lucide="building-2" class="w-3.5 h-3.5 text-line"></i> 供應商
      </button>
    </div>

    <div class="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm space-y-4">
      <div>
        <label class="block text-xs font-bold text-slate-600 mb-1.5">供應商 / 原廠代理</label>
        <select onchange="state.purchaseForm.supplierId = this.value" class="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-sm font-semibold text-slateDark focus:outline-none focus:border-line">
          ${state.suppliers
            .map(
              (s) =>
                `<option value="${s.id}" ${s.id === state.purchaseForm.supplierId ? 'selected' : ''}>${escapeHtml(s.name)}</option>`
            )
            .join('')}
        </select>
      </div>

      <div>
        <label class="block text-xs font-bold text-slate-600 mb-1.5">入庫電池型號</label>
        <select onchange="handlePurchaseBatteryChange(this.value)" class="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-sm font-semibold text-slateDark focus:outline-none focus:border-line">
          ${state.batteries
            .map(
              (b) => `
            <option value="${b.id}" ${b.id === state.purchaseForm.batteryId ? 'selected' : ''}>
              ${escapeHtml(b.model)} (${escapeHtml(b.brand)}) · 現有 ${b.stock} 顆
            </option>`
            )
            .join('')}
        </select>
      </div>

      <div class="grid ${isManager() ? 'grid-cols-2' : 'grid-cols-1'} gap-3">
        <div>
          <label class="block text-xs font-bold text-slate-600 mb-1.5">入庫數量 (顆)</label>
          <input type="number" min="1" value="${state.purchaseForm.qty}" oninput="updatePurchaseCalc('qty', this.value)" class="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-sm font-bold text-slateDark focus:outline-none focus:border-line">
        </div>
        ${
          isManager()
            ? `<div>
                <label class="block text-xs font-bold text-slate-600 mb-1.5">進貨單價 ($)</label>
                <input type="number" min="0" value="${state.purchaseForm.unitCost}" oninput="updatePurchaseCalc('unitCost', this.value)" class="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-sm font-bold text-slateDark focus:outline-none focus:border-line">
              </div>`
            : ''
        }
      </div>

      <div>
        <label class="block text-xs font-bold text-slate-600 mb-1.5">製造批號 / 週期 (例：${getCurrentWeekBatch()})</label>
        <input type="text" value="${escapeHtml(state.purchaseForm.batch)}" oninput="state.purchaseForm.batch = this.value" class="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-sm font-mono font-bold text-slateDark focus:outline-none focus:border-line">
        <p class="text-[11px] text-amber-700 mt-1">※ 若該品項原標記「庫齡 >90 天需補電」，新批號入庫仍會保留舊庫存補電提醒，直到人工點選完成補電。</p>
      </div>

      <div>
        <label class="block text-xs font-bold text-slate-600 mb-1.5">進價變動／漲價說明（漲幅 > 5% 時必填並通報執行長）</label>
        <input id="purchase-reason-input" type="text" value="${escapeHtml(state.purchaseForm.reason || '')}" oninput="state.purchaseForm.reason = this.value" placeholder="如：原廠鉛價調漲、急單調貨" class="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs focus:outline-none focus:border-line">
      </div>

      ${
        isManager()
          ? `<div class="bg-slate-50 p-3.5 rounded-xl flex items-center justify-between">
              <span class="text-xs font-medium text-slate-500">本次採購總金額 (僅店長可見)</span>
              <span id="purchase-total-display" class="text-lg font-bold text-slateDark">${formatCurrency(totalCost)}</span>
            </div>`
          : `<div class="bg-slate-50 p-3 rounded-xl text-[11px] text-slate-500 flex items-center gap-2">
              <i data-lucide="lock" class="w-3.5 h-3.5 text-slate-400 shrink-0"></i>
              進貨單價與採購成本已依「技師權限」自動隱藏，入庫將沿用系統標準成本。
            </div>`
      }

      <button onclick="submitPurchase()" class="w-full py-3.5 bg-slateDark hover:bg-slate-800 text-white font-bold rounded-xl shadow-lg active:scale-[0.98] transition flex items-center justify-center gap-2 text-sm">
        <i data-lucide="package-check" class="w-4 h-4 text-line"></i>
        確認入庫並更新雲端庫存
      </button>
    </div>
  `;
}

// ==================== 5. 紀錄 / B2B 簽收單 / 保固查詢 / 回收清運 & 報表 ====================
function renderLogsHub() {
  const subTabs = [
    { key: 'logs', label: '異動', icon: 'history' },
    { key: 'deliveries', label: 'B2B簽收', icon: 'file-check-2' },
    { key: 'warranties', label: '保固', icon: 'shield-check' },
    { key: 'recycle_reports', label: '清運報表', icon: 'file-spreadsheet' },
  ];

  return `
    <!-- 子分頁切換 -->
    <div class="grid grid-cols-4 gap-1 bg-slate-200/70 p-1 rounded-2xl mb-4">
      ${subTabs
        .map(
          (st) => `
        <button onclick="setLogsSubTab('${st.key}')" class="py-2 px-1 rounded-xl text-[11px] font-bold flex items-center justify-center gap-1 transition ${
            state.logsSubTab === st.key ? 'bg-white text-slateDark shadow-sm' : 'text-slate-500 hover:text-slateDark'
          }">
          <i data-lucide="${st.icon}" class="w-3.5 h-3.5 ${state.logsSubTab === st.key ? 'text-line' : ''}"></i>
          <span>${st.label}</span>
        </button>`
        )
        .join('')}
    </div>

    ${state.logsSubTab === 'logs' ? renderLogsList() : ''}
    ${state.logsSubTab === 'deliveries' ? renderDeliveryReceiptsLookup() : ''}
    ${state.logsSubTab === 'warranties' ? renderWarrantyLookup() : ''}
    ${state.logsSubTab === 'recycle_reports' ? renderRecycleAndReports() : ''}
  `;
}

function renderDeliveryReceiptsLookup() {
  const q = state.deliverySearch.trim().toLowerCase();
  const payFilters = ['全部', '月結掛帳', '貨到收現', '匯款轉帳', '支票'];
  const list = state.deliveryReceipts.filter((r) => {
    const matchPay = state.deliveryPaymentFilter === '全部' || r.payment_method === state.deliveryPaymentFilter;
    if (!matchPay) return false;
    if (!q) return true;
    return (
      (r.customer_name || '').toLowerCase().includes(q) ||
      (r.receipt_no || '').toLowerCase().includes(q) ||
      (r.tax_id || '').toLowerCase().includes(q) ||
      (r.phone || '').toLowerCase().includes(q)
    );
  });
  const totalAmount = list.reduce((s, r) => s + Number(r.total_amount || 0), 0);

  return `
    <div class="flex gap-2 mb-3">
      <div class="relative flex-1">
        <i data-lucide="search" class="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2"></i>
        <input id="delivery-search-input" type="text"
          value="${escapeHtml(state.deliverySearch)}"
          oninput="handleDeliverySearch(this.value)"
          placeholder="搜尋廠商名稱、統編或簽收單號..."
          class="w-full bg-white pl-10 pr-3 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:border-line">
      </div>
      <button onclick="handleExport('deliveries')" class="shrink-0 bg-slateDark hover:bg-slate-800 text-white px-3 py-2 rounded-xl text-xs font-bold flex items-center gap-1 shadow-sm">
        <i data-lucide="download" class="w-3.5 h-3.5 text-line"></i> 對帳CSV
      </button>
    </div>

    <div class="flex gap-1.5 overflow-x-auto no-scrollbar pb-2.5 mb-2">
      ${payFilters
        .map(
          (pf) => `
        <button onclick="setDeliveryPaymentFilter('${pf}')" class="shrink-0 px-3 py-1 rounded-full text-xs font-semibold transition ${
            state.deliveryPaymentFilter === pf ? 'bg-slateDark text-white' : 'bg-white text-slate-600 border border-slate-200'
          }">${pf}</button>`
        )
        .join('')}
    </div>

    <div class="bg-slate-100 px-3 py-2 rounded-xl text-[11px] text-slate-600 flex justify-between mb-3">
      <span>篩選共 <strong>${list.length}</strong> 筆簽收單</span>
      <span>合計 <strong class="text-slateDark">${formatCurrency(totalAmount)}</strong></span>
    </div>

    <div class="space-y-2.5">
      ${
        list.length === 0
          ? `<div class="bg-white rounded-2xl p-8 text-center text-xs text-slate-400 border border-slate-200">尚無 B2B 送貨簽收紀錄</div>`
          : list
              .map((r) => {
                const items = Array.isArray(r.items) ? r.items : [];
                const summary = items.map((it) => `${it.model}×${it.qty}`).join('、');
                return `
                  <div onclick="openDeliveryReceiptById('${r.id}')" class="bg-white p-3.5 rounded-2xl border border-slate-200/80 shadow-sm cursor-pointer active:scale-[0.99] transition">
                    <div class="flex items-center justify-between mb-1">
                      <span class="text-[10px] font-mono font-bold text-slate-400">${escapeHtml(r.receipt_no)}</span>
                      <span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700">${escapeHtml(r.payment_method)}</span>
                    </div>
                    <div class="flex items-center justify-between gap-2">
                      <div class="min-w-0">
                        <div class="text-sm font-bold text-slateDark truncate">${escapeHtml(r.customer_name)}</div>
                        <div class="text-[11px] text-slate-500 truncate mt-0.5">${escapeHtml(summary)}</div>
                      </div>
                      <div class="text-right shrink-0">
                        <div class="text-sm font-bold text-line">${formatCurrency(r.total_amount)}</div>
                        <div class="text-[10px] text-slate-400">共 ${r.total_qty} 顆 · 點看簽名</div>
                      </div>
                    </div>
                    <div class="text-[10px] text-slate-400 mt-1.5 pt-1.5 border-t border-slate-100 flex justify-between">
                      <span>✅ 已手寫簽收${r.photo_data ? ' · 📷 附現場照' : ''}</span>
                      <span>${formatRelativeTime(r.signed_at)} · ${escapeHtml(r.operator_name)}</span>
                    </div>
                  </div>
                `;
              })
              .join('')
      }
    </div>
  `;
}

function renderLogsList() {
  const filters = [
    { key: '全部', label: '全部' },
    { key: 'sales', label: '銷貨' },
    { key: 'purchase', label: '進貨' },
    { key: 'adjust', label: '盤點/補電' },
    { key: 'recycle', label: '舊品回收' },
    { key: 'recycle_settlement', label: '清運結算' },
  ];

  const typeMeta = {
    sales: { label: '銷貨', badge: 'bg-line/15 text-lineDark' },
    purchase: { label: '進貨', badge: 'bg-sky-100 text-sky-700' },
    adjust: { label: '盤點/補電', badge: 'bg-amber-100 text-amber-700' },
    recycle: { label: '舊品回收', badge: 'bg-slate-200 text-slate-700' },
    recycle_settlement: { label: '清運結算', badge: 'bg-emerald-100 text-emerald-700' },
  };

  const filteredLogs = state.logs.filter((l) => state.logFilter === '全部' || l.log_type === state.logFilter);

  return `
    <div class="flex gap-2 overflow-x-auto no-scrollbar pb-3 mb-2">
      ${filters
        .map(
          (f) => `
        <button onclick="setLogFilter('${f.key}')"
          class="shrink-0 px-3 py-1.5 rounded-full text-xs font-semibold transition ${
            state.logFilter === f.key ? 'bg-slateDark text-white shadow-sm' : 'bg-white text-slate-600 border border-slate-200'
          }">
          ${f.label}
        </button>`
        )
        .join('')}
    </div>

    <div class="space-y-3">
      ${
        filteredLogs.length === 0
          ? `<div class="bg-white rounded-2xl p-8 text-center text-xs text-slate-400 border border-slate-200">目前沒有相關異動紀錄</div>`
          : filteredLogs
              .map((log) => {
                const meta = typeMeta[log.log_type] || typeMeta.adjust;
                const isPos = log.qty_change > 0;
                const hideAmount = !isManager() && log.log_type === 'purchase';
                return `
                  <div class="bg-white p-3.5 rounded-2xl border border-slate-200/80 shadow-sm">
                    <div class="flex items-center justify-between mb-1.5">
                      <div class="flex items-center gap-2">
                        <span class="text-[10px] font-bold px-2 py-0.5 rounded-md ${meta.badge}">${meta.label}</span>
                        <span class="text-[11px] text-slate-400">${formatRelativeTime(log.created_at)}</span>
                      </div>
                      <span class="text-xs font-bold ${isPos ? 'text-sky-600' : log.qty_change < 0 ? 'text-red-500' : 'text-slate-400'}">
                        ${isPos ? '+' : ''}${log.qty_change} 顆
                      </span>
                    </div>
                    <div class="flex items-center justify-between">
                      <div class="font-bold text-sm text-slateDark">${escapeHtml(log.model)}</div>
                      ${
                        !hideAmount && log.amount !== 0
                          ? `<div class="text-right">
                              <div class="text-xs font-bold ${log.amount > 0 ? 'text-slateDark' : 'text-line'}">${
                              log.amount > 0 ? formatCurrency(log.amount) : '-' + formatCurrency(Math.abs(log.amount))
                            }</div>
                              ${
                                isManager() && log.log_type === 'sales'
                                  ? `<div class="text-[10px] text-amber-600 font-semibold">毛利 ${formatCurrency(log.profit)}</div>`
                                  : ''
                              }
                            </div>`
                          : ''
                      }
                    </div>
                    <div class="text-[11px] text-slate-500 mt-1.5 pt-1.5 border-t border-slate-100 flex justify-between gap-2">
                      <span>${escapeHtml(log.note)}</span>
                      <span class="text-slate-400 shrink-0">${escapeHtml(log.operator_name)}</span>
                    </div>
                  </div>
                `;
              })
              .join('')
      }
    </div>
  `;
}

function renderWarrantyLookup() {
  const q = state.warrantySearch.trim().toLowerCase();
  const list = state.warranties.filter(
    (w) =>
      !q ||
      (w.customer_name || '').toLowerCase().includes(q) ||
      (w.warranty_no || '').toLowerCase().includes(q) ||
      (w.phone || '').toLowerCase().includes(q) ||
      (w.model || '').toLowerCase().includes(q)
  );
  const todayStr = formatDateYMD(new Date());

  return `
    <div class="relative mb-3">
      <i data-lucide="search" class="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2"></i>
      <input id="warranty-search-input" type="text"
        value="${escapeHtml(state.warrantySearch)}"
        oninput="handleWarrantySearch(this.value)"
        placeholder="輸入車牌、車主姓名、電話或保固單號..."
        class="w-full bg-white pl-10 pr-4 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:border-line">
    </div>

    <div class="space-y-2.5">
      ${
        list.length === 0
          ? `<div class="bg-white rounded-2xl p-8 text-center text-xs text-slate-400 border border-slate-200">查無符合條件的電子保固紀錄</div>`
          : list
              .map((w) => {
                const isValid = w.expires_at >= todayStr;
                return `
                  <div onclick="openWarrantyById('${w.id}')" class="bg-white p-3.5 rounded-2xl border border-slate-200/80 shadow-sm cursor-pointer active:scale-[0.99] transition">
                    <div class="flex items-center justify-between mb-1">
                      <span class="text-[11px] font-mono font-bold text-slate-400">${escapeHtml(w.warranty_no)}</span>
                      <span class="text-[10px] font-bold px-2 py-0.5 rounded-full ${
                        isValid ? 'bg-line/15 text-lineDark' : 'bg-slate-100 text-slate-500'
                      }">${isValid ? '保固有效' : '已過保'}</span>
                    </div>
                    <div class="flex items-center justify-between">
                      <div>
                        <div class="text-sm font-bold text-slateDark">${escapeHtml(w.customer_name)}</div>
                        <div class="text-xs text-slate-500 mt-0.5">${escapeHtml(w.brand)} ${escapeHtml(w.model)} · 批號 ${escapeHtml(w.batch || '-')}</div>
                        ${w.phone ? `<div class="text-[11px] font-mono text-slate-400 mt-0.5">電話：${escapeHtml(formatWarrantyPhone(w.phone))}</div>` : ''}
                      </div>
                      <div class="text-right">
                        <div class="text-xs font-bold text-line">至 ${escapeHtml(w.expires_at)}</div>
                        <div class="text-[10px] text-slate-400">${w.warranty_months} 個月保固</div>
                      </div>
                    </div>
                  </div>
                `;
              })
              .join('')
      }
    </div>
  `;
}

function renderRecycleAndReports() {
  const rp = state.recyclePending;
  const totalRevenue = state.settlements.reduce((s, r) => s + Number(r.revenue_amount || 0), 0);
  const totalSalesAmount = state.logs
    .filter((l) => l.log_type === 'sales')
    .reduce((s, l) => s + Number(l.amount || 0), 0);
  const totalSalesProfit = state.logs
    .filter((l) => l.log_type === 'sales')
    .reduce((s, l) => s + Number(l.profit || 0), 0);

  return `
    <!-- CSV 報表匯出區 -->
    <div class="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm mb-4">
      <div class="flex items-center justify-between mb-3">
        <h3 class="text-xs font-bold text-slateDark flex items-center gap-1.5">
          <i data-lucide="download" class="w-4 h-4 text-line"></i> 報表匯出 (Excel CSV)
        </h3>
        ${
          isManager()
            ? `<span class="text-[10px] bg-amber-100 text-amber-800 px-2 py-0.5 rounded font-bold">含成本與毛利</span>`
            : `<span class="text-[10px] bg-slate-100 text-slate-500 px-2 py-0.5 rounded font-semibold">技師版(不含成本)</span>`
        }
      </div>

      ${
        isManager()
          ? `<div class="grid grid-cols-2 gap-2.5 mb-3">
              <div class="bg-slate-50 p-2.5 rounded-xl border border-slate-100">
                <div class="text-[10px] text-slate-400">累計銷貨營收</div>
                <div class="text-sm font-bold text-slateDark">${formatCurrency(totalSalesAmount)}</div>
              </div>
              <div class="bg-amber-50/70 p-2.5 rounded-xl border border-amber-100">
                <div class="text-[10px] text-amber-700">累計預估毛利</div>
                <div class="text-sm font-bold text-amber-700">${formatCurrency(totalSalesProfit)}</div>
              </div>
            </div>`
          : ''
      }

      <div class="grid ${isManager() ? 'grid-cols-3' : 'grid-cols-2'} gap-2">
        <button onclick="handleExport('inventory')" class="py-2.5 px-2 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-xl text-[11px] font-bold text-slateDark flex flex-col items-center gap-1 active:scale-95 transition">
          <i data-lucide="boxes" class="w-4 h-4 text-line"></i>
          庫存盤點表
        </button>
        <button onclick="handleExport('sales')" class="py-2.5 px-2 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-xl text-[11px] font-bold text-slateDark flex flex-col items-center gap-1 active:scale-95 transition">
          <i data-lucide="bar-chart-3" class="w-4 h-4 text-sky-600"></i>
          ${isManager() ? '銷貨毛利表' : '銷貨明細表'}
        </button>
        ${
          isManager()
            ? `<button onclick="handleExport('warranties')" class="py-2.5 px-2 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-xl text-[11px] font-bold text-slateDark flex flex-col items-center gap-1 active:scale-95 transition">
                <i data-lucide="shield-check" class="w-4 h-4 text-amber-600"></i>
                保固名冊
              </button>`
            : ''
        }
      </div>
    </div>

    <!-- 舊電池回收清運結算 -->
    <div class="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm mb-4 space-y-3">
      <div class="flex items-center justify-between">
        <h3 class="text-xs font-bold text-slateDark flex items-center gap-1.5">
          <i data-lucide="recycle" class="w-4 h-4 text-line"></i> 舊電池回收清運結算
        </h3>
        <span class="text-xs font-bold text-line">待清運 ${rp.total || 0} 顆</span>
      </div>

      <div class="grid grid-cols-3 gap-2 text-center">
        <div class="bg-slate-50 p-2 rounded-xl border border-slate-100">
          <div class="text-[10px] text-slate-400">一般汽車</div>
          <div class="text-sm font-bold text-slateDark">${rp.car_std || 0} 顆</div>
        </div>
        <div class="bg-slate-50 p-2 rounded-xl border border-slate-100">
          <div class="text-[10px] text-slate-400">歐規大型</div>
          <div class="text-sm font-bold text-slateDark">${rp.car_lg || 0} 顆</div>
        </div>
        <div class="bg-slate-50 p-2 rounded-xl border border-slate-100">
          <div class="text-[10px] text-slate-400">機車電池</div>
          <div class="text-sm font-bold text-slateDark">${rp.moto || 0} 顆</div>
        </div>
      </div>

      <div>
        <label class="block text-[11px] font-bold text-slate-600 mb-1">環保回收廠商</label>
        <input id="settle-vendor" type="text" value="${escapeHtml(state.settlementForm.vendorName)}" class="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold">
      </div>

      <div class="grid grid-cols-3 gap-2">
        <div>
          <label class="block text-[10px] font-bold text-slate-500 mb-1">一般汽車(顆)</label>
          <input id="settle-car-std" type="number" min="0" value="${state.settlementForm.qtyCarStd}" class="w-full bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-2 text-xs font-bold text-center">
        </div>
        <div>
          <label class="block text-[10px] font-bold text-slate-500 mb-1">歐規大型(顆)</label>
          <input id="settle-car-lg" type="number" min="0" value="${state.settlementForm.qtyCarLg}" class="w-full bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-2 text-xs font-bold text-center">
        </div>
        <div>
          <label class="block text-[10px] font-bold text-slate-500 mb-1">機車(顆)</label>
          <input id="settle-moto" type="number" min="0" value="${state.settlementForm.qtyMoto}" class="w-full bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-2 text-xs font-bold text-center">
        </div>
      </div>

      <div class="grid grid-cols-2 gap-2">
        <div>
          <label class="block text-[11px] font-bold text-slate-600 mb-1">廠商結算回收收益 ($)</label>
          <input id="settle-revenue" type="number" min="0" value="${state.settlementForm.revenueAmount}" placeholder="例如：4200" class="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold">
        </div>
        <div>
          <label class="block text-[11px] font-bold text-slate-600 mb-1">備註</label>
          <input id="settle-note" type="text" value="${escapeHtml(state.settlementForm.note)}" placeholder="秤重/現金收款" class="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs">
        </div>
      </div>

      <button onclick="submitRecycleSettlement()" class="w-full py-3 bg-slateDark hover:bg-slate-800 text-white font-bold rounded-xl text-xs shadow-md active:scale-95 transition flex items-center justify-center gap-1.5">
        <i data-lucide="check-circle-2" class="w-4 h-4 text-line"></i>
        確認環保清運結算並入帳
      </button>
    </div>

    <!-- 歷史清運紀錄 -->
    <div class="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm">
      <div class="flex items-center justify-between mb-2.5">
        <h3 class="text-xs font-bold text-slateDark">歷史清運紀錄 (${state.settlements.length})</h3>
        <span class="text-[11px] font-bold text-line">累計收益 ${formatCurrency(totalRevenue)}</span>
      </div>
      ${
        state.settlements.length === 0
          ? `<p class="text-xs text-slate-400 text-center py-4">尚無清運結算紀錄</p>`
          : `<div class="space-y-2">
              ${state.settlements
                .map(
                  (s) => `
                <div class="p-2.5 rounded-xl bg-slate-50 border border-slate-100 text-xs">
                  <div class="flex justify-between font-bold text-slateDark">
                    <span>${escapeHtml(s.vendor_name)}</span>
                    <span class="text-line">+${formatCurrency(s.revenue_amount)}</span>
                  </div>
                  <div class="flex justify-between text-[11px] text-slate-500 mt-1">
                    <span>共 ${s.total_qty} 顆 (汽${s.qty_car_std}/大${s.qty_car_lg}/機${s.qty_moto})</span>
                    <span>${formatRelativeTime(s.settled_at)}</span>
                  </div>
                </div>`
                )
                .join('')}
            </div>`
      }
    </div>
  `;
}

// ==================== 互動操作：總覽與盤點 ====================
function filterLowStockAndGo() {
  state.categoryFilter = '低庫存警示';
  switchTab('inventory');
}

function quickScanSales() {
  switchTab('sales');
  setTimeout(() => triggerBarcodeScan(), 150);
}

function scrollToRecharge() {
  const el = document.getElementById('recharge-section');
  if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function goToRecycleSettlement() {
  state.logsSubTab = 'recycle_reports';
  switchTab('logs');
}

function goToWarrantyLookup() {
  state.logsSubTab = 'warranties';
  switchTab('logs');
}

function quickRestock(batteryId) {
  const bat = state.batteries.find((b) => b.id === batteryId);
  if (bat) {
    state.purchaseForm.batteryId = bat.id;
    state.purchaseForm.unitCost = bat.cost;
    state.purchaseForm.qty = Math.max(5, bat.safety_stock * 2 - bat.stock);
    if (bat.supplier_id) state.purchaseForm.supplierId = bat.supplier_id;
  }
  switchTab('purchase');
  showToast(`已帶入 ${bat.model} 建議補貨數量`, 'info');
}

async function completeRecharge(batteryId) {
  const bat = state.batteries.find((b) => b.id === batteryId);
  if (!bat) return;
  try {
    await completeRechargeTx(bat.id);
    showToast(`${bat.model} 已人工完成補電維護，解除庫齡補電提醒！`, 'success');
    await loadData(true);
  } catch (err) {
    showToast(`補電更新失敗：${err.message}`, 'error');
  }
}

function handleSearch(val) {
  state.searchQuery = val;
  renderCurrentTab();
  const input = document.getElementById('inventory-search-input');
  if (input) {
    input.focus();
    input.setSelectionRange(val.length, val.length);
  }
}

function handleWarrantySearch(val) {
  state.warrantySearch = val;
  renderCurrentTab();
  const input = document.getElementById('warranty-search-input');
  if (input) {
    input.focus();
    input.setSelectionRange(val.length, val.length);
  }
}

function setCategoryFilter(cat) {
  state.categoryFilter = cat;
  renderCurrentTab();
}

function setLogFilter(filter) {
  state.logFilter = filter;
  renderCurrentTab();
}

function setLogsSubTab(subTab) {
  state.logsSubTab = subTab;
  renderCurrentTab();
}

// ==================== 底部抽屜：快速盤點 ====================
function openStocktakeSheet(batteryId) {
  const bat = state.batteries.find((b) => b.id === batteryId);
  if (!bat) return;
  state.activeStocktakeId = batteryId;
  const blindMode = !isManager();

  const content = document.getElementById('bottom-sheet-content');
  content.innerHTML = `
    <div class="flex items-start justify-between mb-4">
      <div>
        <span class="text-[11px] font-bold px-2 py-0.5 bg-slate-100 text-slate-600 rounded">${escapeHtml(bat.brand)} · ${escapeHtml(bat.category)}</span>
        <h3 class="text-xl font-bold text-slateDark mt-1">${escapeHtml(bat.model)}</h3>
        <p class="text-xs text-slate-400">批號 ${escapeHtml(bat.batch || '-')} · ${isManager() ? `進價 ${formatCurrency(bat.cost)} / ` : ''}售價 ${formatCurrency(bat.price)}</p>
      </div>
      <button onclick="closeBottomSheet()" class="p-1.5 bg-slate-100 rounded-full text-slate-500">
        <i data-lucide="x" class="w-4 h-4"></i>
      </button>
    </div>

    <div class="bg-slate-50 p-4 rounded-2xl border border-slate-200 mb-4">
      <div class="text-xs font-bold text-slateDark mb-3 flex items-center justify-between">
        <span class="flex items-center gap-1.5"><i data-lucide="clipboard-check" class="w-4 h-4 text-line"></i> ${blindMode ? '盲盤盤點模式（防抄帳）' : '快速盤點調整'}</span>
        ${blindMode ? '<span class="text-[10px] bg-amber-100 text-amber-800 px-2 py-0.5 rounded font-bold">帳面庫存已隱藏</span>' : ''}
      </div>
      <div class="grid ${blindMode ? 'grid-cols-1' : 'grid-cols-2'} gap-3 mb-3">
        ${
          blindMode
            ? ''
            : `<div class="bg-white p-2.5 rounded-xl border border-slate-200 text-center">
                <div class="text-[10px] text-slate-400">帳面庫存</div>
                <div class="text-lg font-bold text-slateDark">${bat.stock} 顆</div>
              </div>`
        }
        <div class="bg-white p-2.5 rounded-xl border border-line text-center">
          <div class="text-[10px] text-line font-bold">現場實際盤點數量（顆）</div>
          <input id="stocktake-actual-input" type="number" min="0" value="${blindMode ? '' : bat.stock}" placeholder="請實際清點後輸入顆數" ${blindMode ? '' : `oninput="updateStocktakeDiff(${bat.stock})"`} class="w-full text-center text-lg font-bold text-slateDark focus:outline-none">
        </div>
      </div>
      ${
        blindMode
          ? `<div class="text-center text-[11px] text-amber-700 font-medium mb-3">※ 盲盤送出後由後端核對差異；若盤損超過 3% 須填寫原因並自動通報執行長熔斷審核。</div>`
          : `<div id="stocktake-diff-label" class="text-center text-xs font-bold text-slate-500 mb-3">盤點差異：0 顆 (帳實相符)</div>`
      }
      <input id="stocktake-reason" type="text" placeholder="盤點原因／異常說明（盤損 > 3% 必填）" class="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs focus:outline-none focus:border-line">
    </div>

    <div class="grid grid-cols-2 gap-2.5">
      <button onclick="closeBottomSheet()" class="py-3 bg-slate-100 text-slate-600 font-bold rounded-xl text-xs">取消</button>
      <button onclick="submitStocktake()" class="py-3 bg-slateDark text-white font-bold rounded-xl text-xs shadow-md active:scale-95 transition">送出盲盤核對</button>
    </div>
  `;
  document.getElementById('bottom-sheet').classList.remove('hidden');
  window.lucide?.createIcons();
}

function updateStocktakeDiff(bookStock) {
  const actual = Number(document.getElementById('stocktake-actual-input').value);
  const diff = actual - bookStock;
  const label = document.getElementById('stocktake-diff-label');
  if (!label) return;
  if (diff === 0) {
    label.className = 'text-center text-xs font-bold text-slate-500 mb-3';
    label.textContent = '盤點差異：0 顆 (帳實相符)';
  } else if (diff > 0) {
    label.className = 'text-center text-xs font-bold text-line mb-3';
    label.textContent = `盤點差異：+${diff} 顆 (盤盈)`;
  } else {
    label.className = 'text-center text-xs font-bold text-red-600 mb-3';
    label.textContent = `盤點差異：${diff} 顆 (盤虧)`;
  }
}

async function submitStocktake() {
  const bat = state.batteries.find((b) => b.id === state.activeStocktakeId);
  if (!bat) return;
  const rawVal = document.getElementById('stocktake-actual-input').value;
  if (rawVal === '') {
    showToast('請輸入現場實際清點顆數', 'error');
    return;
  }
  const actual = Math.max(0, Number(rawVal));
  const reason = document.getElementById('stocktake-reason').value.trim();

  try {
    const res = await submitBlindCountTx({
      battery_id: bat.id,
      counted_stock: actual,
      reason,
    });
    closeBottomSheet();
    showToast(`${bat.model} 盲盤核對完成${res?.diff ? ` (${res.diff > 0 ? '+' : ''}${res.diff} 顆)` : ''}`, 'success');
    await loadData(true);
  } catch (err) {
    showToast(`🚨 ${err.message}`, 'error');
  }
}

// ==================== 底部抽屜：新增 / 編輯電池品項 ====================
function openBatteryFormSheet(batteryId) {
  const bat = batteryId ? state.batteries.find((b) => b.id === batteryId) : null;
  const isEdit = Boolean(bat);
  const nextSku = `BAT-${String(state.batteries.length + 1).padStart(2, '0')}`;

  const content = document.getElementById('bottom-sheet-content');
  content.innerHTML = `
    <div class="flex items-center justify-between mb-4">
      <h3 class="text-base font-bold text-slateDark">${isEdit ? '編輯電池品項' : '新增電池品項'}</h3>
      <button onclick="closeBottomSheet()" class="p-1.5 bg-slate-100 rounded-full text-slate-500">
        <i data-lucide="x" class="w-4 h-4"></i>
      </button>
    </div>

    <div class="space-y-3 text-xs">
      <div class="grid grid-cols-2 gap-2.5">
        <div>
          <label class="block font-bold text-slate-600 mb-1">SKU 編號 *</label>
          <input id="bf-sku" type="text" value="${escapeHtml(bat?.sku_code || nextSku)}" class="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-mono font-bold">
        </div>
        <div>
          <label class="block font-bold text-slate-600 mb-1">條碼 (掃碼用)</label>
          <input id="bf-barcode" type="text" value="${escapeHtml(bat?.barcode || '')}" placeholder="EAN-13 / QR" class="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-mono">
        </div>
      </div>

      <div class="grid grid-cols-2 gap-2.5">
        <div>
          <label class="block font-bold text-slate-600 mb-1">電池型號 *</label>
          <input id="bf-model" type="text" value="${escapeHtml(bat?.model || '')}" placeholder="例：55B24L" class="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-bold">
        </div>
        <div>
          <label class="block font-bold text-slate-600 mb-1">品牌 *</label>
          <input id="bf-brand" type="text" value="${escapeHtml(bat?.brand || '')}" placeholder="例：YUASA 湯淺" class="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2">
        </div>
      </div>

      <div class="grid grid-cols-2 gap-2.5">
        <div>
          <label class="block font-bold text-slate-600 mb-1">分類</label>
          <select id="bf-category" class="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-semibold">
            ${DEFAULT_CONFIG.categories
              .map((c) => `<option value="${c}" ${(bat?.category || '日規汽車') === c ? 'selected' : ''}>${c}</option>`)
              .join('')}
          </select>
        </div>
        <div>
          <label class="block font-bold text-slate-600 mb-1">預設供應商</label>
          <select id="bf-supplier" class="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-semibold">
            <option value="">不指定</option>
            ${state.suppliers
              .map((s) => `<option value="${s.id}" ${bat?.supplier_id === s.id ? 'selected' : ''}>${escapeHtml(s.name)}</option>`)
              .join('')}
          </select>
        </div>
      </div>

      <div class="grid grid-cols-3 gap-2">
        <div>
          <label class="block font-bold text-slate-600 mb-1">現有庫存</label>
          <input id="bf-stock" type="number" min="0" value="${bat?.stock ?? 0}" class="w-full bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-2 font-bold text-center">
        </div>
        <div>
          <label class="block font-bold text-slate-600 mb-1">安全水位</label>
          <input id="bf-safety" type="number" min="0" value="${bat?.safety_stock ?? 5}" class="w-full bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-2 font-bold text-center">
        </div>
        <div>
          <label class="block font-bold text-slate-600 mb-1">製造批號</label>
          <input id="bf-batch" type="text" value="${escapeHtml(bat?.batch || getCurrentWeekBatch())}" class="w-full bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-2 font-mono text-center">
        </div>
      </div>

      <div class="grid ${isManager() ? 'grid-cols-2' : 'grid-cols-1'} gap-2.5">
        <div>
          <label class="block font-bold text-slate-600 mb-1">建議售價 ($) *</label>
          <input id="bf-price" type="number" min="0" value="${bat?.price ?? 2500}" class="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-bold text-line">
        </div>
        ${
          isManager()
            ? `<div>
                <label class="block font-bold text-slate-600 mb-1">進貨成本 ($) [店長]</label>
                <input id="bf-cost" type="number" min="0" value="${bat?.cost ?? 1600}" class="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-bold">
              </div>`
            : `<input id="bf-cost" type="hidden" value="${bat?.cost ?? 0}">`
        }
      </div>

      <div class="flex gap-2 pt-2">
        ${
          isEdit && isManager()
            ? `<button onclick="handleArchiveBattery('${bat.id}')" class="px-3.5 py-3 bg-red-50 text-red-600 font-bold rounded-xl border border-red-200">下架</button>`
            : ''
        }
        <button onclick="submitBatteryForm('${bat?.id || ''}')" class="flex-1 py-3 bg-line hover:bg-lineDark text-white font-bold rounded-xl shadow-md">
          ${isEdit ? '儲存變更' : '新增電池品項'}
        </button>
      </div>
    </div>
  `;
  document.getElementById('bottom-sheet').classList.remove('hidden');
  window.lucide?.createIcons();
}

async function submitBatteryForm(id) {
  const sku_code = document.getElementById('bf-sku').value.trim();
  const barcode = document.getElementById('bf-barcode').value.trim() || null;
  const model = document.getElementById('bf-model').value.trim();
  const brand = document.getElementById('bf-brand').value.trim();
  const category = document.getElementById('bf-category').value;
  const supplier_id = document.getElementById('bf-supplier').value || null;
  const stock = Math.max(0, Number(document.getElementById('bf-stock').value));
  const safety_stock = Math.max(0, Number(document.getElementById('bf-safety').value));
  const batch = document.getElementById('bf-batch').value.trim();
  const price = Math.max(0, Number(document.getElementById('bf-price').value));
  const cost = Math.max(0, Number(document.getElementById('bf-cost').value));

  if (!sku_code || !model || !brand) {
    showToast('請完整填寫 SKU、型號與品牌', 'error');
    return;
  }

  try {
    const payload = { sku_code, barcode, model, brand, category, supplier_id, stock, safety_stock, batch, price, cost };
    if (id) payload.id = id;
    await upsertBattery(payload);
    closeBottomSheet();
    showToast(id ? `已更新 ${model}` : `已新增電池品項 ${model}`, 'success');
    await loadData(true);
  } catch (err) {
    showToast(`儲存失敗：${err.message}`, 'error');
  }
}

async function handleArchiveBattery(id) {
  if (!confirm('確定要下架此電池品項嗎？（歷史銷貨紀錄會保留）')) return;
  try {
    await archiveBattery(id);
    closeBottomSheet();
    showToast('已下架該電池品項', 'info');
    await loadData(true);
  } catch (err) {
    showToast(`下架失敗：${err.message}`, 'error');
  }
}

// ==================== 銷貨、掃碼與電子保固卡 ====================
function updateSalesField(field, value) {
  state.salesForm[field] = value;
  if (field === 'batteryId') {
    state.salesForm.qty = 1;
    state.salesForm.recycleQty = 1;
    state.salesForm.customDiscount = '';
  }
  if (field === 'qty') {
    state.salesForm.recycleQty = Math.min(value, Math.max(0, Number(state.salesForm.recycleQty ?? value)));
    if (state.salesForm.hasRecycle && state.salesForm.recycleQty === 0) {
      state.salesForm.recycleQty = value;
    }
    state.salesForm.customDiscount = '';
  }
  if (field === 'recycleType' || field === 'recycleQty' || field === 'hasRecycle') {
    state.salesForm.customDiscount = '';
  }
  renderCurrentTab();
}

async function triggerBarcodeScan() {
  // 1. 嘗試使用實機 LINE LIFF scanCodeV2
  const realCode = await scanBarcodeWithLiff();
  if (realCode === '__CANCELLED__') {
    showToast('已取消掃描', 'info');
    return;
  }

  if (realCode) {
    const matched = state.batteries.find(
      (b) =>
        (b.barcode && b.barcode.toLowerCase() === realCode.toLowerCase()) ||
        b.sku_code.toLowerCase() === realCode.toLowerCase() ||
        b.model.toLowerCase() === realCode.toLowerCase()
    );
    if (matched) {
      state.salesForm.batteryId = matched.id;
      state.salesForm.qty = 1;
      showToast(`實機掃碼成功！已帶入 ${matched.model} (${matched.brand})`, 'success');
      renderCurrentTab();
    } else {
      showToast(`掃描結果「${realCode}」未對應到現有電池條碼`, 'warning');
    }
    return;
  }

  // 2. 瀏覽器環境模擬掃描動畫
  const overlay = document.getElementById('scanner-overlay');
  overlay.classList.remove('hidden');
  window.lucide?.createIcons();

  setTimeout(() => {
    overlay.classList.add('hidden');
    const available = state.batteries.filter((b) => b.stock > 0);
    const picked = available[Math.floor(Math.random() * available.length)] || state.batteries[0];
    if (picked) {
      state.salesForm.batteryId = picked.id;
      state.salesForm.qty = 1;
      showToast(`模擬掃碼成功！已帶入 ${picked.model} (${picked.brand})`, 'success');
      renderCurrentTab();
    }
  }, 1100);
}

async function submitSale() {
  const bat = state.batteries.find((b) => b.id === state.salesForm.batteryId);
  if (!bat) return;
  if (bat.stock < state.salesForm.qty) {
    showToast(`庫存不足！${bat.model} 僅剩 ${bat.stock} 顆`, 'error');
    return;
  }
  if (!state.salesForm.privacyAck) {
    showToast('請先勾選「台灣《個資法》告知聲明」後再送出開立保固卡', 'error');
    return;
  }

  const customerName = state.salesForm.customer.trim() || '現場零售車主';
  const phone = state.salesForm.phone.trim();
  const recycleType = state.salesForm.hasRecycle ? state.salesForm.recycleType : 'none';
  const recycleQty = state.salesForm.hasRecycle
    ? Math.min(state.salesForm.qty, Math.max(0, Number(state.salesForm.recycleQty ?? state.salesForm.qty)))
    : 0;
  const stdUnitDisc = state.salesForm.hasRecycle ? DEFAULT_CONFIG.recycleOptions[recycleType].discount : 0;
  const customInputEl = document.getElementById('sales-custom-discount');
  const discount = state.salesForm.hasRecycle
    ? Math.max(0, Number(customInputEl ? customInputEl.value : stdUnitDisc * recycleQty))
    : 0;

  const oldBatterySerial = state.salesForm.hasRecycle
    ? (document.getElementById('sales-old-battery-serial')?.value ?? state.salesForm.oldBatterySerial ?? '').trim().toUpperCase()
    : '';

  try {
    const res = await executeSaleTx({
      battery_id: bat.id,
      qty: state.salesForm.qty,
      unit_price: bat.price,
      recycle_type: recycleType,
      recycle_qty: recycleQty,
      recycle_discount: discount,
      old_battery_serial: oldBatterySerial,
      customer_name: customerName,
      phone,
      warranty_months: state.salesForm.warrantyMonths,
      privacy_notice_ack: true,
      note: `${customerName} · 保固 ${state.salesForm.warrantyMonths} 個月${
        recycleQty > 0 ? ` (回收舊電池 ${recycleQty} 顆折抵 -$${discount})` : ''
      }`,
    });

    state.salesForm.customer = '';
    state.salesForm.phone = '';
    state.salesForm.customDiscount = '';
    state.salesForm.oldBatterySerial = '';
    state.salesForm.privacyAck = false;
    await loadData(true);
    showWarrantyModal(res.warranty);
    showToast('出貨完成！已透過單一交易同步雲端並建立電子保固卡', 'success');
  } catch (err) {
    showToast(`🚨 ${err.message}`, 'error');
  }
}

function openWarrantyById(id) {
  const w = state.warranties.find((item) => item.id === id);
  if (w) showWarrantyModal(w);
}

function showWarrantyModal(w) {
  state.activeWarranty = w;
  const cardBody = document.getElementById('warranty-card-body');
  cardBody.innerHTML = `
    <div class="bg-slateDark text-white p-4 relative overflow-hidden">
      <div class="flex items-center justify-between">
        <span class="text-[10px] font-bold tracking-widest text-line uppercase">電子保固憑證</span>
        <span class="text-[10px] bg-white/10 px-2 py-0.5 rounded-full">合力發電池</span>
      </div>
      <h3 class="text-lg font-bold mt-1">${escapeHtml(w.brand)} ${escapeHtml(w.model)}</h3>
      <p class="text-[11px] text-slate-300 mt-0.5 font-mono">單號：${escapeHtml(w.warranty_no)} · 保固 ${w.warranty_months} 個月</p>
    </div>
    <div class="p-4 space-y-2.5 text-xs">
      <div class="flex justify-between py-1 border-b border-slate-100">
        <span class="text-slate-400">車牌 / 車主</span>
        <span class="font-bold text-slateDark">${escapeHtml(w.customer_name)}</span>
      </div>
      ${
        w.phone
          ? `<div class="flex justify-between py-1 border-b border-slate-100">
              <span class="text-slate-400">聯絡電話</span>
              <span class="font-medium font-mono text-slateDark">${escapeHtml(formatWarrantyPhone(w.phone))}</span>
            </div>`
          : ''
      }
      <div class="flex justify-between py-1 border-b border-slate-100">
        <span class="text-slate-400">製造批號</span>
        <span class="font-mono font-bold text-slateDark">${escapeHtml(w.batch || '-')}</span>
      </div>
      <div class="flex justify-between py-1 border-b border-slate-100">
        <span class="text-slate-400">安裝日期</span>
        <span class="font-medium text-slateDark">${escapeHtml(w.installed_at)}</span>
      </div>
      <div class="flex justify-between py-1 border-b border-slate-100">
        <span class="text-slate-400">保固到期日</span>
        <span class="font-bold text-line">${escapeHtml(w.expires_at)}</span>
      </div>
      <div class="flex justify-between py-1">
        <span class="text-slate-400">實付金額</span>
        <span class="font-bold text-slateDark">${formatCurrency(w.final_amount)}</span>
      </div>
      <div class="mt-3 bg-slate-50 p-2.5 rounded-xl text-[10px] text-slate-500 leading-relaxed">
        感謝您選擇合力發電池！日後回廠免費健檢與保固出險出示本電子保固卡即可。
      </div>
    </div>
  `;
  document.getElementById('warranty-modal').classList.remove('hidden');
  window.lucide?.createIcons();
}

async function handleShareWarrantyCard() {
  if (!state.activeWarranty) return;
  try {
    const res = await shareWarrantyCard(state.activeWarranty);
    if (res.mode === 'liff_share_target_picker') {
      showToast(res.sent ? '已透過 LINE 分享電子保固卡給車主！' : '已取消分享', res.sent ? 'success' : 'info');
    } else {
      showToast('已複製保固卡文字（於 LINE App 內開啟將直接發送 Flex Message 卡片）', 'info');
    }
  } catch (err) {
    showToast(`分享失敗：${err.message}`, 'error');
  }
}

function closeWarrantyModal() {
  document.getElementById('warranty-modal').classList.add('hidden');
}

// ==================== 進貨操作 ====================
function handlePurchaseBatteryChange(batId) {
  state.purchaseForm.batteryId = batId;
  const bat = state.batteries.find((b) => b.id === batId);
  if (bat) {
    state.purchaseForm.unitCost = bat.cost;
    if (bat.supplier_id) state.purchaseForm.supplierId = bat.supplier_id;
  }
  renderCurrentTab();
}

function updatePurchaseCalc(field, val) {
  state.purchaseForm[field] = Math.max(0, Number(val));
  const total = state.purchaseForm.qty * state.purchaseForm.unitCost;
  const el = document.getElementById('purchase-total-display');
  if (el) el.textContent = formatCurrency(total);
}

async function submitPurchase() {
  const bat = state.batteries.find((b) => b.id === state.purchaseForm.batteryId);
  const sup = state.suppliers.find((s) => s.id === state.purchaseForm.supplierId);
  if (!bat) return;
  if (state.purchaseForm.qty <= 0) {
    showToast('請輸入大於 0 的入庫數量', 'error');
    return;
  }

  const unitCost = isManager() ? state.purchaseForm.unitCost : Number(bat.cost || 0);
  const newBatch = state.purchaseForm.batch.trim() || bat.batch;
  const reason = (state.purchaseForm.reason || '').trim();

  try {
    const res = await submitPurchaseTx({
      battery_id: bat.id,
      supplier_id: sup?.id || bat.supplier_id,
      qty: state.purchaseForm.qty,
      unit_cost: unitCost,
      batch: newBatch,
      reason,
    });
    state.purchaseForm.reason = '';
    const extraMsg = res?.preservedNeedsCharge ? '（舊庫存補電提醒已保留）' : '';
    showToast(`${bat.model} 已入庫 +${state.purchaseForm.qty} 顆！${extraMsg}`, 'success');
    await loadData(true);
    switchTab('inventory');
  } catch (err) {
    showToast(`🚨 ${err.message}`, 'error');
  }
}

// ==================== 回收清運結算 & CSV 匯出 ====================
async function submitRecycleSettlement() {
  const vendorName = document.getElementById('settle-vendor').value.trim() || '環保回收廠商';
  const qtyCarStd = Math.max(0, Number(document.getElementById('settle-car-std').value));
  const qtyCarLg = Math.max(0, Number(document.getElementById('settle-car-lg').value));
  const qtyMoto = Math.max(0, Number(document.getElementById('settle-moto').value));
  const revenueAmount = Math.max(0, Number(document.getElementById('settle-revenue').value));
  const note = document.getElementById('settle-note').value.trim();
  const totalQty = qtyCarStd + qtyCarLg + qtyMoto;

  if (totalQty <= 0) {
    showToast('請輸入大於 0 的清運顆數', 'error');
    return;
  }

  try {
    await insertRecycleSettlement({
      vendor_name: vendorName,
      qty_car_std: qtyCarStd,
      qty_car_lg: qtyCarLg,
      qty_moto: qtyMoto,
      total_qty: totalQty,
      revenue_amount: revenueAmount,
      note,
      operator_name: state.currentUser.displayName,
    });

    // 扣減暫存數量
    const newPending = {
      car_std: Math.max(0, Number(state.recyclePending.car_std || 0) - qtyCarStd),
      car_lg: Math.max(0, Number(state.recyclePending.car_lg || 0) - qtyCarLg),
      moto: Math.max(0, Number(state.recyclePending.moto || 0) - qtyMoto),
    };
    newPending.total = newPending.car_std + newPending.car_lg + newPending.moto;
    await saveSetting('recycle_pending', newPending);

    showToast(`已完成清運結算 ${totalQty} 顆，收益 ${formatCurrency(revenueAmount)}（已透過後端通報）`, 'success');
    await loadData(true);
  } catch (err) {
    showToast(`清運結算失敗：${err.message}`, 'error');
  }
}

function handleExport(type) {
  if (isPartner()) {
    showToast('⛔ 合作廠商權限不可匯出門市報表', 'error');
    return;
  }
  if (type === 'inventory') {
    exportInventoryCsv(state.batteries, isManager());
    showToast('已匯出庫存盤點表 CSV', 'success');
  } else if (type === 'sales') {
    exportSalesProfitCsv(state.logs, isManager());
    showToast(`已匯出銷貨${isManager() ? '毛利' : '明細'}報表 CSV`, 'success');
  } else if (type === 'warranties') {
    if (!isManager()) {
      showToast('⛔ 依據《個資法》規範，僅執行長與店長可匯出完整客戶保固名冊 CSV', 'error');
      return;
    }
    exportWarrantiesCsv(state.warranties, true);
    showToast('已匯出電子保固名冊 CSV', 'success');
  } else if (type === 'deliveries') {
    exportDeliveryReceiptsCsv(state.deliveryReceipts, isManager());
    showToast('已匯出 B2B 送貨簽收對帳表 CSV', 'success');
  }
}

// ==================== B2B 送貨電子簽收單操作與手寫簽名板 ====================
function goToB2bDelivery() {
  state.salesMode = 'b2b_delivery';
  switchTab('sales');
}

function setSalesMode(mode) {
  if (inlineSignPad && !inlineSignPad.isEmpty()) {
    state.deliveryForm.signatureData = inlineSignPad.toDataURL();
  }
  state.salesMode = mode;
  renderCurrentTab();
}

function setDeliveryPayment(pm) {
  if (inlineSignPad && !inlineSignPad.isEmpty()) {
    state.deliveryForm.signatureData = inlineSignPad.toDataURL();
  }
  state.deliveryForm.paymentMethod = pm;
  renderCurrentTab();
}

function addDeliveryItemRow() {
  if (inlineSignPad && !inlineSignPad.isEmpty()) {
    state.deliveryForm.signatureData = inlineSignPad.toDataURL();
  }
  const usedIds = new Set(state.deliveryForm.items.map((i) => i.batteryId));
  const nextBat = state.batteries.find((b) => !usedIds.has(b.id)) || state.batteries[0];
  if (!nextBat) return;
  state.deliveryForm.items.push({ batteryId: nextBat.id, qty: 1, unitPrice: nextBat.price });
  renderCurrentTab();
}

function removeDeliveryItemRow(idx) {
  if (inlineSignPad && !inlineSignPad.isEmpty()) {
    state.deliveryForm.signatureData = inlineSignPad.toDataURL();
  }
  if (state.deliveryForm.items.length <= 1) return;
  state.deliveryForm.items.splice(idx, 1);
  renderCurrentTab();
}

function updateDeliveryItem(idx, field, val) {
  if (inlineSignPad && !inlineSignPad.isEmpty()) {
    state.deliveryForm.signatureData = inlineSignPad.toDataURL();
  }
  const row = state.deliveryForm.items[idx];
  if (!row) return;
  if (field === 'batteryId') {
    row.batteryId = val;
    const bat = state.batteries.find((b) => b.id === val);
    if (bat) row.unitPrice = bat.price;
  } else if (field === 'qty') {
    row.qty = Math.max(1, Number(val || 1));
  } else if (field === 'unitPrice') {
    row.unitPrice = Math.max(0, Number(val || 0));
  }
  renderCurrentTab();
}

function toggleDeliveryChecklist(key, checked) {
  if (inlineSignPad && !inlineSignPad.isEmpty()) {
    state.deliveryForm.signatureData = inlineSignPad.toDataURL();
  }
  state.deliveryForm.checklist[key] = Boolean(checked);
  renderCurrentTab();
}

async function handleDeliveryPhotoChange(inputEl) {
  const file = inputEl.files?.[0];
  if (!file) return;
  if (inlineSignPad && !inlineSignPad.isEmpty()) {
    state.deliveryForm.signatureData = inlineSignPad.toDataURL();
  }
  try {
    showToast('正在壓縮現場照片...', 'info');
    state.deliveryForm.photoData = await compressImageFile(file);
    showToast('已附加現場交貨照片', 'success');
    renderCurrentTab();
  } catch (err) {
    showToast(`照片處理失敗：${err.message}`, 'error');
  }
}

function clearDeliveryPhoto() {
  if (inlineSignPad && !inlineSignPad.isEmpty()) {
    state.deliveryForm.signatureData = inlineSignPad.toDataURL();
  }
  state.deliveryForm.photoData = '';
  renderCurrentTab();
}

function mountInlineSignaturePad() {
  const canvas = document.getElementById('inline-signature-canvas');
  if (!canvas) return;
  if (inlineSignPad) {
    inlineSignPad.destroy();
    inlineSignPad = null;
  }
  inlineSignPad = new SignaturePad(canvas, {
    onChange: (hasStroke) => {
      const ph = document.getElementById('inline-sign-placeholder');
      if (ph) ph.classList.toggle('hidden', hasStroke);
      if (hasStroke) {
        state.deliveryForm.signatureData = inlineSignPad.toDataURL();
      } else {
        state.deliveryForm.signatureData = '';
      }
    },
  });
  if (state.deliveryForm.signatureData) {
    inlineSignPad.loadDataUrl(state.deliveryForm.signatureData);
  }
}

function clearInlineSignature() {
  if (inlineSignPad) inlineSignPad.clear();
  state.deliveryForm.signatureData = '';
}

function openFullscreenSignModal() {
  const modal = document.getElementById('fullscreen-sign-modal');
  modal.classList.remove('hidden');
  window.lucide?.createIcons();
  requestAnimationFrame(() => {
    const canvas = document.getElementById('fullscreen-signature-canvas');
    if (!canvas) return;
    if (fullscreenSignPad) {
      fullscreenSignPad.destroy();
      fullscreenSignPad = null;
    }
    fullscreenSignPad = new SignaturePad(canvas, {
      lineWidth: 3.4,
      onChange: (hasStroke) => {
        const ph = document.getElementById('fullscreen-sign-placeholder');
        if (ph) ph.classList.toggle('hidden', hasStroke);
      },
    });
    if (state.deliveryForm.signatureData) {
      fullscreenSignPad.loadDataUrl(state.deliveryForm.signatureData);
    }
  });
}

function clearFullscreenSignature() {
  if (fullscreenSignPad) fullscreenSignPad.clear();
}

function applyFullscreenSignature() {
  if (!fullscreenSignPad || fullscreenSignPad.isEmpty()) {
    showToast('請先在空白處手寫簽名', 'warning');
    return;
  }
  state.deliveryForm.signatureData = fullscreenSignPad.toDataURL();
  closeFullscreenSignModal();
  if (inlineSignPad) {
    inlineSignPad.loadDataUrl(state.deliveryForm.signatureData);
  }
  showToast('已套用客戶手寫簽名', 'success');
}

function closeFullscreenSignModal() {
  document.getElementById('fullscreen-sign-modal').classList.add('hidden');
  if (fullscreenSignPad) {
    fullscreenSignPad.destroy();
    fullscreenSignPad = null;
  }
}

async function submitB2bDelivery() {
  const df = state.deliveryForm;
  const customerName = df.customerName.trim();
  if (!customerName) {
    showToast('請填寫收貨廠商／保修廠名稱', 'error');
    return;
  }
  if (!df.items || df.items.length === 0) {
    showToast('請至少加入 1 筆電池送貨明細', 'error');
    return;
  }

  // 取得最新簽名並強制檢查不可空白
  const signatureData =
    inlineSignPad && !inlineSignPad.isEmpty() ? inlineSignPad.toDataURL() : df.signatureData;
  if (!signatureData) {
    showToast('請先請客戶於空白簽名區完成手寫簽名（簽名代表確認收貨）', 'error');
    return;
  }

  // 彙整並檢查庫存是否足夠（支援同型號分列加總）
  const qtyByBatId = {};
  const enrichedItems = [];
  for (const row of df.items) {
    const bat = state.batteries.find((b) => b.id === row.batteryId);
    if (!bat) {
      showToast('找不到選取的電池品項', 'error');
      return;
    }
    const q = Math.max(1, Number(row.qty || 1));
    const unitPrice = Math.max(0, Number(row.unitPrice || 0));
    qtyByBatId[bat.id] = (qtyByBatId[bat.id] || 0) + q;
    if (qtyByBatId[bat.id] > bat.stock) {
      showToast(`庫存不足！${bat.model} 現有 ${bat.stock} 顆，無法出貨 ${qtyByBatId[bat.id]} 顆`, 'error');
      return;
    }
    enrichedItems.push({
      battery_id: bat.id,
      model: bat.model,
      brand: bat.brand,
      batch: bat.batch || '',
      qty: q,
      unit_price: unitPrice,
      unit_cost: bat.cost,
      subtotal: q * unitPrice,
      profit: (unitPrice - bat.cost) * q,
    });
  }

  const totalQty = enrichedItems.reduce((s, it) => s + it.qty, 0);
  const totalAmount = enrichedItems.reduce((s, it) => s + it.subtotal, 0);
  const totalProfit = enrichedItems.reduce((s, it) => s + it.profit, 0);
  const receiptNo = `HLF-DLV-${formatDateYMD(new Date()).replace(/-/g, '')}-${String(Date.now()).slice(-4)}`;

  try {
    const res = await submitB2bDeliveryTx({
      receipt_no: receiptNo,
      customer_name: customerName,
      contact_name: df.contactName.trim(),
      phone: df.phone.trim(),
      delivery_address: df.address.trim(),
      tax_id: df.taxId.trim(),
      payment_method: df.paymentMethod,
      items: enrichedItems,
      total_qty: totalQty,
      total_amount: totalAmount,
      checklist: df.checklist,
      signature_data: signatureData,
      photo_data: df.photoData || '',
      signed_by: df.contactName.trim() || customerName,
      note: df.note.trim(),
    });
    const savedReceipt = res.receipt;

    // 5. 重置表單並彈出正式電子簽收單憑證
    const firstBat = state.batteries[0];
    state.deliveryForm = {
      customerName: '',
      contactName: '',
      phone: '',
      address: '',
      taxId: '',
      paymentMethod: '月結掛帳',
      signedBy: '',
      note: '',
      items: firstBat ? [{ batteryId: firstBat.id, qty: 1, unitPrice: firstBat.price }] : [],
      checklist: { noDamage: true, noLeak: true, batchChecked: true, voltageOk: true },
      photoData: '',
      signatureData: '',
    };

    await loadData(true);
    showDeliveryReceiptModal(savedReceipt);
    showToast('B2B 電子簽收單已存檔並自動扣除庫存！', 'success');
  } catch (err) {
    showToast(`🚨 ${err.message}`, 'error');
  }
}

function openDeliveryReceiptById(id) {
  const r = state.deliveryReceipts.find((item) => item.id === id);
  if (r) showDeliveryReceiptModal(r);
}

function showDeliveryReceiptModal(r) {
  state.activeDeliveryReceipt = r;
  const items = Array.isArray(r.items) ? r.items : [];
  const cl = r.checklist || {};
  const checks = [
    cl.noDamage ? '✓ 外觀無破損' : '',
    cl.noLeak ? '✓ 無漏液' : '',
    cl.batchChecked ? '✓ 批號保固確認' : '',
    cl.voltageOk ? '✓ 電壓正常' : '',
  ].filter(Boolean);

  const card = document.getElementById('delivery-receipt-card');
  card.innerHTML = `
    <div class="bg-slateDark text-white p-4">
      <div class="flex items-center justify-between">
        <span class="text-[10px] font-bold tracking-widest text-line uppercase">B2B 送貨電子簽收單</span>
        <span class="text-[10px] bg-line/20 text-line font-bold px-2 py-0.5 rounded-full">已簽收確認</span>
      </div>
      <h3 class="text-lg font-bold mt-1">${escapeHtml(r.customer_name)}</h3>
      <p class="text-[11px] text-slate-300 font-mono mt-0.5">單號：${escapeHtml(r.receipt_no)}</p>
    </div>

    <div class="p-4 space-y-3 text-xs">
      <div class="grid grid-cols-2 gap-y-1.5 text-[11px] pb-2.5 border-b border-slate-100">
        <div><span class="text-slate-400">付款方式：</span><strong class="text-slateDark">${escapeHtml(r.payment_method)}</strong></div>
        <div><span class="text-slate-400">送貨人員：</span><strong class="text-slateDark">${escapeHtml(r.operator_name || '-')}</strong></div>
        ${r.contact_name ? `<div><span class="text-slate-400">聯絡人：</span><span>${escapeHtml(r.contact_name)}</span></div>` : ''}
        ${r.tax_id ? `<div><span class="text-slate-400">統一編號：</span><span class="font-mono">${escapeHtml(r.tax_id)}</span></div>` : ''}
        ${r.phone ? `<div class="col-span-2"><span class="text-slate-400">電話：</span><span>${escapeHtml(r.phone)}</span></div>` : ''}
        ${r.delivery_address ? `<div class="col-span-2"><span class="text-slate-400">送貨地址：</span><span>${escapeHtml(r.delivery_address)}</span></div>` : ''}
        <div class="col-span-2"><span class="text-slate-400">簽收時間：</span><span>${new Date(r.signed_at || r.created_at).toLocaleString('zh-TW', { hour12: false })}</span></div>
      </div>

      <div>
        <div class="text-[11px] font-bold text-slate-500 mb-1.5">電池送貨明細</div>
        <div class="space-y-1.5">
          ${items
            .map(
              (it) => `
            <div class="flex justify-between items-center bg-slate-50 px-2.5 py-1.5 rounded-lg">
              <div>
                <div class="font-bold text-slateDark">${escapeHtml(it.model)} <span class="font-normal text-slate-400">${escapeHtml(it.brand)}</span></div>
                <div class="text-[10px] text-slate-400">批號 ${escapeHtml(it.batch || '-')} · 單價 ${formatCurrency(it.unit_price)}</div>
              </div>
              <div class="text-right">
                <div class="font-bold text-slateDark">× ${it.qty}</div>
                <div class="text-[11px] font-bold text-line">${formatCurrency(it.subtotal)}</div>
              </div>
            </div>`
            )
            .join('')}
        </div>
        <div class="flex justify-between items-center mt-2 pt-2 border-t border-slate-200 font-bold text-sm text-slateDark">
          <span>合計 ${r.total_qty} 顆</span>
          <span class="text-base text-line">${formatCurrency(r.total_amount)}</span>
        </div>
      </div>

      ${
        checks.length > 0
          ? `<div class="bg-line/5 border border-line/20 rounded-xl p-2.5 text-[10px] text-slate-600">
              <strong class="text-lineDark">點交確認：</strong>${checks.join('　')}
            </div>`
          : ''
      }

      ${r.note ? `<div class="text-[11px] text-slate-500"><strong>備註：</strong>${escapeHtml(r.note)}</div>` : ''}

      <div>
        <div class="text-[11px] font-bold text-slate-500 mb-1">收貨人手寫簽名</div>
        <div class="border border-slate-200 rounded-xl p-2 bg-white">
          <img src="${r.signature_data}" alt="客戶手寫簽名" class="w-full h-28 object-contain">
        </div>
      </div>

      ${
        r.photo_data
          ? `<div>
              <div class="text-[11px] font-bold text-slate-500 mb-1">送貨現場佐證照片</div>
              <img src="${r.photo_data}" alt="送貨現場照片" class="w-full max-h-44 object-cover rounded-xl border border-slate-200">
            </div>`
          : ''
      }
    </div>
  `;
  document.getElementById('delivery-receipt-modal').classList.remove('hidden');
  window.lucide?.createIcons();
}

async function handleShareDeliveryReceipt() {
  if (!state.activeDeliveryReceipt) return;
  try {
    const res = await shareDeliveryReceiptCard(state.activeDeliveryReceipt);
    if (res.mode === 'liff_share_target_picker') {
      showToast(res.sent ? '已透過 LINE 傳送 B2B 電子簽收單！' : '已取消分享', res.sent ? 'success' : 'info');
    } else {
      showToast('已複製簽收單摘要文字（於 LINE App 內將發送正式 Flex 卡片）', 'info');
    }
  } catch (err) {
    showToast(`分享失敗：${err.message}`, 'error');
  }
}

function closeDeliveryReceiptModal() {
  document.getElementById('delivery-receipt-modal').classList.add('hidden');
}

function handleDeliverySearch(val) {
  state.deliverySearch = val;
  renderCurrentTab();
  const input = document.getElementById('delivery-search-input');
  if (input) {
    input.focus();
    input.setSelectionRange(val.length, val.length);
  }
}

function setDeliveryPaymentFilter(pf) {
  state.deliveryPaymentFilter = pf;
  renderCurrentTab();
}

// ==================== 系統設定抽屜 (角色權限 / 供應商 / LIFF & LINE 推播) ====================
function openSettingsSheet(subTab = 'role') {
  state.settingsSubTab = isPartner() ? 'role' : subTab;
  renderSettingsSheet();
  document.getElementById('bottom-sheet').classList.remove('hidden');
}

function renderSettingsSheet() {
  const tabs = isPartner()
    ? [{ key: 'role', label: '角色權限' }]
    : [
        { key: 'role', label: '角色權限' },
        { key: 'suppliers', label: '供應商管理' },
        { key: 'integrations', label: 'LIFF & 推播' },
      ];
  if (isPartner()) state.settingsSubTab = 'role';

  const content = document.getElementById('bottom-sheet-content');
  content.innerHTML = `
    <div class="flex items-center justify-between mb-3">
      <h3 class="text-base font-bold text-slateDark flex items-center gap-1.5">
        <i data-lucide="settings" class="w-4 h-4 text-line"></i> 系統管理與設定
      </h3>
      <button onclick="closeBottomSheet()" class="p-1.5 bg-slate-100 rounded-full text-slate-500">
        <i data-lucide="x" class="w-4 h-4"></i>
      </button>
    </div>

    <div class="grid ${tabs.length === 1 ? 'grid-cols-1' : 'grid-cols-3'} gap-1.5 bg-slate-100 p-1 rounded-xl mb-4">
      ${tabs
        .map(
          (t) => `
        <button onclick="switchSettingsSubTab('${t.key}')" class="py-1.5 rounded-lg text-xs font-bold transition ${
            state.settingsSubTab === t.key ? 'bg-white text-slateDark shadow-xs' : 'text-slate-500'
          }">${t.label}</button>`
        )
        .join('')}
    </div>

    ${state.settingsSubTab === 'role' ? renderRoleSettings() : ''}
    ${state.settingsSubTab === 'suppliers' ? renderSupplierSettings() : ''}
    ${state.settingsSubTab === 'integrations' ? renderIntegrationSettings() : ''}
  `;
  window.lucide?.createIcons();
}

function switchSettingsSubTab(tab) {
  state.settingsSubTab = tab;
  renderSettingsSheet();
}

function renderRoleSettings() {
  const isLive = liffState.mode === 'liff_live';
  const pendingStaff = state.staff.filter((s) => s.status === 'pending');
  const approvedStaff = state.staff.filter((s) => s.status === 'approved' || !s.status);

  return `
    <div class="space-y-3 text-xs">
      ${
        !isLive && isMockModeEnabled()
          ? `<div class="bg-slate-50 p-3 rounded-xl border border-slate-200 space-y-2">
              <div class="font-bold text-slateDark">模擬測試模式 (?mock=1)：切換四級角色與路人測試</div>
              <div class="grid grid-cols-2 gap-1.5">
                <button onclick="switchDemoRole('ceo')" class="p-2 rounded-xl border text-center transition ${
                  isCeo() ? 'bg-purple-50 border-purple-400 text-purple-900 font-bold' : 'bg-white border-slate-200 text-slate-600'
                }">👑 執行長</button>
                <button onclick="switchDemoRole('manager')" class="p-2 rounded-xl border text-center transition ${
                  state.currentUser.role === 'manager' ? 'bg-amber-50 border-amber-400 text-amber-900 font-bold' : 'bg-white border-slate-200 text-slate-600'
                }">🏪 店長</button>
                <button onclick="switchDemoRole('technician')" class="p-2 rounded-xl border text-center transition ${
                  state.currentUser.role === 'technician' ? 'bg-line/10 border-line text-slateDark font-bold' : 'bg-white border-slate-200 text-slate-600'
                }">🔧 技師</button>
                <button onclick="switchDemoRole('partner')" class="p-2 rounded-xl border text-center transition ${
                  isPartner() ? 'bg-blue-50 border-blue-400 text-blue-900 font-bold' : 'bg-white border-slate-200 text-slate-600'
                }">🤝 合作廠商</button>
              </div>
              <div class="grid grid-cols-2 gap-1.5 pt-1">
                <button onclick="previewLockScreenDemo('login')" class="py-1.5 bg-slate-200 hover:bg-slate-300 text-slate-700 font-bold rounded-lg text-[11px]">預覽登入鎖屏</button>
                <button onclick="previewLockScreenDemo('apply')" class="py-1.5 bg-slate-200 hover:bg-slate-300 text-slate-700 font-bold rounded-lg text-[11px]">模擬新員工申請</button>
              </div>
            </div>`
          : `<div class="bg-slate-50 p-3 rounded-xl border border-slate-200 text-slate-600 flex items-center justify-between">
              <span>目前身分：<strong>${escapeHtml(state.currentUser.displayName)} (${getRoleMeta(state.currentUser.role).label})</strong></span>
              <button onclick="logoutLine()" class="text-[11px] text-slate-500 underline font-semibold">登出</button>
            </div>`
      }

      ${
        isCeo()
          ? `<div class="bg-purple-50/70 border border-purple-200 p-3 rounded-xl space-y-2">
              <div class="flex items-center justify-between">
                <span class="font-bold text-purple-900 flex items-center gap-1">
                  <i data-lucide="user-check" class="w-4 h-4 text-purple-600"></i> 執行長專屬：待審核開通申請 (${pendingStaff.length})
                </span>
              </div>
              ${
                pendingStaff.length === 0
                  ? `<p class="text-[11px] text-purple-700/70 py-1">目前沒有待審核的新員工申請。</p>`
                  : pendingStaff
                      .map(
                        (req) => `
                    <div class="bg-white p-3 rounded-xl border border-purple-200 space-y-2">
                      <div>
                        <div class="font-bold text-slateDark text-xs">${escapeHtml(req.display_name)} <span class="text-[10px] font-normal text-slate-400">(LINE: ${escapeHtml(req.line_display_name || '-')})</span></div>
                        <div class="text-[10px] font-mono text-slate-500 break-all mt-0.5">ID: ${escapeHtml(req.line_user_id)}</div>
                        ${req.applied_note ? `<div class="text-[11px] text-slate-600 mt-1">備註：${escapeHtml(req.applied_note)}</div>` : ''}
                      </div>
                      <div class="grid grid-cols-2 gap-1.5">
                        <button onclick="handleReviewStaff('${req.id}', 'approved', 'technician')" class="py-1.5 bg-green-600 hover:bg-green-700 text-white font-bold rounded-lg text-[11px]">✅ 門市人員</button>
                        <button onclick="handleReviewStaff('${req.id}', 'approved', 'manager')" class="py-1.5 bg-orange-600 hover:bg-orange-700 text-white font-bold rounded-lg text-[11px]">👔 店長</button>
                        <button onclick="handleReviewStaff('${req.id}', 'approved', 'partner')" class="py-1.5 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-lg text-[11px]">🤝 合作廠商</button>
                        <button onclick="handleReviewStaff('${req.id}', 'rejected', 'technician')" class="py-1.5 bg-red-50 hover:bg-red-100 text-red-600 border border-red-200 font-bold rounded-lg text-[11px]">❌ 拒絕</button>
                      </div>
                    </div>`
                      )
                      .join('')
              }
            </div>`
          : `<div class="bg-slate-50 p-3 rounded-xl border border-slate-200 text-[11px] text-slate-500 flex items-center gap-2">
              <i data-lucide="shield" class="w-4 h-4 text-slate-400 shrink-0"></i>
              員工開通審核與權限變更僅限「執行長 (CEO)」操作。
            </div>`
      }

      <div>
        <div class="font-bold text-slateDark mb-2">已核准員工白名單 (${approvedStaff.length})</div>
        <div class="space-y-1.5 mb-3">
          ${approvedStaff
            .map((st) => {
              const meta = getRoleMeta(st.role);
              const nextRole =
                st.role === 'technician'
                  ? 'manager'
                  : st.role === 'manager'
                    ? 'partner'
                    : st.role === 'partner'
                      ? 'ceo'
                      : 'technician';
              const isSelf = st.line_user_id === state.currentUser.lineUserId;
              return `
                <div class="flex items-center justify-between bg-white p-2.5 rounded-xl border border-slate-200 gap-2">
                  <div class="min-w-0">
                    <div class="font-bold text-slateDark truncate">${escapeHtml(st.display_name)} <span class="text-[10px] font-normal text-slate-400">${escapeHtml(st.title)}</span></div>
                    <div class="text-[10px] font-mono text-slate-400 truncate">${escapeHtml(st.line_user_id || '-')}</div>
                  </div>
                  <div class="flex items-center gap-1 shrink-0">
                    ${
                      isCeo() && !isSelf
                        ? `<button onclick="toggleStaffRole('${st.id}', '${nextRole}')" class="px-2 py-1 rounded-lg text-[10px] font-bold ${meta.badge}">${meta.label} ↻</button>
                           <button onclick="handleDeactivateStaff('${st.id}', '${escapeHtml(st.display_name)}')" class="px-1.5 py-1 rounded-lg text-[10px] font-bold bg-red-50 text-red-500">移除</button>`
                        : `<span class="px-2 py-1 rounded-lg text-[10px] font-bold ${meta.badge}">${meta.label}</span>`
                    }
                  </div>
                </div>`;
            })
            .join('')}
        </div>

        ${
          isCeo()
            ? `<div class="bg-slate-50 p-3 rounded-xl border border-slate-200 space-y-2">
                <div class="font-bold text-slateDark">手動新增員工 LINE 白名單</div>
                <div class="grid grid-cols-2 gap-2">
                  <input id="staff-name" type="text" placeholder="姓名 (如：林技師)" class="bg-white border border-slate-200 rounded-lg px-2.5 py-1.5">
                  <select id="staff-role" class="bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 font-semibold">
                    <option value="technician">門市人員 (隱藏成本)</option>
                    <option value="manager">店長 (可看成本毛利)</option>
                    <option value="partner">合作廠商 (合作夥伴權限)</option>
                    <option value="ceo">執行長 (最高審核權)</option>
                  </select>
                </div>
                <input id="staff-line-id" type="text" placeholder="LINE User ID (Uxxxxxxxx...)" class="w-full bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 font-mono">
                <button onclick="submitAddStaff()" class="w-full py-2 bg-slateDark text-white font-bold rounded-lg">直接加入白名單</button>
              </div>`
            : ''
        }
      </div>
    </div>
  `;
}

function renderSupplierSettings() {
  return `
    <div class="space-y-3 text-xs">
      <div class="space-y-2 max-h-48 overflow-y-auto no-scrollbar">
        ${state.suppliers
          .map(
            (s) => `
          <div class="bg-white p-3 rounded-xl border border-slate-200 flex items-start justify-between gap-2">
            <div>
              <div class="font-bold text-slateDark">${escapeHtml(s.name)}</div>
              <div class="text-[11px] text-slate-500 mt-0.5">${escapeHtml(s.contact_name || '未填聯絡人')} · ${escapeHtml(s.phone || '無電話')}</div>
              ${s.note ? `<div class="text-[10px] text-slate-400 mt-0.5">${escapeHtml(s.note)}</div>` : ''}
            </div>
            ${
              isManager()
                ? `<button onclick="handleArchiveSupplier('${s.id}')" class="text-[10px] text-red-500 font-bold px-2 py-1 bg-red-50 rounded-lg">停用</button>`
                : ''
            }
          </div>`
          )
          .join('')}
      </div>

      <div class="bg-slate-50 p-3 rounded-xl border border-slate-200 space-y-2">
        <div class="font-bold text-slateDark">新增供應商</div>
        <input id="sup-name" type="text" placeholder="供應商名稱 *" class="w-full bg-white border border-slate-200 rounded-lg px-2.5 py-2">
        <div class="grid grid-cols-2 gap-2">
          <input id="sup-contact" type="text" placeholder="聯絡人" class="bg-white border border-slate-200 rounded-lg px-2.5 py-2">
          <input id="sup-phone" type="tel" placeholder="電話" class="bg-white border border-slate-200 rounded-lg px-2.5 py-2">
        </div>
        <input id="sup-note" type="text" placeholder="備註 (如：月結30天、每週三配送)" class="w-full bg-white border border-slate-200 rounded-lg px-2.5 py-2">
        <button onclick="submitAddSupplier()" class="w-full py-2.5 bg-line text-white font-bold rounded-xl">新增供應商</button>
      </div>
    </div>
  `;
}

function renderIntegrationSettings() {
  const cfg = state.storeConfig;
  return `
    <div class="space-y-3 text-xs">
      <div class="bg-emerald-50 border border-emerald-200 rounded-xl p-2.5 text-[11px] text-emerald-800 leading-relaxed">
        <strong>永久免費雲端架構</strong>：所有 LINE 推播、低庫存即時警戒與每日 09:00 自動巡檢皆已由 <strong>Supabase Edge Functions + pg_cron</strong> 原生驅動。
      </div>

      <div>
        <label class="block font-bold text-slate-600 mb-1">LINE LIFF ID</label>
        <input id="cfg-liff-id" type="text" value="${escapeHtml(cfg.liffId || '')}" placeholder="例：200xxxxxxx-xxxxxxxx" class="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-mono">
        <p class="text-[10px] text-slate-400 mt-1">填入後於 LINE App 開啟即可啟用實機登入、scanCodeV2 掃碼與 Flex 保固卡分享</p>
      </div>

      <div>
        <label class="block font-bold text-slate-600 mb-1">LINE 通知對象 ID (店長 User ID 或門市群組 Group ID)</label>
        <input id="cfg-line-target" type="text" value="${escapeHtml(cfg.lineNotifyTargetId || '')}" placeholder="Uxxxxxxxx... 或 Cxxxxxxxx..." class="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-mono">
        <p class="text-[10px] text-slate-400 mt-1">低庫存即時警報與每日 09:00 庫存巡檢晨報將推播至此對象</p>
      </div>

      <div class="grid grid-cols-2 gap-2 pt-1">
        <button onclick="testLineNotify()" class="py-2.5 bg-slate-100 hover:bg-slate-200 text-slateDark font-bold rounded-xl">測試 LINE 推播</button>
        <button onclick="submitIntegrationSettings()" class="py-2.5 bg-line hover:bg-lineDark text-white font-bold rounded-xl">儲存設定</button>
      </div>

      ${
        !liffState.isLoggedIn && cfg.liffId
          ? `<button onclick="triggerLineLogin()" class="w-full py-2.5 bg-slateDark text-white font-bold rounded-xl">立即使用 LINE 帳號登入</button>`
          : ''
      }
    </div>
  `;
}

function applyDemoRoleState(role) {
  if (role === 'ceo') {
    state.currentUser = {
      lineUserId: 'MOCK_CEO_001',
      displayName: '合力發執行長',
      role: 'ceo',
      title: '執行長 (CEO)',
      partnerCompanyName: '',
      pictureUrl: '',
    };
  } else if (role === 'manager') {
    state.currentUser = {
      lineUserId: 'MOCK_MGR_001',
      displayName: '陳店長',
      role: 'manager',
      title: '門市店長',
      partnerCompanyName: '',
      pictureUrl: '',
    };
  } else if (role === 'partner') {
    state.currentUser = {
      lineUserId: 'MOCK_PARTNER_001',
      displayName: '大安汽車保修廠',
      role: 'partner',
      title: '合作廠商',
      partnerCompanyName: '大安汽車保修廠',
      pictureUrl: '',
    };
    state.currentTab = 'logs';
  } else {
    state.currentUser = {
      lineUserId: 'MOCK_TECH_001',
      displayName: '王技師',
      role: 'technician',
      title: '門市倉管技師',
      partnerCompanyName: '',
      pictureUrl: '',
    };
  }
  setApiMockContext(state.currentUser);
}

async function switchDemoRole(role) {
  applyDemoRoleState(role);
  updateHeaderUI();
  updateNavUI();
  await loadData(true);
  renderSettingsSheet();
  showToast(`已切換為「${state.currentUser.displayName}」(${getRoleMeta(role).label}權限)`, 'info');
}

async function handleReviewStaff(staffId, status, role) {
  if (!isCeo()) {
    showToast('僅執行長權限可審核開通申請', 'error');
    return;
  }
  const target = state.staff.find((s) => s.id === staffId);
  if (!target) return;
  const meta = getRoleMeta(role);

  try {
    await reviewStaffRequest(staffId, {
      status,
      role,
      title: status === 'approved' ? meta.title : '申請未通過',
      reviewedBy: state.currentUser.displayName,
    });

    showToast(
      status === 'approved' ? `已核准 ${target.display_name} 為「${meta.label}」並透過 LINE 通知申請人` : `已駁回 ${target.display_name} 的申請`,
      status === 'approved' ? 'success' : 'info'
    );
    await loadData(true);
    renderSettingsSheet();
  } catch (err) {
    showToast(`審核失敗：${err.message}`, 'error');
  }
}

async function handleDeactivateStaff(staffId, name) {
  if (!isCeo()) {
    showToast('僅執行長權限可移除員工白名單', 'error');
    return;
  }
  if (!confirm(`確定要移除「${name}」的系統存取權限嗎？`)) return;
  try {
    await deactivateStaff(staffId);
    showToast(`已移除 ${name} 的存取權限`, 'info');
    await loadData(true);
    renderSettingsSheet();
  } catch (err) {
    showToast(`移除失敗：${err.message}`, 'error');
  }
}

async function toggleStaffRole(staffId, newRole) {
  if (!isCeo()) {
    showToast('僅執行長權限可變更員工角色', 'error');
    return;
  }
  const meta = getRoleMeta(newRole);
  try {
    await upsertStaff({ id: staffId, role: newRole, title: meta.title, status: 'approved' });
    showToast(`已更新員工權限為「${meta.label}」`, 'success');
    await loadData(true);
    renderSettingsSheet();
  } catch (err) {
    showToast(`更新失敗：${err.message}`, 'error');
  }
}

async function submitAddStaff() {
  if (!isCeo()) {
    showToast('僅執行長權限可新增員工帳號', 'error');
    return;
  }
  const display_name = document.getElementById('staff-name').value.trim();
  const role = document.getElementById('staff-role').value;
  const line_user_id = document.getElementById('staff-line-id').value.trim();
  if (!display_name || !line_user_id) {
    showToast('請填寫姓名與 LINE User ID', 'error');
    return;
  }
  const meta = getRoleMeta(role);
  try {
    await upsertStaff({
      display_name,
      line_display_name: display_name,
      role,
      line_user_id,
      title: meta.title,
      status: 'approved',
      is_active: true,
    });
    showToast(`已將 ${display_name} 加入白名單 (${meta.label})`, 'success');
    await loadData(true);
    renderSettingsSheet();
  } catch (err) {
    showToast(`新增失敗：${err.message}`, 'error');
  }
}

async function submitAddSupplier() {
  const name = document.getElementById('sup-name').value.trim();
  const contact_name = document.getElementById('sup-contact').value.trim();
  const phone = document.getElementById('sup-phone').value.trim();
  const note = document.getElementById('sup-note').value.trim();
  if (!name) {
    showToast('請輸入供應商名稱', 'error');
    return;
  }
  try {
    await upsertSupplier({ name, contact_name, phone, note });
    showToast(`已新增供應商 ${name}`, 'success');
    await loadData(true);
    renderSettingsSheet();
  } catch (err) {
    showToast(`新增供應商失敗：${err.message}`, 'error');
  }
}

async function handleArchiveSupplier(id) {
  if (!confirm('確定要停用此供應商嗎？')) return;
  try {
    await archiveSupplier(id);
    showToast('已停用供應商', 'info');
    await loadData(true);
    renderSettingsSheet();
  } catch (err) {
    showToast(`停用失敗：${err.message}`, 'error');
  }
}

async function submitIntegrationSettings() {
  if (!isCeo()) {
    showToast('僅執行長權限可修改系統整合設定', 'error');
    return;
  }
  const liffIdVal = document.getElementById('cfg-liff-id').value.trim();
  if (liffIdVal && /^U[0-9a-fA-F]{32}$/.test(liffIdVal)) {
    showToast('這看起來是 LINE User ID（U開頭），請改填 LINE LIFF ID（格式 200xxxxxxx-xxxxxxxx）', 'error');
    return;
  }
  const newConfig = {
    storeName: state.storeConfig.storeName || DEFAULT_CONFIG.storeName,
    liffId: liffIdVal,
    lineNotifyTargetId: document.getElementById('cfg-line-target').value.trim(),
  };
  try {
    await saveSetting('store_config', newConfig);
    state.storeConfig = newConfig;
    showToast('系統整合設定已儲存至 Supabase！', 'success');
    closeBottomSheet();
  } catch (err) {
    showToast(`儲存失敗：${err.message}`, 'error');
  }
}

async function testLineNotify() {
  const targetId = document.getElementById('cfg-line-target').value.trim();
  showToast('正在透過 Supabase Edge Function 發送測試訊息...', 'info');
  try {
    const res = await testLineNotification(targetId);
    showToast(res.message || (res.notified ? 'LINE 推播測試成功！' : '後端連線正常'), res.notified ? 'success' : 'info');
  } catch (err) {
    showToast(`推播測試失敗：${err.message}`, 'error');
  }
}

function closeBottomSheet() {
  document.getElementById('bottom-sheet').classList.add('hidden');
}

function handleCloseWindow() {
  if (!closeLiffWindow()) {
    showToast('目前為瀏覽器預覽模式（於 LINE App 內將關閉 LIFF 視窗）', 'info');
  }
}

// 掛載全域函式供 HTML 事件使用
Object.assign(window, {
  state,
  switchTab,
  loadData,
  filterLowStockAndGo,
  quickScanSales,
  scrollToRecharge,
  goToRecycleSettlement,
  goToWarrantyLookup,
  goToB2bDelivery,
  setSalesMode,
  setDeliveryPayment,
  addDeliveryItemRow,
  removeDeliveryItemRow,
  updateDeliveryItem,
  toggleDeliveryChecklist,
  handleDeliveryPhotoChange,
  clearDeliveryPhoto,
  clearInlineSignature,
  openFullscreenSignModal,
  clearFullscreenSignature,
  applyFullscreenSignature,
  closeFullscreenSignModal,
  submitB2bDelivery,
  openDeliveryReceiptById,
  handleShareDeliveryReceipt,
  closeDeliveryReceiptModal,
  handleDeliverySearch,
  setDeliveryPaymentFilter,
  quickRestock,
  completeRecharge,
  handleSearch,
  handleWarrantySearch,
  setCategoryFilter,
  setLogFilter,
  setLogsSubTab,
  openStocktakeSheet,
  updateStocktakeDiff,
  submitStocktake,
  openBatteryFormSheet,
  submitBatteryForm,
  handleArchiveBattery,
  updateSalesField,
  triggerBarcodeScan,
  submitSale,
  openWarrantyById,
  handleShareWarrantyCard,
  closeWarrantyModal,
  handlePurchaseBatteryChange,
  updatePurchaseCalc,
  submitPurchase,
  submitRecycleSettlement,
  handleExport,
  openSettingsSheet,
  switchSettingsSubTab,
  switchDemoRole,
  handleReviewStaff,
  handleDeactivateStaff,
  toggleStaffRole,
  submitAddStaff,
  submitAddSupplier,
  handleArchiveSupplier,
  submitIntegrationSettings,
  testLineNotify,
  triggerLineLogin,
  logoutLine,
  handleAuthLoginClick,
  handleSubmitAccessRequest,
  recheckAuthStatus,
  previewLockScreenDemo,
  exitLockScreenDemo,
  showAuthGate,
  closeBottomSheet,
  handleCloseWindow,
});

// 啟動應用程式
window.addEventListener('DOMContentLoaded', bootstrap);
