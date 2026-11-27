# Contributing

## Commit messages

Use [Conventional Commits](https://www.conventionalcommits.org/) for every new commit:

```text
type(scope): imperative summary
```

The lowercase scope is required. Keep the English summary concise and imperative, use normal English capitalization for proper nouns and acronyms, omit the final period, and keep the complete subject within 72 characters. Use a blank line before an optional body; explain why the change is needed and any important effects. Breaking changes use `type(scope)!: summary` and include a `BREAKING CHANGE: ...` footer.

Allowed types are `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, and `revert`.

Examples:

```text
feat(search): add game content filters
fix(favorites): preserve exact headwords
docs(contributing): explain commit message rules
```

Enable the repository's commit-message check after cloning:

```sh
git config core.hooksPath .githooks
```

Do not bypass the check with `--no-verify`.
