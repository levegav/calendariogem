# Calendario GEM

Calendario empresarial multifuncional. Cada colaborador tiene su cuenta y su calendario. Puede crear recordatorios y eventos, etiquetar a otros colaboradores y recibir notificaciones de lo que le involucra.

- **Frontend:** React 19 + TypeScript + Vite (SPA), alojado en Cloudflare Pages.
- **Backend:** Supabase (Postgres con RLS, Auth, Realtime, Edge Functions).
- **Idioma / zona horaria:** español, `America/Costa_Rica`, la semana empieza el lunes.

**App publicada:** https://calendariogem.pages.dev · **Código:** https://github.com/levegav/calendariogem (privado)

El avance por fases está en [PROJECT_STATUS.md](PROJECT_STATUS.md).

El logo de GEM Consulting está en `public/brand/`. Hay una versión normal y otra con letras claras para el modo oscuro, y se usa en la pantalla de ingreso y al pie del menú. Para cambiarlo, reemplaza esos dos PNG con los mismos nombres.

**Estilo visual ("Bento", fase 9):** los colores, las esquinas, las sombras y el degradado del logo se definen como variables al inicio de `src/styles/global.css` (modo claro en `:root`, modo oscuro en `:root[data-theme='dark']`). Los colores del menú lateral son las variables `--sidebar-*`. El degradado del día de hoy y del botón principal es `--hot`. La forma de los mosaicos, el menú flotante y las fichas está en los bloques "Estilo Bento" al final de `global.css`, `src/app/AppLayout.module.css` y `src/features/calendar/calendar.module.css`. La fuente (Manrope) viene del paquete `@fontsource-variable/manrope` y se importa en `src/main.tsx`.

## Requisitos

- Node.js 24 (ver `.node-version`).
- Docker Desktop, para la base de datos local y las pruebas de base de datos.

## Configuración local

```powershell
npm install
copy .env.example .env.local   # y complete los valores
npm run dev                    # http://localhost:5173
```

| Variable | Valor |
|---|---|
| `VITE_SUPABASE_URL` | `https://kpufmrodkwkvaljxhewj.supabase.co` |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Clave **pública** (`sb_publishable_...`) |

Todo lo que empieza con `VITE_` termina en el navegador. **Nunca** coloque la clave secreta (`sb_secret_...`) ni la `service_role` en estas variables. La app se niega a iniciar si detecta una.

## Scripts

| Comando | Qué hace |
|---|---|
| `npm run dev` | Servidor de desarrollo |
| `npm run check` | Lint + tipos + pruebas + build (**obligatorio antes de cada push**) |
| `npm run test` | Pruebas unitarias |
| `npm run test:db` | Pruebas de la base de datos local (pgTAP) |
| `npm run test:integration` | Pruebas contra el Supabase local |
| `npm run remoto -- <args>` | CLI de Supabase contra el proyecto real (ver abajo) |

## Supabase local

```powershell
npx supabase start     # API en http://127.0.0.1:56421, Studio en http://127.0.0.1:56423
npx supabase stop
```

Los puertos son `5642x`, distintos de los de `nacente` (`5532x`), para poder correr los dos proyectos a la vez.

## Notificaciones y avisos previos

- Las **notificaciones** (etiquetado, quitado, salida, modificación) las crean triggers de la base de datos en la tabla `notifications`. La app las recibe por **Supabase Realtime**: la tabla está en la publicación `supabase_realtime`, y RLS hace que cada usuario reciba solo las suyas.
- Los **avisos previos** de cada participante están en `reminder_alerts`. Los dispara en el servidor la tarea de **pg_cron** `avisos-previos`, cada 30 segundos, con la función `private.fire_due_alerts()`. Por eso llegan aunque la app esté cerrada: al entrar aparecen en la campana como "Perdido".
- **Conservar / Eliminar:** al eliminar un recordatorio con etiquetados, o al desactivar a su creador, se crea una fila por etiquetado en `reminder_decisions` (también publicada en Realtime). Cada persona la resuelve con `resolve_reminder_decision`.
- Si la conexión en tiempo real se corta, la app vuelve a consultar al reconectar, al volver a la pestaña y cada 2 minutos.
- **Sonido:** un timbre corto al llegar una notificación (se silencia desde la campana). Al entrar, si llegaron notificaciones mientras la persona no estaba, suena una sola vez; cada navegador anota lo último que ya anunció para no repetir.
- Para revisar la tarea en el proyecto real: Supabase > Integrations > Cron (o la tabla `cron.job_run_details`).

