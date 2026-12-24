// TV Remote - server block
// Mount this inside a Node http server's request handler. It expects these helpers from the host file:
// sign, verify, cookies, send, page, readJsonSafe, and the constants DIR and CONFIG.
// IR goes through a tuya.py-style CLI (TUYA_CLI below; see the README Setup section for its contract);
// stick navigation and app launches go over ADB (ADB_BIN and STICK below).
// PIN state: remote-tv.json (pinSalt + sha256(salt+PIN)) on the server only - never commit it.

  // --- TV remote v3 (PIN gate + ADB stick apps, built 2026-12-24) ---
  const rIsRemoteHost = String(req.headers.host || '').startsWith('remote.');
  let rrel = null;
  if (rIsRemoteHost) rrel = url.pathname;
  else if (url.pathname === '/remote' || url.pathname.startsWith('/remote/')) rrel = url.pathname.slice('/remote'.length) || '/';
  if (rrel !== null) {
    const ROBOTS = { 'X-Robots-Tag': 'noindex, nofollow' };
    const rcfg = readJsonSafe(path.join(DIR, 'remote-tv.json'), {});
    const rtok = cookies(req).rauth;
    let rauthed = false;
    if (rtok && verify(rtok)) { try { rauthed = JSON.parse(Buffer.from(rtok.split('.')[0], 'base64url').toString()).r === 1; } catch (e) {} }
    const rfile = (file, type, cache) => { try { const buf = fs.readFileSync(path.join(DIR, file)); return send(res, 200, type, buf, Object.assign({}, ROBOTS, cache ? { 'Cache-Control': 'public, max-age=86400' } : {})); } catch (e) { return send(res, 404, 'text/plain', 'not found', ROBOTS); } };
    if (rrel === '/' && req.method === 'GET') {
      return send(res, 200, 'text/html; charset=utf-8', page(rauthed ? 'remote.html' : 'pin.html'), Object.assign({}, ROBOTS, { 'Cache-Control': 'no-cache' }));
    }
    if (rrel === '/pin' && req.method === 'POST') {
      let body = ''; req.on('data', c => { body += c; if (body.length > 4096) req.destroy(); });
      req.on('end', () => {
        let pin = ''; try { pin = String(JSON.parse(body || '{}').pin || ''); } catch (e) {}
        const hash = crypto.createHash('sha256').update(String(rcfg.pinSalt || '') + pin).digest('hex');
        if (!rcfg.pinHash || hash !== rcfg.pinHash) return send(res, 401, 'application/json', '{"ok":false}', ROBOTS);
        const tok = sign({ r: 1, exp: Date.now() + 180 * 24 * 3600 * 1000 });
        return send(res, 200, 'application/json', '{"ok":true}', Object.assign({}, ROBOTS, { 'Set-Cookie': 'rauth=' + tok + '; Path=/; Max-Age=' + (180 * 24 * 3600) + '; HttpOnly; Secure; SameSite=Lax' }));
      });
      return;
    }
    if (rrel === '/tv' && req.method === 'POST') {
      if (!rauthed) return send(res, 401, 'application/json', '{"ok":false}', ROBOTS);
      let body = ''; req.on('data', c => { body += c; if (body.length > 4096) req.destroy(); });
      req.on('end', () => {
        let input = ''; try { input = String(JSON.parse(body || '{}').input || ''); } catch (e) {}
        // --- Configuration: set these for your own setup (or use env vars) ---
        const TUYA_CLI = process.env.TUYA_CLI || '/path/to/tuya.py';
        const ADB_BIN = process.env.ADB_BIN || 'adb';
        const run = (args) => new Promise((resolve, reject) => execFile('python3', [TUYA_CLI].concat(args), { timeout: 20000 }, (e, out) => (e || !String(out).includes('"success": true')) ? reject(new Error('tuya')) : resolve()));
        const adb = (args, t) => new Promise((resolve, reject) => execFile(ADB_BIN, args, { timeout: t || 12000 }, (e) => e ? reject(e) : resolve()));
        const STICK = process.env.TV_STICK || '192.168.1.50:5555';
        const APPS = { app_youtube: 'com.google.android.youtube.tv', app_prime: 'com.amazon.amazonvideo.livingroom', app_thmanyah: 'com.thmanyah.shasha.tv', app_polar: 'com.polartv.app' };
        const NAV = { up: 19, down: 20, left: 21, right: 22, ok: 23, home: 3, back: 4 };
        const DIGITS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '-/--'];
        (async () => {
          if (input === 'off') { await run(['off', 'tv']); }
          else if (input === 'power') { await run(['set', 'tv', 'Power', JSON.stringify('Power')]); }
          else if (input === 'hdmi4' || input === 'hdmi1') { await run(['on', 'tv']); await run(['set', 'tv', 'option', JSON.stringify(input)]); }
          else if (input === 'vol_up') { await run(['set', 'tv', 'Volume+', JSON.stringify('Volume+')]); }
          else if (input === 'vol_down') { await run(['set', 'tv', 'Volume-', JSON.stringify('Volume-')]); }
          else if (input === 'ch_up') { await run(['set', 'tv', 'Channel+', JSON.stringify('Channel+')]); }
          else if (input === 'ch_down') { await run(['set', 'tv', 'Channel-', JSON.stringify('Channel-')]); }
          else if (input === 'mute') { await run(['set', 'tv', 'option', JSON.stringify('mute')]); }
          else if (input === 'input') { await run(['set', 'tv', 'option', JSON.stringify('input')]); }
          else if (input === 'menu') { await run(['set', 'tv', 'Menu', JSON.stringify('Menu')]); }
          else if (Object.prototype.hasOwnProperty.call(NAV, input)) { await adb(['-s', STICK, 'shell', 'input', 'keyevent', String(NAV[input])]); }
          else if (input.indexOf('digit_') === 0) { const d = input.slice(6); if (DIGITS.indexOf(d) < 0) return send(res, 400, 'application/json', '{"ok":false}', ROBOTS); await run(['set', 'tv', d, JSON.stringify(d)]); }
          else if (Object.prototype.hasOwnProperty.call(APPS, input)) {
            await run(['on', 'tv']); await run(['set', 'tv', 'option', JSON.stringify('hdmi1')]);
            await adb(['connect', STICK], 8000).catch(() => {});
            await adb(['-s', STICK, 'shell', 'input', 'keyevent', '224'], 8000).catch(() => {});
            await adb(['-s', STICK, 'shell', 'monkey', '-p', APPS[input], '-c', 'android.intent.category.LEANBACK_LAUNCHER', '1'], 15000);
          }
          else return send(res, 400, 'application/json', '{"ok":false}', ROBOTS);
          return send(res, 200, 'application/json', '{"ok":true}', ROBOTS);
        })().catch(() => { try { send(res, 502, 'application/json', '{"ok":false}', ROBOTS); } catch (e) {} });
      });
      return;
    }
    if (rrel === '/manifest.webmanifest' && req.method === 'GET') {
      const start = rIsRemoteHost ? '/' : '/remote/';
      const man = { name: 'TV Remote', short_name: 'Remote', lang: 'en', dir: 'ltr', start_url: start, scope: start, display: 'standalone', background_color: '#e9ebef', theme_color: '#eef0f3', icons: [{ src: start + 'icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' }, { src: start + 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' }] };
      return send(res, 200, 'application/manifest+json', JSON.stringify(man), Object.assign({}, ROBOTS, { 'Cache-Control': 'public, max-age=3600' }));
    }
    if (rrel === '/sw.js' && req.method === 'GET') return rfile('remote-sw.js', 'text/javascript', false);
    if (rrel === '/favicon.svg' && req.method === 'GET') return rfile('remote-favicon.svg', 'image/svg+xml', true);
    if (rrel === '/favicon.ico' && req.method === 'GET') return rfile('remote-favicon.ico', 'image/x-icon', true);
    if (rrel === '/apple-touch-icon.png' && req.method === 'GET') return rfile('remote-icon-180.png', 'image/png', true);
    if (rrel === '/icon-192.png' && req.method === 'GET') return rfile('remote-icon-192.png', 'image/png', true);
    if (rrel === '/icon-512.png' && req.method === 'GET') return rfile('remote-icon-512.png', 'image/png', true);
    if (rrel === '/app-thmanyah.png' && req.method === 'GET') return rfile('app-thmanyah.png', 'image/png', true);
    return send(res, 404, 'text/plain', 'not found', ROBOTS);
  }

  // --- Public read-only share: AI Fluency section (token link, built 2026-12-23) ---
  // Token lives in share-ai.json (delete file / change token to revoke).
  // Exposes ONLY: the ai-fluency intro, its 8 lessons (audio + full script)
  // and its quizzes. Quiz submit grades in memory only — nothing is written.
  const SHARE_AI_LESSONS = ['ai-ep1','ai-ep2','ai-ep3','ai-ep4','ai-ep5','ai-ep6','ai-ep7','ai-ep8'];
  const SHARE_AI_QUIZZES = SHARE_AI_LESSONS.concat(['ai-final']);
  const shareMatch = url.pathname.match(/^\/share\/ai-fluency\/([A-Za-z0-9_-]+)(\/.*)?$/);
  if (shareMatch) {
    const ROBOTS = { 'X-Robots-Tag': 'noindex, nofollow' };
    const cfg = readJsonSafe(path.join(DIR, 'share-ai.json'), {});
    const expected = cfg && typeof cfg.token === 'string' ? cfg.token : '';
    let tokenOk = false;
    if (expected) {
      const a = crypto.createHash('sha256').update(shareMatch[1]).digest();
      const b = crypto.createHash('sha256').update(expected).digest();
      tokenOk = crypto.timingSafeEqual(a, b);
    }
    if (!tokenOk) return send(res, 404, 'text/plain', 'not found');
    const rest = shareMatch[2] || '/';
    if (rest === '/') {
      if (req.method !== 'GET') return send(res, 405, 'text/plain', 'method not allowed', ROBOTS);
      return send(res, 200, 'text/html; charset=utf-8', page('share-ai.html'), ROBOTS);
    }
    if (rest === '/api/intro' && req.method === 'GET') {
      const items = (readJsonSafe(path.join(DIR, 'mukhtar.json'), { items: [] }).items || []);
      const it = items.find(x => x.id === 'ai-fluency-intro');
      if (!it) return send(res, 404, 'application/json', '{"ok":false}', ROBOTS);
      return send(res, 200, 'application/json; charset=utf-8', JSON.stringify({ title: it.title || '', summary: it.summary || '', content: it.content || '' }), ROBOTS);
    }
    if (rest === '/api/lessons' && req.method === 'GET') {
      const items = (readJsonSafe(path.join(DIR, 'podcasts.json'), { items: [] }).items || [])
        .filter(i => i.series === 'ai-fluency')
        .map(i => { const id = String(i.file || '').split('/').pop().replace(/\.mp3$/i, ''); return { id, title: i.title || '', dur: i.dur || '', date: i.date || '' }; })
        .filter(x => SHARE_AI_LESSONS.includes(x.id))
        .sort((a, b) => a.id.localeCompare(b.id));
      return send(res, 200, 'application/json; charset=utf-8', JSON.stringify({ items }), ROBOTS);
    }
    const sLesson = rest.match(/^\/api\/lesson\/([A-Za-z0-9_-]+)$/);
    if (sLesson && req.method === 'GET') {
      const id = sLesson[1];
      if (!SHARE_AI_LESSONS.includes(id)) return send(res, 404, 'application/json', '{"ok":false}', ROBOTS);
      const items = (readJsonSafe(path.join(DIR, 'podcasts.json'), { items: [] }).items || []);
      const ep = items.find(i => String(i.file || '').split('/').pop().replace(/\.mp3$/i, '') === id);
      if (!ep) return send(res, 404, 'application/json', '{"ok":false}', ROBOTS);
      const q = readJsonSafe(QUIZZES, {})[id];
      return send(res, 200, 'application/json; charset=utf-8', JSON.stringify({
        episode: id, title: ep.title || '', desc: ep.desc || '', dur: ep.dur || '', date: ep.date || '',
        file: '/share/ai-fluency/' + shareMatch[1] + '/audio/' + id + '.mp3',
        hasQuiz: !!q, total: q ? (q.questions || []).length : 0,
        script: readJsonSafe(SCRIPTS, {})[id] || ''
      }), ROBOTS);
    }
    const sAudio = rest.match(/^\/audio\/(ai-ep[1-8])\.mp3$/);
    if (sAudio && req.method === 'GET') {
      const fp = path.join(DIR, 'podcasts', sAudio[1] + '.mp3');
      if (!fs.existsSync(fp)) return send(res, 404, 'text/plain', 'not found', ROBOTS);
      const st = fs.statSync(fp);
      const range = req.headers.range;
      if (range) {
        const m = /bytes=(\d*)-(\d*)/.exec(range);
        const start = m && m[1] ? parseInt(m[1]) : 0;
        const end = m && m[2] ? parseInt(m[2]) : st.size - 1;
        res.writeHead(206, { 'Content-Type': 'audio/mpeg', 'Content-Range': 'bytes ' + start + '-' + end + '/' + st.size, 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1, 'X-Robots-Tag': 'noindex, nofollow' });
        return fs.createReadStream(fp, { start, end }).pipe(res);
      }
      res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Accept-Ranges': 'bytes', 'Content-Length': st.size, 'X-Robots-Tag': 'noindex, nofollow' });
      return fs.createReadStream(fp).pipe(res);
    }
    const sQuizGet = rest.match(/^\/api\/quiz\/([A-Za-z0-9_-]+)$/);
    if (sQuizGet && req.method === 'GET') {
      if (!SHARE_AI_QUIZZES.includes(sQuizGet[1])) return send(res, 404, 'application/json', '{"ok":false}', ROBOTS);
      return handleQuizGet(res, sQuizGet[1]);
    }
    const sQuizSubmit = rest.match(/^\/api\/quiz\/([A-Za-z0-9_-]+)\/submit$/);
    if (sQuizSubmit && req.method === 'POST') {
      if (!SHARE_AI_QUIZZES.includes(sQuizSubmit[1])) return send(res, 404, 'application/json', '{"ok":false}', ROBOTS);
      return handleShareQuizSubmit(req, res, sQuizSubmit[1]);
    }
    return send(res, 404, 'text/plain', 'not found', ROBOTS);
  }
  if (!authed) return send(res, 200, 'text/html; charset=utf-8', page('login.html'));
  if (url.pathname === '/api/usage') return jsonFile(res, 'usage.json', '{"percent":null,"checkedAt":null,"resetAt":null}');
  if (url.pathname === '/api/tasks') return jsonFile(res, 'data.json', '{"tasks":[],"updatedAt":null}');
  if (url.pathname === '/api/article-request' && req.method === 'POST') return handleArticleRequest(req,res);
  if (url.pathname === '/api/feed') return send(res, 200, 'application/json; charset=utf-8', JSON.stringify(stripBodies(feedData())));
  if (url.pathname === '/api/podcasts') return jsonFile(res, 'podcasts.json', '{"items":[]}');
  if (url.pathname === '/api/quizzes') return send(res, 200, 'application/json; charset=utf-8', JSON.stringify(quizIndex()));
  const quizGet=url.pathname.match(/^\/api\/quiz\/([A-Za-z0-9_-]+)$/);
  if (quizGet && req.method === 'GET') return handleQuizGet(res, quizGet[1]);
  const quizSubmit=url.pathname.match(/^\/api\/quiz\/([A-Za-z0-9_-]+)\/submit$/);
  if (quizSubmit && req.method === 'POST') return handleQuizSubmit(req, res, quizSubmit[1]);
  const lessonGet=url.pathname.match(/^\/api\/lesson\/([A-Za-z0-9_-]+)$/);
  if (lessonGet && req.method === 'GET') return handleLessonGet(res, lessonGet[1]);
  if (url.pathname.startsWith('/podcasts/') && url.pathname.endsWith('.mp3')) {
    const fp = path.join(DIR, 'podcasts', path.basename(url.pathname));
    if (fs.existsSync(fp)) {
      const st = fs.statSync(fp);
      const range = req.headers.range;
      if (range) {
        const m = /bytes=(\d*)-(\d*)/.exec(range);
        const start = m && m[1] ? parseInt(m[1]) : 0;
        const end = m && m[2] ? parseInt(m[2]) : st.size - 1;
        res.writeHead(206, {'Content-Type': 'audio/mpeg', 'Content-Range': 'bytes ' + start + '-' + end + '/' + st.size, 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1});
        return fs.createReadStream(fp, {start, end}).pipe(res);
      }
      res.writeHead(200, {'Content-Type': 'audio/mpeg', 'Accept-Ranges': 'bytes', 'Content-Length': st.size});
      return fs.createReadStream(fp).pipe(res);
    }
  }
  if (url.pathname.startsWith('/videos/') && url.pathname.endsWith('.mp4')) {
    const fp = path.join(DIR, 'videos', path.basename(url.pathname));
    if (fs.existsSync(fp)) {
      const st = fs.statSync(fp);
      const range = req.headers.range;
      if (range) {
        const m = /bytes=(\d*)-(\d*)/.exec(range);
        const start = m && m[1] ? parseInt(m[1]) : 0;
        const end = m && m[2] ? parseInt(m[2]) : st.size - 1;
        res.writeHead(206, {'Content-Type': 'video/mp4', 'Content-Range': 'bytes ' + start + '-' + end + '/' + st.size, 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1});
        return fs.createReadStream(fp, {start, end}).pipe(res);
      }
      res.writeHead(200, {'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Content-Length': st.size});
      return fs.createReadStream(fp).pipe(res);
    }
  }
