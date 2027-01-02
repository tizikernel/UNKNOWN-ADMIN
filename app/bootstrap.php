<?php
declare(strict_types=1);

final class HttpException extends RuntimeException
{
    public function __construct(public readonly int $status, string $message, public readonly array $payload = [])
    {
        parent::__construct($message);
    }
}

const ADMIN_SESSION_TTL = 28800;
const JSON_FLAGS = JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE;

function envValue(string $name, string $default = ''): string
{
    $value = getenv($name);
    return $value === false ? $default : trim((string) $value);
}

function isProduction(): bool
{
    return in_array(envValue('APP_ENV', envValue('NODE_ENV')), ['production', 'prod'], true) || strtolower(envValue('RENDER')) === 'true';
}

function requestId(): string
{
    static $id = null;
    if ($id === null) {
        $id = sprintf('%08x-%04x-4%03x-%04x-%012x', random_int(0, 0xffffffff), random_int(0, 0xffff), random_int(0, 0x0fff), random_int(0, 0x3fff) | 0x8000, random_int(0, 0xffffffffffff));
    }
    return $id;
}

function respondJson(mixed $data, int $status = 200): never
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode($data, JSON_FLAGS | JSON_THROW_ON_ERROR);
    exit;
}

function failRequest(int $status, string $message, array $payload = []): never
{
    throw new HttpException($status, $message, $payload);
}

function normalizedOrigin(string $value, string $label): string
{
    $value = rtrim(trim($value), '/');
    if ($value === '') {
        return '';
    }
    $parts = parse_url($value);
    if (!is_array($parts) || !isset($parts['scheme'], $parts['host']) || !in_array(strtolower($parts['scheme']), ['http', 'https'], true)
        || isset($parts['user']) || isset($parts['pass']) || isset($parts['query']) || isset($parts['fragment'])
        || (isset($parts['path']) && $parts['path'] !== '' && $parts['path'] !== '/')) {
        throw new RuntimeException($label . ' inválido.');
    }
    $port = isset($parts['port']) ? ':' . $parts['port'] : '';
    $host = strtolower($parts['host']);
    if (str_contains($host, ':') && !str_starts_with($host, '[')) {
        $host = '[' . $host . ']';
    }
    return strtolower($parts['scheme']) . '://' . $host . $port;
}

function allowedOrigins(): array
{
    static $origins = null;
    if ($origins !== null) {
        return $origins;
    }
    $values = [
        envValue('FRONTEND_ORIGIN'),
        envValue('REMOTE_ORIGIN'),
        'https://tizikernel.github.io',
        'https://remote-ios.surge.sh',
        'https://remote-android.surge.sh',
        'https://8000-iua6cvo6y7ekl6iahxnpz-206d3676.us5.manus.computer',
        envValue('REMOTE_LOGIN_ORIGIN'),
    ];
    foreach (explode(',', envValue('REMOTE_LOGIN_ORIGINS')) as $origin) {
        $values[] = trim($origin);
    }
    $origins = [];
    foreach ($values as $value) {
        if ($value !== '') {
            $origins[] = normalizedOrigin($value, 'REMOTE_LOGIN_ORIGINS');
        }
    }
    return array_values(array_unique($origins));
}

function configureResponseHeaders(): void
{
    header_remove('X-Powered-By');
    header('X-Request-ID: ' . requestId());
    header('X-Content-Type-Options: nosniff');
    header('X-Frame-Options: DENY');
    header('Referrer-Policy: no-referrer');
    header('X-DNS-Prefetch-Control: off');
    header('X-Download-Options: noopen');
    header('X-Permitted-Cross-Domain-Policies: none');
    header('X-XSS-Protection: 0');
    header('Cross-Origin-Opener-Policy: same-origin');
    header('Cross-Origin-Resource-Policy: same-origin');
    header('Origin-Agent-Cluster: ?1');
    header('Permissions-Policy: camera=(), microphone=(), geolocation=()');
    if (isProduction() && requestProtocol() === 'https') {
        header('Strict-Transport-Security: max-age=31536000');
    }
    header('Content-Security-Policy: default-src \'self\'; base-uri \'self\'; object-src \'none\'; frame-ancestors \'none\'; form-action \'self\'; script-src \'self\'; img-src \'self\' data:; style-src \'self\' \'unsafe-inline\' https://fonts.googleapis.com; font-src \'self\' https://fonts.gstatic.com; connect-src \'self\' ' . implode(' ', array_map(static fn (string $origin): string => $origin, allowedOrigins())));
}

