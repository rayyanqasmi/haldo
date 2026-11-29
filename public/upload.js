// Dashboard uploads. For each file:
//   1. ask the server for an upload URL           POST /deliveries/<id>/upload-url
//   2. send the file there (straight to storage on Cloudflare, or to this server locally)
//   3. previews: burn the "PREVIEW · UNPAID" watermark into a copy in this browser and upload it too
//   4. tell the server it's done                   POST /deliveries/<id>/uploaded
(function () {
  var WM_TEXT = 'PREVIEW · UNPAID';
  var BAR_TEXT = 'Preview only · full files unlock after payment';

  function api(id, path, body) {
    return fetch('/deliveries/' + id + '/' + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().catch(function () { return { ok: false, error: 'Server error ' + r.status }; }); });
  }

  function put(url, method, blob, onProgress) {
    return new Promise(function (resolve, reject) {
      var x = new XMLHttpRequest();
      x.open(method || 'PUT', url);
      if ((method || 'PUT') === 'PUT') {
        x.setRequestHeader('x-upsert', 'true');
        x.setRequestHeader('content-type', blob.type || 'application/octet-stream');
      }
      x.upload.onprogress = function (e) { if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total); };
      x.onload = function () {
        if (x.status >= 200 && x.status < 300) return resolve(x.responseText);
        var msg = '';
        try { msg = JSON.parse(x.responseText).error || JSON.parse(x.responseText).message || ''; } catch (e) {}
        reject(new Error(msg || 'upload failed (' + x.status + ')'));
      };
      x.onerror = function () { reject(new Error('upload failed, check your connection and try again')); };
      x.send(blob);
    });
  }

  // Diagonal repeated text + a bar along the bottom, scaled to the frame.
  function drawWatermark(g, w, h) {
    var s = Math.max(w, h);
    var size = Math.max(14, Math.round(s / 34));
    g.save();
    g.translate(w / 2, h / 2);
    g.rotate(-28 * Math.PI / 180);
    g.font = '700 ' + size + 'px system-ui, sans-serif';
    g.textBaseline = 'middle';
    var tw = g.measureText(WM_TEXT).width + size * 2.6;
    var lh = size * 3.2;
    for (var y = -s; y < s; y += lh) {
      var off = ((y / lh) % 2) * tw / 2;
      for (var x = -s - tw; x < s; x += tw) {
        g.fillStyle = 'rgba(0,0,0,.20)';
        g.fillText(WM_TEXT, x + off + 1, y + 1);
        g.fillStyle = 'rgba(255,255,255,.28)';
        g.fillText(WM_TEXT, x + off, y);
      }
    }
    g.restore();
    var bh = Math.max(22, Math.round(h / 22));
    g.fillStyle = 'rgba(11,11,13,.86)';
    g.fillRect(0, h - bh, w, bh);
    g.fillStyle = '#f2f1ec';
    g.font = '500 ' + Math.round(bh * 0.45) + 'px ui-monospace, Consolas, monospace';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(BAR_TEXT, w / 2, h - bh / 2);
    g.textAlign = 'start';
  }

  function fit(w, h, max) {
    var k = Math.min(1, max / w);
    return { w: Math.max(2, Math.round(w * k / 2) * 2), h: Math.max(2, Math.round(h * k / 2) * 2) };
  }

  function watermarkImage(file) {
    return createImageBitmap(file).then(function (bmp) {
      var d = fit(bmp.width, bmp.height, 2000);
      var c = document.createElement('canvas');
      c.width = d.w; c.height = d.h;
      var g = c.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, d.w, d.h);
      g.drawImage(bmp, 0, 0, d.w, d.h);
      drawWatermark(g, d.w, d.h);
      return new Promise(function (res) { c.toBlob(function (b) { res({ blob: b, ext: 'jpg' }); }, 'image/jpeg', 0.85); });
    });
  }

  // Plays the video once (silently) into a canvas with the watermark drawn on every frame, and records it.
  function watermarkVideo(file, onProgress) {
    return new Promise(function (resolve, reject) {
      if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) return reject(new Error("this browser can't watermark video. Use Chrome or Edge on a computer."));
      var v = document.createElement('video');
      v.src = URL.createObjectURL(file);
      v.playsInline = true;
      v.preload = 'auto';
      v.onerror = function () { reject(new Error("couldn't read this video. Export it as MP4 (H.264) and try again.")); };
      v.onloadedmetadata = function () {
        var d = fit(v.videoWidth || 1280, v.videoHeight || 720, 1280);
        var c = document.createElement('canvas');
        c.width = d.w; c.height = d.h;
        var g = c.getContext('2d');
        var stream = c.captureStream(30);
        // Keep the sound without playing it out loud.
        var ac = null;
        try {
          ac = new (window.AudioContext || window.webkitAudioContext)();
          var dest = ac.createMediaStreamDestination();
          ac.createMediaElementSource(v).connect(dest);
          dest.stream.getAudioTracks().forEach(function (t) { stream.addTrack(t); });
        } catch (e) { v.muted = true; }
        var types = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'];
        var type = types.filter(function (t) { return MediaRecorder.isTypeSupported(t); })[0] || '';
        var dur = v.duration && isFinite(v.duration) ? v.duration : 60;
        // Stay under the 50 MB storage limit: about 40 MB for the whole clip.
        var bps = Math.max(400000, Math.min(2500000, Math.floor(40 * 1024 * 1024 * 8 / dur)));
        var rec = new MediaRecorder(stream, { mimeType: type || undefined, videoBitsPerSecond: bps });
        var chunks = [];
        rec.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
        rec.onstop = function () {
          URL.revokeObjectURL(v.src);
          var mt = rec.mimeType || type || 'video/webm';
          resolve({ blob: new Blob(chunks, { type: mt.split(';')[0] }), ext: /mp4/.test(mt) ? 'mp4' : 'webm' });
        };
        var draw = function () {
          g.drawImage(v, 0, 0, d.w, d.h);
          drawWatermark(g, d.w, d.h);
          if (onProgress) onProgress(Math.min(1, v.currentTime / dur));
          if (!v.ended) (v.requestVideoFrameCallback ? v.requestVideoFrameCallback(draw) : requestAnimationFrame(draw));
        };
        v.onended = function () { setTimeout(function () { rec.stop(); }, 150); };
        rec.start(1000);
        if (ac && ac.resume) ac.resume().catch(function () {});
        // If the browser blocks playing with sound, record without sound rather than failing.
        v.play().then(draw, function () {
          v.muted = true;
          v.play().then(draw, function (e) { reject(new Error('the video could not play: ' + e.message)); });
        });
      };
    });
  }

  window.__haldoWatermark = { image: watermarkImage, video: watermarkVideo }; // for tests

  document.querySelectorAll('.drop').forEach(function (z) {
    var input = z.querySelector('input'), prog = z.querySelector('.prog');
    var id = z.dataset.id, slot = z.dataset.slot;
    var say = function (t) { prog.textContent = t; };

    function one(f) {
      return api(id, 'upload-url', { slot: slot, name: f.name, size: f.size, type: f.type }).then(function (r) {
        if (!r.ok) throw new Error(r.error || 'upload failed');
        var name = r.name;
        return put(r.url, r.method, f, function (k) { say(f.name + ' · uploading ' + Math.round(k * 100) + '%'); })
          .then(function () {
            if (!r.watermark) return null;
            say(f.name + ' · adding the watermark' + (r.watermark === 'video' ? ' (plays through once, keep this tab open)…' : '…'));
            var job = r.watermark === 'video'
              ? watermarkVideo(f, function (k) { say(f.name + ' · watermarking ' + Math.round(k * 100) + '% (keep this tab open)'); })
              : watermarkImage(f);
            return job.then(function (wm) {
              var wmName = name + '.' + wm.ext;
              return api(id, 'upload-url', { slot: 'preview-wm', name: wmName, size: wm.blob.size, type: wm.blob.type }).then(function (r2) {
                if (!r2.ok) throw new Error(r2.error || 'watermark upload failed');
                return put(r2.url, r2.method, wm.blob, function (k) { say(f.name + ' · uploading watermarked copy ' + Math.round(k * 100) + '%'); }).then(function () { return r2.name; });
              });
            });
          })
          .then(function (wmFile) {
            if (r.finalize === false) return;
            return api(id, 'uploaded', { slot: slot, name: name, wmFile: wmFile }).then(function (r3) { if (!r3.ok) throw new Error(r3.error || 'upload failed'); });
          });
      });
    }

    function send(list) {
      var fl = [].slice.call(list), i = 0;
      if (!fl.length) return;
      window.__uploading = true;
      (function next() {
        if (i >= fl.length) return location.reload();
        var f = fl[i++];
        one(f).then(next, function (e) { say(f.name + ': ' + e.message); window.__uploading = false; });
      })();
    }
    input.addEventListener('change', function () { send(input.files); });
    ['dragover', 'dragenter'].forEach(function (e) { z.addEventListener(e, function (ev) { ev.preventDefault(); z.classList.add('over'); }); });
    ['dragleave', 'drop'].forEach(function (e) { z.addEventListener(e, function (ev) { ev.preventDefault(); z.classList.remove('over'); }); });
    z.addEventListener('drop', function (ev) { send(ev.dataTransfer.files); });
  });
})();
