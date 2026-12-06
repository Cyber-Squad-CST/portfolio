'use strict';
/**
 * Cyber Squad CST — portfolio server (zero dependencies, Node 18+).
 * Serves the public site from ./public and a password-protected admin API.
 *
 *   node server.js
 *
 * First run: an admin password is generated and printed in the terminal
 * (or set your own with ADMIN_PASSWORD=...). Only a scrypt hash is stored.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const TRUST_PROXY = process.env.TRUST_PROXY === '1';
const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');
const DATA = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, 'data');
const UPLOADS = path.join(DATA, 'uploads');
const DB_FILE = path.join(DATA, 'db.json');
const ADMIN_FILE = path.join(DATA, 'admin.json');
const MSG_FILE = path.join(DATA, 'messages.json');
fs.mkdirSync(UPLOADS, { recursive: true });

/* ---------------------------- helpers ---------------------------- */
const readJSON = (f, fallback) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return fallback; } };
const writeJSON = (f, d) => { const t = f + '.tmp'; fs.writeFileSync(t, JSON.stringify(d, null, 2)); fs.renameSync(t, f); };
const httpErr = (status, message) => Object.assign(new Error(message), { status });
const str = (v, max) => String(v ?? '').trim().slice(0, max);
const cleanUrl = (v) => {
  v = String(v || '').trim();
  if (!v) return '';
  try { const u = new URL(v); return ['http:', 'https:'].includes(u.protocol) ? u.href.slice(0, 500) : ''; } catch { return ''; }
};
const newId = () => crypto.randomBytes(8).toString('hex');

/* ---------------------------- data ---------------------------- */
const DEFAULT_SETTINGS = {
  avatar: '',
  roles: ['Web Developer', 'Problem Solver', 'Creative Thinker'],
  tagline: "I build fast, modern and secure digital experiences. Let's turn your ideas into something real.",
  bio: 'Write a short introduction about yourself here — who you are, what you do and what you love working on. You can change this text any time from the admin panel.',
  company: 'Cyber Squad CST — write a few lines about your team, your mission and the work you do. You can edit this from the admin panel.',
  skills: ['HTML', 'CSS', 'JavaScript', 'Node.js', 'Git', 'UI Design'],
  email: '', phone: '', location: 'Bangladesh', github: '', linkedin: '', facebook: ''
};

const SEED_PROJECTS = [
  { title: 'Sample Project One', category: 'Web', description: 'This is a sample project. Log in to the admin panel to replace it with your real work and upload photos.', tags: ['HTML', 'CSS', 'JavaScript'] },
  { title: 'Sample Project Two', category: 'Design', description: 'Another placeholder — edit or delete it from the admin panel.', tags: ['UI', 'Branding'] },
  { title: 'Sample Project Three', category: 'App', description: 'Add your own projects with images, links and tags.', tags: ['Node.js'] }
].map((p, i) => ({ id: newId(), image: '', link: '', repo: '', createdAt: new Date(Date.now() - i * 1000).toISOString(), ...p }));

let db = readJSON(DB_FILE, null);
if (!db) { db = { projects: SEED_PROJECTS, settings: DEFAULT_SETTINGS }; writeJSON(DB_FILE, db); }
db.settings = { ...DEFAULT_SETTINGS, ...db.settings };
const saveDb = () => writeJSON(DB_FILE, db);

/* ---------------------------- admin password ---------------------------- */
const hashPw = (pw, salt = crypto.randomBytes(16).toString('hex')) =>
  ({ salt, hash: crypto.scryptSync(pw, salt, 64).toString('hex') });
