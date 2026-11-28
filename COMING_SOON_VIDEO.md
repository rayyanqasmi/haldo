# Haldo: coming soon video kit

Everything needed to make a teaser. Paste it into a chat or hand it to an editor.

---

## 1. The product in one breath
**Haldo: get paid, then hand over.**
Freelancers send one link. The client reviews the real work with a watermark on it, approves and pays. Only then do the repo, the final files and the logins unlock automatically.

## 2. Who it's for
Freelance **developers, web designers, UI/UX designers, brand designers, photographers, video editors and motion designers**, plus small studios.

## 3. The pain (the hook)
The last invoice is the hardest one to collect. Once the client has the repo, the Figma file or the 4K master, the freelancer has no leverage left.

Real lines clients say, which make good hooks:
- "Looks amazing!! Can you push it live today?"
- "Just add me as admin on GitHub so our dev can look around."
- "We need the files without the watermark to show leadership."
- "Finance pays next week." (then nothing)

## 4. The three moments to show
1. **Watermarked preview:** the client clicks around the real site or video with "PREVIEW · UNPAID" across it.
2. **Approve & pay:** they type their name, tick "I approve this work", click **Approve & pay $1,500**.
3. **Unlock:** the watermark fades, the repo transfers, the files unlock, and the lock icons flip to open.

That flow is the whole product. Everything else is supporting detail.

## 5. Taglines (pick one, keep it consistent)
- **Get paid, then hand over.** (main line, used on the website)
- Paid first. Keys second.
- Stop sending the repo and hoping.
- No payment, no handover.
- The last invoice, finally easy.

## 6. Brand

| | |
|---|---|
| **Name** | Haldo. Always capital H, never "HALDO" in body text. |
| **Logo** | A simple key drawn with lines (circle + shaft with two teeth), in lime, next to the word "Haldo" in Space Grotesk Bold |
| **Background** | `#0B0B0D` (near black) |
| **Accent** | `#C6FF3D` (lime). Use it for the one thing that matters in each shot. |
| **Warning / unpaid** | `#FF5C8A` (pink). Use it for "unpaid", "overdue" and the strike-through. |
| **Text** | `#F2F1EC` (off-white), muted `#8D8C95` |
| **Fonts** | **Space Grotesk** (headlines, bold, tight letter-spacing) and **JetBrains Mono** (small labels, timestamps, amounts). Both are free on Google Fonts. |
| **Look** | Dark, clean and plain. Square-ish corners, thin 1px lines, real UI. |

**Avoid** (the founder hates the "AI slop" look): glowing blobs, purple gradients, emoji as icons, everything centered, floating 3D shapes, stock footage of people high-fiving at laptops.

The logo as SVG (stroke it lime `#C6FF3D`):
```svg
<svg viewBox="0 0 24 24" fill="none" stroke="#C6FF3D" stroke-width="2.2" stroke-linecap="round"><circle cx="7.5" cy="12" r="4.5"/><path d="M12 12h10M18 12v4M21.5 12v3"/></svg>
```

## 7. Script: 20-second teaser (vertical 9:16 or 16:9)

| Time | On screen | Text / voice |
|---|---|---|
| 0–3s | A chat bubble pops in: "Looks amazing!! Can you push it live today?" | *(typing sound)* |
| 3–6s | Freelancer replies "Sure, invoice sent 🙏". Then "9 days later…" and "13 days later…" cut in, and the chat ends on **Seen** in pink. | **Sound familiar?** |
| 6–9s | Hard cut to black. The headline types out: "Stop ~~sending the repo~~ and hoping." The strike-through is drawn in pink. | |
| 9–13s | Haldo client page: the site with the "PREVIEW · UNPAID" watermark. The cursor ticks "I approve" and clicks **Approve & pay**. | **Your client pays first.** |
| 13–16s | The watermark fades, and the "Repo → transferred ✓" and "Files unlocked ✓" ticks go lime one by one. | **Then the keys unlock. Automatically.** |
| 16–20s | Key logo + **Haldo** + "Get paid, then hand over." Below it: "Coming soon · Join early access". | **Haldo. Coming soon.** |

## 8. Script: 45-second version
1. **Hook (0–5s):** "Every freelancer has sent the repo before getting paid. Once."
2. **Pain (5–15s):** the chat with growing "days later" gaps, then an overdue invoice card: INV-0142, **22 days overdue** in pink.
3. **Turn (15–20s):** black screen, "What if the client had to pay first?"
4. **Product (20–38s):** three quick beats:
   - **Developer:** a watermarked live site, then pay, then "GitHub repo → client ✓".
   - **Designer:** watermarked logo boards, then pay, then "logo-pack.zip unlocked".
   - **Video editor:** a watermarked cut with a timestamped note "0:42 trim the pause", then pay, then "master.mp4 unlocked".
5. **Close (38–45s):** logo, "Get paid, then hand over.", "Coming soon. Early access at haldo.app"

## 9. Shot list (all real UI, record it from the running app)
Start the app with `start-haldo.cmd` in the Offhand folder, then screen-record at 1920×1080, browser zoom 110–125%.

| Shot | Where |
|---|---|
| Watermarked website preview | Client link of the website delivery: `http://localhost:3000/h/<token>` |
| Approve & pay click | The same page, left panel |
| Unlock / "Paid · thank you" panel | The same page, right after paying (demo mode, no real money) |
| Watermarked video + timestamped notes | The video delivery "Brewline launch film" |
| Freelancer dashboard (quick flash) | `http://dashboard.localhost:3000`: Overview, then the Deliveries list |
| Role picker | Dashboard → New delivery → "What do you do?" (8 roles) |
| Landing page demo | `http://localhost:3000`, the interactive demo under the hero |

Tips: hide the browser bar (full-screen with F11), use a clean demo delivery with a believable client name (e.g. "Brewline Coffee Co."), and never show real emails.

## 10. Sound
- Minimal, modern, a bit tense at the start (the chat), then confident at the unlock.
- SFX: message pop, a soft "click" on Approve & pay, and a satisfying lock-open sound at the unlock moment. That moment is the payoff.
- Voiceover is optional. On-screen text alone works for social.

## 11. Formats
- **9:16 (1080×1920):** TikTok, Reels, Shorts. Keep text inside the middle 80%.
- **16:9 (1920×1080):** X/Twitter, LinkedIn, YouTube, website.
- **1:1 (1080×1080):** optional, for feeds.
- Add captions burned in. Most people watch muted.

## 12. Call to action
- "Coming soon." plus "Join early access at **haldo.app**"
- ⚠️ **The domain haldo.app is not bought yet.** It was free on Nov 20, 2026. Buy it **before** publishing a video that shows the URL, or use "Coming soon" without the URL.
- The early-access form already exists on the website and saves signups (visible at `dashboard…/waitlist`). It only collects emails once the site is online.

## 13. Facts you can say (all true today)
- Works for 8 kinds of freelancers: developer, web designer, UI/UX, brand/graphic, photographer, video editor, motion designer, and others.
- The watermark is burned into design and video previews, so unpaid clients never get a clean copy.
- Clients can leave notes pinned to a timecode on videos.
- GitHub repos transfer to the client automatically when they pay.
- One link per project: the client approves by name and pays with Stripe.
- Pricing: first paid delivery free, then 2% per paid delivery, capped at $25. No monthly plans.

**Don't claim yet:** Vercel/Netlify/domain transfers (manual for now), automatic Figma ownership transfer, or user numbers or testimonials (there are none yet).