## Cuánto se muestra hacia atrás

El calendario muestra como máximo **un año hacia atrás**, contado desde hoy (ventana móvil). Lo anterior **sigue guardado**, solo no se muestra: no se puede navegar antes de esa fecha (la flecha "atrás" se apaga) y la búsqueda no lo incluye. Hacia adelante no hay límite. Se cambia con `HISTORY_YEARS` en `src/features/calendar/layout.ts`. Las reuniones de Outlook tienen su propia ventana (31 días atrás y 92 adelante, en el script de la VM).

## Reuniones de Outlook (Fase 12)

Las reuniones del calendario de Outlook de cada persona se ven en el Calendario GEM, **en un solo sentido** (de Outlook hacia la app) y **de solo lectura**.

**Cómo funciona**
- El admin pone el **correo de Outlook** de cada usuario en **Usuarios** (al crearlo o al editarlo). Sin correo, ese usuario no se sincroniza.
- La lectura la hace un **script de PowerShell dentro de la empresa** (`agente/sincronizar-calendario.ps1`), en la VM de Exchange, como tarea programada **cada minuto**. Corre con la cuenta de servicio `svccalendario` (permiso de **Revisor** sobre la carpeta Calendario de cada persona) y se conecta a EWS por la red interna con la sesión de Windows de la tarea: **no guarda contraseñas**.
- El script envía las reuniones a la Edge Function `outlook-agent` por HTTPS (solo conexiones de salida; el firewall de Exchange no se abre). Se autentica con el token `OUTLOOK_AGENT_TOKEN`, que solo permite pedir la lista de usuarios a sincronizar y guardar sus reuniones.
- En cada pasada pregunta a Exchange qué cambió (`SyncFolderItems`, liviano). Si cambió algo, vuelve a leer las reuniones de **un mes atrás a tres meses adelante** (`FindItem` con `CalendarView` y luego `GetItem`) y las reemplaza. Además hace una lectura completa al día.
- **Sin recargar la página:** `outlook_links` está en Realtime. Cuando el script guarda cambios de una persona, el calendario abierto que la muestra se recarga solo (en menos de un minuto desde el cambio en Outlook). La fila solo se toca cuando hay algo nuevo, no en cada pasada.
- Se guardan en `outlook_events` (cada repetición por separado), identificadas por `event_key` = UID de Exchange + fecha original de la repetición (no cambia al mover una serie; con el script 1.0 es el `item_id`). Cada persona ve las suyas y el admin, las de los calendarios que elige. Se **omiten las reuniones privadas** y no aparecen en el calendario general.
- **Avisos previos (Fase 13):** se copian del recordatorio de cada reunión en Outlook (`reminder_minutes` → `outlook_alerts`) y los dispara la tarea de pg_cron `avisos-outlook` cada 30 s, como los de los recordatorios. Si la persona los cambia en "Mis avisos" (`set_outlook_alerts`), quedan los suyos (`outlook_alert_overrides`) y Outlook ya no los pisa.
- **Notificaciones (Fase 13):** "Nueva reunión de Outlook" y "Cambió la reunión de Outlook" (fecha y hora, asunto o lugar), solo de reuniones que organizó otra persona, que todavía no pasan y no en la primera lectura de alguien.
- **Reunión cancelada o borrada (Fase 13):** si era de otra persona y todavía no pasa, sale la ventana Conservar / Eliminar (motivo `outlook_cancelada`); Conservar la deja como recordatorio propio (categoría Reunión, con el organizador en la descripción y el enlace en la nota). Una reunión que falta y empezaba después de la ventana leída no se da por borrada.
- En el calendario se ven con fondo azul y borde punteado, con la marca "Outlook". El detalle muestra organizador, asistentes, respuesta y el botón **Unirse a la reunión** (Teams, Zoom o Meet, si la invitación trae el enlace).
- En **Usuarios** se ve si el programa de la oficina está conectado y el estado de cada persona: sincronizado, pendiente, **sin permiso en Exchange**, buzón no encontrado o error. **Sincronizar Outlook** pide releer todo en la próxima pasada.
- Para sumar a alguien: (1) TI le da a la cuenta de servicio permiso de Revisor sobre su calendario; (2) se pone su correo de Outlook en Usuarios.
- **FLOCK (Fase 16, script 1.2; Slips desde la 1.3):** el mismo script escribe en Outlook los bloques del plan y el trabajo registrado de quien encendió **Escribir el plan en Outlook** en Horario. Para esa persona, TI sube el permiso de `svccalendario` de Revisor a **Editor** sobre su calendario. Ver la sección de FLOCK.