const checkPw = (pw) => {
  const a = readJSON(ADMIN_FILE, null);
  if (!a) return false;
  const given = crypto.scryptSync(String(pw), a.salt, 64);
  const stored = Buffer.from(a.hash, 'hex');
  return given.length === stored.length && crypto.timingSafeEqual(given, stored);
};
const PW_FROM_ENV = Boolean(process.env.ADMIN_PASSWORD);
if (PW_FROM_ENV && process.env.ADMIN_PASSWORD.length < 10) console.warn('\n  WARNING: ADMIN_PASSWORD is short. Use at least 10 characters on a public site.\n');
if (PW_FROM_ENV || !fs.existsSync(ADMIN_FILE)) {
  const generated = !PW_FROM_ENV;
  const pw = process.env.ADMIN_PASSWORD || crypto.randomBytes(9).toString('base64url');
  writeJSON(ADMIN_FILE, hashPw(pw));
  if (generated) {
    console.log('\n  ┌─────────────────────────────────────────────┐');
    console.log('  │  ADMIN PASSWORD (shown only once, save it): │');
    console.log('  │  ' + pw.padEnd(43) + '│');
    console.log('  └─────────────────────────────────────────────┘');
    console.log('  Change it later from Admin → Settings.\n');
  } else {
    console.log('\n  Admin password taken from ADMIN_PASSWORD.\n');
  }
}

/* ---------------------------- sessions & rate limits ---------------------------- */
const sessions = new Map();
const SESSION_MS = 8 * 3600 * 1000;
const hits = new Map(); // key -> { n, reset }
const limited = (key, max, windowMs) => {
  const now = Date.now();
  let h = hits.get(key);
  if (!h || h.reset < now) h = { n: 0, reset: now + windowMs };
  h.n++;
  hits.set(key, h);
  return h.n > max;
};
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
  for (const [k, v] of sessions) if (v < now) sessions.delete(k);
}, 600000).unref();

const clientIp = (req) =>
  (TRUST_PROXY && String(req.headers['x-forwarded-for'] || '').split(',').pop().trim()) || req.socket.remoteAddress || 'unknown';
const getSid = (req) => { const m = /(?:^|;\s*)sid=([a-f0-9]{64})/.exec(req.headers.cookie || ''); return m ? m[1] : null; };
const isAdmin = (req) => {
  const s = getSid(req);
  if (!s) return false;
  const exp = sessions.get(s);
  if (!exp || exp < Date.now()) { sessions.delete(s); return false; }
  return true;
};
const requireAdmin = (req) => { if (!isAdmin(req)) throw httpErr(401, 'Not logged in'); };

/* ---------------------------- images ---------------------------- */
const IMG_URL_RE = /^\/uploads\/[a-f0-9]{16,}\.(jpg|png|webp)$/;
function saveImage(dataUrl) {
  const m = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  if (!m) throw httpErr(400, 'Invalid image');
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > 6 * 1024 * 1024) throw httpErr(413, 'Image too large (max 6MB)');
  const ok = {
    jpeg: buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff,
    png: buf.slice(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])),
    webp: buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP'
  }[m[1]];
  if (!ok) throw httpErr(400, 'File content does not match image type');
  const name = crypto.randomBytes(12).toString('hex') + '.' + (m[1] === 'jpeg' ? 'jpg' : m[1]);
  fs.writeFileSync(path.join(UPLOADS, name), buf);
  return '/uploads/' + name;
}
const removeImage = (url) => { if (IMG_URL_RE.test(url || '')) fs.unlink(path.join(UPLOADS, path.basename(url)), () => {}); };

