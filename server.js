import express from 'express';
import cors from 'cors';
import multer from 'multer';
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist/legacy/build/pdf.mjs';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());

// Static hosting
app.use(express.static(__dirname));

// Ensure uploads directory exists
const uploadsDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir);
}

// Multer in-memory storage (used by /api/extract)
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB
  fileFilter: (req, file, cb) => {
    if (file.mimetype === 'application/pdf' || file.originalname.toLowerCase().endsWith('.pdf')) {
      cb(null, true);
    } else {
      cb(new Error('Only PDF files are allowed'));
    }
  }
});

// Multer disk storage (used by /api/upload to save files)
const uploadDisk = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, uploadsDir),
    filename: (req, file, cb) => {
      const timestamp = Date.now();
      const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
      cb(null, `${timestamp}__${safeName}`);
    }
  }),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (file.mimetype === 'application/pdf' || file.originalname.toLowerCase().endsWith('.pdf')) {
      cb(null, true);
    } else {
      cb(new Error('Only PDF files are allowed'));
    }
  }
});

// ---------------------- ROUTES ----------------------

// Extract only (from memory)
app.post('/api/extract', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });

    GlobalWorkerOptions.workerSrc = undefined;

    const loadingTask = getDocument({
      data: req.file.buffer,
      disableWorker: true,
      isEvalSupported: false,
      useSystemFonts: true
    });
    const pdf = await loadingTask.promise;

    let text = '';
    for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
      const page = await pdf.getPage(pageNum);
      const content = await page.getTextContent();
      const strings = content.items.map(item => item.str);
      text += strings.join(' ') + (pageNum < pdf.numPages ? '\n\n' : '');
    }

    res.json({
      filename: req.file.originalname,
      pages: pdf.numPages,
      text: text.trim()
    });
  } catch (err) {
    console.error('Extraction error:', err);
    res.status(500).json({ error: 'Failed to extract PDF', details: String(err.message || err) });
  }
});

// Save only
app.post('/api/upload', uploadDisk.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
    return res.json({ ok: true, filename: req.file.filename, path: `/uploads/${req.file.filename}` });
  } catch (err) {
    console.error('Upload error:', err);
    return res.status(500).json({ error: 'Failed to save file' });
  }
});

// Save + Extract in one step
app.post('/api/upload-and-extract', uploadDisk.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });

    const savedPath = `/uploads/${req.file.filename}`;
    GlobalWorkerOptions.workerSrc = undefined;

    const pdfPath = path.join(uploadsDir, req.file.filename);
    const data = new Uint8Array(fs.readFileSync(pdfPath));
    const loadingTask = getDocument({ data, disableWorker: true });
    const pdf = await loadingTask.promise;

    let text = '';
    for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
      const page = await pdf.getPage(pageNum);
      const content = await page.getTextContent();
      const strings = content.items.map(item => item.str);
      text += strings.join(' ') + (pageNum < pdf.numPages ? '\n\n' : '');
    }

    res.json({
      ok: true,
      filename: req.file.originalname,
      savedPath,
      pages: pdf.numPages,
      text: text.trim()
    });
  } catch (err) {
    console.error('Upload+Extract error:', err);
    res.status(500).json({ error: 'Failed to upload and extract PDF', details: String(err.message || err) });
  }
});

// Health check
app.get('/api/health', (req, res) => {
  res.json({ ok: true });
});

// List uploaded files
app.get('/api/files', (req, res) => {
  try {
    const files = fs.readdirSync(uploadsDir).map(filename => {
      const filePath = path.join(uploadsDir, filename);
      const stats = fs.statSync(filePath);
      return {
        filename,
        originalName: filename.split('__').slice(1).join('__'),
        size: stats.size,
        uploadedAt: stats.birthtime,
        path: `/uploads/${filename}`
      };
    });
    res.json({ files: files.sort((a, b) => b.uploadedAt - a.uploadedAt) });
  } catch (err) {
    res.status(500).json({ error: 'Failed to list files' });
  }
});

// Error handler
app.use((err, req, res, next) => {
  if (err) {
    console.error('Server error:', err);
    const status = err.status || 500;
    return res.status(status).json({ error: err.message || 'Server error' });
  }
  next();
});

// ---------------------- START SERVER ----------------------
app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});
