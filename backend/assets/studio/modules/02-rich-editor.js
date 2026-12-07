  // ── Módulo 02: Editor Rico basado en DOM Range/Selection, Multimedia S3 y Drag-and-Drop ──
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
          // Preferir WebP cuando el navegador lo soporta (archivos más ligeros en S3 y tienda pública)
          const webp = canvas.toDataURL('image/webp', quality);
          if (webp && webp.startsWith('data:image/webp')) resolve(webp);
          else resolve(canvas.toDataURL('image/jpeg', quality));
        };
        img.src = String(reader.result || '');
      };
      reader.readAsDataURL(file);
    });
  }

  /** Sube imagen comprimida al endpoint hospedado /api/v1/store/me/media (Object Storage S3) y devuelve URL HTTPS inmutable. */
  async function uploadHostedImage(file, maxDim = 1000) {
    const dataUrl = await compressImageFile(file, maxDim, 0.82);
    const res = await api('/store/me/media', {
      method: 'POST',
      body: JSON.stringify({ image_base64: dataUrl })
    });
    if (!res || !res.media_url) throw new Error('No se recibió URL de imagen hospedada.');
    return res.media_url;
  }

  /** Formateo de texto enriquecido basado en Selection/Range DOM estándar. */
  function applyRichFormat(editor, cmd, val) {
    if (!editor) return;
    editor.focus();
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    if (!editor.contains(range.commonAncestorContainer)) {
      range.selectNodeContents(editor);
      range.collapse(false);
    }

    const wrapInline = (tagName, attrs = {}) => {
      const el = document.createElement(tagName);
      Object.keys(attrs).forEach((k) => el.setAttribute(k, attrs[k]));
      if (range.collapsed) {
        el.textContent = tagName === 'a' ? (attrs.href || 'Enlace') : 'texto';
        range.insertNode(el);
        const nr = document.createRange();
        nr.selectNodeContents(el);
        sel.removeAllRanges();
        sel.addRange(nr);
      } else {
        const frag = range.extractContents();
        el.appendChild(frag);
        range.insertNode(el);
        const nr = document.createRange();
        nr.selectNodeContents(el);
        sel.removeAllRanges();
        sel.addRange(nr);
      }
    };

    const findBlock = (node) => {
      let cur = node.nodeType === Node.TEXT_NODE ? node.parentElement : node;
      while (cur && cur !== editor) {
        if (['P', 'DIV', 'H1', 'H2', 'H3', 'LI'].includes(cur.tagName)) return cur;
        cur = cur.parentElement;
      }
      return null;
    };

    if (cmd === 'bold') {
      wrapInline('strong');
    } else if (cmd === 'italic') {
      wrapInline('em');
    } else if (cmd === 'strikeThrough') {
      wrapInline('s');
    } else if (cmd === 'createLink' && val && /^https?:\/\//i.test(val)) {
      wrapInline('a', { href: val, target: '_blank', rel: 'noopener noreferrer' });
    } else if (cmd === 'formatBlock' && (val === 'H2' || val === 'H3')) {
      const existing = findBlock(range.startContainer);
      const heading = document.createElement(val.toLowerCase());
      if (existing && existing !== editor) {
        heading.innerHTML = existing.innerHTML || 'Título';
        existing.replaceWith(heading);
      } else {
        const frag = range.collapsed ? document.createTextNode('Título') : range.extractContents();
        heading.appendChild(frag);
        range.insertNode(heading);
      }
    } else if (cmd === 'insertUnorderedList') {
      const ul = document.createElement('ul');
      const li = document.createElement('li');
      if (range.collapsed) {
        li.textContent = 'Elemento de lista';
      } else {
        li.appendChild(range.extractContents());
      }
      ul.appendChild(li);
      range.insertNode(ul);
    } else if (cmd === 'justifyLeft' || cmd === 'justifyCenter' || cmd === 'justifyRight') {
      const align = cmd === 'justifyCenter' ? 'center' : cmd === 'justifyRight' ? 'right' : 'left';
      const blk = findBlock(range.startContainer);
      if (blk && blk !== editor) {
        blk.style.textAlign = align;
      } else {
        const p = document.createElement('p');
        p.style.textAlign = align;
        if (range.collapsed) {
          p.innerHTML = editor.innerHTML || '';
          editor.innerHTML = '';
          editor.appendChild(p);
        } else {
          p.appendChild(range.extractContents());
          range.insertNode(p);
        }
      }
    } else if (cmd === 'removeFormat') {
      if (range.collapsed) {
        editor.textContent = editor.textContent || '';
      } else {
        const plain = range.toString();
        range.deleteContents();
        range.insertNode(document.createTextNode(plain));
      }
    }
    state.dirty = true;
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
        ? '<label class="media-add" title="Subir o arrastrar imágenes desde tu computadora">+<span>Subir o soltar</span><input type="file" id="pePhotoFile" accept="image/*" multiple class="hidden" /></label>'
        : '')
    );
  }

  function renderStorageMeterInner(uploadStatus) {
    const count = state.draftPhotos.length;
    const free = Math.max(0, 8 - count);
    const pillText =
      uploadStatus === 'uploading'
        ? 'Subiendo a S3…'
        : uploadStatus === 'done'
          ? '✓ Alojado en S3'
          : count >= 8
            ? 'Capacidad completa'
            : free + (free === 1 ? ' espacio libre' : ' espacios libres');
    const pillCls =
      uploadStatus === 'done' ? 'pill-green' : uploadStatus === 'uploading' ? 'pill-purple' : count >= 8 ? 'pill-amber' : 'pill-gray';
    let segs = '';
    for (let i = 0; i < 8; i++) {
      segs += '<span class="storage-seg' + (i < count ? ' filled' + (i === 0 ? ' cover' : '') : '') + '"></span>';
    }
    return (
      '<div class="storage-meter-top">' +
      '<span>Cuota multimedia S3 · <strong>' + count + ' / 8</strong> fotos</span>' +
      '<span class="pill ' + pillCls + '">' + esc(pillText) + '</span>' +
      '</div>' +
      '<div class="storage-segs" role="progressbar" aria-valuenow="' + count + '" aria-valuemin="0" aria-valuemax="8" aria-label="Fotos subidas">' + segs + '</div>'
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

  async function handlePhotoUploadBatch(fileList) {
    const files = Array.from(fileList || [])
      .filter((f) => f && /^image\//i.test(f.type || 'image/'))
      .slice(0, Math.max(0, 8 - state.draftPhotos.length));
    if (!files.length) return;
    const meter = document.getElementById('mediaStorageMeter');
    if (meter) meter.innerHTML = renderStorageMeterInner('uploading');
    showToast('Subiendo ' + files.length + (files.length === 1 ? ' imagen…' : ' imágenes…'));
    let uploaded = 0;
    for (const f of files) {
      try {
        const url = await uploadHostedImage(f, 1000);
        state.draftPhotos = [...state.draftPhotos, url].slice(0, 8);
        uploaded += 1;
        state.dirty = true;
        syncMediaGalleryDom(uploaded === files.length ? 'done' : 'uploading');
      } catch (ex) {
        showToast(ex.message || 'No se pudo subir una imagen');
      }
    }
    if (uploaded > 0) {
      showToast(uploaded === 1 ? 'Foto alojada en Kuota' : uploaded + ' fotos alojadas en Kuota');
      setTimeout(() => {
        const m = document.getElementById('mediaStorageMeter');
        if (m) m.innerHTML = renderStorageMeterInner();
      }, 2200);
    } else if (meter) {
      meter.innerHTML = renderStorageMeterInner();
    }
  }

  function syncMediaGalleryDom(uploadStatus) {
    const box = document.getElementById('mediaGallery');
    if (box) {
      box.innerHTML = renderMediaGalleryInner();
      bindMediaGalleryEvents();
    }
    const meter = document.getElementById('mediaStorageMeter');
    if (meter) meter.innerHTML = renderStorageMeterInner(uploadStatus);
  }

  function bindMediaGalleryEvents() {
    const box = document.getElementById('mediaGallery');
    if (box && !box.dataset.dndBound) {
      box.dataset.dndBound = '1';
      box.addEventListener('dragover', (e) => {
        e.preventDefault();
        box.classList.add('drag-over');
      });
      box.addEventListener('dragleave', () => box.classList.remove('drag-over'));
      box.addEventListener('drop', (e) => {
        e.preventDefault();
        box.classList.remove('drag-over');
        if (e.dataTransfer && e.dataTransfer.files) {
          void handlePhotoUploadBatch(e.dataTransfer.files);
        }
      });
    }
    const fileInp = document.getElementById('pePhotoFile');
    if (fileInp) {
      fileInp.addEventListener('change', (e) => {
        void handlePhotoUploadBatch(e.target.files);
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
