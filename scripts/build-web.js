// Sestaví složku dist/ pro Cloudflare Pages.
// Publikuje se jen to, co je tady vyjmenované; zdrojový kód serveru a databáze zůstávají mimo web.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const output = path.join(root, 'dist');
const publicPaths = [
    'index.html',
    'zapas.html',
    'privacy-policy.html',
    'terms-of-service.html',
    'assets',
    'css',
    'js'
];

fs.rmSync(output, { recursive: true, force: true });
fs.mkdirSync(output);
for (const entry of publicPaths) {
    fs.cpSync(path.join(root, entry), path.join(output, entry), { recursive: true });
}
console.log(`Web sestaven do ${output}`);