**Por qué corre en la oficina:** la primera versión leía Exchange desde Supabase (Estados Unidos), pero el firewall de Exchange no acepta esas conexiones. Correrlo adentro evita abrir el firewall y deja la contraseña de la cuenta de servicio solo en el Programador de tareas de la VM.

**Instalación (TI, una sola vez):** guía "Programa de Outlook para el Calendario GEM" (artifact). En resumen: copiar `sincronizar-calendario.ps1` y `configuracion.json` a `C:\CalendarioGEM`, dar a `svccalendario` el derecho "Iniciar sesión como proceso por lotes" en esa VM, agregar `neptune.gemconsulting.inc` a `BackConnectionHostNames` (sin eso, el *loopback check* de Windows rechaza con 401 la autenticación del servidor contra sí mismo) y crear la tarea programada que corre cada minuto como `svccalendario`.
- `agente/configuracion.json` lleva el token y **no se sube a Git** (hay una plantilla: `configuracion.ejemplo.json`). Se entrega a TI en persona o por una carpeta interna, nunca por correo.
- Pruebas del script (sin Exchange ni Supabase, simulados): `npm run test:agente` (Windows PowerShell 5.1, como en el servidor).
- **Actualizar el script:** reemplazar `C:\CalendarioGEM\sincronizar-calendario.ps1` en la VM por la versión nueva (la tarea programada no cambia). La versión que corre se ve en `private.outlook_agent.version`.
- Registro: `C:\CalendarioGEM\registro.log` en la VM (se rota a los 2 MB).

**Si algo falla**
- Usuarios dice "El programa de la oficina no se conecta desde…": revisar la tarea programada en la VM (`Get-ScheduledTaskInfo 'Calendario GEM - Outlook'`) y el registro.
- "Sin permiso en Exchange": falta el permiso de Revisor de esa persona.
- Las citas de FLOCK no aparecen en Outlook: en el registro de la VM sale "FLOCK …: falta el permiso de Editor de svccalendario sobre este calendario", o la VM todavía tiene el script 1.1 (ver `private.outlook_agent.version`).
- "Exchange no aceptó la cuenta de la tarea": falta `neptune.gemconsulting.inc` en `BackConnectionHostNames` (loopback check), la tarea no está corriendo como `svccalendario`, o cambió su contraseña (actualizarla en la tarea programada).

## FLOCK: tareas de Jira, plan del día y trabajo registrado (Fases 14 a 19)

Módulo para priorizar el trabajo con las tareas de **Jira Cloud**. En Jira solo **registra el trabajo** (registro de tiempo) y **cierra una tarea si la persona lo confirma**; en Outlook escribe el plan y el trabajo registrado, si la persona lo activa.

