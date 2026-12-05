// 🎞️ Video library: watch the finished video of the latest run and every previous project.
// Data: GET /api/projects (list) · GET /api/projects/:slug (details) · /api/media/<slug>/<file> (video, sheets).
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dur = (s) => { if (s == null) return ''; const t = Math.round(s); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; };
const when = (ms) => new Date(ms).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const media = (slug, file, v) => `/api/media/${encodeURIComponent(slug)}/${file.split('/').map(encodeURIComponent).join('/')}${v ? `?v=${Math.round(v)}` : ''}`;
const scoreClass = (p) => (p.qaScore == null ? 'none' : p.belowBar || p.qaScore < 8 ? 'low' : 'ok');

export class VideoLibrary {
  constructor(root, { toast } = {}) {
    this.toast = toast || (() => {});
    this.projects = [];
    this.current = null;
    this.el = document.createElement('section');
    this.el.className = 'library panel hidden';
    this.el.setAttribute('role', 'dialog');
    this.el.setAttribute('aria-label', 'Video library');
    this.el.innerHTML = `
      <div class="lib-head">
        <b>🎞️ Videos</b><span class="muted" id="libCount"></span>
        <button class="ghost" id="libRefresh" title="Refresh">↻</button>
        <button class="ghost" id="libClose" aria-label="Close">✕</button>
      </div>
      <div class="lib-body">
        <ol class="lib-list" id="libList"></ol>
        <div class="lib-detail" id="libDetail"></div>
      </div>`;
    root.appendChild(this.el);
    this.$ = (id) => this.el.querySelector('#' + id);
    this.$('libClose').addEventListener('click', () => this.close());
    this.$('libRefresh').addEventListener('click', () => this.refresh(this.current));
    this.$('libList').addEventListener('click', (e) => { const li = e.target.closest('[data-slug]'); if (li) this.show(li.dataset.slug); });
    addEventListener('keydown', (e) => { if (e.key === 'Escape' && this.isOpen) this.close(); });
  }

  get isOpen() { return !this.el.classList.contains('hidden'); }

  async open(slug) {
    this.el.classList.remove('hidden');
    await this.refresh(slug);
  }

  close() {
    this.el.querySelector('video')?.pause();
    this.el.classList.add('hidden');
  }

  /** Re-read the project list; keep (or select) `slug`, else the newest project with a video. */
  async refresh(slug) {
    try {
      const r = await fetch('/api/projects');
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      this.projects = await r.json();
    } catch {
      this.projects = [];
      this.$('libList').innerHTML = '';
      this.$('libCount').textContent = '';
      this.$('libDetail').innerHTML = `<div class="lib-empty">Can't reach the office server.<br>Start it with <code>npm run server</code> (or <code>npm run dev</code>) to browse your videos.</div>`;
      return;
    }
    this.$('libCount').textContent = `${this.projects.length} project${this.projects.length === 1 ? '' : 's'}`;
    this.renderList();
    const pick = this.projects.find((p) => p.slug === slug) || this.projects.find((p) => p.video) || this.projects[0];
    if (pick) await this.show(pick.slug);
    else this.$('libDetail').innerHTML = `<div class="lib-empty">No projects yet.<br>Run the pipeline, or try <code>npm run sample</code> for a free demo render.</div>`;
  }

  renderList() {
    this.$('libList').innerHTML = this.projects.map((p) => `
      <li data-slug="${esc(p.slug)}" class="${p.slug === this.current ? 'sel' : ''}">
        <div class="lib-title">${p.video ? '▶' : '📝'} ${esc(p.title)}</div>
        <div class="lib-meta">
          <span>${esc(when(p.updated))}</span>
          ${p.duration != null ? `<span>${dur(p.duration)}</span>` : ''}
          ${p.format ? `<span>${p.format === 'short' ? 'Short' : 'Long'}</span>` : ''}
          <span class="score ${scoreClass(p)}" title="${p.qaAuto ? 'automatic QA score (no qa_report.md)' : 'QA score'}">${p.qaScore != null ? `QA ${p.qaScore}/10${p.qaAuto ? '*' : ''}` : 'no QA'}</span>
        </div>
      </li>`).join('');
  }

