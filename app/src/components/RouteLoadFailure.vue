<script setup>
import { freshRouteUrl } from '../router/routeModules.js';
function retry() { location.replace(freshRouteUrl(location.pathname + location.search + location.hash)); }
</script>

<template>
  <main class="route-unavailable">
    <p>CONNECTION INTERRUPTED</p>
    <h1>The frame awaits.</h1>
    <button type="button" @click="retry">RETRY</button>
    <a href="/">RETURN TO THRESHOLD</a>
  </main>
</template>

<style scoped>
.route-unavailable {position:fixed;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;padding:24px;text-align:center;background:#0d0d0c;color:#fafafa;cursor:auto}
.route-unavailable p {font:400 12px 'JetBrains Mono',monospace;letter-spacing:.14em;opacity:.65}
.route-unavailable h1 {font:600 clamp(30px,6vw,80px)/1.1 'Oswald',sans-serif;margin:0 0 18px}
.route-unavailable button,.route-unavailable a {border:1px solid currentColor;border-radius:0;background:transparent;color:inherit;padding:12px 20px;font:400 12px 'JetBrains Mono',monospace;cursor:pointer;text-decoration:none}
.route-unavailable button:hover,.route-unavailable a:hover {background:#fafafa;color:#0d0d0c}
</style>
