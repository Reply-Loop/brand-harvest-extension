// Formats extracted site artifacts into AI-ready Markdown briefs, CSS tokens, and clean asset filenames.

export function slugify(text, maxLen = 42) {
  return (text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, maxLen);
}

export function extensionFromMimeOrUrl(contentType, url, fallbackFormat = 'png') {
  const mimeMap = {
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/avif': 'avif',
    'image/gif': 'gif',
    'image/svg+xml': 'svg',
    'image/x-icon': 'ico',
    'image/vnd.microsoft.icon': 'ico',
    'image/bmp': 'bmp',
    'image/tiff': 'tiff',
  };

  if (contentType) {
    const cleanType = contentType.split(';')[0].trim().toLowerCase();
    if (mimeMap[cleanType]) return mimeMap[cleanType];
  }

  if (url && !url.startsWith('data:')) {
    try {
      const path = new URL(url).pathname.toLowerCase();
      const match = path.match(/\.([a-z0-9]{2,5})$/);
      if (match && ['jpg', 'jpeg', 'png', 'webp', 'avif', 'gif', 'svg', 'ico', 'bmp'].includes(match[1])) {
        return match[1] === 'jpeg' ? 'jpg' : match[1];
      }
    } catch {
      // ignore
    }
  }

  const fmt = (fallbackFormat || 'png').toLowerCase();
  if (fmt === 'img') return 'png';
  return fmt === 'jpeg' ? 'jpg' : fmt;
}

export function buildAssetFilename(asset, index, ext, usedNames) {
  const prefix = String(index + 1).padStart(2, '0');
  const roleTag = asset.isLogo ? 'logo' : asset.source;
  const hint =
    slugify(asset.alt, 28) ||
    slugify(asset.context, 24) ||
    (asset.url && !asset.url.startsWith('data:')
      ? slugify(asset.url.split('/').pop().split('?')[0].replace(/\.[a-z0-9]{2,5}$/i, ''), 28)
      : 'asset');
  const dims = asset.width && asset.height ? `-${asset.width}x${asset.height}` : '';

  let base = `${prefix}-${roleTag}-${hint || 'image'}${dims}`;
  let candidate = `${base}.${ext}`;
  let counter = 2;
  while (usedNames.has(candidate)) {
    candidate = `${base}-${counter++}.${ext}`;
  }
  usedNames.add(candidate);
  return candidate;
}

export function buildDesignTokensCss(data) {
  const { design, page } = data;
  const lines = [
    `/* BrandHarvest Extracted Design Tokens */`,
    `/* Source: ${page.url} */`,
    `/* Captured: ${data.capturedAt} */`,
    ``,
    `:root {`,
    `  /* Page & Surface Palette */`,
    `  --brand-bg-page: ${design.palette.pageBackground || '#FFFFFF'};`,
  ];

  (design.palette.accents || []).slice(0, 6).forEach((c, i) => {
    lines.push(`  --brand-accent-${i + 1}: ${c.value};`);
  });
  (design.palette.backgrounds || []).slice(0, 5).forEach((c, i) => {
    lines.push(`  --brand-surface-${i + 1}: ${c.value};`);
  });
  (design.palette.text || []).slice(0, 4).forEach((c, i) => {
    lines.push(`  --brand-text-${i + 1}: ${c.value};`);
  });

  const h1 = design.typography.scale.find((t) => t.role === 'H1');
  const body = design.typography.scale.find((t) => t.role === 'Body');
  if (h1 || body) {
    lines.push(``);
    lines.push(`  /* Typography */`);
    if (h1) lines.push(`  --font-heading: ${h1.fontFamily};`);
    if (body) lines.push(`  --font-body: ${body.fontFamily};`);
  }

  if (design.surfaces.borderRadii.length) {
    lines.push(``);
    lines.push(`  /* Radii */`);
    design.surfaces.borderRadii.slice(0, 4).forEach((r, i) => {
      lines.push(`  --radius-${i + 1}: ${r.value};`);
    });
  }

  const existingVars = Object.entries(design.cssVariables || {});
  if (existingVars.length) {
    lines.push(``);
    lines.push(`  /* Original Site CSS Variables (${existingVars.length} captured) */`);
    existingVars.forEach(([k, v]) => {
      lines.push(`  ${k}: ${v};`);
    });
  }

  lines.push(`}`);
  return lines.join('\n') + '\n';
}

/**
 * Build a comprehensive, clean Markdown dossier tailored for feeding into an LLM
 * to polish a client's brand and redesign their website.
 */
