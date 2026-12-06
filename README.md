# Pi web tools

A Pi extension providing `web_search` and `web_fetch`.

## Install

```sh
pi install npm:@narkatee/pi-web-tools
```

Set `BRAVE_SEARCH_API_KEY` in Pi's environment to use Brave Search.

## Tools

- `web_search` searches the web using providers. Brave is currently the only provider.
- `web_fetch` Fetches and extracts HTML with Mozilla Readability, converting it to Markdown with Turndown. Non-HTML responses are returned as text. GitHub blob links are converted to raw URLs.

## Development

```sh
npm install
npm run check
npm test
```
