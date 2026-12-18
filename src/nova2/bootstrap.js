// NOVA 2.0 bootstrap (classic script, loaded after the existing app). Everything here is additive:
// if any part fails, NOVA keeps working exactly like 1.x (clean avatar-unavailable state, legacy voice path, legacy chat flow).
(function () {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const NOVA2 = window.NOVA2 = { version: '2.0.0-dev', ready: false };

  // Runtime error capture (NOVA 2.0 files only) + one-tap diagnostics. Nothing here can throw into the app.
  NOVA2.errors = [];
  const record = (kind, msg, src) => { NOVA2.errors.push({ t: new Date().toISOString(), kind, msg: String(msg).slice(0, 300), src }); if (NOVA2.errors.length > 50) NOVA2.errors.shift(); };
  const ours = x => /\/(src|vendor)\//.test(String(x || ''));
  window.addEventListener('error', e => { if (ours(e.filename)) record('error', e.message, e.filename); });
  window.addEventListener('unhandledrejection', e => { const r = e.reason; if (ours(r && r.stack)) record('rejection', (r && r.message) || r); });
  NOVA2.diagnostics = () => {
    const a = NOVA2.avatarCtl && NOVA2.avatarCtl.status;
    return { version: NOVA2.version, ua: navigator.userAgent, importMap: NOVA2.importMapReady || null, speechEngine: NOVA2.speech ? NOVA2.speech.engine : null,
      voice: NOVA2.voice ? NOVA2.voice.status : null, avatar: a ? { phase: a.phase, message: a.message, model: a.model } : null,
      quality: NOVA2.avatarCtl ? NOVA2.avatarCtl.settings.quality : null, errors: NOVA2.errors };
  };

  async function ensureImportMap() {
    if (NOVA2.importMapReady) return;

    const script = document.querySelector('script[type="importmap"]');
    if (!script) throw new Error('Required static import map is missing');

    let imports;
    try {
      imports = JSON.parse(script.textContent || '{}').imports || {};
    } catch {
      throw new Error('Static import map contains invalid JSON');
    }

    if (!imports.three || !imports['@pixiv/three-vrm']) {
      throw new Error('Static import map is missing required Three.js modules');
    }

    NOVA2.importMapReady = 'document';
  }

  function css() {
    const st = document.createElement('style');
    st.textContent = `
/* Full-screen avatar: a fixed full-viewport layer behind the NOVA UI. Hidden (but sized) until a real model is ready. */
#avatarLayer{position:fixed;left:0;top:0;width:100vw;height:100vh;height:100dvh;z-index:0;pointer-events:none;overflow:hidden;visibility:hidden;background:radial-gradient(120% 80% at 50% 35%,#16304f 0%,#0a1424 55%,#050a14 100%)}
#avatarLayer .avatar3d{position:absolute;left:0;top:0;width:100%;height:100%;display:block;pointer-events:none}
#avatarLayer .avatar3d[hidden]{display:none}
#avatarLayer::after{content:'';position:absolute;left:0;top:0;right:0;bottom:0;background:linear-gradient(to bottom,#050a1400 var(--fade-a,72%),#050a14 var(--fade-b,84%));pointer-events:none}
#avatarLayer::before{content:'';position:absolute;left:0;right:0;top:0;height:16%;background:linear-gradient(to bottom,#050a14c0,#050a1400);z-index:1;pointer-events:none}
body.avatar-live #avatarLayer{visibility:visible}
body.avatar-live header,body.avatar-live main{position:relative;z-index:2;background:transparent}
body.avatar-live #coreStage{background:transparent;pointer-events:none;min-height:0}
@media (max-height:480px){#coreStage{min-height:96px}body.avatar-live #coreStage{min-height:0}}
#coreStage .avatar-off{position:relative;z-index:2;display:grid;justify-items:center;gap:8px;max-width:min(86vw,360px);padding:16px 18px;text-align:center;color:#cfe9f5;font:13px/1.45 Inter,system-ui,sans-serif;border:1px solid #6fd3f522;border-radius:16px;background:#0b1424d9;pointer-events:auto}
#coreStage .avatar-off[hidden]{display:none}
#coreStage .avatar-off strong{font:600 14px 'Space Grotesk',sans-serif}
#coreStage .avatar-off button{min-height:40px;padding:8px 16px}
#nova2Panel{width:min(100%,560px);margin:6px auto 16px;position:relative;z-index:1;font:13px/1.45 Inter,system-ui,sans-serif;color:#cfe9f5;background:#0b1424cc;border:1px solid #6fd3f522;border-radius:14px;backdrop-filter:blur(8px)}
#nova2Panel>summary{cursor:pointer;list-style:none;padding:9px 14px;display:flex;gap:8px;align-items:center;min-height:40px}
#nova2Panel>summary::-webkit-details-marker{display:none}
#nova2Panel .dot{width:8px;height:8px;border-radius:50%;background:#5cf2cf;flex:none}
#nova2Panel .dot.busy{background:#b69bff;animation:n2p 1s infinite alternate}#nova2Panel .dot.err{background:#ff6984}
@keyframes n2p{to{opacity:.35}}
#nova2Panel .sum{flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#nova2Panel .body{padding:2px 14px 12px;display:grid;gap:10px;max-height:46vh;overflow:auto}
#nova2Panel h4{margin:6px 0 2px;font:600 11px 'Space Grotesk',sans-serif;letter-spacing:.08em;text-transform:uppercase;color:#7fc8e6}
#nova2Panel .kv{display:grid;grid-template-columns:auto 1fr;gap:2px 10px}#nova2Panel .kv b{color:#8fb3c4;font-weight:500}
#nova2Panel ul{margin:0;padding-left:16px}#nova2Panel li.err{color:#ff9aa9}
#nova2Panel .row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
#nova2Panel button,#nova2Panel select{background:#12233a;color:#dff4ff;border:1px solid #6fd3f533;border-radius:10px;padding:8px 12px;min-height:38px;font:inherit}
#nova2Panel input[type=range]{flex:1;min-width:120px}
#nova2Panel .note{color:#8fb3c4;font-size:12px}
#coreStage .av-chip{position:absolute;left:50%;top:10px;transform:translateX(-50%);z-index:3;max-width:90%;padding:7px 14px;border-radius:999px;font:12px/1.3 Inter,system-ui,sans-serif;color:#dff4ff;background:#0b1424d9;border:1px solid #6fd3f533;text-align:center;pointer-events:none}
#coreStage .av-chip.err{border-color:#ff698466;color:#ffc2cc}#coreStage .av-chip[hidden]{display:none}`;
    document.head.appendChild(st);
  }

  function buildUI() {
    const stage = $('#coreStage'); if (!stage) return null;
    const canvas = document.createElement('canvas'); canvas.className = 'avatar3d'; canvas.id = 'avatar3d'; canvas.hidden = true; canvas.style.pointerEvents = 'none'; canvas.style.touchAction = 'auto';
    const layer = document.createElement('div'); layer.id = 'avatarLayer'; layer.setAttribute('aria-hidden', 'true'); layer.appendChild(canvas); document.body.insertBefore(layer, document.body.firstChild);
    canvas.setAttribute('aria-label', 'NOVA 3D avatar');
    const chip = document.createElement('div'); chip.className = 'av-chip'; chip.id = 'avChip'; chip.hidden = true; chip.setAttribute('role', 'status'); stage.appendChild(chip);
    const d = document.createElement('details'); d.id = 'nova2Panel';
    d.innerHTML = `<summary><i class="dot" id="n2dot"></i><span class="sum" id="n2sum">NOVA · ready</span></summary>
<div class="body">
 <div><h4>Agent activity</h4><div class="kv" id="n2act"></div><ul id="n2steps"></ul></div>
 <div><h4>Avatar</h4><div class="note" id="n2av">Starting…</div>
  <div class="row" style="margin-top:6px"><button id="n2load">Load model (.vrm / .glb)</button><button id="n2rm" hidden>Remove</button><button id="n2diag">Copy diagnostics</button>
  <label>Quality <select id="n2q"><option>LOW</option><option>MEDIUM</option><option>HIGH</option></select></label></div>
  <input type="file" id="n2file" accept=".vrm,.glb" hidden></div>
 <div><h4>Voice</h4>
  <div class="row"><label><input type="checkbox" id="n2mute"> Mute NOVA's voice</label><button id="n2stop">Stop speaking</button></div>
  <div class="row"><label><input type="checkbox" id="n2anime"> Anime Voice & expressions</label></div>
  <div class="row"><span>Speed</span><input type="range" id="n2speed" min="0.7" max="1.2" step="0.05"></div>
  <div class="row" id="n2exprow"><span>Expressiveness</span><input type="range" id="n2expr" min="0" max="1" step="0.05"><button id="n2exprst">Default</button></div>
  <div class="note">Voice Switch · Your five selected ElevenLabs voices are saved here. Switch profiles at any time.</div>
  <div class="row"><label for="n2profile">Active voice</label><select id="n2profile"><option value="nova">NOVA · Kurumin (female)</option><option value="luna">LUNA · Anna Kim (female)</option><option value="kael">KAEL · Alan (male)</option><option value="voice1">VOICE 1 · Anime female</option><option value="voice3">VOICE 3 · Anime female</option></select></div>
  <div class="row"><label for="n2voice-nova">NOVA · Kurumin (female)</label><select id="n2voice-nova"><option value="">Choose voice…</option></select></div>
  <div class="row"><label for="n2voice-luna">LUNA · Anna Kim (female)</label><select id="n2voice-luna"><option value="">Choose voice…</option></select></div>
  <div class="row"><label for="n2voice-kael">KAEL · Alan (male)</label><select id="n2voice-kael"><option value="">Choose voice…</option></select></div>
<div class="row"><label for="n2voice-voice1">VOICE 1 · Anime female</label><select id="n2voice-voice1"><option value="">Choose voice…</option></select></div>
<div class="row"><label for="n2voice-voice3">VOICE 3 · Anime female</label><select id="n2voice-voice3"><option value="">Choose voice…</option></select></div>
  <div class="note" id="n2switchnote" role="status" aria-live="polite"></div>
  <div class="note" id="n2vnote"></div></div>
</div>`;
    stage.insertAdjacentElement('afterend', d);
    return { stage, canvas, layer, panel: d };
  }

  function wirePanel(ui) {
    const act = { task: '', step: '', tool: '', provider: '', status: 'idle', done: [], errors: [] };
    const render = () => {
      const kv = [['Task', act.task || '—'], ['Step', act.step || '—'], ['Tool', act.tool || '—'], ['AI provider', act.provider || '—'], ['Status', act.status]];
      $('#n2act').innerHTML = kv.map(([k, v]) => `<b>${k}</b><span>${esc(v)}</span>`).join('');
      $('#n2steps').innerHTML = act.done.map(s => `<li>✓ ${esc(s)}</li>`).join('') + act.errors.map(s => `<li class="err">✗ ${esc(s)}</li>`).join('');
      $('#n2dot').className = 'dot' + (act.status === 'running' ? ' busy' : act.status === 'error' ? ' err' : '');
      $('#n2sum').textContent = act.status === 'running' ? `${act.step || 'Working'}${act.tool ? ' · ' + act.tool : ''}` : (NOVA2.avatarLine || 'NOVA · ready');
    };
    window.addEventListener('nova:agent', e => {
      const d = e.detail;
      if (d.type === 'task_start') { Object.assign(act, { task: d.task.slice(0, 60), step: '', tool: '', status: 'running', done: [], errors: [] }); }
      if (d.type === 'step_start') { act.step = d.step.label; act.tool = d.step.tool; }
      if (d.type === 'step_done') act.done.push(`${d.step.label}${d.step.summary ? ' — ' + d.step.summary : ''}`);
      if (d.type === 'step_error') act.errors.push(`${d.step.label}: ${d.error}`);
      if (d.type === 'provider') act.provider = d.provider + (d.fallback ? ' (fallback)' : '');
      if (d.type === 'done') act.status = d.ok ? 'completed' : d.cancelled ? 'cancelled' : 'error';
      render();
    });
    render();

    // avatar controls
    const av = NOVA2.avatarCtl;
    const setAv = s => {
      $('#n2av').textContent = s.message + (s.model ? ` · ${s.model.name} (${s.model.kind.toUpperCase()}, lip sync: ${s.model.lipSync}${s.model.missing && s.model.missing.length ? '; no ' + s.model.missing.join('/') + ' expression' : ''}${s.model.stats ? '; ' + s.model.stats.triangles.toLocaleString() + ' triangles' : ''})${s.model.warnings && s.model.warnings.length ? ' ⚠ ' + s.model.warnings.join('; ') : ''}` : '');
      $('#n2rm').hidden = !(s.model && s.model.source === 'device');
      const chip = $('#avChip');
      if (chip) { chip.hidden = s.phase !== 'loading'; chip.classList.remove('err'); chip.textContent = s.phase === 'loading' ? s.message : ''; }
      NOVA2.avatarLine = s.phase === 'ready' ? 'NOVA · 3D avatar' : 'NOVA · avatar unavailable';
      render();
    };
    $('#n2q').value = av.settings.quality;
    av.onStatus(setAv);
    $('#n2q').onchange = e => av.setQuality(e.target.value);
    $('#n2load').onclick = () => $('#n2file').click();
    $('#n2file').onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; try { await av.loadFile(f); } catch (err) { window.NOVA_BRIDGE.toast(err.message); } };
    $('#n2rm').onclick = () => av.removeUserModel();
    $('#n2diag').onclick = () => navigator.clipboard.writeText(JSON.stringify(NOVA2.diagnostics(), null, 2)).then(() => window.NOVA_BRIDGE.toast('Diagnostics copied'), () => window.NOVA_BRIDGE.toast('Could not copy'));

    // voice controls
    const vs = NOVA2.voiceSettings, ve = NOVA2.voice;
    $('#n2anime').checked = !!vs.anime;
    $('#n2anime').onchange = e => { vs.setAnime(e.target.checked); };
    $('#n2mute').checked = vs.muted; $('#n2mute').onchange = e => { vs.setMuted(e.target.checked); if (e.target.checked) ve.stop(); };
    $('#n2stop').onclick = () => window.NOVA_BRIDGE.stopSpeech();
    $('#n2speed').value = vs.speed; $('#n2speed').oninput = e => vs.setSpeed(e.target.value);
    $('#n2expr').value = vs.expressiveness == null ? 0.4 : vs.expressiveness; $('#n2expr').oninput = e => vs.setExpressiveness(e.target.value);
    $('#n2exprst').onclick = () => { vs.setExpressiveness(null); $('#n2expr').value = 0.4; };
    const profileNames = { nova: 'NOVA · Kurumin (female)', luna: 'LUNA · Anna Kim (female)', kael: 'KAEL · Alan (male)', voice1: 'VOICE 1 · Anime female', voice3: 'VOICE 3 · Anime female' };
    const profileSelects = Object.keys(profileNames).map(profile => $(`#n2voice-${profile}`));
    const caps = () => {
      const c = ve.capabilities();
      $('#n2speed').disabled = !c.speed;
      $('#n2expr').disabled = !c.expressiveness;
      $('#n2exprst').disabled = !c.expressiveness;
      $('#n2profile').disabled = !c.voiceSelect;
      for (const select of profileSelects) select.disabled = !c.voiceSelect;
      $('#n2vnote').textContent = c.expressiveness
        ? 'Choose voices from your ElevenLabs account. Each profile saves its own voice. Expressiveness adjusts supported voice settings.'
        : 'The Somali voice provider does not support voice selection, speed or expressiveness. Your saved ElevenLabs profiles are preserved.';
    };
    caps(); panelObserve(caps);
    $('#n2profile').value = vs.activeProfile;
    $('#n2profile').onchange = e => {
      if (vs.selectProfile(e.target.value)) {
        $('#n2switchnote').textContent = `${profileNames[vs.activeProfile]} is now active.`;
      }
    };
    ve.listVoices().then(v => {
      const warning = ve.voiceListWarning;
      for (const profile of Object.keys(profileNames)) {
        const select = $(`#n2voice-${profile}`);
        const savedId = vs.profiles[profile] || '';
        const entries = [...v];
        const savedAvailable = !savedId || entries.some(x => x.id === savedId);
        if (savedId && !savedAvailable) {
          entries.unshift({ id: savedId, label: 'Previously saved voice — not in current account list' });
        }
        select.innerHTML = '<option value="">Choose voice…</option>' +
          entries.map(x => `<option value="${esc(x.id)}">${esc(x.label || x.name || x.id)}</option>`).join('');
        select.value = savedId;
        select.onchange = e => {
          vs.setProfileVoice(profile, e.target.value);
          $('#n2switchnote').textContent = e.target.value
            ? `${profileNames[profile]} voice saved.`
            : `${profileNames[profile]} voice cleared.`;
        };
      }
      $('#n2profile').value = vs.activeProfile;
      if (warning) {
        $('#n2switchnote').textContent = warning + ' Check the server connection or ElevenLabs API key.';
      } else if (!v.length) {
        $('#n2switchnote').textContent = 'No account voices were returned. Check your ElevenLabs account and API key.';
      } else {
        $('#n2switchnote').textContent = `${v.length} ElevenLabs voices loaded. Choose a voice for each profile, then switch using Active voice.`;
      }
    }).catch(() => {
      $('#n2switchnote').textContent = 'Could not load voices. Check your connection and try again.';
    });
  }
  function panelObserve(fn) { // re-evaluate capabilities when the provider setting changes
    let last = window.NOVA_BRIDGE.getCfg().ttsProvider;
    setInterval(() => { const n = window.NOVA_BRIDGE.getCfg().ttsProvider; if (n !== last) { last = n; fn(); } }, 1500);
  }

  async function init() {
    if (!window.NOVA_BRIDGE) return console.warn('[NOVA2] bridge missing; staying in 1.x mode');
    const bridge = window.NOVA_BRIDGE;
    try {
      const [{ AgentCore }, { AudioManager }, { VoiceSettings }, { VoiceEngine }, { NovaSpeechRecognition }] = await Promise.all([
        import('/src/agent/AgentCore.js'), import('/src/voice/AudioManager.js'), import('/src/voice/VoiceSettings.js'), import('/src/voice/VoiceEngine.js'), import('/src/voice/SpeechRecognition.js')]);
      const audio = new AudioManager(); audio.installUnlock();
      const voiceSettings = new VoiceSettings({ bridge });
      NOVA2.voiceSettings = voiceSettings; NOVA2.audio = audio;
      let animeDirector = null;
    try {
      const { AnimeVoiceDirector } = await import('/src/voice/anime/AnimeVoice.js');
      animeDirector = new AnimeVoiceDirector({ settings: voiceSettings });
    } catch (error) {
      console.warn('[NOVA2] Anime voice director unavailable; using standard voice.', error);
    }
    NOVA2.animeDirector = animeDirector;
    NOVA2.voice = new VoiceEngine({ bridge, settings: voiceSettings, audio, director: animeDirector });
      NOVA2.speech = new NovaSpeechRecognition({ lang: bridge.lang() });
      NOVA2.agent = new AgentCore({ bridge });
    } catch (e) { console.warn('[NOVA2] core modules failed, staying in 1.x mode', e); return; }


    // Realtime is optional; legacy voice remains available if import fails.
    let RealtimeVoiceSession = null;
    try {
      ({ RealtimeVoiceSession } = await import('/src/voice/RealtimeVoiceSession.mjs'));
    } catch (e) {
      console.warn('[NOVA2] Realtime unavailable; keeping legacy voice', e);
    }

    if (RealtimeVoiceSession) {
      let assistantDraft = '';
      NOVA2.realtime = new RealtimeVoiceSession({
        apiBase: bridge.apiBase(),
        lang: () => bridge.lang(),
        onStatus: status => {
          if (status === 'connecting') bridge.setState('thinking');
          else if (status === 'listening') bridge.setState('listening');
          else if (status === 'thinking') bridge.setState('thinking');
          else if (status === 'speaking') bridge.setState('speaking');
          else if (status === 'tap-to-enable-audio') {
            bridge.toast('Tap the page once to enable audio playback.');
          } else if (status === 'idle' || status === 'stopped-background') {
            assistantDraft = '';
            bridge.voiceStopped();
          } else if (status === 'error') {
            bridge.setState('error');
          }
        },
        onTranscript: (kind, value) => {
          if (kind === 'user') {
            assistantDraft = '';
            bridge.appendMessage('user', value);
          } else if (kind === 'assistant-delta') {
            assistantDraft += value;
            bridge.setTranscript('NOVA: ' + assistantDraft);
          } else if (kind === 'assistant') {
            assistantDraft = '';
            bridge.appendMessage('assistant', value);
          }
        },
        onError: error => {
          bridge.setState('error');
          bridge.toast(error?.message || 'Realtime voice connection failed.');
        }
      });
    }

    // Gemini Live is the preferred Realtime provider when the backend reports it configured.
    let GeminiLiveVoiceSession = null;
    try {
      ({ GeminiLiveVoiceSession } = await import('/src/voice/GeminiLiveVoiceSession.mjs'));
    } catch (e) {
      console.warn('[NOVA2] Gemini Live unavailable; retaining existing Realtime voice', e);
    }

    if (GeminiLiveVoiceSession) {
      let assistantDraft = '';
      NOVA2.geminiLive = new GeminiLiveVoiceSession({
        apiBase: bridge.apiBase(),
        lang: () => bridge.lang(),
        audioManager: NOVA2.audio,
        onStatus: status => {
          if (status === 'connecting') bridge.setState('thinking');
          else if (status === 'listening') bridge.setState('listening');
          else if (status === 'thinking') bridge.setState('thinking');
          else if (status === 'speaking') bridge.setState('speaking');
          else if (status === 'stopped-background' || status === 'idle') {
            assistantDraft = '';
            bridge.voiceStopped();
          } else if (status === 'error') bridge.setState('error');
        },
        onTranscript: (kind, value) => {
          if (kind === 'user') {
            assistantDraft = '';
            bridge.appendMessage('user', value);
          } else if (kind === 'assistant-delta') {
            assistantDraft += value;
            bridge.setTranscript('NOVA: ' + assistantDraft);
          } else if (kind === 'assistant') {
            assistantDraft = '';
            bridge.appendMessage('assistant', value);
          }
        },
        onAssistantResponse: async responseText => {
        if (!NOVA2.geminiLive?.active || !responseText) return;
        try {
          await NOVA2.voice?.speak(responseText, {
            isCurrent: () => !!NOVA2.geminiLive?.active
          });
        } catch (error) {
          try {
            bridge.toast(error?.message || 'Anime Voice could not speak.');
          } catch {}
        }
      },
      onAssistantInterrupt: () => {
        NOVA2.voice?.stop();
      },
      onError: error => {
          bridge.setState('error');
          bridge.toast(error?.message || 'Gemini Live voice connection failed.');
        },
        onRuntimeError: error => {
          try { window.dispatchEvent(new CustomEvent('nova:gemini-runtime-error', { detail: { message: error?.message || 'Gemini Live connection lost.' } })); } catch {}
        },
      });
    }

    // Wait for backend capability flags before selecting a realtime provider.
    // The endpoint exposes booleans only; credentials remain backend-only.
    NOVA2.realtimeProvider = 'checking';
    NOVA2.realtimeProviderReady = fetch(`${bridge.apiBase()}/api/status`, { cache: 'no-store' })
      .then(response => response.ok ? response.json() : null)
      .then(status => {
        const hasGemini = !!(status?.realtimeProviders?.gemini && GeminiLiveVoiceSession && NOVA2.geminiLive);
        const hasOpenAI = !!(NOVA2.realtime && (status?.realtimeProviders?.openai || !status?.realtimeProviders));
        NOVA2.realtimeProvider = hasGemini ? 'gemini' : hasOpenAI ? 'openai' : 'legacy';
        return NOVA2.realtimeProvider;
      })
      .catch(() => {
        NOVA2.realtimeProvider = NOVA2.realtime ? 'openai' : 'legacy';
        return NOVA2.realtimeProvider;
      });

    css();
    const ui = buildUI(); if (!ui) return;
    let AvatarController;
    try { ({ AvatarController } = await import('/src/avatar/AvatarController.js')); }   // pure ES modules, no Three.js yet
    catch (e) { console.warn('[NOVA2] avatar modules failed', e); return; }
    NOVA2.measureInsets = () => {   // CSS px of the full-screen canvas covered by NOVA's header and bottom controls
      const H = ui.layer.clientHeight, hd = document.querySelector('header'), mic = document.getElementById('micBtn');
      const top = hd ? Math.max(0, hd.getBoundingClientRect().bottom) : 0;
      const bottom = mic && mic.offsetParent ? Math.max(0, H - (mic.getBoundingClientRect().top - 62)) : 0; // 62px = collapsed settings bar
      return { top, bottom };
    };
    NOVA2.avatarCtl = new AvatarController({ stage: ui.stage, canvas: ui.canvas, layer: ui.layer, getInsets: NOVA2.measureInsets, audioManager: NOVA2.audio });
    { const vv = document.getElementById('v-voice');
      const sync = () => { const on = !!(vv && vv.classList.contains('on')); document.body.classList.toggle('nova-voice-view', on); if (NOVA2.avatarCtl) NOVA2.avatarCtl.setActive(on); };   // no rendering behind chat/settings pages
      if (vv) new MutationObserver(sync).observe(vv, { attributes: true, attributeFilter: ['class'] });
      sync(); }
    wirePanel(ui);
    NOVA2.ready = true;

    // Heavy part (Three.js + model) starts only when the browser is idle, so chat/voice are never blocked.
    const start = async () => { try { await ensureImportMap(); await NOVA2.avatarCtl.start(); } catch (e) { console.warn('[NOVA2] avatar start failed', e); } };
    (window.requestIdleCallback || (f => setTimeout(f, 800)))(start, { timeout: 3000 });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