function requestOrigin(): string
{
    return trim((string) ($_SERVER['HTTP_ORIGIN'] ?? ''));
}

function requestProtocol(): string
{
    $forwarded = strtolower(trim(explode(',', (string) ($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? ''))[0]));
    if (strtolower(envValue('RENDER')) === 'true' && in_array($forwarded, ['http', 'https'], true)) {
        return $forwarded;
    }
    return (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') ? 'https' : 'http';
}

function originIsAllowed(string $origin): bool
{
    if ($origin === '') {
        return true;
    }
    try {
        $normalized = normalizedOrigin($origin, 'Origin');
    } catch (Throwable) {
        return false;
    }
    $host = strtolower((string) ($_SERVER['HTTP_HOST'] ?? ''));
    $sameOrigin = requestProtocol() . '://' . $host;
    return hash_equals($sameOrigin, $normalized) || in_array($normalized, allowedOrigins(), true);
}

function handleCors(): void
{
    $origin = requestOrigin();
    if ($origin === '') {
        return;
    }
    if (!originIsAllowed($origin)) {
        failRequest(403, 'Origen no permitido.');
    }
    header('Access-Control-Allow-Origin: ' . $origin);
    header('Access-Control-Allow-Credentials: true');
    header('Access-Control-Allow-Headers: Authorization, Content-Type, X-CSRF-Token, X-Remote-Key, X-Remote-Device');
    header('Access-Control-Allow-Methods: GET, POST, PATCH, OPTIONS');
    header('Vary: Origin', false);
    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'OPTIONS') {
        http_response_code(204);
        exit;
    }
}

function requireTrustedOrigin(): void
{
    $origin = requestOrigin();
    if ($origin !== '' && !originIsAllowed($origin)) {
        failRequest(403, 'Origen no permitido.');
    }
}

function requestMethod(): string
{
    return strtoupper((string) ($_SERVER['REQUEST_METHOD'] ?? 'GET'));
}

function requestPath(): string
{
    $path = parse_url((string) ($_SERVER['REQUEST_URI'] ?? '/'), PHP_URL_PATH);
    return is_string($path) && $path !== '' ? $path : '/';
}

function requestQuery(): array
{
    return $_GET;
}

function requestJson(): array
{
    static $body = null;
    if ($body !== null) {
        return $body;
    }
    $raw = file_get_contents('php://input');
    if ($raw === false || $raw === '') {
        return $body = [];
    }
    if (strlen($raw) > 16384) {
        failRequest(413, 'La solicitud es demasiado grande.');
    }
    $contentType = strtolower(trim(explode(';', (string) ($_SERVER['CONTENT_TYPE'] ?? ''))[0]));
    if ($contentType !== 'application/json') {
        return $body = [];
    }
    try {
        $decoded = json_decode($raw, true, 64, JSON_THROW_ON_ERROR);
    } catch (JsonException) {
        failRequest(400, 'JSON inválido.');
    }
    if (!is_array($decoded)) {
        failRequest(400, 'El cuerpo debe ser un objeto JSON.');
    }
    return $body = $decoded;
}