export function buildAiBriefMarkdown(data, selectedAssets = [], options = {}) {
  const include = {
    seo: options.seo !== false,
    copy: options.copy !== false,
    schema: options.schema !== false,
    design: options.design !== false,
    architecture: options.architecture !== false,
    assets: options.assets !== false,
  };

  const md = [];
  md.push(`# Website Brand, Copy & SEO Dossier — ${data.page.hostname}`);
  md.push(``);
  md.push(`> Captured with BrandHarvest on ${data.capturedAt}`);
  md.push(`> **Source URL:** ${data.page.url}`);
  md.push(`> **Use this brief to:** polish brand positioning, improve copy & conversion hierarchy, preserve SEO equity/URLs/schema, and design an upgraded website.`);
  md.push(``);

  // 1. SEO & Metadata
  if (include.seo) {
    const s = data.seo;
    md.push(`## 1. SEO Metadata & Health Audit`);
    md.push(`- **Page Title (${s.titleLength} chars):** ${s.title || '_Missing_'}`);
    md.push(`- **Meta Description (${s.descriptionLength} chars):** ${s.description || '_Missing_'}`);
    md.push(`- **Canonical URL:** ${s.canonical || '_Missing_'}`);
    md.push(`- **Robots:** ${s.robots || 'default (index, follow)'}`);
    md.push(`- **Language:** ${s.lang || '_Unspecified_'}`);
    if (s.keywords) md.push(`- **Meta Keywords:** ${s.keywords}`);
    if (s.techStack.length) md.push(`- **Detected Tech & Tracking:** ${s.techStack.join(', ')}`);
    md.push(`- **Link Profile:** ${s.links.internalCount} unique internal paths · ${s.links.externalCount} external links`);
    md.push(`- **Images Missing Alt Text:** ${s.missingAltCount}`);
    md.push(``);

    if (s.issues.length) {
      md.push(`### SEO & Redesign Opportunities Detected`);
      s.issues.forEach((iss) => {
        md.push(`- **[${iss.severity.toUpperCase()}]** ${iss.message}`);
      });
      md.push(``);
    }

    const ogEntries = Object.entries(s.openGraph || {});
    const twEntries = Object.entries(s.twitterCard || {});
    if (ogEntries.length || twEntries.length) {
      md.push(`### Social / Open Graph & Twitter Tags`);
      ogEntries.forEach(([k, v]) => md.push(`- \`${k}\`: ${v}`));
      twEntries.forEach(([k, v]) => md.push(`- \`${k}\`: ${v}`));
      md.push(``);
    }
  }

  // 2. Brand & Design System
  if (include.design) {
    const d = data.design;
    md.push(`## 2. Current Brand & Visual Design System`);
    md.push(`- **Page Background:** \`${d.palette.pageBackground}\``);
    if (d.palette.accents.length) {
      md.push(`- **Brand / Accent Colors:** ${d.palette.accents.map((c) => `\`${c.value}\``).join(', ')}`);
    }
    if (d.palette.backgrounds.length) {
      md.push(`- **Surface / Neutral Backgrounds:** ${d.palette.backgrounds.map((c) => `\`${c.value}\``).join(', ')}`);
    }
    if (d.palette.text.length) {
      md.push(`- **Text Colors:** ${d.palette.text.map((c) => `\`${c.value}\``).join(', ')}`);
    }
    if (d.typography.loadedFonts.length) {
      md.push(`- **Loaded Web Fonts:** ${d.typography.loadedFonts.join(', ')}`);
    }
    if (d.surfaces.borderRadii.length) {
      md.push(`- **Common Border Radii:** ${d.surfaces.borderRadii.map((r) => `\`${r.value}\``).join(', ')}`);
    }
    md.push(``);

    if (d.typography.scale.length) {
      md.push(`### Typography Scale`);
      md.push(`| Role | Font Family | Size | Weight | Line Height | Color |`);
      md.push(`| --- | --- | --- | --- | --- | --- |`);
      d.typography.scale.forEach((t) => {
        md.push(`| ${t.role} | ${t.fontFamily} | ${t.fontSize} | ${t.fontWeight} | ${t.lineHeight} | \`${t.color}\` |`);
      });
      md.push(``);
    }
  }

  // 3. Copy & Messaging Architecture
  if (include.copy) {
    const c = data.copy;
    md.push(`## 3. Page Copy & Content Hierarchy`);
    md.push(`- **Word Count:** ${c.stats.wordCount} words (~${c.stats.readingTimeMinutes} min read)`);
    md.push(`- **Headings:** ${c.stats.headingCount} total (${c.stats.h1Count} H1)`);
    md.push(``);

    if (c.headings.length) {
      md.push(`### Heading Outline`);
      c.headings.forEach((h) => {
        const indent = '  '.repeat(Math.max(0, h.level - 1));
        md.push(`${indent}- **${h.tag}:** ${h.text}`);
      });
      md.push(``);
    }

    if (c.sections.length) {
      md.push(`### Structured Section Copy`);
      c.sections.forEach((sec, idx) => {
        md.push(`#### Section ${idx + 1}: ${sec.title}`);
        sec.items.forEach((item) => {
          if (/^h[1-6]$/.test(item.type)) {
            md.push(`**${item.type.toUpperCase()}:** ${item.text}`);
          } else if (item.type === 'li') {
            md.push(`- ${item.text}`);
          } else if (item.type === 'blockquote') {
            md.push(`> ${item.text}`);
          } else {
            md.push(item.text);
          }
          md.push(``);
        });
      });
    }
  }

  // 4. Information Architecture, CTAs, Forms & Contact/NAP
  if (include.architecture) {
    const c = data.copy;
    md.push(`## 4. Navigation, Conversion Elements & Contact (NAP)`);

    if (c.contact.phones.length || c.contact.emails.length || c.contact.socials.length) {
      md.push(`### Contact & Social Profiles`);
      if (c.contact.phones.length) md.push(`- **Phones:** ${c.contact.phones.join(', ')}`);
      if (c.contact.emails.length) md.push(`- **Emails:** ${c.contact.emails.join(', ')}`);
      if (c.contact.socials.length) {
        c.contact.socials.forEach((soc) => md.push(`- **${soc.platform}:** ${soc.url}`));
      }
      md.push(``);
    }

    if (c.ctas.length) {
      md.push(`### Calls to Action (CTAs)`);
      c.ctas.slice(0, 25).forEach((cta) => {
        md.push(`- **${cta.text}**${cta.href ? ` → ${cta.href}` : ''} _(in ${cta.context})_`);
      });
      md.push(``);
    }

    if (c.forms.length) {
      md.push(`### Lead Capture Forms`);
      c.forms.forEach((f) => {
        const fieldSummary = f.fields.map((fl) => `${fl.label} (${fl.type}${fl.required ? '*' : ''})`).join(', ');
        md.push(`- **${f.id}** [${f.method}${f.submitText ? ` · CTA: "${f.submitText}"` : ''}]: ${fieldSummary || 'No visible fields'}`);
      });
      md.push(``);
    }

    if (c.navigation.header.length) {
      md.push(`### Header Navigation Links`);
      c.navigation.header.slice(0, 35).forEach((l) => md.push(`- [${l.text}](${l.href})`));
      md.push(``);
    }

    if (c.navigation.footer.length) {
      md.push(`### Footer Links`);
      c.navigation.footer.slice(0, 40).forEach((l) => md.push(`- [${l.text}](${l.href})`));
      md.push(``);
    }

    if (data.seo.links.internal.length) {
      md.push(`### Discovered Internal URLs (Redirect / IA Map)`);
      data.seo.links.internal.slice(0, 60).forEach((l) => {
        md.push(`- \`${l.path}\`${l.text ? ` — ${l.text}` : ''}`);
      });
      md.push(``);
    }
  }

  // 5. Schema Markup
  if (include.schema) {
    const sc = data.seo.schema;
    md.push(`## 5. Structured Data / Schema Markup`);
    if (!sc.jsonLd.length && !sc.microdata.length) {
      md.push(`_No JSON-LD or Microdata schema detected on this page. Consider adding Organization / LocalBusiness / Service / FAQPage JSON-LD on the new site._`);
      md.push(``);
    } else {
      if (sc.types.length) {
        md.push(`- **Detected Schema Types:** ${sc.types.join(', ')}`);
        md.push(``);
      }
      sc.jsonLd.forEach((block) => {
        md.push(`### JSON-LD Block #${block.index}${block.valid ? '' : ' (INVALID JSON)'}`);
        md.push('```json');
        md.push(block.valid ? JSON.stringify(block.data, null, 2) : block.raw);
        md.push('```');
        md.push(``);
      });
      if (sc.microdata.length) {
        md.push(`### Microdata Blocks`);
        md.push('```json');
        md.push(JSON.stringify(sc.microdata, null, 2));
        md.push('```');
        md.push(``);
      }
    }
  }

  // 6. Selected Visual Assets Manifest
  if (include.assets) {
    const assetsToList = selectedAssets.length ? selectedAssets : data.images;
    md.push(`## 6. Visual Assets Manifest (${selectedAssets.length ? `${selectedAssets.length} selected` : `${data.images.length} detected`})`);
    if (!assetsToList.length) {
      md.push(`_No visual assets selected._`);
    } else {
      md.push(`| # | Saved File / Type | Dimensions | Context | Alt / Role | Source URL |`);
      md.push(`| --- | --- | --- | --- | --- | --- |`);
      assetsToList.forEach((a, idx) => {
        const label = a.savedFilename ? `\`images/${a.savedFilename}\`` : `${a.format} (${a.source})`;
        const dims = a.width && a.height ? `${a.width}×${a.height}` : '—';
        const role = `${a.isLogo ? '[LOGO] ' : ''}${a.alt || '_(no alt)_'}`.replace(/\|/g, '\\|');
        const ctx = (a.context || 'page').replace(/\|/g, '\\|');
        const srcUrl = a.source === 'svg' ? 'Inline SVG' : a.url;
        md.push(`| ${idx + 1} | ${label} | ${dims} | ${ctx} | ${role} | ${srcUrl} |`);
      });
    }
    md.push(``);
  }

  return md.join('\n');
}
