<?php
declare(strict_types=1);

require_once dirname(__DIR__) . '/app/bootstrap.php';

configureResponseHeaders();
$path = requestPath();
if (str_starts_with($path, '/api/')) {
    header('Cache-Control: no-store');
}

try {
    requiredConfiguration();
    handleCors();
    $method = requestMethod();

    if (in_array($path, ['/', '/index.html'], true) && $method === 'GET') {
        header('Content-Type: text/html; charset=utf-8');
        readfile(__DIR__ . '/index.html');
        exit;
    }

    if ($path === '/api/health' && $method === 'GET') {
        respondJson(['ok' => true, 'service' => 'unknown-team-admin']);
    }

    if ($path === '/api/auth/login' && $method === 'POST') {
        adminLogin();
    }
    if ($path === '/api/auth/session' && $method === 'GET') {
        adminSessionResponse();
    }
    if ($path === '/api/auth/logout' && $method === 'POST') {
        adminLogout();
    }

    if ($path === '/api/panel-users' && $method === 'GET') {
        requireOwner();
        $accountType = isset($_GET['type']) ? scalarString($_GET['type']) : null;
        if ($accountType !== null && !in_array($accountType, ['reseller', 'owner_delegate'], true)) {
            failRequest(400, 'Tipo de cuenta inválido.');
        }
        respondJson(rpc('admin_list_panel_users', adminArgs(['p_account_type' => $accountType])));
    }
    if ($path === '/api/panel-users' && $method === 'POST') {
        rateLimit('write', 30, 60);
        requireOwner();
        $body = requestJson();
        $username = trim(scalarString($body['username'] ?? ''));
        $password = $body['password'] ?? null;
        $accountType = scalarString($body['accountType'] ?? '');
        if (preg_match('/^[A-Za-z0-9][A-Za-z0-9._-]{2,31}$/', $username) !== 1) {
            failRequest(400, 'El usuario debe tener 3–32 caracteres: letras, números, punto, guion o guion bajo.');
        }
        if (!is_string($password) || strlen($password) < 12 || strlen($password) > 128) {
            failRequest(400, 'La contraseña debe tener entre 12 y 128 caracteres.');
        }
        if (!in_array($accountType, ['reseller', 'owner_delegate'], true)) {
            failRequest(400, 'Tipo de cuenta inválido.');
        }
        $permissions = normalizePanelPermissions($body['permissions'] ?? [], $accountType);
        $passwordHash = password_hash($password, PASSWORD_DEFAULT);
        if (!is_string($passwordHash)) {
            throw new RuntimeException('No se pudo proteger la contraseña.');
        }
        $result = rpc('admin_create_panel_user', adminArgs([
            'p_username' => $username,
            'p_account_type' => $accountType,
            'p_password_hash' => $passwordHash,
            'p_permissions' => $permissions,
        ]));
        respondJson(validationObject($result), 201);
    }
    if (preg_match('#^/api/panel-users/([^/]+)$#', $path, $match) === 1 && $method === 'PATCH') {
        rateLimit('write', 30, 60);
        requireOwner();
        if (!validUuid($match[1])) {
            failRequest(400, 'Identificador inválido.');
        }
        $body = requestJson();
        $permissions = array_key_exists('permissions', $body)
            ? normalizePanelPermissions($body['permissions'], 'owner_delegate')
            : null;
        $active = $body['active'] ?? null;
        if ($active !== null && !is_bool($active)) {
            failRequest(400, 'active debe ser booleano.');
        }
        $passwordHash = null;
        if (array_key_exists('password', $body)) {
            $password = $body['password'];
            if (!is_string($password) || strlen($password) < 12 || strlen($password) > 128) {
                failRequest(400, 'La contraseña debe tener entre 12 y 128 caracteres.');
            }
            $passwordHash = password_hash($password, PASSWORD_DEFAULT);
            if (!is_string($passwordHash)) {
                throw new RuntimeException('No se pudo proteger la contraseña.');
            }
        }
        if ($permissions === null && $active === null && $passwordHash === null) {
            failRequest(400, 'Debes cambiar permisos, estado o contraseña.');
        }
        respondJson(rpc('admin_update_panel_user', adminArgs([
            'p_user_id' => $match[1],
            'p_permissions' => $permissions,
            'p_active' => $active,
            'p_password_hash' => $passwordHash,
        ])));
    }

    if ($path === '/api/stats' && $method === 'GET') {
        requirePermission('stats.view');
        respondJson(rpc('admin_panel_statistics', adminArgs()));
    }

    if ($path === '/api/dashboard' && $method === 'GET') {
        requirePermission('dashboard.view');
        respondJson(rpc('admin_dashboard', adminArgs()));
    }
    if ($path === '/api/keys' && $method === 'GET') {
        requirePermission('keys.view');
        respondJson(rpc('admin_list_keys', adminArgs()));
    }
    if ($path === '/api/events' && $method === 'GET') {
        requirePermission('activity.view');
        $requested = $_GET['limit'] ?? null;
        $limit = is_numeric($requested) ? (int) $requested : 100;
        if ($limit === 0) {
            $limit = 100;
        }
        $limit = min(max($limit, 1), 250);
        respondJson(rpc('admin_recent_events', adminArgs(['p_limit' => $limit])));
    }
    if ($path === '/api/client/cs2/policy' && $method === 'GET') {
        $versionCode = safeInteger($_GET['versionCode'] ?? null);
        if ($versionCode === null || $versionCode < 0) {
            failRequest(400, 'versionCode inválido.');
        }
        respondJson(validationObject(rpc('get_cs2_update_policy', ['p_version_code' => $versionCode])));
    }
    if ($path === '/api/versions' && $method === 'GET') {
        requirePermission('versions.view');
        respondJson(rpc('admin_list_app_versions', adminArgs()));
    }
    if ($path === '/api/versions' && $method === 'POST') {
        rateLimit('write', 30, 60);
        requirePermission('versions.manage');
        $body = requestJson();
        $version = trim((string) ($body['version'] ?? ''));
        $versionCode = safeInteger($body['versionCode'] ?? null);
        $minimumCode = safeInteger($body['minimumSupportedCode'] ?? 0);
        if (preg_match('/^\d+\.\d+\.\d+$/', $version) !== 1 || $versionCode === null || $versionCode < 0 || $minimumCode === null || $minimumCode < 0) {
            failRequest(400, 'Versión o código inválido.');
        }
        $result = rpc('admin_upsert_app_version', adminArgs([
            'p_version' => $version,
            'p_version_code' => $versionCode,
            'p_enabled' => ($body['enabled'] ?? true) !== false,
            'p_minimum_supported_code' => $minimumCode,
            'p_download_url' => substr(scalarString($body['downloadUrl'] ?? ''), 0, 2048),
            'p_updater_url' => substr(scalarString($body['updaterUrl'] ?? ''), 0, 2048),
            'p_sha256' => scalarString($body['sha256'] ?? ''),
            'p_updater_sha256' => scalarString($body['updaterSha256'] ?? ''),
            'p_notes' => substr(scalarString($body['notes'] ?? ''), 0, 1000),
        ]));
        respondJson($result, 201);
    }
    if (preg_match('#^/api/versions/([^/]+)$#', $path, $match) === 1 && $method === 'PATCH') {
        rateLimit('write', 30, 60);
        requirePermission('versions.manage');
        if (!validUuid($match[1])) {
            failRequest(400, 'Identificador inválido.');
        }
        $body = requestJson();
        if (!is_bool($body['enabled'] ?? null)) {
            failRequest(400, 'enabled debe ser booleano.');
        }
        respondJson(rpc('admin_set_app_version_enabled', adminArgs(['p_id' => $match[1], 'p_enabled' => $body['enabled']])));
    }

    if ($path === '/api/keys' && $method === 'POST') {
        rateLimit('write', 30, 60);
        requirePermission('keys.create');
        $body = requestJson();
        $productInput = scalarString($body['product'] ?? '');
        $product = strtoupper(trim($productInput !== '' ? $productInput : 'REMOTE'));
        $prefixMap = ['CS2' => 'CS2', 'ROBLOX' => 'ROBLOX', 'FORNITE' => 'FORNITE', 'REMOTE' => 'UNKNOWN', 'PROXY' => 'PROXY'];
        if (!isset($prefixMap[$product])) {
            failRequest(400, 'Producto no permitido.');
        }
        $quantity = array_key_exists('quantity', $body) ? safeInteger($body['quantity']) : 1;
        if ($quantity === null || $quantity < 1 || $quantity > 50) {
            failRequest(400, 'La cantidad debe ser un entero entre 1 y 50.');
        }
        $prefixInput = scalarString($body['prefix'] ?? '');
        $prefix = $prefixInput !== '' ? $prefixInput : $prefixMap[$product];
        $codes = [];
        for ($i = 0; $i < $quantity; $i++) {
            $codes[] = createKeyCode($prefix);
        }
        $result = rpc('admin_create_keys', adminArgs([
            'p_product' => $product,
            'p_key_codes' => $codes,
            'p_duration_days' => normalizeDuration($body['durationDays'] ?? null),
        ]));
        $keys = is_array($result) && array_is_list($result) ? $result : [];
        if (count($keys) !== $quantity) {
            throw new RuntimeException('La base de datos devolvió una cantidad inesperada de keys.');
        }
        respondJson($quantity === 1 ? $keys[0] : ['keys' => $keys], 201);
    }
    if (preg_match('#^/api/keys/([^/]+)$#', $path, $match) === 1 && $method === 'PATCH') {
        rateLimit('write', 30, 60);
        requirePermission('keys.manage');
        if (!validUuid($match[1])) {
            failRequest(400, 'Identificador inválido.');
        }
        $body = requestJson();
        $rawExtraDays = $body['extraDays'] ?? 0;
        $extraDays = ($rawExtraDays === '' || $rawExtraDays === null) ? 0 : safeInteger($rawExtraDays);
        if ($extraDays === null || $extraDays < 0 || $extraDays > 3650) {
            failRequest(400, 'Los días adicionales deben ser un entero entre 0 y 3650.');
        }
        $status = in_array($body['status'] ?? null, ['active', 'suspended', 'revoked'], true) ? $body['status'] : null;
        $expiresAt = null;
        if (!empty($body['expiresAt'])) {
            if (!is_string($body['expiresAt'])) {
                failRequest(400, 'Fecha de vencimiento inválida.');
            }
            try {
                $expiresAt = (new DateTimeImmutable($body['expiresAt']))->format(DateTimeInterface::ATOM);
            } catch (Throwable) {
                failRequest(400, 'Fecha de vencimiento inválida.');
            }
        }
        respondJson(rpc('admin_update_key', adminArgs([
            'p_key_id' => $match[1],
            'p_status' => $status,
            'p_expires_at' => $expiresAt,
            'p_extra_days' => $extraDays,
        ])));
    }
    if (preg_match('#^/api/keys/([^/]+)/reset-device$#', $path, $match) === 1 && $method === 'POST') {
        rateLimit('write', 30, 60);
        requirePermission('keys.reset_device');
        if (!validUuid($match[1])) {
            failRequest(400, 'Identificador inválido.');
        }
        respondJson(rpc('admin_reset_device', adminArgs(['p_key_id' => $match[1]])));
    }

    if ($path === '/api/validate' && $method === 'POST') {
        rateLimit('validation', 60, 60);
        $body = requestJson();
        $productInput = scalarString($body['product'] ?? '');
        $product = strtoupper(trim($productInput !== '' ? $productInput : 'ROBLOX'));
        $keyCode = strtoupper(trim(scalarString($body['keyCode'] ?? '')));
        $suppliedFingerprint = trim(scalarString($body['deviceFingerprint'] ?? ''));
        $remoteBinding = $product === 'REMOTE' ? requestRemoteBinding() : null;
        $fingerprint = $remoteBinding['fingerprint'] ?? $suppliedFingerprint;
        $label = $remoteBinding['deviceLabel'] ?? (substr(trim(scalarString($body['deviceLabel'] ?? '')), 0, 120) ?: null);
        if (!in_array($product, ['CS2', 'ROBLOX', 'FORNITE', 'REMOTE', 'PROXY'], true)) {
            respondJson(['valid' => false, 'reason' => 'unsupported_product'], 400);
        }
        if (preg_match('/^[A-Z0-9-]{12,64}$/', $keyCode) !== 1 || ($product === 'REMOTE' && $remoteBinding === null)
            || preg_match('/^[A-Za-z0-9:._-]{8,256}$/', $fingerprint) !== 1) {
            respondJson(['valid' => false, 'reason' => 'invalid_request'], 400);
        }
        $result = rpc('validate_access_key', [
            'p_product' => $product,
            'p_key_code' => $keyCode,
            'p_device_fingerprint' => $fingerprint,
            'p_device_label' => $label,
        ]);
        respondJson(validationObject($result));
    }

    if ($path === '/api/remote/status' && $method === 'GET') {
        requireRemoteAccess();
        respondJson(remoteAgentRequest('/remote/status'));
    }
    if ($path === '/api/remote/pair' && $method === 'POST') {
        rateLimit('write', 30, 60);
        requireRemoteAccess();
        $body = requestJson();
        respondJson(remoteAgentRequest('/remote/pair', [
            'method' => 'POST',
            'body' => json_encode([
                'host' => validRemoteHost($body['host'] ?? ''),
                'pairingPort' => validPort($body['pairingPort'] ?? null, 'Puerto de emparejamiento'),
                'pairingCode' => remotePairingCode($body['pairingCode'] ?? ''),
            ], JSON_FLAGS | JSON_THROW_ON_ERROR),
        ]));
    }
    if (in_array($path, ['/api/remote/connect', '/api/remote/disconnect'], true) && $method === 'POST') {
        rateLimit('write', 30, 60);
        requireRemoteAccess();
        $body = requestJson();
        $endpoint = $path === '/api/remote/connect' ? 'connect' : 'disconnect';
        respondJson(remoteAgentRequest('/remote/' . $endpoint, [
            'method' => 'POST',
            'body' => json_encode([
                'host' => validRemoteHost($body['host'] ?? ''),
                'connectPort' => validPort($body['connectPort'] ?? null, 'Puerto de conexión'),
            ], JSON_FLAGS | JSON_THROW_ON_ERROR),
        ]));
    }

    if ($path === '/auth/challenge' && $method === 'POST') {
        rateLimit('validation', 60, 60);
        respondJson(['nonce' => bin2hex(random_bytes(24))]);
    }
    if ($path === '/auth/activate' && $method === 'POST') {
        rateLimit('validation', 60, 60);
        $body = requestJson();
        $keyCode = strtoupper(trim(scalarString($body['license_key'] ?? '')));
        if (preg_match('/^[A-Z0-9-]{12,64}$/', $keyCode) !== 1) {
            respondJson(['detail' => 'La key PROXY no es válida.'], 401);
        }
        $result = rpc('validate_access_key', [
            'p_product' => 'PROXY',
            'p_key_code' => $keyCode,
            'p_device_fingerprint' => compatFingerprint($body['fingerprint_inputs'] ?? null),
            'p_device_label' => 'PROXY · ANDROID',
        ]);
        $validation = validationObject($result);
        if (empty($validation['valid'])) {
            $error = compatError($validation);
            respondJson($error['body'], $error['status']);
        }
        issueCompatTokens($validation, $keyCode);
    }
    if ($path === '/auth/refresh' && $method === 'POST') {
        rateLimit('validation', 60, 60);
        $body = requestJson();
        $token = compatTokenPayload($body['refresh_token'] ?? null);
        $keyCode = strtoupper(trim(scalarString($token['key'] ?? '')));
        if ($keyCode === '') {
            respondJson(['detail' => 'La sesión de key expiró.'], 401);
        }
        $result = rpc('validate_access_key', [
            'p_product' => 'PROXY',
            'p_key_code' => $keyCode,
            'p_device_fingerprint' => compatFingerprint($body['fingerprint_inputs'] ?? null),
            'p_device_label' => 'PROXY · ANDROID',
        ]);
        $validation = validationObject($result);
        if (empty($validation['valid'])) {
            $error = compatError($validation);
            respondJson($error['body'], $error['status']);
        }
        issueCompatTokens($validation, $keyCode);
    }

    failRequest(404, 'Ruta no encontrada.');
} catch (Throwable $error) {
    handleException($error);
}

function scalarString(mixed $value): string
{
    return is_scalar($value) ? (string) $value : '';
}
