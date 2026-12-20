# Presupuestos

Aplicación para crear, guardar y enviar presupuestos. Corre en Cloudflare Workers con base de datos D1, sin dependencias en producción.

- Inicio de sesión con correo y contraseña.
- Lista de presupuestos: abrir, buscar, duplicar y eliminar.
- Totales automáticos, numeración correlativa y PDF generado en el navegador.
- Envío por WhatsApp o correo con un enlace privado que el cliente abre sin cuenta.

## Publicar en Cloudflare

```bash
npm install
npx wrangler login
npx wrangler d1 create presupuestos
```

Copiá el `database_id` que devuelve el último comando en `wrangler.jsonc`. Después:

```bash
npm run db:remote
npm run deploy
npm run user:add -- tu@correo.com "Tu nombre" --remote
```

El último comando pide la contraseña (mínimo 10 caracteres). Con `--generar` no la pide: arma una segura de 16 caracteres y la muestra una sola vez al terminar. Si el correo ya existe, cambia la contraseña y cierra sus sesiones. No hay registro público: las cuentas se crean solo con este comando.

Una vez adentro, cada usuario puede cambiar su contraseña desde **Cambiar contraseña**, en la lista de presupuestos. Pide la actual, ofrece **Generar contraseña segura** y **Copiar**, y al guardar cierra las sesiones de los otros dispositivos. Los fallos de la contraseña actual cuentan para el mismo bloqueo de 15 minutos que el inicio de sesión. Los campos de contraseña tienen un ojo para ver lo que se escribe.

Para publicar con cada push, conectá el repo en Workers & Pages → Create → Import a repository, con el comando de deploy `npx wrangler deploy`.

## Desarrollo local

```bash
npm install
npm run db:local
npm run user:add -- tu@correo.com "Tu nombre"
npm run dev
npm test
```

### Sincronizar con la nube

#### Desde la app (pantalla Nube)

En la copia local aparece el botón **Nube** en la lista de presupuestos, siempre que `.dev.vars` (fuera de git; `wrangler deploy` no lo sube) tenga:

```
NUBE_URL=https://presupuestos.hfaalaniz.workers.dev
```

La nube no muestra el botón. La primera vez se pide la contraseña de la cuenta en la nube. Tiene que ser el mismo correo con el que entraste en local. La sesión queda guardada en la base local (tabla `sync_estado`) hasta que la cierres con **Desconectar** o venza.

La pantalla muestra si las dos copias están iguales, si hay cambios en esta PC sin subir o si la nube cambió desde la última sincronización, con el resumen de qué cambia.

- **Bajar de la nube**: deja esta PC igual a la nube. Antes guarda un respaldo de esta PC. Si había cambios sin subir, el botón queda en rojo y la confirmación avisa que se pierden.
- **Subir a la nube**: deja la nube igual a esta PC. Se niega si la nube cambió desde la última sincronización: en ese caso hay que bajar primero. Antes guarda un respaldo de la nube y avisa si deja de funcionar algún enlace enviado a un cliente.
- **Respaldos**: los 10 últimos de cada lado, con **Restaurar**. Antes de restaurar se respalda el estado actual. Después de restaurar la nube, hay que bajar para tener lo mismo en esta PC.

Cada acción se hace sólo si ninguna de las dos copias cambió desde que se mostró el resumen. La nube reemplaza todo en una sola transacción y después cada lado verifica que quedó igual. Los respaldos viven en la tabla `sync_backups` de cada base (`migrations/0003_sincronizacion.sql`). Los datos de un usuario no pueden pasar de 1,9 MB, porque D1 guarda hasta 2 MB por fila y cada respaldo es una fila.

Por dentro, la nube atiende `/api/sync/...` y la copia local, `/api/nube/...`: hace de intermediario y nunca le pasa al navegador un 401 de la nube, porque eso cerraría la sesión local. El código está en `src/sync.js`, y la comparación y la huella en `src/sync-core.js`, que comparten con los comandos.

#### Por consola

