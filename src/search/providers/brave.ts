import { mergeSignals } from "../../utils.js";
import { type SearchProvider, SearchProviderError } from "../types.js";

const ENDPOINT = "https://api.search.brave.com/res/v1/web/search";
const MAX_RETRIES = 3;
const REQUEST_TIMEOUT_MS = 20_000;

function wait(ms: number, signal: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		if (signal.aborted) return reject(signal.reason);
		const timer = setTimeout(() => {
			signal.removeEventListener("abort", onAbort);
			resolve();
		}, ms);
		function onAbort() {
			clearTimeout(timer);
			reject(signal.reason);
		}
		signal.addEventListener("abort", onAbort, { once: true });
	});
}

function errorCode(body: string): string | undefined {
	try {
		const parsed: unknown = JSON.parse(body);
		if (typeof parsed !== "object" || parsed === null || !("error" in parsed))
			return undefined;
		const error = parsed.error;
		return typeof error === "object" &&
			error !== null &&
			"code" in error &&
			typeof error.code === "string"
			? error.code
			: undefined;
	} catch {
		return undefined;
	}
}

function resetSeconds(response: Response): number {
	const value = response.headers
		.get("X-RateLimit-Reset")
		?.split(",")[0]
		?.trim();
	if (!value || !/^\d+$/.test(value)) return 1;
	const seconds = Number(value);
	return Number.isSafeInteger(seconds) ? seconds : 1;
}

function errorMessage(
	response: Response,
	body: string,
	code: string | undefined,
): string {
	const guidance: Record<string, string> = {
		QUOTA_LIMITED:
			"Monthly request quota exhausted; wait for the monthly reset.",
		CREDIT_EXHAUSTED: "Prepaid credit exhausted; top up your Brave account.",
		USAGE_LIMIT_EXCEEDED:
			"Monthly usage limit reached; raise the limit or wait for the monthly reset.",
		RATE_LIMITED: "Request rate limit exceeded; retry later.",
	};
	const detail = body || response.statusText;
	return `Brave API error ${response.status}: ${detail}${code && guidance[code] ? ` ${guidance[code]}` : ""}`;
}

export const braveProvider: SearchProvider = {
	async search(params, signal) {
		const apiKey = process.env.BRAVE_SEARCH_API_KEY?.trim();
		if (!apiKey)
			throw new SearchProviderError(
				"Missing BRAVE_SEARCH_API_KEY environment variable.",
			);

		const query = new URLSearchParams({
			q: params.query,
			count: String(params.count),
			offset: String(params.offset),
			result_filter: "web",
		});
		if (params.country) query.set("country", params.country);
		if (params.search_lang) query.set("search_lang", params.search_lang);
		if (params.safesearch) query.set("safesearch", params.safesearch);

		// One deadline covers all requests, body reads, and backoff delays.
		const { signal: requestSignal, cleanup } = mergeSignals(
			signal,
			REQUEST_TIMEOUT_MS,
		);
		let body: string;
		try {
			for (let attempt = 0; ; attempt++) {
				const response = await fetch(`${ENDPOINT}?${query.toString()}`, {
					method: "GET",
					headers: {
						Accept: "application/json",
						"X-Subscription-Token": apiKey,
					},
					signal: requestSignal,
				});
				body = await response.text();
				if (response.ok) break;
				const code = errorCode(body);
				if (
					response.status !== 429 ||
					code !== "RATE_LIMITED" ||
					attempt >= MAX_RETRIES
				) {
					throw new SearchProviderError(errorMessage(response, body, code));
				}
				await wait(
					Math.min(
						resetSeconds(response) * 1000 * 2 ** attempt,
						REQUEST_TIMEOUT_MS,
					),
					requestSignal,
				);
			}
		} finally {
			cleanup();
		}
		const json = JSON.parse(body) as {
			web?: {
				results?: Array<{
					title?: string;
					url?: string;
					description?: string;
					age?: string;
					extra_snippets?: string[];
				}>;
			};
		};
		return (json.web?.results ?? []).map((result) => ({
			title: result.title ?? "",
			url: result.url ?? "",
			description: result.description ?? "",
			age: result.age,
			extra_snippets: result.extra_snippets,
		}));
	},
};
