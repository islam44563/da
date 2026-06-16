// Global state variables
let currentTab = 'overview';
let activeQrCode = null;
let branchChart = null;
let sseSource = null;

// Pagination state for Transactions log
let currentPage = 1;
const limitPerPage = 10;
let totalPages = 1;

// Simulator attached image state
let simulatorImageBase64 = null;

// Debounce helper for instant filters
let filterTimeout;

// 1. Initialize Application
document.addEventListener('DOMContentLoaded', () => {
  // Fetch initial stats and transactions list
  refreshStats();
  fetchTransactions(1);
  setupLiveStream();
  
  // Initialize branch chart with empty data
  initBranchChart([], []);
});

// 2. Tab switching logic
function switchTab(tabId) {
  // Hide all sections
  document.getElementById('tab-overview').classList.add('hidden');
  document.getElementById('tab-transactions').classList.add('hidden');
  document.getElementById('tab-search').classList.add('hidden');
  document.getElementById('tab-simulator').classList.add('hidden');
  
  // Remove active styling from tab buttons
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.classList.remove('bg-brand-600', 'text-white', 'shadow-lg', 'shadow-brand-600/15');
    btn.classList.add('text-gray-400', 'hover:bg-gray-800/50', 'hover:text-white');
  });

  // Show selected section
  document.getElementById(`tab-${tabId}`).classList.remove('hidden');
  
  // Highlight active button
  const activeBtn = document.getElementById(`btn-${tabId}`);
  activeBtn.classList.remove('text-gray-400', 'hover:bg-gray-800/50', 'hover:text-white');
  activeBtn.classList.add('bg-brand-600', 'text-white', 'shadow-lg', 'shadow-brand-600/15');

  // Update Page Header Title
  const headers = {
    overview: 'لوحة الإحصائيات العامة',
    transactions: 'سجل شحنات جروبات واتساب',
    search: 'البحث السريع عن أرقام الطرود',
    simulator: 'محاكي الرسائل و اختبار OCR'
  };
  document.getElementById('page-title').textContent = headers[tabId];
  currentTab = tabId;

  // Fetch updates when opening specific tabs
  if (tabId === 'transactions') {
    fetchTransactions(1);
  }
}

// 3. Connect to Live Server-Sent Events (SSE)
function setupLiveStream() {
  if (sseSource) {
    sseSource.close();
  }

  sseSource = new EventSource('/api/live');

  sseSource.onmessage = (event) => {
    try {
      const payload = JSON.parse(event.data);
      if (payload.type === 'status') {
        updateBotStatusUI(payload.data);
      } else if (payload.type === 'message') {
        // A new message has been parsed in the backend!
        showNotification(payload.data);
        refreshStats();
        // If on transactions list, refresh current page
        if (currentTab === 'transactions') {
          fetchTransactions(currentPage);
        } else {
          // Prepend to overview recent list
          addMessageToRecentList(payload.data, true);
        }
      }
    } catch (err) {
      console.error('Error processing live SSE event:', err);
    }
  };

  sseSource.onerror = (err) => {
    console.error('SSE Live Stream connection lost. Reconnecting...');
    // Fallback: update status to connecting
    document.getElementById('status-dot').className = 'h-2.5 w-2.5 rounded-full bg-yellow-500 animate-pulse';
    document.getElementById('status-text').textContent = 'إعادة اتصال...';
  };
}

