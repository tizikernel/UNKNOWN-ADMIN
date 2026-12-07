# UNKNOWN TEAM Admin — PHP

El backend del panel y sus rutas públicas ahora se ejecutan en PHP 8.3 sobre Apache. El frontend del navegador conserva HTML, CSS y JavaScript estático; no necesita Node.js, npm ni un paso de compilación para ejecutarse. Supabase sigue siendo el backend de datos y las operaciones administrativas siguen pasando por las funciones RPC existentes, autenticadas con `ADMIN_PASSWORD`; no se crea una base SQLite/MySQL paralela.

## Requisitos de configuración

Define `SUPABASE_URL`, `SUPABASE_ANON_KEY` y `ADMIN_PASSWORD` (mínimo 16 caracteres). `FRONTEND_ORIGIN`, `REMOTE_ORIGIN`, `REMOTE_LOGIN_ORIGIN` y `REMOTE_LOGIN_ORIGINS` limitan CORS y ajustan cookies para el panel alojado en otro origen. Para conexiones remotas se mantienen `REMOTE_AGENT_URL`, `REMOTE_AGENT_TOKEN` y `REMOTE_ACCESS_PRODUCT`. No guardes secretos en Git.

En local puedes exportar las variables del archivo de ejemplo y ejecutar `php -S 127.0.0.1:8080 dev-router.php`. La aplicación requiere PHP 8.3 y la extensión cURL. En Render se usa el `Dockerfile` incluido; Apache escucha en `PORT` (10000 por defecto). Las sesiones y los límites de tasa son locales a la instancia, al igual que lo eran las sesiones en memoria del backend anterior; reiniciar o escalar instancias cierra sesiones activas y los límites no se comparten entre réplicas.

## Verificación

- `php tests/run.php` ejecuta pruebas de utilidades, direcciones IP, generación de claves y tokens PROXY.
- `bash tests/http-smoke.sh` verifica salud, login/sesión, CORS, CSRF, rate limit, rutas admin, RPCs con un Supabase simulado, validación, conexiones remotas y compatibilidad PROXY.
- `php -l app/bootstrap.php && php -l public/index.php` comprueba sintaxis.

Las rutas de administración permanecen (`/api/auth/*`, `/api/dashboard`, `/api/keys`, `/api/events`, `/api/versions`). También se conservan la validación pública (`/api/validate`), la política CS2 (`/api/client/cs2/policy`), las rutas remotas (`/api/remote/*`) y la compatibilidad PROXY (`/auth/challenge`, `/auth/activate`, `/auth/refresh`).

## Supabase y licencias PROXY

Aplica las migraciones de `supabase/migrations/` en orden en el proyecto Supabase conectado antes de poner este backend en servicio. La migración nueva `024_enable_proxy_product.sql` corrige dos incompatibilidades previas: el constraint de productos rechazaba PROXY, y la última definición de `validate_access_key` lo rechazaba aunque el servidor y las otras RPCs lo anunciaban. El port no modifica automáticamente la base de datos.

## Render y transición sin corte

`render.yaml` define un servicio Docker PHP separado, `key-admin-console-php`, para que la migración no reemplace el servicio Node existente. Configura las variables secretas en ese nuevo servicio y verifica `/api/health`, login, operaciones de claves/versiones, validación y rutas remotas en un entorno de prueba. Sólo después de verificarlo cambia el frontend/orígenes o el dominio; no se incluye aquí ningún despliegue ni cambio de tráfico.
