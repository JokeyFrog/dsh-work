# Review Framework — Detailed Dimensions

## Table of Contents
- [1. First-Principles Audit](#1-first-principles-audit)
- [2. Simplicity Audit](#2-simplicity-audit)
- [3. Technical Debt Assessment](#3-technical-debt-assessment)
- [4. Maintainability Assessment](#4-maintainability-assessment)
- [5. Extensibility Assessment](#5-extensibility-assessment)
- [6. Production Readiness](#6-production-readiness)
- [7. Ontology Engineering](#7-ontology-engineering)
- [8. Robotics Architecture](#8-robotics-architecture)
- [9. Palantir Foundry Patterns](#9-palantir-foundry-patterns)

---

## 1. First-Principles Audit

Strip away all abstractions. For each proposed component ask:

1. What problem does this solve?
2. Is this the most direct solution?
3. What happens if we remove this? Does the system still work?
4. Are we solving a real problem or an imagined future problem?

**Red flags:**
- "We might need this later" — YAGNI violation
- New abstraction layer with only one consumer
- Wrapper around a library that adds no value
- Mutex/lock where the runtime model doesn't require it (e.g., single-threaded Node.js)

## 2. Simplicity Audit

### Metrics

| Metric | Green | Yellow | Red |
|--------|-------|--------|-----|
| New files created | 0-1 | 2-3 | 4+ |
| New npm/pip dependencies | 0 | 1 | 2+ |
| New abstraction layers | 0 | 1 | 2+ |
| Files requiring modification | 1-3 | 4-6 | 7+ |
| Total estimated change (lines) | <100 | 100-300 | 300+ |
| New interfaces/protocols | 0-1 | 2 | 3+ |

### Simplification heuristics

- Can a new service's logic be a method on an existing service?
- Can a new file's exports be co-located with related code?
- Can a new dependency be replaced with 10-30 lines of stdlib?
- Can a configuration option be a sensible default instead?

## 3. Technical Debt Assessment

### Debt classification

| Category | Description | Example |
|----------|-------------|---------|
| **Deliberate-prudent** | Conscious shortcut with plan to fix | "Ship without pagination, add in v2" |
| **Deliberate-reckless** | Conscious shortcut with no plan | "We know the design is wrong but ship anyway" |
| **Inadvertent-prudent** | Learned better approach after delivery | "Now we know the domain better" |
| **Inadvertent-reckless** | Didn't know good practice existed | "What's a connection pool?" |

### Debt impact matrix

| Risk | Impact (if triggered) | Likelihood | Priority |
|------|----------------------|------------|----------|
| Data corruption | Critical | Low/Med/High | P0-P2 |
| Security vulnerability | Critical | ... | ... |
| Performance degradation | Medium | ... | ... |
| Developer confusion | Low | ... | ... |

### Key questions

- Does this change **introduce** new debt? What kind?
- Does this change **retire** existing debt?
- Net debt delta: positive (more debt) or negative (less debt)?
- Is introduced debt deliberate-prudent with a documented payoff plan?

## 4. Maintainability Assessment

### Dimensions

| Dimension | Question | Score (1-5) |
|-----------|----------|-------------|
| **Readability** | Can a new team member understand this in <30 min? | |
| **Locality** | Are related concerns co-located? | |
| **Coupling** | How many modules must change together? | |
| **Cohesion** | Does each module have a single, clear responsibility? | |
| **Testability** | Can this be unit-tested without complex setup? | |
| **Error clarity** | Do errors point to root cause? | |
| **Documentation** | Is behavior documented where non-obvious? | |

### Change propagation analysis

For each proposed change, trace: "If requirement X changes in the future, which files must be modified?"

- 1 file = excellent
- 2-3 files = acceptable
- 4+ files = coupling concern

## 5. Extensibility Assessment

| Extension scenario | Effort | Risk |
|-------------------|--------|------|
| Add new API endpoint | ... | ... |
| Add new entity type to ontology | ... | ... |
| Support new robot platform | ... | ... |
| Switch database backend | ... | ... |
| Add new file format | ... | ... |

For each scenario: how many files change? Is the extension point obvious?

## 6. Production Readiness

### Checklist

| Dimension | Check | Status |
|-----------|-------|--------|
| **Security** | Input validation on all user-facing parameters | |
| **Security** | No command injection vectors (child_process, eval) | |
| **Security** | Secrets not in code or logs | |
| **Observability** | Errors logged with context (request ID, user, operation) | |
| **Observability** | Key operations have structured logging | |
| **Graceful degradation** | Optional features fail silently (e.g., @Optional() in NestJS) | |
| **Deployment** | Container/Docker requirements documented | |
| **Deployment** | Environment-specific configuration externalized | |
| **Performance** | No unbounded data structures (lists, logs) | |
| **Performance** | Async operations don't block event loop | |
| **Resilience** | Transactional operations have rollback paths | |
| **Resilience** | External service failures handled (retry, fallback, circuit break) | |

### Deployment readiness

- **Development**: Can `npm run dev` work out of the box?
- **Staging/Test**: Can a single `docker-compose up` bring up the full stack?
- **Production (single instance)**: Auth, rate limiting, TLS?
- **Production (multi-instance)**: Shared state, distributed locks, session affinity?

## 7. Ontology Engineering

### OWL/RDF review checklist

| Aspect | Check |
|--------|-------|
| **TBox/ABox separation** | Are class definitions (TBox) separate from instances (ABox)? |
| **Class hierarchy** | Is `rdfs:subClassOf` used correctly? No cycles? |
| **Property domains/ranges** | Are `rdfs:domain` and `rdfs:range` specified? Are they minimal? |
| **Inference closure** | Does RDFS inference produce expected results? No surprises? |
| **Open-world assumption** | Is the system designed for OWA or CWA? Is this documented? |
| **URI design** | Consistent namespace. Human-readable local names. |
| **Reuse** | Are standard vocabularies used where possible (SKOS, Dublin Core)? |

### Palantir Ontology patterns

- **Object types**: Well-defined entity types with clear primary keys
- **Link types**: Explicit relationships, not implicit via foreign keys
- **Action types**: Mutations modeled as first-class operations
- **Composability**: Can ontology objects be composed without tight coupling?
- **Idempotency**: Can data pipelines be re-run safely?

## 8. Robotics Architecture

### ROS2 / SkiROS2 review

| Aspect | Check |
|--------|-------|
| **Node lifecycle** | Managed nodes? State machine compliance? |
| **Topic vs Service vs Action** | Correct communication pattern for the use case? |
| **QoS profiles** | Reliable vs best-effort appropriate for data type? |
| **Skill model** | SkiROS2 skill pre/execute/post conditions defined? |
| **World model** | Ontology grounding correct? Entity references valid? |
| **Real-time** | Hard RT constraints identified and isolated? |
| **Deploy packaging** | OWL + Turtle + BT XML complete and consistent? |

### Safety considerations

- What happens if communication is lost mid-operation?
- Are emergency stop paths independent of the software stack?
- Is the behavior tree deterministic under all input combinations?

## 9. Palantir Foundry Patterns

### Data pipeline quality

- **Idempotent transforms**: Same input always produces same output
- **Schema evolution**: Forward and backward compatible changes
- **Lineage**: Can trace any output back to source inputs
- **Incremental computation**: Avoid full recompute when possible

### Ontology design

- Objects have stable, meaningful primary keys
- Links capture semantic relationships, not just FK references
- Actions are auditable (who, when, what, why)
- Derived properties are computed, not stored