Los comandos hacen lo mismo con wrangler y guardan la foto y los respaldos en `.sync/` en lugar de la base. Copian el catálogo y los presupuestos de un usuario, que tiene que existir en las dos bases. Nunca tocan su contraseña, sus sesiones ni los datos de otros usuarios, y al final comparan las dos copias campo por campo.

- `npm run db:bajar -- tu@correo.com`: de la nube a local. En la nube sólo lee. Guarda en `.sync/` (fuera de git) cómo estaba la nube.
- `npm run db:subir -- tu@correo.com`: de local a la nube. Sin `--confirmar` sólo muestra qué cambiaría y avisa si se rompe algún enlace enviado a un cliente. Se niega si la nube cambió desde la última bajada o subida: en ese caso hay que bajar primero. Con `--confirmar` guarda la nube de antes en `.sync/respaldos/`, escribe y verifica.
- `npm run db:restaurar -- .sync/respaldos/archivo.json`: vuelve la nube a un respaldo (con `--confirmar`; antes respalda el estado actual). Después hay que bajar.

La forma de trabajo es: bajar, editar en local y subir. Los enlaces enviados a clientes funcionan sólo en la nube. `node diagnostico/e2e-sync.mjs tu@correo.com` prueba todo contra la nube real con un usuario temporal, y verifica que los datos de `tu@correo.com` no cambien.

Para verificar que las pruebas detectan fallas: `node diagnostico/mutar.mjs` aplica 107 mutaciones al cambio de contraseña, al generador, al catálogo y a la sincronización, cada una en una copia (nunca toca los archivos reales), de a 3 en paralelo y con un testigo sin mutar. `--autoprueba` verifica el propio corredor. `node diagnostico/e2e-clave.mjs correo clave` y `node diagnostico/e2e-catalogo.mjs correo clave` prueban contra `npm run dev`.

## Catálogo de ítems

**Catálogo**, en la lista de presupuestos, guarda ítems con su producto, sección, detalle, unidad y precio unitario en USD. Vacío, ofrece cargar los ítems de LoRa Bombas y de Trapezoide sin precios. Los cambios se guardan solos al salir de cada campo. En el editor, **Agregar desde el catálogo** abre un buscador para elegir ítems y cantidades. El ítem se copia al presupuesto, con el detalle en una segunda línea: cambiar después el catálogo no modifica los presupuestos ya armados.

La tabla nace en `migrations/0002_catalogo.sql`. En producción hay que aplicarla con `npm run db:remote` antes de publicar.

Sin entrar a la app, `npm run catalogo:cargar -- correo@dominio.com [--remote]` hace la misma carga inicial. Tampoco carga nada si el usuario ya tiene ítems.

## Cómo funciona el envío

- **Enviar** guarda el presupuesto y crea un enlace `/p/<token>` con una copia de esa versión. Los cambios posteriores no llegan al cliente hasta que vuelvas a abrir **Enviar**. El enlace se mantiene y se puede desactivar.
- **WhatsApp** abre `wa.me` con el mensaje y el enlace. Los números sin código de país se toman como de Argentina.
- **Correo** abre tu programa de correo con el mensaje y el enlace.
- **Compartir PDF** adjunta el archivo directamente y aparece solo en navegadores que lo permiten, como los de celular.

## Estructura

| Ruta | Contenido |
| --- | --- |
| `src/` | Worker: API, sesiones, permisos y sincronización (`sync.js`, `sync-core.js`) |
| `migrations/` | Esquema de D1 |
| `scripts/user-add.mjs` | Alta de usuarios y cambio de contraseña |
| `public/js/calc.js` | Cálculos compartidos entre navegador y Worker |
| `public/js/catalogo*.js` | Catálogo: validación compartida, ítems base y pantallas |
| `public/js/password.js` | Generador de contraseñas, compartido entre navegador y `user:add` |
| `diagnostico/` | Mutaciones y pruebas de punta a punta (contraseña, catálogo y sincronización) |
| `public/js/` | Interfaz: lista, editor, PDF, envío y vista pública |
| `public/vendor/`, `public/fonts/` | jsPDF, jsPDF-AutoTable (MIT), Barlow Condensed e IBM Plex Sans (OFL) |
