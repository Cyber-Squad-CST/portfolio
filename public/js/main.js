(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];

  /* Safe element builder: everything is inserted as text, never as HTML. */
  function el(tag, props = {}, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'class') n.className = v;
      else if (k === 'text') n.textContent = v;
      else if (k === 'dataset') Object.assign(n.dataset, v);
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v);
    }
    for (const c of kids.flat()) if (c != null && c !== false) n.append(c.nodeType ? c : document.createTextNode(c));
    return n;
  }
  const safeUrl = (u) => (/^https?:\/\//i.test(u || '') ? u : '');
  const hue = (s) => [...String(s)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7);

  /* ---------- Theme toggle ---------- */
  const root = document.documentElement;
  const themeBtn = $('#themeToggle');
  const syncIcon = () => { if (themeBtn) themeBtn.textContent = root.getAttribute('data-theme') === 'light' ? '🌙' : '☀️'; };
  syncIcon();
  themeBtn?.addEventListener('click', () => {
    const next = root.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
    root.setAttribute('data-theme', next);
    try { localStorage.setItem('theme', next); } catch (e) { /* ignore */ }
    syncIcon();
  });

  /* ---------- Navbar ---------- */
  const navbar = $('.navbar');
  const onScroll = () => navbar?.classList.toggle('scrolled', window.scrollY > 10);
  onScroll();
  window.addEventListener('scroll', onScroll, { passive: true });
  const current = location.pathname.split('/').pop() || 'index.html';
  $$('#navLinks a').forEach((a) => a.classList.toggle('active', a.getAttribute('href') === current));

  /* ---------- Card spotlight ---------- */
  document.addEventListener('pointermove', (e) => {
    const c = e.target.closest?.('.card');
    if (!c) return;
    const r = c.getBoundingClientRect();
    c.style.setProperty('--mx', e.clientX - r.left + 'px');
    c.style.setProperty('--my', e.clientY - r.top + 'px');
  });

  /* ---------- Reveal on scroll ---------- */
  const io = 'IntersectionObserver' in window
    ? new IntersectionObserver((entries) => entries.forEach((e) => {
        if (e.isIntersecting) { e.target.classList.add('visible'); io.unobserve(e.target); }
      }), { threshold: 0.12 })
    : null;
  const observeReveals = () => $$('.reveal:not(.visible)').forEach((n) => (io ? io.observe(n) : n.classList.add('visible')));

  /* ---------- Shared builders ---------- */
  function thumb(p) {
    if (p.image) return el('img', { src: p.image, alt: p.title, loading: 'lazy' });
    const h = hue(p.title);
    const d = el('div', { class: 'thumb-ph', text: (p.title || '?').trim().charAt(0).toUpperCase() });
    d.style.background = `linear-gradient(135deg, hsl(${h} 80% 52%), hsl(${(h + 60) % 360} 80% 42%))`;
    return d;
  }

  let dlg;
  function openProject(p) {
    if (!dlg) {
      dlg = el('dialog', { class: 'modal' });
      document.body.append(dlg);
      dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
    }
    const link = safeUrl(p.link), repo = safeUrl(p.repo);
    dlg.replaceChildren(
      el('button', { class: 'modal-close', 'aria-label': 'Close', text: '✕', onclick: () => dlg.close() }),
      el('div', { class: 'modal-media' }, thumb(p)),
      el('div', { class: 'modal-body' },
        el('span', { class: 'badge static', text: p.category }),
        el('h2', { text: p.title }),
        el('p', { text: p.description }),
        (p.tags || []).length ? el('div', { class: 'tags' }, p.tags.map((t) => el('span', { text: t }))) : null,
        (link || repo) ? el('div', { class: 'project-links' },
          link ? el('a', { class: 'btn btn-primary', href: link, target: '_blank', rel: 'noopener noreferrer', text: 'Live Demo ↗' }) : null,
          repo ? el('a', { class: 'btn btn-outline', href: repo, target: '_blank', rel: 'noopener noreferrer', text: 'Source ↗' }) : null
        ) : null
      )
    );
    dlg.showModal();
  }

  function projectCard(p) {
    const card = el('article', { class: 'card project reveal', dataset: { category: p.category }, tabindex: '0', role: 'button', 'aria-label': 'Open ' + p.title },
      el('div', { class: 'project-thumb' }, thumb(p), el('span', { class: 'badge', text: p.category })),
      el('div', { class: 'project-body' },
        el('h3', { text: p.title }),
        el('p', { text: p.description }),
        (p.tags || []).length ? el('div', { class: 'tags' }, p.tags.slice(0, 4).map((t) => el('span', { text: t }))) : null
      )
    );
    const open = () => openProject(p);
    card.addEventListener('click', open);
    card.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
    return card;
  }

  function avatarNode(s) {
    return s.avatar ? el('img', { src: s.avatar, alt: 'MD Imran Hossain' }) : 'MI';
  }

  /* ---------- Page renderers ---------- */
  function renderFooter(s) {
    const box = $('#footerSocials');
    if (!box) return;
    const items = [['GitHub', s.github], ['LinkedIn', s.linkedin], ['Facebook', s.facebook]];
    box.replaceChildren(...items.filter(([, u]) => safeUrl(u)).map(([n, u]) =>
      el('a', { href: u, target: '_blank', rel: 'noopener noreferrer', text: n })));
    if (s.email) box.append(el('a', { href: 'mailto:' + s.email, text: 'Email' }));
  }

  function typing(roles) {
    const t = $('#typing');
    if (!t) return;
    const words = roles?.length ? roles : ['Developer'];
    let w = 0, c = 0, del = false;
    const tick = () => {
      const word = words[w];
      t.textContent = word.slice(0, c);
      if (!del && c === word.length) { del = true; return setTimeout(tick, 1500); }
      if (del && c === 0) { del = false; w = (w + 1) % words.length; }
      c += del ? -1 : 1;
      setTimeout(tick, del ? 45 : 95);
    };
    tick();
  }

  function counters() {
    $$('[data-count]').forEach((n) => {
      const target = +n.dataset.count;
      const run = () => {
        let v = 0;
        const step = Math.max(1, Math.ceil(target / 30));
        const t = setInterval(() => { v = Math.min(target, v + step); n.textContent = v; if (v >= target) clearInterval(t); }, 40);
      };
      if (!io) return (n.textContent = target);
      const o = new IntersectionObserver(([e]) => { if (e.isIntersecting) { run(); o.disconnect(); } });
      o.observe(n);
    });
  }

  const pages = {
    home(d) {
      const s = d.settings;
      $('#heroAvatar').replaceChildren(avatarNode(s));
      $('#heroLead').textContent = s.tagline;
      typing(s.roles);
      const cats = new Set(d.projects.map((p) => p.category));
      $('#statProjects').dataset.count = d.projects.length;
      $('#statCats').dataset.count = cats.size;
      $('#statSkills').dataset.count = s.skills.length;
      counters();
      const feat = $('#featured');
      feat.replaceChildren(...(d.projects.length ? d.projects.slice(0, 3).map(projectCard) : [el('p', { class: 'empty', text: 'Projects will appear here soon.' })]));
      $('#skillChips').replaceChildren(...s.skills.map((k) => el('span', { class: 'chip', text: k })));
    },
    about(d) {
      const s = d.settings;
      $('#aboutAvatar').replaceChildren(avatarNode(s));
      $('#aboutBio').textContent = s.bio;
      $('#aboutCompany').textContent = s.company;
      $('#aboutSkills').replaceChildren(...s.skills.map((k) => el('span', { class: 'chip', text: k })));
      const facts = $('#facts');
      const rows = [['Location', s.location], ['Email', s.email], ['Phone', s.phone]].filter(([, v]) => v);
      facts.replaceChildren(...rows.map(([k, v]) => el('li', {}, el('b', { text: k }), el('span', { text: v }))));
    },
    projects(d) {
      const grid = $('#projectGrid');
      const cats = [...new Set(d.projects.map((p) => p.category))];
      const bar = $('#filters');
      bar.replaceChildren(...['All', ...cats].map((c, i) =>
        el('button', { class: 'filter-btn' + (i === 0 ? ' active' : ''), dataset: { filter: c }, text: c })));
      grid.replaceChildren(...(d.projects.length ? d.projects.map(projectCard) : [el('p', { class: 'empty', text: 'No projects yet — check back soon.' })]));
      bar.addEventListener('click', (e) => {
        const b = e.target.closest('.filter-btn');
        if (!b) return;
        $$('.filter-btn', bar).forEach((x) => x.classList.toggle('active', x === b));
        $$('.project', grid).forEach((p) => p.classList.toggle('hide', b.dataset.filter !== 'All' && p.dataset.category !== b.dataset.filter));
      });
    },
    contact(d) {
      const s = d.settings;
      const rows = [['✉️', 'Email', s.email, s.email && 'mailto:' + s.email], ['📞', 'Phone', s.phone, s.phone && 'tel:' + s.phone.replace(/[^+\d]/g, '')], ['📍', 'Location', s.location, '']].filter((r) => r[2]);
      $('#contactInfo').replaceChildren(...rows.map(([ic, label, val, href]) =>
        el('li', {}, el('span', { class: 'icon-btn', text: ic }),
          el('div', {}, el('strong', { text: label }), el('br'), href ? el('a', { href, text: val }) : val))));
      initForm();
    }
  };

  function initForm() {
    const form = $('#contactForm');
    if (!form) return;
    const status = $('#formStatus');
    const rules = {
      name: (v) => (v.trim().length >= 2 ? '' : 'Please enter your name.'),
      email: (v) => (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? '' : 'Please enter a valid email.'),
      message: (v) => (v.trim().length >= 10 ? '' : 'Message must be at least 10 characters.')
    };
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      status.className = 'form-status';
      status.textContent = '';
      let valid = true;
      for (const k of Object.keys(rules)) {
        const input = form.elements[k];
        const msg = rules[k](input.value);
        input.closest('.field').querySelector('.error').textContent = msg;
        if (msg) valid = false;
      }
      if (!valid) return;
      const btn = form.querySelector('button[type=submit]');
      btn.disabled = true;
      try {
        const res = await fetch('/api/contact', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' },
          body: JSON.stringify({ name: form.name.value, email: form.email.value, message: form.message.value })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Could not send. Please try again.');
        status.textContent = '✅ Thanks! Your message has been sent.';
        status.classList.add('ok');
        form.reset();
      } catch (err) {
        status.textContent = err.message;
        status.classList.add('bad');
      } finally { btn.disabled = false; }
    });
  }

  /* ---------- Boot ---------- */
  const year = $('#year');
  if (year) year.textContent = new Date().getFullYear();

  const page = document.body.dataset.page;
  fetch('/api/data')
    .then((r) => { if (!r.ok) throw new Error(); return r.json(); })
    .then((d) => { renderFooter(d.settings); pages[page]?.(d); })
    .catch(() => {
      const n = el('div', { class: 'notice', text: 'Could not load site data. Start the server with "node server.js" and open http://localhost:3000' });
      $('main')?.prepend(n);
    })
    .finally(observeReveals);
  observeReveals();
})();
