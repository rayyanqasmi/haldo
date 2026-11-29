// What the freelancer does decides what the form asks for and what the client reviews.
//
// The rule that protects both sides: the client only pays for files Haldo is holding, and the
// preview is made FROM those same files. No links or "I'll do it later" steps count as the delivery,
// because nothing could make the freelancer follow through once the money has arrived.
//
// kind 'website': the client clicks around the live staging site; the code (a ZIP) unlocks after payment.
// kind 'design' / 'video': images and videos among the final files are shown watermarked; everything unlocks after payment.

const ROLES = {
  developer: {
    label: 'Developer / web designer',
    blurb: 'Websites and web apps: code, WordPress, Shopify, Webflow exports',
    kind: 'website',
    project: 'Acme marketing site',
    staging: { label: 'Staging URL', hint: 'the live preview your client clicks around', placeholder: 'https://acme-staging.vercel.app' },
    finals: {
      title: 'The code',
      hint: "Upload the site as a ZIP: on GitHub, Code → Download ZIP; or your WordPress / Webflow / Shopify theme export. Your client gets exactly this file after paying.",
    },
    notes: 'Admin logins, environment variables, how to edit content…',
  },
  uiux: {
    label: 'UI/UX designer',
    blurb: 'App and web screens, prototypes, design systems',
    kind: 'design',
    project: 'Acme app redesign',
    finals: {
      title: 'The design files',
      hint: 'The screens as PNG / JPG (your client previews these) and the Figma file itself: in Figma, File → Save local copy (.fig).',
    },
    notes: 'Font licences, prototype password, notes for the developers…',
  },
  brand: {
    label: 'Brand / graphic designer',
    blurb: 'Logos, identities, packaging, social graphics',
    kind: 'design',
    project: 'Acme brand identity',
    finals: {
      title: 'The brand files',
      hint: 'Logo boards and mockups as PNG / JPG (your client previews these), plus the logo pack and guidelines (SVG, PDF, ZIP).',
    },
    notes: 'Font names and where to buy them, colour codes, usage rules…',
  },
  photographer: {
    label: 'Photographer',
    blurb: 'Shoots, product photos, events, portraits',
    kind: 'design',
    project: 'Acme product shoot',
    finals: {
      title: 'The photos',
      hint: 'The edited photos as JPG / PNG. Your client sees each one watermarked and downscaled, then gets the full-resolution files after paying.',
    },
    notes: 'Usage rights, credit line…',
  },
  video: {
    label: 'Video editor',
    blurb: 'YouTube, ads, reels, weddings, corporate films',
    kind: 'video',
    project: 'Acme launch film',
    finals: {
      title: 'The video',
      hint: 'The finished video as MP4 / MOV / WebM. Your client watches a watermarked 720p copy of this exact file, then downloads the original after paying.',
    },
    notes: 'Music licence details, export settings…',
  },
  motion: {
    label: 'Motion designer',
    blurb: 'Animation, explainers, logo stings, Lottie',
    kind: 'video',
    project: 'Acme explainer animation',
    finals: {
      title: 'The animation',
      hint: 'The render as MP4 / MOV / WebM (your client watches it watermarked), plus extras like Lottie JSON or transparent versions.',
    },
    notes: 'Plugins used, fonts, render settings…',
  },
  other: {
    label: 'Something else',
    blurb: 'Illustration, 3D, writing, audio…',
    kind: 'design',
    project: 'Acme illustration set',
    finals: {
      title: 'The files',
      hint: 'Include at least one image or video so your client can see what they are paying for. Other files are listed by name and size.',
    },
    notes: 'Licence terms, file formats, anything the client needs to know…',
  },
};

// Older deliveries may have a role that no longer exists.
const roleOf = (h) => ROLES[h.role] || ROLES[{ website: 'developer', design: 'brand', video: 'video' }[h.kind] || 'developer'];

const isMedia = (f) => f.kind === 'image' || f.kind === 'video';
// What the client can look at before paying: watermarked copies of the final files (plus previews from older deliveries).
const shownFiles = (h) => [...(h.finals || []).filter((f) => isMedia(f) && f.wm?.status === 'ready'), ...(h.previews || []).filter((p) => p.wm?.status === 'ready')];

// What has to be in place before the client can pay. The same check guards the pay button and the pay route.
function readiness(h) {
  const R = roleOf(h);
  const finals = h.finals || [];
  const items = [];
  if (R.kind === 'website') {
    items.push({ ok: Boolean(h.stagingUrl), label: 'A live staging URL your client can click around' });
    items.push({ ok: finals.length > 0, label: 'The code uploaded as a file (for example a ZIP)' });
  } else {
    items.push({ ok: finals.length > 0, label: 'The final files uploaded' });
    items.push({ ok: shownFiles(h).length > 0, label: 'At least one image or video among them, so your client can see the work' });
  }
  return { ok: items.every((i) => i.ok), items };
}

module.exports = { ROLES, roleOf, readiness, shownFiles, isMedia };
