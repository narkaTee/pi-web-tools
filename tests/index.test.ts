import assert from "node:assert/strict";
import { readFile, rm } from "node:fs/promises";
import { afterEach, test } from "node:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import extension from "../src/index.ts";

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
extension({
	registerTool: (tool: TestTool) => tools.set(tool.name, tool),
} as unknown as ExtensionAPI);
const originalFetch = globalThis.fetch;
const originalKey = process.env.BRAVE_SEARCH_API_KEY;
afterEach(() => {
	globalThis.fetch = originalFetch;
	if (originalKey === undefined) delete process.env.BRAVE_SEARCH_API_KEY;
	else process.env.BRAVE_SEARCH_API_KEY = originalKey;
});
const execute = (name: string, args: object, signal?: AbortSignal) => {
	const tool = tools.get(name);
	assert.ok(tool);
	return tool.execute("test", args, signal, undefined, {});
};
const text = (result: TestResult) => result.content[0].text as string;

test("registers both tools", () => {
	assert.deepEqual([...tools.keys()], ["web_search", "web_fetch"]);
});

test("reports fetch HTTP errors", async () => {
	globalThis.fetch = (async () =>
		new Response("failed", { status: 429 })) as typeof fetch;
	const result = await execute("web_fetch", { url: "https://example.com" });
	assert.equal(result.isError, true);
	assert.match(text(result), /429: failed/);
});

test("validates URLs and rewrites GitHub blob links", async () => {
	assert.equal(
		(await execute("web_fetch", { url: "file:///etc/passwd" })).isError,
		true,
	);
	assert.equal(
		(await execute("web_fetch", { url: "not a URL" })).isError,
		true,
	);
	globalThis.fetch = (async (input, init) => {
		assert.equal(
			String(input),
			"https://raw.githubusercontent.com/a/b/main/file.txt",
		);
		assert.equal(init?.redirect, "follow");
		return new Response("plain text", {
			headers: { "content-type": "text/plain" },
		});
	}) as typeof fetch;
	const result = await execute("web_fetch", {
		url: "https://github.com/a/b/blob/main/file.txt",
	});
	assert.match(text(result), /plain text/);
});

test("extracts HTML and respects final redirect URL", async () => {
	globalThis.fetch = (async () => {
		const response = new Response(
			"<html lang='en'><head><title>Example</title></head><body><article><h1>Example</h1><p>Useful content for the reader.</p></article></body></html>",
			{ headers: { "content-type": "text/html" } },
		);
		Object.defineProperty(response, "url", {
			value: "https://example.com/final",
		});
		return response;
	}) as typeof fetch;
	const result = await execute("web_fetch", {
		url: "https://example.com/start",
	});
	assert.equal(result.details.finalUrl, "https://example.com/final");
	assert.match(text(result), /Useful content/);
	assert.match(text(result), /Language: en/);
});

test("saves truncated output to a temporary file", async () => {
	globalThis.fetch = (async () =>
		new Response("a\n".repeat(3000), {
			headers: { "content-type": "text/plain" },
		})) as typeof fetch;
	const result = await execute("web_fetch", { url: "https://example.com" });
	assert.match(text(result), /Output truncated/);
	const path = result.details.fullOutputPath;
	try {
		assert.match(await readFile(path, "utf8"), /a\na\na/);
	} finally {
		await rm(path.substring(0, path.lastIndexOf("/")), {
			recursive: true,
			force: true,
		});
	}
});

test("propagates cancellation while reading a response body", async () => {
	const controller = new AbortController();
	globalThis.fetch = (async (_input, init) => {
		const signal = init?.signal as AbortSignal;
		return {
			ok: true,
			text: () =>
				new Promise((_resolve, reject) => {
					signal.addEventListener("abort", () => reject(signal.reason), {
						once: true,
					});
					controller.abort(new Error("cancelled"));
				}),
		} as Response;
	}) as typeof fetch;
	await assert.rejects(
		execute("web_fetch", { url: "https://example.com" }, controller.signal),
		/abort|cancel/i,
	);
});

test("propagates an already aborted signal", async () => {
	const controller = new AbortController();
	controller.abort();
	globalThis.fetch = (async (_input, init) => {
		assert.ok(init?.signal);
		init.signal.throwIfAborted();
		throw new Error("unexpected");
	}) as typeof fetch;
	await assert.rejects(
		execute("web_fetch", { url: "https://example.com" }, controller.signal),
	);
});
