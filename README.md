# Wayfinder

[![Wayfinder checks](https://github.com/Ga-lib/goal-browser-agent/actions/workflows/checks.yml/badge.svg)](https://github.com/Ga-lib/goal-browser-agent/actions/workflows/checks.yml)

A browser agent. Give it a goal and it moves through real web pages, one action at a time, until the goal is met.

**Live:** <https://wayfinder.xahangalib19.workers.dev> (no sign-up)

![The agent finds when the University of Dhaka was founded, with the link it is about to click marked on the page](docs/screenshot.png)

## How it works

```mermaid
flowchart LR
  G((Goal)) --> L[Look: number everything usable]
  L --> C[Choose one action]
  C --> A[Act in Chrome]
  A -->|new page, or why it failed| L
  C -->|finish with a quote| V{Quote on the page?<br/>Second model agrees?}
  V -->|no, and why| L
  V -->|yes| D((Done))
```

1. **Look.** Each visible link, button, field and menu gets a number. The model reads that list and the page text, not the HTML. A Wikipedia article can have 700 links, so only the 60 that fit the goal best are sent, with the lines of text that fit best.
2. **Choose.** The model returns one action as JSON, and it sees its own history.
3. **Act.** Chrome does it. A failure is not the end: the agent reads why it failed and tries something else.
4. **Check.** To finish, the agent must copy a quote from the page. Code checks that the quote is really there. Then a model from another family decides if the goal is met. If not, its reason goes back to the agent.

The run in the picture shows this. Wikipedia replaced its search box when it was clicked, so typing failed. The agent tried again, searched, opened the article and finished in four steps.

## When it stops

| Reason | Result |
| --- | --- |
| The quote is real and the checker agrees | Goal met |
| 14 steps, 110 seconds or 3 rejected answers | Goal not met, with its last answer marked as not accepted |
| The site cannot answer the goal | The agent gives up and says why |
| The same action a third time on the same page | Blocked, so it cannot go in circles |

## Safety

- The public demo stays on six sites. Links and scripts that lead elsewhere are refused or undone.
- Password, email, phone and file fields are not shown to the model, so it cannot fill them in.
- Page text is given to the model as data, with a rule to ignore instructions in it. The limits above are in code, so they hold even if a page fools the model.

## Results

In the last check of the live site, all four test goals were met, in two to four steps each: a price and stock count, a founding year, a birth date and place, and a detail in the Python docs. That is a small test. [Live goals](.github/workflows/live.yml) repeats two of them every week.

| File | Purpose |
| --- | --- |
| `src/agent.ts` | The loop, the prompts and the final check |
| `src/browser.ts` | Reads pages and carries out actions |
| `src/sites.ts` | Where the agent may go |
| `src/run.ts` | One Durable Object per run: owns the browser, saves events and pictures |
| `test/` | A small shop on this machine, used with a real Chrome |
| `public/` | Interface in plain HTML, CSS and JavaScript |

## Run it

```bash
npm install
npm test           # needs Chrome, but no internet and no account
npm run dev        # needs a free Cloudflare account
npm run deploy
```

To let your own copy use other sites, add them to `src/sites.ts`.

Everything runs on the free Cloudflare Workers plan: Chrome from Browser Run, and GPT-OSS and Gemma 4 from Workers AI. The free plan has ten browser minutes per day, so the site starts at most ten live runs per day. Saved runs always play.

## Limits

- It reads text and not pictures, so it cannot use a chart or a map.
- It does not see content inside frames.
- It works on one tab, without signing in.

## License

Code: [MIT](LICENSE). The saved pictures show pages from Wikipedia ([CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)), Quotes to Scrape and the Python documentation, and belong to their owners.