function requiredConfiguration(): void
{
    $missing = [];
    foreach (['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'ADMIN_PASSWORD'] as $key) {
        if (envValue($key) === '') {
            $missing[] = $key;
        }
    }
    if ($missing !== []) {
        throw new RuntimeException('Faltan variables de entorno requeridas: ' . implode(', ', $missing));
    }
    if (strlen(envValue('ADMIN_PASSWORD')) < 16) {
        throw new RuntimeException('ADMIN_PASSWORD debe contener al menos 16 caracteres.');
    }
    $supabase = parse_url(envValue('SUPABASE_URL'));
    if (!is_array($supabase) || !isset($supabase['scheme'], $supabase['host']) || !in_array(strtolower($supabase['scheme']), ['http', 'https'], true)) {
        throw new RuntimeException('SUPABASE_URL inválida.');
    }
    allowedOrigins();
}

function bearerToken(): string
{
    $authorization = trim((string) ($_SERVER['HTTP_AUTHORIZATION'] ?? ''));
    return str_starts_with($authorization, 'Bearer ') ? trim(substr($authorization, 7)) : '';
}

function usesBearer(): bool
{
    return bearerToken() !== '';
}

function startAdminSession(): void
{
    if (session_status() === PHP_SESSION_ACTIVE) {
        return;
    }
    ini_set('session.use_strict_mode', '1');
    ini_set('session.use_only_cookies', '1');
    ini_set('session.gc_maxlifetime', (string) ADMIN_SESSION_TTL);
    session_name('unknown_team_admin');
    $frontendOrigin = envValue('FRONTEND_ORIGIN');
    $secureCookie = isProduction() || $frontendOrigin !== '';
    session_set_cookie_params([
        'lifetime' => ADMIN_SESSION_TTL,
        'path' => '/',
        'secure' => $secureCookie,
        'httponly' => true,
        'samesite' => $frontendOrigin !== '' ? 'None' : 'Lax',
    ]);
    $token = bearerToken();
    if ($token !== '' && preg_match('/^[A-Za-z0-9,-]{16,256}$/', $token)) {
        session_id($token);
    }
    session_start();
}

function adminLogin(): never
{
    rateLimit('login', 10, 900);
    requireTrustedOrigin();
    $body = requestJson();
    $password = $body['password'] ?? '';
    $username = trim(scalarString($body['username'] ?? ''));
    $expected = envValue('ADMIN_PASSWORD');
    $isOwner = is_string($password) && $expected !== '' && strlen($password) === strlen($expected)
        && hash_equals($expected, $password) && ($username === '' || strtolower($username) === 'unknown team admin');
    $identity = ['userId' => '', 'username' => 'UNKNOWN TEAM Admin', 'role' => 'owner', 'permissions' => panelPermissionCatalog()];
    if (!$isOwner) {
        if (!is_string($password) || $password === '' || preg_match('/^[A-Za-z0-9][A-Za-z0-9._-]{2,31}$/', $username) !== 1) {
            failRequest(401, 'Usuario o contraseña incorrectos.');
        }
        $user = validationObject(rpc('admin_find_panel_user', adminArgs(['p_username' => $username])));
        if (empty($user['active']) || !is_string($user['password_hash'] ?? null) || !password_verify($password, $user['password_hash'])) {
            failRequest(401, 'Usuario o contraseña incorrectos.');
        }
        $role = scalarString($user['account_type'] ?? '');
        if (!in_array($role, ['reseller', 'owner_delegate'], true)) {
            failRequest(401, 'Usuario o contraseña incorrectos.');
        }
        $identity = [
            'userId' => (string) ($user['id'] ?? ''),
            'username' => (string) ($user['username'] ?? $username),
            'role' => $role,
            'permissions' => normalizePanelPermissions($user['permissions'] ?? [], $role),
        ];
        if (!validUuid($identity['userId'])) {
            failRequest(401, 'Usuario o contraseña incorrectos.');
        }
    }
    startAdminSession();
    session_regenerate_id(true);
    $_SESSION = [
        'admin_expires_at' => time() + ADMIN_SESSION_TTL,
        'csrf_token' => rtrim(strtr(base64_encode(random_bytes(32)), '+/', '-_'), '='),
        'admin_user_id' => $identity['userId'],
        'admin_username' => $identity['username'],
        'admin_role' => $identity['role'],
        'admin_permissions' => $identity['permissions'],
    ];
    respondJson([
        'ok' => true,
        'csrfToken' => $_SESSION['csrf_token'],
        'sessionToken' => session_id(),
        'username' => $_SESSION['admin_username'],
        'role' => $_SESSION['admin_role'],
        'permissions' => $_SESSION['admin_permissions'],
    ]);
}

function requireAdmin(): void
{
    startAdminSession();
    $expiresAt = (int) ($_SESSION['admin_expires_at'] ?? 0);
    $csrf = (string) ($_SESSION['csrf_token'] ?? '');
    if ($expiresAt < time() || $csrf === '') {
        $_SESSION = [];
        failRequest(401, 'Sesión de administrador requerida.');
    }
    $userId = (string) ($_SESSION['admin_user_id'] ?? '');
    if ($userId !== '') {
        $user = validationObject(rpc('admin_get_panel_user_session', adminArgs(['p_user_id' => $userId])));
        if (empty($user['active'])) {
            $_SESSION = [];
            failRequest(401, 'La cuenta fue desactivada.');
        }
        $role = scalarString($user['account_type'] ?? '');
        if (!in_array($role, ['reseller', 'owner_delegate'], true)) {
            $_SESSION = [];
            failRequest(401, 'La cuenta no es válida.');
        }
        $_SESSION['admin_username'] = (string) ($user['username'] ?? '');
        $_SESSION['admin_role'] = $role;
        $_SESSION['admin_permissions'] = normalizePanelPermissions($user['permissions'] ?? [], $role);
    }
    if (in_array(requestMethod(), ['POST', 'PATCH', 'PUT', 'DELETE'], true) && !usesBearer()) {
        $supplied = (string) ($_SERVER['HTTP_X_CSRF_TOKEN'] ?? '');
        if ($supplied === '' || !hash_equals($csrf, $supplied)) {
            failRequest(403, 'Token CSRF requerido.');
        }
    }
}

function adminSessionResponse(): never
{
    requireTrustedOrigin();
    requireAdmin();
    respondJson([
        'ok' => true,
        'csrfToken' => (string) $_SESSION['csrf_token'],
        'username' => (string) ($_SESSION['admin_username'] ?? 'UNKNOWN TEAM Admin'),
        'role' => (string) ($_SESSION['admin_role'] ?? 'owner'),
        'permissions' => (array) ($_SESSION['admin_permissions'] ?? panelPermissionCatalog()),
    ]);
}

function adminLogout(): never
{
    requireTrustedOrigin();
    startAdminSession();
    $_SESSION = [];
    if (ini_get('session.use_cookies')) {
        $params = session_get_cookie_params();
        setcookie(session_name(), '', [
            'expires' => time() - 42000,
            'path' => $params['path'],
            'domain' => $params['domain'],
            'secure' => $params['secure'],
            'httponly' => $params['httponly'],
            'samesite' => $params['samesite'] ?: 'Lax',
        ]);
    }
    session_destroy();
    respondJson(['ok' => true]);
}

function clientIpFromServer(array $server, ?int $trustedProxyHops = null): ?string
{
    if ($trustedProxyHops === null) {
        $trustedProxyHops = strtolower(envValue('RENDER')) === 'true' ? 1 : max(0, (int) envValue('TRUST_PROXY_HOPS', '0'));
    }
    $ip = trim((string) ($server['REMOTE_ADDR'] ?? ''));
    if ($trustedProxyHops > 0) {
        $forwarded = trim((string) ($server['HTTP_X_FORWARDED_FOR'] ?? ''));
        $chain = array_values(array_filter(array_map('trim', explode(',', $forwarded)), static fn (string $part): bool => $part !== ''));
        if (count($chain) >= $trustedProxyHops) {
            $index = count($chain) - $trustedProxyHops;
            $ip = $chain[$index] ?? '';
        } else {
            return null;
        }
    }
    return normalizeClientIp($ip);
}

function normalizeClientIp(mixed $value): ?string
{
    $ip = strtolower(trim((string) ($value ?? '')));
    if ($ip === '') {
        return null;
    }
    if (str_starts_with($ip, '[') && str_ends_with($ip, ']')) {
        $ip = substr($ip, 1, -1);
    }
    $packed = @inet_pton($ip);
    if ($packed === false) {
        return null;
    }
    if (strlen($packed) === 16 && substr($packed, 0, 12) === str_repeat("\0", 10) . "\xff\xff") {
        return inet_ntop(substr($packed, 12)) ?: null;
    }
    $canonical = inet_ntop($packed);
    return $canonical === false ? null : strtolower($canonical);
}

function remoteBindingFromServer(array $server): ?array
{
    $clientIp = clientIpFromServer($server);
    if ($clientIp === null) {
        return null;
    }
    return [
        'clientIp' => $clientIp,
        'fingerprint' => 'remote-ip:' . $clientIp,
        'deviceLabel' => 'REMOTE ANDROID · IP: ' . $clientIp,
    ];
}

function requestRemoteBinding(): ?array
{
    return remoteBindingFromServer($_SERVER);
}

function rateLimit(string $bucket, int $limit, int $windowSeconds): void
{
    $ip = clientIpFromServer($_SERVER) ?? 'unknown';
    $directory = envValue('RATE_LIMIT_DIRECTORY', rtrim(sys_get_temp_dir(), DIRECTORY_SEPARATOR) . DIRECTORY_SEPARATOR . 'unknown-admin-rate-limits');
    if (!is_dir($directory) && !@mkdir($directory, 0700, true) && !is_dir($directory)) {
        throw new RuntimeException('No se pudo inicializar el limitador de solicitudes.');
    }
    $file = $directory . DIRECTORY_SEPARATOR . hash('sha256', $bucket . '|' . $ip) . '.json';
    $handle = @fopen($file, 'c+');
    if ($handle === false) {
        throw new RuntimeException('No se pudo inicializar el limitador de solicitudes.');
    }
    try {
        if (!flock($handle, LOCK_EX)) {
            throw new RuntimeException('No se pudo bloquear el limitador de solicitudes.');
        }
        $contents = stream_get_contents($handle);
        $timestamps = json_decode($contents ?: '[]', true);
        if (!is_array($timestamps)) {
            $timestamps = [];
        }
        $now = time();
        $timestamps = array_values(array_filter($timestamps, static fn ($value): bool => is_int($value) && $value > $now - $windowSeconds));
        if (count($timestamps) >= $limit) {
            failRequest(429, $bucket === 'login' ? 'Demasiados intentos. Intenta de nuevo más tarde.' : ($bucket === 'validation' ? 'Demasiadas validaciones. Intenta de nuevo más tarde.' : 'Demasiadas operaciones. Intenta de nuevo más tarde.'));
        }
        $timestamps[] = $now;
        ftruncate($handle, 0);
        rewind($handle);
        fwrite($handle, json_encode($timestamps, JSON_THROW_ON_ERROR));
        fflush($handle);
        flock($handle, LOCK_UN);
    } finally {
        fclose($handle);
    }
}

function rpc(string $name, array $args = []): mixed
{
    $baseUrl = rtrim(envValue('SUPABASE_URL'), '/');
    $apiKey = envValue('SUPABASE_ANON_KEY');
    if ($baseUrl === '' || $apiKey === '') {
        throw new RuntimeException('La configuración de Supabase está incompleta.');
    }
    $url = $baseUrl . '/rest/v1/rpc/' . rawurlencode($name);
    $payload = json_encode($args, JSON_FLAGS | JSON_THROW_ON_ERROR);
    $curl = curl_init($url);
    if ($curl === false) {
        throw new RuntimeException('No se pudo preparar la llamada a Supabase.');
    }
    curl_setopt_array($curl, [
        CURLOPT_POST => true,
        CURLOPT_POSTFIELDS => $payload,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_CONNECTTIMEOUT => 5,
        CURLOPT_TIMEOUT => 15,
        CURLOPT_HTTPHEADER => [
            'apikey: ' . $apiKey,
            'Authorization: Bearer ' . $apiKey,
            'Content-Type: application/json',
            'Accept: application/json',
        ],
    ]);
    $response = curl_exec($curl);
    $status = (int) curl_getinfo($curl, CURLINFO_RESPONSE_CODE);
    $curlError = curl_error($curl);
    curl_close($curl);
    if ($response === false || $status < 200 || $status >= 300) {
        error_log(json_encode(['rpc' => $name, 'status' => $status, 'transport' => $response === false ? $curlError : null], JSON_FLAGS));
        throw new RuntimeException('La operación de base de datos no pudo completarse.');
    }
    if ($response === '') {
        return null;
    }
    try {
        return json_decode($response, true, 512, JSON_THROW_ON_ERROR);
    } catch (JsonException) {
        throw new RuntimeException('La respuesta de base de datos no es válida.');
    }
}

function adminArgs(array $args = []): array
{
    return array_merge(['p_admin_password' => envValue('ADMIN_PASSWORD')], $args);
}

function panelPermissionCatalog(): array
{
    return [
        'dashboard.view',
        'stats.view',
        'keys.view',
        'keys.create',
        'keys.manage',
        'keys.reset_device',
        'activity.view',
        'versions.view',
        'versions.manage',
        'products.view',
    ];
}

function normalizePanelPermissions(mixed $value, string $accountType): array
{
    if (!is_array($value) || !array_is_list($value)) {
        failRequest(403, 'Los permisos de la cuenta no son válidos.');
    }
    if ($accountType === 'reseller') {
        return [];
    }
    $allowed = panelPermissionCatalog();
    $permissions = [];
    foreach ($value as $permission) {
        if (!is_string($permission) || !in_array($permission, $allowed, true)) {
            failRequest(403, 'Los permisos de la cuenta no son válidos.');
        }
        if (!in_array($permission, $permissions, true)) {
            $permissions[] = $permission;
        }
    }
    if (in_array('keys.create', $permissions, true) || in_array('keys.manage', $permissions, true) || in_array('keys.reset_device', $permissions, true)) {
        $permissions[] = 'keys.view';
    }
    if (in_array('versions.manage', $permissions, true)) {
        $permissions[] = 'versions.view';
    }
    return array_values(array_unique($permissions));
}

function currentAdminRole(): string
{
    return (string) ($_SESSION['admin_role'] ?? 'owner');
}

function requireOwner(): void
{
    requireAdmin();
    if (currentAdminRole() !== 'owner') {
        failRequest(403, 'Esta operación está reservada al propietario.');
    }
}

function requirePermission(string $permission): void
{
    requireAdmin();
    if (currentAdminRole() === 'owner') {
        return;
    }
    $permissions = (array) ($_SESSION['admin_permissions'] ?? []);
    if (!in_array($permission, $permissions, true)) {
        failRequest(403, 'No tienes permiso para realizar esta operación.');
    }
}

function validationObject(mixed $result): array
{
    if (is_array($result) && array_is_list($result)) {
        return is_array($result[0] ?? null) ? $result[0] : [];
    }
    return is_array($result) ? $result : [];
}

function validUuid(mixed $value): bool
{
    return is_string($value) && preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i', $value) === 1;
}

function safeInteger(mixed $value): ?int
{
    if (is_int($value)) {
        return abs($value) <= 9007199254740991 ? $value : null;
    }
    if (is_float($value) && is_finite($value) && floor($value) === $value && abs($value) <= 9007199254740991) {
        return (int) $value;
    }
    if (is_string($value) && preg_match('/^-?\d+$/', $value)) {
        $number = filter_var($value, FILTER_VALIDATE_INT);
        return $number !== false && abs($number) <= 9007199254740991 ? $number : null;
    }
    return null;
}

function normalizeDuration(mixed $value): int
{
    $number = is_numeric($value) ? (float) $value : 0.0;
    $duration = (int) $number;
    if (floor($number) !== $number || !in_array($duration, [1, 7, 30], true)) {
      failRequest(400, 'La duración debe ser 1, 7 o 30 días.');
    }
    return $duration;
}

function createKeyCode(string $prefix = 'KAC'): string
{
    $normalized = strtoupper((string) preg_replace('/[^A-Z0-9]/i', '', $prefix));
    $normalized = substr($normalized, 0, 8);
    if ($normalized === '') {
        $normalized = 'KAC';
    }
    return $normalized . '-' . strtoupper(bin2hex(random_bytes(3))) . '-' . strtoupper(bin2hex(random_bytes(3))) . '-' . strtoupper(bin2hex(random_bytes(3)));
}

function validRemoteHost(mixed $value): string
{
    $host = trim((string) $value);
    if ($host === '' || strlen($host) > 120 || preg_match('/^[a-z0-9.:-]+$/i', $host) !== 1) {
        failRequest(400, 'Host remoto inválido.');
    }
    return $host;
}

function validPort(mixed $value, string $label): int
{
    $port = safeInteger($value);
    if ($port === null && is_numeric($value)) {
        $float = (float) $value;
        $port = floor($float) === $float ? (int) $float : null;
    }
    if ($port === null || $port < 1 || $port > 65535) {
        failRequest(400, $label . ' inválido.');
    }
    return $port;
}

function remotePairingCode(mixed $value): string
{
    $code = trim((string) $value);
    if (preg_match('/^\d{6}$/', $code) !== 1) {
        failRequest(400, 'El código de emparejamiento debe tener 6 dígitos.');
    }
    return $code;
}

function remoteAccessHeaders(): array
{
    return [
        'keyCode' => strtoupper(trim((string) ($_SERVER['HTTP_X_REMOTE_KEY'] ?? ''))),
        'fingerprint' => trim((string) ($_SERVER['HTTP_X_REMOTE_DEVICE'] ?? '')),
    ];
}

function requireRemoteAccess(): array
{
    $headers = remoteAccessHeaders();
    if (preg_match('/^[A-Z0-9-]{12,64}$/', $headers['keyCode']) !== 1 || preg_match('/^[A-Za-z0-9:._-]{8,256}$/', $headers['fingerprint']) !== 1) {
        failRequest(401, 'Key y dispositivo remoto requeridos.');
    }
    $result = rpc('validate_access_key', [
        'p_product' => strtoupper(envValue('REMOTE_ACCESS_PRODUCT', 'REMOTE')),
        'p_key_code' => $headers['keyCode'],
        'p_device_fingerprint' => $headers['fingerprint'],
        'p_device_label' => 'UNKNOWN REMOTE · CONEXIÓN',
    ]);
    $validation = validationObject($result);
    if (empty($validation['valid'])) {
        failRequest(403, 'La key no permite esta conexión remota.');
    }
    return $validation;
}

function remoteAgentRequest(string $path, array $options = []): array
{
    $baseUrl = rtrim(envValue('REMOTE_AGENT_URL'), '/');
    if ($baseUrl === '') {
        return ['configured' => false, 'connected' => false, 'message' => 'REMOTE_AGENT_URL no está configurado en Render.'];
    }
    $url = $baseUrl . $path;
    $curl = curl_init($url);
    if ($curl === false) {
        throw new RuntimeException('No se pudo preparar la llamada al agente remoto.');
    }
    $headers = ['Content-Type: application/json'];
    $token = envValue('REMOTE_AGENT_TOKEN');
    if ($token !== '') {
        $headers[] = 'Authorization: Bearer ' . $token;
    }
    curl_setopt_array($curl, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_CONNECTTIMEOUT => 5,
        CURLOPT_TIMEOUT => 8,
        CURLOPT_HTTPHEADER => $headers,
        CURLOPT_CUSTOMREQUEST => $options['method'] ?? 'GET',
    ]);
    if (isset($options['body'])) {
        curl_setopt($curl, CURLOPT_POSTFIELDS, $options['body']);
    }
    $response = curl_exec($curl);
    $status = (int) curl_getinfo($curl, CURLINFO_RESPONSE_CODE);
    curl_close($curl);
    if ($response === false || $status < 200 || $status >= 300) {
        throw new RuntimeException('El agente remoto rechazó la operación.');
    }
    $decoded = json_decode($response, true);
    return is_array($decoded) ? $decoded : [];
}

