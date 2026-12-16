# Finanzas comunitarias

Aplicación web open-source y autoalojable (single-tenant) para la gestión económica de asociaciones sin ánimo de lucro y comunidades tecnológicas, como los Google Developer Groups. Cada organización la despliega en su propio proyecto de Firebase.

Construida con Vite, React y TypeScript sobre Firebase Authentication, Cloud Firestore y Firebase Hosting, con la estética de Google / Material Design 3.

## Qué hace

- **Contabilidad en tres niveles**
  - **Nivel 1:** el extracto real de la cuenta bancaria.
  - **Nivel 2:** imputación a una comunidad (o el nombre que configures).
  - **Nivel 3:** imputación a una campaña presupuestaria (DevFest, taller…) y a una línea de presupuesto.
- **Conciliación 1:N y N:M:** un apunte bancario puede cubrir varios tickets de distintas campañas, y un gasto puede repartirse entre varios apuntes. Se hace en un panel lateral que calcula lo que queda por cuadrar, mediante transacciones de Firestore.
- **Campañas presupuestarias:** presupuesto por líneas y comparación de presupuesto frente a real por categoría.
- **Roles y permisos granulares**
  - Niveles de administración: `superadmin` (todo), `admin` (todo salvo cambiar a otros admins o superadmins, o ascender a alguien a esos niveles) y `member`.
  - 19 permisos por recurso y acción: ver, importar y conciliar el extracto (nivel 1), ver, crear, editar y eliminar campañas, ver y editar presupuestos, ver, registrar, editar, eliminar y aprobar movimientos, gestionar y verificar pagadores, comunidades, ajustes y la carpeta de Drive.
  - Los roles agrupan permisos y tienen un ámbito: toda la organización, una comunidad (incluye sus campañas) o una campaña. Vienen siete predeterminados (junta, tesorería, staff, lectura, responsable, voluntariado y lectura de campaña) y se pueden editar o crear otros en **Roles y permisos**.
  - En **Usuarios** se asigna a cada persona su nivel y sus roles. La **matriz de permisos** (personas × permisos, por ámbito) permite afinar los de una persona concreta: su asignación pasa a «Personalizado».
  - **Cuentas vinculadas:** si alguien entra con varias cuentas de Google, un admin las vincula y cualquiera de ellas actúa como la principal, con sus permisos y datos.
  - Los permisos efectivos se compilan en el perfil de cada usuario (`grants`), que es lo que comprueban las reglas de Firestore.
- **Pagadores y reembolsos**
  - Cada persona guarda su IBAN y su certificado de titularidad.
  - Hay un catálogo de personas externas. Cuando una de ellas se registra (entra una vez en la app), un admin la fusiona con su usuario desde **Pagadores**: sus gastos y datos bancarios pasan a la cuenta.
  - Estados del gasto adelantado: *pendiente de justificante → pendiente de revisión → aprobado → reembolsado*.
  - Liquidación agrupada por pagador contra una sola transferencia.
- **Justificantes y facturas:** se clasifican en emitidos o recibidos y tienen relación N:M con los movimientos. Se pueden vincular por URL, elegir con un explorador de Google Drive integrado, subir a Firebase Storage o guardar en Google Drive.
- **Catálogo de la carpeta de Drive** (plan gratuito)
  - En **Ajustes**, eliges la carpeta raíz y las carpetas que guardan facturas, como `Tesorería/Facturas Recibidas` o `{year}/{community}/Emitidas`, con su tipo y su comunidad. Las rutas se pueden cambiar cuando cambie la estructura.
  - **Sincronizar** lee esas carpetas, enseña una vista previa y registra cada archivo como documento sin vincular: la fecha sale del inicio del nombre (`YYYYMMDD …`) y no se crean duplicados. Después cada justificante se elige en «Documento ya registrado», que sugiere los de fecha cercana al movimiento.
  - **Solo lectura:** el permiso de Google es `drive.readonly`. La app puede ver y descargar los archivos (también los de las unidades compartidas de las que la persona es miembro), pero no puede crear, mover, renombrar, compartir ni borrar nada en Drive. Lo que no encaja se corrige en Drive y se vuelve a sincronizar.
  - **Visor integrado:** los PDF e imágenes vinculados se ven dentro de la app y se pueden descargar. Al crear un movimiento se pueden elegir sus justificantes y verlos al lado del formulario para leer el importe; la fecha y el concepto se rellenan desde el nombre del archivo.
- **Importación de extractos**
  - Formatos: Norma 43 (AEB), CSV ABANCA (reconocido automáticamente) y cualquier CSV o Excel `.xlsx` mediante un mapeador visual de columnas con plantillas guardables.
  - Conserva los datos de la cabecera del fichero (IBAN, periodo, filtros de la exportación) en un registro por extracto (`bank_imports`).
  - Si el banco da el saldo de cada apunte, comprueba que encadena (y avisa si la exportación está filtrada o incompleta) y compara el saldo final del banco con el de la app.
  - Detecta duplicados por huella.
  - Añadir otro banco es añadir una plantilla en `src/features/bank/import/tabular.ts`; no hay que tocar el resto del código.
- **Personalizable desde la propia app:** nombre, logotipo, color de acento, moneda, idioma (i18n, de momento en español), nombres de los niveles, normas de cumplimiento y categorías.

## Puesta en marcha

Requisitos: Node 22 o superior y una cuenta de Google.

1. **Crea un proyecto de Firebase** y registra una app web:

   ```bash
   npx -y firebase-tools@latest login
   npx -y firebase-tools@latest projects:create mi-asociacion-finanzas
   npx -y firebase-tools@latest apps:create web finanzas --project mi-asociacion-finanzas
   npx -y firebase-tools@latest apps:sdkconfig WEB <APP_ID> --project mi-asociacion-finanzas
   ```