// 4. Update WhatsApp connection status card
function updateBotStatusUI(statusData) {
  const dot = document.getElementById('status-dot');
  const text = document.getElementById('status-text');
  const viewQrBtn = document.getElementById('btn-view-qr');
  
  activeQrCode = statusData.qrCode;

  if (statusData.status === 'connected') {
    dot.className = 'h-2.5 w-2.5 rounded-full bg-emerald-500';
    text.className = 'text-xs font-semibold text-emerald-400';
    text.textContent = 'متصل بالواتساب';
    viewQrBtn.classList.add('hidden');
  } else if (statusData.status === 'qr_ready') {
    dot.className = 'h-2.5 w-2.5 rounded-full bg-yellow-500 animate-pulse';
    text.className = 'text-xs font-semibold text-yellow-500';
    text.textContent = 'بانتظار المسح (QR)';
    viewQrBtn.classList.remove('hidden');
    
    // update modal QR image if open
    const qrImage = document.getElementById('qr-image-tag');
    if (qrImage && activeQrCode) {
      qrImage.src = activeQrCode;
    }
  } else if (statusData.status === 'mock_mode') {
    dot.className = 'h-2.5 w-2.5 rounded-full bg-cyan-500';
    text.className = 'text-xs font-semibold text-cyan-400';
    text.textContent = 'وضع المحاكي النشط';
    viewQrBtn.classList.add('hidden');
  } else {
    dot.className = 'h-2.5 w-2.5 rounded-full bg-rose-500 animate-pulse';
    text.className = 'text-xs font-semibold text-rose-500';
    text.textContent = 'غير متصل';
    viewQrBtn.classList.add('hidden');
  }
}

function showQrModal() {
  if (activeQrCode) {
    document.getElementById('qr-image-tag').src = activeQrCode;
    document.getElementById('qr-modal').classList.remove('hidden');
  } else {
    alert('لم يتم إصدار رمز QR بعد من الخادم. يرجى الانتظار.');
  }
}

function closeQrModal() {
  document.getElementById('qr-modal').classList.add('hidden');
}

// 5. Fetch statistics and draw charts
async function refreshStats() {
  try {
    const response = await fetch('/api/stats');
    const stats = await response.json();

    // Set numbers
    document.getElementById('stat-today-delivered').textContent = stats.today.delivered;
    document.getElementById('stat-today-returned').textContent = stats.today.returned;
    document.getElementById('stat-all-delivered').textContent = stats.allTime.delivered;
    document.getElementById('stat-all-returned').textContent = stats.allTime.returned;
    document.getElementById('stat-all-transactions').textContent = stats.allTime.transactions;

    // Calculate delivery success rate
    const todayTotal = stats.today.delivered + stats.today.returned;
    const rateText = todayTotal > 0 ? `${Math.round((stats.today.delivered / todayTotal) * 100)}%` : '0%';
    document.getElementById('stat-success-rate').textContent = rateText;

    // Update branch chart
    const branches = stats.branches.map(b => b.branch || 'غير محدد');
    const branchShipments = stats.branches.map(b => b.shipments);
    const branchReturns = stats.branches.map(b => b.returns);
    updateBranchChart(branches, branchShipments, branchReturns);

    // Update representative leaderboard
    const repTableBody = document.getElementById('reps-table-body');
    if (stats.representatives.length === 0) {
      repTableBody.innerHTML = `<tr><td colspan="4" class="text-center py-6 text-gray-500">لا يوجد مندوبين مسجلين بعد.</td></tr>`;
    } else {
      repTableBody.innerHTML = stats.representatives.map(rep => `
        <tr class="hover:bg-gray-800/20 transition-colors">
          <td class="px-4 py-3 font-semibold text-white">${rep.representative || 'مجهول'}</td>
          <td class="px-4 py-3 font-mono text-gray-400 text-xs">${rep.phone || '-'}</td>
          <td class="px-4 py-3 text-emerald-400 font-bold">${rep.shipments}</td>
          <td class="px-4 py-3 text-rose-400 font-bold">${rep.returns}</td>
        </tr>
      `).join('');
    }

    // Load filter options (branches & reps dropdown)
    populateFilters(stats.branches, stats.representatives);

  } catch (err) {
    console.error('Failed to refresh statistics:', err);
  }
}

