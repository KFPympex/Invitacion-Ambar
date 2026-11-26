# Publicar la invitación gratis: Render + Turso + Cloudinary

Tiempo estimado: 30–40 minutos. No se necesita tarjeta de crédito.

| Pieza | Servicio | Para qué |
|---|---|---|
| Código | GitHub | De ahí Render toma el proyecto |
| Servidor | Render (plan Free) | Ejecuta la invitación y el panel |
| Base de datos | Turso (plan Free) | Confirmaciones, canciones, invitados y configuración |
| Fotos | Cloudinary (plan Free) | Fotografías de los invitados |

Ve anotando en un bloc de notas los valores que se piden (marcados con 📋). Los pegarás en Render en el paso 5.

---

## Paso 1 — Subir el código a GitHub

1. Crea una cuenta en https://github.com si no tienes.
2. Crea un repositorio **privado** llamado `invitacion-ambar` (botón **New**). No agregues README ni .gitignore.
3. En la terminal de VS Code, dentro de la carpeta del proyecto, ejecuta (cambia `TU-USUARIO`):

```powershell
git remote add origin https://github.com/TU-USUARIO/invitacion-ambar.git
git push -u origin main
```

> El archivo `.env` (con tu contraseña) **no** se sube; está excluido en `.gitignore`.

## Paso 2 — Base de datos en Turso

1. Entra a https://turso.tech y regístrate con tu cuenta de GitHub.
2. En el panel: **Databases → Create Database**.
   - Nombre: `xv-ambar`
   - Región: la más cercana a Render Oregon (por ejemplo **AWS US West (Oregon)**). Si no aparece, elige cualquiera de EE. UU.
3. Abre la base de datos y copia la **URL**, que empieza con `libsql://`. 📋 `TURSO_DATABASE_URL`
4. Presiona **Generate Token** (o *Create Token*), elige permisos de **lectura y escritura** y sin expiración. 📋 `TURSO_AUTH_TOKEN`

No necesitas crear tablas: la aplicación las crea sola al arrancar.

## Paso 3 — Fotos en Cloudinary

1. Regístrate en https://cloudinary.com (plan Free).
2. En el **Dashboard** (o *Settings → API Keys*) copia:
   - **Cloud name** 📋 `CLOUDINARY_CLOUD_NAME`
   - **API Key** 📋 `CLOUDINARY_API_KEY`
   - **API Secret** 📋 `CLOUDINARY_API_SECRET`

## Paso 4 — Elegir la contraseña del panel

Inventa una contraseña larga (mínimo 10 caracteres), distinta a la de desarrollo. 📋 `ADMIN_PASSWORD`

## Paso 5 — Publicar en Render

1. Regístrate en https://render.com con tu cuenta de GitHub.
2. **New + → Blueprint** y elige el repositorio `invitacion-ambar`. Render detecta el archivo `render.yaml`.
3. Te pedirá las variables marcadas como secretas. Pega lo que anotaste:

| Variable | Valor |
|---|---|
| `ADMIN_PASSWORD` | tu contraseña del paso 4 |
| `TURSO_DATABASE_URL` | `libsql://…` |
| `TURSO_AUTH_TOKEN` | el token de Turso |
| `CLOUDINARY_CLOUD_NAME` | … |
| `CLOUDINARY_API_KEY` | … |
| `CLOUDINARY_API_SECRET` | … |
| `PUBLIC_URL` | déjala vacía por ahora |

4. Presiona **Apply**. El primer despliegue tarda unos 3–5 minutos. Al terminar verás la dirección, por ejemplo `https://xv-ambar.onrender.com`.
5. Ve a tu servicio → **Environment**, escribe esa dirección en `PUBLIC_URL` (sin `/` al final) y guarda. Render vuelve a desplegar solo. Esta variable hace que el código QR, el calendario y los enlaces personalizados usen la dirección correcta.

> Si el nombre `xv-ambar` ya está ocupado, Render asigna otro. Usa la dirección que te muestre.

## Paso 6 — Configurar el evento en línea

La base de datos en la nube empieza vacía: lo que configuraste en tu computadora **no** se copia.