function compatToken(string $keyCode, string $kind = 'access'): string
{
    $encode = static fn (array $value): string => rtrim(strtr(base64_encode(json_encode($value, JSON_FLAGS | JSON_THROW_ON_ERROR)), '+/', '-_'), '=');
    $header = $encode(['alg' => 'none', 'typ' => 'JWT']);
    $payload = $encode(['sub' => 'proxy', 'kind' => $kind, 'key' => $keyCode, 'exp' => time() + 60 * 60 * 24 * 365]);
    return $header . '.' . $payload . '.compat';
}

function compatTokenPayload(mixed $token): ?array
{
    $parts = explode('.', (string) $token);
    if (count($parts) < 2) {
        return null;
    }
    $encoded = strtr($parts[1], '-_', '+/');
    $encoded .= str_repeat('=', (4 - strlen($encoded) % 4) % 4);
    $decoded = base64_decode($encoded, true);
    if ($decoded === false) {
        return null;
    }
    $payload = json_decode($decoded, true);
    return is_array($payload) ? $payload : null;
}

function compatFingerprint(mixed $value): string
{
    $input = is_array($value) ? $value : [];
    $androidId = trim((string) ($input['android_id'] ?? $input['ssaid'] ?? ''));
    if ($androidId !== '' && strtolower($androidId) !== 'unknown') {
        return hash('sha256', 'PROXY:' . strtolower($androidId));
    }
    $inputString = json_encode($input, JSON_FLAGS);
    $deviceKey = (string) ($input['device_pubkey'] ?? ($inputString !== false && $inputString !== '' ? $inputString : 'proxy-device'));
    return substr($deviceKey, 0, 256);
}

