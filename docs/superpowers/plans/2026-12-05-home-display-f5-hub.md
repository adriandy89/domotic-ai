# Plan: F5 — modo hub de la pantalla (nivel 1)

Spec: `docs/superpowers/specs/2026-12-05-home-display-design.md` §5, §6.
Rama: `feat/home-display-hub` (sobre `feat/home-display-app`).

**Estado (2026-12-05):** T1–T8 hechas, y los hallazgos de la revisión (code-reviewer +
security-reviewer) corregidos (ver «Revisión»). Pendiente: el despliegue de la plataforma y,
después, el del hub de producción (.47), paso a paso con el OK del usuario (ver «Riesgos /
rollback»).

## Tareas

### T1 — Política de críticas vendorizable  [libs/models → edge vendor]
- Mover `isCriticalAction`, `criticalCommandKeys` y `commandRefusal` a
  `libs/models/src/device/protocols/shared/command-policy.ts`. `critical-actions.ts` y
  `command-policy.ts` los reexportan (sin cambio de API).
- Re-vendor con `stack-client/edge/rules-engine/scripts/vendor-libs.sh`.
- Hecho cuando: `pnpm test libs/models/src/device` verde, `tsc` verde, `vendor:check` sin drift.

### T2 — Topics del hub  [edge]
- `src/display-hub/topics.ts`: constructores/parsers de `edge/display/{id}/cmd`, `res/{rid}`,
  `state/{protocol}/{uniqueId}`, `hub/status`.
- Test: ningún topic coincide con los patrones `in`/`out` del bridge, leídos del
  `mosquitto.conf` real y de `web/src/lib/integration-templates.ts`. La suscripción del ingest
  (`home/id/H/+/#`) cubre el topic de comandos, y el hub no añade otra que lo duplique.

### T3 — Registro local + estados normalizados  [edge, lógica pura]
- `src/display-hub/registry.ts`: dispositivos desde `zigbee/bridge/devices` y `discovery/#`
  (`parseDiscovery`/`mergeDiscovery`), índice de state topics HA (como `ha-ingestion`),
  availability.
- `src/display-hub/state.ts`: zigbee depth‑2, HA por entidad (value_template), HA agregado
  (`transformAggregateState`), availability → `{data, online, updatedAt}` fusionado.
- Tests: registro desde discovery retained, Z‑Wave por valor, agregado, configs de discovery
  NO tratadas como estado, availability con contrato propio.

### T4 — RPC de comandos  [edge]
- `src/display-hub/display-hub.service.ts` (solo con `DISPLAY_HUB_ENABLED=true`).
  - Validación y dedup de 60 s por `displayId:requestId`.
  - La pantalla tiene que estar en `bundle.displays`.
  - Límite de ritmo por pantalla.
  - Toggle rechazado.
  - El dispositivo se busca en el registro y, si no está, en el bundle.
  - Se aplica `commandRefusal`.
  - `CommandService.build`, con todos los topics dentro de la casa.
  - Publicación con PUBACK, después `res/{rid}` y el buffer SQLite.
- `MqttService`: LWT de `hub/status` y `onConnect`; `publishAsync`.
- Tests:
  - feliz;
  - pantalla desconocida o sin bundle;
  - crítico sin `allowCritical`;
  - acción desconocida;
  - toggle;
  - dispositivo de otra casa o inexistente;
  - dedup;
  - ritmo;
  - topic fuera de casa;
  - JSON inválido.

### T5 — Subida de ejecuciones  [edge]
- Tabla `display_commands_buffer`, acotada. `UploadService.flush` sube a
  `/api/v1/edge/display-commands` en lotes de ≤ 100 y borra accepted, duplicates y skipped.
- Test: forma del cuerpo y borrado.

### T6 — Cliente MQTT en la app Rust  [stack-client/display]
- Config `CONNECTION=auto|hub|cloud`, `HUB_HOST`, `HUB_PORT`, `HUB_MQTT_USER`, `HUB_MQTT_PASS`.
- Hilo `hub` con `rumqttc` (sin TLS, LAN):
  - estado de salud a partir del retained `hub/status`;
  - `state/#` → eventos del modelo;
  - comandos con espera de `res`.
- Selector de camino (puro, con tests): con el hub sano se usa el hub; si no, la nube; si no, solo
  lectura. Píldora “Local” (i18n en/es/fr) y códigos de error nuevos.

### T7 — Web: snippets de modo hub  [web + i18n]
- `display-env.ts`: líneas `CONNECTION=auto` y `HUB_*`. Línea de `passwd` y ACL completa (engine,
  z2m, lan‑bridge y pantalla).
- Tests de `display-env.test.ts`.

### T8 — E2E local y documentación
- Mosquitto local + edge con `DISPLAY_HUB_ENABLED=true` + app contra el hub (fake API).
- README del edge y de la pantalla.

