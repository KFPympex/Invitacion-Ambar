# Una noche bajo las estrellas — XV años de Ámbar Azul Muñoz Lira

Invitación digital interactiva: portada con sobre animado, cielo estrellado, cuenta regresiva,
confirmación de asistencia, sugerencias musicales, galería de fotos que se desbloquea el día del
evento y panel privado de administración.

**Stack:** Node.js 22 + Express 5 · base de datos libSQL/SQLite (archivo local en desarrollo, **Turso** en la nube
en producción) · HTML/CSS/JS sin framework (sin paso de compilación, carga muy ligera) · fotos locales o en
**Cloudinary**.

> **¿Quieres publicarla?** Sigue la guía paso a paso en [DESPLIEGUE.md](DESPLIEGUE.md) (Render + Turso + Cloudinary, gratis).

---

## 1. Puesta en marcha local

```powershell
npm install
copy .env.example .env   # escribe una ADMIN_PASSWORD para desarrollo
npm start
```

- Invitación: http://localhost:4000
- Panel: http://localhost:4000/admin/
- Pruebas automáticas: `npm test` (20 pruebas de API: RSVP, duplicados, fotos, fases por fecha, seguridad)

Si no defines `ADMIN_PASSWORD` en desarrollo, el servidor genera una contraseña temporal y la muestra en consola.

## 2. Primeros pasos en el panel (`/admin/`)

1. **Evento → Fecha del evento.** La fecha aún no está definida, así que la invitación muestra
   «Fecha por anunciar» y la galería permanece bloqueada hasta que la configures. La hora de la
   ceremonia (1:00 PM) ya está precargada. Todas las horas son de la Ciudad de México.
2. **Evento → Programa.** Agrega horarios conforme se confirmen; los vacíos se muestran como
   «Horario por definir». Revisa también la frase de bienvenida, los mensajes y las preguntas frecuentes.
3. **Evento → Acompañantes sin enlace personal.** Viene en **2** como valor inicial: ajústalo a lo que
   decida la familia.
4. **Invitados.** Crea una invitación por persona o familia con sus lugares asignados. Cada una genera un
   enlace único (`/?i=CÓDIGO`) que puedes copiar o mandar por WhatsApp; ese enlace limita los acompañantes
   y evita confirmaciones duplicadas.
5. **Resumen → Vista previa por fase.** Abre la invitación simulando «antes», «día del evento»,
   «en curso» y «después». Sólo funciona con la sesión de administrador iniciada.

## 3. Cómo cambia la invitación según la fecha

| Momento | Qué ven los invitados |
|---|---|
| Sin fecha | «La fecha se anunciará pronto», galería bloqueada |
| Antes del día | Cuenta regresiva (días, horas, minutos, segundos), RSVP abierto, galería bloqueada con su propia cuenta regresiva |
| Día del evento (00:00) | «¡Hoy es el gran día!», galería **desbloqueada** para subir fotos |
| Hora de la ceremonia | «¡La noche ha llegado!» con accesos rápidos a fotos, canciones, programa y recepción; RSVP cerrado |
| Después del cierre | Mensaje de agradecimiento, la galería de recuerdos se conserva |

El cierre es 12 horas después del inicio, a menos que pongas una fecha y hora de cierre en el panel.
La galería puede abrirse a las 00:00 del día del evento o a la hora de la ceremonia (lo eliges en el panel).
El navegador se sincroniza con la hora del servidor, así que un reloj mal puesto en el celular no afecta.

## 4. Fotografías

- Los invitados eligen fotos de su galería o las toman con la cámara (`capture`).
- Antes de subirlas, el navegador las **optimiza**: JPEG de 2048 px como máximo más una miniatura de 640 px.
  Esto también elimina metadatos como la ubicación GPS.
- El servidor vuelve a validar: la firma binaria (JPG/PNG/WebP), un límite de 10 MB, las dimensiones y que no
  esté repetida (hash SHA-256). También limpia el EXIF de los JPEG y limita la cantidad de envíos.
- Se pide **autorización explícita** antes de publicar. Toda foto queda **pendiente** hasta que la apruebas en
  Panel → Fotografías, donde también puedes aprobar, rechazar o eliminar varias a la vez.
- Cada dispositivo puede ver sus fotos pendientes y **eliminar las suyas** sin cuenta (usa un identificador
  anónimo guardado en el navegador).

### Almacenamiento en la nube (recomendado en producción)

