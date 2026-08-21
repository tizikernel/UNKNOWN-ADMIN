# Key Admin Console

Aplicación independiente para administrar claves temporales de acceso. Cada clave se vincula en su primera validación a un único identificador de dispositivo. El administrador puede resetear el vínculo, añadir días, editar notas, suspender o revocar claves; todas las acciones se registran.

## Variables requeridas

| Variable | Uso |
| --- | --- |
| `SUPABASE_URL` | URL del proyecto nuevo de Supabase. |
| `SUPABASE_ANON_KEY` | Clave pública del proyecto nuevo. |
| `ADMIN_PASSWORD` | Contraseña administrativa de 16 o más caracteres. Debe coincidir con el valor configurado en la tabla de secretos mediante la migración de configuración. |

## Ejecución local

```bash
npm install
cp .env.example .env
npm run dev
```

El endpoint `POST /api/validate` es el punto de integración de clientes. Recibe `keyCode`, `deviceFingerprint` y `deviceLabel`; una vez registrada, la clave solo es válida para la misma huella hasta que un administrador la restablece.