  async show(slug) {
    this.current = slug;
    this.renderList();
    const d = this.$('libDetail');
    let p;
    try {
      const r = await fetch(`/api/projects/${encodeURIComponent(slug)}`);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      p = await r.json();
    } catch (e) { d.innerHTML = `<div class="lib-empty">Couldn't load ${esc(slug)}: ${esc(e.message)}</div>`; return; }
    if (this.current !== slug) return; // a newer click won
    const vertical = p.height && p.width ? p.height > p.width : p.format === 'short';
    const notes = [];
    if (p.audio === 'placeholder') notes.push('Audio is a placeholder tone — no text-to-speech was available when it rendered.');
    if (p.belowBar) notes.push(`Below the QA bar (${p.qaScore}/10) — review before publishing.`);
    d.innerHTML = `
      <div class="lib-player ${vertical ? 'vertical' : ''}">
        ${p.video
          ? `<video controls playsinline preload="metadata" src="${media(slug, p.video, p.updated)}"></video>
             <div class="lib-links"><a href="${media(slug, p.video, p.updated)}" download="${esc(slug)}-${esc(p.video)}">⬇ Download ${esc(p.video)}</a>
             ${p.contactSheet ? `<a href="${media(slug, p.contactSheet, p.updated)}" target="_blank" rel="noopener">🖼 QA contact sheet</a>` : ''}</div>`
          : `<div class="lib-empty">No video in this project yet.<br><small>The render may still be running, or ffmpeg wasn't installed.</small></div>`}
      </div>
      <div class="lib-info">
        <h3>${esc(p.title)}</h3>
        <div class="lib-meta">
          <span>${esc(when(p.updated))}</span>
          ${p.duration != null ? `<span>${dur(p.duration)} · ${p.width}×${p.height}</span>` : ''}
          <span class="score ${scoreClass(p)}">${p.qaScore != null ? `QA ${p.qaScore}/10${p.verdict ? ` · ${p.verdict}` : ''}${p.qaAuto ? ' (auto)' : ''}` : 'not reviewed'}</span>
          ${p.staged ? '<span class="staged">upload package ready</span>' : ''}
        </div>
        ${notes.map((n) => `<div class="lib-note">⚠ ${esc(n)}</div>`).join('')}
        ${p.titleAlternates.length ? `<div class="sec">Alternate titles</div><ul class="lib-alt">${p.titleAlternates.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}
        ${p.description ? `<div class="sec">Description <button class="ghost copy" data-copy="description">Copy</button></div><pre class="lib-pre">${esc(p.description)}</pre>` : ''}
        ${p.tags.length ? `<div class="sec">Tags <button class="ghost copy" data-copy="tags">Copy</button></div><div class="tools">${p.tags.map((t) => `<span class="tool">${esc(t)}</span>`).join('')}</div>` : ''}
        ${p.chapters ? `<div class="sec">Chapters</div><pre class="lib-pre">${esc(p.chapters)}</pre>` : ''}
        ${p.qaReport ? `<details class="lib-qa"><summary class="sec">QA report</summary><pre class="lib-pre">${esc(p.qaReport)}</pre></details>` : ''}
        ${p.thumbnailBrief ? `<details class="lib-qa"><summary class="sec">Thumbnail brief</summary><pre class="lib-pre">${esc(p.thumbnailBrief)}</pre></details>` : ''}
        <div class="sec">Files <span class="muted mono">workspace/projects/${esc(slug)}/</span></div>
        <div class="tools">${p.files.map((f) => /\.(mp4|jpg|png|srt|txt|md|json)$/i.test(f)
          ? `<a class="tool" href="${media(slug, f, p.updated)}" target="_blank" rel="noopener">${esc(f)}</a>` : `<span class="tool">${esc(f)}</span>`).join('')}</div>
      </div>`;
    d.querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', async () => {
      const text = b.dataset.copy === 'tags' ? p.tags.join(', ') : p.description;
      try { await navigator.clipboard.writeText(text); this.toast('Copied ✔', 1500); } catch { this.toast('Copy failed — select the text instead', 2500); }
    }));
  }
}
