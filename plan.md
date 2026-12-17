Jira Integration – Implementation Plan
1. Objective

Implement a reusable Jira integration service inside the VS Code source code repository.

The goal is to create a centralized Jira service that can be consumed by any VS Code component in the future.

The initial implementation must focus exclusively on the Jira integration and service layer.

Do not implement any UI components, views, TreeViews, Webviews, editor integrations, or commands that expose UI functionality in this phase.

UI integration will be handled separately in a future phase.

The architecture must support adding new Jira operations without changing existing consumers or duplicating API communication logic.

2. Required Architecture

Use the following directory structure:

text
src/vs/
│
├── platform/
│   └── jira/
│       └── common/
│           ├── jira.ts
│           ├── jiraService.ts
│           ├── jiraModels.ts
│           └── jiraConfiguration.ts
│
└── workbench/
    └── contrib/
        └── jira/
            │
            ├── common/
            │   └── jira.contribution.ts
            │
            ├── browser/
            │   └── jiraIssueProvider.ts
            │
            └── test/
                ├── jiraService.test.ts
                └── jiraClient.test.ts


The structure above is the target architecture.

Before creating files, inspect the existing VS Code repository and verify:

Existing platform service conventions.
Dependency injection conventions.
Service registration patterns.
Browser and Node.js execution boundaries.
Configuration registration patterns.
Existing HTTP and authentication infrastructure.
Unit testing conventions.

If the existing VS Code architecture requires a different implementation location or registration mechanism, preserve the intended architecture while following repository conventions.

Do not introduce unnecessary abstractions or additional directories.

3. Architectural Responsibilities

Follow a layered architecture.

Layer 1: Platform – Jira Contracts and Service

Location:

src/vs/platform/jira/common/

This layer defines the reusable Jira service API and shared models.

Responsibilities:

Define the Jira service interface.
Define service identifiers.
Define Jira data models.
Define request and response types.
Define Jira configuration types.
Expose a stable service contract for other VS Code components.

This layer must not depend on workbench UI components.

Avoid importing workbench-specific modules into the platform layer.

Layer 2: Workbench – Jira Implementation

Location:

src/vs/workbench/contrib/jira/

This layer provides the concrete Jira integration implementation.

Responsibilities:

Implement the Jira service interface.
Communicate with Jira REST APIs.
Handle API responses.
Handle API errors.
Handle authentication integration.
Transform Jira API responses into internal models.
Register the Jira service with VS Code dependency injection.

Do not introduce UI functionality.

Layer 3: Consumers (Future Phase)

Future VS Code components should consume the Jira service through dependency injection.

Examples:

Jira Explorer.
Command Palette.
Editor integrations.
Code Actions.
Webviews.
Other workbench contributions.

These consumers must not directly communicate with Jira REST APIs.

4. File-by-File Implementation Requirements
4.1 jira.ts

Location:

src/vs/platform/jira/common/jira.ts

Purpose:

Define the Jira service identifier and service interface.

Requirements:

Follow the existing VS Code createDecorator pattern.
Define the IJiraService interface.
Expose all supported Jira operations through this interface.
Keep the interface independent of HTTP implementation details.
Avoid importing implementation classes.

Initial service contract:

typescript
export interface IJiraService {
    getIssues(
        request: JiraSearchRequest
    ): Promise<JiraSearchResult>;

    getIssue(
        issueKey: string
    ): Promise<JiraIssue>;

    createIssue(
        request: JiraCreateIssueRequest
    ): Promise<JiraIssue>;

    updateIssue(
        issueKey: string,
        request: JiraUpdateIssueRequest
    ): Promise<void>;

    addComment(
        issueKey: string,
        comment: string
    ): Promise<void>;
}


The implementation may initially support only getIssues().

Other operations should be added only when implemented, tested, and ready to expose.

Do not create fake implementations that throw Not implemented merely to populate the interface.

4.2 jiraModels.ts

Location:

src/vs/platform/jira/common/jiraModels.ts

Purpose:

Centralize Jira-related TypeScript models.

