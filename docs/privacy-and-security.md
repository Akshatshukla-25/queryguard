# Privacy & Security Model

QueryGuard processes SQL, Redis commands, and test metadata locally by default.

## Built-in Protections

1. **No Raw Parameters Stored**: SQL literals and bind values are replaced with `$1`, `$2`, or `$?` during normalization before aggregation or baseline writes.
2. **No Credentials Persisted**: `redactConnectionStrings()` masks PostgreSQL, Redis, MySQL, and MongoDB connection URIs in terminal, JSON, and HTML output.
3. **Sensitive Table Exclusions**: Tables listed under `excludeTables` or `privacy.excludeTables` in `queryguard.config.json` are dropped at capture time and omitted from baselines, reports, and AI prompts.
4. **No Row Data Captured**: Only query shapes, execution counts, and elapsed milliseconds are collected.
5. **Opt-in AI Only**: `queryguard explain` never sends raw parameters, database URLs, or query results to Gemini; it sends only sanitized normalized patterns and execution counts when `GEMINI_API_KEY` is explicitly provided.
