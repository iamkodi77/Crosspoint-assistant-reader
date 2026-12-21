// Tests for assistant/plugin.js. Loads the plugin in a vm with a fake
// CrossPoint host (fake DOM elements, programmable fetch/relay/writeFile,
// fake JSZip) -- no network, no device.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const PLUGIN_URL = new URL('../assistant/plugin.js', import.meta.url);

function makeEl(id) {
  return {
    id, value: '', textContent: '', innerHTML: '', checked: false,
    disabled: false, style: {}, onclick: null, onchange: null,
    select() { this.selected = true; },
  };
}

function makeDocument() {
  const els = new Map();
  return {
    _els: els,
    getElementById(id) {
      if (!els.has(id)) els.set(id, makeEl(id));
      return els.get(id);
    },
    createElement(tag) { return makeEl('created-' + tag); },
    body: { appendChild() {} },
  };
}

function textResp(text, status = 200) {
  return {
    ok: status >= 200 && status < 300, status,
    async text() { return text; },
    async json() { return JSON.parse(text); },
    async arrayBuffer() {
      const bytes = new TextEncoder().encode(text);
      return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    },
  };
}

async function flush() {
  for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
}

function decodeWrite(dataB64) {
  return Buffer.from(dataB64, 'base64').toString('utf8');
}

async function loadPlugin(opts = {}) {
  let renderFn = null;
  const document = makeDocument();
  const relayCalls = [];
  const writeCalls = [];
  const actions = {};

  const relayImpl = opts.relay || (async () => ({
    status: 200, headers: [],
    body: JSON.stringify({ choices: [{ index: 0, message: { role: 'assistant', content: 'OK' } }] }),
  }));
  const api = {
    name: 'assistant',
    dir: opts.dir || '/.crosspoint/plugins/assistant',
    relay: async (method, url, headers, body) => {
      relayCalls.push({ method, url, headers, body });
      return relayImpl(method, url, headers, body, relayCalls.length);
    },
    writeFile: async (path, dataB64) => {
      writeCalls.push({ path, dataB64 });
      return { ok: true, bytes: dataB64.length };
    },
    registerAction: (name, fn) => { actions[name] = fn; },
    pluginFile: (f) => '/plugin?name=assistant&file=' + f,
  };
  const fetchImpl = opts.fetch || (async () => textResp('', 404));

  const context = vm.createContext({
    CrossPoint: { registerPlugin(fn) { renderFn = fn; } },
    document,
    window: { location: { search: opts.pathQuery || '?path=/Books' } },
    navigator: { clipboard: { writeText: async () => {} } },
    fetch: fetchImpl,
    JSZip: opts.JSZip,
    TextEncoder, TextDecoder, Uint8Array, DataView, Map, Set, Date, Math,
    Array, String, Number, Object, Promise, encodeURIComponent, decodeURIComponent,
    URLSearchParams, atob, btoa, setTimeout, clearTimeout, console,
    module: { exports: {} },
  });
  const source = await readFile(PLUGIN_URL, 'utf8');
  vm.runInContext(source, context, { filename: 'plugin.js' });
  assert.equal(typeof renderFn, 'function', 'plugin must register a render function synchronously');
  const container = makeEl('plugin-container');
  const out = {
    exports: context.module.exports, api, relayCalls, writeCalls, actions,
    doc: document, els: document._els, container,
    el(id) { return document.getElementById(id); },
    decodeWrite,
  };
  if (opts.render !== false) {
    renderFn(container, api);
    await flush();
  }
  return out;
}

function host(v) { return JSON.parse(JSON.stringify(v)); }

function fakeZip(files) {
  return {
    file(path) {
      if (!(path in files)) return null;
      const content = files[path];
      return { async: async (kind) => { if (kind === 'string') return content; throw new Error('unexpected kind ' + kind); } };
    },
  };
}

