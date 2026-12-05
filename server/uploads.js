// Secure file upload configuration (multer) — whitelisted types, size limits,
// randomised filenames (no client-controlled paths), stored under /uploads.
import multer from 'multer';
import path from 'node:path';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { UPLOAD_DIR } from './db.js';

const PHOTO_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif']);
const DOC_EXT = new Set(['.pdf', '.csv', '.txt', '.doc', '.docx', '.xls', '.xlsx', '.dwg', '.dxf', '.zip', '.ppt', '.pptx']);
const MODEL_EXT = new Set(['.glb', '.gltf']);

const storage = multer.diskStorage({
  destination(req, file, cb) {
    const kind = req.uploadKind || 'misc';
    const dir = path.join(UPLOAD_DIR, kind);
    fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename(req, file, cb) {
    const ext = path.extname(file.originalname || '').toLowerCase();
    cb(null, `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ext}`);
  },
});

function makeFilter(allowedExts, kindLabel) {
  return (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (!allowedExts.has(ext)) {
      return cb(new Error(`Unsupported ${kindLabel} file type "${ext || 'unknown'}". Allowed: ${[...allowedExts].join(', ')}.`));
    }
    cb(null, true);
  };
}

export const photoUpload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024, files: 12 },
  fileFilter: makeFilter(PHOTO_EXT, 'image'),
});

export const docUpload = multer({
  storage,
  limits: { fileSize: 25 * 1024 * 1024, files: 8 },
  fileFilter: makeFilter(DOC_EXT, 'document'),
});

export const modelUpload = multer({
  storage,
  limits: { fileSize: 60 * 1024 * 1024, files: 1 },
  fileFilter: makeFilter(MODEL_EXT, '3D model'),
});

/** Wrap multer to convert its errors into clean 400 JSON responses. */
export function uploadMW(mux) {
  return (req, res, next) => {
    mux(req, res, (err) => {
      if (err) return res.status(400).json({ error: err.message || 'Upload failed.' });
      next();
    });
  };
}

export function publicPath(absPath) {
  const rel = path.relative(UPLOAD_DIR, absPath).split(path.sep).join('/');
  return `/uploads/${rel}`;
}
