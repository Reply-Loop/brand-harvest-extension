import { buildZip, base64ToUint8Array } from '../lib/zip.js';
import {
  buildAiBriefMarkdown,
  buildAssetFilename,
  buildDesignTokensCss,
  extensionFromMimeOrUrl,
  slugify,
} from '../lib/formatter.js';

// ---------- Application State ----------

const state = {
  tabId: null,
  data: null,
  activeTab: 'images',
  imageFilter: 'all',
  hideTiny: true,
  searchQuery: '',
  selectedIds: new Set(),
  exportOptions: {
    seo: true,
    design: true,
    copy: true,
    architecture: true,
    schema: true,
    assets: true,
  },
  isExporting: false,
  fetchedPreviewCache: new Map(), // asset.id -> dataURL fallback
};

// Parse URL params (when popped out into a full browser tab)
const urlParams = new URLSearchParams(window.location.search);
if (urlParams.get('tabId')) {
  state.tabId = Number(urlParams.get('tabId')) || null;
}
if (urlParams.get('mode') === 'tab') {
  document.getElementById('btnPopout')?.classList.add('hidden');
}

// ---------- DOM References ----------

const els = {
  siteUrlLabel: document.getElementById('siteUrlLabel'),
  badgeImages: document.getElementById('badgeImages'),
  badgeSeo: document.getElementById('badgeSeo'),
  statusBanner: document.getElementById('statusBanner'),
  loadingState: document.getElementById('loadingState'),
  errorState: document.getElementById('errorState'),
  errorTitle: document.getElementById('errorTitle'),
  errorMessage: document.getElementById('errorMessage'),
  imageSearch: document.getElementById('imageSearch'),
  chkHideTiny: document.getElementById('chkHideTiny'),
  imageFilterPills: document.getElementById('imageFilterPills'),
  selectionSummary: document.getElementById('selectionSummary'),
  imageGrid: document.getElementById('imageGrid'),
  copyStatsRow: document.getElementById('copyStatsRow'),
  copyContent: document.getElementById('copyContent'),
  seoContent: document.getElementById('seoContent'),
  brandContent: document.getElementById('brandContent'),
  exportToggles: document.getElementById('exportToggles'),
  briefPreview: document.getElementById('briefPreview'),
  briefTokenCount: document.getElementById('briefTokenCount'),
  footerSelectedCount: document.getElementById('footerSelectedCount'),
  footerProgress: document.getElementById('footerProgress'),
  toast: document.getElementById('toast'),
};

// ---------- Utilities ----------

let toastTimer = null;
function showToast(msg) {
  els.toast.textContent = msg;
  els.toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.add('hidden'), 2400);
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function copyText(text, label = 'Copied to clipboard') {
  try {
    await navigator.clipboard.writeText(text);
    showToast(label);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    showToast(label);
  }
}

function sendMessage(msg) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(msg, (response) => {
      if (chrome.runtime.lastError) {
        resolve({ ok: false, error: chrome.runtime.lastError.message });
      } else {
        resolve(response || { ok: false, error: 'Empty response' });
      }
    });
  });
}

function setProgress(text) {
  els.footerProgress.textContent = text;
}

// ---------- Scanning ----------

async function scanActivePage() {
  els.loadingState.classList.remove('hidden');
  els.errorState.classList.add('hidden');
  document.querySelectorAll('.tab-panel').forEach((p) => p.classList.add('hidden'));
  els.siteUrlLabel.textContent = 'Scanning active tab…';
  setProgress('Scanning page…');

  const resp = await sendMessage({
    type: 'SCAN_ACTIVE_TAB',
    tabId: state.tabId,
  });

  els.loadingState.classList.add('hidden');

  if (!resp?.ok || !resp.data) {
    els.errorState.classList.remove('hidden');
    els.errorTitle.textContent = 'Could not extract page';
    els.errorMessage.textContent = resp?.error || 'Unknown error occurred.';
    els.siteUrlLabel.textContent = 'Not scanned';
    setProgress('Scan failed');
    return;
  }

  state.data = resp.data;
  state.fetchedPreviewCache.clear();
  if (resp.tab?.id && !urlParams.get('tabId')) {
    state.tabId = resp.tab.id;
  }

  // Smart default selection: pick logos, OG images, and large visual assets (>= 220px)
  state.selectedIds = new Set();
  for (const img of state.data.images) {
    const maxDim = Math.max(img.width || 0, img.height || 0);
    if (img.isLogo || img.source === 'meta' || maxDim >= 220) {
      state.selectedIds.add(img.id);
    }
  }
  // If nothing matched smart heuristics, select everything visible
  if (state.selectedIds.size === 0 && state.data.images.length > 0) {
    state.data.images.forEach((img) => state.selectedIds.add(img.id));
  }

  els.siteUrlLabel.textContent = state.data.page.hostname + (state.data.page.pathname === '/' ? '' : state.data.page.pathname);
  els.siteUrlLabel.title = state.data.page.url;
  els.badgeImages.textContent = String(state.data.images.length);
  els.badgeSeo.textContent = String(state.data.seo.issues.length);

  renderAll();
  switchTab(state.activeTab);
  setProgress(`Scanned ${state.data.images.length} assets`);
}