2. **Configura el cliente:** copia `.env.example` a `.env.local` y rellénalo con la salida de `apps:sdkconfig`.

3. **Ajusta `firebase.json`:**
   - En `auth.providers.googleSignIn`, pon tu email de soporte, el nombre de la pantalla de consentimiento de Google y tu dominio `https://<proyecto>.firebaseapp.com/__/auth/handler`.
   - En `firestore.location`, pon la región de la base de datos (por ejemplo, `eur3`).

4. **Instala, compila y despliega:**

   ```bash
   npm install
   npm run build
   npx -y firebase-tools@latest use mi-asociacion-finanzas
   npx -y firebase-tools@latest deploy --only auth,firestore,hosting
   ```

5. **Entra inmediatamente** en `https://<proyecto>.web.app`. En una instancia vacía, la **primera cuenta** que inicia sesión pasa por el asistente inicial y queda como `superadmin`. Hazlo tú justo después del primer despliegue.

Si actualizas una instancia creada antes de los roles granulares, despliega las reglas y la web y entra como superadmin en **Usuarios**: pulsa **Actualizar ahora** para crear los roles predeterminados y pasar cada perfil a ellos con los mismos permisos que tenía. Hasta entonces, quien no sea superadmin no verá nada.

## Explorador y catálogo de Google Drive (plan gratuito)

Funcionan desde el navegador con la cuenta de Google de cada persona, que debe ser la misma con la que entra en la app y tener acceso de lectura a la carpeta.

1. Activa la **API de Google Drive** en el proyecto: `https://console.cloud.google.com/apis/library/drive.googleapis.com?project=<proyecto>`.
2. En **Google Auth Platform → Acceso a datos** del proyecto, añade el permiso `https://www.googleapis.com/auth/drive.readonly` para que figure en la pantalla de consentimiento.
3. Si usáis Google Workspace y el administrador restringe el acceso de apps de terceros, marca como de confianza el cliente OAuth web del proyecto en la Consola de administración (Seguridad → Controles de API → Acceso de apps). Si la pantalla de consentimiento del proyecto es de tipo *Interno*, no hace falta verificar la app.
4. En **Ajustes → Carpeta de facturas en Google Drive**, elige la carpeta raíz y las carpetas de facturas, guarda y pulsa **Sincronizar ahora**.

## Funciones opcionales (requieren el plan Blaze)

Por defecto los justificantes se vinculan por URL (`VITE_ENABLE_UPLOADS=false`) y todo funciona en el plan gratuito. Para subir archivos:

- **Firebase Storage**
  1. Activa Cloud Storage en la consola.
  2. Añade `"storage": { "rules": "storage.rules" }` a `firebase.json`.
  3. Pon `VITE_ENABLE_UPLOADS=true` y despliega con `deploy --only storage,hosting`.
- **Google Drive**
  1. Activa la API de Google Drive en el proyecto.
  2. Comparte la carpeta raíz de la organización (mejor, una unidad compartida) con la cuenta de servicio de Cloud Functions (`<proyecto>@appspot.gserviceaccount.com` o la que uses).
  3. Añade `"functions": { "source": "functions" }` a `firebase.json`.
  4. Ejecuta `cd functions && npm install && npm run build` y despliega con `deploy --only functions`.
  5. En **Ajustes**, elige Google Drive e indica los IDs de la carpeta raíz y de la bandeja de entrada y las plantillas de ruta (`{year}/{community}/Recibidas`).

  El navegador nunca accede a Drive directamente. Las funciones comprueban los permisos del perfil (`grants`) en Firestore, así que los voluntarios no necesitan acceso a la carpeta de la asociación.

## Desarrollo

```bash
npm run dev        # http://localhost:5173
npm test           # tests unitarios (parsers bancarios, importes, IBAN, permisos)
npm run typecheck
```

- Los textos de la interfaz están en `src/i18n/es.ts`, con claves tipadas: una clave inexistente es un error de compilación. Para añadir un idioma, crea otro fichero con la misma forma y regístralo en `src/i18n/index.ts`.
- El modelo de datos está en `src/types.ts` y su contrato de seguridad en `firestore.rules`. La matriz de permisos del cliente (`src/lib/permissions.ts`) replica las reglas para ocultar lo que estas rechazarían.
- La sincronización bancaria PSD2 / Open Banking está preparada como interfaz `BankSyncAdapter` en `src/features/bank/import/adapters.ts`.

## Seguridad

- Las reglas de Firestore deniegan por defecto, validan el esquema en altas y modificaciones, impiden la autoescalada de roles (un admin no puede tocar a otros admins ni ascender a nadie a admin) y aíslan comunidades y campañas según los permisos compilados en cada perfil.
- La configuración web de Firebase (`VITE_FIREBASE_*`) es pública por diseño: el acceso lo controlan Authentication y las reglas, no el secreto de esa clave. Aun así, `.env.local` está en `.gitignore`. Restringe la clave de API a tus dominios en Google Cloud Console.
- No subas nunca extractos bancarios, IBAN reales ni claves de cuentas de servicio. Los datos de prueba del repositorio son anónimos.
- Las reglas se han revisado a mano y compilan en el servidor, pero no se han probado con el emulador de Firestore: revísalas y pruébalas antes de abrir la instancia a mucha gente.
- ¿Has encontrado una vulnerabilidad? Abre un aviso privado en la pestaña *Security* de GitHub (*Report a vulnerability*) en lugar de una incidencia pública.

## Licencia

[MIT](LICENSE).
