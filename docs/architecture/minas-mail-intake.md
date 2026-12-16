# Minas: ingreso de estadísticas recibidas por correo

Reutiliza el cron /api/cron/patagua-reconcile (08:00 y 20:00 Chile), el manifiesto motil_email_source_manifest, bucket privado document-intake y el importador autenticado de extracción. No añade cron, tablas, dependencias ni pantallas. El job conserva originales de Minas por organización y hash, valida remitente, versión, formato y corte, y prepara estadísticas para la revisión existente. Un mismo documento canónico no se reimporta. El stock se conserva y queda en revisión hasta contar con un normalizador semanal compatible con el motor de conciliación. No aprueba planes, recepción física ni cierres.

## Activación
Solo en Vercel producción, requiere autorización OAuth **gmail.readonly** del buzón explícitamente asignado a MOTIL y una organización válida. Los nombres de configuración son MOTIL_GMAIL_READONLY_CLIENT_ID, MOTIL_GMAIL_READONLY_CLIENT_SECRET, MOTIL_GMAIL_READONLY_REFRESH_TOKEN, MOTIL_GMAIL_MAILBOX, MOTIL_GMAIL_ORGANIZATION_ID. No copiar credenciales de conectores ni otros proyectos; no activar desde preview. El código verifica scope de token y perfil del buzón. Si el proveedor no devuelve el scope, el job queda retenido. No se modifican mensajes ni se envían correos.

Consulta acotada a 30 días y hasta 3 páginas por corrida. Reporta límites, errores y excepciones; no equivale a cobertura histórica total. Se procesa cada adjunto por identidad de mensaje/parte y contenido, se registra el original y se mantiene separado de la materialización. La acción de importar vuelve a comprobar bytes y corte, y conserva la identidad de quien tiene ED; versiones competidoras quedan bloqueadas. No sustituye las decisiones de Fernando/Javiera.

## Prueba operativa pendiente
Validar con una conexión dedicada autorizada, un nuevo original real y la sesión de Javiera; verificar manifiesto, almacenamiento, vista previa, confirmación, fuente canónica y ausencia de duplicados. Antes de promover cierres diarios de stock, implementar y probar su normalización de semanas, fechas futuras, fórmulas cacheadas y ajustes de apertura. No declarar ingesta activa desde código/CI.
