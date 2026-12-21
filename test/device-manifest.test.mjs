// Tests for assistant/device.json (the on-device catalog surface) and
// assistant/manifest.json. Simulates the firmware's template substitution
// (PluginCatalogActivity::substituted: {token}, then {cfg.KEY} in file
// order, then paging/search variables) and its JSON field mapping, so the
// manifest is verified against the documented firmware semantics without a
// device.
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const ROOT = new URL('../', import.meta.url);
async function readJson(rel) {
  return JSON.parse(await readFile(new URL(rel, ROOT), 'utf8'));
}

// Load the pure helpers from plugin.js (no DOM needed: rendering is not run).
async function pluginExports() {
  let renderFn = null;
  const moduleObj = { exports: {} };
  const context = vm.createContext({
    CrossPoint: { registerPlugin(fn) { renderFn = fn; } },
    TextEncoder, TextDecoder, Uint8Array, btoa, atob, setTimeout, console,
    module: moduleObj,
  });
  const source = await readFile(new URL('assistant/plugin.js', ROOT), 'utf8');
  vm.runInContext(source, context, { filename: 'plugin.js' });
  assert.equal(typeof renderFn, 'function');
  return moduleObj.exports;
}

// Mirrors PluginCatalogActivity::substituted order for the variables our
// manifest uses. cfg values come from the real buildCfgObject output, i.e.
// already JSON-decoded strings exactly as the firmware reads them.
function substitute(tpl, cfg, { query = '', page = 1, limit = 8 } = {}) {
  let out = String(tpl);
  const pairs = [['{token}', '']];
  for (const [k, v] of Object.entries(cfg)) pairs.push(['{cfg.' + k + '}', String(v)]);
  pairs.push(['{firmware_family}', 'crosspoint'], ['{plugin_api}', '1']);
  pairs.push(['{page}', String(page)], ['{limit}', String(limit)], ['{offset}', String((page - 1) * 8)]);
  pairs.push(['{query}', encodeURIComponent(query)], ['{query_raw}', query]);
  for (const [needle, value] of pairs) out = out.split(needle).join(value);
  return out;
}

function resolvePath(obj, dotted) {
  return dotted.split('.').reduce((cur, seg) => {
    if (cur == null) return undefined;
    return Array.isArray(cur) ? cur[Number(seg)] : cur[seg];
  }, obj);
}

test('manifest.json: files mount, versions aligned', async () => {
  const manifest = await readJson('assistant/manifest.json');
  const device = await readJson('assistant/device.json');
  assert.equal(manifest.mount, 'files');
  assert.ok(manifest.title.length > 0);
  assert.equal(manifest.version, device.version);
});

test('device.json fits the firmware 8KB manifest cap', async () => {
  const info = await stat(new URL('assistant/device.json', ROOT));
  assert.ok(info.size < 8 * 1024, 'device.json is ' + info.size + ' bytes, firmware cap is 8192');
});

test('device.json points its config at the plugin.js settings file', async () => {
  const device = await readJson('assistant/device.json');
  const X = await pluginExports();
  assert.equal(device.config.file, '/.crosspoint/assistant.json');
  assert.equal(X.CONFIG_PATH, device.config.file);
  // No token/auth/download blocks: this is a read-only answer catalog.
  assert.equal(device.token, undefined);
  assert.equal(device.auth, undefined);
  assert.equal(device.download, undefined);
});

test('every list body and the search body become valid chat requests after substitution', async () => {
  const device = await readJson('assistant/device.json');
  const X = await pluginExports();
  // Build cfg exactly as plugin.js would store it (sanitized, size-capped).
  const cfg = X.buildCfgObject({
    handler: 'openai', base_url: 'https://api.deepseek.com/v1/', api_key: 'sk-test',
    model: 'deepseek-chat', language: 'English', temperature: 0.7, max_tokens: 900,
    context_title: 'The Example Novel',
  }, 'It was a bright day. She said "go" and left.\nSecond line{brace}');
  assert.match(substitute(device.browse.url, cfg), /^https:\/\/api\.deepseek\.com\/v1\/chat\/completions$/);

  const bodies = [{ title: '(default/Summarize)', body: device.browse.body }];
  for (const list of device.browse.lists) {
    if (list.body) bodies.push({ title: list.title, body: list.body });
  }
  bodies.push({ title: '(search/Ask)', body: device.browse.search.body });

  for (const { title, body } of bodies) {
    const raw = substitute(body, cfg, { query: 'Why did she leave?' });
    const json = JSON.parse(raw); // must be valid JSON after firmware substitution
    assert.equal(json.model, 'deepseek-chat', title);
    assert.equal(json.messages.length, 2, title);
    assert.equal(json.messages[0].role, 'system', title);
    assert.match(json.messages[1].content, /bright day/, title);
    assert.ok(!json.messages[1].content.includes('{cfg.'), title + ' must not leak template vars');
  }
  const ask = JSON.parse(substitute(device.browse.search.body, cfg, { query: 'Why did she leave?' }));
  assert.match(ask.messages[1].content, /Question: Why did she leave\?/);
});

test('known limitation: a double quote typed in the on-device search breaks the JSON body', async () => {
  // Documented in the README: {query_raw} is substituted verbatim into a
  // JSON string template (same contract as the BookFusion plugin), so a
  // typed " or \ produces an invalid request instead of a wrong answer.
  const device = await readJson('assistant/device.json');
  const cfg = { base_url: 'https://x/v1', api_key: 'k', model: 'm', language: 'English', context: 'text', context_title: 'T' };
  assert.throws(() => JSON.parse(substitute(device.browse.search.body, cfg, { query: 'what does "x" mean?' })));
});

test('response field mapping extracts the answer for title/description/id', async () => {
  const device = await readJson('assistant/device.json');
  assert.equal(device.browse.items, 'choices');
  const fields = device.browse.fields;
  const response = {
    id: 'chatcmpl-1', model: 'deepseek-chat',
    choices: [{ index: 0, message: { role: 'assistant', content: 'She leaves because the road ends.' }, finish_reason: 'stop' }],
  };
  const items = resolvePath(response, device.browse.items);
  assert.equal(items.length, 1);
  assert.equal(resolvePath(items[0], fields.title), 'She leaves because the road ends.');
  assert.equal(resolvePath(items[0], fields.description), 'She leaves because the road ends.');
  assert.equal(String(resolvePath(items[0], fields.id)), '0');
});

test('lists cover the passage tasks and stay within page limits', async () => {
  const device = await readJson('assistant/device.json');
  const titles = device.browse.lists.map((l) => l.title);
  for (const expected of ['Summarize passage', 'Explain passage', 'Translate passage', 'Key points', 'Dictionary help', 'Simplify passage']) {
    assert.ok(titles.includes(expected), 'missing list: ' + expected);
  }
  assert.ok(device.browse.page_size >= 1 && device.browse.page_size <= 16);
  assert.equal(device.browse.format, 'json');
  assert.equal(device.browse.method, 'POST');
});