**Verificado:**
- E2E local con un mosquitto real que usa la ACL generada por la web.
  - La pantalla no lee los topics crudos, no escribe `/set` y no escribe en el `cmd` de otra pantalla.
  - Un comando a una luz se publica y una cerradura se rechaza (`FORBIDDEN_CRITICAL`).
  - `kill -9` del engine: LWT `offline` y después `NETWORK`, sin envío.
  - Al reiniciar, `online` de nuevo; la subida lleva `X-Edge-Token`.
- En la Orange Pi .71 contra un hub de pruebas en el PC (túnel SSH, broker con la ACL de la web,
  dispositivos falsos):
  - píldora «Local»;
  - «Encender» → `/set {"state":"ON"}` y el estado vuelve por el hub;
  - el rechazo crítico se muestra en el panel;
  - engine caído → «Nube» en segundos; vuelve → «Local».
- La prueba en la Pi encontró 3 fallos de la app, corregidos con test:
  - el valor de un slider con unidad sacaba el panel de la pantalla;
  - el error de un comando quedaba bajo el pliegue en paneles largos;
  - un snapshot tardío de la plataforma deshacía el `online` dado por el hub.
- Además, en la pantalla, el texto del botón sigue a lo que envía. Un enchufe con `child_lock` es
  `kind: lock` para la plataforma, y su botón mostraba «Cerrar» aunque envía `state: ON`. La
  clasificación de la plataforma (`isLockAction`/`kindOf`) queda para decidir aparte.

**Diferido:** mDNS (`HUB_HOST` manual) y TLS (F7).

## Revisión (fase 4)

Corregido, cada punto con test:
- **Críticas nunca por el hub** (la contraseña viaja en claro por la LAN): el hub responde
  `HUB_NO_CRITICAL` y la pantalla las manda por la plataforma si está en línea.
- **ACL desactivada = hub no usado:** la pantalla publica una sonda en su propio `res/` tras
  suscribirse. Si vuelve, el broker no tiene ACL y la pantalla se desconecta (log una vez,
  reintento cada 30 s). Comprobado con mosquitto 2.0.23: un SUBSCRIBE denegado se concede igual
  (no sirve de sonda), un PUBLISH denegado se descarta.
- **Respuestas por pantalla** (`{displayId}/res/{requestId}`) y ACL mínima: lectura de
  `state/#`, `hub/status` y su propio `res/#`; escritura solo de su `cmd`.
- **Solo dispositivos listados:** el bundle lleva `displayDevices` (habilitados de la casa,
  máx. 500) y `DeviceService` republica el bundle en cada alta, cambio, baja o (des)habilitación.
  Sin la lista, el hub no sirve ninguno (falla cerrado).
- **Dedupe persistente** de `requestId` 24 h en SQLite (`DUPLICATE_REQUEST`), además del de
  memoria de 60 s; comandos retenidos ignorados; validación de la petición (`INVALID_REQUEST`).
- Robustez del engine: `publishAsync` con timeout, sin publicar con el broker caído,
  `unhandledRejection` registrado, keepalive 10 s con el hub, estado ≤ 32 KiB, avisos con
  throttling, apagado con timeout de 2 s, topics `edge/` fuera de los comandos, logs solo con
  claves.
- `validateCommand` con `hasOwnProperty` en vez de `in` (`__proto__`, `constructor`…).
- Pantalla: el más nuevo por timestamp gana entre el hub y el snapshot; un estado repetido no
  pisa un comando en curso; el error de un comando arriba del panel.
- Web: el snippet del hub crea la ACL antes que el usuario y `mosquitto_passwd` sin `-b`.

Sin corregir (documentado en el README del edge):
- con la contraseña de una pantalla se puede actuar como ella en el hub (F7: dynsec + TLS);
- si el engine se congela con mosquitto vivo, un comando ya tomado puede ejecutarse tarde (solo
  no críticos);
- `isLockAction` trata `child_lock` de zigbee como cerradura (decisión del usuario).

## Riesgos / rollback
- `DISPLAY_HUB_ENABLED` está desactivado por defecto: la imagen nueva del edge sin la variable no
  cambia nada (no publica `hub/status`, no instala LWT ni publica estados).
- **Orden:** primero la plataforma (bundle con `displayDevices` y republicación al cambiar
  dispositivos). Con un bundle antiguo el hub responde `DEVICE_NOT_FOUND` a todo.
- La pantalla no usa un hub sin ACL, así que la ACL va antes que el hub.
- Producción (.47): solo con el OK explícito del usuario, paso a paso:
  1. imagen nueva del edge, sin hub;
  2. ACL (comprobar zigbee2mqtt, comandos del dashboard y el engine);
  3. hub encendido y usuario de la pantalla;
  4. la pantalla en `CONNECTION=auto`.
- Rollback: la imagen anterior y `DISPLAY_HUB_ENABLED` sin definir; la ACL, quitando `acl_file`
  y recreando mosquitto.
