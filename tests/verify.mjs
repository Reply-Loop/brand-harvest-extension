import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { buildZip } from '../lib/zip.js';
import {
  buildAiBriefMarkdown,
  buildAssetFilename,
  buildDesignTokensCss,
  extensionFromMimeOrUrl,
} from '../lib/formatter.js';

const ROOT = path.resolve(import.meta.dirname, '..');

// 1. Verify manifest.json and referenced files exist
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
assert.equal(manifest.manifest_version, 3);
assert.ok(fs.existsSync(path.join(ROOT, manifest.background.service_worker)));
assert.ok(fs.existsSync(path.join(ROOT, manifest.side_panel.default_path)));
for (const iconRel of Object.values(manifest.icons)) {
  const full = path.join(ROOT, iconRel);
  assert.ok(fs.existsSync(full), `Missing icon: ${iconRel}`);
  assert.ok(fs.statSync(full).size > 100, `Icon too small: ${iconRel}`);
}

// 2. Verify JS syntax of all source files
const jsFiles = [
  'background.js',
  'content/extractor.js',
  'lib/zip.js',
  'lib/formatter.js',
  'sidepanel/sidepanel.js',
];
for (const rel of jsFiles) {
  execFileSync(process.execPath, ['--check', path.join(ROOT, rel)], { stdio: 'inherit' });
}

// 3. Test formatter output
const mockData = {
  capturedAt: '2026-12-11T23:45:00.000Z',
  page: {
    url: 'https://acme-dental.example.com/',
    origin: 'https://acme-dental.example.com',
    hostname: 'acme-dental.example.com',
    pathname: '/',
    title: 'Acme Dental — Family Dentistry',
  },
  images: [
    {
      id: 'asset-1',
      url: 'https://acme-dental.example.com/logo.svg',
      source: 'svg',
      format: 'SVG',
      width: 180,
      height: 48,
      alt: 'Acme Dental Logo',
      context: 'header',
      isLogo: true,
      tags: [],
    },
    {
      id: 'asset-2',
      url: 'https://cdn.example.com/hero.webp',
      source: 'bg',
      format: 'WEBP',
      width: 1920,
      height: 1080,
      alt: 'Bright modern dental studio',
      context: 'Hero Section',
      isLogo: false,
      tags: [],
    },
  ],
  copy: {
    stats: { wordCount: 420, readingTimeMinutes: 2, headingCount: 3, h1Count: 1, sectionCount: 1, ctaCount: 1, formCount: 1 },
    headings: [
      { level: 1, tag: 'H1', text: 'Gentle Dentistry for Every Smile' },
      { level: 2, tag: 'H2', text: 'Our Services' },
    ],
    skippedHeadingLevels: [],
    sections: [
      {
        id: 'hero',
        title: 'Gentle Dentistry for Every Smile',
        items: [
          { type: 'h1', text: 'Gentle Dentistry for Every Smile' },
          { type: 'p', text: 'Modern preventive and cosmetic care in Salt Lake City.' },
        ],
      },
    ],
    navigation: {
      header: [{ text: 'Services', href: 'https://acme-dental.example.com/services' }],
      footer: [{ text: 'Privacy', href: 'https://acme-dental.example.com/privacy' }],
    },
    ctas: [{ text: 'Book Appointment', href: 'https://acme-dental.example.com/book', context: 'header' }],
    forms: [
      {
        id: 'contact-form',
        action: '/api/contact',
        method: 'POST',
        submitText: 'Request Visit',
        fields: [{ label: 'Email', name: 'email', type: 'email', required: true }],
      },
    ],
    contact: {
      phones: ['(801) 555-0199'],
      emails: ['hello@acme-dental.example.com'],
      socials: [{ platform: 'Instagram', url: 'https://instagram.com/acmedental' }],
    },
  },
  seo: {
    title: 'Acme Dental — Family Dentistry',
    titleLength: 30,
    description: 'Comprehensive family and cosmetic dentistry in Salt Lake City with same-day appointments.',
    descriptionLength: 89,
    canonical: 'https://acme-dental.example.com/',
    robots: 'index, follow',
    lang: 'en',
    openGraph: { 'og:title': 'Acme Dental' },
    twitterCard: {},
    schema: {
      types: ['Dentist'],
      jsonLd: [{ index: 1, valid: true, data: { '@context': 'https://schema.org', '@type': 'Dentist', name: 'Acme Dental' } }],
      microdata: [],
    },
    links: {
      internalCount: 2,
      externalCount: 1,
      internal: [{ path: '/services', text: 'Services' }],
      external: [{ url: 'https://instagram.com/acmedental' }],
    },
    missingAltCount: 0,
    techStack: ['WordPress', 'Google Tag Manager'],
    issues: [{ severity: 'medium', message: 'Missing og:image for social link previews' }],
  },
  design: {
    palette: {
      pageBackground: '#FFFFFF',
      accents: [{ value: '#1D4ED8', count: 12 }],
      backgrounds: [{ value: '#F8FAFC', count: 8 }],
      text: [{ value: '#0F172A', count: 20 }],
    },
    typography: {
      loadedFonts: ['Plus Jakarta Sans', 'Inter'],
      fontStylesheets: [],
      scale: [{ role: 'H1', fontFamily: 'Plus Jakarta Sans, sans-serif', fontSize: '48px', fontWeight: '700', lineHeight: '56px', color: '#0F172A' }],
    },
    surfaces: {
      borderRadii: [{ value: '12px', count: 10 }],
      boxShadows: [],
    },
    cssVariables: { '--primary': '#1D4ED8' },
  },
};