// ---------- Image Filtering & Rendering ----------

function getFilteredImages() {
  if (!state.data) return [];
  const q = state.searchQuery.trim().toLowerCase();

  return state.data.images.filter((img) => {
    const maxDim = Math.max(img.width || 0, img.height || 0);
    if (state.hideTiny && maxDim > 0 && maxDim < 48 && !img.isLogo && img.source !== 'meta') {
      return false;
    }

    if (state.imageFilter === 'large') {
      if (maxDim < 300) return false;
    } else if (state.imageFilter === 'logos') {
      if (!img.isLogo && img.source !== 'svg') return false;
    } else if (state.imageFilter === 'bg') {
      if (img.source !== 'bg') return false;
    } else if (state.imageFilter === 'meta') {
      if (img.source !== 'meta' && !img.tags?.includes('meta')) return false;
    } else if (state.imageFilter === 'selected') {
      if (!state.selectedIds.has(img.id)) return false;
    }

    if (q) {
      const hay = `${img.alt} ${img.url} ${img.context} ${img.format} ${img.source}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }

    return true;
  });
}

function updateSelectionCounters() {
  const total = state.data?.images?.length || 0;
  const selected = state.selectedIds.size;
  const visible = getFilteredImages().length;

  els.selectionSummary.textContent = `${selected} selected · ${visible} shown (${total} total)`;
  els.footerSelectedCount.textContent = `${selected} image${selected === 1 ? '' : 's'} selected`;

  if (state.activeTab === 'export') {
    renderExportPreview();
  }
}

function renderImagesTab() {
  if (!state.data) return;
  const filtered = getFilteredImages();
  updateSelectionCounters();

  if (!filtered.length) {
    els.imageGrid.innerHTML = `
      <div class="empty-state" style="grid-column: 1 / -1; padding: 32px 12px;">
        <p>No images match the current filter. Try clearing search or unchecking "Hide &lt;48px".</p>
      </div>
    `;
    return;
  }

  const frag = document.createDocumentFragment();

  filtered.forEach((asset) => {
    const isSelected = state.selectedIds.has(asset.id);
    const card = document.createElement('div');
    card.className = `asset-card${isSelected ? ' selected' : ''}`;
    card.dataset.id = asset.id;

    const dimsLabel = asset.width && asset.height ? `${asset.width}×${asset.height}` : 'Auto';
    const titleLabel =
      asset.alt ||
      (asset.isLogo ? 'Brand Logo' : '') ||
      (asset.source === 'svg' ? `Inline SVG (${asset.context})` : asset.url.split('/').pop().split('?')[0]) ||
      'Untitled Asset';

    const previewSrc = state.fetchedPreviewCache.get(asset.id) || asset.previewUrl;

    card.innerHTML = `
      <div class="asset-thumb">
        <img src="${escapeHtml(previewSrc)}" alt="${escapeHtml(asset.alt || '')}" referrerpolicy="no-referrer" loading="lazy" />
        <div class="select-toggle" aria-hidden="true">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="20 6 9 17 4 12"></polyline>
          </svg>
        </div>
        <div class="asset-badges">
          ${asset.isLogo ? '<span class="tag tag-logo">LOGO</span>' : ''}
          <span class="tag">${escapeHtml(asset.format)}</span>
        </div>
      </div>
      <div class="asset-body">
        <div class="asset-title" title="${escapeHtml(titleLabel)}">${escapeHtml(titleLabel)}</div>
        <div class="asset-meta-row">
          <span>${escapeHtml(dimsLabel)} · ${escapeHtml(asset.source.toUpperCase())}</span>
          ${asset.tags?.includes('missing-alt') ? '<span class="tag tag-warn">No Alt</span>' : ''}
        </div>
        <div class="asset-quick-actions">
          <button class="mini-btn" data-action="copy-url">${asset.source === 'svg' ? 'Copy SVG' : 'Copy URL'}</button>
          ${asset.source !== 'svg' ? '<button class="mini-btn" data-action="open-url">Open</button>' : ''}
        </div>
      </div>
    `;

    // Fallback image preview fetch via background worker if direct hotlink fails
    const imgEl = card.querySelector('img');
    imgEl.addEventListener('error', async () => {
      if (asset.source === 'svg' || asset.url.startsWith('data:') || state.fetchedPreviewCache.has(asset.id)) {
        imgEl.replaceWith(Object.assign(document.createElement('div'), {
          className: 'asset-thumb-fallback',
          textContent: `${asset.format} preview unavailable`,
        }));
        return;
      }
      const res = await sendMessage({ type: 'FETCH_ASSET', url: asset.url });
      if (res?.ok && res.base64) {
        const dataUri = `data:${res.contentType};base64,${res.base64}`;
        state.fetchedPreviewCache.set(asset.id, dataUri);
        imgEl.src = dataUri;
      } else {
        imgEl.replaceWith(Object.assign(document.createElement('div'), {
          className: 'asset-thumb-fallback',
          textContent: 'Protected asset',
        }));
      }
    });

    // Click anywhere on card to toggle selection (except quick action buttons)
    card.addEventListener('click', (e) => {
      const actionBtn = e.target.closest('button[data-action]');
      if (actionBtn) {
        e.stopPropagation();
        const action = actionBtn.dataset.action;
        if (action === 'copy-url') {
          if (asset.source === 'svg' && asset.svgMarkup) {
            copyText(asset.svgMarkup, 'Copied SVG markup');
          } else {
            copyText(asset.url, 'Copied image URL');
          }
        } else if (action === 'open-url') {
          chrome.tabs.create({ url: asset.url });
        }
        return;
      }

      if (state.selectedIds.has(asset.id)) {
        state.selectedIds.delete(asset.id);
        card.classList.remove('selected');
      } else {
        state.selectedIds.add(asset.id);
        card.classList.add('selected');
      }
      updateSelectionCounters();
      if (state.imageFilter === 'selected') {
        renderImagesTab();
      }
    });

    frag.appendChild(card);
  });

  els.imageGrid.innerHTML = '';
  els.imageGrid.appendChild(frag);
}

// ---------- Copy & IA Tab ----------

function renderCopyTab() {
  if (!state.data) return;
  const { copy } = state.data;

  els.copyStatsRow.innerHTML = `
    <div class="stat-card"><div class="stat-value">${copy.stats.wordCount.toLocaleString()}</div><div class="stat-label">Words</div></div>
    <div class="stat-card"><div class="stat-value">${copy.stats.headingCount}</div><div class="stat-label">Headings (${copy.stats.h1Count} H1)</div></div>
    <div class="stat-card"><div class="stat-value">${copy.stats.ctaCount}</div><div class="stat-label">CTAs / Buttons</div></div>
    <div class="stat-card"><div class="stat-value">${copy.stats.formCount}</div><div class="stat-label">Lead Forms</div></div>
  `;

  const parts = [];

  // Contact / NAP & Socials
  const hasContact = copy.contact.phones.length || copy.contact.emails.length || copy.contact.socials.length;
  if (hasContact) {
    parts.push(`
      <div class="card">
        <div class="card-header">
          <h3>Contact, NAP &amp; Social Profiles</h3>
        </div>
        <div class="kv-list">
          ${copy.contact.phones.length ? `<div class="kv-item"><div class="kv-label">Phones</div><div class="kv-value">${escapeHtml(copy.contact.phones.join(' · '))}</div></div>` : ''}
          ${copy.contact.emails.length ? `<div class="kv-item"><div class="kv-label">Emails</div><div class="kv-value">${escapeHtml(copy.contact.emails.join(' · '))}</div></div>` : ''}
          ${copy.contact.socials.length ? `
            <div class="kv-item">
              <div class="kv-label">Social Profiles (${copy.contact.socials.length})</div>
              <div class="chip-list">
                ${copy.contact.socials.map((s) => `<a class="chip" href="${escapeHtml(s.url)}" target="_blank" rel="noreferrer">${escapeHtml(s.platform)}</a>`).join('')}
              </div>
            </div>` : ''}
        </div>
      </div>
    `);
  }

  // Heading Outline
  parts.push(`
    <div class="card">
      <div class="card-header">
        <h3>Heading Hierarchy (${copy.headings.length})</h3>
        <button class="mini-btn" id="btnCopyOutline">Copy Outline</button>
      </div>
      ${copy.headings.length ? `
        <div class="outline-list">
          ${copy.headings.map((h) => `
            <div class="outline-row" style="padding-left:${(h.level - 1) * 12}px">
              <span class="h-badge">${h.tag}</span>
              <span>${escapeHtml(h.text)}</span>
            </div>
          `).join('')}
        </div>
      ` : '<p class="kv-value" style="color:var(--text-muted)">No visible headings found.</p>'}
    </div>
  `);

  // CTAs & Forms
  if (copy.ctas.length || copy.forms.length) {
    parts.push(`
      <div class="card">
        <div class="card-header">
          <h3>CTAs &amp; Conversion Forms</h3>
        </div>
        ${copy.ctas.length ? `
          <div class="chip-list">
            ${copy.ctas.slice(0, 20).map((c) => `<span class="chip" title="${escapeHtml(c.href || c.context)}">${escapeHtml(c.text)}</span>`).join('')}
          </div>
        ` : ''}
        ${copy.forms.length ? `
          <div class="kv-list" style="margin-top:4px">
            ${copy.forms.map((f) => `
              <div class="kv-item">
                <div class="kv-label">${escapeHtml(f.id)} · ${escapeHtml(f.method)}${f.submitText ? ` · CTA: "${escapeHtml(f.submitText)}"` : ''}</div>
                <div class="kv-value">${escapeHtml(f.fields.map((fl) => `${fl.label} (${fl.type}${fl.required ? '*' : ''})`).join(', ') || 'No visible fields')}</div>
              </div>
            `).join('')}
          </div>
        ` : ''}
      </div>
    `);
  }

  // Structured Section Copy
  parts.push(`
    <div class="card">
      <div class="card-header">
        <h3>Structured Page Copy (${copy.sections.length} sections)</h3>
        <button class="mini-btn" id="btnCopyAllText">Copy All Copy</button>
      </div>
      ${copy.sections.map((sec, idx) => `
        <div class="section-block">
          <div class="section-block-title">
            <span>${idx + 1}. ${escapeHtml(sec.title)}</span>
            <button class="mini-btn" data-copy-section="${idx}">Copy</button>
          </div>
          ${sec.items.slice(0, 14).map((it) => `
            <p class="${/^h[1-6]$/.test(it.type) ? 'is-heading' : ''}">${it.type === 'li' ? '• ' : ''}${escapeHtml(it.text)}</p>
          `).join('')}
          ${sec.items.length > 14 ? `<p style="color:var(--text-muted)">+ ${sec.items.length - 14} more text blocks (included in full export)</p>` : ''}
        </div>
      `).join('')}
    </div>
  `);

  // Navigation Links
  if (copy.navigation.header.length || copy.navigation.footer.length) {
    parts.push(`
      <div class="card">
        <div class="card-header">
          <h3>Navigation &amp; Sitemap Architecture</h3>
        </div>
        ${copy.navigation.header.length ? `
          <details open>
            <summary>Header / Primary Navigation (${copy.navigation.header.length})</summary>
            <div class="url-list">
              ${copy.navigation.header.map((l) => `<div class="url-row"><strong>${escapeHtml(l.text)}</strong> — <a href="${escapeHtml(l.href)}" target="_blank">${escapeHtml(l.href)}</a></div>`).join('')}
            </div>
          </details>
        ` : ''}
        ${copy.navigation.footer.length ? `
          <details>
            <summary>Footer Links (${copy.navigation.footer.length})</summary>
            <div class="url-list">
              ${copy.navigation.footer.map((l) => `<div class="url-row"><strong>${escapeHtml(l.text)}</strong> — <a href="${escapeHtml(l.href)}" target="_blank">${escapeHtml(l.href)}</a></div>`).join('')}
            </div>
          </details>
        ` : ''}
      </div>
    `);
  }

  els.copyContent.innerHTML = parts.join('');

  els.copyContent.querySelector('#btnCopyOutline')?.addEventListener('click', () => {
    const out = copy.headings.map((h) => `${'  '.repeat(h.level - 1)}${h.tag}: ${h.text}`).join('\n');
    copyText(out, 'Copied heading outline');
  });

  els.copyContent.querySelector('#btnCopyAllText')?.addEventListener('click', () => {
    const out = copy.sections
      .map((s) => `## ${s.title}\n` + s.items.map((i) => (i.type === 'li' ? `- ${i.text}` : i.text)).join('\n'))
      .join('\n\n');
    copyText(out, 'Copied structured page copy');
  });

  els.copyContent.querySelectorAll('[data-copy-section]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const sec = copy.sections[Number(btn.dataset.copySection)];
      if (!sec) return;
      const out = sec.items.map((i) => (i.type === 'li' ? `- ${i.text}` : i.text)).join('\n');
      copyText(out, `Copied "${sec.title}"`);
    });
  });
}

