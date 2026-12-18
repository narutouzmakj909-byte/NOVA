// Gemini Live speech-to-speech session. The permanent API key stays on the NOVA backend;
// this browser connects only to NOVA's same-origin WebSocket relay.
export class GeminiLiveVoiceSession {
  constructor({
    apiBase,
    lang = () => 'en',
    onStatus = () => {},
    onTranscript = () => {},
    onError = () => {},
    onRuntimeError = () => {},
    onAssistantResponse = null,
    onAssistantInterrupt = () => {},
    WebSocketImpl = (typeof WebSocket !== 'undefined' ? WebSocket : null),
    mediaDevices = (typeof navigator !== 'undefined' ? navigator.mediaDevices : null),
    AudioContextImpl = (typeof AudioContext !== 'undefined' ? AudioContext : null),
    audioManager = null,
    thinkingTimeoutMs = 20000
  } = {}) {
    this.apiBase = apiBase;
    this.lang = lang;
    this.onStatus = onStatus;
    this.onTranscript = onTranscript;
    this.onError = onError;
    this.onRuntimeError = onRuntimeError;
    this.onAssistantResponse = typeof onAssistantResponse === 'function' ? onAssistantResponse : null;
    this.onAssistantInterrupt = onAssistantInterrupt;
    this.WebSocketImpl = WebSocketImpl;
    this.mediaDevices = mediaDevices;
    this.AudioContextImpl = AudioContextImpl;
    this.audioManager = audioManager;
    this.ownsContext = false;
    this.outputElement = null;
    this.outputAnalyser = null;
    this.mediaDestination = null;
    this.audioAttached = false;
    this.turnFinished = false;
    this.ws = null;
    this.stream = null;
    this.context = null;
    this.source = null;
    this.processor = null;
    this.muteGain = null;
    this.active = false;
    this.connecting = false;
    this.stopping = false;
    this.generation = 0;
    this.pendingPcm = new Int16Array(0);
    this.resampleTail = new Float32Array(0);
    this.resamplePosition = 0;
    this.resampleRate = 0;
    this.nextPlayTime = 0;
    this.playing = new Set();
    this.assistantDraft = '';
    this.thinkingTimeoutMs = thinkingTimeoutMs;
    this._thinkingTimer = null;
    this._frameChain = Promise.resolve();
    this._resetDiagnostics();
    this._visibility = () => { if (document.visibilityState === 'hidden') this.stop('background'); };
    this._pagehide = () => this.stop('pagehide');
    this._unlockOutput = async () => {
      try {
        if (this.audioManager?.unlock) await this.audioManager.unlock();
        else if (this.context?.state === 'suspended') await this.context.resume();
        if (this.outputElement && this.outputElement.paused) await this.outputElement.play();
      } catch { /* A later user gesture may unlock playback. */ }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this._visibility);
      document.addEventListener('pointerdown', this._unlockOutput, { passive: true });
      document.addEventListener('keydown', this._unlockOutput);
    }
    if (typeof window !== 'undefined') window.addEventListener('pagehide', this._pagehide);
  }

  // Safe diagnostics: event types, counters, timestamps and sanitized error categories only.
  // Never audio, transcripts, base64 payloads, URLs or credentials.
  _getAudioRoutePlugin() {
    try {
      const c = typeof window !== 'undefined' ? window.Capacitor : null;
      if (c && c.isNativePlatform && c.isNativePlatform() &&
          c.Plugins && c.Plugins.NovaAudioRoute) {
        return c.Plugins.NovaAudioRoute;
      }
    } catch {}
    return null;
  }

  _resetDiagnostics() {
    this.diag = {
      startedAt: 0, setupCompleteAt: 0, lastServerFrameAt: 0, lastAudioInAt: 0,
      framesIn: 0, parseErrors: 0, audioChunksSent: 0, audioChunksReceived: 0,
      turnsCompleted: 0, interruptions: 0, thinkingTimeouts: 0, closeCode: null,
      lastError: '', states: []
    };
  }

  getDiagnostics() { return JSON.parse(JSON.stringify(this.diag)); }

  _note(state) {
    const states = this.diag.states;
    states.push({ s: state, t: Date.now() });
    if (states.length > 40) states.shift();
  }

  _clearThinkingTimer() {
    if (this._thinkingTimer) { clearTimeout(this._thinkingTimer); this._thinkingTimer = null; }
  }

  _armThinkingTimer() {
    this._clearThinkingTimer();
    this._thinkingTimer = setTimeout(() => {
      this._thinkingTimer = null;
      if (!this.active || this.stopping) return;
      this.diag.thinkingTimeouts++;
      this._status('listening');
    }, this.thinkingTimeoutMs);
    this._thinkingTimer.unref?.();
  }

  // Gemini Live delivers JSON as binary frames (Blob in browsers). Decode asynchronously but
  // strictly in arrival order, so Blob.text() latency can never reorder messages.
  _enqueueFrame(data) {
    const generation = this.generation;
    this._frameChain = this._frameChain.then(async () => {
      let raw;
      try {
        if (typeof data === 'string') raw = data;
        else if (data && typeof data.text === 'function') raw = await data.text();
        else if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) raw = new TextDecoder().decode(data);
        else { this.diag.parseErrors++; return; }
        const message = JSON.parse(raw);
        if (message === null || typeof message !== 'object' || Array.isArray(message)) { this.diag.parseErrors++; return; }
        if (generation !== this.generation) return;
        this.diag.framesIn++;
        this.diag.lastServerFrameAt = Date.now();
        this._handleMessage(message);
      } catch {
        this.diag.parseErrors++;
      }
    });
  }

  _status(value) { this._note(value); try { this.onStatus(value); } catch {} }
  _error(error) { this.diag.lastError = String(error?.message || 'error').replace(/[A-Za-z0-9+/=]{40,}/g, '[data]').slice(0, 120); try { this.onError(error); } catch {} }

  _socketUrl() {
    const base = new URL(this.apiBase);
    base.protocol = base.protocol === 'https:' ? 'wss:' : 'ws:';
    base.pathname = '/api/gemini/live';
    base.search = '';
    base.hash = '';
    return base.toString();
  }

  _send(value) {
    if (!this.ws || this.ws.readyState !== this.WebSocketImpl.OPEN) return false;
    // Avoid building an unbounded audio queue when the network cannot keep up.
    if (Number(this.ws.bufferedAmount || 0) > 1024 * 1024) return false;
    try { this.ws.send(JSON.stringify(value)); return true; }
    catch (error) {
      this._error(new Error('Gemini Live message could not be sent.'));
      return false;
    }
  }

  async _waitForSocket(generation) {
    return new Promise((resolve, reject) => {
      const ws = this.ws;
      const timer = setTimeout(() => reject(new Error('Gemini Live connection timed out.')), 15000);
      const cleanup = () => {
        clearTimeout(timer);
        ws.removeEventListener('open', onOpen);
        ws.removeEventListener('error', onError);
        ws.removeEventListener('close', onClose);
      };
      const onOpen = () => { cleanup(); resolve(); };
      const onError = () => { cleanup(); reject(new Error('Could not connect to NOVA Gemini Live relay.')); };
      const onClose = () => { cleanup(); reject(new Error('Gemini Live connection closed during startup.')); };
      if (generation !== this.generation) { cleanup(); reject(new Error('Gemini Live startup was cancelled.')); return; }
      ws.addEventListener('open', onOpen, { once: true });
      ws.addEventListener('error', onError, { once: true });
      ws.addEventListener('close', onClose, { once: true });
    });
  }

  async _waitForSetup(generation) {
    return new Promise((resolve, reject) => {
      const ws = this.ws;
      const timer = setTimeout(() => reject(new Error('Gemini Live setup timed out. The relay did not return setupComplete or an upstream error.')), 18000);
      const cleanup = () => {
        clearTimeout(timer);
        ws.removeEventListener('message', onMessage);
        ws.removeEventListener('close', onClose);
      };
      const onMessage = async event => {
        let message;
        try {
          const data = event.data;
          let raw;
          if (typeof data === 'string') {
            raw = data;
          } else if (data && typeof data.text === 'function') {
            raw = await data.text();
          } else if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) {
            raw = new TextDecoder().decode(data);
          } else {
            return;
          }
          message = JSON.parse(raw);
        } catch {
          return;
        }
        if (generation !== this.generation) return;
        if (message.setupComplete) {
          cleanup();
          resolve();
        } else if (message.error) {
          cleanup();
          const detail = typeof message.error.message === 'string'
            ? message.error.message.slice(0, 500)
            : 'Gemini Live setup failed.';
          const code = typeof message.error.code === 'string'
            ? message.error.code.slice(0, 80)
            : '';
          reject(new Error(code ? `${detail} [${code}]` : detail));
        }
      };
      const onClose = () => {
        cleanup();
        reject(new Error('Gemini Live closed before setup completed.'));
      };
      if (generation !== this.generation) {
        cleanup();
        reject(new Error('Gemini Live startup was cancelled.'));
        return;
      }
      ws.addEventListener('message', onMessage);
      ws.addEventListener('close', onClose, { once: true });
    });
  }

  async start() {
    if (this.active || this.connecting || this.stopping) return;
    if (!this.WebSocketImpl || !this.mediaDevices?.getUserMedia || (!this.AudioContextImpl && !this.audioManager)) {
      throw new Error('This browser does not support Gemini Live microphone audio.');
    }
    this.stopping = false;
    this.connecting = true;
    const generation = ++this.generation;
    const current = () => generation === this.generation && !this.stopping;
    this._resetDiagnostics();
    this.diag.startedAt = Date.now();
    this.audioRoute = this._getAudioRoutePlugin();
    this._status('connecting');

    try {
      try {
        if (this.audioRoute?.setSpeaker) await this.audioRoute.setSpeaker();
      } catch (error) {
        console.warn('[NOVA] Speaker routing unavailable; continuing with default audio route.');
        this.audioRoute = null;
      }
      this.stream = await this.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true }
      });
      if (!current()) throw new Error('Gemini Live startup was cancelled.');

      if (this.audioManager) {
        this.context = this.audioManager.getContext();
        if (!this.context) throw new Error('Audio playback is not available on this device.');
        if (this.context.state === 'suspended') await this.audioManager.unlock();
      } else {
        this.context = new this.AudioContextImpl();
        this.ownsContext = true;
        if (this.context.state === 'suspended') await this.context.resume();
      }
      this.ws = new this.WebSocketImpl(this._socketUrl());
      this.ws.addEventListener('message', event => this._enqueueFrame(event.data));
      this.ws.addEventListener('close', event => {
        this.diag.closeCode = Number.isInteger(event?.code) ? event.code : null;
        if (!this.stopping && (this.active || this.connecting)) {
          const wasConnecting = this.connecting;
          const wasActive = this.active;
          const stopping = this.stop('connection-lost');
          if (wasConnecting) this._error(new Error('Gemini Live connection closed.'));
          else if (wasActive) stopping.then(() => { try { this.onRuntimeError(new Error('Gemini Live connection closed.')); } catch {} });
        }
      });
      await this._waitForSocket(generation);
      if (!current()) throw new Error('Gemini Live startup was cancelled.');

      const lang = this.lang() === 'so' ? 'so' : 'en';
      const setupReady = this._waitForSetup(generation);
      this._send({
        setup: {
          model: 'models/gemini-3.8-live',
          generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Aoede' } } }
          },
          systemInstruction: {
            parts: [{
              text: lang === 'so'
                ? 'You are NOVA, a helpful real-time voice assistant. Speak natural Somali. Understand Somali and English, including mixed speech. Be concise, friendly, and accurate. Never claim to be human.'
                : 'You are NOVA, a helpful real-time voice assistant. Speak natural English. Understand English and Somali. Be concise, friendly, and accurate. Never claim to be human.'
            }]
          },
          inputAudioTranscription: {},
          outputAudioTranscription: {}
        }
      });
      await setupReady;
      this.diag.setupCompleteAt = Date.now();
      if (!current()) throw new Error('Gemini Live startup was cancelled.');

      this._startMicrophone();
      this.active = true;
      this.connecting = false;
      this._status('listening');
    } catch (error) {
      this.connecting = false;
      this.stopping = true;
      await this._dispose();
      this.stopping = false;
      if (generation === this.generation) {
        this._status('error');
        this._error(error);
      }
      throw error;
    }
  }

  _startMicrophone() {
    this.source = this.context.createMediaStreamSource(this.stream);
    this.processor = this.context.createScriptProcessor(2048, 1, 1);
    this.muteGain = this.context.createGain();
    this.muteGain.gain.value = 0;
    this.processor.onaudioprocess = event => {
      if (!this.active || this.stopping || !this.ws || this.ws.readyState !== this.WebSocketImpl.OPEN) return;
      const input = event.inputBuffer.getChannelData(0);
      const pcm = this._toPcm16k(input, this.context.sampleRate);
      const joined = new Int16Array(this.pendingPcm.length + pcm.length);
      joined.set(this.pendingPcm);
      joined.set(pcm, this.pendingPcm.length);
      let offset = 0;
      while (offset + 640 <= joined.length) {
        this._sendAudio(joined.subarray(offset, offset + 640));
        offset += 640;
      }
      this.pendingPcm = joined.slice(offset);
    };
    this.source.connect(this.processor);
    this.processor.connect(this.muteGain);
    this.muteGain.connect(this.context.destination);
  }

  _toPcm16k(input, sampleRate) {
    if (sampleRate === 16000) {
      this.resampleTail = new Float32Array(0);
      this.resamplePosition = 0;
      this.resampleRate = sampleRate;
      const direct = new Int16Array(input.length);
      for (let i = 0; i < input.length; i++) {
        const sample = Math.max(-1, Math.min(1, input[i]));
        direct[i] = sample < 0 ? sample * 32768 : sample * 32767;
      }
      return direct;
    }
    if (this.resampleRate !== sampleRate) {
      this.resampleTail = new Float32Array(0);
      this.resamplePosition = 0;
      this.resampleRate = sampleRate;
    }
    const combined = new Float32Array(this.resampleTail.length + input.length);
    combined.set(this.resampleTail);
    combined.set(input, this.resampleTail.length);
    const ratio = sampleRate / 16000;
    const samples = [];
    let position = this.resamplePosition;
    while (position < combined.length - 1) {
      const left = Math.floor(position);
      const fraction = position - left;
      const a = combined[left];
      const b = combined[left + 1];
      const value = Math.max(-1, Math.min(1, a + (b - a) * fraction));
      samples.push(value < 0 ? value * 32768 : value * 32767);
      position += ratio;
    }
    this.resamplePosition = position - (combined.length - 1);
    this.resampleTail = combined.slice(-1);
    return Int16Array.from(samples);
  }

  _sendAudio(samples) {
    const bytes = new Uint8Array(samples.length * 2);
    const view = new DataView(bytes.buffer);
    for (let i = 0; i < samples.length; i++) view.setInt16(i * 2, samples[i], true);
    let binary = '';
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    if (this._send({ realtimeInput: { audio: { data: btoa(binary), mimeType: 'audio/pcm;rate=16000' } } })) this.diag.audioChunksSent++;
  }

  _ensureOutputElement() {
    if (this.outputElement || !this.context?.createMediaStreamDestination) return;
    try {
      this.mediaDestination = this.context.createMediaStreamDestination();
      this.outputElement = document.createElement('audio');
      this.outputElement.autoplay = true;
      this.outputElement.playsInline = true;
      this.outputElement.setAttribute('aria-hidden', 'true');
      this.outputElement.style.display = 'none';
      this.outputElement.srcObject = this.mediaDestination.stream;
      document.body.appendChild(this.outputElement);
      this.outputElement.play().catch(() => this._status('tap-to-enable-audio'));
      this.audioAttached = false;
      this.turnFinished = false;
    } catch {
      this.mediaDestination = null;
      this.outputElement = null;
      // Audio still plays directly through the shared AudioContext if stream routing is unavailable.
    }
  }

  _ensureOutputAnalyser() {
    if (this.outputAnalyser || !this.context?.createAnalyser) return this.outputAnalyser;
    try {
      const analyser = this.context.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.5;
      analyser.connect(this.context.destination);
      this.outputAnalyser = analyser;
      return analyser;
    } catch {
      this.outputAnalyser = null;
      return null;
    }
  }

  _finishOutputIfReady() {
    if (!this.turnFinished || this.playing.size) return;
    if (this.outputElement) {
      try { this.outputElement.pause(); this.outputElement.srcObject = null; this.outputElement.remove(); } catch {}
    }
    this.outputElement = null;
    this.mediaDestination = null;
    try { this.outputAnalyser?.disconnect(); } catch {}
    this.outputAnalyser = null;
    if (typeof window !== 'undefined') {
      try { window.dispatchEvent(new CustomEvent('nova:audio-ended')); } catch {}
    }
    this.audioAttached = false;
  }

  _playAudio(base64) {
    if (!this.context || this.stopping) return;
    const analyser = this._ensureOutputAnalyser();
    let binary;
    try { binary = atob(base64); } catch { return; }
    const pcm = new Int16Array(binary.length / 2);
    const view = new DataView(new ArrayBuffer(binary.length));
    for (let i = 0; i < binary.length; i++) view.setUint8(i, binary.charCodeAt(i));
    for (let i = 0; i < pcm.length; i++) pcm[i] = view.getInt16(i * 2, true);
    if (!pcm.length) return;
    const buffer = this.context.createBuffer(1, pcm.length, 24000);
    const channel = buffer.getChannelData(0);
    for (let i = 0; i < pcm.length; i++) channel[i] = pcm[i] / 32768;
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.connect(analyser || this.mediaDestination || this.context.destination);
    const startAt = Math.max(this.context.currentTime + 0.02, this.nextPlayTime);
    this.nextPlayTime = startAt + buffer.duration;
    this.playing.add(source);
    source.onended = () => {
      if (!this.playing.has(source)) return;
      this.playing.delete(source);
      try { source.disconnect(); } catch {}
      this._finishOutputIfReady();
    };
    source.start(startAt);
    this._status('speaking');
    if ((analyser || this.outputElement) && !this.audioAttached) {
      this.audioAttached = true;
      window.dispatchEvent(new CustomEvent('nova:audio', {
        detail: { analyser, sampleRate: this.context.sampleRate, audio: this.outputElement }
      }));
    }
  }

  _stopPlayback() {
    for (const source of this.playing) {
      try { source.stop(); } catch {}
      try { source.disconnect(); } catch {}
    }
    this.playing.clear();
    this.nextPlayTime = this.context ? this.context.currentTime : 0;
    this.turnFinished = true;
    this._finishOutputIfReady();
  }

  _handleMessage(message) {
    if (typeof message === 'string') { try { message = JSON.parse(message); } catch { this.diag.parseErrors++; return; } }
    if (!message || typeof message !== 'object') return;
    if (message.error) {
      const error = new Error(message.error.message || 'Gemini Live error.');
      if (this.active && !this.stopping) {
        const stopping = this.stop('runtime-error');
        Promise.resolve(stopping).then(() => {
          try { this.onRuntimeError(error); } catch {}
        });
      } else {
        this._error(error);
      }
      return;
    }
    const content = message.serverContent;
    if (!content) return;

    if (content.interrupted) {
      this.diag.interruptions++;
      this._clearThinkingTimer();
      this._stopPlayback();
      try { this.onAssistantInterrupt(); } catch {}
      this._status('listening');
    }
    if (content.inputTranscription?.text) {
      this.onTranscript('user', content.inputTranscription.text);
      this._status('thinking');
      this._armThinkingTimer();
    }
    if (content.outputTranscription?.text) {
      this.assistantDraft += content.outputTranscription.text;
      this.onTranscript('assistant-delta', content.outputTranscription.text);
    }
    for (const part of content.modelTurn?.parts || []) {
      const data = part.inlineData || part.inline_data;
      if (data?.data && String(data.mimeType || data.mime_type || '').startsWith('audio/pcm')) {
        this.diag.audioChunksReceived++;
        this.diag.lastAudioInAt = Date.now();
        this._clearThinkingTimer();
        // Gemini audio is intentionally discarded; NOVA speaks through Kurumin.
        // The transcript is forwarded to VoiceEngine when the turn completes.
      }
      if (part.text && !content.outputTranscription?.text) {
        this.assistantDraft += part.text;
        this.onTranscript('assistant-delta', part.text);
      }
    }
    if (content.turnComplete) {
      this.diag.turnsCompleted++;
      this._clearThinkingTimer();
      const responseText = this.assistantDraft.trim();
      if (responseText) {
        this.onTranscript('assistant', responseText);
        if (this.onAssistantResponse) {
          Promise.resolve()
            .then(() => this.onAssistantResponse(responseText))
            .catch(error => {
              try { this.onRuntimeError(error); } catch {}
            });
        }
      }
      this.assistantDraft = '';
      this.turnFinished = true;
      this._finishOutputIfReady();
      this._status('listening');
    }
  }

  interrupt() {
    // Gemini's automatic VAD handles barge-in; stop both local and external speech.
    this._stopPlayback();
    try { this.onAssistantInterrupt(); } catch {}
    this._status('listening');
  }

  async _dispose() {
    this.active = false;
    this._clearThinkingTimer();
    try { if (this.processor) this.processor.disconnect(); } catch {}
    if (this.processor) this.processor.onaudioprocess = null;
    try { this.source?.disconnect(); } catch {}
    try { this.muteGain?.disconnect(); } catch {}
    this.processor = this.source = this.muteGain = null;
    this._stopPlayback();
    this.pendingPcm = new Int16Array(0);
    this.resampleTail = new Float32Array(0);
    this.resamplePosition = 0;
    this.resampleRate = 0;
    this.assistantDraft = '';
    if (this.outputElement) {
      try { this.outputElement.pause(); this.outputElement.srcObject = null; this.outputElement.remove(); } catch {}
    }
    this.outputElement = null;
    this.mediaDestination = null;
    this.audioAttached = false;
    this.turnFinished = false;
    try { if (this.ws && this.ws.readyState < this.WebSocketImpl.CLOSING) this.ws.close(1000, 'NOVA session ended'); } catch {}
    this.ws = null;
    if (this.stream) for (const track of this.stream.getTracks()) { try { track.stop(); } catch {} }
    this.stream = null;
    try {
      if (this.audioRoute?.restore) await this.audioRoute.restore();
    } catch {}
    this.audioRoute = null;
    if (this.context && this.ownsContext) { try { await this.context.close(); } catch {} }
    this.context = null;
    this.ownsContext = false;
  }

  async stop(reason = 'user') {
    if (this.stopping) return;
    this.stopping = true;
    this.generation++;
    this.connecting = false;
    try { this.onAssistantInterrupt(); } catch {}
    await this._dispose();
    this.stopping = false;
    this._status(reason === 'background' || reason === 'pagehide' ? 'stopped-background' : 'idle');
  }

  destroy() {
    this.stop('destroy');
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this._visibility);
      document.removeEventListener('pointerdown', this._unlockOutput);
      document.removeEventListener('keydown', this._unlockOutput);
    }
    if (typeof window !== 'undefined') window.removeEventListener('pagehide', this._pagehide);
  }
}
