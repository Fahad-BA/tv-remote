// TV Remote - server block
// Mount this inside a Node http server's request handler. It expects these helpers from the host file:
// sign, verify, cookies, send, page, readJsonSafe, atomicJson, and the constants DIR and CONFIG.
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
    const TUYA_CLI = process.env.TUYA_CLI || '/path/to/tuya.py';
    const ADB_BIN = process.env.ADB_BIN || 'adb';
    const STICK = process.env.TV_STICK || '192.168.1.50:5555';
        const burst = (code, n) => new Promise((resolve, reject) => execFile('python3', [TUYA_CLI, 'burst', 'tv', code, JSON.stringify(code), String(n)], { timeout: 90000 }, (e, out) => (e || !String(out).includes('"success": true')) ? reject(new Error('tuya')) : resolve()));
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
    const RSTATE_FILE = path.join(DIR, 'remote-state.json');
    const rstate = () => { const s = readJsonSafe(RSTATE_FILE, {}); return { vol: (typeof s.vol === 'number' ? Math.max(0, Math.min(25, s.vol)) : 12), muted: !!s.muted, input: s.input || null, tvOn: (typeof s.tvOn === 'boolean' ? s.tvOn : null) }; };
    let rProbe = null;
    if (rrel === '/tv' && req.method === 'POST') {
      if (!rauthed) return send(res, 401, 'application/json', '{"ok":false}', ROBOTS);
      let body = ''; req.on('data', c => { body += c; if (body.length > 8192) req.destroy(); });
      req.on('end', () => {
        let data = {}; try { data = JSON.parse(body || '{}'); } catch (e) {}
        const run = (args) => new Promise((resolve, reject) => execFile('python3', [TUYA_CLI].concat(args), { timeout: 20000 }, (e, out) => (e || !String(out).includes('"success": true')) ? reject(new Error('tuya')) : resolve()));
        const adb = (args, t) => new Promise((resolve, reject) => execFile(ADB_BIN, args, { timeout: t || 12000 }, (e) => e ? reject(e) : resolve()));
        const APPS = { app_youtube: 'com.google.android.youtube.tv', app_prime: 'com.amazon.amazonvideo.livingroom', app_thmanyah: 'com.thmanyah.shasha.tv', app_polar: 'com.polartv.app' };
        const NAV = { up: 19, down: 20, left: 21, right: 22, ok: 23, home: 3, back: 4, bsp: 67, enter: 66 };
        const DIGITS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '-/--'];
        const sleep = (ms) => new Promise(r => setTimeout(r, ms));
        const st = rstate();
        const save = () => { try { atomicJson(RSTATE_FILE, st); } catch (e) {} };
        const volStep = async (dir) => { await run(['set', 'tv', dir > 0 ? 'Volume+' : 'Volume-', JSON.stringify(dir > 0 ? 'Volume+' : 'Volume-')]); st.vol = Math.max(0, Math.min(25, st.vol + dir)); st.muted = false; };
        const volSet = async (target) => { target = Math.max(0, Math.min(25, Math.round(Number(target) || 0))); const d = target - st.vol; if (d !== 0) { await burst(d > 0 ? 'Volume+' : 'Volume-', Math.abs(d)); st.vol = target; st.muted = false; } };
        const launchApp = async (key) => { await run(['on', 'tv']); await run(['set', 'tv', 'option', JSON.stringify('hdmi1')]); st.tvOn = true; st.input = 'hdmi1'; await adb(['connect', STICK], 8000).catch(() => {}); await adb(['-s', STICK, 'shell', 'input', 'keyevent', '224'], 8000).catch(() => {}); await adb(['-s', STICK, 'shell', 'monkey', '-p', APPS[key], '-c', 'android.intent.category.LEANBACK_LAUNCHER', '1'], 15000); };
        const execOne = async (input) => {
          if (input === 'off') { await run(['off', 'tv']); st.tvOn = false; }
          else if (input === 'power') { await run(['set', 'tv', 'Power', JSON.stringify('Power')]); if (st.tvOn !== null) st.tvOn = !st.tvOn; }
          else if (input === 'hdmi4' || input === 'hdmi1') { await run(['on', 'tv']); await run(['set', 'tv', 'option', JSON.stringify(input)]); st.tvOn = true; st.input = input; }
          else if (input === 'vol_up') { await volStep(1); }
          else if (input === 'vol_down') { await volStep(-1); }
          else if (input === 'ch_up') { await run(['set', 'tv', 'Channel+', JSON.stringify('Channel+')]); }
          else if (input === 'ch_down') { await run(['set', 'tv', 'Channel-', JSON.stringify('Channel-')]); }
          else if (input === 'mute') { await run(['set', 'tv', 'option', JSON.stringify('mute')]); st.muted = !st.muted; }
          else if (input === 'input') { await run(['set', 'tv', 'option', JSON.stringify('input')]); }
          else if (input === 'menu') { await run(['set', 'tv', 'Menu', JSON.stringify('Menu')]); }
          else if (Object.prototype.hasOwnProperty.call(NAV, input)) { await adb(['connect', STICK], 5000).catch(() => {}); await adb(['-s', STICK, 'shell', 'input', 'keyevent', String(NAV[input])]); }
          else if (input.indexOf('digit_') === 0) { const d = input.slice(6); if (DIGITS.indexOf(d) < 0) return false; await run(['set', 'tv', d, JSON.stringify(d)]); }
          else if (Object.prototype.hasOwnProperty.call(APPS, input)) { await launchApp(input); }
          else if (input.indexOf('vol_set:') === 0) { await volSet(input.slice(8)); save(); }
          else if (input.indexOf('text:') === 0) {
            const enc = input.slice(5).slice(0, 120).replace(/%/g, '%25').replace(/ /g, '%s').replace(/[^A-Za-z0-9\u0600-\u06FF%.,?!@:\/\-_+=]/g, '');
            if (enc) { await adb(['connect', STICK], 5000).catch(() => {}); await adb(['-s', STICK, 'shell', 'input', 'text', enc]); }
          }
          else if (input.indexOf('scene:') === 0) {
            if (input === 'scene:game') { await run(['on', 'tv']); await run(['set', 'tv', 'option', JSON.stringify('hdmi4')]); st.tvOn = true; st.input = 'hdmi4'; save(); return true; }
            const SC = { match: ['app_thmanyah', 18], cinema: ['app_polar', 14], youtube: ['app_youtube', 15] };
            const sc = SC[input.slice(6)]; if (!sc) return false;
            await launchApp(sc[0]); await volSet(sc[1]); save();
          }
          else return false;
          return true;
        };
        (async () => {
          const inputs = Array.isArray(data.inputs) ? data.inputs.map(String).slice(0, 40) : [String(data.input || '')];
          if (inputs.length === 1 && inputs[0].indexOf('calibrate:') === 0) {
            const target = Math.max(0, Math.min(25, parseInt(inputs[0].slice(10), 10) || 0));
            send(res, 200, 'application/json', '{"ok":true,"async":true}', ROBOTS);
            (async () => {
              await burst('Volume-', 25).catch(() => {});
              st.vol = 0; st.muted = false;
              if (target > 0) await burst('Volume+', target).catch(() => {});
              st.vol = target; save();
            })().catch(() => {});
            return;
          }
          for (const inp of inputs) { const ok = await execOne(inp); if (!ok) return send(res, 400, 'application/json', '{"ok":false}', ROBOTS); if (inputs.length > 1) await sleep(70); }
          save();
          return send(res, 200, 'application/json', JSON.stringify({ ok: true, vol: st.vol, muted: st.muted, input: st.input, tvOn: st.tvOn }), ROBOTS);
        })().catch(() => { try { send(res, 502, 'application/json', '{"ok":false}', ROBOTS); } catch (e) {} });
      });
      return;
    }
    if (rrel === '/status' && req.method === 'GET') {
      if (!rauthed) return send(res, 401, 'application/json', '{"ok":false}', ROBOTS);
      const st = rstate();
      const baseObj = { ok: true, vol: st.vol, muted: st.muted, input: st.input, tvOn: st.tvOn };
      if (rProbe && Date.now() - rProbe.at < 5000) return send(res, 200, 'application/json', JSON.stringify(Object.assign({}, baseObj, rProbe.data)), ROBOTS);
      const adbOut = (args, t) => new Promise((resolve, reject) => execFile(ADB_BIN, args, { timeout: t || 9000 }, (e, out) => e ? reject(e) : resolve(String(out || ''))));
      (async () => {
        const data = { stickOnline: false, stickAwake: null, stickVol: null };
        try {
          await adbOut(['connect', STICK], 5000).catch(() => {});
          const pw = await adbOut(['-s', STICK, 'shell', 'dumpsys', 'power'], 7000);
          data.stickOnline = true; data.stickAwake = pw.indexOf('mWakefulness=Awake') >= 0;
          const au = await adbOut(['-s', STICK, 'shell', 'dumpsys', 'audio'], 7000).catch(() => '');
          const m = au.match(/- STREAM_MUSIC:\s[\s\S]{0,600}?Max: (\d+)[\s\S]{0,200}?streamVolume:(\d+)/);
          if (m) data.stickVol = Math.round((parseInt(m[2], 10) / Math.max(1, parseInt(m[1], 10))) * 100);
        } catch (e) {}
        rProbe = { at: Date.now(), data };
        return send(res, 200, 'application/json', JSON.stringify(Object.assign({}, baseObj, data)), ROBOTS);
      })().catch(() => { try { send(res, 200, 'application/json', JSON.stringify(Object.assign({}, baseObj, { stickOnline: false, stickAwake: null, stickVol: null })), ROBOTS); } catch (e) {} });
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
