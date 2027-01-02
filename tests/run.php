<?php
declare(strict_types=1);

require_once dirname(__DIR__) . '/app/bootstrap.php';

$tests = 0;
$failures = [];
$assert = static function (bool $condition, string $message) use (&$tests, &$failures): void {
    $tests++;
    if (!$condition) {
        $failures[] = $message;
    }
};

$assert(normalizeClientIp('203.0.113.42') === '203.0.113.42', 'accepts IPv4');
$assert(normalizeClientIp('::ffff:203.0.113.42') === '203.0.113.42', 'normalizes IPv4-mapped IPv6');
$assert(normalizeClientIp('2001:0DB8:0:0:0:0:0:1') === '2001:db8::1', 'canonicalizes IPv6');
foreach ([null, '', 'unknown', '203.0.113.42, 10.0.0.1', '999.1.1.1'] as $invalidIp) {
    $assert(normalizeClientIp($invalidIp) === null, 'rejects invalid IP ' . var_export($invalidIp, true));
}
$assert(remoteBindingFromServer(['REMOTE_ADDR' => '::ffff:203.0.113.42'], 0) === [
    'clientIp' => '203.0.113.42',
    'fingerprint' => 'remote-ip:203.0.113.42',
    'deviceLabel' => 'REMOTE ANDROID · IP: 203.0.113.42',
], 'creates stable REMOTE binding from resolved address');
$assert(clientIpFromServer(['REMOTE_ADDR' => '203.0.113.42', 'HTTP_X_FORWARDED_FOR' => '198.51.100.77'], 0) === '203.0.113.42', 'does not trust forwarded header when proxy hops are disabled');
$assert(clientIpFromServer(['REMOTE_ADDR' => '10.0.0.1', 'HTTP_X_FORWARDED_FOR' => '198.51.100.10, 198.51.100.20'], 1) === '198.51.100.20', 'selects nearest client address behind one trusted proxy');
$assert(clientIpFromServer(['REMOTE_ADDR' => '10.0.0.1'], 1) === null, 'rejects missing forwarded address when proxy trust is enabled');

$key = createKeyCode('proxy!!');
$assert((bool) preg_match('/^PROXY-[A-F0-9]{6}-[A-F0-9]{6}-[A-F0-9]{6}$/', $key), 'creates random key with sanitized prefix');
$assert((bool) preg_match('/^[A-Z0-9]{1,8}(?:-[A-F0-9]{6}){3}$/', createKeyCode('!!')), 'uses fallback prefix for empty normalized prefix');
$assert(normalizeDuration(1) === 1 && normalizeDuration('7') === 7 && normalizeDuration(30.0) === 30, 'accepts supported durations');
try {
    normalizeDuration(14);
    $assert(false, 'rejects unsupported duration');
} catch (HttpException $error) {
    $assert($error->status === 400, 'unsupported duration is a client error');
}
$assert(validUuid('019f0d31-8b76-4abc-9def-0123456789ab'), 'accepts valid UUID');
$assert(!validUuid('not-a-uuid'), 'rejects invalid UUID');
$assert(safeInteger(123) === 123 && safeInteger('12') === 12 && safeInteger('1.5') === null, 'parses only safe integer values');
$permissions = normalizePanelPermissions(['keys.create', 'versions.manage', 'keys.create'], 'owner_delegate');
$assert(count($permissions) === 4 && in_array('keys.view', $permissions, true) && in_array('versions.view', $permissions, true), 'adds required read permissions and removes duplicates');
$assert(normalizePanelPermissions(['keys.manage', 'stats.view'], 'reseller') === [], 'reseller accounts never inherit Owner permissions');
try {
    normalizePanelPermissions(['users.manage'], 'owner_delegate');
    $assert(false, 'rejects unsupported delegated permission');
} catch (HttpException $error) {
    $assert($error->status === 403, 'unsupported delegated permission is forbidden');
}
$payload = compatTokenPayload(compatToken('PROXY-ABCDEF-ABCDEF-ABCDEF', 'refresh'));
$assert(($payload['kind'] ?? null) === 'refresh' && ($payload['key'] ?? null) === 'PROXY-ABCDEF-ABCDEF-ABCDEF', 'round-trips legacy PROXY token payload');
$assert(compatFingerprint(['android_id' => 'A1B2']) === hash('sha256', 'PROXY:a1b2'), 'uses stable normalized Android identifier fingerprint');
$migration024 = file_get_contents(dirname(__DIR__) . '/supabase/migrations/024_enable_proxy_product.sql');
$migration023 = file_get_contents(dirname(__DIR__) . '/supabase/migrations/023_remote_ip_and_shared_keys.sql');
$assert(is_string($migration024) && str_contains($migration024, "check (product in ('CS2', 'REMOTE', 'ROBLOX', 'FORNITE', 'PROXY'))"), 'database migration enables PROXY in the product constraint');
$assert(is_string($migration024) && str_contains($migration024, "if v_prod not in ('CS2', 'ROBLOX', 'REMOTE', 'FORNITE', 'PROXY')"), 'database migration enables PROXY validation');
$assert(is_string($migration023) && str_contains($migration023, "product not in ('PROXY', 'REMOTE')"), 'REMOTE and PROXY remain outside the shared-fingerprint unique index');

if ($failures !== []) {
    fwrite(STDERR, "FAIL (" . count($failures) . "/{$tests})\n - " . implode("\n - ", $failures) . "\n");
    exit(1);
}
echo "OK: {$tests} PHP assertions\n";
