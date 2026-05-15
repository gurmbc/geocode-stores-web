/* ===== State ===== */
const state = {
  jobId: null,
  pollingTimer: null,
};

/* ===== DOM refs ===== */
const $ = (s) => document.querySelector(s);
const apiKeyInput = $('#apiKey');
const toggleKeyBtn = $('#toggleKeyBtn');
const fileInput = $('#fileInput');
const uploadZone = $('#uploadZone');
const fileInfo = $('#fileInfo');
const fileName = $('#fileName');
const fileSize = $('#fileSize');
const removeFileBtn = $('#removeFileBtn');
const configSection = $('#configSection');
const columnSelect = $('#columnSelect');
const rowCount = $('#rowCount');
const previewTable = $('#previewTable');
const startBtn = $('#startBtn');
const progressSection = $('#progressSection');
const progressFill = $('#progressFill');
const progressText = $('#progressText');
const logArea = $('#logArea');
const completeSection = $('#completeSection');
const resultSummary = $('#resultSummary');
const resultLog = $('#resultLog');
const downloadBtn = $('#downloadBtn');
const resetBtn = $('#resetBtn');
const toast = $('#toast');

/* ===== Toggle API Key visibility ===== */
toggleKeyBtn.addEventListener('click', () => {
  if (apiKeyInput.type === 'password') {
    apiKeyInput.type = 'text';
    toggleKeyBtn.textContent = '🙈';
  } else {
    apiKeyInput.type = 'password';
    toggleKeyBtn.textContent = '👁';
  }
});
apiKeyInput.type = 'password';

/* ===== File upload ===== */
let currentFile = null;
let csvMeta = null;

uploadZone.addEventListener('click', () => fileInput.click());

uploadZone.addEventListener('dragover', (e) => {
  e.preventDefault();
  uploadZone.classList.add('drag-over');
});
uploadZone.addEventListener('dragleave', () => {
  uploadZone.classList.remove('drag-over');
});
uploadZone.addEventListener('drop', (e) => {
  e.preventDefault();
  uploadZone.classList.remove('drag-over');
  const f = e.dataTransfer.files[0];
  if (f) handleFile(f);
});

fileInput.addEventListener('change', () => {
  if (fileInput.files[0]) handleFile(fileInput.files[0]);
});

removeFileBtn.addEventListener('click', () => {
  resetFileUpload();
});

function handleFile(file) {
  if (!file.name.match(/\.(csv|txt)$/i)) {
    showToast('只支持 CSV 文件（.csv 或 .txt）');
    return;
  }
  if (file.size > 10 * 1024 * 1024) {
    showToast('文件大小不能超过 10MB');
    return;
  }
  currentFile = file;
  fileName.textContent = file.name;
  fileSize.textContent = formatSize(file.size);
  fileInfo.classList.remove('hidden');
  uploadZone.style.display = 'none';
  previewCSV(file);
}

function resetFileUpload() {
  currentFile = null;
  csvMeta = null;
  fileInput.value = '';
  fileInfo.classList.add('hidden');
  uploadZone.style.display = '';
  configSection.style.display = 'none';
  progressSection.style.display = 'none';
  completeSection.style.display = 'none';
}

/* ===== Preview CSV ===== */
async function previewCSV(file) {
  const form = new FormData();
  form.append('file', file);

  try {
    const res = await fetch('/api/preview', { method: 'POST', body: form });
    const data = await res.json();

    if (!res.ok) {
      showToast(data.error || '预览失败');
      resetFileUpload();
      return;
    }

    csvMeta = data;
    renderPreview(data);
    configSection.style.display = '';
  } catch (err) {
    showToast('网络错误：' + err.message);
    resetFileUpload();
  }
}

function renderPreview(data) {
  // Populate column select
  columnSelect.innerHTML = '';
  const placeholder = document.createElement('option');
  placeholder.value = '';
  placeholder.textContent = '— 请选择地址列 —';
  placeholder.disabled = true;
  placeholder.selected = true;
  columnSelect.appendChild(placeholder);

  let detectedIdx = -1;
  data.columns.forEach((col, i) => {
    const opt = document.createElement('option');
    opt.value = col;
    opt.textContent = col;
    columnSelect.appendChild(opt);
    if (col === data.detectedColumn) detectedIdx = i;
  });

  if (data.detectedColumn) {
    columnSelect.value = data.detectedColumn;
    startBtn.disabled = false;
  }

  columnSelect.addEventListener('change', () => {
    startBtn.disabled = !columnSelect.value;
  });

  // Row count
  rowCount.textContent = `共 ${data.totalRows} 行`;

  // Preview table
  const thead = previewTable.querySelector('thead');
  const tbody = previewTable.querySelector('tbody');
  thead.innerHTML = '';
  tbody.innerHTML = '';

  const headerRow = document.createElement('tr');
  data.columns.forEach(col => {
    const th = document.createElement('th');
    th.textContent = col;
    headerRow.appendChild(th);
  });
  thead.appendChild(headerRow);

  data.sample.forEach(row => {
    const tr = document.createElement('tr');
    data.columns.forEach(col => {
      const td = document.createElement('td');
      td.textContent = row[col] || '';
      td.title = row[col] || '';
      tr.appendChild(td);
    });
    tbody.appendChild(tr);
  });
}

