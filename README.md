# repo-audit

Finds old, empty, and copy-pasted repos in your GitHub account and suggests which to delete.
Read-only: it never deletes anything.

Needs the [gh CLI](https://cli.github.com/), logged in (`gh auth login`). Node 18+.

```sh
node tools/repo-audit.mjs                  # scan your repos
node tools/repo-audit.mjs --stale-days 30  # stale threshold (default 180)
node tools/repo-audit.mjs --selftest       # run the logic check
```

Flags:
- **same code as X**: byte-identical content to another repo (the newest copy is kept)
- **empty repo**
- **no push in N+ days** with zero stars
- **fork**: shown for review only
