  // ── Módulo 03: Vistas de Inicio, Productos, Editor de Producto, Colecciones e Inventario ──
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

  function renderHome(sd) {
    const st = sd?.store;
    const hasStore = Boolean(st && st.status === 'LIVE');
    const hasProducts = (sd?.catalog || []).length > 0;
    const hasCustom = Boolean(
      st &&
        (st.hero_title ||
          st.banner_url ||
          st.announcement_enabled ||
          (Array.isArray(st.custom_sections) && st.custom_sections.length > 0) ||
          (st.font_family && st.font_family !== 'PLUS_JAKARTA'))
    );
    const steps = [
      {
        done: hasStore,
        title: 'Activa y publica tu tienda online',
        desc: hasStore ? 'Activa en ' + sd.storefront_url : 'Valida tu RUC, define tu enlace /t/tu-tienda y métodos de entrega.',
        go: 'settings'
      },
      {
        done: hasProducts,
        title: 'Crea y enriquece tus productos',
        desc: 'Sube fotos a Object Storage S3, redacta descripciones ricas o importa hasta 100 productos por CSV.',
        go: 'products'
      },
      {
        done: hasCustom,
        title: 'Personaliza el diseño web de tu tienda',
        desc: 'Configura colores, tipografía, Hero, secciones personalizadas y vista previa instantánea.',
        go: 'online_store'
      },
      {
        done: Boolean(sd?.stats?.paid_orders > 0 || (state.paymentLinks?.items || []).length > 0),
        title: 'Crea links de cobro 360 Pay',
        desc: 'Emite enlaces de cobro directo desde Studio para cobrar con Yape, Plin o tarjeta y boleta automática.',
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
      '<button type="button" class="btn btn-outline" id="btnExportProductsCsv">Exportar CSV</button>' +
      '<button type="button" class="btn btn-outline" id="btnImportCsv">Importar CSV</button>' +
      '<button type="button" class="btn btn-primary" id="btnNewProd">+ Crear producto</button>' +
      '</div>' +
      '</div>' +
      '<div class="card">' +
      '<div class="table-toolbar">' +
      '<input class="input input-search" id="prodSearch" placeholder="Buscar por nombre, SKU, categoría o etiqueta…" aria-label="Buscar productos" />' +
      '<div class="density-switch" role="group" aria-label="Densidad de tabla">' +
      '<button type="button" class="density-btn ' + (state.prodDensity !== 'compact' ? 'active' : '') + '" data-prod-density="cozy">Cómodo</button>' +
      '<button type="button" class="density-btn ' + (state.prodDensity === 'compact' ? 'active' : '') + '" data-prod-density="compact">Compacto</button>' +
      '</div>' +
      '</div>' +
      '<div class="table-wrap"><table id="prodTable" class="' + (state.prodDensity === 'compact' ? 'table-compact' : '') + '">' +
      '<thead><tr><th>Producto</th><th>Estado</th><th>Precio</th><th>Stock</th><th>Colecciones / Tags</th><th class="col-right">Acción</th></tr></thead>' +
      '<tbody id="prodTbody">' +
      (!items.length
        ? '<tr><td colspan="6" class="empty-cell">Aún no tienes productos. Haz clic en <strong>+ Crear producto</strong> o importa un archivo CSV.</td></tr>'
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
      '<div class="field"><div class="field-head-row"><label for="peTitle">Título</label>' + renderLetterLimitHtml('peTitleLimit', (p?.name || '').length, 120) + '</div>' +
      '<input class="input" id="peTitle" placeholder="Ej. Casaca Denim Oversize Azul" value="' + esc(p?.name || '') + '" /></div>' +
      '<div class="field field-last">' +
      '<div class="row-between mb-12"><label for="peRichEditor">Descripción</label>' +
      '<button type="button" class="btn btn-outline btn-sm" id="btnSuggestDesc">Sugerir descripción</button></div>' +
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
      '<div class="card-label card-label-tight">Multimedia (Object Storage S3)</div>' +
      '<button type="button" class="btn btn-ghost-link btn-sm" id="btnAddMediaUrl">+ Agregar media desde URL</button>' +
      '</div>' +
      '<div class="storage-meter" id="mediaStorageMeter">' + renderStorageMeterInner() + '</div>' +
      '<div class="media-box" id="mediaGallery">' + renderMediaGalleryInner() + '</div>' +
      '<div class="help-text">Arrastra y suelta o sube hasta 8 imágenes en WebP/JPEG alojadas en Kuota. Usa ← / → para elegir la portada.</div>' +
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
    const dirtyCount = Object.keys(state.dirtyInventory || {}).length;
    return (
      '<div class="page-head">' +
      '<div><h1 class="page-title">Inventario</h1><p class="page-sub">Edita existencias en lote o por producto; las reservas de pedidos pendientes se liberan automáticamente.</p></div>' +
      '<div class="page-actions">' +
      '<button type="button" class="btn btn-outline" id="btnExportInvCsv">Exportar CSV</button>' +
      '<button type="button" class="btn btn-primary" id="btnSaveAllInv"' + (dirtyCount === 0 ? ' disabled' : '') + '>Guardar todo' + (dirtyCount > 0 ? ' (' + dirtyCount + ')' : '') + '</button>' +
      '</div></div>' +
      '<div class="card"><div class="table-wrap"><table>' +
      '<thead><tr><th>Producto</th><th>SKU</th><th>Reservado</th><th>Disponible</th><th>Nuevo stock</th><th class="col-right">Guardar</th></tr></thead>' +
      '<tbody>' +
      (!items.length
        ? '<tr><td colspan="6" class="empty-cell">No hay productos en el catálogo.</td></tr>'
        : items
            .map((p) => {
              const isDirty = Object.prototype.hasOwnProperty.call(state.dirtyInventory, p.product_id);
              const val = isDirty ? state.dirtyInventory[p.product_id] : (p.stock === null ? '' : p.stock);
              return (
                '<tr><td><strong>' + esc(p.name) + '</strong></td><td>' + esc(p.sku || '—') + '</td>' +
                '<td>' + Number(p.reserved_stock || 0) + '</td>' +
                '<td><strong>' + (p.available_stock === null ? '∞' : p.available_stock) + '</strong></td>' +
                '<td><input class="input input-stock' + (isDirty ? ' is-dirty' : '') + '" type="number" min="0" data-inv-input="' + esc(p.product_id) + '" aria-label="Stock de ' + esc(p.name) + '" id="inv-' + esc(p.product_id) + '" value="' + esc(val === null ? '' : val) + '" placeholder="Ilimitado" /></td>' +
                '<td class="col-right"><button type="button" class="btn btn-outline btn-sm" data-save-inv="' + esc(p.product_id) + '">Actualizar</button></td></tr>'
              );
            })
            .join('')) +
      '</tbody></table></div></div>'
    );
  }

  function openCsvImportModal() {
    let parsedItems = [];
    let parseErrors = [];

    const recomputePreview = (raw) => {
      parsedItems = [];
      parseErrors = [];
      const rows = parseCsvText(raw).slice(0, 101);
      rows.forEach((cols, idx) => {
        const name = (cols[0] || '').trim();
        if (idx === 0 && /^(nombre|producto|name|title)$/i.test(name)) return;
        const priceNum = Number(String(cols[1] || '').replace(/[^\d.,-]/g, '').replace(',', '.'));
        if (!name || name.length < 2) {
          parseErrors.push('Fila ' + (idx + 1) + ': nombre vacío o muy corto');
          return;
        }
        if (!Number.isFinite(priceNum) || priceNum <= 0) {
          parseErrors.push('Fila ' + (idx + 1) + ': precio inválido para "' + name + '"');
          return;
        }
        const stockRaw = cols[2] !== undefined ? cols[2].trim() : '';
        const stockVal = stockRaw === '' ? null : Number(stockRaw);
        parsedItems.push({
          name,
          price_cents: Math.round(priceNum * 100),
          stock: stockVal !== null && Number.isFinite(stockVal) ? Math.max(0, Math.floor(stockVal)) : null,
          category: (cols[3] || '').trim() || 'General',
          sku: (cols[4] || '').trim() || null,
          description: (cols[5] || '').trim() || ''
        });
      });

      const prevEl = document.getElementById('csvPreviewWrap');
      const importBtn = document.getElementById('btnConfirmCsvImport');
      if (importBtn) {
        importBtn.disabled = parsedItems.length === 0;
        importBtn.textContent = parsedItems.length > 0 ? 'Importar ' + parsedItems.length + ' productos' : 'Importar productos';
      }
      if (!prevEl) return;
      if (!parsedItems.length && !parseErrors.length) {
        prevEl.innerHTML = '';
        return;
      }
      prevEl.innerHTML =
        '<div class="help-text"><strong>' + parsedItems.length + ' válidos</strong>' +
        (parseErrors.length ? ' · <span class="kpi-val-red">' + parseErrors.length + ' con error</span>' : '') +
        ' (máx. 100 por lote transaccional)</div>' +
        (parsedItems.length
          ? '<div class="csv-preview-box"><table><thead><tr><th>Producto</th><th>Precio</th><th>Stock</th><th>SKU</th></tr></thead><tbody>' +
            parsedItems
              .slice(0, 8)
              .map(
                (it) =>
                  '<tr><td>' + esc(it.name) + '</td><td>' + fmt(it.price_cents) + '</td><td>' +
                  (it.stock === null ? '∞' : it.stock) + '</td><td>' + esc(it.sku || '—') + '</td></tr>'
              )
              .join('') +
            (parsedItems.length > 8 ? '<tr><td colspan="4" class="muted-xs">… y ' + (parsedItems.length - 8) + ' más</td></tr>' : '') +
            '</tbody></table></div>'
          : '') +
        (parseErrors.length ? '<div class="auth-err mt-8">' + esc(parseErrors.slice(0, 3).join(' · ')) + '</div>' : '');
    };

    openModal({
      title: 'Importar productos por CSV (Lote transaccional)',
      desc: 'Sube un archivo .csv o pega líneas con columnas: nombre, precio_soles, stock, categoría, sku, descripción.',
      bodyHtml:
        '<div class="field"><label for="csvFileInput">Subir archivo .csv</label>' +
        '<input class="input" id="csvFileInput" type="file" accept=".csv,text/csv" /></div>' +
        '<div class="field"><label for="csvTextArea">O pega el contenido CSV (hasta 100 productos)</label>' +
        '<textarea class="textarea mono-sm" id="csvTextArea" rows="5" placeholder="nombre,precio_soles,stock,categoria,sku&#10;Polo Pima Blanco,49.90,20,Ropa,POL-BL-01&#10;Casaca Denim,129.00,8,Ropa,CAS-02"></textarea></div>' +
        '<label class="check-inline mb-12"><input type="checkbox" id="csvUpsertCheck" checked /><span>Actualizar productos existentes si coincide el SKU o nombre</span></label>' +
        '<div id="csvPreviewWrap"></div>',
      buttons: [
        { label: 'Cancelar', cls: 'btn btn-outline', onClick: closeModal },
        {
          id: 'btnConfirmCsvImport',
          label: 'Importar productos',
          cls: 'btn btn-primary',
          disabled: true,
          onClick: async (btn) => {
            if (!parsedItems.length) return;
            btn.disabled = true;
            btn.textContent = 'Importando lote…';
            try {
              const upsert = Boolean(document.getElementById('csvUpsertCheck')?.checked);
              const res = await api('/store/me/products/bulk', {
                method: 'POST',
                body: JSON.stringify({ items: parsedItems.slice(0, 100), upsert })
              });
              closeModal();
              showToast('Lote completado: ' + (res.created || 0) + ' nuevos · ' + (res.updated || 0) + ' actualizados');
              await loadStudioData();
            } catch (ex) {
              showToast(ex.message || 'No se pudo importar el lote CSV');
              btn.disabled = false;
              btn.textContent = 'Importar ' + parsedItems.length + ' productos';
            }
          }
        }
      ]
    });

    const ta = document.getElementById('csvTextArea');
    const fi = document.getElementById('csvFileInput');
    if (ta) ta.addEventListener('input', () => recomputePreview(ta.value));
    if (fi) {
      fi.addEventListener('change', (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
          const text = String(reader.result || '');
          if (ta) ta.value = text;
          recomputePreview(text);
        };
        reader.readAsText(file, 'UTF-8');
      });
    }
  }