// 6. Chart.js integration
function initBranchChart(labels, shipments, returns) {
  const ctx = document.getElementById('branchChart').getContext('2d');
  
  branchChart = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: labels,
      datasets: [
        {
          label: 'شحنات مسلمة',
          data: shipments,
          backgroundColor: '#10b981', // emerald-500
          borderRadius: 8,
          borderSkipped: false
        },
        {
          label: 'شحنات مرتجعة',
          data: returns,
          backgroundColor: '#f43f5e', // rose-500
          borderRadius: 8,
          borderSkipped: false
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      scales: {
        x: {
          grid: { display: false },
          ticks: { color: '#9ca3af', font: { family: 'Cairo' } }
        },
        y: {
          grid: { color: 'rgba(255, 255, 255, 0.05)' },
          ticks: { color: '#9ca3af', font: { family: 'Outfit' } }
        }
      },
      plugins: {
        legend: {
          labels: { color: '#f3f4f6', font: { family: 'Cairo', size: 12 } }
        }
      }
    }
  });
}

function updateBranchChart(labels, shipments, returns) {
  if (branchChart) {
    branchChart.data.labels = labels;
    branchChart.data.datasets[0].data = shipments;
    branchChart.data.datasets[1].data = returns;
    branchChart.update();
  } else {
    initBranchChart(labels, shipments, returns);
  }
}

// 7. Populate branch & rep select dropdowns dynamically
function populateFilters(branches, reps) {
  const branchSelect = document.getElementById('filter-branch');
  const repSelect = document.getElementById('filter-rep');
  
  const currentBranchVal = branchSelect.value;
  const currentRepVal = repSelect.value;

  branchSelect.innerHTML = '<option value="">جميع الفروع</option>' + branches.map(b => `
    <option value="${b.branch || 'غير محدد'}">${b.branch || 'غير محدد'}</option>
  `).join('');

  repSelect.innerHTML = '<option value="">جميع المندوبين</option>' + reps.map(r => `
    <option value="${r.representative || 'غير معروف'}">${r.representative || 'غير معروف'}</option>
  `).join('');

  // Restore values
  branchSelect.value = currentBranchVal;
  repSelect.value = currentRepVal;
}

// 8. Fetch paginated transactions log
async function fetchTransactions(page = 1) {
  currentPage = page;
  try {
    const searchVal = document.getElementById('filter-search').value;
    const branchVal = document.getElementById('filter-branch').value;
    const repVal = document.getElementById('filter-rep').value;

    let url = `/api/transactions?page=${page}&limit=${limitPerPage}`;
    if (searchVal) url += `&search=${encodeURIComponent(searchVal)}`;
    if (branchVal) url += `&branch=${encodeURIComponent(branchVal)}`;
    if (repVal) url += `&representative=${encodeURIComponent(repVal)}`;

    const response = await fetch(url);
    const result = await response.json();

    const tbody = document.getElementById('logs-table-body');
    const recentBody = document.getElementById('recent-logs-body');

    // Populate full log table
    if (result.data.length === 0) {
      tbody.innerHTML = `<tr><td colspan="8" class="text-center py-8 text-gray-500">لا توجد عمليات تطابق البحث حالياً.</td></tr>`;
    } else {
      tbody.innerHTML = result.data.map(record => renderRowHTML(record)).join('');
    }

    // Populate dashboard recent list (first 5 records)
    if (page === 1) {
      const recentData = result.data.slice(0, 5);
      if (recentData.length === 0) {
        recentBody.innerHTML = `<tr><td colspan="8" class="text-center py-6 text-gray-500">لا يوجد عمليات مؤخراً.</td></tr>`;
      } else {
        recentBody.innerHTML = recentData.map(record => renderRowHTML(record)).join('');
      }
    }

    // Update pagination controls
    totalPages = result.pagination.pages || 1;
    document.getElementById('pagination-info').textContent = `عرض صفحة ${currentPage} من ${totalPages} (إجمالي: ${result.pagination.total})`;
    document.getElementById('pagination-prev').disabled = currentPage <= 1;
    document.getElementById('pagination-next').disabled = currentPage >= totalPages;

  } catch (err) {
    console.error('Failed to fetch transactions list:', err);
  }
}

