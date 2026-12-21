// Validates the plugin bundle before install/publish: JSON shape, firmware
// size caps (device.json < 8KB, plugin.js compiles), shared config path
// consistency, catalog entry freshness, and that no device-local secret
// files are about to be committed.
import { readFile, stat } from 'node:fs/promises';
import vm from 'node:vm';

const ROOT = new URL('../', import.meta.url);
let failures = 0;
function check(ok, label, detail = '') {
  if (ok) console.log('ok - ' + label);
  else { failures++; console.error('FAIL - ' + label + (detail ? ': ' + detail : '')); }
}
async function readJson(rel) { return JSON.parse(await readFile(new URL(rel, ROOT), 'utf8')); }
async function exists(rel) { try { await stat(new URL(rel, ROOT)); return true; } catch { return false; } }

const manifest = await readJson('assistant/manifest.json');
check(manifest.mount === 'files', 'manifest mount is "files" (File Manager page)');
check(Boolean(manifest.title), 'manifest has a title');
check(Boolean(manifest.version), 'manifest has a version');

const deviceRaw = await readFile(new URL('assistant/device.json', ROOT), 'utf8');
const device = JSON.parse(deviceRaw);
check(Buffer.byteLength(deviceRaw) < 8 * 1024, 'device.json under the 8KB firmware cap', Buffer.byteLength(deviceRaw) + ' bytes');
check(device.config && device.config.file === '/.crosspoint/assistant.json', 'device.json config file is /.crosspoint/assistant.json');
check(device.browse && device.browse.url === '{cfg.base_url}/chat/completions', 'device.json browse URL is the OpenAI-compatible chat endpoint');
check(device.browse.items === 'choices', 'device.json items path is "choices"');
check(device.browse.fields && device.browse.fields.description === 'message.content', 'device.json maps the answer to the Details description');
check(device.version === manifest.version, 'device.json version matches manifest.json');

const pluginSrc = await readFile(new URL('assistant/plugin.js', ROOT), 'utf8');
try {
  new vm.Script(pluginSrc, { filename: 'plugin.js' });
  check(true, 'plugin.js compiles');
} catch (e) {
  check(false, 'plugin.js compiles', e.message);
}
check(pluginSrc.includes('CrossPoint.registerPlugin('), 'plugin.js registers synchronously at load');
check(pluginSrc.includes("api.relay(") || pluginSrc.includes('relay('), 'plugin.js uses the device relay for provider calls');
check(pluginSrc.includes("CONFIG_PATH = '/.crosspoint/assistant.json'"), 'plugin.js CONFIG_PATH matches device.json config.file');

const catalog = await readJson('catalog.json');
const entry = (catalog.plugins || []).find((p) => p.name === 'assistant');
check(Boolean(entry), 'catalog.json has an "assistant" entry');
if (entry) {
  check(entry.version === manifest.version, 'catalog version matches manifest');
  check(entry.base.endsWith('/assistant/'), 'catalog base points at the assistant/ folder');
  for (const f of entry.files || []) {
    check(await exists('assistant/' + f), 'catalog file exists: assistant/' + f);
  }
  for (const f of ['manifest.json', 'plugin.js', 'device.json', 'README.md']) {
    check((entry.files || []).includes(f), 'catalog installs ' + f);
  }
}

check(await exists('assistant/README.md'), 'assistant/README.md exists');
check(await exists('README.md'), 'README.md exists');
check(!(await exists('.crosspoint/assistant.json')), 'no device-local assistant.json (contains an API key) in the repo');
check(!(await exists('assistant.json')), 'no stray assistant.json with secrets in the repo');

if (failures) {
  console.error(failures + ' validation failure(s)');
  process.exit(1);
}
console.log('All checks passed.');