// ---------- SEO & Schema Tab ----------

function lengthChip(len, min, max) {
  if (!len) return `<span class="chip bad">Missing</span>`;
  if (len < min) return `<span class="chip warn">${len} chars (short)</span>`;
  if (len > max) return `<span class="chip warn">${len} chars (long)</span>`;
  return `<span class="chip good">${len} chars (ideal)</span>`;
}

function renderSeoTab() {
  if (!state.data) return;
  const { seo } = state.data;

  const ogEntries = Object.entries(seo.openGraph || {});
  const twEntries = Object.entries(seo.twitterCard || {});

  els.seoContent.innerHTML = `
    <!-- Core Meta -->
    <div class="card">
      <div class="card-header">
        <h3>Core On-Page SEO</h3>
        <button class="mini-btn" id="btnCopyMeta">Copy Meta</button>
      </div>
      <div class="kv-list">
        <div class="kv-item">
          <div class="kv-label"><span>Title Tag</span> ${lengthChip(seo.titleLength, 30, 65)}</div>
          <div class="kv-value">${escapeHtml(seo.title || '— Missing —')}</div>
        </div>
        <div class="kv-item">
          <div class="kv-label"><span>Meta Description</span> ${lengthChip(seo.descriptionLength, 70, 165)}</div>
          <div class="kv-value">${escapeHtml(seo.description || '— Missing —')}</div>
        </div>
        <div class="kv-item">
          <div class="kv-label">Canonical URL</div>
          <div class="kv-value mono">${escapeHtml(seo.canonical || '— Missing —')}</div>
        </div>
        <div class="kv-item">
          <div class="kv-label">Robots · Language · Viewport</div>
          <div class="kv-value">${escapeHtml(seo.robots || 'index, follow (default)')} · lang="${escapeHtml(seo.lang || 'none')}"</div>
        </div>
      </div>
    </div>

    <!-- SEO Audit Findings -->
    <div class="card">
      <div class="card-header">
        <h3>Redesign &amp; SEO Audit (${seo.issues.length} findings)</h3>
      </div>
      ${seo.issues.length ? `
        <div class="issue-list">
          ${seo.issues.map((iss) => `
            <div class="issue-row">
              <span class="sev-dot sev-${iss.severity}">${iss.severity}</span>
              <span>${escapeHtml(iss.message)}</span>
            </div>
          `).join('')}
        </div>
      ` : '<span class="chip good">All core on-page SEO checks look clean!</span>'}
    </div>

    <!-- Schema Markup -->
    <div class="card">
      <div class="card-header">
        <h3>Schema Markup (${seo.schema.jsonLd.length} JSON-LD · ${seo.schema.microdata.length} Microdata)</h3>
        ${seo.schema.jsonLd.length || seo.schema.microdata.length ? '<button class="mini-btn" id="btnCopySchema">Copy Schema JSON</button>' : ''}
      </div>
      ${seo.schema.types.length ? `
        <div class="chip-list">
          ${seo.schema.types.map((t) => `<span class="chip good">@type: ${escapeHtml(t)}</span>`).join('')}
        </div>
      ` : '<p class="kv-value" style="color:var(--text-muted)">No JSON-LD or Microdata schema found on this page.</p>'}
      ${seo.schema.jsonLd.map((b) => `
        <pre class="code-block">${escapeHtml(b.valid ? JSON.stringify(b.data, null, 2) : b.raw)}</pre>
      `).join('')}
      ${seo.schema.microdata.length ? `<pre class="code-block">${escapeHtml(JSON.stringify(seo.schema.microdata, null, 2))}</pre>` : ''}
    </div>

    <!-- Open Graph & Twitter -->
    <div class="card">
      <div class="card-header">
        <h3>Open Graph &amp; Social Cards (${ogEntries.length + twEntries.length})</h3>
      </div>
      ${ogEntries.length + twEntries.length ? `
        <div class="kv-list">
          ${ogEntries.map(([k, v]) => `<div class="kv-item"><div class="kv-label">${escapeHtml(k)}</div><div class="kv-value mono">${escapeHtml(v)}</div></div>`).join('')}
          ${twEntries.map(([k, v]) => `<div class="kv-item"><div class="kv-label">${escapeHtml(k)}</div><div class="kv-value mono">${escapeHtml(v)}</div></div>`).join('')}
        </div>
      ` : '<p class="kv-value" style="color:var(--text-muted)">No Open Graph or Twitter Card tags detected.</p>'}
    </div>

    <!-- Tech Stack & Links -->
    <div class="card">
      <div class="card-header">
        <h3>Tech Stack &amp; URL Map</h3>
      </div>
      <div class="chip-list">
        ${seo.techStack.length ? seo.techStack.map((t) => `<span class="chip">${escapeHtml(t)}</span>`).join('') : '<span class="chip">No CMS/Analytics signatures detected</span>'}
      </div>
      <details>
        <summary>Internal URLs for Redirect / IA Mapping (${seo.links.internalCount})</summary>
        <div class="url-list">
          ${seo.links.internal.map((l) => `<div class="url-row">${escapeHtml(l.path)} ${l.text ? `— ${escapeHtml(l.text)}` : ''}</div>`).join('')}
        </div>
      </details>
      <details>
        <summary>External Links (${seo.links.externalCount})</summary>
        <div class="url-list">
          ${seo.links.external.map((l) => `<div class="url-row"><a href="${escapeHtml(l.url)}" target="_blank">${escapeHtml(l.url)}</a></div>`).join('')}
        </div>
      </details>
    </div>
  `;

  els.seoContent.querySelector('#btnCopyMeta')?.addEventListener('click', () => {
    const txt = [
      `Title: ${seo.title || ''}`,
      `Meta Description: ${seo.description || ''}`,
      `Canonical: ${seo.canonical || ''}`,
      `Robots: ${seo.robots || ''}`,
    ].join('\n');
    copyText(txt, 'Copied SEO metadata');
  });

  els.seoContent.querySelector('#btnCopySchema')?.addEventListener('click', () => {
    const payload = {
      types: seo.schema.types,
      jsonLd: seo.schema.jsonLd.map((b) => (b.valid ? b.data : b.raw)),
      microdata: seo.schema.microdata,
    };
    copyText(JSON.stringify(payload, null, 2), 'Copied Schema JSON');
  });
}