Crea una cuenta gratuita en [Cloudinary](https://cloudinary.com) y configura:

```
STORAGE_DRIVER=cloudinary
CLOUDINARY_CLOUD_NAME=...
CLOUDINARY_API_KEY=...
CLOUDINARY_API_SECRET=...
```

Con `STORAGE_DRIVER=local` las fotos se guardan en `uploads/`, y el servidor necesita un disco persistente.

## 4b. Sugerencias de canciones

- Los invitados **buscan la canción** en el catálogo público de **Deezer** (gratis, sin claves) y la eligen de una
  lista con portada. Si no aparece, pueden escribirla a mano. No se reproduce audio.
- El servidor consulta a Deezer y guarda en memoria temporal las búsquedas durante 1 hora. Al guardar, usa los datos
  oficiales de la canción (no los que manda el navegador). Las peticiones repetidas suman votos.
- **Panel → Evento → Sugerencias de canciones:** abiertas desde ya hasta que termine la fiesta (recomendado, para
  que el DJ prepare la lista), solo el día del evento, o cerradas.
- En **Panel → Canciones** cada canción enlaza a Deezer, y el CSV incluye el enlace para el DJ.

## 4c. Secciones opcionales y vista previa al compartir

- **Panel → Evento → Secciones opcionales:** *Código de vestimenta*, *Regalos* (título, mensaje y opciones con dato
  copiable y enlace) y *Padrinos*. Cada una tiene su interruptor «Mostrar en la invitación»; apagadas o vacías no aparecen.
- **Vista previa en WhatsApp/Facebook:** imagen `public/assets/og.jpg` (1200×630) con metadatos que llena el servidor:
  dirección pública, fecha tomada del panel y, en enlaces personalizados, el nombre del invitado.
  Para regenerar la imagen: `npm run og` (usa Edge o Chrome y Python con Pillow; plantilla en `tools/og/og.html`)
  y sube `OG_IMAGE_VERSION` en `server/lib/page.js` para que WhatsApp tome la nueva.

## 5. Música

El botón de música nunca reproduce nada por sí solo. Por defecto genera en el navegador una melodía ambiental
original (sin licencias). Si la familia tiene un archivo propio con derechos de uso, colócalo en
`public/audio/` y escribe `/audio/nombre.mp3` en Panel → Evento → Música.

## 6. Despliegue

Guía completa en **[DESPLIEGUE.md](DESPLIEGUE.md)**. En resumen:

- **Render** (plan Free) ejecuta el servidor; el archivo `render.yaml` ya trae la configuración.
- **Turso** guarda la base de datos (`TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`). Render gratis no conserva archivos,
  por eso en producción la aplicación se niega a arrancar sin Turso (salvo `ALLOW_LOCAL_DB=true` en un servidor con disco).
- **Cloudinary** guarda las fotos (`STORAGE_DRIVER=cloudinary`).
- `PUBLIC_URL` debe ser la dirección pública final (código QR, calendario y enlaces personalizados).
- **Panel → Evento → Servidor:** encender (ahora o desde una fecha) la auto-visita cada ~10 min que evita que Render gratis se duerma; se apaga sola 7 días después de la fiesta. Viene apagada para ahorrar horas. `KEEP_ALIVE=false` la desactiva por completo.

## 7. Seguridad y privacidad

- El panel está protegido con contraseña. La sesión se guarda con hash en la base de datos, en una cookie
  `HttpOnly` + `SameSite=Strict` (`Secure` en producción), y el inicio de sesión tiene límite de intentos.
- Las escrituras desde otros orígenes se rechazan, y la política CSP no permite scripts externos ni en línea.
- Los formularios se validan en el navegador y en el servidor, y tienen una trampa anti-bots.
- La API pública nunca expone los nombres de los invitados de las canciones, las confirmaciones ni los
  identificadores de dispositivo.
- Los CSV exportados neutralizan fórmulas (protección contra inyección en Excel).
- `.env`, `data/` y `uploads/` están en `.gitignore`.

## 8. Estructura

```
server/
  index.js          arranque
  app.js            Express, cabeceras de seguridad, estáticos, errores
  config.js         variables de entorno
  db.js             esquema y cliente libSQL (Turso o archivo local)
  settings.js       datos del evento, valores editables y cálculo de horarios
  routes/public.js  configuración, RSVP, canciones, fotos, calendario .ics, QR
  routes/admin.js   sesión, estadísticas, invitados, confirmaciones, moderación
  lib/              zona horaria, validación, imágenes, almacenamiento, autenticación
public/
  index.html        invitación
  css/styles.css    identidad visual (Moroccan Blue #0F4E67 + plata)
  js/               app, cielo animado, música, formularios, galería, fases (state.js compartido con el servidor)
  admin/            panel de administración
tests/api.test.js
```