Define appropriate types for:

JiraIssue
JiraUser
JiraStatus
JiraProject
JiraIssueType
JiraSearchRequest
JiraSearchResult
JiraCreateIssueRequest
JiraUpdateIssueRequest
JiraComment

Example:

typescript
export interface JiraIssue {
    id: string;
    key: string;
    summary: string;
    description?: string;
    status: string;
    assignee?: JiraUser;
    issueType?: JiraIssueType;
    project?: JiraProject;
}

export interface JiraUser {
    accountId: string;
    displayName: string;
}

export interface JiraIssueType {
    id: string;
    name: string;
}

export interface JiraProject {
    id: string;
    key: string;
    name: string;
}

export interface JiraSearchRequest {
    jql: string;
    maxResults?: number;
    startAt?: number;
}

export interface JiraSearchResult {
    issues: JiraIssue[];
    total: number;
    startAt: number;
    maxResults: number;
    isLast?: boolean;
}


Requirements:

Do not expose raw Jira REST response objects to consumers.
Use strongly typed models.
Keep internal models independent of Atlassian API response structures.
Handle optional Jira fields correctly.
Avoid using any unless absolutely necessary at an external API boundary.
4.3 jiraConfiguration.ts

Location:

src/vs/platform/jira/common/jiraConfiguration.ts

Purpose:

Centralize Jira configuration.

Support configuration for:

Jira base URL.
Jira authentication configuration.
Default project key, if required.
Request timeout.
Default pagination settings.

Requirements:

Follow existing VS Code configuration registration patterns.
Do not hardcode credentials.
Do not store API tokens in ordinary settings.
Use VS Code Secret Storage where appropriate.
Support changing the Jira base URL without modifying implementation code.
Validate configuration values.
Avoid introducing unnecessary configuration options.

Do not assume a single Jira deployment type. Keep the design extensible for Jira Cloud and, where practical, Jira Data Center.

4.4 jiraService.ts

Location:

src/vs/platform/jira/common/jiraService.ts

Purpose:

Define the Jira service contract and service-related abstractions in accordance with existing VS Code conventions.

Keep this file focused on service-level definitions.

If repository conventions indicate that the concrete implementation belongs in the workbench contribution, do not put workbench-specific implementation logic into this platform file.

Avoid circular imports between platform and workbench modules.

4.5 jiraIssueProvider.ts

Location:

src/vs/workbench/contrib/jira/browser/jiraIssueProvider.ts

Purpose:

Provide the Jira API integration implementation or provider abstraction, according to existing VS Code architectural conventions.

This component must:

Communicate with Jira REST APIs.
Support issue searching.
Support fetching individual issues.
Parse API responses.
Map external response structures into internal models.
Handle HTTP errors.
Handle authentication failures.
Handle pagination.
Support cancellation where appropriate.

Important:

This is a data/service provider only.

Do not implement:

TreeViews.
Webviews.
UI rendering.
Commands.
Editor decorations.
Sidebar components.

Inspect existing VS Code HTTP service abstractions before implementing HTTP communication.

Prefer existing repository infrastructure instead of introducing an additional HTTP library.

If the implementation needs to run outside the browser environment, reassess whether browser/ is the correct location. Follow VS Code's runtime boundaries rather than forcing browser-specific dependencies.

4.6 jira.contribution.ts

Location:

src/vs/workbench/contrib/jira/common/jira.contribution.ts

Purpose:

Register the Jira service using the existing VS Code dependency injection mechanism.

Requirements:

Follow existing registerSingleton conventions.
Register the correct service identifier.
Register the correct implementation.
Use the appropriate instantiation strategy.
Ensure registration happens through an existing contribution entry point.
Avoid registering the service multiple times.
Avoid introducing circular dependencies.

The service must be injectable into future VS Code components.

Example of the intended consumer experience:

typescript
class SomeVSCodeComponent {

    constructor(
        @IJiraService
        private readonly jiraService: IJiraService
    ) {}