function renderRowHTML(record) {
  const dateFormatted = formatDate(record.timestamp);
  const typeBadge = record.returned_count > 0 && record.delivered_count === 0 
    ? '<span class="px-2 py-1 rounded-full text-xs font-bold bg-rose-500/10 text-rose-400 border border-rose-500/10">مرتجع</span>'
    : record.delivered_count > 0 && record.returned_count === 0
    ? '<span class="px-2 py-1 rounded-full text-xs font-bold bg-emerald-500/10 text-emerald-400 border border-emerald-500/10">تسليم</span>'
    : '<span class="px-2 py-1 rounded-full text-xs font-bold bg-amber-500/10 text-amber-400 border border-amber-500/10">مشترك</span>';

  return `
    <tr class="hover:bg-gray-800/10 transition-colors border-b border-gray-800/40">
      <td class="px-6 py-4 text-xs font-medium text-gray-300 font-mono">${dateFormatted}</td>
      <td class="px-6 py-4 font-semibold text-white text-xs">${record.group_name || 'جروب شحن'}</td>
      <td class="px-6 py-4 text-white font-medium">${record.representative_name || 'غير معروف'}</td>
      <td class="px-6 py-4 text-brand-400 font-semibold">${record.branch_name || 'غير محدد'}</td>
      <td class="px-6 py-4">${typeBadge}</td>
      <td class="px-6 py-4 text-emerald-400 font-extrabold number-font">${record.delivered_count}</td>
      <td class="px-6 py-4 text-rose-400 font-extrabold number-font">${record.returned_count}</td>
      <td class="px-6 py-4">
        <button onclick="viewDetails(${JSON.stringify(record).replace(/"/g, '&quot;')})" class="px-3 py-1.5 bg-gray-800 hover:bg-gray-700 text-gray-200 transition-colors text-xs font-semibold rounded-lg flex items-center gap-1.5">
          <i class="fa-solid fa-eye text-xs"></i> التفاصيل
        </button>
      </td>
    </tr>
  `;
}

function debounceFilter() {
  clearTimeout(filterTimeout);
  filterTimeout = setTimeout(() => {
    fetchTransactions(1);
  }, 400);
}

function changePage(direction) {
  const newPage = currentPage + direction;
  if (newPage >= 1 && newPage <= totalPages) {
    fetchTransactions(newPage);
  }
}

// Helper to format timestamps to readable Arabic local strings
function formatDate(isoStr) {
  try {
    const d = new Date(isoStr);
    return d.toLocaleDateString('ar-EG', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true
    });
  } catch (err) {
    return isoStr;
  }
}

// 9. View Details Modal
function viewDetails(record) {
  document.getElementById('modal-rep').textContent = record.representative_name || '-';
  document.getElementById('modal-phone').textContent = record.sender_phone || '-';
  document.getElementById('modal-branch').textContent = record.branch_name || '-';
  document.getElementById('modal-group').textContent = record.group_name || '-';
  document.getElementById('modal-date').textContent = formatDate(record.timestamp);
  document.getElementById('modal-raw-text').textContent = record.message_text || '';
  
  // OCR content toggle
  const ocrSec = document.getElementById('modal-ocr-section');
  if (record.raw_ocr_text) {
    ocrSec.classList.remove('hidden');
    document.getElementById('modal-ocr-text').textContent = record.raw_ocr_text;
  } else {
    ocrSec.classList.add('hidden');
  }

  // Tracking lists
  const deliveredList = document.getElementById('modal-delivered-list');
  const deliveredCodes = record.delivered_codes || [];
  document.getElementById('modal-delivered-count').textContent = deliveredCodes.length;
  if (deliveredCodes.length > 0) {
    deliveredList.innerHTML = deliveredCodes.map(code => `
      <div class="flex items-center justify-between text-xs py-1 px-2.5 rounded-lg bg-emerald-500/10 text-emerald-400 font-mono tracking-wider border border-emerald-500/5">
        <span>${code}</span>
        <i class="fa-solid fa-check"></i>
      </div>
    `).join('');
  } else {
    deliveredList.innerHTML = '<span class="text-xs text-gray-500 block text-center py-2">لا يوجد أرقام تتبع</span>';
  }

  const returnedList = document.getElementById('modal-returned-list');
  const returnedCodes = record.returned_codes || [];
  document.getElementById('modal-returned-count').textContent = returnedCodes.length;
  if (returnedCodes.length > 0) {
    returnedList.innerHTML = returnedCodes.map(code => `
      <div class="flex items-center justify-between text-xs py-1 px-2.5 rounded-lg bg-rose-500/10 text-rose-400 font-mono tracking-wider border border-rose-500/5">
        <span>${code}</span>
        <i class="fa-solid fa-rotate-left"></i>
      </div>
    `).join('');
  } else {
    returnedList.innerHTML = '<span class="text-xs text-gray-500 block text-center py-2">لا يوجد أرقام مرتجع</span>';
  }

  document.getElementById('details-modal').classList.remove('hidden');
}

