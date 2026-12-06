import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { registerSearchTool } from "../../src/search/tool.ts";

type TestResult = {
	isError?: boolean;
	content: { text: string }[];
	details: {
		finalUrl: string;
		fullOutputPath: string;
		results: { url: string }[];
	};
};
type TestTool = {
	name: string;
	execute: (
		id: string,
		args: object,
		signal?: AbortSignal,
		update?: undefined,
		ctx?: object,
	) => Promise<TestResult>;
};
const tools = new Map<string, TestTool>();
registerSearchTool({
	registerTool: (tool: TestTool) => tools.set(tool.name, tool),
} as unknown as ExtensionAPI);
const originalFetch = globalThis.fetch;
const originalKey = process.env.BRAVE_SEARCH_API_KEY;
afterEach(() => {
	globalThis.fetch = originalFetch;
	if (originalKey === undefined) delete process.env.BRAVE_SEARCH_API_KEY;
	else process.env.BRAVE_SEARCH_API_KEY = originalKey;
});
const execute = (args: object) => {
	const tool = tools.get("web_search");
	assert.ok(tool);
	return tool.execute("test", args, undefined, undefined, {});
};

test("reports provider errors as tool errors", async () => {
	delete process.env.BRAVE_SEARCH_API_KEY;
	const result = await execute({ query: "test" });
	assert.equal(result.isError, true);
	assert.match(result.content[0].text, /BRAVE_SEARCH_API_KEY/);
});

test("formats normalized search results", async () => {
	process.env.BRAVE_SEARCH_API_KEY = "secret";
	globalThis.fetch = (async () =>
		Response.json({
			web: {
				results: [
					{
						title: "Example",
						url: "https://example.com",
						description: "Description",
					},
				],
			},
		})) as typeof fetch;
	const result = await execute({ query: "hello world" });
	assert.match(result.content[0].text, /Example/);
	assert.equal(result.details.results[0].url, "https://example.com");
});
