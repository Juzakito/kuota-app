// Kuota · Motor Softphone WebRTC SIP-over-WebSocket (RFC 3261 + RFC 7118) + Grabación Estéreo Opus (MediaRecorder).
// Cero dependencias externas, compatible con Asterisk PJSIP local (ws://127.0.0.1:8088/ws) y remoto (wss://).
(function (global) {
  function md5Hex(input) {
    const bytes = new TextEncoder().encode(String(input));
    const len = bytes.length;
    const words = new Int32Array((((len + 8) >> 6) + 1) << 4);
    for (let i = 0; i < len; i++) words[i >> 2] |= bytes[i] << ((i % 4) << 3);
    words[len >> 2] |= 0x80 << ((len % 4) << 3);
    words[words.length - 2] = (len << 3) & 0xffffffff;
    words[words.length - 1] = len >>> 29;
    const K = [
      0xd76aa478,0xe8c7b756,0x242070db,0xc1bdceee,0xf57c0faf,0x4787c62a,0xa8304613,0xfd469501,
      0x698098d8,0x8b44f7af,0xffff5bb1,0x895cd7be,0x6b901122,0xfd987193,0xa679438e,0x49b40821,
      0xf61e2562,0xc040b340,0x265e5a51,0xe9b6c7aa,0xd62f105d,0x02441453,0xd8a1e681,0xe7d3fbc8,
      0x21e1cde6,0xc33707d6,0xf4d50d87,0x455a14ed,0xa9e3e905,0xfcefa3f8,0x676f02d9,0x8d2a4c8a,
      0xfffa3942,0x8771f681,0x6d9d6122,0xfde5380c,0xa4beea44,0x4bdecfa9,0xf6bb4b60,0xbebfbc70,
      0x289b7ec6,0xeaa127fa,0xd4ef3085,0x04881d05,0xd9d4d039,0xe6db99e5,0x1fa27cf8,0xc4ac5665,
      0xf4292244,0x432aff97,0xab9423a7,0xfc93a039,0x655b59c3,0x8f0ccc92,0xffeff47d,0x85845dd1,
      0x6fa87e4f,0xfe2ce6e0,0xa3014314,0x4e0811a1,0xf7537e82,0xbd3af235,0x2ad7d2bb,0xeb86d391
    ];
    const S = [
      7,12,17,22,7,12,17,22,7,12,17,22,7,12,17,22,
      5,9,14,20,5,9,14,20,5,9,14,20,5,9,14,20,
      4,11,16,23,4,11,16,23,4,11,16,23,4,11,16,23,
      6,10,15,21,6,10,15,21,6,10,15,21,6,10,15,21
    ];
    let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
    for (let i = 0; i < words.length; i += 16) {
      let A = a0, B = b0, C = c0, D = d0;
      for (let j = 0; j < 64; j++) {
        let F, g;
        if (j < 16) { F = (B & C) | ((~B) & D); g = j; }
        else if (j < 32) { F = (D & B) | ((~D) & C); g = (5 * j + 1) % 16; }
        else if (j < 48) { F = B ^ C ^ D; g = (3 * j + 5) % 16; }
        else { F = C ^ (B | (~D)); g = (7 * j) % 16; }
        const tmp = D; D = C; C = B;
        const x = (A + F + K[j] + words[i + g]) | 0;
        B = (B + ((x << S[j]) | (x >>> (32 - S[j])))) | 0;
        A = tmp;
      }
      a0 = (a0 + A) | 0; b0 = (b0 + B) | 0; c0 = (c0 + C) | 0; d0 = (d0 + D) | 0;
    }
    return [a0, b0, c0, d0].map((n) => {
      let h = '';
      for (let i = 0; i < 4; i++) h += ((n >>> (i * 8)) & 0xff).toString(16).padStart(2, '0');
      return h;
    }).join('');
  }

  function sipRand(n) {
    const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
    const arr = new Uint8Array(n || 12);
    crypto.getRandomValues(arr);
    return Array.from(arr, (b) => chars[b % chars.length]).join('');
  }

  function parseSipMsg(raw) {
    const idx = raw.indexOf('\r\n\r\n');
    const head = idx >= 0 ? raw.slice(0, idx) : raw;
    const body = idx >= 0 ? raw.slice(idx + 4) : '';
    const lines = head.split('\r\n');
    const first = lines[0] || '';
    const headers = {};
    for (let i = 1; i < lines.length; i++) {
      const c = lines[i].indexOf(':');
      if (c < 0) continue;
      const k = lines[i].slice(0, c).trim().toLowerCase();
      const v = lines[i].slice(c + 1).trim();
      if (!headers[k]) headers[k] = [];
      headers[k].push(v);
    }
    const h = (name) => (headers[name.toLowerCase()] || [])[0] || '';
    if (first.startsWith('SIP/2.0')) {
      const m = /^SIP\/2\.0\s+(\d{3})\s*(.*)$/.exec(first);
      return { isResponse: true, status: m ? Number(m[1]) : 0, reason: m ? m[2] : '', headers, h, body };
    }
    const m = /^([A-Z]+)\s+(\S+)\s+SIP\/2\.0$/.exec(first);
    return { isResponse: false, method: m ? m[1] : '', uri: m ? m[2] : '', headers, h, body };
  }

  function parseDigestParams(hdr) {
    const out = {};
    const re = /([a-zA-Z0-9_-]+)=(?:"([^"]*)"|([^,\s]*))/g;
    let m;
    while ((m = re.exec(hdr || '')) !== null) out[m[1].toLowerCase()] = m[2] ?? m[3] ?? '';
    return out;
  }

  function buildDigestHeader(method, uri, user, pass, authHdr, ncNum) {
    const p = parseDigestParams(authHdr);
    const realm = p.realm || 'asterisk';
    const nonce = p.nonce || '';
    const ha1 = md5Hex(user + ':' + realm + ':' + pass);
    const ha2 = md5Hex(method + ':' + uri);
    const hasAuthQop = (p.qop || '').split(',').map((s) => s.trim()).includes('auth');
    let resp, extra = '';
    if (hasAuthQop) {
      const nc = String(ncNum).padStart(8, '0');
      const cnonce = sipRand(16);
      resp = md5Hex(ha1 + ':' + nonce + ':' + nc + ':' + cnonce + ':auth:' + ha2);
      extra = ', qop=auth, nc=' + nc + ', cnonce="' + cnonce + '"';
    } else {
      resp = md5Hex(ha1 + ':' + nonce + ':' + ha2);
    }
    if (p.opaque) extra += ', opaque="' + p.opaque + '"';
    return 'Digest username="' + user + '", realm="' + realm + '", nonce="' + nonce + '", uri="' + uri + '", response="' + resp + '", algorithm=MD5' + extra;
  }

  function rewriteLocalDockerIce(sdp, wsUrl) {
    if (!sdp || !/^wss?:\/\/(127\.0\.0\.1|localhost)\b/i.test(wsUrl || '')) return sdp;
    const lines = sdp.split('\r\n');
    const out = [];
    for (const line of lines) {
      if (/^c=IN IP4 (172\.(?:1[6-9]|2\d|3[01])\.|10\.|192\.168\.)/.test(line)) {
        out.push('c=IN IP4 127.0.0.1');
        continue;
      }
      out.push(line);
      const cm = /^(a=candidate:\S+\s+\d+\s+udp\s+\d+\s+)(172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+|10\.\d+\.\d+\.\d+)(\s+\d+\s+typ\s+host.*)$/i.exec(line);
      if (cm) out.push(cm[1] + '127.0.0.1' + cm[3]);
    }
    return out.join('\r\n');
  }

  function createKuotaWebRtcPhone(hooks) {
    const phone = {
      mode: 'NONE',
      ws: null,
      lkRoom: null,
      creds: null,
      registered: false,
      fakeHost: sipRand(10) + '.invalid',
      instanceId: 'urn:uuid:' + sipRand(8) + '-' + sipRand(4) + '-4' + sipRand(3) + '-a' + sipRand(3) + '-' + sipRand(12),
      regCallId: 'reg-' + sipRand(12),
      regFromTag: sipRand(10),
      regCseq: 1,
      regTimer: null,
      nc: 1,
      call: null,

      emitState(status, detail, level) {
        hooks.onStatus?.({ status, detail, level, registered: this.registered, ext: this.creds?.sip_extension || '' });
      },

      send(msg) {
        if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(msg);
      },

      async connect(fetchCreds, opts) {
        try {
          this.emitState('CONECTANDO', 'Validando pasarela de audio...', 'warn');
          const creds = await fetchCreds();

          // Modo 1: LiveKit Cloud WebRTC + SIP Outbound (funciona 100% en la nube desde HTTPS sin Docker local)
          if (creds.provider === 'LIVEKIT_SIP' && creds.livekit_ws_url && creds.livekit_sip_ready && global.LivekitClient) {
            if (!opts?.silent && navigator.mediaDevices?.getUserMedia) {
              const testStream = await navigator.mediaDevices.getUserMedia({
                audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
                video: false
              });
              testStream.getTracks().forEach((t) => t.stop());
            }
            this.mode = 'LIVEKIT';
            this.creds = creds;
            this.registered = true;
            this.emitState('LIVEKIT CLOUD', 'Micrófono y troncal Zadarma listos', 'ok');
            return true;
          }

          // Modo 2: SIP-over-WebSocket directo (en HTTPS exigir estrictamente wss:// sin downgrade a ws://)
          const wsUrl = (location.protocol === 'https:' ? (creds.wss_url || '') : (creds.ws_url || creds.wss_url || ''));
          if (location.protocol === 'https:' && wsUrl && !/^wss:\/\//i.test(wsUrl)) {
            this.mode = 'NONE';
            this.registered = false;
            this.emitState('TLS REQUERIDO', 'Se requiere WSS seguro sobre HTTPS.', 'bad');
            return false;
          }
          if (!wsUrl || !creds.sip_password) {
            this.mode = 'NONE';
            this.registered = false;
            this.emitState('NUBE', 'Usa Celular / QR o conecta LiveKit Cloud SIP para llamadas desde navegador.', 'blue');
            return false;
          }
          if (this.ws) { try { this.ws.close(); } catch {} this.ws = null; }
          clearInterval(this.regTimer);
          this.mode = 'SIP_WS';
          this.creds = { ...creds, wsUrl, domain: creds.sip_domain || '127.0.0.1' };
          this.regCallId = 'reg-' + sipRand(12);
          this.regFromTag = sipRand(10);
          this.regCseq = 1;

          return await new Promise((resolve) => {
            let settled = false;
            const done = (ok) => { if (!settled) { settled = true; resolve(ok); } };
            const ws = new WebSocket(wsUrl, 'sip');
            this.ws = ws;
            const t = setTimeout(() => { if (!this.registered) { this.emitState('SIN RESPUESTA', 'Asterisk WS no respondió', 'bad'); done(false); } }, 6000);
            ws.onopen = () => this.sendRegister();
            ws.onmessage = (ev) => this.handleSip(String(ev.data || ''), (ok) => { clearTimeout(t); done(ok); });
            ws.onerror = () => { this.registered = false; clearTimeout(t); this.emitState('OFF', 'Sin conexión a pasarela SIP', 'bad'); done(false); };
            ws.onclose = () => { this.registered = false; clearInterval(this.regTimer); this.emitState('OFF', 'Desconectado', 'gray'); done(false); };
          });
        } catch (err) {
          this.registered = false;
          this.emitState('ERROR', err.message || 'Error WebRTC', 'bad');
          if (!opts?.silent) hooks.onToast?.(err.message || 'Error WebRTC', true);
          return false;
        }
      },

      async joinLiveKitRoom({ url, token, callId, target }) {
        const LK = global.LivekitClient;
        if (!LK || !url || !token) {
          hooks.onToast?.('SDK LiveKit o token de sala no disponible.', true);
          return false;
        }
        try {
          if (this.call) this.cleanupCall();
          this.emitState('TIMBRANDO', 'Conectando sala LiveKit → ' + (target || ''), 'warn');
          const room = new LK.Room({ adaptiveStream: false, dynacast: false });
          this.lkRoom = room;
          const k = {
            mode: 'LIVEKIT',
            direction: 'OUT',
            state: 'RINGING',
            crmCallId: callId || null,
            room,
            muted: false,
            held: false,
            answeredNotified: false,
            audioCtx: null,
            vuTimer: null,
            mixDest: null,
            recorder: null,
            recChunks: []
          };
          this.call = k;

          // Preparar mezclador estéreo (Micrófono agente + Audio remoto SIP) + VU + MediaRecorder Opus
          try {
            const AC = window.AudioContext || window.webkitAudioContext;
            k.audioCtx = new AC();
            k.mixDest = k.audioCtx.createMediaStreamDestination();
            if (typeof MediaRecorder !== 'undefined') {
              const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : 'audio/webm';
              k.recorder = new MediaRecorder(k.mixDest.stream, { mimeType: mime, audioBitsPerSecond: 32000 });
              k.recorder.ondataavailable = (ev) => { if (ev.data && ev.data.size > 0) k.recChunks.push(ev.data); };
              k.recorder.onstop = () => {
                if (!k.recChunks.length || !k.crmCallId) return;
                const blob = new Blob(k.recChunks, { type: mime });
                if (blob.size > 200 && blob.size <= 3.8 * 1024 * 1024) {
                  const fr = new FileReader();
                  fr.onload = () => {
                    const b64 = String(fr.result || '').split(',')[1] || '';
                    if (b64) hooks.onRecordingReady?.({ callId: k.crmCallId, audioBase64: b64, mimeType: mime, bytes: blob.size });
                  };
                  fr.readAsDataURL(blob);
                }
              };
            }
          } catch {}

          const markAnswered = () => {
            if (k.answeredNotified) return;
            k.answeredNotified = true;
            k.state = 'CONNECTED';
            try { if (k.recorder && k.recorder.state === 'inactive') k.recorder.start(1000); } catch {}
            this.emitState('EN LLAMADA', 'LiveKit Cloud · Grabando audio', 'ok');
            hooks.onAnswered?.();
          };

          room.on(LK.RoomEvent.TrackSubscribed, (track, _pub, participant) => {
            if (track.kind !== LK.Track.Kind.Audio) return;
            const el = hooks.getAudioEl?.();
            if (el) {
              track.attach(el);
              el.muted = Boolean(k.held);
              el.play().catch(() => {});
            }
            if (k.audioCtx && k.mixDest && track.mediaStreamTrack) {
              try {
                const remSrc = k.audioCtx.createMediaStreamSource(new MediaStream([track.mediaStreamTrack]));
                remSrc.connect(k.mixDest);
                // Detector heurístico AMD Perú (los buzones Claro/Movistar/Entel/Bitel hablan sin pausas >2.9s al inicio)
                const remAn = k.audioCtx.createAnalyser();
                remAn.fftSize = 256;
                remSrc.connect(remAn);
                const rBuf = new Uint8Array(remAn.frequencyBinCount);
                let continuousMs = 0, elapsedMs = 0, amdFired = false;
                k.amdTimer = setInterval(() => {
                  elapsedMs += 200;
                  if (elapsedMs > 7000 || amdFired) { clearInterval(k.amdTimer); return; }
                  remAn.getByteTimeDomainData(rBuf);
                  let s = 0;
                  for (let i = 0; i < rBuf.length; i++) { const v = (rBuf[i] - 128) / 128; s += v * v; }
                  const rms = Math.sqrt(s / rBuf.length);
                  if (rms > 0.035) continuousMs += 200;
                  else continuousMs = Math.max(0, continuousMs - 150);
                  if (continuousMs >= 3000) {
                    amdFired = true;
                    clearInterval(k.amdTimer);
                    hooks.onPossibleVoicemail?.({ callId: k.crmCallId, continuousMs });
                  }
                }, 200);
              } catch {}
            }
            const sipSt = participant?.attributes?.['sip.callStatus'];
            if (!sipSt || sipSt === 'active') markAnswered();
          });

          room.on(LK.RoomEvent.ParticipantAttributesChanged, (changed, participant) => {
            const st = changed?.['sip.callStatus'] || participant?.attributes?.['sip.callStatus'];
            if (st === 'ringing') this.emitState('TIMBRANDO', 'Timbrando en destino...', 'warn');
            else if (st === 'active') markAnswered();
            else if (st === 'hangup') {
              this.cleanupCall();
              hooks.onRemoteHangup?.();
            }
          });

          room.on(LK.RoomEvent.ParticipantDisconnected, (participant) => {
            if (String(participant?.identity || '').startsWith('callee-')) {
              const wasAnswered = k.answeredNotified;
              this.cleanupCall();
              if (wasAnswered) hooks.onRemoteHangup?.();
              else hooks.onFailed?.(480);
            }
          });

          room.on(LK.RoomEvent.Disconnected, () => {
            if (this.call === k) {
              const wasAnswered = k.answeredNotified;
              this.cleanupCall();
              if (wasAnswered) hooks.onRemoteHangup?.();
            }
          });

          await room.connect(url, token);
          await room.localParticipant.setMicrophoneEnabled(true, {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true
          });

          // Conectar pista del micrófono al VU meter y al grabador estéreo
          try {
            const micPub = Array.from(room.localParticipant.audioTrackPublications.values())[0];
            const micTrack = micPub?.track?.mediaStreamTrack;
            if (micTrack && k.audioCtx) {
              const localSrc = k.audioCtx.createMediaStreamSource(new MediaStream([micTrack]));
              if (k.mixDest) localSrc.connect(k.mixDest);
              const analyser = k.audioCtx.createAnalyser();
              analyser.fftSize = 256;
              localSrc.connect(analyser);
              const buf = new Uint8Array(analyser.frequencyBinCount);
              k.vuTimer = setInterval(() => {
                analyser.getByteTimeDomainData(buf);
                let sum = 0;
                for (let i = 0; i < buf.length; i++) { const v = (buf[i] - 128) / 128; sum += v * v; }
                hooks.onVu?.(Math.min(100, Math.round(Math.sqrt(sum / buf.length) * 260)));
              }, 95);
            }
          } catch {}

          // Si el participante SIP ya estaba activo en la sala antes de conectar
          room.remoteParticipants.forEach((p) => {
            if (p.attributes?.['sip.callStatus'] === 'active') markAnswered();
          });

          this.mode = 'LIVEKIT';
          this.registered = true;
          return true;
        } catch (err) {
          this.cleanupCall();
          hooks.onToast?.('Error conectando sala LiveKit: ' + (err?.message || err), true);
          hooks.onFailed?.(500);
          return false;
        }
      },

      async joinSupervisorRoom({ url, token, mode, callId }) {
        const LK = global.LivekitClient;
        if (!LK || !url || !token) {
          hooks.onToast?.('SDK LiveKit no disponible para supervisión.', true);
          return false;
        }
        try {
          this.leaveSupervisorRoom();
          const room = new LK.Room({ adaptiveStream: false, dynacast: false });
          this.supRoom = room;
          room.on(LK.RoomEvent.TrackSubscribed, (track) => {
            if (track.kind !== LK.Track.Kind.Audio) return;
            const el = hooks.getAudioEl?.();
            if (el) { track.attach(el); el.muted = false; el.play().catch(() => {}); }
          });
          room.on(LK.RoomEvent.Disconnected, () => {
            this.supRoom = null;
            hooks.onSupervisorState?.(null);
          });
          await room.connect(url, token);
          if (mode === 'BARGE' || mode === 'WHISPER') {
            await room.localParticipant.setMicrophoneEnabled(true, { echoCancellation: true, noiseSuppression: true });
          }
          hooks.onSupervisorState?.({ mode, callId });
          return true;
        } catch (err) {
          this.leaveSupervisorRoom();
          hooks.onToast?.('No se pudo conectar supervisión: ' + (err?.message || err), true);
          return false;
        }
      },

      leaveSupervisorRoom() {
        if (this.supRoom) {
          try { this.supRoom.disconnect(); } catch {}
          this.supRoom = null;
        }
        hooks.onSupervisorState?.(null);
      },

      emergencyFlushRecording() {
        const k = this.call;
        if (!k || !k.crmCallId || !k.recChunks?.length) return;
        try {
          const blob = new Blob(k.recChunks, { type: 'audio/webm' });
          if (blob.size > 200 && blob.size <= 3.8 * 1024 * 1024) {
            const fr = new FileReader();
            fr.onload = () => {
              const b64 = String(fr.result || '').split(',')[1] || '';
              if (b64) hooks.onEmergencyFlush?.({ callId: k.crmCallId, audioBase64: b64, mimeType: 'audio/webm' });
            };
            fr.readAsDataURL(blob);
          }
        } catch {}
      },

      sendRegister(authHdr, authType) {
        const c = this.creds;
        const uri = 'sip:' + c.domain;
        const aor = 'sip:' + c.sip_extension + '@' + c.domain;
        const lines = [
          'REGISTER ' + uri + ' SIP/2.0',
          'Via: SIP/2.0/WS ' + this.fakeHost + ';branch=z9hG4bK' + sipRand(12) + ';rport',
          'Max-Forwards: 70',
          'To: "' + (c.display_name || c.sip_extension) + '" <' + aor + '>',
          'From: "' + (c.display_name || c.sip_extension) + '" <' + aor + '>;tag=' + this.regFromTag,
          'Call-ID: ' + this.regCallId,
          'CSeq: ' + this.regCseq + ' REGISTER',
          'Contact: <sip:' + c.sip_extension + '@' + this.fakeHost + ';transport=ws>;expires=120;reg-id=1;+sip.instance="<' + this.instanceId + '>"',
          'Allow: INVITE, ACK, CANCEL, OPTIONS, BYE, UPDATE, NOTIFY, INFO',
          'Supported: path, outbound',
          'User-Agent: Kuota-WebRTC/2.0'
        ];
        if (authHdr) lines.push((authType === 407 ? 'Proxy-Authorization: ' : 'Authorization: ') + buildDigestHeader('REGISTER', uri, c.sip_extension, c.sip_password, authHdr, this.nc++));
        lines.push('Content-Length: 0', '', '');
        this.send(lines.join('\r\n'));
      },

      async prepareMedia(crmCallId) {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
          video: false
        });
        const isLocal = /^wss?:\/\/(127\.0\.0\.1|localhost)\b/i.test(this.creds?.wsUrl || '');
        const pc = new RTCPeerConnection({ iceServers: isLocal ? [] : [{ urls: 'stun:stun.l.google.com:19302' }] });
        const senders = [];
        stream.getAudioTracks().forEach((tr) => senders.push(pc.addTrack(tr, stream)));

        let audioCtx = null, vuTimer = null, mixDest = null, recorder = null, recChunks = [];
        try {
          const AC = window.AudioContext || window.webkitAudioContext;
          audioCtx = new AC();
          const localSrc = audioCtx.createMediaStreamSource(stream);
          const analyser = audioCtx.createAnalyser();
          analyser.fftSize = 256;
          localSrc.connect(analyser);
          mixDest = audioCtx.createMediaStreamDestination();
          localSrc.connect(mixDest);

          const buf = new Uint8Array(analyser.frequencyBinCount);
          vuTimer = setInterval(() => {
            analyser.getByteTimeDomainData(buf);
            let sum = 0;
            for (let i = 0; i < buf.length; i++) { const v = (buf[i] - 128) / 128; sum += v * v; }
            const pct = Math.min(100, Math.round(Math.sqrt(sum / buf.length) * 260));
            hooks.onVu?.(pct);
          }, 95);

          if (typeof MediaRecorder !== 'undefined') {
            const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : 'audio/webm';
            recorder = new MediaRecorder(mixDest.stream, { mimeType: mime, audioBitsPerSecond: 32000 });
            recorder.ondataavailable = (ev) => { if (ev.data && ev.data.size > 0) recChunks.push(ev.data); };
            recorder.onstop = () => {
              if (!recChunks.length || !crmCallId) return;
              const blob = new Blob(recChunks, { type: mime });
              if (blob.size > 200 && blob.size <= 3.8 * 1024 * 1024) {
                const fr = new FileReader();
                fr.onload = () => {
                  const b64 = String(fr.result || '').split(',')[1] || '';
                  if (b64) hooks.onRecordingReady?.({ callId: crmCallId, audioBase64: b64, mimeType: mime, bytes: blob.size });
                };
                fr.readAsDataURL(blob);
              }
            };
          }
        } catch {}

        pc.ontrack = (ev) => {
          const remoteStream = ev.streams[0] || new MediaStream([ev.track]);
          const el = hooks.getAudioEl?.();
          if (el) {
            el.srcObject = remoteStream;
            el.play().catch(() => {});
          }
          try {
            if (audioCtx && mixDest) {
              const remSrc = audioCtx.createMediaStreamSource(remoteStream);
              remSrc.connect(mixDest);
            }
          } catch {}
        };

        return { stream, pc, audioSender: senders[0] || null, audioCtx, vuTimer, recorder, crmCallId };
      },

      async waitIce(pc, maxMs) {
        if (pc.iceGatheringState === 'complete') return;
        await new Promise((resolve) => {
          const done = () => { pc.removeEventListener('icegatheringstatechange', onSt); clearTimeout(t); resolve(); };
          const onSt = () => { if (pc.iceGatheringState === 'complete') done(); };
          pc.addEventListener('icegatheringstatechange', onSt);
          const t = setTimeout(done, maxMs || 600);
        });
      },

      async dial(rawNumber, crmCallId) {
        if (!this.registered) return false;
        if (this.call) this.hangup();
        const c = this.creds;
        const clean = String(rawNumber || '').trim();
        const dialUser = /^(4444|00000|\*43|10\d\d)$/.test(clean) ? clean : clean.replace(/\D/g, '');
        if (!dialUser) return false;
        try {
          this.emitState('MARCANDO', 'Conectando audio hacia ' + dialUser, 'warn');
          const media = await this.prepareMedia(crmCallId);
          const offer = await media.pc.createOffer({ offerToReceiveAudio: true, offerToReceiveVideo: false });
          await media.pc.setLocalDescription(offer);
          await this.waitIce(media.pc, 600);
          const targetUri = 'sip:' + dialUser + '@' + c.domain;
          this.call = {
            direction: 'OUT',
            state: 'DIALING',
            callId: 'cal-' + sipRand(14),
            fromHeader: '"' + (c.display_name || c.sip_extension) + '" <sip:' + c.sip_extension + '@' + c.domain + '>;tag=' + sipRand(10),
            toHeader: '<' + targetUri + '>',
            targetUri,
            remoteContact: targetUri,
            cseq: 1,
            inviteBranch: 'z9hG4bK' + sipRand(12),
            sdp: media.pc.localDescription.sdp,
            muted: false,
            held: false,
            ...media
          };
          this.sendInvite();
          return true;
        } catch (err) {
          this.cleanupCall();
          const msg = err?.name === 'NotAllowedError'
            ? 'Permite el acceso al micrófono en tu navegador.'
            : (err?.message || 'Error iniciando micrófono WebRTC.');
          hooks.onToast?.(msg, true);
          return false;
        }
      },

      sendInvite(authHdr, authType) {
        const k = this.call, c = this.creds;
        if (!k || !c) return;
        const bodyLen = new TextEncoder().encode(k.sdp).length;
        const lines = [
          'INVITE ' + k.targetUri + ' SIP/2.0',
          'Via: SIP/2.0/WS ' + this.fakeHost + ';branch=' + k.inviteBranch + ';rport',
          'Max-Forwards: 70',
          'To: ' + k.toHeader,
          'From: ' + k.fromHeader,
          'Call-ID: ' + k.callId,
          'CSeq: ' + k.cseq + ' INVITE',
          'Contact: <sip:' + c.sip_extension + '@' + this.fakeHost + ';transport=ws>',
          'Allow: INVITE, ACK, CANCEL, OPTIONS, BYE, UPDATE, NOTIFY, INFO',
          'Content-Type: application/sdp',
          'User-Agent: Kuota-WebRTC/2.0'
        ];
        if (authHdr) lines.push((authType === 407 ? 'Proxy-Authorization: ' : 'Authorization: ') + buildDigestHeader('INVITE', k.targetUri, c.sip_extension, c.sip_password, authHdr, this.nc++));
        lines.push('Content-Length: ' + bodyLen, '', k.sdp);
        this.send(lines.join('\r\n'));
      },

      sendAck(uri, toHdr, cseqNum, reuseBranch) {
        const k = this.call;
        if (!k) return;
        this.send([
          'ACK ' + uri + ' SIP/2.0',
          'Via: SIP/2.0/WS ' + this.fakeHost + ';branch=' + (reuseBranch || ('z9hG4bK' + sipRand(12))) + ';rport',
          'Max-Forwards: 70',
          'To: ' + toHdr,
          'From: ' + k.fromHeader,
          'Call-ID: ' + k.callId,
          'CSeq: ' + cseqNum + ' ACK',
          'Content-Length: 0', '', ''
        ].join('\r\n'));
      },

      sendDtmf(digit) {
        const k = this.call;
        if (!k || k.state !== 'CONNECTED') return;
        if (k.mode === 'LIVEKIT' && k.room) {
          const map = { '0':0,'1':1,'2':2,'3':3,'4':4,'5':5,'6':6,'7':7,'8':8,'9':9,'*':10,'#':11 };
          const code = map[String(digit)];
          if (code !== undefined) {
            try { k.room.localParticipant.publishDtmf(code, String(digit)); } catch {}
          }
          return;
        }
        try { if (k.audioSender?.dtmf) k.audioSender.dtmf.insertDTMF(digit, 120, 70); } catch {}
        k.cseq++;
        const body = 'Signal=' + digit + '\r\nDuration=160\r\n';
        this.send([
          'INFO ' + k.remoteContact + ' SIP/2.0',
          'Via: SIP/2.0/WS ' + this.fakeHost + ';branch=z9hG4bK' + sipRand(12) + ';rport',
          'Max-Forwards: 70',
          'To: ' + k.toHeader,
          'From: ' + k.fromHeader,
          'Call-ID: ' + k.callId,
          'CSeq: ' + k.cseq + ' INFO',
          'Content-Type: application/dtmf-relay',
          'Content-Length: ' + body.length, '', body
        ].join('\r\n'));
      },

      setMute(muted) {
        if (!this.call) return;
        this.call.muted = Boolean(muted);
        if (this.call.mode === 'LIVEKIT' && this.call.room) {
          this.call.room.localParticipant.setMicrophoneEnabled(!this.call.muted && !this.call.held).catch(() => {});
          return;
        }
        if (!this.call.stream) return;
        this.call.stream.getAudioTracks().forEach((t) => { t.enabled = !this.call.muted && !this.call.held; });
      },

      setHold(held) {
        if (!this.call) return;
        this.call.held = Boolean(held);
        if (this.call.mode === 'LIVEKIT' && this.call.room) {
          this.call.room.localParticipant.setMicrophoneEnabled(!this.call.muted && !this.call.held).catch(() => {});
        } else if (this.call.stream) {
          this.call.stream.getAudioTracks().forEach((t) => { t.enabled = !this.call.muted && !this.call.held; });
        }
        const el = hooks.getAudioEl?.();
        if (el) el.muted = this.call.held;
      },

      hangup() {
        const k = this.call;
        if (!k) return;
        if (k.mode === 'LIVEKIT') {
          this.cleanupCall();
          return;
        }
        if (k.direction === 'IN' && k.state === 'RINGING' && k.incomingReq) {
          this.replyToRequest(k.incomingReq, 486, 'Busy Here', k.toHeader);
        } else if (k.state === 'CONNECTED') {
          k.cseq++;
          this.send([
            'BYE ' + k.remoteContact + ' SIP/2.0',
            'Via: SIP/2.0/WS ' + this.fakeHost + ';branch=z9hG4bK' + sipRand(12) + ';rport',
            'Max-Forwards: 70',
            'To: ' + k.toHeader,
            'From: ' + k.fromHeader,
            'Call-ID: ' + k.callId,
            'CSeq: ' + k.cseq + ' BYE',
            'Content-Length: 0', '', ''
          ].join('\r\n'));
        } else if (k.direction === 'OUT') {
          this.send([
            'CANCEL ' + k.targetUri + ' SIP/2.0',
            'Via: SIP/2.0/WS ' + this.fakeHost + ';branch=' + k.inviteBranch + ';rport',
            'Max-Forwards: 70',
            'To: ' + k.toHeader,
            'From: ' + k.fromHeader,
            'Call-ID: ' + k.callId,
            'CSeq: ' + k.cseq + ' CANCEL',
            'Content-Length: 0', '', ''
          ].join('\r\n'));
        }
        this.cleanupCall();
      },

      async acceptIncoming() {
        const k = this.call;
        if (!k || k.direction !== 'IN' || !k.incomingReq) return;
        try {
          hooks.onIncoming?.(null);
          const media = await this.prepareMedia(null);
          Object.assign(k, media);
          await k.pc.setRemoteDescription({ type: 'offer', sdp: rewriteLocalDockerIce(k.incomingReq.body, this.creds?.wsUrl) });
          const ans = await k.pc.createAnswer();
          await k.pc.setLocalDescription(ans);
          await this.waitIce(k.pc, 600);
          k.state = 'CONNECTED';
          this.replyToRequest(k.incomingReq, 200, 'OK', k.toHeader, k.pc.localDescription.sdp);
          try { if (k.recorder && k.recorder.state === 'inactive') k.recorder.start(1000); } catch {}
          this.emitState('EN LLAMADA', 'Audio activo · Ext. ' + this.creds.sip_extension, 'ok');
        } catch (err) {
          this.hangup();
          hooks.onToast?.('Error al contestar: ' + (err.message || err), true);
        }
      },

      replyToRequest(req, code, reason, toOverride, sdpBody) {
        const vias = (req.headers['via'] || []).map((v) => 'Via: ' + v);
        const body = sdpBody || '';
        const bodyLen = new TextEncoder().encode(body).length;
        const lines = [
          'SIP/2.0 ' + code + ' ' + reason,
          ...vias,
          'From: ' + req.h('from'),
          'To: ' + (toOverride || req.h('to')),
          'Call-ID: ' + req.h('call-id'),
          'CSeq: ' + req.h('cseq'),
          'Contact: <sip:' + (this.creds?.sip_extension || '1001') + '@' + this.fakeHost + ';transport=ws>',
          'User-Agent: Kuota-WebRTC/2.0'
        ];
        if (body) lines.push('Content-Type: application/sdp');
        lines.push('Content-Length: ' + bodyLen, '', body);
        this.send(lines.join('\r\n'));
      },

      cleanupCall() {
        const k = this.call;
        this.call = null;
        hooks.onIncoming?.(null);
        hooks.onVu?.(0);
        const el = hooks.getAudioEl?.();
        if (el) { el.srcObject = null; el.muted = false; }
        if (k) {
          clearInterval(k.vuTimer);
          clearInterval(k.amdTimer);
          try { if (k.recorder && k.recorder.state !== 'inactive') k.recorder.stop(); } catch {}
          try { if (k.room) k.room.disconnect(); } catch {}
          try { k.stream?.getTracks().forEach((t) => t.stop()); } catch {}
          try { k.pc?.close(); } catch {}
          try { k.audioCtx?.close(); } catch {}
        }
        this.lkRoom = null;
        if (this.registered && this.creds) {
          if (this.mode === 'LIVEKIT') {
            this.emitState('LIVEKIT CLOUD', 'Micrófono y troncal Zadarma listos', 'ok');
          } else {
            this.emitState('LISTO · ' + this.creds.sip_extension, 'Audio WebRTC conectado', 'ok');
          }
        }
      },

      async handleSip(raw, onRegDone) {
        const msg = parseSipMsg(raw);
        if (!msg.isResponse) {
          if (msg.method === 'OPTIONS') {
            const toHdr = msg.h('to').includes('tag=') ? msg.h('to') : (msg.h('to') + ';tag=' + sipRand(8));
            this.replyToRequest(msg, 200, 'OK', toHdr);
            return;
          }
          if (msg.method === 'BYE') {
            this.replyToRequest(msg, 200, 'OK');
            if (this.call && this.call.callId === msg.h('call-id')) {
              this.cleanupCall();
              hooks.onRemoteHangup?.();
            }
            return;
          }
          if (msg.method === 'CANCEL') {
            this.replyToRequest(msg, 200, 'OK');
            if (this.call && this.call.callId === msg.h('call-id')) {
              if (this.call.incomingReq) this.replyToRequest(this.call.incomingReq, 487, 'Request Terminated', this.call.toHeader);
              this.cleanupCall();
            }
            return;
          }
          if (msg.method === 'INVITE') {
            if (this.call) { this.replyToRequest(msg, 486, 'Busy Here', msg.h('to') + ';tag=' + sipRand(8)); return; }
            const toHeader = msg.h('to') + ';tag=' + sipRand(10);
            const cm = /<([^>]+)>/.exec(msg.h('contact'));
            this.call = {
              direction: 'IN', state: 'RINGING', callId: msg.h('call-id'),
              fromHeader: toHeader, toHeader: msg.h('from'), remoteContact: cm ? cm[1] : msg.uri,
              cseq: 10, incomingReq: msg, muted: false, held: false
            };
            this.replyToRequest(msg, 100, 'Trying', msg.h('to'));
            this.replyToRequest(msg, 180, 'Ringing', toHeader);
            hooks.onIncoming?.(msg.h('from').split('<')[0].replace(/"/g, '').trim() || msg.h('from'));
            this.emitState('TIMBRANDO', 'Llamada entrante', 'warn');
            return;
          }
          return;
        }

        const cseqHdr = msg.h('cseq');
        const cseqMethod = (cseqHdr.split(/\s+/)[1] || '').toUpperCase();
        const cseqNum = Number(cseqHdr.split(/\s+/)[0] || 0);

        if (cseqMethod === 'REGISTER') {
          if ((msg.status === 401 || msg.status === 407) && this.regCseq < 4) {
            this.regCseq++;
            this.sendRegister(msg.h(msg.status === 407 ? 'proxy-authenticate' : 'www-authenticate'), msg.status);
          } else if (msg.status === 200) {
            this.registered = true;
            this.emitState('LISTO · ' + this.creds.sip_extension, 'Audio WebRTC conectado', 'ok');
            clearInterval(this.regTimer);
            this.regTimer = setInterval(() => { if (this.registered) { this.regCseq++; this.sendRegister(); } }, 90000);
            onRegDone?.(true);
          } else if (msg.status >= 400) {
            this.registered = false;
            this.emitState('ERROR ' + msg.status, 'Registro rechazado', 'bad');
            onRegDone?.(false);
          }
          return;
        }

        if (cseqMethod === 'INVITE' && this.call && this.call.callId === msg.h('call-id')) {
          const k = this.call;
          if (msg.status === 100) return;
          if (msg.status === 180 || msg.status === 183) {
            k.state = 'RINGING';
            this.emitState('TIMBRANDO', 'Llamando (' + msg.status + ')', 'warn');
            if (msg.body && k.pc && k.pc.signalingState === 'have-local-offer') {
              try { await k.pc.setRemoteDescription({ type: 'pranswer', sdp: rewriteLocalDockerIce(msg.body, this.creds?.wsUrl) }); } catch {}
            }
            return;
          }
          if ((msg.status === 401 || msg.status === 407) && k.cseq < 4) {
            this.sendAck(k.targetUri, msg.h('to') || k.toHeader, cseqNum, k.inviteBranch);
            k.cseq++;
            k.inviteBranch = 'z9hG4bK' + sipRand(12);
            this.sendInvite(msg.h(msg.status === 407 ? 'proxy-authenticate' : 'www-authenticate'), msg.status);
            return;
          }
          if (msg.status === 200) {
            k.toHeader = msg.h('to') || k.toHeader;
            const cm = /<([^>]+)>/.exec(msg.h('contact'));
            if (cm) k.remoteContact = cm[1];
            this.sendAck(k.remoteContact, k.toHeader, cseqNum);
            if (msg.body && k.pc && k.pc.signalingState !== 'stable') {
              try { await k.pc.setRemoteDescription({ type: 'answer', sdp: rewriteLocalDockerIce(msg.body, this.creds?.wsUrl) }); } catch {}
            }
            k.state = 'CONNECTED';
            try { if (k.recorder && k.recorder.state === 'inactive') k.recorder.start(1000); } catch {}
            this.emitState('EN LLAMADA', 'Grabando audio · Ext. ' + this.creds.sip_extension, 'ok');
            hooks.onAnswered?.();
            return;
          }
          if (msg.status >= 400) {
            this.sendAck(k.targetUri, msg.h('to') || k.toHeader, cseqNum, k.inviteBranch);
            const code = msg.status;
            this.cleanupCall();
            const hint = [402, 403, 603].includes(code)
              ? 'Zadarma rechazó la salida (SIP ' + code + ' · revisa saldo). Prueba gratis con 4444 o Eco *43.'
              : code === 486 ? 'Línea ocupada (SIP 486).'
              : code === 480 || code === 408 ? 'Sin respuesta (SIP ' + code + ').'
              : 'No se completó la llamada (SIP ' + code + ').';
            hooks.onToast?.(hint, true);
            hooks.onFailed?.(code);
          }
        }
      }
    };
    return phone;
  }

  global.createKuotaWebRtcPhone = createKuotaWebRtcPhone;
  global.__kuotaMd5Hex = md5Hex;
})(window);