    async loadIssues() {
        return this.jiraService.getIssues({
            jql: 'project = DEMO'
        });
    }
}


This is an architectural example, not a request to implement SomeVSCodeComponent.

4.7 Tests

Location:

src/vs/workbench/contrib/jira/test/

Create:

jiraService.test.ts
jiraClient.test.ts

Follow existing VS Code testing conventions.

Test cases should include:

Service tests

Successful issue retrieval.
Empty search results.
Correct model transformation.
API error propagation.
Authentication failure.
Pagination.
Optional or missing Jira fields.

API client tests

Correct endpoint selection.
Correct HTTP method.
Correct request payload.
Correct request headers.
Successful response parsing.
Non-success HTTP responses.
Network errors.
Cancellation.
Malformed API responses.

Use mocks or test doubles for external Jira communication.

Tests must not depend on a real Jira account or production Jira instance.

5. Initial Jira API Scope

Implement the integration incrementally.

Phase 1: Authentication and connectivity

Implement:

Jira base URL configuration.
Secure credential management.
Authentication handling.
API connectivity validation.
HTTP error handling.

Use the appropriate Atlassian authentication flow.

Do not assume that all Jira installations use the same authentication mechanism.

Phase 2: Fetch Jira issues

This is the primary initial feature.

Implement:

typescript
getIssues(
    request: JiraSearchRequest
): Promise<JiraSearchResult>;


Requirements:

Support JQL queries.
Support pagination.
Support configurable maximum results.
Support selecting requested fields.
Return normalized JiraIssue models.
Handle empty results.
Handle authentication failures.
Handle permission errors.
Handle rate limiting.
Support cancellation.

Use the current supported Jira REST API search endpoint. Verify the correct API version and request format against official Atlassian documentation before implementation.

Phase 3: Fetch individual issue

Implement:

typescript
getIssue(
    issueKey: string
): Promise<JiraIssue>;


Requirements:

Fetch a specific issue using its key.
Normalize the response.
Handle invalid issue keys.
Handle permission errors.
Handle missing issues.
Phase 4: Future Jira operations

Design the architecture to accommodate:

Create issue.
Update issue.
Assign issue.
Add comments.
Transition issue status.
Retrieve projects.
Retrieve available issue types.
Retrieve users.

Do not implement these operations unless explicitly requested in the current implementation scope.

6. Dependency Injection Rules

Use the existing VS Code dependency injection system.

Expected design:

text
VS Code Instantiation Service
             |
             v
         IJiraService
             |
             v
         JiraService
             |
             v
        JiraApiClient
             |
             v
        Jira REST API


Requirements:

Consumers depend on IJiraService.
Consumers must not instantiate JiraService directly.
Consumers must not instantiate JiraApiClient directly.
Service construction must be managed by VS Code dependency injection.
Configuration and authentication must be injected or accessed through appropriate VS Code services.
Avoid global mutable singleton instances.
Follow existing VS Code service lifecycle and registration patterns.

The implementation should allow future consumers to use the service without knowing its internal implementation.

7. Error Handling

Create a consistent error-handling strategy.

Account for:

Invalid Jira configuration.
Authentication failures.
Authorization failures.
Missing issues.
Invalid JQL.
Rate limiting.
Network errors.
Request timeouts.
Server errors.
Invalid API responses.

Requirements:

Do not silently swallow exceptions.
Preserve useful error context.
Do not expose credentials or authentication headers in error messages.
Follow VS Code error handling conventions.
Make errors understandable to future UI consumers.
8. Security Requirements

Security is mandatory.

Never hardcode Jira credentials.
Never commit API tokens.
Never store tokens in plain-text settings.
Use VS Code Secret Storage or an appropriate existing credential abstraction.
Do not log authentication headers.
Do not log API tokens.
Validate Jira URLs.
Avoid leaking sensitive Jira information through diagnostic logs.
Respect HTTPS requirements and existing repository security policies.
Ensure credentials are not unnecessarily shared across different Jira instances or accounts.
9. Non-Functional Requirements

The implementation must support:

Reusability

