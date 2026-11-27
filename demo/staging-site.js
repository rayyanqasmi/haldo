// A fake "client website" on http://localhost:4000 so you can try Haldo without a real staging site.
// It even sends X-Frame-Options: DENY, like many real sites do, to show the proxy handles it.
const http = require('http');

const page = (title, body) => `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} · Brewline Coffee</title><link rel="stylesheet" href="/site.css"></head>
<body><nav><b>☕ Brewline</b><a href="/">Home</a><a href="/menu">Menu</a><a href="http://localhost:4000/contact">Contact</a></nav>
${body}<footer>© 2026 Brewline Coffee Co.</footer></body></html>`;

const pages = {
  '/': page('Home', `<section class="hero"><h1>Coffee that shows up for you.</h1>
    <p>Small-batch roasts, delivered every two weeks.</p><a class="cta" href="/menu">See the menu</a></section>`),
  '/menu': page('Menu', `<section><h1>Menu</h1><ul><li>House Blend — $14</li><li>Ethiopia Yirgacheffe — $18</li>
    <li>Decaf Colombia — $15</li></ul></section>`),
  '/contact': page('Contact', `<section><h1>Contact</h1><p>hello@brewline.example</p></section>`),
};

const css = `body{margin:0;font-family:Georgia,serif;background:#fbf7f1;color:#2b1d12}
nav{display:flex;gap:18px;padding:16px 28px;background:#2b1d12;color:#fbf7f1}nav a{color:#f3c98b}
.hero{padding:90px 28px;background:linear-gradient(135deg,#6b3e1f,#c47a3a);color:#fff}
.hero h1{font-size:44px;margin:0 0 10px}.cta{display:inline-block;margin-top:14px;padding:12px 20px;background:#fff;color:#6b3e1f;border-radius:8px;text-decoration:none;font-weight:700}
section{padding:28px}footer{padding:28px;color:#8a7766}`;

http
  .createServer((req, res) => {
    const p = new URL(req.url, 'http://x').pathname;
    if (p === '/site.css') {
      res.writeHead(200, { 'content-type': 'text/css' });
      return res.end(css);
    }
    const html = pages[p];
    res.writeHead(html ? 200 : 404, { 'content-type': 'text/html; charset=utf-8', 'x-frame-options': 'DENY' });
    res.end(html || page('Not found', '<section><h1>404</h1></section>'));
  })
  .listen(4000, () => console.log('Demo staging site on http://localhost:4000'));
