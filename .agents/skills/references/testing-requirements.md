# Testing Requirements Framework

## Table of Contents
- [1. Test Pyramid](#1-test-pyramid)
- [2. Unit Test Template](#2-unit-test-template)
- [3. Integration Test Template](#3-integration-test-template)
- [4. API Contract Test Template](#4-api-contract-test-template)
- [5. E2E Test Template](#5-e2e-test-template)
- [6. Non-Functional Test Template](#6-non-functional-test-template)
- [7. Pass/Fail Criteria Guide (NASA 6.3)](#7-passfail-criteria-guide)
- [8. NestJS/Node.js Specifics](#8-nestjsnodejs-specifics)
- [9. Frontend (React/TypeScript) Specifics](#9-frontend-reacttypescript-specifics)

---

## 1. Test Pyramid

Prioritize in this order:

```
        /  E2E  \          ← Few, critical paths only
       / Contract \        ← API schemas, error codes
      / Integration \      ← Service interactions, DB, file I/O
     /    Unit Tests  \    ← Pure logic, edge cases, error handling
    ─────────────────────
```

Rule of thumb: 70% unit, 20% integration, 8% contract, 2% E2E.

## 2. Unit Test Template

For each function/method under test:

| ID | Method | Scenario | Input | Expected Output | Pass Criteria |
|----|--------|----------|-------|-----------------|---------------|
| U-001 | `calculateX()` | Normal case | valid input | correct result | `expect(result).toBe(expected)` |
| U-002 | `calculateX()` | Edge: empty input | `[]` | default/throw | throws `InvalidInputError` |
| U-003 | `calculateX()` | Error: null | `null` | throw | throws `TypeError` |

### What to mock
- External services (HTTP, DB, file system)
- Time-dependent logic (`Date.now`, timers)
- Random/non-deterministic values

### What NOT to mock
- The function under test itself
- Pure utility functions (test them directly)
- Simple data transformations

## 3. Integration Test Template

| ID | Components | Scenario | Setup | Steps | Teardown | Pass Criteria |
|----|-----------|----------|-------|-------|----------|---------------|
| I-001 | Service + FileSystem | Write + reload | Create temp dir | 1. Write file 2. Call reload 3. Verify state | Remove temp dir | File exists AND in-memory state updated |
| I-002 | Service + FileSystem | Write fail + rollback | Create temp dir, mock reload to throw | 1. Write file 2. Reload fails 3. Check rollback | Remove temp dir | Original file restored, error propagated |

### Integration test boundaries
- Service-to-service calls (within the application)
- Service-to-database (repository patterns)
- Service-to-filesystem (file operations)
- Service-to-external-process (child_process, git)

## 4. API Contract Test Template

For each REST endpoint:

| Endpoint | Method | Scenario | Request | Expected Status | Expected Body Schema | Pass Criteria |
|----------|--------|----------|---------|-----------------|---------------------|---------------|
| `/api/resource` | GET | Success | valid params | 200 | `{ success: true, data: {...} }` | Schema matches |
| `/api/resource` | GET | Not found | invalid id | 404 | `{ message: "..." }` | Status 404 |
| `/api/resource` | POST | Validation error | missing field | 400 | `{ message: "..." }` | Status 400 + specific message |
| `/api/resource` | POST | Server busy | during reload | 503 | `{ message: "..." }` | Status 503 |

### Input validation tests
- Missing required fields -> 400
- Invalid format (e.g., bad SHA, invalid ID pattern) -> 400
- Injection attempts (SQL, command, path traversal) -> 400
- Oversized payloads -> 413 or 400

## 5. E2E Test Template

Only for critical user journeys:

For web frontend E2E in this project, route execution through `.agents/skills/webapp-testing/SKILL.md`. Do not create ad hoc Playwright or Browser runners that bypass the configured test entry point.

| ID | Scenario | Preconditions | Steps | Expected Result | Pass Criteria |
|----|----------|---------------|-------|-----------------|---------------|
| E-001 | Create + verify | Authenticated | 1. Open editor 2. Create item 3. Save 4. Reload page 5. Verify item exists | Item persists | Item visible after reload |

### When to write E2E
- Happy path of core features (create, read, update, delete)
- Cross-cutting flows (e.g., edit -> git commit -> history -> restore)
- Regression tests for previously broken flows

### When NOT to write E2E
- Edge cases (cover in unit tests)
- Purely backend logic (cover in integration tests)
- Visual styling (use visual regression tools)

## 6. Non-Functional Test Template

| Dimension | Test Description | Metric | Threshold | Pass Criteria |
|-----------|-----------------|--------|-----------|---------------|
| **Concurrency** | N concurrent reads during reload | Responses | All 503 or all valid, 0 inconsistent | Zero partial/corrupt responses |
| **Performance** | Response time under load | p95 latency | <500ms | Measured via load test |
| **Recovery** | Kill process mid-operation | Data integrity | No corruption | All files valid after restart |
| **Resource** | Memory under sustained load | RSS | <512MB | No unbounded growth |
| **Security** | Fuzz sha parameter | Rejected | All invalid inputs rejected | No command execution |

## 7. Pass/Fail Criteria Guide

Per NASA 6.3 Verification: every test MUST have a **quantifiable** pass/fail criterion.

### Good criteria (quantifiable)
- "Returns HTTP 503 for all requests during reload"
- "File content matches original after rollback"
- "Response time < 200ms at p95 under 50 concurrent users"
- "Zero data loss after 100 create-delete cycles"

### Bad criteria (vague)
- "Works correctly" (what does 'correctly' mean?)
- "Is fast enough" (how fast?)
- "Handles errors" (which errors? what behavior?)

### Template for each test case
```
Given: [preconditions]
When: [action]
Then: [measurable outcome]
Pass if: [specific threshold or exact value]
Fail if: [specific condition]
```

## 8. NestJS/Node.js Specifics

### Testing patterns

```typescript
// Service unit test structure
describe('MyService', () => {
  let service: MyService;
  let mockDep: jest.Mocked<Dependency>;

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        MyService,
        { provide: Dependency, useValue: { method: jest.fn() } },
      ],
    }).compile();
    service = module.get(MyService);
    mockDep = module.get(Dependency);
  });

  describe('methodName', () => {
    it('should [expected behavior] when [condition]', async () => {
      // Arrange
      mockDep.method.mockResolvedValue(expected);
      // Act
      const result = await service.methodName(input);
      // Assert
      expect(result).toEqual(expected);
    });
  });
});
```

### Event loop awareness
- Test that async operations don't block the event loop
- Use `setImmediate` or `process.nextTick` in tests to simulate interleaving
- For "reloading" tests: trigger reload, then immediately fire read requests

### File system tests
- Use temp directories (`os.tmpdir()` + unique suffix)
- Clean up in `afterEach` / `afterAll`
- Test both POSIX and Windows paths if cross-platform

## 9. Frontend (React/TypeScript) Specifics

### Component test priorities
1. User interactions (clicks, form submissions)
2. Conditional rendering (loading, error, empty states)
3. API integration (mock fetch, verify requests)
4. Accessibility (ARIA roles, keyboard navigation)

### Patterns
- Use `@testing-library/react` for component tests
- Mock `apiClient` at module level, not individual fetch calls
- Test loading -> success and loading -> error flows
- For modals: test open trigger, content rendering, action callbacks, close behavior