Any VS Code component should be able to consume the Jira service through dependency injection.

Extensibility

New Jira operations should be added without modifying unrelated consumers.

Maintainability

Keep API communication, service orchestration, configuration, and data models separated.

Testability

Business logic must be testable without a real Jira server.

Performance

Support pagination, request cancellation, and appropriate request limits.

Compatibility

Follow the existing VS Code TypeScript, linting, module, and runtime conventions.

Isolation

Jira integration must not introduce dependencies into unrelated VS Code features.

10. Explicitly Out of Scope

Do NOT implement any of the following in this phase:

Jira sidebar.
Jira Explorer UI.
TreeView.
Webview.
Command Palette commands.
Editor context menus.
CodeLens.
Status bar integration.
Issue rendering.
Notifications.
UI settings.
UI configuration panels.
Editor decorations.

These will be implemented in a separate future phase.

The only goal is to establish a stable, reusable Jira service that future UI components can consume.

11. Implementation Workflow for the AI Agent

Follow these steps in order.

Step 1: Repository analysis

Before editing files:

Inspect the VS Code repository structure.
Inspect existing platform services.
Find similar dependency-injected services.
Find examples of createDecorator.
Find examples of registerSingleton.
Inspect existing HTTP client implementations.
Inspect configuration registration.
Inspect Secret Storage usage.
Inspect existing test conventions.
Identify applicable module and runtime boundaries.

Do not modify files during this initial analysis.

Step 2: Present the implementation design

Document:

Proposed class responsibilities.
Service interface.
Implementation location.
Dependency injection strategy.
Authentication approach.
HTTP infrastructure to reuse.
Test strategy.

Verify that the proposed architecture follows actual VS Code repository conventions.

Step 3: Implement foundation

Create:

Jira service contract.
Jira models.
Jira configuration.
API provider/client.
Jira service implementation.
Service registration.

Do not implement UI.

Step 4: Implement issue fetching

Implement the first working operation:

typescript
jiraService.getIssues({
    jql: 'project = DEMO ORDER BY created DESC',
    maxResults: 50
});


Ensure the returned data uses the internal Jira models rather than raw REST API responses.

Step 5: Implement tests

Add unit tests for:

Jira API client.
Jira service.
Response transformation.
Error handling.
Pagination.
Step 6: Validate

Run the relevant:

TypeScript checks.
ESLint checks.
Unit tests.
Build or compilation checks.

Follow the existing VS Code repository's recommended commands.

Do not modify unrelated files to resolve unrelated build issues.

Step 7: Final report

Provide:

Files created.
Files modified.
Architecture implemented.
Service registration details.
Authentication implementation.
Jira API endpoints used.
Implemented operations.
Tests executed and results.
Known limitations.
Instructions for a future component to consume IJiraService.
12. Definition of Done

The implementation is complete only when:

Jira service interface exists.
Jira models are strongly typed.
Jira configuration is implemented.
Authentication is securely handled.
Jira API communication is separated from consumers.
Jira issue fetching works.
JQL search is supported.
Pagination is supported.
API responses are mapped to internal models.
Errors are handled consistently.
Service is registered through VS Code dependency injection.
Service can be injected into another component.
Unit tests cover the service and API client.
No Jira UI has been implemented.
No unrelated VS Code functionality has been modified.
Relevant validation checks pass.
13. Final Architectural Principle

The Jira integration must behave as an independent, reusable capability inside VS Code.

The intended relationship is:

text
                VS CODE
                   |
          Dependency Injection
                   |
                   v
              IJiraService
                   |
                   v
              JiraService
                   |
                   v
              JiraApiClient
                   |
                   v
              Jira REST API


Future consumers should only interact with IJiraService.

They should never need to know:

Which Jira REST endpoints are used.
How authentication works.
How HTTP requests are constructed.
How API responses are parsed.
How pagination is implemented.

The Jira service is the single integration boundary between VS Code and Atlassian Jira.

Build this foundation first. Future UI and editor integrations should consume this service without duplicating Jira-specific logic.
