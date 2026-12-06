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
const request = { query: "test", count: 10, offset: 0 };
const errorResponse = (code: string, status = 429, reset = "0, 1000") =>
	Response.json(
		{ error: { code } },
		{ status, headers: { "X-RateLimit-Reset": reset } },
	);

test("retries rate limits and returns the successful response", async () => {
	process.env.BRAVE_SEARCH_API_KEY = "secret";
	let calls = 0;
	globalThis.fetch = (async () =>
		++calls < 3
			? errorResponse("RATE_LIMITED")
			: Response.json({
					web: { results: [{ title: "Success" }] },
				})) as typeof fetch;
	const results = await braveProvider.search(request);
	assert.equal(calls, 3);
	assert.equal(results[0].title, "Success");
});

test("stops after three retries", async () => {
	process.env.BRAVE_SEARCH_API_KEY = "secret";
	let calls = 0;
	globalThis.fetch = (async () => {
		calls++;
		return errorResponse("RATE_LIMITED");
	}) as typeof fetch;
	await assert.rejects(braveProvider.search(request), /retry later/i);
	assert.equal(calls, 4);
});

test("does not retry quota, billing, or unknown errors", async () => {
	process.env.BRAVE_SEARCH_API_KEY = "secret";
	for (const [code, status, message] of [
		["QUOTA_LIMITED", 429, /monthly request quota/i],
		["CREDIT_EXHAUSTED", 402, /top up/i],
		["USAGE_LIMIT_EXCEEDED", 402, /usage limit/i],
		["OTHER", 429, /OTHER/],
		["RATE_LIMITED", 500, /rate limit/i],
	] as const) {
		let calls = 0;
		globalThis.fetch = (async () => {
			calls++;
			return errorResponse(code, status);
		}) as typeof fetch;
		await assert.rejects(braveProvider.search(request), (error: Error) => {
			assert.ok(error instanceof SearchProviderError);
			assert.match(error.message, message);
			return true;
		});
		assert.equal(calls, 1);
	}
});

test("aborting during backoff stops retries", async () => {
	process.env.BRAVE_SEARCH_API_KEY = "secret";
	const controller = new AbortController();
	let calls = 0;
	globalThis.fetch = (async () => {
		calls++;
		setTimeout(() => controller.abort(new Error("cancelled")), 10);
		return errorResponse("RATE_LIMITED", 429, "1, 1000");
	}) as typeof fetch;
	await assert.rejects(
		braveProvider.search(request, controller.signal),
		/abort|cancel/i,
	);
	assert.equal(calls, 1);
});
