// Full-duplex speech-to-speech session over WebRTC.
// The permanent API key stays on the NOVA backend; only a short-lived client secret
// is returned to this module. No reconnect is attempted after lifecycle shutdown.
export class RealtimeVoiceSession {
  constructor({ apiBase, lang = () => 'en', onStatus = () => {}, onTranscript = () => {}, onError = () => {}, fetchImpl = (...a) => fetch(...a), mediaDevices = (typeof navigator !== 'undefined' ? navigator.mediaDevices : null), Peer = (typeof RTCPeerConnection !== 'undefined' ? RTCPeerConnection : null) } = {}) {
    this.apiBase = apiBase;
    this.lang = lang;
    this.onStatus = onStatus;
    this.onTranscript = onTranscript;
    this.onError = onError;
    this.fetch = fetchImpl;
    this.mediaDevices = mediaDevices;
    this.Peer = Peer;
    this.pc = null;
    this.dc = null;
    this.stream = null;
    this.audio = null;
    this.active = false;
    this.connecting = false;
    this.stopping = false;
    this.generation = 0;
    this._visibility = () => { if (document.visibilityState === 'hidden') this.stop('background'); };
    this._pagehide = () => this.stop('pagehide');
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', this._visibility);
    if (typeof window !== 'undefined') window.addEventListener('pagehide', this._pagehide);
  }

  _status(value) { try { this.onStatus(value); } catch { /* UI callback */ } }
  _send(event) {
    if (!this.dc || this.dc.readyState !== 'open') return false;
    this.dc.send(JSON.stringify(event));
    return true;
  }