/* ===== Start geocoding ===== */
startBtn.addEventListener('click', async () => {
  const apiKey = apiKeyInput.value.trim();
  if (!apiKey) {
    showToast('请输入高德 API Key');
    apiKeyInput.focus();
    return;
  }

  const addressColumn = columnSelect.value;
  if (!addressColumn) {
    showToast('请选择地址列');
    return;
  }

  if (!currentFile) {
    showToast('请上传 CSV 文件');
    return;
  }

  // Switch to progress view
  configSection.style.display = 'none';
  progressSection.style.display = '';
  completeSection.style.display = 'none';
  logArea.innerHTML = '';
  progressFill.style.width = '0%';
  progressText.textContent = '正在提交任务...';

  const form = new FormData();
  form.append('file', currentFile);
  form.append('apiKey', apiKey);
  form.append('addressColumn', addressColumn);

  addLog('提交任务...', '');

  try {
    const res = await fetch('/api/geocode', { method: 'POST', body: form });
    const data = await res.json();

    if (!res.ok) {
      showToast(data.error || '启动任务失败');
      progressSection.style.display = 'none';
      configSection.style.display = '';
      return;
    }

    state.jobId = data.jobId;
    addLog(`任务已创建，共 ${data.totalRows} 条地址`, '');

    // Start polling
    state.pollingTimer = setInterval(() => pollStatus(data.jobId), 500);
  } catch (err) {
    showToast('网络错误：' + err.message);
    progressSection.style.display = 'none';
    configSection.style.display = '';
  }
});

/* ===== Poll status ===== */
async function pollStatus(jobId) {
  try {
    const res = await fetch(`/api/geocode/${jobId}/status`);
    const data = await res.json();

    if (!res.ok) {
      clearInterval(state.pollingTimer);
      showToast(data.error || '查询状态失败');
      progressSection.style.display = 'none';
      configSection.style.display = '';
      return;
    }

    const pct = data.total > 0 ? Math.round((data.current / data.total) * 100) : 0;
    progressFill.style.width = pct + '%';
    progressText.textContent = `已处理 ${data.current} / ${data.total} 条（${pct}%）`;

    // Update log periodically
    if (data.current > 0 && data.current % 10 === 0) {
      addLog(`已处理 ${data.current} / ${data.total} 条`, '');
    }

    if (data.status === 'completed') {
      clearInterval(state.pollingTimer);
      onComplete(data.total);
    } else if (data.status === 'error') {
      clearInterval(state.pollingTimer);
      showToast(data.error || '处理失败');
      progressSection.style.display = 'none';
      configSection.style.display = '';
    }
  } catch (err) {
    // Ignore transient polling errors
  }
}

/* ===== Complete ===== */
function onComplete(total) {
  progressFill.style.width = '100%';
  progressText.textContent = `处理完成！共 ${total} 条地址`;

  progressSection.style.display = 'none';
  completeSection.style.display = '';

  resultSummary.innerHTML = `
    <div class="success-icon">✅</div>
    <div class="count">${total}</div>
    <div class="label">条地址已转换完成</div>
  `;

  addLog('全部处理完成！', 'success');
}

/* ===== Download ===== */
downloadBtn.addEventListener('click', () => {
  if (!state.jobId) return;
  const url = `/api/geocode/${state.jobId}/result`;
  // Use fetch + blob to trigger download
  fetch(url)
    .then(res => {
      if (!res.ok) throw new Error('下载失败');
      const disposition = res.headers.get('Content-Disposition') || '';
      const match = disposition.match(/filename="?(.+?)"?$/);
      const filename = match ? match[1] : 'geocoded_result.csv';
      return res.blob().then(blob => ({ blob, filename }));
    })
    .then(({ blob, filename }) => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(a.href);
    })
    .catch(err => showToast(err.message));
});

/* ===== Reset ===== */
resetBtn.addEventListener('click', () => {
  resetAll();
});

/* ===== Helpers ===== */
function formatSize(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}

function showToast(msg) {
  toast.textContent = msg;
  toast.classList.remove('hidden');
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => toast.classList.add('hidden'), 4000);
}

function addLog(msg, cls) {
  const entry = document.createElement('div');
  entry.className = 'log-entry' + (cls ? ' ' + cls : '');
  const now = new Date();
  const ts = now.toLocaleTimeString('zh-CN', { hour12: false });
  entry.textContent = `[${ts}] ${msg}`;
  logArea.appendChild(entry);
  logArea.scrollTop = logArea.scrollHeight;

  // Also add to result details if visible
  if (completeSection.style.display !== 'none') {
    const entry2 = document.createElement('div');
    entry2.className = 'log-entry' + (cls ? ' ' + cls : '');
    entry2.textContent = `[${ts}] ${msg}`;
    resultLog.appendChild(entry2);
  }
}

function resetAll() {
  if (state.pollingTimer) {
    clearInterval(state.pollingTimer);
    state.pollingTimer = null;
  }
  state.jobId = null;
  csvMeta = null;

  completeSection.style.display = 'none';
  progressSection.style.display = 'none';
  configSection.style.display = 'none';
  fileInfo.classList.add('hidden');
  uploadZone.style.display = '';
  fileInput.value = '';
  currentFile = null;
  logArea.innerHTML = '';
  resultLog.innerHTML = '';
  progressFill.style.width = '0%';
}

/* ===== Keyboard shortcut ===== */
apiKeyInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !startBtn.disabled) startBtn.click();
});
