export type SearchRequest = {
	query: string;
	count: number;
	offset: number;
	country?: string;
	search_lang?: string;
	safesearch?: string;
};

export type SearchResultItem = {
	title: string;
	url: string;
	description: string;
	age?: string;
	extra_snippets?: string[];
};

export interface SearchProvider {
	search(
		request: SearchRequest,
		signal?: AbortSignal,
	): Promise<SearchResultItem[]>;
}

export class SearchProviderError extends Error {}
