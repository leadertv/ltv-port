// Создаёт переносимый макет из файлов в этой папке. Достаточно Node.js.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const file = name => path.join(__dirname, name);
const read = name => fs.readFileSync(file(name), 'utf8').replace(/\r\n?/g, '\n');
const digest = text => "'sha256-" + crypto.createHash('sha256').update(text).digest('base64') + "'";
const font = fs.readFileSync(file('exo2.woff2')).toString('base64');
const css = read('ltv.css')
  .replace("@import './themes.css';", () => read('themes.css'))
  .replace('./exo2.woff2', 'data:font/woff2;base64,' + font) + '\n' + read('port.css');
const js = read('preview.js');
const notice = ['Exo2-OFL.txt', 'Lucide-LICENSE.txt'].map(read).join('\n\n');
const policy = [
  "default-src 'none'", 'script-src ' + digest(js), 'style-src ' + digest(css),
  'font-src data:', 'img-src data:', "connect-src 'none'", "base-uri 'none'", "form-action 'none'"
].join('; ');
const html = read('index.html')
  .replace(/content="default-src [^"]*"/, () => 'content="' + policy + '"')
  .replace(/<link rel="stylesheet" href="ltv.css">[\s\S]*?<script defer src="preview.js"><\/script>/,
    () => '<style>' + css + '</style>')
  .replace('</body>', () => '<script>' + js + '</script>\n</body>') +
  '\n<!--\n' + notice.replaceAll('--', '—') + '\n-->\n';
fs.writeFileSync(file('LTV-Port.html'), html);
