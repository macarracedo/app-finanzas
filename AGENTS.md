# AGENTS.md — Reglas para Agentes del Proyecto App Finanzas

Este documento define las normas obligatorias de desarrollo, versionado, commits y despliegue que todo agente debe seguir al trabajar en este repositorio.

---

## 1. Contexto técnico del proyecto

- **Framework**: React 19 + Vite + TypeScript.
- **Backend / Hosting**: Firebase (Cloud Firestore, Firebase Authentication).
- **Internacionalización**: `i18next` / `react-i18next` (`src/i18n/`).
- **Estructura principal**:
  - `src/features/`: módulos funcionales (`auth`, `bank`, `campaigns`, `communities`, `dashboard`, `documents`, `drive`, `ledger`, `payers`, `roles`, `setup`, `users`).
  - `src/layout/`: estructura principal de la aplicación (`AppShell.tsx`).
  - `src/ui/`: componentes de interfaz reutilizables.
  - `src/lib/`: utilidades, hooks, permisos y helpers.
  - `src/information.ts`: archivo fuente de verdad de versión, fecha de última actualización y configuración de entorno/logs.

### Comandos habituales

- Servidor de desarrollo: `npm run dev`
- Comprobación de tipos: `npm run typecheck`
- Tests unitarios: `npm test`
- Compilación de producción: `npm run build`
- Vista previa de producción: `npm run preview`

---

## 2. Control de versiones y metadatos (`src/information.ts`)

El archivo fuente de verdad para la versión y los metadatos de compilación del proyecto es `src/information.ts`.

### 2.1. Estructura de versión (`A.B.C.D`)

- `CURRENT_VERSION_A` (`number`): Main important changes (cambios principales o estructurales).
- `CURRENT_VERSION_B` (`number`): Important features (funcionalidades importantes).
- `CURRENT_VERSION_C` (`number`): Feature and content changes (cambios de funcionalidad o contenido).
- `CURRENT_VERSION_D` (`number`): Bug fixes and minor content changes (correcciones de errores y cambios menores).

### 2.2. Construcción automática de `CURRENT_VERSION`

La cadena `CURRENT_VERSION` se construye automáticamente a partir de `A`, `B`, `C` y `D`:

- Si `D > 0` → `A.B.C.D` (ejemplo: `1.5.4.6`)
- Si `D == 0` y `C > 0` → `A.B.C` (ejemplo: `1.5.4`)
- Si `C == 0` y `D == 0` → `A.B` (ejemplo: `1.5`)

Cuando se incrementa un componente superior, todos los componentes inferiores deben reiniciarse a `0`:

- Sube `A` → `B = 0`, `C = 0`, `D = 0`
- Sube `B` → `C = 0`, `D = 0`
- Sube `C` → `D = 0`

### 2.3. Otros campos en `src/information.ts`

- `LAST_UPDATE_DATETIME`: Fecha y hora de la última actualización con el formato `"dd/MM/yyyy HH:mm:ss (UTC±HH:mm)"` (ejemplo: `"16/12/2026 20:45:00 (UTC+01:00)"`).
- `BRANCH_NAME_ENUM`: Enumeración de ramas/entornos (`DEV = "dev"`, `FIX = "dev-fix"`, `PRO = "pro"`).
- `BRANCH_NAME`: Rama/entorno activo (`BRANCH_NAME_ENUM.PRO`, `DEV` o `FIX`).
- `LOG`: Booleano derivado (`BRANCH_NAME !== BRANCH_NAME_ENUM.PRO` o ejecución local en `localhost` / `127.0.0.1`).

---

## 3. Reglas de actualización en cada iteración

### 3.1. Actualización de `LAST_UPDATE_DATETIME`

- **Cada vez que se modifique algún archivo del proyecto**, se debe actualizar `LAST_UPDATE_DATETIME` en `src/information.ts` con la fecha y hora actuales reales del sistema (incluyendo la zona horaria `UTC±HH:mm`).
- **En la rama `dev`**, además, `BRANCH_NAME` en `src/information.ts` debe mantenerse como `BRANCH_NAME_ENUM.DEV`.
- **Al hacer merge de una rama no `main` (`PRO`) sobre `main`**: se debe cambiar `BRANCH` / `BRANCH_NAME` a `BRANCH_NAME_ENUM.PRO` y asignar la versión de la rama entrante si está disponible (por ejemplo, si `main` está en `v1.6.1` y `dev` en `v1.6.2.1`, el merge en `main` quedará en `v1.6.2.1`), o incrementarla en `main` si no estuviera disponible.
- **Cada vez que se realice un `git add`** para preparar un commit, se debe actualizar `LAST_UPDATE_DATETIME` a la fecha y hora actuales y asegurarse de incluir `src/information.ts` en el staging.

### 3.2. Actualización de la versión (`CURRENT_VERSION_A/B/C/D`)

- **La versión SOLO se actualiza cuando se vaya a realizar un commit.**
- No incrementar la versión en ediciones intermedias si todavía no se va a hacer commit.
- Elegir el componente adecuado (`A`, `B`, `C` o `D`) según el alcance de los cambios acumulados.

---

## 4. Formato obligatorio de los commits

Todo commit debe seguir estrictamente la siguiente estructura:

```text
vVERSION COMMIT_MESSAGE
```

donde `COMMIT_MESSAGE` se divide en dos partes separadas por un doble salto de línea (`\n\n`):

