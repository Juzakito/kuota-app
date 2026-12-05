/* Kuota Desktop Store Studio · SPA estático con CSP estricta (sin unsafe-inline) */
'use strict';

(function () {
  const SESSION_KEY = 'kuota.studio.session.v1';
  const DEVICE_KEY = 'kuota.studio.device_id';
  const PAID_STATUSES = ['PAID', 'ACCEPTED', 'SHIPPED', 'DELIVERED', 'FULFILLED'];
  const VALID_VIEWS = new Set([
    'home',
    'products',
    'product_editor',
    'collections',
    'inventory',
    'orders',
    'refunds',
    'finances',
    'reconciliation',
    'customers',
    'marketing',
    'online_store',
    'mcp_agents',
    'sell_link',
    'settings'
  ]);

  const fmt = (c) =>
    'S/ ' +
    (Number(c || 0) / 100).toLocaleString('es-PE', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });

  const esc = (s) =>
    String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

  /** Sanitiza HTML enriquecido en el cliente usando DOMParser antes de hidratar contenteditable. */
  function sanitizeRichClient(rawHtml) {
    if (!rawHtml || typeof rawHtml !== 'string') return '';
    try {
      const doc = new DOMParser().parseFromString(rawHtml, 'text/html');
      const allowed = new Set(['B', 'STRONG', 'I', 'EM', 'S', 'STRIKE', 'U', 'P', 'BR', 'DIV', 'SPAN', 'H1', 'H2', 'H3', 'UL', 'OL', 'LI', 'A']);
      const walk = (node) => {
        const children = Array.from(node.childNodes);
        for (const child of children) {
          if (child.nodeType === Node.ELEMENT_NODE) {
            const tag = child.tagName;
            if (!allowed.has(tag)) {
              if (['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'SVG', 'MATH'].includes(tag)) {
                child.remove();
              } else {
                walk(child);
                while (child.firstChild) node.insertBefore(child.firstChild, child);
                child.remove();
              }
              continue;
            }
            const attrs = Array.from(child.attributes);
            for (const a of attrs) {
              const name = a.name.toLowerCase();
              if (tag === 'A' && name === 'href' && /^https?:\/\//i.test(a.value.trim())) {
                child.setAttribute('target', '_blank');
                child.setAttribute('rel', 'noopener noreferrer');
              } else if (name === 'style') {
                const m = a.value.match(/text-align\s*:\s*(left|center|right)/i);
                if (m) child.setAttribute('style', 'text-align:' + m[1].toLowerCase());
                else child.removeAttribute('style');
              } else if (!(tag === 'A' && (name === 'target' || name === 'rel'))) {
                child.removeAttribute(a.name);
              }
            }
            walk(child);
          } else if (child.nodeType === Node.COMMENT_NODE) {
            child.remove();
          }
        }
      };
      walk(doc.body);
      return doc.body.innerHTML;
    } catch {
      return esc(rawHtml);
    }
  }

  function getDeviceId() {
    let id = localStorage.getItem(DEVICE_KEY);
    if (!id || !/^studio-[A-Za-z0-9_-]{10,56}$/.test(id)) {
      id = 'studio-' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
      localStorage.setItem(DEVICE_KEY, id);
    }
    return id;
  }

  function getSession() {
    try {
      const s = JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null');
      if (s && s.merchant_id && s.identity_token) return s;
      return null;
    } catch {
      return null;
    }
  }

  function saveSession(s) {
    if (s && s.merchant_id && s.identity_token) {
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(s));
    } else {
      sessionStorage.removeItem(SESSION_KEY);
    }
  }

  let toastTimer = null;
  function showToast(msg) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = String(msg || '');
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 3400);
  }

  // Single-flight refresh token rotation: evita carreras concurrentes que revocarían la familia de tokens.
  let refreshPromise = null;
  async function refreshSessionToken() {
    if (refreshPromise) return refreshPromise;
    const s = getSession();
    if (!s || !s.refresh_token) return false;
    refreshPromise = (async () => {
      try {
        const res = await fetch('/api/v1/auth/token/refresh', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Device-Id': getDeviceId(),
            'X-Kuota-Client': 'studio'
          },
          body: JSON.stringify({ refresh_token: s.refresh_token })
        });
        if (!res.ok) return false;
        const data = await res.json().catch(() => null);
        if (!data || !data.identity_token) return false;
        const cur = getSession() || s;
        saveSession({
          ...cur,
          identity_token: data.identity_token,
          refresh_token: data.refresh_token || cur.refresh_token,
          access_token: data.access_token || cur.access_token
        });
        return true;
      } catch {
        return false;
      } finally {
        refreshPromise = null;
      }
    })();
    return refreshPromise;
  }

  function expireSession(message) {
    stopSyncStream();
    saveSession(null);
    state.storeData = null;
    state.dirty = false;
    render();
    if (message) showToast(message);
  }

  async function api(path, opts = {}, isRetry = false) {
    const s = getSession();
    const headers = {
      'X-Device-Id': getDeviceId(),
      'X-Kuota-Client': 'studio',
      ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
      ...(s && s.merchant_id ? { 'X-Merchant-Id': s.merchant_id } : {}),
      ...(s && s.identity_token ? { 'X-Merchant-Token': s.identity_token } : {}),
      ...(s && s.access_token ? { Authorization: 'Bearer ' + s.access_token } : {}),
      ...(opts.headers || {})
    };
    const res = await fetch('/api/v1' + path, { ...opts, headers });
    const data = res.status === 204 ? null : await res.json().catch(() => ({}));
    if (!res.ok) {
      const code = data && data.error && data.error.code;
      const canRefresh =
        res.status === 401 &&
        !isRetry &&
        path !== '/auth/sessions' &&
        path !== '/auth/token/refresh' &&
        code !== 'PIN_INVALID';
      if (canRefresh) {
        const refreshed = await refreshSessionToken();
        if (refreshed) return api(path, opts, true);
        expireSession('Tu sesión venció. Inicia sesión nuevamente.');
      }
      throw new Error((data && data.error && data.error.message) || 'Error HTTP ' + res.status);
    }
    return data;
  }

  // Modal accesible in-app (reemplaza prompt() / confirm())
  let modalCleanup = null;
  function closeModal() {
    const host = document.getElementById('modalHost');
    if (host) host.innerHTML = '';
    if (modalCleanup) {
      modalCleanup();
      modalCleanup = null;
    }
  }

  function openModal(opts) {
    closeModal();
    const host = document.getElementById('modalHost');
    if (!host) return;
    host.innerHTML =
      '<div class="modal-backdrop" id="modalBackdrop" role="presentation">' +
      '<div class="modal-panel" role="dialog" aria-modal="true" aria-labelledby="modalTitle">' +
      '<h2 class="modal-title" id="modalTitle">' + esc(opts.title || '') + '</h2>' +
      (opts.desc ? '<p class="modal-desc">' + esc(opts.desc) + '</p>' : '') +
      '<div id="modalBody">' + (opts.bodyHtml || '') + '</div>' +
      '<div class="modal-foot" id="modalFoot"></div>' +
      '</div></div>';

    const foot = document.getElementById('modalFoot');
    const buttons = opts.buttons || [{ label: 'Cerrar', cls: 'btn btn-outline', onClick: closeModal }];
    buttons.forEach((b) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = b.cls || 'btn btn-outline';
      btn.textContent = b.label;
      btn.addEventListener('click', () => b.onClick && b.onClick(btn));
      foot.appendChild(btn);
    });

    const onKey = (e) => {
      if (e.key === 'Escape') {
        closeModal();
        if (opts.onCancel) opts.onCancel();
      }
    };
    const onBg = (e) => {
      if (e.target && e.target.id === 'modalBackdrop') {
        closeModal();
        if (opts.onCancel) opts.onCancel();
      }
    };
    document.addEventListener('keydown', onKey);
    const bg = document.getElementById('modalBackdrop');
    if (bg) bg.addEventListener('click', onBg);
    modalCleanup = () => {
      document.removeEventListener('keydown', onKey);
    };
    const firstInput = host.querySelector('input, textarea, select, button');
    if (firstInput) firstInput.focus();
  }

  function confirmModal(title, desc, confirmLabel = 'Confirmar', danger = false) {
    return new Promise((resolve) => {
      openModal({
        title,
        desc,
        onCancel: () => resolve(false),
        buttons: [
          { label: 'Cancelar', cls: 'btn btn-outline', onClick: () => { closeModal(); resolve(false); } },
          { label: confirmLabel, cls: danger ? 'btn btn-danger' : 'btn btn-primary', onClick: () => { closeModal(); resolve(true); } }
        ]
      });
    });
  }

  function promptModal(title, desc, label, placeholder, defaultVal = '') {
    return new Promise((resolve) => {
      openModal({
        title,
        desc,
        bodyHtml:
          '<div class="field field-last"><label for="modalPromptInput">' + esc(label) + '</label>' +
          '<input class="input" id="modalPromptInput" placeholder="' + esc(placeholder || '') + '" value="' + esc(defaultVal) + '" /></div>',
        onCancel: () => resolve(null),
        buttons: [
          { label: 'Cancelar', cls: 'btn btn-outline', onClick: () => { closeModal(); resolve(null); } },
          {
            label: 'Aceptar',
            cls: 'btn btn-primary',
            onClick: () => {
              const val = (document.getElementById('modalPromptInput')?.value || '').trim();
              closeModal();
              resolve(val || null);
            }
          }
        ]
      });
      const inp = document.getElementById('modalPromptInput');
      if (inp) {
        inp.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            const val = inp.value.trim();
            closeModal();
            resolve(val || null);
          }
        });
      }
    });
  }

  // Global State
  const state = {
    view: 'home',
    catalogOpen: true,
    loading: false,
    dirty: false,
    storeData: null,
    orders: [],
    refunds: [],
    mcpData: null,
    recData: null,
    lastCreatedMcpToken: null,
    editingProduct: null,
    draftPhotos: [],
    draftTags: [],
    draftCollections: [],
    orderStatusFilter: 'ALL',
    orderChannelFilter: 'ALL',
    previewMode: 'desktop',
    previewBump: Date.now(),
    syncLive: false
  };

  function parseHash() {
    const raw = (window.location.hash || '').replace(/^#\/?/, '').trim();
    if (!raw) return { view: 'home', productId: null };
    if (raw === 'product/new') return { view: 'product_editor', productId: 'new' };
    if (raw.startsWith('product/')) {
      return { view: 'product_editor', productId: decodeURIComponent(raw.slice(8)) };
    }
    return { view: VALID_VIEWS.has(raw) ? raw : 'home', productId: null };
  }

  function setHash(view, productId = null) {
    const next =
      view === 'product_editor'
        ? productId
          ? '#product/' + encodeURIComponent(productId)
          : '#product/new'
        : '#' + view;
    if (window.location.hash !== next) {
      history.pushState(null, '', next);
    }
  }

  async function navigateTo(nextView, product = null) {
    if (state.dirty) {
      const ok = await confirmModal(
        'Tienes cambios sin guardar',
        'Si cambias de sección ahora, perderás las ediciones que no hayas guardado.',
        'Salir sin guardar',
        true
      );
      if (!ok) return;
      state.dirty = false;
    }
    if (nextView === 'product_editor') {
      openProductEditor(product, true);
      return;
    }
    state.view = VALID_VIEWS.has(nextView) ? nextView : 'home';
    setHash(state.view);
    render();
  }

  let syncAbort = null;
  let syncTimer = null;
  let syncBackoff = 1500;
  let syncLastVer = 0;

  function stopSyncStream() {
    clearTimeout(syncTimer);
    syncTimer = null;
    if (syncAbort) {
      syncAbort.abort();
      syncAbort = null;
    }
    state.syncLive = false;
  }

  function updateSyncDot() {
    const el = document.getElementById('syncStatusPill');
    if (!el) return;
    el.innerHTML =
      '<span class="sync-dot ' +
      (state.syncLive ? '' : 'wait') +
      '"></span>' +
      (state.syncLive ? 'Sincronizado en tiempo real' : 'Conectando sincronización…');
  }

  async function refreshSilent(reasonMsg) {
    if (!getSession()) return;
    try {
      const [storeRes, ordRes, refRes, mcpRes, recRes] = await Promise.all([
        api('/store/me'),
        api('/store/me/orders').catch(() => ({ items: [] })),
        api('/store/me/refunds').catch(() => ({ items: [] })),
        api('/store/me/mcp-connectors').catch(() => null),
        api('/merchants/me/reconciliation/overview').catch(() => null)
      ]);
      state.storeData = storeRes;
      state.orders = Array.isArray(ordRes && ordRes.items) ? ordRes.items : [];
      state.refunds = Array.isArray(refRes && refRes.items) ? refRes.items : [];
      if (mcpRes) state.mcpData = mcpRes;
      if (recRes) state.recData = recRes;
      state.previewBump = Date.now();
      const editingViews = ['product_editor', 'online_store', 'settings', 'marketing', 'reconciliation'];
      if (!editingViews.includes(state.view) && !state.dirty) {
        render();
      } else {
        updateSyncDot();
      }
      if (reasonMsg) showToast(reasonMsg);
    } catch {
      /* noop */
    }
  }

  async function startSyncStream(afterRefresh = false) {
    const s = getSession();
    if (!s || !s.merchant_id || !s.identity_token) {
      stopSyncStream();
      return;
    }
    if (document.hidden) return;
    stopSyncStream();
    const ac = new AbortController();
    syncAbort = ac;
    let shouldReconnect = true;
    try {
      const res = await fetch('/api/v1/merchants/me/sync/stream', {
        method: 'GET',
        headers: {
          Accept: 'text/event-stream',
          'X-Device-Id': getDeviceId(),
          'X-Kuota-Client': 'studio',
          'X-Merchant-Id': s.merchant_id,
          'X-Merchant-Token': s.identity_token,
          ...(s.access_token ? { Authorization: 'Bearer ' + s.access_token } : {})
        },
        signal: ac.signal
      });
      if (res.status === 401 || res.status === 403) {
        shouldReconnect = false;
        if (!afterRefresh) {
          const ok = await refreshSessionToken();
          if (ok) {
            syncAbort = null;
            void startSyncStream(true);
            return;
          }
        }
        expireSession('Tu sesión venció o fue cerrada desde otro dispositivo.');
        return;
      }
      if (!res.ok || !res.body) throw new Error('SSE ' + res.status);
      syncBackoff = 1500;
      state.syncLive = true;
      updateSyncDot();

      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      let evName = 'message';
      while (!ac.signal.aborted) {
        const chunk = await reader.read();
        if (chunk.done) break;
        buf += dec.decode(chunk.value, { stream: true });
        const lines = buf.split(/\r?\n/);
        buf = lines.pop() || '';
        for (const line of lines) {
          if (!line) {
            evName = 'message';
            continue;
          }
          if (line.startsWith(':')) continue;
          if (line.startsWith('event:')) {
            evName = line.slice(6).trim();
            continue;
          }
          if (line.startsWith('data:')) {
            try {
              const p = JSON.parse(line.slice(5).trim());
              if (evName === 'connected') {
                const sv = Number((p && p.version) || 0);
                if (syncLastVer > 0 && sv > syncLastVer) refreshSilent('Sincronizado con tu app Kuota');
                syncLastVer = Math.max(syncLastVer, sv);
              } else if (evName === 'sync') {
                syncLastVer = Math.max(syncLastVer, Number((p && p.version) || 0));
                if (!p || p.source !== 'studio') {
                  const msg =
                    p && p.topic === 'orders'
                      ? 'Nuevo movimiento de pedido en vivo'
                      : p && p.topic === 'refunds'
                        ? 'Nueva solicitud o actualización de devolución'
                        : p && p.topic === 'sales'
                          ? 'Nueva venta registrada en tu app'
                          : 'Cambio sincronizado desde tu app móvil';
                  refreshSilent(msg);
                }
              }
            } catch {
              /* noop */
            }
          }
        }
      }
    } catch {
      if (ac.signal.aborted) return;
    } finally {
      if (syncAbort === ac) {
        syncAbort = null;
        state.syncLive = false;
        updateSyncDot();
        if (shouldReconnect && !document.hidden && getSession()) {
          const w = syncBackoff;
          syncBackoff = Math.min(20000, Math.round(syncBackoff * 1.6));
          syncTimer = setTimeout(() => startSyncStream(false), w);
        }
      }
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopSyncStream();
    else if (getSession()) {
      syncBackoff = 1500;
      void startSyncStream(false);
    }
  });

  window.addEventListener('popstate', () => {
    if (!getSession()) return;
    const h = parseHash();
    state.dirty = false;
    if (h.view === 'product_editor') {
      const found = h.productId && h.productId !== 'new'
        ? (state.storeData?.catalog || []).find((x) => x.product_id === h.productId) || null
        : null;
      openProductEditor(found, false);
    } else {
      state.view = h.view;
      render();
    }
  });

  async function loadStudioData() {
    state.loading = true;
    render();
    try {
      const [storeRes, ordRes, refRes, mcpRes, recRes] = await Promise.all([
        api('/store/me'),
        api('/store/me/orders').catch(() => ({ items: [] })),
        api('/store/me/refunds').catch(() => ({ items: [] })),
        api('/store/me/mcp-connectors').catch(() => null),
        api('/merchants/me/reconciliation/overview').catch(() => null)
      ]);
      state.storeData = storeRes;
      state.orders = Array.isArray(ordRes && ordRes.items) ? ordRes.items : [];
      state.refunds = Array.isArray(refRes && refRes.items) ? refRes.items : [];
      state.mcpData = mcpRes;
      state.recData = recRes;
      const h = parseHash();
      if (h.view === 'product_editor') {
        const found = h.productId && h.productId !== 'new'
          ? (storeRes.catalog || []).find((x) => x.product_id === h.productId) || null
          : null;
        state.editingProduct = found;
        state.draftPhotos = found && Array.isArray(found.photos) ? [...found.photos] : [];
        state.draftTags = found && Array.isArray(found.tags) ? [...found.tags] : [];
        state.draftCollections = found && Array.isArray(found.collections) ? [...found.collections] : [];
        state.view = 'product_editor';
      } else {
        state.view = h.view;
      }
      if (!syncAbort && !syncTimer) void startSyncStream(false);
    } catch (e) {
      showToast(e.message);
    } finally {
      state.loading = false;
      render();
    }
  }

  function openProductEditor(prod, updateHash = true) {
    state.editingProduct = prod || null;
    state.draftPhotos = prod && Array.isArray(prod.photos) ? [...prod.photos] : [];
    state.draftTags = prod && Array.isArray(prod.tags) ? [...prod.tags] : [];
    state.draftCollections = prod && Array.isArray(prod.collections) ? [...prod.collections] : [];
    state.dirty = false;
    state.view = 'product_editor';
    if (updateHash) setHash('product_editor', prod ? prod.product_id : null);
    render();
  }

  function compressImageFile(file, maxDim = 1000, quality = 0.82) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('No se pudo leer la imagen.'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('Archivo de imagen inválido.'));
        img.onload = () => {
          const canvas = document.createElement('canvas');
          const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
          canvas.width = Math.max(1, Math.round(img.width * scale));
          canvas.height = Math.max(1, Math.round(img.height * scale));
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL('image/jpeg', quality));
        };
        img.src = String(reader.result || '');
      };
      reader.readAsDataURL(file);
    });
  }

  /** Sube imagen comprimida al endpoint hospedado /api/v1/store/me/media y devuelve URL HTTPS inmutable. */
  async function uploadHostedImage(file, maxDim = 1000) {
    const dataUrl = await compressImageFile(file, maxDim, 0.82);
    const res = await api('/store/me/media', {
      method: 'POST',
      body: JSON.stringify({ image_base64: dataUrl })
    });
    if (!res || !res.media_url) throw new Error('No se recibió URL de imagen hospedada.');
    return res.media_url;
  }

  function renderRucBanner(sd) {
    if (!sd || sd.is_formal) return '';
    return (
      '<div class="info-banner info-banner-warn" role="status">' +
      '<div><strong>Requiere RUC verificado:</strong> Verifica tu RUC desde la app móvil Kuota para publicar tu tienda web, editar su diseño/configuración y cobrar con 360 Pay + boleta automática.</div>' +
      '</div>'
    );
  }

  function renderAuth() {
    document.getElementById('root').innerHTML =
      '<main class="auth-shell">' +
      '<form id="loginForm" class="auth-card" novalidate>' +
      '<div class="brand-row">' +
      '<img class="brand-logo-lg" src="/brand/KuotaLogotipo.png" alt="Kuota" />' +
      '<span class="brand-sub">Studio Desktop</span>' +
      '</div>' +
      '<h1 class="auth-title">Personaliza tu Tienda Agéntica</h1>' +
      '<p class="auth-sub">Inicia sesión con tu cuenta de comercio Kuota para editar tu web, productos, colecciones, inventario y diseño visual desde computadora.</p>' +
      '<div class="field">' +
      '<label for="authPhone">Celular registrado (9 dígitos)</label>' +
      '<input class="input" id="authPhone" name="phone" type="tel" autocomplete="tel" placeholder="9XXXXXXXX" maxlength="9" inputmode="numeric" pattern="[0-9]{9}" required />' +
      '</div>' +
      '<div class="field">' +
      '<label for="authPin">PIN de acceso (6 dígitos)</label>' +
      '<div class="input-pw-wrap">' +
      '<input class="input" id="authPin" name="pin" type="password" autocomplete="current-password" placeholder="••••••" minlength="6" maxlength="6" inputmode="numeric" pattern="[0-9]{6}" required />' +
      '<button type="button" class="pw-toggle" id="btnTogglePin" aria-label="Mostrar PIN" aria-pressed="false">' +
      '<svg class="nav-ico" viewBox="0 0 24 24"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>' +
      '</button>' +
      '</div>' +
      '</div>' +
      '<div id="authErr" class="auth-err" role="alert" aria-live="polite"></div>' +
      '<button class="btn btn-primary auth-submit" type="submit" id="authBtn">Entrar a Kuota Studio →</button>' +
      '<div class="auth-links">' +
      '<a href="/agentic">Crear tienda en Kuota</a>' +
      '<a href="mailto:contacto@kuota.pe?subject=Ayuda%20Kuota%20Studio">¿Olvidaste tu PIN o necesitas ayuda?</a>' +
      '</div>' +
      '</form>' +
      '<footer class="auth-foot">' +
      '<a href="/agentic">Kuota Agentic</a>' +
      '<a href="/legal/terminos">Términos</a>' +
      '<a href="/legal/privacidad">Privacidad</a>' +
      '<a href="/libro-de-reclamaciones">Libro de Reclamaciones</a>' +
      '</footer>' +
      '</main>';

    const phoneEl = document.getElementById('authPhone');
    const pinEl = document.getElementById('authPin');
    const togglePin = document.getElementById('btnTogglePin');
    if (phoneEl) {
      phoneEl.addEventListener('input', () => {
        const digits = phoneEl.value.replace(/\D/g, '');
        phoneEl.value = digits.length > 9 && digits.startsWith('51') ? digits.slice(2, 11) : digits.slice(0, 9);
      });
    }
    if (pinEl) {
      pinEl.addEventListener('input', () => {
        pinEl.value = pinEl.value.replace(/\D/g, '').slice(0, 6);
      });
    }
    if (togglePin && pinEl) {
      togglePin.addEventListener('click', () => {
        const visible = pinEl.type === 'text';
        pinEl.type = visible ? 'password' : 'text';
        togglePin.setAttribute('aria-pressed', String(!visible));
        togglePin.setAttribute('aria-label', visible ? 'Mostrar PIN' : 'Ocultar PIN');
      });
    }

    document.getElementById('loginForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const phone = (phoneEl?.value || '').replace(/\D/g, '').slice(-9);
      const pin = (pinEl?.value || '').trim();
      const btn = document.getElementById('authBtn');
      const err = document.getElementById('authErr');
      err.textContent = '';
      if (phone.length !== 9) {
        err.textContent = 'Ingresa tu celular peruano de 9 dígitos (empieza con 9).';
        phoneEl?.focus();
        return;
      }
      if (!/^\d{6}$/.test(pin)) {
        err.textContent = 'Ingresa tu PIN de seguridad de 6 dígitos.';
        pinEl?.focus();
        return;
      }
      btn.disabled = true;
      btn.textContent = 'Verificando…';
      try {
        const data = await api('/auth/sessions', {
          method: 'POST',
          body: JSON.stringify({ phone, pin, device_id: getDeviceId(), device_label: 'Kuota Studio Desktop' })
        });
        if (!data || !data.merchant_id || !data.identity_token) {
          throw new Error('Esta cuenta no tiene un perfil de comercio habilitado para Kuota Studio.');
        }
        saveSession({
          merchant_id: data.merchant_id,
          identity_token: data.identity_token,
          access_token: data.access_token,
          refresh_token: data.refresh_token,
          phone
        });
        await loadStudioData();
      } catch (ex) {
        err.textContent = ex.message || 'No se pudo iniciar sesión.';
        btn.disabled = false;
        btn.textContent = 'Entrar a Kuota Studio →';
      }
    });
  }

  function renderHome(sd) {
    const st = sd?.store;
    const hasStore = Boolean(st && st.status === 'LIVE');
    const hasProducts = (sd?.catalog || []).length > 0;
    const hasCustom = Boolean(
      st &&
        (st.hero_title ||
          st.banner_url ||
          st.announcement_enabled ||
          (st.font_family && st.font_family !== 'PLUS_JAKARTA'))
    );
    const steps = [
      {
        done: hasStore,
        title: 'Activa y publica tu tienda online',
        desc: hasStore ? 'Activa en ' + sd.storefront_url : 'Define el nombre, enlace /t/tu-tienda y métodos de entrega.',
        go: 'settings'
      },
      {
        done: hasProducts,
        title: 'Crea y enriquece tus productos',
        desc: 'Agrega fotos hospedadas, descripción rica, precios de oferta, colecciones, etiquetas y peso.',
        go: 'products'
      },
      {
        done: hasCustom,
        title: 'Personaliza el diseño web de tu tienda',
        desc: 'Configura colores, tipografía, banner Hero, barra de anuncios y estilo de catálogo con vista previa instantánea.',
        go: 'online_store'
      },
      {
        done: Boolean(sd?.stats?.paid_orders > 0),
        title: 'Crea links de cobro 360 Pay',
        desc: 'Genera enlaces instantáneos para cobrar por Yape, Plin o tarjeta con boleta automática.',
        go: 'sell_link'
      }
    ];
    const pct = Math.round((steps.filter((x) => x.done).length / steps.length) * 100);
    return (
      '<div class="page-head">' +
      '<div>' +
      '<h1 class="page-title">Bienvenido a <span class="title-accent">Kuota Studio<svg class="title-underline" viewBox="0 0 220 10" preserveAspectRatio="none"><path d="M2 7 C 65 2, 155 2, 218 6"/></svg></span></h1>' +
      '<p class="page-sub">Configura tu tienda online desde computadora. Todo cambio se refleja al instante en tu app móvil Kuota sin cerrar tu sesión del celular.</p>' +
      '</div>' +
      (sd?.storefront_url
        ? '<a class="btn btn-outline" href="' + esc(sd.storefront_url) + '" target="_blank" rel="noopener">Ver tienda en vivo ↗</a>'
        : '') +
      '</div>' +
      renderRucBanner(sd) +
      '<div class="card">' +
      '<div class="card-head"><strong class="card-head-title">Configuración inicial</strong><span class="card-head-meta">' + pct + '% completado</span></div>' +
      '<div class="progress-bar"><div class="progress-fill" id="homeProgressFill" data-pct="' + pct + '"></div></div>' +
      steps
        .map(
          (s, idx) =>
            '<button type="button" class="check-row ' + (s.done ? 'done' : '') + '" data-nav="' + s.go + '">' +
            '<div class="check-icon">' + (s.done ? 'OK' : idx + 1) + '</div>' +
            '<div class="check-body"><div class="check-title">' + esc(s.title) + '</div><div class="check-desc">' + esc(s.desc) + '</div></div>' +
            '<span class="check-arrow">→</span>' +
            '</button>'
        )
        .join('') +
      '</div>' +
      '<div class="flow-card">' +
      '<div class="row-between">' +
      '<div>' +
      '<div class="flow-eyebrow">Ecosistema conectado en tiempo real</div>' +
      '<div class="flow-headline">Un solo catálogo, ventas por Web, WhatsApp y Agentes IA</div>' +
      '</div>' +
      '<button type="button" class="btn btn-sm btn-white" data-nav="marketing">Simular compra agéntica →</button>' +
      '</div>' +
      '<svg class="flow-wire" viewBox="0 0 800 18" preserveAspectRatio="none"><line x1="20" y1="9" x2="780" y2="9"/></svg>' +
      '<div class="flow-nodes">' +
      '<div class="flow-node"><div class="flow-node-k">ORIGEN</div><div class="flow-node-t">App Kuota Android</div><div class="flow-node-s">POS, Yape/Plin y Stock</div></div>' +
      '<div class="flow-node"><div class="flow-node-k">EDICIÓN PC</div><div class="flow-node-t">Kuota Studio</div><div class="flow-node-s">Diseño, colecciones y SKU</div></div>' +
      '<div class="flow-node"><div class="flow-node-k">TIENDA WEB</div><div class="flow-node-t">/t/' + esc(sd?.store?.slug || 'tu-tienda') + '</div><div class="flow-node-s">Checkout 360 Pay + Boleta</div></div>' +
      '<div class="flow-node"><div class="flow-node-k">AGENTIC COMMERCE</div><div class="flow-node-t">UCP · MCP · WhatsApp</div><div class="flow-node-s">Claude, ChatGPT y Gemini</div></div>' +
      '</div>' +
      '</div>'
    );
  }

  function renderProducts(sd) {
    const items = sd?.catalog || [];
    return (
      '<div class="page-head">' +
      '<div>' +
      '<h1 class="page-title">Productos</h1>' +
      '<p class="page-sub">' + items.length + ' productos sincronizados entre tu app móvil, tu tienda web y agentes IA.</p>' +
      '</div>' +
      '<div class="page-actions">' +
      '<button type="button" class="btn btn-outline" id="btnImportCsv">Importar CSV</button>' +
      '<button type="button" class="btn btn-primary" id="btnNewProd">+ Crear producto</button>' +
      '</div>' +
      '</div>' +
      '<div class="card">' +
      '<div class="table-toolbar">' +
      '<input class="input input-search" id="prodSearch" placeholder="Buscar por nombre, SKU, categoría o etiqueta…" aria-label="Buscar productos" />' +
      '</div>' +
      '<div class="table-wrap"><table>' +
      '<thead><tr><th>Producto</th><th>Estado</th><th>Precio</th><th>Stock</th><th>Colecciones / Tags</th><th class="col-right">Acción</th></tr></thead>' +
      '<tbody id="prodTbody">' +
      (!items.length
        ? '<tr><td colspan="6" class="empty-cell">Aún no tienes productos. Haz clic en <strong>+ Crear producto</strong> o importa un CSV.</td></tr>'
        : items
            .map(
              (p) =>
                '<tr data-search="' +
                esc((p.name + ' ' + (p.sku || '') + ' ' + p.category + ' ' + (p.tags || []).join(' ')).toLowerCase()) +
                '">' +
                '<td><div class="prod-cell"><div class="prod-thumb">' +
                (p.photos && p.photos[0]
                  ? '<img src="' + esc(p.photos[0]) + '" alt="' + esc(p.name) + '" />'
                  : esc(p.name.slice(0, 2).toUpperCase())) +
                '</div><div><div class="prod-name">' + esc(p.name) + '</div><div class="muted-sm">' +
                esc(p.category) + (p.sku ? ' · SKU ' + esc(p.sku) : '') +
                '</div></div></div></td>' +
                '<td><span class="pill ' +
                (p.status === 'PUBLISHED' ? 'pill-green' : p.status === 'DRAFT' ? 'pill-amber' : 'pill-gray') +
                '">' +
                (p.status === 'PUBLISHED' ? 'Publicado' : p.status === 'DRAFT' ? 'Borrador' : 'Archivado') +
                '</span>' +
                (p.hidden_from_storefront ? ' <span class="pill pill-purple">Solo enlace</span>' : '') +
                '</td>' +
                '<td><strong>' + fmt(p.price_cents) + '</strong>' +
                (p.compare_at_price_cents && p.compare_at_price_cents > p.price_cents
                  ? '<div class="strike-price">' + fmt(p.compare_at_price_cents) + '</div>'
                  : '') +
                '</td>' +
                '<td>' +
                (p.available_stock === null
                  ? '<span class="muted-sm">Ilimitado</span>'
                  : '<strong>' + p.available_stock + '</strong>') +
                '</td>' +
                '<td>' +
                (p.collections || []).slice(0, 2).map((c) => '<span class="pill pill-gray pill-gap">' + esc(c) + '</span>').join('') +
                (p.tags || []).slice(0, 3).map((t) => '<span class="pill pill-purple pill-gap">#' + esc(t) + '</span>').join('') +
                '</td>' +
                '<td class="col-right">' +
                '<button type="button" class="btn btn-outline btn-sm" data-edit-prod="' + esc(p.product_id) + '">Editar</button>' +
                '<button type="button" class="btn btn-outline btn-sm ml-6" data-dup-prod="' + esc(p.product_id) + '">Duplicar</button>' +
                '<button type="button" class="btn btn-danger btn-sm ml-6" data-del-prod="' + esc(p.product_id) + '" data-del-name="' + esc(p.name) + '">Eliminar</button>' +
                '</td></tr>'
            )
            .join('')) +
      '</tbody></table></div></div>'
    );
  }

  function renderMediaGalleryInner() {
    return (
      state.draftPhotos
        .map(
          (u, idx) =>
            '<div class="media-thumb">' +
            (idx === 0 ? '<span class="media-cover-badge">Portada</span>' : '') +
            '<img src="' + esc(u) + '" alt="Foto ' + (idx + 1) + '" />' +
            '<button type="button" class="media-rm" data-rm-photo="' + idx + '" aria-label="Quitar foto ' + (idx + 1) + '">×</button>' +
            (state.draftPhotos.length > 1
              ? '<div class="media-actions">' +
                (idx > 0
                  ? '<button type="button" class="media-mv" data-mv-photo="' + idx + '" data-mv-dir="-1" title="Mover izquierda">←</button>'
                  : '<span></span>') +
                (idx < state.draftPhotos.length - 1
                  ? '<button type="button" class="media-mv" data-mv-photo="' + idx + '" data-mv-dir="1" title="Mover derecha">→</button>'
                  : '<span></span>') +
                '</div>'
              : '') +
            '</div>'
        )
        .join('') +
      (state.draftPhotos.length < 8
        ? '<label class="media-add" title="Subir imagen desde tu computadora">+<span>Subir foto</span><input type="file" id="pePhotoFile" accept="image/*" multiple class="hidden" /></label>'
        : '')
    );
  }

  function renderTagsInner() {
    return state.draftTags
      .map(
        (t, i) =>
          '<span class="tag-chip">' +
          esc(t) +
          ' <button type="button" data-rm-tag="' + i + '" aria-label="Quitar etiqueta ' + esc(t) + '">×</button></span>'
      )
      .join('');
  }

  function syncMediaGalleryDom() {
    const box = document.getElementById('mediaGallery');
    if (!box) return;
    box.innerHTML = renderMediaGalleryInner();
    bindMediaGalleryEvents();
  }

  function syncTagsDom() {
    const wrap = document.getElementById('peTagsWrap');
    if (!wrap) return;
    wrap.innerHTML = renderTagsInner();
    wrap.querySelectorAll('[data-rm-tag]').forEach((b) => {
      b.addEventListener('click', () => {
        state.draftTags.splice(Number(b.getAttribute('data-rm-tag')), 1);
        state.dirty = true;
        syncTagsDom();
      });
    });
  }

  function renderProductEditor(sd) {
    const p = state.editingProduct;
    const cols = sd?.collections || [];
    const variantsText = (p?.variants || []).map((v) => v.name + ': ' + (v.options || []).join(', ')).join('\n');
    const directUrl = p && sd?.storefront_url ? sd.storefront_url + '?p=' + encodeURIComponent(p.product_id) : '';
    const safeRich = p?.rich_description_html ? sanitizeRichClient(p.rich_description_html) : esc(p?.description || '');
    const isKg = p?.weight_unit === 'kg';

    return (
      '<div class="page-head">' +
      '<div class="page-head-left">' +
      '<button type="button" class="btn btn-outline btn-sm" data-nav="products">← Volver</button>' +
      '<h1 class="page-title">' + (p ? 'Editar producto' : 'Crear producto') + '</h1>' +
      '</div>' +
      '<div class="page-actions">' +
      '<button type="button" class="btn btn-outline" data-nav="products">Descartar</button>' +
      '<button type="button" class="btn btn-primary" id="btnSaveProduct">' + (p ? 'Guardar cambios' : 'Agregar producto') + '</button>' +
      '</div>' +
      '</div>' +
      '<div class="editor-grid" id="productEditorForm">' +
      '<div class="stack-col">' +
      '<div class="card card-pad">' +
      '<div class="card-label">Producto</div>' +
      '<div class="field"><label for="peTitle">Título</label>' +
      '<input class="input" id="peTitle" placeholder="Ej. Casaca Denim Oversize Azul" value="' + esc(p?.name || '') + '" /></div>' +
      '<div class="field field-last"><label for="peRichEditor">Descripción</label>' +
      '<div class="rt-wrap">' +
      '<div class="rt-toolbar">' +
      '<button type="button" class="rt-btn" data-cmd="bold" title="Negrita"><b>B</b></button>' +
      '<button type="button" class="rt-btn" data-cmd="italic" title="Cursiva"><i>I</i></button>' +
      '<button type="button" class="rt-btn" data-cmd="strikeThrough" title="Tachado"><s>S</s></button>' +
      '<button type="button" class="rt-btn" data-cmd="justifyLeft" title="Alinear izquierda">≡</button>' +
      '<button type="button" class="rt-btn" data-cmd="justifyCenter" title="Centrar">≣</button>' +
      '<button type="button" class="rt-btn" data-cmd="justifyRight" title="Derecha">≢</button>' +
      '<button type="button" class="rt-btn" data-cmd="formatBlock" data-val="H2" title="Título H2">H2</button>' +
      '<button type="button" class="rt-btn" data-cmd="formatBlock" data-val="H3" title="Subtítulo H3">H3</button>' +
      '<button type="button" class="rt-btn" id="rtLinkBtn" title="Enlace">Link</button>' +
      '<button type="button" class="rt-btn" data-cmd="insertUnorderedList" title="Lista">•≡</button>' +
      '<button type="button" class="rt-btn" data-cmd="removeFormat" title="Limpiar formato">Tₓ</button>' +
      '</div>' +
      '<div id="peRichEditor" class="rt-editor" contenteditable="true" data-placeholder="Describe materiales, medidas, beneficios o detalles de entrega…">' + safeRich + '</div>' +
      '</div></div></div>' +
      '<div class="card card-pad">' +
      '<div class="row-between mb-14">' +
      '<div class="card-label card-label-tight">Multimedia (alojamiento Kuota)</div>' +
      '<button type="button" class="btn btn-ghost-link btn-sm" id="btnAddMediaUrl">+ Agregar media desde URL</button>' +
      '</div>' +
      '<div class="media-box" id="mediaGallery">' + renderMediaGalleryInner() + '</div>' +
      '<div class="help-text">Hasta 8 imágenes hospedadas en Kuota (sin límite de base64). Usa ← / → para elegir la portada.</div>' +
      '</div>' +
      '<div class="card card-pad">' +
      '<div class="card-label">Precios y Variantes</div>' +
      '<div class="grid-3">' +
      '<div class="field"><label for="pePrice">Precio (S/)</label><input class="input" id="pePrice" type="number" step="0.01" min="0.10" placeholder="0.00" value="' + (p ? (p.price_cents / 100).toFixed(2) : '') + '" /></div>' +
      '<div class="field"><label for="peComparePrice">Precio anterior (S/)</label><input class="input" id="peComparePrice" type="number" step="0.01" min="0" placeholder="Opcional" value="' + (p?.compare_at_price_cents ? (p.compare_at_price_cents / 100).toFixed(2) : '') + '" /></div>' +
      '<div class="field"><label for="peSku">SKU / Código</label><input class="input" id="peSku" placeholder="Ej. CAS-AZ-01" value="' + esc(p?.sku || '') + '" /></div>' +
      '</div>' +
      '<div class="field field-last"><label for="peVariants">Variantes (una línea por grupo: Nombre: Opción 1, Opción 2)</label>' +
      '<textarea class="textarea" id="peVariants" rows="3" placeholder="Talla: S, M, L, XL&#10;Color: Azul, Negro">' + esc(variantsText) + '</textarea></div>' +
      '</div></div>' +
      '<div class="stack-col">' +
      '<div class="card card-pad">' +
      '<div class="card-label">Estado del producto</div>' +
      '<div class="field"><label for="peStatus">Visibilidad</label><select class="select" id="peStatus">' +
      '<option value="PUBLISHED"' + (!p || p.status === 'PUBLISHED' ? ' selected' : '') + '>Publicado</option>' +
      '<option value="DRAFT"' + (p?.status === 'DRAFT' ? ' selected' : '') + '>Borrador</option>' +
      '<option value="ARCHIVED"' + (p?.status === 'ARCHIVED' ? ' selected' : '') + '>Archivado</option>' +
      '</select></div>' +
      '<label class="check-inline"><input type="checkbox" id="peHidden"' + (p?.hidden_from_storefront ? ' checked' : '') + ' /><span>Ocultar este producto</span></label>' +
      '<p class="help-text">Los productos ocultos no aparecen en la tienda ni en búsquedas. Solo son accesibles mediante enlace directo.</p>' +
      (directUrl ? '<button type="button" class="btn btn-outline btn-sm btn-full mt-8" id="btnCopyDirect" data-copy="' + esc(directUrl) + '">Copiar enlace directo</button>' : '') +
      '</div>' +
      '<div class="card card-pad">' +
      '<div class="card-label">Organización</div>' +
      '<div class="field"><label for="peCategory">Categoría</label><input class="input" id="peCategory" placeholder="Ej. Ropa y moda" value="' + esc(p?.category || 'General') + '" /></div>' +
      '<div class="field"><label>Colecciones</label>' +
      (cols.length
        ? '<div class="col-checklist">' +
          cols
            .map(
              (c) =>
                '<label class="check-inline"><input type="checkbox" class="pe-col-cb" value="' + esc(c.slug) + '"' +
                (state.draftCollections.includes(c.slug) || state.draftCollections.includes(c.name) ? ' checked' : '') +
                ' /><span>' + esc(c.name) + '</span></label>'
            )
            .join('') +
          '</div>'
        : '<div class="help-text">Aún no tienes colecciones. <a href="#collections" data-nav="collections" class="inline-link">Crear una →</a></div>') +
      '</div>' +
      '<div class="field field-last"><label for="peTagInput">Etiquetas (Tags)</label>' +
      '<div class="tag-input-row"><input class="input" id="peTagInput" placeholder="polo, oversize, negro" /><button type="button" class="btn btn-outline" id="btnAddTag">+</button></div>' +
      '<div class="chips-wrap" id="peTagsWrap">' + renderTagsInner() + '</div>' +
      '</div></div>' +
      '<div class="card card-pad">' +
      '<div class="card-label">Envío e Inventario</div>' +
      '<div class="field"><label for="peWeight">Peso</label>' +
      '<div class="weight-row">' +
      '<input class="input" id="peWeight" type="number" min="0" step="' + (isKg ? '0.01' : '1') + '" value="' +
      (p ? (isKg ? Number(p.weight_grams || 0) / 1000 : Number(p.weight_grams || 0)) : 0) +
      '" />' +
      '<select class="select" id="peWeightUnit" aria-label="Unidad de peso">' +
      '<option value="g"' + (!isKg ? ' selected' : '') + '>g</option>' +
      '<option value="kg"' + (isKg ? ' selected' : '') + '>kg</option>' +
      '</select></div></div>' +
      '<div class="field"><label for="peStock">Stock disponible (vacío = siempre disponible)</label>' +
      '<input class="input" id="peStock" type="number" min="0" placeholder="Siempre disponible" value="' +
      (p && p.stock !== null && p.stock !== undefined ? p.stock : '') +
      '" /></div>' +
      '<label class="check-inline"><input type="checkbox" id="peAgentExcluded"' + (p?.agent_excluded ? ' checked' : '') + ' /><span>Excluir este producto de agentes IA</span></label>' +
      '</div></div></div>'
    );
  }

  function renderCollections(sd) {
    const cols = sd?.collections || [];
    return (
      '<div class="page-head"><div><h1 class="page-title">Colecciones</h1><p class="page-sub">Agrupa productos (ej. Novedades, Ofertas, Invierno 2026) para mostrar filtros en tu tienda web.</p></div></div>' +
      '<div class="editor-grid">' +
      '<div class="card"><div class="table-wrap"><table>' +
      '<thead><tr><th>Colección</th><th>Slug</th><th>Descripción</th><th class="col-right">Acción</th></tr></thead>' +
      '<tbody>' +
      (!cols.length
        ? '<tr><td colspan="4" class="empty-cell">Sin colecciones creadas todavía.</td></tr>'
        : cols
            .map(
              (c) =>
                '<tr><td><strong>' + esc(c.name) + '</strong></td><td><code>' + esc(c.slug) + '</code></td>' +
                '<td class="muted-sm">' + esc(c.description || '—') + '</td>' +
                '<td class="col-right"><button type="button" class="btn btn-danger btn-sm" data-del-col="' + esc(c.id) + '" data-del-col-name="' + esc(c.name) + '">Eliminar</button></td></tr>'
            )
            .join('')) +
      '</tbody></table></div></div>' +
      '<form class="card card-pad" id="colForm">' +
      '<div class="card-label">Nueva colección</div>' +
      '<div class="field"><label for="colName">Nombre</label><input class="input" id="colName" placeholder="Ej. Más vendidos" required /></div>' +
      '<div class="field"><label for="colDesc">Descripción</label><textarea class="textarea" id="colDesc" rows="2" placeholder="Opcional"></textarea></div>' +
      '<div class="field"><label for="colImg">Imagen URL (opcional)</label><input class="input" id="colImg" placeholder="https://..." /></div>' +
      '<button class="btn btn-primary btn-full" type="submit">Crear colección</button>' +
      '</form></div>'
    );
  }

  function renderInventory(sd) {
    const items = sd?.catalog || [];
    return (
      '<div class="page-head"><div><h1 class="page-title">Inventario</h1><p class="page-sub">Edita existencias en tiempo real; las reservas de pedidos pendientes se liberan automáticamente.</p></div></div>' +
      '<div class="card"><div class="table-wrap"><table>' +
      '<thead><tr><th>Producto</th><th>SKU</th><th>Reservado</th><th>Disponible</th><th>Nuevo stock</th><th class="col-right">Guardar</th></tr></thead>' +
      '<tbody>' +
      (!items.length
        ? '<tr><td colspan="6" class="empty-cell">No hay productos en el catálogo.</td></tr>'
        : items
            .map(
              (p) =>
                '<tr><td><strong>' + esc(p.name) + '</strong></td><td>' + esc(p.sku || '—') + '</td>' +
                '<td>' + Number(p.reserved_stock || 0) + '</td>' +
                '<td><strong>' + (p.available_stock === null ? '∞' : p.available_stock) + '</strong></td>' +
                '<td><input class="input input-stock" type="number" min="0" aria-label="Stock de ' + esc(p.name) + '" id="inv-' + esc(p.product_id) + '" value="' + (p.stock === null ? '' : p.stock) + '" placeholder="Ilimitado" /></td>' +
                '<td class="col-right"><button type="button" class="btn btn-outline btn-sm" data-save-inv="' + esc(p.product_id) + '">Actualizar</button></td></tr>'
            )
            .join('')) +
      '</tbody></table></div></div>'
    );
  }

  function orderStatusPill(st) {
    if (PAID_STATUSES.includes(st)) return 'pill-green';
    if (['REJECTED', 'CANCELLED', 'REFUNDED'].includes(st)) return 'pill-red';
    return 'pill-amber';
  }

  function renderOrders() {
    const all = state.orders || [];
    const list = all.filter((o) => {
      if (state.orderStatusFilter === 'PAID_WAIT' && o.status !== 'PAID') return false;
      if (state.orderStatusFilter === 'IN_PROGRESS' && !['ACCEPTED', 'SHIPPED'].includes(o.status)) return false;
      if (state.orderStatusFilter === 'DONE' && !['DELIVERED', 'FULFILLED'].includes(o.status)) return false;
      if (state.orderStatusFilter === 'CLOSED' && !['CANCELLED', 'REJECTED', 'REFUNDED'].includes(o.status)) return false;
      if (state.orderChannelFilter !== 'ALL' && o.channel !== state.orderChannelFilter) return false;
      return true;
    });

    const filters = [
      { id: 'ALL', label: 'Todos (' + all.length + ')' },
      { id: 'PAID_WAIT', label: 'Por aceptar' },
      { id: 'IN_PROGRESS', label: 'En curso' },
      { id: 'DONE', label: 'Entregados' },
      { id: 'CLOSED', label: 'Cancelados / Reembolsados' }
    ];

    return (
      '<div class="page-head">' +
      '<div><h1 class="page-title">Pedidos</h1><p class="page-sub">Pedidos de Tienda Web, WhatsApp, Agente Kuota y Agentes Externos (UCP/MCP).</p></div>' +
      '<button type="button" class="btn btn-outline" id="btnRefreshOrders">Actualizar</button>' +
      '</div>' +
      '<div class="card">' +
      '<div class="table-toolbar">' +
      '<div class="filter-bar">' +
      filters
        .map(
          (f) =>
            '<button type="button" class="filter-chip ' + (state.orderStatusFilter === f.id ? 'active' : '') + '" data-ord-filter="' + f.id + '">' + esc(f.label) + '</button>'
        )
        .join('') +
      '</div>' +
      '<select class="select input-stock" id="ordChannelFilter" aria-label="Filtrar por canal">' +
      '<option value="ALL"' + (state.orderChannelFilter === 'ALL' ? ' selected' : '') + '>Todo canal</option>' +
      '<option value="WEB"' + (state.orderChannelFilter === 'WEB' ? ' selected' : '') + '>Web</option>' +
      '<option value="WHATSAPP"' + (state.orderChannelFilter === 'WHATSAPP' ? ' selected' : '') + '>WhatsApp</option>' +
      '<option value="KUOTA_AGENT"' + (state.orderChannelFilter === 'KUOTA_AGENT' ? ' selected' : '') + '>Agente Kuota</option>' +
      '<option value="EXTERNAL_AGENT"' + (state.orderChannelFilter === 'EXTERNAL_AGENT' ? ' selected' : '') + '>Agente Externo</option>' +
      '</select>' +
      '</div>' +
      '<div class="table-wrap"><table>' +
      '<thead><tr><th>Pedido</th><th>Comprador</th><th>Canal</th><th>Total</th><th>Estado</th><th class="col-right">Acciones</th></tr></thead>' +
      '<tbody>' +
      (!list.length
        ? '<tr><td colspan="6" class="empty-cell">No hay pedidos para el filtro seleccionado.</td></tr>'
        : list
            .map(
              (o) =>
                '<tr>' +
                '<td><strong>' + esc(o.id) + '</strong><div class="muted-xs">' + (o.boleta_number ? 'Boleta ' + esc(o.boleta_number) : '') + '</div></td>' +
                '<td>' + esc(o.buyer_name || 'Cliente') + '<div class="muted-xs">' + esc(o.buyer_phone || '') + '</div></td>' +
                '<td><span class="pill pill-gray">' + esc(o.channel) + '</span></td>' +
                '<td><strong>' + fmt(o.total_cents) + '</strong></td>' +
                '<td><span class="pill ' + orderStatusPill(o.status) + '">' + esc(o.status) + '</span></td>' +
                '<td class="col-right">' +
                '<button type="button" class="btn btn-outline btn-sm" data-ord-detail="' + esc(o.id) + '">Ver</button>' +
                (o.status === 'PAID'
                  ? '<button type="button" class="btn btn-primary btn-sm ml-6" data-ord-act="accept" data-ord-id="' + esc(o.id) + '">Aceptar</button>' +
                    '<button type="button" class="btn btn-danger btn-sm ml-6" data-ord-act="reject" data-ord-id="' + esc(o.id) + '">Rechazar</button>'
                  : '') +
                (o.status === 'ACCEPTED'
                  ? '<button type="button" class="btn btn-outline btn-sm ml-6" data-ord-act="ship" data-ord-id="' + esc(o.id) + '">Marcar enviado</button>'
                  : '') +
                (o.status === 'SHIPPED'
                  ? '<button type="button" class="btn btn-primary btn-sm ml-6" data-ord-act="deliver" data-ord-id="' + esc(o.id) + '">Validar entrega</button>'
                  : '') +
                '</td></tr>'
            )
            .join('')) +
      '</tbody></table></div></div>'
    );
  }

  function renderRefunds() {
    const list = state.refunds || [];
    return (
      '<div class="page-head">' +
      '<div><h1 class="page-title">Devoluciones y Notas de Crédito</h1><p class="page-sub">Aprueba reembolsos adjuntando tu constancia Yape/transferencia (emite Nota de Crédito NC01) o rechaza con sustento.</p></div>' +
      '<button type="button" class="btn btn-outline" id="btnRefreshRefunds">Actualizar</button>' +
      '</div>' +
      '<div class="card"><div class="table-wrap"><table>' +
      '<thead><tr><th>Solicitud</th><th>Pedido / Cliente</th><th>Monto</th><th>Motivo</th><th>Estado / NC</th><th class="col-right">Acciones</th></tr></thead>' +
      '<tbody>' +
      (!list.length
        ? '<tr><td colspan="6" class="empty-cell">No tienes solicitudes de devolución registradas.</td></tr>'
        : list
            .map((r) => {
              const pending = ['REQUESTED', 'APPROVED_AWAITING_PROOF', 'DISPUTED'].includes(r.status);
              const pillCls = r.status === 'COMPLETED' ? 'pill-green' : r.status === 'REJECTED' ? 'pill-red' : 'pill-amber';
              return (
                '<tr>' +
                '<td><strong>' + esc(r.id) + '</strong><div class="muted-xs">' + esc(r.created_at ? new Date(r.created_at).toLocaleString('es-PE') : '') + '</div></td>' +
                '<td><strong>' + esc(r.order_id) + '</strong><div class="muted-xs">' + esc(r.buyer_name || 'Cliente') + (r.buyer_phone ? ' · ' + esc(r.buyer_phone) : '') + '</div></td>' +
                '<td><strong>' + fmt(r.amount_cents || r.order_total_cents) + '</strong></td>' +
                '<td class="muted-sm">' + esc(r.reason || 'Sin detalle') + '</td>' +
                '<td><span class="pill ' + pillCls + '">' + esc(r.status) + '</span>' +
                (r.credit_note_number ? '<div class="muted-xs">' + esc(r.credit_note_number) + '</div>' : '') +
                '</td>' +
                '<td class="col-right">' +
                (pending
                  ? '<button type="button" class="btn btn-primary btn-sm" data-ref-act="APPROVE" data-ref-id="' + esc(r.id) + '" data-ref-order="' + esc(r.order_id) + '">Aprobar</button>' +
                    '<button type="button" class="btn btn-danger btn-sm ml-6" data-ref-act="REJECT" data-ref-id="' + esc(r.id) + '" data-ref-order="' + esc(r.order_id) + '">Rechazar</button>'
                  : '<span class="muted-xs">' + esc(r.proof_ref ? 'Ref: ' + r.proof_ref : 'Resuelto') + '</span>') +
                '</td></tr>'
              );
            })
            .join('')) +
      '</tbody></table></div></div>'
    );
  }

  function renderOnlineStore(sd) {
    const st = sd?.store || {};
    const liveUrl = sd?.storefront_url ? sd.storefront_url + '?preview=' + state.previewBump : '';
    const formalDisabled = !sd?.is_formal ? ' disabled' : '';

    return (
      '<div class="page-head">' +
      '<div><h1 class="page-title">Personalizador de Tienda Online</h1><p class="page-sub">Edita colores, tipografía, Hero y módulos con vista previa instantánea antes de publicar.</p></div>' +
      '<div class="page-actions">' +
      (sd?.storefront_url ? '<a class="btn btn-outline" href="' + esc(sd.storefront_url) + '" target="_blank" rel="noopener">Abrir web en vivo ↗</a>' : '') +
      '<button type="button" class="btn btn-primary" id="btnSaveTheme"' + formalDisabled + '>Guardar y publicar cambios</button>' +
      '</div></div>' +
      renderRucBanner(sd) +
      '<div class="customizer" id="themeEditorForm">' +
      '<div class="stack-sm">' +
      '<div class="card card-pad">' +
      '<div class="card-label">1. Barra de anuncios y Hero</div>' +
      '<label class="check-inline mb-12"><input type="checkbox" id="thAnnOn"' + (st.announcement_enabled ? ' checked' : '') + ' /><span>Mostrar barra de anuncio superior</span></label>' +
      '<div class="field"><label for="thAnnText">Texto de anuncio</label><input class="input" id="thAnnText" placeholder="Ej. Envío sin costo en Lima en pedidos desde S/ 99" value="' + esc(st.announcement_bar || '') + '" /></div>' +
      '<div class="field"><label for="thHeroTitle">Título principal (Hero)</label><input class="input" id="thHeroTitle" placeholder="' + esc(st.title || 'Tu tienda') + '" value="' + esc(st.hero_title || '') + '" /></div>' +
      '<div class="field"><label for="thHeroSub">Subtítulo (Hero)</label><textarea class="textarea" id="thHeroSub" rows="2" placeholder="Ej. Prendas hechas en Perú · Envíos el mismo día">' + esc(st.hero_subtitle || '') + '</textarea></div>' +
      '<div class="field field-last"><label for="thBanner">Banner de portada (URL o subir archivo)</label>' +
      '<div class="row-nowrap"><input class="input" id="thBanner" placeholder="https://..." value="' + esc(st.banner_url || '') + '" />' +
      '<label class="btn btn-outline btn-sm">Subir<input type="file" id="thBannerFile" accept="image/*" class="hidden" /></label></div></div>' +
      '</div>' +
      '<div class="card card-pad">' +
      '<div class="row-between mb-14"><div class="card-label card-label-tight">2. Colores, Tipografía y Layout</div><button type="button" class="btn btn-outline btn-sm" id="btnPresetKuota">Paleta oficial Kuota</button></div>' +
      '<div class="grid-2">' +
      '<div class="field"><label for="thColor">Color principal</label><div class="color-row"><input type="color" id="thColor" value="' + esc(st.theme_color || '#00248b') + '" /><span class="mono" id="thColorVal">' + esc(st.theme_color || '#00248b') + '</span></div></div>' +
      '<div class="field"><label for="thAccent">Color acento CTA</label><div class="color-row"><input type="color" id="thAccent" value="' + esc(st.accent_color || '#10b981') + '" /><span class="mono" id="thAccentVal">' + esc(st.accent_color || '#10b981') + '</span></div></div>' +
      '</div>' +
      '<div class="field"><label for="thBg">Color de fondo página</label><div class="color-row"><input type="color" id="thBg" value="' + esc(st.bg_color || '#f9f9ff') + '" /><span class="mono" id="thBgVal">' + esc(st.bg_color || '#f9f9ff') + '</span></div></div>' +
      '<div class="field"><label for="thFont">Tipografía</label><select class="select" id="thFont">' +
      '<option value="PLUS_JAKARTA"' + ((st.font_family || 'PLUS_JAKARTA') === 'PLUS_JAKARTA' ? ' selected' : '') + '>Plus Jakarta Sans (Moderna)</option>' +
      '<option value="INTER"' + (st.font_family === 'INTER' ? ' selected' : '') + '>Inter (Limpia / SaaS)</option>' +
      '<option value="PLAYFAIR"' + (st.font_family === 'PLAYFAIR' ? ' selected' : '') + '>Playfair Display (Editorial / Moda)</option>' +
      '<option value="SPACE_GROTESK"' + (st.font_family === 'SPACE_GROTESK' ? ' selected' : '') + '>Space Grotesk (Tech)</option>' +
      '<option value="SYSTEM"' + (st.font_family === 'SYSTEM' ? ' selected' : '') + '>Sistema (Ultra rápida)</option>' +
      '</select></div>' +
      '<div class="grid-2">' +
      '<div class="field field-last"><label for="thLayout">Estilo de catálogo</label><select class="select" id="thLayout">' +
      '<option value="GRID"' + ((st.layout_style || 'GRID') === 'GRID' ? ' selected' : '') + '>Grilla estándar</option>' +
      '<option value="EDITORIAL"' + (st.layout_style === 'EDITORIAL' ? ' selected' : '') + '>Editorial (fotos grandes)</option>' +
      '<option value="MINIMAL"' + (st.layout_style === 'MINIMAL' ? ' selected' : '') + '>Minimalista</option>' +
      '<option value="CATALOG"' + (st.layout_style === 'CATALOG' ? ' selected' : '') + '>Lista catálogo</option>' +
      '</select></div>' +
      '<div class="field field-last"><label for="thRadius">Botones</label><select class="select" id="thRadius">' +
      '<option value="SM"' + (st.button_radius === 'SM' ? ' selected' : '') + '>Recto (6px)</option>' +
      '<option value="MD"' + ((st.button_radius || 'MD') === 'MD' ? ' selected' : '') + '>Redondeado (12px)</option>' +
      '<option value="FULL"' + (st.button_radius === 'FULL' ? ' selected' : '') + '>Píldora</option>' +
      '</select></div></div></div>' +
      '<div class="card card-pad">' +
      '<div class="card-label">3. Redes sociales, pie de página y módulos</div>' +
      '<div class="field"><label for="thIg">Instagram URL</label><input class="input" id="thIg" placeholder="https://instagram.com/tutienda" value="' + esc(st.instagram_url || '') + '" /></div>' +
      '<div class="field"><label for="thTt">TikTok URL</label><input class="input" id="thTt" placeholder="https://tiktok.com/@tutienda" value="' + esc(st.tiktok_url || '') + '" /></div>' +
      '<div class="field"><label for="thFb">Facebook URL</label><input class="input" id="thFb" placeholder="https://facebook.com/tutienda" value="' + esc(st.facebook_url || '') + '" /></div>' +
      '<div class="field"><label for="thFooter">Texto de pie de página</label><input class="input" id="thFooter" placeholder="Ej. Envíos a todo el Perú · Atendemos por WhatsApp" value="' + esc(st.footer_text || '') + '" /></div>' +
      '<label class="check-inline mb-12"><input type="checkbox" id="thShowWa"' + (st.show_whatsapp_fab !== false ? ' checked' : '') + ' /><span>Mostrar botón de consulta WhatsApp</span></label>' +
      '<label class="check-inline"><input type="checkbox" id="thShowAgent"' + (st.show_agent_badge !== false ? ' checked' : '') + ' /><span>Mostrar barra Agentic Commerce (UCP/MCP)</span></label>' +
      '</div></div>' +
      '<div class="preview-shell">' +
      '<div class="preview-bar">' +
      '<div class="preview-url">Vista previa en tiempo real · ' + esc(sd?.storefront_url || 'Activa tu tienda para previsualizar') + '</div>' +
      '<div class="row-nowrap">' +
      '<button type="button" class="btn btn-sm ' + (state.previewMode === 'desktop' ? 'btn-primary' : 'btn-outline') + '" id="btnPrevDesk">Escritorio</button>' +
      '<button type="button" class="btn btn-sm ' + (state.previewMode === 'mobile' ? 'btn-primary' : 'btn-outline') + '" id="btnPrevMob">Móvil</button>' +
      '</div></div>' +
      '<div class="preview-frame-wrap">' +
      (liveUrl
        ? '<iframe id="previewIframe" title="Vista previa de tu tienda" class="preview-frame ' + (state.previewMode === 'mobile' ? 'mobile' : '') + '" src="' + esc(liveUrl) + '"></iframe>'
        : '<div class="preview-empty">Guarda y publica tu tienda en <strong>Configuración</strong> para activar la vista previa en vivo.</div>') +
      '</div></div></div>'
    );
  }

  function renderFinances(sd) {
    const s = sd?.stats || {};
    const ch = s.by_channel || {};
    const agentsTotal = Number(ch.whatsapp_cents || 0) + Number(ch.kuota_agent_cents || 0) + Number(ch.external_agent_cents || 0);
    return (
      '<div class="page-head"><div><h1 class="page-title">Finanzas de Tienda</h1><p class="page-sub">Resumen de ventas online por canal y liquidaciones 360 Pay (48 h hábiles).</p></div></div>' +
      '<div class="kpi-grid">' +
      '<div class="card card-pad card-lift stagger-1"><div class="card-label card-label-tight">Ingresos totales</div><div class="kpi-val" data-count-pen="' + Number(s.revenue_cents || 0) + '">' + fmt(s.revenue_cents) + '</div></div>' +
      '<div class="card card-pad card-lift stagger-2"><div class="card-label card-label-tight">Pedidos pagados</div><div class="kpi-val" data-count-int="' + Number(s.paid_orders || 0) + '">' + Number(s.paid_orders || 0) + '</div></div>' +
      '<div class="card card-pad card-lift stagger-3"><div class="card-label card-label-tight">Tienda Web</div><div class="kpi-val" data-count-pen="' + Number(ch.web_cents || 0) + '">' + fmt(ch.web_cents) + '</div></div>' +
      '<div class="card card-pad card-lift stagger-4"><div class="card-label card-label-tight">WhatsApp + Agentes IA</div><div class="kpi-val" data-count-pen="' + agentsTotal + '">' + fmt(agentsTotal) + '</div></div>' +
      '</div>' +
      '<div class="card card-pad">' +
      '<div class="card-label">Desglose por canal Agentic Commerce</div>' +
      '<table><thead><tr><th>Canal</th><th>Volumen confirmado</th></tr></thead><tbody>' +
      '<tr><td>Tienda Web (/t/' + esc(sd?.store?.slug || '...') + ')</td><td><strong>' + fmt(ch.web_cents) + '</strong></td></tr>' +
      '<tr><td>Agente WhatsApp</td><td><strong>' + fmt(ch.whatsapp_cents) + '</strong></td></tr>' +
      '<tr><td>Agente de Compras Kuota</td><td><strong>' + fmt(ch.kuota_agent_cents) + '</strong></td></tr>' +
      '<tr><td>Agentes Externos (UCP / MCP)</td><td><strong>' + fmt(ch.external_agent_cents) + '</strong></td></tr>' +
      '</tbody></table></div>'
    );
  }

  function renderCustomers() {
    const map = new Map();
    for (const o of state.orders || []) {
      const key = o.buyer_phone || o.buyer_name || o.id;
      const prev = map.get(key) || { name: o.buyer_name || 'Cliente Web', phone: o.buyer_phone || '—', totalOrders: 0, paidOrders: 0, spent: 0 };
      prev.totalOrders += 1;
      if (PAID_STATUSES.includes(o.status)) {
        prev.paidOrders += 1;
        prev.spent += Number(o.total_cents || 0);
      }
      map.set(key, prev);
    }
    const rows = Array.from(map.values()).sort((a, b) => b.spent - a.spent);
    return (
      '<div class="page-head"><div><h1 class="page-title">Clientes</h1><p class="page-sub">' + rows.length + ' compradores registrados (monto calculado solo con pedidos confirmados/pagados).</p></div></div>' +
      '<div class="card"><div class="table-wrap"><table>' +
      '<thead><tr><th>Nombre</th><th>Celular</th><th>Pedidos pagados / total</th><th>Total comprado</th></tr></thead>' +
      '<tbody>' +
      (!rows.length
        ? '<tr><td colspan="4" class="empty-cell">Aún no hay compradores en tu tienda online.</td></tr>'
        : rows
            .map(
              (c) =>
                '<tr><td><strong>' + esc(c.name) + '</strong></td><td>' + esc(c.phone) + '</td>' +
                '<td><strong>' + c.paidOrders + '</strong> <span class="muted-xs">/ ' + c.totalOrders + '</span></td>' +
                '<td><strong>' + fmt(c.spent) + '</strong></td></tr>'
            )
            .join('')) +
      '</tbody></table></div></div>'
    );
  }

  function renderMarketing(sd) {
    const st = sd?.store || {};
    const formalDisabled = !sd?.is_formal ? ' disabled' : '';
    return (
      '<div class="page-head">' +
      '<div><h1 class="page-title">Marketing, SEO y Agentes IA</h1><p class="page-sub">Controla cómo Google, ChatGPT, Gemini y el Agente Kuota encuentran y venden tu catálogo.</p></div>' +
      '<button type="button" class="btn btn-primary" id="btnSaveMarketing"' + formalDisabled + '>Guardar cambios</button>' +
      '</div>' +
      renderRucBanner(sd) +
      '<div class="editor-grid" id="marketingEditorForm">' +
      '<div class="stack-col">' +
      '<div class="card card-pad stagger-1">' +
      '<div class="card-label">Posicionamiento SEO (Google y Redes)</div>' +
      '<div class="field"><label for="mkSeoTitle">Título SEO (meta title)</label><input class="input" id="mkSeoTitle" placeholder="' + esc(st.title || '') + ' · Tienda oficial" value="' + esc(st.seo_title || '') + '" /></div>' +
      '<div class="field field-last"><label for="mkSeoDesc">Descripción SEO (meta description)</label><textarea class="textarea" id="mkSeoDesc" rows="3" placeholder="Compra online con Yape, Plin o tarjeta y boleta automática…">' + esc(st.seo_description || '') + '</textarea></div>' +
      '</div>' +
      '<div class="card card-pad stagger-2">' +
      '<div class="row-between mb-12">' +
      '<div><div class="card-label card-label-tight">Simulador en vivo · Comercio Agéntico (UCP + MCP)</div><div class="muted-sm mt-8">Así compra un cliente con tu catálogo real desde WhatsApp, Claude o ChatGPT</div></div>' +
      '<button type="button" class="btn btn-outline btn-sm" id="btnReplaySim">Volver a probar</button>' +
      '</div><div class="sim-box" id="agentSimBox"></div></div></div>' +
      '<div class="stack-col">' +
      '<div class="card card-pad stagger-2">' +
      '<div class="card-label">Protocolo Agentic Commerce (UCP + MCP)</div>' +
      '<div class="field"><label for="mkAgentsMode">Acceso de agentes IA</label><select class="select" id="mkAgentsMode">' +
      '<option value="ALL"' + ((st.agents_mode || 'ALL') === 'ALL' ? ' selected' : '') + '>Todos (Agente Kuota + Claude / ChatGPT / Gemini MCP &amp; UCP)</option>' +
      '<option value="KUOTA_ONLY"' + (st.agents_mode === 'KUOTA_ONLY' ? ' selected' : '') + '>Solo Agente Kuota</option>' +
      '<option value="NONE"' + (st.agents_mode === 'NONE' ? ' selected' : '') + '>Desactivado (solo compras directas web)</option>' +
      '</select></div>' +
      '<div class="field"><label for="mkMaxOrder">Monto máximo por pedido de agente (S/)</label><input class="input" id="mkMaxOrder" type="number" min="10" max="50000" value="' + Math.round(Number(st.agent_max_order_cents || 200000) / 100) + '" /></div>' +
      '<div class="divider"></div>' +
      '<div class="card-label">Conectar tu propio agente (Claude / ChatGPT / Grok)</div>' +
      '<div class="code-box">MCP URL: ' + esc(sd?.mcp_url || '—') + '<br/>UCP Manifest: ' + esc(sd?.ucp_url || '—') + '</div>' +
      '<div class="row-inline">' +
      '<button type="button" class="btn btn-outline btn-sm" data-copy="' + esc(sd?.mcp_url || '') + '">Copiar servidor MCP</button>' +
      '<button type="button" class="btn btn-outline btn-sm" data-copy="' + esc(sd?.ucp_url || '') + '">Copiar UCP JSON</button>' +
      '</div>' +
      '<p class="help-text">En Claude (Personalizar → Conectores → Añadir conector personalizado) o ChatGPT (Apps / MCP) pega tu URL MCP para consultar stock real y crear pedidos 360 Pay sin custodia.</p>' +
      '</div></div></div>'
    );
  }

  function renderReconciliation() {
    const rec = state.recData || { summary: {}, vouchers: [], bank_entries: [] };
    const sm = rec.summary || {};
    const vouchers = Array.isArray(rec.vouchers) ? rec.vouchers : [];
    const entries = Array.isArray(rec.bank_entries) ? rec.bank_entries : [];
    const stPill = (s) => {
      if (s === 'AUTO_MATCHED' || s === 'MANUAL_MATCHED') return '<span class="pill pill-green">Conciliado</span>';
      if (s === 'DUPLICATE_SUSPECT') return '<span class="pill pill-red">Duplicado · Alerta</span>';
      if (s === 'NEEDS_REVIEW') return '<span class="pill pill-amber">Revisar</span>';
      if (s === 'REJECTED') return '<span class="pill pill-gray">Rechazado</span>';
      return '<span class="pill pill-purple">Sin abono</span>';
    };

    return (
      '<div class="page-head">' +
      '<div>' +
      '<h1 class="page-title">Conciliación Bancaria en Tiempo Real</h1>' +
      '<p class="page-sub">Cruza automáticamente vouchers y capturas recibidas por WhatsApp contra tus abonos Yape/Plin y estados de cuenta BCP, BBVA, Interbank o Scotiabank.</p>' +
      '</div>' +
      '<button type="button" class="btn btn-outline btn-sm" id="btnRunReconcile">Ejecutar cruce ahora</button>' +
      '</div>' +
      '<div class="kpi-grid">' +
      '<div class="card card-pad card-lift stagger-1"><div class="card-label card-label-tight">Conciliados auto</div><div class="kpi-val kpi-val-green">' + Number(sm.matched_count || 0) + '</div><div class="muted-xs">' + fmt(sm.reconciled_cents || 0) + '</div></div>' +
      '<div class="card card-pad card-lift stagger-2"><div class="card-label card-label-tight">Pendientes / Revisar</div><div class="kpi-val">' + (Number(sm.unmatched_count || 0) + Number(sm.needs_review_count || 0)) + '</div><div class="muted-xs">' + fmt(sm.pending_cents || 0) + '</div></div>' +
      '<div class="card card-pad card-lift stagger-3"><div class="card-label card-label-tight">Alertas duplicados</div><div class="kpi-val kpi-val-red">' + Number(sm.duplicate_alerts_count || 0) + '</div><div class="muted-xs">Protección anti-fraude</div></div>' +
      '<div class="card card-pad card-lift stagger-4"><div class="card-label card-label-tight">Abonos bancarios</div><div class="kpi-val kpi-val-text">' + Number(sm.bank_total_entries || 0) + '</div><div class="muted-xs">' + fmt(sm.bank_total_cents || 0) + '</div></div>' +
      '</div>' +
      '<div class="editor-grid">' +
      '<div class="stack-sm">' +
      '<div class="card card-pad">' +
      '<div class="card-label">Vouchers de WhatsApp y pagos recibidos (' + vouchers.length + ')</div>' +
      '<div class="table-wrap"><table>' +
      '<thead><tr><th>Monto / Canal</th><th>Referencia / Pagador</th><th>Estado y Confianza</th><th class="col-right">Acción</th></tr></thead>' +
      '<tbody>' +
      (!vouchers.length
        ? '<tr><td colspan="4" class="empty-cell">Cuando un cliente envíe un voucher por WhatsApp o lo registres, aparecerá aquí y se cruzará en vivo.</td></tr>'
        : vouchers
            .map(
              (v) =>
                '<tr>' +
                '<td><strong>' + fmt(v.amount_cents) + '</strong><div class="muted-xs">' + esc(v.channel) + ' · ' + esc(v.source) + (v.ocr_provider && v.ocr_provider !== 'TEXT_PARSER' ? ' · ' + esc(v.ocr_provider) : '') + '</div></td>' +
                '<td><code class="mono-sm">' + esc(v.operation_ref || 'Sin ref') + '</code><div class="muted-xs">' + esc(v.payer_name || v.customer_phone || '') + '</div>' +
                (v.image_url ? '<a class="rec-link" href="' + esc(v.image_url) + '" target="_blank" rel="noopener">Ver captura ↗</a>' : '') +
                '</td>' +
                '<td>' + stPill(v.status) + '<div class="muted-xs mt-8">' + (v.confidence_score ? v.confidence_score + '% · ' : '') + esc(v.match_reason || '') + '</div></td>' +
                '<td class="col-right">' +
                (['UNMATCHED', 'NEEDS_REVIEW', 'DUPLICATE_SUSPECT'].includes(v.status)
                  ? '<button type="button" class="btn btn-outline btn-sm" data-approve-vch="' + esc(v.id) + '">Aprobar</button>' +
                    '<button type="button" class="btn btn-danger-outline btn-sm ml-6" data-reject-vch="' + esc(v.id) + '">Rechazar</button>'
                  : '<span class="muted-xs">Cerrado</span>') +
                '</td></tr>'
            )
            .join('')) +
      '</tbody></table></div></div>' +
      '<div class="card card-pad">' +
      '<div class="card-label">Últimos abonos bancarios / Yape / Plin (' + entries.length + ')</div>' +
      '<div class="table-wrap"><table>' +
      '<thead><tr><th>Banco / Canal</th><th>Monto</th><th>Operación / Detalle</th><th>Estado</th></tr></thead>' +
      '<tbody>' +
      (!entries.length
        ? '<tr><td colspan="4" class="empty-cell">Importa un extracto CSV o recibe notificaciones Yape/Plin desde tu app Android.</td></tr>'
        : entries
            .slice(0, 15)
            .map(
              (e) =>
                '<tr>' +
                '<td><strong>' + esc(e.bank_name) + '</strong><div class="muted-xs">' + esc(e.source) + '</div></td>' +
                '<td><strong>' + fmt(e.amount_cents) + '</strong></td>' +
                '<td><code class="mono-sm">' + esc(e.operation_ref || '-') + '</code><div class="muted-xs">' + esc(e.payer_name || e.description || '') + '</div></td>' +
                '<td><span class="pill ' + (e.status === 'MATCHED' ? 'pill-green' : 'pill-gray') + '">' + (e.status === 'MATCHED' ? 'Cruzado' : 'Disponible') + '</span></td>' +
                '</tr>'
            )
            .join('')) +
      '</tbody></table></div></div></div>' +
      '<div class="card card-pad card-sticky-top">' +
      '<div class="card-label">Importar Estado de Cuenta CSV</div>' +
      '<p class="help-text help-text-top">Pega las filas CSV de tu estado de cuenta BCP, BBVA, Interbank, Scotiabank, Yape o Plin (los egresos negativos se ignoran automáticamente).</p>' +
      '<div class="field"><label for="recDefaultBank">Banco por defecto</label><select class="select" id="recDefaultBank">' +
      '<option value="BCP">BCP</option><option value="BBVA">BBVA</option><option value="INTERBANK">Interbank</option>' +
      '<option value="SCOTIABANK">Scotiabank</option><option value="YAPE">Yape</option><option value="PLIN">Plin</option>' +
      '</select></div>' +
      '<div class="field"><label for="recCsvInput">Contenido CSV</label>' +
      '<textarea class="textarea mono-sm" id="recCsvInput" rows="7" placeholder="Fecha,Descripcion,Abono,Operacion,Pagador&#10;04/12/2026,Yape recibido,120.00,SEG-482,Juan Perez"></textarea></div>' +
      '<button type="button" class="btn btn-primary btn-full" id="btnImportBankCsv">Importar y conciliar ahora</button>' +
      '</div></div>'
    );
  }

  function renderMcpAgents() {
    const mcp = state.mcpData || {};
    const oauthUrl = mcp.mcp_store_oauth_url || window.location.origin + '/mcp/store';
    const connectors = Array.isArray(mcp.connectors) ? mcp.connectors : [];
    const activeConns = connectors.filter((c) => c.status === 'ACTIVE');
    const activity = Array.isArray(mcp.recent_activity) ? mcp.recent_activity : [];
    const latest = state.lastCreatedMcpToken;

    return (
      '<div class="page-head">' +
      '<div><h1 class="page-title">Agentes IA · Centro de Control MCP</h1><p class="page-sub">Conecta tu tienda a Claude.ai, ChatGPT o Cursor con OAuth 2.1 (Celular + PIN), audita qué productos suben tus agentes y revoca accesos en un clic.</p></div>' +
      '<span class="pill pill-purple">' + activeConns.length + ' ' + (activeConns.length === 1 ? 'LLM activo' : 'LLMs activos') + ' · ' + (mcp.tools_count || 25) + ' herramientas</span>' +
      '</div>' +
      '<div class="editor-grid">' +
      '<div class="stack-sm">' +
      '<div class="card card-pad">' +
      '<div class="card-label">Conexión directa con Login OAuth 2.1 (Recomendado)</div>' +
      '<p class="help-text help-text-top">Pega esta URL como servidor MCP remoto en <strong>Claude.ai</strong>, <strong>ChatGPT</strong> o <strong>Cursor</strong>. Al conectar se abrirá la pantalla oficial de Kuota para autorizar con tu Celular y PIN.</p>' +
      '<div class="row-nowrap mb-12">' +
      '<input class="input mono" readonly aria-label="URL del servidor MCP OAuth" value="' + esc(oauthUrl) + '" />' +
      '<button type="button" class="btn btn-primary btn-sm" data-copy="' + esc(oauthUrl) + '">Copiar URL</button>' +
      '</div>' +
      '<div class="mcp-info-box">' +
      '<strong>Qué puede hacer tu LLM al iniciar sesión:</strong><br/>' +
      '• Crear, editar y eliminar productos individuales o subir <strong>hasta 100 productos en lote</strong> (<code>merchant_bulk_upsert_products</code>).<br/>' +
      '• Subir y alojar fotos de producto directamente en Kuota (<code>merchant_upload_product_photo</code>).<br/>' +
      '• Consultar pedidos y avanzar estados (<code>accept</code>, <code>ship</code>, <code>reject</code>) sincronizados al instante con tu app móvil.' +
      '</div></div>' +
      '<div class="card card-pad">' +
      '<div class="row-between mb-12"><div class="card-label card-label-tight">LLMs y sesiones conectadas (' + connectors.length + ')</div><button type="button" class="btn btn-outline btn-sm" id="btnRefreshMcp">Actualizar</button></div>' +
      '<div class="table-wrap"><table><thead><tr><th>Cliente IA</th><th>Método</th><th>Estado</th><th>Último uso</th><th class="col-right">Acción</th></tr></thead><tbody>' +
      (!connectors.length
        ? '<tr><td colspan="5" class="empty-cell">Aún no has conectado ningún LLM. Pega la URL de arriba en Claude.ai o ChatGPT para empezar.</td></tr>'
        : connectors
            .map(
              (c) =>
                '<tr><td><strong>' + esc(c.client_name) + '</strong><div class="muted-xs mono-sm">' + esc(c.token_prefix) + '</div></td>' +
                '<td><span class="pill ' + (c.auth_method === 'OAUTH_2_1' ? 'pill-purple' : 'pill-gray') + '">' + (c.auth_method === 'OAUTH_2_1' ? 'OAuth 2.1' : 'Token manual') + '</span></td>' +
                '<td><span class="pill ' + (c.status === 'ACTIVE' ? 'pill-green' : 'pill-amber') + '">' + (c.status === 'ACTIVE' ? 'Activo' : 'Revocado') + '</span></td>' +
                '<td class="muted-sm">' + (c.last_used_at ? esc(new Date(c.last_used_at).toLocaleString('es-PE')) : 'Sin uso aún') + '</td>' +
                '<td class="col-right">' +
                (c.status === 'ACTIVE'
                  ? '<button type="button" class="btn btn-danger-outline btn-sm" data-revoke-mcp="' + esc(c.id) + '" data-revoke-name="' + esc(c.client_name) + '">Revocar</button>'
                  : '<span class="muted-sm">Inactivo</span>') +
                '</td></tr>'
            )
            .join('')) +
      '</tbody></table></div></div>' +
      '<div class="card card-pad">' +
      '<div class="card-label">Bitácora de actividad de Agentes IA</div>' +
      '<div class="table-wrap"><table><thead><tr><th>Herramienta</th><th>Resumen</th><th>Agente</th><th>Fecha</th></tr></thead><tbody>' +
      (!activity.length
        ? '<tr><td colspan="4" class="empty-cell">Aquí aparecerá cada producto, carga masiva, foto o pedido gestionado desde tus LLMs.</td></tr>'
        : activity
            .map(
              (a) =>
                '<tr><td><code class="mono-sm">' + esc(a.tool_name) + '</code></td>' +
                '<td>' + esc(a.summary) + '</td>' +
                '<td class="muted-sm">' + esc(a.client_name) + '</td>' +
                '<td class="muted-xs">' + esc(new Date(a.created_at).toLocaleString('es-PE')) + '</td></tr>'
            )
            .join('')) +
      '</tbody></table></div></div></div>' +
      '<div class="stack-sm">' +
      '<div class="card card-pad">' +
      '<div class="card-label">Token manual (CLI / scripts sin OAuth)</div>' +
      '<p class="help-text help-text-top">Si prefieres conectar un script o agente propio con encabezado <code>Authorization: Bearer kmc_...</code>, genera una llave firmada con tu PIN.</p>' +
      '<div class="field"><label for="mcpClientName">Nombre del cliente</label><input class="input" id="mcpClientName" placeholder="Ej. Script Catálogo / Cursor" maxlength="40" /></div>' +
      '<div class="field"><label for="mcpCreatePin">PIN de seguridad (6 dígitos)</label><input class="input" id="mcpCreatePin" type="password" inputmode="numeric" maxlength="6" placeholder="••••••" /></div>' +
      '<button type="button" class="btn btn-primary btn-full" id="btnCreateMcpToken">Generar llave kmc_</button>' +
      (latest
        ? '<div class="info-banner info-banner-green"><strong>Llave creada (guárdala ahora, no volverá a mostrarse):</strong>' +
          '<div class="row-nowrap btn-full"><input class="input mono-sm" readonly aria-label="Llave MCP generada" value="' + esc(latest.token) + '" />' +
          '<button type="button" class="btn btn-outline btn-sm" data-copy="' + esc(latest.token) + '">Copiar</button></div></div>'
        : '') +
      '</div>' +
      '<div class="card card-pad card-danger">' +
      '<div class="card-label card-label-danger">Revocación de emergencia</div>' +
      '<p class="help-text help-text-top">Desconecta al instante todos los LLMs activos y sus <code>refresh_token</code> OAuth 2.1.</p>' +
      '<div class="field"><label for="mcpRevokeAllPin">Confirma con tu PIN (6 dígitos)</label><input class="input" id="mcpRevokeAllPin" type="password" inputmode="numeric" maxlength="6" placeholder="••••••" /></div>' +
      '<button type="button" class="btn btn-danger-outline btn-full" id="btnRevokeAllMcp"' + (activeConns.length === 0 ? ' disabled' : '') + '>Revocar todos (' + activeConns.length + ')</button>' +
      '</div></div></div>'
    );
  }

  function renderSellLink(sd) {
    return (
      '<div class="page-head"><div><h1 class="page-title">Cobrar con Link (360 Pay)</h1><p class="page-sub">Usa tu app móvil Kuota para emitir links de cobro con confirmación PIN / biometría o comparte el enlace directo de cualquier producto.</p></div></div>' +
      '<div class="card card-pad"><div class="card-label">Enlaces directos de tus productos</div>' +
      '<div class="table-wrap"><table><thead><tr><th>Producto</th><th>Precio</th><th>Enlace directo</th><th class="col-right">Copiar</th></tr></thead><tbody>' +
      (!(sd?.catalog || []).length
        ? '<tr><td colspan="4" class="empty-cell">Crea un producto primero.</td></tr>'
        : (sd.catalog || [])
            .map((p) => {
              const url = sd?.storefront_url ? sd.storefront_url + '?p=' + encodeURIComponent(p.product_id) : '';
              return (
                '<tr><td><strong>' + esc(p.name) + '</strong></td><td>' + fmt(p.price_cents) + '</td>' +
                '<td><code class="mono">' + esc(url || 'Publica tu tienda primero') + '</code></td>' +
                '<td class="col-right">' +
                (url
                  ? '<button type="button" class="btn btn-outline btn-sm" data-copy="' + esc(url) + '">Copiar link</button>'
                  : '<span class="muted-xs">Sin publicar</span>') +
                '</td></tr>'
              );
            })
            .join('')) +
      '</tbody></table></div></div>'
    );
  }

  function renderSettings(sd) {
    const st = sd?.store || {};
    const formalDisabled = !sd?.is_formal ? ' disabled' : '';
    const existingMethods = Array.isArray(sd?.delivery_methods) ? sd.delivery_methods : [];
    const byType = new Map(existingMethods.map((m) => [m.type, m]));
    const defaults = [
      byType.get('PICKUP') || { type: 'PICKUP', label: 'Recojo en tienda', fee_cents: 0, eta_text: 'Listo en 1 a 2 h', zones: [], active: true },
      byType.get('LOCAL') || { type: 'LOCAL', label: 'Delivery local', fee_cents: 1000, eta_text: 'Mismo día (2 a 4 h)', zones: ['Lima Metropolitana'], active: true },
      byType.get('PROVINCE') || { type: 'PROVINCE', label: 'Envío a provincia', fee_cents: 1800, eta_text: '2 a 4 días hábiles', zones: ['Todo el Perú'], active: false }
    ];

    return (
      '<div class="page-head">' +
      '<div><h1 class="page-title">Configuración de Tienda</h1><p class="page-sub">Identidad, enlace público /t/:slug, horarios, métodos de entrega y estado de publicación.</p></div>' +
      '<div class="page-actions">' +
      (st.status === 'LIVE'
        ? '<button type="button" class="btn btn-outline" id="btnPauseStore">Pausar tienda</button>'
        : '<button type="button" class="btn btn-outline" id="btnPublishStore"' + formalDisabled + '>Publicar ahora</button>') +
      '<button type="button" class="btn btn-primary" id="btnSaveSettings"' + formalDisabled + '>Guardar configuración</button>' +
      '</div></div>' +
      renderRucBanner(sd) +
      '<div class="editor-grid" id="settingsEditorForm">' +
      '<div class="card card-pad">' +
      '<div class="card-label">Identidad y Enlace</div>' +
      '<div class="field"><label for="stTitle">Nombre de la tienda</label><input class="input" id="stTitle" value="' + esc(st.title || sd?.merchant_name || '') + '" /></div>' +
      '<div class="field"><label for="stSlug">Enlace público (/t/...)</label><input class="input" id="stSlug" value="' + esc(st.slug || sd?.suggested_slug || '') + '" /></div>' +
      '<div class="field"><label for="stTagline">Descripción corta (tagline)</label><input class="input" id="stTagline" value="' + esc(st.tagline || '') + '" /></div>' +
      '<div class="field"><label for="stLogo">Logo (URL o subir imagen)</label>' +
      '<div class="row-nowrap"><input class="input" id="stLogo" placeholder="https://..." value="' + esc(st.logo_url || '') + '" />' +
      '<label class="btn btn-outline btn-sm">Subir<input type="file" id="stLogoFile" accept="image/*" class="hidden" /></label></div></div>' +
      '<div class="grid-2">' +
      '<div class="field field-last"><label for="stWa">WhatsApp de atención</label><input class="input" id="stWa" placeholder="9XXXXXXXX" value="' + esc(st.whatsapp_phone || '') + '" /></div>' +
      '<div class="field field-last"><label for="stSched">Horario de atención</label><input class="input" id="stSched" value="' + esc(st.schedule_text || 'Lunes a sábado 9:00 a.m. – 8:00 p.m.') + '" /></div>' +
      '</div></div>' +
      '<div class="stack-sm">' +
      '<div class="card card-pad">' +
      '<div class="card-label">Devoluciones</div>' +
      '<div class="field"><label for="stRetDays">Plazo de devolución (días)</label><input class="input" id="stRetDays" type="number" min="1" max="30" value="' + Number(st.return_window_days || 7) + '" /></div>' +
      '<div class="field field-last"><label for="stRetPolicy">Política de cambios y devoluciones</label><textarea class="textarea" id="stRetPolicy" rows="3">' + esc(st.return_policy_text || '') + '</textarea></div>' +
      '</div>' +
      '<div class="card card-pad">' +
      '<div class="row-between mb-12"><div class="card-label card-label-tight">Métodos de entrega</div><button type="button" class="btn btn-outline btn-sm" id="btnSaveDelivery">Guardar entregas</button></div>' +
      defaults
        .map(
          (m) =>
            '<div class="del-card" data-del-type="' + m.type + '">' +
            '<div class="del-card-head"><label class="check-inline"><input type="checkbox" class="del-active"' + (m.active !== false ? ' checked' : '') + ' /><span>' +
            (m.type === 'PICKUP' ? 'Recojo en tienda' : m.type === 'LOCAL' ? 'Delivery local' : 'Envío a provincia') +
            '</span></label><span class="pill pill-gray">' + m.type + '</span></div>' +
            '<div class="grid-2">' +
            '<div class="field"><label>Etiqueta</label><input class="input del-label" value="' + esc(m.label || '') + '" /></div>' +
            '<div class="field"><label>Tarifa (S/)</label><input class="input del-fee" type="number" min="0" step="0.50" value="' + (m.type === 'PICKUP' ? '0.00' : (Number(m.fee_cents || 0) / 100).toFixed(2)) + '"' + (m.type === 'PICKUP' ? ' disabled' : '') + ' /></div>' +
            '</div>' +
            '<div class="grid-2">' +
            '<div class="field field-last"><label>Tiempo estimado</label><input class="input del-eta" value="' + esc(m.eta_text || '') + '" /></div>' +
            '<div class="field field-last"><label>Zonas (separadas por coma)</label><input class="input del-zones" placeholder="Miraflores, Surco..." value="' + esc(Array.isArray(m.zones) ? m.zones.join(', ') : '') + '" /></div>' +
            '</div></div>'
        )
        .join('') +
      '</div></div></div>'
    );
  }

  function render() {
    const sess = getSession();
    if (!sess) return renderAuth();
    const sd = state.storeData;
    const st = sd?.store;
    const slugLabel = st?.slug || sd?.suggested_slug || 'mi-tienda';
    const merchantName = sd?.merchant_name || 'Comercio ' + (sess.phone || '');
    const initials =
      merchantName
        .split(/\s+/)
        .map((w) => w[0])
        .join('')
        .slice(0, 2)
        .toUpperCase() || 'KS';
    const isCatalogView = ['products', 'product_editor', 'collections', 'inventory', 'orders', 'refunds'].includes(state.view);
    const activeMcpCount = (state.mcpData?.connectors || []).filter((c) => c.status === 'ACTIVE').length;
    const pendingRefunds = Number(sd?.pending_refunds_count || 0);

    let mainHtml = '<div class="loading-box">Cargando tu estudio…</div>';
    if (sd) {
      if (state.view === 'home') mainHtml = renderHome(sd);
      else if (state.view === 'products') mainHtml = renderProducts(sd);
      else if (state.view === 'product_editor') mainHtml = renderProductEditor(sd);
      else if (state.view === 'collections') mainHtml = renderCollections(sd);
      else if (state.view === 'inventory') mainHtml = renderInventory(sd);
      else if (state.view === 'orders') mainHtml = renderOrders();
      else if (state.view === 'refunds') mainHtml = renderRefunds();
      else if (state.view === 'finances') mainHtml = renderFinances(sd);
      else if (state.view === 'reconciliation') mainHtml = renderReconciliation();
      else if (state.view === 'customers') mainHtml = renderCustomers();
      else if (state.view === 'marketing') mainHtml = renderMarketing(sd);
      else if (state.view === 'online_store') mainHtml = renderOnlineStore(sd);
      else if (state.view === 'mcp_agents') mainHtml = renderMcpAgents();
      else if (state.view === 'sell_link') mainHtml = renderSellLink(sd);
      else if (state.view === 'settings') mainHtml = renderSettings(sd);
    }

    document.getElementById('root').innerHTML =
      '<div class="app">' +
      '<aside class="sidebar">' +
      '<div class="sb-head"><img class="brand-logo-sm" src="/brand/KuotaLogotipo.png" alt="Kuota" /><span class="brand-sub">Studio</span></div>' +
      '<div class="sb-store-wrap">' +
      '<button type="button" class="sb-store" id="btnCopyStoreUrl" title="Copiar enlace de tu tienda">' +
      '<span class="sb-store-left"><span class="status-dot ' + (st?.status === 'LIVE' ? '' : 'draft') + '"></span><span class="sb-store-slug">' + esc(slugLabel) + '</span></span>' +
      '<span class="sb-store-caret">⇅</span>' +
      '</button></div>' +
      '<nav class="sb-nav" aria-label="Navegación principal">' +
      '<button type="button" class="nav-item ' + (state.view === 'home' ? 'active' : '') + '" data-nav="home"><span class="nav-left"><svg class="nav-ico" viewBox="0 0 24 24"><path d="M3 10.5 12 3l9 7.5V21h-6v-6H9v6H3z"/></svg>Inicio</span></button>' +
      '<button type="button" class="nav-item ' + (isCatalogView ? 'active' : '') + '" id="btnToggleCatalog" aria-expanded="' + String(state.catalogOpen) + '">' +
      '<span class="nav-left"><svg class="nav-ico" viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>Catálogo</span>' +
      '<span class="nav-chev" id="catalogChev">' + (state.catalogOpen ? '⌃' : '⌄') + '</span>' +
      '</button>' +
      '<div class="nav-sub ' + (state.catalogOpen ? '' : 'hidden') + '" id="catalogSubNav">' +
      '<button type="button" class="nav-item ' + (['products', 'product_editor'].includes(state.view) ? 'active' : '') + '" data-nav="products">Productos</button>' +
      '<button type="button" class="nav-item ' + (state.view === 'collections' ? 'active' : '') + '" data-nav="collections">Colecciones</button>' +
      '<button type="button" class="nav-item ' + (state.view === 'inventory' ? 'active' : '') + '" data-nav="inventory">Inventario</button>' +
      '<button type="button" class="nav-item ' + (state.view === 'orders' ? 'active' : '') + '" data-nav="orders"><span>Pedidos</span>' + (sd?.stats?.awaiting_accept_count ? '<span class="pill pill-purple">' + sd.stats.awaiting_accept_count + '</span>' : '') + '</button>' +
      '<button type="button" class="nav-item ' + (state.view === 'refunds' ? 'active' : '') + '" data-nav="refunds"><span>Devoluciones</span>' + (pendingRefunds ? '<span class="pill pill-amber">' + pendingRefunds + '</span>' : '') + '</button>' +
      '</div>' +
      '<button type="button" class="nav-item ' + (state.view === 'finances' ? 'active' : '') + '" data-nav="finances"><span class="nav-left"><svg class="nav-ico" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v10M9.5 10c0-1 1.1-1.5 2.5-1.5s2.5.6 2.5 1.7-1 1.5-2.5 1.8-2.5.8-2.5 1.8 1.1 1.7 2.5 1.7 2.5-.6 2.5-1.5"/></svg>Finanzas</span></button>' +
      '<button type="button" class="nav-item ' + (state.view === 'reconciliation' ? 'active' : '') + '" data-nav="reconciliation"><span class="nav-left"><svg class="nav-ico" viewBox="0 0 24 24"><path d="M9 12l2 2 4-4"/><rect x="3" y="4" width="18" height="16" rx="2"/></svg>Conciliación</span>' + (state.recData?.summary?.duplicate_alerts_count ? '<span class="pill pill-red">' + state.recData.summary.duplicate_alerts_count + '</span>' : '') + '</button>' +
      '<button type="button" class="nav-item ' + (state.view === 'customers' ? 'active' : '') + '" data-nav="customers"><span class="nav-left"><svg class="nav-ico" viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 20c1.5-3.5 4.5-5 8-5s6.5 1.5 8 5"/></svg>Clientes</span></button>' +
      '<button type="button" class="nav-item ' + (state.view === 'marketing' ? 'active' : '') + '" data-nav="marketing"><span class="nav-left"><svg class="nav-ico" viewBox="0 0 24 24"><path d="M3 11l18-5v12L3 13v-2z"/><path d="M7 14v5"/></svg>Marketing y SEO</span></button>' +
      '<div class="sb-sec">Canales de venta</div>' +
      '<div class="nav-row-wrap">' +
      '<button type="button" class="nav-item ' + (state.view === 'online_store' ? 'active' : '') + '" data-nav="online_store"><span class="nav-left"><svg class="nav-ico" viewBox="0 0 24 24"><path d="M3 9l1-5h16l1 5"/><path d="M4 9v11h16V9"/><path d="M9 20v-6h6v6"/></svg>Tienda Online</span></button>' +
      (sd?.storefront_url
        ? '<a class="eye-btn" href="' + esc(sd.storefront_url) + '" target="_blank" rel="noopener" title="Abrir tienda en vivo" aria-label="Abrir tienda en vivo"><svg class="nav-ico" viewBox="0 0 24 24"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg></a>'
        : '') +
      '</div>' +
      '<button type="button" class="nav-item ' + (state.view === 'mcp_agents' ? 'active' : '') + '" data-nav="mcp_agents"><span class="nav-left"><svg class="nav-ico" viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="12" rx="3"/><path d="M9 20h6M12 16v4M9 10h.01M15 10h.01"/></svg>Agentes IA · MCP</span>' + (activeMcpCount ? '<span class="pill pill-purple">' + activeMcpCount + '</span>' : '') + '</button>' +
      '<button type="button" class="nav-item ' + (state.view === 'sell_link' ? 'active' : '') + '" data-nav="sell_link"><span class="nav-left"><svg class="nav-ico" viewBox="0 0 24 24"><path d="M10 13a5 5 0 0 0 7.1 0l2.8-2.8a5 5 0 0 0-7.1-7.1L11 4.9"/><path d="M14 11a5 5 0 0 0-7.1 0L4.1 13.8a5 5 0 1 0 7.1 7.1L13 19.1"/></svg>Cobrar con Link</span></button>' +
      '</nav>' +
      '<div class="sb-foot">' +
      '<button type="button" class="nav-item ' + (state.view === 'settings' ? 'active' : '') + '" data-nav="settings"><span class="nav-left"><svg class="nav-ico" viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09c-.66 0-1.25.4-1.51 1z"/></svg>Configuración</span></button>' +
      '</div></aside>' +
      '<div class="main">' +
      '<header class="topbar">' +
      '<div class="topbar-left">' +
      (st?.status === 'LIVE' ? '<span class="pill pill-green">Tienda en línea</span>' : '<span class="pill pill-amber">Borrador / Pausada</span>') +
      '<span class="sync-badge" id="syncStatusPill"><span class="sync-dot ' + (state.syncLive ? '' : 'wait') + '"></span>' + (state.syncLive ? 'Sincronizado en tiempo real' : 'Conectando sincronización…') + '</span>' +
      '</div>' +
      '<div class="topbar-right">' +
      (sd?.storefront_url ? '<a class="btn btn-outline btn-sm" href="' + esc(sd.storefront_url) + '" target="_blank" rel="noopener">Ver web ↗</a>' : '') +
      '<div class="avatar-pill"><span class="avatar-sq">' + esc(initials) + '</span><span>' + esc(merchantName.slice(0, 24)) + '</span></div>' +
      '<button type="button" class="btn btn-outline btn-sm" id="btnLogout">Salir</button>' +
      '</div></header>' +
      '<main class="content">' + mainHtml + '</main>' +
      '</div></div>';

    const prog = document.getElementById('homeProgressFill');
    if (prog) prog.style.width = (prog.getAttribute('data-pct') || '0') + '%';

    bindEvents();
  }

  function bindMediaGalleryEvents() {
    const fileInp = document.getElementById('pePhotoFile');
    if (fileInp) {
      fileInp.addEventListener('change', async (e) => {
        const files = Array.from(e.target.files || []).slice(0, Math.max(0, 8 - state.draftPhotos.length));
        if (!files.length) return;
        showToast('Subiendo ' + files.length + (files.length === 1 ? ' imagen…' : ' imágenes…'));
        let uploaded = 0;
        for (const f of files) {
          try {
            const url = await uploadHostedImage(f, 1000);
            state.draftPhotos = [...state.draftPhotos, url].slice(0, 8);
            uploaded += 1;
            state.dirty = true;
            syncMediaGalleryDom();
          } catch (ex) {
            showToast(ex.message || 'No se pudo subir una imagen');
          }
        }
        if (uploaded > 0) showToast(uploaded === 1 ? 'Foto alojada en Kuota' : uploaded + ' fotos alojadas en Kuota');
      });
    }
    document.querySelectorAll('[data-rm-photo]').forEach((b) => {
      b.addEventListener('click', () => {
        const idx = Number(b.getAttribute('data-rm-photo'));
        state.draftPhotos.splice(idx, 1);
        state.dirty = true;
        syncMediaGalleryDom();
      });
    });
    document.querySelectorAll('[data-mv-photo]').forEach((b) => {
      b.addEventListener('click', () => {
        const idx = Number(b.getAttribute('data-mv-photo'));
        const dir = Number(b.getAttribute('data-mv-dir'));
        const target = idx + dir;
        if (target < 0 || target >= state.draftPhotos.length) return;
        const copy = [...state.draftPhotos];
        const tmp = copy[idx];
        copy[idx] = copy[target];
        copy[target] = tmp;
        state.draftPhotos = copy;
        state.dirty = true;
        syncMediaGalleryDom();
      });
    });
  }

  function collectThemeDraft() {
    return {
      announcement_enabled: Boolean(document.getElementById('thAnnOn')?.checked),
      announcement_bar: (document.getElementById('thAnnText')?.value || '').trim(),
      hero_title: (document.getElementById('thHeroTitle')?.value || '').trim(),
      hero_subtitle: (document.getElementById('thHeroSub')?.value || '').trim(),
      banner_url: (document.getElementById('thBanner')?.value || '').trim(),
      theme_color: document.getElementById('thColor')?.value || '#00248b',
      accent_color: document.getElementById('thAccent')?.value || '#10b981',
      bg_color: document.getElementById('thBg')?.value || '#f9f9ff',
      font_family: document.getElementById('thFont')?.value || 'PLUS_JAKARTA',
      layout_style: document.getElementById('thLayout')?.value || 'GRID',
      button_radius: document.getElementById('thRadius')?.value || 'MD',
      instagram_url: (document.getElementById('thIg')?.value || '').trim(),
      tiktok_url: (document.getElementById('thTt')?.value || '').trim(),
      facebook_url: (document.getElementById('thFb')?.value || '').trim(),
      footer_text: (document.getElementById('thFooter')?.value || '').trim(),
      show_whatsapp_fab: Boolean(document.getElementById('thShowWa')?.checked),
      show_agent_badge: Boolean(document.getElementById('thShowAgent')?.checked)
    };
  }

  function pushLiveThemePreview() {
    const ifr = document.getElementById('previewIframe');
    if (!ifr || !ifr.contentWindow) return;
    try {
      ifr.contentWindow.postMessage({ type: 'kuota_studio_preview', payload: collectThemeDraft() }, window.location.origin);
    } catch {
      /* noop */
    }
  }

  function showOrderDetailModal(order) {
    const items = Array.isArray(order.items) ? order.items : [];
    const itemsHtml = items
      .map((it) => '<li><strong>' + esc(it.qty || 1) + 'x ' + esc(it.name) + '</strong> — ' + fmt((it.price_cents || 0) * (it.qty || 1)) + (it.variant ? ' (' + esc(it.variant) + ')' : '') + '</li>')
      .join('');
    openModal({
      title: 'Pedido ' + order.id,
      desc: 'Canal: ' + order.channel + ' · Estado: ' + order.status,
      bodyHtml:
        '<div class="detail-kv">' +
        '<div class="detail-k">Comprador</div><div class="detail-v">' + esc(order.buyer_name || 'Cliente') + (order.buyer_phone ? ' · ' + esc(order.buyer_phone) : '') + '</div>' +
        '<div class="detail-k">Entrega</div><div class="detail-v">' + esc(order.delivery_type || 'PICKUP') + (order.delivery_district ? ' · ' + esc(order.delivery_district) : '') + (order.delivery_address ? ' · ' + esc(order.delivery_address) : '') + '</div>' +
        '<div class="detail-k">Total</div><div class="detail-v">' + fmt(order.total_cents) + '</div>' +
        (order.boleta_number ? '<div class="detail-k">Boleta</div><div class="detail-v">' + esc(order.boleta_number) + '</div>' : '') +
        (order.payment?.payment_code ? '<div class="detail-k">Código 360 Pay</div><div class="detail-v mono">' + esc(order.payment.payment_code) + ' (' + esc(order.payment.status) + ')</div>' : '') +
        '</div>' +
        '<div class="card-label">Productos</div><ul>' + (itemsHtml || '<li>Sin ítems detallados</li>') + '</ul>',
      buttons: [{ label: 'Cerrar', cls: 'btn btn-primary', onClick: closeModal }]
    });
  }

  function openCsvImportModal() {
    openModal({
      title: 'Importar productos por CSV',
      desc: 'Pega una línea por producto con columnas: nombre, precio_soles, stock (opcional), categoría (opcional), sku (opcional).',
      bodyHtml:
        '<div class="field field-last"><label for="csvTextArea">Listado CSV (máx. 50 productos por lote)</label>' +
        '<textarea class="textarea mono-sm" id="csvTextArea" rows="6" placeholder="Polo Pima Blanco, 49.90, 20, Ropa, POL-BL-01&#10;Casaca Denim, 129.00, 8, Ropa, CAS-02"></textarea></div>',
      buttons: [
        { label: 'Cancelar', cls: 'btn btn-outline', onClick: closeModal },
        {
          label: 'Importar productos',
          cls: 'btn btn-primary',
          onClick: async (btn) => {
            const raw = (document.getElementById('csvTextArea')?.value || '').trim();
            if (!raw) {
              showToast('Pega al menos una línea CSV');
              return;
            }
            const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 50);
            btn.disabled = true;
            btn.textContent = 'Importando…';
            let okCount = 0;
            let failCount = 0;
            for (const line of lines) {
              const cols = line.split(/[,;]/).map((c) => c.trim());
              const name = cols[0];
              const price = Number(cols[1]);
              if (!name || name.toLowerCase() === 'nombre' || !Number.isFinite(price) || price <= 0) {
                if (name && name.toLowerCase() !== 'nombre') failCount++;
                continue;
              }
              const stockVal = cols[2] !== undefined && cols[2] !== '' ? Number(cols[2]) : null;
              try {
                await api('/store/me/products', {
                  method: 'POST',
                  body: JSON.stringify({
                    name,
                    price_cents: Math.round(price * 100),
                    stock: stockVal !== null && Number.isFinite(stockVal) ? Math.max(0, Math.floor(stockVal)) : null,
                    category: cols[3] || 'General',
                    sku: cols[4] || null,
                    status: 'PUBLISHED',
                    visible: true
                  })
                });
                okCount++;
              } catch {
                failCount++;
              }
            }
            closeModal();
            showToast('Importados: ' + okCount + (failCount ? ' · Omitidos: ' + failCount : ''));
            await loadStudioData();
          }
        }
      ]
    });
  }

  function bindEvents() {
    document.querySelectorAll('[data-nav]').forEach((el) => {
      el.addEventListener('click', (e) => {
        e.preventDefault();
        void navigateTo(el.getAttribute('data-nav'));
      });
    });

    // Toggle accordion sin llamar a render() (no borra formularios abiertos)
    const toggleCat = document.getElementById('btnToggleCatalog');
    if (toggleCat) {
      toggleCat.addEventListener('click', () => {
        state.catalogOpen = !state.catalogOpen;
        toggleCat.setAttribute('aria-expanded', String(state.catalogOpen));
        const sub = document.getElementById('catalogSubNav');
        const chev = document.getElementById('catalogChev');
        if (sub) sub.classList.toggle('hidden', !state.catalogOpen);
        if (chev) chev.textContent = state.catalogOpen ? '⌃' : '⌄';
      });
    }

    const copyStore = document.getElementById('btnCopyStoreUrl');
    if (copyStore) {
      copyStore.addEventListener('click', () => {
        const u = state.storeData?.storefront_url;
        if (u && navigator.clipboard) {
          navigator.clipboard.writeText(u);
          showToast('Enlace copiado: ' + u);
        } else {
          void navigateTo('settings');
        }
      });
    }

    const logoutBtn = document.getElementById('btnLogout');
    if (logoutBtn) {
      logoutBtn.addEventListener('click', async () => {
        stopSyncStream();
        await api('/auth/sessions/current', { method: 'DELETE' }).catch(() => {});
        saveSession(null);
        state.storeData = null;
        state.dirty = false;
        render();
      });
    }

    document.querySelectorAll('[data-copy]').forEach((b) => {
      b.addEventListener('click', () => {
        const val = b.getAttribute('data-copy');
        if (val && navigator.clipboard) {
          navigator.clipboard.writeText(val);
          showToast('Enlace copiado');
        }
      });
    });

    // Dirty tracking on editor views
    ['productEditorForm', 'themeEditorForm', 'settingsEditorForm', 'marketingEditorForm'].forEach((id) => {
      const form = document.getElementById(id);
      if (form) {
        form.addEventListener('input', () => { state.dirty = true; });
        form.addEventListener('change', () => { state.dirty = true; });
      }
    });

    // Products list
    const btnNew = document.getElementById('btnNewProd');
    if (btnNew) btnNew.addEventListener('click', () => openProductEditor(null));
    const btnCsv = document.getElementById('btnImportCsv');
    if (btnCsv) btnCsv.addEventListener('click', openCsvImportModal);

    document.querySelectorAll('[data-edit-prod]').forEach((b) => {
      b.addEventListener('click', () => {
        const pid = b.getAttribute('data-edit-prod');
        const found = (state.storeData?.catalog || []).find((x) => x.product_id === pid);
        if (found) openProductEditor(found);
      });
    });
    document.querySelectorAll('[data-dup-prod]').forEach((b) => {
      b.addEventListener('click', () => {
        const pid = b.getAttribute('data-dup-prod');
        const found = (state.storeData?.catalog || []).find((x) => x.product_id === pid);
        if (!found) return;
        const copy = {
          ...found,
          product_id: undefined,
          name: found.name + ' (Copia)',
          sku: found.sku ? found.sku + '-2' : null
        };
        state.editingProduct = null;
        state.draftPhotos = Array.isArray(copy.photos) ? [...copy.photos] : [];
        state.draftTags = Array.isArray(copy.tags) ? [...copy.tags] : [];
        state.draftCollections = Array.isArray(copy.collections) ? [...copy.collections] : [];
        state.view = 'product_editor';
        setHash('product_editor', null);
        render();
        const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
        setVal('peTitle', copy.name);
        setVal('pePrice', (copy.price_cents / 100).toFixed(2));
        if (copy.compare_at_price_cents) setVal('peComparePrice', (copy.compare_at_price_cents / 100).toFixed(2));
        setVal('peSku', copy.sku || '');
        setVal('peCategory', copy.category || 'General');
        if (copy.stock !== null && copy.stock !== undefined) setVal('peStock', String(copy.stock));
        const rt = document.getElementById('peRichEditor');
        if (rt) rt.innerHTML = sanitizeRichClient(copy.rich_description_html || esc(copy.description || ''));
        state.dirty = true;
        showToast('Borrador duplicado listo para guardar');
      });
    });
    document.querySelectorAll('[data-del-prod]').forEach((b) => {
      b.addEventListener('click', async () => {
        const pid = b.getAttribute('data-del-prod');
        const pname = b.getAttribute('data-del-name') || 'este producto';
        const ok = await confirmModal('Eliminar producto', '¿Eliminar "' + pname + '" del catálogo y de tu app móvil?', 'Eliminar', true);
        if (!ok) return;
        try {
          await api('/store/me/products/' + encodeURIComponent(pid), { method: 'DELETE' });
          showToast('Producto eliminado en Studio y app móvil');
          await loadStudioData();
        } catch (ex) {
          showToast(ex.message);
        }
      });
    });
    const prodSearch = document.getElementById('prodSearch');
    if (prodSearch) {
      prodSearch.addEventListener('input', () => {
        const q = prodSearch.value.trim().toLowerCase();
        document.querySelectorAll('#prodTbody tr[data-search]').forEach((tr) => {
          tr.classList.toggle('hidden', Boolean(q && !tr.getAttribute('data-search').includes(q)));
        });
      });
    }

    // Product editor bindings (sin destruir DOM al editar multimedia/tags)
    document.querySelectorAll('.rt-btn[data-cmd]').forEach((b) => {
      b.addEventListener('click', () => {
        document.getElementById('peRichEditor')?.focus();
        document.execCommand(b.getAttribute('data-cmd'), false, b.getAttribute('data-val') || null);
        state.dirty = true;
      });
    });
    const rtLink = document.getElementById('rtLinkBtn');
    if (rtLink) {
      rtLink.addEventListener('click', async () => {
        const u = await promptModal('Insertar enlace', 'Pega una dirección web HTTPS para el texto seleccionado.', 'URL HTTPS', 'https://...');
        if (u && /^https?:\/\//i.test(u)) {
          document.getElementById('peRichEditor')?.focus();
          document.execCommand('createLink', false, u);
          state.dirty = true;
        }
      });
    }

    const weightUnitEl = document.getElementById('peWeightUnit');
    if (weightUnitEl) {
      weightUnitEl.addEventListener('change', () => {
        const wInp = document.getElementById('peWeight');
        if (wInp) wInp.step = weightUnitEl.value === 'kg' ? '0.01' : '1';
      });
    }

    const btnAddUrl = document.getElementById('btnAddMediaUrl');
    if (btnAddUrl) {
      btnAddUrl.addEventListener('click', async () => {
        const u = await promptModal('Agregar imagen desde URL', 'Ingresa la dirección HTTPS pública de la foto.', 'URL de la imagen', 'https://...');
        if (u && /^https?:\/\//i.test(u.trim())) {
          state.draftPhotos = [...state.draftPhotos, u.trim()].slice(0, 8);
          state.dirty = true;
          syncMediaGalleryDom();
        }
      });
    }
    bindMediaGalleryEvents();

    const addTagFn = () => {
      const inp = document.getElementById('peTagInput');
      if (!inp) return;
      const raw = inp.value.split(',').map((t) => t.trim()).filter(Boolean);
      if (!raw.length) return;
      state.draftTags = Array.from(new Set([...state.draftTags, ...raw])).slice(0, 20);
      inp.value = '';
      state.dirty = true;
      syncTagsDom();
    };
    const btnAddTag = document.getElementById('btnAddTag');
    if (btnAddTag) btnAddTag.addEventListener('click', addTagFn);
    const tagInp = document.getElementById('peTagInput');
    if (tagInp) {
      tagInp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          addTagFn();
        }
      });
    }
    syncTagsDom();

    const btnSaveProd = document.getElementById('btnSaveProduct');
    if (btnSaveProd) {
      btnSaveProd.addEventListener('click', async () => {
        btnSaveProd.disabled = true;
        try {
          const name = document.getElementById('peTitle').value.trim();
          const price = Number(document.getElementById('pePrice').value);
          const compareRaw = document.getElementById('peComparePrice').value;
          const editorEl = document.getElementById('peRichEditor');
          const richHtml = editorEl ? sanitizeRichClient(editorEl.innerHTML) : '';
          const plainDesc = editorEl ? (editorEl.textContent || '').trim() : '';
          const sku = document.getElementById('peSku').value.trim();
          const status = document.getElementById('peStatus').value;
          const hidden = document.getElementById('peHidden').checked;
          const category = document.getElementById('peCategory').value.trim() || 'General';
          const stockRaw = document.getElementById('peStock').value;
          const weightVal = Number(document.getElementById('peWeight').value || 0);
          const weightUnit = document.getElementById('peWeightUnit').value === 'kg' ? 'kg' : 'g';
          const weightGrams = weightUnit === 'kg' ? Math.round(weightVal * 1000) : Math.round(weightVal);
          const agentExcluded = document.getElementById('peAgentExcluded').checked;
          const selectedCols = Array.from(document.querySelectorAll('.pe-col-cb:checked')).map((cb) => cb.value);
          const variants = document
            .getElementById('peVariants')
            .value.split('\n')
            .map((line) => {
              const parts = line.split(':');
              if (parts.length < 2) return null;
              const vName = parts[0].trim();
              const opts = parts.slice(1).join(':').split(',').map((o) => o.trim()).filter(Boolean);
              return vName && opts.length ? { name: vName, options: opts } : null;
            })
            .filter(Boolean);

          const payload = {
            name,
            price_cents: Math.round(price * 100),
            compare_at_price_cents: compareRaw ? Math.round(Number(compareRaw) * 100) : null,
            description: plainDesc,
            rich_description_html: richHtml,
            photos: state.draftPhotos,
            category,
            collections: selectedCols,
            tags: state.draftTags,
            variants,
            stock: stockRaw === '' ? null : Number(stockRaw),
            status,
            visible: status === 'PUBLISHED',
            hidden_from_storefront: hidden,
            weight_grams: weightGrams,
            weight_unit: weightUnit,
            sku: sku || null,
            agent_excluded: agentExcluded
          };

          if (state.editingProduct) {
            await api('/store/me/products/' + encodeURIComponent(state.editingProduct.product_id), { method: 'PUT', body: JSON.stringify(payload) });
            showToast('Producto actualizado');
          } else {
            await api('/store/me/products', { method: 'POST', body: JSON.stringify(payload) });
            showToast('Producto creado');
          }
          state.dirty = false;
          state.view = 'products';
          setHash('products');
          await loadStudioData();
        } catch (ex) {
          showToast(ex.message);
          btnSaveProd.disabled = false;
        }
      });
    }

    // Collections
    const colForm = document.getElementById('colForm');
    if (colForm) {
      colForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          await api('/store/me/collections', {
            method: 'POST',
            body: JSON.stringify({
              name: document.getElementById('colName').value.trim(),
              description: document.getElementById('colDesc').value.trim(),
              image_url: document.getElementById('colImg').value.trim() || null
            })
          });
          showToast('Colección creada');
          await loadStudioData();
        } catch (ex) {
          showToast(ex.message);
        }
      });
    }
    document.querySelectorAll('[data-del-col]').forEach((b) => {
      b.addEventListener('click', async () => {
        const cname = b.getAttribute('data-del-col-name') || 'esta colección';
        const ok = await confirmModal('Eliminar colección', '¿Eliminar "' + cname + '"? Los productos seguirán en tu catálogo.', 'Eliminar', true);
        if (!ok) return;
        try {
          await api('/store/me/collections/' + encodeURIComponent(b.getAttribute('data-del-col')), { method: 'DELETE' });
          showToast('Colección eliminada');
          await loadStudioData();
        } catch (ex) {
          showToast(ex.message);
        }
      });
    });

    // Inventory inline save
    document.querySelectorAll('[data-save-inv]').forEach((b) => {
      b.addEventListener('click', async () => {
        const pid = b.getAttribute('data-save-inv');
        const raw = document.getElementById('inv-' + pid).value;
        try {
          await api('/store/me/products/' + encodeURIComponent(pid), {
            method: 'PUT',
            body: JSON.stringify({ stock: raw === '' ? null : Number(raw) })
          });
          showToast('Stock actualizado');
          await loadStudioData();
        } catch (ex) {
          showToast(ex.message);
        }
      });
    });

    // Orders filters, details & actions
    const btnRefOrd = document.getElementById('btnRefreshOrders');
    if (btnRefOrd) btnRefOrd.addEventListener('click', loadStudioData);
    document.querySelectorAll('[data-ord-filter]').forEach((b) => {
      b.addEventListener('click', () => {
        state.orderStatusFilter = b.getAttribute('data-ord-filter') || 'ALL';
        render();
      });
    });
    const ordChSel = document.getElementById('ordChannelFilter');
    if (ordChSel) {
      ordChSel.addEventListener('change', () => {
        state.orderChannelFilter = ordChSel.value || 'ALL';
        render();
      });
    }
    document.querySelectorAll('[data-ord-detail]').forEach((b) => {
      b.addEventListener('click', () => {
        const oid = b.getAttribute('data-ord-detail');
        const found = (state.orders || []).find((o) => o.id === oid);
        if (found) showOrderDetailModal(found);
      });
    });
    document.querySelectorAll('[data-ord-act]').forEach((b) => {
      b.addEventListener('click', async () => {
        const act = b.getAttribute('data-ord-act');
        const oid = b.getAttribute('data-ord-id');
        try {
          let body = {};
          if (act === 'deliver') {
            const code = await promptModal('Validar entrega', 'Pide al comprador su código de entrega de 6 caracteres.', 'Código de entrega', 'ABC123');
            if (!code) return;
            body = { delivery_code: code.trim().toUpperCase() };
          } else if (act === 'reject') {
            const reason = await promptModal('Rechazar pedido', 'Indica el motivo del rechazo para notificar al comprador.', 'Motivo', 'Sin stock disponible', 'Sin disponibilidad');
            if (!reason) return;
            body = { reason };
          }
          await api('/store/me/orders/' + encodeURIComponent(oid) + '/' + act, { method: 'POST', body: JSON.stringify(body) });
          showToast('Pedido actualizado');
          await loadStudioData();
        } catch (ex) {
          showToast(ex.message);
        }
      });
    });

    // Refunds
    const btnRefRefunds = document.getElementById('btnRefreshRefunds');
    if (btnRefRefunds) btnRefRefunds.addEventListener('click', loadStudioData);
    document.querySelectorAll('[data-ref-act]').forEach((b) => {
      b.addEventListener('click', async () => {
        const decision = b.getAttribute('data-ref-act');
        const refId = b.getAttribute('data-ref-id');
        const ordId = b.getAttribute('data-ref-order');
        if (decision === 'REJECT') {
          const reason = await promptModal('Rechazar devolución', 'Indica el motivo por el cual no aplica la devolución.', 'Respuesta al cliente', 'Fuera de política de 7 días');
          if (!reason) return;
          try {
            await api('/store/me/orders/' + encodeURIComponent(ordId) + '/refunds/' + encodeURIComponent(refId) + '/resolve', {
              method: 'POST',
              body: JSON.stringify({ decision: 'REJECT', response: reason })
            });
            showToast('Devolución rechazada');
            await loadStudioData();
          } catch (ex) {
            showToast(ex.message);
          }
          return;
        }
        openModal({
          title: 'Aprobar devolución y emitir Nota de Crédito',
          desc: 'Registra la constancia de tu devolución (Yape o transferencia). Kuota generará la Nota de Crédito NC01 automáticamente.',
          bodyHtml:
            '<div class="field"><label for="refChannel">Canal de devolución</label><select class="select" id="refChannel"><option value="YAPE">Yape</option><option value="TRANSFER">Transferencia bancaria</option></select></div>' +
            '<div class="field"><label for="refProof">Número de operación / constancia</label><input class="input" id="refProof" placeholder="Ej. OP-9283741" /></div>' +
            '<div class="field field-last"><label for="refResp">Nota para el cliente (opcional)</label><input class="input" id="refResp" value="Devolución completada con constancia" /></div>',
          buttons: [
            { label: 'Cancelar', cls: 'btn btn-outline', onClick: closeModal },
            {
              label: 'Confirmar devolución',
              cls: 'btn btn-primary',
              onClick: async (btn) => {
                const proofRef = (document.getElementById('refProof')?.value || '').trim();
                const proofChannel = document.getElementById('refChannel')?.value || 'YAPE';
                const response = (document.getElementById('refResp')?.value || '').trim();
                if (proofRef.length < 3) {
                  showToast('Ingresa el número de operación (mín. 3 caracteres)');
                  return;
                }
                btn.disabled = true;
                try {
                  const res = await api('/store/me/orders/' + encodeURIComponent(ordId) + '/refunds/' + encodeURIComponent(refId) + '/resolve', {
                    method: 'POST',
                    body: JSON.stringify({ decision: 'APPROVE', proof_channel: proofChannel, proof_ref: proofRef, response })
                  });
                  closeModal();
                  showToast('Reembolso aprobado · ' + (res.credit_note_number || 'NC emitida'));
                  await loadStudioData();
                } catch (ex) {
                  showToast(ex.message);
                  btn.disabled = false;
                }
              }
            }
          ]
        });
      });
    });

    // KPI counter animation
    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      document.querySelectorAll('[data-count-pen], [data-count-int]').forEach((el) => {
        const isPen = el.hasAttribute('data-count-pen');
        const target = Number(el.getAttribute(isPen ? 'data-count-pen' : 'data-count-int') || 0);
        if (!Number.isFinite(target) || target <= 0) return;
        const start = performance.now();
        const dur = 480;
        const tick = (now) => {
          const p = Math.min(1, (now - start) / dur);
          const eased = 1 - Math.pow(1 - p, 3);
          const v = Math.round(target * eased);
          el.textContent = isPen ? fmt(v) : String(v);
          if (p < 1) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
    }

    // Agentic Simulator
    const simBox = document.getElementById('agentSimBox');
    let simTimers = [];
    function runAgentSim() {
      simTimers.forEach(clearTimeout);
      simTimers = [];
      if (!simBox) return;
      const firstProd = (state.storeData?.catalog || [])[0];
      const pName = firstProd ? firstProd.name : 'Producto de tu catálogo';
      const pPrice = firstProd ? fmt(firstProd.price_cents) : 'S/ 89.00';
      const stName = state.storeData?.store?.title || state.storeData?.merchant_name || 'Tu tienda Kuota';
      simBox.innerHTML = '';
      const steps = [
        { delay: 120, cls: 'user', html: 'Hola, busco <strong>' + esc(pName) + '</strong> para entrega hoy en Lima.' },
        { delay: 750, typing: true },
        { delay: 1450, cls: 'agent', html: '<strong>' + esc(stName) + '</strong> tiene disponible <strong>' + esc(pName) + '</strong> a <strong>' + esc(pPrice) + '</strong> (stock verificado vía MCP). ¿Confirmas el pedido?' },
        { delay: 2350, cls: 'user', html: 'Sí, confirmar pedido y pagar con Yape / 360 Pay.' },
        { delay: 3000, cls: 'sys', html: 'Pedido confirmado · Código 360 Pay generado · Boleta electrónica automática · Stock actualizado en tu app Kuota' }
      ];
      steps.forEach((st) => {
        simTimers.push(
          setTimeout(() => {
            if (!document.getElementById('agentSimBox')) return;
            simBox.querySelectorAll('.typing-dots').forEach((n) => n.remove());
            if (st.typing) {
              const t = document.createElement('div');
              t.className = 'typing-dots';
              t.innerHTML = '<span></span><span></span><span></span>';
              simBox.appendChild(t);
            } else {
              const d = document.createElement('div');
              d.className = 'sim-msg ' + st.cls;
              d.innerHTML = st.html;
              simBox.appendChild(d);
            }
          }, st.delay)
        );
      });
    }
    if (simBox) {
      runAgentSim();
      const replay = document.getElementById('btnReplaySim');
      if (replay) replay.addEventListener('click', runAgentSim);
    }

    // Theme Customizer + real-time postMessage preview (sin borrar cambios al alternar Desktop/Mobile)
    const themeForm = document.getElementById('themeEditorForm');
    if (themeForm) {
      themeForm.addEventListener('input', pushLiveThemePreview);
      themeForm.addEventListener('change', pushLiveThemePreview);
      const ifr = document.getElementById('previewIframe');
      if (ifr) ifr.addEventListener('load', pushLiveThemePreview);
    }
    const thBannerFile = document.getElementById('thBannerFile');
    if (thBannerFile) {
      thBannerFile.addEventListener('change', async (e) => {
        const f = e.target.files && e.target.files[0];
        if (!f) return;
        showToast('Subiendo banner…');
        try {
          const url = await uploadHostedImage(f, 1400);
          const inp = document.getElementById('thBanner');
          if (inp) inp.value = url;
          state.dirty = true;
          pushLiveThemePreview();
          showToast('Banner alojado en Kuota');
        } catch (ex) {
          showToast(ex.message);
        }
      });
    }
    const presetKuota = document.getElementById('btnPresetKuota');
    if (presetKuota) {
      presetKuota.addEventListener('click', () => {
        const map = { thColor: '#00248b', thAccent: '#10b981', thBg: '#f9f9ff' };
        Object.keys(map).forEach((k) => {
          const inp = document.getElementById(k);
          const lbl = document.getElementById(k + 'Val');
          if (inp) inp.value = map[k];
          if (lbl) lbl.textContent = map[k];
        });
        state.dirty = true;
        pushLiveThemePreview();
        showToast('Paleta oficial Kuota aplicada en vista previa. Guarda para publicar.');
      });
    }
    ['thColor', 'thAccent', 'thBg'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) {
        el.addEventListener('input', () => {
          const lbl = document.getElementById(id + 'Val');
          if (lbl) lbl.textContent = el.value;
        });
      }
    });
    const prevDesk = document.getElementById('btnPrevDesk');
    const prevMob = document.getElementById('btnPrevMob');
    const applyPreviewMode = (mode) => {
      state.previewMode = mode;
      const ifr = document.getElementById('previewIframe');
      if (ifr) ifr.classList.toggle('mobile', mode === 'mobile');
      if (prevDesk) {
        prevDesk.classList.toggle('btn-primary', mode === 'desktop');
        prevDesk.classList.toggle('btn-outline', mode !== 'desktop');
      }
      if (prevMob) {
        prevMob.classList.toggle('btn-primary', mode === 'mobile');
        prevMob.classList.toggle('btn-outline', mode !== 'mobile');
      }
    };
    if (prevDesk) prevDesk.addEventListener('click', () => applyPreviewMode('desktop'));
    if (prevMob) prevMob.addEventListener('click', () => applyPreviewMode('mobile'));

    const btnSaveTheme = document.getElementById('btnSaveTheme');
    if (btnSaveTheme) {
      btnSaveTheme.addEventListener('click', async () => {
        btnSaveTheme.disabled = true;
        try {
          await api('/store/me', { method: 'PUT', body: JSON.stringify(collectThemeDraft()) });
          state.dirty = false;
          state.previewBump = Date.now();
          showToast('Diseño web guardado y publicado en vivo');
          await loadStudioData();
        } catch (ex) {
          showToast(ex.message);
          btnSaveTheme.disabled = false;
        }
      });
    }

    // Marketing & SEO
    const btnSaveMk = document.getElementById('btnSaveMarketing');
    if (btnSaveMk) {
      btnSaveMk.addEventListener('click', async () => {
        try {
          await api('/store/me', {
            method: 'PUT',
            body: JSON.stringify({
              seo_title: document.getElementById('mkSeoTitle').value.trim(),
              seo_description: document.getElementById('mkSeoDesc').value.trim(),
              agents_mode: document.getElementById('mkAgentsMode').value,
              agent_max_order_cents: Math.round(Number(document.getElementById('mkMaxOrder').value || 2000) * 100)
            })
          });
          state.dirty = false;
          showToast('SEO y configuración de agentes IA guardados');
          await loadStudioData();
        } catch (ex) {
          showToast(ex.message);
        }
      });
    }

    // Settings + Logo Upload + Delivery Methods editor
    const stLogoFile = document.getElementById('stLogoFile');
    if (stLogoFile) {
      stLogoFile.addEventListener('change', async (e) => {
        const f = e.target.files && e.target.files[0];
        if (!f) return;
        showToast('Subiendo logo…');
        try {
          const url = await uploadHostedImage(f, 512);
          const inp = document.getElementById('stLogo');
          if (inp) inp.value = url;
          state.dirty = true;
          showToast('Logo alojado en Kuota');
        } catch (ex) {
          showToast(ex.message);
        }
      });
    }
    const btnSaveSet = document.getElementById('btnSaveSettings');
    if (btnSaveSet) {
      btnSaveSet.addEventListener('click', async () => {
        try {
          await api('/store/me', {
            method: 'PUT',
            body: JSON.stringify({
              title: document.getElementById('stTitle').value.trim(),
              slug: document.getElementById('stSlug').value.trim(),
              tagline: document.getElementById('stTagline').value.trim(),
              logo_url: document.getElementById('stLogo').value.trim(),
              whatsapp_phone: document.getElementById('stWa').value.trim(),
              schedule_text: document.getElementById('stSched').value.trim(),
              return_window_days: Number(document.getElementById('stRetDays').value || 7),
              return_policy_text: document.getElementById('stRetPolicy').value.trim()
            })
          });
          state.dirty = false;
          showToast('Configuración guardada');
          await loadStudioData();
        } catch (ex) {
          showToast(ex.message);
        }
      });
    }
    const btnSaveDel = document.getElementById('btnSaveDelivery');
    if (btnSaveDel) {
      btnSaveDel.addEventListener('click', async () => {
        const cards = Array.from(document.querySelectorAll('.del-card[data-del-type]'));
        const methods = cards.map((card) => {
          const type = card.getAttribute('data-del-type');
          const active = Boolean(card.querySelector('.del-active')?.checked);
          const label = (card.querySelector('.del-label')?.value || '').trim();
          const feePen = Number(card.querySelector('.del-fee')?.value || 0);
          const etaText = (card.querySelector('.del-eta')?.value || '').trim();
          const zonesRaw = (card.querySelector('.del-zones')?.value || '').trim();
          return {
            type,
            active,
            label,
            fee_cents: type === 'PICKUP' ? 0 : Math.max(0, Math.round(feePen * 100)),
            eta_text: etaText,
            zones: zonesRaw ? zonesRaw.split(',').map((z) => z.trim()).filter(Boolean) : []
          };
        });
        if (!methods.some((m) => m.active)) {
          showToast('Mantén al menos un método de entrega activo.');
          return;
        }
        btnSaveDel.disabled = true;
        try {
          await api('/store/me/delivery', { method: 'PUT', body: JSON.stringify({ methods }) });
          state.dirty = false;
          showToast('Métodos de entrega actualizados');
          await loadStudioData();
        } catch (ex) {
          showToast(ex.message);
          btnSaveDel.disabled = false;
        }
      });
    }
    const btnPause = document.getElementById('btnPauseStore');
    if (btnPause) {
      btnPause.addEventListener('click', async () => {
        try {
          await api('/store/me/pause', { method: 'POST' });
          showToast('Tienda pausada');
          await loadStudioData();
        } catch (ex) {
          showToast(ex.message);
        }
      });
    }
    const btnPub = document.getElementById('btnPublishStore');
    if (btnPub) {
      btnPub.addEventListener('click', async () => {
        try {
          await api('/store/me/publish', { method: 'POST' });
          showToast('Tienda publicada en vivo');
          await loadStudioData();
        } catch (ex) {
          showToast(ex.message);
        }
      });
    }

    // Centro de Control MCP / OAuth 2.1
    const btnRefMcp = document.getElementById('btnRefreshMcp');
    if (btnRefMcp) {
      btnRefMcp.addEventListener('click', async () => {
        try {
          state.mcpData = await api('/store/me/mcp-connectors');
          render();
          showToast('Sesiones MCP actualizadas');
        } catch (ex) {
          showToast(ex.message);
        }
      });
    }
    document.querySelectorAll('[data-revoke-mcp]').forEach((b) => {
      b.addEventListener('click', async () => {
        const cid = b.getAttribute('data-revoke-mcp');
        const cname = b.getAttribute('data-revoke-name') || 'este agente';
        const ok = await confirmModal(
          'Revocar acceso MCP',
          '¿Revocar acceso de "' + cname + '"? Sus tokens OAuth 2.1 dejarán de funcionar de inmediato.',
          'Revocar acceso',
          true
        );
        if (!ok) return;
        try {
          await api('/store/me/mcp-connectors/' + encodeURIComponent(cid), { method: 'DELETE' });
          showToast('Acceso revocado para ' + cname);
          state.mcpData = await api('/store/me/mcp-connectors');
          render();
        } catch (ex) {
          showToast(ex.message);
        }
      });
    });
    const btnCreateMcp = document.getElementById('btnCreateMcpToken');
    if (btnCreateMcp) {
      btnCreateMcp.addEventListener('click', async () => {
        const clientName = (document.getElementById('mcpClientName')?.value || '').trim() || 'Cliente MCP Studio';
        const pin = (document.getElementById('mcpCreatePin')?.value || '').trim();
        if (!/^\d{6}$/.test(pin)) {
          showToast('Ingresa tu PIN de 6 dígitos');
          return;
        }
        btnCreateMcp.disabled = true;
        try {
          const created = await api('/store/me/mcp-connectors', {
            method: 'POST',
            body: JSON.stringify({ client_name: clientName, pin })
          });
          state.lastCreatedMcpToken = created;
          state.mcpData = await api('/store/me/mcp-connectors');
          showToast('Llave kmc_ creada. Cópiala ahora.');
          render();
        } catch (ex) {
          showToast(ex.message);
          btnCreateMcp.disabled = false;
        }
      });
    }
    const btnRevokeAll = document.getElementById('btnRevokeAllMcp');
    if (btnRevokeAll) {
      btnRevokeAll.addEventListener('click', async () => {
        const pin = (document.getElementById('mcpRevokeAllPin')?.value || '').trim();
        if (!/^\d{6}$/.test(pin)) {
          showToast('Ingresa tu PIN de 6 dígitos');
          return;
        }
        const ok = await confirmModal(
          'Revocación de emergencia',
          '¿Desconectar todos los LLMs activos y revocar sus refresh tokens OAuth 2.1?',
          'Revocar todos',
          true
        );
        if (!ok) return;
        btnRevokeAll.disabled = true;
        try {
          const res = await api('/store/me/mcp-connectors/revoke-all', {
            method: 'POST',
            body: JSON.stringify({ pin })
          });
          state.lastCreatedMcpToken = null;
          state.mcpData = await api('/store/me/mcp-connectors');
          showToast('Se revocaron ' + (res.revoked_count || 0) + ' accesos MCP');
          render();
        } catch (ex) {
          showToast(ex.message);
          btnRevokeAll.disabled = false;
        }
      });
    }

    // Conciliación Bancaria en Tiempo Real
    const btnRunRec = document.getElementById('btnRunReconcile');
    if (btnRunRec) {
      btnRunRec.addEventListener('click', async () => {
        btnRunRec.disabled = true;
        try {
          const r = await api('/merchants/me/reconciliation/run', { method: 'POST', body: '{}' });
          state.recData = await api('/merchants/me/reconciliation/overview');
          showToast('Cruce completado: ' + (r.auto_matched || 0) + ' conciliados');
          render();
        } catch (ex) {
          showToast(ex.message);
          btnRunRec.disabled = false;
        }
      });
    }
    const btnImpCsv = document.getElementById('btnImportBankCsv');
    if (btnImpCsv) {
      btnImpCsv.addEventListener('click', async () => {
        const csv = (document.getElementById('recCsvInput')?.value || '').trim();
        const default_bank = document.getElementById('recDefaultBank')?.value || 'BCP';
        if (!csv) {
          showToast('Pega el texto CSV de tu estado de cuenta');
          return;
        }
        btnImpCsv.disabled = true;
        try {
          const r = await api('/merchants/me/reconciliation/statements/import', {
            method: 'POST',
            body: JSON.stringify({ csv, default_bank })
          });
          state.recData = await api('/merchants/me/reconciliation/overview');
          showToast('Importados ' + (r.imported || 0) + ' abonos · ' + (r.reconciliation?.auto_matched || 0) + ' conciliados');
          render();
        } catch (ex) {
          showToast(ex.message);
          btnImpCsv.disabled = false;
        }
      });
    }
    document.querySelectorAll('[data-approve-vch]').forEach((b) => {
      b.addEventListener('click', async () => {
        const vid = b.getAttribute('data-approve-vch');
        try {
          await api('/merchants/me/reconciliation/vouchers/' + encodeURIComponent(vid) + '/approve', { method: 'POST', body: '{}' });
          state.recData = await api('/merchants/me/reconciliation/overview');
          showToast('Voucher aprobado y conciliado');
          render();
        } catch (ex) {
          showToast(ex.message);
        }
      });
    });
    document.querySelectorAll('[data-reject-vch]').forEach((b) => {
      b.addEventListener('click', async () => {
        const vid = b.getAttribute('data-reject-vch');
        try {
          await api('/merchants/me/reconciliation/vouchers/' + encodeURIComponent(vid) + '/reject', { method: 'POST', body: '{}' });
          state.recData = await api('/merchants/me/reconciliation/overview');
          showToast('Voucher rechazado');
          render();
        } catch (ex) {
          showToast(ex.message);
        }
      });
    });
  }

  if (getSession()) void loadStudioData();
  else render();
})();
