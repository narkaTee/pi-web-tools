import type {
	ExtensionAPI,
	TruncationResult,
} from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import { withTruncationNotice } from "../utils.js";
import { defaultSearchProvider } from "./providers/index.js";
import { SearchProviderError, type SearchResultItem } from "./types.js";

const DEFAULT_SEARCH_COUNT = 10;

const WebSearchParams = Type.Object({
	query: Type.String({ description: "Search query" }),
	count: Type.Optional(
		Type.Integer({
			minimum: 1,
			maximum: 20,
			description: "Number of results (1-20, default 10)",
		}),
	),
	offset: Type.Optional(
		Type.Integer({ minimum: 0, description: "Result offset for pagination" }),
	),
	country: Type.Optional(
		Type.String({ description: "Country code (e.g. US, DE, JP)" }),
	),
	search_lang: Type.Optional(
		Type.String({ description: "Search language code (e.g. en, de, fr)" }),
	),
	safesearch: Type.Optional(
		Type.String({ description: "Safe search mode: off, moderate, strict" }),
	),
});

type WebSearchDetails = {
	query: string;
	count: number;
	offset: number;
	results: SearchResultItem[];
	truncation?: TruncationResult;
	fullOutputPath?: string;
};

function formatSearchMarkdown(
	query: string,
	count: number,
	offset: number,
	results: SearchResultItem[],
): string {
	const lines: string[] = [
		`# Web search results`,
		`Query: ${query}`,
		`Requested count: ${count}`,
		`Offset: ${offset}`,
		`Returned: ${results.length}`,
		"",
	];
	if (results.length === 0) {
		lines.push("No results.");
		return lines.join("\n");
	}
	for (let i = 0; i < results.length; i++) {
		const result = results[i];
		const title = result.title || result.url || "(untitled)";
		lines.push(`${i + 1}. ${title}`);
		if (result.url) {
			lines.push(`   URL: ${result.url}`);
		}
		if (result.age) {
			lines.push(`   Age: ${result.age}`);
		}
		if (result.description) lines.push(`   Description: ${result.description}`);
		const snippets =
			result.extra_snippets
				?.filter((snippet) => snippet.trim().length > 0)
				.slice(0, 2) ?? [];
		if (snippets.length > 0) {
			lines.push("Snippets:");
		}
		for (const snippet of snippets) {
			lines.push(`   - ${snippet}`);
		}
		lines.push("");
	}
	return lines.join("\n").trim();
}

export function registerSearchTool(pi: ExtensionAPI) {
	pi.registerTool({
		name: "web_search",
		label: "Web Search",
		promptSnippet: "Search the web",
		annotations: { readOnlyHint: true, openWorldHint: true },
		description:
			"Search the web via Brave Search API and return a concise LLM-friendly result set. Requires BRAVE_SEARCH_API_KEY in environment.",
		parameters: WebSearchParams,
		async execute(_toolCallId, params, signal, _onUpdate) {
			const count = params.count ?? DEFAULT_SEARCH_COUNT;
			const offset = params.offset ?? 0;
			let results: SearchResultItem[];
			try {
				results = await defaultSearchProvider.search(
					{ ...params, count, offset },
					signal,
				);
			} catch (error) {
				if (!(error instanceof SearchProviderError)) throw error;
				return {
					isError: true,
					content: [{ type: "text", text: error.message }],
					details: {},
				};
			}
			const details: WebSearchDetails = {
				query: params.query,
				count,
				offset,
				results,
			};
			const output = formatSearchMarkdown(params.query, count, offset, results);
			const truncated = withTruncationNotice(output, "web-search");
			details.truncation = truncated.truncation;
			details.fullOutputPath = truncated.fullOutputPath;
			return {
				content: [{ type: "text", text: truncated.text }],
				details,
			};
		},
		renderCall(args, theme) {
			return new Text(
				theme.fg("toolTitle", theme.bold("web_search ")) +
					theme.fg("muted", String(args.query ?? "")),
				0,
				0,
			);
		},
		renderResult(result, { expanded }, theme, context) {
			if (context.isError) {
				const text = result.content[0];
				return new Text(
					theme.fg(
						"error",
						text?.type === "text" ? text.text : "web_search failed",
					),
					0,
					0,
				);
			}
			const details = result.details as Partial<WebSearchDetails> | undefined;
			if (!details?.query || !details.results) {
				const text = result.content[0];
				return new Text(text?.type === "text" ? text.text : "", 0, 0);
			}
			const maxUrls = expanded ? details.results.length : 8;
			const urls = details.results
				.map((item) => item.url)
				.filter((url) => typeof url === "string" && url.length > 0)
				.slice(0, maxUrls);
			const lines: string[] = [
				theme.fg("muted", `Results: ${details.results.length}`),
			];
			for (const url of urls) {
				lines.push(theme.fg("dim", `- ${url}`));
			}
			if (!expanded && details.results.length > urls.length) {
				lines.push(
					theme.fg("dim", `... ${details.results.length - urls.length} more`),
				);
			}
			return new Text(lines.join("\n"), 0, 0);
		},
	});
}
