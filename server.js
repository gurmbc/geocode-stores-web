const express = require('express');
const multer = require('multer');
const { parse } = require('csv-parse/sync');
const { stringify } = require('csv-stringify/sync');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 3000;
const MAX_ROWS = 5000;
const RATE_LIMIT_MS = 250;

// --------------- upload dir ---------------
const uploadDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });

const storage = multer.diskStorage({
  destination: uploadDir,
  filename: (_req, file, cb) => {
    const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
    cb(null, `${Date.now()}-${crypto.randomBytes(4).toString('hex')}-${safeName}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (ext !== '.csv' && ext !== '.txt') {
      cb(new Error('只允许 CSV 文件'));
      return;
    }
    cb(null, true);
  },
});

const publicDir = path.resolve(__dirname, 'public');
app.use(express.static(publicDir));

// Explicit index route for platforms where express.static doesn't auto-serve index.html
app.get('/', (_req, res) => {
  res.sendFile(path.join(publicDir, 'index.html'));
});

// --------------- cleanup old uploads ---------------
setInterval(() => {
  const now = Date.now();
  for (const f of fs.readdirSync(uploadDir)) {
    const fp = path.join(uploadDir, f);
    try {
      if (now - fs.statSync(fp).mtimeMs > 30 * 60_000) fs.unlinkSync(fp);
    } catch { /* ignore */ }
  }
}, 10 * 60_000);

// --------------- helpers ---------------
async function fetchJson(url, timeout = 15_000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function parseCsv(filePath) {
  const raw = fs.readFileSync(filePath, 'utf-8');
  return parse(raw, {
    columns: true,
    skip_empty_lines: true,
    trim: true,
    bom: true,
    relax_column_count: true,
  });
}

const ADDRESS_KEYWORDS = [
  '门店地址', '地址', 'address', '门店', '详细地址', '位置',
  'store address', 'store_address', '店铺地址', 'addr',
];

function detectAddressColumn(columns) {
  for (const kw of ADDRESS_KEYWORDS) {
    const m = columns.find(c => c.toLowerCase().includes(kw.toLowerCase()));
    if (m) return m;
  }
  return null;
}

// --------------- job store ---------------
const jobs = new Map();

// cleanup stale jobs
setInterval(() => {
  const now = Date.now();
  for (const [id, job] of jobs) {
    if (now - job.createdAt > 60 * 60_000) jobs.delete(id);
  }
}, 5 * 60_000);

// --------------- routes ---------------

// Preview CSV
app.post('/api/preview', upload.single('file'), (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: '请上传文件' });

    const records = parseCsv(req.file.path);
    if (records.length === 0) return res.status(400).json({ error: 'CSV 文件为空' });

    const columns = Object.keys(records[0]);
    const sample = records.slice(0, 5);

    res.json({
      columns,
      sample,
      totalRows: records.length,
      detectedColumn: detectAddressColumn(columns),
    });
  } catch (err) {
    res.status(400).json({ error: `CSV 解析失败：${err.message}` });
  }
});

// Start geocoding job
app.post('/api/geocode', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: '请上传文件' });

    const apiKey = (req.body.apiKey || '').trim();
    const addressColumn = (req.body.addressColumn || '').trim();

    if (!apiKey) return res.status(400).json({ error: '请输入高德 API Key' });
    if (!addressColumn) return res.status(400).json({ error: '请选择地址列' });

    const records = parseCsv(req.file.path);
    if (records.length === 0) return res.status(400).json({ error: 'CSV 文件为空' });
    if (records.length > MAX_ROWS) return res.status(400).json({ error: `文件行数超过限制（最大 ${MAX_ROWS} 行）` });
    if (!(addressColumn in records[0])) {
      return res.status(400).json({ error: `CSV 中未找到列 "${addressColumn}"` });
    }

    const jobId = crypto.randomBytes(8).toString('hex');
    const job = {
      id: jobId,
      fileName: req.file.originalname,
      status: 'pending',
      total: records.length,
      current: 0,
      outputCsv: null,
      error: null,
      createdAt: Date.now(),
    };
    jobs.set(jobId, job);

    // process in background
    processJob(job, records, addressColumn, apiKey, req.file.path);

    res.json({ jobId, totalRows: records.length });
  } catch (err) {
    res.status(500).json({ error: `启动任务失败：${err.message}` });
  }
});

async function processJob(job, records, addressColumn, apiKey, filePath) {
  job.status = 'processing';
  const results = [];
  const cache = new Map(); // in-memory dedup

  for (let i = 0; i < records.length; i++) {
    const row = records[i];
    const address = (row[addressColumn] || '').trim();
    let coord = '';

    if (address) {
      // check cache
      if (cache.has(address)) {
        coord = cache.get(address);
      } else {
        try {
          const url = `https://restapi.amap.com/v3/geocode/geo?key=${encodeURIComponent(apiKey)}&address=${encodeURIComponent(address)}&output=json`;
          const data = await fetchJson(url);
          if (data.status === '1' && data.geocodes?.length > 0) {
            coord = data.geocodes[0].location || '';
          }
        } catch {
          coord = ''; // fail silently for individual rows
        }
        cache.set(address, coord);
        if (i < records.length - 1) await sleep(RATE_LIMIT_MS);
      }
    }

    const newRow = { ...row };
    newRow['坐标位置'] = coord;
    results.push(newRow);
    job.current = i + 1;
  }

  // generate CSV
  const columns = [...Object.keys(records[0])];
  if (!columns.includes('坐标位置')) columns.push('坐标位置');

  try {
    job.outputCsv = stringify(results, { header: true, columns });
    job.status = 'completed';
  } catch (err) {
    job.status = 'error';
    job.error = `CSV 生成失败：${err.message}`;
  }

  // cleanup uploaded file
  try { fs.unlinkSync(filePath); } catch { /* ignore */ }

  // auto-remove after 30 min
  setTimeout(() => jobs.delete(job.id), 30 * 60_000);
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

// Poll job status
app.get('/api/geocode/:jobId/status', (req, res) => {
  const job = jobs.get(req.params.jobId);
  if (!job) return res.status(404).json({ error: '任务不存在或已过期' });
  res.json({
    status: job.status,
    current: job.current,
    total: job.total,
    error: job.error,
  });
});

// Download result
app.get('/api/geocode/:jobId/result', (req, res) => {
  const job = jobs.get(req.params.jobId);
  if (!job) return res.status(404).json({ error: '任务不存在或已过期' });
  if (job.status !== 'completed') return res.status(400).json({ error: '任务尚未完成' });

  const baseName = path.basename(job.fileName, path.extname(job.fileName));
  const downloadName = `${baseName}_geocoded.csv`;

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${downloadName}"`);
  // BOM for Excel compatibility
  res.send('﻿' + job.outputCsv);
});

// --------------- start ---------------
app.listen(PORT, () => {
  console.log(`✓ Address Geocoder Web 已启动：http://localhost:${PORT}`);
});
