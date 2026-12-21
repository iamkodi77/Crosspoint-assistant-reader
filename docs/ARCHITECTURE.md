# Architecture: fitting a KOReader assistant into CrossPoint

## Why this is not a port of the Lua plugin

The upstream [assistant.koplugin](https://github.com/omer-faruq/assistant.koplugin)
runs inside KOReader: Lua widgets, the highlight menu, gesture dispatch,
`rapidjson`, and a querier that streams SSE from four wire formats
(OpenAI chat, OpenAI Responses, Anthropic Messages, Gemini).

CrossPoint (XTEink X3/X4: ESP32-C3, ~380 KB heap, button-only input on
X3/X4) is a much smaller firmware with a deliberately generic plugin
system. Stock CrossPoint offers SD-card plugins three surfaces, and no
arbitrary on-device code:

1. **Browser plugins (`plugin.js`)** — JS served from the SD card into the
   device web UI (File Manager or Plugins/Settings page), backed by
   generic host APIs: `api.relay`, `api.writeFile`, `api.fetchToSd`,
   `api.crypto`, `api.registerAction`, `api.pluginFile`, `api.dir`, plus
   the same-origin file endpoints (`/api/files`, `/download`, …) and
   JSZip on the File Manager page.
2. **On-device catalogs (`device.json`)** — a declarative manifest the
   firmware's `PluginCatalogActivity` renders: sign-in flows, JSON/XML
   browse with templated requests, downloads to SD, sidecars. No logic.
3. **Firmware events** — whitelisted lifecycle moments replayed through
   HTTP request templates from `device.json`. No text content beyond
   book path/progress/metadata sidecar fields.

A true in-reader, highlight-menu assistant would require a firmware fork
(e.g. a source-patch plugin built into a custom CrossPoint build, in the
style of community PlatformIO plugin installers). That would trade away
"copy a folder to the SD card" installability and would need to be
rebased on every firmware release. This plugin instead composes the two
supported surfaces that can carry an AI assistant today, exactly like
the shipped BookFusion/WebDAV plugins compose them:

- `plugin.js` = the assistant (interaction, extraction, all providers).
- `device.json` = a thin on-device Ask screen for the one wire format
  the declarative catalog can express generically (OpenAI-compatible
  chat completions), reusing the browser card's settings file.

## Flows

### Browser ask (main flow)

```
browser (File Manager page, plugin.js)
  ├─ GET /api/files?path=…            list books in folder
  ├─ GET /download?path=book.epub     bytes → JSZip → container.xml →
  │                                    OPF (title/creator/manifest/spine)
  │                                    → chapter texts (tags stripped)
  ├─ user trims passage / Find in book (in-page search over chapters)
  ├─ POST /api/relay {plugin, method, url, headers, body}
  │     └─ device → HTTPS provider   (non-streaming; 64 KB response cap)
  ├─ render answer (escaped, minimal safe Markdown), keep history
  └─ api.writeFile(dest, base64)      <Title> - AI Notes.md next to the
                                       book, notebook.md in api.dir, or
                                       /.crosspoint/assistant.json (settings)
```

Provider request/response shapes mirror assistant.koplugin's handlers
(`openai`, `responses`, `anthropic`, `gemini`), including its POST body
construction and error-message extraction, reimplemented in JS for the
relay. There is no streaming: `api.relay` delivers a complete body, so
the plugin asks for concise answers and caps `max_tokens` (default 1200).

### On-device ask (device.json)

`PluginCatalogActivity` substitutes `{cfg.*}` from
`/.crosspoint/assistant.json`, `{query_raw}` from the on-device Search
keyboard, then sends the templated body. Our manifest:

- `browse.url` = `{cfg.base_url}/chat/completions`, headers carry
  `Bearer {cfg.api_key}` — hence OpenAI-compatible providers only.
- `browse.lists` are one-tap passage tasks. Opening a list fires its
  body immediately with `{cfg.context}` (the synced passage) baked in —
  no typing needed. The first list (Summarize) is the default
  `browse.body`.
- `browse.search.body` is the generic Ask template; firmware search
  replaces the list body, so Search always means "ask about the passage".
  The "Ask a question" list body handles the empty-query first open by
  instructing the model to reply with a hint.
- Response mapping: `items: "choices"`, `title` and `description` both
  map to `message.content`, `id` to `index`. The row shows the answer
  text; Confirm opens the generic Details activity whose description is
  paged full text ("More"/Details in that screen reads it all).
  Pressing the Details screen's primary button ("Fetch") would start a
  catalog download — this manifest has no `download` block, so it fails
  harmlessly; the README tells users to press Back instead. There is no
  read-only item type in the catalog vocabulary; this is the honest
  wart of reusing it for answers.

Header/token note: with no `token`/`auth` block the catalog is
token-less (the key rides in `{cfg.api_key}`), so a 401 lands on the
firmware's not-signed-in screen pointing at the web UI — which is where
setup happens anyway.

### Settings sync

One file, two readers, very different caps:

- `plugin.js` reads/writes `/.crosspoint/assistant.json` via
  `/download` + `api.writeFile` (256 KB write cap).
- `PluginCatalogActivity`/`PluginHttp::loadConfigFile` reads it as
  `{cfg.*}` with a **2 KB cap** and JSON-decodes values
  (`MAX_TOKEN_FILE_SIZE = 2 * 1024` in `src/util/PluginHttp.cpp`).

So `buildCfgObject()` in plugin.js sanitizes the synced passage for
verbatim template substitution (single line; `"`, `\`, `{`, `}` removed
— substitution is in cfg-then-query order, so braces would otherwise be
re-read as templates, and quotes would break the JSON body) and shrinks
it until the whole file fits under 1900 bytes. The browser card keeps
using the full passage; only the on-device copy is shortened.

## Firmware limits this design respects

| Limit | Value | Source (crosspoint-reader) | Consequence here |
|---|---|---|---|
| `device.json` size | < 8 KB (`MAX_MANIFEST_SIZE`) | `PluginCatalogActivity.cpp`, `docs/sd-plugins.md` | Compact repeated bodies; validated in tests. |
| Config/token file read | 2 KB | `PluginHttp.cpp` | `CONFIG_MAX_BYTES = 1900`; synced passage truncated. |
| Relay response body | 64 KB | `CrossPointWebServer.cpp` (`RELAY_BODY_LIMIT`) | Non-streaming, concise prompts, default `max_tokens` 1200. |
| Plugin-fs write | 256 KB | `docs/webserver-endpoints.md` | Notes/config are small `.md`/JSON. |
| Browse response | 1 MB streamed to SD | `PluginCatalogActivity.cpp` | Chat responses are a few KB; fine. |
| Details fetch | 24 KB | `docs/sd-plugins.md` | Not used (no `details_url`); answer rides in `description`. |
| Catalog search in body | `{query_raw}` verbatim | `docs/sd-plugins.md` | Typed `"`/`\` can break the JSON body — documented limitation, same contract as BookFusion's plugin. |
| Plugin folder name (events) | ≤ 23 bytes etc. | `docs/plugin-events.md` | Events surface unused; name `assistant` is short regardless. |
| Relay/firmware TLS | encrypted, peer not verified (no CA bundle) | `docs/webserver-endpoints.md` | Firmware-wide; called out in README security section. |

## What deliberately is not here (and what it would take)

- **Highlight/position awareness.** No plugin surface exposes the
  reader's selection, page text, or progress-as-text (events carry only
  book path + percent). Needs a firmware feature or a source-patch fork.
- **Streaming.** The relay buffers whole bodies. A streaming UI would
  need a firmware endpoint that forwards SSE chunks to the browser.
- **Web-search tool loop.** Feasible entirely in `plugin.js` (relay to
  Tavily/Exa/SearXNG, then a second relay call with results — the same
  loop assistant.koplugin runs with its `tool_executor`). Left out of v1
  to keep the credential surface to one provider key; it is the natural
  next step and needs no firmware change.
- **Whole-book X-Ray/Recap.** The browser has the full extracted book
  text, so chapter-sampled prompts are possible, but token/relay limits
  on ESP32-C3 make passage-scoped prompts the reliable default.
- **KOReader progress sync of notes.** CrossPoint already syncs reading
  progress (KOSync); notes are plain files so they can be synced by
  whatever file sync the user runs.

## Testing

`npm test` (Node, no deps, no network) covers:

- Wire formats: request builders and response parsers for all four
  handlers, error extraction, 429 retry timing.
- Pure logic: config size cap + sanitization, message assembly/history
  trimming, EPUB OPF/container/spine parsing, HTML→text, TXT chunking,
  in-book search snippets, note rendering, safe Markdown rendering
  (XSS/link neutralization), flashcards parsing.
- UI integration against a fake host (fake DOM, programmable
  `fetch`/`relay`/`writeFile`, fake JSZip): settings save, presets,
  test connection, Ask + prompt buttons + follow-up history, error
  surfacing, TXT/EPUB loading, Find, save-note destinations, and
  device-passage sanitization end to end.
- `device.json`: firmware-order template substitution produces valid
  chat requests for every list and for Search; response field mapping
  extracts the answer; the documented `"`-in-query limitation is
  asserted so a future manifest change can't silently alter it.

`npm run validate` additionally checks bundle consistency (versions,
catalog files, caps, no committed device secrets) and
`npm run package` builds the install zip. On-device behaviour beyond
the documented simulator (rendering, heap, TLS to each provider) still
needs a real X3 smoke test — see the README troubleshooting notes for
the expected failure shapes.
