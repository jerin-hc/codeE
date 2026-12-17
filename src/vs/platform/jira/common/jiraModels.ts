/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

export interface JiraSite {
	readonly deployment: 'cloud' | 'dataCenter';
	readonly baseUrl: string;
}

export interface JiraCloudApiToken {
	readonly email: string;
	readonly apiToken: string;
	readonly scoped: boolean;
}

export function isJiraAccountEmail(value: unknown): value is string {
	return typeof value === 'string' && !/[\s:]/.test(value) && /^[^@]+@[^@]+$/.test(value);
}

export function isJiraIssueKey(value: string): boolean {
	return /^[a-z][a-z0-9_]*-[1-9]\d*$/i.test(value);
}

export function isJiraIssueIdOrKey(value: string): boolean {
	return isJiraIssueKey(value) || /^[1-9]\d*$/.test(value);
}

export interface JiraUser {
	/** Cloud account ID or Data Center user key. */
	readonly id: string;
	readonly displayName: string;
}

export interface JiraStatus {
	readonly id: string;
	readonly name: string;
	/** Jira status category key, such as `new`, `indeterminate`, or `done`. */
	readonly category?: string;
}

export interface JiraIssueType {
	readonly id: string;
	readonly name: string;
	readonly subtask?: boolean;
}

export interface JiraProject {
	readonly id: string;
	readonly key: string;
	readonly name: string;
}

export interface JiraIssue {
	readonly id: string;
	readonly key: string;
	readonly summary?: string;
	/** Creation time in milliseconds since the Unix epoch. */
	readonly created?: number;
	readonly description?: string;
	readonly status?: JiraStatus;
	readonly assignee?: JiraUser;
	readonly issueType?: JiraIssueType;
	readonly parentKey?: string;
	readonly project?: JiraProject;
}

export interface JiraComment {
	readonly author?: string;
	readonly created?: number;
	readonly body: string;
}

/** An absent signal means that its value is unknown, not false. */
export interface JiraDevelopmentStatus {
	readonly branchCreated?: boolean;
	readonly hasCommit?: boolean;
	readonly hasPullRequest?: boolean;
	readonly hasOpenPullRequest?: boolean;
	readonly hasMergedPullRequest?: boolean;
}

export interface JiraSearchRequest {
	readonly jql: string;
	readonly fields?: readonly (Exclude<keyof JiraIssue, 'id' | 'key'>)[];
	readonly maxResults?: number;
	/** Pass the previous result's continuation unchanged for the same search. */
	readonly continuation?: string;
}

export interface JiraSearchResult {
	readonly issues: readonly JiraIssue[];
	readonly continuation?: string;
	readonly total?: number;
}
