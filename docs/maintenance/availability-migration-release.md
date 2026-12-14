# MOTIL — revisión protegida de migraciones

La migración de disponibilidad iniciada en #410 sigue siendo un candidato en supabase/review; esta revisión requiere nueva certificación antes de aplicarse. Este circuito no modifica datos, esquemas ni permisos productivos.

## Flujo

1. PR: revisión del blob fijo y pruebas de denegación; sin credenciales productivas.
2. Despacho manual preflight desde main: requiere aprobación independiente registrada, SHA exacto, restricción de rama y autorización administrativa separada del responsable de base de datos. Comprueba metadatos estructurales y permisos; no sustituye el inventario de todos los escritores, el análisis de roles reales ni los advisors.
3. Aplicación: el administrador autorizado crea/revisa la migración versionada mediante el mecanismo oficial de Supabase, verifica el historial y aplica únicamente esa versión. Esta acción NO se ejecuta con este workflow. Si el SQL cambia, revisar nuevo blob, pruebas y manifiesto.
4. Despacho manual postcheck: exige versión de 14 dígitos, archivo versionado idéntico al candidato y nueva aprobación para el SHA vigente. Comprueba historial, cuerpo de RPC, SECURITY INVOKER, ACL y RLS. PASS_METADATA_ONLY no autoriza por sí solo la activación.
5. Habilitación en Vercel solamente después de preflight, versión aplicada, postcheck, revisión de escritores, roles, advisors y QA autenticado.

## Configuración administrativa pendiente

En Settings > Environments, configurar motil-production-migrations con revisores individuales autorizados, impedir autoaprobación y bypass de administradores, y permitir únicamente main. Si el plan no soporta required reviewers, no configurar credenciales ni ejecutar etapas live.

La cuenta de Supabase actualmente denegada NO se sustituye por llaves de aplicación ni credenciales de Vercel. Una conexión de auditoría estrictamente de lectura debe ser independientemente autorizada por el administrador de la base antes de configurar MOTIL_MIGRATION_READONLY_DATABASE_URL como secreto exclusivo del entorno protegido. El host directo del proyecto canónico, TLS verify-full y un rol limitado son requisitos. No se recuperan valores de otros sistemas. Si el acceso, TLS o red falla, detenerse.

Configurar MOTIL_MIGRATION_AUTHORIZED_SHA como variable del entorno solamente para el SHA revisado y autorizado. El revisor independiente debe registrar exactamente el comentario:

MOTIL ttlptyheuqeotadtcbaw <preflight-o-postcheck> <sha-completo> 531a939a1616711f1d1b6e92b43f88e48f9c0523

El workflow verifica el registro de revisión de GitHub y no acepta reintentos del mismo run. No imprimir secretos ni resultados de datos. El entorno debe ser validado por el administrador; el repositorio no certifica por sí mismo que el entorno o sus secretos existan.

La aplicación automática de DDL queda fuera de este PR hasta que se confirme oficialmente la autorización y se genere una migración versionada revisada. No usar db push indiscriminado para resolver diferencias de historial.

La decisión conserva el nombre reportado y una copia de faena, fecha, archivo, hoja, fila y URL original en la misma transacción. El historial lee esta copia, aun si cambian el reporte o su clasificación. El SQL sigue sin aplicarse.