- El admin marca **FLOCK** al editar un usuario en **Usuarios**. Solo esas personas ven el menú **Tareas**.
- Cada persona conecta **su propia cuenta**: sitio (`empresa.atlassian.net`), correo de Atlassian y un **API token** creado en https://id.atlassian.com/manage-profile/security/api-tokens ("Crear token de API", el normal, sin alcances). No hace falta ser admin de Jira. El token vence como máximo en un año. Cuando vence, la app lo avisa y se pega uno nuevo en "Conexión con Jira".
- El token se guarda cifrado en Supabase Vault y nadie puede volver a leerlo desde la app, ni el admin. Solo lo usa la Edge Function `flock-jira`.
- Las tareas se consultan **en vivo** (asignadas a la persona y no terminadas, hasta 300) y **no se guardan**. Solo queda el estado de la conexión.
- **En el calendario:** las tareas con fecha de vencimiento se ven ese día como "todo el día" (en violeta con borde de puntos redondos, para no confundirlas con Outlook; etiqueta "Jira"), solo en el calendario propio de quien tiene FLOCK. Se consultan una vez al abrir el calendario y tienen su filtro "Tarea de Jira".
- **Plan del día (Fase 15, simulación):** en **Tareas → Plan del día**, FLOCK arma cada día laboral bloques de trabajo según el puntaje de las tareas (vencimiento, prioridad, en curso, olvidadas; el desglose se ve al pasar el mouse por la clave), el **Horario** de la persona (por defecto lunes a viernes de 8:00 a 17:00 con almuerzo), sus reuniones de Outlook y sus recordatorios del Calendario GEM con hora de fin (los que creó o en los que está etiquetada), dejando una **reserva** (50 % del tiempo libre). El plan se arma la primera vez que se abre la app en el día y queda congelado; **Recalcular** respeta el bloque en curso y la próxima hora. Los bloques se marcan como cumplidos (el título se tacha) o no cumplidos (quedan inactivos en gris, con un botón "Sí se cumplió", que luego en Tareas ofrece No cumplido para regresarlo a gris si fue un error y en el calendario Recalcular, y una etiqueta con el número de vez, por ejemplo "No cumplido · 2.ª vez"; al recalcular, la tarea vuelve a competir por un espacio), y se ven en el calendario (Día y Semana) en violeta con rayas y la etiqueta "Plan". Del plan se guardan la clave y el título de la tarea, la hora, los minutos, el puntaje y el resultado; nunca descripciones (la empresa autorizó guardar datos; no se usa IA). Los planes de más de un año se borran solos.
- **Lo que no cabe hoy pasa a otro día (Fase 16):** al **Recalcular**, las tareas del plan que ya no caben hoy (por ejemplo, un bloque no cumplido al final del día) pasan al **próximo día laboral con espacio** (hasta 5), en el primer espacio libre de ese día. Sale un aviso con el día y la hora ("LIT-88 · … no cabía hoy: quedó para el martes 8 de diciembre a las 8:00 a. m."). Ese día queda "incompleto": el bloque que pasó se respeta y el resto del plan se arma la primera vez que se abre la app ese día (si la tarea ya se cerró en Jira, se quita).
- **Escribir el plan en Outlook (Fase 16):** en **Horario → Escribir el plan en Outlook** (apagado por defecto). Encendido, el agente de la VM (script 1.2, el mismo de la sincronización) crea en el calendario de Outlook de la persona una cita por bloque: "FLOCK · LIT-88 · Revisar contrato", como **Tentativo**, sin alarma, sin invitar a nadie y con el enlace a Jira en el texto. Tarda hasta un minuto. Los bloques planeados y cumplidos están en Outlook; los "no cumplido" se borran; Recalcular mueve, crea o borra. Lo que pasó a otros días también se escribe (hasta 14 días adelante).
  - El agente **solo toca citas con la marca interna de FLOCK** (propiedad `FlockBlockId` = id del bloque), nunca las reuniones normales, y no las lee como reuniones (no se duplican en el calendario ni restan tiempo dos veces). Tope: 40 cambios por pasada.
  - Si la persona borra una cita de FLOCK en Outlook, no se vuelve a crear (`outlook_removed`). Si la mueve, el agente la regresa a la hora del plan.
  - Al apagar el interruptor o quitar FLOCK, el agente borra sus citas de FLOCK de hoy en adelante (las de días pasados se quedan como historial).
  - El título de los bloques sigue al de Jira: cada vez que la app trae las tareas, `flock_fill_titles` pone el título actual en los bloques de hoy en adelante (los que faltan y los que cambiaron) y el agente renombra su cita en Outlook. La función responde con `charset=utf-8`: sin eso, Windows PowerShell 5.1 rompe el "·", las tildes y la ñ.
  - Requiere que TI dé a `svccalendario` permiso de **Editor** sobre ese calendario. La función `outlook-agent` entrega la lista en `targets.flock` (`flock_outlook_targets`) y recibe el resultado con la acción `flock` (`flock_outlook_save`).