const EPUB_FILES = {
  'META-INF/container.xml': '<?xml version="1.0"?><container><rootfiles><rootfile full-path="OPS/package.opf"/></rootfiles></container>',
  'OPS/package.opf': [
    '<package xmlns:opf="http://www.idpf.org/2007/opf"><metadata>',
    '<dc:title xmlns:dc="http://purl.org/dc/elements/1.1/">The Example Novel</dc:title>',
    '<dc:creator xmlns:dc="http://purl.org/dc/elements/1.1/" id="a1" opf:file-as="Doe, Jane">Jane Doe</dc:creator>',
    '</metadata><manifest>',
    '<item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/>',
    '<item id="c2" href="sub/c2.xhtml" media-type="application/xhtml+xml"/>',
    '<item id="img" href="pic.jpg" media-type="image/jpeg"/>',
    '</manifest><spine>',
    '<itemref idref="c1"/><itemref idref="img" linear="no"/><itemref idref="c2"/>',
    '</spine></package>',
  ].join(''),
  'OPS/c1.xhtml': '<html><head><title>Opening</title><script>evil()</script></head><body><h1>Chapter One</h1><p>It was a bright day &amp; the road was long.</p><p>She said &quot;go&quot;.</p></body></html>',
  'OPS/sub/c2.xhtml': '<html><body><h2>Later</h2><p>They arrived at last.</p></body></html>',
};

function setForm(h, over = {}) {
  const vals = {
    'as-preset': 'openai', 'as-handler': 'openai',
    'as-base-url': 'https://api.openai.com/v1/', 'as-model': 'gpt-4o-mini',
    'as-api-key': 'sk-test-123', 'as-language': 'English',
    'as-temperature': '0.7', 'as-max-tokens': '1200',
    'as-folder': '/Books', 'as-book-title': 'My Book', 'as-book-author': 'Jane Doe',
    ...over,
  };
  for (const [id, v] of Object.entries(vals)) h.el(id).value = v;
}

// ---------------------------------------------------------------------------
// Pure provider wire-format tests
// ---------------------------------------------------------------------------

test('buildRequest: openai shape', async () => {
  const { exports: X } = await loadPlugin({ render: false });
  const r = X.buildRequest(
    { handler: 'openai', base_url: 'https://api.openai.com/v1/', api_key: 'k', model: 'm1', temperature: 0.5, max_tokens: 300 },
    [{ role: 'system', content: 'sys' }, { role: 'user', content: 'hi' }],
  );
  assert.equal(r.url, 'https://api.openai.com/v1/chat/completions');
  assert.equal(r.headers.Authorization, 'Bearer k');
  const body = JSON.parse(r.body);
  assert.equal(body.model, 'm1');
  assert.equal(body.temperature, 0.5);
  assert.equal(body.max_tokens, 300);
  assert.deepEqual(host(body.messages), [{ role: 'system', content: 'sys' }, { role: 'user', content: 'hi' }]);
  // Cleared temperature/max_tokens are omitted (reasoning models reject them).
  const bare = JSON.parse(X.buildRequest(
    { handler: 'openai', base_url: 'https://api.openai.com/v1', api_key: 'k', model: 'm', temperature: null, max_tokens: null },
    [{ role: 'user', content: 'hi' }]).body);
  assert.ok(!('temperature' in bare) && !('max_tokens' in bare));
  // Anthropic still gets its required max_tokens fallback.
  const anth = JSON.parse(X.buildRequest(
    { handler: 'anthropic', base_url: 'https://api.anthropic.com/v1', api_key: 'k', model: 'm', max_tokens: null },
    [{ role: 'user', content: 'hi' }]).body);
  assert.equal(anth.max_tokens, 1024);
});

test('buildRequest: anthropic extracts system and requires max_tokens', async () => {
  const { exports: X } = await loadPlugin({ render: false });
  const r = X.buildRequest(
    { handler: 'anthropic', base_url: 'https://api.anthropic.com/v1', api_key: 'ka', model: 'claude-x', max_tokens: 800 },
    [{ role: 'system', content: 's1' }, { role: 'system', content: 's2' }, { role: 'user', content: 'hi' }, { role: 'assistant', content: 'yo' }],
  );
  assert.equal(r.url, 'https://api.anthropic.com/v1/messages');
  assert.equal(r.headers['x-api-key'], 'ka');
  assert.equal(r.headers['anthropic-version'], '2023-06-01');
  const body = JSON.parse(r.body);
  assert.equal(body.system, 's1\n\ns2');
  assert.equal(body.max_tokens, 800);
  assert.deepEqual(host(body.messages), [{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'yo' }]);
});

