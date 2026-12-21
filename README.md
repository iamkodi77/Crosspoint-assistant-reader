# AI Reading Assistant for CrossPoint (XTEink X3 / X4)

Ask an AI about the book you are reading — summarize, explain, translate,
dictionary help, vocabulary, flashcards and free-form questions — without
leaving your reader, and save the answers as notes you can read in the
CrossPoint Library.

This is a CrossPoint **SD-card plugin**, modelled on the
[KOReader assistant.koplugin](https://github.com/omer-faruq/assistant.koplugin)
project. It is **not** a Lua port: stock CrossPoint firmware has no Lua or
KOReader plugin runtime. Instead it is built on CrossPoint's own plugin
surfaces, so **no firmware rebuild or reflash is needed** — copy one folder
to the SD card, enable plugins, and go.

| Surface | File | What it does |
|---|---|---|
| Browser plugin (`mount: "files"`) | `assistant/plugin.js` | Main assistant UI in the device web UI's File Manager page: provider settings, book text extraction, prompts, chat, saving notes. Runs in your phone/computer browser; AI calls go through the reader's relay (`api.relay`), so there are no CORS or key-in-browser-network issues. |
| On-device catalog | `assistant/device.json` | A small "AI Assistant" screen under **Home → Plugins** on the X3 itself. Pick a passage task (Summarize, Explain, Translate…) or type a question with Search; the answer opens in the catalog's Details view. OpenAI-compatible providers only. |
| Shared settings | `/.crosspoint/assistant.json` (created on the card) | Provider URL/key/model/language plus the passage synced for on-device Ask. Written by `plugin.js`, read by `device.json` as `{cfg.*}`. |

## Features (browser card)

- **Providers:** OpenAI Chat Completions, OpenAI Responses, Anthropic,
  Google Gemini, plus OpenAI-compatible presets for DeepSeek, OpenRouter,
  Groq, Mistral and Ollama (LAN), or any custom compatible endpoint.
- **Books on the card:** list EPUB/TXT/MD in the current File Manager
  folder, load one (EPUB spine text is extracted in the browser with
  JSZip), pick a chapter, or use **Find in book** to pull up a passage
  around a word/phrase. Paste text directly if you prefer.
- **Prompt buttons** adapted from assistant.koplugin: Explain, Summarize,
  Translate, Dictionary (book-aware), Vocabulary, Grammar, Simplify,
  Key Points, ELI5, Historical Context, Flashcards (JSON cards rendered
  as a list), and Identify book (title/author from the opening text).
- **Free Ask with follow-ups:** conversation history is kept in the page
  and sent with follow-up questions; prompt answers can be followed up too.
- **Save to SD:** answers save as a Markdown note next to the book
  (`<Title> - AI Notes.md`, readable in the Library), or append to a
  notebook in the plugin folder. Optional auto-save per answer.
- **On-device Ask:** "Send passage to device" syncs a short, cleaned
  passage; on the X3, **Home → Plugins → AI Assistant** runs passage
  tasks or a typed question and shows the answer in Details.
- **Test connection + Fetch models** per provider, 429 retry with
  backoff/`Retry-After`, and provider error messages surfaced in the card.

## Requirements

- An XTEink X3/X4 (or other CrossPoint reader) running CrossPoint with
  SD-card plugins enabled: **Settings → Connectivity → Plugins → Enabled**.
  If you are still on stock XTEink firmware, install CrossPoint first
  (see <https://crosspointreader.com>) — this plugin needs CrossPoint's
  plugin system.
- The reader online in **File Transfer → Join a Network** (or Create
  Hotspot) whenever you use the web card or on-device Ask.
- A phone or computer browser on the same network for the web card.
  Typing API keys and questions there is far easier than on the reader.
- An API key for at least one provider (or a local Ollama reachable from
  the reader's network).

## Install

Copy the `assistant/` folder from this repo to one of CrossPoint's plugin
roots on the SD card:

```
/.crosspoint/plugins/assistant/manifest.json
/.crosspoint/plugins/assistant/plugin.js
/.crosspoint/plugins/assistant/device.json
/.crosspoint/plugins/assistant/README.md
```

(`/plugins/assistant/` and `/.plugins/assistant/` also work.) Then enable
plugins (above), start File Transfer → Join a Network, and open
`http://crosspoint.local` (or the device IP) in a browser — the card is on
the File Manager page.

Other ways:

- **Prebuilt zip:** run `npm run package` (or use a release zip), unzip it
  at the SD card root; it creates `.crosspoint/plugins/assistant/` for you.
- **Plugin Hub / Plugin Store:** this repo ships `catalog.json` in the
  store format, with `base` pointing at `assistant/` on `main`. If your
  store/Hub accepts a custom catalog URL, point it at
  `https://raw.githubusercontent.com/iamkodi77/Crosspoint-assistant-reader/main/catalog.json`.

## Quick start

1. On the X3: **Settings → Connectivity → Plugins → Enabled**, then
   **Home → File Transfer → Join a Network**.
2. Browser → `http://crosspoint.local` → File Manager → scroll to
   **AI Reading Assistant**.
3. Pick a preset, paste your API key (on the computer — no painful
   e-ink typing), **Test connection**, **Save settings**.
4. **Folder → List books → Load book**, trim the passage box to your
   highlight (or Find in book), then tap a prompt or type a question.
5. **Save note next to book (.md)**, then read the note in the X3 Library
   like any other book.
6. Optional on-device flow: **Send passage to device**, then on the X3
   **Home → Plugins → AI Assistant** → pick a task → open the answer
   with **Details**. For your own question pick *Ask a question* and use
   the **Search** action to type it.

Providers at a glance (defaults are starting points — fetch the model
list in the card for current names):

| Preset | Format | Base URL |
|---|---|---|
| OpenAI | OpenAI chat | `https://api.openai.com/v1` |
| DeepSeek | OpenAI chat | `https://api.deepseek.com/v1` |
| OpenRouter | OpenAI chat | `https://openrouter.ai/api/v1` |
| Groq | OpenAI chat | `https://api.groq.com/openai/v1` |
| Mistral | OpenAI chat | `https://api.mistral.ai/v1` |
| Ollama | OpenAI chat | `http://<your-PC-LAN-IP>:11434/v1` (the reader makes the call, so `localhost` would be the reader itself) |
| Anthropic | Messages | `https://api.anthropic.com/v1` |
| Google Gemini | Gemini | `https://generativelanguage.googleapis.com/v1beta/models` |
| OpenAI (Responses) | Responses | `https://api.openai.com/v1` |
| Custom | OpenAI chat | anything OpenAI-compatible |

## How it works

```
Phone/computer browser (File Manager page)
  plugin.js ── picks book, extracts text, builds messages
      │
      ├─ api.relay() ──► reader ──HTTPS──► AI provider
      │                     ▲ response back through the relay (64KB cap)
      ├─ api.writeFile() ─► SD: /.crosspoint/assistant.json (settings),
      │                          <Book> - AI Notes.md, notebook.md
      └─ /api/files, /download ─► read books/config from SD

XTEink X3 (no browser)
  Home → Plugins → AI Assistant (device.json catalog)
      └─ POST {cfg.base_url}/chat/completions with the synced passage
         and optional typed question ──► answer rows ──► Details view
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the firmware
constraints this design works around (relay caps, the 2 KB config-file
read cap, the 8 KB manifest cap, no streaming, no highlight access).

## Differences from the KOReader plugin

The KOReader plugin lives inside the reading app: it sees your highlight,
your reading position, your notes, and can stream token-by-token. The
CrossPoint plugin API exposes none of that to SD plugins, so some
features map differently:

| KOReader assistant | Here |
|---|---|
| Highlight → AI Assistant menu | You trim/load a passage in the web card (chapter loader + Find in book + paste). There is no plugin access to on-device highlights or selection. |
| Streaming responses | Not possible through `api.relay` (it delivers a complete body, capped at 64 KB). Answers are concise by design; lower *Max tokens* if a call fails. |
| Web-search tool loop (Tavily/Exa/…) and built-in search | Not in v1. Answers come from the model only — suitable for explaining your passage, not for breaking news. See the roadmap in ARCHITECTURE.md. |
| Whole-book X-Ray / Recap / annotation analysis | Passage/chapter based in the browser card. "Identify book" from the opening text is included. |
| Term X-Ray (whole-book scan) | Find in book jumps to a passage around the term; send that passage for explanation. |
| Notebook, quick notes, auto-save | Save `.md` note next to the book, append-to-notebook in the plugin folder, optional auto-save checkbox. |
| Gesture shortcuts, dictionary-popup buttons | No equivalent surface in CrossPoint plugins. |
| UI provider/model management | Presets + Fetch models + Test in the web card; settings shared with the on-device screen via `/.crosspoint/assistant.json`. |
| Offline dictionaries | Use CrossPoint's built-in StarDict dictionaries (separate plugin); the AI Dictionary prompt works from the passage. |

And a CrossPoint-specific advantage: saved `.md` notes show up in the
Library and read like books, and the on-device Ask screen needs no
browser once a passage is synced.

## Limits & troubleshooting

- **"Settings saved" but on-device Ask shows a sign-in/error screen:**
  the on-device screen needs an OpenAI-compatible provider and a valid
  key in `/.crosspoint/assistant.json`. Anthropic/Gemini presets work in
  the browser card only. Also keep that file small — the firmware reads
  it with a 2 KB cap; the plugin enforces this by shortening the synced
  passage (the browser card is unaffected).
- **Relay/request failed or an answer seems cut off:** the relay caps
  responses at 64 KB and long passages/prompts make big requests. Trim
  the passage and lower *Max tokens* (default 1200). If a reasoning
  model rejects the `temperature`/`max_tokens` fields outright, clear
  those two fields in the card (they are then omitted; Anthropic still
  gets its required token limit).
- **Typed on-device question fails:** `{query_raw}` is substituted
  verbatim into a JSON template (the same contract other catalog plugins
  use), so avoid `"` and `\` in the typed question. The synced passage
  is cleaned automatically (`"` → `'`, newlines collapsed, braces
  neutralised).
- **Details screen shows a "Fetch" button:** that is the generic catalog
  button; this plugin has no download. Read the answer, then press Back.
  Do not press Fetch.
- **Book not listed / cannot load:** only `.epub`/`.txt`/`.md` in the
  chosen folder are listed. XTC books have no extractable text here —
  paste the text instead.
- **Card missing in the web UI:** plugins must be enabled and File
  Transfer running; reload the File Manager page after copying files.
- **429 / quota errors:** the plugin retries briefly with backoff, then
  surfaces the provider's message (check your provider's billing/limits).

## Security & privacy

- Your **API key is stored in plain text** in `/.crosspoint/assistant.json`
  on the SD card (inherent to how CrossPoint plugins receive credentials;
  the same model as the WebDAV plugin). Anyone with the card or with
  access to the reader's web UI can read it. Keep the card private, and
  never commit `assistant.json` or a card image to git (`.gitignore`
  covers it).
- Passages, questions and answers are sent to **the provider you
  configure**, from the reader via its relay. Local Ollama keeps text on
  your LAN (still subject to your own server's logging).
- The web UI and relay are on your local network in File Transfer mode;
  CrossPoint's web server has no login — only use it on a network you
  trust. CrossPoint's plugin docs also note outbound TLS is encrypted
  but the peer is not verified (the transport ships no CA bundle); that
  is a firmware-wide property of every catalog/relay plugin, worth
  knowing before you paste keys on untrusted networks.
- The plugin never sends anything at load or on a timer; jobs/actions
  are limited to a `ping` smoke check. (See `api.registerAction` in
  `plugin.js`.)

## Development

```
assistant/            the plugin folder (copy this to the card)
  manifest.json       web UI card metadata (mount: files)
  plugin.js           browser assistant (UI + providers + EPUB/TXT)
  device.json         on-device catalog (OpenAI-compatible Ask)
  README.md           short on-card instructions
catalog.json          Plugin Store/Hub entry for this repo
scripts/validate.mjs  bundle checks (caps, consistency, no secrets)
scripts/package.py    builds dist/crosspoint-ai-assistant.zip
test/                 Node tests: plugin.test.mjs (fake host),
                      device-manifest.test.mjs (firmware substitution sim)
docs/ARCHITECTURE.md  surfaces, caps, flows, future work
```

```sh
npm test            # node --test, no dependencies, no network
npm run validate    # manifest/catalog/cap checks
npm run package     # dist zip for manual install
```

To add a provider preset edit `PROVIDERS`, and a prompt button edit
`PROMPTS`, in `assistant/plugin.js`. To change on-device tasks edit the
`lists`/`search.body` templates in `assistant/device.json` (keep the file
under 8 KB and remember bodies are substituted verbatim — avoid raw
quotes inside template values). **Version bump checklist:** `version` in
`assistant/manifest.json` + `assistant/device.json` + `catalog.json`,
and `PLUGIN_VERSION` in `assistant/plugin.js` — `validate`/`npm test`
check most of these.

## Credits & license

Based on the KOReader
[assistant.koplugin](https://github.com/omer-faruq/assistant.koplugin)
by omer-faruq and contributors: prompt wording and the provider/prompt
concepts are adapted from that project (GPL-3.0, see `LICENSE`).
The CrossPoint plugin contract follows the firmware docs
(`docs/sd-plugins.md`, `docs/plugin-events.md`,
`docs/webserver-endpoints.md` in crosspoint-reader/crosspoint-reader)
and the sd-plugins examples. This project is not affiliated with
XTEink or the CrossPoint project.

Released under the GNU General Public License v3.0 or later.
