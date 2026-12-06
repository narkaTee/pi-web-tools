import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { braveProvider } from "../../../src/search/providers/brave.ts";
import { SearchProviderError } from "../../../src/search/types.ts";

const originalFetch = globalThis.fetch;
const originalKey = process.env.BRAVE_SEARCH_API_KEY;
afterEach(() => {
	globalThis.fetch = originalFetch;
	if (originalKey === undefined) delete process.env.BRAVE_SEARCH_API_KEY;
	else process.env.BRAVE_SEARCH_API_KEY = originalKey;
});
const request = { query: "hello world", count: 10, offset: 0 };

test("sends options and normalizes results", async () => {
	process.env.BRAVE_SEARCH_API_KEY = "secret";
	globalThis.fetch = (async (input, init) => {
		const url = new URL(String(input));
		assert.equal(url.searchParams.get("q"), "hello world");
		assert.equal(url.searchParams.get("country"), "US");
		assert.equal(
			new Headers(init?.headers).get("X-Subscription-Token"),
			"secret",
		);
		return Response.json({
			web: {
				results: [
					{
						title: "Example",
						url: "https://example.com",
						description: "Description",
					},
				],
			},
		});
	}) as typeof fetch;
	const results = await braveProvider.search({ ...request, country: "US" });
	assert.equal(results[0].url, "https://example.com");
	assert.equal(results[0].title, "Example");
});

test("reports HTTP errors", async () => {
	process.env.BRAVE_SEARCH_API_KEY = "secret";
	globalThis.fetch = (async () =>
		new Response("failed", { status: 429 })) as typeof fetch;
	await assert.rejects(braveProvider.search(request), (error: Error) => {
		assert.ok(error instanceof SearchProviderError);
		assert.match(error.message, /429: failed/);
		return true;
	});
});
