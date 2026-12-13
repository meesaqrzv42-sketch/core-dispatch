# CORE Dispatch

A free breaking-news desk for CORE Media. Every 10 minutes a GitHub Action reads the RSS feeds and public Telegram
channels in `sources.json`, writes `site/data/stories.json` and publishes the dashboard to GitHub Pages.

- **Add or remove a source:** edit `sources.json`. Websites try their own RSS feeds first, then a Google News search of
  their domain. Telegram channels are read from `t.me/s/<channel>`.
- **Create package** sends the story to the private `core-packages` repo as an issue. Claude writes the package there.
- The site shows headlines, short snippets and links to the original publishers, never full articles.
- Run locally: `node scripts/fetch.mjs`, then serve `site/` with any static server.