// ---------- Brand & Design Tokens Tab ----------

function renderBrandTab() {
  if (!state.data) return;
  const { design } = state.data;

  const swatches = [
    { hex: design.palette.pageBackground, role: 'Page BG' },
    ...design.palette.accents.map((c, i) => ({ hex: c.value, role: `Accent ${i + 1}` })),
    ...design.palette.backgrounds.map((c, i) => ({ hex: c.value, role: `Surface ${i + 1}` })),
    ...design.palette.text.map((c, i) => ({ hex: c.value, role: `Text ${i + 1}` })),
  ];
  // Deduplicate swatches by hex while preserving first role
  const uniqueSwatches = [];
  const seenHex = new Set();
  for (const s of swatches) {
    if (!s.hex || seenHex.has(s.hex)) continue;
    seenHex.add(s.hex);
    uniqueSwatches.push(s);
  }

  const cssVars = Object.entries(design.cssVariables || {});

  els.brandContent.innerHTML = `
    <div class="card">
      <div class="card-header">
        <h3>Extracted Color Palette (${uniqueSwatches.length})</h3>
        <button class="mini-btn" id="btnCopyTokensCss">Copy CSS Tokens</button>
      </div>
      <div class="swatch-grid">
        ${uniqueSwatches.map((s) => `
          <div class="swatch" data-hex="${escapeHtml(s.hex)}" title="Click to copy ${escapeHtml(s.hex)}">
            <div class="swatch-color" style="background:${escapeHtml(s.hex)}"></div>
            <div class="swatch-info">
              <span class="swatch-hex">${escapeHtml(s.hex)}</span>
              <span class="swatch-role">${escapeHtml(s.role)}</span>
            </div>
          </div>
        `).join('')}
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <h3>Typography &amp; Loaded Web Fonts</h3>
      </div>
      ${design.typography.loadedFonts.length ? `
        <div class="chip-list">
          ${design.typography.loadedFonts.map((f) => `<span class="chip">${escapeHtml(f)}</span>`).join('')}
        </div>
      ` : '<span class="chip">System / fallback fonts detected</span>'}
      <div class="kv-list">
        ${design.typography.scale.map((t) => `
          <div class="type-row">
            <div class="type-row-head">
              <span class="type-role">${escapeHtml(t.role)}</span>
              <span class="type-specs">${escapeHtml(t.fontSize)} / ${escapeHtml(t.fontWeight)} · LH ${escapeHtml(t.lineHeight)}</span>
            </div>
            <div class="type-family">${escapeHtml(t.fontFamily)}</div>
          </div>
        `).join('')}
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <h3>Surface Radii &amp; CSS Custom Properties</h3>
      </div>
      <div class="chip-list">
        ${design.surfaces.borderRadii.length
          ? design.surfaces.borderRadii.map((r) => `<span class="chip">radius: ${escapeHtml(r.value)}</span>`).join('')
          : '<span class="chip">Sharp / 0px corners</span>'}
      </div>
      ${cssVars.length ? `
        <details>
          <summary>Original :root CSS Variables (${cssVars.length})</summary>
          <pre class="code-block" style="margin-top:6px">${escapeHtml(cssVars.map(([k, v]) => `${k}: ${v};`).join('\n'))}</pre>
        </details>
      ` : '<p class="kv-value" style="color:var(--text-muted)">No accessible :root CSS custom properties found (or external stylesheets blocked by CORS).</p>'}
    </div>
  `;

  els.brandContent.querySelectorAll('.swatch').forEach((el) => {
    el.addEventListener('click', () => {
      copyText(el.dataset.hex, `Copied ${el.dataset.hex}`);
    });
  });

  els.brandContent.querySelector('#btnCopyTokensCss')?.addEventListener('click', () => {
    copyText(buildDesignTokensCss(state.data), 'Copied design-tokens.css');
  });
}

