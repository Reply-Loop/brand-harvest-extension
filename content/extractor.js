(() => {
  'use strict';

  const ORIGIN = window.location.origin;
  const BASE_URI = document.baseURI || window.location.href;

  // ---------- Helpers ----------

  function safeUrl(raw) {
    if (!raw || typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('javascript:') || trimmed.startsWith('about:')) return null;
    if (trimmed.startsWith('data:')) return trimmed;
    try {
      return new URL(trimmed, BASE_URI).href;
    } catch {
      return null;
    }
  }

  function cleanText(str) {
    if (!str) return '';
    return str.replace(/\s+/g, ' ').trim();
  }

  function isVisible(el) {
    if (!el || el.nodeType !== 1) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || parseFloat(style.opacity) === 0) {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 || rect.height > 0;
  }

  function hashString(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36);
  }

  function inferFormat(url, fallback = 'IMG') {
    if (!url) return fallback;
    if (url.startsWith('data:image/')) {
      const m = url.match(/^data:image\/([a-z0-9+.-]+)/i);
      if (m) return m[1].replace('svg+xml', 'SVG').replace('jpeg', 'JPG').toUpperCase();
    }
    try {
      const pathname = new URL(url).pathname.toLowerCase();
      const extMatch = pathname.match(/\.([a-z0-9]{2,5})$/);
      if (extMatch) {
        const ext = extMatch[1];
        if (['jpg', 'jpeg', 'png', 'webp', 'avif', 'gif', 'svg', 'ico', 'bmp', 'tiff'].includes(ext)) {
          return ext === 'jpeg' ? 'JPG' : ext.toUpperCase();
        }
      }
      // Check query params like ?format=webp or fm=jpg
      const params = new URL(url).searchParams;
      const fmt = params.get('fm') || params.get('format') || params.get('f');
      if (fmt && fmt.length <= 5) return fmt.replace('jpeg', 'jpg').toUpperCase();
    } catch {
      // ignore
    }
    return fallback;
  }

  function parseBestFromSrcset(srcset) {
    if (!srcset || typeof srcset !== 'string') return null;
    const candidates = srcset
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean)
      .map((entry) => {
        const parts = entry.split(/\s+/);
        const url = parts[0];
        const desc = parts[1] || '1x';
        let score = 1;
        if (desc.endsWith('w')) score = parseFloat(desc) || 1;
        else if (desc.endsWith('x')) score = (parseFloat(desc) || 1) * 1000;
        return { url: safeUrl(url), score };
      })
      .filter((c) => c.url);
    if (!candidates.length) return null;
    candidates.sort((a, b) => b.score - a.score);
    return candidates[0].url;
  }

  function getNearestContext(el) {
    if (!el || !el.closest) return 'page';
    const section = el.closest('header, nav, footer, main, article, section, aside');
    if (section) {
      const tag = section.tagName.toLowerCase();
      if (tag === 'header' || tag === 'nav' || tag === 'footer') return tag;
      const heading = section.querySelector('h1, h2, h3');
      if (heading) {
        const txt = cleanText(heading.textContent);
        if (txt) return txt.slice(0, 60);
      }
      if (section.id) return `${tag}#${section.id}`;
      return tag;
    }
    return 'page';
  }

  function looksLikeLogo(el, url, alt) {
    const hay = [
      alt || '',
      url || '',
      el?.className && typeof el.className === 'string' ? el.className : el?.getAttribute?.('class') || '',
      el?.id || '',
      el?.getAttribute?.('aria-label') || '',
    ]
      .join(' ')
      .toLowerCase();
    if (/\b(logo|brand[-_]?mark|wordmark|site[-_]?logo)\b/.test(hay)) return true;
    if (el?.closest?.('header, nav') && el?.closest?.('a[href="/"], a[href="' + ORIGIN + '"], a[href="' + ORIGIN + '/"]')) {
      return true;
    }
    return false;
  }

  function rgbToHex(colorStr) {
    if (!colorStr) return null;
    const m = colorStr.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,/\s]+([\d.]+%?))?\s*\)/i);
    if (!m) return null;
    const r = Math.round(parseFloat(m[1]));
    const g = Math.round(parseFloat(m[2]));
    const b = Math.round(parseFloat(m[3]));
    let a = 1;
    if (m[4] !== undefined) {
      a = m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
    }
    if (a < 0.15) return null;
    const toHex = (n) => Math.max(0, Math.min(255, n)).toString(16).padStart(2, '0');
    return {
      hex: `#${toHex(r)}${toHex(g)}${toHex(b)}`.toUpperCase(),
      r,
      g,
      b,
      a,
    };
  }

  function getColorSaturation(r, g, b) {
    const rn = r / 255;
    const gn = g / 255;
    const bn = b / 255;
    const max = Math.max(rn, gn, bn);
    const min = Math.min(rn, gn, bn);
    const d = max - min;
    if (max === 0) return 0;
    return d / max;
  }

  function isNeutralColor(r, g, b) {
    const sat = getColorSaturation(r, g, b);
    const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    return sat < 0.14 || lum > 0.94 || lum < 0.08;
  }

  // ---------- 1. Extract Images & Visual Media ----------

  function extractImages() {
    const byKey = new Map();
    let seq = 1;

    function upsertImage(item) {
      const key = item.dedupeKey || item.url;
      if (!key) return;
      // Ignore tiny 1x1 transparent gif data URIs
      if (key.startsWith('data:image/gif;base64,R0lGODlhAQAB')) return;

      const existing = byKey.get(key);
      if (existing) {
        existing.occurrences += 1;
        if (!existing.alt && item.alt) existing.alt = item.alt;
        if ((item.width || 0) > (existing.width || 0)) existing.width = item.width;
        if ((item.height || 0) > (existing.height || 0)) existing.height = item.height;
        if (item.isLogo) existing.isLogo = true;
        if (item.source === 'meta' && existing.source !== 'meta') {
          existing.tags = Array.from(new Set([...(existing.tags || []), 'meta']));
        }
        return;
      }

      byKey.set(key, {
        id: `asset-${seq++}`,
        url: item.url,
        previewUrl: item.previewUrl || item.url,
        svgMarkup: item.svgMarkup || null,
        source: item.source, // 'img' | 'bg' | 'svg' | 'meta' | 'video'
        format: item.format || inferFormat(item.url),
        width: Math.round(item.width || 0),
        height: Math.round(item.height || 0),
        alt: cleanText(item.alt || ''),
        context: item.context || 'page',
        isLogo: Boolean(item.isLogo),
        occurrences: 1,
        tags: item.tags || [],
      });
    }

    // 1A. <img> elements
    const imgs = document.querySelectorAll('img');
    imgs.forEach((img) => {
      const rect = img.getBoundingClientRect();
      const srcsetBest =
        parseBestFromSrcset(img.getAttribute('srcset')) ||
        parseBestFromSrcset(img.getAttribute('data-srcset'));
      const candidates = [
        srcsetBest,
        safeUrl(img.currentSrc),
        safeUrl(img.getAttribute('src')),
        safeUrl(img.getAttribute('data-src')),
        safeUrl(img.getAttribute('data-lazy-src')),
        safeUrl(img.getAttribute('data-original')),
        safeUrl(img.getAttribute('data-url')),
      ].filter(Boolean);

      // Prefer non-data placeholder if a real URL exists
      const chosen = candidates.find((u) => !u.startsWith('data:image/svg+xml') && !u.startsWith('data:image/gif')) || candidates[0];
      if (!chosen) return;

      const width = img.naturalWidth || rect.width || parseInt(img.getAttribute('width'), 10) || 0;
      const height = img.naturalHeight || rect.height || parseInt(img.getAttribute('height'), 10) || 0;
      if (width === 1 && height === 1) return; // tracking pixel

      const alt = img.getAttribute('alt') || img.getAttribute('title') || '';
      upsertImage({
        url: chosen,
        source: 'img',
        format: inferFormat(chosen, 'IMG'),
        width,
        height,
        alt,
        context: getNearestContext(img),
        isLogo: looksLikeLogo(img, chosen, alt),
        tags: !img.hasAttribute('alt') || !alt.trim() ? ['missing-alt'] : [],
      });
    });

    // 1B. <picture> <source> elements (in case browser picked a smaller source)
    document.querySelectorAll('picture source[srcset]').forEach((source) => {
      const best = parseBestFromSrcset(source.getAttribute('srcset'));
      if (!best) return;
      const picture = source.closest('picture');
      const fallbackImg = picture?.querySelector('img');
      const rect = (fallbackImg || picture).getBoundingClientRect();
      upsertImage({
        url: best,
        source: 'img',
        format: inferFormat(best, 'IMG'),
        width: fallbackImg?.naturalWidth || rect.width || 0,
        height: fallbackImg?.naturalHeight || rect.height || 0,
        alt: fallbackImg?.getAttribute('alt') || '',
        context: getNearestContext(picture),
        isLogo: looksLikeLogo(fallbackImg || picture, best, fallbackImg?.getAttribute('alt')),
      });
    });

    // 1C. CSS background-image across DOM elements
    const allEls = document.querySelectorAll('*');
    const maxBgScan = Math.min(allEls.length, 3000);
    for (let i = 0; i < maxBgScan; i++) {
      const el = allEls[i];
      if (el.tagName === 'SCRIPT' || el.tagName === 'STYLE' || el.tagName === 'SVG' || el.tagName === 'PATH') {
        continue;
      }
      const style = window.getComputedStyle(el);
      const bg = style.backgroundImage;
      if (!bg || bg === 'none' || !bg.includes('url(')) continue;

      const matches = [...bg.matchAll(/url\((['"]?)(.*?)\1\)/gi)];
      const rect = el.getBoundingClientRect();
      matches.forEach((m) => {
        const resolved = safeUrl(m[2]);
        if (!resolved) return;
        upsertImage({
          url: resolved,
          source: 'bg',
          format: inferFormat(resolved, 'IMG'),
          width: rect.width,
          height: rect.height,
          alt: el.getAttribute('aria-label') || el.getAttribute('title') || '',
          context: getNearestContext(el),
          isLogo: looksLikeLogo(el, resolved, el.getAttribute('aria-label')),
        });
      });
    }

    // 1D. Inline <svg> elements
    const svgs = document.querySelectorAll('svg');
    const serializer = new XMLSerializer();
    svgs.forEach((svg) => {
      // Skip nested svgs or hidden sprite definitions
      if (svg.parentElement && svg.parentElement.closest('svg')) return;
      const rect = svg.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return;

      const clone = svg.cloneNode(true);
      if (!clone.getAttribute('xmlns')) {
        clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      }
      if (!clone.getAttribute('viewBox') && rect.width > 0 && rect.height > 0) {
        clone.setAttribute('viewBox', `0 0 ${Math.round(rect.width)} ${Math.round(rect.height)}`);
      }
      // Preserve computed color so `currentColor` renders accurately
      const computedColor = window.getComputedStyle(svg).color;
      if (computedColor && !clone.getAttribute('color')) {
        clone.setAttribute('color', computedColor);
      }

      let markup = '';
      try {
        markup = serializer.serializeToString(clone);
      } catch {
        return;
      }
      if (!markup || markup.length > 250000) return; // skip gigantic SVG maps

      const svgHash = hashString(markup);
      const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
      const titleEl = svg.querySelector('title');
      const alt =
        svg.getAttribute('aria-label') ||
        (titleEl ? titleEl.textContent : '') ||
        svg.closest('a, button')?.getAttribute('aria-label') ||
        '';
      const logoFlag = looksLikeLogo(svg, '', alt) || (Boolean(svg.closest('header, nav')) && rect.width >= 60);

      upsertImage({
        dedupeKey: `svg:${svgHash}`,
        url: `inline-svg-${svgHash}.svg`,
        previewUrl: dataUrl,
        svgMarkup: markup,
        source: 'svg',
        format: 'SVG',
        width: rect.width,
        height: rect.height,
        alt: cleanText(alt),
        context: getNearestContext(svg),
        isLogo: logoFlag,
      });
    });

    // 1E. Video posters
    document.querySelectorAll('video[poster]').forEach((video) => {
      const posterUrl = safeUrl(video.getAttribute('poster'));
      if (!posterUrl) return;
      const rect = video.getBoundingClientRect();
      upsertImage({
        url: posterUrl,
        source: 'video',
        format: inferFormat(posterUrl, 'IMG'),
        width: rect.width || video.videoWidth || 0,
        height: rect.height || video.videoHeight || 0,
        alt: video.getAttribute('aria-label') || 'Video poster frame',
        context: getNearestContext(video),
      });
    });

    // 1F. Meta / OG / Favicon images
    const metaImageSelectors = [
      { sel: 'meta[property="og:image"]', label: 'Open Graph Image' },
      { sel: 'meta[property="og:image:secure_url"]', label: 'Open Graph Secure Image' },
      { sel: 'meta[name="twitter:image"]', label: 'Twitter Card Image' },
      { sel: 'meta[property="twitter:image"]', label: 'Twitter Card Image' },
      { sel: 'link[rel="apple-touch-icon"]', label: 'Apple Touch Icon', isLogo: true },
      { sel: 'link[rel="icon"]', label: 'Favicon', isLogo: true },
      { sel: 'link[rel="shortcut icon"]', label: 'Shortcut Icon', isLogo: true },
    ];
    metaImageSelectors.forEach(({ sel, label, isLogo }) => {
      document.querySelectorAll(sel).forEach((el) => {
        const raw = el.getAttribute('content') || el.getAttribute('href');
        const resolved = safeUrl(raw);
        if (!resolved) return;
        const sizes = el.getAttribute('sizes') || '';
        const sizeMatch = sizes.match(/(\d+)x(\d+)/);
        upsertImage({
          url: resolved,
          source: 'meta',
          format: inferFormat(resolved, 'IMG'),
          width: sizeMatch ? parseInt(sizeMatch[1], 10) : 0,
          height: sizeMatch ? parseInt(sizeMatch[2], 10) : 0,
          alt: label,
          context: 'head / meta',
          isLogo: Boolean(isLogo),
          tags: ['meta'],
        });
      });
    });

    // Sort: Logos first, then larger images by area, then rest
    return Array.from(byKey.values()).sort((a, b) => {
      if (a.isLogo !== b.isLogo) return a.isLogo ? -1 : 1;
      const areaA = (a.width || 0) * (a.height || 0);
      const areaB = (b.width || 0) * (b.height || 0);
      return areaB - areaA;
    });
  }

  // ---------- 2. Extract Copy, Structure, IA, Forms & Contact ----------

  function extractCopyAndStructure() {
    // Headings outline
    const headings = [];
    document.querySelectorAll('h1, h2, h3, h4, h5, h6').forEach((h) => {
      if (!isVisible(h)) return;
      const text = cleanText(h.innerText || h.textContent);
      if (!text) return;
      headings.push({
        level: parseInt(h.tagName.substring(1), 10),
        tag: h.tagName.toUpperCase(),
        text,
        id: h.id || null,
      });
    });

    // Check skipped heading levels
    const skippedHeadingLevels = [];
    for (let i = 1; i < headings.length; i++) {
      const prev = headings[i - 1].level;
      const curr = headings[i].level;
      if (curr > prev + 1) {
        skippedHeadingLevels.push(`H${prev} -> H${curr} ("${headings[i].text.slice(0, 40)}")`);
      }
    }

    // Section-by-section structured copy
    const sections = [];
    const seenTextKeys = new Set();

    function extractBlockContent(container, label) {
      const items = [];
      const selector = 'h1, h2, h3, h4, h5, h6, p, li, blockquote, figcaption, dt, dd';
      container.querySelectorAll(selector).forEach((el) => {
        if (!isVisible(el)) return;
        // Skip elements inside nested nav/footer if we're parsing main
        if (label === 'main' && el.closest('nav, footer')) return;
        // Avoid duplicating text inside nested <li><p>
        if (el.tagName === 'LI' && el.querySelector('p')) return;
        const txt = cleanText(el.innerText || el.textContent);
        if (!txt || txt.length < 2) return;
        const key = `${el.tagName}:${txt}`;
        if (seenTextKeys.has(key)) return;
        seenTextKeys.add(key);
        items.push({
          type: el.tagName.toLowerCase(),
          text: txt,
        });
      });
      return items;
    }

    // Try semantic landmarks/sections first
    const candidateContainers = [];
    const mainEl = document.querySelector('main');
    const rootForSections = mainEl || document.body;
    const semanticBlocks = rootForSections.querySelectorAll(':scope > section, :scope > article, :scope > div');

    if (semanticBlocks.length >= 2 && semanticBlocks.length <= 40) {
      semanticBlocks.forEach((block, idx) => {
        if (!isVisible(block)) return;
        if (block.matches('header, nav, footer')) return;
        const headingEl = block.querySelector('h1, h2, h3');
        const title = headingEl ? cleanText(headingEl.innerText) : `Section ${idx + 1}`;
        const items = extractBlockContent(block, 'section');
        if (items.length > 0) {
          candidateContainers.push({
            id: block.id || `section-${idx + 1}`,
            title: title.slice(0, 80),
            items,
          });
        }
      });
    }

    if (candidateContainers.length > 0) {
      sections.push(...candidateContainers);
    } else {
      const fallbackItems = extractBlockContent(document.body, 'body');
      if (fallbackItems.length) {
        sections.push({
          id: 'main-content',
          title: 'Page Copy',
          items: fallbackItems,
        });
      }
    }

    // Full clean visible text
    const fullText = cleanText(document.body?.innerText || '');
    const words = fullText ? fullText.split(/\s+/).filter(Boolean) : [];
    const wordCount = words.length;
    const readingTimeMinutes = Math.max(1, Math.ceil(wordCount / 225));

    // Navigation & Footer Links (Information Architecture)
    function extractLinkList(rootSelectors) {
      const seen = new Set();
      const out = [];
      document.querySelectorAll(rootSelectors).forEach((container) => {
        container.querySelectorAll('a[href]').forEach((a) => {
          const text = cleanText(a.innerText || a.getAttribute('aria-label') || a.getAttribute('title') || '');
          const href = safeUrl(a.getAttribute('href'));
          if (!href || (!text && !href)) return;
          const key = `${text}|${href}`;
          if (seen.has(key)) return;
          seen.add(key);
          out.push({ text: text || href, href });
        });
      });
      return out.slice(0, 80);
    }

    const headerNav = extractLinkList('header, nav');
    const footerNav = extractLinkList('footer');

    // CTAs & Buttons
    const ctas = [];
    const seenCtas = new Set();
    document
      .querySelectorAll(
        'button, [role="button"], input[type="submit"], a[class*="btn" i], a[class*="button" i], a[class*="cta" i]'
      )
      .forEach((el) => {
        if (!isVisible(el)) return;
        const text = cleanText(el.innerText || el.value || el.getAttribute('aria-label') || '');
        if (!text || text.length > 80) return;
        const href = el.tagName === 'A' ? safeUrl(el.getAttribute('href')) : null;
        const key = `${text}|${href || ''}`;
        if (seenCtas.has(key)) return;
        seenCtas.add(key);
        ctas.push({
          text,
          href,
          context: getNearestContext(el),
        });
      });

    // Forms & Lead Capture
    const forms = [];
    document.querySelectorAll('form').forEach((form, idx) => {
      const fields = [];
      form.querySelectorAll('input, textarea, select').forEach((field) => {
        const type = (field.getAttribute('type') || field.tagName.toLowerCase()).toLowerCase();
        if (['hidden', 'submit', 'button', 'reset'].includes(type)) return;
        let label = '';
        if (field.id) {
          const labelEl = form.querySelector(`label[for="${CSS.escape(field.id)}"]`);
          if (labelEl) label = cleanText(labelEl.innerText);
        }
        if (!label && field.closest('label')) {
          label = cleanText(field.closest('label').innerText);
        }
        fields.push({
          label: label || field.getAttribute('aria-label') || field.getAttribute('placeholder') || field.name || type,
          name: field.name || null,
          type,
          required: field.required || field.getAttribute('aria-required') === 'true',
        });
      });
      const submitEl = form.querySelector('button[type="submit"], input[type="submit"], button:not([type])');
      if (fields.length > 0 || submitEl) {
        forms.push({
          id: form.id || form.getAttribute('name') || `form-${idx + 1}`,
          action: safeUrl(form.getAttribute('action')) || form.getAttribute('action') || null,
          method: (form.getAttribute('method') || 'GET').toUpperCase(),
          submitText: submitEl ? cleanText(submitEl.innerText || submitEl.value || 'Submit') : null,
          fields,
        });
      }
    });

    // NAP & Socials (Contact + Trust signals)
    const phones = new Set();
    const emails = new Set();
    const socials = new Map();

    const socialPatterns = [
      { name: 'Instagram', re: /instagram\.com\//i },
      { name: 'Facebook', re: /facebook\.com\//i },
      { name: 'LinkedIn', re: /linkedin\.com\//i },
      { name: 'X / Twitter', re: /(twitter\.com|x\.com)\//i },
      { name: 'TikTok', re: /tiktok\.com\//i },
      { name: 'YouTube', re: /(youtube\.com|youtu\.be)\//i },
      { name: 'Pinterest', re: /pinterest\.com\//i },
      { name: 'Yelp', re: /yelp\.com\//i },
      { name: 'Google Maps / GBP', re: /(maps\.google\.|goo\.gl\/maps|g\.page\/|google\.com\/maps)/i },
      { name: 'GitHub', re: /github\.com\//i },
    ];

    document.querySelectorAll('a[href]').forEach((a) => {
      const rawHref = a.getAttribute('href') || '';
      if (rawHref.startsWith('tel:')) {
        phones.add(rawHref.replace(/^tel:/i, '').trim());
      } else if (rawHref.startsWith('mailto:')) {
        emails.add(rawHref.replace(/^mailto:/i, '').split('?')[0].trim());
      } else {
        const href = safeUrl(rawHref);
        if (!href) return;
        for (const sp of socialPatterns) {
          if (sp.re.test(href) && !socials.has(href)) {
            socials.set(href, { platform: sp.name, url: href });
          }
        }
      }
    });

    // Regex fallback for emails & phone numbers in visible text
    const emailMatches = fullText.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || [];
    emailMatches.slice(0, 15).forEach((e) => emails.add(e));

    const phoneMatches = fullText.match(/(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}/g) || [];
    phoneMatches.slice(0, 15).forEach((p) => phones.add(p.trim()));

    return {
      stats: {
        wordCount,
        readingTimeMinutes,
        headingCount: headings.length,
        h1Count: headings.filter((h) => h.level === 1).length,
        sectionCount: sections.length,
        ctaCount: ctas.length,
        formCount: forms.length,
      },
      headings,
      skippedHeadingLevels,
      sections,
      fullTextExcerpt: fullText.slice(0, 25000),
      navigation: {
        header: headerNav,
        footer: footerNav,
      },
      ctas: ctas.slice(0, 50),
      forms,
      contact: {
        phones: Array.from(phones),
        emails: Array.from(emails),
        socials: Array.from(socials.values()),
      },
    };
  }

  // ---------- 3. Extract SEO, Meta, Schema, Links & Tech Stack ----------

  function extractSeoAndSchema(images, copyData) {
    const getMeta = (sel) => document.querySelector(sel)?.getAttribute('content')?.trim() || null;

    const title = cleanText(document.title || '');
    const description = getMeta('meta[name="description"]');
    const keywords = getMeta('meta[name="keywords"]');
    const robots = getMeta('meta[name="robots"]') || getMeta('meta[name="googlebot"]');
    const viewport = getMeta('meta[name="viewport"]');
    const generator = getMeta('meta[name="generator"]');
    const themeColor = getMeta('meta[name="theme-color"]');
    const canonical = safeUrl(document.querySelector('link[rel="canonical"]')?.getAttribute('href'));
    const lang = document.documentElement.getAttribute('lang') || null;
    const charset = document.characterSet || null;

    // Open Graph & Twitter tags
    const openGraph = {};
    document.querySelectorAll('meta[property^="og:"]').forEach((m) => {
      const prop = m.getAttribute('property');
      const content = m.getAttribute('content');
      if (prop && content) openGraph[prop] = content.trim();
    });

    const twitterCard = {};
    document.querySelectorAll('meta[name^="twitter:"], meta[property^="twitter:"]').forEach((m) => {
      const key = m.getAttribute('name') || m.getAttribute('property');
      const content = m.getAttribute('content');
      if (key && content) twitterCard[key] = content.trim();
    });

    // Hreflang / alternates
    const alternates = [];
    document.querySelectorAll('link[rel="alternate"]').forEach((l) => {
      const href = safeUrl(l.getAttribute('href'));
      if (!href) return;
      alternates.push({
        hreflang: l.getAttribute('hreflang') || null,
        type: l.getAttribute('type') || null,
        title: l.getAttribute('title') || null,
        href,
      });
    });

    // JSON-LD Schema Markup
    const jsonLdBlocks = [];
    const detectedSchemaTypes = new Set();

    function collectTypes(obj) {
      if (!obj || typeof obj !== 'object') return;
      if (Array.isArray(obj)) {
        obj.forEach(collectTypes);
        return;
      }
      if (obj['@type']) {
        if (Array.isArray(obj['@type'])) obj['@type'].forEach((t) => detectedSchemaTypes.add(String(t)));
        else detectedSchemaTypes.add(String(obj['@type']));
      }
      if (obj['@graph']) collectTypes(obj['@graph']);
    }

    document.querySelectorAll('script[type="application/ld+json"]').forEach((script, idx) => {
      const raw = (script.textContent || '').trim();
      if (!raw) return;
      try {
        const parsed = JSON.parse(raw);
        collectTypes(parsed);
        jsonLdBlocks.push({
          index: idx + 1,
          valid: true,
          data: parsed,
        });
      } catch (err) {
        jsonLdBlocks.push({
          index: idx + 1,
          valid: false,
          error: err.message,
          raw,
        });
      }
    });

    // Microdata
    const microdata = [];
    document.querySelectorAll('[itemscope][itemtype]').forEach((scope) => {
      // Top-level itemscopes only
      if (scope.parentElement && scope.parentElement.closest('[itemscope]')) return;
      const type = scope.getAttribute('itemtype');
      if (type) detectedSchemaTypes.add(type.split('/').pop());
      const props = {};
      scope.querySelectorAll('[itemprop]').forEach((propEl) => {
        const name = propEl.getAttribute('itemprop');
        const val =
          propEl.getAttribute('content') ||
          propEl.getAttribute('href') ||
          propEl.getAttribute('src') ||
          cleanText(propEl.innerText || propEl.textContent);
        if (name && val) {
          if (props[name]) {
            props[name] = Array.isArray(props[name]) ? [...props[name], val] : [props[name], val];
          } else {
            props[name] = val;
          }
        }
      });
      microdata.push({ type, properties: props });
    });

    // Links Audit (Internal vs External)
    const internalLinks = new Map();
    const externalLinks = new Map();
    const pageHost = window.location.hostname.replace(/^www\./, '');

    document.querySelectorAll('a[href]').forEach((a) => {
      const raw = a.getAttribute('href') || '';
      if (!raw || raw.startsWith('#') || raw.startsWith('javascript:') || raw.startsWith('tel:') || raw.startsWith('mailto:')) {
        return;
      }
      const href = safeUrl(raw);
      if (!href) return;
      let parsedUrl;
      try {
        parsedUrl = new URL(href);
      } catch {
        return;
      }
      const linkHost = parsedUrl.hostname.replace(/^www\./, '');
      const text = cleanText(a.innerText || a.getAttribute('aria-label') || '');
      const rel = a.getAttribute('rel') || '';
      const entry = {
        url: href,
        path: parsedUrl.pathname + parsedUrl.search,
        text: text.slice(0, 80),
        nofollow: /\bnofollow\b/i.test(rel),
      };

      if (linkHost === pageHost) {
        if (!internalLinks.has(parsedUrl.pathname)) {
          internalLinks.set(parsedUrl.pathname, entry);
        }
      } else {
        if (!externalLinks.has(href)) {
          externalLinks.set(href, entry);
        }
      }
    });

    // Tech Stack & Analytics Fingerprints
    const htmlStr = document.documentElement.outerHTML.slice(0, 120000);
    const scriptSrcs = Array.from(document.querySelectorAll('script[src]')).map((s) => s.src).join(' ');
    const linkHrefs = Array.from(document.querySelectorAll('link[href]')).map((l) => l.href).join(' ');
    const techCorpus = `${generator || ''} ${scriptSrcs} ${linkHrefs}`;

    const techChecks = [
      { name: 'WordPress', test: () => /wp-content|wp-includes|WordPress/i.test(techCorpus) },
      { name: 'Elementor', test: () => /elementor/i.test(techCorpus) || Boolean(document.querySelector('.elementor')) },
      { name: 'Divi', test: () => /Divi|et-db|et_pb_/i.test(htmlStr) },
      { name: 'Webflow', test: () => /webflow/i.test(techCorpus) || document.documentElement.hasAttribute('data-wf-site') },
      { name: 'Wix', test: () => /wixstatic|wix\.com/i.test(techCorpus) || /Wix\.com/i.test(generator || '') },
      { name: 'Squarespace', test: () => /squarespace/i.test(techCorpus) },
      { name: 'Shopify', test: () => /cdn\.shopify\.com|Shopify/i.test(techCorpus) },
      { name: 'Next.js', test: () => Boolean(document.getElementById('__NEXT_DATA__')) || /_next\/static/i.test(techCorpus) },
      { name: 'Nuxt', test: () => Boolean(document.getElementById('__NUXT__')) || /_nuxt\//i.test(techCorpus) },
      { name: 'Astro', test: () => /astro/i.test(generator || '') || Boolean(document.querySelector('astro-island')) },
      { name: 'React', test: () => Boolean(document.querySelector('[data-reactroot], #__next')) || /react(\.production|dom)/i.test(techCorpus) },
      { name: 'Tailwind CSS', test: () => /\b(flex|grid|px-\d|py-\d|text-(sm|lg|xl)|bg-\w+-\d{3})\b/.test(document.body?.className || htmlStr.slice(0, 15000)) },
      { name: 'Bootstrap', test: () => /bootstrap/i.test(techCorpus) },
      { name: 'Google Tag Manager', test: () => /googletagmanager\.com\/gtm\.js/i.test(htmlStr) },
      { name: 'Google Analytics (GA4/gtag)', test: () => /googletagmanager\.com\/gtag|google-analytics\.com|G-[A-Z0-9]{6,}/i.test(htmlStr) },
      { name: 'Meta Pixel', test: () => /connect\.facebook\.net|fbq\(/i.test(htmlStr) },
      { name: 'HubSpot', test: () => /js\.hs-scripts\.com|hsforms/i.test(techCorpus) },
      { name: 'Microsoft Clarity', test: () => /clarity\.ms/i.test(htmlStr) },
      { name: 'Hotjar', test: () => /static\.hotjar\.com/i.test(htmlStr) },
      { name: 'Cloudflare', test: () => /cloudflareinsights|cdn-cgi/i.test(htmlStr) },
      { name: 'Google Fonts', test: () => /fonts\.googleapis\.com/i.test(linkHrefs) },
      { name: 'Adobe Fonts (Typekit)', test: () => /use\.typekit\.net/i.test(linkHrefs) },
    ];
    const techStack = techChecks.filter((t) => {
      try {
        return t.test();
      } catch {
        return false;
      }
    }).map((t) => t.name);

    // Automated SEO Health Audit
    const issues = [];
    if (!title) issues.push({ severity: 'high', message: 'Missing <title> tag' });
    else if (title.length < 25) issues.push({ severity: 'medium', message: `Title is short (${title.length} chars; ideal 50–60)` });
    else if (title.length > 65) issues.push({ severity: 'medium', message: `Title may truncate in SERPs (${title.length} chars; ideal 50–60)` });

    if (!description) issues.push({ severity: 'high', message: 'Missing meta description' });
    else if (description.length < 70) issues.push({ severity: 'medium', message: `Meta description is short (${description.length} chars; ideal 120–160)` });
    else if (description.length > 165) issues.push({ severity: 'low', message: `Meta description may truncate (${description.length} chars; ideal 120–160)` });

    if (!canonical) issues.push({ severity: 'medium', message: 'Missing canonical URL (<link rel="canonical">)' });
    if (!lang) issues.push({ severity: 'low', message: 'Missing lang attribute on <html>' });
    if (!openGraph['og:image']) issues.push({ severity: 'medium', message: 'Missing og:image for social link previews' });
    if (jsonLdBlocks.length === 0 && microdata.length === 0) {
      issues.push({ severity: 'medium', message: 'No structured data (JSON-LD / Microdata) detected' });
    }
    if (copyData.stats.h1Count === 0) issues.push({ severity: 'high', message: 'No visible <h1> heading found' });
    else if (copyData.stats.h1Count > 1) issues.push({ severity: 'medium', message: `Multiple <h1> tags found (${copyData.stats.h1Count})` });

    const missingAltImages = images.filter((img) => img.source === 'img' && img.tags.includes('missing-alt'));
    if (missingAltImages.length > 0) {
      issues.push({
        severity: 'medium',
        message: `${missingAltImages.length} <img> element(s) missing alt text`,
      });
    }
    if (copyData.skippedHeadingLevels.length > 0) {
      issues.push({
        severity: 'low',
        message: `Skipped heading levels: ${copyData.skippedHeadingLevels.slice(0, 3).join(', ')}`,
      });
    }

    return {
      title,
      titleLength: title.length,
      description,
      descriptionLength: description ? description.length : 0,
      keywords,
      robots,
      canonical,
      lang,
      charset,
      viewport,
      generator,
      themeColor,
      openGraph,
      twitterCard,
      alternates,
      schema: {
        types: Array.from(detectedSchemaTypes),
        jsonLd: jsonLdBlocks,
        microdata,
      },
      links: {
        internalCount: internalLinks.size,
        externalCount: externalLinks.size,
        internal: Array.from(internalLinks.values()).slice(0, 120),
        external: Array.from(externalLinks.values()).slice(0, 80),
      },
      missingAltCount: missingAltImages.length,
      techStack,
      issues,
    };
  }

  // ---------- 4. Extract Brand & Design System Tokens ----------

  function extractDesignTokens() {
    const bgColors = new Map();
    const textColors = new Map();
    const accentColors = new Map();
    const borderRadii = new Map();
    const boxShadows = new Map();

    function bump(map, key, weight = 1) {
      if (!key) return;
      map.set(key, (map.get(key) || 0) + weight);
    }

    const els = document.querySelectorAll('body, header, nav, main, section, footer, h1, h2, h3, p, a, button, [role="button"], input, article, div');
    const limit = Math.min(els.length, 1400);

    for (let i = 0; i < limit; i++) {
      const el = els[i];
      if (!isVisible(el)) continue;
      const st = window.getComputedStyle(el);
      const tag = el.tagName;

      const bg = rgbToHex(st.backgroundColor);
      if (bg) {
        const isButton = tag === 'BUTTON' || el.getAttribute('role') === 'button' || (tag === 'A' && parseFloat(st.paddingLeft) >= 10);
        if (isButton && !isNeutralColor(bg.r, bg.g, bg.b)) {
          bump(accentColors, bg.hex, 5);
        } else if (!isNeutralColor(bg.r, bg.g, bg.b)) {
          bump(accentColors, bg.hex, 2);
          bump(bgColors, bg.hex, 1);
        } else {
          bump(bgColors, bg.hex, tag === 'BODY' || tag === 'MAIN' || tag === 'SECTION' ? 5 : 1);
        }
      }

      const fg = rgbToHex(st.color);
      if (fg) {
        if (tag === 'A' && !isNeutralColor(fg.r, fg.g, fg.b)) {
          bump(accentColors, fg.hex, 3);
        } else if (['H1', 'H2', 'H3', 'P', 'BODY', 'SPAN'].includes(tag)) {
          bump(textColors, fg.hex, tag === 'H1' || tag === 'BODY' ? 4 : 1);
        }
      }

      const border = rgbToHex(st.borderTopColor);
      if (border && parseFloat(st.borderTopWidth) > 0 && !isNeutralColor(border.r, border.g, border.b)) {
        bump(accentColors, border.hex, 1);
      }

      if (['BUTTON', 'A', 'INPUT', 'SECTION', 'ARTICLE', 'DIV'].includes(tag)) {
        const rad = st.borderRadius;
        if (rad && rad !== '0px' && !rad.includes('%') && rad.split(' ').length === 1) {
          bump(borderRadii, rad, 1);
        }
        const shadow = st.boxShadow;
        if (shadow && shadow !== 'none') {
          bump(boxShadows, shadow, 1);
        }
      }
    }

    const rankMap = (map, max) =>
      Array.from(map.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, max)
        .map(([value, count]) => ({ value, count }));

    // Typography specimens
    function sampleType(selector, label) {
      const el = document.querySelector(selector);
      if (!el) return null;
      const st = window.getComputedStyle(el);
      return {
        role: label,
        fontFamily: st.fontFamily,
        fontSize: st.fontSize,
        fontWeight: st.fontWeight,
        lineHeight: st.lineHeight,
        letterSpacing: st.letterSpacing,
        textTransform: st.textTransform !== 'none' ? st.textTransform : null,
        color: rgbToHex(st.color)?.hex || st.color,
      };
    }

    const typeScale = [
      sampleType('h1', 'H1'),
      sampleType('h2', 'H2'),
      sampleType('h3', 'H3'),
      sampleType('body', 'Body'),
      sampleType('button, a[class*="btn" i], a[class*="button" i]', 'Button / CTA'),
      sampleType('header nav a, nav a', 'Navigation'),
    ].filter(Boolean);

    // Loaded web fonts
    const loadedFonts = new Set();
    if (document.fonts) {
      try {
        document.fonts.forEach((f) => {
          if (f.status === 'loaded' && f.family) {
            loadedFonts.add(f.family.replace(/^["']|["']$/g, ''));
          }
        });
      } catch {
        // ignore
      }
    }

    const fontStylesheets = [];
    document.querySelectorAll('link[rel="stylesheet"][href]').forEach((link) => {
      const href = link.href || '';
      if (/fonts\.googleapis\.com|use\.typekit\.net|fonts\.bunny\.net|cdn\.fonts/i.test(href)) {
        fontStylesheets.push(href);
      }
    });

    // CSS Custom Properties from :root
    const cssVariables = {};
    let varCount = 0;
    try {
      for (const sheet of Array.from(document.styleSheets)) {
        let rules;
        try {
          rules = sheet.cssRules;
        } catch {
          continue; // Cross-origin stylesheet
        }
        if (!rules) continue;
        for (const rule of Array.from(rules)) {
          if (rule.selectorText && /^(:root|html|body)$/i.test(rule.selectorText.trim())) {
            for (let j = 0; j < rule.style.length; j++) {
              const prop = rule.style[j];
              if (prop.startsWith('--') && varCount < 80) {
                const val = rule.style.getPropertyValue(prop).trim();
                if (val && val.length < 120) {
                  cssVariables[prop] = val;
                  varCount++;
                }
              }
            }
          }
        }
      }
    } catch {
      // ignore
    }

    // Body background hex
    const bodyBg = rgbToHex(window.getComputedStyle(document.body).backgroundColor)?.hex || '#FFFFFF';

    return {
      palette: {
        pageBackground: bodyBg,
        accents: rankMap(accentColors, 10),
        backgrounds: rankMap(bgColors, 8),
        text: rankMap(textColors, 8),
      },
      typography: {
        loadedFonts: Array.from(loadedFonts),
        fontStylesheets,
        scale: typeScale,
      },
      surfaces: {
        borderRadii: rankMap(borderRadii, 6),
        boxShadows: rankMap(boxShadows, 4),
      },
      cssVariables,
    };
  }

  // ---------- Assemble Full Payload ----------

  const images = extractImages();
  const copy = extractCopyAndStructure();
  const seo = extractSeoAndSchema(images, copy);
  const design = extractDesignTokens();

  return {
    capturedAt: new Date().toISOString(),
    page: {
      url: window.location.href,
      origin: ORIGIN,
      hostname: window.location.hostname,
      pathname: window.location.pathname,
      title: seo.title,
      viewport: {
        width: window.innerWidth,
        height: window.innerHeight,
      },
    },
    images,
    copy,
    seo,
    design,
  };
})();