- **Trabajo registrado (Fase 17, Slips):** al marcar un bloque **Cumplido** (o "Sí se cumplió") se registra el trabajo con su hora y sus minutos; si deja de estar cumplido, se borra. Se ajusta (día, hora, minutos, nota) o se borra con **Ajustar**, y se registra trabajo a mano en **Tareas → Trabajo registrado** (por semana, con totales). El Slip se escribe solo en la app y se copia:
  - a **Jira** como registro de tiempo de la tarea, con la nota como comentario del registro ("Trabajo registrado desde FLOCK" si no tiene). Si tiene nota, además se publica como **comentario de la tarea** (pestaña "Comments"; Jira avisa a quienes la siguen), que se edita o se borra junto con la nota o el Slip. Lo ve quien tenga acceso a la tarea. Si Jira no lo acepta (por ejemplo, el proyecto no tiene activado el registro de trabajo), queda guardado con el aviso y el botón **Reintentar**;
  - a **Outlook**, si está encendido "Escribir el plan en Outlook", como cita pasada "Slip · clave · título" en **Libre** (script 1.3, marca `FlockSlipId`), de los últimos 30 días.
  - Se puede registrar trabajo de hoy o de los últimos 60 días, de 5 a 720 minutos. Los de más de un año se borran solos.
- **Cerrar en Jira (Fase 17):** bajo un bloque cumplido sale "¿La tarea quedó terminada?" con **Cerrar en Jira**; pide confirmación y pasa la tarea a un estado terminado. Si el flujo de Jira pide datos para cerrarla o no tiene un paso directo, avisa que se cierre en Jira.
- **Avisos diarios (Fase 18):** en **Horario → Avisos diarios en la campana**, cada persona elige la hora del aviso **al empezar el día** (9:00 por defecto) y **al cerrar el día** (18:00), o los apaga. Llegan a la campana solo en sus días de trabajo, aunque no haya nada pendiente, y abren **Tareas → Plan del día**. Solo llevan números (bloques, tiempo, cumplidos, sin marcar). Los manda pg_cron (`flock-avisos-diarios`, cada minuto, `private.fire_flock_daily_notices`): uno por día y momento, y si no salió en los 10 minutos siguientes a su hora no se manda tarde.
- **Plan automático (Fase 19):** el plan del día se arma solo **15 minutos antes de la hora de entrada** de cada persona (según su Horario), aunque no abra la app, y cubre el día completo desde la entrada. Si tiene Outlook activado, los bloques llegan a su calendario uno o dos minutos después.
  - pg_cron (`flock-plan-automatico`, cada minuto) revisa con `private.flock_auto_plan_pending` quién lo necesita: activo, con FLOCK y Jira conectado, día de trabajo, desde 15 minutos antes de la entrada hasta la salida y sin plan completo. Si hay alguien, llama por pg_net a la Edge Function `flock-plan` con la dirección y el token guardados en Vault (`flock_plan_url`, `flock_plan_token`). Si faltan, no se llama y el plan se arma al abrir la app, como antes.
  - `flock-plan` toma a esas personas (`flock_auto_plan_claim`, cuenta el intento), trae sus tareas de Jira con el token guardado, lee su horario, sus reuniones y sus recordatorios (`flock_auto_plan_context`) y guarda el plan (`flock_auto_save_plan`). Calcula con **las mismas reglas que la app**: el código está en `supabase/functions/_shared/planner.ts` y `dates.ts`, y la app lo reexporta.
  - Si la app se abre antes y ya armó el plan, el servidor no hace nada. Si Jira falla, reintenta cada 5 minutos, hasta 4 veces; después la campana avisa una vez ("No se pudo armar su plan de hoy…") y el plan se arma al abrir la app. Los intentos están en `private.flock_auto_plan` (se borran a los 30 días).
  - **Configurar (una vez):** `npx supabase secrets set FLOCK_PLAN_TOKEN=<token largo al azar>`; `npx supabase functions deploy flock-plan`; y en el SQL Editor: `select vault.create_secret('https://<proyecto>.supabase.co/functions/v1/flock-plan', 'flock_plan_url');` y `select vault.create_secret('<el mismo token>', 'flock_plan_token');`.
  - Revisar: Integrations > Cron (tarea `flock-plan-automatico`), la tabla `net._http_response` (respuestas de la función, con `outcomes`) y los registros de la función.
