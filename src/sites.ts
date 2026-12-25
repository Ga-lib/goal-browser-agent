/**
 * Where the public demo may go. The agent stays on the site it starts on, so a visitor cannot use it
 * to reach private networks, sign-in pages or other people's services.
 */
export interface Site {
  name: string;
  start: string;
  /** Hosts that belong to the site. */
  hosts: string[];
}

export const SITES = {
  wikipedia: { name: "Wikipedia", start: "https://en.wikipedia.org/wiki/Main_Page", hosts: ["en.wikipedia.org"] },
  books: { name: "Books to Scrape", start: "https://books.toscrape.com/", hosts: ["books.toscrape.com"] },
  quotes: { name: "Quotes to Scrape", start: "https://quotes.toscrape.com/", hosts: ["quotes.toscrape.com"] },
  python: { name: "Python docs", start: "https://docs.python.org/3/", hosts: ["docs.python.org"] },
  mdn: { name: "MDN Web Docs", start: "https://developer.mozilla.org/en-US/", hosts: ["developer.mozilla.org"] },
  hackernews: { name: "Hacker News", start: "https://news.ycombinator.com/", hosts: ["news.ycombinator.com"] },
} satisfies Record<string, Site>;

export type SiteName = keyof typeof SITES;

/** True when the address is a normal web page on one of the site's hosts. */
export function belongsTo(site: Site, address: string): boolean {
  try {
    const url = new URL(address);
    return /^https?:$/.test(url.protocol) && !url.username && !url.password && site.hosts.includes(url.host);
  } catch {
    return false;
  }
}