function closeDetailsModal() {
  document.getElementById('details-modal').classList.add('hidden');
}

// 10. Search tracking code
async function performTrackingSearch() {
  const code = document.getElementById('search-code-input').value.trim();
  if (!code) {
    alert('من فضلك اكتب كود تتبع أولاً');
    return;
  }

  document.getElementById('search-result-container').classList.add('hidden');
  document.getElementById('search-error-container').classList.add('hidden');

  try {
    const response = await fetch(`/api/search?code=${encodeURIComponent(code)}`);
    if (response.status === 404) {
      document.getElementById('search-error-container').classList.remove('hidden');
      return;
    }
    const result = await response.json();
    
    if (result.found && result.data) {
      const data = result.data;
      document.getElementById('result-code').textContent = data.tracking_number;
      
      const isReturned = data.type === 'returned';
      const badge = document.getElementById('result-type-badge');
      badge.textContent = isReturned ? 'مرتجع' : 'مسلمة';
      badge.className = isReturned 
        ? 'px-3 py-1 rounded-full text-xs font-bold bg-rose-500/10 text-rose-400 border border-rose-500/10'
        : 'px-3 py-1 rounded-full text-xs font-bold bg-emerald-500/10 text-emerald-400 border border-emerald-500/10';

      document.getElementById('result-rep').textContent = data.representative_name || 'مجهول';
      document.getElementById('result-branch').textContent = data.branch_name || 'غير محدد';
      document.getElementById('result-date').textContent = formatDate(data.timestamp);
      document.getElementById('result-detection').textContent = data.detected_via === 'ocr' ? 'مسح ضوئي OCR للباركود' : 'رسالة نصية';
      document.getElementById('result-raw-message').textContent = data.message_text || '';

      document.getElementById('search-result-container').classList.remove('hidden');
    } else {
      document.getElementById('search-error-container').classList.remove('hidden');
    }
  } catch (err) {
    console.error('Search failed:', err);
    document.getElementById('search-error-container').classList.remove('hidden');
  }
}

// 11. Simulator: Demo labels drawing (Canvas labels)
function generateDemoLabelBase64(code) {
  const canvas = document.createElement('canvas');
  canvas.width = 400;
  canvas.height = 150;
  const ctx = canvas.getContext('2d');
  
  // Background
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  
  // Title/Design
  ctx.fillStyle = '#000000';
  ctx.font = 'bold 16px Courier';
  ctx.fillText('SHIPPING LABELS INC.', 20, 30);
  
  // Barcode lines
  ctx.fillStyle = '#000000';
  for (let i = 20; i < 380; i += 6) {
    const width = Math.random() > 0.45 ? 4 : 2;
    ctx.fillRect(i, 45, width, 55);
  }
  
  // Tracking number text (OCR Target)
  ctx.font = '18px Courier';
  ctx.fillText(code, 60, 125);
  
  return canvas.toDataURL('image/png');
}

