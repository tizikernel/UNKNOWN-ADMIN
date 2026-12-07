<?php
declare(strict_types=1);

$path = parse_url((string) ($_SERVER['REQUEST_URI'] ?? '/'), PHP_URL_PATH);
$path = is_string($path) && $path !== '' ? $path : '/';
if ($path === '/' || $path === '/index.html') {
    require __DIR__ . '/public/index.php';
    return true;
}
$publicRoot = realpath(__DIR__ . '/public');
$staticFile = realpath(__DIR__ . '/public' . $path);
if ($publicRoot !== false && $staticFile !== false && is_file($staticFile)
    && str_starts_with($staticFile, $publicRoot . DIRECTORY_SEPARATOR)) {
    return false;
}
require __DIR__ . '/public/index.php';
