// What the freelancer does decides what the form asks for, what the client reviews,
// and what unlocks after payment. `kind` picks the client preview: a live site, an image gallery or a video player.
//
// finals:  'required'  -> the client can't pay until at least one final file (or a source link) is added
//          'optional'  -> extras only (e.g. developers: the repo is the real deliverable)
// source:  a link sealed until payment. `match` restricts which sites are accepted.

const ROLES = {
  developer: {
    label: 'Developer',
    blurb: 'Websites, web apps, Shopify or WordPress builds',
    kind: 'website',
    project: 'Acme marketing site',
    staging: { label: 'Staging URL', hint: 'the live preview your client clicks around', placeholder: 'https://acme-staging.vercel.app' },
    github: true,
    source: null,
    finals: {
      need: 'optional',
      title: 'Extra files (optional)',
      hint: 'The repo already transfers on payment. Add docs, a database export or design assets if the client needs them.',
    },
    checklist: "Transfer the Vercel / Netlify project to the client's team\nPoint the domain's DNS at the client's account\nRemove my access from hosting and the CMS",
    notes: 'Admin login, environment variables, how to edit content…',
  },
  webdesigner: {
    label: 'Web designer',
    blurb: 'Webflow, Framer, Wix or WordPress sites',
    kind: 'website',
    project: 'Acme Webflow site',
    staging: { label: 'Staging URL', hint: 'your Webflow / Framer / WordPress preview link', placeholder: 'https://acme.webflow.io' },
    github: false,
    source: {
      label: 'Site transfer or project link',
      hint: 'optional · Webflow, Framer, Wix or WordPress',
      placeholder: 'https://webflow.com/dashboard/sites/acme/…',
      match: ['webflow.com', 'webflow.io', 'framer.com', 'framer.website', 'wix.com', 'wordpress.com', 'figma.com'],
    },
    finals: {
      need: 'optional',
      title: 'Extra files (optional)',
      hint: 'The site itself is the deliverable. Add the brand assets, copy deck or a how-to-edit PDF if you have them.',
    },
    checklist: "Transfer the site to the client's Webflow / Framer workspace\nConnect the client's domain\nMove the hosting plan to the client's billing",
    notes: 'CMS login, form notification emails, how to publish changes…',
  },
  uiux: {
    label: 'UI/UX designer',
    blurb: 'App and web screens, prototypes, design systems',
    kind: 'design',
    project: 'Acme app redesign',
    previewHint: 'Screens or flows as PNG / JPG. They are shown with a burned-in watermark.',
    github: false,
    source: {
      label: 'Figma file',
      hint: 'sealed until paid',
      placeholder: 'https://www.figma.com/design/…',
      match: ['figma.com'],
      figma: true,
    },
    finals: {
      need: 'required',
      title: 'Unlocks after payment',
      hint: 'Full-resolution exports, the design system, a prototype recording. The Figma link above counts too.',
    },
    checklist: "Move the Figma file to the client's team\nInvite the client's developer to the design system",
    notes: 'Font licences, prototype password, notes for the developers…',
  },
  brand: {
    label: 'Brand / graphic designer',
    blurb: 'Logos, identities, packaging, social graphics',
    kind: 'design',
    project: 'Acme brand identity',
    previewHint: 'Logo boards and mockups as PNG / JPG. They are shown with a burned-in watermark.',
    github: false,
    source: {
      label: 'Source files link',
      hint: 'optional · Figma, Google Drive, Dropbox, Adobe',
      placeholder: 'https://drive.google.com/drive/folders/…',
      match: ['figma.com', 'drive.google.com', 'docs.google.com', 'dropbox.com', 'adobe.com', 'canva.com', 'onedrive.live.com', '1drv.ms', 'box.com'],
    },
    finals: {
      need: 'required',
      title: 'Unlocks after payment',
      hint: 'The logo pack (SVG, PNG, PDF), brand guidelines, social templates.',
    },
    checklist: 'Send the font licence details\nShare the editable source files',
    notes: 'Font names and where to buy them, colour codes, usage rules…',
  },
  photographer: {
    label: 'Photographer',
    blurb: 'Shoots, product photos, events, portraits',
    kind: 'design',
    project: 'Acme product shoot',
    previewHint: 'Edited photos as JPG / PNG. Previews are downscaled and watermarked.',
    github: false,
    source: {
      label: 'Full gallery link',
      hint: 'optional · Google Drive, Dropbox, Pixieset, Pic-Time',
      placeholder: 'https://www.dropbox.com/scl/fo/…',
      match: ['drive.google.com', 'dropbox.com', 'pixieset.com', 'pic-time.com', 'smugmug.com', 'onedrive.live.com', '1drv.ms', 'wetransfer.com', 'we.tl'],
    },
    finals: {
      need: 'required',
      title: 'Unlocks after payment',
      hint: 'Full-resolution edited photos, one by one or as a ZIP.',
    },
    checklist: 'Confirm the usage licence\nDeliver the RAW files if they were part of the deal',
    notes: 'Usage rights, credit line, how long the gallery stays online…',
  },
  video: {
    label: 'Video editor',
    blurb: 'YouTube, ads, reels, weddings, corporate films',
    kind: 'video',
    project: 'Acme launch film',
    previewHint: 'The cut as MP4 / MOV / WebM. It plays at 720p with a burned-in watermark.',
    github: false,
    source: {
      label: 'Project or footage link',
      hint: 'optional · Frame.io, Google Drive, Dropbox',
      placeholder: 'https://drive.google.com/drive/folders/…',
      match: ['frame.io', 'f.io', 'drive.google.com', 'dropbox.com', 'wetransfer.com', 'we.tl', 'onedrive.live.com', '1drv.ms', 'box.com', 'vimeo.com'],
    },
    finals: {
      need: 'required',
      title: 'Unlocks after payment',
      hint: 'The full-quality master (MP4 or ProRes), subtitles (.srt), thumbnails.',
    },
    checklist: 'Share the Premiere / Resolve project\nHand over the music licence',
    notes: 'Music licence details, export settings, where the raw footage lives…',
  },
  motion: {
    label: 'Motion designer',
    blurb: 'Animation, explainers, logo stings, Lottie',
    kind: 'video',
    project: 'Acme explainer animation',
    previewHint: 'The render as MP4 / MOV / WebM. It plays at 720p with a burned-in watermark.',
    github: false,
    source: {
      label: 'Project files link',
      hint: 'optional · After Effects or Cinema 4D project on Drive / Dropbox',
      placeholder: 'https://www.dropbox.com/scl/fo/…',
      match: ['drive.google.com', 'dropbox.com', 'frame.io', 'f.io', 'wetransfer.com', 'we.tl', 'onedrive.live.com', '1drv.ms', 'box.com', 'lottiefiles.com'],
    },
    finals: {
      need: 'required',
      title: 'Unlocks after payment',
      hint: 'Final renders, transparent versions, Lottie JSON.',
    },
    checklist: 'Share the After Effects project and fonts\nSend the Lottie files to the developer',
    notes: 'Plugins used, fonts, render settings…',
  },
  other: {
    label: 'Something else',
    blurb: 'Illustration, 3D, writing, audio…',
    kind: 'design',
    project: 'Acme illustration set',
    previewHint: 'Images or video of the work. They are shown with a burned-in watermark.',
    github: false,
    source: {
      label: 'Source files link',
      hint: 'optional · any https link (Drive, Dropbox, Notion…)',
      placeholder: 'https://…',
      match: null,
    },
    finals: {
      need: 'required',
      title: 'Unlocks after payment',
      hint: 'The final files your client is paying for.',
    },
    checklist: '',
    notes: 'Licence terms, file formats, anything the client needs to know…',
  },
};

// Older deliveries only have `kind`.
const roleOf = (h) => ROLES[h.role] || ROLES[{ website: 'developer', design: 'brand', video: 'video' }[h.kind] || 'developer'];

// What has to be in place before the client can pay. The same check guards the pay button and the pay route.
function readiness(h) {
  const R = roleOf(h);
  const items = [];
  if (R.kind === 'website') {
    items.push({ ok: Boolean(h.stagingUrl), label: 'A live staging URL your client can click around' });
  } else {
    const previews = h.previews || [];
    const shown = previews.filter((p) => p.wm?.status === 'ready' || p.wm?.status === 'overlay');
    const processing = previews.some((p) => p.wm?.status === 'processing');
    items.push({
      ok: shown.length > 0,
      label: 'At least one watermarked preview for your client to review',
      note: !shown.length && processing ? 'still watermarking…' : '',
    });
  }
  if (R.finals.need === 'required')
    items.push({
      ok: (h.finals || []).length > 0 || Boolean(h.sourceUrl || h.figmaUrl),
      label: `Something that unlocks after payment: final files${R.source ? ` or the ${R.source.label.toLowerCase()}` : ''}`,
    });
  return { ok: items.every((i) => i.ok), items };
}

module.exports = { ROLES, roleOf, readiness };