function loadDemoLabel(type) {
  const code = type === 1 ? 'DS-YOP-376737661-3118' : 'JE-YKG-338345661-6984';
  const dataUrl = generateDemoLabelBase64(code);
  
  simulatorImageBase64 = dataUrl;
  
  // Preview
  const container = document.getElementById('sim-image-preview-container');
  const preview = document.getElementById('sim-image-preview');
  const status = document.getElementById('sim-image-status');
  
  preview.src = dataUrl;
  status.textContent = `تم إنشاء بوليصة اختبار للرمز: ${code}`;
  container.classList.remove('hidden');
}

function handleSimImageUpload(e) {
  const file = e.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = function(event) {
    simulatorImageBase64 = event.target.result;
    
    // Preview
    const container = document.getElementById('sim-image-preview-container');
    const preview = document.getElementById('sim-image-preview');
    const status = document.getElementById('sim-image-status');
    
    preview.src = simulatorImageBase64;
    status.textContent = 'تم تحميل الصورة الشخصية بنجاح';
    container.classList.remove('hidden');
  };
  reader.readAsDataURL(file);
}

async function submitSimulation(e) {
  e.preventDefault();
  
  const senderName = document.getElementById('sim-rep').value;
  const groupName = document.getElementById('sim-group').value;
  const messageText = document.getElementById('sim-text').value;
  const hasImage = simulatorImageBase64 !== null;

  const submitBtn = document.getElementById('btn-submit-sim');
  submitBtn.disabled = true;
  submitBtn.innerHTML = '<i class="fa-solid fa-spinner animate-spin"></i> جاري إرسال الرسالة ومعالجة OCR...';

  try {
    const response = await fetch('/api/simulate', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        senderName,
        senderPhone: '201014061506',
        groupName,
        messageText,
        hasImage,
        imageFileBase64: simulatorImageBase64
      })
    });

    const result = await response.json();
    submitBtn.disabled = false;
    submitBtn.innerHTML = '<i class="fa-solid fa-paper-plane"></i> إرسال ومعالجة الرسالة فوراً';

    if (result.success) {
      // Clear image preview
      simulatorImageBase64 = null;
      document.getElementById('sim-image-preview-container').classList.add('hidden');
      document.getElementById('sim-image').value = '';
      
      // Success alert and redirect to overview
      alert('تمت معالجة الرسالة بنجاح وإضافة البيانات لقاعدة البيانات!');
      switchTab('overview');
    } else {
      alert(`خطأ: ${result.error}`);
    }
  } catch (err) {
    console.error('Simulation failed:', err);
    submitBtn.disabled = false;
    submitBtn.innerHTML = '<i class="fa-solid fa-paper-plane"></i> إرسال ومعالجة الرسالة فوراً';
    alert('حدث خطأ في الاتصال بالخادم أثناء إرسال المحاكاة.');
  }
}

// 12. Local Client notifications
function showNotification(record) {
  // Simple toast styled notification in top-left or top-right
  const toast = document.createElement('div');
  toast.className = 'fixed bottom-5 left-5 glass-card border border-emerald-500/30 p-4 rounded-xl shadow-xl z-50 flex items-center gap-3 animate-bounce max-w-sm';
  toast.innerHTML = `
    <div class="h-8 w-8 bg-emerald-500/10 text-emerald-400 rounded-lg flex items-center justify-center shrink-0">
      <i class="fa-solid fa-truck-fast"></i>
    </div>
    <div>
      <span class="text-xs text-gray-400 block">رسالة جديدة من: ${record.representative_name}</span>
      <span class="text-xs text-white font-bold">فرع: ${record.branch_name} | مسلمة: ${record.delivered_count}</span>
    </div>
  `;
  document.body.appendChild(toast);
  
  setTimeout(() => {
    toast.remove();
  }, 4000);
}