/* ---------------------------- validation ---------------------------- */
function cleanProject(b) {
  const title = str(b.title, 120);
  if (!title) throw httpErr(400, 'Title is required');
  const rawTags = Array.isArray(b.tags) ? b.tags : String(b.tags || '').split(',');
  return {
    title,
    description: str(b.description, 2000),
    category: str(b.category, 30) || 'General',
    tags: rawTags.map((t) => str(t, 30)).filter(Boolean).slice(0, 10),
    link: cleanUrl(b.link),
    repo: cleanUrl(b.repo)
  };
}
function cleanSettings(b) {
  const rawSkills = Array.isArray(b.skills) ? b.skills : String(b.skills || '').split(',');
  return {
    roles: (Array.isArray(b.roles) ? b.roles : String(b.roles || '').split(',')).map((t) => str(t, 40)).filter(Boolean).slice(0, 8),
    tagline: str(b.tagline, 300),
    bio: str(b.bio, 2000),
    company: str(b.company, 1500),
    skills: rawSkills.map((t) => str(t, 30)).filter(Boolean).slice(0, 20),
    email: str(b.email, 120), phone: str(b.phone, 40), location: str(b.location, 100),
    github: cleanUrl(b.github), linkedin: cleanUrl(b.linkedin), facebook: cleanUrl(b.facebook)
  };
}

/* ---------------------------- HTTP plumbing ---------------------------- */
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.txt': 'text/plain; charset=utf-8'
};
function baseHeaders(req) {
  const h = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin',
    'Content-Security-Policy':
      "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; " +
      "font-src https://fonts.gstatic.com; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
  };
  if (req.headers['x-forwarded-proto'] === 'https') h['Strict-Transport-Security'] = 'max-age=31536000';
  return h;
}
function send(req, res, status, body, headers = {}) {
  res.writeHead(status, { ...baseHeaders(req), ...headers });
  res.end(body);
}
const sendJson = (req, res, status, obj, headers = {}) =>
  send(req, res, status, JSON.stringify(obj), { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });

function readBody(req, limit = 10 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(httpErr(413, 'Request too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); }
      catch { reject(httpErr(400, 'Invalid JSON')); }
    });
    req.on('error', reject);
  });
}