// ---------- AI Export Preview & Bundling ----------

function getSelectedAssets() {
  if (!state.data) return [];
  return state.data.images.filter((img) => state.selectedIds.has(img.id));
}

function renderExportPreview() {
  if (!state.data) return;
  const brief = buildAiBriefMarkdown(state.data, getSelectedAssets(), state.exportOptions);
  els.briefPreview.value = brief;
  const approxTokens = Math.ceil(brief.length / 4);
  els.briefTokenCount.textContent = `~${approxTokens.toLocaleString()} tokens`;
}

async function fetchSelectedImagesForZip(selectedAssets) {
  const usedNames = new Set();
  const entries = [];
  const manifest = [];
  let succeeded = 0;
  let failed = 0;

  // Fetch with limited concurrency (4 at a time)
  const queue = selectedAssets.map((asset, index) => ({ asset, index }));
  const concurrency = 4;

  async function worker() {
    while (queue.length > 0) {
      const { asset, index } = queue.shift();
      setProgress(`Fetching assets (${succeeded + failed + 1}/${selectedAssets.length})…`);

      if (asset.source === 'svg' && asset.svgMarkup) {
        const filename = buildAssetFilename(asset, index, 'svg', usedNames);
        entries.push({ name: `images/${filename}`, data: asset.svgMarkup });
        manifest.push({
          ...asset,
          svgMarkup: undefined,
          previewUrl: undefined,
          savedFilename: filename,
          status: 'saved',
        });
        succeeded++;
        continue;
      }

      if (asset.url.startsWith('data:')) {
        const m = asset.url.match(/^data:([^;,]+)(;base64)?,(.*)$/i);
        if (m) {
          const mime = m[1];
          const isB64 = Boolean(m[2]);
          const payload = m[3];
          const ext = extensionFromMimeOrUrl(mime, asset.url, asset.format);
          const filename = buildAssetFilename(asset, index, ext, usedNames);
          const bytes = isB64
            ? base64ToUint8Array(payload)
            : new TextEncoder().encode(decodeURIComponent(payload));
          entries.push({ name: `images/${filename}`, data: bytes });
          manifest.push({
            ...asset,
            previewUrl: undefined,
            savedFilename: filename,
            status: 'saved',
          });
          succeeded++;
          continue;
        }
      }

      const res = await sendMessage({ type: 'FETCH_ASSET', url: asset.url });
      if (res?.ok && res.base64) {
        const ext = extensionFromMimeOrUrl(res.contentType, asset.url, asset.format);
        const filename = buildAssetFilename(asset, index, ext, usedNames);
        entries.push({
          name: `images/${filename}`,
          data: base64ToUint8Array(res.base64),
        });
        manifest.push({
          ...asset,
          previewUrl: undefined,
          savedFilename: filename,
          contentType: res.contentType,
          bytes: res.size,
          status: 'saved',
        });
        succeeded++;
      } else {
        manifest.push({
          ...asset,
          previewUrl: undefined,
          savedFilename: null,
          status: 'failed',
          error: res?.error || 'Could not download',
        });
        failed++;
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, queue.length)) }, worker));
  return { entries, manifest, succeeded, failed };
}