  async start() {
    if (this.active || this.connecting) return;
    if (!this.mediaDevices?.getUserMedia || !this.Peer) throw new Error('This device or browser does not support WebRTC microphone sessions.');
    this.stopping = false;
    const generation = ++this.generation;
    const current = () => generation === this.generation && !this.stopping;
    this.connecting = true;
    this._status('connecting');
    try {
      const tokenResponse = await this.fetch(`${this.apiBase}/api/realtime/token?lang=${encodeURIComponent(this.lang() === 'so' ? 'so' : 'en')}`, { cache: 'no-store' });
      const tokenData = await tokenResponse.json().catch(() => ({}));
      if (!tokenResponse.ok || !tokenData.value) throw new Error(tokenData.error || `Realtime credential request failed (${tokenResponse.status}).`);
      if (!current()) throw new Error('Realtime session was stopped during startup.');

      this.stream = await this.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      if (!current()) throw new Error('Realtime session was stopped during startup.');
      this.pc = new this.Peer();
      this.audio = document.createElement('audio');
      this.audio.autoplay = true;
      this.audio.playsInline = true;
      this.audio.setAttribute('aria-hidden', 'true');
      this.audio.style.display = 'none';
      document.body.appendChild(this.audio);
      this.pc.addEventListener('track', event => {
        if (this.audio && event.streams?.[0]) {
          this.audio.srcObject = event.streams[0];
          window.dispatchEvent(new CustomEvent('nova:audio', { detail: { audio: this.audio } }));
          this.audio.play().catch(() => this._status('tap-to-enable-audio'));
        }
      });
      this.pc.addEventListener('connectionstatechange', () => {
        if (!this.pc || this.stopping) return;
        if (this.pc.connectionState === 'failed' || this.pc.connectionState === 'closed') this.stop('connection-lost');
      });
      for (const track of this.stream.getAudioTracks()) this.pc.addTrack(track, this.stream);
      this.dc = this.pc.createDataChannel('oai-events');
      this.dc.addEventListener('message', event => this._handleEvent(event.data));
      this.dc.addEventListener('close', () => { if (!this.stopping && this.active) this.stop('data-channel-closed'); });

      const offer = await this.pc.createOffer();
      await this.pc.setLocalDescription(offer);
      await this._waitForIce();
      const answerResponse = await this.fetch('https://api.openai.com/v1/realtime/calls', {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokenData.value}`, 'Content-Type': 'application/sdp' },
        body: this.pc.localDescription.sdp
      });
      const answerSdp = await answerResponse.text();
      if (!answerResponse.ok) {
        let detail = null;
        try { detail = JSON.parse(answerSdp); } catch {}
        const upstreamError = detail?.error || {};
        const parts = [];
        if (typeof upstreamError.message === 'string') {
          parts.push(upstreamError.message.slice(0, 400));
        }
        if (typeof upstreamError.code === 'string') {
          parts.push(`code: ${upstreamError.code.slice(0, 80)}`);
        }
        const retryAfter = answerResponse.headers?.get?.('retry-after');
        if (retryAfter) parts.push(`Retry-After: ${String(retryAfter).slice(0, 40)}s`);
        const requestId = answerResponse.headers?.get?.('x-request-id');
        if (requestId) parts.push(`request ID: ${String(requestId).slice(0, 80)}`);
        const explanation = parts.length
          ? parts.join(' | ')
          : 'OpenAI returned no additional error details.';
        throw new Error(
          `Realtime WebRTC connection failed (${answerResponse.status}): ${explanation}`
        );
      }
      await this.pc.setRemoteDescription({ type: 'answer', sdp: answerSdp });
      await this._waitForDataChannel();
      if (!current()) throw new Error('Realtime session was stopped during startup.');
      this.active = true;
      this.connecting = false;
      this._status('listening');
    } catch (error) {
      this.connecting = false;
      await this._dispose(false);
      if (generation === this.generation) { this._status('error'); this.onError(error); }
      throw error;
    }
  }

  _waitForIce() {
    if (!this.pc || this.pc.iceGatheringState === 'complete') return Promise.resolve();
    return new Promise(resolve => {
      const done = () => {
        if (!this.pc || this.pc.iceGatheringState === 'complete') {
          this.pc?.removeEventListener('icegatheringstatechange', done);
          resolve();
        }
      };
      this.pc.addEventListener('icegatheringstatechange', done);
      // Bounded wait: some WebViews do not emit the final gathering event reliably.
      setTimeout(() => { this.pc?.removeEventListener('icegatheringstatechange', done); resolve(); }, 2500);
    });
  }

  _waitForDataChannel() {
    if (this.dc?.readyState === 'open') return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Realtime data channel timed out.')), 10000);
      this.dc?.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
      this.dc?.addEventListener('error', () => { clearTimeout(timer); reject(new Error('Realtime data channel failed.')); }, { once: true });
    });
  }

  _handleEvent(raw) {
    let event;
    try { event = JSON.parse(raw); } catch { return; }
    switch (event.type) {
      case 'input_audio_buffer.speech_started': this._status('listening'); break;
      case 'input_audio_buffer.speech_stopped': this._status('thinking'); break;
      case 'response.created': this._status('speaking'); break;
      case 'response.done': this._status('listening'); break;
      case 'conversation.item.input_audio_transcription.completed':
        if (event.transcript) this.onTranscript('user', event.transcript);
        break;
      case 'response.output_audio_transcript.delta':
        if (event.delta) this.onTranscript('assistant-delta', event.delta);
        break;
      case 'response.output_audio_transcript.done':
        if (event.transcript) this.onTranscript('assistant', event.transcript);
        break;
      case 'error':
        this.onError(new Error(event.error?.message || 'Realtime voice session error.'));
        break;
    }
  }

  interrupt() {
    // Server VAD normally performs barge-in automatically. This explicit command
    // is available for UI interruption controls while preserving the open mic.
    this._send({ type: 'response.cancel' });
    this._status('listening');
  }

  async _dispose(sendClose = true) {
    if (sendClose) this._send({ type: 'session.close' });
    this.active = false;
    try { this.dc?.close(); } catch { /* already closed */ }
    this.dc = null;
    try { this.pc?.close(); } catch { /* already closed */ }
    this.pc = null;
    if (this.stream) for (const track of this.stream.getTracks()) { try { track.stop(); } catch { /* already stopped */ } }
    this.stream = null;
    if (this.audio) {
      try { this.audio.pause(); this.audio.srcObject = null; this.audio.remove(); } catch { /* already removed */ }
    }
    this.audio = null;
  }

  async stop(reason = 'user') {
    if (this.stopping) return;
    this.stopping = true;
    this.generation++;
    this.connecting = false;
    await this._dispose(true);
    this._status(reason === 'background' || reason === 'pagehide' ? 'stopped-background' : 'idle');
    // Do not auto-restart. A new explicit Start action calls start() again.
  }

  destroy() {
    this.stop('destroy');
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this._visibility);
    if (typeof window !== 'undefined') window.removeEventListener('pagehide', this._pagehide);
  }
}