/* ---------------------------- API ---------------------------- */
async function handleApi(req, res, pathname) {
  const method = req.method;
  // CSRF guard: state-changing calls must carry a custom header (cannot be sent cross-site without CORS)
  if (method !== 'GET' && req.headers['x-requested-with'] !== 'fetch') throw httpErr(403, 'Forbidden');

  if (method === 'GET' && pathname === '/api/data') return sendJson(req, res, 200, db);
  if (method === 'GET' && pathname === '/api/me') return sendJson(req, res, 200, { admin: isAdmin(req) });

  if (method === 'POST' && pathname === '/api/login') {
    const ip = clientIp(req);
    if (limited('login:' + ip, 6, 15 * 60 * 1000)) throw httpErr(429, 'Too many attempts. Try again in 15 minutes.');
    const { password } = await readBody(req, 10_000);
    if (!password || !checkPw(password)) {
      await new Promise((r) => setTimeout(r, 600));
      throw httpErr(401, 'Wrong password');
    }
    const sid = crypto.randomBytes(32).toString('hex');
    sessions.set(sid, Date.now() + SESSION_MS);
    const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
    return sendJson(req, res, 200, { ok: true }, {
      'Set-Cookie': `sid=${sid}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_MS / 1000}${secure}`
    });
  }
  if (method === 'POST' && pathname === '/api/logout') {
    sessions.delete(getSid(req));
    return sendJson(req, res, 200, { ok: true }, { 'Set-Cookie': 'sid=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0' });
  }

  // Public contact form
  if (method === 'POST' && pathname === '/api/contact') {
    if (limited('contact:' + clientIp(req), 5, 3600 * 1000)) throw httpErr(429, 'Too many messages. Please try later.');
    const b = await readBody(req, 50_000);
    const name = str(b.name, 100), email = str(b.email, 150), message = str(b.message, 3000);
    if (name.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || message.length < 10) throw httpErr(400, 'Please fill in all fields correctly');
    const msgs = readJSON(MSG_FILE, []);
    msgs.unshift({ id: newId(), name, email, message, date: new Date().toISOString() });
    writeJSON(MSG_FILE, msgs.slice(0, 500));
    return sendJson(req, res, 201, { ok: true });
  }

  /* ---- everything below needs admin ---- */
  requireAdmin(req);

  if (method === 'POST' && pathname === '/api/projects') {
    const b = await readBody(req);
    const p = { id: newId(), ...cleanProject(b), image: '', createdAt: new Date().toISOString() };
    if (b.image) p.image = saveImage(b.image);
    db.projects.unshift(p);
    saveDb();
    return sendJson(req, res, 201, p);
  }

  let m = /^\/api\/projects\/([a-f0-9]{16})$/.exec(pathname);
  if (m) {
    const idx = db.projects.findIndex((p) => p.id === m[1]);
    if (idx < 0) throw httpErr(404, 'Project not found');
    const cur = db.projects[idx];
    if (method === 'PUT') {
      const b = await readBody(req);
      const next = { ...cur, ...cleanProject(b) };
      if (b.image) { next.image = saveImage(b.image); removeImage(cur.image); }
      else if (b.removeImage) { removeImage(cur.image); next.image = ''; }
      db.projects[idx] = next;
      saveDb();
      return sendJson(req, res, 200, next);
    }
    if (method === 'DELETE') {
      removeImage(cur.image);
      db.projects.splice(idx, 1);
      saveDb();
      return sendJson(req, res, 200, { ok: true });
    }
  }

  if (method === 'POST' && pathname === '/api/settings') {
    const b = await readBody(req);
    db.settings = { ...db.settings, ...cleanSettings(b) };
    if (b.avatar) { removeImage(db.settings.avatar); db.settings.avatar = saveImage(b.avatar); }
    else if (b.removeAvatar) { removeImage(db.settings.avatar); db.settings.avatar = ''; }
    saveDb();
    return sendJson(req, res, 200, db.settings);
  }

  if (method === 'POST' && pathname === '/api/password') {
    if (PW_FROM_ENV) throw httpErr(400, 'The password is set by the ADMIN_PASSWORD setting on your host. Change it there.');
    if (limited('pw:' + clientIp(req), 6, 15 * 60 * 1000)) throw httpErr(429, 'Too many attempts');
    const { current, next } = await readBody(req, 10_000);
    if (!checkPw(current)) throw httpErr(401, 'Current password is wrong');
    if (String(next || '').length < 8) throw httpErr(400, 'New password must be at least 8 characters');
    writeJSON(ADMIN_FILE, hashPw(String(next)));
    return sendJson(req, res, 200, { ok: true });
  }

  if (method === 'GET' && pathname === '/api/backup') {
    const images = {};
    const urls = new Set([db.settings.avatar, ...db.projects.map((p) => p.image)].filter((u) => IMG_URL_RE.test(u || '')));
    for (const u of urls) {
      try {
        const ext = path.extname(u).slice(1);
        images[u] = `data:image/${ext === 'jpg' ? 'jpeg' : ext};base64,` + fs.readFileSync(path.join(UPLOADS, path.basename(u))).toString('base64');
      } catch { /* missing file: skip */ }
    }
    return sendJson(req, res, 200,
      { format: 'cst-portfolio-backup', version: 1, date: new Date().toISOString(), db, messages: readJSON(MSG_FILE, []), images },
      { 'Content-Disposition': 'attachment; filename="portfolio-backup.json"' });
  }

  if (method === 'POST' && pathname === '/api/restore') {
    const b = await readBody(req, 80 * 1024 * 1024);
    if (b.format !== 'cst-portfolio-backup' || !b.db || !Array.isArray(b.db.projects)) throw httpErr(400, 'This is not a valid backup file');
    const images = b.images && typeof b.images === 'object' ? b.images : {};
    const remap = {};
    const importImg = (u) => {
      if (!IMG_URL_RE.test(u || '') || typeof images[u] !== 'string') return '';
      if (!(u in remap)) { try { remap[u] = saveImage(images[u]); } catch { remap[u] = ''; } }
      return remap[u];
    };
    const seen = new Set();
    const projects = b.db.projects.slice(0, 500).map((p) => {
      let id = /^[a-f0-9]{16}$/.test(String(p.id)) && !seen.has(p.id) ? p.id : newId();
      seen.add(id);
      const t = Date.parse(p.createdAt);
      return { id, ...cleanProject(p), image: importImg(p.image), createdAt: new Date(isNaN(t) ? Date.now() : t).toISOString() };
    });
    const inS = b.db.settings || {};
    const settings = { ...DEFAULT_SETTINGS, ...cleanSettings(inS), avatar: importImg(inS.avatar) };
    const messages = (Array.isArray(b.messages) ? b.messages : []).slice(0, 500).map((m) => ({
      id: /^[a-f0-9]{16}$/.test(String(m.id)) ? m.id : newId(),
      name: str(m.name, 100), email: str(m.email, 150), message: str(m.message, 3000),
      date: new Date(isNaN(Date.parse(m.date)) ? Date.now() : Date.parse(m.date)).toISOString()
    }));
    [db.settings.avatar, ...db.projects.map((p) => p.image)].forEach(removeImage);
    db = { projects, settings };
    saveDb();
    writeJSON(MSG_FILE, messages);
    return sendJson(req, res, 200, { ok: true, projects: projects.length });
  }

  if (method === 'GET' && pathname === '/api/messages') return sendJson(req, res, 200, readJSON(MSG_FILE, []));
  m = /^\/api\/messages\/([a-f0-9]{16})$/.exec(pathname);
  if (m && method === 'DELETE') {
    writeJSON(MSG_FILE, readJSON(MSG_FILE, []).filter((x) => x.id !== m[1]));
    return sendJson(req, res, 200, { ok: true });
  }

  throw httpErr(404, 'Not found');
}