async function triggerBlobDownload(blob, filename) {
  const blobUrl = URL.createObjectURL(blob);
  try {
    if (chrome.downloads?.download) {
      await chrome.downloads.download({
        url: blobUrl,
        filename,
        saveAs: false,
        conflictAction: 'uniquify',
      });
    } else {
      throw new Error('downloads API unavailable');
    }
  } catch {
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  } finally {
    setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
  }
}

async function exportZip({ includeArtifacts = true } = {}) {
  if (!state.data || state.isExporting) return;
  const selected = getSelectedAssets();

  if (!includeArtifacts && selected.length === 0) {
    showToast('Select at least one image first');
    return;
  }

  state.isExporting = true;
  document.getElementById('btnDownloadKit').disabled = true;
  document.getElementById('btnExportZipFull').disabled = true;
  document.getElementById('btnExportZipImages').disabled = true;

  try {
    const domainSlug = slugify(state.data.page.hostname.replace(/^www\./, ''), 36) || 'site';
    const rootFolder = `brand-kit-${domainSlug}`;
    const zipEntries = [];

    let manifest = [];
    let succeeded = 0;
    let failed = 0;

    if (selected.length > 0) {
      const fetched = await fetchSelectedImagesForZip(selected);
      manifest = fetched.manifest;
      succeeded = fetched.succeeded;
      failed = fetched.failed;
      fetched.entries.forEach((e) => {
        zipEntries.push({
          name: `${rootFolder}/${e.name}`,
          data: e.data,
        });
      });
    }

    if (includeArtifacts) {
      setProgress('Generating AI brief & artifacts…');
      const briefMd = buildAiBriefMarkdown(state.data, manifest.length ? manifest : selected, state.exportOptions);
      const tokensCss = buildDesignTokensCss(state.data);
      const cleanJson = {
        ...state.data,
        images: state.data.images.map(({ svgMarkup, previewUrl, ...rest }) => rest),
      };

      zipEntries.push({ name: `${rootFolder}/AI-BRIEF.md`, data: briefMd });
      zipEntries.push({ name: `${rootFolder}/site-audit.json`, data: JSON.stringify(cleanJson, null, 2) });
      zipEntries.push({ name: `${rootFolder}/design-tokens.css`, data: tokensCss });
      zipEntries.push({
        name: `${rootFolder}/schema-markup.json`,
        data: JSON.stringify(state.data.seo.schema, null, 2),
      });
      if (manifest.length) {
        zipEntries.push({
          name: `${rootFolder}/images-manifest.json`,
          data: JSON.stringify(manifest, null, 2),
        });
      }
    }

    setProgress('Building ZIP archive…');
    const zipBytes = buildZip(zipEntries);
    const zipBlob = new Blob([zipBytes], { type: 'application/zip' });
    const zipName = includeArtifacts
      ? `${rootFolder}.zip`
      : `${domainSlug}-selected-images.zip`;

    await triggerBlobDownload(zipBlob, zipName);
    const note = failed > 0 ? `Saved ZIP (${succeeded} images, ${failed} failed)` : `Saved ${zipName} (${succeeded} images)`;
    setProgress(note);
    showToast(note);
  } catch (err) {
    setProgress('Export failed');
    showToast(`Export error: ${err?.message || err}`);
  } finally {
    state.isExporting = false;
    document.getElementById('btnDownloadKit').disabled = false;
    document.getElementById('btnExportZipFull').disabled = false;
    document.getElementById('btnExportZipImages').disabled = false;
  }
}