function compatError(array $validation): array
{
    $reason = (string) ($validation['reason'] ?? 'not_found');
    $status = in_array($reason, ['device_mismatch', 'device_already_bound'], true) ? 403 : (in_array($reason, ['expired', 'revoked', 'suspended'], true) ? 401 : 403);
    $detail = match ($reason) {
        'not_found' => 'La key PROXY no existe.',
        'device_mismatch', 'device_already_bound' => 'La key PROXY ya está vinculada a otro dispositivo.',
        'expired' => 'La key PROXY está vencida.',
        'revoked' => 'La key PROXY fue revocada.',
        'suspended' => 'La key PROXY está suspendida.',
        default => 'La key PROXY no es válida.',
    };
    return ['status' => $status, 'body' => ['detail' => $detail]];
}

function issueCompatTokens(array $validation, string $keyCode): never
{
    respondJson([
        'access_token' => compatToken($keyCode, 'access'),
        'refresh_token' => compatToken($keyCode, 'refresh'),
        'lease' => (string) ($validation['expires_at'] ?? ''),
        'tier' => 'proxy',
        'config_version' => 1,
    ]);
}

function handleException(Throwable $error): never
{
    if ($error instanceof HttpException) {
        $payload = $error->payload !== [] ? $error->payload : ['error' => $error->getMessage()];
        respondJson($payload, $error->status);
    }
    error_log(json_encode(['requestId' => requestId(), 'message' => $error->getMessage()], JSON_FLAGS));
    respondJson(['error' => 'No se pudo completar la solicitud.', 'requestId' => requestId()], 500);
}
