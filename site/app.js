(() => {
  const CFG = window.DISPATCH_CONFIG;
  const $ = (s) => document.querySelector(s);
  const esc = (s = '') => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const URG = { Critical: 0, High: 1, Routine: 2 };
  const PAGE = 80;

  const LS_SEEN = 'dispatch.lastVisit', LS_SAVED = 'dispatch.saved';
  const lastVisit = +localStorage.getItem(LS_SEEN) || 0;
  const saved = new Set(JSON.parse(localStorage.getItem(LS_SAVED) || '[]'));
  window.addEventListener('beforeunload', () => localStorage.setItem(LS_SEEN, Date.now()));

  let stories = [], sources = [], queue = 'all', topic = '', selected = null, shown = PAGE, firstLoad = true;

  const fmt = (iso) => new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
  const ago = (iso) => { const m = Math.round((Date.now() - Date.parse(iso)) / 60000); return m < 60 ? `${m}m ago` : m < 1440 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`; };
  const isNew = (s) => Date.parse(s.publishedAt) > lastVisit && lastVisit > 0;

  // Words that identify a story; used to find the same story at other outlets (helps verification).
  const STOP = new Set('the a an and or of to in on at for with by from as is are was were be been has have had it its this that after over into says said say will would could new more than not but about amid what who how why when us uk live video watch update news report reports'.split(' '));
  const words = (t) => new Set(t.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(' ').filter((w) => w.length > 2 && !STOP.has(w)));
  function related(s) {
    const a = words(s.headline);
    if (a.size < 2) return [];
    return stories.filter((o) => o !== s && o.source !== s.source).map((o) => {
      const b = words(o.headline); let n = 0; a.forEach((w) => b.has(w) && n++);
      return [n / Math.min(a.size, b.size || 1), n, o];
    }).filter(([r, n]) => n >= 2 && r >= 0.4).sort((x, y) => y[0] - x[0]).slice(0, 8).map((x) => x[2]);
  }

  async function load() {
    try {
      const bust = `?t=${Date.now()}`;
      const [a, b] = await Promise.all([fetch('data/stories.json' + bust).then((r) => r.json()), fetch('data/sources.json' + bust).then((r) => r.json())]);
      stories = a.stories; sources = b.sources;
      stories.forEach((s) => (s._cov = null));
      $('#updated').textContent = `Updated ${fmt(a.updatedAt)} IST (${ago(a.updatedAt)})`;
      buildMenus();
      render();
      if (firstLoad) { firstLoad = false; const h = location.hash.slice(1); if (h) select(stories.find((s) => s.id === h)); }
    } catch (e) {
      $('#updated').textContent = 'Could not load the feed. Retrying…';
    }
  }

  function coverage(s) { if (s._cov === null) s._cov = related(s).length; return s._cov; }

  function buildMenus() {
    const tc = {}; stories.forEach((s) => (tc[s.topic] = (tc[s.topic] || 0) + 1));
    const topics = Object.keys(tc).sort((x, y) => tc[y] - tc[x]);
    $('#topics').innerHTML = topics.map((t) => `<button class="topic${t === topic ? ' active' : ''}" data-t="${esc(t)}">${esc(t)} <span>${tc[t]}</span></button>`).join('');
    const ft = $('#f-topic'), cur = ft.value;
    ft.innerHTML = '<option value="">All topics</option>' + topics.map((t) => `<option>${esc(t)}</option>`).join(''); ft.value = cur;
    const fs = $('#f-source'), curS = fs.value;
    const names = [...new Set(stories.map((s) => s.source))].sort((x, y) => x.localeCompare(y));
    fs.innerHTML = '<option value="">All sources</option>' + names.map((n) => `<option>${esc(n)}</option>`).join(''); fs.value = curS;
    $('#c-all').textContent = stories.length;
    $('#c-new').textContent = stories.filter(isNew).length;
    $('#c-crit').textContent = stories.filter((s) => s.urgency === 'Critical').length;
    $('#c-saved').textContent = saved.size;
    $('#s-total').textContent = stories.length;
    $('#s-new').textContent = lastVisit ? stories.filter(isNew).length : '–';
    $('#s-crit').textContent = stories.filter((s) => s.urgency === 'Critical').length;
  }

  function filtered() {
    const q = $('#search').value.trim().toLowerCase();
    const t = $('#f-topic').value || topic, src = $('#f-source').value, kind = $('#f-kind').value, win = +$('#f-time').value, urg = $('#f-urg').value;
    let list = stories.filter((s) =>
      (queue !== 'new' || isNew(s)) && (queue !== 'critical' || s.urgency === 'Critical') && (queue !== 'saved' || saved.has(s.id)) &&
      (!t || s.topic === t) && (!src || s.source === src) && (!kind || s.kind === kind) && (!urg || s.urgency === urg) &&
      (!win || Date.now() - Date.parse(s.publishedAt) <= win * 60000) &&
      (!q || (s.headline + ' ' + s.summary + ' ' + s.source).toLowerCase().includes(q)));
    const sort = $('#sort').value;
    if (sort === 'urgent') list.sort((a, b) => URG[a.urgency] - URG[b.urgency] || Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
    if (sort === 'coverage') list = list.slice(0, 400).sort((a, b) => coverage(b) - coverage(a));
    return list;
  }

  function render() {
    const list = filtered();
    $('#listcount').textContent = `${list.length} stories`;
    $('#listtitle').textContent = { all: 'All stories', new: 'New since last visit', critical: 'Critical', saved: 'Saved' }[queue] + (topic ? ` · ${topic}` : '');
    $('#stories').innerHTML = list.slice(0, shown).map((s) => `
      <li class="story${isNew(s) ? ' isnew' : ''}${selected && selected.id === s.id ? ' sel' : ''}" data-id="${s.id}">
        <div class="meta">
          ${s.urgency !== 'Routine' ? `<span class="chip u-${s.urgency}">${s.urgency}</span>` : ''}
          <span class="chip${s.kind === 'telegram' ? ' tg' : ''}">${esc(s.source)}</span>
          <span>${esc(s.topic)}</span><span>·</span><span title="${fmt(s.publishedAt)} IST">${ago(s.publishedAt)}</span>
          ${saved.has(s.id) ? '<span>★</span>' : ''}
        </div>
        <h4>${esc(s.headline)}</h4>
      </li>`).join('') || '<li class="muted">No stories match these filters.</li>';
    $('#more').hidden = list.length <= shown;
  }

  function select(s) {
    if (!s) return;
    selected = s;
    history.replaceState(null, '', '#' + s.id);
    document.querySelectorAll('.story').forEach((el) => el.classList.toggle('sel', el.dataset.id === s.id));
    const rel = related(s);
    $('#detail').innerHTML = `
      <div class="meta">
        <span class="chip u-${s.urgency}">${s.urgency}</span><span class="chip${s.kind === 'telegram' ? ' tg' : ''}">${esc(s.source)}</span>
        <span>${esc(s.topic)}</span><span>· ${fmt(s.publishedAt)} IST</span>
      </div>
      <h2>${esc(s.headline)}</h2>
      ${s.summary ? `<p class="summary">${esc(s.summary)}</p>` : ''}
      ${s.kind === 'telegram' ? '<div class="warn">Telegram channel post. Some of these channels are state or partisan media: attribute the claim and check it against mainstream sources before using it.</div>' : ''}
      <div class="row">
        <a class="ghost" href="${esc(s.url)}" target="_blank" rel="noopener">Open original ↗</a>
        <button class="ghost" id="savebtn">${saved.has(s.id) ? '★ Saved' : '☆ Save'}</button>
      </div>

      <h3>Same story elsewhere (${rel.length})</h3>
      <div class="related">${rel.length ? rel.map((o) => `<a href="${esc(o.url)}" target="_blank" rel="noopener">${esc(o.headline)}<br><small>${esc(o.source)} · ${ago(o.publishedAt)}</small></a>`).join('') : '<p class="muted" style="font-size:13px">No other outlet in the feed has this yet. Single-source: verify before use.</p>'}</div>

      <h3>Create package</h3>
      <div class="pkg">
        <label for="p-type">Video type</label>
        <select id="p-type">
          <option value="breaking">Viral / breaking news short (clip + headline)</option>
          <option value="explainer">Explainer short (9:16, voiceover)</option>
          <option value="longform">Long-form explainer (16:9)</option>
        </select>
        <label>Platforms</label>
        <div class="checks">
          <label><input type="checkbox" value="YouTube" checked> YouTube</label>
          <label><input type="checkbox" value="Instagram" checked> Instagram</label>
          <label><input type="checkbox" value="Facebook" checked> Facebook</label>
          <label><input type="checkbox" value="X" checked> X</label>
        </div>
        <label for="p-notes">Notes for Claude (optional: angle, the clip you have, a quote to use)</label>
        <textarea id="p-notes" placeholder="e.g. I have a 40 s clip of the launch from IRNA. Focus on the US response."></textarea>
        <button class="btn" id="pkgbtn">Create package →</button>
        <p class="hint">Opens a pre-filled request in your private packages repo on GitHub. Press "Create" there and the package arrives as a comment in a few minutes.</p>
      </div>`;
    $('#savebtn').onclick = () => { saved.has(s.id) ? saved.delete(s.id) : saved.add(s.id); localStorage.setItem(LS_SAVED, JSON.stringify([...saved])); buildMenus(); render(); select(s); };
    $('#pkgbtn').onclick = () => createPackage(s, rel);
  }

  function createPackage(s, rel) {
    const type = $('#p-type');
    const platforms = [...document.querySelectorAll('.checks input:checked')].map((i) => i.value);
    const notes = $('#p-notes').value.trim();
    const body = [
      `### Story`, s.headline, ``,
      `### Source`, `${s.source} (${s.kind === 'telegram' ? 'Telegram channel' : 'website'})`, ``,
      `### Link`, s.url, ``,
      `### Published`, `${fmt(s.publishedAt)} IST (${s.publishedAt})`, ``,
      s.summary ? `### Snippet\n${s.summary}\n` : '',
      `### Other outlets with this story`, rel.length ? rel.slice(0, 6).map((o) => `- ${o.source}: ${o.headline} ${o.url}`).join('\n') : '- none in the feed yet', ``,
      `### Video type`, `${type.value}: ${type.options[type.selectedIndex].text}`, ``,
      `### Platforms`, platforms.join(', ') || 'YouTube, Instagram, Facebook, X', ``,
      `### Notes`, notes || '(none)',
    ].join('\n');
    const title = `Package: ${s.headline}`.slice(0, 240);
    let url = `https://github.com/${CFG.packagesRepo}/issues/new?labels=package&title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`;
    if (url.length > 7800) url = url.slice(0, 7800);
    window.open(url, '_blank', 'noopener');
  }

  function showSources() {
    const ok = sources.filter((s) => s.ok).length;
    $('#srclist').innerHTML = `<p class="muted">${ok} of ${sources.length} sources returned stories on the last run.</p>` + sources.map((s) => `
      <div class="srow"><span>${s.ok ? '🟢' : '🔴'}</span><a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.name)}</a><span>${s.count}</span><span class="muted">${esc(s.method || '')}</span>
      ${s.note ? `<span class="note">${esc(s.note)}</span>` : ''}</div>`).join('');
    $('#srcdlg').showModal();
  }

  // ---- events ----
  document.addEventListener('click', (e) => {
    const st = e.target.closest('.story'); if (st) return select(stories.find((s) => s.id === st.dataset.id));
    const q = e.target.closest('.q');
    if (q) { queue = q.dataset.q; document.querySelectorAll('.q').forEach((b) => b.classList.toggle('active', b === q)); shown = PAGE; return render(); }
    const t = e.target.closest('.topic');
    if (t) { topic = topic === t.dataset.t ? '' : t.dataset.t; $('#f-topic').value = ''; buildMenus(); shown = PAGE; return render(); }
  });
  ['#search', '#f-topic', '#f-source', '#f-kind', '#f-time', '#f-urg', '#sort'].forEach((s) => $(s).addEventListener('input', () => { shown = PAGE; if (s === '#f-topic') { topic = ''; buildMenus(); } render(); }));
  $('#clear').onclick = () => { ['#search', '#f-topic', '#f-source', '#f-kind', '#f-time', '#f-urg'].forEach((s) => ($(s).value = '')); $('#sort').value = 'newest'; topic = ''; queue = 'all'; document.querySelectorAll('.q').forEach((b) => b.classList.toggle('active', b.dataset.q === 'all')); buildMenus(); render(); };
  $('#more').onclick = () => { shown += PAGE; render(); };
  $('#srcbtn').onclick = showSources;

  load();
  setInterval(load, CFG.refreshMinutes * 60000);
})();
