(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  function el(tag, props = {}, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'class') n.className = v;
      else if (k === 'text') n.textContent = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v);
    }
    for (const c of kids.flat()) if (c != null && c !== false) n.append(c.nodeType ? c : document.createTextNode(c));
    return n;
  }
  const hue = (s) => [...String(s)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7);
  const csv = (v) => v.split(',').map((x) => x.trim()).filter(Boolean);

  /* ---------- API ---------- */
  async function api(method, url, body) {
    const res = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' },
      body: body ? JSON.stringify(body) : undefined
    });
    let data = {};
    try { data = await res.json(); } catch (e) { /* no body */ }
    if (!res.ok) {
      if (res.status === 401 && !['/api/login', '/api/password'].includes(url)) showLogin();
      throw new Error(data.error || 'Request failed (' + res.status + ')');
    }
    return data;
  }

  let toastTimer;
  function toast(msg, type = 'ok') {
    const t = $('#toast');
    t.textContent = msg;
    t.className = 'toast show ' + type;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (t.className = 'toast'), 2800);
  }

  /* Read a picked image, shrink it, return a JPEG data URL (keeps uploads small) */
  function prepareImage(file, max = 1600, quality = 0.85) {
    return new Promise((resolve, reject) => {
      if (!file || !/^image\//.test(file.type)) return reject(new Error('Please choose an image file.'));
      const fr = new FileReader();
      fr.onerror = () => reject(new Error('Could not read the file.'));
      fr.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('This image format is not supported. Use JPG, PNG or WebP.'));
        img.onload = () => {
          const s = Math.min(1, max / Math.max(img.width, img.height));
          const c = document.createElement('canvas');
          c.width = Math.round(img.width * s);
          c.height = Math.round(img.height * s);
          const ctx = c.getContext('2d');
          ctx.fillStyle = '#fff';
          ctx.fillRect(0, 0, c.width, c.height);
          ctx.drawImage(img, 0, 0, c.width, c.height);
          resolve(c.toDataURL('image/jpeg', quality));
        };
        img.src = fr.result;
      };
      fr.readAsDataURL(file);
    });
  }

  /* ---------- Theme ---------- */
  const root = document.documentElement;
  const themeBtn = $('#themeToggle');
  const syncIcon = () => (themeBtn.textContent = root.getAttribute('data-theme') === 'light' ? '🌙' : '☀️');
  syncIcon();
  themeBtn.addEventListener('click', () => {
    const next = root.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
    root.setAttribute('data-theme', next);
    try { localStorage.setItem('theme', next); } catch (e) { /* ignore */ }
    syncIcon();
  });

  /* ---------- Login / logout ---------- */
  function showLogin() { $('#app').hidden = true; $('#login').hidden = false; $('#password').focus(); }
  function showApp() { $('#login').hidden = true; $('#app').hidden = false; }

  $('#loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#loginError');
    err.textContent = '';
    try {
      await api('POST', '/api/login', { password: $('#password').value });
      $('#password').value = '';
      await init();
    } catch (ex) { err.textContent = ex.message; }
  });
  $('#logoutBtn').addEventListener('click', async () => {
    try { await api('POST', '/api/logout'); } catch (e) { /* ignore */ }
    showLogin();
  });

  /* ---------- Tabs ---------- */
  $('#tabs').addEventListener('click', (e) => {
    const b = e.target.closest('.tab-btn');
    if (!b) return;
    $$('.tab-btn').forEach((x) => x.classList.toggle('active', x === b));
    $$('.tab').forEach((t) => (t.hidden = t.id !== 'tab-' + b.dataset.tab));
    if (b.dataset.tab === 'messages') loadMessages();
  });

  /* ---------- Projects ---------- */
  let state = { projects: [], settings: {} };
  let editing = null;       // project being edited, or null for a new one
  let pendingImage = null;  // data URL chosen in the editor

  function thumbNode(p) {
    if (p.image) return el('img', { src: p.image, alt: '' });
    const h = hue(p.title);
    const d = el('div', { class: 'thumb-ph', text: (p.title || '?').charAt(0).toUpperCase() });
    d.style.background = `linear-gradient(135deg, hsl(${h} 80% 52%), hsl(${(h + 60) % 360} 80% 42%))`;
    return d;
  }

  function renderProjects() {
    const list = $('#projectList');
    if (!state.projects.length) {
      list.replaceChildren(el('div', { class: 'card muted', text: 'No projects yet. Click “Add project” to create your first one.' }));
    } else {
      list.replaceChildren(...state.projects.map((p) =>
        el('div', { class: 'card row' },
          el('div', { class: 'thumb' }, thumbNode(p)),
          el('div', {}, el('div', { class: 'meta', text: p.category }), el('h3', { text: p.title }), el('p', { text: p.description })),
          el('div', { class: 'row-actions' },
            el('button', { class: 'btn btn-outline sm', text: 'Edit', onclick: () => openEditor(p) }),
            el('button', { class: 'btn btn-outline sm danger', text: 'Delete', onclick: () => removeProject(p) })
          ))));
    }
    $('#catList').replaceChildren(...[...new Set(state.projects.map((p) => p.category))].map((c) => el('option', { value: c })));
  }

  const dlg = $('#projectDialog');
  function setPreview(url) {
    const box = $('#fPreview');
    box.replaceChildren(url ? el('img', { src: url, alt: 'Preview' }) : 'No image');
  }
  function openEditor(p) {
    editing = p || null;
    pendingImage = null;
    $('#projectDialogTitle').textContent = p ? 'Edit project' : 'Add project';
    $('#fTitle').value = p?.title || '';
    $('#fCategory').value = p?.category || '';
    $('#fTags').value = (p?.tags || []).join(', ');
    $('#fDesc').value = p?.description || '';
    $('#fLink').value = p?.link || '';
    $('#fRepo').value = p?.repo || '';
    $('#fImage').value = '';
    $('#fRemove').checked = false;
    $('#fRemoveWrap').hidden = !p?.image;
    $('#projectError').textContent = '';
    setPreview(p?.image || '');
    dlg.showModal();
  }
  $('#addProject').addEventListener('click', () => openEditor(null));
  $('#projectCancel').addEventListener('click', () => dlg.close());
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });

  $('#fImage').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      pendingImage = await prepareImage(f);
      setPreview(pendingImage);
      $('#fRemove').checked = false;
      $('#projectError').textContent = '';
    } catch (ex) { pendingImage = null; e.target.value = ''; $('#projectError').textContent = ex.message; }
  });
  $('#fRemove').addEventListener('change', (e) => {
    if (e.target.checked) { pendingImage = null; $('#fImage').value = ''; setPreview(''); }
    else setPreview(editing?.image || '');
  });

  $('#projectForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('#projectSave');
    btn.disabled = true;
    $('#projectError').textContent = '';
    const body = {
      title: $('#fTitle').value, category: $('#fCategory').value, tags: csv($('#fTags').value),
      description: $('#fDesc').value, link: $('#fLink').value, repo: $('#fRepo').value,
      image: pendingImage || undefined, removeImage: $('#fRemove').checked || undefined
    };
    try {
      const saved = editing ? await api('PUT', '/api/projects/' + editing.id, body) : await api('POST', '/api/projects', body);
      if (editing) state.projects = state.projects.map((p) => (p.id === saved.id ? saved : p));
      else state.projects.unshift(saved);
      renderProjects();
      dlg.close();
      toast(editing ? 'Project updated' : 'Project added');
    } catch (ex) { $('#projectError').textContent = ex.message; }
    finally { btn.disabled = false; }
  });

  async function removeProject(p) {
    if (!confirm('Delete “' + p.title + '”? This cannot be undone.')) return;
    try {
      await api('DELETE', '/api/projects/' + p.id);
      state.projects = state.projects.filter((x) => x.id !== p.id);
      renderProjects();
      toast('Project deleted');
    } catch (ex) { toast(ex.message, 'bad'); }
  }

  /* ---------- Profile ---------- */
  let avatarPending = null;
  const F = { roles: '#pRoles', tagline: '#pTagline', bio: '#pBio', company: '#pCompany', skills: '#pSkills', email: '#pEmail', phone: '#pPhone', location: '#pLocation', github: '#pGithub', linkedin: '#pLinkedin', facebook: '#pFacebook' };

  function setAvatarPreview(url) {
    $('#avatarPreview').replaceChildren(url ? el('img', { src: url, alt: 'Avatar' }) : 'MI');
  }
  function fillProfile() {
    const s = state.settings;
    for (const [k, sel] of Object.entries(F)) $(sel).value = Array.isArray(s[k]) ? s[k].join(', ') : s[k] || '';
    avatarPending = null;
    $('#avatarFile').value = '';
    $('#avatarRemove').checked = false;
    setAvatarPreview(s.avatar);
  }
  $('#avatarFile').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      avatarPending = await prepareImage(f, 800);
      setAvatarPreview(avatarPending);
      $('#avatarRemove').checked = false;
    } catch (ex) { avatarPending = null; e.target.value = ''; toast(ex.message, 'bad'); }
  });
  $('#avatarRemove').addEventListener('change', (e) => {
    if (e.target.checked) { avatarPending = null; $('#avatarFile').value = ''; setAvatarPreview(''); }
    else setAvatarPreview(state.settings.avatar);
  });
  $('#profileForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = {};
    for (const [k, sel] of Object.entries(F)) body[k] = $(sel).value;
    body.roles = csv(body.roles);
    body.skills = csv(body.skills);
    if (avatarPending) body.avatar = avatarPending;
    else if ($('#avatarRemove').checked) body.removeAvatar = true;
    const btn = e.submitter;
    btn.disabled = true;
    try {
      state.settings = await api('POST', '/api/settings', body);
      fillProfile();
      toast('Profile saved');
    } catch (ex) { toast(ex.message, 'bad'); }
    finally { btn.disabled = false; }
  });

  /* ---------- Messages ---------- */
  async function loadMessages() {
    const list = $('#messageList');
    try {
      const msgs = await api('GET', '/api/messages');
      const badge = $('#msgCount');
      badge.hidden = !msgs.length;
      badge.textContent = msgs.length;
      if (!msgs.length) return list.replaceChildren(el('div', { class: 'card muted', text: 'No messages yet.' }));
      list.replaceChildren(...msgs.map((m) =>
        el('div', { class: 'card msg' },
          el('div', { class: 'msg-head' },
            el('div', {}, el('strong', { text: m.name }), ' · ', el('a', { href: 'mailto:' + m.email, text: m.email })),
            el('span', { class: 'muted', text: new Date(m.date).toLocaleString() })),
          el('p', { text: m.message }),
          el('button', {
            class: 'btn btn-outline sm danger', style: 'margin-top:12px', text: 'Delete',
            onclick: async () => {
              if (!confirm('Delete this message?')) return;
              try { await api('DELETE', '/api/messages/' + m.id); loadMessages(); } catch (ex) { toast(ex.message, 'bad'); }
            }
          }))));
    } catch (ex) { toast(ex.message, 'bad'); }
  }

  /* ---------- Backup / restore ---------- */
  $('#backupBtn').addEventListener('click', async () => {
    try {
      const res = await fetch('/api/backup', { credentials: 'same-origin', headers: { 'X-Requested-With': 'fetch' } });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Backup failed');
      const blob = await res.blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'portfolio-backup-' + new Date().toISOString().slice(0, 10) + '.json';
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      toast('Backup downloaded');
    } catch (ex) { toast(ex.message, 'bad'); }
  });
  $('#restoreBtn').addEventListener('click', async () => {
    const f = $('#restoreFile').files[0];
    if (!f) return toast('Choose a backup file first', 'bad');
    if (!confirm('This replaces ALL current projects, photos and settings with the backup. Continue?')) return;
    try {
      let json;
      try { json = JSON.parse(await f.text()); } catch (e) { throw new Error('This is not a valid backup file'); }
      await api('POST', '/api/restore', json);
      $('#restoreFile').value = '';
      await init();
      toast('Backup restored');
    } catch (ex) { toast(ex.message, 'bad'); }
  });

  /* ---------- Password ---------- */
  $('#pwForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if ($('#pwNext').value !== $('#pwNext2').value) return toast('New passwords do not match', 'bad');
    try {
      await api('POST', '/api/password', { current: $('#pwCurrent').value, next: $('#pwNext').value });
      e.target.reset();
      toast('Password updated');
    } catch (ex) { toast(ex.message, 'bad'); }
  });

  /* ---------- Boot ---------- */
  async function init() {
    state = await api('GET', '/api/data');
    renderProjects();
    fillProfile();
    showApp();
    api('GET', '/api/messages').then((m) => { const b = $('#msgCount'); b.hidden = !m.length; b.textContent = m.length; }).catch(() => {});
  }
  api('GET', '/api/me')
    .then((r) => (r.admin ? init() : showLogin()))
    .catch(() => { showLogin(); $('#loginError').textContent = 'Cannot reach the server. Run "node server.js" first.'; });
})();
