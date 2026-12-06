import type {
	ExtensionAPI,
	TruncationResult,
} from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { Readability } from "@mozilla/readability";
import { JSDOM } from "jsdom";
import TurndownService from "turndown";
import { Type } from "typebox";
import { registerSearchTool } from "./search/tool.js";
import { mergeSignals, withTruncationNotice } from "./utils.js";

const DEFAULT_FETCH_TIMEOUT_MS = 20000;

const WebFetchParams = Type.Object({
	url: Type.String({ description: "URL to fetch" }),
	timeout_ms: Type.Optional(
		Type.Integer({
			minimum: 1000,
			maximum: 120000,
			description: "Request timeout in milliseconds (default 20000)",
		}),
	),
	max_chars: Type.Optional(
		Type.Integer({
			minimum: 1000,
			maximum: 200000,
			description: "Maximum markdown characters before final truncation",
		}),
	),
});

type WebFetchDetails = {
	url: string;
	finalUrl: string;
	title: string;
	siteName?: string;
	byline?: string;
	excerpt?: string;
	language?: string;
	contentType?: string;
	contentLength?: number;
	truncation?: TruncationResult;
	fullOutputPath?: string;
};

function normalizeFetchUrl(url: URL): URL {
	if (url.hostname !== "github.com") return url;
	const parts = url.pathname.split("/").filter(Boolean);
	if (parts.length < 5 || parts[2] !== "blob") return url;
	const owner = parts[0];
	const repo = parts[1];
	const rest = parts.slice(3).join("/");
	return new URL(`https://raw.githubusercontent.com/${owner}/${repo}/${rest}`);
}

export default function (pi: ExtensionAPI) {
	registerSearchTool(pi);

	pi.registerTool({
		name: "web_fetch",
		label: "Web Fetch",
		promptSnippet: "Fetch a web page and extract its content as Markdown",
		annotations: { readOnlyHint: true, openWorldHint: true },
		description:
			"Fetch a URL, extract main article content with Mozilla Readability, and convert to markdown with Turndown.",
		parameters: WebFetchParams,
		async execute(_toolCallId, params, signal, _onUpdate) {
			let parsedUrl: URL;
			try {
				parsedUrl = new URL(params.url);
			} catch {
				return {
					isError: true,
					content: [{ type: "text", text: `Invalid URL: ${params.url}` }],
					details: {},
				};
			}
			if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
				return {
					isError: true,
					content: [
						{
							type: "text",
							text: `Unsupported protocol: ${parsedUrl.protocol}`,
						},
					],
					details: {},
				};
			}
			const requestUrl = normalizeFetchUrl(parsedUrl);
			const timeoutMs = params.timeout_ms ?? DEFAULT_FETCH_TIMEOUT_MS;
			const { signal: requestSignal, cleanup } = mergeSignals(
				signal,
				timeoutMs,
			);
			let response: Response;
			let body: string;
			try {
				response = await fetch(requestUrl.toString(), {
					method: "GET",
					redirect: "follow",
					headers: {
						"User-Agent": "pi-web-tool/1.0",
						Accept:
							"text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8",
					},
					signal: requestSignal,
				});
				body = await response.text();
			} finally {
				cleanup();
			}
			if (!response.ok) {
				return {
					isError: true,
					content: [
						{
							type: "text",
							text: `Fetch failed with status ${response.status}: ${body || response.statusText}`,
						},
					],
					details: {},
				};
			}
			const contentType = response.headers.get("content-type") ?? "";
			const finalUrl = response.url || requestUrl.toString();
			const contentLength = body.length;
			let title = "";
			let byline: string | undefined;
			let siteName: string | undefined;
			let excerpt: string | undefined;
			let language: string | undefined;
			let markdown = "";

			if (
				contentType.includes("text/html") ||
				contentType.includes("application/xhtml+xml") ||
				body.includes("<html")
			) {
				const dom = new JSDOM(body, { url: finalUrl });
				language = dom.window.document.documentElement.lang || undefined;
				const article = new Readability(dom.window.document).parse();
				title = article?.title ?? dom.window.document.title ?? finalUrl;
				byline = article?.byline ?? undefined;
				siteName = article?.siteName ?? undefined;
				excerpt = article?.excerpt ?? undefined;
				const contentHtml =
					article?.content ?? dom.window.document.body?.innerHTML ?? "";
				const turndown = new TurndownService({
					headingStyle: "atx",
					codeBlockStyle: "fenced",
				});
				markdown = turndown
					.turndown(contentHtml)
					.replace(/\n{3,}/g, "\n\n")
					.trim();
			} else {
				title = finalUrl;
				markdown = body.trim();
			}

			if (params.max_chars && markdown.length > params.max_chars) {
				markdown = markdown.slice(0, params.max_chars);
			}

			const lines = [
				`Requested-URL: ${params.url}`,
				`URL: ${finalUrl}`,
				`Title: ${title || "(none)"}`,
				`Content-Type: ${contentType || "unknown"}`,
				`Content-Length: ${contentLength}`,
			];
			if (siteName) lines.push(`Site: ${siteName}`);
			if (byline) lines.push(`Byline: ${byline}`);
			if (language) lines.push(`Language: ${language}`);
			if (excerpt) lines.push(`Excerpt: ${excerpt}`);
			lines.push("", "Markdown:", markdown || "(empty)");
			const output = lines.join("\n");
			const truncated = withTruncationNotice(output, "web-fetch");
			const details: WebFetchDetails = {
				url: params.url,
				finalUrl,
				title: title || finalUrl,
				siteName,
				byline,
				excerpt,
				language,
				contentType,
				contentLength,
				truncation: truncated.truncation,
				fullOutputPath: truncated.fullOutputPath,
			};
			return {
				content: [{ type: "text", text: truncated.text }],
				details,
			};
		},
		renderCall(args, theme) {
			return new Text(
				theme.fg("toolTitle", theme.bold("web_fetch ")) +
					theme.fg("muted", String(args.url ?? "")),
				0,
				0,
			);
		},
		renderResult(result, _options, theme, context) {
			if (context.isError) {
				const text = result.content[0];
				return new Text(
					theme.fg(
						"error",
						text?.type === "text" ? text.text : "web_fetch failed",
					),
					0,
					0,
				);
			}
			const details = result.details as Partial<WebFetchDetails> | undefined;
			if (!details?.finalUrl || !details.title) {
				const text = result.content[0];
				return new Text(text?.type === "text" ? text.text : "", 0, 0);
			}
			const lines: string[] = [
				theme.fg("muted", `Title: ${details.title}`),
				theme.fg("dim", `Content-Type: ${details.contentType || "unknown"}`),
				theme.fg("dim", `Content-Length: ${details.contentLength ?? 0}`),
			];
			if (details.siteName)
				lines.push(theme.fg("dim", `Site: ${details.siteName}`));
			if (details.byline)
				lines.push(theme.fg("dim", `Byline: ${details.byline}`));
			return new Text(lines.join("\n"), 0, 0);
		},
	});
}