```text
COMMIT_MESSAGE = COMMIT_MESSAGE_TITLE + "\n\n" + COMMIT_MESSAGE_CONTENT
```

Por tanto, el mensaje completo del commit tendrá siempre el formato:

```text
vVERSION COMMIT_MESSAGE_TITLE

COMMIT_MESSAGE_CONTENT
```

### Ejemplo

```text
v0.1.1 Add bank reconciliation filters

Improvements in the bank reconciliation view:
- Added date range and status filters in `BankPage`.
- Updated `reconciliation.ts` helper to support partial matches.
```

---

## 5. Confirmación obligatoria antes de ejecutar un commit

**Antes de ejecutar `git commit`**, el agente **DEBE** detenerse, presentar al usuario la propuesta completa del commit y preguntar explícitamente si la información es correcta:

1. Versión anterior y nueva versión (`vVERSION`).
2. `LAST_UPDATE_DATETIME` que quedará registrada en `src/information.ts`.
3. `COMMIT_MESSAGE_TITLE` y `COMMIT_MESSAGE_CONTENT` completos (mostrando el mensaje final exacto).
4. Lista de archivos que se incluirán en el commit.
5. Indicación de si se creará un tag de Release Candidate (cuando cambia `A` o `B`).

**Nunca ejecutar `git commit`, `git tag`, `git push` ni despliegues en Firebase Hosting sin confirmación previa explícita del usuario.**

---

## 6. Release Candidate y Tags en Git

- **Cada vez que haya un cambio en el parámetro `A` o en el parámetro `B` de la versión**, tras realizar el commit confirmado por el usuario, se debe crear una **Release Candidate en Git** asignando un tag anotado con la etiqueta `vVERSION - COMMIT_MESSAGE_TITLE`.
- Dado que Git no permite espacios en el identificador del nombre del tag, el tag se creará con:
  - **Nombre del tag (ref)**: `vVERSION` (ejemplo: `v1.6`)
  - **Mensaje/título de la anotación (Release Candidate)**: `vVERSION - COMMIT_MESSAGE_TITLE` (ejemplo: `"v1.6 - DevFest 2026 agenda and speakers"`)

Comando estándar:

```powershell
git tag -a "vVERSION" -m "vVERSION - COMMIT_MESSAGE_TITLE"
```

- Si el cambio afecta únicamente a los parámetros `C` o `D`, **no** se crea un nuevo tag de Release Candidate.

---

## 7. Flujo paso a paso para cada commit

1. Realizar las modificaciones solicitadas en los archivos del proyecto y actualizar `LAST_UPDATE_DATETIME` en `src/information.ts`.
2. Cuando se vaya a hacer commit:
   - Determinar la nueva versión (`A.B.C.D`) en `src/information.ts`.
   - Actualizar `LAST_UPDATE_DATETIME` en `src/information.ts` con la fecha/hora actual del sistema.
   - Verificar que el proyecto compila correctamente (`npm run build` o `npm run typecheck`).
   - Ejecutar `git add` incluyendo `src/information.ts` y todos los archivos modificados.
   - Preparar `COMMIT_MESSAGE_TITLE` y `COMMIT_MESSAGE_CONTENT`.
3. **Preguntar al usuario** si toda la información del commit (versión, fecha, título, detalle, archivos y tag si aplica) es correcta.
4. Solo tras la aprobación explícita del usuario:
   - Ejecutar `git commit -m "vVERSION COMMIT_MESSAGE_TITLE" -m "COMMIT_MESSAGE_CONTENT"`.
   - Si cambió `A` o `B`, ejecutar `git tag -a "vVERSION" -m "vVERSION - COMMIT_MESSAGE_TITLE"`.

---

## 8. Regla de idioma

- **Código, identificadores y commits**: los nombres de archivos, componentes, clases, funciones, variables, tipos, rutas técnicas, mensajes de consola/logs y mensajes de commit deben escribirse en **inglés**.
- **Interfaz de usuario (UI)**: utilizar el sistema de internacionalización (`src/i18n/`) manteniendo actualizadas las claves de idioma existentes.

---

## 9. Mantenimiento de la página de Información (`src/features/information/InformationPage.tsx`)

- **Cada vez que se añada, actualice o elimine una herramienta, librería o dependencia** relevante en el proyecto (por ejemplo en `package.json`), se debe actualizar la lista `TOOLS` en `src/features/information/InformationPage.tsx` para mantenerla sincronizada con la realidad del proyecto.

---

## 10. Mantenimiento de la página de Ayuda (`src/features/help/HelpPage.tsx`)

- **Cada vez que se añada una nueva funcionalidad** en la aplicación, se debe actualizar el manual de uso y las preguntas frecuentes (`src/features/help/HelpPage.tsx` y sus claves en `src/i18n/`) para reflejarla.

---

## 11. Verificación de despliegues en GitHub Actions

- **Cada vez que se realice un despliegue** (incluyendo un `git push` que dispare un workflow de despliegue en GitHub Actions), el agente **debe revisar el resultado** de la ejecución en GitHub Actions (`gh run list` / `gh run view` o comprobando el estado del workflow) hasta confirmar que ha finalizado correctamente.
- Si el workflow falla, se debe inspeccionar el log del error, corregirlo y volver a verificar hasta que el despliegue termine en verde.