test('buildRequest: gemini shape', async () => {
  const { exports: X } = await loadPlugin({ render: false });
  const r = X.buildRequest(
    { handler: 'gemini', base_url: 'https://generativelanguage.googleapis.com/v1beta/models/', api_key: 'kg', model: 'gemini-2.5-flash', temperature: 0.2, max_tokens: 400 },
    [{ role: 'system', content: 'sys' }, { role: 'user', content: 'hi' }, { role: 'assistant', content: 'prev' }],
  );
  assert.equal(r.url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent');
  assert.equal(r.headers['x-goog-api-key'], 'kg');
  const body = JSON.parse(r.body);
  assert.equal(body.system_instruction.parts[0].text, 'sys');
  assert.deepEqual(host(body.contents), [
    { role: 'user', parts: [{ text: 'hi' }] },
    { role: 'model', parts: [{ text: 'prev' }] },
  ]);
  assert.equal(body.generationConfig.maxOutputTokens, 400);
});

test('buildRequest: responses shape', async () => {
  const { exports: X } = await loadPlugin({ render: false });
  const r = X.buildRequest(
    { handler: 'responses', base_url: 'https://api.openai.com/v1', api_key: 'k', model: 'gpt-x', max_tokens: 500 },
    [{ role: 'system', content: 'sys' }, { role: 'user', content: 'hi' }],
  );
  assert.equal(r.url, 'https://api.openai.com/v1/responses');
  const body = JSON.parse(r.body);
  assert.equal(body.instructions, 'sys');
  assert.deepEqual(host(body.input), [{ role: 'user', content: 'hi' }]);
  assert.equal(body.max_output_tokens, 500);
});

test('parseResponse: each handler + errors', async () => {
  const { exports: X } = await loadPlugin({ render: false });
  assert.equal(X.parseResponse({ handler: 'openai' }, 200,
    JSON.stringify({ choices: [{ message: { content: 'hello' } }] })).text, 'hello');
  assert.equal(X.parseResponse({ handler: 'openai' }, 200,
    JSON.stringify({ choices: [{ message: { content: [{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }] } }] })).text, 'ab');
  assert.equal(X.parseResponse({ handler: 'anthropic' }, 200,
    JSON.stringify({ content: [{ type: 'thinking', thinking: 'x' }, { type: 'text', text: 'ans' }] })).text, 'ans');
  assert.equal(X.parseResponse({ handler: 'gemini' }, 200,
    JSON.stringify({ candidates: [{ content: { parts: [{ text: 'g1' }, { text: 'g2' }] } }] })).text, 'g1g2');
  assert.equal(X.parseResponse({ handler: 'responses' }, 200,
    JSON.stringify({ output: [{ content: [{ type: 'output_text', text: 'r1' }] }] })).text, 'r1');
  assert.equal(X.parseResponse({ handler: 'responses' }, 200,
    JSON.stringify({ output_text: 'r2' })).text, 'r2');
  // error payloads win over status handling
  assert.match(X.parseResponse({ handler: 'openai' }, 401,
    JSON.stringify({ error: { message: 'bad key' } })).error, /bad key/);
  assert.match(X.parseResponse({ handler: 'openai' }, 400,
    JSON.stringify({ detail: { error: { message: 'proxied fail' } } })).error, /proxied fail/);
  assert.match(X.parseResponse({ handler: 'openai' }, 500, 'oops not json').error, /HTTP 500.*oops/);
  assert.match(X.parseResponse({ handler: 'openai' }, 200,
    JSON.stringify({ choices: [{ message: { content: '  ' } }] })).error, /empty/);
});

test('parseModels + buildModelsRequest', async () => {
  const { exports: X } = await loadPlugin({ render: false });
  assert.deepEqual(host(X.parseModels({ handler: 'openai' },
    JSON.stringify({ data: [{ id: 'b-model' }, { id: 'a-model' }] }))), ['a-model', 'b-model']);
  assert.deepEqual(host(X.parseModels({ handler: 'gemini' },
    JSON.stringify({ models: [{ name: 'models/gemini-x' }] }))), ['gemini-x']);
  const req = X.buildModelsRequest({ handler: 'gemini', base_url: 'https://generativelanguage.googleapis.com/v1beta/models', api_key: 'k' });
  assert.equal(req.url, 'https://generativelanguage.googleapis.com/v1beta/models');
  assert.equal(req.method, 'GET');
});

test('askViaRelay retries 429 once with clamped delay', async () => {
  const { exports: X } = await loadPlugin({ render: false });
  const sleeps = [];
  let calls = 0;
  const api = {
    async relay() {
      calls++;
      if (calls === 1) return { status: 429, headers: [['Retry-After', '0']], body: JSON.stringify({ error: { message: 'slow down' } }) };
      return { status: 200, headers: [], body: JSON.stringify({ choices: [{ message: { content: 'second try' } }] }) };
    },
  };
  const res = await X.askViaRelay(api,
    { handler: 'openai', base_url: 'https://x/v1', api_key: 'k', model: 'm' },
    [{ role: 'user', content: 'hi' }],
    { retries: 1, _sleep: async (ms) => { sleeps.push(ms); } });
  assert.equal(res.text, 'second try');
  assert.equal(calls, 2);
  assert.deepEqual(sleeps, [1000]); // first backoff step; Retry-After: 0 does not shorten it
});

test('retryDelayMs parses retry-after and clamps', async () => {
  const { exports: X } = await loadPlugin({ render: false });
  assert.equal(X.retryDelayMs([['Retry-After', '2']], 1), 2000);
  assert.equal(X.retryDelayMs([['retry-after', '99']], 1), 5000);
  assert.equal(X.retryDelayMs([], 1), 1000);
  assert.equal(X.retryDelayMs(null, 3), 4000);
});

// ---------------------------------------------------------------------------
// Pure text / config helpers
// ---------------------------------------------------------------------------

test('sanitizeForDeviceContext strips template- and JSON-breaking chars', async () => {
  const { exports: X } = await loadPlugin({ render: false });
  const out = X.sanitizeForDeviceContext('He said "hi"\n{cfg.evil} C:\\path\ttab');
  assert.equal(out, "He said 'hi' (cfg.evil) C:/path tab");
  assert.ok(!/["\\{}\n\t]/.test(out));
});

test('buildCfgObject keeps the file under the firmware 2KB config cap', async () => {
  const { exports: X } = await loadPlugin({ render: false });
  const obj = X.buildCfgObject({
    handler: 'openai', base_url: 'https://api.deepseek.com/v1', api_key: 'sk-' + 'x'.repeat(40),
    model: 'deepseek-chat', language: 'English "quoted"', temperature: 0.7, max_tokens: 900,
    context_title: 'A "Quoted" Title',
  }, 'word '.repeat(1200));
  const raw = JSON.stringify(obj);
  assert.ok(X.byteLength(raw) <= 1900, 'cfg file must fit the 2KB firmware read cap, got ' + X.byteLength(raw));
  assert.ok(!obj.language.includes('"'), 'language must be sanitized for device JSON templates');
  assert.ok(obj.context.length > 0 && obj.context.length < 1900);
});

test('buildMessages: ask mode frames passage then history then question', async () => {
  const { exports: X } = await loadPlugin({ render: false });
  const cfg = { language: 'Tagalog' };
  const msgs = X.buildMessages(cfg, {
    bookTitle: 'Noli', bookAuthor: 'Rizal', passage: 'passage text',
    question: 'why?', history: [{ user: 'q1', assistant: 'a1' }], includeHistory: true,
  });
  assert.equal(msgs[0].role, 'system');
  assert.match(msgs[0].content, /Tagalog/);
  assert.match(msgs[1].content, /Book: "Noli" by Rizal/);
  assert.match(msgs[1].content, /passage text/);
  assert.deepEqual(host(msgs.slice(-3).map((m) => m.role + ':' + m.content)), ['user:q1', 'assistant:a1', 'user:why?']);
  const promptMsgs = X.buildMessages(cfg, { promptInstructions: 'Do the thing' });
  assert.deepEqual(host(promptMsgs.map((m) => m.role)), ['system', 'user']);
});

test('trimHistory caps turns', async () => {
  const { exports: X } = await loadPlugin({ render: false });
  const hist = Array.from({ length: 20 }, (_, i) => ({ user: 'u' + i, assistant: 'a' + i }));
  const trimmed = X.trimHistory(hist);
  assert.ok(trimmed.length <= 6);
  assert.equal(trimmed[trimmed.length - 1].user, 'u19');
});

test('fillTemplate + b64encode round-trip (UTF-8)', async () => {
  const { exports: X } = await loadPlugin({ render: false });
  assert.equal(X.fillTemplate('Hi {name} of {place}', { name: 'Ana' }), 'Hi Ana of {place}'); // unknown placeholders are left visible
  const encoded = X.b64encode('Note: caf\u00e9 \u2014 Tagalog \u2603');
  assert.equal(Buffer.from(encoded, 'base64').toString('utf8'), 'Note: caf\u00e9 \u2014 Tagalog \u2603');
});

// ---------------------------------------------------------------------------
// EPUB / TXT extraction
// ---------------------------------------------------------------------------

test('parseOpf / container / joinEpubPath', async () => {
  const { exports: X } = await loadPlugin({ render: false });
  assert.equal(X.parseContainerXml(EPUB_FILES['META-INF/container.xml']), 'OPS/package.opf');
  const opf = X.parseOpf(EPUB_FILES['OPS/package.opf']);
  assert.equal(opf.title, 'The Example Novel');
  assert.equal(opf.author, 'Doe, Jane'); // file-as wins over element text
  assert.equal(opf.manifest.c1.href, 'c1.xhtml');
  assert.deepEqual(host(opf.spine), ['c1', 'c2']); // linear=no skipped
  assert.equal(X.joinEpubPath('OPS', 'sub/c2.xhtml'), 'OPS/sub/c2.xhtml');
  assert.equal(X.joinEpubPath('OPS', '../shared/c.xhtml'), 'shared/c.xhtml');
  assert.equal(X.joinEpubPath('OPS', 'my%20file.xhtml#frag'), 'OPS/my file.xhtml');
  // EPUB 3 refining meta file-as wins over creator element text.
  const opf3 = X.parseOpf('<package><metadata>'
    + '<dc:title xmlns:dc="http://purl.org/dc/elements/1.1/">T3</dc:title>'
    + '<dc:creator xmlns:dc="http://purl.org/dc/elements/1.1/" id="a1">Smith, Ann Marie</dc:creator>'
    + '<meta property="file-as" refines="#a1" content="Smith, Ann"/>'
    + '</metadata><manifest><item id="c" href="c.xhtml" media-type="application/xhtml+xml"/></manifest>'
    + '<spine><itemref idref="c"/></spine></package>');
  assert.equal(opf3.author, 'Smith, Ann');
});

test('htmlToText strips scripts/tags and keeps paragraph breaks', async () => {
  const { exports: X } = await loadPlugin({ render: false });
  const text = X.htmlToText(EPUB_FILES['OPS/c1.xhtml']);
  assert.ok(!text.includes('evil()'));
  assert.match(text, /bright day & the road was long/);
  assert.match(text, /She said "go"/);
  assert.equal(X.firstHeadingText(EPUB_FILES['OPS/c1.xhtml']), 'Chapter One');
});

test('epubBookFromZip reads chapters in spine order', async () => {
  const { exports: X } = await loadPlugin({ render: false });
  const book = await X.epubBookFromZip(fakeZip(EPUB_FILES));
  assert.equal(book.title, 'The Example Novel');
  assert.equal(book.author, 'Doe, Jane');
  assert.equal(book.chapters.length, 2);
  assert.equal(book.chapters[0].title, 'Chapter One');
  assert.equal(book.chapters[1].title, 'Later');
  await assert.rejects(() => X.epubBookFromZip(fakeZip({})), /container/);
});

test('parseTxtBook: markdown headings and long-text chunking', async () => {
  const { exports: X } = await loadPlugin({ render: false });
  const md = parseMarkdownFixture();
  const book = X.parseTxtBook(md, 'notes.md');
  assert.equal(book.title, 'notes');
  assert.deepEqual(host(book.chapters.map((c) => c.title)), ['Intro', 'Deep Dive']);
  const long = X.parseTxtBook('para '.repeat(4000), 'big.txt');
  assert.ok(long.chapters.length > 1);
  assert.match(long.chapters[0].title, /Part 1/);
});

function parseMarkdownFixture() {
  return '# Intro\nHello world.\n\n## Deep Dive\nMore text here.\n';
}

test('searchBook finds matches with a window snippet', async () => {
  const { exports: X } = await loadPlugin({ render: false });
  const res = X.searchBook([
    { title: 'One', text: 'alpha beta gamma alpha' },
    { title: 'Two', text: 'nothing here' },
  ], 'ALPHA');
  assert.equal(res.total, 2);
  assert.equal(res.first.title, 'One');
  assert.match(res.first.snippet, /alpha beta/);
});

// ---------------------------------------------------------------------------
// Rendering / notes (pure)
// ---------------------------------------------------------------------------

test('renderMarkdownSafe escapes HTML and neutralizes links', async () => {
  const { exports: X } = await loadPlugin({ render: false });
  const html = X.renderMarkdownSafe('# Title\nSome **bold** and [click](javascript:alert(1)) <script>alert(2)</script>\n\n- one\n- two\n\n```\n<b>code</b>\n```');
  assert.ok(!html.includes('<script>'));
  assert.ok(!html.includes('javascript:'));
  assert.ok(!html.includes('href='));
  assert.match(html, /<strong>bold<\/strong>/);
  assert.match(html, /<li>one<\/li>/);
  assert.match(html, /&lt;b&gt;code&lt;\/b&gt;/);
});

test('flashcards parsing', async () => {
  const { exports: X } = await loadPlugin({ render: false });
  const cards = X.tryParseCards('```json\n{"cards":[{"question":"Q?","answer":"A."}]}\n```');
  assert.deepEqual(host(cards), [{ question: 'Q?', answer: 'A.' }]);
  assert.equal(X.tryParseCards('not json'), null);
  assert.match(X.renderCardsSafe(cards), /Q\?/);
});

test('buildNoteMarkdown contains header, passage quote, and turns', async () => {
  const { exports: X } = await loadPlugin({ render: false });
  const md = X.buildNoteMarkdown({
    title: 'My Book', author: 'Jane', sourcePath: '/Books/x.epub', date: '2026-01-01',
    passage: 'line one\nline two',
    turns: [{ label: 'Summarize', displayQ: '', assistant: 'the summary' }],
  });
  assert.match(md, /^# My Book - AI Notes/m);
  assert.match(md, /> line one/);
  assert.match(md, /### Summarize/);
  assert.match(md, /the summary/);
});

// ---------------------------------------------------------------------------
// UI integration (fake host)
// ---------------------------------------------------------------------------

test('UI: save settings writes trimmed cfg to the shared device config path', async () => {
  const h = await loadPlugin();
  setForm(h);
  h.el('as-save-cfg').onclick();
  await flush();
  assert.equal(h.writeCalls.length, 1);
  assert.equal(h.writeCalls[0].path, '/.crosspoint/assistant.json');
  const cfg = JSON.parse(decodeWrite(h.writeCalls[0].dataB64));
  assert.equal(cfg.handler, 'openai');
  assert.equal(cfg.base_url, 'https://api.openai.com/v1'); // trailing slash trimmed
  assert.equal(cfg.api_key, 'sk-test-123');
  assert.equal(cfg.model, 'gpt-4o-mini');
  assert.match(h.el('as-status').textContent, /Settings saved/);
  const ping = await h.actions.ping();
  assert.deepEqual(host(ping), { ok: true, version: '1.0.0', configured: true });
});

test('UI markup wiring: every el() target exists in the rendered HTML, ids unique', async () => {
  const h = await loadPlugin();
  const src = await readFile(PLUGIN_URL, 'utf8');
  const htmlIds = [...h.container.innerHTML.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(htmlIds).size, htmlIds.length, 'duplicate ids in rendered HTML: ' + htmlIds.join(','));
  const present = new Set(htmlIds);
  const wanted = [...src.matchAll(/\bel\('([^']+)'\)/g)].map((m) => m[1]);
  assert.ok(wanted.length > 20, 'expected many el() lookups, found ' + wanted.length);
  for (const id of wanted) assert.ok(present.has(id), 'missing element id in rendered HTML: ' + id);
  for (const prompt of h.exports.PROMPTS) {
    assert.ok(present.has('as-prompt-' + prompt.id), 'missing prompt button: as-prompt-' + prompt.id);
  }
});

test('UI: preset change fills handler/base/model', async () => {
  const h = await loadPlugin();
  h.el('as-preset').value = 'gemini';
  h.el('as-preset').onchange();
  assert.equal(h.el('as-handler').value, 'gemini');
  assert.match(h.el('as-base-url').value, /generativelanguage/);
  assert.ok(h.el('as-model').value.length > 0);
});

test('UI: test connection reports provider reply', async () => {
  const h = await loadPlugin({
    relay: async () => ({ status: 200, headers: [], body: JSON.stringify({ choices: [{ message: { content: 'OK' } }] }) }),
  });
  setForm(h);
  h.el('as-test').onclick();
  await flush();
  assert.match(h.el('as-status').textContent, /Connection OK/);
});

test('UI: Ask sends framed messages, renders escaped markdown, save note writes .md', async () => {
  const h = await loadPlugin({
    relay: async () => ({
      status: 200, headers: [],
      body: JSON.stringify({ choices: [{ message: { content: 'She **leaves**.\n<script>alert(1)</script>' } }] }),
    }),
  });
  setForm(h);
  h.el('as-passage').value = 'The passage about leaving.';
  h.el('as-question').value = 'Why does she leave?';
  h.el('as-ask').onclick();
  await flush();

  assert.equal(h.relayCalls.length, 1);
  const sent = JSON.parse(h.relayCalls[0].body);
  assert.equal(h.relayCalls[0].url, 'https://api.openai.com/v1/chat/completions');
  assert.equal(sent.messages[sent.messages.length - 1].content, 'Why does she leave?');
  assert.match(sent.messages[1].content, /The passage about leaving/);
  const historyHtml = h.el('as-history').innerHTML;
  assert.match(historyHtml, /<strong>leaves<\/strong>/);
  assert.ok(!historyHtml.includes('<script>alert(1)</script>'), 'answer HTML must be escaped');

  h.el('as-save-note').onclick();
  await flush();
  const note = h.writeCalls.find((w) => w.path.endsWith('.md'));
  assert.ok(note, 'expected a .md note write');
  assert.equal(note.path, '/Books/My Book - AI Notes.md');
  const md = decodeWrite(note.dataB64);
  assert.match(md, /Why does she leave\?/);
  assert.match(md, /She \*\*leaves\*\*/);
});

test('UI: prompt button sends instructions with passage; follow-up Ask keeps history', async () => {
  const answers = ['the summary', 'the explanation'];
  let n = 0;
  const h = await loadPlugin({
    relay: async () => ({
      status: 200, headers: [],
      body: JSON.stringify({ choices: [{ message: { content: answers[n++] } }] }),
    }),
  });
  setForm(h);
  h.el('as-passage').value = 'A passage worth summarizing.';
  h.el('as-prompt-summarize').onclick();
  await flush();
  const firstBody = JSON.parse(h.relayCalls[0].body);
  const userText = firstBody.messages.map((m) => m.content).join('\n');
  assert.match(userText, /Summarize the passage/);
  assert.match(userText, /A passage worth summarizing/);

  h.el('as-question').value = 'Explain that simpler';
  h.el('as-ask').onclick();
  await flush();
  const secondBody = JSON.parse(h.relayCalls[1].body);
  const contents = secondBody.messages.map((m) => m.content);
  assert.ok(contents.includes('the summary'), 'follow-up should include the prior answer');
  assert.equal(contents[contents.length - 1], 'Explain that simpler');
});

test('UI: provider error surfaces message and does not add a turn', async () => {
  const h = await loadPlugin({
    relay: async () => ({ status: 401, headers: [], body: JSON.stringify({ error: { message: 'bad api key' } }) }),
  });
  setForm(h);
  h.el('as-question').value = 'hello?';
  h.el('as-ask').onclick();
  await flush();
  assert.match(h.el('as-status').textContent, /bad api key/);
  assert.match(h.el('as-history').innerHTML, /No answers yet/);
});

test('UI: list + load a TXT book fills passage and chapters', async () => {
  const txt = '# Opening\nFirst chapter text about a journey.\n\n# Middle\nSecond chapter text.\n';
  const h = await loadPlugin({
    fetch: async (url) => {
      const u = String(url);
      if (u.startsWith('/api/files')) {
        return textResp(JSON.stringify([
          { name: 'story.txt', size: 120, isDirectory: false, isEpub: false },
          { name: 'novel.epub', size: 9999, isDirectory: false, isEpub: true },
          { name: 'folder', size: 0, isDirectory: true, isEpub: false },
        ]));
      }
      if (u.startsWith('/download')) {
        const path = new URLSearchParams(u.split('?')[1]).get('path');
        if (path === '/Books/story.txt') return textResp(txt);
        return textResp('', 404);
      }
      return textResp('', 404);
    },
  });
  h.el('as-folder').value = '/Books/';
  h.el('as-list-books').onclick();
  await flush();
  assert.match(h.el('as-book-select').innerHTML, /story\.txt/);
  assert.match(h.el('as-book-select').innerHTML, /novel\.epub/);
  assert.ok(!h.el('as-book-select').innerHTML.includes('>folder<'));

  h.el('as-book-select').value = '/Books/story.txt';
  h.el('as-load-book').onclick();
  await flush();
  assert.equal(h.el('as-book-title').value, 'story');
  assert.match(h.el('as-passage').value, /First chapter text/);
  assert.match(h.el('as-chapter-select').innerHTML, /Opening/);
  assert.match(h.el('as-chapter-select').innerHTML, /Middle/);
});

test('UI: load an EPUB book via fake JSZip', async () => {
  const h = await loadPlugin({
    JSZip: { loadAsync: async () => fakeZip(EPUB_FILES) },
    fetch: async (url) => {
      const u = String(url);
      if (u.startsWith('/api/files')) return textResp(JSON.stringify([{ name: 'novel.epub', size: 1, isDirectory: false, isEpub: true }]));
      if (u.startsWith('/download')) return textResp('fake-epub-bytes');
      return textResp('', 404);
    },
  });
  h.el('as-list-books').onclick();
  await flush();
  h.el('as-book-select').value = '/Books/novel.epub';
  h.el('as-load-book').onclick();
  await flush();
  assert.equal(h.el('as-book-title').value, 'The Example Novel');
  assert.equal(h.el('as-book-author').value, 'Doe, Jane');
  assert.match(h.el('as-passage').value, /bright day/);
  // Find in book
  h.el('as-find').value = 'arrived';
  h.el('as-find-btn').onclick();
  await flush();
  assert.match(h.el('as-passage').value, /arrived at last/);
  assert.match(h.el('as-status').textContent, /Found 1 match/);
});

test('UI: send passage to device sanitizes quotes/braces/newlines into cfg', async () => {
  const h = await loadPlugin();
  setForm(h);
  h.el('as-passage').value = 'He said "go now"\n{cfg.x} C:\\qliphoth street';
  h.el('as-send-device').onclick();
  await flush();
  const write = h.writeCalls[h.writeCalls.length - 1];
  assert.equal(write.path, '/.crosspoint/assistant.json');
  const cfg = JSON.parse(decodeWrite(write.dataB64));
  assert.equal(cfg.context, "He said 'go now' (cfg.x) C:/qliphoth street");
  assert.match(h.el('as-status').textContent, /Passage synced/);
});

test('UI: append-to-notebook reads existing notebook then writes combined file', async () => {
  const h = await loadPlugin({
    dir: '.crosspoint/plugins/assistant', // relative dir must be normalized to an absolute SD path
    relay: async () => ({ status: 200, headers: [], body: JSON.stringify({ choices: [{ message: { content: 'note answer' } }] }) }),
    fetch: async (url) => {
      const u = String(url);
      if (u.startsWith('/download') && u.includes('notebook')) return textResp('# Notebook\n\nold entry\n');
      return textResp('', 404);
    },
  });
  setForm(h);
  h.el('as-question').value = 'q?';
  h.el('as-ask').onclick();
  await flush();
  h.el('as-save-notebook').onclick();
  await flush();
  const write = h.writeCalls.find((w) => w.path.endsWith('/notebook.md'));
  assert.ok(write, 'expected a notebook write');
  assert.equal(write.path, '/.crosspoint/plugins/assistant/notebook.md');
  const md = decodeWrite(write.dataB64);
  assert.match(md, /old entry/);
  assert.match(md, /note answer/);
});

test('UI: missing API key blocks Ask with a helpful status', async () => {
  const h = await loadPlugin();
  setForm(h, { 'as-api-key': '' });
  h.el('as-question').value = 'hi?';
  h.el('as-ask').onclick();
  await flush();
  assert.equal(h.relayCalls.length, 0);
  assert.match(h.el('as-status').textContent, /API key is required/);
});
