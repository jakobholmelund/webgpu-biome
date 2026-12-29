# Letting a language model work on a page

A made place (`grove.html?seed=7`) and the studio (`studio.html`) can be worked on by a person's own AI app: Claude,
Codex, Cursor or whatever speaks MCP. The person sees each change land and can take it back.

| File | What it is |
| --- | --- |
| `words.ts` | An edit, and the table that says which edits there are. From the table come the check of what others send, the short form in a link, the guide a model reads, and a JSON schema. |
| `desk.ts` | Look, change, undo: the same for every page. A page gives it a `Bench`. |
| `link.ts` | The tab's side of the connection: calls come in, answers go out. Off until the person presses "Connect your AI". |
| `card.ts` | What the person sees of it. |
| `../places/made/edits.ts`, `../places/made/bench.ts` | A place's edits and its bench. |
| `../studio/edits.ts`, `../studio/bench.ts` | The studio's. |
| `../studio/kept.ts`, `../studio/grow.ts` | The person's shelf of kept trees, and how one tree is grown. |
| `../places/made/own.ts`, `../places/made/own-worker.ts` | A kept tree made ready to stand in a place. |
| `../../tools/steer-link.ts` | The other side, inside the dev server: `/mcp` for the app, `/steer/*` for the tab. |

Rules: nothing a stranger sends is ever run as code. Everything is read by `readEdit`. All or nothing: if one edit is
not understood, none is made. One call is one step back. The app never takes back what the person did, and an hour they set
by hand is such a step. What the app says (`why`) is shown as text only.

`createDesk(bench, () => sessionStorage)` keeps the steps of a tab's last four pages, by their addresses: after a visit to
the studio a place's changes can still be taken back.

## The connection

```
Claude Code, Codex, Cursor …  --MCP over HTTP-->  /mcp in the dev server  --events-->  the tab: link.ts, its desk
```

It is there only where `vite` or `vite preview` serves the pages (`tools/steer-link.ts`, a plugin). A build has
no server for it and shows no button: it asks for one only when it is opened on this machine, and the site's own build
does not carry the card at all.

For a page with a desk, two lines:

```ts
import { mountCard } from "./steer/card.ts"; // a plain import at the top: link.ts has to come before the first frame
mountCard(desk, { corner: "bottom right" }); // once the page can be worked on; `away: [side, end]` in px, usually [18, 18]
```

`mountCard` takes `desk.onStep` and `desk.onBusy` over and goes on calling what stood there, so set your own before it.

To connect an app, once: `claude mcp add --transport http biome http://localhost:5173/mcp`, or
`codex mcp add biome --url http://localhost:5173/mcp`, or the address as `url` in Cursor's `mcp.json`. The address holds the port:
a second dev server beside the first has another one.

What holds:

- **Four tools**: `open`, `look`, `change`, `undo`. `open` alone is the server's: it writes an address, and the tab goes
  there and connects again by itself. Without a tab it answers with a link (`?ai=1`), whose page asks the person first.
  With the page `"back"` it brings the one before as it was left, so an app can go to the studio and come back to its place.
- **Who may speak to it.** Only this machine, by its own names (`Host` and the socket), not through a tunnel or a proxy
  (`X-Forwarded-For`, `Via` and their like), and no other site (`Origin`, `Sec-Fetch-Site`). The tab's side takes requests from these pages alone. Any program on this machine can call `/mcp`,
  as it can any local server, but nothing reaches a page before the person has pressed the button.
- **An answer in 47 seconds**, because Codex gives up at 60. What takes longer goes on in the tab: the app is told so, and
  its next `look` waits for it and brings what came of it.
- **One tab at a time**: the one the person was last in. The tab remembers in `sessionStorage` that it was connected, until "Stop".
- **"Stop"** answers the app at once. A change that is under way still lands, and can be taken back on the card.
- **A covered tab.** A browser gives a page behind another window no frames. While a call is worked on, link.ts runs the
  page's `requestAnimationFrame` calls by a worker's clock instead, about 16 a second. So a bench can wait for frames as
  usual. It must not wait on long chains of `setTimeout`: a covered page has those once a second.
- **Text from the app is text**: `textContent`, never HTML.

## A tree from the studio in a place

The studio's edit `keep` (and the button "Keep this tree") puts a tree on a shelf in this browser: a name and its recipe,
such as `Oak/1/age,0.6/lean,14,90`, never the tree itself. At most 12. In a place `trees` takes the name as a kind, so
the words of a place are made for the trees at hand (`placeWords(names)`), and a bench reads them anew for each call.
A place's state and address hold the recipe (`&tree=name:recipe`): a link shows the same tree to whoever has never kept it.

The place grows it in a worker, which takes seconds, or up to 40 for a large one, and keeps the result in the browser's
cache under the recipe and the tree library's version. It stands in a second set of trees beside the baked one
(`Changing.prepare` in `../places/make.ts`) with the same light, wind, shade and distances. At most 6 kinds and 600 trees.

## Waiting for the graphics card

A page that shows nothing new gets the card's answers late when other pages keep the card busy: up to a minute was
measured. Wait with `workDone` and `answered` (`../answered.ts`), not with `onSubmittedWorkDone` alone.

To try it with a real app and nobody at the screen: `node tools/steer-try.mjs --page "grove.html?seed=7"` prints
`ready http://localhost:PORT/mcp` and holds the page for a few minutes. The guards and the protocol are tested in
`test/steer-link.test.ts`.