- Si la empresa restringe por IP el acceso a Atlassian, la consulta desde Supabase falla con "sin permiso". La alternativa sería leer Jira desde el agente de la VM.
- Desplegar las funciones: `npx supabase functions deploy flock-jira` y `npx supabase functions deploy flock-plan` (las dos con `verify_jwt = false` en `config.toml`: la primera valida la sesión adentro y la segunda, su token). Las fases 16 y 17 también cambiaron `outlook-agent`. `flock-jira` y `flock-plan` comparten `flock-jira/jira.ts`: si cambia, se despliegan las dos.

## Instalar la app (teléfono o computadora)

La app es una PWA: se puede instalar y abre en su propia ventana, con su ícono.
- **Android (Chrome o Edge):** menú ⋮ > **Instalar aplicación** (o "Agregar a pantalla principal").
- **iPhone (Safari):** botón Compartir > **Agregar a inicio**.
- **Computadora (Chrome o Edge):** ícono de instalar en la barra de direcciones.

No usa service worker: cada vez que se abre carga la última versión publicada. Los avisos y notificaciones llegan mientras la app está abierta (aunque esté en segundo plano). Si estaba cerrada, aparecen en la campana como "Perdido".

Archivos: `public/manifest.webmanifest` y `public/icons/`. Los PNG se generaron a partir de `public/favicon.svg`.

## Seguridad

- **RLS en todas las tablas.** `anon` no tiene permisos sobre ninguna tabla ni función.
- **Funciones SECURITY DEFINER:** todas tienen `search_path` fijo. Las de `public` que puede llamar un usuario con sesión validan por dentro quién llama. Son `admin_*`, `complete_password_change`, `set_my_theme` y `resolve_reminder_decision`. El asesor de Supabase las marca como aviso, pero es intencional, y las pruebas pgTAP lo cubren.
- El esquema `private` no está expuesto en la API.
- **Pendiente opcional:** la protección contra contraseñas filtradas (HaveIBeenPwned) es de los planes de pago de Supabase.

## Supabase remoto (proyecto real)

El proyecto vive en **otra cuenta de Supabase**, distinta de la de oficina y nacente. Para no cambiar la sesión global de la CLI, los comandos remotos usan un token propio:

1. En Supabase (cuenta de calendariogem), vaya a **Account → Access Tokens → Generate new token**.
2. Cree el archivo `.env.supabase` en esta carpeta. Ya está en `.gitignore` y **nunca** se sube a Git:
   ```
   SUPABASE_ACCESS_TOKEN=sbp_...
   SUPABASE_DB_PASSWORD=la_contraseña_de_la_base_de_datos
   ```
3. Use estos comandos:
   ```powershell
   npm run remoto -- link --project-ref kpufmrodkwkvaljxhewj   # una sola vez
   npm run remoto -- db push --linked --dry-run
   npm run remoto -- db push --linked --yes
   ```

**Red de la oficina:** bloquea los puertos 5432/6543 de Postgres. Antes de `db push`, compruebe la conexión con `Test-NetConnection db.kpufmrodkwkvaljxhewj.supabase.co -Port 5432`. Si falla, use el hotspot del teléfono y desconecte el Ethernet.

## Usuarios

