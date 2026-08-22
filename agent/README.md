# Agente WALL para depuración inalámbrica

Este agente se ejecuta en el dispositivo que tiene acceso al binario `adb` y actúa como puente controlado para la sección **CONECTAR** de UNKNOWN REMOTE. Ejecuta `adb` con `execFile`, sin shell, sin aceptar comandos arbitrarios y con validación de host, puertos y código de emparejamiento.

## Instalación en Termux

Instala las herramientas necesarias y copia este directorio al teléfono:

```sh
pkg update
pkg install nodejs android-tools
node wall-agent.mjs
```

Por defecto escucha únicamente en `127.0.0.1:8787`. UNKNOWN REMOTE usa esa dirección directamente cuando se abre desde el mismo teléfono que ejecuta Termux; así el emparejamiento no pasa por Render. Si el navegador está en otro dispositivo, cambia `window.UNKNOWN_REMOTE_AGENT_BASE` en `unknown-remote/remote-config.js` por la IP privada del teléfono que ejecuta Termux y publica el release de nuevo. Render no puede acceder a la dirección loopback del teléfono.

Para uso remoto, publica el agente únicamente mediante una red privada o túnel autenticado, define un token largo y limita el origen del navegador Surge:

```sh
export WALL_AGENT_HOST=0.0.0.0
export WALL_AGENT_PORT=8787
export WALL_AGENT_TOKEN='cambia-esta-cadena-por-un-token-largo-y-unico'
export WALL_AGENT_ORIGIN='https://unknownteam-remote.surge.sh'
node wall-agent.mjs
```

Si usas el proxy de Render, configura `WALL_AGENT_URL` con la URL privada o del túnel y el mismo `WALL_AGENT_TOKEN`. Si usas conexión directa desde UNKNOWN REMOTE, configura `WALL_AGENT_ORIGIN` con el dominio Surge. No expongas el puerto sin autenticación ni reenvíes el puerto ADB directamente a Internet.

## Flujo en Android

En el dispositivo Android que se va a controlar, activa **Opciones de desarrollador → Depuración inalámbrica** y elige **Emparejar dispositivo con código de emparejamiento**. En UNKNOWN REMOTE, abre **CONECTAR**, introduce la IP del dispositivo y el puerto que aparece en esa pantalla, escribe el código de seis dígitos y pulsa **EMPAREJAR**.

Después vuelve a la pantalla principal de depuración inalámbrica, toma el puerto de conexión que aparece junto a la dirección IP y pulsa **CONECTAR**. El puerto de emparejamiento y el puerto de conexión suelen ser distintos. Esto reproduce el script original: primero ejecuta `adb pair IP:puerto` enviando el código por stdin y después ejecuta `adb connect IP:puerto`. Ambos dispositivos deben estar en la misma red o ser alcanzables por la red privada configurada para el agente.

La sección también ofrece **ACTUALIZAR ESTADO** y **DESCONECTAR**. El formulario no guarda el código de emparejamiento y el agente lo elimina de la salida antes de responder.

El agente incluye el motor comprimido del `Ribeiro00.py` original. Por eso las acciones `devices`, `send`, `check-status`, `check-ffrtc` y `burla-ffrtc` usan el mismo despacho, el mismo modo mixto LOCAL + ADB y los mismos parámetros de versiones y `source-role` del script. El agente solo desactiva la actualización automática de paquetes que el script hace al arrancar, porque una petición HTTP no debe ejecutar `pkg update`; Node.js, Python y `android-tools` deben estar instalados previamente.

Cuando el dispositivo está conectado, UNKNOWN REMOTE muestra **WALL** y **BYPASS**. WALL pide confirmación y ejecuta la secuencia fija del script original: mueve `files` a `fileslimpa`, descomprime el archivo de inyección y restaura `MReplays`. BYPASS pide confirmación y ejecuta la secuencia inversa: mueve `files` a `filessuja`, restaura `fileslimpa` a `files`, elimina `filessuja` y realiza la comprobación temporal de escritura. El agente no acepta scripts enviados por la interfaz ni comandos ADB arbitrarios.

## Rutas del agente

| Método | Ruta | Función |
|---|---|---|
| GET | `/health` | Comprueba que el agente está activo. |
| GET | `/remote/status` | Lista dispositivos vistos por ADB. |
| POST | `/remote/pair` | Recibe `host`, `pairingPort` y `pairingCode`. |
| POST | `/remote/connect` | Recibe `host` y `connectPort`. |
| POST | `/remote/disconnect` | Recibe `host` y `connectPort`. |
| POST | `/remote/wall` | Ejecuta la secuencia fija WALL en el dispositivo ADB conectado. |
| POST | `/remote/bypass` | Ejecuta la secuencia fija BYPASS en el dispositivo ADB conectado. |
| POST | `/wall/command` | Ejecuta `devices`, `send`, `check-status`, `check-ffrtc` o `burla-ffrtc` con el motor original. |

Todas las rutas requieren `Authorization: Bearer <WALL_AGENT_TOKEN>` cuando el agente no está limitado a localhost.