/* ---------------------------- static files ---------------------------- */
function serveStatic(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(req, res, 405, 'Method not allowed');
  let decoded;
  try { decoded = decodeURIComponent(pathname); } catch { return send(req, res, 400, 'Bad request'); }
  if (decoded === '/') decoded = '/index.html';
  if (decoded === '/admin') decoded = '/admin.html';
  const extra = decoded === '/admin.html' ? { 'X-Robots-Tag': 'noindex, nofollow' } : {};

  let file;
  if (decoded.startsWith('/uploads/')) {
    const name = decoded.slice('/uploads/'.length);
    if (!IMG_URL_RE.test('/uploads/' + name)) return send(req, res, 404, 'Not found');
    file = path.join(UPLOADS, name);
  } else {
    file = path.normalize(path.join(PUBLIC, decoded));
    if (!file.startsWith(PUBLIC + path.sep)) return send(req, res, 403, 'Forbidden');
    if (path.basename(file).startsWith('.')) return send(req, res, 404, 'Not found');
  }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return send(req, res, 404, 'Not found', { 'Content-Type': 'text/plain; charset=utf-8' });
    const ext = path.extname(file).toLowerCase();
    const immutable = decoded.startsWith('/uploads/');
    res.writeHead(200, {
      ...baseHeaders(req),
      ...extra,
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache'
    });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  });
}

/* ---------------------------- server ---------------------------- */
const server = http.createServer(async (req, res) => {
  try {
    const { pathname } = new URL(req.url, 'http://localhost');
    if (pathname.startsWith('/api/')) return await handleApi(req, res, pathname);
    serveStatic(req, res, pathname);
  } catch (e) {
    const status = e.status || 500;
    if (status === 500) console.error(e);
    if (!res.headersSent) sendJson(req, res, status, { error: status === 500 ? 'Server error' : e.message });
  }
});
server.listen(PORT, HOST, () => {
  console.log(`  Cyber Squad CST portfolio running → http://localhost:${PORT}`);
  console.log(`  Admin panel                        → http://localhost:${PORT}/admin\n`);
});
