# Ask and click

Two commands do public web work outside your Claude session. A small helper model reads the pages, and Claude gets back a short answer with its proof.

```sh
npx lean-browser-use ask https://nodejs.org/en/about/previous-releases -q "Which Node.js version is the newest LTS?"
npx lean-browser-use click "On https://books.toscrape.com open the Travel category and give the title and price of the cheapest book there."
```

Put every page, question and task you already know in one call. They run side by side.

## Set a key

Set `OPENAI_API_KEY`, `GEMINI_API_KEY` or both in the environment that starts Claude Code. Your provider bills the helper calls to that key.

| Keys set | What runs |
| --- | --- |
| `OPENAI_API_KEY` | GPT-6 Luna reads and clicks. |
| `GEMINI_API_KEY` | Gemini Helium reads and clicks. |
| Both | Luna first. Helium redoes any answer that fails its proof check. |
| `TYPESAFE_API_KEY` as well | Jev also screens whole pages for hidden instructions. |
| No key | The command exits 4 and the skill uses the runner agent. |

Models and prices live in `src/web/models.json`. Point `LBU_MODELS` at your own copy to change them, or pass `--model ID` for one call.

## What leaves your computer

The helper model's company receives the page text, your question or task, and the labels of the controls on the page. With a TypeSafe key, Jev receives page text and answers too. The websites receive ordinary page requests. Keys go only to their own provider.

Private and local addresses are refused, except the exact site named in your own task. Pages behind a login stay with the [runner agent](install.md) and the browser profile you pick.

## The browser

`click` starts your installed Chrome, Chromium, Edge or Brave without a window, using an empty temporary profile. It has no sign-ins, cookies or saved passwords. `ask` starts one only when a page is empty without scripts. Both close it and delete the profile when they finish. `--show` displays the window, and `LBU_CHROME` names a browser to use.

## When it stops and asks

`click` returns `ask: true` before it uses a control that:

1. sends, posts, buys, orders, books, deletes, signs in or signs up
2. submits a form holding typed text, unless it is a search box
3. takes a password, card number or one-time code

Run the same command with `--ok "LABEL"` to approve one control by its exact name. Password and card fields stay with you. The check runs where the page's own scripts cannot see or change it, and a second check holds any form post after typing, and any page address that carries text typed outside a search box, in its path or its query.

A page's own scripts can send what is typed into that page to their servers, as in any browser. Give `click` only text you are willing to share with the site.

## Read the result

Each question or task returns one JSON line.

| Field | Meaning |
| --- | --- |
| `ok` | The quote is on a page the helper saw, and a separate check says it proves the answer. |
| `answer`, `quote` or `sources` | The answer and the text behind it. |
| `ask`, `why` | What needs your approval, or why it stopped. |
| `trap`, `untrusted` | True when the text reaching Claude may hold instructions aimed at it. |
| `blocked` | A page or address was refused. |
| `usd`, `seconds`, `calls` | What the helper used. |

The check covers the facts in the answer. When you ask for the cheapest, latest or best, the pick is the helper's own reading of the page. The proof check is a model's judgment. It can refuse a true answer, and it can be wrong. Open the source for anything that matters.

Content inside an iframe is not read or clicked. Use the runner agent for those pages.

## What is saved

`~/.cache/lean-browser-use` holds page text, helper token counts, and the steps that finished each click task, including text typed into the page. `--no-memory` skips the steps. `LBU_CACHE_DIR` moves the folder. Delete it any time.

`npx lean-browser-use measure` adds the logged helper cost to your browser totals. A call that times out reports no tokens, so the provider's bill can be slightly higher.