- Se inicia sesión con **usuario y contraseña**. Internamente cada usuario es `usuario@calendariogem.local`, un correo ficticio que nunca recibe mensajes.
- El administrador crea usuarios desde **Usuarios > Nuevo usuario**, con una contraseña temporal y un color identificador. El usuario debe cambiar la contraseña en su primer ingreso.
- **Color identificador:** el admin lo elige con el selector visual, el código HEX o los valores R/G/B. Hay colores sugeridos y no hay límite. No se puede repetir el color de otro usuario, y la app advierte si es muy parecido.
- En **Editar**, el admin puede cambiar el **usuario** con el que alguien inicia sesión (la contraseña no cambia). Se hace con la acción `set_username` de la Edge Function `admin-users`, que cambia el perfil y el correo interno de Auth.
- Si alguien olvida su contraseña, el admin usa **Restablecer contraseña** y le entrega la nueva contraseña temporal.
- Desactivar un usuario bloquea su acceso de inmediato y conserva toda su información.
- El admin no puede cambiar su propio rol ni desactivarse, así que siempre queda al menos un administrador.
- **Calendario general:** al crear o editar un usuario, la casilla "Acceso al calendario general" deja a esa persona ver, junto con lo suyo, todo lo publicado en el general y publicar en él ("Publicar en: Mi calendario | Calendario general" al guardar). Solo quien creó un recordatorio lo modifica o elimina. Los demás con acceso reciben una notificación cuando se publica, modifica, quita o elimina algo. Los recordatorios del general llevan un color fijo arcoíris y la marca "General". Quien no tiene acceso no los ve. En el general no se etiqueta a personas ni se usan las categorías marcadas "Solo para calendarios personales" (como "Personal"). Si se elimina un recordatorio del general que todavía no pasó, los demás con acceso pueden conservar una copia en su calendario personal.

Edge Function `supabase/functions/admin-users`: crea usuarios, los activa o desactiva y restablece contraseñas. Es la única pieza que usa la clave secreta, que Supabase inyecta en el servidor, así que no hay que configurarla. Para desplegarla: `npm run remoto -- functions deploy admin-users --use-api`.

### Crear el primer administrador (una sola vez)

1. En el panel de Supabase, vaya a **Authentication > Users > Add user > Create new user**.
   - Email: `SU_USUARIO@calendariogem.local`, por ejemplo `luis@calendariogem.local`, en minúsculas y sin espacios ni tildes.
   - Password: una contraseña segura, de mínimo 8 caracteres con letras y números.
   - Marque **Auto Confirm User**.
2. En el panel de Supabase, abra **SQL Editor** y ejecute esto, reemplazando el usuario y el nombre:
   ```sql
   update public.profiles
      set role = 'admin', active = true, full_name = 'Nombre Completo', must_change_password = false
    where username = 'luis';
   ```
3. Inicie sesión en la app con el usuario (`luis`) y esa contraseña.

## Despliegue

### Cloudflare Pages (frontend)

Conectado al repositorio de GitHub: **cada `git push` a `main` publica la app automáticamente** (unos 2-3 minutos). Si un build falla, la versión anterior sigue en línea.

| Ajuste | Valor |
|---|---|
| Proyecto / dirección | `calendariogem` → https://calendariogem.pages.dev |
| Production branch | `main` |
| Build command | `npm run build` |
| Build output directory | `dist` |
| Variables | `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `NODE_VERSION=24` |

- Cabeceras de seguridad en `public/_headers`. La CSP solo permite conectar con el proyecto de Supabase de la app, por `https://` y `wss://`.
- Para volver a una versión anterior: Cloudflare > Workers & Pages > `calendariogem` > Deployments > **Rollback**.

### Supabase (ajustes del panel)

- **Authentication > Sign In / Providers > Email:** proveedor activado, **Allow new users to sign up** desactivado, **Confirm email** desactivado.
- **Authentication > URL Configuration:** Site URL `https://calendariogem.pages.dev`, Redirect URLs `https://calendariogem.pages.dev/**` y `http://localhost:5173/**`.
