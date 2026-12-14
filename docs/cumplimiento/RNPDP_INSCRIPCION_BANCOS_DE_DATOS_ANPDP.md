# Expediente Listo para Presentar · Inscripción de Bancos de Datos Personales y Flujo Transfronterizo (RNPDP · ANPDP - MINJUSDH)

**Responsable:** José Gonzales (Producto y Cumplimiento Legal · Kuota Perú)  
**Marco legal:** Ley N.° 29733 (Ley de Protección de Datos Personales), nuevo Reglamento aprobado por **D.S. N.° 016-2024-JUS**, Ley N.° 29571 y Ley N.° 31814 (IA).  
**Portal oficial de presentación:** [Plataforma Virtual ANPDP - Gob.pe](https://www.gob.pe/institucion/minjus/tema/proteccion-de-datos-personales) (`https://anpdp.minjus.gob.pe`)

---

## 1. Resumen Ejecutivo para el Trámite en Gob.pe

1. **Inscripción de 5 Bancos de Datos Personales de titularidad privada:** se realiza 100 % en línea en la Plataforma Virtual del Registro Nacional de Protección de Datos Personales (RNPDP) del MINJUSDH con usuario y clave (DNI del representante legal o RUC de la S.A.C. constituida).
   - **Tasa TUPA referencial MINJUSDH:** ~S/ 56.10 por solicitud de inscripción de banco de datos (pagadero en Págalo.pe con código TUPA ANPDP).
   - **Plazo legal de resolución:** hasta 30 días hábiles (evaluación previa). Una vez emitidas las Resoluciones Directorales, copiar los códigos `RNPDP-PJP N.° ...` en la variable `KUOTA_RNPDP_CODES` o en `/legal/rnpdp`.
2. **Comunicación de Flujo Transfronterizo de Datos Personales (Art. 15 Ley N.° 29733 y Art. 26 D.S. N.° 016-2024-JUS):**
   - **Trámite GRATUITO (S/ 0.00)** en la misma Plataforma Virtual ANPDP.
   - Se presenta adjuntando la tabla exacta de los **7 encargados internacionales** detallada en la Sección 3 de este expediente (que ya está publicada en vivo en `/legal/transferencias-internacionales`, `/legal/privacidad` y `kuota.pro/privacidad`).

---

## 2. Fichas Exactas de los 5 Bancos de Datos para Copiar en el Formulario ANPDP

### Banco 1 · `BD-KUOTA-01` — Comercios y Usuarios de Caja
- **Denominación del banco de datos:** `Comercios y Usuarios de Caja`
- **Finalidad:** Gestión contractual de cuentas de comercios afiliados a Kuota, validación automatizada de notificaciones de abono Yape/Plin expresamente autorizadas por el titular en Android, generación de QR y enlaces de cobro KuotaPay, emisión de boletas electrónicas, liquidación bancaria (CCI) y prevención de fraude.
- **Categorías de titulares:** Comerciantes personas naturales con o sin RUC, representantes legales de MYPES y cajeros autorizados.
- **Tipos de datos personales tratados:**
  - *Datos de carácter identificativo:* Nombres y apellidos, número de DNI / CE / RUC, teléfono celular, correo electrónico, dirección o distrito del establecimiento, imagen de avatar/logotipo.
  - *Datos económicos-financieros:* Registro de ventas, comprobantes emitidos, planes contratados, banco y código de cuenta interbancario (CCI) para abonos.
  - *Datos técnicos de seguridad:* Identificador de dispositivo, hash criptográfico de PIN (`scrypt + pepper`), dirección IP abreviada y bitácora de sesiones.
- **Origen / Procedimiento de obtención:** Directamente del titular mediante formulario digital en la app móvil Kuota y Kuota Studio con casilla de consentimiento expreso, y validación con fuentes públicas/oficiales (SUNAT/RENIEC).
- **Sistema de tratamiento:** Automatizado (base de datos PostgreSQL cifrada AES-256).
- **Plazo de conservación:** Durante la vigencia de la relación contractual y hasta por cinco (5) años adicionales respecto de registros contables, tributarios y financieros por mandato legal.

### Banco 2 · `BD-KUOTA-02` — Compradores Kuota Agentic Commerce
- **Denominación del banco de datos:** `Compradores Kuota Agentic Commerce`
- **Finalidad:** Administración de perfiles de compradores, aplicación obligatoria de límites de gasto por compra y mensuales firmados con PIN, operación del asistente de IA Rocki y conectores personales MCP, generación de órdenes de pago directas vía 360 Pay (cero custodia de saldos) y coordinación de entregas/devoluciones.
- **Categorías de titulares:** Usuarios compradores mayores de edad.
- **Tipos de datos personales tratados:** Nombre completo, teléfono celular, correo electrónico, dirección/distrito de entrega, categorías y preferencias de compra, notas de voz transcritas para pedidos, topes de presupuesto e historial de órdenes 360 Pay.
- **Sistema de tratamiento:** Automatizado.
- **Plazo de conservación:** Vigencia de la cuenta del usuario (con borrado inmediato de preferencias aprendidas a solicitud del titular) y 5 años bloqueados sobre comprobantes de pago.

### Banco 3 · `BD-KUOTA-03` — Verificación Biométrica e Identidad (KYC)
- **Denominación del banco de datos:** `Verificación Biométrica e Identidad (KYC)`
- **Finalidad:** Verificación fehaciente de identidad para apertura de funciones financieras y recuperación segura de credenciales (PIN), validación documental de DNI/CE y prueba de vida facial antifraude.
- **Categorías de titulares:** Titulares de cuentas Kuota sujetos a validación KYC.
- **Tipos de datos personales tratados:**
  - *Datos sensibles / biométricos:* Fotografía facial (selfie), parámetros de prueba de vida (*liveness*) e imagen anverso/reverso de DNI o Carné de Extranjería.
- **Medidas reforzadas (D.S. N.° 016-2024-JUS):** Consentimiento expreso y escrito/digital, transmisión TLS 1.3, acceso restringido por rol, webhooks firmados HMAC y prohibición absoluta de uso comercial o entrenamiento de modelos.
- **Plazo de conservación:** Vigencia de la relación contractual + 5 años bloqueados exclusivamente para defensa legal y auditoría antifraude.

### Banco 4 · `BD-KUOTA-04` — Libro de Reclamaciones y Solicitudes ARCO
- **Denominación del banco de datos:** `Libro de Reclamaciones y Solicitudes ARCO`
- **Finalidad:** Recepción, tramitación, respuesta y archivo de Hojas de Reclamación (reclamos y quejas en máximo 15 días hábiles conforme a la Ley N.° 29571 y Ley N.° 31435) y solicitudes de derechos de Acceso, Rectificación, Cancelación, Oposición y Portabilidad (Ley N.° 29733).
- **Categorías de titulares:** Consumidores, usuarios y titulares de datos personales.
- **Tipos de datos personales tratados:** Nombre completo o razón social, DNI/RUC/CE, teléfono, correo electrónico, domicilio opcional, monto reclamado, descripción del hecho y pedido del consumidor.
- **Plazo de conservación:** Mínimo dos (2) años desde la fecha de atención conforme al Reglamento del Libro de Reclamaciones, hasta cinco (5) años para constancia regulatoria ante INDECOPI / ANPDP.

### Banco 5 · `BD-KUOTA-05` — Prospectos Comerciales y Aliados
- **Denominación del banco de datos:** `Prospectos Comerciales y Aliados`
- **Finalidad:** Atención de solicitudes de información e incorporación comercial captadas en `kuota.pro` y `/agentic`, así como envío de novedades comerciales únicamente a titulares que marcaron la casilla opcional independiente de publicidad (*opt-in*).
- **Categorías de titulares:** Emprendedores, representantes de comercios y prospectos B2B.
- **Tipos de datos personales tratados:** Nombre de contacto, nombre comercial, rubro, ciudad, teléfono WhatsApp y correo electrónico.
- **Plazo de conservación:** Hasta la revocación del consentimiento o máximo 24 meses desde el último contacto.

---

## 3. Ficha Exacta para el Formulario de Comunicación de Flujo Transfronterizo (ANPDP)

| # | Razón social del destinatario | País de destino | Nivel / Rol | Bancos vinculados | Finalidad específica del encargo | Garantías contractuales y técnicas |
|---|---|---|---|---|---|---|
| 1 | **Vercel Inc.** (`440 N Barranca Ave #4133, Covina, CA 91723`) | Estados Unidos | Encargado de tratamiento | `BD-01`, `BD-02`, `BD-04`, `BD-05` | Alojamiento web, ejecución serverless de la API y distribución TLS 1.3 | DPA vigente, SOC 2 Type II, ISO 27001 |
| 2 | **Supabase Inc. / Amazon Web Services, Inc.** | Estados Unidos (`us-east-1`) | Encargado de tratamiento | `BD-01` a `BD-05` | Base de datos relacional PostgreSQL y copias de respaldo cifradas | Cifrado AES-256 en reposo, TLS 1.3, SOC 2 Type II |
| 3 | **Google LLC** (`1600 Amphitheatre Pkwy, Mountain View, CA`) | Estados Unidos | Encargado de tratamiento | `BD-01`, `BD-02` | Inferencia multimodal Rocki IA / Kuota Lens (sin entrenar modelos con PII) y Google Play Integrity | Cloud Data Processing Addendum, ISO 27001 / 27701 |
| 4 | **Meta Platforms, Inc.** (`1 Hacker Way, Menlo Park, CA`) | Estados Unidos | Encargado de tratamiento | `BD-01`, `BD-02`, `BD-05` | WhatsApp Business Cloud API para envío de códigos OTP y mensajería transaccional | Términos de Procesamiento de Datos Empresariales de Meta, TLS |
| 5 | **Didit Identity** | Unión Europea / Estados Unidos | Encargado de tratamiento | `BD-03` | Verificación documental de identidad y prueba de vida biométrica KYC | Cumplimiento RGPD (UE), cifrado extremo a extremo, HMAC |
| 6 | **Resend, Inc.** (`2261 Market St #5039, San Francisco, CA`) | Estados Unidos | Encargado de tratamiento | `BD-01`, `BD-02`, `BD-04` | Envío de correos transaccionales, copias de Hojas de Reclamación y alertas de seguridad | DPA empresarial, DKIM/SPF/TLS obligatorio |
| 7 | **Functional Software, Inc. (Sentry)** (`45 Fremont St, San Francisco, CA`) | Estados Unidos | Encargado de tratamiento | `BD-01`, `BD-02` | Monitoreo de errores técnicos de aplicación con filtrado previo y redacción automática de PII | DPA empresarial, SOC 2 Type II, scrubbing de PII en origen |

*(Encargados nacionales en Perú declarados en la Política de Privacidad: **360 Pay Perú** para órdenes de pago y liquidación sin custodia, y **Decolecta Perú** para consulta documental RENIEC/SUNAT).*