const brief = buildAiBriefMarkdown(mockData, mockData.images);
assert.ok(brief.includes('# Website Brand, Copy & SEO Dossier — acme-dental.example.com'));
assert.ok(brief.includes('"@type": "Dentist"'));
assert.ok(brief.includes('#1D4ED8'));
assert.ok(brief.includes('Gentle Dentistry for Every Smile'));

const css = buildDesignTokensCss(mockData);
assert.ok(css.includes('--brand-accent-1: #1D4ED8;'));
assert.ok(css.includes('--primary: #1D4ED8;'));

const usedNames = new Set();
const fn1 = buildAssetFilename(mockData.images[0], 0, 'svg', usedNames);
const fn2 = buildAssetFilename(mockData.images[1], 1, extensionFromMimeOrUrl('image/webp', mockData.images[1].url), usedNames);
assert.equal(fn1, '01-logo-acme-dental-logo-180x48.svg');
assert.equal(fn2, '02-bg-bright-modern-dental-studio-1920x1080.webp');

// 4. Test ZIP binary integrity via Python's zipfile module
const zipBytes = buildZip([
  { name: 'brand-kit-acme/AI-BRIEF.md', data: brief },
  { name: 'brand-kit-acme/design-tokens.css', data: css },
  { name: 'brand-kit-acme/images/test.bin', data: new Uint8Array([0, 1, 2, 3, 255, 128, 64]) },
]);
const tmpZip = path.join(ROOT, 'tests', '_tmp_verify.zip');
fs.writeFileSync(tmpZip, zipBytes);

try {
  const pyCheck = execFileSync(
    'python3',
    [
      '-c',
      `
import zipfile, sys
with zipfile.ZipFile(sys.argv[1], 'r') as zf:
    bad = zf.testzip()
    assert bad is None, f"CRC mismatch on {bad}"
    names = zf.namelist()
    assert len(names) == 3, names
    assert zf.read('brand-kit-acme/images/test.bin') == bytes([0, 1, 2, 3, 255, 128, 64])
    assert 'Acme Dental' in zf.read('brand-kit-acme/AI-BRIEF.md').decode('utf-8')
print('ZIP CRC32 & integrity verified:', names)
`,
      tmpZip,
    ],
    { encoding: 'utf8' }
  );
  console.log(pyCheck.trim());
} finally {
  fs.unlinkSync(tmpZip);
}

console.log('ALL CHECKS PASSED');
