# BrandHarvest — Chrome Extension for Designers, SEOs & Brand Strategists

Extract selectable images, inline SVGs, CSS background assets, structured page copy, meta tags, schema markup, and brand design tokens from any webpage — packaged cleanly to feed directly into AI while polishing a brand and rebuilding a site.

## Features

- **Visual Asset Extractor with Selection Toggles**
  - Captures `<img>` (highest-res `srcset` + lazy-load `data-src`), `<picture>`, CSS `background-image`, inline `<svg>` logos/icons, video posters, favicons, and `og:image` / `twitter:image`.
  - Filter by **All**, **Photos / ≥300px**, **Logos & SVGs**, **CSS BGs**, **Meta / OG**, **Selected Only**, keyword search, and a **Hide <48px** toggle.
  - Bulk toggles: **Select visible**, **Smart pick** (auto-selects logos, OG images, and large visuals), **Invert**, and **Clear**.
  - Downloads selected assets via the MV3 background service worker (bypassing page CORS) with readable filenames inside a single `.zip`.
- **Copy & Information Architecture**
  - Heading hierarchy (`H1–H6`), section-by-section structured copy, header/footer navigation links, CTA buttons, lead-capture form fields, and Contact/NAP/Social profiles.
- **SEO & Schema Markup**
  - Title & meta description with length badges, canonical URL, robots, Open Graph & Twitter Card tags, parsed **JSON-LD** & **Microdata** schema blocks, automated SEO health issues, internal/external URL maps (for 301 redirect planning), and CMS/analytics tech stack detection.
- **Brand & Design Tokens**
  - Click-to-copy color palette swatches (accents, surfaces, text), typography scale & loaded Google/Adobe fonts, border-radius patterns, `:root` CSS custom properties, and ready-to-use `design-tokens.css`.
- **AI-Ready Export Studio**
  - **Copy AI Brief**: One-click Markdown dossier (`AI-BRIEF.md`) with selectable sections and token estimate, ready to paste into Claude, Gemini, or ChatGPT.
  - **Save Kit (.zip)**: Bundles `AI-BRIEF.md`, `site-audit.json`, `schema-markup.json`, `design-tokens.css`, `images-manifest.json`, and your selected images in `images/`.

## Install in Google Chrome (Developer Mode)

1. Open Google Chrome and navigate to `chrome://extensions`.
2. Toggle **Developer mode** ON in the top-right corner.
3. Click **Load unpacked** and select this folder (`brand-harvest-extension`).
4. Pin **BrandHarvest** to your Chrome toolbar, open any website, and click the icon to launch the Side Panel (or click the pop-out icon for a full-width tab).