// ---------- Navigation & Events ----------

function renderAll() {
  renderImagesTab();
  renderCopyTab();
  renderSeoTab();
  renderBrandTab();
  renderExportPreview();
}

function switchTab(tabName) {
  state.activeTab = tabName;
  document.querySelectorAll('.tab').forEach((btn) => {
    const active = btn.dataset.tab === tabName;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  document.querySelectorAll('.tab-panel').forEach((panel) => {
    panel.classList.toggle('hidden', panel.id !== `panel-${tabName}`);
  });
  if (tabName === 'export') {
    renderExportPreview();
  }
}

document.querySelectorAll('.tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (!state.data) return;
    switchTab(btn.dataset.tab);
  });
});

document.getElementById('btnRescan').addEventListener('click', () => {
  if (!urlParams.get('tabId')) state.tabId = null;
  scanActivePage();
});

document.getElementById('btnRetryScan').addEventListener('click', () => {
  if (!urlParams.get('tabId')) state.tabId = null;
  scanActivePage();
});

document.getElementById('btnPopout').addEventListener('click', () => {
  sendMessage({ type: 'OPEN_FULL_TAB', tabId: state.tabId });
});

// Image filters & selection controls
els.imageSearch.addEventListener('input', (e) => {
  state.searchQuery = e.target.value;
  renderImagesTab();
});