1. Abre `https://TU-DIRECCION.onrender.com/admin/` y entra con tu contraseña.
2. **Evento:** fecha, horarios del programa, textos y preguntas frecuentes → **Guardar cambios**.
3. **Invitados:** crea las invitaciones personalizadas y compártelas por WhatsApp desde ahí mismo.
4. **Resumen → Vista previa por fase:** revisa cómo se verá antes, durante y después del evento.

## Paso 7 — Mantenerla despierta (importante)

En el plan gratis, Render apaga el servidor tras 15 minutos sin visitas, y la siguiente visita tarda unos 50 segundos en cargar.

**La invitación puede mantenerse despierta sola**, y tú decides cuándo, desde **Panel → Evento → Servidor (Render gratis)**:

- **Mantener despierta ahora:** enciéndelo cuando empieces a repartir las invitaciones.
- **O encenderla automáticamente a partir de** una fecha (se activa con la primera visita de ese día).
- **Dejar de mantenerla despierta 7 días después de la fiesta** (activado por defecto) para no gastar horas después.

Viene **apagado**, para ahorrar horas mientras preparas todo. Cuando está encendido, el servidor se visita a sí mismo
cada ~10 minutos usando la dirección que Render le da (`RENDER_EXTERNAL_URL`). En **Resumen** del panel verás si está
encendido o en pausa. La variable `KEEP_ALIVE=false` en Render lo desactiva por completo.

**Respaldo recomendado ya con las invitaciones repartidas** (por si Render reinicia el servidor y nadie entra en ese momento). Mientras quieras ahorrar horas, deja este trabajo pausado:

1. Regístrate en https://cron-job.org (gratis).
2. **Create cronjob**:
   - URL: `https://TU-DIRECCION.onrender.com/healthz`
   - Frecuencia: **cada 10 minutos**
   - En *Advanced*, sube el **timeout** al máximo (30 s), por si el servidor estaba despertando.
3. Guarda y revisa de vez en cuando la pestaña **History**: si cron-job.org acumula muchos fallos, desactiva el trabajo.

Las 750 horas gratis de Render al mes alcanzan para tenerla encendida todo el mes (diciembre tiene 744 h), siempre
que no tengas otros servicios gratis en la misma cuenta. Si necesitas que **nunca** tarde ni un segundo, la
alternativa es el plan *Starter* de Render (unos 7 USD al mes), por ejemplo solo durante diciembre.

## Paso 8 — Probar antes de compartir

- [ ] La portada abre y la cuenta regresiva muestra la fecha correcta.
- [ ] Confirma asistencia con un nombre de prueba y revisa que aparezca en el panel. Después bórrala.
- [ ] Sugiere una canción de prueba y bórrala desde el panel.
- [ ] En **Resumen → Evento en curso**, sube una foto de prueba, apruébala en **Fotografías**, verifica que se vea y elimínala.
- [ ] El código QR abre la dirección pública.

---

## Actualizar la invitación después

Cada vez que hagas cambios en el código:

```powershell
git add .
git commit -m "Describe el cambio"
git push
```

Render vuelve a publicar solo en 2–3 minutos. Los datos no se pierden porque viven en Turso y Cloudinary.

## Respaldo de datos

Desde el panel puedes descargar en CSV las **confirmaciones** y las **canciones**. Hazlo antes y después del evento. Las fotos aprobadas quedan en tu cuenta de Cloudinary (carpeta `xv-ambar`), desde donde puedes descargarlas todas.

## Problemas comunes

| Síntoma | Solución |
|---|---|
| El despliegue falla con *«Configuración incompleta: …TURSO_DATABASE_URL…»* | Falta la variable o no empieza con `libsql://`. Revísala en **Environment**. |
| *«ADMIN_PASSWORD debe tener al menos 10 caracteres»* | Usa una contraseña más larga. |
| Las fotos no suben (error al subir) | Revisa las 3 variables de Cloudinary; el *API Secret* se copia completo. |
| El QR apunta a otra dirección | Corrige `PUBLIC_URL`. |
| La página tarda ~1 minuto en abrir | El servidor estaba dormido: configura el paso 7. |
| No puedo entrar al panel | Revisa `ADMIN_PASSWORD` en Render (respeta mayúsculas). Tras 10 intentos fallidos, espera 15 minutos. |

Estos servicios gratuitos pueden cambiar sus condiciones. Revisa sus páginas de precios si algo deja de funcionar.