els.chkHideTiny.addEventListener('change', (e) => {
  state.hideTiny = e.target.checked;
  renderImagesTab();
});

els.imageFilterPills.addEventListener('click', (e) => {
  const pill = e.target.closest('.pill');
  if (!pill) return;
  state.imageFilter = pill.dataset.filter;
  els.imageFilterPills.querySelectorAll('.pill').forEach((p) => p.classList.toggle('active', p === pill));
  renderImagesTab();
});

document.getElementById('btnSelectVisible').addEventListener('click', () => {
  getFilteredImages().forEach((img) => state.selectedIds.add(img.id));
  renderImagesTab();
});

document.getElementById('btnSelectSmart').addEventListener('click', () => {
  if (!state.data) return;
  state.selectedIds.clear();
  state.data.images.forEach((img) => {
    const maxDim = Math.max(img.width || 0, img.height || 0);
    if (img.isLogo || img.source === 'meta' || maxDim >= 220) {
      state.selectedIds.add(img.id);
    }
  });
  renderImagesTab();
  showToast(`Smart-picked ${state.selectedIds.size} key visuals`);
});

document.getElementById('btnInvertSelection').addEventListener('click', () => {
  getFilteredImages().forEach((img) => {
    if (state.selectedIds.has(img.id)) state.selectedIds.delete(img.id);
    else state.selectedIds.add(img.id);
  });
  renderImagesTab();
});

document.getElementById('btnClearSelection').addEventListener('click', () => {
  state.selectedIds.clear();
  renderImagesTab();
});

// Export toggles
els.exportToggles.addEventListener('change', (e) => {
  const input = e.target.closest('input[data-opt]');
  if (!input) return;
  state.exportOptions[input.dataset.opt] = input.checked;
  renderExportPreview();
});

// Export & Copy buttons
document.getElementById('btnCopyBrief').addEventListener('click', () => {
  if (!state.data) return;
  const brief = buildAiBriefMarkdown(state.data, getSelectedAssets(), state.exportOptions);
  copyText(brief, 'Copied AI Brand Brief (Markdown)');
});

document.getElementById('btnCopyBriefPreview').addEventListener('click', () => {
  copyText(els.briefPreview.value, 'Copied AI-BRIEF.md');
});

document.getElementById('btnDownloadKit').addEventListener('click', () => exportZip({ includeArtifacts: true }));
document.getElementById('btnExportZipFull').addEventListener('click', () => exportZip({ includeArtifacts: true }));
document.getElementById('btnExportZipImages').addEventListener('click', () => exportZip({ includeArtifacts: false }));

document.getElementById('btnExportMd').addEventListener('click', () => {
  if (!state.data) return;
  const brief = buildAiBriefMarkdown(state.data, getSelectedAssets(), state.exportOptions);
  const slug = slugify(state.data.page.hostname.replace(/^www\./, ''), 36) || 'site';
  triggerBlobDownload(new Blob([brief], { type: 'text/markdown' }), `${slug}-AI-BRIEF.md`);
  showToast('Downloaded AI-BRIEF.md');
});

document.getElementById('btnExportJson').addEventListener('click', () => {
  if (!state.data) return;
  const cleanJson = {
    ...state.data,
    images: state.data.images.map(({ svgMarkup, previewUrl, ...rest }) => rest),
  };
  const slug = slugify(state.data.page.hostname.replace(/^www\./, ''), 36) || 'site';
  triggerBlobDownload(
    new Blob([JSON.stringify(cleanJson, null, 2)], { type: 'application/json' }),
    `${slug}-site-audit.json`
  );
  showToast('Downloaded site-audit.json');
});

// Initial scan on open
scanActivePage();
